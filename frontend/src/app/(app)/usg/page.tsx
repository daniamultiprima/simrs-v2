import type { Metadata } from "next";
import { UsgPage } from "@/features/usg/usg-page";

export const metadata: Metadata = { title: "USG" };

export default function Page() {
  return <UsgPage />;
}
