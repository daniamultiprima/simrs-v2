/**
 * MESIN JADWAL IMUNISASI ANAK — fungsi MURNI (tanpa DB), diuji di tests/imunisasi-jadwal.test.js.
 *
 * Dasar jadwal: KMK HK.01.07/MENKES/1098/2024 (jadwal imunisasi rutin; imunisasi kejar wajib bagi
 * anak yang tertinggal) — definisi slot dibaca dari tabel imunisasi_jadwal (migrasi 807; salinan
 * bawaannya = JADWAL_BAWAAN di bawah, dipakai uji & cadangan). Rekomendasi IDAI hanya disertakan bila
 * diaktifkan (kategori IDAI_OPSIONAL) dan TIDAK disajikan sebagai imunisasi wajib nasional.
 *
 * Masukan : tanggal lahir, jenis kelamin, dosis yang SUDAH diberikan (di RS + riwayat luar RS),
 *           definisi jadwal, pengaturan (JE endemis, BIAS, IDAI), tanggal hari ini.
 * Keluaran per slot (antigen × dosis):
 *   SELESAI        dosis sah tercatat
 *   JATUH_TEMPO    sudah waktunya & masih dalam jendela tepat waktu — berikan sekarang
 *   TERLAMBAT      lewat jendela tepat waktu → imunisasi KEJAR (dapat_diberi_sekarang menandai yang
 *                  bisa diberikan hari ini; dosis berikutnya menunggu dosis sebelumnya + interval)
 *   AKAN_DATANG    belum waktunya (tgl_jatuh_tempo = perkiraan, memperhitungkan interval minimal)
 *   LEWAT_USIA     melewati batas usia pemberian → tidak dapat dikejar
 *   TIDAK_TERCATAT dosis lebih tinggi antigen yang sama sudah tercatat tetapi dosis ini tidak
 *                  (diberikan di tempat lain? verifikasi buku KIA, lalu catat sebagai riwayat luar)
 * Dosis yang diberikan terlalu dini (usia < usia minimal / jarak < interval minimal / vaksin hidup
 * parenteral < 28 hari setelah vaksin hidup parenteral lain) DITANDAI TIDAK SAH dan slotnya tetap
 * terbuka (perlu diulang, paling cepat interval minimal setelah dosis tidak sah tsb).
 * Ringkasan: status Imunisasi Dasar Lengkap (IDL, kelompok DASAR, sebelum usia 12 bulan) & Imunisasi
 * Baduta Lengkap (kelompok BADUTA, sebelum usia 24 bulan).
 *
 * Semua tanggal = string 'YYYY-MM-DD' (kalender, tanpa zona waktu).
 */

export const STATUS = {
  SELESAI: 'SELESAI',
  JATUH_TEMPO: 'JATUH_TEMPO',
  TERLAMBAT: 'TERLAMBAT',
  AKAN_DATANG: 'AKAN_DATANG',
  LEWAT_USIA: 'LEWAT_USIA',
  TIDAK_TERCATAT: 'TIDAK_TERCATAT',
};

/** Vaksin hidup parenteral: bila tidak diberikan di hari yang sama, wajib berjarak ≥ 28 hari. */
export const HIDUP_PARENTERAL = ['MR', 'JE', 'VARISELA'];
export const JARAK_VAKSIN_HIDUP = 28;
/** Usia (tahun) mulai jadwal anak tidak berlaku. */
export const USIA_MAKS_ANAK_TAHUN = 18;

const KMK = 'KMK HK.01.07/MENKES/1098/2024';
const BIAS = 'KMK HK.01.07/MENKES/1098/2024 — BIAS (usia = perkiraan kelas SD, sesuaikan)';
const IDAI = 'Rekomendasi IDAI (opsional) — bukan imunisasi wajib nasional';

