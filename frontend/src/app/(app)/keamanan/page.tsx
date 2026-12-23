import type { Metadata } from "next";
import { Suspense } from "react";
import { KeamananPage } from "@/features/keamanan/keamanan-page";

export const metadata: Metadata = { title: "Keamanan & Audit" };

export default function Page() {
  return (
    <Suspense>
      <KeamananPage />
    </Suspense>
  );
}
