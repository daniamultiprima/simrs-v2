"use client";

/**
 * OBAT KRONIS JKN — pemberian obat PRB/kronis: 7 hari ditagihkan dalam paket INA-CBG,
 * 23 hari sisanya diklaim terpisah (non-kapitasi) ke BPJS. Halaman ini merekap
 * bagian 23 hari untuk diajukan klaim & menandai statusnya.
 */
import { useState } from "react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCheck, FileSpreadsheet, Pill, Send } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { api, errorMessage } from "@/lib/api";
import { angka, rupiah, tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, type Tone } from "@/components/ui/badge";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/feedback";

type Row = {
  id: number; qty: number; qty_kronis: number; qty_diberikan: number | null; signa: string | null; harga: number; kronis_status: "BELUM" | "DIAJUKAN" | "DIKLAIM";
  no_resep: string; waktu_serah: string; barang_kode: string; barang_nama: string; kekuatan: string | null; satuan: string; kfa_kode: string | null;
  no_rm: string; pasien_nama: string; no_bpjs: string | null; no_sep: string | null; no_registrasi: string;
};
const STATUS: Record<Row["kronis_status"], { label: string; tone: Tone }> = { BELUM: { label: "Belum diajukan", tone: "warning" }, DIAJUKAN: { label: "Diajukan", tone: "info" }, DIKLAIM: { label: "Diklaim", tone: "success" } };

export function ObatKronisPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const awal = new Date();
  awal.setDate(1);
  const [s, set] = useUrlState({ dari: toInputDate(awal), sampai: toInputDate(), status: "" });
  const [pilih, setPilih] = useState<Set<number>>(new Set());
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["kontrak", "kronis", s],
    queryFn: ({ signal }) => api.get<Row[]>("/kontrak/obat-kronis", { dari: s.dari, sampai: s.sampai, status: s.status || undefined }, signal),
  });
  const rows = data ?? [];
  const nilai = (r: Row) => Number(r.qty_kronis) * Number(r.harga);
  const total = rows.reduce((a, r) => a + nilai(r), 0);
  const boleh = can("farmasi.serah") || can("klaim.kelola");

  const ubah = async (status: Row["kronis_status"]) => {
    try {
      const r = await api.post<{ diubah: number }>("/kontrak/obat-kronis/status", { ids: [...pilih], status });
      toast.success(`${r.diubah} item ditandai ${STATUS[status].label.toLowerCase()}`);
      setPilih(new Set());
      qc.invalidateQueries({ queryKey: ["kontrak", "kronis"] });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const unduh = () =>
    exportExcel({
      filename: `obat-kronis-${s.dari}_${s.sampai}`,
      sheets: [{
        name: "Obat Kronis",
        title: "Rekap Obat Kronis JKN (bagian 23 hari)",
        subtitle: `Periode ${tanggal(s.dari)} s.d. ${tanggal(s.sampai)}`,
        columns: [
          { header: "Tanggal serah", key: "waktu_serah", format: "date" },
          { header: "No. SEP", key: "no_sep" },
          { header: "No. Kartu", key: "no_bpjs" },
          { header: "No. RM", key: "no_rm" },
          { header: "Pasien", key: "pasien_nama", width: 28 },
          { header: "No. Resep", key: "no_resep" },
          { header: "Kode KFA", key: "kfa_kode" },
          { header: "Obat", key: "barang_nama", width: 32 },
          { header: "Qty total", key: "qty", format: "number" },
          { header: "Qty 23 hari", key: "qty_kronis", format: "number" },
          { header: "Harga", key: "harga", format: "rupiah" },
          { header: "Nilai klaim", key: "nilai", format: "rupiah" },
          { header: "Status", key: "status" },
        ],
        rows: rows.map((r) => ({ ...r, nilai: nilai(r), status: STATUS[r.kronis_status].label })),
      }],
    });

  const semua = rows.length > 0 && rows.every((r) => pilih.has(r.id));
  return (
    <>
      <PageHeader
        title="Obat Kronis JKN"
        description="Resep kronis pasien BPJS: 7 hari masuk paket INA-CBG, 23 hari diklaim terpisah."
        actions={<Button variant="outline" icon={<FileSpreadsheet />} disabled={!rows.length} onClick={unduh}>Export Excel</Button>}
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="Item kronis" value={rows.length} icon={<Pill />} />
        <StatCard label="Belum diajukan" value={rows.filter((r) => r.kronis_status === "BELUM").length} tone="warning" />
        <StatCard label="Nilai klaim 23 hari" value={rupiah(total)} tone="success" />
      </div>
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <div className="flex items-center gap-2">
            <Input type="date" value={s.dari} onChange={(e) => set({ dari: e.target.value })} className="w-40" aria-label="Dari" />
            <span className="text-subtle">–</span>
            <Input type="date" value={s.sampai} min={s.dari} onChange={(e) => set({ sampai: e.target.value })} className="w-40" aria-label="Sampai" />
          </div>
          <Select value={s.status} onChange={(e) => set({ status: e.target.value })} className="w-44" placeholder="Semua status" options={Object.entries(STATUS).map(([value, v]) => ({ value, label: v.label }))} />
          {boleh && pilih.size > 0 && (
            <div className="ml-auto flex items-center gap-2">
              <span className="text-sm text-muted">{pilih.size} dipilih</span>
              <Button size="sm" variant="secondary" icon={<Send />} onClick={() => ubah("DIAJUKAN")}>Tandai Diajukan</Button>
              <Button size="sm" icon={<CheckCheck />} onClick={() => ubah("DIKLAIM")}>Tandai Diklaim</Button>
            </div>
          )}
        </div>
        <DataTable
          rows={rows}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          rowKey={(r) => r.id}
          empty={<EmptyState icon={<Pill />} title="Tidak ada resep kronis" description="Centang 'Kronis (7/23)' saat meresepkan obat untuk pasien JKN." />}
          columns={[
            ...(boleh
              ? [{
                  key: "pilih",
                  header: <Checkbox aria-label="Pilih semua" checked={semua} onChange={(e) => setPilih(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())} />,
                  className: "w-10",
                  cell: (r: Row) => <Checkbox aria-label="Pilih" checked={pilih.has(r.id)} onChange={(e) => setPilih((p) => { const n = new Set(p); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })} />,
                }]
              : []),
            { key: "pasien", header: "Pasien", cell: (r: Row) => (<div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm}{r.no_sep ? ` · SEP ${r.no_sep}` : ""}</p></div>) },
            { key: "obat", header: "Obat", cell: (r: Row) => (<div><p>{r.barang_nama} {r.kekuatan}</p><p className="text-xs text-muted">{r.no_resep} · {tanggalJam(r.waktu_serah)}</p></div>) },
            { key: "qty", header: "Qty (7 + 23 hari)", align: "right", className: "tabular", cell: (r: Row) => `${angka(Number(r.qty) - Number(r.qty_kronis), 2)} + ${angka(r.qty_kronis, 2)} ${r.satuan}` },
            { key: "nilai", header: "Nilai klaim", align: "right", className: "tabular", cell: (r: Row) => rupiah(nilai(r)) },
            { key: "status", header: "Status", cell: (r: Row) => <Badge tone={STATUS[r.kronis_status].tone}>{STATUS[r.kronis_status].label}</Badge> },
          ]}
        />
      </Card>
    </>
  );
}
