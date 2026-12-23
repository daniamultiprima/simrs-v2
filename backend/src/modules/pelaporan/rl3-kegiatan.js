/**
 * RL 3.6, 3.7, 3.11–3.17 (SIRS revisi 6.3) — DEFINISI BARIS & FUNGSI AGREGASI MURNI.
 *
 * Sumber format: "Petunjuk Teknis Pelaporan SIRS Revisi 6.3" (Sesditjen Yankes,
 * 15-11-2024), salinan: https://arissusanto.com/wp-content/uploads/2024/11/JUKNIS-SIRS-6.3-2025.pdf
 * (hlm. 27–52). Nomor baris (`no`) & urutan kolom mengikuti formulir juknis.
 *
 * File ini TANPA akses database supaya bisa diuji unit (tests/rl-kegiatan.test.js).
 * Query SQL & penyusunan laporan ada di rl3-kegiatan.service.js; pencatatan data
 * (form KIA/KB) ada di modules/kia.
 *
 * Bentuk definisi baris: { no, label, key?, induk?: 'jumlah' | 'judul', seksi?, unikPasien?, tanpaDirujuk?, sebab? }
 *   induk 'jumlah' → nilai = jumlah anak-anaknya; 'judul' → baris judul (kosong)
 *   seksi          → judul bagian (A NEONATAL, B BAYI DAN ANAK BALITA), kosong
 *   unikPasien     → satu pasien dihitung sekali per periode (mis. Buku KIA)
 *   tanpaDirujuk   → tidak diisi pada kolom "Dirujuk"
 *   sebab          → baris komplikasi: kematian hanya dihitung pada penyebab utama
 */

const n = (v) => Number(v ?? 0);

// =============================================================================
// ASAL RUJUKAN (kolom RL 3.6 & RL 3.7)
// =============================================================================
export const ASAL_RUJUKAN = {
  NON_RUJUKAN: 'Non rujukan (datang sendiri / diantar keluarga)',
  RS: 'Rujukan medis — Rumah Sakit',
  BIDAN: 'Rujukan medis — Bidan',
  PUSKESMAS: 'Rujukan medis — Puskesmas',
  FASKES_LAIN: 'Rujukan medis — Faskes lainnya',
  NON_MEDIS: 'Rujukan non medis (kepolisian / lembaga hukum)',
};

/** Nilai awal asal rujukan dari cara masuk pendaftaran (referensi CARA_MASUK). */
export function asalDariCaraMasuk(caraMasuk) {
  switch (String(caraMasuk ?? '').toUpperCase()) {
    case 'RUJUKAN_FKTP': return 'PUSKESMAS';
    case 'RUJUKAN_FKRTL': return 'RS';
    case 'DIANTAR_POLISI': return 'NON_MEDIS';
    default: return 'NON_RUJUKAN';
  }
}

/** Kolom matriks rujukan RL 3.6 / RL 3.7 — urutan sesuai formulir. */
export const KOLOM_RUJUKAN = [
  { key: 'rm_rs', label: 'Rujukan Medis: Rumah Sakit' },
  { key: 'rm_bidan', label: 'Rujukan Medis: Bidan' },
  { key: 'rm_puskesmas', label: 'Rujukan Medis: Puskesmas' },
  { key: 'rm_faskes_lain', label: 'Rujukan Medis: Faskes Lainnya' },
  { key: 'rm_hidup', label: 'Rujukan Medis: Jumlah Hidup' },
  { key: 'rm_mati', label: 'Rujukan Medis: Jumlah Mati' },
  { key: 'rm_total', label: 'Total Rujukan Medis' },
  { key: 'rnm_hidup', label: 'Rujukan Non Medis: Jumlah Hidup' },
  { key: 'rnm_mati', label: 'Rujukan Non Medis: Jumlah Mati' },
  { key: 'rnm_total', label: 'Total Rujukan Non Medis' },
  { key: 'nr_hidup', label: 'Non Rujukan: Jumlah Hidup' },
  { key: 'nr_mati', label: 'Non Rujukan: Jumlah Mati' },
  { key: 'nr_total', label: 'Total Non Rujukan' },
  { key: 'dirujuk', label: 'Dirujuk' },
];
const ASAL_KOLOM = { RS: 'rm_rs', BIDAN: 'rm_bidan', PUSKESMAS: 'rm_puskesmas', FASKES_LAIN: 'rm_faskes_lain' };

