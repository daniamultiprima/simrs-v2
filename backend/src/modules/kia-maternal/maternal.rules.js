/**
 * ATURAN MURNI KIA MATERNAL — ANC (antenatal care) & NIFAS (KF1–KF4). Tanpa DB; diuji di
 * tests/kia-maternal-rules.test.js. Dipakai backend (module.js) — cermin ringkas di frontend
 * features/kia-maternal/rules.ts (hitung langsung di form).
 *
 * Dasar:
 *  - Permenkes 21/2021 Pasal 13: ANC minimal 6× (TM1 1×, TM2 2×, TM3 3×), minimal 2× oleh dokter
 *    (TM1 & TM3, termasuk USG); isi pelayanan "10T" (timbang BB & ukur TB, tekanan darah, LiLA,
 *    TFU, presentasi janin & DJJ, skrining status & imunisasi Td, tablet tambah darah ≥ 90,
 *    tes laboratorium, tatalaksana kasus, temu wicara/konseling termasuk skrining kesehatan jiwa).
 *  - Permenkes 21/2021 Pasal 21: kunjungan nifas minimal 4× — KF1 6 jam–2 hari, KF2 3–7 hari,
 *    KF3 8–28 hari, KF4 29–42 hari.
 *  - PP 28/2024 Pasal 11: ANC terpadu, skrining faktor risiko & pendampingan risiko tinggi; paket
 *    nifas termasuk konseling KB.
 *  - Kartu Skor Poedji Rochjati (KSPR): skor awal 2; faktor risiko 4 atau 8; KRR (skor 2),
 *    KRT (6–10), KRST (≥ 12).
 *
 * Batas trimester mengikuti Buku KIA (TM1 0–12 minggu, TM2 >12–24 minggu, TM3 >24 minggu), dihitung
 * dari usia kehamilan dalam MINGGU GENAP (UK "12 minggu 5 hari" = TM1; "13 minggu" = TM2;
 * "25 minggu" = TM3). Ubah BATAS_TRIMESTER bila RS memakai definisi lain (mis. 13/27 minggu WHO).
 */

export const HARI_KEHAMILAN = 280; // aturan Naegele: HPL = HPHT + 280 hari (= +7 hari −3 bulan +1 tahun)
export const BATAS_TRIMESTER = { tm1MaksMinggu: 12, tm2MaksMinggu: 24 };
/** Target minimal kunjungan ANC per trimester (Permenkes 21/2021 Ps. 13). */
export const TARGET_ANC = { 1: 1, 2: 2, 3: 3 };
export const TARGET_TTD = 90;
export const BATAS_LILA_KEK = 23.5; // cm
export const BATAS_HB_ANEMIA = 11; // g/dL (ibu hamil)

// -----------------------------------------------------------------------------
// Tanggal (string "YYYY-MM-DD", dihitung di UTC agar bebas pergeseran zona waktu)
// -----------------------------------------------------------------------------
const RE_TGL = /^(\d{4})-(\d{2})-(\d{2})/;
const keUtc = (t) => {
  const m = RE_TGL.exec(String(t ?? ''));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN;
};
const dariUtc = (ms) => new Date(ms).toISOString().slice(0, 10);

/** "YYYY-MM-DD" + n hari. null bila tanggal tidak valid. */
export function tambahHari(tgl, n) {
  const ms = keUtc(tgl);
  return Number.isNaN(ms) ? null : dariUtc(ms + Number(n) * 86_400_000);
}
/** Selisih hari kalender b − a. null bila salah satu tidak valid. */
export function selisihHari(a, b) {
  const x = keUtc(a);
  const y = keUtc(b);
  return Number.isNaN(x) || Number.isNaN(y) ? null : Math.round((y - x) / 86_400_000);
}

/** HPL (hari perkiraan lahir) menurut Naegele: HPHT + 280 hari. */
export const hplNaegele = (hpht) => tambahHari(hpht, HARI_KEHAMILAN);
/** HPHT "efektif" dari HPL (dipakai bila HPL dikoreksi USG). */
export const hphtDariHpl = (hpl) => tambahHari(hpl, -HARI_KEHAMILAN);

/**
 * Usia kehamilan pada `tanggal`. Dasar: HPL (bila ada; HPL koreksi USG ikut terpakai) selain itu HPHT.
 * @returns {{ minggu: number, hari: number, total_hari: number } | null}
 */
