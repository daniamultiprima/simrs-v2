"use client";

/**
 * KEPATUHAN KRIS & SARANA TEMPAT TIDUR (backlog P1-07). Tab:
 *   Skor Sarana TT   : % TT KRIS / JKN / isolasi vs target, per ruang, per kriteria, kamar bermasalah
 *   Kamar & Penilaian: atribut KRIS per kamar, alokasi TT JKN, penilaian 12 kriteria + bukti + cetak
 *   Kriteria & Target: 12 kriteria Perpres 59/2024 Ps. 46A, pengecualian, target skor RS
 */
import { useState } from "react";
import { toast } from "sonner";
import { BedDouble, ClipboardList, Gauge, Save, Target } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, FormGrid } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { ErrorState, Skeleton } from "@/components/ui/feedback";
import { useKriteria, useKrisAction, usePengaturanKris, type PengaturanKris } from "./api";
import { LaporanTab } from "./laporan-tab";
import { KamarDrawer, KamarTab } from "./kamar-tab";

function PengaturanForm({ awal, kelola }: { awal: PengaturanKris; kelola: boolean }) {
  const action = useKrisAction();
  const [f, setF] = useState<Record<keyof PengaturanKris, string | number>>({ ...awal });
  const [err, setErr] = useState<Record<string, string>>({});
  const angkaField = (k: keyof PengaturanKris) => (typeof f[k] === "number" ? (f[k] as number) : "");

  const simpan = async () => {
    const e: Record<string, string> = {};
    for (const k of ["target_kris_persen", "target_jkn_persen", "target_isolasi_persen"] as const) {
      const v = f[k];
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 100) e[k] = "Isi 0–100";
    }
    if (typeof f.maks_bed_kris !== "number" || !Number.isInteger(f.maks_bed_kris) || f.maks_bed_kris < 1 || f.maks_bed_kris > 4) e.maks_bed_kris = "Bilangan bulat 1–4";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await action.mutateAsync({ method: "put", path: "/kris/pengaturan", body: f });
      toast.success("Target skor sarana TT disimpan");
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  const inputPersen = (k: "target_kris_persen" | "target_jkn_persen" | "target_isolasi_persen") => (
    <AngkaInput value={angkaField(k)} onChange={(v) => setF({ ...f, [k]: v })} disabled={!kelola} invalid={!!err[k]} trailing="%" />
  );

  return (
    <Card>
      <CardHeader title="Target skor sarana TT" description="PP 47/2021 Ps. 18: TT KRIS ≥ 60% (RS pemerintah) / ≥ 40% (RS swasta). Kredensialing FKRTL: isolasi ≥ 10%, alokasi TT JKN sesuai surat BPJS." icon={<Target />} />
      <FormGrid cols={2}>
        <Field label="Kepemilikan RS" error={err.kepemilikan}>
          <Select
            value={String(f.kepemilikan)}
            disabled={!kelola}
            onChange={(e) => {
              const kep = e.target.value as PengaturanKris["kepemilikan"];
              // Target KRIS bawaan mengikuti kepemilikan (masih bisa diubah manual).
              setF({ ...f, kepemilikan: kep, target_kris_persen: kep === "PEMERINTAH" ? 60 : 40 });
            }}
            options={[
              { value: "SWASTA", label: "Swasta" },
              { value: "PEMERINTAH", label: "Pemerintah" },
            ]}
          />
        </Field>
        <Field label="Maksimal TT per kamar KRIS" error={err.maks_bed_kris} hint="Perpres 59/2024: maksimal 4">
          <AngkaInput bulat value={angkaField("maks_bed_kris")} onChange={(v) => setF({ ...f, maks_bed_kris: v })} disabled={!kelola} invalid={!!err.maks_bed_kris} trailing="TT" />
        </Field>
        <Field label="Target TT KRIS" error={err.target_kris_persen}>
          {inputPersen("target_kris_persen")}
        </Field>
        <Field label="Target TT JKN" error={err.target_jkn_persen}>
          {inputPersen("target_jkn_persen")}
        </Field>
        <Field label="Target TT isolasi" error={err.target_isolasi_persen}>
          {inputPersen("target_isolasi_persen")}
        </Field>
      </FormGrid>
      {kelola && (
        <div className="mt-5 flex justify-end">
          <Button icon={<Save />} loading={action.isPending} onClick={simpan}>
            Simpan target
          </Button>
        </div>
      )}
    </Card>
  );
}

