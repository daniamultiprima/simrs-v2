/**
 * ATURAN SKRINING PERKEMBANGAN SDIDTK (fungsi murni, tanpa database).
 *
 * Dasar: Permenkes 66/2014 tentang Pemantauan Pertumbuhan, Perkembangan, dan Gangguan Tumbuh Kembang Anak,
 * Lampiran (salinan https://platform.who.int/docs/default-source/mca-documents/policy-documents/law/
 * idn-ch-14-03-law-2014-ind-moh-regulation-66-2014---monitoring-of-growth--development--and-disorder-of-child-growth.pdf):
 *  - KPSP (hlm. 168–193): jadwal 3, 6, 9, 12, 15, 18, 21, 24, 30, 36, 42, 48, 54, 60, 66, 72 bulan; umur dibulatkan
 *    (sisa ≥ 16 hari → +1 bulan); umur bukan jadwal → KPSP umur skrining terdekat yang LEBIH MUDA.
 *    Jumlah "Ya" 9–10 sesuai (S) · 7–8 meragukan (M) · ≤ 6 kemungkinan penyimpangan (P);
 *    KPSP ulang 2 minggu kemudian tetap 7–8 → kemungkinan penyimpangan (P). "Tidak" dirinci per domain.
 *  - TDD (hlm. 194–200): instrumen per umur (0–6, 6–9, 9–12, 12–24 bln, 2–3 th, > 3 th); ≥ 1 "Tidak" → kemungkinan
 *    gangguan pendengaran. Jadwal tiap 3 bulan (< 12 bln) & tiap 6 bulan (≥ 12 bln).
 *  - TDL (hlm. 195–197): 36–72 bln, poster "E" jarak 3 m; tidak dapat melihat sampai baris ke-3 → kemungkinan gangguan
 *    daya lihat (dicatat per mata: kanan/kiri/keduanya).
 *  - KMME (hlm. 201–204): 36–72 bln, 12 pertanyaan; 1 "Ya" → konseling & evaluasi 3 bulan; ≥ 2 "Ya" → rujuk.
 *  - CHAT (hlm. 204–207): 18–36 bln, 9 pertanyaan (A) + 5 pengamatan (B). Risiko tinggi autis: "Tidak" pada A5, A7, B2,
 *    B3, B4 · risiko rendah: "Tidak" pada A7 dan B4 · kemungkinan gangguan perkembangan lain: ≥ 3 "Tidak" pada
 *    A1–A4, A6, A8–A9, B1, B5 · selain itu normal. CATATAN: Permenkes 66/2014 memakai CHAT, bukan M-CHAT(-R/F).
 *  - GPPH (hlm. 207–209): ≥ 36 bln, Abbreviated Conners Rating Scale 10 butir bernilai 0–3; total ≥ 13 → kemungkinan GPPH.
 */

export const JENIS = ['KPSP', 'TDD', 'TDL', 'KMME', 'CHAT', 'GPPH'];
export const JENIS_LABEL = {
  KPSP: 'KPSP — Kuesioner Pra Skrining Perkembangan',
  TDD: 'TDD — Tes Daya Dengar',
  TDL: 'TDL — Tes Daya Lihat',
  KMME: 'KMME — Kuesioner Masalah Mental Emosional',
  CHAT: 'CHAT — Checklist for Autism in Toddlers',
  GPPH: 'GPPH — Abbreviated Conners Rating Scale',
};
export const DOMAIN = { GERAK_KASAR: 'Gerak kasar', GERAK_HALUS: 'Gerak halus', BICARA_BAHASA: 'Bicara & bahasa', SOSIALISASI_KEMANDIRIAN: 'Sosialisasi & kemandirian' };
export const JADWAL_KPSP = [3, 6, 9, 12, 15, 18, 21, 24, 30, 36, 42, 48, 54, 60, 66, 72];
export const KELOMPOK_TDD = [
  { kode: '0-6', label: 'Umur 0–6 bulan', min: 0, max: 6 },
  { kode: '6-9', label: 'Umur 6–9 bulan', min: 6, max: 9 },
  { kode: '9-12', label: 'Umur 9–12 bulan', min: 9, max: 12 },
  { kode: '12-24', label: 'Umur 12–24 bulan', min: 12, max: 24 },
  { kode: '24-36', label: 'Umur 2–3 tahun', min: 24, max: 36 },
  { kode: '36+', label: 'Umur lebih dari 3 tahun', min: 36, max: 73 },
];
/** Rentang umur (bulan, inklusif) tiap instrumen. */
export const UMUR_INSTRUMEN = { KPSP: [3, 72], TDD: [0, 72], TDL: [36, 72], KMME: [36, 72], CHAT: [18, 36], GPPH: [36, 216] };
const CHAT_TINGGI = ['A5', 'A7', 'B2', 'B3', 'B4'];
const CHAT_RENDAH = ['A7', 'B4'];
const CHAT_LAIN = ['A1', 'A2', 'A3', 'A4', 'A6', 'A8', 'A9', 'B1', 'B5'];
export const KODE_CHAT = [...Array.from({ length: 9 }, (_, i) => `A${i + 1}`), ...Array.from({ length: 5 }, (_, i) => `B${i + 1}`)];
export const BATAS_GPPH = 13;

