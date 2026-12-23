/**
 * LOGIKA RAWAT INAP: penempatan bed, pindah kamar, biaya kamar, pulang.
 *
 * Aturan biaya kamar (dapat disesuaikan kebijakan RS):
 *  - Dihitung per MALAM menginap di tiap penempatan (segmen) bed:
 *      hari = selisih tanggal kalender keluar − masuk
 *  - Total minimal 1 hari: pasien yang masuk & pulang di hari yang sama
 *    tetap dikenakan 1 hari (dibebankan ke segmen terakhir).
 *  - Pindah kamar di hari yang sama tidak menimbulkan biaya ganda.
 *  - Tarif di-snapshot saat pasien masuk bed (kunjungan_bed.tarif_harian).
 *
 * Anti-tabrakan alokasi bed (dua perawat memilih bed yang sama):
 *  - tahanan singkat bed_tahan saat bed dipilih di dialog (cekTahanBed / notifyTahan);
 *  - admisi & pindah mengunci baris tempat_tidur (FOR UPDATE) + UPDATE bersyarat
 *    (status KOSONG/DIPESAN & kunjungan_id NULL) → pemenang tunggal, sisanya 409;
 *  - jaring pengaman DB: UNIQUE tempat_tidur.kunjungan_id & satu segmen kunjungan_bed terbuka per bed.
 */
import { emitEvent, onCommit } from '../../core/events.js';
import { query, queryOne } from '../../db/pool.js';
import { Conflict, NotFound } from '../../core/errors.js';
import { upsertItemByRef, removeItemByRef } from '../billing/billing.core.js';
import { emitTo } from '../../realtime/socket.js';

const parse = (s) => (s instanceof Date ? s : new Date(String(s).replace(' ', 'T')));

/** Jumlah malam antara dua waktu (berdasarkan tanggal kalender). */
export function hitungMalam(masuk, keluar) {
  const a = parse(masuk);
  const b = parse(keluar);
  const d0 = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const d1 = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.max(0, Math.round((d1 - d0) / 86_400_000));
}

/** Ambil segmen bed sebuah kunjungan (terkunci untuk diubah). */
async function getSegments(conn, kunjunganId) {
  return query(
    `SELECT kb.*, km.nama AS kamar_nama, km.unit_id, kl.nama AS kelas_nama, tt.kode AS bed_kode
       FROM kunjungan_bed kb
       JOIN tempat_tidur tt ON tt.id = kb.tempat_tidur_id
       JOIN kamar km ON km.id = tt.kamar_id
       JOIN kelas kl ON kl.id = kb.kelas_id
      WHERE kb.kunjungan_id = ? ORDER BY kb.masuk_at, kb.id FOR UPDATE`,
    [kunjunganId],
    conn,
  );
}

/**
 * Hitung (ulang) biaya kamar seluruh segmen sampai waktu `sampai`.
 * Segmen yang masih terbuka dihitung sampai `sampai` (estimasi berjalan).
 * Wajib dipanggil di dalam transaksi.
 * @returns {Promise<{ total_hari:number, total_biaya:number }>}
 */
export async function chargeRoom(conn, kunjunganId, sampai) {
  const segs = await getSegments(conn, kunjunganId);
  if (!segs.length) return { total_hari: 0, total_biaya: 0 };

  const nights = segs.map((s) => hitungMalam(s.masuk_at, s.keluar_at ?? sampai));
  if (nights.reduce((a, b) => a + b, 0) === 0) nights[nights.length - 1] = 1; // minimal 1 hari

  let totalBiaya = 0;
  for (const [i, s] of segs.entries()) {
    if (nights[i] > 0) {
      await upsertItemByRef(conn, {
        kunjunganId,
        sumber: 'KAMAR',
        refTipe: 'kunjungan_bed',
        refId: s.id,
        deskripsi: `Kamar ${s.kamar_nama} (${s.kelas_nama}) — bed ${s.bed_kode}`,
        unitId: s.unit_id,
        qty: nights[i],
        harga: Number(s.tarif_harian),
        waktu: s.masuk_at,
      });
      totalBiaya += nights[i] * Number(s.tarif_harian);
    } else {
      await removeItemByRef(conn, 'kunjungan_bed', s.id);
    }
  }
  return { total_hari: nights.reduce((a, b) => a + b, 0), total_biaya: totalBiaya };
}

/** Kirim notifikasi perubahan bed ke layar bed board. */
export function notifyBed(unitIds) {
  for (const u of new Set(unitIds.filter(Boolean))) emitTo(`unit:${u}`, 'bed:update', { unitId: u });
  emitTo('unit:RI', 'bed:update', {});
  // Papan okupansi realtime (modul bed) — room ber-izin bed.lihat / rawat_inap.lihat; payload tanpa data pasien.
  emitTo('bed:papan', 'bed:update', {});
  // Integrasi (Aplicares BPJS, SIRANAP) mendengar event ini. Dipanggil saat transaksi
  // sudah selesai dijalankan; pendengar membaca ulang data terbaru dari database.
  emitEvent('bed.berubah', { unitIds: [...new Set(unitIds.filter(Boolean))] });
}

