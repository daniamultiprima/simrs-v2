"use client";

/**
 * REGISTRASI PENELITIAN & AKSES DATA RM PENELITIAN (N2-23; Permenkes 6/2026 Ps. 33–34).
 * Pengajuan (judul, peneliti, etik, lingkup data & variabel) → izin Direktur → akses dataset TERSAMAR hanya
 * untuk akun peneliti terdaftar selama masa penelitian & persetujuan etik berlaku; setiap akses tercatat.
 */
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Database, Download, FileSearch, Microscope, Plus, ShieldCheck } from "lucide-react";
import { api, errorMessage, type ApiMeta } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { downloadFromApi } from "@/lib/download";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Badge, StatusBadge, type Tone } from "@/components/ui/badge";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Combobox } from "@/components/ui/combobox";
import { useConfirm } from "@/components/ui/confirm";
import { opsiDari, useAksi } from "@/features/mutu-klinis/shared";

const K = "penelitian";
const STATUS: Record<string, { label: string; tone: Tone }> = { DIAJUKAN: { label: "Diajukan", tone: "warning" }, DISETUJUI: { label: "Disetujui", tone: "success" }, DITOLAK: { label: "Ditolak", tone: "danger" }, SELESAI: { label: "Selesai", tone: "info" }, DIHENTIKAN: { label: "Dihentikan", tone: "neutral" } };
const JENIS: Record<string, string> = { OBSERVASIONAL: "Observasional", RETROSPEKTIF_RM: "Retrospektif rekam medis", UJI_KLINIS: "Uji klinis", INTERVENSI: "Intervensi", KUALITATIF: "Kualitatif", LAINNYA: "Lainnya" };
const KATEGORI: Record<string, string> = { STAF_RS: "Staf RS", PENDIDIK: "Pendidik", PESERTA_DIDIK: "Peserta didik", EKSTERNAL: "Peneliti luar RS" };
type Lingkup = { periode_dari: string; periode_sampai: string; jenis_kunjungan: string[]; icd10_awalan: string[]; unit_ids: number[] };
type Pnl = {
  id: number; no_registrasi: string; judul: string; jenis: string; ringkasan: string; peneliti_utama: string; institusi: string; kategori_peneliti: string; anggota: string | null; sponsor: string | null;
  pengguna_akses: number[]; pengguna_akses_detail?: { id: number; nama: string; username: string }[]; izin_direktur_no: string | null; izin_direktur_tanggal: string | null;
  etik_komisi: string | null; etik_no: string | null; etik_tanggal: string | null; etik_berlaku_sampai: string | null; registrasi_eksternal: string | null; tanggal_mulai: string; tanggal_selesai: string;
  lingkup_data: Lingkup; variabel: string[]; status: string; diputuskan_nama: string | null; diputuskan_at: string | null; catatan_keputusan: string | null; diajukan_oleh: number; diajukan_nama: string | null;
  jumlah_akses: number; akses_terakhir: string | null; etik_wajib: boolean; etik_kedaluwarsa: boolean; boleh_akses_data: boolean; alasan_tidak_bisa_akses: string | null; populasi?: number;
};
type Form = Omit<Pnl, "id" | "no_registrasi" | "status" | "diputuskan_nama" | "diputuskan_at" | "catatan_keputusan" | "diajukan_oleh" | "diajukan_nama" | "jumlah_akses" | "akses_terakhir" | "etik_wajib" | "etik_kedaluwarsa" | "boleh_akses_data" | "alasan_tidak_bisa_akses" | "izin_direktur_no" | "izin_direktur_tanggal" | "lingkup_data"> & { id: number | null; akses_label: Record<number, string>; lingkup: Lingkup & { icd: string; unit: string } };

type Dataset = { columns: { key: string; label: string }[]; rows: Record<string, unknown>[] };

