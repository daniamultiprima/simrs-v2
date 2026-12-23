"use client";

/**
 * PENCEGAHAN KECURANGAN JKN — TIM PK INTERNAL RS (ANALISIS-GAP-2026-NOV N2-07; Permenkes 36/2015 jo. 16/2019).
 * Analitik pola (indikator, bukan bukti) · register kasus dugaan & tindak lanjut · laporan tahunan.
 * Seluruh halaman hanya untuk pemegang izin `klaim.fraud`.
 */
import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Plus, ShieldAlert } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { downloadFromApi } from "@/lib/download";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggalJam, tanggalSingkat } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader, StatCard } from "@/components/ui/card";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { SearchInput } from "@/components/ui/search-input";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { Drawer, Modal } from "@/components/ui/modal";
import { Combobox } from "@/components/ui/combobox";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { UangInput } from "@/components/ui/standar-input";
import { hariIni } from "@/features/bpjs/api";
import { STATUS_KASUS, useRefFraud, type RefFraud } from "./api-lanjut";

type Kelompok = { id: number | null; nama: string; n: number; sev3: number; proporsi_sev3: number; z: number; menonjol: boolean; rerata_tarif: number; rerata_los?: number | null; upcoding?: number };
type Analitik = {
  periode: { dari: string; sampai: string };
  pengaturan: { min_klaim: number; ambang_z: number; readmisi_hari: number; fragmentasi_hari: number; cppt_min_karakter: number };
  ringkas: Record<string, number>;
  dpjp: { rerata_rs: number; rows: Kelompok[] };
  koder: { rerata_rs: number; rows: Kelompok[] };
  upcoding: { kunjungan_id: number; no_registrasi: string; no_rm: string; kode_grup: string; severity: string; tarif_klaim: number; koder_id: number | null; koder_nama: string | null; diagnosis_tambahan: string[]; diagnosis_rme: string[] }[];
  readmisi: { kunjungan_id: number; no_registrasi: string; no_rm: string; sebelum_no_registrasi: string; jeda_hari: number; dx: string | null; dx_sebelum: string | null; diagnosis_sama: boolean; dpjp_nama: string | null }[];
  fragmentasi: { rj: { pasien_id: number; no_rm: string; unit_nama: string; n: number; kunjungan: string }[]; ri: { kunjungan_id: number; no_registrasi: string; no_rm: string; sebelum_no_registrasi: string; jeda_jam: number }[] };
  cppt_identik: { penulis_id: number; penulis_nama: string | null; profesi: string; n_catatan: number; n_pasien: number; kunjungan: string; cuplikan: string }[];
};
type Kasus = {
  id: number; no_kasus: string; tgl_temuan: string; sumber: string; jenis: string; kunjungan_id: number | null; terlapor_tipe: string; terlapor_nakes_id: number | null; terlapor_pengguna_id: number | null; terlapor_unit_id: number | null;
  terlapor_nakes_nama: string | null; terlapor_pengguna_nama: string | null; terlapor_unit_nama: string | null; uraian: string; nilai_potensi: number | null; status: string; kesimpulan: string | null; rekomendasi: string | null; nilai_pengembalian: number | null;
  no_registrasi: string | null; no_rm: string | null; pembuat_nama: string | null;
};
type KasusDetail = Kasus & { tindak_lanjut: { id: number; tanggal: string; tindakan: string; catatan: string; pengguna_nama: string | null; created_at: string }[] };
type Draf = { jenis: string; uraian: string; terlapor_tipe: string; terlapor_nakes_id?: number | null; terlapor_pengguna_id?: number | null; kunjungan_id?: number | null; nilai_potensi?: number | null; indikator?: Record<string, unknown>; label?: string };

