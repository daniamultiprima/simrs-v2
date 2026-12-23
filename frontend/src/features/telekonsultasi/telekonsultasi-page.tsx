"use client";

/**
 * TELEKONSULTASI PASIEN–RS (N3-03a) — layar petugas & dokter.
 * Dokter sesi: Buka ruang (kunjungan RJ terbentuk) → Mulai → Selesai (durasi).
 * Video BAWAAN (WebRTC, bawaan bila integrasi TELEMEDIS_VIDEO nonaktif): jendela video melayang di dalam
 * SIMRS & dokter langsung dibawa ke RME kunjungan — CPPT, diagnosis & e-resep ditulis sambil video berjalan
 * (tele-call-petugas.tsx). Jitsi/URL_TEMPLATE: tautan di tab baru seperti sebelumnya. Petugas: jadwalkan, batal, tidak hadir,
 * dan pengaturan (poli, durasi, teks persetujuan telemedis, wajib lunas sebelum bergabung).
 */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarPlus, CheckCircle2, FileText, MessageCircle, MonitorPlay, Play, Settings2, Square, Video, X } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { jam, rupiah, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { STATUS_SESI, durasiTeks, usePengaturanTele, type DetailSesi, type PengaturanTele, type SesiTele, type TautanVideo } from "./api";
import { ingatkanTutupKunjungan, masukRuangDokter } from "./tele-call-petugas";

export function TelekonsultasiPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState("sesi");
  return (
    <div className="space-y-6">
      <PageHeader
        title="Telekonsultasi"
        description="Konsultasi video & chat pasien–dokter dari portal atau jadwal petugas. Persetujuan telemedis pasien wajib sebelum ruang dibuka (PP 28/2024)."
        actions={<TombolKotakChat />}
      />
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "sesi", label: "Sesi", icon: <MonitorPlay /> },
          { value: "pengaturan", label: "Pengaturan", icon: <Settings2 />, hidden: !can("telekonsultasi.kelola") },
        ]}
      >
        <TabPanel value="sesi" className="pt-5">
          <DaftarSesi />
        </TabPanel>
        <TabPanel value="pengaturan" className="pt-5">
          <PengaturanPanel />
        </TabPanel>
      </Tabs>
    </div>
  );
}

