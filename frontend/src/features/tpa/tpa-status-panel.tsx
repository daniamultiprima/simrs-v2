"use client";

/**
 * PANEL STATUS GL/LOG TPA di kasir (drawer tagihan) — hanya informasi; modul TPA tidak mengubah tagihan.
 * Mengingatkan kasir bila LOG final belum disetujui, atau tanggungan tagihan melebihi LOG final
 * (selisih harus menjadi bagian pasien sebelum klaim dikirim).
 */
import Link from "next/link";
import { ExternalLink, FileBadge } from "lucide-react";
import { rupiah } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/feedback";
import { STATUS_KASUS, useKasusKunjungan } from "./api";

export function TpaStatusPanel({ kunjunganId }: { kunjunganId: number | null | undefined }) {
  const { can } = useAuth();
  const q = useKasusKunjungan(kunjunganId, can("tpa.lihat", "tpa.ajukan", "tpa.klaim", "kasir.lihat"));
  const d = q.data;
  if (!kunjunganId || !d || (d.kasus.length === 0 && d.belum_ada_kasus.length === 0)) return null;
  return (
    <div className="space-y-2 rounded-xl border border-border p-3">
      <div className="flex items-center gap-2 text-sm font-semibold">
        <FileBadge className="size-4" /> Penjaminan TPA (GL / LOG)
      </div>
      {d.kasus.map((k) => {
        const selisih = k.angka?.selisih_terhadap_final ?? null;
        return (
          <div key={k.id} className="space-y-1 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span>{k.penjamin_nama}</span>
              <StatusBadge status={k.status} map={STATUS_KASUS} />
              {Number(k.nilai_gl) > 0 && <Badge tone="neutral">GL {rupiah(k.nilai_gl)}</Badge>}
              {k.nilai_final != null && <Badge tone="success">LOG final {rupiah(k.nilai_final)}</Badge>}
              <Link href={`/tpa?kasus=${k.id}`} className="inline-flex items-center gap-1 text-xs font-semibold text-primary-600 hover:underline">
                Buka <ExternalLink className="size-3" />
              </Link>
            </div>
            {!["FINAL_DISETUJUI", "KLAIM_MENUNGGU", "KLAIM_DITERIMA", "KLAIM_DITOLAK", "BATAL"].includes(k.status) && (
              <Alert tone="warning">LOG final belum disetujui TPA — ajukan LOG final sebelum memfinalkan tagihan (menu Bridging TPA).</Alert>
            )}
            {selisih != null && selisih > 0 && (
              <Alert tone="danger">Tanggungan penjamin pada tagihan {rupiah(selisih)} melebihi LOG final — selisih harus menjadi bagian pasien, atau ajukan revisi LOG final.</Alert>
            )}
          </div>
        );
      })}
      {d.belum_ada_kasus.map((b) => (
        <Alert key={b.penjamin_id} tone="info">
          {b.penjamin_nama ?? "Penjamin"} dikelola {b.tpa_nama}, tetapi belum ada kasus GL/LOG untuk kunjungan ini.
        </Alert>
      ))}
    </div>
  );
}
