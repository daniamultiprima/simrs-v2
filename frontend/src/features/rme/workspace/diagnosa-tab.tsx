"use client";

/**
 * Tab DIAGNOSIS (ICD-10) & PROSEDUR (ICD-9-CM).
 * Diagnosis pertama otomatis primer; menjadikan diagnosis lain primer otomatis
 * menurunkan primer lama. Kasus baru/lama ditentukan otomatis dari riwayat pasien.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Plus, Star, Stethoscope, Trash2, Wrench } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Badge } from "@/components/ui/badge";
import { EmptyState, Skeleton } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { useDiagnosa, useDiagnosaMutations, useProsedur } from "../api";
import type { Diagnosa } from "../types";

const TIPE_OPTIONS = [
  { value: "", label: "Otomatis" },
  { value: "PRIMER", label: "Primer (utama)" },
  { value: "SEKUNDER", label: "Sekunder" },
  { value: "KOMPLIKASI", label: "Komplikasi" },
  { value: "PENYEBAB_LUAR", label: "Penyebab luar (V–Y)" },
];

export function DiagnosaTab({ kunjunganId, writable }: { kunjunganId: number; writable: boolean }) {
  const dx = useDiagnosa(kunjunganId);
  const px = useProsedur(kunjunganId);
  const m = useDiagnosaMutations(kunjunganId);
  const confirm = useConfirm();
  const [icd10, setIcd10] = useState<string | null>(null);
  const [tipe, setTipe] = useState("");
  const [icd9, setIcd9] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast.success(ok);
    } catch (e) {
      toastGagal(e);
    }
  };

  /** Peringatan aturan koding ICD (jenis kelamin, umur, asterisk, gejala sbg utama, dst.) — tidak memblokir. */
  const tampilkanPeringatan = (r: Diagnosa | undefined) => {
    for (const w of r?.peringatan_koding ?? []) toast.warning(w.pesan, { duration: 8000 });
  };

  const addDx = () =>
    icd10 &&
    run(async () => {
      tampilkanPeringatan(await m.create.mutateAsync({ icd10_kode: icd10, tipe: tipe || undefined }));
      setIcd10(null);
      setTipe("");
    }, "Diagnosis ditambahkan");

  const addPx = () =>
    icd9 &&
    run(async () => {
      await m.createProsedur.mutateAsync({ icd9_kode: icd9 });
      setIcd9(null);
    }, "Prosedur ditambahkan");

  const askReason = async (title: string) => {
    const r = await confirm({ title, tone: "danger", reason: true, reasonLabel: "Alasan koreksi", confirmText: "Hapus" });
    return r && r !== true ? r.reason : null;
  };

  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Card>
        <CardHeader title="Diagnosis ICD-10" description="Dasar resume medis, klaim, dan laporan morbiditas." icon={<Stethoscope />} />
        {writable && (
          <div className="mb-4 flex flex-col gap-2 sm:flex-row">
            <div className="min-w-0 flex-1">
              <Combobox<string> endpoint="/lookup/icd10" minChars={2} value={icd10} onChange={(v) => setIcd10(v)} placeholder="Cari kode / nama penyakit (mis. I10, O34.2 / o342, demam)" />
            </div>
            <Select value={tipe} onChange={(e) => setTipe(e.target.value)} options={TIPE_OPTIONS} className="sm:w-40" aria-label="Tipe diagnosis" />
            <Button icon={<Plus />} onClick={addDx} disabled={!icd10} loading={m.create.isPending}>
              Tambah
            </Button>
          </div>
        )}
        {dx.isLoading ? (
          <Skeleton className="h-24 w-full rounded-xl" />
        ) : !dx.data?.length ? (
          <EmptyState icon={<Stethoscope />} title="Belum ada diagnosis" description={writable ? "Cari kode/nama penyakit di atas. Diagnosis pertama otomatis menjadi diagnosis utama." : undefined} className="py-8" />
        ) : (
          <ul className="divide-y divide-border">
            {dx.data.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 py-3">
                <span className="tabular w-16 shrink-0 font-extrabold text-primary-700 dark:text-primary-300">{d.icd10_kode}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">{d.icd10_nama}</p>
                  <p className="text-xs text-muted">{d.dokter_nama ?? "-"}</p>
                </div>
                <Badge tone={d.tipe === "PRIMER" ? "primary" : d.tipe === "KOMPLIKASI" ? "warning" : "neutral"}>{d.tipe.replace("_", " ").toLowerCase()}</Badge>
                <Badge tone={d.kasus === "BARU" ? "info" : "neutral"}>kasus {d.kasus.toLowerCase()}</Badge>
                {writable && (
                  <div className="flex gap-1">
                    {d.tipe !== "PRIMER" && !/^[VWXY]/.test(d.icd10_kode) && (
                      <Button variant="ghost" size="icon-sm" title="Jadikan primer" aria-label="Jadikan primer" onClick={() => run(async () => tampilkanPeringatan(await m.update.mutateAsync({ id: d.id, tipe: "PRIMER" })), "Diagnosis primer diubah")}>
                        <Star />
                      </Button>
                    )}
                    <Button
                      variant="danger-ghost"
                      size="icon-sm"
                      aria-label="Hapus"
                      onClick={async () => {
                        const alasan = await askReason(`Hapus ${d.icd10_kode}?`);
                        if (alasan) await run(() => m.remove.mutateAsync({ id: d.id, alasan }), "Diagnosis dihapus");
                      }}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title="Prosedur ICD-9-CM" description="Tindakan/prosedur untuk koding klaim." icon={<Wrench />} />
        {writable && (
          <div className="mb-4 flex flex-col gap-2 sm:flex-row">
            <div className="min-w-0 flex-1">
              <Combobox<string> endpoint="/lookup/icd9" minChars={2} value={icd9} onChange={(v) => setIcd9(v)} placeholder="Cari kode / nama prosedur (mis. 89.52 / 8952)" />
            </div>
            <Button icon={<Plus />} onClick={addPx} disabled={!icd9} loading={m.createProsedur.isPending}>
              Tambah
            </Button>
          </div>
        )}
        {px.isLoading ? (
          <Skeleton className="h-24 w-full rounded-xl" />
        ) : !px.data?.length ? (
          <EmptyState icon={<Wrench />} title="Belum ada prosedur" className="py-8" />
        ) : (
          <ul className="divide-y divide-border">
            {px.data.map((p) => (
              <li key={p.id} className="flex items-center gap-3 py-3">
                <span className="tabular w-16 shrink-0 font-extrabold text-primary-700 dark:text-primary-300">{p.icd9_kode}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">{p.icd9_nama}</p>
                  <p className="text-xs text-muted">
                    {tanggalJam(p.waktu)} · {p.dokter_nama ?? "-"}
                  </p>
                </div>
                {writable && (
                  <Button
                    variant="danger-ghost"
                    size="icon-sm"
                    aria-label="Hapus"
                    onClick={async () => {
                      const alasan = await askReason(`Hapus prosedur ${p.icd9_kode}?`);
                      if (alasan) await run(() => m.removeProsedur.mutateAsync({ id: p.id, alasan }), "Prosedur dihapus");
                    }}
                  >
                    <Trash2 />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
