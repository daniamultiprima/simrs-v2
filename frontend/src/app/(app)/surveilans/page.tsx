import type { Metadata } from "next";
import { SurveilansPage } from "@/features/surveilans/surveilans-page";

export const metadata: Metadata = { title: "Pelaporan Program & Surveilans" };

export default function Page() {
  return <SurveilansPage />;
}
