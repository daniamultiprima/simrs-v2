import type { Metadata } from "next";
import { BiometrikPage } from "@/features/bpjs/pages/biometrik-page";

export const metadata: Metadata = { title: "Kepatuhan Biometrik SEP" };

export default function Page() {
  return <BiometrikPage />;
}
