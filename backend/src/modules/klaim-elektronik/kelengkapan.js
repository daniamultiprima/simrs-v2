/**
 * KELENGKAPAN KLAIM ELEKTRONIK — pengaturan & aturan audit pra-klaim tambahan.
 *
 * Dipanggil dari klaim/klaim.audit.js (audit pra-kirim). Sengaja hanya bergantung pada
 * db/pool (tanpa impor modul klaim) agar tidak membentuk impor melingkar.
 *
 * Aturan:
 *  - TTE_RESUME   : resume medis / ringkasan pulang sudah ditandatangani elektronik (TTE
 *                   tersertifikasi) oleh DPJP — syarat SEB klaim elektronik 2026.
 *  - BERKAS_KLAIM : berkas wajib (per file_class E-Klaim) sudah dibangkitkan & — bila E-Klaim
 *                   aktif — sudah terunggah (file_upload) sebelum claim_final.
 *
 * Gerbang (`gerbang_tte_resume`, `gerbang_berkas`) diatur di Pengaturan Klaim Elektronik:
 *   NONAKTIF   → aturan tidak dijalankan
 *   PERINGATAN → hanya peringatan (bawaan)
 *   WAJIB_RI   → error untuk rawat inap (TTE saja)
 *   WAJIB      → error untuk semua jenis rawat
 * Error baru berlaku pada tahap pra-final (klaim sudah GROUPED: new_claim sudah dibuat di E-Klaim,
 * berkas boleh diunggah "setelah new_claim dan sebelum claim_final" — Manual WS E-Klaim 5.8),
 * sehingga tidak menghalangi tahap koding/SIAP.
 */
import { query, queryOne } from '../../db/pool.js';

export const KUNCI_PENGATURAN = 'klaim_elektronik';
export const DEFAULT_PENGATURAN = {
  gerbang_tte_resume: 'PERINGATAN',
  gerbang_berkas: 'PERINGATAN',
  /** file_class yang wajib ada (bila datanya ada — mis. laboratorium hanya bila ada hasil lab). */
  berkas_wajib: ['resume_medis', 'tagihan', 'laboratorium', 'radiologi', 'ruang_rawat'],
  /** Setelah grouping berhasil: bangkitkan berkas yang belum ada lalu unggah otomatis ke E-Klaim. */
  unggah_otomatis: false,
  /** Ikutkan salinan SEP (file_class lain_lain) di paket berkas. */
  sertakan_sep: true,
  /** Persentase tambahan biaya naik kelas di atas kelas 1 (add_payment_pct), maks 75 (PMK 3/2023). */
  naik_kelas_pct_vip: 75,
};

export async function getPengaturanKlaimElektronik() {
  const row = await queryOne('SELECT nilai FROM pengaturan WHERE kunci = ?', [KUNCI_PENGATURAN]);
  const v = typeof row?.nilai === 'string' ? JSON.parse(row.nilai) : row?.nilai;
  return { ...DEFAULT_PENGATURAN, ...(v ?? {}) };
}

export async function setPengaturanKlaimElektronik(nilai, userId) {
  await query(
    'INSERT INTO pengaturan (kunci, nilai, is_publik, updated_by) VALUES (?, ?, 0, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai), updated_by = VALUES(updated_by)',
    [KUNCI_PENGATURAN, JSON.stringify(nilai), userId],
  );
}

/** Tahap pra-final: berkas & TTE harus beres sebelum claim_final. */
export const TAHAP_PRA_FINAL = ['GROUPED'];

/** Resume ber-TTE terbaru untuk kunjungan (dari alur pulang maupun unggahan manual di menu TTE). */
export const resumeTte = (kunjunganId) =>
  queryOne(
    `SELECT id, judul, status, penandatangan_id, lampiran_ttd_id, ditandatangani_at, provider FROM tte_dokumen
      WHERE kunjungan_id = ? AND jenis IN ('RESUME_MEDIS','RINGKASAN_PULANG') AND status <> 'DIBATALKAN'
      ORDER BY status = 'DITANDATANGANI' DESC, id DESC LIMIT 1`,
    [kunjunganId],
  );

