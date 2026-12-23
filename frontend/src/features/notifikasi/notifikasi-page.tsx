"use client";

/**
 * PUSAT NOTIFIKASI — template pesan WhatsApp/Email, log antrean pengiriman
 * (dengan percobaan ulang otomatis), dan kirim pesan uji.
 * Kredensial gateway WA & SMTP diatur di Pengaturan → Integrasi (vault terenkripsi).
 * KEAMANAN: nomor/email tujuan disamarkan di daftar; isi pesan OTP tidak pernah ditampilkan.
 * [N2-24] Kebijakan notifikasi proaktif (giliran, obat siap, survei, batas harian, jam tenang) & daftar opt-out.
 * [N2-31] Pemetaan template HSM WhatsApp Cloud API (nama template Meta, bahasa, urutan parameter, kategori)
 *         dan status penyedia (terkirim/sampai/dibaca/gagal) dari webhook.
 */
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, BellRing, Mail, MessageCircle, MessagesSquare, Pencil, Plus, RotateCcw, Save, Send, Trash2 } from "lucide-react";
import { useConfirm } from "@/components/ui/confirm";
import { useUrlState } from "@/hooks/use-url-state";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, type Tone } from "@/components/ui/badge";
import { Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Drawer, Modal } from "@/components/ui/modal";
import { Tabs } from "@/components/ui/tabs";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";

type Template = {
  id: number;
  kode: string;
  nama: string;
  kanal: "WA" | "EMAIL";
  pemicu: string;
  subjek: string | null;
  isi: string;
  aktif: number;
  updated_at: string;
  wa_template_nama?: string | null;
  wa_template_bahasa?: string | null;
  wa_parameter?: string[] | null;
  wa_kategori?: "UTILITY" | "MARKETING" | "AUTHENTICATION" | null;
};
type Pesan = {
  id: number;
  template_kode: string | null;
  kanal: "WA" | "EMAIL";
  tujuan: string;
  subjek: string | null;
  status: "PENDING" | "TERKIRIM" | "GAGAL" | "DIBATALKAN";
  percobaan: number;
  error: string | null;
  kirim_setelah: string;
  terkirim_at: string | null;
  created_at: string;
  ref_tipe: string | null;
  ref_id: number | null;
  no_rm: string | null;
  pasien_nama: string | null;
  provider?: string | null;
  status_provider?: "SENT" | "DELIVERED" | "READ" | "FAILED" | null;
  error_provider?: string | null;
};
const STATUS_PROVIDER: Record<string, string> = { SENT: "terkirim ke WA", DELIVERED: "sampai", READ: "dibaca", FAILED: "gagal sampai" };

const PEMICU: Record<string, { label: string; placeholder: string }> = {
  KONTROL_H1: { label: "Pengingat kontrol (H-1)", placeholder: "{nama} {tanggal} {rs}" },
  HASIL_SIAP: { label: "Hasil pemeriksaan siap", placeholder: "{nama} {jenis} {rs}" },
  TAGIHAN_FINAL: { label: "Tagihan difinalkan", placeholder: "{nama} {no_tagihan} {total} {rs}" },
  TAGIHAN_LUNAS: { label: "Tagihan lunas", placeholder: "{nama} {no_tagihan} {rs}" },
  SLIP_GAJI: { label: "Slip gaji tersedia", placeholder: "{nama} {periode} {rs}" },
  OTP_PORTAL: { label: "Kode OTP portal pasien", placeholder: "{kode} {rs} — wajib memuat {kode}" },
  GILIRAN_DEKAT: { label: "Giliran antrean sebentar lagi", placeholder: "{nama} {kode} {unit} {sisa} {eta} {rs}" },
  OBAT_SIAP: { label: "Obat siap diambil", placeholder: "{nama} {kode} {depo} {no_resep} {rs}" },
  SURVEI_KUNJUNGAN: { label: "Survei kepuasan setelah kunjungan", placeholder: "{nama} {unit} {tautan} {berlaku} {rs}" },
  KOMPLAIN_DITANGGAPI: { label: "Pengaduan ditanggapi/selesai", placeholder: "{nama} {no_komplain} {status} {rs}" },
  RESEP_ULANG: { label: "Keputusan resep ulang", placeholder: "{nama} {no_permintaan} {status} {keterangan} {rs}" },
  PENGINGAT_OBAT: { label: "Pengingat minum obat", placeholder: "{nama} {obat} {dosis} {jam} {rs}" },
  PENGGANTIAN_OBAT: { label: "Penggantian biaya obat JKN disetujui", placeholder: "{nama} {obat} {nominal} {rs}" },
  MANUAL: { label: "Manual", placeholder: "{nama} {rs}" },
};
const STATUS: Record<Pesan["status"], { label: string; tone: Tone }> = {
  PENDING: { label: "Menunggu", tone: "info" },
  TERKIRIM: { label: "Terkirim", tone: "success" },
  GAGAL: { label: "Gagal", tone: "danger" },
  DIBATALKAN: { label: "Dibatalkan", tone: "neutral" },
};
const KanalIcon = ({ k }: { k: "WA" | "EMAIL" }) => (k === "WA" ? <MessageCircle className="size-4 text-success" /> : <Mail className="size-4 text-info" />);

