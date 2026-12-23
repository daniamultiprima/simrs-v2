/**
 * IHE PCD — PEMBACA PESAN PERANGKAT & PEMETAAN KE FLOWSHEET (fungsi murni, tanpa database; diuji
 * tests/perangkat-g2.test.js).
 *
 * Acuan:
 *  - IHE Patient Care Device (PCD) Technical Framework Vol. 2, transaksi PCD-01 "Communicate PCD Data"
 *    (profil DEC — Device Enterprise Communication): HL7 v2.6 ORU^R01, MSH-21 =
 *    "IHE_PCD_001^IHE PCD^1.3.6.1.4.1.19376.1.6.1.1.1^ISO"; PID-3 identitas pasien (boleh kosong bila
 *    perangkat belum diasosiasikan); PV1-3 lokasi (point of care^ruang^bed); OBR-7 waktu pengamatan;
 *    OBX-3 kode ISO/IEEE 11073-10101 "kode^REF_ID^MDC"; OBX-4 hirarki MDS.VMD.CHAN.METRIC;
 *    OBX-6 satuan "kode^MDC_DIM_…^MDC" (atau UCUM); OBX-11 status; OBX-14 waktu; OBX-18 identitas
 *    perangkat (EUI-64) — biasanya pada OBX tingkat MDS dan diwarisi metrik di bawahnya.
 *  - IHE PCD TF Vol. 2 transaksi PCD-04 "Report Alert" (profil ACM): ORU^R40. Dipakai untuk event
 *    NURSE CALL (lihat bacaAcm) — ASUMSI pemetaan dicatat di sana.
 *
 * Model kode MDC: kode numerik = partisi × 2^16 + kode term (mis. 150456 = MDC_PULS_OXIM_SAT_O2).
 * Pencocokan ke tabel perangkat_peta_mdc lewat kode numerik ATAU REF ID (OBX-3.2) agar gateway yang
 * hanya mengirim salah satunya tetap terbaca.
 */
import { nilai, segmen, semuaSegmen } from '../hl7/hl7.js';
import { formatDateTime } from '../../utils/date.js';

export const PROFIL_PCD01 = ['IHE_PCD_001', '1.3.6.1.4.1.19376.1.6.1.1.1'];
export const PROFIL_ACM = ['IHE_PCD_ACM_001', '1.3.6.1.4.1.19376.1.6.4.4'];

/** Parameter flowsheet yang dapat diisi perangkat (kolom tanda_vital / icu_observasi) + laju pompa. */
export const PARAMETER = {
  sistolik: { label: 'TD sistolik', dimensi: 'TEKANAN_DARAH', desimal: 0 },
  diastolik: { label: 'TD diastolik', dimensi: 'TEKANAN_DARAH', desimal: 0 },
  nadi: { label: 'Nadi', dimensi: 'PER_MENIT', desimal: 0 },
  respirasi: { label: 'Respirasi', dimensi: 'PER_MENIT', desimal: 0 },
  suhu: { label: 'Suhu', dimensi: 'SUHU', desimal: 1 },
  spo2: { label: 'SpO₂', dimensi: 'PERSEN', desimal: 0 },
  map_invasif: { label: 'MAP invasif', dimensi: 'TEKANAN_DARAH', desimal: 0 },
  cvp: { label: 'CVP', dimensi: 'TEKANAN_DARAH', desimal: 1 },
  etco2: { label: 'EtCO₂', dimensi: 'TEKANAN_DARAH', desimal: 0 },
  fio2: { label: 'FiO₂', dimensi: 'PERSEN', desimal: 0 },
  peep: { label: 'PEEP', dimensi: 'TEKANAN_NAPAS', desimal: 1 },
  tidal_volume: { label: 'Volume tidal', dimensi: 'VOLUME', desimal: 0 },
  rr_set: { label: 'RR setelan', dimensi: 'PER_MENIT', desimal: 0 },
  pressure_support: { label: 'Pressure support', dimensi: 'TEKANAN_NAPAS', desimal: 1 },
  pip: { label: 'Tekanan puncak', dimensi: 'TEKANAN_NAPAS', desimal: 1 },
  plateau: { label: 'Tekanan plateau', dimensi: 'TEKANAN_NAPAS', desimal: 1 },
  laju_infus: { label: 'Laju pompa infus', dimensi: 'LAJU', desimal: 1 },
};
export const PARAMETER_OBSERVASI = Object.keys(PARAMETER).filter((p) => p !== 'laju_infus');

