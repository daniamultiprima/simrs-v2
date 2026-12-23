"use client";

/**
 * TREN beberapa hari flowsheet (07.00 → 07.00): TTV/MAP/CVP/NEWS2 per observasi, balans cairan
 * harian & urin mL/kg/jam, serta riwayat skor. Grafik ≤ 3 seri per panel (palet tervalidasi).
 */
import { useMemo, useState } from "react";
import { errorMessage } from "@/lib/api";
import { angka, tanggal, tanggalJam } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Card, CardHeader } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { TrendChart } from "@/features/dashboard/charts-lazy";
import { LABEL_JENIS_SKOR, fmt, useTren, type JenisSkor } from "./api";

const labelWaktu = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)} ${s.slice(11, 16)}`;
const satuDesimal = (n: number) => angka(n, 1);

export function TrenPanel({ kid }: { kid: number }) {
  const [hari, setHari] = useState(3);
  const { data, isLoading, error, refetch } = useTren(kid, hari);
  const titik = useMemo(() => (data?.titik ?? []).map((t) => ({ ...t, label: labelWaktu(t.waktu) })), [data]);
  const ada = (keys: string[]) => titik.some((t) => keys.some((k) => t[k as keyof typeof t] !== null && t[k as keyof typeof t] !== undefined));

  const panel = (judul: string, series: { key: string; label: string }[], desimal = false) =>
    ada(series.map((s) => s.key)) ? (
      <Card key={judul}>
        <p className="mb-1 text-sm font-bold">{judul}</p>
        <TrendChart data={titik} x="label" series={series} height={200} valueFormat={desimal ? satuDesimal : undefined} />
      </Card>
    ) : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">{data ? `${tanggalJam(data.dari)} – ${tanggalJam(data.sampai)}` : "Tren parameter intensif per hari flowsheet (07.00 → 07.00)"}</p>
        <Select
          value={String(hari)}
          onChange={(e) => setHari(Number(e.target.value))}
          className="w-40"
          options={[1, 3, 7, 14].map((h) => ({ value: h, label: `${h} hari terakhir` }))}
        />
      </div>
      {isLoading ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-60" />
          ))}
        </div>
      ) : error ? (
        <ErrorState message={errorMessage(error)} error={error} onRetry={refetch} />
      ) : !data ? null : (
        <>
          {titik.length ? (
            <div className="grid gap-4 lg:grid-cols-2">
              {panel("Tekanan darah & MAP (mmHg)", [
                { key: "sistolik", label: "Sistolik" },
                { key: "diastolik", label: "Diastolik" },
                { key: "map", label: "MAP" },
              ])}
              {panel("Nadi, respirasi & SpO₂", [
                { key: "nadi", label: "Nadi (x/mnt)" },
                { key: "respirasi", label: "RR (x/mnt)" },
                { key: "spo2", label: "SpO₂ (%)" },
              ])}
              {panel("Suhu (°C)", [{ key: "suhu", label: "Suhu" }], true)}
              {panel("NEWS2 & GCS", [
                { key: "news2", label: "NEWS2" },
                { key: "gcs", label: "GCS" },
              ])}
              {panel(
                "CVP & PEEP",
                [
                  { key: "cvp", label: "CVP (mmHg)" },
                  { key: "peep", label: "PEEP (cmH₂O)" },
                ],
                true,
              )}
              {panel("FiO₂ (%)", [{ key: "fio2", label: "FiO₂" }])}
            </div>
          ) : (
            <EmptyState title="Belum ada observasi pada periode ini" description="Tren TTV muncul setelah observasi intensif / TTV dicatat." />
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card padded={false}>
              <CardHeader className="p-4 pb-2" title="Balans cairan harian" description="Masuk termasuk volume infus kontinu dari jejak titrasi. IWL tidak dicampur." />
              <div className="scrollbar-thin overflow-x-auto px-4 pb-4">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-muted">
                      <th className="py-1.5">Hari flowsheet</th>
                      <th className="text-right">Masuk</th>
                      <th className="text-right">Keluar</th>
                      <th className="text-right">Balans</th>
                      <th className="text-right">Urin mL/kg/jam</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.harian.map((h) => (
                      <tr key={h.tanggal} className="border-t border-border">
                        <td className="py-1.5">{tanggal(h.tanggal)}</td>
                        <td className="tabular text-right">{fmt(h.masuk, 1)} mL</td>
                        <td className="tabular text-right">{fmt(h.keluar, 1)} mL</td>
                        <td className={cn("tabular text-right font-semibold", h.balans > 0 ? "text-info" : h.balans < 0 ? "text-warning" : "")}>
                          {h.balans > 0 ? "+" : ""}
                          {fmt(h.balans, 1)} mL
                        </td>
                        <td className={cn("tabular text-right", h.urin_ml_kg_jam !== null && h.urin_ml_kg_jam < 0.5 && "font-semibold text-danger")}>
                          {h.urin_ml_kg_jam === null ? "-" : fmt(h.urin_ml_kg_jam, 2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <Card padded={false}>
              <CardHeader className="p-4 pb-2" title="Skor pada periode" description="SOFA / APACHE II / qSOFA yang tersimpan." />
              <div className="px-4 pb-4">
                {data.skor.length ? (
                  <ul className="divide-y divide-border text-sm">
                    {data.skor.map((s) => (
                      <li key={s.id} className="flex items-center justify-between gap-3 py-1.5">
                        <span className="tabular text-muted">{tanggalJam(s.waktu)}</span>
                        <span className="flex items-center gap-2">
                          <Badge tone="primary">{LABEL_JENIS_SKOR[s.jenis as JenisSkor] ?? s.jenis}</Badge>
                          <span className="tabular font-bold">{s.skor}</span>
                          {s.prediksi_mortalitas !== null && <span className="text-xs text-muted">({fmt(s.prediksi_mortalitas, 1)}%)</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="py-4 text-center text-sm text-subtle">Belum ada skor tersimpan pada periode ini</p>
                )}
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