// =============================================================================
// RL 3.6 — KEBIDANAN
// =============================================================================
const ko = (no, label, key) => ({ no, label, key, sebab: true, grup: 'komplikasi_obstetri' });
const kno = (no, label, key) => ({ no, label, key, sebab: true, grup: 'komplikasi_non_obstetri' });
export const BARIS_RL36 = [
  { no: '1', label: 'Pemberian Buku KIA pada Ibu Hamil', key: 'buku_kia', unikPasien: true, tanpaDirujuk: true, grup: 'pelayanan' },
  { no: '2', label: 'Pelayanan Antenatal', key: 'antenatal', grup: 'pelayanan' },
  { no: '3', label: 'Persalinan', induk: 'jumlah' },
  { no: '3.1', label: 'Persalinan pervaginam tanpa penyulit (normal)', key: 'persalinan_normal', grup: 'persalinan' },
  { no: '3.2', label: 'Persalinan pervaginam spontan dengan penyulit', key: 'persalinan_penyulit', grup: 'persalinan' },
  { no: '3.3', label: 'Persalinan pervaginam dengan bantuan', key: 'persalinan_bantuan', grup: 'persalinan' },
  { no: '3.4', label: 'Persalinan Sectio Caesaria', key: 'persalinan_sc', grup: 'persalinan' },
  { no: '4', label: 'Komplikasi obstetri pada ibu hamil, bersalin, dan nifas', induk: 'jumlah' },
  ko('4.1', 'Perdarahan sebelum persalinan', 'ko_perdarahan_sebelum'),
  ko('4.2', 'Perdarahan setelah persalinan', 'ko_perdarahan_setelah'),
  ko('4.3', 'Pre eklamsia', 'ko_preeklamsia'),
  ko('4.4', 'Eklamsia', 'ko_eklamsia'),
  ko('4.5', 'Infeksi', 'ko_infeksi'),
  ko('4.6', 'Abortus', 'ko_abortus'),
  ko('4.7', 'Komplikasi lainnya', 'ko_lainnya'),
  { no: '5', label: 'Aborsi', induk: 'jumlah' },
  { no: '5.1', label: 'Aborsi atas indikasi kedaruratan medis', key: 'aborsi_medis', grup: 'aborsi' },
  { no: '5.2', label: 'Aborsi atas indikasi kehamilan akibat perkosaan', key: 'aborsi_perkosaan', grup: 'aborsi' },
  { no: '6', label: 'Skrining Status Imunisasi Tetanus', key: 'skrining_tt', grup: 'pelayanan' },
  { no: '7', label: 'Komplikasi non obstetri pada ibu hamil, bersalin, dan nifas', induk: 'jumlah' },
  kno('7.1', 'HIV', 'kno_hiv'),
  kno('7.2', 'Hepatitis B', 'kno_hepatitis_b'),
  kno('7.3', 'Sifilis', 'kno_sifilis'),
  kno('7.4', 'Tuberkulosis', 'kno_tb'),
  kno('7.5', 'Penyakit jantung', 'kno_jantung'),
  kno('7.6', 'Anemia', 'kno_anemia'),
  kno('7.7', 'Diabetes Melitus', 'kno_dm'),
  kno('7.8', 'Terkonfirmasi COVID-19', 'kno_covid'),
  kno('7.9', 'Komplikasi lainnya', 'kno_lainnya'),
  { no: '8', label: 'Ibu Hamil berisiko mempunyai bayi prematur', induk: 'jumlah' },
  { no: '8.1', label: 'Diberikan antenatal kortikosteroid', key: 'prematur_kortiko', grup: 'prematur' },
  { no: '8.2', label: 'Tidak diberikan antenatal kortikosteroid', key: 'prematur_tanpa_kortiko', grup: 'prematur' },
  { no: '9', label: 'Pelayanan Nifas', key: 'nifas', grup: 'nifas' },
  { no: '10', label: 'Ibu Nifas mendapat vitamin A', key: 'vit_a_nifas', grup: 'nifas' },
];

/** Kelompok isian form Kebidanan. `pilih` = maksimal satu (radio). */
export const GRUP_RL36 = [
  { key: 'pelayanan', judul: 'Pelayanan kehamilan', tipe: 'cek' },
  { key: 'persalinan', judul: 'Cara persalinan', tipe: 'pilih' },
  { key: 'komplikasi_obstetri', judul: 'Komplikasi obstetri', tipe: 'cek' },
  { key: 'aborsi', judul: 'Aborsi (sesuai PP 28/2024)', tipe: 'pilih' },
  { key: 'komplikasi_non_obstetri', judul: 'Komplikasi non obstetri', tipe: 'cek' },
  { key: 'prematur', judul: 'Ibu hamil berisiko bayi prematur', tipe: 'pilih' },
  { key: 'nifas', judul: 'Nifas', tipe: 'cek' },
];

