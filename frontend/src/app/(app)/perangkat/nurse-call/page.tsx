import type { Metadata } from "next";
import { NurseCallPage } from "@/features/perangkat/nurse-call-page";

export const metadata: Metadata = { title: "Nurse Call" };

export default function Page() {
  return <NurseCallPage />;
}
