/**
 * ATURAN STATUS GIZI ANAK (fungsi MURNI, tanpa database) — register gizi buruk & stunting (P1-16).
 *
 * Dasar:
 *  - Permenkes 2/2020 Standar Antropometri Anak (z-skor WHO 2006), ambang per indeks:
 *      BB/PB–BB/TB : < −3 gizi buruk · −3 s.d. < −2 gizi kurang · −2 s.d. +1 gizi baik ·
 *                    > +1 s.d. +2 berisiko gizi lebih · > +2 s.d. +3 gizi lebih · > +3 obesitas
 *      PB/U–TB/U   : < −3 sangat pendek · −3 s.d. < −2 pendek · −2 s.d. +3 normal · > +3 tinggi
 *      BB/U        : < −3 BB sangat kurang · −3 s.d. < −2 BB kurang · −2 s.d. +1 normal · > +1 risiko BB lebih
 *  - Kemenkes 2019, Pedoman Pencegahan & Tatalaksana Gizi Buruk pada Balita: gizi buruk bila
 *    BB/PB(TB) < −3 SD dan/atau LiLA < 11,5 cm (umur 6–59 bulan) dan/atau edema bilateral.
 *  - Cara ukur: anak < 24 bulan diukur PB (terlentang), ≥ 24 bulan TB (berdiri). Bila tidak sesuai,
 *    Permenkes 2/2020 mengoreksi ±0,7 cm (WHO Anthro melakukannya otomatis) → di sini PERINGATAN saja.
 *
 * Z-skor TIDAK dihitung di sini (SIMRS tidak menyimpan tabel LMS WHO) — diisi dari WHO Anthro / KMS digital.
 */

export const STATUS_BB_TB = ['GIZI_BURUK', 'GIZI_KURANG', 'GIZI_BAIK', 'RISIKO_GIZI_LEBIH', 'GIZI_LEBIH', 'OBESITAS'];
export const STATUS_TB_U = ['SANGAT_PENDEK', 'PENDEK', 'NORMAL', 'TINGGI'];
export const STATUS_BB_U = ['SANGAT_KURANG', 'KURANG', 'NORMAL', 'RISIKO_LEBIH'];
export const EDEMA = ['TIDAK', '+', '++', '+++'];
export const TATALAKSANA = ['RAWAT_INAP', 'RAWAT_JALAN'];
export const KELUARAN = ['DALAM_PERAWATAN', 'SEMBUH', 'PERBAIKAN', 'DIRUJUK', 'PULANG_APS', 'MENINGGAL'];
export const BATAS_LILA_CM = 11.5;
export const UMUR_MAKS_BULAN = 72;

/** Kelompok umur rekap SIGIZI (bulan, batas atas eksklusif). */
export const KELOMPOK_UMUR = [
  { key: '0_5', label: '0–5 bulan', min: 0, max: 6 },
  { key: '6_11', label: '6–11 bulan', min: 6, max: 12 },
  { key: '12_23', label: '12–23 bulan', min: 12, max: 24 },
  { key: '24_59', label: '24–59 bulan', min: 24, max: 60 },
  { key: '60_72', label: '60–72 bulan', min: 60, max: 73 },
];
export const kelompokUmur = (bulan) => KELOMPOK_UMUR.find((k) => bulan >= k.min && bulan < k.max)?.key ?? null;

const angka = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** Umur dalam bulan penuh pada tanggal ukur (YYYY-MM-DD). Null bila tanggal ukur sebelum lahir. */
export function umurBulan(tanggalLahir, tanggalUkur) {
  const [ly, lm, ld] = String(tanggalLahir).slice(0, 10).split('-').map(Number);
  const [uy, um, ud] = String(tanggalUkur).slice(0, 10).split('-').map(Number);
  if (![ly, lm, ld, uy, um, ud].every(Number.isFinite)) return null;
  let bulan = (uy - ly) * 12 + (um - lm);
  if (ud < ld) bulan -= 1;
  return bulan < 0 ? null : bulan;
}

export function statusBbTb(z) {
  const n = angka(z);
  if (n === null) return null;
  if (n < -3) return 'GIZI_BURUK';
  if (n < -2) return 'GIZI_KURANG';
  if (n <= 1) return 'GIZI_BAIK';
  if (n <= 2) return 'RISIKO_GIZI_LEBIH';
  if (n <= 3) return 'GIZI_LEBIH';
  return 'OBESITAS';
}

export function statusTbU(z) {
  const n = angka(z);
  if (n === null) return null;
  if (n < -3) return 'SANGAT_PENDEK';
  if (n < -2) return 'PENDEK';
  if (n <= 3) return 'NORMAL';
  return 'TINGGI';
}

export function statusBbU(z) {
  const n = angka(z);
  if (n === null) return null;
  if (n < -3) return 'SANGAT_KURANG';
  if (n < -2) return 'KURANG';
  if (n <= 1) return 'NORMAL';
  return 'RISIKO_LEBIH';
}

/**
 * Klasifikasi lengkap satu pengukuran.
 * @param {{ umur_bulan:number, cara_ukur?:string, lila_cm?:number|null, edema?:string, zs_bb_u?:number|null, zs_tb_u?:number|null, zs_bb_tb?:number|null }} m
 * @returns {{ status_bb_tb, status_tb_u, status_bb_u, gizi_buruk:boolean, stunting:boolean, kriteria_gizi_buruk:string[], peringatan:string[] }}
 */
