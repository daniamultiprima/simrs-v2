/**
 * FASE SMPK — Sertifikat Medis Penyebab Kematian (N2-10). Fungsi MURNI.
 *
 * Sumber: Playbook SATUSEHAT SMPK v1.5 (9 Sep 2026, PDF "Unduh" di
 * https://satusehat.kemkes.go.id/platform/docs/id/interoperability/smpk/), Tabel 3–10 & Lampiran 3–5.
 * Satu bundle transaksi: Observation per variabel yang relevan dengan kasus ("Variabel atau section yang
 * tidak relevan dengan kasus tidak perlu dikirimkan") + Composition (LOINC 64297-5 Death certificate)
 * yang mereferensikan seluruh Observation per section (Tabel 10).
 *
 *   §3.1 Data informasi kematian  usia 39016-1 · waktu 81956-5 · DoA SNOMED 63238001 (valueBoolean,
 *                                 performer = pemeriksa jenazah) · cara mati 69449-7 (Lampiran 3) ·
 *                                 tempat meninggal = Composition.contained Location (location-type
 *                                 LT000002 Tempat Meninggal Faskes / LT000005 Alamat Mati + address)
 *   §3.2 Penyebab eksternal       TK000253 / TK000254 / TK000255 (Lampiran 4)
 *   §3.3 Kematian janin/bayi      45371-2*, 237364002, TK000256, 57715-5, 8339-4, 18185-9*, 30525-0*,
 *                                 TK000257* (Lampiran 5; M6 → valueString)   (* focus = Patient ibu)
 *   §3.4 Kematian perempuan       TK000263, TK000264, TK000266
 *   §3.5 Penyebab kematian        LOINC 79378-6 per baris a–d (valueString, component line-number &
 *                                 interval 69440-6 / TK000259 / TK000260 / TK000261; interval tidak pasti
 *                                 → valueString, tidak diketahui → dataAbsentReason asked-unknown);
 *                                 bagian II → 69441-4 (+ interval 69440-6)
 *   §3.6 Data medis lainnya       TK000267, TK000268, TK000269, TK000635 (komponen 129465004 / TK000636 /
 *                                 5785009 / TK000637 / 74964007), TK000270
 *
 * ASUMSI (dicatat di laporan; perlu konfirmasi validator dengan kredensial asli):
 *  - Kategori Observation penyebab kematian ditulis PERSIS seperti Tabel 8 (system condition-category,
 *    code "exam") walau "exam" berasal dari observation-category.
 *  - Alasan operasi TK000269: playbook menulis "valuedateTime" (salah ketik) → dikirim valueString.
 *  - Kode ICD-10 per baris disimpan lokal (statistik & cetak); playbook TIDAK menyediakan slot ICD dari
 *    fasyankes — pengodean resmi dilakukan Tim Sentral Koder (PATCH component "verify-code"), yang
 *    diambil kembali lewat sinkron (GET Observation).
 *  - Ekstensi Patient Religion (Agama) tidak dikirim: URL ekstensinya tidak dipublikasikan.
 */
import { CS, administrativeCode, fhirDateTime } from '../fhir.util.js';
import { prasyaratDasar, ref, refEncounter, refNakes, refPasien } from './fhir-dasar.js';
import { KAT_SURVEY, KAT_VITAL, YA_TIDAK, aktif, cc, hasilKosong, nonaktif, obs, pengumpul, qty } from './usecase-dasar.js';

const KT = CS.kemkes; // http://terminology.kemkes.go.id
const LOC_TYPE = 'http://terminology.kemkes.go.id/CodeSystem/location-type';
const DAR = 'http://terminology.hl7.org/CodeSystem/data-absent-reason';
const KAT_PENYEBAB = [{ coding: [{ system: CS.conditionCategory, code: 'exam', display: 'Exam' }] }];