/** Label & warna hasil (UI/CSV). */
export const HASIL = {
  SESUAI: { label: 'Sesuai umur (S)', tone: 'success' },
  MERAGUKAN: { label: 'Meragukan (M)', tone: 'warning' },
  PENYIMPANGAN: { label: 'Kemungkinan penyimpangan (P)', tone: 'danger' },
  NORMAL: { label: 'Normal', tone: 'success' },
  KEMUNGKINAN_GANGGUAN: { label: 'Kemungkinan gangguan', tone: 'danger' },
  KEMUNGKINAN_MASALAH: { label: 'Kemungkinan masalah mental emosional (1 jawaban Ya)', tone: 'warning' },
  KEMUNGKINAN_MASALAH_RUJUK: { label: 'Kemungkinan masalah mental emosional (≥ 2 jawaban Ya)', tone: 'danger' },
  RISIKO_TINGGI: { label: 'Risiko tinggi autis', tone: 'danger' },
  RISIKO_RENDAH: { label: 'Risiko rendah autis', tone: 'warning' },
  GANGGUAN_LAIN: { label: 'Kemungkinan gangguan perkembangan lain', tone: 'warning' },
  KEMUNGKINAN_GPPH: { label: 'Kemungkinan GPPH', tone: 'danger' },
  BUKAN_GPPH: { label: 'Bukan GPPH', tone: 'success' },
};

/** Saran tindak lanjut (diringkas dari bagian "Intervensi" tiap instrumen Permenkes 66/2014). */
export const SARAN = {
  SESUAI: 'Beri pujian, teruskan pola asuh & stimulasi sesuai umur; skrining rutin KPSP tiap 3 bulan (< 24 bln) / 6 bulan (24–72 bln).',
  MERAGUKAN: 'Ajari stimulasi lebih sering, periksa kemungkinan penyakit penyebab; ulangi KPSP 2 minggu kemudian dengan daftar sesuai umur.',
  PENYIMPANGAN: 'Rujuk ke rumah sakit dengan menuliskan jenis & jumlah penyimpangan (gerak kasar, gerak halus, bicara & bahasa, sosialisasi & kemandirian).',
  'TDD.KEMUNGKINAN_GANGGUAN': 'Kemungkinan gangguan pendengaran: tindak lanjut sesuai pedoman; rujuk ke rumah sakit bila tidak dapat ditanggulangi.',
  'TDL.KEMUNGKINAN_GANGGUAN': 'Minta datang untuk pemeriksaan ulang; bila tetap tidak dapat melihat baris yang sama, rujuk ke rumah sakit dengan menuliskan mata yang terganggu.',
  KEMUNGKINAN_MASALAH: 'Konseling orang tua (pedoman pola asuh); evaluasi 3 bulan — bila tidak ada perubahan rujuk ke RS dengan fasilitas kesehatan jiwa/tumbuh kembang anak.',
  KEMUNGKINAN_MASALAH_RUJUK: 'Rujuk ke RS dengan fasilitas kesehatan jiwa/tumbuh kembang anak, sertakan jumlah & jenis masalah mental emosional.',
  RISIKO_TINGGI: 'Rujuk ke RS dengan fasilitas kesehatan jiwa/tumbuh kembang anak.',
  RISIKO_RENDAH: 'Rujuk ke RS dengan fasilitas kesehatan jiwa/tumbuh kembang anak.',
  GANGGUAN_LAIN: 'Rujuk ke RS dengan fasilitas kesehatan jiwa/tumbuh kembang anak.',
  KEMUNGKINAN_GPPH: 'Rujuk ke RS dengan fasilitas kesehatan jiwa/tumbuh kembang anak untuk konsultasi lebih lanjut.',
  BUKAN_GPPH: 'Bila ragu-ragu, jadwalkan pemeriksaan ulang 1 bulan kemudian dengan bertanya kepada orang-orang terdekat anak.',
};

