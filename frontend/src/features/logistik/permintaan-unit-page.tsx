"use client";

/**
 * permintaan barang unit.
 * Ruangan minta → kepala/atasan setuju (boleh kurangi jumlah) → gudang kirim (FEFO)
 * → ruangan konfirmasi terima. Selisih terima otomatis kembali ke gudang.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Plus, Send, ThumbsDown, ThumbsUp, Truck, PackageCheck, XCircle } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggalSingkat, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { PageHeader, Card, DescList } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { StatusBadge } from "@/components/ui/badge";
import { Drawer } from "@/components/ui/modal";
import { Combobox } from "@/components/ui/combobox";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Tabs } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { useGudangOptions, useLogDetail, useLogList, useLogMutation, type PermintaanUnit, type PermintaanUnitItem } from "./api";
import { ItemEditor, STATUS_PERMINTAAN_UNIT, Stepper, barisBaru, barisValid, cekBarisTanpaJumlah, type BarisBarang } from "./ui";
import { AngkaInput } from "@/components/ui/standar-input";

const TAB_STATUS: Record<string, string> = { semua: "", menunggu: "DIAJUKAN", kirim: "DISETUJUI", dikirim: "DIDISTRIBUSI", selesai: "DITERIMA,DITOLAK,BATAL" };

function PermintaanUnitForm({ open, onOpenChange, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; onSaved: (id: number) => void }) {
  const gudang = useGudangOptions();
  const [unitId, setUnitId] = useState<number | null>(null);
  const [gudangId, setGudangId] = useState("");
  const [keperluan, setKeperluan] = useState("");
  const [rows, setRows] = useState<BarisBarang[]>([barisBaru()]);
  const save = useLogMutation<boolean, PermintaanUnit>("post", () => "/logistik/permintaan-unit", (ajukan) => ({
    unit_peminta_id: unitId,
    gudang_id: Number(gudangId),
    keperluan: keperluan || null,
    ajukan,
    items: barisValid(rows).map((r) => ({ barang_id: r.barang_id, qty: Number(r.qty) })),
  }));
  const submit = async (ajukan: boolean) => {
    if (!unitId || !gudangId) return toast.error("Unit peminta & gudang wajib dipilih");
    const tanpaJumlah = cekBarisTanpaJumlah(rows);
    if (tanpaJumlah) return toast.error(tanpaJumlah);
    if (!barisValid(rows).length) return toast.error("Tambahkan minimal satu barang");
    try {
      const a = await save.mutateAsync(ajukan);
      toast.success(`${a.no_permintaan} ${ajukan ? "diajukan" : "disimpan"}`);
      setRows([barisBaru()]);
      onOpenChange(false);
      onSaved(a.id);
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      dismissable={false}
      width="max-w-3xl"
      title="Permintaan Barang Unit"
      description="Minta BMHP / ATK / linen dari gudang untuk ruangan."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button variant="secondary" loading={save.isPending} onClick={() => submit(false)}>Simpan draf</Button><Button icon={<Send />} loading={save.isPending} onClick={() => submit(true)}>Simpan & ajukan</Button></>}
    >
      <div className="space-y-6">
        <FormGrid cols={2}>
          <Field label="Unit peminta" required>
            <Combobox<number> endpoint="/master/unit/options" value={unitId} onChange={(v) => setUnitId(v)} placeholder="Pilih ruangan / unit" />
          </Field>
          <Field label="Diminta dari gudang" required>
            <Select value={gudangId} onChange={(e) => setGudangId(e.target.value)} placeholder="— Pilih gudang —" options={gudang.data ?? []} />
          </Field>
        </FormGrid>
        <Field label="Keperluan"><Textarea rows={2} value={keperluan} onChange={(e) => setKeperluan(e.target.value)} /></Field>
        <ItemEditor rows={rows} onChange={setRows} />
      </div>
    </Drawer>
  );
}

/** Nilai awal kolom jumlah sesuai tahap: setuju <- minta, kirim <- setuju, terima <- kirim. */
function qtyAwal(a?: PermintaanUnit): Record<number, number | ""> {
  if (!a?.items) return {};
  const src = a.status === "DIAJUKAN" ? "qty_minta" : a.status === "DISETUJUI" ? "qty_setuju" : "qty_kirim";
  return Object.fromEntries(a.items.map((i) => [i.id, Number(i[src] ?? 0)]));
}

