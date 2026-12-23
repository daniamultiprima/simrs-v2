"use client";

/**
 * KAS & BANK — saldo rekening, transaksi kas (masuk/keluar/transfer), rekonsiliasi bank.
 * Rekonsiliasi: impor CSV rekening koran → cocokkan otomatis (nominal sama, tanggal ±3 hari)
 * → sisanya dicocokkan manual dengan klik baris kiri lalu kanan.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowLeftRight, Link2, Plus, Printer, Sparkles, Unlink, Upload } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalSingkat, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable } from "@/components/ui/data-table";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/cn";
import { useAkt, useAktAction, useAktMutation, useRekening } from "./api";
import { UangInput } from "@/components/ui/standar-input";
import { AkunCombobox, PeriodeFilter, presetPeriode, RekeningSelect, Rp } from "./components";
import { tampilkanPeringatanAnggaran } from "@/features/anggaran/peringatan-anggaran";
import { toastHasilAksi } from "@/features/persetujuan/api";

type Transaksi = { id: number; no_bukti: string; tanggal: string; jenis: "MASUK" | "KELUAR" | "TRANSFER"; rekening_nama: string; rekening_tujuan_nama: string | null; akun_lawan_kode: string | null; akun_lawan_nama: string | null; jumlah: number; keterangan: string; pihak: string | null; referensi: string | null; no_jurnal: string; jurnal_status: string | null; dibuat_nama: string };

const openPrint = (path: string) => window.open(path, "_blank", "noopener");

function TransaksiBaru({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const awal = () => ({ jenis: "KELUAR" as "MASUK" | "KELUAR" | "TRANSFER", tanggal: toInputDate(), rekening_id: null as number | null, rekening_tujuan_id: null as number | null, akun_lawan_id: null as number | null, unit_id: null as number | null, jumlah: "" as number | "", keterangan: "", pihak: "", referensi: "" });
  const [f, setF] = useState(awal);
  const [err, setErr] = useState<Record<string, string>>({});
  // Form kosong setiap kali dibuka — sebelumnya isian transaksi terakhir tertinggal (risiko transaksi tercatat dobel).
  useEffect(() => {
    if (open) {
      setF(awal());
      setErr({});
    }
  }, [open]);
  const simpan = useAktMutation<Record<string, unknown>, { id: number; no_bukti: string }>("post", "/kas");
  return (
    <Modal open={open} onOpenChange={onOpenChange} size="lg" title="Transaksi kas / bank" onSubmit={async () => {
      if (f.jumlah === "" || !(f.jumlah > 0)) return setErr({ jumlah: f.jumlah === "" ? "Wajib diisi" : "Harus lebih dari 0" });
      setErr({});
      try {
        const r = await simpan.mutateAsync({ ...f, jumlah: f.jumlah, pihak: f.pihak || undefined, referensi: f.referensi || undefined });
        toastHasilAksi(r, () => toast.success(`${r.no_bukti} dicatat & dijurnal`, { action: { label: "Cetak bukti", onClick: () => openPrint(`/cetak/bukti-kas/${r.id}`) } }));
        tampilkanPeringatanAnggaran(r);
        onOpenChange(false);
      } catch (e) { toastGagal(e, { setFields: setErr }); }
    }} footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={simpan.isPending}>Simpan</Button></>}>
      <div className="mb-4 flex gap-2">
        {(["MASUK", "KELUAR", "TRANSFER"] as const).map((j) => (
          <button key={j} type="button" onClick={() => setF({ ...f, jenis: j })} className={cn("flex-1 rounded-lg border px-3 py-2 text-sm font-semibold", f.jenis === j ? "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300" : "border-border-strong")}>
            {j === "MASUK" ? "Kas masuk" : j === "KELUAR" ? "Kas keluar" : "Transfer"}
          </button>
        ))}
      </div>
      <FormGrid cols={2}>
        <Field label="Tanggal"><Input type="date" value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value })} /></Field>
        <Field label={f.jenis === "TRANSFER" ? "Dari rekening" : "Rekening"} error={err.rekening_id}><RekeningSelect value={f.rekening_id} onChange={(v) => setF({ ...f, rekening_id: v })} invalid={!!err.rekening_id} /></Field>
        {f.jenis === "TRANSFER" ? (
          <Field label="Ke rekening" error={err.rekening_tujuan_id}><RekeningSelect value={f.rekening_tujuan_id} onChange={(v) => setF({ ...f, rekening_tujuan_id: v })} /></Field>
        ) : (
          <Field label={f.jenis === "MASUK" ? "Akun pendapatan / sumber" : "Akun beban / tujuan"} error={err.akun_lawan_id}><AkunCombobox value={f.akun_lawan_id} onChange={(v) => setF({ ...f, akun_lawan_id: v })} /></Field>
        )}
        <Field label="Jumlah" required error={err.jumlah}><UangInput desimal={2} value={f.jumlah} invalid={!!err.jumlah} onChange={(v) => setF({ ...f, jumlah: v })} /></Field>
        <Field label={f.jenis === "MASUK" ? "Diterima dari" : f.jenis === "KELUAR" ? "Dibayarkan kepada" : "Disetor / ditransfer oleh"} error={err.pihak} hint="Dicetak di bukti kas"><Input value={f.pihak} maxLength={120} onChange={(e) => setF({ ...f, pihak: e.target.value })} /></Field>
        <Field label="No. cek / slip / referensi" error={err.referensi}><Input value={f.referensi} maxLength={60} onChange={(e) => setF({ ...f, referensi: e.target.value })} /></Field>
        <Field label="Keterangan" className="sm:col-span-2" error={err.keterangan}><Input value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} /></Field>
      </FormGrid>
    </Modal>
  );
}

function Rekonsiliasi() {
  const awal = presetPeriode("bulan");
  const [rekening, setRekening] = useState<number | null>(null);
  const [p, setP] = useState(awal);
  const [csv, setCsv] = useState("");
  const [pilihBank, setPilihBank] = useState<number | null>(null);
  const { data, isLoading } = useAkt<{
    ringkasan: { saldo_buku: number; mutasi_bank_bersih: number; belum_cocok_bank: number; belum_cocok_buku: number; nilai_belum_cocok_bank: number; nilai_belum_cocok_buku: number };
    mutasi: { id: number; tanggal: string; keterangan: string; debit: number; kredit: number; jurnal_detail_id: number | null; no_jurnal: string | null }[];
    buku: { jurnal_detail_id: number; no_jurnal: string; tanggal: string; keterangan: string; debit: number; kredit: number; mutasi_id: number | null }[];
  }>("/rekonsiliasi", { rekening_id: rekening, dari: p.dari, sampai: p.sampai }, { enabled: Boolean(rekening) });
  const aksi = useAktAction<{ dicocokkan?: number; diimpor?: number; duplikat?: number }>();
  const lepas = useAktMutation<number>("delete", (id) => `/rekonsiliasi/${id}`);

  const run = async (path: string, body: unknown, ok: (r: { dicocokkan?: number; diimpor?: number; duplikat?: number }) => string) => {
    try { const r = await aksi.mutateAsync({ path, body }); toast.success(ok(r)); return true; } catch (e) { toastGagal(e); return false; }
  };
  const onFile = async (file: File | undefined) => file && setCsv(await file.text());

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Rekening bank" className="w-72"><RekeningSelect value={rekening} onChange={setRekening} /></Field>
          <PeriodeFilter dari={p.dari} sampai={p.sampai} onChange={setP} />
          {rekening && <Button variant="secondary" icon={<Sparkles />} loading={aksi.isPending} onClick={() => run("/rekonsiliasi/otomatis", { rekening_id: rekening, ...p }, (r) => `${r.dicocokkan} baris dicocokkan otomatis`)}>Cocokkan otomatis</Button>}
        </div>
        {rekening && (
          <div className="mt-4 grid gap-3 md:grid-cols-[1fr_auto]">
            <Field label="Impor mutasi rekening koran (CSV: tanggal, keterangan, debit, kredit)" hint="Pilih file .csv dari internet banking, atau tempel isinya.">
              <div className="space-y-2">
                <input type="file" accept=".csv,text/csv" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} className="text-sm" aria-label="Pilih file CSV mutasi bank" />
                <Textarea rows={3} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder="Tanggal;Keterangan;Debit;Kredit&#10;04/11/2026;BIAYA ADM;6.500,00;0" className="font-mono text-xs" />
              </div>
            </Field>
            <div className="flex items-end"><Button icon={<Upload />} disabled={csv.length < 10} loading={aksi.isPending} onClick={() => run("/rekonsiliasi/impor", { rekening_id: rekening, csv }, (r) => `${r.diimpor} mutasi diimpor${r.duplikat ? `, ${r.duplikat} duplikat dilewati` : ""}`).then((ok) => ok && setCsv(""))}>Impor</Button></div>
          </div>
        )}
      </Card>
      {!rekening ? null : isLoading || !data ? <Spinner /> : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard label="Saldo buku per akhir periode" value={<Rp v={data.ringkasan.saldo_buku} />} />
            <StatCard label="Mutasi bank belum cocok" value={data.ringkasan.belum_cocok_bank} hint={<Rp v={data.ringkasan.nilai_belum_cocok_bank} />} tone="warning" />
            <StatCard label="Transaksi buku belum cocok" value={data.ringkasan.belum_cocok_buku} hint={<Rp v={data.ringkasan.nilai_belum_cocok_buku} />} tone="info" />
          </div>
          {pilihBank && <Alert tone="info">Mutasi bank dipilih — klik transaksi buku di kanan dengan nominal yang sama untuk mencocokkan.</Alert>}
          <div className="grid gap-4 xl:grid-cols-2">
            <Card padded={false}>
              <CardHeader className="p-4 pb-0" title="Rekening koran (bank)" />
              <ul className="divide-y divide-border">
                {data.mutasi.map((m) => (
                  <li key={m.id} onClick={() => !m.jurnal_detail_id && setPilihBank(pilihBank === m.id ? null : m.id)} className={cn("flex items-center gap-3 px-4 py-2 text-sm", !m.jurnal_detail_id && "cursor-pointer hover:bg-surface-2", pilihBank === m.id && "bg-primary-soft")}>
                    <span className="w-20 shrink-0 text-xs text-muted">{tanggalSingkat(m.tanggal)}</span>
                    <span className="min-w-0 flex-1 truncate">{m.keterangan}</span>
                    <Rp v={m.kredit ? m.kredit : -m.debit} />
                    {m.jurnal_detail_id ? (
                      <Button variant="ghost" size="icon-sm" aria-label="Lepas pencocokan" title={`Cocok dengan ${m.no_jurnal}`} onClick={async (e) => { e.stopPropagation(); try { await lepas.mutateAsync(m.id); toast.success("Pencocokan dilepas"); } catch (err) { toastGagal(err); } }}><Unlink /></Button>
                    ) : <span className="w-8" />}
                  </li>
                ))}
                {data.mutasi.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted">Belum ada mutasi diimpor untuk periode ini.</li>}
              </ul>
            </Card>
            <Card padded={false}>
              <CardHeader className="p-4 pb-0" title="Buku besar (sistem)" />
              <ul className="divide-y divide-border">
                {data.buku.map((b) => (
                  <li key={b.jurnal_detail_id} onClick={() => pilihBank && !b.mutasi_id && run("/rekonsiliasi/cocokkan", { mutasi_id: pilihBank, jurnal_detail_id: b.jurnal_detail_id }, () => "Dicocokkan").then(() => setPilihBank(null))}
                    className={cn("flex items-center gap-3 px-4 py-2 text-sm", b.mutasi_id ? "text-subtle" : pilihBank && "cursor-pointer hover:bg-primary-soft")}>
                    <span className="w-20 shrink-0 text-xs text-muted">{tanggalSingkat(b.tanggal)}</span>
                    <span className="min-w-0 flex-1 truncate">{b.no_jurnal} · {b.keterangan}</span>
                    <Rp v={b.debit ? b.debit : -b.kredit} />
                    {b.mutasi_id ? <Link2 className="size-4 text-success" aria-label="Sudah cocok" /> : <span className="w-4" />}
                  </li>
                ))}
                {data.buku.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted">Tidak ada transaksi buku pada periode ini.</li>}
              </ul>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

export function KasBankPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState("saldo");
  const [baru, setBaru] = useState(false);
  const awal = presetPeriode("bulan");
  const [p, setP] = useState(awal);
  const [rek, setRek] = useState<number | null>(null);
  const rekening = useRekening();
  const trx = useAkt<Transaksi[]>("/kas", { dari: p.dari, sampai: p.sampai, rekening_id: rek });
  return (
    <>
      <PageHeader title="Kas & Bank" description="Saldo rekening, kas masuk/keluar, transfer antar rekening, dan rekonsiliasi rekening koran." actions={can("kasbank.kelola") && <Button icon={<Plus />} onClick={() => setBaru(true)}>Transaksi</Button>} />
      <Tabs value={tab} onValueChange={setTab} items={[{ value: "saldo", label: "Saldo rekening" }, { value: "transaksi", label: "Transaksi" }, { value: "rekon", label: "Rekonsiliasi bank", icon: <ArrowLeftRight /> }]}>
        <TabPanel value="saldo">
          {!rekening.data ? <Spinner /> : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {rekening.data.map((r) => (
                <StatCard key={r.id} label={`${r.nama}${r.no_rekening ? ` · ${r.no_rekening}` : ""}`} value={<Rp v={r.saldo} />} hint={`${r.jenis} · akun ${r.akun_kode}${r.aktif ? "" : " · nonaktif"}`} tone={r.jenis === "BANK" ? "info" : "primary"} />
              ))}
            </div>
          )}
        </TabPanel>
        <TabPanel value="transaksi">
          <Card padded={false}>
            <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
              <PeriodeFilter dari={p.dari} sampai={p.sampai} onChange={setP} />
              <Select className="w-64" value={rek ?? ""} onChange={(e) => setRek(e.target.value ? Number(e.target.value) : null)} options={[{ value: "", label: "Semua rekening" }, ...(rekening.data ?? []).map((r) => ({ value: r.id, label: r.nama }))]} />
            </div>
            <DataTable rows={trx.data} loading={trx.isLoading} rowKey={(t) => t.id} columns={[
              { key: "tgl", header: "Tanggal", cell: (t) => tanggalSingkat(t.tanggal) },
              { key: "no", header: "No. bukti", cell: (t) => <div><span className={cn("tabular font-semibold", t.jurnal_status === "DIBATALKAN" && "line-through")}>{t.no_bukti}</span>{t.jurnal_status === "DIBATALKAN" && <Badge tone="danger" className="ml-2">Dibatalkan</Badge>}</div> },
              { key: "ket", header: "Keterangan", cell: (t) => <div><p>{t.keterangan}</p>{t.pihak && <p className="text-xs">{t.jenis === "MASUK" ? "Dari" : t.jenis === "KELUAR" ? "Kepada" : "Oleh"} {t.pihak}{t.referensi ? ` · ref ${t.referensi}` : ""}</p>}<p className="text-xs text-muted">{t.jenis === "TRANSFER" ? `${t.rekening_nama} → ${t.rekening_tujuan_nama}` : `${t.rekening_nama} · ${t.akun_lawan_kode} ${t.akun_lawan_nama}`}</p></div> },
              { key: "jml", header: "Jumlah", align: "right", cell: (t) => <Rp v={t.jenis === "KELUAR" ? -t.jumlah : t.jumlah} bold /> },
              { key: "cetak", header: "", cell: (t) => <Button variant="ghost" size="icon-sm" aria-label={`Cetak bukti ${t.no_bukti}`} onClick={() => openPrint(`/cetak/bukti-kas/${t.id}`)}><Printer /></Button> },
            ]} />
          </Card>
        </TabPanel>
        <TabPanel value="rekon"><Rekonsiliasi /></TabPanel>
      </Tabs>
      <TransaksiBaru open={baru} onOpenChange={setBaru} />
    </>
  );
}
