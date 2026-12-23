"use client";

/**
 * PERSEDIAAN FARMASI per depo.
 *  - Ringkasan stok layak pakai, penanda hampir habis / hampir & sudah kedaluwarsa
 *  - Klik baris → rincian batch (urut FEFO) + kartu stok
 *  - Penerimaan barang, stock opname, transfer antar depo, pemusnahan
 */
import Link from "next/link";
import { Fragment, useEffect, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeftRight, ChevronDown, ChevronRight, ClipboardList, PackagePlus, Plus, ScrollText, Trash2, TriangleAlert } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggalJam, tanggalSingkat, toInputDate } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { ExportMenu } from "@/components/shared/export-menu";
import { useAuth } from "@/hooks/use-auth";
import { PageHeader, Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { AngkaInput, UangInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { Pagination } from "@/components/ui/data-table";
import { Badge } from "@/components/ui/badge";
import { Drawer, Modal } from "@/components/ui/modal";
import { Combobox } from "@/components/ui/combobox";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { farmasiKeys, useDepoOptions } from "./api";
import { BARANG_FARMASI } from "@/features/farmasi/jenis-barang";

type StokRow = {
  id: number;
  kode: string;
  nama: string;
  kekuatan: string | null;
  satuan: string;
  jenis: string;
  golongan: string;
  stok_minimum: number;
  harga_beli: number;
  harga_jual: number;
  stok_layak: number;
  stok_expired: number;
  expired_terdekat: string | null;
  jumlah_batch: number;
  flag_habis: boolean;
  flag_expired: boolean;
  flag_hampir_expired: boolean;
};
type Batch = { id: number; no_batch: string; expired_at: string | null; qty: number; harga_beli: number; is_expired: number };
type Kartu = { barang: { nama: string; kode: string; satuan: string }; saldo_awal: number; rows: { id: number; no_batch: string; jenis: string; qty: number; saldo: number; keterangan: string | null; created_at: string; oleh: string | null }[] };

const JENIS_MUTASI: Record<string, string> = {
  MASUK: "Masuk",
  KELUAR: "Keluar (resep)",
  TRANSFER_MASUK: "Transfer masuk",
  TRANSFER_KELUAR: "Transfer keluar",
  RETUR: "Retur",
  PENYESUAIAN: "Penyesuaian / opname",
  RUSAK_EXPIRED: "Rusak / kedaluwarsa",
};

function useInvalidateStok() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: farmasiKeys.all });
}

function BatchRows({ barangId, depoId }: { barangId: number; depoId: number }) {
  const { data, isLoading } = useQuery({ queryKey: ["farmasi", "batch", barangId, depoId], queryFn: () => api.get<Batch[]>("/farmasi/stok/batch", { barang_id: barangId, depo_id: depoId }) });
  if (isLoading) return <tr><td colSpan={7}><Spinner className="py-3" /></td></tr>;
  if (!data?.length) return <tr><td colSpan={7} className="px-10 py-3 text-sm text-muted">Tidak ada batch dengan stok.</td></tr>;
  return (
    <>
      {data.map((b) => (
        <tr key={b.id} className="bg-surface-2/40 text-[13px]">
          <td />
          <td className="px-4 py-1.5 text-muted" colSpan={2}>
            Batch <b className="text-fg">{b.no_batch}</b>
          </td>
          <td className={cn("px-4 py-1.5", b.is_expired ? "font-bold text-danger" : "text-muted")}>{b.expired_at ? `ED ${tanggalSingkat(b.expired_at)}` : "Tanpa ED"}{b.is_expired ? " (kedaluwarsa)" : ""}</td>
          <td className="tabular px-4 py-1.5 text-right">{angka(b.qty, 2)}</td>
          <td className="tabular px-4 py-1.5 text-right text-muted">{rupiah(b.harga_beli)}</td>
          <td />
        </tr>
      ))}
    </>
  );
}

