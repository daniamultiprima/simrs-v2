/**
 * INTI FORMAT DOKUMEN & EKSPOR (tanpa database) — skema validasi, nilai bawaan, penggabungan.
 *
 * Urutan penggabungan DOKUMEN (yang belakang menang):
 *   1. registri dokumen (config/dokumen/*.js)            → kertas, orientasi, kop, ttd, bagian, ...
 *   2. pengaturan global grup `dokumen` (Pengaturan RS)  → font, ukuran kertas "ikut RS", logo, QR, footer
 *   3. override per dokumen (tabel format_dokumen)        → apa pun yang diubah Super Admin
 *
 * Urutan penggabungan EKSPOR:
 *   1. EKSPOR_BAWAAN   2. profil "_semua" (default semua ekspor)   3. override per ekspor
 *
 * Override disimpan JARANG (hanya field yang berbeda dari bawaan) sehingga perubahan pengaturan
 * global tetap mengalir ke field yang tidak diubah.
 */
import { z } from 'zod';
import { FONT_DOKUMEN, FORMAT_ANGKA, FORMAT_RUPIAH, FORMAT_TANGGAL, KERTAS, KERTAS_GLOBAL, KODE_KERTAS } from '../../config/dokumen/kertas.js';

export const KODE_EKSPOR_SEMUA = '_semua';

// =============================================================================
// Skema override (semua field opsional; kunci tak dikenal dibuang)
// =============================================================================
const teks = (max) => z.string().max(max);
const mm = z.number().min(0).max(60);
const bool = z.boolean();

export const SkemaOverrideDokumen = z
  .object({
    kertas: z.enum(KODE_KERTAS),
    orientasi: z.enum(['potret', 'lanskap']),
    kustom_lebar: z.number().min(0).max(500),
    kustom_tinggi: z.number().min(0).max(1000),
    margin: z.object({ atas: mm, kanan: mm, bawah: mm, kiri: mm }).partial(),
    font: z.enum(FONT_DOKUMEN),
    ukuran_font: z.number().min(6).max(16),
    tampilkan_kop: bool,
    tampilkan_logo: bool,
    tampilkan_logo_kanan: bool,
    tampilkan_judul: bool,
    tampilkan_qr: bool,
    tampilkan_footer: bool,
    teks_footer: teks(255),
    nomor_halaman: bool,
    watermark: teks(40),
    judul: teks(150),
    baris_header: z.array(teks(200)).max(5),
    baris_footer: z.array(teks(200)).max(5),
    ttd: z
      .object({
        tampil_kota_tanggal: bool,
        kota: teks(80),
        tampil_nama: bool,
        tampil_nip: bool,
        tampil_sip: bool,
        tte_qr: bool,
        blok: z.array(z.object({ asal: teks(120), label: teks(120).default(''), tampil: bool.default(true) })).max(12),
        tambahan: z.array(z.object({ label: teks(120).min(1), nama: teks(120).default('') })).max(4),
      })
      .partial(),
    salinan: z.number().int().min(1).max(5),
    bagian: z.record(z.string().max(40), bool),
    label: z.object({ jumlah: z.number().int().min(1).max(200) }).partial(),
  })
  .partial();

export const SkemaOverrideEkspor = z
  .object({
    nama_berkas: z
      .string()
      .trim()
      .max(120)
      .regex(/^[\w{}\-. ]*$/, 'Nama berkas hanya huruf, angka, spasi, - _ . dan {placeholder}'),
    judul: teks(150),
    judul_sheet: teks(31),
    header_identitas: bool,
    header_periode: bool,
    header_dicetak: bool,
    header_filter: bool,
    baris_tambahan: z.array(teks(200)).max(3),
    kolom: z.array(z.object({ key: z.string().min(1).max(80), label: teks(80).default(''), tampil: bool.default(true) })).max(300),
    kolom_lain: z.enum(['tampil', 'sembunyi']),
    format_tanggal: z.enum(Object.keys(FORMAT_TANGGAL)),
    format_angka: z.enum(Object.keys(FORMAT_ANGKA)),
    format_rupiah: z.enum(Object.keys(FORMAT_RUPIAH)),
    bekukan_header: bool,
    lebar_otomatis: bool,
    filter_otomatis: bool,
    baris_total: bool,
    pemisah_csv: z.enum([',', ';']),
    identitas_di_csv: bool,
    desimal_csv: z.enum(['titik', 'koma']),
    orientasi_cetak: z.enum(['potret', 'lanskap']),
  })
  .partial();

