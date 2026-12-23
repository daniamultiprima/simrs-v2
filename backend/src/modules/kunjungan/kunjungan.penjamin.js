/**
 * UBAH DATA JAMINAN KUNJUNGAN SETELAH PENDAFTARAN (penjamin, hak kelas, No. kartu,
 * No. rujukan/perujuk, No. SEP) — dipanggil dari kunjungan.service → ubah() di dalam
 * transaksinya (PATCH /kunjungan/:id).
 *
 * Aturan:
 *  1. Wajib ALASAN; dicatat di kunjungan_penjamin_riwayat (append-only) + audit.
 *  2. Tagihan FINAL/LUNAS → ditolak (buka kembali tagihan di Kasir lebih dulu).
 *     Bagian penjamin yang sudah masuk invoice kolektif / pembayaran online menunggu → ditolak.
 *  3. Klaim JKN yang sudah final/terkirim → penjamin & SEP tidak boleh diubah.
 *  4. Penjamin BPJS → No. kartu wajib (diambil dari No. BPJS pasien bila kosong).
 *     Penjamin non-BPJS → No. SEP harus dikosongkan (SEP aktif dihapus lewat menu BPJS).
 *  5. Menautkan No. SEP yang sudah ada: tidak boleh dipakai kunjungan lain; salinan dokumen
 *     SEP lokal (bpjs_dokumen) yang belum tertaut ikut ditautkan ke kunjungan ini.
 *  6. Tagihan TERBUKA dihitung ulang (harga obat per jenis penjamin, tanggungan lama dinolkan).
 *  7. Event `kunjungan.penjamin` setelah commit.
 *  8. Kunjungan multi-penjamin (COB): penjamin utama baru wajib ada di urutan multi-penjamin.
 */
import { query, queryOne } from '../../db/pool.js';
import { AppError, BadRequest, Conflict, ValidationError } from '../../core/errors.js';
import { emitEvent, onCommit } from '../../core/events.js';
import { assertNilaiBolehBerubah } from '../billing/billing.service.js';
import { hargaUlangPenjamin } from '../billing/billing.core.js';
import { assertPenjaminUtamaDalamCob } from './kunjungan.cob.js';
import { resolveNoKartu } from '../bpjs/peserta.js';

/** Field jaminan yang diawasi. */
export const FIELD_JAMINAN = ['penjamin_id', 'kelas_hak_id', 'no_kartu', 'no_rujukan', 'no_sep', 'perujuk'];

/** Status klaim JKN yang masih boleh berubah penjamin/SEP-nya. */
const KLAIM_BOLEH = ['DRAFT', 'KODING', 'SIAP', 'GROUPED'];

const norm = (v) => (v === undefined || v === null || v === '' ? null : String(v));

/**
 * No. kartu pada data jaminan: bila penjamin tujuan BPJS, terima No. kartu (13 digit, boleh berpemisah) ATAU
 * NIK (16 digit → No. kartu via data pasien/VClaim). Dipanggil SEBELUM transaksi (ada panggilan jaringan).
 * Penjamin lain: no_kartu = nomor kartu/polis asuransi (teks bebas) — tidak diubah.
 */
export async function normalisasiNoKartuJaminan(b, { penjaminId, pasienId = null, penggunaId = null }) {
  if (b.no_kartu === undefined || b.no_kartu === null || String(b.no_kartu).trim() === '' || !penjaminId) return;
  const pj = await queryOne('SELECT jenis FROM penjamin WHERE id = ?', [penjaminId]);
  if (pj?.jenis === 'BPJS') b.no_kartu = await resolveNoKartu(b.no_kartu, { pasienId, penggunaId });
}

/**
 * Validasi No. SEP yang ditautkan ke kunjungan (pendaftaran, ubah penjamin, admisi rawat inap):
 * format, belum dipakai kunjungan lain, dokumen SEP lokal tidak dihapus & milik pasien/No. kartu yang sama.
 * @param {*} conn
 * @param {{ noSep:string, kunjunganId?:number, pasienId:number, noKartu?:string|null }} p
 */