const persen = (x: number) => `${angka(x * 100, 1)}%`;
const awal = () => {
  const d = new Date();
  d.setMonth(d.getMonth() - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
};

export function FraudPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "analitik", dari: awal(), sampai: hariIni(), status: "", jenis: "", q: "", page: "1", tahun: String(new Date().getFullYear()), id: "" });
  const [draf, setDraf] = useState<Draf | null>(null);
  if (!can("klaim.fraud")) return <EmptyState icon={<ShieldAlert />} title="Khusus Tim Pencegahan Kecurangan JKN" description="Halaman ini hanya untuk pemegang izin klaim.fraud (Permenkes 16/2019)." />;
  return (
    <>
      <PageHeader title="Pencegahan Kecurangan JKN" description="Deteksi dini pola klaim berisiko, register kasus dugaan, tindak lanjut, dan laporan Tim PK (Permenkes 36/2015 jo. 16/2019)." breadcrumb="Rekam Medis & Klaim" actions={<Button icon={<Plus />} onClick={() => setDraf({ jenis: "", uraian: "", terlapor_tipe: "TIDAK_DIKETAHUI" })}>Kasus baru</Button>} />
      <Tabs value={s.tab} onValueChange={(tab) => setS({ tab })} items={[{ value: "analitik", label: "Analitik pola" }, { value: "kasus", label: "Register kasus" }, { value: "laporan", label: "Laporan" }]}>
        <TabPanel value="analitik" className="pt-4"><AnalitikTab dari={s.dari} sampai={s.sampai} setS={setS} onKasus={setDraf} /></TabPanel>
        <TabPanel value="kasus" className="pt-4"><KasusTab s={s} setS={setS} /></TabPanel>
        <TabPanel value="laporan" className="pt-4"><LaporanTab tahun={Number(s.tahun)} setTahun={(t) => setS({ tahun: String(t) })} /></TabPanel>
      </Tabs>
      {draf && <BuatKasus draf={draf} onClose={() => setDraf(null)} onDibuat={(id) => setS({ tab: "kasus", id: String(id) })} />}
      {s.id && <DetailKasus id={Number(s.id)} onClose={() => setS({ id: "" })} />}
    </>
  );
}

