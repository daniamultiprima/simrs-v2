"use client";

/** HUTANG PEMASOK — daftar, umur utang, pembayaran, dan pencatatan hutang manual. */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Ban, Layers, Plus, Printer, Wallet } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalSingkat, toInputDate } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Combobox } from "@/components/ui/combobox";
import { useConfirm } from "@/components/ui/confirm";
import { LampiranPanel } from "@/components/media/lampiran-panel";
import { useAkt, useAktAction, useAktList, useAktMutation } from "./api";
import { UangInput } from "@/components/ui/standar-input";
import { AkunCombobox, ExportPrint, RekeningSelect, Rp, rupiahAkt } from "./components";
import { tampilkanPeringatanAnggaran } from "@/features/anggaran/peringatan-anggaran";
import { toastHasilAksi } from "@/features/persetujuan/api";
import { BayarKolektif, UangMukaTab } from "./hutang-lanjut";

type Utang = { id: number; no_hutang: string; sumber: string; pemasok: string; no_faktur: string | null; tanggal: string; jatuh_tempo: string; nominal: number; terbayar: number; sisa: number; dalam_giro: number; status: string; lewat_hari: number; akun_kode: string };

/** Sisa yang masih bisa dibayar (dikurangi giro/cek yang belum cair). */
const bisaDibayar = (h: { sisa: number; dalam_giro?: number }) => Math.max(0, (Math.round(Number(h.sisa) * 100) - Math.round(Number(h.dalam_giro ?? 0) * 100)) / 100);

function BayarHutang({ h, onDone }: { h: Utang | null; onDone: () => void }) {
  const [tanggal, setTanggal] = useState(toInputDate());
  const [jumlah, setJumlah] = useState<number | "">("");
  const [errJumlah, setErrJumlah] = useState<string>();
  const [rekening, setRekening] = useState<number | null>(null);
  const [ref, setRef] = useState("");
  const bayar = useAktAction();
  return (
    <Modal open={Boolean(h)} onOpenChange={(o) => !o && onDone()} title={`Bayar ${h?.no_hutang ?? ""}`} description={h ? `${h.pemasok} · sisa ${rupiahAkt(h.sisa)}${Number(h.dalam_giro) > 0 ? ` · ${rupiahAkt(h.dalam_giro)} dalam giro/cek belum cair` : ""}` : ""}
      footer={<><Button variant="ghost" onClick={onDone}>Batal</Button><Button loading={bayar.isPending} onClick={async () => {
        // Kosong dulu terkirim 0 (parse "" → 0) tanpa pesan di field.
        const ej = jumlah === "" ? "Wajib diisi" : !(jumlah > 0) ? "Harus lebih dari 0" : h && jumlah > bisaDibayar(h) ? `Melebihi sisa yang bisa dibayar ${rupiahAkt(bisaDibayar(h))}` : undefined;
        setErrJumlah(ej);
        if (ej) return;
        try {
          const r = await bayar.mutateAsync({ path: `/hutang/${h!.id}/bayar`, body: { tanggal, jumlah, rekening_id: rekening, referensi: ref || null } });
          toastHasilAksi(r, () => toast.success("Pembayaran utang dicatat"));
          onDone();
        } catch (e) { toastGagal(e); }
      }}>Bayar</Button></>}>
      <FormGrid cols={2}>
        <Field label="Tanggal"><Input type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} /></Field>
        <Field label="Jumlah" required error={errJumlah}><div className="flex gap-1"><UangInput desimal={2} value={jumlah} invalid={!!errJumlah} onChange={setJumlah} /><Button variant="ghost" size="sm" onClick={() => setJumlah(h ? bisaDibayar(h) : "")}>Lunas</Button></div></Field>
        <Field label="Dari rekening"><RekeningSelect value={rekening} onChange={setRekening} /></Field>
        <Field label="Referensi"><Input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="No. transfer / cek" /></Field>
      </FormGrid>
    </Modal>
  );
}