// =============================================================================
// RL 3.7 — NEONATAL, BAYI, DAN BALITA
// =============================================================================
const kn = (no, label, key) => ({ no, label, key, sebab: true, grup: 'komplikasi' });
const cek = (grup) => (no, label, key) => ({ no, label, key, grup });
const imBayi = cek('imunisasi_bayi');
const imBalita = cek('imunisasi_balita');
const skrining = cek('skrining');
export const BARIS_RL37 = [
  { no: 'A', label: 'NEONATAL', seksi: true },
  { no: '1', label: 'Bayi Lahir Hidup', induk: 'jumlah' },
  { no: '1.1', label: 'Lahir Prematur (< 37 minggu)', induk: 'jumlah' },
  { no: '1.1.1', label: '1500 – <2500 gram (BBLR)' },
  { no: '1.1.2', label: '1000 – <1500 gram (BBLSR)' },
  { no: '1.1.3', label: '<1000 gram (BBLER)' },
  { no: '1.2', label: 'Lahir Non Prematur (37 – 41 minggu)', induk: 'jumlah' },
  { no: '1.2.1', label: '1500 – <2500 gram (BBLR)' },
  { no: '1.2.2', label: '2500 – <4000 gram (BBLN)' },
  { no: '1.2.3', label: '≥ 4000 gram (BBLL)' },
  { no: '1.3', label: 'Lahir Lebih dari 41 minggu', induk: 'jumlah' },
  { no: '1.3.1', label: '1500 – <2500 gram (BBLR)' },
  { no: '1.3.2', label: '2500 – <4000 gram (BBLN)' },
  { no: '1.3.3', label: '≥ 4000 gram (BBLL)' },
  { no: '2', label: 'Lahir Mati', induk: 'jumlah' },
  { no: '2.1', label: 'Lahir Mati Antepartum', tanpaDirujuk: true },
  { no: '2.2', label: 'Lahir Mati Intrapartum', tanpaDirujuk: true },
  { no: '3', label: 'Kematian Neonatal dan Perinatal', induk: 'jumlah' },
  { no: '3.1', label: 'Kematian Neonatal Dini (0 – 7 hari)', tanpaDirujuk: true },
  { no: '3.2', label: 'Kematian Neonatal Lanjut Perinatal (8 – 28 hari)', tanpaDirujuk: true },
  { no: '4', label: 'Komplikasi Neonatal', induk: 'jumlah' },
  kn('4.1', 'Asfiksia', 'kn_asfiksia'),
  kn('4.2', 'Trauma Kelahiran', 'kn_trauma'),
  kn('4.3', 'BBLR', 'kn_bblr'),
  kn('4.4', 'Tetanus Neonatorum', 'kn_tetanus'),
  kn('4.5', 'Kelainan Bawaan', 'kn_kelainan_bawaan'),
  kn('4.6', 'Covid-19', 'kn_covid'),
  kn('4.7', 'Infeksi / Sepsis', 'kn_sepsis'),
  kn('4.8', 'Komplikasi lainnya', 'kn_lainnya'),
  { no: '5', label: 'Bayi BBLR yang dilakukan perawatan metode kanguru', key: 'kanguru', grup: 'neonatal' },
  { no: '6', label: 'Bayi baru lahir yang dilakukan IMD', key: 'imd', grup: 'neonatal' },
  { no: '7', label: 'Bayi baru lahir yang dilakukan Skrining Hipertiroid Kongenital', key: 'shk', grup: 'neonatal' },
  { no: 'B', label: 'BAYI DAN ANAK BALITA', seksi: true },
  { no: '8', label: 'Bayi dan Anak Balita', induk: 'jumlah' },
  { no: '8.1', label: 'Bayi Baru Lahir (0 – 28 hari)' },
  { no: '8.2', label: 'Bayi (29 hari – 11 bulan)' },
  { no: '8.3', label: 'Anak Balita (12 – 59 bulan)' },
  { no: '9', label: 'Balita Gizi Buruk', induk: 'jumlah' },
  { no: '9.1', label: 'Balita Gizi Buruk usia 0–5 bulan' },
  { no: '9.2', label: 'Balita Gizi Buruk usia 6–59 bulan' },
  { no: '10', label: 'Balita menggunakan Buku KIA', key: 'buku_kia', unikPasien: true, grup: 'balita' },
  { no: '11', label: 'Balita dilakukan skrining pertumbuhan dan perkembangan', induk: 'jumlah' },
  skrining('11.1', 'Skrining Pertumbuhan sesuai umur', 'skr_pertumbuhan'),
  skrining('11.2', 'Skrining perkembangan sesuai umur', 'skr_perkembangan'),
  skrining('11.3', 'Skrining keterlambatan bicara dan bahasa', 'skr_bicara'),
  skrining('11.4', 'Assessment kelainan motorik', 'skr_motorik'),
  skrining('11.5', 'Skrining Kelainan Perilaku', 'skr_perilaku'),
  skrining('11.6', 'Skrining Gangguan Pendengaran', 'skr_pendengaran'),
  skrining('11.7', 'Skrining Gangguan Penglihatan', 'skr_penglihatan'),
  { no: '12', label: 'Bayi mendapatkan imunisasi, Vitamin, dan Pengobatan Profilaksis', induk: 'jumlah' },
  imBayi('12.1', 'Hb 0', 'bayi_hb0'),
  imBayi('12.2', 'BCG', 'bayi_bcg'),
  imBayi('12.3', 'Polio 1,2,3', 'bayi_polio'),
  imBayi('12.4', 'DPT-HB-HiB 1,2,3,4', 'bayi_dpt'),
  imBayi('12.5', 'IPV', 'bayi_ipv'),
  imBayi('12.6', 'Campak-Rubella', 'bayi_mr'),
  imBayi('12.7', 'Vitamin A 100.000 SI (1 kali dalam setahun)', 'bayi_vit_a'),
  imBayi('12.8', 'Pemberian Komunikasi, Informasi dan Edukasi (KIE)', 'bayi_kie'),
  { no: '13', label: 'Bayi yang lahir dari Ibu HIV +', induk: 'jumlah' },
  cek('ibu_hiv')('13.1', 'Pemeriksaan Early Infant Diagnosis (EID)', 'hiv_eid'),
  cek('ibu_hiv')('13.2', 'Pengobatan ARV bagi balita HIV+', 'hiv_arv'),
  cek('ibu_hiv')('13.3', 'Pengobatan profilaksis kotrimoksazol', 'hiv_kotrimoksazol'),
  { no: '14', label: 'Bayi yang lahir dari Ibu Sifilis +', induk: 'jumlah' },
  cek('ibu_sifilis')('14.1', 'Pemeriksaan Titer RPR', 'sifilis_rpr'),
  cek('ibu_sifilis')('14.2', 'Pengobatan dosis tunggal Benzatin Penicilin G', 'sifilis_benzatin'),
  { no: '15', label: 'Bayi yang lahir dari Ibu Hepatitis +', induk: 'jumlah' },
  cek('ibu_hepatitis')('15.1', 'Pemeriksaan serologis HBsAg', 'hep_hbsag'),
  cek('ibu_hepatitis')('15.2', 'Pemberian Hb 0', 'hep_hb0'),
  cek('ibu_hepatitis')('15.3', 'Pemberian HBIg', 'hep_hbig'),
  { no: '16', label: 'Anak Balita (12 – 59 bulan) mendapatkan Imunisasi, Vitamin, dan Pengobatan profilaksis', induk: 'jumlah' },
  imBalita('16.1', 'Campak-Rubela', 'balita_mr'),
  imBalita('16.2', 'Vitamin A 200.000 SI (2 kali dalam setahun)', 'balita_vit_a'),
  imBalita('16.3', 'Anak balita mendapat obat pencegahan kecacingan 1 kali setahun', 'balita_cacing'),
  imBalita('16.4', 'Balita (0–59 bulan) terduga TBC / kontak erat mendapat TPT', 'balita_tpt'),
  imBalita('16.5', 'Balita (0–59 bulan) TBC mendapatkan OAT', 'balita_oat'),
  imBalita('16.6', 'Pemberian Komunikasi, Informasi dan Edukasi (KIE)', 'balita_kie'),
  { no: '17', label: 'Balita Gizi Buruk mendapat perawatan', induk: 'jumlah' },
  { no: '17.1', label: 'Balita Gizi Buruk usia 0–5 bulan yang mendapat rawat inap' },
  { no: '17.2', label: 'Balita Gizi Buruk usia 6–59 bulan yang mendapat rawat inap' },
  { no: '17.3', label: 'Balita Gizi Buruk usia 6–59 bulan yang mendapat rawat jalan' },
];
/** Kegiatan tambahan RL 3.7 yang tidak punya baris sendiri (diturunkan ke baris 9 & 17). */
export const KEGIATAN_EKSTRA_RL37 = [{ key: 'gizi_buruk', label: 'Balita gizi buruk (→ baris 9 & 17 sesuai umur & jenis rawat)', grup: 'balita' }];

