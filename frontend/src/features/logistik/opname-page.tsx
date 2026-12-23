"use client";

/**
 * SESI STOCK OPNAME (backend logistik/persediaan.routes.js).
 *  Buka sesi → saldo buku per batch dibekukan → hitung fisik (tersimpan per baris) → ajukan → disetujui pengguna LAIN
 *  (persediaan.setujui) → SELISIH diterapkan ke stok berjalan (mutasi sesudah snapshot tetap utuh) & dijurnal otomatis.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Ban, CheckCircle2, ClipboardList, Plus, Printer, Undo2, Send } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalSingkat, tanggalJam, toInputDate } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Badge } from "@/components/ui/badge";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Combobox } from "@/components/ui/combobox";
import { useConfirm } from "@/components/ui/confirm";
import { useLogDetail, useLogList, useLogMutation } from "./api";

export type UnitOpsi = { value: number; label: string; jenis: string; kelola: boolean };
export type Saksi = { nama: string; jabatan?: string | null; instansi?: string | null; eksternal?: boolean };
type StatusSesi = "DIHITUNG" | "DIAJUKAN" | "DISETUJUI" | "BATAL";
type Sesi = {
  id: number; no_sesi: string; unit_id: number; unit_nama: string; tanggal: string; cutoff_at: string; jenis_barang: string | null; keterangan: string | null; status: StatusSesi;
  dibuat_nama: string | null; jumlah_item: number; terhitung: number; item_selisih: number; nilai_selisih: number;
};
export type ItemOpname = {
  id: number; barang_id: number; kode: string; nama: string; satuan: string; jenis: string; golongan: string; no_batch: string; expired_at: string | null;
  qty_buku: number; qty_fisik: number | null; selisih: number | null; harga: number; baru: number; catatan: string | null; dihitung_nama: string | null; gerak_sesudah: number;
};
export type DetailSesi = Sesi & {
  unit_jenis: string; saksi: Saksi[] | null; diajukan_nama: string | null; diputus_nama: string | null; diajukan_at: string | null; diputus_at: string | null; catatan_review: string | null;
  dibuat_oleh: number; diajukan_oleh: number | null;
  items: ItemOpname[];
  rekap: { jumlah_item: number; terhitung: number; item_selisih: number; nilai_buku: number; nilai_fisik: number; nilai_kurang: number; nilai_lebih: number; bergerak: number };
};

export const TONE_SESI: Record<StatusSesi, "info" | "warning" | "success" | "neutral"> = { DIHITUNG: "info", DIAJUKAN: "warning", DISETUJUI: "success", BATAL: "neutral" };
const angka = (n: number | string | null | undefined) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 }).format(Number(n ?? 0));
const rp = (n: number | string | null | undefined) => `Rp ${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n ?? 0))}`;

export function useUnitPersediaan() {
  return useQuery({ queryKey: ["logistik", "persediaan-unit"], queryFn: () => api.get<UnitOpsi[]>("/logistik/persediaan/unit-options"), staleTime: 5 * 60_000 });
}

/** Editor daftar saksi / penanda tangan BA. */
export function SaksiEditor({ value, onChange, eksternal = false }: { value: Saksi[]; onChange: (v: Saksi[]) => void; eksternal?: boolean }) {
  const set = (i: number, p: Partial<Saksi>) => onChange(value.map((s, j) => (j === i ? { ...s, ...p } : s)));
  return (
    <div className="space-y-2">
      {value.map((s, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <Input className="w-48" placeholder="Nama" value={s.nama} onChange={(e) => set(i, { nama: e.target.value })} />
          <Input className="w-44" placeholder="Jabatan" value={s.jabatan ?? ""} onChange={(e) => set(i, { jabatan: e.target.value })} />
          {eksternal && <Input className="w-44" placeholder="Instansi (mis. Dinkes Kota)" value={s.instansi ?? ""} onChange={(e) => set(i, { instansi: e.target.value })} />}
          {eksternal && <Switch checked={Boolean(s.eksternal)} onChange={(v) => set(i, { eksternal: v })} label="Eksternal" />}
          <Button variant="ghost" size="xs" onClick={() => onChange(value.filter((_, j) => j !== i))}>Hapus</Button>
        </div>
      ))}
      <Button variant="ghost" size="xs" icon={<Plus />} disabled={value.length >= 10} onClick={() => onChange([...value, { nama: "", jabatan: "" }])}>Tambah saksi</Button>
    </div>
  );
}
export const saksiBersih = (v: Saksi[]) => v.filter((s) => s.nama.trim()).map((s) => ({ nama: s.nama.trim(), jabatan: s.jabatan?.trim() || null, instansi: s.instansi?.trim() || null, eksternal: Boolean(s.eksternal) }));

