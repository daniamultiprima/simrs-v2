"use client";

/**
 * JURNAL BERULANG (backend akuntansi/jurnal-berulang.js) — templat jurnal yang dibuat otomatis tiap periode
 * (sewa, amortisasi, akrual gaji tetap). Templat wajib disetujui pengguna lain sebelum aktif.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Ban, Check, Pencil, Play, Plus, Send, Trash2, X } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalSingkat, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Drawer } from "@/components/ui/modal";
import { Badge } from "@/components/ui/badge";
import { Alert, Spinner } from "@/components/ui/feedback";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { useConfirm } from "@/components/ui/confirm";
import { useAkt, useAktList, useAktMutation, type StatusJurnal } from "./api";
import { BalanceIndicator, Rp, StatusJurnalBadge, rupiahAkt } from "./components";
import { BarisEditor, hitungTotal, kosong, periksaBarisForm, type Baris } from "./jurnal-form";

type Status = "DRAFT" | "DIAJUKAN" | "AKTIF" | "NONAKTIF" | "DITOLAK" | "SELESAI";
type Frek = "MINGGUAN" | "BULANAN" | "TRIWULANAN" | "TAHUNAN";
type Templat = {
  id: number; nama: string; jenis: "UMUM" | "PENYESUAIAN"; keterangan: string; frekuensi: Frek; hari_ke: number;
  mulai: string; berakhir: string | null; berikut: string | null; balik_otomatis: number; perlu_persetujuan: number;
  total: number; status: Status; dibuat_oleh: number | null; dibuat_nama: string | null; galat_terakhir: string | null; jalan_terakhir: string | null; jumlah_jalan?: number;
};
type TemplatDetail = Templat & {
  disetujui_nama: string | null; catatan_review: string | null;
  baris: { akun_id: number; akun_kode: string; akun_nama: string; unit_id: number | null; unit_nama: string | null; debit: number; kredit: number; keterangan: string | null }[];
  jalan: { tanggal: string; jurnal_id: number | null; no_jurnal: string | null; status: StatusJurnal | null; total: number | null }[];
  hasil_jalan?: { dibuat: string[]; galat: string | null } | null;
};

const STATUS: Record<Status, { label: string; tone: "neutral" | "warning" | "success" | "danger" | "info" }> = {
  DRAFT: { label: "Draf", tone: "neutral" },
  DIAJUKAN: { label: "Menunggu persetujuan", tone: "warning" },
  AKTIF: { label: "Aktif", tone: "success" },
  NONAKTIF: { label: "Nonaktif", tone: "neutral" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  SELESAI: { label: "Selesai", tone: "info" },
};
const FREK: Record<Frek, string> = { MINGGUAN: "Mingguan", BULANAN: "Bulanan", TRIWULANAN: "Triwulanan", TAHUNAN: "Tahunan" };
const HARI = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];
const jadwalTeks = (t: Pick<Templat, "frekuensi" | "hari_ke">) =>
  t.frekuensi === "MINGGUAN" ? `Tiap ${HARI[t.hari_ke - 1] ?? "?"}` : `${FREK[t.frekuensi]}, ${t.hari_ke === 0 ? "akhir bulan" : `tgl ${t.hari_ke}`}`;

// ---------------------------------------------------------------------------
// Formulir templat
// ---------------------------------------------------------------------------
function FormTemplat({ open, onOpenChange, awal }: { open: boolean; onOpenChange: (o: boolean) => void; awal?: TemplatDetail | null }) {
  const [f, setF] = useState({ nama: "", jenis: "UMUM", keterangan: "", frekuensi: "BULANAN" as Frek, hari_ke: 0, mulai: toInputDate(), berakhir: "", balik_otomatis: false, perlu_persetujuan: false });
  const [baris, setBaris] = useState<Baris[]>([kosong(), kosong()]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const simpan = useAktMutation<Record<string, unknown>, TemplatDetail>(awal ? "patch" : "post", awal ? `/jurnal-berulang/${awal.id}` : "/jurnal-berulang");

  useEffect(() => {
    if (!open) return;
    setErrors({});
    if (awal) {
      setF({ nama: awal.nama, jenis: awal.jenis, keterangan: awal.keterangan, frekuensi: awal.frekuensi, hari_ke: awal.hari_ke, mulai: String(awal.mulai).slice(0, 10), berakhir: awal.berakhir ? String(awal.berakhir).slice(0, 10) : "", balik_otomatis: !!awal.balik_otomatis, perlu_persetujuan: !!awal.perlu_persetujuan });
      setBaris(awal.baris.map((b) => ({ ...kosong(), akun_id: b.akun_id, akun_label: `${b.akun_kode} — ${b.akun_nama}`, unit_id: b.unit_id, unit_label: b.unit_nama ?? undefined, debit: b.debit ? String(b.debit) : "", kredit: b.kredit ? String(b.kredit) : "", keterangan: b.keterangan ?? "" })));
    } else {
      setF({ nama: "", jenis: "UMUM", keterangan: "", frekuensi: "BULANAN", hari_ke: 0, mulai: toInputDate(), berakhir: "", balik_otomatis: false, perlu_persetujuan: false });
      setBaris([kosong(), kosong()]);
    }
  }, [open, awal]);

  const total = hitungTotal(baris);
  const seimbang = !total.invalid && total.d === total.k && total.d > 0;
  const mingguan = f.frekuensi === "MINGGUAN";

  const kirim = async (ajukan: boolean) => {
    const err: Record<string, string> = {};
    if (!f.nama.trim()) err.nama = "Nama wajib diisi";
    if (!f.keterangan.trim()) err.keterangan = "Keterangan wajib diisi";
    if (f.berakhir && f.berakhir < f.mulai) err.berakhir = "Sebelum tanggal mulai";
    const isi = periksaBarisForm(baris, err);
    setErrors(err);
    if (Object.keys(err).length) return;
    try {
      await simpan.mutateAsync({ ...f, berakhir: f.berakhir || null, balik_otomatis: mingguan ? false : f.balik_otomatis, baris: isi, ajukan });
      toast.success(ajukan ? "Templat diajukan — aktif setelah disetujui pengguna lain" : "Draf templat disimpan");
      onOpenChange(false);
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    }
  };

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      dismissable={false}
      width="max-w-5xl"
      title={awal ? `Ubah templat ${awal.nama}` : "Templat jurnal berulang baru"}
      description="Setelah disetujui, jurnal dibuat otomatis tiap jadwal (termasuk jadwal yang tertinggal sejak tanggal mulai)."
      footer={
        <>
          <span className="mr-auto w-full sm:w-auto"><BalanceIndicator ok={seimbang} detail={total.invalid ? "ada nominal tidak valid" : !seimbang ? `selisih ${rupiahAkt(Math.abs(total.selisih) / 100)}` : undefined} /></span>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button variant="outline" loading={simpan.isPending} onClick={() => kirim(false)}>Simpan draf</Button>
          <Button loading={simpan.isPending} disabled={!seimbang} onClick={() => kirim(true)}>Ajukan</Button>
        </>
      }
    >
      <div className="space-y-5">
        {awal?.status === "NONAKTIF" && <Alert tone="info">Templat yang diubah kembali menjadi draf, jadwalnya dihitung ulang dari tanggal mulai, dan wajib disetujui lagi. Tanggal yang sudah pernah dijurnal tidak dibuat ulang.</Alert>}
        <FormGrid cols={4}>
          <Field label="Nama templat" required error={errors.nama} className="sm:col-span-2"><Input value={f.nama} onChange={(e) => setF({ ...f, nama: e.target.value })} placeholder="mis. Sewa gedung parkir" /></Field>
          <Field label="Jenis jurnal"><Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value })} options={[{ value: "UMUM", label: "Jurnal umum" }, { value: "PENYESUAIAN", label: "Penyesuaian" }]} /></Field>
          <Field label="Frekuensi">
            <Select value={f.frekuensi} onChange={(e) => { const fr = e.target.value as Frek; setF({ ...f, frekuensi: fr, hari_ke: fr === "MINGGUAN" ? 1 : 0 }); }} options={Object.entries(FREK).map(([value, label]) => ({ value, label }))} />
          </Field>
          <Field label="Keterangan jurnal" required error={errors.keterangan} hint="Boleh memakai {bulan}, {periode}, {tanggal}" className="sm:col-span-2">
            <Input value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} placeholder="mis. Beban sewa gedung {bulan}" />
          </Field>
          <Field label={mingguan ? "Hari" : "Tanggal jurnal"}>
            <Select
              value={String(f.hari_ke)}
              onChange={(e) => setF({ ...f, hari_ke: Number(e.target.value) })}
              options={mingguan ? HARI.map((h, i) => ({ value: String(i + 1), label: h })) : [{ value: "0", label: "Akhir bulan" }, ...Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: `Tanggal ${i + 1}` }))]}
            />
          </Field>
          <Field label="Mulai" required><Input type="date" value={f.mulai} onChange={(e) => setF({ ...f, mulai: e.target.value })} /></Field>
          <Field label="Berakhir (opsional)" error={errors.berakhir}><Input type="date" value={f.berakhir} min={f.mulai} onChange={(e) => setF({ ...f, berakhir: e.target.value })} /></Field>
        </FormGrid>
        <div className="flex flex-wrap gap-6">
          {!mingguan && <Switch checked={f.balik_otomatis} onChange={(v) => setF({ ...f, balik_otomatis: v })} label="Balik otomatis tanggal 1 bulan berikutnya (akrual)" />}
          <Switch checked={f.perlu_persetujuan} onChange={(v) => setF({ ...f, perlu_persetujuan: v })} label="Tiap jurnal yang dibuat tetap perlu disetujui" />
        </div>
        <BarisEditor baris={baris} setBaris={setBaris} errors={errors} />
      </div>
    </Drawer>
  );
}

// ---------------------------------------------------------------------------
// Detail templat
// ---------------------------------------------------------------------------
function DetailTemplat({ id, onClose, onEdit }: { id: number; onClose: () => void; onEdit: (t: TemplatDetail) => void }) {
  const { can, user } = useAuth();
  const confirm = useConfirm();
  const { data: t } = useAkt<TemplatDetail>(`/jurnal-berulang/${id}`);
  const aksi = useAktMutation<{ aksi: string; body?: Record<string, unknown> }, TemplatDetail>("post", (b) => `/jurnal-berulang/${id}/${b.aksi}`);
  const hapus = useAktMutation<undefined>("delete", `/jurnal-berulang/${id}`);
  const run = async (a: string, pesan: string, body?: Record<string, unknown>) => {
    try {
      const r = await aksi.mutateAsync({ aksi: a, body });
      const hj = r.hasil_jalan;
      if (hj?.galat) toast.error(`${pesan}, tetapi jadwal gagal dijalankan: ${hj.galat}`);
      else toast.success(hj?.dibuat?.length ? `${pesan} — ${hj.dibuat.length} jurnal dibuat` : pesan);
    } catch (e) {
      toastGagal(e);
    }
  };
  const milik = t && t.dibuat_oleh === user?.id;
  const penyetuju = can("akuntansi.setujui");
  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      width="max-w-3xl"
      title={t?.nama ?? "Templat"}
      description={t ? `${jadwalTeks(t)} · mulai ${tanggalSingkat(t.mulai)}${t.berakhir ? ` s.d. ${tanggalSingkat(t.berakhir)}` : ""}` : undefined}
      footer={t && (
        <div className="flex w-full flex-wrap justify-end gap-2">
          {can("akuntansi.jurnal") && ["DRAFT", "DITOLAK", "NONAKTIF", "DIAJUKAN"].includes(t.status) && <Button size="sm" variant="ghost" icon={<Pencil />} onClick={() => onEdit(t)}>Ubah</Button>}
          {can("akuntansi.jurnal") && ["DRAFT", "DITOLAK", "NONAKTIF"].includes(t.status) && !t.jalan.length && (
            <Button size="sm" variant="danger-ghost" icon={<Trash2 />} onClick={async () => {
              if (!(await confirm({ title: "Hapus templat?", tone: "danger" }))) return;
              try { await hapus.mutateAsync(undefined); toast.success("Templat dihapus"); onClose(); } catch (e) { toastGagal(e); }
            }}>Hapus</Button>
          )}
          {can("akuntansi.jurnal") && ["DRAFT", "DITOLAK"].includes(t.status) && <Button size="sm" icon={<Send />} onClick={() => run("ajukan", "Templat diajukan")}>Ajukan</Button>}
          {penyetuju && t.status === "DIAJUKAN" && !milik && (<>
            <Button size="sm" variant="danger-ghost" icon={<X />} onClick={async () => {
              const r = await confirm({ title: "Tolak templat?", reason: true, tone: "danger" });
              if (r && typeof r === "object") run("tolak", "Templat ditolak", { catatan: r.reason });
            }}>Tolak</Button>
            <Button size="sm" icon={<Check />} onClick={() => run("setujui", "Templat disetujui & aktif")}>Setujui</Button>
          </>)}
          {penyetuju && t.status === "NONAKTIF" && !milik && <Button size="sm" icon={<Check />} onClick={() => run("setujui", "Templat diaktifkan kembali")}>Aktifkan kembali</Button>}
          {t.status === "AKTIF" && (penyetuju || milik) && <Button size="sm" variant="ghost" icon={<Ban />} onClick={() => run("nonaktif", "Templat dinonaktifkan")}>Nonaktifkan</Button>}
          {t.status === "AKTIF" && <Button size="sm" variant="outline" icon={<Play />} onClick={() => run("jalankan", "Jadwal jatuh tempo dijalankan")}>Jalankan sekarang</Button>}
        </div>
      )}
    >
      {!t ? <Spinner /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Badge>
            {!!t.balik_otomatis && <Badge tone="info">balik otomatis</Badge>}
            {!!t.perlu_persetujuan && <Badge tone="neutral">jurnal perlu disetujui</Badge>}
            {t.status === "AKTIF" && t.berikut && <span className="text-sm text-muted">Jadwal berikut: <b>{tanggalSingkat(t.berikut)}</b></span>}
          </div>
          {t.galat_terakhir && <Alert tone="danger" title="Jadwal gagal dijalankan (akan dicoba lagi)">{t.galat_terakhir}{t.jalan_terakhir ? ` — ${tanggalJam(t.jalan_terakhir)}` : ""}</Alert>}
          {t.status === "DITOLAK" && t.catatan_review && <Alert tone="danger" title="Ditolak">{t.catatan_review}</Alert>}
          {t.status === "DIAJUKAN" && milik && <Alert tone="info">Menunggu persetujuan pengguna lain (akuntansi.setujui).</Alert>}
          <p className="text-sm"><span className="text-muted">Keterangan:</span> {t.keterangan}</p>
          <p className="text-xs text-muted">Dibuat/diubah: {t.dibuat_nama ?? "-"} · Disetujui: {t.disetujui_nama ?? "-"}</p>
          <table className="w-full text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">Akun</th><th className="text-left">Unit</th><th className="text-right">Debit</th><th className="text-right">Kredit</th></tr></thead>
            <tbody>{t.baris.map((b, i) => (
              <tr key={i} className="border-b border-border/60">
                <td className={b.kredit > 0 ? "py-2 pl-6" : "py-2"}><span className="tabular mr-2 text-xs text-subtle">{b.akun_kode}</span>{b.akun_nama}{b.keterangan && <p className="text-xs text-muted">{b.keterangan}</p>}</td>
                <td className="text-xs text-muted">{b.unit_nama ?? "-"}</td>
                <td className="text-right">{b.debit ? <Rp v={b.debit} /> : ""}</td>
                <td className="text-right">{b.kredit ? <Rp v={b.kredit} /> : ""}</td>
              </tr>
            ))}</tbody>
          </table>
          <div>
            <p className="mb-1 text-xs font-semibold uppercase text-muted">Riwayat jurnal dibuat</p>
            {!t.jalan.length ? <p className="text-sm text-muted">Belum ada.</p> : (
              <table className="w-full text-sm">
                <tbody>{t.jalan.map((r) => (
                  <tr key={r.tanggal} className="border-b border-border/60">
                    <td className="py-1.5">{tanggalSingkat(r.tanggal)}</td>
                    <td className="tabular">{r.no_jurnal ?? "-"}</td>
                    <td>{r.status ? <StatusJurnalBadge status={r.status} /> : "-"}</td>
                    <td className="text-right">{r.total != null ? <Rp v={r.total} /> : ""}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </Drawer>
  );
}

// ---------------------------------------------------------------------------
// Halaman
// ---------------------------------------------------------------------------
export function JurnalBerulangPage() {
  const { can } = useAuth();
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [form, setForm] = useState<{ open: boolean; awal: TemplatDetail | null }>({ open: false, awal: null });
  const [lihat, setLihat] = useState<number | null>(null);
  const { data, isLoading, error, refetch } = useAktList<Templat>("/jurnal-berulang", { status, page, limit: 30 });
  const columns: Column<Templat>[] = [
    { key: "nama", header: "Templat", cell: (t) => (<div><p className="font-semibold">{t.nama}</p><p className="text-xs text-muted">{t.keterangan}</p></div>) },
    { key: "jadwal", header: "Jadwal", cell: (t) => (<div><p className="text-sm">{jadwalTeks(t)}</p><p className="text-xs text-muted">{t.status === "AKTIF" && t.berikut ? `berikut ${tanggalSingkat(t.berikut)}` : `mulai ${tanggalSingkat(t.mulai)}`}{t.balik_otomatis ? " · balik otomatis" : ""}</p></div>) },
    { key: "total", header: "Nilai", align: "right", cell: (t) => <Rp v={t.total} /> },
    { key: "jalan", header: "Dibuat", align: "right", cell: (t) => <span className="tabular text-sm">{t.jumlah_jalan ?? 0}×</span>, hideOnMobile: true },
    { key: "status", header: "Status", cell: (t) => (<div className="flex items-center gap-1"><Badge tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Badge>{t.galat_terakhir && <AlertTriangle className="size-4 text-danger" aria-label="Ada galat" />}</div>) },
  ];
  return (
    <div className="space-y-4">
      <PageHeader title="Jurnal Berulang" description="Templat jurnal yang dibuat otomatis tiap periode — sewa, amortisasi, akrual. Aktif setelah disetujui pengguna lain." actions={can("akuntansi.jurnal") && <Button icon={<Plus />} onClick={() => setForm({ open: true, awal: null })}>Templat baru</Button>} />
      <Card>
        <CardHeader title="Daftar templat" actions={<Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} options={[{ value: "", label: "Semua status" }, ...Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }))]} />} />
        <DataTable columns={columns} rows={data?.data} rowKey={(t) => t.id} loading={isLoading} error={error ? String(error) : null} onRetry={refetch} onRowClick={(t) => setLihat(t.id)} empty="Belum ada templat jurnal berulang" />
        <Pagination meta={data?.meta} onPageChange={setPage} />
      </Card>
      <Alert tone="info">
        Jurnal dari templat AKTIF dibuat otomatis (dicek tiap jam) pada tanggal jadwal, langsung POSTED atas nama penyetuju templat — kecuali dipilih &quot;tetap perlu disetujui&quot;.
        Bila periodenya sudah ditutup, jadwal tidak dilewati: galat ditampilkan di templat sampai periodenya dibuka atau templatnya diubah.
      </Alert>
      <FormTemplat open={form.open} onOpenChange={(o) => setForm((f) => ({ ...f, open: o }))} awal={form.awal} />
      {lihat && <DetailTemplat id={lihat} onClose={() => setLihat(null)} onEdit={(t) => { setLihat(null); setForm({ open: true, awal: t }); }} />}
    </div>
  );
}