/** Lampiran 3 — cara mati. */
export const CARA_KEMATIAN = {
  SAKIT: { label: 'Sakit', coding: { system: CS.snomed, code: '39104002', display: 'Illness' } },
  KECELAKAAN: { label: 'Kecelakaan', coding: { system: CS.loinc, code: 'LA18034-1', display: 'Accident' } },
  BUNUH_DIRI: { label: 'Bunuh diri', coding: { system: CS.loinc, code: 'LA18036-6', display: 'Suicide' } },
  KEKERASAN: { label: 'Kekerasan', coding: { system: CS.snomed, code: '417928002', display: 'Abuse' } },
  HUKUMAN: { label: 'Keputusan hukum', coding: { system: CS.snomed, code: '219290002', display: 'Legal Execution' } },
  KONFLIK: { label: 'Perang/konflik', coding: { system: CS.snomed, code: '15863006', display: 'Conflict' } },
  TIDAK_DAPAT_DITENTUKAN: { label: 'Tidak dapat ditentukan', coding: { system: CS.loinc, code: 'LA11137-9', display: 'Unable to Determine' } },
  INVESTIGASI: { label: 'Masih investigasi berjalan', coding: { system: KT, code: 'TK000252', display: 'Investigasi Berjalan' } },
  TIDAK_DIKETAHUI: { label: 'Tidak diketahui', coding: { system: CS.snomed, code: '87309006', display: 'Death of Unknown Cause' } },
  LAINNYA: { label: 'Lainnya', coding: { system: CS.snomed, code: '74964007', display: 'Other' } },
};
/** Cara mati yang mewajibkan isian penyebab eksternal (selain sakit & tidak diketahui/ditentukan). */
export const CARA_EKSTERNAL = ['KECELAKAAN', 'BUNUH_DIRI', 'KEKERASAN', 'HUKUMAN', 'KONFLIK'];

/** Lampiran 4 — tempat kejadian penyebab eksternal. */
export const TEMPAT_KEJADIAN = {
  RUMAH: ['Rumah', '264362003', 'Home'],
  OLAHRAGA: ['Area olahraga', '257703003', 'Sports center'],
  INDUSTRI: ['Area industri', '272505000', 'Industrial site'],
  KONSTRUKSI: ['Area konstruksi', '75414001', 'Construction site'],
  ASRAMA: ['Asrama', '257573002', 'Boarding house'],
  PANTI: ['Panti', '74056004', 'Orphanage'],
  SEKOLAH: ['Sekolah', '257698009', 'School'],
  INSTITUSI: ['Institusi', '385437003', 'Institution'],
  PUBLIK: ['Tempat pelayanan publik', '276052003', 'Public facilities'],
  PERTANIAN: ['Area pertanian', '272504001', 'Agricultural site'],
  JALAN_RAYA: ['Jalan raya', '272510001', 'Highway'],
  JALAN_TOL: ['Jalan tol', '272509006', 'Freeway'],
  DAGANG: ['Area perdagangan/jasa', '284438004', 'Trade and service environment'],
  LAINNYA: ['Tempat lainnya', '74964007', 'Other'],
};

/** Lampiran 5 — kondisi ibu mempengaruhi janin/neonatal (M6 = teks bebas). */
const ICD10_PM = 'http://terminology.kemkes.go.id/CodeSystem/icd-10-pm';
export const KONDISI_IBU = {
  M1: ['M1 — Komplikasi plasenta, tali pusat, selaput ketuban', 'Complications of placenta, cord and membranes'],
  M2: ['M2 — Komplikasi kehamilan ibu', 'Maternal complications of pregnancy'],
  M3: ['M3 — Komplikasi inpartu/persalinan', 'Other complications of labour and delivery'],
  M4: ['M4 — Kondisi medis/operasi ibu', 'Maternal medical and surgical conditions'],
  M5: ['M5 — Tidak ada komplikasi kondisi ibu', 'No maternal condition identified'],
  M6: ['M6 — Kondisi/penyakit lainnya', null],
};

/** Tabel 7 — kondisi saat meninggal (jika pernah hamil). */
export const KONDISI_HAMIL = {
  HAMIL: ['Sedang hamil', { system: CS.snomed, code: '77386006', display: 'Pregnancy' }],
  NIFAS: ['Dalam 42 hari sebelum kematian (nifas)', { system: CS.snomed, code: '255410009', display: 'Maternal postpartum' }],
  LEBIH_42_HARI: ['43 hari – 1 tahun sebelum kematian', { system: KT, code: 'TK000265', display: '43 hari - 1 tahun sebelum kematian' }],
  TIDAK_TAHU: ['Tidak diketahui', { system: CS.snomed, code: '261665006', display: 'Unknown' }],
};

