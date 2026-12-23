"use client";

/**
 * PENAMPIL PDF DI DALAM WEB (pdf.js) — tanpa membuka aplikasi lain.
 *
 *   <PdfViewer url="/api/v1/lampiran/12" className="h-[70vh]" />
 *
 * Fitur: navigasi halaman (tombol, ketik nomor, PageUp/PageDown), zoom (pas
 * lebar, pas halaman, 50–400%, Ctrl+scroll), putar 90°, cari teks dengan sorotan
 * (Ctrl+F di dalam viewer), teks bisa diseleksi & disalin, thumbnail halaman,
 * cetak, unduh. Halaman dirender hanya ketika terlihat (virtualisasi) sehingga
 * PDF ratusan halaman tetap ringan.
 *
 * File diambil dengan cookie login (endpoint lampiran terproteksi).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Loader2,
  PanelLeft,
  Printer,
  RotateCw,
  Search,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { downloadBlob, fetchFileBlob, printBlob } from "./fetch-file";
import { loadPdfJs, PDF_TEXT_LAYER_CSS } from "./pdfjs";

type ZoomMode = "fit-width" | "fit-page" | number;
type Hit = { page: number; item: number };

const MAX_DPR = 2; // batasi resolusi kanvas agar memori aman di PC RS

/** Satu halaman PDF: placeholder seukuran halaman, render saat terlihat. */
function PdfPage({
  doc,
  pageNumber,
  scale,
  rotation,
  baseSize,
  hits,
  activeHit,
  onVisible,
}: {
  doc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  rotation: number;
  baseSize: { w: number; h: number };
  /** Indeks item teks yang cocok, dipisah koma (string agar stabil antar render). */
  hits: string;
  activeHit: number | null;
  onVisible: (page: number, ratio: number) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const textDivs = useRef<HTMLElement[]>([]);
  const [visible, setVisible] = useState(false);
  const [size, setSize] = useState(baseSize);
  const [renderVersion, setRenderVersion] = useState(0);

  // Pantau keterlihatan halaman (render malas + nomor halaman aktif).
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        setVisible(e.isIntersecting);
        onVisible(pageNumber, e.intersectionRatio);
      },
      { rootMargin: "600px 0px", threshold: [0, 0.25, 0.5, 0.75, 1] },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [pageNumber, onVisible]);

  // Render kanvas + lapisan teks saat terlihat / skala berubah.
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<unknown> } | null = null;
    let textLayer: { cancel: () => void } | null = null;
    (async () => {
      const pdfjs = await loadPdfJs();
      const page: PDFPageProxy = await doc.getPage(pageNumber);
      if (cancelled) return;
      const viewport = page.getViewport({ scale, rotation });
      setSize({ w: viewport.width, h: viewport.height });
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      renderTask = page.render({ canvas, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
      try {
        await renderTask.promise;
      } catch {
        return; // dibatalkan
      }
      if (cancelled || !textRef.current) return;
      const container = textRef.current;
      container.replaceChildren();
      container.style.setProperty("--scale-factor", String(scale));
      container.style.setProperty("--total-scale-factor", String(scale));
      const tl = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container, viewport });
      textLayer = tl;
      try {
        await tl.render();
        textDivs.current = tl.textDivs;
        setRenderVersion((v) => v + 1); // picu penandaan hasil cari
      } catch {
        /* dibatalkan */
      }
    })();
    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
    };
  }, [visible, doc, pageNumber, scale, rotation]);

  // Lepas memori kanvas saat halaman jauh dari layar.
  useEffect(() => {
    if (visible) return;
    const c = canvasRef.current;
    if (c) {
      c.width = 0;
      c.height = 0;
    }
    textRef.current?.replaceChildren();
    textDivs.current = [];
  }, [visible]);

  // Sorot hasil pencarian pada halaman ini.
  useEffect(() => {
    const set = new Set(hits ? hits.split(",").map(Number) : []);
    textDivs.current.forEach((d, i) => {
      d.classList.toggle("pdf-hit", set.has(i));
      d.classList.toggle("pdf-hit-active", activeHit === i);
    });
  }, [hits, activeHit, renderVersion]);

  // Gulir ke hasil aktif — hanya saat hasil aktif berganti / halaman selesai dirender.
  // (sekali per hasil, agar tidak "menarik" layar saat pengguna menggulir sendiri)
  const scrolledFor = useRef<number | null>(null);
  useEffect(() => {
    if (activeHit == null) {
      scrolledFor.current = null;
      return;
    }
    const el = textDivs.current[activeHit];
    if (el && scrolledFor.current !== activeHit) {
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      scrolledFor.current = activeHit;
    }
  }, [activeHit, renderVersion]);

  const w = visible ? size.w : baseSize.w;
  const h = visible ? size.h : baseSize.h;
  return (
    <div ref={wrapRef} data-page={pageNumber} className="relative mx-auto bg-white shadow-card" style={{ width: w, height: h }}>
      <canvas ref={canvasRef} className="absolute inset-0" aria-label={`Halaman ${pageNumber}`} />
      <div ref={textRef} className="pdf-text-layer" />
      {!visible && <span className="absolute inset-0 grid place-items-center text-xs text-slate-400">Halaman {pageNumber}</span>}
    </div>
  );
}

