"use client";

/**
 * ANTREAN ONLINE (Mobile JKN), APLICARES (ketersediaan kamar), & MAPPING kode BPJS.
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Plus, RefreshCw, Send, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { jam, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { DataTable } from "@/components/ui/data-table";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { SearchInput } from "@/components/ui/search-input";
import { Combobox } from "@/components/ui/combobox";
import { useConfirm } from "@/components/ui/confirm";
import { Alert } from "@/components/ui/feedback";
import { cn } from "@/lib/cn";
import { BpjsShell, BpjsErrorState } from "../components";
import { LookupPanel, opsi } from "../blocks";
import { hariIni } from "../api";

// =============================================================================
// ANTREAN ONLINE
// =============================================================================
type Booking = { id: number; kode_booking: string; nomor_antrean: string; tanggal_periksa: string; jam_praktek: string; status: string; sumber: string; unit_nama: string; dokter_nama: string; pasien_nama: string | null; no_rm: string | null; nomor_kartu: string | null; checkin_at: string | null };
type TaskRow = { kunjungan_id: number; no_registrasi: string; pasien_nama: string; no_rm: string; unit_nama: string; kode_booking: string; sumber: string | null; task: { id: number; task: number; waktu: string; terkirim: number; percobaan: number; respon: string | null }[] };

const BOOKING_TONE: Record<string, "primary" | "success" | "danger" | "neutral"> = { BOOKING: "primary", CHECKIN: "success", SELESAI: "neutral", BATAL: "danger" };

export function AntreanOnlinePage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState("booking");
  const [tgl, setTgl] = useState(hariIni());
  const [q, setQ] = useState("");
  const booking = useQuery({ queryKey: ["bpjs", "booking", tgl, q], queryFn: () => api.list<Booking>("/bpjs/antrean/booking", { tanggal: tgl, q, limit: 100 }) });
  const task = useQuery({ queryKey: ["bpjs", "task", tgl], queryFn: () => api.get<TaskRow[]>("/bpjs/antrean/task", { tanggal: tgl }), enabled: tab === "task" });
  const kirim = useMutation({
    mutationFn: (kunjunganId?: number) => api.post<{ terkirim: number }>("/bpjs/antrean/task/kirim-ulang", kunjunganId ? { kunjungan_id: kunjunganId } : {}),
    onSuccess: (r) => {
      toast.success(`${r.terkirim} task terkirim`);
      qc.invalidateQueries({ queryKey: ["bpjs", "task"] });
    },
    onError: (e) => toastGagal(e),
  });
  // Mutasi (bukan panggilan langsung) agar tombol terkunci selama proses → tidak melapor /antrean/add dua kali.
  const laporkan = useMutation({
    mutationFn: (kunjunganId: number) => api.post(`/bpjs/antrean/kunjungan/${kunjunganId}/laporkan`),
    onSuccess: () => {
      toast.success("Dilaporkan ke BPJS");
      qc.invalidateQueries({ queryKey: ["bpjs", "task"] });
    },
    onError: (e) => toastGagal(e),
  });
  const sibuk = kirim.isPending || laporkan.isPending;

  return (
    <BpjsShell title="Antrean Online (Mobile JKN)" description="Booking dari Mobile JKN lewat WS RS, status pengiriman TaskID 1–7, dan dashboard waktu tunggu BPJS.">
      <Alert tone="info" className="mb-6" title="Alamat WS RS untuk didaftarkan ke BPJS">
        <code className="text-xs">{typeof window !== "undefined" ? window.location.origin : ""}/api/v1/bpjs/ws-rs</code> — username & password WS RS diatur di Konsol Sistem → Integrasi → Antrean RS.
      </Alert>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="text-sm font-semibold">
          Tanggal
          <Input type="date" value={tgl} onChange={(e) => setTgl(e.target.value)} className="mt-1" />
        </label>
      </div>
      <Tabs value={tab} onValueChange={setTab} items={[{ value: "booking", label: "Booking" }, { value: "task", label: "Status TaskID" }, { value: "dashboard", label: "Dashboard BPJS" }, { value: "bpjs", label: "Data di BPJS" }]}>
        <TabPanel value="booking">
          <Card padded={false}>
            <div className="border-b border-border p-4">
              <SearchInput value={q} onChange={setQ} placeholder="Kode booking, nama, No. RM, No. kartu" />
            </div>
            <DataTable<Booking>
              rows={booking.data?.data}
              loading={booking.isLoading}
              error={booking.error ? errorMessage(booking.error) : null}
              rowKey={(r) => r.id}
              columns={[
                { key: "nomor_antrean", header: "No.", className: "tabular font-bold" },
                { key: "kode_booking", header: "Kode booking", className: "tabular text-xs" },
                { key: "pasien", header: "Pasien", cell: (r) => (r.pasien_nama ? <div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">{r.no_rm} · {r.nomor_kartu}</p></div> : r.nomor_kartu ?? "-") },
                { key: "poli", header: "Poli / dokter", cell: (r) => <div><p>{r.unit_nama}</p><p className="text-xs text-muted">{r.dokter_nama} · {r.jam_praktek}</p></div> },
                { key: "sumber", header: "Sumber", cell: (r) => <Badge>{r.sumber}</Badge>, hideOnMobile: true },
                { key: "status", header: "Status", cell: (r) => <Badge tone={BOOKING_TONE[r.status]}>{r.status}</Badge> },
                { key: "checkin", header: "Check-in", cell: (r) => (r.checkin_at ? jam(r.checkin_at) : "-") },
              ]}
            />
          </Card>
        </TabPanel>
        <TabPanel value="task">
          <Card padded={false}>
            <div className="flex items-center justify-between border-b border-border p-4">
              <p className="text-sm text-muted">Task yang gagal dikirim dicoba ulang otomatis tiap 2 menit (maks 10 kali).</p>
              {can("bpjs.antrean") && <Button size="sm" icon={<Send />} loading={kirim.isPending && kirim.variables === undefined} disabled={sibuk} onClick={() => kirim.mutate(undefined)}>Kirim semua tertunda</Button>}
            </div>
            <DataTable<TaskRow>
              rows={task.data}
              loading={task.isLoading}
              error={task.error ? errorMessage(task.error) : null}
              rowKey={(r) => r.kunjungan_id}
              columns={[
                { key: "reg", header: "Kunjungan", cell: (r) => <div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">{r.no_registrasi} · {r.unit_nama}</p></div> },
                { key: "kb", header: "Kode booking", cell: (r) => (r.kode_booking ? <span className="tabular text-xs">{r.kode_booking}</span> : <Badge tone="warning">Belum dilaporkan</Badge>) },
                {
                  key: "task",
                  header: "Task 1 → 7",
                  cell: (r) => (
                    <div className="flex flex-wrap gap-1">
                      {r.task.map((t) => (
                        <span
                          key={t.id}
                          title={`${tanggalJam(t.waktu)} · ${t.respon ?? ""}`}
                          className={cn("tabular rounded-md px-1.5 py-0.5 text-[11px] font-bold", t.terkirim ? "bg-success-soft text-success" : t.percobaan ? "bg-danger-soft text-danger" : "bg-surface-3 text-muted")}
                        >
                          {t.task === 99 ? "99" : `T${t.task}`} {jam(t.waktu)}
                        </span>
                      ))}
                    </div>
                  ),
                },
                {
                  key: "aksi",
                  header: "",
                  align: "right",
                  cell: (r) =>
                    can("bpjs.antrean") && (
                      <div className="flex justify-end gap-1">
                        {!r.kode_booking && (
                          <Button size="xs" variant="outline" loading={laporkan.isPending && laporkan.variables === r.kunjungan_id} disabled={sibuk} onClick={() => laporkan.mutate(r.kunjungan_id)}>
                            Laporkan
                          </Button>
                        )}
                        {r.task.some((t) => !t.terkirim) && <Button size="xs" variant="ghost" icon={<RefreshCw />} loading={kirim.isPending && kirim.variables === r.kunjungan_id} disabled={sibuk} onClick={() => kirim.mutate(r.kunjungan_id)}>Kirim ulang</Button>}
                      </div>
                    ),
                },
              ]}
            />
          </Card>
        </TabPanel>
        <TabPanel value="dashboard" className="space-y-6">
          <LookupPanel title="Waktu tunggu per tanggal" fields={[{ key: "tanggal", label: "Tanggal", type: "date" }, { key: "waktu", label: "Sumber waktu", type: "select", options: opsi({ rs: "Waktu RS", server: "Waktu server BPJS" }), default: "rs" }]} build={(v) => ({ path: "/bpjs/antrean/bpjs/dashboard", query: v })} />
          <LookupPanel
            title="Waktu tunggu per bulan"
            fields={[{ key: "bulan", label: "Bulan", type: "number", default: () => String(new Date().getMonth() + 1) }, { key: "tahun", label: "Tahun", type: "number", default: () => String(new Date().getFullYear()) }, { key: "waktu", label: "Sumber waktu", type: "select", options: opsi({ rs: "Waktu RS", server: "Waktu server BPJS" }), default: "rs" }]}
            build={(v) => ({ path: "/bpjs/antrean/bpjs/dashboard", query: v })}
          />
        </TabPanel>
        <TabPanel value="bpjs" className="space-y-6">
          <LookupPanel title="Antrean terdaftar di BPJS (per tanggal)" fields={[{ key: "tanggal", label: "Tanggal", type: "date" }]} build={(v) => ({ path: "/bpjs/antrean/bpjs/pendaftaran", query: v })} />
          <LookupPanel title="Cari kode booking di BPJS" fields={[{ key: "kodebooking", label: "Kode booking", span: true }]} build={(v) => (v.kodebooking ? { path: "/bpjs/antrean/bpjs/pendaftaran", query: v } : null)} />
          <LookupPanel title="Task tercatat di BPJS" fields={[{ key: "kodebooking", label: "Kode booking", span: true }]} build={(v) => (v.kodebooking ? { path: "/bpjs/antrean/bpjs/list-task", query: v } : null)} />
          <LookupPanel title="Jadwal dokter di BPJS" fields={[{ key: "poli", label: "Kode poli BPJS", upper: true }, { key: "tanggal", label: "Tanggal", type: "date" }]} build={(v) => (v.poli ? { path: "/bpjs/antrean/bpjs/ref/jadwal", query: v } : null)} />
          {can("bpjs.antrean", "bpjs.mapping") && <SinkronJadwal />}
        </TabPanel>
      </Tabs>
    </BpjsShell>
  );
}

/**
 * Kirim jadwal praktik mingguan dokter (master jadwal SIMRS) ke BPJS (/jadwaldokter/updatejadwaldokter)
 * agar tampil di Mobile JKN. Perubahan menunggu persetujuan BPJS (otomatis setelah pukul 00.00).
 */
