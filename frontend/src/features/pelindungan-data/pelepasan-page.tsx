"use client";

/**
 * PERMINTAAN DATA & SALINAN RM — worklist Instalasi Rekam Medis untuk hak subjek data (UU 27/2022 Ps. 5–15)
 * dan pelepasan informasi / salinan rekam medis (Permenkes 24/2022 Ps. 26–33; PP 33/2026: ≤ 3×24 jam
 * sejak permintaan diterima & diverifikasi). Tiket dari loket (petugas) maupun portal pasien.
 */
import { useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Clock, FileDown, Inbox, Plus, Trash2 } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggalJam, toInputDateTime } from "@/lib/format";
import type { Option } from "@/lib/types";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/badge";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { TeleponInput } from "@/components/ui/standar-input";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs } from "@/components/ui/tabs";
import {
  LABEL_HUBUNGAN,
  LABEL_JENIS,
  LABEL_SUMBER_PERMINTAAN,
  STATUS_PERMINTAAN,
  usePdpAction,
  usePengaturanPdp,
  usePermintaanList,
  useRingkasanPdp,
  useSekarang,
  type JenisPermintaan,
  type Permintaan,
} from "./api";
import { PermintaanDrawer, SlaBadge } from "./permintaan-drawer";

const opsi = (m: Record<string, string>) => Object.entries(m).map(([value, label]) => ({ value, label }));

// =============================================================================
// Form tiket baru (loket)
// =============================================================================
type Koreksi = { data: string; nilai_lama: string; nilai_baru: string };
type FormBaru = {
  jenis: JenisPermintaan | ""; sumber: string; pasien_id: number | null; pasien_label: string; pemohon_nama: string; pemohon_hubungan: string;
  pemohon_identitas_jenis: string; pemohon_identitas_no: string; pemohon_hp: string; pemohon_email: string; uraian: string; diterima_at: string; koreksi: Koreksi[];
};
const WAJIB_PASIEN: string[] = ["SALINAN_RM", "KOREKSI", "PENGHAPUSAN"];

