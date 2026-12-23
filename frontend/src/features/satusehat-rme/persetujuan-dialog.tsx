"use client";

/**
 * Catat PERSETUJUAN PASIEN untuk membaca riwayat SATUSEHAT (N3-17). Persetujuan baru menggantikan yang lama.
 * Dasar: UU 27/2022 PDP Ps. 20; Permenkes 24/2022 Ps. 26 (akses RME lintas fasyankes atas persetujuan pasien).
 */
import { useState } from "react";
import { toast } from "sonner";
import { toastGagal } from "@/lib/umpan-balik";
import { toInputDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Alert } from "@/components/ui/feedback";
import { CARA_PERSETUJUAN, RESOURCE, useSsRmeAction, type Persetujuan, type ResourceRiwayat } from "./api";

const LABEL: Record<ResourceRiwayat, string> = {
  Encounter: "Kunjungan",
  Condition: "Diagnosis / kondisi",
  AllergyIntolerance: "Alergi",
  MedicationRequest: "Peresepan obat",
  MedicationStatement: "Riwayat penggunaan obat",
  Immunization: "Imunisasi",
  Composition: "Resume medis",
};

export function PersetujuanDialog({ pasienId, pasienNama, open, onClose }: { pasienId: number; pasienNama?: string; open: boolean; onClose: () => void }) {
  const action = useSsRmeAction();
  const [f, setF] = useState<{ cara: Persetujuan["cara"]; keterangan: string; berlaku_sampai: string; ruang: ResourceRiwayat[] }>({ cara: "TERTULIS", keterangan: "", berlaku_sampai: "", ruang: [...RESOURCE] });
  const [err, setErr] = useState<Record<string, string>>({});
  const hariIni = toInputDate();
  const simpan = async () => {
    const g: Record<string, string> = {};
    if (f.keterangan.trim().length < 5) g.keterangan = "Minimal 5 karakter (nomor formulir / nama saksi)";
    if (!f.ruang.length) g.ruang_lingkup = "Pilih minimal satu jenis data";
    if (f.berlaku_sampai && f.berlaku_sampai < hariIni) g.berlaku_sampai = "Tidak boleh di masa lalu";
    setErr(g);
    if (Object.keys(g).length) return;
    try {
      await action.mutateAsync({ path: `/pasien/${pasienId}/persetujuan`, body: { cara: f.cara, keterangan: f.keterangan.trim(), berlaku_sampai: f.berlaku_sampai || null, ruang_lingkup: f.ruang } });
      toast.success("Persetujuan pasien dicatat");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Persetujuan membaca riwayat SATUSEHAT"
      description={pasienNama}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button loading={action.isPending} onClick={simpan}>Simpan persetujuan</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Alert tone="info">
          Jelaskan kepada pasien: RS akan membaca ringkasan riwayat kesehatannya dari SATUSEHAT (data fasyankes lain) untuk pelayanan. Data tidak disimpan di SIMRS dan
          setiap pembacaan tercatat. Persetujuan dapat dicabut kapan saja.
        </Alert>
        <FormGrid cols={2}>
          <Field label="Cara persetujuan" required error={err.cara}>
            <Select value={f.cara} onChange={(e) => setF({ ...f, cara: e.target.value as Persetujuan["cara"] })} options={Object.entries(CARA_PERSETUJUAN).map(([value, label]) => ({ value, label }))} />
          </Field>
          <Field label="Berlaku sampai" error={err.berlaku_sampai} hint="Kosong = masa berlaku bawaan RS (maks 2 tahun)">
            <Input type="date" min={hariIni} value={f.berlaku_sampai} onChange={(e) => setF({ ...f, berlaku_sampai: e.target.value })} />
          </Field>
          <Field label="Keterangan" required error={err.keterangan} className="sm:col-span-2">
            <Input value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} maxLength={255} placeholder="mis. Form PRS-SS/021 tgl 18-11-2026; saksi Ns. Dewi" />
          </Field>
          <Field label="Jenis data yang boleh dibaca" required error={err.ruang_lingkup} className="sm:col-span-2">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {RESOURCE.map((r) => (
                <Checkbox key={r} label={LABEL[r]} checked={f.ruang.includes(r)} onChange={(e) => setF({ ...f, ruang: e.target.checked ? [...f.ruang, r] : f.ruang.filter((x) => x !== r) })} />
              ))}
            </div>
          </Field>
        </FormGrid>
      </div>
    </Modal>
  );
}
