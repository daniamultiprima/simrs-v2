"use client";

/**
 * PENERIMAAN BARANG (GRN) dari PO + daftar FAKTUR pemasok (hutang) + RETUR.
 * Pindai barcode GS1 kemasan → baris PO dengan GTIN sama terisi no. batch & kedaluwarsa (N2-38).
 *
 * Penerimaan bisa bertahap. Barang medis wajib no. batch; obat/BMHP wajib
 * tanggal kedaluwarsa. Setelah disimpan: stok gudang bertambah, faktur (utang)
 * tercatat dengan jatuh tempo sesuai termin PO, dan jurnal akuntansi dibuat
 * otomatis oleh modul keuangan.
 */
import { useState } from "react";
import { toast } from "sonner";
import { PackageCheck, Printer, Undo2 } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggalSingkat, toInputDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { PageHeader, Card, DescList } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Drawer } from "@/components/ui/modal";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Tabs } from "@/components/ui/tabs";
import { useLogDetail, useLogList, useLogMutation, type Faktur, type PO, type Penerimaan, type Retur } from "./api";
import { STATUS_FAKTUR } from "./ui";
import { AngkaInput } from "@/components/ui/standar-input";
import { PemindaiGs1, type HasilPindai } from "@/components/shared/pemindai-gs1";
import { pesanGalatGs1 } from "@/lib/standar/gs1";

const BUTUH_BATCH = new Set(["OBAT", "ALKES", "BMHP"]);
const BUTUH_ED = new Set(["OBAT", "BMHP"]);
type BarisTerima = { po_item_id: number; qty: number | ""; no_batch: string; expired_at: string };

type TerimaProps = { open: boolean; onOpenChange: (o: boolean) => void; poAwal?: number | null; onSaved: (g: Penerimaan) => void };

// Dipasang ulang setiap dibuka agar isian sebelumnya tidak terbawa.
function TerimaForm(props: TerimaProps) {
  return props.open ? <TerimaFormBody key={props.poAwal ?? "baru"} {...props} /> : null;
}

