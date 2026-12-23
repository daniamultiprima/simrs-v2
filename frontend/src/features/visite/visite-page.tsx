"use client";

/**
 * VISITE DPJP & KEHADIRAN DOKTER
 *   Tab Ruangan   : pasien rawat inap per ruangan + status visite hari ini; catat visite
 *   Tab Kehadiran : status praktik dokter per jadwal hari itu (hadir/terlambat/cuti…)
 *   Tab INM 7     : kepatuhan waktu visite DPJP (07.00–14.00), per dokter
 */
import { Suspense, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BarChart3, BedDouble, CalendarCheck, Printer, Stethoscope, Trash2, UserCheck } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, jam, tanggalJam, toInputDate, toInputDateTime, umur } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useSocketEvent } from "@/hooks/use-socket";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { DataTable } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { EmptyState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { exportExcel } from "@/lib/export-excel";
import { HelpButton } from "@/components/shared/help-button";
import {
  PERAN_VISITE, STATUS_HADIR, TARGET_INM7, useInm7, useKehadiran, useVisiteKunjungan, useVisiteMutation, useVisiteRuangan, visiteApi,
  type Kehadiran, type StatusHadir, type VisiteRuangan,
} from "./api";


/** Ekspor baris sederhana (kunci objek = judul kolom) ke Excel. */
function eksporRingkas(filename: string, judul: string, rows: Record<string, unknown>[]) {
  const columns = Object.keys(rows[0] ?? {}).map((k) => ({ header: k, key: k }));
  void exportExcel({ filename, sheets: [{ name: judul.slice(0, 30), title: judul, columns, rows }] });
}

export function VisitePage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Inner />
    </Suspense>
  );
}

function Inner() {
  const [s, setS] = useUrlState({ tab: "ruangan", unit: "", tanggal: toInputDate() });
  const { can } = useAuth();
  // Tab INM 7 hanya untuk yang boleh membaca laporannya (backend: visite.kelola / mutu.lihat) —
  // sebelumnya tampil ke semua peran lalu berakhir "Gagal memuat data" (403).
  const bolehInm7 = can("visite.kelola", "mutu.lihat");
  const bolehRuangan = can("visite.kelola", "rawat_inap.lihat");
  const bolehKehadiran = can("visite.kelola", "antrean.lihat", "pendaftaran.lihat");
  const izinTab: Record<string, boolean> = { ruangan: bolehRuangan, kehadiran: bolehKehadiran, inm7: bolehInm7 };
  // Tab di URL tidak diizinkan → pakai tab pertama yang boleh dibuka.
  const tabAktif = izinTab[s.tab] ? s.tab : (Object.keys(izinTab).find((k) => izinTab[k]) ?? s.tab);
  return (
    <div className="space-y-6">
      <PageHeader title="Visite & kehadiran dokter" description="Pencatatan visite DPJP di ruangan, status praktik dokter, dan indikator mutu INM 7." actions={<HelpButton topic="visite" />} />
      <Tabs
        value={tabAktif}
        onValueChange={(tab) => setS({ tab })}
        items={[
          ...(bolehRuangan ? [{ value: "ruangan", label: "Visite ruangan", icon: <BedDouble /> }] : []),
          ...(bolehKehadiran ? [{ value: "kehadiran", label: "Kehadiran dokter", icon: <CalendarCheck /> }] : []),
          ...(bolehInm7 ? [{ value: "inm7", label: "INM 7", icon: <BarChart3 /> }] : []),
        ]}
      >
        {bolehRuangan && <TabPanel value="ruangan"><RuanganTab unit={s.unit} tanggal={s.tanggal} set={setS} /></TabPanel>}
        {bolehKehadiran && <TabPanel value="kehadiran"><KehadiranTab tanggal={s.tanggal} set={setS} /></TabPanel>}
        {bolehInm7 && <TabPanel value="inm7"><Inm7Tab /></TabPanel>}
      </Tabs>
    </div>
  );
}

