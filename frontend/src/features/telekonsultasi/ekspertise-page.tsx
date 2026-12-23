"use client";

/**
 * TELE-EKSPERTISE ANTAR-RS (N3-03b) — RS diampu (spoke) meminta ekspertise ke RS pengampu (hub).
 *  - Masuk  : permintaan dari RS diampu → terima / tunda / stabilisasi / tolak beralasan → jawab.
 *  - Keluar : permintaan RS ini (dari kunjungan; bisa dari konsul internal) + lampiran hasil penunjang
 *             final → jawaban pengampu → tindak lanjut (rujukan keluar ditautkan) → selesai.
 *  - Mitra  : daftar RS pengampu/diampu (mode API ber-HMAC sesama SIMRS v2, atau MANUAL).
 * Identitas pasien ke mitra hanya inisial, umur & jenis kelamin; teks klinis disamarkan server.
 */
import { useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Building2, Handshake, Inbox, KeyRound, Plus, RefreshCcw, Send, Waypoints } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam, tanggalSingkat } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { RujukanForm } from "@/features/rujukan/rujukan-form";
import type { Option } from "@/lib/types";
import { STATUS_EKS, URGENSI, umurPasienEks, type Ekspertise, type EkspertiseRingkas, type Mitra } from "./api";

export function EkspertisePage() {
  const { can } = useAuth();
  const params = useSearchParams();
  const router = useRouter();
  const [tab, setTab] = useState(params.get("baru") ? "keluar" : "masuk");
  const prefill = params.get("baru") ? { kunjunganId: Number(params.get("kunjungan_id")) || null, konsulId: Number(params.get("konsul_id")) || null } : null;
  const [baru, setBaru] = useState<null | { kunjunganId: number | null; konsulId: number | null; arah: "KELUAR" | "MASUK" }>(prefill ? { ...prefill, arah: "KELUAR" } : null);
  const tutupBaru = () => {
    setBaru(null);
    if (params.get("baru")) router.replace("/tele-ekspertise");
  };
  return (
    <div className="space-y-6">
      <PageHeader
        title="Tele-ekspertise Antar-RS"
        description="Konsultasi RS diampu ke RS pengampu (hub–spoke): penerimaan, penundaan, stabilisasi, penolakan beralasan, jawaban & rekomendasi rujukan."
        actions={
          can("telekonsultasi.ekspertise") && (
            <div className="flex flex-wrap gap-2">
              <Button icon={<Send />} onClick={() => setBaru({ kunjunganId: null, konsulId: null, arah: "KELUAR" })}>Minta ekspertise</Button>
              <Button variant="outline" icon={<Inbox />} onClick={() => setBaru({ kunjunganId: null, konsulId: null, arah: "MASUK" })}>Catat permintaan masuk</Button>
            </div>
          )
        }
      />
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "masuk", label: "Masuk (RS ini pengampu)", icon: <Inbox /> },
          { value: "keluar", label: "Keluar (permintaan RS ini)", icon: <Send /> },
          { value: "mitra", label: "RS mitra", icon: <Building2 />, hidden: !can("telekonsultasi.mitra") },
        ]}
      >
        <TabPanel value="masuk" className="pt-5">
          <DaftarEkspertise arah="MASUK" />
        </TabPanel>
        <TabPanel value="keluar" className="pt-5">
          <DaftarEkspertise arah="KELUAR" />
        </TabPanel>
        <TabPanel value="mitra" className="pt-5">
          <MitraPanel />
        </TabPanel>
      </Tabs>
      {baru && <FormBaru awal={baru} onClose={tutupBaru} />}
    </div>
  );
}

// =============================================================================
// Daftar & detail
// =============================================================================
function DaftarEkspertise({ arah }: { arah: "MASUK" | "KELUAR" }) {
  const [status, setStatus] = useState("TERBUKA");
  const [q, setQ] = useState("");
  const [detailId, setDetailId] = useState<number | null>(null);
  const data = useQuery({
    queryKey: ["tele", "ekspertise", arah, status, q],
    queryFn: () => api.get<EkspertiseRingkas[]>("/telekonsultasi/ekspertise", { arah, status: status || undefined, q: q || undefined }),
    refetchInterval: 30_000,
  });
  const kolom: Column<EkspertiseRingkas>[] = [
    { key: "no", header: "No. / waktu", cell: (e) => <><p className="font-mono text-xs font-semibold">{e.no_permintaan}</p><p className="text-xs text-muted">{tanggalJam(e.created_at)}</p></> },
    { key: "mitra", header: arah === "MASUK" ? "RS diampu" : "RS pengampu", cell: (e) => <><p className="font-semibold">{e.mitra_nama}</p><p className="text-xs text-muted">{e.mitra_mode === "API" ? "Terhubung API" : "Manual"}</p></> },
    {
      key: "pasien",
      header: "Pasien",
      cell: (e) => (arah === "KELUAR" ? <><p>{e.pasien_nama ?? "-"}</p><p className="text-xs text-muted">RM {e.no_rm ?? "-"}</p></> : <p>{e.pasien_inisial ?? "-"} · {e.pasien_jk ?? "-"} · {umurPasienEks(e)}</p>),
    },
    { key: "layanan", header: "Layanan", hideOnMobile: true, cell: (e) => e.layanan },
    {
      key: "status",
      header: "Status",
      cell: (e) => (
        <div className="flex flex-wrap gap-1">
          <Badge tone={URGENSI[e.urgensi].tone}>{URGENSI[e.urgensi].label}</Badge>
          <Badge tone={STATUS_EKS[e.status].tone}>{STATUS_EKS[e.status].label}</Badge>
          {e.saran_rujuk ? <Badge tone="danger">Saran rujuk</Badge> : null}
          {e.sinkron === "GAGAL" ? <Badge tone="danger">Gagal kirim</Badge> : e.sinkron === "MENUNGGU" ? <Badge tone="warning">Menunggu kirim</Badge> : null}
        </div>
      ),
    },
  ];
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-end gap-3 border-b border-border p-3">
        <Field label="Status">
          <Select value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: "TERBUKA", label: "Berjalan" }, { value: "", label: "Semua" }, ...Object.entries(STATUS_EKS).map(([value, s]) => ({ value, label: s.label }))]} />
        </Field>
        <Field label="Cari">
          <Input value={q} maxLength={60} onChange={(e) => setQ(e.target.value)} placeholder="No. permintaan / layanan / RS / No. RM" />
        </Field>
      </div>
      <DataTable columns={kolom} rows={data.data} rowKey={(e) => e.id} loading={data.isLoading} error={data.error ? errorMessage(data.error) : null} onRetry={data.refetch} onRowClick={(e) => setDetailId(e.id)} empty="Tidak ada permintaan" />
      {detailId && <DetailModal id={detailId} onClose={() => setDetailId(null)} />}
    </Card>
  );
}