function BukaSesi({ open, onOpenChange, onDibuka }: { open: boolean; onOpenChange: (o: boolean) => void; onDibuka: (id: number) => void }) {
  const unit = useUnitPersediaan();
  const boleh = (unit.data ?? []).filter((u) => u.kelola);
  const [f, setF] = useState({ unit_id: "" as number | "", tanggal: toInputDate(), jenis_barang: "", keterangan: "" });
  const buka = useLogMutation<typeof f, { id: number; no_sesi: string; jumlah_item: number }>("post", () => "/logistik/persediaan/opname", (v) => ({ unit_id: v.unit_id, tanggal: v.tanggal, jenis_barang: v.jenis_barang || null, keterangan: v.keterangan || null }));
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Buka sesi stock opname" description="Saldo buku setiap batch dibekukan saat ini. Transaksi yang terjadi sesudahnya tetap dihitung — yang diterapkan hanya selisih hitung fisik."
      onSubmit={async () => {
        if (!f.unit_id) return toast.error("Pilih unit");
        try {
          const r = await buka.mutateAsync(f);
          toast.success(`${r.no_sesi} dibuka — ${r.jumlah_item} batch disalin`);
          onOpenChange(false);
          onDibuka(r.id);
        } catch (x) { toastGagal(x); }
      }}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={buka.isPending}>Buka sesi</Button></>}>
      <FormGrid cols={2}>
        <Field label="Gudang / depo" required><Select value={f.unit_id} onChange={(e) => setF({ ...f, unit_id: e.target.value ? Number(e.target.value) : "" })} options={[{ value: "", label: "Pilih unit" }, ...boleh.map((u) => ({ value: u.value, label: `${u.label}${u.jenis === "FARMASI" ? " (depo)" : ""}` }))]} /></Field>
        <Field label="Tanggal opname"><Input type="date" value={f.tanggal} max={toInputDate()} onChange={(e) => setF({ ...f, tanggal: e.target.value })} /></Field>
        <Field label="Jenis barang" hint="Kosong = semua jenis"><Select value={f.jenis_barang} onChange={(e) => setF({ ...f, jenis_barang: e.target.value })} options={[{ value: "", label: "Semua jenis" }, ...["OBAT", "BMHP", "ALKES", "NON_MEDIS", "LINEN", "GIZI"].map((j) => ({ value: j, label: j }))]} /></Field>
        <Field label="Keterangan"><Input value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} placeholder="Mis. opname akhir semester" /></Field>
      </FormGrid>
    </Modal>
  );
}