function KartuDrawer({ barangId, depoId, onClose }: { barangId: number | null; depoId: number; onClose: () => void }) {
  const [dari, setDari] = useState(() => toInputDate(new Date(Date.now() - 30 * 86_400_000)));
  const [sampai, setSampai] = useState(() => toInputDate());
  const { data, isLoading, error } = useQuery({
    queryKey: ["farmasi", "kartu", barangId, depoId, dari, sampai],
    queryFn: () => api.get<Kartu>("/farmasi/stok/kartu", { barang_id: barangId!, depo_id: depoId, dari, sampai }),
    enabled: Boolean(barangId),
  });
  return (
    <Drawer open={barangId !== null} onOpenChange={(o) => !o && onClose()} width="max-w-4xl" title="Kartu Stok" description={data ? `${data.barang.kode} — ${data.barang.nama}` : undefined}>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Dari">
          <Input type="date" value={dari} onChange={(e) => setDari(e.target.value)} />
        </Field>
        <Field label="Sampai">
          <Input type="date" value={sampai} onChange={(e) => setSampai(e.target.value)} />
        </Field>
        {data && <p className="pb-2 text-sm text-muted">Saldo awal periode: <b className="text-fg">{angka(data.saldo_awal, 2)}</b></p>}
      </div>
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorState message={errorMessage(error)} />
      ) : !data?.rows.length ? (
        <EmptyState title="Tidak ada mutasi pada periode ini" />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-surface-2 text-xs text-muted">
              <tr>
                <th className="px-3 py-2 text-left">Waktu</th>
                <th className="px-3 py-2 text-left">Jenis</th>
                <th className="px-3 py-2 text-left">Batch</th>
                <th className="px-3 py-2 text-right">Masuk</th>
                <th className="px-3 py-2 text-right">Keluar</th>
                <th className="px-3 py-2 text-right">Saldo</th>
                <th className="px-3 py-2 text-left">Keterangan</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((m) => (
                <tr key={m.id} className="border-t border-border">
                  <td className="whitespace-nowrap px-3 py-1.5">{tanggalJam(m.created_at)}</td>
                  <td className="px-3 py-1.5">{JENIS_MUTASI[m.jenis] ?? m.jenis}</td>
                  <td className="px-3 py-1.5 text-muted">{m.no_batch}</td>
                  <td className="tabular px-3 py-1.5 text-right text-success">{m.qty > 0 ? angka(m.qty, 2) : ""}</td>
                  <td className="tabular px-3 py-1.5 text-right text-danger">{m.qty < 0 ? angka(-m.qty, 2) : ""}</td>
                  <td className="tabular px-3 py-1.5 text-right font-semibold">{angka(m.saldo, 2)}</td>
                  <td className="px-3 py-1.5 text-muted">
                    {m.keterangan}
                    {m.oleh ? ` · ${m.oleh}` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Drawer>
  );
}

/** Nilai AngkaInput/UangInput (format Indonesia "1.500", "12,5"). Kosong/tidak valid → NaN. */
type Num = number | "";
const num = (v: Num) => (v === "" ? NaN : v);

type PRow = { key: number; barang_id: number | null; label?: string; jenis?: string; no_batch: string; expired_at: string; qty: Num; harga_beli: Num };
let k = 0;
const prow = (): PRow => ({ key: ++k, barang_id: null, no_batch: "", expired_at: "", qty: "", harga_beli: "" });

function PenerimaanModal({ open, onOpenChange, depoId }: { open: boolean; onOpenChange: (o: boolean) => void; depoId: number }) {
  const invalidate = useInvalidateStok();
  const [busy, setBusy] = useState(false);
  const [head, setHead] = useState({ tanggal: toInputDate(), no_faktur: "", supplier: "", update_harga: true });
  const [rows, setRows] = useState<PRow[]>([prow()]);
  const set = (key: number, patch: Partial<PRow>) => setRows((l) => l.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  // Number("15.000") = 15 → harga Rp 15.000 tersimpan Rp 15. Pakai parser format Indonesia.
  const total = rows.reduce((s, r) => s + (num(r.qty) || 0) * (num(r.harga_beli) || 0), 0);

  const submit = async () => {
    const items = rows.filter((r) => r.barang_id);
    if (!items.length) return toast.error("Tambahkan minimal satu barang");
    const tanpaBatch = items.find((r) => !r.no_batch.trim());
    if (tanpaBatch) return toast.error(`No. batch ${tanpaBatch.label ?? "barang"} wajib diisi`);
    const qtySalah = items.find((r) => !(num(r.qty) > 0));
    if (qtySalah) return toast.error(`Jumlah ${qtySalah.label ?? "barang"} harus lebih dari 0`);
    if (items.some((r) => r.harga_beli !== "" && !(num(r.harga_beli) >= 0))) return toast.error("Harga beli tidak valid");
    // Obat & BMHP wajib ber-ED (FEFO & peringatan kedaluwarsa); ED lampau ditolak (sama dengan server).
    const tanpaEd = items.find((r) => !r.expired_at && ["OBAT", "BMHP"].includes(r.jenis ?? ""));
    if (tanpaEd) return toast.error(`Tanggal kedaluwarsa ${tanpaEd.label ?? "barang"} wajib diisi`);
    const lewat = items.find((r) => r.expired_at && r.expired_at < toInputDate());
    if (lewat) return toast.error(`Tanggal kedaluwarsa ${lewat.label ?? "barang"} sudah lewat — barang kedaluwarsa tidak boleh diterima`);
    setBusy(true);
    try {
      const res = await api.post<{ no_penerimaan: string }>("/farmasi/stok/penerimaan", {
        depo_id: depoId,
        ...head,
        no_faktur: head.no_faktur || null,
        supplier: head.supplier || null,
        items: items.map((r) => ({ barang_id: r.barang_id, no_batch: r.no_batch.trim(), expired_at: r.expired_at || null, qty: num(r.qty), harga_beli: num(r.harga_beli) || 0 })),
      });
      toast.success(`Penerimaan ${res.no_penerimaan} tersimpan`);
      setRows([prow()]);
      setHead({ tanggal: toInputDate(), no_faktur: "", supplier: "", update_harga: true });
      invalidate();
      onOpenChange(false);
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title="Penerimaan Barang"
      description="Barang masuk dari PBF / distributor ke depo ini."
      onSubmit={submit}
      footer={
        <>
          <span className="mr-auto text-sm text-muted">Total: <b className="text-fg">{rupiah(total)}</b></span>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button type="submit" loading={busy}>Simpan Penerimaan</Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid cols={3}>
          <Field label="Tanggal" required>
            <Input type="date" value={head.tanggal} max={toInputDate()} onChange={(e) => setHead((h) => ({ ...h, tanggal: e.target.value }))} />
          </Field>
          <Field label="No. faktur">
            <Input value={head.no_faktur} maxLength={60} onChange={(e) => setHead((h) => ({ ...h, no_faktur: e.target.value }))} />
          </Field>
          <Field label="Supplier / PBF">
            <Input value={head.supplier} maxLength={150} onChange={(e) => setHead((h) => ({ ...h, supplier: e.target.value }))} />
          </Field>
        </FormGrid>
        <Checkbox label="Perbarui harga beli & harga jual barang (sesuai margin)" checked={head.update_harga} onChange={(e) => setHead((h) => ({ ...h, update_harga: e.target.checked }))} />
        <div className="space-y-2">
          <div className="hidden grid-cols-[minmax(0,2fr)_1fr_1fr_90px_1fr_36px] gap-2 px-1 text-xs font-semibold text-muted lg:grid">
            <span>Barang</span><span>No. batch</span><span>Kedaluwarsa</span><span>Jumlah</span><span>Harga beli</span><span />
          </div>
          {rows.map((r) => (
            <div key={r.key} className="grid grid-cols-2 gap-2 rounded-xl border border-border p-2 lg:grid-cols-[minmax(0,2fr)_1fr_1fr_90px_1fr_36px] lg:border-0 lg:p-0">
              <div className="col-span-2 lg:col-span-1">
                <Combobox<number> endpoint="/master/barang/options"
              params={BARANG_FARMASI} value={r.barang_id} initialLabel={r.label} onChange={(v, o) => set(r.key, { barang_id: v, label: o?.label, jenis: o?.jenis != null ? String(o.jenis) : undefined, harga_beli: o?.harga_beli != null && r.harga_beli === "" ? Number(o.harga_beli) : r.harga_beli })} placeholder="Cari barang" />
              </div>
              <Input placeholder="No. batch" value={r.no_batch} maxLength={40} onChange={(e) => set(r.key, { no_batch: e.target.value })} />
              <Input type="date" value={r.expired_at} min={toInputDate()} onChange={(e) => set(r.key, { expired_at: e.target.value })} aria-label="Tanggal kedaluwarsa" />
              <AngkaInput placeholder="Jml" aria-label="Jumlah" value={r.qty} onChange={(v) => set(r.key, { qty: v })} invalid={r.qty !== "" && !(num(r.qty) > 0)} />
              <UangInput desimal={2} placeholder="Harga" aria-label="Harga beli" value={r.harga_beli} onChange={(v) => set(r.key, { harga_beli: v })} />
              <Button variant="danger-ghost" size="icon" onClick={() => setRows((l) => (l.length > 1 ? l.filter((x) => x.key !== r.key) : [prow()]))} aria-label="Hapus baris">
                <Trash2 />
              </Button>
            </div>
          ))}
          <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setRows((l) => [...l, prow()])}>
            Tambah barang
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function OpnameModal({ open, onOpenChange, depoId }: { open: boolean; onOpenChange: (o: boolean) => void; depoId: number }) {
  const invalidate = useInvalidateStok();
  const [mode, setMode] = useState<"opname" | "rusak">("opname");
  const [barangId, setBarangId] = useState<number | null>(null);
  const [batch, setBatch] = useState("");
  const [qty, setQty] = useState<Num>("");
  const [ed, setEd] = useState("");
  const [alasan, setAlasan] = useState("");
  const [busy, setBusy] = useState(false);
  const batches = useQuery({
    queryKey: ["farmasi", "batch", barangId, depoId],
    queryFn: () => api.get<Batch[]>("/farmasi/stok/batch", { barang_id: barangId!, depo_id: depoId }),
    enabled: Boolean(barangId),
  });
  useEffect(() => setBatch(""), [barangId]);
  const current = batches.data?.find((b) => b.no_batch === batch.trim());
  // Batch yang belum tercatat (ditemukan saat opname) → wajib tanggal kedaluwarsa untuk obat/BMHP.
  const batchBaru = mode === "opname" && Boolean(barangId) && Boolean(batch.trim()) && !batches.isLoading && !current;
  const tutup = (o: boolean) => {
    if (!o) {
      setBarangId(null);
      setBatch("");
      setQty("");
      setEd("");
      setAlasan("");
    }
    onOpenChange(o);
  };

  const submit = async () => {
    const jml = num(qty);
    if (!barangId || !batch.trim() || alasan.trim().length < 3) return toast.error("Lengkapi barang, batch, jumlah & alasan");
    // NaN/kosong TIDAK boleh terkirim: JSON NaN → null → dulu dianggap 0 dan stok batch ter-nol-kan.
    if (!(jml >= 0) || (mode === "rusak" && !(jml > 0))) return toast.error("Jumlah tidak valid");
    setBusy(true);
    try {
      if (mode === "opname") {
        const r = await api.post<{ selisih: number }>("/farmasi/stok/penyesuaian", { depo_id: depoId, barang_id: barangId, no_batch: batch.trim(), expired_at: batchBaru ? ed || null : null, qty_fisik: jml, alasan: alasan.trim() });
        toast.success(r.selisih === 0 ? "Stok sudah sesuai" : `Stok disesuaikan (${r.selisih > 0 ? "+" : "−"}${angka(Math.abs(r.selisih), 2)})`);
      } else {
        await api.post("/farmasi/stok/rusak-expired", { depo_id: depoId, barang_id: barangId, no_batch: batch.trim(), qty: jml, alasan: alasan.trim() });
        toast.success("Barang rusak/kedaluwarsa dikeluarkan dari stok");
      }
      invalidate();
      tutup(false);
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={tutup}
      title={mode === "opname" ? "Stock Opname" : "Pemusnahan Rusak / Kedaluwarsa"}
      footer={
        <>
          <Button variant="ghost" onClick={() => tutup(false)}>Batal</Button>
          <Button variant={mode === "rusak" ? "danger" : "primary"} loading={busy} onClick={submit}>Simpan</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Tabs2 value={mode} onChange={setMode} />
        <p className="text-xs text-muted">
          Koreksi cepat satu batch. Untuk opname periodik seluruh depo (lembar hitung, persetujuan, BA) gunakan{" "}
          <Link className="text-primary underline" href="/logistik/opname">Stock Opname</Link>; untuk pemusnahan bersaksi (narkotika/psikotropika wajib){" "}
          <Link className="text-primary underline" href="/logistik/pemusnahan">Pemusnahan Persediaan</Link>.
        </p>
        <Field label="Barang" required>
          <Combobox<number> endpoint="/master/barang/options"
              params={BARANG_FARMASI} value={barangId} onChange={(v) => setBarangId(v)} placeholder="Cari barang" />
        </Field>
        <Field label="No. batch" required hint={mode === "opname" ? "Pilih batch yang ada, atau ketik batch baru yang ditemukan saat opname." : undefined}>
          <Input list="batch-list" value={batch} onChange={(e) => setBatch(e.target.value)} maxLength={40} />
          <datalist id="batch-list">
            {batches.data?.map((b) => (
              <option key={b.id} value={b.no_batch}>{`stok ${angka(b.qty, 2)}${b.expired_at ? ` · ED ${b.expired_at}` : ""}`}</option>
            ))}
          </datalist>
        </Field>
        <Field label={mode === "opname" ? "Jumlah fisik (hasil hitung)" : "Jumlah dikeluarkan"} required hint={current ? `Stok sistem batch ini: ${angka(current.qty, 2)}` : undefined}>
          <AngkaInput value={qty} onChange={setQty} invalid={qty !== "" && !(num(qty) >= 0)} />
        </Field>
        {batchBaru && (
          <Field label="Tanggal kedaluwarsa batch baru" hint="Batch ini belum tercatat di depo. Wajib untuk obat & BMHP.">
            <Input type="date" value={ed} onChange={(e) => setEd(e.target.value)} />
          </Field>
        )}
        <Field label="Alasan / keterangan" required>
          <Input value={alasan} maxLength={255} onChange={(e) => setAlasan(e.target.value)} placeholder={mode === "opname" ? "mis. Opname akhir bulan" : "mis. Kedaluwarsa, dimusnahkan dengan berita acara No. ..."} />
        </Field>
      </div>
    </Modal>
  );
}

function Tabs2({ value, onChange }: { value: "opname" | "rusak"; onChange: (v: "opname" | "rusak") => void }) {
  return (
    <div className="flex rounded-xl bg-surface-2 p-1">
      {(["opname", "rusak"] as const).map((v) => (
        <button key={v} type="button" onClick={() => onChange(v)} className={cn("flex-1 rounded-lg px-3 py-1.5 text-sm font-semibold", value === v ? "bg-surface shadow-soft" : "text-muted")}>
          {v === "opname" ? "Stock opname" : "Rusak / kedaluwarsa"}
        </button>
      ))}
    </div>
  );
}

function TransferModal({ open, onOpenChange, depoId }: { open: boolean; onOpenChange: (o: boolean) => void; depoId: number }) {
  const invalidate = useInvalidateStok();
  // Depo tujuan boleh depo mana pun (asal tetap depo penugasan — dicek server).
  const depos = useDepoOptions({ semua: true });
  const [ke, setKe] = useState<number | "">("");
  const [catatan, setCatatan] = useState("");
  const [rows, setRows] = useState<{ key: number; barang_id: number | null; label?: string; qty: Num }[]>([{ key: ++k, barang_id: null, qty: "" }]);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const items = rows.filter((r) => r.barang_id && num(r.qty) > 0);
    // Barang terpilih dengan jumlah kosong / tidak valid ("1,2,3") TIDAK boleh dibuang diam-diam.
    const salah = rows.filter((r) => r.barang_id && !(num(r.qty) > 0));
    if (salah.length) return toast.error(`Jumlah tidak valid untuk: ${salah.map((r) => r.label ?? "barang terpilih").join(", ")}`);
    if (!ke) return toast.error("Pilih depo tujuan");
    if (!items.length) return toast.error("Tambahkan barang & jumlah");
    setBusy(true);
    try {
      const r = await api.post<{ no_transfer: string }>("/farmasi/stok/transfer", { dari_depo_id: depoId, ke_depo_id: ke, catatan: catatan || null, items: items.map((x) => ({ barang_id: x.barang_id, qty: num(x.qty) })) });
      toast.success(`Transfer ${r.no_transfer} berhasil`);
      invalidate();
      setRows([{ key: ++k, barang_id: null, qty: "" }]);
      onOpenChange(false);
    } catch (e) {
      toast.error(errorMessage(e), { duration: 8000 });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Transfer Antar Depo"
      description="Barang keluar dari depo ini dengan urutan FEFO dan masuk ke depo tujuan dengan batch yang sama."
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button type="submit" loading={busy}>Kirim Transfer</Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid cols={2}>
          <Field label="Depo tujuan" required>
            <Select value={ke} onChange={(e) => setKe(e.target.value ? Number(e.target.value) : "")} placeholder="— Pilih —" options={(depos.data ?? []).filter((d) => d.value !== depoId)} />
          </Field>
          <Field label="Catatan">
            <Input value={catatan} maxLength={200} onChange={(e) => setCatatan(e.target.value)} placeholder="mis. Permintaan ruang Melati" />
          </Field>
        </FormGrid>
        {rows.map((r) => (
          <div key={r.key} className="grid grid-cols-[minmax(0,1fr)_110px_36px] gap-2">
            <Combobox<number> endpoint="/master/barang/options"
              params={BARANG_FARMASI} value={r.barang_id} initialLabel={r.label} onChange={(v, o) => setRows((l) => l.map((x) => (x.key === r.key ? { ...x, barang_id: v, label: o?.label } : x)))} placeholder="Cari barang" />
            <AngkaInput placeholder="Jumlah" aria-label="Jumlah" value={r.qty} onChange={(v) => setRows((l) => l.map((x) => (x.key === r.key ? { ...x, qty: v } : x)))} invalid={r.qty !== "" && !(num(r.qty) > 0)} />
            <Button variant="danger-ghost" size="icon" onClick={() => setRows((l) => (l.length > 1 ? l.filter((x) => x.key !== r.key) : l))} aria-label="Hapus">
              <Trash2 />
            </Button>
          </div>
        ))}
        <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setRows((l) => [...l, { key: ++k, barang_id: null, qty: "" }])}>
          Tambah barang
        </Button>
      </div>
    </Modal>
  );
}

export function StokPage() {
  const { can } = useAuth();
  const depos = useDepoOptions();
  const [state, setState] = useUrlState({ depo: "", q: "", page: "1", filter: "" });
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [kartuId, setKartuId] = useState<number | null>(null);
  const [modal, setModal] = useState<"terima" | "opname" | "transfer" | null>(null);
  // Depo dari URL hanya dipakai bila termasuk depo penugasan pengguna; selain itu (tautan lama /
  // depo orang lain) jatuh ke depo pertama — pemilih tidak boleh menampilkan depo A sambil memuat depo B.
  const depoUrl = Number(state.depo);
  const depoId = (depos.data?.some((d) => d.value === depoUrl) ? depoUrl : null) ?? depos.data?.[0]?.value ?? null;
  const bolehKelola = can("farmasi.stok");

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: farmasiKeys.stok({ depoId, ...state }),
    queryFn: ({ signal }) =>
      api.list<StokRow>(
        "/farmasi/stok",
        { depo_id: depoId!, q: state.q, page: Number(state.page), hampir_habis: state.filter === "habis" ? 1 : undefined, hampir_expired: state.filter === "expired" ? 1 : undefined },
        signal,
      ),
    enabled: Boolean(depoId),
    placeholderData: keepPreviousData,
  });

  const toggle = (id: number) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <>
      <PageHeader
        title="Stok Obat & Alkes"
        description="Persediaan per depo dengan prinsip FEFO (kedaluwarsa terdekat keluar lebih dulu)."
        actions={
          <>
            <ExportMenu dataset="stok" params={{ unit_id: depoId ?? undefined, q: state.q, kedaluwarsa_hari: state.filter === "expired" ? 90 : undefined }} size="md" />
            {bolehKelola && depoId && (
              <>
                <Button variant="outline" icon={<ArrowLeftRight />} onClick={() => setModal("transfer")}>Transfer</Button>
                <Button variant="outline" icon={<ClipboardList />} onClick={() => setModal("opname")}>Opname / Pemusnahan</Button>
                <Button icon={<PackagePlus />} onClick={() => setModal("terima")}>Penerimaan Barang</Button>
              </>
            )}
          </>
        }
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Select className="w-64" value={depoId ?? ""} onChange={(e) => setState({ depo: e.target.value, page: "1" })} options={depos.data ?? []} />
          <SearchInput value={state.q} onChange={(q) => setState({ q, page: "1" })} placeholder="Cari kode / nama / generik" />
          <Select
            className="w-52"
            value={state.filter}
            onChange={(e) => setState({ filter: e.target.value, page: "1" })}
            options={[{ value: "", label: "Semua barang" }, { value: "habis", label: "Hampir habis" }, { value: "expired", label: "Hampir / sudah kedaluwarsa" }]}
          />
        </div>
        {error ? (
          <ErrorState message={errorMessage(error)} onRetry={refetch} />
        ) : isLoading || (!depoId && depos.isLoading) ? (
          <Spinner />
        ) : !depoId ? (
          <EmptyState title="Tidak ada depo farmasi untuk Anda" description="Akun Anda belum ditugaskan ke depo farmasi (unit kerja), atau belum ada unit berjenis FARMASI. Hubungi Admin." />
        ) : !data?.data.length ? (
          <EmptyState title="Tidak ada barang" />
        ) : (
          <div className="scrollbar-thin overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="bg-surface-2/80 text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="w-8" />
                  <th className="px-4 py-2.5 text-left font-semibold">Kode</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Nama</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Status</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Stok layak</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Harga jual</th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {data.data.map((r) => (
                  <Fragment key={r.id}>
                    <tr className="cursor-pointer border-t border-border hover:bg-primary-50/60 dark:hover:bg-primary-900/10" onClick={() => toggle(r.id)}>
                      <td className="pl-3 text-subtle">{expanded.has(r.id) ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</td>
                      <td className="tabular px-4 py-2.5 text-muted">{r.kode}</td>
                      <td className="px-4 py-2.5">
                        <p className="font-semibold">{r.nama}{r.kekuatan ? ` ${r.kekuatan}` : ""}</p>
                        <p className="text-xs text-muted">{r.satuan} · {r.jumlah_batch} batch</p>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex flex-wrap gap-1">
                          {r.flag_habis && <Badge tone="warning">{Number(r.stok_layak) <= 0 ? "Habis" : "Hampir habis"}</Badge>}
                          {r.flag_hampir_expired && <Badge tone="warning"><TriangleAlert className="size-3" /> ED {tanggalSingkat(r.expired_terdekat)}</Badge>}
                          {r.flag_expired && <Badge tone="danger">Ada kedaluwarsa ({angka(r.stok_expired, 2)})</Badge>}
                          {!r.flag_habis && !r.flag_hampir_expired && !r.flag_expired && <Badge tone="success">Aman</Badge>}
                        </div>
                      </td>
                      <td className="tabular px-4 py-2.5 text-right text-base font-bold">{angka(r.stok_layak, 2)}</td>
                      <td className="tabular px-4 py-2.5 text-right text-muted">{rupiah(r.harga_jual)}</td>
                      <td className="px-4 py-2.5 text-right">
                        <Button
                          size="xs"
                          variant="ghost"
                          icon={<ScrollText />}
                          onClick={(e) => {
                            e.stopPropagation();
                            setKartuId(r.id);
                          }}
                        >
                          Kartu stok
                        </Button>
                      </td>
                    </tr>
                    {expanded.has(r.id) && <BatchRows barangId={r.id} depoId={depoId} />}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination meta={data?.meta} onPageChange={(p) => setState({ page: String(p) })} className="border-t border-border" />
      </Card>

      {depoId && (
        <>
          <KartuDrawer barangId={kartuId} depoId={depoId} onClose={() => setKartuId(null)} />
          <PenerimaanModal open={modal === "terima"} onOpenChange={(o) => setModal(o ? "terima" : null)} depoId={depoId} />
          <OpnameModal open={modal === "opname"} onOpenChange={(o) => setModal(o ? "opname" : null)} depoId={depoId} />
          <TransferModal open={modal === "transfer"} onOpenChange={(o) => setModal(o ? "transfer" : null)} depoId={depoId} />
        </>
      )}
    </>
  );
}
