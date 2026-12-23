"use client";

/**
 * ATRIBUT KRIS KAMAR — peruntukan KRIS, kapasitas maksimal TT, pembagian ruang (jenis kelamin,
 * usia, isolasi/penyakit infeksi), dan pengecualian (dengan dasar). Kamar di unit intensif,
 * perinatologi, jiwa, dan VK selalu dikecualikan menurut jenis unitnya.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Settings2 } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Input, Select, Switch } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Alert } from "@/components/ui/feedback";
import { LABEL_ISOLASI, LABEL_JK, LABEL_USIA, useKriteria, useKrisAction, type AtributInput, type JenisIsolasi, type KamarKris } from "./api";

export function AtributDialog({ kamar, onClose }: { kamar: KamarKris; onClose: () => void }) {
  const action = useKrisAction();
  const kriteria = useKriteria();
  const maks = kriteria.data?.maks_tt ?? 4;
  const dikecualikanJenis = kriteria.data?.dikecualikan.find((d) => d.jenis === kamar.unit_jenis) ?? null;
  const [f, setF] = useState<AtributInput>({
    kris_peruntukan: Boolean(kamar.kris_peruntukan),
    kapasitas_maks: kamar.kapasitas_maks,
    peruntukan_jk: kamar.peruntukan_jk,
    peruntukan_usia: kamar.peruntukan_usia,
    is_isolasi: Boolean(kamar.is_isolasi),
    jenis_isolasi: kamar.jenis_isolasi,
    tekanan_negatif: Boolean(kamar.tekanan_negatif),
    dikecualikan: kamar.kris_status === "DIKECUALIKAN",
    kris_alasan_kecuali: kamar.kris_alasan_kecuali,
  });
  const [err, setErr] = useState<Record<string, string>>({});

  const simpan = async () => {
    const e: Record<string, string> = {};
    if (f.kapasitas_maks != null && (!Number.isInteger(f.kapasitas_maks) || f.kapasitas_maks < 1 || f.kapasitas_maks > 20)) e.kapasitas_maks = "Bilangan bulat 1–20";
    else if (f.kris_peruntukan && f.kapasitas_maks != null && f.kapasitas_maks > maks) e.kapasitas_maks = `Kamar KRIS maksimal ${maks} TT`;
    if (f.is_isolasi && !f.jenis_isolasi) e.jenis_isolasi = "Jenis isolasi wajib diisi untuk kamar isolasi";
    if (f.dikecualikan && !f.kris_alasan_kecuali?.trim()) e.kris_alasan_kecuali = "Dasar pengecualian wajib diisi";
    setErr(e);
    if (Object.keys(e).length) return;
    const body: AtributInput = {
      ...f,
      jenis_isolasi: f.is_isolasi ? f.jenis_isolasi : null,
      tekanan_negatif: f.is_isolasi ? f.tekanan_negatif : false,
      kris_alasan_kecuali: f.dikecualikan ? (f.kris_alasan_kecuali?.trim() ?? null) : null,
    };
    try {
      await action.mutateAsync({ method: "patch", path: `/kris/kamar/${kamar.id}`, body });
      toast.success(`Atribut ${kamar.nama} disimpan`);
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={
        <span className="flex items-center gap-2">
          <Settings2 className="size-5 text-primary-600" /> Atribut KRIS Kamar
        </span>
      }
      description={`${kamar.nama} (${kamar.kode}) · ${kamar.unit_nama} · ${kamar.jumlah_tt} TT aktif`}
      onSubmit={simpan}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" loading={action.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-6">
        {dikecualikanJenis && <Alert tone="info">{dikecualikanJenis.label}: {dikecualikanJenis.alasan}. Kamar ini selalu dikecualikan dari penilaian KRIS.</Alert>}
        <FormSection title="Peruntukan & kapasitas">
          <FormGrid cols={2}>
            <div className="flex items-end pb-2">
              <Switch checked={f.kris_peruntukan} onChange={(v) => setF({ ...f, kris_peruntukan: v })} label="Disiapkan sebagai ruang KRIS (peserta JKN)" />
            </div>
            <Field label="Kapasitas maksimal TT" error={err.kapasitas_maks} hint={f.kris_peruntukan ? `KRIS: maksimal ${maks} TT per ruangan` : "Kosongkan bila tidak dibatasi"}>
              <AngkaInput bulat value={f.kapasitas_maks ?? ""} onChange={(v) => setF({ ...f, kapasitas_maks: v === "" ? null : v })} invalid={!!err.kapasitas_maks} trailing="TT" />
            </Field>
          </FormGrid>
        </FormSection>

        <FormSection title="Pembagian ruang (K07)" description="Menurut jenis kelamin, usia, dan penyakit infeksi/non-infeksi — dipakai juga saat alokasi bed.">
          <FormGrid cols={2}>
            <Field label="Jenis kelamin" error={err.peruntukan_jk}>
              <Select value={f.peruntukan_jk} onChange={(e) => setF({ ...f, peruntukan_jk: e.target.value as AtributInput["peruntukan_jk"] })} options={Object.entries(LABEL_JK).map(([value, label]) => ({ value, label }))} />
            </Field>
            <Field label="Usia" error={err.peruntukan_usia}>
              <Select value={f.peruntukan_usia} onChange={(e) => setF({ ...f, peruntukan_usia: e.target.value as AtributInput["peruntukan_usia"] })} options={Object.entries(LABEL_USIA).map(([value, label]) => ({ value, label }))} />
            </Field>
            <div className="flex items-end pb-2">
              <Switch checked={f.is_isolasi} onChange={(v) => setF({ ...f, is_isolasi: v, jenis_isolasi: v ? f.jenis_isolasi : null, tekanan_negatif: v ? f.tekanan_negatif : false })} label="Kamar isolasi" />
            </div>
            {f.is_isolasi && (
              <Field label="Jenis isolasi" required error={err.jenis_isolasi}>
                <Select value={f.jenis_isolasi ?? ""} onChange={(e) => setF({ ...f, jenis_isolasi: (e.target.value || null) as JenisIsolasi | null })} placeholder="— Pilih —" invalid={!!err.jenis_isolasi} options={Object.entries(LABEL_ISOLASI).map(([value, label]) => ({ value, label }))} />
              </Field>
            )}
            {f.is_isolasi && (
              <div className="flex items-end pb-2 sm:col-span-2">
                <Switch checked={f.tekanan_negatif} onChange={(v) => setF({ ...f, tekanan_negatif: v })} label="Tekanan negatif (isolasi airborne)" />
              </div>
            )}
          </FormGrid>
          {err.tekanan_negatif && <p className="text-xs font-medium text-danger">{err.tekanan_negatif}</p>}
        </FormSection>

        {!dikecualikanJenis && (
          <FormSection title="Pengecualian KRIS" description="Ruang perawatan dengan fasilitas khusus (Perpres 59/2024 Ps. 46A). Status penilaian kembali ke hasil terakhir bila pengecualian dicabut.">
            <Switch checked={f.dikecualikan} onChange={(v) => setF({ ...f, dikecualikan: v })} label="Kamar dikecualikan dari KRIS" />
            {f.dikecualikan && (
              <Field label="Dasar pengecualian" required error={err.kris_alasan_kecuali}>
                <Input value={f.kris_alasan_kecuali ?? ""} maxLength={255} onChange={(e) => setF({ ...f, kris_alasan_kecuali: e.target.value })} invalid={!!err.kris_alasan_kecuali} placeholder="Mis. ruang luka bakar dengan fasilitas khusus" />
              </Field>
            )}
          </FormSection>
        )}
      </div>
    </Modal>
  );
}