/** Thumbnail kecil satu halaman (dirender sekali, skala rendah). */
function Thumb({ doc, pageNumber, rotation, active, onClick }: { doc: PDFDocumentProxy; pageNumber: number; rotation: number; active: boolean; onClick: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = btnRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setSeen(true), { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!seen) return;
    let task: { cancel: () => void } | null = null;
    (async () => {
      const page = await doc.getPage(pageNumber);
      const vp1 = page.getViewport({ scale: 1, rotation });
      const viewport = page.getViewport({ scale: 110 / vp1.width, rotation });
      const c = ref.current;
      if (!c) return;
      c.width = viewport.width;
      c.height = viewport.height;
      const t = page.render({ canvas: c, viewport });
      task = t;
      await t.promise.catch(() => undefined);
    })();
    return () => task?.cancel();
  }, [seen, doc, pageNumber, rotation]);
  useEffect(() => {
    if (active) btnRef.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <button ref={btnRef} onClick={onClick} className={cn("block w-full rounded-lg p-1.5 text-center text-[11px] text-muted", active ? "bg-primary-soft ring-2 ring-primary-600" : "hover:bg-surface-3")}>
      <canvas ref={ref} className="mx-auto w-[110px] bg-white shadow-soft" />
      {pageNumber}
    </button>
  );
}

