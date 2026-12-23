import type { Metadata } from "next";
import { EdcPage } from "@/features/edc/edc-page";

export const metadata: Metadata = { title: "Terminal EDC" };

export default function Page() {
  return <EdcPage />;
}