const s = (kode, vaksin_kode, dosis_ke, label, usia_rek_bulan, usia_min_hari, usia_maks_hari, interval_min_hari, jendela_hari, kategori, kelompok, syarat, urutan, sumber_regulasi) => ({
  id: null,
  kode,
  vaksin_kode,
  dosis_ke,
  label,
  usia_rek_bulan,
  usia_rek_hari: 0,
  usia_min_hari,
  usia_maks_hari,
  interval_min_hari,
  jendela_hari,
  kategori,
  kelompok,
  syarat,
  aktif: 1,
  urutan,
  sumber_regulasi,
});

/** Salinan seed migrasi 807 (sumber kebenaran di DB; ini cadangan & data uji). */
export const JADWAL_BAWAAN = [
  s('HB0-1', 'HB0', 1, 'HB0 (< 24 jam)', 0, 0, 7, null, 1, 'WAJIB_NASIONAL', 'DASAR', 'SEMUA', 10, KMK),
  s('BCG-1', 'BCG', 1, 'BCG', 1, 0, null, null, 30, 'WAJIB_NASIONAL', 'DASAR', 'SEMUA', 20, KMK),
  s('OPV-1', 'OPV', 1, 'bOPV 1', 1, 0, null, null, 30, 'WAJIB_NASIONAL', 'DASAR', 'SEMUA', 30, KMK),
  s('OPV-2', 'OPV', 2, 'bOPV 2', 2, 42, null, 28, 30, 'WAJIB_NASIONAL', 'DASAR', 'SEMUA', 31, KMK),
  s('OPV-3', 'OPV', 3, 'bOPV 3', 3, 42, null, 28, 30, 'WAJIB_NASIONAL', 'DASAR', 'SEMUA', 32, KMK),
  s('OPV-4', 'OPV', 4, 'bOPV 4', 4, 42, null, 28, 30, 'WAJIB_NASIONAL', 'DASAR', 'SEMUA', 33, KMK),
  s('DPTHB-1', 'DPTHB', 1, 'DPT-HB-Hib 1', 2, 42, null, null, 30, 'WAJIB_NASIONAL', 'DASAR', 'SEMUA', 40, KMK),
  s('DPTHB-2', 'DPTHB', 2, 'DPT-HB-Hib 2', 3, 42, null, 28, 30, 'WAJIB_NASIONAL', 'DASAR', 'SEMUA', 41, KMK),
  s('DPTHB-3', 'DPTHB', 3, 'DPT-HB-Hib 3', 4, 42, null, 28, 30, 'WAJIB_NASIONAL', 'DASAR', 'SEMUA', 42, KMK),
  s('PCV-1', 'PCV', 1, 'PCV 1', 2, 42, null, null, 30, 'WAJIB_NASIONAL', 'DASAR', 'SEMUA', 50, KMK),
  s('PCV-2', 'PCV', 2, 'PCV 2', 3, 42, null, 28, 30, 'WAJIB_NASIONAL', 'DASAR', 'SEMUA', 51, KMK),
  s('ROTA-1', 'ROTA', 1, 'Rotavirus 1', 2, 42, 365, null, 30, 'WAJIB_NASIONAL', 'DASAR', 'SEMUA', 60, KMK),
  s('ROTA-2', 'ROTA', 2, 'Rotavirus 2', 3, 42, 365, 28, 30, 'WAJIB_NASIONAL', 'DASAR', 'SEMUA', 61, KMK),
  s('ROTA-3', 'ROTA', 3, 'Rotavirus 3', 4, 42, 365, 28, 30, 'WAJIB_NASIONAL', 'DASAR', 'SEMUA', 62, KMK),
  s('IPV-1', 'IPV', 1, 'IPV 1', 4, 98, null, null, 30, 'WAJIB_NASIONAL', 'DASAR', 'SEMUA', 70, KMK),
  s('IPV-2', 'IPV', 2, 'IPV 2', 9, 98, null, 120, 30, 'WAJIB_NASIONAL', 'DASAR', 'SEMUA', 71, KMK),
  s('MR-1', 'MR', 1, 'MR 1', 9, 270, null, null, 30, 'WAJIB_NASIONAL', 'DASAR', 'SEMUA', 80, KMK),
  s('JE-1', 'JE', 1, 'JE (daerah endemis)', 10, 270, null, null, 30, 'WAJIB_NASIONAL', 'DASAR', 'ENDEMIS_JE', 90, KMK),
  s('PCV-3', 'PCV', 3, 'PCV 3 (lanjutan)', 12, 270, null, 56, 90, 'WAJIB_NASIONAL', 'BADUTA', 'SEMUA', 100, KMK),
  s('DPTHB-4', 'DPTHB', 4, 'DPT-HB-Hib 4 (lanjutan)', 18, 365, null, 180, 180, 'WAJIB_NASIONAL', 'BADUTA', 'SEMUA', 110, KMK),
  s('MR-2', 'MR', 2, 'MR 2 (lanjutan)', 18, 274, null, 28, 180, 'WAJIB_NASIONAL', 'BADUTA', 'SEMUA', 111, KMK),
  s('MR-3', 'MR', 3, 'MR (BIAS kelas 1)', 84, 2190, null, null, 365, 'WAJIB_NASIONAL', 'BIAS', 'SEMUA', 200, BIAS),
  s('DT-1', 'DT', 1, 'DT (BIAS kelas 1)', 84, 2190, null, null, 365, 'WAJIB_NASIONAL', 'BIAS', 'SEMUA', 201, BIAS),
  s('TD-1', 'TD', 1, 'Td (BIAS kelas 2)', 96, 2555, null, null, 365, 'WAJIB_NASIONAL', 'BIAS', 'SEMUA', 202, BIAS),
  s('TD-2', 'TD', 2, 'Td (BIAS kelas 5)', 132, 2555, null, null, 365, 'WAJIB_NASIONAL', 'BIAS', 'SEMUA', 203, BIAS),
  s('HPV-1', 'HPV', 1, 'HPV 1 (BIAS kelas 5, perempuan)', 132, 3285, null, null, 365, 'WAJIB_NASIONAL', 'BIAS', 'PEREMPUAN', 204, BIAS),
  s('HPV-2', 'HPV', 2, 'HPV 2 (BIAS kelas 6, perempuan)', 144, 3285, null, 180, 365, 'WAJIB_NASIONAL', 'BIAS', 'PEREMPUAN', 205, BIAS),
  s('INF-1', 'INF', 1, 'Influenza 1', 6, 182, null, null, 180, 'IDAI_OPSIONAL', 'LAINNYA', 'SEMUA', 300, IDAI),
  s('INF-2', 'INF', 2, 'Influenza 2', 7, 182, null, 28, 180, 'IDAI_OPSIONAL', 'LAINNYA', 'SEMUA', 301, IDAI),
  s('VARISELA-1', 'VARISELA', 1, 'Varisela', 12, 365, null, null, 180, 'IDAI_OPSIONAL', 'LAINNYA', 'SEMUA', 310, IDAI),
  s('HEPA-1', 'HEPA', 1, 'Hepatitis A 1', 12, 365, null, null, 180, 'IDAI_OPSIONAL', 'LAINNYA', 'SEMUA', 320, IDAI),
  s('HEPA-2', 'HEPA', 2, 'Hepatitis A 2', 18, 365, null, 180, 180, 'IDAI_OPSIONAL', 'LAINNYA', 'SEMUA', 321, IDAI),
  s('TIFOID-1', 'TIFOID', 1, 'Tifoid', 24, 730, null, null, 365, 'IDAI_OPSIONAL', 'LAINNYA', 'SEMUA', 330, IDAI),
];

