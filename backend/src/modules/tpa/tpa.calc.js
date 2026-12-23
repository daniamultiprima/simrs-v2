/**
 * PERHITUNGAN & ATURAN STATUS BRIDGING TPA — fungsi MURNI (tanpa database) agar mudah diuji (N3-05).
 *
 * Angka penjaminan TIDAK dihitung ulang di sini: porsi penjamin/pasien atas tagihan berjalan berasal dari
 * modul kontrak/billing (simulasiKontrak, hitungPorsi). Fungsi di sini hanya:
 *   - estimasi nilai GL awal dari estimasi biaya + plafon kontrak + risk sharing (POJK 36/2025),
 *   - pemakaian GL (tanggungan berjalan vs nilai GL) & saran tambahan,
 *   - pemetaan status TPA → status SIMRS dan transisi status kasus.
 */
import { hitungRiskSharing } from '../kontrak/kontrak.calc.js';

const rp = (n) => Math.round(Number(n ?? 0));

/** Ambil nilai bersarang "a.b.c" (hanya properti milik sendiri — aman dari prototype). */
export function ambilField(obj, path) {
  if (!path) return undefined;
  return String(path)
    .split('.')
    .reduce((o, k) => (o != null && typeof o === 'object' && Object.hasOwn(o, k) ? o[k] : undefined), obj);
}

const daftar = (s, bawaan) =>
  String(s || bawaan)
    .split(',')
    .map((x) => x.trim().toUpperCase())
    .filter(Boolean);

/**
 * Petakan nilai status asli TPA ke status SIMRS. Nilai yang tidak dikenali dianggap MENUNGGU
 * (aman: tidak pernah dianggap disetujui tanpa kepastian).
 * @returns {'DISETUJUI'|'DITOLAK'|'MENUNGGU'}
 */
export function petakanStatus(nilai, { setuju, tolak, menunggu } = {}) {
  const v = String(nilai ?? '').trim().toUpperCase();
  if (!v) return 'MENUNGGU';
  if (daftar(tolak, 'REJECTED,DECLINED,DENIED,R').includes(v)) return 'DITOLAK';
  if (daftar(setuju, 'APPROVED,A').includes(v)) return 'DISETUJUI';
  if (daftar(menunggu, 'PENDING,REVIEW,P').includes(v)) return 'MENUNGGU';
  return 'MENUNGGU';
}

/** true/"Y"/"YES"/"ELIGIBLE"/"ACTIVE"/1 → true; selain itu false. */
export function nilaiEligible(v) {
  if (v === true || v === 1) return true;
  return ['Y', 'YES', 'TRUE', '1', 'ELIGIBLE', 'ACTIVE', 'AKTIF'].includes(String(v ?? '').trim().toUpperCase());
}

/**
 * Estimasi nilai GL awal yang diajukan dari estimasi biaya pelayanan.
 *   dijamin       = MIN(estimasi, plafon kunjungan, sisa plafon tahunan)   (null = tanpa batas)
 *   risk sharing  = hitungRiskSharing(dijamin, konfigurasi kontrak)        (POJK 36/2025, bila aktif)
 *   diajukan      = dijamin − risk sharing
 *   bagian pasien = estimasi − diajukan
 * Invarian: diajukan + bagian_pasien === estimasi.
 */
export function estimasiPengajuan({ estimasi, plafonKunjungan = null, sisaPlafonTahunan = null, riskSharing = null }) {
  const e = Math.max(0, rp(estimasi));
  const batas = [plafonKunjungan, sisaPlafonTahunan].filter((v) => v !== null && v !== undefined).map((v) => Math.max(0, rp(v)));
  const limit = batas.length ? Math.min(...batas) : Infinity;
  const dijamin = Math.min(e, limit);
  const rs = hitungRiskSharing(dijamin, riskSharing);
  const diajukan = dijamin - rs;
  return {
    estimasi: e,
    plafon_berlaku: Number.isFinite(limit) ? limit : null,
    kelebihan_plafon: e - dijamin,
    risk_sharing: rs,
    nilai_diajukan: diajukan,
    bagian_pasien: e - diajukan,
  };
}

/** DISETUJUI penuh atau sebagian (nilai disetujui < diajukan). */
export function kategoriPersetujuan(diajukan, disetujui) {
  if (disetujui == null) return 'DISETUJUI';
  return rp(disetujui) < rp(diajukan) ? 'DISETUJUI_SEBAGIAN' : 'DISETUJUI';
}

/**
 * Pemakaian GL: tanggungan penjamin atas biaya berjalan dibanding nilai GL disetujui.
 *   level  : BELUM_ADA_GL | AMAN | WASPADA (≥ ambang%) | MELEWATI (≥ 100%)
 *   saran  : tambahan agar pemakaian kembali ke ambang, dibulatkan ke atas Rp100.000 (0 bila AMAN)
 */
