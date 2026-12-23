import type { Metadata } from "next";
import { PortalBookingList } from "@/features/portal/portal-booking";

export const metadata: Metadata = { title: "Booking" };

export default function Page() {
  return <PortalBookingList />;
}
