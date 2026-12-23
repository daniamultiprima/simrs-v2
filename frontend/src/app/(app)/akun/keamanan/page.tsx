import type { Metadata } from "next";
import { Suspense } from "react";
import { AkunKeamananPage } from "@/features/keamanan/akun-keamanan";

export const metadata: Metadata = { title: "Keamanan Akun" };

export default function Page() {
  return (
    <Suspense>
      <AkunKeamananPage />
    </Suspense>
  );
}