export const SATUAN_INTERVAL = { a: 'year', mo: 'month', wk: 'week', d: 'day', h: 'hour', min: 'minute' };
export const SATUAN_INTERVAL_LABEL = { a: 'tahun', mo: 'bulan', wk: 'minggu', d: 'hari', h: 'jam', min: 'menit' };
const INTERVAL_KODE = {
  a: { system: CS.loinc, code: '69440-6', display: 'Disease onset to death interval' },
  b: { system: KT, code: 'TK000259', display: 'Interval waktu terjadinya b sampai terjadinya a' },
  c: { system: KT, code: 'TK000260', display: 'Interval waktu terjadinya c sampai terjadinya b' },
  d: { system: KT, code: 'TK000261', display: 'Interval waktu terjadinya d sampai terjadinya c' },
  II: { system: CS.loinc, code: '69440-6', display: 'Disease onset to death interval' },
};
const NO_BARIS = { a: 1, b: 2, c: 3, d: 4 };

/** Komponen interval sesuai keterangan Tabel 8 (valueQuantity / valueString / dataAbsentReason). */
export function komponenInterval(p) {
  const code = { coding: [INTERVAL_KODE[p.baris]] };
  if (p.interval_nilai != null && p.interval_satuan && SATUAN_INTERVAL[p.interval_satuan]) {
    return { code, valueQuantity: qty(p.interval_nilai, SATUAN_INTERVAL[p.interval_satuan], p.interval_satuan) };
  }
  if (p.interval_teks) return { code, valueString: String(p.interval_teks).slice(0, 100) };
  return { code, dataAbsentReason: { coding: [{ system: DAR, code: 'asked-unknown', display: 'Asked But Unknown' }] } };
}

/** Location tempat meninggal (Composition.contained). */
export function lokasiMeninggal(s, rs) {
  const diFaskes = ['RS', 'IGD'].includes(s.tempat_meninggal) || (s.tempat_meninggal === 'DOA' && !s.tempat_alamat);
  if (diFaskes) {
    return {
      resourceType: 'Location',
      id: 'tempat-meninggal',
      status: 'active',
      name: rs?.nama || 'Fasilitas pelayanan kesehatan pelapor',
      type: [cc(LOC_TYPE, 'LT000002', 'Tempat Meninggal Faskes')],
    };
  }
  const adm = administrativeCode(s.tempat_kelurahan_kode);
  return {
    resourceType: 'Location',
    id: 'tempat-meninggal',
    status: 'active',
    name: s.tempat_meninggal === 'RUMAH' ? 'Rumah' : 'Alamat meninggal',
    type: [cc(LOC_TYPE, 'LT000005', 'Alamat Mati')],
    address: { use: 'home', line: [s.tempat_alamat || '-'], country: 'ID', ...(adm ? { extension: [adm] } : {}) },
  };
}

/**
 * @param {object} data hasil loadKunjunganData (data.useCase.smpk dari satusehat.usecase.data.js)
 * @param {{orgId:string, sent:Set, sentIds:Map, encounterId:string}} ctx
 */