function Blok({ label, children }: { label: string; children: ReactNode }) {
  if (!children) return null;
  return (
    <div>
      <p className="text-xs font-bold uppercase tracking-wide text-muted">{label}</p>
      <p className="whitespace-pre-wrap break-words text-sm">{children}</p>
    </div>
  );
}

function DetailModal({ id, onClose }: { id: number; onClose: () => void }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const q = useQuery({ queryKey: ["tele", "ekspertise", "detail", id], queryFn: () => api.get<Ekspertise>(`/telekonsultasi/ekspertise/${id}`) });
  const [busy, setBusy] = useState<string | null>(null);
  const [jawab, setJawab] = useState(false);
  const [respons, setRespons] = useState(false);
  const [rujuk, setRujuk] = useState(false);
  const e = q.data;
  const boleh = can("telekonsultasi.ekspertise");
  const segarkan = () => qc.invalidateQueries({ queryKey: ["tele", "ekspertise"] });
  const post = async (nama: string, path: string, body?: unknown, pesan?: string) => {
    setBusy(nama);
    try {
      await api.post(`/telekonsultasi/ekspertise/${id}/${path}`, body ?? {});
      if (pesan) toast.success(pesan);
      segarkan();
    } catch (ex) {
      toastGagal(ex);
    } finally {
      setBusy(null);
    }
  };
  const ubahStatus = async (status: "DITERIMA" | "DITUNDA" | "STABILISASI" | "DITOLAK") => {
    let alasan: string | undefined;
    if (status !== "DITERIMA") {
      const r = await confirm({
        title: status === "STABILISASI" ? "Instruksi stabilisasi" : status === "DITUNDA" ? "Tunda permintaan" : "Tolak permintaan",
        description: status === "STABILISASI" ? "Instruksi tata laksana/stabilisasi sebelum pasien dirujuk." : "Alasan dikirim ke RS peminta.",
        reason: true,
        reasonLabel: status === "STABILISASI" ? "Instruksi" : "Alasan",
        tone: status === "DITOLAK" ? "danger" : "primary",
      });
      if (!r || r === true) return;
      alasan = r.reason;
    }
    await post(status, "status", { status, alasan }, `Status: ${STATUS_EKS[status].label}`);
  };

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={e ? `Tele-ekspertise ${e.no_permintaan}` : "Tele-ekspertise"} size="lg">
      {q.isLoading ? (
        <Spinner />
      ) : q.error || !e ? (
        <ErrorState message={errorMessage(q.error)} onRetry={q.refetch} />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={e.arah === "MASUK" ? "info" : "primary"}>{e.arah === "MASUK" ? "Masuk" : "Keluar"}</Badge>
            <Badge tone={STATUS_EKS[e.status].tone}>{STATUS_EKS[e.status].label}</Badge>
            <Badge tone={URGENSI[e.urgensi].tone}>{URGENSI[e.urgensi].label}</Badge>
            <span className="text-sm">{e.arah === "MASUK" ? "Dari" : "Ke"} <b>{e.mitra_nama}</b> · {e.layanan}</span>
            {e.no_mitra && <span className="text-xs text-muted">No. di mitra: {e.no_mitra}</span>}
          </div>
          <p className="text-sm text-muted">
            Pasien: {e.arah === "KELUAR" ? `${e.pasien_nama ?? "-"} · RM ${e.no_rm ?? "-"} · ${e.no_registrasi ?? "-"}` : `${e.pasien_inisial ?? "-"} · ${e.pasien_jk ?? "-"} · ${umurPasienEks(e)}`}
            {e.peminta_nama ? ` · peminta ${e.peminta_nama}` : ""}
            {e.no_konsul ? ` · dari konsul ${e.no_konsul}` : ""}
          </p>
          <div className="space-y-3 rounded-xl border border-border bg-surface-2/50 p-3">
            <Blok label="Pertanyaan">{e.pertanyaan}</Blok>
            <Blok label="Ringkasan klinis">{e.ringkasan_klinis}</Blok>
            <Blok label="Diagnosis kerja">{e.diagnosa_kerja}</Blok>
          </div>
          {e.lampiran.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-bold uppercase tracking-wide text-muted">Lampiran hasil penunjang</p>
              {e.lampiran.map((l) => (
                <details key={l.id} className="rounded-lg border border-border px-3 py-2 text-sm">
                  <summary className="cursor-pointer font-semibold">{l.judul}</summary>
                  <p className="mt-1 whitespace-pre-wrap text-xs">{l.isi}</p>
                </details>
              ))}
            </div>
          )}
          {e.alasan_status && <Alert tone={e.status === "DITOLAK" ? "danger" : "warning"} title={e.status === "STABILISASI" ? "Instruksi stabilisasi" : "Alasan"}>{e.alasan_status}</Alert>}
          {e.jawaban_rekomendasi && (
            <div className="space-y-2 rounded-xl border border-success/25 bg-success-soft/40 p-3">
              <p className="text-sm font-semibold text-success">Jawaban {e.penjawab_nama ?? "pengampu"} · {tanggalJam(e.dijawab_at)}</p>
              <Blok label="Temuan">{e.jawaban_temuan}</Blok>
              <Blok label="Rekomendasi">{e.jawaban_rekomendasi}</Blok>
              {e.saran_rujuk ? <Badge tone="danger">Disarankan dirujuk</Badge> : null}
              {e.no_rujukan && <p className="text-sm">Rujukan ditautkan: <b>{e.no_rujukan}</b></p>}
            </div>
          )}
          {e.mitra_mode === "API" && e.outbox.length > 0 && (
            <p className="text-xs text-muted">
              Pengiriman ke mitra: {e.outbox.map((o) => `${o.jenis.toLowerCase()} ${o.status.toLowerCase()}${o.galat ? ` (${o.galat})` : ""}`).join(" · ")}
            </p>
          )}
          <ol className="space-y-1 border-l border-border pl-4 text-xs">
            {e.log.map((l) => (
              <li key={l.id}>
                <b>{STATUS_EKS[l.status as keyof typeof STATUS_EKS]?.label ?? l.status}</b> · {tanggalJam(l.created_at)} · {l.pelaku ?? "-"}
                {l.catatan ? ` — ${l.catatan}` : ""}
              </li>
            ))}
          </ol>

          {boleh && (
            <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
              {e.arah === "MASUK" && ["DIKIRIM", "DITUNDA", "STABILISASI"].includes(e.status) && (
                <Button size="sm" variant="success" loading={busy === "DITERIMA"} onClick={() => ubahStatus("DITERIMA")}>Terima</Button>
              )}
              {e.arah === "MASUK" && ["DIKIRIM", "DITERIMA", "STABILISASI"].includes(e.status) && (
                <Button size="sm" variant="outline" loading={busy === "DITUNDA"} onClick={() => ubahStatus("DITUNDA")}>Tunda</Button>
              )}
              {e.arah === "MASUK" && ["DIKIRIM", "DITERIMA", "DITUNDA"].includes(e.status) && (
                <Button size="sm" variant="outline" loading={busy === "STABILISASI"} onClick={() => ubahStatus("STABILISASI")}>Stabilisasi dulu</Button>
              )}
              {e.arah === "MASUK" && ["DIKIRIM", "DITERIMA", "DITUNDA", "STABILISASI"].includes(e.status) && (
                <Button size="sm" variant="danger-ghost" loading={busy === "DITOLAK"} onClick={() => ubahStatus("DITOLAK")}>Tolak</Button>
              )}
              {e.arah === "MASUK" && ["DITERIMA", "DITUNDA", "STABILISASI"].includes(e.status) && <Button size="sm" onClick={() => setJawab(true)}>Jawab</Button>}
              {e.arah === "KELUAR" && e.mitra_mode === "MANUAL" && ["DIKIRIM", "DITERIMA", "DITUNDA", "STABILISASI"].includes(e.status) && (
                <Button size="sm" variant="outline" onClick={() => setRespons(true)}>Catat respons pengampu</Button>
              )}
              {e.arah === "KELUAR" && e.status === "DIJAWAB" && !e.rujukan_id && e.saran_rujuk && can("rujukan.kelola") && (
                <Button size="sm" variant="outline" icon={<Waypoints />} onClick={() => setRujuk(true)}>Buat rujukan</Button>
              )}
              {e.arah === "KELUAR" && ["MENUNGGU", "GAGAL"].includes(e.sinkron) && (
                <Button size="sm" variant="ghost" icon={<RefreshCcw />} loading={busy === "ulang"} onClick={() => post("ulang", "kirim-ulang", {}, "Dikirim ulang")}>Kirim ulang</Button>
              )}
              {e.arah === "KELUAR" && ["DIKIRIM", "DITERIMA", "DITUNDA", "STABILISASI"].includes(e.status) && (
                <Button
                  size="sm"
                  variant="danger-ghost"
                  loading={busy === "batal"}
                  onClick={async () => {
                    const r = await confirm({ title: "Batalkan permintaan?", reason: true, tone: "danger", confirmText: "Batalkan" });
                    if (r && r !== true) await post("batal", "batal", { alasan: r.reason }, "Permintaan dibatalkan");
                  }}
                >
                  Batalkan
                </Button>
              )}
              {e.arah === "KELUAR" && e.status === "DIJAWAB" && (
                <Button size="sm" variant="success" loading={busy === "selesai"} onClick={() => post("selesai", "selesai", {}, "Ditandai selesai")}>Tandai selesai</Button>
              )}
            </div>
          )}
          {jawab && <JawabModal id={e.id} onClose={() => setJawab(false)} onSaved={segarkan} />}
          {respons && <ResponsModal id={e.id} onClose={() => setRespons(false)} onSaved={segarkan} />}
          {rujuk && e.pasien_id && (
            <RujukanForm
              open
              onOpenChange={(o) => !o && setRujuk(false)}
              defaults={{ arah: "KELUAR", pasien_id: e.pasien_id, kunjungan_id: e.kunjungan_id, faskes_nama: e.mitra_nama, alasan: "KOMPETENSI", ringkasan_klinis: [e.ringkasan_klinis, `Rekomendasi tele-ekspertise ${e.no_permintaan}: ${e.jawaban_rekomendasi ?? ""}`].filter(Boolean).join("\n\n") }}
              onSaved={async (r) => {
                setRujuk(false);
                await post("rujukan", "rujukan", { rujukan_id: r.id }, `Rujukan ${r.no_rujukan} ditautkan`);
              }}
            />
          )}
        </div>
      )}
    </Modal>
  );
}