export function NotifikasiPage() {
  const [s, set] = useUrlState({ tab: "template" });
  return (
    <>
      <PageHeader
        title="Notifikasi Pasien & Pegawai"
        description="Pesan WhatsApp & email otomatis: pengingat kontrol, hasil siap, tagihan, slip gaji, dan kode OTP portal."
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <Link href="/notifikasi/inbox" className="inline-flex items-center gap-1 text-sm font-semibold text-primary-600 hover:underline"><MessagesSquare className="size-4" /> Kotak masuk WA</Link>
            <Link href="/sistem" className="text-sm font-semibold text-primary-600 hover:underline">Atur WhatsApp Cloud API / gateway & SMTP →</Link>
          </div>
        }
      />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => set({ tab })}
        items={[
          { value: "template", label: "Template" },
          { value: "antrian", label: "Log Pengiriman" },
          { value: "kebijakan", label: "Notifikasi Proaktif" },
          { value: "optout", label: "Opt-out (STOP)" },
          { value: "uji", label: "Kirim Uji" },
        ]}
        className="mb-5"
      />
      {s.tab === "template" && <TemplateTab />}
      {s.tab === "antrian" && <AntrianTab />}
      {s.tab === "kebijakan" && <KebijakanTab />}
      {s.tab === "optout" && <OptoutTab />}
      {s.tab === "uji" && <UjiTab />}
    </>
  );
}

