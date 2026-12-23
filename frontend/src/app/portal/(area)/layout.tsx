/** Area portal yang memerlukan sesi pasien (cookie portal_session). */
import { Suspense, type ReactNode } from "react";
import { Spinner } from "@/components/ui/feedback";
import { PortalShell } from "@/features/portal/portal-shell";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<Spinner className="min-h-dvh" />}>
      <PortalShell>{children}</PortalShell>
    </Suspense>
  );
}
