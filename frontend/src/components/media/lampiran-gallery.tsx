"use client";

/**
 * GALERI LAMPIRAN RINGKAS — thumbnail gambar / ikon PDF / DICOM. Klik untuk
 * membuka MediaViewer (zoom, putar, PDF, DICOM). Opsional: pratinjau PDF
 * pertama langsung di halaman (inlinePdf) dan tombol hapus.
 *
 *   <LampiranGallery items={order.lampiran.map(l => ({ id: l.id, url: `/api/v1/lampiran/${l.id}`, name: l.nama_asli, mime: l.mime }))} inlinePdf />
 */
import { useState } from "react";
import { FileText, ScanLine, Trash2 } from "lucide-react";
import { MediaViewer } from "./media-viewer-lazy";
import { PdfViewer } from "./pdf-viewer";
import type { MediaFile } from "./types";

export type GalleryItem = MediaFile & { id: number };

export function LampiranGallery({ items, onDelete, inlinePdf }: { items: GalleryItem[]; onDelete?: (id: number) => void; inlinePdf?: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  const [pdfShown, setPdfShown] = useState(true);
  if (!items.length) return null;
  const firstPdf = items.find((f) => f.mime === "application/pdf");

  return (
    <div className="space-y-3">
      <ul className="flex flex-wrap gap-2">
        {items.map((f, i) => {
          const img = f.mime.startsWith("image/");
          return (
            <li key={f.id} className="group relative">
              <button
                type="button"
                onClick={() => setOpen(i)}
                className="flex h-20 w-28 flex-col items-center justify-center overflow-hidden rounded-lg border border-border bg-surface-2 text-[10px] font-semibold text-muted hover:border-primary-400"
                title={`Buka ${f.name}`}
                aria-label={`Buka ${f.name}`}
              >
                {img ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={f.url} alt="" loading="lazy" className="size-full object-cover" />
                ) : (
                  <>
                    {f.mime === "application/dicom" ? <ScanLine className="mb-1 size-6" /> : <FileText className="mb-1 size-6 text-danger/70" />}
                    <span className="w-full truncate px-1.5">{f.name}</span>
                  </>
                )}
              </button>
              {onDelete && (
                <button
                  type="button"
                  onClick={() => onDelete(f.id)}
                  className="absolute right-1 top-1 grid size-6 place-items-center rounded bg-black/55 text-white opacity-0 hover:bg-danger focus:opacity-100 group-hover:opacity-100"
                  aria-label={`Hapus ${f.name}`}
                >
                  <Trash2 className="size-3" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {inlinePdf && firstPdf && (
        <div>
          <button type="button" className="mb-1 text-xs font-semibold text-primary-700 hover:underline dark:text-primary-300" onClick={() => setPdfShown((s) => !s)}>
            {pdfShown ? "Sembunyikan" : "Tampilkan"} pratinjau {firstPdf.name}
          </button>
          {pdfShown && <PdfViewer url={firstPdf.url} className="h-[520px]" />}
        </div>
      )}
      <MediaViewer files={items} index={open ?? 0} open={open !== null} onOpenChange={(o) => !o && setOpen(null)} />
    </div>
  );
}