function HutangBaru({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  // Inisialisasi lazy: tanggal dihitung sekali saat form dibuat, bukan tiap render.
  const awal = () => ({ pemasok: "", no_faktur: "", tanggal: toInputDate(), jatuh_tempo: toInputDate(new Date(Date.now() + 30 * 86400000)), nominal: "" as number | "", akun_debit_id: null as number | null, keterangan: "" });
  const [f, setF] = useState(awal);
  const [err, setErr] = useState<Record<string, string>>({});
  // PPh 23 atas jasa vendor (UU PPh Ps. 23): dipotong saat utang dicatat → BPPU (Akuntansi → Pajak & e-Bupot).
  const pphAwal = () => ({ aktif: false, lawan_id: null as number | null, kode_objek: null as string | null, dpp: "" as number | "" });
  const [pph, setPph] = useState(pphAwal);
  const objek = useAkt<{ kode: string; nama: string; tarif: number | null; value: string; label: string }[]>("/pajak/objek", { jenis: "PPH23" }, { enabled: open && pph.aktif });
  const tarif = objek.data?.find((o) => o.kode === pph.kode_objek)?.tarif ?? null;
  const dasar = pph.dpp === "" ? (f.nominal === "" ? 0 : f.nominal) : pph.dpp;
  const potongan = pph.aktif && tarif != null ? Math.floor((Math.round(Number(dasar)) * tarif) / 100) : 0;
  const simpan = useAktMutation<Record<string, unknown>>("post", "/hutang");
  // Form kosong tiap dibuka (sebelumnya isian utang terakhir tertinggal → risiko tercatat dobel).
  useEffect(() => {
    if (open) {
      setF(awal());
      setPph(pphAwal());
      setErr({});
    }
  }, [open]);
  return (
    <Modal open={open} onOpenChange={onOpenChange} size="lg" title="Catat utang (manual)" description="Untuk tagihan pemasok jasa/umum yang tidak melalui penerimaan barang (mis. listrik, servis alat)."
      onSubmit={async () => {
        if (f.nominal === "" || !(f.nominal > 0)) return setErr({ nominal: f.nominal === "" ? "Wajib diisi" : "Harus lebih dari 0" });
        if (pph.aktif) {
          const e: Record<string, string> = {};
          if (!pph.lawan_id) e["pph23.lawan_id"] = "Pilih vendor (NPWP)";
          if (!pph.kode_objek) e["pph23.kode_objek"] = "Pilih objek PPh 23";
          if (pph.dpp !== "" && (!(pph.dpp > 0) || pph.dpp > f.nominal)) e["pph23.dpp"] = "DPP harus > 0 dan ≤ nominal";
          if (Object.keys(e).length) return setErr(e);
        }
        setErr({});
        try {
          const r = (await simpan.mutateAsync({ ...f, nominal: f.nominal, pph23: pph.aktif ? { lawan_id: pph.lawan_id, kode_objek: pph.kode_objek, dpp: pph.dpp === "" ? null : pph.dpp } : null })) as { pph23?: number };
          toast.success(r?.pph23 ? `Utang dicatat & dijurnal — PPh 23 ${rupiahAkt(r.pph23)} dipotong (BPPU dibuat)` : "Utang dicatat & dijurnal");
          tampilkanPeringatanAnggaran(r);
          onOpenChange(false);
        } catch (e) { toastGagal(e, { setFields: setErr }); }
      }}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={simpan.isPending}>Simpan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Pemasok" required error={err.pemasok}><Input value={f.pemasok} onChange={(e) => setF({ ...f, pemasok: e.target.value })} /></Field>
        <Field label="No. faktur"><Input value={f.no_faktur} onChange={(e) => setF({ ...f, no_faktur: e.target.value })} /></Field>
        <Field label="Tanggal faktur" error={err.tanggal}><Input type="date" value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value })} /></Field>
        <Field label="Jatuh tempo" error={err.jatuh_tempo}><Input type="date" value={f.jatuh_tempo} onChange={(e) => setF({ ...f, jatuh_tempo: e.target.value })} /></Field>
        <Field label="Nominal" required error={err.nominal}><UangInput desimal={2} value={f.nominal} invalid={!!err.nominal} onChange={(v) => setF({ ...f, nominal: v })} /></Field>
        <Field label="Akun beban / persediaan (debit)" required error={err.akun_debit_id}><AkunCombobox value={f.akun_debit_id} onChange={(v) => setF({ ...f, akun_debit_id: v })} invalid={!!err.akun_debit_id} /></Field>
        <Field label="Keterangan" className="sm:col-span-2"><Input value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} /></Field>
        <div className="sm:col-span-2"><Switch checked={pph.aktif} onChange={(v) => setPph({ ...pph, aktif: v })} label="Potong PPh 23 (tagihan jasa vendor — UU PPh Ps. 23)" /></div>
        {pph.aktif && (
          <>
            <Field label="Vendor (lawan transaksi ber-NPWP)" required error={err["pph23.lawan_id"]} hint="Belum ada? Tambahkan di Akuntansi → Pajak & e-Bupot → Lawan transaksi.">
              <Combobox endpoint="/akuntansi/pajak/lawan" params={{ jenis: "BADAN" }} value={pph.lawan_id} onChange={(v) => setPph({ ...pph, lawan_id: v as number | null })} invalid={!!err["pph23.lawan_id"]} placeholder="Cari nama / NPWP" />
            </Field>
            <Field label="Objek PPh 23" required error={err["pph23.kode_objek"]}>
              <Combobox options={objek.data ?? []} value={pph.kode_objek} onChange={(v) => setPph({ ...pph, kode_objek: v as string | null })} invalid={!!err["pph23.kode_objek"]} placeholder="Mis. 24-104-36 jasa kebersihan" />
            </Field>
            <Field label="DPP (tanpa PPN)" error={err["pph23.dpp"]} hint="Kosong = sama dengan nominal faktur">
              <UangInput value={pph.dpp} invalid={!!err["pph23.dpp"]} onChange={(v) => setPph({ ...pph, dpp: v })} />
            </Field>
            <div className="self-end text-sm">
              <p>PPh 23 {tarif != null ? `(${tarif}%)` : ""}: <b className="tabular">{rupiahAkt(potongan)}</b></p>
              <p className="text-muted">Utang ke vendor: <b className="tabular">{rupiahAkt(Math.max(0, Number(f.nominal || 0) - potongan))}</b></p>
            </div>
            <Alert tone="info" className="sm:col-span-2">Jurnal: Dr akun beban (nominal) · Cr utang usaha (nominal − PPh) · Cr Utang PPh 23. Bukti potong BPPU dibuat otomatis untuk diekspor ke Coretax.</Alert>
          </>
        )}
      </FormGrid>
    </Modal>
  );
}

