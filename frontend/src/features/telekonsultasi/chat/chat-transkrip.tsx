"use client";

/**
 * TRANSKRIP TELEKONSULTASI DI RME — tab "Telekonsultasi" ruang kerja kunjungan (cara masuk TELEKONSULTASI) &
 * cetak (/cetak/tele-chat/[kunjunganId]). Transkrip chat beserta lampirannya bagian dari rekam medis
 * kunjungan (Permenkes 24/2022): baca saja, tidak dapat diubah/dihapus.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileText, MessageCircle, Printer, Video } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { jam, jenisKelamin, tanggal, tanggalJam, umur } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { MediaViewer } from "@/components/media/media-viewer-lazy";
import { PatientBox, PrintDocument } from "@/components/print/print-layout";
import type { KunjunganDetail } from "@/features/rme/types";
import { STATUS_SESI, durasiTeks, type StatusSesi } from "../api";
import { ukuranBerkas, type LampiranChat, type PesanChat } from "./chat-inti";

export type SesiTranskrip = {
  id: number;
  no_sesi: string;
  jenis: "VIDEO" | "CHAT";
  status: StatusSesi;
  dokter_nama: string;
  unit_nama: string;
  keluhan: string | null;
  persetujuan_at: string | null;
  persetujuan_versi: string | null;
  persetujuan_wali: number;
  dibuka_at: string | null;
  mulai_at: string | null;
  selesai_at: string | null;
  durasi_detik: number | null;
  ringkasan: string | null;
  pesan: PesanChat[];
  lampiran: (LampiranChat & { pengirim: string; dikirim_at: string })[];
};

export function useTranskripTele(kunjunganId: number) {
  return useQuery({ queryKey: ["tele", "transkrip", kunjunganId], queryFn: () => api.get<SesiTranskrip[]>(`/telekonsultasi/chat/kunjungan/${kunjunganId}`) });
}

const urlLampiran = (sesiId: number, id: number) => `/api/v1/telekonsultasi/chat/${sesiId}/lampiran/${id}`;
const labelPengirim = (p: string) => (p === "DOKTER" ? "Dokter" : p === "PASIEN" ? "Pasien" : "Sistem");

export function TeleTranskripPanel({ kunjunganId }: { kunjunganId: number }) {
  const q = useTranskripTele(kunjunganId);
  const [viewer, setViewer] = useState<{ sesi: SesiTranskrip; index: number } | null>(null);
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorState message={errorMessage(q.error)} onRetry={q.refetch} />;
  if (!q.data?.length) return <EmptyState icon={<MessageCircle />} title="Tidak ada sesi telekonsultasi pada kunjungan ini" />;
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <a href={`/cetak/tele-chat/${kunjunganId}`} target="_blank" rel="noopener" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong px-3 text-[13px] font-semibold hover:bg-surface-2">
          <Printer className="size-4" /> Cetak transkrip
        </a>
      </div>
      {q.data.map((s) => (
        <Card key={s.id}>
          <CardHeader
            icon={s.jenis === "CHAT" ? <MessageCircle /> : <Video />}
            title={`${s.jenis === "CHAT" ? "Chat" : "Video"} · ${s.no_sesi}`}
            description={`${s.dokter_nama} · ${s.unit_nama}`}
            actions={<Badge tone={STATUS_SESI[s.status]?.tone ?? "neutral"}>{STATUS_SESI[s.status]?.label ?? s.status}</Badge>}
          />
          <dl className="mb-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
            <div><dt className="text-xs text-muted">Persetujuan telemedis</dt><dd>{s.persetujuan_at ? `${tanggalJam(s.persetujuan_at)} (v${s.persetujuan_versi}${s.persetujuan_wali ? ", wali" : ""})` : "-"}</dd></div>
            <div><dt className="text-xs text-muted">Mulai – selesai</dt><dd>{tanggalJam(s.mulai_at ?? s.dibuka_at)} – {s.selesai_at ? jam(s.selesai_at) : "…"}</dd></div>
            <div><dt className="text-xs text-muted">Durasi</dt><dd>{durasiTeks(s.durasi_detik)}</dd></div>
          </dl>
          {s.keluhan && <p className="mb-2 text-sm"><span className="text-muted">Keluhan awal:</span> {s.keluhan}</p>}
          {s.ringkasan && <p className="mb-3 whitespace-pre-wrap rounded-lg bg-success-soft p-2.5 text-sm"><b>Ringkasan dokter:</b> {s.ringkasan}</p>}
          {s.jenis === "CHAT" && (
            <div className="scrollbar-thin max-h-[480px] space-y-1 overflow-y-auto rounded-xl bg-surface-2/60 p-3">
              {!s.pesan.length && <p className="text-center text-sm text-muted">Belum ada pesan.</p>}
              {s.pesan.map((p) =>
                p.pengirim === "SISTEM" ? (
                  <p key={p.id} className="mx-auto max-w-[90%] whitespace-pre-wrap py-1 text-center text-[11px] text-muted">{p.teks} · {jam(p.dikirim_at)}</p>
                ) : (
                  <div key={p.id} className={cn("flex", p.pengirim === "DOKTER" ? "justify-end" : "justify-start")}>
                    <div className={cn("max-w-[80%] rounded-xl px-2.5 py-1.5 text-sm", p.pengirim === "DOKTER" ? "bg-primary-soft" : "bg-surface")}>
                      <p className="text-[10.5px] font-semibold text-muted">{labelPengirim(p.pengirim)}{p.oleh_wali ? " (keluarga/wali)" : ""} · {tanggalJam(p.dikirim_at)}</p>
                      {p.lampiran && (
                        <button type="button" className="my-1 flex items-center gap-1.5 text-left font-semibold text-primary-600" onClick={() => setViewer({ sesi: s, index: s.lampiran.findIndex((l) => l.id === p.lampiran!.id) })}>
                          <FileText className="size-4" /> {p.lampiran.nama} ({ukuranBerkas(p.lampiran.ukuran)})
                        </button>
                      )}
                      {p.teks && <p className="whitespace-pre-wrap break-words">{p.teks}</p>}
                    </div>
                  </div>
                ),
              )}
            </div>
          )}
          {s.lampiran.length > 0 && <p className="mt-2 text-xs text-muted">{s.lampiran.length} lampiran dikirim selama sesi.</p>}
        </Card>
      ))}
      <MediaViewer
        files={(viewer?.sesi.lampiran ?? []).map((l) => ({ url: urlLampiran(viewer!.sesi.id, l.id), name: l.nama, mime: l.mime, caption: `${labelPengirim(l.pengirim)} · ${tanggalJam(l.dikirim_at)}` }))}
        index={Math.max(0, viewer?.index ?? 0)}
        open={Boolean(viewer)}
        onOpenChange={(o) => !o && setViewer(null)}
      />
    </div>
  );
}

/** Cetak transkrip telekonsultasi kunjungan. */
export function TeleTranskripPrint({ id }: { id: number }) {
  const k = useQuery({ queryKey: ["kunjungan", "detail", id], queryFn: () => api.get<KunjunganDetail>(`/kunjungan/${id}`) });
  const t = useTranskripTele(id);
  return (
    <PrintDocument title="TRANSKRIP TELEKONSULTASI" nomor={k.data?.no_registrasi} loading={k.isLoading || t.isLoading} error={k.error ? errorMessage(k.error) : t.error ? errorMessage(t.error) : null}>
      {k.data && (
        <>
          <PatientBox
            rows={[
              ["Nama pasien", k.data.pasien_nama],
              ["No. RM", k.data.no_rm],
              ["Tgl. lahir / umur", `${tanggal(k.data.tanggal_lahir)} / ${umur(k.data.tanggal_lahir)}`],
              ["Jenis kelamin", jenisKelamin(k.data.jenis_kelamin)],
              ["No. registrasi", k.data.no_registrasi],
              ["Poli / DPJP", `${k.data.unit_nama ?? "-"} / ${k.data.dokter_nama ?? "-"}`],
            ]}
          />
          {(t.data ?? []).map((s) => (
            <section key={s.id} className="mb-4 break-inside-avoid-page text-[9.5pt]">
              <p className="mb-1 font-bold">
                {s.jenis === "CHAT" ? "Chat" : "Video"} {s.no_sesi} · {s.dokter_nama} · {STATUS_SESI[s.status]?.label ?? s.status}
              </p>
              <p className="mb-1">
                Persetujuan telemedis: {s.persetujuan_at ? `${tanggalJam(s.persetujuan_at)} (versi ${s.persetujuan_versi}${s.persetujuan_wali ? ", oleh wali" : ""})` : "-"} · Mulai {tanggalJam(s.mulai_at ?? s.dibuka_at)} · Selesai {tanggalJam(s.selesai_at)} · Durasi {durasiTeks(s.durasi_detik)}
              </p>
              {s.ringkasan && <p className="mb-1 whitespace-pre-wrap"><b>Ringkasan dokter:</b> {s.ringkasan}</p>}
              {s.jenis === "CHAT" && (
                <table className="w-full border-collapse leading-snug">
                  <thead>
                    <tr className="bg-black/5">
                      <th className="w-[28mm] border border-black/40 px-1 py-0.5 text-left">Waktu</th>
                      <th className="w-[20mm] border border-black/40 px-1 py-0.5 text-left">Pengirim</th>
                      <th className="border border-black/40 px-1 py-0.5 text-left">Isi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.pesan.map((p) => (
                      <tr key={p.id} className="break-inside-avoid align-top">
                        <td className="border border-black/40 px-1 py-0.5">{tanggalJam(p.dikirim_at)}</td>
                        <td className="border border-black/40 px-1 py-0.5">{labelPengirim(p.pengirim)}{p.oleh_wali ? " (wali)" : ""}</td>
                        <td className="whitespace-pre-wrap border border-black/40 px-1 py-0.5">
                          {p.lampiran && <i>[Lampiran: {p.lampiran.nama}, {ukuranBerkas(p.lampiran.ukuran)}] </i>}
                          {p.teks}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          ))}
          {!t.data?.length && !t.isLoading && <p>Tidak ada sesi telekonsultasi pada kunjungan ini.</p>}
        </>
      )}
    </PrintDocument>
  );
}
