"use client";

/**
 * WAKTU TUNGGU PELAYANAN OBAT (N2-25) — capaian SPM farmasi (Kepmenkes 129/2008):
 * non-racikan ≤ 30 menit, racikan ≤ 60 menit, dihitung dari resep diterima farmasi (atau selesai poli)
 * sampai obat diserahkan. Dipisah per jenis & per depo/tanggal/bulan, + daftar resep yang melebihi standar.
 */
import { useQuery } from "@tanstack/react-query";
import { Clock, FlaskRound, Pill, Target } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { angka, tanggalJam, toInputDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/data-table";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { JENIS_RESEP_LABEL, useDepoOptions, type BlokWaktuTunggu, type CapaianWaktuTunggu } from "./api";

const awalBulan = () => {
  const d = new Date();
  return toInputDate(new Date(d.getFullYear(), d.getMonth(), 1));
};

function Capaian({ b, judul }: { b: BlokWaktuTunggu; judul: string }) {
  const p = b.persen_memenuhi;
  const tone = p == null ? "bg-surface-2" : p >= 90 ? "bg-success" : p >= 75 ? "bg-warning" : "bg-danger";
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-sm font-semibold">{judul} <span className="font-normal text-muted">(≤ {b.standar_menit} menit)</span></p>
        <p className="tabular text-sm font-bold">{p == null ? "–" : `${angka(p, 1)}%`}</p>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-surface-2" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p ?? 0} aria-label={`Capaian ${judul}`}>
        <div className={cn("h-full rounded-full", tone)} style={{ width: `${Math.min(100, p ?? 0)}%` }} />
      </div>
      <p className="text-xs text-muted">
        {b.jumlah ? `${b.memenuhi} dari ${b.jumlah} resep memenuhi · rata-rata ${angka(b.rata_menit, 1)} menit · terlama ${angka(b.maks_menit, 1)} menit` : "Belum ada resep diserahkan pada periode ini"}
      </p>
      {b.jumlah > 0 && (
        <p className="text-xs text-subtle">
          Tahap rata-rata: tunggu telaah {angka(b.rata_tunggu_telaah, 1)}′ · penyiapan {angka(b.rata_penyiapan, 1)}′ · tunggu diambil {angka(b.rata_tunggu_ambil, 1)}′
        </p>
      )}
    </div>
  );
}

