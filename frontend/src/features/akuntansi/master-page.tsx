"use client";

/**
 * MASTER AKUNTANSI — bagan akun (pohon), pemetaan akun jurnal otomatis,
 * rekening kas & bank, dan pengaturan (CKPN, termin).
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ChevronRight, FolderTree, Pencil, Plus, Save, Trash2 } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { SearchInput } from "@/components/ui/search-input";
import { Combobox } from "@/components/ui/combobox";
import { Alert, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { AngkaInput, UangInput } from "@/components/ui/standar-input";
import { cn } from "@/lib/cn";
import { useAkt, useAktMutation, type Akun, type Rekening } from "./api";
import { AkunCombobox, Rp } from "./components";

const TIPE = ["ASET", "LIABILITAS", "EKUITAS", "PENDAPATAN", "BEBAN"];
const KATEGORI: Record<string, string[]> = {
  ASET: ["ASET_LANCAR", "ASET_TIDAK_LANCAR"],
  LIABILITAS: ["LIABILITAS_PENDEK", "LIABILITAS_PANJANG"],
  EKUITAS: ["EKUITAS", "PKL"],
  PENDAPATAN: ["PENDAPATAN_USAHA", "PENDAPATAN_LAIN"],
  BEBAN: ["BEBAN_POKOK", "BEBAN_USAHA", "BEBAN_LAIN"],
};
const ARUS = [
  { value: "KAS", label: "Kas & setara kas" },
  { value: "OPERASI", label: "Operasi (modal kerja)" },
  { value: "NONKAS", label: "Penyesuaian non-kas" },
  { value: "INVESTASI", label: "Investasi" },
  { value: "PENDANAAN", label: "Pendanaan" },
  { value: "LABA", label: "Laba tahun berjalan" },
];

type AkunForm = { id?: number; kode: string; nama: string; induk_id: number | null; tipe: string; saldo_normal: "D" | "K"; kategori: string; fungsi_beban: string | null; arus_kas: string; is_header: boolean; aktif: boolean; keterangan: string };

function AkunModal({ akun, onClose }: { akun: AkunForm | null; onClose: () => void }) {
  const [f, setF] = useState<AkunForm | null>(akun);
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = useAktMutation<Record<string, unknown>>(akun?.id ? "patch" : "post", akun?.id ? `/akun/${akun.id}` : "/akun");
  if (!akun || !f) return null;
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="lg" title={akun.id ? `Ubah akun ${akun.kode}` : "Akun baru"}
      onSubmit={async () => {
        setErr({});
        try { const { id, ...body } = f; void id; await simpan.mutateAsync(body); toast.success("Akun disimpan"); onClose(); } catch (e) { toastGagal(e, { setFields: setErr }); }
      }}
      footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" loading={simpan.isPending}>Simpan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Kode" hint="Format 1-1101" error={err.kode}><Input value={f.kode} onChange={(e) => setF({ ...f, kode: e.target.value })} /></Field>
        <Field label="Nama akun" error={err.nama}><Input value={f.nama} onChange={(e) => setF({ ...f, nama: e.target.value })} /></Field>
        <Field label="Tipe"><Select value={f.tipe} onChange={(e) => setF({ ...f, tipe: e.target.value, kategori: KATEGORI[e.target.value][0], saldo_normal: ["ASET", "BEBAN"].includes(e.target.value) ? "D" : "K" })} options={TIPE.map((t) => ({ value: t, label: t }))} /></Field>
        <Field label="Kategori laporan"><Select value={f.kategori} onChange={(e) => setF({ ...f, kategori: e.target.value })} options={(KATEGORI[f.tipe] ?? []).map((k) => ({ value: k, label: k.replace(/_/g, " ") }))} /></Field>
        <Field label="Saldo normal" hint="Akun kontra (mis. akumulasi penyusutan) berlawanan dengan tipenya"><Select value={f.saldo_normal} onChange={(e) => setF({ ...f, saldo_normal: e.target.value as "D" | "K" })} options={[{ value: "D", label: "Debit" }, { value: "K", label: "Kredit" }]} /></Field>
        <Field label="Klasifikasi arus kas"><Select value={f.arus_kas} onChange={(e) => setF({ ...f, arus_kas: e.target.value })} options={ARUS} /></Field>
        {f.tipe === "BEBAN" && <Field label="Fungsi beban (laba rugi per fungsi)"><Select value={f.fungsi_beban ?? ""} onChange={(e) => setF({ ...f, fungsi_beban: e.target.value || null })} options={[{ value: "", label: "—" }, { value: "POKOK_PELAYANAN", label: "Pokok pelayanan" }, { value: "ADMINISTRASI_UMUM", label: "Administrasi & umum" }, { value: "LAIN", label: "Lain-lain" }]} /></Field>}
        <Field label="Induk (akun header)"><AkunComboboxHeader value={f.induk_id} tipe={f.tipe} onChange={(v) => setF({ ...f, induk_id: v })} /></Field>
        <div className="flex items-end gap-6 sm:col-span-2">
          <Switch checked={f.is_header} onChange={(v) => setF({ ...f, is_header: v })} label="Akun header (pengelompok, tidak dijurnal)" />
          <Switch checked={f.aktif} onChange={(v) => setF({ ...f, aktif: v })} label="Aktif" />
        </div>
      </FormGrid>
    </Modal>
  );
}

/** Induk hanya boleh header bertipe sama — diambil dari daftar akun penuh. */
function AkunComboboxHeader({ value, tipe, onChange }: { value: number | null; tipe: string; onChange: (v: number | null) => void }) {
  const { data } = useAkt<Akun[]>("/akun");
  const opts = (data ?? []).filter((a) => a.is_header && a.tipe === tipe).map((a) => ({ value: a.id, label: `${a.kode} — ${a.nama}` }));
  return <Combobox<number> options={opts} value={value} onChange={(v) => onChange(v)} placeholder="(akun tingkat atas)" />;
}

