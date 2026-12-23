import type { Metadata } from "next";
import { ParameterPage } from "@/features/penggajian/parameter-page";

export const metadata: Metadata = { title: "Parameter Gaji & Pajak" };
export default function Page() {
  return <ParameterPage />;
}
