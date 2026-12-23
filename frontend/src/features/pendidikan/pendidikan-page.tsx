"use client";

/**
 * PENDIDIKAN KLINIK (N2-23; Permenkes 6/2026 Ps. 30) — rekam kegiatan peserta didik (logbook kasus/tindakan
 * dengan verifikasi supervisor) & rekam kegiatan pendidikan klinik (bedside teaching, laporan kasus, dst.).
 * Tab tampil sesuai peran: peserta (logbook saya), supervisor (verifikasi), pengelola (peserta, rotasi,
 * kegiatan, institusi).
 */
import { useState, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { BookOpen, Building2, CheckCircle2, GraduationCap, NotebookPen, Plus, Route, XCircle } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, toInputDate } from "@/lib/format";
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
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { FilterPeriode, awalBulan, opsiDari, useAksi } from "@/features/mutu-klinis/shared";

const K = "pendidikan";
const JENJANG: Record<string, string> = { PPDS: "PPDS", PPDGS: "PPDGS", DOKTER_MUDA: "Dokter muda (koas)", DOKTER_GIGI_MUDA: "Dokter gigi muda", NERS: "Profesi ners", BIDAN: "Profesi bidan", APOTEKER: "Profesi apoteker", LAINNYA: "Lainnya" };
const JENIS_INST: Record<string, string> = { KEDOKTERAN: "Kedokteran", KEDOKTERAN_GIGI: "Kedokteran gigi", KEPERAWATAN: "Keperawatan", KEBIDANAN: "Kebidanan", FARMASI: "Farmasi", KESEHATAN_LAIN: "Kesehatan lain" };
const PERAN: Record<string, string> = { OBSERVASI: "Observasi", ASISTEN: "Asisten", DISUPERVISI: "Melakukan dengan supervisi", MANDIRI: "Mandiri" };
const KEGIATAN: Record<string, string> = { BEDSIDE_TEACHING: "Bedside teaching", LAPORAN_KASUS: "Laporan kasus", LAPORAN_JAGA: "Laporan jaga", JOURNAL_READING: "Journal reading", UJIAN: "Ujian", SUPERVISI_TINDAKAN: "Supervisi tindakan", KULIAH: "Kuliah/diskusi", LAINNYA: "Lainnya" };
const STATUS_LOG: Record<string, { label: string; tone: Tone }> = { MENUNGGU: { label: "Menunggu verifikasi", tone: "warning" }, DIVERIFIKASI: { label: "Terverifikasi", tone: "success" }, DITOLAK: { label: "Ditolak", tone: "danger" } };
const STATUS_ROT: Record<string, { label: string; tone: Tone }> = { BERJALAN: { label: "Berjalan", tone: "info" }, SELESAI: { label: "Selesai", tone: "success" }, BATAL: { label: "Batal", tone: "neutral" } };
const STATUS_PST: Record<string, { label: string; tone: Tone }> = { AKTIF: { label: "Aktif", tone: "success" }, SELESAI: { label: "Selesai", tone: "info" }, BERHENTI: { label: "Berhenti", tone: "neutral" } };

type Peserta = { id: number; nama: string; no_induk: string; institusi_id: number; institusi_nama: string; jenjang: string; program: string; pengguna_id: number | null; pengguna_username: string | null; tanggal_mulai: string; tanggal_selesai: string; status: string; catatan: string | null; rotasi_berjalan: number; logbook_menunggu: number };
type Rotasi = { id: number; peserta_id: number; peserta_nama: string; program: string; unit_id: number; unit_nama: string; stase: string; supervisor_nakes_id: number; supervisor_nama: string; tanggal_mulai: string; tanggal_selesai: string; target_kasus: number; target_tindakan: number; status: string; penilaian_akhir: string | null; kasus_terverifikasi: number; tindakan_terverifikasi: number; menunggu_verifikasi: number; capaian_kasus?: number | null; capaian_tindakan?: number | null };
type Log = { id: number; peserta_id: number; peserta_nama: string; rotasi_id: number; stase: string; supervisor_nama: string; tanggal: string; jenis: string; kunjungan_id: number | null; no_registrasi: string | null; icd10_kode: string | null; icd10_nama: string | null; icd9_kode: string | null; icd9_nama: string | null; uraian: string; peran: string; status: string; verifikator_nama: string | null; catatan_verifikasi: string | null };
type Kegiatan = { id: number; tanggal: string; jenis: string; topik: string; unit_nama: string; pendidik_nama: string; durasi_menit: number; peserta: { id: number; nama: string }[]; catatan: string | null };
type Institusi = { id: number; nama: string; jenis: string; no_perjanjian: string | null; perjanjian_berlaku_sampai: string | null; aktif: number };

async function jalankan(aksi: ReturnType<typeof useAksi>, req: Parameters<ReturnType<typeof useAksi>["mutateAsync"]>[0], pesan: string) {
  try {
    const r = await aksi.mutateAsync(req);
    toast.success(pesan);
    return r ?? true;
  } catch (e) {
    toastGagal(e);
    return null;
  }
}

function LogTabel({ rows, loading, error, onRetry, aksiBaris }: { rows?: Log[]; loading?: boolean; error?: string | null; onRetry?: () => void; aksiBaris?: (l: Log) => ReactNode }) {
  return (
    <DataTable
      columns={[
        { key: "t", header: "Tanggal", cell: (l: Log) => tanggal(l.tanggal) },
        { key: "p", header: "Peserta / stase", hideOnMobile: true, cell: (l) => <div><p className="font-semibold">{l.peserta_nama}</p><p className="text-xs text-muted">{l.stase} · {l.supervisor_nama}</p></div> },
        { key: "k", header: "Kasus / tindakan", cell: (l) => <div><p className="font-semibold">{l.jenis === "KASUS" ? `${l.icd10_kode} ${l.icd10_nama ?? ""}` : `${l.icd9_kode} ${l.icd9_nama ?? ""}`}</p><p className="text-xs text-muted">{PERAN[l.peran]} · {l.uraian}{l.no_registrasi ? ` · ${l.no_registrasi}` : ""}</p></div> },
        { key: "s", header: "Status", cell: (l) => <div><StatusBadge status={l.status} map={STATUS_LOG} />{l.catatan_verifikasi && <p className="mt-0.5 text-xs text-muted">{l.catatan_verifikasi}</p>}</div> },
        ...(aksiBaris ? [{ key: "a", header: "", cell: (l: Log) => aksiBaris(l) }] : []),
      ]}
      rows={rows}
      rowKey={(l) => l.id}
      loading={loading}
      error={error}
      onRetry={onRetry}
      empty={<EmptyState icon={<NotebookPen />} title="Belum ada logbook" />}
    />
  );
}