export async function validasiNoSep(conn, { noSep, kunjunganId = 0, pasienId, noKartu = null }) {
  if (!/^[A-Z0-9]{10,30}$/.test(String(noSep))) throw ValidationError({ no_sep: 'Format No. SEP tidak valid (19 karakter huruf/angka, mis. 0301R0011117V000008)' });
  const lain = await queryOne("SELECT no_registrasi FROM kunjungan WHERE no_sep = ? AND id <> ? AND status <> 'BATAL' LIMIT 1", [noSep, kunjunganId], conn);
  if (lain) throw Conflict(`No. SEP ${noSep} sudah dipakai kunjungan ${lain.no_registrasi}`);
  const dok = await queryOne("SELECT id, kunjungan_id, pasien_id, no_kartu, status FROM bpjs_dokumen WHERE jenis = 'SEP' AND nomor = ?", [noSep], conn);
  if (dok?.status === 'DIHAPUS') throw Conflict(`SEP ${noSep} sudah dihapus di BPJS`);
  if (dok?.kunjungan_id && Number(dok.kunjungan_id) !== Number(kunjunganId)) throw Conflict(`SEP ${noSep} tercatat untuk kunjungan lain`);
  if (dok?.pasien_id && Number(dok.pasien_id) !== Number(pasienId)) throw Conflict(`SEP ${noSep} tercatat atas nama pasien lain`);
  if (dok?.no_kartu && noKartu && dok.no_kartu !== String(noKartu)) {
    throw ValidationError({ no_sep: `SEP ${noSep} diterbitkan untuk No. kartu ${dok.no_kartu}, bukan ${noKartu}` });
  }
}

/**
 * Validasi & siapkan perubahan jaminan. Tidak menulis apa pun.
 * @param {*} conn
 * @param {object} k baris kunjungan terkunci (SELECT * ... FOR UPDATE)
 * @param {object} b body PATCH
 * @returns {Promise<null | { sebelum:object, sesudah:object, tagihan:any, penjaminBerubah:boolean, jenisBaru:string }>}
 */
export async function siapkanUbahJaminan(conn, k, b) {
  const berubah = FIELD_JAMINAN.filter((f) => b[f] !== undefined && norm(b[f]) !== norm(k[f]));
  if (!berubah.length) return null;
  if (!b.alasan || String(b.alasan).trim().length < 5) {
    throw ValidationError({ alasan: 'Alasan perubahan penjamin / SEP wajib diisi (minimal 5 karakter)' });
  }
  if (k.status === 'BATAL') throw Conflict('Kunjungan yang dibatalkan tidak bisa diubah penjaminnya');

  const sebelum = Object.fromEntries(FIELD_JAMINAN.map((f) => [f, k[f] ?? null]));
  const sesudah = { ...sebelum };
  for (const f of berubah) sesudah[f] = b[f] ?? null;

  // Penjamin & hak kelas tujuan.
  const pj = await queryOne('SELECT id, nama, jenis FROM penjamin WHERE id = ? AND aktif = 1 AND deleted_at IS NULL', [sesudah.penjamin_id], conn);
  if (!pj) throw BadRequest('Penjamin tidak ditemukan / tidak aktif');
  if (sesudah.kelas_hak_id != null && b.kelas_hak_id !== undefined) {
    const kl = await queryOne('SELECT id FROM kelas WHERE id = ?', [sesudah.kelas_hak_id], conn);
    if (!kl) throw ValidationError({ kelas_hak_id: 'Kelas tidak ditemukan' });
  }
  if (pj.jenis === 'BPJS') {
    if (!sesudah.no_kartu) {
      const p = await queryOne('SELECT no_bpjs FROM pasien WHERE id = ?', [k.pasien_id], conn);
      if (p?.no_bpjs) sesudah.no_kartu = p.no_bpjs;
      else throw ValidationError({ no_kartu: 'No. kartu BPJS wajib diisi untuk penjamin BPJS' });
    }
    if (!/^\d{13}$/.test(String(sesudah.no_kartu))) throw ValidationError({ no_kartu: 'No. kartu BPJS harus 13 digit (atau isi NIK 16 digit untuk dicarikan No. kartunya)' });
  } else if (sesudah.no_sep) {
    throw ValidationError({ no_sep: 'Penjamin bukan BPJS — kosongkan No. SEP (hapus SEP aktif melalui menu BPJS → SEP bila perlu)' });
  }

  // SEP ditautkan: tidak boleh dipakai kunjungan lain.
  if (sesudah.no_sep && norm(sesudah.no_sep) !== norm(sebelum.no_sep)) {
    await validasiNoSep(conn, { noSep: sesudah.no_sep, kunjunganId: k.id, pasienId: k.pasien_id, noKartu: sesudah.no_kartu });
  }

  const penjaminBerubah = Number(sesudah.penjamin_id) !== Number(sebelum.penjamin_id);
  if (penjaminBerubah) await assertPenjaminUtamaDalamCob(conn, k.id, sesudah.penjamin_id);
  // Klaim JKN yang sudah final / terkirim mengunci penjamin & SEP.
  if (penjaminBerubah || norm(sesudah.no_sep) !== norm(sebelum.no_sep)) {
    const klaim = await queryOne('SELECT id, status FROM klaim WHERE kunjungan_id = ? LIMIT 1', [k.id], conn).catch(() => null);
    if (klaim && !KLAIM_BOLEH.includes(klaim.status)) {
      throw Conflict(`Klaim JKN kunjungan ini sudah berstatus ${klaim.status} — penjamin / SEP tidak bisa diubah`);
    }
  }

  // Tagihan: hanya TERBUKA yang boleh ikut berubah.
  const tagihan = await queryOne('SELECT id, no_tagihan, status, dibayar FROM tagihan WHERE kunjungan_id = ? FOR UPDATE', [k.id], conn);
  if (tagihan && ['FINAL', 'LUNAS'].includes(tagihan.status)) {
    throw new AppError(409, 'TAGIHAN_FINAL', `Tagihan ${tagihan.no_tagihan} sudah ${tagihan.status === 'LUNAS' ? 'lunas' : 'difinalkan'}. Minta kasir membuka kembali tagihan sebelum mengubah penjamin / SEP.`, {
      tagihan_id: tagihan.id,
      status: tagihan.status,
    });
  }
  if (tagihan && tagihan.status === 'TERBUKA' && penjaminBerubah) await assertNilaiBolehBerubah(conn, tagihan.id);

  return { sebelum, sesudah, tagihan: tagihan?.status === 'TERBUKA' ? tagihan : null, penjaminBerubah, jenisBaru: pj.jenis, penjaminNama: pj.nama };
}

