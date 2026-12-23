/**
 * DRAF OTOMATIS FORMULIR KLINIS — logika murni (tanpa React) — N2-35.
 *
 * Dipakai oleh `hooks/use-draf-otomatis.ts`. Dipisah agar bisa diuji langsung dengan
 * Node (`node scripts/uji-draf-otomatis.mjs`) tanpa kerangka uji: berkas ini SENGAJA tidak
 * mengimpor apa pun (tanpa alias `@/`) dan hanya memakai sintaks TypeScript yang bisa
 * "dilucuti" Node (tanpa enum/namespace).
 *
 * Penyimpanan: localStorage, satu entri per (pengguna, kunjungan, formulir[, entri yang diubah]):
 *   simrs-draf:v1:u<userId>:k<kunjunganId>:<form>[:e<entriId>]  →  AmplopDraf (JSON)
 * Metadata waktu (`t`, `exp`) polos agar pembersihan kedaluwarsa & pemangkasan tidak perlu
 * mendekripsi; ISI (nilai formulir) dienkripsi AES-GCM 256.
 *
 * ENKRIPSI "RINGAN" — BATASAN (baca sebelum mengandalkannya):
 *  - Kunci AES diturunkan (HKDF-SHA-256) dari id pengguna + garam acak per-peramban yang juga
 *    disimpan di localStorage. Tujuannya HANYA agar isi klinis tidak terbaca polos di DevTools,
 *    berkas profil peramban, cadangan disk, atau ekstensi yang sekadar memindai localStorage.
 *  - Ini BUKAN perlindungan terhadap orang yang memegang peramban/profil yang sama dan mau
 *    berusaha: garam ada di perangkat yang sama dan id pengguna mudah ditebak, jadi kunci dapat
 *    diturunkan ulang. Keamanan sebenarnya tetap di server (sesi, izin, aturan akses RM).
 *  - Data terikat ke kunci penyimpanannya (AAD = nama kunci): amplop yang dipindah ke kunci
 *    pengguna/kunjungan lain gagal didekripsi lalu dibuang.
 *  - Tanpa WebCrypto (`crypto.subtle` hanya ada di konteks aman: HTTPS atau localhost) draf
 *    TIDAK disimpan sama sekali (tidak pernah disimpan polos).
 */

export const DRAF_PREFIKS = "simrs-draf:v1:";
export const KUNCI_GARAM = "simrs-draf:garam";
/** Draf lebih tua dari ini dibuang otomatis (listrik padam/tab tertutup jarang lebih lama). */
export const MASA_BERLAKU_MS = 7 * 24 * 3_600_000;
/** Batas ukuran isi (karakter JSON sebelum enkripsi) — formulir klinis wajar jauh di bawahnya. */
export const BATAS_UKURAN = 256 * 1024;
/** Batas jumlah draf per pengguna di satu peramban; yang tertua dipangkas. */
export const BATAS_JUMLAH_PER_PENGGUNA = 30;

/** Subset `Storage` yang dipakai (bisa diganti tiruan saat uji). Semua akses dibungkus try/catch. */
export type PenyimpananDraf = {
  readonly length: number;
  key(i: number): string | null;
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
};

export type KonteksDraf = {
  userId: number;
  kunjunganId: number;
  /** Nama formulir: huruf/angka/`-`/`_`, mis. "cppt", "asesmen-t12". */
  form: string;
  /** Id entri yang sedang diubah (kosong = entri baru). */
  entriId?: number | string | null;
};

export type AmplopDraf = { v: 1; t: number; exp: number; iv: string; ct: string };
export type IsiDraf = { nilai: unknown; versi: string | null };

const POLA_SEGMEN = /^[A-Za-z0-9_-]{1,64}$/;

/** Nama kunci localStorage untuk satu draf. Melempar galat bila konteks tidak sah (salah pakai). */
export function kunciDraf({ userId, kunjunganId, form, entriId }: KonteksDraf): string {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("userId draf tidak sah");
  if (!Number.isSafeInteger(kunjunganId) || kunjunganId <= 0) throw new Error("kunjunganId draf tidak sah");
  if (!POLA_SEGMEN.test(form)) throw new Error(`Nama formulir draf tidak sah: ${form}`);
  let k = `${prefiksPengguna(userId)}k${kunjunganId}:${form}`;
  if (entriId !== undefined && entriId !== null && entriId !== "") {
    const e = String(entriId);
    if (!POLA_SEGMEN.test(e)) throw new Error(`Id entri draf tidak sah: ${e}`);
    k += `:e${e}`;
  }
  return k;
}

export function prefiksPengguna(userId: number) {
  return `${DRAF_PREFIKS}u${userId}:`;
}

