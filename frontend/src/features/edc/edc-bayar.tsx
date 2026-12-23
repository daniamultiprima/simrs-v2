"use client";

/**
 * PANEL "KIRIM KE EDC" di dialog bayar kasir (N3-11): nominal dikirim ke terminal EDC/ECR, kode approval
 * diterima otomatis & pembayaran tercatat lewat jalur kasir yang sama (kuitansi, jurnal). Bila terminal
 * tidak menjawab (TIDAK PASTI) kasir memasukkan kode approval dari struk, atau membatalkan.
 * Tanpa terminal terdaftar panel tidak tampil — input no. approval manual tetap tersedia.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CreditCard, Loader2 } from "lucide-react";
import { newIdempotencyKey } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Alert } from "@/components/ui/feedback";
import { STATUS_EDC, useAksiEdc, useTerminal, useTransaksiEdc, type TransaksiEdc } from "./api";

const KUNCI_TERMINAL = "simrs:edc-terminal";

export function EdcBayarPanel({
  tagihanId,
  metode,
  jumlah,
  disabled,
  onPaid,
}: {
  tagihanId: number;
  metode: "DEBIT" | "KREDIT" | "QRIS";
  jumlah: number;
  disabled?: boolean;
  onPaid: (res: { pembayaran_id: number; no_kwitansi: string; kembalian: number }) => void;
}) {
  const { data: terminal } = useTerminal();
  const aksi = useAksiEdc();
  const [pilih, setPilih] = useState<number | null>(null);
  const [trx, setTrx] = useState<TransaksiEdc | null>(null);
  const [approval, setApproval] = useState("");
  // Transaksi "tidak pasti" yang tertinggal (dialog sempat ditutup) ditampilkan lagi agar dikonfirmasi/dibatalkan.
  const tertinggal = useTransaksiEdc({ tagihan_id: String(tagihanId), status: "TIDAK_PASTI" });
  useEffect(() => {
    const t = tertinggal.data?.[0];
    if (t && !trx) setTrx(t);
  }, [tertinggal.data, trx]);

  useEffect(() => {
    if (!terminal?.length || pilih) return;
    let simpan: number | null = null;
    try {
      simpan = Number(localStorage.getItem(KUNCI_TERMINAL)) || null;
    } catch {
      simpan = null;
    }
    setPilih(terminal.find((t) => t.id === simpan)?.id ?? terminal[0].id);
  }, [terminal, pilih]);

  if (!terminal?.length) return null;

  const selesai = (t: TransaksiEdc) => {
    setTrx(t);
    if (t.status === "DISETUJUI" && t.pembayaran_id) {
      toast.success(`Disetujui EDC (approval ${t.approval_code}) — ${t.no_kwitansi ?? ""}`);
      onPaid({ pembayaran_id: t.pembayaran_id, no_kwitansi: t.no_kwitansi ?? "", kembalian: 0 });
    } else if (t.status === "DITOLAK" || t.status === "GAGAL") toast.error(`${STATUS_EDC[t.status].label}: ${t.pesan ?? ""}`);
  };

  const kirim = async () => {
    if (!pilih) return;
    try {
      localStorage.setItem(KUNCI_TERMINAL, String(pilih));
    } catch {
      /* penyimpanan lokal tidak tersedia — abaikan */
    }
    try {
      selesai(await aksi.mutateAsync({ path: "/payment-gateway/edc/transaksi", body: { terminal_id: pilih, tagihan_id: tagihanId, metode, jumlah }, idempotencyKey: newIdempotencyKey() }));
    } catch (e) {
      toastGagal(e);
    }
  };

  const tidakPasti = trx?.status === "TIDAK_PASTI";
  return (
    <div className="space-y-3 rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Terminal EDC" className="min-w-48 flex-1">
          <Select value={pilih ?? ""} onChange={(e) => setPilih(Number(e.target.value))} options={terminal.map((t) => ({ value: String(t.id), label: t.label }))} disabled={aksi.isPending || tidakPasti} />
        </Field>
        <Button type="button" icon={aksi.isPending ? <Loader2 className="animate-spin" /> : <CreditCard />} disabled={disabled || aksi.isPending || tidakPasti || !pilih} onClick={kirim}>
          {aksi.isPending ? "Menunggu pasien tap/gesek kartu…" : `Kirim ${rupiah(jumlah)} ke EDC`}
        </Button>
      </div>
      {trx && trx.status === "PERLU_TINJAU" && <Alert tone="danger">{trx.pesan}</Alert>}
      {tidakPasti && trx && (
        <Alert tone="warning" title="Hasil terminal tidak pasti">
          <p className="mb-2">{trx.pesan} Periksa struk EDC: bila transaksi DISETUJUI, masukkan kode approval; bila tidak ada transaksi, batalkan.</p>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Kode approval dari struk" className="w-48"><Input value={approval} autoComplete="off" onChange={(e) => setApproval(e.target.value.replace(/[^A-Za-z0-9]/g, "").slice(0, 12))} /></Field>
            <Button type="button" size="sm" disabled={approval.length < 2} loading={aksi.isPending} onClick={async () => {
              try { selesai(await aksi.mutateAsync({ path: `/payment-gateway/edc/transaksi/${trx.id}/konfirmasi`, body: { approval_code: approval } })); setApproval(""); } catch (e) { toastGagal(e); }
            }}>Konfirmasi</Button>
            <Button type="button" size="sm" variant="danger-ghost" loading={aksi.isPending} onClick={async () => {
              try { setTrx(await aksi.mutateAsync({ path: `/payment-gateway/edc/transaksi/${trx.id}/batal`, body: { alasan: "Tidak ada transaksi di terminal (dicek kasir)" } })); toast.info("Transaksi EDC dibatalkan"); } catch (e) { toastGagal(e); }
            }}>Tidak ada transaksi</Button>
          </div>
        </Alert>
      )}
      <p className="text-xs text-muted">Atau isi nomor approval secara manual di bawah bila terminal tidak terhubung.</p>
    </div>
  );
}
