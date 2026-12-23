"use client";

/**
 * KOMPONEN GRAFIK (recharts) — mengikuti pedoman visualisasi data:
 *  - Warna seri dari palet kategorikal TERVALIDASI (aman buta warna), urutan tetap
 *    (RJ = slot 1, IGD = slot 2, RI = slot 3), langkah warna terang & gelap terpisah.
 *    Palet 3 slot lolos semua cek (all-pairs) di mode terang & gelap; slot 3 di
 *    mode terang < 3:1 kontras → wajib label langsung + tabel (sudah disediakan).
 *  - Garis 2px, batang ≤ 24px dengan ujung membulat 4px, grid samar, satu sumbu Y.
 *  - Teks memakai warna teks (bukan warna seri); tooltip saat hover selalu ada.
 */
import { Bar, BarChart, CartesianGrid, LabelList, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { angka } from "@/lib/format";
import { Legend, useSeriesColors } from "./charts-dasar";

// Bagian ringan (palet, legenda, meter) ada di charts-dasar.tsx; diekspor ulang agar impor lama tetap jalan.
export { Legend, Meter, useSeriesColors } from "./charts-dasar";

const axisTick = { fill: "var(--text-muted)", fontSize: 12 };

/** Tooltip bergaya aplikasi (permukaan + teks token). */
function ChartTooltip({ active, payload, label, format = angka, labelFormat }: { active?: boolean; payload?: { name: string; value: number; color: string; dataKey: string }[]; label?: string; format?: (n: number) => string; labelFormat?: (l: string) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-pop">
      <p className="mb-1 font-semibold text-fg">{labelFormat ? labelFormat(String(label)) : label}</p>
      {payload.map((p) => (
        <p key={p.dataKey} className="flex items-center gap-2 text-muted">
          <span className="size-2 rounded-full" style={{ background: p.color }} />
          <span className="flex-1">{p.name}</span>
          <span className="tabular font-semibold text-fg">{format(p.value)}</span>
        </p>
      ))}
    </div>
  );
}

/**
 * Grafik garis multi-seri (mis. tren kunjungan RJ/IGD/RI).
 * Seri ≤ 3 → legend + label nilai terakhir di ujung garis.
 */
// Data grafik: array objek bebas; kunci kolom ditentukan lewat prop.
type Row = Record<string, unknown>;

export function TrendChart({
  data,
  x,
  series,
  height = 260,
  xFormat,
  valueFormat = angka,
}: {
  data: Row[];
  x: string;
  series: { key: string; label: string }[];
  height?: number;
  xFormat?: (v: string) => string;
  valueFormat?: (n: number) => string;
}) {
  const colors = useSeriesColors();
  const last = data.length - 1;
  return (
    <div>
      {series.length > 1 && <Legend items={series.map((s, i) => ({ label: s.label, color: colors[i] }))} />}
      <div style={{ height }} className="mt-3">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 36, bottom: 0, left: -12 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey={x} tick={axisTick} tickLine={false} axisLine={{ stroke: "var(--border)" }} tickFormatter={xFormat} interval="preserveStartEnd" minTickGap={16} />
            <YAxis tick={axisTick} tickLine={false} axisLine={false} allowDecimals={false} tickFormatter={(n) => valueFormat(Number(n))} width={56} />
            <Tooltip cursor={{ stroke: "var(--border-strong)", strokeWidth: 1 }} content={<ChartTooltip format={valueFormat} labelFormat={xFormat} />} />
            {series.map((s, i) => (
              <Line
                key={s.key}
                type="monotone"
                dataKey={s.key}
                name={s.label}
                stroke={colors[i]}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                dot={false}
                activeDot={{ r: 4, stroke: "var(--surface)", strokeWidth: 2 }}
                isAnimationActive={false}
              >
                {/* Label langsung: hanya nilai terakhir tiap seri (bukan di setiap titik). */}
                <LabelList
                  dataKey={s.key}
                  content={(props: { x?: number | string; y?: number | string; value?: unknown; index?: number }) =>
                    props.index === last ? (
                      <text x={Number(props.x) + 6} y={Number(props.y) + 4} fontSize={11} fontWeight={700} fill="var(--text)">
                        {valueFormat(Number(props.value))}
                      </text>
                    ) : null
                  }
                />
              </Line>
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** Batang horizontal satu seri (mis. 10 besar penyakit). Label nilai di luar ujung batang. */
export function HBarChart({
  data,
  label,
  value,
  valueFormat = angka,
  labelWidth = 180,
}: {
  data: Row[];
  label: string;
  value: string;
  valueFormat?: (n: number) => string;
  labelWidth?: number;
}) {
  const [color] = useSeriesColors();
  const height = Math.max(120, data.length * 34 + 16);
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 56, bottom: 0, left: 0 }} barCategoryGap={8}>
          <XAxis type="number" hide />
          <YAxis
            type="category"
            dataKey={label}
            width={labelWidth}
            tick={axisTick}
            tickLine={false}
            axisLine={false}
            tickFormatter={(s: string) => (s.length > 28 ? `${s.slice(0, 27)}…` : s)}
          />
          <Tooltip cursor={{ fill: "var(--surface-2)" }} content={<ChartTooltip format={valueFormat} />} />
          <Bar dataKey={value} name="Jumlah" fill={color} barSize={16} radius={[0, 4, 4, 0]} isAnimationActive={false}>
            <LabelList dataKey={value} position="right" formatter={(n: unknown) => valueFormat(Number(n))} style={{ fill: "var(--text)", fontSize: 12, fontWeight: 700 }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
