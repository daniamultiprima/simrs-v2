import { CetakShift } from "@/features/billing/cetak-shift";

/** /cetak/shift-kasir/123 — 123 = id shift kasir */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CetakShift id={Number(id)} />;
}
