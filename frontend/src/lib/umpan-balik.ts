/**
 * UMPAN BALIK MUTASI — toast seragam untuk simpan/ubah/hapus/proses.
 *
 *   try {
 *     await simpan.mutateAsync(body);
 *     toast.success("Data disimpan");
 *   } catch (e) {
 *     toastGagal(e, { setFields: setErr });   // toast + rincian per kolom, kolom form ikut merah
 *     toastGagal(e, { label: { tarif: "Tarif" } }); // label kolom opsional untuk pesan generik
 *   }
 *
 * Pakai `mutateAsync` + try/catch (bukan callback `mutate(x, { onSuccess })`): callback per-panggilan
 * HILANG bila komponen sudah unmount (mis. modal ditutup / pindah halaman) sebelum server menjawab,
 * sehingga pengguna tidak tahu simpannya gagal.
 */
import { toast } from "sonner";
import { ApiError, errorMessage } from "./api";

/** Pesan server yang tidak menyebut kolomnya sendiri ("Wajib diisi") → perlu label kolom. */
const GENERIK = /^(wajib diisi|wajib dipilih|harus angka|harus bilangan bulat|harus berupa angka|tidak boleh negatif|pilihan tidak valid|format tidak valid|nominal tidak valid|tidak valid|terlalu (panjang|kecil|besar)|minimal .*|maksimal .*|harus (lebih|kurang) .*|sudah dipakai data lain)$/i;

/**
 * Label manusiawi dari kunci kolom bila pemanggil tidak memberi label:
 * "pasien_id" → "Pasien", "tanggal_lahir" → "Tanggal lahir", "items.0.qty" → "Qty (baris 1)".
 */
function labelKolom(k: string) {
  const bagian = k.split(".");
  const baris = bagian.filter((x) => /^\d+$/.test(x)).map((x) => Number(x) + 1);
  const nama = (bagian.filter((x) => !/^\d+$/.test(x)).pop() ?? k)
    .replace(/_id$/, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .toLowerCase();
  const teks = nama.charAt(0).toUpperCase() + nama.slice(1);
  return baris.length ? `${teks} (baris ${baris.join(".")})` : teks;
}

/**
 * Rincian galat per kolom dari ApiError (maks. `maks` baris), atau undefined.
 * Hanya PESAN yang ditampilkan (tanpa kunci mentah); label kolom ditambahkan hanya bila pesannya
 * generik ("Wajib diisi") — dari `label` pemanggil atau dirapikan dari nama kolom. Pesan yang sama
 * dengan pesan utama (`kecuali`) atau yang berulang dibuang.
 */
export function rincianGalat(err: unknown, o: { maks?: number; label?: Record<string, string>; kecuali?: string } = {}): string | undefined {
  if (!(err instanceof ApiError) || !err.fields) return undefined;
  const maks = o.maks ?? 4;
  const lihat = new Set<string>(o.kecuali ? [o.kecuali.trim().toLowerCase()] : []);
  const baris: string[] = [];
  for (const [k, v] of Object.entries(err.fields)) {
    if (typeof v !== "string" || !v.trim()) continue;
    const pesan = v.trim();
    const teks = k !== "_" && (o.label?.[k] || GENERIK.test(pesan)) ? `${o.label?.[k] ?? labelKolom(k)}: ${pesan}` : pesan;
    const kunci = teks.toLowerCase();
    if (lihat.has(kunci) || lihat.has(pesan.toLowerCase())) continue;
    lihat.add(kunci);
    baris.push(teks);
  }
  if (!baris.length) return undefined;
  const sisa = baris.length - maks;
  return baris.slice(0, maks).join("\n") + (sisa > 0 ? `\n…dan ${sisa} isian lain` : "");
}

/**
 * Tampilkan toast galat (pesan + rincian per kolom) dan — bila diberikan — teruskan galat
 * per kolom ke form (`setFields`, mis. setter state `err` atau adaptor setError react-hook-form).
 */
export function toastGagal(err: unknown, o: { judul?: string; setFields?: (f: Record<string, string>) => void; label?: Record<string, string> } = {}) {
  if (err instanceof ApiError && err.fields && o.setFields) o.setFields(err.fields);
  const pesan = errorMessage(err);
  // Pesan utama tidak diulang di rincian (mis. "Password lama salah" + "oldPassword: Password lama salah").
  const rinci = rincianGalat(err, { label: o.label, kecuali: pesan });
  toast.error(o.judul ? `${o.judul}: ${pesan}` : pesan, rinci ? { description: rinci, classNames: { description: "whitespace-pre-line" } } : undefined);
}