function RuanganTab({ unit, tanggal, set }: { unit: string; tanggal: string; set: (p: { unit?: string; tanggal?: string }) => void }) {
  const qc = useQueryClient();
  const [pilih, setPilih] = useState<VisiteRuangan | null>(null);
  const units = useQuery({ queryKey: ["unit", "rawat"], queryFn: () => api.get<{ value: number; label: string }[]>("/master/unit/options", { jenis: ["RAWAT_INAP", "ICU"] }), staleTime: 10 * 60_000 });
  const list = useVisiteRuangan(unit, tanggal);
  useSocketEvent(unit ? `unit:${unit}` : null, "visite:update", () => qc.invalidateQueries({ queryKey: ["visite"] }));
  const rows = list.data ?? [];
  const sudah = rows.filter((r) => r.jumlah_visite > 0).length;

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <Select value={unit} onChange={(e) => set({ unit: e.target.value })} className="w-64" placeholder="Pilih ruangan…" options={units.data ?? []} aria-label="Ruangan" />
        <Input type="date" value={tanggal} max={toInputDate()} onChange={(e) => set({ tanggal: e.target.value || toInputDate() })} className="w-44" aria-label="Tanggal" />
        {unit && <span className="ml-auto text-sm text-muted">Sudah divisite: <b className="text-fg">{sudah}</b> / {rows.length} pasien</span>}
      </div>
      {!unit ? (
        <EmptyState title="Pilih ruangan" icon={<BedDouble />} />
      ) : (
        <DataTable
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          rows={rows}
          rowKey={(r) => r.kunjungan_id}
          onRowClick={setPilih}
          rowClassName={(r) => (r.jumlah_visite ? undefined : "bg-warning-soft/30")}
          empty={<EmptyState title="Tidak ada pasien dirawat di ruangan ini" />}
          columns={[
            { key: "bed", header: "Bed", cell: (r) => <span className="font-semibold">{r.bed_nama ?? "-"}</span> },
            { key: "pasien", header: "Pasien", cell: (r) => <div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm} · {r.jenis_kelamin} · {umur(r.tanggal_lahir)}</p></div> },
            { key: "dpjp", header: "DPJP", cell: (r) => r.dpjp_nama ?? <Badge tone="warning">Belum ada DPJP</Badge> },
            {
              key: "visite",
              header: "Visite hari ini",
              cell: (r) =>
                r.jumlah_visite ? (
                  <div className="flex items-center gap-2">
                    <span className="tabular font-semibold">{jam(r.visite_pertama)}</span>
                    <Badge tone={r.patuh_jam ? "success" : "warning"}>{r.patuh_jam ? "Tepat waktu" : "Di luar 07–14"}</Badge>
                    {r.jumlah_visite > 1 && <span className="text-xs text-muted">×{r.jumlah_visite}</span>}
                  </div>
                ) : (
                  <Badge tone="neutral">Belum</Badge>
                ),
            },
          ]}
        />
      )}
      <Drawer open={!!pilih} onOpenChange={(o) => !o && setPilih(null)} title={pilih?.pasien_nama ?? ""} description={pilih ? `${pilih.bed_nama ?? ""} · RM ${pilih.no_rm} · DPJP ${pilih.dpjp_nama ?? "-"}` : undefined} width="max-w-2xl">
        {pilih && <VisitePasien key={pilih.kunjungan_id} kunjunganId={pilih.kunjungan_id} dpjpId={pilih.dokter_id} dpjpNama={pilih.dpjp_nama} />}
      </Drawer>
    </Card>
  );
}

