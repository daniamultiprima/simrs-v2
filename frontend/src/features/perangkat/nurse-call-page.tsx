"use client";

/**
 * NURSE CALL — tab:
 *   Aktif        : panggilan terbuka realtime + tanggapi/hadir/selesai
 *   Riwayat      : log panggilan (waktu panggil → hadir → selesai)               [nurse_call.laporan]
 *   Laporan      : waktu respons rata-rata/median/P90 per ruang & shift dinas      [nurse_call.laporan]
 *   Cakupan K04  : titik nurse call per tempat tidur (bukti KRIS K04)             [nurse_call.laporan]
 *   Titik panggil: master titik (bed / kamar mandi / kamar)                       [nurse_call.kelola]
 *   Log event    : event masuk dari HTTP/MQTT/HL7 (penelusuran integrasi)         [nurse_call.kelola]
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BarChart3, BedDouble, BellRing, ClipboardCheck, Download, History, MapPin, Pencil, Plus, ScrollText, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { exportExcel } from "@/lib/export-excel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Input, Select, Switch } from "@/components/ui/input";
import { TanggalInput } from "@/components/ui/standar-input";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { JENIS_PANGGILAN, LABEL_JENIS_TITIK, STATUS_PANGGILAN, durasi, useLokasi, useNurseCallAktif, type CakupanK04, type EventLog, type LaporanNurseCall, type Panggilan, type StatRespon, type Titik } from "./api";
import { PanggilanAktifPanel } from "./panggilan-aktif";

const hariIni = () => toInputDate(new Date());
const tigaPuluhHari = () => toInputDate(new Date(Date.now() - 29 * 86_400_000));

export function NurseCallPage() {
  const { can } = useAuth();
  const laporan = can("nurse_call.laporan", "nurse_call.kelola");
  const kelola = can("nurse_call.kelola");
  const [tab, setTab] = useState("aktif");
  return (
    <>
      <PageHeader title="Nurse Call" description="Panggilan pasien per tempat tidur (realtime), waktu respons petugas, dan cakupan nurse call per TT (KRIS K04)." />
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "aktif", label: "Aktif", icon: <BellRing /> },
          { value: "riwayat", label: "Riwayat", icon: <History />, hidden: !laporan },
          { value: "laporan", label: "Laporan respons", icon: <BarChart3 />, hidden: !laporan },
          { value: "k04", label: "Cakupan K04", icon: <ClipboardCheck />, hidden: !laporan },
          { value: "titik", label: "Titik panggil", icon: <MapPin />, hidden: !can("nurse_call.lihat", "nurse_call.kelola") },
          { value: "log", label: "Log event", icon: <ScrollText />, hidden: !kelola },
        ]}
      >
        <TabPanel value="aktif">
          <AktifTab />
        </TabPanel>
        <TabPanel value="riwayat">{laporan && <RiwayatTab />}</TabPanel>
        <TabPanel value="laporan">{laporan && <LaporanTab />}</TabPanel>
        <TabPanel value="k04">{laporan && <K04Tab />}</TabPanel>
        <TabPanel value="titik">
          <TitikTab kelola={kelola} />
        </TabPanel>
        <TabPanel value="log">{kelola && <LogTab />}</TabPanel>
      </Tabs>
    </>
  );
}

function AktifTab() {
  const q = useNurseCallAktif(true);
  return (
    <div className="space-y-4">
      <PanggilanAktifPanel room="unit:RI" />
      {q.isLoading ? <Skeleton className="h-24 w-full" /> : !q.data?.rows.length && !q.error ? <EmptyState icon={<BellRing />} title="Tidak ada panggilan aktif" description="Panggilan baru tampil otomatis (realtime)." /> : null}
    </div>
  );
}

function Periode({ dari, sampai, onChange }: { dari: string; sampai: string; onChange: (d: { dari: string; sampai: string }) => void }) {
  return (
    <>
      <Field label="Dari" className="w-44">
        <TanggalInput value={dari} onChange={(v) => onChange({ dari: v, sampai })} />
      </Field>
      <Field label="Sampai" className="w-44">
        <TanggalInput value={sampai} onChange={(v) => onChange({ dari, sampai: v })} />
      </Field>
    </>
  );
}
const tglSah = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

function RiwayatTab() {
  const [p, setP] = useState(() => ({ dari: toInputDate(new Date(Date.now() - 6 * 86_400_000)), sampai: hariIni() }));
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const sah = tglSah(p.dari) && tglSah(p.sampai);
  const q = useQuery({
    queryKey: ["perangkat", "nurse-call", "riwayat", p, status, page],
    queryFn: () => api.list<Panggilan>("/perangkat/nurse-call/panggilan", { ...p, status: status || undefined, page, limit: 50 }),
    enabled: sah,
  });
  const kolom: Column<Panggilan>[] = [
    { key: "waktu", header: "Dipanggil", cell: (r) => <span className="whitespace-nowrap">{tanggalJam(r.dipanggil_at)}</span> },
    { key: "lokasi", header: "Lokasi", cell: (r) => `${r.unit_nama} · ${r.kamar_nama ?? "-"}${r.bed_kode ? ` · ${r.bed_kode}` : ""} (${r.titik_nama})` },
    { key: "jenis", header: "Jenis", cell: (r) => <Badge tone={JENIS_PANGGILAN[r.jenis].tone}>{JENIS_PANGGILAN[r.jenis].label}</Badge> },
    { key: "respon", header: "Respons", cell: (r) => durasi(r.respon_detik), align: "right" },
    { key: "durasi", header: "Selesai dalam", cell: (r) => durasi(r.durasi_detik), align: "right", hideOnMobile: true },
    { key: "petugas", header: "Petugas", cell: (r) => r.hadir_nama ?? r.petugas_eksternal ?? r.selesai_nama ?? "-", hideOnMobile: true },
    { key: "status", header: "Status", cell: (r) => <Badge tone={STATUS_PANGGILAN[r.status].tone}>{STATUS_PANGGILAN[r.status].label}</Badge> },
  ];
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <Periode dari={p.dari} sampai={p.sampai} onChange={(v) => { setP(v); setPage(1); }} />
        <Field label="Status" className="w-48">
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} placeholder="Semua" options={Object.entries(STATUS_PANGGILAN).map(([value, s]) => ({ value, label: s.label }))} />
        </Field>
      </div>
      <DataTable columns={kolom} rows={q.data?.data} rowKey={(r) => r.id} loading={q.isLoading && sah} error={q.error ? errorMessage(q.error) : null} onRetry={q.refetch} empty="Tidak ada panggilan pada periode ini" />
      <Pagination meta={q.data?.meta} onPageChange={setPage} className="mt-3" />
    </Card>
  );
}

function BarisStat({ s, target }: { s: StatRespon; target: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      <StatCard label="Jumlah panggilan" value={angka(s.jumlah)} hint={`${s.darurat} darurat · ${s.toilet} kamar mandi`} />
      <StatCard label="Rata-rata respons" value={durasi(s.rata_detik)} tone="primary" />
      <StatCard label="Median" value={durasi(s.median_detik)} />
      <StatCard label="Persentil 90" value={durasi(s.p90_detik)} tone={s.p90_detik != null && s.p90_detik > target ? "warning" : "success"} />
      <StatCard label="Dalam target" value={s.persen_dalam_target == null ? "-" : `${angka(s.persen_dalam_target, 1)}%`} hint={`Target ${durasi(target)}`} />
      <StatCard label="Tidak tertangani" value={angka(s.tidak_tertangani)} tone={s.tidak_tertangani ? "danger" : "success"} hint={`${s.batal} dibatalkan · ${s.terbuka} masih terbuka`} />
    </div>
  );
}

function LaporanTab() {
  const [p, setP] = useState(() => ({ dari: tigaPuluhHari(), sampai: hariIni() }));
  const sah = tglSah(p.dari) && tglSah(p.sampai);
  const q = useQuery({ queryKey: ["perangkat", "nurse-call", "laporan", p], queryFn: () => api.get<LaporanNurseCall>("/perangkat/nurse-call/laporan", p), enabled: sah });
  const d = q.data;
  const kolomShift: Column<LaporanNurseCall["per_shift"][number]>[] = [
    { key: "unit", header: "Ruang", cell: (r) => r.unit_nama },
    { key: "shift", header: "Shift", cell: (r) => r.shift_nama },
    { key: "jumlah", header: "Panggilan", cell: (r) => angka(r.jumlah), align: "right" },
    { key: "rata", header: "Rata-rata", cell: (r) => durasi(r.rata_detik), align: "right" },
    { key: "median", header: "Median", cell: (r) => durasi(r.median_detik), align: "right", hideOnMobile: true },
    { key: "p90", header: "P90", cell: (r) => durasi(r.p90_detik), align: "right" },
    { key: "target", header: "Dalam target", cell: (r) => (r.persen_dalam_target == null ? "-" : `${angka(r.persen_dalam_target, 1)}%`), align: "right" },
    { key: "tt", header: "Tak tertangani", cell: (r) => angka(r.tidak_tertangani), align: "right" },
  ];
  const unduh = () => {
    if (!d) return;
    void exportExcel({
      filename: `nurse-call-respons-${p.dari}_${p.sampai}`,
      sheets: [
        {
          name: "Per ruang & shift",
          columns: [
            { header: "Ruang", key: "unit_nama" },
            { header: "Shift", key: "shift_nama" },
            { header: "Panggilan", key: "jumlah" },
            { header: "Rata-rata (detik)", key: "rata_detik" },
            { header: "Median (detik)", key: "median_detik" },
            { header: "P90 (detik)", key: "p90_detik" },
            { header: "% dalam target", key: "persen_dalam_target" },
            { header: "Tidak tertangani", key: "tidak_tertangani" },
            { header: "Dibatalkan", key: "batal" },
          ],
          rows: d.per_shift,
          tanpaTotal: true,
        },
      ],
    });
  };
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Periode dari={p.dari} sampai={p.sampai} onChange={setP} />
          <Button variant="outline" size="sm" icon={<Download />} disabled={!d} onClick={unduh}>
            Unduh Excel
          </Button>
        </div>
      </Card>
      {q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={q.refetch} />
      ) : !d ? (
        <Skeleton className="h-48 w-full" />
      ) : (
        <>
          <BarisStat s={d.total} target={d.target_respon_detik} />
          <Card>
            <CardHeader title="Per ruang & shift dinas" description="Shift mengikuti master shift jadwal dinas SDM. Respons = panggilan → petugas hadir di titik panggil." />
            <DataTable columns={kolomShift} rows={d.per_shift} rowKey={(r) => `${r.unit_id}-${r.shift}`} empty="Tidak ada panggilan pada periode ini" />
          </Card>
        </>
      )}
    </div>
  );
}

function K04Tab() {
  const [hari, setHari] = useState("30");
  const q = useQuery({ queryKey: ["perangkat", "nurse-call", "k04", hari], queryFn: () => api.get<CakupanK04>("/perangkat/nurse-call/cakupan-k04", { hari: Number(hari) }) });
  const d = q.data;
  const kolom: Column<CakupanK04["kamar"][number]>[] = [
    { key: "kamar", header: "Kamar", cell: (r) => `${r.unit_nama} · ${r.kamar_nama}` },
    { key: "tt", header: "TT aktif", cell: (r) => r.jumlah_tt, align: "right" },
    { key: "titik", header: "TT ber-nurse call", cell: (r) => r.tt_bertitik, align: "right" },
    { key: "fungsi", header: `Berfungsi (${hari} hari)`, cell: (r) => r.tt_berfungsi, align: "right" },
    { key: "tanpa", header: "TT tanpa titik", cell: (r) => (r.tt_tanpa_titik.length ? r.tt_tanpa_titik.join(", ") : "—"), hideOnMobile: true },
    { key: "status", header: "K04 (nurse call)", cell: (r) => <Badge tone={r.lengkap ? "success" : "danger"}>{r.lengkap ? "Lengkap" : "Belum lengkap"}</Badge> },
  ];
  return (
    <div className="space-y-4">
      <Alert tone="info" title="KRIS K04 — kelengkapan tempat tidur">
        Kriteria K04 mensyaratkan setiap tempat tidur memiliki minimal 2 kotak kontak dan nurse call (Perpres 59/2024 Ps. 46A). Tabel ini membuktikan bagian nurse call (titik terdaftar &amp; mengirim event dalam periode); kotak kontak tetap dinilai di menu Kepatuhan KRIS.
      </Alert>
      <Card>
        <Field label="Bukti berfungsi dalam" className="mb-3 w-48">
          <Select value={hari} onChange={(e) => setHari(e.target.value)} options={["7", "30", "90"].map((v) => ({ value: v, label: `${v} hari terakhir` }))} />
        </Field>
        {d && (
          <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCard label="Kamar lengkap" value={`${d.ringkasan.kamar_lengkap} / ${d.ringkasan.kamar}`} tone={d.ringkasan.kamar_lengkap === d.ringkasan.kamar ? "success" : "warning"} />
            <StatCard label="TT ber-nurse call" value={`${d.ringkasan.tt_bertitik} / ${d.ringkasan.tt}`} />
            <StatCard label="TT berfungsi" value={d.ringkasan.tt_berfungsi} tone="info" />
            <StatCard label="TT tanpa titik" value={d.ringkasan.tt - d.ringkasan.tt_bertitik} tone={d.ringkasan.tt - d.ringkasan.tt_bertitik ? "danger" : "success"} />
          </div>
        )}
        <DataTable columns={kolom} rows={d?.kamar} rowKey={(r) => r.kamar_id} loading={q.isLoading} error={q.error ? errorMessage(q.error) : null} onRetry={q.refetch} empty={<EmptyState icon={<BedDouble />} title="Belum ada kamar rawat inap" />} />
      </Card>
    </div>
  );
}

type FormTitik = { id?: number; kode: string; kode_hl7: string; nama: string; jenis_titik: Titik["jenis_titik"]; unit_id: string; kamar_id: string; tempat_tidur_id: string; aktif: boolean };
const TITIK_KOSONG: FormTitik = { kode: "", kode_hl7: "", nama: "", jenis_titik: "BED", unit_id: "", kamar_id: "", tempat_tidur_id: "", aktif: true };

function TitikTab({ kelola }: { kelola: boolean }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const q = useQuery({ queryKey: ["perangkat", "nurse-call", "titik"], queryFn: () => api.get<Titik[]>("/perangkat/nurse-call/titik") });
  const lokasi = useLokasi(kelola);
  const [f, setF] = useState<FormTitik | null>(null);
  const [galat, setGalat] = useState<Record<string, string>>({});
  const [sibuk, setSibuk] = useState(false);
  const unit = lokasi.data?.find((u) => String(u.id) === f?.unit_id);
  const kamar = unit?.kamar.find((k) => String(k.id) === f?.kamar_id);

  const simpan = async () => {
    if (!f) return;
    const e: Record<string, string> = {};
    if (f.kode.trim().length < 2) e.kode = "Kode minimal 2 karakter";
    if (!f.nama.trim()) e.nama = "Nama wajib diisi";
    if (f.jenis_titik === "BED" && !f.tempat_tidur_id) e.tempat_tidur_id = "Pilih tempat tidur";
    if (f.jenis_titik !== "BED" && !f.kamar_id) e.kamar_id = "Pilih kamar";
    setGalat(e);
    if (Object.keys(e).length) return;
    const body = {
      kode: f.kode.trim(),
      kode_hl7: f.kode_hl7.trim() || null,
      nama: f.nama,
      jenis_titik: f.jenis_titik,
      kamar_id: f.kamar_id ? Number(f.kamar_id) : null,
      tempat_tidur_id: f.jenis_titik === "BED" && f.tempat_tidur_id ? Number(f.tempat_tidur_id) : null,
      aktif: f.aktif,
    };
    setSibuk(true);
    try {
      if (f.id) await api.patch(`/perangkat/nurse-call/titik/${f.id}`, body);
      else await api.post("/perangkat/nurse-call/titik", body);
      toast.success("Titik panggil disimpan");
      setF(null);
      await qc.invalidateQueries({ queryKey: ["perangkat", "nurse-call", "titik"] });
    } catch (err) {
      toastGagal(err, { setFields: setGalat });
    } finally {
      setSibuk(false);
    }
  };
  const hapus = async (t: Titik) => {
    if (!(await confirm({ title: `Hapus titik ${t.kode}?`, tone: "danger" }))) return;
    try {
      await api.delete(`/perangkat/nurse-call/titik/${t.id}`);
      await qc.invalidateQueries({ queryKey: ["perangkat", "nurse-call", "titik"] });
    } catch (err) {
      toastGagal(err);
    }
  };
  const ubah = (t: Titik) => {
    setGalat({});
    setF({ id: t.id, kode: t.kode, kode_hl7: t.kode_hl7 ?? "", nama: t.nama, jenis_titik: t.jenis_titik, unit_id: String(t.unit_id), kamar_id: t.kamar_id ? String(t.kamar_id) : "", tempat_tidur_id: t.tempat_tidur_id ? String(t.tempat_tidur_id) : "", aktif: Boolean(t.aktif) });
  };
  const kolom: Column<Titik>[] = [
    { key: "kode", header: "Kode", cell: (t) => (<div><p className="font-mono font-semibold">{t.kode}</p>{t.kode_hl7 && <p className="font-mono text-xs text-muted">HL7: {t.kode_hl7}</p>}</div>) },
    { key: "nama", header: "Nama", cell: (t) => t.nama },
    { key: "lokasi", header: "Lokasi", cell: (t) => `${t.unit_nama} · ${t.kamar_nama ?? "-"}${t.bed_kode ? ` · ${t.bed_kode}` : ""}` },
    { key: "jenis", header: "Jenis", cell: (t) => LABEL_JENIS_TITIK[t.jenis_titik], hideOnMobile: true },
    { key: "event", header: "Event terakhir", cell: (t) => tanggalJam(t.terakhir_event_at), hideOnMobile: true },
    { key: "aktif", header: "Status", cell: (t) => <Badge tone={t.aktif ? "success" : "neutral"}>{t.aktif ? "Aktif" : "Nonaktif"}</Badge> },
    ...(kelola
      ? [
          {
            key: "aksi",
            header: "",
            align: "right" as const,
            cell: (t: Titik) => (
              <div className="flex justify-end gap-1">
                <Button size="sm" variant="ghost" icon={<Pencil />} aria-label="Ubah" onClick={() => ubah(t)} />
                <Button size="sm" variant="ghost" icon={<Trash2 />} aria-label="Hapus" onClick={() => hapus(t)} />
              </div>
            ),
          },
        ]
      : []),
  ];
  return (
    <Card>
      {kelola && (
        <div className="mb-3 flex justify-end">
          <Button size="sm" icon={<Plus />} onClick={() => { setGalat({}); setF(TITIK_KOSONG); }}>
            Tambah titik
          </Button>
        </div>
      )}
      <DataTable columns={kolom} rows={q.data} rowKey={(t) => t.id} loading={q.isLoading} error={q.error ? errorMessage(q.error) : null} onRetry={q.refetch} empty="Belum ada titik panggil terdaftar" />
      <Modal
        onSubmit={simpan}
        open={Boolean(f)}
        onOpenChange={(o) => !o && setF(null)}
        title={f?.id ? "Ubah titik panggil" : "Tambah titik panggil"}
        size="lg"
        footer={
          <>
            <Button variant="ghost" onClick={() => setF(null)}>Batal</Button>
            <Button type="submit" loading={sibuk}>Simpan</Button>
          </>
        }
      >
        {f && (
          <FormGrid cols={2}>
            <Field label="Kode titik (dari sistem nurse call)" required error={galat.kode}>
              <Input value={f.kode} onChange={(e) => setF({ ...f, kode: e.target.value })} maxLength={64} className="font-mono" placeholder="RIMEL-301-A" />
            </Field>
            <Field label="Kode lokasi HL7 (PV1-3, opsional)" error={galat.kode_hl7} hint='Format "unit^kamar^bed" untuk ORU^R40'>
              <Input value={f.kode_hl7} onChange={(e) => setF({ ...f, kode_hl7: e.target.value })} maxLength={120} className="font-mono" />
            </Field>
            <Field label="Nama" required error={galat.nama}>
              <Input value={f.nama} onChange={(e) => setF({ ...f, nama: e.target.value })} maxLength={120} />
            </Field>
            <Field label="Jenis titik" required>
              <Select value={f.jenis_titik} onChange={(e) => setF({ ...f, jenis_titik: e.target.value as Titik["jenis_titik"], tempat_tidur_id: "" })} options={Object.entries(LABEL_JENIS_TITIK).map(([value, label]) => ({ value, label }))} />
            </Field>
            <Field label="Unit" required>
              <Select value={f.unit_id} onChange={(e) => setF({ ...f, unit_id: e.target.value, kamar_id: "", tempat_tidur_id: "" })} placeholder="— Pilih unit —" options={(lokasi.data ?? []).map((u) => ({ value: String(u.id), label: u.nama }))} />
            </Field>
            <Field label="Kamar" required error={galat.kamar_id}>
              <Select value={f.kamar_id} onChange={(e) => setF({ ...f, kamar_id: e.target.value, tempat_tidur_id: "" })} placeholder="— Pilih kamar —" options={(unit?.kamar ?? []).map((k) => ({ value: String(k.id), label: k.nama }))} />
            </Field>
            {f.jenis_titik === "BED" && (
              <Field label="Tempat tidur" required error={galat.tempat_tidur_id}>
                <Select value={f.tempat_tidur_id} onChange={(e) => setF({ ...f, tempat_tidur_id: e.target.value })} placeholder="— Pilih TT —" options={(kamar?.beds ?? []).map((b) => ({ value: String(b.id), label: b.kode }))} />
              </Field>
            )}
            <Field label="Status">
              <Switch checked={f.aktif} onChange={(v) => setF({ ...f, aktif: v })} label={f.aktif ? "Aktif" : "Nonaktif"} />
            </Field>
          </FormGrid>
        )}
      </Modal>
    </Card>
  );
}

function LogTab() {
  const [hasil, setHasil] = useState("");
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ["perangkat", "nurse-call", "log", hasil, page], queryFn: () => api.list<EventLog>("/perangkat/nurse-call/event-log", { hasil: hasil || undefined, page, limit: 50 }) });
  const kolom: Column<EventLog>[] = [
    { key: "waktu", header: "Diterima", cell: (r) => <span className="whitespace-nowrap">{tanggalJam(r.created_at)}</span> },
    { key: "sumber", header: "Sumber", cell: (r) => <Badge>{r.sumber}</Badge> },
    { key: "titik", header: "Titik", cell: (r) => <span className="font-mono text-xs">{r.titik_kode}</span> },
    { key: "event", header: "Event", cell: (r) => r.jenis_event },
    { key: "hasil", header: "Hasil", cell: (r) => <Badge tone={r.hasil === "DIPROSES" ? "success" : r.hasil === "GALAT" ? "danger" : "neutral"}>{r.hasil}</Badge> },
    { key: "pesan", header: "Pesan", cell: (r) => r.pesan ?? "-", hideOnMobile: true },
  ];
  return (
    <Card>
      <Field label="Hasil" className="mb-3 w-48">
        <Select value={hasil} onChange={(e) => { setHasil(e.target.value); setPage(1); }} placeholder="Semua" options={["DIPROSES", "DIABAIKAN", "GALAT"].map((v) => ({ value: v, label: v }))} />
      </Field>
      <DataTable columns={kolom} rows={q.data?.data} rowKey={(r) => r.id} loading={q.isLoading} error={q.error ? errorMessage(q.error) : null} onRetry={q.refetch} empty="Belum ada event" />
      <Pagination meta={q.data?.meta} onPageChange={setPage} className="mt-3" />
    </Card>
  );
}
