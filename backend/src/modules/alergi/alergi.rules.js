/**
 * ATURAN ALERGI TERSTRUKTUR — fungsi MURNI (tanpa database), diuji di tests/farmasi-klinis.test.js.
 *
 *  - pecahTeksAlergi / isTeksNihil / kategoriDariTeks : konversi teks bebas lama → baris
 *  - kelasDariAtc                                     : kelas reaksi silang dari kode WHO ATC
 *  - cekKodeAlergi                                    : validasi kode per sistem (KFA/ATC/SNOMED/KEMKES)
 *  - cekAlergiObat                                    : CDSS alergi obat ↔ resep (zat sama, golongan ATC,
 *                                                       satu kelas, reaksi silang antarkelas)
 *  - ringkasanAlergi                                  : teks turunan untuk kolom `pasien.alergi`
 *
 * Rujukan pengodean (SATUSEHAT AllergyIntolerance, dicek 2026-11): obat/vaksin → KFA, golongan obat →
 * WHO ATC level 3/4, makanan/lingkungan → SNOMED CT (substance). Reaksi silang beta-laktam:
 * Romano A dkk., J Allergy Clin Immunol Pract 2020; Khan DA dkk., Ann Allergy Asthma Immunol 2022
 * (practice parameter drug allergy). Data reaksi silang tetap WAJIB ditinjau KFT RS.
 */
import { validAtc, validKfa, validSnomed } from '../../core/standar/klinis.js';
import { normZat, zatDari } from '../cdss/cdss.service.js';

export const KATEGORI = ['OBAT', 'MAKANAN', 'LINGKUNGAN', 'BIOLOGIS'];
export const SISTEM_KODE = ['KFA', 'ATC', 'SNOMED', 'KEMKES'];
export const STATUS_KLINIS = ['AKTIF', 'TIDAK_AKTIF', 'SEMBUH'];
export const STATUS_VERIFIKASI = ['BELUM_TERKONFIRMASI', 'TERKONFIRMASI', 'DISANGKAL', 'SALAH_INPUT'];
export const SUMBER = ['PASIEN', 'KELUARGA', 'RUJUKAN', 'REKAM_MEDIS', 'PETUGAS', 'MESO', 'MIGRASI', 'IMPOR'];

const NIHIL = /^(tidak ada( alergi)?|tidak|tdk ada|tak ada|-+|disangkal|negatif|nihil|none|nka|tidak diketahui alergi)$/i;

/** Teks yang menyatakan "tidak ada alergi". */
export const isTeksNihil = (teks) => NIHIL.test(String(teks ?? '').trim());

/** Pecah teks alergi lama → daftar nama zat unik (urutan dipertahankan). Sama dengan migrasi 650. */
export function pecahTeksAlergi(teks) {
  const s = String(teks ?? '').trim();
  if (!s || isTeksNihil(s)) return [];
  const out = [];
  const seen = new Set();
  for (const t of s.replace(/\p{Cc}+/gu, ',').split(/[,;/|&]+|\s+(?:dan|and)\s+/i)) {
    const z = t.trim().replace(/\s+/g, ' ').slice(0, 150);
    if (z.length < 2 || isTeksNihil(z)) continue;
    const k = z.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(z);
  }
  return out;
}

/**
 * Zat dari teks form/impor yang BELUM tercatat (dipakai sinkronTeks).
 *
 * Form pasien mengirim ulang ringkasan turunan `pasien.alergi` setiap kali disimpan. Ringkasan itu
 * (1) memuat nama zat yang mungkin mengandung pemisah ("Amoksisilin/Klavulanat", "Kotrimoksazol, sirup")
 * dan (2) bisa terpotong ("…, Parase, …" pada batas 255). Pencocokan nama utuh saja akan membuat
 * baris BARU yang palsu ("Klavulanat", "Parase") setiap kali data pasien disimpan. Maka zat dianggap
 * sudah tercatat bila sama dengan nama utuh ATAU potongan nama yang ada; potongan terakhir ringkasan
 * terpotong (diikuti "…") cukup menjadi awalan nama yang ada.
 * @param {string} teks
 * @param {string[]} namaAda nama_zat baris yang ada (selain SALAH_INPUT)
 * @returns {string[]}
 */
export function zatBaruDariTeks(teks, namaAda) {
  const kenal = new Set();
  for (const n of namaAda ?? []) {
    const s = String(n ?? '').trim().toLowerCase();
    if (!s) continue;
    kenal.add(s.replace(/\s+/g, ' '));
    for (const p of pecahTeksAlergi(n)) kenal.add(p.toLowerCase());
  }
  const terpotong = /…|\.\.\.\s*$/.test(String(teks ?? ''));
  const out = [];
  for (const zat of pecahTeksAlergi(String(teks ?? '').replace(/(,\s*)?(…|\.\.\.)\s*$/, ''))) {
    const z = zat.toLowerCase();
    if (kenal.has(z)) continue;
    if (terpotong && [...kenal].some((k) => k.startsWith(z))) continue;
    kenal.add(z);
    out.push(zat);
  }
  return out;
}

