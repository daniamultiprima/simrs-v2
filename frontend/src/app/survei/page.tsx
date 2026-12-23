import { Suspense } from "react";
import type { Metadata } from "next";
import { SurveiPublik } from "@/features/kepuasan/survei-publik";

export const metadata: Metadata = { title: "Survei Kepuasan Pasien" };

/** Halaman PUBLIK (tanpa login): /survei?unit=KODE_UNIT — dibuka dari QR. */
export default function Page() {
  return (
    <Suspense>
      <SurveiPublik />
    </Suspense>
  );
}
