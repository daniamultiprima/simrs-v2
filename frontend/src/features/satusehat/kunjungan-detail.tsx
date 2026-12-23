"use client";

/**
 * DETAIL PENGIRIMAN SATUSEHAT SATU KUNJUNGAN — status tiap fase, kekurangan data,
 * ID resource yang diterbitkan SATUSEHAT, isi bundle & respons (untuk penelusuran).
 */
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Eye, Send } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, DescList } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { FASE_LABEL, STATUS_ANTRIAN, useKunjunganSs, useSsMutation, type Fase, type Pratinjau } from "./api";

function JsonBlock({ value }: { value: unknown }) {
  if (!value) return <p className="text-xs text-muted">-</p>;
  return <pre className="scrollbar-thin max-h-96 overflow-auto rounded-lg bg-slate-950 p-3 text-[11px] leading-relaxed text-slate-100">{JSON.stringify(value, null, 2)}</pre>;
}

/**
 * @param embedded true = ditanam di tab "Integrasi" ruang kerja RME (tanpa tautan kembali; judul ringkas).
 */
export function KunjunganSatusehatPage({ id, embedded = false }: { id: number; embedded?: boolean }) {
  const { can } = useAuth();
  const { data, isLoading, error, refetch } = useKunjunganSs(id);
  const kirim = useSsMutation(() => api.post<Record<Fase, string>>(`/satusehat/kunjungan/${id}/kirim`));
  const [preview, setPreview] = useState<Pratinjau | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  const k = data.kunjungan;

  return (
    <div className="space-y-5">
      {!embedded && (
        <Link href="/satusehat?tab=antrian" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-fg">
          <ArrowLeft className="size-4" /> SATUSEHAT
        </Link>
      )}
      <Card>
        <CardHeader
          title={embedded ? "Pengiriman SATUSEHAT" : `${k.pasien_nama} — ${k.no_registrasi}`}
          description={`${k.unit_nama} · ${k.jenis} · ${k.waktu_selesai ? `selesai ${tanggalJam(k.waktu_selesai)}` : `daftar ${tanggalJam(k.waktu_daftar)}`}`}
          actions={
            <>
              <Button
                variant="outline"
                icon={<Eye />}
                loading={loadingPreview}
                onClick={async () => {
                  setLoadingPreview(true);
                  try {
                    setPreview(await api.get<Pratinjau>(`/satusehat/kunjungan/${id}/pratinjau`));
                  } catch (e) {
                    toastGagal(e);
                  } finally {
                    setLoadingPreview(false);
                  }
                }}
              >
                Pratinjau bundle
              </Button>
              {can("satusehat.kirim") && (
                <Button
                  icon={<Send />}
                  loading={kirim.isPending}
                  onClick={async () => {
                    if (kirim.isPending) return;
                    try {
                      const r = await kirim.mutateAsync(undefined);
                      const gagal = Object.entries(r).filter(([, s]) => s === "GAGAL");
                      if (gagal.length) toast.warning(`Gagal: ${gagal.map(([f]) => f).join(", ")} — lihat keterangan`);
                      else toast.success(k.status === "SELESAI" ? "Pengiriman diproses" : "Status Encounter disinkronkan");
                    } catch (e) {
                      toastGagal(e);
                    }
                  }}
                >
                  {k.status === "SELESAI" ? "Kirim sekarang" : "Sinkron status Encounter"}
                </Button>
              )}
            </>
          }
        />
        <DescList cols={3} items={[{ label: "No. RM", value: k.no_rm }, { label: "IHS Number pasien", value: k.ihs_number ?? "Belum ada" }, { label: "Status kunjungan", value: k.status }]} />
      </Card>

      {!data.antrian.length && <Alert tone="info">Belum ada antrean kirim untuk kunjungan ini. Encounter dikirim otomatis saat pendaftaran/mulai dilayani (bila integrasi aktif) dan data klinis saat pasien pulang; atau tekan tombol kirim di atas.</Alert>}

      <div className="grid gap-4 lg:grid-cols-2">
        {data.antrian.map((a) => (
          <Card key={a.id}>
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <p className="font-bold">{FASE_LABEL[a.resource]}</p>
                <p className="text-xs text-muted">
                  {a.attempts}× percobaan · diperbarui {tanggalJam(a.updated_at)}
                </p>
              </div>
              <Badge tone={STATUS_ANTRIAN[a.status].tone} dot>
                {STATUS_ANTRIAN[a.status].label}
              </Badge>
            </div>
            {a.prasyarat?.length ? (
              <Alert tone="danger" title="Data belum lengkap">
                <ul className="list-disc pl-4">
                  {a.prasyarat.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
              </Alert>
            ) : a.last_error ? (
              <Alert tone={a.status === "PENDING" ? "warning" : "danger"}>{a.last_error}</Alert>
            ) : null}
            {a.catatan?.length ? (
              <Alert tone="warning" className="mt-2">
                {a.catatan.join(" · ")}
              </Alert>
            ) : null}
            {a.resource_ids?.length ? (
              <p className="mt-3 text-xs text-muted">
                {a.resource_ids.length} resource terkirim: {[...new Set(a.resource_ids.map((r) => r.type))].join(", ")}
              </p>
            ) : null}
            <div className="mt-3 flex gap-2">
              <Button size="xs" variant="ghost" onClick={() => setOpen(open === `b${a.id}` ? null : `b${a.id}`)}>
                {open === `b${a.id}` ? "Tutup" : "Lihat"} bundle
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setOpen(open === `r${a.id}` ? null : `r${a.id}`)}>
                {open === `r${a.id}` ? "Tutup" : "Lihat"} respons
              </Button>
            </div>
            {open === `b${a.id}` && <JsonBlock value={a.last_bundle} />}
            {open === `r${a.id}` && <JsonBlock value={a.last_response} />}
          </Card>
        ))}
      </div>

      <Card padded={false}>
        <p className="border-b border-border px-4 py-3 text-sm font-bold">Resource di SATUSEHAT ({data.resources.length})</p>
        <DataTable
          rows={data.resources}
          rowKey={(r) => `${r.entitas}-${r.entitas_id}-${r.resource_type}`}
          columns={[
            { key: "resource_type", header: "Resource" },
            { key: "resource_id", header: "ID SATUSEHAT", cell: (r) => <code className="text-xs">{r.resource_id}</code> },
            { key: "entitas", header: "Data SIMRS", cell: (r) => `${r.entitas} #${r.entitas_id}` },
            { key: "created_at", header: "Waktu", cell: (r) => tanggalJam(r.created_at) },
          ]}
        />
      </Card>

      <Modal open={Boolean(preview)} onOpenChange={(o) => !o && setPreview(null)} title="Pratinjau bundle (belum dikirim)" size="xl" dismissable>
        {preview && (
          <div className="space-y-4">
            {(Object.keys(preview) as Fase[]).map((f) => (
              <div key={f}>
                <p className="mb-1 font-bold">
                  {FASE_LABEL[f]} — {preview[f].entry} resource
                </p>
                {preview[f].missing.length > 0 && <Alert tone="danger">{preview[f].missing.join(" · ")}</Alert>}
                {preview[f].warnings.length > 0 && <Alert tone="warning" className="mt-1">{preview[f].warnings.join(" · ")}</Alert>}
                {preview[f].entry > 0 && <JsonBlock value={preview[f].bundle} />}
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
