"use client";

/**
 * DIALOG PEMBAYARAN.
 * - Pilih metode dengan tombol besar (tunai, debit, kredit, transfer, QRIS)
 * - Nominal default = sisa tagihan; tombol cepat untuk uang pas / pecahan umum
 * - Kembalian dihitung langsung saat tunai
 * - Tekan Enter untuk menyimpan
 */
import { useEffect, useState, useRef } from "react";
import { toast } from "sonner";
import { Banknote, CreditCard, Landmark, PiggyBank, QrCode, Wallet } from "lucide-react";
import { newIdempotencyKey } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import { rupiah } from "@/lib/format";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { UangInput } from "@/components/ui/standar-input";
import { useBillingAction, METODE_LABEL, type MetodeBayar, type TagihanDetail } from "./api";
import { EdcBayarPanel } from "@/features/edc/edc-bayar";

const METODE: { value: MetodeBayar; icon: typeof Banknote }[] = [
  { value: "TUNAI", icon: Banknote },
  { value: "DEBIT", icon: CreditCard },
  { value: "KREDIT", icon: Wallet },
  { value: "TRANSFER", icon: Landmark },
  { value: "QRIS", icon: QrCode },
];

/**
 * Input rupiah: tampil "150.000", nilai number. Memakai UangInput standar — koma = desimal
 * (dibuang), sehingga menempel "150.000,50" TIDAK menjadi Rp 15.000.050 (sebelumnya semua
 * non-digit dibuang → nominal 100× lipat).
 */
function MoneyInput({ value, onChange, autoFocus, id, label }: { value: number; onChange: (n: number) => void; autoFocus?: boolean; id?: string; label?: string }) {
  return <UangInput id={id} aria-label={label} autoFocus={autoFocus} className="h-12 text-lg font-bold" value={value || ""} onChange={(n) => onChange(n === "" ? 0 : n)} />;
}

