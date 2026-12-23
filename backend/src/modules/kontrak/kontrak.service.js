/**
 * LAYANAN KONTRAK PENJAMIN, HARGA OBAT PER PENJAMIN, MONITORING BIAYA JKN.
 *
 * Fungsi yang dipanggil modul lain:
 *   - terapkanKontrakJikaAda(conn, tagihanId)   ← dipanggil billing.finalkan
 *   - hargaJualPenjamin(conn, barangIds, jenis) ← dipanggil farmasi saat snapshot harga resep
 */
import { query, queryOne } from '../../db/pool.js';
import { Conflict, NotFound } from '../../core/errors.js';
import { formatDate } from '../../utils/date.js';
import { hitungKontrak, konfigRiskSharing } from './kontrak.calc.js';
import { daftarMonitorJkn, statusBiayaJkn } from '../billing/jkn-monitor.js';

const rp = (n) => Math.round(Number(n ?? 0));

/** Jenis penjamin yang memakai kontrak (BPJS diatur INA-CBG, UMUM bayar sendiri). */
export const JENIS_BERKONTRAK = ['ASURANSI', 'PERUSAHAAN', 'JAMINAN_LAIN'];

/** Ambil kontrak lengkap (header + aturan). */
export async function getKontrakLengkap(id, conn) {
  const k = await queryOne(
    `SELECT k.*, pj.nama AS penjamin_nama, pj.jenis AS penjamin_jenis, kl.nama AS kelas_hak_nama,
            -- Sama dengan daftar kontrak: tanpa kolom ini layar detail selalu "Belum mulai".
            (k.aktif = 1 AND CURDATE() BETWEEN k.berlaku_mulai AND k.berlaku_sampai) AS sedang_berlaku
       FROM kontrak_penjamin k JOIN penjamin pj ON pj.id = k.penjamin_id LEFT JOIN kelas kl ON kl.id = k.kelas_hak_id
      WHERE k.id = ? AND k.deleted_at IS NULL`,
    [id],
    conn,
  );
  if (!k) throw NotFound('Kontrak');
  const [diskon, eksklusi, tingkat, peserta] = await Promise.all([
    query('SELECT * FROM kontrak_diskon WHERE kontrak_id = ? ORDER BY sumber', [id], conn),
    query(
      `SELECT e.*, l.nama AS layanan_nama, b.nama AS barang_nama FROM kontrak_eksklusi e
         LEFT JOIN layanan l ON l.id = e.layanan_id LEFT JOIN barang b ON b.id = e.barang_id WHERE e.kontrak_id = ? ORDER BY e.id`,
      [id],
      conn,
    ),
    query('SELECT t.*, kl.nama AS kelas_hak_nama FROM kontrak_tingkat t LEFT JOIN kelas kl ON kl.id = t.kelas_hak_id WHERE t.kontrak_id = ? ORDER BY t.kode', [id], conn),
    queryOne('SELECT COUNT(*) AS n FROM kontrak_peserta WHERE kontrak_id = ? AND aktif = 1', [id], conn),
  ]);
  return { ...k, diskon, eksklusi, tingkat, jumlah_peserta: peserta.n };
}

/**
 * Cari kontrak aktif untuk penjamin pada tanggal tertentu + status kepesertaan pasien.
 * @returns {Promise<null | { kontrak, peserta, tingkat, alasanTidakDijamin?:string }>}
 */
export async function cariKontrak(conn, { penjaminId, pasienId, tanggal }) {
  const k = await queryOne(
    `SELECT k.* FROM kontrak_penjamin k
      WHERE k.penjamin_id = ? AND k.aktif = 1 AND k.deleted_at IS NULL AND ? BETWEEN k.berlaku_mulai AND k.berlaku_sampai
      ORDER BY k.berlaku_mulai DESC LIMIT 1`,
    [penjaminId, tanggal],
    conn,
  );
  if (!k) return null;
  const peserta = pasienId
    ? await queryOne('SELECT * FROM kontrak_peserta WHERE kontrak_id = ? AND pasien_id = ? AND aktif = 1', [k.id, pasienId], conn)
    : null;
  const tingkat = peserta?.tingkat_id ? await queryOne('SELECT * FROM kontrak_tingkat WHERE id = ?', [peserta.tingkat_id], conn) : null;
  const alasan = k.hanya_peserta && !peserta ? 'Pasien tidak terdaftar sebagai peserta kontrak' : undefined;
  return { kontrak: k, peserta, tingkat, alasanTidakDijamin: alasan };
}