function SayaTab() {
  const saya = useQuery({ queryKey: [K, "saya"], queryFn: () => api.get<Peserta | null>("/pendidikan/saya") });
  const rot = useQuery({ queryKey: [K, "rotasi", "saya", saya.data?.id], queryFn: () => api.list<Rotasi>("/pendidikan/rotasi", { peserta_id: saya.data!.id, limit: 100 }), enabled: Boolean(saya.data) });
  const [page, setPage] = useState(1);
  const log = useQuery({ queryKey: [K, "logbook", "saya", saya.data?.id, page], queryFn: () => api.list<Log>("/pendidikan/logbook", { peserta_id: saya.data!.id, page }), enabled: Boolean(saya.data), placeholderData: keepPreviousData });
  const aksi = useAksi(K);
  const confirm = useConfirm();
  type FLog = { id: number | null; rotasi_id: string; tanggal: string; jenis: string; kunjungan_id: string; icd10_kode: string; icd9_kode: string; uraian: string; peran: string };
  const [f, setF] = useState<FLog | null>(null);
  if (saya.isLoading) return <Skeleton className="mt-4 h-40" />;
  if (saya.error) return <ErrorState message={errorMessage(saya.error)} onRetry={() => saya.refetch()} />;
  if (!saya.data) return <Alert tone="info" className="mt-4">Akun Anda belum tertaut ke data peserta didik. Hubungi bagian pendidikan.</Alert>;
  const p = saya.data;
  const berjalan = (rot.data?.data ?? []).filter((r) => r.status === "BERJALAN");
  const simpan = async () => {
    if (!f) return;
    if (!f.rotasi_id) return toast.error("Pilih rotasi");
    if (f.uraian.trim().length < 5) return toast.error("Uraian minimal 5 karakter");
    if (f.jenis === "KASUS" && !f.icd10_kode.trim()) return toast.error("Kasus wajib berkode ICD-10");
    if (f.jenis === "TINDAKAN" && !f.icd9_kode.trim()) return toast.error("Tindakan wajib berkode ICD-9-CM");
    const body = { rotasi_id: Number(f.rotasi_id), tanggal: f.tanggal, jenis: f.jenis, kunjungan_id: f.kunjungan_id ? Number(f.kunjungan_id) : null, icd10_kode: f.icd10_kode || null, icd9_kode: f.icd9_kode || null, uraian: f.uraian, peran: f.peran };
    if (await jalankan(aksi, f.id ? { method: "patch", path: `/pendidikan/logbook/${f.id}`, body } : { path: "/pendidikan/logbook", body }, "Logbook tersimpan — menunggu verifikasi supervisor")) setF(null);
  };
  return (
    <div className="space-y-4 pt-4">
      <Card>
        <DescList cols={3} items={[
          { label: "Peserta", value: `${p.nama} · ${p.no_induk}` },
          { label: "Program", value: `${JENJANG[p.jenjang]} — ${p.program}` },
          { label: "Institusi", value: p.institusi_nama },
          { label: "Masa pendidikan", value: `${tanggal(p.tanggal_mulai)} – ${tanggal(p.tanggal_selesai)}` },
          { label: "Status", value: <StatusBadge status={p.status} map={STATUS_PST} /> },
        ]} />
      </Card>
      <Card padded={false}>
        <CardHeader className="p-4 pb-0" title="Rotasi saya" />
        <DataTable
          columns={[
            { key: "s", header: "Stase", cell: (r: Rotasi) => <div><p className="font-semibold">{r.stase}</p><p className="text-xs text-muted">{r.unit_nama} · supervisor {r.supervisor_nama}</p></div> },
            { key: "p", header: "Periode", hideOnMobile: true, cell: (r) => `${tanggal(r.tanggal_mulai)} – ${tanggal(r.tanggal_selesai)}` },
            { key: "c", header: "Capaian terverifikasi", cell: (r) => `Kasus ${r.kasus_terverifikasi}/${r.target_kasus} · Tindakan ${r.tindakan_terverifikasi}/${r.target_tindakan}` },
            { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_ROT} /> },
          ]}
          rows={rot.data?.data}
          rowKey={(r) => r.id}
          loading={rot.isLoading}
          empty={<EmptyState icon={<Route />} title="Belum ada rotasi" />}
        />
      </Card>
      <Card padded={false}>
        <CardHeader className="p-4 pb-0" title="Logbook saya" description="Jangan menulis identitas pasien di uraian — tautkan kunjungan bila perlu (ID kunjungan)." actions={p.status === "AKTIF" && berjalan.length > 0 && <Button icon={<Plus />} onClick={() => setF({ id: null, rotasi_id: String(berjalan[0].id), tanggal: toInputDate(), jenis: "KASUS", kunjungan_id: "", icd10_kode: "", icd9_kode: "", uraian: "", peran: "DISUPERVISI" })}>Logbook</Button>} />
        <LogTabel
          rows={log.data?.data}
          loading={log.isLoading}
          error={log.error ? errorMessage(log.error) : null}
          onRetry={() => log.refetch()}
          aksiBaris={(l) => l.status !== "DIVERIFIKASI" ? (
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" onClick={() => setF({ id: l.id, rotasi_id: String(l.rotasi_id), tanggal: l.tanggal.slice(0, 10), jenis: l.jenis, kunjungan_id: l.kunjungan_id ? String(l.kunjungan_id) : "", icd10_kode: l.icd10_kode ?? "", icd9_kode: l.icd9_kode ?? "", uraian: l.uraian, peran: l.peran })}>Ubah</Button>
              <Button size="sm" variant="danger-ghost" onClick={async () => { if (await confirm({ title: "Hapus logbook ini?", tone: "danger" })) await jalankan(aksi, { method: "delete", path: `/pendidikan/logbook/${l.id}` }, "Logbook dihapus"); }}>Hapus</Button>
            </div>
          ) : null}
        />
        <Pagination meta={log.data?.meta} onPageChange={setPage} className="p-4" />
      </Card>
      <Modal onSubmit={simpan} open={Boolean(f)} onOpenChange={(o) => !o && setF(null)} size="lg" title={f?.id ? "Ubah logbook" : "Logbook baru"} footer={<><Button variant="ghost" onClick={() => setF(null)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Simpan</Button></>}>
        {f && (
          <FormGrid cols={2}>
            <Field label="Rotasi" required><Select value={f.rotasi_id} onChange={(e) => setF({ ...f, rotasi_id: e.target.value })} options={berjalan.map((r) => ({ value: String(r.id), label: `${r.stase} (${r.unit_nama})` }))} /></Field>
            <Field label="Tanggal" required><Input type="date" value={f.tanggal} max={toInputDate()} onChange={(e) => setF({ ...f, tanggal: e.target.value })} /></Field>
            <Field label="Jenis" required><Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value })} options={[{ value: "KASUS", label: "Kasus" }, { value: "TINDAKAN", label: "Tindakan" }]} /></Field>
            <Field label="Peran" required><Select value={f.peran} onChange={(e) => setF({ ...f, peran: e.target.value })} options={opsiDari(PERAN)} /></Field>
            {f.jenis === "KASUS" ? (
              <Field label="Diagnosis (ICD-10)" required><Combobox<string> endpoint="/lookup/icd10" minChars={2} value={f.icd10_kode || null} initialLabel={f.icd10_kode} onChange={(v) => setF({ ...f, icd10_kode: v ?? "" })} placeholder="Cari kode / nama" /></Field>
            ) : (
              <Field label="Tindakan (ICD-9-CM)" required><Combobox<string> endpoint="/lookup/icd9" minChars={2} value={f.icd9_kode || null} initialLabel={f.icd9_kode} onChange={(v) => setF({ ...f, icd9_kode: v ?? "" })} placeholder="Cari kode / nama" /></Field>
            )}
            <Field label="ID kunjungan (opsional)" hint="Akses RME tetap mengikuti aturan & tercatat"><Input type="number" min={1} value={f.kunjungan_id} onChange={(e) => setF({ ...f, kunjungan_id: e.target.value })} /></Field>
            <Field label="Uraian (tanpa identitas pasien)" required className="sm:col-span-2"><Textarea rows={3} maxLength={1000} value={f.uraian} onChange={(e) => setF({ ...f, uraian: e.target.value })} /></Field>
          </FormGrid>
        )}
      </Modal>
    </div>
  );
}