// =============================================================================
// TAHANAN BED (bed_tahan, migrasi 814) — cegah dua petugas memilih bed yang sama
// =============================================================================
/** Lama tahanan bed sejak dipilih / diperpanjang terakhir (dialog memperpanjang tiap ± 2 menit). */
export const TAHAN_MENIT = 5;

/**
 * Tolak bila bed sedang DITAHAN petugas lain (tahanan belum kedaluwarsa).
 * Wajib di dalam transaksi SETELAH baris tempat_tidur dikunci (FOR UPDATE).
 * Tahanan milik pengguna yang sama (tab/dialog lain) tidak menghalangi.
 */
export async function cekTahanBed(conn, bedId, userId) {
  const t = await queryOne(
    "SELECT pengguna_id, pengguna_nama, DATE_FORMAT(kedaluwarsa_at, '%H:%i') AS sampai FROM bed_tahan WHERE tempat_tidur_id = ? AND kedaluwarsa_at > NOW() FOR UPDATE",
    [bedId],
    conn,
  );
  if (t && Number(t.pengguna_id) !== Number(userId)) {
    throw Object.assign(Conflict(`Bed sedang dipilih oleh ${t.pengguna_nama || 'petugas lain'} (ditahan s.d. ${t.sampai}). Pilih bed lain atau tunggu sampai dilepas.`), {
      code: 'BED_DITAHAN',
      details: { tempat_tidur_id: `Sedang dipilih oleh ${t.pengguna_nama || 'petugas lain'}` },
    });
  }
}

/** Hapus tahanan bed (setelah bed benar-benar ditempati / dipesan). */
export async function lepasTahanBed(conn, bedId) {
  await query('DELETE FROM bed_tahan WHERE tempat_tidur_id = ?', [bedId], conn);
}

/**
 * Siarkan perubahan tahanan (ringan — TIDAK memicu integrasi Aplicares/SIRANAP seperti bed.berubah).
 * Payload tanpa data pasien: id bed + nama petugas yang menahan.
 */
export function notifyTahan(payload) {
  emitTo('unit:RI', 'bed:tahan', payload);
  emitTo('bed:papan', 'bed:tahan', payload);
}

/**
 * KONTRAK dengan modul kunjungan — dipanggil saat pasien rawat inap PULANG.
 *  1. Tutup segmen bed yang masih terbuka (keluar_at = waktuKeluar)
 *  2. Hitung final biaya kamar seluruh segmen → item tagihan KAMAR
 *  3. Bebaskan bed (status DIBERSIHKAN, siap dibersihkan petugas)
 *
 * @param {import('mysql2/promise').PoolConnection} conn  koneksi transaksi
 * @param {number} kunjunganId
 * @param {string} waktuKeluar  'YYYY-MM-DD HH:mm:ss'
 */
export async function releaseBedAndChargeRoom(conn, kunjunganId, waktuKeluar) {
  const k = await queryOne('SELECT id, jenis, tempat_tidur_id, unit_id FROM kunjungan WHERE id = ? FOR UPDATE', [kunjunganId], conn);
  if (!k) throw NotFound('Kunjungan');
  if (k.jenis !== 'RI') return { total_hari: 0, total_biaya: 0 };

  const open = await queryOne('SELECT id, masuk_at FROM kunjungan_bed WHERE kunjungan_id = ? AND keluar_at IS NULL ORDER BY id DESC LIMIT 1 FOR UPDATE', [kunjunganId], conn);
  if (open && parse(waktuKeluar) < parse(open.masuk_at)) throw Conflict('Waktu pulang tidak boleh lebih awal dari waktu masuk kamar');
  await query('UPDATE kunjungan_bed SET keluar_at = ? WHERE kunjungan_id = ? AND keluar_at IS NULL', [waktuKeluar, kunjunganId], conn);

  const biaya = await chargeRoom(conn, kunjunganId, waktuKeluar);

  // Bebaskan bed yang ditempati kunjungan ini (bisa saja berbeda bila data lama tidak konsisten).
  await query("UPDATE tempat_tidur SET status = 'DIBERSIHKAN', kunjungan_id = NULL WHERE kunjungan_id = ?", [kunjunganId], conn);
  // Dipanggil di dalam transaksi pulang → kabari SETELAH commit.
  onCommit(conn, () => notifyBed([k.unit_id]));
  return biaya;
}
