import { Suspense } from "react";
import { CetakLabelCssd } from "@/features/cssd/cetak-label";

/** /cetak/cssd-label?ids=1,2,3 — label kemasan steril (No. paket, lot/load, tgl steril, kedaluwarsa). */
export default function Page() {
  return (
    <Suspense>
      <CetakLabelCssd />
    </Suspense>
  );
}
