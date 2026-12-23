/**
 * Butir FORMULIR A & B MANAJER PELAYANAN PASIEN (MPP) — STARKES (KMK HK.01.07/MENKES/1596/2024),
 * mengikuti struktur panduan MPP yang lazim dipakai RS terakreditasi (Formulir A: evaluasi awal —
 * skrining, asesmen, identifikasi masalah, perencanaan; Formulir B: catatan implementasi —
 * monitoring, fasilitasi, koordinasi, komunikasi & kolaborasi, advokasi, hasil, terminasi).
 * Kode disimpan di mpp_kasus (JSON) sehingga label dapat disesuaikan tanpa mengubah data.
 */

/** Kriteria skrining pasien yang membutuhkan MPP (cukup satu butir terpenuhi). */
export const SKRINING_MPP = Object.freeze([
  { kode: 'USIA', label: 'Usia ekstrem (< 15 tahun atau ≥ 65 tahun) dengan kebutuhan asuhan kompleks' },
  { kode: 'KOGNITIF', label: 'Fungsi kognitif rendah / gangguan kesadaran' },
  { kode: 'RISIKO_TINGGI', label: 'Pasien risiko tinggi (mis. pasca resusitasi, multitrauma, kondisi kritis)' },
  { kode: 'KRONIS_TERMINAL', label: 'Penyakit kronis, katastropik, atau terminal' },
  { kode: 'FUNGSIONAL', label: 'Status fungsional rendah, butuh bantuan ADL tinggi' },
  { kode: 'ALAT_MEDIS', label: 'Riwayat/kebutuhan peralatan medis di rumah (oksigen, NGT, kateter, alat bantu)' },
  { kode: 'MENTAL_SOSIAL', label: 'Riwayat gangguan mental, krisis keluarga, terlantar, tinggal sendiri, NAPZA' },
  { kode: 'READMISI', label: 'Sering ke IGD / dirawat ulang (readmisi ≤ 30 hari)' },
  { kode: 'BIAYA_TINGGI', label: 'Perkiraan asuhan dengan biaya tinggi' },
  { kode: 'PEMBIAYAAN', label: 'Sistem pembiayaan kompleks / masalah finansial / perubahan status penjamin' },
  { kode: 'LOS_MEMANJANG', label: 'Lama rawat melebihi rata-rata / melebihi estimasi' },
  { kode: 'PEMULANGAN_KOMPLEKS', label: 'Rencana pemulangan penting / butuh kontinuitas pelayanan (rujuk, home care)' },
  { kode: 'KOMPLAIN', label: 'Potensi pengaduan (komplain) tinggi' },
]);

/** Aspek asesmen MPP (Formulir A bagian asesmen). */
export const ASESMEN_MPP = Object.freeze([
  { kode: 'FISIK_FUNGSIONAL', label: 'Fisik, fungsional, kekuatan/kemampuan/kemandirian' },
  { kode: 'RIWAYAT_KESEHATAN', label: 'Riwayat kesehatan' },
  { kode: 'PSIKOSOSIAL', label: 'Perilaku psiko-spiritual-sosio-kultural' },
  { kode: 'MENTAL_KOGNITIF', label: 'Kesehatan mental & kognitif' },
  { kode: 'LINGKUNGAN', label: 'Lingkungan & tempat tinggal' },
  { kode: 'DUKUNGAN_KELUARGA', label: 'Dukungan keluarga, kemampuan merawat pemberi asuhan' },
  { kode: 'FINANSIAL', label: 'Finansial / status asuransi' },
  { kode: 'OBAT_ALTERNATIF', label: 'Riwayat penggunaan obat alternatif' },
  { kode: 'TRAUMA_KEKERASAN', label: 'Riwayat trauma / kekerasan' },
  { kode: 'HEALTH_LITERACY', label: 'Pemahaman tentang kesehatan (health literacy)' },
  { kode: 'HARAPAN', label: 'Harapan terhadap hasil asuhan, kemampuan menerima perubahan' },
  { kode: 'ASPEK_LEGAL', label: 'Aspek legal' },
]);

