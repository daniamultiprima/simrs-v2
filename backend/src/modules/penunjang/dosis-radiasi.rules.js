/**
 * ATURAN MURNI dosis radiasi pasien (N1-12) — pemetaan kode DICOM RDSR, konversi satuan, pembanding DRL,
 * statistik rekap. Tanpa akses DB (diuji di test).
 *
 * Kode konsep DICOM (skema "DCM", DICOM PS3.16 — TID 10001 Projection X-Ray / TID 10011 CT Radiation Dose):
 *   113830 Mean CTDIvol (mGy)                 → ctdivol_mgy  (beberapa event → nilai TERBESAR)
 *   113813 CT Dose Length Product Total       → dlp_mgycm    (bila tidak ada: jumlah 113838 DLP per event)
 *   113838 DLP (per event, mGy·cm)
 *   113722 Dose Area Product Total (Gy·m²)    → dap_gycm2    (bila tidak ada: jumlah 122130 DAP per event)
 *   122130 Dose Area Product (per event)
 *   113725 Dose (RP) Total (Gy)               → kerma_ref_mgy
 *   113730 Total Fluoro Time (s)              → waktu_fluoro_detik
 *   113733 KVP (kV)                           → kvp          (beberapa event → nilai terbesar)
 *   113736 Exposure (µAs)                     → mas          (jumlah seluruh event, ÷ 1000)
 * Gateway yang tidak memakai kode DCM boleh mengirim skema "SIMRS" dengan kode CTDIVOL, DLP, DAP,
 * KERMA_REF, WAKTU_FLUORO, KVP, MAS (satuan baku tabel radiasi_dosis).
 */

export const BESARAN = {
  CTDIVOL: { kolom: 'ctdivol_mgy', label: 'CTDIvol', satuan: 'mGy' },
  DLP: { kolom: 'dlp_mgycm', label: 'DLP', satuan: 'mGy·cm' },
  DAP: { kolom: 'dap_gycm2', label: 'DAP', satuan: 'Gy·cm²' },
  KERMA_REF: { kolom: 'kerma_ref_mgy', label: 'Kerma titik referensi', satuan: 'mGy' },
  WAKTU_FLUORO: { kolom: 'waktu_fluoro_detik', label: 'Waktu fluoroskopi', satuan: 'detik' },
};
export const KOLOM_NILAI = ['ctdivol_mgy', 'dlp_mgycm', 'dap_gycm2', 'kerma_ref_mgy', 'waktu_fluoro_detik', 'kvp', 'mas', 'jumlah_eksposur', 'berat_badan_kg'];

const norm = (u) => String(u ?? '').trim().toLowerCase().replace(/[·.*\s]/g, '').replace('²', '2').replace('µ', 'u').replace('μ', 'u');

/** Konversi satuan → satuan baku. Mengembalikan null bila satuan tidak dikenal. */
export function konversi(jenis, nilai, satuan) {
  const v = Number(nilai);
  if (!Number.isFinite(v) || v < 0) return null;
  const u = norm(satuan);
  switch (jenis) {
    case 'CTDIVOL':
    case 'KERMA_REF':
      if (!u || u === 'mgy') return v;
      if (u === 'gy') return v * 1000;
      if (u === 'ugy') return v / 1000;
      return null;
    case 'DLP':
      if (!u || u === 'mgycm') return v;
      if (u === 'gycm') return v * 1000;
      return null;
    case 'DAP':
      if (u === 'gym2') return v * 10_000;
      if (!u || u === 'gycm2') return v;
      if (u === 'mgycm2') return v / 1000;
      if (u === 'ugym2') return v / 100;
      if (u === 'cgycm2') return v / 100;
      return null;
    case 'WAKTU_FLUORO':
      if (!u || u === 's' || u === 'sec' || u === 'detik') return v;
      if (u === 'min' || u === 'menit') return v * 60;
      if (u === 'ms') return v / 1000;
      return null;
    case 'KVP':
      if (!u || u === 'kv' || u === 'kvp') return v;
      return null;
    case 'MAS':
      if (!u || u === 'mas') return v;
      if (u === 'uas') return v / 1000;
      if (u === 'as') return v * 1000;
      return null;
    default:
      return null;
  }
}

const DCM = {
  113830: { jenis: 'CTDIVOL', agregat: 'MAX', bawaan: 'mGy' },
  113813: { jenis: 'DLP', agregat: 'TOTAL', bawaan: 'mGy.cm' },
  113838: { jenis: 'DLP', agregat: 'SUM_EVENT', bawaan: 'mGy.cm' },
  113722: { jenis: 'DAP', agregat: 'TOTAL', bawaan: 'Gy.m2' },
  122130: { jenis: 'DAP', agregat: 'SUM_EVENT', bawaan: 'Gy.m2' },
  113725: { jenis: 'KERMA_REF', agregat: 'TOTAL', bawaan: 'Gy' },
  113730: { jenis: 'WAKTU_FLUORO', agregat: 'TOTAL', bawaan: 's' },
  113733: { jenis: 'KVP', agregat: 'MAX', bawaan: 'kV' },
  113736: { jenis: 'MAS', agregat: 'SUM_EVENT', bawaan: 'uAs' },
};
const SIMRS = { CTDIVOL: 'MAX', DLP: 'TOTAL', DAP: 'TOTAL', KERMA_REF: 'TOTAL', WAKTU_FLUORO: 'TOTAL', KVP: 'MAX', MAS: 'TOTAL' };
const KOLOM = { CTDIVOL: 'ctdivol_mgy', DLP: 'dlp_mgycm', DAP: 'dap_gycm2', KERMA_REF: 'kerma_ref_mgy', WAKTU_FLUORO: 'waktu_fluoro_detik', KVP: 'kvp', MAS: 'mas' };

