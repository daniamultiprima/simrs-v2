"use client";

/**
 * RINGKASAN BRIDGING BPJS — status mapping, dokumen terbaru, & pintasan.
 */
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { CalendarCheck, FileBadge, IdCard, Link2, Send, Smartphone } from "lucide-react";
import { api } from "@/lib/api";
import { tanggalJam } from "@/lib/format";
import { Card, CardHeader, StatCard } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/feedback";
import { BpjsShell } from "../components";
import { useDokumenBpjs, useMappingStatus, hariIni, type DokumenBpjs } from "../api";

const PINTASAN = [
  { href: "/bpjs/peserta", label: "Cek peserta", icon: IdCard },
  { href: "/bpjs/sep", label: "SEP", icon: FileBadge },
  { href: "/bpjs/rujukan", label: "Rujukan", icon: Send },
  { href: "/bpjs/kontrol", label: "Surat kontrol / SPRI", icon: CalendarCheck },
  { href: "/bpjs/antrean", label: "Antrean online", icon: Smartphone },
  { href: "/bpjs/mapping", label: "Mapping", icon: Link2 },
];

export function RingkasanBpjsPage() {
  const mapping = useMappingStatus();
  const dok = useDokumenBpjs({ page: 1 });
  const task = useQuery({ queryKey: ["bpjs", "task", hariIni()], queryFn: () => api.get<{ task: { terkirim: number }[] }[]>("/bpjs/antrean/task", { tanggal: hariIni(), gagal: "true" }) });
  const m = mapping.data;
  const poliKurang = m ? m.poli.total - m.poli.terisi : 0;
  const dokterKurang = m ? m.dokter.total - m.dokter.terisi : 0;

  return (
    <BpjsShell title="Bridging BPJS Kesehatan" description="VClaim 2.0, Antrean RS / Mobile JKN, Aplicares, Apotek Online, iCare JKN.">
      {(poliKurang > 0 || dokterKurang > 0) && (
        <Alert tone="warning" title="Mapping belum lengkap" className="mb-6">
          {poliKurang} poli & {dokterKurang} dokter belum memiliki kode BPJS. SEP & antrean online memerlukan kode ini. <Link href="/bpjs/mapping" className="font-semibold underline">Lengkapi mapping</Link>.
        </Alert>
      )}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Poli terpetakan" value={m ? `${m.poli.terisi}/${m.poli.total}` : "…"} icon={<Link2 />} tone={poliKurang ? "warning" : "success"} />
        <StatCard label="Dokter DPJP terpetakan" value={m ? `${m.dokter.terisi}/${m.dokter.total}` : "…"} icon={<IdCard />} tone={dokterKurang ? "warning" : "success"} />
        <StatCard label="Ruang Aplicares" value={m?.aplicares_ruang ?? "…"} icon={<CalendarCheck />} tone="info" />
        <StatCard label="TaskID tertunda hari ini" value={task.data?.length ?? 0} icon={<Smartphone />} tone={task.data?.length ? "danger" : "primary"} hint="Dikirim ulang otomatis tiap 2 menit" />
      </div>
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {PINTASAN.map((p) => (
          <Link key={p.href} href={p.href} className="flex flex-col items-center gap-2 rounded-2xl border border-border bg-surface p-4 text-center text-sm font-semibold shadow-soft transition-colors hover:border-primary-300">
            <span className="grid size-10 place-items-center rounded-xl bg-primary-soft text-primary-700 dark:text-primary-300">
              <p.icon className="size-5" />
            </span>
            {p.label}
          </Link>
        ))}
      </div>
      <Card padded={false}>
        <div className="p-5 pb-0">
          <CardHeader title="Dokumen BPJS terbaru" description="SEP, rujukan, surat kontrol, SPRI, PRB, LPK yang diterbitkan dari SIMRS" />
        </div>
        <DataTable<DokumenBpjs>
          rows={dok.data?.data}
          loading={dok.isLoading}
          rowKey={(r) => r.id}
          columns={[
            { key: "jenis", header: "Jenis", cell: (r) => <Badge tone="primary">{r.jenis.replace("_", " ")}</Badge> },
            { key: "nomor", header: "Nomor", className: "tabular font-semibold" },
            { key: "pasien", header: "Pasien", cell: (r) => (r.pasien_nama ? `${r.pasien_nama} (${r.no_rm})` : "-") },
            { key: "status", header: "Status", cell: (r) => <Badge tone={r.status === "DIHAPUS" ? "danger" : r.status === "DIUBAH" ? "warning" : "success"}>{r.status}</Badge> },
            { key: "waktu", header: "Dibuat", cell: (r) => tanggalJam(r.created_at) },
          ]}
        />
      </Card>
    </BpjsShell>
  );
}
