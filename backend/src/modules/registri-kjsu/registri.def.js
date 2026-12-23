/**
 * DEFINISI REGISTRI KJSU (N1-13) — fungsi & konstanta MURNI (dipakai rute, builder SATUSEHAT, uji).
 *
 * Kriteria kandidat ICD-10:
 *  - URONEFRO: Lampiran D SE Dirjen Yankes HK.02.02/D/46830/2024 (CKD N18, N19, N99.0, N25; CAKUT Q60–Q64,
 *    N31, N26; GN N00–N07, N08.5, M32.1; BSK N13, N20–N23; nefropati DM N08.3; hipertensi renal I12).
 *  - KANKER C00–C97 & D00–D09 (in situ), STROKE I60–I64, JANTUNG I05–I09 (penyakit jantung rematik),
 *    I10–I15 (hipertensi), I20–I25 (penyakit jantung iskemik) — cakupan playbook "Simplifikasi Registrasi
 *    Jantung" (hipertensi, PJI stabil & serangan jantung, PJR). Rentang kanker/stroke TIDAK dinyatakan di
 *    playbook/SE → ASUMSI klinis baku (dicatat di laporan).
 * Formulir: variabel inti per registri (playbook SATUSEHAT + Lampiran SE), divalidasi zod di rute.
 */
import { z } from 'zod';

export const JENIS_REGISTRI = {
  KANKER: { label: 'Kanker', usecase: 'REG_KANKER', pengampu: 'RS Kanker Dharmais' },
  STROKE: { label: 'Stroke', usecase: 'REG_STROKE', pengampu: 'RS Pusat Otak Nasional (RSPON) Mahar Mardjono' },
  JANTUNG: { label: 'Jantung', usecase: 'REG_JANTUNG', pengampu: 'RS Jantung dan Pembuluh Darah Harapan Kita' },
  URONEFRO: { label: 'Uronefrologi', usecase: 'REG_URONEFRO', pengampu: 'RSUPN Dr. Cipto Mangunkusumo (RSCM)' },
};
export const STATUS_REGISTRI = {
  KANDIDAT: 'Kandidat (otomatis dari diagnosis)',
  DRAF: 'Draf registrar',
  DIAJUKAN: 'Menunggu verifikasi',
  TERVERIFIKASI: 'Terverifikasi',
  BUKAN_KASUS: 'Bukan kasus',
};

const norm = (icd) => String(icd ?? '').toUpperCase().replace(/\./g, '').trim();
const antara = (kode, awal, akhir) => kode >= awal && kode <= akhir;

/** Jenis registri untuk satu kode ICD-10 (bisa lebih dari satu, mis. I12). */
export function jenisDariIcd(icd) {
  const k = norm(icd);
  if (!/^[A-Z]\d{2}/.test(k)) return [];
  const k3 = k.slice(0, 3);
  const out = [];
  if (antara(k3, 'C00', 'C97') || antara(k3, 'D00', 'D09')) out.push('KANKER');
  if (antara(k3, 'I60', 'I64')) out.push('STROKE');
  if (antara(k3, 'I05', 'I09') || antara(k3, 'I10', 'I15') || antara(k3, 'I20', 'I25')) out.push('JANTUNG');
  const uro =
    ['N18', 'N19', 'N25', 'N31', 'N26', 'N13'].includes(k3) || antara(k3, 'Q60', 'Q64') || antara(k3, 'N00', 'N07') || antara(k3, 'N20', 'N23') ||
    k3 === 'I12' || ['N990', 'N085', 'N083', 'M321'].includes(k.slice(0, 4));
  if (uro) out.push('URONEFRO');
  return out;
}
/** Kunci anti-ganda kasus (kanker per tumor primer 3 karakter; lainnya satu kasus per pasien). */
export const kunciKasus = (jenis, icd) => (jenis === 'KANKER' ? norm(icd).slice(0, 3) : '-');