export function OpnamePage() {
  const { can } = useAuth();
  const router = useRouter();
  const unit = useUnitPersediaan();
  const [s, setS] = useUrlState({ unit_id: "", status: "", q: "", page: "1" });
  const { data, isLoading, error, refetch } = useLogList<Sesi>("/logistik/persediaan/opname", { unit_id: s.unit_id || undefined, status: s.status || undefined, q: s.q, page: s.page, limit: 30 });
  const [buka, setBuka] = useState(false);
  const columns: Column<Sesi>[] = [
    { key: "no", header: "Sesi", cell: (r) => <div><p className="whitespace-nowrap tabular font-semibold">{r.no_sesi}</p><p className="text-xs text-muted">{tanggalSingkat(r.tanggal)} · snapshot {tanggalJam(r.cutoff_at)}</p></div> },
    { key: "unit", header: "Unit", cell: (r) => <div><p>{r.unit_nama}</p><p className="text-xs text-muted">{r.jenis_barang ?? "semua jenis"}{r.keterangan ? ` · ${r.keterangan}` : ""}</p></div> },
    { key: "hitung", header: "Terhitung", cell: (r) => <span className="tabular">{r.terhitung}/{r.jumlah_item}</span> },
    { key: "selisih", header: "Item selisih", align: "right", cell: (r) => <span className="tabular">{r.item_selisih}</span> },
    { key: "nilai", header: "Nilai selisih", align: "right", cell: (r) => <span className={`tabular ${Number(r.nilai_selisih) < 0 ? "text-danger" : Number(r.nilai_selisih) > 0 ? "text-success" : ""}`}>{rp(r.nilai_selisih)}</span> },
    { key: "status", header: "Status", cell: (r) => <Badge tone={TONE_SESI[r.status]}>{r.status}</Badge> },
  ];
  return (
    <>
      <PageHeader title="Stock Opname" description="Sesi opname per gudang / depo: saldo buku dibekukan, hitung fisik, disetujui pengguna lain, selisih diterapkan ke stok & dijurnal otomatis. Berita acara dicetak dari sesi."
        actions={(can("farmasi.stok") || can("logistik.gudang")) && <Button icon={<Plus />} onClick={() => setBuka(true)}>Buka sesi opname</Button>} />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Select className="w-56" value={s.unit_id} onChange={(e) => setS({ unit_id: e.target.value, page: "1" })} options={[{ value: "", label: "Semua unit" }, ...(unit.data ?? []).map((u) => ({ value: u.value, label: u.label }))]} />
          <Select className="w-40" value={s.status} onChange={(e) => setS({ status: e.target.value, page: "1" })} options={[{ value: "", label: "Semua status" }, { value: "DIHITUNG", label: "Dihitung" }, { value: "DIAJUKAN", label: "Diajukan" }, { value: "DISETUJUI", label: "Disetujui" }, { value: "BATAL", label: "Batal" }]} />
          <SearchInput value={s.q} onChange={(q) => setS({ q, page: "1" })} placeholder="No. sesi / unit" />
        </div>
        <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch}
          onRowClick={(r) => router.push(`/logistik/opname/${r.id}`)} empty={<p className="py-8 text-center text-sm text-muted">Belum ada sesi opname.</p>} />
        <Pagination meta={data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border" />
      </Card>
      <BukaSesi open={buka} onOpenChange={setBuka} onDibuka={(id) => router.push(`/logistik/opname/${id}`)} />
    </>
  );
}

function BatchBaru({ sesi, open, onOpenChange }: { sesi: DetailSesi; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [f, setF] = useState({ barang_id: null as number | null, no_batch: "", expired_at: "", qty_fisik: "" as number | "", catatan: "" });
  const simpan = useLogMutation<typeof f, { qty_buku: number }>("post", () => `/logistik/persediaan/opname/${sesi.id}/item`, (v) => ({ barang_id: v.barang_id, no_batch: v.no_batch.trim() || "-", expired_at: v.expired_at || null, qty_fisik: v.qty_fisik, catatan: v.catatan || null }));
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Batch ditemukan saat hitung" description="Untuk batch yang ada di rak tapi tidak ada di daftar (saldo buku nol saat snapshot)."
      onSubmit={async () => {
        if (!f.barang_id) return toast.error("Pilih barang");
        if (f.qty_fisik === "") return toast.error("Isi jumlah fisik");
        try {
          const r = await simpan.mutateAsync(f);
          toast.success(`Batch ditambahkan (saldo buku saat snapshot ${angka(r.qty_buku)})`);
          setF({ barang_id: null, no_batch: "", expired_at: "", qty_fisik: "", catatan: "" });
          onOpenChange(false);
        } catch (x) { toastGagal(x); }
      }}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={simpan.isPending}>Tambah</Button></>}>
      <FormGrid cols={2}>
        <Field label="Barang" required className="sm:col-span-2"><Combobox<number> endpoint="/master/barang/options" value={f.barang_id} onChange={(v) => setF({ ...f, barang_id: v })} placeholder="Cari barang..." /></Field>
        <Field label="No. batch"><Input value={f.no_batch} onChange={(e) => setF({ ...f, no_batch: e.target.value })} placeholder="- bila tanpa batch" /></Field>
        <Field label="Kedaluwarsa" hint="Wajib untuk obat & BMHP"><Input type="date" value={f.expired_at} onChange={(e) => setF({ ...f, expired_at: e.target.value })} /></Field>
        <Field label="Jumlah fisik" required><Input type="number" min={0} step="any" value={f.qty_fisik} onChange={(e) => setF({ ...f, qty_fisik: e.target.value === "" ? "" : Number(e.target.value) })} /></Field>
        <Field label="Catatan"><Input value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} /></Field>
      </FormGrid>
    </Modal>
  );
}

