"use client";

/**
 * KONFIRMASI FINALISASI — penjamin BERKONTRAK tetapi diskon/tanggungan diisi MANUAL oleh kasir.
 * Sebelumnya finalisasi diam-diam menimpa nilai manual dengan hasil kontrak. Kini kasir memilih:
 *   • Terapkan kontrak → diskon & tanggungan dihitung ulang sesuai kontrak (nilai manual diganti);
 *   • Pertahankan nilai manual → kontrak tidak diterapkan, alasan wajib (tercatat di audit).
 */
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { FileSignature, PenLine } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import { rupiah } from "@/lib/format";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Alert } from "@/components/ui/feedback";
import { useBillingAction, type TagihanDetail } from "./api";

export type Perbandingan = {
  kontrak_nama: string;
  manual_diskon: number;
  manual_ditanggung: number;
  kontrak_diskon: number;
  kontrak_ditanggung: number;
  kontrak_bagian_pasien?: number;
};

export function KontrakOverrideDialog({
  open,
  onOpenChange,
  tagihan,
  data,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  tagihan: TagihanDetail;
  data: Perbandingan | null;
}) {
  const action = useBillingAction();
  const [pilihan, setPilihan] = useState<"TERAPKAN" | "MANUAL">("TERAPKAN");
  const [alasan, setAlasan] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    if (open) {
      setPilihan("TERAPKAN");
      setAlasan("");
      setErr("");
    }
  }, [open]);

  if (!data) return null;
  const pasienManual = Math.max(0, tagihan.total - data.manual_diskon - data.manual_ditanggung);
  const pasienKontrak = data.kontrak_bagian_pasien ?? Math.max(0, tagihan.total - data.kontrak_diskon - data.kontrak_ditanggung);

  const simpan = async () => {
    if (pilihan === "MANUAL" && alasan.trim().length < 3) return setErr("Alasan minimal 3 karakter");
    try {
      await action.mutateAsync({
        method: "post",
        path: `/billing/tagihan/${tagihan.id}/final`,
        body: pilihan === "MANUAL" ? { kontrak: "MANUAL", alasan: alasan.trim() } : { kontrak: "TERAPKAN" },
      });
      toast.success(pilihan === "MANUAL" ? "Tagihan difinalkan dengan nilai manual" : "Tagihan difinalkan — kontrak diterapkan");
      onOpenChange(false);
    } catch (e) {
      toastGagal(e);
    }
  };

  const opsi = ({ value, icon, title, desc, angka }: { value: "TERAPKAN" | "MANUAL"; icon: ReactNode; title: string; desc: string; angka: [string, number][] }) => (
    <button
      type="button"
      role="radio"
      aria-checked={pilihan === value}
      onClick={() => setPilihan(value)}
      className={cn(
        "flex w-full flex-col gap-2 rounded-xl border p-4 text-left transition-colors",
        pilihan === value ? "border-primary-600 bg-primary-soft" : "border-border-strong hover:bg-surface-2",
      )}
    >
      <span className="flex items-center gap-2 text-sm font-bold">
        {icon}
        {title}
      </span>
      <span className="text-xs text-muted">{desc}</span>
      <dl className="mt-1 grid grid-cols-3 gap-2 text-xs">
        {angka.map(([l, v]) => (
          <div key={l}>
            <dt className="text-muted">{l}</dt>
            <dd className="tabular font-bold">{rupiah(v)}</dd>
          </div>
        ))}
      </dl>
    </button>
  );

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Finalkan tagihan — nilai manual vs kontrak"
      description={`${tagihan.no_tagihan} · ${tagihan.penjamin_nama}`}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button onClick={simpan} loading={action.isPending}>
            {pilihan === "MANUAL" ? "Finalkan dengan nilai manual" : "Terapkan kontrak & finalkan"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Alert tone="warning">
          Diskon/tanggungan tagihan ini diisi <b>manual</b>. Penjamin {tagihan.penjamin_nama} memiliki kontrak <b>{data.kontrak_nama}</b> yang akan
          <b> menghitung ulang</b> bagian penjamin saat finalisasi. Pilih nilai yang dipakai.
        </Alert>
        <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Nilai yang dipakai">
          {opsi({
            value: "TERAPKAN",
            icon: <FileSignature className="size-4 text-primary-600" />,
            title: "Terapkan kontrak",
            desc: "Nilai manual diganti hasil perhitungan kontrak (diskon, eksklusi, plafon, hak kelas).",
            angka: [["Diskon", data.kontrak_diskon], ["Ditanggung", data.kontrak_ditanggung], ["Pasien", pasienKontrak]],
          })}
          {opsi({
            value: "MANUAL",
            icon: <PenLine className="size-4 text-warning" />,
            title: "Pertahankan nilai manual",
            desc: "Kontrak TIDAK diterapkan untuk tagihan ini. Alasan wajib & tercatat di audit.",
            angka: [["Diskon", data.manual_diskon], ["Ditanggung", data.manual_ditanggung], ["Pasien", pasienManual]],
          })}
        </div>
        {pilihan === "MANUAL" && (
          <Field label="Alasan mempertahankan nilai manual" required error={err}>
            <Textarea rows={2} maxLength={255} value={alasan} onChange={(e) => { setAlasan(e.target.value); setErr(""); }} aria-label="Alasan mempertahankan nilai manual" placeholder="Mis. persetujuan khusus penjamin (GL) no. …" />
          </Field>
        )}
      </div>
    </Modal>
  );
}
