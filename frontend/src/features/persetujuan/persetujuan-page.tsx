"use client";

/**
 * KOTAK MASUK PERSETUJUAN TRANSAKSI (maker–checker berbasis nilai).
 * Penyetuju melihat pengajuan jenis yang menjadi wewenangnya; pengaju melihat & dapat menarik pengajuannya.
 * Batas per jenis diatur di Akuntansi → Master → Pengaturan.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Ban, Check, X } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { useConfirm } from "@/components/ui/confirm";
import { usePersetujuanAksi, usePersetujuanList, usePersetujuanRingkasan, type Pengajuan, type StatusPersetujuan } from "./api";

const STATUS: Record<StatusPersetujuan, { label: string; tone: "warning" | "success" | "danger" | "neutral" }> = {
  DIAJUKAN: { label: "Menunggu", tone: "warning" },
  DISETUJUI: { label: "Disetujui", tone: "success" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  DIBATALKAN: { label: "Ditarik", tone: "neutral" },
};

/** Ringkasan hasil aksi yang dijalankan (no. bukti / jurnal / PO). */
function teksHasil(p: Pengajuan) {
  const h = p.hasil ?? {};
  const bagian = [h.no_bukti, h.no_po, h.no_hutang, h.no_jurnal].filter(Boolean).map(String);
  return bagian.length ? bagian.join(" · ") : null;
}

export function PersetujuanPage() {
  const { user } = useAuth();
  const confirm = useConfirm();
  const [status, setStatus] = useState("DIAJUKAN");
  const [jenis, setJenis] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const { data, isLoading, error, refetch } = usePersetujuanList({ status, jenis, q, page });
  const { data: ringkas } = usePersetujuanRingkasan();
  const aksi = usePersetujuanAksi();

  const run = async (p: Pengajuan, a: "setujui" | "tolak" | "batal", body: Record<string, unknown>, pesan: string) => {
    try {
      await aksi.mutateAsync({ id: p.id, aksi: a, body });
      toast.success(pesan);
    } catch (e) {
      toastGagal(e);
    }
  };

  const columns: Column<Pengajuan>[] = [
    { key: "no", header: "Pengajuan", cell: (p) => (<div><p className="tabular font-semibold">{p.no_pengajuan}</p><p className="text-xs text-muted">{tanggalJam(p.diajukan_at)} · {p.diajukan_nama}</p></div>) },
    { key: "jenis", header: "Jenis & uraian", cell: (p) => (<div className="max-w-md"><Badge>{p.label}</Badge><p className="mt-1 text-sm">{p.ringkasan}</p></div>) },
    { key: "nominal", header: "Nominal", align: "right", cell: (p) => (<div><p className="tabular font-semibold">{rupiah(p.nominal)}</p><p className="text-xs text-muted">batas {rupiah(p.batas)}</p></div>) },
    {
      key: "status",
      header: "Status",
      cell: (p) => (
        <div>
          <Badge tone={STATUS[p.status].tone}>{STATUS[p.status].label}</Badge>
          {p.diputus_nama && p.status !== "DIAJUKAN" && <p className="mt-0.5 text-xs text-muted">{p.diputus_nama} · {tanggalJam(p.diputus_at)}</p>}
          {p.catatan && <p className="text-xs text-muted">{p.catatan}</p>}
          {teksHasil(p) && <p className="tabular text-xs text-muted">{teksHasil(p)}</p>}
        </div>
      ),
    },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (p) =>
        p.status !== "DIAJUKAN" ? null : (
          <div className="flex justify-end gap-1">
            {p.boleh_putus && (
              <>
                <Button size="xs" variant="success" icon={<Check />} loading={aksi.isPending} onClick={async () => {
                  const ok = await confirm({ title: `Setujui ${p.no_pengajuan}?`, description: `${p.label} ${rupiah(p.nominal)} akan langsung dijalankan (dijurnal / diterbitkan / diterapkan).`, confirmText: "Setujui & jalankan" });
                  if (ok) void run(p, "setujui", {}, `${p.no_pengajuan} disetujui & dijalankan`);
                }}>Setujui</Button>
                <Button size="xs" variant="danger-ghost" icon={<X />} onClick={async () => {
                  const r = await confirm({ title: `Tolak ${p.no_pengajuan}?`, reason: true, reasonLabel: "Alasan penolakan", tone: "danger", confirmText: "Tolak" });
                  if (r && typeof r === "object") void run(p, "tolak", { catatan: r.reason }, `${p.no_pengajuan} ditolak`);
                }}>Tolak</Button>
              </>
            )}
            {Number(p.diajukan_oleh) === Number(user?.id) && (
              <Button size="xs" variant="danger-ghost" icon={<Ban />} onClick={async () => {
                const r = await confirm({ title: `Tarik ${p.no_pengajuan}?`, reason: true, reasonLabel: "Alasan", tone: "danger", confirmText: "Tarik pengajuan" });
                if (r && typeof r === "object") void run(p, "batal", { catatan: r.reason }, `${p.no_pengajuan} ditarik`);
              }}>Tarik</Button>
            )}
          </div>
        ),
    },
  ];

  const jenisOpsi = Object.entries(data?.meta.jenis ?? {}).map(([value, label]) => ({ value, label }));
  return (
    <>
      <PageHeader title="Persetujuan Transaksi" description="Kas keluar, pembayaran utang, penerbitan PO, dan diskon kasir yang melebihi batas menunggu persetujuan pengguna lain yang berwenang. Batas diatur di Akuntansi → Master → Pengaturan." />
      {ringkas && ringkas.menunggu > 0 && (
        <Alert tone="warning" className="mb-4">
          {ringkas.menunggu} pengajuan menunggu keputusan Anda: {ringkas.per_jenis.map((j) => `${j.label} (${j.n} · ${rupiah(j.nominal)})`).join(", ")}
        </Alert>
      )}
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Select className="w-44" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} options={[{ value: "DIAJUKAN", label: "Menunggu" }, { value: "DISETUJUI", label: "Disetujui" }, { value: "DITOLAK", label: "Ditolak" }, { value: "DIBATALKAN", label: "Ditarik" }, { value: "", label: "Semua" }]} />
          <Select className="w-56" value={jenis} onChange={(e) => { setJenis(e.target.value); setPage(1); }} options={[{ value: "", label: "Semua jenis" }, ...jenisOpsi]} />
          <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="No. pengajuan / uraian" />
        </div>
        <DataTable columns={columns} rows={data?.data} rowKey={(p) => p.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} empty="Tidak ada pengajuan" />
        <Pagination meta={data?.meta} onPageChange={setPage} className="border-t border-border" />
      </Card>
    </>
  );
}
