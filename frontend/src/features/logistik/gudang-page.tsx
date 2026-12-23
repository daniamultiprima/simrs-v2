"use client";

/**
 * GUDANG & STOK UNIT — stok per gudang/ruangan (FEFO per batch), kartu stok,
 * stock opname, dan pencatatan pemakaian BMHP di ruangan.
 */
import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronDown, ChevronRight, ClipboardCheck, MinusCircle, ScrollText } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggalJam, tanggalSingkat } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { PageHeader, Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { Pagination } from "@/components/ui/data-table";
import { Badge } from "@/components/ui/badge";
import { Drawer, Modal } from "@/components/ui/modal";
import { Combobox } from "@/components/ui/combobox";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { useLogMutation } from "./api";
import { ItemEditor, barisBaru, barisValid, cekBarisTanpaJumlah, type BarisBarang } from "./ui";
import { AngkaInput } from "@/components/ui/standar-input";

type StokRow = { id: number; kode: string; nama: string; satuan: string; jenis: string; kategori_umum: string | null; stok_minimum: number; qty_total: number; qty_layak: number; expired_terdekat: string | null; nilai: number; flag_habis: number };
type Batch = { id: number; no_batch: string; expired_at: string | null; qty: number; harga_beli: number; is_expired: number };
type Kartu = { barang: { nama: string; kode: string; satuan: string }; saldo_awal: number; rows: { id: number; no_batch: string; jenis: string; qty: number; saldo: number; ref_tipe: string | null; keterangan: string | null; created_at: string; oleh: string | null }[] };

const JENIS_MUTASI: Record<string, string> = { MASUK: "Masuk", KELUAR: "Keluar / pemakaian", TRANSFER_MASUK: "Mutasi masuk", TRANSFER_KELUAR: "Mutasi keluar", RETUR: "Retur", PENYESUAIAN: "Opname", RUSAK_EXPIRED: "Rusak / kedaluwarsa" };

function BatchRows({ barangId, unitId, onOpname }: { barangId: number; unitId: number; onOpname: (b: Batch) => void }) {
  const { data, isLoading } = useQuery({ queryKey: ["logistik", "batch", barangId, unitId], queryFn: () => api.get<Batch[]>("/logistik/gudang/batch", { barang_id: barangId, unit_id: unitId }) });
  if (isLoading) return <tr><td colSpan={6}><Spinner className="py-3" /></td></tr>;
  return (
    <>
      {data?.map((b) => (
        <tr key={b.id} className="bg-surface-2/40 text-[13px]">
          <td />
          <td className="px-4 py-1.5 text-muted">Batch <b className="text-fg">{b.no_batch}</b></td>
          <td className={cn("px-4 py-1.5", b.is_expired ? "font-bold text-danger" : "text-muted")}>{b.expired_at ? `ED ${tanggalSingkat(b.expired_at)}` : "Tanpa ED"}</td>
          <td className="tabular px-4 py-1.5 text-right">{angka(b.qty, 2)}</td>
          <td className="tabular px-4 py-1.5 text-right text-muted">{rupiah(b.harga_beli)}</td>
          <td className="px-4 py-1.5 text-right"><Button size="xs" variant="ghost" onClick={() => onOpname(b)}>Opname</Button></td>
        </tr>
      ))}
    </>
  );
}

function KartuDrawer({ barangId, unitId, onClose }: { barangId: number | null; unitId: number; onClose: () => void }) {
  const { data, isLoading } = useQuery({ queryKey: ["logistik", "kartu", barangId, unitId], queryFn: () => api.get<Kartu>("/logistik/gudang/kartu", { barang_id: barangId!, unit_id: unitId }), enabled: Boolean(barangId) });
  return (
    <Drawer open={Boolean(barangId)} onOpenChange={(o) => !o && onClose()} width="max-w-3xl" title={data ? `Kartu stok — ${data.barang.nama}` : "Kartu stok"} description={data ? `${data.barang.kode} · saldo awal ${angka(data.saldo_awal, 2)} ${data.barang.satuan}` : undefined}>
      {isLoading || !data ? <Spinner /> : !data.rows.length ? <EmptyState title="Belum ada mutasi" /> : (
        <table className="w-full text-sm">
          <thead><tr className="border-b border-border text-left text-xs font-semibold uppercase text-muted"><th className="py-2">Waktu</th><th>Jenis</th><th>Keterangan</th><th className="text-right">Jumlah</th><th className="text-right">Saldo</th></tr></thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.id} className="border-b border-border align-top">
                <td className="py-2 pr-3 text-muted">{tanggalJam(r.created_at)}</td>
                <td className="pr-3">{JENIS_MUTASI[r.jenis] ?? r.jenis}<span className="block text-xs text-subtle">Batch {r.no_batch}</span></td>
                <td className="pr-3 text-muted">{r.keterangan ?? "-"}<span className="block text-xs text-subtle">{r.oleh ?? ""}</span></td>
                <td className={cn("tabular text-right font-semibold", r.qty < 0 ? "text-danger" : "text-success")}>{r.qty > 0 ? "+" : ""}{angka(r.qty, 2)}</td>
                <td className="tabular text-right">{angka(r.saldo, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Drawer>
  );
}

export function GudangPage() {
  const { can } = useAuth();
  const [state, setState] = useUrlState({ unit: "", q: "", page: "1", habis: "" });
  const unitId = state.unit ? Number(state.unit) : null;
  const [expanded, setExpanded] = useState<number | null>(null);
  const [kartu, setKartu] = useState<number | null>(null);
  const [opname, setOpname] = useState<{ barang: StokRow | null; batch: Batch | null } | null>(null);
  const [fisik, setFisik] = useState<number | "">("");
  const [alasan, setAlasan] = useState("");
  const [pakaiOpen, setPakaiOpen] = useState(false);
  const [rows, setRows] = useState<BarisBarang[]>([barisBaru()]);
  const [ket, setKet] = useState("");

  const stok = useQuery({
    queryKey: ["logistik", "stok", unitId, state.q, state.page, state.habis],
    queryFn: () => api.list<StokRow>("/logistik/gudang/stok", { unit_id: unitId!, q: state.q, page: Number(state.page), hampir_habis: state.habis === "1" ? "true" : undefined }),
    enabled: Boolean(unitId),
  });
  // Backend menambahkan nilai_total (nilai persediaan seluruh hasil filter) di meta.
  const meta = stok.data?.meta as { nilai_total?: number } | undefined;
  const doOpname = useLogMutation<void>("post", () => "/logistik/gudang/opname", () => ({ unit_id: unitId, barang_id: opname?.barang?.id, no_batch: opname?.batch?.no_batch ?? "-", qty_fisik: Number(fisik), alasan }));
  const doPakai = useLogMutation<void, { no_pemakaian: string }>("post", () => "/logistik/gudang/pemakaian", () => ({ unit_id: unitId, keterangan: ket || null, items: barisValid(rows).map((r) => ({ barang_id: r.barang_id, qty: Number(r.qty) })) }));
  const simpanOpname = async () => {
    if (fisik === "" || !(Number(fisik) >= 0) || !alasan.trim()) return toast.error("Isi hasil hitung fisik (angka ≥ 0) & keterangan");
    try { await doOpname.mutateAsync(); toast.success("Hasil opname disimpan"); setOpname(null); } catch (e) { toastGagal(e); }
  };

  return (
    <>
      <PageHeader
        title="Gudang & Stok Unit"
        description="Stok per gudang atau ruangan, urut kedaluwarsa (FEFO)."
        actions={unitId && can("logistik.minta", "logistik.gudang") && <Button variant="outline" icon={<MinusCircle />} onClick={() => setPakaiOpen(true)}>Catat pemakaian</Button>}
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <div className="w-full sm:w-72">
            <Combobox<number> endpoint="/master/unit/options" value={unitId} onChange={(v) => setState({ unit: v ? String(v) : "", page: "1" })} placeholder="Pilih gudang / ruangan" />
          </div>
          <SearchInput value={state.q} onChange={(q) => setState({ q, page: "1" })} placeholder="Cari barang" />
          <Checkbox label="Hanya di bawah minimum" checked={state.habis === "1"} onChange={(e) => setState({ habis: e.target.checked ? "1" : "", page: "1" })} />
          {meta?.nilai_total != null && <span className="ml-auto text-sm text-muted">Nilai persediaan <b className="tabular text-fg">{rupiah(meta.nilai_total)}</b></span>}
        </div>
        {!unitId ? (
          <EmptyState title="Pilih gudang atau ruangan" description="Stok ruangan berasal dari permintaan barang unit." />
        ) : stok.isLoading ? (
          <Spinner />
        ) : stok.error ? (
          <ErrorState message={errorMessage(stok.error)} onRetry={stok.refetch} />
        ) : !stok.data?.data.length ? (
          <EmptyState title="Tidak ada stok" />
        ) : (
          <div className="scrollbar-thin overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-border bg-surface-2/70 text-left text-xs font-semibold uppercase tracking-wide text-muted">
                  <th className="w-8" />
                  <th className="px-4 py-2.5">Barang</th>
                  <th className="px-4 py-2.5">ED terdekat</th>
                  <th className="px-4 py-2.5 text-right">Stok layak</th>
                  <th className="px-4 py-2.5 text-right">Nilai</th>
                  <th className="px-4 py-2.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {stok.data.data.map((r) => (
                  <Fragment key={r.id}>
                    <tr className="cursor-pointer border-b border-border hover:bg-surface-2/50" onClick={() => setExpanded(expanded === r.id ? null : r.id)}>
                      <td className="pl-3 text-subtle">{expanded === r.id ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</td>
                      <td className="px-4 py-2.5"><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{r.kode} · {r.kategori_umum ?? r.jenis}</p></td>
                      <td className="px-4 py-2.5 text-muted">{tanggalSingkat(r.expired_terdekat)}</td>
                      <td className="tabular px-4 py-2.5 text-right">
                        <b>{angka(r.qty_layak, 2)}</b> {r.satuan}
                        {r.flag_habis ? <Badge tone="danger" className="ml-2">≤ min {angka(r.stok_minimum, 2)}</Badge> : null}
                      </td>
                      <td className="tabular px-4 py-2.5 text-right text-muted">{rupiah(r.nilai)}</td>
                      <td className="px-4 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                        <Button size="xs" variant="ghost" icon={<ScrollText />} onClick={() => setKartu(r.id)}>Kartu</Button>
                      </td>
                    </tr>
                    {expanded === r.id && <BatchRows barangId={r.id} unitId={unitId} onOpname={(b) => { setOpname({ barang: r, batch: b }); setFisik(b.qty); setAlasan(""); }} />}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination meta={stok.data?.meta} onPageChange={(p) => setState({ page: String(p) })} className="border-t border-border" />
      </Card>

      {unitId && <KartuDrawer barangId={kartu} unitId={unitId} onClose={() => setKartu(null)} />}

      <Modal
        open={Boolean(opname)}
        onOpenChange={(o) => !o && setOpname(null)}
        title={`Stock opname — ${opname?.barang?.nama ?? ""}`}
        description={`Batch ${opname?.batch?.no_batch ?? "-"} · tercatat ${angka(opname?.batch?.qty ?? 0, 2)}`}
        onSubmit={simpanOpname}
        footer={<><Button variant="ghost" onClick={() => setOpname(null)}>Batal</Button><Button type="submit" icon={<ClipboardCheck />} loading={doOpname.isPending} disabled={!can("logistik.gudang")}>Simpan</Button></>}
      >
        <FormGrid cols={1}>
          <Field label="Jumlah fisik" required><AngkaInput value={fisik} onChange={(v) => setFisik(v)} /></Field>
          <Field label="Keterangan" required><Textarea value={alasan} onChange={(e) => setAlasan(e.target.value)} placeholder="mis. opname akhir bulan" /></Field>
          {fisik !== "" && opname?.batch && <p className="text-sm">Selisih: <b className={cn(Number(fisik) - opname.batch.qty < 0 ? "text-danger" : "text-success")}>{angka(Number(fisik) - opname.batch.qty, 2)}</b></p>}
        </FormGrid>
      </Modal>

      <Modal
        open={pakaiOpen}
        onOpenChange={setPakaiOpen}
        size="lg"
        title="Catat pemakaian barang"
        description="Stok unit dikurangi FEFO dan tercatat di kartu stok."
        footer={<><Button variant="ghost" onClick={() => setPakaiOpen(false)}>Batal</Button><Button loading={doPakai.isPending} onClick={async () => {
          const tanpaJumlah = cekBarisTanpaJumlah(rows);
          if (tanpaJumlah) return toast.error(tanpaJumlah);
          if (!barisValid(rows).length) return toast.error("Tambahkan barang");
          try { const r = await doPakai.mutateAsync(); toast.success(`Pemakaian ${r.no_pemakaian} tersimpan`); setRows([barisBaru()]); setPakaiOpen(false); } catch (e) { toastGagal(e); }
        }}>Simpan</Button></>}
      >
        <div className="space-y-4">
          <ItemEditor rows={rows} onChange={setRows} />
          <Field label="Keterangan"><Input value={ket} onChange={(e) => setKet(e.target.value)} placeholder="mis. kebutuhan tindakan / kebersihan ruangan" /></Field>
        </div>
      </Modal>
    </>
  );
}
