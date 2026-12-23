"use client";

/**
 * TOMBOL PINDAI CEPAT (topbar) — pindai gelang / kartu pasien / kode booking /
 * QR dokumen dengan kamera, lalu langsung diarahkan:
 *   - No. RM (≤ 10 digit) → halaman pasien (jika tepat 1 hasil)
 *   - NIK (16) / No. BPJS (13) → pencarian pasien
 *   - URL /verifikasi/...       → halaman verifikasi dokumen
 *   - lainnya (No. registrasi / kode booking) → pencarian pendaftaran
 * Pintasan: Ctrl+Shift+S.
 */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ScanQrCode } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAuth } from "@/hooks/use-auth";
import { QrScanner } from "./qr-scanner";

export function QrScanButton() {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const { can } = useAuth();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onResult = async (raw: string) => {
    const text = raw.trim();
    const verif = text.match(/\/verifikasi\/([A-Za-z0-9_-]{24})/);
    if (verif) return router.push(`/verifikasi/${verif[1]}`);
    if (/^\d{1,10}$/.test(text) && can("pasien.lihat")) {
      try {
        const rows = await api.get<{ id: number; no_rm: string }[]>("/pasien", { q: text, limit: 5 });
        const exact = rows.filter((r) => r.no_rm.replace(/^0+/, "") === text.replace(/^0+/, ""));
        if (exact.length === 1) return router.push(`/pasien/${exact[0].id}`);
      } catch {
        /* lanjut ke pencarian */
      }
      return router.push(`/pasien?q=${encodeURIComponent(text)}`);
    }
    if (/^\d{13}$|^\d{16}$/.test(text)) return router.push(`/pasien?q=${encodeURIComponent(text)}`);
    if (can("pendaftaran.lihat")) return router.push(`/pendaftaran?q=${encodeURIComponent(text)}`);
    toast.info(`Kode terbaca: ${text}`);
  };

  return (
    <>
      <button onClick={() => setOpen(true)} className="grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2" aria-label="Pindai QR / barcode (Ctrl+Shift+S)" title="Pindai QR / barcode (Ctrl+Shift+S)">
        <ScanQrCode className="size-[18px]" />
      </button>
      <QrScanner open={open} onOpenChange={setOpen} onResult={(t) => void onResult(t)} />
    </>
  );
}
