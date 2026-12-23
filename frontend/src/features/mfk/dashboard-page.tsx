"use client";

/** DASHBOARD MFK — ringkasan lintas fitur: K3RS, kesiapsiagaan bencana, B3/MSDS, utilitas, ICRA, limbah B3, vigilans alkes. */
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { FlaskConical, Gauge, HardHat, Package, ShieldAlert, Siren, Syringe } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { angka, tanggal } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, PageHeader } from "@/components/ui/card";
import { Alert, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { JENIS_K3 } from "./api";

type Dashboard = {
  hari_ini: string;
  k3: { bulan_ini: Record<string, number>; total_bulan_ini: number; pep_terlambat: number };
  bencana: { rencana_berlaku: { judul: string; versi: string; tanggal_pengesahan: string; berlaku_sampai: string | null } | null; rencana_perlu_tinjau: boolean | null; simulasi_terakhir: string | null; simulasi_berikut: string | null; simulasi_terlambat: boolean; kejadian_aktif: { id: number; kode: string; nama: string; korban: number }[] };
  b3: { bahan_aktif: number; inventaris: number; msds_bermasalah: number; melebihi_batas: number; belum_dicek: number };
  utilitas: { jadwal_terlambat: number; jadwal_hari_ini: number; abnormal_7_hari: number; uji_beban_genset_terakhir: string | null };
  icra: { menunggu_ppi: number; disetujui: number; berjalan: number };
  limbah: { izin_bermasalah: number; simpan_lewat: number; simpan_segera: number };
  vigilans: { terbuka: number; lewat_tenggat: number };
};

function Kartu({ judul, ikon, href, children, bahaya }: { judul: string; ikon: ReactNode; href: string; children: ReactNode; bahaya?: boolean }) {
  return (
    <Card className={bahaya ? "ring-2 ring-danger/40" : undefined}>
      <div className="mb-3 flex items-center gap-2">
        <span className="grid size-9 place-items-center rounded-lg bg-primary-soft text-primary-700 [&_svg]:size-4 dark:text-primary-300">{ikon}</span>
        <Link href={href} className="font-semibold hover:underline">{judul}</Link>
      </div>
      <div className="space-y-1 text-sm">{children}</div>
    </Card>
  );
}
const Baris = ({ label, nilai, tone }: { label: string; nilai: ReactNode; tone?: "danger" | "warning" | "success" }) => (
  <div className="flex items-center justify-between gap-2"><span className="text-muted">{label}</span>{tone ? <Badge tone={tone}>{nilai}</Badge> : <span className="font-semibold">{nilai}</span>}</div>
);

export function MfkDashboard() {
  const { data: d, isLoading, error, refetch } = useQuery({ queryKey: ["mfk-dashboard"], queryFn: () => api.get<Dashboard>("/mfk/dashboard"), refetchInterval: 60_000 });
  const { can } = useAuth();
  return (
    <div className="space-y-6">
      <PageHeader title="Dashboard MFK" description="Manajemen Fasilitas & Keselamatan: K3RS, kesiapsiagaan bencana (Permenkes 1/2026), B3, utilitas, ICRA, limbah B3 & vigilans alat kesehatan." />
      {isLoading ? <Skeleton className="h-72" /> : error || !d ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : (
        <>
          {d.bencana.kejadian_aktif.length > 0 && <Alert tone="danger" title="Kejadian bencana aktif">{d.bencana.kejadian_aktif.map((k) => `${k.kode} ${k.nama} — ${k.korban} korban`).join(" · ")} {can("bencana.korban", "bencana.kelola") && <Link className="font-semibold underline" href="/mfk/bencana">Registrasi korban</Link>}</Alert>}
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <Kartu judul="K3RS" ikon={<Syringe />} href="/mfk/k3rs" bahaya={d.k3.pep_terlambat > 0}>
              <Baris label="Insiden bulan ini" nilai={angka(d.k3.total_bulan_ini)} />
              {Object.entries(d.k3.bulan_ini).map(([j, n]) => <Baris key={j} label={JENIS_K3[j] ?? j} nilai={angka(n)} />)}
              <Baris label="Tindak lanjut PEP terlambat" nilai={angka(d.k3.pep_terlambat)} tone={d.k3.pep_terlambat ? "danger" : "success"} />
            </Kartu>
            <Kartu judul="Kesiapsiagaan bencana" ikon={<Siren />} href="/mfk/bencana" bahaya={!d.bencana.rencana_berlaku || d.bencana.simulasi_terlambat}>
              <Baris label="Rencana berlaku" nilai={d.bencana.rencana_berlaku ? `v${d.bencana.rencana_berlaku.versi} · ${tanggal(d.bencana.rencana_berlaku.tanggal_pengesahan)}` : "Belum ada"} tone={d.bencana.rencana_berlaku ? (d.bencana.rencana_perlu_tinjau ? "warning" : "success") : "danger"} />
              <Baris label="Simulasi terakhir" nilai={d.bencana.simulasi_terakhir ? tanggal(d.bencana.simulasi_terakhir) : "Belum pernah"} tone={d.bencana.simulasi_terlambat ? "danger" : "success"} />
              <Baris label="Simulasi berikut" nilai={d.bencana.simulasi_berikut ? tanggal(d.bencana.simulasi_berikut) : "-"} />
            </Kartu>
            <Kartu judul="Limbah B3" ikon={<Package />} href="/limbah-b3" bahaya={d.limbah.simpan_lewat > 0}>
              <Baris label="Lewat batas simpan TPS" nilai={angka(d.limbah.simpan_lewat)} tone={d.limbah.simpan_lewat ? "danger" : "success"} />
              <Baris label="Segera diangkut" nilai={angka(d.limbah.simpan_segera)} tone={d.limbah.simpan_segera ? "warning" : "success"} />
              <Baris label="Izin/kontrak pihak ketiga bermasalah" nilai={angka(d.limbah.izin_bermasalah)} tone={d.limbah.izin_bermasalah ? "warning" : "success"} />
            </Kartu>
            <Kartu judul="Utilitas" ikon={<Gauge />} href="/mfk/utilitas" bahaya={d.utilitas.jadwal_terlambat > 0}>
              <Baris label="Jadwal inspeksi terlambat" nilai={angka(d.utilitas.jadwal_terlambat)} tone={d.utilitas.jadwal_terlambat ? "danger" : "success"} />
              <Baris label="Jatuh tempo hari ini" nilai={angka(d.utilitas.jadwal_hari_ini)} />
              <Baris label="Hasil abnormal 7 hari" nilai={angka(d.utilitas.abnormal_7_hari)} tone={d.utilitas.abnormal_7_hari ? "warning" : "success"} />
              <Baris label="Uji beban genset terakhir" nilai={d.utilitas.uji_beban_genset_terakhir ? tanggal(d.utilitas.uji_beban_genset_terakhir) : "-"} />
            </Kartu>
            <Kartu judul="Bahan B3 & MSDS" ikon={<FlaskConical />} href="/mfk/b3">
              <Baris label="Bahan aktif / lokasi simpan" nilai={`${angka(d.b3.bahan_aktif)} / ${angka(d.b3.inventaris)}`} />
              <Baris label="MSDS belum ada / perlu tinjau" nilai={angka(d.b3.msds_bermasalah)} tone={d.b3.msds_bermasalah ? "danger" : "success"} />
              <Baris label="Melebihi batas simpan" nilai={angka(d.b3.melebihi_batas)} tone={d.b3.melebihi_batas ? "warning" : "success"} />
            </Kartu>
            <Kartu judul="ICRA & vigilans alkes" ikon={<HardHat />} href="/mfk/icra">
              <Baris label="ICRA menunggu PPI" nilai={angka(d.icra.menunggu_ppi)} tone={d.icra.menunggu_ppi ? "warning" : "success"} />
              <Baris label="Konstruksi berjalan" nilai={angka(d.icra.berjalan)} />
              <div className="flex items-center gap-2 pt-2"><ShieldAlert className="size-4 text-muted" /><Link href="/alat/vigilans" className="hover:underline">KTD alkes terbuka</Link></div>
              <Baris label="Belum dilaporkan / lewat tenggat" nilai={`${angka(d.vigilans.terbuka)} / ${angka(d.vigilans.lewat_tenggat)}`} tone={d.vigilans.lewat_tenggat ? "danger" : "success"} />
            </Kartu>
          </div>
        </>
      )}
    </div>
  );
}
