"use client";

/**
 * TTE VIA SATUSEHAT (N2-16a, Playbook TTE v1.1 — SANDBOX). Dokumen final (TTE PSrE / persetujuan
 * bertanda tangan) dikirim sebagai [Composition (+Consent) | resource terkirim] → Provenance → Task
 * electronic-sign-doc; penanda tangan memindai QR "Task/{id}" di aplikasi SATUSEHAT Mobile.
 * Jenis dokumen v2 dipetakan ke jenis playbook (dapat dipilih bila lebih dari satu kemungkinan).
 */
import { useState } from "react";
import { useQuery, keepPreviousData, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Eye, RefreshCw, Send } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Select } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { QrCode } from "@/components/media/qr-code";
import { LabelFase } from "@/features/satusehat/interop-page";

type StatusSs = "DRAFT" | "PROSES" | "MENUNGGU_TTD" | "DITANDATANGANI" | "DITOLAK" | "GAGAL_TTD" | "GAGAL";
const STATUS: Record<StatusSs | "BELUM", { label: string; tone: "neutral" | "info" | "warning" | "success" | "danger" }> = {
  BELUM: { label: "Belum dikirim", tone: "neutral" },
  DRAFT: { label: "Draf", tone: "neutral" },
  PROSES: { label: "Diproses", tone: "info" },
  MENUNGGU_TTD: { label: "Menunggu tanda tangan", tone: "warning" },
  DITANDATANGANI: { label: "Ditandatangani", tone: "success" },
  DITOLAK: { label: "Ditolak penanda tangan", tone: "danger" },
  GAGAL_TTD: { label: "Penandatanganan gagal", tone: "danger" },
  GAGAL: { label: "Gagal kirim", tone: "danger" },
};
type Row = {
  sumber: "TTE" | "CONSENT";
  sumber_id: number;
  jenis_v2: string;
  judul: string;
  waktu: string | null;
  pasien_nama: string;
  no_rm: string;
  no_registrasi: string | null;
  ss_id: number | null;
  jenis: string | null;
  ss_status: StatusSs | null;
  task_id: string | null;
  pesan: string | null;
};
type Detail = {
  sumber: { sumber: "TTE" | "CONSENT"; id: number; jenis_v2: string; judul: string; kunjungan_id: number | null; pasien_ihs: string | null; nakes: { ihs: string; nama: string }[]; pasien_default: boolean };
  jenis_bawaan: string | null;
  jenis_boleh: { kode: string; no: number; nama: string; kelompok: "CONSENT" | "COMPOSITION" | "TARGET" }[];
  target: { id: string; type: string; label: string }[];
  satusehat: {
    id: number;
    jenis: string;
    status: StatusSs;
    task_id: string | null;
    provenance_id: string | null;
    composition_id: string | null;
    consent_id: string | null;
    target_type: string | null;
    target_id: string | null;
    hasil_kode: string | null;
    pesan: string | null;
    penanda_tangan: { peran: string; agen: string; tanda_tangan_display: string; reference: string; nama: string | null }[] | null;
    prasyarat: string[] | null;
    dicek_at: string | null;
  } | null;
};

const keys = ["tte", "satusehat"] as const;