/** Kategori alergen dari teks (heuristik, sama dengan migrasi 650 & bundle.builder#kategoriAlergi). */
export function kategoriDariTeks(teks) {
  const s = String(teks ?? '').toLowerCase();
  if (/udang|kepiting|seafood|ikan|telur|susu|kacang|gandum|makan|cumi|kerang|ayam|daging|buah|cokelat|coklat|gluten/.test(s)) return 'MAKANAN';
  if (/debu|dingin|serbuk|tungau|bulu|asap|cuaca|lateks|latex|gigitan|sengatan|plester|lebah/.test(s)) return 'LINGKUNGAN';
  if (/darah|vaksin|serum/.test(s)) return 'BIOLOGIS';
  return 'OBAT';
}

/** Awalan ATC → kelas reaksi silang (urutan: yang paling spesifik dulu). */
const ATC_KELAS = [
  ['J01DH', 'KARBAPENEM'], ['J01DF', 'MONOBAKTAM'], ['J01DB', 'SEFALOSPORIN'], ['J01DC', 'SEFALOSPORIN'], ['J01DD', 'SEFALOSPORIN'],
  ['J01DE', 'SEFALOSPORIN'], ['J01DI', 'SEFALOSPORIN'], ['J01C', 'PENISILIN'], ['J01E', 'SULFONAMIDA'], ['J01F', 'MAKROLIDA'],
  ['J01M', 'KUINOLON'], ['J01G', 'AMINOGLIKOSIDA'], ['J01A', 'TETRASIKLIN'], ['M01A', 'NSAID'], ['N02BA', 'NSAID'], ['N02A', 'OPIOID'],
  ['V08A', 'KONTRAS_IODIUM'], ['N03AF', 'ANTIKONVULSAN_AROMATIK'], ['N03AB', 'ANTIKONVULSAN_AROMATIK'], ['N03AA', 'ANTIKONVULSAN_AROMATIK'],
];
export function kelasDariAtc(atc) {
  const s = String(atc ?? '').trim().toUpperCase();
  if (!s) return null;
  return ATC_KELAS.find(([p]) => s.startsWith(p))?.[1] ?? null;
}
/** Kelas alergi obat: isian manual barang.kelas_alergi menang, lalu turunan ATC. */
export const kelasObat = (b) => (b?.kelas_alergi ? String(b.kelas_alergi).toUpperCase() : kelasDariAtc(b?.atc_kode));

/** Validasi kode alergen per sistem. @returns {string|null} pesan galat */
export function cekKodeAlergi(sistem, kode, kategori) {
  const k = String(kode ?? '').trim();
  if (!sistem && !k) return null;
  if (!sistem || !k) return 'Sistem kode dan kode harus diisi bersamaan';
  if (sistem === 'KFA' && !validKfa(k)) return 'Kode KFA 8 digit (91 zat aktif, 92 produk virtual, 93 produk aktual)';
  if (sistem === 'ATC' && !validAtc(k)) return 'Kode ATC WHO tidak valid (mis. J01C atau J01CA04)';
  if (sistem === 'SNOMED' && !validSnomed(k)) return 'SCTID SNOMED CT tidak valid (digit cek Verhoeff)';
  if (sistem === 'KEMKES' && !/^[A-Z]{1,4}\d{3,8}$/.test(k)) return 'Kode Istilah Klinik Kemkes tidak valid (mis. AL000024)';
  // SATUSEHAT: obat/vaksin memakai KFA (atau ATC untuk golongan); makanan/lingkungan memakai SNOMED CT.
  if (['OBAT', 'BIOLOGIS'].includes(kategori) && !['KFA', 'ATC'].includes(sistem)) return 'Alergi obat/vaksin dikodekan dengan KFA (atau ATC untuk golongan obat)';
  if (['MAKANAN', 'LINGKUNGAN'].includes(kategori) && !['SNOMED', 'KEMKES'].includes(sistem)) return 'Alergi makanan/lingkungan dikodekan dengan SNOMED CT';
  return null;
}

/** Baris alergi yang masih berlaku untuk keputusan klinis (CDSS & ringkasan). */
export const alergiBerlaku = (a) => a.status_klinis === 'AKTIF' && ['BELUM_TERKONFIRMASI', 'TERKONFIRMASI'].includes(a.status_verifikasi);

/** Ringkasan turunan untuk kolom pasien.alergi (≤ 255). NULL bila tidak ada alergi berlaku. */
export function ringkasanAlergi(rows) {
  const nama = [];
  const seen = new Set();
  for (const r of rows ?? []) {
    if (!alergiBerlaku(r)) continue;
    const n = String(r.nama_zat ?? '').trim();
    if (!n || seen.has(n.toLowerCase())) continue;
    seen.add(n.toLowerCase());
    nama.push(n);
  }
  if (!nama.length) return null;
  let s = '';
  for (const n of nama) {
    const next = s ? `${s}, ${n}` : n;
    if (next.length > 255) return `${s.slice(0, 251)}, …`;
    s = next;
  }
  return s;
}

