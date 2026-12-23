"use client";

/**
 * PEMANTAUAN ImagingStudy SATUSEHAT per ACSN (N1-04): ACSN dibuat saat order radiologi, ServiceRequest
 * dikirim saat order diterima (sebelum pemeriksaan), order ke Modality Worklist lewat gateway HL7,
 * lalu kedatangan ImagingStudy (dibuat DICOM Router) dipantau otomatis.
 */
import { toast } from "sonner";
import { Play } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Alert } from "@/components/ui/feedback";
import { IS_STATUS, MWL_STATUS, SR_STATUS, useImagingList, type PantauRow } from "./b1-api";
import { useSsMutation } from "./api";
import { AksiImaging, KeteranganImaging } from "./imaging-status";

const hariLalu = (n: number) => toInputDate(new Date(Date.now() - n * 86_400_000));

export function ImagingPage() {
  const { can } = useAuth();
  const today = toInputDate();
  const [s, set] = useUrlState({ dari: hariLalu(13), sampai: today, sr_status: "", is_status: "", q: "", page: "1" });
  const { data, isLoading, error, refetch } = useImagingList({ dari: s.dari, sampai: s.sampai, sr_status: s.sr_status, is_status: s.is_status, q: s.q, page: Number(s.page) });
  const worker = useSsMutation(() => api.post<{ sr: number; cek: number; cabut: number }>("/satusehat/imaging/worker"));

  const columns: Column<PantauRow>[] = [
    {
      key: "order",
      header: "Pemeriksaan",
      cell: (r) => (
        <div>
          <p className="font-semibold">{r.layanan_nama}</p>
          <p className="text-xs text-muted">
            <code className="rounded bg-surface-2 px-1 py-0.5">ACSN {r.acsn}</code> {r.modalitas ?? ""} · {r.no_order}
          </p>
          <p className="text-xs text-subtle">
            {r.pasien_nama} · RM {r.no_rm} · {r.waktu_order ? tanggalJam(r.waktu_order) : "-"}
          </p>
        </div>
      ),
    },
    {
      key: "status",
      header: "ServiceRequest · Worklist · ImagingStudy",
      cell: (r) => (
        <div className="space-y-1">
          <div className="flex flex-wrap gap-1">
            <Badge tone={SR_STATUS[r.sr_status].tone} dot>
              SR {SR_STATUS[r.sr_status].label}
            </Badge>
            <Badge tone={MWL_STATUS[r.mwl_status].tone} dot>
              MWL {MWL_STATUS[r.mwl_status].label}
            </Badge>
            <Badge tone={IS_STATUS[r.is_status].tone} dot>
              {IS_STATUS[r.is_status].label}
            </Badge>
          </div>
          <KeteranganImaging r={r} />
        </div>
      ),
    },
    { key: "aksi", header: "", align: "right", cell: (r) => <AksiImaging r={r} /> },
  ];

  return (
    <>
      <PageHeader
        title="ImagingStudy (ACSN)"
        description="Penautan citra radiologi ke SATUSEHAT: ACSN → ServiceRequest sebelum pemeriksaan → Modality Worklist → ImagingStudy dari DICOM Router."
        actions={
          can("satusehat.kirim") && (
            <Button
              icon={<Play />}
              loading={worker.isPending}
              onClick={async () => {
                try {
                  const r = await worker.mutateAsync(undefined);
                  toast.success(`Diproses: ${r.sr} ServiceRequest, ${r.cek} pengecekan ImagingStudy, ${r.cabut} pencabutan`);
                } catch (e) {
                  toastGagal(e);
                }
              }}
            >
              Proses sekarang
            </Button>
          )
        }
      />
      <Alert tone="info" className="mb-5">
        Modalitas/PACS harus memakai ACSN yang sama (DICOM 0008,0050) — dikirim otomatis ke Modality Worklist lewat Gateway HL7 bila broker RIS/MWL dikonfigurasi. Kedatangan ImagingStudy dicek otomatis
        (15 menit, lalu makin jarang, berhenti setelah 14 hari).
      </Alert>
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="ACSN / no. order / nama / RM" />
          <Field label="Dari">
            <Input type="date" value={s.dari} max={s.sampai} onChange={(e) => set({ dari: e.target.value, page: "1" })} />
          </Field>
          <Field label="Sampai">
            <Input type="date" value={s.sampai} min={s.dari} max={today} onChange={(e) => set({ sampai: e.target.value, page: "1" })} />
          </Field>
          <Select value={s.sr_status} onChange={(e) => set({ sr_status: e.target.value, page: "1" })} className="w-48" aria-label="Status ServiceRequest">
            <option value="">Semua ServiceRequest</option>
            {Object.entries(SR_STATUS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </Select>
          <Select value={s.is_status} onChange={(e) => set({ is_status: e.target.value, page: "1" })} className="w-44" aria-label="Status ImagingStudy">
            <option value="">Semua ImagingStudy</option>
            {Object.entries(IS_STATUS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </Select>
        </div>
        <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} />
        <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
      </Card>
    </>
  );
}
