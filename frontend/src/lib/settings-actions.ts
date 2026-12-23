"use server";

/**
 * SERVER ACTION — segarkan cache pengaturan publik (lib/settings-server.ts) segera
 * setelah admin menyimpan Identitas RS / Tampilan / Aplikasi.
 *
 * Tanpa ini, halaman yang dimuat ulang (dan pengguna lain) masih melihat nama RS,
 * logo, warna, judul tab, favicon, & footer LAMA sampai cache server kedaluwarsa
 * (cacheLife "minutes") — admin mengira penyimpanannya gagal.
 *
 * KEAMANAN: hanya pengguna yang sesinya sah (diverifikasi ke backend memakai cookie
 * miliknya) yang dapat memicu penyegaran. Aksi ini tidak mengubah data apa pun.
 */
import { cookies } from "next/headers";
import { updateTag } from "next/cache";
import { PENGATURAN_PUBLIK_TAG } from "./settings-tag";

const BACKEND_URL = process.env.BACKEND_URL ?? "http://localhost:4000";

export async function segarkanPengaturanPublik(): Promise<boolean> {
  const cookie = (await cookies()).toString();
  if (!cookie) return false;
  try {
    const res = await fetch(`${BACKEND_URL}/api/v1/auth/me`, {
      headers: { cookie, "X-Requested-With": "simrs" },
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return false;
  } catch {
    return false;
  }
  updateTag(PENGATURAN_PUBLIK_TAG);
  return true;
}