// ---- Nilai pilihan formulir ----------------------------------------------------------------
export const T_KANKER = ['T0', 'T1', 'T1a', 'T1b', 'T1c', 'T1mi', 'T2', 'T2a', 'T2b', 'T2c', 'T3', 'T3a', 'T3b', 'T3c', 'T4', 'T4a', 'T4b', 'T4c', 'T4d', 'Ta', 'Tis', 'TX'];
export const N_KANKER = ['N0', 'N1', 'N1a', 'N1b', 'N1c', 'N1mi', 'N2', 'N2a', 'N2b', 'N2c', 'N3', 'N3a', 'N3b', 'N3c', 'NX'];
export const M_KANKER = ['M0', 'M1', 'M1a', 'M1b', 'M1c', 'M1d', 'MX'];
/** Stadium klinis → SNOMED (Registrasi Kanker v1.0; CS000001/CS000002 clinical-term). */
export const STADIUM_KANKER = {
  '0': ['718465002', 'Clinical stage 0'],
  I: ['13104003', 'Clinical stage I'], IA: ['46333007', 'Clinical stage I A'], IB: ['786005', 'Clinical stage I B'], IC: ['15542003', 'Clinical stage I C'],
  II: ['60333009', 'Clinical stage II'], IIA: ['52774001', 'Clinical stage II A'], IIB: ['17816005', 'Clinical stage II B'], IIC: ['39617003', 'Clinical stage II C'],
  III: ['50283003', 'Clinical stage III'], IIIA: ['73082003', 'Clinical stage III A'], IIIB: ['64062008', 'Clinical stage III B'], IIIC: ['48105005', 'Clinical stage III C'],
  IV: ['2640006', 'Clinical stage IV'], IVA: ['71725004', 'Clinical stage IV A'], IVB: ['1523005', 'Clinical stage IV B'], IVC: ['33177002', 'Clinical stage IV C'],
  TIDAK_DAPAT: ['399517007', 'Tumor stage cannot be determined'],
  TIDAK_BERLAKU: ['CS000001', 'Stadium tumor tidak diaplikasikan'],
  TIDAK_DIKETAHUI: ['CS000002', 'Stadium tumor tidak diketahui'],
};
export const DASAR_DIAGNOSIS_KANKER = {
  KLINIS: 'Klinis saja', PENUNJANG: 'Pemeriksaan klinis + penunjang (radiologi/endoskopi)', OPERASI: 'Operasi eksplorasi/otopsi tanpa histologi',
  PENANDA_TUMOR: 'Penanda tumor spesifik', SITOLOGI: 'Sitologi', HISTO_METASTASIS: 'Histologi metastasis', HISTO_PRIMER: 'Histologi tumor primer',
};
export const TERAPI_KANKER = { BEDAH: 'Pembedahan', KEMOTERAPI: 'Kemoterapi', RADIOTERAPI: 'Radioterapi', HORMONAL: 'Terapi hormonal', IMUNOTERAPI: 'Imunoterapi', TARGET: 'Terapi target', PALIATIF: 'Paliatif/suportif', LAINNYA: 'Lainnya' };
export const JENIS_STROKE = { ISKEMIK: 'Stroke iskemik', PIS: 'Perdarahan intraserebral', PSA: 'Perdarahan subaraknoid', TIA: 'TIA', TIDAK_DITENTUKAN: 'Belum dapat ditentukan' };
export const KATEGORI_JANTUNG = { STEMI: 'SKA — STEMI', NSTEMI: 'SKA — NSTEMI', UAP: 'SKA — Angina pektoris tidak stabil', PJK_STABIL: 'Penyakit jantung koroner stabil', HIPERTENSI: 'Hipertensi', PJR: 'Penyakit jantung rematik' };
export const KATEGORI_URO = { CKD: 'Penyakit ginjal kronik', CAKUT: 'CAKUT', GN: 'Glomerulonefritis', BSK: 'Batu saluran kemih', NEFROPATI_DM: 'Nefropati diabetik', HIPERTENSI_RENAL: 'Hipertensi renal' };
export const LOKASI_BATU = {
  GINJAL_KIRI: ['18639004', 'Left kidney structure', 'Ginjal kiri'], GINJAL_KANAN: ['9846003', 'Right kidney structure', 'Ginjal kanan'],
  URETER_KANAN: ['25308007', 'Structure of right ureter', 'Ureter kanan'], URETER_KIRI: ['26559004', 'Structure of left ureter', 'Ureter kiri'],
  KANDUNG_KEMIH: ['89837001', 'Urinary bladder structure', 'Kandung kemih'], URETRA: ['13648007', 'Urethral structure', 'Uretra'],
};
const YA_TIDAK_TAHU = ['YA', 'TIDAK', 'MANTAN', 'TIDAK_DIKETAHUI'];

