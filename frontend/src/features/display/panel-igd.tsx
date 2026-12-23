"use client";

/**
 * PANEL STATUS IGD — jumlah pasien per level triase & kepadatan (tanpa identitas).
 * Mengedukasi pengunjung bahwa IGD melayani berdasarkan tingkat kegawatan.
 * Warna triase mengikuti konvensi (merah → biru) agar langsung dikenali.
 */
import type { ReactNode } from "react";
import { Activity, Ambulance, CalendarCheck, Clock3, Hourglass, Info, Users } from "lucide-react";
import { useIgdPublik } from "./api";
import { useDisplayRefresh } from "./hooks";
import { JudulPanel, PesanPanel } from "./layar-tv";

const LEVEL: { k: "1" | "2" | "3" | "4" | "5" | "belum"; label: string; warna: string; teks: string }[] = [
  { k: "1", label: "Resusitasi", warna: "#dc2626", teks: "#fff" },
  { k: "2", label: "Emergensi", warna: "#ea580c", teks: "#fff" },
  { k: "3", label: "Urgen", warna: "#eab308", teks: "#1f2937" },
  { k: "4", label: "Semi-urgen", warna: "#16a34a", teks: "#fff" },
  { k: "5", label: "Tidak urgen", warna: "#2563eb", teks: "#fff" },
  { k: "belum", label: "Belum triase", warna: "#64748b", teks: "#fff" },
];

const KEPADATAN = { NORMAL: { label: "Normal", cls: "tv-ok" }, PADAT: { label: "Padat", cls: "tv-warn" }, PENUH: { label: "Penuh", cls: "tv-bad" } } as const;

function Statistik({ label, ikon, nilai, warna, ekor }: { label: string; ikon: ReactNode; nilai: number; warna?: string; ekor?: ReactNode }) {
  return (
    <div className="tv-card flex min-w-0 items-center" style={{ gap: "calc(var(--u) * 1.1)", padding: "calc(var(--u) * 1.1) calc(var(--u) * 1.4)" }}>
      <span className="tv-ikon-kotak" style={{ fontSize: "calc(var(--u) * 2)", background: `color-mix(in oklab, ${warna ?? "var(--tv-brand)"} 18%, transparent)`, color: warna ?? "var(--tv-brand)" }}>
        {ikon}
      </span>
      <div className="min-w-0">
        <p className="tv-sm tv-muted tv-truncate font-bold">{label}</p>
        <p className="tv-3xl tv-num font-black" style={{ lineHeight: 1, letterSpacing: "-0.02em", color: warna }}>
          {nilai}
          {ekor}
        </p>
      </div>
    </div>
  );
}

export function PanelIgd({ ringkas = false }: { ringkas?: boolean }) {
  const { data, isLoading } = useIgdPublik();
  useDisplayRefresh("igd");
  const kp = data?.kepadatan ? KEPADATAN[data.kepadatan] : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <JudulPanel
        ikon={<Ambulance className="tv-icon" />}
        kanan={
          kp ? (
            <span className={`tv-pill tv-md ${kp.cls}`}>
              <span className="tv-dot tv-dot-hidup" /> Kepadatan: {kp.label}
            </span>
          ) : null
        }
      >
        Instalasi Gawat Darurat
      </JudulPanel>
      {isLoading || !data ? (
        <PesanPanel ikon={<Activity className="tv-icon" />}>Memuat data IGD…</PesanPanel>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col tv-gap">
          <div className="grid shrink-0 tv-gap" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(calc(var(--u) * 16), 1fr))" }}>
            <Statistik
              label="Pasien di IGD"
              ikon={<Users className="tv-icon" />}
              nilai={data.total}
              ekor={data.kapasitas ? <span className="tv-lg tv-muted font-bold">/{data.kapasitas}</span> : null}
            />
            <Statistik label="Sedang ditangani" ikon={<Activity className="tv-icon" />} nilai={data.dilayani} warna="var(--tv-ok)" />
            <Statistik label="Menunggu" ikon={<Hourglass className="tv-icon" />} nilai={data.menunggu} warna="var(--tv-warn)" />
          </div>

          <div className="grid min-h-0 flex-1" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(calc(var(--u) * 11), 1fr))", gap: "calc(var(--u) * 0.8)" }}>
            {LEVEL.map((l) => {
              const n = data.triase[l.k];
              return (
                <div
                  key={l.k}
                  className="relative flex min-h-0 flex-col items-center justify-center overflow-hidden text-center"
                  style={{
                    background: `radial-gradient(120% 70% at 50% 0%, rgba(255,255,255,0.22), transparent 60%), linear-gradient(165deg, ${l.warna}, color-mix(in oklab, ${l.warna} ${l.teks === "#fff" ? 72 : 86}%, black))`,
                    color: l.teks,
                    borderRadius: "var(--tv-radius)",
                    padding: "calc(var(--u) * 0.8)",
                    boxShadow: `0 calc(var(--u) * 0.5) calc(var(--u) * 1.8) color-mix(in oklab, ${l.warna} 30%, transparent), inset 0 1px 0 rgba(255,255,255,0.25)`,
                    opacity: n > 0 ? 1 : 0.82,
                  }}
                >
                  <span
                    className="tv-sm font-black uppercase"
                    style={{ letterSpacing: "0.1em", padding: "calc(var(--u) * 0.2) calc(var(--u) * 0.8)", borderRadius: 999, background: "rgba(255,255,255,0.2)" }}
                  >
                    {l.k === "belum" ? "—" : `Level ${l.k}`}
                  </span>
                  <p className="tv-3xl tv-num font-black" style={{ lineHeight: 1, margin: "calc(var(--u) * 0.6) 0 calc(var(--u) * 0.4)", fontSize: ringkas ? undefined : "calc(var(--u) * 8)" }}>
                    {n}
                  </p>
                  <p className="tv-md tv-truncate w-full font-extrabold">{l.label}</p>
                </div>
              );
            })}
          </div>

          {!ringkas && (
            <div className="tv-card tv-sm flex shrink-0 flex-wrap items-center justify-center text-center font-semibold" style={{ gap: "calc(var(--u) * 0.6) calc(var(--u) * 1.8)", padding: "calc(var(--u) * 0.7) calc(var(--u) * 1.4)" }}>
              <span className="tv-muted flex items-center" style={{ gap: "calc(var(--u) * 0.4)" }}>
                <Clock3 className="tv-icon" /> Rata-rata tunggu hari ini: <b style={{ color: "var(--tv-fg)" }}>{data.hari_ini.rata_tunggu_menit != null ? `${data.hari_ini.rata_tunggu_menit} menit` : "—"}</b>
              </span>
              <span className="tv-muted flex items-center" style={{ gap: "calc(var(--u) * 0.4)" }}>
                <CalendarCheck className="tv-icon" /> Kunjungan hari ini: <b className="tv-num" style={{ color: "var(--tv-fg)" }}>{data.hari_ini.total}</b>
              </span>
              <span className="tv-muted flex items-center" style={{ gap: "calc(var(--u) * 0.4)" }}>
                <Info className="tv-icon" /> Pasien dilayani berdasarkan tingkat kegawatan (triase), bukan urutan kedatangan.
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
