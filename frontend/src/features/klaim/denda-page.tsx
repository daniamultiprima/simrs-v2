"use client";

/**
 * BERITA ACARA KELENGKAPAN BERKAS & DENDA KETERLAMBATAN BAYAR BPJS (ANALISIS-GAP-2026-NOV N2-02).
 * Perpres 82/2018: pembayaran paling lambat 15 hari sejak berkas lengkap; terlambat → ganti rugi 1%/bulan.
 * Parameter (jenis hari, persen, cara hitung bulan) dapat diatur di Pengaturan Klaim JKN.
 */
import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Plus, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { downloadFromApi } from "@/lib/download";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggalSingkat } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { SearchInput } from "@/components/ui/search-input";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { Drawer, Modal } from "@/components/ui/modal";
import { useConfirm } from "@/components/ui/confirm";
import { SimpleFormModal } from "@/features/bpjs/blocks";
import { hariIni } from "@/features/bpjs/api";
import { statusInfo } from "./api";
import type { Ba, BaDetail, BaItem, PengaturanLanjut, RekapBa } from "./api-lanjut";

type DaftarBa = { pengaturan: PengaturanLanjut["denda"]; rows: (Ba & RekapBa)[]; total: { ba: number; klaim: number; estimasi_denda: number; denda_diterima: number } };
const METODE: Record<string, string> = { PRORATA: "prorata harian (hari/30)", BULAN_PENUH: "per bulan penuh", BULAN_MULAI: "setiap bulan yang dimulai" };

export function DendaPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ dari: "", sampai: "", q: "", id: "" });
  const [buat, setBuat] = useState(false);
  const q = useQuery({ queryKey: ["klaim", "ba", s.dari, s.sampai, s.q], queryFn: () => api.get<DaftarBa>("/klaim/ba", { dari: s.dari || undefined, sampai: s.sampai || undefined, q: s.q || undefined }) });
  const pg = q.data?.pengaturan;
  const ekspor = async () => {
    try {
      await downloadFromApi("/klaim/ba", { format: "csv", dari: s.dari || undefined, sampai: s.sampai || undefined, q: s.q || undefined }, "laporan-denda-keterlambatan-bpjs.csv");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <>
      <PageHeader
        title="BA Kelengkapan & Denda Bayar"
        description="Catat berita acara kelengkapan berkas dari BPJS, pantau jatuh tempo pembayaran, dan hitung ganti rugi keterlambatan."
        breadcrumb="Rekam Medis & Klaim"
        actions={
          <div className="flex gap-2">
            <Button variant="outline" icon={<Download />} onClick={ekspor}>Ekspor CSV</Button>
            {can("klaim.kelola") && <Button icon={<Plus />} onClick={() => setBuat(true)}>BA baru</Button>}
          </div>
        }
      />
      {pg && (
        <Alert tone="info" className="mb-4" title="Aturan yang dipakai">
          Jatuh tempo {pg.jatuh_tempo_hari} hari {pg.jenis_hari === "KERJA" ? "kerja (Senin–Jumat, kecuali libur nasional)" : "kalender"} sejak tanggal BA; ganti rugi {pg.persen_per_bulan}% per bulan, {METODE[pg.metode]}. Dasar: Perpres 82/2018 — dapat dikonfigurasi di{" "}
          <Link href="/klaim/pengaturan" className="font-semibold underline">Pengaturan Klaim JKN</Link>; cocokkan dengan PKS sebelum dipakai menagih.
        </Alert>
      )}
      {q.data && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Berita acara" value={angka(q.data.total.ba)} hint={`${angka(q.data.total.klaim)} klaim`} />
          <StatCard label="Estimasi denda" value={rupiah(q.data.total.estimasi_denda)} tone={q.data.total.estimasi_denda > 0 ? "warning" : "success"} />
          <StatCard label="Denda diterima" value={rupiah(q.data.total.denda_diterima)} tone="info" />
          <StatCard label="Selisih" value={rupiah(q.data.total.denda_diterima - q.data.total.estimasi_denda)} tone={q.data.total.denda_diterima - q.data.total.estimasi_denda < 0 ? "danger" : "success"} />
        </div>
      )}
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(x) => setS({ q: x })} placeholder="No. BA / keterangan" />
          <Input type="date" className="w-40" value={s.dari} onChange={(e) => setS({ dari: e.target.value })} aria-label="Tanggal BA dari" />
          <Input type="date" className="w-40" value={s.sampai} onChange={(e) => setS({ sampai: e.target.value })} aria-label="Tanggal BA sampai" />
        </div>
        <DataTable<Ba & RekapBa>
          rows={q.data?.rows}
          loading={q.isLoading}
          error={q.error ? errorMessage(q.error) : null}
          onRetry={q.refetch}
          rowKey={(r) => r.id}
          onRowClick={(r) => setS({ id: String(r.id) })}
          columns={[
            { key: "ba", header: "No. BA", cell: (r) => <div><p className="font-semibold">{r.no_ba}</p><p className="text-xs text-muted">{r.jenis_rawat === "SEMUA" ? "RJ & RI" : r.jenis_rawat}{r.periode ? ` · ${r.periode}` : ""}</p></div> },
            { key: "tgl", header: "Tgl BA", cell: (r) => tanggalSingkat(r.tgl_ba) },
            { key: "tempo", header: "Jatuh tempo", cell: (r) => <span className={cn(r.jatuh_tempo < hariIni() && r.belum_dibayar > 0 && "font-semibold text-danger")}>{tanggalSingkat(r.jatuh_tempo)}</span> },
            { key: "klaim", header: "Klaim", cell: (r) => `${r.jumlah_klaim}${r.belum_dibayar ? ` (${r.belum_dibayar} belum dibayar)` : ""}`, hideOnMobile: true },
            { key: "nilai", header: "Dasar", cell: (r) => rupiah(r.nilai_dasar), align: "right", hideOnMobile: true },
            { key: "denda", header: "Estimasi denda", cell: (r) => rupiah(r.estimasi_denda), align: "right" },
            { key: "terima", header: "Diterima", cell: (r) => (r.denda_diterima == null ? "-" : rupiah(r.denda_diterima)), align: "right", hideOnMobile: true },
          ]}
        />
      </Card>
      {buat && <BuatBa onClose={() => setBuat(false)} onDibuat={(id) => setS({ id: String(id) })} />}
      {s.id && <DetailBa id={Number(s.id)} onClose={() => setS({ id: "" })} />}
    </>
  );
}