/**
 * Satuan dikenal → { dimensi, ke(n) } konversi ke satuan flowsheet (mmHg, x/menit, °C, %, cmH2O, mL, mL/jam).
 * Kunci: kode numerik MDC, REF ID MDC_DIM_*, atau simbol UCUM/umum (huruf besar, tanpa spasi).
 */
const SATUAN = new Map();
const daftar = (dimensi, ke, kunci) => kunci.forEach((k) => SATUAN.set(k, { dimensi, ke }));
const tetap = (n) => n;
daftar('PERSEN', tetap, ['262688', 'MDC_DIM_PERCENT', '%']);
daftar('PER_MENIT', tetap, ['264864', '264928', 'MDC_DIM_BEAT_PER_MIN', 'MDC_DIM_RESP_PER_MIN', 'MDC_DIM_PER_MIN', '/MIN', '{BEATS}/MIN', '{BREATHS}/MIN', '{BEAT}/MIN', '{BREATH}/MIN', 'BPM', '/MNT']);
daftar('TEKANAN_DARAH', tetap, ['266016', 'MDC_DIM_MMHG', 'MMHG', 'MM[HG]']);
daftar('TEKANAN_DARAH', (n) => n * 7.50062, ['MDC_DIM_KILO_PASCAL', 'KPA']);
daftar('TEKANAN_NAPAS', tetap, ['MDC_DIM_CM_H2O', 'CMH2O', 'CM[H2O]']);
daftar('TEKANAN_NAPAS', (n) => n * 1.01972, ['MDC_DIM_HECTO_PASCAL', 'MDC_DIM_MILLI_BAR', 'HPA', 'MBAR']);
daftar('SUHU', tetap, ['268192', 'MDC_DIM_DEGC', 'CEL', 'DEGC', '°C']);
daftar('SUHU', (n) => ((n - 32) * 5) / 9, ['MDC_DIM_FAHR', '[DEGF]', 'DEGF', '°F']);
daftar('VOLUME', tetap, ['MDC_DIM_MILLI_L', 'ML']);
daftar('VOLUME', (n) => n * 1000, ['MDC_DIM_L', 'L']);
daftar('LAJU', tetap, ['MDC_DIM_MILLI_L_PER_HR', 'ML/H', 'ML/HR', 'ML/JAM']);
daftar('LAJU', (n) => n * 60, ['MDC_DIM_MILLI_L_PER_MIN', 'ML/MIN']);
// Tekanan darah (CVP) kadang dikirim cmH2O; tekanan napas kadang mmHg.
const SILANG = {
  TEKANAN_DARAH: { TEKANAN_NAPAS: (n) => n * 0.735559 },
  TEKANAN_NAPAS: { TEKANAN_DARAH: (n) => n * 1.35951 },
};

/** Cari definisi satuan dari OBX-6 (komponen REF ID diutamakan, lalu kode, lalu teks). */
export function kenaliSatuan(satuanKode, satuanRef) {
  for (const k of [satuanRef, satuanKode]) {
    const kunci = String(k ?? '').trim().toUpperCase().replace(/\s+/g, '');
    if (kunci && SATUAN.has(kunci)) return SATUAN.get(kunci);
  }
  return null;
}

/**
 * Konversi nilai ke satuan flowsheet parameter. Mengembalikan { nilai, peringatan? }.
 * Satuan kosong/tak dikenal → nilai apa adanya + peringatan (perawat memeriksa).
 */