/**
 * Terapkan dampak perubahan jaminan SETELAH baris kunjungan diperbarui:
 * hitung ulang tagihan, tautkan dokumen SEP lokal, catat riwayat, jadwalkan event.
 */
export async function selesaikanUbahJaminan(conn, k, siap, alasan, userId) {
  let hargaUlang = null;
  if (siap.tagihan && siap.penjaminBerubah) {
    await query('UPDATE tagihan SET penjamin_id = ? WHERE id = ?', [siap.sesudah.penjamin_id, siap.tagihan.id], conn);
    hargaUlang = await hargaUlangPenjamin(conn, siap.tagihan.id, siap.jenisBaru);
  }
  // No. kartu bisa terisi otomatis dari No. BPJS pasien → simpan nilai akhirnya.
  if (siap.sesudah.no_kartu !== undefined) await query('UPDATE kunjungan SET no_kartu = ? WHERE id = ?', [siap.sesudah.no_kartu, k.id], conn);
  if (siap.sesudah.no_sep) {
    await query("UPDATE bpjs_dokumen SET kunjungan_id = ?, pasien_id = COALESCE(pasien_id, ?) WHERE jenis = 'SEP' AND nomor = ? AND kunjungan_id IS NULL", [k.id, k.pasien_id, siap.sesudah.no_sep], conn);
  }
  const r = await query(
    'INSERT INTO kunjungan_penjamin_riwayat (kunjungan_id, sebelum, sesudah, alasan, tagihan_id, harga_ulang, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [k.id, JSON.stringify(siap.sebelum), JSON.stringify(siap.sesudah), String(alasan).trim().slice(0, 255), siap.tagihan?.id ?? null, hargaUlang ? JSON.stringify(hargaUlang) : null, userId ?? null],
    conn,
  );
  onCommit(conn, () => emitEvent('kunjungan.penjamin', { kunjunganId: k.id, tagihanId: siap.tagihan?.id ?? null, riwayatId: r.insertId }));
  return { riwayatId: r.insertId, hargaUlang };
}

/** Riwayat perubahan jaminan satu kunjungan (terbaru dulu). */
export async function riwayatJaminan(kunjunganId) {
  const rows = await query(
    `SELECT r.*, u.nama AS oleh FROM kunjungan_penjamin_riwayat r LEFT JOIN pengguna u ON u.id = r.created_by
      WHERE r.kunjungan_id = ? ORDER BY r.id DESC`,
    [kunjunganId],
  );
  const ids = [...new Set(rows.flatMap((r) => [r.sebelum?.penjamin_id, r.sesudah?.penjamin_id]).filter(Boolean))];
  const nama = ids.length ? new Map((await query('SELECT id, nama FROM penjamin WHERE id IN (?)', [ids])).map((p) => [p.id, p.nama])) : new Map();
  return rows.map((r) => ({
    ...r,
    penjamin_lama: nama.get(Number(r.sebelum?.penjamin_id)) ?? null,
    penjamin_baru: nama.get(Number(r.sesudah?.penjamin_id)) ?? null,
  }));
}