function AnalitikTab({ dari, sampai, setS, onKasus }: { dari: string; sampai: string; setS: (p: Record<string, string>) => void; onKasus: (d: Draf) => void }) {
  const q = useQuery({ queryKey: ["klaim", "fraud", "analitik", dari, sampai], queryFn: () => api.get<Analitik>("/klaim/fraud/analitik", { dari, sampai }), enabled: Boolean(dari && sampai && dari <= sampai) });
  const d = q.data;
  const kolomKelompok = (tipe: "DPJP" | "KODER") => [
    { key: "nama", header: tipe === "DPJP" ? "DPJP" : "Koder", cell: (r: Kelompok) => <span className="font-semibold">{r.nama}</span> },
    { key: "n", header: "Klaim", cell: (r: Kelompok) => angka(r.n), align: "right" as const },
    { key: "sev3", header: "Severity III", cell: (r: Kelompok) => `${angka(r.sev3)} (${persen(r.proporsi_sev3)})`, align: "right" as const },
    { key: "z", header: "z", cell: (r: Kelompok) => <span className="tabular">{angka(r.z, 2)}</span>, align: "right" as const },
    ...(tipe === "KODER" ? [{ key: "up", header: "Dx tambahan", cell: (r: Kelompok) => angka(r.upcoding ?? 0), align: "right" as const }] : [{ key: "los", header: "Rerata LOS", cell: (r: Kelompok) => (r.rerata_los == null ? "-" : `${r.rerata_los} hari`), align: "right" as const, hideOnMobile: true }]),
    { key: "tarif", header: "Rerata tarif", cell: (r: Kelompok) => rupiah(r.rerata_tarif), align: "right" as const, hideOnMobile: true },
    {
      key: "aksi",
      header: "",
      cell: (r: Kelompok) =>
        r.menonjol ? (
          <Button size="xs" variant="outline" onClick={(e) => { e.stopPropagation(); onKasus({ jenis: "UPCODING", terlapor_tipe: tipe, ...(tipe === "DPJP" ? { terlapor_nakes_id: r.id } : { terlapor_pengguna_id: r.id }), label: r.nama, uraian: `Proporsi severity III ${persen(r.proporsi_sev3)} (${r.sev3}/${r.n}) jauh di atas rerata RS (z = ${r.z}) periode ${dari} s.d. ${sampai}.`, indikator: { analitik: "severity_iii", periode: { dari, sampai }, n: r.n, sev3: r.sev3, z: r.z } }); }}>Buat kasus</Button>
        ) : null,
    },
  ];
  return (
    <div className="space-y-4">
      <Alert tone="warning" title="Indikator, bukan bukti">Pola di bawah perlu dikonfirmasi lewat audit medis/koding sebelum disimpulkan sebagai kecurangan. Data pasien ditampilkan minimal (No. RM & No. registrasi).</Alert>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Pulang dari"><Input type="date" value={dari} max={sampai} onChange={(e) => setS({ dari: e.target.value })} /></Field>
        <Field label="Sampai"><Input type="date" value={sampai} max={hariIni()} onChange={(e) => setS({ sampai: e.target.value })} /></Field>
      </div>
      {q.isLoading && <Spinner />}
      {q.error && <ErrorState message={errorMessage(q.error)} onRetry={q.refetch} />}
      {d && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="DPJP / koder menonjol" value={`${d.ringkas.dpjp_menonjol} / ${d.ringkas.koder_menonjol}`} hint={`z ≥ ${d.pengaturan.ambang_z}, min ${d.pengaturan.min_klaim} klaim`} tone={d.ringkas.dpjp_menonjol + d.ringkas.koder_menonjol ? "warning" : "success"} />
            <StatCard label="Dx ditambah koder (sev II–III)" value={angka(d.ringkas.upcoding)} tone={d.ringkas.upcoding ? "warning" : "success"} />
            <StatCard label={`Readmisi ≤ ${d.pengaturan.readmisi_hari} hari`} value={angka(d.ringkas.readmisi)} hint={`${d.ringkas.readmisi_diagnosis_sama} diagnosis sama`} tone={d.ringkas.readmisi_diagnosis_sama ? "warning" : "info"} />
            <StatCard label="Fragmentasi / CPPT identik" value={`${d.ringkas.fragmentasi_rj + d.ringkas.fragmentasi_ri} / ${d.ringkas.cppt_identik}`} tone={d.ringkas.cppt_identik ? "danger" : "info"} />
          </div>
          <Card padded={false}><div className="p-4"><CardHeader title="Severity III per DPJP" description={`Rerata RS ${persen(d.dpjp.rerata_rs)}`} /></div><DataTable<Kelompok> rows={d.dpjp.rows} rowKey={(r) => `d${r.id}`} rowClassName={(r) => (r.menonjol ? "bg-warning-soft" : undefined)} columns={kolomKelompok("DPJP")} /></Card>
          <Card padded={false}><div className="p-4"><CardHeader title="Severity III per koder" description={`Rerata RS ${persen(d.koder.rerata_rs)}`} /></div><DataTable<Kelompok> rows={d.koder.rows} rowKey={(r) => `k${r.id}`} rowClassName={(r) => (r.menonjol ? "bg-warning-soft" : undefined)} columns={kolomKelompok("KODER")} /></Card>
          <Card padded={false}>
            <div className="p-4"><CardHeader title="Diagnosis ditambahkan koder (tidak ada di RME)" description="Klaim severity II–III — periksa dukungan rekam medis." /></div>
            <DataTable
              rows={d.upcoding}
              rowKey={(r) => r.kunjungan_id}
              columns={[
                { key: "reg", header: "Kunjungan", cell: (r) => <Link href={`/klaim/${r.kunjungan_id}`} className="font-semibold hover:underline">{r.no_registrasi}</Link> },
                { key: "grup", header: "Grup", cell: (r) => `${r.kode_grup} (${r.severity})` },
                { key: "tambah", header: "Dx tambahan", cell: (r) => r.diagnosis_tambahan.join(", ") },
                { key: "koder", header: "Koder", cell: (r) => r.koder_nama ?? "-", hideOnMobile: true },
                { key: "aksi", header: "", cell: (r) => <Button size="xs" variant="outline" onClick={() => onKasus({ jenis: "UPCODING", terlapor_tipe: r.koder_id ? "KODER" : "TIDAK_DIKETAHUI", terlapor_pengguna_id: r.koder_id, label: r.koder_nama ?? undefined, kunjungan_id: r.kunjungan_id, uraian: `Diagnosis ${r.diagnosis_tambahan.join(", ")} ditambahkan pada koding klaim (${r.kode_grup}) tanpa tercatat di RME (${r.diagnosis_rme.join(", ") || "-"}).`, indikator: { analitik: "dx_tambahan", tambahan: r.diagnosis_tambahan, rme: r.diagnosis_rme } })}>Buat kasus</Button> },
              ]}
            />
          </Card>
          <Card padded={false}>
            <div className="p-4"><CardHeader title={`Readmisi rawat inap ≤ ${d.pengaturan.readmisi_hari} hari`} /></div>
            <DataTable
              rows={d.readmisi}
              rowKey={(r) => `${r.kunjungan_id}-${r.sebelum_no_registrasi}`}
              rowClassName={(r) => (r.diagnosis_sama ? "bg-warning-soft" : undefined)}
              columns={[
                { key: "reg", header: "Kunjungan", cell: (r) => <Link href={`/klaim/${r.kunjungan_id}`} className="font-semibold hover:underline">{r.no_registrasi}</Link> },
                { key: "sbl", header: "Sebelumnya", cell: (r) => r.sebelum_no_registrasi },
                { key: "jeda", header: "Jeda", cell: (r) => `${r.jeda_hari} hari` },
                { key: "dx", header: "Dx (sebelum → kini)", cell: (r) => `${r.dx_sebelum ?? "-"} → ${r.dx ?? "-"}${r.diagnosis_sama ? " · sama" : ""}` },
                { key: "aksi", header: "", cell: (r) => (r.diagnosis_sama ? <Button size="xs" variant="outline" onClick={() => onKasus({ jenis: "READMISI", terlapor_tipe: "TIDAK_DIKETAHUI", kunjungan_id: r.kunjungan_id, uraian: `Readmisi ${r.jeda_hari} hari setelah ${r.sebelum_no_registrasi} dengan diagnosis kategori sama (${r.dx_sebelum} → ${r.dx}).`, indikator: { analitik: "readmisi", ...r } })}>Buat kasus</Button> : null) },
              ]}
            />
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card padded={false}>
              <div className="p-4"><CardHeader title={`Fragmentasi RJ (poli sama ≤ ${d.pengaturan.fragmentasi_hari} hari)`} /></div>
              <DataTable rows={d.fragmentasi.rj} rowKey={(r) => `${r.pasien_id}-${r.unit_nama}`} columns={[{ key: "rm", header: "No. RM", cell: (r) => r.no_rm }, { key: "unit", header: "Unit", cell: (r) => r.unit_nama }, { key: "n", header: "Kunjungan", cell: (r) => <span title={r.kunjungan}>{r.n}</span> }]} />
            </Card>
            <Card padded={false}>
              <div className="p-4"><CardHeader title="Pulang–masuk lagi ≤ 24 jam (RI)" /></div>
              <DataTable rows={d.fragmentasi.ri} rowKey={(r) => r.kunjungan_id} columns={[{ key: "reg", header: "Kunjungan", cell: (r) => <Link href={`/klaim/${r.kunjungan_id}`} className="hover:underline">{r.no_registrasi}</Link> }, { key: "sbl", header: "Sebelumnya", cell: (r) => r.sebelum_no_registrasi }, { key: "jam", header: "Jeda", cell: (r) => `${r.jeda_jam} jam` }]} />
            </Card>
          </div>
          <Card padded={false}>
            <div className="p-4"><CardHeader title="CPPT tersalin identik" description={`Isi SOAP identik (≥ ${d.pengaturan.cppt_min_karakter} karakter) oleh penulis yang sama pada ≥ 2 pasien`} /></div>
            <DataTable
              rows={d.cppt_identik}
              rowKey={(r) => `${r.penulis_id}-${r.cuplikan}`}
              columns={[
                { key: "penulis", header: "Penulis", cell: (r) => <div><p className="font-semibold">{r.penulis_nama ?? "-"}</p><p className="text-xs text-muted">{r.profesi}</p></div> },
                { key: "n", header: "Catatan / pasien", cell: (r) => `${r.n_catatan} / ${r.n_pasien}` },
                { key: "isi", header: "Cuplikan", cell: (r) => <span className="line-clamp-2 text-xs">{r.cuplikan}</span>, hideOnMobile: true },
                { key: "aksi", header: "", cell: (r) => <Button size="xs" variant="outline" onClick={() => onKasus({ jenis: "CLONING", terlapor_tipe: "PETUGAS_LAIN", uraian: `CPPT identik oleh ${r.penulis_nama ?? "-"} (${r.profesi}) pada ${r.n_pasien} pasien: ${r.kunjungan}.`, indikator: { analitik: "cppt_identik", penulis_id: r.penulis_id, n_catatan: r.n_catatan, n_pasien: r.n_pasien } })}>Buat kasus</Button> },
              ]}
            />
          </Card>
        </>
      )}
    </div>
  );
}