/**
 * Sisa plafon tahunan peserta (null = tanpa batas). Pemakaian = tanggungan kontrak pada tagihan
 * satu penjamin (tagihan_kontrak) + porsi penjamin pada tagihan multi-penjamin (tagihan_porsi_penjamin).
 */
async function sisaPlafonTahunan(conn, { kontrak, tingkat, pasienId, tahun, kecualiTagihanId }) {
  const plafon = tingkat?.plafon_tahunan ?? kontrak.plafon_tahunan;
  if (plafon == null) return null;
  const used = await queryOne(
    `SELECT (SELECT COALESCE(SUM(tk.ditanggung), 0)
               FROM tagihan_kontrak tk JOIN tagihan t ON t.id = tk.tagihan_id
               LEFT JOIN kunjungan k ON k.id = t.kunjungan_id
              WHERE tk.kontrak_id = ? AND tk.tahun = ? AND k.pasien_id = ? AND tk.tagihan_id <> ? AND t.status <> 'BATAL')
          + (SELECT COALESCE(SUM(tp.nominal), 0)
               FROM tagihan_porsi_penjamin tp JOIN tagihan t ON t.id = tp.tagihan_id
               LEFT JOIN kunjungan k ON k.id = t.kunjungan_id
              WHERE tp.kontrak_id = ? AND tp.tahun = ? AND k.pasien_id = ? AND tp.tagihan_id <> ? AND t.status <> 'BATAL') AS n`,
    [kontrak.id, tahun, pasienId, kecualiTagihanId ?? 0, kontrak.id, tahun, pasienId, kecualiTagihanId ?? 0],
    conn,
  );
  return Math.max(0, rp(plafon) - rp(used.n));
}

/** Kunjungan memakai multi-penjamin (COB) → kontrak dihitung per penjamin oleh billing/porsi-penjamin.js. */
export async function kunjunganMultiPenjamin(conn, kunjunganId) {
  if (!kunjunganId) return false;
  const r = await queryOne('SELECT COUNT(*) AS n FROM kunjungan_penjamin_cob WHERE kunjungan_id = ?', [kunjunganId], conn);
  return Number(r.n) > 0;
}

/** Tarif kamar hak kelas (dasar selisih naik kelas kontrak). */
async function tarifKamarHak(conn, kelasHak) {
  if (!kelasHak) return null;
  const r = await queryOne('SELECT MIN(tarif_harian) AS t FROM kamar WHERE kelas_id = ? AND aktif = 1 AND deleted_at IS NULL', [kelasHak], conn);
  return r?.t != null ? Number(r.t) : null;
}

/** Item tagihan + id layanan/barang (untuk eksklusi) — hanya item aktif. */
export async function itemsUntukKontrak(conn, tagihanId) {
  return query(
    `SELECT ti.id, ti.sumber, ti.ref_tipe, ti.ref_id, ti.deskripsi, ti.qty, ti.harga, ti.subtotal,
            COALESCE(CASE WHEN ti.ref_tipe = 'tindakan' THEN td.layanan_id END, ti.layanan_id) AS layanan_id, -- ti.layanan_id: item manual kasir
            CASE WHEN ti.ref_tipe = 'resep_item' THEN ri.barang_id END AS barang_id
       FROM tagihan_item ti
       LEFT JOIN tindakan td ON ti.ref_tipe = 'tindakan' AND td.id = ti.ref_id
       LEFT JOIN resep_item ri ON ti.ref_tipe = 'resep_item' AND ri.id = ti.ref_id
      WHERE ti.tagihan_id = ? AND ti.deleted_at IS NULL`,
    [tagihanId],
    conn,
  );
}

