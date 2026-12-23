import { Suspense } from "react";
import { CetakLabelAlat } from "@/features/alat/cetak-label";

/** /cetak/label-alat?ids=1,2,3 — lembar stiker QR inventaris alat. */
export default function Page() {
  return (
    <Suspense>
      <CetakLabelAlat />
    </Suspense>
  );
}