export function PermintaanUnitDrawer({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { data: a, isLoading } = useLogDetail<PermintaanUnit>(id ? `/logistik/permintaan-unit/${id}` : null);
  // Dipasang ulang saat status berubah -> kolom jumlah otomatis terisi ulang sesuai tahap baru.
  return <PermintaanUnitDrawerView key={a ? `${a.id}-${a.status}` : "memuat"} id={id} a={a} isLoading={isLoading} onClose={onClose} />;
}

function PermintaanUnitDrawerView({ id, a, isLoading, onClose }: { id: number | null; a?: PermintaanUnit; isLoading: boolean; onClose: () => void }) {
  const { user, can } = useAuth();
  const confirm = useConfirm();
  const [qty, setQty] = useState<Record<number, number | "">>(() => qtyAwal(a));
  const act = useLogMutation<{ path: string; body: unknown }>("post", (v) => v.path, (v) => v.body);

  const run = async (path: string, body: unknown, msg: string) => {
    try {
      await act.mutateAsync({ path, body });
      toast.success(msg);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const milikSaya = a && user && a.created_by === user.id;
  const idx = a ? ({ DRAFT: 0, DIAJUKAN: 1, DISETUJUI: 2, DIDISTRIBUSI: 3, DITERIMA: 4, DITOLAK: 2, BATAL: 1 } as Record<string, number>)[a.status] : 0;
  const kolom = a?.status === "DIAJUKAN" && !milikSaya ? "Disetujui" : a?.status === "DISETUJUI" && can("logistik.gudang") ? "Dikirim" : a?.status === "DIDISTRIBUSI" ? "Diterima" : null;
  const field = a?.status === "DIAJUKAN" ? "qty_setuju" : a?.status === "DISETUJUI" ? "qty_kirim" : "qty_terima";
  const itemsBody = () => ({ items: Object.entries(qty).map(([k, v]) => ({ id: Number(k), [field]: Number(v) })) });
  // Kolom jumlah kosong / bukan angka TIDAK boleh diam-diam dikirim sebagai 0 (dulu `Number(v || 0)`).
  const qtyTidakValid = Boolean(kolom) && Object.values(qty).some((v) => v === "" || !(Number(v) >= 0));
  const runItems = (path: string, msg: string, extra: Record<string, unknown> = {}) => {
    if (qtyTidakValid) return toast.error(`Isi kolom "${kolom}" dengan angka ≥ 0 untuk setiap barang (0 bila tidak ada)`);
    return run(path, { ...extra, ...itemsBody() }, msg);
  };

  return (
    <Drawer
      open={Boolean(id)}
      onOpenChange={(o) => !o && onClose()}
      width="max-w-4xl"
      title={a ? a.no_permintaan : "Permintaan barang"}
      description={a ? `${a.unit_nama} ← ${a.gudang_nama}` : undefined}
      footer={
        a && (
          <>
            {milikSaya && ["DRAFT", "DIAJUKAN", "DISETUJUI"].includes(a.status) && <Button variant="danger-ghost" icon={<XCircle />} onClick={async () => (await confirm({ title: "Batalkan permintaan?", tone: "danger" })) && run(`/logistik/permintaan-unit/${a.id}/batal`, {}, "Dibatalkan")}>Batalkan</Button>}
            {milikSaya && a.status === "DRAFT" && <Button icon={<Send />} onClick={() => run(`/logistik/permintaan-unit/${a.id}/ajukan`, {}, "Diajukan")}>Ajukan</Button>}
            {!milikSaya && a.status === "DIAJUKAN" && (
              <>
                <Button variant="danger-ghost" icon={<ThumbsDown />} onClick={async () => { const r = await confirm({ title: "Tolak permintaan?", tone: "danger", reason: true, confirmText: "Tolak" }); if (r && typeof r === "object") await run(`/logistik/permintaan-unit/${a.id}/putuskan`, { setuju: false, catatan: r.reason }, "Ditolak"); }}>Tolak</Button>
                <Button variant="success" icon={<ThumbsUp />} loading={act.isPending} onClick={() => runItems(`/logistik/permintaan-unit/${a.id}/putuskan`, "Disetujui", { setuju: true })}>Setujui</Button>
              </>
            )}
            {a.status === "DISETUJUI" && can("logistik.gudang") && <Button icon={<Truck />} loading={act.isPending} onClick={() => runItems(`/logistik/permintaan-unit/${a.id}/distribusi`, "Barang dikirim ke unit")}>Kirim (FEFO)</Button>}
            {a.status === "DIDISTRIBUSI" && <Button icon={<PackageCheck />} loading={act.isPending} onClick={() => runItems(`/logistik/permintaan-unit/${a.id}/terima`, "Penerimaan dikonfirmasi")}>Konfirmasi terima</Button>}
          </>
        )
      }
    >
      {isLoading || !a ? <Spinner /> : (
        <div className="space-y-6">
          <Stepper steps={["Draf", "Diajukan", "Disetujui", "Dikirim", "Diterima"]} current={idx} gagal={a.status === "DITOLAK" ? "Ditolak" : a.status === "BATAL" ? "Dibatalkan" : null} />
          {a.catatan_putusan && <Alert tone={a.status === "DITOLAK" ? "danger" : "info"} title={`Catatan ${a.pemutus_nama ?? ""}`}>{a.catatan_putusan}</Alert>}
          <DescList cols={3} items={[
            { label: "Tanggal", value: tanggalSingkat(a.tanggal) },
            { label: "Pemohon", value: a.pemohon_nama },
            { label: "Status", value: <StatusBadge status={a.status} map={STATUS_PERMINTAAN_UNIT} /> },
            { label: "Keperluan", value: a.keperluan },
            { label: "Dikirim oleh", value: a.distributor_nama },
            { label: "Diterima oleh", value: a.penerima_nama },
          ]} />
          {a.status === "DIDISTRIBUSI" && <Alert tone="info">Jika jumlah yang sampai kurang dari yang dikirim, isi jumlah sebenarnya — selisih dikembalikan ke stok gudang.</Alert>}
          <Card padded={false}>
            <DataTable rows={a.items} rowKey={(i) => i.id} columns={[
              { key: "nama", header: "Barang", cell: (i) => (<div><p className="font-semibold">{i.nama}</p><p className="text-xs text-muted">{i.kode}</p></div>) },
              { key: "minta", header: "Diminta", align: "right", cell: (i) => <span className="tabular">{angka(i.qty_minta, 2)} {i.satuan}</span> },
              { key: "setuju", header: "Disetujui", align: "right", cell: (i) => <span className="tabular">{i.qty_setuju == null ? "-" : angka(i.qty_setuju, 2)}</span> },
              { key: "kirim", header: "Dikirim", align: "right", cell: (i) => <span className="tabular">{i.qty_kirim == null ? "-" : angka(i.qty_kirim, 2)}</span> },
              { key: "terima", header: "Diterima", align: "right", cell: (i) => <span className="tabular">{i.qty_terima == null ? "-" : angka(i.qty_terima, 2)}</span> },
              { key: "stok", header: "Stok gudang", align: "right", hideOnMobile: true, cell: (i) => <span className="tabular text-muted">{angka(i.stok_gudang, 2)}</span> },
              ...(kolom ? [{ key: "input", header: kolom, cell: (i: PermintaanUnitItem) => <AngkaInput value={qty[i.id] ?? ""} onChange={(v) => setQty((q) => ({ ...q, [i.id]: v }))} invalid={qty[i.id] === "" || !(Number(qty[i.id]) >= 0)} className="w-24" aria-label={`${kolom} ${i.nama}`} /> }] : []),
            ]} />
          </Card>
          <p className="text-xs text-subtle">Terakhir diperbarui {tanggalJam(new Date())}</p>
        </div>
      )}
    </Drawer>
  );
}

export function PermintaanUnitListPage() {
  const { can } = useAuth();
  const [state, setState] = useUrlState({ q: "", page: "1", tab: "semua", id: "" });
  const [formOpen, setFormOpen] = useState(false);
  const { data, isLoading, error, refetch } = useLogList<PermintaanUnit>("/logistik/permintaan-unit", { q: state.q, page: Number(state.page), status: TAB_STATUS[state.tab] || undefined });
  return (
    <>
      <PageHeader title="Permintaan Barang Unit" description="Permintaan BMHP, ATK, & linen dari ruangan ke gudang." actions={can("logistik.minta") && <Button icon={<Plus />} onClick={() => setFormOpen(true)}>Permintaan Baru</Button>} />
      <Card padded={false}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
          <Tabs variant="pill" value={state.tab} onValueChange={(tab) => setState({ tab, page: "1" })} items={[{ value: "semua", label: "Semua" }, { value: "menunggu", label: "Menunggu setuju" }, { value: "kirim", label: "Siap dikirim" }, { value: "dikirim", label: "Dalam pengiriman" }, { value: "selesai", label: "Selesai" }]} />
          <SearchInput value={state.q} onChange={(q) => setState({ q, page: "1" })} placeholder="No. permintaan atau unit" />
        </div>
        <DataTable<PermintaanUnit> rows={data?.data} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} rowKey={(r) => r.id} onRowClick={(r) => setState({ id: String(r.id) })} columns={[
          { key: "no", header: "No.", cell: (r) => (<div><p className="font-semibold text-primary-700 dark:text-primary-300">{r.no_permintaan}</p><p className="text-xs text-muted">{tanggalSingkat(r.tanggal)}</p></div>) },
          { key: "unit", header: "Unit ← gudang", cell: (r) => (<div><p className="font-medium">{r.unit_nama}</p><p className="text-xs text-muted">{r.gudang_nama}</p></div>) },
          { key: "pemohon", header: "Pemohon", hideOnMobile: true, cell: (r) => r.pemohon_nama },
          { key: "item", header: "Item", align: "right", cell: (r) => r.jumlah_item },
          { key: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_PERMINTAAN_UNIT} /> },
        ]} />
        <Pagination meta={data?.meta} onPageChange={(p) => setState({ page: String(p) })} className="border-t border-border" />
      </Card>
      <PermintaanUnitForm open={formOpen} onOpenChange={setFormOpen} onSaved={(id) => setState({ id: String(id) })} />
      <PermintaanUnitDrawer id={state.id ? Number(state.id) : null} onClose={() => setState({ id: "" })} />
    </>
  );
}
