/**
 * /portal/korporat — PORTAL MCU KORPORAT untuk HR perusahaan klien (N3-16).
 * Login sendiri (email + kata sandi + OTP), terpisah dari login petugas & portal pasien.
 *
 * <Suspense> wajib: halaman cetak di bawahnya membaca params/searchParams (data runtime). Dengan
 * Cache Components, akses data runtime di luar batas Suspense menggagalkan prerender saat `next build`
 * (pola sama dengan app/cetak/layout.tsx & app/portal/(area)/layout.tsx).
 */
import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { Spinner } from "@/components/ui/feedback";

export const metadata: Metadata = {
  title: { default: "Portal MCU Korporat", template: "%s · Portal MCU Korporat" },
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: ReactNode }) {
  return <Suspense fallback={<Spinner className="min-h-dvh" />}>{children}</Suspense>;
}
