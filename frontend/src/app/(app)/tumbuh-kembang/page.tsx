import type { Metadata } from "next";
import { RegisterTumbuhKembangPage } from "@/features/tumbuh-kembang/register-page";

export const metadata: Metadata = { title: "Register Tumbuh Kembang" };

export default function Page() {
  return <RegisterTumbuhKembangPage />;
}