function TerimaFormBody({ open, onOpenChange, poAwal, onSaved }: TerimaProps) {
  const poList = useLogList<PO>("/logistik/po", { status: "DITERBITKAN,SEBAGIAN", limit: 100 }, open);
  const [poId, setPoIdRaw] = useState<string>(poAwal ? String(poAwal) : "");
  const { data: po } = useLogDetail<PO>(poId ? `/logistik/po/${poId}` : null);
  // Isian per baris PO disimpan sebagai "perubahan"; baris lengkap diturunkan dari PO.
  const [ubah, setUbah] = useState<Record<number, Partial<BarisTerima>>>({});
  const setPoId = (v: string) => {
    setPoIdRaw(v);
    setUbah({});
  };
  const rows: BarisTerima[] = (po?.items ?? [])
    .filter((i) => i.qty_sisa > 0)
    .map((i) => ({ po_item_id: i.id, qty: Number(i.qty_sisa), no_batch: "", expired_at: "", ...ubah[i.id] }));
  const [noFaktur, setNoFaktur] = useState("");
  const [tglFaktur, setTglFaktur] = useState(toInputDate());
  const [sj, setSj] = useState("");
  const [catatan, setCatatan] = useState("");


  const save = useLogMutation<void, Penerimaan>("post", () => "/logistik/penerimaan", () => ({
    po_id: Number(poId),
    no_faktur: noFaktur,
    tanggal_faktur: tglFaktur || null,
    no_surat_jalan: sj || null,
    catatan: catatan || null,
    items: rows.filter((r) => Number(r.qty) > 0).map((r) => ({ po_item_id: r.po_item_id, qty: Number(r.qty), no_batch: r.no_batch || undefined, expired_at: r.expired_at || null })),
  }));

  const set = (id: number, patch: Partial<BarisTerima>) => setUbah((u) => ({ ...u, [id]: { ...u[id], ...patch } }));

  /** Pindai GS1 kemasan → baris PO dengan barang ber-GTIN sama: isi no. batch & kedaluwarsa (N2-38). */
  const terapkanPindai = (h: HasilPindai) => {
    const g = h.hasil;
    if (g.gs1 && !g.valid) return toast.error(`Barcode tidak terbaca benar: ${pesanGalatGs1(g)}`);
    if (!h.barang) return toast.error(g.gtin ? `GTIN ${g.gtin} belum terdaftar di master barang — isi GTIN di Master Obat & Barang` : "Kode tidak dikenali sebagai barcode GS1 maupun kode barang");
    const baris = rows.find((r) => itemOf(r.po_item_id)?.barang_id === h.barang!.id);
    if (!baris) return toast.error(`${h.barang.nama} tidak ada di PO ini (atau sudah diterima penuh)`);
    if (h.kedaluwarsa) return toast.error(`${h.barang.nama}: batch ${g.batch ?? "-"} sudah kedaluwarsa (${tanggalSingkat(g.kedaluwarsa)}) — tidak boleh diterima`);
    if (g.batch && baris.no_batch && baris.no_batch !== g.batch) {
      return toast.warning(`${h.barang.nama}: baris sudah berisi batch ${baris.no_batch}. Satu baris = satu batch per penerimaan — simpan dulu, lalu terima batch ${g.batch} pada penerimaan berikutnya.`);
    }
    if (!g.batch && !g.kedaluwarsa) return toast.info(`${h.barang.nama} ditemukan di PO, tetapi barcode tidak memuat batch/kedaluwarsa — isi manual`);
    set(baris.po_item_id, { no_batch: g.batch ?? baris.no_batch, expired_at: g.kedaluwarsa ?? baris.expired_at });
    toast.success(`${h.barang.nama}: batch ${g.batch ?? baris.no_batch ?? "-"}${g.kedaluwarsa ? `, ED ${tanggalSingkat(g.kedaluwarsa)}` : ""} terisi`);
  };
  const itemOf = (id: number) => po?.items?.find((i) => i.id === id);
  const total = rows.reduce((s, r) => s + Number(r.qty || 0) * (itemOf(r.po_item_id)?.harga_net ?? 0), 0);
  const pajak = Math.round((total * Number(po?.ppn_persen ?? 0)) / 100);

  const submit = async () => {
    if (!poId) return toast.error("Pilih PO terlebih dahulu");
    if (!noFaktur.trim()) return toast.error("No. faktur wajib diisi");
    // Teks jumlah tidak valid (NaN) dulu dilewati diam-diam seperti 0.
    const qtySalah = rows.find((r) => r.qty !== "" && !(Number(r.qty) >= 0));
    if (qtySalah) return toast.error(`${itemOf(qtySalah.po_item_id)?.nama ?? "Barang"}: jumlah tidak valid (contoh 1.500 atau 12,5)`);
    for (const r of rows.filter((x) => Number(x.qty) > 0)) {
      const it = itemOf(r.po_item_id);
      if (!it) continue;
      if (Number(r.qty) > it.qty_sisa) return toast.error(`${it.nama}: melebihi sisa PO (${angka(it.qty_sisa, 2)})`);
      if (BUTUH_BATCH.has(it.jenis) && !r.no_batch) return toast.error(`${it.nama}: no. batch wajib diisi`);
      if (BUTUH_ED.has(it.jenis) && !r.expired_at) return toast.error(`${it.nama}: tanggal kedaluwarsa wajib diisi`);
    }
    if (!rows.some((r) => Number(r.qty) > 0)) return toast.error("Isi jumlah diterima minimal satu barang");
    try {
      const g = await save.mutateAsync();
      toast.success(`${g.no_penerimaan} tersimpan — stok gudang bertambah, faktur jatuh tempo ${tanggalSingkat(g.jatuh_tempo)}`, { action: { label: "Cetak", onClick: () => window.open(`/cetak/penerimaan-barang/${g.id}`, "_blank", "noopener") } });
      onOpenChange(false);
      onSaved(g);
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      dismissable={false}
      width="max-w-5xl"
      title="Penerimaan Barang"
      description="Cocokkan barang datang dengan PO & faktur pemasok."
      footer={
        <>
          <span className="mr-auto text-sm text-muted">DPP <b className="tabular text-fg">{rupiah(total)}</b> · PPN <b className="tabular text-fg">{rupiah(pajak)}</b> · Total <b className="tabular text-fg">{rupiah(total + pajak)}</b></span>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button icon={<PackageCheck />} loading={save.isPending} onClick={submit}>Simpan penerimaan</Button>
        </>
      }
    >
      <div className="space-y-6">
        <FormGrid cols={4}>
          <Field label="Purchase order" required className="sm:col-span-2">
            <Select value={poId} onChange={(e) => setPoId(e.target.value)} placeholder="— Pilih PO terbuka —" options={(poList.data?.data ?? []).map((p) => ({ value: p.id, label: `${p.no_po} · ${p.pemasok_nama}` }))} />
          </Field>
          <Field label="No. faktur" required>
            <Input value={noFaktur} onChange={(e) => setNoFaktur(e.target.value)} />
          </Field>
          <Field label="Tanggal faktur">
            <Input type="date" value={tglFaktur} onChange={(e) => setTglFaktur(e.target.value)} />
          </Field>
          <Field label="No. surat jalan">
            <Input value={sj} onChange={(e) => setSj(e.target.value)} />
          </Field>
          <Field label="Catatan" className="sm:col-span-3">
            <Textarea rows={1} value={catatan} onChange={(e) => setCatatan(e.target.value)} />
          </Field>
        </FormGrid>
        {po && (
          <PemindaiGs1
            label="Pindai barcode GS1 kemasan (isi otomatis batch & kedaluwarsa)"
            placeholder="Pindai DataMatrix / GS1-128 pada kemasan barang"
            kosongkanSetelahPindai
            onHasil={terapkanPindai}
          />
        )}
        {po && (
          <Card padded={false}>
            <div className="scrollbar-thin overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="border-b border-border bg-surface-2/70 text-left text-xs font-semibold uppercase tracking-wide text-muted">
                    <th className="px-4 py-2">Barang</th>
                    <th className="px-4 py-2 text-right">Sisa PO</th>
                    <th className="px-4 py-2">Diterima</th>
                    <th className="px-4 py-2">No. batch</th>
                    <th className="px-4 py-2">Kedaluwarsa</th>
                    <th className="px-4 py-2 text-right">Harga net</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const it = itemOf(r.po_item_id)!;
                    const over = Number(r.qty) > it.qty_sisa;
                    return (
                      <tr key={r.po_item_id} className="border-b border-border">
                        <td className="px-4 py-2"><p className="font-semibold">{it.nama}</p><p className="text-xs text-muted">{it.kode} · {it.jenis}</p></td>
                        <td className="tabular px-4 py-2 text-right">{angka(it.qty_sisa, 2)} {it.satuan}</td>
                        <td className="px-4 py-2"><AngkaInput value={r.qty} invalid={over || (r.qty !== "" && !(Number(r.qty) >= 0))} onChange={(v) => set(r.po_item_id, { qty: v })} className="w-28" aria-label={`Jumlah diterima ${it.nama}`} /></td>
                        <td className="px-4 py-2"><Input value={r.no_batch} onChange={(e) => set(r.po_item_id, { no_batch: e.target.value })} placeholder={BUTUH_BATCH.has(it.jenis) ? "wajib" : "opsional"} className="w-32" /></td>
                        <td className="px-4 py-2"><Input type="date" value={r.expired_at} min={toInputDate()} onChange={(e) => set(r.po_item_id, { expired_at: e.target.value })} className={cn("w-40", BUTUH_ED.has(it.jenis) && !r.expired_at && "border-warning")} /></td>
                        <td className="tabular px-4 py-2 text-right">{rupiah(it.harga_net)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        )}
        {po && <Alert tone="info">Harga perolehan persediaan dicatat termasuk PPN {angka(po.ppn_persen, 2)}% (PPN masukan jasa kesehatan umumnya tidak dapat dikreditkan).</Alert>}
      </div>
    </Drawer>
  );
}

function ReturForm({ g, open, onOpenChange }: { g: Penerimaan; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [qty, setQty] = useState<Record<number, number | "">>({});
  const [alasan, setAlasan] = useState("");
  const save = useLogMutation<void, Retur>("post", () => "/logistik/retur", () => ({
    penerimaan_id: g.id,
    alasan,
    items: Object.entries(qty).filter(([, v]) => Number(v) > 0).map(([k, v]) => ({ penerimaan_item_id: Number(k), qty: Number(v) })),
  }));
  const submit = async () => {
    if (!alasan.trim()) return toast.error("Alasan retur wajib diisi");
    if (Object.values(qty).some((v) => v !== "" && !(Number(v) >= 0))) return toast.error("Ada jumlah retur yang tidak valid (contoh 1.500 atau 12,5)");
    if (!Object.values(qty).some((v) => Number(v) > 0)) return toast.error("Isi jumlah retur");
    try {
      const r = await save.mutateAsync();
      toast.success(`Retur ${r.no_retur} — nota kredit ${rupiah(r.total)}`, { action: { label: "Cetak nota", onClick: () => window.open(`/cetak/retur-pemasok/${r.id}`, "_blank", "noopener") } });
      setQty({});
      setAlasan("");
      onOpenChange(false);
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title={`Retur ke pemasok — ${g.no_penerimaan}`} description={g.pemasok_nama} width="max-w-3xl" footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button icon={<Undo2 />} loading={save.isPending} onClick={submit}>Simpan retur</Button></>}>
      <div className="space-y-4">
        <Field label="Alasan retur" required><Textarea value={alasan} onChange={(e) => setAlasan(e.target.value)} placeholder="mis. kemasan rusak, tidak sesuai spesifikasi, mendekati kedaluwarsa" /></Field>
        {g.items?.map((i) => (
          <div key={i.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3">
            <div><p className="font-semibold">{i.nama}</p><p className="text-xs text-muted">Batch {i.no_batch} · bisa diretur {angka(i.qty_bisa_retur, 2)} {i.satuan}</p></div>
            <AngkaInput value={qty[i.id] ?? ""} disabled={i.qty_bisa_retur <= 0} invalid={Number(qty[i.id]) > i.qty_bisa_retur} onChange={(v) => setQty((q) => ({ ...q, [i.id]: v }))} className="w-28" aria-label={`Jumlah retur ${i.nama}`} />
          </div>
        ))}
      </div>
    </Drawer>
  );
}

function PenerimaanDrawer({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { can } = useAuth();
  const { data: g, isLoading } = useLogDetail<Penerimaan>(id ? `/logistik/penerimaan/${id}` : null);
  const [retur, setRetur] = useState(false);
  return (
    <>
      <Drawer
        open={Boolean(id)}
        onOpenChange={(o) => !o && onClose()}
        width="max-w-4xl"
        title={g ? g.no_penerimaan : "Penerimaan"}
        description={g ? `${g.pemasok_nama} · PO ${g.no_po}` : undefined}
        footer={g && (
          <div className="flex w-full flex-wrap justify-end gap-2">
            <Button variant="ghost" icon={<Printer />} onClick={() => window.open(`/cetak/penerimaan-barang/${g.id}`, "_blank", "noopener")}>Cetak bukti penerimaan</Button>
            {(g.retur ?? []).map((r) => (
              <Button key={r.id} variant="ghost" icon={<Printer />} onClick={() => window.open(`/cetak/retur-pemasok/${r.id}`, "_blank", "noopener")}>Nota retur {r.no_retur}</Button>
            ))}
            {can("logistik.terima") && (g.items ?? []).some((i) => Number(i.qty_bisa_retur) > 0) && <Button variant="outline" icon={<Undo2 />} onClick={() => setRetur(true)}>Retur ke pemasok</Button>}
          </div>
        )}
      >
        {isLoading || !g ? <Spinner /> : (
          <div className="space-y-6">
            <DescList cols={3} items={[
              { label: "Tanggal terima", value: tanggalSingkat(g.tanggal) },
              { label: "Diterima oleh", value: g.penerima_nama },
              { label: "Gudang", value: g.gudang_nama },
              { label: "No. faktur", value: g.no_faktur },
              { label: "Jatuh tempo", value: tanggalSingkat(g.jatuh_tempo) },
              { label: "Status faktur", value: <StatusBadge status={g.status_faktur} map={STATUS_FAKTUR} /> },
            ]} />
            <Card padded={false}>
              <DataTable rows={g.items} rowKey={(i) => i.id} columns={[
                { key: "nama", header: "Barang", cell: (i) => (<div><p className="font-semibold">{i.nama}</p><p className="text-xs text-muted">Batch {i.no_batch}{i.expired_at ? ` · ED ${tanggalSingkat(i.expired_at)}` : ""}</p></div>) },
                { key: "qty", header: "Jumlah", align: "right", cell: (i) => (<span className="tabular">{angka(i.qty, 2)} {i.satuan}{i.qty_retur > 0 && <span className="block text-xs text-danger">retur {angka(i.qty_retur, 2)}</span>}</span>) },
                { key: "harga", header: "Harga net", align: "right", cell: (i) => <span className="tabular">{rupiah(i.harga_net)}</span> },
                { key: "sub", header: "Subtotal", align: "right", cell: (i) => <span className="tabular font-semibold">{rupiah(i.subtotal)}</span> },
              ]} />
              <div className="border-t border-border px-4 py-3 text-right text-sm">
                <p className="text-muted">DPP {rupiah(g.subtotal)} · PPN {rupiah(g.ppn)}</p>
                <p className="text-base font-extrabold">Total {rupiah(g.total)}</p>
                {Number(g.retur_total) > 0 && <p className="text-danger">Nota kredit retur −{rupiah(g.retur_total)}</p>}
              </div>
            </Card>
          </div>
        )}
      </Drawer>
      {g && <ReturForm g={g} open={retur} onOpenChange={setRetur} />}
    </>
  );
}

export function PenerimaanPage() {
  const { can } = useAuth();
  const [state, setState] = useUrlState({ q: "", page: "1", tab: "penerimaan", id: "", po: "" });
  const [formOpenLokal, setFormOpen] = useState(false);
  // ?po=ID dari halaman PO langsung membuka form penerimaan.
  const formOpen = formOpenLokal || Boolean(state.po);
  const grn = useLogList<Penerimaan>("/logistik/penerimaan", { q: state.q, page: Number(state.page) }, state.tab === "penerimaan");
  const fak = useLogList<Faktur>("/logistik/faktur", { q: state.q, page: Number(state.page), status: "BELUM_LUNAS,SEBAGIAN" }, state.tab === "faktur");
  const ret = useLogList<Retur>("/logistik/retur", { q: state.q, page: Number(state.page) }, state.tab === "retur");

  return (
    <>
      <PageHeader title="Penerimaan Barang" description="Barang datang dari pemasok, faktur (utang), dan retur." actions={can("logistik.terima") && <Button icon={<PackageCheck />} onClick={() => setFormOpen(true)}>Terima barang</Button>} />
      <Card padded={false}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
          <Tabs variant="pill" value={state.tab} onValueChange={(tab) => setState({ tab, page: "1" })} items={[{ value: "penerimaan", label: "Penerimaan" }, { value: "faktur", label: "Faktur belum lunas" }, { value: "retur", label: "Retur" }]} />
          <SearchInput value={state.q} onChange={(q) => setState({ q, page: "1" })} placeholder="Cari nomor / pemasok / faktur" />
        </div>
        {state.tab === "penerimaan" && (
          <>
            <DataTable<Penerimaan> rows={grn.data?.data} loading={grn.isLoading} error={grn.error ? errorMessage(grn.error) : null} rowKey={(r) => r.id} onRowClick={(r) => setState({ id: String(r.id) })} columns={[
              { key: "no", header: "No. penerimaan", cell: (r) => (<div><p className="font-semibold text-primary-700 dark:text-primary-300">{r.no_penerimaan}</p><p className="text-xs text-muted">{tanggalSingkat(r.tanggal)} · {r.no_po}</p></div>) },
              { key: "pemasok", header: "Pemasok", cell: (r) => r.pemasok_nama },
              { key: "faktur", header: "Faktur", hideOnMobile: true, cell: (r) => (<div><p>{r.no_faktur}</p><p className="text-xs text-muted">Jatuh tempo {tanggalSingkat(r.jatuh_tempo)}</p></div>) },
              { key: "total", header: "Total", align: "right", cell: (r) => <span className="tabular font-semibold">{rupiah(r.total)}</span> },
              { key: "status", header: "Faktur", cell: (r) => <StatusBadge status={r.status_faktur} map={STATUS_FAKTUR} /> },
            ]} />
            <Pagination meta={grn.data?.meta} onPageChange={(p) => setState({ page: String(p) })} className="border-t border-border" />
          </>
        )}
        {state.tab === "faktur" && (
          <>
            <DataTable<Faktur> rows={fak.data?.data} loading={fak.isLoading} error={fak.error ? errorMessage(fak.error) : null} rowKey={(r) => r.id} columns={[
              { key: "pemasok", header: "Pemasok", cell: (r) => (<div><p className="font-semibold">{r.pemasok_nama}</p><p className="text-xs text-muted">{r.no_faktur} · {r.no_penerimaan}</p></div>) },
              { key: "tempo", header: "Jatuh tempo", cell: (r) => (<div><p>{tanggalSingkat(r.jatuh_tempo)}</p>{r.hari_ke_jatuh_tempo < 0 ? <Badge tone="danger">Lewat {Math.abs(r.hari_ke_jatuh_tempo)} hari</Badge> : <span className="text-xs text-muted">{r.hari_ke_jatuh_tempo} hari lagi</span>}</div>) },
              { key: "total", header: "Total", align: "right", hideOnMobile: true, cell: (r) => <span className="tabular">{rupiah(r.total)}</span> },
              { key: "sisa", header: "Sisa utang", align: "right", cell: (r) => <span className="tabular font-semibold">{rupiah(r.sisa)}</span> },
              { key: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_FAKTUR} /> },
              { key: "cocok", header: "Verifikasi tagihan", hideOnMobile: true, cell: (r) => <Badge tone={r.status_cocok === "COCOK" ? "success" : r.status_cocok === "SELISIH" ? "warning" : r.status_cocok === "DISETUJUI" ? "info" : "neutral"}>{r.status_cocok === "COCOK" ? "cocok" : r.status_cocok === "SELISIH" ? "selisih" : r.status_cocok === "DISETUJUI" ? "selisih disetujui" : "belum"}</Badge> },
            ]} />
            <Pagination meta={fak.data?.meta} onPageChange={(p) => setState({ page: String(p) })} className="border-t border-border" />
            <p className="px-4 pb-4 text-xs text-subtle">Tagihan dicocokkan dengan PO & penerimaan di Akuntansi → Verifikasi Faktur Pemasok; pembayaran utang dicatat di modul Keuangan & Akuntansi.</p>
          </>
        )}
        {state.tab === "retur" && (
          <>
            <DataTable<Retur> rows={ret.data?.data} loading={ret.isLoading} error={ret.error ? errorMessage(ret.error) : null} rowKey={(r) => r.id} columns={[
              { key: "no", header: "No. retur", cell: (r) => (<div><p className="font-semibold">{r.no_retur}</p><p className="text-xs text-muted">{tanggalSingkat(r.tanggal)} · {r.no_penerimaan}</p></div>) },
              { key: "pemasok", header: "Pemasok", cell: (r) => r.pemasok_nama },
              { key: "alasan", header: "Alasan", hideOnMobile: true, cell: (r) => <span className="line-clamp-1 text-muted">{r.alasan}</span> },
              { key: "total", header: "Nota kredit", align: "right", cell: (r) => <span className="tabular font-semibold">{rupiah(r.total)}</span> },
              { key: "cetak", header: "", align: "right", cell: (r) => <Button variant="ghost" size="xs" icon={<Printer />} aria-label={`Cetak nota retur ${r.no_retur}`} onClick={() => window.open(`/cetak/retur-pemasok/${r.id}`, "_blank", "noopener")} /> },
            ]} />
            <Pagination meta={ret.data?.meta} onPageChange={(p) => setState({ page: String(p) })} className="border-t border-border" />
          </>
        )}
      </Card>
      {/* onSaved ikut menghapus ?po=: dua setState berurutan membaca URL yang sama, sehingga po="" dari
          onOpenChange tertimpa → form langsung terbuka lagi setelah simpan. */}
      <TerimaForm open={formOpen} onOpenChange={(o) => { setFormOpen(o); if (!o && state.po) setState({ po: "" }); }} poAwal={state.po ? Number(state.po) : null} onSaved={(g) => setState({ id: String(g.id), tab: "penerimaan", po: "" })} />
      <PenerimaanDrawer id={state.id ? Number(state.id) : null} onClose={() => setState({ id: "" })} />
    </>
  );
}