export function BayarDialog({
  open,
  onOpenChange,
  tagihan,
  onPaid,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  tagihan: TagihanDetail;
  onPaid: (res: { pembayaran_id: number; no_kwitansi: string; kembalian: number }) => void;
}) {
  const action = useBillingAction();
  const [metode, setMetode] = useState<MetodeBayar>("TUNAI");
  const [jumlah, setJumlah] = useState(0);
  const [diterima, setDiterima] = useState(0);
  const [referensi, setReferensi] = useState("");

  // KEAMANAN: satu kunci idempotensi per dialog dibuka — klik ganda / kirim ulang
  // karena jaringan putus tidak membuat pembayaran tercatat dua kali.
  const idemKey = useRef(newIdempotencyKey());
  const saldoDeposit = tagihan.deposit_saldo ?? 0;
  useEffect(() => {
    if (open) {
      idemKey.current = newIdempotencyKey();
      setMetode("TUNAI");
      setJumlah(tagihan.sisa);
      setDiterima(tagihan.sisa);
      setReferensi("");
    }
  }, [open, tagihan.sisa]);
  // Tagihan sudah dilunasi kasir lain (realtime) → tutup dialog agar tidak menyimpan data basi.
  useEffect(() => {
    if (open && (tagihan.status !== "FINAL" || tagihan.sisa <= 0)) {
      toast.info("Tagihan sudah tidak memiliki sisa — dialog ditutup");
      onOpenChange(false);
    }
  }, [open, tagihan.status, tagihan.sisa, onOpenChange]);

  const tunai = metode === "TUNAI";
  const deposit = metode === "DEPOSIT";
  const kembalian = tunai ? diterima - jumlah : 0;
  const invalid =
    jumlah <= 0 || jumlah > tagihan.sisa || (tunai && diterima < jumlah) || (deposit && jumlah > saldoDeposit) || (!tunai && !deposit && !referensi.trim());
  const pilihMetode = (m: MetodeBayar) => {
    setMetode(m);
    // Deposit: nominal default = yang bisa ditutup saldo.
    if (m === "DEPOSIT") setJumlah(Math.min(tagihan.sisa, saldoDeposit));
    else if (metode === "DEPOSIT") setJumlah(tagihan.sisa);
  };

  // Pecahan uang cepat: uang pas + pembulatan ke atas pecahan umum.
  const cepat = Array.from(new Set([jumlah, ...[50_000, 100_000, 200_000, 500_000, 1_000_000].map((p) => Math.ceil(jumlah / p) * p)])).filter((v) => v >= jumlah).slice(0, 4);

  const submit = async () => {
    if (invalid || action.isPending) return;
    try {
      const res = (await action.mutateAsync({
        method: "post",
        path: `/billing/tagihan/${tagihan.id}/bayar`,
        idempotencyKey: idemKey.current,
        body: { metode, jumlah, uang_diterima: tunai ? diterima : undefined, referensi: tunai || deposit ? undefined : referensi.trim() },
      })) as { pembayaran_id: number; no_kwitansi: string; kembalian: number };
      toast.success(`Pembayaran diterima — ${res.no_kwitansi}`);
      onOpenChange(false);
      onPaid(res);
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Terima Pembayaran"
      description={`${tagihan.pasien_nama ?? "-"} · ${tagihan.no_tagihan}`}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button onClick={submit} loading={action.isPending} disabled={invalid}>
            Simpan Pembayaran
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="space-y-5"
      >
        <div className="flex items-center justify-between rounded-xl bg-primary-soft px-4 py-3">
          <span className="text-sm font-semibold text-primary-700 dark:text-primary-300">Sisa tagihan</span>
          <span className="tabular text-xl font-extrabold">{rupiah(tagihan.sisa)}</span>
        </div>

        <div className={cn("grid gap-2", saldoDeposit > 0 ? "grid-cols-3 sm:grid-cols-6" : "grid-cols-3 sm:grid-cols-5")} role="radiogroup" aria-label="Metode pembayaran">
          {[...METODE, ...(saldoDeposit > 0 ? [{ value: "DEPOSIT" as MetodeBayar, icon: PiggyBank }] : [])].map((m) => (
            <button
              key={m.value}
              type="button"
              role="radio"
              aria-checked={metode === m.value}
              onClick={() => pilihMetode(m.value)}
              className={cn(
                "flex flex-col items-center gap-1.5 rounded-xl border px-2 py-3 text-xs font-semibold transition-colors",
                metode === m.value ? "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300" : "border-border-strong hover:bg-surface-2",
              )}
            >
              <m.icon className="size-5" />
              {m.value === "DEPOSIT" ? "Deposit" : METODE_LABEL[m.value].replace("Kartu ", "")}
            </button>
          ))}
        </div>

        {/* Tombol simpan nonaktif bila jumlah > sisa — tampilkan alasannya (sebelumnya diam saja). */}
        <Field
          label="Jumlah dibayar"
          error={
            jumlah > tagihan.sisa
              ? `Melebihi sisa tagihan (${rupiah(tagihan.sisa)})`
              : deposit && jumlah > saldoDeposit
                ? `Melebihi saldo deposit (${rupiah(saldoDeposit)})`
                : undefined
          }
          hint={deposit ? `Saldo deposit pasien ${rupiah(saldoDeposit)} — dipotong dari uang muka, tanpa uang masuk.` : "Boleh kurang dari sisa (pembayaran bertahap)."}
        >
          <MoneyInput label="Jumlah dibayar" value={jumlah} onChange={(n) => { setJumlah(n); if (diterima < n) setDiterima(n); }} />
        </Field>

        {deposit ? null : tunai ? (
          <>
            <Field label="Uang diterima">
              <MoneyInput label="Uang diterima" value={diterima} onChange={setDiterima} autoFocus />
            </Field>
            <div className="flex flex-wrap gap-2">
              {cepat.map((v) => (
                <Button key={v} variant="outline" size="sm" onClick={() => setDiterima(v)}>
                  {v === jumlah ? "Uang pas" : rupiah(v)}
                </Button>
              ))}
            </div>
            <div className={cn("flex items-center justify-between rounded-xl px-4 py-3", kembalian < 0 ? "bg-danger-soft" : "bg-success-soft")}>
              <span className="text-sm font-semibold">{kembalian < 0 ? "Uang kurang" : "Kembalian"}</span>
              <span className="tabular text-xl font-extrabold">{rupiah(Math.abs(kembalian))}</span>
            </div>
          </>
        ) : (
          <>
          {/* N3-11: kirim nominal ke terminal EDC → approval otomatis (fallback: isi manual di bawah). */}
          {(metode === "DEBIT" || metode === "KREDIT" || metode === "QRIS") && (
            <EdcBayarPanel tagihanId={tagihan.id} metode={metode} jumlah={jumlah} disabled={jumlah <= 0 || jumlah > tagihan.sisa} onPaid={(res) => { onOpenChange(false); onPaid(res); }} />
          )}
          <Field label="No. referensi / approval" required hint="Nomor approval EDC, ID transaksi QRIS, atau no. bukti transfer.">
            <Input value={referensi} onChange={(e) => setReferensi(e.target.value)} autoFocus maxLength={60} />
          </Field>
          </>
        )}
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}
