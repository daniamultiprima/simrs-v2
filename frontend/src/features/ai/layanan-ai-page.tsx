"use client";

/**
 * LAYANAN AI — tata kelola (N3-01/N3-02): gerbang DPIA, lokasi penyedia (on-premise/eksternal),
 * batas laju & biaya, saklar fitur, log panggilan & evaluasi akurasi saran koding (KMK 951/2026 —
 * pemantauan kinerja SaMD; UU 27/2022 — DPIA & minimisasi).
 * Kredensial penyedia (URL, model, kunci API) diatur di Konsol Sistem → Integrasi (AI_LLM, AI_STT).
 */
import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Activity, BarChart3, Eye, Settings2, ShieldCheck } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select, Switch, Textarea } from "@/components/ui/input";
import { AngkaInput, UangInput } from "@/components/ui/standar-input";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { PenandaAi } from "./penanda-ai";
import { usePengaturanAi, useStatusAi, type DataPengaturanAi, type EvaluasiKoding, type PanggilanAi, type PengaturanAi } from "./api";
import type { ApiMeta } from "@/lib/api";

export function LayananAiPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState("pengaturan");
  return (
    <div className="space-y-6">
      <PageHeader
        title="Layanan AI"
        description="Saran koding ICD, AI scribe & draf ringkasan pulang. Keluaran AI selalu berupa saran yang diverifikasi manusia — tidak pernah tersimpan otomatis ke RME/klaim."
        actions={<PenandaAi />}
      />
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "pengaturan", label: "Pengaturan & gerbang", icon: <Settings2 /> },
          { value: "log", label: "Log panggilan", icon: <Activity /> },
          { value: "evaluasi", label: "Evaluasi saran koding", icon: <BarChart3 />, hidden: !can("ai.audit", "ai.kelola") },
        ]}
      >
        <TabPanel value="pengaturan" className="pt-5">
          <PengaturanTab />
        </TabPanel>
        <TabPanel value="log" className="pt-5">
          <LogTab />
        </TabPanel>
        <TabPanel value="evaluasi" className="pt-5">
          <EvaluasiTab />
        </TabPanel>
      </Tabs>
    </div>
  );
}

type Form = {
  dpia_id: string;
  hanya_on_premise: boolean;
  izinkan_eksternal: boolean;
  eksternal_dasar: string;
  simpan_prompt: boolean;
  retensi_prompt_hari: string;
  retensi_audio_jam: string;
  batas_per_jam_pengguna: string;
  // Kuota & rupiah: AngkaInput/UangInput (format Indonesia) — dulu input number membaca "1.500.000" salah.
  batas_token_harian: number | "";
  biaya_per_1k_masuk: number | "";
  biaya_per_1k_keluar: number | "";
  biaya_per_menit_audio: number | "";
  anggaran_bulanan: number | "";
};
const keForm = (p: PengaturanAi): Form => ({
  dpia_id: p.dpia_id ? String(p.dpia_id) : "",
  hanya_on_premise: Boolean(p.hanya_on_premise),
  izinkan_eksternal: Boolean(p.izinkan_eksternal),
  eksternal_dasar: p.eksternal_dasar ?? "",
  simpan_prompt: Boolean(p.simpan_prompt),
  retensi_prompt_hari: String(p.retensi_prompt_hari),
  retensi_audio_jam: String(p.retensi_audio_jam),
  batas_per_jam_pengguna: String(p.batas_per_jam_pengguna),
  batas_token_harian: Number(p.batas_token_harian),
  biaya_per_1k_masuk: Number(p.biaya_per_1k_masuk),
  biaya_per_1k_keluar: Number(p.biaya_per_1k_keluar),
  biaya_per_menit_audio: Number(p.biaya_per_menit_audio),
  anggaran_bulanan: Number(p.anggaran_bulanan),
});

function PengaturanTab() {
  const { data, isLoading, error, refetch } = usePengaturanAi();
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  // Form diremount saat data server berubah (nilai awal = data terbaru).
  return <PengaturanForm key={data.pengaturan.updated_at + JSON.stringify(data.fitur.map((x) => x.aktif))} data={data} />;
}

