"use client";

/**
 * PIUTANG — daftar & kartu piutang, umur piutang per penjamin (grafik + tabel),
 * penerimaan pembayaran penjamin (alokasi ke banyak tagihan), dan CKPN.
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { BadgeDollarSign, Eraser, HandCoins, ShieldAlert } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggalSingkat, toInputDate } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Drawer, Modal } from "@/components/ui/modal";
import { Badge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { Alert, Spinner } from "@/components/ui/feedback";
import { useAkt, useAktList, useAktMutation } from "./api";
import { ExportPrint, parseRupiah, RekeningSelect, Rp, rupiahAkt } from "./components";
import { AgingChart } from "./charts-lazy";
import { bolehDihapus, FormPenghapusan, PenghapusanPanel, RiwayatPenghapusan } from "./piutang-hapus";

type Piutang = {
  id: number; tagihan_id: number | null; no_tagihan: string | null; porsi: "PASIEN" | "PENJAMIN" | "LAIN"; penjamin_id: number | null; penjamin_nama: string | null;
  pasien_nama: string | null; no_rm: string | null; akun_kode: string; akun_nama: string; tanggal: string; jatuh_tempo: string | null;
  nominal: number; terbayar: number; dihapus: number; sisa: number; status: string; status_klaim: string | null; umur_hari: number;
};
type Umur = { per: string; buckets: { key: string; label: string }[]; rows: Record<string, number | string>[]; total: Record<string, number> };
type Ckpn = { per: string; baris: { key: string; label: string; sisa: number; persen: number; cadangan: number }[]; target: number; saldo_cadangan: number; penyesuaian: number };

const KLAIM: Record<string, { label: string; tone: "neutral" | "info" | "warning" | "danger" | "success" }> = {
  BELUM_DIAJUKAN: { label: "Belum diajukan", tone: "neutral" },
  DIAJUKAN: { label: "Diajukan", tone: "info" },
  PENDING: { label: "Pending", tone: "warning" },
  DISPUTE: { label: "Dispute", tone: "danger" },
  DIBAYAR: { label: "Dibayar", tone: "success" },
  TIDAK_LAYAK: { label: "Tidak layak", tone: "danger" },
};

function DaftarPiutang() {
  const [s, setS] = useUrlState({ status: "TERBUKA", porsi: "", penjamin: "", klaim: "", q: "", page: "1" });
  const { data, isLoading, error, refetch } = useAktList<Piutang, { total_sisa: number }>("/piutang", { status: s.status, porsi: s.porsi, penjamin_id: s.penjamin, status_klaim: s.klaim, q: s.q, page: s.page, limit: 30 });
  const [kartu, setKartu] = useState<number | null>(null);
  const columns: Column<Piutang>[] = [
    { key: "tgl", header: "Tanggal", cell: (p) => tanggalSingkat(p.tanggal) },
    { key: "tagihan", header: "Tagihan / pasien", cell: (p) => (<div><p className="tabular font-semibold">{p.no_tagihan ?? "-"}</p><p className="text-xs text-muted">{p.pasien_nama ?? "-"} {p.no_rm ? `· RM ${p.no_rm}` : ""}</p></div>) },
    { key: "porsi", header: "Porsi", cell: (p) => (p.porsi === "PASIEN" ? <Badge>Pasien</Badge> : <div><p className="text-sm">{p.penjamin_nama}</p>{p.status_klaim && <Badge tone={KLAIM[p.status_klaim]?.tone}>{KLAIM[p.status_klaim]?.label}</Badge>}</div>) },
    { key: "umur", header: "Umur", align: "right", cell: (p) => <span className={p.umur_hari > 90 ? "font-semibold text-danger" : ""}>{p.umur_hari} hr</span> },
    { key: "nominal", header: "Nominal", align: "right", hideOnMobile: true, cell: (p) => <Rp v={p.nominal} /> },
    { key: "sisa", header: "Sisa", align: "right", cell: (p) => <Rp v={p.sisa} bold /> },
  ];
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <Select className="w-36" value={s.status} onChange={(e) => setS({ status: e.target.value, page: "1" })} options={[{ value: "TERBUKA", label: "Terbuka" }, { value: "LUNAS", label: "Lunas" }, { value: "SEMUA", label: "Semua" }]} />
        <Select className="w-36" value={s.porsi} onChange={(e) => setS({ porsi: e.target.value, page: "1" })} options={[{ value: "", label: "Semua porsi" }, { value: "PASIEN", label: "Pasien" }, { value: "PENJAMIN", label: "Penjamin" }]} />
        <div className="w-56"><Combobox<number> endpoint="/master/penjamin/options" value={s.penjamin ? Number(s.penjamin) : null} onChange={(v) => setS({ penjamin: v ? String(v) : "", page: "1" })} placeholder="Semua penjamin" /></div>
        <Select className="w-44" value={s.klaim} onChange={(e) => setS({ klaim: e.target.value, page: "1" })} options={[{ value: "", label: "Semua status klaim" }, ...Object.entries(KLAIM).map(([value, v]) => ({ value, label: v.label }))]} />
        <SearchInput value={s.q} onChange={(q) => setS({ q, page: "1" })} placeholder="No. tagihan / pasien / RM" />
        <span className="ml-auto text-sm text-muted">Total sisa: <Rp v={data?.meta.total_sisa ?? 0} bold /></span>
      </div>
      <DataTable columns={columns} rows={data?.data} rowKey={(p) => p.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} onRowClick={(p) => setKartu(p.id)} />
      <Pagination meta={data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border" />
      <KartuPiutang id={kartu} onOpenChange={(o) => !o && setKartu(null)} />
    </Card>
  );
}

function KartuPiutang({ id, onOpenChange }: { id: number | null; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const [hapus, setHapus] = useState(false);
  const { data: p } = useAkt<Piutang & { pembayaran: { id: number; tanggal: string; jumlah: number; referensi: string | null; no_jurnal: string | null; batal: number }[] }>(`/piutang/${id}`, undefined, { enabled: Boolean(id) });
  return (
    <Drawer open={Boolean(id)} onOpenChange={onOpenChange} title={`Kartu piutang ${p?.no_tagihan ?? ""}`} description={p ? `${p.porsi === "PASIEN" ? "Porsi pasien" : p.penjamin_nama} · ${p.akun_kode} ${p.akun_nama}` : ""}>
      {!p ? <Spinner /> : (
        <div className="space-y-5">
          <DescList cols={3} items={[
            { label: "Tanggal", value: tanggalSingkat(p.tanggal) }, { label: "Jatuh tempo", value: tanggalSingkat(p.jatuh_tempo) }, { label: "Status", value: p.status },
            { label: "Nominal", value: <Rp v={p.nominal} /> }, { label: "Terbayar", value: <Rp v={p.terbayar} /> }, { label: "Dihapus / selisih", value: <Rp v={p.dihapus} /> },
            { label: "Sisa", value: <Rp v={p.sisa} bold /> }, { label: "Pasien", value: p.pasien_nama }, { label: "Status klaim", value: p.status_klaim ? KLAIM[p.status_klaim]?.label : "-" },
          ]} />
          {can("piutang.hapus") && bolehDihapus(p) && (
            <div className="flex justify-end">
              <Button variant="secondary" size="sm" icon={<Eraser />} onClick={() => setHapus(true)}>Hapus / potong piutang</Button>
            </div>
          )}
          {hapus && <FormPenghapusan piutang={p} open={hapus} onOpenChange={setHapus} />}
          <RiwayatPenghapusan piutangId={p.id} />
          <table className="w-full text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">Tanggal</th><th className="text-left">Referensi</th><th className="text-left">Jurnal</th><th className="text-right">Jumlah</th></tr></thead>
            <tbody>
              {p.pembayaran.length === 0 && <tr><td colSpan={4} className="py-6 text-center text-muted">Belum ada pembayaran</td></tr>}
              {p.pembayaran.map((b) => (
                <tr key={b.id} className={`border-b border-border/60 ${b.batal ? "text-subtle line-through" : ""}`}>
                  <td className="py-1.5">{tanggalSingkat(b.tanggal)}</td><td>{b.referensi ?? "-"}</td><td className="tabular text-xs">{b.no_jurnal}</td><td className="text-right"><Rp v={b.jumlah} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Drawer>
  );
}

function UmurPiutang() {
  const [per, setPer] = useState(toInputDate());
  const { data, isLoading } = useAkt<Umur>("/piutang/umur", { per });
  return (
    <Card>
      <CardHeader title="Umur piutang per penjamin" description="Dikelompokkan berdasarkan umur sejak tanggal piutang. Warna makin gelap = makin lama." icon={<ShieldAlert />}
        actions={<>
          <Input type="date" value={per} onChange={(e) => setPer(e.target.value)} className="w-40" aria-label="Per tanggal" />
          <ExportPrint filename={`umur-piutang-${per}`} disabled={!data} sheets={() => [{ name: "Umur Piutang", title: "Umur Piutang", subtitle: `per ${per}`, columns: [{ header: "Penjamin", key: "penjamin", width: 32 }, ...(data?.buckets ?? []).map((b) => ({ header: b.label, key: b.key, format: "rupiah" as const })), { header: "Total", key: "total", format: "rupiah" }], rows: data?.rows ?? [] }]} />
        </>}
      />
      {isLoading || !data ? <Spinner /> : data.rows.length === 0 ? <p className="py-8 text-center text-sm text-muted">Tidak ada piutang terbuka per tanggal ini.</p> : (
        <>
          <AgingChart rows={data.rows} buckets={data.buckets} />
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <caption className="sr-only">Tabel umur piutang</caption>
              <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">Penjamin</th>{data.buckets.map((b) => <th key={b.key} className="text-right">{b.label}</th>)}<th className="text-right">Total</th></tr></thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={String(r.penjamin)} className="border-b border-border/60"><td className="py-1.5">{r.penjamin}</td>{data.buckets.map((b) => <td key={b.key} className="text-right"><Rp v={Number(r[b.key])} muted /></td>)}<td className="text-right"><Rp v={Number(r.total)} bold /></td></tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-border font-bold"><tr><td className="py-2">Total</td>{data.buckets.map((b) => <td key={b.key} className="text-right"><Rp v={data.total[b.key]} /></td>)}<td className="text-right"><Rp v={data.total.total} /></td></tr></tfoot>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

/** Penerimaan pembayaran piutang (umumnya dari asuransi / perusahaan) dengan alokasi per tagihan. */
function PenerimaanPiutang() {
  const [penjamin, setPenjamin] = useState<number | null>(null);
  const [rekening, setRekening] = useState<number | null>(null);
  const [tanggal, setTanggal] = useState(toInputDate());
  const [referensi, setReferensi] = useState("");
  const [alokasi, setAlokasi] = useState<Record<number, string>>({});
  const [potongan, setPotongan] = useState<Record<number, string>>({});
  const { data } = useAktList<Piutang>("/piutang", { status: "TERBUKA", porsi: "PENJAMIN", penjamin_id: penjamin, limit: 100, sort: "tanggal", dir: "asc" });
  const simpan = useAktMutation<Record<string, unknown>>("post", "/piutang/penerimaan");
  const rows = penjamin ? data?.data ?? [] : [];
  const total = useMemo(() => Object.values(alokasi).reduce((a, v) => a + Math.round((parseRupiah(v) || 0) * 100), 0) / 100, [alokasi]);
  const totalPotongan = useMemo(() => Object.values(potongan).reduce((a, v) => a + Math.round((parseRupiah(v) || 0) * 100), 0) / 100, [potongan]);

  const submit = async () => {
    if ([...Object.values(alokasi), ...Object.values(potongan)].some((v) => v.trim() !== "" && Number.isNaN(parseRupiah(v)))) return toast.error("Ada nominal alokasi / potongan yang tidak valid");
    const pot = (id: string) => (potongan[Number(id)] ? parseRupiah(potongan[Number(id)]) || 0 : 0);
    // Potongan tanpa alokasi uang → harus lewat Penghapusan (penerimaan wajib ada uang masuk per baris).
    const potTanpaBayar = Object.entries(potongan).filter(([id, v]) => parseRupiah(v) > 0 && !(parseRupiah(alokasi[Number(id)] ?? "") > 0));
    if (potTanpaBayar.length) return toast.error("Potongan hanya bisa dicatat bersama uang yang diterima pada tagihan yang sama — gunakan Hapus / potong di kartu piutang");
    const items = Object.entries(alokasi).filter(([, v]) => parseRupiah(v) > 0).map(([id, v]) => ({ piutang_id: Number(id), jumlah: parseRupiah(v), potongan: pot(id) || null }));
    const lebih = items.find((it) => { const p = rows.find((r) => r.id === it.piutang_id); return p && Math.round((it.jumlah + (it.potongan ?? 0)) * 100) > Math.round(p.sisa * 100); });
    if (lebih) return toast.error("Alokasi + potongan melebihi sisa piutang pada salah satu tagihan");
    if (!rekening || !items.length) return toast.error("Pilih rekening & isi minimal satu alokasi");
    try {
      await simpan.mutateAsync({ tanggal, rekening_id: rekening, referensi: referensi || null, alokasi: items });
      toast.success(`Penerimaan ${rupiahAkt(total)}${totalPotongan ? ` + potongan ${rupiahAkt(totalPotongan)}` : ""} dicatat & dijurnal`);
      setAlokasi({});
      setPotongan({});
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Card>
      <CardHeader title="Penerimaan pembayaran piutang penjamin" description="Alokasikan satu transfer dari asuransi/perusahaan ke beberapa tagihan. Selisih yang disepakati tidak dibayar dapat diisi di kolom Potongan (dalam batas tanpa persetujuan). Piutang BPJS dilunasi otomatis lewat modul klaim." icon={<HandCoins />} />
      <FormGrid cols={4}>
        <Field label="Penjamin"><Combobox<number> endpoint="/master/penjamin/options" value={penjamin} onChange={(v) => { setPenjamin(v); setAlokasi({}); setPotongan({}); }} /></Field>
        <Field label="Masuk ke rekening"><RekeningSelect value={rekening} onChange={setRekening} /></Field>
        <Field label="Tanggal terima"><Input type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} /></Field>
        <Field label="No. referensi / bukti transfer"><Input value={referensi} onChange={(e) => setReferensi(e.target.value)} /></Field>
      </FormGrid>
      {penjamin && (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[700px] text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">Tagihan</th><th className="text-left">Pasien</th><th className="text-right">Sisa</th><th className="w-44 text-right">Dialokasikan</th><th className="w-44 text-right" title="Selisih yang disepakati tidak dibayar penjamin (dijurnal ke potongan pendapatan)">Potongan</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-muted">Tidak ada piutang terbuka untuk penjamin ini.</td></tr>}
              {rows.map((p) => (
                <tr key={p.id} className="border-b border-border/60">
                  <td className="py-1.5 tabular">{p.no_tagihan} <span className="text-xs text-muted">{tanggalSingkat(p.tanggal)}</span></td>
                  <td>{p.pasien_nama}</td>
                  <td className="text-right"><Rp v={p.sisa} /></td>
                  <td className="py-1 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <Input inputMode="decimal" className="w-32 text-right tabular" value={alokasi[p.id] ?? ""} onChange={(e) => setAlokasi((a) => ({ ...a, [p.id]: e.target.value }))} />
                      <Button variant="ghost" size="xs" onClick={() => setAlokasi((a) => ({ ...a, [p.id]: String(p.sisa) }))}>Penuh</Button>
                    </div>
                  </td>
                  <td className="py-1 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <Input inputMode="decimal" className="w-28 text-right tabular" aria-label={`Potongan ${p.no_tagihan ?? p.id}`} value={potongan[p.id] ?? ""} onChange={(e) => setPotongan((a) => ({ ...a, [p.id]: e.target.value }))} />
                      <Button
                        variant="ghost"
                        size="xs"
                        title="Potongan = sisa − dialokasikan"
                        disabled={!(parseRupiah(alokasi[p.id] ?? "") > 0)}
                        onClick={() => setPotongan((a) => ({ ...a, [p.id]: String(Math.max(0, Math.round((p.sisa - (parseRupiah(alokasi[p.id] ?? "") || 0)) * 100) / 100)) }))}
                      >
                        Sisa
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-4 flex items-center justify-end gap-4">
            {totalPotongan > 0 && <span className="text-sm text-muted">Potongan: <Rp v={totalPotongan} /></span>}
            <span className="text-sm">Total diterima: <Rp v={total} bold /></span>
            <Button icon={<BadgeDollarSign />} loading={simpan.isPending} disabled={!total || !rekening} onClick={submit}>Simpan penerimaan</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function CkpnPanel() {
  const { can } = useAuth();
  const [per, setPer] = useState(toInputDate(new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0)));
  const { data } = useAkt<Ckpn>("/piutang/ckpn", { per });
  const posting = useAktMutation<{ per: string }>("post", "/piutang/ckpn");
  const [konfirmasi, setKonfirmasi] = useState(false);
  return (
    <Card>
      <CardHeader title="Cadangan kerugian kredit (CKPN)" description="Matriks provisi berdasarkan umur piutang (SAK EP). Persentase diatur di Master Akuntansi → Pengaturan." icon={<ShieldAlert />}
        actions={<Input type="date" value={per} onChange={(e) => setPer(e.target.value)} className="w-40" aria-label="Per tanggal" />} />
      {!data ? <Spinner /> : (
        <>
          <table className="w-full text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">Umur</th><th className="text-right">Sisa piutang</th><th className="text-right">% cadangan</th><th className="text-right">Cadangan</th></tr></thead>
            <tbody>{data.baris.map((b) => <tr key={b.key} className="border-b border-border/60"><td className="py-1.5">{b.label}</td><td className="text-right"><Rp v={b.sisa} /></td><td className="text-right tabular">{angka(b.persen, 2)}%</td><td className="text-right"><Rp v={b.cadangan} /></td></tr>)}</tbody>
          </table>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-surface-2 p-3"><p className="text-xs text-muted">Target cadangan</p><p className="text-lg font-bold"><Rp v={data.target} /></p></div>
            <div className="rounded-xl bg-surface-2 p-3"><p className="text-xs text-muted">Saldo cadangan saat ini</p><p className="text-lg font-bold"><Rp v={data.saldo_cadangan} /></p></div>
            <div className="rounded-xl bg-primary-soft p-3"><p className="text-xs text-muted">Penyesuaian yang dijurnal</p><p className="text-lg font-bold"><Rp v={data.penyesuaian} /></p></div>
          </div>
          {can("piutang.kelola") && (
            <div className="mt-4 flex justify-end">
              <Button disabled={!data.penyesuaian} onClick={() => setKonfirmasi(true)}>Posting penyesuaian CKPN</Button>
            </div>
          )}
        </>
      )}
      <Modal open={konfirmasi} onOpenChange={setKonfirmasi} size="sm" dismissable title="Posting CKPN?" footer={<><Button variant="ghost" onClick={() => setKonfirmasi(false)}>Batal</Button><Button loading={posting.isPending} onClick={async () => {
        try { await posting.mutateAsync({ per }); toast.success("Penyesuaian CKPN diposting"); setKonfirmasi(false); } catch (e) { toastGagal(e); }
      }}>Ya, posting</Button></>}>
        <Alert tone="info">Jurnal penyesuaian {rupiah(data?.penyesuaian ?? 0)} bertanggal {per} akan dibuat (Dr Beban kerugian kredit / Cr Cadangan). Hanya satu kali per bulan.</Alert>
      </Modal>
    </Card>
  );
}

export function PiutangPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState("daftar");
  return (
    <>
      <PageHeader title="Piutang" description="Buku pembantu piutang pasien, asuransi/perusahaan, dan klaim BPJS — terbentuk otomatis saat tagihan difinalkan." />
      <Tabs value={tab} onValueChange={setTab} items={[{ value: "daftar", label: "Daftar piutang" }, { value: "umur", label: "Umur piutang" }, { value: "terima", label: "Penerimaan", hidden: !can("piutang.kelola") }, { value: "hapus", label: "Penghapusan" }, { value: "ckpn", label: "CKPN" }]}>
        <TabPanel value="daftar"><DaftarPiutang /></TabPanel>
        <TabPanel value="umur"><UmurPiutang /></TabPanel>
        <TabPanel value="terima"><PenerimaanPiutang /></TabPanel>
        <TabPanel value="hapus"><PenghapusanPanel /></TabPanel>
        <TabPanel value="ckpn"><CkpnPanel /></TabPanel>
      </Tabs>
    </>
  );
}