function PermintaanBaru({ onClose, onCreated }: { onClose: () => void; onCreated: (p: Permintaan) => void }) {
  const act = usePdpAction();
  const { data: cfg } = usePengaturanPdp();
  const [f, setF] = useState<FormBaru>({
    jenis: "", sumber: "LOKET", pasien_id: null, pasien_label: "", pemohon_nama: "", pemohon_hubungan: "DIRI_SENDIRI", pemohon_identitas_jenis: "KTP",
    pemohon_identitas_no: "", pemohon_hp: "", pemohon_email: "", uraian: "", diterima_at: toInputDateTime(), koreksi: [],
  });
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (p: Partial<FormBaru>) => setF((x) => ({ ...x, ...p }));
  const pilihPasien = (id: number | null, o: Option<number> | null) => {
    const nama = typeof o?.nama === "string" ? o.nama : "";
    set({ pasien_id: id, pasien_label: o?.label ?? "", ...(f.pemohon_hubungan === "DIRI_SENDIRI" && nama && !f.pemohon_nama ? { pemohon_nama: nama } : {}) });
  };
  const simpan = async () => {
    setErr({});
    const koreksi = f.koreksi.filter((k) => k.data.trim() || k.nilai_baru.trim());
    const body = {
      jenis: f.jenis || undefined,
      sumber: f.sumber,
      pasien_id: f.pasien_id,
      pemohon_nama: f.pemohon_nama,
      pemohon_hubungan: f.pemohon_hubungan,
      pemohon_identitas_jenis: f.pemohon_identitas_no ? f.pemohon_identitas_jenis : null,
      pemohon_identitas_no: f.pemohon_identitas_no,
      pemohon_hp: f.pemohon_hp,
      pemohon_email: f.pemohon_email,
      uraian: f.uraian,
      diterima_at: f.diterima_at,
      rincian: f.jenis === "KOREKSI" && koreksi.length ? { koreksi } : null,
    };
    try {
      const out = (await act.mutateAsync({ path: "/pelindungan-data/permintaan", body })) as Permintaan;
      toast.success(`Tiket ${out.no_tiket} dibuat — verifikasi identitas pemohon sebelum tenggat`);
      onCreated(out);
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Modal
      open
      onSubmit={simpan}
      onOpenChange={(o) => !o && onClose()}
      size="xl"
      title="Permintaan baru"
      description={cfg ? `Batas verifikasi identitas ${cfg.jam_verifikasi} jam sejak diterima; tenggat layanan dihitung setelah verifikasi.` : undefined}
      footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button type="submit" loading={act.isPending}>Buat tiket</Button></>}
    >
      <div className="space-y-6">
        <FormSection title="Permintaan">
          <FormGrid cols={3}>
            <Field label="Jenis permintaan" required error={err.jenis} className="sm:col-span-2">
              <Select value={f.jenis} placeholder="Pilih…" onChange={(e) => set({ jenis: e.target.value as JenisPermintaan })} options={opsi(LABEL_JENIS)} />
            </Field>
            <Field label="Diterima melalui" error={err.sumber}><Select value={f.sumber} onChange={(e) => set({ sumber: e.target.value })} options={opsi(LABEL_SUMBER_PERMINTAAN).filter((o) => o.value !== "PORTAL")} /></Field>
            <Field label="Pasien (pemilik data)" required={WAJIB_PASIEN.includes(f.jenis)} error={err.pasien_id} className="sm:col-span-2" hint="Cari No. RM, NIK, atau nama">
              <Combobox<number> endpoint="/pelindungan-data/pasien-cari" minChars={2} value={f.pasien_id} initialLabel={f.pasien_label} onChange={pilihPasien} placeholder="Cari pasien…" />
            </Field>
            <Field label="Waktu diterima" error={err.diterima_at}><Input type="datetime-local" value={f.diterima_at} onChange={(e) => set({ diterima_at: e.target.value })} /></Field>
            <Field label="Uraian permintaan" required error={err.uraian} className="sm:col-span-3">
              <Textarea rows={3} maxLength={2000} value={f.uraian} onChange={(e) => set({ uraian: e.target.value })} placeholder="mis. salinan resume medis & hasil lab rawat inap Oktober 2026 untuk klaim asuransi" />
            </Field>
          </FormGrid>
          {f.jenis === "KOREKSI" && (
            <div className="space-y-2">
              <p className="text-sm font-semibold">Data yang diminta dikoreksi</p>
              {f.koreksi.map((k, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
                  <Input aria-label="Data" placeholder="Data (mis. alamat)" value={k.data} onChange={(e) => set({ koreksi: f.koreksi.map((x, j) => (j === i ? { ...x, data: e.target.value } : x)) })} />
                  <Input aria-label="Nilai lama" placeholder="Tertulis saat ini" value={k.nilai_lama} onChange={(e) => set({ koreksi: f.koreksi.map((x, j) => (j === i ? { ...x, nilai_lama: e.target.value } : x)) })} />
                  <Input aria-label="Nilai baru" placeholder="Seharusnya" value={k.nilai_baru} onChange={(e) => set({ koreksi: f.koreksi.map((x, j) => (j === i ? { ...x, nilai_baru: e.target.value } : x)) })} />
                  <Button size="icon" variant="danger-ghost" aria-label="Hapus baris" onClick={() => set({ koreksi: f.koreksi.filter((_, j) => j !== i) })}><Trash2 /></Button>
                </div>
              ))}
              <Button size="sm" variant="outline" icon={<Plus />} onClick={() => set({ koreksi: [...f.koreksi, { data: "", nilai_lama: "", nilai_baru: "" }] })}>Tambah data</Button>
            </div>
          )}
        </FormSection>
        <FormSection title="Pemohon" description="Pemohon selain pasien sendiri wajib menunjukkan dasar otorisasi (surat kuasa, dokumen ahli waris, surat resmi APH/pengadilan) saat verifikasi.">
          <FormGrid cols={3}>
            <Field label="Nama pemohon" required error={err.pemohon_nama}><Input value={f.pemohon_nama} maxLength={150} onChange={(e) => set({ pemohon_nama: e.target.value })} /></Field>
            <Field label="Hubungan dengan pasien" error={err.pemohon_hubungan}><Select value={f.pemohon_hubungan} onChange={(e) => set({ pemohon_hubungan: e.target.value })} options={opsi(LABEL_HUBUNGAN)} /></Field>
            <Field label="Jenis identitas" error={err.pemohon_identitas_jenis}><Select value={f.pemohon_identitas_jenis} onChange={(e) => set({ pemohon_identitas_jenis: e.target.value })} options={["KTP", "PASPOR", "KITAS", "SIM", "LAINNYA"].map((v) => ({ value: v, label: v === "PASPOR" ? "Paspor" : v === "LAINNYA" ? "Lainnya" : v }))} /></Field>
            <Field label="Nomor identitas" error={err.pemohon_identitas_no}><Input value={f.pemohon_identitas_no} maxLength={40} onChange={(e) => set({ pemohon_identitas_no: e.target.value })} /></Field>
            <Field label="No. HP" error={err.pemohon_hp}><TeleponInput value={f.pemohon_hp} onChange={(v) => set({ pemohon_hp: v })} /></Field>
            <Field label="Email" error={err.pemohon_email}><Input type="email" value={f.pemohon_email} onChange={(e) => set({ pemohon_email: e.target.value })} /></Field>
          </FormGrid>
        </FormSection>
      </div>
    </Modal>
  );
}

