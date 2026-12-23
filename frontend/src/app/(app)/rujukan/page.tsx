import type { Metadata } from "next";
import { RujukanPage } from "@/features/rujukan/rujukan-page";

export const metadata: Metadata = { title: "Rujukan" };

export default function Page() {
  return <RujukanPage />;
}
