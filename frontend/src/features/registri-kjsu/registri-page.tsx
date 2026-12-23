"use client";

/**
 * WORKLIST REGISTRI KJSU (N1-13) — kandidat otomatis dari diagnosis ICD-10 (kanker, stroke, jantung,
 * uronefrologi), dilengkapi Registrar lalu diverifikasi Verifikator (SE Dirjen Yankes HK.02.02/D/46830/2024).
 * Tenggat: data lengkap paling lambat 14 hari kerja setelah kunjungan. Ekspor bulanan untuk RS pengampu.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Download, Plus, ScanSearch } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { api } from "@/lib/api";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Combobox } from "@/components/ui/combobox";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { STATUS_TONE, useOpsiRegistri, useRegistriMutation, useWorklist, type JenisRegistri, type KasusRow } from "./api";

const bulanIni = () => `${toInputDate().slice(0, 7)}-01`;

function KasusBaru({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { data: o } = useOpsiRegistri();
  const [f, setF] = useState<{ kunjungan_id: string; jenis: JenisRegistri; icd10_kode: string | null }>({ kunjungan_id: "", jenis: "KANKER", icd10_kode: null });
  const [err, setErr] = useState<Record<string, string>>({});
  const buat = useRegistriMutation((b: { kunjungan_id: number; jenis: JenisRegistri; icd10_kode: string }) => api.post<{ id: number }>("/registri-kjsu", b));
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!Number(f.kunjungan_id)) e.kunjungan_id = "Isi ID kunjungan";
    if (!f.icd10_kode) e.icd10_kode = "Pilih kode ICD-10";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      const r = await buat.mutateAsync({ kunjungan_id: Number(f.kunjungan_id), jenis: f.jenis, icd10_kode: f.icd10_kode! });
      router.push(`/registri-kjsu/${r.id}`);
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <Modal
      open
      onSubmit={simpan}
      onOpenChange={(x) => !x && onClose()}
      title="Kasus registri manual"
      description="Untuk diagnosis yang belum tertangkap otomatis. Kode ICD-10 harus masuk kriteria registri."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={buat.isPending}>
            Buat kasus
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Jenis registri" required>
          <Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value as JenisRegistri })} options={o ? Object.entries(o.jenis).map(([value, v]) => ({ value, label: v.label })) : []} />
        </Field>
        <Field label="ID kunjungan indeks" required error={err.kunjungan_id} hint="Nomor ID kunjungan (lihat detail kunjungan)">
          <Input inputMode="numeric" value={f.kunjungan_id} onChange={(e) => setF({ ...f, kunjungan_id: e.target.value.replace(/\D/g, "") })} />
        </Field>
        <Field label="Diagnosis ICD-10" required error={err.icd10_kode}>
          <Combobox<string> endpoint="/lookup/icd10" minChars={2} value={f.icd10_kode} onChange={(v) => setF({ ...f, icd10_kode: v ? String(v) : null })} placeholder="Cari kode / nama" />
        </Field>
      </div>
    </Modal>
  );
}

export function RegistriPage() {
  const { can } = useAuth();
  const router = useRouter();
  const { data: o } = useOpsiRegistri();
  const [s, set] = useUrlState({ jenis: "", status: "AKTIF", q: "", page: "1" });
  const { data, isLoading, error, refetch } = useWorklist({ jenis: s.jenis || undefined, status: s.status || undefined, q: s.q || undefined, page: Number(s.page) });
  const [baru, setBaru] = useState(false);
  const [ekspor, setEkspor] = useState({ jenis: "STROKE", dari: bulanIni(), sampai: toInputDate() });
  const pindai = useRegistriMutation(() => api.post<{ diagnosis: number; kandidat_baru: number }>("/registri-kjsu/pindai", { dari: bulanIni(), sampai: toInputDate() }));
  const rekap = data?.data.rekap ?? [];
  const jumlah = (st: string) => rekap.filter((r) => r.status === st && (!s.jenis || r.jenis === s.jenis)).reduce((a, r) => a + Number(r.jumlah), 0);

  const columns: Column<KasusRow>[] = [
    { key: "jenis", header: "Registri", cell: (r) => <Badge tone="info">{o?.jenis[r.jenis]?.label ?? r.jenis}</Badge> },
    { key: "pasien", header: "Pasien", cell: (r) => <div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm} · {r.jenis_kelamin}</p></div> },
    { key: "dx", header: "Diagnosis", cell: (r) => <span className="text-xs">{r.icd10_kode} {r.icd10_nama ?? ""}<br /><span className="text-muted">{tanggal(r.tanggal_diagnosis)} · {r.unit_nama}</span></span> },
    { key: "status", header: "Status", cell: (r) => <Badge tone={STATUS_TONE[r.status]}>{o?.status[r.status] ?? r.status}</Badge> },
    {
      key: "tenggat",
      header: "Tenggat",
      hideOnMobile: true,
      cell: (r) => (r.sisa_hari_kerja == null ? <span className="text-xs text-muted">-</span> : <Badge tone={r.sisa_hari_kerja < 0 ? "danger" : r.sisa_hari_kerja <= 3 ? "warning" : "neutral"}>{r.sisa_hari_kerja < 0 ? `Lewat ${-r.sisa_hari_kerja} hari kerja` : `${r.sisa_hari_kerja} hari kerja lagi`}</Badge>),
    },
  ];

  return (
    <>
      <PageHeader
        title="Registri KJSU"
        description="Kanker, jantung, stroke & uronefrologi — registrar melengkapi, verifikator (dokter) memverifikasi; kasus terverifikasi dikirim ke SATUSEHAT bila use case registri aktif."
        actions={
          <div className="flex flex-wrap gap-2">
            {can("registri.tulis") && (
              <Button variant="outline" icon={<ScanSearch />} loading={pindai.isPending} onClick={async () => { try { const r = await pindai.mutateAsync(undefined); toast.success(`${r.kandidat_baru} kandidat baru dari ${r.diagnosis} diagnosis bulan ini`); } catch (e) { toastGagal(e); } }}>
                Pindai bulan ini
              </Button>
            )}
            {can("registri.tulis") && <Button icon={<Plus />} onClick={() => setBaru(true)}>Kasus manual</Button>}
          </div>
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Kandidat" value={jumlah("KANDIDAT")} />
        <StatCard label="Draf registrar" value={jumlah("DRAF")} />
        <StatCard label="Menunggu verifikasi" value={jumlah("DIAJUKAN")} />
        <StatCard label="Terverifikasi" value={jumlah("TERVERIFIKASI")} />
      </div>
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="Nama / No. RM / ICD-10" />
          <Select className="w-44" aria-label="Jenis" value={s.jenis} onChange={(e) => set({ jenis: e.target.value, page: "1" })} options={[{ value: "", label: "Semua registri" }, ...(o ? Object.entries(o.jenis).map(([value, v]) => ({ value, label: v.label })) : [])]} />
          <Select className="w-52" aria-label="Status" value={s.status} onChange={(e) => set({ status: e.target.value, page: "1" })} options={[{ value: "AKTIF", label: "Perlu tindakan" }, { value: "SEMUA", label: "Semua status" }, ...(o ? Object.entries(o.status).map(([value, label]) => ({ value, label })) : [])]} />
        </div>
        <DataTable columns={columns} rows={data?.data.rows} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} onRowClick={(r) => router.push(`/registri-kjsu/${r.id}`)} empty="Tidak ada kasus registri" />
        <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
      </Card>
      {can("registri.ekspor") && (
        <Card className="mt-5">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Laporan bulanan ke RS pengampu">
              <Select value={ekspor.jenis} onChange={(e) => setEkspor({ ...ekspor, jenis: e.target.value })} options={o ? Object.entries(o.jenis).map(([value, v]) => ({ value, label: `${v.label} — ${v.pengampu}` })) : []} />
            </Field>
            <Field label="Diagnosis dari"><Input type="date" value={ekspor.dari} max={ekspor.sampai} onChange={(e) => setEkspor({ ...ekspor, dari: e.target.value })} /></Field>
            <Field label="Sampai"><Input type="date" value={ekspor.sampai} min={ekspor.dari} onChange={(e) => setEkspor({ ...ekspor, sampai: e.target.value })} /></Field>
            <a href={`/api/v1/registri-kjsu/ekspor?jenis=${ekspor.jenis}&dari=${ekspor.dari}&sampai=${ekspor.sampai}&format=xlsx`} className="inline-flex h-10 items-center gap-2 rounded-xl border border-border px-4 text-sm font-semibold hover:bg-primary-soft">
              <Download className="size-4" /> Unduh Excel
            </a>
          </div>
        </Card>
      )}
      {baru && <KasusBaru onClose={() => setBaru(false)} />}
    </>
  );
}
