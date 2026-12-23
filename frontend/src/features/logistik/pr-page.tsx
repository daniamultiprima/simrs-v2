"use client";

/**
 * PERMINTAAN PEMBELIAN (PR) — unit mengajukan kebutuhan → atasan menyetujui
 * (berjenjang) → bagian pengadaan membuat PO.
 */
import { useState } from "react";
import { toast } from "sonner";
import { FilePlus2, Plus, Send, ShoppingCart, ThumbsDown, ThumbsUp, XCircle } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggalSingkat, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { PageHeader, Card, DescList } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, Textarea, Input } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { StatusBadge } from "@/components/ui/badge";
import { Drawer } from "@/components/ui/modal";
import { Combobox } from "@/components/ui/combobox";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Tabs } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { useGudangOptions, useLogDetail, useLogList, useLogMutation, type PR } from "./api";
import { ItemEditor, STATUS_PR, Stepper, barisBaru, barisValid, cekBarisTanpaJumlah, type BarisBarang } from "./ui";
import { PoForm } from "./po-page";

const TAB_STATUS: Record<string, string> = { semua: "", draf: "DRAFT", menunggu: "DIAJUKAN", disetujui: "DISETUJUI,DIPROSES", selesai: "SELESAI,DITOLAK,BATAL" };

function PrForm({ open, onOpenChange, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; onSaved: (id: number) => void }) {
  const gudang = useGudangOptions();
  const [unitId, setUnitId] = useState<number | null>(null);
  const [gudangId, setGudangId] = useState<string>("");
  const [tgl, setTgl] = useState("");
  const [just, setJust] = useState("");
  const [rows, setRows] = useState<BarisBarang[]>([barisBaru()]);
  const save = useLogMutation<{ ajukan: boolean }, PR>("post", () => "/logistik/pr", () => ({
    unit_id: unitId,
    gudang_id: Number(gudangId),
    dibutuhkan_tgl: tgl || null,
    justifikasi: just,
    items: barisValid(rows).map((r) => ({ barang_id: r.barang_id, qty: Number(r.qty), harga_perkiraan: Number(r.harga || 0) })),
  }));
  const ajukan = useLogMutation<number>("post", (id) => `/logistik/pr/${id}/ajukan`, () => ({}));
  const estimasi = barisValid(rows).reduce((s, r) => s + Number(r.qty) * Number(r.harga || 0), 0);

  const submit = async (kirim: boolean) => {
    if (!unitId || !gudangId) return toast.error("Unit pemohon dan gudang tujuan wajib dipilih");
    if (!just.trim()) return toast.error("Justifikasi kebutuhan wajib diisi");
    if (tgl && tgl < toInputDate()) return toast.error("Tanggal dibutuhkan tidak boleh sebelum hari ini");
    const tanpaJumlah = cekBarisTanpaJumlah(rows);
    if (tanpaJumlah) return toast.error(tanpaJumlah);
    if (!barisValid(rows).length) return toast.error("Tambahkan minimal satu barang dengan jumlah > 0");
    let pr: PR;
    try {
      pr = await save.mutateAsync({ ajukan: kirim });
    } catch (e) {
      toastGagal(e);
      return;
    }
    // PR SUDAH tersimpan sejak di sini. Bila pengajuan gagal, form tetap ditutup & PR dibuka sebagai
    // draf — jangan biarkan pengguna menekan "Simpan & ajukan" lagi (membuat PR ganda).
    let terkirim = false;
    if (kirim) {
      try {
        await ajukan.mutateAsync(pr.id);
        terkirim = true;
      } catch (e) {
        toast.error(`PR ${pr.no_pr} tersimpan sebagai draf, tetapi gagal diajukan: ${errorMessage(e)}`, { duration: 8000 });
      }
    }
    if (!kirim || terkirim) toast.success(terkirim ? `PR ${pr.no_pr} diajukan untuk persetujuan` : `PR ${pr.no_pr} disimpan sebagai draf`);
    setRows([barisBaru()]);
    setJust("");
    onOpenChange(false);
    onSaved(pr.id);
  };

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      dismissable={false}
      width="max-w-4xl"
      title="Permintaan Pembelian Baru"
      description="Ajukan kebutuhan barang. Setelah disetujui atasan, bagian pengadaan membuat purchase order."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button variant="secondary" loading={save.isPending} onClick={() => submit(false)}>Simpan draf</Button>
          <Button icon={<Send />} loading={save.isPending || ajukan.isPending} onClick={() => submit(true)}>Simpan & ajukan</Button>
        </>
      }
    >
      <div className="space-y-6">
        <FormGrid cols={3}>
          <Field label="Unit pemohon" required>
            <Combobox<number> endpoint="/master/unit/options" value={unitId} onChange={(v) => setUnitId(v)} placeholder="Pilih unit" />
          </Field>
          <Field label="Gudang tujuan" required>
            <Select value={gudangId} onChange={(e) => setGudangId(e.target.value)} placeholder="— Pilih gudang —" options={gudang.data ?? []} />
          </Field>
          <Field label="Dibutuhkan tanggal">
            <Input type="date" min={toInputDate()} value={tgl} onChange={(e) => setTgl(e.target.value)} />
          </Field>
        </FormGrid>
        <Field label="Justifikasi kebutuhan" required hint="Alasan pengadaan: stok habis, pemakaian meningkat, layanan baru, dsb.">
          <Textarea value={just} onChange={(e) => setJust(e.target.value)} maxLength={500} />
        </Field>
        <ItemEditor rows={rows} onChange={setRows} showHarga hargaLabel="Perkiraan harga" footer={<span className="text-sm text-muted">Estimasi: <b className="tabular text-fg">{rupiah(estimasi)}</b></span>} />
      </div>
    </Drawer>
  );
}

