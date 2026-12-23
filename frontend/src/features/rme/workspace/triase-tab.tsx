"use client";

/**
 * Tab TRIASE IGD — pilih level 1–5 dengan tombol besar berwarna, isi keluhan
 * & penilaian primer A-B-C-D-E. Triase ulang diperbolehkan (tercatat semua).
 */
import { useState } from "react";
import { toast } from "sonner";
import { Siren } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { TriaseBadge, TRIASE_LEVEL } from "@/components/ui/badge";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { RefSelect, useReferensi } from "@/components/shared/ref-select";
import { useTriase, useTriaseMutation } from "../api";
import { CARA_DATANG_LAINNYA, MOBILISASI, labelCaraDatang, labelMobilisasi } from "../cara-datang";
import type { KunjunganDetail } from "../types";

const LEVEL_HINT: Record<number, string> = {
  1: "Mengancam nyawa — segera (0 menit)",
  2: "Gawat darurat — ≤ 10 menit",
  3: "Darurat tidak gawat — ≤ 30 menit",
  4: "Semi-urgen — ≤ 60 menit",
  5: "Tidak urgen — ≤ 120 menit",
};
/** Sarana transportasi kedatangan → Observation LOINC 74286-6 (Playbook IGD SATUSEHAT). */
const TRANSPORTASI = [
  { value: "AMBULANS", label: "Ambulans" },
  { value: "MOBIL", label: "Mobil" },
  { value: "MOTOR", label: "Sepeda motor" },
  { value: "LAINNYA", label: "Lainnya (jalan kaki, angkutan umum, dll.)" },
];
const ABCDE = [
  { key: "airway", label: "A — Airway", placeholder: "Paten / sumbatan parsial / total" },
  { key: "breathing", label: "B — Breathing", placeholder: "Normal / takipnea / retraksi" },
  { key: "circulation", label: "C — Circulation", placeholder: "Akral hangat / CRT > 2 dtk / perdarahan" },
  { key: "disability", label: "D — Disability", placeholder: "Alert / GCS / pupil" },
  { key: "exposure", label: "E — Exposure", placeholder: "Jejas / luka bakar / suhu" },
];

