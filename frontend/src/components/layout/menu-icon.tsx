"use client";

/**
 * Ikon menu dinamis. Nama ikon disimpan di database (diatur Super Admin),
 * mis. "stethoscope" — lihat daftar lengkap di https://lucide.dev/icons.
 *
 * PERFORMA: ikon menu bawaan diambil dari daftar statis (menu-icon-registry.ts) —
 * tanpa request tambahan. Hanya nama di luar daftar itu yang dimuat lazy lewat
 * `DynamicIcon` lucide (peta ±1.600 ikon baru diunduh saat benar-benar dibutuhkan).
 */
import { createElement, lazy, Suspense } from "react";
import { Circle } from "lucide-react";
import type { IconName } from "lucide-react/dynamic";
import { MENU_ICONS } from "./menu-icon-registry";

const DynamicIcon = lazy(() => import("lucide-react/dynamic").then((m) => ({ default: m.DynamicIcon })));

export function MenuIcon({ name, className = "size-[18px] shrink-0" }: { name?: string | null; className?: string }) {
  if (!name) return <Circle className={className} />;
  if (Object.hasOwn(MENU_ICONS, name)) return createElement(MENU_ICONS[name], { className });
  return (
    <Suspense fallback={<Circle className={className} />}>
      <DynamicIcon name={name as IconName} className={className} fallback={() => <Circle className={className} />} />
    </Suspense>
  );
}
