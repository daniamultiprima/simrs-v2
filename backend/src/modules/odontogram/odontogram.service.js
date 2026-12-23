/**
 * ODONTOGRAM — logika bisnis (snapshot per kunjungan, tindakan gigi + tagihan).
 *
 * Satu kunjungan = satu pemeriksaan odontogram (snapshot). Pemeriksaan baru
 * berangkat dari salinan pemeriksaan terakhir pasien (dasar_id), sehingga
 * riwayat kondisi gigi per kunjungan selalu utuh dan tidak pernah ditimpa.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { emitEvent } from '../../core/events.js';
import { BadRequest, Conflict, NotFound, ValidationError } from '../../core/errors.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { addItem, removeItemByRef } from '../billing/billing.core.js';
import { getTarif } from '../master/tarif.service.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { assertKunjunganAktif } from '../kunjungan/kunjungan.helpers.js';
import { hitungDmf, normalisasiGigi, validasiGigi } from './odontogram.kode.js';

const parseJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v ?? null);

const PEM_COLS = `o.*, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.nik, k.no_registrasi, k.status AS kunjungan_status,
  u.nama AS unit_nama, ${NAMA_NAKES_SQL('n')} AS dokter_nama, n.no_sip AS dokter_sip`;
const PEM_FROM = `odonto_pemeriksaan o
  JOIN pasien p ON p.id = o.pasien_id
  JOIN kunjungan k ON k.id = o.kunjungan_id
  JOIN unit u ON u.id = k.unit_id
  LEFT JOIN nakes n ON n.id = o.dokter_id`;

async function muatGigi(pemeriksaanId, conn) {
  const rows = await query('SELECT gigi, kondisi, permukaan, catatan FROM odonto_gigi WHERE pemeriksaan_id = ? ORDER BY gigi', [pemeriksaanId], conn);
  return rows.map((r) => ({ ...r, permukaan: parseJson(r.permukaan) }));
}

/** Detail pemeriksaan lengkap (gigi + tindakan). */
export async function getPemeriksaan(id, conn) {
  const o = await queryOne(`SELECT ${PEM_COLS} FROM ${PEM_FROM} WHERE o.id = ?`, [id], conn);
  if (!o) throw NotFound('Pemeriksaan odontogram');
  o.gigi = await muatGigi(id, conn);
  o.tindakan = await query(
    `SELECT t.*, i10.nama AS icd10_nama, i9.nama AS icd9_nama, l.nama AS layanan_nama
       FROM odonto_tindakan t
       LEFT JOIN icd10 i10 ON i10.kode = t.icd10_kode
       LEFT JOIN icd9cm i9 ON i9.kode = t.icd9_kode
       LEFT JOIN layanan l ON l.id = t.layanan_id
      WHERE t.pemeriksaan_id = ? ORDER BY t.id`,
    [id],
    conn,
  );
  return o;
}

/** Pemeriksaan terakhir pasien sebelum kunjungan tertentu (sebagai titik awal). */
async function pemeriksaanSebelumnya(pasienId, kecualiKunjunganId, conn) {
  return queryOne(
    `SELECT o.id, o.tanggal, o.kunjungan_id FROM odonto_pemeriksaan o
      WHERE o.pasien_id = ? AND o.kunjungan_id <> ? ORDER BY o.tanggal DESC, o.id DESC LIMIT 1`,
    [pasienId, kecualiKunjunganId],
    conn,
  );
}

/**
 * Odontogram untuk sebuah kunjungan. Jika belum ada, kembalikan `pemeriksaan: null`
 * beserta `dasar` (salinan gigi pemeriksaan terakhir) untuk ditampilkan sebagai titik awal.
 */
export async function getByKunjungan(kunjunganId) {
  const k = await queryOne('SELECT id, pasien_id FROM kunjungan WHERE id = ?', [kunjunganId]);
  if (!k) throw NotFound('Kunjungan');
  const row = await queryOne('SELECT id FROM odonto_pemeriksaan WHERE kunjungan_id = ?', [kunjunganId]);
  if (row) return { pemeriksaan: await getPemeriksaan(row.id), dasar: null };
  const prev = await pemeriksaanSebelumnya(k.pasien_id, kunjunganId);
  if (!prev) return { pemeriksaan: null, dasar: null };
  const d = await getPemeriksaan(prev.id);
  return { pemeriksaan: null, dasar: { id: d.id, tanggal: d.tanggal, no_registrasi: d.no_registrasi, gigi: d.gigi, oklusi: d.oklusi, torus_palatinus: d.torus_palatinus, torus_mandibularis: d.torus_mandibularis, palatum: d.palatum, diastema: d.diastema, gigi_anomali: d.gigi_anomali } };
}

