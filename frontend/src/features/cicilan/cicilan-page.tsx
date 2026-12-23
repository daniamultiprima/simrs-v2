"use client";

/**
 * CICILAN / JANJI BAYAR PIUTANG PASIEN (N3-10).
 * Kasir mengajukan jadwal angsuran atas sisa tagihan FINAL → petugas keuangan lain menyetujui →
 * pasien membayar tiap angsuran di KASIR seperti biasa (kuitansi & jurnal pelunasan piutang tidak
 * berubah; alokasi ke angsuran otomatis). Pengingat jatuh tempo lewat notifikasi WA/email pasien.
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { BellRing, CalendarDays, Check, Plus, Printer, Trash2, X } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggalJam, tanggalSingkat, toInputDate } from "@/lib/format";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Drawer, Modal } from "@/components/ui/modal";
import { Combobox } from "@/components/ui/combobox";
import { SearchInput } from "@/components/ui/search-input";
import { TeleponInput, UangInput } from "@/components/ui/standar-input";
import { formatTelepon } from "@/lib/standar";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { JAMINAN, STATUS_ANGSURAN, STATUS_RENCANA, susunJadwal, useAging, useAksiCicilan, useDaftarCicilan, useDetailCicilan, type RencanaRingkas, type StatusRencana } from "./api";

type Opsi = { value: number; label: string; sisa: number; no_tagihan: string; pasien_nama: string | null };

function AjukanModal({ open, onOpenChange, onDibuat }: { open: boolean; onOpenChange: (o: boolean) => void; onDibuat: (id: number) => void }) {
  const awal = () => ({ tagihan: null as Opsi | null, alasan: "", jumlah: 3 as number | "", mulai: toInputDate(), interval: "BULANAN" as "BULANAN" | "DUA_MINGGUAN" | "MINGGUAN", manual: false, jadwal: [] as { jatuh_tempo: string; nominal: number | "" }[], jaminan_jenis: "TIDAK_ADA", jaminan_keterangan: "", penanggung_nama: "", penanggung_hubungan: "", penanggung_hp: "" });
  const [f, setF] = useState(awal);
  const [err, setErr] = useState<Record<string, string>>({});
  const aksi = useAksiCicilan();
  useEffect(() => { if (open) { setF(awal()); setErr({}); } }, [open]);
  const otomatis = useMemo(() => (f.tagihan && f.jumlah !== "" ? susunJadwal(f.tagihan.sisa, Number(f.jumlah), f.mulai, f.interval) : []), [f.tagihan, f.jumlah, f.mulai, f.interval]);
  const jadwal = f.manual ? f.jadwal : otomatis;
  const jumlahJadwal = jadwal.reduce((a, j) => a + (j.nominal === "" ? 0 : Number(j.nominal)), 0);
  const alihManual = (v: boolean) => setF({ ...f, manual: v, jadwal: v ? otomatis.map((j) => ({ jatuh_tempo: j.jatuh_tempo, nominal: j.nominal })) : [] });
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!f.tagihan) e.tagihan_id = "Pilih tagihan";
    if (!f.alasan.trim()) e.alasan = "Wajib diisi";
    if (!f.manual && (f.jumlah === "" || f.jumlah < 1 || f.jumlah > 36)) e.jumlah_angsuran = "1–36";
    if (f.manual && (!jadwal.length || jumlahJadwal !== f.tagihan?.sisa)) e.angsuran = `Jumlah angsuran harus sama dengan sisa ${rupiah(f.tagihan?.sisa ?? 0)}`;
    if (f.jaminan_jenis !== "TIDAK_ADA" && !f.jaminan_keterangan.trim()) e.jaminan_keterangan = "Wajib diisi untuk jaminan";
    setErr(e);
    if (Object.keys(e).length) return;
    const body = {
      tagihan_id: f.tagihan!.value, alasan: f.alasan.trim(),
      ...(f.manual ? { angsuran: f.jadwal.map((j) => ({ jatuh_tempo: j.jatuh_tempo, nominal: Number(j.nominal) })) } : { jumlah_angsuran: Number(f.jumlah), mulai: f.mulai, interval: f.interval }),
      jaminan_jenis: f.jaminan_jenis, jaminan_keterangan: f.jaminan_keterangan || null,
      penanggung_nama: f.penanggung_nama || null, penanggung_hubungan: f.penanggung_hubungan || null, penanggung_hp: f.penanggung_hp || null,
    };
    try {
      const r = await aksi.mutateAsync({ path: "/cicilan", body });
      toast.success(`Rencana ${r.no_rencana} diajukan — menunggu persetujuan keuangan`);
      onOpenChange(false);
      onDibuat(r.id);
    } catch (er) { toastGagal(er, { setFields: setErr }); }
  };
  return (
    <Modal open={open} onOpenChange={onOpenChange} size="lg" title="Ajukan cicilan piutang pasien" description="Atas SISA tagihan FINAL. Pembayaran angsuran tetap melalui kasir (kuitansi & jurnal seperti biasa)."
      onSubmit={simpan}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Ajukan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Tagihan" required error={err.tagihan_id} className="sm:col-span-2">
          <Combobox<number> endpoint="/cicilan/kandidat" value={f.tagihan?.value ?? null} onChange={(_, o) => setF({ ...f, tagihan: (o as unknown as Opsi) ?? null })} invalid={!!err.tagihan_id} placeholder="Cari no. tagihan / nama / No. RM" />
        </Field>
        {f.tagihan && <p className="text-sm sm:col-span-2">Sisa yang dijadwalkan: <b className="tabular">{rupiah(f.tagihan.sisa)}</b></p>}
        <Field label="Alasan mengangsur" required error={err.alasan} className="sm:col-span-2"><Input value={f.alasan} maxLength={255} onChange={(e) => setF({ ...f, alasan: e.target.value })} placeholder="Mis. keluarga belum mampu melunasi saat pulang" /></Field>
        <div className="sm:col-span-2"><Switch checked={f.manual} onChange={alihManual} label="Susun jadwal manual (nominal & tanggal per angsuran)" /></div>
        {!f.manual ? (
          <>
            <Field label="Jumlah angsuran" required error={err.jumlah_angsuran}><Input type="number" min={1} max={36} value={f.jumlah} onChange={(e) => setF({ ...f, jumlah: e.target.value === "" ? "" : Math.round(Number(e.target.value)) })} /></Field>
            <Field label="Mulai (angsuran ke-1)" error={err.mulai}><Input type="date" value={f.mulai} min={toInputDate()} onChange={(e) => setF({ ...f, mulai: e.target.value })} /></Field>
            <Field label="Interval"><Select value={f.interval} onChange={(e) => setF({ ...f, interval: e.target.value as typeof f.interval })} options={[{ value: "BULANAN", label: "Bulanan" }, { value: "DUA_MINGGUAN", label: "Dua mingguan" }, { value: "MINGGUAN", label: "Mingguan" }]} /></Field>
          </>
        ) : null}
        <div className="sm:col-span-2">
          {err.angsuran && <Alert tone="danger" className="mb-2">{err.angsuran}</Alert>}
          {jadwal.length > 0 && (
            <table className="w-full text-sm">
              <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-1 text-left">Ke</th><th className="text-left">Jatuh tempo</th><th className="text-right">Nominal</th>{f.manual && <th />}</tr></thead>
              <tbody>
                {jadwal.map((j, i) => (
                  <tr key={i} className="border-b border-border/60">
                    <td className="py-1">{i + 1}</td>
                    <td>{f.manual ? <Input type="date" value={j.jatuh_tempo} onChange={(e) => setF({ ...f, jadwal: f.jadwal.map((x, k) => (k === i ? { ...x, jatuh_tempo: e.target.value } : x)) })} /> : tanggalSingkat(j.jatuh_tempo)}</td>
                    <td className="text-right">{f.manual ? <UangInput value={j.nominal} onChange={(v) => setF({ ...f, jadwal: f.jadwal.map((x, k) => (k === i ? { ...x, nominal: v } : x)) })} /> : <span className="tabular">{rupiah(Number(j.nominal))}</span>}</td>
                    {f.manual && <td className="text-right"><Button size="icon-sm" variant="ghost" aria-label="Hapus baris" disabled={f.jadwal.length <= 1} onClick={() => setF({ ...f, jadwal: f.jadwal.filter((_, k) => k !== i) })}><Trash2 /></Button></td>}
                  </tr>
                ))}
              </tbody>
              <tfoot><tr className="font-semibold"><td className="py-1" colSpan={2}>Jumlah</td><td className={`tabular text-right ${f.tagihan && jumlahJadwal !== f.tagihan.sisa ? "text-danger" : ""}`}>{rupiah(jumlahJadwal)}</td>{f.manual && <td />}</tr></tfoot>
            </table>
          )}
          {f.manual && f.jadwal.length < 36 && <Button size="sm" variant="ghost" icon={<Plus />} onClick={() => setF({ ...f, jadwal: [...f.jadwal, { jatuh_tempo: toInputDate(), nominal: "" }] })}>Tambah baris</Button>}
        </div>
        <Field label="Jaminan"><Select value={f.jaminan_jenis} onChange={(e) => setF({ ...f, jaminan_jenis: e.target.value })} options={JAMINAN} /></Field>
        <Field label="Keterangan jaminan" error={err.jaminan_keterangan} required={f.jaminan_jenis !== "TIDAK_ADA"}><Input value={f.jaminan_keterangan} maxLength={255} onChange={(e) => setF({ ...f, jaminan_keterangan: e.target.value })} placeholder="Mis. No. BPKB / fotokopi KTP penanggung" /></Field>
        <Field label="Nama penanggung"><Input value={f.penanggung_nama} maxLength={150} onChange={(e) => setF({ ...f, penanggung_nama: e.target.value })} /></Field>
        <Field label="Hubungan"><Input value={f.penanggung_hubungan} maxLength={60} onChange={(e) => setF({ ...f, penanggung_hubungan: e.target.value })} /></Field>
        <Field label="No. HP penanggung" error={err.penanggung_hp}><TeleponInput value={f.penanggung_hp} onChange={(v) => setF({ ...f, penanggung_hp: v })} /></Field>
      </FormGrid>
    </Modal>
  );
}

function DetailRencana({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { can, user } = useAuth();
  const { data: r, isLoading, error, refetch } = useDetailCicilan(id);
  const aksi = useAksiCicilan();
  const [catatan, setCatatan] = useState("");
  useEffect(() => setCatatan(""), [id]);
  const jalankan = async (path: string, body: unknown, pesan: string) => {
    try { await aksi.mutateAsync({ path, body }); toast.success(pesan); setCatatan(""); } catch (e) { toastGagal(e); }
  };
  const pengaju = r && user && r.diajukan_by === user.id && !user.izin.includes("*");
  return (
    <Drawer open={Boolean(id)} onOpenChange={(o) => !o && onClose()} title={r ? `Cicilan ${r.no_rencana}` : "Cicilan"} description={r ? `${r.pasien_nama ?? "-"} · ${r.no_tagihan}` : undefined}
      footer={r && <Button variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/cicilan/${r.id}`, "_blank", "noopener")}>Cetak surat pernyataan & jadwal</Button>}>
      {error ? <ErrorState message={errorMessage(error)} onRetry={refetch} /> : isLoading || !r ? <Spinner /> : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2"><Badge tone={STATUS_RENCANA[r.status].tone} dot>{STATUS_RENCANA[r.status].label}</Badge>{r.angsuran_lewat > 0 && <Badge tone="danger">{r.angsuran_lewat} angsuran lewat tempo</Badge>}</div>
          {r.selisih_tagihan && <Alert tone="warning">Sisa tagihan di kasir ({rupiah(r.sisa_tagihan)}) berbeda dengan sisa jadwal ({rupiah(r.sisa)}) — periksa perubahan tagihan / pembayaran.</Alert>}
          <DescList cols={2} items={[
            { label: "Total dijadwalkan", value: rupiah(r.total) },
            { label: "Terbayar / sisa", value: `${rupiah(r.terbayar)} / ${rupiah(r.sisa)}` },
            { label: "Alasan", value: r.alasan },
            { label: "Jaminan", value: `${JAMINAN.find((j) => j.value === r.jaminan_jenis)?.label ?? r.jaminan_jenis}${r.jaminan_keterangan ? ` — ${r.jaminan_keterangan}` : ""}` },
            { label: "Penanggung", value: r.penanggung_nama ? `${r.penanggung_nama}${r.penanggung_hubungan ? ` (${r.penanggung_hubungan})` : ""}${r.penanggung_hp ? ` · ${formatTelepon(r.penanggung_hp) || r.penanggung_hp}` : ""}` : "-" },
            { label: "Diajukan", value: `${r.diajukan_nama ?? "-"} · ${tanggalJam(r.diajukan_at)}` },
            { label: "Keputusan", value: r.diputuskan_nama ? `${r.diputuskan_nama} · ${tanggalJam(r.diputuskan_at)}${r.catatan_keputusan ? ` — ${r.catatan_keputusan}` : ""}` : "-" },
            ...(r.alasan_batal ? [{ label: "Alasan batal", value: r.alasan_batal }] : []),
          ]} />
          <table className="w-full text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-1 text-left">Ke</th><th className="text-left">Jatuh tempo</th><th className="text-right">Nominal</th><th className="text-right">Terbayar</th><th className="text-right">Status</th></tr></thead>
            <tbody>{r.angsuran.map((a) => {
              const lewat = a.status !== "LUNAS" && a.jatuh_tempo < toInputDate();
              return <tr key={a.id} className="border-b border-border/60"><td className="py-1">{a.ke}</td><td className={lewat ? "font-semibold text-danger" : ""}>{tanggalSingkat(a.jatuh_tempo)}</td><td className="tabular text-right">{rupiah(a.nominal)}</td><td className="tabular text-right">{rupiah(a.terbayar)}</td><td className="text-right"><Badge tone={STATUS_ANGSURAN[a.status].tone}>{STATUS_ANGSURAN[a.status].label}</Badge></td></tr>;
            })}</tbody>
          </table>
          {r.pembayaran.length > 0 && (
            <div>
              <p className="mb-1 text-sm font-semibold">Pembayaran di kasir sejak rencana dibuat</p>
              <ul className="space-y-1 text-sm">{r.pembayaran.map((b) => <li key={b.id} className="flex justify-between gap-2"><span>{b.no_kwitansi} · {b.metode} · {tanggalJam(b.waktu)}{b.dibatalkan_at && <Badge tone="neutral" className="ml-2">dibatalkan</Badge>}</span><span className="tabular">{rupiah(b.jumlah)}</span></li>)}</ul>
            </div>
          )}
          {r.status === "DIAJUKAN" && can("cicilan.setujui") && (
            <Card>
              <CardHeader title="Keputusan" description={pengaju ? "Anda pengaju rencana ini — persetujuan harus oleh petugas lain." : "Pastikan jaminan & identitas penanggung sudah diperiksa."} />
              <Field label="Catatan (wajib bila ditolak)"><Textarea rows={2} value={catatan} maxLength={255} onChange={(e) => setCatatan(e.target.value)} /></Field>
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                <Button variant="danger-ghost" icon={<X />} disabled={Boolean(pengaju)} loading={aksi.isPending} onClick={() => (catatan.trim() ? jalankan(`/cicilan/${r.id}/tolak`, { catatan: catatan.trim() }, "Rencana ditolak") : toast.error("Isi alasan penolakan"))}>Tolak</Button>
                <Button icon={<Check />} disabled={Boolean(pengaju)} loading={aksi.isPending} onClick={() => jalankan(`/cicilan/${r.id}/setujui`, { catatan: catatan.trim() || null }, "Rencana disetujui")}>Setujui</Button>
              </div>
            </Card>
          )}
          {["DIAJUKAN", "AKTIF"].includes(r.status) && can("cicilan.ajukan", "cicilan.setujui") && (
            <div className="flex flex-wrap items-end gap-2 rounded-xl border border-border p-3">
              <Field label="Alasan pembatalan rencana" className="min-w-56 flex-1"><Input value={catatan} onChange={(e) => setCatatan(e.target.value)} /></Field>
              <Button variant="danger-ghost" size="sm" disabled={catatan.trim().length < 3} loading={aksi.isPending} onClick={() => jalankan(`/cicilan/${r.id}/batal`, { alasan: catatan.trim() }, "Rencana dibatalkan")}>Batalkan rencana</Button>
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}

function DaftarTab({ onBuka }: { onBuka: (id: number) => void }) {
  const [s, set] = useUrlState({ status: "", lewat: "", q: "", page: "1" });
  const { data, isLoading, error, refetch } = useDaftarCicilan({ status: s.status, lewat: s.lewat, q: s.q, page: s.page, limit: "30" });
  const kolom: Column<RencanaRingkas>[] = [
    { key: "no", header: "Rencana", cell: (r) => <div><p className="tabular font-semibold">{r.no_rencana}</p><p className="text-xs text-muted">{r.no_tagihan} · {tanggalSingkat(r.diajukan_at)}</p></div> },
    { key: "pasien", header: "Pasien", cell: (r) => <div><p className="font-semibold">{r.pasien_nama ?? "-"}</p><p className="text-xs text-muted">{r.no_rm ?? ""}</p></div> },
    { key: "nilai", header: "Total / sisa", align: "right", cell: (r) => <div className="tabular"><p>{rupiah(r.total)}</p><p className="text-xs text-muted">sisa {rupiah(r.sisa)}</p></div> },
    { key: "jt", header: "Jatuh tempo berikut", hideOnMobile: true, cell: (r) => r.jatuh_tempo_berikut ? <span className={r.angsuran_lewat > 0 ? "font-semibold text-danger" : ""}>{tanggalSingkat(r.jatuh_tempo_berikut)}{r.angsuran_lewat > 0 && ` (${r.angsuran_lewat} lewat)`}</span> : "-" },
    { key: "status", header: "Status", cell: (r) => <Badge tone={STATUS_RENCANA[r.status as StatusRencana].tone} dot>{STATUS_RENCANA[r.status as StatusRencana].label}</Badge> },
  ];
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <Select aria-label="Status" className="w-48" value={s.status} onChange={(e) => set({ status: e.target.value, page: "1" })} options={[{ value: "", label: "Semua status" }, ...Object.entries(STATUS_RENCANA).map(([value, v]) => ({ value, label: v.label }))]} />
        <Switch checked={s.lewat === "1"} onChange={(v) => set({ lewat: v ? "1" : "", page: "1" })} label="Hanya yang lewat jatuh tempo" />
        <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="No. rencana / tagihan / pasien" />
      </div>
      <DataTable columns={kolom} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} onRowClick={(r) => onBuka(r.id)} empty={<EmptyState icon={<CalendarDays />} title="Belum ada rencana cicilan" />} />
      <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
    </Card>
  );
}

function AgingTab() {
  const [per, setPer] = useState(toInputDate());
  const { data, isLoading, error, refetch } = useAging(per);
  return (
    <Card>
      <CardHeader title="Umur piutang per pasien" description="Angsuran rencana aktif menurut jatuh tempo + piutang pasien lain yang belum dicicil." actions={<Input type="date" aria-label="Per tanggal" className="w-40" value={per} onChange={(e) => setPer(e.target.value)} />} />
      {error ? <ErrorState message={errorMessage(error)} onRetry={refetch} /> : isLoading || !data ? <Spinner /> : data.rows.length === 0 ? <EmptyState title="Tidak ada piutang pasien terbuka" /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">Pasien</th>{data.buckets.map((b) => <th key={b.key} className="text-right">{b.label}</th>)}<th className="text-right">Total</th></tr></thead>
            <tbody>{data.rows.map((r) => (
              <tr key={String(r.pasien_id ?? r.nama)} className="border-b border-border/60">
                <td className="py-1.5"><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{r.no_rm ?? ""}{r.rencana ? ` · ${r.rencana} rencana cicilan` : ""}</p></td>
                {data.buckets.map((b) => <td key={b.key} className={`tabular text-right ${b.key !== "belum" && Number(r[b.key]) > 0 ? "text-danger" : ""}`}>{Number(r[b.key]) ? rupiah(Number(r[b.key])) : "-"}</td>)}
                <td className="tabular text-right font-bold">{rupiah(r.total)}</td>
              </tr>
            ))}</tbody>
            <tfoot className="border-t-2 border-border font-bold"><tr><td className="py-2">Total</td>{data.buckets.map((b) => <td key={b.key} className="tabular text-right">{rupiah(data.total[b.key])}</td>)}<td className="tabular text-right">{rupiah(data.total.total)}</td></tr></tfoot>
          </table>
        </div>
      )}
    </Card>
  );
}

export function CicilanPage() {
  const { can } = useAuth();
  const [s, set] = useUrlState({ tab: "daftar" });
  const [buka, setBuka] = useState<number | null>(null);
  const [ajukan, setAjukan] = useState(false);
  const aksi = useAksiCicilan();
  return (
    <>
      <PageHeader
        title="Cicilan Piutang Pasien"
        description="Jadwal angsuran atas sisa tagihan pasien (janji bayar). Pembayaran angsuran dilakukan di Kasir seperti pembayaran biasa."
        actions={
          <div className="flex flex-wrap gap-2">
            {can("cicilan.setujui") && <Button variant="outline" icon={<BellRing />} loading={aksi.isPending} onClick={async () => {
              try { const r = (await aksi.mutateAsync({ path: "/cicilan/pengingat/jalankan" })) as unknown as { diperiksa: number; diantrikan: number }; toast.success(`Pengingat: ${r.diantrikan} pesan diantrikan dari ${r.diperiksa} angsuran`); } catch (e) { toastGagal(e); }
            }}>Kirim pengingat</Button>}
            {can("cicilan.ajukan") && <Button icon={<Plus />} onClick={() => setAjukan(true)}>Ajukan cicilan</Button>}
          </div>
        }
      />
      <Tabs value={s.tab} onValueChange={(tab) => set({ tab })} items={[{ value: "daftar", label: "Rencana cicilan" }, { value: "umur", label: "Umur piutang pasien" }]}>
        <TabPanel value="daftar"><DaftarTab onBuka={setBuka} /></TabPanel>
        <TabPanel value="umur"><AgingTab /></TabPanel>
      </Tabs>
      <AjukanModal open={ajukan} onOpenChange={setAjukan} onDibuat={setBuka} />
      <DetailRencana id={buka} onClose={() => setBuka(null)} />
    </>
  );
}
