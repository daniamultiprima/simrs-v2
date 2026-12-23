"use client";

/**
 * GRAFIK PERTUMBUHAN ANAK — titik pengukuran anak pada kurva WHO (−3, −2, 0, +2, +3 SD; ±1 SD tipis) per indikator
 * & jenis kelamin, tab BB/U · PB-TB/U · BB/PB-TB · IMT/U · LK/U, tabel riwayat, dan form ukur dengan z-skor LANGSUNG
 * (pratinjau server: tabel LMS WHO resmi, koreksi ±0,7 cm, kategori Permenkes 2/2020).
 *
 *   <GrafikPertumbuhan pasienId={123} kunjunganId={456} writable />
 *
 * Kurva: WHO Child Growth Standards 2006 (0–60 bln) dan WHO Growth Reference 2007 (61–228 bln; BB/U s.d. 120 bln).
 * Pedoman visual: garis median hijau, ±2 SD oranye, ±3 SD merah, ±1 SD abu putus-putus; titik anak warna brand
 * dihubungkan garis; tabel data disediakan di bawah grafik (bukan hanya grafik).
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { LineChart as IkonGrafik, Pencil, Plus, Trash2 } from "lucide-react";
import { CartesianGrid, ComposedChart, Line, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from "recharts";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal as fmtTanggal } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Tabs } from "@/components/ui/tabs";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Radio, Textarea } from "@/components/ui/input";
import { AngkaInput, TanggalInput } from "@/components/ui/standar-input";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import {
  LABEL_INDIKATOR, SATUAN, nilaiTitik, teksUmur, teksZ, useKurva, usePratinjauZ, useRingkasanTk, useTkMutation,
  type CaraUkur, type HasilHitung, type HasilIndikator, type Indikator, type IsiUkur, type Kurva, type Pengukuran,
} from "./api";

const TAB: Indikator[] = ["bb_u", "tb_u", "bb_tb", "imt_u", "lk_u"];
const JUDUL_TAB: Record<Indikator, string> = { bb_u: "BB/U", tb_u: "PB-TB/U", bb_tb: "BB/PB-TB", imt_u: "IMT/U", lk_u: "LK/U", lila_u: "LiLA/U" };
const tick = { fill: "var(--text-muted)", fontSize: 12 };

/** Gaya garis SD (warna token tema agar terbaca di mode terang & gelap). */
const GARIS: { sd: string; label: string; stroke: string; dash?: string; width: number }[] = [
  { sd: "3", label: "+3 SD", stroke: "var(--danger)", width: 1.5 },
  { sd: "2", label: "+2 SD", stroke: "var(--warning)", width: 1.5 },
  { sd: "1", label: "+1 SD", stroke: "var(--border-strong)", dash: "4 4", width: 1 },
  { sd: "0", label: "Median", stroke: "var(--success)", width: 2 },
  { sd: "-1", label: "−1 SD", stroke: "var(--border-strong)", dash: "4 4", width: 1 },
  { sd: "-2", label: "−2 SD", stroke: "var(--warning)", width: 1.5 },
  { sd: "-3", label: "−3 SD", stroke: "var(--danger)", width: 1.5 },
];

export function BadgeZ({ label, h }: { label: string; h: HasilIndikator }) {
  if (!h) return null;
  return (
    <Badge tone={h.flag ? "danger" : (h.kategori?.tone ?? "neutral")} className="gap-1">
      <span className="font-bold">{label}</span> {teksZ(h.z)}
      {h.kategori ? ` · ${h.kategori.label.replace(/ \(.*\)$/, "")}` : ""}
      {h.flag ? " · periksa ulang" : ""}
    </Badge>
  );
}

