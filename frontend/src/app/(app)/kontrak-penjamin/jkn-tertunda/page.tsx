import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { JknTertundaPage } from "@/features/kontrak/jkn-tertunda-page";

export const metadata: Metadata = { title: "JKN Tertunda (Reaktivasi)" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <JknTertundaPage />
    </Suspense>
  );
}