export function buildSmpk(data, ctx) {
  const s = data.useCase?.smpk;
  if (!s) return hasilKosong();
  if (!aktif(data, 'SMPK')) return nonaktif('SMPK');
  const missing = [];
  const warnings = [];
  prasyaratDasar(data, ctx, missing);
  const enc = refEncounter(ctx, missing);
  if (!s.dokter?.ihs) missing.push(`Dokter yang menerangkan (${s.dokter?.nama ?? '-'}) belum memiliki IHS (Master → Tenaga Kesehatan)`);
  if (s.doa && !s.pemeriksa?.ihs) missing.push('Petugas pemeriksa jenazah (DoA) belum memiliki IHS');
  if (missing.length) return { bundle: null, meta: [], warnings, missing };

  const c = pengumpul(ctx, data);
  const subject = refPasien(data);
  const dokter = refNakes(s.dokter);
  const waktu = fhirDateTime(s.waktu_meninggal);
  const issued = fhirDateTime(s.created_at);
  const ibuRef = s.ibu?.ihs ? [ref('Patient', s.ibu.ihs, s.ibu.nama)] : undefined;
  const dasar = { subject, encounter: enc, performer: [dokter], effective: waktu, issued };
  const tambah = (entitas, resource, id = s.id) => c.add(entitas, id, resource);
  const sec = { info: [], eksternal: [], janin: [], perempuan: [], penyebab: [], lain: [] };

  // §3.1 Data informasi kematian
  if (s.usia_tahun != null) sec.info.push(tambah('smpk_usia', obs({ ...dasar, category: KAT_SURVEY, code: cc(CS.loinc, '39016-1', 'Age at Death'), value: { valueQuantity: qty(s.usia_tahun, 'years', 'a') } })));
  sec.info.push(tambah('smpk_waktu', obs({ ...dasar, category: KAT_SURVEY, code: cc(CS.loinc, '81956-5', 'Date and time of death [TimeStamp]'), value: { valueDateTime: waktu } })));
  sec.info.push(
    tambah('smpk_doa', obs({ ...dasar, category: KAT_SURVEY, code: cc(CS.snomed, '63238001', 'Dead on arrival at hospital'), performer: [s.doa ? refNakes(s.pemeriksa) : dokter], value: { valueBoolean: Boolean(s.doa) } })),
  );
  const cara = CARA_KEMATIAN[s.cara_kematian];
  sec.info.push(
    tambah(
      'smpk_cara',
      obs({ ...dasar, category: KAT_SURVEY, code: cc(CS.loinc, '69449-7', 'Manner of death'), note: s.cara_kematian === 'LAINNYA' ? s.cara_kematian_lain : undefined, value: { valueCodeableConcept: { coding: [cara.coding], text: cara.label } } }),
    ),
  );

  // §3.2 Penyebab eksternal
  const e = s.eksternal;
  if (e && (e.tanggal || e.deskripsi || e.tempat)) {
    if (e.tanggal) sec.eksternal.push(tambah('smpk_eks_tgl', obs({ ...dasar, category: KAT_SURVEY, code: cc(KT, 'TK000253', 'Tanggal kejadian penyebab eksternal'), value: { valueDateTime: fhirDateTime(e.tanggal) } })));
    if (e.deskripsi) sec.eksternal.push(tambah('smpk_eks_desk', obs({ ...dasar, category: KAT_SURVEY, code: cc(KT, 'TK000254', 'Deskripsi penyebab eksternal/jenis racun'), value: { valueString: String(e.deskripsi).slice(0, 1000) } })));
    const t = TEMPAT_KEJADIAN[e.tempat];
    if (t) {
      sec.eksternal.push(
        tambah(
          'smpk_eks_tempat',
          obs({ ...dasar, category: KAT_SURVEY, code: cc(KT, 'TK000255', 'Tempat kejadian penyebab eksternal'), note: e.tempat === 'LAINNYA' ? e.tempat_lain : undefined, value: { valueCodeableConcept: cc(CS.snomed, t[1], t[2], t[0]) } }),
        ),
      );
    }
  }

  // §3.3 Kematian janin/bayi (subject = bayi; focus = ibu untuk 4 variabel)
  const j = s.janin;
  if (j) {
    if (!ibuRef) warnings.push('Kematian bayi: ibu belum memiliki IHS / tidak tertaut — Observation.focus (Pasien ibu) tidak dapat diisi');
    const yt = (k) => YA_TIDAK[k] && { valueCodeableConcept: { coding: [YA_TIDAK[k]] } };
    if (yt(j.kembar)) sec.janin.push(tambah('smpk_janin_kembar', obs({ ...dasar, category: KAT_SURVEY, focus: ibuRef, code: cc(CS.loinc, '45371-2', 'Multiple pregnancy'), value: yt(j.kembar) })));
    if (yt(j.lahir_mati)) sec.janin.push(tambah('smpk_janin_lahir_mati', obs({ ...dasar, category: KAT_SURVEY, code: cc(CS.snomed, '237364002', 'Stillbirth'), value: yt(j.lahir_mati) })));
    if (j.lama_hidup_jam != null) sec.janin.push(tambah('smpk_janin_lama_hidup', obs({ ...dasar, category: KAT_SURVEY, code: cc(KT, 'TK000256', 'Lama bertahan hidup jika <24 jam'), value: { valueQuantity: qty(j.lama_hidup_jam, 'hour', 'h') } })));
    if (j.waktu_lahir) sec.janin.push(tambah('smpk_janin_jam_lahir', obs({ ...dasar, category: KAT_SURVEY, code: cc(CS.loinc, '57715-5', 'Birth time'), value: { valueTime: String(j.waktu_lahir).slice(0, 8).padEnd(8, ':00').slice(0, 8) } })));
    if (j.berat_lahir != null) sec.janin.push(tambah('smpk_janin_bb', obs({ ...dasar, category: KAT_VITAL, code: cc(CS.loinc, '8339-4', 'Birth weight Measured'), value: { valueQuantity: qty(j.berat_lahir, 'gram', 'g') } })));
    if (j.usia_kehamilan != null) sec.janin.push(tambah('smpk_janin_gestasi', obs({ ...dasar, category: KAT_SURVEY, focus: ibuRef, code: cc(CS.loinc, '18185-9', 'Gestational age'), value: { valueQuantity: qty(j.usia_kehamilan, 'week', 'wk') } })));
    if (j.usia_ibu != null) sec.janin.push(tambah('smpk_janin_usia_ibu', obs({ ...dasar, category: KAT_SURVEY, focus: ibuRef, code: cc(CS.loinc, '30525-0', 'Age'), value: { valueQuantity: qty(j.usia_ibu, 'year', 'a') } })));
    const ki = KONDISI_IBU[j.kondisi_ibu];
    if (ki) {
      const value = j.kondisi_ibu === 'M6' ? { valueString: String(j.kondisi_ibu_lain ?? '').slice(0, 500) } : { valueCodeableConcept: cc(ICD10_PM, j.kondisi_ibu, ki[1], ki[0]) };
      sec.janin.push(tambah('smpk_janin_kondisi_ibu', obs({ ...dasar, category: KAT_SURVEY, focus: ibuRef, code: cc(KT, 'TK000257', 'Kondisi ibu mempengaruhi janin/neonatal'), value })));
    }
  }

  // §3.4 Kematian perempuan
  const p = s.perempuan;
  if (p && YA_TIDAK[p.hamil_1th]) {
    sec.perempuan.push(tambah('smpk_hamil_1th', obs({ ...dasar, category: KAT_SURVEY, code: cc(KT, 'TK000263', 'Riwayat hamil 1 tahun terakhir'), value: { valueCodeableConcept: { coding: [YA_TIDAK[p.hamil_1th]] } } })));
    if (p.hamil_1th === 'YA') {
      const kh = KONDISI_HAMIL[p.kondisi];
      if (kh) sec.perempuan.push(tambah('smpk_kondisi_hamil', obs({ ...dasar, category: KAT_SURVEY, code: cc(KT, 'TK000264', 'Kondisi saat meninggal (jika pernah hamil)'), value: { valueCodeableConcept: { coding: [kh[1]], text: kh[0] } } })));
      if (YA_TIDAK[p.berkontribusi]) sec.perempuan.push(tambah('smpk_hamil_kontribusi', obs({ ...dasar, category: KAT_SURVEY, code: cc(KT, 'TK000266', 'Kehamilan berkontribusi pada kematian'), value: { valueCodeableConcept: { coding: [YA_TIDAK[p.berkontribusi]] } } })));
    }
  }

  // §3.5 Data medis penyebab kematian (Bagian I a–d & II)
  for (const r of s.penyebab ?? []) {
    const isII = r.baris === 'II';
    const component = [...(isII ? [] : [{ code: cc(KT, 'line-number', 'Line Number'), valueInteger: NO_BARIS[r.baris] }]), komponenInterval(r)];
    const code = isII ? cc(CS.loinc, '69441-4', 'Other significant causes or conditions of death') : cc(CS.loinc, '79378-6', 'Cause of death');
    sec.penyebab.push(tambah('smpk_penyebab', obs({ ...dasar, category: KAT_PENYEBAB, code, component, value: { valueString: String(r.teks).slice(0, 500) } }), r.id));
  }

  // §3.6 Data medis lainnya
  const l = s.lain ?? {};
  if (YA_TIDAK[l.operasi]) {
    sec.lain.push(tambah('smpk_operasi', obs({ ...dasar, category: KAT_SURVEY, code: cc(KT, 'TK000267', 'Operasi 4 minggu sebelum kematian'), value: { valueCodeableConcept: { coding: [YA_TIDAK[l.operasi]] } } })));
    if (l.operasi === 'YA' && l.tanggal_operasi) sec.lain.push(tambah('smpk_operasi_tgl', obs({ ...dasar, category: KAT_SURVEY, code: cc(KT, 'TK000268', 'Tanggal operasi (sebelum kematian)'), value: { valueDateTime: fhirDateTime(l.tanggal_operasi) } })));
    if (l.operasi === 'YA' && l.alasan_operasi) sec.lain.push(tambah('smpk_operasi_alasan', obs({ ...dasar, category: KAT_SURVEY, code: cc(KT, 'TK000269', 'Alasan operasi (sebelum kematian)'), value: { valueString: String(l.alasan_operasi).slice(0, 500) } })));
  }
  const d = l.dasar ?? {};
  const komponenDasar = [
    { code: cc(CS.snomed, '129465004', 'Medical record'), valueBoolean: Boolean(d.rekam_medis) },
    { code: cc(KT, 'TK000636', 'Pemeriksaan luar'), valueBoolean: Boolean(d.pemeriksaan_luar) },
    { code: cc(CS.snomed, '5785009', 'Forensic autopsy'), valueBoolean: Boolean(d.autopsi_forensik) },
    { code: cc(KT, 'TK000637', 'Autopsi Klinis'), valueBoolean: Boolean(d.autopsi_klinis) },
    ...(d.lainnya ? [{ code: cc(CS.snomed, '74964007', 'Other'), valueString: String(d.lainnya).slice(0, 255) }] : []),
  ];
  sec.lain.push(tambah('smpk_dasar', obs({ ...dasar, category: KAT_SURVEY, code: cc(KT, 'TK000635', 'Dasar diagnosis penyebab kematian'), component: komponenDasar })));
  if ((d.autopsi_forensik || d.autopsi_klinis) && YA_TIDAK[l.autopsi_digunakan]) {
    sec.lain.push(tambah('smpk_autopsi', obs({ ...dasar, category: KAT_SURVEY, code: cc(KT, 'TK000270', 'Hasil autopsi digunakan untuk SMPK'), value: { valueCodeableConcept: { coding: [YA_TIDAK[l.autopsi_digunakan]] } } })));
  }

  // §4 Composition formulir SMPK
  const section = (system, code, display, entries) => (entries.length ? { title: display, code: cc(system, code, display), entry: entries.map((x) => ({ reference: x.reference })) } : null);
  const sections = [
    section(KT, 'TK000258', 'Data informasi kematian', [...sec.info, { reference: '#tempat-meninggal' }]),
    section(CS.loinc, '11374-6', 'Injury incident description Narrative', sec.eksternal),
    section(CS.snomed, '276507005', 'Fetal death', sec.janin),
    section(KT, 'TK000271', 'Kematian perempuan', sec.perempuan),
    section(CS.loinc, '79378-6', 'Cause of death', sec.penyebab),
    section(CS.loinc, '69441-4', 'Other significant causes or conditions of death', sec.lain),
  ].filter(Boolean);
  tambah('smpk', {
    resourceType: 'Composition',
    contained: [lokasiMeninggal(s, data.useCase?.rs)],
    identifier: { system: `http://sys-ids.kemkes.go.id/composition/${ctx.orgId}`, value: s.no_surat },
    status: 'final',
    type: cc(CS.loinc, '64297-5', 'Death certificate'),
    subject,
    encounter: enc,
    date: issued,
    author: [dokter],
    title: 'Sertifikat Medis Penyebab Kematian',
    attester: [{ mode: 'official', party: ref('Organization', ctx.orgId) }],
    custodian: ref('Organization', ctx.orgId),
    section: sections,
  });
  return c.hasil(warnings, []);
}

/** Ambil kode verifikasi Tim Sentral Koder dari Observation hasil GET (component "verify-code"). */
export function kodeVerifikasi(observation) {
  for (const k of observation?.component ?? []) {
    if ((k.code?.coding ?? []).some((x) => x.code === 'verify-code')) {
      const v = (k.valueCodeableConcept?.coding ?? []).find((x) => x.system === CS.icd10) ?? k.valueCodeableConcept?.coding?.[0];
      if (v?.code) return { kode: String(v.code).slice(0, 10), display: v.display ? String(v.display).slice(0, 255) : null };
    }
  }
  return null;
}
