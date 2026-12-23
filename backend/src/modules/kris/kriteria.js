/**
 * 12 KRITERIA KELAS RAWAT INAP STANDAR (KRIS) — Perpres 59/2024 Ps. 46A ayat (1).
 *
 * Sumber butir & angka teknis (diperiksa November 2026):
 *   - Perpres 59/2024 tentang Perubahan Ketiga Perpres 82/2018 (Ps. 46A, 103B) —
 *     ringkasan: https://www.medcom.id/ekonomi/bisnis/ybDYpD0k-simak-ini-12-kriteria-fasilitas-kris-pengganti-kelas-bpjs
 *   - Pengecualian (Ps. 46A): rawat inap bayi/perinatologi, perawatan intensif, rawat inap
 *     pasien jiwa, ruang perawatan dengan fasilitas khusus —
 *     https://cnbcindonesia.com/news/20240520064854-4-539531/penerapan-kris-dikecualikan-untuk-4-ruangan-rs-ini
 *   - Porsi TT KRIS: PP 47/2021 Ps. 18 (RS pemerintah ≥ 60%, RS swasta ≥ 40% dari total TT).
 * Rincian teknis diatur Permenkes turunan (Ps. 46A ayat 3) yang per Maret 2026 belum final —
 * angka di bawah adalah nilai yang dipakai pada verifikasi lapangan Kemenkes/BPJS (verifikasi
 * ulang bila Permenkes KRIS terbit). Kode K01–K12 tersimpan di kamar_kris_penilaian.hasil.
 */
export const KRITERIA_KRIS = Object.freeze([
  { kode: 'K01', label: 'Komponen bangunan tidak memiliki tingkat porositas tinggi', detail: 'Dinding, lantai, dan plafon dari bahan tidak berpori/mudah dibersihkan (mis. cat tahan air, lantai vinil/keramik tanpa nat lebar).', bukti: 'Foto dinding, lantai, plafon' },
  { kode: 'K02', label: 'Ventilasi udara', detail: 'Pertukaran udara minimal 6 kali per jam untuk ruang rawat inap biasa (ventilasi alami/mekanik).', bukti: 'Hasil ukur ACH / spesifikasi exhaust' },
  { kode: 'K03', label: 'Pencahayaan ruangan', detail: 'Pencahayaan buatan 250 lux untuk penerangan dan 50 lux untuk pencahayaan tidur (diukur luxmeter di area TT).', bukti: 'Hasil ukur luxmeter' },
  { kode: 'K04', label: 'Kelengkapan tempat tidur', detail: 'Setiap tempat tidur memiliki minimal 2 kotak kontak (stop kontak) dan nurse call.', bukti: 'Foto stop kontak & nurse call per TT' },
  { kode: 'K05', label: 'Nakas per tempat tidur', detail: 'Tersedia nakas (lemari kecil) untuk setiap tempat tidur.', bukti: 'Foto nakas' },
  { kode: 'K06', label: 'Suhu ruangan stabil', detail: 'Suhu ruangan dapat dipertahankan 20–26 °C.', bukti: 'Hasil ukur termometer ruangan / log suhu' },
  { kode: 'K07', label: 'Pembagian ruang rawat', detail: 'Ruang dibagi menurut jenis kelamin, usia (dewasa/anak), dan jenis penyakit (infeksi / non-infeksi).', bukti: 'Denah & penanda ruangan', cekData: 'pembagian' },
  { kode: 'K08', label: 'Kepadatan ruang rawat & kualitas tempat tidur', detail: 'Maksimal 4 tempat tidur per ruangan; jarak antartepi tempat tidur minimal 1,5 meter; TT dengan 2 crank & pengaman sisi.', bukti: 'Denah dengan ukuran jarak antar-TT', cekData: 'kepadatan' },
  { kode: 'K09', label: 'Tirai / partisi antar-tempat tidur', detail: 'Tirai/partisi dengan rel dibenamkan/menempel di plafon atau menggantung; bahan tidak berpori.', bukti: 'Foto tirai & rel' },
  { kode: 'K10', label: 'Kamar mandi dalam ruang rawat inap', detail: 'Kamar mandi berada di dalam ruang rawat inap.', bukti: 'Foto kamar mandi' },
  { kode: 'K11', label: 'Kamar mandi sesuai standar aksesibilitas', detail: 'Pegangan rambat (handrail), pintu lebar membuka keluar, lantai tidak licin, bel darurat.', bukti: 'Foto handrail, pintu, bel' },
  { kode: 'K12', label: 'Outlet oksigen', detail: 'Tersedia outlet oksigen (sentral) di ruang rawat untuk setiap tempat tidur.', bukti: 'Foto outlet O₂' },
]);

