"use client";

/**
 * Dialog PINDAH BED / KAMAR. Biaya kamar lama dihitung otomatis sampai saat pindah.
 */
import { useState } from "react";
import { toast } from "sonner";
import { ArrowRightLeft } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { useRawatInapMutations } from "./api";
import { BedPicker } from "./bed-picker";

type Props = { open: boolean; onOpenChange: (o: boolean) => void; kunjunganId: number; bedSekarang?: string | null };

/** Form dibuat baru setiap dialog dibuka (state awal selalu bersih). */
export function PindahBedDialog(props: Props) {
  return props.open ? <PindahBedForm {...props} /> : null;
}

function PindahBedForm({ open, onOpenChange, kunjunganId, bedSekarang }: Props) {
  const { pindah } = useRawatInapMutations();
  const [bedId, setBedId] = useState<number | null>(null);
  const [alasan, setAlasan] = useState("");

  const submit = async () => {
    if (pindah.isPending || !bedId) return;
    try {
      await pindah.mutateAsync({ kid: kunjunganId, tempat_tidur_id: bedId, alasan });
      toast.success("Pasien dipindahkan");
      onOpenChange(false);
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Modal
      onSubmit={submit}
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title={
        <span className="flex items-center gap-2">
          <ArrowRightLeft className="size-5 text-primary-600" /> Pindah Bed
        </span>
      }
      description={bedSekarang ? `Bed saat ini: ${bedSekarang}` : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={pindah.isPending} disabled={!bedId || alasan.trim().length < 3}>
            Pindahkan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Bed tujuan" required hint="Ketersediaan diperbarui langsung. Bed yang Anda pilih ditahan sementara agar tidak dipilih petugas lain.">
          <BedPicker konteks="PINDAH" value={bedId} onChange={(id) => setBedId(id)} />
        </Field>
        <Field label="Alasan pindah" required hint="Serah terima antar ruang didokumentasikan dengan formulir Transfer Pasien (SBAR) di tab Asesmen.">
          <Textarea rows={2} maxLength={255} value={alasan} onChange={(e) => setAlasan(e.target.value)} placeholder="mis. naik kelas atas permintaan keluarga / perlu ruang isolasi" />
        </Field>
      </div>
    </Modal>
  );
}
