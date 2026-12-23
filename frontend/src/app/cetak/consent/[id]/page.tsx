import { CetakConsent } from "@/features/consent/cetak-consent";

export default async function Page({ params }: PageProps<"/cetak/consent/[id]">) {
  const { id } = await params;
  return <CetakConsent id={Number(id)} />;
}
