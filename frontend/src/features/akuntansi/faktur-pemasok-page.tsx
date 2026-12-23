"use client";

/**
 * VERIFIKASI FAKTUR PEMASOK — pencocokan 3 arah PO ↔ penerimaan ↔ tagihan, dan laporan PPN masukan
 * (backend akuntansi/faktur-pemasok.js).
 *  - Tagihan per baris diisi dari faktur pemasok; sistem menandai qty kurang/lebih & harga di luar toleransi.
 *  - COCOK → selisih pembulatan langsung dibukukan; SELISIH → disetujui pengguna LAIN (akuntansi.setujui).
 *  - Nilai utang mengikuti tagihan yang disetujui; opsi: utang baru boleh dibayar setelah faktur cocok.
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Ban, CheckCircle2, FileCheck2, Receipt } from "lucide-react";
import { errorMessage } from "@/lib/api";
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
import { Tabs } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { AngkaInput, UangInput } from "@/components/ui/standar-input";
import { ExportMenu } from "@/components/shared/export-menu";
import { useAkt, useAktAction, useAktList, useAktMutation } from "./api";
import { rupiahAkt } from "./components";

type StatusCocok = "BELUM" | "COCOK" | "SELISIH" | "DISETUJUI";
type Pengaturan = { toleransi_harga_persen: number; toleransi_rupiah: number; wajib_cocok_sebelum_bayar: boolean; ppn_masukan_dikreditkan: boolean };
type Faktur = {
  id: number; no_faktur: string; tanggal_faktur: string; jatuh_tempo: string; total: number; total_grn: number | null; total_tagih: number | null; penyesuaian: number;
  retur_total: number; dibayar: number; status: string; status_cocok: StatusCocok; no_faktur_pajak: string | null; ppn_dikreditkan: number; pemasok_nama: string;
  no_penerimaan: string; tanggal_terima: string; no_po: string; no_hutang: string | null; sisa_hutang: number | null; hari_ke_jatuh_tempo: number;
};
type Meta = { rekap: { status_cocok: StatusCocok; n: number; sisa: number }[]; pengaturan: Pengaturan };
type Item = {
  penerimaan_item_id: number; kode: string; nama: string; satuan: string; no_batch: string; qty_po: number; qty_terima: number; qty_retur: number; harga_po: number;
  harga_po_bruto: number; diskon_persen: number; qty_tagih: number | null; harga_tagih: number | null; subtotal_tagih: number | null; temuan: string | null;
};
type Detail = Faktur & {
  dpp: number; ppn: number; dpp_grn: number | null; ppn_grn: number | null; dpp_tagih: number | null; ppn_tagih: number | null; ppn_persen: number; tgl_faktur_pajak: string | null;
  catatan_cocok: string | null; ringkasan_cocok: string[] | null; npwp: string | null; no_surat_jalan: string | null; diverifikasi_oleh: number | null; diverifikasi_nama: string | null;
  diverifikasi_at: string | null; diputus_nama: string | null; diputus_at: string | null; no_jurnal_selisih: string | null; jurnal_selisih_status: string | null;
  hutang_id: number | null; hutang_nominal: number | null; hutang_terbayar: number | null; hutang_sisa: number | null; hutang_status: string | null;
  items: Item[]; retur: { id: number; no_retur: string; tanggal: string; total: number }[]; pengaturan: Pengaturan;
};

const TONE: Record<StatusCocok, "neutral" | "success" | "warning" | "info"> = { BELUM: "neutral", COCOK: "success", SELISIH: "warning", DISETUJUI: "info" };
const LABEL: Record<StatusCocok, string> = { BELUM: "Belum diverifikasi", COCOK: "Cocok", SELISIH: "Selisih — menunggu persetujuan", DISETUJUI: "Selisih disetujui" };
const angka = (n: number | string | null | undefined) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 }).format(Number(n ?? 0));
const sen = (v: number | string | null | undefined) => Math.round(Number(v ?? 0) * 100);
const fmtNsfp = (v: string | null) => (v && v.length >= 16 ? `${v.slice(0, 3)}.${v.slice(3, 6)}-${v.slice(6, 8)}.${v.slice(8)}` : v ?? "-");

/** Pratinjau pencocokan (sama dengan aturan backend cocokkanTagihan). */
function pratinjau(items: Item[], isi: Record<number, { qty: number | ""; harga: number | "" }>, ppnTagih: number, ppnPersen: number, set: Pengaturan, totalGrn: number) {
  let dpp = 0;
  const temuan: string[] = [];
  let lebih = false;
  const baris = items.map((i) => {
    const v = isi[i.penerimaan_item_id];
    const qt = Number(v?.qty || 0);
    const ht = Number(v?.harga || 0);
    const catat: string[] = [];
    if (qt > Number(i.qty_terima)) { lebih = true; catat.push("melebihi diterima"); }
    else if (qt < Number(i.qty_terima)) { catat.push(`kurang ${angka(Number(i.qty_terima) - qt)}`); temuan.push(`${i.nama}: ditagih kurang`); }
    if (ht !== Number(i.harga_po)) {
      const pct = Number(i.harga_po) > 0 ? (Math.abs(ht - Number(i.harga_po)) / Number(i.harga_po)) * 100 : 100;
      const luar = pct > set.toleransi_harga_persen + 1e-9;
      catat.push(`harga ${ht > Number(i.harga_po) ? "+" : "−"}${pct.toFixed(2)}%${luar ? "" : " (toleransi)"}`);
      if (luar) temuan.push(`${i.nama}: harga beda ${pct.toFixed(2)}%`);
    }
    const sub = Math.round(qt * ht * 100);
    dpp += sub;
    return { id: i.penerimaan_item_id, sub, catat: catat.join(" · "), buruk: catat.some((c) => !c.includes("toleransi")) };
  });
  const ppnHitung = Math.round((dpp * ppnPersen) / 100 / 100) * 100;
  if (Math.abs(sen(ppnTagih) - ppnHitung) > sen(set.toleransi_rupiah)) temuan.push(`PPN ≠ ${ppnPersen}% × DPP (${rupiahAkt(ppnHitung / 100)})`);
  const total = dpp + sen(ppnTagih);
  return { baris, dpp, ppnHitung, total, delta: total - sen(totalGrn), temuan, lebih, status: lebih ? "DITOLAK" : temuan.length ? "SELISIH" : "COCOK" };
}

