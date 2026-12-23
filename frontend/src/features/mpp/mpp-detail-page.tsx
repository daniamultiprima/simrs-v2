"use client";

/**
 * KASUS MPP satu kunjungan rawat inap.
 *   Formulir A : Skrining (butuh MPP?) → Asesmen (12 aspek + identifikasi masalah)
 *                → Perencanaan (rencana, tujuan, estimasi LOS/tanggal pulang, discharge planning)
 *   Formulir B : catatan implementasi (monitoring, fasilitasi, koordinasi, advokasi, ...)
 *   Terminasi  : alasan + kepuasan pasien/keluarga.
 * Estimasi pulang dari perencanaan disalin ke Rencana Pulang (Manajemen Bed).
 */
import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Check, ClipboardList, ExternalLink, FileText, Flag, NotebookPen, Plus, Printer, RotateCcw, Sparkles, Trash2, UserRoundCheck } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { jenisKelamin, rupiah, tanggal, tanggalJam, toInputDateTime } from "@/lib/format";
import { cn } from "@/lib/cn";
import type { FormSection } from "@/lib/types";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { AngkaInput, TanggalInput } from "@/components/ui/standar-input";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { BiayaJknChip } from "@/features/kontrak/biaya-jkn-chip";
import { LABEL_KEPUASAN, STATUS_MPP, useDetailMpp, useKonstantaMpp, useMppAction, type CatatanMpp, type DetailMpp, type KasusMpp, type KonstantaMpp, type StatusMpp } from "./api";

const cetakMpp = (kid: number) => window.open(`/cetak/mpp/${kid}`, "_blank", "noopener");
const LANGKAH: { status: StatusMpp; label: string }[] = [
  { status: "SKRINING", label: "Skrining" },
  { status: "ASESMEN", label: "Asesmen" },
  { status: "PERENCANAAN", label: "Perencanaan" },
  { status: "MONITORING", label: "Monitoring" },
  { status: "TERMINASI", label: "Terminasi" },
];

function langkahAwal(k: KasusMpp | null) {
  if (!k || k.status === "SKRINING" || k.status === "TIDAK_PERLU") return "skrining";
  if (k.status === "ASESMEN") return "asesmen";
  if (k.status === "PERENCANAAN") return "rencana";
  return "catatan";
}

/** Daftar centang butir (kode) — 1 kolom di HP, 2 kolom di layar lebar. */
function DaftarCentang({ butir, nilai, onChange, disabled, sorot }: { butir: { kode: string; label: string }[]; nilai: Set<string>; onChange: (v: Set<string>) => void; disabled?: boolean; sorot?: Set<string> }) {
  return (
    <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
      {butir.map((b) => {
        const on = nilai.has(b.kode);
        return (
          <label key={b.kode} className={cn("flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-sm transition-colors", on ? "border-primary-400 bg-primary-soft" : "border-border hover:border-primary-200", disabled && "cursor-not-allowed opacity-70")}>
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-[var(--brand)]"
              checked={on}
              disabled={disabled}
              onChange={(e) => {
                const n = new Set(nilai);
                if (e.target.checked) n.add(b.kode);
                else n.delete(b.kode);
                onChange(n);
              }}
            />
            <span className="min-w-0">
              {b.label}
              {sorot?.has(b.kode) && (
                <Badge tone="accent" className="ml-1.5 align-middle">
                  <Sparkles className="size-3" /> Saran sistem
                </Badge>
              )}
            </span>
          </label>
        );
      })}
    </div>
  );
}

function KunciAlert({ children }: { children: ReactNode }) {
  return <Alert tone="info">{children}</Alert>;
}

