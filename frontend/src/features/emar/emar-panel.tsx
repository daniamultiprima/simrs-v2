"use client";

/**
 * PANEL eMAR satu pasien — dipakai di tab "Pemberian Obat" RME (RI/IGD) dan
 * di drawer halaman /emar.
 *
 *   ┌ Obat (dosis · rute · signa) ┬ jam-jam dosis (chip berwarna per status) ┐
 *   Klik chip "Terjadwal" → dialog 6 benar.  Tombol: Jadwalkan dari resep,
 *   Pemberian PRN, Hentikan obat, Rekonsiliasi, Cetak MAR.
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { CalendarPlus, ClipboardCheck, OctagonX, Pill, Printer, Syringe, Trash2 } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, jam, tanggalJam, tanggalSingkat, toInputDate, toInputDateTime } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Modal } from "@/components/ui/modal";
import { DataTable } from "@/components/ui/data-table";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import {
  emarApi, KEPUTUSAN_REKON, kelompokkanObat, RUTE, STATUS_EMAR, SUMBER_REKON, useEmarKunjungan, useEmarMutation, useEmarSumber, useRekonsiliasi,
  type BeriInput, type EmarItem, type Rekonsiliasi,
} from "./api";
import { BeriDialog, IdentifikasiPasien, type PasienEmar } from "./beri-dialog";

/** Warna chip per status dosis. */
function chipCls(it: EmarItem) {
  if (it.status === "DIJADWALKAN") return it.terlambat ? "bg-danger text-white ring-danger" : it.jatuh_tempo ? "bg-warning-soft text-warning ring-warning/40 animate-pulse" : "bg-surface text-fg ring-border-strong";
  if (it.status === "DIBERIKAN") return "bg-success-soft text-success ring-success/30";
  if (it.status === "DIHENTIKAN") return "bg-surface-2 text-subtle ring-border line-through";
  return "bg-danger-soft text-danger ring-danger/30";
}

