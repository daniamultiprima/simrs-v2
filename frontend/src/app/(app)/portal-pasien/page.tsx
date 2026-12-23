import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { PortalAdminPage } from "@/features/portal/portal-admin-page";

export const metadata: Metadata = { title: "Portal Pasien" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <PortalAdminPage />
    </Suspense>
  );
}