export const PENGATURAN_BAWAAN = { je_endemis: false, sertakan_bias: true, sertakan_idai: false };

// ---------------------------------------------------------------------------
// Tanggal kalender (UTC murni — bebas zona waktu)
// ---------------------------------------------------------------------------
const RE_TGL = /^(\d{4})-(\d{2})-(\d{2})/;
/** 'YYYY-MM-DD…' → nomor hari (epoch). */
export function keHari(tgl) {
  const m = RE_TGL.exec(String(tgl ?? ''));
  if (!m) throw new Error(`Tanggal tidak valid: ${tgl}`);
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000);
}
/** nomor hari → 'YYYY-MM-DD' */
export function dariHari(n) {
  return new Date(n * 86_400_000).toISOString().slice(0, 10);
}
/** Tambah n bulan kalender; tanggal 29–31 dipangkas ke akhir bulan (31 Jan + 1 bln = 28/29 Feb). */
export function tambahBulan(tgl, n) {
  const m = RE_TGL.exec(String(tgl));
  if (!m) throw new Error(`Tanggal tidak valid: ${tgl}`);
  const y = Number(m[1]);
  const bl = Number(m[2]) - 1 + n;
  const ty = y + Math.floor(bl / 12);
  const tb = ((bl % 12) + 12) % 12;
  const akhir = new Date(Date.UTC(ty, tb + 1, 0)).getUTCDate();
  return dariHari(Math.floor(Date.UTC(ty, tb, Math.min(Number(m[3]), akhir)) / 86_400_000));
}
export const selisihHari = (a, b) => keHari(b) - keHari(a);