function VerifikasiTab() {
  const [page, setPage] = useState(1);
  const log = useQuery({ queryKey: [K, "logbook", "verif", page], queryFn: () => api.list<Log>("/pendidikan/logbook", { verifikasi_saya: "1", status: "MENUNGGU", page }), placeholderData: keepPreviousData });
  const rot = useQuery({ queryKey: [K, "rotasi", "supervisi"], queryFn: () => api.list<Rotasi>("/pendidikan/rotasi", { supervisi_saya: "1", status: "BERJALAN", limit: 100 }) });
  const aksi = useAksi(K);
  const [tolak, setTolak] = useState<{ id: number; catatan: string } | null>(null);
  const [akhir, setAkhir] = useState<{ id: number; penilaian_akhir: string } | null>(null);
  return (
    <div className="space-y-4 pt-4">
      <Card padded={false}>
        <CardHeader className="p-4 pb-0" title="Logbook menunggu verifikasi saya" />
        <LogTabel
          rows={log.data?.data}
          loading={log.isLoading}
          error={log.error ? errorMessage(log.error) : null}
          onRetry={() => log.refetch()}
          aksiBaris={(l) => (
            <div className="flex gap-1">
              <Button size="sm" icon={<CheckCircle2 />} loading={aksi.isPending} onClick={() => jalankan(aksi, { path: `/pendidikan/logbook/${l.id}/verifikasi`, body: { setuju: true } }, "Terverifikasi")}>Setujui</Button>
              <Button size="sm" variant="danger-ghost" icon={<XCircle />} onClick={() => setTolak({ id: l.id, catatan: "" })}>Tolak</Button>
            </div>
          )}
        />
        <Pagination meta={log.data?.meta} onPageChange={setPage} className="p-4" />
      </Card>
      <Card padded={false}>
        <CardHeader className="p-4 pb-0" title="Rotasi yang saya supervisi" />
        <DataTable
          columns={[
            { key: "p", header: "Peserta", cell: (r: Rotasi) => <div><p className="font-semibold">{r.peserta_nama}</p><p className="text-xs text-muted">{r.stase} · {r.unit_nama}</p></div> },
            { key: "d", header: "Periode", hideOnMobile: true, cell: (r) => `${tanggal(r.tanggal_mulai)} – ${tanggal(r.tanggal_selesai)}` },
            { key: "c", header: "Capaian", cell: (r) => `Kasus ${r.kasus_terverifikasi}/${r.target_kasus} · Tindakan ${r.tindakan_terverifikasi}/${r.target_tindakan}` },
            { key: "a", header: "", cell: (r) => <Button size="sm" variant="outline" onClick={() => setAkhir({ id: r.id, penilaian_akhir: "" })}>Penilaian akhir</Button> },
          ]}
          rows={rot.data?.data}
          rowKey={(r) => r.id}
          loading={rot.isLoading}
          empty={<EmptyState icon={<Route />} title="Tidak ada rotasi berjalan" />}
        />
      </Card>
      <Modal open={Boolean(tolak)} onOpenChange={(o) => !o && setTolak(null)} title="Tolak logbook" footer={<><Button variant="ghost" onClick={() => setTolak(null)}>Batal</Button><Button variant="danger" loading={aksi.isPending} onClick={async () => { if (!tolak) return; if (tolak.catatan.trim().length < 5) return toast.error("Isi alasan (min. 5 karakter)"); if (await jalankan(aksi, { path: `/pendidikan/logbook/${tolak.id}/verifikasi`, body: { setuju: false, catatan: tolak.catatan } }, "Logbook ditolak")) setTolak(null); }}>Tolak</Button></>}>
        {tolak && <Field label="Alasan / umpan balik" required><Textarea rows={3} maxLength={500} value={tolak.catatan} onChange={(e) => setTolak({ ...tolak, catatan: e.target.value })} /></Field>}
      </Modal>
      <Modal open={Boolean(akhir)} onOpenChange={(o) => !o && setAkhir(null)} title="Penilaian akhir rotasi" footer={<><Button variant="ghost" onClick={() => setAkhir(null)}>Batal</Button><Button loading={aksi.isPending} onClick={async () => { if (!akhir) return; if (akhir.penilaian_akhir.trim().length < 5) return toast.error("Isi penilaian (min. 5 karakter)"); if (await jalankan(aksi, { path: `/pendidikan/rotasi/${akhir.id}/selesai`, body: { status: "SELESAI", penilaian_akhir: akhir.penilaian_akhir } }, "Rotasi selesai")) setAkhir(null); }}>Selesaikan rotasi</Button></>}>
        {akhir && <Field label="Penilaian & umpan balik akhir" required><Textarea rows={4} maxLength={1000} value={akhir.penilaian_akhir} onChange={(e) => setAkhir({ ...akhir, penilaian_akhir: e.target.value })} /></Field>}
      </Modal>
    </div>
  );
}

