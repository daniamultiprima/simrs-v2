"use client";

/**
 * LAPORAN KLASIFIKASI ROBSON & DECISION-TO-INCISION SC (/kia/robson).
 *   - Tabel Robson format WHO (Robson Classification Implementation Manual 2017): ukuran grup, angka SC
 *     per grup, kontribusi absolut & relatif terhadap angka SC RS. Alat mutu WHO — bukan kewajiban
 *     regulasi Indonesia.
 *   - Kepatuhan decision-to-incision per kategori SC (target kategori 1 ≤ 30 menit — PONEK,
 *     KMK HK.01.07/MENKES/560/2025) + daftar SC kategori 1 yang melebihi target / waktunya tidak lengkap.
 * Sumber data: Ringkasan Persalinan di RME → KIA & KB (tanggal = waktu bayi lahir).
 */
import Link from "next/link";
import { toast } from "sonner";
import { Download } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { downloadFromApi } from "@/lib/download";
import { angka } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { useLaporanRobson, type BarisRobson, type LaporanRobson } from "./api";

const persen = (v: number | null | undefined) => (v === null || v === undefined ? "-" : `${angka(v, 1)}%`);
type Baris = BarisRobson & { anak?: boolean };

export function RobsonPage() {
  const [s, setS] = useUrlState({ dari: "", sampai: "" });
  const q = useLaporanRobson(s.dari, s.sampai);
  const L = q.data;
  const ekspor = async () => {
    try {
      await downloadFromApi("/kia-obstetri/robson", { format: "csv", dari: s.dari || undefined, sampai: s.sampai || undefined }, "laporan-robson.csv");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const baris: Baris[] = L ? L.robson.grup.flatMap((g) => [g, ...(g.sub ?? []).map((x) => ({ ...x, anak: true }))]) : [];

  return (
    <>
      <PageHeader
        title="Robson & Persalinan (SC)"
        description="Klasifikasi Robson (alat mutu WHO) untuk memantau angka sectio caesarea per kelompok, dan kepatuhan waktu keputusan → insisi SC."
        breadcrumb="Mutu & Keselamatan"
        actions={<Button variant="outline" icon={<Download />} onClick={ekspor}>Ekspor CSV</Button>}
      />
      <Alert tone="info" className="mb-4">
        Data dari <b>Ringkasan Persalinan</b> (RME → KIA &amp; KB) berdasarkan tanggal bayi lahir. Klasifikasi Robson adalah alat mutu WHO (Robson Classification Implementation Manual, 2017) —
        bukan kewajiban regulasi. Target decision-to-incision SC kategori 1 ≤ 30 menit mengikuti pedoman PONEK (KMK HK.01.07/MENKES/560/2025).
      </Alert>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Input type="date" className="w-40" value={s.dari || L?.periode.dari || ""} onChange={(e) => setS({ dari: e.target.value })} aria-label="Tanggal lahir dari" />
        <Input type="date" className="w-40" value={s.sampai || L?.periode.sampai || ""} onChange={(e) => setS({ sampai: e.target.value })} aria-label="Tanggal lahir sampai" />
        {L && <p className="text-xs text-muted">{angka(L.jumlah_catatan)} catatan persalinan pada periode ini</p>}
      </div>
      {L && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Persalinan terklasifikasi" value={angka(L.robson.total)} hint={L.robson.tidak_terklasifikasi ? `${angka(L.robson.tidak_terklasifikasi)} belum lengkap` : "semua lengkap"} />
          <StatCard label="Sectio caesarea" value={angka(L.robson.total_sc)} tone="info" />
          <StatCard label="Angka SC" value={persen(L.robson.angka_sc_pct)} tone="warning" />
          <StatCard label="SC kategori 1 ≤ target" value={persen(L.ddi[0]?.kepatuhan_pct)} hint={L.ddi[0] ? `${L.ddi[0].patuh ?? 0} dari ${L.ddi[0].n_lengkap} (waktu lengkap)` : undefined} tone={L.ddi[0]?.kepatuhan_pct === null || (L.ddi[0]?.kepatuhan_pct ?? 0) >= 100 ? "success" : "danger"} />
        </div>
      )}
      <Card padded={false} className="mb-6">
        <div className="border-b border-border p-4">
          <CardHeader className="mb-0" title="Tabel Robson" description="Ukuran relatif = grup ÷ semua persalinan · Kontribusi absolut = SC grup ÷ semua persalinan · Kontribusi relatif = SC grup ÷ semua SC." />
        </div>
        <DataTable<Baris>
          rows={baris}
          loading={q.isLoading}
          error={q.error ? errorMessage(q.error) : null}
          onRetry={q.refetch}
          rowKey={(r) => r.grup}
          rowClassName={(r) => cn(r.anak && "text-muted")}
          columns={[
            { key: "grup", header: "Grup", cell: (r) => <span className={cn("font-semibold tabular-nums", r.anak && "pl-4 font-normal")}>{r.grup}</span> },
            { key: "label", header: "Kelompok", cell: (r) => <span className={cn(r.anak && "pl-4")}>{r.label}</span> },
            { key: "n", header: "Persalinan", cell: (r) => angka(r.n), align: "right" },
            { key: "sc", header: "SC", cell: (r) => angka(r.sc), align: "right" },
            { key: "uk", header: "Ukuran relatif", cell: (r) => persen(r.ukuran_relatif_pct), align: "right", hideOnMobile: true },
            { key: "rate", header: "Angka SC grup", cell: (r) => persen(r.angka_sc_pct), align: "right" },
            { key: "abs", header: "Kontribusi absolut", cell: (r) => persen(r.kontribusi_absolut_pct), align: "right", hideOnMobile: true },
            { key: "rel", header: "Kontribusi relatif", cell: (r) => persen(r.kontribusi_relatif_pct), align: "right" },
          ]}
        />
      </Card>
      {L && <DdiCard L={L} />}
    </>
  );
}

function DdiCard({ L }: { L: LaporanRobson }) {
  return (
    <Card padded={false}>
      <div className="border-b border-border p-4">
        <CardHeader className="mb-0" title="Decision-to-incision SC" description="Interval waktu keputusan SC → insisi kulit per kategori urgensi. Hanya kategori dengan target yang dihitung kepatuhannya." />
      </div>
      <DataTable
        rows={L.ddi}
        rowKey={(r) => r.kategori}
        columns={[
          { key: "kat", header: "Kategori", cell: (r) => r.label },
          { key: "n", header: "SC", cell: (r) => angka(r.n), align: "right" },
          { key: "lengkap", header: "Waktu lengkap", cell: (r) => angka(r.n_lengkap), align: "right", hideOnMobile: true },
          { key: "median", header: "Median", cell: (r) => (r.median_menit === null ? "-" : `${angka(r.median_menit, 1)} mnt`), align: "right" },
          { key: "maks", header: "Maks", cell: (r) => (r.maks_menit === null ? "-" : `${angka(r.maks_menit)} mnt`), align: "right", hideOnMobile: true },
          { key: "target", header: "Target", cell: (r) => (r.target_menit === null ? "-" : `≤ ${r.target_menit} mnt`), align: "right" },
          { key: "patuh", header: "Kepatuhan", cell: (r) => (r.kepatuhan_pct === null ? "-" : `${persen(r.kepatuhan_pct)} (${r.patuh}/${r.n_lengkap})`), align: "right" },
        ]}
      />
      {L.ddi_tidak_sesuai.length > 0 && (
        <div className="border-t border-border p-4 text-sm">
          <p className="mb-2 font-semibold">SC melebihi target atau waktunya tidak lengkap (telaah kasus)</p>
          <ul className="space-y-1">
            {L.ddi_tidak_sesuai.map((x) => (
              <li key={x.kunjungan_id}>
                <Link href={`/kunjungan/${x.kunjungan_id}`} className="font-semibold text-primary-700 hover:underline dark:text-primary-300">{x.no_registrasi}</Link>
                {" · "}kategori {x.kategori} · {x.menit === null ? "waktu keputusan/insisi belum lengkap" : `${x.menit} menit (target ≤ ${x.target})`}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
