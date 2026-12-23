"use client";

/**
 * Daftar consent (dipakai di halaman Consent & panel RME) + aksi lanjut / cetak / batal.
 */
import { toast } from "sonner";
import { Ban, PenLine, Printer } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { DataTable } from "@/components/ui/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { JENIS_LABEL, useConsentMutation, type Consent } from "./api";

const STATUS = { DRAFT: { label: "Draf", tone: "warning" as const }, DITANDATANGANI: { label: "Ditandatangani", tone: "success" as const }, DIBATALKAN: { label: "Dibatalkan", tone: "danger" as const } };

export function ConsentTable({ rows, loading, onLanjut, tampilPasien = true }: { rows?: Consent[]; loading?: boolean; onLanjut: (c: Consent) => void; tampilPasien?: boolean }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const batal = useConsentMutation((v: { id: number; alasan: string }) => api.post<Consent>(`/consent/${v.id}/batal`, { alasan: v.alasan }));

  const onBatal = async (c: Consent) => {
    const r = await confirm({ title: "Batalkan persetujuan?", description: "Dokumen tetap tersimpan sebagai riwayat (tidak dihapus).", tone: "danger", reason: true });
    if (!r || r === true) return;
    try {
      await batal.mutateAsync({ id: c.id, alasan: r.reason });
      toast.success("Persetujuan dibatalkan");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <DataTable<Consent>
      rows={rows}
      loading={loading}
      rowKey={(c) => c.id}
      empty={<EmptyState title="Belum ada persetujuan" />}
      columns={[
        { key: "waktu", header: "Tanggal", cell: (c) => tanggalJam(c.ditandatangani_at ?? c.created_at), className: "whitespace-nowrap" },
        { key: "judul", header: "Dokumen", cell: (c) => (<div><p className="font-semibold">{c.judul}</p><p className="text-xs text-muted">{JENIS_LABEL[c.jenis]}{c.keputusan === "MENOLAK" ? " · MENOLAK" : ""}</p></div>) },
        ...(tampilPasien ? [{ key: "pasien", header: "Pasien", cell: (c: Consent) => (<div><p className="font-semibold">{c.pasien_nama}</p><p className="text-xs text-muted">RM {c.no_rm}</p></div>) }] : []),
        { key: "ttd", header: "Penanda tangan", cell: (c) => (c.penanda_tangan_nama ? `${c.penanda_tangan_nama} (${c.penanda_tangan_hubungan})` : "-"), hideOnMobile: true },
        { key: "status", header: "Status", cell: (c) => <Badge tone={STATUS[c.status].tone} dot>{STATUS[c.status].label}</Badge> },
        {
          key: "aksi",
          header: "",
          align: "right",
          cell: (c) => (
            <div className="flex justify-end gap-1">
              {c.status === "DRAFT" && can("consent.buat") && (
                <Button size="xs" icon={<PenLine />} onClick={() => onLanjut(c)}>
                  Tanda tangan
                </Button>
              )}
              {c.status === "DITANDATANGANI" && (
                <Button size="xs" variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/consent/${c.id}`, "_blank")}>
                  Cetak
                </Button>
              )}
              {c.status !== "DIBATALKAN" && can("consent.buat") && (
                <Button size="xs" variant="danger-ghost" icon={<Ban />} onClick={() => onBatal(c)} aria-label="Batalkan" />
              )}
            </div>
          ),
        },
      ]}
    />
  );
}