export const GRUP_RL37 = [
  { key: 'komplikasi', judul: 'Komplikasi neonatal', tipe: 'cek' },
  { key: 'neonatal', judul: 'Pelayanan bayi baru lahir', tipe: 'cek' },
  { key: 'balita', judul: 'Gizi & Buku KIA', tipe: 'cek' },
  { key: 'skrining', judul: 'Skrining tumbuh kembang', tipe: 'cek' },
  { key: 'imunisasi_bayi', judul: 'Imunisasi, vitamin & profilaksis bayi (0–11 bulan)', tipe: 'cek' },
  { key: 'ibu_hiv', judul: 'Bayi dari ibu HIV+', tipe: 'cek' },
  { key: 'ibu_sifilis', judul: 'Bayi dari ibu Sifilis+', tipe: 'cek' },
  { key: 'ibu_hepatitis', judul: 'Bayi dari ibu Hepatitis B+', tipe: 'cek' },
  { key: 'imunisasi_balita', judul: 'Imunisasi, vitamin & profilaksis anak balita (12–59 bulan)', tipe: 'cek' },
];

export const STATUS_LAHIR = { HIDUP: 'Lahir hidup', MATI_ANTEPARTUM: 'Lahir mati antepartum', MATI_INTRAPARTUM: 'Lahir mati intrapartum' };

/** Kunci kegiatan yang sah per formulir (validasi zod di modul KIA). */
export const KEGIATAN_RL36 = BARIS_RL36.filter((b) => b.key).map((b) => b.key);
export const KEGIATAN_RL37 = [...BARIS_RL37.filter((b) => b.key).map((b) => b.key), ...KEGIATAN_EKSTRA_RL37.map((k) => k.key)];
export const SEBAB_RL36 = BARIS_RL36.filter((b) => b.sebab).map((b) => b.key);
export const SEBAB_RL37 = BARIS_RL37.filter((b) => b.sebab).map((b) => b.key);

/** Validasi isian kegiatan: grup `pilih` maksimal satu; penyebab kematian harus salah satu komplikasi yang dicentang. */
export function cekKegiatan(def, grupDef, kegiatan, sebab) {
  const errors = [];
  const byKey = new Map(def.filter((b) => b.key).map((b) => [b.key, b]));
  for (const g of grupDef.filter((x) => x.tipe === 'pilih')) {
    const dipilih = kegiatan.filter((k) => byKey.get(k)?.grup === g.key);
    if (dipilih.length > 1) errors.push(`${g.judul}: pilih salah satu saja`);
  }
  if (sebab && !kegiatan.includes(sebab)) errors.push('Penyebab kematian harus salah satu komplikasi yang dicentang');
  return errors;
}

// =============================================================================
// AGREGASI MATRIKS RUJUKAN (RL 3.6 & RL 3.7)
// =============================================================================

/**
 * Baris RL 3.6 untuk satu catatan kebidanan.
 * @param {{ kegiatan: string[], mati?: boolean, sebab_kematian?: string|null }} rec
 * @returns {{ no: string, status: 'hidup'|'mati' }[]}
 */
export function barisKebidanan(rec) {
  const byKey = new Map(BARIS_RL36.filter((b) => b.key).map((b) => [b.key, b]));
  const out = [];
  for (const k of new Set(rec.kegiatan ?? [])) {
    const b = byKey.get(k);
    if (!b) continue;
    const status = statusBaris(b, k, rec);
    if (status) out.push({ no: b.no, status });
  }
  return out;
}

/**
 * Status hidup/mati sebuah baris. Juknis: kesakitan (komplikasi) boleh dilaporkan
 * berkali-kali, tetapi kematian hanya sekali — pada penyebab utama. Komplikasi
 * yang bukan penyebab utama pada pasien meninggal tidak dihitung (null).
 */
function statusBaris(b, key, rec) {
  if (!rec.mati) return 'hidup';
  if (!b.sebab) return 'mati';
  return rec.sebab_kematian === key ? 'mati' : null;
}

/** Kelas berat lahir × usia gestasi → nomor baris RL 3.7 (1.x.y) atau null bila tak terpetakan. */
export function barisLahirHidup(usiaGestasi, beratLahir) {
  const g = Number(usiaGestasi);
  const w = Number(beratLahir);
  if (!usiaGestasi || !beratLahir || !Number.isFinite(g) || !Number.isFinite(w)) return null;
  if (g < 37) {
    if (w < 1000) return '1.1.3';
    if (w < 1500) return '1.1.2';
    if (w < 2500) return '1.1.1';
    return null; // prematur ≥ 2500 g: tidak ada baris di formulir
  }
  const grp = g <= 41 ? '1.2' : '1.3';
  if (w < 1500) return null; // cukup/lebih bulan < 1500 g: tidak ada baris di formulir
  if (w < 2500) return `${grp}.1`;
  if (w < 4000) return `${grp}.2`;
  return `${grp}.3`;
}

