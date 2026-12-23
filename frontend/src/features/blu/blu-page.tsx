"use client";

/**
 * KEUANGAN BLU/BLUD — laporan basis SAP (LRA, LO, Neraca, LPE, LAK, LP-SAL, CaLK), pemetaan akun
 * SAK ↔ pos SAP, SP3B & ekspor SIPD-BLUD/SAKTI. Semua angka diturunkan dari jurnal yang ada.
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Download, FileText, Plus, Printer, RotateCcw, Save } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { downloadFromApi } from "@/lib/download";
import { tanggalJam, tanggalSingkat, toInputDate } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, DescList, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Badge, type Tone } from "@/components/ui/badge";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { BalanceIndicator, ExportPrint, Rp } from "@/features/akuntansi/components";
import { JUDUL_LAPORAN, useBlu, useBluAksi, type BarisPemetaan, type Bentuk, type Calk, type DataLaporan, type JenisLaporan, type PengaturanBlu, type PosSap, type Sp3b } from "./api";
import { susunTabel, TabelSap } from "./tampilan-sap";

const JENIS: JenisLaporan[] = ["lra", "lo", "neraca", "lpe", "lak", "sal"];
const tahunIni = new Date().getFullYear();

// ---------------------------------------------------------------------------
// Laporan
// ---------------------------------------------------------------------------
function LaporanTab() {
  const [s, setS] = useUrlState({ jenis: "lra", dari: `${tahunIni}-01-01`, sampai: toInputDate() });
  const jenis = (JENIS.includes(s.jenis as JenisLaporan) ? s.jenis : "lra") as JenisLaporan;
  const { data, isLoading, error, refetch } = useBlu<{ kini: DataLaporan }>(`/laporan/${jenis}`, { dari: s.dari, sampai: s.sampai });
  const tabel = useMemo(() => (data ? susunTabel(jenis, data.kini) : null), [data, jenis]);
  const beda = s.dari.slice(0, 4) !== s.sampai.slice(0, 4);
  const href = `/cetak/blu/${jenis}?dari=${s.dari}&sampai=${s.sampai}`;
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
        <Field label="Laporan" className="w-full sm:w-72"><Select value={jenis} onChange={(e) => setS({ jenis: e.target.value })} options={JENIS.map((j) => ({ value: j, label: JUDUL_LAPORAN[j] }))} /></Field>
        <Field label={jenis === "neraca" ? "Tahun anggaran mulai" : "Dari"} error={beda ? "Harus tahun yang sama" : undefined}><Input type="date" value={s.dari} max={s.sampai} onChange={(e) => setS({ dari: e.target.value })} /></Field>
        <Field label={jenis === "neraca" ? "Per tanggal" : "Sampai"}><Input type="date" value={s.sampai} min={s.dari} onChange={(e) => setS({ sampai: e.target.value })} /></Field>
        <div className="ml-auto flex flex-wrap gap-2">
          {jenis === "lra" && (
            <>
              <Button size="sm" variant="outline" icon={<Download />} disabled={beda} onClick={() => downloadFromApi("/blu/laporan/lra/ekspor", { dari: s.dari, sampai: s.sampai, profil: "SIPD_BLUD", format: "csv" }).catch((e) => toast.error(errorMessage(e)))}>CSV SIPD-BLUD</Button>
              <Button size="sm" variant="outline" icon={<Download />} disabled={beda} onClick={() => downloadFromApi("/blu/laporan/lra/ekspor", { dari: s.dari, sampai: s.sampai, profil: "SAKTI", format: "xlsx" }).catch((e) => toast.error(errorMessage(e)))}>XLSX SAKTI</Button>
            </>
          )}
          {tabel && (
            <ExportPrint
              filename={`${jenis}-sap-${s.dari}-${s.sampai}`}
              printHref={href}
              sheets={() => [{ name: jenis.toUpperCase(), title: JUDUL_LAPORAN[jenis], subtitle: `${s.dari} s.d. ${s.sampai}`, tanpaTotal: true, columns: [{ header: "Kode resmi", key: "kode", width: 16 }, { header: "Uraian", key: "uraian", width: 50 }, ...tabel.kolom.map((k, i) => ({ header: k, key: `n${i}`, format: "rupiah" as const })), ...(tabel.persen ? [{ header: "%", key: "persen", format: "number" as const }] : [])], rows: tabel.baris.map((b) => ({ kode: b.kode ?? "", uraian: `${"  ".repeat(b.depth ?? 0)}${b.uraian}`, persen: b.persen, ...Object.fromEntries(b.nilai.map((n, i) => [`n${i}`, n])) })) }]}
            />
          )}
        </div>
      </div>
      <div className="p-4">
        {beda ? <Alert tone="warning">Laporan SAP disusun per tahun anggaran — pilih rentang dalam satu tahun.</Alert>
          : error ? <ErrorState message={errorMessage(error)} onRetry={refetch} />
          : isLoading || !tabel ? <Spinner />
          : (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">{tabel.cocok.map((c) => <BalanceIndicator key={c.label} ok={c.ok} labelOk={c.label} labelBad={`${c.label}: TIDAK COCOK`} />)}</div>
              {jenis === "lra" && !(data!.kini as { anggaran: unknown }).anggaran && <Alert tone="info">Belum ada anggaran DISETUJUI untuk tahun {s.sampai.slice(0, 4)} — kolom anggaran bernilai 0. Susun di Akuntansi → Anggaran & Realisasi.</Alert>}
              <TabelSap tabel={tabel} />
            </div>
          )}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Pemetaan & pos
// ---------------------------------------------------------------------------
const LO_SAH: Record<string, string[]> = { PENDAPATAN: ["PENDAPATAN_LO", "NONOP", "LUAR_BIASA"], BEBAN: ["BEBAN", "NONOP", "LUAR_BIASA"] };
const NERACA_SAH: Record<string, string[]> = { ASET: ["ASET_LANCAR", "INVESTASI", "ASET_TETAP", "ASET_LAINNYA"], LIABILITAS: ["KEWAJIBAN_PENDEK", "KEWAJIBAN_PANJANG"], EKUITAS: ["EKUITAS"] };

function EditPemetaan({ row, pos, onClose }: { row: BarisPemetaan | null; pos: PosSap[]; onClose: () => void }) {
  const [f, setF] = useState({ lra: "", lo: "", neraca: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const aksi = useBluAksi();
  useEffect(() => {
    if (row) {
      setF({ lra: row.lra ? String(row.lra.id) : "", lo: row.lo ? String(row.lo.id) : "", neraca: row.neraca ? String(row.neraca.id) : "" });
      setErr({});
    }
  }, [row]);
  if (!row) return null;
  const labaRugi = row.tipe === "PENDAPATAN" || row.tipe === "BEBAN";
  const opsi = (lap: string, sah?: string[]) => pos.filter((p) => p.laporan === lap && (!sah || sah.includes(p.kelompok))).map((p) => ({ value: String(p.id), label: `${p.nama}${p.kode_resmi ? ` (${p.kode_resmi})` : ""}` }));
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (labaRugi && !f.lo) e["lo"] = "Wajib untuk akun laba rugi";
    if (!labaRugi && !f.neraca) e["neraca"] = "Wajib untuk akun neraca";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await aksi.mutateAsync({ method: "put", path: "/pemetaan", body: { items: [{ akun_id: row.akun_id, lra_pos_id: f.lra ? Number(f.lra) : null, lo_pos_id: labaRugi ? Number(f.lo) : null, neraca_pos_id: labaRugi ? null : Number(f.neraca) }] } });
      toast.success("Pemetaan disimpan");
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: (m) => setErr({ lra: m["items.0.lra_pos_id"], lo: m["items.0.lo_pos_id"], neraca: m["items.0.neraca_pos_id"] }) });
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`Pemetaan ${row.kode}`} description={row.nama}
      onSubmit={simpan}
      footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" loading={aksi.isPending} icon={<Save />}>Simpan</Button></>}>
      <FormGrid cols={1}>
        {!row.kas && <Field label="Pos LRA (arus kas melawan akun ini)" hint="Kosongkan bila akun non-kas (tidak masuk LRA)" error={err.lra}><Select value={f.lra} onChange={(e) => setF({ ...f, lra: e.target.value })} placeholder="— Tidak masuk LRA —" options={opsi("LRA")} /></Field>}
        {labaRugi ? (
          <Field label="Pos Laporan Operasional" required error={err.lo}><Select value={f.lo} invalid={!!err.lo} onChange={(e) => setF({ ...f, lo: e.target.value })} placeholder="— Pilih pos LO —" options={opsi("LO", LO_SAH[row.tipe])} /></Field>
        ) : (
          <Field label="Pos Neraca" required error={err.neraca}><Select value={f.neraca} invalid={!!err.neraca} onChange={(e) => setF({ ...f, neraca: e.target.value })} placeholder="— Pilih pos Neraca —" options={opsi("NERACA", NERACA_SAH[row.tipe])} /></Field>
        )}
      </FormGrid>
    </Modal>
  );
}

function EditPos({ pos, baru, onClose }: { pos: PosSap | null; baru: boolean; onClose: () => void }) {
  const [f, setF] = useState({ kode: "", kode_resmi: "", nama: "", laporan: "LRA", kelompok: "PENDAPATAN", urutan: "500" });
  const [err, setErr] = useState<Record<string, string>>({});
  const aksi = useBluAksi();
  useEffect(() => {
    if (pos) setF({ kode: pos.kode, kode_resmi: pos.kode_resmi ?? "", nama: pos.nama, laporan: pos.laporan, kelompok: pos.kelompok, urutan: String(pos.urutan) });
    else if (baru) setF({ kode: "LRA.", kode_resmi: "", nama: "", laporan: "LRA", kelompok: "PENDAPATAN", urutan: "500" });
    setErr({});
  }, [pos, baru]);
  if (!pos && !baru) return null;
  const KEL: Record<string, string[]> = { LRA: ["PENDAPATAN", "BELANJA_OPERASI", "BELANJA_MODAL", "PEMBIAYAAN", "NON_ANGGARAN"], LO: ["PENDAPATAN_LO", "BEBAN", "NONOP", "LUAR_BIASA"], NERACA: ["ASET_LANCAR", "INVESTASI", "ASET_TETAP", "ASET_LAINNYA", "KEWAJIBAN_PENDEK", "KEWAJIBAN_PANJANG", "EKUITAS"] };
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!f.nama.trim()) e.nama = "Wajib diisi";
    if (baru && !/^(LRA|LO|N)\.[A-Z0-9_.]{2,34}$/.test(f.kode.trim().toUpperCase())) e.kode = "Format LRA.xxx / LO.xxx / N.xxx";
    if (!/^\d{1,4}$/.test(f.urutan)) e.urutan = "Angka 0–9999";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      if (baru) await aksi.mutateAsync({ path: "/pos", body: { kode: f.kode.trim().toUpperCase(), kode_resmi: f.kode_resmi || null, nama: f.nama, laporan: f.laporan, kelompok: f.kelompok, urutan: Number(f.urutan) } });
      else await aksi.mutateAsync({ method: "patch", path: `/pos/${pos!.id}`, body: { kode_resmi: f.kode_resmi || null, nama: f.nama, urutan: Number(f.urutan), ...(pos!.bawaan ? {} : { kelompok: f.kelompok }) } });
      toast.success("Pos SAP disimpan");
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={baru ? "Tambah pos SAP" : `Pos ${pos!.kode}`}
      onSubmit={simpan}
      footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" loading={aksi.isPending}>Simpan</Button></>}>
      <FormGrid cols={2}>
        {baru && <Field label="Laporan"><Select value={f.laporan} onChange={(e) => setF({ ...f, laporan: e.target.value, kelompok: KEL[e.target.value][0], kode: e.target.value === "NERACA" ? "N." : `${e.target.value}.` })} options={["LRA", "LO", "NERACA"].map((x) => ({ value: x, label: x }))} /></Field>}
        {baru && <Field label="Kode internal" required error={err.kode}><Input value={f.kode} onChange={(e) => setF({ ...f, kode: e.target.value })} /></Field>}
        <Field label="Kelompok"><Select value={f.kelompok} disabled={!baru && Boolean(pos?.bawaan)} onChange={(e) => setF({ ...f, kelompok: e.target.value })} options={KEL[baru ? f.laporan : pos!.laporan].map((k) => ({ value: k, label: k.replace(/_/g, " ") }))} /></Field>
        <Field label="Kode rekening resmi" hint="BAS (SAKTI) / Permendagri 90/2019 (SIPD)" error={err.kode_resmi}><Input value={f.kode_resmi} onChange={(e) => setF({ ...f, kode_resmi: e.target.value })} /></Field>
        <Field label="Nama" required error={err.nama} className="sm:col-span-2"><Input value={f.nama} onChange={(e) => setF({ ...f, nama: e.target.value })} /></Field>
        <Field label="Urutan" error={err.urutan}><Input inputMode="numeric" value={f.urutan} onChange={(e) => setF({ ...f, urutan: e.target.value })} /></Field>
      </FormGrid>
    </Modal>
  );
}

function PemetaanTab() {
  const { can } = useAuth();
  const kelola = can("blu.kelola");
  const confirm = useConfirm();
  const [s, setS] = useUrlState({ q: "", tipe: "", sumber: "" });
  const pemetaan = useBlu<{ rows: BarisPemetaan[]; eksplisit: number }>("/pemetaan", { q: s.q, tipe: s.tipe, sumber: s.sumber });
  const pos = useBlu<PosSap[]>("/pos");
  const aksi = useBluAksi();
  const [edit, setEdit] = useState<BarisPemetaan | null>(null);
  const [editPos, setEditPos] = useState<PosSap | null>(null);
  const [posBaru, setPosBaru] = useState(false);
  const label = (p: BarisPemetaan["lra"]) => (p ? <span>{p.nama}{p.kode_resmi && <span className="ml-1 text-xs text-subtle">({p.kode_resmi})</span>}</span> : <span className="text-subtle">—</span>);
  const kolom: Column<BarisPemetaan>[] = [
    { key: "akun", header: "Akun SAK", cell: (r) => <div><p><span className="tabular text-xs text-subtle">{r.kode}</span> {r.nama}</p><p className="text-xs text-muted">{r.tipe}{r.kas ? " · kas" : ""}</p></div> },
    { key: "lra", header: "Pos LRA", cell: (r) => (r.kas ? <span className="text-xs text-muted">sumber arus kas</span> : label(r.lra)) },
    { key: "lo", header: "Pos LO / Neraca", cell: (r) => label(r.lo ?? r.neraca) },
    { key: "s", header: "Sumber", cell: (r) => <Badge tone={r.sumber === "EKSPLISIT" ? "info" : "neutral"}>{r.sumber === "EKSPLISIT" ? "Diatur" : "Bawaan"}</Badge> },
    {
      key: "aksi", header: "", align: "right", cell: (r) => kelola && (
        <div className="flex justify-end gap-1">
          <Button size="xs" variant="secondary" onClick={() => setEdit(r)}>Ubah</Button>
          {r.sumber === "EKSPLISIT" && <Button size="xs" variant="ghost" icon={<RotateCcw />} aria-label="Kembalikan ke bawaan" onClick={async () => {
            if (!(await confirm({ title: `Kembalikan ${r.kode} ke pemetaan bawaan?` }))) return;
            try { await aksi.mutateAsync({ method: "delete", path: `/pemetaan/${r.akun_id}` }); toast.success("Kembali ke pemetaan bawaan"); } catch (e) { toastGagal(e); }
          }} />}
        </div>
      ),
    },
  ];
  const kolomPos: Column<PosSap>[] = [
    { key: "k", header: "Pos", cell: (p) => <div><p>{p.nama}</p><p className="tabular text-xs text-subtle">{p.kode}</p></div> },
    { key: "l", header: "Laporan / kelompok", cell: (p) => <span className="text-xs">{p.laporan} · {p.kelompok.replace(/_/g, " ")}</span> },
    { key: "r", header: "Kode resmi", cell: (p) => p.kode_resmi ? <span className="tabular">{p.kode_resmi}</span> : <Badge tone="warning">belum diisi</Badge> },
    { key: "a", header: "", align: "right", cell: (p) => kelola && <Button size="xs" variant="secondary" onClick={() => setEditPos(p)}>Ubah</Button> },
  ];
  return (
    <div className="space-y-6">
      <Alert tone="info" title="Cara kerja">Pembukuan harian tetap SAK EP. Setiap akun dipetakan ke pos SAP: <b>LRA</b> untuk arus kas yang melawan akun tsb (mis. kas diterima atas piutang = pendapatan jasa layanan), <b>LO</b> untuk akun pendapatan/beban, <b>Neraca</b> untuk akun aset/kewajiban/ekuitas. Pemetaan bawaan berlaku sampai Anda mengubahnya. Isi <b>kode rekening resmi</b> pada pos sebelum ekspor & SP3B.</Alert>
      <Card padded={false}>
        <CardHeader className="p-4 pb-0" title="Pemetaan akun SAK → pos SAP" description={pemetaan.data ? `${pemetaan.data.eksplisit} akun diatur manual` : undefined} />
        <div className="flex flex-wrap gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => setS({ q })} placeholder="Kode / nama akun" />
          <Select className="w-40" value={s.tipe} onChange={(e) => setS({ tipe: e.target.value })} options={[{ value: "", label: "Semua tipe" }, ...["ASET", "LIABILITAS", "EKUITAS", "PENDAPATAN", "BEBAN"].map((t) => ({ value: t, label: t }))]} />
          <Select className="w-40" value={s.sumber} onChange={(e) => setS({ sumber: e.target.value })} options={[{ value: "", label: "Semua" }, { value: "EKSPLISIT", label: "Diatur" }, { value: "BAWAAN", label: "Bawaan" }]} />
        </div>
        <DataTable columns={kolom} rows={pemetaan.data?.rows} rowKey={(r) => r.akun_id} loading={pemetaan.isLoading} error={pemetaan.error ? errorMessage(pemetaan.error) : null} onRetry={pemetaan.refetch} />
      </Card>
      <Card padded={false}>
        <CardHeader className="p-4 pb-0" title="Pos SAP & kode rekening resmi" actions={kelola && <Button size="sm" icon={<Plus />} onClick={() => setPosBaru(true)}>Tambah pos</Button>} />
        <DataTable columns={kolomPos} rows={pos.data} rowKey={(p) => p.id} loading={pos.isLoading} error={pos.error ? errorMessage(pos.error) : null} onRetry={pos.refetch} />
      </Card>
      <EditPemetaan row={edit} pos={pos.data ?? []} onClose={() => setEdit(null)} />
      <EditPos pos={editPos} baru={posBaru} onClose={() => { setEditPos(null); setPosBaru(false); }} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// SP3B
// ---------------------------------------------------------------------------
const STATUS_SP3B: Record<Sp3b["status"], { label: string; tone: Tone }> = {
  DRAFT: { label: "Draf", tone: "neutral" }, DIAJUKAN: { label: "Diajukan", tone: "warning" }, DISAHKAN: { label: "Disahkan (SP2B)", tone: "success" },
  DIKEMBALIKAN: { label: "Dikembalikan", tone: "danger" }, BATAL: { label: "Batal", tone: "neutral" },
};

function Sp3bBaru({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [f, setF] = useState({ dari: "", sampai: "", catatan: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const aksi = useBluAksi<Sp3b>();
  useEffect(() => {
    if (open) {
      const d = new Date();
      const awal = new Date(d.getFullYear(), d.getMonth() - 1, 1);
      setF({ dari: toInputDate(awal), sampai: toInputDate(new Date(d.getFullYear(), d.getMonth(), 0)), catatan: "" });
      setErr({});
    }
  }, [open]);
  return (
    <Modal open={open} onOpenChange={(o) => !o && onClose()} title="Buat SP3B" description="Realisasi kas pendapatan, belanja & pembiayaan periode dihitung otomatis dari jurnal."
      onSubmit={async () => {
        const e: Record<string, string> = {};
        if (!f.dari) e.dari = "Wajib diisi";
        if (!f.sampai) e.sampai = "Wajib diisi";
        else if (f.dari && f.sampai < f.dari) e.sampai = "Sebelum tanggal awal";
        else if (f.dari.slice(0, 4) !== f.sampai.slice(0, 4)) e.sampai = "Harus tahun yang sama";
        else if (f.sampai > toInputDate()) e.sampai = "Periode belum berakhir";
        setErr(e);
        if (Object.keys(e).length) return;
        try { await aksi.mutateAsync({ path: "/sp3b", body: { dari: f.dari, sampai: f.sampai, catatan: f.catatan || null } }); toast.success("SP3B dibuat"); onClose(); } catch (x) { toastGagal(x, { setFields: setErr }); }
      }}
      footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" loading={aksi.isPending}>Hitung & simpan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Dari" required error={err.dari}><Input type="date" value={f.dari} onChange={(e) => setF({ ...f, dari: e.target.value })} /></Field>
        <Field label="Sampai" required error={err.sampai}><Input type="date" value={f.sampai} onChange={(e) => setF({ ...f, sampai: e.target.value })} /></Field>
        <Field label="Catatan" className="sm:col-span-2"><Input value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} /></Field>
      </FormGrid>
    </Modal>
  );
}

function Sp3bDetail({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { data: s, isLoading } = useBlu<Sp3b>(`/sp3b/${id}`, undefined, { enabled: Boolean(id) });
  const aksi = useBluAksi<Sp3b>();
  const [sah, setSah] = useState(false);
  const [f, setF] = useState({ sp2b_nomor: "", sp2b_tanggal: toInputDate() });
  const [err, setErr] = useState<Record<string, string>>({});
  const boleh = can("blu.sp3b");
  const jalan = async (path: string, body?: unknown, pesan = "Tersimpan") => {
    try { await aksi.mutateAsync({ path: `/sp3b/${id}${path}`, body }); toast.success(pesan); return true; } catch (e) { toastGagal(e); return false; }
  };
  const unduh = (profil: string, format: string) => downloadFromApi(`/blu/sp3b/${id}/ekspor`, { profil, format }).catch((e) => toast.error(errorMessage(e)));
  return (
    <Drawer open={Boolean(id)} onOpenChange={(o) => !o && onClose()} title={`SP3B ${s?.nomor ?? ""}`} description={s ? `${tanggalSingkat(s.dari)} s.d. ${tanggalSingkat(s.sampai)}` : undefined}>
      {isLoading || !s ? <Spinner /> : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2"><Badge tone={STATUS_SP3B[s.status].tone} dot>{STATUS_SP3B[s.status].label}</Badge>{s.ringkasan && <BalanceIndicator ok={s.ringkasan.cocok} labelOk="Kas awal + realisasi = kas akhir" />}</div>
          {Boolean(s.berubah_sejak_dihitung?.length) && <Alert tone="warning" title="Buku besar berubah sejak SP3B dihitung">Nilai terkini: pendapatan <Rp v={s.terkini?.total_pendapatan} />, belanja <Rp v={s.terkini?.total_belanja} />, saldo akhir <Rp v={s.terkini?.saldo_akhir} />. {s.status === "DRAFT" || s.status === "DIKEMBALIKAN" ? "Hitung ulang sebelum diajukan." : "Buat koreksi pada periode berikutnya."}</Alert>}
          <DescList cols={3} items={[
            { label: "Saldo awal kas", value: <Rp v={s.saldo_awal} /> }, { label: "Pendapatan", value: <Rp v={s.total_pendapatan} /> }, { label: "Belanja", value: <Rp v={s.total_belanja} /> },
            { label: "Pembiayaan neto", value: <Rp v={s.pembiayaan_neto} /> }, { label: "Non-anggaran neto", value: <Rp v={s.non_anggaran_neto} /> }, { label: "Saldo akhir kas", value: <Rp v={s.saldo_akhir} bold /> },
            { label: "SP2B", value: s.sp2b_nomor ? `${s.sp2b_nomor} · ${tanggalSingkat(s.sp2b_tanggal)}` : "-" }, { label: "Dihitung", value: tanggalJam(s.dihitung_at) }, { label: "Diajukan", value: s.diajukan_at ? `${tanggalJam(s.diajukan_at)} · ${s.diajukan_nama ?? ""}` : "-" },
          ]} />
          {s.catatan && <p className="text-sm text-muted">Catatan: {s.catatan}</p>}
          {Boolean(s.ringkasan?.tanpa_kode_resmi.length) && <Alert tone="warning">Kode rekening resmi belum diisi: {s.ringkasan!.tanpa_kode_resmi.join(", ")} (Pemetaan → Pos SAP).</Alert>}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-sm">
              <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">Kode resmi</th><th className="text-left">Uraian</th><th className="text-right">Jumlah</th></tr></thead>
              <tbody>{(s.ringkasan?.rows ?? []).map((r) => <tr key={r.kode} className="border-b border-border/60"><td className="tabular py-1.5 text-xs">{r.kode_resmi ?? "-"}</td><td>{r.nama}<span className="ml-1 text-xs text-muted">({r.kelompok.replace(/_/g, " ").toLowerCase()})</span></td><td className="text-right"><Rp v={r.jumlah} /></td></tr>)}</tbody>
            </table>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/sp3b/${s.id}`, "_blank", "noopener")}>Cetak</Button>
            <Button size="sm" variant="outline" icon={<Download />} onClick={() => unduh("SIPD_BLUD", "csv")}>CSV SIPD-BLUD</Button>
            <Button size="sm" variant="outline" icon={<Download />} onClick={() => unduh("SAKTI", "xlsx")}>XLSX SAKTI</Button>
          </div>
          {boleh && (
            <div className="flex flex-wrap gap-2 border-t border-border pt-4">
              {(s.status === "DRAFT" || s.status === "DIKEMBALIKAN") && <Button size="sm" variant="secondary" loading={aksi.isPending} onClick={() => jalan("/hitung-ulang", undefined, "Dihitung ulang")}>Hitung ulang</Button>}
              {s.status === "DRAFT" && <Button size="sm" loading={aksi.isPending} onClick={async () => (await confirm({ title: "Ajukan SP3B?", description: "Nilai dikunci setelah diajukan." })) && jalan("/ajukan", undefined, "SP3B diajukan")}>Ajukan</Button>}
              {s.status === "DIAJUKAN" && <Button size="sm" onClick={() => { setF({ sp2b_nomor: "", sp2b_tanggal: toInputDate() }); setErr({}); setSah(true); }}>Catat pengesahan (SP2B)</Button>}
              {s.status === "DIAJUKAN" && <Button size="sm" variant="danger" onClick={async () => { const r = await confirm({ title: "Kembalikan SP3B?", reason: true, reasonLabel: "Alasan pengembalian", tone: "danger" }); if (r && typeof r === "object") await jalan("/kembalikan", { catatan: r.reason }, "SP3B dikembalikan"); }}>Dikembalikan</Button>}
              {(s.status === "DRAFT" || s.status === "DIKEMBALIKAN") && <Button size="sm" variant="ghost" onClick={async () => { const r = await confirm({ title: "Batalkan SP3B?", reason: true, tone: "danger" }); if (r && typeof r === "object") await jalan("/batal", { alasan: r.reason }, "SP3B dibatalkan"); }}>Batalkan</Button>}
            </div>
          )}
          <Modal open={sah} onOpenChange={setSah} title="Catat pengesahan (SP2B)"
            footer={<><Button variant="ghost" onClick={() => setSah(false)}>Batal</Button><Button loading={aksi.isPending} onClick={async () => {
              const e: Record<string, string> = {};
              if (!f.sp2b_nomor.trim()) e.sp2b_nomor = "Wajib diisi";
              if (!f.sp2b_tanggal) e.sp2b_tanggal = "Wajib diisi";
              else if (f.sp2b_tanggal < s.sampai) e.sp2b_tanggal = "Tidak boleh sebelum akhir periode";
              setErr(e);
              if (Object.keys(e).length) return;
              try { await aksi.mutateAsync({ path: `/sp3b/${id}/sahkan`, body: f }); toast.success("Pengesahan dicatat"); setSah(false); } catch (x) { toastGagal(x, { setFields: setErr }); }
            }}>Simpan</Button></>}>
            <FormGrid cols={2}>
              <Field label="Nomor SP2B" required error={err.sp2b_nomor}><Input value={f.sp2b_nomor} onChange={(e) => setF({ ...f, sp2b_nomor: e.target.value })} /></Field>
              <Field label="Tanggal SP2B" required error={err.sp2b_tanggal}><Input type="date" value={f.sp2b_tanggal} onChange={(e) => setF({ ...f, sp2b_tanggal: e.target.value })} /></Field>
            </FormGrid>
          </Modal>
        </div>
      )}
    </Drawer>
  );
}

function Sp3bTab() {
  const { can } = useAuth();
  const [tahun, setTahun] = useState(String(tahunIni));
  const { data, isLoading, error, refetch } = useBlu<Sp3b[]>("/sp3b", { tahun });
  const [baru, setBaru] = useState(false);
  const [id, setId] = useState<number | null>(null);
  const kolom: Column<Sp3b>[] = [
    { key: "n", header: "Nomor / periode", cell: (s) => <div><p className="tabular font-semibold">{s.nomor}</p><p className="text-xs text-muted">{tanggalSingkat(s.dari)} s.d. {tanggalSingkat(s.sampai)}</p></div> },
    { key: "s", header: "Status", cell: (s) => <Badge tone={STATUS_SP3B[s.status].tone} dot>{STATUS_SP3B[s.status].label}</Badge> },
    { key: "p", header: "Pendapatan", align: "right", hideOnMobile: true, cell: (s) => <Rp v={s.total_pendapatan} /> },
    { key: "b", header: "Belanja", align: "right", hideOnMobile: true, cell: (s) => <Rp v={s.total_belanja} /> },
    { key: "k", header: "Saldo akhir", align: "right", cell: (s) => <Rp v={s.saldo_akhir} bold /> },
    { key: "sp2b", header: "SP2B", hideOnMobile: true, cell: (s) => s.sp2b_nomor ?? "-" },
  ];
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <Select className="w-32" value={tahun} onChange={(e) => setTahun(e.target.value)} options={Array.from({ length: 6 }, (_, i) => ({ value: String(tahunIni - i), label: String(tahunIni - i) }))} />
        <p className="text-sm text-muted">Permintaan pengesahan pendapatan, belanja & pembiayaan ke PPKD (BLUD) / KPPN (BLU).</p>
        {can("blu.sp3b") && <Button className="ml-auto" size="sm" icon={<Plus />} onClick={() => setBaru(true)}>Buat SP3B</Button>}
      </div>
      <DataTable columns={kolom} rows={data} rowKey={(s) => s.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} onRowClick={(s) => setId(s.id)} empty={<p className="py-8 text-center text-sm text-muted">Belum ada SP3B pada tahun ini.</p>} />
      <Sp3bBaru open={baru} onClose={() => setBaru(false)} />
      <Sp3bDetail id={id} onClose={() => setId(null)} />
    </Card>
  );
}

// ---------------------------------------------------------------------------
// CaLK
// ---------------------------------------------------------------------------
const BAGIAN_CALK: [keyof Calk["isi"], string][] = [
  ["informasi_umum", "Bab I — Informasi umum"],
  ["kebijakan_keuangan", "Bab II — Ikhtisar kebijakan & pencapaian kinerja keuangan"],
  ["kebijakan_akuntansi", "Bab III — Kebijakan akuntansi"],
  ["penjelasan_pos", "Bab IV — Penjelasan pos-pos laporan keuangan"],
  ["pengungkapan_lain", "Bab V — Pengungkapan lain-lain"],
];

function CalkTab() {
  const { can } = useAuth();
  const [tahun, setTahun] = useState(String(tahunIni));
  const { data, isLoading, error, refetch } = useBlu<Calk>(`/calk/${tahun}`);
  const [isi, setIsi] = useState<Calk["isi"] | null>(null);
  const aksi = useBluAksi();
  useEffect(() => { if (data) setIsi(data.isi); }, [data]);
  return (
    <Card>
      <CardHeader title="Catatan atas Laporan Keuangan (ringkas)" description="Narasi dapat diedit; angka diambil otomatis dari LRA, LO & Neraca."
        actions={<div className="flex flex-wrap gap-2"><Select className="w-28" value={tahun} onChange={(e) => setTahun(e.target.value)} options={Array.from({ length: 6 }, (_, i) => ({ value: String(tahunIni - i), label: String(tahunIni - i) }))} /><Button size="sm" variant="outline" icon={<FileText />} onClick={() => window.open(`/cetak/blu/calk?tahun=${tahun}`, "_blank", "noopener")}>Cetak</Button></div>} />
      {error ? <ErrorState message={errorMessage(error)} onRetry={refetch} /> : isLoading || !data || !isi ? <Spinner /> : (
        <div className="space-y-5">
          <div className="flex flex-wrap gap-2">{Object.entries(data.kecocokan).map(([k, ok]) => <BalanceIndicator key={k} ok={ok} labelOk={`${k.toUpperCase()} cocok`} labelBad={`${k.toUpperCase()} tidak cocok`} />)}</div>
          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard label="Realisasi pendapatan" value={<Rp v={data.angka.pendapatan.realisasi} />} hint={data.angka.pendapatan.persen != null ? `${data.angka.pendapatan.persen}% dari anggaran` : "tanpa anggaran"} />
            <StatCard label="Realisasi belanja" value={<Rp v={data.angka.belanja.realisasi} />} tone="warning" hint={data.angka.belanja.persen != null ? `${data.angka.belanja.persen}% dari anggaran` : "tanpa anggaran"} />
            <StatCard label="Surplus/defisit-LO" value={<Rp v={data.angka.surplus_lo} />} tone="info" />
          </div>
          {BAGIAN_CALK.map(([k, judul]) => (
            <Field key={k} label={judul}><Textarea rows={k === "kebijakan_akuntansi" ? 7 : 4} value={isi[k]} disabled={!can("blu.kelola")} maxLength={10000} onChange={(e) => setIsi({ ...isi, [k]: e.target.value })} /></Field>
          ))}
          {can("blu.kelola") && <div className="flex justify-end"><Button icon={<Save />} loading={aksi.isPending} onClick={async () => { try { await aksi.mutateAsync({ method: "put", path: `/calk/${tahun}`, body: isi }); toast.success("Narasi CaLK disimpan"); } catch (e) { toastGagal(e); } }}>Simpan narasi</Button></div>}
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Pengaturan
// ---------------------------------------------------------------------------
function PengaturanTab({ data }: { data: PengaturanBlu }) {
  const { can } = useAuth();
  const [f, setF] = useState<PengaturanBlu>(data);
  const aksi = useBluAksi();
  useEffect(() => setF(data), [data]);
  const ubah = can("blu.kelola");
  const teks = (k: keyof PengaturanBlu, label: string) => <Field label={label}><Input value={String(f[k] ?? "")} disabled={!ubah} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>;
  return (
    <Card>
      <CardHeader title="Bentuk pengelolaan keuangan" description="Laporan basis SAP & SP3B hanya aktif untuk BLU/BLUD. Anggaran & costing berlaku untuk semua bentuk." />
      <FormGrid cols={2}>
        <Field label="Bentuk"><Select value={f.bentuk} disabled={!ubah} onChange={(e) => setF({ ...f, bentuk: e.target.value as Bentuk })} options={[{ value: "SWASTA", label: "Swasta (SAK EP saja)" }, { value: "BLU", label: "BLU — RS vertikal (PMK 220/2016, SAKTI)" }, { value: "BLUD", label: "BLUD — RSUD (Permendagri 79/2018, SIPD)" }]} /></Field>
        {teks("nama_satker", "Nama satker / BLUD")}
        {teks("kode_satker", "Kode satker (BLU)")}
        {teks("kode_skpd", "Kode SKPD/unit (BLUD)")}
        {teks("pemimpin_nama", "Pemimpin BLU/BLUD")}
        {teks("pemimpin_nip", "NIP pemimpin")}
        {teks("pejabat_keuangan_nama", "Pejabat keuangan")}
        {teks("pejabat_keuangan_nip", "NIP pejabat keuangan")}
        <Field label="Dasar penetapan BLU/BLUD" className="sm:col-span-2"><Input value={f.dasar_penetapan} disabled={!ubah} placeholder="mis. Keputusan Bupati No. … tentang Penetapan RSUD … sebagai BLUD" onChange={(e) => setF({ ...f, dasar_penetapan: e.target.value })} /></Field>
      </FormGrid>
      {ubah && <div className="mt-4 flex justify-end"><Button icon={<Save />} loading={aksi.isPending} onClick={async () => {
        try {
          const { pilihan, ...body } = f;
          void pilihan;
          await aksi.mutateAsync({ method: "put", path: "/pengaturan", body });
          toast.success("Pengaturan disimpan");
        } catch (e) { toastGagal(e); }
      }}>Simpan</Button></div>}
    </Card>
  );
}

export function BluPage() {
  const [s, setS] = useUrlState({ tab: "laporan" });
  const peng = useBlu<PengaturanBlu>("/pengaturan");
  const aktif = peng.data && peng.data.bentuk !== "SWASTA";
  return (
    <>
      <PageHeader title="Laporan Keuangan Basis SAP" description="BLU/BLUD — LRA, LO, Neraca, LPE, LAK, LP-SAL, CaLK & SP3B, diturunkan dari jurnal SAK EP tanpa input ganda (PP 71/2010, PMK 220/2016, Permendagri 79/2018)." />
      {peng.error ? <ErrorState message={errorMessage(peng.error)} onRetry={peng.refetch} /> : !peng.data ? <Spinner /> : (
        <>
          {!aktif && <Alert tone="info" className="mb-4" title="Fitur nonaktif">RS tercatat berbentuk SWASTA. Ubah bentuk pengelolaan keuangan di tab Pengaturan bila RS Anda BLU/BLUD.</Alert>}
          <Tabs value={aktif ? s.tab : ["pengaturan", "pemetaan"].includes(s.tab) ? s.tab : "pengaturan"} onValueChange={(tab) => setS({ tab })} items={[
            { value: "laporan", label: "Laporan", hidden: !aktif },
            { value: "sp3b", label: "SP3B", hidden: !aktif },
            { value: "calk", label: "CaLK", hidden: !aktif },
            { value: "pemetaan", label: "Pemetaan SAP" },
            { value: "pengaturan", label: "Pengaturan" },
          ]}>
            {aktif && <TabPanel value="laporan"><LaporanTab /></TabPanel>}
            {aktif && <TabPanel value="sp3b"><Sp3bTab /></TabPanel>}
            {aktif && <TabPanel value="calk"><CalkTab /></TabPanel>}
            <TabPanel value="pemetaan"><PemetaanTab /></TabPanel>
            <TabPanel value="pengaturan"><PengaturanTab data={peng.data} /></TabPanel>
          </Tabs>
        </>
      )}
    </>
  );
}
