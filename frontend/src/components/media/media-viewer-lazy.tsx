"use client";

/**
 * MediaViewer versi LAZY — props identik dengan media-viewer.tsx.
 *
 * PERFORMA: penampil media (zoom/pan, PDF, DICOM, perbandingan) baru diunduh saat
 * pertama kali dibuka, bukan ikut JS awal setiap halaman yang punya galeri/foto
 * (detail pasien, worklist penunjang, alat, SDM). Setelah pernah dibuka komponen tetap
 * terpasang sehingga perilakunya sama dengan sebelumnya.
 */
import { lazy, Suspense, type ComponentProps } from "react";
import type { MediaViewer as MediaViewerAsli } from "./media-viewer";
import { usePernah } from "@/hooks/use-pernah";

const MediaViewerImpl = lazy(() => import("./media-viewer").then((m) => ({ default: m.MediaViewer })));

export function MediaViewer(props: ComponentProps<typeof MediaViewerAsli>) {
  const terpasang = usePernah(props.open);
  if (!terpasang) return null;
  return (
    <Suspense fallback={null}>
      <MediaViewerImpl {...props} />
    </Suspense>
  );
}
