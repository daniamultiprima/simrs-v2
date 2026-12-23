import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { InvoicePage } from "@/features/kontrak/invoice-page";

export const metadata: Metadata = { title: "Invoice Penjamin" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <InvoicePage />
    </Suspense>
  );
}
