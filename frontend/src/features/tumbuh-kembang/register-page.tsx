"use client";

/**
 * REGISTER TUMBUH KEMBANG — anak dengan risiko stunting / wasting / underweight / gizi buruk / gizi lebih per periode,
 * dari pengukuran antropometri dengan z-skor WHO otomatis (backend GET /tumbuh-kembang/register, CSV untuk pelaporan).
 * Melengkapi Register Gizi Buruk & Stunting (modul gizi, z-skor diisi manual).
 */
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Download, LineChart } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage, type ApiMeta } from "@/lib/api";
import { downloadFromApi } from "@/lib/download";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal as fmtTanggal } from "@/lib/format";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, FormGrid } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { TanggalInput } from "@/components/ui/standar-input";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { teksUmur, teksZ } from "./api";

type Baris = {
  id: number;
  pasien_id: number;
  tanggal: string;
  umur_hari: number;
  jenis_kelamin: "L" | "P";
  standar: string | null;
  bb_kg: number | null;
  pb_tb_cm: number | null;
  z_bb_u: number | null;
  z_tb_u: number | null;
  z_bb_tb: number | null;
  z_imt_u: number | null;
  stunting: number;
  wasting: number;
  underweight: number;
  gizi_buruk: number;
  gizi_lebih: number;
  flag_z: string | null;
  no_rm: string;
  pasien_nama: string;
  nama_ibu: string | null;
};
type Rekap = { anak_diukur: number; pengukuran: number; stunting: number; wasting: number; underweight: number; gizi_buruk: number; gizi_lebih: number };
type Hasil = { dari: string; sampai: string; kategori: string; rekap: Rekap; rows: Baris[] };

const KATEGORI = [
  { value: "BERISIKO", label: "Berisiko (stunting/wasting/underweight/gizi buruk)" },
  { value: "STUNTING", label: "Stunting (TB/U < −2 SD)" },
  { value: "WASTING", label: "Wasting / kurus" },
  { value: "UNDERWEIGHT", label: "Underweight (BB/U < −2 SD)" },
  { value: "GIZI_BURUK", label: "Gizi buruk" },
  { value: "GIZI_LEBIH", label: "Gizi lebih / obesitas" },
  { value: "SEMUA", label: "Semua pengukuran" },
];

