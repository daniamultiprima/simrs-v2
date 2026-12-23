"use client";

/**
 * DAFTAR KONTRAK PENJAMIN — kontrak kerja sama dengan asuransi & perusahaan.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FileSignature, Pencil, Plus, Trash2 } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { errorMessage } from "@/lib/api";
import { angka, rupiah, tanggalSingkat, toInputDate } from "@/lib/format";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { useKontrakList, useKontrakMutation, type Kontrak } from "./api";
import { KontrakForm } from "./kontrak-form";

export function statusKontrak(k: Kontrak) {
  if (!k.aktif) return <Badge>Nonaktif</Badge>;
  // Tanggal LOKAL (WIB), bukan toISOString() (UTC: sebelum pukul 07.00 WIB masih "kemarin").
  // Hitung juga dari masa berlaku bila sedang_berlaku tidak dikirim (detail kontrak lama → selalu "Belum mulai").
  const today = toInputDate();
  const berlaku = k.sedang_berlaku ?? (k.berlaku_mulai.slice(0, 10) <= today && today <= k.berlaku_sampai.slice(0, 10) ? 1 : 0);
  if (Number(berlaku)) return <Badge tone="success" dot>Berlaku</Badge>;
  return k.berlaku_sampai.slice(0, 10) < today ? <Badge tone="danger">Kedaluwarsa</Badge> : <Badge tone="info">Belum mulai</Badge>;
}

export function KontrakPage() {
  const { can } = useAuth();
  const router = useRouter();
  const confirm = useConfirm();
  const [s, set] = useUrlState({ q: "", status: "", page: "1" });
  const [form, setForm] = useState<{ open: boolean; kontrak: Kontrak | null }>({ open: false, kontrak: null });
  const mut = useKontrakMutation();
  const { data, isLoading, error, refetch } = useKontrakList({ q: s.q || undefined, status: s.status || undefined, page: Number(s.page) });
  const bolehUbah = can("penjamin.kontrak");

  const hapus = async (k: Kontrak) => {
    const ok = await confirm({ title: `Hapus kontrak ${k.no_kontrak}?`, description: "Kontrak yang sudah dipakai tagihan tidak dapat dihapus — nonaktifkan saja.", tone: "danger", confirmText: "Hapus" });
    if (!ok) return;
    try {
      await mut.mutateAsync({ method: "delete", path: `/kontrak/${k.id}` });
      toast.success("Kontrak dihapus");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <>
      <PageHeader
        title="Kontrak Penjamin"
        description="Kerja sama dengan asuransi & perusahaan: diskon per kategori, plafon, eksklusi, tingkat peserta, dan surat jaminan."
        actions={bolehUbah && <Button icon={<Plus />} onClick={() => setForm({ open: true, kontrak: null })}>Kontrak Baru</Button>}
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="Cari no. kontrak, nama, atau penjamin" />
          <Select value={s.status} onChange={(e) => set({ status: e.target.value, page: "1" })} className="w-48" placeholder="Semua status" options={[{ value: "berlaku", label: "Sedang berlaku" }, { value: "habis", label: "Kedaluwarsa" }]} />
        </div>
        <DataTable
          rows={data?.data}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          rowKey={(r) => r.id}
          onRowClick={(r) => router.push(`/kontrak-penjamin/${r.id}`)}
          empty={<EmptyState icon={<FileSignature />} title="Belum ada kontrak" description="Buat kontrak untuk penjamin asuransi atau perusahaan." />}
          columns={[
            { key: "no", header: "Kontrak", cell: (r) => (<div><p className="font-semibold">{r.nama}</p><p className="tabular text-xs text-muted">{r.no_kontrak}</p></div>) },
            { key: "pj", header: "Penjamin", cell: (r) => (<div><p>{r.penjamin_nama}</p><p className="text-xs text-muted">{r.penjamin_jenis.replace("_", " ")}</p></div>) },
            { key: "masa", header: "Masa berlaku", hideOnMobile: true, cell: (r) => `${tanggalSingkat(r.berlaku_mulai)} – ${tanggalSingkat(r.berlaku_sampai)}` },
            { key: "tagih", header: "Penagihan", hideOnMobile: true, cell: (r) => (r.jenis_tagihan === "KOLEKTIF" ? `Kolektif · ${r.termin_hari} hari` : "Per kunjungan") },
            { key: "plafon", header: "Plafon", hideOnMobile: true, cell: (r) => (r.plafon_kunjungan || r.plafon_tahunan ? <span className="text-xs">{r.plafon_kunjungan ? `${rupiah(r.plafon_kunjungan)}/kunjungan` : ""}{r.plafon_kunjungan && r.plafon_tahunan ? " · " : ""}{r.plafon_tahunan ? `${rupiah(r.plafon_tahunan)}/tahun` : ""}</span> : <span className="text-subtle">Tanpa batas</span>) },
            { key: "peserta", header: "Peserta", align: "right", cell: (r) => (r.hanya_peserta ? angka(r.jumlah_peserta) : <span className="text-xs text-subtle">Semua</span>) },
            { key: "status", header: "Status", cell: statusKontrak },
            {
              key: "aksi",
              header: "",
              align: "right",
              cell: (r) =>
                bolehUbah && (
                  <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                    <Button variant="ghost" size="icon-sm" aria-label="Ubah" onClick={() => setForm({ open: true, kontrak: r })}><Pencil /></Button>
                    <Button variant="danger-ghost" size="icon-sm" aria-label="Hapus" onClick={() => hapus(r)}><Trash2 /></Button>
                  </div>
                ),
            },
          ]}
        />
        <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
      </Card>
      <KontrakForm
        open={form.open}
        onOpenChange={(o) => setForm((f) => ({ ...f, open: o }))}
        kontrak={form.kontrak}
        onSaved={(k) => !form.kontrak && router.push(`/kontrak-penjamin/${k.id}`)}
      />
    </>
  );
}