function CoaTree() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { data, isLoading } = useAkt<Akun[]>("/akun");
  const [q, setQ] = useState("");
  const [tutup, setTutup] = useState<Set<number>>(new Set());
  const [edit, setEdit] = useState<AkunForm | null>(null);
  const hapus = useAktMutation<number>("delete", (id) => `/akun/${id}`);
  const anak = useMemo(() => {
    const m = new Map<number | null, Akun[]>();
    for (const a of data ?? []) m.set(a.induk_id, [...(m.get(a.induk_id) ?? []), a]);
    return m;
  }, [data]);
  if (isLoading || !data) return <Spinner />;
  const cocok = (a: Akun) => !q || `${a.kode} ${a.nama}`.toLowerCase().includes(q.toLowerCase());
  const visible = (a: Akun): boolean => cocok(a) || (anak.get(a.id) ?? []).some(visible);
  const toForm = (a: Akun): AkunForm => ({ id: a.id, kode: a.kode, nama: a.nama, induk_id: a.induk_id, tipe: a.tipe, saldo_normal: a.saldo_normal, kategori: a.kategori, fungsi_beban: a.fungsi_beban, arus_kas: a.arus_kas, is_header: Boolean(a.is_header), aktif: Boolean(a.aktif), keterangan: a.keterangan ?? "" });

  const Row = ({ a, depth }: { a: Akun; depth: number }) => {
    if (!visible(a)) return null;
    const kids = anak.get(a.id) ?? [];
    const closed = tutup.has(a.id) && !q;
    return (
      <>
        <li className={cn("group flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-2", !a.aktif && "opacity-50")} style={{ paddingLeft: depth * 18 + 8 }}>
          {kids.length ? (
            <button className="text-subtle" aria-label={closed ? "Buka" : "Tutup"} onClick={() => setTutup((s) => { const n = new Set(s); if (n.has(a.id)) n.delete(a.id); else n.add(a.id); return n; })}>
              <ChevronRight className={cn("size-4 transition-transform", !closed && "rotate-90")} />
            </button>
          ) : <span className="w-4" />}
          <span className="tabular w-20 text-xs text-subtle">{a.kode}</span>
          <span className={cn("flex-1", a.is_header && "font-semibold")}>{a.nama}</span>
          <Badge tone={a.saldo_normal === "D" ? "info" : "accent"}>{a.saldo_normal}</Badge>
          {a.dipakai ? <span className="text-[11px] text-subtle">{a.dipakai} trx</span> : null}
          {can("akuntansi.master") && (
            <span className="flex gap-1 opacity-0 group-hover:opacity-100">
              {Boolean(a.is_header) && <Button variant="ghost" size="icon-sm" aria-label="Tambah sub-akun" onClick={() => setEdit({ kode: `${a.kode}`, nama: "", induk_id: a.id, tipe: a.tipe, saldo_normal: a.saldo_normal, kategori: a.kategori, fungsi_beban: a.fungsi_beban, arus_kas: a.arus_kas, is_header: false, aktif: true, keterangan: "" })}><Plus /></Button>}
              <Button variant="ghost" size="icon-sm" aria-label="Ubah" onClick={() => setEdit(toForm(a))}><Pencil /></Button>
              {!a.dipakai && !kids.length && <Button variant="danger-ghost" size="icon-sm" aria-label="Hapus" onClick={async () => { if (!(await confirm({ title: `Hapus akun ${a.kode}?`, tone: "danger" }))) return; try { await hapus.mutateAsync(a.id); toast.success(`Akun ${a.kode} dihapus`); } catch (e) { toastGagal(e); } }}><Trash2 /></Button>}
            </span>
          )}
        </li>
        {!closed && kids.map((k) => <Row key={k.id} a={k} depth={depth + 1} />)}
      </>
    );
  };
  return (
    <Card>
      <CardHeader title="Bagan akun (COA)" icon={<FolderTree />} description={`${data.length} akun · standar RS (SAK EP). Akun yang sudah bertransaksi tidak dapat dihapus, cukup dinonaktifkan.`}
        actions={<><SearchInput value={q} onChange={setQ} placeholder="Cari kode / nama" shortcut={false} />{can("akuntansi.master") && <Button size="sm" icon={<Plus />} onClick={() => setEdit({ kode: "", nama: "", induk_id: null, tipe: "BEBAN", saldo_normal: "D", kategori: "BEBAN_USAHA", fungsi_beban: "ADMINISTRASI_UMUM", arus_kas: "OPERASI", is_header: false, aktif: true, keterangan: "" })}>Akun</Button>}</>} />
      <ul className="max-h-[70vh] overflow-y-auto">{(anak.get(null) ?? []).map((a) => <Row key={a.id} a={a} depth={0} />)}</ul>
      <AkunModal key={edit ? `${edit.id ?? "baru"}-${edit.induk_id}` : "none"} akun={edit} onClose={() => setEdit(null)} />
    </Card>
  );
}