function DetailHutang({ id, onOpenChange }: { id: number | null; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const batal = useAktAction();
  const [alasanBatal, setAlasanBatal] = useState("");
  const bupot = useAkt<{ id: number; no_bukti: string; kode_objek: string; dpp: number; pph: number; status: string; no_bupot_djp: string | null }[]>("/pajak/bukti-potong", { ref_tipe: "hutang", ref_id: id ?? 0 }, { enabled: Boolean(id) && can("pajak.lihat", "pajak.kelola", "hutang.lihat") });
  const { data: h } = useAkt<Utang & {
    pembayaran: { id: number; tanggal: string; jumlah: number; rekening_nama: string | null; referensi: string | null; no_jurnal: string; no_kolektif: string | null; no_uang_muka: string | null; batal: number; alasan_batal: string | null; batal_nama: string | null }[];
    giro: { id: number; no_registrasi: string; jenis: string; no_warkat: string; jatuh_tempo: string; status: string; jumlah: number }[];
  }>(`/hutang/${id}`, undefined, { enabled: Boolean(id) });
  const batalBayar = async (p: { id: number; jumlah: number; no_kolektif: string | null; no_uang_muka: string | null }) => {
    const r = await confirm({
      title: `Batalkan pembayaran ${rupiahAkt(p.jumlah)}?`,
      description: p.no_kolektif || p.no_uang_muka
        ? `Pembayaran ini bagian dari ${p.no_kolektif ?? `pemakaian uang muka ${p.no_uang_muka}`} — SEMUA utang dalam voucher yang sama ikut dibatalkan. Jurnal dibalik dan sisa utang kembali.`
        : "Jurnal pembayaran dibalik dan sisa utang kembali. Bila dibayar dengan giro yang sudah cair, giro ikut berstatus batal.",
      tone: "danger", confirmText: "Batalkan pembayaran", reason: true, reasonLabel: "Alasan pembatalan",
    });
    if (!r || r === true) return;
    try {
      await batal.mutateAsync({ path: `/hutang/pembayaran/${p.id}/batal`, body: { alasan: r.reason } });
      toast.success("Pembayaran dibatalkan — jurnal pembalik dibuat");
    } catch (e) { toastGagal(e); }
  };
  return (
    <Drawer open={Boolean(id)} onOpenChange={onOpenChange} title={`Utang ${h?.no_hutang ?? ""}`} description={h?.pemasok}>
      {!h ? <Spinner /> : (
        <div className="space-y-5">
          <DescList cols={3} items={[{ label: "No. faktur", value: h.no_faktur }, { label: "Tanggal", value: tanggalSingkat(h.tanggal) }, { label: "Jatuh tempo", value: tanggalSingkat(h.jatuh_tempo) }, { label: "Nominal", value: <Rp v={h.nominal} /> }, { label: "Terbayar", value: <Rp v={h.terbayar} /> }, { label: "Sisa", value: <Rp v={h.sisa} bold /> }, ...(Number(h.dalam_giro) > 0 ? [{ label: "Dalam giro/cek belum cair", value: <Rp v={h.dalam_giro} /> }] : [])]} />
          <table className="w-full text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">Tanggal</th><th className="text-left">Rekening</th><th className="text-left">Ref</th><th className="text-right">Jumlah</th><th className="w-10" /></tr></thead>
            <tbody>
              {h.pembayaran.length === 0 && <tr><td colSpan={5} className="py-4 text-center text-muted">Belum ada pembayaran.</td></tr>}
              {h.pembayaran.map((p) => (
                <tr key={p.id} className={`border-b border-border/60 align-top ${p.batal ? "text-muted" : ""}`}>
                  <td className="py-1.5">{tanggalSingkat(p.tanggal)}</td>
                  <td>{p.rekening_nama ?? (p.no_uang_muka ? `Uang muka ${p.no_uang_muka}` : "-")}{p.no_kolektif && <p className="text-xs text-muted">kolektif {p.no_kolektif}</p>}</td>
                  <td>{p.referensi ?? p.no_jurnal}{p.batal ? <p className="text-xs text-danger">Dibatalkan{p.batal_nama ? ` oleh ${p.batal_nama}` : ""}: {p.alasan_batal}</p> : null}</td>
                  <td className={`text-right ${p.batal ? "line-through" : ""}`}><Rp v={p.jumlah} /></td>
                  <td className="whitespace-nowrap text-right">
                    <Button variant="ghost" size="xs" icon={<Printer />} aria-label="Cetak bukti pembayaran" title="Cetak bukti pembayaran" onClick={() => window.open(`/cetak/bayar-hutang/${p.id}`, "_blank", "noopener")} />
                    {!p.batal && can("akuntansi.setujui") && <Button variant="danger-ghost" size="xs" icon={<Ban />} aria-label="Batalkan pembayaran" title="Batalkan pembayaran" loading={batal.isPending} onClick={() => batalBayar(p)} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {h.giro.length > 0 && (
            <Alert tone="info" title="Giro / cek">
              {h.giro.map((g) => <p key={g.id}>{g.no_registrasi} · {g.jenis} {g.no_warkat} · jatuh tempo {tanggalSingkat(g.jatuh_tempo)} · {rupiahAkt(g.jumlah)} · <b>{g.status}</b></p>)}
            </Alert>
          )}
          {(bupot.data ?? []).map((b) => (
            <Alert key={b.id} tone={b.status === "AKTIF" ? "info" : "warning"} title={`Bukti potong PPh 23 ${b.no_bukti}${b.status === "BATAL" ? " (batal)" : ""}`}>
              Objek {b.kode_objek} · DPP {rupiahAkt(b.dpp)} · PPh {rupiahAkt(b.pph)}{b.no_bupot_djp ? ` · No. Coretax ${b.no_bupot_djp}` : " · belum dilaporkan ke Coretax"}
            </Alert>
          ))}
          {can("hutang.kelola") && h.sumber === "MANUAL" && h.status === "TERBUKA" && Number(h.terbayar) === 0 && (
            <div className="flex flex-wrap items-end gap-2 rounded-xl border border-border p-3">
              <Field label="Alasan pembatalan" className="min-w-56 flex-1"><Input value={alasanBatal} onChange={(e) => setAlasanBatal(e.target.value)} placeholder="Mis. salah input nominal" /></Field>
              <Button variant="danger-ghost" size="sm" icon={<Ban />} loading={batal.isPending} disabled={alasanBatal.trim().length < 3} onClick={async () => {
                if (!(await confirm({ title: `Batalkan utang ${h.no_hutang}?`, description: "Jurnal utang dibalik (jurnal pembalik) dan bukti potong PPh 23 terkait ikut dibatalkan.", tone: "danger", confirmText: "Batalkan utang" }))) return;
                try {
                  await batal.mutateAsync({ path: `/hutang/${h.id}/batal`, body: { alasan: alasanBatal.trim() } });
                  toast.success("Utang dibatalkan");
                  setAlasanBatal("");
                  onOpenChange(false);
                } catch (e) { toastGagal(e); }
              }}>Batalkan utang</Button>
            </div>
          )}
          <LampiranPanel entitas="hutang" entitasId={h.id} title="Faktur & bukti pembayaran" canUpload={can("hutang.kelola")} jenisOptions={["Faktur pemasok", "Bukti transfer", "Lainnya"]} />
        </div>
      )}
    </Drawer>
  );
}

function UmurHutang() {
  const { data } = useAkt<{ buckets: { key: string; label: string }[]; rows: Record<string, number | string>[]; total: Record<string, number> }>("/hutang/umur");
  if (!data) return <Spinner />;
  return (
    <Card>
      <CardHeader title="Umur utang (berdasarkan jatuh tempo)" actions={<ExportPrint filename="umur-hutang" sheets={() => [{ name: "Umur Utang", columns: [{ header: "Pemasok", key: "pemasok", width: 36 }, ...data.buckets.map((b) => ({ header: b.label, key: b.key, format: "rupiah" as const })), { header: "Total", key: "total", format: "rupiah" }], rows: data.rows }]} />} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[700px] text-sm">
          <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">Pemasok</th>{data.buckets.map((b) => <th key={b.key} className="text-right">{b.label}</th>)}<th className="text-right">Total</th></tr></thead>
          <tbody>{data.rows.map((r) => <tr key={String(r.pemasok)} className="border-b border-border/60"><td className="py-1.5">{r.pemasok}</td>{data.buckets.map((b) => <td key={b.key} className={`text-right ${b.key !== "belum" && Number(r[b.key]) > 0 ? "text-danger" : ""}`}><Rp v={Number(r[b.key])} muted /></td>)}<td className="text-right"><Rp v={Number(r.total)} bold /></td></tr>)}</tbody>
          <tfoot className="border-t-2 border-border font-bold"><tr><td className="py-2">Total</td>{data.buckets.map((b) => <td key={b.key} className="text-right"><Rp v={data.total[b.key]} /></td>)}<td className="text-right"><Rp v={data.total.total} /></td></tr></tfoot>
        </table>
      </div>
    </Card>
  );
}

export function HutangPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ status: "TERBUKA", jt: "", q: "", page: "1", tab: "daftar" });
  const { data, isLoading, error, refetch } = useAktList<Utang, { total_sisa: number }>("/hutang", { status: s.status, jatuh_tempo: s.jt, q: s.q, page: s.page, limit: 30 });
  const [bayar, setBayar] = useState<Utang | null>(null);
  const [detail, setDetail] = useState<number | null>(null);
  const [baru, setBaru] = useState(false);
  const [kolektif, setKolektif] = useState(false);
  const columns: Column<Utang>[] = [
    { key: "no", header: "No. / faktur", cell: (h) => <div><p className="tabular font-semibold">{h.no_hutang}</p><p className="text-xs text-muted">{h.no_faktur ?? "-"} · {h.sumber}</p></div> },
    { key: "pemasok", header: "Pemasok", cell: (h) => h.pemasok },
    { key: "jt", header: "Jatuh tempo", cell: (h) => <span className={h.status === "TERBUKA" && h.lewat_hari > 0 ? "font-semibold text-danger" : ""}>{tanggalSingkat(h.jatuh_tempo)}{h.status === "TERBUKA" && h.lewat_hari > 0 && <Badge tone="danger" className="ml-2">lewat {h.lewat_hari} hr</Badge>}</span> },
    { key: "nominal", header: "Nominal", align: "right", hideOnMobile: true, cell: (h) => <Rp v={h.nominal} /> },
    { key: "sisa", header: "Sisa", align: "right", cell: (h) => <div><Rp v={h.sisa} bold />{Number(h.dalam_giro) > 0 && <p className="text-xs text-warning">giro {rupiahAkt(h.dalam_giro)}</p>}</div> },
    { key: "aksi", header: "", align: "right", cell: (h) => can("hutang.kelola") && h.status === "TERBUKA" && bisaDibayar(h) > 0 ? <Button size="xs" variant="secondary" icon={<Wallet />} onClick={(e) => { e.stopPropagation(); setBayar(h); }}>Bayar</Button> : null },
  ];
  return (
    <>
      <PageHeader title="Utang Pemasok" description="Terbentuk otomatis dari penerimaan barang farmasi & logistik; hutang jasa/umum dicatat manual." actions={can("hutang.kelola") && <><Button variant="secondary" icon={<Layers />} onClick={() => setKolektif(true)}>Bayar kolektif</Button><Button icon={<Plus />} onClick={() => setBaru(true)}>Catat utang</Button></>} />
      <Tabs value={s.tab} onValueChange={(tab) => setS({ tab })} items={[{ value: "daftar", label: "Daftar utang" }, { value: "umur", label: "Umur utang" }, { value: "uangmuka", label: "Uang muka" }]}>
        <TabPanel value="daftar">
          <Card padded={false}>
            <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
              <Select className="w-36" value={s.status} onChange={(e) => setS({ status: e.target.value, page: "1" })} options={[{ value: "TERBUKA", label: "Terbuka" }, { value: "LUNAS", label: "Lunas" }, { value: "SEMUA", label: "Semua" }]} />
              <Select className="w-48" value={s.jt} onChange={(e) => setS({ jt: e.target.value, page: "1" })} options={[{ value: "", label: "Semua jatuh tempo" }, { value: "lewat", label: "Lewat jatuh tempo" }, { value: "7hari", label: "≤ 7 hari lagi" }]} />
              <SearchInput value={s.q} onChange={(q) => setS({ q, page: "1" })} placeholder="Pemasok / faktur" />
              <span className="ml-auto text-sm text-muted">Total sisa: <Rp v={data?.meta.total_sisa ?? 0} bold /></span>
            </div>
            <DataTable columns={columns} rows={data?.data} rowKey={(h) => h.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} onRowClick={(h) => setDetail(h.id)} />
            <Pagination meta={data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border" />
          </Card>
        </TabPanel>
        <TabPanel value="umur"><UmurHutang /></TabPanel>
        <TabPanel value="uangmuka"><UangMukaTab /></TabPanel>
      </Tabs>
      <BayarHutang h={bayar} onDone={() => setBayar(null)} />
      <DetailHutang id={detail} onOpenChange={(o) => !o && setDetail(null)} />
      <HutangBaru open={baru} onOpenChange={setBaru} />
      <BayarKolektif open={kolektif} onOpenChange={setKolektif} />
    </>
  );
}
