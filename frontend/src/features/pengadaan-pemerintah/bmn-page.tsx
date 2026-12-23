"use client";

/**
 * BARANG MILIK NEGARA — data BMN per aset tetap & ekspor untuk SAKTI / SIMAK-BMN (N3-19).
 *
 *  - Data BMN: kode barang 10 digit + NUP + kondisi + lokasi/ruang per aset (register aset tetap akuntansi
 *    tidak diubah). Kondisi/ruang yang sudah punya riwayat diubah lewat MUTASI agar jejak DBR terjaga.
 *  - Ekspor: daftar aset (posisi per tanggal) & transaksi mutasi per periode, CSV/XLSX.
 *  - Impor: pemetaan BMN massal dari CSV/XLSX (semua baris valid atau tidak ada yang disimpan).
 *  - Kode transaksi SIMAK-BMN per jenis mutasi dapat diubah (nilai bawaan = asumsi).
 * SAKTI/SIMAK-BMN tidak menyediakan API untuk SIMRS — berkas diunggah manual ke aplikasi tsb.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, FileCheck2, FileUp, History, Plus, Save, Trash2 } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { downloadFromApi } from "@/lib/download";
import { rupiah, tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { AngkaInput, TanggalInput, UangInput } from "@/components/ui/standar-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Drawer } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { FileDropzone } from "@/components/media/file-dropzone";
import {
  BASE, JENIS_MUTASI, KELOMPOK_ASET, KONDISI, formatKodeBarang, ppKeys, usePPAction, usePPGet, usePPList,
  type AsetBmn, type DetailAsetBmn, type JenisMutasi, type KodeTransaksi, type Kondisi, type MutasiBmn,
} from "./api";

const KONDISI_OPSI = (Object.keys(KONDISI) as Kondisi[]).map((k) => ({ value: k, label: `${k} — ${KONDISI[k].label}` }));

export function BmnPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState("data");
  const bacaAset = can("aset.lihat", "aset.kelola", "akuntansi.lihat");
  return (
    <div className="space-y-5">
      <PageHeader
        title="Barang Milik Negara (SAKTI / SIMAK-BMN)"
        description="Lengkapi kode barang BMN, NUP, kondisi & lokasi aset tetap, catat mutasi, lalu ekspor berkas untuk diunggah ke SAKTI / SIMAK-BMN."
      />
      {!bacaAset ? (
        <Alert tone="warning" title="Butuh izin aset tetap">Halaman ini membaca register aset tetap — minta izin &quot;Aset tetap &amp; penyusutan (lihat)&quot; kepada administrator.</Alert>
      ) : (
        <Tabs
          value={tab}
          onValueChange={setTab}
          items={[
            { value: "data", label: "Data BMN aset" },
            { value: "ekspor", label: "Ekspor", icon: <Download /> },
            { value: "impor", label: "Impor pemetaan", icon: <FileUp />, hidden: !can("pengadaan_pemerintah.bmn") },
            { value: "kode", label: "Kode transaksi" },
          ]}
        >
          <TabPanel value="data">
            <DataTab />
          </TabPanel>
          <TabPanel value="ekspor">
            <EksporTab />
          </TabPanel>
          {can("pengadaan_pemerintah.bmn") && (
            <TabPanel value="impor">
              <ImporTab />
            </TabPanel>
          )}
          <TabPanel value="kode">
            <KodeTab />
          </TabPanel>
        </Tabs>
      )}
    </div>
  );
}

// =============================================================================
// Data BMN per aset
// =============================================================================
function DataTab() {
  const [q, setQ] = useState("");
  const [bmn, setBmn] = useState("");
  const [status, setStatus] = useState("AKTIF");
  const [page, setPage] = useState(1);
  const [buka, setBuka] = useState<number | null>(null);
  const list = usePPList<AsetBmn>("/bmn/aset", { q, bmn, status, page });
  const belum = (list.data?.meta as { belum_bmn?: number } | undefined)?.belum_bmn ?? 0;
  const columns: Column<AsetBmn>[] = [
    { key: "kode", header: "Aset", cell: (r) => <div className="min-w-0"><p className="font-mono text-xs">{r.aset_kode}</p><p className="[overflow-wrap:anywhere]">{r.nama}</p></div> },
    { key: "kelompok", header: "Kelompok", cell: (r) => KELOMPOK_ASET[r.kelompok] ?? r.kelompok, hideOnMobile: true },
    { key: "perolehan", header: "Perolehan", cell: (r) => <span className="text-sm">{tanggal(r.tanggal_perolehan)}<br />{rupiah(r.harga_perolehan)}</span>, hideOnMobile: true },
    { key: "bmn", header: "Kode barang / NUP", cell: (r) => (r.kode_barang ? <span className="font-mono text-xs">{r.kode_barang} / {r.nup}</span> : <Badge tone="warning">Belum diisi</Badge>) },
    { key: "kondisi", header: "Kondisi", cell: (r) => (r.kondisi ? <Badge tone={KONDISI[r.kondisi].tone}>{KONDISI[r.kondisi].label}</Badge> : "-") },
    { key: "ruang", header: "Lokasi", cell: (r) => [r.kode_lokasi, r.ruang].filter(Boolean).join(" · ") || "-", hideOnMobile: true },
    { key: "status", header: "Status", cell: (r) => <Badge tone={r.status === "AKTIF" ? "success" : "neutral"}>{r.status === "AKTIF" ? "Aktif" : `Dilepas ${tanggal(r.tanggal_pelepasan)}`}</Badge>, hideOnMobile: true },
  ];
  return (
    <Card>
      <CardHeader title="Register aset tetap" description={belum ? `${belum} aset pada filter ini belum punya data BMN.` : "Klik baris untuk mengisi data BMN & mutasi."} />
      <div className="mb-3 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Cari kode/nama aset, kode barang, no. seri..." />
        <Select value={bmn} onChange={(e) => { setBmn(e.target.value); setPage(1); }} options={[{ value: "", label: "Semua data BMN" }, { value: "belum", label: "Belum diisi" }, { value: "ada", label: "Sudah diisi" }]} />
        <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} options={[{ value: "", label: "Semua status" }, { value: "AKTIF", label: "Aktif" }, { value: "DILEPAS", label: "Dilepas" }]} />
      </div>
      <DataTable
        columns={columns}
        rows={list.data?.data}
        rowKey={(r) => r.aset_id}
        loading={list.isLoading}
        error={list.error ? (list.error as Error).message : null}
        onRetry={() => list.refetch()}
        onRowClick={(r) => setBuka(r.aset_id)}
        empty={<EmptyState title="Tidak ada aset" description="Aset tetap didaftarkan di Akuntansi → Aset Tetap." />}
      />
      <Pagination meta={list.data?.meta} onPageChange={setPage} className="mt-3" />
      <Drawer open={buka !== null} onOpenChange={(o) => !o && setBuka(null)} title="Data BMN aset" width="max-w-3xl">
        {buka !== null && <DetailAset key={buka} asetId={buka} />}
      </Drawer>
    </Card>
  );
}

function DetailAset({ asetId }: { asetId: number }) {
  const { can } = useAuth();
  const d = usePPGet<DetailAsetBmn>(`/bmn/aset/${asetId}`);
  if (d.isLoading) return <Spinner />;
  if (d.error || !d.data) return <ErrorState message="Gagal memuat aset" error={d.error} onRetry={() => d.refetch()} />;
  const a = d.data;
  const kelola = can("pengadaan_pemerintah.bmn");
  return (
    <div className="space-y-5">
      <div className="rounded-xl bg-surface-2 p-3 text-sm">
        <p className="font-semibold">{a.nama} <span className="font-mono text-xs text-subtle">({a.aset_kode})</span></p>
        <p className="text-muted">{KELOMPOK_ASET[a.kelompok] ?? a.kelompok} · perolehan {tanggal(a.tanggal_perolehan)} · {rupiah(a.harga_perolehan)}{a.unit_nama ? ` · ${a.unit_nama}` : ""}</p>
        {a.status === "DILEPAS" && <p className="text-danger">Dilepas/dihapus {tanggal(a.tanggal_pelepasan)}</p>}
      </div>
      {a.peringatan && <Alert tone="warning">{a.peringatan}</Alert>}
      <BmnForm key={`${a.bmn_id ?? "baru"}-${a.kode_barang ?? ""}-${a.nup ?? ""}-${a.kondisi ?? ""}-${a.ruang ?? ""}`} a={a} kelola={kelola} />
      <section className="space-y-2">
        <h3 className="flex items-center gap-2 font-semibold"><History className="size-4" /> Riwayat mutasi</h3>
        <MutasiList a={a} kelola={kelola} />
        {kelola && a.bmn_id && <MutasiForm a={a} />}
      </section>
    </div>
  );
}

function BmnForm({ a, kelola }: { a: DetailAsetBmn; kelola: boolean }) {
  const act = usePPAction();
  const confirm = useConfirm();
  const [f, setF] = useState({
    kode_barang: a.kode_barang ?? "",
    nup: (a.nup ?? "") as number | "",
    kondisi: (a.kondisi ?? "B") as Kondisi,
    kode_lokasi: a.kode_lokasi ?? "",
    ruang: a.ruang ?? a.aset_lokasi ?? "",
    merk_tipe: a.merk_tipe ?? "",
    keterangan: a.keterangan ?? "",
  });
  const [err, setErr] = useState<Record<string, string>>({});
  const adaRiwayat = a.mutasi.some((m) => !m.turunan && (m.jenis === "UBAH_KONDISI" || m.jenis === "PINDAH_LOKASI"));
  const kodeOk = formatKodeBarang(f.kode_barang);
  const saranNup = usePPGet<{ nup: number }>(`/bmn/nup-berikut?kode_barang=${encodeURIComponent(kodeOk ?? "")}`, Boolean(kodeOk) && kelola && f.nup === "");

  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!kodeOk) e.kode_barang = "Kode barang 10 digit, golongan 1–8 (mis. 3.05.01.04.001)";
    if (f.nup !== "" && (Number.isNaN(f.nup) || !Number.isInteger(f.nup) || f.nup < 1 || f.nup > 999999)) e.nup = "NUP 1–999999 (kosong = otomatis)";
    setErr(e);
    if (Object.keys(e).length) return;
    const body = {
      kode_barang: kodeOk,
      nup: f.nup === "" ? null : f.nup,
      ...(adaRiwayat ? {} : { kondisi: f.kondisi, kode_lokasi: f.kode_lokasi || null, ruang: f.ruang || null }),
      merk_tipe: f.merk_tipe || null,
      keterangan: f.keterangan || null,
    };
    try {
      const r = (await act.mutateAsync({ method: "put", path: `/bmn/aset/${a.aset_id}`, body })) as { peringatan?: string | null };
      toast.success("Data BMN disimpan");
      if (r?.peringatan) toast.warning(r.peringatan);
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  const hapus = async () => {
    if (!(await confirm({ title: "Hapus data BMN aset ini?", description: "Register aset tetap tidak terhapus.", tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await act.mutateAsync({ method: "delete", path: `/bmn/aset/${a.aset_id}` });
      toast.success("Data BMN dihapus");
    } catch (x) {
      toastGagal(x);
    }
  };
  return (
    <section className="space-y-3">
      <FormGrid cols={2}>
        <Field label="Kode barang BMN" required error={err.kode_barang} hint={kodeOk ? `Ditulis ${kodeOk}` : "10 digit: golongan.bidang.kelompok.subkelompok.sub-sub"}>
          <Input value={f.kode_barang} disabled={!kelola} maxLength={20} inputMode="numeric" onChange={(e) => setF({ ...f, kode_barang: e.target.value })} />
        </Field>
        <Field label="NUP" error={err.nup} hint={f.nup === "" ? (saranNup.data ? `Kosong = otomatis (${saranNup.data.nup})` : "Kosong = otomatis") : undefined}>
          <AngkaInput bulat value={f.nup} disabled={!kelola} onChange={(v) => setF({ ...f, nup: v })} />
        </Field>
        <Field label="Kondisi" error={err.kondisi} hint={adaRiwayat ? "Ubah lewat mutasi" : undefined}>
          <Select value={f.kondisi} disabled={!kelola || adaRiwayat} onChange={(e) => setF({ ...f, kondisi: e.target.value as Kondisi })} options={KONDISI_OPSI} />
        </Field>
        <Field label="Kode lokasi / ruang (DBR)" error={err.kode_lokasi} hint={adaRiwayat ? "Ubah lewat mutasi pindah ruang" : undefined}>
          <Input value={f.kode_lokasi} disabled={!kelola || adaRiwayat} maxLength={40} onChange={(e) => setF({ ...f, kode_lokasi: e.target.value })} />
        </Field>
        <Field label="Nama ruang" error={err.ruang}>
          <Input value={f.ruang} disabled={!kelola || adaRiwayat} maxLength={120} onChange={(e) => setF({ ...f, ruang: e.target.value })} />
        </Field>
        <Field label="Merk / tipe" error={err.merk_tipe}>
          <Input value={f.merk_tipe} disabled={!kelola} maxLength={150} onChange={(e) => setF({ ...f, merk_tipe: e.target.value })} />
        </Field>
      </FormGrid>
      <Field label="Keterangan" error={err.keterangan}>
        <Input value={f.keterangan} disabled={!kelola} maxLength={255} onChange={(e) => setF({ ...f, keterangan: e.target.value })} />
      </Field>
      {kelola && (
        <div className="flex flex-wrap justify-end gap-2">
          {a.bmn_id && <Button variant="danger-ghost" icon={<Trash2 />} onClick={hapus} disabled={act.isPending}>Hapus data BMN</Button>}
          <Button icon={<Save />} onClick={simpan} loading={act.isPending}>Simpan data BMN</Button>
        </div>
      )}
    </section>
  );
}

function MutasiList({ a, kelola }: { a: DetailAsetBmn; kelola: boolean }) {
  const act = usePPAction();
  const confirm = useConfirm();
  const hapus = async (m: MutasiBmn) => {
    if (!(await confirm({ title: `Hapus mutasi ${JENIS_MUTASI[m.jenis]} ${tanggal(m.tanggal)}?`, description: "Kondisi/lokasi dikembalikan ke keadaan sebelum mutasi.", tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await act.mutateAsync({ method: "delete", path: `/bmn/mutasi/${m.id}` });
      toast.success("Mutasi dihapus");
    } catch (x) {
      toastGagal(x);
    }
  };
  if (!a.mutasi.length) return <p className="text-sm text-muted">Belum ada mutasi.</p>;
  return (
    <ul className="divide-y divide-border rounded-xl border border-border text-sm">
      {a.mutasi.map((m, i) => (
        <li key={m.id ?? `t${i}`} className="flex flex-wrap items-start justify-between gap-2 p-2.5">
          <div className="min-w-0">
            <p className="font-medium">
              {tanggal(m.tanggal)} · {JENIS_MUTASI[m.jenis]} {m.turunan && <Badge tone="neutral">dari register aset</Badge>}
            </p>
            <p className="text-muted [overflow-wrap:anywhere]">
              {m.jenis === "UBAH_KONDISI" && `${m.kondisi_lama ?? "-"} → ${m.kondisi_baru ?? "-"}`}
              {m.jenis === "PINDAH_LOKASI" && `${[m.lokasi_lama, m.ruang_lama].filter(Boolean).join(" / ") || "-"} → ${[m.lokasi_baru, m.ruang_baru].filter(Boolean).join(" / ") || "-"}`}
              {m.nilai !== null && m.nilai !== undefined && rupiah(m.nilai)}
              {m.no_dokumen ? ` · dok. ${m.no_dokumen}` : ""}
              {m.keterangan ? ` · ${m.keterangan}` : ""}
              {m.dicatat_oleh ? ` · ${m.dicatat_oleh}` : ""}
            </p>
          </div>
          {kelola && m.boleh_hapus && <Button size="icon-sm" variant="danger-ghost" aria-label="Hapus mutasi" icon={<Trash2 />} onClick={() => hapus(m)} />}
        </li>
      ))}
    </ul>
  );
}

function MutasiForm({ a }: { a: DetailAsetBmn }) {
  const act = usePPAction();
  const adaManual = a.mutasi.some((m) => !m.turunan);
  const [f, setF] = useState({ jenis: (adaManual ? "UBAH_KONDISI" : "SALDO_AWAL") as JenisMutasi, tanggal: toInputDate(), nilai: "" as number | "", kondisi_baru: "" as Kondisi | "", lokasi_baru: "", ruang_baru: "", no_dokumen: "", keterangan: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const opsi = (["SALDO_AWAL", "UBAH_KONDISI", "PINDAH_LOKASI", "KOREKSI_NILAI"] as JenisMutasi[]).filter((j) => j !== "SALDO_AWAL" || !adaManual);
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.tanggal)) e.tanggal = "Tanggal wajib diisi";
    if ((f.jenis === "SALDO_AWAL" || f.jenis === "KOREKSI_NILAI") && (f.nilai === "" || Number.isNaN(f.nilai) || f.nilai === 0)) e.nilai = "Nilai wajib diisi (≠ 0)";
    if (f.jenis === "SALDO_AWAL" && typeof f.nilai === "number" && f.nilai < 0) e.nilai = "Nilai saldo awal harus > 0";
    if (f.jenis === "UBAH_KONDISI" && !f.kondisi_baru) e.kondisi_baru = "Pilih kondisi baru";
    if (f.jenis === "PINDAH_LOKASI" && !f.lokasi_baru.trim() && !f.ruang_baru.trim()) e.ruang_baru = "Isi kode lokasi atau nama ruang tujuan";
    setErr(e);
    if (Object.keys(e).length) return;
    const body = {
      aset_id: a.aset_id,
      jenis: f.jenis,
      tanggal: f.tanggal,
      nilai: f.jenis === "SALDO_AWAL" || f.jenis === "KOREKSI_NILAI" ? f.nilai : null,
      kondisi_baru: f.jenis === "UBAH_KONDISI" ? f.kondisi_baru : null,
      lokasi_baru: f.jenis === "PINDAH_LOKASI" ? f.lokasi_baru.trim() || null : null,
      ruang_baru: f.jenis === "PINDAH_LOKASI" ? f.ruang_baru.trim() || null : null,
      no_dokumen: f.no_dokumen || null,
      keterangan: f.keterangan || null,
    };
    try {
      await act.mutateAsync({ path: "/bmn/mutasi", body });
      toast.success("Mutasi dicatat");
      setF({ ...f, nilai: "", kondisi_baru: "", lokasi_baru: "", ruang_baru: "", no_dokumen: "", keterangan: "" });
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <div className="space-y-3 rounded-xl border border-dashed border-border p-3">
      <p className="text-sm font-semibold">Catat mutasi</p>
      <FormGrid cols={2}>
        <Field label="Jenis" required error={err.jenis}>
          <Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value as JenisMutasi })} options={opsi.map((j) => ({ value: j, label: JENIS_MUTASI[j] }))} />
        </Field>
        <Field label="Tanggal" required error={err.tanggal}>
          <TanggalInput value={f.tanggal} max={toInputDate()} onChange={(v) => setF({ ...f, tanggal: v })} />
        </Field>
        {(f.jenis === "SALDO_AWAL" || f.jenis === "KOREKSI_NILAI") && (
          <Field label={f.jenis === "SALDO_AWAL" ? "Nilai saldo awal" : "Selisih nilai (+/−)"} required error={err.nilai}>
            {f.jenis === "SALDO_AWAL" ? <UangInput value={f.nilai} onChange={(v) => setF({ ...f, nilai: v })} /> : <AngkaInput value={f.nilai} onChange={(v) => setF({ ...f, nilai: v })} />}
          </Field>
        )}
        {f.jenis === "UBAH_KONDISI" && (
          <Field label="Kondisi baru" required error={err.kondisi_baru}>
            <Select value={f.kondisi_baru} placeholder="— Pilih —" onChange={(e) => setF({ ...f, kondisi_baru: e.target.value as Kondisi })} options={KONDISI_OPSI.filter((o) => o.value !== a.kondisi)} />
          </Field>
        )}
        {f.jenis === "PINDAH_LOKASI" && (
          <>
            <Field label="Kode lokasi tujuan" error={err.lokasi_baru}>
              <Input value={f.lokasi_baru} maxLength={40} onChange={(e) => setF({ ...f, lokasi_baru: e.target.value })} />
            </Field>
            <Field label="Ruang tujuan" error={err.ruang_baru}>
              <Input value={f.ruang_baru} maxLength={120} onChange={(e) => setF({ ...f, ruang_baru: e.target.value })} />
            </Field>
          </>
        )}
        <Field label="No. dokumen (BA/SK)" error={err.no_dokumen}>
          <Input value={f.no_dokumen} maxLength={80} onChange={(e) => setF({ ...f, no_dokumen: e.target.value })} />
        </Field>
        <Field label="Keterangan" error={err.keterangan}>
          <Input value={f.keterangan} maxLength={255} onChange={(e) => setF({ ...f, keterangan: e.target.value })} />
        </Field>
      </FormGrid>
      <div className="flex justify-end">
        <Button size="sm" icon={<Plus />} onClick={simpan} loading={act.isPending}>Catat mutasi</Button>
      </div>
    </div>
  );
}

// =============================================================================
// Ekspor
// =============================================================================
function EksporTab() {
  const [posisi, setPosisi] = useState(toInputDate());
  const now = new Date();
  const [dari, setDari] = useState(toInputDate(new Date(now.getFullYear(), 0, 1)));
  const [sampai, setSampai] = useState(toInputDate());
  const [satker, setSatker] = useState("");
  const [busy, setBusy] = useState("");
  const tglValid = /^\d{4}-\d{2}-\d{2}$/.test(posisi);
  const kurang = usePPGet<{ aset_id: number; aset_kode: string; nama: string; kelompok: string; tanggal_perolehan: string; harga_perolehan: number }[]>(`/bmn/kelengkapan?tanggal=${posisi}`, tglValid);
  const unduh = async (jenis: "aset" | "mutasi", format: "csv" | "xlsx") => {
    if (jenis === "mutasi" && !(dari && sampai && sampai >= dari)) return toast.error("Periode mutasi tidak valid");
    setBusy(`${jenis}-${format}`);
    try {
      const q = jenis === "aset" ? { tanggal: posisi, format, kode_satker: satker.trim() || undefined } : { dari, sampai, format, kode_satker: satker.trim() || undefined };
      const nama = await downloadFromApi(`${BASE}/bmn/ekspor/${jenis}`, q);
      toast.success(`Berkas ${nama} diunduh`);
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="space-y-4">
      <Alert tone="info" title="Asumsi format">
        SAKTI / SIMAK-BMN tidak menyediakan API maupun spesifikasi impor terbuka untuk SIMRS. Berkas berisi kolom yang lazim pada templat unggah aset (kode satker, kode barang, NUP, nama, merk/tipe,
        tanggal perolehan, nilai, kondisi, lokasi); sesuaikan urutan kolom dengan templat aplikasi. Kode transaksi mengikuti tab &quot;Kode transaksi&quot;.
      </Alert>
      <Card>
        <Field label="Kode satker" hint="Kosong = dari Laporan SAP → Pengaturan (bentuk BLU)">
          <Input value={satker} maxLength={40} onChange={(e) => setSatker(e.target.value)} className="max-w-xs" />
        </Field>
      </Card>
      <Card>
        <CardHeader title="Daftar aset (posisi per tanggal)" description="Aset yang sudah diperoleh dan belum dilepas pada tanggal posisi; nilai termasuk koreksi nilai." />
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Tanggal posisi" required>
            <TanggalInput value={posisi} onChange={setPosisi} />
          </Field>
          <Button variant="outline" icon={<Download />} loading={busy === "aset-xlsx"} onClick={() => unduh("aset", "xlsx")} disabled={!tglValid}>XLSX</Button>
          <Button variant="outline" icon={<Download />} loading={busy === "aset-csv"} onClick={() => unduh("aset", "csv")} disabled={!tglValid}>CSV</Button>
        </div>
        <div className="mt-3">
          {kurang.isLoading ? (
            <Spinner />
          ) : kurang.error ? (
            <ErrorState message="Gagal memeriksa kelengkapan" error={kurang.error} onRetry={() => kurang.refetch()} />
          ) : kurang.data?.length ? (
            <Alert tone="warning" title={`${kurang.data.length} aset belum punya data BMN — ekspor ditolak sampai dilengkapi`}>
              <ul className="mt-1 list-disc pl-5 text-sm">
                {kurang.data.slice(0, 20).map((k) => (
                  <li key={k.aset_id}>{k.aset_kode} — {k.nama}</li>
                ))}
                {kurang.data.length > 20 && <li>… dan {kurang.data.length - 20} lainnya (filter &quot;Belum diisi&quot; di tab Data)</li>}
              </ul>
            </Alert>
          ) : tglValid ? (
            <p className="flex items-center gap-2 text-sm text-success"><FileCheck2 className="size-4" /> Semua aset pada tanggal posisi sudah punya data BMN.</p>
          ) : null}
        </div>
      </Card>
      <Card>
        <CardHeader title="Transaksi / mutasi BMN per periode" description="Perolehan & penghapusan dari register aset tetap; saldo awal, ubah kondisi, pindah ruang & koreksi nilai dari catatan mutasi. Maks 1 tahun." />
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Dari" required>
            <TanggalInput value={dari} onChange={setDari} />
          </Field>
          <Field label="Sampai" required>
            <TanggalInput value={sampai} onChange={setSampai} />
          </Field>
          <Button variant="outline" icon={<Download />} loading={busy === "mutasi-xlsx"} onClick={() => unduh("mutasi", "xlsx")}>XLSX</Button>
          <Button variant="outline" icon={<Download />} loading={busy === "mutasi-csv"} onClick={() => unduh("mutasi", "csv")}>CSV</Button>
        </div>
      </Card>
    </div>
  );
}

// =============================================================================
// Impor pemetaan
// =============================================================================
type HasilImpor = { nama_berkas: string; uji: boolean; total: number; tambah: number; ubah: number; peringatan: { baris: number; pesan: string }[] };

function ImporTab() {
  const [file, setFile] = useState<File | null>(null);
  const [uji, setUji] = useState(true);
  const [busy, setBusy] = useState(false);
  const [hasil, setHasil] = useState<HasilImpor | null>(null);
  const [galat, setGalat] = useState<{ baris: number; pesan: string }[]>([]);
  const qc = useQueryClient();
  const proses = async () => {
    if (!file) return;
    setBusy(true);
    setHasil(null);
    setGalat([]);
    try {
      const fd = new FormData();
      fd.append("berkas", file);
      fd.append("uji", String(uji));
      const r = await api.upload<HasilImpor>(`${BASE}/bmn/impor`, fd);
      setHasil(r);
      toast.success(r.uji ? "Uji coba lolos — belum ada yang disimpan" : `${r.tambah + r.ubah} data BMN disimpan`);
      if (!r.uji) await qc.invalidateQueries({ queryKey: ppKeys.all });
    } catch (e) {
      // Galat per baris (details.galat) ditampilkan sebagai daftar, bukan di toast.
      const daftar = (e instanceof ApiError ? (e.fields as { galat?: unknown } | undefined)?.galat : undefined) as { baris: number; pesan: string }[] | undefined;
      if (Array.isArray(daftar) && daftar.length) {
        setGalat(daftar);
        toast.error((e as Error).message);
      } else toastGagal(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader title="Impor pemetaan BMN massal" description="Kolom: kode_aset (kode aset tetap SIMRS), kode_barang, nup (kosong = otomatis), kondisi (B/RR/RB), kode_lokasi, ruang, merk_tipe, keterangan. Satu baris salah → tidak ada data yang disimpan." />
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" icon={<Download />} onClick={() => downloadFromApi(`${BASE}/bmn/impor/templat`, { format: "xlsx" }).catch((e) => toastGagal(e))}>Templat XLSX</Button>
          <Button size="sm" variant="ghost" icon={<Download />} onClick={() => downloadFromApi(`${BASE}/bmn/impor/templat`, { format: "csv" }).catch((e) => toastGagal(e))}>Templat CSV</Button>
        </div>
        <FileDropzone accept=".csv,.xlsx,.txt" maxSizeMb={5} onFiles={(f) => { setFile(f[0] ?? null); setHasil(null); setGalat([]); }} />
        {file && <p className="text-sm text-muted">Berkas: <b className="text-fg">{file.name}</b></p>}
        <Checkbox checked={uji} onChange={(e) => setUji(e.target.checked)} label="Uji coba saja (periksa tanpa menyimpan)" />
        <Button icon={<FileUp />} onClick={proses} loading={busy} disabled={!file}>{uji ? "Uji coba" : "Proses impor"}</Button>
        {hasil && (
          <Alert tone="success" title={hasil.uji ? "Uji coba lolos" : "Impor selesai"}>
            {hasil.total} baris · {hasil.tambah} baru · {hasil.ubah} diperbarui{hasil.uji ? " (belum disimpan — hilangkan centang uji coba untuk menyimpan)" : ""}
            {hasil.peringatan.length > 0 && (
              <ul className="mt-1 list-disc pl-5 text-sm">
                {hasil.peringatan.slice(0, 30).map((p) => <li key={p.baris}>Baris {p.baris}: {p.pesan}</li>)}
              </ul>
            )}
          </Alert>
        )}
        {galat.length > 0 && (
          <Alert tone="danger" title={`${galat.length} galat — tidak ada data yang disimpan`}>
            <ul className="mt-1 list-disc pl-5 text-sm">
              {galat.slice(0, 100).map((g, i) => <li key={i}>Baris {g.baris}: {g.pesan}</li>)}
            </ul>
          </Alert>
        )}
      </div>
    </Card>
  );
}

// =============================================================================
// Kode transaksi
// =============================================================================
function KodeTab() {
  const { can } = useAuth();
  const list = usePPGet<KodeTransaksi[]>("/bmn/kode-transaksi");
  if (list.isLoading) return <Spinner />;
  if (list.error) return <ErrorState message="Gagal memuat kode transaksi" error={list.error} onRetry={() => list.refetch()} />;
  return (
    <Card>
      <CardHeader title="Kode transaksi SIMAK-BMN / SAKTI per jenis mutasi" description="Nilai bawaan adalah ASUMSI (100 saldo awal, 101 pembelian, 202 perubahan kondisi, 203 koreksi nilai, 301 penghapusan). Sesuaikan dengan referensi aplikasi. Kode kosong = tidak berupa transaksi." />
      <div className="divide-y divide-border">
        {(list.data ?? []).map((k) => (
          <KodeBaris key={`${k.jenis}-${k.updated_at}`} k={k} kelola={can("pengadaan_pemerintah.bmn")} />
        ))}
      </div>
    </Card>
  );
}

function KodeBaris({ k, kelola }: { k: KodeTransaksi; kelola: boolean }) {
  const act = usePPAction();
  const [kode, setKode] = useState(k.kode);
  const [uraian, setUraian] = useState(k.uraian);
  const [err, setErr] = useState<Record<string, string>>({});
  const berubah = kode !== k.kode || uraian !== k.uraian;
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!/^\d{0,5}$/.test(kode.trim())) e.kode = "Angka maks 5 digit atau kosong";
    if (!uraian.trim()) e.uraian = "Wajib diisi";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await act.mutateAsync({ method: "put", path: `/bmn/kode-transaksi/${k.jenis}`, body: { kode: kode.trim(), uraian: uraian.trim() } });
      toast.success("Kode transaksi disimpan");
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <div className="grid items-end gap-2 py-2 sm:grid-cols-[180px_120px_1fr_auto]">
      <p className="text-sm font-semibold">{JENIS_MUTASI[k.jenis]}</p>
      <Field label="Kode" error={err.kode}>
        <Input value={kode} disabled={!kelola} maxLength={5} inputMode="numeric" onChange={(e) => setKode(e.target.value)} />
      </Field>
      <Field label="Uraian" error={err.uraian}>
        <Input value={uraian} disabled={!kelola} maxLength={150} onChange={(e) => setUraian(e.target.value)} />
      </Field>
      {kelola ? <Button size="sm" icon={<Save />} disabled={!berubah} loading={act.isPending} onClick={simpan}>Simpan</Button> : <span />}
      <p className="text-xs text-subtle sm:col-span-4">Diubah {tanggalJam(k.updated_at)}</p>
    </div>
  );
}
