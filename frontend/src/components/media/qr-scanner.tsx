"use client";

/**
 * PEMINDAI QR / BARCODE LEWAT KAMERA (@zxing/browser, MIT).
 *
 *   <QrScanner open={open} onOpenChange={setOpen} onResult={(teks) => cari(teks)} />
 *
 * Membaca QR, Code128 (gelang & kartu pasien), EAN, dan Code39. Mendukung
 * pilihan kamera depan/belakang dan senter (bila perangkat mendukung).
 * Bunyi "bip" singkat saat berhasil (WebAudio, tanpa file suara).
 */
import { useEffect, useRef, useState } from "react";
import type { IScannerControls } from "@zxing/browser";
import { Camera, Flashlight, Keyboard, Loader2 } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { cameraErrorMessage } from "./camera-errors";

function beep() {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 1200;
    g.gain.value = 0.08;
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.12);
    o.onended = () => void ctx.close();
  } catch {
    /* audio tidak tersedia */
  }
}

export function QrScanner({ open, onOpenChange, onResult }: { open: boolean; onOpenChange: (o: boolean) => void; onResult: (text: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const controls = useRef<IScannerControls | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [torch, setTorch] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [manual, setManual] = useState("");
  const onResultRef = useRef(onResult);
  useEffect(() => {
    onResultRef.current = onResult;
  }, [onResult]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setError(null);
    setStarting(true);
    (async () => {
      try {
        const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([import("@zxing/browser"), import("@zxing/library")]);
        const hints = new Map();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE, BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.EAN_13, BarcodeFormat.EAN_8]);
        hints.set(DecodeHintType.TRY_HARDER, true);
        const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 150 });
        if (!devices.length) {
          const list = await BrowserMultiFormatReader.listVideoInputDevices();
          if (alive) setDevices(list);
        }
        const constraints: MediaStreamConstraints = deviceId ? { video: { deviceId: { exact: deviceId } } } : { video: { facingMode: "environment" } };
        const c = await reader.decodeFromConstraints(constraints, videoRef.current ?? undefined, (result) => {
          if (!result) return;
          const text = result.getText().trim();
          if (!text) return;
          beep();
          controls.current?.stop();
          onResultRef.current(text);
          onOpenChange(false);
        });
        if (!alive) return c.stop();
        controls.current = c;
        setTorchSupported(typeof c.switchTorch === "function");
      } catch (e) {
        if (alive) setError(cameraErrorMessage(e));
      } finally {
        if (alive) setStarting(false);
      }
    })();
    return () => {
      alive = false;
      controls.current?.stop();
      controls.current = null;
      setTorch(false);
      setTorchSupported(false);
    };
    // devices sengaja tidak jadi dependency (hanya dibaca sekali)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, deviceId, onOpenChange]);

  const toggleTorch = async () => {
    try {
      await controls.current?.switchTorch?.(!torch);
      setTorch((t) => !t);
    } catch {
      setError("Senter tidak didukung perangkat ini");
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      dismissable
      size="md"
      title={
        <span className="flex items-center gap-2">
          <Camera className="size-5 text-primary-600" /> Pindai QR / Barcode
        </span>
      }
      description="Arahkan kamera ke QR kode booking, gelang, atau kartu pasien."
    >
      <div className="space-y-3">
        <div className="relative aspect-video overflow-hidden rounded-xl bg-black">
          <video ref={videoRef} className="size-full object-cover" muted playsInline />
          {/* Bingkai bidik */}
          <div className="pointer-events-none absolute inset-[15%] rounded-xl border-2 border-white/80 shadow-[0_0_0_9999px_rgb(0_0_0/0.35)]" />
          {starting && (
            <div className="absolute inset-0 grid place-items-center text-sm text-white">
              <Loader2 className="size-6 animate-spin" />
            </div>
          )}
          {torchSupported && (
            <button onClick={toggleTorch} className="absolute bottom-3 right-3 grid size-10 place-items-center rounded-full bg-black/60 text-white" aria-label="Senter" aria-pressed={torch}>
              <Flashlight className="size-5" />
            </button>
          )}
        </div>
        {error && <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
        <div className="flex flex-wrap items-end gap-2">
          {devices.length > 1 && (
            <div className="min-w-48 flex-1">
              <Select
                value={deviceId}
                onChange={(e) => setDeviceId(e.target.value)}
                options={[{ value: "", label: "Kamera belakang (otomatis)" }, ...devices.map((d, i) => ({ value: d.deviceId, label: d.label || `Kamera ${i + 1}` }))]}
                aria-label="Pilih kamera"
              />
            </div>
          )}
          {/* Alternatif: scanner USB (berfungsi seperti keyboard) atau ketik manual */}
          <form
            className="flex flex-1 gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (manual.trim()) {
                onResult(manual.trim());
                setManual("");
                onOpenChange(false);
              }
            }}
          >
            <Input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="atau ketik / scan USB…" leading={<Keyboard />} aria-label="Masukkan kode manual" />
            <Button type="submit" variant="secondary" disabled={!manual.trim()}>
              OK
            </Button>
          </form>
        </div>
      </div>
    </Modal>
  );
}