export function GrafikPertumbuhan({ pasienId, kunjunganId = null, writable }: { pasienId: number; kunjunganId?: number | null; writable: boolean }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const q = useRingkasanTk(pasienId);
  const [tab, setTab] = useState<Indikator>("bb_u");
  const [form, setForm] = useState<{ ukur: Pengukuran | null } | null>(null);
  const hapus = useTkMutation(pasienId, ({ id, alasan }: { id: number; alasan: string }) => api.delete(`/tumbuh-kembang/pengukuran/${id}`, { alasan }));
  const bolehTulis = writable && can("rme.tulis");

  if (q.isLoading) return <Card><Spinner /></Card>;
  if (q.error || !q.data) return <Card><ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} /></Card>;
  const d = q.data;
  const jk = d.pasien.jenis_kelamin;
  const kurang = !d.pasien.tanggal_lahir || !jk;
  const rows = d.pengukuran;
  const akhir = rows[rows.length - 1];

  return (
    <Card>
      <CardHeader
        icon={<IkonGrafik />}
        title="Grafik Pertumbuhan"
        description={`Z-skor WHO otomatis (Permenkes 2/2020) · ${jk === "L" ? "Laki-laki" : jk === "P" ? "Perempuan" : "JK belum diisi"} · umur ${teksUmur(d.umur_bulan)}`}
        actions={bolehTulis && !kurang && d.anak && <Button size="sm" icon={<Plus />} onClick={() => setForm({ ukur: null })}>Catat pengukuran</Button>}
      />
      {kurang ? (
        <Alert tone="warning" title="Data pasien belum lengkap">Isi tanggal lahir dan jenis kelamin pasien agar z-skor dapat dihitung.</Alert>
      ) : !d.anak ? (
        <EmptyState title="Bukan pasien anak" description="Standar pertumbuhan WHO (Permenkes 2/2020) berlaku untuk anak sampai umur 18 tahun." />
      ) : (
        <div className="space-y-4">
          {akhir && (
            <div className="flex flex-wrap items-center gap-1.5 text-sm">
              <span className="text-muted">Terakhir {fmtTanggal(akhir.tanggal)} ({teksUmur(akhir.umur_bulan)}):</span>
              {(["bb_u", "tb_u", "bb_tb", "imt_u", "lk_u", "lila_u"] as Indikator[]).map((k) => <BadgeZ key={k} label={LABEL_INDIKATOR[k]} h={akhir.indikator[k]} />)}
              {Boolean(akhir.gizi_buruk) && <Badge tone="danger">Gizi buruk</Badge>}
              {Boolean(akhir.stunting) && <Badge tone="danger">Stunting</Badge>}
              {Boolean(akhir.wasting) && !akhir.gizi_buruk && <Badge tone="warning">Wasting</Badge>}
              {Boolean(akhir.underweight) && <Badge tone="warning">Underweight</Badge>}
            </div>
          )}
          <Tabs value={tab} onValueChange={(v) => setTab(v as Indikator)} items={TAB.map((t) => ({ value: t, label: JUDUL_TAB[t], hidden: t === "lk_u" && (d.umur_bulan ?? 0) >= 60 && !rows.some((r) => r.lk_cm !== null && r.kelompok === "BALITA") }))} variant="pill" />
          <PanelGrafik indikator={tab} jk={jk} rows={rows} umurBulan={d.umur_bulan ?? 0} />
          <TabelPengukuran
            rows={rows}
            bolehTulis={bolehTulis}
            onUbah={(r) => setForm({ ukur: r })}
            onHapus={async (r) => {
              const c = await confirm({ title: `Hapus pengukuran ${fmtTanggal(r.tanggal)}?`, description: "Data tetap tersimpan di jejak audit beserta alasannya.", tone: "danger", reason: true, confirmText: "Hapus" });
              if (!c || c === true) return;
              await hapus.mutateAsync({ id: r.id, alasan: c.reason }).then(() => toast.success("Pengukuran dihapus")).catch((e) => toastGagal(e));
            }}
          />
        </div>
      )}
      {form && <FormPengukuran pasienId={pasienId} kunjunganId={kunjunganId} ukur={form.ukur} saranCara={d.cara_ukur_disarankan} onClose={() => setForm(null)} />}
    </Card>
  );
}

// -----------------------------------------------------------------------------
// Grafik satu indikator
// -----------------------------------------------------------------------------
/** Data minimal satu pengukuran untuk titik grafik (dipakai juga portal orang tua). */
export type SumberTitik = Pick<Pengukuran, "id" | "tanggal" | "umur_hari" | "umur_bulan" | "kelompok" | "bb_kg" | "pb_tb_cm" | "pb_tb_koreksi_cm" | "lk_cm" | "lila_cm" | "imt" | "indikator">;
export type Titik = { x: number; y: number; r: SumberTitik };