// -----------------------------------------------------------------------------
function TemplateTab() {
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["notifikasi", "template"], queryFn: () => api.get<Template[]>("/notifikasi/template") });
  const [edit, setEdit] = useState<Partial<Template> | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const confirm = useConfirm();

  const hapus = async () => {
    if (!edit?.id) return;
    const ok = await confirm({
      title: `Hapus template ${edit.kode}?`,
      description: edit.pemicu && edit.pemicu !== "MANUAL" ? "Pesan otomatis untuk pemicu ini tidak akan dikirim lagi. Riwayat pengiriman tetap tersimpan." : "Riwayat pengiriman tetap tersimpan.",
      tone: "danger",
      confirmText: "Hapus",
    });
    if (!ok) return;
    try {
      await api.delete(`/notifikasi/template/${edit.id}`);
      toast.success("Template dihapus");
      setEdit(null);
      qc.invalidateQueries({ queryKey: ["notifikasi", "template"] });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const simpan = async () => {
    if (!edit) return;
    setErrors({});
    setSaving(true);
    const body = {
      nama: edit.nama,
      kanal: edit.kanal,
      pemicu: edit.pemicu,
      subjek: edit.subjek || null,
      isi: edit.isi,
      aktif: Boolean(edit.aktif),
      ...(edit.kanal === "WA"
        ? { wa_template_nama: edit.wa_template_nama || null, wa_template_bahasa: edit.wa_template_bahasa || null, wa_parameter: edit.wa_parameter ?? [], wa_kategori: edit.wa_kategori || null }
        : {}),
    };
    try {
      if (edit.id) await api.patch(`/notifikasi/template/${edit.id}`, body);
      else await api.post("/notifikasi/template", { ...body, kode: edit.kode });
      toast.success("Template disimpan");
      setEdit(null);
      qc.invalidateQueries({ queryKey: ["notifikasi", "template"] });
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card padded={false}>
      <div className="flex items-center justify-between gap-3 border-b border-border p-4">
        <p className="text-sm text-muted">Pesan hanya dikirim ke pasien yang memberi izin (persetujuan WA/email), kecuali kode OTP yang diminta sendiri.</p>
        <Button icon={<Plus />} onClick={() => { setErrors({}); setEdit({ kode: "", nama: "", kanal: "WA", pemicu: "MANUAL", subjek: "", isi: "", aktif: 1 }); }}>Template</Button>
      </div>
      <DataTable
        rows={data}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={refetch}
        rowKey={(r) => r.id}
        onRowClick={(r) => { setErrors({}); setEdit(r); }}
        empty={<EmptyState icon={<BellRing />} title="Belum ada template" />}
        columns={[
          { key: "nama", header: "Template", cell: (r) => (<div className="flex items-start gap-2"><KanalIcon k={r.kanal} /><div><p className="font-semibold">{r.nama}</p><p className="tabular text-xs text-muted">{r.kode}</p></div></div>) },
          { key: "pemicu", header: "Pemicu", cell: (r) => PEMICU[r.pemicu]?.label ?? r.pemicu },
          { key: "isi", header: "Isi", hideOnMobile: true, cell: (r) => <p className="line-clamp-2 max-w-md text-xs text-muted">{r.isi}</p> },
          { key: "aktif", header: "Status", cell: (r) => (r.aktif ? <Badge tone="success">Aktif</Badge> : <Badge>Nonaktif</Badge>) },
          { key: "aksi", header: "", align: "right", cell: () => <Pencil className="ml-auto size-4 text-subtle" /> },
        ]}
      />
      <Drawer
        open={!!edit}
        onOpenChange={(o) => !o && setEdit(null)}
        title={edit?.id ? `Ubah template ${edit.kode}` : "Template baru"}
        description="Gunakan {placeholder} untuk data dinamis."
        dismissable={false}
        onSubmit={simpan}
        footer={<>{edit?.id ? <Button variant="danger-ghost" icon={<Trash2 />} className="mr-auto" onClick={hapus}>Hapus</Button> : null}<Button variant="ghost" onClick={() => setEdit(null)}>Batal</Button><Button type="submit" loading={saving}>Simpan</Button></>}
      >
        {edit && (
          <FormGrid>
            <Field label="Kode" required error={errors.kode} hint="Huruf besar, angka, garis bawah">
              <Input value={edit.kode ?? ""} disabled={!!edit.id} onChange={(e) => setEdit({ ...edit, kode: e.target.value.toUpperCase() })} maxLength={40} />
            </Field>
            <Field label="Nama" required error={errors.nama}>
              <Input value={edit.nama ?? ""} onChange={(e) => setEdit({ ...edit, nama: e.target.value })} maxLength={120} />
            </Field>
            <Field label="Kanal">
              <Select value={edit.kanal} onChange={(e) => setEdit({ ...edit, kanal: e.target.value as Template["kanal"] })} options={[{ value: "WA", label: "WhatsApp" }, { value: "EMAIL", label: "Email" }]} />
            </Field>
            <Field label="Pemicu">
              <Select value={edit.pemicu} onChange={(e) => setEdit({ ...edit, pemicu: e.target.value })} options={Object.entries(PEMICU).map(([value, p]) => ({ value, label: p.label }))} />
            </Field>
            {edit.kanal === "EMAIL" && (
              <Field label="Subjek" className="sm:col-span-2" error={errors.subjek}>
                <Input value={edit.subjek ?? ""} onChange={(e) => setEdit({ ...edit, subjek: e.target.value })} maxLength={150} />
              </Field>
            )}
            <Field label="Isi pesan" required className="sm:col-span-2" error={errors.isi} hint={`Placeholder: ${PEMICU[edit.pemicu ?? "MANUAL"]?.placeholder ?? ""}`}>
              <Textarea value={edit.isi ?? ""} onChange={(e) => setEdit({ ...edit, isi: e.target.value })} maxLength={2000} rows={7} />
            </Field>
            {edit.kanal === "WA" && (
              <>
                <p className="text-sm font-semibold sm:col-span-2">Template HSM WhatsApp Cloud API (wajib di luar jendela layanan 24 jam)</p>
                <Field label="Nama template di Meta" error={errors.wa_template_nama} hint="Huruf kecil/angka/garis bawah, sesuai template yang DISETUJUI di WhatsApp Manager">
                  <Input value={edit.wa_template_nama ?? ""} onChange={(e) => setEdit({ ...edit, wa_template_nama: e.target.value.toLowerCase() })} maxLength={512} />
                </Field>
                <Field label="Bahasa" error={errors.wa_template_bahasa} hint="mis. id, en_US">
                  <Input value={edit.wa_template_bahasa ?? ""} onChange={(e) => setEdit({ ...edit, wa_template_bahasa: e.target.value })} maxLength={10} />
                </Field>
                <Field label="Urutan parameter {{1}}, {{2}}, …" error={errors.wa_parameter} hint="Nama placeholder dipisah koma, mis. nama,kode,unit">
                  <Input
                    value={(edit.wa_parameter ?? []).join(",")}
                    onChange={(e) => setEdit({ ...edit, wa_parameter: e.target.value.split(",").map((x) => x.trim().replace(/[{}]/g, "")).filter(Boolean) })}
                  />
                </Field>
                <Field label="Kategori template">
                  <Select value={edit.wa_kategori ?? ""} onChange={(e) => setEdit({ ...edit, wa_kategori: (e.target.value || null) as Template["wa_kategori"] })} options={[{ value: "", label: "-" }, { value: "UTILITY", label: "Utility" }, { value: "AUTHENTICATION", label: "Authentication (OTP)" }, { value: "MARKETING", label: "Marketing" }]} />
                </Field>
              </>
            )}
            <div className="sm:col-span-2">
              <Switch checked={Boolean(edit.aktif)} onChange={(v) => setEdit({ ...edit, aktif: v ? 1 : 0 })} label="Aktif" />
            </div>
            {edit.pemicu === "OTP_PORTAL" && <Alert tone="warning" className="sm:col-span-2">Pesan OTP wajib memuat {"{kode}"} dan peringatan agar tidak dibagikan ke siapa pun.</Alert>}
          </FormGrid>
        )}
      </Drawer>
    </Card>
  );
}

// -----------------------------------------------------------------------------
function AntrianTab() {
  const qc = useQueryClient();
  const [f, setF] = useState({ status: "", kanal: "", tanggal: "", page: 1 });
  const [detail, setDetail] = useState<number | null>(null);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["notifikasi", "antrian", f],
    queryFn: ({ signal }) => api.list<Pesan>("/notifikasi/antrian", { status: f.status || undefined, kanal: f.kanal || undefined, tanggal: f.tanggal || undefined, page: f.page }, signal),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
  const { data: pesan, isLoading: memuat } = useQuery({
    queryKey: ["notifikasi", "antrian", "detail", detail],
    queryFn: () => api.get<Pesan & { isi: string }>(`/notifikasi/antrian/${detail}`),
    enabled: Boolean(detail),
  });

  const aksi = async (id: number, jenis: "ulang" | "batal") => {
    try {
      await api.post(`/notifikasi/antrian/${id}/${jenis}`);
      toast.success(jenis === "ulang" ? "Dijadwalkan kirim ulang" : "Pesan dibatalkan");
      qc.invalidateQueries({ queryKey: ["notifikasi", "antrian"] });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value, page: 1 })} className="w-40" placeholder="Semua status" options={Object.entries(STATUS).map(([value, v]) => ({ value, label: v.label }))} />
        <Select value={f.kanal} onChange={(e) => setF({ ...f, kanal: e.target.value, page: 1 })} className="w-36" placeholder="Semua kanal" options={[{ value: "WA", label: "WhatsApp" }, { value: "EMAIL", label: "Email" }]} />
        <Input type="date" value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value, page: 1 })} className="w-40" aria-label="Tanggal" />
      </div>
      <DataTable
        rows={data?.data}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={refetch}
        rowKey={(r) => r.id}
        onRowClick={(r) => setDetail(r.id)}
        empty={<EmptyState icon={<Send />} title="Belum ada pesan" />}
        columns={[
          { key: "waktu", header: "Dibuat", cell: (r) => (<div className="text-xs"><p>{tanggalJam(r.created_at)}</p>{r.status === "PENDING" && <p className="text-muted">kirim ≥ {tanggalJam(r.kirim_setelah)}</p>}</div>) },
          { key: "tujuan", header: "Tujuan", cell: (r) => (<div className="flex items-start gap-2"><KanalIcon k={r.kanal} /><div><p className="tabular">{r.tujuan}</p>{r.pasien_nama && <p className="text-xs text-muted">{r.pasien_nama} · RM {r.no_rm}</p>}</div></div>) },
          { key: "tpl", header: "Template", hideOnMobile: true, className: "tabular text-xs", cell: (r) => r.template_kode ?? "-" },
          {
            key: "status",
            header: "Status",
            cell: (r) => (
              <div>
                <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                {r.status_provider && <p className="mt-1 text-[11px] text-muted">WA: {STATUS_PROVIDER[r.status_provider]}</p>}
                {r.percobaan > 0 && r.status !== "TERKIRIM" && <p className="mt-1 text-[11px] text-muted">percobaan {r.percobaan}×</p>}
              </div>
            ),
          },
          { key: "err", header: "Keterangan", hideOnMobile: true, cell: (r) => <span className="line-clamp-1 max-w-xs text-xs text-danger">{r.error}</span> },
          {
            key: "aksi",
            header: "",
            align: "right",
            cell: (r) => (
              <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                {r.status === "GAGAL" && !r.template_kode?.startsWith("OTP_") && r.ref_tipe !== "portal_otp" && <Button variant="ghost" size="icon-sm" aria-label="Kirim ulang" onClick={() => aksi(r.id, "ulang")}><RotateCcw /></Button>}
                {r.status === "PENDING" && <Button variant="danger-ghost" size="icon-sm" aria-label="Batalkan" onClick={() => aksi(r.id, "batal")}><Ban /></Button>}
              </div>
            ),
          },
        ]}
      />
      <Pagination meta={data?.meta} onPageChange={(page) => setF({ ...f, page })} className="border-t border-border" />
      <Modal open={!!detail} onOpenChange={(o) => !o && setDetail(null)} title="Isi pesan" size="md">
        {memuat || !pesan ? <Spinner /> : (
          <div className="space-y-3 text-sm">
            <p className="text-muted">Ke <span className="tabular font-semibold text-fg">{pesan.tujuan}</span> · {STATUS[pesan.status].label}{pesan.terkirim_at ? ` ${tanggalJam(pesan.terkirim_at)}` : ""}</p>
            {pesan.subjek && <p className="font-semibold">{pesan.subjek}</p>}
            <pre className="whitespace-pre-wrap rounded-xl bg-surface-2 p-4 font-sans">{pesan.isi}</pre>
            {pesan.error && <Alert tone="danger">{pesan.error}</Alert>}
          </div>
        )}
      </Modal>
    </Card>
  );
}

