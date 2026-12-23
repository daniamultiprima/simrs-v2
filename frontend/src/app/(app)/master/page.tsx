import type { Metadata } from "next";
import { MasterIndexPage } from "@/features/master/master-index-page";

export const metadata: Metadata = { title: "Master Data" };

export default function Page() {
  return <MasterIndexPage />;
}