/** Titik anak untuk satu indikator (BB/PB-TB memakai PB/TB terkoreksi sebagai sumbu X, sesuai tabel PB/TB). */
export function titikAnak(rows: SumberTitik[], indikator: Indikator, ukur: "PB" | "TB"): Titik[] {
  return rows
    .map((r) => {
      const y = nilaiTitik(r, indikator);
      if (y === null || y === undefined) return null;
      if (indikator === "bb_tb") {
        if (r.kelompok !== "BALITA" || (r.umur_hari < 731) !== (ukur === "PB")) return null;
        return { x: Number(r.pb_tb_koreksi_cm), y: Number(y), r };
      }
      if ((indikator === "lk_u" || indikator === "lila_u") && r.kelompok !== "BALITA") return null;
      return { x: r.umur_bulan, y: Number(y), r };
    })
    .filter((t): t is Titik => t !== null && Number.isFinite(t.x) && Number.isFinite(t.y));
}

/** Rentang umur (bulan) kurva yang digambar. */
export const sampaiBulanKurva = (indikator: Indikator, umurMaks: number) =>
  indikator === "lk_u" || indikator === "lila_u" ? 60 : umurMaks <= 24 ? 24 : umurMaks <= 60 ? 60 : Math.min(228, Math.ceil((umurMaks + 12) / 12) * 12);

function PanelGrafik({ indikator, jk, rows, umurBulan }: { indikator: Indikator; jk: "L" | "P" | null; rows: Pengukuran[]; umurBulan: number }) {
  const sampai = sampaiBulanKurva(indikator, Math.max(umurBulan, ...rows.map((r) => r.umur_bulan)));
  const terakhirPb = (rows[rows.length - 1]?.umur_hari ?? umurBulan * 30.4375) < 731;
  const [ukurPilih, setUkur] = useState<"PB" | "TB" | null>(null);
  const ukur = ukurPilih ?? (terakhirPb ? "PB" : "TB");
  const k = useKurva(indikator, jk, ukur, sampai);

  const titik = useMemo(() => titikAnak(rows, indikator, ukur), [rows, indikator, ukur]);

  if (indikator === "bb_tb" && umurBulan >= 60 && !rows.some((r) => r.kelompok === "BALITA" && r.bb_kg !== null && r.pb_tb_cm !== null)) {
    return <Alert tone="info">BB/PB-TB hanya untuk anak 0–60 bulan. Untuk umur &gt; 5 tahun gunakan IMT/U (Permenkes 2/2020).</Alert>;
  }
  return (
    <div className="space-y-2">
      {indikator === "bb_tb" && (
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <Radio name="ukur-bbtb" checked={ukur === "PB"} onChange={() => setUkur("PB")} label="BB/PB (< 24 bln, 45–110 cm)" />
          <Radio name="ukur-bbtb" checked={ukur === "TB"} onChange={() => setUkur("TB")} label="BB/TB (24–60 bln, 65–120 cm)" />
        </div>
      )}
      {k.isLoading ? <Spinner /> : k.error || !k.data ? <ErrorState message={errorMessage(k.error)} onRetry={() => k.refetch()} /> : <GrafikKurva kurva={k.data} titik={titik} indikator={indikator} />}
      {titik.length === 0 && <p className="text-xs text-muted">Belum ada pengukuran untuk indikator ini.</p>}
    </div>
  );
}

