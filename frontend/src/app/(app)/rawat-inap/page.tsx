import type { Metadata } from "next";
import { BedBoardPage } from "@/features/rawat-inap/bed-board-page";

export const metadata: Metadata = { title: "Rawat Inap" };

export default function Page() {
  return <BedBoardPage />;
}