const kosong = (): Form => ({
  id: null, judul: "", jenis: "RETROSPEKTIF_RM", ringkasan: "", peneliti_utama: "", institusi: "", kategori_peneliti: "STAF_RS", anggota: "", sponsor: "", pengguna_akses: [], akses_label: {},
  etik_komisi: "", etik_no: "", etik_tanggal: "", etik_berlaku_sampai: "", registrasi_eksternal: "", tanggal_mulai: toInputDate(), tanggal_selesai: toInputDate(new Date(Date.now() + 180 * 86_400_000)),
  lingkup: { periode_dari: toInputDate(new Date(Date.now() - 365 * 86_400_000)), periode_sampai: toInputDate(), jenis_kunjungan: ["RI"], icd10_awalan: [], unit_ids: [], icd: "", unit: "" }, variabel: [],
});

function DatasetPanel({ p }: { p: Pnl }) {
  const [page, setPage] = useState(1);
  const [buka, setBuka] = useState(false);
  // Respons: { data: { columns, rows }, meta } — bentuk khusus (bukan array), jadi diketik manual.
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: [K, "data", p.id, page],
    queryFn: () => api.list<unknown>(`/penelitian/${p.id}/data`, { page }) as unknown as Promise<{ data: Dataset; meta: ApiMeta }>,
    enabled: buka,
    placeholderData: keepPreviousData,
  });
  const cols = data?.data;
  const unduh = async () => {
    try {
      await downloadFromApi(`/penelitian/${p.id}/data/ekspor`, {}, `${p.no_registrasi}.csv`);
      toast.success("Dataset diunduh — akses tercatat");
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Card padded={false}>
      <CardHeader className="p-4 pb-0" title="Dataset tersamar" description="Hanya variabel yang disetujui; kode subjek pseudonim khusus penelitian ini; tanggal disamarkan per bulan. Setiap pratinjau/unduhan tercatat." actions={<div className="flex gap-2">{!buka && <Button variant="outline" icon={<FileSearch />} onClick={() => setBuka(true)}>Pratinjau</Button>}<Button icon={<Download />} onClick={unduh}>Unduh CSV</Button></div>} />
      {buka && (isLoading ? <Skeleton className="m-4 h-32" /> : error || !cols ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : (
        <>
          <div className="overflow-x-auto">
            <DataTable columns={cols.columns.map((c) => ({ key: c.key, header: c.label, cell: (r: Record<string, unknown>) => String(r[c.key] ?? "") }))} rows={cols.rows} rowKey={(r) => String(r.kode_kunjungan)} empty={<EmptyState title="Populasi kosong" />} />
          </div>
          <Pagination meta={data?.meta} onPageChange={setPage} className="p-4" />
        </>
      ))}
    </Card>
  );
}

