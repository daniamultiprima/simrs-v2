import type { Metadata } from "next";
import { VerifikasiConsent } from "@/features/consent/verifikasi-consent";

export const metadata: Metadata = { title: "Verifikasi Dokumen Persetujuan" };

/** Halaman publik (tanpa login) — dibuka dari QR pada cetakan consent. */
export default async function Page({ params }: PageProps<"/verifikasi/consent/[token]">) {
  const { token } = await params;
  return <VerifikasiConsent token={token} />;
}
