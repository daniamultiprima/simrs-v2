/**
 * Halaman login — server component tipis; form-nya client component.
 * Logo, nama RS, slogan, & gambar latar mengikuti pengaturan branding.
 */
import { Suspense } from "react";
import type { Metadata } from "next";
import { cacheLife } from "next/cache";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Masuk" };

/**
 * Tahun hak cipta di footer. PERFORMA: `new Date()` di komponen klien membuat halaman
 * login tidak bisa di-prerender (layar kosong sampai JS termuat) — dihitung di server
 * & di-cache agar kerangka halaman login tampil seketika dari HTML statis.
 */
async function tahunIni() {
  "use cache";
  cacheLife("hours");
  return new Date().getFullYear();
}

export default async function LoginPage() {
  const tahun = await tahunIni();
  return (
    <Suspense>
      <LoginForm tahun={tahun} />
    </Suspense>
  );
}