function KirimModal({ row, onClose }: { row: Row; onClose: () => void }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const path = `/tte/satusehat/${row.sumber.toLowerCase()}/${row.sumber_id}`;
  const { data: d, isLoading, error, refetch } = useQuery({ queryKey: [...keys, "detail", row.sumber, row.sumber_id], queryFn: () => api.get<Detail>(path) });
  const [jenis, setJenis] = useState<string | null>(null);
  const [target, setTarget] = useState<string>("");
  const [pasienTtd, setPasienTtd] = useState<boolean | null>(null);
  const kirim = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post<Detail>(`${path}/kirim`, body),
    onSuccess: (data) => {
      qc.setQueryData([...keys, "detail", row.sumber, row.sumber_id], data);
      qc.invalidateQueries({ queryKey: [...keys, "list"] });
    },
  });
  const cek = useMutation({
    mutationFn: () => api.post<Detail["satusehat"]>(`${path}/cek`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys });
    },
  });
  const boleh = can("tte.kelola", "tte.unggah", "satusehat_interop.kirim");
  const ss = d?.satusehat;
  const jenisPilih = jenis ?? ss?.jenis ?? d?.jenis_bawaan ?? "";
  const kelompok = d?.jenis_boleh.find((x) => x.kode === jenisPilih)?.kelompok;
  const bisaKirim = boleh && (!ss || ["DRAFT", "GAGAL", "DITOLAK", "GAGAL_TTD"].includes(ss.status));
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="lg" title={`TTE SATUSEHAT — ${row.judul}`} description={`${row.pasien_nama} · RM ${row.no_rm}${row.no_registrasi ? ` · ${row.no_registrasi}` : ""}`}>
      {isLoading ? (
        <Skeleton className="h-48" />
      ) : error || !d ? (
        <ErrorState message={errorMessage(error)} onRetry={refetch} />
      ) : (
        <div className="space-y-4 text-sm">
          {ss && (
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={STATUS[ss.status].tone} dot>{STATUS[ss.status].label}</Badge>
              {ss.pesan && <span className="text-muted">{ss.pesan}</span>}
            </div>
          )}
          {ss?.task_id && ss.status === "MENUNGGU_TTD" && (
            <div className="flex flex-wrap items-center gap-4 rounded-xl border border-border p-3">
              <QrCode value={`Task/${ss.task_id}`} size={140} />
              <div className="space-y-1">
                <p className="font-semibold">Pindai dengan aplikasi SATUSEHAT Mobile</p>
                <p className="text-xs text-muted">Task/{ss.task_id}</p>
                <p className="text-xs">Penanda tangan: {(ss.penanda_tangan ?? []).map((p) => `${p.peran}${p.nama ? ` (${p.nama})` : ""}`).join(", ")}</p>
                <Button size="xs" variant="outline" icon={<RefreshCw />} loading={cek.isPending} onClick={async () => {
                  try {
                    const r = await cek.mutateAsync();
                    toast.success(STATUS[(r?.status ?? "MENUNGGU_TTD") as StatusSs].label);
                  } catch (e) {
                    toastGagal(e);
                  }
                }}>
                  Cek status
                </Button>
              </div>
            </div>
          )}
          {ss?.prasyarat?.length ? (
            <Alert tone="info" title="Penanda tangan yang tidak dapat disertakan">
              <ul className="list-disc pl-5">{ss.prasyarat.map((p) => <li key={p}>{p}</li>)}</ul>
            </Alert>
          ) : null}
          {bisaKirim && (
            <div className="space-y-3 rounded-xl border border-border p-3">
              <Field label="Jenis dokumen playbook TTE" required hint={`Dokumen v2: ${d.sumber.jenis_v2}`}>
                <Select value={jenisPilih} disabled={Boolean(ss?.composition_id || ss?.target_id)} onChange={(e) => { setJenis(e.target.value); setTarget(""); }}>
                  <option value="">— pilih —</option>
                  {d.jenis_boleh.map((j) => (
                    <option key={j.kode} value={j.kode}>{`${j.no}. ${j.nama}`}</option>
                  ))}
                </Select>
              </Field>
              {kelompok === "TARGET" && (
                <Field label="Resource SATUSEHAT yang ditandatangani" hint="Resource yang SUDAH terkirim pada fase terkait (resume / lab / radiologi / resep / SPRI)">
                  {jenisPilih === (ss?.jenis ?? d.jenis_bawaan) && d.target.length ? (
                    <Select value={target} onChange={(e) => setTarget(e.target.value)}>
                      <option value="">{d.target.length === 1 ? `Otomatis: ${d.target[0].label}` : "— pilih —"}</option>
                      {d.target.map((t) => (
                        <option key={t.id} value={t.id}>{`${t.label} (${t.type}/${t.id})`}</option>
                      ))}
                    </Select>
                  ) : (
                    <p className="text-xs text-muted">Daftar resource dimuat setelah jenis tersimpan; bila hanya satu resource terkirim, dipilih otomatis.</p>
                  )}
                </Field>
              )}
              {kelompok !== "TARGET" && (
                <Checkbox label="Pasien menandatangani sendiri (Patient ber-IHS)" checked={pasienTtd ?? d.sumber.pasien_default} onChange={(e) => setPasienTtd(e.target.checked)} />
              )}
              <Button
                icon={<Send />}
                disabled={!jenisPilih}
                loading={kirim.isPending}
                onClick={async () => {
                  try {
                    const r = await kirim.mutateAsync({ jenis: jenisPilih, target_id: target || undefined, pasien_menandatangani: pasienTtd ?? d.sumber.pasien_default });
                    toast.success(r.satusehat?.status === "MENUNGGU_TTD" ? "Task penandatanganan dibuat — pindai QR di SATUSEHAT Mobile" : "Terkirim");
                  } catch (e) {
                    toastGagal(e);
                  }
                }}
              >
                {ss ? "Kirim ulang ke SATUSEHAT" : "Kirim ke SATUSEHAT"}
              </Button>
            </div>
          )}
          {ss && (
            <dl className="grid gap-2 text-xs sm:grid-cols-2">
              {ss.composition_id && <div><dt className="text-muted">Composition</dt><dd className="font-mono">{ss.composition_id}</dd></div>}
              {ss.consent_id && <div><dt className="text-muted">Consent</dt><dd className="font-mono">{ss.consent_id}</dd></div>}
              {ss.target_type && ss.target_type !== "Composition" && <div><dt className="text-muted">Target</dt><dd className="font-mono">{ss.target_type}/{ss.target_id}</dd></div>}
              {ss.provenance_id && <div><dt className="text-muted">Provenance</dt><dd className="font-mono">{ss.provenance_id}</dd></div>}
              {ss.dicek_at && <div><dt className="text-muted">Dicek</dt><dd>{tanggalJam(ss.dicek_at)}</dd></div>}
            </dl>
          )}
        </div>
      )}
    </Modal>
  );
}

