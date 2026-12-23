"use client";

/**
 * DEPOSIT / UANG MUKA PASIEN — komponen bersama (drawer kasir, halaman Deposit, panel RI).
 *  - DepositRingkas      saldo + riwayat singkat + tombol Terima / Ajukan pengembalian
 *  - TerimaDepositDialog terima deposit (tunai/transfer/QRIS) → bukti tercetak otomatis
 *  - RefundDepositDialog ajukan pengembalian sisa deposit (menunggu persetujuan petugas lain)
 */
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Ban, Banknote, Landmark, PiggyBank, Printer, QrCode, Undo2 } from "lucide-react";
import { newIdempotencyKey } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import { rupiah, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Badge, type Tone } from "@/components/ui/badge";
import { Input, Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { UangInput } from "@/components/ui/standar-input";
import { Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { useDepositAction, useDepositPasien, type DepositTrx } from "./api";

const openPrint = (path: string) => window.open(path, "_blank", "noopener");

export const JENIS_DEPOSIT: Record<DepositTrx["jenis"], string> = { TERIMA: "Deposit masuk", PAKAI: "Dipakai bayar", REFUND: "Pengembalian" };
export const STATUS_DEPOSIT: Record<DepositTrx["status"], { label: string; tone: Tone }> = {
  SAH: { label: "Sah", tone: "success" },
  MENUNGGU: { label: "Menunggu persetujuan", tone: "warning" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  BATAL: { label: "Batal", tone: "neutral" },
};
const METODE_DEPOSIT = [
  { value: "TUNAI" as const, label: "Tunai", icon: Banknote },
  { value: "TRANSFER" as const, label: "Transfer", icon: Landmark },
  { value: "QRIS" as const, label: "QRIS", icon: QrCode },
];
type MetodeDeposit = (typeof METODE_DEPOSIT)[number]["value"];

function MetodePicker({ value, onChange, pilihan }: { value: MetodeDeposit; onChange: (m: MetodeDeposit) => void; pilihan: MetodeDeposit[] }) {
  return (
    <div className={cn("grid gap-2", pilihan.length === 3 ? "grid-cols-3" : "grid-cols-2")} role="radiogroup" aria-label="Metode">
      {METODE_DEPOSIT.filter((m) => pilihan.includes(m.value)).map((m) => (
        <button
          key={m.value}
          type="button"
          role="radio"
          aria-checked={value === m.value}
          onClick={() => onChange(m.value)}
          className={cn(
            "flex flex-col items-center gap-1.5 rounded-xl border px-2 py-3 text-xs font-semibold transition-colors",
            value === m.value ? "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300" : "border-border-strong hover:bg-surface-2",
          )}
        >
          <m.icon className="size-5" />
          {m.label}
        </button>
      ))}
    </div>
  );
}

export function TerimaDepositDialog({
  open,
  onOpenChange,
  pasienId,
  pasienNama,
  kunjunganId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  pasienId: number;
  pasienNama?: string | null;
  kunjunganId?: number | null;
}) {
  const action = useDepositAction();
  const [metode, setMetode] = useState<MetodeDeposit>("TUNAI");
  const [jumlah, setJumlah] = useState<number | "">("");
  const [referensi, setReferensi] = useState("");
  const [keterangan, setKeterangan] = useState("");
  const idem = useRef(newIdempotencyKey());

  useEffect(() => {
    if (open) {
      idem.current = newIdempotencyKey();
      setMetode("TUNAI");
      setJumlah("");
      setReferensi("");
      setKeterangan("");
    }
  }, [open]);

  const n = typeof jumlah === "number" ? jumlah : 0;
  const invalid = n <= 0 || (metode !== "TUNAI" && !referensi.trim());

  const simpan = async () => {
    if (invalid || action.isPending) return;
    try {
      const d = await action.mutateAsync({
        method: "post",
        path: "/billing/deposit",
        idempotencyKey: idem.current,
        body: { pasien_id: pasienId, kunjungan_id: kunjunganId ?? undefined, metode, jumlah: n, referensi: referensi.trim() || undefined, keterangan: keterangan.trim() || undefined },
      });
      toast.success(`Deposit diterima — ${d.no_transaksi}`);
      onOpenChange(false);
      openPrint(`/cetak/deposit/${d.id}`);
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Terima Deposit / Uang Muka"
      description={pasienNama ?? undefined}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button onClick={simpan} loading={action.isPending} disabled={invalid}>
            Simpan & Cetak Bukti
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          simpan();
        }}
      >
        <MetodePicker value={metode} onChange={setMetode} pilihan={["TUNAI", "TRANSFER", "QRIS"]} />
        <Field label="Jumlah deposit" required>
          <UangInput value={jumlah} onChange={setJumlah} autoFocus className="h-12 text-lg font-bold" aria-label="Jumlah deposit" />
        </Field>
        {metode !== "TUNAI" && (
          <Field label="No. referensi" required hint="No. bukti transfer / ID transaksi QRIS.">
            <Input value={referensi} maxLength={60} onChange={(e) => setReferensi(e.target.value)} aria-label="No. referensi" />
          </Field>
        )}
        <Field label="Keterangan">
          <Input value={keterangan} maxLength={255} onChange={(e) => setKeterangan(e.target.value)} placeholder="Mis. uang muka rawat inap" aria-label="Keterangan" />
        </Field>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

export function RefundDepositDialog({ open, onOpenChange, pasienId, pasienNama, saldo }: { open: boolean; onOpenChange: (o: boolean) => void; pasienId: number; pasienNama?: string | null; saldo: number }) {
  const action = useDepositAction();
  const [metode, setMetode] = useState<MetodeDeposit>("TUNAI");
  const [jumlah, setJumlah] = useState<number | "">("");
  const [referensi, setReferensi] = useState("");
  const [alasan, setAlasan] = useState("");
  const idem = useRef(newIdempotencyKey());

  useEffect(() => {
    if (open) {
      idem.current = newIdempotencyKey();
      setMetode("TUNAI");
      setJumlah(saldo);
      setReferensi("");
      setAlasan("");
    }
  }, [open, saldo]);

  const n = typeof jumlah === "number" ? jumlah : 0;
  const lebih = n > saldo;
  const invalid = n <= 0 || lebih || alasan.trim().length < 3;

  const simpan = async () => {
    if (invalid || action.isPending) return;
    try {
      const d = await action.mutateAsync({
        method: "post",
        path: "/billing/deposit/refund",
        idempotencyKey: idem.current,
        body: { pasien_id: pasienId, metode, jumlah: n, referensi: referensi.trim() || undefined, alasan: alasan.trim() },
      });
      toast.success(`Pengembalian ${d.no_transaksi} diajukan — menunggu persetujuan`);
      onOpenChange(false);
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Ajukan Pengembalian Deposit"
      description={pasienNama ?? undefined}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button onClick={simpan} loading={action.isPending} disabled={invalid}>
            Ajukan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between rounded-xl bg-primary-soft px-4 py-3">
          <span className="text-sm font-semibold text-primary-700 dark:text-primary-300">Saldo deposit</span>
          <span className="tabular text-xl font-extrabold">{rupiah(saldo)}</span>
        </div>
        <MetodePicker value={metode} onChange={setMetode} pilihan={["TUNAI", "TRANSFER"]} />
        <Field label="Jumlah dikembalikan" required error={lebih ? `Melebihi saldo deposit (${rupiah(saldo)})` : undefined}>
          <UangInput value={jumlah} onChange={setJumlah} className="h-12 text-lg font-bold" aria-label="Jumlah dikembalikan" />
        </Field>
        {metode === "TRANSFER" && (
          <Field label="Rekening tujuan / no. referensi" hint="Boleh diisi saat persetujuan.">
            <Input value={referensi} maxLength={60} onChange={(e) => setReferensi(e.target.value)} aria-label="No. referensi" />
          </Field>
        )}
        <Field label="Alasan" required hint="Pengembalian baru dibayarkan setelah DISETUJUI petugas lain (izin persetujuan deposit).">
          <Textarea rows={2} maxLength={255} value={alasan} onChange={(e) => setAlasan(e.target.value)} aria-label="Alasan pengembalian" placeholder="Mis. pasien pulang, sisa deposit dikembalikan" />
        </Field>
      </div>
    </Modal>
  );
}

/** Saldo & riwayat deposit pasien + aksi. `compact` = ringkas (drawer kasir / panel RI). */
export function DepositRingkas({
  pasienId,
  pasienNama,
  kunjunganId,
  compact = false,
}: {
  pasienId: number;
  pasienNama?: string | null;
  kunjunganId?: number | null;
  compact?: boolean;
}) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const action = useDepositAction();
  const { data, isLoading } = useDepositPasien(pasienId);
  const [terima, setTerima] = useState(false);
  const [refund, setRefund] = useState(false);

  if (isLoading) return <Spinner />;
  if (!data) return null;
  const rows = compact ? data.transaksi.slice(0, 5) : data.transaksi;
  const bolehBatal = (t: DepositTrx) =>
    (t.jenis === "TERIMA" && t.status === "SAH" && can("kasir.batal")) || (t.jenis === "REFUND" && t.status === "MENUNGGU" && (can("kasir.deposit") || can("kasir.batal")));

  const batal = async (t: DepositTrx) => {
    const r = await confirm({ title: `Batalkan ${t.no_transaksi}?`, tone: "danger", reason: true, reasonLabel: "Alasan pembatalan", confirmText: "Batalkan" });
    if (!r || typeof r !== "object") return;
    try {
      await action.mutateAsync({ method: "post", path: `/billing/deposit/${t.id}/batal`, body: { alasan: r.reason } });
      toast.success(`${t.no_transaksi} dibatalkan`);
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-primary-soft text-primary-600">
            <PiggyBank className="size-5" />
          </span>
          <div>
            <p className="text-xs font-semibold text-muted">Saldo deposit / uang muka</p>
            <p className="tabular text-xl font-extrabold" data-testid="saldo-deposit">
              {rupiah(data.saldo)}
            </p>
            {data.menunggu_refund > 0 && <p className="text-xs text-warning">Pengembalian menunggu persetujuan: {rupiah(data.menunggu_refund)}</p>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {can("kasir.deposit") && (
            <Button size="sm" icon={<PiggyBank />} onClick={() => setTerima(true)}>
              Terima deposit
            </Button>
          )}
          {can("kasir.deposit") && data.saldo > 0 && (
            <Button size="sm" variant="outline" icon={<Undo2 />} onClick={() => setRefund(true)}>
              Ajukan pengembalian
            </Button>
          )}
        </div>
      </div>

      {rows.length > 0 && (
        <ul className="mt-3 divide-y divide-border rounded-lg border border-border text-sm">
          {rows.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className={cn("font-semibold", (t.status === "BATAL" || t.status === "DITOLAK") && "text-muted line-through")}>
                  {t.no_transaksi} · {JENIS_DEPOSIT[t.jenis]}
                  {t.metode ? ` · ${t.metode}` : ""}
                </p>
                <p className="text-xs text-muted">
                  {tanggalJam(t.waktu)} · {t.dibuat_nama}
                  {t.no_tagihan ? ` · ${t.no_tagihan}` : ""}
                  {t.disetujui_nama ? ` · disetujui ${t.disetujui_nama}` : ""}
                  {t.alasan_tolak ? ` · ditolak: ${t.alasan_tolak}` : ""}
                  {t.alasan_batal ? ` · batal: ${t.alasan_batal}` : ""}
                </p>
              </div>
              {t.status !== "SAH" && <Badge tone={STATUS_DEPOSIT[t.status].tone}>{STATUS_DEPOSIT[t.status].label}</Badge>}
              <span className={cn("tabular font-bold", t.jenis === "TERIMA" ? "text-success" : "")}>
                {t.jenis === "TERIMA" ? "+" : "−"} {rupiah(t.jumlah)}
              </span>
              <div className="flex gap-1">
                {t.jenis !== "PAKAI" && t.status !== "BATAL" && (
                  <Button variant="ghost" size="icon-sm" aria-label={`Cetak bukti ${t.no_transaksi}`} onClick={() => openPrint(`/cetak/deposit/${t.id}`)}>
                    <Printer />
                  </Button>
                )}
                {bolehBatal(t) && (
                  <Button variant="danger-ghost" size="icon-sm" aria-label={`Batalkan ${t.no_transaksi}`} onClick={() => batal(t)}>
                    <Ban />
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {compact && data.transaksi.length > rows.length && (
        <a href={`/kasir/deposit?pasien=${pasienId}`} className="mt-2 inline-block text-xs font-semibold text-primary-600 hover:underline">
          Lihat semua riwayat deposit →
        </a>
      )}

      <TerimaDepositDialog open={terima} onOpenChange={setTerima} pasienId={pasienId} pasienNama={pasienNama ?? data.pasien.nama} kunjunganId={kunjunganId} />
      <RefundDepositDialog open={refund} onOpenChange={setRefund} pasienId={pasienId} pasienNama={pasienNama ?? data.pasien.nama} saldo={data.saldo} />
    </div>
  );
}
