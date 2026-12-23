import type { Metadata } from "next";
import { AmbulansPage } from "@/features/ambulans/ambulans-page";

export const metadata: Metadata = { title: "Ambulans" };

export default function Page() {
  return <AmbulansPage />;
}
