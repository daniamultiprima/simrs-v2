"use client";

/**
 * KAS KECIL (IMPREST) — backend akuntansi/kas-kecil.js.
 *  Bon pengeluaran langsung dijurnal (BKK). Pengisian kembali = dana tetap − saldo buku, diajukan pemegang &
 *  disetujui pengguna lain (kasbank.kelola). Opname: selisih fisik → jurnal DIAJUKAN.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Ban, Calculator, Check, Plus, Printer, ReceiptText, RefreshCw, Settings2, X } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalSingkat, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Drawer, Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Combobox } from "@/components/ui/combobox";
import { useConfirm } from "@/components/ui/confirm";
import { UangInput } from "@/components/ui/standar-input";
import { toastHasilAksi } from "@/features/persetujuan/api";
import { useAkt, useAktAction, useAktMutation } from "./api";
import { AkunCombobox, RekeningSelect, Rp, rupiahAkt } from "./components";

type KasKecil = {
  id: number; nama: string; rekening_id: number; rekening_nama: string; rekening_kode: string; sumber_nama: string; rekening_sumber_id: number;
  dana_tetap: number; batas_transaksi: number; pemegang_id: number | null; pemegang_nama: string | null; unit_id: number | null; unit_nama: string | null; aktif: number;
  saldo_buku: number; bon_belum_diganti: number; total_bon_belum_diganti: number; perlu_diisi: number; persen_terpakai: number;
  pengisian_menunggu: { id: number; no_pengisian: string; jumlah_isi: number } | null;
};
type Bon = { id: number; no_bukti: string; tanggal: string; jumlah: number; keterangan: string; pihak: string | null; akun_kode: string; akun_nama: string; unit_nama: string | null; dibuat_nama: string | null };
type Pengisian = { id: number; no_pengisian: string; tanggal: string; jumlah_bukti: number; total_bukti: number; jumlah_isi: number; status: "DIAJUKAN" | "DISETUJUI" | "DITOLAK" | "BATAL"; catatan: string | null; catatan_review: string | null; diajukan_oleh: number; diajukan_nama: string | null; diputus_nama: string | null; no_transfer: string | null; created_at: string };
type Opname = { id: number; no_opname: string; tanggal: string; saldo_buku: number; fisik: number; selisih: number; catatan: string | null; dibuat_nama: string | null; no_jurnal: string | null; jurnal_status: string | null };
type Detail = KasKecil & { bon: Bon[]; pengisian: Pengisian[]; opname: Opname[] };

const TONE_P: Record<Pengisian["status"], "warning" | "success" | "danger" | "neutral"> = { DIAJUKAN: "warning", DISETUJUI: "success", DITOLAK: "danger", BATAL: "neutral" };
const PECAHAN = [100000, 50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100];
const sen = (v: number | "" | null | undefined) => Math.round(Number(v || 0) * 100);

function FormSetelan({ kk, open, onOpenChange }: { kk: KasKecil | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const awal = () => ({
    rekening_id: kk?.rekening_id ?? null as number | null, nama: kk?.nama ?? "", dana_tetap: (kk ? Number(kk.dana_tetap) : "") as number | "", batas_transaksi: (kk ? Number(kk.batas_transaksi) : "") as number | "",
    rekening_sumber_id: kk?.rekening_sumber_id ?? null as number | null, pemegang_id: kk?.pemegang_id ?? null as number | null, unit_id: kk?.unit_id ?? null as number | null, aktif: kk ? Boolean(kk.aktif) : true,
  });
  const [f, setF] = useState(awal);
  const [err, setErr] = useState<Record<string, string>>({});
  const kirim = useAktAction();
  const ubah = useAktMutation<Record<string, unknown>>("patch", `/kas-kecil/${kk?.id ?? 0}`);
  useEffect(() => {
    if (open) {
      setF(awal());
      setErr({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={kk ? `Setelan ${kk.nama}` : "Bentuk kas kecil"} description="Dana tetap (imprest) di rekening KAS; diisi kembali dari rekening sumber (bank)."
      onSubmit={async () => {
        const e: Record<string, string> = {};
        if (!kk && !f.rekening_id) e.rekening_id = "Pilih rekening kas";
        if (f.nama.trim().length < 2) e.nama = "Wajib diisi";
        if (f.dana_tetap === "" || !(f.dana_tetap > 0)) e.dana_tetap = "Harus > 0";
        if (!f.rekening_sumber_id) e.rekening_sumber_id = "Pilih rekening sumber";
        if (f.batas_transaksi !== "" && f.dana_tetap !== "" && f.batas_transaksi > f.dana_tetap) e.batas_transaksi = "Tidak boleh melebihi dana tetap";
        setErr(e);
        if (Object.keys(e).length) return;
        const body = { nama: f.nama.trim(), dana_tetap: f.dana_tetap, batas_transaksi: f.batas_transaksi === "" ? 0 : f.batas_transaksi, rekening_sumber_id: f.rekening_sumber_id, pemegang_id: f.pemegang_id, unit_id: f.unit_id, aktif: f.aktif };
        try {
          if (kk) await ubah.mutateAsync(body);
          else await kirim.mutateAsync({ path: "/kas-kecil", body: { ...body, rekening_id: f.rekening_id } });
          toast.success(kk ? "Setelan disimpan" : "Kas kecil dibentuk — ajukan pengisian awal untuk mengisi dana");
          onOpenChange(false);
        } catch (x) { toastGagal(x, { setFields: setErr }); }
      }}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={kirim.isPending || ubah.isPending}>Simpan</Button></>}>
      <FormGrid cols={2}>
        {!kk && <Field label="Rekening kas kecil" required error={err.rekening_id} hint="Rekening jenis KAS khusus kas kecil (bukan kas kasir)."><RekeningSelect value={f.rekening_id} invalid={!!err.rekening_id} onChange={(v) => setF({ ...f, rekening_id: v })} /></Field>}
        <Field label="Nama" required error={err.nama}><Input value={f.nama} invalid={!!err.nama} onChange={(e) => setF({ ...f, nama: e.target.value })} placeholder="Mis. Kas Kecil Rawat Inap" /></Field>
        <Field label="Dana tetap" required error={err.dana_tetap}><UangInput value={f.dana_tetap} invalid={!!err.dana_tetap} onChange={(v) => setF({ ...f, dana_tetap: v })} /></Field>
        <Field label="Batas per bon" error={err.batas_transaksi} hint="Kosong / 0 = tanpa batas"><UangInput value={f.batas_transaksi} invalid={!!err.batas_transaksi} onChange={(v) => setF({ ...f, batas_transaksi: v })} /></Field>
        <Field label="Diisi kembali dari" required error={err.rekening_sumber_id}><RekeningSelect value={f.rekening_sumber_id} invalid={!!err.rekening_sumber_id} onChange={(v) => setF({ ...f, rekening_sumber_id: v })} /></Field>
        <Field label="Pemegang"><Combobox<number> endpoint="/pengguna/options" value={f.pemegang_id} initialLabel={kk?.pemegang_nama ?? undefined} onChange={(v) => setF({ ...f, pemegang_id: v })} placeholder="Cari pengguna" /></Field>
        <Field label="Unit bawaan bon"><Combobox<number> endpoint="/master/unit/options" value={f.unit_id} initialLabel={kk?.unit_nama ?? undefined} onChange={(v) => setF({ ...f, unit_id: v })} placeholder="Tanpa unit" /></Field>
        {kk && <div className="self-end"><Switch checked={f.aktif} onChange={(v) => setF({ ...f, aktif: v })} label="Aktif" /></div>}
      </FormGrid>
    </Modal>
  );
}

function FormBon({ kk, onDone }: { kk: KasKecil | null; onDone: () => void }) {
  const awal = () => ({ tanggal: toInputDate(), akun_lawan_id: null as number | null, unit_id: kk?.unit_id ?? null as number | null, jumlah: "" as number | "", keterangan: "", pihak: "", referensi: "" });
  const [f, setF] = useState(awal);
  const [err, setErr] = useState<Record<string, string>>({});
  const kirim = useAktAction<{ id?: number; no_bukti?: string }>();
  useEffect(() => {
    setF(awal());
    setErr({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kk]);
  const batas = kk && Number(kk.batas_transaksi) > 0 ? Number(kk.batas_transaksi) : null;
  return (
    <Modal open={Boolean(kk)} onOpenChange={(o) => !o && onDone()} title={`Bon pengeluaran — ${kk?.nama ?? ""}`} description={kk ? `Saldo ${rupiahAkt(kk.saldo_buku)}${batas ? ` · maks. ${rupiahAkt(batas)} per bon` : ""} · langsung dijurnal Dr beban / Cr kas kecil` : ""}
      onSubmit={async () => {
        const e: Record<string, string> = {};
        if (!f.akun_lawan_id) e.akun_lawan_id = "Pilih akun beban";
        if (f.jumlah === "" || !(f.jumlah > 0)) e.jumlah = "Harus > 0";
        else if (batas && f.jumlah > batas) e.jumlah = `Maksimal ${rupiahAkt(batas)}`;
        else if (kk && sen(f.jumlah) > sen(kk.saldo_buku)) e.jumlah = `Saldo hanya ${rupiahAkt(kk.saldo_buku)}`;
        if (f.keterangan.trim().length < 3) e.keterangan = "Tulis keperluannya";
        setErr(e);
        if (Object.keys(e).length) return;
        try {
          const r = await kirim.mutateAsync({ path: `/kas-kecil/${kk!.id}/keluar`, body: { ...f, keterangan: f.keterangan.trim(), pihak: f.pihak || null, referensi: f.referensi || null } });
          toastHasilAksi(r, () => toast.success(`Bon ${r.no_bukti} dicatat`, { action: r.id ? { label: "Cetak BKK", onClick: () => window.open(`/cetak/bukti-kas/${r.id}`, "_blank", "noopener") } : undefined }));
          onDone();
        } catch (x) { toastGagal(x, { setFields: setErr }); }
      }}
      footer={<><Button variant="ghost" onClick={onDone}>Batal</Button><Button type="submit" loading={kirim.isPending}>Simpan bon</Button></>}>
      <FormGrid cols={2}>
        <Field label="Tanggal"><Input type="date" value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value })} /></Field>
        <Field label="Jumlah" required error={err.jumlah}><UangInput value={f.jumlah} invalid={!!err.jumlah} onChange={(v) => setF({ ...f, jumlah: v })} /></Field>
        <Field label="Akun beban" required error={err.akun_lawan_id} className="sm:col-span-2"><AkunCombobox value={f.akun_lawan_id} invalid={!!err.akun_lawan_id} onChange={(v) => setF({ ...f, akun_lawan_id: v })} /></Field>
        <Field label="Keperluan" required error={err.keterangan} className="sm:col-span-2"><Input value={f.keterangan} invalid={!!err.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} placeholder="Mis. beli ATK ruang perawat" /></Field>
        <Field label="Dibayarkan kepada"><Input value={f.pihak} onChange={(e) => setF({ ...f, pihak: e.target.value })} /></Field>
        <Field label="No. nota"><Input value={f.referensi} onChange={(e) => setF({ ...f, referensi: e.target.value })} /></Field>
        <Field label="Unit" className="sm:col-span-2"><Combobox<number> endpoint="/master/unit/options" value={f.unit_id} initialLabel={kk?.unit_nama ?? undefined} onChange={(v) => setF({ ...f, unit_id: v })} placeholder="Tanpa unit" /></Field>
      </FormGrid>
    </Modal>
  );
}

function FormOpname({ kk, onDone }: { kk: KasKecil | null; onDone: () => void }) {
  const [tanggal, setTanggal] = useState(toInputDate());
  const [jml, setJml] = useState<Record<number, number | "">>({});
  const [catatan, setCatatan] = useState("");
  const kirim = useAktAction<{ selisih: number; no_opname: string }>();
  useEffect(() => {
    setJml({});
    setCatatan("");
    setTanggal(toInputDate());
  }, [kk]);
  const fisik = PECAHAN.reduce((a, p) => a + p * Number(jml[p] || 0), 0);
  const selisih = kk ? fisik - Number(kk.saldo_buku) : 0;
  return (
    <Modal open={Boolean(kk)} onOpenChange={(o) => !o && onDone()} title={`Opname ${kk?.nama ?? ""}`} description="Hitung uang fisik per pecahan. Selisih dijurnal sebagai penyesuaian (diajukan ke Persetujuan Jurnal)."
      footer={<><span className={`mr-auto text-sm ${selisih ? "text-danger" : "text-success"}`}>Fisik <b className="tabular">{rupiahAkt(fisik)}</b> · {selisih < 0 ? "kurang" : selisih > 0 ? "lebih" : "selisih"} <b className="tabular">{rupiahAkt(Math.abs(selisih))}</b></span><Button variant="ghost" onClick={onDone}>Batal</Button><Button loading={kirim.isPending} disabled={selisih !== 0 && catatan.trim().length < 3} onClick={async () => {
        try {
          const pecahan = Object.fromEntries(PECAHAN.filter((p) => Number(jml[p] || 0) > 0).map((p) => [String(p), Number(jml[p])]));
          const r = await kirim.mutateAsync({ path: `/kas-kecil/${kk!.id}/opname`, body: { tanggal, fisik, pecahan, catatan: catatan || null } });
          toast.success(r.selisih ? `Opname ${r.no_opname}: selisih ${rupiahAkt(r.selisih)} — jurnal diajukan` : `Opname ${r.no_opname}: cocok`);
          onDone();
        } catch (x) { toastGagal(x); }
      }}>Simpan opname</Button></>}>
      <Field label="Tanggal opname" className="mb-3 max-w-48"><Input type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} /></Field>
      <div className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-2">
        {PECAHAN.map((p) => (
          <div key={p} className="flex items-center gap-2 text-sm">
            <span className="w-24 text-right tabular">{rupiahAkt(p)}</span><span className="text-muted">×</span>
            <Input type="number" min={0} className="w-20 text-right tabular" aria-label={`Jumlah lembar/keping ${p}`} value={jml[p] ?? ""} onChange={(e) => setJml({ ...jml, [p]: e.target.value === "" ? "" : Math.max(0, Math.floor(Number(e.target.value))) })} />
            <span className="ml-auto tabular text-muted">{rupiahAkt(p * Number(jml[p] || 0))}</span>
          </div>
        ))}
      </div>
      <p className="mt-3 text-sm">Saldo buku: <b className="tabular">{rupiahAkt(kk?.saldo_buku ?? 0)}</b></p>
      {selisih !== 0 && <Field label="Penjelasan selisih" required className="mt-2"><Input value={catatan} onChange={(e) => setCatatan(e.target.value)} placeholder="Mis. kembalian kurang, nota belum dicatat" /></Field>}
    </Modal>
  );
}

function DetailKasKecil({ id, onOpenChange }: { id: number | null; onOpenChange: (o: boolean) => void }) {
  const { can, user } = useAuth();
  const confirm = useConfirm();
  const aksi = useAktAction();
  const { data: d } = useAkt<Detail>(`/kas-kecil/${id}`, undefined, { enabled: Boolean(id) });
  const [tab, setTab] = useState("bon");
  const [bon, setBon] = useState<KasKecil | null>(null);
  const [opname, setOpname] = useState<KasKecil | null>(null);
  const [setelan, setSetelan] = useState(false);
  const kelola = can("kaskecil.kelola", "kasbank.kelola");
  const putus = async (p: Pengisian, jenis: "setujui" | "tolak" | "batal") => {
    const r = await confirm(
      jenis === "setujui"
        ? { title: `Setujui ${p.no_pengisian}?`, description: `Transfer ${d!.sumber_nama} → ${d!.rekening_nama} sebesar dana tetap − saldo buku saat ini (diajukan ${rupiahAkt(p.jumlah_isi)}). Pastikan bon & nota sudah diperiksa.`, confirmText: "Setujui & transfer" }
        : { title: jenis === "tolak" ? `Tolak ${p.no_pengisian}?` : `Batalkan ${p.no_pengisian}?`, description: "Bon dilepas dan bisa diajukan ulang.", tone: "danger", confirmText: jenis === "tolak" ? "Tolak" : "Batalkan", reason: true, reasonLabel: "Alasan" },
    );
    if (!r) return;
    try {
      await aksi.mutateAsync({ path: `/kas-kecil/pengisian/${p.id}/${jenis}`, body: r === true ? {} : { catatan: r.reason } });
      toast.success(jenis === "setujui" ? "Pengisian disetujui — transfer dicatat" : "Pengajuan dilepas");
    } catch (x) { toastGagal(x); }
  };
  return (
    <Drawer open={Boolean(id)} onOpenChange={onOpenChange} width="max-w-4xl" title={d?.nama ?? "Kas kecil"} description={d ? `${d.rekening_nama} · diisi dari ${d.sumber_nama}${d.pemegang_nama ? ` · pemegang ${d.pemegang_nama}` : ""}` : ""}>
      {!d ? <Spinner /> : (
        <div className="space-y-4">
          <DescList cols={2} items={[
            { label: "Dana tetap", value: <Rp v={d.dana_tetap} /> }, { label: "Saldo buku", value: <Rp v={d.saldo_buku} bold /> },
            { label: "Perlu diisi", value: <Rp v={d.perlu_diisi} /> }, { label: "Batas per bon", value: Number(d.batas_transaksi) > 0 ? <Rp v={d.batas_transaksi} /> : "Tanpa batas" },
          ]} />
          {!d.aktif && <Alert tone="warning">Kas kecil nonaktif — bon & pengisian tidak dapat dicatat.</Alert>}
          {d.pengisian_menunggu && <Alert tone="info">Pengisian {d.pengisian_menunggu.no_pengisian} ({rupiahAkt(d.pengisian_menunggu.jumlah_isi)}) menunggu persetujuan.</Alert>}
          <div className="flex flex-wrap gap-2">
            {kelola && Boolean(d.aktif) && <Button size="sm" icon={<ReceiptText />} onClick={() => setBon(d)}>Bon pengeluaran</Button>}
            {kelola && Boolean(d.aktif) && !d.pengisian_menunggu && Number(d.perlu_diisi) > 0 && (
              <Button size="sm" variant="secondary" icon={<RefreshCw />} loading={aksi.isPending} onClick={async () => {
                if (!(await confirm({ title: `Ajukan pengisian kembali ${rupiahAkt(d.perlu_diisi)}?`, description: `${d.bon_belum_diganti} bon (${rupiahAkt(d.total_bon_belum_diganti)}) dilampirkan. Disetujui pengguna lain lalu ditransfer dari ${d.sumber_nama}.`, confirmText: "Ajukan" }))) return;
                try {
                  await aksi.mutateAsync({ path: `/kas-kecil/${d.id}/pengisian`, body: { tanggal: toInputDate() } });
                  toast.success("Pengisian kembali diajukan");
                  setTab("pengisian");
                } catch (x) { toastGagal(x); }
              }}>Ajukan pengisian kembali</Button>
            )}
            {kelola && <Button size="sm" variant="secondary" icon={<Calculator />} onClick={() => setOpname(d)}>Opname kas</Button>}
            {can("kasbank.kelola", "akuntansi.master") && <Button size="sm" variant="ghost" icon={<Settings2 />} onClick={() => setSetelan(true)}>Setelan</Button>}
          </div>
          <Tabs value={tab} onValueChange={setTab} items={[{ value: "bon", label: `Bon belum diganti (${d.bon.length})` }, { value: "pengisian", label: "Pengisian kembali" }, { value: "opname", label: "Opname" }]}>
            <TabPanel value="bon">
              <table className="w-full text-sm">
                <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">Bon</th><th className="text-left">Keperluan</th><th className="text-left">Akun</th><th className="text-right">Jumlah</th><th className="w-10" /></tr></thead>
                <tbody>
                  {d.bon.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-muted">Tidak ada bon yang menunggu diganti.</td></tr>}
                  {d.bon.map((b) => (
                    <tr key={b.id} className="border-b border-border/60 align-top">
                      <td className="py-1.5"><p className="tabular font-semibold">{b.no_bukti}</p><p className="text-xs text-muted">{tanggalSingkat(b.tanggal)}</p></td>
                      <td>{b.keterangan}{b.pihak && <p className="text-xs text-muted">kepada {b.pihak}</p>}</td>
                      <td className="text-xs">{b.akun_kode} {b.akun_nama}{b.unit_nama && <p className="text-muted">{b.unit_nama}</p>}</td>
                      <td className="text-right"><Rp v={b.jumlah} /></td>
                      <td className="text-right"><Button variant="ghost" size="xs" icon={<Printer />} aria-label="Cetak BKK" title="Cetak BKK" onClick={() => window.open(`/cetak/bukti-kas/${b.id}`, "_blank", "noopener")} /></td>
                    </tr>
                  ))}
                </tbody>
                {d.bon.length > 0 && <tfoot><tr className="border-t-2 border-border font-semibold"><td colSpan={3} className="py-2">Total</td><td className="text-right"><Rp v={d.total_bon_belum_diganti} /></td><td /></tr></tfoot>}
              </table>
              <p className="mt-2 text-xs text-muted">Bon salah catat dibatalkan dari menu Jurnal (jurnal BKK-nya dibalik) — bon itu otomatis tidak ikut diganti.</p>
            </TabPanel>
            <TabPanel value="pengisian">
              <table className="w-full text-sm">
                <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">No. / tanggal</th><th className="text-right">Bon</th><th className="text-right">Diisi</th><th className="pl-4 text-left">Status</th><th /></tr></thead>
                <tbody>
                  {d.pengisian.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-muted">Belum ada pengisian.</td></tr>}
                  {d.pengisian.map((p) => (
                    <tr key={p.id} className="border-b border-border/60 align-top">
                      <td className="py-1.5"><p className="tabular font-semibold">{p.no_pengisian}</p><p className="text-xs text-muted">{tanggalSingkat(p.tanggal)} · {p.diajukan_nama ?? "-"}</p></td>
                      <td className="text-right">{p.jumlah_bukti} · <Rp v={p.total_bukti} muted /></td>
                      <td className="text-right"><Rp v={p.jumlah_isi} bold /></td>
                      <td className="pl-4"><Badge tone={TONE_P[p.status]}>{p.status}</Badge>{p.no_transfer && <p className="text-xs text-muted">{p.no_transfer}</p>}{p.catatan_review && <p className="text-xs text-muted">{p.diputus_nama}: {p.catatan_review}</p>}</td>
                      <td className="whitespace-nowrap text-right">
                        <Button variant="ghost" size="xs" icon={<Printer />} aria-label="Cetak rekap" title="Cetak rekap pengisian" onClick={() => window.open(`/cetak/kas-kecil/${p.id}`, "_blank", "noopener")} />
                        {p.status === "DIAJUKAN" && can("kasbank.kelola") && Number(p.diajukan_oleh) !== Number(user?.id) && (
                          <>
                            <Button variant="ghost" size="xs" icon={<Check />} aria-label="Setujui" title="Setujui" onClick={() => putus(p, "setujui")} />
                            <Button variant="danger-ghost" size="xs" icon={<X />} aria-label="Tolak" title="Tolak" onClick={() => putus(p, "tolak")} />
                          </>
                        )}
                        {p.status === "DIAJUKAN" && Number(p.diajukan_oleh) === Number(user?.id) && <Button variant="danger-ghost" size="xs" icon={<Ban />} aria-label="Batalkan" title="Batalkan pengajuan" onClick={() => putus(p, "batal")} />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TabPanel>
            <TabPanel value="opname">
              <table className="w-full text-sm">
                <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">No. / tanggal</th><th className="text-right">Saldo buku</th><th className="text-right">Fisik</th><th className="text-right">Selisih</th><th className="pl-4 text-left">Jurnal</th></tr></thead>
                <tbody>
                  {d.opname.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-muted">Belum ada opname.</td></tr>}
                  {d.opname.map((o) => (
                    <tr key={o.id} className="border-b border-border/60 align-top">
                      <td className="py-1.5"><p className="tabular font-semibold">{o.no_opname}</p><p className="text-xs text-muted">{tanggalSingkat(o.tanggal)} · {o.dibuat_nama}</p>{o.catatan && <p className="text-xs text-muted">{o.catatan}</p>}</td>
                      <td className="text-right"><Rp v={o.saldo_buku} /></td>
                      <td className="text-right"><Rp v={o.fisik} /></td>
                      <td className={`text-right ${Number(o.selisih) ? "text-danger" : ""}`}><Rp v={o.selisih} /></td>
                      <td className="pl-4">{o.no_jurnal ? <><span className="tabular">{o.no_jurnal}</span> <Badge tone={o.jurnal_status === "POSTED" ? "success" : o.jurnal_status === "DIAJUKAN" ? "warning" : "neutral"}>{o.jurnal_status}</Badge></> : <span className="text-muted">cocok</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TabPanel>
          </Tabs>
        </div>
      )}
      <FormBon kk={bon} onDone={() => setBon(null)} />
      <FormOpname kk={opname} onDone={() => setOpname(null)} />
      <FormSetelan kk={d ?? null} open={setelan} onOpenChange={setSetelan} />
    </Drawer>
  );
}

export function KasKecilPage() {
  const { can } = useAuth();
  const { data, isLoading } = useAkt<KasKecil[]>("/kas-kecil");
  const [detail, setDetail] = useState<number | null>(null);
  const [baru, setBaru] = useState(false);
  return (
    <>
      <PageHeader title="Kas Kecil" description="Dana tetap (imprest): bon pengeluaran langsung dijurnal; pengisian kembali sebesar dana tetap − saldo, disetujui pengguna lain." actions={can("kasbank.kelola", "akuntansi.master") && <Button icon={<Plus />} onClick={() => setBaru(true)}>Bentuk kas kecil</Button>} />
      {isLoading ? <Spinner /> : !data?.length ? (
        <Card><p className="py-8 text-center text-sm text-muted">Belum ada kas kecil. Buat rekening jenis KAS khusus (Master Akuntansi → Rekening), lalu bentuk kas kecil di sini.</p></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.map((k) => {
            const persen = Math.min(100, Math.max(0, Number(k.dana_tetap) > 0 ? (Number(k.saldo_buku) / Number(k.dana_tetap)) * 100 : 0));
            return (
              <button key={k.id} type="button" onClick={() => setDetail(k.id)} className={`rounded-2xl border border-border bg-surface p-4 text-left transition hover:border-primary-500 ${k.aktif ? "" : "opacity-60"}`}>
                <div className="flex items-start justify-between gap-2">
                  <div><p className="font-semibold">{k.nama}</p><p className="text-xs text-muted">{k.rekening_kode} · {k.pemegang_nama ?? "tanpa pemegang"}</p></div>
                  {!k.aktif ? <Badge>nonaktif</Badge> : k.pengisian_menunggu ? <Badge tone="warning">pengisian menunggu</Badge> : persen < 25 ? <Badge tone="danger">perlu diisi</Badge> : null}
                </div>
                <p className="mt-3 text-2xl font-bold tabular">{rupiahAkt(k.saldo_buku)}</p>
                <p className="text-xs text-muted">dari dana tetap {rupiahAkt(k.dana_tetap)}</p>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted/20"><div className={`h-full ${persen < 25 ? "bg-danger" : persen < 50 ? "bg-warning" : "bg-success"}`} style={{ width: `${persen}%` }} /></div>
                <p className="mt-2 text-xs text-muted">{k.bon_belum_diganti} bon belum diganti · {rupiahAkt(k.total_bon_belum_diganti)}</p>
              </button>
            );
          })}
        </div>
      )}
      <DetailKasKecil id={detail} onOpenChange={(o) => !o && setDetail(null)} />
      <FormSetelan kk={null} open={baru} onOpenChange={setBaru} />
    </>
  );
}

