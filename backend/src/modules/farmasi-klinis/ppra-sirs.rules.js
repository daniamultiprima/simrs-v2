/**
 * ATURAN MURNI laporan PPRA format SIRS & line list surveilans AMR (N1-11) — tanpa akses DB (diuji di test).
 *
 * Sumber:
 *  - Kepdirjen Kesehatan Lanjutan HK.02.02/D/1476/2026 (Pedoman Surveilans Resistansi Antimikroba di RS):
 *    Tabel 2 patogen & spesimen prioritas (DAR darah, CSF cairan serebrospinal, URI urin, FES feses,
 *    LRT saluran napas bawah, SWB usap serviks/uretra/rektal/faring); deduplikasi (isolat pertama per
 *    pasien × jenis spesimen × patogen per periode; perubahan sumber infeksi RS→komunitas dilaporkan
 *    terpisah; darah & CSF hari yang sama → laporkan CSF); pengelompokan antimikroba R → I → S.
 *  - Kode antibiotik pada master `antibiotik` mengikuti kode 3 huruf WHONET (AMP, MEM, OXA, VAN, ...).
 *  - Fenotipe MDRO yang dipantau mengikuti praktik surveilans umum (ESBL, CRE, CRAB, CRPA, MRSA, VRE).
 *    ASUMSI: definisi fenotipe dari hasil uji kepekaan rutin (lihat klasifikasiMdro); bendera ESBL/MDRO
 *    yang diisi petugas laboratorium tetap dihormati.
 */

export const SPESIMEN = {
  DAR: 'Darah',
  CSF: 'Cairan serebrospinal',
  URI: 'Urin',
  FES: 'Feses',
  LRT: 'Saluran napas bawah',
  SWB: 'Usap serviks/uretra/rektal/faring',
  LAIN: 'Spesimen lain',
};

/** Teks spesimen bebas (hasil_mikro.spesimen) → kategori pedoman. */
export function kategoriSpesimen(teks) {
  const s = String(teks ?? '').toLowerCase();
  if (!s.trim()) return 'LAIN';
  if (/serebro|cerebro|\blcs\b|\bcss\b|\bcsf\b|liquor|likuor/.test(s)) return 'CSF';
  if (/darah|blood|hemokultur|\bbiakan darah/.test(s)) return 'DAR';
  if (/urin|urine/.test(s)) return 'URI';
  if (/feses|faeces|feces|tinja|stool|rektal swab/.test(s)) return /swab|usap/.test(s) && /rekt/.test(s) ? 'SWB' : 'FES';
  if (/sputum|dahak|bronk|bilasan|\bbal\b|aspirat trakea|trakea|endotrak|\bett\b|transtrakeal|saluran napas bawah|lrt/.test(s)) return 'LRT';
  if (/(usap|swab).*(servik|serviks|cervix|uretra|urethra|rekt|faring|pharyn)|(servik|serviks|uretra|urethra|faring).*(usap|swab)/.test(s)) return 'SWB';
  return 'LAIN';
}

/** Patogen prioritas (Tabel 2) → pola nama + spesimen prioritas. */
export const PATOGEN_PRIORITAS = [
  { kode: 'ACI', nama: 'Acinetobacter spp.', pola: /^acinetobacter\b/i, spesimen: ['DAR', 'CSF', 'LRT'] },
  { kode: 'ECO', nama: 'Escherichia coli', pola: /^(escherichia|e\.)\s*coli\b/i, spesimen: ['DAR', 'CSF', 'URI', 'LRT'] },
  { kode: 'KPN', nama: 'Klebsiella pneumoniae', pola: /^(klebsiella|k\.)\s*pneumoniae\b/i, spesimen: ['DAR', 'CSF', 'URI', 'LRT'] },
  { kode: 'PAE', nama: 'Pseudomonas aeruginosa', pola: /^(pseudomonas|p\.)\s*aeruginosa\b/i, spesimen: ['DAR', 'CSF', 'LRT'] },
  { kode: 'SAU', nama: 'Staphylococcus aureus', pola: /^(staphylococcus|s\.)\s*aureus\b/i, spesimen: ['DAR', 'CSF', 'LRT'] },
  { kode: 'SPN', nama: 'Streptococcus pneumoniae', pola: /^(streptococcus|s\.)\s*pneumoniae\b/i, spesimen: ['DAR', 'CSF', 'LRT'] },
  { kode: 'NME', nama: 'Neisseria meningitidis', pola: /^(neisseria|n\.)\s*meningitidis\b/i, spesimen: ['DAR', 'CSF'] },
  { kode: 'HIN', nama: 'Haemophilus influenzae', pola: /^(haemophilus|h\.)\s*influenzae\b/i, spesimen: ['DAR', 'CSF', 'LRT'] },
  { kode: 'STY', nama: 'Salmonella Typhi', pola: /^salmonella\s+(enterica\s+)?(serovar\s+)?typhi\b/i, spesimen: ['DAR', 'FES'] },
  { kode: 'SPA', nama: 'Salmonella Paratyphi A', pola: /^salmonella\s+(enterica\s+)?(serovar\s+)?paratyphi\s*a\b/i, spesimen: ['DAR', 'FES'] },
  { kode: 'SAL', nama: 'Salmonella spp.', pola: /^salmonella\b/i, spesimen: ['DAR', 'CSF', 'FES'] },
  { kode: 'SHI', nama: 'Shigella spp.', pola: /^shigella\b/i, spesimen: ['FES'] },
  { kode: 'NGO', nama: 'Neisseria gonorrhoeae', pola: /^(neisseria|n\.)\s*gonorrhoeae\b/i, spesimen: ['SWB'] },
];

