"use client";

/**
 * KASUS KLL & KECELAKAAN KERJA (N2-03, N2-04) — data kejadian, laporan polisi & GL Jasa Raharja,
 * kecelakaan kerja (BPJS Ketenagakerjaan PLKK / Taspen / Asabri: perusahaan, KPJ/NIP/NRP, laporan
 * tahap I, surat jaminan), tenggat klaim (bawaan 12 bulan) + pengingat; tab plafon bawaan
 * multi-penjamin (mis. Jasa Raharja KLL Rp20 jt).
 * Kasus dipakai pada urutan multi-penjamin kunjungan (Ubah Penjamin → Multi-penjamin).
 */
import { useState } from "react";
import { toast } from "sonner";
import { AlarmClock, FileSpreadsheet, Paperclip, Pencil, Plus, Save, Siren, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalSingkat, toInputDate } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { UangInput } from "@/components/ui/standar-input";
import { Modal } from "@/components/ui/modal";
import { Tabs } from "@/components/ui/tabs";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { LampiranPanel } from "@/components/media/lampiran-panel";
import {
  JENIS_KASUS, PROGRAM_KK, STATUS_KASUS, usePenjaminanMutation, useKasusList, useKasusRingkasan, usePlafonCob,
  type JenisKasus, type Kasus, type PlafonCob, type StatusKasus,
} from "./penjaminan-api";

function Tenggat({ r }: { r: Kasus }) {
  if (!r.tenggat_klaim) return <span className="text-subtle">-</span>;
  const jalan = r.status === "AKTIF" || r.status === "KLAIM_DIAJUKAN";
  return (
    <div>
      <p className="text-xs">{tanggalSingkat(r.tenggat_klaim)}</p>
      {jalan && r.sisa_hari != null && (r.sisa_hari < 0 ? <Badge tone="danger">Lewat {Math.abs(r.sisa_hari)} hari</Badge> : <Badge tone={r.sisa_hari <= 30 ? "warning" : "neutral"}>{r.sisa_hari} hari lagi</Badge>)}
    </div>
  );
}