function VerifikasiModal({ d, open, onOpenChange }: { d: Detail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const aksi = useAktAction<{ status_cocok: StatusCocok; selisih: number; no_jurnal: string | null }>();
  const [isi, setIsi] = useState<Record<number, { qty: number | ""; harga: number | "" }>>({});
  const [ppn, setPpn] = useState<number | "">("");
  const [ppnManual, setPpnManual] = useState(false);
  const [nsfp, setNsfp] = useState("");
  const [tglFp, setTglFp] = useState("");
  const [catatan, setCatatan] = useState("");
  useEffect(() => {
    if (!open) return;
    setIsi(Object.fromEntries(d.items.map((i) => [i.penerimaan_item_id, { qty: Number(i.qty_terima), harga: Number(i.harga_po) }])));
    setPpn(Number(d.ppn_grn ?? d.ppn));
    setPpnManual(false);
    setNsfp(d.no_faktur_pajak ?? "");
    setTglFp(d.tgl_faktur_pajak ? String(d.tgl_faktur_pajak).slice(0, 10) : "");
    setCatatan("");
  }, [open, d]);
  const totalGrn = Number(d.total_grn ?? d.total);
  const p = useMemo(() => pratinjau(d.items, isi, Number(ppn || 0), Number(d.ppn_persen), d.pengaturan, totalGrn), [d, isi, ppn, totalGrn]);
  // PPN mengikuti DPP sampai diubah manual (pemasok kadang membulatkan berbeda).
  useEffect(() => { if (open && !ppnManual) setPpn(p.ppnHitung / 100); }, [p.ppnHitung, ppnManual, open]);
  const set = (id: number, v: Partial<{ qty: number | ""; harga: number | "" }>) => setIsi((x) => ({ ...x, [id]: { ...x[id], ...v } }));
  return (
    <Modal open={open} onOpenChange={onOpenChange} size="xl" title={`Verifikasi faktur ${d.no_faktur}`} description={`${d.pemasok_nama} · ${d.no_po} · ${d.no_penerimaan} — isi sesuai faktur/tagihan pemasok (harga net setelah diskon, sebelum PPN).`}
      onSubmit={async () => {
        if (p.lebih) return toast.error("Ada baris ditagih melebihi yang diterima — minta faktur pengganti dari pemasok");
        if (Boolean(nsfp.trim()) !== Boolean(tglFp)) return toast.error("No. dan tanggal faktur pajak diisi bersamaan");
        try {
          const r = await aksi.mutateAsync({
            path: `/faktur-pemasok/${d.id}/verifikasi`,
            body: {
              items: d.items.map((i) => ({ penerimaan_item_id: i.penerimaan_item_id, qty_tagih: Number(isi[i.penerimaan_item_id]?.qty || 0), harga_tagih: Number(isi[i.penerimaan_item_id]?.harga || 0) })),
              ppn_tagih: Number(ppn || 0), no_faktur_pajak: nsfp.trim() || null, tgl_faktur_pajak: tglFp || null, catatan: catatan || null,
            },
          });
          toast.success(r.status_cocok === "COCOK" ? `Cocok${r.no_jurnal ? ` — selisih ${rupiahAkt(r.selisih)} dibukukan (${r.no_jurnal})` : ""}` : `Ada selisih ${rupiahAkt(r.selisih)} — menunggu persetujuan`);
          onOpenChange(false);
        } catch (x) { toastGagal(x); }
      }}
      footer={<>
        <div className="mr-auto text-sm">Tagihan <b className="tabular">{rupiahAkt(p.total / 100)}</b> · penerimaan <span className="tabular">{rupiahAkt(totalGrn)}</span> · selisih <b className={`tabular ${p.delta ? "text-warning" : ""}`}>{p.delta > 0 ? "+" : ""}{rupiahAkt(p.delta / 100)}</b>{" "}
          <Badge tone={p.status === "COCOK" ? "success" : p.status === "SELISIH" ? "warning" : "danger"} className="ml-1">{p.status === "DITOLAK" ? "ditolak" : p.status.toLowerCase()}</Badge></div>
        <Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button>
        <Button type="submit" loading={aksi.isPending} disabled={p.lebih}>Simpan verifikasi</Button>
      </>}>
      <div className="max-h-[42vh] overflow-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-surface text-xs uppercase text-muted">
            <tr className="border-b border-border"><th className="px-2 py-2 text-left">Barang</th><th className="pl-3 text-right">PO</th><th className="pl-3 text-right">Diterima</th><th className="pl-3 text-right">Harga PO</th><th className="w-28 pl-3 text-right">Qty ditagih</th><th className="w-36 pl-3 text-right">Harga ditagih</th><th className="pl-3 text-right">Subtotal</th><th className="pl-3 pr-2 text-left">Temuan</th></tr>
          </thead>
          <tbody>
            {d.items.map((i) => {
              const b = p.baris.find((x) => x.id === i.penerimaan_item_id);
              return (
                <tr key={i.penerimaan_item_id} className="border-b border-border/60">
                  <td className="px-2 py-1.5"><p className="font-medium">{i.nama}</p><p className="text-xs text-muted">{i.kode}{i.no_batch !== "-" ? ` · batch ${i.no_batch}` : ""}</p></td>
                  <td className="pl-3 text-right tabular">{angka(i.qty_po)}</td>
                  <td className="whitespace-nowrap pl-3 text-right tabular">{angka(i.qty_terima)} {i.satuan}</td>
                  <td className="whitespace-nowrap pl-3 text-right tabular">{rupiahAkt(i.harga_po)}{Number(i.diskon_persen) > 0 && <p className="text-xs text-muted">disk {angka(i.diskon_persen)}%</p>}</td>
                  <td className="pl-3 py-1"><AngkaInput value={isi[i.penerimaan_item_id]?.qty ?? ""} onChange={(v) => set(i.penerimaan_item_id, { qty: v })} invalid={Number(isi[i.penerimaan_item_id]?.qty || 0) > Number(i.qty_terima)} /></td>
                  <td className="pl-3 py-1"><UangInput value={isi[i.penerimaan_item_id]?.harga ?? ""} onChange={(v) => set(i.penerimaan_item_id, { harga: v })} /></td>
                  <td className="whitespace-nowrap pl-3 text-right tabular">{rupiahAkt((b?.sub ?? 0) / 100)}</td>
                  <td className={`pl-3 pr-2 text-xs ${b?.buruk ? "text-warning" : "text-muted"}`}>{b?.catat || "sesuai"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <FormGrid cols={3} className="mt-4">
        <Field label={`PPN ditagih (${angka(d.ppn_persen)}%)`} hint={`Dihitung ${rupiahAkt(p.ppnHitung / 100)} — ubah bila pembulatan pemasok berbeda`}>
          <UangInput value={ppn} onChange={(v) => { setPpnManual(true); setPpn(v); }} />
        </Field>
        <Field label="No. faktur pajak" hint="16–17 digit; boleh menyusul"><Input value={nsfp} onChange={(e) => setNsfp(e.target.value)} placeholder="mis. 04002500012345678" /></Field>
        <Field label="Tanggal faktur pajak"><Input type="date" value={tglFp} onChange={(e) => setTglFp(e.target.value)} /></Field>
        <Field label="Catatan" className="sm:col-span-3"><Input value={catatan} maxLength={255} onChange={(e) => setCatatan(e.target.value)} placeholder="Opsional — mis. kenaikan harga per surat pemasok" /></Field>
      </FormGrid>
      {p.temuan.length > 0 && !p.lebih && <Alert tone="warning" className="mt-3">Di luar toleransi ({angka(d.pengaturan.toleransi_harga_persen)}% harga, {rupiahAkt(d.pengaturan.toleransi_rupiah)} PPN): {p.temuan.join("; ")}. Faktur akan berstatus SELISIH dan menunggu persetujuan pengguna lain.</Alert>}
    </Modal>
  );
}

function FakturPajakModal({ d, open, onOpenChange }: { d: Detail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const simpan = useAktMutation<{ no_faktur_pajak: string | null; tgl_faktur_pajak: string | null }>("patch", `/faktur-pemasok/${d.id}/faktur-pajak`);
  const [nsfp, setNsfp] = useState("");
  const [tgl, setTgl] = useState("");
  useEffect(() => { if (open) { setNsfp(d.no_faktur_pajak ?? ""); setTgl(d.tgl_faktur_pajak ? String(d.tgl_faktur_pajak).slice(0, 10) : ""); } }, [open, d]);
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Faktur pajak masukan" description={`${d.no_faktur} · ${d.pemasok_nama}${d.npwp ? ` · NPWP ${d.npwp}` : ""}`}
      onSubmit={async () => {
        if (Boolean(nsfp.trim()) !== Boolean(tgl)) return toast.error("No. dan tanggal diisi bersamaan (atau kosongkan keduanya)");
        try { await simpan.mutateAsync({ no_faktur_pajak: nsfp.trim() || null, tgl_faktur_pajak: tgl || null }); toast.success("Faktur pajak disimpan"); onOpenChange(false); } catch (x) { toastGagal(x); }
      }}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={simpan.isPending}>Simpan</Button></>}>
      <FormGrid cols={2}>
        <Field label="No. faktur pajak"><Input value={nsfp} onChange={(e) => setNsfp(e.target.value)} placeholder="16–17 digit" /></Field>
        <Field label="Tanggal faktur pajak"><Input type="date" value={tgl} onChange={(e) => setTgl(e.target.value)} /></Field>
      </FormGrid>
    </Modal>
  );
}

function DetailDrawer({ id, onOpenChange }: { id: number | null; onOpenChange: (o: boolean) => void }) {
  const { can, user } = useAuth();
  const confirm = useConfirm();
  const { data: d } = useAkt<Detail>(`/faktur-pemasok/${id}`, undefined, { enabled: Boolean(id) });
  const aksi = useAktAction();
  const [modal, setModal] = useState<"verifikasi" | "fp" | null>(null);
  const tampil = d && d.id === id ? d : null;
  const terverifikasi = tampil && tampil.status_cocok !== "BELUM";
  const jalankan = async (path: string, judul: string, o: { reason?: boolean; danger?: boolean; desc?: string } = {}) => {
    const r = await confirm({ title: judul, description: o.desc, tone: o.danger ? "danger" : undefined, confirmText: "Lanjutkan", reason: o.reason, reasonLabel: o.reason ? "Alasan" : undefined });
    if (!r) return;
    try {
      await aksi.mutateAsync({ path: `/faktur-pemasok/${id}/${path}`, body: o.reason && r !== true ? { alasan: r.reason } : {} });
      toast.success("Tersimpan");
    } catch (x) { toastGagal(x); }
  };
  return (
    <Drawer open={Boolean(id)} onOpenChange={onOpenChange} width="max-w-4xl" title={tampil ? `Faktur ${tampil.no_faktur}` : "Faktur pemasok"} description={tampil ? `${tampil.pemasok_nama} · ${tampil.no_po} → ${tampil.no_penerimaan}` : ""}>
      {!tampil ? <Spinner /> : (
        <div className="space-y-5">
          <DescList cols={3} items={[
            { label: "Status verifikasi", value: <Badge tone={TONE[tampil.status_cocok]}>{LABEL[tampil.status_cocok]}</Badge> },
            { label: "Nilai penerimaan", value: rupiahAkt(tampil.total_grn ?? tampil.total) },
            { label: "Nilai tagihan", value: tampil.total_tagih != null ? rupiahAkt(tampil.total_tagih) : "-" },
            { label: "Penyesuaian dibukukan", value: Number(tampil.penyesuaian) ? `${rupiahAkt(tampil.penyesuaian)}${tampil.no_jurnal_selisih ? ` · ${tampil.no_jurnal_selisih}` : ""}` : "-" },
            { label: "Tgl faktur / jatuh tempo", value: `${tanggalSingkat(tampil.tanggal_faktur)} / ${tanggalSingkat(tampil.jatuh_tempo)}` },
            { label: "Utang", value: tampil.no_hutang ? `${tampil.no_hutang} · sisa ${rupiahAkt(tampil.hutang_sisa)}` : "belum terbentuk" },
            { label: "Faktur pajak", value: tampil.no_faktur_pajak ? `${fmtNsfp(tampil.no_faktur_pajak)} · ${tanggalSingkat(tampil.tgl_faktur_pajak)}` : "-" },
            { label: "PPN", value: Number(tampil.ppn_dikreditkan) ? "dikreditkan (PPN Masukan)" : "masuk harga perolehan" },
          ]} />
          {tampil.status_cocok === "SELISIH" && <Alert tone="warning">Temuan: {(tampil.ringkasan_cocok ?? []).join("; ") || "-"}. Diverifikasi {tampil.diverifikasi_nama ?? "-"} — menunggu persetujuan pengguna lain berizin persetujuan akuntansi.</Alert>}
          {tampil.catatan_cocok && <Alert tone="info">{tampil.catatan_cocok}</Alert>}
          {tampil.pengaturan.wajib_cocok_sebelum_bayar && !["COCOK", "DISETUJUI"].includes(tampil.status_cocok) && <Alert tone="info">Utang faktur ini belum bisa dibayar sampai fakturnya cocok / selisihnya disetujui.</Alert>}
          <table className="w-full text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted">
              <tr><th className="py-2 text-left">Barang</th><th className="pl-3 text-right">PO</th><th className="pl-3 text-right">Diterima</th><th className="pl-3 text-right">Retur</th><th className="pl-3 text-right">Harga PO</th><th className="pl-3 text-right">Ditagih</th><th className="pl-3 text-right">Harga tagih</th><th className="pl-3 text-left">Temuan</th></tr>
            </thead>
            <tbody>{tampil.items.map((i) => (
              <tr key={i.penerimaan_item_id} className="border-b border-border/60">
                <td className="py-1.5"><p>{i.nama}</p><p className="text-xs text-muted">{i.kode}{i.no_batch !== "-" ? ` · batch ${i.no_batch}` : ""}</p></td>
                <td className="pl-3 text-right tabular">{angka(i.qty_po)}</td>
                <td className="whitespace-nowrap pl-3 text-right tabular">{angka(i.qty_terima)} {i.satuan}</td>
                <td className="pl-3 text-right tabular">{Number(i.qty_retur) ? angka(i.qty_retur) : "-"}</td>
                <td className="whitespace-nowrap pl-3 text-right tabular">{rupiahAkt(i.harga_po)}</td>
                <td className="pl-3 text-right tabular">{i.qty_tagih != null ? angka(i.qty_tagih) : "-"}</td>
                <td className="whitespace-nowrap pl-3 text-right tabular">{i.harga_tagih != null ? rupiahAkt(i.harga_tagih) : "-"}</td>
                <td className="pl-3 text-xs text-muted">{i.temuan ?? (i.qty_tagih != null ? "sesuai" : "")}</td>
              </tr>
            ))}</tbody>
          </table>
          {tampil.retur.length > 0 && <p className="text-sm text-muted">Retur: {tampil.retur.map((r) => `${r.no_retur} (${rupiahAkt(r.total)})`).join(", ")} — mengurangi utang lewat nota retur, tidak memengaruhi pencocokan tagihan.</p>}
          <div className="flex flex-wrap gap-2">
            {tampil.status_cocok === "BELUM" && can("hutang.kelola") && <Button icon={<FileCheck2 />} disabled={!tampil.no_hutang} onClick={() => setModal("verifikasi")}>Verifikasi tagihan</Button>}
            {tampil.status_cocok === "SELISIH" && can("akuntansi.setujui") && Number(tampil.diverifikasi_oleh) !== Number(user?.id) && (
              <Button icon={<CheckCircle2 />} loading={aksi.isPending} onClick={() => jalankan("setujui", "Setujui selisih tagihan?", { desc: `Nilai utang menjadi ${rupiahAkt(tampil.total_tagih)} (${Number(tampil.total_tagih) - Number(tampil.total) > 0 ? "+" : ""}${rupiahAkt(Number(tampil.total_tagih) - Number(tampil.total))}) dan selisihnya dijurnal ke Selisih Harga Pembelian.${tampil.items.some((i) => i.qty_tagih != null && Number(i.qty_tagih) < Number(i.qty_terima)) ? " Barang yang ditagih kurang dari yang diterima dianggap tidak ditagih — bila pemasok menagih susulan, catat sebagai utang manual ke akun Selisih Harga Pembelian." : ""}` })}>Setujui selisih</Button>
            )}
            {can("hutang.kelola") && <Button variant="ghost" icon={<Receipt />} onClick={() => setModal("fp")}>Faktur pajak</Button>}
            {terverifikasi && (can("hutang.kelola") || can("akuntansi.setujui")) && (
              <Button variant="danger-ghost" icon={<Ban />} onClick={() => jalankan("batal", "Batalkan verifikasi?", { reason: true, danger: true, desc: tampil.no_jurnal_selisih ? `Jurnal ${tampil.no_jurnal_selisih} dibalik dan nilai utang kembali ke nilai penerimaan.` : "Faktur kembali ke status belum diverifikasi." })}>Batalkan verifikasi</Button>
            )}
          </div>
          <VerifikasiModal d={tampil} open={modal === "verifikasi"} onOpenChange={(o) => setModal(o ? "verifikasi" : null)} />
          <FakturPajakModal d={tampil} open={modal === "fp"} onOpenChange={(o) => setModal(o ? "fp" : null)} />
        </div>
      )}
    </Drawer>
  );
}

function DaftarFaktur() {
  const [s, setS] = useUrlState({ status_cocok: "BELUM,SELISIH", q: "", belum_lunas: "1", page: "1" });
  const { data, isLoading, error, refetch } = useAktList<Faktur, Meta>("/faktur-pemasok", { status_cocok: s.status_cocok || undefined, q: s.q, belum_lunas: s.belum_lunas || undefined, page: s.page, limit: 30 });
  const [detail, setDetail] = useState<number | null>(null);
  const rekap = (st: StatusCocok) => data?.meta.rekap.find((r) => r.status_cocok === st);
  const set = data?.meta.pengaturan;
  const columns: Column<Faktur>[] = [
    { key: "no", header: "Faktur", cell: (r) => <div><p className="whitespace-nowrap font-semibold">{r.no_faktur}</p><p className="text-xs text-muted">{tanggalSingkat(r.tanggal_faktur)}{r.no_faktur_pajak ? " · FP ✓" : ""}</p></div> },
    { key: "pemasok", header: "Pemasok", cell: (r) => r.pemasok_nama },
    { key: "ref", header: "PO / penerimaan", cell: (r) => <div className="text-sm"><p className="whitespace-nowrap">{r.no_po}</p><p className="whitespace-nowrap text-xs text-muted">{r.no_penerimaan} · {tanggalSingkat(r.tanggal_terima)}</p></div> },
    { key: "grn", header: "Nilai penerimaan", align: "right", cell: (r) => <span className="tabular">{rupiahAkt(r.total_grn ?? r.total)}</span> },
    { key: "tagih", header: "Tagihan", align: "right", cell: (r) => r.total_tagih != null ? <div className="text-right"><p className="tabular">{rupiahAkt(r.total_tagih)}</p>{Number(r.total_tagih) !== Number(r.total_grn ?? r.total) && <p className="text-xs text-warning tabular">{Number(r.total_tagih) > Number(r.total_grn) ? "+" : ""}{rupiahAkt(Number(r.total_tagih) - Number(r.total_grn ?? r.total))}</p>}</div> : <span className="text-muted">-</span> },
    { key: "sisa", header: "Sisa utang", align: "right", cell: (r) => <div className="text-right"><p className="tabular">{r.sisa_hutang != null ? rupiahAkt(r.sisa_hutang) : "-"}</p><p className={`text-xs ${r.hari_ke_jatuh_tempo < 0 && r.status !== "LUNAS" ? "text-danger" : "text-muted"}`}>{r.status === "LUNAS" ? "lunas" : `JT ${tanggalSingkat(r.jatuh_tempo)}`}</p></div> },
    { key: "status", header: "Verifikasi", cell: (r) => <Badge tone={TONE[r.status_cocok]}>{r.status_cocok === "SELISIH" ? "selisih" : LABEL[r.status_cocok].toLowerCase()}</Badge> },
  ];
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        {(["BELUM", "SELISIH", "COCOK", "DISETUJUI"] as StatusCocok[]).map((st) => (
          <button key={st} type="button" onClick={() => setS({ status_cocok: st, page: "1" })} className={`rounded-xl border p-3 text-left transition ${s.status_cocok === st ? "border-primary bg-primary/5" : "border-border hover:bg-surface-2"}`}>
            <p className="text-xs text-muted">{LABEL[st]} (belum lunas)</p>
            <p className="text-lg font-semibold tabular">{rekap(st)?.n ?? 0}</p>
            <p className="text-xs text-muted tabular">{rupiahAkt(rekap(st)?.sisa ?? 0)}</p>
          </button>
        ))}
      </div>
      {set && <p className="mb-3 text-xs text-muted">Toleransi harga {angka(set.toleransi_harga_persen)}% per baris · pembulatan PPN {rupiahAkt(set.toleransi_rupiah)} · {set.wajib_cocok_sebelum_bayar ? "utang baru bisa dibayar setelah faktur cocok" : "pembayaran tidak menunggu verifikasi"} · PPN {set.ppn_masukan_dikreditkan ? "dikreditkan" : "masuk harga perolehan"} (ubah di Master Akuntansi → Pengaturan)</p>}
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Select className="w-60" value={s.status_cocok} onChange={(e) => setS({ status_cocok: e.target.value, page: "1" })} options={[{ value: "BELUM,SELISIH", label: "Perlu tindakan" }, { value: "", label: "Semua status" }, ...(["BELUM", "SELISIH", "COCOK", "DISETUJUI"] as StatusCocok[]).map((v) => ({ value: v, label: LABEL[v] }))]} />
          <SearchInput value={s.q} onChange={(q) => setS({ q, page: "1" })} placeholder="No. faktur / pemasok / PO / penerimaan / faktur pajak" />
          <Switch checked={s.belum_lunas === "1"} onChange={(v) => setS({ belum_lunas: v ? "1" : "", page: "1" })} label="Hanya belum lunas" />
        </div>
        <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} onRowClick={(r) => setDetail(r.id)} empty={<p className="py-8 text-center text-sm text-muted">Tidak ada faktur.</p>} />
        <Pagination meta={data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border" />
      </Card>
      <DetailDrawer id={detail} onOpenChange={(o) => !o && setDetail(null)} />
    </>
  );
}

type BarisPpn = { id: number; no_faktur: string; tanggal_faktur: string; no_faktur_pajak: string | null; tgl_faktur_pajak: string | null; tanggal_masa: string; dpp: number; ppn: number; ppn_retur: number; status_cocok: StatusCocok; no_penerimaan: string; ppn_dikreditkan: number; pemasok_nama: string; npwp: string | null };
type MetaPpn = { dari: string; sampai: string; total_dpp: number; total_ppn: number; ppn_dikreditkan: number; ppn_retur_dikreditkan: number; ppn_dikapitalisasi: number; tanpa_faktur_pajak: number; pengaturan: Pengaturan };

function LaporanPpn() {
  const awal = `${toInputDate().slice(0, 8)}01`;
  const [s, setS] = useUrlState({ dari: awal, sampai: toInputDate() });
  const list = useAktList<BarisPpn, MetaPpn>("/faktur-pemasok/ppn-masukan", { dari: s.dari, sampai: s.sampai });
  const rows = list.data?.data ?? [];
  const m = list.data?.meta;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Dari"><Input type="date" value={s.dari} onChange={(e) => setS({ dari: e.target.value })} /></Field>
        <Field label="Sampai"><Input type="date" value={s.sampai} onChange={(e) => setS({ sampai: e.target.value })} /></Field>
        <ExportMenu filename={`ppn-masukan-${s.dari}-${s.sampai}`} disabled={!rows.length} sheets={() => [{
          name: "PPN Masukan", title: "Daftar PPN Masukan", subtitle: `${s.dari} s.d. ${s.sampai}`,
          columns: [{ header: "Tgl masa", key: "tanggal_masa", format: "date" }, { header: "Pemasok", key: "pemasok_nama", width: 32 }, { header: "NPWP", key: "npwp" }, { header: "No. faktur pajak", key: "no_faktur_pajak" }, { header: "Tgl faktur pajak", key: "tgl_faktur_pajak", format: "date" }, { header: "No. faktur", key: "no_faktur" }, { header: "DPP", key: "dpp", format: "rupiah" }, { header: "PPN", key: "ppn", format: "rupiah" }, { header: "PPN retur", key: "ppn_retur", format: "rupiah" }, { header: "Perlakuan", key: "perlakuan" }],
          rows: rows.map((r) => ({ ...r, perlakuan: Number(r.ppn_dikreditkan) ? "Dikreditkan" : "Dikapitalisasi" })),
        }]} />
      </div>
      {m && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Card><p className="text-xs text-muted">DPP pembelian</p><p className="text-lg font-semibold tabular">{rupiahAkt(m.total_dpp)}</p></Card>
          <Card><p className="text-xs text-muted">PPN dikreditkan (bersih retur)</p><p className="text-lg font-semibold tabular">{rupiahAkt(Number(m.ppn_dikreditkan) - Number(m.ppn_retur_dikreditkan))}</p></Card>
          <Card><p className="text-xs text-muted">PPN masuk harga perolehan</p><p className="text-lg font-semibold tabular">{rupiahAkt(m.ppn_dikapitalisasi)}</p></Card>
          <Card><p className="text-xs text-muted">Dikreditkan tanpa faktur pajak</p><p className={`text-lg font-semibold tabular ${m.tanpa_faktur_pajak ? "text-warning" : ""}`}>{m.tanpa_faktur_pajak}</p></Card>
        </div>
      )}
      {m && !m.pengaturan.ppn_masukan_dikreditkan && <Alert tone="info">PPN pembelian saat ini masuk harga perolehan persediaan (RS tidak mengkreditkan PPN masukan). Daftar ini tetap berguna sebagai rekap faktur pajak pemasok.</Alert>}
      <Card padded={false}>
        {list.isLoading && !rows.length ? <Spinner /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="px-4 py-2 text-left">Masa</th><th className="pl-3 text-left">Pemasok / NPWP</th><th className="pl-3 text-left">Faktur pajak</th><th className="pl-3 text-left">Faktur</th><th className="pl-3 text-right">DPP</th><th className="pl-3 text-right">PPN</th><th className="pl-3 text-right">PPN retur</th><th className="px-4 text-left">Perlakuan</th></tr></thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={8} className="py-8 text-center text-muted">Tidak ada pembelian ber-PPN pada rentang ini.</td></tr>}
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-border/60">
                    <td className="whitespace-nowrap px-4 py-1.5">{tanggalSingkat(r.tanggal_masa)}</td>
                    <td className="pl-3"><p>{r.pemasok_nama}</p><p className="text-xs text-muted">{r.npwp ?? "NPWP belum diisi"}</p></td>
                    <td className="whitespace-nowrap pl-3">{r.no_faktur_pajak ? <><p className="tabular">{fmtNsfp(r.no_faktur_pajak)}</p><p className="text-xs text-muted">{tanggalSingkat(r.tgl_faktur_pajak)}</p></> : <span className={Number(r.ppn_dikreditkan) ? "text-warning" : "text-muted"}>belum ada</span>}</td>
                    <td className="whitespace-nowrap pl-3"><p>{r.no_faktur}</p><p className="text-xs text-muted">{r.no_penerimaan}</p></td>
                    <td className="whitespace-nowrap pl-3 text-right tabular">{rupiahAkt(r.dpp)}</td>
                    <td className="whitespace-nowrap pl-3 text-right tabular">{rupiahAkt(r.ppn)}</td>
                    <td className="whitespace-nowrap pl-3 text-right tabular">{Number(r.ppn_retur) ? rupiahAkt(r.ppn_retur) : "-"}</td>
                    <td className="px-4">{Number(r.ppn_dikreditkan) ? <Badge tone="info">dikreditkan</Badge> : <Badge tone="neutral">dikapitalisasi</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

export function FakturPemasokPage() {
  const [s, setS] = useUrlState({ tab: "verifikasi" });
  return (
    <>
      <PageHeader title="Verifikasi Faktur Pemasok" description="Cocokkan tagihan pemasok dengan PO dan barang yang benar-benar diterima sebelum utang dibayar. Selisih di luar toleransi wajib disetujui pengguna lain; PPN masukan direkap per masa." />
      <Tabs value={s.tab} onValueChange={(tab) => setS({ tab })} items={[{ value: "verifikasi", label: "Verifikasi 3 arah" }, { value: "ppn", label: "PPN masukan" }]} className="mb-4" />
      {s.tab === "ppn" ? <LaporanPpn /> : <DaftarFaktur />}
    </>
  );
}
