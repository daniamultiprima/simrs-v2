"use client";

/**
 * Tab INTEGRASI — jejak pertukaran data kunjungan ini dengan sistem eksternal (baca saja):
 *  - SATUSEHAT: status kirim per fase, percobaan, galat/prasyarat, ID resource, bundle & respons
 *    (komponen yang sama dengan /satusehat/kunjungan/[id]).
 *  - BPJS: SEP & dokumen VClaim (SPRI, surat kontrol, rujukan), TaskID antrean online, status klaim/E-Klaim,
 *    dan log panggilan bridging yang terkait kunjungan ini (backend GET /bpjs/riwayat-kunjungan/:kid).
 * Setiap bagian hanya tampil bagi pemegang izin terkait.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Cable, FileCheck2, ListChecks, ReceiptText, ScrollText } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { tanggal, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, DescList } from "@/components/ui/card";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { KunjunganSatusehatPage } from "@/features/satusehat/kunjungan-detail";
import { RujukanKhususDialog } from "@/features/bpjs/rujukan-khusus";
import type { KunjunganDetail } from "../types";

/** Izin tab (cermin backend: satusehat module `lihat` & bpjs/riwayat-kunjungan IZIN_RIWAYAT_BPJS). */
export const IZIN_SATUSEHAT_TAB = ["satusehat.lihat", "satusehat.kirim", "satusehat.mapping"] as const;
export const IZIN_BPJS_TAB = ["bpjs.lihat", "bpjs.sep", "bpjs.monitoring", "bpjs.antrean", "klaim.lihat", "sistem.integrasi"] as const;

type RiwayatBpjs = {
  kunjungan: { id: number; jenis: string; no_registrasi: string; no_sep: string | null; no_kartu: string | null; no_rujukan: string | null; penjamin_nama: string | null; penjamin_jenis: string | null };
  dokumen: { id: number; jenis: string; nomor: string; kunjungan_id: number | null; tanggal: string | null; status: string; created_at: string; updated_at: string }[];
  antrean: { id: number; kode: string; kode_booking: string; status: string; created_at: string }[];
  booking: { kode_booking: string; sumber: string; status: string; nomor_antrean: string; tanggal_periksa: string; checkin_at: string | null; terkirim_bpjs: number; respon_bpjs: string | null }[];
  taskid: { task_id: number; waktu: string; terkirim_bpjs: number; respon_bpjs: string | null; percobaan: number; terakhir_coba: string | null }[];
  klaim: null | {
    id: number;
    no_sep: string | null;
    status: string;
    kode_grup: string | null;
    deskripsi_grup: string | null;
    tgl_kirim: string | null;
    tgl_verifikasi: string | null;
    tgl_bayar: string | null;
    eklaim_status_kode: string | null;
    eklaim_status_nama: string | null;
    eklaim_status_at: string | null;
    catatan_verifikator: string | null;
    updated_at: string;
    riwayat: { dari_status: string | null; ke_status: string; catatan: string | null; created_at: string; pengguna_nama: string | null }[];
  };
  log: {
    id: number;
    kode: string;
    arah: string;
    method: string | null;
    endpoint: string | null;
    status_http: number | null;
    kode_respon: string | null;
    pesan: string | null;
    durasi_ms: number | null;
    created_at: string;
    pengguna_nama: string | null;
    request?: unknown;
    response?: unknown;
  }[];
  log_terpotong: boolean;
  log_isi: boolean;
  pengenal_log: string[];
};

/** TaskID Antrean RS (katalog BPJS). */
const TASK_LABEL: Record<number, string> = {
  1: "Mulai tunggu admisi",
  2: "Mulai pelayanan admisi",
  3: "Selesai admisi / mulai tunggu poli",
  4: "Mulai dilayani poli",
  5: "Selesai poli / mulai tunggu farmasi",
  6: "Mulai pelayanan farmasi",
  7: "Obat selesai disiapkan",
  99: "Batal",
};

const DOKUMEN_LABEL: Record<string, string> = {
  SEP: "SEP",
  RUJUKAN_KELUAR: "Rujukan keluar",
  RUJUKAN_KHUSUS: "Rujukan khusus",
  SURAT_KONTROL: "Surat kontrol",
  SPRI: "SPRI",
  PRB: "PRB",
  LPK: "LPK",
  PENGAJUAN_SEP: "Pengajuan SEP",
};

