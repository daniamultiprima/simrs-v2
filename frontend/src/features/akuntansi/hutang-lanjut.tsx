"use client";

/**
 * UTANG PEMASOK (lanjutan) — pembayaran kolektif, uang muka pemasok, tabel pemilihan utang (dipakai juga oleh
 * register giro keluar). Backend: akuntansi/hutang-lanjut.js.
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Ban, HandCoins, Plus, Printer, Undo2 } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalSingkat, toInputDate } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { Card, DescList } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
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

export type UtangTerbuka = { id: number; no_hutang: string; no_faktur: string | null; tanggal: string; jatuh_tempo: string; sisa: number; dalam_giro: number; lewat_hari: number };

const sen = (v: number | "" | undefined) => Math.round(Number(v || 0) * 100);
/** Sisa yang masih bisa dibayar = sisa − bagian yang sedang dibayar dengan giro/cek belum cair. */
export const tersedia = (h: UtangTerbuka) => Math.max(0, (sen(h.sisa) - sen(h.dalam_giro)) / 100);

/** Combobox nama pemasok (utang / uang muka terbuka). */
export function PemasokCombobox({ value, onChange, invalid }: { value: string | null; onChange: (v: string | null) => void; invalid?: boolean }) {
  return (
    <Combobox<string>
      endpoint="/akuntansi/hutang-pemasok/options"
      value={value}
      initialLabel={value ?? undefined}
      onChange={(v) => onChange(v)}
      invalid={invalid}
      placeholder="Cari pemasok"
    />
  );
}

/**
 * Tabel utang terbuka satu pemasok + isian jumlah per utang. `nilai` = { hutang_id: jumlah }.
 * Kolom "Bisa dibayar" sudah dikurangi cadangan giro/cek yang belum cair.
 */