/** Apakah pasangan (skema, kode) adalah besaran dosis yang dikenali. */
export const kodeDosisDikenal = (skema, kode) => (String(skema ?? 'DCM').toUpperCase() === 'SIMRS' ? Object.hasOwn(SIMRS, String(kode).toUpperCase()) : Object.hasOwn(DCM, String(kode)));

/**
 * Ringkas daftar kejadian (event) RDSR/HL7 → nilai per kolom tabel radiasi_dosis.
 * @param {{ kode:string, skema?:string, nilai:number|string, satuan?:string }[]} kejadian
 * @returns {{ nilai: Record<string, number>, diabaikan: string[] }}
 */
export function ringkasKejadian(kejadian = []) {
  const acc = {};
  const diabaikan = [];
  for (const e of kejadian) {
    const skema = String(e.skema ?? 'DCM').toUpperCase();
    let jenis;
    let agregat;
    let satuan = e.satuan;
    if (skema === 'SIMRS') {
      jenis = String(e.kode).toUpperCase();
      agregat = SIMRS[jenis];
    } else {
      const d = DCM[String(e.kode)];
      jenis = d?.jenis;
      agregat = d?.agregat;
      if (d && (satuan == null || satuan === '')) satuan = d.bawaan;
    }
    if (!jenis || !agregat) {
      diabaikan.push(`${skema}:${e.kode} (kode tidak dikenal)`);
      continue;
    }
    const v = konversi(jenis, e.nilai, satuan);
    if (v == null) {
      diabaikan.push(`${skema}:${e.kode} (nilai/satuan "${e.nilai} ${satuan ?? ''}" tidak valid)`);
      continue;
    }
    acc[jenis] ??= { total: null, max: null, sum: 0, adaSum: false };
    const a = acc[jenis];
    if (agregat === 'TOTAL') a.total = (a.total ?? 0) + v;
    else if (agregat === 'MAX') a.max = a.max == null ? v : Math.max(a.max, v);
    else {
      a.sum += v;
      a.adaSum = true;
    }
  }
  const nilai = {};
  for (const [jenis, a] of Object.entries(acc)) {
    const v = a.total ?? a.max ?? (a.adaSum ? a.sum : null);
    if (v != null) nilai[KOLOM[jenis]] = Math.round(v * 10000) / 10000;
  }
  return { nilai, diabaikan };
}

/**
 * Bandingkan dosis satu pemeriksaan dengan DRL yang berlaku. DRL spesifik pemeriksaan (layanan_id)
 * didahulukan dari DRL modalitas umum; kelompok usia sama didahulukan dari SEMUA.
 * @param {object} dosis baris radiasi_dosis (atau nilai yang akan disimpan)
 * @param {{ id, modalitas, layanan_id, kelompok_usia, besaran, nilai, aktif }[]} drlList
 * @returns {{ besaran, nilai, drl, drl_id, persen }[]} besaran yang MELEBIHI DRL
 */
export function bandingkanDrl(dosis, drlList) {
  const kandidat = drlList.filter(
    (d) => Number(d.aktif ?? 1) === 1 && String(d.modalitas).toUpperCase() === String(dosis.modalitas).toUpperCase()
      && (d.layanan_id == null || Number(d.layanan_id) === Number(dosis.layanan_id))
      && (d.kelompok_usia === 'SEMUA' || d.kelompok_usia === dosis.kelompok_usia),
  );
  const skor = (d) => (d.layanan_id != null ? 2 : 0) + (d.kelompok_usia !== 'SEMUA' ? 1 : 0);
  const out = [];
  for (const [besaran, def] of Object.entries(BESARAN)) {
    const v = dosis[def.kolom];
    if (v == null || v === '') continue;
    const drl = kandidat.filter((d) => d.besaran === besaran).sort((a, b) => skor(b) - skor(a))[0];
    if (!drl) continue;
    if (Number(v) > Number(drl.nilai)) {
      out.push({ besaran, label: def.label, satuan: def.satuan, nilai: Number(v), drl: Number(drl.nilai), drl_id: drl.id, persen: Math.round((Number(v) / Number(drl.nilai)) * 1000) / 10 });
    }
  }
  return out;
}

/** Statistik deskriptif (n, rerata, median, P75, min, maks) — nilai null diabaikan. */
export function statistik(nilai) {
  const xs = nilai.filter((x) => x != null && x !== '' && Number.isFinite(Number(x))).map(Number).sort((a, b) => a - b);
  if (!xs.length) return { n: 0, rerata: null, median: null, p75: null, min: null, maks: null };
  const q = (p) => {
    const pos = (xs.length - 1) * p;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return xs[lo] + (xs[hi] - xs[lo]) * (pos - lo);
  };
  const r = (v) => Math.round(v * 1000) / 1000;
  return { n: xs.length, rerata: r(xs.reduce((a, b) => a + b, 0) / xs.length), median: r(q(0.5)), p75: r(q(0.75)), min: r(xs[0]), maks: r(xs[xs.length - 1]) };
}
