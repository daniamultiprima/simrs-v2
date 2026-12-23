/**
 * CDSS OBAT (Clinical Decision Support) — pemeriksaan keamanan resep.
 *
 * Memeriksa setiap resep terhadap:
 *   1. ALERGI      — riwayat alergi pasien vs nama / zat aktif / kelas terapi obat
 *   2. INTERAKSI   — pasangan zat aktif di tabel cdss_interaksi (dalam resep baru
 *                    + obat aktif kunjungan 7 hari terakhir)
 *   3. DUPLIKASI   — dua obat dengan zat sama / kelas terapi sama
 *   4. DOSIS MAKS  — dosis per kali & per hari (dari signa × kekuatan) vs cdss_dosis;
 *                    anak: mg/kg/hari bila berat badan terakhir tercatat
 *
 * Level: INFO < PERINGATAN < MAYOR < KONTRAINDIKASI.
 * KONTRAINDIKASI memblokir resep, dan tetap bisa dilanjutkan dengan ALASAN override (dicatat di
 * cdss_override). Kebijakan KFT (farmasi_kebijakan.cdss_tahan_dosis_maks, bawaan AKTIF): peringatan
 * DOSIS MELEBIHI MAKSIMUM (MAYOR, kode DOSIS_MAKS_*) juga ditahan server (409 DOSIS_MELEBIHI_MAKS)
 * sampai dokter menuliskan alasan klinis — lihat farmasi/resep.service.js#createResep.
 * Keputusan klinis tetap di dokter.
 *
 * ⚠️ Data aturan (interaksi, dosis maksimum, kelas terapi) WAJIB ditinjau
 * apoteker & Komite Farmasi dan Terapi. CDSS adalah alat bantu, bukan pengganti
 * telaah farmasi.
 */
import { query } from '../../db/pool.js';
import { kekuatanMg, parseSigna } from '../emar/signa.js';
import { hitungUmur } from '../../utils/date.js';
import { cekAlergiObat } from '../alergi/alergi.rules.js';
import { alergiBerlakuPasien, reaksiSilang } from '../alergi/alergi.service.js';

// Sinonim nama zat (Inggris / Indonesia / nama dagang umum) → bentuk baku di tabel aturan.
const SINONIM = {
  acetaminophen: 'paracetamol', asetaminofen: 'paracetamol', parasetamol: 'paracetamol',
  aspirin: 'asam asetilsalisilat', asetosal: 'asam asetilsalisilat', 'acetylsalicylic acid': 'asam asetilsalisilat',
  amoksisilin: 'amoxicillin', amoxicilin: 'amoxicillin',
  'co-trimoxazole': 'kotrimoksazol', cotrimoxazole: 'kotrimoksazol', kotrimoksazole: 'kotrimoksazol', 'sulfametoksazol trimetoprim': 'kotrimoksazol',
  captopril: 'kaptopril', clarithromycin: 'klaritromisin', erythromycin: 'eritromisin', azithromycin: 'azitromisin',
  methotrexate: 'metotreksat', 'diclofenac sodium': 'natrium diklofenak', diclofenac: 'natrium diklofenak', diklofenak: 'natrium diklofenak', 'kalium diklofenak': 'natrium diklofenak',
  ketorolac: 'ketorolak', metoclopramide: 'metoklopramid', lithium: 'litium', theophylline: 'teofilin',
  levofloxacin: 'levofloksasin', ciprofloksasin: 'ciprofloxacin', fluconazole: 'flukonazol', itraconazole: 'itrakonazol',
  spironolactone: 'spironolakton', omeprazole: 'omeprazol', esomeprazole: 'esomeprazol', amlodipine: 'amlodipin',
  simvastatine: 'simvastatin', 'mefenamic acid': 'asam mefenamat', meloxicam: 'meloksikam', glibenclamide: 'glibenklamid',
  furosemide: 'furosemid', allopurinol: 'allopurinol', colchicine: 'kolkisin', ondansetrone: 'ondansetron',
  cetirizin: 'cetirizine', loratadine: 'loratadin', phenytoin: 'fenitoin', carbamazepine: 'karbamazepin',
  rifampicin: 'rifampisin', digoxin: 'digoksin', 'isosorbide dinitrate': 'isosorbid dinitrat', nitroglycerin: 'nitrogliserin',
  fluoxetine: 'fluoksetin', sertraline: 'sertralin', selegiline: 'selegilin', haloperidole: 'haloperidol',
  'potassium chloride': 'kalium klorida', kcl: 'kalium klorida', enoxaparin: 'enoksaparin', azathioprine: 'azatioprin',
  mercaptopurine: 'merkaptopurin', hydrochlorothiazide: 'hidroklorotiazid', hctz: 'hidroklorotiazid',
  'aluminium hydroxide': 'aluminium hidroksida', antasida: 'aluminium hidroksida',
};

