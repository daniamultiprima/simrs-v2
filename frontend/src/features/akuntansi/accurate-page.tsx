"use client";

/**
 * INTEGRASI ACCURATE ONLINE (backend akuntansi/accurate.js) — lewat berkas Excel/CSV, tanpa API.
 *  - Ekspor   : jurnal SIMRS → berkas "Impor Jurnal Umum" Accurate (per transaksi / ringkas harian per sumber).
 *  - Riwayat  : batch ekspor (unduh ulang identik, batalkan bila impor di Accurate gagal).
 *  - Impor    : berkas jurnal dari Accurate → jurnal SIMRS (DRAFT / DIAJUKAN → persetujuan jurnal).
 *  - Pemetaan : akun SIMRS ↔ No. Akun Accurate.
 *  - Pengaturan: susunan & judul kolom (samakan dengan templat yang diunduh dari Accurate RS).
 */
import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { AlertTriangle, ArrowDown, ArrowUp, Ban, Download, Eye, FileUp, Plus, Save, Trash2, Upload } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalSingkat, tanggalJam, toInputDate, angka } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Badge } from "@/components/ui/badge";
import { Alert, Spinner } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { useAkt, useAktList, useAktMutation } from "./api";
import { LABEL_SUMBER, Rp } from "./components";
import { bacaBerkas, normalisasi, tebakPeta, tulisCsv, tulisXlsx, type BarisImpor, type FormatTgl, type ModeNilai, type NilaiSel, type PetaKolom, type Sel } from "./accurate-berkas";

// ---------------------------------------------------------------------------
// Tipe
// ---------------------------------------------------------------------------
type Kolom = { isi: string; judul: string };
type SetAccurate = { pakai_kode_simrs: boolean; format_tanggal: string; awalan_bukti: string; maks_baris_berkas: number; mulai_tanggal: string | null; kolom: Kolom[] };
type AkunRingkas = { id: number; kode: string; nama: string };
type Pratinjau = {
  jumlah_jurnal: number; jumlah_bukti: number; jumlah_baris: number; total: number; sudah_diekspor: number;
  akun_tanpa_pemetaan: AkunRingkas[]; akun_kode_simrs: AkunRingkas[];
  peringatan: { kode: string; pesan: string; tingkat?: "info" }[];
  kolom: string[]; contoh: Sel[][]; bagian: number;
};
type Batch = {
  id: number; no_batch: string; dari: string; sampai: string; mode: "TRANSAKSI" | "RINGKAS"; saldo_awal: number;
  jumlah_jurnal: number; jumlah_bukti: number; jumlah_baris: number; total: number; status: "AKTIF" | "DIBATALKAN";
  jumlah_bagian: number; dibuat_at: string; diunduh_at: string | null; dibatalkan_at: string | null; alasan_batal: string | null; dibuat_nama: string | null; dibuat_oleh: number | null;
};
type BatchDetail = Batch & { jurnal: { id: number; no_jurnal: string; tanggal: string; jenis: string; sumber: string; keterangan: string; total: number; status: string; no_bukti: string }[] };
type Berkas = { id: number; no_batch: string; kolom: string[]; baris: Sel[][]; bagian: { dari: number; sampai: number }[] };

const ISI_KOLOM: { value: string; label: string }[] = [
  { value: "no_bukti", label: "Nomor bukti" },
  { value: "tanggal", label: "Tanggal" },
  { value: "keterangan", label: "Keterangan jurnal" },
  { value: "no_akun", label: "No. akun Accurate" },
  { value: "nama_akun", label: "Nama akun" },
  { value: "debit", label: "Debit" },
  { value: "kredit", label: "Kredit" },
  { value: "nilai", label: "Nilai (tanpa tanda)" },
  { value: "nilai_bertanda", label: "Nilai bertanda (debit +, kredit −)" },
  { value: "tipe", label: "Tipe (Debit / Kredit)" },
  { value: "tipe_dk", label: "Tipe (D / K)" },
  { value: "catatan", label: "Catatan baris" },
  { value: "departemen", label: "Departemen (nama unit SIMRS)" },
  { value: "no_jurnal_simrs", label: "No. jurnal SIMRS" },
  { value: "sumber", label: "Sumber jurnal SIMRS" },
  { value: "kosong", label: "(kolom kosong)" },
];

// ---------------------------------------------------------------------------
// Unduh berkas batch
// ---------------------------------------------------------------------------
async function unduhBatch(id: number, format: "xlsx" | "csv") {
  const b = await api.get<Berkas>(`/akuntansi/accurate/ekspor/${id}/berkas`);
  if (!b.baris.length) return toast.info("Batch tidak berisi baris (seluruh jurnalnya bernilai bersih nol)");
  const banyak = b.bagian.length > 1;
  for (const [i, p] of b.bagian.entries()) {
    const nama = `accurate-jurnal-${b.no_batch}${banyak ? `-bagian-${i + 1}` : ""}`;
    const isi = b.baris.slice(p.dari, p.sampai);
    if (format === "xlsx") await tulisXlsx(b.kolom, isi, nama);
    else tulisCsv(b.kolom, isi, nama);
  }
  toast.success(banyak ? `${b.bagian.length} berkas diunduh — impor ke Accurate satu per satu, berurutan` : "Berkas diunduh");
}

