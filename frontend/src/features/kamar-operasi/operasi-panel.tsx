"use client";

/**
 * Panel "Operasi" di ruang kerja RME: daftar jadwal operasi kunjungan ini
 * + tombol jadwalkan (prefilled kunjungan).
 */
import { useState } from "react";
import { CalendarPlus, Scissors } from "lucide-react";
import type { Kunjungan } from "@/lib/types";
import { tanggal } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState, Spinner } from "@/components/ui/feedback";
import { STATUS_OK, useJadwalKunjungan } from "./api";
import { JadwalForm } from "./jadwal-form";
import { JadwalDrawer } from "./jadwal-drawer";

export function OperasiPanel({ kunjungan }: { kunjungan: Kunjungan }) {
  const { can } = useAuth();
  const { data, isLoading } = useJadwalKunjungan(kunjungan.id);
  const [form, setForm] = useState(false);
  const [detail, setDetail] = useState<number | null>(null);
  const aktif = kunjungan.status !== "SELESAI" && kunjungan.status !== "BATAL";

  return (
    <Card>
      <CardHeader
        icon={<Scissors />}
        title="Operasi"
        description="Jadwal, checklist keselamatan bedah, dan laporan operasi."
        actions={can("ok.jadwal") && aktif && <Button size="sm" icon={<CalendarPlus />} onClick={() => setForm(true)}>Jadwalkan</Button>}
      />
      {isLoading ? (
        <Spinner />
      ) : !data?.length ? (
        <EmptyState title="Belum ada jadwal operasi" />
      ) : (
        <ul className="divide-y divide-border">
          {data.map((j) => (
            <li key={j.id}>
              <button onClick={() => setDetail(j.id)} className="flex w-full items-center gap-3 py-3 text-left hover:bg-surface-2/50">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{j.jenis_tindakan}</p>
                  <p className="text-xs text-muted">
                    {tanggal(j.tanggal_operasi)} {j.jam_mulai?.slice(0, 5)} · {j.ruang_nama} · {j.operator_nama}
                  </p>
                </div>
                {j.prioritas === "CITO" && <Badge tone="danger">CITO</Badge>}
                <Badge tone={STATUS_OK[j.status].tone} dot>
                  {STATUS_OK[j.status].label}
                </Badge>
              </button>
            </li>
          ))}
        </ul>
      )}
      <JadwalForm open={form} onOpenChange={setForm} kunjungan={kunjungan} onSaved={(j) => setDetail(j.id)} />
      <JadwalDrawer id={detail} onOpenChange={(o) => !o && setDetail(null)} />
    </Card>
  );
}