function PesertaTab({ kelola }: { kelola: boolean }) {
  const [p, setP] = useUrlState({ ps_status: "AKTIF", ps_q: "", ps_page: "1" });
  const list = useQuery({ queryKey: [K, "peserta", p], queryFn: ({ signal }) => api.list<Peserta>("/pendidikan/peserta", { status: p.ps_status || undefined, q: p.ps_q || undefined, page: Number(p.ps_page) || 1 }, signal), placeholderData: keepPreviousData });
  const inst = useQuery({ queryKey: [K, "institusi", "opsi"], queryFn: () => api.get<{ value: number; label: string }[]>("/pendidikan/institusi/options"), enabled: kelola });
  const aksi = useAksi(K);
  const [id, setId] = useState<number | null>(null);
  const detail = useQuery({ queryKey: [K, "peserta", "detail", id], queryFn: () => api.get<Peserta & { rekap: { rotasi: Rotasi[]; kegiatan: { jumlah: number; jam: number } } }>(`/pendidikan/peserta/${id}`), enabled: Boolean(id) });
  type FP = { id: number | null; nama: string; no_induk: string; institusi_id: string; jenjang: string; program: string; pengguna_id: number | null; pengguna_label: string; tanggal_mulai: string; tanggal_selesai: string; status: string; catatan: string };
  const [f, setF] = useState<FP | null>(null);
  const simpan = async () => {
    if (!f) return;
    if (!f.nama.trim() || !f.no_induk.trim() || !f.institusi_id || !f.program.trim()) return toast.error("Lengkapi nama, NIM, institusi & program");
    if (f.tanggal_selesai < f.tanggal_mulai) return toast.error("Tanggal selesai sebelum tanggal mulai");
    const body = { nama: f.nama, no_induk: f.no_induk, institusi_id: Number(f.institusi_id), jenjang: f.jenjang, program: f.program, pengguna_id: f.pengguna_id, tanggal_mulai: f.tanggal_mulai, tanggal_selesai: f.tanggal_selesai, status: f.status, catatan: f.catatan || null };
    if (await jalankan(aksi, f.id ? { method: "patch", path: `/pendidikan/peserta/${f.id}`, body } : { path: "/pendidikan/peserta", body }, "Peserta disimpan")) setF(null);
  };
  return (
    <div className="space-y-4 pt-4">
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <Field label="Status" className="w-36"><Select value={p.ps_status} onChange={(e) => setP({ ps_status: e.target.value, ps_page: "1" })} placeholder="Semua" options={opsiDari(STATUS_PST)} /></Field>
          <Field label="Cari" className="w-64"><Input value={p.ps_q} maxLength={100} placeholder="Nama / NIM / program" onChange={(e) => setP({ ps_q: e.target.value, ps_page: "1" })} /></Field>
          {kelola && <Button className="ml-auto" icon={<Plus />} onClick={() => setF({ id: null, nama: "", no_induk: "", institusi_id: "", jenjang: "DOKTER_MUDA", program: "", pengguna_id: null, pengguna_label: "", tanggal_mulai: toInputDate(), tanggal_selesai: toInputDate(new Date(Date.now() + 180 * 86_400_000)), status: "AKTIF", catatan: "" })}>Peserta</Button>}
        </div>
        <DataTable
          columns={[
            { key: "n", header: "Peserta", cell: (x: Peserta) => <div><p className="font-semibold">{x.nama}</p><p className="text-xs text-muted">{x.no_induk} · {x.institusi_nama}</p></div> },
            { key: "p", header: "Program", hideOnMobile: true, cell: (x) => `${JENJANG[x.jenjang]} — ${x.program}` },
            { key: "m", header: "Masa", hideOnMobile: true, cell: (x) => `${tanggal(x.tanggal_mulai)} – ${tanggal(x.tanggal_selesai)}` },
            { key: "l", header: "Logbook menunggu", align: "right", cell: (x) => (x.logbook_menunggu ? <Badge tone="warning">{x.logbook_menunggu}</Badge> : "0") },
            { key: "s", header: "Status", cell: (x) => <StatusBadge status={x.status} map={STATUS_PST} /> },
          ]}
          rows={list.data?.data}
          rowKey={(x) => x.id}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={() => list.refetch()}
          onRowClick={(x) => setId(x.id)}
          empty={<EmptyState icon={<GraduationCap />} title="Belum ada peserta didik" />}
        />
        <Pagination meta={list.data?.meta} onPageChange={(pg) => setP({ ps_page: String(pg) })} className="p-4" />
      </Card>
      <Drawer open={id !== null} onOpenChange={(o) => !o && setId(null)} width="max-w-3xl" title={detail.data?.nama ?? "Peserta didik"}>
        {detail.isLoading ? <Skeleton className="h-48" /> : detail.error || !detail.data ? <ErrorState message={errorMessage(detail.error)} onRetry={() => detail.refetch()} /> : (
          <div className="space-y-4">
            <DescList items={[
              { label: "NIM / institusi", value: `${detail.data.no_induk} · ${detail.data.institusi_nama}` },
              { label: "Program", value: `${JENJANG[detail.data.jenjang]} — ${detail.data.program}` },
              { label: "Akun SIMRS", value: detail.data.pengguna_username ?? "Belum ditautkan" },
              { label: "Kegiatan pendidikan klinik", value: `${detail.data.rekap.kegiatan.jumlah} kegiatan · ${detail.data.rekap.kegiatan.jam} jam` },
            ]} />
            <DataTable
              columns={[
                { key: "s", header: "Stase", cell: (r: Rotasi) => <div><p className="font-semibold">{r.stase}</p><p className="text-xs text-muted">{r.unit_nama} · {r.supervisor_nama}</p></div> },
                { key: "c", header: "Kasus", align: "right", cell: (r) => `${r.kasus_terverifikasi}/${r.target_kasus}${r.capaian_kasus != null ? ` (${r.capaian_kasus}%)` : ""}` },
                { key: "t", header: "Tindakan", align: "right", cell: (r) => `${r.tindakan_terverifikasi}/${r.target_tindakan}${r.capaian_tindakan != null ? ` (${r.capaian_tindakan}%)` : ""}` },
                { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_ROT} /> },
              ]}
              rows={detail.data.rekap.rotasi}
              rowKey={(r) => r.id}
              empty={<EmptyState title="Belum ada rotasi" />}
            />
            {kelola && <Button variant="outline" onClick={() => { const d = detail.data!; setF({ id: d.id, nama: d.nama, no_induk: d.no_induk, institusi_id: String(d.institusi_id), jenjang: d.jenjang, program: d.program, pengguna_id: d.pengguna_id, pengguna_label: d.pengguna_username ?? "", tanggal_mulai: d.tanggal_mulai.slice(0, 10), tanggal_selesai: d.tanggal_selesai.slice(0, 10), status: d.status, catatan: d.catatan ?? "" }); }}>Ubah data peserta</Button>}
          </div>
        )}
      </Drawer>
      <Modal onSubmit={simpan} open={Boolean(f)} onOpenChange={(o) => !o && setF(null)} size="lg" title={f?.id ? "Ubah peserta didik" : "Peserta didik baru"} footer={<><Button variant="ghost" onClick={() => setF(null)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Simpan</Button></>}>
        {f && (
          <FormGrid cols={2}>
            <Field label="Nama" required><Input value={f.nama} maxLength={150} onChange={(e) => setF({ ...f, nama: e.target.value })} /></Field>
            <Field label="NIM / nomor induk" required><Input value={f.no_induk} maxLength={40} onChange={(e) => setF({ ...f, no_induk: e.target.value })} /></Field>
            <Field label="Institusi" required><Select value={f.institusi_id} onChange={(e) => setF({ ...f, institusi_id: e.target.value })} placeholder="Pilih" options={(inst.data ?? []).map((i) => ({ value: String(i.value), label: i.label }))} /></Field>
            <Field label="Jenjang" required><Select value={f.jenjang} onChange={(e) => setF({ ...f, jenjang: e.target.value })} options={opsiDari(JENJANG)} /></Field>
            <Field label="Program" required className="sm:col-span-2"><Input value={f.program} maxLength={150} placeholder="mis. PPDS Ilmu Penyakit Dalam" onChange={(e) => setF({ ...f, program: e.target.value })} /></Field>
            <Field label="Akun SIMRS (untuk logbook)"><Combobox<number> endpoint="/pendidikan/pengguna-options" value={f.pengguna_id} initialLabel={f.pengguna_label} onChange={(v, o) => setF({ ...f, pengguna_id: v, pengguna_label: o?.label ?? "" })} placeholder="Cari akun" /></Field>
            <Field label="Status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} options={opsiDari(STATUS_PST)} /></Field>
            <Field label="Mulai" required><Input type="date" value={f.tanggal_mulai} onChange={(e) => setF({ ...f, tanggal_mulai: e.target.value })} /></Field>
            <Field label="Selesai" required><Input type="date" min={f.tanggal_mulai} value={f.tanggal_selesai} onChange={(e) => setF({ ...f, tanggal_selesai: e.target.value })} /></Field>
            <Field label="Catatan" className="sm:col-span-2"><Input value={f.catatan} maxLength={500} onChange={(e) => setF({ ...f, catatan: e.target.value })} /></Field>
          </FormGrid>
        )}
      </Modal>
    </div>
  );
}