const isoHari = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function RegisterTumbuhKembangPage() {
  const now = new Date();
  const [dari, setDari] = useState(isoHari(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [sampai, setSampai] = useState(isoHari(now));
  const [kategori, setKategori] = useState("BERISIKO");
  const [kelompok, setKelompok] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [unduh, setUnduh] = useState(false);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(dari) && /^\d{4}-\d{2}-\d{2}$/.test(sampai) && dari <= sampai;
  const query = { dari, sampai, kategori, kelompok: kelompok || undefined, q: q || undefined };
  const r = useQuery({
    queryKey: ["tumbuh-kembang", "register", query, page],
    queryFn: () => api.list<Hasil>("/tumbuh-kembang/register", { ...query, page, limit: 50 }) as unknown as Promise<{ data: Hasil; meta: ApiMeta }>,
    enabled: valid,
  });
  const d = r.data?.data;

  const kolom: Column<Baris>[] = [
    { key: "tanggal", header: "Tanggal", cell: (b) => fmtTanggal(b.tanggal) },
    {
      key: "anak",
      header: "Anak",
      cell: (b) => (
        <div>
          <Link href={`/pasien/${b.pasien_id}`} className="font-semibold text-primary-700 hover:underline dark:text-primary-300">{b.pasien_nama}</Link>
          <p className="text-xs text-muted">RM {b.no_rm} · {b.jenis_kelamin} · {teksUmur(b.umur_hari / 30.4375)}{b.nama_ibu ? ` · ibu ${b.nama_ibu}` : ""}</p>
        </div>
      ),
    },
    { key: "ukur", header: "BB / PB-TB", cell: (b) => `${b.bb_kg !== null ? `${angka(b.bb_kg, 2)} kg` : "–"} / ${b.pb_tb_cm !== null ? `${angka(b.pb_tb_cm, 1)} cm` : "–"}` },
    { key: "z", header: "Z BB/U · PB-TB/U · BB/PB-TB · IMT/U", cell: (b) => <span className="tabular-nums">{[b.z_bb_u, b.z_tb_u, b.z_bb_tb, b.z_imt_u].map(teksZ).join(" · ")}</span> },
    {
      key: "status",
      header: "Status",
      cell: (b) => (
        <div className="flex flex-wrap gap-1">
          {Boolean(b.gizi_buruk) && <Badge tone="danger">Gizi buruk</Badge>}
          {Boolean(b.stunting) && <Badge tone="danger">Stunting</Badge>}
          {Boolean(b.wasting) && !b.gizi_buruk && <Badge tone="warning">Wasting</Badge>}
          {Boolean(b.underweight) && <Badge tone="warning">Underweight</Badge>}
          {Boolean(b.gizi_lebih) && <Badge tone="warning">Gizi lebih</Badge>}
          {b.flag_z && <Badge tone="neutral">Periksa ulang: {b.flag_z}</Badge>}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Register Tumbuh Kembang Anak"
        description="Pengukuran dengan z-skor WHO otomatis (Permenkes 2/2020): stunting, wasting, underweight, gizi buruk & gizi lebih per periode. Rekap = jumlah anak unik."
        actions={
          <Button
            variant="outline"
            icon={<Download />}
            loading={unduh}
            disabled={!valid}
            onClick={async () => {
              setUnduh(true);
              try {
                const nama = await downloadFromApi("/tumbuh-kembang/register", { ...query, format: "csv" }, "register-tumbuh-kembang.csv");
                toast.success(`Diunduh: ${nama}`);
              } catch (e) {
                toastGagal(e);
              } finally {
                setUnduh(false);
              }
            }}
          >
            Unduh CSV
          </Button>
        }
      />
      <Card>
        <FormGrid cols={4}>
          <Field label="Dari">
            <TanggalInput value={dari} onChange={(v) => { setDari(v); setPage(1); }} />
          </Field>
          <Field label="Sampai" error={valid ? undefined : "Periode tidak valid"}>
            <TanggalInput value={sampai} onChange={(v) => { setSampai(v); setPage(1); }} />
          </Field>
          <Field label="Kategori">
            <Select value={kategori} onChange={(e) => { setKategori(e.target.value); setPage(1); }} options={KATEGORI} />
          </Field>
          <Field label="Kelompok umur">
            <Select value={kelompok} onChange={(e) => { setKelompok(e.target.value); setPage(1); }} options={[{ value: "", label: "Semua (0–18 th)" }, { value: "BALITA", label: "Balita 0–< 60 bln (WHO 2006)" }, { value: "ANAK", label: "5–18 th (WHO 2007)" }]} />
          </Field>
        </FormGrid>
        <div className="mt-3 max-w-md">
          <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Cari nama anak / No. RM / nama ibu" />
        </div>
      </Card>
      {d && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
          <StatCard label="Anak diukur" value={angka(d.rekap.anak_diukur)} />
          <StatCard label="Pengukuran" value={angka(d.rekap.pengukuran)} />
          <StatCard label="Stunting" value={angka(d.rekap.stunting)} />
          <StatCard label="Wasting" value={angka(d.rekap.wasting)} />
          <StatCard label="Underweight" value={angka(d.rekap.underweight)} />
          <StatCard label="Gizi buruk" value={angka(d.rekap.gizi_buruk)} />
          <StatCard label="Gizi lebih" value={angka(d.rekap.gizi_lebih)} />
        </div>
      )}
      <Card padded={false}>
        <DataTable columns={kolom} rows={d?.rows ?? []} rowKey={(b) => b.id} loading={r.isLoading} error={r.error ? errorMessage(r.error) : null} onRetry={() => r.refetch()} empty={<span className="inline-flex items-center gap-2"><LineChart className="size-4" /> Tidak ada pengukuran pada filter ini</span>} />
        <Pagination meta={r.data?.meta} onPageChange={setPage} className="p-3" />
      </Card>
    </div>
  );
}
