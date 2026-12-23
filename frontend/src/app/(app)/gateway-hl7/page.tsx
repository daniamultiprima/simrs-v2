import type { Metadata } from "next";
import { GatewayHl7Page } from "@/features/gateway-hl7/gateway-hl7-page";

export const metadata: Metadata = { title: "Gateway HL7 / ASTM" };

export default function Page() {
  return <GatewayHl7Page />;
}