function RotasiTab({ kelola }: { kelola: boolean }) {
  const [p, setP] = useUrlState({ r_status: "BERJALAN", r_page: "1" });
  const list = useQuery({ queryKey: [K, "rotasi", p], queryFn: ({ signal }) => api.list<Rotasi>("/pendidikan/rotasi", { status: p.r_status || undefined, page: Number(p.r_page) || 1 }, signal), placeholderData: keepPreviousData });
  const units = useQuery({ queryKey: ["unit-options", "semua"], queryFn: () => api.get<{ value: number; label: string }[]>("/master/unit/options"), staleTime: 10 * 60_000, enabled: kelola });
  const aksi = useAksi(K);
  const confirm = useConfirm();
  type FR = { id: number | null; peserta_id: number | null; peserta_label: string; unit_id: string; stase: string; supervisor_nakes_id: number | null; supervisor_label: string; tanggal_mulai: string; tanggal_selesai: string; target_kasus: string; target_tindakan: string };
  const [f, setF] = useState<FR | null>(null);
  const simpan = async () => {
    if (!f) return;
    if (!f.peserta_id || !f.unit_id || !f.stase.trim() || !f.supervisor_nakes_id) return toast.error("Lengkapi peserta, unit, stase & supervisor");
    if (f.tanggal_selesai < f.tanggal_mulai) return toast.error("Periode tidak valid");
    const body = { peserta_id: f.peserta_id, unit_id: Number(f.unit_id), stase: f.stase, supervisor_nakes_id: f.supervisor_nakes_id, tanggal_mulai: f.tanggal_mulai, tanggal_selesai: f.tanggal_selesai, target_kasus: Number(f.target_kasus || 0), target_tindakan: Number(f.target_tindakan || 0) };
    if (await jalankan(aksi, f.id ? { method: "patch", path: `/pendidikan/rotasi/${f.id}`, body } : { path: "/pendidikan/rotasi", body }, "Rotasi disimpan")) setF(null);
  };
  return (
    <div className="space-y-4 pt-4">
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <Field label="Status" className="w-36"><Select value={p.r_status} onChange={(e) => setP({ r_status: e.target.value, r_page: "1" })} placeholder="Semua" options={opsiDari(STATUS_ROT)} /></Field>
          {kelola && <Button className="ml-auto" icon={<Plus />} onClick={() => setF({ id: null, peserta_id: null, peserta_label: "", unit_id: "", stase: "", supervisor_nakes_id: null, supervisor_label: "", tanggal_mulai: toInputDate(), tanggal_selesai: toInputDate(new Date(Date.now() + 28 * 86_400_000)), target_kasus: "0", target_tindakan: "0" })}>Rotasi</Button>}
        </div>
        <DataTable
          columns={[
            { key: "p", header: "Peserta", cell: (r: Rotasi) => <div><p className="font-semibold">{r.peserta_nama}</p><p className="text-xs text-muted">{r.program}</p></div> },
            { key: "s", header: "Stase / unit", cell: (r) => <div><p>{r.stase}</p><p className="text-xs text-muted">{r.unit_nama} · {r.supervisor_nama}</p></div> },
            { key: "d", header: "Periode", hideOnMobile: true, cell: (r) => `${tanggal(r.tanggal_mulai)} – ${tanggal(r.tanggal_selesai)}` },
            { key: "c", header: "Capaian", hideOnMobile: true, cell: (r) => `K ${r.kasus_terverifikasi}/${r.target_kasus} · T ${r.tindakan_terverifikasi}/${r.target_tindakan}` },
            { key: "st", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_ROT} /> },
            ...(kelola ? [{ key: "a", header: "", cell: (r: Rotasi) => r.status === "BERJALAN" ? (
              <div className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => setF({ id: r.id, peserta_id: r.peserta_id, peserta_label: r.peserta_nama, unit_id: String(r.unit_id), stase: r.stase, supervisor_nakes_id: r.supervisor_nakes_id, supervisor_label: r.supervisor_nama, tanggal_mulai: r.tanggal_mulai.slice(0, 10), tanggal_selesai: r.tanggal_selesai.slice(0, 10), target_kasus: String(r.target_kasus), target_tindakan: String(r.target_tindakan) })}>Ubah</Button>
                <Button size="sm" variant="danger-ghost" onClick={async () => { const ok = await confirm({ title: "Batalkan rotasi?", reason: true, reasonMinLength: 5, tone: "danger" }); if (ok && ok !== true) await jalankan(aksi, { path: `/pendidikan/rotasi/${r.id}/selesai`, body: { status: "BATAL", penilaian_akhir: ok.reason } }, "Rotasi dibatalkan"); }}>Batal</Button>
              </div>
            ) : null }] : []),
          ]}
          rows={list.data?.data}
          rowKey={(r) => r.id}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={() => list.refetch()}
          empty={<EmptyState icon={<Route />} title="Belum ada rotasi" />}
        />
        <Pagination meta={list.data?.meta} onPageChange={(pg) => setP({ r_page: String(pg) })} className="p-4" />
      </Card>
      <Modal onSubmit={simpan} open={Boolean(f)} onOpenChange={(o) => !o && setF(null)} size="lg" title={f?.id ? "Ubah rotasi" : "Rotasi baru"} footer={<><Button variant="ghost" onClick={() => setF(null)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Simpan</Button></>}>
        {f && (
          <FormGrid cols={2}>
            <Field label="Peserta" required className="sm:col-span-2"><Combobox<number> endpoint="/pendidikan/peserta-options" value={f.peserta_id} initialLabel={f.peserta_label} disabled={Boolean(f.id)} onChange={(v, o) => setF({ ...f, peserta_id: v, peserta_label: o?.label ?? "" })} placeholder="Cari peserta aktif" /></Field>
            <Field label="Unit" required><Select value={f.unit_id} onChange={(e) => setF({ ...f, unit_id: e.target.value })} placeholder="Pilih" options={(units.data ?? []).map((u) => ({ value: String(u.value), label: u.label }))} /></Field>
            <Field label="Stase" required><Input value={f.stase} maxLength={150} onChange={(e) => setF({ ...f, stase: e.target.value })} /></Field>
            <Field label="Supervisor (pendidik klinis)" required className="sm:col-span-2"><Combobox<number> endpoint="/master/nakes/options" value={f.supervisor_nakes_id} initialLabel={f.supervisor_label} onChange={(v, o) => setF({ ...f, supervisor_nakes_id: v, supervisor_label: o?.label ?? "" })} placeholder="Cari nakes" /></Field>
            <Field label="Mulai" required><Input type="date" value={f.tanggal_mulai} onChange={(e) => setF({ ...f, tanggal_mulai: e.target.value })} /></Field>
            <Field label="Selesai" required><Input type="date" min={f.tanggal_mulai} value={f.tanggal_selesai} onChange={(e) => setF({ ...f, tanggal_selesai: e.target.value })} /></Field>
            <Field label="Target kasus"><Input type="number" min={0} value={f.target_kasus} onChange={(e) => setF({ ...f, target_kasus: e.target.value })} /></Field>
            <Field label="Target tindakan"><Input type="number" min={0} value={f.target_tindakan} onChange={(e) => setF({ ...f, target_tindakan: e.target.value })} /></Field>
          </FormGrid>
        )}
      </Modal>
    </div>
  );
}