export function WaktuTungguObatPage() {
  const depos = useDepoOptions();
  const [s, set] = useUrlState({ dari: awalBulan(), sampai: toInputDate(), jenis: "RAWAT_JALAN", depo_id: "", group: "depo" });
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["farmasi", "waktu-tunggu", s],
    queryFn: ({ signal }) =>
      api.get<CapaianWaktuTunggu>("/farmasi/waktu-tunggu", { dari: s.dari, sampai: s.sampai, jenis: s.jenis, depo_id: s.depo_id || undefined, group: s.group }, signal),
  });

  return (
    <>
      <PageHeader title="Waktu Tunggu Obat" description="Capaian standar pelayanan minimal farmasi: obat jadi ≤ 30 menit, obat racikan ≤ 60 menit (Kepmenkes 129/2008)." />
      <Card className="mb-5">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs font-semibold text-muted">
            Dari
            <Input type="date" className="mt-1 w-40" value={s.dari} onChange={(e) => set({ dari: e.target.value })} />
          </label>
          <label className="text-xs font-semibold text-muted">
            Sampai
            <Input type="date" className="mt-1 w-40" value={s.sampai} onChange={(e) => set({ sampai: e.target.value })} />
          </label>
          <label className="text-xs font-semibold text-muted">
            Jenis resep
            <Select className="mt-1 w-48" value={s.jenis} onChange={(e) => set({ jenis: e.target.value })} options={[...Object.entries(JENIS_RESEP_LABEL).map(([value, label]) => ({ value, label })), { value: "SEMUA", label: "Semua jenis" }]} />
          </label>
          <label className="text-xs font-semibold text-muted">
            Depo
            <Select className="mt-1 w-56" value={s.depo_id} onChange={(e) => set({ depo_id: e.target.value })} options={[{ value: "", label: "Semua depo saya" }, ...(depos.data ?? []).map((d) => ({ value: String(d.value), label: d.label }))]} />
          </label>
          <label className="text-xs font-semibold text-muted">
            Kelompokkan
            <Select className="mt-1 w-40" value={s.group} onChange={(e) => set({ group: e.target.value })} options={[{ value: "depo", label: "Per depo" }, { value: "tanggal", label: "Per tanggal" }, { value: "bulan", label: "Per bulan" }]} />
          </label>
        </div>
      </Card>

      {isLoading ? (
        <Spinner />
      ) : error || !data ? (
        <ErrorState message={errorMessage(error)} onRetry={refetch} />
      ) : (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Resep diserahkan" value={data.total.jumlah} icon={<Pill />} />
            <StatCard label="Memenuhi standar" value={data.total.persen_memenuhi == null ? "–" : `${angka(data.total.persen_memenuhi, 1)}%`} icon={<Target />} tone={(data.total.persen_memenuhi ?? 0) >= 90 ? "success" : "warning"} />
            <StatCard label="Rata-rata non-racikan" value={data.non_racikan.rata_menit == null ? "–" : `${angka(data.non_racikan.rata_menit, 1)}′`} hint="standar ≤ 30 menit" icon={<Clock />} tone="info" />
            <StatCard label="Rata-rata racikan" value={data.racikan.rata_menit == null ? "–" : `${angka(data.racikan.rata_menit, 1)}′`} hint="standar ≤ 60 menit" icon={<FlaskRound />} tone="accent" />
          </div>

          <Card>
            <CardHeader title="Capaian per jenis resep" description={`${data.dasar}. Periode ${data.periode.dari} s.d. ${data.periode.sampai}.`} />
            <div className="grid gap-6 md:grid-cols-2">
              <Capaian b={data.non_racikan} judul="Non-racikan (obat jadi)" />
              <Capaian b={data.racikan} judul="Racikan" />
            </div>
          </Card>

          <Card padded={false}>
            <div className="border-b border-border p-4">
              <h2 className="font-bold">Rincian {s.group === "depo" ? "per depo" : s.group === "bulan" ? "per bulan" : "per tanggal"}</h2>
            </div>
            <DataTable
              rows={data.per_grup}
              rowKey={(r) => r.grup}
              empty={<EmptyState title="Belum ada data" />}
              columns={[
                { key: "grup", header: s.group === "depo" ? "Depo" : "Periode", cell: (r) => <span className="font-semibold">{r.grup}</span> },
                { key: "nr", header: "Non-racikan", cell: (r) => (r.non_racikan.jumlah ? `${r.non_racikan.memenuhi}/${r.non_racikan.jumlah} (${angka(r.non_racikan.persen_memenuhi, 1)}%)` : "–") },
                { key: "nr_rata", header: "Rata-rata NR", align: "right", hideOnMobile: true, cell: (r) => (r.non_racikan.jumlah ? `${angka(r.non_racikan.rata_menit, 1)}′` : "–") },
                { key: "r", header: "Racikan", cell: (r) => (r.racikan.jumlah ? `${r.racikan.memenuhi}/${r.racikan.jumlah} (${angka(r.racikan.persen_memenuhi, 1)}%)` : "–") },
                { key: "r_rata", header: "Rata-rata R", align: "right", hideOnMobile: true, cell: (r) => (r.racikan.jumlah ? `${angka(r.racikan.rata_menit, 1)}′` : "–") },
              ]}
            />
          </Card>

          <Card padded={false}>
            <div className="border-b border-border p-4">
              <h2 className="font-bold">Resep melebihi standar (20 terlama)</h2>
            </div>
            {data.melebihi_standar.length === 0 ? (
              <Alert tone="success" className="m-4">Tidak ada resep yang melebihi standar pada periode ini.</Alert>
            ) : (
              <DataTable
                rows={data.melebihi_standar}
                rowKey={(r) => r.id}
                columns={[
                  { key: "no", header: "No. Resep", cell: (r) => <span className="font-semibold">{r.no_resep}</span> },
                  { key: "jenis", header: "Jenis", cell: (r) => (r.racikan ? <Badge tone="accent">Racikan</Badge> : <Badge>Non-racikan</Badge>) },
                  { key: "depo", header: "Depo", hideOnMobile: true, cell: (r) => r.depo_nama },
                  { key: "serah", header: "Diserahkan", hideOnMobile: true, cell: (r) => tanggalJam(r.waktu_serah) },
                  { key: "menit", header: "Menit", align: "right", cell: (r) => <span className="tabular font-bold text-danger">{angka(r.menit, 1)}</span> },
                ]}
              />
            )}
          </Card>
        </div>
      )}
    </>
  );
}
