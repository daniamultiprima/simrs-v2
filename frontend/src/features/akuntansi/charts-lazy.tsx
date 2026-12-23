"use client";

/**
 * GRAFIK AKUNTANSI LAZY — recharts dimuat hanya saat grafik dirender.
 * Placeholder setinggi grafik asli (charts.tsx) → tanpa pergeseran tata letak.
 */
import { lazy, Suspense, type ComponentProps } from "react";
import type { AgingChart as AgingChartAsli, TrenChart as TrenChartAsli } from "./charts";

const AgingLazy = lazy(() => import("./charts").then((m) => ({ default: m.AgingChart })));
const TrenLazy = lazy(() => import("./charts").then((m) => ({ default: m.TrenChart })));

export function AgingChart(props: ComponentProps<typeof AgingChartAsli>) {
  const tinggi = Math.max(180, Math.min(props.rows.length, 10) * 44 + 70);
  return (
    <Suspense fallback={<div style={{ height: tinggi }} aria-hidden />}>
      <AgingLazy {...props} />
    </Suspense>
  );
}

export function TrenChart(props: ComponentProps<typeof TrenChartAsli>) {
  return (
    <Suspense fallback={<div className="h-64" aria-hidden />}>
      <TrenLazy {...props} />
    </Suspense>
  );
}