const optTeks = (max) => z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().max(max).optional());
const optEnum = (vals) => z.preprocess((v) => (v === '' || v === null ? undefined : v), z.enum(vals).optional());
const optInt = (min, max) => z.preprocess((v) => (v === '' || v === null || v === undefined ? undefined : Number(v)), z.number().int('Bilangan bulat').min(min, `Minimal ${min}`).max(max, `Maksimal ${max}`).optional());
const optNum = (min, max) => z.preprocess((v) => (v === '' || v === null || v === undefined ? undefined : Number(v)), z.number().min(min, `Minimal ${min}`).max(max, `Maksimal ${max}`).optional());
const optBool = () => z.preprocess((v) => (v === '' || v === null ? undefined : v === 'true' ? true : v === 'false' ? false : v), z.boolean().optional());
const optWaktu = () => z.preprocess((v) => (v === '' || v === null ? undefined : String(v).replace('T', ' ').slice(0, 19)), z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/, 'Format waktu tidak valid').optional());
const optTanggal = () => z.preprocess((v) => (v === '' || v === null ? undefined : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal tidak valid').optional());
const umum = { status_vital: optEnum(['HIDUP', 'MENINGGAL']), tanggal_meninggal: optTanggal(), catatan: optTeks(1000) };

export const SKEMA_DATA = {
  KANKER: z.object({
    ...umum,
    topografi: z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().toUpperCase().regex(/^C\d{2}(\.\d)?$/, 'Topografi ICD-O-3 format C00.0').optional()),
    morfologi: z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().regex(/^\d{4}\/[0-369]$/, 'Morfologi ICD-O-3 format 8500/3').optional()),
    grade: optEnum(['G1', 'G2', 'G3', 'G4', 'GX']),
    lateralitas: optEnum(['KANAN', 'KIRI', 'BILATERAL', 'TIDAK_BERLAKU', 'TIDAK_DIKETAHUI']),
    dasar_diagnosis: optEnum(Object.keys(DASAR_DIAGNOSIS_KANKER)),
    tnm_berlaku: optBool(),
    t: optEnum(T_KANKER),
    n: optEnum(N_KANKER),
    m: optEnum(M_KANKER),
    stadium: optEnum(Object.keys(STADIUM_KANKER)),
    edisi_staging: optTeks(60),
    metastasis_lokasi: optTeks(255),
    terapi: z.array(z.object({ jenis: z.enum(Object.keys(TERAPI_KANKER)), tanggal_mulai: optTanggal(), tanggal_selesai: optTanggal(), keterangan: optTeks(255) })).max(20).optional(),
  }),
  STROKE: z.object({
    ...umum,
    waktu_onset: optWaktu(),
    wake_up: optBool(),
    waktu_tiba: optWaktu(),
    jenis_stroke: optEnum(Object.keys(JENIS_STROKE)),
    nihss_masuk: optInt(0, 42),
    nihss_pulang: optInt(0, 42),
    mrs_pra: optInt(0, 5),
    mrs_pulang: optInt(0, 6),
    disfagia: optEnum(['NORMAL', 'GANGGUAN', 'TIDAK_DILAKUKAN']),
    merokok: optEnum(YA_TIDAK_TAHU),
    waktu_ct: optWaktu(),
    trombolisis: optBool(),
    agen_trombolitik: optEnum(['ALTEPLASE', 'TENEKTEPLASE']),
    waktu_trombolisis: optWaktu(),
    trombektomi: optBool(),
    waktu_trombektomi: optWaktu(),
  }),
  JANTUNG: z.object({
    ...umum,
    kategori: optEnum(Object.keys(KATEGORI_JANTUNG)),
    waktu_onset: optWaktu(),
    waktu_tiba: optWaktu(),
    ekg_st_elevasi: optBool(),
    killip: optEnum(['I', 'II', 'III', 'IV', 'NA']),
    grace: optInt(0, 400),
    reperfusi: optEnum(['PCI_PRIMER', 'FIBRINOLISIS', 'TIDAK']),
    waktu_wire: optWaktu(),
    waktu_fibrinolisis: optWaktu(),
    derajat_hipertensi: optEnum(['1', '2', '3', 'SISTOLIK']),
    merokok: optEnum(YA_TIDAK_TAHU),
    pjr_pencegahan: optEnum(['TIDAK', 'TIDAK_TERATUR', 'TERATUR']),
    pjr_obat: optEnum(['BPG', 'PENISILIN_ORAL', 'ERITROMISIN']),
  }),
  URONEFRO: z.object({
    ...umum,
    kategori: optEnum(Object.keys(KATEGORI_URO)),
    stadium_ckd: optEnum(['G1', 'G2', 'G3a', 'G3b', 'G4', 'G5']),
    egfr: optNum(0, 200),
    hipertensi: optBool(),
    ht_obat: optBool(),
    ht_terkontrol: optBool(),
    dm: optBool(),
    dm_obat: optBool(),
    dm_terkontrol: optBool(),
    batu: optBool(),
    batu_lokasi: optEnum(Object.keys(LOKASI_BATU)),
    hidronefrosis: optEnum(['TIDAK', 'G1', 'G2', 'G3', 'G4']),
    dialisis: optEnum(['TIDAK', 'HD', 'CAPD', 'TRANSPLANTASI']),
    tanggal_mulai_dialisis: optTanggal(),
    akses_vaskular: optEnum(['AVF', 'AVG', 'CDL', 'TIDAK_BERLAKU']),
  }),
};