function PengaturanForm({ data }: { data: DataPengaturanAi }) {
  const { can } = useAuth();
  const bolehUbah = can("ai.kelola");
  const qc = useQueryClient();
  const status = useStatusAi(true);
  const [f, setF] = useState<Form>(() => keForm(data.pengaturan));
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const segarkan = () => {
    qc.invalidateQueries({ queryKey: ["ai"] });
  };
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));

  const simpan = async () => {
    const e: Record<string, string> = {};
    const angkaWajib: (keyof Form)[] = ["retensi_prompt_hari", "retensi_audio_jam", "batas_per_jam_pengguna", "batas_token_harian", "biaya_per_1k_masuk", "biaya_per_1k_keluar", "biaya_per_menit_audio", "anggaran_bulanan"];
    for (const k of angkaWajib) if (String(f[k]).trim() === "" || !Number.isFinite(Number(f[k])) || Number(f[k]) < 0) e[k] = "Isi angka ≥ 0";
    if (f.izinkan_eksternal && f.hanya_on_premise) e.izinkan_eksternal = 'Matikan "hanya on-premise" terlebih dahulu';
    if (f.izinkan_eksternal && !f.eksternal_dasar.trim()) e.eksternal_dasar = "Catat dasar pemrosesan & nomor PKS penyedia";
    setErr(e);
    if (Object.keys(e).length) return;
    setBusy("simpan");
    try {
      await api.put("/ai/pengaturan", {
        dpia_id: f.dpia_id ? Number(f.dpia_id) : null,
        hanya_on_premise: f.hanya_on_premise,
        izinkan_eksternal: f.izinkan_eksternal,
        eksternal_dasar: f.izinkan_eksternal ? f.eksternal_dasar.trim() : null,
        simpan_prompt: f.simpan_prompt,
        retensi_prompt_hari: Number(f.retensi_prompt_hari),
        retensi_audio_jam: Number(f.retensi_audio_jam),
        batas_per_jam_pengguna: Number(f.batas_per_jam_pengguna),
        batas_token_harian: Number(f.batas_token_harian),
        biaya_per_1k_masuk: Number(f.biaya_per_1k_masuk),
        biaya_per_1k_keluar: Number(f.biaya_per_1k_keluar),
        biaya_per_menit_audio: Number(f.biaya_per_menit_audio),
        anggaran_bulanan: Number(f.anggaran_bulanan),
      });
      toast.success("Pengaturan AI tersimpan");
      segarkan();
    } catch (ex) {
      toastGagal(ex, { setFields: setErr });
    } finally {
      setBusy(null);
    }
  };

  const ubahFitur = async (kode: string, aktif: boolean) => {
    setBusy(kode);
    try {
      await api.put(`/ai/fitur/${kode}`, { aktif });
      toast.success(aktif ? "Fitur diaktifkan" : "Fitur dinonaktifkan");
      segarkan();
    } catch (ex) {
      toastGagal(ex);
    } finally {
      setBusy(null);
    }
  };

  const s = status.data;
  const lokasiBadge = (l: string | null | undefined) => (l === "ON_PREMISE" ? <Badge tone="success">On-premise</Badge> : l === "EKSTERNAL" ? <Badge tone="warning">Eksternal</Badge> : <Badge tone="neutral">-</Badge>);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0 space-y-6">
        <Card>
          <CardHeader icon={<ShieldCheck />} title="Gerbang pelindungan data" description="Fitur AI hanya dapat aktif bila DPIA berpemicu “Teknologi baru (AI)” sudah DISETUJUI DPO (menu Pelindungan Data)." />
          {data.dpia.ok ? (
            <Alert tone="success" title={`DPIA ${data.dpia.dpia?.no_dpia} v${data.dpia.dpia?.versi} disetujui`}>
              {data.dpia.dpia?.judul}
              {data.dpia.alasan ? ` — ${data.dpia.alasan}` : ""}
            </Alert>
          ) : (
            <Alert tone="warning" title="DPIA belum memenuhi syarat">
              {data.dpia.alasan} <Link href="/pelindungan-data" className="font-semibold underline">Buka Pelindungan Data</Link>
            </Alert>
          )}
          <FormGrid cols={2} className="mt-4">
            <Field label="DPIA dasar pemrosesan AI" error={err.dpia_id} className="sm:col-span-2">
              <Select
                value={f.dpia_id}
                disabled={!bolehUbah}
                onChange={(e) => set("dpia_id", e.target.value)}
                placeholder="— Pilih DPIA —"
                options={data.dpia_opsi.map((d) => ({ value: String(d.id), label: `${d.no_dpia} v${d.versi} — ${d.judul} (${d.status}${d.pemicu.includes("TEKNOLOGI_BARU") ? ", AI" : ", TANPA pemicu AI"})` }))}
              />
            </Field>
            <Field hint="Tolak penyedia yang host-nya di luar jaringan RS (alamat publik)." className="sm:col-span-2">
              <Switch checked={f.hanya_on_premise} disabled={!bolehUbah} onChange={(v) => set("hanya_on_premise", v)} label="Hanya penyedia on-premise (disarankan)" />
            </Field>
            <Field error={err.izinkan_eksternal} hint="Teks klinis tetap disamarkan (tanpa nama/NIK/No. RM/alamat). Wajib DPIA disetujui & PKS pemrosesan." className="sm:col-span-2">
              <Switch checked={f.izinkan_eksternal} disabled={!bolehUbah || f.hanya_on_premise} onChange={(v) => set("izinkan_eksternal", v)} label="Izinkan penyedia eksternal (persetujuan sadar admin)" />
            </Field>
            {f.izinkan_eksternal && (
              <Field label="Dasar pemrosesan & nomor PKS penyedia" required error={err.eksternal_dasar} className="sm:col-span-2">
                <Textarea rows={2} maxLength={500} disabled={!bolehUbah} value={f.eksternal_dasar} onChange={(e) => set("eksternal_dasar", e.target.value)} />
              </Field>
            )}
            {data.pengaturan.eksternal_disetujui_at && (
              <p className="text-xs text-muted sm:col-span-2">Izin eksternal diberikan {data.pengaturan.eksternal_disetujui_nama ?? "-"} pada {tanggalJam(data.pengaturan.eksternal_disetujui_at)}.</p>
            )}
            <Field hint="Prompt (sudah tersamar) disimpan untuk audit mutu; dihapus otomatis setelah retensi." className="sm:col-span-2">
              <Switch checked={f.simpan_prompt} disabled={!bolehUbah} onChange={(v) => set("simpan_prompt", v)} label="Simpan isi prompt di log" />
            </Field>
            <Field label="Retensi prompt (hari)" error={err.retensi_prompt_hari}>
              <Input type="number" min={1} max={365} disabled={!bolehUbah} value={f.retensi_prompt_hari} onChange={(e) => set("retensi_prompt_hari", e.target.value)} />
            </Field>
            <Field label="Retensi audio scribe (jam)" hint="0 = dihapus segera setelah transkripsi" error={err.retensi_audio_jam}>
              <Input type="number" min={0} max={720} disabled={!bolehUbah} value={f.retensi_audio_jam} onChange={(e) => set("retensi_audio_jam", e.target.value)} />
            </Field>
          </FormGrid>
        </Card>
        <Card>
          <CardHeader title="Batas laju & biaya" description="Melindungi dari pemakaian berlebih. Biaya 0 = tidak dihitung (server on-premise)." />
          <FormGrid cols={2}>
            <Field label="Maks. permintaan per pengguna per jam" error={err.batas_per_jam_pengguna}>
              <Input type="number" min={1} disabled={!bolehUbah} value={f.batas_per_jam_pengguna} onChange={(e) => set("batas_per_jam_pengguna", e.target.value)} />
            </Field>
            <Field label="Kuota token per hari (0 = tanpa batas)" error={err.batas_token_harian}>
              <AngkaInput bulat disabled={!bolehUbah} value={f.batas_token_harian} onChange={(v) => set("batas_token_harian", v)} />
            </Field>
            <Field label="Biaya per 1.000 token masuk (Rp)" error={err.biaya_per_1k_masuk}>
              <UangInput desimal={2} disabled={!bolehUbah} value={f.biaya_per_1k_masuk} onChange={(v) => set("biaya_per_1k_masuk", v)} />
            </Field>
            <Field label="Biaya per 1.000 token keluar (Rp)" error={err.biaya_per_1k_keluar}>
              <UangInput desimal={2} disabled={!bolehUbah} value={f.biaya_per_1k_keluar} onChange={(v) => set("biaya_per_1k_keluar", v)} />
            </Field>
            <Field label="Biaya per menit audio (Rp)" error={err.biaya_per_menit_audio}>
              <UangInput desimal={2} disabled={!bolehUbah} value={f.biaya_per_menit_audio} onChange={(v) => set("biaya_per_menit_audio", v)} />
            </Field>
            <Field label="Anggaran per bulan (Rp, 0 = tanpa batas)" error={err.anggaran_bulanan}>
              <UangInput disabled={!bolehUbah} value={f.anggaran_bulanan} onChange={(v) => set("anggaran_bulanan", v)} />
            </Field>
          </FormGrid>
          {bolehUbah && (
            <div className="mt-4 flex justify-end">
              <Button loading={busy === "simpan"} onClick={simpan}>
                Simpan pengaturan
              </Button>
            </div>
          )}
        </Card>
      </div>
      <div className="min-w-0 space-y-6">
        <Card>
          <CardHeader title="Fitur" description="Saklar per fitur. Aktif = tombol AI tampil bagi pemegang izin." />
          <ul className="space-y-3">
            {data.fitur.map((x) => {
              const st = s?.fitur[x.kode];
              return (
                <li key={x.kode} className="rounded-lg border border-border p-3">
                  <Switch checked={Boolean(x.aktif)} disabled={!bolehUbah || busy === x.kode} onChange={(v) => ubahFitur(x.kode, v)} label={<span className="font-semibold">{x.label}</span>} />
                  <p className="mt-1 text-xs text-muted">
                    {st?.siap ? <span className="text-success">Siap dipakai</span> : (st?.alasan ?? "-")}
                    {x.diaktifkan_at ? ` · diaktifkan ${x.diaktifkan_nama ?? "-"} ${tanggalJam(x.diaktifkan_at)}` : ""}
                  </p>
                </li>
              );
            })}
          </ul>
        </Card>
        <Card>
          <CardHeader title="Penyedia" description={<>URL, model & kunci API diatur Super Admin di <Link className="underline" href="/sistem">Konsol Sistem → Integrasi</Link> (AI_LLM, AI_STT).</>} />
          {!s ? (
            <Spinner />
          ) : (
            <dl className="space-y-2 text-sm">
              {[
                ["Model bahasa (LLM)", s.llm],
                ["Pengenalan suara (STT)", s.stt],
              ].map(([label, p]) => {
                const x = p as typeof s.llm;
                return (
                  <div key={label as string} className="flex flex-wrap items-center gap-2">
                    <dt className="w-40 shrink-0 text-muted">{label as string}</dt>
                    <dd className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={x.aktif ? "success" : "neutral"}>{x.aktif ? "Aktif" : "Nonaktif"}</Badge>
                      {x.aktif && lokasiBadge(x.lokasi)}
                      {x.model && <span className="text-xs text-muted">{x.penyedia} · {x.model}</span>}
                      {x.galat && <span className="text-xs text-danger">{x.galat}</span>}
                    </dd>
                  </div>
                );
              })}
            </dl>
          )}
        </Card>
        <Pemakaian />
      </div>
    </div>
  );
}