function KegiatanTab({ boleh, kelola }: { boleh: boolean; kelola: boolean }) {
  const [p, setP] = useUrlState({ g_dari: awalBulan(), g_sampai: toInputDate(), g_page: "1" });
  const list = useQuery({ queryKey: [K, "kegiatan", p], queryFn: ({ signal }) => api.list<Kegiatan>("/pendidikan/kegiatan", { dari: p.g_dari, sampai: p.g_sampai, page: Number(p.g_page) || 1 }, signal), placeholderData: keepPreviousData, enabled: p.g_dari <= p.g_sampai });
  const units = useQuery({ queryKey: ["unit-options", "semua"], queryFn: () => api.get<{ value: number; label: string }[]>("/master/unit/options"), staleTime: 10 * 60_000, enabled: boleh });
  const aksi = useAksi(K);
  const confirm = useConfirm();
  type FK = { unit_id: string; tanggal: string; jenis: string; topik: string; pendidik_nakes_id: number | null; peserta: { id: number; label: string }[]; durasi_menit: string; catatan: string };
  const [f, setF] = useState<FK | null>(null);
  const simpan = async () => {
    if (!f) return;
    if (!f.unit_id || !f.topik.trim() || !f.peserta.length || !f.durasi_menit) return toast.error("Lengkapi unit, topik, peserta & durasi");
    if (await jalankan(aksi, { path: "/pendidikan/kegiatan", body: { unit_id: Number(f.unit_id), tanggal: f.tanggal, jenis: f.jenis, topik: f.topik, pendidik_nakes_id: f.pendidik_nakes_id, peserta_ids: f.peserta.map((x) => x.id), durasi_menit: Number(f.durasi_menit), catatan: f.catatan || null } }, "Kegiatan tercatat")) setF(null);
  };
  return (
    <div className="space-y-4 pt-4">
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <FilterPeriode dari={p.g_dari} sampai={p.g_sampai} onChange={(v) => setP({ g_dari: v.dari, g_sampai: v.sampai, g_page: "1" })} />
          {boleh && <Button className="ml-auto" icon={<Plus />} onClick={() => setF({ unit_id: "", tanggal: toInputDate(), jenis: "BEDSIDE_TEACHING", topik: "", pendidik_nakes_id: null, peserta: [], durasi_menit: "60", catatan: "" })}>Kegiatan</Button>}
        </div>
        <DataTable
          columns={[
            { key: "t", header: "Tanggal", cell: (g: Kegiatan) => tanggal(g.tanggal) },
            { key: "j", header: "Kegiatan", cell: (g) => <div><p className="font-semibold">{KEGIATAN[g.jenis]} — {g.topik}</p><p className="text-xs text-muted">{g.unit_nama} · {g.pendidik_nama} · {g.durasi_menit} mnt</p></div> },
            { key: "p", header: "Peserta", hideOnMobile: true, cell: (g) => g.peserta.map((x) => x.nama).join(", ") },
            ...(kelola ? [{ key: "a", header: "", cell: (g: Kegiatan) => <Button size="sm" variant="danger-ghost" onClick={async () => { if (await confirm({ title: "Hapus kegiatan?", tone: "danger" })) await jalankan(aksi, { method: "delete", path: `/pendidikan/kegiatan/${g.id}` }, "Kegiatan dihapus"); }}>Hapus</Button> }] : []),
          ]}
          rows={list.data?.data}
          rowKey={(g) => g.id}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={() => list.refetch()}
          empty={<EmptyState icon={<BookOpen />} title="Belum ada kegiatan pada periode ini" />}
        />
        <Pagination meta={list.data?.meta} onPageChange={(pg) => setP({ g_page: String(pg) })} className="p-4" />
      </Card>
      <Modal onSubmit={simpan} open={Boolean(f)} onOpenChange={(o) => !o && setF(null)} size="lg" title="Rekam kegiatan pendidikan klinik" footer={<><Button variant="ghost" onClick={() => setF(null)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Simpan</Button></>}>
        {f && (
          <FormGrid cols={2}>
            <Field label="Unit" required><Select value={f.unit_id} onChange={(e) => setF({ ...f, unit_id: e.target.value })} placeholder="Pilih" options={(units.data ?? []).map((u) => ({ value: String(u.value), label: u.label }))} /></Field>
            <Field label="Tanggal" required><Input type="date" max={toInputDate()} value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value })} /></Field>
            <Field label="Jenis" required><Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value })} options={opsiDari(KEGIATAN)} /></Field>
            <Field label="Durasi (menit)" required><Input type="number" min={5} max={1440} value={f.durasi_menit} onChange={(e) => setF({ ...f, durasi_menit: e.target.value })} /></Field>
            <Field label="Topik" required className="sm:col-span-2"><Input value={f.topik} maxLength={255} onChange={(e) => setF({ ...f, topik: e.target.value })} /></Field>
            {kelola && <Field label="Pendidik (kosong = akun Anda)" className="sm:col-span-2"><Combobox<number> endpoint="/master/nakes/options" value={f.pendidik_nakes_id} onChange={(v) => setF({ ...f, pendidik_nakes_id: v })} placeholder="Cari pendidik klinis" /></Field>}
            <Field label="Tambah peserta" className="sm:col-span-2"><Combobox<number> endpoint="/pendidikan/peserta-options" value={null} onChange={(v, o) => { if (v && !f.peserta.some((x) => x.id === v)) setF({ ...f, peserta: [...f.peserta, { id: v, label: o?.label ?? String(v) }] }); }} placeholder="Cari peserta aktif" /></Field>
            <div className="flex flex-wrap gap-2 sm:col-span-2">{f.peserta.map((x) => <Checkbox key={x.id} label={x.label} checked onChange={() => setF({ ...f, peserta: f.peserta.filter((y) => y.id !== x.id) })} />)}</div>
            <Field label="Catatan" className="sm:col-span-2"><Textarea rows={2} maxLength={1000} value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} /></Field>
          </FormGrid>
        )}
      </Modal>
    </div>
  );
}