export const KODE_KRITERIA = KRITERIA_KRIS.map((k) => k.kode);
export const MAKS_TT_KRIS = 4;

/**
 * Hitung hasil penilaian (fungsi murni — diuji).
 * @param {Record<string, { memenuhi: boolean }>} hasil
 * @returns {{ skor:number, memenuhi:boolean, belum:string[] }}
 */
export function skorPenilaian(hasil) {
  const belum = KODE_KRITERIA.filter((k) => !hasil?.[k]?.memenuhi);
  return { skor: KODE_KRITERIA.length - belum.length, memenuhi: belum.length === 0, belum };
}

/**
 * Cek data sistem terhadap kriteria yang bisa diverifikasi otomatis (fungsi murni — diuji).
 * Mengembalikan peringatan per kode kriteria; kriteria yang ditandai "memenuhi" padahal data
 * sistem menunjukkan sebaliknya DITOLAK saat penilaian disimpan.
 * @param {{ jumlah_tt:number, kapasitas_maks?:number|null, peruntukan_jk:string, peruntukan_usia:string }} kamar
 * @returns {Record<string, string>}
 */
export function cekDataKriteria(kamar, maksTt = MAKS_TT_KRIS) {
  const out = {};
  const tt = Number(kamar.jumlah_tt ?? 0);
  if (tt > maksTt) out.K08 = `Kamar berisi ${tt} TT aktif (maksimal ${maksTt} TT per ruang KRIS)`;
  else if (kamar.kapasitas_maks && Number(kamar.kapasitas_maks) > maksTt) out.K08 = `Kapasitas maksimal kamar diatur ${kamar.kapasitas_maks} TT (> ${maksTt})`;
  if (kamar.peruntukan_jk === 'CAMPUR' && tt > 1) out.K07 = 'Kamar belum ditetapkan peruntukan jenis kelamin (masih campur)';
  else if (kamar.peruntukan_usia === 'CAMPUR' && tt > 1) out.K07 = 'Kamar belum ditetapkan peruntukan usia (dewasa/anak)';
  return out;
}

/**
 * Status KRIS efektif kamar: unit jenis intensif/perinatologi/jiwa/VK selalu DIKECUALIKAN.
 * @param {{ kris_status:string, unit_jenis?:string }} kamar
 * @param {(jenis:string)=>boolean} isDikecualikan
 */
export function statusEfektif(kamar, isDikecualikan) {
  if (isDikecualikan(kamar.unit_jenis)) return 'DIKECUALIKAN';
  return kamar.kris_status;
}

/**
 * Skor sarana TT (fungsi murni — diuji). Persentase dihitung dari TOTAL TT aktif unit rawat.
 * @param {{ total:number, kris:number, jkn:number, isolasi:number }} tt
 * @param {{ target_kris_persen:number, target_jkn_persen:number, target_isolasi_persen:number }} target
 */
export function skorSaranaTt(tt, target) {
  const persen = (a) => (tt.total ? Math.round((a / tt.total) * 1000) / 10 : 0);
  const indikator = [
    { kode: 'KRIS', label: 'TT di kamar memenuhi 12 kriteria KRIS', jumlah: tt.kris, persen: persen(tt.kris), target: Number(target.target_kris_persen) },
    { kode: 'JKN', label: 'TT dialokasikan untuk peserta JKN', jumlah: tt.jkn, persen: persen(tt.jkn), target: Number(target.target_jkn_persen) },
    { kode: 'ISOLASI', label: 'TT ruang isolasi', jumlah: tt.isolasi, persen: persen(tt.isolasi), target: Number(target.target_isolasi_persen) },
  ].map((i) => ({ ...i, tercapai: tt.total > 0 && i.persen >= i.target }));
  return { indikator, tercapai: indikator.filter((i) => i.tercapai).length, jumlah_indikator: indikator.length };
}
