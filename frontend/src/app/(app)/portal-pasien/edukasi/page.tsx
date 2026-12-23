import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { PortalEdukasiAdminPage } from "@/features/portal/portal-edukasi-admin";

export const metadata: Metadata = { title: "Edukasi & Akses Keluarga Portal" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <PortalEdukasiAdminPage />
    </Suspense>
  );
}
