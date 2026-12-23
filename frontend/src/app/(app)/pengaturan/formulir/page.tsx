import type { Metadata } from "next";
import { TemplateList } from "@/features/pengaturan/formulir/template-list";

export const metadata: Metadata = { title: "Formulir Asesmen" };

export default function Page() {
  return <TemplateList />;
}
