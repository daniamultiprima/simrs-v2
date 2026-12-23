import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { DepositPage } from "@/features/billing/deposit-page";

export const metadata: Metadata = { title: "Deposit Pasien" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <DepositPage />
    </Suspense>
  );
}