/**
 * Simulasikan penerapan kontrak pada tagihan (tanpa menyimpan).
 * @returns {Promise<null | object>} null bila tagihan tidak memakai kontrak
 */
export async function simulasiKontrak(conn, tagihanId) {
  const t = await queryOne(
    `SELECT t.*, pj.jenis AS penjamin_jenis, k.pasien_id, k.waktu_daftar, k.kelas_id, k.jenis AS kunjungan_jenis
       FROM tagihan t JOIN penjamin pj ON pj.id = t.penjamin_id LEFT JOIN kunjungan k ON k.id = t.kunjungan_id WHERE t.id = ?`,
    [tagihanId],
    conn,
  );
  if (!t) throw NotFound('Tagihan');
  if (!JENIS_BERKONTRAK.includes(t.penjamin_jenis) || !t.kunjungan_id) return null;
  // Multi-penjamin: kontrak tiap penjamin dihitung di billing/porsi-penjamin.js (batasKontrakCob).
  if (await kunjunganMultiPenjamin(conn, t.kunjungan_id)) return null;

  const tanggal = (t.waktu_daftar ?? formatDate()).slice(0, 10);
  const found = await cariKontrak(conn, { penjaminId: t.penjamin_id, pasienId: t.pasien_id, tanggal });
  if (!found) return null;
  const { kontrak, peserta, tingkat, alasanTidakDijamin } = found;
  const items = await itemsUntukKontrak(conn, tagihanId);

  // Tidak memenuhi syarat → semua dibayar pasien (tetap dicatat agar terlihat alasannya).
  if (alasanTidakDijamin) {
    const total = items.reduce((a, it) => a + rp(it.subtotal), 0);
    return { kontrak, peserta, tingkat, alasan: alasanTidakDijamin, hasil: { total, diskon: 0, ditanggung: 0, bagian_pasien: total, rincian: { alasan: alasanTidakDijamin } } };
  }

  const [diskon, eksklusi] = await Promise.all([
    query('SELECT sumber, tipe, nilai FROM kontrak_diskon WHERE kontrak_id = ?', [kontrak.id], conn),
    query('SELECT jenis, layanan_id, barang_id, sumber FROM kontrak_eksklusi WHERE kontrak_id = ?', [kontrak.id], conn),
  ]);
  const tahun = Number(tanggal.slice(0, 4));
  const hasil = hitungKontrak(items, {
    diskon,
    eksklusi,
    plafonKunjungan: tingkat?.plafon_kunjungan ?? kontrak.plafon_kunjungan,
    sisaPlafonTahunan: await sisaPlafonTahunan(conn, { kontrak, tingkat, pasienId: t.pasien_id, tahun, kecualiTagihanId: tagihanId }),
    tarifHakKamar: await tarifKamarHak(conn, tingkat?.kelas_hak_id ?? kontrak.kelas_hak_id),
    // Risk sharing POJK 36/2025 — hanya bila diaktifkan di kontrak (bawaan nonaktif).
    riskSharing: konfigRiskSharing(kontrak, tingkat, { jenisKunjungan: t.kunjungan_jenis, tanggal }),
  });
  return { kontrak, peserta, tingkat, tahun, hasil };
}

/**
 * Terapkan kontrak saat tagihan difinalkan (dipanggil di DALAM transaksi finalkan).
 * Mengisi tagihan.diskon & tagihan.ditanggung, dan menyimpan rinciannya.
 * Tidak melakukan apa-apa bila tagihan tidak memakai kontrak.
 */