/**
 * Baris RL 3.7 untuk satu catatan neonatal/bayi/balita.
 * @param {{
 *   status_lahir?: 'HIDUP'|'MATI_ANTEPARTUM'|'MATI_INTRAPARTUM'|null, usia_gestasi_minggu?: number|null, berat_lahir_gram?: number|null,
 *   kegiatan: string[], sebab_kematian?: string|null, meninggal?: boolean, umur_hari_meninggal?: number|null,
 *   umur_hari?: number|null, umur_bulan?: number|null, jenis_kunjungan?: 'RJ'|'IGD'|'RI'
 * }} rec
 * @returns {{ baris: { no: string, status: 'hidup'|'mati' }[], peringatan: string[] }}
 */
export function barisNeonatal(rec) {
  const baris = [];
  const peringatan = [];
  if (rec.status_lahir === 'MATI_ANTEPARTUM' || rec.status_lahir === 'MATI_INTRAPARTUM') {
    // Lahir mati hanya diisi di kolom "mati" (juknis butir 4).
    baris.push({ no: rec.status_lahir === 'MATI_ANTEPARTUM' ? '2.1' : '2.2', status: 'mati' });
    return { baris, peringatan };
  }
  const mati = Boolean(rec.meninggal);
  const st = mati ? 'mati' : 'hidup';
  const lahirDiSini = rec.status_lahir === 'HIDUP';
  if (lahirDiSini) {
    const no = barisLahirHidup(rec.usia_gestasi_minggu, rec.berat_lahir_gram);
    if (no) baris.push({ no, status: st });
    else peringatan.push('lahir_tak_terpetakan');
  }
  if (mati && rec.umur_hari_meninggal !== null && rec.umur_hari_meninggal !== undefined && n(rec.umur_hari_meninggal) <= 28) {
    baris.push({ no: n(rec.umur_hari_meninggal) <= 7 ? '3.1' : '3.2', status: 'mati' });
  }
  const kegiatan = new Set(rec.kegiatan ?? []);
  // BBLR (< 2500 g) pada bayi lahir hidup otomatis tercatat sebagai komplikasi 4.3.
  if (lahirDiSini && rec.berat_lahir_gram && n(rec.berat_lahir_gram) < 2500) kegiatan.add('kn_bblr');
  const byKey = new Map(BARIS_RL37.filter((b) => b.key).map((b) => [b.key, b]));
  for (const k of kegiatan) {
    const b = byKey.get(k);
    if (!b) continue;
    const status = statusBaris(b, k, { mati, sebab_kematian: rec.sebab_kematian });
    if (status) baris.push({ no: b.no, status });
  }
  // Kelompok umur (baris 8), gizi buruk (9 & 17).
  const umurBulan = lahirDiSini ? 0 : rec.umur_bulan;
  const umurHari = lahirDiSini ? 0 : rec.umur_hari;
  if (umurBulan !== null && umurBulan !== undefined && n(umurBulan) < 60) {
    baris.push({ no: n(umurHari) <= 28 ? '8.1' : n(umurBulan) < 12 ? '8.2' : '8.3', status: st });
    if (kegiatan.has('gizi_buruk')) {
      const muda = n(umurBulan) < 6;
      baris.push({ no: muda ? '9.1' : '9.2', status: st });
      if (rec.jenis_kunjungan === 'RI') baris.push({ no: muda ? '17.1' : '17.2', status: st });
      else if (!muda) baris.push({ no: '17.3', status: st });
    }
  } else if (kegiatan.has('gizi_buruk')) {
    peringatan.push('gizi_buruk_bukan_balita');
  }
  return { baris, peringatan };
}

/**
 * Matriks rujukan: satu baris per definisi, kolom KOLOM_RUJUKAN.
 * @param {object[]} def  BARIS_RL36 / BARIS_RL37
 * @param {{ pasien_id?: number, asal: string, dirujuk?: boolean, baris: { no: string, status: 'hidup'|'mati' }[] }[]} entri
 */
export function agregatRujukan(def, entri) {
  const kosong = () => Object.fromEntries(KOLOM_RUJUKAN.map((k) => [k.key, 0]));
  const acc = new Map(def.map((b) => [b.no, kosong()]));
  const flag = new Map(def.map((b) => [b.no, b]));
  const sudah = new Set(); // unikPasien: pasien|no
  for (const e of entri) {
    const asal = Object.hasOwn(ASAL_RUJUKAN, e.asal) ? e.asal : 'NON_RUJUKAN';
    for (const { no, status } of e.baris) {
      const a = acc.get(no);
      const b = flag.get(no);
      if (!a || b.induk || b.seksi) continue;
      if (b.unikPasien && e.pasien_id) {
        const kunci = `${e.pasien_id}|${no}`;
        if (sudah.has(kunci)) continue;
        sudah.add(kunci);
      }
      const prefix = asal === 'NON_MEDIS' ? 'rnm' : asal === 'NON_RUJUKAN' ? 'nr' : 'rm';
      a[`${prefix}_${status}`]++;
      a[`${prefix}_total`]++;
      if (prefix === 'rm') a[ASAL_KOLOM[asal]]++;
      if (e.dirujuk && status === 'hidup' && !b.tanpaDirujuk) a.dirujuk++;
    }
  }
  return susunBaris(def, acc, KOLOM_RUJUKAN.map((k) => k.key));
}

/** Isi nilai baris induk (jumlah anak, rekursif) & kosongkan baris judul/seksi. */
function susunBaris(def, acc, keys) {
  const anak = (no) => def.filter((b) => b.no.startsWith(`${no}.`) && b.no.split('.').length === no.split('.').length + 1);
  const nilai = (b) => {
    if (b.seksi || b.induk === 'judul') return Object.fromEntries(keys.map((k) => [k, null]));
    if (b.induk === 'jumlah') {
      const out = Object.fromEntries(keys.map((k) => [k, 0]));
      for (const c of anak(b.no)) {
        const v = nilai(c);
        for (const k of keys) out[k] += n(v[k]);
      }
      return out;
    }
    return acc.get(b.no) ?? Object.fromEntries(keys.map((k) => [k, 0]));
  };
  return def.map((b) => ({ no: b.no, kegiatan: b.label, ...nilai(b), ...(b.induk || b.seksi ? { induk: true } : {}) }));
}

