import { PasienDetailPage } from "@/features/pasien/pasien-detail-page";

/** /pasien/123 — params di Next.js 16 berupa Promise. */
export default async function Page({ params }: PageProps<"/pasien/[id]">) {
  const { id } = await params;
  return <PasienDetailPage id={Number(id)} />;
}