/** Detail PR + tindakan sesuai status & hak pengguna. Dipakai juga di kotak persetujuan. */
export function PrDrawer({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { user, can } = useAuth();
  const confirm = useConfirm();
  const { data: pr, isLoading } = useLogDetail<PR>(id ? `/logistik/pr/${id}` : null);
  const [poOpen, setPoOpen] = useState(false);
  const act = useLogMutation<{ path: string; body?: unknown }>("post", (v) => v.path, (v) => v.body ?? {});

  const run = async (path: string, body: unknown, msg: string) => {
    try {
      await act.mutateAsync({ path, body });
      toast.success(msg);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const steps = ["Draf", "Diajukan", "Disetujui", "Di-PO", "Selesai"];
  const idx = pr ? ({ DRAFT: 0, DIAJUKAN: 1, DISETUJUI: 2, DIPROSES: 3, SELESAI: 4, DITOLAK: 2, BATAL: 1 } as Record<string, number>)[pr.status] : 0;
  const gagal = pr?.status === "DITOLAK" ? "Ditolak" : pr?.status === "BATAL" ? "Dibatalkan" : null;
  const milikSaya = pr && user && pr.created_by === user.id;

  return (
    <>
      <Drawer
        open={Boolean(id)}
        onOpenChange={(o) => !o && onClose()}
        width="max-w-4xl"
        title={pr ? `PR ${pr.no_pr}` : "Permintaan Pembelian"}
        description={pr ? `${pr.unit_nama} → ${pr.gudang_nama}` : undefined}
        footer={
          pr && (
            <>
              {milikSaya && ["DRAFT", "DIAJUKAN", "DISETUJUI"].includes(pr.status) && !pr.po?.length && (
                <Button variant="danger-ghost" icon={<XCircle />} onClick={async () => (await confirm({ title: "Batalkan PR ini?", tone: "danger" })) && run(`/logistik/pr/${pr.id}/batal`, {}, "PR dibatalkan")}>
                  Batalkan
                </Button>
              )}
              {milikSaya && pr.status === "DRAFT" && <Button icon={<Send />} loading={act.isPending} onClick={() => run(`/logistik/pr/${pr.id}/ajukan`, {}, "PR diajukan")}>Ajukan</Button>}
              {!milikSaya && pr.status === "DIAJUKAN" && (
                <>
                  <Button
                    variant="danger-ghost"
                    icon={<ThumbsDown />}
                    onClick={async () => {
                      const r = await confirm({ title: "Tolak PR ini?", tone: "danger", reason: true, reasonLabel: "Alasan penolakan", confirmText: "Tolak" });
                      if (r && typeof r === "object") await run(`/logistik/pr/${pr.id}/putuskan`, { setuju: false, catatan: r.reason }, "PR ditolak");
                    }}
                  >
                    Tolak
                  </Button>
                  <Button variant="success" icon={<ThumbsUp />} loading={act.isPending} onClick={() => run(`/logistik/pr/${pr.id}/putuskan`, { setuju: true }, "PR disetujui")}>Setujui</Button>
                </>
              )}
              {can("logistik.beli") && ["DISETUJUI", "DIPROSES"].includes(pr.status) && <Button icon={<ShoppingCart />} onClick={() => setPoOpen(true)}>Buat PO</Button>}
            </>
          )
        }
      >
        {isLoading || !pr ? (
          <Spinner />
        ) : (
          <div className="space-y-6">
            <Stepper steps={steps} current={idx} gagal={gagal} />
            {pr.catatan_putusan && <Alert tone={pr.status === "DITOLAK" ? "danger" : "info"} title={`Catatan ${pr.pemutus_nama ?? "pemutus"}`}>{pr.catatan_putusan}</Alert>}
            <DescList
              cols={3}
              items={[
                { label: "Tanggal", value: tanggalSingkat(pr.tanggal) },
                { label: "Dibutuhkan", value: tanggalSingkat(pr.dibutuhkan_tgl) },
                { label: "Pemohon", value: pr.pemohon_nama },
                { label: "Status", value: <StatusBadge status={pr.status} map={STATUS_PR} /> },
                { label: "Diputuskan", value: pr.diputus_at ? `${pr.pemutus_nama} · ${tanggalJam(pr.diputus_at)}` : "-" },
                { label: "Estimasi total", value: rupiah(pr.estimasi_total) },
              ]}
            />
            <div>
              <p className="mb-1 text-xs font-medium text-subtle">Justifikasi</p>
              <p className="whitespace-pre-wrap text-sm">{pr.justifikasi}</p>
            </div>
            <Card padded={false}>
              <DataTable
                rows={pr.items}
                rowKey={(i) => i.id}
                columns={[
                  { key: "nama", header: "Barang", cell: (i) => (<div><p className="font-semibold">{i.nama}</p><p className="text-xs text-muted">{i.kode}</p></div>) },
                  { key: "qty", header: "Jumlah", align: "right", cell: (i) => <span className="tabular">{angka(i.qty, 2)} {i.satuan}</span> },
                  { key: "po", header: "Sudah di-PO", align: "right", cell: (i) => <span className="tabular text-muted">{angka(i.qty_po, 2)}</span> },
                  { key: "harga", header: "Perkiraan", align: "right", cell: (i) => <span className="tabular">{rupiah(i.harga_perkiraan)}</span> },
                  { key: "sub", header: "Subtotal", align: "right", cell: (i) => <span className="tabular font-semibold">{rupiah(i.qty * i.harga_perkiraan)}</span> },
                ]}
              />
            </Card>
            {pr.po?.length ? (
              <p className="text-sm text-muted">
                PO terkait: {pr.po.map((p) => `${p.no_po} (${p.status})`).join(", ")}
              </p>
            ) : null}
          </div>
        )}
      </Drawer>
      {pr && <PoForm open={poOpen} onOpenChange={setPoOpen} dariPr={pr} onSaved={() => setPoOpen(false)} />}
    </>
  );
}

export function PrListPage() {
  const { can } = useAuth();
  const [state, setState] = useUrlState({ q: "", page: "1", tab: "semua", id: "" });
  const [formOpen, setFormOpen] = useState(false);
  const { data, isLoading, error, refetch } = useLogList<PR>("/logistik/pr", { q: state.q, page: Number(state.page), status: TAB_STATUS[state.tab] || undefined });

  return (
    <>
      <PageHeader
        title="Permintaan Pembelian"
        description="Pengajuan kebutuhan barang dari unit, disetujui berjenjang sebelum dibuatkan purchase order."
        actions={can("logistik.minta") && <Button icon={<Plus />} onClick={() => setFormOpen(true)}>PR Baru</Button>}
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
          <Tabs variant="pill" value={state.tab} onValueChange={(tab) => setState({ tab, page: "1" })} items={[{ value: "semua", label: "Semua" }, { value: "draf", label: "Draf" }, { value: "menunggu", label: "Menunggu" }, { value: "disetujui", label: "Disetujui" }, { value: "selesai", label: "Selesai/Ditolak" }]} />
          <SearchInput value={state.q} onChange={(q) => setState({ q, page: "1" })} placeholder="No. PR, unit, justifikasi" />
        </div>
        <DataTable<PR>
          rows={data?.data}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          rowKey={(r) => r.id}
          onRowClick={(r) => setState({ id: String(r.id) })}
          columns={[
            { key: "no", header: "No. PR", cell: (r) => (<div><p className="font-semibold text-primary-700 dark:text-primary-300">{r.no_pr}</p><p className="text-xs text-muted">{tanggalSingkat(r.tanggal)}</p></div>) },
            { key: "unit", header: "Unit → gudang", cell: (r) => (<div><p className="font-medium">{r.unit_nama}</p><p className="text-xs text-muted">{r.gudang_nama}</p></div>) },
            { key: "pemohon", header: "Pemohon", hideOnMobile: true, cell: (r) => r.pemohon_nama },
            { key: "item", header: "Item", align: "right", hideOnMobile: true, cell: (r) => r.jumlah_item },
            { key: "est", header: "Estimasi", align: "right", cell: (r) => <span className="tabular">{rupiah(r.estimasi_total)}</span> },
            { key: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_PR} /> },
          ]}
          empty={<div className="py-10 text-center text-sm text-muted"><FilePlus2 className="mx-auto mb-2 size-6" />Belum ada permintaan pembelian.</div>}
        />
        <Pagination meta={data?.meta} onPageChange={(p) => setState({ page: String(p) })} className="border-t border-border" />
      </Card>
      <PrForm open={formOpen} onOpenChange={setFormOpen} onSaved={(id) => setState({ id: String(id) })} />
      <PrDrawer id={state.id ? Number(state.id) : null} onClose={() => setState({ id: "" })} />
    </>
  );
}
