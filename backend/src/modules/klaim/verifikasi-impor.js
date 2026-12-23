/**
 * IMPOR MASSAL HASIL VERIFIKASI BPJS (N2-01) — pola modules/impor: unduh templat → Periksa (pratinjau
 * + galat per baris, tanpa menyimpan) → Proses (satu transaksi; baris bergalat ditolak semua kecuali
 * "lewati baris bergalat").
 *
 * Kolom: no_sep (wajib), status (LAYAK|PENDING|DISPUTE|TIDAK_LAYAK, wajib), tanggal (YYYY-MM-DD /
 * DD-MM-YYYY / DD/MM/YYYY; kosong = hari ini), kategori (kode/label kategori pending), alasan, nominal_disetujui.
 * Klaim dicari lewat klaim.no_sep (nomor_sep E-Klaim). Transisi status mengikuti klaim.service TRANSISI.
 * Keamanan: nilai yang tampak sebagai rumus ditolak; akses per kunjungan diperiksa (unit, pasien rahasia).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { BadRequest, ValidationError } from '../../core/errors.js';
import { looksLikeFormula, readTable } from '../../core/spreadsheet.js';
import { parseRupiah, validTanggal } from '../../core/standar/index.js';
import { formatDate } from '../../utils/date.js';
import { assertAksesKunjungan } from '../kunjungan/kunjungan.helpers.js';
import { TRANSISI, terapkanVerifikasi } from './klaim.service.js';
import { KATEGORI_SENGKETA, kenaliKategori } from './sengketa.js';

export const MAKS_BARIS = 2000;
export const KOLOM = [
  { key: 'no_sep', label: 'No. SEP', wajib: true, contoh: '0301R0011126V000123' },
  { key: 'status', label: 'Status verifikasi', wajib: true, ket: 'LAYAK / PENDING / DISPUTE / TIDAK_LAYAK', contoh: 'PENDING' },
  { key: 'tanggal', label: 'Tanggal verifikasi', ket: 'YYYY-MM-DD; kosong = hari ini', contoh: '2026-11-15' },
  { key: 'kategori', label: 'Kategori alasan', ket: Object.keys(KATEGORI_SENGKETA).join(' / '), contoh: 'KODING' },
  { key: 'alasan', label: 'Alasan / catatan verifikator', contoh: 'Diagnosis sekunder tidak didukung hasil penunjang' },
  { key: 'nominal_disetujui', label: 'Nominal disetujui', ket: 'Hanya status LAYAK; kosong = tarif klaim', contoh: '3379500' },
];

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const STATUS = { LAYAK: 'LAYAK', PENDING: 'PENDING', DISPUTE: 'DISPUTE', TIDAKLAYAK: 'TIDAK_LAYAK' };

function bacaTanggal(v) {
  const s = String(v ?? '').trim();
  if (!s) return { nilai: formatDate() };
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  let t = m ? `${m[1]}-${m[2]}-${m[3]}` : null;
  if (!t && (m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s))) t = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if (!t || !validTanggal(t)) return { galat: `Tanggal "${s}" tidak valid (YYYY-MM-DD)` };
  if (t > formatDate()) return { galat: 'Tanggal verifikasi tidak boleh melebihi hari ini' };
  return { nilai: t };
}

/** Parse berkas → baris mentah ber-kunci kolom. */
function bacaBerkas(file) {
  if (!file) throw BadRequest('Pilih berkas .xlsx atau .csv terlebih dahulu');
  let tabel;
  try {
    tabel = readTable(file.buffer, file.originalname, { maxRows: MAKS_BARIS + 20 });
  } catch (e) {
    throw BadRequest(e.message);
  }
  const rows = tabel.rows;
  const peta = new Map();
  for (const c of KOLOM) {
    peta.set(norm(c.key), c.key);
    peta.set(norm(c.label), c.key);
  }
  peta.set('nosep', 'no_sep');
  peta.set('sep', 'no_sep');
  let h = -1;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    if (rows[i].filter((x) => peta.has(norm(x))).length >= 2) {
      h = i;
      break;
    }
  }
  if (h < 0) throw BadRequest('Baris judul kolom tidak ditemukan (minimal kolom no_sep & status). Gunakan templat.');
  const idx = {};
  rows[h].forEach((x, i) => {
    const k = peta.get(norm(x));
    if (k && !(k in idx)) idx[k] = i;
  });
  for (const c of KOLOM.filter((c) => c.wajib)) if (!(c.key in idx)) throw BadRequest(`Kolom wajib tidak ada: ${c.label}`);
  const data = [];
  for (let i = h + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r.some((v) => String(v ?? '').trim() !== '')) continue;
    if (String(r[0] ?? '').trim().startsWith('#')) continue;
    data.push({ baris: i + 1, sel: Object.fromEntries(KOLOM.map((c) => [c.key, c.key in idx ? String(r[idx[c.key]] ?? '').trim() : ''])) });
  }
  if (!data.length) throw BadRequest('Berkas tidak berisi baris data');
  if (data.length > MAKS_BARIS) throw BadRequest(`Maksimal ${MAKS_BARIS} baris per impor`);
  return { format: tabel.format, data };
}

/**
 * Validasi semua baris. Dengan `conn` (proses) klaim dikunci FOR UPDATE.
 * @returns {Promise<Array<{ baris:number, no_sep:string, galat:string[], klaim?:object, nilai?:object }>>}
 */