function JawabModal({ id, onClose, onSaved }: { id: number; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ temuan: "", rekomendasi: "", saran_rujuk: false });
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const kirim = async () => {
    const e: Record<string, string> = {};
    if (!f.temuan.trim()) e.temuan = "Temuan wajib diisi";
    if (!f.rekomendasi.trim()) e.rekomendasi = "Rekomendasi wajib diisi";
    setErr(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      await api.post(`/telekonsultasi/ekspertise/${id}/jawab`, { temuan: f.temuan.trim(), rekomendasi: f.rekomendasi.trim(), saran_rujuk: f.saran_rujuk });
      toast.success("Jawaban terkirim");
      onSaved();
      onClose();
    } catch (ex) {
      toastGagal(ex, { setFields: setErr });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Jawaban ekspertise" footer={<Button loading={busy} onClick={kirim}>Kirim jawaban</Button>}>
      <div className="space-y-3">
        <Field label="Temuan / interpretasi" required error={err.temuan}>
          <Textarea rows={4} maxLength={10000} value={f.temuan} onChange={(e) => setF({ ...f, temuan: e.target.value })} />
        </Field>
        <Field label="Rekomendasi tata laksana" required error={err.rekomendasi}>
          <Textarea rows={4} maxLength={10000} value={f.rekomendasi} onChange={(e) => setF({ ...f, rekomendasi: e.target.value })} />
        </Field>
        <Checkbox label="Sarankan pasien dirujuk ke RS pengampu" checked={f.saran_rujuk} onChange={(e) => setF({ ...f, saran_rujuk: e.target.checked })} />
      </div>
    </Modal>
  );
}