// ---------------------------------------------------------------------------
// Tab Ekspor
// ---------------------------------------------------------------------------
function EksporPanel({ onSelesai }: { onSelesai: () => void }) {
  const { can } = useAuth();
  const awalBulan = `${toInputDate().slice(0, 7)}-01`;
  const [f, setF] = useState({ dari: awalBulan, sampai: toInputDate(), mode: "TRANSAKSI", saldo_awal: false });
  const [cek, setCek] = useState<typeof f | null>(null);
  const [format, setFormat] = useState<"xlsx" | "csv">("xlsx");
  const pv = useAkt<Pratinjau>("/accurate/ekspor/pratinjau", cek ?? undefined, { enabled: !!cek });
  const buat = useAktMutation<typeof f, { id: number; no_batch: string; jumlah_jurnal: number; bagian: number }>("post", "/accurate/ekspor");
  const d = cek && pv.data && !pv.isPlaceholderData ? pv.data : null;
  const sama = cek && JSON.stringify(cek) === JSON.stringify(f);

  const kirim = async () => {
    try {
      const r = await buat.mutateAsync(f);
      toast.success(`Batch ${r.no_batch}: ${r.jumlah_jurnal} jurnal ditandai sudah diekspor`);
      await unduhBatch(r.id, format);
      setCek(null);
      onSelesai();
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Ekspor jurnal ke Accurate" description="Hanya jurnal yang belum pernah diekspor. Jurnal bertanggal mundur ikut terjaring di batch berikutnya; jurnal tidak akan terkirim dua kali." icon={<Download />} />
        <FormGrid cols={4}>
          <Field label="Dari tanggal"><Input type="date" value={f.dari} onChange={(e) => setF({ ...f, dari: e.target.value })} /></Field>
          <Field label="Sampai tanggal"><Input type="date" value={f.sampai} onChange={(e) => setF({ ...f, sampai: e.target.value })} /></Field>
          <Field label="Mode" hint={f.mode === "RINGKAS" ? "1 bukti per tanggal & sumber, saldo bersih per akun" : "1 jurnal SIMRS = 1 bukti Accurate"}>
            <Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })} options={[{ value: "TRANSAKSI", label: "Per transaksi (rinci)" }, { value: "RINGKAS", label: "Ringkas harian per sumber" }]} />
          </Field>
          <Field label="Format berkas"><Select value={format} onChange={(e) => setFormat(e.target.value as "xlsx" | "csv")} options={[{ value: "xlsx", label: "Excel (.xlsx)" }, { value: "csv", label: "CSV (pemisah ;)" }]} /></Field>
        </FormGrid>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <Switch checked={f.saldo_awal} onChange={(v) => setF({ ...f, saldo_awal: v })} label="Sertakan jurnal saldo awal (hanya bila saldo awal belum diinput di Accurate)" />
          <Button variant="outline" icon={<Eye />} loading={pv.isFetching} onClick={() => (sama ? pv.refetch() : setCek({ ...f }))}>Periksa</Button>
        </div>
      </Card>

      {cek && !d && pv.isFetching && <Spinner />}
      {d && (
        <Card>
          <CardHeader title="Hasil pemeriksaan" description={`${tanggalSingkat(cek!.dari)} – ${tanggalSingkat(cek!.sampai)} · ${cek!.mode === "RINGKAS" ? "ringkas" : "per transaksi"}`} />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <Statistik label="Jurnal SIMRS" nilai={angka(d.jumlah_jurnal)} />
            <Statistik label="Bukti Accurate" nilai={angka(d.jumlah_bukti)} />
            <Statistik label="Baris berkas" nilai={`${angka(d.jumlah_baris)}${d.bagian > 1 ? ` (${d.bagian} berkas)` : ""}`} />
            <Statistik label="Total debit" nilai={<Rp v={d.total} />} />
            <Statistik label="Sudah diekspor (dilewati)" nilai={angka(d.sudah_diekspor)} />
          </div>
          <div className="mt-4 space-y-2">
            {d.akun_tanpa_pemetaan.length > 0 && (
              <Alert tone="danger" title={`${d.akun_tanpa_pemetaan.length} akun belum dipetakan ke No. Akun Accurate — ekspor diblokir`}>
                {d.akun_tanpa_pemetaan.map((a) => `${a.kode} ${a.nama}`).join(" · ")}. Isi di tab Pemetaan akun, atau izinkan pemakaian kode SIMRS di Pengaturan.
              </Alert>
            )}
            {d.akun_kode_simrs.length > 0 && (
              <Alert tone="info">{d.akun_kode_simrs.length} akun memakai kode SIMRS sebagai No. Akun Accurate ({d.akun_kode_simrs.slice(0, 8).map((a) => a.kode).join(", ")}{d.akun_kode_simrs.length > 8 ? ", …" : ""}). Pastikan nomor itu ada di Accurate, atau baris tersebut gagal diimpor.</Alert>
            )}
            {d.peringatan.map((p) => <Alert key={p.kode} tone={p.tingkat === "info" ? "info" : "warning"}>{p.pesan}</Alert>)}
          </div>
          {d.contoh.length > 0 && (
            <div className="scrollbar-thin mt-4 max-h-80 overflow-auto rounded-xl border border-border">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-surface-2"><tr>{d.kolom.map((k, i) => <th key={i} className="whitespace-nowrap px-2 py-1.5 text-left font-semibold">{k}</th>)}</tr></thead>
                <tbody>{d.contoh.map((b, i) => <tr key={i} className="border-t border-border/60">{b.map((c, j) => <td key={j} className={`whitespace-nowrap px-2 py-1 ${typeof c === "number" ? "text-right tabular-nums" : ""}`}>{typeof c === "number" ? c.toLocaleString("id-ID", { maximumFractionDigits: 2 }) : c}</td>)}</tr>)}</tbody>
              </table>
            </div>
          )}
          {d.contoh.length > 0 && d.jumlah_baris > d.contoh.length && <p className="mt-1 text-xs text-muted">Menampilkan {d.contoh.length} dari {angka(d.jumlah_baris)} baris.</p>}
          <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
            {!sama && <span className="text-xs text-warning">Isian berubah — periksa ulang dulu.</span>}
            {can("akuntansi.jurnal") && (
              <Button icon={<Download />} loading={buat.isPending} disabled={!sama || !d.jumlah_jurnal || d.akun_tanpa_pemetaan.length > 0} onClick={kirim}>
                Buat batch & unduh
              </Button>
            )}
          </div>
        </Card>
      )}

      <Alert tone="info" title="Cara impor di Accurate Online">
        Buku Besar → Jurnal Umum → Daftar Jurnal Umum → Impor Data → Impor dari File → pilih berkas → Mulai Impor. Bila ada baris gagal, klik &quot;Unduh Data Gagal&quot;,
        perbaiki sebabnya (biasanya No. akun belum ada di Accurate), lalu batalkan batch di tab Riwayat dan ekspor ulang — jangan impor ulang berkas yang sebagian sudah masuk.
      </Alert>
    </div>
  );
}