/** Cocokkan nama organisme → patogen prioritas (atau null). Urutan daftar: spesifik (Typhi) sebelum umum (Salmonella spp.). */
export function patogenPrioritas(organisme) {
  const s = String(organisme ?? '').trim();
  return PATOGEN_PRIORITAS.find((p) => p.pola.test(s)) ?? null;
}

/** Apakah kombinasi patogen × spesimen termasuk prioritas surveilans nasional. */
export function kombinasiPrioritas(organisme, kategori) {
  const p = patogenPrioritas(organisme);
  return Boolean(p && p.spesimen.includes(kategori));
}

/** Enterobacterales yang umum (untuk definisi CRE). */
const ENTEROBACTERALES = /^(escherichia|e\.\s*coli|klebsiella|k\.\s|enterobacter|citrobacter|serratia|proteus|morganella|providencia|salmonella|shigella)/i;
const KARBAPENEM = ['MEM', 'IPM', 'ETP', 'DOR'];

/**
 * Fenotipe MDRO dari hasil uji kepekaan. `hasil` = { KODE_WHONET: 'S'|'I'|'R' }.
 * @returns {string[]} subset dari ['ESBL','CRE','CRAB','CRPA','MRSA','VRE','MDRO_LAIN']
 */
export function klasifikasiMdro(organisme, hasil = {}, { esbl = false, mdro = false } = {}) {
  const o = String(organisme ?? '').trim();
  const r = (kode) => String(hasil[kode] ?? '').toUpperCase() === 'R';
  const karbapenemR = KARBAPENEM.some(r);
  const out = [];
  if (esbl) out.push('ESBL');
  if (ENTEROBACTERALES.test(o) && karbapenemR) out.push('CRE');
  if (/^acinetobacter/i.test(o) && karbapenemR) out.push('CRAB');
  if (/^(pseudomonas|p\.)\s*aeruginosa/i.test(o) && karbapenemR) out.push('CRPA');
  if (/^(staphylococcus|s\.)\s*aureus/i.test(o) && (r('OXA') || r('FOX'))) out.push('MRSA');
  if (/^enterococcus/i.test(o) && r('VAN')) out.push('VRE');
  if (mdro && !out.length) out.push('MDRO_LAIN');
  return out;
}

export const FENOTIPE_MDRO = {
  ESBL: 'ESBL (extended-spectrum β-lactamase)',
  CRE: 'CRE — Enterobacterales resistan karbapenem',
  CRAB: 'CRAB — Acinetobacter resistan karbapenem',
  CRPA: 'CRPA — P. aeruginosa resistan karbapenem',
  MRSA: 'MRSA — S. aureus resistan metisilin',
  VRE: 'VRE — Enterococcus resistan vankomisin',
  MDRO_LAIN: 'MDRO lain (ditandai laboratorium)',
};

/**
 * Deduplikasi line list (pedoman 1476/2026 §D.3.a). `rows` diurutkan waktu spesimen naik; tiap baris
 * { pasien_kode, kategori, organisme ('NEGATIF' untuk tanpa pertumbuhan), sumber ('KOM'|'RS'), tanggal }.
 * Aturan: (1) satu pasien × jenis spesimen × patogen × sumber infeksi = baris pertama saja;
 * (2) patogen sama dari DARAH & CSF di hari yang sama → hanya CSF yang dilaporkan.
 * @returns {any[]} baris yang dipertahankan (urutan asli)
 */