/** Riwayat visite satu pasien + form catat (dipakai juga di luar halaman ini). */
export function VisitePasien({ kunjunganId, dpjpId, dpjpNama }: { kunjunganId: number; dpjpId?: number | null; dpjpNama?: string | null }) {
  const { user, can } = useAuth();
  const confirm = useConfirm();
  const { data, isLoading } = useVisiteKunjungan(kunjunganId);
  // Akun dokter mencatat visitenya sendiri; perawat/karu (walau tertaut nakes) memilih dokternya.
  const akunDokter = !!user?.nakesId && (user.nakesProfesi ?? "").startsWith("DOKTER");
  const [nakes, setNakes] = useState<number | null>(akunDokter ? Number(user?.nakesId) : dpjpId ?? null);
  const [peran, setPeran] = useState(akunDokter && dpjpId && Number(user?.nakesId) !== dpjpId ? "DPJP_TAMBAHAN" : "DPJP_UTAMA");
  const [waktu, setWaktu] = useState(toInputDateTime());
  const [catatan, setCatatan] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const catat = useVisiteMutation(() => visiteApi.catat(kunjunganId, { nakes_id: nakes, peran, waktu, catatan: catatan || null }));
  const hapus = useVisiteMutation((v: { id: number; alasan: string }) => visiteApi.hapus(v.id, v.alasan));
  const bisa = can("visite.kelola", "rme.tulis");
  /** Klik ganda "Catat visite" tidak boleh mencatat (dan menagihkan) dua visite. */
  const kirim = useRef(false);

  const submit = async () => {
    if (kirim.current) return;
    if (!nakes && !akunDokter) return setErr({ nakes_id: "Pilih dokter" });
    kirim.current = true;
    try {
      await catat.mutateAsync(undefined);
      toast.success("Visite dicatat");
      setCatatan("");
      setWaktu(toInputDateTime()); // visite berikutnya default "sekarang", bukan waktu saat panel dibuka
      setErr({});
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    } finally {
      kirim.current = false;
    }
  };

  return (
    <div className="space-y-5">
      {bisa && (
        <div className="space-y-3 rounded-xl border border-border p-4">
          <FormGrid>
            <Field label="Dokter" required error={err.nakes_id}>
              <Combobox<number> endpoint="/master/nakes/options" params={{ profesi: ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"] }} value={nakes} initialLabel={nakes === dpjpId ? dpjpNama ?? undefined : akunDokter ? user?.nama : undefined} onChange={(v) => setNakes(v)} disabled={akunDokter} />
            </Field>
            <Field label="Peran"><Select value={peran} onChange={(e) => setPeran(e.target.value)} options={PERAN_VISITE} /></Field>
            <Field label="Waktu visite" error={err.waktu}><Input type="datetime-local" value={waktu} onChange={(e) => setWaktu(e.target.value)} /></Field>
            <Field label="Catatan singkat"><Input value={catatan} onChange={(e) => setCatatan(e.target.value)} placeholder="Instruksi lengkap ditulis di CPPT" maxLength={500} /></Field>
          </FormGrid>
          <div className="flex justify-between gap-2">
            <Button variant="outline" size="sm" icon={<Printer />} onClick={() => window.open(`/cetak/lembar-visite/${kunjunganId}`, "_blank")}>Cetak lembar visite</Button>
            <Button icon={<UserCheck />} loading={catat.isPending} onClick={submit}>Catat visite</Button>
          </div>
        </div>
      )}
      <DataTable
        loading={isLoading}
        rows={data?.items}
        rowKey={(r) => r.id}
        empty={<EmptyState title="Belum ada visite tercatat" icon={<Stethoscope />} />}
        columns={[
          { key: "waktu", header: "Waktu", cell: (r) => <span className="tabular">{tanggalJam(r.waktu)}</span> },
          { key: "dokter", header: "Dokter", cell: (r) => <div><p className="font-semibold">{r.dokter_nama}</p><p className="text-xs text-muted">{PERAN_VISITE.find((x) => x.value === r.peran)?.label}{r.catatan ? ` · ${r.catatan}` : ""}</p></div> },
          {
            key: "aksi",
            header: "",
            align: "right",
            cell: (r) =>
              // Server mengunci catatan > 24 jam (hanya pencatat yang boleh menghapus) — tombol disembunyikan
              // agar petugas tidak mendapat galat "terkunci" setelah mengisi alasan.
              bisa && r.created_by === user?.id && Date.now() - new Date(String(r.created_at).replace(" ", "T")).getTime() <= 24 * 3_600_000 ? (
                <Button
                  variant="danger-ghost"
                  size="icon-sm"
                  aria-label="Hapus visite"
                  onClick={async () => {
                    const c = await confirm({ title: "Hapus catatan visite?", tone: "danger", reason: true });
                    if (c && c !== true) await hapus.mutateAsync({ id: r.id, alasan: c.reason }).then(() => toast.success("Visite dihapus"), (e) => toastGagal(e));
                  }}
                >
                  <Trash2 />
                </Button>
              ) : null,
          },
        ]}
      />
    </div>
  );
}

function KehadiranTab({ tanggal, set }: { tanggal: string; set: (p: { tanggal?: string }) => void }) {
  const { can } = useAuth();
  const { data, isLoading, error, refetch } = useKehadiran(tanggal);
  const [edit, setEdit] = useState<Kehadiran | null>(null);
  const rows = data?.items ?? [];
  const hitung = (st: StatusHadir) => rows.filter((r) => r.status === st).length;

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <Input type="date" value={tanggal} onChange={(e) => set({ tanggal: e.target.value || toInputDate() })} className="w-44" aria-label="Tanggal" />
        <p className="text-sm text-muted">Status cuti/tidak praktik otomatis memberi tahu modul antrean & pendaftaran.</p>
      </div>
      <div className="grid gap-4 border-b border-border p-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Jadwal praktik" value={rows.length} tone="primary" />
        <StatCard label="Hadir" value={hitung("HADIR") + hitung("TERLAMBAT")} tone="success" />
        <StatCard label="Belum konfirmasi" value={rows.filter((r) => !r.status).length} tone="warning" />
        <StatCard label="Cuti / tidak praktik" value={hitung("CUTI") + hitung("TIDAK_PRAKTIK") + hitung("DINAS_LUAR")} tone="danger" />
      </div>
      <DataTable
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={refetch}
        rows={rows}
        rowKey={(r) => r.jadwal_id}
        empty={<EmptyState title="Tidak ada jadwal praktik pada hari ini" />}
        columns={[
          { key: "unit", header: "Poli", cell: (r) => r.unit_nama },
          { key: "dokter", header: "Dokter", cell: (r) => <span className="font-semibold">{r.dokter_nama}</span> },
          { key: "jam", header: "Jadwal", cell: (r) => <span className="tabular">{r.jam_mulai.slice(0, 5)}–{r.jam_selesai.slice(0, 5)}</span> },
          { key: "status", header: "Status", cell: (r) => (r.status ? <div className="flex items-center gap-2"><Badge tone={STATUS_HADIR[r.status].tone}>{STATUS_HADIR[r.status].label}</Badge>{r.jam_datang && <span className="tabular text-xs text-muted">{r.jam_datang.slice(0, 5)}</span>}</div> : <Badge tone="neutral">Belum dikonfirmasi</Badge>) },
          { key: "ket", header: "Keterangan", hideOnMobile: true, cell: (r) => <span className="text-sm text-muted">{r.keterangan ?? ""}</span> },
          { key: "aksi", header: "", align: "right", cell: (r) => (can("visite.kelola") ? <Button variant="ghost" size="sm" onClick={() => setEdit(r)}>Ubah status</Button> : null) },
        ]}
      />
      {edit && <KehadiranDialog row={edit} tanggal={tanggal} onClose={() => setEdit(null)} />}
    </Card>
  );
}

function KehadiranDialog({ row, tanggal, onClose }: { row: Kehadiran; tanggal: string; onClose: () => void }) {
  const [status, setStatus] = useState<StatusHadir>(row.status ?? "HADIR");
  const [jamDatang, setJamDatang] = useState(row.jam_datang?.slice(0, 5) ?? (tanggal === toInputDate() ? toInputDateTime().slice(11) : ""));
  const [semuaPoli, setSemuaPoli] = useState(false);
  const [ket, setKet] = useState(row.keterangan ?? "");
  const [err, setErr] = useState<Record<string, string>>({});
  const m = useVisiteMutation(() =>
    visiteApi.kehadiran({ nakes_id: row.nakes_id, unit_id: semuaPoli ? 0 : row.unit_id, tanggal, status, jam_datang: ["HADIR", "TERLAMBAT"].includes(status) ? jamDatang || null : null, keterangan: ket || null }),
  );
  const submit = async () => {
    try {
      await m.mutateAsync(undefined);
      toast.success(`Status ${row.dokter_nama}: ${STATUS_HADIR[status].label}`);
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <Modal onSubmit={submit} open onOpenChange={(o) => !o && onClose()} size="sm" title="Status kehadiran dokter" description={`${row.dokter_nama} · ${row.unit_nama}`} footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button type="submit" loading={m.isPending}>Simpan</Button></>}>
      <div className="space-y-4">
        <Field label="Status" error={err.status}>
          <Select value={status} onChange={(e) => setStatus(e.target.value as StatusHadir)} options={Object.entries(STATUS_HADIR).map(([value, v]) => ({ value, label: v.label }))} />
        </Field>
        {(status === "HADIR" || status === "TERLAMBAT") && (
          <Field label="Jam datang" error={err.jam_datang}><Input type="time" value={jamDatang} onChange={(e) => setJamDatang(e.target.value)} /></Field>
        )}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={semuaPoli} onChange={(e) => setSemuaPoli(e.target.checked)} /> Berlaku untuk semua poli dokter ini hari ini</label>
        <Field label="Keterangan"><Input value={ket} onChange={(e) => setKet(e.target.value)} placeholder="mis. seminar, sakit" /></Field>
      </div>
    </Modal>
  );
}

function Inm7Tab() {
  const [dari, setDari] = useState(toInputDate(new Date(new Date().getFullYear(), new Date().getMonth(), 1)));
  const [sampai, setSampai] = useState(toInputDate());
  const { data, isLoading, error } = useInm7(dari, sampai, true);
  const persen = data?.persen;
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <Input type="date" value={dari} onChange={(e) => setDari(e.target.value)} className="w-44" aria-label="Dari" />
        <span className="text-muted">s.d.</span>
        <Input type="date" value={sampai} onChange={(e) => setSampai(e.target.value)} className="w-44" aria-label="Sampai" />
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          disabled={!data?.per_dokter.length}
          onClick={() => eksporRingkas(`INM7_${dari}_${sampai}`, "INM 7 Kepatuhan Visite DPJP", (data?.per_dokter ?? []).map((r) => ({ Dokter: r.dokter_nama, "Pasien-hari": r.pasien_hari, "Tepat waktu": r.patuh, "%": r.pasien_hari ? Math.round((r.patuh / r.pasien_hari) * 1000) / 10 : null })))}
        >
          Ekspor Excel
        </Button>
      </div>
      <div className="grid gap-4 border-b border-border p-4 sm:grid-cols-3">
        <StatCard label="Kepatuhan visite 07.00–14.00" value={persen == null ? "-" : `${angka(persen, 1)}%`} hint={`Target ≥ ${TARGET_INM7}%`} tone={persen == null ? "info" : persen >= TARGET_INM7 ? "success" : "danger"} />
        <StatCard label="Pasien-hari tervisite" value={angka(data?.total)} tone="primary" />
        <StatCard label="Tepat waktu" value={angka(data?.patuh)} tone="success" />
      </div>
      <DataTable
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        rows={data?.per_dokter}
        rowKey={(r) => r.nakes_id}
        empty={<EmptyState title="Belum ada data visite DPJP pada periode ini" />}
        columns={[
          { key: "dokter", header: "Dokter (DPJP utama)", cell: (r) => <span className="font-semibold">{r.dokter_nama}</span> },
          { key: "ph", header: "Pasien-hari", align: "right", cell: (r) => angka(r.pasien_hari) },
          { key: "patuh", header: "Tepat waktu", align: "right", cell: (r) => angka(r.patuh) },
          {
            key: "persen",
            header: "%",
            align: "right",
            cell: (r) => {
              const p = r.pasien_hari ? Math.round((r.patuh / r.pasien_hari) * 1000) / 10 : 0;
              return <StatusBadge status={p >= TARGET_INM7 ? "OK" : "KURANG"} map={{ OK: { label: `${angka(p, 1)}%`, tone: "success" }, KURANG: { label: `${angka(p, 1)}%`, tone: "danger" } }} />;
            },
          },
        ]}
      />
    </Card>
  );
}