export function EmarPanel({ kunjunganId, writable = true, tanggalLahir }: { kunjunganId: number; writable?: boolean; tanggalLahir?: string | null }) {
  const { can } = useAuth();
  const [tanggal, setTanggal] = useState(toInputDate());
  const { data, isLoading } = useEmarKunjungan(kunjunganId, tanggal);
  const [jadwal, setJadwal] = useState<EmarItem | null>(null);
  const [dialog, setDialog] = useState<null | "jadwalkan" | "prn" | "manual">(null);
  const confirm = useConfirm();
  const hentikan = useEmarMutation((d: { kunjungan_id: number; resep_item_id?: number | null; barang_id?: number | null; alasan: string }) => emarApi.hentikan(d));
  const bisaBeri = writable && can("emar.beri");

  const grup = useMemo(() => kelompokkanObat(data?.items ?? []), [data]);
  if (isLoading) return <Spinner />;
  if (!data) return null;
  const pasien: PasienEmar = { kunjunganId, no_rm: data.kunjungan.no_rm, nama: data.kunjungan.pasien_nama, alergi: data.kunjungan.alergi, tanggal_lahir: tanggalLahir };
  const terlambat = (data.items ?? []).filter((x) => x.terlambat).length;

  const onHentikan = async (g: (typeof grup)[number]) => {
    const r = await confirm({ title: `Hentikan ${g.nama}?`, description: "Semua dosis yang masih terjadwal akan dihentikan (mis. instruksi DPJP).", tone: "danger", reason: true, confirmText: "Hentikan obat" });
    if (!r || r === true) return;
    try {
      const x = await hentikan.mutateAsync({ kunjungan_id: kunjunganId, resep_item_id: g.resepItemId, barang_id: g.resepItemId ? null : g.barangId, alasan: r.reason });
      toast.success(`${x.dihentikan} dosis dihentikan`);
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-5">
      <Card padded={false}>
        <div className="p-5 pb-4">
          <CardHeader
            title="Catatan pemberian obat (eMAR)"
            description="Klik jam dosis untuk mencatat pemberian dengan verifikasi 6 benar."
            icon={<Syringe />}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Input type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value || toInputDate())} className="w-40" aria-label="Tanggal" />
                <Button variant="outline" size="sm" icon={<Printer />} onClick={() => window.open(`/cetak/emar/${kunjunganId}?tanggal=${tanggal}`, "_blank")}>Cetak MAR</Button>
                {bisaBeri && (
                  <>
                    <Button variant="outline" size="sm" icon={<CalendarPlus />} onClick={() => setDialog("jadwalkan")}>Jadwalkan dari resep</Button>
                    <Button variant="secondary" size="sm" icon={<Pill />} onClick={() => setDialog("prn")}>Pemberian PRN</Button>
                  </>
                )}
              </div>
            }
          />
          {data.kunjungan.alergi && <Alert tone="danger" title="Alergi" className="mt-3">{data.kunjungan.alergi}</Alert>}
          {terlambat > 0 && <Alert tone="warning" className="mt-3">{terlambat} dosis terlambat lebih dari 60 menit.</Alert>}
        </div>
        {!grup.length ? (
          <EmptyState
            title="Belum ada jadwal obat pada tanggal ini"
            description={bisaBeri ? "Setelah farmasi menyerahkan obat rawat inap/IGD, klik \"Jadwalkan dari resep\"." : undefined}
            icon={<Syringe />}
            action={bisaBeri ? <Button variant="ghost" size="sm" onClick={() => setDialog("manual")}>Jadwal manual</Button> : undefined}
          />
        ) : (
          <div className="divide-y divide-border border-t border-border">
            {grup.map((g) => (
              <div key={g.key} className="grid gap-3 px-5 py-4 md:grid-cols-[minmax(220px,320px)_1fr_auto] md:items-center">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">
                    <span className="truncate">{g.nama}</span>
                    {g.highAlert && <Badge tone="danger">HIGH-ALERT</Badge>}
                    {g.prn && <Badge tone="info">PRN</Badge>}
                  </p>
                  <p className="text-xs text-muted">{g.dosis}{g.rute ? ` · ${g.rute}` : ""}{g.signa ? ` · ${g.signa}` : ""}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {g.items.map((it) => {
                    const bisaKlik = bisaBeri && (it.status === "DIJADWALKAN" || it.status === "DITUNDA");
                    const title = `${STATUS_EMAR[it.status]?.label}${it.waktu_beri ? ` ${tanggalJam(it.waktu_beri)}` : ""}${it.petugas_nama ? ` oleh ${it.petugas_nama}` : ""}${it.pemeriksa2_nama ? ` (cek: ${it.pemeriksa2_nama})` : ""}${it.alasan ? ` — ${it.alasan}` : ""}`;
                    return (
                      <button
                        key={it.id}
                        type="button"
                        title={title}
                        disabled={!bisaKlik}
                        onClick={() => setJadwal(it)}
                        className={cn("inline-flex min-w-16 flex-col items-center rounded-lg px-2.5 py-1.5 text-xs font-bold tabular ring-1 transition", chipCls(it), bisaKlik ? "cursor-pointer hover:-translate-y-0.5 hover:shadow-soft" : "cursor-default")}
                      >
                        <span>{jam(it.waktu_jadwal ?? it.waktu_beri)}</span>
                        <span className="text-[10px] font-medium opacity-80">{it.status === "DIBERIKAN" ? `✓ ${jam(it.waktu_beri)}` : STATUS_EMAR[it.status]?.label}</span>
                      </button>
                    );
                  })}
                </div>
                {bisaBeri && !g.prn && g.items.some((x) => x.status === "DIJADWALKAN") && (
                  <Button variant="danger-ghost" size="sm" icon={<OctagonX />} onClick={() => onHentikan(g)}>Hentikan</Button>
                )}
              </div>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-3 border-t border-border px-5 py-3 text-[11px] text-muted">
          <Legend cls="bg-surface ring-border-strong" label="Terjadwal" />
          <Legend cls="bg-warning-soft ring-warning/40" label="Jatuh tempo ±60 mnt" />
          <Legend cls="bg-danger ring-danger" label="Terlambat" />
          <Legend cls="bg-success-soft ring-success/30" label="Diberikan" />
          <Legend cls="bg-danger-soft ring-danger/30" label="Ditunda/ditolak/tidak diberikan" />
        </div>
      </Card>

      <RekonsiliasiCard kunjunganId={kunjunganId} writable={writable && can("emar.beri", "rme.tulis", "farmasi.telaah")} />

      <BeriDialog open={!!jadwal} onOpenChange={(o) => !o && setJadwal(null)} jadwal={jadwal} pasien={pasien} />
      {dialog === "jadwalkan" && <JadwalkanDialog kunjunganId={kunjunganId} onClose={() => setDialog(null)} onManual={() => setDialog("manual")} />}
      {dialog === "prn" && <PrnDialog pasien={pasien} onClose={() => setDialog(null)} />}
      {dialog === "manual" && <ManualDialog kunjunganId={kunjunganId} onClose={() => setDialog(null)} />}
    </div>
  );
}

function Legend({ cls, label }: { cls: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn("size-3 rounded ring-1", cls)} /> {label}
    </span>
  );
}

/** Pilih item resep yang sudah diserahkan → jadwal dibuat otomatis dari signa. */
function JadwalkanDialog({ kunjunganId, onClose, onManual }: { kunjunganId: number; onClose: () => void; onManual: () => void }) {
  const sumber = useEmarSumber(kunjunganId, true);
  const [pilih, setPilih] = useState<number[]>([]);
  const [mulai, setMulai] = useState(toInputDateTime());
  const jadwalkan = useEmarMutation((d: { resep_item_ids?: number[]; mulai?: string }) => emarApi.jadwalkan(kunjunganId, d));
  const rows = sumber.data ?? [];
  const bisa = rows.filter((r) => r.signa_info.dikenali && !r.signa_info.prn && r.signa_info.jam.length);

  const submit = async () => {
    try {
      const r = await jadwalkan.mutateAsync({ resep_item_ids: pilih.length ? pilih : undefined, mulai });
      const total = r.dibuat.reduce((s, x) => s + x.jumlah, 0);
      toast.success(total ? `${total} dosis dijadwalkan` : "Tidak ada dosis baru");
      r.dilewati.forEach((x) => toast.info(`${x.nama}: ${x.alasan}`));
      onClose();
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="xl"
      title="Jadwalkan pemberian dari resep"
      description="Hanya resep rawat inap/IGD yang sudah diserahkan farmasi. Jam dosis dihitung dari aturan pakai (signa)."
      footer={
        <>
          <Button variant="ghost" onClick={onManual}>Jadwal manual</Button>
          <Button variant="outline" onClick={onClose}>Batal</Button>
          <Button icon={<CalendarPlus />} loading={jadwalkan.isPending} disabled={!bisa.length} onClick={submit}>
            {pilih.length ? `Jadwalkan ${pilih.length} obat` : "Jadwalkan semua"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Mulai dari" className="max-w-xs">
          <Input type="datetime-local" value={mulai} onChange={(e) => setMulai(e.target.value)} />
        </Field>
        <DataTable
          loading={sumber.isLoading}
          rows={rows}
          rowKey={(r) => r.resep_item_id}
          empty={<EmptyState title="Belum ada obat yang diserahkan" description="Jadwal dibuat setelah resep berstatus Diserahkan." />}
          columns={[
            {
              key: "pilih",
              header: "",
              className: "w-10",
              cell: (r) => {
                const ok = r.signa_info.dikenali && !r.signa_info.prn && r.signa_info.jam.length > 0;
                return <Checkbox disabled={!ok} checked={pilih.includes(r.resep_item_id)} onChange={(e) => setPilih((p) => (e.target.checked ? [...p, r.resep_item_id] : p.filter((x) => x !== r.resep_item_id)))} aria-label={`Pilih ${r.nama}`} />;
              },
            },
            { key: "obat", header: "Obat", cell: (r) => <div><p className="font-semibold">{r.nama} {r.kekuatan}</p><p className="text-xs text-muted">{r.no_resep} · diserahkan {tanggalSingkat(r.waktu_serah)}</p></div> },
            { key: "signa", header: "Signa", cell: (r) => <div><p>{r.signa ?? "-"}</p>{r.signa_info.prn ? <Badge tone="info">PRN</Badge> : !r.signa_info.dikenali ? <Badge tone="warning">Tidak terbaca</Badge> : <p className="text-xs text-muted">{r.signa_info.jam.join(", ")}</p>}</div> },
            { key: "qty", header: "Qty", align: "right", cell: (r) => `${angka(r.qty_diberikan ?? r.qty, 2)} ${r.satuan}` },
            { key: "jadwal", header: "Terjadwal", align: "right", cell: (r) => `${r.sudah_dijadwalkan} (${r.sudah_diberikan} diberikan)` },
          ]}
        />
      </div>
    </Modal>
  );
}

/** Jadwal manual — untuk signa yang tidak terbaca otomatis (mis. "oles tipis 2x"). */
function ManualDialog({ kunjunganId, onClose }: { kunjunganId: number; onClose: () => void }) {
  const [barang, setBarang] = useState<number | null>(null);
  const [dosis, setDosis] = useState("");
  const [rute, setRute] = useState("");
  const [signa, setSigna] = useState("");
  const [waktu, setWaktu] = useState<string[]>([toInputDateTime()]);
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = useEmarMutation((d: Parameters<typeof emarApi.jadwalManual>[0]) => emarApi.jadwalManual(d));
  const submit = async () => {
    const e: Record<string, string> = {};
    if (!barang) e.barang_id = "Pilih obat";
    if (!dosis.trim()) e.dosis = "Isi dosis";
    if (!waktu.filter(Boolean).length) e.waktu_jadwal = "Minimal satu jam";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      const r = await simpan.mutateAsync({ kunjungan_id: kunjunganId, barang_id: barang!, dosis, rute: rute || null, signa: signa || null, waktu_jadwal: waktu.filter(Boolean) });
      toast.success(`${r.jumlah} jadwal ditambahkan`);
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Jadwal pemberian manual" size="lg" onSubmit={submit} footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button type="submit" loading={simpan.isPending}>Simpan jadwal</Button></>}>
      <div className="space-y-4">
        <FormGrid>
          <Field label="Obat" required error={err.barang_id} className="md:col-span-2">
            <Combobox<number> endpoint="/master/barang/options" params={{ jenis: "OBAT" }} value={barang} onChange={(v) => setBarang(v)} placeholder="Cari obat" invalid={!!err.barang_id} />
          </Field>
          <Field label="Dosis" required error={err.dosis}><Input value={dosis} onChange={(e) => setDosis(e.target.value)} placeholder="mis. 1 tablet / 500 mg" invalid={!!err.dosis} /></Field>
          <Field label="Rute"><Select value={rute} onChange={(e) => setRute(e.target.value)} placeholder="—" options={RUTE} /></Field>
          <Field label="Aturan pakai" className="md:col-span-2"><Input value={signa} onChange={(e) => setSigna(e.target.value)} /></Field>
        </FormGrid>
        <Field label="Jam pemberian" required error={err.waktu_jadwal}>
          <div className="space-y-2">
            {waktu.map((w, i) => (
              <div key={i} className="flex gap-2">
                <Input type="datetime-local" value={w} onChange={(e) => setWaktu((l) => l.map((x, j) => (j === i ? e.target.value : x)))} />
                <Button variant="ghost" size="icon" aria-label="Hapus jam" disabled={waktu.length === 1} onClick={() => setWaktu((l) => l.filter((_, j) => j !== i))}><Trash2 /></Button>
              </div>
            ))}
            <Button variant="outline" size="sm" onClick={() => setWaktu((l) => [...l, ""])}>+ Tambah jam</Button>
          </div>
        </Field>
      </div>
    </Modal>
  );
}

/** Pemberian obat "bila perlu" — dicatat langsung dengan indikasi. */
function PrnDialog({ pasien, onClose }: { pasien: PasienEmar; onClose: () => void }) {
  const [barang, setBarang] = useState<{ id: number; high: boolean } | null>(null);
  const [dosis, setDosis] = useState("");
  const [rute, setRute] = useState("Oral");
  const [indikasi, setIndikasi] = useState("");
  const [scan, setScan] = useState("");
  const [manual, setManual] = useState("");
  const [konfirmasi, setKonfirmasi] = useState(false);
  const [pemeriksa2, setPemeriksa2] = useState<number | null>(null);
  const [catatan, setCatatan] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const prn = useEmarMutation((d: Omit<BeriInput, "status"> & { kunjungan_id: number; barang_id: number; dosis: string; alasan: string }) => emarApi.prn(d));

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!barang) e.barang_id = "Pilih obat";
    if (!dosis.trim()) e.dosis = "Isi dosis";
    if (!indikasi.trim()) e.alasan = "Indikasi wajib diisi";
    if (!scan && !(manual.trim().length >= 5 && konfirmasi)) e.scan_rm = "Pindai gelang, atau identifikasi manual + konfirmasi";
    if (barang?.high && !pemeriksa2) e.pemeriksa2_id = "Wajib double-check";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await prn.mutateAsync({
        kunjungan_id: pasien.kunjunganId, barang_id: barang!.id, dosis, rute, alasan: indikasi,
        scan_rm: scan || null, identitas_manual: scan ? null : manual, konfirmasi_identitas: scan ? false : konfirmasi,
        pemeriksa2_id: pemeriksa2, catatan: catatan || null,
      });
      toast.success("Pemberian PRN dicatat");
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="lg" title="Pemberian obat PRN (bila perlu)" description={`${pasien.nama} · RM ${pasien.no_rm}`} footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button variant="success" loading={prn.isPending} onClick={submit}>Catat pemberian</Button></>}>
      <div className="space-y-4">
        {pasien.alergi && <Alert tone="danger" title="Alergi pasien">{pasien.alergi}</Alert>}
        <IdentifikasiPasien pasien={pasien} scan={scan} setScan={setScan} manual={manual} setManual={setManual} konfirmasi={konfirmasi} setKonfirmasi={setKonfirmasi} error={err.scan_rm} />
        <FormGrid>
          <Field label="Obat" required error={err.barang_id} className="md:col-span-2">
            <Combobox<number> endpoint="/master/barang/options" params={{ jenis: "OBAT" }} value={barang?.id ?? null} onChange={(v, o) => setBarang(v ? { id: v, high: Boolean(o?.high_alert) } : null)} placeholder="Cari obat" invalid={!!err.barang_id} />
          </Field>
          <Field label="Dosis" required error={err.dosis}><Input value={dosis} onChange={(e) => setDosis(e.target.value)} invalid={!!err.dosis} /></Field>
          <Field label="Rute"><Select value={rute} onChange={(e) => setRute(e.target.value)} options={RUTE} /></Field>
        </FormGrid>
        <Field label="Indikasi pemberian" required error={err.alasan} hint='Mis. "nyeri skala 6", "demam 38,7 °C", "mual".'>
          <Input value={indikasi} onChange={(e) => setIndikasi(e.target.value)} invalid={!!err.alasan} />
        </Field>
        {(barang?.high || err.pemeriksa2_id) && (
          <Field label="Petugas kedua (double-check high-alert)" required error={err.pemeriksa2_id}>
            <Combobox<number> endpoint="/master/nakes/options" value={pemeriksa2} onChange={(v) => setPemeriksa2(v)} invalid={!!err.pemeriksa2_id} />
          </Field>
        )}
        <Field label="Catatan"><Input value={catatan} onChange={(e) => setCatatan(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

/** Rekonsiliasi obat (admisi / transfer / pulang) — SNARS PKPO. */
function RekonsiliasiCard({ kunjunganId, writable }: { kunjunganId: number; writable: boolean }) {
  const { user } = useAuth();
  const { data, isLoading } = useRekonsiliasi(kunjunganId);
  const confirm = useConfirm();
  const kosong = { tahap: "ADMISI", nama_obat: "", dosis: "", frekuensi: "", rute: "", sumber: "OBAT_RUMAH", keputusan: "", catatan: "" };
  const [f, setF] = useState(kosong);
  const [err, setErr] = useState<Record<string, string>>({});
  const tambah = useEmarMutation((d: Partial<Rekonsiliasi>) => emarApi.tambahRekon(kunjunganId, d));
  const hapus = useEmarMutation((v: { id: number; alasan: string }) => emarApi.hapusRekon(v.id, v.alasan));

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!f.nama_obat.trim()) e.nama_obat = "Wajib";
    if (!f.keputusan) e.keputusan = "Pilih keputusan";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await tambah.mutateAsync({ ...f, dosis: f.dosis || null, frekuensi: f.frekuensi || null, rute: f.rute || null, catatan: f.catatan || null } as Partial<Rekonsiliasi>);
      toast.success("Baris rekonsiliasi ditambahkan");
      setF({ ...kosong, tahap: f.tahap });
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  const onHapus = async (r: Rekonsiliasi) => {
    const c = await confirm({ title: `Hapus "${r.nama_obat}"?`, tone: "danger", reason: true });
    if (!c || c === true) return;
    try {
      await hapus.mutateAsync({ id: r.id, alasan: c.reason });
      toast.success("Baris rekonsiliasi dihapus");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Card>
      <CardHeader title="Rekonsiliasi obat" description="Bandingkan obat yang dibawa/digunakan pasien dengan terapi RS saat admisi, transfer, dan pulang." icon={<ClipboardCheck />} />
      {writable && (
        <div className="mb-4 grid gap-3 rounded-xl border border-dashed border-border p-4 md:grid-cols-4">
          <Field label="Tahap"><Select value={f.tahap} onChange={(e) => setF({ ...f, tahap: e.target.value })} options={[{ value: "ADMISI", label: "Admisi" }, { value: "TRANSFER", label: "Transfer" }, { value: "PULANG", label: "Pulang" }]} /></Field>
          <Field label="Nama obat" required error={err.nama_obat} className="md:col-span-2"><Input value={f.nama_obat} onChange={(e) => setF({ ...f, nama_obat: e.target.value })} invalid={!!err.nama_obat} /></Field>
          <Field label="Sumber"><Select value={f.sumber} onChange={(e) => setF({ ...f, sumber: e.target.value })} options={SUMBER_REKON} /></Field>
          <Field label="Dosis"><Input value={f.dosis} onChange={(e) => setF({ ...f, dosis: e.target.value })} /></Field>
          <Field label="Frekuensi"><Input value={f.frekuensi} onChange={(e) => setF({ ...f, frekuensi: e.target.value })} placeholder="mis. 2x sehari" /></Field>
          <Field label="Rute"><Select value={f.rute} onChange={(e) => setF({ ...f, rute: e.target.value })} placeholder="—" options={RUTE} /></Field>
          <Field label="Keputusan" required error={err.keputusan}><Select value={f.keputusan} onChange={(e) => setF({ ...f, keputusan: e.target.value })} placeholder="Pilih" options={KEPUTUSAN_REKON} invalid={!!err.keputusan} /></Field>
          <Field label="Catatan" className="md:col-span-3"><Input value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} /></Field>
          <div className="flex items-end"><Button className="w-full" loading={tambah.isPending} onClick={submit}>Tambah</Button></div>
        </div>
      )}
      <DataTable
        loading={isLoading}
        rows={data}
        rowKey={(r) => r.id}
        empty={<EmptyState title="Belum ada rekonsiliasi" />}
        columns={[
          { key: "tahap", header: "Tahap", cell: (r) => <Badge tone={r.tahap === "ADMISI" ? "primary" : r.tahap === "PULANG" ? "success" : "info"}>{r.tahap}</Badge> },
          { key: "obat", header: "Obat", cell: (r) => <div><p className="font-semibold">{r.nama_obat}</p><p className="text-xs text-muted">{[r.dosis, r.frekuensi, r.rute].filter(Boolean).join(" · ") || "-"}</p></div> },
          { key: "sumber", header: "Sumber", hideOnMobile: true, cell: (r) => SUMBER_REKON.find((x) => x.value === r.sumber)?.label },
          { key: "kep", header: "Keputusan", cell: (r) => <Badge tone={r.keputusan === "HENTI" ? "danger" : r.keputusan === "UBAH" ? "warning" : "success"}>{KEPUTUSAN_REKON.find((x) => x.value === r.keputusan)?.label}</Badge> },
          { key: "oleh", header: "Petugas", hideOnMobile: true, cell: (r) => <div className="text-xs"><p>{r.petugas_nama ?? "-"}</p><p className="text-subtle">{tanggalJam(r.created_at)}</p>{r.catatan && <p className="text-muted">{r.catatan}</p>}</div> },
          { key: "aksi", header: "", align: "right", cell: (r) => (writable && r.created_by === user?.id ? <Button variant="danger-ghost" size="icon-sm" aria-label="Hapus" onClick={() => onHapus(r)}><Trash2 /></Button> : null) },
        ]}
      />
    </Card>
  );
}