export function deduplikasi(rows) {
  const urut = [...rows].sort((a, b) => String(a.tanggal).localeCompare(String(b.tanggal)) || (a.urutan ?? 0) - (b.urutan ?? 0));
  const csfHari = new Set(urut.filter((r) => r.kategori === 'CSF' && r.organisme !== 'NEGATIF').map((r) => `${r.pasien_kode}|${String(r.organisme).toLowerCase()}|${String(r.tanggal).slice(0, 10)}`));
  const dilihat = new Set();
  const pertahankan = new Set();
  for (const r of urut) {
    const org = String(r.organisme).trim().toLowerCase();
    if (r.kategori === 'DAR' && org !== 'negatif' && csfHari.has(`${r.pasien_kode}|${org}|${String(r.tanggal).slice(0, 10)}`)) continue;
    const kunci = `${r.pasien_kode}|${r.kategori}|${org}|${r.sumber}`;
    if (dilihat.has(kunci)) continue;
    dilihat.add(kunci);
    pertahankan.add(r);
  }
  return rows.filter((r) => pertahankan.has(r));
}

/** Sumber infeksi: spesimen diambil > 48 jam setelah masuk rawat inap = terkait RS; selain itu komunitas. */
export function sumberInfeksi({ jenisKunjungan, waktuMasuk, waktuSpesimen }) {
  if (jenisKunjungan !== 'RI' || !waktuMasuk || !waktuSpesimen) return 'KOM';
  const ms = (v) => new Date(String(v).replace(' ', 'T')).getTime();
  return ms(waktuSpesimen) - ms(waktuMasuk) > 48 * 3600_000 ? 'RS' : 'KOM';
}

/** Kategori ruang rawat formulir pedoman dari jenis unit (best-effort; ruang umum → nama ruang). */
export function kategoriRuang(jenisUnit, kelompokUsia) {
  switch (jenisUnit) {
    case 'ICU':
    case 'ICCU':
    case 'HCU':
      return kelompokUsia === 'ANAK' ? 'ICU_ANAK' : 'ICU_DEWASA';
    case 'PICU':
      return 'ICU_ANAK';
    case 'NICU':
    case 'PERINATOLOGI':
      return 'NEONATUS';
    case 'IGD':
      return 'GAWAT_DARURAT';
    case 'VK':
      return 'OBSTETRI_GINEKOLOGI';
    default:
      return 'LAINNYA';
  }
}

export const JENIS_UNIT_ICU = ['ICU', 'PICU', 'NICU', 'HCU', 'ICCU'];

/**
 * Kode ICD-10 (awalan) kandidat penilaian kepatuhan antibiotik empiris RL 3.19.8.
 * ASUMSI (dapat disesuaikan Tim PPRA): pneumonia J12–J18; sepsis A40, A41, P36, O85; ISK N39.0,
 * N30, N10, N12, O23, P39.3.
 */
export const ICD_EMPIRIS = {
  PNEUMONIA: ['J12', 'J13', 'J14', 'J15', 'J16', 'J17', 'J18'],
  SEPSIS: ['A40', 'A41', 'P36', 'O85'],
  ISK: ['N39.0', 'N390', 'N30', 'N10', 'N12', 'O23', 'P39.3', 'P393'],
};

/** Diagnosis empiris yang cocok dengan daftar kode ICD-10 kunjungan. */
export function diagnosisEmpiris(kodeList = []) {
  const kode = kodeList.map((k) => String(k).toUpperCase());
  return Object.entries(ICD_EMPIRIS)
    .filter(([, awalan]) => kode.some((k) => awalan.some((a) => k.startsWith(a))))
    .map(([dx]) => dx);
}

/** Patuh satu entri diagnosis: keempat kriteria (jenis, dosis, interval, rute) terpenuhi. Durasi tidak dinilai. */
export const entriPatuh = (e) => Boolean(e.tepat_jenis && e.tepat_dosis && e.tepat_interval && e.tepat_rute);

/** Rentang periode pelaporan: tahun + triwulan (1–4) / bulan (1–12) / setahun. Tanggal sampai INKLUSIF. */
export function periodePpra({ tahun, triwulan, bulan }) {
  const t = Number(tahun);
  const pad = (n) => String(n).padStart(2, '0');
  const akhirBulan = (m) => new Date(Date.UTC(t, m, 0)).getUTCDate();
  if (triwulan) {
    const q = Number(triwulan);
    const m1 = (q - 1) * 3 + 1;
    return { dari: `${t}-${pad(m1)}-01`, sampai: `${t}-${pad(m1 + 2)}-${pad(akhirBulan(m1 + 2))}`, label: `Triwulan ${['I', 'II', 'III', 'IV'][q - 1]} ${t}` };
  }
  if (bulan) {
    const m = Number(bulan);
    const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
    return { dari: `${t}-${pad(m)}-01`, sampai: `${t}-${pad(m)}-${pad(akhirBulan(m))}`, label: `${BULAN[m - 1]} ${t}` };
  }
  return { dari: `${t}-01-01`, sampai: `${t}-12-31`, label: `Tahun ${t}` };
}
