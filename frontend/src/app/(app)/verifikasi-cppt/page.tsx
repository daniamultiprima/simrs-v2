import type { Metadata } from "next";
import { VerifikasiCppt } from "./verifikasi-cppt";

export const metadata: Metadata = { title: "Verifikasi CPPT" };

export default function Page() {
  return <VerifikasiCppt />;
}
