import type { Metadata } from "next";
import { RegistriPage } from "@/features/registri-kjsu/registri-page";

export const metadata: Metadata = { title: "Registri KJSU" };

export default function Page() {
  return <RegistriPage />;
}