function InstitusiTab() {
  const list = useQuery({ queryKey: [K, "institusi"], queryFn: () => api.list<Institusi>("/pendidikan/institusi", { limit: 100 }) });
  const aksi = useAksi(K);
  type FI = { id: number | null; nama: string; jenis: string; no_perjanjian: string; perjanjian_berlaku_sampai: string; aktif: boolean };
  const [f, setF] = useState<FI | null>(null);
  const simpan = async () => {
    if (!f) return;
    if (!f.nama.trim()) return toast.error("Nama institusi wajib");
    const body = { nama: f.nama, jenis: f.jenis, no_perjanjian: f.no_perjanjian || null, perjanjian_berlaku_sampai: f.perjanjian_berlaku_sampai || null, aktif: f.aktif };
    if (await jalankan(aksi, f.id ? { method: "patch", path: `/pendidikan/institusi/${f.id}`, body } : { path: "/pendidikan/institusi", body }, "Institusi disimpan")) setF(null);
  };
  return (
    <div className="space-y-4 pt-4">
      <Card padded={false}>
        <CardHeader className="p-4 pb-0" title="Institusi pendidikan" actions={<Button icon={<Plus />} onClick={() => setF({ id: null, nama: "", jenis: "KEDOKTERAN", no_perjanjian: "", perjanjian_berlaku_sampai: "", aktif: true })}>Institusi</Button>} />
        <DataTable
          columns={[
            { key: "n", header: "Nama", cell: (i: Institusi) => <div><p className="font-semibold">{i.nama}</p><p className="text-xs text-muted">{JENIS_INST[i.jenis]}</p></div> },
            { key: "p", header: "Perjanjian kerja sama", cell: (i) => `${i.no_perjanjian ?? "-"}${i.perjanjian_berlaku_sampai ? ` · s.d. ${tanggal(i.perjanjian_berlaku_sampai)}` : ""}` },
            { key: "a", header: "Status", cell: (i) => <Badge tone={i.aktif ? "success" : "neutral"}>{i.aktif ? "Aktif" : "Nonaktif"}</Badge> },
          ]}
          rows={list.data?.data}
          rowKey={(i) => i.id}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={() => list.refetch()}
          onRowClick={(i) => setF({ id: i.id, nama: i.nama, jenis: i.jenis, no_perjanjian: i.no_perjanjian ?? "", perjanjian_berlaku_sampai: i.perjanjian_berlaku_sampai?.slice(0, 10) ?? "", aktif: Boolean(i.aktif) })}
          empty={<EmptyState icon={<Building2 />} title="Belum ada institusi" />}
        />
      </Card>
      <Modal onSubmit={simpan} open={Boolean(f)} onOpenChange={(o) => !o && setF(null)} title={f?.id ? "Ubah institusi" : "Institusi baru"} footer={<><Button variant="ghost" onClick={() => setF(null)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Simpan</Button></>}>
        {f && (
          <FormGrid cols={2}>
            <Field label="Nama" required className="sm:col-span-2"><Input value={f.nama} maxLength={150} onChange={(e) => setF({ ...f, nama: e.target.value })} /></Field>
            <Field label="Jenis" required><Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value })} options={opsiDari(JENIS_INST)} /></Field>
            <Field label="No. perjanjian"><Input value={f.no_perjanjian} maxLength={80} onChange={(e) => setF({ ...f, no_perjanjian: e.target.value })} /></Field>
            <Field label="Berlaku sampai"><Input type="date" value={f.perjanjian_berlaku_sampai} onChange={(e) => setF({ ...f, perjanjian_berlaku_sampai: e.target.value })} /></Field>
            <div className="flex items-end pb-2"><Checkbox label="Aktif" checked={f.aktif} onChange={(e) => setF({ ...f, aktif: e.target.checked })} /></div>
          </FormGrid>
        )}
      </Modal>
    </div>
  );
}

