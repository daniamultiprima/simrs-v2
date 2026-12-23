"use client";

/**
 * AMBIL FOTO DARI KAMERA — foto pasien, scan KTP/kartu BPJS/surat rujukan.
 *
 *   <CameraCapture open={open} onOpenChange={setOpen} onCapture={(file) => unggah(file)} facing="user" />
 *
 * Alur: pratinjau kamera → Ambil → pangkas (seret kotak / sudut) & putar →
 * Simpan. Hasil dikompres otomatis ke JPEG ≤ 1 MB (browser-image-compression,
 * MIT) supaya unggah cepat & hemat ruang server.
 * `file`: gambar yang DIUNGGAH (bukan kamera) — langsung masuk tahap pangkas & putar
 * (foto ponsel yang miring / terlalu lebar bisa dirapikan sebelum disimpan).
 * Catatan: browser hanya mengizinkan kamera di HTTPS atau localhost.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Check, RefreshCw, RotateCw, SwitchCamera } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { cameraErrorMessage } from "./camera-errors";

type Rect = { x: number; y: number; w: number; h: number }; // dalam fraksi 0..1 dari gambar tampil

export function CameraCapture({
  open,
  onOpenChange,
  onCapture,
  facing = "environment",
  file = null,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCapture: (file: File) => void;
  facing?: "user" | "environment";
  /** Mode unggah: gambar dari berkas, kamera tidak dinyalakan. */
  file?: File | null;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState("");
  const [mode, setMode] = useState(facing);
  const [error, setError] = useState<string | null>(null);
  const [shot, setShot] = useState<HTMLCanvasElement | null>(null); // hasil jepretan (sudah diputar)
  const [preview, setPreview] = useState<string | null>(null);
  const [crop, setCrop] = useState<Rect>({ x: 0.05, y: 0.05, w: 0.9, h: 0.9 });
  const [saving, setSaving] = useState(false);
  const imgBox = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ kind: "move" | "nw" | "ne" | "sw" | "se"; sx: number; sy: number; start: Rect } | null>(null);

  const stop = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  // Nyalakan kamera saat dibuka & belum ada jepretan.
  useEffect(() => {
    if (!open || shot || file) return;
    let alive = true;
    setError(null);
    (async () => {
      try {
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error("insecure");
        const stream = await navigator.mediaDevices.getUserMedia({
          video: deviceId ? { deviceId: { exact: deviceId }, width: { ideal: 1920 } } : { facingMode: mode, width: { ideal: 1920 } },
          audio: false,
        });
        if (!alive) return stream.getTracks().forEach((t) => t.stop());
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
        if (alive) setDevices(list);
      } catch (e) {
        if (alive) setError(cameraErrorMessage(e));
      }
    })();
    return () => {
      alive = false;
      stop();
    };
  }, [open, shot, deviceId, mode, file]);

  // Mode unggah: muat berkas gambar ke kanvas (tahap pangkas & putar).
  useEffect(() => {
    if (!open || !file) return;
    let alive = true;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (!alive) return;
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext("2d")?.drawImage(img, 0, 0);
      setError(null);
      setShot(c);
      setPreview(c.toDataURL("image/jpeg", 0.92));
      setCrop({ x: 0.05, y: 0.05, w: 0.9, h: 0.9 });
    };
    img.onerror = () => alive && setError("Berkas bukan gambar yang dapat dibaca (gunakan JPG / PNG / WEBP).");
    img.src = url;
    return () => {
      alive = false;
      URL.revokeObjectURL(url);
    };
  }, [open, file]);

  // Bersihkan saat ditutup.
  useEffect(() => {
    if (!open) {
      stop();
      setShot(null);
      setPreview(null);
      setCrop({ x: 0.05, y: 0.05, w: 0.9, h: 0.9 });
    }
  }, [open]);

  const take = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    if (mode === "user" && !deviceId) {
      // kamera depan biasanya mirror → kembalikan agar teks KTP tidak terbalik
      ctx.translate(c.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(v, 0, 0);
    stop();
    setShot(c);
    setPreview(c.toDataURL("image/jpeg", 0.92));
  };

  const rotate = () => {
    if (!shot) return;
    const c = document.createElement("canvas");
    c.width = shot.height;
    c.height = shot.width;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(shot, -shot.width / 2, -shot.height / 2);
    setShot(c);
    setPreview(c.toDataURL("image/jpeg", 0.92));
    setCrop({ x: 0.05, y: 0.05, w: 0.9, h: 0.9 });
  };

  // Interaksi kotak pangkas.
  type DragKind = "move" | "nw" | "ne" | "sw" | "se";
  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    const kind = (e.currentTarget.dataset.kind ?? "move") as DragKind;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { kind, sx: e.clientX, sy: e.clientY, start: crop };
  };
  const onPointerMove = useCallback((e: React.PointerEvent) => {
    const d = dragRef.current;
    const box = imgBox.current?.getBoundingClientRect();
    if (!d || !box) return;
    const dx = (e.clientX - d.sx) / box.width;
    const dy = (e.clientY - d.sy) / box.height;
    const s = d.start;
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    const MIN = 0.08;
    let r: Rect = { ...s };
    if (d.kind === "move") r = { ...s, x: clamp(s.x + dx, 0, 1 - s.w), y: clamp(s.y + dy, 0, 1 - s.h) };
    if (d.kind.includes("w")) {
      const x = clamp(s.x + dx, 0, s.x + s.w - MIN);
      r.w = s.w + (s.x - x);
      r.x = x;
    }
    if (d.kind.includes("e")) r.w = clamp(s.w + dx, MIN, 1 - s.x);
    if (d.kind.includes("n")) {
      const y = clamp(s.y + dy, 0, s.y + s.h - MIN);
      r.h = s.h + (s.y - y);
      r.y = y;
    }
    if (d.kind === "sw" || d.kind === "se") r.h = clamp(s.h + dy, MIN, 1 - s.y);
    setCrop(r);
  }, []);
  const onPointerUp = () => (dragRef.current = null);

  const save = async () => {
    if (!shot) return;
    setSaving(true);
    try {
      const out = document.createElement("canvas");
      const sx = Math.round(crop.x * shot.width);
      const sy = Math.round(crop.y * shot.height);
      out.width = Math.max(1, Math.round(crop.w * shot.width));
      out.height = Math.max(1, Math.round(crop.h * shot.height));
      out.getContext("2d")?.drawImage(shot, sx, sy, out.width, out.height, 0, 0, out.width, out.height);
      const blob: Blob = await new Promise((res, rej) => out.toBlob((b) => (b ? res(b) : rej(new Error("Gagal membuat gambar"))), "image/jpeg", 0.92));
      const raw = new File([blob], `foto-${Date.now()}.jpg`, { type: "image/jpeg" });
      const { default: compress } = await import("browser-image-compression");
      const small = await compress(raw, { maxSizeMB: 1, maxWidthOrHeight: 2000, useWebWorker: true, fileType: "image/jpeg", initialQuality: 0.85 });
      onCapture(new File([small], raw.name, { type: "image/jpeg" }));
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memproses foto");
    } finally {
      setSaving(false);
    }
  };

  const handle = "absolute size-4 rounded-full border-2 border-white bg-[var(--brand)] shadow";

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={
        <span className="flex items-center gap-2">
          <Camera className="size-5 text-primary-600" /> {shot || file ? "Pangkas & simpan foto" : "Ambil foto"}
        </span>
      }
      footer={
        shot || file ? (
          <>
            {file ? (
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                Batal
              </Button>
            ) : (
              <Button variant="ghost" icon={<RefreshCw />} onClick={() => (setShot(null), setPreview(null))}>
                Ulangi
              </Button>
            )}
            <Button variant="outline" icon={<RotateCw />} onClick={rotate}>
              Putar
            </Button>
            <Button icon={<Check />} onClick={save} loading={saving} disabled={!shot}>
              Gunakan foto
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Batal
            </Button>
            <Button icon={<Camera />} onClick={take} disabled={Boolean(error)}>
              Ambil (Spasi)
            </Button>
          </>
        )
      }
    >
      {error && <p className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
      {file && !shot ? (
        !error && <p className="py-10 text-center text-sm text-muted">Memuat gambar…</p>
      ) : !shot ? (
        <div className="space-y-3" onKeyDown={(e) => e.key === " " && (e.preventDefault(), take())}>
          <div className="relative aspect-video overflow-hidden rounded-xl bg-black">
            <video ref={videoRef} className={`size-full object-contain ${mode === "user" && !deviceId ? "-scale-x-100" : ""}`} muted playsInline autoFocus />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" icon={<SwitchCamera />} onClick={() => (setDeviceId(""), setMode((m) => (m === "user" ? "environment" : "user")))}>
              {mode === "user" ? "Kamera depan" : "Kamera belakang"}
            </Button>
            {devices.length > 1 && (
              <div className="w-64">
                <Select value={deviceId} onChange={(e) => setDeviceId(e.target.value)} options={[{ value: "", label: "Otomatis" }, ...devices.map((d, i) => ({ value: d.deviceId, label: d.label || `Kamera ${i + 1}` }))]} aria-label="Pilih kamera" />
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="grid place-items-center">
          <div ref={imgBox} className="relative inline-block max-h-[60vh] touch-none select-none" onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {preview && <img src={preview} alt="Hasil foto" className="block max-h-[60vh] max-w-full" draggable={false} />}
            {/* Area gelap di luar kotak pangkas */}
            <div
              className="absolute cursor-move border-2 border-white shadow-[0_0_0_9999px_rgb(0_0_0/0.5)]"
              style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` }}
              data-kind="move"
              onPointerDown={onPointerDown}
            >
              <span className={`${handle} -left-2 -top-2 cursor-nwse-resize`} data-kind="nw" onPointerDown={onPointerDown} />
              <span className={`${handle} -right-2 -top-2 cursor-nesw-resize`} data-kind="ne" onPointerDown={onPointerDown} />
              <span className={`${handle} -bottom-2 -left-2 cursor-nesw-resize`} data-kind="sw" onPointerDown={onPointerDown} />
              <span className={`${handle} -bottom-2 -right-2 cursor-nwse-resize`} data-kind="se" onPointerDown={onPointerDown} />
            </div>
          </div>
          <p className="mt-2 text-xs text-muted">Seret kotak atau sudutnya untuk memangkas. Hasil dikompres otomatis (≤ 1 MB).</p>
        </div>
      )}
    </Modal>
  );
}
