import type { Metadata } from "next";
import { ImagingPage } from "@/features/satusehat/imaging-page";

export const metadata: Metadata = { title: "ImagingStudy (ACSN)" };

export default function Page() {
  return <ImagingPage />;
}