// =============================================================================
// Utilitas
// =============================================================================
const objekPolos = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Gabung dalam: objek digabung per kunci, array & nilai primitif diganti. */
export function gabungDalam(dasar, atas) {
  if (!objekPolos(atas)) return atas === undefined ? dasar : atas;
  if (!objekPolos(dasar)) return structuredClone(atas);
  const out = { ...dasar };
  for (const [k, v] of Object.entries(atas)) {
    if (v === undefined) continue;
    out[k] = objekPolos(v) && objekPolos(dasar[k]) ? gabungDalam(dasar[k], v) : structuredClone(v);
  }
  return out;
}

const sama = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Selisih `nilai` terhadap `dasar` (hanya field yang berbeda) — untuk disimpan jarang. */
export function selisih(dasar, nilai) {
  if (!objekPolos(nilai)) return sama(dasar, nilai) ? undefined : nilai;
  const out = {};
  for (const [k, v] of Object.entries(nilai)) {
    if (objekPolos(v) && objekPolos(dasar?.[k])) {
      const s = selisih(dasar[k], v);
      if (s !== undefined && Object.keys(s).length) out[k] = s;
    } else if (!sama(dasar?.[k], v)) out[k] = v;
  }
  return out;
}

// =============================================================================
// DOKUMEN
// =============================================================================
/** Ukuran efektif (mm) + jenis kertas dari kode kertas, orientasi, & ukuran kustom. */
export function ukuranKertas({ kertas, orientasi, kustom_lebar: kl = 0, kustom_tinggi: kt = 0 }) {
  const k = KERTAS[kertas] ?? KERTAS.A4;
  let lebar = k.lebar;
  let tinggi = k.tinggi;
  let jenis = k.jenis;
  if (kertas === 'KUSTOM') {
    lebar = kl;
    tinggi = kt;
    jenis = !kt ? 'gulungan' : kl >= 90 && kt >= 90 ? 'lembar' : 'label';
  }
  if (orientasi === 'lanskap' && tinggi > 0) [lebar, tinggi] = [tinggi, lebar];
  return { lebar_mm: lebar, tinggi_mm: tinggi, jenis_kertas: jenis };
}

/** Kode kertas bawaan dokumen (null di registri = ikut pengaturan global). */
export function kertasBawaan(def, g = {}) {
  return def.kertas ?? KERTAS_GLOBAL[g.ukuran_kertas] ?? 'A4';
}

/**
 * Nilai bawaan (sebelum override Super Admin) dari registri + pengaturan global `dokumen`.
 * Untuk dokumen PrintDocument nilai ini MEREPRODUKSI tampilan lama persis (margin 12/14 mm A4,
 * 8 mm A5/A6, 3 mm struk; kop hanya di lembar penuh), sehingga tanpa override tidak ada perubahan.
 */
export function formatBawaan(def, g = {}) {
  const kertas = kertasBawaan(def, g);
  const k = KERTAS[kertas];
  const sempit = def.komponen === 'NarrowPrint';
  const m = sempit ? 0 : k.jenis !== 'lembar' ? 3 : k.lebar < 176 ? 8 : null;
  return {
    kertas,
    orientasi: def.orientasi,
    kustom_lebar: 0,
    kustom_tinggi: 0,
    margin: m === null ? { atas: 12, kanan: 14, bawah: 12, kiri: 14 } : { atas: m, kanan: m, bawah: m, kiri: m },
    font: sempit ? '' : (g.font_dokumen ?? 'Arial'),
    ukuran_font: sempit ? 10 : 10.5,
    tampilkan_kop: def.kop,
    tampilkan_logo: g.tampilkan_logo ?? true,
    tampilkan_logo_kanan: true,
    tampilkan_judul: !sempit,
    tampilkan_qr: g.tampilkan_qr ?? true,
    tampilkan_footer: !sempit,
    teks_footer: g.teks_footer ?? '',
    nomor_halaman: false,
    watermark: '',
    judul: '',
    baris_header: [],
    baris_footer: [],
    ttd: {
      tampil_kota_tanggal: true,
      kota: '',
      tampil_nama: true,
      tampil_nip: true,
      tampil_sip: true,
      tte_qr: false,
      blok: def.ttd.map((asal) => ({ asal, label: '', tampil: true })),
      tambahan: [],
    },
    salinan: def.salinan,
    bagian: Object.fromEntries(def.bagian.map((b) => [b.kode, b.bawaan])),
    label: def.label ? { jumlah: def.label.jumlah } : null,
  };
}

/**
 * Validasi + bersihkan override terhadap registri dokumen: bagian/penanda tangan yang tidak
 * dikenal dibuang, jumlah label dibatasi `maks`. Melempar { issues } bila skema tidak valid.
 * @returns {{ ok: true, data: object } | { ok: false, issues: import('zod').ZodIssue[] }}
 */