function DetailDrawer({ id, onClose, onUbah }: { id: number | null; onClose: () => void; onUbah: (p: Pnl) => void }) {
  const { can, user } = useAuth();
  const { data: p, isLoading, error, refetch } = useQuery({ queryKey: [K, "detail", id], queryFn: () => api.get<Pnl>(`/penelitian/${id}`), enabled: Boolean(id) });
  const log = useQuery({ queryKey: [K, "log", id], queryFn: () => api.get<{ id: number; pengguna_nama: string; aksi: string; jumlah_baris: number; created_at: string; ip: string | null }[]>(`/penelitian/${id}/akses-log`), enabled: Boolean(id) && can("penelitian.kelola", "penelitian.setujui") });
  const variabel = useQuery({ queryKey: [K, "variabel"], queryFn: () => api.get<{ kode: string; label: string }[]>("/penelitian/variabel"), staleTime: Infinity });
  const aksi = useAksi(K);
  const confirm = useConfirm();
  const [putus, setPutus] = useState<{ setuju: boolean; izin_direktur_no: string; izin_direktur_tanggal: string; catatan: string } | null>(null);
  const [etik, setEtik] = useState<{ etik_komisi: string; etik_no: string; etik_tanggal: string; etik_berlaku_sampai: string; registrasi_eksternal: string } | null>(null);
  const jalankan = async (path: string, body: unknown, pesan: string, method: "post" | "put" = "post") => {
    try {
      await aksi.mutateAsync({ method, path, body });
      toast.success(pesan);
      return true;
    } catch (e) {
      toastGagal(e);
      return false;
    }
  };
  const label = (k: string) => variabel.data?.find((v) => v.kode === k)?.label ?? k;
  const pihak = p && (Number(p.diajukan_oleh) === Number(user?.id) || p.pengguna_akses.map(Number).includes(Number(user?.id)));
  return (
    <Drawer open={id !== null} onOpenChange={(o) => !o && onClose()} width="max-w-4xl" title={p ? `${p.no_registrasi} — ${p.judul}` : "Penelitian"}>
      {isLoading ? <Skeleton className="h-64" /> : error || !p ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : (
        <div className="space-y-5">
          <DescList items={[
            { label: "Status", value: <StatusBadge status={p.status} map={STATUS} /> },
            { label: "Jenis", value: JENIS[p.jenis] },
            { label: "Peneliti utama", value: `${p.peneliti_utama} · ${p.institusi} (${KATEGORI[p.kategori_peneliti]})` },
            { label: "Masa penelitian", value: `${tanggal(p.tanggal_mulai)} – ${tanggal(p.tanggal_selesai)}` },
            { label: "Persetujuan etik", value: p.etik_no ? <span>{p.etik_no} · {p.etik_komisi} · s.d. {tanggal(p.etik_berlaku_sampai)} {p.etik_kedaluwarsa && <Badge tone="danger">kedaluwarsa</Badge>}</span> : p.etik_wajib ? <Badge tone="warning">Belum ada (wajib)</Badge> : "-" },
            { label: "Izin Direktur", value: p.izin_direktur_no ? `${p.izin_direktur_no} (${tanggal(p.izin_direktur_tanggal)})` : "-" },
            { label: "Registrasi nasional", value: p.registrasi_eksternal ?? "-" },
            { label: "Diajukan / diputuskan", value: `${p.diajukan_nama ?? "-"}${p.diputuskan_nama ? ` · ${p.diputuskan_nama} (${tanggal(p.diputuskan_at)})` : ""}` },
            { label: "Ringkasan", value: p.ringkasan },
            ...(p.catatan_keputusan ? [{ label: "Catatan keputusan", value: p.catatan_keputusan }] : []),
            { label: "Lingkup data RM", value: `${tanggal(p.lingkup_data.periode_dari)} – ${tanggal(p.lingkup_data.periode_sampai)} · ${p.lingkup_data.jenis_kunjungan.join(", ") || "semua jenis"}${p.lingkup_data.icd10_awalan.length ? ` · ICD ${p.lingkup_data.icd10_awalan.join(", ")}` : ""} · populasi ±${angka(p.populasi ?? 0)} kunjungan` },
            { label: "Variabel disetujui", value: p.variabel.length ? p.variabel.map(label).join(", ") : "Tidak ada (tanpa akses data RM)" },
            { label: "Akun peneliti", value: p.pengguna_akses_detail?.map((u) => `${u.nama} (${u.username})`).join(", ") || "-" },
          ]} />
          <div className="flex flex-wrap gap-2">
            {can("penelitian.setujui") && p.status === "DIAJUKAN" && !pihak && <Button icon={<ShieldCheck />} onClick={() => setPutus({ setuju: true, izin_direktur_no: "", izin_direktur_tanggal: toInputDate(), catatan: "" })}>Keputusan Direktur</Button>}
            {(can("penelitian.kelola") || Number(p.diajukan_oleh) === Number(user?.id)) && ["DIAJUKAN", "DITOLAK"].includes(p.status) && <Button variant="outline" onClick={() => onUbah(p)}>{p.status === "DITOLAK" ? "Perbaiki & ajukan ulang" : "Ubah pengajuan"}</Button>}
            {can("penelitian.kelola") && ["DIAJUKAN", "DISETUJUI"].includes(p.status) && <Button variant="outline" onClick={() => setEtik({ etik_komisi: p.etik_komisi ?? "", etik_no: p.etik_no ?? "", etik_tanggal: p.etik_tanggal?.slice(0, 10) ?? "", etik_berlaku_sampai: p.etik_berlaku_sampai?.slice(0, 10) ?? "", registrasi_eksternal: p.registrasi_eksternal ?? "" })}>Perbarui etik</Button>}
            {can("penelitian.kelola", "penelitian.setujui") && p.status === "DISETUJUI" && (
              <>
                <Button variant="outline" onClick={async () => { const ok = await confirm({ title: "Tandai penelitian selesai?", reason: true, reasonLabel: "Keterangan (hasil/publikasi)", reasonMinLength: 5 }); if (ok && ok !== true) await jalankan(`/penelitian/${p.id}/status`, { status: "SELESAI", alasan: ok.reason }, "Penelitian selesai"); }}>Selesai</Button>
                <Button variant="danger-ghost" onClick={async () => { const ok = await confirm({ title: "Hentikan penelitian?", reason: true, reasonMinLength: 5, tone: "danger" }); if (ok && ok !== true) await jalankan(`/penelitian/${p.id}/status`, { status: "DIHENTIKAN", alasan: ok.reason }, "Penelitian dihentikan"); }}>Hentikan</Button>
              </>
            )}
          </div>
          {p.boleh_akses_data ? <DatasetPanel p={p} /> : p.pengguna_akses.map(Number).includes(Number(user?.id)) && <Alert tone="warning" title="Akses data belum tersedia">{p.alasan_tidak_bisa_akses}</Alert>}
          {log.data && (
            <Card padded={false}>
              <CardHeader className="p-4 pb-0" title={`Jejak akses dataset (${p.jumlah_akses})`} />
              <DataTable columns={[{ key: "w", header: "Waktu", cell: (l: NonNullable<typeof log.data>[number]) => tanggalJam(l.created_at) }, { key: "u", header: "Pengguna", cell: (l) => l.pengguna_nama }, { key: "a", header: "Aksi", cell: (l) => `${l.aksi === "EKSPOR" ? "Unduh" : "Pratinjau"} · ${l.jumlah_baris} baris` }, { key: "i", header: "IP", hideOnMobile: true, cell: (l) => l.ip ?? "-" }]} rows={log.data} rowKey={(l) => l.id} empty={<EmptyState title="Belum ada akses" />} />
            </Card>
          )}
        </div>
      )}
      <Modal open={Boolean(putus)} onOpenChange={(o) => !o && setPutus(null)} title="Keputusan izin penelitian" footer={<><Button variant="ghost" onClick={() => setPutus(null)}>Batal</Button><Button loading={aksi.isPending} onClick={async () => { if (!p || !putus) return; if (putus.setuju && (!putus.izin_direktur_no.trim() || !putus.izin_direktur_tanggal)) return toast.error("Isi nomor & tanggal izin Direktur"); if (!putus.setuju && putus.catatan.trim().length < 5) return toast.error("Isi alasan penolakan"); if (await jalankan(`/penelitian/${p.id}/putuskan`, { ...putus, izin_direktur_no: putus.izin_direktur_no || null, izin_direktur_tanggal: putus.setuju ? putus.izin_direktur_tanggal : null, catatan: putus.catatan || null }, putus.setuju ? "Penelitian disetujui" : "Penelitian ditolak")) setPutus(null); }}>Simpan</Button></>}>
        {putus && (
          <FormGrid cols={2}>
            <Field label="Keputusan" className="sm:col-span-2"><Select value={putus.setuju ? "1" : "0"} onChange={(e) => setPutus({ ...putus, setuju: e.target.value === "1" })} options={[{ value: "1", label: "Setujui (izin Direktur)" }, { value: "0", label: "Tolak" }]} /></Field>
            {putus.setuju && <Field label="No. izin Direktur" required><Input value={putus.izin_direktur_no} maxLength={80} onChange={(e) => setPutus({ ...putus, izin_direktur_no: e.target.value })} /></Field>}
            {putus.setuju && <Field label="Tanggal izin" required><Input type="date" value={putus.izin_direktur_tanggal} onChange={(e) => setPutus({ ...putus, izin_direktur_tanggal: e.target.value })} /></Field>}
            <Field label={putus.setuju ? "Catatan" : "Alasan penolakan"} required={!putus.setuju} className="sm:col-span-2"><Textarea rows={2} maxLength={1000} value={putus.catatan} onChange={(e) => setPutus({ ...putus, catatan: e.target.value })} /></Field>
          </FormGrid>
        )}
      </Modal>
      <Modal onSubmit={async () => { if (!p || !etik) return; if (!etik.etik_komisi.trim() || !etik.etik_no.trim() || !etik.etik_tanggal || !etik.etik_berlaku_sampai) return toast.error("Lengkapi data persetujuan etik"); if (await jalankan(`/penelitian/${p.id}/etik`, { ...etik, registrasi_eksternal: etik.registrasi_eksternal || null }, "Persetujuan etik diperbarui", "put")) setEtik(null); }} open={Boolean(etik)} onOpenChange={(o) => !o && setEtik(null)} title="Persetujuan etik" footer={<><Button variant="ghost" onClick={() => setEtik(null)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Simpan</Button></>}>
        {etik && (
          <FormGrid cols={2}>
            <Field label="Komisi etik" required className="sm:col-span-2"><Input value={etik.etik_komisi} maxLength={150} onChange={(e) => setEtik({ ...etik, etik_komisi: e.target.value })} /></Field>
            <Field label="No. persetujuan" required><Input value={etik.etik_no} maxLength={80} onChange={(e) => setEtik({ ...etik, etik_no: e.target.value })} /></Field>
            <Field label="Registrasi nasional"><Input value={etik.registrasi_eksternal} maxLength={80} onChange={(e) => setEtik({ ...etik, registrasi_eksternal: e.target.value })} /></Field>
            <Field label="Tanggal terbit" required><Input type="date" value={etik.etik_tanggal} onChange={(e) => setEtik({ ...etik, etik_tanggal: e.target.value })} /></Field>
            <Field label="Berlaku sampai" required><Input type="date" min={etik.etik_tanggal} value={etik.etik_berlaku_sampai} onChange={(e) => setEtik({ ...etik, etik_berlaku_sampai: e.target.value })} /></Field>
          </FormGrid>
        )}
      </Modal>
    </Drawer>
  );
}

function FormModal({ form, setForm, onClose }: { form: Form | null; setForm: (f: Form) => void; onClose: (id?: number) => void }) {
  const variabel = useQuery({ queryKey: [K, "variabel"], queryFn: () => api.get<{ kode: string; label: string }[]>("/penelitian/variabel"), staleTime: Infinity });
  const units = useQuery({ queryKey: ["unit-options", "semua"], queryFn: () => api.get<{ value: number; label: string }[]>("/master/unit/options"), staleTime: 10 * 60_000 });
  const aksi = useAksi(K);
  if (!form) return null;
  const f = form;
  const simpan = async () => {
    if (!f.judul.trim() || f.ringkasan.trim().length < 30 || !f.peneliti_utama.trim() || !f.institusi.trim()) return toast.error("Lengkapi judul, ringkasan (≥ 30 karakter), peneliti & institusi");
    if (f.tanggal_selesai < f.tanggal_mulai) return toast.error("Masa penelitian tidak valid");
    if (f.variabel.length && !f.pengguna_akses.length) return toast.error("Tentukan akun peneliti yang akan mengakses data");
    const body = {
      judul: f.judul, jenis: f.jenis, ringkasan: f.ringkasan, peneliti_utama: f.peneliti_utama, institusi: f.institusi, kategori_peneliti: f.kategori_peneliti, anggota: f.anggota || null, sponsor: f.sponsor || null,
      pengguna_akses: f.pengguna_akses, etik_komisi: f.etik_komisi || null, etik_no: f.etik_no || null, etik_tanggal: f.etik_tanggal || null, etik_berlaku_sampai: f.etik_berlaku_sampai || null,
      registrasi_eksternal: f.registrasi_eksternal || null, tanggal_mulai: f.tanggal_mulai, tanggal_selesai: f.tanggal_selesai, variabel: f.variabel,
      lingkup_data: { periode_dari: f.lingkup.periode_dari, periode_sampai: f.lingkup.periode_sampai, jenis_kunjungan: f.lingkup.jenis_kunjungan, icd10_awalan: f.lingkup.icd.split(/[,;\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean), unit_ids: f.lingkup.unit ? [Number(f.lingkup.unit)] : [] },
    };
    try {
      const r = (await aksi.mutateAsync(f.id ? { method: "patch", path: `/penelitian/${f.id}`, body } : { path: "/penelitian", body })) as Pnl;
      toast.success(`${r.no_registrasi} diajukan`);
      onClose(r.id);
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Modal onSubmit={simpan} open onOpenChange={(o) => !o && onClose()} size="xl" title={f.id ? "Ubah pengajuan penelitian" : "Registrasi penelitian"} footer={<><Button variant="ghost" onClick={() => onClose()}>Batal</Button><Button type="submit" loading={aksi.isPending}>Ajukan</Button></>}>
      <div className="space-y-4">
        <FormGrid cols={2}>
          <Field label="Judul" required className="sm:col-span-2"><Input value={f.judul} maxLength={300} onChange={(e) => setForm({ ...f, judul: e.target.value })} /></Field>
          <Field label="Jenis" required><Select value={f.jenis} onChange={(e) => setForm({ ...f, jenis: e.target.value })} options={opsiDari(JENIS)} /></Field>
          <Field label="Kategori peneliti" required><Select value={f.kategori_peneliti} onChange={(e) => setForm({ ...f, kategori_peneliti: e.target.value })} options={opsiDari(KATEGORI)} /></Field>
          <Field label="Ringkasan (tujuan, desain, populasi)" required className="sm:col-span-2"><Textarea rows={4} maxLength={10000} value={f.ringkasan} onChange={(e) => setForm({ ...f, ringkasan: e.target.value })} /></Field>
          <Field label="Peneliti utama" required><Input value={f.peneliti_utama} maxLength={150} onChange={(e) => setForm({ ...f, peneliti_utama: e.target.value })} /></Field>
          <Field label="Institusi" required><Input value={f.institusi} maxLength={150} onChange={(e) => setForm({ ...f, institusi: e.target.value })} /></Field>
          <Field label="Anggota"><Input value={f.anggota ?? ""} maxLength={1000} onChange={(e) => setForm({ ...f, anggota: e.target.value })} /></Field>
          <Field label="Sponsor / pendanaan"><Input value={f.sponsor ?? ""} maxLength={150} onChange={(e) => setForm({ ...f, sponsor: e.target.value })} /></Field>
          <Field label="Mulai" required><Input type="date" value={f.tanggal_mulai} onChange={(e) => setForm({ ...f, tanggal_mulai: e.target.value })} /></Field>
          <Field label="Selesai" required><Input type="date" min={f.tanggal_mulai} value={f.tanggal_selesai} onChange={(e) => setForm({ ...f, tanggal_selesai: e.target.value })} /></Field>
        </FormGrid>
        <Card>
          <CardHeader title="Persetujuan etik" description="Wajib bila melibatkan pasien/spesimen/data RM (Ps. 33 ayat 3) — dapat dilengkapi sebelum keputusan." />
          <FormGrid cols={2}>
            <Field label="Komisi etik"><Input value={f.etik_komisi ?? ""} maxLength={150} onChange={(e) => setForm({ ...f, etik_komisi: e.target.value })} /></Field>
            <Field label="No. persetujuan"><Input value={f.etik_no ?? ""} maxLength={80} onChange={(e) => setForm({ ...f, etik_no: e.target.value })} /></Field>
            <Field label="Tanggal terbit"><Input type="date" value={f.etik_tanggal ?? ""} onChange={(e) => setForm({ ...f, etik_tanggal: e.target.value })} /></Field>
            <Field label="Berlaku sampai"><Input type="date" value={f.etik_berlaku_sampai ?? ""} onChange={(e) => setForm({ ...f, etik_berlaku_sampai: e.target.value })} /></Field>
            <Field label="Registrasi nasional (SIKN / registri uji klinik)" className="sm:col-span-2"><Input value={f.registrasi_eksternal ?? ""} maxLength={80} onChange={(e) => setForm({ ...f, registrasi_eksternal: e.target.value })} /></Field>
          </FormGrid>
        </Card>
        <Card>
          <CardHeader title="Data rekam medis yang dimohonkan" description="Dataset dikeluarkan tersamar (tanpa nama/NIK/No. RM/alamat; tanggal per bulan). Kosongkan variabel bila tidak memerlukan data RM." />
          <FormGrid cols={2}>
            <Field label="Periode data dari"><Input type="date" value={f.lingkup.periode_dari} onChange={(e) => setForm({ ...f, lingkup: { ...f.lingkup, periode_dari: e.target.value } })} /></Field>
            <Field label="Sampai"><Input type="date" min={f.lingkup.periode_dari} value={f.lingkup.periode_sampai} onChange={(e) => setForm({ ...f, lingkup: { ...f.lingkup, periode_sampai: e.target.value } })} /></Field>
            <Field label="Jenis kunjungan"><div className="flex flex-wrap gap-3">{["RI", "RJ", "IGD"].map((j) => <Checkbox key={j} label={j} checked={f.lingkup.jenis_kunjungan.includes(j)} onChange={(e) => setForm({ ...f, lingkup: { ...f.lingkup, jenis_kunjungan: e.target.checked ? [...f.lingkup.jenis_kunjungan, j] : f.lingkup.jenis_kunjungan.filter((x) => x !== j) } })} />)}</div></Field>
            <Field label="Awalan ICD-10 diagnosis utama" hint="Pisahkan koma; kosong = semua"><Input value={f.lingkup.icd} maxLength={200} onChange={(e) => setForm({ ...f, lingkup: { ...f.lingkup, icd: e.target.value } })} /></Field>
            <Field label="Unit (opsional)"><Select value={f.lingkup.unit} onChange={(e) => setForm({ ...f, lingkup: { ...f.lingkup, unit: e.target.value } })} placeholder="Semua" options={(units.data ?? []).map((u) => ({ value: String(u.value), label: u.label }))} /></Field>
          </FormGrid>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">{(variabel.data ?? []).map((v) => <Checkbox key={v.kode} label={v.label} checked={f.variabel.includes(v.kode)} onChange={(e) => setForm({ ...f, variabel: e.target.checked ? [...f.variabel, v.kode] : f.variabel.filter((x) => x !== v.kode) })} />)}</div>
          <Field label="Akun peneliti yang mengakses data" className="mt-3"><Combobox<number> endpoint="/penelitian/pengguna-options" value={null} onChange={(v, o) => { if (v && !f.pengguna_akses.includes(v)) setForm({ ...f, pengguna_akses: [...f.pengguna_akses, v], akses_label: { ...f.akses_label, [v]: o?.label ?? String(v) } }); }} placeholder="Cari akun" /></Field>
          <div className="mt-2 flex flex-wrap gap-2">{f.pengguna_akses.map((id) => <Checkbox key={id} label={f.akses_label[id] ?? `#${id}`} checked onChange={() => setForm({ ...f, pengguna_akses: f.pengguna_akses.filter((x) => x !== id) })} />)}</div>
        </Card>
      </div>
    </Modal>
  );
}

export function PenelitianPage() {
  const { can } = useAuth();
  const [f, setF] = useUrlState({ status: "", q: "", page: "1" });
  const list = useQuery({ queryKey: [K, "list", f], queryFn: ({ signal }) => api.list<Pnl>("/penelitian", { status: f.status || undefined, q: f.q || undefined, page: Number(f.page) || 1 }, signal), placeholderData: keepPreviousData });
  const [id, setId] = useState<number | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const ubah = (p: Pnl) => {
    setId(null);
    setForm({
      ...kosong(), ...p, id: p.id, anggota: p.anggota ?? "", sponsor: p.sponsor ?? "", etik_komisi: p.etik_komisi ?? "", etik_no: p.etik_no ?? "", etik_tanggal: p.etik_tanggal?.slice(0, 10) ?? "", etik_berlaku_sampai: p.etik_berlaku_sampai?.slice(0, 10) ?? "",
      registrasi_eksternal: p.registrasi_eksternal ?? "", tanggal_mulai: p.tanggal_mulai.slice(0, 10), tanggal_selesai: p.tanggal_selesai.slice(0, 10),
      akses_label: Object.fromEntries((p.pengguna_akses_detail ?? []).map((u) => [u.id, `${u.nama} (${u.username})`])),
      lingkup: { ...p.lingkup_data, icd: p.lingkup_data.icd10_awalan.join(", "), unit: p.lingkup_data.unit_ids[0] ? String(p.lingkup_data.unit_ids[0]) : "" },
    });
  };
  return (
    <div className="space-y-6">
      <PageHeader title="Registrasi Penelitian" description="Izin Direktur, persetujuan etik & masa berlaku, peneliti, dan akses data RM tersamar beraudit (Permenkes 6/2026 Ps. 33–34; UU PDP)." />
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <Field label="Status" className="w-40"><Select value={f.status} onChange={(e) => setF({ status: e.target.value, page: "1" })} placeholder="Semua" options={opsiDari(STATUS)} /></Field>
          <Field label="Cari" className="w-64"><Input value={f.q} maxLength={100} placeholder="Judul / nomor / peneliti" onChange={(e) => setF({ q: e.target.value, page: "1" })} /></Field>
          {can("penelitian.ajukan", "penelitian.kelola") && <Button className="ml-auto" icon={<Plus />} onClick={() => setForm(kosong())}>Registrasi penelitian</Button>}
        </div>
        <DataTable
          columns={[
            { key: "n", header: "No.", cell: (p: Pnl) => <span className="font-mono text-[13px] font-semibold">{p.no_registrasi}</span> },
            { key: "j", header: "Judul", cell: (p) => <div><p className="font-semibold">{p.judul}</p><p className="text-xs text-muted">{p.peneliti_utama} · {p.institusi}</p></div> },
            { key: "m", header: "Masa", hideOnMobile: true, cell: (p) => `${tanggal(p.tanggal_mulai)} – ${tanggal(p.tanggal_selesai)}` },
            { key: "e", header: "Etik", hideOnMobile: true, cell: (p) => (p.etik_no ? (p.etik_kedaluwarsa ? <Badge tone="danger">kedaluwarsa</Badge> : <Badge tone="success">berlaku</Badge>) : p.etik_wajib ? <Badge tone="warning">belum</Badge> : "-") },
            { key: "d", header: "Data", hideOnMobile: true, cell: (p) => (p.variabel.length ? <span className="inline-flex items-center gap-1"><Database className="size-3.5" />{p.variabel.length} variabel</span> : "-") },
            { key: "s", header: "Status", cell: (p) => <StatusBadge status={p.status} map={STATUS} /> },
          ]}
          rows={list.data?.data}
          rowKey={(p) => p.id}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={() => list.refetch()}
          onRowClick={(p) => setId(p.id)}
          empty={<EmptyState icon={<Microscope />} title="Belum ada registrasi penelitian" />}
        />
        <Pagination meta={list.data?.meta} onPageChange={(p) => setF({ page: String(p) })} className="p-4" />
      </Card>
      <DetailDrawer id={id} onClose={() => setId(null)} onUbah={ubah} />
      <FormModal form={form} setForm={setForm} onClose={(baru) => { setForm(null); if (baru) setId(baru); }} />
    </div>
  );
}
