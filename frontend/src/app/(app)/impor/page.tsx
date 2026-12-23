import type { Metadata } from "next";
import { ImporPage } from "@/features/impor/impor-page";

export const metadata: Metadata = { title: "Impor Data" };

export default function Page() {
  return <ImporPage />;
}