function Pemakaian() {
  const q = useQuery({
    queryKey: ["ai", "pemakaian"],
    queryFn: () => api.get<{ hari_ini: { token: number; batas_token: number }; bulan_ini: { biaya: number; anggaran: number } }>("/ai/pemakaian"),
  });
  if (!q.data) return null;
  return (
    <div className="grid grid-cols-2 gap-3">
      <StatCard label="Token hari ini" value={angka(q.data.hari_ini.token)} hint={q.data.hari_ini.batas_token ? `dari ${angka(q.data.hari_ini.batas_token)}` : "tanpa batas"} tone="info" />
      <StatCard label="Biaya bulan ini" value={rupiah(q.data.bulan_ini.biaya)} hint={q.data.bulan_ini.anggaran ? `anggaran ${rupiah(q.data.bulan_ini.anggaran)}` : "tanpa batas"} tone="accent" />
    </div>
  );
}

const FITUR_LABEL: Record<string, string> = { KODING: "Saran koding", SCRIBE: "AI scribe", RINGKASAN_PULANG: "Ringkasan pulang" };
const STATUS_TONE = { OK: "success", GAGAL: "danger", DITOLAK: "warning" } as const;

function LogTab() {
  const { can } = useAuth();
  const [filter, setFilter] = useState({ fitur: "", status: "", page: 1 });
  const [lihat, setLihat] = useState<number | null>(null);
  const q = useQuery({
    queryKey: ["ai", "panggilan", filter],
    queryFn: () => api.list<PanggilanAi>("/ai/panggilan", { fitur: filter.fitur || undefined, status: filter.status || undefined, page: filter.page, limit: 25 }),
  });
  const kolom: Column<PanggilanAi>[] = [
    { key: "created_at", header: "Waktu", cell: (r) => tanggalJam(r.created_at) },
    { key: "fitur", header: "Fitur", cell: (r) => `${FITUR_LABEL[r.fitur] ?? r.fitur} · ${r.jenis}` },
    { key: "pengguna", header: "Pengguna", cell: (r) => r.pengguna_nama ?? "-", hideOnMobile: true },
    { key: "status", header: "Status", cell: (r) => <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge> },
    { key: "lokasi", header: "Lokasi", cell: (r) => r.lokasi ?? "-", hideOnMobile: true },
    { key: "token", header: "Token", align: "right", cell: (r) => (r.jenis === "STT" ? `${r.detik_audio} dtk` : `${angka(r.token_masuk)} / ${angka(r.token_keluar)}`) },
    { key: "galat", header: "Keterangan", cell: (r) => <span className="text-xs text-muted">{r.kode_galat ? `${r.kode_galat}: ${r.pesan_galat ?? ""}` : r.model ?? ""}</span>, hideOnMobile: true },
    {
      key: "aksi",
      header: "",
      cell: (r) =>
        r.ada_prompt && can("ai.audit") ? (
          <Button size="xs" variant="ghost" icon={<Eye />} onClick={() => setLihat(r.id)}>
            Prompt
          </Button>
        ) : null,
    },
  ];
  return (
    <Card padded={false}>
      <div className="flex flex-wrap gap-2 border-b border-border p-3">
        <Select className="w-48" value={filter.fitur} onChange={(e) => setFilter({ ...filter, fitur: e.target.value, page: 1 })} placeholder="Semua fitur" options={Object.entries(FITUR_LABEL).map(([value, label]) => ({ value, label }))} />
        <Select className="w-40" value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value, page: 1 })} placeholder="Semua status" options={["OK", "GAGAL", "DITOLAK"].map((v) => ({ value: v, label: v }))} />
      </div>
      <DataTable columns={kolom} rows={q.data?.data} rowKey={(r) => r.id} loading={q.isLoading} error={q.error ? errorMessage(q.error) : null} onRetry={q.refetch} empty="Belum ada panggilan AI" />
      <Pagination meta={q.data?.meta as ApiMeta | undefined} onPageChange={(page) => setFilter({ ...filter, page })} className="p-3" />
      {lihat && <PromptModal id={lihat} onClose={() => setLihat(null)} />}
    </Card>
  );
}