function KasusTab({ s, setS }: { s: Record<string, string>; setS: (p: Record<string, string>) => void }) {
  const ref = useRefFraud();
  const q = useQuery({
    queryKey: ["klaim", "fraud", "kasus", s.status, s.jenis, s.q, s.page],
    queryFn: () => api.list<Kasus>("/klaim/fraud/kasus", { status: s.status || undefined, jenis: s.jenis || undefined, q: s.q || undefined, page: Number(s.page) }),
  });
  const labelJenis = (k: string) => ref.data?.jenis.find((j) => j.kode === k)?.label ?? k;
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
        <SearchInput value={s.q} onChange={(x) => setS({ q: x, page: "1" })} placeholder="No. kasus, uraian, No. registrasi" />
        <Select className="w-44" value={s.status} onChange={(e) => setS({ status: e.target.value, page: "1" })} options={[{ value: "", label: "Semua status" }, ...Object.entries(STATUS_KASUS).map(([value, v]) => ({ value, label: v.label }))]} />
        <Select className="w-64" value={s.jenis} onChange={(e) => setS({ jenis: e.target.value, page: "1" })} options={[{ value: "", label: "Semua jenis" }, ...(ref.data?.jenis.map((j) => ({ value: j.kode, label: j.label })) ?? [])]} />
      </div>
      <DataTable<Kasus>
        rows={q.data?.data}
        loading={q.isLoading}
        error={q.error ? errorMessage(q.error) : null}
        onRetry={q.refetch}
        rowKey={(r) => r.id}
        onRowClick={(r) => setS({ id: String(r.id) })}
        columns={[
          { key: "no", header: "No. kasus", cell: (r) => <div><p className="tabular font-semibold">{r.no_kasus}</p><p className="text-xs text-muted">{tanggalSingkat(r.tgl_temuan)}</p></div> },
          { key: "jenis", header: "Jenis", cell: (r) => <span className="text-xs">{labelJenis(r.jenis)}</span> },
          { key: "terlapor", header: "Terlapor", cell: (r) => r.terlapor_nakes_nama ?? r.terlapor_pengguna_nama ?? r.terlapor_unit_nama ?? "-", hideOnMobile: true },
          { key: "potensi", header: "Potensi", cell: (r) => (r.nilai_potensi == null ? "-" : rupiah(r.nilai_potensi)), align: "right", hideOnMobile: true },
          { key: "status", header: "Status", cell: (r) => <Badge tone={STATUS_KASUS[r.status]?.tone ?? "neutral"} dot>{STATUS_KASUS[r.status]?.label ?? r.status}</Badge> },
        ]}
      />
      <Pagination meta={q.data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border" />
    </Card>
  );
}