/** Umur bulan KPSP: bulan penuh + 1 bila sisa hari ≥ 16 (contoh Permenkes: 3 bln 16 hari → 4 bln). */
export function umurBulanKpsp(tanggalLahir, tanggal) {
  const [ly, lm, ld] = String(tanggalLahir).slice(0, 10).split('-').map(Number);
  const [uy, um, ud] = String(tanggal).slice(0, 10).split('-').map(Number);
  if (![ly, lm, ld, uy, um, ud].every(Number.isFinite)) return null;
  let bulan = (uy - ly) * 12 + (um - lm);
  if (ud < ld) bulan -= 1;
  if (bulan < 0) return null;
  // Tanggal "jatuh bulan" terakhir (hari lahir dijepit ke akhir bulan bila perlu).
  const ay = ly + Math.floor((lm - 1 + bulan) / 12);
  const am = ((lm - 1 + bulan) % 12) + 1;
  const hariMaks = new Date(Date.UTC(ay, am, 0)).getUTCDate();
  const anchor = Date.UTC(ay, am - 1, Math.min(ld, hariMaks));
  const sisa = Math.round((Date.UTC(uy, um - 1, ud) - anchor) / 86_400_000);
  return sisa >= 16 ? bulan + 1 : bulan;
}

/** Kelompok KPSP: umur jadwal terdekat yang ≤ umur (null bila < 3 atau > 72 bulan). */
export function kelompokKpsp(bulan) {
  if (bulan === null || bulan < 3 || bulan > 72) return null;
  return [...JADWAL_KPSP].reverse().find((j) => j <= bulan);
}

export const kelompokTdd = (bulan) => (bulan === null || bulan < 0 || bulan > 72 ? null : KELOMPOK_TDD.find((k) => bulan >= k.min && bulan < k.max)?.kode ?? null);

/** Kelompok instrumen untuk umur (bulan) — '-' untuk instrumen tanpa pembagian umur. */
export function kelompokInstrumen(jenis, bulan, bulanKpsp = bulan) {
  if (jenis === 'KPSP') {
    const k = kelompokKpsp(bulanKpsp);
    return k === undefined || k === null ? null : String(k);
  }
  if (jenis === 'TDD') return kelompokTdd(bulan);
  return '-';
}

/** Pesan galat bila umur di luar rentang instrumen, atau null. */
export function cekUmur(jenis, bulan) {
  const r = UMUR_INSTRUMEN[jenis];
  if (!r) return 'Jenis skrining tidak dikenal';
  if (bulan === null || bulan === undefined) return 'Umur anak tidak diketahui (tanggal lahir belum diisi)';
  if (bulan < r[0] || bulan > r[1]) return `${jenis} untuk umur ${r[0]}–${r[1]} bulan (umur anak ${bulan} bulan)`;
  return null;
}

/** Instrumen yang berlaku untuk umur (bulan) — untuk saran di layar. */
export function instrumenBerlaku(bulan, bulanKpsp = bulan) {
  return JENIS.filter((j) => !cekUmur(j, j === 'KPSP' ? bulanKpsp : bulan)).map((j) => ({ jenis: j, label: JENIS_LABEL[j], kelompok: kelompokInstrumen(j, bulan, bulanKpsp) }));
}

const ya = (v) => v === true || v === 1 || v === '1' || v === 'YA' || v === 'Y';
const tidak = (v) => v === false || v === 0 || v === '0' || v === 'TIDAK' || v === 'T';