export async function terapkanKontrakJikaAda(conn, tagihanId) {
  const sim = await simulasiKontrak(conn, tagihanId);
  if (!sim) return null;
  const { kontrak, peserta, hasil } = sim;
  const t = await queryOne('SELECT dibayar FROM tagihan WHERE id = ?', [tagihanId], conn);
  if (rp(hasil.bagian_pasien) < rp(t.dibayar)) {
    throw Conflict('Bagian pasien menurut kontrak lebih kecil dari yang sudah dibayar. Batalkan pembayaran terlebih dahulu.');
  }
  // Kontrak diterapkan → nilai manual kasir (bila ada) sengaja diganti: tanda override dihapus.
  await query('UPDATE tagihan SET diskon = ?, ditanggung = ?, penyesuaian_manual = 0, kontrak_dilewati_alasan = NULL WHERE id = ?', [hasil.diskon, hasil.ditanggung, tagihanId], conn);
  // Satu penjamin: sisa pembagian multi-penjamin lama (bila pernah) dibuang agar Σ porsi = ditanggung.
  await query('DELETE FROM tagihan_porsi_penjamin WHERE tagihan_id = ?', [tagihanId], conn);
  await query(
    `INSERT INTO tagihan_kontrak (tagihan_id, kontrak_id, peserta_id, diskon, ditanggung, bagian_pasien, rincian, tahun)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE kontrak_id = VALUES(kontrak_id), peserta_id = VALUES(peserta_id), diskon = VALUES(diskon),
       ditanggung = VALUES(ditanggung), bagian_pasien = VALUES(bagian_pasien), rincian = VALUES(rincian), tahun = VALUES(tahun), dihitung_at = NOW()`,
    [tagihanId, kontrak.id, peserta?.id ?? null, hasil.diskon, hasil.ditanggung, hasil.bagian_pasien, JSON.stringify(hasil.rincian), sim.tahun ?? new Date().getFullYear()],
    conn,
  );
  return hasil;
}

/**
 * BATAS TANGGUNGAN KONTRAK untuk satu penjamin dalam multi-penjamin (COB): eksklusi, selisih hak kelas,
 * plafon kunjungan & sisa plafon tahunan — TANPA diskon kontrak (diskon tagihan berlaku untuk semua
 * penjamin dan diterapkan lebih dulu); risk sharing dikembalikan sebagai konfigurasi dan dihitung pada
 * porsi akhir oleh billing/cob.calc.js.
 * @returns {Promise<null | { kontrak, peserta, tingkat, tahun:number, batas:number, rincian?:object, riskSharing:object|null, alasanNol:string|null }>}
 *   null = penjamin bukan jenis berkontrak / tidak punya kontrak aktif (tanpa batas kontrak).
 */
export async function batasKontrakCob(conn, { penjaminId, penjaminJenis, pasienId, tanggal, jenisKunjungan, items, tagihanId }) {
  if (!JENIS_BERKONTRAK.includes(penjaminJenis)) return null;
  const found = await cariKontrak(conn, { penjaminId, pasienId, tanggal });
  if (!found) return null;
  const { kontrak, peserta, tingkat, alasanTidakDijamin } = found;
  const tahun = Number(String(tanggal).slice(0, 4));
  if (alasanTidakDijamin) return { kontrak, peserta, tingkat, tahun, batas: 0, riskSharing: null, alasanNol: alasanTidakDijamin };
  const eksklusi = await query('SELECT jenis, layanan_id, barang_id, sumber FROM kontrak_eksklusi WHERE kontrak_id = ?', [kontrak.id], conn);
  const hasil = hitungKontrak(items, {
    diskon: [],
    eksklusi,
    plafonKunjungan: tingkat?.plafon_kunjungan ?? kontrak.plafon_kunjungan,
    sisaPlafonTahunan: await sisaPlafonTahunan(conn, { kontrak, tingkat, pasienId, tahun, kecualiTagihanId: tagihanId }),
    tarifHakKamar: await tarifKamarHak(conn, tingkat?.kelas_hak_id ?? kontrak.kelas_hak_id),
  });
  return {
    kontrak, peserta, tingkat, tahun,
    batas: hasil.ditanggung,
    rincian: hasil.rincian,
    riskSharing: konfigRiskSharing(kontrak, tingkat, { jenisKunjungan, tanggal }),
    alasanNol: null,
  };
}

