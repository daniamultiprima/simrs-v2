"use client";

/**
 * MEDIA VIEWER — jendela layar penuh untuk melihat lampiran medis.
 *
 *   const [open, setOpen] = useState(false);
 *   <MediaViewer files={[{ url: "/api/v1/lampiran/7", name: "thorax.jpg", mime: "image/jpeg" }]} open={open} onOpenChange={setOpen} />
 *
 * GAMBAR : zoom (scroll / cubit / tombol / klik ganda), geser, putar 90° kiri-kanan,
 *          balik horizontal/vertikal, kecerahan, kontras, negatif (berguna untuk
 *          foto rontgen), pas layar / ukuran asli, layar penuh, unduh, cetak,
 *          mode BANDINGKAN dua gambar berdampingan dengan zoom tersinkron.
 * PDF    : penampil PDF lengkap (lihat PdfViewer).
 * DICOM  : citra radiologi tak terkompresi dengan window/level (seret mouse).
 * Keyboard: ← → ganti berkas · + − zoom · 0 reset · R putar · F layar penuh · Esc tutup.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { TransformComponent, TransformWrapper, type ReactZoomPanPinchRef } from "react-zoom-pan-pinch";
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  Contrast,
  Download,
  FileText,
  FlipHorizontal2,
  FlipVertical2,
  Image as ImageIcon,
  Loader2,
  Maximize,
  Minimize,
  Move,
  Printer,
  RotateCcw,
  RotateCw,
  ScanLine,
  SlidersHorizontal,
  Sun,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { cn } from "@/lib/cn";
import type { MediaFile } from "./types";
import { downloadBlob, fetchFileBlob, printBlob } from "./fetch-file";
import { PdfViewer } from "./pdf-viewer";
import { parseDicomFile, renderDicomFrame, type DicomImage } from "./dicom";

type Adjust = { rotate: number; flipH: boolean; flipV: boolean; brightness: number; contrast: number; invert: boolean };
const DEFAULT_ADJUST: Adjust = { rotate: 0, flipH: false, flipV: false, brightness: 100, contrast: 100, invert: false };

const kind = (mime: string) => (mime === "application/pdf" ? "pdf" : mime === "application/dicom" ? "dicom" : mime.startsWith("image/") ? "image" : "other");

/** Muat file sebagai Blob + object URL (dengan cache selama viewer terbuka). */
function useBlob(file: MediaFile | undefined, cache: Map<string, { blob: Blob; href: string }>) {
  const [state, setState] = useState<{ blob: Blob; href: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!file) return;
    const hit = cache.get(file.url);
    if (hit) {
      setState(hit);
      setError(null);
      return;
    }
    const ctrl = new AbortController();
    setState(null);
    setError(null);
    fetchFileBlob(file.url, ctrl.signal)
      .then((blob) => {
        const v = { blob, href: URL.createObjectURL(blob) };
        cache.set(file.url, v);
        setState(v);
      })
      .catch((e) => !ctrl.signal.aborted && setError(e.message));
    return () => ctrl.abort();
  }, [file, cache]);
  return { state, error };
}

