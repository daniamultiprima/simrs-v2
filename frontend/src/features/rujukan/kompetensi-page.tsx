"use client";

/**
 * PROFIL KOMPETENSI LAYANAN RS (Permenkes 6/2026).
 * Klasifikasi RS tidak lagi kelas A/B/C/D, tetapi tingkat kompetensi per kelompok
 * layanan: Dasar → Madya → Utama → Paripurna. Profil ini dipakai untuk
 * menilai kelayakan menerima/mengirim rujukan berbasis kompetensi.
 */
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Award, Pencil } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { Select } from "@/components/ui/input";
import { angka, tanggal } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { DataTable } from "@/components/ui/data-table";
import { useKompetensiProfil, type Kompetensi } from "./api";
import { useReferensiRujukanSs } from "./satusehat-api";

/** Pemetaan kelompok kompetensi RS → Kelompok Layanan SATUSEHAT (Lampiran 4 Playbook Rujukan v6.1). */
function KelompokSatusehat({ row, boleh }: { row: Kompetensi; boleh: boolean }) {
  const ref = useReferensiRujukanSs();
  const qc = useQueryClient();
  const simpan = useMutation({
    mutationFn: (kode: string | null) => api.put(`/rujukan/satusehat/kompetensi/${row.id}`, { kode_satusehat: kode }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["rujukan", "kompetensi"] }),
  });
  const label = ref.data?.kelompok_layanan.find((k) => k.code === row.kode_satusehat)?.display.replace("Kelompok Layanan ", "");
  if (!boleh) return <span className="text-sm">{label ?? "-"}</span>;
  return (
    <Select
      value={row.kode_satusehat ?? ""}
      disabled={simpan.isPending || !ref.data}
      aria-label={`Kelompok layanan SATUSEHAT ${row.kelompok}`}
      className="min-w-48"
      onChange={async (e) => {
        try {
          await simpan.mutateAsync(e.target.value || null);
          toast.success("Pemetaan SATUSEHAT tersimpan");
        } catch (x) {
          toastGagal(x);
        }
      }}
    >
      <option value="">— belum dipetakan —</option>
      {(ref.data?.kelompok_layanan ?? []).map((k) => (
        <option key={k.code} value={k.code}>{k.display.replace("Kelompok Layanan ", "")}</option>
      ))}
    </Select>
  );
}

const TINGKAT: { key: Kompetensi["tingkat"]; label: string; tone: "neutral" | "info" | "primary" | "success" }[] = [
  { key: "DASAR", label: "Dasar", tone: "neutral" },
  { key: "MADYA", label: "Madya", tone: "info" },
  { key: "UTAMA", label: "Utama", tone: "primary" },
  { key: "PARIPURNA", label: "Paripurna", tone: "success" },
];
const TONE = Object.fromEntries(TINGKAT.map((t) => [t.key, t.tone])) as Record<Kompetensi["tingkat"], "neutral" | "info" | "primary" | "success">;
const BERLAKU = {
  BERLAKU: { label: "Berlaku", tone: "success" as const },
  SEGERA_BERAKHIR: { label: "Segera berakhir (≤ 90 hari)", tone: "warning" as const },
  KEDALUWARSA: { label: "Kedaluwarsa", tone: "danger" as const },
};

export function KompetensiPage() {
  const { can } = useAuth();
  const { data, isLoading, error, refetch } = useKompetensiProfil();
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  const perluPerhatian = data.rows.filter((r) => r.aktif && r.status_berlaku !== "BERLAKU");

  return (
    <>
      <PageHeader
        title="Kompetensi Layanan RS"
        description={`${data.rumah_sakit.nama} — klasifikasi berbasis kompetensi per kelompok layanan (Permenkes 6/2026).`}
        actions={
          can("master.kelola") && (
            <Link href="/master/kompetensi-layanan">
              <Button icon={<Pencil />}>Kelola kompetensi</Button>
            </Link>
          )
        }
      />
      {data.rumah_sakit.kelas_transisi && (
        <Alert tone="info" className="mb-5" title={`Kelas RS untuk tarif JKN: ${data.rumah_sakit.kelas_transisi}`}>
          Kelas A/B/C/D kini hanya keterangan kelas untuk pengelompokan tarif INA-CBG (SE Dirjen Keslan 7066/2026; diatur di Pengaturan → Klasifikasi RS). Kemampuan pelayanan per kelompok layanan (Permenkes 6/2026) menjadi acuan rujukan.
        </Alert>
      )}
      <div className="mb-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {TINGKAT.map((t) => (
          <StatCard key={t.key} label={`Tingkat ${t.label}`} value={angka(data.ringkas[t.key])} hint="kelompok layanan" icon={<Award />} tone={t.key === "PARIPURNA" ? "success" : t.key === "UTAMA" ? "primary" : t.key === "MADYA" ? "info" : "accent"} />
        ))}
      </div>
      {perluPerhatian.length > 0 && (
        <Alert tone="warning" className="mb-5" title="Penetapan perlu diperbarui">
          {perluPerhatian.map((r) => `${r.kelompok} (${BERLAKU[r.status_berlaku].label.toLowerCase()})`).join(", ")}
        </Alert>
      )}
      <Card padded={false}>
        <DataTable
          rows={data.rows}
          rowKey={(r) => r.id}
          rowClassName={(r) => (r.aktif ? undefined : "opacity-50")}
          empty={<EmptyState title="Belum ada data kompetensi" description="Tambahkan kelompok layanan beserta tingkat kompetensinya di Master Data." />}
          columns={[
            { key: "kelompok", header: "Kelompok layanan", cell: (r) => <span className="font-semibold">{r.kelompok}</span> },
            { key: "tingkat", header: "Tingkat", cell: (r) => <Badge tone={TONE[r.tingkat]}>{TINGKAT.find((t) => t.key === r.tingkat)?.label}</Badge> },
            { key: "no_penetapan", header: "No. penetapan", hideOnMobile: true, cell: (r) => r.no_penetapan ?? "-" },
            { key: "berlaku", header: "Masa berlaku", cell: (r) => (<div className="space-y-1"><p className="text-sm">{r.berlaku_sampai ? tanggal(r.berlaku_sampai) : "Tanpa batas"}</p><Badge tone={BERLAKU[r.status_berlaku].tone}>{BERLAKU[r.status_berlaku].label}</Badge></div>) },
            { key: "satusehat", header: "Kelompok layanan SATUSEHAT", hideOnMobile: true, cell: (r) => <KelompokSatusehat row={r} boleh={can("master.kelola", "rujukan.kelola")} /> },
            { key: "rujukan", header: "Rujukan keluar 12 bln", align: "right", cell: (r) => angka(r.rujukan_keluar_setahun) },
          ]}
        />
      </Card>
    </>
  );
}
