"use client";

/**
 * KINERJA IGD — waktu tanggap (door-to-triage, door-to-doctor), lama tinggal (LOS) & boarding.
 *   SPM IGD: kontak dokter ≤ 5 menit sejak tiba (Kepmenkes 129/Menkes/SK/II/2008).
 *   LOS ≤ 6 jam & boarding ≤ 2 jam = ambang bawaan kebijakan RS (dapat diubah di filter).
 * Data per periode waktu TIBA (maks. 92 hari). Klik pasien → rincian waktu & koreksi.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BedDouble, Clock, Filter, Printer, Siren, Stethoscope, Timer, Users } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { angka, tanggal, tanggalJam, tanggalSingkat } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Checkbox } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field } from "@/components/ui/field";
import { Badge, TriaseBadge, TRIASE_LEVEL } from "@/components/ui/badge";
import { SearchInput } from "@/components/ui/search-input";
import { Alert, ErrorState, Skeleton } from "@/components/ui/feedback";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Drawer } from "@/components/ui/modal";
import { ExportMenu } from "@/components/shared/export-menu";
import { GayaKertas } from "@/components/print/format-dokumen";
import { TrendChart } from "@/features/dashboard/charts-lazy";
import { durasi, persen, useKinerjaIgd, type KinerjaIgd, type RingkasIgd, type WaktuIgd } from "./api";
import { DurasiBadge, WaktuIgdPanel } from "./waktu-igd-panel";

const DEFAULT = { dari: "", sampai: "", unit_id: "", ambang_dokter: "5", ambang_los_jam: "6", ambang_boarding_jam: "2" };

export function KinerjaIgdPage() {
  const [url, setUrl] = useUrlState(DEFAULT);
  const { data, isLoading, error, refetch, isFetching } = useKinerjaIgd(url);
  const unit = useQuery({ queryKey: ["master", "unit-options", "IGD"], queryFn: () => api.get<{ value: number; label: string }[]>("/master/unit/options", { jenis: "IGD" }), staleTime: 10 * 60_000 });
  const [detail, setDetail] = useState<WaktuIgd | null>(null);
  const [q, setQ] = useState("");
  const [lewatSaja, setLewatSaja] = useState(false);

  const a = data?.ambang ?? { dokter_menit: 5, los_jam: 6, boarding_jam: 2 };
  const lewat = (r: WaktuIgd) =>
    (r.door_to_doctor ?? 0) > a.dokter_menit || (r.los ?? r.los_berjalan ?? 0) > a.los_jam * 60 || (r.boarding ?? r.boarding_berjalan ?? 0) > a.boarding_jam * 60;
  const cari = q.trim().toLowerCase();
  const daftar = (data?.daftar ?? []).filter(
    (r) => (!cari || [r.pasien_nama, r.no_rm, r.no_registrasi].some((x) => String(x ?? "").toLowerCase().includes(cari))) && (!lewatSaja || lewat(r)),
  );

  const kolom: Column<WaktuIgd>[] = [
    { key: "tiba", header: "Tiba", cell: (r) => <span className="tabular whitespace-nowrap">{tanggalJam(r.waktu_tiba ?? r.waktu_daftar)}</span> },
    {
      key: "pasien",
      header: "Pasien",
      cell: (r) => (
        <div className="min-w-0">
          <p className="font-semibold">{r.pasien_nama}</p>
          <p className="text-xs text-muted">
            {r.no_rm ? `RM ${r.no_rm} · ` : ""}
            {r.no_registrasi} · {r.unit_nama}
          </p>
        </div>
      ),
    },
    { key: "triase", header: "Triase", cell: (r) => (r.triase_level ? <TriaseBadge level={r.triase_level} /> : <span className="text-subtle">-</span>) },
    { key: "d2t", header: "Door-to-triage", align: "right", hideOnMobile: true, cell: (r) => <DurasiBadge menit={r.door_to_triage} /> },
    {
      key: "d2d",
      header: "Door-to-doctor",
      align: "right",
      cell: (r) => (
        <span title={r.sumber_dokter === "MULAI_LAYANI" ? "Dari waktu Mulai Layani (kontak dokter belum dicatat)" : undefined}>
          <DurasiBadge menit={r.door_to_doctor} batas={a.dokter_menit} />
          {r.sumber_dokter === "MULAI_LAYANI" && <span className="ml-1 text-xs text-warning">*</span>}
        </span>
      ),
    },
    { key: "los", header: "LOS", align: "right", cell: (r) => <DurasiBadge menit={r.los} berjalan={r.los_berjalan} batas={a.los_jam * 60} /> },
    { key: "boarding", header: "Boarding", align: "right", hideOnMobile: true, cell: (r) => <DurasiBadge menit={r.boarding} berjalan={r.boarding_berjalan} batas={a.boarding_jam * 60} /> },
    {
      key: "keluar",
      header: "Keluar",
      hideOnMobile: true,
      cell: (r) =>
        r.status === "SELESAI" ? (
          <span className="text-sm">{r.cara_pulang ? r.cara_pulang.replace(/_/g, " ").toLowerCase() : "selesai"}</span>
        ) : (
          <Badge tone="info">Masih di IGD</Badge>
        ),
    },
  ];

  const sheets = () => {
    if (!data) return [];
    const ringkasBaris = (label: string, r: RingkasIgd) => ({
      kelompok: label,
      jumlah: r.jumlah,
      d2t_median: r.door_to_triage.median,
      d2d_median: r.door_to_doctor.median,
      d2d_p90: r.door_to_doctor.p90,
      d2d_patuh: r.door_to_doctor.persen_patuh,
      los_median: r.los.median,
      los_p90: r.los.p90,
      los_patuh: r.los.persen_patuh,
      boarding_median: r.boarding.median,
      boarding_patuh: r.boarding.persen_patuh,
      dirawat: r.dirawat,
      meninggal: r.meninggal,
      doa: r.doa,
    });
    const kolRingkas = [
      { key: "kelompok", header: "Kelompok" },
      { key: "jumlah", header: "Jumlah", format: "number" as const },
      { key: "d2t_median", header: "Door-to-triage median (mnt)", format: "number" as const },
      { key: "d2d_median", header: "Door-to-doctor median (mnt)", format: "number" as const },
      { key: "d2d_p90", header: "Door-to-doctor P90 (mnt)", format: "number" as const },
      { key: "d2d_patuh", header: `% ≤ ${a.dokter_menit} mnt`, format: "number" as const },
      { key: "los_median", header: "LOS median (mnt)", format: "number" as const },
      { key: "los_p90", header: "LOS P90 (mnt)", format: "number" as const },
      { key: "los_patuh", header: `% LOS ≤ ${a.los_jam} jam`, format: "number" as const },
      { key: "boarding_median", header: "Boarding median (mnt)", format: "number" as const },
      { key: "boarding_patuh", header: `% boarding ≤ ${a.boarding_jam} jam`, format: "number" as const },
      { key: "dirawat", header: "Dirawat", format: "number" as const },
      { key: "meninggal", header: "Meninggal", format: "number" as const },
      { key: "doa", header: "DOA", format: "number" as const },
    ];
    const sub = `Periode ${tanggal(data.periode.dari)} – ${tanggal(data.periode.sampai)}`;
    return [
      {
        name: "Ringkasan",
        title: "Kinerja IGD — ringkasan & per level triase",
        subtitle: sub,
        tanpaTotal: true,
        columns: kolRingkas,
        rows: [ringkasBaris("Semua", data.ringkasan), ...data.per_triase.map((t) => ringkasBaris(t.level ? `Triase ${t.level} — ${TRIASE_LEVEL[t.level]?.label ?? ""}` : "Tanpa triase", t))],
      },
      { name: "Per hari", title: "Kinerja IGD per hari", subtitle: sub, tanpaTotal: true, columns: kolRingkas.map((k) => (k.key === "kelompok" ? { ...k, header: "Tanggal" } : k)), rows: data.per_hari.map((h) => ringkasBaris(h.tanggal, h)) },
      {
        name: "Daftar pasien",
        title: "Waktu tanggap & LOS per pasien IGD",
        subtitle: sub,
        tanpaTotal: true,
        columns: [
          { key: "no_registrasi", header: "No. registrasi" },
          { key: "no_rm", header: "No. RM" },
          { key: "pasien_nama", header: "Nama" },
          { key: "unit_nama", header: "Unit" },
          { key: "tiba", header: "Tiba" },
          { key: "triase_level", header: "Triase", format: "number" as const },
          { key: "door_to_triage", header: "Door-to-triage (mnt)", format: "number" as const },
          { key: "door_to_doctor", header: "Door-to-doctor (mnt)", format: "number" as const },
          { key: "sumber_dokter", header: "Sumber waktu dokter" },
          { key: "los", header: "LOS (mnt)", format: "number" as const },
          { key: "boarding", header: "Boarding (mnt)", format: "number" as const },
          { key: "cara_pulang", header: "Cara keluar" },
        ],
        rows: data.daftar.map((r) => ({ ...r, tiba: r.waktu_tiba ?? r.waktu_daftar, sumber_dokter: r.sumber_dokter === "DOKTER" ? "Kontak dokter" : r.sumber_dokter === "MULAI_LAYANI" ? "Mulai layani" : "" })),
      },
    ];
  };

  return (
    <>
      <GayaKertas kode="igd-kinerja" />
      <PageHeader
        title="Kinerja IGD"
        description="Waktu tanggap, lama tinggal (LOS) & boarding pasien gawat darurat."
        actions={
          <div className="flex gap-2 print:hidden">
            <ExportMenu modul="igd-kinerja" sheets={sheets} disabled={!data} />
            <Button variant="outline" size="sm" icon={<Printer />} onClick={() => window.print()} disabled={!data}>
              Cetak
            </Button>
          </div>
        }
      />
      <FilterKinerja key={JSON.stringify(url)} url={url} setUrl={setUrl} unitOptions={unit.data ?? []} memuat={isFetching} />
      {isLoading ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      ) : error ? (
        <ErrorState message={errorMessage(error)} error={error} onRetry={refetch} />
      ) : data ? (
        <>
          <p className="mb-3 text-sm text-muted">
            Periode tiba {tanggal(data.periode.dari)} – {tanggal(data.periode.sampai)} · ambang door-to-doctor {data.ambang.dokter_menit} menit, LOS {angka(data.ambang.los_jam, 1)} jam, boarding {angka(data.ambang.boarding_jam, 1)} jam
          </p>
          <Ringkasan data={data} />
          <div className="mb-5 grid gap-4 lg:grid-cols-2">
            <Card className="avoid-break">
              <CardHeader title="Kepatuhan per hari" description="Persentase pasien yang memenuhi ambang." />
              {data.per_hari.length ? (
                <TrendChart
                  data={data.per_hari.map((h) => ({ tanggal: h.tanggal, d2d: h.door_to_doctor.persen_patuh, los: h.los.persen_patuh, boarding: h.boarding.persen_patuh }))}
                  x="tanggal"
                  xFormat={(s) => tanggalSingkat(s)}
                  valueFormat={(n) => `${angka(n, 0)}%`}
                  series={[
                    { key: "d2d", label: "Door-to-doctor" },
                    { key: "los", label: "LOS" },
                    { key: "boarding", label: "Boarding" },
                  ]}
                  height={220}
                />
              ) : (
                <p className="py-8 text-center text-sm text-subtle">Belum ada data</p>
              )}
            </Card>
            <Card className="avoid-break">
              <CardHeader title="Kedatangan per jam" description="Jumlah pasien tiba menurut jam — dasar penjadwalan dokter & perawat jaga." />
              <KedatanganPerJam data={data.kedatangan_per_jam} />
            </Card>
          </div>
          <Card padded={false} className="avoid-break mb-5">
            <CardHeader className="p-4 pb-0" title="Per level triase" />
            <TabelTriase data={data} />
          </Card>
          <Card padded={false}>
            <div className="flex flex-wrap items-center gap-3 border-b border-border p-4 print:hidden">
              <p className="font-bold">Daftar pasien ({daftar.length})</p>
              <Checkbox checked={lewatSaja} onChange={(e) => setLewatSaja(e.target.checked)} label="Hanya yang melewati ambang" />
              <SearchInput value={q} onChange={setQ} placeholder="Cari nama / No. RM / No. registrasi" className="sm:ml-auto" />
            </div>
            <DataTable
              columns={kolom}
              rows={daftar}
              rowKey={(r) => r.id}
              onRowClick={setDetail}
              rowClassName={(r) => (lewat(r) ? "bg-danger-soft/30" : undefined)}
              empty="Tidak ada kunjungan IGD pada periode ini"
            />
            <p className="border-t border-border px-4 py-2 text-xs text-muted">
              * Door-to-doctor dihitung dari waktu &quot;Mulai layani&quot; karena kontak pertama dokter belum dicatat. Baris merah = melewati salah satu ambang.
            </p>
          </Card>
        </>
      ) : null}
      <Drawer
        open={Boolean(detail)}
        onOpenChange={(o) => !o && setDetail(null)}
        title={detail?.pasien_nama ?? "Waktu IGD"}
        description={detail ? `${detail.no_registrasi}${detail.no_rm ? ` · RM ${detail.no_rm}` : ""} · ${detail.unit_nama}` : undefined}
        footer={
          detail && (
            <Button variant="outline" size="sm" onClick={() => window.open(`/kunjungan/${detail.id}`, "_blank", "noopener")}>
              Buka rekam medis
            </Button>
          )
        }
      >
        {detail && <WaktuIgdPanel kid={detail.id} ambang={a} />}
      </Drawer>
    </>
  );
}

function FilterKinerja({
  url,
  setUrl,
  unitOptions,
  memuat,
}: {
  url: typeof DEFAULT;
  setUrl: (p: Partial<typeof DEFAULT>) => void;
  unitOptions: { value: number; label: string }[];
  memuat: boolean;
}) {
  const [f, setF] = useState({ ...url, ambang_dokter: Number(url.ambang_dokter) as number | "", ambang_los_jam: Number(url.ambang_los_jam) as number | "", ambang_boarding_jam: Number(url.ambang_boarding_jam) as number | "" });
  const [salah, setSalah] = useState<string | null>(null);
  const terapkan = () => {
    const ok = (v: number | "", min: number, max: number) => v !== "" && !Number.isNaN(v) && v >= min && v <= max;
    if (!ok(f.ambang_dokter, 1, 120)) return setSalah("Ambang door-to-doctor 1–120 menit");
    if (!ok(f.ambang_los_jam, 1, 72)) return setSalah("Ambang LOS 1–72 jam");
    if (!ok(f.ambang_boarding_jam, 0.5, 72)) return setSalah("Ambang boarding 0,5–72 jam");
    if (f.dari && f.sampai && f.sampai < f.dari) return setSalah("Tanggal akhir sebelum tanggal awal");
    if (f.dari && f.sampai && (new Date(f.sampai).getTime() - new Date(f.dari).getTime()) / 86_400_000 > 92) return setSalah("Rentang maksimal 92 hari");
    setSalah(null);
    setUrl({ dari: f.dari, sampai: f.sampai, unit_id: f.unit_id, ambang_dokter: String(f.ambang_dokter), ambang_los_jam: String(f.ambang_los_jam), ambang_boarding_jam: String(f.ambang_boarding_jam) });
  };
  return (
    <Card className="mb-5 print:hidden">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Field label="Tiba dari" hint="Kosong = 30 hari terakhir">
          <Input type="date" value={f.dari} onChange={(e) => setF({ ...f, dari: e.target.value })} />
        </Field>
        <Field label="Sampai">
          <Input type="date" value={f.sampai} onChange={(e) => setF({ ...f, sampai: e.target.value })} />
        </Field>
        <Field label="Unit IGD">
          <Select value={f.unit_id} onChange={(e) => setF({ ...f, unit_id: e.target.value })} options={[{ value: "", label: "Semua unit" }, ...unitOptions.map((u) => ({ value: String(u.value), label: u.label }))]} />
        </Field>
        <Field label="Door-to-doctor ≤">
          <AngkaInput bulat value={f.ambang_dokter} onChange={(v) => setF({ ...f, ambang_dokter: v })} trailing="mnt" />
        </Field>
        <Field label="LOS ≤">
          <AngkaInput value={f.ambang_los_jam} onChange={(v) => setF({ ...f, ambang_los_jam: v })} trailing="jam" />
        </Field>
        <Field label="Boarding ≤">
          <AngkaInput value={f.ambang_boarding_jam} onChange={(v) => setF({ ...f, ambang_boarding_jam: v })} trailing="jam" />
        </Field>
        <div className="flex items-end">
          <Button className="w-full" icon={<Filter />} loading={memuat} onClick={terapkan}>
            Tampilkan
          </Button>
        </div>
      </div>
      {salah && (
        <Alert tone="warning" className="mt-3">
          {salah}
        </Alert>
      )}
    </Card>
  );
}

function Ringkasan({ data }: { data: KinerjaIgd }) {
  const r = data.ringkasan;
  const a = data.ambang;
  const toneOf = (p: number | null, target = 80) => (p === null ? "primary" : p >= target ? "success" : p >= target / 2 ? "warning" : "danger");
  return (
    <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard label="Kunjungan IGD" value={r.jumlah} icon={<Users />} hint={`${r.dirawat} dirawat inap`} />
      <StatCard
        label={`Door-to-doctor ≤ ${a.dokter_menit} mnt`}
        value={persen(r.door_to_doctor.persen_patuh)}
        icon={<Stethoscope />}
        tone={toneOf(r.door_to_doctor.persen_patuh, 100)}
        hint={`Median ${durasi(r.door_to_doctor.median)} · P90 ${durasi(r.door_to_doctor.p90)} · n=${r.door_to_doctor.n}`}
      />
      <StatCard label="Door-to-triage (median)" value={durasi(r.door_to_triage.median)} icon={<Timer />} tone="info" hint={`P90 ${durasi(r.door_to_triage.p90)} · n=${r.door_to_triage.n}`} />
      <StatCard
        label={`LOS ≤ ${angka(a.los_jam, 1)} jam`}
        value={persen(r.los.persen_patuh)}
        icon={<Clock />}
        tone={toneOf(r.los.persen_patuh)}
        hint={`Median ${durasi(r.los.median)} · ${r.los.lebih_ambang} pasien melewati ambang`}
      />
      <StatCard
        label={`Boarding ≤ ${angka(a.boarding_jam, 1)} jam`}
        value={persen(r.boarding.persen_patuh)}
        icon={<BedDouble />}
        tone={toneOf(r.boarding.persen_patuh)}
        hint={`Median ${durasi(r.boarding.median)} · P90 ${durasi(r.boarding.p90)} · n=${r.boarding.n}`}
      />
      <StatCard label="Dirawat inap" value={r.dirawat} icon={<BedDouble />} tone="accent" hint={r.jumlah ? `${angka((r.dirawat / r.jumlah) * 100, 1)}% dari kunjungan` : undefined} />
      <StatCard label="Meninggal di IGD" value={r.meninggal} icon={<Siren />} tone="danger" />
      <StatCard label="DOA (meninggal saat tiba)" value={r.doa} tone="warning" />
    </div>
  );
}

function TabelTriase({ data }: { data: KinerjaIgd }) {
  const a = data.ambang;
  const baris = [{ label: "Semua", r: data.ringkasan, level: null as number | null, semua: true }, ...data.per_triase.map((t) => ({ label: "", r: t as RingkasIgd, level: t.level, semua: false }))];
  return (
    <div className="scrollbar-thin overflow-x-auto p-4">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-muted">
            <th className="py-1.5">Triase</th>
            <th className="text-right">Jumlah</th>
            <th className="text-right">Door-to-triage</th>
            <th className="text-right">Door-to-doctor (median / P90)</th>
            <th className="text-right">% ≤ {a.dokter_menit} mnt</th>
            <th className="text-right">LOS (median / P90)</th>
            <th className="text-right">% LOS ≤ {angka(a.los_jam, 1)} j</th>
            <th className="text-right">Boarding median</th>
            <th className="text-right">Dirawat</th>
            <th className="text-right">Meninggal</th>
          </tr>
        </thead>
        <tbody>
          {baris.map((b) => (
            <tr key={b.semua ? "semua" : String(b.level)} className={cn("border-t border-border", b.semua && "font-semibold")}>
              <td className="py-1.5">{b.semua ? "Semua" : b.level ? <TriaseBadge level={b.level} /> : <span className="text-muted">Tanpa triase</span>}</td>
              <td className="tabular text-right">{b.r.jumlah}</td>
              <td className="tabular text-right">{durasi(b.r.door_to_triage.median)}</td>
              <td className="tabular text-right whitespace-nowrap">
                {durasi(b.r.door_to_doctor.median)} / {durasi(b.r.door_to_doctor.p90)}
              </td>
              <td className="tabular text-right">{persen(b.r.door_to_doctor.persen_patuh)}</td>
              <td className="tabular text-right whitespace-nowrap">
                {durasi(b.r.los.median)} / {durasi(b.r.los.p90)}
              </td>
              <td className="tabular text-right">{persen(b.r.los.persen_patuh)}</td>
              <td className="tabular text-right">{durasi(b.r.boarding.median)}</td>
              <td className="tabular text-right">{b.r.dirawat}</td>
              <td className="tabular text-right">{b.r.meninggal}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function KedatanganPerJam({ data }: { data: number[] }) {
  const maks = Math.max(1, ...data);
  const total = data.reduce((s, x) => s + x, 0);
  if (!total) return <p className="py-8 text-center text-sm text-subtle">Belum ada data</p>;
  return (
    <div>
      <div className="flex h-40 items-end gap-0.5" role="img" aria-label="Grafik kedatangan pasien per jam">
        {data.map((n, j) => (
          <div key={j} className="flex h-full flex-1 flex-col justify-end" title={`${String(j).padStart(2, "0")}.00–${String(j).padStart(2, "0")}.59: ${n} pasien`}>
            {n > 0 && <span className="tabular mb-0.5 text-center text-[10px] font-semibold text-fg">{n}</span>}
            <div className="rounded-t bg-primary-600" style={{ height: `${(n / maks) * 85}%`, minHeight: n ? 2 : 0 }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-0.5 text-[10px] text-muted">
        {data.map((_, j) => (
          <span key={j} className="flex-1 text-center">
            {j % 3 === 0 ? String(j).padStart(2, "0") : ""}
          </span>
        ))}
      </div>
    </div>
  );
}