const NAIK = { INFO: 'PERINGATAN', PERINGATAN: 'MAYOR', MAYOR: 'MAYOR' };
const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * CDSS alergi obat (terstruktur).
 * @param {Array} alergi  baris pasien_alergi (kolom: id, kategori, nama_zat, kode_sistem, kode, kode_display, kelas_silang,
 *                        barang_id, status_klinis, status_verifikasi, keparahan, kritikalitas)
 * @param {Array} barang  { id, nama, nama_generik, kfa_kode, atc_kode, kelas_alergi }
 * @param {Array} reaksiSilang { kelas_a, kelas_b, level, keterangan }
 * @returns {Array<{level:string, jenis:'ALERGI', pesan:string, rekomendasi:string, barang:string[], alergi_id:number, barang_id:number}>}
 */
export function cekAlergiObat(alergi, barang, reaksiSilang = []) {
  const silang = new Map(reaksiSilang.map((r) => [pairKey(String(r.kelas_a).toUpperCase(), String(r.kelas_b).toUpperCase()), r]));
  const out = [];
  const berlaku = (alergi ?? []).filter((a) => alergiBerlaku(a) && ['OBAT', 'BIOLOGIS'].includes(a.kategori));
  for (const b of barang ?? []) {
    const zatB = zatDari(b);
    const namaB = String(b.nama ?? '').toLowerCase();
    const kelasB = kelasObat(b);
    let terbaik = null;
    for (const a of berlaku) {
      const ket = a.status_verifikasi === 'TERKONFIRMASI' ? '' : ' (belum terverifikasi)';
      const berat = a.keparahan === 'BERAT' || a.kritikalitas === 'TINGGI';
      const label = a.nama_zat;
      const n = normZat(a.nama_zat);
      let hit = null;
      // 1. Obat/zat yang sama.
      const zatSama =
        (a.barang_id && Number(a.barang_id) === Number(b.id)) ||
        (a.kode_sistem === 'KFA' && a.kode && a.kode === b.kfa_kode) ||
        (n.length >= 3 && zatB.some((z) => z === n || (n.length >= 4 && z.length >= 4 && (z.includes(n) || n.includes(z))))) ||
        (n.length >= 4 && namaB.includes(n));
      if (zatSama) hit = { level: 'KONTRAINDIKASI', pesan: `Pasien alergi "${label}"${ket} — ${b.nama} mengandung zat yang sama`, rekomendasi: 'Jangan diberikan; pilih obat dari golongan lain' };
      // 2. Golongan ATC (alergi dicatat per golongan, mis. J01C penisilin).
      else if (a.kode_sistem === 'ATC' && a.kode && b.atc_kode && String(b.atc_kode).toUpperCase().startsWith(String(a.kode).toUpperCase())) {
        hit = { level: 'KONTRAINDIKASI', pesan: `Pasien alergi golongan "${label}" (ATC ${a.kode})${ket} — ${b.nama} termasuk golongan tersebut`, rekomendasi: 'Pilih obat di luar golongan ini' };
      } else if (a.kelas_silang && kelasB) {
        const ka = String(a.kelas_silang).toUpperCase();
        // 3. Satu kelas reaksi silang (mis. alergi amoksisilin → ampisilin).
        if (ka === kelasB) hit = { level: 'KONTRAINDIKASI', pesan: `Pasien alergi "${label}"${ket} — ${b.nama} satu kelas (${kelasB.toLowerCase()})`, rekomendasi: 'Hindari seluruh obat satu kelas; pilih golongan lain' };
        else {
          // 4. Reaksi silang antarkelas (data KFT).
          const r = silang.get(pairKey(ka, kelasB));
          if (r) {
            const level = berat ? NAIK[r.level] : r.level;
            hit = { level, pesan: `Potensi reaksi silang: alergi "${label}" (${ka.toLowerCase()})${ket} ↔ ${b.nama} (${kelasB.toLowerCase()}) — ${r.keterangan}`, rekomendasi: berat ? 'Riwayat reaksi berat/kritikalitas tinggi: hindari kecuali tidak ada alternatif (konsultasi alergi)' : 'Pertimbangkan alternatif; bila diberikan, pantau reaksi' };
          }
        }
      }
      if (!hit) continue;
      const rank = { INFO: 0, PERINGATAN: 1, MAYOR: 2, KONTRAINDIKASI: 3 };
      if (!terbaik || rank[hit.level] > rank[terbaik.level]) terbaik = { ...hit, alergi_id: a.id };
    }
    if (terbaik) out.push({ ...terbaik, jenis: 'ALERGI', barang: [b.nama], barang_id: b.id });
  }
  return out;
}