const menit = (a, b) => {
  const x = Date.parse(String(a ?? '').replace(' ', 'T'));
  const y = Date.parse(String(b ?? '').replace(' ', 'T'));
  return Number.isFinite(x) && Number.isFinite(y) ? Math.round((y - x) / 60_000) : null;
};
/** Indikator waktu (menit) — dihitung, tidak disimpan. */
export function indikatorWaktu(jenis, d = {}) {
  if (jenis === 'STROKE') return { onset_ke_pintu: menit(d.waktu_onset, d.waktu_tiba), pintu_ke_ct: menit(d.waktu_tiba, d.waktu_ct), pintu_ke_jarum: d.trombolisis ? menit(d.waktu_tiba, d.waktu_trombolisis) : null, pintu_ke_trombektomi: d.trombektomi ? menit(d.waktu_tiba, d.waktu_trombektomi) : null };
  if (jenis === 'JANTUNG') return { onset_ke_pintu: menit(d.waktu_onset, d.waktu_tiba), pintu_ke_balon: d.reperfusi === 'PCI_PRIMER' ? menit(d.waktu_tiba, d.waktu_wire) : null, pintu_ke_jarum: d.reperfusi === 'FIBRINOLISIS' ? menit(d.waktu_tiba, d.waktu_fibrinolisis) : null };
  return {};
}

/**
 * Kelengkapan untuk DIAJUKAN (registrar) — { field: pesan }. Kosong = lengkap & konsisten.
 * @param {string} jenis @param {object} d data tervalidasi @param {{tanggal_diagnosis?:string}} kasus
 */