export function konversi(parameter, n, satuanKode, satuanRef) {
  const def = PARAMETER[parameter];
  const s = kenaliSatuan(satuanKode, satuanRef);
  const label = [satuanRef, satuanKode].filter(Boolean).join(' / ') || '(kosong)';
  let v = n;
  let peringatan;
  if (!s) peringatan = `${def.label}: satuan ${label} tidak dikenal — periksa nilai`;
  else if (s.dimensi === def.dimensi) v = s.ke(n);
  else if (SILANG[def.dimensi]?.[s.dimensi]) v = SILANG[def.dimensi][s.dimensi](s.ke(n));
  else peringatan = `${def.label}: satuan ${label} tidak sesuai jenis parameter — periksa nilai`;
  const f = 10 ** def.desimal;
  return { nilai: Math.round(v * f) / f, ...(peringatan ? { peringatan } : {}) };
}

/**
 * HL7 TS (YYYY[MM[DD[HH[MM[SS[.S…]]]]]][+/-ZZZZ]) → "YYYY-MM-DD HH:MM:SS" waktu lokal server.
 * Zona eksplisit dikonversi; tanpa zona dianggap waktu lokal RS. null bila tidak terbaca.
 */
export function waktuDariTs(ts) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?(?:\.\d{1,4})?([+-]\d{4})?$/.exec(String(ts ?? '').trim());
  if (!m) return null;
  const [, y, mo, d, h = '00', mi = '00', s = '00', zona] = m;
  if (Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1 || Number(d) > 31 || Number(h) > 23 || Number(mi) > 59 || Number(s) > 59) return null;
  if (zona) {
    const tanda = zona[0] === '-' ? -1 : 1;
    const offsetMenit = tanda * (Number(zona.slice(1, 3)) * 60 + Number(zona.slice(3, 5)));
    const utc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)) - offsetMenit * 60_000;
    return formatDateTime(new Date(utc));
  }
  const t = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  if (t.getDate() !== Number(d)) return null; // 31 Februari dsb.
  return formatDateTime(t);
}

const mengandung = (teks, daftarProfil) => daftarProfil.some((p) => String(teks ?? '').toUpperCase().includes(p.toUpperCase()));

/** Apakah pesan adalah PCD-01 (data perangkat)? ORU^R01 + profil MSH-21 ATAU OBX-3 berkode sistem MDC. */
export function apakahPcd01(msg, tipe) {
  if (tipe !== 'ORU^R01') return false;
  const msh = segmen(msg, 'MSH');
  if (msh && mengandung(msh.fields[21], PROFIL_PCD01)) return true;
  return semuaSegmen(msg, 'OBX').some((s) => nilai(s, 3, 3, 0, msg.enc).toUpperCase() === 'MDC');
}

/** Apakah pesan adalah PCD-04 Report Alert (nurse call / alarm)? */
export const apakahAcm = (_msg, tipe) => tipe === 'ORU^R40';

const STATUS_DIABAIKAN = new Set(['X', 'D', 'W', 'N']); // tidak dapat diperoleh / dihapus / salah / bukan hasil

/**
 * Baca PCD-01.
 * @returns {{ rm:string|null, lokasi:{ poc:string, kamar:string, bed:string }, waktuPesan:string|null,
 *   metrik: { kode_mdc:number|null, ref_id:string, nilai:number, satuan_kode:string, satuan_ref:string,
 *             waktu:string|null, perangkat:string|null, sub_id:string }[], dilewati:number }}
 */