/** Label usia rekomendasi: "Lahir", "2 bulan", "18 bulan", "7 tahun". */
export function labelUsia(bulan, hari = 0) {
  if (!bulan && !hari) return 'Lahir';
  if (!bulan) return `${hari} hari`;
  if (bulan >= 24 && bulan % 12 === 0) return `${bulan / 12} tahun`;
  return `${bulan} bulan${hari ? ` ${hari} hari` : ''}`;
}

/** Usia dalam bulan penuh pada tanggal tertentu. */
export function usiaBulan(lahir, pada) {
  const a = RE_TGL.exec(lahir);
  const b = RE_TGL.exec(pada);
  let n = (Number(b[1]) - Number(a[1])) * 12 + (Number(b[2]) - Number(a[2]));
  if (Number(b[3]) < Number(a[3]) && tambahBulan(lahir, n) > pada) n -= 1;
  return Math.max(0, n);
}

const bool = (v) => v === true || v === 1 || v === '1' || v === 'true';

/** Slot yang berlaku untuk anak ini (aktif, syarat & pengaturan; antigen yang sudah pernah diberikan selalu ditampilkan). */
export function slotBerlaku(jadwal, { jenisKelamin, pengaturan = {}, antigenDiberikan = new Set() }) {
  const set = { ...PENGATURAN_BAWAAN, ...pengaturan };
  return jadwal
    .filter((j) => bool(j.aktif ?? 1))
    .filter((j) => {
      const pernah = antigenDiberikan.has(j.vaksin_kode);
      if (j.kategori === 'IDAI_OPSIONAL' && !bool(set.sertakan_idai) && !pernah) return false;
      if (j.kelompok === 'BIAS' && !bool(set.sertakan_bias) && !pernah) return false;
      if (j.syarat === 'ENDEMIS_JE' && !bool(set.je_endemis) && !pernah) return false;
      if (j.syarat === 'PEREMPUAN' && jenisKelamin !== 'P') return false;
      return true;
    })
    .sort((a, b) => (a.vaksin_kode === b.vaksin_kode ? a.dosis_ke - b.dosis_ke : Number(a.urutan ?? 0) - Number(b.urutan ?? 0)));
}

/**
 * Validasi dosis yang sudah diberikan (kronologis per antigen) & petakan ke slot.
 * @returns {{ perSlot: Map<string, object>, dosis: object[] }} dosis = salinan masukan + {valid, alasan[], peringatan[], slot_kode}
 */
