"use client";

/**
 * RUN CHART indikator mutu (12 bulan) dengan garis target.
 *
 * Pedoman visualisasi:
 *  - satu seri → tidak perlu legend (judul kartu menamai seri)
 *  - warna seri = slot kategorikal 1 TERVALIDASI (biru), bukan warna brand RS
 *    (warna brand berbeda tiap RS & bisa gagal uji kroma/kontras)
 *  - garis target = tinta teks samar, putus-putus, diberi label teks
 *  - titik ≥ 8px; titik tidak tercapai diberi cincin warna status + tooltip teks
 *  - tooltip hover selalu ada; tabel angka tersedia di tabel capaian
 */
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useSeriesColors } from "@/features/dashboard/charts-dasar";
import type { DashboardIndikator } from "./api";
import { formatNilai, formatTarget } from "./api";
import { angka } from "@/lib/format";

const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

export function RunChart({ ind, height = 150 }: { ind: DashboardIndikator; height?: number }) {
  const [warna] = useSeriesColors();
  const data = ind.seri.map((s, i) => ({ bulan: BULAN[i], nilai: s.nilai == null ? null : Number(s.nilai), tercapai: s.tercapai, num: s.numerator, den: s.denominator }));
  const vals = data.map((d) => d.nilai).filter((v): v is number => v != null);
  const max = Math.max(Number(ind.target), ...vals, ind.satuan === "PERSEN" ? 100 : 0);
  const min = Math.min(Number(ind.target), ...vals, 0);

  return (
    <div style={{ height }} role="img" aria-label={`Tren ${ind.nama}, target ${formatTarget(ind)}`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 10, right: 12, bottom: 0, left: -18 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="bulan" tick={{ fill: "var(--text-muted)", fontSize: 11 }} tickLine={false} axisLine={false} interval={1} />
          <YAxis domain={[Math.floor(min), Math.ceil(max)]} tick={{ fill: "var(--text-muted)", fontSize: 11 }} tickLine={false} axisLine={false} width={44} />
          <ReferenceLine y={Number(ind.target)} stroke="var(--text-subtle)" strokeDasharray="4 4" label={{ value: `Target ${formatTarget(ind)}`, position: "insideTopRight", fill: "var(--text-muted)", fontSize: 10 }} />
          <Tooltip
            cursor={{ stroke: "var(--border-strong)" }}
            content={({ active, payload, label }) => {
              const p = payload?.[0]?.payload as (typeof data)[number] | undefined;
              if (!active || !p) return null;
              return (
                <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-pop">
                  <p className="font-semibold text-fg">{label}</p>
                  <p className="tabular text-fg">{formatNilai(p.nilai, ind.satuan)}</p>
                  {p.den != null && <p className="text-muted">{angka(p.num, 2)} / {angka(p.den, 2)}</p>}
                  {p.tercapai != null && <p className={p.tercapai ? "text-success" : "text-danger"}>{p.tercapai ? "✓ Mencapai target" : "✗ Di bawah target"}</p>}
                </div>
              );
            }}
          />
          <Line
            type="linear"
            dataKey="nilai"
            stroke={warna}
            strokeWidth={2}
            connectNulls={false}
            isAnimationActive={false}
            dot={(props: { cx?: number; cy?: number; index?: number }) => {
              const d = data[props.index ?? 0];
              if (props.cx == null || props.cy == null || d?.nilai == null) return <g key={props.index} />;
              return <circle key={props.index} cx={props.cx} cy={props.cy} r={4.5} fill={warna} stroke={d.tercapai === false ? "var(--danger)" : "var(--surface)"} strokeWidth={2} />;
            }}
            activeDot={{ r: 6, stroke: "var(--surface)", strokeWidth: 2 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