/** Lembar hitung satu sesi — isian disimpan per baris saat keluar dari kotak. */
export function LembarOpname({ id }: { id: number }) {
  const { can, user } = useAuth();
  const confirm = useConfirm();
  const { data: d, isLoading, error } = useLogDetail<DetailSesi>(`/logistik/persediaan/opname/${id}`);
  const [q, setQ] = useState("");
  const [saring, setSaring] = useState<"" | "belum" | "selisih">("");
  const [draf, setDraf] = useState<Record<number, string>>({});
  const [baru, setBaru] = useState(false);
  const [saksi, setSaksi] = useState<Saksi[] | null>(null);
  const hitung = useLogMutation<{ item_id: number; qty_fisik?: number | null; catatan?: string | null }>("put", () => `/logistik/persediaan/opname/${id}/hitung`, (v) => ({ items: [v] }));
  const aksi = useLogMutation<{ path: string; body?: unknown }>("post", (v) => `/logistik/persediaan/opname/${id}/${v.path}`, (v) => v.body ?? {});
  const simpanSaksi = useLogMutation<Saksi[]>("patch", () => `/logistik/persediaan/opname/${id}`, (v) => ({ saksi: saksiBersih(v) }));

  const rows = useMemo(() => {
    const k = q.trim().toLowerCase();
    return (d?.items ?? []).filter((i) => (!k || `${i.nama} ${i.kode} ${i.no_batch}`.toLowerCase().includes(k)) && (saring !== "belum" || i.qty_fisik == null) && (saring !== "selisih" || (i.selisih != null && Number(i.selisih) !== 0)));
  }, [d, q, saring]);

  if (isLoading) return <Spinner />;
  if (error || !d) return <Alert tone="danger">{error ? errorMessage(error) : "Sesi tidak ditemukan"}</Alert>;
  const bolehHitung = d.status === "DIHITUNG" && (d.unit_jenis === "FARMASI" ? can("farmasi.stok") : can("logistik.gudang"));
  const peninjau = can("persediaan.setujui") && d.status === "DIAJUKAN" && ![d.dibuat_oleh, d.diajukan_oleh].includes(Number(user?.id));
  const daftarSaksi = saksi ?? d.saksi ?? [];

  const simpanBaris = async (i: ItemOpname) => {
    const v = draf[i.id];
    if (v === undefined) return;
    const qty = v.trim() === "" ? null : Number(v.replace(",", "."));
    if (qty != null && (!Number.isFinite(qty) || qty < 0)) return toast.error(`${i.nama}: jumlah tidak valid`);
    if (qty === (i.qty_fisik == null ? null : Number(i.qty_fisik))) return;
    try {
      await hitung.mutateAsync({ item_id: i.id, qty_fisik: qty });
      setDraf((x) => { const n = { ...x }; delete n[i.id]; return n; });
    } catch (x) { toastGagal(x); }
  };
  const jalankan = async (path: string, judul: string, opts: { reason?: boolean; danger?: boolean; desc?: string } = {}) => {
    const r = await confirm({ title: judul, description: opts.desc, tone: opts.danger ? "danger" : undefined, confirmText: "Lanjutkan", reason: opts.reason, reasonLabel: "Alasan" });
    if (!r) return;
    try {
      await aksi.mutateAsync({ path, body: opts.reason && r !== true ? { alasan: r.reason } : {} });
      toast.success("Tersimpan");
    } catch (x) { toastGagal(x); }
  };

  return (
    <>
      <PageHeader title={`Opname ${d.no_sesi}`} description={`${d.unit_nama} · ${tanggalSingkat(d.tanggal)} · saldo buku dibekukan ${tanggalJam(d.cutoff_at)}${d.jenis_barang ? ` · ${d.jenis_barang}` : ""}`}
        actions={<div className="flex flex-wrap gap-2">
          <Link href="/logistik/opname"><Button variant="ghost">Kembali</Button></Link>
          <Button variant="ghost" icon={<Printer />} onClick={() => window.open(`/cetak/opname/${d.id}`, "_blank", "noopener")}>Cetak BA</Button>
          {bolehHitung && <Button variant="ghost" icon={<Plus />} onClick={() => setBaru(true)}>Batch ditemukan</Button>}
          {bolehHitung && <Button icon={<Send />} loading={aksi.isPending} onClick={() => jalankan("ajukan", "Ajukan hasil opname?", { desc: "Hitungan dikunci; penyetuju (pengguna lain) menerapkan selisih ke stok." })}>Ajukan</Button>}
          {peninjau && <Button variant="ghost" icon={<Undo2 />} onClick={() => jalankan("kembalikan", "Kembalikan untuk hitung ulang?", { reason: true })}>Kembalikan</Button>}
          {peninjau && <Button icon={<CheckCircle2 />} loading={aksi.isPending} onClick={() => jalankan("setujui", `Setujui & terapkan ${d.rekap.item_selisih} selisih?`, { desc: `Kurang ${rp(d.rekap.nilai_kurang)} · lebih ${rp(d.rekap.nilai_lebih)}. Stok berjalan disesuaikan dan dijurnal otomatis.` })}>Setujui</Button>}
          {["DIHITUNG", "DIAJUKAN"].includes(d.status) && (bolehHitung || can("persediaan.setujui")) && <Button variant="danger-ghost" icon={<Ban />} onClick={() => jalankan("batal", `Batalkan ${d.no_sesi}?`, { reason: true, danger: true, desc: "Stok tidak berubah." })}>Batalkan</Button>}
        </div>} />
      <div className="mb-4 grid gap-3 sm:grid-cols-5">
        {[
          ["Status", <Badge key="s" tone={TONE_SESI[d.status]}>{d.status}</Badge>],
          ["Terhitung", `${d.rekap.terhitung} / ${d.rekap.jumlah_item}`],
          ["Item selisih", String(d.rekap.item_selisih)],
          ["Selisih kurang", rp(d.rekap.nilai_kurang)],
          ["Selisih lebih", rp(d.rekap.nilai_lebih)],
        ].map(([k, v]) => <Card key={String(k)}><p className="text-xs text-muted">{k}</p><div className="mt-1 text-lg font-bold tabular">{v}</div></Card>)}
      </div>
      {d.catatan_review && <Alert tone={d.status === "BATAL" ? "info" : "warning"} className="mb-3">{d.status === "BATAL" ? "Dibatalkan" : d.status === "DISETUJUI" ? "Catatan penyetuju" : "Dikembalikan"}{d.diputus_nama ? ` oleh ${d.diputus_nama}` : ""}: {d.catatan_review}</Alert>}
      {d.rekap.bergerak > 0 && d.status !== "DISETUJUI" && <Alert tone="info" className="mb-3">{d.rekap.bergerak} batch bergerak sesudah snapshot (kolom &quot;Sesudah snapshot&quot;). Hitung fisik dianggap kondisi saat snapshot; bila rak dihitung setelah ada transaksi, sesuaikan angka fisiknya.</Alert>}
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={q} onChange={setQ} placeholder="Nama / kode / batch" />
          <Select className="w-44" value={saring} onChange={(e) => setSaring(e.target.value as typeof saring)} options={[{ value: "", label: "Semua baris" }, { value: "belum", label: "Belum dihitung" }, { value: "selisih", label: "Ada selisih" }]} />
          <span className="ml-auto text-sm text-muted">{rows.length} baris · nilai buku {rp(d.rekap.nilai_buku)}</span>
        </div>
        <div className="max-h-[65vh] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-surface text-xs uppercase text-muted"><tr className="border-b border-border">
              <th className="px-3 py-2 text-left">Barang</th><th className="pl-3 text-left">Batch / ED</th><th className="pl-3 text-right">Buku</th><th className="pl-3 text-right">Sesudah snapshot</th>
              <th className="w-36 pl-3 text-right">Fisik</th><th className="pl-3 text-right">Selisih</th><th className="pl-3 pr-3 text-right">Nilai</th>
            </tr></thead>
            <tbody>
              {rows.map((i) => {
                const sel = i.selisih == null ? null : Number(i.selisih);
                return (
                  <tr key={i.id} className="border-b border-border/60">
                    <td className="px-3 py-1.5"><p className="font-medium">{i.nama}{i.baru ? <Badge tone="info" className="ml-2">ditemukan</Badge> : null}{["NARKOTIKA", "PSIKOTROPIKA"].includes(i.golongan) && <Badge tone="danger" className="ml-2">{i.golongan.toLowerCase()}</Badge>}</p><p className="text-xs text-muted">{i.kode} · {i.satuan}{i.dihitung_nama ? ` · dihitung ${i.dihitung_nama}` : ""}</p></td>
                    <td className="pl-3"><p className="tabular">{i.no_batch}</p><p className={`text-xs ${i.expired_at && String(i.expired_at).slice(0, 10) < toInputDate() ? "font-medium text-danger" : "text-muted"}`}>{i.expired_at ? tanggalSingkat(i.expired_at) : "-"}</p></td>
                    <td className="pl-3 text-right tabular">{angka(i.qty_buku)}</td>
                    <td className={`pl-3 text-right tabular ${i.gerak_sesudah ? "text-warning" : "text-muted"}`}>{i.gerak_sesudah ? `${i.gerak_sesudah > 0 ? "+" : ""}${angka(i.gerak_sesudah)}` : "-"}</td>
                    <td className="pl-3 py-1 text-right">
                      {bolehHitung ? (
                        <Input aria-label={`Fisik ${i.nama} ${i.no_batch}`} inputMode="decimal" className="w-28 text-right" value={draf[i.id] ?? (i.qty_fisik == null ? "" : String(Number(i.qty_fisik)))}
                          onChange={(e) => setDraf((x) => ({ ...x, [i.id]: e.target.value }))} onBlur={() => simpanBaris(i)} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
                      ) : <span className="tabular">{i.qty_fisik == null ? "-" : angka(i.qty_fisik)}</span>}
                    </td>
                    <td className={`pl-3 text-right tabular ${sel ? (sel < 0 ? "text-danger" : "text-success") : "text-muted"}`}>{sel == null ? "-" : `${sel > 0 ? "+" : ""}${angka(sel)}`}</td>
                    <td className={`pl-3 pr-3 text-right tabular ${sel ? (sel < 0 ? "text-danger" : "text-success") : "text-muted"}`}>{sel ? rp(sel * Number(i.harga)) : "-"}</td>
                  </tr>
                );
              })}
              {rows.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-muted"><ClipboardList className="mx-auto mb-2 size-6" />Tidak ada baris.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
      <Card className="mt-4">
        <p className="mb-2 text-sm font-semibold">Saksi / penanda tangan berita acara</p>
        {["DIHITUNG", "DIAJUKAN"].includes(d.status) && bolehHitung ? (
          <div className="space-y-2">
            <SaksiEditor value={daftarSaksi} onChange={setSaksi} />
            {saksi && <Button size="sm" loading={simpanSaksi.isPending} onClick={async () => { try { await simpanSaksi.mutateAsync(saksi); setSaksi(null); toast.success("Saksi disimpan"); } catch (x) { toastGagal(x); } }}>Simpan saksi</Button>}
          </div>
        ) : <p className="text-sm text-muted">{daftarSaksi.length ? daftarSaksi.map((s) => `${s.nama}${s.jabatan ? ` (${s.jabatan})` : ""}`).join(", ") : "Belum ada"}</p>}
      </Card>
      <BatchBaru sesi={d} open={baru} onOpenChange={setBaru} />
    </>
  );
}
