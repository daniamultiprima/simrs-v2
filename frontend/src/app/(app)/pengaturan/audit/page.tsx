import type { Metadata } from "next";
import { Suspense } from "react";
import { Spinner } from "@/components/ui/feedback";
import { AuditPage } from "@/features/pengaturan/audit-page";

export const metadata: Metadata = { title: "Jejak Audit" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <AuditPage />
    </Suspense>
  );
}
