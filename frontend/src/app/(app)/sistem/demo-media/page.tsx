import type { Metadata } from "next";
import { DemoMedia } from "./demo-media";

export const metadata: Metadata = { title: "Demo Komponen Media" };

export default function Page() {
  return <DemoMedia />;
}
