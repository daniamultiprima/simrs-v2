"use client";

/**
 * REGISTER GIRO & CEK — metode "dibukukan saat cair" (backend akuntansi/giro.js).
 *  - Didaftarkan  : alokasi ke utang (keluar) / piutang (masuk) dicadangkan, BELUM dijurnal.
 *  - Cair         : dijurnal sebagai pembayaran utang kolektif / penerimaan piutang pada tanggal cair.
 *  - Ditolak/batal sebelum cair : cadangan dilepas, tanpa jurnal.
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Ban, CheckCircle2, Plus, Printer, XCircle } from "lucide-react";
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
import { Combobox } from "@/components/ui/combobox";
import { useConfirm } from "@/components/ui/confirm";
import { UangInput } from "@/components/ui/standar-input";
import { toastHasilAksi } from "@/features/persetujuan/api";
import { useAkt, useAktAction, useAktList } from "./api";
import { RekeningSelect, Rp, rupiahAkt } from "./components";
import { bacaAlokasi, PemasokCombobox, PilihUtang, type UtangTerbuka } from "./hutang-lanjut";

type Arah = "MASUK" | "KELUAR";
type StatusGiro = "TERDAFTAR" | "CAIR" | "DITOLAK" | "BATAL";
type Giro = {
  id: number; no_registrasi: string; arah: Arah; jenis: "GIRO" | "CEK"; no_warkat: string; bank: string; tanggal: string; jatuh_tempo: string; nominal: number;
  pihak: string; rekening_nama: string; keterangan: string | null; status: StatusGiro; tanggal_cair: string | null; no_jurnal: string | null; alasan: string | null; hari_lagi: number;
};
type GiroDetail = Giro & {
  rekening_bank: string | null; no_rekening: string | null; jurnal_status: string | null; dibuat_nama: string | null; diputus_nama: string | null; pembayaran_id: number | null;
  alokasi: { id: number; ref_tipe: "hutang" | "piutang"; ref_id: number; jumlah: number; no_ref: string; dokumen: string | null; sisa: number; ref_status: string; nama: string | null }[];
};
type PiutangTerbuka = { id: number; no_tagihan: string | null; pasien_nama: string | null; tanggal: string; sisa: number; dalam_giro: number };

const TONE: Record<StatusGiro, "info" | "success" | "danger" | "neutral"> = { TERDAFTAR: "info", CAIR: "success", DITOLAK: "danger", BATAL: "neutral" };
const sen = (v: number | "" | undefined) => Math.round(Number(v || 0) * 100);

function PilihPiutang({ penjamin, nilai, setNilai }: { penjamin: number | null; nilai: Record<number, number | "">; setNilai: (n: Record<number, number | "">) => void }) {
  const { data, isLoading } = useAkt<PiutangTerbuka[]>("/piutang", { status: "TERBUKA", porsi: "PENJAMIN", penjamin_id: penjamin ?? 0, limit: 100, sort: "tanggal", dir: "asc" }, { enabled: Boolean(penjamin) });
  if (!penjamin) return <p className="py-4 text-center text-sm text-muted">Pilih penjamin untuk menampilkan piutang terbuka.</p>;
  if (isLoading) return <Spinner />;
  const rows = data ?? [];
  return (
    <table className="w-full text-sm">
      <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">Tagihan</th><th className="text-left">Pasien</th><th className="text-right">Bisa diterima</th><th className="w-52 text-right">Dialokasikan</th></tr></thead>
      <tbody>
        {rows.length === 0 && <tr><td colSpan={4} className="py-6 text-center text-muted">Tidak ada piutang terbuka untuk penjamin ini.</td></tr>}
        {rows.map((p) => {
          const maks = Math.max(0, (sen(p.sisa) - sen(p.dalam_giro)) / 100);
          return (
            <tr key={p.id} className="border-b border-border/60">
              <td className="py-1.5 tabular">{p.no_tagihan ?? `#${p.id}`} <span className="text-xs text-muted">{tanggalSingkat(p.tanggal)}</span></td>
              <td>{p.pasien_nama}</td>
              <td className="text-right"><Rp v={maks} />{Number(p.dalam_giro) > 0 && <p className="text-xs text-warning">giro lain {rupiahAkt(p.dalam_giro)}</p>}</td>
              <td className="py-1"><div className="flex items-center justify-end gap-1"><UangInput desimal={2} className="w-36 text-right" value={nilai[p.id] ?? ""} invalid={sen(nilai[p.id]) > sen(maks)} onChange={(x) => setNilai({ ...nilai, [p.id]: x })} /><Button variant="ghost" size="xs" disabled={!(maks > 0)} onClick={() => setNilai({ ...nilai, [p.id]: maks })}>Penuh</Button></div></td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function DaftarGiro({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const arahBoleh = ([["KELUAR", "hutang.kelola"], ["MASUK", "piutang.kelola"]] as const).filter(([, izin]) => can(izin)).map(([a]) => a);
  const awal = () => ({ arah: (arahBoleh[0] ?? "KELUAR") as Arah, jenis: "GIRO" as "GIRO" | "CEK", no_warkat: "", bank: "", tanggal: toInputDate(), jatuh_tempo: toInputDate(), nominal: "" as number | "", pihak: "", rekening_id: null as number | null, keterangan: "" });
  const [f, setF] = useState(awal);
  const [pemasok, setPemasok] = useState<string | null>(null);
  const [penjamin, setPenjamin] = useState<number | null>(null);
  const [nilai, setNilai] = useState<Record<number, number | "">>({});
  const [err, setErr] = useState<Record<string, string>>({});
  const utang = useAkt<UtangTerbuka[]>("/hutang", { status: "TERBUKA", pemasok: pemasok ?? "", limit: 100, sort: "jatuh_tempo", dir: "asc" }, { enabled: open && f.arah === "KELUAR" && Boolean(pemasok) });
  const kirim = useAktAction();
  useEffect(() => {
    if (open) {
      setF(awal());
      setPemasok(null);
      setPenjamin(null);
      setNilai({});
      setErr({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const alok = useMemo(() => Object.entries(nilai).filter(([, v]) => sen(v) > 0).map(([id, v]) => ({ ref_id: Number(id), jumlah: Number(v) })), [nilai]);
  const total = alok.reduce((a, x) => a + sen(x.jumlah), 0) / 100;
  const selisih = f.nominal !== "" && sen(total) !== sen(f.nominal);
  return (
    <Modal open={open} onOpenChange={onOpenChange} size="xl" title="Daftarkan giro / cek" description="Belum dijurnal sampai cair. Utang/piutang yang dialokasikan dicadangkan agar tidak dibayar dua kali."
      onSubmit={async () => {
        const e: Record<string, string> = {};
        if (!f.no_warkat.trim()) e.no_warkat = "Wajib diisi";
        if (!f.bank.trim()) e.bank = "Wajib diisi";
        if (f.nominal === "" || !(f.nominal > 0)) e.nominal = "Harus lebih dari 0";
        if (!f.rekening_id) e.rekening_id = "Pilih rekening bank";
        if (f.jatuh_tempo < f.tanggal) e.jatuh_tempo = "Tidak boleh sebelum tanggal warkat";
        if (f.arah === "MASUK" && !f.pihak.trim()) e.pihak = "Wajib diisi";
        if (!alok.length) e.alokasi = f.arah === "KELUAR" ? "Alokasikan ke minimal satu utang" : "Alokasikan ke minimal satu piutang";
        else if (selisih) e.alokasi = `Total alokasi ${rupiahAkt(total)} harus sama dengan nominal ${rupiahAkt(f.nominal)}`;
        if (f.arah === "KELUAR" && bacaAlokasi(Object.fromEntries(alok.map((a) => [a.ref_id, a.jumlah])), utang.data).lebih) e.alokasi = "Ada alokasi yang melebihi sisa yang bisa dibayar";
        setErr(e);
        if (Object.keys(e).length) return;
        try {
          const r = await kirim.mutateAsync({ path: "/giro", body: { ...f, no_warkat: f.no_warkat.trim(), bank: f.bank.trim(), pihak: f.arah === "MASUK" ? f.pihak.trim() : null, keterangan: f.keterangan || null, alokasi: alok } });
          toastHasilAksi(r, () => toast.success("Warkat didaftarkan — dijurnal saat cair"));
          onOpenChange(false);
        } catch (x) { toastGagal(x, { setFields: setErr }); }
      }}
      footer={<><span className={`mr-auto text-sm ${selisih ? "text-danger" : ""}`}>Alokasi: <Rp v={total} bold /> {f.nominal !== "" && `dari ${rupiahAkt(f.nominal)}`}</span><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={kirim.isPending}>Daftarkan</Button></>}>
      <FormGrid cols={4}>
        <Field label="Arah"><Select value={f.arah} onChange={(e) => { setF({ ...f, arah: e.target.value as Arah }); setNilai({}); }} options={arahBoleh.map((a) => ({ value: a, label: a === "KELUAR" ? "Keluar — bayar pemasok" : "Masuk — dari penjamin/perusahaan" }))} /></Field>
        <Field label="Jenis"><Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value as "GIRO" | "CEK" })} options={[{ value: "GIRO", label: "Bilyet giro" }, { value: "CEK", label: "Cek" }]} /></Field>
        <Field label="No. warkat" required error={err.no_warkat}><Input value={f.no_warkat} invalid={!!err.no_warkat} onChange={(e) => setF({ ...f, no_warkat: e.target.value })} /></Field>
        <Field label="Bank penerbit" required error={err.bank}><Input value={f.bank} invalid={!!err.bank} onChange={(e) => setF({ ...f, bank: e.target.value })} placeholder="Mis. BCA" /></Field>
        <Field label={f.arah === "KELUAR" ? "Tanggal terbit" : "Tanggal terima"}><Input type="date" value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value })} /></Field>
        <Field label="Tanggal efektif / jatuh tempo" error={err.jatuh_tempo} hint="Cek: sama dengan tanggal terbit"><Input type="date" value={f.jatuh_tempo} onChange={(e) => setF({ ...f, jatuh_tempo: e.target.value })} /></Field>
        <Field label="Nominal" required error={err.nominal}><UangInput desimal={2} value={f.nominal} invalid={!!err.nominal} onChange={(v) => setF({ ...f, nominal: v })} /></Field>
        <Field label={f.arah === "KELUAR" ? "Rekening yang didebit" : "Disetor ke rekening"} required error={err.rekening_id}><RekeningSelect value={f.rekening_id} invalid={!!err.rekening_id} onChange={(v) => setF({ ...f, rekening_id: v })} /></Field>
        {f.arah === "KELUAR" ? (
          <Field label="Pemasok" className="sm:col-span-2"><PemasokCombobox value={pemasok} onChange={(v) => { setPemasok(v); setNilai({}); }} /></Field>
        ) : (
          <>
            <Field label="Penjamin (piutang)"><Combobox<number> endpoint="/master/penjamin/options" value={penjamin} onChange={(v, o) => { setPenjamin(v); setNilai({}); if (o && !f.pihak) setF((x) => ({ ...x, pihak: String(o.label) })); }} /></Field>
            <Field label="Nama pembayar" required error={err.pihak}><Input value={f.pihak} invalid={!!err.pihak} onChange={(e) => setF({ ...f, pihak: e.target.value })} /></Field>
          </>
        )}
        <Field label="Keterangan" className="sm:col-span-2"><Input value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} /></Field>
      </FormGrid>
      {err.alokasi && <Alert tone="danger" className="mt-3">{err.alokasi}</Alert>}
      <div className="mt-3">
        {f.arah === "KELUAR"
          ? <PilihUtang pemasok={pemasok} nilai={nilai} setNilai={setNilai} batas={f.nominal === "" ? undefined : Number(f.nominal)} />
          : <PilihPiutang penjamin={penjamin} nilai={nilai} setNilai={setNilai} />}
      </div>
    </Modal>
  );
}

function DetailGiro({ id, onOpenChange }: { id: number | null; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const aksi = useAktAction();
  const { data: g } = useAkt<GiroDetail>(`/giro/${id}`, undefined, { enabled: Boolean(id) });
  const [tglCair, setTglCair] = useState(toInputDate());
  useEffect(() => {
    if (g) setTglCair(String(g.jatuh_tempo).slice(0, 10) > toInputDate() ? String(g.jatuh_tempo).slice(0, 10) : toInputDate());
  }, [g]);
  const boleh = g ? can(g.arah === "KELUAR" ? "hutang.kelola" : "piutang.kelola") : false;
  const lepas = async (jenis: "tolak" | "batal") => {
    const r = await confirm({
      title: jenis === "tolak" ? `Warkat ${g!.no_warkat} ditolak bank?` : `Batalkan warkat ${g!.no_warkat}?`,
      description: "Cadangan alokasi dilepas; tidak ada jurnal karena warkat belum dibukukan.",
      tone: "danger", confirmText: jenis === "tolak" ? "Tandai ditolak" : "Batalkan", reason: true, reasonLabel: jenis === "tolak" ? "Alasan penolakan (mis. dana tidak cukup)" : "Alasan pembatalan",
    });
    if (!r || r === true) return;
    try {
      await aksi.mutateAsync({ path: `/giro/${g!.id}/${jenis}`, body: { alasan: r.reason } });
      toast.success(jenis === "tolak" ? "Warkat ditandai ditolak" : "Warkat dibatalkan");
    } catch (x) { toastGagal(x); }
  };
  return (
    <Drawer open={Boolean(id)} onOpenChange={onOpenChange} title={g ? `${g.jenis === "CEK" ? "Cek" : "Giro"} ${g.no_warkat}` : "Giro / cek"} description={g ? `${g.no_registrasi} · ${g.arah === "KELUAR" ? "keluar ke" : "masuk dari"} ${g.pihak}` : ""}>
      {!g ? <Spinner /> : (
        <div className="space-y-5">
          <DescList cols={3} items={[
            { label: "Status", value: <Badge tone={TONE[g.status]}>{g.status}</Badge> }, { label: "Bank penerbit", value: g.bank }, { label: "Nominal", value: <Rp v={g.nominal} bold /> },
            { label: "Tanggal", value: tanggalSingkat(g.tanggal) }, { label: "Efektif / jatuh tempo", value: tanggalSingkat(g.jatuh_tempo) }, { label: "Rekening", value: [g.rekening_nama, g.no_rekening].filter(Boolean).join(" · ") },
            { label: "Dicatat oleh", value: g.dibuat_nama }, { label: "Cair", value: g.tanggal_cair ? tanggalSingkat(g.tanggal_cair) : "-" }, { label: "Jurnal", value: g.no_jurnal ? `${g.no_jurnal}${g.jurnal_status === "DIBATALKAN" ? " (dibatalkan)" : ""}` : "-" },
          ]} />
          {g.keterangan && <p className="text-sm text-muted">{g.keterangan}</p>}
          {g.alasan && <Alert tone={g.status === "DITOLAK" ? "danger" : "warning"}>{g.status === "DITOLAK" ? "Ditolak" : "Dibatalkan"}{g.diputus_nama ? ` oleh ${g.diputus_nama}` : ""}: {g.alasan}</Alert>}
          <table className="w-full text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">{g.arah === "KELUAR" ? "Utang" : "Piutang"}</th><th className="text-left">Dokumen</th><th className="text-right">Sisa saat ini</th><th className="text-right">Dialokasikan</th></tr></thead>
            <tbody>{g.alokasi.map((a) => <tr key={a.id} className="border-b border-border/60"><td className="py-1.5 tabular">{a.no_ref}</td><td>{a.dokumen ?? "-"}{a.nama ? <span className="text-xs text-muted"> · {a.nama}</span> : null}</td><td className="text-right"><Rp v={a.sisa} muted /></td><td className="text-right"><Rp v={a.jumlah} /></td></tr>)}</tbody>
          </table>
          {g.status === "TERDAFTAR" && boleh && (
            <div className="space-y-3 rounded-xl border border-border p-3">
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Tanggal cair (kliring berhasil)" className="w-56"><Input type="date" value={tglCair} min={String(g.jatuh_tempo).slice(0, 10)} onChange={(e) => setTglCair(e.target.value)} /></Field>
                <Button icon={<CheckCircle2 />} loading={aksi.isPending} onClick={async () => {
                  if (!(await confirm({ title: `Cairkan ${g.no_warkat} ${rupiahAkt(g.nominal)}?`, description: g.arah === "KELUAR" ? `Dijurnal sebagai pembayaran utang ${g.pihak} dari ${g.rekening_nama} tanggal ${tglCair}.` : `Dijurnal sebagai penerimaan piutang ke ${g.rekening_nama} tanggal ${tglCair}.`, confirmText: "Cairkan" }))) return;
                  try {
                    await aksi.mutateAsync({ path: `/giro/${g.id}/cair`, body: { tanggal: tglCair } });
                    toast.success("Warkat cair & dijurnal");
                  } catch (x) { toastGagal(x); }
                }}>Cair</Button>
                <Button variant="danger-ghost" icon={<XCircle />} onClick={() => lepas("tolak")}>Ditolak bank</Button>
                <Button variant="ghost" icon={<Ban />} onClick={() => lepas("batal")}>Batalkan</Button>
              </div>
              {g.hari_lagi > 0 && <p className="text-xs text-muted">Warkat baru efektif {g.hari_lagi} hari lagi — belum bisa dicairkan sebelum {tanggalSingkat(g.jatuh_tempo)}.</p>}
            </div>
          )}
          {g.status === "CAIR" && (
            <Alert tone="info">
              Bila warkat ternyata ditolak setelah dibukukan, batalkan {g.arah === "KELUAR" ? "pembayarannya dari kartu utang (riwayat pembayaran → Batalkan)" : "jurnal penerimaannya dari menu Jurnal Umum"} — giro otomatis berstatus BATAL.
              {g.arah === "KELUAR" && g.pembayaran_id && <Button variant="ghost" size="xs" icon={<Printer />} className="ml-2" onClick={() => window.open(`/cetak/bayar-hutang/${g.pembayaran_id}`, "_blank", "noopener")}>Cetak bukti pembayaran</Button>}
            </Alert>
          )}
        </div>
      )}
    </Drawer>
  );
}

export function GiroPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ arah: "", status: "TERDAFTAR", siap: "", q: "", page: "1" });
  const { data, isLoading, error, refetch } = useAktList<Giro, { terdaftar_masuk: number; terdaftar_keluar: number }>("/giro", { arah: s.arah, status: s.status, siap: s.siap, q: s.q, page: s.page, limit: 30 });
  const [baru, setBaru] = useState(false);
  const [detail, setDetail] = useState<number | null>(null);
  const columns: Column<Giro>[] = [
    { key: "no", header: "Warkat", cell: (g) => <div><p className="tabular font-semibold">{g.jenis === "CEK" ? "Cek" : "Giro"} {g.no_warkat}</p><p className="text-xs text-muted">{g.no_registrasi} · {g.bank}</p></div> },
    { key: "arah", header: "Arah", cell: (g) => <Badge tone={g.arah === "MASUK" ? "success" : "warning"}>{g.arah === "MASUK" ? "Masuk" : "Keluar"}</Badge> },
    { key: "pihak", header: "Pihak", cell: (g) => g.pihak },
    { key: "jt", header: "Efektif", cell: (g) => <span>{tanggalSingkat(g.jatuh_tempo)}{g.status === "TERDAFTAR" && (g.hari_lagi <= 0 ? <Badge tone="info" className="ml-2">siap cair</Badge> : <span className="ml-2 text-xs text-muted">{g.hari_lagi} hr lagi</span>)}</span> },
    { key: "nominal", header: "Nominal", align: "right", cell: (g) => <Rp v={g.nominal} bold /> },
    { key: "status", header: "Status", cell: (g) => <div><Badge tone={TONE[g.status]}>{g.status}</Badge>{g.tanggal_cair && <p className="text-xs text-muted">{tanggalSingkat(g.tanggal_cair)}</p>}</div> },
  ];
  return (
    <>
      <PageHeader title="Giro & Cek" description="Register warkat masuk (dari penjamin/perusahaan) & keluar (ke pemasok). Dijurnal saat cair; sebelum itu utang/piutang yang dialokasikan dicadangkan." actions={(can("hutang.kelola") || can("piutang.kelola")) && <Button icon={<Plus />} onClick={() => setBaru(true)}>Daftarkan warkat</Button>} />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Select className="w-36" value={s.arah} onChange={(e) => setS({ arah: e.target.value, page: "1" })} options={[{ value: "", label: "Semua arah" }, { value: "MASUK", label: "Masuk" }, { value: "KELUAR", label: "Keluar" }]} />
          <Select className="w-36" value={s.status} onChange={(e) => setS({ status: e.target.value, page: "1" })} options={[{ value: "TERDAFTAR", label: "Terdaftar" }, { value: "CAIR", label: "Cair" }, { value: "DITOLAK", label: "Ditolak" }, { value: "BATAL", label: "Batal" }, { value: "SEMUA", label: "Semua" }]} />
          <Switch checked={s.siap === "1"} onChange={(v) => setS({ siap: v ? "1" : "", page: "1" })} label="Siap cair" />
          <SearchInput value={s.q} onChange={(q) => setS({ q, page: "1" })} placeholder="No. warkat / pihak / bank" />
          <span className="ml-auto text-sm text-muted">Belum cair — masuk <Rp v={data?.meta.terdaftar_masuk ?? 0} bold /> · keluar <Rp v={data?.meta.terdaftar_keluar ?? 0} bold /></span>
        </div>
        <DataTable columns={columns} rows={data?.data} rowKey={(g) => g.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} onRowClick={(g) => setDetail(g.id)} empty={<p className="py-8 text-center text-sm text-muted">Tidak ada warkat.</p>} />
        <Pagination meta={data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border" />
      </Card>
      <DaftarGiro open={baru} onOpenChange={setBaru} />
      <DetailGiro id={detail} onOpenChange={(o) => !o && setDetail(null)} />
    </>
  );
}