function SinkronJadwal() {
  const [unitId, setUnitId] = useState<number | null>(null);
  const [nakesId, setNakesId] = useState<number | null>(null);
  const [subspesialis, setSubspesialis] = useState("");
  const kirim = useMutation({
    mutationFn: () => api.post("/bpjs/antrean/jadwal/sync", { unit_id: unitId, nakes_id: nakesId, kodesubspesialis: subspesialis.trim() || undefined }),
    onSuccess: () => toast.success("Jadwal dokter dikirim ke BPJS — menunggu persetujuan"),
    onError: (e) => toastGagal(e),
  });
  return (
    <Card>
      <CardHeader title="Kirim jadwal dokter ke BPJS" description="Jadwal mingguan dari master jadwal dokter SIMRS. Pastikan mapping kode poli & DPJP sudah diisi." />
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_160px_auto] sm:items-end">
        <label className="text-sm font-semibold">
          Poli
          <Combobox<number> endpoint="/master/unit/options" params={{ jenis: "POLI" }} value={unitId} onChange={setUnitId} placeholder="Pilih poli" />
        </label>
        <label className="text-sm font-semibold">
          Dokter
          <Combobox<number> endpoint="/master/nakes/options" params={{ profesi: "DOKTER" }} value={nakesId} onChange={setNakesId} placeholder="Pilih dokter" />
        </label>
        <label className="text-sm font-semibold">
          Kode subspesialis
          <Input value={subspesialis} onChange={(e) => setSubspesialis(e.target.value.toUpperCase())} placeholder="= kode poli" className="mt-1" />
        </label>
        <Button icon={<Send />} loading={kirim.isPending} disabled={!unitId || !nakesId} onClick={() => kirim.mutate()}>
          Kirim jadwal
        </Button>
      </div>
    </Card>
  );
}

