"use client";

/**
 * RUJUKAN KHUSUS BPJS (VClaim) — untuk peserta dengan kondisi tertentu yang perlu dilayani berkelanjutan di FKRTL
 * tanpa kembali ke FKTP setiap bulan (mis. thalasemia, hemofilia, kemoterapi, hemodialisis, kasus jiwa tertentu).
 *   POST /bpjs/rujukan-khusus   { noRujukan, diagnosa: [{ kode: "P;D56.1" }, { kode: "S;…" }], procedure: [{ kode }] }
 *   DELETE /bpjs/rujukan-khusus { idRujukan, noRujukan }   (diteruskan ke VClaim sebagai POST /Rujukan/Khusus/delete)
 *   GET /bpjs/rujukan-khusus?bulan&tahun
 * Dipakai di menu Bridging BPJS › Rujukan dan di tab Integrasi kunjungan (No. rujukan & diagnosis terisi otomatis).
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { RefreshCw, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Select, Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { SimpleFormModal, BULAN, bulanIni, tahunIni } from "./blocks";

export type RujukanKhususRow = { idrujukan: string; norujukan: string; nokapst?: string; nmpst?: string; diagppk?: string; tglrujukan_awal?: string; tglrujukan_berakhir?: string };

export function RujukanKhususDialog({
  open,
  onOpenChange,
  noRujukan,
  diagPrimer,
  diagSekunder,
  onSelesai,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  noRujukan?: string | null;
  diagPrimer?: string | null;
  diagSekunder?: string | null;
  onSelesai?: () => void;
}) {
  const qc = useQueryClient();
  return (
    <SimpleFormModal
      open={open}
      onOpenChange={onOpenChange}
      title="Rujukan khusus BPJS"
      description="Untuk peserta dengan kondisi khusus yang perlu dilayani berkelanjutan di RS ini (mis. thalasemia, hemofilia, kemoterapi, hemodialisis) tanpa rujukan FKTP setiap bulan. Dasar: rujukan FKTP yang masih berlaku."
      fields={[
        { key: "noRujukan", label: "No. rujukan (dari FKTP)", required: true, upper: true, span: true, default: noRujukan ?? "" },
        { key: "diagPrimer", label: "Diagnosis primer", type: "icd10", required: true, default: diagPrimer ?? "" },
        { key: "diagSekunder", label: "Diagnosis sekunder", type: "icd10", default: diagSekunder ?? "" },
        { key: "prosedur", label: "Prosedur (ICD-9-CM)", type: "icd9" },
      ]}
      submit={async (v) => {
        const r = await api.post<{ rujukan?: { norujukan?: string; tglrujukan_berakhir?: string } }>("/bpjs/rujukan-khusus", {
          noRujukan: v.noRujukan,
          diagnosa: [{ kode: `P;${v.diagPrimer}` }, ...(v.diagSekunder ? [{ kode: `S;${v.diagSekunder}` }] : [])],
          procedure: v.prosedur ? [{ kode: v.prosedur }] : [],
        });
        toast.success(`Rujukan khusus tersimpan${r?.rujukan?.tglrujukan_berakhir ? ` — berlaku s.d. ${tanggal(r.rujukan.tglrujukan_berakhir)}` : ""}`);
        qc.invalidateQueries({ queryKey: ["bpjs"] });
        onSelesai?.();
      }}
    />
  );
}

/** Daftar rujukan khusus per bulan dari VClaim + hapus. */
export function RujukanKhususDaftar({ bisaHapus }: { bisaHapus: boolean }) {
  const [bulan, setBulan] = useState(bulanIni);
  const [tahun, setTahun] = useState(tahunIni);
  const confirm = useConfirm();
  const q = useQuery({
    queryKey: ["bpjs", "rujukan-khusus", bulan, tahun],
    queryFn: ({ signal }) => api.get<{ rujukan?: RujukanKhususRow[] } | RujukanKhususRow[]>("/bpjs/rujukan-khusus", { bulan, tahun }, signal),
  });
  const rows: RujukanKhususRow[] = Array.isArray(q.data) ? q.data : (q.data?.rujukan ?? []);
  const hapus = async (r: RujukanKhususRow) => {
    if (!(await confirm({ title: "Hapus rujukan khusus?", description: `${r.norujukan} — ${r.nmpst ?? ""}`, tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await api.delete("/bpjs/rujukan-khusus", { idRujukan: r.idrujukan, noRujukan: r.norujukan });
      toast.success("Rujukan khusus dihapus");
      q.refetch();
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Bulan">
          <Select value={bulan} onChange={(e) => setBulan(e.target.value)} options={BULAN} />
        </Field>
        <Field label="Tahun">
          <Input type="number" className="w-28" value={tahun} onChange={(e) => setTahun(e.target.value)} />
        </Field>
        <Button variant="outline" icon={<RefreshCw />} onClick={() => q.refetch()} loading={q.isFetching}>
          Muat
        </Button>
      </div>
      {q.isLoading ? (
        <Skeleton className="h-24" />
      ) : q.error ? (
        <Alert tone="danger">{(q.error as Error).message}</Alert>
      ) : !rows.length ? (
        <EmptyState title="Belum ada rujukan khusus" description="Tidak ada rujukan khusus pada bulan ini." />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="bg-surface-2 text-left text-xs uppercase text-muted">
              <tr>
                <th className="p-2">No. rujukan</th>
                <th className="p-2">Peserta</th>
                <th className="p-2">Diagnosis</th>
                <th className="p-2">Berlaku</th>
                {bisaHapus && <th className="p-2" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => (
                <tr key={r.idrujukan}>
                  <td className="p-2 tabular">{r.norujukan}</td>
                  <td className="p-2">
                    {r.nmpst ?? "-"}
                    <span className="block text-xs text-muted tabular">{r.nokapst ?? ""}</span>
                  </td>
                  <td className="p-2">{r.diagppk ?? "-"}</td>
                  <td className="p-2 text-xs">
                    {r.tglrujukan_awal ? tanggal(r.tglrujukan_awal) : "-"} – {r.tglrujukan_berakhir ? tanggal(r.tglrujukan_berakhir) : "-"}
                  </td>
                  {bisaHapus && (
                    <td className="p-2 text-right">
                      <Button size="sm" variant="danger-ghost" icon={<Trash2 />} onClick={() => hapus(r)}>
                        Hapus
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
