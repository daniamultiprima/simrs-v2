/**
 * /portal/pembayaran-selesai — halaman kembali (return URL) setelah pasien menyelesaikan /
 * menutup halaman pembayaran penyedia (Midtrans Snap, Xendit, Stripe Checkout).
 *
 * KEAMANAN: halaman ini sengaja TIDAK membaca parameter URL apa pun & tidak menampilkan
 * status — status resmi hanya dari server (webhook terverifikasi + cek ke API penyedia),
 * sehingga tautan palsu "pembayaran berhasil" tidak bisa menipu petugas maupun pasien.
 * Isi bilingual (Indonesia/Inggris) di features/portal/portal-pembayaran-selesai.tsx.
 */
import type { Metadata } from "next";
import { PortalPembayaranSelesai } from "@/features/portal/portal-pembayaran-selesai";

export const metadata: Metadata = { title: "Pembayaran" };

export default function Page() {
  return <PortalPembayaranSelesai />;
}