function PilihTerlapor({ tipe, v, set, label }: { tipe: string; v: Draf; set: (d: Draf) => void; label?: string }) {
  if (tipe === "DPJP") return <Combobox<number> endpoint="/klaim/fraud/opsi/dpjp" value={v.terlapor_nakes_id ?? null} initialLabel={label} onChange={(x) => set({ ...v, terlapor_nakes_id: x })} placeholder="Cari DPJP" />;
  if (tipe === "KODER") return <Combobox<number> endpoint="/klaim/fraud/opsi/koder" value={v.terlapor_pengguna_id ?? null} initialLabel={label} onChange={(x) => set({ ...v, terlapor_pengguna_id: x })} placeholder="Cari koder" />;
  return null;
}

function BuatKasus({ draf, onClose, onDibuat }: { draf: Draf; onClose: () => void; onDibuat: (id: number) => void }) {
  const ref = useRefFraud();
  const qc = useQueryClient();
  const [v, setV] = useState<Draf & { tgl_temuan: string; sumber: string; terlapor_unit_id?: number | null }>({ ...draf, tgl_temuan: hariIni(), sumber: draf.indikator ? "ANALITIK" : "PENGADUAN" });
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!v.jenis) e.jenis = "Pilih jenis kecurangan";
    if (v.uraian.trim().length < 10) e.uraian = "Uraian minimal 10 karakter";
    if (v.terlapor_tipe === "DPJP" && !v.terlapor_nakes_id) e.terlapor_nakes_id = "Pilih DPJP terlapor";
    if (v.terlapor_tipe === "KODER" && !v.terlapor_pengguna_id) e.terlapor_pengguna_id = "Pilih koder terlapor";
    if (v.terlapor_tipe === "UNIT" && !v.terlapor_unit_id) e.terlapor_unit_id = "Pilih unit terlapor";
    if (Object.keys(e).length) return setErr(e);
    setBusy(true);
    setErr({});
    try {
      const r = await api.post<KasusDetail>("/klaim/fraud/kasus", {
        tgl_temuan: v.tgl_temuan, sumber: v.sumber, jenis: v.jenis, uraian: v.uraian.trim(), terlapor_tipe: v.terlapor_tipe, kunjungan_id: v.kunjungan_id ?? null,
        terlapor_nakes_id: v.terlapor_tipe === "DPJP" ? v.terlapor_nakes_id : null, terlapor_pengguna_id: v.terlapor_tipe === "KODER" ? v.terlapor_pengguna_id : null, terlapor_unit_id: v.terlapor_tipe === "UNIT" ? v.terlapor_unit_id : null,
        nilai_potensi: v.nilai_potensi ?? null, indikator: v.indikator ?? null,
      });
      toast.success(`Kasus ${r.no_kasus} dicatat`);
      qc.invalidateQueries({ queryKey: ["klaim", "fraud"] });
      onClose();
      onDibuat(r.id);
    } catch (er) {
      toastGagal(er, { setFields: setErr });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="lg" title="Register kasus dugaan" onSubmit={simpan} footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" loading={busy}>Simpan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Tanggal temuan" required error={err.tgl_temuan}><Input type="date" max={hariIni()} value={v.tgl_temuan} onChange={(e) => setV({ ...v, tgl_temuan: e.target.value })} /></Field>
        <Field label="Sumber" required><Select value={v.sumber} onChange={(e) => setV({ ...v, sumber: e.target.value })} options={(ref.data?.sumber ?? []).map((x) => ({ value: x, label: x.replace("_", " ").toLowerCase() }))} /></Field>
        <Field label="Jenis kecurangan" required error={err.jenis} className="sm:col-span-2"><Select value={v.jenis} onChange={(e) => setV({ ...v, jenis: e.target.value })} options={[{ value: "", label: "Pilih" }, ...(ref.data?.jenis.map((j) => ({ value: j.kode, label: j.label })) ?? [])]} /></Field>
        <Field label="Terlapor"><Select value={v.terlapor_tipe} onChange={(e) => setV({ ...v, terlapor_tipe: e.target.value })} options={(ref.data?.terlapor ?? []).map((x) => ({ value: x, label: x.replace("_", " ").toLowerCase() }))} /></Field>
        {["DPJP", "KODER"].includes(v.terlapor_tipe) && <Field label={v.terlapor_tipe === "DPJP" ? "DPJP" : "Koder"} required error={err.terlapor_nakes_id ?? err.terlapor_pengguna_id}><PilihTerlapor tipe={v.terlapor_tipe} v={v} set={(d) => setV({ ...v, ...d })} label={draf.label} /></Field>}
        {v.terlapor_tipe === "UNIT" && <Field label="Unit" required error={err.terlapor_unit_id}><Combobox<number> endpoint="/klaim/fraud/opsi/unit" value={v.terlapor_unit_id ?? null} onChange={(x) => setV({ ...v, terlapor_unit_id: x })} placeholder="Cari unit" /></Field>}
        <Field label="Potensi kerugian (Rp)" error={err.nilai_potensi}><UangInput value={v.nilai_potensi ?? ""} onChange={(n) => setV({ ...v, nilai_potensi: n === "" ? null : n })} /></Field>
        <Field label="Uraian" required error={err.uraian} className="sm:col-span-2"><Textarea rows={4} maxLength={5000} value={v.uraian} onChange={(e) => setV({ ...v, uraian: e.target.value })} /></Field>
      </FormGrid>
      {v.kunjungan_id && <p className="mt-2 text-xs text-muted">Terkait kunjungan #{v.kunjungan_id}.</p>}
    </Modal>
  );
}

