"use client";

/**
 * TANDA TANGAN DIGITAL (signature_pad, MIT) — mouse, jari, atau stylus.
 *
 *   const [ttd, setTtd] = useState<string | null>(null);
 *   <SignaturePad value={ttd} onChange={setTtd} />
 *   // ttd = data URL PNG yang sudah dipangkas (siap disimpan lewat POST /lampiran/data-url)
 *
 * - Tajam di layar HP/tablet (memperhitungkan devicePixelRatio)
 * - Tidak hilang saat ukuran layar berubah (goresan disimpan & digambar ulang)
 * - Tombol Hapus & Urungkan, pilihan warna & tebal tinta
 * - `disabled` / value yang sudah ada → mode tampil saja
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type SigPadLib from "signature_pad";
import { Eraser, Undo2 } from "lucide-react";
import { cn } from "@/lib/cn";

const INKS = [
  { color: "#0f172a", label: "Hitam" },
  { color: "#1d4ed8", label: "Biru" },
];

/** Pangkas area kosong di sekitar goresan supaya gambar tanda tangan rapi. */
function trimCanvas(src: HTMLCanvasElement): string | null {
  const ctx = src.getContext("2d");
  if (!ctx) return null;
  const { width, height } = src;
  const data = ctx.getImageData(0, 0, width, height).data;
  let top = height,
    left = width,
    right = -1,
    bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 0) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  if (right < 0) return null;
  const pad = 8;
  left = Math.max(0, left - pad);
  top = Math.max(0, top - pad);
  right = Math.min(width - 1, right + pad);
  bottom = Math.min(height - 1, bottom + pad);
  const out = document.createElement("canvas");
  out.width = right - left + 1;
  out.height = bottom - top + 1;
  out.getContext("2d")?.drawImage(src, left, top, out.width, out.height, 0, 0, out.width, out.height);
  return out.toDataURL("image/png");
}

export function SignaturePad({ value, onChange, height = 180, disabled }: { value?: string | null; onChange: (dataUrl: string | null) => void; height?: number; disabled?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const padRef = useRef<SigPadLib | null>(null);
  const [ink, setInk] = useState(INKS[0].color);
  const [width, setWidth] = useState(2.5);
  const [empty, setEmpty] = useState(true);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const emit = useCallback(() => {
    const pad = padRef.current;
    const c = canvasRef.current;
    if (!pad || !c) return;
    setEmpty(pad.isEmpty());
    onChangeRef.current(pad.isEmpty() ? null : trimCanvas(c));
  }, []);

  // Inisialisasi pustaka (dimuat saat komponen tampil).
  useEffect(() => {
    if (disabled) return;
    let pad: SigPadLib | null = null;
    let ro: ResizeObserver | null = null;
    let alive = true;
    import("signature_pad").then(({ default: Lib }) => {
      const c = canvasRef.current;
      if (!alive || !c) return;
      pad = new Lib(c, { penColor: ink, minWidth: width * 0.4, maxWidth: width, throttle: 8 });
      padRef.current = pad;
      pad.addEventListener("endStroke", emit);
      const resize = () => {
        const ratio = Math.max(window.devicePixelRatio || 1, 1);
        const data = pad!.toData();
        c.width = c.offsetWidth * ratio;
        c.height = c.offsetHeight * ratio;
        c.getContext("2d")?.scale(ratio, ratio);
        pad!.clear();
        pad!.fromData(data); // gambar ulang goresan agar tidak hilang
      };
      resize();
      ro = new ResizeObserver(resize);
      ro.observe(c);
    });
    return () => {
      alive = false;
      ro?.disconnect();
      pad?.off();
      padRef.current = null;
    };
    // ink & width diterapkan lewat efek terpisah agar goresan tidak reset
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled, emit]);

  useEffect(() => {
    if (!padRef.current) return;
    padRef.current.penColor = ink;
    padRef.current.minWidth = width * 0.4;
    padRef.current.maxWidth = width;
  }, [ink, width]);

  const undo = () => {
    const pad = padRef.current;
    if (!pad) return;
    const data = pad.toData();
    data.pop();
    pad.fromData(data);
    emit();
  };
  const clear = () => {
    padRef.current?.clear();
    emit();
  };

  if (disabled) {
    return (
      <div className="grid place-items-center rounded-xl border border-border bg-white" style={{ height }}>
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={value} alt="Tanda tangan" className="max-h-full max-w-full object-contain" />
        ) : (
          <span className="text-sm text-subtle">Belum ditandatangani</span>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {value && empty && (
        <div className="flex items-center gap-3 rounded-lg bg-surface-2 px-3 py-2 text-xs text-muted">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={value} alt="Tanda tangan tersimpan" className="h-10 rounded bg-white object-contain px-1" />
          Tanda tangan tersimpan. Gores di bawah untuk menggantinya.
        </div>
      )}
      <div className="relative overflow-hidden rounded-xl border-2 border-dashed border-border-strong bg-white" style={{ height }}>
        <canvas ref={canvasRef} className="absolute inset-0 size-full touch-none" aria-label="Area tanda tangan — gores dengan mouse, jari, atau stylus" />
        {empty && <span className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-slate-400">Tanda tangan di sini</span>}
        <span className="pointer-events-none absolute inset-x-6 bottom-8 border-b border-slate-300" />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="flex items-center gap-1" role="radiogroup" aria-label="Warna tinta">
          {INKS.map((i) => (
            <button
              key={i.color}
              type="button"
              role="radio"
              aria-checked={ink === i.color}
              title={i.label}
              onClick={() => setInk(i.color)}
              className={cn("size-6 rounded-full border-2", ink === i.color ? "border-primary-600" : "border-transparent")}
              style={{ background: i.color }}
            />
          ))}
        </div>
        <label className="flex items-center gap-1 text-muted">
          Tebal
          <input type="range" min={1.5} max={5} step={0.5} value={width} onChange={(e) => setWidth(Number(e.target.value))} className="w-20 accent-[var(--brand)]" />
        </label>
        <div className="ml-auto flex gap-1">
          <button type="button" onClick={undo} disabled={empty} className="inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold text-muted hover:bg-surface-2 disabled:opacity-40">
            <Undo2 className="size-3.5" /> Urungkan
          </button>
          <button type="button" onClick={clear} disabled={empty} className="inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold text-danger hover:bg-danger-soft disabled:opacity-40">
            <Eraser className="size-3.5" /> Hapus
          </button>
        </div>
      </div>
    </div>
  );
}
