import type { Metadata } from "next";
import { RegistriImplanPage } from "@/features/registri-implan/registri-page";

export const metadata: Metadata = { title: "Registri Implan & Recall" };

export default function Page() {
  return <RegistriImplanPage />;
}