async function validasi(data, user, conn) {
  const out = [];
  const sepTerlihat = new Map();
  for (const { baris, sel } of data) {
    const galat = [];
    for (const [k, v] of Object.entries(sel)) if (looksLikeFormula(v)) galat.push(`Kolom ${k} tampak seperti rumus — ditolak`);
    const noSep = sel.no_sep.toUpperCase();
    if (!noSep) galat.push('No. SEP wajib diisi');
    else if (noSep.length > 30) galat.push('No. SEP terlalu panjang');
    else if (sepTerlihat.has(noSep)) galat.push(`No. SEP ganda di berkas (baris ${sepTerlihat.get(noSep)})`);
    else sepTerlihat.set(noSep, baris);
    const status = STATUS[norm(sel.status).toUpperCase()] ?? null;
    if (!status) galat.push(`Status "${sel.status}" tidak dikenal (LAYAK / PENDING / DISPUTE / TIDAK_LAYAK)`);
    const tgl = bacaTanggal(sel.tanggal);
    if (tgl.galat) galat.push(tgl.galat);
    let kategori = null;
    if (sel.kategori) {
      kategori = kenaliKategori(sel.kategori);
      if (!kategori) galat.push(`Kategori "${sel.kategori}" tidak dikenal`);
    }
    if (sel.alasan.length > 500) galat.push('Alasan maksimal 500 karakter');
    let nominal = null;
    if (sel.nominal_disetujui) {
      nominal = parseRupiah(sel.nominal_disetujui);
      if (nominal == null || nominal < 0) galat.push(`Nominal "${sel.nominal_disetujui}" tidak valid`);
      else if (status && status !== 'LAYAK') galat.push('Nominal disetujui hanya untuk status LAYAK');
    }
    let klaim = null;
    if (noSep && noSep.length <= 30) {
      klaim = await queryOne(
        `SELECT kl.*, k.pasien_id, k.unit_id, p.nama AS pasien_nama, p.no_rm FROM klaim kl JOIN kunjungan k ON k.id = kl.kunjungan_id JOIN pasien p ON p.id = k.pasien_id
          WHERE kl.no_sep = ? ORDER BY kl.id DESC LIMIT 1 ${conn ? 'FOR UPDATE' : ''}`,
        [noSep],
        conn,
      );
      if (!klaim) galat.push('Klaim dengan No. SEP ini tidak ditemukan');
      else {
        try {
          await assertAksesKunjungan(user, { id: klaim.kunjungan_id, pasien_id: klaim.pasien_id, unit_id: klaim.unit_id }, { aksi: 'TULIS' });
        } catch {
          galat.push('Anda tidak memiliki akses ke kunjungan klaim ini');
        }
        if (status && !TRANSISI[klaim.status]?.includes(status)) galat.push(`Status klaim ${klaim.status} tidak bisa diubah ke ${status}`);
        if (status === 'LAYAK' && nominal != null && klaim.tarif_klaim != null && nominal > Number(klaim.tarif_klaim) * 10) galat.push('Nominal disetujui tidak wajar (>10× tarif klaim)');
      }
    }
    out.push({
      baris,
      no_sep: noSep,
      galat,
      klaim,
      nilai: { status, tanggal: tgl.nilai, kategori: ['PENDING', 'DISPUTE'].includes(status) ? kategori ?? 'LAINNYA' : null, catatan: sel.alasan || null, nominal_disetujui: status === 'LAYAK' ? nominal : null },
    });
  }
  return out;
}

const publik = (r) => ({
  baris: r.baris,
  no_sep: r.no_sep,
  pasien: r.klaim ? `${r.klaim.pasien_nama} (${r.klaim.no_rm})` : null,
  kunjungan_id: r.klaim?.kunjungan_id ?? null,
  status_lama: r.klaim?.status ?? null,
  status_baru: r.nilai.status,
  tanggal: r.nilai.tanggal ?? null,
  kategori: r.nilai.kategori,
  nominal_disetujui: r.nilai.nominal_disetujui,
  galat: r.galat,
});

export async function periksa(file, user) {
  const { format, data } = bacaBerkas(file);
  const hasil = await validasi(data, user);
  return { format, total: hasil.length, valid: hasil.filter((r) => !r.galat.length).length, bergalat: hasil.filter((r) => r.galat.length).length, baris: hasil.map(publik) };
}

export async function proses(file, { lewati_galat = false } = {}, user) {
  const { format, data } = bacaBerkas(file);
  return transaction(async (conn) => {
    const hasil = await validasi(data, user, conn);
    const bergalat = hasil.filter((r) => r.galat.length);
    if (bergalat.length && !lewati_galat) {
      throw ValidationError({ baris: bergalat.slice(0, 50).map((r) => `Baris ${r.baris}: ${r.galat.join('; ')}`).join(' | ') });
    }
    const ringkas = {};
    let diproses = 0;
    for (const r of hasil.filter((x) => !x.galat.length)) {
      await terapkanVerifikasi(conn, r.klaim, { ...r.nilai, sumber: 'IMPOR' }, user.id);
      ringkas[r.nilai.status] = (ringkas[r.nilai.status] ?? 0) + 1;
      diproses++;
    }
    const log = await query(
      'INSERT INTO klaim_verifikasi_impor (nama_berkas, format, total, diproses, dilewati, ringkasan, pengguna_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [String(file.originalname).slice(0, 200), format, hasil.length, diproses, bergalat.length, JSON.stringify(ringkas), user.id],
      conn,
    );
    return { impor_id: log.insertId, total: hasil.length, diproses, dilewati: bergalat.length, ringkasan: ringkas, baris: hasil.map(publik) };
  });
}

export async function riwayat(limit = 20) {
  return query(
    `SELECT l.*, u.nama AS pengguna_nama FROM klaim_verifikasi_impor l LEFT JOIN pengguna u ON u.id = l.pengguna_id ORDER BY l.id DESC LIMIT ?`,
    [Math.min(100, Math.max(1, Number(limit) || 20))],
  );
}
