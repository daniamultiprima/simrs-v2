"use client";

/**
 * DAFTAR SURAT KETERANGAN — cari berdasarkan nomor surat, nama, atau No. RM.
 */
import { useState } from "react";
import { toast } from "sonner";
import { FileText, Plus, Printer, Trash2 } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { ExportMenu } from "@/components/shared/export-menu";
import { useAuth } from "@/hooks/use-auth";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalSingkat } from "@/lib/format";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { useDeleteSurat, useJenisSurat, useSuratList } from "./api";
import { SuratForm } from "./surat-form";

const cetak = (id: number) => window.open(`/cetak/surat/${id}`, "_blank", "noopener");

export function SuratPage() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const [s, set] = useUrlState({ q: "", jenis: "", dari: "", sampai: "", page: "1" });
  const [open, setOpen] = useState(false);
  const { data: catalog } = useJenisSurat();
  const del = useDeleteSurat();
  const { data, isLoading, error, refetch } = useSuratList({ q: s.q || undefined, jenis: s.jenis || undefined, dari: s.dari || undefined, sampai: s.sampai || undefined, page: Number(s.page) });

  return (
    <>
      <PageHeader
        title="Surat Keterangan"
        description="Surat sakit, sehat, lahir, kematian, visum, bebas narkoba, rujukan & kontrol — nomor otomatis."
        actions={
          <>
            <ExportMenu dataset="surat" params={{ q: s.q, jenis: s.jenis, dari: s.dari, sampai: s.sampai }} size="md" />
            {can("surat.tambah") && <Button icon={<Plus />} onClick={() => setOpen(true)}>Buat Surat</Button>}
          </>
        }
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="No. surat (mis. 012/SKS), nama, atau No. RM" />
          <Select value={s.jenis} onChange={(e) => set({ jenis: e.target.value, page: "1" })} className="w-56" placeholder="Semua jenis" options={(catalog ?? []).map((j) => ({ value: j.kode, label: j.nama }))} />
          <div className="flex items-center gap-2">
            <Input type="date" value={s.dari} onChange={(e) => set({ dari: e.target.value, page: "1" })} className="w-40" aria-label="Dari tanggal" />
            <span className="text-subtle">–</span>
            <Input type="date" value={s.sampai} onChange={(e) => set({ sampai: e.target.value, page: "1" })} className="w-40" aria-label="Sampai tanggal" />
          </div>
          {!s.q && !s.dari && <p className="text-xs text-subtle">Menampilkan 30 hari terakhir</p>}
        </div>
        <DataTable
          rows={data?.data}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          rowKey={(r) => r.id}
          onRowClick={(r) => cetak(r.id)}
          empty={<EmptyState icon={<FileText />} title="Belum ada surat" />}
          columns={[
            { key: "no", header: "No. Surat", className: "tabular font-semibold", cell: (r) => r.no_surat },
            { key: "jenis", header: "Jenis", cell: (r) => <Badge tone="primary">{r.jenis_nama}</Badge> },
            { key: "pasien", header: "Pasien", cell: (r) => (<div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm}</p></div>) },
            { key: "dokter", header: "Dokter", hideOnMobile: true, cell: (r) => r.dokter_nama },
            { key: "tanggal", header: "Tanggal", cell: (r) => tanggalSingkat(r.tanggal) },
            {
              key: "aksi",
              header: "",
              align: "right",
              cell: (r) => (
                <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                  <Button variant="ghost" size="icon-sm" aria-label="Cetak" onClick={() => cetak(r.id)}>
                    <Printer />
                  </Button>
                  {can("surat.hapus") && (
                    <Button
                      variant="danger-ghost"
                      size="icon-sm"
                      aria-label="Hapus"
                      onClick={async () => {
                        const res = await confirm({ title: `Hapus surat ${r.no_surat}?`, tone: "danger", reason: true, reasonLabel: "Alasan hapus", confirmText: "Hapus" });
                        if (!res || typeof res !== "object") return;
                        try {
                          await del.mutateAsync({ id: r.id, alasan: res.reason });
                          toast.success("Surat dihapus");
                        } catch (e) {
                          toastGagal(e);
                        }
                      }}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
        <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
      </Card>
      <SuratForm open={open} onOpenChange={setOpen} onCreated={cetak} />
    </>
  );
}