export function usiaKehamilan({ hpht, hpl } = {}, tanggal) {
  const dasar = hpl ? hphtDariHpl(hpl) : hpht;
  const d = selisihHari(dasar, tanggal);
  if (d === null || d < 0) return null;
  return { minggu: Math.floor(d / 7), hari: d % 7, total_hari: d };
}

/** Trimester (1/2/3) dari usia kehamilan dalam minggu genap. */
export function trimester(minggu) {
  const m = Number(minggu);
  if (!Number.isFinite(m) || m < 0) return null;
  if (m <= BATAS_TRIMESTER.tm1MaksMinggu) return 1;
  if (m <= BATAS_TRIMESTER.tm2MaksMinggu) return 2;
  return 3;
}

/** Tanggal terakhir sebuah trimester (inklusif) untuk kehamilan dengan HPHT efektif tsb. */
export function akhirTrimester(hphtEfektif, tm) {
  if (tm === 1) return tambahHari(hphtEfektif, (BATAS_TRIMESTER.tm1MaksMinggu + 1) * 7 - 1);
  if (tm === 2) return tambahHari(hphtEfektif, (BATAS_TRIMESTER.tm2MaksMinggu + 1) * 7 - 1);
  return null;
}

/** Umur (tahun penuh) pada tanggal tertentu. */
export function umurTahun(tanggalLahir, pada) {
  const a = RE_TGL.exec(String(tanggalLahir ?? ''));
  const b = RE_TGL.exec(String(pada ?? ''));
  if (!a || !b) return null;
  let u = +b[1] - +a[1];
  if (+b[2] < +a[2] || (+b[2] === +a[2] && +b[3] < +a[3])) u -= 1;
  return u;
}

// -----------------------------------------------------------------------------
// KARTU SKOR POEDJI ROCHJATI (KSPR)
// Kelompok I = Ada Potensi Gawat Obstetri (APGO), II = Ada Gawat Obstetri (AGO),
// III = Ada Gawat Darurat Obstetri (AGDO). Skor awal ibu hamil = 2.
// -----------------------------------------------------------------------------
export const KSPR_SKOR_AWAL = 2;
export const KSPR_KELOMPOK = { I: 'Ada potensi gawat obstetri (APGO)', II: 'Ada gawat obstetri (AGO)', III: 'Ada gawat darurat obstetri (AGDO)' };
export const KSPR_ITEM = [
  ['MUDA_HAMIL1', '1', 'I', 'Terlalu muda, hamil I ≤ 16 tahun', 4],
  ['LAMBAT_HAMIL1', '2a', 'I', 'Terlalu lambat hamil I, kawin ≥ 4 tahun', 4],
  ['TUA_HAMIL1', '2b', 'I', 'Terlalu tua, hamil I ≥ 35 tahun', 4],
  ['CEPAT_HAMIL_LAGI', '3', 'I', 'Terlalu cepat hamil lagi (< 2 tahun)', 4],
  ['LAMA_HAMIL_LAGI', '4', 'I', 'Terlalu lama hamil lagi (≥ 10 tahun)', 4],
  ['BANYAK_ANAK', '5', 'I', 'Terlalu banyak anak, 4 atau lebih', 4],
  ['TUA_UMUR', '6', 'I', 'Terlalu tua, umur ≥ 35 tahun', 4],
  ['PENDEK', '7', 'I', 'Terlalu pendek ≤ 145 cm', 4],
  ['GAGAL_HAMIL', '8', 'I', 'Pernah gagal kehamilan', 4],
  ['RIW_TARIKAN', '9a', 'I', 'Pernah melahirkan dengan tarikan tang/vakum', 4],
  ['RIW_URI_DIROGOH', '9b', 'I', 'Pernah melahirkan dengan uri dirogoh', 4],
  ['RIW_INFUS_TRANSFUSI', '9c', 'I', 'Pernah melahirkan dengan diberi infus/transfusi', 4],
  ['RIW_SESAR', '10', 'I', 'Pernah operasi sesar', 8],
  ['KURANG_DARAH', '11a', 'II', 'Penyakit pada ibu hamil: kurang darah', 4],
  ['MALARIA', '11b', 'II', 'Penyakit pada ibu hamil: malaria', 4],
  ['TBC_PARU', '11c', 'II', 'Penyakit pada ibu hamil: TBC paru', 4],
  ['PAYAH_JANTUNG', '11d', 'II', 'Penyakit pada ibu hamil: payah jantung', 4],
  ['KENCING_MANIS', '11e', 'II', 'Penyakit pada ibu hamil: kencing manis (diabetes)', 4],
  ['PMS', '11f', 'II', 'Penyakit pada ibu hamil: penyakit menular seksual', 4],
  ['BENGKAK_HIPERTENSI', '12', 'II', 'Bengkak pada muka/tungkai dan tekanan darah tinggi', 4],
  ['GEMELLI', '13', 'II', 'Hamil kembar 2 atau lebih', 4],
  ['HIDRAMNION', '14', 'II', 'Hamil kembar air (hidramnion)', 4],
  ['IUFD', '15', 'II', 'Bayi mati dalam kandungan', 4],
  ['SEROTINUS', '16', 'II', 'Kehamilan lebih bulan', 4],
  ['SUNGSANG', '17', 'II', 'Letak sungsang', 8],
  ['LINTANG', '18', 'II', 'Letak lintang', 8],
  ['PERDARAHAN', '19', 'III', 'Perdarahan dalam kehamilan ini', 8],
  ['PREEKLAMPSIA', '20', 'III', 'Preeklampsia berat / kejang-kejang', 8],
].map(([key, no, kelompok, label, skor]) => ({ key, no, kelompok, label, skor }));
export const KSPR_KEYS = KSPR_ITEM.map((i) => i.key);
const KSPR_MAP = new Map(KSPR_ITEM.map((i) => [i.key, i]));
export const KATEGORI_RISIKO = {
  KRR: 'Kehamilan risiko rendah (skor 2)',
  KRT: 'Kehamilan risiko tinggi (skor 6–10)',
  KRST: 'Kehamilan risiko sangat tinggi (skor ≥ 12)',
};

