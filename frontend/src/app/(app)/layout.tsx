/**
 * Layout untuk semua halaman yang memerlukan login (grup "(app)").
 * Nama folder dalam kurung tidak muncul di URL: src/app/(app)/pasien → /pasien
 */
import { Suspense } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { Spinner } from "@/components/ui/feedback";
import { BtgDialogHost } from "@/features/keamanan/btg-dialog";
import { PwaPetugas } from "@/features/aplikasi-petugas/pwa-petugas";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <Suspense fallback={<Spinner className="min-h-screen" />}>
      <AppShell>
        <Suspense fallback={<Spinner />}>{children}</Suspense>
        {/* KEAMANAN: dialog akses darurat untuk rekam medis pasien rahasia */}
        <BtgDialogHost />
        {/* N2-30: service worker aplikasi petugas + sinkron langganan push perangkat */}
        <PwaPetugas />
      </AppShell>
    </Suspense>
  );
}
