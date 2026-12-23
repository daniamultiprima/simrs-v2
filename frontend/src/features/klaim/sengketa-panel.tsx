"use client";

/** Ringkasan kasus pending/dispute satu klaim (N2-01) — detail & tanggapan di halaman Pending & Dispute. */
import Link from "next/link";
import { MessageSquareWarning } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { tanggalSingkat } from "@/lib/format";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ErrorState, Spinner } from "@/components/ui/feedback";
import { KATEGORI_SENGKETA, STATUS_SENGKETA, useSengketaKlaim } from "./api-lanjut";

export function SengketaPanel({ kunjunganId }: { kunjunganId: number }) {
  const { data, isLoading, error, refetch } = useSengketaKlaim(kunjunganId);
  if (isLoading) return <Card><Spinner /></Card>;
  if (error) return <Card><ErrorState message={errorMessage(error)} onRetry={refetch} /></Card>;
  if (!data?.length) return null;
  return (
    <Card>
      <CardHeader icon={<MessageSquareWarning />} title="Pending & dispute" description="Riwayat hasil verifikasi BPJS yang perlu ditanggapi." />
      <ul className="space-y-2">
        {data.map((s) => (
          <li key={s.id} className="rounded-xl border border-border px-3 py-2 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{s.jenis === "PENDING" ? "Pending" : "Dispute"} · {KATEGORI_SENGKETA[s.kategori] ?? s.kategori}</span>
              <Badge tone={s.terlambat ? "danger" : STATUS_SENGKETA[s.status].tone}>{s.terlambat ? "Lewat tenggat" : STATUS_SENGKETA[s.status].label}</Badge>
            </div>
            {s.alasan && <p className="mt-1 text-muted">{s.alasan}</p>}
            <p className="mt-1 text-xs text-muted">
              Diterima {tanggalSingkat(s.tgl_terima)} · tenggat {tanggalSingkat(s.tenggat)}
              {s.sisa_hari != null && !s.terlambat ? ` (sisa ${s.sisa_hari} hari)` : ""}
            </p>
            <Link href={`/klaim/sengketa?id=${s.id}`} className="mt-1 inline-block text-xs font-semibold text-primary-700 hover:underline">Buka kasus</Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
