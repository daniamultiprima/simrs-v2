import type { Metadata } from "next";
import Link from "next/link";
import { BarChart3 } from "lucide-react";
import { PenunjangWorklistPage } from "@/features/penunjang/worklist-page";

export const metadata: Metadata = { title: "Mikrobiologi" };

export default function Page() {
  return (
    <PenunjangWorklistPage
      jenis="MIKRO"
      extraActions={
        <Link href="/mikrobiologi/antibiogram" className="inline-flex h-10 items-center gap-2 rounded-xl border border-border-strong px-4 text-sm font-semibold hover:bg-surface-2">
          <BarChart3 className="size-4" /> Antibiogram
        </Link>
      }
    />
  );
}
