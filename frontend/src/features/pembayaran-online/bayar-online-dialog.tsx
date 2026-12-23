"use client";

/**
 * DIALOG "BAYAR ONLINE / QRIS" (layar kasir).
 * Alur: pilih penyedia & metode → QRIS tampil (atau QR tautan halaman pembayaran) →
 * status diperbarui otomatis (polling + realtime) → saat LUNAS dialog tertutup & kuitansi dicetak.
 *
 * Nominal SELALU sisa tagihan yang dihitung server — kasir tidak mengetik nominal.
 */
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Ban, Landmark, Link2, QrCode, RefreshCw } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, errorMessage, newIdempotencyKey } from "@/lib/api";
import { cn } from "@/lib/cn";
import { rupiah } from "@/lib/format";
import { useSocketEvent } from "@/hooks/use-socket";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { billingKeys, type TagihanDetail } from "@/features/billing/api";
import { LABEL_METODE_PG, pgKeys, useAksiPG, useOpsiPG, useTransaksiPG, type MetodePG, type ProviderPG } from "./api";
import { TampilanTransaksi } from "./tampilan-transaksi";

export function BayarOnlineDialog({
  open,
  onOpenChange,
  tagihan,
  onPaid,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  tagihan: TagihanDetail;
  onPaid: (pembayaranId: number) => void;
}) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const opsi = useOpsiPG(open);
  const aksi = useAksiPG();
  const [pilihan, setPilihan] = useState<{ provider: ProviderPG; metode: MetodePG } | null>(null);
  const [trxId, setTrxId] = useState<number | null>(null);
  const trx = useTransaksiPG(open ? trxId : null);
  const idemKey = useRef(newIdempotencyKey());
  const sudahDicetak = useRef<number | null>(null);

  useEffect(() => {
    if (open) {
      idemKey.current = newIdempotencyKey();
      setTrxId(null);
      setPilihan(null);
    }
  }, [open]);

  // Pilihan pertama otomatis — lewati QRIS bila sisa melebihi batas QRIS (tombolnya nonaktif).
  useEffect(() => {
    if (pilihan || !opsi.data?.length) return;
    for (const o of opsi.data) {
      const m = o.metode.find((x) => !(x === "QRIS" && tagihan.sisa > o.qris_maks));
      if (m) return setPilihan({ provider: o.provider, metode: m });
    }
  }, [opsi.data, pilihan, tagihan.sisa]);

  // Realtime: server mengabarkan perubahan status → ambil ulang segera.
  useSocketEvent<{ id: number; status: string }>(open ? "kasir:all" : null, "pembayaran-online:update", (p) => {
    if (p.id === trxId) qc.invalidateQueries({ queryKey: pgKeys.trx(p.id) });
  });

  // LUNAS → tutup & cetak kuitansi (sekali saja).
  const t = trx.data;
  useEffect(() => {
    if (t?.status === "DIBAYAR" && t.pembayaran_id && sudahDicetak.current !== t.id) {
      sudahDicetak.current = t.id;
      qc.invalidateQueries({ queryKey: billingKeys.all });
      toast.success(`Pembayaran online diterima — ${t.no_kwitansi ?? ""}`);
      onOpenChange(false);
      onPaid(t.pembayaran_id);
    }
  }, [t, onOpenChange, onPaid, qc]);

  const buat = async () => {
    if (!pilihan) return;
    try {
      const res = await aksi.mutateAsync({ path: `/payment-gateway/tagihan/${tagihan.id}`, body: pilihan, idempotencyKey: idemKey.current });
      setTrxId(res.id);
    } catch (e) {
      // Masih ada transaksi aktif dengan pilihan lain → tampilkan transaksi itu.
      const id = e instanceof ApiError && e.code === "PEMBAYARAN_ONLINE_AKTIF" ? Number((e.fields as unknown as { transaksi_id?: number })?.transaksi_id) : NaN;
      if (Number.isFinite(id) && id > 0) {
        toast.info("Masih ada pembayaran online aktif untuk tagihan ini");
        setTrxId(id);
      } else toast.error(errorMessage(e));
      idemKey.current = newIdempotencyKey();
    }
  };

  const batal = async () => {
    if (!t) return;
    if (!(await confirm({ title: "Batalkan pembayaran online?", description: "QR / tautan tidak bisa dipakai lagi. Bila pasien terlanjur membayar, pembayaran tetap tercatat otomatis.", tone: "danger", confirmText: "Batalkan" }))) return;
    try {
      const r = await aksi.mutateAsync({ path: `/payment-gateway/transaksi/${t.id}/batal` });
      toast.success(r.status === "DIBATALKAN" ? "Pembayaran online dibatalkan" : `Status: ${r.status}`);
      idemKey.current = newIdempotencyKey();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const cek = async () => {
    if (!t) return;
    try {
      await aksi.mutateAsync({ path: `/payment-gateway/transaksi/${t.id}/cek` });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const selesai = t && t.status !== "MENUNGGU";

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Bayar Online / QRIS"
      description={`${tagihan.pasien_nama ?? "-"} · ${tagihan.no_tagihan}`}
      footer={
        t ? (
          <>
            {t.status === "MENUNGGU" ? (
              <>
                <Button variant="danger-ghost" icon={<Ban />} onClick={batal} loading={aksi.isPending}>
                  Batalkan
                </Button>
                <Button variant="outline" icon={<RefreshCw />} onClick={cek} loading={aksi.isPending}>
                  Cek status
                </Button>
              </>
            ) : (
              <Button
                variant="outline"
                onClick={() => {
                  // Kunci baru: kunci lama sudah tercatat sukses → server akan me-replay transaksi lama.
                  idemKey.current = newIdempotencyKey();
                  setTrxId(null);
                }}
              >
                Buat transaksi baru
              </Button>
            )}
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Tutup
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Batal
            </Button>
            <Button onClick={buat} loading={aksi.isPending} disabled={!pilihan}>
              Buat pembayaran {rupiah(tagihan.sisa)}
            </Button>
          </>
        )
      }
    >
      {trxId ? (
        trx.isLoading || !t ? (
          <Spinner />
        ) : (
          <>
            <TampilanTransaksi trx={t} diterimaPada={trx.dataUpdatedAt} mode="kasir" qrGambarUrl={`/api/v1/payment-gateway/transaksi/${t.id}/qr`} />
            {selesai && t.status !== "DIBAYAR" && <p className="mt-3 text-center text-xs text-muted">Tekan “Buat transaksi baru” untuk mencoba lagi.</p>}
          </>
        )
      ) : opsi.isLoading ? (
        <Spinner />
      ) : !opsi.data?.length ? (
        <Alert tone="warning" title="Pembayaran online belum aktif">
          Super Admin perlu mengisi kredensial Midtrans / Xendit / Stripe / bank SNAP BI di Konsol Sistem → Integrasi dan mengaktifkan minimal satu metode.
        </Alert>
      ) : (
        <div className="space-y-5">
          <div className="flex items-center justify-between rounded-xl bg-primary-soft px-4 py-3">
            <span className="text-sm font-semibold text-primary-700 dark:text-primary-300">Sisa tagihan</span>
            <span className="tabular text-xl font-extrabold">{rupiah(tagihan.sisa)}</span>
          </div>
          <div className="space-y-3" role="radiogroup" aria-label="Penyedia & metode pembayaran online">
            {opsi.data.map((o) => (
              <div key={o.provider} className="rounded-xl border border-border p-3">
                <div className="mb-2 flex items-center gap-2">
                  <p className="font-bold">{o.nama}</p>
                  {o.mode === "DEV" && <Badge tone="info">Sandbox</Badge>}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {o.metode.map((m) => {
                    const aktif = pilihan?.provider === o.provider && pilihan.metode === m;
                    const melebihi = m === "QRIS" && tagihan.sisa > o.qris_maks;
                    return (
                      <button
                        key={m}
                        type="button"
                        role="radio"
                        aria-checked={aktif}
                        disabled={melebihi}
                        onClick={() => setPilihan({ provider: o.provider, metode: m })}
                        className={cn(
                          "flex items-center gap-2 rounded-lg border px-3 py-2.5 text-left text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                          aktif ? "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300" : "border-border-strong hover:bg-surface-2",
                        )}
                      >
                        {m === "QRIS" ? <QrCode className="size-5 shrink-0" /> : m === "VA" ? <Landmark className="size-5 shrink-0" /> : <Link2 className="size-5 shrink-0" />}
                        <span>
                          {LABEL_METODE_PG[m]}
                          {melebihi && <span className="block text-xs font-normal text-muted">Maks. {rupiah(o.qris_maks)} per transaksi QRIS</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted">Pembayaran tercatat otomatis setelah dikonfirmasi penyedia pembayaran — kuitansi dicetak seperti pembayaran kasir biasa.</p>
        </div>
      )}
    </Modal>
  );
}
