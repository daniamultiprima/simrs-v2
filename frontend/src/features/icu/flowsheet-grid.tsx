"use client";

/**
 * GRID FLOWSHEET 24 JAM — dipakai layar (/icu/[id]) & cetak (/cetak/icu-flowsheet/[id]).
 * Kolom = jam (mulai jam_mulai, bawaan 07.00). Per jam ditampilkan observasi TERAKHIR di jam itu.
 * Baris: TTV & NEWS2, neurologis, hemodinamik, respirasi/ventilator, infus (dosis·laju), cairan
 * masuk/keluar per jenis, balans per jam & kumulatif, urin mL/kg/jam.
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { LABEL_CAIRAN, LABEL_DUKUNGAN, LABEL_SATUAN_DOSIS, fmt, num, type Flowsheet, type Observasi } from "./api";

const JAM_MS = 3_600_000;
const toMs = (s: string) => new Date(s.replace(" ", "T")).getTime();

/** Observasi terakhir per kolom jam. */
export function observasiPerJam(fs: Flowsheet): (Observasi | null)[] {
  const dari = toMs(fs.periode.dari);
  const out: (Observasi | null)[] = Array(24).fill(null);
  for (const o of fs.observasi) {
    const h = Math.floor((toMs(o.waktu) - dari) / JAM_MS);
    if (h >= 0 && h < 24) out[h] = o; // urut waktu naik → yang terakhir menang
  }
  return out;
}

type Baris = { label: ReactNode; sel: (o: Observasi) => ReactNode; kelas?: (o: Observasi) => string | undefined };

const news = (n: number | null) => (n === null ? "" : n >= 7 ? "bg-red-200 font-bold dark:bg-red-900/60" : n >= 5 ? "bg-orange-200 dark:bg-orange-900/50" : undefined);
const map = (m: number | null) => (m !== null && m < 65 ? "bg-red-100 font-semibold text-red-800 dark:bg-red-900/40 dark:text-red-200" : undefined);

const GRUP_OBS: { judul: string; baris: Baris[] }[] = [
  {
    judul: "Tanda vital",
    baris: [
      { label: "Jam observasi", sel: (o) => o.waktu.slice(11, 16) },
      { label: "TD (mmHg)", sel: (o) => (o.sistolik ? `${o.sistolik}/${o.diastolik ?? "-"}` : "") },
      { label: "MAP (mmHg)", sel: (o) => (o.map === null ? "" : `${o.map}${o.map_sumber === "INVASIF" ? "ᵃ" : ""}`), kelas: (o) => map(o.map) },
      { label: "Nadi (x/mnt)", sel: (o) => o.nadi ?? "" },
      { label: "RR (x/mnt)", sel: (o) => o.respirasi ?? "" },
      { label: "Suhu (°C)", sel: (o) => fmt(o.suhu, 1) },
      { label: "SpO₂ (%)", sel: (o) => o.spo2 ?? "", kelas: (o) => (o.spo2 !== null && o.spo2 < 92 ? "text-red-700 font-semibold dark:text-red-300" : undefined) },
      { label: "NEWS2", sel: (o) => o.skor_ews ?? "", kelas: (o) => news(o.skor_ews) ?? undefined },
      { label: "GDS", sel: (o) => o.gula_darah ?? "" },
    ],
  },
  {
    judul: "Neurologis & nyeri",
    baris: [
      { label: "GCS (E-V-M)", sel: (o) => (o.gcs_total ? `${o.gcs_total} (${o.gcs_e}-${o.gcs_v}-${o.gcs_m})` : "") },
      { label: "RASS", sel: (o) => (o.rass === null ? "" : o.rass > 0 ? `+${o.rass}` : o.rass) },
      { label: "Nyeri NRS / CPOT", sel: (o) => [o.skala_nyeri, o.cpot === null ? null : `C${o.cpot}`].filter((x) => x !== null && x !== undefined).join(" / ") },
      { label: "Pupil (mm) Ki/Ka", sel: (o) => (o.pupil_kiri || o.pupil_kanan ? `${fmt(o.pupil_kiri, 1) || "-"}/${fmt(o.pupil_kanan, 1) || "-"}` : "") },
    ],
  },
  {
    judul: "Hemodinamik",
    baris: [
      { label: "Irama", sel: (o) => (o.irama ?? "").replace(/_/g, " ") },
      { label: "CVP (mmHg)", sel: (o) => fmt(o.cvp, 1) },
    ],
  },
  {
    judul: "Respirasi & ventilator",
    baris: [
      { label: "Dukungan napas", sel: (o) => (o.dukungan_napas ? (LABEL_DUKUNGAN[o.dukungan_napas] ?? o.dukungan_napas).split(" (")[0] : "") },
      { label: "O₂ (L/mnt) / FiO₂ (%)", sel: (o) => [fmt(o.o2_lpm, 1), o.fio2].filter((x) => x !== "" && x !== null).join(" / ") },
      { label: "Mode", sel: (o) => o.vent_mode ?? "" },
      { label: "PEEP (cmH₂O)", sel: (o) => fmt(o.peep, 1) },
      { label: "Vt (mL)", sel: (o) => o.tidal_volume ?? "" },
      { label: "RR set", sel: (o) => o.rr_set ?? "" },
      { label: "PS/Pinsp (cmH₂O)", sel: (o) => fmt(o.pressure_support, 1) },
      { label: "PIP / Plateau", sel: (o) => (o.pip || o.plateau ? `${fmt(o.pip, 1) || "-"}/${fmt(o.plateau, 1) || "-"}` : "") },
      { label: "EtCO₂ (mmHg)", sel: (o) => o.etco2 ?? "" },
    ],
  },
];