// =============================================================================
// FORMULIR A — SKRINING
// =============================================================================
function SkriningForm({ kid, d, k, ubah, onLanjut }: { kid: number; d: DetailMpp; k: KonstantaMpp; ubah: boolean; onLanjut: (t: string) => void }) {
  const action = useMppAction();
  const kasus = d.kasus;
  const [kriteria, setKriteria] = useState(() => new Set(kasus?.skrining ?? []));
  const [catatan, setCatatan] = useState(kasus?.skrining_catatan ?? "");
  const saran = new Set(d.saran_skrining);
  const belumDicentang = d.saran_skrining.filter((x) => !kriteria.has(x));

  const simpan = async () => {
    try {
      const r = (await action.mutateAsync({ method: "put", path: `/mpp/kunjungan/${kid}/skrining`, body: { kriteria: [...kriteria], catatan: catatan.trim() || null } })) as KasusMpp;
      if (r.perlu_mpp) {
        toast.success(`Skrining tersimpan — pasien memerlukan MPP (${kriteria.size} kriteria)`);
        onLanjut(r.asesmen_at ? (r.rencana ? "catatan" : "rencana") : "asesmen");
      } else toast.success("Skrining tersimpan — pasien tidak memerlukan MPP");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Card>
      <CardHeader
        title="Skrining kebutuhan MPP"
        description="Pasien memerlukan MPP bila memenuhi minimal satu kriteria. Kosongkan semua bila pasien tidak memerlukan MPP."
        icon={<ClipboardList />}
        actions={kasus?.skrining_at ? <span className="text-xs text-muted">Terakhir {tanggalJam(kasus.skrining_at)}</span> : null}
      />
      <div className="space-y-4">
        {belumDicentang.length > 0 && ubah && (
          <Alert tone="info" title="Saran dari data sistem">
            <p>Usia, readmisi ≤ 30 hari, atau lama rawat melebihi estimasi terdeteksi. Petugas tetap memutuskan.</p>
            <Button className="mt-2" size="xs" variant="outline" icon={<Sparkles />} onClick={() => setKriteria(new Set([...kriteria, ...belumDicentang]))}>
              Centang saran sistem
            </Button>
          </Alert>
        )}
        <DaftarCentang butir={k.skrining} nilai={kriteria} onChange={setKriteria} disabled={!ubah} sorot={saran} />
        <Field label="Catatan skrining">
          <Textarea rows={2} maxLength={500} value={catatan} onChange={(e) => setCatatan(e.target.value)} disabled={!ubah} />
        </Field>
        {kasus && kasus.status === "TIDAK_PERLU" && <Alert tone="success">Hasil skrining terakhir: pasien tidak memerlukan MPP. Skrining dapat diulang bila kondisi berubah.</Alert>}
        {ubah && (
          <div className="flex flex-wrap items-center justify-end gap-3">
            <span className="text-sm text-muted">{kriteria.size ? `${kriteria.size} kriteria terpenuhi → perlu MPP` : "Tidak ada kriteria → tidak perlu MPP"}</span>
            <Button loading={action.isPending} icon={<Check />} onClick={simpan}>
              Simpan skrining
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

// =============================================================================
// FORMULIR A — ASESMEN & IDENTIFIKASI MASALAH
// =============================================================================
function AsesmenForm({ kid, kasus, k, ubah, onLanjut }: { kid: number; kasus: KasusMpp; k: KonstantaMpp; ubah: boolean; onLanjut: (t: string) => void }) {
  const action = useMppAction();
  const [asesmen, setAsesmen] = useState<Record<string, string>>(() => ({ ...kasus.asesmen }));
  const [masalah, setMasalah] = useState(() => new Set(kasus.masalah));
  const [catatan, setCatatan] = useState(kasus.masalah_catatan ?? "");
  const [err, setErr] = useState<Record<string, string>>({});

  const simpan = async () => {
    const isi = Object.fromEntries(Object.entries(asesmen).map(([kode, v]) => [kode, v.trim()]).filter(([, v]) => v));
    if (!Object.keys(isi).length) return setErr({ asesmen: "Isi minimal satu aspek asesmen" });
    setErr({});
    try {
      const r = (await action.mutateAsync({ method: "put", path: `/mpp/kunjungan/${kid}/asesmen`, body: { asesmen: isi, masalah: [...masalah], masalah_catatan: catatan.trim() || null } })) as KasusMpp;
      toast.success("Asesmen MPP tersimpan");
      onLanjut(r.rencana ? "catatan" : "rencana");
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Asesmen MPP" description="Isi aspek yang relevan dengan kondisi pasien." icon={<NotebookPen />} actions={kasus.asesmen_at ? <span className="text-xs text-muted">Terakhir {tanggalJam(kasus.asesmen_at)}</span> : null} />
        {err.asesmen && <p className="mb-3 text-sm font-medium text-danger">{err.asesmen}</p>}
        <FormGrid cols={2}>
          {k.asesmen.map((a) => (
            <Field key={a.kode} label={a.label} error={err[`asesmen.${a.kode}`]}>
              <Textarea rows={2} maxLength={1000} value={asesmen[a.kode] ?? ""} onChange={(e) => setAsesmen({ ...asesmen, [a.kode]: e.target.value })} disabled={!ubah} />
            </Field>
          ))}
        </FormGrid>
      </Card>
      <Card>
        <CardHeader title="Identifikasi masalah – risiko – kesempatan" icon={<Flag />} />
        <div className="space-y-4">
          <DaftarCentang butir={k.masalah} nilai={masalah} onChange={setMasalah} disabled={!ubah} />
          <Field label="Uraian masalah">
            <Textarea rows={2} maxLength={1000} value={catatan} onChange={(e) => setCatatan(e.target.value)} disabled={!ubah} />
          </Field>
          {ubah && (
            <div className="flex justify-end">
              <Button loading={action.isPending} icon={<Check />} onClick={simpan}>
                Simpan asesmen
              </Button>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

// =============================================================================
// FORMULIR A — PERENCANAAN & DISCHARGE PLANNING
// =============================================================================
type TemplateAsesmen = { skema?: { sections: FormSection[] } };

function nilaiForm(v: unknown): string {
  if (v == null || v === "") return "-";
  if (Array.isArray(v)) return v.length ? v.map(String).join(", ") : "-";
  if (typeof v === "boolean") return v ? "Ya" : "Tidak";
  const s = String(v);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? tanggal(s) : s;
}
const labelKunci = (k: string) => k.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/** Formulir RENCANA_PULANG (asesmen keperawatan) terakhir — label dari skema bila boleh membaca RME. */
function RingkasanFormPulang({ form }: { form: NonNullable<DetailMpp["form_rencana_pulang"]> }) {
  const { can } = useAuth();
  const bolehRme = can("rme.lihat");
  const tpl = useQuery({ queryKey: ["mpp", "form-pulang", form.id], queryFn: ({ signal }) => api.get<TemplateAsesmen>(`/rme/asesmen/${form.id}`, undefined, signal), enabled: bolehRme, staleTime: 5 * 60_000 });
  const label = useMemo(() => new Map((tpl.data?.skema?.sections ?? []).flatMap((s) => s.fields.map((f) => [f.key, f.label ?? labelKunci(f.key)] as const))), [tpl.data]);
  const isi = Object.entries(form.data).filter(([, v]) => v != null && v !== "" && !(Array.isArray(v) && !v.length));
  return (
    <Card>
      <CardHeader title="Discharge planning keperawatan" description={`Formulir Perencanaan Pulang · ${tanggalJam(form.waktu)}`} icon={<FileText />} />
      {isi.length ? <DescList items={isi.map(([k, v]) => ({ label: label.get(k) ?? labelKunci(k), value: nilaiForm(v) }))} /> : <p className="text-sm text-muted">Formulir kosong.</p>}
    </Card>
  );
}

function RencanaForm({ kid, d, kasus, k, ubah, onLanjut }: { kid: number; d: DetailMpp; kasus: KasusMpp; k: KonstantaMpp; ubah: boolean; onLanjut: (t: string) => void }) {
  const action = useMppAction();
  const masuk = String(d.kunjungan?.waktu_mulai ?? d.kunjungan?.waktu_daftar ?? "").slice(0, 10);
  const [rencana, setRencana] = useState(kasus.rencana ?? "");
  const [tujuan, setTujuan] = useState(kasus.tujuan ?? "");
  const [los, setLos] = useState<number | "">(kasus.estimasi_los_hari ?? "");
  const [estimasi, setEstimasi] = useState(kasus.estimasi_pulang ? String(kasus.estimasi_pulang).slice(0, 10) : "");
  const [butir, setButir] = useState(() => new Set(kasus.rencana_pulang));
  const [err, setErr] = useState<Record<string, string>>({});

  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!rencana.trim()) e.rencana = "Perencanaan manajemen pelayanan wajib diisi";
    if (los !== "" && (!Number.isInteger(los) || los < 1 || los > 365)) e.estimasi_los_hari = "Bilangan bulat 1–365 hari";
    if (estimasi && !/^\d{4}-\d{2}-\d{2}$/.test(estimasi)) e.estimasi_pulang = "Tanggal tidak lengkap (HH/BB/TTTT)";
    else if (estimasi && masuk && estimasi < masuk) e.estimasi_pulang = "Estimasi pulang sebelum tanggal masuk";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      const r = (await action.mutateAsync({
        method: "put",
        path: `/mpp/kunjungan/${kid}/rencana`,
        body: { rencana: rencana.trim(), tujuan: tujuan.trim() || null, estimasi_los_hari: los === "" ? null : los, estimasi_pulang: estimasi || null, rencana_pulang: [...butir] },
      })) as KasusMpp;
      toast.success(r.estimasi_pulang ? `Perencanaan tersimpan — estimasi pulang ${tanggal(r.estimasi_pulang)}` : "Perencanaan tersimpan");
      onLanjut("catatan");
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  const kj = d.kunjungan;
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Perencanaan manajemen pelayanan pasien" icon={<NotebookPen />} />
        <div className="space-y-4">
          <Field label="Perencanaan" required error={err.rencana} hint="Koordinasi, fasilitasi, advokasi, dan kebutuhan pelayanan yang direncanakan.">
            <Textarea rows={4} maxLength={5000} value={rencana} onChange={(e) => setRencana(e.target.value)} disabled={!ubah} invalid={!!err.rencana} />
          </Field>
          <Field label="Tujuan / sasaran terukur" error={err.tujuan}>
            <Textarea rows={2} maxLength={1000} value={tujuan} onChange={(e) => setTujuan(e.target.value)} disabled={!ubah} />
          </Field>
          <FormGrid cols={2}>
            <Field label="Estimasi lama rawat" error={err.estimasi_los_hari} hint={masuk ? `Masuk ${tanggal(masuk)}. Isi salah satu — yang lain dihitung otomatis.` : undefined}>
              <AngkaInput bulat value={los} onChange={setLos} disabled={!ubah} invalid={!!err.estimasi_los_hari} trailing="hari" />
            </Field>
            <Field label="Estimasi tanggal pulang" error={err.estimasi_pulang} hint="Disalin ke Rencana Pulang (Manajemen Bed)">
              <TanggalInput value={estimasi} onChange={setEstimasi} min={masuk || undefined} disabled={!ubah} invalid={!!err.estimasi_pulang} />
            </Field>
          </FormGrid>
        </div>
      </Card>
      <Card>
        <CardHeader title="Kebutuhan pasca rawat (discharge planning)" icon={<ClipboardList />} />
        <div className="space-y-4">
          <DaftarCentang butir={k.rencana_pulang} nilai={butir} onChange={setButir} disabled={!ubah} />
          {kj && (kj.estimasi_pulang || kj.order_pulang_at) && (
            <p className="text-sm text-muted">
              Rencana pulang ruangan: {kj.estimasi_pulang ? `estimasi ${tanggal(kj.estimasi_pulang)}${kj.estimasi_sumber ? ` (oleh ${kj.estimasi_sumber})` : ""}` : "belum ada estimasi"}
              {kj.order_pulang_at ? ` · order pulang ${tanggalJam(kj.order_pulang_at)}` : ""}
              {kj.keluar_ruang_at ? ` · keluar ruangan ${tanggalJam(kj.keluar_ruang_at)}` : ""}
            </p>
          )}
          {ubah && (
            <div className="flex justify-end">
              <Button loading={action.isPending} icon={<Check />} onClick={simpan}>
                Simpan perencanaan
              </Button>
            </div>
          )}
        </div>
      </Card>
      {d.form_rencana_pulang && <RingkasanFormPulang form={d.form_rencana_pulang} />}
    </div>
  );
}

// =============================================================================
// FORMULIR B — CATATAN IMPLEMENTASI
// =============================================================================
function CatatanPanel({ kid, d, k, ubah }: { kid: number; d: DetailMpp; k: KonstantaMpp; ubah: boolean }) {
  const { user } = useAuth();
  const confirm = useConfirm();
  const action = useMppAction();
  const [jenis, setJenis] = useState("");
  const [waktu, setWaktu] = useState(() => toInputDateTime());
  const [isi, setIsi] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  // Waktu "sekarang" dibekukan per render daftar (aturan render murni) — cukup untuk batas 24 jam.
  const [sekarang] = useState(() => Date.now());

  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!jenis) e.jenis = "Jenis catatan wajib dipilih";
    if (!isi.trim()) e.isi = "Isi catatan wajib diisi";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await action.mutateAsync({ path: `/mpp/kunjungan/${kid}/catatan`, body: { jenis, waktu: waktu || null, isi: isi.trim() } });
      toast.success("Catatan MPP ditambahkan");
      setIsi("");
      setWaktu(toInputDateTime());
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  const hapus = async (c: CatatanMpp) => {
    if (!(await confirm({ title: "Hapus catatan?", description: "Hanya untuk koreksi salah input (≤ 24 jam). Isi lama tetap tercatat di jejak audit.", tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await action.mutateAsync({ method: "delete", path: `/mpp/catatan/${c.id}` });
      toast.success("Catatan dihapus");
    } catch (x) {
      toastGagal(x);
    }
  };
  const bolehHapus = (c: CatatanMpp) => ubah && c.petugas_id === user?.id && sekarang - new Date(c.created_at.replace(" ", "T")).getTime() <= 24 * 3_600_000;

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
      {ubah ? (
        <Card className="h-fit">
          <CardHeader title="Tambah catatan" description="Formulir B — implementasi manajemen pelayanan pasien." icon={<Plus />} />
          <div className="space-y-4">
            <FormGrid cols={2}>
              <Field label="Jenis" required error={err.jenis}>
                <Select value={jenis} onChange={(e) => setJenis(e.target.value)} placeholder="— Pilih —" invalid={!!err.jenis} options={Object.entries(k.jenis_catatan).map(([value, label]) => ({ value, label }))} />
              </Field>
              <Field label="Waktu" error={err.waktu}>
                <Input type="datetime-local" value={waktu} onChange={(e) => setWaktu(e.target.value)} invalid={!!err.waktu} />
              </Field>
            </FormGrid>
            <Field label="Isi catatan" required error={err.isi}>
              <Textarea rows={5} maxLength={5000} value={isi} onChange={(e) => setIsi(e.target.value)} invalid={!!err.isi} placeholder="Mis. koordinasi dengan DPJP & farmasi terkait obat pulang; edukasi keluarga tentang perawatan luka." />
            </Field>
            <div className="flex justify-end">
              <Button loading={action.isPending} icon={<Plus />} onClick={simpan}>
                Simpan catatan
              </Button>
            </div>
          </div>
        </Card>
      ) : null}
      <Card padded={false} className={ubah ? undefined : "xl:col-span-2"}>
        <div className="p-5 pb-0">
          <CardHeader title="Catatan implementasi" description={`${d.catatan.length} catatan`} icon={<NotebookPen />} />
        </div>
        {!d.catatan.length ? (
          <EmptyState icon={<NotebookPen />} title="Belum ada catatan" />
        ) : (
          <ol className="divide-y divide-border">
            {d.catatan.map((c) => (
              <li key={c.id} className="px-5 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <Badge tone="primary">{k.jenis_catatan[c.jenis] ?? c.jenis}</Badge>
                    <span className="tabular text-muted">{tanggalJam(c.waktu)}</span>
                    <span className="text-muted">· {c.petugas_nama ?? "-"}</span>
                  </p>
                  {bolehHapus(c) && (
                    <Button size="icon-sm" variant="danger-ghost" aria-label="Hapus catatan" onClick={() => hapus(c)}>
                      <Trash2 />
                    </Button>
                  )}
                </div>
                <p className="mt-1.5 whitespace-pre-line text-sm">{c.isi}</p>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}

// =============================================================================
// TERMINASI
// =============================================================================
function TerminasiDialog({ kid, k, onClose }: { kid: number; k: KonstantaMpp; onClose: () => void }) {
  const action = useMppAction();
  const [alasan, setAlasan] = useState("");
  const [kepuasan, setKepuasan] = useState("");
  const [catatan, setCatatan] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = async () => {
    if (!alasan) return setErr({ alasan: "Alasan terminasi wajib dipilih" });
    try {
      await action.mutateAsync({ path: `/mpp/kunjungan/${kid}/terminasi`, body: { alasan, kepuasan: kepuasan || null, catatan: catatan.trim() || null } });
      toast.success("Kasus MPP diterminasi");
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Terminasi Kasus MPP"
      description="Kasus yang diterminasi tidak dapat diubah lagi."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="danger" loading={action.isPending} onClick={simpan}>
            Terminasi
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Alasan" required error={err.alasan}>
          <Select value={alasan} onChange={(e) => setAlasan(e.target.value)} placeholder="— Pilih —" invalid={!!err.alasan} options={Object.entries(k.alasan_terminasi).map(([value, label]) => ({ value, label }))} />
        </Field>
        <Field label="Kepuasan pasien / keluarga" error={err.kepuasan}>
          <Select value={kepuasan} onChange={(e) => setKepuasan(e.target.value)} placeholder="— Tidak dicatat —" options={Object.entries(LABEL_KEPUASAN).map(([value, label]) => ({ value, label }))} />
        </Field>
        <Field label="Catatan" error={err.catatan}>
          <Textarea rows={3} maxLength={1000} value={catatan} onChange={(e) => setCatatan(e.target.value)} placeholder="Hasil akhir manajemen pelayanan, tindak lanjut pasca rawat" />
        </Field>
      </div>
    </Modal>
  );
}

// =============================================================================
// HALAMAN
// =============================================================================
function Stepper({ status }: { status: StatusMpp | null }) {
  const idx = status === "TIDAK_PERLU" ? 0 : status ? LANGKAH.findIndex((l) => l.status === status) : -1;
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-2 text-xs font-semibold">
      {LANGKAH.map((l, i) => {
        const selesai = i < idx || (status === "TERMINASI" && i === idx);
        const aktif = i === idx && status !== "TERMINASI";
        return (
          <li key={l.status} className="flex items-center gap-2">
            <span className={cn("grid size-6 place-items-center rounded-full ring-1", selesai ? "bg-success text-white ring-success" : aktif ? "bg-primary-600 text-white ring-primary-600" : "bg-surface text-subtle ring-border")}>{selesai ? <Check className="size-3.5" /> : i + 1}</span>
            <span className={aktif ? "text-fg" : "text-muted"}>{l.label}</span>
            {i < LANGKAH.length - 1 && <span className="hidden h-px w-6 bg-border sm:block" />}
          </li>
        );
      })}
    </ol>
  );
}

export function MppDetailPage({ kunjunganId }: { kunjunganId: number }) {
  const { user, can } = useAuth();
  const action = useMppAction();
  const konstanta = useKonstantaMpp();
  const { data: d, isLoading, error, refetch } = useDetailMpp(kunjunganId);
  const [s, setS] = useUrlState({ langkah: "" });
  const [terminasi, setTerminasi] = useState(false);

  if (error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Kasus MPP" breadcrumb={<Link href="/mpp">Manajer Pelayanan Pasien</Link>} />
        <Card>
          <ErrorState message={errorMessage(error)} onRetry={() => refetch()} error={error} />
        </Card>
      </div>
    );
  }
  if (isLoading || !d || !konstanta.data) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-16 w-2/3" />
        <Skeleton className="h-40 w-full rounded-2xl" />
        <Skeleton className="h-96 w-full rounded-2xl" />
      </div>
    );
  }

  const k = konstanta.data;
  const kasus = d.kasus;
  const kj = d.kunjungan;
  const tulis = can("mpp.tulis");
  const terminated = kasus?.status === "TERMINASI";
  const ubah = tulis && !terminated;
  const langkah = s.langkah || langkahAwal(kasus);
  const pindah = (langkah: string) => setS({ langkah });
  const bolehBiayaJkn = kj?.penjamin_jenis === "BPJS" && can("rme.lihat", "kasir.lihat", "klaim.lihat", "penjamin.lihat");

  const ambil = async () => {
    try {
      await action.mutateAsync({ path: `/mpp/kunjungan/${kunjunganId}/ambil` });
      toast.success("Anda menjadi MPP penanggung jawab kasus ini");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumb={
          <Link href="/mpp" className="inline-flex items-center gap-1 hover:text-fg">
            <ArrowLeft className="size-3.5" /> Manajer Pelayanan Pasien
          </Link>
        }
        title={kj?.pasien_nama ?? "Kasus MPP"}
        description={kj ? `RM ${kj.no_rm} · ${kj.no_registrasi} · ${kj.bed_nama ?? kj.unit_nama}` : undefined}
        actions={
          <>
            {kasus && (
              <Button variant="outline" size="sm" icon={<Printer />} onClick={() => cetakMpp(kunjunganId)}>
                Cetak Formulir A/B
              </Button>
            )}
            {can("rme.lihat", "rme.tulis") && (
              <Link href={`/kunjungan/${kunjunganId}`} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-[13px] font-semibold hover:bg-surface-2 [&_svg]:size-4">
                <ExternalLink /> Rekam medis
              </Link>
            )}
            {ubah && kasus?.mpp_pengguna_id !== user?.id && (
              <Button variant="secondary" size="sm" icon={<UserRoundCheck />} loading={action.isPending} onClick={ambil}>
                Ambil kasus
              </Button>
            )}
            {ubah && kasus && (
              <Button variant="danger-ghost" size="sm" icon={<Flag />} onClick={() => setTerminasi(true)}>
                Terminasi
              </Button>
            )}
          </>
        }
      />

      {kj && (
        <Card>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <StatusBadge status={kasus?.status ?? "BELUM"} map={STATUS_MPP} />
            {kasus?.mpp_nama && <Badge tone="neutral">MPP: {kasus.mpp_pengguna_id === user?.id ? `${kasus.mpp_nama} (saya)` : kasus.mpp_nama}</Badge>}
            {kj.readmisi_30 && (
              <Badge tone="danger">
                <RotateCcw className="size-3" /> Readmisi ≤ 30 hari
              </Badge>
            )}
            {kj.status === "SELESAI" && <Badge tone="warning">Pasien sudah pulang{kj.waktu_selesai ? ` ${tanggalJam(kj.waktu_selesai)}` : ""}</Badge>}
            {bolehBiayaJkn && <BiayaJknChip kunjunganId={kunjunganId} />}
          </div>
          <DescList
            cols={3}
            items={[
              { label: "Pasien", value: `${jenisKelamin(kj.jenis_kelamin)} · ${kj.umur_tahun} th${kj.tanggal_lahir ? ` (${tanggal(kj.tanggal_lahir)})` : ""}` },
              { label: "Masuk / lama rawat", value: `${tanggalJam(kj.waktu_mulai ?? kj.waktu_daftar)} · hari ke-${kj.los_hari ?? "-"}` },
              { label: "DPJP", value: kj.dokter_nama || "-" },
              { label: "Penjamin / kelas", value: `${kj.penjamin_nama}${kj.kelas_nama ? ` · ${kj.kelas_nama}` : ""}` },
              { label: "Diagnosis", value: kj.diagnosis || kj.keluhan_utama || "-" },
              {
                label: "Estimasi pulang",
                value: kj.estimasi_pulang ? `${tanggal(kj.estimasi_pulang)}${kj.estimasi_sumber ? ` (${kj.estimasi_sumber})` : ""}${kasus?.estimasi_los_hari ? ` · LOS ${kasus.estimasi_los_hari} hari` : ""}` : "-",
              },
              { label: "Biaya berjalan", value: kj.biaya_berjalan != null ? rupiah(kj.biaya_berjalan) : "-" },
              { label: "Alamat", value: kj.alamat || "-" },
            ]}
          />
          <div className="mt-5 border-t border-border pt-4">
            <Stepper status={kasus?.status ?? null} />
          </div>
        </Card>
      )}

      {terminated && kasus && (
        <Alert tone="success" title={`Kasus diterminasi ${tanggalJam(kasus.terminasi_at)}`}>
          {k.alasan_terminasi[kasus.terminasi_alasan ?? ""] ?? kasus.terminasi_alasan}
          {kasus.terminasi_kepuasan ? ` · ${LABEL_KEPUASAN[kasus.terminasi_kepuasan]}` : ""}
          {kasus.terminasi_catatan ? ` — ${kasus.terminasi_catatan}` : ""}
        </Alert>
      )}
      {!tulis && <Alert tone="info">Anda hanya dapat melihat kasus ini (izin MPP tulis diperlukan untuk mengisi formulir).</Alert>}

      <Tabs
        value={langkah}
        onValueChange={pindah}
        items={[
          { value: "skrining", label: "Skrining", icon: <ClipboardList /> },
          { value: "asesmen", label: "Asesmen", icon: <NotebookPen /> },
          { value: "rencana", label: "Perencanaan", icon: <Flag /> },
          { value: "catatan", label: "Catatan (Formulir B)", icon: <FileText />, badge: d.catatan.length ? <Badge>{d.catatan.length}</Badge> : null },
        ]}
      >
        <TabPanel value="skrining">
          <SkriningForm key={`s-${kasus?.updated_at ?? "baru"}`} kid={kunjunganId} d={d} k={k} ubah={ubah} onLanjut={pindah} />
        </TabPanel>
        <TabPanel value="asesmen">
          {!kasus?.perlu_mpp ? (
            <KunciAlert>{kasus ? "Hasil skrining: pasien tidak memerlukan MPP." : "Lakukan skrining terlebih dahulu."}</KunciAlert>
          ) : (
            <AsesmenForm key={`a-${kasus.updated_at}`} kid={kunjunganId} kasus={kasus} k={k} ubah={ubah} onLanjut={pindah} />
          )}
        </TabPanel>
        <TabPanel value="rencana">
          {!kasus?.perlu_mpp ? (
            <KunciAlert>{kasus ? "Hasil skrining: pasien tidak memerlukan MPP." : "Lakukan skrining terlebih dahulu."}</KunciAlert>
          ) : !kasus.asesmen_at ? (
            <KunciAlert>Lengkapi asesmen MPP terlebih dahulu.</KunciAlert>
          ) : (
            <RencanaForm key={`r-${kasus.updated_at}`} kid={kunjunganId} d={d} kasus={kasus} k={k} ubah={ubah} onLanjut={pindah} />
          )}
        </TabPanel>
        <TabPanel value="catatan">
          {!kasus?.perlu_mpp ? (
            <KunciAlert>{kasus ? "Hasil skrining: pasien tidak memerlukan MPP." : "Lakukan skrining terlebih dahulu."}</KunciAlert>
          ) : (
            <CatatanPanel kid={kunjunganId} d={d} k={k} ubah={ubah} />
          )}
        </TabPanel>
      </Tabs>

      {terminasi && <TerminasiDialog kid={kunjunganId} k={k} onClose={() => setTerminasi(false)} />}
    </div>
  );
}
