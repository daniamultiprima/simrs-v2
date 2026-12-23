"use client";

/**
 * DASHBOARD DIREKSI (BI) — KPI manajemen dari data mart harian (/api/v1/bi). Backlog P2-11.
 *  - Filter periode satu baris di atas (preset + tanggal kustom), berlaku untuk semua panel.
 *  - Ubin KPI: kunjungan, indikator rawat inap (rumus RL SIRS 6.3), keuangan (hanya bila izin laporan.keuangan).
 *  - Grafik lazy (charts-lazy.tsx, recharts dimuat paralel dengan data); satu sumbu per grafik — kunjungan,
 *    BOR, dan pendapatan sengaja grafik TERPISAH (skala berbeda, tanpa sumbu ganda). Palet seri = palet
 *    tervalidasi dashboard (RJ slot 1, IGD slot 2, RI slot 3), tabel tersedia untuk setiap grafik.
 *  - Drill-down per ruang / penjamin / DPJP / grup INA-CBG-iDRG, umur piutang, kepatuhan regulasi.
 */
import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Activity, BedDouble, CircleAlert, CircleCheck, CircleHelp, Download, HandCoins, RefreshCw, Table2, UserPlus, Users, Wallet } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { exportExcel, type ExcelColumn } from "@/lib/export-excel";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { TanggalInput } from "@/components/ui/standar-input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable, type Column } from "@/components/ui/data-table";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Meter } from "@/features/dashboard/charts-dasar";
import { HBarChart, preloadCharts, TrendChart } from "@/features/dashboard/charts-lazy";
import { useKepatuhan, usePiutang, useRincian, useRingkasan, useTren, type BarisRincian, type Dimensi, type IndikatorKepatuhan, type JenisRincian, type Periode, type TitikTren } from "./api";

// ---------------------------------------------------------------- periode
type Preset = "bulan-ini" | "bulan-lalu" | "3-bulan" | "tahun-ini" | "kustom";
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function rentangPreset(p: Preset): Periode {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  if (p === "bulan-lalu") return { dari: ymd(new Date(y, m - 1, 1)), sampai: ymd(new Date(y, m, 0)) };
  if (p === "3-bulan") return { dari: ymd(new Date(y, m - 2, 1)), sampai: toInputDate() };
  if (p === "tahun-ini") return { dari: `${y}-01-01`, sampai: toInputDate() };
  return { dari: ymd(new Date(y, m, 1)), sampai: toInputDate() };
}
const tglPendek = (s: string) => {
  const [, m, d] = s.split("-");
  return `${Number(d)}/${Number(m)}`;
};
const persen = (v: number | null | undefined, digit = 1) => (v == null ? "–" : `${angka(v, digit)}%`);
const desimal = (v: number | null | undefined, digit = 2) => (v == null ? "–" : angka(v, digit));

// ---------------------------------------------------------------- indikator RI
/** Rentang ideal (Juknis SIRS 6.3 / Depkes). BTO ideal per tahun 40–50 → diskalakan ke panjang periode. */
function idealRI(hari: number) {
  const skala = hari / 365;
  return {
    bor: { min: 60, max: 85, teks: "60–85%" },
    alos: { min: 6, max: 9, teks: "6–9 hari" },
    toi: { min: 1, max: 3, teks: "1–3 hari" },
    bto: { min: 40 * skala, max: 50 * skala, teks: hari >= 360 ? "40–50 kali/tahun" : `±${angka(40 * skala, 1)}–${angka(50 * skala, 1)} kali (40–50/tahun)` },
    ndr: { min: 0, max: 25, teks: "< 25‰" },
    gdr: { min: 0, max: 45, teks: "< 45‰" },
  } as const;
}

function StatusIdeal({ nilai, min, max }: { nilai: number | null; min: number; max: number }) {
  if (nilai == null) return <span className="inline-flex items-center gap-1 text-xs text-subtle"><CircleHelp className="size-3.5" /> Belum ada data</span>;
  return nilai >= min && nilai <= max ? (
    <Badge tone="success"><CircleCheck className="size-3" /> Dalam rentang ideal</Badge>
  ) : (
    <Badge tone="warning"><CircleAlert className="size-3" /> Di luar rentang ideal</Badge>
  );
}