/** Kategori dari total skor KSPR (skor selalu genap: 2, 6, 10, 14, ...). */
export function kategoriKspr(skor) {
  const s = Number(skor);
  if (s >= 12) return 'KRST';
  if (s >= 6) return 'KRT';
  return 'KRR';
}

/**
 * Hitung skor KSPR dari daftar kunci item (duplikat & kunci asing diabaikan).
 * @returns {{ item: string[], skor: number, kategori: 'KRR'|'KRT'|'KRST' }}
 */
export function skorKspr(items = []) {
  const item = [...new Set(items)].filter((k) => KSPR_MAP.has(k)).sort((a, b) => KSPR_KEYS.indexOf(a) - KSPR_KEYS.indexOf(b));
  const skor = KSPR_SKOR_AWAL + item.reduce((s, k) => s + KSPR_MAP.get(k).skor, 0);
  return { item, skor, kategori: kategoriKspr(skor) };
}

/**
 * Item KSPR yang dapat ditentukan OBJEKTIF dari identitas & riwayat (ditambahkan otomatis saat simpan).
 *  - Umur ≤ 16 & hamil pertama → MUDA_HAMIL1; umur ≥ 35 & hamil pertama → TUA_HAMIL1;
 *    umur ≥ 35 & bukan hamil pertama → TUA_UMUR (tidak dobel dengan TUA_HAMIL1).
 *  - TB ≤ 145 cm → PENDEK; anak hidup ≥ 4 (atau partus ≥ 4 bila jumlah anak hidup kosong) → BANYAK_ANAK;
 *    abortus ≥ 1 → GAGAL_HAMIL.
 */
export function ksprOtomatis({ umur, tb_cm, gravida, partus, hidup, abortus } = {}) {
  const out = [];
  const u = umur === null || umur === undefined ? null : Number(umur);
  const g = Number(gravida);
  if (u !== null && Number.isFinite(u)) {
    if (u <= 16 && g === 1) out.push('MUDA_HAMIL1');
    if (u >= 35 && g === 1) out.push('TUA_HAMIL1');
    if (u >= 35 && g > 1) out.push('TUA_UMUR');
  }
  if (tb_cm !== null && tb_cm !== undefined && Number(tb_cm) > 0 && Number(tb_cm) <= 145) out.push('PENDEK');
  const anak = hidup !== null && hidup !== undefined ? Number(hidup) : Number(partus);
  if (Number.isFinite(anak) && anak >= 4) out.push('BANYAK_ANAK');
  if (Number(abortus) >= 1) out.push('GAGAL_HAMIL');
  return out;
}