/**
 * Nilai satu skrining.
 * @param {string} jenis
 * @param {{ jawaban: Record<string, any>, items?: Array<{ nomor:number, kode?:string|null, domain?:string|null }>, ulangMeragukan?: boolean }} p
 *   items     = butir instrumen aktif kelompok ini (tk_instrumen_item). KPSP tanpa butir → mode ringkas
 *               ({ jumlah_ya, tidak_per_domain? }) dari formulir kertas.
 *   ulangMeragukan = KPSP sebelumnya (kelompok sama, ≤ 30 hari) juga MERAGUKAN.
 * @returns {{ skor:number|null, hasil:string, rujuk:boolean, rincian:object, saran:string, galat?: Record<string,string> }}
 */
export function nilaiSkrining(jenis, { jawaban = {}, items = [], ulangMeragukan = false } = {}) {
  const galat = {};
  const j = jawaban ?? {};
  const kunci = (it) => String(it.kode ?? it.nomor);
  const belum = (list) => list.filter((it) => !ya(j[kunci(it)]) && !tidak(j[kunci(it)])).map(kunci);
  const hasilDari = (h, skor, rujuk, rincian) => ({ skor, hasil: h, rujuk, rincian, saran: SARAN[`${jenis}.${h}`] ?? SARAN[h] ?? '' });

  if (jenis === 'KPSP') {
    let jumlahYa;
    let jumlahButir;
    const tidakPerDomain = Object.fromEntries(Object.keys(DOMAIN).map((d) => [d, 0]));
    if (items.length) {
      const b = belum(items);
      if (b.length) galat.jawaban = `Jawab semua pertanyaan KPSP (belum: no. ${b.join(', ')})`;
      jumlahYa = items.filter((it) => ya(j[kunci(it)])).length;
      jumlahButir = items.length;
      for (const it of items) if (tidak(j[kunci(it)]) && it.domain && it.domain in tidakPerDomain) tidakPerDomain[it.domain]++;
    } else {
      jumlahYa = Number(j.jumlah_ya);
      jumlahButir = Number(j.jumlah_butir ?? 10);
      if (!Number.isInteger(jumlahButir) || jumlahButir < 9 || jumlahButir > 10) galat.jawaban = 'Jumlah pertanyaan KPSP 9 atau 10';
      else if (!Number.isInteger(jumlahYa) || jumlahYa < 0 || jumlahYa > jumlahButir) galat.jawaban = `Isi jumlah jawaban "Ya" (0–${jumlahButir}) dari formulir KPSP`;
      const tpd = j.tidak_per_domain ?? {};
      for (const d of Object.keys(tidakPerDomain)) {
        const n = Number(tpd[d] ?? 0);
        if (!Number.isInteger(n) || n < 0 || n > 10) galat.jawaban = 'Rincian "Tidak" per domain harus 0–10';
        else tidakPerDomain[d] = n;
      }
      const totalTidak = Object.values(tidakPerDomain).reduce((a, n) => a + n, 0);
      if (!galat.jawaban && totalTidak > 0 && totalTidak !== jumlahButir - jumlahYa) galat.jawaban = `Rincian "Tidak" per domain (${totalTidak}) harus sama dengan jumlah jawaban Tidak (${jumlahButir - jumlahYa})`;
    }
    if (Object.keys(galat).length) return { skor: null, hasil: null, rujuk: false, rincian: {}, saran: '', galat };
    let h = jumlahYa >= 9 ? 'SESUAI' : jumlahYa >= 7 ? 'MERAGUKAN' : 'PENYIMPANGAN';
    const rincian = { jumlah_ya: jumlahYa, jumlah_tidak: jumlahButir - jumlahYa, jumlah_butir: jumlahButir, tidak_per_domain: tidakPerDomain, mode: items.length ? 'BUTIR' : 'RINGKAS' };
    if (h === 'MERAGUKAN' && ulangMeragukan) {
      h = 'PENYIMPANGAN';
      rincian.ulang_tetap_meragukan = true;
    }
    return hasilDari(h, jumlahYa, h === 'PENYIMPANGAN', rincian);
  }

  if (jenis === 'TDD' || jenis === 'KMME') {
    if (!items.length) return { skor: null, hasil: null, rujuk: false, rincian: {}, saran: '', galat: { jawaban: `Butir instrumen ${jenis} untuk kelompok umur ini belum tersedia di master` } };
    const b = belum(items);
    if (b.length) return { skor: null, hasil: null, rujuk: false, rincian: {}, saran: '', galat: { jawaban: `Jawab semua pertanyaan (belum: no. ${b.join(', ')})` } };
    const nYa = items.filter((it) => ya(j[kunci(it)])).length;
    const nTidak = items.length - nYa;
    if (jenis === 'TDD') {
      const h = nTidak >= 1 ? 'KEMUNGKINAN_GANGGUAN' : 'NORMAL';
      return hasilDari(h, nTidak, false, { jumlah_ya: nYa, jumlah_tidak: nTidak, nomor_tidak: items.filter((it) => tidak(j[kunci(it)])).map(kunci) });
    }
    const h = nYa === 0 ? 'NORMAL' : nYa === 1 ? 'KEMUNGKINAN_MASALAH' : 'KEMUNGKINAN_MASALAH_RUJUK';
    return hasilDari(h, nYa, nYa >= 2, { jumlah_ya: nYa, nomor_ya: items.filter((it) => ya(j[kunci(it)])).map(kunci) });
  }

  if (jenis === 'TDL') {
    const baris = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
    const kanan = baris(j.kanan);
    const kiri = baris(j.kiri);
    for (const [k, v] of [['kanan', kanan], ['kiri', kiri]]) {
      if (v === null || !Number.isInteger(v) || v < 0 || v > 4) galat[`jawaban.${k}`] = `Baris "E" terkecil mata ${k} 0–4 (0 = baris pertama pun tidak terlihat)`;
    }
    if (Object.keys(galat).length) return { skor: null, hasil: null, rujuk: false, rincian: {}, saran: '', galat };
    const terganggu = [kanan < 3 && 'KANAN', kiri < 3 && 'KIRI'].filter(Boolean);
    const h = terganggu.length ? 'KEMUNGKINAN_GANGGUAN' : 'NORMAL';
    return hasilDari(h, Math.min(kanan, kiri), false, { kanan, kiri, mata_terganggu: terganggu.length === 2 ? 'KEDUANYA' : (terganggu[0] ?? null) });
  }

  if (jenis === 'CHAT') {
    const b = KODE_CHAT.filter((k) => !ya(j[k]) && !tidak(j[k]));
    if (b.length) return { skor: null, hasil: null, rujuk: false, rincian: {}, saran: '', galat: { jawaban: `Jawab semua butir CHAT (belum: ${b.join(', ')})` } };
    const t = (k) => tidak(j[k]);
    const nLain = CHAT_LAIN.filter(t).length;
    const h = CHAT_TINGGI.every(t) ? 'RISIKO_TINGGI' : CHAT_RENDAH.every(t) ? 'RISIKO_RENDAH' : nLain >= 3 ? 'GANGGUAN_LAIN' : 'NORMAL';
    return hasilDari(h, KODE_CHAT.filter(t).length, h !== 'NORMAL', { kode_tidak: KODE_CHAT.filter(t), tidak_kelompok_lain: nLain });
  }

  if (jenis === 'GPPH') {
    const nomor = items.length ? items.map(kunci) : Array.from({ length: 10 }, (_, i) => String(i + 1));
    const salah = nomor.filter((n) => !Number.isInteger(Number(j[n])) || j[n] === '' || j[n] === null || Number(j[n]) < 0 || Number(j[n]) > 3);
    if (salah.length) return { skor: null, hasil: null, rujuk: false, rincian: {}, saran: '', galat: { jawaban: `Isi nilai 0–3 untuk semua butir GPPH (belum/tidak valid: no. ${salah.join(', ')})` } };
    const total = nomor.reduce((a, n) => a + Number(j[n]), 0);
    const h = total >= BATAS_GPPH ? 'KEMUNGKINAN_GPPH' : 'BUKAN_GPPH';
    return hasilDari(h, total, h === 'KEMUNGKINAN_GPPH', { total, batas: BATAS_GPPH });
  }
  return { skor: null, hasil: null, rujuk: false, rincian: {}, saran: '', galat: { jenis: 'Jenis skrining tidak dikenal' } };
}