export function klasifikasiGiziAnak(m) {
  const lila = angka(m.lila_cm);
  const umur = angka(m.umur_bulan);
  const status_bb_tb = statusBbTb(m.zs_bb_tb);
  const status_tb_u = statusTbU(m.zs_tb_u);
  const status_bb_u = statusBbU(m.zs_bb_u);
  const kriteria = [];
  if (status_bb_tb === 'GIZI_BURUK') kriteria.push('BB/TB < −3 SD');
  if (lila !== null && umur !== null && umur >= 6 && umur < 60 && lila < BATAS_LILA_CM) kriteria.push(`LiLA < ${String(BATAS_LILA_CM).replace('.', ',')} cm`);
  if (m.edema && m.edema !== 'TIDAK') kriteria.push(`Edema bilateral ${m.edema}`);
  const peringatan = [];
  if (umur !== null && m.cara_ukur === 'BERDIRI' && umur < 24) peringatan.push('Anak < 24 bulan seharusnya diukur panjang badan (terlentang); pastikan z-skor sudah dikoreksi +0,7 cm');
  if (umur !== null && m.cara_ukur === 'TERLENTANG' && umur >= 24) peringatan.push('Anak ≥ 24 bulan seharusnya diukur tinggi badan (berdiri); pastikan z-skor sudah dikoreksi −0,7 cm');
  if (lila !== null && umur !== null && (umur < 6 || umur >= 60)) peringatan.push('Ambang LiLA 11,5 cm hanya berlaku untuk umur 6–59 bulan');
  for (const [k, label] of [['zs_bb_u', 'BB/U'], ['zs_tb_u', 'TB/U'], ['zs_bb_tb', 'BB/TB']]) {
    const n = angka(m[k]);
    // WHO Anthro menandai nilai di luar rentang ini sebagai kemungkinan salah ukur/salah input.
    const batas = k === 'zs_tb_u' ? [-6, 6] : k === 'zs_bb_u' ? [-6, 5] : [-5, 5];
    if (n !== null && (n < batas[0] || n > batas[1])) peringatan.push(`Z-skor ${label} ${n} di luar rentang wajar WHO (${batas[0]} s.d. +${batas[1]}) — periksa ulang pengukuran`);
  }
  return {
    status_bb_tb,
    status_tb_u,
    status_bb_u,
    gizi_buruk: kriteria.length > 0,
    stunting: status_tb_u === 'SANGAT_PENDEK' || status_tb_u === 'PENDEK',
    kriteria_gizi_buruk: kriteria,
    peringatan,
  };
}

const kosongRekap = () => ({ balita: 0, gizi_buruk: 0, gizi_buruk_komplikasi: 0, gizi_kurang: 0, stunting: 0, sangat_pendek: 0, rawat_inap: 0, rawat_jalan: 0, laki: 0, perempuan: 0 });

/**
 * Rekap SIGIZI per anak (satu anak dihitung SEKALI memakai pengukuran TERAKHIR pada periode;
 * gizi buruk/stunting dihitung bila PERNAH memenuhi kriteria pada periode).
 * @param {Array<{pasien_id:number, jenis_kelamin:string, tanggal_ukur:string, id:number, umur_bulan:number, gizi_buruk:number|boolean,
 *   komplikasi:number|boolean, stunting:number|boolean, status_bb_tb:string|null, status_tb_u:string|null, tatalaksana:string, keluaran:string}>} rows
 */
export function rekapSigizi(rows) {
  const perAnak = new Map();
  const urut = [...(rows ?? [])].sort((a, b) => String(a.tanggal_ukur).localeCompare(String(b.tanggal_ukur)) || a.id - b.id);
  for (const r of urut) {
    const a = perAnak.get(r.pasien_id) ?? { pernahBuruk: false, pernahKomplikasi: false, pernahStunting: false, pernahSangatPendek: false, pernahKurang: false, pernahRi: false };
    a.akhir = r;
    a.pernahBuruk ||= Boolean(Number(r.gizi_buruk));
    a.pernahKomplikasi ||= Boolean(Number(r.gizi_buruk)) && Boolean(Number(r.komplikasi));
    a.pernahStunting ||= Boolean(Number(r.stunting));
    a.pernahSangatPendek ||= r.status_tb_u === 'SANGAT_PENDEK';
    a.pernahKurang ||= r.status_bb_tb === 'GIZI_KURANG';
    a.pernahRi ||= r.tatalaksana === 'RAWAT_INAP';
    perAnak.set(r.pasien_id, a);
  }
  const total = kosongRekap();
  const perUmur = Object.fromEntries(KELOMPOK_UMUR.map((k) => [k.key, kosongRekap()]));
  const keluaran = Object.fromEntries(KELUARAN.map((k) => [k, 0]));
  for (const a of perAnak.values()) {
    const g = kelompokUmur(Number(a.akhir.umur_bulan));
    for (const t of [total, g ? perUmur[g] : null]) {
      if (!t) continue;
      t.balita++;
      if (a.pernahBuruk) t.gizi_buruk++;
      if (a.pernahKomplikasi) t.gizi_buruk_komplikasi++;
      if (!a.pernahBuruk && a.pernahKurang) t.gizi_kurang++;
      if (a.pernahStunting) t.stunting++;
      if (a.pernahSangatPendek) t.sangat_pendek++;
      if (a.pernahRi) t.rawat_inap++;
      else t.rawat_jalan++;
      if (a.akhir.jenis_kelamin === 'L') t.laki++;
      else if (a.akhir.jenis_kelamin === 'P') t.perempuan++;
    }
    if (a.akhir.keluaran in keluaran) keluaran[a.akhir.keluaran]++;
  }
  return {
    total,
    per_umur: KELOMPOK_UMUR.map((k) => ({ key: k.key, label: k.label, ...perUmur[k.key] })),
    keluaran,
    pengukuran: urut.length,
  };
}