function ResponsModal({ id, onClose, onSaved }: { id: number; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ status: "DIJAWAB", alasan: "", temuan: "", rekomendasi: "", saran_rujuk: false, penjawab_nama: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const jawaban = f.status === "DIJAWAB";
  const kirim = async () => {
    const e: Record<string, string> = {};
    if (jawaban && !f.temuan.trim()) e.temuan = "Temuan wajib diisi";
    if (jawaban && !f.rekomendasi.trim()) e.rekomendasi = "Rekomendasi wajib diisi";
    if (["DITUNDA", "STABILISASI", "DITOLAK"].includes(f.status) && !f.alasan.trim()) e.alasan = "Alasan/instruksi wajib diisi";
    setErr(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      await api.post(`/telekonsultasi/ekspertise/${id}/respons`, {
        status: f.status,
        alasan: f.alasan.trim() || undefined,
        temuan: jawaban ? f.temuan.trim() : undefined,
        rekomendasi: jawaban ? f.rekomendasi.trim() : undefined,
        saran_rujuk: jawaban && f.saran_rujuk,
        penjawab_nama: f.penjawab_nama.trim() || undefined,
      });
      toast.success("Respons pengampu tercatat");
      onSaved();
      onClose();
    } catch (ex) {
      toastGagal(ex, { setFields: setErr });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Catat respons RS pengampu" description="Untuk mitra MANUAL (respons diterima lewat telepon/surat/aplikasi lain)." footer={<Button loading={busy} onClick={kirim}>Simpan</Button>}>
      <div className="space-y-3">
        <FormGrid cols={2}>
          <Field label="Respons" required>
            <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} options={["DITERIMA", "DITUNDA", "STABILISASI", "DITOLAK", "DIJAWAB"].map((v) => ({ value: v, label: STATUS_EKS[v as keyof typeof STATUS_EKS].label }))} />
          </Field>
          <Field label="Nama dokter pengampu">
            <Input maxLength={150} value={f.penjawab_nama} onChange={(e) => setF({ ...f, penjawab_nama: e.target.value })} />
          </Field>
        </FormGrid>
        {jawaban ? (
          <>
            <Field label="Temuan" required error={err.temuan}>
              <Textarea rows={3} maxLength={10000} value={f.temuan} onChange={(e) => setF({ ...f, temuan: e.target.value })} />
            </Field>
            <Field label="Rekomendasi" required error={err.rekomendasi}>
              <Textarea rows={3} maxLength={10000} value={f.rekomendasi} onChange={(e) => setF({ ...f, rekomendasi: e.target.value })} />
            </Field>
            <Checkbox label="Pengampu menyarankan rujuk" checked={f.saran_rujuk} onChange={(e) => setF({ ...f, saran_rujuk: e.target.checked })} />
          </>
        ) : (
          <Field label={f.status === "STABILISASI" ? "Instruksi stabilisasi" : "Alasan / catatan"} required={f.status !== "DITERIMA"} error={err.alasan}>
            <Textarea rows={3} maxLength={5000} value={f.alasan} onChange={(e) => setF({ ...f, alasan: e.target.value })} />
          </Field>
        )}
      </div>
    </Modal>
  );
}

// =============================================================================
// Form permintaan baru
// =============================================================================
type Penunjang = { id: number; no_order: string; jenis: string; waktu_selesai: string | null; pemeriksaan: string };

function FormBaru({ awal, onClose }: { awal: { kunjunganId: number | null; konsulId: number | null; arah: "KELUAR" | "MASUK" }; onClose: () => void }) {
  const qc = useQueryClient();
  const keluar = awal.arah === "KELUAR";
  const [pasienId, setPasienId] = useState<number | null>(null);
  const [f, setF] = useState({
    mitra_id: null as number | null,
    kunjungan_id: awal.kunjunganId,
    layanan: "",
    urgensi: "BIASA",
    pertanyaan: "",
    ringkasan_klinis: "",
    diagnosa_kerja: "",
    order_penunjang_ids: [] as number[],
    lampiran_judul: "",
    lampiran_isi: "",
    pasien_inisial: "",
    pasien_umur_tahun: "",
    pasien_jk: "",
    peminta_nama: "",
    no_mitra: "",
  });
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const kunjunganPreset = useQuery({
    queryKey: ["tele", "kunjungan-preset", awal.kunjunganId],
    queryFn: () => api.get<{ id: number; no_registrasi: string; pasien_nama: string; no_rm: string }>(`/kunjungan/${awal.kunjunganId}`),
    enabled: keluar && Boolean(awal.kunjunganId),
  });
  const riwayat = useQuery({
    queryKey: ["tele", "riwayat", pasienId],
    queryFn: () => api.get<{ id: number; no_registrasi: string; jenis: string; waktu_daftar: string; unit_nama: string }[]>(`/pasien/${pasienId}/riwayat`),
    enabled: keluar && !awal.kunjunganId && Boolean(pasienId),
  });
  const kunjunganOpts: Option<number>[] = (riwayat.data ?? []).slice(0, 30).map((k) => ({ value: k.id, label: `${k.no_registrasi} · ${k.jenis} · ${k.unit_nama} · ${tanggalSingkat(k.waktu_daftar)}` }));
  const penunjang = useQuery({
    queryKey: ["tele", "penunjang", f.kunjungan_id],
    queryFn: () => api.get<Penunjang[]>("/telekonsultasi/ekspertise/penunjang", { kunjungan_id: f.kunjungan_id }),
    enabled: keluar && Boolean(f.kunjungan_id),
  });

  const kirim = async () => {
    const e: Record<string, string> = {};
    if (!f.mitra_id) e.mitra_id = keluar ? "Pilih RS pengampu" : "Pilih RS diampu";
    if (keluar && !f.kunjungan_id) e.kunjungan_id = "Pilih kunjungan pasien";
    if (!f.layanan.trim()) e.layanan = "Layanan/spesialisasi wajib diisi";
    if (!f.pertanyaan.trim()) e.pertanyaan = "Pertanyaan wajib diisi";
    if (f.lampiran_judul.trim() && !f.lampiran_isi.trim()) e.lampiran_isi = "Isi lampiran wajib diisi";
    if (!f.lampiran_judul.trim() && f.lampiran_isi.trim()) e.lampiran_judul = "Judul lampiran wajib diisi";
    if (!keluar && f.pasien_umur_tahun && (!/^\d{1,3}$/.test(f.pasien_umur_tahun) || Number(f.pasien_umur_tahun) > 150)) e.pasien_umur_tahun = "Umur 0–150";
    setErr(e);
    if (Object.keys(e).length) return;
    const lampiran = f.lampiran_judul.trim() ? [{ judul: f.lampiran_judul.trim(), isi: f.lampiran_isi.trim() }] : [];
    const body = keluar
      ? {
          arah: "KELUAR",
          mitra_id: f.mitra_id,
          kunjungan_id: f.kunjungan_id,
          konsul_id: awal.konsulId ?? undefined,
          layanan: f.layanan.trim(),
          urgensi: f.urgensi,
          pertanyaan: f.pertanyaan.trim(),
          ringkasan_klinis: f.ringkasan_klinis.trim() || undefined,
          diagnosa_kerja: f.diagnosa_kerja.trim() || undefined,
          order_penunjang_ids: f.order_penunjang_ids,
          lampiran,
        }
      : {
          arah: "MASUK",
          mitra_id: f.mitra_id,
          no_mitra: f.no_mitra.trim() || undefined,
          pasien_inisial: f.pasien_inisial.trim() || undefined,
          pasien_umur_tahun: f.pasien_umur_tahun ? Number(f.pasien_umur_tahun) : undefined,
          pasien_jk: f.pasien_jk || undefined,
          layanan: f.layanan.trim(),
          urgensi: f.urgensi,
          pertanyaan: f.pertanyaan.trim(),
          ringkasan_klinis: f.ringkasan_klinis.trim() || undefined,
          diagnosa_kerja: f.diagnosa_kerja.trim() || undefined,
          peminta_nama: f.peminta_nama.trim() || undefined,
          lampiran,
        };
    setBusy(true);
    try {
      const r = await api.post<Ekspertise>("/telekonsultasi/ekspertise", body);
      toast.success(keluar ? (r.sinkron === "TERKIRIM" ? "Permintaan terkirim ke RS pengampu" : r.sinkron === "TIDAK_PERLU" ? "Permintaan tercatat — sampaikan ke RS pengampu lewat saluran yang disepakati" : "Permintaan tercatat — pengiriman ke mitra akan dicoba ulang otomatis") : "Permintaan masuk tercatat");
      qc.invalidateQueries({ queryKey: ["tele", "ekspertise"] });
      onClose();
    } catch (ex) {
      toastGagal(ex, { setFields: setErr });
    } finally {
      setBusy(false);
    }
  };

  // Permintaan KELUAR dikirim ke RS mitra → tombolnya harus diklik; catat permintaan MASUK (manual) → boleh kirim dengan Enter.
  return (
    <Modal open onSubmit={keluar ? undefined : kirim} onOpenChange={(o) => !o && onClose()} size="lg" title={keluar ? "Minta ekspertise ke RS pengampu" : "Catat permintaan masuk (mitra manual)"} description={keluar ? "Identitas pasien yang dikirim ke mitra hanya inisial, umur & jenis kelamin; nama/NIK/No. RM di teks disamarkan otomatis." : undefined} footer={<Button type={keluar ? "button" : "submit"} icon={<Send />} loading={busy} onClick={keluar ? kirim : undefined}>{keluar ? "Kirim permintaan" : "Simpan"}</Button>}>
      <div className="space-y-3">
        <FormGrid cols={2}>
          <Field label={keluar ? "RS pengampu" : "RS diampu (peminta)"} required error={err.mitra_id}>
            <Combobox<number> endpoint="/telekonsultasi/mitra/options" params={{ peran: keluar ? "PENGAMPU" : "DIAMPU" }} value={f.mitra_id} onChange={(v) => setF({ ...f, mitra_id: v })} />
          </Field>
          <Field label="Urgensi" required>
            <Select value={f.urgensi} onChange={(e) => setF({ ...f, urgensi: e.target.value })} options={Object.entries(URGENSI).map(([value, u]) => ({ value, label: u.label }))} />
          </Field>
          {keluar ? (
            awal.kunjunganId ? (
              <Field label="Kunjungan" className="sm:col-span-2">
                <p className="text-sm font-semibold">{kunjunganPreset.data ? `${kunjunganPreset.data.pasien_nama} · RM ${kunjunganPreset.data.no_rm} · ${kunjunganPreset.data.no_registrasi}` : kunjunganPreset.isLoading ? "Memuat…" : `Kunjungan #${awal.kunjunganId}`}{awal.konsulId ? " · diteruskan dari konsul internal" : ""}</p>
              </Field>
            ) : (
              <>
                <Field label="Pasien" required>
                  <Combobox<number> endpoint="/pasien/options" minChars={2} value={pasienId} onChange={(v) => { setPasienId(v); setF({ ...f, kunjungan_id: null, order_penunjang_ids: [] }); }} placeholder="Cari nama / No. RM" />
                </Field>
                <Field label="Kunjungan" required error={err.kunjungan_id}>
                  <Combobox<number> options={kunjunganOpts} value={f.kunjungan_id} onChange={(v) => setF({ ...f, kunjungan_id: v, order_penunjang_ids: [] })} placeholder={pasienId ? "Pilih kunjungan" : "Pilih pasien dulu"} disabled={!pasienId} />
                </Field>
              </>
            )
          ) : (
            <>
              <Field label="Inisial pasien"><Input maxLength={10} value={f.pasien_inisial} onChange={(e) => setF({ ...f, pasien_inisial: e.target.value })} /></Field>
              <Field label="Umur (tahun)" error={err.pasien_umur_tahun}><Input inputMode="numeric" maxLength={3} value={f.pasien_umur_tahun} onChange={(e) => setF({ ...f, pasien_umur_tahun: e.target.value.replace(/\D/g, "") })} /></Field>
              <Field label="Jenis kelamin"><Select value={f.pasien_jk} onChange={(e) => setF({ ...f, pasien_jk: e.target.value })} placeholder="-" options={[{ value: "L", label: "Laki-laki" }, { value: "P", label: "Perempuan" }]} /></Field>
              <Field label="Dokter peminta"><Input maxLength={150} value={f.peminta_nama} onChange={(e) => setF({ ...f, peminta_nama: e.target.value })} /></Field>
              <Field label="No. permintaan di RS peminta"><Input maxLength={40} value={f.no_mitra} onChange={(e) => setF({ ...f, no_mitra: e.target.value })} /></Field>
            </>
          )}
          <Field label="Layanan / spesialisasi" required error={err.layanan}>
            <Input maxLength={120} value={f.layanan} onChange={(e) => setF({ ...f, layanan: e.target.value })} placeholder="mis. Kardiologi, Neonatologi" />
          </Field>
          <Field label="Diagnosis kerja" error={err.diagnosa_kerja}>
            <Input maxLength={255} value={f.diagnosa_kerja} onChange={(e) => setF({ ...f, diagnosa_kerja: e.target.value })} />
          </Field>
        </FormGrid>
        <Field label="Pertanyaan untuk pengampu" required error={err.pertanyaan}>
          <Textarea rows={3} maxLength={10000} value={f.pertanyaan} onChange={(e) => setF({ ...f, pertanyaan: e.target.value })} />
        </Field>
        <Field label="Ringkasan klinis" error={err.ringkasan_klinis}>
          <Textarea rows={4} maxLength={20000} value={f.ringkasan_klinis} onChange={(e) => setF({ ...f, ringkasan_klinis: e.target.value })} />
        </Field>
        {keluar && f.kunjungan_id && (
          <Field label="Lampirkan hasil penunjang (hanya yang sudah divalidasi)" error={err.order_penunjang_ids}>
            {penunjang.isLoading ? (
              <Spinner />
            ) : penunjang.data?.length ? (
              <div className="space-y-1">
                {penunjang.data.map((p) => (
                  <Checkbox
                    key={p.id}
                    label={`${p.jenis === "LAB" ? "Lab" : "Radiologi"} ${p.no_order} — ${p.pemeriksaan}`}
                    checked={f.order_penunjang_ids.includes(p.id)}
                    onChange={(e) => setF({ ...f, order_penunjang_ids: e.target.checked ? [...f.order_penunjang_ids, p.id] : f.order_penunjang_ids.filter((x) => x !== p.id) })}
                  />
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted">Belum ada hasil penunjang final pada kunjungan ini.</p>
            )}
          </Field>
        )}
        <FormGrid cols={2}>
          <Field label="Lampiran lain — judul" hint="mis. EKG, USG (ringkasan teks)" error={err.lampiran_judul}>
            <Input maxLength={200} value={f.lampiran_judul} onChange={(e) => setF({ ...f, lampiran_judul: e.target.value })} />
          </Field>
          <Field label="Lampiran lain — isi" error={err.lampiran_isi}>
            <Textarea rows={2} maxLength={20000} value={f.lampiran_isi} onChange={(e) => setF({ ...f, lampiran_isi: e.target.value })} />
          </Field>
        </FormGrid>
      </div>
    </Modal>
  );
}

// =============================================================================
// Mitra
// =============================================================================
function MitraPanel() {
  const q = useQuery({ queryKey: ["tele", "mitra"], queryFn: () => api.get<Mitra[]>("/telekonsultasi/mitra") });
  const [edit, setEdit] = useState<Mitra | "baru" | null>(null);
  const kolom: Column<Mitra>[] = [
    { key: "nama", header: "RS mitra", cell: (m) => <><p className="font-semibold">{m.nama}</p><p className="text-xs text-muted">kode {m.kode}{m.kode_kami ? ` · kode kami di mitra ${m.kode_kami}` : ""}</p></> },
    { key: "peran", header: "Peran", cell: (m) => ({ PENGAMPU: "Pengampu (hub)", DIAMPU: "Diampu (spoke)", KEDUANYA: "Keduanya" })[m.peran] },
    { key: "mode", header: "Mode", cell: (m) => <div className="flex gap-1"><Badge tone={m.mode === "API" ? "primary" : "neutral"}>{m.mode}</Badge>{m.mode === "API" && !m.rahasia_terisi && <Badge tone="danger">Rahasia kosong</Badge>}</div> },
    { key: "layanan", header: "Layanan", hideOnMobile: true, cell: (m) => m.layanan ?? "-" },
    { key: "aktif", header: "Status", cell: (m) => <Badge tone={m.aktif ? "success" : "neutral"}>{m.aktif ? "Aktif" : "Nonaktif"}</Badge> },
  ];
  return (
    <Card padded={false}>
      <div className="flex items-center justify-between border-b border-border p-3">
        <p className="text-sm text-muted">Mode API: sesama SIMRS v2, permintaan ditandatangani HMAC-SHA256 dengan rahasia bersama per mitra.</p>
        <Button icon={<Plus />} onClick={() => setEdit("baru")}>Tambah mitra</Button>
      </div>
      <DataTable columns={kolom} rows={q.data} rowKey={(m) => m.id} loading={q.isLoading} error={q.error ? errorMessage(q.error) : null} onRetry={q.refetch} onRowClick={(m) => setEdit(m)} empty="Belum ada RS mitra" />
      {edit && <MitraForm mitra={edit === "baru" ? null : edit} onClose={() => setEdit(null)} />}
    </Card>
  );
}

function MitraForm({ mitra, onClose }: { mitra: Mitra | null; onClose: () => void }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [f, setF] = useState({
    kode: mitra?.kode ?? "",
    kode_kami: mitra?.kode_kami ?? "",
    nama: mitra?.nama ?? "",
    peran: mitra?.peran ?? "PENGAMPU",
    mode: mitra?.mode ?? "MANUAL",
    base_url: mitra?.base_url ?? "",
    rahasia: "",
    layanan: mitra?.layanan ?? "",
    kontak: mitra?.kontak ?? "",
    aktif: mitra ? Boolean(mitra.aktif) : true,
  });
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const acak = () => {
    const b = new Uint8Array(24);
    crypto.getRandomValues(b);
    setF({ ...f, rahasia: Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("") });
    toast.info("Rahasia acak dibuat — salin & berikan ke admin SIMRS mitra lewat saluran aman sebelum menyimpan");
  };
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!/^[A-Za-z0-9._-]{2,30}$/.test(f.kode)) e.kode = "Kode 2–30 karakter (huruf/angka/.-_)";
    if (!f.nama.trim()) e.nama = "Nama wajib diisi";
    if (f.mode === "API") {
      if (!/^https?:\/\/\S+$/i.test(f.base_url.trim())) e.base_url = "URL SIMRS mitra wajib (http/https)";
      if (!/^[A-Za-z0-9._-]{2,30}$/.test(f.kode_kami)) e.kode_kami = "Kode RS ini di sisi mitra wajib";
      if (!mitra?.rahasia_terisi && !f.rahasia) e.rahasia = "Rahasia HMAC wajib (minimal 32 karakter)";
    }
    if (f.rahasia && f.rahasia.length < 32) e.rahasia = "Minimal 32 karakter";
    setErr(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const body = { ...f, kode_kami: f.kode_kami.trim() || null, base_url: f.base_url.trim() || null, layanan: f.layanan.trim() || null, kontak: f.kontak.trim() || null, rahasia: f.rahasia || undefined };
      if (mitra) await api.put(`/telekonsultasi/mitra/${mitra.id}`, body);
      else await api.post("/telekonsultasi/mitra", body);
      toast.success("Mitra tersimpan");
      qc.invalidateQueries({ queryKey: ["tele", "mitra"] });
      onClose();
    } catch (ex) {
      toastGagal(ex, { setFields: setErr });
    } finally {
      setBusy(false);
    }
  };
  const hapus = async () => {
    if (!mitra || !(await confirm({ title: `Hapus mitra ${mitra.nama}?`, description: "Rahasia HMAC ikut dihapus. Riwayat permintaan tetap tersimpan.", tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await api.delete(`/telekonsultasi/mitra/${mitra.id}`);
      toast.success("Mitra dihapus");
      qc.invalidateQueries({ queryKey: ["tele", "mitra"] });
      onClose();
    } catch (ex) {
      toastGagal(ex);
    }
  };
  return (
    <Modal
      onSubmit={simpan}
      open
      onOpenChange={(o) => !o && onClose()}
      title={mitra ? `Ubah mitra ${mitra.nama}` : "Tambah RS mitra"}
      size="lg"
      footer={
        <>
          {mitra && <Button variant="danger-ghost" className="mr-auto" onClick={hapus}>Hapus</Button>}
          <Button type="submit" loading={busy}>Simpan</Button>
        </>
      }
    >
      <FormGrid cols={2}>
        <Field label="Kode mitra" required error={err.kode} hint="Mis. kode RS Kemenkes mitra — dikirim mitra pada header permintaan">
          <Input maxLength={30} value={f.kode} onChange={(e) => setF({ ...f, kode: e.target.value.trim() })} />
        </Field>
        <Field label="Nama RS" required error={err.nama}>
          <Input maxLength={150} value={f.nama} onChange={(e) => setF({ ...f, nama: e.target.value })} />
        </Field>
        <Field label="Peran mitra" required>
          <Select value={f.peran} onChange={(e) => setF({ ...f, peran: e.target.value as Mitra["peran"] })} options={[{ value: "PENGAMPU", label: "Pengampu (hub) — RS ini meminta" }, { value: "DIAMPU", label: "Diampu (spoke) — RS ini menjawab" }, { value: "KEDUANYA", label: "Keduanya" }]} />
        </Field>
        <Field label="Mode" required>
          <Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as Mitra["mode"] })} options={[{ value: "MANUAL", label: "Manual (dicatat petugas)" }, { value: "API", label: "API — sesama SIMRS v2 (HMAC)" }]} />
        </Field>
        {f.mode === "API" && (
          <>
            <Field label="URL SIMRS mitra" required error={err.base_url} className="sm:col-span-2" hint="Base URL backend mitra, mis. https://simrs.rs-mitra.id (wajib https di produksi)">
              <Input className="font-mono text-[13px]" maxLength={255} value={f.base_url} onChange={(e) => setF({ ...f, base_url: e.target.value })} />
            </Field>
            <Field label="Kode RS ini di sisi mitra" required error={err.kode_kami}>
              <Input maxLength={30} value={f.kode_kami} onChange={(e) => setF({ ...f, kode_kami: e.target.value.trim() })} />
            </Field>
            <Field label="Rahasia HMAC bersama" required={!mitra?.rahasia_terisi} error={err.rahasia} hint={mitra?.rahasia_terisi ? "Terisi — kosongkan bila tidak diganti" : "Sama persis dengan yang diisi di SIMRS mitra"}>
              <div className="flex gap-2">
                <Input type="password" autoComplete="new-password" maxLength={200} value={f.rahasia} onChange={(e) => setF({ ...f, rahasia: e.target.value })} />
                <Button variant="outline" size="icon" aria-label="Buat rahasia acak" title="Buat rahasia acak" onClick={acak}><KeyRound /></Button>
              </div>
            </Field>
            {f.rahasia && <p className="break-all rounded-lg bg-surface-2 p-2 font-mono text-xs sm:col-span-2">{f.rahasia}</p>}
          </>
        )}
        <Field label="Layanan pengampuan" className="sm:col-span-2">
          <Input maxLength={500} value={f.layanan} onChange={(e) => setF({ ...f, layanan: e.target.value })} placeholder="mis. Kardiologi, Neonatologi (TeleNICU)" />
        </Field>
        <Field label="Kontak" className="sm:col-span-2">
          <Input maxLength={255} value={f.kontak} onChange={(e) => setF({ ...f, kontak: e.target.value })} />
        </Field>
        <Switch checked={f.aktif} onChange={(v) => setF({ ...f, aktif: v })} label="Aktif" />
      </FormGrid>
      {f.mode === "API" && (
        <Alert tone="info" className="mt-3" title="Konfigurasi di SIMRS mitra">
          Mitra mendaftarkan RS ini dengan kode = “Kode RS ini di sisi mitra”, kode kami = “Kode mitra” di atas, URL SIMRS RS ini, dan rahasia yang sama. <Handshake className="inline size-3.5" />
        </Alert>
      )}
    </Modal>
  );
}