export function bersihkanOverrideDokumen(def, mentah) {
  const p = SkemaOverrideDokumen.safeParse(mentah ?? {});
  if (!p.success) return { ok: false, issues: p.error.issues };
  const o = p.data;
  if (o.bagian) {
    const kenal = new Set(def.bagian.map((b) => b.kode));
    o.bagian = Object.fromEntries(Object.entries(o.bagian).filter(([k]) => kenal.has(k)));
    if (!Object.keys(o.bagian).length) delete o.bagian;
  }
  if (o.ttd?.blok) {
    const kenal = new Set(def.ttd);
    o.ttd.blok = o.ttd.blok.filter((b) => kenal.has(b.asal));
  }
  if (o.label) {
    if (!def.label) delete o.label;
    else if (o.label.jumlah) o.label.jumlah = Math.min(o.label.jumlah, def.label.maks ?? 200);
  }
  if (def.komponen === 'Layar') {
    // Halaman aplikasi: hanya kertas/orientasi/margin yang diterapkan.
    for (const k of Object.keys(o)) if (!['kertas', 'orientasi', 'kustom_lebar', 'kustom_tinggi', 'margin'].includes(k)) delete o[k];
  }
  const issues = [];
  const kertas = o.kertas;
  if (kertas === 'KUSTOM' && !((o.kustom_lebar ?? 0) >= 20)) issues.push({ path: ['kustom_lebar'], message: 'Lebar kertas kustom minimal 20 mm' });
  if (issues.length) return { ok: false, issues };
  return { ok: true, data: o };
}

/** Gabung bawaan + override → konfigurasi efektif yang dibaca halaman cetak. */
export function formatEfektif(def, g = {}, override = null) {
  const bawaan = formatBawaan(def, g);
  const o = override ?? {};
  const hasil = gabungDalam(bawaan, { ...o, ttd: undefined, label: undefined });
  // Penanda tangan: cocokkan per `asal` agar peran baru di registri tetap muncul.
  const blokO = new Map((o.ttd?.blok ?? []).map((b) => [b.asal, b]));
  hasil.ttd = {
    ...bawaan.ttd,
    ...(o.ttd ?? {}),
    blok: bawaan.ttd.blok.map((b) => ({ ...b, ...(blokO.get(b.asal) ?? {}) })),
    tambahan: o.ttd?.tambahan ?? [],
  };
  hasil.label = bawaan.label ? { ...bawaan.label, ...(o.label ?? {}) } : null;
  const kb = kertasBawaan(def, g);
  const desain = ukuranKertas({ kertas: kb, orientasi: def.orientasi });
  return {
    kode: def.kode,
    nama: def.nama,
    komponen: def.komponen,
    ...hasil,
    ...ukuranKertas(hasil),
    ukuran_font_bawaan: bawaan.ukuran_font,
    desain: { kertas: kb, ...desain },
  };
}

// =============================================================================
// EKSPOR
// =============================================================================
export const EKSPOR_BAWAAN = Object.freeze({
  nama_berkas: '{berkas}',
  judul: '',
  judul_sheet: '',
  header_identitas: true,
  header_periode: true,
  header_dicetak: true,
  header_filter: true,
  baris_tambahan: [],
  kolom: [],
  kolom_lain: 'tampil',
  format_tanggal: 'dd-mm-yyyy',
  format_angka: '#,##0.##',
  format_rupiah: 'Rp #,##0',
  bekukan_header: true,
  lebar_otomatis: true,
  filter_otomatis: true,
  baris_total: true,
  pemisah_csv: ',',
  identitas_di_csv: false,
  desimal_csv: 'titik',
  orientasi_cetak: 'lanskap',
});

export function bersihkanOverrideEkspor(kode, mentah) {
  const p = SkemaOverrideEkspor.safeParse(mentah ?? {});
  if (!p.success) return { ok: false, issues: p.error.issues };
  const o = p.data;
  // Profil "_semua" tidak mengatur kolom/judul (berbeda per laporan).
  if (kode === KODE_EKSPOR_SEMUA) {
    delete o.kolom;
    delete o.judul;
    delete o.judul_sheet;
  }
  if (o.kolom) {
    const lihat = new Set();
    o.kolom = o.kolom.filter((c) => !lihat.has(c.key) && lihat.add(c.key));
  }
  return { ok: true, data: o };
}

export function eksporEfektif(semua = null, override = null) {
  return gabungDalam(gabungDalam({ ...EKSPOR_BAWAAN }, semua ?? {}), override ?? {});
}

