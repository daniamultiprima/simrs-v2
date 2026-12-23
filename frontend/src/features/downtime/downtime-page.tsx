"use client";

/**
 * MODE DOWNTIME SIMRS (STARKES KMK 1596/2024 MRMIK 13.1; bukti pengecualian dokumen klaim elektronik).
 *  - Kejadian: deklarasi gangguan (terencana/tidak) → pulih → checklist pemulihan → tutup. Bukti gangguan
 *    (tiket ISP/vendor, tangkapan layar) sebagai lampiran.
 *  - Snapshot baca-saja terenkripsi (sensus rawat inap, obat aktif, alergi, jadwal) — diunduh sebagai
 *    HTML terenkripsi frasa sandi untuk dibuka luring saat SIMRS mati.
 *  - Input susulan: data pelayanan saat downtime yang diinput setelah pulih, bertanda waktu asli.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Activity, CheckCircle2, ClipboardCheck, Clock, Database, Download, FileClock, Pencil, Power, Printer, Save, Settings2, ShieldCheck, Siren, Tag } from "lucide-react";
import { JENIS_FORMULIR_DOWNTIME } from "./cetak-formulir";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, relatif, tanggalJam, toInputDateTime } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { useQueryClient } from "@tanstack/react-query";
import { Card, CardHeader, DescList, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Checkbox, Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { AngkaInput } from "@/components/ui/standar-input";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { LampiranPanel } from "@/components/media/lampiran-panel";
import {
  GalatUnduh,
  LABEL_CAKUPAN,
  LABEL_JENIS_DT,
  MASA_SUSULAN_HARI,
  STATUS_KEJADIAN,
  dtKeys,
  durasi,
  ukuranBerkas,
  unduhSnapshot,
  useDowntimeAction,
  useKejadian,
  useKejadianList,
  usePengaturanDowntime,
  useRingkasanDowntime,
  useSnapshotList,
  useStatusDowntime,
  useSusulanList,
  type Kejadian,
  type PengaturanDowntime,
  type Snapshot,
  type Susulan,
} from "./api";

const opsi = (m: Record<string, string>) => Object.entries(m).map(([value, label]) => ({ value, label }));
const keInput = (v: string | null | undefined) => (v ? v.slice(0, 16).replace(" ", "T") : "");

// =============================================================================
// Form kejadian
// =============================================================================
type FormKejadian = {
  jenis: string; cakupan: string; sistem_terdampak: string; unit_terdampak: string; mulai_at: string; rencana_selesai_at: string;
  sebab: string; dampak: string; tindakan: string; tiket_provider: string;
};

function KejadianForm({ awal, onClose, onSaved }: { awal: Kejadian | null; onClose: () => void; onSaved?: (k: Kejadian) => void }) {
  const act = useDowntimeAction();
  const [err, setErr] = useState<Record<string, string>>({});
  const [f, setF] = useState<FormKejadian>({
    jenis: awal?.jenis ?? "TIDAK_TERENCANA",
    cakupan: awal?.cakupan ?? "",
    sistem_terdampak: awal?.sistem_terdampak ?? "",
    unit_terdampak: awal?.unit_terdampak ?? "",
    mulai_at: awal ? keInput(awal.mulai_at) : toInputDateTime(),
    rencana_selesai_at: keInput(awal?.rencana_selesai_at),
    sebab: awal?.sebab ?? "",
    dampak: awal?.dampak ?? "",
    tindakan: awal?.tindakan ?? "",
    tiket_provider: awal?.tiket_provider ?? "",
  });
  const set = (p: Partial<FormKejadian>) => setF((x) => ({ ...x, ...p }));
  const simpan = async () => {
    setErr({});
    const body = { ...f, cakupan: f.cakupan || undefined, rencana_selesai_at: f.rencana_selesai_at || null };
    try {
      const out = (await act.mutateAsync(awal ? { method: "patch", path: `/downtime/kejadian/${awal.id}`, body } : { path: "/downtime/kejadian", body })) as Kejadian;
      toast.success(awal ? "Kejadian diperbarui" : `Downtime ${out.no_kejadian} dideklarasikan — unit beralih ke prosedur kertas`);
      onSaved?.(out);
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={awal ? `Ubah ${awal.no_kejadian}` : "Deklarasi downtime"}
      description={awal ? undefined : "Catat sesegera mungkin. Waktu mulai menjadi acuan input susulan & bukti pengecualian klaim elektronik."}
      footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button variant={awal ? "primary" : "danger"} loading={act.isPending} onClick={simpan}>{awal ? "Simpan" : "Deklarasikan"}</Button></>}
    >
      <FormGrid>
        <Field label="Jenis" required error={err.jenis}><Select value={f.jenis} onChange={(e) => set({ jenis: e.target.value })} options={opsi(LABEL_JENIS_DT)} /></Field>
        <Field label="Cakupan" required error={err.cakupan}><Select value={f.cakupan} placeholder="Pilih…" onChange={(e) => set({ cakupan: e.target.value })} options={opsi(LABEL_CAKUPAN)} /></Field>
        <Field label="Waktu mulai" required error={err.mulai_at}><Input type="datetime-local" value={f.mulai_at} onChange={(e) => set({ mulai_at: e.target.value })} /></Field>
        <Field label="Rencana selesai" error={err.rencana_selesai_at} hint={f.jenis === "TERENCANA" ? "Untuk pemeliharaan terjadwal" : undefined}><Input type="datetime-local" value={f.rencana_selesai_at} onChange={(e) => set({ rencana_selesai_at: e.target.value })} /></Field>
        <Field label="Sistem terdampak" error={err.sistem_terdampak}><Input value={f.sistem_terdampak} maxLength={255} onChange={(e) => set({ sistem_terdampak: e.target.value })} placeholder="mis. Seluruh SIMRS / VClaim BPJS" /></Field>
        <Field label="Unit terdampak" error={err.unit_terdampak}><Input value={f.unit_terdampak} maxLength={255} onChange={(e) => set({ unit_terdampak: e.target.value })} placeholder="mis. Semua unit / Gedung B" /></Field>
        <Field label="No. tiket provider / vendor" error={err.tiket_provider} hint="Bukti gangguan dari ISP, vendor, BPJS, Kemenkes"><Input value={f.tiket_provider} maxLength={120} onChange={(e) => set({ tiket_provider: e.target.value })} /></Field>
        <div />
        <Field label="Sebab" error={err.sebab}><Textarea rows={2} maxLength={1000} value={f.sebab} onChange={(e) => set({ sebab: e.target.value })} /></Field>
        <Field label="Dampak pelayanan" error={err.dampak}><Textarea rows={2} maxLength={1000} value={f.dampak} onChange={(e) => set({ dampak: e.target.value })} /></Field>
        <Field label="Tindakan" error={err.tindakan} className="sm:col-span-2"><Textarea rows={2} maxLength={2000} value={f.tindakan} onChange={(e) => set({ tindakan: e.target.value })} /></Field>
      </FormGrid>
    </Modal>
  );
}

// =============================================================================
// Detail kejadian
// =============================================================================
function KejadianDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const { can } = useAuth();
  const kelola = can("downtime.kelola");
  const { data: k, isLoading, error } = useKejadian(id);
  const { data: susulan } = useSusulanList({ kejadian_id: id });
  const act = useDowntimeAction();
  const [ubah, setUbah] = useState(false);
  const [aksi, setAksi] = useState<"pulih" | "tutup" | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  const [pulih, setPulih] = useState({ selesai_at: toInputDateTime(), sebab: "", tindakan: "" });
  const [catatanTutup, setCatatanTutup] = useState("");
  const [catatanButir, setCatatanButir] = useState<Record<number, string>>({});

  const kirim = async (p: { method?: "post" | "put"; path: string; body: unknown }, pesan: string) => {
    setErr({});
    try {
      await act.mutateAsync(p);
      toast.success(pesan);
      return true;
    } catch (e) {
      toastGagal(e, { setFields: setErr });
      return false;
    }
  };

  if (isLoading || !k) {
    return (
      <Drawer open onOpenChange={(o) => !o && onClose()} title="Kejadian downtime">
        {error ? <Alert tone="danger" title="Gagal memuat kejadian">{String(error)}</Alert> : <Spinner className="py-16" />}
      </Drawer>
    );
  }
  const checklist = k.checklist ?? [];
  const selesai = checklist.filter((c) => c.selesai).length;
  const tertutup = k.status === "DITUTUP";

  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      width="max-w-3xl"
      title={`${k.no_kejadian} · ${LABEL_CAKUPAN[k.cakupan] ?? k.cakupan}`}
      description={<span className="inline-flex flex-wrap items-center gap-2"><StatusBadge status={k.status} map={STATUS_KEJADIAN} /><Badge tone="neutral">{LABEL_JENIS_DT[k.jenis]}</Badge><Badge tone="info">{durasi(k.durasi_menit)}</Badge></span>}
      footer={
        kelola && !tertutup ? (
          <>
            <Button variant="outline" icon={<Pencil />} onClick={() => setUbah(true)}>Ubah</Button>
            {k.status === "BERLANGSUNG" && <Button variant="success" icon={<Power />} onClick={() => { setErr({}); setPulih({ selesai_at: toInputDateTime(), sebab: k.sebab ?? "", tindakan: k.tindakan ?? "" }); setAksi("pulih"); }}>Tandai sistem pulih</Button>}
            {k.status === "PULIH" && <Button icon={<CheckCircle2 />} onClick={() => { setErr({}); setCatatanTutup(""); setAksi("tutup"); }}>Tutup kejadian</Button>}
          </>
        ) : undefined
      }
    >
      <div className="space-y-6">
        {k.status === "BERLANGSUNG" && (
          <Alert tone="danger" title="Downtime berlangsung">
            Unit memakai formulir kertas & snapshot luring. Setelah sistem pulih, input data dengan penanda <b>input susulan</b> (waktu asli pelayanan).
          </Alert>
        )}
        {k.status === "PULIH" && <Alert tone="warning" title="Fase pemulihan">Selesaikan checklist pemulihan dan input susulan, lalu tutup kejadian.</Alert>}
        <DescList
          cols={3}
          items={[
            { label: "Mulai", value: tanggalJam(k.mulai_at) },
            { label: "Selesai / pulih", value: tanggalJam(k.selesai_at) },
            { label: "Rencana selesai", value: tanggalJam(k.rencana_selesai_at) },
            { label: "Sistem terdampak", value: k.sistem_terdampak },
            { label: "Unit terdampak", value: k.unit_terdampak },
            { label: "Tiket provider", value: k.tiket_provider },
            { label: "Dilaporkan", value: `${k.pelapor_nama ?? "-"} · ${tanggalJam(k.created_at)}` },
            { label: "Ditutup", value: k.ditutup_at ? `${k.penutup_nama ?? "-"} · ${tanggalJam(k.ditutup_at)}` : "-" },
            { label: "Input susulan", value: `${angka(k.jumlah_susulan)} data` },
          ]}
        />
        <DescList
          cols={1}
          items={[
            { label: "Sebab", value: k.sebab && <span className="whitespace-pre-wrap">{k.sebab}</span> },
            { label: "Dampak", value: k.dampak && <span className="whitespace-pre-wrap">{k.dampak}</span> },
            { label: "Tindakan", value: k.tindakan && <span className="whitespace-pre-wrap">{k.tindakan}</span> },
            ...(k.catatan_tutup ? [{ label: "Catatan penutupan", value: k.catatan_tutup }] : []),
          ]}
        />

        <FormSection title={`Checklist pemulihan (${selesai}/${checklist.length})`} description="Butir dapat dicentang setelah sistem dinyatakan pulih maupun saat downtime berlangsung (persiapan).">
          <ul className="space-y-2">
            {checklist.map((c) => (
              <li key={c.kode} className="rounded-xl border border-border p-3">
                <div className="flex items-start gap-3">
                  <Checkbox
                    checked={c.selesai}
                    disabled={!kelola || tertutup || act.isPending}
                    onChange={(e) => kirim({ method: "put", path: `/downtime/kejadian/${k.id}/checklist/${c.kode}`, body: { selesai: e.target.checked, catatan: catatanButir[c.kode] || undefined } }, e.target.checked ? "Butir ditandai selesai" : "Tanda selesai dibatalkan")}
                    aria-label={c.label}
                  />
                  <div className="min-w-0 flex-1">
                    <p className={c.selesai ? "text-sm text-muted line-through" : "text-sm font-medium"}>{c.label}</p>
                    {c.selesai && <p className="text-xs text-muted">{c.oleh ?? "-"} · {tanggalJam(c.waktu)}{c.catatan ? ` — ${c.catatan}` : ""}</p>}
                    {!c.selesai && kelola && !tertutup && (
                      <Input className="mt-2 h-8 text-xs" placeholder="Catatan (opsional, ikut tersimpan saat dicentang)" maxLength={255} value={catatanButir[c.kode] ?? ""} onChange={(e) => setCatatanButir({ ...catatanButir, [c.kode]: e.target.value })} />
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </FormSection>

        <FormSection title="Input susulan terkait">
          {!susulan ? <Spinner /> : susulan.length ? <SusulanTabel rows={susulan} ringkas /> : <p className="text-sm text-muted">Belum ada data yang ditandai input susulan untuk kejadian ini.</p>}
        </FormSection>

        <LampiranPanel entitas="downtime_kejadian" entitasId={k.id} title="Bukti gangguan" canUpload={kelola && !tertutup} accept="image/*,application/pdf" jenisOptions={["Tiket / email provider", "Tangkapan layar galat", "Berita acara", "Lainnya"]} />
      </div>

      {ubah && <KejadianForm awal={k} onClose={() => setUbah(false)} />}
      <Modal
        open={aksi !== null}
        onOpenChange={(o) => !o && setAksi(null)}
        title={aksi === "pulih" ? "Tandai sistem pulih" : "Tutup kejadian downtime"}
        footer={
          <>
            <Button variant="outline" onClick={() => setAksi(null)}>Batal</Button>
            {aksi === "pulih" && <Button variant="success" loading={act.isPending} onClick={async () => { if (await kirim({ path: `/downtime/kejadian/${k.id}/pulih`, body: { selesai_at: pulih.selesai_at, sebab: pulih.sebab || undefined, tindakan: pulih.tindakan || undefined } }, "Sistem dinyatakan pulih — lanjutkan checklist pemulihan")) setAksi(null); }}>Simpan</Button>}
            {aksi === "tutup" && <Button loading={act.isPending} onClick={async () => { if (await kirim({ path: `/downtime/kejadian/${k.id}/tutup`, body: { catatan_tutup: catatanTutup || undefined } }, "Kejadian ditutup")) setAksi(null); }}>Tutup kejadian</Button>}
          </>
        }
      >
        {aksi === "pulih" && (
          <div className="space-y-3">
            <Field label="Waktu pulih" required error={err.selesai_at}><Input type="datetime-local" value={pulih.selesai_at} onChange={(e) => setPulih({ ...pulih, selesai_at: e.target.value })} /></Field>
            <Field label="Sebab (final)" error={err.sebab}><Textarea rows={2} maxLength={1000} value={pulih.sebab} onChange={(e) => setPulih({ ...pulih, sebab: e.target.value })} /></Field>
            <Field label="Tindakan" error={err.tindakan}><Textarea rows={2} maxLength={2000} value={pulih.tindakan} onChange={(e) => setPulih({ ...pulih, tindakan: e.target.value })} /></Field>
          </div>
        )}
        {aksi === "tutup" && (
          <div className="space-y-3">
            {selesai < checklist.length && <Alert tone="warning">{checklist.length - selesai} butir checklist belum selesai — jelaskan alasannya.</Alert>}
            <p className="text-sm text-muted">Input susulan masih dapat ditandai sampai {MASA_SUSULAN_HARI} hari setelah kejadian ditutup.</p>
            <Field label="Catatan penutupan" required={selesai < checklist.length} error={err.catatan_tutup}><Textarea rows={3} maxLength={1000} value={catatanTutup} onChange={(e) => setCatatanTutup(e.target.value)} /></Field>
          </div>
        )}
      </Modal>
    </Drawer>
  );
}

function KejadianTab({ onBaru }: { onBaru: () => void }) {
  const { can } = useAuth();
  const [u, setU] = useUrlState({ status: "", tahun: "", kejadian: "" });
  const { data, isLoading, error, refetch } = useKejadianList({ status: u.status, tahun: u.tahun });
  const tahunIni = new Date().getFullYear();
  const cols: Column<Kejadian>[] = [
    { key: "no", header: "No.", cell: (k) => (<div><p className="font-mono text-xs font-semibold">{k.no_kejadian}</p><p className="text-xs text-muted">{LABEL_JENIS_DT[k.jenis]}</p></div>) },
    { key: "cakupan", header: "Cakupan", cell: (k) => (<div><p className="font-medium">{LABEL_CAKUPAN[k.cakupan] ?? k.cakupan}</p><p className="text-xs text-muted">{k.sistem_terdampak ?? "-"}</p></div>) },
    { key: "waktu", header: "Waktu", cell: (k) => (<div className="text-xs"><p>{tanggalJam(k.mulai_at)}</p><p className="text-muted">s.d. {k.selesai_at ? tanggalJam(k.selesai_at) : "berlangsung"}</p></div>) },
    { key: "durasi", header: "Durasi", cell: (k) => durasi(k.durasi_menit), hideOnMobile: true },
    { key: "checklist", header: "Pemulihan", cell: (k) => { const c = k.checklist ?? []; return <span className="text-xs">{c.filter((x) => x.selesai).length}/{c.length} butir · {k.jumlah_susulan} susulan</span>; }, hideOnMobile: true },
    { key: "status", header: "Status", cell: (k) => <StatusBadge status={k.status} map={STATUS_KEJADIAN} /> },
  ];
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Status" className="w-44"><Select value={u.status} onChange={(e) => setU({ status: e.target.value })} placeholder="Semua" options={Object.entries(STATUS_KEJADIAN).map(([value, v]) => ({ value, label: v.label }))} /></Field>
          <Field label="Tahun" className="w-32"><Select value={u.tahun} onChange={(e) => setU({ tahun: e.target.value })} placeholder="Semua" options={[0, 1, 2, 3].map((n) => ({ value: String(tahunIni - n), label: String(tahunIni - n) }))} /></Field>
          {can("downtime.kelola") && <Button className="ml-auto" variant="danger" icon={<Siren />} onClick={onBaru}>Deklarasi downtime</Button>}
        </div>
      </Card>
      <Card padded={false}>
        <DataTable
          columns={cols}
          rows={data}
          rowKey={(k) => k.id}
          loading={isLoading}
          error={error ? String(error) : null}
          onRetry={() => refetch()}
          onRowClick={(k) => setU({ kejadian: String(k.id) })}
          empty={<EmptyState icon={<Activity />} title="Belum ada kejadian downtime" description="Catat setiap gangguan SIMRS, jaringan, listrik, atau integrasi eksternal — termasuk pemeliharaan terjadwal." />}
        />
      </Card>
      {u.kejadian && <KejadianDrawer key={u.kejadian} id={Number(u.kejadian)} onClose={() => setU({ kejadian: "" })} />}
    </div>
  );
}

// =============================================================================
// Snapshot
// =============================================================================
function UnduhModal({ s, onClose }: { s: Snapshot; onClose: () => void }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [f, setF] = useState({ frasa: "", ulang: "", alasan: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const [sibuk, setSibuk] = useState(false);
  const unduh = async () => {
    const e: Record<string, string> = {};
    if (f.frasa.length < 12) e.frasa = "Frasa sandi minimal 12 karakter";
    else if (user && f.frasa.toLowerCase().includes(user.username.toLowerCase())) e.frasa = "Frasa sandi tidak boleh memuat nama pengguna";
    if (f.frasa !== f.ulang) e.ulang = "Frasa sandi tidak sama";
    if (f.alasan.trim().length < 10) e.alasan = "Alasan minimal 10 karakter";
    setErr(e);
    if (Object.keys(e).length) return;
    setSibuk(true);
    try {
      const nama = await unduhSnapshot(s.id, { frasa: f.frasa, alasan: f.alasan.trim() });
      toast.success(`${nama} diunduh — simpan di perangkat unit & ingat frasa sandinya`);
      await qc.invalidateQueries({ queryKey: dtKeys.all });
      onClose();
    } catch (x) {
      if (x instanceof GalatUnduh && x.fields) setErr(x.fields);
      toast.error(x instanceof Error ? x.message : "Unduhan gagal");
    } finally {
      setSibuk(false);
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`Unduh snapshot #${s.id}`} description={`Dibuat ${tanggalJam(s.created_at)}`} footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button icon={<Download />} loading={sibuk} onClick={unduh}>Unduh berkas terenkripsi</Button></>}>
      <div className="space-y-4">
        <Alert tone="warning" title="Data pribadi spesifik">
          Berkas berisi data pasien (diagnosis, alergi, obat). Isinya terenkripsi dengan frasa sandi yang Anda buat — tanpa frasa sandi berkas tidak dapat dibaca. Unduhan tercatat di jejak audit.
        </Alert>
        <Field label="Frasa sandi" required error={err.frasa} hint="Minimal 12 karakter, tidak memuat nama pengguna. Bagikan hanya ke petugas yang berwenang."><Input type="password" autoComplete="new-password" maxLength={128} value={f.frasa} onChange={(e) => setF({ ...f, frasa: e.target.value })} /></Field>
        <Field label="Ulangi frasa sandi" required error={err.ulang}><Input type="password" autoComplete="new-password" maxLength={128} value={f.ulang} onChange={(e) => setF({ ...f, ulang: e.target.value })} /></Field>
        <Field label="Alasan unduh" required error={err.alasan}><Input maxLength={255} value={f.alasan} onChange={(e) => setF({ ...f, alasan: e.target.value })} placeholder="mis. persiapan downtime terencana server 18/11 pukul 22.00" /></Field>
      </div>
    </Modal>
  );
}

function SnapshotTab() {
  const { can } = useAuth();
  const { data, isLoading, error, refetch } = useSnapshotList();
  const act = useDowntimeAction();
  const [unduh, setUnduh] = useState<Snapshot | null>(null);
  const bolehUnduh = can("downtime.snapshot");
  const buat = async () => {
    try {
      await act.mutateAsync({ path: "/downtime/snapshot" });
      toast.success("Snapshot dibuat");
    } catch (e) {
      toastGagal(e);
    }
  };
  const cols: Column<Snapshot>[] = [
    { key: "waktu", header: "Dibuat", cell: (s) => (<div><p className="font-medium">{tanggalJam(s.created_at)}</p><p className="text-xs text-muted">{s.sumber === "MANUAL" ? `Manual · ${s.dibuat_nama ?? "-"}` : "Terjadwal"}</p></div>) },
    { key: "isi", header: "Isi", cell: (s) => <span className="text-xs">{s.ringkasan.rawat_inap} rawat inap · {s.ringkasan.obat} obat · {s.ringkasan.rawat_jalan} RJ/IGD · {s.ringkasan.operasi} operasi · {s.ringkasan.jadwal_dokter} jadwal dokter</span> },
    { key: "ukuran", header: "Ukuran", cell: (s) => <span className="text-xs">{ukuranBerkas(s.ukuran)}</span>, hideOnMobile: true },
    { key: "unduh", header: "Diunduh", cell: (s) => <span className="text-xs">{s.jumlah_unduh}×</span>, hideOnMobile: true },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (s) => (s.dihapus_at ? <Badge tone="neutral">Dihapus rotasi</Badge> : bolehUnduh ? <Button size="xs" variant="outline" icon={<Download />} onClick={() => setUnduh(s)}>Unduh</Button> : null),
    },
  ];
  return (
    <div className="space-y-4">
      <Alert tone="info" title="Cara pakai saat SIMRS mati">
        Unduh snapshot terbaru <b>sebelum</b> downtime terencana (atau secara berkala) ke komputer unit. Berkas HTML dibuka di browser tanpa jaringan, lalu masukkan frasa sandi untuk menampilkan sensus pasien, alergi, obat aktif & jadwal.
      </Alert>
      {can("downtime.kelola") && (
        <div className="flex justify-end"><Button icon={<Database />} loading={act.isPending} onClick={buat}>Buat snapshot sekarang</Button></div>
      )}
      <Card padded={false}>
        <DataTable columns={cols} rows={data?.snapshot} rowKey={(s) => s.id} loading={isLoading} error={error ? String(error) : null} onRetry={() => refetch()} empty={<EmptyState icon={<Database />} title="Belum ada snapshot" description="Aktifkan snapshot berkala di tab Pengaturan atau buat secara manual." />} />
      </Card>
      {data && data.unduhan.length > 0 && (
        <Card>
          <CardHeader title="Log unduhan snapshot" description="50 unduhan terakhir (data pribadi spesifik — diawasi)." />
          <ul className="divide-y divide-border text-sm">
            {data.unduhan.map((d) => (
              <li key={d.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span><b>{d.pengguna_nama}</b> · snapshot #{d.snapshot_id} — {d.alasan}</span>
                <span className="text-xs text-muted">{tanggalJam(d.created_at)}{d.ip ? ` · ${d.ip}` : ""}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {unduh && <UnduhModal s={unduh} onClose={() => setUnduh(null)} />}
    </div>
  );
}

// =============================================================================
// Input susulan
// =============================================================================
function SusulanTabel({ rows, ringkas = false }: { rows: Susulan[]; ringkas?: boolean }) {
  const cols: Column<Susulan>[] = [
    { key: "waktu", header: "Dicatat", cell: (s) => (<div className="text-xs"><p>{tanggalJam(s.created_at)}</p><p className="text-muted">{s.petugas_nama ?? "-"}</p></div>) },
    ...(ringkas ? [] : [{ key: "kejadian", header: "Kejadian", cell: (s: Susulan) => <span className="font-mono text-xs">{s.no_kejadian}</span> }]),
    { key: "data", header: "Data", cell: (s) => (<div className="text-xs"><p className="font-medium">{s.entitas}{s.entitas_id ? ` #${s.entitas_id}` : ""}</p><p className="text-muted">{s.aksi}</p></div>) },
    { key: "asli", header: "Waktu asli", cell: (s) => (<div className="text-xs">{tanggalJam(s.waktu_asli)}{s.di_luar_periode ? <Badge tone="warning" className="ml-1">di luar periode</Badge> : null}</div>) },
    { key: "alasan", header: "Alasan", cell: (s) => <span className="text-xs">{s.alasan}</span>, hideOnMobile: true },
  ];
  return <DataTable columns={cols} rows={rows} rowKey={(s) => s.id} empty={<EmptyState icon={<FileClock />} title="Belum ada input susulan" />} />;
}

function PenandaManual({ onClose }: { onClose: () => void }) {
  const { data: st } = useStatusDowntime();
  const act = useDowntimeAction();
  const [err, setErr] = useState<Record<string, string>>({});
  const [f, setF] = useState({ kejadian_id: "", entitas: "", entitas_id: "", waktu_asli: toInputDateTime(), alasan: "" });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const simpan = async () => {
    setErr({});
    try {
      await act.mutateAsync({ path: "/downtime/susulan", body: { ...f, kejadian_id: f.kejadian_id ? Number(f.kejadian_id) : undefined, entitas: f.entitas.trim().toLowerCase() } });
      toast.success("Penanda input susulan dicatat");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Tandai data sebagai input susulan" description="Untuk data yang terlanjur diinput tanpa mode susulan setelah sistem pulih." onSubmit={simpan} footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button type="submit" loading={act.isPending}>Simpan</Button></>}>
      <FormGrid>
        <Field label="Kejadian downtime" required error={err.kejadian_id} className="sm:col-span-2">
          <Select value={f.kejadian_id} placeholder={st?.susulan.length ? "Pilih kejadian…" : `Tidak ada kejadian aktif / ditutup ≤ ${MASA_SUSULAN_HARI} hari`} onChange={(e) => set({ kejadian_id: e.target.value })} options={(st?.susulan ?? []).map((k) => ({ value: String(k.id), label: `${k.no_kejadian} · ${LABEL_CAKUPAN[k.cakupan] ?? k.cakupan} · ${tanggalJam(k.mulai_at)}` }))} />
        </Field>
        <Field label="Jenis data (entitas)" required error={err.entitas} hint="Nama tabel/entitas, mis. kunjungan, cppt, emar_pemberian"><Input value={f.entitas} maxLength={60} onChange={(e) => set({ entitas: e.target.value })} /></Field>
        <Field label="ID data" required error={err.entitas_id}><Input value={f.entitas_id} maxLength={64} onChange={(e) => set({ entitas_id: e.target.value })} /></Field>
        <Field label="Waktu asli pelayanan" required error={err.waktu_asli}><Input type="datetime-local" value={f.waktu_asli} onChange={(e) => set({ waktu_asli: e.target.value })} /></Field>
        <Field label="Alasan" required error={err.alasan}><Input value={f.alasan} maxLength={255} onChange={(e) => set({ alasan: e.target.value })} placeholder="mis. dicatat di formulir kertas saat downtime" /></Field>
      </FormGrid>
    </Modal>
  );
}

function SusulanTab() {
  const [kejadian, setKejadian] = useState("");
  const [entitas, setEntitas] = useState("");
  const { data: semua } = useKejadianList({});
  const { data, isLoading, error, refetch } = useSusulanList({ kejadian_id: kejadian, entitas: /^[a-z0-9_]{2,60}$/.test(entitas) ? entitas : "" });
  const [manual, setManual] = useState(false);
  return (
    <div className="space-y-4">
      <Alert tone="info" title="Input susulan">
        Data pelayanan yang dicatat di kertas saat downtime diinput setelah sistem pulih dengan <b>waktu asli</b> dan alasan, sehingga dapat dibedakan dari input waktu-nyata (MRMIK 13.1). Penanda dibuat otomatis dari jejak audit saat mode input susulan aktif, atau manual di sini.
      </Alert>
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Kejadian" className="w-full sm:w-72"><Select value={kejadian} onChange={(e) => setKejadian(e.target.value)} placeholder="Semua kejadian" options={(semua ?? []).map((k) => ({ value: String(k.id), label: `${k.no_kejadian} · ${LABEL_CAKUPAN[k.cakupan] ?? k.cakupan}` }))} /></Field>
          <Field label="Jenis data" className="w-full sm:w-48"><Input value={entitas} onChange={(e) => setEntitas(e.target.value.trim().toLowerCase())} placeholder="mis. cppt" /></Field>
          <Button className="ml-auto" variant="outline" icon={<Tag />} onClick={() => setManual(true)}>Tandai manual</Button>
        </div>
      </Card>
      <Card padded={false}>
        {error ? <div className="p-4"><Alert tone="danger" title="Gagal memuat">{String(error)} <button type="button" className="underline" onClick={() => refetch()}>Coba lagi</button></Alert></div> : isLoading ? <Spinner className="py-10" /> : <SusulanTabel rows={data ?? []} />}
      </Card>
      {manual && <PenandaManual onClose={() => setManual(false)} />}
    </div>
  );
}

// =============================================================================
// Pengaturan
// =============================================================================
function PengaturanTab() {
  const { can } = useAuth();
  const { data, isLoading } = usePengaturanDowntime();
  if (isLoading || !data) return <Spinner className="py-16" />;
  return <FormPengaturan key={JSON.stringify(data)} awal={data} bolehUbah={can("downtime.kelola")} />;
}

function FormPengaturan({ awal, bolehUbah }: { awal: PengaturanDowntime; bolehUbah: boolean }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ ...awal, checklist: awal.checklist_pemulihan.join("\n") });
  const [err, setErr] = useState<Record<string, string>>({});
  const [simpan, setSimpan] = useState(false);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const kirim = async () => {
    setSimpan(true);
    setErr({});
    const { checklist, ...rest } = f;
    try {
      await api.put("/pengaturan/downtime", { ...rest, checklist_pemulihan: checklist.split("\n").map((s) => s.trim()).filter(Boolean), _dasar: awal });
      await qc.invalidateQueries({ queryKey: dtKeys.all });
      await qc.invalidateQueries({ queryKey: ["pengaturan"] });
      toast.success("Pengaturan downtime disimpan");
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    } finally {
      setSimpan(false);
    }
  };
  return (
    <Card>
      <div className="space-y-8">
        <FormSection title="Snapshot berkala" description="Snapshot disimpan terenkripsi di server; berkas lama dihapus otomatis setelah masa simpan.">
          <FormGrid cols={3}>
            <Field label="Snapshot otomatis"><Switch checked={f.snapshot_aktif} disabled={!bolehUbah} onChange={(v) => set({ snapshot_aktif: v })} label={f.snapshot_aktif ? "Aktif" : "Nonaktif"} /></Field>
            <Field label="Interval (menit)" error={err.interval_menit} hint="15–1440"><AngkaInput value={f.interval_menit} disabled={!bolehUbah} onChange={(v) => set({ interval_menit: v === "" ? 0 : v })} /></Field>
            <Field label="Masa simpan (jam)" error={err.simpan_jam} hint="1–336"><AngkaInput value={f.simpan_jam} disabled={!bolehUbah} onChange={(v) => set({ simpan_jam: v === "" ? 0 : v })} /></Field>
            <Field label="Pasien rawat jalan / IGD aktif"><Switch checked={f.sertakan_rawat_jalan} disabled={!bolehUbah} onChange={(v) => set({ sertakan_rawat_jalan: v })} label={f.sertakan_rawat_jalan ? "Disertakan" : "Tidak"} /></Field>
            <Field label="Maks. baris per bagian" error={err.maks_baris}><AngkaInput value={f.maks_baris} disabled={!bolehUbah} onChange={(v) => set({ maks_baris: v === "" ? 0 : v })} /></Field>
            <Field label="Kontak darurat TI" error={err.kontak_darurat_ti}><Input value={f.kontak_darurat_ti} maxLength={150} disabled={!bolehUbah} onChange={(e) => set({ kontak_darurat_ti: e.target.value })} placeholder="mis. Ext. 123 / 0812-xxxx" /></Field>
          </FormGrid>
        </FormSection>
        <FormSection title="Checklist pemulihan" description="Satu butir per baris (maks. 30). Disalin ke setiap kejadian baru.">
          <Field label="Butir checklist" error={err.checklist_pemulihan}><Textarea rows={12} value={f.checklist} disabled={!bolehUbah} onChange={(e) => set({ checklist: e.target.value })} /></Field>
        </FormSection>
        {bolehUbah && <div className="flex justify-end"><Button icon={<Save />} loading={simpan} onClick={kirim}>Simpan pengaturan</Button></div>}
      </div>
    </Card>
  );
}

// =============================================================================
// Halaman
// =============================================================================
export function DowntimePage() {
  const { can } = useAuth();
  const [t, setT] = useUrlState({ tab: "kejadian", kejadian: "" });
  const { data: r } = useRingkasanDowntime();
  const [baru, setBaru] = useState(false);
  const lihatSnapshot = can("downtime.snapshot", "downtime.kelola");
  return (
    <div className="space-y-5">
      <PageHeader title="Mode Downtime" description="Prosedur saat SIMRS tidak tersedia: log gangguan, snapshot luring terenkripsi, checklist pemulihan, dan input susulan (MRMIK 13.1)." />
      {/* Formulir kertas kosong — sebaiknya dicetak & disiapkan di setiap unit SEBELUM terjadi downtime. */}
      <Card>
        <CardHeader title="Formulir kertas" description="Cetak & simpan di setiap unit sebelum terjadi gangguan. Setiap lembar memuat kotak penanda input susulan." />
        <div className="flex flex-wrap gap-2">
          {Object.entries(JENIS_FORMULIR_DOWNTIME).map(([kode, label]) => (
            <a key={kode} href={`/cetak/formulir-downtime/${kode}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-semibold text-fg hover:bg-surface-2">
              <Printer className="size-4" /> {label}
            </a>
          ))}
        </div>
      </Card>
      {r?.aktif.filter((k) => k.status === "BERLANGSUNG").map((k) => (
        <Alert key={k.id} tone="danger" title={`DOWNTIME BERLANGSUNG — ${k.no_kejadian} · ${LABEL_CAKUPAN[k.cakupan] ?? k.cakupan}`}>
          Sejak {tanggalJam(k.mulai_at)} ({relatif(k.mulai_at)}). Gunakan formulir kertas & snapshot luring.{" "}
          <button type="button" className="font-semibold underline" onClick={() => setT({ tab: "kejadian", kejadian: String(k.id) })}>Buka kejadian</button>
          {r.pengaturan.kontak_darurat_ti ? <> · Kontak TI: <b>{r.pengaturan.kontak_darurat_ti}</b></> : null}
        </Alert>
      ))}
      {r && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Kejadian belum ditutup" value={angka(r.aktif.length)} icon={<Siren />} tone={r.aktif.some((k) => k.status === "BERLANGSUNG") ? "danger" : r.aktif.length ? "warning" : "success"} />
          <StatCard label="Kejadian 30 hari" value={angka(r.kejadian_30)} icon={<Activity />} tone="info" hint={`Total ${durasi(r.menit_30)}`} />
          <StatCard label="Input susulan 30 hari" value={angka(r.susulan_30)} icon={<ClipboardCheck />} tone="accent" />
          <StatCard
            label="Snapshot terakhir"
            value={r.snapshot_terakhir ? relatif(r.snapshot_terakhir.created_at) : "Belum ada"}
            icon={<Clock />}
            tone={!r.pengaturan.snapshot_aktif ? "warning" : "success"}
            hint={r.pengaturan.snapshot_aktif ? `Otomatis tiap ${r.pengaturan.interval_menit} menit` : "Snapshot otomatis nonaktif"}
          />
        </div>
      )}
      <Tabs
        value={t.tab}
        onValueChange={(tab) => setT({ tab, kejadian: "" })}
        items={[
          { value: "kejadian", label: "Kejadian", icon: <Siren /> },
          { value: "snapshot", label: "Snapshot luring", icon: <ShieldCheck />, hidden: !lihatSnapshot },
          { value: "susulan", label: "Input susulan", icon: <FileClock /> },
          { value: "pengaturan", label: "Pengaturan", icon: <Settings2 /> },
        ]}
      >
        <TabPanel value="kejadian" className="pt-5">{t.tab === "kejadian" && <KejadianTab onBaru={() => setBaru(true)} />}</TabPanel>
        <TabPanel value="snapshot" className="pt-5">{t.tab === "snapshot" && lihatSnapshot && <SnapshotTab />}</TabPanel>
        <TabPanel value="susulan" className="pt-5">{t.tab === "susulan" && <SusulanTab />}</TabPanel>
        <TabPanel value="pengaturan" className="pt-5">{t.tab === "pengaturan" && <PengaturanTab />}</TabPanel>
      </Tabs>
      {baru && <KejadianForm awal={null} onClose={() => setBaru(false)} onSaved={(k) => setT({ tab: "kejadian", kejadian: String(k.id) })} />}
    </div>
  );
}
