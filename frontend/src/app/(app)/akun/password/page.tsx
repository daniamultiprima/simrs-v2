import type { Metadata } from "next";
import { GantiPasswordForm } from "@/features/pengguna/ganti-password-form";

export const metadata: Metadata = { title: "Ganti Password" };

export default function Page() {
  return <GantiPasswordForm />;
}
