/**
 * Ringkasan satu kehamilan (fungsi MURNI — diuji di tests/kia-maternal-rules.test.js):
 * UK & trimester hari ini, kategori risiko KSPR, cakupan K1–K6 per trimester, kunjungan dokter/USG,
 * kelengkapan 10T, TTD kumulatif, status Td, saran kunjungan ANC berikutnya, saran item KSPR dari
 * temuan ANC, peringatan klinis terkini, dan jadwal KF1–KF4 setelah persalinan.
 */
import {
  KATEGORI_RISIKO, TARGET_TTD, cakupanAnc, hphtDariHpl, jadwalKf, kelengkapan10T, kfBerikutnya, kodeKunjunganAnc, kunjunganBerikutnya,
  peringatanAnc, saranKsprDariAnc, statusTdTerakhir, trimester, usiaKehamilan,
} from './maternal.rules.js';

/**
 * @param {object} keh baris kia_kehamilan (kspr_item sudah array)
 * @param {object[]} anc kunjungan ANC kehamilan ini
 * @param {object[]} nifas kunjungan nifas kehamilan ini
 * @param {string} hariIni "YYYY-MM-DD" (zona RS)
 */
export function ringkasanKehamilan(keh, anc = [], nifas = [], hariIni) {
  const aktif = keh.status === 'AKTIF';
  const ukKini = aktif ? usiaKehamilan({ hpl: keh.hpl }, hariIni) : null;
  const cakupan = cakupanAnc(anc);
  const sepuluhT = kelengkapan10T(keh, anc);
  const ttd = anc.reduce((s, a) => s + (Number(a.ttd_diberikan_jumlah) || 0), 0);
  const terpilih = new Set(keh.kspr_item ?? []);
  const terakhir = [...anc].sort((a, b) => String(b.tanggal).localeCompare(String(a.tanggal)))[0] ?? null;
  const waktuSalin = keh.waktu_persalinan ?? (keh.status === 'SELESAI' && keh.tanggal_selesai ? `${keh.tanggal_selesai} 00:00:00` : null);
  return {
    hpl: keh.hpl,
    hpht_efektif: hphtDariHpl(keh.hpl),
    uk_kini: ukKini,
    trimester_kini: ukKini ? trimester(ukKini.minggu) : null,
    sisa_hari_hpl: aktif ? Math.max(0, ukKini ? 280 - ukKini.total_hari : 0) : null,
    kspr: { skor: keh.kspr_skor, kategori: keh.kspr_kategori, label: KATEGORI_RISIKO[keh.kspr_kategori] ?? keh.kspr_kategori },
    cakupan,
    kode_kunjungan: cakupan.kunjungan.map((k) => ({ ...k, kode: kodeKunjunganAnc(k.ke, k.trimester) })),
    sepuluh_t: sepuluhT,
    t10_kurang: sepuluhT.filter((t) => !t.lengkap).map((t) => t.kode),
    ttd_kumulatif: ttd,
    ttd_target: TARGET_TTD,
    status_td: statusTdTerakhir(anc),
    kunjungan_berikutnya: aktif ? kunjunganBerikutnya(keh, anc, hariIni) : null,
    saran_kspr: aktif ? saranKsprDariAnc(anc, { ukMingguKini: ukKini?.minggu ?? null }).filter((k) => !terpilih.has(k)) : [],
    peringatan_terakhir: terakhir ? peringatanAnc(terakhir) : [],
    nifas: waktuSalin
      ? { waktu_persalinan: waktuSalin, jadwal: jadwalKf(waktuSalin, nifas, hariIni), berikutnya: kfBerikutnya(waktuSalin, nifas, hariIni), jumlah: nifas.length }
      : null,
  };
}