function Pemetaan() {
  const { can } = useAuth();
  const { data } = useAkt<{ rows: { id: number; kunci: string; unit_id: number; unit_nama: string | null; akun_id: number; akun_kode: string; akun_nama: string }[]; info: Record<string, string>; kunci_bawaan: string[] }>("/pemetaan");
  const simpan = useAktMutation<{ items: { kunci: string; unit_id: number; akun_id: number }[] }>("put", "/pemetaan");
  const hapus = useAktMutation<number>("delete", (id) => `/pemetaan/${id}`);
  const [baru, setBaru] = useState({ kunci: "", unit_id: null as number | null, akun_id: null as number | null, unit_label: "", akun_label: "" });
  if (!data) return <Spinner />;
  const grup = Object.entries(data.info);
  return (
    <div className="space-y-6">
      <Alert tone="info" title="Cara kerja">Jurnal otomatis mencari akun dengan kunci paling spesifik lebih dulu, mis. <b>PENDAPATAN.TINDAKAN.OPERASI</b> → <b>PENDAPATAN.TINDAKAN.RI</b> → <b>PENDAPATAN.TINDAKAN</b> → <b>PENDAPATAN.LAINNYA</b>. Pemetaan khusus unit mengalahkan pemetaan umum. Jurnal pergerakan stok memakai kunci <b>STOK.*</b> — mis. <b>STOK.BEBAN_PEMAKAIAN</b> khusus unit IGD agar beban pemakaian BMHP tiap unit terpisah.</Alert>
      {can("akuntansi.master") && (
        <Card>
          <CardHeader title="Tambah / ubah pemetaan" />
          <div className="grid gap-3 md:grid-cols-[1fr_1fr_1.4fr_auto]">
            <Field label="Kunci"><Input value={baru.kunci} onChange={(e) => setBaru({ ...baru, kunci: e.target.value.toUpperCase() })} placeholder="PENDAPATAN.TINDAKAN.RJ" list="kunci-bawaan" /><datalist id="kunci-bawaan">{data.kunci_bawaan.map((k) => <option key={k} value={k} />)}</datalist></Field>
            <Field label="Khusus unit (opsional)"><Combobox<number> endpoint="/master/unit/options" value={baru.unit_id} initialLabel={baru.unit_label || undefined} onChange={(v) => setBaru({ ...baru, unit_id: v })} placeholder="Semua unit" /></Field>
            <Field label="Akun"><AkunCombobox value={baru.akun_id} initialLabel={baru.akun_label || undefined} onChange={(v) => setBaru({ ...baru, akun_id: v })} /></Field>
            <div className="flex items-end"><Button icon={<Save />} disabled={!baru.kunci || !baru.akun_id} loading={simpan.isPending} onClick={async () => {
              try { await simpan.mutateAsync({ items: [{ kunci: baru.kunci, unit_id: baru.unit_id ?? 0, akun_id: baru.akun_id! }] }); toast.success("Pemetaan disimpan"); setBaru({ kunci: "", unit_id: null, akun_id: null, unit_label: "", akun_label: "" }); } catch (e) { toastGagal(e); }
            }}>Simpan</Button></div>
          </div>
        </Card>
      )}
      {grup.map(([prefix, info]) => {
        const rows = data.rows.filter((r) => r.kunci.split(".")[0] === prefix);
        if (!rows.length) return null;
        return (
          <Card key={prefix} padded={false}>
            <div className="border-b border-border px-5 py-3"><p className="font-bold">{prefix}</p><p className="text-xs text-muted">{info}</p></div>
            <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <tbody>{rows.map((r) => (
                <tr key={r.id} className="border-b border-border/60">
                  <td className="tabular px-5 py-2 text-xs [overflow-wrap:anywhere]">{r.kunci}{r.unit_id ? <Badge tone="primary" className="ml-2">{r.unit_nama}</Badge> : null}</td>
                  <td className="py-2"><span className="tabular text-xs text-subtle">{r.akun_kode}</span> {r.akun_nama}</td>
                  <td className="w-24 whitespace-nowrap pr-3 text-right">
                    {can("akuntansi.master") ? (
                      <Button variant="ghost" size="icon-sm" aria-label="Ubah" title="Ubah akun / buat pemetaan khusus unit" onClick={() => { setBaru({ kunci: r.kunci, unit_id: r.unit_id || null, akun_id: r.akun_id, unit_label: r.unit_nama ?? "", akun_label: `${r.akun_kode} — ${r.akun_nama}` }); window.scrollTo({ top: 0, behavior: "smooth" }); }}><Pencil /></Button>
                    ) : null}
                    {can("akuntansi.master") && r.unit_id ? <Button variant="danger-ghost" size="icon-sm" aria-label="Hapus" onClick={async () => { try { await hapus.mutateAsync(r.id); toast.success("Pemetaan dihapus"); } catch (e) { toastGagal(e); } }}><Trash2 /></Button> : null}
                  </td>
                </tr>
              ))}</tbody>
            </table>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function RekeningTab() {
  const { can } = useAuth();
  const { data } = useAkt<Rekening[]>("/rekening");
  const [f, setF] = useState<{ id?: number; kode: string; nama: string; jenis: "KAS" | "BANK"; nama_bank: string; no_rekening: string; akun_id: number | null; aktif: boolean } | null>(null);
  const simpan = useAktMutation<Record<string, unknown>>(f?.id ? "patch" : "post", f?.id ? `/rekening/${f.id}` : "/rekening");
  const [err, setErr] = useState<Record<string, string>>({});
  const buka = (v: typeof f) => { setErr({}); setF(v); };
  return (
    <Card padded={false}>
      <CardHeader className="p-4 pb-0" title="Rekening kas & bank" description="Setiap rekening terhubung ke satu akun rinci kelompok Kas & Setara Kas." actions={can("kasbank.kelola", "akuntansi.master") && <Button size="sm" icon={<Plus />} onClick={() => buka({ kode: "", nama: "", jenis: "BANK", nama_bank: "", no_rekening: "", akun_id: null, aktif: true })}>Rekening</Button>} />
      <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead className="border-y border-border text-xs uppercase text-muted"><tr><th className="px-4 py-2 text-left">Kode</th><th className="text-left">Nama</th><th className="text-left">Bank / no. rek</th><th className="text-left">Akun</th><th className="text-right">Saldo</th><th /></tr></thead>
        <tbody>{(data ?? []).map((r) => (
          <tr key={r.id} className={cn("border-b border-border/60", !r.aktif && "opacity-50")}>
            <td className="tabular px-4 py-2">{r.kode}</td><td>{r.nama}</td><td className="text-muted">{[r.nama_bank, r.no_rekening].filter(Boolean).join(" · ") || "-"}</td><td className="tabular text-xs">{r.akun_kode} {r.akun_nama}</td><td className="text-right"><Rp v={r.saldo} /></td>
            <td className="pr-3 text-right">{can("kasbank.kelola", "akuntansi.master") && <Button variant="ghost" size="icon-sm" aria-label="Ubah" onClick={() => buka({ id: r.id, kode: r.kode, nama: r.nama, jenis: r.jenis, nama_bank: r.nama_bank ?? "", no_rekening: r.no_rekening ?? "", akun_id: r.akun_id, aktif: Boolean(r.aktif) })}><Pencil /></Button>}</td>
          </tr>
        ))}</tbody>
      </table>
      </div>
      <Modal open={Boolean(f)} onOpenChange={(o) => !o && setF(null)} title={f?.id ? "Ubah rekening" : "Rekening baru"} onSubmit={async () => {
        setErr({});
        try { const { id, ...body } = f!; void id; await simpan.mutateAsync(body); toast.success("Rekening disimpan"); setF(null); } catch (e) { toastGagal(e, { setFields: setErr }); }
      }} footer={<><Button variant="ghost" onClick={() => setF(null)}>Batal</Button><Button type="submit" loading={simpan.isPending}>Simpan</Button></>}>
        {f && <FormGrid cols={2}>
          <Field label="Kode" error={err.kode}><Input value={f.kode} onChange={(e) => setF({ ...f, kode: e.target.value.toUpperCase() })} /></Field>
          <Field label="Nama" error={err.nama}><Input value={f.nama} onChange={(e) => setF({ ...f, nama: e.target.value })} /></Field>
          <Field label="Jenis"><Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value as "KAS" | "BANK" })} options={[{ value: "KAS", label: "Kas" }, { value: "BANK", label: "Bank" }]} /></Field>
          <Field label="Akun kas/bank" error={err.akun_id}><AkunCombobox value={f.akun_id} onChange={(v) => setF({ ...f, akun_id: v })} kas invalid={!!err.akun_id} /></Field>
          <Field label="Nama bank"><Input value={f.nama_bank} onChange={(e) => setF({ ...f, nama_bank: e.target.value })} /></Field>
          <Field label="No. rekening"><Input value={f.no_rekening} onChange={(e) => setF({ ...f, no_rekening: e.target.value })} /></Field>
          <Switch checked={f.aktif} onChange={(v) => setF({ ...f, aktif: v })} label="Aktif" />
        </FormGrid>}
      </Modal>
    </Card>
  );
}

/** Kasir: wajib shift (backend billing/shift.service.js — transaksi TUNAI ditolak tanpa shift BUKA). */
function PengaturanKasir() {
  const { can } = useAuth();
  const { data } = useAkt<{ kasir: { wajib_shift: boolean } }>("/pengaturan");
  const simpan = useAktMutation<{ wajib_shift: boolean }>("put", "/pengaturan/kasir");
  if (!data?.kasir) return null;
  return (
    <Card>
      <CardHeader title="Shift kasir" description="Kas sistem per shift dihitung dari transaksi yang tercatat ke shift. Selisih saat tutup dijurnal ke KAS.SELISIH_KURANG / KAS.SELISIH_LEBIH (Pemetaan akun)." />
      <Switch
        checked={data.kasir.wajib_shift}
        disabled={!can("akuntansi.master") || simpan.isPending}
        onChange={async (v) => {
          try {
            await simpan.mutateAsync({ wajib_shift: v });
            toast.success(v ? "Shift kasir kini wajib untuk transaksi tunai" : "Shift kasir tidak diwajibkan");
          } catch (e) {
            toastGagal(e);
          }
        }}
        label="Wajib buka shift sebelum menerima / mengeluarkan uang tunai"
      />
    </Card>
  );
}

function PengaturanAset() {
  const { can } = useAuth();
  const { data } = useAkt<{ aset?: { penyusutan_otomatis: boolean; hari_posting: number } }>("/pengaturan");
  const simpan = useAktMutation<{ penyusutan_otomatis: boolean; hari_posting: number }>("put", "/pengaturan/aset");
  const [hari, setHari] = useState<number | "" | null>(null);
  if (!data?.aset) return null;
  const a = data.aset;
  const h = hari ?? a.hari_posting;
  const salahHari = h === "" || !(Number.isInteger(Number(h)) && Number(h) >= 1 && Number(h) <= 28);
  const kirim = async (v: { penyusutan_otomatis: boolean; hari_posting: number }, pesan: string) => {
    try {
      await simpan.mutateAsync(v);
      toast.success(pesan);
      setHari(null);
    } catch (e) {
      toastGagal(e);
    }
  };
  const boleh = can("akuntansi.master");
  return (
    <Card>
      <CardHeader
        title="Penyusutan aset otomatis"
        description="Sistem memposting penyusutan BULAN LALU sekali, mulai tanggal yang ditentukan (cek tiap 3 jam). Bulan yang sudah diposting manual dilewati; periode tutup tidak diposting."
      />
      <Switch
        checked={a.penyusutan_otomatis}
        disabled={!boleh || simpan.isPending}
        onChange={(v) => kirim({ penyusutan_otomatis: v, hari_posting: a.hari_posting }, v ? "Penyusutan otomatis diaktifkan" : "Penyusutan otomatis dinonaktifkan")}
        label="Posting penyusutan bulanan otomatis"
      />
      <div className="mt-4 flex items-end gap-3">
        <Field label="Posting mulai tanggal" error={salahHari ? "Bilangan bulat 1–28" : undefined}>
          <AngkaInput bulat value={h} trailing="tiap bulan" invalid={salahHari} disabled={!boleh} onChange={(v) => setHari(v)} />
        </Field>
        {boleh && (
          <Button disabled={hari === null || salahHari} loading={simpan.isPending} onClick={() => kirim({ penyusutan_otomatis: a.penyusutan_otomatis, hari_posting: Number(h) }, "Tanggal posting disimpan")}>
            Simpan
          </Button>
        )}
      </div>
    </Card>
  );
}

function PengaturanPiutang() {
  const { can } = useAuth();
  const { data } = useAkt<{ piutang?: { batas_hapus_tanpa_persetujuan: number } }>("/pengaturan");
  const simpan = useAktMutation<{ batas_hapus_tanpa_persetujuan: number }>("put", "/pengaturan/piutang");
  const [batas, setBatas] = useState<number | "" | null>(null);
  if (!data?.piutang) return null;
  const v = batas ?? data.piutang.batas_hapus_tanpa_persetujuan;
  const salah = v === "" || !(Number(v) >= 0);
  return (
    <Card>
      <CardHeader title="Penghapusan / potongan piutang" description="Penghapusan atau potongan di atas batas ini wajib disetujui pengguna lain berizin persetujuan akuntansi. Isi 0 agar semua wajib disetujui." />
      <div className="flex items-end gap-3">
        <Field label="Batas tanpa persetujuan" error={salah ? "Isi 0 atau lebih" : undefined}>
          <UangInput value={v} invalid={salah} disabled={!can("akuntansi.master")} onChange={(x) => setBatas(x)} />
        </Field>
        {can("akuntansi.master") && (
          <Button disabled={batas === null || salah} loading={simpan.isPending} onClick={async () => {
            try {
              await simpan.mutateAsync({ batas_hapus_tanpa_persetujuan: Number(v) });
              toast.success("Batas disimpan");
              setBatas(null);
            } catch (e) {
              toastGagal(e);
            }
          }}>Simpan</Button>
        )}
      </div>
    </Card>
  );
}

type SetPembelian = { toleransi_harga_persen: number; toleransi_rupiah: number; wajib_cocok_sebelum_bayar: boolean; ppn_masukan_dikreditkan: boolean };
/** Verifikasi faktur pemasok 3 arah & perlakuan PPN pembelian (backend akuntansi/faktur-pemasok.js). */
function PengaturanPembelian() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { data } = useAkt<{ pembelian?: SetPembelian }>("/pengaturan");
  const simpan = useAktMutation<SetPembelian>("put", "/pengaturan/pembelian");
  const [ubah, setUbah] = useState<{ toleransi_harga_persen: number | ""; toleransi_rupiah: number | "" } | null>(null);
  if (!data?.pembelian) return null;
  const p = data.pembelian;
  const boleh = can("akuntansi.master");
  const persen = ubah?.toleransi_harga_persen ?? p.toleransi_harga_persen;
  const rp = ubah?.toleransi_rupiah ?? p.toleransi_rupiah;
  const salahPersen = persen === "" || !(Number(persen) >= 0 && Number(persen) <= 20);
  const salahRp = rp === "" || !(Number(rp) >= 0 && Number(rp) <= 1_000_000);
  const kirim = async (v: Partial<SetPembelian>, pesan: string) => {
    try {
      await simpan.mutateAsync({ ...p, ...v });
      toast.success(pesan);
      setUbah(null);
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Card>
      <CardHeader title="Pembelian & faktur pemasok" description="Pencocokan 3 arah (PO ↔ penerimaan ↔ tagihan) di Akuntansi → Verifikasi Faktur Pemasok. Selisih di luar toleransi wajib disetujui pengguna lain berizin persetujuan akuntansi." />
      <div className="space-y-3">
        <Switch checked={p.wajib_cocok_sebelum_bayar} disabled={!boleh || simpan.isPending} label="Utang penerimaan PO baru boleh dibayar setelah fakturnya cocok / selisihnya disetujui"
          onChange={(v) => kirim({ wajib_cocok_sebelum_bayar: v }, v ? "Pembayaran kini menunggu verifikasi faktur" : "Pembayaran tidak menunggu verifikasi faktur")} />
        <Switch checked={p.ppn_masukan_dikreditkan} disabled={!boleh || simpan.isPending} label="PPN masukan dikreditkan (RS PKP dengan penyerahan kena pajak)"
          onChange={async (v) => {
            const ok = await confirm({
              title: v ? "Kreditkan PPN masukan?" : "Kembali mengkapitalisasi PPN?",
              description: v
                ? "Penerimaan barang BERIKUTNYA dinilai sebesar DPP dan PPN-nya dicatat sebagai PPN Masukan (aset). Hanya untuk RS yang berstatus PKP dan memiliki penyerahan kena pajak — jasa kesehatan medis dibebaskan PPN sehingga PPN masukannya umumnya tidak dapat dikreditkan. Penerimaan yang sudah ada tidak berubah."
                : "Penerimaan berikutnya kembali memasukkan PPN ke harga perolehan persediaan. Penerimaan yang sudah ada tidak berubah.",
              confirmText: "Ubah",
            });
            if (ok) await kirim({ ppn_masukan_dikreditkan: v }, v ? "PPN masukan dikreditkan untuk penerimaan berikutnya" : "PPN kembali dikapitalisasi ke persediaan");
          }} />
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Toleransi harga per baris" error={salahPersen ? "0–20" : undefined}>
            <AngkaInput value={persen} trailing="%" invalid={salahPersen} disabled={!boleh} onChange={(v) => setUbah({ toleransi_harga_persen: v, toleransi_rupiah: rp })} />
          </Field>
          <Field label="Toleransi pembulatan PPN" error={salahRp ? "0–1.000.000" : undefined}>
            <UangInput value={rp} invalid={salahRp} disabled={!boleh} onChange={(v) => setUbah({ toleransi_harga_persen: persen, toleransi_rupiah: v })} />
          </Field>
          {boleh && <Button disabled={ubah === null || salahPersen || salahRp} loading={simpan.isPending} onClick={() => kirim({ toleransi_harga_persen: Number(persen), toleransi_rupiah: Number(rp) }, "Toleransi disimpan")}>Simpan</Button>}
        </div>
      </div>
    </Card>
  );
}

const LABEL_PERSETUJUAN: Record<string, string> = {
  kas_keluar: "Kas/bank keluar",
  bayar_hutang: "Pembayaran utang pemasok",
  po_logistik: "Penerbitan PO logistik",
  diskon_kasir: "Diskon tagihan pasien (kasir)",
};

function PengaturanPersetujuan() {
  const { can } = useAuth();
  const { data } = useAkt<{ persetujuan?: Record<string, number> }>("/pengaturan");
  const simpan = useAktMutation<Record<string, number>>("put", "/pengaturan/persetujuan");
  const [draf, setDraf] = useState<Record<string, number | ""> | null>(null);
  if (!data?.persetujuan) return null;
  const v = draf ?? data.persetujuan;
  const salah = (x: number | "" | undefined) => x === "" || x === undefined || !(Number(x) >= 0);
  const boleh = can("akuntansi.master");
  return (
    <Card>
      <CardHeader
        title="Persetujuan berbasis nilai"
        description="Transaksi di atas batas tidak langsung dijalankan: diajukan dan baru diproses setelah disetujui pengguna LAIN yang berwenang (menu Keuangan → Persetujuan Transaksi). Isi 0 = tanpa persetujuan."
      />
      <FormGrid cols={2}>
        {Object.keys(LABEL_PERSETUJUAN).map((k) => (
          <Field key={k} label={LABEL_PERSETUJUAN[k]} error={salah(v[k]) ? "Isi 0 atau lebih" : undefined}>
            <UangInput value={v[k] ?? 0} invalid={salah(v[k])} disabled={!boleh} onChange={(x) => setDraf({ ...v, [k]: x })} />
          </Field>
        ))}
      </FormGrid>
      {boleh && (
        <div className="mt-4 flex justify-end">
          <Button disabled={!draf} loading={simpan.isPending} onClick={async () => {
            if (Object.values(v).some(salah)) return toast.error("Periksa isian yang ditandai merah");
            try {
              await simpan.mutateAsync(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Number(x)])));
              toast.success("Batas persetujuan disimpan");
              setDraf(null);
            } catch (e) {
              toastGagal(e);
            }
          }}>Simpan</Button>
        </div>
      )}
    </Card>
  );
}

