import type { Metadata } from "next";
import { SdmMasterPage } from "@/features/sdm/master-page";

export const metadata: Metadata = { title: "Master SDM" };
export default function Page() {
  return <SdmMasterPage />;
}
