"use client";

/**
 * DASHBOARD SDM — jumlah pegawai, kredensial yang perlu diperbarui,
 * pengajuan menunggu persetujuan, dan presensi hari ini.
 */
import Link from "next/link";
import { AlertTriangle, BadgeCheck, CalendarCheck, Clock, Fingerprint, Users } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { angka } from "@/lib/format";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { ErrorState, Spinner } from "@/components/ui/feedback";
import { Button } from "@/components/ui/button";
import { useSdmGet } from "./api";
import { STATUS_KEPEGAWAIAN } from "./labels";
import { BarList } from "./bar-list";

type Dash = {
  total_pegawai: number;
  per_status: { label: string; n: number }[];
  per_unit: { label: string; n: number }[];
  kredensial: { kedaluwarsa: number; segera: number };
  menunggu: { cuti: number; lembur: number; tukar: number };
  presensi_hari_ini: { terjadwal: number; hadir: number; terlambat: number; cuti: number };
};

export function SdmDashboardPage() {
  const { data, isLoading, error, refetch } = useSdmGet<Dash>("/sdm/dashboard");
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  const menunggu = data.menunggu.cuti + data.menunggu.lembur + data.menunggu.tukar;
  const p = data.presensi_hari_ini;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard SDM"
        description="Ringkasan kepegawaian, kredensial tenaga kesehatan, dan kehadiran hari ini."
        actions={
          <>
            <Link href="/sdm/pegawai">
              <Button variant="outline" icon={<Users />}>Data Pegawai</Button>
            </Link>
            <Link href="/sdm/jadwal">
              <Button icon={<CalendarCheck />}>Jadwal Dinas</Button>
            </Link>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Pegawai aktif" value={angka(data.total_pegawai)} icon={<Users />} />
        <StatCard
          label="Hadir hari ini"
          value={`${p.hadir} / ${p.terjadwal}`}
          hint={`${p.terlambat} terlambat · ${p.cuti} cuti`}
          icon={<Fingerprint />}
          tone="success"
        />
        <StatCard label="Menunggu persetujuan" value={menunggu} hint={`${data.menunggu.cuti} cuti · ${data.menunggu.lembur} lembur · ${data.menunggu.tukar} tukar dinas`} icon={<Clock />} tone="warning" />
        <StatCard
          label="STR/SIP perlu diperbarui"
          value={data.kredensial.kedaluwarsa + data.kredensial.segera}
          hint={`${data.kredensial.kedaluwarsa} kedaluwarsa · ${data.kredensial.segera} ≤ 90 hari`}
          icon={data.kredensial.kedaluwarsa ? <AlertTriangle /> : <BadgeCheck />}
          tone={data.kredensial.kedaluwarsa ? "danger" : "info"}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Pegawai per unit" description="12 unit terbesar" />
          <BarList data={data.per_unit} satuan="pegawai" />
        </Card>
        <Card>
          <CardHeader title="Pegawai per status kepegawaian" />
          <BarList data={data.per_status.map((s) => ({ label: STATUS_KEPEGAWAIAN[s.label] ?? s.label, n: s.n }))} satuan="pegawai" />
          <div className="mt-6 flex flex-wrap gap-2 border-t border-border pt-4">
            <Link href="/sdm/kredensial"><Button size="sm" variant="secondary">Lihat kredensial</Button></Link>
            <Link href="/sdm/pengajuan"><Button size="sm" variant="secondary">Proses pengajuan</Button></Link>
            <Link href="/sdm/presensi"><Button size="sm" variant="secondary">Rekap presensi</Button></Link>
          </div>
        </Card>
      </div>
    </div>
  );
}