function Statistik({ label, nilai }: { label: string; nilai: ReactNode }) {
  return (
    <div className="rounded-xl border border-border p-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-0.5 text-lg font-bold tabular-nums">{nilai}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab Riwayat ekspor
// ---------------------------------------------------------------------------
function RiwayatEkspor() {
  const { can, user } = useAuth();
  const confirm = useConfirm();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const [lihat, setLihat] = useState<number | null>(null);
  const { data, isLoading, error, refetch } = useAktList<Batch>("/accurate/ekspor", { page, limit: 20, status });
  const batal = useAktMutation<{ id: number; alasan: string }>("post", (b) => `/accurate/ekspor/${b.id}/batal`);
  const [unduh, setUnduh] = useState<number | null>(null);

  const doUnduh = async (id: number, fmt: "xlsx" | "csv") => {
    setUnduh(id);
    try { await unduhBatch(id, fmt); refetch(); } catch (e) { toastGagal(e); } finally { setUnduh(null); }
  };
  const doBatal = async (b: Batch) => {
    const r = await confirm({
      title: `Batalkan batch ${b.no_batch}?`,
      description: "Jurnalnya dilepas dan akan ikut di ekspor berikutnya. Lakukan HANYA bila berkas ini belum masuk ke Accurate (atau sudah dihapus di Accurate) — bila tidak, jurnal akan tercatat ganda.",
      reason: true,
      tone: "danger",
    });
    if (!r || typeof r !== "object") return;
    try { await batal.mutateAsync({ id: b.id, alasan: r.reason }); toast.success("Batch dibatalkan"); } catch (e) { toastGagal(e); }
  };

  const columns: Column<Batch>[] = [
    { key: "no", header: "Batch", cell: (b) => (<div><p className="tabular whitespace-nowrap font-semibold">{b.no_batch}</p><p className="text-xs text-muted">{tanggalJam(b.dibuat_at)} · {b.dibuat_nama ?? "-"}</p></div>) },
    { key: "rentang", header: "Rentang", cell: (b) => (<div><p>{tanggalSingkat(b.dari)} – {tanggalSingkat(b.sampai)}</p><p className="text-xs text-muted">{b.mode === "RINGKAS" ? "Ringkas" : "Per transaksi"}{b.saldo_awal ? " · + saldo awal" : ""}</p></div>) },
    { key: "isi", header: "Isi", cell: (b) => <span className="text-xs">{angka(b.jumlah_jurnal)} jurnal · {angka(b.jumlah_bukti)} bukti · {angka(b.jumlah_baris)} baris{b.jumlah_bagian > 1 ? ` · ${b.jumlah_bagian} berkas` : ""}</span>, hideOnMobile: true },
    { key: "total", header: "Total", align: "right", cell: (b) => <Rp v={b.total} /> },
    { key: "status", header: "Status", cell: (b) => b.status === "AKTIF" ? <Badge tone={b.diunduh_at ? "success" : "warning"}>{b.diunduh_at ? "Diunduh" : "Belum diunduh"}</Badge> : <Badge tone="neutral">Dibatalkan</Badge> },
    {
      key: "aksi", header: "", align: "right", cell: (b) => (
        <div className="flex justify-end gap-1">
          <Button size="xs" variant="ghost" onClick={() => setLihat(b.id)}>Rincian</Button>
          {b.status === "AKTIF" && can("akuntansi.jurnal") && (<>
            <Button size="xs" variant="outline" icon={<Download />} loading={unduh === b.id} onClick={() => doUnduh(b.id, "xlsx")}>xlsx</Button>
            <Button size="xs" variant="ghost" onClick={() => doUnduh(b.id, "csv")}>csv</Button>
          </>)}
          {b.status === "AKTIF" && (can("akuntansi.setujui") || (can("akuntansi.jurnal") && b.dibuat_oleh === user?.id)) && (
            <Button size="xs" variant="danger-ghost" icon={<Ban />} onClick={() => doBatal(b)}>Batalkan</Button>
          )}
        </div>
      ),
    },
  ];
  return (
    <Card>
      <CardHeader title="Riwayat ekspor" description="Unduhan ulang selalu identik dengan isi saat batch dibuat." actions={<Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} options={[{ value: "", label: "Semua status" }, { value: "AKTIF", label: "Aktif" }, { value: "DIBATALKAN", label: "Dibatalkan" }]} />} />
      <DataTable columns={columns} rows={data?.data} rowKey={(b) => b.id} loading={isLoading} error={error ? String(error) : null} onRetry={refetch} empty="Belum ada ekspor" />
      <Pagination meta={data?.meta} onPageChange={setPage} />
      {lihat && <DetailBatch id={lihat} onClose={() => setLihat(null)} />}
    </Card>
  );
}

function DetailBatch({ id, onClose }: { id: number; onClose: () => void }) {
  const { data } = useAkt<BatchDetail>(`/accurate/ekspor/${id}`);
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={data ? `Batch ${data.no_batch}` : "Batch"} size="lg">
      {!data ? <Spinner /> : (
        <div className="space-y-3">
          {data.status === "DIBATALKAN" && <Alert tone="warning">Dibatalkan {tanggalJam(data.dibatalkan_at)} — {data.alasan_batal}. Jurnalnya sudah dilepas untuk ekspor berikutnya.</Alert>}
          {data.jurnal.length > 0 && (
            <div className="scrollbar-thin max-h-[60vh] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-surface text-xs text-muted"><tr><th className="py-1 text-left">Tanggal</th><th className="text-left">No. jurnal</th><th className="text-left">Sumber</th><th className="text-left">No. bukti Accurate</th><th className="text-right">Total</th></tr></thead>
                <tbody>{data.jurnal.map((j) => (
                  <tr key={j.id} className="border-t border-border/60">
                    <td className="py-1">{tanggalSingkat(j.tanggal)}</td>
                    <td className="tabular">{j.no_jurnal}{j.status === "DIBATALKAN" && <Badge tone="neutral" className="ml-1">dibatalkan</Badge>}</td>
                    <td className="text-xs">{LABEL_SUMBER[j.sumber] ?? j.sumber}</td>
                    <td className="tabular text-xs">{j.no_bukti}</td>
                    <td className="text-right"><Rp v={j.total} /></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          {data.jurnal.length >= 2000 && <p className="text-xs text-muted">Menampilkan 2.000 jurnal pertama.</p>}
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Tab Impor
// ---------------------------------------------------------------------------
type HasilPratinjau = { jumlah_bukti: number; siap: number; bermasalah: number; bukti: { no_bukti: string; tanggal: string; keterangan: string; jumlah_baris: number; total: number; galat: string[]; peringatan: string[]; baris: { kode: string; nama: string; debit: number; kredit: number }[] }[] };
const PETA_LABEL: [keyof PetaKolom, string, boolean][] = [
  ["no_bukti", "No. bukti", true], ["tanggal", "Tanggal", true], ["no_akun", "No. akun", true],
  ["keterangan", "Keterangan", false], ["catatan", "Catatan baris", false],
];

function ImporPanel() {
  const { can } = useAuth();
  const [berkas, setBerkas] = useState<{ nama: string; data: NilaiSel[][] } | null>(null);
  const [barisJudul, setBarisJudul] = useState(0);
  const [peta, setPeta] = useState<PetaKolom | null>(null);
  const [mode, setMode] = useState<ModeNilai>("dk");
  const [formatTgl, setFormatTgl] = useState<FormatTgl>("DD/MM/YYYY");
  const [desimal, setDesimal] = useState<"," | ".">(",");
  const [isiKeBawah, setIsiKeBawah] = useState(true);
  const [statusJurnal, setStatusJurnal] = useState<"DIAJUKAN" | "DRAFT">("DIAJUKAN");
  const [hasil, setHasil] = useState<{ kunci: string; data: HasilPratinjau } | null>(null);
  const [muat, setMuat] = useState(false);
  const impor = useAktMutation<{ baris: BarisImpor[]; nama_berkas: string; status: string }, { no_batch: string; jumlah_bukti: number; jumlah_lewat: number }>("post", "/accurate/impor");
  const [riwayatKunci, setRiwayatKunci] = useState(0);

  const pilih = async (file: File | undefined) => {
    if (!file) return;
    setMuat(true);
    try {
      const data = await bacaBerkas(file);
      if (!data.length) throw new Error("Berkas kosong");
      const t = tebakPeta(data);
      setBerkas({ nama: file.name, data });
      setBarisJudul(t.barisJudul);
      setPeta(t.peta);
      setMode(t.mode);
      setHasil(null);
    } catch (e) {
      toastGagal(e);
    } finally {
      setMuat(false);
    }
  };

  const judul = useMemo(() => (berkas?.data[barisJudul] ?? []).map((c, i) => ({ value: String(i), label: `${String.fromCharCode(65 + (i % 26))}${i >= 26 ? Math.floor(i / 26) : ""} · ${c instanceof Date ? c.toISOString().slice(0, 10) : String(c ?? "").trim() || "(tanpa judul)"}` })), [berkas, barisJudul]);
  const norm = useMemo(() => (berkas && peta ? normalisasi(berkas.data, { barisJudul, peta, mode, formatTgl, desimal, isiKeBawah }) : null), [berkas, peta, barisJudul, mode, formatTgl, desimal, isiKeBawah]);
  const kunci = JSON.stringify([berkas?.nama, barisJudul, peta, mode, formatTgl, desimal, isiKeBawah]);
  const kurang = peta ? [...PETA_LABEL.filter(([, , w]) => w).map(([k]) => k), ...(mode === "dk" ? ["debit", "kredit"] : mode === "tipe" ? ["nilai", "tipe"] : ["nilai"])].filter((k) => peta[k as keyof PetaKolom] < 0) : [];
  const segar = hasil?.kunci === kunci ? hasil.data : null;

  const periksa = async () => {
    if (!norm?.baris.length) return toast.error("Tidak ada baris yang terbaca — periksa pemetaan kolom");
    if (norm.baris.length > 10000) return toast.error("Maksimal 10.000 baris per impor — pecah berkasnya");
    try {
      const r = await api.post<HasilPratinjau>("/akuntansi/accurate/impor/pratinjau", { baris: norm.baris });
      setHasil({ kunci, data: r });
    } catch (e) {
      toastGagal(e);
    }
  };
  const jalankan = async () => {
    if (!norm || !berkas) return;
    try {
      const r = await impor.mutateAsync({ baris: norm.baris, nama_berkas: berkas.nama, status: statusJurnal });
      toast.success(`${r.no_batch}: ${r.jumlah_bukti} jurnal dibuat${r.jumlah_lewat ? `, ${r.jumlah_lewat} bukti dilewati` : ""}`);
      setBerkas(null);
      setHasil(null);
      setRiwayatKunci((k) => k + 1);
    } catch (e) {
      toastGagal(e);
    }
  };

  const ubahPeta = (k: keyof PetaKolom, v: string) => peta && setPeta({ ...peta, [k]: v === "" ? -1 : Number(v) });
  const pilihKolom = (k: keyof PetaKolom, label: string, wajib: boolean) => (
    <Field key={k} label={label} required={wajib}>
      <Select value={peta && peta[k] >= 0 ? String(peta[k]) : ""} onChange={(e) => ubahPeta(k, e.target.value)} options={[{ value: "", label: wajib ? "— pilih kolom —" : "(tidak ada)" }, ...judul]} />
    </Field>
  );

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Impor jurnal dari Accurate" description="Berkas Excel/CSV jurnal dari Accurate (mis. hasil ekspor Daftar/Rincian Jurnal Umum). Tiap No. bukti menjadi satu jurnal SIMRS bersumber Impor Accurate." icon={<Upload />} />
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-border px-4 py-3 text-sm font-semibold hover:bg-surface-2">
            <FileUp className="size-4" /> {berkas ? berkas.nama : "Pilih berkas .xlsx / .csv"}
            <input type="file" accept=".xlsx,.csv,.txt" className="sr-only" onChange={(e) => { void pilih(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
          {muat && <Spinner />}
          {berkas && <span className="text-xs text-muted">{angka(berkas.data.length)} baris di berkas</span>}
        </div>

        {berkas && peta && (
          <div className="mt-4 space-y-4">
            <FormGrid cols={4}>
              <Field label="Baris judul kolom ke-" hint="Baris berisi nama kolom"><Input type="number" min={1} max={Math.min(50, berkas.data.length)} value={barisJudul + 1} onChange={(e) => setBarisJudul(Math.max(0, Math.min(berkas.data.length - 1, Number(e.target.value) - 1)))} /></Field>
              <Field label="Bentuk nilai">
                <Select value={mode} onChange={(e) => setMode(e.target.value as ModeNilai)} options={[{ value: "dk", label: "Kolom Debit & Kredit" }, { value: "bertanda", label: "Satu kolom nilai (+ debit / − kredit)" }, { value: "tipe", label: "Nilai + kolom tipe (D/K)" }]} />
              </Field>
              <Field label="Format tanggal teks"><Select value={formatTgl} onChange={(e) => setFormatTgl(e.target.value as FormatTgl)} options={[{ value: "DD/MM/YYYY", label: "DD/MM/YYYY" }, { value: "MM/DD/YYYY", label: "MM/DD/YYYY" }, { value: "YYYY-MM-DD", label: "YYYY-MM-DD" }]} /></Field>
              <Field label="Pemisah desimal (angka teks)"><Select value={desimal} onChange={(e) => setDesimal(e.target.value as "," | ".")} options={[{ value: ",", label: "Koma — 1.250.000,50" }, { value: ".", label: "Titik — 1,250,000.50" }]} /></Field>
            </FormGrid>
            <FormGrid cols={4}>
              {PETA_LABEL.slice(0, 3).map(([k, l, w]) => pilihKolom(k, l, w))}
              {mode === "dk" ? <>{pilihKolom("debit", "Debit", true)}{pilihKolom("kredit", "Kredit", true)}</> : mode === "tipe" ? <>{pilihKolom("nilai", "Nilai", true)}{pilihKolom("tipe", "Tipe D/K", true)}</> : pilihKolom("nilai", "Nilai bertanda", true)}
              {PETA_LABEL.slice(3).map(([k, l, w]) => pilihKolom(k, l, w))}
            </FormGrid>
            <Switch checked={isiKeBawah} onChange={setIsiKeBawah} label="No. bukti, tanggal & keterangan kosong = sama dengan baris di atasnya" />
            {kurang.length > 0 && <Alert tone="warning">Pilih kolom wajib: {kurang.join(", ")}.</Alert>}
            {norm && kurang.length === 0 && (
              <p className="text-sm text-muted">
                Terbaca {angka(norm.baris.length)} baris jurnal ({angka(new Set(norm.baris.map((b) => b.no_bukti)).size)} bukti){norm.dilewati ? ` · ${norm.dilewati} baris tanpa No. akun diabaikan` : ""}{norm.galat.length ? ` · ${norm.galat.length} baris bermasalah` : ""}.
              </p>
            )}
            {norm && norm.galat.length > 0 && kurang.length === 0 && (
              <Alert tone="warning" title="Baris tidak terbaca (tidak ikut diimpor)">
                <ul className="list-disc pl-5 text-xs">{norm.galat.slice(0, 15).map((g) => <li key={g}>{g}</li>)}</ul>
                {norm.galat.length > 15 && <p className="text-xs">…dan {norm.galat.length - 15} lainnya</p>}
              </Alert>
            )}
            <div className="flex justify-end"><Button variant="outline" icon={<Eye />} disabled={kurang.length > 0} onClick={periksa}>Periksa ke server</Button></div>
          </div>
        )}
      </Card>

      {segar && (
        <Card>
          <CardHeader title="Pratinjau impor" description={`${segar.siap} bukti siap · ${segar.bermasalah} bermasalah (dilewati)`} />
          <div className="scrollbar-thin max-h-[50vh] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-surface text-xs text-muted [&_th]:px-2"><tr><th className="py-1 text-left">No. bukti</th><th className="text-left">Tanggal</th><th className="text-left">Keterangan / akun</th><th className="text-right">Total</th><th className="w-1/3 text-left">Status</th></tr></thead>
              <tbody>{segar.bukti.map((b) => (
                <tr key={b.no_bukti} className="border-t border-border/60 align-top [&_td]:px-2">
                  <td className="py-1.5 tabular">{b.no_bukti}</td>
                  <td className="whitespace-nowrap">{tanggalSingkat(b.tanggal)}</td>
                  <td><p>{b.keterangan}</p><p className="text-xs text-muted">{b.baris.map((l) => `${l.kode} ${l.debit ? "D" : "K"} ${(l.debit || l.kredit).toLocaleString("id-ID")}`).join(" · ")}</p></td>
                  <td className="whitespace-nowrap text-right"><Rp v={b.total} /></td>
                  <td>{b.galat.length ? <span className="text-xs text-danger">{b.galat.join("; ")}</span> : <><Badge tone="success">Siap</Badge>{b.peringatan.length > 0 && <p className="mt-1 text-xs text-warning">{b.peringatan.join("; ")}</p>}</>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {can("akuntansi.jurnal") && segar.siap > 0 && (
            <div className="mt-4 flex flex-wrap items-end justify-end gap-3">
              <Field label="Status jurnal hasil impor" className="w-72">
                <Select value={statusJurnal} onChange={(e) => setStatusJurnal(e.target.value as "DIAJUKAN" | "DRAFT")} options={[{ value: "DIAJUKAN", label: "Langsung diajukan ke persetujuan" }, { value: "DRAFT", label: "Draf (periksa dulu)" }]} />
              </Field>
              <Button icon={<Upload />} loading={impor.isPending} onClick={jalankan}>Impor {segar.siap} bukti</Button>
            </div>
          )}
          <Alert tone="info" className="mt-3">Jurnal hasil impor baru membukukan setelah disetujui pengguna lain di menu Persetujuan Jurnal. Bukti yang sama tidak bisa diimpor dua kali; bukti yang berasal dari ekspor SIMRS otomatis dilewati. Jurnal impor hanya masuk buku besar — tidak mengubah kartu piutang, utang pemasok, atau mutasi kas/bank SIMRS; transaksi seperti itu sebaiknya dicatat lewat menunya di SIMRS.</Alert>
        </Card>
      )}

      <RiwayatImpor key={riwayatKunci} />
    </div>
  );
}

function RiwayatImpor() {
  const [page, setPage] = useState(1);
  const { data, isLoading } = useAktList<{ id: number; no_batch: string; nama_berkas: string | null; status_jurnal: string; jumlah_bukti: number; jumlah_lewat: number; total: number; dibuat_at: string; dibuat_nama: string | null; jurnal_tersisa: number }>("/accurate/impor", { page, limit: 10 });
  if (!isLoading && !data?.data.length) return null;
  return (
    <Card>
      <CardHeader title="Riwayat impor" />
      <DataTable
        rows={data?.data}
        loading={isLoading}
        rowKey={(r) => r.id}
        columns={[
          { key: "no", header: "Batch", cell: (r) => (<div><p className="tabular font-semibold">{r.no_batch}</p><p className="text-xs text-muted">{tanggalJam(r.dibuat_at)} · {r.dibuat_nama ?? "-"}</p></div>) },
          { key: "berkas", header: "Berkas", cell: (r) => <span className="text-xs">{r.nama_berkas ?? "-"}</span>, hideOnMobile: true },
          { key: "isi", header: "Hasil", cell: (r) => <span className="text-xs">{r.jumlah_bukti} jurnal ({r.status_jurnal.toLowerCase()}){r.jumlah_lewat ? ` · ${r.jumlah_lewat} dilewati` : ""}{r.jurnal_tersisa < r.jumlah_bukti ? ` · ${r.jumlah_bukti - r.jurnal_tersisa} draf dihapus` : ""}</span> },
          { key: "total", header: "Total", align: "right", cell: (r) => <Rp v={r.total} /> },
        ]}
      />
      <Pagination meta={data?.meta} onPageChange={setPage} />
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Tab Pemetaan akun
// ---------------------------------------------------------------------------
type AkunPeta = { id: number; kode: string; nama: string; tipe: string; aktif: number; no_akun: string | null };

function PemetaanPanel() {
  const { can } = useAuth();
  const [q, setQ] = useState("");
  const [belum, setBelum] = useState(false);
  const { data, isLoading } = useAktList<AkunPeta, { ganda: string[] }>("/accurate/akun", { q, belum: belum ? 1 : undefined });
  const simpan = useAktMutation<{ baris: { akun_id: number; no_akun: string | null }[] }, { simpan: number; hapus: number }>("put", "/accurate/akun");
  const [ubah, setUbah] = useState<Record<number, string>>({});
  const boleh = can("akuntansi.master");
  const rows = data?.data ?? [];
  const ganda = new Set(data?.meta?.ganda ?? []);
  const jumlahUbah = Object.keys(ubah).length;

  const kirim = async () => {
    try {
      const r = await simpan.mutateAsync({ baris: Object.entries(ubah).map(([id, v]) => ({ akun_id: Number(id), no_akun: v.trim() || null })) });
      toast.success(`${r.simpan} pemetaan disimpan${r.hapus ? `, ${r.hapus} dikosongkan` : ""}`);
      setUbah({});
    } catch (e) {
      toastGagal(e);
    }
  };
  const salinKode = () => {
    const baru: Record<number, string> = { ...ubah };
    for (const a of rows) if (!a.no_akun && baru[a.id] === undefined) baru[a.id] = a.kode;
    setUbah(baru);
  };

  return (
    <Card>
      <CardHeader
        title="Pemetaan akun SIMRS → Accurate"
        description="No. Akun Accurate untuk tiap akun rinci SIMRS. Kosong = memakai kode SIMRS (bila diizinkan di Pengaturan). Beberapa akun SIMRS boleh ke satu akun Accurate, tetapi impor balik dari akun itu jadi ambigu."
        actions={boleh && (<>
          <Button size="sm" variant="ghost" onClick={salinKode}>Isi kosong dengan kode SIMRS</Button>
          <Button size="sm" icon={<Save />} disabled={!jumlahUbah} loading={simpan.isPending} onClick={kirim}>Simpan{jumlahUbah ? ` (${jumlahUbah})` : ""}</Button>
        </>)}
      />
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <SearchInput value={q} onChange={setQ} placeholder="Cari kode / nama / No. Accurate" className="w-72" />
        <Switch checked={belum} onChange={setBelum} label="Hanya yang belum dipetakan" />
      </div>
      {isLoading ? <Spinner /> : (
        <div className="scrollbar-thin max-h-[65vh] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-surface text-xs text-muted"><tr><th className="py-1.5 text-left">Kode SIMRS</th><th className="text-left">Nama akun</th><th className="text-left">Tipe</th><th className="w-56 text-left">No. Akun Accurate</th></tr></thead>
            <tbody>{rows.map((a) => {
              const nilai = ubah[a.id] ?? a.no_akun ?? "";
              return (
                <tr key={a.id} className={`border-t border-border/60 ${a.aktif ? "" : "text-subtle"}`}>
                  <td className="py-1 tabular">{a.kode}</td>
                  <td>{a.nama}{!a.aktif && <Badge tone="neutral" className="ml-1">nonaktif</Badge>}</td>
                  <td className="text-xs">{a.tipe}</td>
                  <td>
                    <div className="flex items-center gap-1">
                      <Input value={nilai} disabled={!boleh} placeholder={a.kode} aria-label={`No. Accurate ${a.kode}`} className="h-8 tabular" maxLength={30} onChange={(e) => setUbah({ ...ubah, [a.id]: e.target.value.replace(/\s/g, "") })} />
                      {a.no_akun && ganda.has(a.no_akun) && <AlertTriangle className="size-4 shrink-0 text-warning" aria-label="Dipakai lebih dari satu akun" />}
                    </div>
                  </td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Tab Pengaturan
// ---------------------------------------------------------------------------
function PengaturanPanel() {
  const { can } = useAuth();
  const { data } = useAkt<{ accurate: SetAccurate }>("/pengaturan");
  if (!data) return <Spinner />;
  return <FormPengaturan awal={data.accurate} boleh={can("akuntansi.master")} />;
}

function FormPengaturan({ awal, boleh }: { awal: SetAccurate; boleh: boolean }) {
  const [s, setS] = useState<SetAccurate>(awal);
  const simpan = useAktMutation<SetAccurate>("put", "/pengaturan/accurate");
  const kol = s.kolom;
  const setKol = (k: Kolom[]) => setS({ ...s, kolom: k });
  const geser = (i: number, d: number) => {
    const k = [...kol];
    const j = i + d;
    if (j < 0 || j >= k.length) return;
    [k[i], k[j]] = [k[j], k[i]];
    setKol(k);
  };
  const kirim = async () => {
    try { await simpan.mutateAsync({ ...s, mulai_tanggal: s.mulai_tanggal || null }); toast.success("Pengaturan Accurate disimpan"); } catch (e) { toastGagal(e); }
  };
  return (
    <Card>
      <CardHeader title="Pengaturan berkas Accurate" description="Unduh templat Impor Jurnal Umum dari Accurate RS Anda, lalu samakan JUDUL dan URUTAN kolom di bawah persis seperti templat itu." actions={boleh && <Button size="sm" icon={<Save />} loading={simpan.isPending} onClick={kirim}>Simpan</Button>} />
      <FormGrid cols={4}>
        <Field label="Format tanggal"><Select disabled={!boleh} value={s.format_tanggal} onChange={(e) => setS({ ...s, format_tanggal: e.target.value })} options={["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD", "DD-MM-YYYY"].map((v) => ({ value: v, label: v }))} /></Field>
        <Field label="Awalan No. bukti" hint="mis. SIM- (maks. 10)"><Input disabled={!boleh} maxLength={10} value={s.awalan_bukti} onChange={(e) => setS({ ...s, awalan_bukti: e.target.value })} /></Field>
        <Field label="Maks. baris per berkas" hint="Disarankan ≤ 1.000"><Input disabled={!boleh} type="number" min={50} max={10000} value={s.maks_baris_berkas} onChange={(e) => setS({ ...s, maks_baris_berkas: Number(e.target.value) })} /></Field>
        <Field label="Mulai tanggal" hint="Jurnal sebelumnya sudah ada di Accurate"><Input disabled={!boleh} type="date" value={s.mulai_tanggal ?? ""} onChange={(e) => setS({ ...s, mulai_tanggal: e.target.value || null })} /></Field>
      </FormGrid>
      <div className="mt-3"><Switch disabled={!boleh} checked={s.pakai_kode_simrs} onChange={(v) => setS({ ...s, pakai_kode_simrs: v })} label="Akun tanpa pemetaan memakai kode SIMRS sebagai No. Akun Accurate" /></div>

      <p className="mb-2 mt-5 text-sm font-semibold">Kolom berkas (urut kiri → kanan)</p>
      <div className="space-y-2">
        {kol.map((k, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <span className="w-8 text-center text-xs font-semibold text-muted">{String.fromCharCode(65 + i)}</span>
            <Input disabled={!boleh} aria-label={`Judul kolom ${i + 1}`} className="w-56" value={k.judul} maxLength={60} onChange={(e) => setKol(kol.map((x, j) => (j === i ? { ...x, judul: e.target.value } : x)))} />
            <Select disabled={!boleh} aria-label={`Isi kolom ${i + 1}`} className="w-72" value={k.isi} onChange={(e) => setKol(kol.map((x, j) => (j === i ? { ...x, isi: e.target.value } : x)))} options={ISI_KOLOM} />
            {boleh && (<>
              <Button size="xs" variant="ghost" icon={<ArrowUp />} aria-label="Naik" disabled={i === 0} onClick={() => geser(i, -1)} />
              <Button size="xs" variant="ghost" icon={<ArrowDown />} aria-label="Turun" disabled={i === kol.length - 1} onClick={() => geser(i, 1)} />
              <Button size="xs" variant="danger-ghost" icon={<Trash2 />} aria-label="Hapus kolom" disabled={kol.length <= 3} onClick={() => setKol(kol.filter((_, j) => j !== i))} />
            </>)}
          </div>
        ))}
      </div>
      {boleh && kol.length < 20 && <Button size="sm" variant="outline" className="mt-2" icon={<Plus />} onClick={() => setKol([...kol, { isi: "kosong", judul: "Kolom baru" }])}>Tambah kolom</Button>}
      <Alert tone="info" className="mt-4">
        Wajib ada: Nomor bukti, Tanggal, No. akun, dan nilai (Debit + Kredit, atau Nilai bertanda, atau Nilai + Tipe). Kolom templat yang tidak dipakai SIMRS (mis. kurs, proyek) isi dengan &quot;(kolom kosong)&quot; agar urutannya tetap sama.
        Kolom Departemen memakai nama unit SIMRS — nama itu harus sudah ada sebagai departemen di Accurate.
      </Alert>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Halaman
// ---------------------------------------------------------------------------
export function AccuratePage() {
  const { can } = useAuth();
  const [tab, setTab] = useState(can("akuntansi.jurnal") ? "ekspor" : "riwayat");
  return (
    <div className="space-y-4">
      <PageHeader title="Integrasi Accurate" description="Kirim jurnal SIMRS ke Accurate Online dan ambil jurnal dari Accurate — lewat berkas Excel/CSV." />
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "ekspor", label: "Ekspor ke Accurate", hidden: !can("akuntansi.jurnal") },
          { value: "riwayat", label: "Riwayat ekspor" },
          { value: "impor", label: "Impor dari Accurate", hidden: !can("akuntansi.jurnal") },
          { value: "akun", label: "Pemetaan akun" },
          { value: "pengaturan", label: "Pengaturan" },
        ]}
      >
        <div className="mt-4">
          <TabPanel value="ekspor"><EksporPanel onSelesai={() => setTab("riwayat")} /></TabPanel>
          <TabPanel value="riwayat"><RiwayatEkspor /></TabPanel>
          <TabPanel value="impor"><ImporPanel /></TabPanel>
          <TabPanel value="akun"><PemetaanPanel /></TabPanel>
          <TabPanel value="pengaturan"><PengaturanPanel /></TabPanel>
        </div>
      </Tabs>
    </div>
  );
}
