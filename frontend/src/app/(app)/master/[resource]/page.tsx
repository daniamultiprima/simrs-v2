/**
 * /master/<kunci> — halaman master generik.
 * Kunci yang tidak dikenal → 404.
 */
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { MASTER_BY_KEY } from "@/config/master-resources";
import { Spinner } from "@/components/ui/feedback";
import { MasterResourceClient } from "./client";

export default async function Page({ params }: PageProps<"/master/[resource]">) {
  const { resource } = await params;
  if (!MASTER_BY_KEY[resource]) notFound();
  return (
    <Suspense fallback={<Spinner />}>
      <MasterResourceClient resourceKey={resource} />
    </Suspense>
  );
}