function PromptModal({ id, onClose }: { id: number; onClose: () => void }) {
  const q = useQuery({ queryKey: ["ai", "panggilan", "detail", id], queryFn: () => api.get<PanggilanAi & { prompt: string | null; prompt_hash: string | null }>(`/ai/panggilan/${id}`) });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Isi prompt (tersamar)" description="Membuka isi prompt tercatat di jejak audit." size="lg">
      {q.isLoading ? <Spinner /> : q.error ? <ErrorState message={errorMessage(q.error)} /> : <Textarea readOnly rows={18} className="font-mono text-xs" value={q.data?.prompt ?? "(tidak disimpan / sudah dihapus)"} />}
      {q.data?.prompt_hash && <p className="mt-2 break-all text-xs text-muted">SHA-256: {q.data.prompt_hash}</p>}
    </Modal>
  );
}

function EvaluasiTab() {
  const now = new Date();
  const [dari, setDari] = useState(toInputDate(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [sampai, setSampai] = useState(toInputDate(now));
  const q = useQuery({ queryKey: ["ai", "evaluasi", dari, sampai], queryFn: () => api.get<EvaluasiKoding>("/ai/koding-evaluasi", { dari, sampai }), enabled: Boolean(dari && sampai && dari <= sampai) });
  const pr = (v: number | null) => (v === null ? "-" : `${v}%`);
  return (
    <div className="space-y-6">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Dari">
            <Input type="date" value={dari} max={sampai} onChange={(e) => setDari(e.target.value)} />
          </Field>
          <Field label="Sampai">
            <Input type="date" value={sampai} min={dari} onChange={(e) => setSampai(e.target.value)} />
          </Field>
          <p className="text-xs text-muted">Dasar pemantauan kinerja (KMK 951/2026): diterima vs ditolak koder, kode tidak valid (halusinasi), kalibrasi keyakinan, kesesuaian dengan koding final klaim.</p>
        </div>
      </Card>
      {q.isLoading ? (
        <Spinner />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={q.refetch} />
      ) : q.data ? (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCard label="Kunjungan disarankan" value={angka(q.data.jumlah_kunjungan)} tone="info" />
            {q.data.per_jenis.map((j) => (
              <StatCard key={j.jenis} label={`${j.jenis === "ICD10" ? "ICD-10" : "ICD-9-CM"} diterima`} value={pr(j.persen_diterima)} hint={`${j.diterima} diterima · ${j.ditolak} ditolak · ${j.tidak_valid} tidak valid (${pr(j.persen_tidak_valid)})`} tone="success" />
            ))}
            <StatCard label="Cakupan koding final" value={pr(q.data.kesesuaian_final.cakupan_persen)} hint={`${q.data.kesesuaian_final.klaim_dikoding} klaim · saran diterima dipakai ${pr(q.data.kesesuaian_final.diterima_dipakai_persen)}`} tone="accent" />
          </div>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="Kalibrasi keyakinan" description="Persentase diterima per rentang keyakinan model (keyakinan tinggi seharusnya lebih sering diterima)." />
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted"><th className="py-1">Keyakinan</th><th>Diterima</th><th>Ditolak</th><th>% diterima</th></tr>
                </thead>
                <tbody>
                  {q.data.kalibrasi.map((k) => (
                    <tr key={k.band} className="border-t border-border"><td className="py-1">{{ TINGGI: "≥ 80%", SEDANG: "50–79%", RENDAH: "< 50%", TANPA: "tidak ada" }[k.band]}</td><td>{k.diterima}</td><td>{k.ditolak}</td><td>{pr(k.persen_diterima)}</td></tr>
                  ))}
                </tbody>
              </table>
            </Card>
            <Card>
              <CardHeader title="Kode paling sering ditolak" />
              {q.data.ditolak_teratas.length ? (
                <ul className="space-y-1 text-sm">
                  {q.data.ditolak_teratas.map((d) => (
                    <li key={`${d.jenis}-${d.kode}`} className="flex justify-between gap-2"><span><span className="font-mono font-semibold">{d.kode}</span> {d.nama}</span><Badge tone="danger">{d.n}×</Badge></li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">Belum ada penolakan pada periode ini.</p>
              )}
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}
