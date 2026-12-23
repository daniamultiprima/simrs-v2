/**
 * Layout halaman cetak (/cetak/...) — tanpa sidebar & topbar.
 * Tetap butuh login (dicek oleh proxy.ts & oleh API backend).
 */
import { Suspense } from "react";
import { Spinner } from "@/components/ui/feedback";

export default function CetakLayout({ children }: LayoutProps<"/">) {
  return <Suspense fallback={<Spinner className="min-h-screen" />}>{children}</Suspense>;
}