export function pemakaianGl({ tanggungan, nilaiGl, ambangPersen = 80 }) {
  const t = Math.max(0, rp(tanggungan));
  const gl = Math.max(0, rp(nilaiGl));
  const ambang = Math.min(100, Math.max(50, Number(ambangPersen) || 80));
  if (!gl) return { persen: null, level: 'BELUM_ADA_GL', kekurangan: t, saran_tambahan: 0 };
  const persen = Math.round((t / gl) * 1000) / 10;
  const level = persen >= 100 ? 'MELEWATI' : persen >= ambang ? 'WASPADA' : 'AMAN';
  const kekurangan = Math.max(0, t - gl);
  let saran = 0;
  if (level !== 'AMAN') saran = Math.max(100_000, Math.ceil((t * 100) / ambang / 100_000) * 100_000 - gl);
  return { persen, level, kekurangan, saran_tambahan: Math.max(0, saran) };
}

/** Status kasus setelah keputusan atas transaksi jenis tertentu. */
export function statusKasusSetelah(jenis, statusTransaksi) {
  const setuju = statusTransaksi === 'DISETUJUI' || statusTransaksi === 'DISETUJUI_SEBAGIAN';
  const tolak = statusTransaksi === 'DITOLAK';
  switch (jenis) {
    case 'GL_AWAL':
      return setuju ? 'GL_DISETUJUI' : tolak ? 'GL_DITOLAK' : 'GL_MENUNGGU';
    case 'TAMBAHAN':
      return 'GL_DISETUJUI'; // keputusan tambahan tidak membatalkan GL yang sudah disetujui
    case 'FINAL':
      return setuju ? 'FINAL_DISETUJUI' : tolak ? 'FINAL_DITOLAK' : 'FINAL_MENUNGGU';
    case 'KLAIM':
      return setuju ? 'KLAIM_DITERIMA' : tolak ? 'KLAIM_DITOLAK' : 'KLAIM_MENUNGGU';
    default:
      return null;
  }
}

/** Status kasus saat transaksi baru dikirim (belum ada keputusan). */
export const STATUS_SAAT_AJUKAN = { GL_AWAL: 'GL_MENUNGGU', TAMBAHAN: null, FINAL: 'FINAL_MENUNGGU', KLAIM: 'KLAIM_MENUNGGU' };

/**
 * Boleh mengajukan transaksi `jenis` pada kasus berstatus `status`? null = boleh, string = alasan tidak boleh.
 * @param {{ status:string, jenisLayanan:'RJ'|'IGD'|'RI', wajibGlRi:boolean, adaMenunggu:boolean }} k
 */
export function alasanTidakBoleh(jenis, { status, jenisLayanan, wajibGlRi, adaMenunggu }) {
  if (status === 'BATAL') return 'Kasus sudah dibatalkan';
  if (adaMenunggu) return 'Masih ada pengajuan yang menunggu keputusan TPA — cek status terlebih dahulu';
  switch (jenis) {
    case 'GL_AWAL':
      return ['BARU', 'GL_DITOLAK'].includes(status) ? null : 'GL awal hanya bisa diajukan pada kasus baru atau setelah GL ditolak';
    case 'TAMBAHAN':
      return status === 'GL_DISETUJUI' ? null : 'Tambahan GL hanya bisa diajukan setelah GL awal disetujui (dan sebelum LOG final)';
    case 'FINAL': {
      // FINAL_DISETUJUI: revisi LOG final (biaya bertambah sebelum pulang) — klaim belum dikirim.
      if (['GL_DISETUJUI', 'FINAL_DITOLAK', 'FINAL_DISETUJUI'].includes(status)) return null;
      if (['BARU', 'GL_DITOLAK'].includes(status) && !(jenisLayanan === 'RI' && wajibGlRi)) return null;
      return jenisLayanan === 'RI' && wajibGlRi && ['BARU', 'GL_DITOLAK'].includes(status)
        ? 'Rawat inap: GL awal wajib disetujui sebelum LOG final'
        : 'LOG final tidak dapat diajukan pada status ini';
    }
    case 'KLAIM':
      return ['FINAL_DISETUJUI', 'KLAIM_DITOLAK'].includes(status) ? null : 'Klaim hanya bisa dikirim setelah LOG final disetujui';
    default:
      return 'Jenis pengajuan tidak dikenal';
  }
}

/** Nilai GL baru setelah tambahan disetujui. */
export function nilaiGlSetelahTambahan(nilaiGlLama, disetujui, kumulatif) {
  const lama = Math.max(0, rp(nilaiGlLama));
  const d = Math.max(0, rp(disetujui));
  return kumulatif ? Math.max(lama, d) : lama + d;
}