/**
 * Saran item KSPR dari temuan pemeriksaan ANC (TIDAK otomatis dicentang — ditampilkan sebagai saran).
 * @param {object[]} anc kunjungan ANC (hb, td_sistolik, td_diastolik, edema, presentasi, usia_kehamilan_minggu)
 * @param {{ ukMingguKini?: number|null }} [opsi]
 */
export function saranKsprDariAnc(anc = [], { ukMingguKini = null } = {}) {
  const s = new Set();
  for (const a of anc) {
    if (a.hb !== null && a.hb !== undefined && Number(a.hb) < BATAS_HB_ANEMIA) s.add('KURANG_DARAH');
    if (hipertensi(a) && Number(a.edema)) s.add('BENGKAK_HIPERTENSI');
    if (Number(a.usia_kehamilan_minggu) >= 36 && a.presentasi === 'BOKONG') s.add('SUNGSANG');
    if (Number(a.usia_kehamilan_minggu) >= 36 && a.presentasi === 'LINTANG') s.add('LINTANG');
  }
  if (ukMingguKini !== null && ukMingguKini >= 42) s.add('SEROTINUS');
  return [...s];
}

// -----------------------------------------------------------------------------
// Peringatan klinis (form & ringkasan)
// -----------------------------------------------------------------------------
export const hipertensi = (a) => Number(a?.td_sistolik) >= 140 || Number(a?.td_diastolik) >= 90;
const proteinPositif = (p) => ['POS1', 'POS2', 'POS3', 'POS4'].includes(p);

/** Peringatan dari satu kunjungan ANC. @returns {{ kode: string, tingkat: 'warning'|'danger', pesan: string }[]} */
export function peringatanAnc(a = {}) {
  const out = [];
  const add = (kode, tingkat, pesan) => out.push({ kode, tingkat, pesan });
  const sis = Number(a.td_sistolik);
  const dia = Number(a.td_diastolik);
  if (sis >= 160 || dia >= 110) add('HIPERTENSI_BERAT', 'danger', `TD ${sis}/${dia} mmHg ≥ 160/110 — hipertensi berat, waspada preeklampsia berat`);
  else if (hipertensi(a)) add('HIPERTENSI', 'warning', `TD ${a.td_sistolik ?? '-'}/${a.td_diastolik ?? '-'} mmHg ≥ 140/90 — skrining preeklampsia (protein urin)`);
  if (hipertensi(a) && proteinPositif(a.protein_urin)) add('PREEKLAMPSIA', 'danger', 'Hipertensi + proteinuria — curiga preeklampsia, tatalaksana/rujuk');
  if (a.lila_cm !== null && a.lila_cm !== undefined && Number(a.lila_cm) < BATAS_LILA_KEK) add('KEK', 'warning', `LiLA ${a.lila_cm} cm < ${BATAS_LILA_KEK} cm — Kurang Energi Kronis (KEK)`);
  if (a.hb !== null && a.hb !== undefined) {
    const hb = Number(a.hb);
    if (hb < 7) add('ANEMIA_BERAT', 'danger', `Hb ${hb} g/dL < 7 — anemia berat`);
    else if (hb < BATAS_HB_ANEMIA) add('ANEMIA', 'warning', `Hb ${hb} g/dL < ${BATAS_HB_ANEMIA} — anemia pada kehamilan`);
  }
  if (a.djj !== null && a.djj !== undefined && (Number(a.djj) < 120 || Number(a.djj) > 160)) add('DJJ', 'danger', `DJJ ${a.djj}/menit di luar 120–160`);
  if (a.gula_darah !== null && a.gula_darah !== undefined && Number(a.gula_darah) >= 200) add('GULA_DARAH', 'warning', `Gula darah ${a.gula_darah} mg/dL ≥ 200 — evaluasi diabetes`);
  for (const [k, label] of [['hiv', 'HIV'], ['sifilis', 'Sifilis'], ['hbsag', 'HBsAg']]) if (a[k] === 'REAKTIF') add(`${k.toUpperCase()}_REAKTIF`, 'danger', `${label} reaktif — tatalaksana PPIA/rujuk`);
  if (Number(a.usia_kehamilan_minggu) >= 36 && ['BOKONG', 'LINTANG'].includes(a.presentasi)) add('MALPRESENTASI', 'warning', `Presentasi ${a.presentasi === 'BOKONG' ? 'bokong (sungsang)' : 'lintang'} pada UK ≥ 36 minggu`);
  const jiwa = tafsirSkriningJiwa(a.skrining_jiwa_instrumen, a.skrining_jiwa_skor);
  if (jiwa === 'POSITIF') add('SKRINING_JIWA', 'warning', 'Skrining kesehatan jiwa positif — evaluasi lanjut/rujuk');
  return out;
}