export function PendidikanPage() {
  const { can } = useAuth();
  const kelola = can("pendidikan.kelola");
  const lihat = can("pendidikan.lihat", "pendidikan.kelola");
  const verif = can("pendidikan.verifikasi");
  const logbook = can("pendidikan.logbook");
  const awal = logbook ? "saya" : verif && !lihat ? "verifikasi" : "peserta";
  const [t, setT] = useUrlState({ tab: awal });
  return (
    <div className="space-y-4">
      <PageHeader title="Pendidikan Klinik" description="Rekam kegiatan peserta didik (logbook kasus/tindakan + verifikasi supervisor) & rekam kegiatan pendidikan klinik (Permenkes 6/2026 Ps. 30)." />
      <Tabs
        value={t.tab}
        onValueChange={(tab) => setT({ tab })}
        items={[
          { value: "saya", label: "Logbook saya", icon: <NotebookPen />, hidden: !logbook },
          { value: "verifikasi", label: "Verifikasi", icon: <CheckCircle2 />, hidden: !verif },
          { value: "peserta", label: "Peserta didik", icon: <GraduationCap />, hidden: !lihat && !verif },
          { value: "rotasi", label: "Rotasi", icon: <Route />, hidden: !lihat },
          { value: "kegiatan", label: "Kegiatan pendidikan", icon: <BookOpen /> },
          { value: "institusi", label: "Institusi", icon: <Building2 />, hidden: !kelola },
        ]}
      >
        <TabPanel value="saya">{logbook ? <SayaTab /> : null}</TabPanel>
        <TabPanel value="verifikasi">{verif ? <VerifikasiTab /> : null}</TabPanel>
        <TabPanel value="peserta">{lihat || verif ? <PesertaTab kelola={kelola} /> : null}</TabPanel>
        <TabPanel value="rotasi">{lihat ? <RotasiTab kelola={kelola} /> : null}</TabPanel>
        <TabPanel value="kegiatan"><KegiatanTab boleh={kelola || verif} kelola={kelola} /></TabPanel>
        <TabPanel value="institusi">{kelola ? <InstitusiTab /> : null}</TabPanel>
      </Tabs>
    </div>
  );
}
