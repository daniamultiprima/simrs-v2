import type { Metadata } from "next";
import { McuPage } from "@/features/mcu/mcu-page";

export const metadata: Metadata = { title: "Medical Check Up" };

export default function Page() {
  return <McuPage />;
}