// =============================================================================
// Halaman
// =============================================================================
export function PelepasanPage() {
  const { can } = useAuth();
  const sekarang = useSekarang();
  const [u, setU] = useUrlState({ tampil: "terbuka", jenis: "", status: "", q: "", tiket: "" });
  const { data: ring } = useRingkasanPdp();
  const { data, isLoading, error, refetch } = usePermintaanList({
    jenis: u.jenis,
    status: u.status,
    q: u.q,
    terbuka: u.tampil === "terbuka" ? "1" : undefined,
    lewat: u.tampil === "lewat" ? "1" : undefined,
  });
  const [baru, setBaru] = useState(false);
  const bukaId = u.tiket ? Number(u.tiket) : null;

  const cols: Column<Permintaan>[] = [
    { key: "tiket", header: "Tiket", cell: (p) => (<div><p className="font-mono text-xs font-semibold">{p.no_tiket}</p><p className="text-xs text-muted">{tanggalJam(p.diterima_at)} · {LABEL_SUMBER_PERMINTAAN[p.sumber] ?? p.sumber}</p></div>) },
    { key: "jenis", header: "Jenis", cell: (p) => <span className="text-sm">{LABEL_JENIS[p.jenis]}</span> },
    {
      key: "pasien",
      header: "Pasien / pemohon",
      cell: (p) => (
        <div className="min-w-0">
          <p className="font-semibold">{p.pasien_nama ?? "-"}{p.no_rm ? <span className="ml-1 font-mono text-xs text-muted">{p.no_rm}</span> : null}</p>
          <p className="text-xs text-muted">{p.pemohon_nama} · {LABEL_HUBUNGAN[p.pemohon_hubungan] ?? p.pemohon_hubungan}</p>
        </div>
      ),
    },
    { key: "status", header: "Status", cell: (p) => <StatusBadge status={p.status} map={STATUS_PERMINTAAN} /> },
    { key: "sla", header: "Tenggat", cell: (p) => <SlaBadge sla={p.sla} sekarang={sekarang} /> },
    { key: "pic", header: "PIC", cell: (p) => <span className="text-xs">{p.pic_nama ?? "-"}</span>, hideOnMobile: true },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Permintaan Data & Salinan RM"
        description="Hak subjek data (akses, salinan, koreksi, penghapusan, keberatan, penarikan persetujuan, pembatasan) dan pelepasan informasi rekam medis — tenggat 3×24 jam sejak diverifikasi."
        actions={can("permintaan_data.kelola") ? <Button icon={<Plus />} onClick={() => setBaru(true)}>Permintaan baru</Button> : undefined}
      />
      {ring && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Tiket terbuka" value={angka(ring.permintaan.terbuka)} icon={<Inbox />} tone="primary" />
          <StatCard label="Lewat tenggat" value={angka(ring.permintaan.lewat)} icon={<AlertTriangle />} tone={ring.permintaan.lewat ? "danger" : "success"} />
          <StatCard label="Mendekati tenggat" value={angka(ring.permintaan.mendekati)} icon={<Clock />} tone={ring.permintaan.mendekati ? "warning" : "info"} />
          <StatCard label="Selesai 30 hari" value={angka(ring.permintaan.selesai_30)} icon={<CheckCircle2 />} tone="success" />
        </div>
      )}
      {ring && ring.permintaan.lewat > 0 && u.tampil !== "lewat" && (
        <Alert tone="danger" title={`${ring.permintaan.lewat} tiket melewati tenggat`}>
          Tenggat layanan hak subjek data adalah 3×24 jam sejak verifikasi (PP 33/2026). <button type="button" className="font-semibold underline" onClick={() => setU({ tampil: "lewat", status: "" })}>Tampilkan tiket lewat tenggat</button>
        </Alert>
      )}
      <Card>
        <div className="space-y-3">
          <Tabs
            variant="pill"
            value={u.tampil}
            onValueChange={(tampil) => setU({ tampil, status: "" })}
            items={[
              { value: "terbuka", label: "Terbuka" },
              { value: "lewat", label: "Lewat tenggat" },
              { value: "semua", label: "Semua" },
            ]}
          />
          <div className="flex flex-wrap items-end gap-3">
            <SearchInput value={u.q} onChange={(q) => setU({ q })} placeholder="No. tiket / No. RM / nama" className="w-full sm:w-72" />
            <Field label="Jenis" className="w-full sm:w-60"><Select value={u.jenis} onChange={(e) => setU({ jenis: e.target.value })} placeholder="Semua jenis" options={opsi(LABEL_JENIS)} /></Field>
            {u.tampil === "semua" && (
              <Field label="Status" className="w-full sm:w-48"><Select value={u.status} onChange={(e) => setU({ status: e.target.value })} placeholder="Semua status" options={Object.entries(STATUS_PERMINTAAN).map(([value, v]) => ({ value, label: v.label }))} /></Field>
            )}
          </div>
        </div>
      </Card>
      <Card padded={false}>
        <DataTable
          columns={cols}
          rows={data}
          rowKey={(p) => p.id}
          loading={isLoading}
          error={error ? String(error) : null}
          onRetry={() => refetch()}
          onRowClick={(p) => setU({ tiket: String(p.id) })}
          rowClassName={(p) => (p.sla?.level === 2 ? "bg-danger-soft/40" : undefined)}
          empty={<EmptyState icon={<FileDown />} title={u.tampil === "terbuka" ? "Tidak ada permintaan terbuka" : "Tidak ada permintaan"} description="Permintaan dari portal pasien muncul otomatis di sini; permintaan loket/surat/email dicatat lewat tombol Permintaan baru." />}
        />
      </Card>
      {baru && <PermintaanBaru onClose={() => setBaru(false)} onCreated={(p) => setU({ tiket: String(p.id) })} />}
      {bukaId && <PermintaanDrawer key={bukaId} id={bukaId} onClose={() => setU({ tiket: "" })} />}
    </div>
  );
}