// Kata garam/bentuk yang dibuang sebelum dicocokkan.
const GARAM = /\b(hcl|hydrochloride|hidroklorida|besilat|besylate|maleat|maleate|natrium suksinat|sodium succinate|trihidrat|trihydrate|monohidrat|dihidrat|sulfat|sulfate|mesilat|tartrat|fosfat|phosphate|kalsium)\b/g;

/** Normalisasi satu nama zat → bentuk baku untuk perbandingan. */
export function normZat(s) {
  let t = String(s ?? '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(GARAM, ' ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (SINONIM[t]) t = SINONIM[t];
  return t;
}

/** Pecah nama generik kombinasi ("Paracetamol + Kafein") menjadi daftar zat baku. */
export function zatDari(barang) {
  const src = barang.nama_generik || barang.nama || '';
  return [...new Set(String(src).split(/\+|,|\/|\bdan\b|&/i).map(normZat).filter(Boolean))];
}

/** Parse kekuatan sediaan (dipindah ke emar/signa.js agar dipakai bersama eMAR/UDD; diekspor ulang di sini). */
export { kekuatanMg };

const LEVEL_RANK = { INFO: 0, PERINGATAN: 1, MAYOR: 2, KONTRAINDIKASI: 3 };
const fmtMg = (n) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(Number(n));

/** Kode peringatan dosis melebihi batas maksimum (per kali / per hari / anak per kg). */
export const KODE_DOSIS_MAKS = ['DOSIS_MAKS_SEKALI', 'DOSIS_MAKS_HARIAN', 'DOSIS_MAKS_ANAK'];
/** Peringatan DOSIS MELEBIHI MAKSIMUM saja (bukan INFO "catat berat badan", bukan peringatan MAYOR lain). */
export const dosisMelebihiMaks = (peringatan) => (peringatan ?? []).filter((p) => p.jenis === 'DOSIS' && KODE_DOSIS_MAKS.includes(p.kode));
const mapInteraksiLevel = (l) => (l === 'KONTRAINDIKASI' ? 'KONTRAINDIKASI' : l === 'MAYOR' ? 'MAYOR' : l === 'MODERAT' ? 'PERINGATAN' : 'INFO');

/** Muat aturan (cache 60 detik — jarang berubah, sering dibaca). */
let cache = null;
let cacheAt = 0;
export function invalidateRules() {
  cache = null;
}
async function rules() {
  if (cache && Date.now() - cacheAt < 60_000) return cache;
  const [interaksi, dosis] = await Promise.all([
    query('SELECT zat_a, zat_b, level, keterangan, rekomendasi FROM cdss_interaksi WHERE aktif = 1'),
    query('SELECT zat, maks_sekali_mg, maks_harian_mg, anak_maks_mg_kg_hari, keterangan FROM cdss_dosis WHERE aktif = 1'),
  ]);
  // Kunci selalu urut alfabet SETELAH normalisasi agar pencarian konsisten.
  const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const interMap = new Map(interaksi.map((r) => [pairKey(normZat(r.zat_a), normZat(r.zat_b)), r]));
  const dosisMap = new Map(dosis.map((r) => [normZat(r.zat), r]));
  cache = { interMap, dosisMap };
  cacheAt = Date.now();
  return cache;
}

/**
 * Periksa resep.
 * @param {{ items: { barang_id:number, qty?:number, signa?:string, racikan_grup?:string|null }[], kunjunganId?: number|null, pasien?: { id?:number, alergi?:string|null, tanggal_lahir?:string } , beratBadanKg?: number|null }} input
 * @returns {Promise<{ peringatan: Array<{ level:string, jenis:string, pesan:string, rekomendasi?:string|null, barang:string[] }>, blokir:boolean }>}
 */
export async function cekResep({ items, kunjunganId = null, pasien = null, beratBadanKg = null }, conn) {
  const ids = [...new Set(items.map((i) => Number(i.barang_id)).filter(Boolean))];
  if (!ids.length) return { peringatan: [], blokir: false };
  const barangRows = await query('SELECT id, nama, nama_generik, kekuatan, kelas_terapi, jenis, kfa_kode, atc_kode, kelas_alergi FROM barang WHERE id IN (?)', [ids], conn);
  const barangMap = new Map(barangRows.map((b) => [b.id, b]));

  // Obat aktif kunjungan ini (resep 7 hari terakhir yang tidak batal).
  let aktif = [];
  if (kunjunganId) {
    aktif = await query(
      `SELECT DISTINCT b.id, b.nama, b.nama_generik, b.kekuatan, b.kelas_terapi, b.jenis
         FROM resep r JOIN resep_item ri ON ri.resep_id = r.id JOIN barang b ON b.id = ri.barang_id
        WHERE r.kunjungan_id = ? AND r.status <> 'BATAL' AND r.waktu_resep >= NOW() - INTERVAL 7 DAY`,
      [kunjunganId],
      conn,
    );
  }

  const { interMap, dosisMap } = await rules();
  const peringatan = [];
  const add = (p) => peringatan.push(p);

  const baru = items.map((i) => ({ ...i, b: barangMap.get(Number(i.barang_id)) })).filter((i) => i.b && (i.b.jenis ?? 'OBAT') === 'OBAT');
  const semua = [...baru.map((i) => ({ b: i.b, sumber: 'baru' })), ...aktif.filter((a) => !ids.includes(a.id)).map((b) => ({ b, sumber: 'aktif' }))];

  // ---- 1. Alergi ----------------------------------------------------------------
  // Terstruktur (pasien_alergi, migrasi 650): zat sama / golongan ATC / satu kelas / reaksi silang.
  // Teks bebas lama hanya dipakai bila pasien belum punya baris alergi terstruktur yang berlaku.
  const alergiStruktur = pasien?.id ? await alergiBerlakuPasien(pasien.id, conn) : [];
  const sudahAlergi = new Set();
  if (alergiStruktur.length) {
    for (const p of cekAlergiObat(alergiStruktur, baru.map((i) => i.b), await reaksiSilang(conn))) {
      add(p);
      for (const n of p.barang ?? []) sudahAlergi.add(n);
    }
  }
  // Baris terstruktur TANPA kode/kelas/obat (mis. dari teks bebas "Penisilin (sesak)" yang tidak cocok referensi)
  // tidak bisa dicocokkan per golongan oleh cekAlergiObat → tetap dicocokkan heuristik teks di bawah (nama/zat/
  // kelas terapi) agar alergi golongan (penisilin → amoksisilin) tidak lolos.
  const tanpaKode = alergiStruktur.filter((a) => ['OBAT', 'BIOLOGIS'].includes(a.kategori) && !a.kode && !a.kelas_silang && !a.barang_id).map((a) => a.nama_zat);
  const alergiTeks = (alergiStruktur.length ? tanpaKode.join(', ') : String(pasien?.alergi ?? '')).toLowerCase();
  if (alergiTeks.trim() && !/^(tidak ada|-|tidak|nihil|none)$/.test(alergiTeks.trim())) {
    const kata = alergiTeks.split(/[,;/]|\bdan\b/).map((s) => normZat(s)).filter((s) => s.length >= 3);
    for (const { b } of baru) {
      if (sudahAlergi.has(b.nama)) continue; // sudah diperingatkan dari data terstruktur
      const zat = zatDari(b);
      const kelas = `${b.kelas_terapi ?? ''} ${b.kelas_alergi ?? ''}`.trim().toLowerCase();
      const nama = b.nama.toLowerCase();
      // `k.includes(z)` hanya untuk nama zat ≥ 3 huruf — zat pendek ("b1", "d3") tidak boleh
      // memicu peringatan alergi palsu hanya karena hurufnya ada di teks alergi.
      const hit = kata.find((k) => zat.some((z) => z.includes(k) || (z.length >= 3 && k.includes(z))) || nama.includes(k) || (kelas && kelas.includes(k)));
      if (hit) add({ level: 'KONTRAINDIKASI', jenis: 'ALERGI', pesan: `Pasien alergi "${hit}" — ${b.nama} (${b.kelas_terapi ?? b.nama_generik ?? b.nama})`, rekomendasi: 'Pilih obat dari golongan lain', barang: [b.nama] });
    }
  }

  // ---- 2. Interaksi ------------------------------------------------------------------
  const seenPair = new Set();
  for (let i = 0; i < semua.length; i++) {
    for (let j = i + 1; j < semua.length; j++) {
      if (semua[i].sumber === 'aktif' && semua[j].sumber === 'aktif') continue; // hanya pasangan yang melibatkan obat baru
      for (const za of zatDari(semua[i].b)) {
        for (const zb of zatDari(semua[j].b)) {
          if (za === zb) continue;
          const key = za < zb ? `${za}|${zb}` : `${zb}|${za}`;
          const r = interMap.get(key);
          if (!r || seenPair.has(key)) continue;
          seenPair.add(key);
          add({
            level: mapInteraksiLevel(r.level),
            jenis: 'INTERAKSI',
            pesan: `Interaksi ${r.level.toLowerCase()}: ${semua[i].b.nama} + ${semua[j].b.nama}${semua[j].sumber === 'aktif' || semua[i].sumber === 'aktif' ? ' (obat yang sedang diberikan)' : ''} — ${r.keterangan}`,
            rekomendasi: r.rekomendasi,
            barang: [semua[i].b.nama, semua[j].b.nama],
          });
        }
      }
    }
  }

  // ---- 3. Duplikasi (zat sama / kelas terapi sama) ------------------------------------
  const seenDup = new Set();
  for (let i = 0; i < semua.length; i++) {
    for (let j = i + 1; j < semua.length; j++) {
      const a = semua[i].b;
      const c = semua[j].b;
      if (a.id === c.id && semua[i].sumber === semua[j].sumber) continue;
      if (semua[i].sumber === 'aktif' && semua[j].sumber === 'aktif') continue;
      const zatSama = zatDari(a).some((z) => zatDari(c).includes(z));
      const kelasSama = a.kelas_terapi && c.kelas_terapi && a.kelas_terapi.toLowerCase() === c.kelas_terapi.toLowerCase();
      if (!zatSama && !kelasSama) continue;
      const key = [a.id, c.id].sort().join('|');
      if (seenDup.has(key)) continue;
      seenDup.add(key);
      add({
        level: zatSama ? 'MAYOR' : 'PERINGATAN',
        jenis: 'DUPLIKASI',
        pesan: zatSama ? `Duplikasi zat aktif: ${a.nama} & ${c.nama}` : `Duplikasi kelas terapi "${a.kelas_terapi}": ${a.nama} & ${c.nama}`,
        rekomendasi: 'Pastikan memang disengaja; hentikan salah satu bila tidak',
        barang: [a.nama, c.nama],
      });
    }
  }

  // ---- 4. Dosis maksimum ---------------------------------------------------------
  const umurTahun = pasien?.tanggal_lahir ? hitungUmur(pasien.tanggal_lahir).tahun : null;
  for (const it of baru) {
    if (it.racikan_grup) continue; // dosis racikan dihitung apoteker saat telaah
    const zats = zatDari(it.b);
    if (zats.length !== 1) continue; // kombinasi: tidak dihitung otomatis
    const aturan = dosisMap.get(zats[0]);
    const mg = kekuatanMg(it.b.kekuatan);
    const sg = parseSigna(it.signa);
    if (!aturan || !sg.perHari) continue;
    // Takaran tertulis ("1x4 mg") = mg per kali; jumlah sediaan ("3x1 tab") × kekuatan. Takaran volume/IU tanpa
    // konsentrasi pasti tidak dihitung — lebih baik tidak menahan daripada peringatan palsu yang memblokir resep.
    const perDosis = sg.dosisMg ?? (sg.satuanDosis || !mg ? null : (sg.jumlahPerDosis ?? 1) * mg);
    if (!perDosis) continue;
    const perHari = perDosis * sg.perHari;
    const anak = umurTahun != null && umurTahun < 12;
    if (anak && aturan.anak_maks_mg_kg_hari && beratBadanKg) {
      const batas = Number(aturan.anak_maks_mg_kg_hari) * beratBadanKg;
      if (perHari > batas) add({ level: 'MAYOR', jenis: 'DOSIS', kode: 'DOSIS_MAKS_ANAK', pesan: `Dosis ${it.b.nama} ${fmtMg(perHari)} mg/hari melebihi batas anak ${fmtMg(Math.round(batas))} mg/hari (${fmtMg(aturan.anak_maks_mg_kg_hari)} mg/kg × ${fmtMg(beratBadanKg)} kg)`, rekomendasi: aturan.keterangan, barang: [it.b.nama], dosis: { per: 'HARI', diresepkan_mg: perHari, batas_mg: Math.round(batas) } });
      continue;
    }
    if (aturan.maks_sekali_mg && perDosis > Number(aturan.maks_sekali_mg)) {
      add({ level: 'MAYOR', jenis: 'DOSIS', kode: 'DOSIS_MAKS_SEKALI', pesan: `Dosis sekali ${it.b.nama} ${fmtMg(perDosis)} mg melebihi maksimum ${fmtMg(aturan.maks_sekali_mg)} mg`, rekomendasi: aturan.keterangan, barang: [it.b.nama], dosis: { per: 'KALI', diresepkan_mg: perDosis, batas_mg: Number(aturan.maks_sekali_mg) } });
    }
    if (aturan.maks_harian_mg && perHari > Number(aturan.maks_harian_mg)) {
      add({ level: 'MAYOR', jenis: 'DOSIS', kode: 'DOSIS_MAKS_HARIAN', pesan: `Dosis harian ${it.b.nama} ${fmtMg(perHari)} mg melebihi maksimum ${fmtMg(aturan.maks_harian_mg)} mg/hari`, rekomendasi: aturan.keterangan, barang: [it.b.nama], dosis: { per: 'HARI', diresepkan_mg: perHari, batas_mg: Number(aturan.maks_harian_mg) } });
    }
    if (anak && !beratBadanKg && aturan.anak_maks_mg_kg_hari) {
      add({ level: 'INFO', jenis: 'DOSIS', pesan: `Pasien anak: catat berat badan agar dosis ${it.b.nama} per kg dapat diperiksa`, barang: [it.b.nama] });
    }
  }

  peringatan.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level]);
  return { peringatan, blokir: peringatan.some((p) => p.level === 'KONTRAINDIKASI') };
}

/** Berat badan terakhir (kg) pasien kunjungan ini — untuk dosis anak. */
export async function beratBadanTerakhir(kunjunganId, conn) {
  const [r] = await query('SELECT berat_badan FROM tanda_vital WHERE kunjungan_id = ? AND berat_badan IS NOT NULL AND deleted_at IS NULL ORDER BY waktu DESC LIMIT 1', [kunjunganId], conn);
  return r?.berat_badan ? Number(r.berat_badan) : null;
}

/** Catat override peringatan oleh dokter. */
export async function catatOverride(conn, { kunjunganId, resepId, penggunaId, peringatan, alasan }) {
  await query('INSERT INTO cdss_override (kunjungan_id, resep_id, pengguna_id, peringatan, alasan) VALUES (?, ?, ?, ?, ?)', [kunjunganId ?? null, resepId ?? null, penggunaId, JSON.stringify(peringatan), String(alasan).slice(0, 255)], conn);
}