// ---------------------------------------------------------------------------
// Panel gambar yang bisa di-zoom
// ---------------------------------------------------------------------------
function ImagePane({
  href,
  adjust,
  zoomRef,
  onTransformed,
  fitRef,
}: {
  href: string;
  adjust: Adjust;
  zoomRef: (r: ReactZoomPanPinchRef | null) => void;
  onTransformed?: (r: ReactZoomPanPinchRef) => void;
  /** Diisi faktor "pas layar" agar tombol 1:1 tahu skala ukuran asli. */
  fitRef?: { current: number };
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [box, setBox] = useState({ w: 800, h: 600 });

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Ukuran tampil "pas layar" memperhitungkan rotasi (90°/270° menukar lebar-tinggi).
  const rotated = adjust.rotate % 180 !== 0;
  const nw = natural?.w ?? 1;
  const nh = natural?.h ?? 1;
  const fit = natural ? Math.min((box.w - 24) / (rotated ? nh : nw), (box.h - 24) / (rotated ? nw : nh), 1) : 1;
  const w = nw * fit;
  const h = nh * fit;
  useEffect(() => {
    if (fitRef) fitRef.current = fit;
  }, [fit, fitRef]);
  const filter = `brightness(${adjust.brightness}%) contrast(${adjust.contrast}%)${adjust.invert ? " invert(1)" : ""}`;
  const transform = `rotate(${adjust.rotate}deg) scale(${adjust.flipH ? -1 : 1}, ${adjust.flipV ? -1 : 1})`;

  return (
    <div ref={boxRef} className="relative h-full w-full">
      <TransformWrapper
        ref={zoomRef}
        minScale={0.2}
        maxScale={12}
        centerOnInit
        limitToBounds={false}
        doubleClick={{ mode: "toggle", step: 1.5 }}
        wheel={{ step: 0.12 }}
        onTransform={onTransformed ? (r) => onTransformed(r) : undefined}
      >
        <TransformComponent wrapperStyle={{ width: "100%", height: "100%" }} contentStyle={{ width: box.w, height: box.h, display: "grid", placeItems: "center" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={href}
            alt=""
            draggable={false}
            onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            style={{ width: w, height: h, filter, transform, transition: "transform 150ms ease", maxWidth: "none" }}
            className="select-none"
          />
        </TransformComponent>
      </TransformWrapper>
      {natural && (
        <span className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/50 px-2 py-0.5 text-[11px] text-white/80">
          {natural.w} × {natural.h}px
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Panel DICOM
// ---------------------------------------------------------------------------
function DicomPane({ blob, zoomRef, adjust }: { blob: Blob; zoomRef: (r: ReactZoomPanPinchRef | null) => void; adjust: Adjust }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [img, setImg] = useState<DicomImage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [frame, setFrame] = useState(0);
  const [wl, setWl] = useState({ c: 0, w: 1 });
  const [tool, setTool] = useState<"pan" | "wl">("wl");
  const drag = useRef<{ x: number; y: number; c: number; w: number } | null>(null);

  useEffect(() => {
    let alive = true;
    setImg(null);
    setError(null);
    blob
      .arrayBuffer()
      .then(parseDicomFile)
      .then((d) => {
        if (!alive) return;
        setImg(d);
        setFrame(0);
        setWl({ c: d.windowCenter, w: d.windowWidth });
      })
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [blob]);

  // Render ulang saat frame / window-level berubah (dibatasi per animation frame).
  useEffect(() => {
    if (!img || !canvasRef.current) return;
    const id = requestAnimationFrame(() => {
      const c = canvasRef.current;
      if (!c) return;
      c.width = img.cols;
      c.height = img.rows;
      c.getContext("2d")?.putImageData(renderDicomFrame(img, frame, wl.c, wl.w), 0, 0);
    });
    return () => cancelAnimationFrame(id);
  }, [img, frame, wl]);

  if (error) return <div className="grid h-full place-items-center px-6 text-center text-sm text-amber-300">{error}</div>;
  if (!img) return <Spinner />;

  const onPointerDown = (e: React.PointerEvent) => {
    if (tool !== "wl") return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, c: wl.c, w: wl.w };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    // Kanan/kiri = lebar jendela (kontras), atas/bawah = pusat jendela (kecerahan).
    const k = Math.max(1, d.w / 256);
    setWl({ c: d.c + (e.clientY - d.y) * k, w: Math.max(1, d.w + (e.clientX - d.x) * k * 2) });
  };
  const end = () => (drag.current = null);

  return (
    <div className="relative h-full w-full">
      <TransformWrapper ref={zoomRef} minScale={0.2} maxScale={12} centerOnInit limitToBounds={false} panning={{ disabled: tool === "wl" }} doubleClick={{ mode: "reset" }}>
        <TransformComponent wrapperStyle={{ width: "100%", height: "100%" }} contentStyle={{ width: "100%", height: "100%", display: "grid", placeItems: "center" }}>
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={end}
            onPointerCancel={end}
            className={cn("max-h-[calc(100vh-14rem)] max-w-full", tool === "wl" && "cursor-crosshair")}
            // Putar / balik / negatif seperti gambar biasa (kecerahan-kontras DICOM = window/level).
            style={{
              imageRendering: "auto",
              transform: `rotate(${adjust.rotate}deg) scale(${adjust.flipH ? -1 : 1}, ${adjust.flipV ? -1 : 1})`,
              filter: adjust.invert ? "invert(1)" : undefined,
              transition: "transform 150ms ease",
            }}
          />
        </TransformComponent>
      </TransformWrapper>

      {/* Info tag & kontrol DICOM */}
      <div className="pointer-events-none absolute left-3 top-3 space-y-0.5 rounded-lg bg-black/55 px-3 py-2 text-[11px] leading-tight text-white/85">
        <p className="font-semibold">{img.tags.pasien || "(nama disamarkan)"}</p>
        <p>
          {img.tags.modalitas} · {img.tags.bagian} · {img.tags.tanggal}
        </p>
        {img.tags.deskripsi && <p>{img.tags.deskripsi}</p>}
        <p className="tabular">
          WL {Math.round(wl.c)} / WW {Math.round(wl.w)} · {img.cols}×{img.rows}
        </p>
      </div>
      <div className="absolute right-3 top-3 flex gap-1 rounded-lg bg-black/55 p-1">
        <ToolBtn label="Window/level (seret)" active={tool === "wl"} onClick={() => setTool("wl")}>
          <SlidersHorizontal />
        </ToolBtn>
        <ToolBtn label="Geser" active={tool === "pan"} onClick={() => setTool("pan")}>
          <Move />
        </ToolBtn>
        <ToolBtn label="Reset window/level" onClick={() => setWl({ c: img.windowCenter, w: img.windowWidth })}>
          <Undo2 />
        </ToolBtn>
      </div>
      {img.frames > 1 && (
        <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-lg bg-black/55 px-3 py-1.5 text-xs text-white">
          <ToolBtn label="Frame sebelumnya" onClick={() => setFrame((f) => Math.max(0, f - 1))}>
            <ChevronLeft />
          </ToolBtn>
          <input type="range" min={0} max={img.frames - 1} value={frame} onChange={(e) => setFrame(Number(e.target.value))} aria-label="Frame" />
          <span className="tabular">
            {frame + 1}/{img.frames}
          </span>
          <ToolBtn label="Frame berikutnya" onClick={() => setFrame((f) => Math.min(img.frames - 1, f + 1))}>
            <ChevronRight />
          </ToolBtn>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Komponen kecil
// ---------------------------------------------------------------------------
function Spinner() {
  return (
    <div className="grid h-full place-items-center text-sm text-white/70">
      <span className="flex items-center gap-2">
        <Loader2 className="size-5 animate-spin" /> Memuat…
      </span>
    </div>
  );
}

function ToolBtn({ label, onClick, active, disabled, children }: { label: string; onClick: () => void; active?: boolean; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={cn("grid size-8 place-items-center rounded-md text-white/80 transition-colors hover:bg-white/15 hover:text-white disabled:opacity-30 [&_svg]:size-[18px]", active && "bg-white/20 text-white")}
    >
      {children}
    </button>
  );
}

function Slider({ icon, label, value, min, max, onChange }: { icon: ReactNode; label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs text-white/80 [&_svg]:size-4">
      {icon}
      <span className="w-16">{label}</span>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-32 accent-[var(--brand)]" aria-label={label} />
      <span className="tabular w-10 text-right">{value}%</span>
    </label>
  );
}

// ---------------------------------------------------------------------------
// MediaViewer
// ---------------------------------------------------------------------------
export function MediaViewer({ files, index = 0, open, onOpenChange }: { files: MediaFile[]; index?: number; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [i, setI] = useState(index);
  const [adjust, setAdjust] = useState<Adjust>(DEFAULT_ADJUST);
  const [showAdjust, setShowAdjust] = useState(false);
  const [compare, setCompare] = useState<number | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const zoomA = useRef<ReactZoomPanPinchRef | null>(null);
  const zoomB = useRef<ReactZoomPanPinchRef | null>(null);
  const syncing = useRef(false);
  const fitA = useRef(1);
  // Cache object URL selama viewer terbuka (Map dibuat sekali per komponen).
  const [cache] = useState(() => new Map<string, { blob: Blob; href: string }>());
  const setZoomA = useCallback((r: ReactZoomPanPinchRef | null) => {
    zoomA.current = r;
  }, []);
  const setZoomB = useCallback((r: ReactZoomPanPinchRef | null) => {
    zoomB.current = r;
  }, []);

  // Reset saat dibuka; lepas object URL saat ditutup (hemat memori).
  useEffect(() => {
    if (open) {
      setI(Math.min(Math.max(0, index), Math.max(0, files.length - 1)));
      setAdjust(DEFAULT_ADJUST);
      setCompare(null);
    } else {
      for (const v of cache.values()) URL.revokeObjectURL(v.href);
      cache.clear();
    }
  }, [open, index, files.length, cache]);

  const file = files[i];
  const fileB = compare != null ? files[compare] : undefined;
  const k = file ? kind(file.mime) : "other";
  const { state, error } = useBlob(open ? file : undefined, cache);
  const second = useBlob(open && fileB ? fileB : undefined, cache);

  const images = files.map((f, idx) => ({ f, idx })).filter(({ f }) => kind(f.mime) === "image");

  const go = useCallback(
    (d: 1 | -1) => {
      if (files.length < 2) return;
      setI((x) => (x + d + files.length) % files.length);
      setAdjust(DEFAULT_ADJUST);
    },
    [files.length],
  );

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await rootRef.current?.requestFullscreen();
    } catch {
      /* browser menolak */
    }
  }, []);
  useEffect(() => {
    const on = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  const rotate = (d: 90 | -90) => setAdjust((a) => ({ ...a, rotate: (a.rotate + d + 360) % 360 }));

  // Pintasan keyboard.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (k === "pdf") return; // PDF punya pintasan sendiri
      if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "+" || e.key === "=") zoomA.current?.zoomIn();
      else if (e.key === "-") zoomA.current?.zoomOut();
      else if (e.key === "0") {
        zoomA.current?.resetTransform();
        setAdjust(DEFAULT_ADJUST);
      } else if (e.key.toLowerCase() === "r") rotate(e.shiftKey ? -90 : 90);
      else if (e.key.toLowerCase() === "f") void toggleFullscreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, k, go, toggleFullscreen]);

  /** Sinkronkan zoom/geser dua panel saat mode bandingkan. */
  const sync = useCallback((r: ReactZoomPanPinchRef, target: ReactZoomPanPinchRef | null) => {
    if (syncing.current || !target) return;
    syncing.current = true;
    const { positionX, positionY, scale } = r.state;
    target.setTransform(positionX, positionY, scale, 0);
    requestAnimationFrame(() => {
      syncing.current = false;
    });
  }, []);
  const syncFromA = useCallback((r: ReactZoomPanPinchRef) => sync(r, zoomB.current), [sync]);
  const syncFromB = useCallback((r: ReactZoomPanPinchRef) => sync(r, zoomA.current), [sync]);

  const startCompare = () => {
    if (compare != null) return setCompare(null);
    const other = images.find(({ idx }) => idx !== i);
    if (other) setCompare(other.idx);
  };

  const isImage = k === "image";
  const isDicom = k === "dicom";

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/90 data-[state=open]:animate-fade-in" />
        <Dialog.Content ref={rootRef} className="fixed inset-0 z-[90] flex flex-col text-white outline-none" aria-describedby={undefined}>
          {/* Header */}
          <div className="flex flex-wrap items-center gap-2 border-b border-white/10 bg-black/40 px-3 py-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {isImage ? <ImageIcon className="size-4 shrink-0 text-white/60" /> : isDicom ? <ScanLine className="size-4 shrink-0 text-white/60" /> : <FileText className="size-4 shrink-0 text-white/60" />}
              <Dialog.Title className="truncate text-sm font-semibold">{file?.name ?? "Berkas"}</Dialog.Title>
              {file?.caption && <span className="hidden truncate text-xs text-white/50 md:inline">· {file.caption}</span>}
              {files.length > 1 && (
                <span className="tabular shrink-0 rounded bg-white/10 px-1.5 text-[11px] text-white/70">
                  {i + 1}/{files.length}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-0.5" role="toolbar" aria-label="Alat penampil">
              {(isImage || isDicom) && (
                <>
                  <ToolBtn label="Perkecil (−)" onClick={() => zoomA.current?.zoomOut()}>
                    <ZoomOut />
                  </ToolBtn>
                  <ToolBtn label="Perbesar (+)" onClick={() => zoomA.current?.zoomIn()}>
                    <ZoomIn />
                  </ToolBtn>
                  <ToolBtn label="Pas layar (0)" onClick={() => zoomA.current?.resetTransform()}>
                    <Minimize />
                  </ToolBtn>
                </>
              )}
              {isImage && (
                <ToolBtn label="Ukuran asli 100%" onClick={() => zoomA.current?.centerView(Math.min(12, 1 / (fitA.current || 1)))}>
                  <span className="text-[10px] font-bold">1:1</span>
                </ToolBtn>
              )}
              {(isImage || isDicom) && (
                <>
                  <span className="mx-1 h-5 w-px bg-white/15" />
                  <ToolBtn label="Putar kiri (Shift+R)" onClick={() => rotate(-90)}>
                    <RotateCcw />
                  </ToolBtn>
                  <ToolBtn label="Putar kanan (R)" onClick={() => rotate(90)}>
                    <RotateCw />
                  </ToolBtn>
                  <ToolBtn label="Balik horizontal" active={adjust.flipH} onClick={() => setAdjust((a) => ({ ...a, flipH: !a.flipH }))}>
                    <FlipHorizontal2 />
                  </ToolBtn>
                  <ToolBtn label="Balik vertikal" active={adjust.flipV} onClick={() => setAdjust((a) => ({ ...a, flipV: !a.flipV }))}>
                    <FlipVertical2 />
                  </ToolBtn>
                  {isImage && (
                    <ToolBtn label="Kecerahan & kontras" active={showAdjust} onClick={() => setShowAdjust((s) => !s)}>
                      <SlidersHorizontal />
                    </ToolBtn>
                  )}
                  <ToolBtn label="Negatif (untuk rontgen)" active={adjust.invert} onClick={() => setAdjust((a) => ({ ...a, invert: !a.invert }))}>
                    <Contrast />
                  </ToolBtn>
                  {isImage && images.length > 1 && (
                    <ToolBtn label="Bandingkan dua gambar" active={compare != null} onClick={startCompare}>
                      <Columns2 />
                    </ToolBtn>
                  )}
                  <ToolBtn label="Reset semua (0)" onClick={() => setAdjust(DEFAULT_ADJUST)}>
                    <Undo2 />
                  </ToolBtn>
                </>
              )}
              <span className="mx-1 h-5 w-px bg-white/15" />
              <ToolBtn label="Layar penuh (F)" active={fullscreen} onClick={() => void toggleFullscreen()}>
                <Maximize />
              </ToolBtn>
              {k !== "pdf" && (
                <>
                  <ToolBtn label="Cetak" disabled={!state || isDicom} onClick={() => state && printBlob(state.blob)}>
                    <Printer />
                  </ToolBtn>
                  <ToolBtn label="Unduh" disabled={!state} onClick={() => state && file && downloadBlob(state.blob, file.name)}>
                    <Download />
                  </ToolBtn>
                </>
              )}
              <Dialog.Close asChild>
                <button className="ml-1 grid size-8 place-items-center rounded-md text-white/80 hover:bg-white/15" aria-label="Tutup (Esc)">
                  <X className="size-5" />
                </button>
              </Dialog.Close>
            </div>
          </div>

          {showAdjust && isImage && (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-white/10 bg-black/40 px-4 py-2">
              <Slider icon={<Sun />} label="Kecerahan" value={adjust.brightness} min={20} max={250} onChange={(v) => setAdjust((a) => ({ ...a, brightness: v }))} />
              <Slider icon={<Contrast />} label="Kontras" value={adjust.contrast} min={20} max={300} onChange={(v) => setAdjust((a) => ({ ...a, contrast: v }))} />
            </div>
          )}

          {/* Isi */}
          <div className="relative min-h-0 flex-1">
            {!file ? (
              <div className="grid h-full place-items-center text-sm text-white/60">Tidak ada berkas</div>
            ) : k === "pdf" ? (
              <div className="h-full bg-surface p-2 text-fg">
                <PdfViewer url={file.url} className="h-full" />
              </div>
            ) : error ? (
              <div className="grid h-full place-items-center text-sm text-red-300">{error}</div>
            ) : !state ? (
              <Spinner />
            ) : isDicom ? (
              <DicomPane blob={state.blob} zoomRef={setZoomA} adjust={adjust} />
            ) : isImage ? (
              <div className={cn("grid h-full", compare != null ? "grid-cols-2 divide-x divide-white/15" : "grid-cols-1")}>
                <ImagePane href={state.href} adjust={adjust} fitRef={fitA} zoomRef={setZoomA} onTransformed={compare != null ? syncFromA : undefined} />
                {compare != null && (
                  <div className="relative">
                    {second.state ? <ImagePane href={second.state.href} adjust={adjust} zoomRef={setZoomB} onTransformed={syncFromB} /> : <Spinner />}
                    <select
                      value={compare}
                      onChange={(e) => setCompare(Number(e.target.value))}
                      className="absolute left-3 top-3 max-w-[60%] rounded-md bg-black/60 px-2 py-1 text-xs text-white"
                      aria-label="Gambar pembanding"
                    >
                      {images
                        .filter(({ idx }) => idx !== i)
                        .map(({ f, idx }) => (
                          <option key={idx} value={idx}>
                            {f.name}
                          </option>
                        ))}
                    </select>
                  </div>
                )}
              </div>
            ) : (
              <div className="grid h-full place-items-center text-center text-sm text-white/70">
                <div>
                  <FileText className="mx-auto mb-2 size-10 text-white/40" />
                  Pratinjau tidak tersedia untuk jenis berkas ini.
                </div>
              </div>
            )}

            {files.length > 1 && k !== "pdf" && (
              <>
                <button onClick={() => go(-1)} className="absolute left-3 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-black/50 hover:bg-black/70" aria-label="Sebelumnya (←)">
                  <ChevronLeft className="size-6" />
                </button>
                <button onClick={() => go(1)} className="absolute right-3 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-black/50 hover:bg-black/70" aria-label="Berikutnya (→)">
                  <ChevronRight className="size-6" />
                </button>
              </>
            )}
          </div>

          {/* Strip thumbnail */}
          {files.length > 1 && (
            <div className="scrollbar-thin flex gap-2 overflow-x-auto border-t border-white/10 bg-black/40 p-2" role="listbox" aria-label="Daftar berkas">
              {files.map((f, idx) => (
                <button
                  key={`${f.url}-${idx}`}
                  role="option"
                  aria-selected={idx === i}
                  onClick={() => {
                    setI(idx);
                    setAdjust(DEFAULT_ADJUST);
                  }}
                  title={f.name}
                  className={cn("relative h-16 w-20 shrink-0 overflow-hidden rounded-md border-2 bg-white/5", idx === i ? "border-[var(--brand)]" : "border-transparent opacity-70 hover:opacity-100")}
                >
                  {kind(f.mime) === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={f.url} alt="" loading="lazy" className="size-full object-cover" />
                  ) : (
                    <span className="grid size-full place-items-center text-[10px] font-bold uppercase text-white/70">{kind(f.mime) === "dicom" ? "DICOM" : kind(f.mime) === "pdf" ? "PDF" : "FILE"}</span>
                  )}
                </button>
              ))}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
