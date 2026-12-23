import type { Metadata } from "next";
import { PortalBookingBaru } from "@/features/portal/portal-booking";

export const metadata: Metadata = { title: "Booking Baru" };

export default function Page() {
  return <PortalBookingBaru />;
}