// =============================================================================
// APLICARES
// =============================================================================
type RuangApl = { id: number; unit_nama: string; kelas_nama: string; kode_kelas: string; kode_ruang: string; nama_ruang: string; kapasitas: number; tersedia: number; aktif: number; terakhir_sync: string | null; status_sync: string | null };
type Kandidat = { unit_id: number; kelas_id: number; unit_nama: string; kelas_nama: string; saran_kode_kelas: string; saran_kode_ruang: string };
const KODE_APL = ["VVP", "VIP", "UTM", "KL1", "KL2", "KL3", "ICU", "ICCU", "NIC", "PIC", "IGD", "UGD", "SAL", "HCU", "ISO"];

export function AplicaresPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const ruang = useQuery({ queryKey: ["bpjs", "apl-ruang"], queryFn: () => api.get<RuangApl[]>("/bpjs/aplicares/ruang") });
  const kandidat = useQuery({ queryKey: ["bpjs", "apl-kandidat"], queryFn: () => api.get<Kandidat[]>("/bpjs/aplicares/kandidat"), enabled: can("bpjs.aplicares", "rawat_inap.kelola_bed") });
  const refresh = () => qc.invalidateQueries({ queryKey: ["bpjs"] });
  const sync = useMutation({
    mutationFn: () => api.post<{ total?: number; berhasil?: number; dilewati?: boolean }>("/bpjs/aplicares/sync"),
    onSuccess: (r) => {
      toast[r.dilewati ? "warning" : "success"](r.dilewati ? "Integrasi Aplicares belum aktif" : `${r.berhasil}/${r.total} ruang tersinkron`);
      refresh();
    },
    onError: (e) => toastGagal(e),
  });
  const [memetakan, setMemetakan] = useState<string | null>(null);
  const tambah = async (k: Kandidat) => {
    if (memetakan) return;
    setMemetakan(`${k.unit_id}-${k.kelas_id}`);
    try {
      await api.post("/bpjs/aplicares/ruang", { unit_id: k.unit_id, kelas_id: k.kelas_id, kode_kelas: k.saran_kode_kelas, kode_ruang: k.saran_kode_ruang, nama_ruang: `${k.unit_nama} ${k.kelas_nama}`.slice(0, 100) });
      toast.success("Ruang dipetakan ke Aplicares");
      refresh();
    } catch (e) {
      toastGagal(e);
    } finally {
      setMemetakan(null);
    }
  };
  const ubah = async (id: number, patch: Partial<RuangApl>) => {
    try {
      await api.patch(`/bpjs/aplicares/ruang/${id}`, patch);
      refresh();
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <BpjsShell title="Aplicares" description="Ketersediaan tempat tidur dilaporkan otomatis ke BPJS setiap kali status bed berubah." actions={can("bpjs.aplicares") && <Button icon={<RefreshCw />} loading={sync.isPending} onClick={() => sync.mutate()}>Sinkronkan sekarang</Button>}>
      <Card padded={false} className="mb-6">
        <div className="p-5 pb-0"><CardHeader title="Ruang terpetakan" description="Dihitung dari bed aktif (kapasitas) & bed kosong (tersedia)." /></div>
        <DataTable<RuangApl>
          rows={ruang.data}
          loading={ruang.isLoading}
          error={ruang.error ? errorMessage(ruang.error) : null}
          rowKey={(r) => r.id}
          columns={[
            { key: "nama", header: "Ruang", cell: (r) => <div><p className="font-semibold">{r.nama_ruang}</p><p className="text-xs text-muted">{r.unit_nama} · {r.kelas_nama}</p></div> },
            { key: "kode_kelas", header: "Kode kelas", cell: (r) => <Select className="w-28" value={r.kode_kelas} onChange={(e) => ubah(r.id, { kode_kelas: e.target.value })} options={KODE_APL.map((k) => ({ value: k, label: k }))} disabled={!can("bpjs.aplicares")} /> },
            { key: "kode_ruang", header: "Kode ruang", className: "tabular" },
            { key: "bed", header: "Tersedia / kapasitas", cell: (r) => <span className="tabular font-bold">{r.tersedia} / {r.kapasitas}</span> },
            { key: "sync", header: "Sinkron terakhir", cell: (r) => (r.terakhir_sync ? <div><p className="text-xs">{tanggalJam(r.terakhir_sync)}</p><Badge tone={r.status_sync === "OK" ? "success" : "danger"}>{r.status_sync?.slice(0, 40)}</Badge></div> : <Badge>Belum</Badge>) },
            {
              key: "aksi",
              header: "",
              align: "right",
              cell: (r) =>
                can("bpjs.aplicares") && (
                  <Button size="icon-sm" variant="danger-ghost" aria-label="Hapus" onClick={async () => {
                    if (!(await confirm({ title: `Hapus pemetaan ${r.nama_ruang}?`, description: "Ruang juga dihapus dari Aplicares bila sudah terdaftar.", tone: "danger" }))) return;
                    try {
                      await api.delete(`/bpjs/aplicares/ruang/${r.id}`);
                      toast.success("Pemetaan ruang dihapus");
                      refresh();
                    } catch (e) {
                      toastGagal(e);
                    }
                  }}><Trash2 /></Button>
                ),
            },
          ]}
        />
      </Card>
      {kandidat.data && kandidat.data.length > 0 && (
        <Card>
          <CardHeader title="Belum dipetakan" description="Kombinasi ruang rawat × kelas yang memiliki kamar aktif." />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {kandidat.data.map((k) => (
              <div key={`${k.unit_id}-${k.kelas_id}`} className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-border p-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{k.unit_nama}</p>
                  <p className="text-xs text-muted">{k.kelas_nama} → {k.saran_kode_kelas}</p>
                </div>
                <Button size="sm" variant="outline" icon={<Plus />} loading={memetakan === `${k.unit_id}-${k.kelas_id}`} disabled={Boolean(memetakan)} onClick={() => tambah(k)}>Petakan</Button>
              </div>
            ))}
          </div>
        </Card>
      )}
      <div className="mt-6">
        <LookupPanel title="Data kamar di server Aplicares" fields={[]} build={() => ({ path: "/bpjs/aplicares/bpjs" })} />
      </div>
    </BpjsShell>
  );
}