// -----------------------------------------------------------------------------
function UjiTab() {
  const [f, setF] = useState({ kanal: "WA" as "WA" | "EMAIL", tujuan: "", subjek: "Pesan uji SIMRS", isi: "Ini pesan uji dari SIMRS. Abaikan pesan ini." });
  const [loading, setLoading] = useState(false);
  const [hasil, setHasil] = useState<{ ok: boolean; pesan: string; durasi_ms: number } | null>(null);

  const kirim = async () => {
    setLoading(true);
    setHasil(null);
    try {
      setHasil(await api.post("/notifikasi/uji", f));
    } catch (e) {
      toastGagal(e);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card className="max-w-2xl">
      <CardHeader title="Kirim pesan uji" description="Memastikan gateway WhatsApp / SMTP sudah benar. Pesan langsung dikirim tanpa antrean." />
      <FormGrid>
        <Field label="Kanal">
          <Select value={f.kanal} onChange={(e) => setF({ ...f, kanal: e.target.value as "WA" | "EMAIL" })} options={[{ value: "WA", label: "WhatsApp" }, { value: "EMAIL", label: "Email" }]} />
        </Field>
        <Field label={f.kanal === "WA" ? "Nomor WhatsApp" : "Alamat email"} required>
          <Input value={f.tujuan} onChange={(e) => setF({ ...f, tujuan: e.target.value })} inputMode={f.kanal === "WA" ? "tel" : "email"} placeholder={f.kanal === "WA" ? "08xxxxxxxxxx" : "nama@domain.id"} maxLength={150} />
        </Field>
        {f.kanal === "EMAIL" && (
          <Field label="Subjek" className="sm:col-span-2">
            <Input value={f.subjek} onChange={(e) => setF({ ...f, subjek: e.target.value })} maxLength={150} />
          </Field>
        )}
        <Field label="Isi" className="sm:col-span-2">
          <Textarea value={f.isi} onChange={(e) => setF({ ...f, isi: e.target.value })} maxLength={1000} rows={4} />
        </Field>
      </FormGrid>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button icon={<Send />} loading={loading} disabled={f.tujuan.length < 5} onClick={kirim}>Kirim Uji</Button>
        {hasil && <Alert tone={hasil.ok ? "success" : "danger"} className="flex-1">{hasil.pesan} <span className="text-xs opacity-70">({hasil.durasi_ms} ms)</span></Alert>}
      </div>
    </Card>
  );
}

// -----------------------------------------------------------------------------
// [N2-24] Kebijakan notifikasi proaktif
type Kebijakan = { kunci: string; label: string; nilai: boolean | number | string; bawaan: boolean | number | string };

function KebijakanTab() {
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["notifikasi", "kebijakan"], queryFn: () => api.get<Kebijakan[]>("/notifikasi/kebijakan") });
  const [nilai, setNilai] = useState<Record<string, boolean | number | string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  if (isLoading) return <Spinner />;
  if (error || !data) return <Alert tone="danger">{errorMessage(error)}</Alert>;
  const v = (k: Kebijakan) => (k.kunci in nilai ? nilai[k.kunci] : k.nilai);
  const simpan = async () => {
    setSaving(true);
    setErrors({});
    try {
      await api.put("/notifikasi/kebijakan", nilai);
      toast.success("Kebijakan disimpan");
      setNilai({});
      qc.invalidateQueries({ queryKey: ["notifikasi", "kebijakan"] });
      refetch();
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card className="max-w-3xl">
      <CardHeader title="Notifikasi proaktif ke pasien" description="Giliran antrean, obat siap diambil, survei setelah kunjungan, pengingat obat. Hanya dikirim ke pasien yang menyetujui notifikasi & tidak berhenti berlangganan." />
      <div className="space-y-4">
        {data.map((k) =>
          typeof k.bawaan === "boolean" ? (
            <Switch key={k.kunci} checked={Boolean(v(k))} onChange={(x) => setNilai({ ...nilai, [k.kunci]: x })} label={k.label} />
          ) : (
            <Field key={k.kunci} label={k.label} error={errors[k.kunci]}>
              <Input
                type={typeof k.bawaan === "number" ? "number" : k.kunci.startsWith("jam_") ? "time" : "text"}
                value={String(v(k) ?? "")}
                onChange={(e) => setNilai({ ...nilai, [k.kunci]: typeof k.bawaan === "number" ? (e.target.value === "" ? "" : Number(e.target.value)) : e.target.value })}
                placeholder={k.kunci === "url_publik" ? "https://simrs.rs-anda.id" : undefined}
              />
            </Field>
          ),
        )}
      </div>
      <Alert tone="info" className="mt-4">Tautan survei memakai URL publik SIMRS — survei otomatis tidak dikirim bila URL publik kosong. Di luar jendela layanan 24 jam, WhatsApp Cloud API hanya mengirim template HSM yang dipetakan di tab Template.</Alert>
      <div className="mt-5 flex justify-end">
        <Button icon={<Save />} loading={saving} disabled={!Object.keys(nilai).length} onClick={simpan}>Simpan</Button>
      </div>
    </Card>
  );
}

