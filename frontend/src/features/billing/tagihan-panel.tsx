"use client";

/**
 * PANEL TAGIHAN di ruang kerja RME (/kunjungan/[id]) — baca saja.
 * Dokter/perawat bisa melihat biaya berjalan (penting untuk pasien umum &
 * plafon BPJS). Pengguna dengan izin kasir mendapat tautan ke layar kasir.
 */
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import type { Kunjungan } from "@/lib/types";
import { errorMessage } from "@/lib/api";
import { useAuth } from "@/hooks/use-auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState, Spinner } from "@/components/ui/feedback";
import { STATUS_TAGIHAN, useTagihanKunjungan } from "./api";
import { RincianItems, RingkasanTagihan } from "./rincian-items";
import { DepositRingkas } from "./deposit-ui";

export function TagihanPanel({ kunjungan }: { kunjungan: Kunjungan }) {
  const { can } = useAuth();
  const { data: t, isLoading, error, refetch } = useTagihanKunjungan(kunjungan.id);

  if (isLoading) return <Spinner />;
  if (error || !t) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  const status = STATUS_TAGIHAN[t.status];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="tabular font-bold">{t.no_tagihan}</span>
          <Badge tone={status.tone} dot>
            {status.label}
          </Badge>
          <Badge tone="primary">{t.penjamin_nama}</Badge>
        </div>
        {can("kasir.lihat") && (
          <Link href={`/kasir?tagihan=${t.id}&tab=${t.status === "LUNAS" ? "LUNAS" : t.status}`}>
            <Button variant="outline" size="sm" iconRight={<ExternalLink />}>
              Buka di Kasir
            </Button>
          </Link>
        )}
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <RincianItems tagihan={t} />
        <RingkasanTagihan tagihan={t} className="h-fit" />
      </div>
      {/* Rawat inap: saldo deposit / uang muka berjalan dibanding biaya (kasir dapat menerima deposit di sini). */}
      {t.pasien_id && (kunjungan.jenis === "RI" || (t.deposit_saldo ?? 0) > 0) && (can("kasir.lihat") || can("rawat_inap.lihat")) && (
        <DepositRingkas pasienId={t.pasien_id} pasienNama={t.pasien_nama} kunjunganId={t.kunjungan_id} compact />
      )}
    </div>
  );
}
