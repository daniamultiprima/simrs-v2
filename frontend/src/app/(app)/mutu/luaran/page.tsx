import type { Metadata } from "next";
import { LuaranPage } from "@/features/mutu-klinis/luaran-page";

export const metadata: Metadata = { title: "Indikator Luaran Klinis" };

export default function Page() {
  return <LuaranPage />;
}