/**
 * Terapkan aturan kolom (urutan, ganti judul, sembunyikan) ke daftar kolom asli.
 * Kolom dicocokkan lewat `key` (atau judul aslinya). Kolom yang tidak disebut aturan
 * diletakkan di belakang (urutan asli) — atau disembunyikan bila kolom_lain = 'sembunyi'.
 * @template {{ key: string, header: string }} C
 * @param {C[]} kolom
 * @returns {C[]}
 */
export function terapkanKolom(kolom, cfg) {
  const aturan = cfg?.kolom ?? [];
  if (!aturan.length) return kolom;
  const cari = (a) => kolom.find((c) => c.key === a.key) ?? kolom.find((c) => c.header === a.key);
  const dipakai = new Set();
  const out = [];
  for (const a of aturan) {
    const c = cari(a);
    if (!c || dipakai.has(c)) continue;
    dipakai.add(c);
    if (a.tampil === false) continue;
    out.push(a.label ? { ...c, header: a.label } : c);
  }
  if (cfg.kolom_lain !== 'sembunyi') for (const c of kolom) if (!dipakai.has(c)) out.push(c);
  return out.length ? out : kolom;
}

const pad = (n) => String(n).padStart(2, '0');

/** Render pola nama berkas → nama aman (tanpa ekstensi). */
export function namaBerkas(pola, ctx = {}) {
  const d = ctx.waktu ?? new Date();
  const tgl = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const nilai = {
    berkas: ctx.berkas ?? `${ctx.modul ?? 'data'}-${tgl}`,
    modul: ctx.modul ?? 'data',
    judul: ctx.judul ?? '',
    tanggal: tgl,
    tanggal_id: `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`,
    jam: `${pad(d.getHours())}${pad(d.getMinutes())}`,
    periode: ctx.dari || ctx.sampai ? `${ctx.dari ?? ''}_sd_${ctx.sampai ?? ''}` : '',
    kode_rs: ctx.kode_rs ?? '',
    rs: ctx.rs ?? '',
    pengguna: ctx.pengguna ?? '',
  };
  const s = String(pola || '{berkas}')
    .replace(/\{(\w+)\}/g, (m, k) => (k in nilai ? nilai[k] : ''))
    .replace(/[^\w.-]+/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[_.-]+|[_.-]+$/g, '');
  return s.slice(0, 150) || nilai.berkas.replace(/[^\w.-]+/g, '_');
}

/** Kode format sel Excel dari konfigurasi efektif. */
export function formatSel(cfg) {
  const t = FORMAT_TANGGAL[cfg.format_tanggal] ?? 'dd-mm-yyyy';
  return {
    date: t,
    datetime: `${t} hh:mm`,
    number: FORMAT_ANGKA[cfg.format_angka] ?? '#,##0.##',
    rupiah: FORMAT_RUPIAH[cfg.format_rupiah] ?? '"Rp"#,##0;[Red]-"Rp"#,##0',
  };
}

/** Tanggal "YYYY-MM-DD[ HH:mm[:ss]]" → teks sesuai format_tanggal (untuk CSV). */
export function teksTanggal(v, polaKode, denganJam = false) {
  const m = String(v ?? '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (!m) return v;
  const [, y, mo, d, h, mi] = m;
  const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const t = {
    'dd-mm-yyyy': `${d}-${mo}-${y}`,
    'dd/mm/yyyy': `${d}/${mo}/${y}`,
    'yyyy-mm-dd': `${y}-${mo}-${d}`,
    'd mmmm yyyy': `${Number(d)} ${BULAN[Number(mo) - 1]} ${y}`,
    'd mmm yyyy': `${Number(d)} ${BULAN[Number(mo) - 1].slice(0, 3)} ${y}`,
  }[polaKode] ?? `${d}-${mo}-${y}`;
  return denganJam && h !== undefined ? `${t} ${h}:${mi}` : t;
}

/**
 * Cocokkan nama berkas bawaan dengan daftar entri ekspor (awalan terpanjang).
 * @param {{ kode: string, awalan?: string[] }[]} entri
 */
export function eksporDariBerkas(entri, berkas) {
  const b = String(berkas ?? '');
  let terbaik = null;
  let panjang = 0;
  for (const e of entri) {
    for (const a of e.awalan ?? [e.kode]) {
      // "RL*" = awalan bebas (RL3_1_..., RL5_2_...); selain itu awalan harus diikuti - _ . atau akhir nama.
      const cocok = a.endsWith('*') ? b.startsWith(a.slice(0, -1)) : b === a || (b.startsWith(a) && /[-_.]/.test(b.charAt(a.length)));
      if (cocok && a.length > panjang) {
        terbaik = e;
        panjang = a.length;
      }
    }
  }
  return terbaik;
}
