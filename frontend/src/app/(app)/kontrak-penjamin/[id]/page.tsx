import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { KontrakDetail } from "@/features/kontrak/kontrak-detail";

export const metadata: Metadata = { title: "Detail Kontrak" };

/** /kontrak-penjamin/12 — 12 = id kontrak */
export default async function Page({ params }: PageProps<"/kontrak-penjamin/[id]">) {
  const { id } = await params;
  return (
    <Suspense fallback={<Spinner />}>
      <KontrakDetail id={Number(id)} />
    </Suspense>
  );
}