// =============================================================================
// MAPPING
// =============================================================================
type MapRow = { id: number; kode?: string; nama: string; kode_bpjs: string | null; jenis?: string; spesialisasi?: string | null };

function MappingTable({ jenis }: { jenis: "poli" | "dokter" }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState<Record<number, string>>({});
  const { data, isLoading, error } = useQuery({ queryKey: ["bpjs", "mapping", jenis], queryFn: () => api.get<MapRow[]>(`/bpjs/mapping/${jenis}`) });
  const rows = useMemo(() => (data ?? []).filter((r) => r.nama.toLowerCase().includes(q.toLowerCase())), [data, q]);
  const simpan = async (r: MapRow) => {
    try {
      await api.patch(`/bpjs/mapping/${jenis}/${r.id}`, { kode_bpjs: edit[r.id] ?? "" });
      toast.success("Tersimpan");
      setEdit((e) => {
        const n = { ...e };
        delete n[r.id];
        return n;
      });
      qc.invalidateQueries({ queryKey: ["bpjs"] });
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Card padded={false}>
      <div className="border-b border-border p-4"><SearchInput value={q} onChange={setQ} placeholder={`Cari ${jenis}`} shortcut={false} /></div>
      {error && <div className="p-4"><BpjsErrorState error={error} /></div>}
      <DataTable<MapRow>
        rows={rows}
        loading={isLoading}
        rowKey={(r) => r.id}
        columns={[
          { key: "nama", header: jenis === "poli" ? "Poli / unit" : "Dokter", cell: (r) => <div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{r.kode} {r.spesialisasi ? `· ${r.spesialisasi}` : ""}</p></div> },
          {
            key: "kode",
            header: jenis === "poli" ? "Kode poli BPJS" : "Kode DPJP BPJS",
            cell: (r) => (
              <div className="flex items-center gap-2">
                <Input className="w-40" value={edit[r.id] ?? r.kode_bpjs ?? ""} onChange={(e) => setEdit((x) => ({ ...x, [r.id]: e.target.value }))} disabled={!can("bpjs.mapping", "master.kelola")} />
                {edit[r.id] !== undefined && <Button size="icon-sm" onClick={() => simpan(r)} aria-label="Simpan"><Check /></Button>}
              </div>
            ),
          },
          { key: "status", header: "", cell: (r) => (r.kode_bpjs ? <Badge tone="success">Terpetakan</Badge> : <Badge tone="warning">Belum</Badge>) },
        ]}
      />
    </Card>
  );
}

export function MappingPage() {
  const [tab, setTab] = useState("poli");
  return (
    <BpjsShell title="Referensi & Mapping" description="Petakan poli & dokter lokal ke kode BPJS. Cari kode di panel referensi di bawah.">
      <Tabs value={tab} onValueChange={setTab} items={[{ value: "poli", label: "Poli" }, { value: "dokter", label: "Dokter DPJP" }, { value: "ref", label: "Referensi VClaim" }]}>
        <TabPanel value="poli" className="space-y-6">
          <MappingTable jenis="poli" />
          <LookupPanel title="Cari poli di VClaim" fields={[{ key: "q", label: "Nama / kode poli", span: true }]} build={(v) => (v.q ? { path: "/bpjs/referensi/poli", query: v } : null)} />
          <LookupPanel title="Referensi poli Antrean RS" fields={[]} build={() => ({ path: "/bpjs/antrean/bpjs/ref/poli" })} />
        </TabPanel>
        <TabPanel value="dokter" className="space-y-6">
          <MappingTable jenis="dokter" />
          <LookupPanel
            title="Cari DPJP di VClaim"
            fields={[{ key: "spesialis", label: "Kode spesialis / poli", upper: true }, { key: "jenis", label: "Pelayanan", type: "select", options: opsi({ "2": "Rawat jalan", "1": "Rawat inap" }), default: "2" }, { key: "tgl", label: "Tanggal", type: "date" }]}
            build={(v) => (v.spesialis ? { path: "/bpjs/referensi/dpjp", query: v } : null)}
          />
          <LookupPanel title="Referensi dokter Antrean RS" fields={[]} build={() => ({ path: "/bpjs/antrean/bpjs/ref/dokter" })} />
        </TabPanel>
        <TabPanel value="ref" className="space-y-6">
          <LookupPanel title="Diagnosis" fields={[{ key: "q", label: "Kode / nama", span: true }]} build={(v) => (v.q ? { path: "/bpjs/referensi/diagnosa", query: v } : null)} />
          <LookupPanel title="Prosedur" fields={[{ key: "q", label: "Kode / nama", span: true }]} build={(v) => (v.q ? { path: "/bpjs/referensi/prosedur", query: v } : null)} />
          {(
            [
              ["kelas-rawat", "Kelas rawat"],
              ["ruang-rawat", "Ruang rawat"],
              ["spesialistik", "Spesialistik"],
              ["cara-keluar", "Cara keluar"],
              ["pasca-pulang", "Kondisi pasca pulang"],
              ["propinsi", "Provinsi"],
            ] as const
          ).map(([p, t]) => (
            <LookupPanel key={p} title={t} fields={[]} build={() => ({ path: `/bpjs/referensi/${p}` })} />
          ))}
        </TabPanel>
      </Tabs>
    </BpjsShell>
  );
}
