/**
 * Fungsi bantu membersihkan data v1 (semua kolom TEXT, format tidak seragam).
 */

/** Teks bersih: trim; '', '-', 'null', 'undefined' → null; potong ke panjang maksimum. */
export function clean(v, max = 255) {
  if (v === undefined || v === null) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  if (s === '' || s === '-' || s === '--' || /^(null|undefined)$/i.test(s)) return null;
  return s.slice(0, max);
}

export const upper = (v, max) => clean(v, max)?.toUpperCase() ?? null;

/** JSON di dalam kolom TEXT → objek (rusak → {}). */
export function json(v) {
  if (!v) return {};
  if (typeof v === 'object') return v;
  try {
    const o = JSON.parse(v);
    return o && typeof o === 'object' ? o : {};
  } catch {
    return {};
  }
}

const pad = (n) => String(n).padStart(2, '0');

/**
 * Tanggal v1 dalam berbagai bentuk:
 *   '2023-3-31, 14:30:8'  '2023-08-02, 15:42'  '2023-06-11, 16:58:13'  '2022-10-20'
 * → 'YYYY-MM-DD HH:mm:ss' (atau null jika tidak valid).
 */
export function dateTime(v) {
  const s = clean(v, 40);
  if (!s) return null;
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[,\sT]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (!m) return null;
  const [, y, mo, d, h = '0', mi = '0', se = '0'] = m;
  const dt = new Date(+y, +mo - 1, +d, +h, +mi, +se);
  // Tolak tanggal mustahil (mis. 2023-02-31 yang "tergulung" ke Maret).
  if (dt.getFullYear() !== +y || dt.getMonth() !== +mo - 1 || dt.getDate() !== +d) return null;
  if (+y < 1900 || +y > 2100) return null;
  return `${y}-${pad(mo)}-${pad(d)} ${pad(h)}:${pad(mi)}:${pad(se)}`;
}

export const date = (v) => dateTime(v)?.slice(0, 10) ?? null;

/** Angka dari teks ('32.400', '32400', 'Rp 1.000,5') → number (gagal → 0). */
export function num(v) {
  if (v === undefined || v === null || v === '') return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  let s = String(v).replace(/[^\d,.-]/g, '');
  // Format Indonesia: titik ribuan, koma desimal.
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

/** Normalisasi untuk pencocokan nama ("Kelas III" ~ "kelas iii"). */
export const norm = (v) =>
  String(v ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Kode referensi dari nama: "Kristen Protestan" → "KRISTEN_PROTESTAN" (sama dengan seed). */
export const slug = (v, max = 40) =>
  String(v ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, max) || 'LAINNYA';

export const digits = (v) => String(v ?? '').replace(/\D/g, '');

/** "Laki-Laki" / "L" / "Pria" → 'L'; "Perempuan" / "P" / "Wanita" → 'P'. */
export function jenisKelamin(v) {
  const n = norm(v);
  if (/^(l|laki|laki laki|pria|male)$/.test(n) || n.startsWith('laki')) return 'L';
  if (/^(p|perempuan|wanita|female)$/.test(n) || n.startsWith('perem')) return 'P';
  return null;
}

/** Pisahkan gelar dari nama dokter: "dr. Siti Rahma, Sp.PD" → { depan:'dr.', nama:'Siti Rahma', belakang:'Sp.PD' } */
export function splitGelar(full) {
  let s = clean(full, 200) ?? '';
  let depan = [];
  for (;;) {
    // "drg" harus dicek sebelum "dr" (kalau tidak, "drg." terbaca "dr" + "g.").
    // Wajib diikuti titik/spasi agar nama seperti "Drajat" tidak terpotong.
    const m = s.match(/^(prof\.?|drg\.?|dr\.?|apt\.?|ns\.?|h\.|hj\.|ir\.)(?=[\s.]|$)\s*/i);
    if (!m) break;
    depan.push(m[1].toLowerCase().replace(/\.?$/, '.'));
    s = s.slice(m[0].length).replace(/^[.\s]+/, '');
  }
  let belakang = null;
  // Gelar di belakang biasanya setelah koma atau ". Sp"/". S." / ". M."
  // Contoh dikenali: ", Sp.PD"  ". SpOG"  ", S.Kep., Ns."  ", M.Kes"  ", A.Md.Kep"
  const m = s.match(/^(.*?)[,.]\s*((?:Sp\.?\s?[A-Z]|S\.\s?[A-Z]|M\.\s?[A-Z]|A\.?Md|Ns\.|Apt\.|MARS\b|Ph\.?D)[\s\S]*)$/i);
  if (m && m[1].trim().length >= 2) {
    s = m[1];
    belakang = m[2].trim();
  }
  return { depan: depan.join(' ') || null, nama: s.replace(/[.,\s]+$/, '').trim(), belakang };
}

/** Waktu sekarang (zona waktu lokal server) dalam format DATETIME MySQL. */
export function nowSql() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