/** Grafik kurva WHO + titik anak (tanpa pengambilan data — dipakai juga portal orang tua). */
export function GrafikKurva({ kurva, titik, indikator }: { kurva: Kurva; titik: Titik[]; indikator: Indikator }) {
  const data = useMemo(() => kurva.titik.map((t) => ({ x: t.x, ...Object.fromEntries(Object.entries(t.sd).map(([k, v]) => [`sd${k}`, v])) })), [kurva]);
  const xs = kurva.titik.map((t) => t.x);
  const ys = kurva.titik.flatMap((t) => [t.sd["-3"], t.sd["3"]]).concat(titik.map((t) => t.y));
  const yMin = Math.max(0, Math.floor(Math.min(...ys) * 0.95));
  const yMax = Math.ceil(Math.max(...ys) * 1.03);
  const xMin = Math.min(...xs, ...titik.map((t) => t.x));
  const xMax = Math.max(...xs, ...titik.map((t) => t.x));
  const satuanX = kurva.x === "cm" ? "cm" : "bln";
  const label = `${LABEL_INDIKATOR[indikator]} — kurva WHO ${kurva.jk === "L" ? "laki-laki" : "perempuan"}, ${titik.length} titik pengukuran`;
  return (
    <div className="h-80 w-full" role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ left: 0, right: 48, top: 8, bottom: 8 }}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
          <XAxis
            type="number"
            dataKey="x"
            domain={[Math.floor(xMin), Math.ceil(xMax)]}
            tick={tick}
            tickLine={false}
            axisLine={{ stroke: "var(--border-strong)" }}
            tickFormatter={(v: number) => (kurva.x === "bulan" && xMax > 36 ? (v % 12 === 0 ? `${v / 12} th` : `${v}`) : `${v}`)}
            label={{ value: kurva.x === "cm" ? (kurva.ukur === "TB" ? "Tinggi badan (cm)" : "Panjang badan (cm)") : "Umur (bulan)", position: "insideBottom", offset: -4, fill: "var(--text-muted)", fontSize: 12 }}
            allowDecimals={false}
          />
          <YAxis domain={[yMin, yMax]} tick={tick} tickLine={false} axisLine={false} width={44} label={{ value: SATUAN[indikator], angle: -90, position: "insideLeft", fill: "var(--text-muted)", fontSize: 12 }} />
          <Tooltip content={<TipTitik satuanX={satuanX} indikator={indikator} />} cursor={{ stroke: "var(--border-strong)" }} />
          {GARIS.map((g) => (
            <Line
              key={g.sd}
              dataKey={`sd${g.sd}`}
              name={g.label}
              type="monotone"
              stroke={g.stroke}
              strokeWidth={g.width}
              strokeDasharray={g.dash}
              dot={false}
              activeDot={false}
              isAnimationActive={false}
              label={(p: { index?: number; x?: number | string; y?: number | string }) =>
                p.index === data.length - 1 ? (
                  <text key={`lbl${g.sd}`} x={Number(p.x) + 6} y={Number(p.y) + 4} fontSize={11} fill={g.stroke === "var(--border-strong)" ? "var(--text-subtle)" : g.stroke}>
                    {g.label}
                  </text>
                ) : (
                  <g key={`lbl${g.sd}-${p.index}`} />
                )
              }
            />
          ))}
          <Scatter data={titik} dataKey="y" name="Anak" fill="var(--brand)" line={{ stroke: "var(--brand)", strokeWidth: 2 }} isAnimationActive={false} shape="circle" />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function TipTitik({ active, payload, satuanX, indikator }: { active?: boolean; payload?: { payload?: Partial<Titik> & { x?: number } }[]; satuanX: string; indikator: Indikator }) {
  if (!active || !payload?.length) return null;
  const t = payload.find((p) => p.payload?.r)?.payload;
  if (!t?.r) {
    const x = payload[0]?.payload?.x;
    return x === undefined ? null : <div className="rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-pop">{`${angka(x, satuanX === "cm" ? 1 : 0)} ${satuanX}`}</div>;
  }
  const r = t.r;
  const h = r.indikator[indikator];
  return (
    <div className="space-y-1 rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-pop">
      <p className="font-semibold text-fg">{fmtTanggal(r.tanggal)} · {teksUmur(r.umur_bulan)}</p>
      <p className="text-muted">
        {LABEL_INDIKATOR[indikator]}: <span className="font-semibold text-fg">{angka(t.y ?? 0, 2)} {SATUAN[indikator]}</span>
        {indikator === "bb_tb" && ` pada ${angka(t.x ?? 0, 1)} cm`}
      </p>
      {h && <p className="text-muted">z {teksZ(h.z)}{h.kategori ? ` · ${h.kategori.label}` : ""}</p>}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Tabel riwayat
// -----------------------------------------------------------------------------
function TabelPengukuran({ rows, bolehTulis, onUbah, onHapus }: { rows: Pengukuran[]; bolehTulis: boolean; onUbah: (r: Pengukuran) => void; onHapus: (r: Pengukuran) => void }) {
  if (!rows.length) return <EmptyState title="Belum ada pengukuran" description="Catat BB, PB/TB, lingkar kepala, dan LiLA — z-skor & status gizi dihitung otomatis." />;
  return (
    <div className="scrollbar-thin overflow-x-auto">
      <table className="w-full min-w-[720px] text-sm">
        <caption className="sr-only">Riwayat pengukuran antropometri</caption>
        <thead>
          <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted">
            <th className="px-2 py-2">Tanggal</th>
            <th className="px-2 py-2">Umur</th>
            <th className="px-2 py-2 text-right">BB</th>
            <th className="px-2 py-2 text-right">PB/TB</th>
            <th className="px-2 py-2 text-right">LK</th>
            <th className="px-2 py-2 text-right">LiLA</th>
            <th className="px-2 py-2">Z-skor & kategori</th>
            {bolehTulis && <th className="px-2 py-2" aria-label="Aksi" />}
          </tr>
        </thead>
        <tbody>
          {[...rows].reverse().map((r) => (
            <tr key={r.id} className="border-b border-border align-top">
              <td className="whitespace-nowrap px-2 py-2">{fmtTanggal(r.tanggal)}</td>
              <td className="whitespace-nowrap px-2 py-2">{teksUmur(r.umur_bulan)}</td>
              <td className="px-2 py-2 text-right tabular-nums">{r.bb_kg !== null ? `${angka(r.bb_kg, 2)} kg` : "–"}</td>
              <td className="px-2 py-2 text-right tabular-nums">
                {r.pb_tb_cm !== null ? `${angka(r.pb_tb_cm, 1)} cm` : "–"}
                {r.cara_ukur && <span className="block text-xs text-muted">{r.cara_ukur === "TERLENTANG" ? "terlentang" : "berdiri"}{r.pb_tb_koreksi_cm !== null && Number(r.pb_tb_koreksi_cm) !== Number(r.pb_tb_cm) ? ` → ${angka(r.pb_tb_koreksi_cm, 1)}` : ""}</span>}
              </td>
              <td className="px-2 py-2 text-right tabular-nums">{r.lk_cm !== null ? `${angka(r.lk_cm, 1)} cm` : "–"}</td>
              <td className="px-2 py-2 text-right tabular-nums">{r.lila_cm !== null ? `${angka(r.lila_cm, 1)} cm` : "–"}</td>
              <td className="px-2 py-2">
                <div className="flex flex-wrap gap-1">
                  {(["bb_u", "tb_u", "bb_tb", "imt_u", "lk_u", "lila_u"] as Indikator[]).map((k) => <BadgeZ key={k} label={LABEL_INDIKATOR[k]} h={r.indikator[k]} />)}
                  {Boolean(r.edema) && <Badge tone="danger">Edema</Badge>}
                </div>
                {r.catatan && <p className="mt-1 text-xs text-muted">{r.catatan}</p>}
              </td>
              {bolehTulis && (
                <td className="whitespace-nowrap px-2 py-2 text-right">
                  <Button size="xs" variant="ghost" icon={<Pencil />} aria-label={`Ubah pengukuran ${fmtTanggal(r.tanggal)}`} onClick={() => onUbah(r)} />
                  <Button size="xs" variant="danger-ghost" icon={<Trash2 />} aria-label={`Hapus pengukuran ${fmtTanggal(r.tanggal)}`} onClick={() => onHapus(r)} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Form ukur dengan z-skor langsung
// -----------------------------------------------------------------------------
type Nilai = number | "";
const BATAS = {
  bb_kg: { min: 0.3, max: 250, desimal: 2, label: "BB" },
  pb_tb_cm: { min: 25, max: 230, desimal: 1, label: "PB/TB" },
  lk_cm: { min: 20, max: 70, desimal: 1, label: "LK" },
  lila_cm: { min: 5, max: 50, desimal: 1, label: "LiLA" },
} as const;
type KunciAngka = keyof typeof BATAS;

function galat(v: Nilai, b: (typeof BATAS)[KunciAngka]) {
  if (v === "") return undefined;
  if (Number.isNaN(v)) return "Bukan angka yang valid";
  if (Math.abs(Math.round(v * 10 ** b.desimal) - v * 10 ** b.desimal) > 1e-6) return `Maksimal ${b.desimal} angka di belakang koma`;
  if (v < b.min || v > b.max) return `Rentang ${b.min.toLocaleString("id-ID")}–${b.max.toLocaleString("id-ID")}`;
  return undefined;
}
const hariIniLokal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const kirim = (v: Nilai) => (v === "" || Number.isNaN(v) ? null : v);

function FormPengukuran({ pasienId, kunjunganId, ukur, saranCara, onClose }: { pasienId: number; kunjunganId: number | null; ukur: Pengukuran | null; saranCara: CaraUkur | null; onClose: () => void }) {
  const [tgl, setTgl] = useState(ukur?.tanggal ?? hariIniLokal());
  const [f, setF] = useState<Record<KunciAngka, Nilai>>({ bb_kg: ukur?.bb_kg ?? "", pb_tb_cm: ukur?.pb_tb_cm ?? "", lk_cm: ukur?.lk_cm ?? "", lila_cm: ukur?.lila_cm ?? "" });
  const [cara, setCara] = useState<CaraUkur | null>(ukur?.cara_ukur ?? saranCara);
  const [edema, setEdema] = useState(Boolean(ukur?.edema));
  const [catatan, setCatatan] = useState(ukur?.catatan ?? "");
  const [errServer, setErrServer] = useState<Record<string, string>>({});
  const [coba, setCoba] = useState(false);
  const hari = hariIniLokal();

  const err = useMemo(() => {
    const e: Record<string, string | undefined> = {
      tanggal: !/^\d{4}-\d{2}-\d{2}$/.test(tgl) ? "Tanggal ukur wajib diisi (HH/BB/TTTT)" : tgl > hari ? "Tanggal tidak boleh melebihi hari ini" : undefined,
      bb_kg: galat(f.bb_kg, BATAS.bb_kg),
      pb_tb_cm: galat(f.pb_tb_cm, BATAS.pb_tb_cm),
      lk_cm: galat(f.lk_cm, BATAS.lk_cm),
      lila_cm: galat(f.lila_cm, BATAS.lila_cm),
      cara_ukur: f.pb_tb_cm !== "" && !cara ? "Pilih cara ukur" : undefined,
      catatan: catatan.length > 500 ? "Maksimal 500 karakter" : undefined,
    };
    if ((Object.keys(BATAS) as KunciAngka[]).every((k) => f[k] === "")) e.bb_kg = "Isi minimal satu hasil ukur";
    return Object.fromEntries(Object.entries(e).filter(([, v]) => v)) as Record<string, string>;
  }, [tgl, f, cara, catatan, hari]);
  const g = (k: string) => (coba ? err[k] : undefined) ?? errServer[k];

  const isi: IsiUkur = { bb_kg: kirim(f.bb_kg), pb_tb_cm: kirim(f.pb_tb_cm), cara_ukur: f.pb_tb_cm === "" ? null : cara, lk_cm: kirim(f.lk_cm), lila_cm: kirim(f.lila_cm), edema };
  const validAngka = !["bb_kg", "pb_tb_cm", "lk_cm", "lila_cm", "cara_ukur", "tanggal"].some((k) => err[k] && k !== "bb_kg") && !(err.bb_kg && err.bb_kg !== "Isi minimal satu hasil ukur");
  const pra = usePratinjauZ(pasienId, tgl, isi, validAngka);
  const simpan = useTkMutation(pasienId, () => {
    const body = { ...isi, tanggal: tgl, catatan: catatan.trim() || null, ...(ukur ? {} : { pasien_id: pasienId, kunjungan_id: kunjunganId }) };
    return ukur ? api.patch<Pengukuran>(`/tumbuh-kembang/pengukuran/${ukur.id}`, body) : api.post<Pengukuran>("/tumbuh-kembang/pengukuran", body);
  });

  const submit = async () => {
    setCoba(true);
    if (Object.keys(err).length) return;
    try {
      await simpan.mutateAsync();
      toast.success(ukur ? "Pengukuran diperbarui" : "Pengukuran tersimpan — z-skor dihitung otomatis");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErrServer });
    }
  };

  const setAngka = (k: KunciAngka) => (v: Nilai) => {
    setF((p) => ({ ...p, [k]: v }));
    setErrServer((p) => ({ ...p, [k]: "" }));
  };

  return (
    <Modal
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={ukur ? `Ubah pengukuran ${fmtTanggal(ukur.tanggal)}` : "Catat pengukuran antropometri"}
      description="Z-skor & kategori status gizi dihitung server dari tabel LMS WHO (Permenkes 2/2020). PB diukur terlentang (< 24 bln), TB berdiri (≥ 24 bln); bila berbeda dikoreksi ±0,7 cm."
      dismissable={false}
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={simpan.isPending}>Simpan</Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid cols={2}>
          <Field label="Tanggal ukur" required error={g("tanggal")}>
            <TanggalInput value={tgl} onChange={(v) => setTgl(v)} max={hari} />
          </Field>
          <Field label="Berat badan" error={g("bb_kg")} hint="kg, maks. 2 desimal">
            <AngkaInput value={f.bb_kg} onChange={setAngka("bb_kg")} trailing="kg" />
          </Field>
          <Field label="Panjang/tinggi badan" error={g("pb_tb_cm")} hint="cm, 1 desimal">
            <AngkaInput value={f.pb_tb_cm} onChange={setAngka("pb_tb_cm")} trailing="cm" />
          </Field>
          <Field label="Cara ukur" required={f.pb_tb_cm !== ""} error={g("cara_ukur")} hint={saranCara ? `Disarankan: ${saranCara === "TERLENTANG" ? "terlentang (PB)" : "berdiri (TB)"}` : undefined}>
            <div className="flex h-10 items-center gap-4">
              <Radio name="cara-ukur" checked={cara === "TERLENTANG"} onChange={() => setCara("TERLENTANG")} label="Terlentang (PB)" />
              <Radio name="cara-ukur" checked={cara === "BERDIRI"} onChange={() => setCara("BERDIRI")} label="Berdiri (TB)" />
            </div>
          </Field>
          <Field label="Lingkar kepala" error={g("lk_cm")} hint="cm (0–60 bln)">
            <AngkaInput value={f.lk_cm} onChange={setAngka("lk_cm")} trailing="cm" />
          </Field>
          <Field label="Lingkar lengan atas (LiLA)" error={g("lila_cm")} hint="cm (gizi buruk < 11,5 cm, 6–59 bln)">
            <AngkaInput value={f.lila_cm} onChange={setAngka("lila_cm")} trailing="cm" />
          </Field>
        </FormGrid>
        <Checkbox checked={edema} onChange={(e) => setEdema(e.target.checked)} label="Edema bilateral (pitting) — z-skor berbasis berat tidak dihitung, status gizi buruk" />
        <Field label="Catatan" error={g("catatan")}>
          <Textarea rows={2} value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={500} />
        </Field>
        <PratinjauZ data={pra.data} loading={pra.isFetching} error={pra.error} />
      </div>
    </Modal>
  );
}

function PratinjauZ({ data, loading, error }: { data: HasilHitung | undefined; loading: boolean; error: unknown }) {
  return (
    <section aria-live="polite" className="rounded-xl border border-border bg-surface-2/50 p-3 text-sm">
      <p className="mb-2 flex items-center gap-2 font-semibold">
        Hasil z-skor {data?.standar && <span className="text-xs font-normal text-muted">({data.standar === "WHO2006" ? "WHO 2006, 0–60 bln" : "WHO 2007, 5–19 th"} · umur {teksUmur(data.umur_bulan)})</span>}
        {loading && <Spinner className="size-4" />}
      </p>
      {error ? (
        <p className="text-danger">{errorMessage(error)}</p>
      ) : !data ? (
        <p className="text-muted">Isi hasil ukur untuk melihat z-skor & kategori.</p>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {(["bb_u", "tb_u", "bb_tb", "imt_u", "lk_u", "lila_u"] as Indikator[]).map((k) => <BadgeZ key={k} label={LABEL_INDIKATOR[k]} h={data.indikator[k]} />)}
            {data.imt !== null && <Badge tone="neutral">IMT {angka(data.imt, 2)}</Badge>}
            {data.koreksi_cm !== 0 && <Badge tone="info">PB/TB dipakai {angka(data.pb_tb_koreksi_cm ?? 0, 1)} cm</Badge>}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {data.status.gizi_buruk && <Badge tone="danger">Gizi buruk</Badge>}
            {data.status.stunting && <Badge tone="danger">Stunting</Badge>}
            {data.status.wasting && !data.status.gizi_buruk && <Badge tone="warning">Wasting / kurus</Badge>}
            {data.status.underweight && <Badge tone="warning">Underweight</Badge>}
            {data.status.gizi_lebih && <Badge tone="warning">Gizi lebih / obesitas</Badge>}
          </div>
          {data.peringatan.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-warning">
              {data.peringatan.map((p) => <li key={p}>{p}</li>)}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