/** Identifikasi masalah – risiko – kesempatan. */
export const MASALAH_MPP = Object.freeze([
  { kode: 'ASUHAN_TIDAK_SESUAI', label: 'Tingkat asuhan tidak sesuai panduan / norma yang digunakan' },
  { kode: 'OVER_UNDER_UTIL', label: 'Over / under utilization pelayanan' },
  { kode: 'KETIDAKPATUHAN', label: 'Ketidakpatuhan pasien' },
  { kode: 'EDUKASI_KURANG', label: 'Edukasi kurang memadai, pemahaman belum memadai tentang proses penyakit/kondisi/terapi' },
  { kode: 'DUKUNGAN_KURANG', label: 'Kurangnya dukungan keluarga' },
  { kode: 'DETERMINASI_TURUN', label: 'Penurunan determinasi pasien' },
  { kode: 'KENDALA_KEUANGAN', label: 'Kendala keuangan / perubahan status penjamin' },
  { kode: 'PEMULANGAN_TERTUNDA', label: 'Pemulangan / rujukan belum memenuhi kriteria atau ditunda' },
  { kode: 'KOMPLIKASI', label: 'Komplikasi / penyulit yang memperpanjang rawat' },
]);

/** Butir discharge planning (kebutuhan pasca rawat). */
export const RENCANA_PULANG_MPP = Object.freeze([
  { kode: 'EDUKASI_OBAT', label: 'Edukasi obat pulang' },
  { kode: 'EDUKASI_DIET', label: 'Edukasi diet / gizi' },
  { kode: 'PERAWATAN_RUMAH', label: 'Perawatan di rumah / home care' },
  { kode: 'ALAT_BANTU', label: 'Alat bantu / alat medis di rumah' },
  { kode: 'KONTROL', label: 'Jadwal kontrol & surat kontrol' },
  { kode: 'RUJUK_BALIK', label: 'Rujuk balik / Program Rujuk Balik (PRB)' },
  { kode: 'RUJUK_FASKES', label: 'Rujukan ke faskes / layanan lain' },
  { kode: 'TRANSPORTASI', label: 'Transportasi pulang (ambulans)' },
  { kode: 'PEMBIAYAAN', label: 'Penyelesaian administrasi pembiayaan' },
  { kode: 'PENDAMPING', label: 'Pendamping / pemberi asuhan di rumah' },
]);

export const JENIS_CATATAN_MPP = Object.freeze({
  MONITORING: 'Monitoring',
  FASILITASI: 'Fasilitasi',
  KOORDINASI: 'Koordinasi',
  KOMUNIKASI: 'Komunikasi & kolaborasi',
  ADVOKASI: 'Advokasi',
  EDUKASI: 'Edukasi',
  RENCANA_PULANG: 'Rencana pulang',
  HASIL: 'Hasil pelayanan',
  LAINNYA: 'Lainnya',
});

export const ALASAN_TERMINASI = Object.freeze({
  PULANG: 'Pasien pulang',
  DIRUJUK: 'Dirujuk',
  MENINGGAL: 'Meninggal',
  PAPS: 'Pulang atas permintaan sendiri',
  TUJUAN_TERCAPAI: 'Tujuan manajemen pelayanan tercapai',
  LAINNYA: 'Lainnya',
});

export const STATUS_MPP = Object.freeze({
  SKRINING: 'Skrining',
  ASESMEN: 'Asesmen',
  PERENCANAAN: 'Perencanaan',
  MONITORING: 'Implementasi & monitoring',
  TERMINASI: 'Terminasi',
  TIDAK_PERLU: 'Tidak perlu MPP',
});

/**
 * Saran butir skrining dari data sistem (fungsi murni — diuji). Petugas tetap memutuskan.
 * @param {{ umur_tahun:number, readmisi_30:boolean|number, los_hari:number, estimasi_los?:number|null, alos_unit?:number|null, penjamin_jenis?:string }} d
 * @returns {string[]}
 */
export function saranSkrining(d) {
  const out = [];
  const umur = Number(d.umur_tahun);
  if (Number.isFinite(umur) && (umur < 15 || umur >= 65)) out.push('USIA');
  if (Number(d.readmisi_30)) out.push('READMISI');
  const los = Number(d.los_hari);
  if ((d.estimasi_los && los > Number(d.estimasi_los)) || (d.alos_unit && los > Number(d.alos_unit) * 1.5)) out.push('LOS_MEMANJANG');
  return out;
}

/** Status kasus berikutnya setelah sebuah langkah disimpan (fungsi murni — diuji). */
export function statusSetelah(langkah, kasus) {
  if (kasus?.status === 'TERMINASI') return 'TERMINASI';
  if (langkah === 'skrining') return kasus.perlu_mpp ? (kasus.asesmen ? (kasus.rencana ? 'MONITORING' : 'PERENCANAAN') : 'ASESMEN') : 'TIDAK_PERLU';
  if (langkah === 'asesmen') return kasus.rencana ? 'MONITORING' : 'PERENCANAAN';
  if (langkah === 'rencana') return 'MONITORING';
  return kasus.status;
}
