import type { Metadata } from "next";
import { Suspense } from "react";
import { Spinner } from "@/components/ui/feedback";
import { LayarAdminPage } from "@/features/display/admin/layar-admin-page";

export const metadata: Metadata = { title: "Layar Informasi (TV)" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <LayarAdminPage />
    </Suspense>
  );
}