// -----------------------------------------------------------------------------
// Opt-out (STOP) — penerima yang berhenti berlangganan
type Optout = { id: number; kanal: "WA" | "EMAIL"; tujuan: string; sumber: "WA_STOP" | "PETUGAS" | "PORTAL"; alasan: string | null; created_at: string; oleh: string | null };
const SUMBER_OPTOUT: Record<Optout["sumber"], string> = { WA_STOP: "Balasan STOP via WhatsApp", PETUGAS: "Dicatat petugas", PORTAL: "Portal pasien" };

function OptoutTab() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [q, setQ] = useState("");
  const [f, setF] = useState({ kanal: "WA" as "WA" | "EMAIL", tujuan: "", alasan: "" });
  const [saving, setSaving] = useState(false);
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["notifikasi", "optout", q], queryFn: () => api.get<Optout[]>("/notifikasi/optout", { q: q || undefined }) });
  const tambah = async () => {
    setSaving(true);
    try {
      await api.post("/notifikasi/optout", { ...f, alasan: f.alasan || null });
      toast.success("Opt-out dicatat — pesan tertunda ke tujuan ini dibatalkan");
      setF({ ...f, tujuan: "", alasan: "" });
      qc.invalidateQueries({ queryKey: ["notifikasi", "optout"] });
    } catch (e) {
      toastGagal(e);
    } finally {
      setSaving(false);
    }
  };
  const hapus = async (o: Optout) => {
    if (!(await confirm({ title: `Hapus opt-out ${o.tujuan}?`, description: "Lakukan hanya atas permintaan penerima untuk berlangganan kembali.", tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await api.delete(`/notifikasi/optout/${o.id}`);
      toast.success("Opt-out dihapus");
      qc.invalidateQueries({ queryKey: ["notifikasi", "optout"] });
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Catat permintaan berhenti" description="Pasien yang meminta berhenti menerima pesan (lisan/tertulis). Balasan STOP di WhatsApp tercatat otomatis." />
        <FormGrid cols={3}>
          <Field label="Kanal"><Select value={f.kanal} onChange={(e) => setF({ ...f, kanal: e.target.value as "WA" | "EMAIL" })} options={[{ value: "WA", label: "WhatsApp" }, { value: "EMAIL", label: "Email" }]} /></Field>
          <Field label={f.kanal === "WA" ? "Nomor WhatsApp" : "Email"} required><Input value={f.tujuan} onChange={(e) => setF({ ...f, tujuan: e.target.value })} maxLength={150} /></Field>
          <Field label="Alasan"><Input value={f.alasan} onChange={(e) => setF({ ...f, alasan: e.target.value })} maxLength={255} /></Field>
        </FormGrid>
        <div className="mt-4 flex justify-end"><Button icon={<Ban />} loading={saving} disabled={f.tujuan.trim().length < 5} onClick={tambah}>Catat opt-out</Button></div>
      </Card>
      <Card padded={false}>
        <div className="border-b border-border p-4"><Input className="max-w-sm" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari nomor / email lengkap" /></div>
        <DataTable
          rows={data}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          rowKey={(r) => r.id}
          empty={<EmptyState title="Belum ada opt-out" />}
          columns={[
            { key: "tujuan", header: "Tujuan", cell: (r) => (<div className="flex items-center gap-2"><KanalIcon k={r.kanal} /><span className="tabular">{r.tujuan}</span></div>) },
            { key: "sumber", header: "Sumber", cell: (r) => SUMBER_OPTOUT[r.sumber] },
            { key: "alasan", header: "Alasan", hideOnMobile: true, cell: (r) => r.alasan ?? "-" },
            { key: "waktu", header: "Sejak", cell: (r) => (<div className="text-xs">{tanggalJam(r.created_at)}{r.oleh ? <p className="text-muted">{r.oleh}</p> : null}</div>) },
            { key: "aksi", header: "", align: "right", cell: (r) => <Button variant="danger-ghost" size="icon-sm" aria-label="Hapus opt-out" onClick={() => hapus(r)}><Trash2 /></Button> },
          ]}
        />
      </Card>
    </div>
  );
}
