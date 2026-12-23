import type { Metadata } from "next";
import { AuditKlinisPage } from "@/features/mutu-klinis/audit-klinis-page";

export const metadata: Metadata = { title: "Audit Klinis" };

export default function Page() {
  return <AuditKlinisPage />;
}
