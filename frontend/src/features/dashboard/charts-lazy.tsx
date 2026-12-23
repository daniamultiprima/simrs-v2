"use client";

/**
 * GRAFIK LAZY — pembungkus TrendChart & HBarChart (charts.tsx) yang memuat recharts
 * hanya saat grafik benar-benar dirender.
 *
 * PERFORMA: recharts (±100 KB gzip) tidak lagi ikut JS awal dashboard / laporan.
 * Placeholder memakai tinggi yang SAMA dengan grafik akhir → tidak ada pergeseran
 * tata letak (CLS) saat grafik selesai dimuat. Props identik dengan versi asli.
 */
import { lazy, Suspense, type ComponentProps } from "react";
import type { HBarChart as HBarChartAsli, TrendChart as TrendChartAsli } from "./charts";

const TrendLazy = lazy(() => import("./charts").then((m) => ({ default: m.TrendChart })));
const HBarLazy = lazy(() => import("./charts").then((m) => ({ default: m.HBarChart })));

/** Unduh modul grafik lebih awal (mis. saat data mulai dimuat) agar grafik tampil tanpa jeda. */
export function preloadCharts() {
  void import("./charts");
}

export function TrendChart(props: ComponentProps<typeof TrendChartAsli>) {
  // Legend (16px) + mt-3 (12px) bila > 1 seri; selalu ada mt-3 di area grafik.
  const tinggi = (props.height ?? 260) + (props.series.length > 1 ? 28 : 12);
  return (
    <Suspense fallback={<div style={{ height: tinggi }} aria-hidden />}>
      <TrendLazy {...props} />
    </Suspense>
  );
}

export function HBarChart(props: ComponentProps<typeof HBarChartAsli>) {
  const tinggi = Math.max(120, props.data.length * 34 + 16);
  return (
    <Suspense fallback={<div style={{ height: tinggi }} aria-hidden />}>
      <HBarLazy {...props} />
    </Suspense>
  );
}