function KriteriaTab() {
  const { can } = useAuth();
  const kriteria = useKriteria();
  const peng = usePengaturanKris();
  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1.4fr_1fr]">
      <Card padded={false}>
        <div className="p-5 pb-0">
          <CardHeader title="12 kriteria KRIS" description="Perpres 59/2024 Ps. 46A ayat (1). Rincian teknis mengikuti Permenkes turunan." icon={<ClipboardList />} />
        </div>
        {kriteria.error ? (
          <ErrorState message={errorMessage(kriteria.error)} onRetry={() => kriteria.refetch()} error={kriteria.error} />
        ) : kriteria.isLoading || !kriteria.data ? (
          <Skeleton className="m-5 h-64" />
        ) : (
          <ol className="divide-y divide-border">
            {kriteria.data.kriteria.map((k) => (
              <li key={k.kode} className="px-5 py-3">
                <p className="font-semibold">
                  <span className="mr-1.5 text-primary-700 dark:text-primary-300">{k.kode}</span>
                  {k.label}
                  {k.cekData && (
                    <Badge tone="info" className="ml-2 align-middle">
                      Dicek dari data sistem
                    </Badge>
                  )}
                </p>
                <p className="mt-0.5 text-sm text-muted">{k.detail}</p>
                <p className="mt-0.5 text-xs text-subtle">Bukti: {k.bukti}</p>
              </li>
            ))}
          </ol>
        )}
      </Card>
      <div className="space-y-5">
        {peng.error ? (
          <ErrorState message={errorMessage(peng.error)} onRetry={() => peng.refetch()} error={peng.error} />
        ) : peng.isLoading || !peng.data ? (
          <Skeleton className="h-72" />
        ) : (
          <PengaturanForm key={JSON.stringify(peng.data)} awal={peng.data} kelola={can("kris.kelola")} />
        )}
        {kriteria.data && (
          <Card>
            <CardHeader title="Ruang yang dikecualikan" description="Jenis unit berikut tidak dinilai KRIS." icon={<BedDouble />} />
            <ul className="space-y-2 text-sm">
              {kriteria.data.dikecualikan.map((d) => (
                <li key={d.jenis} className="flex gap-2">
                  <Badge tone="info">{d.label}</Badge>
                  <span className="text-muted">{d.alasan}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}

export function KrisPage() {
  const [s, setS] = useUrlState({ tab: "laporan", unit: "", status: "", kamar: "" });
  const kamarId = s.kamar ? Number(s.kamar) : null;
  return (
    <div className="space-y-6">
      <PageHeader title="Kepatuhan KRIS & Sarana TT" description="Kelas Rawat Inap Standar: 12 kriteria per kamar, kapasitas & pembagian ruang, alokasi TT JKN, dan skor sarana tempat tidur." />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "laporan", label: "Skor Sarana TT", icon: <Gauge /> },
          { value: "kamar", label: "Kamar & Penilaian", icon: <BedDouble /> },
          { value: "kriteria", label: "Kriteria & Target", icon: <Target /> },
        ]}
      >
        <TabPanel value="laporan">
          <LaporanTab unit={s.unit} onUnit={(unit) => setS({ unit })} onStatus={(status) => setS({ tab: "kamar", status })} onBukaKamar={(id) => setS({ kamar: String(id) })} />
        </TabPanel>
        <TabPanel value="kamar">
          <KamarTab status={s.status} onStatus={(status) => setS({ status })} unit={s.unit} onUnit={(unit) => setS({ unit })} onBuka={(id) => setS({ kamar: String(id) })} />
        </TabPanel>
        <TabPanel value="kriteria">
          <KriteriaTab />
        </TabPanel>
      </Tabs>
      <KamarDrawer id={kamarId} onClose={() => setS({ kamar: "" })} />
    </div>
  );
}
