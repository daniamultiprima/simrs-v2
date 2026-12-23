import type { Metadata } from "next";
import { OdontogramPage } from "@/features/odontogram/odontogram-page";

export const metadata: Metadata = { title: "Odontogram" };

export default function Page() {
  return <OdontogramPage />;
}