export function validasiDosis({ tanggalLahir, dosis, slot }) {
  const lahir = keHari(tanggalLahir);
  const slotMap = new Map(slot.map((j) => [`${j.vaksin_kode}#${Number(j.dosis_ke)}`, j]));
  const urut = [...dosis]
    .filter((d) => d && d.vaksin_kode && d.tanggal)
    .map((d, i) => ({ ...d, _i: i, dosis_ke: Number(d.dosis_ke), tanggal: String(d.tanggal).slice(0, 10) }))
    .sort((a, b) => (a.tanggal === b.tanggal ? a.dosis_ke - b.dosis_ke : a.tanggal < b.tanggal ? -1 : 1));
  const sahTerakhir = new Map(); // antigen → dosis sah terakhir
  const hidupSah = []; // dosis vaksin hidup parenteral sah
  const perSlot = new Map();
  const hasil = [];
  for (const d of urut) {
    const j = slotMap.get(`${d.vaksin_kode}#${d.dosis_ke}`) ?? null;
    const alasan = [];
    const peringatan = [];
    const usia = keHari(d.tanggal) - lahir;
    if (usia < 0) alasan.push('Tanggal pemberian sebelum tanggal lahir');
    if (j) {
      if (usia >= 0 && usia < Number(j.usia_min_hari ?? 0)) alasan.push(`Diberikan terlalu dini: usia ${usia} hari, minimal ${j.usia_min_hari} hari`);
      const prev = sahTerakhir.get(d.vaksin_kode);
      if (prev && j.interval_min_hari != null) {
        const jarak = keHari(d.tanggal) - keHari(prev.tanggal);
        if (jarak < Number(j.interval_min_hari)) alasan.push(`Jarak dari ${prev.label ?? `dosis ${prev.dosis_ke}`} ${jarak} hari, minimal ${j.interval_min_hari} hari`);
      }
      if (j.usia_maks_hari != null && usia > Number(j.usia_maks_hari)) peringatan.push(`Melewati batas usia pemberian (${j.usia_maks_hari} hari)`);
      if (perSlot.has(j.kode)) alasan.push('Duplikat — dosis ini sudah tercatat sebelumnya');
    }
    if (HIDUP_PARENTERAL.includes(d.vaksin_kode)) {
      const bentrok = hidupSah.find((h) => h.vaksin_kode !== d.vaksin_kode && keHari(d.tanggal) - keHari(h.tanggal) > 0 && keHari(d.tanggal) - keHari(h.tanggal) < JARAK_VAKSIN_HIDUP);
      if (bentrok) alasan.push(`Vaksin hidup ${bentrok.vaksin_kode} diberikan ${keHari(d.tanggal) - keHari(bentrok.tanggal)} hari sebelumnya (harus hari yang sama atau ≥ ${JARAK_VAKSIN_HIDUP} hari)`);
    }
    const valid = alasan.length === 0;
    const r = { ...d, slot_kode: j?.kode ?? null, label: j?.label ?? `${d.vaksin_kode} dosis ${d.dosis_ke}`, usia_hari: usia, valid, alasan, peringatan };
    delete r._i;
    hasil.push(r);
    if (!j) continue; // di luar jadwal anak (mis. rabies, Td ibu hamil) — hanya dicatat
    const isi = perSlot.get(j.kode) ?? { sah: null, tidakSah: [] };
    if (valid) {
      isi.sah = r;
      sahTerakhir.set(d.vaksin_kode, r);
      if (HIDUP_PARENTERAL.includes(d.vaksin_kode)) hidupSah.push(r);
    } else isi.tidakSah.push(r);
    perSlot.set(j.kode, isi);
  }
  return { perSlot, dosis: hasil };
}

/**
 * Hitung status jadwal imunisasi seorang anak.
 * @param {{ tanggalLahir:string, jenisKelamin?:'L'|'P'|null, dosis?:Array<{vaksin_kode:string, dosis_ke:number, tanggal:string, sumber?:string, id?:number}>,
 *           jadwal?:object[], pengaturan?:object, hariIni:string }} p
 */