const KLAIM_TONE: Record<string, Tone> = { DIBAYAR: "success", LAYAK: "success", TERKIRIM: "info", FINAL: "info", PENDING: "warning", DISPUTE: "warning", TIDAK_LAYAK: "danger" };

const logGagal = (l: RiwayatBpjs["log"][number]) => (l.status_http != null && l.status_http >= 400) || (l.kode_respon != null && !["200", "OK", "1"].includes(l.kode_respon));

function JsonBlock({ value }: { value: unknown }) {
  if (value == null || value === "") return <p className="text-xs text-muted">-</p>;
  return (
    <pre className="scrollbar-thin max-h-80 overflow-auto rounded-lg bg-slate-950 p-3 text-[11px] leading-relaxed text-slate-100">
      {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
    </pre>
  );
}

export function IntegrasiTab({ kunjungan }: { kunjungan: KunjunganDetail }) {
  const { can } = useAuth();
  const ss = can(...IZIN_SATUSEHAT_TAB);
  const bpjs = can(...IZIN_BPJS_TAB);
  return (
    <div className="space-y-8">
      {bpjs && <BpjsSection kunjunganId={kunjungan.id} />}
      {ss && (
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wide text-muted">
            <Cable className="size-4" /> SATUSEHAT
          </h2>
          <KunjunganSatusehatPage id={kunjungan.id} embedded />
        </section>
      )}
    </div>
  );
}

function BpjsSection({ kunjunganId }: { kunjunganId: number }) {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["bpjs", "riwayat-kunjungan", kunjunganId],
    queryFn: ({ signal }) => api.get<RiwayatBpjs>(`/bpjs/riwayat-kunjungan/${kunjunganId}`, undefined, signal),
  });
  const [buka, setBuka] = useState<string | null>(null);
  const { can } = useAuth();
  const [khusus, setKhusus] = useState(false);
  // Diagnosis kunjungan untuk prefill rujukan khusus (primer + sekunder pertama).
  const dx = useQuery({
    queryKey: ["rme", kunjunganId, "diagnosa", "rujukan-khusus"],
    queryFn: ({ signal }) => api.get<{ icd10_kode: string; tipe: string }[]>(`/rme/kunjungan/${kunjunganId}/diagnosa`, undefined, signal),
    enabled: khusus,
  });
  const dxPrimer = dx.data?.find((d) => d.tipe === "PRIMER")?.icd10_kode ?? null;
  const dxSekunder = dx.data?.find((d) => d.tipe === "SEKUNDER")?.icd10_kode ?? null;

  return (
    <section className="space-y-3">
      <h2 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wide text-muted">
        <Cable className="size-4" /> BPJS Kesehatan
      </h2>
      {isLoading ? (
        <Spinner />
      ) : error || !data ? (
        <ErrorState message={errorMessage(error)} error={error} onRetry={refetch} />
      ) : (
        <>
          {data.kunjungan.penjamin_jenis !== "BPJS" && !data.dokumen.length && !data.taskid.length && !data.log.length && (
            <Alert tone="info">Penjamin kunjungan ini {data.kunjungan.penjamin_nama ?? "-"} (bukan JKN) — tidak ada aktivitas bridging BPJS.</Alert>
          )}

          <div className="grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader
                title="SEP & dokumen VClaim"
                icon={<FileCheck2 />}
                actions={
                  data.kunjungan.penjamin_jenis === "BPJS" && can("bpjs.rujukan") ? (
                    <Button size="sm" variant="outline" onClick={() => setKhusus(true)}>
                      Rujukan khusus
                    </Button>
                  ) : undefined
                }
              />
              <DescList
                cols={2}
                items={[
                  { label: "No. SEP kunjungan", value: data.kunjungan.no_sep ? <span className="tabular">{data.kunjungan.no_sep}</span> : "Belum terbit" },
                  { label: "No. kartu", value: <span className="tabular">{data.kunjungan.no_kartu ?? "-"}</span> },
                  { label: "No. rujukan", value: <span className="tabular">{data.kunjungan.no_rujukan ?? "-"}</span> },
                  { label: "Penjamin", value: data.kunjungan.penjamin_nama },
                ]}
              />
              {data.dokumen.length ? (
                <ul className="mt-4 divide-y divide-border border-t border-border">
                  {data.dokumen.map((d) => (
                    <li key={d.id} className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
                      <Badge tone={d.jenis === "SEP" ? "primary" : "neutral"}>{DOKUMEN_LABEL[d.jenis] ?? d.jenis}</Badge>
                      <span className="tabular font-semibold">{d.nomor}</span>
                      {d.kunjungan_id !== kunjunganId && d.kunjungan_id && <span className="text-xs text-muted">(kunjungan asal)</span>}
                      <span className="ml-auto text-xs text-muted">
                        {d.tanggal ? tanggal(d.tanggal) : tanggalJam(d.created_at)} · {d.status.toLowerCase()}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 border-t border-border pt-3 text-sm text-muted">Belum ada dokumen VClaim tersimpan untuk kunjungan ini.</p>
              )}
            </Card>

            <Card>
              <CardHeader
                title="Klaim JKN / E-Klaim"
                icon={<ReceiptText />}
                actions={data.klaim ? <Badge tone={KLAIM_TONE[data.klaim.status] ?? "neutral"} dot>{data.klaim.status.replace("_", " ").toLowerCase()}</Badge> : null}
              />
              {data.klaim ? (
                <>
                  <DescList
                    cols={2}
                    items={[
                      { label: "No. SEP klaim", value: <span className="tabular">{data.klaim.no_sep ?? "-"}</span> },
                      { label: "Status E-Klaim", value: data.klaim.eklaim_status_nama ? `${data.klaim.eklaim_status_nama}${data.klaim.eklaim_status_at ? ` · ${tanggalJam(data.klaim.eklaim_status_at)}` : ""}` : "-" },
                      { label: "Grup (INA-CBG/iDRG)", value: data.klaim.kode_grup ? `${data.klaim.kode_grup}${data.klaim.deskripsi_grup ? ` — ${data.klaim.deskripsi_grup}` : ""}` : "-" },
                      { label: "Kirim · verifikasi · bayar", value: [data.klaim.tgl_kirim, data.klaim.tgl_verifikasi, data.klaim.tgl_bayar].map((t) => (t ? tanggal(t) : "-")).join(" · ") },
                    ]}
                  />
                  {data.klaim.catatan_verifikator && (
                    <Alert tone="warning" className="mt-3">
                      Catatan verifikator: {data.klaim.catatan_verifikator}
                    </Alert>
                  )}
                  {data.klaim.riwayat.length > 0 && (
                    <ul className="mt-4 space-y-1.5 border-t border-border pt-3 text-xs">
                      {data.klaim.riwayat.slice(0, 8).map((r, i) => (
                        <li key={i} className="flex gap-2">
                          <span className="tabular shrink-0 text-muted">{tanggalJam(r.created_at)}</span>
                          <span>
                            {r.dari_status && r.dari_status !== r.ke_status ? `${r.dari_status} → ` : ""}
                            <b>{r.ke_status}</b>
                            {r.catatan ? ` · ${r.catatan}` : ""}
                            {r.pengguna_nama ? <span className="text-muted"> · {r.pengguna_nama}</span> : null}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              ) : (
                <p className="text-sm text-muted">Belum ada berkas klaim untuk kunjungan ini.</p>
              )}
            </Card>
          </div>

          <Card padded={false}>
            <div className="p-5 pb-3">
              <CardHeader
                className="mb-0"
                title="TaskID antrean online"
                description={
                  [...data.antrean.map((a) => a.kode_booking), ...data.booking.map((b) => b.kode_booking)].filter(Boolean).length
                    ? `Kode booking: ${[...new Set([...data.antrean.map((a) => a.kode_booking), ...data.booking.map((b) => b.kode_booking)])].join(", ")}`
                    : "Kunjungan ini tidak memiliki kode booking antrean online (TaskID tidak dikirim)."
                }
                icon={<ListChecks />}
              />
            </div>
            <DataTable
              rows={data.taskid}
              rowKey={(t) => t.task_id}
              empty={<EmptyState title="Belum ada waktu TaskID tercatat" icon={<ListChecks />} className="py-6" />}
              columns={[
                { key: "task", header: "Task", cell: (t) => <span><b className="tabular">{t.task_id}</b> <span className="text-muted">· {TASK_LABEL[t.task_id] ?? "-"}</span></span> },
                { key: "waktu", header: "Waktu", cell: (t) => <span className="tabular whitespace-nowrap">{tanggalJam(t.waktu)}</span> },
                {
                  key: "status",
                  header: "Status kirim",
                  cell: (t) => (t.terkirim_bpjs ? <Badge tone="success" dot>terkirim</Badge> : t.percobaan > 0 ? <Badge tone="danger" dot>gagal ({t.percobaan}×)</Badge> : <Badge tone="warning" dot>menunggu</Badge>),
                },
                { key: "respon", header: "Respons BPJS", cell: (t) => <span className="text-xs text-muted">{t.respon_bpjs ?? "-"}{t.terakhir_coba ? ` · ${tanggalJam(t.terakhir_coba)}` : ""}</span>, hideOnMobile: true },
              ]}
            />
          </Card>

          <Card padded={false}>
            <div className="p-5 pb-3">
              <CardHeader
                className="mb-0"
                title="Log bridging BPJS"
                description={
                  data.pengenal_log.length
                    ? `Panggilan VClaim / Antrean / E-Klaim yang memuat ${data.pengenal_log.join(", ")}. Data pribadi disamarkan.${data.log_terpotong ? " Ditampilkan 200 terbaru." : ""}`
                    : "Belum ada No. SEP / dokumen / kode booking untuk menelusuri log."
                }
                icon={<ScrollText />}
              />
            </div>
            <DataTable
              rows={data.log}
              rowKey={(l) => l.id}
              empty={<EmptyState title="Tidak ada log terkait" icon={<ScrollText />} className="py-6" />}
              columns={[
                { key: "waktu", header: "Waktu", cell: (l) => <span className="tabular whitespace-nowrap text-xs">{tanggalJam(l.created_at)}</span> },
                {
                  key: "endpoint",
                  header: "Layanan",
                  cell: (l) => (
                    <div className="min-w-0">
                      <p className="text-xs font-semibold">
                        {l.kode} · {l.method ?? "-"}
                      </p>
                      <p className="max-w-md truncate text-xs text-muted" title={l.endpoint ?? ""}>
                        {l.endpoint ?? "-"}
                      </p>
                    </div>
                  ),
                },
                {
                  key: "hasil",
                  header: "Hasil",
                  cell: (l) => (
                    <div className="min-w-0">
                      <Badge tone={logGagal(l) ? "danger" : "success"}>{l.kode_respon ?? l.status_http ?? "-"}</Badge>
                      {l.pesan && <p className="mt-1 line-clamp-2 max-w-sm text-xs text-muted">{l.pesan}</p>}
                    </div>
                  ),
                },
                { key: "oleh", header: "Oleh", cell: (l) => <span className="text-xs">{l.pengguna_nama ?? "sistem"}{l.durasi_ms != null ? ` · ${l.durasi_ms} ms` : ""}</span>, hideOnMobile: true },
                {
                  key: "aksi",
                  header: "",
                  align: "right",
                  cell: (l) =>
                    data.log_isi ? (
                      <Button size="xs" variant="ghost" onClick={() => setBuka(buka === `l${l.id}` ? null : `l${l.id}`)}>
                        {buka === `l${l.id}` ? "Tutup" : "Isi"}
                      </Button>
                    ) : null,
                },
              ]}
            />
            {buka && data.log_isi && (() => {
              const l = data.log.find((x) => `l${x.id}` === buka);
              if (!l) return null;
              return (
                <div className="grid gap-3 border-t border-border p-4 lg:grid-cols-2">
                  <div>
                    <p className="mb-1 text-xs font-bold">Request #{l.id}</p>
                    <JsonBlock value={l.request} />
                  </div>
                  <div>
                    <p className="mb-1 text-xs font-bold">Respons</p>
                    <JsonBlock value={l.response} />
                  </div>
                </div>
              );
            })()}
          </Card>
        </>
      )}
      {khusus && !dx.isLoading && (
        <RujukanKhususDialog
          open={khusus}
          onOpenChange={setKhusus}
          noRujukan={data?.kunjungan.no_rujukan}
          diagPrimer={dxPrimer}
          diagSekunder={dxSekunder}
          onSelesai={() => refetch()}
        />
      )}
    </section>
  );
}