/** JSON dengan urutan kunci objek stabil (untuk membandingkan isi formulir). */
export function stabilJson(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) => {
    if (x && typeof x === "object" && !Array.isArray(x)) {
      const o = x as Record<string, unknown>;
      return Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
    }
    return x;
  }) ?? "";
}

export function samaNilai(a: unknown, b: unknown) {
  return stabilJson(a) === stabilJson(b);
}

/** Sidik jari pendek (FNV-1a 32-bit, heksadesimal) — untuk mendeteksi data asal yang berubah, BUKAN keamanan. */
export function sidikJari(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** Kosong = tidak ada isian berarti: "", spasi, null, undefined, false, [], {} (rekursif). */
export function nilaiKosong(v: unknown): boolean {
  if (v === undefined || v === null || v === false) return true;
  if (typeof v === "string") return v.trim() === "";
  if (Array.isArray(v)) return v.every(nilaiKosong);
  if (typeof v === "object") return Object.values(v as Record<string, unknown>).every(nilaiKosong);
  return false; // angka (termasuk 0) & true dianggap isian
}

/** WebCrypto (AES-GCM + HKDF) tersedia? Tidak tersedia di HTTP non-localhost. */
export function enkripsiTersedia(c: Crypto | undefined): c is Crypto {
  return Boolean(c?.subtle && typeof c.getRandomValues === "function");
}

// ── base64 ──────────────────────────────────────────────────────────────────
export function keBase64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s);
}

export function dariBase64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const utf8 = (s: string) => new TextEncoder().encode(s);

// ── garam & kunci ───────────────────────────────────────────────────────────
/**
 * Garam acak per-peramban (16 byte). Dibuat sekali lalu dipakai ulang.
 * null bila localStorage tidak bisa dibaca/ditulis (mode privat ketat/penuh) — tanpa garam
 * yang menetap, draf tidak bisa didekripsi lagi nanti, jadi autosave dinonaktifkan.
 */
export function ambilAtauBuatGaram(s: PenyimpananDraf, c: Crypto): Uint8Array<ArrayBuffer> | null {
  try {
    const ada = s.getItem(KUNCI_GARAM);
    if (ada) {
      try {
        const g = dariBase64(ada);
        if (g.length === 16) return g;
      } catch {
        /* garam rusak → diganti di bawah */
      }
    }
    const baru = c.getRandomValues(new Uint8Array(16));
    s.setItem(KUNCI_GARAM, keBase64(baru));
    // Garam baru → draf lama (bila ada) tidak bisa didekripsi lagi; dibuang saat dibaca.
    return s.getItem(KUNCI_GARAM) === keBase64(baru) ? baru : null;
  } catch {
    return null;
  }
}

/** Kunci AES-GCM 256 (tidak bisa diekspor) dari id pengguna + garam peramban. */
export async function turunkanKunci(c: Crypto, userId: number, garam: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const bahan = await c.subtle.importKey("raw", utf8(`simrs-draf-otomatis|pengguna:${userId}`), "HKDF", false, ["deriveKey"]);
  return c.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: garam, info: utf8("simrs-draf-otomatis/aes-gcm/v1") },
    bahan,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Enkripsi isi draf. `kunciSimpan` dipakai sebagai AAD (draf terikat ke kuncinya). */
export async function enkripsiDraf(c: Crypto, kunci: CryptoKey, kunciSimpan: string, isi: IsiDraf, sekarang: number): Promise<AmplopDraf> {
  const iv = c.getRandomValues(new Uint8Array(12));
  const ct = await c.subtle.encrypt({ name: "AES-GCM", iv, additionalData: utf8(kunciSimpan) }, kunci, utf8(JSON.stringify(isi)));
  return { v: 1, t: sekarang, exp: sekarang + MASA_BERLAKU_MS, iv: keBase64(iv), ct: keBase64(new Uint8Array(ct)) };
}

/** Dekripsi; null bila kunci salah/data rusak/dipindah ke kunci lain. */
export async function dekripsiDraf(c: Crypto, kunci: CryptoKey, kunciSimpan: string, a: AmplopDraf): Promise<IsiDraf | null> {
  try {
    const pt = await c.subtle.decrypt({ name: "AES-GCM", iv: dariBase64(a.iv), additionalData: utf8(kunciSimpan) }, kunci, dariBase64(a.ct));
    const isi = JSON.parse(new TextDecoder().decode(pt)) as Partial<IsiDraf> | null;
    if (!isi || typeof isi !== "object" || !("nilai" in isi)) return null;
    return { nilai: isi.nilai, versi: typeof isi.versi === "string" ? isi.versi : null };
  } catch {
    return null;
  }
}

