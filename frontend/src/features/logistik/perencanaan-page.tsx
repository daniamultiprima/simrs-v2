"use client";

/**
 * PERENCANAAN KEBUTUHAN — metode konsumsi + analisis ABC & VEN.
 * Saran pemesanan = stok maksimum − (stok + dalam pesanan), bila posisi stok
 * sudah di bawah titik pesan ulang (reorder point). Rumus lengkap di backend
 * (modules/logistik/perencanaan.service.js).
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Info } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { angka, rupiah } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { exportExcel } from "@/lib/export-excel";
import { PageHeader, Card, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field } from "@/components/ui/field";
import { DataTable } from "@/components/ui/data-table";
import { Badge } from "@/components/ui/badge";
import { Alert, EmptyState, ErrorState } from "@/components/ui/feedback";
import { useGudangOptions } from "./api";

type Row = {
  id: number; kode: string; nama: string; satuan: string; jenis: string; kelas_ven: "V" | "E" | "N" | null; lead_time_hari: number; harga_beli: number;
  keluar: number; stok: number; dalam_pesanan: number; pemakaian_bulanan: number; safety_stock: number; reorder_point: number; stok_maksimum: number;
  hari_tersisa: number | null; saran_pesan: number; nilai_tahunan: number; estimasi_biaya: number; kelas_abc: "A" | "B" | "C";
};
type Laporan = { parameter: { hari_periode: number }; ringkasan: { jumlah_barang: number; perlu_pesan: number; estimasi_biaya: number; abc: Record<string, number> }; data: Row[] };

const ABC_TONE = { A: "danger", B: "warning", C: "neutral" } as const;
const VEN_LABEL = { V: "Vital", E: "Esensial", N: "Non-esensial" };

export function PerencanaanPage() {
  const gudang = useGudangOptions();
  const [s, set] = useUrlState({ gudang: "", bulan: "3", safety: "7", review: "30", saran: "1" });
  const [q, setQ] = useState("");
  const [salahHari, setSalahHari] = useState({ safety: false, review: false });
  const ubahHari = (k: "safety" | "review", v: number | "", min: number) => {
    const ok = typeof v === "number" && Number.isInteger(v) && v >= min && v <= 180;
    setSalahHari((x) => ({ ...x, [k]: !ok }));
    if (ok) set({ [k]: String(v) });
  };
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["logistik", "perencanaan", s],
    queryFn: () => api.get<Laporan>("/logistik/perencanaan", { gudang_id: s.gudang, bulan: s.bulan, safety_hari: s.safety, review_hari: s.review, hanya_saran: s.saran === "1" ? "true" : "false" }),
    enabled: Boolean(s.gudang),
  });
  const rows = (data?.data ?? []).filter((r) => !q || r.nama.toLowerCase().includes(q.toLowerCase()) || r.kode.toLowerCase().includes(q.toLowerCase()));

  const ekspor = async () => {
    try {
      const nama = gudang.data?.find((g) => String(g.value) === s.gudang)?.label ?? "gudang";
      await exportExcel({
        filename: `perencanaan-kebutuhan-${nama}`,
        sheets: [{
          name: "Perencanaan",
          title: `Perencanaan Kebutuhan — ${nama}`,
          subtitle: `Konsumsi ${s.bulan} bulan · safety ${s.safety} hari · periode tinjau ${s.review} hari`,
          columns: [
            { header: "Kode", key: "kode", width: 12 }, { header: "Barang", key: "nama", width: 36 }, { header: "Satuan", key: "satuan", width: 10 },
            { header: "ABC", key: "kelas_abc", width: 6 }, { header: "VEN", key: "kelas_ven", width: 6 },
            { header: "Pemakaian/bulan", key: "pemakaian_bulanan", width: 14, format: "number" }, { header: "Stok", key: "stok", width: 10, format: "number" },
            { header: "Dalam pesanan", key: "dalam_pesanan", width: 12, format: "number" }, { header: "Reorder point", key: "reorder_point", width: 12, format: "number" },
            { header: "Stok maks", key: "stok_maksimum", width: 10, format: "number" }, { header: "Saran pesan", key: "saran_pesan", width: 12, format: "number" },
            { header: "Harga beli", key: "harga_beli", width: 14, format: "rupiah" }, { header: "Estimasi biaya", key: "estimasi_biaya", width: 16, format: "rupiah" },
          ],
          rows,
        }],
      });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <>
      <PageHeader title="Perencanaan Kebutuhan" description="Saran pemesanan berbasis konsumsi, dengan prioritas ABC (nilai) & VEN (kekritisan)." actions={data && <Button variant="outline" icon={<Download />} onClick={ekspor}>Ekspor Excel</Button>} />
      <Card className="mb-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="Gudang / depo" className="lg:col-span-2"><Select value={s.gudang} onChange={(e) => set({ gudang: e.target.value })} placeholder="— Pilih —" options={gudang.data ?? []} /></Field>
          <Field label="Periode konsumsi"><Select value={s.bulan} onChange={(e) => set({ bulan: e.target.value })} options={[1, 3, 6, 12].map((b) => ({ value: b, label: `${b} bulan terakhir` }))} /></Field>
          {/* Nilai tidak valid / di luar rentang tidak dikirim ke filter (filter tetap memakai nilai valid terakhir). */}
          <Field label="Stok pengaman (hari)" error={salahHari.safety ? "Bilangan bulat 0–180" : undefined}><AngkaInput bulat trailing="hari" value={s.safety} invalid={salahHari.safety} onChange={(v) => ubahHari("safety", v, 0)} /></Field>
          <Field label="Periode tinjau (hari)" error={salahHari.review ? "Bilangan bulat 1–180" : undefined}><AngkaInput bulat trailing="hari" value={s.review} invalid={salahHari.review} onChange={(v) => ubahHari("review", v, 1)} /></Field>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <Checkbox label="Hanya yang perlu dipesan" checked={s.saran === "1"} onChange={(e) => set({ saran: e.target.checked ? "1" : "0" })} />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Saring barang..." className="w-64" />
        </div>
      </Card>

      {!s.gudang ? <EmptyState title="Pilih gudang untuk melihat saran pemesanan" /> : error ? <ErrorState message={errorMessage(error)} onRetry={refetch} /> : (
        <>
          {data && (
            <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Barang dianalisis" value={angka(data.ringkasan.jumlah_barang)} hint={`Periode ${data.parameter.hari_periode} hari`} />
              <StatCard label="Perlu dipesan" value={angka(data.ringkasan.perlu_pesan)} tone={data.ringkasan.perlu_pesan ? "warning" : "success"} />
              <StatCard label="Estimasi biaya" value={rupiah(data.ringkasan.estimasi_biaya)} tone="info" />
              <StatCard label="Kelas A / B / C" value={`${data.ringkasan.abc.A} / ${data.ringkasan.abc.B} / ${data.ringkasan.abc.C}`} hint="A = 80% nilai pemakaian" />
            </div>
          )}
          <Alert tone="info" className="mb-4" title="Cara membaca">
            <span className="inline-flex items-start gap-1"><Info className="mt-0.5 size-3.5 shrink-0" />Prioritaskan barang kelas A dan Vital. Isi kelas VEN & lead time di menu Pemasok & Barang Umum → parameter perencanaan.</span>
          </Alert>
          <Card padded={false}>
            <DataTable<Row>
              rows={rows}
              loading={isLoading}
              rowKey={(r) => r.id}
              empty={<EmptyState title="Tidak ada barang yang perlu dipesan" />}
              columns={[
                { key: "nama", header: "Barang", cell: (r) => (<div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{r.kode} · lead time {r.lead_time_hari} hr</p></div>) },
                { key: "kelas", header: "Kelas", cell: (r) => (<div className="flex gap-1"><Badge tone={ABC_TONE[r.kelas_abc]}>{r.kelas_abc}</Badge>{r.kelas_ven && <Badge tone={r.kelas_ven === "V" ? "danger" : r.kelas_ven === "E" ? "info" : "neutral"}>{VEN_LABEL[r.kelas_ven]}</Badge>}</div>) },
                { key: "pakai", header: "Pakai/bln", align: "right", cell: (r) => <span className="tabular">{angka(r.pemakaian_bulanan, 1)}</span> },
                { key: "stok", header: "Stok", align: "right", cell: (r) => (<span className="tabular">{angka(r.stok, 2)}{r.hari_tersisa != null && <span className="block text-xs text-muted">≈ {r.hari_tersisa} hari</span>}</span>) },
                { key: "po", header: "Dipesan", align: "right", hideOnMobile: true, cell: (r) => <span className="tabular text-muted">{angka(r.dalam_pesanan, 2)}</span> },
                { key: "rop", header: "ROP / maks", align: "right", hideOnMobile: true, cell: (r) => <span className="tabular text-muted">{angka(r.reorder_point)} / {angka(r.stok_maksimum)}</span> },
                { key: "saran", header: "Saran pesan", align: "right", cell: (r) => <span className="tabular text-base font-extrabold">{angka(r.saran_pesan)} <span className="text-xs font-normal text-muted">{r.satuan}</span></span> },
                { key: "biaya", header: "Estimasi", align: "right", hideOnMobile: true, cell: (r) => <span className="tabular">{rupiah(r.estimasi_biaya)}</span> },
              ]}
            />
          </Card>
        </>
      )}
    </>
  );
}
