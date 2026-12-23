import { Suspense } from "react";
import { Spinner } from "@/components/ui/feedback";
import { PortalLogin } from "@/features/portal/portal-login";

export default function Page() {
  return (
    <Suspense fallback={<Spinner className="min-h-dvh" />}>
      <PortalLogin />
    </Suspense>
  );
}