// =============================================================================
// RL 3.11 GIGI & MULUT · RL 3.13 REHABILITASI MEDIK · RL 3.14 PELAYANAN KHUSUS · RL 3.15 KESEHATAN JIWA
// (dari tindakan + pemetaan layanan.rl_baris = "<formulir>:<no>")
// =============================================================================
export const BARIS_RL311 = [
  'Tumpatan Gigi Tetap', 'Tumpatan Gigi Sulung', 'Pengobatan Pulpa', 'Pencabutan Gigi Tetap', 'Pencabutan Gigi Sulung', 'Pengobatan Periodontal',
  'Pengobatan Abses', 'Pembersihan Karang Gigi', 'Prothese Lengkap', 'Prothese Sebagian', 'Prothese Cekat', 'Orthodonti', 'Jacket/Bridge',
  'Bedah Mulut', 'Implan Gigi', 'Penyakit Mulut',
].map((label, i) => ({ no: String(i + 1), label }));

const grupRehab = (g, judul, items) => [{ no: String(g), label: judul, induk: 'judul' }, ...items.map((label, i) => ({ no: `${g}.${i + 1}`, label }))];
export const BARIS_RL313 = [
  ...grupRehab(1, 'Medis', ['Gait Analyzer', 'E M G', 'Uro Dinamic', 'Side Back', 'E N Tree', 'Spyrometer', 'Static Bicycle', 'Tread Mill', 'Body Platysmograf', 'Lain-lain']),
  ...grupRehab(2, 'Fisioterapi', ['Latihan Fisik', 'Aktinoterapi', 'Elektroterapi', 'Hidroterapi', 'Traksi Lumbal dan Cervical', 'Fisioterapi Anak', 'Lain-lain']),
  ...grupRehab(3, 'Okupasiterapi', ['Snoosien Room', 'Sensori Integrasi', 'Latihan aktivitas kehidupan sehari-hari', 'Proper Body Mekanik', 'Pembuatan Alat Lontar dan Adaptasi Alat',
    'Analisa Persiapan Kerja', 'Latihan Relaksasi', 'Analisa dan Intervensi, Persepsi, Kognitif, Psikomotorik', 'Okupasiterapi Anak', 'Lain-lain']),
  ...grupRehab(4, 'Terapi Wicara', ['Fungsi Bicara', 'Fungsi Bahasa / Laku', 'Fungsi Menelan', 'Terapi Wicara Anak', 'Lain-lain']),
  ...grupRehab(5, 'Psikologi', ['Psikologi Anak', 'Psikologi Dewasa', 'Lain-lain']),
  ...grupRehab(6, 'Sosial Medik', ['Evaluasi Lingkungan Rumah', 'Evaluasi Ekonomi', 'Evaluasi Pekerjaan', 'Lain-lain']),
  ...grupRehab(7, 'Ortotik Prostetik', ['Pembuatan Alat Bantu', 'Pembuatan Alat Anggota Tiruan', 'Lain-lain']),
];
/** Baris "anak" RL 3.13: juga menghitung semua tindakan kelompoknya pada pasien anak (juknis butir 5, 7, 9). */
export const BARIS_ANAK_RL313 = { 2: '2.6', 3: '3.9', 4: '4.4' };
export const BATAS_UMUR_ANAK = 18;

export const BARIS_RL314 = [
  ...['Elektro Kardiographi (EKG)', 'Elektro Myographi (EMG)', 'Echo Cardiographi (ECG)', 'Endoskopi (semua bentuk)', 'Hemodialisa', 'Densometri Tulang', 'Pungsi',
    'Spirometri', 'Tes Kulit/Alergi/Histamin', 'Topometri', 'Akupunktur Medik', 'Akupunktur Tradisional', 'Akupressur', 'Herbal/Jamu', 'Pijat Baduta'].map((label, i) => ({ no: String(i + 1), label })),
  { no: '16', label: 'Kunjungan Rumah (Homecare)', induk: 'jumlah' },
  { no: '16.1', label: 'Kunjungan Rumah (Homecare) Non Lansia' },
  { no: '16.2', label: 'Rehabilitasi Medis Lansia' },
  { no: '16.3', label: 'Pemeriksaan Medis Umum dan Spesialis Bagi Lansia' },
  { no: '16.4', label: 'Asuhan dan/atau Tindakan Keperawatan Bagi Lansia' },
  { no: '16.5', label: 'Kunjungan Rumah (Homecare) Lansia Lainnya' },
  { no: '17', label: 'Tindak lanjut lesi pra Kanker Leher Rahim' },
  { no: '18', label: 'Lain-Lain' },
];
/** Bawaan bila layanan belum dipetakan: kategori layanan → baris RL 3.14. */
export const KATEGORI_RL314 = { ENDOSKOPI: '4', HEMODIALISA: '5' };

export const BARIS_RL315 = ['Pemeriksaan Psikiatri', 'Penatalaksanaan Medikamentosa', 'Psikoterapi', 'Konseling', 'Elektro Medik', 'Terapi Perilaku', 'Rehabilitasi Medik Psikiatrik', 'Assessment']
  .map((label, i) => ({ no: String(i + 1), label }));

/** Semua kode pemetaan layanan yang sah, mis. "RL3.13:2.1" (validasi master layanan). */
export const KODE_RL_BARIS = [
  ...BARIS_RL311.map((b) => `RL3.11:${b.no}`),
  ...BARIS_RL313.filter((b) => !b.induk).map((b) => `RL3.13:${b.no}`),
  ...BARIS_RL314.filter((b) => !b.induk).map((b) => `RL3.14:${b.no}`),
  ...BARIS_RL315.map((b) => `RL3.15:${b.no}`),
];

