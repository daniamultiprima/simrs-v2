"use client";

/**
 * TAMPILAN TRANSAKSI PEMBAYARAN ONLINE — dipakai layar kasir & portal pasien.
 *
 * KEAMANAN / CSP:
 *  - QRIS dirender SENDIRI dari qr_string (library `qrcode`, hasil data: URL) → tidak memuat
 *    skrip/gambar dari domain provider.
 *  - Bila provider hanya memberi gambar QR (Midtrans), gambar diambil lewat endpoint SIMRS
 *    (diproksikan server) → CSP img-src tetap 'self'.
 *  - Halaman pembayaran provider dibuka sebagai navigasi biasa (tab baru / redirect), bukan iframe.
 */
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { CheckCircle2, Clock, Copy, ExternalLink, QrCode, ShieldAlert, XCircle } from "lucide-react";
import { toast } from "sonner";
import { rupiah, tanggalJam } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { NAMA_PROVIDER, SINGKAT_METODE_PG, STATUS_PG, hitungMundur, type TransaksiPG } from "./api";

/** Gambar QR dari teks (QRIS / URL) — dirender di browser. */
export function QrDariTeks({ value, size = 260, label }: { value: string; size?: number; label: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let batal = false;
    // Level koreksi M sesuai rekomendasi QRIS; margin 2 modul agar mudah dipindai.
    QRCode.toDataURL(value, { errorCorrectionLevel: "M", margin: 2, width: size * 2 })
      .then((url) => !batal && setSrc(url))
      .catch(() => !batal && setSrc(null));
    return () => {
      batal = true;
    };
  }, [value, size]);
  if (!src) return <div className="animate-pulse rounded-xl bg-surface-2" style={{ width: size, height: size }} aria-label="Menyiapkan QR" />;
  // eslint-disable-next-line @next/next/no-img-element -- data: URL buatan sendiri, bukan aset statis
  return <img src={src} width={size} height={size} alt={label} className="rounded-xl border border-border bg-white p-1" />;
}

/** Hitung mundur dari sisa_detik saat data diterima. */
export function useSisaDetik(sisaDetik: number, diterimaPada: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return Math.max(0, sisaDetik - Math.floor((now - diterimaPada) / 1000));
}