export function PilihUtang({ pemasok, nilai, setNilai, batas }: { pemasok: string | null; nilai: Record<number, number | "">; setNilai: (n: Record<number, number | "">) => void; batas?: number }) {
  const { data, isLoading } = useAkt<UtangTerbuka[]>("/hutang", { status: "TERBUKA", pemasok: pemasok ?? "", limit: 100, sort: "jatuh_tempo", dir: "asc" }, { enabled: Boolean(pemasok) });
  const rows = pemasok ? data ?? [] : [];
  const total = Object.values(nilai).reduce<number>((a, v) => a + sen(v), 0) / 100;
  if (!pemasok) return <p className="py-4 text-center text-sm text-muted">Pilih pemasok untuk menampilkan utang terbuka.</p>;
  if (isLoading) return <Spinner />;
  /** Isi otomatis dari utang terlama sampai `batas` (mis. sisa uang muka / nominal giro) habis. */
  const isiOtomatis = () => {
    let sisa = batas != null ? sen(batas) : Number.POSITIVE_INFINITY;
    const n: Record<number, number | ""> = {};
    for (const h of rows) {
      if (sisa <= 0) break;
      const ambil = Math.min(sen(tersedia(h)), sisa);
      if (ambil > 0) n[h.id] = ambil / 100;
      sisa -= ambil;
    }
    setNilai(n);
  };
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead className="border-b border-border text-xs uppercase text-muted">
          <tr><th className="py-2 text-left">Utang / faktur</th><th className="text-left">Jatuh tempo</th><th className="text-right">Sisa</th><th className="text-right">Bisa dibayar</th><th className="w-52 text-right">Dibayar</th></tr>
        </thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-muted">Tidak ada utang terbuka untuk pemasok ini.</td></tr>}
          {rows.map((h) => {
            const maks = tersedia(h);
            const v = nilai[h.id] ?? "";
            const lebih = v !== "" && sen(v) > sen(maks);
            return (
              <tr key={h.id} className="border-b border-border/60">
                <td className="py-1.5"><p className="tabular font-semibold">{h.no_hutang}</p><p className="text-xs text-muted">{h.no_faktur ?? "-"}</p></td>
                <td className={h.lewat_hari > 0 ? "text-danger" : ""}>{tanggalSingkat(h.jatuh_tempo)}</td>
                <td className="text-right"><Rp v={h.sisa} /></td>
                <td className="text-right"><Rp v={maks} />{Number(h.dalam_giro) > 0 && <p className="text-xs text-warning">giro {rupiahAkt(h.dalam_giro)}</p>}</td>
                <td className="py-1">
                  <div className="flex items-center justify-end gap-1">
                    <UangInput desimal={2} className="w-36 text-right" value={v} invalid={lebih} aria-label={`Dibayar ${h.no_hutang}`} onChange={(x) => setNilai({ ...nilai, [h.id]: x })} />
                    <Button variant="ghost" size="xs" disabled={!(maks > 0)} onClick={() => setNilai({ ...nilai, [h.id]: maks })}>Penuh</Button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
        {rows.length > 0 && (
          <tfoot>
            <tr className="border-t-2 border-border">
              <td colSpan={3} className="py-2"><Button variant="ghost" size="xs" onClick={isiOtomatis}>{batas != null ? `Isi otomatis s.d. ${rupiahAkt(batas)}` : "Lunasi semua"}</Button>{Object.keys(nilai).length > 0 && <Button variant="ghost" size="xs" onClick={() => setNilai({})}>Kosongkan</Button>}</td>
              <td className="text-right text-xs text-muted">Total</td>
              <td className="text-right"><Rp v={total} bold /></td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/** Ubah isian menjadi alokasi + validasi di sisi klien (server tetap memvalidasi ulang). */
export function bacaAlokasi(nilai: Record<number, number | "">, rows?: UtangTerbuka[]) {
  const alokasi = Object.entries(nilai).filter(([, v]) => sen(v) > 0).map(([id, v]) => ({ hutang_id: Number(id), jumlah: Number(v) }));
  const total = alokasi.reduce((a, x) => a + sen(x.jumlah), 0) / 100;
  const lebih = rows ? alokasi.find((a) => { const h = rows.find((r) => r.id === a.hutang_id); return h && sen(a.jumlah) > sen(tersedia(h)); }) : undefined;
  return { alokasi, total, lebih };
}

export function BayarKolektif({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [pemasok, setPemasok] = useState<string | null>(null);
  const [nilai, setNilai] = useState<Record<number, number | "">>({});
  const [f, setF] = useState({ tanggal: toInputDate(), rekening_id: null as number | null, referensi: "", keterangan: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const utang = useAkt<UtangTerbuka[]>("/hutang", { status: "TERBUKA", pemasok: pemasok ?? "", limit: 100, sort: "jatuh_tempo", dir: "asc" }, { enabled: Boolean(pemasok) && open });
  const um = useAkt<{ id: number; sisa: number }[]>("/uang-muka-pemasok", { status: "TERBUKA", pemasok: pemasok ?? "", limit: 100 }, { enabled: Boolean(pemasok) && open });
  const sisaUm = (um.data ?? []).reduce((a, x) => a + sen(x.sisa), 0) / 100;
  const kirim = useAktAction<{ no_bukti?: string; pembayaran_id?: number }>();
  useEffect(() => {
    if (open) {
      setPemasok(null);
      setNilai({});
      setF({ tanggal: toInputDate(), rekening_id: null, referensi: "", keterangan: "" });
      setErr({});
    }
  }, [open]);
  const { alokasi, total, lebih } = bacaAlokasi(nilai, utang.data);
  return (
    <Modal open={open} onOpenChange={onOpenChange} size="xl" title="Bayar utang kolektif" description="Satu transfer untuk beberapa utang satu pemasok — dicatat sebagai satu jurnal & satu bukti pembayaran."
      onSubmit={async () => {
        const e: Record<string, string> = {};
        if (!pemasok) e.pemasok = "Pilih pemasok";
        if (!f.rekening_id) e.rekening_id = "Pilih rekening";
        if (!alokasi.length) e.alokasi = "Isi jumlah dibayar minimal pada satu utang";
        if (lebih) e.alokasi = "Ada jumlah yang melebihi sisa yang bisa dibayar";
        setErr(e);
        if (Object.keys(e).length) return;
        try {
          const r = await kirim.mutateAsync({ path: "/hutang/bayar-kolektif", body: { tanggal: f.tanggal, rekening_id: f.rekening_id, referensi: f.referensi || null, keterangan: f.keterangan || null, alokasi } });
          toastHasilAksi(r, () => toast.success(`Pembayaran ${r.no_bukti} dicatat`, { action: r.pembayaran_id ? { label: "Cetak", onClick: () => window.open(`/cetak/bayar-hutang/${r.pembayaran_id}`, "_blank", "noopener") } : undefined }));
          onOpenChange(false);
        } catch (x) { toastGagal(x, { setFields: setErr }); }
      }}
      footer={<><span className="mr-auto text-sm">Total: <Rp v={total} bold /></span><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={kirim.isPending}>Bayar {alokasi.length ? `${alokasi.length} utang` : ""}</Button></>}>
      <FormGrid cols={4}>
        <Field label="Pemasok" required error={err.pemasok} className="sm:col-span-2"><PemasokCombobox value={pemasok} invalid={!!err.pemasok} onChange={(v) => { setPemasok(v); setNilai({}); }} /></Field>
        <Field label="Tanggal bayar"><Input type="date" value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value })} /></Field>
        <Field label="Dari rekening" required error={err.rekening_id}><RekeningSelect value={f.rekening_id} invalid={!!err.rekening_id} onChange={(v) => setF({ ...f, rekening_id: v })} /></Field>
        <Field label="Referensi" className="sm:col-span-2"><Input value={f.referensi} onChange={(e) => setF({ ...f, referensi: e.target.value })} placeholder="No. transfer" /></Field>
        <Field label="Keterangan" className="sm:col-span-2"><Input value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} placeholder="Kosong = otomatis" /></Field>
      </FormGrid>
      {sisaUm > 0 && <Alert tone="info" className="mt-3">Pemasok ini punya uang muka {rupiahAkt(sisaUm)} yang belum dipakai — pakai dulu lewat tab <b>Uang muka</b> agar tidak membayar lebih.</Alert>}
      {err.alokasi && <Alert tone="danger" className="mt-3">{err.alokasi}</Alert>}
      <div className="mt-3"><PilihUtang pemasok={pemasok} nilai={nilai} setNilai={setNilai} /></div>
    </Modal>
  );
}

// =============================================================================================
// UANG MUKA PEMASOK
// =============================================================================================
type UangMuka = {
  id: number; no_uang_muka: string; tanggal: string; pemasok: string; rekening_nama: string; nominal: number; terpakai: number; dikembalikan: number; sisa: number;
  referensi: string | null; keterangan: string | null; status: "TERBUKA" | "HABIS" | "BATAL"; no_jurnal: string | null; alasan_batal: string | null;
};
type Mutasi = { id: number; jenis: "PAKAI" | "KEMBALI"; tanggal: string; jumlah: number; rekening_nama: string | null; no_jurnal: string | null; utang: string | null; pembayaran_id: number | null; batal: number; alasan_batal: string | null };

const STATUS_UM: Record<UangMuka["status"], "info" | "success" | "danger"> = { TERBUKA: "info", HABIS: "success", BATAL: "danger" };

function UangMukaBaru({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const awal = () => ({ tanggal: toInputDate(), pemasok: "", rekening_id: null as number | null, nominal: "" as number | "", referensi: "", keterangan: "" });
  const [f, setF] = useState(awal);
  const [err, setErr] = useState<Record<string, string>>({});
  const kirim = useAktAction();
  useEffect(() => {
    if (open) {
      setF(awal());
      setErr({});
    }
  }, [open]);
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Bayar uang muka ke pemasok" description="Jurnal: Dr Uang Muka Pembelian / Cr kas-bank. Uang muka dipakai melunasi utang setelah faktur diterima."
      onSubmit={async () => {
        const e: Record<string, string> = {};
        if (f.pemasok.trim().length < 2) e.pemasok = "Wajib diisi";
        if (!f.rekening_id) e.rekening_id = "Pilih rekening";
        if (f.nominal === "" || !(f.nominal > 0)) e.nominal = "Harus lebih dari 0";
        setErr(e);
        if (Object.keys(e).length) return;
        try {
          const r = await kirim.mutateAsync({ path: "/uang-muka-pemasok", body: { ...f, pemasok: f.pemasok.trim(), referensi: f.referensi || null, keterangan: f.keterangan || null } });
          toastHasilAksi(r, () => toast.success("Uang muka dicatat & dijurnal"));
          onOpenChange(false);
        } catch (x) { toastGagal(x, { setFields: setErr }); }
      }}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={kirim.isPending}>Simpan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Pemasok" required error={err.pemasok} hint="Tulis persis seperti nama pemasok di kartu utang agar bisa dipakai melunasi utangnya." className="sm:col-span-2"><Input value={f.pemasok} invalid={!!err.pemasok} onChange={(e) => setF({ ...f, pemasok: e.target.value })} /></Field>
        <Field label="Tanggal"><Input type="date" value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value })} /></Field>
        <Field label="Nominal" required error={err.nominal}><UangInput desimal={2} value={f.nominal} invalid={!!err.nominal} onChange={(v) => setF({ ...f, nominal: v })} /></Field>
        <Field label="Dari rekening" required error={err.rekening_id}><RekeningSelect value={f.rekening_id} invalid={!!err.rekening_id} onChange={(v) => setF({ ...f, rekening_id: v })} /></Field>
        <Field label="Referensi"><Input value={f.referensi} onChange={(e) => setF({ ...f, referensi: e.target.value })} placeholder="No. PO / transfer" /></Field>
        <Field label="Keterangan" className="sm:col-span-2"><Input value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} /></Field>
      </FormGrid>
    </Modal>
  );
}

function PakaiUangMuka({ um, onDone }: { um: UangMuka | null; onDone: () => void }) {
  const [nilai, setNilai] = useState<Record<number, number | "">>({});
  const [tanggal, setTanggal] = useState(toInputDate());
  const utang = useAkt<UtangTerbuka[]>("/hutang", { status: "TERBUKA", pemasok: um?.pemasok ?? "", limit: 100, sort: "jatuh_tempo", dir: "asc" }, { enabled: Boolean(um) });
  const kirim = useAktAction();
  useEffect(() => {
    setNilai({});
    setTanggal(toInputDate());
  }, [um]);
  const { alokasi, total, lebih } = bacaAlokasi(nilai, utang.data);
  const melebihiUm = um ? sen(total) > sen(um.sisa) : false;
  return (
    <Modal open={Boolean(um)} onOpenChange={(o) => !o && onDone()} size="xl" title={`Pakai uang muka ${um?.no_uang_muka ?? ""}`} description={um ? `${um.pemasok} · sisa uang muka ${rupiahAkt(um.sisa)} · jurnal Dr utang / Cr uang muka (tanpa kas keluar)` : ""}
      footer={<><span className={`mr-auto text-sm ${melebihiUm ? "text-danger" : ""}`}>Dipakai: <Rp v={total} bold /> dari {rupiahAkt(um?.sisa ?? 0)}</span><Button variant="ghost" onClick={onDone}>Batal</Button><Button loading={kirim.isPending} disabled={!alokasi.length || Boolean(lebih) || melebihiUm} onClick={async () => {
        try {
          await kirim.mutateAsync({ path: `/uang-muka-pemasok/${um!.id}/pakai`, body: { tanggal, alokasi } });
          toast.success(`Uang muka ${rupiahAkt(total)} dipakai melunasi ${alokasi.length} utang`);
          onDone();
        } catch (x) { toastGagal(x); }
      }}>Pakai</Button></>}>
      <Field label="Tanggal pemakaian" className="mb-3 max-w-48"><Input type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} /></Field>
      {um && <PilihUtang pemasok={um.pemasok} nilai={nilai} setNilai={setNilai} batas={Number(um.sisa)} />}
    </Modal>
  );
}

function KembaliUangMuka({ um, onDone }: { um: UangMuka | null; onDone: () => void }) {
  const [f, setF] = useState({ tanggal: toInputDate(), rekening_id: null as number | null, jumlah: "" as number | "", referensi: "" });
  const kirim = useAktAction();
  useEffect(() => setF({ tanggal: toInputDate(), rekening_id: null, jumlah: um ? Number(um.sisa) : "", referensi: "" }), [um]);
  return (
    <Modal open={Boolean(um)} onOpenChange={(o) => !o && onDone()} title={`Pengembalian uang muka ${um?.no_uang_muka ?? ""}`} description={um ? `${um.pemasok} mengembalikan sisa uang muka (maks. ${rupiahAkt(um.sisa)}) — Dr kas-bank / Cr uang muka` : ""}
      footer={<><Button variant="ghost" onClick={onDone}>Batal</Button><Button loading={kirim.isPending} disabled={!f.rekening_id || !(Number(f.jumlah) > 0) || sen(f.jumlah) > sen(um?.sisa ?? 0)} onClick={async () => {
        try {
          await kirim.mutateAsync({ path: `/uang-muka-pemasok/${um!.id}/kembali`, body: { ...f, referensi: f.referensi || null } });
          toast.success("Pengembalian uang muka dicatat");
          onDone();
        } catch (x) { toastGagal(x); }
      }}>Simpan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Tanggal terima"><Input type="date" value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value })} /></Field>
        <Field label="Jumlah"><UangInput desimal={2} value={f.jumlah} onChange={(v) => setF({ ...f, jumlah: v })} /></Field>
        <Field label="Masuk ke rekening"><RekeningSelect value={f.rekening_id} onChange={(v) => setF({ ...f, rekening_id: v })} /></Field>
        <Field label="Referensi"><Input value={f.referensi} onChange={(e) => setF({ ...f, referensi: e.target.value })} /></Field>
      </FormGrid>
    </Modal>
  );
}

function DetailUangMuka({ id, onOpenChange }: { id: number | null; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const aksi = useAktAction();
  const [pakai, setPakai] = useState<UangMuka | null>(null);
  const [kembali, setKembali] = useState<UangMuka | null>(null);
  const { data: um } = useAkt<UangMuka & { mutasi: Mutasi[]; akun_kode: string; akun_nama: string }>(`/uang-muka-pemasok/${id}`, undefined, { enabled: Boolean(id) });
  const batal = async (path: string, judul: string, desc: string) => {
    const r = await confirm({ title: judul, description: desc, tone: "danger", confirmText: "Batalkan", reason: true, reasonLabel: "Alasan pembatalan" });
    if (!r || r === true) return;
    try {
      await aksi.mutateAsync({ path, body: { alasan: r.reason } });
      toast.success("Dibatalkan — jurnal pembalik dibuat");
    } catch (x) { toastGagal(x); }
  };
  return (
    <Drawer open={Boolean(id)} onOpenChange={onOpenChange} title={`Uang muka ${um?.no_uang_muka ?? ""}`} description={um?.pemasok}>
      {!um ? <Spinner /> : (
        <div className="space-y-5">
          <DescList cols={3} items={[
            { label: "Tanggal", value: tanggalSingkat(um.tanggal) }, { label: "Dari rekening", value: um.rekening_nama }, { label: "Status", value: <Badge tone={STATUS_UM[um.status]}>{um.status}</Badge> },
            { label: "Nominal", value: <Rp v={um.nominal} /> }, { label: "Terpakai", value: <Rp v={um.terpakai} /> }, { label: "Dikembalikan", value: <Rp v={um.dikembalikan} /> },
            { label: "Sisa", value: <Rp v={um.sisa} bold /> }, { label: "Akun", value: `${um.akun_kode} ${um.akun_nama}` }, { label: "Jurnal", value: um.no_jurnal },
          ]} />
          {um.status === "BATAL" && <Alert tone="danger">Dibatalkan: {um.alasan_batal}</Alert>}
          {can("hutang.kelola") && um.status === "TERBUKA" && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" icon={<HandCoins />} onClick={() => setPakai(um)}>Pakai untuk melunasi utang</Button>
              <Button size="sm" variant="secondary" icon={<Undo2 />} onClick={() => setKembali(um)}>Pengembalian dari pemasok</Button>
            </div>
          )}
          <table className="w-full text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">Tanggal</th><th className="text-left">Mutasi</th><th className="text-left">Jurnal</th><th className="text-right">Jumlah</th><th className="w-20" /></tr></thead>
            <tbody>
              {um.mutasi.length === 0 && <tr><td colSpan={5} className="py-4 text-center text-muted">Belum ada pemakaian / pengembalian.</td></tr>}
              {um.mutasi.map((m) => (
                <tr key={m.id} className={`border-b border-border/60 ${m.batal ? "text-muted line-through" : ""}`}>
                  <td className="py-1.5">{tanggalSingkat(m.tanggal)}</td>
                  <td>{m.jenis === "PAKAI" ? `Melunasi ${m.utang ?? "utang"}` : `Dikembalikan ke ${m.rekening_nama ?? "-"}`}{m.batal ? <Badge tone="danger" className="ml-2 no-underline">batal</Badge> : null}</td>
                  <td className="tabular">{m.no_jurnal}</td>
                  <td className="text-right"><Rp v={m.jumlah} /></td>
                  <td className="text-right">
                    {m.jenis === "PAKAI" && m.pembayaran_id && <Button variant="ghost" size="xs" icon={<Printer />} aria-label="Cetak bukti" title="Cetak bukti" onClick={() => window.open(`/cetak/bayar-hutang/${m.pembayaran_id}`, "_blank", "noopener")} />}
                    {!m.batal && can("akuntansi.setujui") && um.status !== "BATAL" && (
                      <Button variant="danger-ghost" size="xs" icon={<Ban />} aria-label="Batalkan mutasi" title="Batalkan" onClick={() => batal(`/uang-muka-pemasok/mutasi/${m.id}/batal`, `Batalkan ${m.jenis === "PAKAI" ? "pemakaian" : "pengembalian"} ${rupiahAkt(m.jumlah)}?`, m.jenis === "PAKAI" ? "Jurnal dibalik, utang terbuka kembali dan sisa uang muka bertambah." : "Jurnal dibalik dan sisa uang muka bertambah.")} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {can("akuntansi.setujui") && um.status === "TERBUKA" && Number(um.terpakai) === 0 && Number(um.dikembalikan) === 0 && (
            <Button variant="danger-ghost" size="sm" icon={<Ban />} loading={aksi.isPending} onClick={() => batal(`/uang-muka-pemasok/${um.id}/batal`, `Batalkan uang muka ${um.no_uang_muka}?`, "Jurnal uang muka dibalik. Hanya untuk uang muka yang salah catat / belum terjadi.")}>Batalkan uang muka</Button>
          )}
        </div>
      )}
      <PakaiUangMuka um={pakai} onDone={() => setPakai(null)} />
      <KembaliUangMuka um={kembali} onDone={() => setKembali(null)} />
    </Drawer>
  );
}

export function UangMukaTab() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ umstatus: "TERBUKA", umq: "", umpage: "1" });
  const { data, isLoading, error, refetch } = useAktList<UangMuka, { total_sisa: number }>("/uang-muka-pemasok", { status: s.umstatus, q: s.umq, page: s.umpage, limit: 30 });
  const [baru, setBaru] = useState(false);
  const [detail, setDetail] = useState<number | null>(null);
  const columns: Column<UangMuka>[] = useMemo(() => [
    { key: "no", header: "No. / tanggal", cell: (u) => <div><p className="tabular font-semibold">{u.no_uang_muka}</p><p className="text-xs text-muted">{tanggalSingkat(u.tanggal)}{u.referensi ? ` · ${u.referensi}` : ""}</p></div> },
    { key: "pemasok", header: "Pemasok", cell: (u) => u.pemasok },
    { key: "nominal", header: "Nominal", align: "right", hideOnMobile: true, cell: (u) => <Rp v={u.nominal} /> },
    { key: "terpakai", header: "Terpakai + kembali", align: "right", hideOnMobile: true, cell: (u) => <Rp v={Number(u.terpakai) + Number(u.dikembalikan)} muted /> },
    { key: "sisa", header: "Sisa", align: "right", cell: (u) => <Rp v={u.sisa} bold /> },
    { key: "status", header: "Status", cell: (u) => <Badge tone={STATUS_UM[u.status]}>{u.status}</Badge> },
  ], []);
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <Select className="w-36" value={s.umstatus} onChange={(e) => setS({ umstatus: e.target.value, umpage: "1" })} options={[{ value: "TERBUKA", label: "Terbuka" }, { value: "HABIS", label: "Habis" }, { value: "BATAL", label: "Batal" }, { value: "SEMUA", label: "Semua" }]} />
        <SearchInput value={s.umq} onChange={(umq) => setS({ umq, umpage: "1" })} placeholder="Pemasok / no. / referensi" />
        <span className="ml-auto text-sm text-muted">Total sisa: <Rp v={data?.meta.total_sisa ?? 0} bold /></span>
        {can("hutang.kelola") && <Button size="sm" icon={<Plus />} onClick={() => setBaru(true)}>Bayar uang muka</Button>}
      </div>
      <DataTable columns={columns} rows={data?.data} rowKey={(u) => u.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} onRowClick={(u) => setDetail(u.id)} empty={<p className="py-8 text-center text-sm text-muted">Belum ada uang muka pemasok.</p>} />
      <Pagination meta={data?.meta} onPageChange={(p) => setS({ umpage: String(p) })} className="border-t border-border" />
      <UangMukaBaru open={baru} onOpenChange={setBaru} />
      <DetailUangMuka id={detail} onOpenChange={(o) => !o && setDetail(null)} />
    </Card>
  );
}