export function bacaPcd01(msg) {
  const enc = msg.enc;
  const msh = segmen(msg, 'MSH');
  const pid = segmen(msg, 'PID');
  const pv1 = segmen(msg, 'PV1');
  let rm = null;
  if (pid) {
    const reps = String(pid.fields[3] ?? '').split(enc.rep).filter(Boolean);
    const mr = reps.findIndex((_, i) => nilai(pid, 3, 5, i, enc).toUpperCase() === 'MR');
    rm = nilai(pid, 3, 1, mr >= 0 ? mr : 0, enc).trim() || null;
  }
  const lokasi = { poc: pv1 ? nilai(pv1, 3, 1, 0, enc).trim() : '', kamar: pv1 ? nilai(pv1, 3, 2, 0, enc).trim() : '', bed: pv1 ? nilai(pv1, 3, 3, 0, enc).trim() : '' };
  const waktuPesan = msh ? waktuDariTs(nilai(msh, 7, 1, 0, enc)) : null;
  const metrik = [];
  let dilewati = 0;
  let waktuObr = null;
  let perangkatAktif = null; // OBX-18 terakhir (diwarisi metrik di bawah MDS/VMD/CHAN)
  for (const s of msg.segments) {
    if (s.name === 'OBR') {
      waktuObr = waktuDariTs(nilai(s, 7, 1, 0, enc));
      perangkatAktif = null;
      continue;
    }
    if (s.name !== 'OBX') continue;
    const id18 = nilai(s, 18, 1, 0, enc).trim() || nilai(s, 18, 3, 0, enc).trim();
    if (id18) perangkatAktif = id18;
    const tipe = nilai(s, 2, 1, 0, enc).toUpperCase();
    if (tipe !== 'NM') continue; // MDS/VMD/CHAN (OBX-2 kosong) & nilai non-numerik tidak dipetakan
    const status = nilai(s, 11, 1, 0, enc).toUpperCase();
    const teks = nilai(s, 5, 1, 0, enc).trim();
    const n = Number(teks.replace(',', '.'));
    if (STATUS_DIABAIKAN.has(status) || teks === '' || !Number.isFinite(n)) {
      dilewati++;
      continue;
    }
    const kodeTeks = nilai(s, 3, 1, 0, enc).trim();
    metrik.push({
      kode_mdc: /^\d{1,10}$/.test(kodeTeks) ? Number(kodeTeks) : null,
      ref_id: nilai(s, 3, 2, 0, enc).trim().toUpperCase(),
      nilai: n,
      satuan_kode: nilai(s, 6, 1, 0, enc).trim(),
      satuan_ref: nilai(s, 6, 2, 0, enc).trim(),
      waktu: waktuDariTs(nilai(s, 14, 1, 0, enc)) ?? waktuObr ?? waktuPesan,
      perangkat: perangkatAktif,
      sub_id: nilai(s, 4, 1, 0, enc).trim(),
    });
  }
  return { rm, lokasi, waktuPesan, metrik, dilewati };
}

/**
 * Petakan metrik satu perangkat ke parameter flowsheet.
 * @param {ReturnType<typeof bacaPcd01>['metrik']} metrik
 * @param {{ kode_mdc:number|null, ref_id:string|null, parameter:string, prioritas:number }[]} peta  (aktif saja)
 * @returns {{ nilai: Record<string,{ nilai:number, satuan:string, kode_mdc:number|null, ref_id:string, waktu:string|null, prioritas:number }>,
 *             pompa: { laju_ml_jam:number, waktu:string|null }[], peringatan:string[], tidakDipetakan:string[] }}
 */
export function petakanMetrik(metrik, peta) {
  const out = {};
  const pompa = [];
  const peringatan = [];
  const tidakDipetakan = [];
  const cari = (m) => peta.find((p) => (p.kode_mdc != null && m.kode_mdc != null && Number(p.kode_mdc) === m.kode_mdc) || (p.ref_id && m.ref_id && p.ref_id.toUpperCase() === m.ref_id));
  for (const m of metrik) {
    const p = cari(m);
    if (!p) {
      tidakDipetakan.push(m.ref_id || String(m.kode_mdc ?? '?'));
      continue;
    }
    const k = konversi(p.parameter, m.nilai, m.satuan_kode, m.satuan_ref);
    if (k.peringatan) peringatan.push(k.peringatan);
    if (p.parameter === 'laju_infus') {
      pompa.push({ laju_ml_jam: k.nilai, waktu: m.waktu });
      continue;
    }
    const lama = out[p.parameter];
    const prio = Number(p.prioritas ?? 10);
    // Kode berprioritas lebih tinggi (angka kecil) menang; prioritas sama → data paling baru.
    if (!lama || prio < lama.prioritas || (prio === lama.prioritas && String(m.waktu ?? '') >= String(lama.waktu ?? ''))) {
      out[p.parameter] = { nilai: k.nilai, satuan: [m.satuan_ref, m.satuan_kode].filter(Boolean).join(' / '), kode_mdc: m.kode_mdc, ref_id: m.ref_id, waktu: m.waktu, prioritas: prio };
    }
  }
  return { nilai: out, pompa, peringatan, tidakDipetakan: [...new Set(tidakDipetakan)] };
}