export function KasusPage() {
  const { can } = useAuth();
  const [s, set] = useUrlState({ tab: "kasus", q: "", jenis: "", status: "", jatuh_tempo: "", page: "1" });
  const params = { q: s.q || undefined, jenis: s.jenis || undefined, status: s.status || undefined, jatuh_tempo: s.jatuh_tempo || undefined, page: Number(s.page) };
  const { data, isLoading, error, refetch } = useKasusList(params);
  const ring = useKasusRingkasan();
  const [form, setForm] = useState<{ open: boolean; kasus: Kasus | null }>({ open: false, kasus: null });
  const [lampiran, setLampiran] = useState<Kasus | null>(null);
  const [mengekspor, setMengekspor] = useState(false);
  const kelola = can("penjaminan.kelola");

  const ekspor = async () => {
    setMengekspor(true);
    try {
      const rows: Kasus[] = [];
      for (let page = 1; page <= 50; page++) {
        const r = await api.list<Kasus>("/kontrak/penjaminan/kasus", { ...params, page, limit: 100 });
        rows.push(...r.data);
        if (page >= (r.meta?.totalPages ?? 1)) break;
      }
      await exportExcel({
        filename: `kasus-kecelakaan-${toInputDate()}`,
        sheets: [{
          name: "Kasus",
          title: "Daftar Kasus KLL & Kecelakaan Kerja",
          columns: [
            { header: "No. kasus", key: "no_kasus" },
            { header: "Jenis", key: "jenis_label" },
            { header: "No. RM", key: "no_rm" },
            { header: "Pasien", key: "pasien_nama", width: 26 },
            { header: "Tgl kejadian", key: "tanggal_kejadian", format: "date" },
            { header: "No. LP", key: "no_lp" },
            { header: "No. GL JR", key: "no_gl_jr" },
            { header: "Program KK", key: "program_label" },
            { header: "Perusahaan", key: "nama_perusahaan", width: 24 },
            { header: "KPJ/NIP/NRP", key: "no_kepesertaan" },
            { header: "Laporan tahap I", key: "no_laporan_tahap1" },
            { header: "Surat jaminan", key: "no_surat_jaminan" },
            { header: "Tenggat klaim", key: "tenggat_klaim", format: "date" },
            { header: "Status", key: "status_label" },
          ],
          rows: rows.map((r) => ({ ...r, jenis_label: JENIS_KASUS[r.jenis], program_label: r.program_kk ? PROGRAM_KK[r.program_kk] : "", status_label: STATUS_KASUS[r.status].label })),
        }],
      });
    } catch (e) {
      toastGagal(e);
    } finally {
      setMengekspor(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Kasus KLL & Kecelakaan Kerja"
        description="Data kejadian, laporan polisi & GL Jasa Raharja, kecelakaan kerja (BPJS Ketenagakerjaan / Taspen / Asabri), tenggat klaim & pengingat."
        actions={
          s.tab === "kasus" && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" icon={<FileSpreadsheet />} loading={mengekspor} onClick={ekspor}>Export Excel</Button>
              {kelola && <Button icon={<Plus />} onClick={() => setForm({ open: true, kasus: null })}>Kasus baru</Button>}
            </div>
          )
        }
      />
      <Tabs value={s.tab} onValueChange={(tab) => set({ tab })} items={[{ value: "kasus", label: "Kasus" }, { value: "plafon", label: "Plafon bawaan multi-penjamin" }]} className="mb-4" />
      {s.tab === "kasus" ? (
        <>
          <div className="mb-6 grid gap-4 sm:grid-cols-3">
            <StatCard label="Kasus berjalan" value={ring.data?.berjalan ?? "-"} icon={<Siren />} />
            <StatCard label="Tenggat klaim ≤ 30 hari" value={ring.data?.tenggat_30_hari ?? "-"} icon={<AlarmClock />} tone="warning" />
            <StatCard label="Lewat tenggat" value={ring.data?.lewat_tenggat ?? "-"} tone="danger" />
          </div>
          <Card padded={false}>
            <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
              <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="Cari no. kasus, RM, nama, LP, KPJ, perusahaan" />
              <Select value={s.jenis} onChange={(e) => set({ jenis: e.target.value, page: "1" })} className="w-56" placeholder="Semua jenis" options={Object.entries(JENIS_KASUS).map(([value, label]) => ({ value, label }))} />
              <Select value={s.status} onChange={(e) => set({ status: e.target.value, page: "1" })} className="w-44" placeholder="Semua status" options={Object.entries(STATUS_KASUS).map(([value, v]) => ({ value, label: v.label }))} />
              <Select value={s.jatuh_tempo} onChange={(e) => set({ jatuh_tempo: e.target.value, page: "1" })} className="w-48" placeholder="Semua tenggat" options={[{ value: "30", label: "Tenggat ≤ 30 hari / lewat" }, { value: "0", label: "Sudah lewat tenggat" }]} />
            </div>
            <DataTable
              rows={data?.data}
              loading={isLoading}
              error={error ? errorMessage(error) : null}
              onRetry={refetch}
              rowKey={(r) => r.id}
              empty={<EmptyState icon={<Siren />} title="Belum ada kasus" description="Catat kasus kecelakaan lalu lintas / kecelakaan kerja untuk dipakai pada multi-penjamin kunjungan." />}
              columns={[
                { key: "no", header: "Kasus", cell: (r) => (<div><p className="font-semibold">{r.no_kasus}</p><p className="text-xs text-muted">{JENIS_KASUS[r.jenis]} · {tanggalSingkat(r.tanggal_kejadian)}</p></div>) },
                { key: "pasien", header: "Pasien", cell: (r) => (<div><p>{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm} · {r.jumlah_kunjungan} kunjungan</p></div>) },
                {
                  key: "jaminan",
                  header: "Jaminan",
                  hideOnMobile: true,
                  cell: (r) => (
                    <div className="text-xs">
                      {r.no_lp && <p>LP {r.no_lp}</p>}
                      {r.no_gl_jr && <p>GL JR {r.no_gl_jr}</p>}
                      {r.program_kk && <p>{PROGRAM_KK[r.program_kk]} · {r.nama_perusahaan}</p>}
                      {r.no_surat_jaminan && <p>Surat jaminan {r.no_surat_jaminan}</p>}
                    </div>
                  ),
                },
                { key: "tenggat", header: "Tenggat klaim", cell: (r) => <Tenggat r={r} /> },
                { key: "status", header: "Status", cell: (r) => <Badge tone={STATUS_KASUS[r.status].tone}>{STATUS_KASUS[r.status].label}</Badge> },
                {
                  key: "aksi",
                  header: "",
                  align: "right",
                  cell: (r) => (
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="icon-sm" aria-label="Lampiran" onClick={() => setLampiran(r)}><Paperclip /></Button>
                      {kelola && <Button variant="ghost" size="icon-sm" aria-label="Ubah" onClick={() => setForm({ open: true, kasus: r })}><Pencil /></Button>}
                    </div>
                  ),
                },
              ]}
            />
            <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
          </Card>
        </>
      ) : (
        <PlafonCobEditor />
      )}
      {form.open && <KasusForm kasus={form.kasus} onClose={() => setForm({ open: false, kasus: null })} />}
      {lampiran && (
        <Modal open onOpenChange={(o) => !o && setLampiran(null)} size="lg" title={`Lampiran ${lampiran.no_kasus}`} description="Laporan polisi, GL Jasa Raharja, laporan kecelakaan kerja tahap I, surat jaminan.">
          <LampiranPanel entitas="penjaminan_kasus" entitasId={lampiran.id} canUpload={kelola} />
        </Modal>
      )}
    </>
  );
}

// -----------------------------------------------------------------------------
// Form kasus
// -----------------------------------------------------------------------------
type FormKasus = {
  pasien_id: number | null;
  jenis: JenisKasus;
  tanggal_kejadian: string;
  lokasi: string;
  kronologi: string;
  no_lp: string;
  tanggal_lp: string;
  instansi_polisi: string;
  no_gl_jr: string;
  tanggal_gl_jr: string;
  program_kk: string;
  nama_perusahaan: string;
  alamat_perusahaan: string;
  no_kepesertaan: string;
  no_laporan_tahap1: string;
  tanggal_laporan_tahap1: string;
  no_surat_jaminan: string;
  tanggal_surat_jaminan: string;
  tenggat_klaim: string;
  status: StatusKasus;
  catatan: string;
};
const TEKS = ["lokasi", "kronologi", "no_lp", "tanggal_lp", "instansi_polisi", "no_gl_jr", "tanggal_gl_jr", "program_kk", "nama_perusahaan", "alamat_perusahaan", "no_kepesertaan", "no_laporan_tahap1", "tanggal_laporan_tahap1", "no_surat_jaminan", "tanggal_surat_jaminan", "catatan"] as const;

function KasusForm({ kasus, onClose }: { kasus: Kasus | null; onClose: () => void }) {
  const mut = usePenjaminanMutation();
  const [f, setF] = useState<FormKasus>(() => {
    const teks = Object.fromEntries(
      TEKS.map((k) => {
        const v = kasus ? (kasus[k as keyof Kasus] as string | null) : null;
        return [k, v == null ? "" : k.startsWith("tanggal") ? String(v).slice(0, 10) : String(v)];
      }),
    ) as Pick<FormKasus, (typeof TEKS)[number]>;
    return {
      ...teks,
      pasien_id: kasus?.pasien_id ?? null,
      jenis: kasus?.jenis ?? "KLL",
      tanggal_kejadian: kasus?.tanggal_kejadian?.slice(0, 10) ?? toInputDate(),
      tenggat_klaim: kasus?.tenggat_klaim?.slice(0, 10) ?? "",
      status: kasus?.status ?? "AKTIF",
    };
  });
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (p: Partial<FormKasus>) => setF((x) => ({ ...x, ...p }));
  const kll = f.jenis === "KLL" || f.jenis === "KLL_KK";
  const kk = f.jenis === "KK" || f.jenis === "KLL_KK";
  const hariIni = toInputDate();

  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!f.pasien_id) e.pasien_id = "Pasien wajib dipilih";
    if (!f.tanggal_kejadian) e.tanggal_kejadian = "Tanggal kejadian wajib diisi";
    else if (f.tanggal_kejadian > hariIni) e.tanggal_kejadian = "Tidak boleh melebihi hari ini";
    if (kk && !f.program_kk) e.program_kk = "Program wajib dipilih";
    if (kk && !f.nama_perusahaan.trim()) e.nama_perusahaan = "Perusahaan / instansi wajib diisi";
    if (f.tenggat_klaim && f.tenggat_klaim < f.tanggal_kejadian) e.tenggat_klaim = "Tidak boleh sebelum kejadian";
    setErr(e);
    if (Object.keys(e).length) return;
    const body: Record<string, unknown> = { pasien_id: f.pasien_id, jenis: f.jenis, tanggal_kejadian: f.tanggal_kejadian, status: f.status };
    for (const k of TEKS) body[k] = String(f[k] ?? "").trim() || null;
    // Tenggat kosong saat membuat = bawaan server (KK: kejadian + 12 bulan).
    if (f.tenggat_klaim) body.tenggat_klaim = f.tenggat_klaim;
    else if (kasus) body.tenggat_klaim = null;
    try {
      await mut.mutateAsync(kasus ? { method: "patch", path: `/kontrak/penjaminan/kasus/${kasus.id}`, body } : { method: "post", path: "/kontrak/penjaminan/kasus", body });
      toast.success(kasus ? "Kasus diperbarui" : "Kasus dicatat");
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="xl"
      title={kasus ? `Ubah kasus ${kasus.no_kasus}` : "Kasus kecelakaan baru"}
      onSubmit={simpan}
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={mut.isPending}>Simpan</Button>
        </div>
      }
    >
      <div className="space-y-5">
        <FormGrid cols={2}>
          <Field label="Pasien" required error={err.pasien_id}>
            <Combobox<number> endpoint="/pasien/options" value={f.pasien_id} onChange={(v) => set({ pasien_id: v })} initialLabel={kasus ? `${kasus.no_rm} — ${kasus.pasien_nama}` : undefined} placeholder="Cari pasien" disabled={Boolean(kasus && kasus.jumlah_kunjungan > 0)} invalid={!!err.pasien_id} />
          </Field>
          <Field label="Jenis kasus" required>
            <Select value={f.jenis} onChange={(e) => set({ jenis: e.target.value as JenisKasus })} options={Object.entries(JENIS_KASUS).map(([value, label]) => ({ value, label }))} />
          </Field>
          <Field label="Tanggal kejadian" required error={err.tanggal_kejadian}>
            <Input type="date" value={f.tanggal_kejadian} max={hariIni} onChange={(e) => set({ tanggal_kejadian: e.target.value })} />
          </Field>
          <Field label="Lokasi kejadian" error={err.lokasi}>
            <Input value={f.lokasi} maxLength={255} onChange={(e) => set({ lokasi: e.target.value })} />
          </Field>
          <Field label="Kronologi singkat" className="sm:col-span-2" error={err.kronologi}>
            <Textarea rows={2} maxLength={1000} value={f.kronologi} onChange={(e) => set({ kronologi: e.target.value })} />
          </Field>
        </FormGrid>
        {kll && (
          <FormSection title="Kecelakaan lalu lintas — Jasa Raharja">
            <FormGrid cols={2}>
              <Field label="No. laporan polisi (LP)" error={err.no_lp}><Input value={f.no_lp} maxLength={60} onChange={(e) => set({ no_lp: e.target.value })} /></Field>
              <Field label="Tanggal LP" error={err.tanggal_lp}><Input type="date" value={f.tanggal_lp} max={hariIni} onChange={(e) => set({ tanggal_lp: e.target.value })} /></Field>
              <Field label="Instansi kepolisian" error={err.instansi_polisi}><Input value={f.instansi_polisi} maxLength={150} onChange={(e) => set({ instansi_polisi: e.target.value })} placeholder="mis. Satlantas Polres …" /></Field>
              <div />
              <Field label="No. GL Jasa Raharja (JR Care)" error={err.no_gl_jr}><Input value={f.no_gl_jr} maxLength={60} onChange={(e) => set({ no_gl_jr: e.target.value })} /></Field>
              <Field label="Tanggal GL" error={err.tanggal_gl_jr}><Input type="date" value={f.tanggal_gl_jr} max={hariIni} onChange={(e) => set({ tanggal_gl_jr: e.target.value })} /></Field>
            </FormGrid>
          </FormSection>
        )}
        {kk && (
          <FormSection title="Kecelakaan kerja">
            <FormGrid cols={2}>
              <Field label="Program jaminan" required error={err.program_kk}>
                <Select value={f.program_kk} onChange={(e) => set({ program_kk: e.target.value })} placeholder="— Pilih —" options={Object.entries(PROGRAM_KK).map(([value, label]) => ({ value, label }))} invalid={!!err.program_kk} />
              </Field>
              <Field label="KPJ / NIP / NRP" error={err.no_kepesertaan}><Input value={f.no_kepesertaan} maxLength={40} onChange={(e) => set({ no_kepesertaan: e.target.value })} /></Field>
              <Field label="Perusahaan / instansi" required error={err.nama_perusahaan}><Input value={f.nama_perusahaan} maxLength={150} onChange={(e) => set({ nama_perusahaan: e.target.value })} invalid={!!err.nama_perusahaan} /></Field>
              <Field label="Alamat perusahaan" error={err.alamat_perusahaan}><Input value={f.alamat_perusahaan} maxLength={255} onChange={(e) => set({ alamat_perusahaan: e.target.value })} /></Field>
              <Field label="No. laporan tahap I" error={err.no_laporan_tahap1} hint="Laporan pemberi kerja ≤ 2×24 jam sejak kejadian"><Input value={f.no_laporan_tahap1} maxLength={60} onChange={(e) => set({ no_laporan_tahap1: e.target.value })} /></Field>
              <Field label="Tanggal laporan tahap I" error={err.tanggal_laporan_tahap1}><Input type="date" value={f.tanggal_laporan_tahap1} max={hariIni} onChange={(e) => set({ tanggal_laporan_tahap1: e.target.value })} /></Field>
              <Field label="No. surat jaminan" error={err.no_surat_jaminan}><Input value={f.no_surat_jaminan} maxLength={60} onChange={(e) => set({ no_surat_jaminan: e.target.value })} /></Field>
              <Field label="Tanggal surat jaminan" error={err.tanggal_surat_jaminan}><Input type="date" value={f.tanggal_surat_jaminan} max={hariIni} onChange={(e) => set({ tanggal_surat_jaminan: e.target.value })} /></Field>
            </FormGrid>
          </FormSection>
        )}
        <FormGrid cols={2}>
          <Field label="Tenggat klaim" error={err.tenggat_klaim} hint={kk ? "Kosong = bawaan 12 bulan sejak kejadian" : "Opsional"}>
            <Input type="date" value={f.tenggat_klaim} min={f.tanggal_kejadian} onChange={(e) => set({ tenggat_klaim: e.target.value })} />
          </Field>
          <Field label="Status">
            <Select value={f.status} onChange={(e) => set({ status: e.target.value as StatusKasus })} options={Object.entries(STATUS_KASUS).map(([value, v]) => ({ value, label: v.label }))} />
          </Field>
          <Field label="Catatan" className="sm:col-span-2" error={err.catatan}>
            <Textarea rows={2} maxLength={500} value={f.catatan} onChange={(e) => set({ catatan: e.target.value })} />
          </Field>
        </FormGrid>
      </div>
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// Plafon bawaan multi-penjamin
// -----------------------------------------------------------------------------
type BarisPlafon = Omit<PlafonCob, "plafon"> & { plafon: number | ""; _label?: string };

function PlafonCobEditor() {
  const { can } = useAuth();
  const boleh = can("penjamin.kontrak", "penjaminan.kelola");
  const { data, isLoading, error, refetch } = usePlafonCob();
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  return <PlafonCobForm key={data.map((d) => d.id).join(".")} awal={data} boleh={boleh} />;
}

function PlafonCobForm({ awal, boleh }: { awal: PlafonCob[]; boleh: boolean }) {
  const mut = usePenjaminanMutation();
  const [rows, setRows] = useState<BarisPlafon[]>(awal.map((r) => ({ ...r, _label: r.penjamin_nama })));
  const upd = (i: number, p: Partial<BarisPlafon>) => setRows((a) => a.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const simpan = async () => {
    if (rows.some((r) => !r.penjamin_id || r.plafon === "")) return toast.error("Lengkapi penjamin & plafon setiap baris");
    try {
      await mut.mutateAsync({ method: "put", path: "/kontrak/penjaminan/plafon-cob", body: { items: rows.map((r) => ({ penjamin_id: r.penjamin_id, jenis_kasus: r.jenis_kasus, plafon: r.plafon, keterangan: r.keterangan || null })) } });
      toast.success("Plafon bawaan disimpan");
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Card>
      <CardHeader
        title="Plafon bawaan multi-penjamin"
        description="Mengisi otomatis plafon penjamin pada urutan multi-penjamin kunjungan sesuai jenis kasus (mis. Jasa Raharja KLL Rp20.000.000 — PMK 16/2017). Tetap dapat diubah per kunjungan."
        actions={boleh && <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setRows((a) => [...a, { penjamin_id: 0, jenis_kasus: "KLL", plafon: "", keterangan: null }])}>Tambah</Button>}
      />
      {rows.length === 0 ? (
        <p className="py-4 text-sm text-subtle">Belum ada plafon bawaan.</p>
      ) : (
        <div className="space-y-3">
          {rows.map((r, i) => (
            <div key={i} className="grid gap-3 rounded-xl border border-border p-3 sm:grid-cols-[1fr_10rem_11rem_1fr_auto]">
              <Combobox<number> endpoint="/master/penjamin/options" params={{ jenis: ["ASURANSI", "PERUSAHAAN", "JAMINAN_LAIN"] }} value={r.penjamin_id || null} onChange={(v, o) => upd(i, { penjamin_id: v ?? 0, _label: o?.label })} initialLabel={r._label} disabled={!boleh} placeholder="Penjamin" />
              <Select value={r.jenis_kasus} disabled={!boleh} onChange={(e) => upd(i, { jenis_kasus: e.target.value as BarisPlafon["jenis_kasus"] })} options={[{ value: "KLL", label: "KLL" }, { value: "KK", label: "Kecelakaan kerja" }, { value: "LAINNYA", label: "Lainnya" }]} aria-label="Jenis kasus" />
              <UangInput value={r.plafon} disabled={!boleh} onChange={(n) => upd(i, { plafon: n })} aria-label="Plafon" />
              <Input value={r.keterangan ?? ""} disabled={!boleh} maxLength={255} onChange={(e) => upd(i, { keterangan: e.target.value })} placeholder="Keterangan / dasar" />
              {boleh && <Button variant="danger-ghost" size="icon" aria-label="Hapus" onClick={() => setRows((a) => a.filter((_, j) => j !== i))}><Trash2 /></Button>}
            </div>
          ))}
        </div>
      )}
      {rows.some((r) => r.plafon !== "" && Number(r.plafon) === 0) && <Alert tone="warning" className="mt-3">Plafon Rp0 berarti penjamin tidak menanggung apa pun.</Alert>}
      {boleh && (
        <div className="mt-4 flex justify-end">
          <Button icon={<Save />} loading={mut.isPending} onClick={simpan}>Simpan</Button>
        </div>
      )}
    </Card>
  );
}
