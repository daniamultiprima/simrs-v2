"use client";

/**
 * GRAFIK PERTUMBUHAN JANIN — titik biometri & TBJ setiap USG pada satu kehamilan di atas kurva persentil
 * p3/p10/p50/p90/p97 (TBJ: Hadlock 1991; BPD/HC/AC/FL: INTERGROWTH-21st 2014), sumbu X = UK acuan (minggu).
 * Kurva dihitung server (GET /usg/kehamilan/:id/grafik). Tabel data disediakan di bawah grafik.
 */
import { useMemo, useState } from "react";
import { CartesianGrid, ComposedChart, Line, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from "recharts";
import { tanggal } from "@/lib/format";
import { Tabs } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { nadaCentil, teksCentil, teksUk, type GrafikUsg, type TitikGrafik } from "./api";

type Param = "tbj" | "hc" | "ac" | "bpd" | "fl";
const LABEL: Record<Param, string> = { tbj: "TBJ", hc: "Lingkar kepala", ac: "Lingkar perut", bpd: "BPD", fl: "Panjang femur" };
const SATUAN: Record<Param, string> = { tbj: "g", hc: "mm", ac: "mm", bpd: "mm", fl: "mm" };
const nilaiTitik = (t: TitikGrafik, p: Param) => (p === "tbj" ? t.tbj_gram : t[`${p}_mm` as const]);
const tick = { fill: "var(--text-muted)", fontSize: 12 };
const GARIS = [
  { p: 97, stroke: "var(--danger)", w: 1.5, dash: undefined as string | undefined },
  { p: 90, stroke: "var(--warning)", w: 1.5, dash: "5 4" },
  { p: 50, stroke: "var(--success)", w: 2, dash: undefined },
  { p: 10, stroke: "var(--warning)", w: 1.5, dash: "5 4" },
  { p: 3, stroke: "var(--danger)", w: 1.5, dash: undefined },
];
const WARNA_JANIN: Record<string, string> = { A: "var(--brand)", B: "var(--accent-500, #a855f7)", C: "var(--info)", D: "var(--text-muted)" };

export function GrafikJanin({ data, tinggi = 300 }: { data: GrafikUsg; tinggi?: number }) {
  const [param, setParam] = useState<Param>("tbj");
  const titikPer = useMemo(() => {
    const m = new Map<string, { x: number; y: number; t: TitikGrafik }[]>();
    for (const t of data.titik) {
      const y = nilaiTitik(t, param);
      if (t.uk_hari === null || y === null || y === undefined) continue;
      const x = t.uk_hari / 7;
      if (x < 13 || x > 42) continue;
      m.set(t.janin, [...(m.get(t.janin) ?? []), { x: Math.round(x * 10) / 10, y: Number(y), t }]);
    }
    return m;
  }, [data.titik, param]);
  const kurva = useMemo(() => data.kurva.map((k) => ({ x: k.minggu, ...Object.fromEntries(GARIS.map((g) => [`p${g.p}`, k[`${param}_p${g.p}`]])) })), [data.kurva, param]);
  const adaTitik = [...titikPer.values()].some((v) => v.length);
  return (
    <div className="space-y-2">
      <Tabs value={param} onValueChange={(v) => setParam(v as Param)} variant="pill" items={(Object.keys(LABEL) as Param[]).map((p) => ({ value: p, label: LABEL[p] }))} />
      <div className="w-full" style={{ height: tinggi }} role="img" aria-label={`Grafik ${LABEL[param]} terhadap usia kehamilan, ${data.titik.length} titik pengukuran`}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={kurva} margin={{ left: 0, right: 40, top: 8, bottom: 8 }}>
            <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
            <XAxis type="number" dataKey="x" domain={[14, 40]} ticks={[14, 18, 22, 26, 30, 34, 38, 40]} tick={tick} tickLine={false} axisLine={{ stroke: "var(--border-strong)" }} label={{ value: "Usia kehamilan (minggu)", position: "insideBottom", offset: -4, fill: "var(--text-muted)", fontSize: 12 }} />
            <YAxis tick={tick} tickLine={false} axisLine={false} width={52} label={{ value: SATUAN[param], angle: -90, position: "insideLeft", fill: "var(--text-muted)", fontSize: 12 }} />
            <Tooltip content={<Tip param={param} />} cursor={{ stroke: "var(--border-strong)" }} />
            {GARIS.map((g) => (
              <Line
                key={g.p}
                dataKey={`p${g.p}`}
                name={`p${g.p}`}
                type="monotone"
                stroke={g.stroke}
                strokeWidth={g.w}
                strokeDasharray={g.dash}
                dot={false}
                activeDot={false}
                isAnimationActive={false}
                label={(p: { index?: number; x?: number | string; y?: number | string }) =>
                  p.index === kurva.length - 1 ? <text key={`l${g.p}`} x={Number(p.x) + 6} y={Number(p.y) + 4} fontSize={11} fill={g.stroke}>{`p${g.p}`}</text> : <g key={`l${g.p}-${p.index}`} />
                }
              />
            ))}
            {[...titikPer.entries()].map(([janin, pts]) => (
              <Scatter key={janin} data={pts} dataKey="y" name={`Janin ${janin}`} fill={WARNA_JANIN[janin] ?? "var(--brand)"} line={{ stroke: WARNA_JANIN[janin] ?? "var(--brand)", strokeWidth: 2 }} isAnimationActive={false} shape="circle" />
            ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <p className="text-xs text-muted">
        Kurva {param === "tbj" ? "TBJ Hadlock 1991 (SD 12,7%)" : "INTERGROWTH-21st (Papageorghiou 2014)"} · garis hijau p50, oranye p10/p90, merah p3/p97 · sumbu X memakai UK acuan kehamilan.
        {titikPer.size > 1 && ` Warna titik per janin: ${[...titikPer.keys()].join(", ")}.`}
      </p>
      {!adaTitik && <p className="text-xs text-muted">Belum ada pengukuran {LABEL[param].toLowerCase()} pada usia 14–40 minggu.</p>}
    </div>
  );
}

function Tip({ active, payload, param }: { active?: boolean; payload?: { payload?: { x?: number; t?: TitikGrafik; y?: number } }[]; param: Param }) {
  if (!active || !payload?.length) return null;
  const pt = payload.find((p) => p.payload?.t)?.payload;
  if (!pt?.t) {
    const x = payload[0]?.payload?.x;
    return x === undefined ? null : <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-pop">{x} minggu</div>;
  }
  const t = pt.t;
  const c = t.centil[param];
  return (
    <div className="space-y-1 rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-pop">
      <p className="font-semibold text-fg">{tanggal(t.tanggal)} · UK {teksUk(t.uk_hari)} · janin {t.janin}</p>
      <p className="text-muted">{LABEL[param]}: <span className="font-semibold text-fg">{pt.y?.toLocaleString("id-ID")} {SATUAN[param]}</span></p>
      {c && <p className="text-muted">{teksCentil(c)}</p>}
    </div>
  );
}

/** Tabel ringkas titik pertumbuhan (aksesibilitas & cetak). */
export function TabelPertumbuhan({ data }: { data: GrafikUsg }) {
  const rows = data.titik.filter((t) => t.tbj_gram !== null || t.hc_mm !== null || t.crl_mm !== null);
  if (!rows.length) return null;
  const kembar = new Set(rows.map((r) => r.janin)).size > 1;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-150 text-sm">
        <thead className="text-left text-xs text-subtle">
          <tr>
            <th className="py-1 pr-2">Tanggal</th>
            {kembar && <th className="pr-2">Janin</th>}
            <th className="pr-2">UK</th>
            <th className="pr-2">CRL</th>
            <th className="pr-2">BPD</th>
            <th className="pr-2">HC</th>
            <th className="pr-2">AC</th>
            <th className="pr-2">FL</th>
            <th className="pr-2">TBJ</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t, i) => (
            <tr key={`${t.usg_id}-${t.janin}-${i}`} className="border-t border-border">
              <td className="py-1 pr-2">{tanggal(t.tanggal)}{t.status === "DRAF" && <Badge tone="warning" className="ml-1">draf</Badge>}</td>
              {kembar && <td className="pr-2">{t.janin}</td>}
              <td className="pr-2">{teksUk(t.uk_hari)}</td>
              <td className="pr-2">{t.crl_mm ?? "-"}</td>
              {(["bpd", "hc", "ac", "fl"] as const).map((p) => (
                <td key={p} className="pr-2">{t[`${p}_mm`] ?? "-"}{t.centil[p] && <span className={`ml-1 text-xs ${nadaCentil(t.centil[p]) === "success" ? "text-subtle" : "text-warning"}`}>p{Math.round(t.centil[p]!.p)}</span>}</td>
              ))}
              <td className="pr-2">{t.tbj_gram ? `${t.tbj_gram.toLocaleString("id-ID")} g` : "-"}{t.centil.tbj && <span className={`ml-1 text-xs ${nadaCentil(t.centil.tbj) === "success" ? "text-subtle" : "text-warning"}`}>p{Math.round(t.centil.tbj.p)}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