/** Awal slot pengamatan: waktu "YYYY-MM-DD HH:MM:SS" dibulatkan ke bawah per `menit` dari tengah malam. */
export function awalSlot(waktu, menit = 60) {
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2})/.exec(String(waktu));
  if (!m) throw new Error('Waktu tidak valid');
  const total = Number(m[2]) * 60 + Number(m[3]);
  const awal = Math.floor(total / menit) * menit;
  return `${m[1]} ${String(Math.floor(awal / 60)).padStart(2, '0')}:${String(awal % 60).padStart(2, '0')}:00`;
}

/**
 * Baca PCD-04 Report Alert (ORU^R40) sebagai event nurse call.
 *
 * ASUMSI (belum ada implementasi acuan nasional; cocokkan dengan dokumen integrasi vendor nurse call):
 *  - Lokasi titik panggil = PV1-3 "point of care^ruang^bed" → dicocokkan ke nurse_call_titik.kode_hl7.
 *  - Jenis alert = OBX pertama (OBX-3 identifier/REF ID dan/atau teks OBX-5) dicocokkan ke peta
 *    konfigurasi "POLA=JENIS;…" (mis. "CODE_BLUE=DARURAT;BATH=TOILET;NURSE_CALL=PANGGIL"); tak cocok → PANGGIL.
 *  - Fase/keadaan: OBX "MDC_ATTR_EVENT_PHASE" bernilai start|present|update|escalate → panggilan dibuka,
 *    end → RESET (dibatalkan di bed = petugas hadir); OBX "MDC_ATTR_ALARM_STATE" bernilai inactive → RESET.
 *  - ID event = MSH-10 (control id) — idempotensi.
 * @returns {{ lokasi:string, event:string, waktu:string|null, id_event:string, alert:string }}
 */
export function bacaAcm(msg, petaJenis = '') {
  const enc = msg.enc;
  const msh = segmen(msg, 'MSH');
  const pv1 = segmen(msg, 'PV1');
  const lokasi = pv1 ? [1, 2, 3].map((k) => nilai(pv1, 3, k, 0, enc).trim()).join('^').replace(/\^+$/, '') : '';
  const obx = semuaSegmen(msg, 'OBX');
  const pertama = obx[0];
  const alert = pertama ? [nilai(pertama, 3, 2, 0, enc), nilai(pertama, 3, 1, 0, enc), nilai(pertama, 5, 0, 0, enc)].filter(Boolean).join(' ').toUpperCase() : '';
  let fase = '';
  let keadaan = '';
  for (const s of obx) {
    const ref = `${nilai(s, 3, 2, 0, enc)} ${nilai(s, 3, 1, 0, enc)}`.toUpperCase();
    if (ref.includes('MDC_ATTR_EVENT_PHASE')) fase = nilai(s, 5, 1, 0, enc).trim().toLowerCase();
    if (ref.includes('MDC_ATTR_ALARM_STATE')) keadaan = nilai(s, 5, 1, 0, enc).trim().toLowerCase();
  }
  let event;
  if (fase === 'end' || keadaan === 'inactive') event = 'RESET';
  else {
    event = 'PANGGIL';
    for (const pasangan of String(petaJenis ?? '').split(/[;\n]+/)) {
      const [pola, jenis] = pasangan.split('=').map((x) => x?.trim().toUpperCase());
      if (pola && ['PANGGIL', 'DARURAT', 'TOILET'].includes(jenis) && alert.includes(pola)) {
        event = jenis;
        break;
      }
    }
  }
  const obr = segmen(msg, 'OBR');
  const waktu = (pertama && waktuDariTs(nilai(pertama, 14, 1, 0, enc))) || (obr && waktuDariTs(nilai(obr, 7, 1, 0, enc))) || (msh && waktuDariTs(nilai(msh, 7, 1, 0, enc))) || null;
  return { lokasi, event, waktu, id_event: msh ? nilai(msh, 10, 1, 0, enc).trim() : '', alert };
}
