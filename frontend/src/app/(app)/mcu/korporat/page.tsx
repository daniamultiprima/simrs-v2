import type { Metadata } from "next";
import { McuKorporatAdminPage } from "@/features/mcu-korporat/admin-page";

export const metadata: Metadata = { title: "Portal MCU Korporat" };

export default function Page() {
  return <McuKorporatAdminPage />;
}