/** Pisahkan "RL3.13:2.1" → { form: 'RL3.13', no: '2.1' }. */
export function pecahRlBaris(kode) {
  const m = /^(RL3\.1[1345]):(\d+(?:\.\d+)?)$/.exec(String(kode ?? ''));
  return m ? { form: m[1], no: m[2] } : null;
}

/**
 * Rekap jumlah kegiatan per baris (RL 3.11 / 3.14). Baris TOTAL = jumlah baris daun.
 * @param {object[]} def
 * @param {{ no: string, jumlah: number }[]} items
 */
export function agregatJumlah(def, items) {
  const acc = new Map();
  for (const it of items) {
    if (!def.some((b) => b.no === it.no && !b.induk)) continue;
    acc.set(it.no, { jumlah: n(acc.get(it.no)?.jumlah) + n(it.jumlah) });
  }
  const rows = susunBaris(def, acc, ['jumlah']);
  rows.push({ no: '99', kegiatan: 'TOTAL', jumlah: items.filter((it) => def.some((b) => b.no === it.no && !b.induk)).reduce((a, it) => a + n(it.jumlah), 0), induk: true });
  return rows;
}

/**
 * RL 3.13: jumlah per jenis tindakan. Baris anak (2.6/3.9/4.4) = tindakan yang dipetakan
 * langsung + seluruh tindakan kelompoknya pada pasien < 18 tahun. TOTAL = jumlah tindakan
 * (tiap tindakan sekali, tanpa penghitungan ganda baris anak). Baris kelompok = judul.
 * @param {{ no: string, jumlah: number, umur_tahun?: number|null }[]} items
 */
export function agregatRehab(items) {
  const acc = new Map();
  const tambah = (no, v) => acc.set(no, { jumlah: n(acc.get(no)?.jumlah) + v });
  let total = 0;
  for (const it of items) {
    if (!BARIS_RL313.some((b) => b.no === it.no && !b.induk)) continue;
    const jml = n(it.jumlah);
    total += jml;
    tambah(it.no, jml);
    const grup = it.no.split('.')[0];
    const anak = BARIS_ANAK_RL313[grup];
    if (anak && it.no !== anak && it.umur_tahun !== null && it.umur_tahun !== undefined && n(it.umur_tahun) < BATAS_UMUR_ANAK) tambah(anak, jml);
  }
  const rows = susunBaris(BARIS_RL313, acc, ['jumlah']);
  rows.push({ no: '99', kegiatan: 'TOTAL', jumlah: total, induk: true });
  return rows;
}

/**
 * RL 3.15: satu kunjungan dicatat pada terapi utama (juknis butir 4).
 * Terapi utama = baris 2–8 bernilai tindakan terbesar (seri → nomor terkecil); bila hanya
 * pemeriksaan → baris 1. Kunjungan berdiagnosis utama F00–F99 tanpa tindakan terpetakan → baris 1.
 * @param {{ kunjungan_id: number, jk: 'L'|'P', no: string, nilai?: number }[]} tindakan
 * @param {{ kunjungan_id: number, jk: 'L'|'P' }[]} kunjunganJiwa  kunjungan dengan diagnosis F
 */
export function agregatJiwa(tindakan, kunjunganJiwa = []) {
  const per = new Map();
  for (const t of tindakan) {
    if (!BARIS_RL315.some((b) => b.no === t.no)) continue;
    const cur = per.get(t.kunjungan_id);
    const lebihBaik = (a, b) => {
      const ta = a.no !== '1';
      const tb = b.no !== '1';
      if (ta !== tb) return ta;
      if (n(a.nilai) !== n(b.nilai)) return n(a.nilai) > n(b.nilai);
      return Number(a.no) < Number(b.no);
    };
    if (!cur || lebihBaik(t, cur)) per.set(t.kunjungan_id, t);
  }
  for (const k of kunjunganJiwa) if (!per.has(k.kunjungan_id)) per.set(k.kunjungan_id, { ...k, no: '1' });
  const acc = new Map(BARIS_RL315.map((b) => [b.no, { l: 0, p: 0, jumlah: 0 }]));
  for (const t of per.values()) {
    const a = acc.get(t.no);
    a[t.jk === 'P' ? 'p' : 'l']++;
    a.jumlah++;
  }
  const rows = BARIS_RL315.map((b) => ({ no: b.no, kegiatan: b.label, ...acc.get(b.no) }));
  rows.push({ no: '99', kegiatan: 'TOTAL', l: rows.reduce((a, r) => a + r.l, 0), p: rows.reduce((a, r) => a + r.p, 0), jumlah: rows.reduce((a, r) => a + r.jumlah, 0), induk: true });
  return rows;
}

// =============================================================================
// RL 3.12 — PEMBEDAHAN
// =============================================================================
export const SPESIALISASI_RL312 = [
  ['BEDAH', 'Bedah'], ['OBGIN', 'Obstetri dan Ginekologi'], ['BEDAH_SARAF', 'Bedah Saraf (Non Stroke)'], ['THT', 'THT'], ['MATA', 'Mata'],
  ['KULIT_KELAMIN', 'Kulit dan Kelamin'], ['GIGI_MULUT', 'Gigi dan Mulut'], ['BEDAH_ANAK', 'Bedah Anak'], ['KARDIOVASKULAR', 'Kardiovaskular'],
  ['ORTHOPEDI', 'Bedah Orthopedi'], ['THORAKS', 'Thoraks'], ['DIGESTIF', 'Digestif'], ['UROLOGI', 'Urologi'], ['BEDAH_SARAF_STROKE', 'Bedah Saraf (Stroke)'],
  ['KANKER', 'Kanker'], ['LAIN', 'Lain-lain'],
].map(([key, label], i) => ({ no: String(i + 1), key, label }));
export const GOLONGAN_OPERASI = { KHUSUS: 'Khusus', BESAR: 'Besar', SEDANG: 'Sedang', KECIL: 'Kecil' };

