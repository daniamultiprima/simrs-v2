/**
 * Masuk SSO grup RS (publik — /login/* tidak memerlukan sesi, lihat proxy.ts).
 * Token SSO dibaca dari fragmen URL di sisi klien (features/grup-rs/sso-masuk.tsx).
 */
import type { Metadata } from "next";
import { SsoMasuk } from "@/features/grup-rs/sso-masuk";

export const metadata: Metadata = { title: "Masuk lewat grup RS", referrer: "no-referrer" };

export default function Page() {
  return <SsoMasuk />;
}