export function riwayatPasien(pasienId) {
  return query(
    `SELECT o.id, o.kunjungan_id, o.tanggal, o.status, o.d_tetap, o.m_tetap, o.f_tetap, o.d_sulung, o.e_sulung, o.f_sulung,
            k.no_registrasi, u.nama AS unit_nama, ${NAMA_NAKES_SQL('n')} AS dokter_nama,
            (SELECT COUNT(*) FROM odonto_tindakan t WHERE t.pemeriksaan_id = o.id AND t.dibatalkan_at IS NULL) AS jumlah_tindakan
       FROM odonto_pemeriksaan o JOIN kunjungan k ON k.id = o.kunjungan_id JOIN unit u ON u.id = k.unit_id LEFT JOIN nakes n ON n.id = o.dokter_id
      WHERE o.pasien_id = ? ORDER BY o.tanggal DESC, o.id DESC LIMIT 100`,
    [pasienId],
  );
}

const INFO_FIELDS = ['oklusi', 'torus_palatinus', 'torus_mandibularis', 'palatum', 'diastema', 'gigi_anomali', 'lain_lain', 'foto_jumlah', 'foto_jenis', 'rontgen_jumlah', 'rontgen_jenis'];

/**
 * Simpan snapshot odontogram kunjungan (buat bila belum ada). Seluruh daftar
 * gigi menggantikan isi snapshot KUNJUNGAN INI saja — snapshot kunjungan lain tidak disentuh.
 */
