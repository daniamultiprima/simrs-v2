"use client";

/**
 * PURCHASE ORDER — pesanan resmi ke pemasok. Bisa dibuat dari PR yang disetujui
 * atau manual. Alur: Draf → Terbit → Diterima sebagian → Selesai.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { PackageCheck, Plus, Printer, Send, XCircle } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggalSingkat, tanggalJam } from "@/lib/format";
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
import { AngkaInput } from "@/components/ui/standar-input";
import { Spinner } from "@/components/ui/feedback";
import { Tabs } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { useGudangOptions, useLogDetail, useLogList, useLogMutation, type PO, type PR } from "./api";
import { ItemEditor, STATUS_PO, Stepper, barisBaru, barisValid, cekBarisTanpaJumlah, type BarisBarang } from "./ui";
import { toastHasilAksi } from "@/features/persetujuan/api";

const TAB_STATUS: Record<string, string> = { semua: "", draf: "DRAFT", terbuka: "DITERBITKAN,SEBAGIAN", selesai: "SELESAI", batal: "BATAL" };

/** Form PO — bila `dariPr` diisi, baris barang diambil dari sisa PR. */
type PoFormProps = { open: boolean; onOpenChange: (o: boolean) => void; dariPr?: PR | null; onSaved?: (po: PO) => void };

/** Barang awal dari sisa PR (jumlah yang belum di-PO). */
function barisDariPr(pr?: PR | null): BarisBarang[] {
  const sisa = (pr?.items ?? []).filter((i) => i.qty - i.qty_po > 0);
  return sisa.length
    ? sisa.map((i) => ({ key: `pr${i.id}`, barang_id: i.barang_id, label: i.nama, satuan: i.satuan, qty: Number((i.qty - i.qty_po).toFixed(2)), harga: Number(i.harga_perkiraan) || "", diskon_persen: "" }))
    : [barisBaru()];
}

// Form dipasang ulang setiap dibuka -> state awal selalu bersih & sesuai PR.
export function PoForm(props: PoFormProps) {
  return props.open ? <PoFormBody key={props.dariPr?.id ?? "manual"} {...props} /> : null;
}

function PoFormBody({ open, onOpenChange, dariPr, onSaved }: PoFormProps) {
  const gudang = useGudangOptions();
  const [pemasokId, setPemasokId] = useState<number | null>(null);
  const [gudangId, setGudangId] = useState(dariPr ? String(dariPr.gudang_id) : "");
  const [ppn, setPpn] = useState("11");
  const [termin, setTermin] = useState<number | "">("");
  const terminSalah = termin !== "" && !(Number.isInteger(termin) && termin >= 0 && termin <= 365);
  const [kirim, setKirim] = useState("");
  const [catatan, setCatatan] = useState("");
  const [rows, setRows] = useState<BarisBarang[]>(() => barisDariPr(dariPr));

  const valid = barisValid(rows);
  const dpp = valid.reduce((s, r) => s + Number(r.qty) * Math.round(Number(r.harga || 0) * (1 - Number(r.diskon_persen || 0) / 100) * 100) / 100, 0);
  const pajak = Math.round((dpp * Number(ppn)) / 100);

  const save = useLogMutation<void, PO>("post", () => "/logistik/po", () => ({
    pr_id: dariPr?.id ?? null,
    pemasok_id: pemasokId,
    gudang_id: Number(gudangId),
    ppn_persen: Number(ppn),
    termin_hari: termin === "" ? undefined : termin,
    tanggal_kirim: kirim || null,
    catatan: catatan || null,
    items: valid.map((r) => ({ barang_id: r.barang_id, qty: Number(r.qty), harga: Number(r.harga || 0), diskon_persen: Number(r.diskon_persen || 0) })),
  }));

  const submit = async () => {
    if (!pemasokId || !gudangId) return toast.error("Pemasok dan gudang wajib dipilih");
    if (terminSalah) return toast.error("Termin pembayaran harus bilangan bulat 0–365 hari");
    const tanpaJumlah = cekBarisTanpaJumlah(rows);
    if (tanpaJumlah) return toast.error(tanpaJumlah);
    if (!valid.length) return toast.error("Tambahkan minimal satu barang");
    try {
      const po = await save.mutateAsync();
      toast.success(`PO ${po.no_po} dibuat (draf). Terbitkan untuk dikirim ke pemasok.`);
      onOpenChange(false);
      onSaved?.(po);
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
      title={dariPr ? `Purchase Order dari ${dariPr.no_pr}` : "Purchase Order Baru"}
      description="Harga sebelum PPN. Diskon per baris dalam persen."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button loading={save.isPending} onClick={submit}>Simpan PO</Button>
        </>
      }
    >
      <div className="space-y-6">
        <FormGrid cols={3}>
          <Field label="Pemasok" required>
            <Combobox<number> endpoint="/logistik/pemasok/options" value={pemasokId} onChange={(v, o) => { setPemasokId(v); if (o?.termin_hari !== undefined && o.termin_hari !== null) setTermin(Number(o.termin_hari)); }} placeholder="Pilih pemasok" />
          </Field>
          <Field label="Gudang tujuan" required>
            <Select value={gudangId} onChange={(e) => setGudangId(e.target.value)} placeholder="— Pilih gudang —" options={gudang.data ?? []} disabled={Boolean(dariPr)} />
          </Field>
          <Field label="Tarif PPN" hint="11% umum · 12% barang tertentu · 0% bebas PPN">
            <Select value={ppn} onChange={(e) => setPpn(e.target.value)} options={[{ value: "11", label: "11%" }, { value: "12", label: "12%" }, { value: "0", label: "0% (bebas PPN)" }]} />
          </Field>
          <Field label="Termin pembayaran (hari)" error={terminSalah ? "Bilangan bulat 0–365" : undefined}>
            <AngkaInput bulat value={termin} onChange={setTermin} invalid={terminSalah} trailing="hari" placeholder="Ikut pemasok" />
          </Field>
          <Field label="Jadwal kirim">
            <Input type="date" value={kirim} onChange={(e) => setKirim(e.target.value)} />
          </Field>
          <Field label="Catatan">
            <Textarea rows={1} value={catatan} onChange={(e) => setCatatan(e.target.value)} />
          </Field>
        </FormGrid>
        <ItemEditor
          rows={rows}
          onChange={setRows}
          showHarga
          showDiskon
          footer={
            <div className="text-right text-sm">
              <p className="text-muted">DPP <b className="tabular text-fg">{rupiah(dpp)}</b> · PPN <b className="tabular text-fg">{rupiah(pajak)}</b></p>
              <p className="text-base font-extrabold">Total {rupiah(dpp + pajak)}</p>
            </div>
          }
        />
      </div>
    </Drawer>
  );
}

