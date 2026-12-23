"use client";

/**
 * GRAFIK AKUNTANSI (recharts) — mengikuti pedoman visualisasi data:
 *  - Umur piutang = besaran BERURUTAN (ordinal) → satu hue biru, makin tua umur makin
 *    menonjol. Ramp tervalidasi (monoton, jarak terang cukup, ujung terang ≥ 2:1):
 *      terang: #6da7ec → #0d366b · gelap: #256abf → #cde2fb (dibalik: makin terang makin menonjol).
 *  - Tren pendapatan vs beban = 2 seri kategorikal slot 1 (biru) & 2 (oranye), lolos
 *    semua cek di kedua mode. Satu sumbu Y (skala sama), garis 2px, titik ≥ 8px.
 *  - Legenda selalu ada (≥ 2 seri), teks memakai token teks, tooltip saat hover,
 *    dan tabel data disediakan di halaman (bukan hanya grafik).
 */
import { Bar, BarChart, CartesianGrid, Legend as RLegend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useTheme } from "@/components/providers/theme";
import { angka, rupiah } from "@/lib/format";

const AGING = {
  light: ["#6da7ec", "#3987e5", "#256abf", "#184f95", "#0d366b"],
  dark: ["#256abf", "#3987e5", "#6da7ec", "#9ec5f4", "#cde2fb"],
};
const SERIES = { light: ["#2a78d6", "#eb6834"], dark: ["#3987e5", "#d95926"] };
const tick = { fill: "var(--text-muted)", fontSize: 12 };
// angka(): koma desimal Indonesia ("1,5 M", bukan toFixed → "1.5 M" yang terbaca 15).
const ringkas = (n: number) => (Math.abs(n) >= 1e9 ? `${angka(n / 1e9, 1)} M` : Math.abs(n) >= 1e6 ? `${angka(n / 1e6, 1)} jt` : Math.abs(n) >= 1e3 ? `${angka(Math.round(n / 1e3))} rb` : angka(n));

function Tip({ active, payload, label }: { active?: boolean; payload?: { name: string; value: number; color: string; dataKey: string }[]; label?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-pop">
      <p className="mb-1 font-semibold text-fg">{label}</p>
      {payload.map((p) => (
        <p key={p.dataKey} className="flex items-center gap-2 text-muted">
          <span className="size-2 rounded-sm" style={{ background: p.color }} />
          <span className="flex-1">{p.name}</span>
          <span className="tabular font-semibold text-fg">{rupiah(p.value)}</span>
        </p>
      ))}
    </div>
  );
}

const legendFmt = (v: string) => <span className="text-xs text-muted">{v}</span>;

/** Batang bertumpuk horizontal: sisa piutang per penjamin per kelompok umur. */
export function AgingChart({ rows, buckets }: { rows: Record<string, number | string>[]; buckets: { key: string; label: string }[] }) {
  const { isDark } = useTheme();
  const colors = isDark ? AGING.dark : AGING.light;
  const data = rows.slice(0, 10);
  return (
    <div style={{ height: Math.max(180, data.length * 44 + 70) }} role="img" aria-label="Grafik umur piutang per penjamin">
      <ResponsiveContainer>
        <BarChart data={data} layout="vertical" margin={{ left: 8, right: 16, top: 8, bottom: 0 }} barCategoryGap={10}>
          <CartesianGrid horizontal={false} stroke="var(--border)" strokeDasharray="3 3" />
          <XAxis type="number" tick={tick} tickFormatter={ringkas} axisLine={false} tickLine={false} />
          <YAxis type="category" dataKey="penjamin" tick={tick} width={150} axisLine={false} tickLine={false} />
          <Tooltip content={<Tip />} cursor={{ fill: "var(--surface-2)" }} />
          <RLegend formatter={legendFmt} iconType="square" wrapperStyle={{ paddingTop: 8 }} />
          {buckets.map((b, i) => (
            <Bar key={b.key} dataKey={b.key} name={b.label} stackId="a" fill={colors[i]} stroke="var(--surface)" strokeWidth={2} maxBarSize={24} radius={i === buckets.length - 1 ? [0, 4, 4, 0] : 0} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Garis tren pendapatan vs beban per bulan. */
export function TrenChart({ data }: { data: { bulan: string; pendapatan: number; beban: number }[] }) {
  const { isDark } = useTheme();
  const [c1, c2] = isDark ? SERIES.dark : SERIES.light;
  return (
    <div className="h-64" role="img" aria-label="Grafik tren pendapatan dan beban">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ left: 0, right: 16, top: 8, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
          <XAxis dataKey="bulan" tick={tick} axisLine={false} tickLine={false} />
          <YAxis tick={tick} tickFormatter={ringkas} axisLine={false} tickLine={false} width={56} />
          <Tooltip content={<Tip />} cursor={{ stroke: "var(--border-strong)" }} />
          <RLegend formatter={legendFmt} iconType="plainline" wrapperStyle={{ paddingTop: 8 }} />
          <Line type="monotone" dataKey="pendapatan" name="Pendapatan" stroke={c1} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: "var(--surface)" }} activeDot={{ r: 5 }} />
          <Line type="monotone" dataKey="beban" name="Beban" stroke={c2} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: "var(--surface)" }} activeDot={{ r: 5 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