/** Peringatan kunjungan nifas. */
export function peringatanNifas(n = {}) {
  const out = [];
  const add = (kode, tingkat, pesan) => out.push({ kode, tingkat, pesan });
  if (hipertensi(n)) add('HIPERTENSI', Number(n.td_sistolik) >= 160 || Number(n.td_diastolik) >= 110 ? 'danger' : 'warning', `TD ${n.td_sistolik ?? '-'}/${n.td_diastolik ?? '-'} mmHg ≥ 140/90 — waspada preeklampsia pascasalin`);
  if (n.suhu !== null && n.suhu !== undefined && Number(n.suhu) >= 38) add('DEMAM', 'danger', `Suhu ${n.suhu} °C ≥ 38 — curiga infeksi nifas`);
  if (n.nadi !== null && n.nadi !== undefined && Number(n.nadi) > 100) add('TAKIKARDIA', 'warning', `Nadi ${n.nadi}/menit > 100`);
  if (Number(n.perdarahan_ml) >= 500) add('HPP', 'danger', `Perdarahan ${n.perdarahan_ml} mL ≥ 500 — perdarahan pascasalin`);
  if (Number(n.lokia_berbau) || n.lokia === 'PURULENTA') add('LOKIA', 'danger', 'Lokia berbau/purulenta — curiga infeksi');
  if (n.involusi === 'SUBINVOLUSI') add('SUBINVOLUSI', 'warning', 'Subinvolusi uterus');
  if (Number(n.epds_menyakiti_diri)) add('EPDS_10', 'danger', 'Ada pikiran menyakiti diri (EPDS butir 10) — evaluasi segera');
  else if (tafsirSkriningJiwa('EPDS', n.epds_skor) === 'POSITIF') add('EPDS', 'warning', `EPDS ${n.epds_skor} ≥ 13 — kemungkinan depresi pascasalin`);
  if (Array.isArray(n.tanda_bahaya) && n.tanda_bahaya.length) add('TANDA_BAHAYA', 'danger', `Tanda bahaya nifas: ${n.tanda_bahaya.length} temuan`);
  return out;
}

/**
 * Tafsir skrining jiwa: EPDS ≥ 13 (Cox 1987) & SRQ-20 ≥ 6 (ambang yang lazim dipakai di Indonesia)
 * → 'POSITIF'; selain itu 'NEGATIF'; null bila tidak diisi / instrumen lain.
 */
export function tafsirSkriningJiwa(instrumen, skor) {
  if (skor === null || skor === undefined || skor === '') return null;
  const s = Number(skor);
  if (!Number.isFinite(s)) return null;
  if (instrumen === 'EPDS') return s >= 13 ? 'POSITIF' : 'NEGATIF';
  if (instrumen === 'SRQ20') return s >= 6 ? 'POSITIF' : 'NEGATIF';
  return null;
}

// -----------------------------------------------------------------------------
// Cakupan ANC (K1–K6) & kunjungan berikutnya
// -----------------------------------------------------------------------------
const urutAnc = (anc) => [...anc].sort((a, b) => String(a.tanggal).localeCompare(String(b.tanggal)) || Number(a.id ?? 0) - Number(b.id ?? 0));

/**
 * @param {object[]} anc kunjungan ANC (tanggal, trimester, is_dokter, usg, id)
 */