export function PoDrawer({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { data: po, isLoading } = useLogDetail<PO>(id ? `/logistik/po/${id}` : null);
  const act = useLogMutation<string>("post", (p) => p, () => ({}));
  const run = async (path: string, msg: string) => {
    try {
      const r = await act.mutateAsync(path);
      toastHasilAksi(r, () => toast.success(msg));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const idx = po ? ({ DRAFT: 0, DITERBITKAN: 1, SEBAGIAN: 2, SELESAI: 3, BATAL: 1 } as Record<string, number>)[po.status] : 0;

  return (
    <Drawer
      open={Boolean(id)}
      onOpenChange={(o) => !o && onClose()}
      width="max-w-5xl"
      title={po ? `PO ${po.no_po}` : "Purchase Order"}
      description={po ? `${po.pemasok_nama} → ${po.gudang_nama}` : undefined}
      footer={
        po && (
          <>
            {can("logistik.beli") && ["DRAFT", "DITERBITKAN"].includes(po.status) && (
              <Button variant="danger-ghost" icon={<XCircle />} onClick={async () => (await confirm({ title: "Batalkan PO ini?", description: "Jumlah di PR akan dikembalikan.", tone: "danger" })) && run(`/logistik/po/${po.id}/batal`, "PO dibatalkan")}>
                Batalkan
              </Button>
            )}
            {po.status !== "DRAFT" && (
              <Button variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/po/${po.id}`, "_blank")}>Cetak PO</Button>
            )}
            {can("logistik.beli") && po.status === "DRAFT" && <Button icon={<Send />} loading={act.isPending} onClick={() => run(`/logistik/po/${po.id}/terbitkan`, "PO diterbitkan")}>Terbitkan</Button>}
            {can("logistik.terima") && ["DITERBITKAN", "SEBAGIAN"].includes(po.status) && (
              <Link href={`/logistik/penerimaan?po=${po.id}`}>
                <Button icon={<PackageCheck />}>Terima barang</Button>
              </Link>
            )}
          </>
        )
      }
    >
      {isLoading || !po ? (
        <Spinner />
      ) : (
        <div className="space-y-6">
          <Stepper steps={["Draf", "Terbit", "Diterima sebagian", "Selesai"]} current={idx} gagal={po.status === "BATAL" ? "Dibatalkan" : null} />
          <DescList
            cols={3}
            items={[
              { label: "Tanggal", value: tanggalSingkat(po.tanggal) },
              { label: "Jadwal kirim", value: tanggalSingkat(po.tanggal_kirim) },
              { label: "Termin", value: `${po.termin_hari} hari` },
              { label: "Dari PR", value: po.no_pr ?? "Manual" },
              { label: "Diterbitkan", value: po.diterbitkan_at ? `${po.penerbit_nama} · ${tanggalJam(po.diterbitkan_at)}` : "-" },
              { label: "Status", value: <StatusBadge status={po.status} map={STATUS_PO} /> },
            ]}
          />
          <Card padded={false}>
            <DataTable
              rows={po.items}
              rowKey={(i) => i.id}
              columns={[
                { key: "nama", header: "Barang", cell: (i) => (<div><p className="font-semibold">{i.nama}</p><p className="text-xs text-muted">{i.kode}</p></div>) },
                { key: "qty", header: "Dipesan", align: "right", cell: (i) => <span className="tabular">{angka(i.qty, 2)} {i.satuan}</span> },
                {
                  key: "terima",
                  header: "Diterima",
                  align: "right",
                  cell: (i) => (
                    <div className="ml-auto w-28">
                      <p className="tabular text-right text-sm">{angka(i.qty_diterima, 2)}</p>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-valuenow={Math.round((i.qty_diterima / i.qty) * 100)} aria-valuemin={0} aria-valuemax={100}>
                        <div className="h-full rounded-full bg-primary-600" style={{ width: `${Math.min(100, (i.qty_diterima / i.qty) * 100)}%` }} />
                      </div>
                    </div>
                  ),
                },
                { key: "harga", header: "Harga", align: "right", cell: (i) => (<span className="tabular">{rupiah(i.harga)}{i.diskon_persen > 0 && <span className="block text-xs text-muted">disk {angka(i.diskon_persen, 2)}%</span>}</span>) },
                { key: "sub", header: "Subtotal", align: "right", cell: (i) => <span className="tabular font-semibold">{rupiah(i.subtotal)}</span> },
              ]}
            />
            <div className="space-y-1 border-t border-border px-4 py-3 text-right text-sm">
              <p className="text-muted">DPP <b className="tabular text-fg">{rupiah(po.subtotal)}</b></p>
              <p className="text-muted">PPN {angka(po.ppn_persen, 2)}% <b className="tabular text-fg">{rupiah(po.ppn)}</b></p>
              <p className="text-base font-extrabold">Total {rupiah(po.total)}</p>
            </div>
          </Card>
          {po.penerimaan?.length ? (
            <div>
              <p className="mb-2 text-sm font-bold">Riwayat penerimaan</p>
              <ul className="space-y-1 text-sm">
                {po.penerimaan.map((g) => (
                  <li key={g.id} className="flex justify-between rounded-lg bg-surface-2 px-3 py-2">
                    <span>{g.no_penerimaan} · {tanggalSingkat(g.tanggal)}</span>
                    <span className="tabular font-semibold">{rupiah(g.total)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </Drawer>
  );
}

export function PoListPage() {
  const { can } = useAuth();
  const [state, setState] = useUrlState({ q: "", page: "1", tab: "semua", id: "", status: "" });
  const [formOpen, setFormOpen] = useState(false);
  const status = state.status || TAB_STATUS[state.tab] || undefined;
  const { data, isLoading, error, refetch } = useLogList<PO>("/logistik/po", { q: state.q, page: Number(state.page), status });
  const tabItems = useMemo(() => [{ value: "semua", label: "Semua" }, { value: "draf", label: "Draf" }, { value: "terbuka", label: "Terbuka" }, { value: "selesai", label: "Selesai" }, { value: "batal", label: "Batal" }], []);

  return (
    <>
      <PageHeader title="Pesanan Pembelian (PO)" description="Pesanan pembelian ke pemasok, dipantau sampai barang diterima lengkap." actions={can("logistik.beli") && <Button icon={<Plus />} onClick={() => setFormOpen(true)}>PO Baru</Button>} />
      <Card padded={false}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
          <Tabs variant="pill" value={state.tab} onValueChange={(tab) => setState({ tab, status: "", page: "1" })} items={tabItems} />
          <SearchInput value={state.q} onChange={(q) => setState({ q, page: "1" })} placeholder="No. PO atau pemasok" />
        </div>
        <DataTable<PO>
          rows={data?.data}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          rowKey={(r) => r.id}
          onRowClick={(r) => setState({ id: String(r.id) })}
          columns={[
            { key: "no", header: "No. PO", cell: (r) => (<div><p className="font-semibold text-primary-700 dark:text-primary-300">{r.no_po}</p><p className="text-xs text-muted">{tanggalSingkat(r.tanggal)}{r.no_pr ? ` · ${r.no_pr}` : ""}</p></div>) },
            { key: "pemasok", header: "Pemasok", cell: (r) => (<div><p className="font-medium">{r.pemasok_nama}</p><p className="text-xs text-muted">{r.gudang_nama}</p></div>) },
            { key: "kirim", header: "Jadwal kirim", hideOnMobile: true, cell: (r) => tanggalSingkat(r.tanggal_kirim) },
            { key: "progres", header: "Diterima", hideOnMobile: true, cell: (r) => <span className="tabular text-muted">{Math.round(Number(r.progres ?? 0) * 100)}%</span> },
            { key: "total", header: "Total", align: "right", cell: (r) => <span className="tabular font-semibold">{rupiah(r.total)}</span> },
            { key: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_PO} /> },
          ]}
        />
        <Pagination meta={data?.meta} onPageChange={(p) => setState({ page: String(p) })} className="border-t border-border" />
      </Card>
      <PoForm open={formOpen} onOpenChange={setFormOpen} onSaved={(po) => setState({ id: String(po.id) })} />
      <PoDrawer id={state.id ? Number(state.id) : null} onClose={() => setState({ id: "" })} />
    </>
  );
}