export function TriaseTab({ kunjungan, writable }: { kunjungan: KunjunganDetail; writable: boolean }) {
  const { data, isLoading } = useTriase(kunjungan.id);
  const save = useTriaseMutation(kunjungan.id);
  const caraDatangRef = useReferensi("CARA_DATANG_IGD");
  const labelData = (k: string, v: unknown) =>
    k === "transportasi" ? TRANSPORTASI.find((t) => t.value === v)?.label ?? String(v) : k === "mobilisasi" ? labelMobilisasi(v) : k === "doa" ? (v ? "Ya" : "Tidak") : String(v);
  const [level, setLevel] = useState<number | null>(null);
  const [keluhan, setKeluhan] = useState(kunjungan.keluhan_utama ?? "");
  const [caraDatang, setCaraDatang] = useState("");
  const [caraDatangLain, setCaraDatangLain] = useState("");
  const [mobilisasi, setMobilisasi] = useState("");
  const [abcde, setAbcde] = useState<Record<string, string>>({});
  const [mekanisme, setMekanisme] = useState("");
  const [transportasi, setTransportasi] = useState("");
  const [doa, setDoa] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const submit = async () => {
    if (save.isPending) return;
    const e: Record<string, string> = {};
    if (!level) e.level = "Pilih level triase";
    if (!keluhan.trim()) e.keluhan = "Keluhan wajib diisi";
    if (caraDatang === CARA_DATANG_LAINNYA && !caraDatangLain.trim()) e.cara_datang_lainnya = "Sebutkan cara datang";
    setErrors(e);
    if (Object.keys(e).length) return;
    const dataTriase: Record<string, unknown> = Object.fromEntries(Object.entries(abcde).filter(([, v]) => v.trim()));
    if (mekanisme.trim()) dataTriase.mekanisme_cedera = mekanisme.trim();
    if (transportasi) dataTriase.transportasi = transportasi;
    if (caraDatang === CARA_DATANG_LAINNYA) dataTriase.cara_datang_lainnya = caraDatangLain.trim();
    if (mobilisasi) dataTriase.mobilisasi = mobilisasi;
    if (doa) dataTriase.doa = true;
    try {
      await save.mutateAsync({ level: level!, keluhan: keluhan.trim(), cara_datang: caraDatang || null, data: dataTriase });
      toast.success(`Triase P${level} tersimpan`);
      setLevel(null);
      setAbcde({});
      setMekanisme("");
      setTransportasi("");
      setMobilisasi("");
      setDoa(false);
    } catch (err) {
      toastGagal(err, { setFields: setErrors });
    }
  };

  return (
    <div className="grid gap-5 xl:grid-cols-[1.3fr_1fr]">
      {writable ? (
        <Card>
          <CardHeader title={data?.length ? "Triase ulang" : "Triase pasien"} description="Skala 5 tingkat (ATS/ESI)." icon={<Siren />} />
          <div className="space-y-5">
            <div>
              <p className="mb-2 text-[13px] font-semibold">
                Level kegawatan <span className="text-danger">*</span>
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-5" role="radiogroup" aria-label="Level triase">
                {[1, 2, 3, 4, 5].map((l) => (
                  <button
                    key={l}
                    type="button"
                    role="radio"
                    aria-checked={level === l}
                    onClick={() => setLevel(l)}
                    className={cn(
                      "rounded-xl px-3 py-3 text-left transition-all",
                      TRIASE_LEVEL[l].cls,
                      level === l ? "scale-[1.03] ring-4 ring-offset-2 ring-primary-600/40 ring-offset-surface" : level ? "opacity-50 hover:opacity-80" : "hover:brightness-95",
                    )}
                  >
                    <p className="text-xl font-extrabold">P{l}</p>
                    <p className="text-xs font-semibold">{TRIASE_LEVEL[l].label}</p>
                    <p className="mt-1 text-[11px] opacity-90">{LEVEL_HINT[l]}</p>
                  </button>
                ))}
              </div>
              {errors.level && <p className="mt-1 text-xs font-medium text-danger">{errors.level}</p>}
              {level !== null && level <= 2 && (
                <Alert tone="danger" className="mt-3">
                  P{level}: tangani segera di ruang resusitasi/tindakan, hubungi dokter jaga, dan catat TTV & GCS.
                </Alert>
              )}
            </div>

            <FormGrid cols={2}>
              <Field label="Keluhan utama" required error={errors.keluhan} className="sm:col-span-2">
                <Textarea rows={2} maxLength={500} value={keluhan} onChange={(e) => setKeluhan(e.target.value)} invalid={!!errors.keluhan} />
              </Field>
              <Field label="Cara datang" error={errors.cara_datang}>
                <RefSelect kategori="CARA_DATANG_IGD" value={caraDatang} onChange={(e) => setCaraDatang(e.target.value)} invalid={!!errors.cara_datang} />
              </Field>
              {caraDatang === CARA_DATANG_LAINNYA && (
                <Field label="Cara datang lainnya" required error={errors.cara_datang_lainnya}>
                  <Input value={caraDatangLain} maxLength={200} onChange={(e) => setCaraDatangLain(e.target.value)} placeholder="mis. dibawa warga / petugas sekolah" invalid={!!errors.cara_datang_lainnya} />
                </Field>
              )}
              <Field label="Mobilisasi saat tiba">
                <Select value={mobilisasi} onChange={(e) => setMobilisasi(e.target.value)} options={MOBILISASI} placeholder="— Pilih —" />
              </Field>
              <Field label="Sarana transportasi kedatangan" hint="Dikirim ke SATUSEHAT (LOINC 74286-6)">
                <Select value={transportasi} onChange={(e) => setTransportasi(e.target.value)} options={TRANSPORTASI} placeholder="— Pilih —" />
              </Field>
              <Field label="Kondisi saat tiba" hint="DOA dikirim sebagai kategori triase SNOMED 63238001">
                <Checkbox checked={doa} onChange={(e) => setDoa(e.target.checked)} label="Meninggal saat tiba (DOA)" />
              </Field>
              <Field label="Mekanisme cedera (trauma)">
                <Input value={mekanisme} maxLength={1000} onChange={(e) => setMekanisme(e.target.value)} placeholder="mis. KLL motor vs motor" />
              </Field>
              {ABCDE.map((f) => (
                <Field key={f.key} label={f.label}>
                  <Input value={abcde[f.key] ?? ""} maxLength={1000} onChange={(e) => setAbcde((a) => ({ ...a, [f.key]: e.target.value }))} placeholder={f.placeholder} />
                </Field>
              ))}
            </FormGrid>
            <div className="flex justify-end">
              <Button onClick={submit} loading={save.isPending}>
                Simpan Triase
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      <Card>
        <CardHeader title="Riwayat triase" />
        {isLoading ? (
          <Skeleton className="h-28 w-full rounded-xl" />
        ) : !data?.length ? (
          <EmptyState icon={<Siren />} title="Belum ditriase" description={writable ? "Pilih level kegawatan P1–P5 lalu simpan triase." : undefined} />
        ) : (
          <ul className="space-y-3">
            {data.map((t) => (
              <li key={t.id} className="rounded-xl border border-border p-3">
                <div className="flex items-center justify-between gap-2">
                  <TriaseBadge level={t.level} />
                  <span className="text-xs text-subtle">{tanggalJam(t.waktu)}</span>
                </div>
                <p className="mt-2 text-sm font-semibold">{t.keluhan}</p>
                {t.data && Object.keys(t.data).length > 0 && (
                  <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
                    {Object.entries(t.data)
                      .filter(([k]) => k !== "cara_datang_lainnya")
                      .map(([k, v]) => (
                      <div key={k} className="flex gap-1">
                        <dt className="capitalize text-subtle">{k.replace(/_/g, " ")}:</dt>
                        <dd className="text-fg">{labelData(k, v)}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                <p className="mt-2 text-[11px] text-subtle">
                  {t.cara_datang ? `Datang: ${labelCaraDatang(t, caraDatangRef.data)} · ` : ""}Petugas: {t.petugas_nama ?? "-"}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
