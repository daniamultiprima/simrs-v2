"use client";

/**
 * BERITA ACARA PEMUSNAHAN PERSEDIAAN (backend logistik/persediaan.routes.js).
 *  Draf (barang & batch, metode, saksi) → diajukan → disetujui pengguna LAIN (persediaan.setujui) setelah pelaksanaan
 *  → stok dikurangi (RUSAK_EXPIRED) & beban persediaan rusak dijurnal otomatis.
 *  Narkotika/psikotropika wajib disaksikan petugas Dinkes kab/kota / Balai POM (saksi eksternal).
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Ban, CheckCircle2, Pencil, Plus, Printer, Send, Undo2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalSingkat, toInputDate } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { Card, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Badge } from "@/components/ui/badge";
import { Alert, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { useLogDetail, useLogList, useLogMutation } from "./api";
import { SaksiEditor, saksiBersih, useUnitPersediaan, type Saksi } from "./opname-page";

type StatusBa = "DRAFT" | "DIAJUKAN" | "DISETUJUI" | "BATAL";
type Metode = "INSINERASI" | "DIHANCURKAN" | "DILARUTKAN" | "DIKEMBALIKAN_PBF" | "PIHAK_KETIGA" | "LAINNYA";
type Alasan = "KEDALUWARSA" | "RUSAK" | "RECALL" | "LAINNYA";
type Ba = { id: number; no_ba: string; unit_id: number; unit_nama: string; tanggal: string; metode: Metode; pihak_ketiga: string | null; status: StatusBa; jumlah_item: number; nilai: number; item_khusus: number };
type ItemBa = { id: number; barang_id: number; kode: string; nama: string; satuan: string; golongan: string; no_batch: string; expired_at: string | null; qty: number; harga: number; alasan: Alasan; keterangan: string | null; stok_sekarang: number | null };
export type DetailBa = Omit<Ba, "jumlah_item" | "item_khusus"> & {
  tempat: string | null; saksi: Saksi[]; keterangan: string | null; unit_jenis: string; dibuat_oleh: number; diajukan_oleh: number | null; dibuat_nama: string | null; diajukan_nama: string | null;
  diputus_nama: string | null; diputus_at: string | null; catatan_review: string | null; items: ItemBa[]; ada_khusus: boolean;
};
type Kandidat = { barang_id: number; no_batch: string; expired_at: string | null; qty: number; harga: number; kode: string; nama: string; satuan: string; golongan: string; kedaluwarsa: number; dalam_ba: number };

export const METODE: Record<Metode, string> = {
  INSINERASI: "Insinerasi (dibakar)", DIHANCURKAN: "Dihancurkan / ditanam", DILARUTKAN: "Dilarutkan / diencerkan", DIKEMBALIKAN_PBF: "Dikembalikan ke PBF/produsen", PIHAK_KETIGA: "Pengolah limbah B3 berizin", LAINNYA: "Lainnya",
};
const TONE: Record<StatusBa, "info" | "warning" | "success" | "neutral"> = { DRAFT: "info", DIAJUKAN: "warning", DISETUJUI: "success", BATAL: "neutral" };
const angka = (n: number | string | null | undefined) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 }).format(Number(n ?? 0));
const rp = (n: number | string | null | undefined) => `Rp ${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(n ?? 0))}`;
const KHUSUS = ["NARKOTIKA", "PSIKOTROPIKA"];

type Pilih = Record<string, { qty: number | ""; alasan: Alasan; keterangan: string }>;
const kunci = (barangId: number, batch: string) => `${barangId}|${batch}`;

function FormBa({ open, onOpenChange, ubah }: { open: boolean; onOpenChange: (o: boolean) => void; ubah: DetailBa | null }) {
  const unit = useUnitPersediaan();
  const boleh = (unit.data ?? []).filter((u) => u.kelola);
  const awal = () => ({ unit_id: (ubah?.unit_id ?? "") as number | "", tanggal: ubah ? String(ubah.tanggal).slice(0, 10) : toInputDate(), metode: (ubah?.metode ?? "INSINERASI") as Metode, tempat: ubah?.tempat ?? "", pihak_ketiga: ubah?.pihak_ketiga ?? "", keterangan: ubah?.keterangan ?? "" });
  const [f, setF] = useState(awal);
  const [saksi, setSaksi] = useState<Saksi[]>([]);
  const [pilih, setPilih] = useState<Pilih>({});
  const [q, setQ] = useState("");
  const [hanyaEd, setHanyaEd] = useState(true);
  useEffect(() => {
    if (!open) return;
    setF(awal());
    setSaksi(ubah?.saksi?.length ? ubah.saksi : [{ nama: "", jabatan: "Apoteker penanggung jawab" }, { nama: "", jabatan: "" }]);
    setPilih(Object.fromEntries((ubah?.items ?? []).map((i) => [kunci(i.barang_id, i.no_batch), { qty: Number(i.qty), alasan: i.alasan, keterangan: i.keterangan ?? "" }])));
    setQ("");
    setHanyaEd(!ubah);
  }, [open]);
  const kand = useQuery({
    queryKey: ["logistik", "pemusnahan-kandidat", f.unit_id, q, hanyaEd, ubah?.id ?? 0],
    queryFn: () => api.get<Kandidat[]>("/logistik/persediaan/pemusnahan/kandidat", { unit_id: String(f.unit_id), q, kedaluwarsa: hanyaEd ? "1" : "", kecuali_id: ubah ? String(ubah.id) : "" }),
    enabled: open && Boolean(f.unit_id),
  });
  const items = useMemo(() => Object.entries(pilih).filter(([, v]) => Number(v.qty) > 0).map(([k, v]) => {
    const [barang_id, ...b] = k.split("|");
    return { barang_id: Number(barang_id), no_batch: b.join("|"), qty: Number(v.qty), alasan: v.alasan, keterangan: v.keterangan || null };
  }), [pilih]);
  const simpan = useLogMutation<unknown, { no_ba?: string }>(ubah ? "put" : "post", () => (ubah ? `/logistik/persediaan/pemusnahan/${ubah.id}` : "/logistik/persediaan/pemusnahan"));
  // Baris draf yang sedang diubah tetap tampil walau filter "hanya kedaluwarsa" aktif.
  const baris = useMemo(() => {
    const ada = new Map((kand.data ?? []).map((r) => [kunci(r.barang_id, r.no_batch), r]));
    for (const i of ubah?.items ?? []) {
      const k = kunci(i.barang_id, i.no_batch);
      if (!ada.has(k)) ada.set(k, { barang_id: i.barang_id, no_batch: i.no_batch, expired_at: i.expired_at, qty: Number(i.stok_sekarang ?? 0), harga: i.harga, kode: i.kode, nama: i.nama, satuan: i.satuan, golongan: i.golongan, kedaluwarsa: i.expired_at && String(i.expired_at).slice(0, 10) < toInputDate() ? 1 : 0, dalam_ba: 0 });
    }
    return [...ada.values()];
  }, [kand.data, ubah]);
  const nilai = items.reduce((a, it) => a + it.qty * Number(baris.find((r) => r.barang_id === it.barang_id && r.no_batch === it.no_batch)?.harga ?? 0), 0);
  return (
    <Modal open={open} onOpenChange={onOpenChange} size="xl" title={ubah ? `Ubah ${ubah.no_ba}` : "Berita acara pemusnahan"} description="Susun barang yang akan dimusnahkan. Stok baru berkurang setelah BA disetujui (sesudah pelaksanaan)."
      onSubmit={async () => {
        if (!f.unit_id) return toast.error("Pilih unit");
        if (!items.length) return toast.error("Pilih minimal satu batch");
        try {
          const r = await simpan.mutateAsync({ ...f, tempat: f.tempat || null, pihak_ketiga: f.pihak_ketiga || null, keterangan: f.keterangan || null, saksi: saksiBersih(saksi), items });
          toast.success(ubah ? "Draf disimpan" : `${r.no_ba} dibuat (draf)`);
          onOpenChange(false);
        } catch (x) { toastGagal(x); }
      }}
      footer={<><span className="mr-auto text-sm">{items.length} batch · nilai <b className="tabular">{rp(nilai)}</b></span><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={simpan.isPending}>Simpan draf</Button></>}>
      <FormGrid cols={3}>
        <Field label="Gudang / depo" required><Select value={f.unit_id} disabled={Boolean(ubah)} onChange={(e) => { setF({ ...f, unit_id: e.target.value ? Number(e.target.value) : "" }); setPilih({}); }} options={[{ value: "", label: "Pilih unit" }, ...boleh.map((u) => ({ value: u.value, label: u.label }))]} /></Field>
        <Field label="Tanggal pelaksanaan"><Input type="date" value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value })} /></Field>
        <Field label="Metode"><Select value={f.metode} onChange={(e) => setF({ ...f, metode: e.target.value as Metode })} options={Object.entries(METODE).map(([value, label]) => ({ value, label }))} /></Field>
        <Field label="Tempat"><Input value={f.tempat} onChange={(e) => setF({ ...f, tempat: e.target.value })} placeholder="Mis. insinerator RS" /></Field>
        <Field label="Pihak ketiga / PBF" hint={["PIHAK_KETIGA", "DIKEMBALIKAN_PBF"].includes(f.metode) ? "Wajib untuk metode ini" : undefined}><Input value={f.pihak_ketiga} onChange={(e) => setF({ ...f, pihak_ketiga: e.target.value })} /></Field>
        <Field label="Keterangan"><Input value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} /></Field>
      </FormGrid>
      <div className="mt-4 space-y-2">
        <div className="flex flex-wrap items-center gap-3"><SearchInput value={q} onChange={setQ} placeholder="Cari barang / batch" /><Switch checked={hanyaEd} onChange={setHanyaEd} label="Hanya yang sudah kedaluwarsa" /></div>
        {!f.unit_id ? <p className="py-4 text-center text-sm text-muted">Pilih unit untuk menampilkan batch.</p> : kand.isLoading ? <Spinner /> : (
          <div className="max-h-[38vh] overflow-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-surface text-xs uppercase text-muted"><tr className="border-b border-border"><th className="px-2 py-2 text-left">Barang / batch</th><th className="pl-3 text-left">ED</th><th className="pl-3 text-right">Stok</th><th className="w-28 pl-3 text-right">Dimusnahkan</th><th className="w-36 pl-3 text-left">Alasan</th><th className="pl-3 pr-2 text-left">Keterangan</th></tr></thead>
              <tbody>
                {baris.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-muted">Tidak ada batch{hanyaEd ? " kedaluwarsa" : ""}.</td></tr>}
                {baris.map((r) => {
                  const k = kunci(r.barang_id, r.no_batch);
                  const v = pilih[k];
                  const maks = Math.max(0, Number(r.qty) - Number(r.dalam_ba));
                  const set = (p: Partial<Pilih[string]>) => setPilih((x) => ({ ...x, [k]: { ...(x[k] ?? { qty: "", alasan: r.kedaluwarsa ? "KEDALUWARSA" : "RUSAK", keterangan: "" }), ...p } }));
                  return (
                    <tr key={k} className="border-b border-border/60">
                      <td className="px-2 py-1.5"><p className="font-medium">{r.nama}{KHUSUS.includes(r.golongan) && <Badge tone="danger" className="ml-2">{r.golongan.toLowerCase()}</Badge>}</p><p className="text-xs text-muted">{r.kode} · batch {r.no_batch}</p></td>
                      <td className={`pl-3 ${r.kedaluwarsa ? "text-danger" : ""}`}>{r.expired_at ? tanggalSingkat(r.expired_at) : "-"}</td>
                      <td className="pl-3 text-right tabular">{angka(r.qty)} {r.satuan}{Number(r.dalam_ba) > 0 && <p className="text-xs text-warning">{angka(r.dalam_ba)} di BA lain</p>}</td>
                      <td className="pl-3 py-1"><div className="flex items-center justify-end gap-1"><Input inputMode="decimal" className="w-20 text-right" value={v?.qty ?? ""} onChange={(e) => set({ qty: e.target.value === "" ? "" : Number(e.target.value.replace(",", ".")) })} /><Button variant="ghost" size="xs" disabled={!(maks > 0)} onClick={() => set({ qty: maks })}>Semua</Button></div></td>
                      <td className="pl-3"><Select value={v?.alasan ?? (r.kedaluwarsa ? "KEDALUWARSA" : "RUSAK")} onChange={(e) => set({ alasan: e.target.value as Alasan })} options={[...(r.kedaluwarsa ? [{ value: "KEDALUWARSA", label: "Kedaluwarsa" }] : []), { value: "RUSAK", label: "Rusak" }, { value: "RECALL", label: "Recall/ditarik" }, { value: "LAINNYA", label: "Lainnya" }]} /></td>
                      <td className="pl-3 pr-2"><Input value={v?.keterangan ?? ""} onChange={(e) => set({ keterangan: e.target.value })} placeholder="Opsional" /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="mt-4 rounded-xl border border-border p-3">
        <p className="mb-1 text-sm font-semibold">Saksi (minimal 2)</p>
        <p className="mb-2 text-xs text-muted">Narkotika / psikotropika: wajib ada saksi eksternal dari Dinas Kesehatan kab/kota atau Balai POM (centang &quot;Eksternal&quot; + isi instansi).</p>
        <SaksiEditor value={saksi} onChange={setSaksi} eksternal />
      </div>
    </Modal>
  );
}

function DetailBaDrawer({ id, onOpenChange, onUbah }: { id: number | null; onOpenChange: (o: boolean) => void; onUbah: (d: DetailBa) => void }) {
  const { can, user } = useAuth();
  const confirm = useConfirm();
  const { data: d } = useLogDetail<DetailBa>(id ? `/logistik/persediaan/pemusnahan/${id}` : null);
  const aksi = useLogMutation<{ path: string; body?: unknown }>("post", (v) => `/logistik/persediaan/pemusnahan/${id}/${v.path}`, (v) => v.body ?? {});
  const jalankan = async (path: string, judul: string, o: { reason?: boolean; danger?: boolean; desc?: string } = {}) => {
    const r = await confirm({ title: judul, description: o.desc, tone: o.danger ? "danger" : undefined, confirmText: "Lanjutkan", reason: o.reason, reasonLabel: "Alasan" });
    if (!r) return;
    try {
      await aksi.mutateAsync({ path, body: o.reason && r !== true ? { alasan: r.reason } : {} });
      toast.success("Tersimpan");
    } catch (x) { toastGagal(x); }
  };
  const kelola = d ? (d.unit_jenis === "FARMASI" ? can("farmasi.stok") : can("logistik.gudang")) : false;
  const peninjau = d ? can("persediaan.setujui") && d.status === "DIAJUKAN" && ![d.dibuat_oleh, d.diajukan_oleh].includes(Number(user?.id)) : false;
  return (
    <Drawer open={Boolean(id)} onOpenChange={onOpenChange} width="max-w-3xl" title={d ? `BA ${d.no_ba}` : "Berita acara pemusnahan"} description={d ? `${d.unit_nama} · ${tanggalSingkat(d.tanggal)} · ${METODE[d.metode]}` : ""}>
      {!d ? <Spinner /> : (
        <div className="space-y-5">
          <DescList cols={3} items={[
            { label: "Status", value: <Badge tone={TONE[d.status]}>{d.status}</Badge> }, { label: "Nilai persediaan", value: rp(d.nilai) }, { label: "Tempat", value: d.tempat ?? "-" },
            { label: "Pihak ketiga / PBF", value: d.pihak_ketiga ?? "-" }, { label: "Disusun", value: d.dibuat_nama ?? "-" }, { label: "Disetujui", value: d.status === "DISETUJUI" ? d.diputus_nama : "-" },
          ]} />
          {d.ada_khusus && <Alert tone="warning">Memuat narkotika / psikotropika — wajib disaksikan petugas Dinkes kab/kota atau Balai POM; laporkan BA ke Dinkes.</Alert>}
          {d.catatan_review && <Alert tone="info">{d.status === "DRAFT" ? "Dikembalikan" : d.status === "BATAL" ? "Dibatalkan" : "Catatan"}{d.diputus_nama ? ` oleh ${d.diputus_nama}` : ""}: {d.catatan_review}</Alert>}
          <table className="w-full text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">Barang / batch</th><th className="pl-3 text-left">ED</th><th className="pl-3 text-right">Jumlah</th><th className="pl-3 text-left">Alasan</th><th className="pl-3 text-right">Nilai</th></tr></thead>
            <tbody>{d.items.map((i) => (
              <tr key={i.id} className="border-b border-border/60">
                <td className="py-1.5"><p>{i.nama}{KHUSUS.includes(i.golongan) && <Badge tone="danger" className="ml-2">{i.golongan.toLowerCase()}</Badge>}</p><p className="text-xs text-muted">{i.kode} · batch {i.no_batch}{i.keterangan ? ` · ${i.keterangan}` : ""}</p></td>
                <td className="pl-3">{i.expired_at ? tanggalSingkat(i.expired_at) : "-"}</td>
                <td className="pl-3 text-right tabular">{angka(i.qty)} {i.satuan}{d.status !== "DISETUJUI" && i.stok_sekarang != null && Number(i.stok_sekarang) < Number(i.qty) && <p className="text-xs text-danger">stok kini {angka(i.stok_sekarang)}</p>}</td>
                <td className="pl-3">{i.alasan.toLowerCase()}</td>
                <td className="pl-3 text-right tabular">{rp(Number(i.qty) * Number(i.harga))}</td>
              </tr>
            ))}</tbody>
          </table>
          <div><p className="mb-1 text-sm font-semibold">Saksi</p>{d.saksi.map((s, i) => <p key={i} className="text-sm">{s.nama}{s.jabatan ? ` — ${s.jabatan}` : ""}{s.instansi ? ` (${s.instansi})` : ""}{s.eksternal ? <Badge tone="info" className="ml-2">eksternal</Badge> : null}</p>)}</div>
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" icon={<Printer />} onClick={() => window.open(`/cetak/pemusnahan/${d.id}`, "_blank", "noopener")}>Cetak BA</Button>
            {d.status === "DRAFT" && kelola && <Button variant="ghost" icon={<Pencil />} onClick={() => onUbah(d)}>Ubah</Button>}
            {d.status === "DRAFT" && kelola && <Button icon={<Send />} loading={aksi.isPending} onClick={() => jalankan("ajukan", `Ajukan ${d.no_ba}?`, { desc: "Disetujui pengguna lain setelah pemusnahan dilaksanakan." })}>Ajukan</Button>}
            {peninjau && <Button variant="ghost" icon={<Undo2 />} onClick={() => jalankan("kembalikan", "Kembalikan ke penyusun?", { reason: true })}>Kembalikan</Button>}
            {peninjau && <Button icon={<CheckCircle2 />} loading={aksi.isPending} onClick={() => jalankan("setujui", `Setujui ${d.no_ba}?`, { desc: `Stok ${d.items.length} batch dikurangi & beban persediaan rusak ${rp(d.nilai)} dijurnal.` })}>Setujui</Button>}
            {["DRAFT", "DIAJUKAN"].includes(d.status) && (kelola || can("persediaan.setujui")) && <Button variant="danger-ghost" icon={<Ban />} onClick={() => jalankan("batal", `Batalkan ${d.no_ba}?`, { reason: true, danger: true })}>Batalkan</Button>}
          </div>
        </div>
      )}
    </Drawer>
  );
}

export function PemusnahanPage() {
  const { can } = useAuth();
  const unit = useUnitPersediaan();
  const [s, setS] = useUrlState({ unit_id: "", status: "", q: "", page: "1" });
  const { data, isLoading, error, refetch } = useLogList<Ba>("/logistik/persediaan/pemusnahan", { unit_id: s.unit_id || undefined, status: s.status || undefined, q: s.q, page: s.page, limit: 30 });
  const [form, setForm] = useState<{ open: boolean; ubah: DetailBa | null }>({ open: false, ubah: null });
  const [detail, setDetail] = useState<number | null>(null);
  const columns: Column<Ba>[] = [
    { key: "no", header: "BA", cell: (r) => <div><p className="whitespace-nowrap tabular font-semibold">{r.no_ba}</p><p className="text-xs text-muted">{tanggalSingkat(r.tanggal)}</p></div> },
    { key: "unit", header: "Unit", cell: (r) => r.unit_nama },
    { key: "metode", header: "Metode", cell: (r) => <div><p>{METODE[r.metode]}</p>{r.pihak_ketiga && <p className="text-xs text-muted">{r.pihak_ketiga}</p>}</div> },
    { key: "isi", header: "Isi", cell: (r) => <span>{r.jumlah_item} batch{r.item_khusus ? <Badge tone="danger" className="ml-2">narkotika/psikotropika</Badge> : null}</span> },
    { key: "nilai", header: "Nilai", align: "right", cell: (r) => <span className="tabular">{rp(r.nilai)}</span> },
    { key: "status", header: "Status", cell: (r) => <Badge tone={TONE[r.status]}>{r.status}</Badge> },
  ];
  return (
    <>
      <PageHeader title="Pemusnahan Persediaan" description="Berita acara pemusnahan obat/BMHP kedaluwarsa, rusak, atau ditarik — dengan saksi, metode & pihak ketiga. Stok berkurang dan dijurnal setelah disetujui pengguna lain."
        actions={(can("farmasi.stok") || can("logistik.gudang")) && <Button icon={<Plus />} onClick={() => setForm({ open: true, ubah: null })}>Susun BA</Button>} />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Select className="w-56" value={s.unit_id} onChange={(e) => setS({ unit_id: e.target.value, page: "1" })} options={[{ value: "", label: "Semua unit" }, ...(unit.data ?? []).map((u) => ({ value: u.value, label: u.label }))]} />
          <Select className="w-40" value={s.status} onChange={(e) => setS({ status: e.target.value, page: "1" })} options={[{ value: "", label: "Semua status" }, { value: "DRAFT", label: "Draf" }, { value: "DIAJUKAN", label: "Diajukan" }, { value: "DISETUJUI", label: "Disetujui" }, { value: "BATAL", label: "Batal" }]} />
          <SearchInput value={s.q} onChange={(q) => setS({ q, page: "1" })} placeholder="No. BA / barang / pihak ketiga" />
        </div>
        <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} onRowClick={(r) => setDetail(r.id)} empty={<p className="py-8 text-center text-sm text-muted">Belum ada berita acara.</p>} />
        <Pagination meta={data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border" />
      </Card>
      <FormBa open={form.open} ubah={form.ubah} onOpenChange={(o) => setForm((x) => ({ ...x, open: o }))} />
      <DetailBaDrawer id={detail} onOpenChange={(o) => !o && setDetail(null)} onUbah={(d) => { setDetail(null); setForm({ open: true, ubah: d }); }} />
    </>
  );
}