/** Cek jaminan sebelum pelayanan (eligibilitas & sisa plafon). */
export async function cekJaminan({ pasienId, penjaminId, tanggal }) {
  const tgl = tanggal ?? formatDate();
  const pj = await queryOne('SELECT id, nama, jenis FROM penjamin WHERE id = ? AND deleted_at IS NULL', [penjaminId]);
  if (!pj) throw NotFound('Penjamin');
  const found = await cariKontrak(undefined, { penjaminId, pasienId, tanggal: tgl });
  if (!found) return { penjamin: pj, dijamin: false, alasan: 'Tidak ada kontrak aktif untuk penjamin ini pada tanggal tersebut' };
  const { kontrak, peserta, tingkat, alasanTidakDijamin } = found;
  const sisa = await sisaPlafonTahunan(undefined, { kontrak, tingkat, pasienId, tahun: Number(tgl.slice(0, 4)), kecualiTagihanId: 0 });
  return {
    penjamin: pj,
    dijamin: !alasanTidakDijamin,
    alasan: alasanTidakDijamin ?? null,
    kontrak: { id: kontrak.id, no_kontrak: kontrak.no_kontrak, nama: kontrak.nama, berlaku_sampai: kontrak.berlaku_sampai, wajib_jaminan: Boolean(kontrak.wajib_jaminan) },
    peserta: peserta ? { id: peserta.id, no_peserta: peserta.no_peserta, hubungan: peserta.hubungan } : null,
    tingkat: tingkat ? { kode: tingkat.kode, nama: tingkat.nama } : null,
    plafon_kunjungan: tingkat?.plafon_kunjungan ?? kontrak.plafon_kunjungan,
    sisa_plafon_tahunan: sisa,
  };
}

// =============================================================================
// HARGA OBAT PER JENIS PENJAMIN
// =============================================================================
/**
 * Harga jual per barang untuk jenis penjamin tertentu.
 * Prioritas: aturan khusus barang > aturan golongan > aturan default jenis > barang.harga_jual.
 * @returns {Promise<Map<number, number>>}
 */
export async function hargaJualPenjamin(conn, barangIds, penjaminJenis) {
  const ids = [...new Set(barangIds.map(Number))].filter(Boolean);
  const out = new Map();
  if (!ids.length) return out;
  const barang = await query('SELECT id, golongan, harga_beli, harga_jual FROM barang WHERE id IN (?)', [ids], conn);
  const rules = penjaminJenis
    ? await query('SELECT * FROM harga_penjamin WHERE penjamin_jenis = ? AND (barang_id IN (?) OR barang_id IS NULL)', [penjaminJenis, ids], conn)
    : [];
  const hitungDari = (rule, b) => (rule.harga_tetap != null ? rp(rule.harga_tetap) : rp(Number(b.harga_beli) * (1 + Number(rule.margin_persen) / 100)));
  for (const b of barang) {
    const rule =
      rules.find((r) => Number(r.barang_id) === b.id) ??
      rules.find((r) => r.barang_id == null && r.golongan && r.golongan === b.golongan) ??
      rules.find((r) => r.barang_id == null && !r.golongan);
    // Aturan margin tanpa harga beli → jatuh ke harga jual standar (hindari harga 0).
    const harga = rule && (rule.harga_tetap != null || Number(b.harga_beli) > 0) ? hitungDari(rule, b) : rp(b.harga_jual);
    out.set(b.id, harga);
  }
  return out;
}

// =============================================================================
// MONITORING BIAYA JKN BERJALAN (v1 "limit price") — logika di billing/jkn-monitor.js
// (hak kelas RI, kamar berjalan, naik kelas, ambang 75/90/100%). Fungsi di sini dipertahankan
// untuk rute /kontrak/monitoring-jkn yang sudah ada.
// =============================================================================

/** Daftar kunjungan JKN aktif beserta persentase biaya terhadap estimasi. */
export async function monitoringJkn(filter = {}) {
  return daftarMonitorJkn(filter);
}

/** Status biaya satu kunjungan (chip di RME). null bila bukan pasien JKN. */
export async function monitoringKunjungan(kunjunganId) {
  return statusBiayaJkn(kunjunganId);
}