export function SatusehatTteTab() {
  const [status, setStatus] = useState("");
  const [sumber, setSumber] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [buka, setBuka] = useState<Row | null>(null);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: [...keys, "list", { status, sumber, q, page }],
    queryFn: () => api.list<Row>("/tte/satusehat/dokumen", { status: status || undefined, sumber: sumber || undefined, q: q || undefined, page }),
    placeholderData: keepPreviousData,
  });
  const columns: Column<Row>[] = [
    { key: "dok", header: "Dokumen", cell: (r) => (<div><p className="font-semibold">{r.judul}</p><p className="text-xs text-muted">{r.sumber === "CONSENT" ? "Persetujuan" : "Dokumen TTE"} · {r.jenis_v2}{r.waktu ? ` · ${tanggalJam(r.waktu)}` : ""}</p></div>) },
    { key: "pasien", header: "Pasien", cell: (r) => (<div><p>{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm}{r.no_registrasi ? ` · ${r.no_registrasi}` : ""}</p></div>) },
    { key: "jenis", header: "Jenis playbook", hideOnMobile: true, cell: (r) => <span className="text-xs">{r.jenis ?? <span className="text-warning">perlu dipilih</span>}</span> },
    { key: "status", header: "Status SATUSEHAT", cell: (r) => <Badge tone={STATUS[r.ss_status ?? "BELUM"].tone} dot>{STATUS[r.ss_status ?? "BELUM"].label}</Badge> },
    { key: "aksi", header: "", align: "right", cell: (r) => <Button size="xs" variant="outline" icon={<Eye />} onClick={() => setBuka(r)}>Buka</Button> },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">Playbook Tanda Tangan Elektronik v1.1</span>
        <LabelFase kode="tte" />
      </div>
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Judul, pasien, No. RM" />
          <Select value={sumber} onChange={(e) => { setSumber(e.target.value); setPage(1); }} className="w-44" options={[{ value: "", label: "Semua sumber" }, { value: "TTE", label: "Dokumen TTE" }, { value: "CONSENT", label: "Persetujuan" }]} />
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-52">
            <option value="">Semua status</option>
            {Object.entries(STATUS).map(([k, v]) => (
              <option key={k} value={k}>{v.label}</option>
            ))}
          </Select>
        </div>
        <DataTable columns={columns} rows={data?.data} rowKey={(r) => `${r.sumber}-${r.sumber_id}`} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} empty={<EmptyState title="Belum ada dokumen final" description="Dokumen TTE yang sudah ditandatangani & persetujuan bertanda tangan tampil di sini." />} />
        <Pagination meta={data?.meta} onPageChange={setPage} className="border-t border-border" />
      </Card>
      {buka && <KirimModal row={buka} onClose={() => setBuka(null)} />}
    </div>
  );
}
