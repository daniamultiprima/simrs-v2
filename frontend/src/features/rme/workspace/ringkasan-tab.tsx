"use client";

/**
 * Tab RINGKASAN — sekilas kondisi pasien: TTV terakhir + NEWS2, diagnosis aktif,
 * dan kronologi seluruh catatan kunjungan.
 */
import { Activity, ClipboardList, FlaskConical, NotebookPen, Pill, ScanLine, Siren, Stethoscope, Syringe, type LucideIcon } from "lucide-react";
import { angka, tanggalJam } from "@/lib/format";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, Skeleton } from "@/components/ui/feedback";
import { useDiagnosa, useTimeline, useTtv } from "../api";
import { News2Badge } from "../components";
import type { KunjunganDetail } from "../types";

const ICON: Record<string, LucideIcon> = {
  TTV: Activity, CPPT: NotebookPen, ASESMEN: ClipboardList, DIAGNOSA: Stethoscope, TINDAKAN: Syringe, TRIASE: Siren, LAB: FlaskConical, RADIOLOGI: ScanLine, RESEP: Pill,
};

function Vital({ label, value, unit }: { label: string; value: React.ReactNode; unit?: string }) {
  return (
    <div className="rounded-xl bg-surface-2 px-3 py-2.5">
      <p className="text-[11px] font-medium uppercase tracking-wide text-subtle">{label}</p>
      <p className="tabular text-lg font-extrabold text-fg">
        {value ?? "–"}
        {value !== null && value !== undefined && unit ? <span className="ml-0.5 text-xs font-medium text-muted">{unit}</span> : null}
      </p>
    </div>
  );
}

export function RingkasanTab({ kunjungan, onNavigate }: { kunjungan: KunjunganDetail; onNavigate: (tab: string) => void }) {
  const ttv = useTtv(kunjungan.id);
  const dx = useDiagnosa(kunjungan.id);
  const timeline = useTimeline(kunjungan.id);
  const last = ttv.data?.[0];

  return (
    <div className="grid gap-5 xl:grid-cols-[1fr_1.2fr]">
      <div className="space-y-5">
        <Card>
          <CardHeader
            title="Tanda vital terakhir"
            description={last ? `${tanggalJam(last.waktu)} · ${last.petugas_nama ?? "-"}` : "Belum ada pengukuran"}
            icon={<Activity />}
            actions={last && <News2Badge skor={last.news2.skor} risiko={last.news2.risiko} />}
          />
          {ttv.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : last ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Vital label="Tekanan darah" value={last.sistolik ? `${last.sistolik}/${last.diastolik ?? "-"}` : null} unit="mmHg" />
              <Vital label="Nadi" value={last.nadi} unit="x/menit" />
              <Vital label="Respirasi" value={last.respirasi} unit="x/menit" />
              <Vital label="Suhu" value={last.suhu == null ? null : angka(last.suhu, 1)} unit="°C" />
              <Vital label="SpO₂" value={last.spo2} unit="%" />
              <Vital label="GCS" value={last.gcs_total} />
              <Vital label="Nyeri" value={last.skala_nyeri} unit="/10" />
              <Vital label="BB / TB" value={last.berat_badan ? `${angka(last.berat_badan, 1)}/${last.tinggi_badan == null ? "-" : angka(last.tinggi_badan, 1)}` : null} />
            </div>
          ) : (
            <Button variant="secondary" size="sm" onClick={() => onNavigate("ttv")}>
              Input tanda vital
            </Button>
          )}
        </Card>

        <Card>
          <CardHeader title="Diagnosis" icon={<Stethoscope />} actions={<Button variant="ghost" size="sm" onClick={() => onNavigate("diagnosa")}>Kelola</Button>} />
          {dx.data?.length ? (
            <ul className="space-y-2">
              {dx.data.map((d) => (
                <li key={d.id} className="flex items-start gap-3">
                  <span className="tabular w-16 shrink-0 font-bold text-primary-700 dark:text-primary-300">{d.icd10_kode}</span>
                  <span className="min-w-0 flex-1 text-sm">{d.icd10_nama}</span>
                  <Badge tone={d.tipe === "PRIMER" ? "primary" : "neutral"}>{d.tipe.toLowerCase()}</Badge>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Belum ada diagnosis.</p>
          )}
        </Card>
      </div>

      <Card>
        <CardHeader title="Kronologi" description="Seluruh catatan kunjungan, terbaru di atas." />
        {timeline.isLoading ? (
          <Skeleton className="h-60 w-full" />
        ) : !timeline.data?.length ? (
          <EmptyState title="Belum ada catatan" />
        ) : (
          <ol className="relative space-y-4 border-l border-border pl-6">
            {timeline.data.map((e) => {
              const Icon = ICON[e.tipe] ?? ClipboardList;
              return (
                <li key={`${e.tipe}-${e.id}`} className="relative">
                  <span className="absolute -left-[37px] grid size-7 place-items-center rounded-full border border-border bg-surface text-primary-600">
                    <Icon className="size-3.5" />
                  </span>
                  <p className="text-sm font-semibold text-fg">
                    {e.judul} {e.verified === false && <Badge tone="warning">belum diverifikasi</Badge>}
                  </p>
                  {e.detail && <p className="line-clamp-2 text-[13px] text-muted">{e.detail}</p>}
                  <p className="text-[11px] text-subtle">{tanggalJam(e.waktu)}</p>
                </li>
              );
            })}
          </ol>
        )}
      </Card>
    </div>
  );
}