function PengaturanTab() {
  const { can } = useAuth();
  const { data } = useAkt<{ ckpn: Record<string, number>; termin: Record<string, number> }>("/pengaturan");
  const [ckpn, setCkpn] = useState<Record<string, number | ""> | null>(null);
  const [termin, setTermin] = useState<Record<string, number | ""> | null>(null);
  const sCkpn = useAktMutation<Record<string, number>>("put", "/pengaturan/ckpn");
  const sTermin = useAktMutation<Record<string, number>>("put", "/pengaturan/termin");
  if (!data) return <Spinner />;
  const c = ckpn ?? data.ckpn;
  const t = termin ?? data.termin;
  const label: Record<string, string> = { "0_30": "0–30 hari", "31_60": "31–60 hari", "61_90": "61–90 hari", "91_180": "91–180 hari", gt_180: "> 180 hari" };
  // Dulu <input type="number">: "12,5" ditolak browser → "" → Number("") = 0 tersimpan diam-diam.
  const salahCkpn = (v: number | "" | undefined) => v === "" || v === undefined || !(Number(v) >= 0 && Number(v) <= 100);
  const salahTermin = (v: number | "" | undefined) => v === "" || v === undefined || !(Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 365);
  const save = async (fn: typeof sCkpn, v: Record<string, number | "">, cek: (x: number | "") => boolean, reset: () => void) => {
    if (Object.values(v).some(cek)) return toast.error("Periksa isian yang ditandai merah");
    try { await fn.mutateAsync(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Number(x)]))); toast.success("Pengaturan disimpan"); reset(); } catch (e) { toastGagal(e); }
  };
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader title="Persentase CKPN per umur piutang" description="Matriks provisi kerugian kredit ekspektasian (SAK EP)." />
        <FormGrid cols={2}>{Object.keys(label).map((k) => <Field key={k} label={label[k]} error={salahCkpn(c[k]) ? "Isi 0–100" : undefined}><AngkaInput value={c[k] === "" ? "" : Number(c[k])} trailing="%" invalid={salahCkpn(c[k])} onChange={(v) => setCkpn({ ...c, [k]: v })} /></Field>)}</FormGrid>
        {can("akuntansi.master") && <div className="mt-4 flex justify-end"><Button disabled={!ckpn} loading={sCkpn.isPending} onClick={() => save(sCkpn, c, salahCkpn, () => setCkpn(null))}>Simpan</Button></div>}
      </Card>
      <Card>
        <CardHeader title="Termin default" />
        <FormGrid cols={2}>
          <Field label="Jatuh tempo piutang penjamin" error={salahTermin(t.piutang_penjamin_hari) ? "Bilangan bulat 0–365" : undefined}><AngkaInput bulat value={t.piutang_penjamin_hari} trailing="hari" invalid={salahTermin(t.piutang_penjamin_hari)} onChange={(v) => setTermin({ ...t, piutang_penjamin_hari: v })} /></Field>
          <Field label="Jatuh tempo hutang pemasok" error={salahTermin(t.hutang_pemasok_hari) ? "Bilangan bulat 0–365" : undefined}><AngkaInput bulat value={t.hutang_pemasok_hari} trailing="hari" invalid={salahTermin(t.hutang_pemasok_hari)} onChange={(v) => setTermin({ ...t, hutang_pemasok_hari: v })} /></Field>
        </FormGrid>
        {can("akuntansi.master") && <div className="mt-4 flex justify-end"><Button disabled={!termin} loading={sTermin.isPending} onClick={() => save(sTermin, t, salahTermin, () => setTermin(null))}>Simpan</Button></div>}
      </Card>
      <PengaturanKasir />
      <PengaturanAset />
      <PengaturanPiutang />
      <PengaturanPembelian />
      <PengaturanPersetujuan />
    </div>
  );
}

export function MasterAkuntansiPage() {
  const [tab, setTab] = useState("coa");
  return (
    <>
      <PageHeader title="Master Akuntansi" description="Bagan akun, pemetaan jurnal otomatis, rekening kas/bank, dan pengaturan." />
      <Tabs value={tab} onValueChange={setTab} items={[{ value: "coa", label: "Bagan akun" }, { value: "pemetaan", label: "Pemetaan akun" }, { value: "rekening", label: "Rekening" }, { value: "pengaturan", label: "Pengaturan" }]}>
        <TabPanel value="coa"><CoaTree /></TabPanel>
        <TabPanel value="pemetaan"><Pemetaan /></TabPanel>
        <TabPanel value="rekening"><RekeningTab /></TabPanel>
        <TabPanel value="pengaturan"><PengaturanTab /></TabPanel>
      </Tabs>
    </>
  );
}