function DetailKasus({ id, onClose }: { id: number; onClose: () => void }) {
  const ref = useRefFraud();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["klaim", "fraud", "kasus", "detail", id], queryFn: () => api.get<KasusDetail>(`/klaim/fraud/kasus/${id}`) });
  const d = q.data;
  return (
    <Drawer open onOpenChange={(o) => !o && onClose()} title={d ? `Kasus ${d.no_kasus}` : "Kasus"} description={d ? ref.data?.jenis.find((j) => j.kode === d.jenis)?.label : undefined}>
      {q.isLoading && <Spinner />}
      {q.error && <ErrorState message={errorMessage(q.error)} onRetry={q.refetch} />}
      {d && ref.data && <IsiKasus key={`${d.id}-${d.status}-${d.tindak_lanjut.length}`} d={d} refData={ref.data} onSaved={() => qc.invalidateQueries({ queryKey: ["klaim", "fraud"] })} />}
    </Drawer>
  );
}

function IsiKasus({ d, refData, onSaved }: { d: KasusDetail; refData: RefFraud; onSaved: () => void }) {
  const [v, setV] = useState({ status: d.status, kesimpulan: d.kesimpulan ?? "", rekomendasi: d.rekomendasi ?? "", nilai_pengembalian: d.nilai_pengembalian as number | null });
  const [tl, setTl] = useState({ tanggal: hariIni(), tindakan: "KLARIFIKASI", catatan: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const tutup = d.status === "DITUTUP";
  const pilihanStatus = [d.status, ...(refData.transisi[d.status] ?? [])];
  const simpan = async () => {
    if (["TERBUKTI", "TIDAK_TERBUKTI"].includes(v.status) && !v.kesimpulan.trim()) return setErr({ kesimpulan: "Kesimpulan wajib sebelum kasus dinyatakan terbukti / tidak terbukti" });
    setBusy("simpan");
    setErr({});
    try {
      await api.patch(`/klaim/fraud/kasus/${d.id}`, { ...(v.status !== d.status ? { status: v.status } : {}), kesimpulan: v.kesimpulan.trim() || null, rekomendasi: v.rekomendasi.trim() || null, nilai_pengembalian: v.nilai_pengembalian });
      toast.success("Kasus diperbarui");
      onSaved();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    } finally {
      setBusy(null);
    }
  };
  const tambahTl = async () => {
    if (tl.catatan.trim().length < 5) return setErr({ catatan: "Catatan minimal 5 karakter" });
    setBusy("tl");
    setErr({});
    try {
      await api.post(`/klaim/fraud/kasus/${d.id}/tindak-lanjut`, { ...tl, catatan: tl.catatan.trim() });
      toast.success("Tindak lanjut dicatat");
      onSaved();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-5">
      <DescList
        cols={2}
        items={[
          { label: "Status", value: <Badge tone={STATUS_KASUS[d.status]?.tone ?? "neutral"}>{STATUS_KASUS[d.status]?.label ?? d.status}</Badge> },
          { label: "Tanggal temuan", value: tanggalSingkat(d.tgl_temuan) },
          { label: "Sumber", value: d.sumber.replace("_", " ").toLowerCase() },
          { label: "Terlapor", value: `${d.terlapor_tipe.replace("_", " ").toLowerCase()}${d.terlapor_nakes_nama ?? d.terlapor_pengguna_nama ?? d.terlapor_unit_nama ? ` — ${d.terlapor_nakes_nama ?? d.terlapor_pengguna_nama ?? d.terlapor_unit_nama}` : ""}` },
          { label: "Kunjungan", value: d.kunjungan_id ? <Link href={`/klaim/${d.kunjungan_id}`} className="hover:underline">{d.no_registrasi} ({d.no_rm})</Link> : "-" },
          { label: "Potensi kerugian", value: d.nilai_potensi == null ? "-" : rupiah(d.nilai_potensi) },
          { label: "Uraian", value: <span className="whitespace-pre-line">{d.uraian}</span> },
          { label: "Dicatat oleh", value: d.pembuat_nama ?? "-" },
        ]}
      />
      {!tutup && (
        <Card>
          <CardHeader title="Penanganan" />
          <FormGrid cols={2}>
            <Field label="Status"><Select value={v.status} onChange={(e) => setV({ ...v, status: e.target.value })} options={pilihanStatus.map((x) => ({ value: x, label: STATUS_KASUS[x]?.label ?? x }))} /></Field>
            <Field label="Nilai koreksi / pengembalian (Rp)" error={err.nilai_pengembalian}><UangInput value={v.nilai_pengembalian ?? ""} onChange={(n) => setV({ ...v, nilai_pengembalian: n === "" ? null : n })} /></Field>
            <Field label="Kesimpulan" error={err.kesimpulan} className="sm:col-span-2"><Textarea rows={3} maxLength={5000} value={v.kesimpulan} onChange={(e) => setV({ ...v, kesimpulan: e.target.value })} /></Field>
            <Field label="Rekomendasi kepada direktur" error={err.rekomendasi} className="sm:col-span-2"><Textarea rows={3} maxLength={5000} value={v.rekomendasi} onChange={(e) => setV({ ...v, rekomendasi: e.target.value })} /></Field>
          </FormGrid>
          <div className="mt-3 flex justify-end"><Button loading={busy === "simpan"} onClick={simpan}>Simpan</Button></div>
        </Card>
      )}
      {tutup && (d.kesimpulan || d.rekomendasi) && <DescList cols={1} items={[{ label: "Kesimpulan", value: d.kesimpulan ?? "-" }, { label: "Rekomendasi", value: d.rekomendasi ?? "-" }, { label: "Nilai pengembalian", value: d.nilai_pengembalian == null ? "-" : rupiah(d.nilai_pengembalian) }]} />}
      <Card>
        <CardHeader title="Tindak lanjut" />
        <ol className="mb-4 space-y-2 text-sm">
          {d.tindak_lanjut.map((t) => (
            <li key={t.id}><p className="font-semibold">{tanggalSingkat(t.tanggal)} · {t.tindakan.replace("_", " ").toLowerCase()}</p><p className="whitespace-pre-line">{t.catatan}</p><p className="text-xs text-muted">{t.pengguna_nama ?? "-"} · {tanggalJam(t.created_at)}</p></li>
          ))}
          {!d.tindak_lanjut.length && <li className="text-muted">Belum ada tindak lanjut.</li>}
        </ol>
        {!tutup && (
          <FormGrid cols={2}>
            <Field label="Tanggal" error={err.tanggal}><Input type="date" min={String(d.tgl_temuan).slice(0, 10)} max={hariIni()} value={tl.tanggal} onChange={(e) => setTl({ ...tl, tanggal: e.target.value })} /></Field>
            <Field label="Tindakan"><Select value={tl.tindakan} onChange={(e) => setTl({ ...tl, tindakan: e.target.value })} options={refData.tindakan.map((x) => ({ value: x, label: x.replace("_", " ").toLowerCase() }))} /></Field>
            <Field label="Catatan" error={err.catatan} className="sm:col-span-2"><Textarea rows={2} maxLength={5000} value={tl.catatan} onChange={(e) => setTl({ ...tl, catatan: e.target.value })} /></Field>
            <div className="sm:col-span-2 flex justify-end"><Button variant="outline" loading={busy === "tl"} onClick={tambahTl}>Tambah tindak lanjut</Button></div>
          </FormGrid>
        )}
      </Card>
    </div>
  );
}

type Laporan = { tahun: number; total: { n: number; terbukti: number; nilai_potensi: number; nilai_pengembalian: number; tindak_lanjut: number }; per_jenis: { jenis: string; label: string; n: number; dugaan: number; investigasi: number; terbukti: number; tidak_terbukti: number; ditutup: number; nilai_potensi: number; nilai_pengembalian: number }[]; per_bulan: { bulan: number; n: number }[] };
function LaporanTab({ tahun, setTahun }: { tahun: number; setTahun: (t: number) => void }) {
  const q = useQuery({ queryKey: ["klaim", "fraud", "laporan", tahun], queryFn: () => api.get<Laporan>("/klaim/fraud/laporan", { tahun }) });
  const ekspor = async () => {
    try {
      await downloadFromApi("/klaim/fraud/laporan", { tahun, format: "csv" }, `laporan-tim-pk-jkn-${tahun}.csv`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const tahunIni = new Date().getFullYear();
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Tahun"><Select className="w-32" value={String(tahun)} onChange={(e) => setTahun(Number(e.target.value))} options={Array.from({ length: 6 }, (_, i) => String(tahunIni - i)).map((x) => ({ value: x, label: x }))} /></Field>
        <Button variant="outline" icon={<Download />} onClick={ekspor}>Ekspor CSV</Button>
      </div>
      {q.isLoading && <Spinner />}
      {q.error && <ErrorState message={errorMessage(q.error)} onRetry={q.refetch} />}
      {q.data && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Kasus" value={angka(q.data.total.n)} hint={`${q.data.total.tindak_lanjut} tindak lanjut`} />
            <StatCard label="Terbukti" value={angka(q.data.total.terbukti)} tone={q.data.total.terbukti ? "danger" : "success"} />
            <StatCard label="Potensi kerugian" value={rupiah(q.data.total.nilai_potensi)} tone="warning" />
            <StatCard label="Dikoreksi / dikembalikan" value={rupiah(q.data.total.nilai_pengembalian)} tone="info" />
          </div>
          <Card padded={false}>
            <DataTable
              rows={q.data.per_jenis}
              rowKey={(r) => r.jenis}
              empty={<p className="p-6 text-center text-sm text-muted">Belum ada kasus pada tahun ini.</p>}
              columns={[
                { key: "jenis", header: "Jenis", cell: (r) => r.label },
                { key: "n", header: "Jumlah", cell: (r) => r.n, align: "right" },
                { key: "proses", header: "Dugaan / investigasi", cell: (r) => `${r.dugaan} / ${r.investigasi}`, align: "right", hideOnMobile: true },
                { key: "hasil", header: "Terbukti / tidak", cell: (r) => `${r.terbukti} / ${r.tidak_terbukti}`, align: "right" },
                { key: "pot", header: "Potensi", cell: (r) => rupiah(r.nilai_potensi), align: "right", hideOnMobile: true },
                { key: "kembali", header: "Pengembalian", cell: (r) => rupiah(r.nilai_pengembalian), align: "right", hideOnMobile: true },
              ]}
            />
          </Card>
          <Card>
            <CardHeader title="Kasus per bulan" />
            <div className="grid grid-cols-6 gap-2 sm:grid-cols-12">
              {q.data.per_bulan.map((b) => (
                <div key={b.bulan} className="rounded-lg bg-surface-2 p-2 text-center"><p className="text-xs text-muted">{b.bulan}</p><p className="tabular font-bold">{b.n}</p></div>
              ))}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