export function hitungJadwal({ tanggalLahir, jenisKelamin = null, dosis = [], jadwal = JADWAL_BAWAAN, pengaturan = {}, hariIni }) {
  if (!tanggalLahir) throw new Error('Tanggal lahir wajib');
  if (!hariIni) throw new Error('hariIni wajib');
  const lahirStr = String(tanggalLahir).slice(0, 10);
  const hari = keHari(hariIni);
  const lahir = keHari(lahirStr);
  const usiaHari = hari - lahir;
  const ub = usiaBulan(lahirStr, String(hariIni).slice(0, 10));
  const anak = usiaHari >= 0 && ub < USIA_MAKS_ANAK_TAHUN * 12;
  const antigenDiberikan = new Set(dosis.map((d) => d.vaksin_kode));
  const slot = slotBerlaku(jadwal, { jenisKelamin, pengaturan, antigenDiberikan });
  const { perSlot, dosis: dosisDinilai } = validasiDosis({ tanggalLahir: lahirStr, dosis, slot });

  // Proses per antigen sesuai urutan dosis (proyeksi berantai untuk imunisasi kejar).
  const perAntigen = new Map();
  for (const j of slot) {
    if (!perAntigen.has(j.vaksin_kode)) perAntigen.set(j.vaksin_kode, []);
    perAntigen.get(j.vaksin_kode).push(j);
  }
  const items = [];
  for (const [, daftar] of perAntigen) {
    daftar.sort((a, b) => a.dosis_ke - b.dosis_ke);
    const dosisSahTertinggi = Math.max(0, ...daftar.filter((j) => perSlot.get(j.kode)?.sah).map((j) => j.dosis_ke));
    let acuan = null; // { hari, dariSah:boolean } = tanggal dosis sebelumnya (sah) atau proyeksinya
    let menunggu = false; // ada dosis sebelumnya yang belum diberikan
    for (const j of daftar) {
      const isi = perSlot.get(j.kode);
      const rek = keHari(tambahBulan(lahirStr, Number(j.usia_rek_bulan ?? 0))) + Number(j.usia_rek_hari ?? 0);
      const batas = rek + Number(j.jendela_hari ?? 30);
      const maks = j.usia_maks_hari != null ? lahir + Number(j.usia_maks_hari) : null;
      const base = {
        jadwal_id: j.id ?? null,
        kode: j.kode,
        vaksin_kode: j.vaksin_kode,
        dosis_ke: Number(j.dosis_ke),
        label: j.label,
        kategori: j.kategori,
        kelompok: j.kelompok,
        syarat: j.syarat ?? 'SEMUA',
        usia_label: labelUsia(Number(j.usia_rek_bulan ?? 0), Number(j.usia_rek_hari ?? 0)),
        tgl_rekomendasi: dariHari(rek),
        tgl_batas: dariHari(batas),
        tgl_maks: maks != null ? dariHari(maks) : null,
        sumber_regulasi: j.sumber_regulasi ?? null,
        dosis_tidak_sah: (isi?.tidakSah ?? []).map((d) => ({ id: d.id ?? null, sumber: d.sumber ?? null, tanggal: d.tanggal, alasan: d.alasan })),
      };
      if (isi?.sah) {
        const d = isi.sah;
        items.push({
          ...base,
          status: STATUS.SELESAI,
          tgl_paling_awal: null,
          tgl_jatuh_tempo: null,
          dapat_diberi_sekarang: false,
          kejar: false,
          menunggu_dosis_sebelumnya: false,
          pemberian: { id: d.id ?? null, sumber: d.sumber ?? 'RS', tanggal: d.tanggal, usia_hari: d.usia_hari, tepat_waktu: keHari(d.tanggal) <= batas, peringatan: d.peringatan },
        });
        acuan = { hari: keHari(d.tanggal) };
        menunggu = false;
        continue;
      }
      // Belum ada dosis sah.
      let awal = lahir + Number(j.usia_min_hari ?? 0);
      if (acuan && j.interval_min_hari != null) awal = Math.max(awal, acuan.hari + Number(j.interval_min_hari));
      else if (acuan) awal = Math.max(awal, acuan.hari + 1);
      for (const t of isi?.tidakSah ?? []) awal = Math.max(awal, keHari(t.tanggal) + Number(j.interval_min_hari ?? JARAK_VAKSIN_HIDUP));
      const jatuhTempo = Math.max(rek, awal);
      let status;
      if (j.dosis_ke < dosisSahTertinggi) status = STATUS.TIDAK_TERCATAT;
      else if (maks != null && (hari > maks || awal > maks)) status = STATUS.LEWAT_USIA;
      else if (hari > batas) status = STATUS.TERLAMBAT;
      else if (hari >= jatuhTempo && !menunggu) status = STATUS.JATUH_TEMPO;
      else status = STATUS.AKAN_DATANG;
      const dapat = (status === STATUS.JATUH_TEMPO || status === STATUS.TERLAMBAT) && !menunggu && awal <= hari;
      items.push({
        ...base,
        status,
        tgl_paling_awal: dariHari(awal),
        tgl_jatuh_tempo: dariHari(jatuhTempo),
        dapat_diberi_sekarang: dapat,
        kejar: status === STATUS.TERLAMBAT || (status === STATUS.AKAN_DATANG && jatuhTempo > batas),
        menunggu_dosis_sebelumnya: menunggu,
        perlu_ulang: (isi?.tidakSah ?? []).length > 0,
        pemberian: null,
      });
      if (status === STATUS.TIDAK_TERCATAT || status === STATUS.LEWAT_USIA) continue; // tidak memblokir dosis berikutnya
      // Proyeksi: dosis ini diberikan pada tgl jatuh tempo (atau hari ini bila sudah lewat) → dasar interval dosis berikutnya.
      acuan = { hari: Math.max(jatuhTempo, hari) };
      menunggu = true;
    }
  }
  items.sort((a, b) => {
    const ja = slot.find((x) => x.kode === a.kode);
    const jb = slot.find((x) => x.kode === b.kode);
    const ra = keHari(a.tgl_rekomendasi);
    const rb = keHari(b.tgl_rekomendasi);
    return ra - rb || Number(ja?.urutan ?? 0) - Number(jb?.urutan ?? 0);
  });

  const ringkasan = Object.fromEntries(Object.values(STATUS).map((k) => [k, 0]));
  for (const it of items) ringkasan[it.status] += 1;

  const kelengkapan = (kelompok, bulan) => {
    const kel = items.filter((it) => it.kelompok === kelompok && it.kategori !== 'IDAI_OPSIONAL');
    const batasUsia = tambahBulan(lahirStr, bulan);
    const selesai = kel.filter((it) => it.status === STATUS.SELESAI);
    const kurang = kel.filter((it) => it.status !== STATUS.SELESAI).map((it) => ({ kode: it.kode, label: it.label, status: it.status }));
    const terakhir = selesai.reduce((m, it) => (it.pemberian.tanggal > m ? it.pemberian.tanggal : m), '');
    let status;
    if (!kel.length) status = 'TIDAK_ADA';
    else if (!kurang.length) status = terakhir < batasUsia ? 'LENGKAP' : 'LENGKAP_TERLAMBAT';
    else status = String(hariIni).slice(0, 10) < batasUsia ? 'DALAM_PROSES' : 'BELUM_LENGKAP';
    return { status, batas_usia: batasUsia, jumlah: kel.length, selesai: selesai.length, kurang, tanggal_lengkap: kurang.length ? null : terakhir || null };
  };

  const kejar = items
    .filter((it) => it.kejar && it.status !== STATUS.LEWAT_USIA)
    .map((it) => ({ kode: it.kode, label: it.label, status: it.status, dapat_diberi_sekarang: it.dapat_diberi_sekarang, tgl_paling_awal: it.tgl_paling_awal, menunggu_dosis_sebelumnya: it.menunggu_dosis_sebelumnya }))
    .sort((a, b) => (a.tgl_paling_awal < b.tgl_paling_awal ? -1 : a.tgl_paling_awal > b.tgl_paling_awal ? 1 : 0));

  return {
    tanggal_lahir: lahirStr,
    hari_ini: String(hariIni).slice(0, 10),
    usia_hari: usiaHari,
    usia_bulan: ub,
    anak,
    pengaturan: { ...PENGATURAN_BAWAAN, ...pengaturan },
    items,
    ringkasan,
    idl: kelengkapan('DASAR', 12),
    baduta: kelengkapan('BADUTA', 24),
    kejar,
    dosis_tidak_sah: dosisDinilai.filter((d) => !d.valid).map((d) => ({ id: d.id ?? null, sumber: d.sumber ?? null, vaksin_kode: d.vaksin_kode, dosis_ke: d.dosis_ke, tanggal: d.tanggal, label: d.label, alasan: d.alasan })),
    di_luar_jadwal: dosisDinilai.filter((d) => !d.slot_kode).map((d) => ({ id: d.id ?? null, sumber: d.sumber ?? null, vaksin_kode: d.vaksin_kode, dosis_ke: d.dosis_ke, tanggal: d.tanggal })),
  };
}

