"use client";

/**
 * PANEL KEAMANAN DI DETAIL PASIEN:
 *  - Status "rahasia" (VIP / kasus sensitif) — hanya pemilik izin akses.rahasia yang bisa mengubah.
 *  - Riwayat "siapa membuka rekam medis pasien ini" (izin keamanan.akses_log) —
 *    hak pasien untuk mengetahui pemrosesan data pribadinya (UU 27/2022 PDP).
 */
import { hariIni } from "@/lib/standar";
import { useState } from "react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Eye, Lock, LockOpen } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { useConfirm } from "@/components/ui/confirm";
import { useAksesRm, type AksesRm } from "./api";

export function PasienAksesPanel({ pasienId, isRahasia, alasanRahasia }: { pasienId: number; isRahasia?: boolean | number; alasanRahasia?: string | null }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [page, setPage] = useState(1);
  const bolehLog = can("keamanan.akses_log");
  // Rentang 1 tahun terakhir — dihitung sekali agar query key stabil.
  const [dari] = useState(() => hariIni(undefined, new Date(Date.now() - 365 * 86_400_000)));
  const { data, isLoading } = useAksesRm({ pasien_id: pasienId, page, dari }, bolehLog);
  const rahasia = Boolean(isRahasia);

  if (!bolehLog && !can("akses.rahasia")) return null;

  const toggle = async () => {
    let alasan: string | undefined;
    if (!rahasia) {
      const r = await confirm({ title: "Tandai pasien sebagai RAHASIA?", description: "Rekam medis hanya bisa dibuka petugas berwenang atau lewat akses darurat yang tercatat.", reason: true, reasonMinLength: 5, reasonLabel: "Alasan (mis. pejabat publik, kasus kekerasan, permintaan pasien)", confirmText: "Tandai rahasia" });
      if (!r || r === true) return;
      alasan = r.reason;
    } else if (!(await confirm({ title: "Lepas status rahasia?", confirmText: "Lepas" }))) return;
    try {
      await api.post(`/keamanan/pasien/${pasienId}/rahasia`, { is_rahasia: !rahasia, alasan });
      toast.success(rahasia ? "Status rahasia dilepas" : "Pasien ditandai rahasia");
      qc.invalidateQueries({ queryKey: ["pasien"] });
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Card padded={false}>
      <div className="p-5 pb-0">
        <CardHeader
          icon={<Eye />}
          title="Keamanan rekam medis"
          description={rahasia ? `Pasien RAHASIA — ${alasanRahasia ?? ""}` : "Siapa saja yang membuka rekam medis pasien ini."}
          actions={
            <>
              {rahasia ? <Badge tone="danger" dot>Rahasia</Badge> : null}
              {can("akses.rahasia") && (
                <Button size="sm" variant="outline" icon={rahasia ? <LockOpen /> : <Lock />} onClick={toggle}>
                  {rahasia ? "Lepas rahasia" : "Tandai rahasia"}
                </Button>
              )}
            </>
          }
        />
      </div>
      {bolehLog && (
        <>
          <DataTable<AksesRm>
            rows={data?.data}
            loading={isLoading}
            rowKey={(r) => r.id}
            columns={[
              { key: "waktu", header: "Waktu", cell: (r) => <span className="whitespace-nowrap">{tanggalJam(r.created_at)}</span> },
              { key: "pengguna", header: "Dibuka oleh", cell: (r) => (<div><p className="font-semibold">{r.pengguna_nama}</p><p className="text-xs text-muted">{r.peran_nama}</p></div>) },
              { key: "aksi", header: "Aksi", cell: (r) => <div className="flex gap-1"><Badge>{r.aksi}</Badge>{r.is_btg ? <Badge tone="danger">Darurat</Badge> : null}</div> },
              { key: "sumber", header: "Halaman", hideOnMobile: true, cell: (r) => <span className="text-xs text-muted">{r.sumber ?? "-"}</span> },
            ]}
          />
          <Pagination meta={data?.meta} onPageChange={setPage} className="border-t border-border" />
        </>
      )}
    </Card>
  );
}