/** Tautan ke kotak chat dokter + jumlah pesan pasien yang belum dibaca. */
function TombolKotakChat() {
  const q = useQuery({
    queryKey: ["tele", "chat", "inbox", "aktif", false],
    queryFn: () => api.get<{ belum_dibaca: number; status: string }[]>("/telekonsultasi/chat/inbox", { mode: "aktif" }),
    refetchInterval: 30_000,
  });
  const belum = (q.data ?? []).reduce((n, r) => n + Number(r.belum_dibaca), 0);
  const aktif = (q.data ?? []).filter((r) => r.status === "DIBUKA" || r.status === "BERLANGSUNG").length;
  return (
    <Link href="/telekonsultasi/chat" className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary-600 px-4 text-sm font-semibold text-white shadow-soft hover:bg-primary-700">
      <MessageCircle className="size-4" /> Kotak chat
      {aktif > 0 && <span className="rounded-full bg-white/20 px-2 text-xs">{aktif} aktif</span>}
      {belum > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-success px-1.5 text-[11px] font-bold">{belum}</span>}
    </Link>
  );
}

/** Sesi video sudah selesai tetapi kunjungan RME-nya belum ditutup (Pulang) — kunjungan menggantung. */
const kunjunganTerbuka = (s: SesiTele) => s.status === "SELESAI" && Boolean(s.kunjungan_id) && !["SELESAI", "BATAL"].includes(s.kunjungan_status ?? "");

function DaftarSesi() {
  const { user, can } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [tanggal, setTanggal] = useState(toInputDate());
  const [status, setStatus] = useState("");
  const [saya, setSaya] = useState(Boolean(user?.nakesId));
  const [busy, setBusy] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [jadwalkan, setJadwalkan] = useState(false);
  const q = useQuery({
    queryKey: ["tele", "sesi", tanggal, status, saya],
    queryFn: () => api.get<SesiTele[]>("/telekonsultasi/sesi", { tanggal, status: status || undefined, saya: saya ? "1" : undefined }),
    refetchInterval: 30_000,
  });
  const segarkan = () => qc.invalidateQueries({ queryKey: ["tele"] });
  const dokterSesi = (s: SesiTele) => can("telekonsultasi.layani") && (Boolean(user?.izin.includes("*")) || user?.nakesId === s.nakes_id);

  const aksi = async (s: SesiTele, nama: string, fn: () => Promise<void>) => {
    setBusy(`${s.id}:${nama}`);
    try {
      await fn();
      segarkan();
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(null);
    }
  };
  const buka = (s: SesiTele) =>
    aksi(s, "buka", async () => {
      const r = await api.post<{ sesi: SesiTele; tautan: TautanVideo }>(`/telekonsultasi/sesi/${s.id}/buka`);
      const bawaan = masukRuangDokter(router, r.sesi, r.tautan);
      toast.success("Ruang dibuka — kunjungan rawat jalan terbentuk", bawaan ? { description: "Video tampil melayang; tulis CPPT, diagnosis & e-resep di RME sambil berkonsultasi." } : undefined);
    });
  const gabung = (s: SesiTele) =>
    aksi(s, "gabung", async () => {
      const r = await api.post<{ tautan: TautanVideo }>(`/telekonsultasi/sesi/${s.id}/gabung`);
      masukRuangDokter(router, s, r.tautan);
    });
  const mulai = (s: SesiTele) => aksi(s, "mulai", async () => void (await api.post(`/telekonsultasi/sesi/${s.id}/mulai`)));
  const selesai = (s: SesiTele) =>
    aksi(s, "selesai", async () => {
      if (!(await confirm({ title: "Selesaikan sesi video?", description: "Durasi dihitung sejak mulai. Setelah ini, lengkapi CPPT, diagnosis & resep di RME lalu tutup kunjungannya (Pulang)." }))) return;
      await api.post(`/telekonsultasi/sesi/${s.id}/selesai`, {});
      // Menyelesaikan sesi video TIDAK menutup kunjungan: penutupan (cara pulang, diagnosis, resume) tetap di RME.
      ingatkanTutupKunjungan(router, s.kunjungan_id);
    });
  const batal = (s: SesiTele) =>
    aksi(s, "batal", async () => {
      const r = await confirm({ title: "Batalkan sesi?", description: "Pasien melihat status batal di portal. Kunjungan yang sudah terbentuk dibatalkan lewat pendaftaran.", reason: true, tone: "danger", confirmText: "Batalkan" });
      if (!r || r === true) return;
      await api.post(`/telekonsultasi/sesi/${s.id}/batal`, { alasan: r.reason });
      toast.success("Sesi dibatalkan");
    });
  const tidakHadir = (s: SesiTele) =>
    aksi(s, "absen", async () => {
      if (!(await confirm({ title: "Tandai pasien tidak hadir?" }))) return;
      await api.post(`/telekonsultasi/sesi/${s.id}/tidak-hadir`);
    });

  const kolom: Column<SesiTele>[] = [
    { key: "jam", header: "Jam", cell: (s) => <span className="tabular font-semibold">{jam(s.jadwal_mulai)}</span> },
    {
      key: "pasien",
      header: "Pasien",
      cell: (s) => (
        <button type="button" className="text-left hover:underline" onClick={() => setDetailId(s.id)}>
          <p className="font-semibold">{s.pasien_nama}</p>
          <p className="text-xs text-muted">RM {s.no_rm} · {s.no_sesi}</p>
        </button>
      ),
    },
    { key: "dokter", header: "Dokter / poli", hideOnMobile: true, cell: (s) => <><p>{s.dokter_nama}</p><p className="text-xs text-muted">{s.unit_nama}</p></> },
    {
      key: "status",
      header: "Status",
      cell: (s) => (
        <div className="flex flex-wrap gap-1">
          {s.jenis === "CHAT" && <Badge tone="accent">Chat</Badge>}
          <Badge tone={STATUS_SESI[s.status].tone}>{STATUS_SESI[s.status].label}</Badge>
          {s.persetujuan_at ? <Badge tone="success">Setuju</Badge> : ["TERJADWAL", "DIBUKA"].includes(s.status) ? <Badge tone="warning">Belum setuju</Badge> : null}
          {kunjunganTerbuka(s) && <Badge tone="warning">Kunjungan belum ditutup</Badge>}
        </div>
      ),
    },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (s) => (
        <div className="flex flex-wrap justify-end gap-1">
          {s.jenis === "CHAT" && (
            <Link href={`/telekonsultasi/chat?sesi=${s.id}`} className="inline-flex h-7 items-center gap-1 rounded-md bg-primary-soft px-2 text-xs font-semibold text-primary-700 hover:bg-primary-100 dark:text-primary-300">
              <MessageCircle className="size-3.5" /> {["DIBUKA", "BERLANGSUNG"].includes(s.status) ? "Buka chat" : "Lihat chat"}
            </Link>
          )}
          {s.jenis !== "CHAT" && dokterSesi(s) && s.status === "TERJADWAL" && (
            <Button size="xs" icon={<Video />} disabled={!s.persetujuan_at} title={s.persetujuan_at ? undefined : "Menunggu persetujuan telemedis pasien di portal"} loading={busy === `${s.id}:buka`} onClick={() => buka(s)}>
              Buka ruang
            </Button>
          )}
          {s.jenis !== "CHAT" && dokterSesi(s) && ["DIBUKA", "BERLANGSUNG"].includes(s.status) && (
            <Button size="xs" variant="outline" icon={<Video />} loading={busy === `${s.id}:gabung`} onClick={() => gabung(s)}>
              Gabung
            </Button>
          )}
          {s.jenis !== "CHAT" && dokterSesi(s) && s.status === "DIBUKA" && (
            <Button size="xs" variant="secondary" icon={<Play />} loading={busy === `${s.id}:mulai`} onClick={() => mulai(s)}>
              Mulai
            </Button>
          )}
          {s.jenis !== "CHAT" && dokterSesi(s) && s.status === "BERLANGSUNG" && (
            <Button size="xs" variant="success" icon={<Square />} loading={busy === `${s.id}:selesai`} onClick={() => selesai(s)}>
              Selesai
            </Button>
          )}
          {s.kunjungan_id && (
            <Link href={`/kunjungan/${s.kunjungan_id}`} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-semibold text-primary-600 hover:bg-surface-2">
              <FileText className="size-3.5" /> RME
            </Link>
          )}
          {(can("telekonsultasi.kelola") || dokterSesi(s)) && ["TERJADWAL", "DIBUKA"].includes(s.status) && (
            <>
              <Button size="xs" variant="danger-ghost" loading={busy === `${s.id}:batal`} onClick={() => batal(s)}>
                Batal
              </Button>
              {new Date(s.jadwal_mulai.replace(" ", "T")).getTime() < Date.now() && (
                <Button size="xs" variant="ghost" loading={busy === `${s.id}:absen`} onClick={() => tidakHadir(s)}>
                  Tidak hadir
                </Button>
              )}
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-end gap-3 border-b border-border p-3">
        <Field label="Tanggal">
          <Input type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value || toInputDate())} />
        </Field>
        <Field label="Status">
          <Select value={status} onChange={(e) => setStatus(e.target.value)} placeholder="Semua" options={Object.entries(STATUS_SESI).map(([value, s]) => ({ value, label: s.label }))} />
        </Field>
        {user?.nakesId && <Checkbox label="Hanya sesi saya" checked={saya} onChange={(e) => setSaya(e.target.checked)} />}
        {can("telekonsultasi.kelola") && (
          <Button className="ml-auto" icon={<CalendarPlus />} onClick={() => setJadwalkan(true)}>
            Jadwalkan sesi
          </Button>
        )}
      </div>
      <DataTable
        columns={kolom}
        rows={q.data}
        rowKey={(s) => s.id}
        loading={q.isLoading}
        error={q.error ? errorMessage(q.error) : null}
        onRetry={q.refetch}
        empty={<EmptyState icon={<MonitorPlay />} title="Tidak ada sesi pada tanggal ini" />}
      />
      {detailId && <DetailSesiModal id={detailId} onClose={() => setDetailId(null)} />}
      {jadwalkan && <JadwalkanModal onClose={() => setJadwalkan(false)} onSaved={segarkan} />}
    </Card>
  );
}

function DetailSesiModal({ id, onClose }: { id: number; onClose: () => void }) {
  const q = useQuery({ queryKey: ["tele", "sesi", "detail", id], queryFn: () => api.get<DetailSesi>(`/telekonsultasi/sesi/${id}`) });
  const s = q.data;
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={s ? `Sesi ${s.no_sesi}` : "Sesi telekonsultasi"} size="lg">
      {q.isLoading ? (
        <Spinner />
      ) : q.error || !s ? (
        <ErrorState message={errorMessage(q.error)} onRetry={q.refetch} />
      ) : (
        <div className="space-y-4 text-sm">
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {[
              ["Pasien", `${s.pasien_nama} · RM ${s.no_rm}`],
              ["Dokter / poli", `${s.dokter_nama} · ${s.unit_nama}`],
              ["Jadwal", `${tanggalJam(s.jadwal_mulai)} – ${jam(s.jadwal_selesai)}`],
              ["Cara bayar", s.penjamin_nama],
              ["Keluhan", s.keluhan ?? "-"],
              ["Persetujuan telemedis", s.persetujuan_at ? `${tanggalJam(s.persetujuan_at)} (versi ${s.persetujuan_versi}${s.persetujuan_wali ? ", oleh wali" : ""})` : "Belum"],
              ["Kunjungan", s.no_registrasi ?? "-"],
              ["Durasi", durasiTeks(s.durasi_detik)],
              ["Tagihan", s.tagihan ? `${s.tagihan.no_tagihan} · ${s.tagihan.status}${s.tagihan.sisa ? ` · sisa ${rupiah(s.tagihan.sisa)}` : ""}` : "-"],
              ["Booking portal", s.kode_booking ?? "Dijadwalkan petugas"],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs text-muted">{k}</dt>
                <dd className="font-medium">{v}</dd>
              </div>
            ))}
          </dl>
          {s.alasan_batal && <Alert tone="warning" title={`Dibatalkan ${s.dibatalkan_oleh === "PASIEN" ? "pasien" : "petugas"}`}>{s.alasan_batal}</Alert>}
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">Jejak sesi</p>
            <ol className="space-y-1.5 border-l border-border pl-4">
              {s.log.map((l) => (
                <li key={l.id}>
                  <span className="font-semibold">{l.peristiwa.replace(/_/g, " ").toLowerCase()}</span> <span className="text-xs text-muted">· {tanggalJam(l.created_at)} · {l.pengguna_nama ?? l.pelaku.toLowerCase()}</span>
                  {l.catatan && <p className="text-xs text-muted">{l.catatan}</p>}
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </Modal>
  );
}

function JadwalkanModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const peng = usePengaturanTele();
  const [f, setF] = useState<{ pasien_id: number | null; unit_id: string; nakes_id: number | null; penjamin_id: number | null; jadwal_mulai: string; keluhan: string }>({ pasien_id: null, unit_id: "", nakes_id: null, penjamin_id: null, jadwal_mulai: "", keluhan: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!f.pasien_id) e.pasien_id = "Pilih pasien";
    if (!f.unit_id) e.unit_id = "Pilih poli";
    if (!f.nakes_id) e.nakes_id = "Pilih dokter";
    if (!f.penjamin_id) e.penjamin_id = "Pilih cara bayar";
    if (!f.jadwal_mulai) e.jadwal_mulai = "Isi jadwal";
    else if (new Date(f.jadwal_mulai).getTime() < Date.now() - 60_000) e.jadwal_mulai = "Jadwal tidak boleh di masa lalu";
    setErr(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      await api.post("/telekonsultasi/sesi", { pasien_id: f.pasien_id, unit_id: Number(f.unit_id), nakes_id: f.nakes_id, penjamin_id: f.penjamin_id, jadwal_mulai: f.jadwal_mulai.replace("T", " "), keluhan: f.keluhan.trim() || undefined });
      toast.success("Sesi dijadwalkan — pasien memberi persetujuan lewat portal");
      onSaved();
      onClose();
    } catch (ex) {
      toastGagal(ex, { setFields: setErr });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      onSubmit={simpan}
      open
      onOpenChange={(o) => !o && onClose()}
      title="Jadwalkan telekonsultasi"
      description="Untuk kontrol jarak jauh yang disepakati. Pasien perlu akun portal untuk memberi persetujuan & bergabung."
      footer={<Button type="submit" loading={busy}>Simpan</Button>}
    >
      {peng.data && !peng.data.aktif && <Alert tone="warning" className="mb-3" title="Layanan telekonsultasi belum diaktifkan">Aktifkan di tab Pengaturan.</Alert>}
      <FormGrid cols={2}>
        <Field label="Pasien" required error={err.pasien_id} className="sm:col-span-2">
          <Combobox<number> endpoint="/pasien/options" minChars={2} value={f.pasien_id} onChange={(v) => setF({ ...f, pasien_id: v })} placeholder="Cari nama / No. RM" />
        </Field>
        <Field label="Poli" required error={err.unit_id}>
          <Select value={f.unit_id} onChange={(e) => setF({ ...f, unit_id: e.target.value })} placeholder="— Pilih —" options={(peng.data?.unit ?? []).map((u) => ({ value: String(u.id), label: u.nama }))} />
        </Field>
        <Field label="Dokter" required error={err.nakes_id}>
          <Combobox<number> endpoint="/master/nakes/options" params={{ profesi: ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"] }} value={f.nakes_id} onChange={(v) => setF({ ...f, nakes_id: v })} />
        </Field>
        <Field label="Cara bayar" required error={err.penjamin_id} hint="JKN tidak menjamin telekonsultasi RS">
          <Combobox<number> endpoint="/master/penjamin/options" value={f.penjamin_id} onChange={(v) => setF({ ...f, penjamin_id: v })} />
        </Field>
        <Field label="Jadwal mulai" required error={err.jadwal_mulai}>
          <Input type="datetime-local" value={f.jadwal_mulai} onChange={(e) => setF({ ...f, jadwal_mulai: e.target.value })} />
        </Field>
        <Field label="Keluhan / tujuan" className="sm:col-span-2" error={err.keluhan}>
          <Input maxLength={300} value={f.keluhan} onChange={(e) => setF({ ...f, keluhan: e.target.value })} />
        </Field>
      </FormGrid>
    </Modal>
  );
}

function PengaturanPanel() {
  const peng = usePengaturanTele();
  if (peng.isLoading) return <Spinner />;
  if (peng.error || !peng.data) return <ErrorState message={errorMessage(peng.error)} onRetry={peng.refetch} />;
  return <PengaturanForm key={JSON.stringify(peng.data)} awal={peng.data} />;
}

function PengaturanForm({ awal }: { awal: PengaturanTele }) {
  const qc = useQueryClient();
  const dasar = {
    aktif: awal.aktif,
    unit_ids: awal.unit_ids,
    durasi_menit: awal.durasi_menit,
    buka_sebelum_menit: awal.buka_sebelum_menit,
    wajib_lunas_sebelum_gabung: awal.wajib_lunas_sebelum_gabung,
    bayar_di_muka: awal.bayar_di_muka ?? false,
    layanan_tarif: awal.layanan_tarif ?? "KONS-SP",
    abaikan_jadwal: awal.abaikan_jadwal ?? false,
    kelas_encounter_satusehat: awal.kelas_encounter_satusehat ?? "AMB",
    teks_persetujuan: awal.teks_persetujuan,
    versi_persetujuan: awal.versi_persetujuan,
    chat_aktif: awal.chat_aktif ?? false,
    chat_layanan_tarif: awal.chat_layanan_tarif ?? "",
    chat_mode_durasi: awal.chat_mode_durasi ?? "SEJAK_BALASAN",
    chat_durasi_menit: awal.chat_durasi_menit ?? 30,
    chat_pengingat_menit: awal.chat_pengingat_menit ?? 5,
    chat_tutup_otomatis: awal.chat_tutup_otomatis ?? true,
    chat_ingatkan_dokter_menit: awal.chat_ingatkan_dokter_menit ?? 10,
    chat_lampiran_maks_mb: awal.chat_lampiran_maks_mb ?? 5,
    chat_lampiran_tipe: awal.chat_lampiran_tipe ?? ["image", "pdf"],
    chat_maks_aktif_per_dokter: awal.chat_maks_aktif_per_dokter ?? 10,
    chat_dokter_jaga_ids: awal.chat_dokter_jaga_ids ?? [],
  };
  const [f, setF] = useState(dasar);
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const poli = useQuery({ queryKey: ["tele", "poli"], queryFn: () => api.get<{ value: number; label: string }[]>("/master/unit/options", { jenis: "POLI" }) });
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (f.aktif && !f.unit_ids.length) e.unit_ids = "Pilih minimal satu poli";
    if (f.teks_persetujuan.trim().length < 50) e.teks_persetujuan = "Teks persetujuan minimal 50 karakter";
    if (!f.versi_persetujuan.trim()) e.versi_persetujuan = "Versi wajib diisi";
    setErr(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      await api.put("/pengaturan/telekonsultasi", { ...f, _dasar: dasar });
      toast.success("Pengaturan telekonsultasi tersimpan");
      qc.invalidateQueries({ queryKey: ["tele"] });
    } catch (ex) {
      toastGagal(ex, { setFields: setErr });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader icon={<Settings2 />} title="Pengaturan telekonsultasi" description="Ruang video diatur Super Admin di Konsol Sistem → Integrasi (TELEMEDIS_VIDEO)." />
      <div className="space-y-4">
        <Alert tone="info" title="Ruang video">
          <ul className="list-disc space-y-1 pl-4 text-[13px]">
            <li>
              <b>Bawaan SIMRS (WebRTC)</b> — dipakai otomatis bila integrasi TELEMEDIS_VIDEO belum aktif. Video tampil melayang di dalam SIMRS: dokter tetap menulis CPPT, diagnosis &
              e-resep di RME, pasien tetap bisa membuka hasil, resep & riwayat di portal. Media mengalir langsung antar-perangkat (tidak lewat & tidak direkam server).
            </li>
            <li>
              Jaringan seluler / NAT ketat sering butuh server <b>TURN</b> (relai). <b>Cloudflare TURN</b>: cukup isi Key ID & API token — tidak perlu membuka port apa pun di server RS.{" "}
              <b>coturn</b> milik RS: wajib port forwarding NAT 40000 UDP+TCP dan rentang port relai, isi URL TURN & static-auth-secret.
            </li>
            <li>
              <b>Jitsi Meet / penyedia lain</b>: isi penyedia JITSI atau URL_TEMPLATE di integrasi — ruang dibuka di tab baru seperti sebelumnya.
            </li>
          </ul>
        </Alert>
        <Switch checked={f.aktif} onChange={(v) => setF({ ...f, aktif: v })} label="Layanan telekonsultasi aktif (booking di portal pasien)" />
        <Field label="Poli yang melayani telekonsultasi" error={err.unit_ids}>
          <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {(poli.data ?? []).map((u) => (
              <Checkbox
                key={u.value}
                label={u.label}
                checked={f.unit_ids.includes(u.value)}
                onChange={(e) => setF({ ...f, unit_ids: e.target.checked ? [...f.unit_ids, u.value] : f.unit_ids.filter((x) => x !== u.value) })}
              />
            ))}
          </div>
        </Field>
        <FormGrid cols={3}>
          <Field label="Durasi per sesi (menit)" error={err.durasi_menit}>
            <Input type="number" min={5} max={120} value={f.durasi_menit} onChange={(e) => setF({ ...f, durasi_menit: Number(e.target.value) })} />
          </Field>
          <Field label="Ruang boleh dibuka sebelum jadwal (menit)" error={err.buka_sebelum_menit}>
            <Input type="number" min={0} max={240} value={f.buka_sebelum_menit} onChange={(e) => setF({ ...f, buka_sebelum_menit: Number(e.target.value) })} />
          </Field>
          <Field label="Versi teks persetujuan" error={err.versi_persetujuan} hint="Ubah versi setiap kali teks diubah">
            <Input maxLength={40} value={f.versi_persetujuan} onChange={(e) => setF({ ...f, versi_persetujuan: e.target.value })} />
          </Field>
          <Field
            label="Kelas kunjungan di SATUSEHAT"
            error={err.kelas_encounter_satusehat}
            hint="Panduan SATUSEHAT Rawat Jalan hanya mencantumkan AMB. Pilih VR hanya bila SATUSEHAT sudah mengonfirmasi menerima kunjungan virtual."
          >
            <Select
              value={f.kelas_encounter_satusehat}
              onChange={(e) => setF({ ...f, kelas_encounter_satusehat: e.target.value as "AMB" | "VR" })}
              options={[
                { value: "AMB", label: "AMB — rawat jalan (disarankan)" },
                { value: "VR", label: "VR — kunjungan virtual" },
              ]}
            />
          </Field>
        </FormGrid>
        <Switch checked={f.wajib_lunas_sebelum_gabung} onChange={(v) => setF({ ...f, wajib_lunas_sebelum_gabung: v })} label="Pasien wajib melunasi tagihan (pembayaran online portal) sebelum bergabung" />
        <Switch checked={f.bayar_di_muka} onChange={(v) => setF({ ...f, bayar_di_muka: v })} label="Bayar di muka: pasien membayar jasa konsultasi dari portal sebelum dokter membuka ruang" />
        {f.bayar_di_muka && (
          <Field label="Kode layanan tarif jasa konsultasi telemedisin" hint="Kode layanan di Master Layanan & Tarif (mis. KONS-SP)" error={err.layanan_tarif}>
            <Input value={f.layanan_tarif} maxLength={30} onChange={(e) => setF({ ...f, layanan_tarif: e.target.value.toUpperCase() })} />
          </Field>
        )}
        <Switch checked={f.abaikan_jadwal} onChange={(v) => setF({ ...f, abaikan_jadwal: v })} label="Abaikan jadwal: ruang boleh dibuka kapan saja (layanan on-demand / demo)" />
        <PengaturanChat f={f} setF={setF} err={err} />
        <Field label="Teks persetujuan telemedis (ditampilkan ke pasien di portal)" error={err.teks_persetujuan}>
          <Textarea rows={8} maxLength={8000} value={f.teks_persetujuan} onChange={(e) => setF({ ...f, teks_persetujuan: e.target.value })} />
        </Field>
        <div className="flex justify-end">
          <Button icon={<CheckCircle2 />} loading={busy} onClick={simpan}>
            Simpan pengaturan
          </Button>
        </div>
      </div>
    </Card>
  );
}

type FormChat = {
  chat_aktif: boolean;
  chat_layanan_tarif: string;
  chat_mode_durasi: "SEJAK_BALASAN" | "SAMPAI_DITUTUP";
  chat_durasi_menit: number;
  chat_pengingat_menit: number;
  chat_tutup_otomatis: boolean;
  chat_ingatkan_dokter_menit: number;
  chat_lampiran_maks_mb: number;
  chat_lampiran_tipe: ("image" | "pdf")[];
  chat_maks_aktif_per_dokter: number;
  chat_dokter_jaga_ids: number[];
};

/** Pengaturan mode CHAT (tarif, durasi, lampiran, pengingat, dokter jaga). */
function PengaturanChat<T extends FormChat & { bayar_di_muka: boolean; wajib_lunas_sebelum_gabung: boolean; layanan_tarif: string }>({ f, setF, err }: { f: T; setF: (v: T) => void; err: Record<string, string> }) {
  const [jaga, setJaga] = useState<number | null>(null);
  const dokter = useQuery({
    queryKey: ["tele", "dokter-jaga", f.chat_dokter_jaga_ids],
    queryFn: () => api.get<{ value: number; label: string }[]>("/master/nakes/options", { profesi: ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"] }),
    enabled: f.chat_dokter_jaga_ids.length > 0,
    staleTime: 5 * 60_000,
  });
  const nama = (id: number) => dokter.data?.find((d) => d.value === id)?.label ?? `Dokter #${id}`;
  return (
    <div className="space-y-3 rounded-xl border border-border p-4">
      <p className="flex items-center gap-2 font-semibold"><MessageCircle className="size-4 text-primary-600" /> Chat dokter (konsultasi lewat pesan)</p>
      <Switch checked={f.chat_aktif} onChange={(v) => setF({ ...f, chat_aktif: v })} label="Aktifkan chat dokter di portal pasien (poli yang sama dengan video)" />
      {f.chat_aktif && (
        <>
          <Alert tone="info">
            Pasien memilih poli & dokter yang sedang praktik (jadwal dokter hari ini) atau dokter jaga di bawah. Chat terbuka otomatis setelah persetujuan telemedis
            {f.bayar_di_muka || f.wajib_lunas_sebelum_gabung ? " dan pembayaran online lunas (bayar di muka / wajib lunas aktif)" : " (tanpa pembayaran di muka — tagihan diproses kasir seperti biasa)"}. Kunjungan rawat jalan
            (cara masuk Telekonsultasi) terbentuk saat chat dibuka; JKN tidak dapat dipilih.
          </Alert>
          <FormGrid cols={3}>
            <Field label="Kode layanan tarif chat" hint={`Kosong = sama dengan tarif video (${f.layanan_tarif || "-"})`} error={err.chat_layanan_tarif}>
              <Input value={f.chat_layanan_tarif} maxLength={30} onChange={(e) => setF({ ...f, chat_layanan_tarif: e.target.value.toUpperCase() })} placeholder="mis. KONS-CHAT" />
            </Field>
            <Field label="Durasi sesi" error={err.chat_mode_durasi}>
              <Select
                value={f.chat_mode_durasi}
                onChange={(e) => setF({ ...f, chat_mode_durasi: e.target.value as FormChat["chat_mode_durasi"] })}
                options={[
                  { value: "SEJAK_BALASAN", label: "Dihitung sejak balasan pertama dokter" },
                  { value: "SAMPAI_DITUTUP", label: "Sampai dokter mengakhiri sesi" },
                ]}
              />
            </Field>
            {f.chat_mode_durasi === "SEJAK_BALASAN" && (
              <Field label="Lama sesi (menit)" error={err.chat_durasi_menit}>
                <Input type="number" min={5} max={1440} value={f.chat_durasi_menit} onChange={(e) => setF({ ...f, chat_durasi_menit: Number(e.target.value) })} />
              </Field>
            )}
            {f.chat_mode_durasi === "SEJAK_BALASAN" && (
              <Field label="Pengingat sebelum berakhir (menit)" hint="0 = tanpa pengingat" error={err.chat_pengingat_menit}>
                <Input type="number" min={0} max={60} value={f.chat_pengingat_menit} onChange={(e) => setF({ ...f, chat_pengingat_menit: Number(e.target.value) })} />
              </Field>
            )}
            <Field label="Ingatkan dokter bila belum membalas (menit)" hint="0 = nonaktif; notifikasi lonceng" error={err.chat_ingatkan_dokter_menit}>
              <Input type="number" min={0} max={240} value={f.chat_ingatkan_dokter_menit} onChange={(e) => setF({ ...f, chat_ingatkan_dokter_menit: Number(e.target.value) })} />
            </Field>
            <Field label="Maks. chat aktif per dokter" error={err.chat_maks_aktif_per_dokter}>
              <Input type="number" min={1} max={100} value={f.chat_maks_aktif_per_dokter} onChange={(e) => setF({ ...f, chat_maks_aktif_per_dokter: Number(e.target.value) })} />
            </Field>
            <Field label="Maks. ukuran lampiran (MB)" hint="Foto dikompres otomatis di perangkat pasien" error={err.chat_lampiran_maks_mb}>
              <Input type="number" min={1} max={20} value={f.chat_lampiran_maks_mb} onChange={(e) => setF({ ...f, chat_lampiran_maks_mb: Number(e.target.value) })} />
            </Field>
          </FormGrid>
          {f.chat_mode_durasi === "SEJAK_BALASAN" && <Switch checked={f.chat_tutup_otomatis} onChange={(v) => setF({ ...f, chat_tutup_otomatis: v })} label="Tutup sesi otomatis saat waktu habis" />}
          <Field label="Jenis lampiran yang diizinkan" hint="SVG/HTML/berkas lain selalu ditolak; HEIC dari iPhone dikonversi ke JPEG di perangkat" error={err.chat_lampiran_tipe}>
            <div className="flex gap-4">
              {(["image", "pdf"] as const).map((t) => (
                <Checkbox
                  key={t}
                  label={t === "image" ? "Foto/gambar (JPG, PNG, WEBP)" : "Dokumen PDF"}
                  checked={f.chat_lampiran_tipe.includes(t)}
                  onChange={(e) => setF({ ...f, chat_lampiran_tipe: e.target.checked ? [...f.chat_lampiran_tipe, t] : f.chat_lampiran_tipe.filter((x) => x !== t) })}
                />
              ))}
            </div>
          </Field>
          <Field label="Dokter jaga chat" hint="Selalu dapat dipilih pasien pada poli chat mana pun, di luar jadwal praktik">
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {f.chat_dokter_jaga_ids.map((id) => (
                  <span key={id} className="inline-flex items-center gap-1 rounded-full bg-primary-soft px-2.5 py-1 text-xs font-semibold text-primary-700 dark:text-primary-300">
                    {nama(id)}
                    <button type="button" aria-label="Hapus" onClick={() => setF({ ...f, chat_dokter_jaga_ids: f.chat_dokter_jaga_ids.filter((x) => x !== id) })}>
                      <X className="size-3.5" />
                    </button>
                  </span>
                ))}
                {!f.chat_dokter_jaga_ids.length && <span className="text-xs text-muted">Belum ada — pasien hanya dapat memilih dokter yang sedang praktik.</span>}
              </div>
              <div className="flex gap-2">
                <div className="flex-1">
                  <Combobox<number> endpoint="/master/nakes/options" params={{ profesi: ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"] }} value={jaga} onChange={(v) => setJaga(v)} placeholder="Cari dokter" />
                </div>
                <Button
                  variant="outline"
                  disabled={!jaga}
                  onClick={() => {
                    if (jaga && !f.chat_dokter_jaga_ids.includes(jaga)) setF({ ...f, chat_dokter_jaga_ids: [...f.chat_dokter_jaga_ids, jaga] });
                    setJaga(null);
                  }}
                >
                  Tambah
                </Button>
              </div>
            </div>
          </Field>
        </>
      )}
    </div>
  );
}
