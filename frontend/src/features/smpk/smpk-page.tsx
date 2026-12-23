"use client";

/**
 * DAFTAR SERTIFIKAT MEDIS PENYEBAB KEMATIAN (SMPK, N2-10).
 * SMPK menggantikan surat keterangan kematian teks bebas: format WHO (Bagian I a–d + interval, Bagian II),
 * ICD-10 per baris, dan dikirim ke SATUSEHAT (Composition + Observation, Playbook SMPK v1.5).
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FilePlus2, Printer } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { STATUS_ANTRIAN } from "@/features/satusehat/api";
import { useSmpkList, type SmpkRow } from "./api";

const hariLalu = (n: number) => toInputDate(new Date(Date.now() - n * 86_400_000));

export function SmpkPage() {
  const { can } = useAuth();
  const router = useRouter();
  const today = toInputDate();
  const [s, set] = useUrlState({ dari: hariLalu(30), sampai: today, q: "", page: "1" });
  const { data, isLoading, error, refetch } = useSmpkList({ dari: s.dari, sampai: s.sampai, q: s.q, page: Number(s.page) });

  const columns: Column<SmpkRow>[] = [
    { key: "no", header: "No. surat", cell: (r) => <span className="font-mono text-xs">{r.no_surat}</span> },
    {
      key: "pasien",
      header: "Jenazah",
      cell: (r) => (
        <div>
          <p className="font-semibold">{r.pasien_nama}</p>
          <p className="text-xs text-muted">RM {r.no_rm} · {r.jenis_kelamin}</p>
        </div>
      ),
    },
    { key: "waktu", header: "Waktu meninggal", cell: (r) => <span className="text-sm">{tanggalJam(r.waktu_meninggal)}{r.doa ? <Badge tone="danger" className="ml-1">DoA</Badge> : null}</span> },
    { key: "sebab", header: "Penyebab dasar", hideOnMobile: true, cell: (r) => <span className="text-xs">{r.penyebab_dasar ?? "-"}</span> },
    { key: "cara", header: "Cara mati", hideOnMobile: true, cell: (r) => <span className="text-xs">{r.cara_label}</span> },
    {
      key: "ss",
      header: "SATUSEHAT",
      cell: (r) => (r.satusehat_status ? <Badge tone={STATUS_ANTRIAN[r.satusehat_status].tone}>{STATUS_ANTRIAN[r.satusehat_status].label}</Badge> : <Badge>Belum diantrekan</Badge>),
    },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (r) => (
        <Link href={`/cetak/smpk/${r.id}`} target="_blank" onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 text-xs font-semibold text-primary-700 hover:underline">
          <Printer className="size-3.5" /> Cetak
        </Link>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Sertifikat Medis Penyebab Kematian"
        description="Format WHO: rangkaian penyebab I.a–I.d (ICD-10 & interval), kondisi lain (II), cara mati, data janin/bayi & status maternal — dikirim ke SATUSEHAT (Playbook SMPK v1.5)."
        actions={can("surat.tambah") ? <Button icon={<FilePlus2 />} onClick={() => router.push("/smpk/baru")}>Terbitkan SMPK</Button> : null}
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="No. surat / nama / No. RM" />
          <Field label="Meninggal dari">
            <Input type="date" value={s.dari} max={s.sampai} onChange={(e) => set({ dari: e.target.value, page: "1" })} />
          </Field>
          <Field label="Sampai">
            <Input type="date" value={s.sampai} min={s.dari} max={today} onChange={(e) => set({ sampai: e.target.value, page: "1" })} />
          </Field>
        </div>
        <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} onRowClick={(r) => router.push(`/smpk/${r.id}`)} empty="Belum ada SMPK pada periode ini" />
        <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
      </Card>
    </>
  );
}