export function cakupanAnc(anc = []) {
  const urut = urutAnc(anc);
  const perTm = { 1: 0, 2: 0, 3: 0 };
  const dokter = { total: 0, tm1: 0, tm3: 0 };
  const usg = { tm1: 0, tm3: 0 };
  for (const a of urut) {
    const tm = Number(a.trimester);
    if (perTm[tm] !== undefined) perTm[tm] += 1;
    if (Number(a.is_dokter)) {
      dokter.total += 1;
      if (tm === 1) dokter.tm1 += 1;
      if (tm === 3) dokter.tm3 += 1;
    }
    if (Number(a.usg)) {
      if (tm === 1) usg.tm1 += 1;
      if (tm === 3) usg.tm3 += 1;
    }
  }
  const kunjungan = urut.map((a, i) => ({ ke: i + 1, id: a.id ?? null, tanggal: String(a.tanggal).slice(0, 10), trimester: Number(a.trimester), is_dokter: Boolean(Number(a.is_dokter)), usg: Boolean(Number(a.usg)) }));
  const kurangPerTm = Object.fromEntries(Object.entries(TARGET_ANC).map(([tm, t]) => [tm, Math.max(0, t - perTm[tm])]));
  return {
    total: urut.length,
    per_trimester: perTm,
    target: TARGET_ANC,
    kurang_per_trimester: kurangPerTm,
    kunjungan,
    dokter,
    usg,
    k1_murni: Boolean(urut[0] && Number(urut[0].trimester) === 1),
    memenuhi_k6: urut.length >= 6 && Object.values(kurangPerTm).every((n) => n === 0),
    memenuhi_dokter: dokter.tm1 >= 1 && dokter.tm3 >= 1,
    memenuhi_usg: usg.tm1 >= 1 && usg.tm3 >= 1,
  };
}

/** Kode kunjungan ANC SATUSEHAT (Encounter.identifier): K1M (K1 murni, TM1) / K1A (K1 akses) / K2..K6. */
export function kodeKunjunganAnc(ke, tm) {
  if (Number(ke) === 1) return Number(tm) === 1 ? 'K1M' : 'K1A';
  return `K${Math.min(Number(ke), 6)}`;
}

/**
 * Saran tanggal kunjungan ANC berikutnya. Interval lazim: tiap 4 minggu s.d. UK 28 minggu, tiap
 * 2 minggu s.d. 36 minggu, lalu tiap minggu; dimajukan agar kuota trimester berjalan (1/2/3) tidak
 * terlewat; tidak melewati HPL. Tanggal di masa lalu → `terlambat` (seharusnya sudah kontrol).
 * @returns {{ tanggal: string, uk_minggu: number|null, trimester: number|null, alasan: string, terlambat: boolean } | null}
 */
export function kunjunganBerikutnya(keh = {}, anc = [], hariIni) {
  if (keh.status && keh.status !== 'AKTIF') return null;
  const dasar = { hpht: keh.hpht, hpl: keh.hpl };
  const hphtEf = keh.hpl ? hphtDariHpl(keh.hpl) : keh.hpht;
  if (!hphtEf) return null;
  const urut = urutAnc(anc);
  const tutup = (tanggal, alasan) => {
    let t = tanggal;
    if (keh.hpl && t > keh.hpl) t = keh.hpl;
    const uk = usiaKehamilan(dasar, t);
    return { tanggal: t, uk_minggu: uk?.minggu ?? null, trimester: uk ? trimester(uk.minggu) : null, alasan, terlambat: t < hariIni };
  };
  if (!urut.length) return tutup(hariIni, 'Belum ada kunjungan ANC — lakukan K1 secepatnya');
  const akhir = urut[urut.length - 1];
  const ukAkhir = usiaKehamilan(dasar, akhir.tanggal);
  const mg = ukAkhir?.minggu ?? 0;
  const interval = mg < 28 ? 28 : mg < 36 ? 14 : 7;
  let calon = tambahHari(akhir.tanggal, interval);
  let alasan = `Interval ${interval / 7} minggu (UK ${mg} minggu pada kunjungan terakhir)`;
  const { kurang_per_trimester: kurang } = cakupanAnc(urut);
  const tmAkhir = trimester(mg);
  for (const tm of [1, 2]) {
    if (tmAkhir !== null && tmAkhir <= tm && kurang[tm] > 0) {
      const batas = akhirTrimester(hphtEf, tm);
      if (batas && calon > batas && batas > String(akhir.tanggal).slice(0, 10)) {
        calon = batas;
        alasan = `Kuota TM${tm} belum terpenuhi (kurang ${kurang[tm]}×) — kunjungi sebelum trimester berakhir`;
      }
      break;
    }
  }
  return tutup(calon, alasan);
}

// -----------------------------------------------------------------------------
// 10T — kelengkapan pelayanan ANC terpadu per kehamilan
// -----------------------------------------------------------------------------
export const LAB_ANC = [
  ['hb', 'Hemoglobin'],
  ['golongan_darah', 'Golongan darah'],
  ['protein_urin', 'Protein urin'],
  ['gula_darah', 'Gula darah'],
  ['hiv', 'HIV'],
  ['sifilis', 'Sifilis'],
  ['hbsag', 'HBsAg'],
];
const ada = (v) => v !== null && v !== undefined && v !== '';