export function cekKelengkapan(jenis, d = {}, kasus = {}) {
  const e = {};
  const wajib = (k, label) => {
    if (d[k] === undefined || d[k] === null || d[k] === '') e[k] = `${label} wajib diisi`;
  };
  const urut = (a, b, label) => {
    const m = menit(d[a], d[b]);
    if (m !== null && m < 0) e[b] = label;
  };
  if (d.status_vital === 'MENINGGAL') {
    wajib('tanggal_meninggal', 'Tanggal meninggal');
    if (d.tanggal_meninggal && kasus.tanggal_diagnosis && d.tanggal_meninggal < String(kasus.tanggal_diagnosis).slice(0, 10)) e.tanggal_meninggal = 'Tanggal meninggal sebelum tanggal diagnosis';
  }
  if (jenis === 'KANKER') {
    wajib('topografi', 'Topografi (ICD-O-3)');
    wajib('morfologi', 'Morfologi (ICD-O-3)');
    wajib('dasar_diagnosis', 'Dasar diagnosis');
    wajib('lateralitas', 'Lateralitas');
    if (d.tnm_berlaku !== false) {
      wajib('t', 'T');
      wajib('n', 'N');
      wajib('m', 'M');
    }
    wajib('stadium', 'Stadium');
    if (String(d.m ?? '').startsWith('M1') && d.stadium && !String(d.stadium).startsWith('IV') && !['TIDAK_DAPAT', 'TIDAK_DIKETAHUI', 'TIDAK_BERLAKU'].includes(d.stadium)) e.stadium = 'Metastasis jauh (M1) berarti stadium IV';
    for (const [i, t] of (d.terapi ?? []).entries()) if (t.tanggal_mulai && t.tanggal_selesai && t.tanggal_selesai < t.tanggal_mulai) e[`terapi.${i}.tanggal_selesai`] = 'Tanggal selesai sebelum tanggal mulai';
  }
  if (jenis === 'STROKE') {
    wajib('waktu_tiba', 'Waktu tiba di IGD');
    wajib('jenis_stroke', 'Jenis stroke');
    wajib('nihss_masuk', 'NIHSS saat masuk');
    wajib('mrs_pra', 'mRS pra-stroke');
    wajib('disfagia', 'Skrining disfagia');
    urut('waktu_onset', 'waktu_tiba', 'Waktu tiba sebelum onset');
    if (d.trombolisis) {
      wajib('agen_trombolitik', 'Agen trombolitik');
      wajib('waktu_trombolisis', 'Waktu trombolisis');
      urut('waktu_tiba', 'waktu_trombolisis', 'Trombolisis sebelum waktu tiba');
      if (d.jenis_stroke && ['PIS', 'PSA'].includes(d.jenis_stroke)) e.trombolisis = 'Trombolisis tidak diberikan pada stroke perdarahan';
    }
    if (d.trombektomi) {
      wajib('waktu_trombektomi', 'Waktu trombektomi');
      urut('waktu_tiba', 'waktu_trombektomi', 'Trombektomi sebelum waktu tiba');
    }
    urut('waktu_tiba', 'waktu_ct', 'CT sebelum waktu tiba');
  }
  if (jenis === 'JANTUNG') {
    wajib('kategori', 'Kategori');
    if (['STEMI', 'NSTEMI', 'UAP'].includes(d.kategori)) {
      wajib('waktu_tiba', 'Waktu tiba');
      wajib('killip', 'Klasifikasi Killip');
      urut('waktu_onset', 'waktu_tiba', 'Waktu tiba sebelum onset');
    }
    if (d.kategori === 'STEMI') wajib('reperfusi', 'Strategi reperfusi');
    if (d.reperfusi === 'PCI_PRIMER') {
      wajib('waktu_wire', 'Waktu wire menembus lesi');
      urut('waktu_tiba', 'waktu_wire', 'Waktu wire sebelum waktu tiba');
    }
    if (d.reperfusi === 'FIBRINOLISIS') {
      wajib('waktu_fibrinolisis', 'Waktu mulai fibrinolisis');
      urut('waktu_tiba', 'waktu_fibrinolisis', 'Fibrinolisis sebelum waktu tiba');
    }
    if (d.kategori === 'HIPERTENSI') wajib('derajat_hipertensi', 'Derajat hipertensi');
    if (d.kategori === 'PJR') wajib('pjr_pencegahan', 'Pencegahan sekunder PJR');
    if (d.pjr_pencegahan && d.pjr_pencegahan !== 'TIDAK') wajib('pjr_obat', 'Obat pencegahan sekunder');
  }
  if (jenis === 'URONEFRO') {
    wajib('kategori', 'Kategori');
    if (d.kategori === 'CKD') wajib('stadium_ckd', 'Stadium CKD');
    if (d.batu || d.kategori === 'BSK') wajib('batu_lokasi', 'Lokasi batu');
    if (['HD', 'CAPD', 'TRANSPLANTASI'].includes(d.dialisis)) wajib('tanggal_mulai_dialisis', 'Tanggal mulai terapi pengganti ginjal');
  }
  return e;
}

/** Hari kerja (Senin–Jumat) antara dua tanggal, tidak termasuk tanggal awal. Libur nasional tidak diperhitungkan. */
export function hariKerja(dari, sampai) {
  const a = new Date(`${String(dari).slice(0, 10)}T00:00:00Z`);
  const b = new Date(`${String(sampai).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || b <= a) return 0;
  let n = 0;
  for (let d = new Date(a.getTime() + 86_400_000); d <= b; d = new Date(d.getTime() + 86_400_000)) if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) n += 1;
  return n;
}
/** Batas kirim SE 46830 butir 7: 14 hari kerja setelah kunjungan. */
export const BATAS_HARI_KERJA = 14;