/** Dosis yang dapat diberikan pada tanggal `hariIni` (untuk daftar kerja). */
export const dosisSiapDiberi = (hasil) => hasil.items.filter((it) => it.dapat_diberi_sekarang);

/**
 * Pilih slot yang perlu diingatkan.
 *  - JATUH_TEMPO: slot belum diberikan dengan tgl_jatuh_tempo dalam [hariIni, hariIni + hariSebelum]
 *  - TERLAMBAT  : slot TERLAMBAT yang dapat diberikan sekarang, batas tepat waktunya ≤ 60 hari lalu
 *                 (tidak mengirimi anak yang sudah lama sekali tertinggal setiap hari) — sekali per tgl_batas
 * Hanya imunisasi WAJIB_NASIONAL (+ IDAI bila disertakan) di luar BIAS (BIAS diberikan di sekolah).
 * @returns {Array<{ jenis:'JATUH_TEMPO'|'TERLAMBAT', tanggal:string, label:string[] }>} dikelompokkan per tanggal
 */
export function pilihPengingat(hasil, { hariIni, hariSebelum = 3, terlambat = true, maksHariTerlambat = 60 } = {}) {
  const h = keHari(hariIni);
  const grup = new Map();
  const tambah = (jenis, tanggal, label) => {
    const k = `${jenis}#${tanggal}`;
    if (!grup.has(k)) grup.set(k, { jenis, tanggal, label: [] });
    grup.get(k).label.push(label);
  };
  for (const it of hasil.items) {
    if (it.kelompok === 'BIAS') continue;
    if (it.status === STATUS.JATUH_TEMPO || (it.status === STATUS.AKAN_DATANG && !it.menunggu_dosis_sebelumnya)) {
      const jt = keHari(it.tgl_jatuh_tempo);
      if (jt >= h && jt <= h + hariSebelum) tambah('JATUH_TEMPO', it.tgl_jatuh_tempo, it.label);
    } else if (terlambat && it.status === STATUS.TERLAMBAT && it.dapat_diberi_sekarang) {
      const b = keHari(it.tgl_batas);
      if (h - b <= maksHariTerlambat) tambah('TERLAMBAT', it.tgl_batas, it.label);
    }
  }
  return [...grup.values()].sort((a, b) => (a.tanggal < b.tanggal ? -1 : 1));
}
