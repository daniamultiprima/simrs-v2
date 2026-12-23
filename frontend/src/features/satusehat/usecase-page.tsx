"use client";

/**
 * USE CASE PROGRAM SATUSEHAT (paket B2) — sakelar per use case (playbook sandbox nonaktif bawaan), rekap
 * status antrean per fase (SMPK, KIA, Data Kelahiran, Gigi, MCU, TB/HIV, registri KJSU), dan pindai ulang
 * data lama. Detail per kunjungan tetap di SATUSEHAT → Antrean / detail kunjungan.
 */
import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ScanSearch } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { ErrorState, Spinner } from "@/components/ui/feedback";
import { FASE_LABEL, STATUS_ANTRIAN, type Fase, type StatusAntrian } from "./api";

type Usecase = { kode: string; fase: Fase; nama: string; playbook: string; lingkungan: "PRODUKSI" | "SANDBOX"; sumber: string; aktif: boolean; diubah_at: string | null };
type Data = { usecase: Usecase[]; antrean: { fase: Fase; status: Partial<Record<StatusAntrian, number>> }[] };

const semingguLalu = () => toInputDate(new Date(Date.now() - 7 * 86_400_000));

export function UsecasePage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["satusehat-usecase"], queryFn: () => api.get<Data>("/satusehat-usecase") });
  const ubah = useMutation({ mutationFn: ({ kode, aktif }: { kode: string; aktif: boolean }) => api.put(`/satusehat-usecase/${kode}`, { aktif }), onSuccess: () => qc.invalidateQueries({ queryKey: ["satusehat-usecase"] }) });
  const hariIni = toInputDate();
  const [pindai, setPindai] = useState(() => ({ dari: semingguLalu(), sampai: toInputDate(), fase: "" }));
  const [err, setErr] = useState<Record<string, string>>({});
  const jalan = useMutation({ mutationFn: () => api.post<{ pesan: string }>("/satusehat-usecase/pindai", { dari: pindai.dari, sampai: pindai.sampai, fase: pindai.fase || undefined }), onSuccess: () => qc.invalidateQueries({ queryKey: ["satusehat-usecase"] }) });

  if (isLoading) return <Spinner label="Memuat…" />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  const bolehUbah = can("satusehat.mapping");

  return (
    <>
      <PageHeader title="Use Case Program SATUSEHAT" description="SMPK, persalinan/neonatus/SHK, data kelahiran (akta), gigi, MCU, TB/HIV, dan registri KJSU — dikirim hanya bila datanya ada di SIMRS." />
      <div className="grid gap-5 xl:grid-cols-3">
        <Card padded={false} className="xl:col-span-2">
          <CardHeader title="Use case" description="Playbook berlabel sandbox nonaktif bawaan; aktifkan setelah RS lulus uji di lingkungan Sandbox." className="p-4" />
          <ul className="divide-y divide-border">
            {data.usecase.map((u) => (
              <li key={u.kode} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{u.nama}</p>
                  <p className="text-xs text-muted">Playbook {u.playbook} · sumber: {u.sumber} · fase {u.fase}</p>
                  {u.diubah_at && <p className="text-xs text-muted">Diubah {tanggalJam(u.diubah_at)}</p>}
                </div>
                <Badge tone={u.lingkungan === "SANDBOX" ? "warning" : "info"}>{u.lingkungan === "SANDBOX" ? "Sandbox" : "Produksi"}</Badge>
                <Switch
                  checked={u.aktif}
                  disabled={!bolehUbah || ubah.isPending}
                  label={u.aktif ? "Aktif" : "Nonaktif"}
                  onChange={async (v) => {
                    try {
                      await ubah.mutateAsync({ kode: u.kode, aktif: v });
                      toast.success(`${u.nama} ${v ? "diaktifkan" : "dinonaktifkan"}`);
                    } catch (e) {
                      toastGagal(e);
                    }
                  }}
                />
              </li>
            ))}
          </ul>
        </Card>
        <div className="space-y-5">
          <Card>
            <CardHeader title="Status antrean per fase" />
            <div className="space-y-3">
              {data.antrean.map((a) => (
                <div key={a.fase}>
                  <Link href={`/satusehat?tab=antrian&status=SEMUA&fase=${a.fase}`} className="text-sm font-semibold hover:underline">{FASE_LABEL[a.fase]}</Link>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {Object.keys(a.status).length === 0 ? (
                      <span className="text-xs text-muted">Belum ada antrean</span>
                    ) : (
                      (Object.entries(a.status) as [StatusAntrian, number][]).map(([st, n]) => <Badge key={st} tone={STATUS_ANTRIAN[st].tone}>{STATUS_ANTRIAN[st].label}: {n}</Badge>)
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>
          {can("satusehat.kirim") && (
            <Card>
              <CardHeader title="Pindai data lama" description="Antrekan use case untuk kunjungan selesai (maks. 31 hari) yang datanya sudah ada." />
              <div className="space-y-3">
                <Field label="Dari" error={err.dari}><Input type="date" value={pindai.dari} max={pindai.sampai} onChange={(e) => setPindai({ ...pindai, dari: e.target.value })} /></Field>
                <Field label="Sampai" error={err.sampai}><Input type="date" value={pindai.sampai} min={pindai.dari} max={hariIni} onChange={(e) => setPindai({ ...pindai, sampai: e.target.value })} /></Field>
                <Field label="Fase">
                  <Select value={pindai.fase} onChange={(e) => setPindai({ ...pindai, fase: e.target.value })} options={[{ value: "", label: "Semua fase" }, ...data.antrean.map((a) => ({ value: a.fase, label: FASE_LABEL[a.fase] }))]} />
                </Field>
                <Button
                  icon={<ScanSearch />}
                  loading={jalan.isPending}
                  onClick={async () => {
                    setErr({});
                    try {
                      toast.success((await jalan.mutateAsync()).pesan);
                    } catch (e) {
                      toastGagal(e, { setFields: setErr });
                    }
                  }}
                >
                  Pindai & antrekan
                </Button>
              </div>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