/**
 * Kelengkapan 10T lintas seluruh kunjungan ANC kehamilan.
 * @returns {{ kode: string, label: string, lengkap: boolean, keterangan: string }[]}
 */
export function kelengkapan10T(keh = {}, anc = []) {
  const any = (f) => anc.some(f);
  const ttd = anc.reduce((s, a) => s + (Number(a.ttd_diberikan_jumlah) || 0), 0);
  const tdStatus = statusTdTerakhir(anc);
  const labKurang = LAB_ANC.filter(([k]) => !(any((a) => ada(a[k])) || (k === 'golongan_darah' && ada(keh.golongan_darah)))).map(([, l]) => l);
  const temuan = anc.some((a) => peringatanAnc(a).length) || ['KRT', 'KRST'].includes(keh.kspr_kategori);
  const ditatalaksana = any((a) => ada(a.tatalaksana) || Number(a.rujukan));
  const konseling = any((a) => Array.isArray(a.konseling) && a.konseling.length);
  const jiwa = any((a) => ada(a.skrining_jiwa_skor) || ada(a.skrining_jiwa_hasil));
  const r = (kode, label, lengkap, keterangan) => ({ kode, label, lengkap: Boolean(lengkap), keterangan });
  return [
    r('T1', 'Timbang berat badan & ukur tinggi badan', any((a) => ada(a.bb_kg)) && ada(keh.tb_cm), [any((a) => ada(a.bb_kg)) ? null : 'BB belum ditimbang', ada(keh.tb_cm) ? null : 'TB belum diukur'].filter(Boolean).join('; ') || 'Lengkap'),
    r('T2', 'Ukur tekanan darah', any((a) => ada(a.td_sistolik) && ada(a.td_diastolik)), any((a) => ada(a.td_sistolik)) ? 'Lengkap' : 'TD belum diukur'),
    r('T3', 'Ukur lingkar lengan atas (LiLA)', any((a) => ada(a.lila_cm)), any((a) => ada(a.lila_cm)) ? 'Lengkap' : 'LiLA belum diukur'),
    r('T4', 'Ukur tinggi fundus uteri (TFU)', any((a) => ada(a.tfu_cm)), any((a) => ada(a.tfu_cm)) ? 'Lengkap' : 'TFU belum diukur'),
    r('T5', 'Tentukan presentasi janin & DJJ', any((a) => ada(a.presentasi)) && any((a) => ada(a.djj)), [any((a) => ada(a.presentasi)) ? null : 'presentasi belum dinilai', any((a) => ada(a.djj)) ? null : 'DJJ belum dihitung'].filter(Boolean).join('; ') || 'Lengkap'),
    r('T6', 'Skrining status imunisasi Td & pemberian bila perlu', tdStatus !== null, tdStatus ? `Status terakhir ${tdStatus}` : 'Status Td belum diskrining'),
    r('T7', `Tablet tambah darah ≥ ${TARGET_TTD} tablet`, ttd >= TARGET_TTD, `${ttd} tablet tercatat`),
    r('T8', 'Tes laboratorium', labKurang.length === 0, labKurang.length ? `Belum: ${labKurang.join(', ')}` : 'Lengkap'),
    r('T9', 'Tatalaksana/penanganan kasus', !temuan || ditatalaksana, !temuan ? 'Tidak ada temuan yang memerlukan tatalaksana' : ditatalaksana ? 'Tatalaksana/rujukan tercatat' : 'Ada temuan risiko — tatalaksana belum dicatat'),
    r('T10', 'Temu wicara/konseling (termasuk skrining kesehatan jiwa)', konseling && jiwa, [konseling ? null : 'konseling belum dicatat', jiwa ? null : 'skrining jiwa belum dilakukan'].filter(Boolean).join('; ') || 'Lengkap'),
  ];
}

export const STATUS_TD = ['T0', 'T1', 'T2', 'T3', 'T4', 'T5'];
/** Status Td terakhir (memperhitungkan dosis yang diberikan pada kunjungan). */
export function statusTdTerakhir(anc = []) {
  let best = null;
  for (const a of anc) {
    for (const v of [a.status_td, a.td_diberikan]) {
      if (STATUS_TD.includes(v) && (best === null || STATUS_TD.indexOf(v) > STATUS_TD.indexOf(best))) best = v;
    }
  }
  return best;
}

