import type { Metadata } from "next";
import { GrupRsMasterPage } from "@/features/grup-rs/master-page";

export const metadata: Metadata = { title: "Master Bersama Grup" };

export default function Page() {
  return <GrupRsMasterPage />;
}
