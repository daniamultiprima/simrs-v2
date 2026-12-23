import { Suspense } from "react";
import type { Metadata } from "next";
import { Spinner } from "@/components/ui/feedback";
import { RrtPage } from "@/features/rrt/rrt-page";

export const metadata: Metadata = { title: "RRT / Code Blue" };

export default function Page() {
  return (
    <Suspense fallback={<Spinner />}>
      <RrtPage />
    </Suspense>
  );
}