type Kandidat = { kunjungan_id: number; no_sep: string | null; status: string; tarif_klaim: number | null; tgl_kirim: string | null; jenis: string; no_registrasi: string; no_rm: string; pasien_nama: string };

/** Pemilih klaim terkirim yang belum masuk BA. */
function PilihKlaim({ jenisRawat, terpilih, setTerpilih }: { jenisRawat: string; terpilih: number[]; setTerpilih: (v: number[]) => void }) {
  const [cari, setCari] = useState("");
  const q = useQuery({ queryKey: ["klaim", "ba", "kandidat", jenisRawat, cari], queryFn: () => api.get<Kandidat[]>("/klaim/ba/kandidat", { jenis_rawat: jenisRawat, q: cari || undefined }) });
  const semua = q.data ?? [];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SearchInput value={cari} onChange={setCari} placeholder="Cari pasien / SEP" />
        {semua.length > 0 && <Button size="sm" variant="ghost" onClick={() => setTerpilih(terpilih.length === semua.length ? [] : semua.map((k) => k.kunjungan_id))}>{terpilih.length === semua.length ? "Batalkan semua" : "Pilih semua"}</Button>}
      </div>
      {q.isLoading ? <Spinner /> : q.error ? <ErrorState message={errorMessage(q.error)} onRetry={q.refetch} /> : semua.length ? (
        <ul className="scrollbar-thin max-h-72 space-y-1 overflow-y-auto">
          {semua.map((k) => (
            <li key={k.kunjungan_id} className="rounded-lg border border-border px-3 py-1.5 text-sm">
              <Checkbox
                checked={terpilih.includes(k.kunjungan_id)}
                onChange={(e) => setTerpilih(e.target.checked ? [...terpilih, k.kunjungan_id] : terpilih.filter((x) => x !== k.kunjungan_id))}
                label={<span>{k.pasien_nama} · <span className="tabular text-xs">{k.no_sep ?? k.no_registrasi}</span> · {k.jenis} · dikirim {tanggalSingkat(k.tgl_kirim)} · {rupiah(k.tarif_klaim)} <Badge tone={statusInfo(k.status).tone}>{statusInfo(k.status).label}</Badge></span>}
              />
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted">Tidak ada klaim terkirim yang belum masuk BA.</p>}
      <p className="text-xs text-muted">{terpilih.length} klaim dipilih</p>
    </div>
  );
}

function BuatBa({ onClose, onDibuat }: { onClose: () => void; onDibuat: (id: number) => void }) {
  const qc = useQueryClient();
  const [v, setV] = useState({ no_ba: "", tgl_ba: hariIni(), jenis_rawat: "SEMUA", periode: "", keterangan: "" });
  const [pilih, setPilih] = useState<number[]>([]);
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (v.no_ba.trim().length < 3) e.no_ba = "Nomor BA minimal 3 karakter";
    if (!v.tgl_ba) e.tgl_ba = "Wajib diisi";
    else if (v.tgl_ba > hariIni()) e.tgl_ba = "Tidak boleh melebihi hari ini";
    if (Object.keys(e).length) return setErr(e);
    setBusy(true);
    setErr({});
    try {
      const r = await api.post<BaDetail>("/klaim/ba", { ...v, no_ba: v.no_ba.trim(), periode: v.periode || null, keterangan: v.keterangan.trim() || null, kunjungan_ids: pilih });
      toast.success(`BA ${r.no_ba} dicatat`);
      qc.invalidateQueries({ queryKey: ["klaim", "ba"] });
      onClose();
      onDibuat(r.id);
    } catch (er) {
      toastGagal(er, { setFields: setErr });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="lg" title="Berita acara kelengkapan berkas" onSubmit={simpan} footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" loading={busy}>Simpan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Nomor BA" required error={err.no_ba}><Input value={v.no_ba} maxLength={60} onChange={(e) => setV({ ...v, no_ba: e.target.value })} /></Field>
        <Field label="Tanggal BA (berkas lengkap)" required error={err.tgl_ba}><Input type="date" max={hariIni()} value={v.tgl_ba} onChange={(e) => setV({ ...v, tgl_ba: e.target.value })} /></Field>
        <Field label="Jenis rawat"><Select value={v.jenis_rawat} onChange={(e) => { setV({ ...v, jenis_rawat: e.target.value }); setPilih([]); }} options={[{ value: "SEMUA", label: "RJ & RI" }, { value: "RJ", label: "Rawat jalan / IGD" }, { value: "RI", label: "Rawat inap" }]} /></Field>
        <Field label="Periode pelayanan" error={err.periode}><Input type="month" value={v.periode} onChange={(e) => setV({ ...v, periode: e.target.value })} /></Field>
        <Field label="Keterangan" className="sm:col-span-2" error={err.keterangan}><Textarea rows={2} maxLength={500} value={v.keterangan} onChange={(e) => setV({ ...v, keterangan: e.target.value })} /></Field>
      </FormGrid>
      <p className="mb-2 mt-4 text-sm font-semibold">Klaim dalam BA</p>
      {/* Enter di kotak cari hanya mencari, tidak mengirim BA. */}
      <div onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}>
        <PilihKlaim jenisRawat={v.jenis_rawat} terpilih={pilih} setTerpilih={setPilih} />
      </div>
    </Modal>
  );
}

function DetailBa({ id, onClose }: { id: number; onClose: () => void }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const q = useQuery({ queryKey: ["klaim", "ba", "detail", id], queryFn: () => api.get<BaDetail>(`/klaim/ba/${id}`) });
  const [ubah, setUbah] = useState(false);
  const [tambah, setTambah] = useState(false);
  const [pilih, setPilih] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ["klaim", "ba"] });
  const d = q.data;
  const kelola = can("klaim.kelola");
  const jalan = async (fn: () => Promise<unknown>, pesan: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(pesan);
      refresh();
      return true;
    } catch (e) {
      toastGagal(e);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer open onOpenChange={(o) => !o && onClose()} width="max-w-4xl" title={d ? `BA ${d.no_ba}` : "Berita acara"} description={d ? `Tanggal ${tanggalSingkat(d.tgl_ba)} · jatuh tempo ${tanggalSingkat(d.jatuh_tempo)}` : undefined}>
      {q.isLoading && <Spinner />}
      {q.error && <ErrorState message={errorMessage(q.error)} onRetry={q.refetch} />}
      {d && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard label="Dasar denda" value={rupiah(d.rekap.nilai_dasar)} hint={`${d.rekap.jumlah_klaim} klaim`} />
            <StatCard label="Estimasi denda" value={rupiah(d.rekap.estimasi_denda)} hint={`${d.rekap.klaim_terlambat} klaim terlambat`} tone={d.rekap.estimasi_denda ? "warning" : "success"} />
            <StatCard label="Denda diterima" value={d.denda_diterima == null ? "-" : rupiah(d.denda_diterima)} hint={d.rekap.selisih_denda == null ? undefined : `Selisih ${rupiah(d.rekap.selisih_denda)}`} tone="info" />
          </div>
          {kelola && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setUbah(true)}>Ubah BA / denda diterima</Button>
              <Button size="sm" variant="outline" icon={<Plus />} onClick={() => { setPilih([]); setTambah(true); }}>Tambah klaim</Button>
              {d.items.length === 0 && (
                <Button size="sm" variant="danger-ghost" icon={<Trash2 />} loading={busy} onClick={async () => {
                  if (!(await confirm({ title: "Hapus berita acara?", description: d.no_ba }))) return;
                  if (await jalan(() => api.delete(`/klaim/ba/${id}`), "BA dihapus")) onClose();
                }}>Hapus BA</Button>
              )}
            </div>
          )}
          <Card padded={false}>
            <DataTable<BaItem>
              rows={d.items}
              rowKey={(r) => r.klaim_id}
              empty={<p className="p-6 text-center text-sm text-muted">Belum ada klaim dalam BA ini.</p>}
              columns={[
                { key: "pasien", header: "Pasien", cell: (r) => <div><Link href={`/klaim/${r.kunjungan_id}`} className="font-semibold hover:underline">{r.pasien_nama}</Link><p className="text-xs text-muted">{r.no_sep ?? r.no_registrasi}</p></div> },
                { key: "status", header: "Status", cell: (r) => <Badge tone={statusInfo(r.status).tone}>{statusInfo(r.status).label}</Badge> },
                { key: "dasar", header: "Dasar", cell: (r) => (r.dihitung ? rupiah(r.dasar_nominal) : <span className="text-xs text-muted">tidak dihitung</span>), align: "right", hideOnMobile: true },
                { key: "bayar", header: "Dibayar", cell: (r) => (r.tgl_bayar ? tanggalSingkat(r.tgl_bayar) : "-"), hideOnMobile: true },
                { key: "telat", header: "Terlambat", cell: (r) => (r.hari_terlambat ? <span className={cn(r.berjalan && "text-danger")}>{r.hari_terlambat} hari{r.berjalan ? " (berjalan)" : ""}</span> : "-") },
                { key: "denda", header: "Denda", cell: (r) => rupiah(r.denda), align: "right" },
                ...(kelola ? [{ key: "aksi", header: "", cell: (r: BaItem) => <Button size="icon-sm" variant="danger-ghost" aria-label="Lepas dari BA" onClick={async () => { if (await confirm({ title: "Lepas klaim dari BA?", description: r.pasien_nama })) await jalan(() => api.delete(`/klaim/ba/${id}/klaim/${r.kunjungan_id}`), "Klaim dilepas"); }}><Trash2 /></Button> }] : []),
              ]}
            />
          </Card>
          <p className="text-xs text-muted">Klaim pending/dispute/tidak layak tidak dihitung dendanya. Klaim yang belum dibayar dihitung sampai hari ini (estimasi berjalan).</p>
        </div>
      )}
      {d && ubah && (
        <SimpleFormModal
          open
          onOpenChange={(o) => !o && setUbah(false)}
          title="Ubah berita acara"
          initial={{ no_ba: d.no_ba, tgl_ba: String(d.tgl_ba).slice(0, 10), periode: d.periode ?? "", keterangan: d.keterangan ?? "", denda_diterima: d.denda_diterima == null ? "" : String(d.denda_diterima), tgl_denda_diterima: d.tgl_denda_diterima ? String(d.tgl_denda_diterima).slice(0, 10) : "" }}
          fields={[
            { key: "no_ba", label: "Nomor BA", required: true },
            { key: "tgl_ba", label: "Tanggal BA", type: "date", required: true, max: hariIni() },
            { key: "periode", label: "Periode (YYYY-MM)" },
            { key: "keterangan", label: "Keterangan", type: "textarea", span: true },
            { key: "denda_diterima", label: "Denda diterima (Rp)", type: "money", hint: "Isi bersama tanggalnya; kosongkan keduanya untuk menghapus" },
            { key: "tgl_denda_diterima", label: "Tanggal denda diterima", type: "date", max: hariIni(), default: "" },
          ]}
          submit={async (v) => {
            if (Boolean(v.denda_diterima) !== Boolean(v.tgl_denda_diterima)) throw new Error("Nominal & tanggal denda diterima diisi bersamaan");
            if (v.periode && !/^\d{4}-(0[1-9]|1[0-2])$/.test(v.periode)) throw new Error("Periode berformat YYYY-MM");
            await api.patch(`/klaim/ba/${id}`, { no_ba: v.no_ba.trim(), tgl_ba: v.tgl_ba, periode: v.periode || null, keterangan: v.keterangan.trim() || null, denda_diterima: v.denda_diterima === "" ? null : Number(v.denda_diterima), tgl_denda_diterima: v.tgl_denda_diterima || null });
            toast.success("BA diperbarui");
            refresh();
          }}
        />
      )}
      {d && tambah && (
        <Modal open onOpenChange={(o) => !o && setTambah(false)} size="lg" title="Tambah klaim ke BA" footer={<><Button variant="ghost" onClick={() => setTambah(false)}>Batal</Button><Button loading={busy} disabled={!pilih.length} onClick={async () => { if (await jalan(() => api.post(`/klaim/ba/${id}/klaim`, { kunjungan_ids: pilih }), `${pilih.length} klaim ditautkan`)) setTambah(false); }}>Tautkan</Button></>}>
          <PilihKlaim jenisRawat={d.jenis_rawat} terpilih={pilih} setTerpilih={setPilih} />
        </Modal>
      )}
    </Drawer>
  );
}