export function TampilanTransaksi({
  trx,
  diterimaPada,
  mode,
  qrGambarUrl,
}: {
  trx: TransaksiPG;
  /** waktu (ms) data transaksi diterima — untuk hitung mundur */
  diterimaPada: number;
  mode: "kasir" | "portal";
  /** URL endpoint SIMRS untuk gambar QR (bila trx.qr_gambar) */
  qrGambarUrl: string;
}) {
  const sisa = useSisaDetik(trx.sisa_detik, diterimaPada);
  const st = STATUS_PG[trx.status];
  const menunggu = trx.status === "MENUNGGU";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-xl bg-primary-soft px-4 py-3">
        <div>
          <p className="text-sm font-semibold text-primary-700 dark:text-primary-300">Total dibayar</p>
          <p className="text-xs text-muted">
            {NAMA_PROVIDER[trx.provider]} · {SINGKAT_METODE_PG[trx.metode]}
          </p>
        </div>
        <span className="tabular text-xl font-extrabold">{rupiah(trx.jumlah)}</span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge tone={st.tone} dot>
          {st.label}
        </Badge>
        {menunggu && (
          <span className={cn("inline-flex items-center gap-1.5 text-sm font-semibold tabular", sisa < 60 ? "text-danger" : "text-muted")}>
            <Clock className="size-4" /> Berlaku {hitungMundur(sisa)}
          </span>
        )}
      </div>

      {menunggu && sisa > 0 && trx.metode === "QRIS" && (
        <div className="flex flex-col items-center gap-2">
          {trx.qr_string ? (
            <QrDariTeks value={trx.qr_string} label={`QRIS pembayaran ${rupiah(trx.jumlah)}`} />
          ) : trx.qr_gambar ? (
            // eslint-disable-next-line @next/next/no-img-element -- gambar QR diproksikan server SIMRS (same-origin)
            <img src={qrGambarUrl} width={260} height={260} alt={`QRIS pembayaran ${rupiah(trx.jumlah)}`} className="rounded-xl border border-border bg-white p-1" />
          ) : null}
          <p className="max-w-xs text-center text-sm text-muted">
            <QrCode className="mr-1 inline size-4" />
            Pindai dengan aplikasi m-banking atau e-wallet apa pun yang mendukung QRIS. Pastikan nominal & nama merchant sesuai.
          </p>
        </div>
      )}

      {menunggu && sisa > 0 && trx.metode === "LINK" && trx.redirect_url && (
        <div className="flex flex-col items-center gap-3">
          {mode === "kasir" ? (
            <>
              <QrDariTeks value={trx.redirect_url} size={220} label="QR tautan halaman pembayaran" />
              <p className="max-w-sm text-center text-sm text-muted">Pasien memindai QR ini dengan kamera ponsel untuk membuka halaman pembayaran, atau kirim tautannya.</p>
              <div className="flex flex-wrap justify-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  icon={<Copy />}
                  onClick={() =>
                    navigator.clipboard
                      .writeText(trx.redirect_url!)
                      .then(() => toast.success("Tautan disalin"))
                      .catch(() => toast.error("Gagal menyalin"))
                  }
                >
                  Salin tautan
                </Button>
                <Button variant="ghost" size="sm" icon={<ExternalLink />} onClick={() => window.open(trx.redirect_url!, "_blank", "noopener,noreferrer")}>
                  Buka
                </Button>
              </div>
            </>
          ) : (
            <Button size="lg" icon={<ExternalLink />} onClick={() => window.location.assign(trx.redirect_url!)}>
              Lanjut ke halaman pembayaran
            </Button>
          )}
        </div>
      )}

      {menunggu && sisa > 0 && trx.metode === "VA" && trx.va_nomor && (
        <div className="flex flex-col items-center gap-2">
          <p className="text-sm text-muted">Nomor Virtual Account{trx.va_bank ? ` ${trx.va_bank}` : ""}</p>
          <p className="tabular select-all break-all text-center text-2xl font-extrabold tracking-wider">{trx.va_nomor}</p>
          <Button
            variant="outline"
            size="sm"
            icon={<Copy />}
            onClick={() =>
              navigator.clipboard
                .writeText(trx.va_nomor!)
                .then(() => toast.success("Nomor VA disalin"))
                .catch(() => toast.error("Gagal menyalin"))
            }
          >
            Salin nomor VA
          </Button>
          <p className="max-w-sm text-center text-sm text-muted">Transfer TEPAT {rupiah(trx.jumlah)} lewat m-banking / ATM / teller ke nomor ini sebelum masa berlaku habis. Status diperbarui otomatis.</p>
        </div>
      )}

      {menunggu && sisa === 0 && <Alert tone="warning">Masa berlaku habis. Sistem sedang memastikan status ke penyedia pembayaran…</Alert>}

      {trx.status === "DIBAYAR" && (
        <Alert tone="success" title="Pembayaran diterima">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="size-4" />
            {trx.no_kwitansi ? `Kuitansi ${trx.no_kwitansi}` : "Kuitansi tercatat"}
            {trx.dibayar_at ? ` · ${tanggalJam(trx.dibayar_at)}` : ""}
          </span>
        </Alert>
      )}
      {(trx.status === "KEDALUWARSA" || trx.status === "DIBATALKAN" || trx.status === "GAGAL") && (
        <Alert tone="info">
          <span className="flex items-center gap-2">
            <XCircle className="size-4" />
            Transaksi {st.label.toLowerCase()}. {mode === "portal" ? "Silakan buat pembayaran baru bila masih ingin membayar." : "Buat transaksi baru bila pasien masih ingin membayar online."}
          </span>
        </Alert>
      )}
      {trx.status === "PERLU_TINJAU" && (
        <Alert tone="danger" title="Perlu ditinjau petugas">
          <span className="flex items-start gap-2">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" />
            {mode === "kasir"
              ? trx.catatan ?? "Dana diterima tetapi tidak dapat dicatat otomatis."
              : "Pembayaran Anda sedang diperiksa petugas kasir. Simpan bukti pembayaran dari aplikasi Anda dan hubungi kasir bila perlu."}
          </span>
        </Alert>
      )}

      <p className="text-center text-xs text-subtle">No. transaksi {trx.order_id}</p>
    </div>
  );
}