export function FlowsheetGrid({ fs, cetak = false }: { fs: Flowsheet; cetak?: boolean }) {
  const obs = observasiPerJam(fs);
  const jamKe = fs.periode.jam;
  const jenisMasuk = [...new Set(fs.per_jam.flatMap((p) => Object.keys(p.masuk)))];
  const jenisKeluar = [...new Set(fs.per_jam.flatMap((p) => Object.keys(p.keluar)))];
  const th = cn("border px-1 py-0.5 text-center font-semibold", cetak ? "border-black/50" : "border-border bg-surface-2");
  const td = cn("border px-1 py-0.5 text-center tabular-nums whitespace-nowrap", cetak ? "border-black/40" : "border-border");
  const label = cn("sticky left-0 z-10 border px-2 py-0.5 text-left whitespace-nowrap", cetak ? "border-black/40 bg-white" : "border-border bg-surface");
  const grup = cn("border px-2 py-0.5 text-left text-[0.92em] font-bold uppercase tracking-wide", cetak ? "border-black/50 bg-black/5" : "border-border bg-primary-soft/40");
  const tot = cn(td, "font-semibold", cetak ? "bg-black/5" : "bg-surface-2");
  const kolom = (isi: (h: number) => ReactNode, kelas?: (h: number) => string | undefined, total?: ReactNode) => (
    <>
      {jamKe.map((_, h) => (
        <td key={h} className={cn(td, kelas?.(h))}>
          {isi(h)}
        </td>
      ))}
      <td className={tot}>{total ?? ""}</td>
    </>
  );
  const vol = (v: number | undefined) => (v ? fmt(v, 1) : "");

  return (
    <div className={cn(!cetak && "scrollbar-thin overflow-x-auto rounded-xl border border-border")}>
      <table className={cn("w-full border-collapse", cetak ? "text-[6.5pt] leading-tight" : "text-xs")}>
        <thead>
          <tr>
            <th className={cn(th, "sticky left-0 z-20 text-left", !cetak && "bg-surface-2")}>Parameter</th>
            {jamKe.map((j) => (
              <th key={j} className={th}>
                {j.slice(0, 2)}
              </th>
            ))}
            <th className={th}>Σ 24 j</th>
          </tr>
        </thead>
        <tbody>
          {GRUP_OBS.map((g) => (
            <GrupBaris key={g.judul} judul={g.judul} span={jamKe.length + 2} kelas={grup}>
              {g.baris.map((b, i) => (
                <tr key={i}>
                  <td className={label}>{b.label}</td>
                  {kolom((h) => (obs[h] ? b.sel(obs[h]!) : ""), (h) => (obs[h] ? b.kelas?.(obs[h]!) : undefined))}
                </tr>
              ))}
            </GrupBaris>
          ))}
          {fs.infus.length > 0 && (
            <GrupBaris judul="Infus kontinu — dosis · laju (mL/jam)" span={jamKe.length + 2} kelas={grup}>
              {fs.infus.map((inf) => (
                <tr key={inf.id}>
                  <td className={label} title={inf.sediaan ?? undefined}>
                    {inf.obat} <span className="opacity-70">({LABEL_SATUAN_DOSIS[inf.satuan_dosis] ?? inf.satuan_dosis})</span>
                  </td>
                  {kolom(
                    (h) => {
                      const d = inf.dosis_per_jam?.[h];
                      if (!d) return "";
                      return d.dosis !== null && inf.satuan_dosis !== "ML_JAM" ? `${fmt(d.dosis, 3)}·${fmt(d.laju, 1)}` : fmt(d.laju, 1);
                    },
                    undefined,
                    `${fmt(inf.volume_total, 1)} mL`,
                  )}
                </tr>
              ))}
            </GrupBaris>
          )}
          <GrupBaris judul="Cairan masuk (mL)" span={jamKe.length + 2} kelas={grup}>
            {jenisMasuk.map((j) => (
              <tr key={j}>
                <td className={label}>{LABEL_CAIRAN[j] ?? j}</td>
                {kolom((h) => vol(fs.per_jam[h]?.masuk[j]), undefined, vol(fs.total.masuk[j]))}
              </tr>
            ))}
            <tr>
              <td className={cn(label, "font-bold")}>Total masuk</td>
              {kolom((h) => vol(fs.per_jam[h]?.total_masuk), undefined, fmt(fs.total.total_masuk, 1))}
            </tr>
          </GrupBaris>
          <GrupBaris judul="Cairan keluar (mL)" span={jamKe.length + 2} kelas={grup}>
            {jenisKeluar.map((j) => (
              <tr key={j}>
                <td className={label}>{LABEL_CAIRAN[j] ?? j}</td>
                {kolom((h) => vol(fs.per_jam[h]?.keluar[j]), undefined, vol(fs.total.keluar[j]))}
              </tr>
            ))}
            <tr>
              <td className={cn(label, "font-bold")}>Total keluar</td>
              {kolom((h) => vol(fs.per_jam[h]?.total_keluar), undefined, fmt(fs.total.total_keluar, 1))}
            </tr>
            <tr>
              <td className={label}>Urin (mL/kg/jam)</td>
              {kolom(
                (h) => (fs.per_jam[h]?.urin_ml_kg_jam === null || fs.per_jam[h]?.urin_ml_kg_jam === undefined ? "" : fmt(fs.per_jam[h].urin_ml_kg_jam, 2)),
                (h) => {
                  const u = fs.per_jam[h]?.urin_ml_kg_jam;
                  return u !== null && u !== undefined && u < 0.5 ? "text-red-700 font-semibold dark:text-red-300" : undefined;
                },
                fs.total.urin_ml_kg_jam === null ? "" : fmt(fs.total.urin_ml_kg_jam, 2),
              )}
            </tr>
          </GrupBaris>
          <GrupBaris judul="Balans cairan (mL)" span={jamKe.length + 2} kelas={grup}>
            <tr>
              <td className={cn(label, "font-bold")}>Balans per jam</td>
              {kolom((h) => {
                const p = fs.per_jam[h];
                return p && (p.total_masuk || p.total_keluar) ? fmt(p.balans, 1) : "";
              }, undefined, fmt(fs.total.balans, 1))}
            </tr>
            <tr>
              <td className={cn(label, "font-bold")}>Balans kumulatif</td>
              {kolom((h) => {
                const p = fs.per_jam[h];
                return p && (p.total_masuk || p.total_keluar || h === 0) ? fmt(p.balans_kumulatif, 1) : "";
              })}
            </tr>
          </GrupBaris>
        </tbody>
      </table>
    </div>
  );
}

