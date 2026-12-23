"use client";

/**
 * ANGGARAN / RKAP / RBA PER PUSAT BIAYA — penyusunan berversi, persetujuan berjenjang (penyusun →
 * verifikator → penyetuju), realisasi otomatis dari jurnal, % serapan, pergeseran & revisi beraudit.
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowLeftRight, Check, FileText, Plus, RefreshCw, Save, Settings2, Trash2, X } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggalJam, toInputDate } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { AngkaInput, UangInput } from "@/components/ui/standar-input";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Badge, type Tone } from "@/components/ui/badge";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { AkunCombobox, BalanceIndicator, ExportPrint, Rp, rupiahAkt } from "@/features/akuntansi/components";
import { useAnggaran, useAnggaranAksi, type AnggaranDetail, type AnggaranRingkas, type BarisAnggaran, type Realisasi, type StatusAnggaran } from "./api";

const tahunIni = new Date().getFullYear();
const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const STATUS: Record<StatusAnggaran, { label: string; tone: Tone }> = {
  DRAFT: { label: "Draf", tone: "neutral" }, DIAJUKAN: { label: "Diajukan", tone: "warning" }, DIVERIFIKASI: { label: "Diverifikasi", tone: "info" },
  DISETUJUI: { label: "Disahkan", tone: "success" }, DITOLAK: { label: "Ditolak", tone: "danger" }, DIGANTI: { label: "Digantikan revisi", tone: "neutral" },
};
const STATUS_REAL: Record<string, { label: string; tone: Tone }> = {
  NORMAL: { label: "Normal", tone: "neutral" }, MENDEKATI: { label: "Mendekati", tone: "warning" }, MELAMPAUI: { label: "Melampaui", tone: "danger" },
  MELAMPAUI_AMBANG: { label: "Melampaui ambang", tone: "danger" }, TERCAPAI: { label: "Tercapai", tone: "success" },
};

// ---------------------------------------------------------------------------
function AnggaranBaru({ open, tahun, onClose, onDibuat }: { open: boolean; tahun: number; onClose: () => void; onDibuat: (id: number) => void }) {
  // Persen memakai AngkaInput (format Indonesia): dulu Number("1.500".replace(",", ".")) = 1,5.
  const [f, setF] = useState({ tahun: String(tahun), jenis: "RKAP", nama: "", ambang: "" as number | "", catatan: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const aksi = useAnggaranAksi<AnggaranDetail>();
  useEffect(() => {
    if (open) {
      setF({ tahun: String(tahun), jenis: "RKAP", nama: `Anggaran ${tahun}`, ambang: "", catatan: "" });
      setErr({});
    }
  }, [open, tahun]);
  return (
    <Modal open={open} onOpenChange={(o) => !o && onClose()} title="Susun anggaran baru"
      onSubmit={async () => {
        const e: Record<string, string> = {};
        if (!/^\d{4}$/.test(f.tahun)) e.tahun = "Tahun 4 digit";
        if (!f.nama.trim()) e.nama = "Wajib diisi";
        if (f.jenis === "RBA" && f.ambang !== "" && !(f.ambang >= 0 && f.ambang <= 100)) e.ambang_batas_persen = Number.isFinite(f.ambang) ? "0–100" : "Angka tidak valid (contoh 12,5)";
        setErr(e);
        if (Object.keys(e).length) return;
        try {
          const r = await aksi.mutateAsync({ path: "", body: { tahun: Number(f.tahun), jenis: f.jenis, nama: f.nama, ambang_batas_persen: f.jenis === "RBA" && f.ambang !== "" ? f.ambang : null, catatan: f.catatan || null } });
          toast.success("Anggaran dibuat");
          onDibuat(r.id);
          onClose();
        } catch (x) { toastGagal(x, { setFields: setErr }); }
      }}
      footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" loading={aksi.isPending}>Buat</Button></>}>
      <FormGrid cols={2}>
        <Field label="Tahun" required error={err.tahun}><Input inputMode="numeric" value={f.tahun} onChange={(e) => setF({ ...f, tahun: e.target.value })} /></Field>
        <Field label="Jenis"><Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value })} options={[{ value: "RKAP", label: "RKAP (swasta)" }, { value: "RBA", label: "RBA (BLU/BLUD)" }]} /></Field>
        <Field label="Nama" required error={err.nama} className="sm:col-span-2"><Input value={f.nama} onChange={(e) => setF({ ...f, nama: e.target.value })} /></Field>
        {f.jenis === "RBA" && <Field label="Ambang batas belanja (%)" hint="Permendagri 79/2018 Ps. 74" error={err.ambang_batas_persen}><AngkaInput trailing="%" value={f.ambang} onChange={(v) => setF({ ...f, ambang: v })} /></Field>}
        <Field label="Catatan" className="sm:col-span-2"><Input value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} /></Field>
      </FormGrid>
    </Modal>
  );
}

function BarisForm({ anggaranId, baris, open, onClose }: { anggaranId: number; baris: BarisAnggaran | null; open: boolean; onClose: () => void }) {
  type Mode = "TOTAL" | "VOLUME" | "BULAN";
  const kosong = { akun_id: null as number | null, akun_label: "", unit_id: null as number | null, unit_label: "", uraian: "", mode: "TOTAL" as Mode, total: "" as number | "", volume: "" as number | "", satuan: "", harga: "" as number | "", bulan: Array(12).fill("") as (number | "")[], maju: "" as number | "" };
  const [f, setF] = useState(kosong);
  const [err, setErr] = useState<Record<string, string>>({});
  const aksi = useAnggaranAksi();
  useEffect(() => {
    if (!open) return;
    setErr({});
    if (baris) setF({ akun_id: baris.akun_id, akun_label: `${baris.akun_kode} — ${baris.akun_nama}`, unit_id: baris.unit_id, unit_label: baris.unit_nama ?? "", uraian: baris.uraian ?? "", mode: "BULAN", total: baris.total, volume: baris.volume == null ? "" : Number(baris.volume), satuan: baris.satuan ?? "", harga: baris.harga_satuan ?? "", bulan: baris.bulan, maju: baris.prakiraan_maju ?? "" });
    else setF(kosong);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, baris]);
  const jumlahBulan = f.bulan.reduce<number>((s, v) => s + (v === "" ? 0 : Number(v)), 0);
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!f.akun_id) e.akun_id = "Wajib dipilih";
    const vol = f.volume === "" ? null : f.volume;
    if (f.mode === "TOTAL" && (f.total === "" || f.total < 0)) e.total = "Isi total ≥ 0";
    if (f.mode === "VOLUME") {
      if (vol == null || !(vol >= 0)) e.volume = vol != null && !Number.isFinite(vol) ? "Angka tidak valid (contoh 1.500 atau 2,5)" : "Isi volume ≥ 0";
      if (f.harga === "" || f.harga < 0) e.harga_satuan = "Isi harga satuan";
    }
    if (f.mode === "BULAN" && f.bulan.some((v) => v !== "" && v < 0)) e.bulan = "Tidak boleh negatif";
    if (vol != null && !Number.isFinite(vol)) e.volume = "Angka tidak valid (contoh 1.500 atau 2,5)";
    setErr(e);
    if (Object.keys(e).length) return;
    const body: Record<string, unknown> = { akun_id: f.akun_id, unit_id: f.unit_id, uraian: f.uraian || null, satuan: f.satuan || null, volume: vol, harga_satuan: f.harga === "" ? null : f.harga, prakiraan_maju: f.maju === "" ? null : f.maju };
    if (f.mode === "TOTAL") body.total = f.total;
    else if (f.mode === "BULAN") body.bulan = f.bulan.map((v) => (v === "" ? 0 : v));
    try {
      if (baris) await aksi.mutateAsync({ method: "patch", path: `/${anggaranId}/baris/${baris.id}`, body });
      else await aksi.mutateAsync({ path: `/${anggaranId}/baris`, body });
      toast.success("Baris anggaran disimpan");
      onClose();
    } catch (x) { toastGagal(x, { setFields: setErr }); }
  };
  return (
    <Modal open={open} onOpenChange={(o) => !o && onClose()} size="lg" title={baris ? "Ubah baris anggaran" : "Tambah baris anggaran"} description="Pendapatan, beban, atau belanja modal (aset tetap) per pusat biaya."
      onSubmit={simpan}
      footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" loading={aksi.isPending} icon={<Save />}>Simpan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Akun" required error={err.akun_id}><AkunCombobox value={f.akun_id} initialLabel={f.akun_label || undefined} tipe="PENDAPATAN,BEBAN,ASET" invalid={!!err.akun_id} onChange={(v) => setF({ ...f, akun_id: v })} /></Field>
        <Field label="Pusat biaya (unit)" hint="Kosong = tingkat RS" error={err.unit_id}><Combobox<number> endpoint="/master/unit/options" value={f.unit_id} initialLabel={f.unit_label || undefined} onChange={(v) => setF({ ...f, unit_id: v })} placeholder="Tingkat RS" /></Field>
        <Field label="Uraian" className="sm:col-span-2"><Input value={f.uraian} onChange={(e) => setF({ ...f, uraian: e.target.value })} /></Field>
        <Field label="Cara isi"><Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as Mode })} options={[{ value: "TOTAL", label: "Total tahunan (dibagi rata)" }, { value: "VOLUME", label: "Volume × harga satuan (RBA)" }, { value: "BULAN", label: "Rincian 12 bulan" }]} /></Field>
        <Field label="Perkiraan maju (tahun berikutnya)"><UangInput desimal={2} value={f.maju} onChange={(v) => setF({ ...f, maju: v })} /></Field>
        {f.mode === "TOTAL" && <Field label="Total tahunan" required error={err.total}><UangInput desimal={2} value={f.total} invalid={!!err.total} onChange={(v) => setF({ ...f, total: v })} /></Field>}
        <Field label="Volume" error={err.volume}><AngkaInput value={f.volume} invalid={!!err.volume} onChange={(v) => setF({ ...f, volume: v })} /></Field>
        <Field label="Satuan"><Input value={f.satuan} maxLength={30} onChange={(e) => setF({ ...f, satuan: e.target.value })} placeholder="kunjungan / paket / unit" /></Field>
        <Field label="Harga satuan" error={err.harga_satuan}><UangInput desimal={2} value={f.harga} onChange={(v) => setF({ ...f, harga: v })} /></Field>
      </FormGrid>
      {f.mode === "BULAN" && (
        <div className="mt-4">
          <p className="mb-2 text-sm font-medium">Rincian bulanan · total {rupiahAkt(jumlahBulan)}{err.bulan && <span className="ml-2 text-danger">{err.bulan}</span>}</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {BULAN.map((b, i) => <Field key={b} label={b}><UangInput desimal={2} value={f.bulan[i]} onChange={(v) => setF({ ...f, bulan: f.bulan.map((x, j) => (j === i ? v : x)) })} /></Field>)}
          </div>
        </div>
      )}
    </Modal>
  );
}

function IsiRealisasi({ anggaran, open, onClose }: { anggaran: AnggaranDetail; open: boolean; onClose: () => void }) {
  const [f, setF] = useState({ tahun: String(anggaran.tahun - 1), kenaikan: 0 as number | "", timpa: false });
  const [err, setErr] = useState<Record<string, string>>({});
  const aksi = useAnggaranAksi<{ tambah: number; ubah: number }>();
  return (
    <Modal open={open} onOpenChange={(o) => !o && onClose()} title="Susun dari realisasi tahun lalu" description="Pola bulanan realisasi per akun & pusat biaya disalin, dikali (1 + kenaikan %)."
      footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button loading={aksi.isPending} onClick={async () => {
        const k = f.kenaikan === "" ? NaN : f.kenaikan;
        const e: Record<string, string> = {};
        if (!/^\d{4}$/.test(f.tahun) || Number(f.tahun) >= anggaran.tahun) e.tahun_sumber = "Tahun sebelum tahun anggaran";
        if (f.kenaikan === "") e.kenaikan_persen = "Wajib diisi (0 bila tanpa kenaikan)";
        else if (!Number.isFinite(k)) e.kenaikan_persen = "Angka tidak valid (contoh 5 atau 2,5)";
        else if (k < -100 || k > 500) e.kenaikan_persen = "-100 s.d. 500";
        setErr(e);
        if (Object.keys(e).length) return;
        try {
          const r = await aksi.mutateAsync({ path: `/${anggaran.id}/isi-realisasi`, body: { tahun_sumber: Number(f.tahun), kenaikan_persen: k, timpa: f.timpa } });
          toast.success(`${r.tambah} baris baru, ${r.ubah} ditimpa`);
          onClose();
        } catch (x) { toastGagal(x, { setFields: setErr }); }
      }}>Isi</Button></>}>
      <FormGrid cols={2}>
        <Field label="Tahun sumber" error={err.tahun_sumber}><Input inputMode="numeric" value={f.tahun} onChange={(e) => setF({ ...f, tahun: e.target.value })} /></Field>
        <Field label="Kenaikan (%)" error={err.kenaikan_persen}><AngkaInput trailing="%" value={f.kenaikan} onChange={(v) => setF({ ...f, kenaikan: v })} /></Field>
        <Checkbox className="sm:col-span-2" label="Timpa baris yang sudah ada" checked={f.timpa} onChange={(e) => setF({ ...f, timpa: e.target.checked })} />
      </FormGrid>
    </Modal>
  );
}

function PergeseranForm({ anggaran, open, onClose }: { anggaran: AnggaranDetail; open: boolean; onClose: () => void }) {
  const [f, setF] = useState({ dari: "", ke: "", bulan: String(new Date().getMonth() + 1), nilai: "" as number | "", alasan: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const aksi = useAnggaranAksi();
  const opsi = anggaran.baris.map((b) => ({ value: String(b.id), label: `${b.akun_kode} ${b.akun_nama}${b.unit_nama ? ` · ${b.unit_nama}` : " · RS"}` }));
  const asal = anggaran.baris.find((b) => String(b.id) === f.dari);
  return (
    <Modal open={open} onOpenChange={(o) => !o && onClose()} size="lg" title="Ajukan pergeseran anggaran" description="Disetujui oleh pemegang izin pengesahan (bukan pengaju)."
      onSubmit={async () => {
        const e: Record<string, string> = {};
        if (!f.dari) e.dari_baris_id = "Wajib dipilih";
        if (!f.ke) e.ke_baris_id = "Wajib dipilih";
        else if (f.ke === f.dari) e.ke_baris_id = "Harus berbeda";
        if (f.nilai === "" || !(f.nilai > 0)) e.nilai = "Harus > 0";
        else if (asal && f.nilai > asal.bulan[Number(f.bulan) - 1]) e.nilai = `Maks. ${rupiahAkt(asal.bulan[Number(f.bulan) - 1])}`;
        if (!f.alasan.trim()) e.alasan = "Wajib diisi";
        setErr(e);
        if (Object.keys(e).length) return;
        try { await aksi.mutateAsync({ path: `/${anggaran.id}/pergeseran`, body: { dari_baris_id: Number(f.dari), ke_baris_id: Number(f.ke), bulan: Number(f.bulan), nilai: f.nilai, alasan: f.alasan } }); toast.success("Pergeseran diajukan"); onClose(); } catch (x) { toastGagal(x, { setFields: setErr }); }
      }}
      footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" loading={aksi.isPending}>Ajukan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Dari baris" required error={err.dari_baris_id}><Select value={f.dari} onChange={(e) => setF({ ...f, dari: e.target.value })} placeholder="— Pilih —" options={opsi} /></Field>
        <Field label="Ke baris" required error={err.ke_baris_id}><Select value={f.ke} onChange={(e) => setF({ ...f, ke: e.target.value })} placeholder="— Pilih —" options={opsi} /></Field>
        <Field label="Bulan" hint={asal ? `Tersedia ${rupiahAkt(asal.bulan[Number(f.bulan) - 1])}` : undefined}><Select value={f.bulan} onChange={(e) => setF({ ...f, bulan: e.target.value })} options={BULAN.map((b, i) => ({ value: String(i + 1), label: b }))} /></Field>
        <Field label="Nilai" required error={err.nilai}><UangInput desimal={2} value={f.nilai} invalid={!!err.nilai} onChange={(v) => setF({ ...f, nilai: v })} /></Field>
        <Field label="Alasan" required error={err.alasan} className="sm:col-span-2"><Input value={f.alasan} maxLength={500} onChange={(e) => setF({ ...f, alasan: e.target.value })} /></Field>
      </FormGrid>
    </Modal>
  );
}

function RealisasiTab({ anggaran }: { anggaran: AnggaranDetail }) {
  const def = anggaran.tahun === tahunIni ? toInputDate() : `${anggaran.tahun}-12-31`;
  const [sampai, setSampai] = useState(def);
  const { data, isLoading, error, refetch } = useAnggaran<Realisasi>(`/${anggaran.id}/realisasi`, { sampai });
  const kolom: Column<Realisasi["baris"][number]>[] = [
    { key: "a", header: "Akun / pusat biaya", cell: (b) => <div><p><span className="tabular text-xs text-subtle">{b.akun_kode}</span> {b.akun_nama}</p><p className="text-xs text-muted">{b.unit_nama ?? "Tingkat RS"}{b.uraian ? ` · ${b.uraian}` : ""}</p></div> },
    { key: "ang", header: "Anggaran", align: "right", cell: (b) => <Rp v={b.anggaran} /> },
    { key: "sd", header: "Anggaran s.d.", align: "right", hideOnMobile: true, cell: (b) => <Rp v={b.anggaran_sd} muted /> },
    { key: "r", header: "Realisasi", align: "right", cell: (b) => <Rp v={b.realisasi} bold /> },
    { key: "p", header: "Serapan", align: "right", cell: (b) => (b.serapan_persen == null ? "-" : `${angka(b.serapan_persen, 1)}%`) },
    { key: "s", header: "Sisa", align: "right", hideOnMobile: true, cell: (b) => <Rp v={b.sisa} /> },
    { key: "st", header: "Status", cell: (b) => <Badge tone={STATUS_REAL[b.status].tone}>{STATUS_REAL[b.status].label}</Badge> },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Realisasi s.d."><Input type="date" value={sampai} min={`${anggaran.tahun}-01-01`} max={`${anggaran.tahun}-12-31`} onChange={(e) => setSampai(e.target.value)} /></Field>
        {data && data.cocok_buku_besar != null && <BalanceIndicator ok={data.cocok_buku_besar} labelOk="Realisasi = buku besar" labelBad="Realisasi ≠ buku besar" />}
        {data && <div className="ml-auto"><ExportPrint filename={`realisasi-anggaran-${anggaran.tahun}-v${anggaran.versi}`} sheets={() => [{ name: "Realisasi", title: `Realisasi ${anggaran.nama} (v${anggaran.versi})`, subtitle: `s.d. ${data.sampai}`, columns: [{ header: "Akun", key: "akun_kode" }, { header: "Nama akun", key: "akun_nama", width: 36 }, { header: "Pusat biaya", key: "unit_nama", width: 24 }, { header: "Kelompok", key: "kelompok" }, { header: "Anggaran", key: "anggaran", format: "rupiah" }, { header: "Anggaran s.d.", key: "anggaran_sd", format: "rupiah" }, { header: "Realisasi", key: "realisasi", format: "rupiah" }, { header: "Serapan %", key: "serapan_persen", format: "number" }, { header: "Sisa", key: "sisa", format: "rupiah" }, { header: "Status", key: "status" }], rows: data.baris.map((b) => ({ ...b, unit_nama: b.unit_nama ?? "Tingkat RS" })) }]} /></div>}
      </div>
      {error ? <ErrorState message={errorMessage(error)} onRetry={refetch} /> : isLoading || !data ? <Spinner /> : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            {(["PENDAPATAN", "BELANJA", "MODAL"] as const).map((k) => (
              <StatCard key={k} label={k === "PENDAPATAN" ? "Pendapatan" : k === "BELANJA" ? "Belanja/beban" : "Belanja modal"} tone={k === "PENDAPATAN" ? "success" : k === "BELANJA" ? "warning" : "info"}
                value={<Rp v={data.ringkasan[k].realisasi} />} hint={<>dari <Rp v={data.ringkasan[k].anggaran} /> · {data.ringkasan[k].serapan_persen == null ? "-" : `${angka(data.ringkasan[k].serapan_persen!, 1)}%`}{data.ringkasan[k].tidak_dianggarkan ? <> · tidak dianggarkan <Rp v={data.ringkasan[k].tidak_dianggarkan} /></> : null}</>} />
            ))}
          </div>
          <Card padded={false}><DataTable columns={kolom} rows={data.baris} rowKey={(b) => b.id} empty={<p className="py-8 text-center text-sm text-muted">Belum ada baris anggaran.</p>} /></Card>
          {data.tidak_dianggarkan.length > 0 && (
            <Card>
              <CardHeader title="Realisasi tanpa anggaran" description="Akun/pusat biaya yang terjurnal tetapi tidak ada di anggaran." />
              <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm"><tbody>
                {data.tidak_dianggarkan.map((t) => <tr key={`${t.akun_id}-${t.unit_nama}`} className="border-b border-border/60"><td className="py-1.5"><span className="tabular text-xs text-subtle">{t.kode}</span> {t.nama}</td><td className="text-muted">{t.unit_nama ?? "-"}</td><td className="text-right"><Rp v={t.nilai} /></td></tr>)}
              </tbody></table></div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function Detail({ id, onHapus, onPilih }: { id: number; onHapus: () => void; onPilih: (id: number) => void }) {
  const { can, user } = useAuth();
  const confirm = useConfirm();
  const { data: a, isLoading, error, refetch } = useAnggaran<AnggaranDetail>(`/${id}`);
  const aksi = useAnggaranAksi<AnggaranDetail>();
  const [tab, setTab] = useState("baris");
  const [barisEdit, setBarisEdit] = useState<{ open: boolean; baris: BarisAnggaran | null }>({ open: false, baris: null });
  const [isi, setIsi] = useState(false);
  const [geser, setGeser] = useState(false);
  if (error) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  if (isLoading || !a) return <Spinner />;
  const ubah = can("anggaran.susun") && (a.status === "DRAFT" || a.status === "DITOLAK");
  const uid = user?.id;
  const jalan = async (path: string, body: unknown, pesan: string) => {
    try { await aksi.mutateAsync({ path: `/${id}${path}`, body }); toast.success(pesan); } catch (e) { toastGagal(e); }
  };
  const tolak = async () => {
    const r = await confirm({ title: "Tolak anggaran?", reason: true, reasonLabel: "Alasan penolakan", tone: "danger" });
    if (r && typeof r === "object") await jalan("/tolak", { catatan: r.reason }, "Anggaran ditolak");
  };
  const kolom: Column<BarisAnggaran>[] = [
    { key: "a", header: "Akun / pusat biaya", cell: (b) => <div><p><span className="tabular text-xs text-subtle">{b.akun_kode}</span> {b.akun_nama}</p><p className="text-xs text-muted">{b.unit_nama ?? "Tingkat RS"}{b.uraian ? ` · ${b.uraian}` : ""}</p></div> },
    { key: "k", header: "Kelompok", hideOnMobile: true, cell: (b) => <Badge tone={b.kelompok === "PENDAPATAN" ? "success" : b.kelompok === "MODAL" ? "info" : "warning"}>{b.kelompok === "BELANJA" ? "Belanja" : b.kelompok === "MODAL" ? "Modal" : "Pendapatan"}</Badge> },
    { key: "v", header: "Volume × harga", hideOnMobile: true, cell: (b) => (b.volume != null && b.harga_satuan != null ? <span className="text-xs">{angka(b.volume, 2)} {b.satuan ?? ""} × {rupiahAkt(b.harga_satuan)}</span> : "-") },
    { key: "t", header: "Jumlah", align: "right", cell: (b) => <Rp v={b.total} bold /> },
    { key: "m", header: "Perkiraan maju", align: "right", hideOnMobile: true, cell: (b) => (b.prakiraan_maju == null ? "-" : <Rp v={b.prakiraan_maju} />) },
    {
      key: "x", header: "", align: "right", cell: (b) => ubah && (
        <div className="flex justify-end gap-1">
          <Button size="xs" variant="secondary" onClick={() => setBarisEdit({ open: true, baris: b })}>Ubah</Button>
          <Button size="xs" variant="ghost" icon={<Trash2 />} aria-label="Hapus baris" onClick={async () => {
            if (!(await confirm({ title: `Hapus baris ${b.akun_kode}?`, tone: "danger" }))) return;
            try { await aksi.mutateAsync({ method: "delete", path: `/${id}/baris/${b.id}` }); toast.success("Baris dihapus"); } catch (e) { toastGagal(e); }
          }} />
        </div>
      ),
    },
  ];
  return (
    <Card>
      <CardHeader
        title={<span>{a.nama} <span className="text-sm font-normal text-muted">· {a.jenis} {a.tahun} versi {a.versi}</span></span>}
        description={<span className="flex flex-wrap items-center gap-2"><Badge tone={STATUS[a.status].tone} dot>{STATUS[a.status].label}</Badge>{a.ambang_batas_persen != null && <span>Ambang batas {angka(a.ambang_batas_persen, 2)}%</span>}{a.dasar_versi && <span>Revisi dari versi {a.dasar_versi}: {a.alasan_revisi}</span>}</span>}
        actions={<Button size="sm" variant="outline" icon={<FileText />} onClick={() => window.open(`/cetak/rba/${a.id}`, "_blank", "noopener")}>Cetak {a.jenis}</Button>}
      />
      {a.catatan_review && <Alert tone={a.status === "DITOLAK" ? "danger" : "info"} className="mb-4" title="Catatan peninjau">{a.catatan_review}</Alert>}
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <StatCard label="Pendapatan" value={<Rp v={a.total.pendapatan} />} tone="success" />
        <StatCard label="Belanja/beban" value={<Rp v={a.total.belanja} />} tone="warning" />
        <StatCard label="Belanja modal" value={<Rp v={a.total.modal} />} tone="info" />
      </div>
      <div className="mb-4 flex flex-wrap gap-2">
        {ubah && <Button size="sm" icon={<Plus />} onClick={() => setBarisEdit({ open: true, baris: null })}>Tambah baris</Button>}
        {ubah && <Button size="sm" variant="secondary" icon={<RefreshCw />} onClick={() => setIsi(true)}>Dari realisasi tahun lalu</Button>}
        {ubah && <Button size="sm" variant="secondary" icon={<Check />} loading={aksi.isPending} onClick={async () => (await confirm({ title: "Ajukan anggaran untuk diverifikasi?" })) && jalan("/ajukan", {}, "Anggaran diajukan")}>Ajukan</Button>}
        {a.status === "DIAJUKAN" && can("anggaran.verifikasi") && uid !== a.dibuat_oleh && uid !== a.diajukan_oleh && <Button size="sm" icon={<Check />} loading={aksi.isPending} onClick={() => jalan("/verifikasi", {}, "Anggaran diverifikasi")}>Verifikasi</Button>}
        {a.status === "DIVERIFIKASI" && can("anggaran.setujui") && ![a.dibuat_oleh, a.diajukan_oleh, a.diverifikasi_oleh].includes(uid ?? -1) && <Button size="sm" icon={<Check />} loading={aksi.isPending} onClick={async () => (await confirm({ title: "Sahkan anggaran?", description: "Versi yang disahkan sebelumnya untuk tahun ini akan digantikan." })) && jalan("/setujui", {}, "Anggaran disahkan")}>Sahkan</Button>}
        {((a.status === "DIAJUKAN" && can("anggaran.verifikasi")) || (a.status === "DIVERIFIKASI" && can("anggaran.setujui"))) && uid !== a.dibuat_oleh && <Button size="sm" variant="danger" icon={<X />} onClick={tolak}>Tolak</Button>}
        {a.status === "DISETUJUI" && can("anggaran.susun") && <Button size="sm" variant="secondary" icon={<ArrowLeftRight />} onClick={() => setGeser(true)}>Ajukan pergeseran</Button>}
        {a.status === "DISETUJUI" && can("anggaran.susun") && <Button size="sm" variant="secondary" onClick={async () => {
          const r = await confirm({ title: "Buat revisi anggaran?", description: "Versi baru (draf) disalin dari versi ini; versi ini tetap berlaku sampai revisi disahkan.", reason: true, reasonLabel: "Alasan revisi", reasonMinLength: 5 });
          if (r && typeof r === "object") {
            try { const b = await aksi.mutateAsync({ path: `/${id}/revisi`, body: { alasan: r.reason } }); toast.success(`Revisi versi ${b.versi} dibuat`); onPilih(b.id); } catch (e) { toastGagal(e); }
          }
        }}>Revisi</Button>}
        {ubah && <Button size="sm" variant="ghost" icon={<Trash2 />} onClick={async () => {
          if (!(await confirm({ title: "Hapus draf anggaran ini?", tone: "danger" }))) return;
          try { await aksi.mutateAsync({ method: "delete", path: `/${id}` }); toast.success("Draf dihapus"); onHapus(); } catch (e) { toastGagal(e); }
        }}>Hapus draf</Button>}
      </div>
      <Tabs value={tab} onValueChange={setTab} items={[{ value: "baris", label: `Baris (${a.baris.length})` }, { value: "realisasi", label: "Realisasi & serapan" }, { value: "geser", label: `Pergeseran (${a.pergeseran.length})` }, { value: "riwayat", label: "Riwayat" }]}>
        <TabPanel value="baris"><DataTable columns={kolom} rows={a.baris} rowKey={(b) => b.id} empty={<EmptyState title="Belum ada baris" description="Tambahkan baris atau isi dari realisasi tahun lalu." />} /></TabPanel>
        <TabPanel value="realisasi"><RealisasiTab anggaran={a} /></TabPanel>
        <TabPanel value="geser">
          <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">Dari → ke</th><th className="text-left">Bulan</th><th className="text-right">Nilai</th><th className="text-left">Status</th><th /></tr></thead>
            <tbody>{a.pergeseran.map((p) => (
              <tr key={p.id} className="border-b border-border/60 align-top">
                <td className="py-1.5"><p>{p.dari_label}</p><p className="text-muted">→ {p.ke_label}</p><p className="text-xs text-subtle">{p.alasan} · {p.diajukan_nama} · {tanggalJam(p.diajukan_at)}</p></td>
                <td>{BULAN[p.bulan - 1]}</td><td className="text-right"><Rp v={p.nilai} /></td>
                <td><Badge tone={p.status === "DISETUJUI" ? "success" : p.status === "DITOLAK" ? "danger" : "warning"}>{p.status}</Badge>{p.catatan && <p className="text-xs text-muted">{p.catatan}</p>}</td>
                <td className="text-right">{p.status === "DIAJUKAN" && can("anggaran.setujui") && uid !== p.diajukan_oleh && (
                  <div className="flex justify-end gap-1">
                    <Button size="xs" onClick={async () => { try { await aksi.mutateAsync({ path: `/pergeseran/${p.id}/setujui`, body: {} }); toast.success("Pergeseran disetujui"); } catch (e) { toastGagal(e); } }}>Setujui</Button>
                    <Button size="xs" variant="ghost" onClick={async () => { const r = await confirm({ title: "Tolak pergeseran?", reason: true, tone: "danger" }); if (r && typeof r === "object") { try { await aksi.mutateAsync({ path: `/pergeseran/${p.id}/tolak`, body: { catatan: r.reason } }); toast.success("Pergeseran ditolak"); } catch (e) { toastGagal(e); } } }}>Tolak</Button>
                  </div>
                )}</td>
              </tr>
            ))}</tbody>
          </table>{!a.pergeseran.length && <p className="py-6 text-center text-sm text-muted">Belum ada pergeseran.</p>}</div>
        </TabPanel>
        <TabPanel value="riwayat">
          <ul className="space-y-2 text-sm">{a.riwayat.map((r) => <li key={r.id} className="border-b border-border/60 pb-2"><span className="font-medium">{r.aksi.replace(/_/g, " ")}</span>{r.ke_status && <span className="text-muted"> → {r.ke_status}</span>}<span className="text-xs text-subtle"> · {r.pengguna_nama ?? "-"} · {tanggalJam(r.created_at)}</span>{r.catatan && <p className="text-muted">{r.catatan}</p>}</li>)}</ul>
        </TabPanel>
      </Tabs>
      <BarisForm anggaranId={a.id} baris={barisEdit.baris} open={barisEdit.open} onClose={() => setBarisEdit({ open: false, baris: null })} />
      {isi && <IsiRealisasi anggaran={a} open={isi} onClose={() => setIsi(false)} />}
      {geser && <PergeseranForm anggaran={a} open={geser} onClose={() => setGeser(false)} />}
    </Card>
  );
}

function PengaturanModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data } = useAnggaran<{ mode: "PERINGATAN" | "BLOKIR"; ambang_peringatan_persen: number; blokir_tanpa_anggaran: boolean; bentuk: string }>("/pengaturan", undefined, { enabled: open });
  const [f, setF] = useState({ mode: "PERINGATAN", ambang: 90 as number | "", tanpa: false });
  const [err, setErr] = useState<Record<string, string>>({});
  const aksi = useAnggaranAksi();
  useEffect(() => { if (data && open) setF({ mode: data.mode, ambang: data.ambang_peringatan_persen == null ? "" : Number(data.ambang_peringatan_persen), tanpa: data.blokir_tanpa_anggaran }); }, [data, open]);
  return (
    <Modal open={open} onOpenChange={(o) => !o && onClose()} title="Pengendalian anggaran" description="Berlaku saat kas keluar, utang manual, dan persetujuan jurnal manual."
      onSubmit={async () => {
        const n = f.ambang;
        if (n === "") return setErr({ ambang_peringatan_persen: "Wajib diisi (1–100)" });
        if (!(n >= 1 && n <= 100)) return setErr({ ambang_peringatan_persen: Number.isFinite(n) ? "1–100" : "Angka tidak valid (contoh 90 atau 87,5)" });
        setErr({});
        try { await aksi.mutateAsync({ method: "put", path: "/pengaturan", body: { mode: f.mode, ambang_peringatan_persen: n, blokir_tanpa_anggaran: f.tanpa } }); toast.success("Pengaturan disimpan"); onClose(); } catch (x) { toastGagal(x, { setFields: setErr }); }
      }}
      footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" loading={aksi.isPending}>Simpan</Button></>}>
      <FormGrid cols={1}>
        <Field label="Mode"><Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })} options={[{ value: "PERINGATAN", label: "Peringatan saja (bawaan)" }, { value: "BLOKIR", label: "Blokir bila melampaui anggaran (RBA: melampaui ambang batas)" }]} /></Field>
        <Field label="Peringatan serapan mulai (%)" error={err.ambang_peringatan_persen}><AngkaInput trailing="%" value={f.ambang} onChange={(v) => setF({ ...f, ambang: v })} /></Field>
        <Checkbox label="Blokir juga pengeluaran pada akun yang tidak dianggarkan (mode blokir)" checked={f.tanpa} onChange={(e) => setF({ ...f, tanpa: e.target.checked })} />
      </FormGrid>
    </Modal>
  );
}

export function AnggaranPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tahun: String(tahunIni), id: "" });
  const daftar = useAnggaran<AnggaranRingkas[]>("", { tahun: s.tahun });
  const [baru, setBaru] = useState(false);
  const [peng, setPeng] = useState(false);
  const rows = daftar.data;
  const terpilih = useMemo(() => (s.id ? Number(s.id) : rows?.find((r) => r.status === "DISETUJUI")?.id ?? rows?.[0]?.id ?? null), [s.id, rows]);
  const kolom: Column<AnggaranRingkas>[] = [
    { key: "n", header: "Anggaran", cell: (r) => <div><p className="font-medium">{r.nama}</p><p className="text-xs text-muted">{r.jenis} · versi {r.versi} · {r.jumlah_baris} baris</p></div> },
    { key: "s", header: "Status", cell: (r) => <Badge tone={STATUS[r.status].tone} dot>{STATUS[r.status].label}</Badge> },
    { key: "p", header: "Pendapatan", align: "right", hideOnMobile: true, cell: (r) => <Rp v={r.total_pendapatan} /> },
    { key: "b", header: "Belanja", align: "right", hideOnMobile: true, cell: (r) => <Rp v={r.total_belanja} /> },
  ];
  return (
    <>
      <PageHeader title="Anggaran & Realisasi" description="RKAP/RBA per pusat biaya & akun, realisasi otomatis dari jurnal, serapan, pergeseran dan revisi beraudit."
        actions={<div className="flex flex-wrap gap-2">
          <Select className="w-28" value={s.tahun} onChange={(e) => setS({ tahun: e.target.value, id: "" })} options={Array.from({ length: 7 }, (_, i) => String(tahunIni + 1 - i)).map((y) => ({ value: y, label: y }))} />
          {(can("anggaran.setujui") || can("akuntansi.master")) && <Button variant="outline" icon={<Settings2 />} onClick={() => setPeng(true)}>Pengendalian</Button>}
          {can("anggaran.susun") && <Button icon={<Plus />} onClick={() => setBaru(true)}>Susun anggaran</Button>}
        </div>} />
      <div className="space-y-6">
        <Card padded={false}>
          <DataTable columns={kolom} rows={rows} rowKey={(r) => r.id} loading={daftar.isLoading} error={daftar.error ? errorMessage(daftar.error) : null} onRetry={daftar.refetch} onRowClick={(r) => setS({ id: String(r.id) })}
            rowClassName={(r) => (r.id === terpilih ? "bg-primary-soft/60" : undefined)}
            empty={<EmptyState title={`Belum ada anggaran ${s.tahun}`} description={can("anggaran.susun") ? "Klik Susun anggaran untuk memulai." : undefined} />} />
        </Card>
        {terpilih && <Detail key={terpilih} id={terpilih} onHapus={() => setS({ id: "" })} onPilih={(id) => setS({ id: String(id) })} />}
      </div>
      <AnggaranBaru open={baru} tahun={Number(s.tahun)} onClose={() => setBaru(false)} onDibuat={(id) => setS({ id: String(id) })} />
      <PengaturanModal open={peng} onClose={() => setPeng(false)} />
    </>
  );
}