/**
 * file_class yang berlaku untuk kunjungan (wajib menurut pengaturan ∩ data tersedia).
 * @returns {Promise<string[]>}
 */
export async function kelasWajib(kunjunganId, jenisRawat, pengaturan) {
  const wajib = new Set(pengaturan.berkas_wajib ?? []);
  const [lab, rad, resep] = await Promise.all([
    queryOne("SELECT COUNT(*) AS n FROM order_penunjang WHERE kunjungan_id = ? AND jenis = 'LAB' AND status = 'SELESAI'", [kunjunganId]),
    queryOne("SELECT COUNT(*) AS n FROM order_penunjang WHERE kunjungan_id = ? AND jenis = 'RADIOLOGI' AND status = 'SELESAI'", [kunjunganId]),
    queryOne("SELECT COUNT(*) AS n FROM resep WHERE kunjungan_id = ? AND status = 'DISERAHKAN'", [kunjunganId]),
  ]);
  const ada = { laboratorium: Number(lab.n) > 0, radiologi: Number(rad.n) > 0, resep_obat: Number(resep.n) > 0, ruang_rawat: jenisRawat === 'RI' };
  return [...wajib].filter((c) => (c in ada ? ada[c] : true));
}

/**
 * Aturan audit tambahan klaim elektronik.
 * @param {{ id:number, jenis:string }} k kunjungan
 * @param {object|null} klaim baris klaim (status menentukan tahap)
 * @param {{ eklaimAktif?: boolean }} [opsi]
 */
export async function aturanKlaimElektronik(k, klaim, { eklaimAktif = false } = {}) {
  const pg = await getPengaturanKlaimElektronik();
  const praFinal = TAHAP_PRA_FINAL.includes(klaim?.status);
  const out = [];

  if (pg.gerbang_tte_resume !== 'NONAKTIF') {
    const wajib = pg.gerbang_tte_resume === 'WAJIB' || (pg.gerbang_tte_resume === 'WAJIB_RI' && k.jenis === 'RI');
    const t = await resumeTte(k.id);
    const ok = t?.status === 'DITANDATANGANI';
    out.push({
      kode: 'TTE_RESUME',
      severity: wajib && praFinal ? 'error' : 'peringatan',
      ok,
      pesan: ok
        ? `Resume medis ber-TTE (${t.provider ?? 'PSrE'})`
        : t
          ? `Resume medis menunggu TTE DPJP (status ${t.status})`
          : 'Resume medis belum ditandatangani elektronik (TTE) oleh DPJP',
    });
  }

  if (pg.gerbang_berkas !== 'NONAKTIF') {
    const wajib = await kelasWajib(k.id, k.jenis, pg);
    const rows = await query("SELECT file_class, status FROM klaim_berkas WHERE kunjungan_id = ? AND status IN ('SIAP','MENGUNGGAH','TERUNGGAH','GAGAL')", [k.id]);
    const siap = new Set(rows.filter((r) => (eklaimAktif ? r.status === 'TERUNGGAH' : true)).map((r) => r.file_class));
    const kurang = wajib.filter((c) => !siap.has(c));
    const gagal = rows.filter((r) => r.status === 'GAGAL').length;
    out.push({
      kode: 'BERKAS_KLAIM',
      severity: pg.gerbang_berkas === 'WAJIB' && praFinal ? 'error' : 'peringatan',
      ok: kurang.length === 0,
      pesan: kurang.length
        ? `Berkas klaim elektronik belum ${eklaimAktif ? 'terunggah ke E-Klaim' : 'lengkap'}: ${kurang.join(', ')}${gagal ? ` (${gagal} gagal unggah)` : ''}`
        : `Berkas klaim elektronik lengkap (${wajib.length} kelas${eklaimAktif ? ', terunggah ke E-Klaim' : ''})`,
      detail: kurang,
    });
  }
  return out;
}
