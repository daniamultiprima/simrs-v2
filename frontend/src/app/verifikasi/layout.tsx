/**
 * Layout halaman publik verifikasi dokumen (/verifikasi/...).
 * Suspense wajib karena halaman membaca `params` (data per permintaan)
 * — aturan Cache Components Next.js 16.
 */
import { Suspense } from "react";
import { Spinner } from "@/components/ui/feedback";

export default function VerifikasiLayout({ children }: LayoutProps<"/verifikasi">) {
  return <Suspense fallback={<Spinner className="min-h-screen" />}>{children}</Suspense>;
}
