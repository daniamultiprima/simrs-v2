"use client";

/**
 * Tab REHAB MEDIK di ruang kerja RME — program KFR milik pasien. Dokter SpKFR
 * membuat program dari kunjungan ini (asesmen awal); terapis mencatat sesi yang
 * ditagihkan ke kunjungan ini.
 */
import { useState } from "react";
import { Accessibility, Plus } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { tanggal } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/badge";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { cn } from "@/lib/cn";
import type { KunjunganDetail } from "@/features/rme/types";
import { STATUS_PROGRAM, useProgram, useProgramPasien } from "./api";
import { ProgramForm } from "./forms";
import { ProgramDetail, ProgresBar } from "./program-detail";

export function RehabPanel({ kunjungan, writable }: { kunjungan: KunjunganDetail; writable: boolean }) {
  const { can } = useAuth();
  const { data, isLoading, error, refetch } = useProgramPasien(kunjungan.pasien_id);
  const [pilih, setPilih] = useState<number | null>(null);
  const [baru, setBaru] = useState(false);
  if (isLoading) return <Spinner />;
  if (error) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  const rows = data ?? [];
  const aktif = rows.find((r) => r.id === pilih) ?? rows.find((r) => r.status === "AKTIF") ?? rows[0] ?? null;

  return (
    <Card padded={false}>
      <div className="p-5 pb-3">
        <CardHeader
          title="Rehabilitasi medik"
          description="Program terapi KFR pasien. Sesi yang dicatat dari sini ditagihkan ke kunjungan ini."
          icon={<Accessibility />}
          actions={writable && can("rehab.asesmen") ? <Button size="sm" icon={<Plus />} onClick={() => setBaru(true)}>Asesmen & program baru</Button> : null}
        />
      </div>
      {!rows.length ? (
        <EmptyState title="Belum ada program rehabilitasi" description="Dokter SpKFR membuat program dari asesmen awal." icon={<Accessibility />} />
      ) : (
        <div className="grid border-t border-border md:grid-cols-[260px_1fr]">
          <ul className="divide-y divide-border border-b border-border md:border-b-0 md:border-r">
            {rows.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => setPilih(r.id)} className={cn("w-full space-y-1.5 px-4 py-3 text-left hover:bg-surface-2", aktif?.id === r.id && "bg-primary-soft/60")}>
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-semibold">{r.no_program}</span>
                    <StatusBadge status={r.status} map={STATUS_PROGRAM} />
                  </span>
                  <span className="block truncate text-xs text-muted">{r.diagnosis_fungsi}</span>
                  <span className="block text-[11px] text-subtle">Asesmen {tanggal(r.tanggal_asesmen)}</span>
                  <ProgresBar p={r} />
                </button>
              </li>
            ))}
          </ul>
          <div className="min-w-0 p-5">{aktif && <ProgramDetailLoader id={aktif.id} kunjungan={kunjungan} />}</div>
        </div>
      )}
      <ProgramForm open={baru} onOpenChange={setBaru} kunjunganId={kunjungan.id} onSaved={(p) => setPilih(p.id)} />
    </Card>
  );
}

function ProgramDetailLoader({ id, kunjungan }: { id: number; kunjungan: KunjunganDetail }) {
  const { data, isLoading, error, refetch } = useProgram(id);
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  return <ProgramDetail program={data} kunjunganId={kunjungan.id} kunjunganLabel={`${kunjungan.no_registrasi} — ${kunjungan.unit_nama}`} />;
}