function TabelData({ judul, kolom, baris }: { judul: string; kolom: { key: string; label: string; f?: (v: unknown) => string }[]; baris: Record<string, unknown>[] }) {
  return (
    <details className="mt-3 text-sm">
      <summary className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-muted hover:text-fg">
        <Table2 className="size-3.5" /> Lihat sebagai tabel
      </summary>
      <div className="scrollbar-thin mt-2 max-h-72 overflow-auto">
        <table className="w-full text-xs" aria-label={judul}>
          <thead>
            <tr className="text-muted">
              {kolom.map((k, i) => (
                <th key={k.key} className={i ? "py-1 text-right" : "py-1 text-left"}>{k.label}</th>
              ))}
            </tr>
          </thead>
          <tbody className="tabular">
            {baris.map((b, r) => (
              <tr key={r} className="border-t border-border">
                {kolom.map((k, i) => (
                  <td key={k.key} className={i ? "py-1 text-right" : "py-1"}>{k.f ? k.f(b[k.key]) : String(b[k.key] ?? "–")}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

// ---------------------------------------------------------------- definisi drill-down
const DIMENSI_LABEL: Record<Dimensi, string> = { UNIT: "Ruang / unit", PENJAMIN: "Penjamin", DPJP: "DPJP", GRUP: "Grup INA-CBG / iDRG" };
type DefKolom = { key: string; label: string; format?: "angka" | "rupiah" | "persen" | "desimal" };
const RINCIAN: Record<JenisRincian, { label: string; dimensi: Dimensi[]; uang: boolean; kolom: DefKolom[]; grafik: string; grafikLabel: string; format?: "rupiah" }> = {
  kunjungan: {
    label: "Kunjungan",
    dimensi: ["UNIT", "PENJAMIN", "DPJP"],
    uang: false,
    kolom: [{ key: "RJ", label: "RJ" }, { key: "IGD", label: "IGD" }, { key: "RI", label: "RI (admisi)" }, { key: "total", label: "Total" }],
    grafik: "total",
    grafikLabel: "Total kunjungan",
  },
  rawat_inap: {
    label: "Rawat inap",
    dimensi: ["UNIT", "PENJAMIN", "DPJP"],
    uang: false,
    kolom: [
      { key: "tt", label: "TT", format: "desimal" },
      { key: "hari_perawatan", label: "Hari perawatan" },
      { key: "pasien_keluar", label: "Keluar (H+M)" },
      { key: "lama_dirawat", label: "Lama dirawat" },
      { key: "mati", label: "Mati" },
      { key: "bor", label: "BOR", format: "persen" },
      { key: "alos", label: "ALOS", format: "desimal" },
      { key: "toi", label: "TOI", format: "desimal" },
      { key: "bto", label: "BTO", format: "desimal" },
      { key: "ndr", label: "NDR ‰", format: "desimal" },
      { key: "gdr", label: "GDR ‰", format: "desimal" },
    ],
    grafik: "pasien_keluar",
    grafikLabel: "Pasien keluar",
  },
  pendapatan: {
    label: "Pendapatan",
    dimensi: ["UNIT", "PENJAMIN", "DPJP"],
    uang: true,
    kolom: [{ key: "transaksi", label: "Item tagihan" }, { key: "nilai", label: "Pendapatan (bruto)", format: "rupiah" }],
    grafik: "nilai",
    grafikLabel: "Pendapatan",
    format: "rupiah",
  },
  penerimaan: {
    label: "Penerimaan kas",
    dimensi: ["PENJAMIN"],
    uang: true,
    kolom: [{ key: "transaksi", label: "Transaksi" }, { key: "nilai", label: "Penerimaan", format: "rupiah" }],
    grafik: "nilai",
    grafikLabel: "Penerimaan",
    format: "rupiah",
  },
  klaim: {
    label: "Klaim & case-mix",
    dimensi: ["GRUP", "DPJP"],
    uang: true,
    kolom: [
      { key: "klaim", label: "Klaim" },
      { key: "tarif_rs", label: "Tarif RS", format: "rupiah" },
      { key: "tarif_klaim", label: "Tarif klaim", format: "rupiah" },
      { key: "margin", label: "Margin", format: "rupiah" },
      { key: "margin_persen", label: "Margin %", format: "persen" },
      { key: "indeks_cmi_proksi", label: "Indeks CMI (proksi)", format: "desimal" },
    ],
    grafik: "tarif_klaim",
    grafikLabel: "Tarif klaim",
    format: "rupiah",
  },
};
const fmt = (f: DefKolom["format"], v: unknown) => {
  if (v == null || v === "") return "–";
  const n = Number(v);
  return f === "rupiah" ? rupiah(n) : f === "persen" ? persen(n) : f === "desimal" ? desimal(n) : angka(n);
};
const excelFormat = (f: DefKolom["format"]): ExcelColumn["format"] => (f === "rupiah" ? "rupiah" : "number");

function PanelRincian({ periode, jenis, aktif, onRows }: { periode: Periode; jenis: JenisRincian; aktif: boolean; onRows: (j: JenisRincian, d: Dimensi, rows: BarisRincian[]) => void }) {
  const def = RINCIAN[jenis];
  const [dimensi, setDimensi] = useState<Dimensi>(def.dimensi[0]);
  const q = useRincian(periode, jenis, dimensi, aktif);
  useEffect(() => {
    if (q.data) onRows(jenis, dimensi, q.data.rows);
  }, [q.data, jenis, dimensi, onRows]);
  const top = (q.data?.rows ?? []).filter((r) => Number(r[def.grafik] ?? 0) > 0).slice(0, 10);
  const kolom: Column<BarisRincian>[] = [
    { key: "nama", header: DIMENSI_LABEL[dimensi], className: "font-semibold" },
    ...def.kolom.map((k) => ({ key: k.key, header: k.label, align: "right" as const, cell: (r: BarisRincian) => <span className="tabular">{fmt(k.format, r[k.key])}</span> })),
  ];
  return (
    <div className="space-y-4">
      {def.dimensi.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 px-4">
          <span className="text-sm text-muted">Rinci per</span>
          <Select value={dimensi} onChange={(e) => setDimensi(e.target.value as Dimensi)} className="w-56" options={def.dimensi.map((d) => ({ value: d, label: DIMENSI_LABEL[d] }))} aria-label="Dimensi rincian" />
        </div>
      )}
      {top.length > 0 && (
        <div className="px-4">
          <p className="mb-2 text-xs font-semibold text-muted">10 teratas — {def.grafikLabel.toLowerCase()}</p>
          <HBarChart data={top} label="nama" value={def.grafik} valueFormat={def.format === "rupiah" ? rupiah : angka} labelWidth={200} />
        </div>
      )}
      <DataTable<BarisRincian>
        rows={q.data?.rows}
        loading={q.isLoading}
        error={q.error ? errorMessage(q.error) : null}
        onRetry={() => q.refetch()}
        rowKey={(r) => `${r.id}-${r.kode}`}
        empty={<EmptyState title="Belum ada data pada periode ini" description="Data mart dihitung otomatis tiap 15 menit; gunakan Hitung ulang bila baru mengoreksi data lama." />}
        columns={kolom}
      />
      {jenis === "klaim" && (
        <p className="px-4 pb-4 text-xs text-muted">
          Indeks CMI (proksi) = rerata tarif klaim grup ÷ rerata tarif klaim RS 12 bulan terakhir. Bobot relatif resmi INA-CBG/iDRG tidak tersedia di SIMRS, jadi angka ini adalah pendekatan
          untuk membandingkan antar grup &amp; DPJP. Margin = tarif klaim − tarif RS (tagihan).
        </p>
      )}
      {jenis === "rawat_inap" && dimensi !== "UNIT" && <p className="px-4 pb-4 text-xs text-muted">BOR/TOI/BTO hanya bermakna per ruang (butuh jumlah TT); per {DIMENSI_LABEL[dimensi]} ditampilkan ALOS, NDR &amp; GDR.</p>}
    </div>
  );
}

function PanelPiutang({ aktif }: { aktif: boolean }) {
  const q = usePiutang(aktif);
  if (q.error) return <ErrorState message={errorMessage(q.error)} onRetry={q.refetch} />;
  const d = q.data;
  return (
    <div className="space-y-4">
      {d && d.total.total > 0 && (
        <div className="px-4">
          <p className="mb-2 text-xs font-semibold text-muted">Sisa piutang menurut umur (per {tanggal(d.per_tanggal)})</p>
          <HBarChart data={d.kelompok.map((k) => ({ nama: k.label, nilai: d.total[k.key] ?? 0 }))} label="nama" value="nilai" valueFormat={rupiah} labelWidth={110} />
        </div>
      )}
      <DataTable
        rows={d?.rows}
        loading={q.isLoading}
        rowKey={(r) => `${r.porsi}-${r.penjamin_id ?? 0}`}
        empty={<EmptyState title="Tidak ada piutang terbuka" />}
        columns={[
          { key: "nama", header: "Penjamin / porsi", className: "font-semibold" },
          { key: "dokumen", header: "Dokumen", align: "right", cell: (r) => angka(r.dokumen) },
          ...(d?.kelompok ?? []).map((k) => ({ key: k.key, header: k.label, align: "right" as const, cell: (r: UmurBaris) => <span className="tabular">{rupiah(Number(r[k.key] ?? 0))}</span> })),
          { key: "total", header: "Total", align: "right", cell: (r) => <span className="tabular font-bold">{rupiah(r.total)}</span> },
        ]}
      />
    </div>
  );
}
type UmurBaris = NonNullable<ReturnType<typeof usePiutang>["data"]>["rows"][number];

function PanelKepatuhan({ periode, aktif }: { periode: Periode; aktif: boolean }) {
  const q = useKepatuhan(periode, aktif);
  if (q.error) return <ErrorState message={errorMessage(q.error)} onRetry={q.refetch} />;
  if (q.isLoading || !q.data) return <Skeleton className="mx-4 h-48" />;
  return (
    <ul className="divide-y divide-border px-4 pb-2">
      {q.data.map((k: IndikatorKepatuhan) => (
        <li key={k.kode} className="grid gap-3 py-3 sm:grid-cols-[1fr_220px] sm:items-center">
          <div className="min-w-0">
            <p className="font-semibold">{k.nama}</p>
            <p className="text-xs text-muted">{k.dasar}{k.catatan ? ` · ${k.catatan}` : ""}</p>
          </div>
          {k.tersedia ? (
            <div>
              <Meter value={k.pembilang ?? 0} max={k.penyebut ?? 0} label={k.penyebut ? `${angka(k.pembilang)} / ${angka(k.penyebut)}` : "Belum ada data"} tone={k.tercapai === false ? "warning" : "primary"} />
              <div className="mt-1.5">
                {k.tercapai == null ? (
                  <span className="inline-flex items-center gap-1 text-xs text-subtle"><CircleHelp className="size-3.5" /> Tidak ada data periode ini</span>
                ) : k.tercapai ? (
                  <Badge tone="success"><CircleCheck className="size-3" /> Memenuhi target {k.target}%</Badge>
                ) : (
                  <Badge tone="warning"><CircleAlert className="size-3" /> {persen(k.persen)} dari target {k.target}%</Badge>
                )}
              </div>
            </div>
          ) : (
            <span className="inline-flex items-center gap-1 text-xs text-subtle"><CircleHelp className="size-3.5" /> {k.catatan ?? "Belum tersedia"}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- halaman
export function DireksiPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const bolehUang = can("laporan.keuangan");
  const [preset, setPreset] = useState<Preset>("bulan-ini");
  const [periode, setPeriode] = useState<Periode>(() => rentangPreset("bulan-ini"));
  const [draf, setDraf] = useState<Periode>(periode);
  const [tab, setTab] = useState<string>("kunjungan");
  const [hitung, setHitung] = useState(false);
  const [drill, setDrill] = useState<Record<string, { dimensi: Dimensi; rows: BarisRincian[] }>>({});

  const ringkas = useRingkasan(periode);
  const tren = useTren(periode);
  // Modul grafik diunduh paralel dengan data, bukan setelahnya.
  useEffect(() => preloadCharts(), []);

  const ubahPreset = (p: Preset) => {
    setPreset(p);
    if (p !== "kustom") {
      const r = rentangPreset(p);
      setPeriode(r);
      setDraf(r);
    }
  };
  const terapkanKustom = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draf.dari) || !/^\d{4}-\d{2}-\d{2}$/.test(draf.sampai)) return toast.error("Isi tanggal awal & akhir dengan benar");
    if (draf.sampai < draf.dari) return toast.error("Tanggal akhir sebelum tanggal awal");
    setPeriode(draf);
  };

  const onRows = useMemo(() => (j: JenisRincian, d: Dimensi, rows: BarisRincian[]) => setDrill((s) => (s[j]?.rows === rows ? s : { ...s, [j]: { dimensi: d, rows } })), []);

  const hitungUlang = async () => {
    setHitung(true);
    try {
      const sampai = periode.sampai > toInputDate() ? toInputDate() : periode.sampai;
      const r = await api.post<{ status: string; baris: number; durasi_ms: number }>("/bi/hitung-ulang", { dari: periode.dari, sampai });
      if (r.status === "DILEWATI") toast.info("Perhitungan lain sedang berjalan — coba lagi sebentar lagi");
      else toast.success(`Data mart diperbarui (${angka(r.baris)} baris, ${angka(r.durasi_ms / 1000, 1)} detik)`);
      await qc.invalidateQueries({ queryKey: ["bi"] });
    } catch (e) {
      toastGagal(e);
    } finally {
      setHitung(false);
    }
  };

  const d = ringkas.data;
  const ideal = idealRI(d?.periode.hari ?? 30);
  const ri = d?.rawat_inap;

  const unduh = () => {
    if (!d) return;
    const kpi: Record<string, unknown>[] = [
      { kpi: "Kunjungan total", nilai: d.kunjungan.total },
      { kpi: "Kunjungan rawat jalan", nilai: d.kunjungan.RJ },
      { kpi: "Kunjungan gawat darurat", nilai: d.kunjungan.IGD },
      { kpi: "Admisi rawat inap", nilai: d.kunjungan.RI },
      { kpi: "Pasien baru", nilai: d.kunjungan.pasien_baru },
      { kpi: "Pasien keluar RI (hidup+mati)", nilai: d.rawat_inap.pasien_keluar },
      { kpi: "Hari perawatan", nilai: d.rawat_inap.hari_perawatan },
      { kpi: "BOR (%)", nilai: d.rawat_inap.bor },
      { kpi: "ALOS (hari)", nilai: d.rawat_inap.alos },
      { kpi: "TOI (hari)", nilai: d.rawat_inap.toi },
      { kpi: "BTO (kali)", nilai: d.rawat_inap.bto },
      { kpi: "NDR (‰)", nilai: d.rawat_inap.ndr },
      { kpi: "GDR (‰)", nilai: d.rawat_inap.gdr },
      ...(d.keuangan
        ? [
            { kpi: "Pendapatan bruto (Rp)", nilai: d.keuangan.pendapatan },
            { kpi: "Penerimaan kas (Rp)", nilai: d.keuangan.penerimaan },
            { kpi: "Klaim ber-tarif grouper", nilai: d.keuangan.klaim.jumlah },
            { kpi: "Tarif RS klaim (Rp)", nilai: d.keuangan.klaim.tarif_rs },
            { kpi: "Tarif klaim (Rp)", nilai: d.keuangan.klaim.tarif_klaim },
            { kpi: "Margin klaim (Rp)", nilai: d.keuangan.klaim.margin },
            { kpi: "Margin klaim (%)", nilai: d.keuangan.klaim.margin_persen },
            { kpi: "Indeks CMI (proksi)", nilai: d.keuangan.klaim.indeks_cmi_proksi },
          ]
        : []),
    ];
    const sub = `Periode ${tanggal(periode.dari)} s.d. ${tanggal(periode.sampai)}`;
    const sheets = [
      { name: "KPI", title: "Dashboard Direksi — KPI", subtitle: sub, columns: [{ header: "KPI", key: "kpi", width: 36 }, { header: "Nilai", key: "nilai", format: "number" as const, width: 18 }], rows: kpi, tanpaTotal: true },
      {
        name: "Tren harian",
        title: "Tren harian",
        subtitle: sub,
        columns: [
          { header: "Tanggal", key: "tanggal", format: "date" as const },
          { header: "RJ", key: "RJ", format: "number" as const },
          { header: "IGD", key: "IGD", format: "number" as const },
          { header: "RI", key: "RI", format: "number" as const },
          { header: "BOR (%)", key: "bor", format: "number" as const },
          ...(d.keuangan ? [{ header: "Pendapatan", key: "pendapatan", format: "rupiah" as const }, { header: "Penerimaan", key: "penerimaan", format: "rupiah" as const }] : []),
        ],
        rows: (tren.data ?? []) as Record<string, unknown>[],
      },
      ...Object.entries(drill).map(([j, v]) => {
        const def = RINCIAN[j as JenisRincian];
        return {
          name: `${def.label} per ${DIMENSI_LABEL[v.dimensi]}`.slice(0, 31),
          title: `${def.label} per ${DIMENSI_LABEL[v.dimensi]}`,
          subtitle: sub,
          columns: [{ header: DIMENSI_LABEL[v.dimensi], key: "nama", width: 36 }, ...def.kolom.map((k) => ({ header: k.label, key: k.key, format: excelFormat(k.format) }))],
          rows: v.rows as Record<string, unknown>[],
          tanpaTotal: j === "rawat_inap" || j === "klaim",
        };
      }),
    ];
    exportExcel({ filename: `dashboard-direksi-${periode.dari}_${periode.sampai}`, kode: "dashboard-direksi", sheets }).catch((e) => toast.error(errorMessage(e)));
  };

  const trenData = (tren.data ?? []) as TitikTren[];
  const tabs = [
    { value: "kunjungan", label: "Kunjungan" },
    { value: "rawat_inap", label: "Rawat inap" },
    ...(bolehUang ? [{ value: "pendapatan", label: "Pendapatan" }, { value: "penerimaan", label: "Penerimaan" }, { value: "klaim", label: "Klaim & CMI" }, { value: "piutang", label: "Umur piutang" }] : []),
    { value: "kepatuhan", label: "Kepatuhan regulasi" },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard Direksi"
        description="KPI pelayanan, efisiensi tempat tidur, keuangan & case-mix, umur piutang, dan kepatuhan regulasi — dari data mart harian."
        actions={
          <div className="flex flex-wrap gap-2">
            {can("bi.kelola") && (
              <Button variant="outline" size="sm" icon={<RefreshCw />} loading={hitung} onClick={hitungUlang}>
                Hitung ulang
              </Button>
            )}
            <Button variant="outline" size="sm" icon={<Download />} onClick={unduh} disabled={!d}>
              Excel
            </Button>
          </div>
        }
      />

      {/* Filter: satu baris, berlaku untuk semua panel */}
      <Card className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs font-semibold text-muted">
          Periode
          <Select
            value={preset}
            onChange={(e) => ubahPreset(e.target.value as Preset)}
            className="w-48"
            options={[
              { value: "bulan-ini", label: "Bulan ini" },
              { value: "bulan-lalu", label: "Bulan lalu" },
              { value: "3-bulan", label: "3 bulan terakhir" },
              { value: "tahun-ini", label: "Tahun ini" },
              { value: "kustom", label: "Tanggal kustom" },
            ]}
          />
        </label>
        {preset === "kustom" && (
          <>
            <label className="grid gap-1 text-xs font-semibold text-muted">
              Dari
              <TanggalInput value={draf.dari} onChange={(v) => setDraf((s) => ({ ...s, dari: v }))} className="w-40" aria-label="Tanggal awal" />
            </label>
            <label className="grid gap-1 text-xs font-semibold text-muted">
              Sampai
              <TanggalInput value={draf.sampai} onChange={(v) => setDraf((s) => ({ ...s, sampai: v }))} className="w-40" aria-label="Tanggal akhir" />
            </label>
            <Button size="sm" onClick={terapkanKustom}>Terapkan</Button>
          </>
        )}
        <p className="ml-auto text-xs text-muted">
          {tanggal(periode.dari)} – {tanggal(periode.sampai)}
          {d?.data_mart ? ` · data dihitung ${tanggalJam(d.data_mart.dihitung_at)}` : " · data mart belum dihitung"}
        </p>
      </Card>

      {ringkas.error ? (
        <Card>
          <ErrorState message={errorMessage(ringkas.error)} onRetry={ringkas.refetch} />
        </Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {!d ? (
              Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[104px] rounded-2xl" />)
            ) : (
              <>
                <StatCard label="Kunjungan" value={angka(d.kunjungan.total)} hint={`RJ ${angka(d.kunjungan.RJ)} · IGD ${angka(d.kunjungan.IGD)} · admisi RI ${angka(d.kunjungan.RI)}`} icon={<Users />} />
                <StatCard label="Pasien baru" value={angka(d.kunjungan.pasien_baru)} hint="Pertama kali terdaftar di RS" icon={<UserPlus />} tone="info" />
                {d.keuangan ? (
                  <>
                    <StatCard label="Pendapatan (bruto)" value={rupiah(d.keuangan.pendapatan)} hint={`Penerimaan kas ${rupiah(d.keuangan.penerimaan)}`} icon={<Wallet />} tone="success" />
                    <StatCard
                      label="Margin klaim INA-CBG/iDRG"
                      value={rupiah(d.keuangan.klaim.margin)}
                      hint={`${persen(d.keuangan.klaim.margin_persen)} dari tarif RS · ${angka(d.keuangan.klaim.jumlah)} klaim · indeks CMI ${desimal(d.keuangan.klaim.indeks_cmi_proksi)}`}
                      icon={<HandCoins />}
                      tone={d.keuangan.klaim.margin < 0 ? "warning" : "accent"}
                    />
                  </>
                ) : (
                  <>
                    <StatCard label="Pasien keluar rawat inap" value={angka(d.rawat_inap.pasien_keluar)} hint={`${angka(d.rawat_inap.mati)} meninggal`} icon={<BedDouble />} tone="success" />
                    <StatCard label="Hari perawatan" value={angka(d.rawat_inap.hari_perawatan)} hint={`TT rerata ${desimal(d.rawat_inap.tt_rerata, 1)}`} icon={<Activity />} tone="accent" />
                  </>
                )}
              </>
            )}
          </div>

          <Card>
            <CardHeader title="Indikator efisiensi rawat inap" description="Rumus RL 3.1 SIRS 6.3 (sensus harian per segmen tempat tidur) — sama dengan menu Pelaporan RL untuk periode yang sama." />
            {!ri ? (
              <Skeleton className="h-28" />
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
                {(
                  [
                    ["bor", "BOR", persen(ri.bor)],
                    ["alos", "ALOS", ri.alos == null ? "–" : `${desimal(ri.alos, 1)} hari`],
                    ["toi", "TOI", ri.toi == null ? "–" : `${desimal(ri.toi, 1)} hari`],
                    ["bto", "BTO", ri.bto == null ? "–" : `${desimal(ri.bto, 1)} kali`],
                    ["ndr", "NDR", ri.ndr == null ? "–" : `${desimal(ri.ndr, 1)}‰`],
                    ["gdr", "GDR", ri.gdr == null ? "–" : `${desimal(ri.gdr, 1)}‰`],
                  ] as const
                ).map(([k, label, teks]) => (
                  <div key={k} className="rounded-xl border border-border p-3">
                    <p className="text-xs font-medium text-muted">{label}</p>
                    <p className="tabular text-xl font-extrabold">{teks}</p>
                    <p className="mb-1.5 text-[11px] text-subtle">Ideal {ideal[k].teks}</p>
                    <StatusIdeal nilai={ri[k]} min={ideal[k].min} max={ideal[k].max} />
                  </div>
                ))}
              </div>
            )}
            {ri && (
              <p className="mt-3 text-xs text-muted">
                {angka(ri.pasien_keluar)} pasien keluar ({angka(ri.mati)} meninggal, {angka(ri.mati48)} ≥ 48 jam) · {angka(ri.hari_perawatan)} hari perawatan · {angka(ri.lama_dirawat)} hari lama dirawat · TT rerata {desimal(ri.tt_rerata, 1)} ·{" "}
                {angka(ri.hari_terhitung)} hari terhitung
              </p>
            )}
          </Card>

          <div className={bolehUang ? "grid gap-6 xl:grid-cols-2" : "grid gap-6"}>
            <Card>
              <CardHeader title="Tren kunjungan harian" description="Kunjungan per hari menurut jenis pelayanan (RI = admisi)" />
              {tren.data ? (
                <>
                  <TrendChart
                    data={trenData}
                    x="tanggal"
                    xFormat={tglPendek}
                    series={[
                      { key: "RJ", label: "Rawat jalan" },
                      { key: "IGD", label: "Gawat darurat" },
                      { key: "RI", label: "Rawat inap" },
                    ]}
                  />
                  <TabelData judul="Tren kunjungan harian" baris={trenData} kolom={[{ key: "tanggal", label: "Tanggal", f: (v) => tglPendek(String(v)) }, { key: "RJ", label: "RJ" }, { key: "IGD", label: "IGD" }, { key: "RI", label: "RI" }]} />
                </>
              ) : (
                <Skeleton className="h-[288px]" />
              )}
            </Card>
            {bolehUang && (
              <Card>
                <CardHeader title="Pendapatan harian (bruto)" description="Nilai item tagihan per tanggal layanan (akrual)" />
                {tren.data ? (
                  <>
                    <TrendChart data={trenData} x="tanggal" xFormat={tglPendek} series={[{ key: "pendapatan", label: "Pendapatan" }]} valueFormat={(n) => (n >= 1_000_000 ? `${angka(n / 1_000_000, 1)} jt` : angka(n))} />
                    <TabelData judul="Pendapatan harian" baris={trenData} kolom={[{ key: "tanggal", label: "Tanggal", f: (v) => tglPendek(String(v)) }, { key: "pendapatan", label: "Pendapatan", f: (v) => rupiah(Number(v ?? 0)) }, { key: "penerimaan", label: "Penerimaan kas", f: (v) => rupiah(Number(v ?? 0)) }]} />
                  </>
                ) : (
                  <Skeleton className="h-[272px]" />
                )}
              </Card>
            )}
          </div>

          <Card>
            <CardHeader title="BOR harian" description="Hari perawatan ÷ tempat tidur tersedia per hari × 100" />
            {tren.data ? (
              <>
                <TrendChart data={trenData.map((t) => ({ ...t, bor: t.bor ?? 0 }))} x="tanggal" xFormat={tglPendek} series={[{ key: "bor", label: "BOR" }]} height={200} valueFormat={(n) => `${angka(n, 1)}%`} />
                <TabelData judul="BOR harian" baris={trenData} kolom={[{ key: "tanggal", label: "Tanggal", f: (v) => tglPendek(String(v)) }, { key: "bor", label: "BOR", f: (v) => persen(v == null ? null : Number(v)) }]} />
              </>
            ) : (
              <Skeleton className="h-[212px]" />
            )}
          </Card>

          <Card padded={false}>
            <div className="px-4 pt-4">
              <CardHeader title="Rincian (drill-down)" description="Per ruang, penjamin, DPJP, atau grup INA-CBG/iDRG. Angka rupiah hanya untuk pemegang izin laporan keuangan." className="mb-0" />
            </div>
            <Tabs value={tab} onValueChange={setTab} items={tabs} className="px-4">
              {(["kunjungan", "rawat_inap", "pendapatan", "penerimaan", "klaim"] as JenisRincian[])
                .filter((j) => !RINCIAN[j].uang || bolehUang)
                .map((j) => (
                  <TabPanel key={j} value={j} className="-mx-4">
                    <PanelRincian periode={periode} jenis={j} aktif={tab === j} onRows={onRows} />
                  </TabPanel>
                ))}
              {bolehUang && (
                <TabPanel value="piutang" className="-mx-4">
                  <PanelPiutang aktif={tab === "piutang"} />
                </TabPanel>
              )}
              <TabPanel value="kepatuhan" className="-mx-4">
                <PanelKepatuhan periode={periode} aktif={tab === "kepatuhan"} />
              </TabPanel>
            </Tabs>
          </Card>
        </>
      )}
    </div>
  );
}