export function PdfViewer({ url, className }: { url: string; className?: string }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [base, setBase] = useState({ w: 612, h: 792 }); // ukuran halaman 1 pada skala 1
  const [zoom, setZoom] = useState<ZoomMode>("fit-width");
  const [rotation, setRotation] = useState(0);
  const [current, setCurrent] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [thumbs, setThumbs] = useState(false);
  const [containerW, setContainerW] = useState(800);
  const [containerH, setContainerH] = useState(600);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [hitIndex, setHitIndex] = useState(0);
  const [searching, setSearching] = useState(false);
  const visibility = useRef(new Map<number, number>());

  // 1. Ambil file & buka dokumen.
  useEffect(() => {
    const ctrl = new AbortController();
    let loaded: PDFDocumentProxy | null = null;
    setDoc(null);
    setError(null);
    setHits([]);
    (async () => {
      try {
        const b = await fetchFileBlob(url, ctrl.signal);
        setBlob(b);
        const pdfjs = await loadPdfJs();
        const task = pdfjs.getDocument({
          data: new Uint8Array(await b.arrayBuffer()),
          enableXfa: false,
          // Aset lokal (lihat scripts/copy-pdf-worker.mjs) — tetap jalan tanpa internet.
          standardFontDataUrl: "/pdfjs/standard_fonts/",
          cMapUrl: "/pdfjs/cmaps/",
          cMapPacked: true,
        });
        loaded = await task.promise;
        if (ctrl.signal.aborted) return void loaded.loadingTask.destroy();
        const p1 = await loaded.getPage(1);
        const vp = p1.getViewport({ scale: 1 });
        setBase({ w: vp.width, h: vp.height });
        setDoc(loaded);
      } catch (e) {
        if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : "PDF tidak dapat dibuka");
      }
    })();
    return () => {
      ctrl.abort();
      void loaded?.loadingTask.destroy();
    };
  }, [url]);

  // 2. Ukuran area tampilan (untuk zoom "pas lebar/halaman").
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setContainerW(el.clientWidth);
      setContainerH(el.clientHeight);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc]);

  const rotated = rotation % 180 !== 0;
  const pageW = rotated ? base.h : base.w;
  const pageH = rotated ? base.w : base.h;
  const scale = useMemo(() => {
    if (zoom === "fit-width") return Math.max(0.25, (containerW - 48) / pageW);
    if (zoom === "fit-page") return Math.max(0.25, Math.min((containerW - 48) / pageW, (containerH - 32) / pageH));
    return zoom;
  }, [zoom, containerW, containerH, pageW, pageH]);

  const goTo = useCallback((n: number) => {
    const el = scrollRef.current?.querySelector(`[data-page="${n}"]`);
    el?.scrollIntoView({ block: "start" });
  }, []);

  const onVisible = useCallback((page: number, ratio: number) => {
    visibility.current.set(page, ratio);
    let best = 1;
    let bestR = -1;
    for (const [p, r] of visibility.current) if (r > bestR) {
      bestR = r;
      best = p;
    }
    setCurrent(best);
    setPageInput(String(best));
  }, []);

  const zoomStep = (dir: 1 | -1) => {
    const steps = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
    const cur = scale;
    const next = dir > 0 ? steps.find((s) => s > cur + 0.01) ?? 4 : [...steps].reverse().find((s) => s < cur - 0.01) ?? 0.5;
    setZoom(next);
  };

  // 3. Pencarian teks di semua halaman.
  const runSearch = useCallback(async () => {
    if (!doc || !query.trim()) {
      setHits([]);
      return;
    }
    setSearching(true);
    const q = query.trim().toLowerCase();
    const found: Hit[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      tc.items.forEach((it, i) => {
        if ("str" in it && it.str.toLowerCase().includes(q)) found.push({ page: p, item: i });
      });
    }
    setHits(found);
    setHitIndex(0);
    setSearching(false);
    if (found[0]) goTo(found[0].page);
  }, [doc, query, goTo]);

  const moveHit = (d: 1 | -1) => {
    if (!hits.length) return;
    const i = (hitIndex + d + hits.length) % hits.length;
    setHitIndex(i);
    goTo(hits[i].page);
  };

  // 4. Pintasan keyboard di dalam viewer.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
      e.preventDefault();
      searchRef.current?.focus();
    } else if (e.key === "PageDown" && doc) {
      e.preventDefault();
      goTo(Math.min(doc.numPages, current + 1));
    } else if (e.key === "PageUp") {
      e.preventDefault();
      goTo(Math.max(1, current - 1));
    } else if ((e.ctrlKey || e.metaKey) && (e.key === "+" || e.key === "=")) {
      e.preventDefault();
      zoomStep(1);
    } else if ((e.ctrlKey || e.metaKey) && e.key === "-") {
      e.preventDefault();
      zoomStep(-1);
    }
  };

  const onWheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    zoomStep(e.deltaY < 0 ? 1 : -1);
  };

  const btn = "grid size-8 place-items-center rounded-md text-muted hover:bg-surface-3 hover:text-fg disabled:opacity-40 [&_svg]:size-4";
  const zoomLabel = zoom === "fit-width" ? "fit-width" : zoom === "fit-page" ? "fit-page" : String(zoom);

  return (
    <div className={cn("flex min-h-[420px] flex-col overflow-hidden rounded-xl border border-border bg-surface-2", className)} onKeyDown={onKeyDown}>
      <style href="simrs-pdf-text-layer" precedence="default">
        {PDF_TEXT_LAYER_CSS}
      </style>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-1 border-b border-border bg-surface px-2 py-1.5" role="toolbar" aria-label="Alat PDF">
        <button className={btn} onClick={() => setThumbs((t) => !t)} aria-label="Tampilkan thumbnail" aria-pressed={thumbs} disabled={!doc}>
          <PanelLeft />
        </button>
        <span className="mx-1 h-5 w-px bg-border" />
        <button className={btn} onClick={() => goTo(Math.max(1, current - 1))} disabled={!doc || current <= 1} aria-label="Halaman sebelumnya">
          <ChevronLeft />
        </button>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(pageInput);
            if (doc && n >= 1 && n <= doc.numPages) goTo(n);
          }}
          className="flex items-center gap-1 text-xs text-muted"
        >
          <input value={pageInput} onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ""))} className="h-7 w-10 rounded border border-border bg-surface text-center text-xs text-fg" aria-label="Nomor halaman" />
          <span>/ {doc?.numPages ?? "–"}</span>
        </form>
        <button className={btn} onClick={() => doc && goTo(Math.min(doc.numPages, current + 1))} disabled={!doc || current >= (doc?.numPages ?? 1)} aria-label="Halaman berikutnya">
          <ChevronRight />
        </button>
        <span className="mx-1 h-5 w-px bg-border" />
        <button className={btn} onClick={() => zoomStep(-1)} disabled={!doc} aria-label="Perkecil">
          <ZoomOut />
        </button>
        <select
          value={zoomLabel}
          onChange={(e) => setZoom(e.target.value === "fit-width" || e.target.value === "fit-page" ? e.target.value : Number(e.target.value))}
          className="h-7 rounded border border-border bg-surface px-1 text-xs text-fg"
          aria-label="Tingkat zoom"
        >
          <option value="fit-width">Pas lebar</option>
          <option value="fit-page">Pas halaman</option>
          {[0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((z) => (
            <option key={z} value={z}>
              {Math.round(z * 100)}%
            </option>
          ))}
          {typeof zoom === "number" && ![0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].includes(zoom) && <option value={zoom}>{Math.round(zoom * 100)}%</option>}
        </select>
        <button className={btn} onClick={() => zoomStep(1)} disabled={!doc} aria-label="Perbesar">
          <ZoomIn />
        </button>
        <button className={btn} onClick={() => setRotation((r) => (r + 90) % 360)} disabled={!doc} aria-label="Putar 90 derajat">
          <RotateCw />
        </button>
        <span className="mx-1 h-5 w-px bg-border" />
        <form
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (hits.length && query) moveHit(1);
            else void runSearch();
          }}
        >
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-subtle" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setHits([]);
              }}
              placeholder="Cari teks…"
              className="h-7 w-36 rounded border border-border bg-surface pl-7 pr-2 text-xs text-fg"
              aria-label="Cari di dalam PDF"
            />
          </div>
          {searching ? (
            <Loader2 className="size-4 animate-spin text-subtle" />
          ) : (
            query && <span className="tabular text-[11px] text-muted">{hits.length ? `${hitIndex + 1}/${hits.length}` : "0"}</span>
          )}
          <button type="button" className={btn} onClick={() => moveHit(-1)} disabled={!hits.length} aria-label="Hasil sebelumnya">
            <ChevronUp />
          </button>
          <button type="button" className={btn} onClick={() => moveHit(1)} disabled={!hits.length} aria-label="Hasil berikutnya">
            <ChevronDown />
          </button>
        </form>
        <div className="ml-auto flex items-center gap-1">
          <button className={btn} onClick={() => blob && printBlob(blob)} disabled={!blob} aria-label="Cetak">
            <Printer />
          </button>
          <button className={btn} onClick={() => blob && downloadBlob(blob, url.split("/").pop()?.split("?")[0] ? `dokumen-${url.split("/").pop()?.split("?")[0]}.pdf` : "dokumen.pdf")} disabled={!blob} aria-label="Unduh">
            <Download />
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {thumbs && doc && (
          <div className="scrollbar-thin w-36 shrink-0 space-y-1 overflow-y-auto border-r border-border bg-surface p-2">
            {Array.from({ length: doc.numPages }, (_, i) => (
              <Thumb key={i} doc={doc} pageNumber={i + 1} rotation={rotation} active={current === i + 1} onClick={() => goTo(i + 1)} />
            ))}
          </div>
        )}
        <div ref={scrollRef} tabIndex={0} onWheel={onWheel} className="scrollbar-thin relative min-w-0 flex-1 overflow-auto p-4 outline-none" aria-label="Isi dokumen PDF">
          {error ? (
            <div className="grid h-full place-items-center text-sm text-danger">{error}</div>
          ) : !doc ? (
            <div className="grid h-full place-items-center text-sm text-muted">
              <span className="flex items-center gap-2">
                <Loader2 className="size-5 animate-spin text-primary-600" /> Memuat PDF…
              </span>
            </div>
          ) : (
            <div className="space-y-4">
              {Array.from({ length: doc.numPages }, (_, i) => {
                const p = i + 1;
                const pageHits = hits.filter((h) => h.page === p).map((h) => h.item).join(",");
                const active = hits[hitIndex]?.page === p ? hits[hitIndex].item : null;
                return (
                  <PdfPage
                    key={p}
                    doc={doc}
                    pageNumber={p}
                    scale={scale}
                    rotation={rotation}
                    baseSize={{ w: pageW * scale, h: pageH * scale }}
                    hits={pageHits}
                    activeHit={active}
                    onVisible={onVisible}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
