import { Suspense } from "react";
import { CetakLabelUdd } from "@/features/farmasi-klinis/cetak-udd-label";

/** /cetak/udd-label?unit_id=&tanggal= — label dosis UDD (disiapkan/dikirim) per ruangan & tanggal. */
export default function Page() {
  return (
    <Suspense>
      <CetakLabelUdd />
    </Suspense>
  );
}
