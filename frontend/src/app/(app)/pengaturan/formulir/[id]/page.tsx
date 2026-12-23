/**
 * /pengaturan/formulir/baru  → template baru
 * /pengaturan/formulir/12    → ubah template id 12
 */
import { notFound } from "next/navigation";
import { TemplateEditor } from "@/features/pengaturan/formulir/template-editor";

export default async function Page({ params }: PageProps<"/pengaturan/formulir/[id]">) {
  const { id } = await params;
  if (id === "baru") return <TemplateEditor id={null} />;
  const n = Number(id);
  if (!Number.isSafeInteger(n) || n <= 0) notFound();
  return <TemplateEditor id={n} />;
}