// ── akses localStorage ──────────────────────────────────────────────────────
/** Baca & validasi amplop. null bila tidak ada/rusak (yang rusak sekalian dihapus). */
export function bacaAmplop(s: PenyimpananDraf, kunciSimpan: string): AmplopDraf | null {
  try {
    const mentah = s.getItem(kunciSimpan);
    if (!mentah) return null;
    const a = JSON.parse(mentah) as Partial<AmplopDraf> | null;
    if (a && a.v === 1 && Number.isFinite(a.t) && Number.isFinite(a.exp) && typeof a.iv === "string" && typeof a.ct === "string") return a as AmplopDraf;
    s.removeItem(kunciSimpan);
    return null;
  } catch {
    hapusKunci(s, kunciSimpan);
    return null;
  }
}

export function hapusKunci(s: PenyimpananDraf, kunciSimpan: string) {
  try {
    s.removeItem(kunciSimpan);
  } catch {
    /* localStorage diblokir — tidak ada yang bisa dihapus */
  }
}

/** Semua kunci draf (opsional: milik satu pengguna). */
export function daftarKunciDraf(s: PenyimpananDraf, userId?: number): string[] {
  const awalan = userId === undefined ? DRAF_PREFIKS : prefiksPengguna(userId);
  const out: string[] = [];
  try {
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k && k.startsWith(awalan)) out.push(k);
    }
  } catch {
    /* abaikan */
  }
  return out;
}

/** Waktu simpan amplop tanpa mendekripsi (0 bila rusak). */
function waktuAmplop(s: PenyimpananDraf, k: string) {
  try {
    const a = JSON.parse(s.getItem(k) ?? "null") as Partial<AmplopDraf> | null;
    return a && Number.isFinite(a.t) ? (a.t as number) : 0;
  } catch {
    return 0;
  }
}

/** Buang draf kedaluwarsa/rusak milik SEMUA pengguna. Mengembalikan jumlah yang dihapus. */
export function bersihkanKedaluwarsa(s: PenyimpananDraf, sekarang: number): number {
  let n = 0;
  for (const k of daftarKunciDraf(s)) {
    const a = bacaAmplop(s, k);
    if (!a) {
      n++; // rusak → sudah dihapus oleh bacaAmplop
      continue;
    }
    if (a.exp <= sekarang || a.t > sekarang + 3_600_000) {
      // kedaluwarsa, atau bertanggal jauh di masa depan (jam perangkat sempat salah) → buang
      hapusKunci(s, k);
      n++;
    }
  }
  return n;
}

/** Hapus semua draf milik satu pengguna (dipakai saat keluar secara sengaja). */
export function hapusDrafPengguna(s: PenyimpananDraf, userId: number): number {
  const ks = daftarKunciDraf(s, userId);
  ks.forEach((k) => hapusKunci(s, k));
  return ks.length;
}

/** Jumlah draf milik pengguna yang belum kedaluwarsa. */
export function jumlahDrafPengguna(s: PenyimpananDraf, userId: number, sekarang: number): number {
  return daftarKunciDraf(s, userId).filter((k) => {
    const a = bacaAmplop(s, k);
    return Boolean(a && a.exp > sekarang);
  }).length;
}

/** Sisakan paling banyak `maks` draf terbaru milik pengguna (kecuali `jaga` yang selalu disimpan). */
export function pangkasDraf(s: PenyimpananDraf, userId: number, maks: number, jaga?: string): number {
  const urut = daftarKunciDraf(s, userId)
    .filter((k) => k !== jaga)
    .map((k) => ({ k, t: waktuAmplop(s, k) }))
    .sort((a, b) => b.t - a.t);
  const sisa = Math.max(0, maks - (jaga ? 1 : 0));
  const buang = urut.slice(sisa);
  buang.forEach(({ k }) => hapusKunci(s, k));
  return buang.length;
}

/**
 * Tulis amplop. Bila penyimpanan penuh: buang draf kedaluwarsa & pangkas draf lama pengguna
 * ini lalu coba sekali lagi. false bila tetap gagal.
 */
export function tulisAmplop(s: PenyimpananDraf, kunciSimpan: string, a: AmplopDraf, userId: number, sekarang: number): boolean {
  const teks = JSON.stringify(a);
  try {
    s.setItem(kunciSimpan, teks);
  } catch {
    bersihkanKedaluwarsa(s, sekarang);
    pangkasDraf(s, userId, Math.floor(BATAS_JUMLAH_PER_PENGGUNA / 2), kunciSimpan);
    try {
      s.setItem(kunciSimpan, teks);
    } catch {
      return false;
    }
  }
  pangkasDraf(s, userId, BATAS_JUMLAH_PER_PENGGUNA, kunciSimpan);
  return true;
}
