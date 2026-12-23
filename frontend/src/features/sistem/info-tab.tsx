"use client";

/** INFO SISTEM — versi runtime, uptime, memori, database & migrasi. */
import { Cpu, Database, Server } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { angka } from "@/lib/format";
import { StatCard } from "@/components/ui/card";
import { ErrorState, Spinner } from "@/components/ui/feedback";
import { useInfoSistem } from "./api";
import { WilayahCard } from "./wilayah-card";

function durasi(detik: number) {
  const h = Math.floor(detik / 86400);
  const j = Math.floor((detik % 86400) / 3600);
  const m = Math.floor((detik % 3600) / 60);
  return h ? `${h} hr ${j} jam` : j ? `${j} jam ${m} mnt` : `${m} mnt`;
}

export function InfoTab() {
  const { data, isLoading, error, refetch } = useInfoSistem(true);
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  return (
    <div className="space-y-6">
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard label="Node.js" value={data.node} hint={`Aktif ${durasi(data.uptime_detik)}`} icon={<Server />} />
      <StatCard label="Memori server API" value={`${angka(data.memori_mb)} MB`} icon={<Cpu />} tone="info" />
      <StatCard label="MySQL" value={data.database.versi} hint={`Zona waktu sesi ${data.database.zona}`} icon={<Database />} tone="success" />
      <StatCard label="Migrasi database" value={angka(data.migrasi.n)} hint={data.migrasi.terakhir ? `Terakhir: ${data.migrasi.terakhir}` : undefined} icon={<Database />} tone="accent" />
    </div>
    <WilayahCard />
    </div>
  );
}