/**
 * @param {{ spesialisasi: string|null, golongan: string|null }[]} items  satu per operasi selesai
 * @returns {{ rows: object[], tanpaGolongan: number, tanpaSpesialisasi: number }}
 */
export function agregatPembedahan(items) {
  const kosong = () => ({ khusus: 0, besar: 0, sedang: 0, kecil: 0, total: 0 });
  const acc = new Map(SPESIALISASI_RL312.map((s) => [s.key, kosong()]));
  let tanpaGolongan = 0;
  let tanpaSpesialisasi = 0;
  for (const it of items) {
    if (!it.golongan || !Object.hasOwn(GOLONGAN_OPERASI, it.golongan)) {
      tanpaGolongan++;
      continue;
    }
    let sp = it.spesialisasi;
    if (!sp || !acc.has(sp)) {
      tanpaSpesialisasi++;
      sp = 'LAIN';
    }
    const a = acc.get(sp);
    a[it.golongan.toLowerCase()]++;
    a.total++;
  }
  const rows = SPESIALISASI_RL312.map((s) => ({ no: s.no, spesialisasi: s.label, ...acc.get(s.key) }));
  const tot = kosong();
  for (const r of rows) for (const k of Object.keys(tot)) tot[k] += r[k];
  rows.push({ no: '99', spesialisasi: 'TOTAL', ...tot, induk: true });
  return { rows, tanpaGolongan, tanpaSpesialisasi };
}

// =============================================================================
// RL 3.16 — KELUARGA BERENCANA
// =============================================================================
export const METODE_KB = [
  ['MOW', 'Tubektomi/MOW/Sterilisasi wanita'], ['MOP', 'Vasektomi/MOP/Sterilisasi pria'], ['IMPLAN', 'Implan'],
  ['AKDR', 'Alat Kontrasepsi Dalam Rahim (AKDR) / Intra Uterine Device (IUD)'], ['SUNTIK', 'Suntik'], ['PIL', 'Pil'], ['KONDOM', 'Kondom'],
  ['MAL', 'MAL (Metode Amenore Laktasi)'],
].map(([key, label], i) => ({ no: String(i + 1), key, label }));
export const PELAYANAN_KB = { PASCA_PERSALINAN: 'Pasca persalinan (0–42 hari)', PASCA_KEGUGURAN: 'Pasca keguguran (0–14 hari)', INTERVAL: 'Interval' };
export const KOLOM_KB = [
  { key: 'pasca_persalinan', label: 'Pelayanan KB: Pasca Persalinan' },
  { key: 'pasca_keguguran', label: 'Pelayanan KB: Pasca Keguguran' },
  { key: 'interval', label: 'Pelayanan KB: Interval' },
  { key: 'total', label: 'Pelayanan KB: Total' },
  { key: 'komplikasi', label: 'Komplikasi KB' },
  { key: 'kegagalan', label: 'Kegagalan KB' },
  { key: 'efek_samping', label: 'Efek Samping' },
  { key: 'drop_out', label: 'Drop Out' },
];

/** @param {{ metode: string, pelayanan?: string|null, komplikasi?: boolean, kegagalan?: boolean, efek_samping?: boolean, drop_out?: boolean }[]} items */
export function agregatKB(items) {
  const kosong = () => Object.fromEntries(KOLOM_KB.map((k) => [k.key, 0]));
  const acc = new Map(METODE_KB.map((m) => [m.key, kosong()]));
  for (const it of items) {
    const a = acc.get(it.metode);
    if (!a) continue;
    if (it.pelayanan && Object.hasOwn(PELAYANAN_KB, it.pelayanan)) {
      a[it.pelayanan.toLowerCase()]++;
      a.total++;
    }
    for (const k of ['komplikasi', 'kegagalan', 'efek_samping', 'drop_out']) if (n(it[k])) a[k]++;
  }
  const rows = METODE_KB.map((m) => ({ no: m.no, metode: m.label, ...acc.get(m.key) }));
  const tot = kosong();
  for (const r of rows) for (const k of Object.keys(tot)) tot[k] += r[k];
  rows.push({ no: '99', metode: 'TOTAL', ...tot, induk: true });
  return rows;
}

// =============================================================================
// RL 3.17 — FARMASI: PENGADAAN OBAT
// =============================================================================
export const GOLONGAN_OBAT = [
  { no: '1', generik: 1, fornas: 1, label: 'Obat Generik Formularium Nasional' },
  { no: '2', generik: 1, fornas: 0, label: 'Obat Generik Non Formularium Nasional' },
  { no: '3', generik: 0, fornas: 1, label: 'Obat Non Generik Formularium Nasional' },
  { no: '4', generik: 0, fornas: 0, label: 'Obat Non Generik Non Formularium Nasional' },
];

/** @param {{ generik: number|boolean, fornas: number|boolean, tersedia: number|boolean }[]} items  satu per item obat */
export function agregatObat(items) {
  const rows = GOLONGAN_OBAT.map((g) => {
    const list = items.filter((it) => Number(Boolean(n(it.generik))) === g.generik && Number(Boolean(n(it.fornas))) === g.fornas);
    return { no: g.no, golongan: g.label, jumlah_item: list.length, tersedia: list.filter((it) => n(it.tersedia)).length };
  });
  rows.push({ no: '99', golongan: 'TOTAL', jumlah_item: rows.reduce((a, r) => a + r.jumlah_item, 0), tersedia: rows.reduce((a, r) => a + r.tersedia, 0), induk: true });
  return rows;
}
