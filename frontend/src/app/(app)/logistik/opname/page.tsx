import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { OpnamePage } from "@/features/logistik/opname-page";

export const metadata: Metadata = { title: "Stock Opname" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <OpnamePage />
    </Suspense>
  );
}