export async function simpan(kunjunganId, data, user) {
  const gigi = normalisasiGigi(data.gigi ?? []);
  const galat = {};
  for (const g of gigi) {
    const e = validasiGigi(g);
    if (e) galat[`gigi.${g.gigi}`] = e;
  }
  if (Object.keys(galat).length) throw ValidationError(galat);
  const dmf = hitungDmf(gigi);

  return transaction(async (conn) => {
    const k = await assertKunjunganAktif(kunjunganId, conn);
    await queryOne('SELECT id FROM kunjungan WHERE id = ? FOR UPDATE', [kunjunganId], conn);
    let row = await queryOne('SELECT id, status FROM odonto_pemeriksaan WHERE kunjungan_id = ? FOR UPDATE', [kunjunganId], conn);
    if (row?.status === 'FINAL') throw Conflict('Odontogram kunjungan ini sudah difinalkan dan terkunci');
    const info = Object.fromEntries(INFO_FIELDS.map((f) => [f, data[f] ?? null]));
    const dmfVals = [dmf.d_tetap, dmf.m_tetap, dmf.f_tetap, dmf.d_sulung, dmf.e_sulung, dmf.f_sulung];
    if (!row) {
      const prev = await pemeriksaanSebelumnya(k.pasien_id, kunjunganId, conn);
      const r = await query(
        `INSERT INTO odonto_pemeriksaan (pasien_id, kunjungan_id, dokter_id, tanggal, dasar_id, ${INFO_FIELDS.join(', ')},
                d_tetap, m_tetap, f_tetap, d_sulung, e_sulung, f_sulung, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ${INFO_FIELDS.map(() => '?').join(', ')}, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [k.pasien_id, kunjunganId, data.dokter_id ?? user.nakesId ?? k.dokter_id ?? null, formatDateTime(), prev?.id ?? null, ...INFO_FIELDS.map((f) => info[f]), ...dmfVals, user.id, user.id],
        conn,
      );
      row = { id: r.insertId };
    } else {
      await query(
        `UPDATE odonto_pemeriksaan SET ${INFO_FIELDS.map((f) => `${f} = ?`).join(', ')}, dokter_id = COALESCE(?, dokter_id),
                d_tetap = ?, m_tetap = ?, f_tetap = ?, d_sulung = ?, e_sulung = ?, f_sulung = ?, updated_by = ? WHERE id = ?`,
        [...INFO_FIELDS.map((f) => info[f]), data.dokter_id ?? null, ...dmfVals, user.id, row.id],
        conn,
      );
      await query('DELETE FROM odonto_gigi WHERE pemeriksaan_id = ?', [row.id], conn);
    }
    for (const g of gigi) {
      await query('INSERT INTO odonto_gigi (pemeriksaan_id, gigi, kondisi, permukaan, catatan) VALUES (?, ?, ?, ?, ?)', [row.id, g.gigi, g.kondisi, g.permukaan ? JSON.stringify(g.permukaan) : null, g.catatan], conn);
    }
    return row.id;
  });
}

export async function finalkan(id, user) {
  const r = await query("UPDATE odonto_pemeriksaan SET status = 'FINAL', final_at = NOW(), final_by = ? WHERE id = ? AND status = 'DRAFT'", [user.id, id]);
  if (!r.affectedRows) throw Conflict('Odontogram tidak ditemukan atau sudah final');
  // SATUSEHAT use case Gigi (paket B2): odontogram final → fase GIGI diantrekan.
  const o = await queryOne('SELECT kunjungan_id FROM odonto_pemeriksaan WHERE id = ?', [id]);
  emitEvent('odontogram.final', { pemeriksaanId: id, kunjunganId: o?.kunjungan_id ?? null });
}

/** Tambah tindakan gigi; bila layanan dipilih → tindakan + item tagihan kunjungan. */
export async function tambahTindakan(pemeriksaanId, data, user) {
  return transaction(async (conn) => {
    const o = await queryOne('SELECT id, kunjungan_id, status FROM odonto_pemeriksaan WHERE id = ? FOR UPDATE', [pemeriksaanId], conn);
    if (!o) throw NotFound('Pemeriksaan odontogram');
    if (o.status === 'FINAL') throw Conflict('Odontogram sudah final — tindakan tidak bisa ditambah');
    const k = await assertKunjunganAktif(o.kunjungan_id, conn);
    let tindakanId = null;
    if (data.layanan_id) {
      const lay = await queryOne('SELECT id, nama, kategori FROM layanan WHERE id = ? AND aktif = 1 AND deleted_at IS NULL', [data.layanan_id], conn);
      if (!lay) throw BadRequest('Layanan tidak ditemukan / tidak aktif');
      if (!['TINDAKAN', 'KONSULTASI', 'OPERASI', 'LAINNYA'].includes(lay.kategori)) throw BadRequest('Layanan harus berkategori tindakan/konsultasi');
      const waktu = formatDateTime();
      const { tarif } = await getTarif(lay.id, k.kelas_id, formatDate(), conn);
      const label = `${lay.nama}${data.gigi ? ` — gigi ${data.gigi}${data.permukaan ? ` (${data.permukaan})` : ''}` : ''}`;
      const t = await query(
        'INSERT INTO tindakan (kunjungan_id, layanan_id, unit_id, waktu, qty, tarif, pelaksana_id, catatan, created_by) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)',
        [k.id, lay.id, k.unit_id, waktu, tarif, user.nakesId ?? k.dokter_id ?? null, `Odontogram: ${label}`.slice(0, 255), user.id],
        conn,
      );
      tindakanId = t.insertId;
      await addItem(conn, { kunjunganId: k.id, sumber: 'TINDAKAN', refTipe: 'tindakan', refId: tindakanId, deskripsi: label, unitId: k.unit_id, qty: 1, harga: tarif, waktu });
    }
    const r = await query(
      'INSERT INTO odonto_tindakan (pemeriksaan_id, gigi, permukaan, icd10_kode, icd9_kode, tindakan, layanan_id, tindakan_id, keterangan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [o.id, data.gigi ?? null, data.permukaan ?? null, data.icd10_kode ?? null, data.icd9_kode ?? null, data.tindakan, data.layanan_id ?? null, tindakanId, data.keterangan ?? null, user.id],
      conn,
    );
    return r.insertId;
  });
}

/** Batalkan tindakan gigi (beserta item tagihannya bila tagihan masih terbuka). */
export async function batalTindakan(id) {
  return transaction(async (conn) => {
    const t = await queryOne('SELECT t.*, o.kunjungan_id, o.status AS pemeriksaan_status FROM odonto_tindakan t JOIN odonto_pemeriksaan o ON o.id = t.pemeriksaan_id WHERE t.id = ? FOR UPDATE', [id], conn);
    if (!t || t.dibatalkan_at) throw NotFound('Tindakan gigi');
    if (t.pemeriksaan_status === 'FINAL') throw Conflict('Odontogram sudah final — tindakan tidak bisa dibatalkan');
    await assertKunjunganAktif(t.kunjungan_id, conn);
    if (t.tindakan_id) {
      await removeItemByRef(conn, 'tindakan', t.tindakan_id);
      await query('UPDATE tindakan SET deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL', [t.tindakan_id], conn);
    }
    await query('UPDATE odonto_tindakan SET dibatalkan_at = NOW() WHERE id = ?', [id], conn);
    return t;
  });
}