/** TTD kumulatif per kunjungan (urut tanggal) → Map id → kumulatif. */
export function ttdKumulatif(anc = []) {
  let s = 0;
  const m = new Map();
  for (const a of urutAnc(anc)) {
    s += Number(a.ttd_diberikan_jumlah) || 0;
    m.set(a.id, s);
  }
  return m;
}

/** Penomoran ulang K-ke (urut tanggal). @returns {Map<number, number>} id → ke */
export function nomorKunjungan(anc = []) {
  return new Map(urutAnc(anc).map((a, i) => [a.id, i + 1]));
}

// -----------------------------------------------------------------------------
// NIFAS — jendela KF1–KF4 (Permenkes 21/2021 Ps. 21)
// -----------------------------------------------------------------------------
export const JENDELA_KF = [
  { ke: 1, dari: 0, sampai: 2, label: '6 jam – 2 hari' },
  { ke: 2, dari: 3, sampai: 7, label: '3 – 7 hari' },
  { ke: 3, dari: 8, sampai: 28, label: '8 – 28 hari' },
  { ke: 4, dari: 29, sampai: 42, label: '29 – 42 hari' },
];
const keMs = (w) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(String(w ?? ''));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) : NaN;
};

/**
 * KF ke berapa untuk kunjungan pada `waktuKunjungan` setelah persalinan `waktuPersalinan`
 * (keduanya waktu lokal "YYYY-MM-DD HH:mm[:ss]"; tanpa jam = 00:00).
 * Hari pascasalin = selisih hari KALENDER (hari persalinan = hari ke-0).
 * @returns {{ ke: number|null, hari: number|null, jam: number|null, galat: string|null }}
 */
export function kfKe(waktuPersalinan, waktuKunjungan) {
  const a = keMs(waktuPersalinan);
  const b = keMs(waktuKunjungan);
  if (Number.isNaN(a) || Number.isNaN(b)) return { ke: null, hari: null, jam: null, galat: 'Waktu persalinan belum diketahui' };
  const jam = Math.floor((b - a) / 3_600_000);
  const hari = selisihHari(waktuPersalinan, waktuKunjungan);
  if (b < a) return { ke: null, hari, jam, galat: 'Waktu kunjungan sebelum waktu persalinan' };
  if (jam < 6) return { ke: null, hari, jam, galat: 'KF1 paling cepat 6 jam pascasalin (sebelumnya pemantauan kala IV)' };
  const j = JENDELA_KF.find((w) => hari >= w.dari && hari <= w.sampai);
  if (!j) return { ke: null, hari, jam, galat: 'Di luar masa nifas (lebih dari 42 hari pascasalin)' };
  return { ke: j.ke, hari, jam, galat: null };
}

/**
 * Jadwal KF1–KF4 + status tiap jendela.
 * status: SELESAI (ada kunjungan) · BERJALAN (hari ini di dalam jendela) · AKAN_DATANG · TERLEWAT.
 */
export function jadwalKf(waktuPersalinan, nifas = [], hariIni) {
  const tgl = String(waktuPersalinan ?? '').slice(0, 10);
  if (!RE_TGL.test(tgl)) return [];
  return JENDELA_KF.map((w) => {
    const mulai = tambahHari(tgl, w.dari);
    const akhir = tambahHari(tgl, w.sampai);
    const kunj = nifas.filter((n) => Number(n.ke) === w.ke).sort((x, y) => String(x.waktu).localeCompare(String(y.waktu)));
    const status = kunj.length ? 'SELESAI' : hariIni < mulai ? 'AKAN_DATANG' : hariIni > akhir ? 'TERLEWAT' : 'BERJALAN';
    return { ke: w.ke, label: w.label, mulai, akhir, status, kunjungan: kunj.map((n) => ({ id: n.id, waktu: n.waktu })) };
  });
}

/** KF berikutnya yang belum dilakukan & belum terlewat (untuk pengingat). */
export function kfBerikutnya(waktuPersalinan, nifas = [], hariIni) {
  return jadwalKf(waktuPersalinan, nifas, hariIni).find((j) => j.status === 'AKAN_DATANG' || j.status === 'BERJALAN') ?? null;
}