function GrupBaris({ judul, span, kelas, children }: { judul: string; span: number; kelas: string; children: ReactNode }) {
  return (
    <>
      <tr>
        <td colSpan={span} className={kelas}>
          {judul}
        </td>
      </tr>
      {children}
    </>
  );
}

/** Ringkasan balans 24 jam (kotak angka). */
export function RingkasanBalans({ fs, cetak = false }: { fs: Flowsheet; cetak?: boolean }) {
  const t = fs.total;
  const item = (lbl: string, v: ReactNode, hint?: string) => (
    <div className={cn("rounded-lg border px-3 py-2", cetak ? "border-black/40" : "border-border")}>
      <p className={cn("text-[0.8em]", cetak ? "" : "text-muted")}>{lbl}</p>
      <p className="tabular font-bold">{v}</p>
      {hint && <p className={cn("text-[0.75em]", cetak ? "" : "text-subtle")}>{hint}</p>}
    </div>
  );
  const sign = (v: number | null) => (v === null ? "-" : `${v > 0 ? "+" : ""}${fmt(v, 1)} mL`);
  return (
    <div className={cn("grid gap-2", cetak ? "grid-cols-6 text-[7.5pt]" : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 text-sm")}>
      {item("Total masuk", `${fmt(t.total_masuk, 1)} mL`)}
      {item("Total keluar", `${fmt(t.total_keluar, 1)} mL`)}
      {item("Balans 24 jam", sign(t.balans))}
      {item("Urin", `${fmt(t.urin_ml, 0)} mL`, t.urin_ml_kg_jam === null ? "BB belum tercatat" : `${fmt(t.urin_ml_kg_jam, 2)} mL/kg/jam`)}
      {item("Balans + IWL estimasi", sign(t.balans_dengan_iwl), t.iwl_estimasi === null ? "BB belum tercatat" : `IWL ${fmt(t.iwl_estimasi, 0)} mL (${t.iwl_ml_kg_hari} mL/kg/hari)`)}
      {item("Balans kumulatif rawat", sign(num(fs.balans_kumulatif_rawat.balans)))}
    </div>
  );
}
