"use client";

/**
 * PRESENSI — kehadiran harian, rekap bulanan, impor data mesin (CSV),
 * dan koreksi manual (wajib alasan, tercatat di audit).
 */
import { useState } from "react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Download, Fingerprint, Pencil, Upload } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, jam, toInputDate } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { cn } from "@/lib/cn";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Combobox } from "@/components/ui/combobox";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState, Alert } from "@/components/ui/feedback";
import { FileDropzone } from "@/components/media/file-dropzone";
import { useSdmGet } from "./api";
import { STATUS_HADIR, bulanIni } from "./labels";

type Harian = { pegawai_id: number; nama: string; nip: string; shift: string | null; jam_masuk: string | null; jam_pulang: string | null; terlambat_menit: number; pulang_cepat_menit: number; keterangan: string | null; status: string };
type Rekap = { bulan: string; tanggal: string[]; rows: { pegawai_id: number; nama: string; nip: string; hari_kerja: number; hadir: number; terlambat: number; terlambat_menit: number; pulang_cepat: number; alpa: number; cuti: number; harian: Record<string, string> }[] };

const TONE_DOT: Record<string, string> = { HADIR: "bg-success", TERLAMBAT: "bg-warning", ALPA: "bg-danger", CUTI: "bg-info", LIBUR: "bg-surface-3", BELUM: "bg-surface-3" };

export function PresensiPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [s, setS] = useUrlState({ tab: "harian", unit: "", tanggal: toInputDate(), bulan: bulanIni() });
  const unitId = Number(s.unit) || null;
  const harian = useSdmGet<Harian[]>(unitId && s.tab === "harian" ? "/sdm/presensi/harian" : null, { unit_id: unitId, tanggal: s.tanggal });
  const rekap = useSdmGet<Rekap>(unitId && s.tab === "rekap" ? "/sdm/presensi/rekap" : null, { unit_id: unitId, bulan: s.bulan });
  const [impor, setImpor] = useState<{ baris: number; disimpan: number; gagal: { baris: number | null; isi: string; alasan: string }[] } | null>(null);
  const [koreksi, setKoreksi] = useState<Harian | null>(null);
  const [kv, setKv] = useState({ jam_masuk: "", jam_pulang: "", keterangan: "" });
  const [busy, setBusy] = useState(false);

  const unggah = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    setBusy(true);
    try {
      const csv = await f.text();
      const r = await api.post<NonNullable<typeof impor>>("/sdm/presensi/impor", { csv });
      setImpor(r);
      toast.success(`${angka(r.disimpan)} data presensi tersimpan`);
      qc.invalidateQueries({ queryKey: ["sdm", "/sdm/presensi/harian"] });
      qc.invalidateQueries({ queryKey: ["sdm", "/sdm/presensi/rekap"] });
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };

  const simpanKoreksi = async () => {
    if (!koreksi) return;
    setBusy(true);
    try {
      await api.post("/sdm/presensi", { pegawai_id: koreksi.pegawai_id, tanggal: s.tanggal, ...kv });
      toast.success("Presensi dikoreksi");
      setKoreksi(null);
      qc.invalidateQueries({ queryKey: ["sdm", "/sdm/presensi/harian"] });
      qc.invalidateQueries({ queryKey: ["sdm", "/sdm/presensi/rekap"] });
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };

  const eksporRekap = () =>
    rekap.data &&
    exportExcel({
      filename: `rekap-presensi-${s.bulan}`,
      sheets: [{
        name: "Rekap",
        title: `Rekap Presensi ${s.bulan}`,
        columns: [
          { header: "NIP", key: "nip", width: 14, format: "text" },
          { header: "Nama", key: "nama", width: 30 },
          { header: "Hari kerja", key: "hari_kerja", width: 11, format: "number" },
          { header: "Hadir", key: "hadir", width: 8, format: "number" },
          { header: "Terlambat (kali)", key: "terlambat", width: 14, format: "number" },
          { header: "Terlambat (menit)", key: "terlambat_menit", width: 15, format: "number" },
          { header: "Pulang cepat", key: "pulang_cepat", width: 12, format: "number" },
          { header: "Alpa", key: "alpa", width: 8, format: "number" },
          { header: "Cuti", key: "cuti", width: 8, format: "number" },
        ],
        rows: rekap.data.rows,
      }],
    });

  return (
    <>
      <PageHeader title="Presensi" description="Kehadiran dibandingkan dengan jadwal dinas yang diterbitkan." />
      <Card className="mb-4">
        <FormGrid cols={3}>
          <Field label="Unit"><Combobox endpoint="/master/unit/options" value={unitId} onChange={(x) => setS({ unit: x ? String(x) : "" })} placeholder="Pilih unit" /></Field>
          {s.tab === "harian" && <Field label="Tanggal"><Input type="date" value={s.tanggal} onChange={(e) => setS({ tanggal: e.target.value })} /></Field>}
          {s.tab === "rekap" && <Field label="Bulan"><Input type="month" value={s.bulan} onChange={(e) => setS({ bulan: e.target.value })} /></Field>}
        </FormGrid>
      </Card>
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "harian", label: "Harian", icon: <Fingerprint /> },
          { value: "rekap", label: "Rekap bulanan" },
          { value: "impor", label: "Impor mesin", icon: <Upload />, hidden: !can("sdm.presensi") },
        ]}
      >
        <TabPanel value="harian">
          <Card padded={false}>
            {!unitId ? <EmptyState title="Pilih unit" /> : (
              <DataTable
                rows={harian.data}
                loading={harian.isLoading}
                rowKey={(r) => r.pegawai_id}
                columns={[
                  { key: "nama", header: "Pegawai", cell: (r) => <div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{r.nip}</p></div> },
                  { key: "shift", header: "Shift", cell: (r) => r.shift ?? <span className="text-subtle">—</span> },
                  { key: "masuk", header: "Masuk", cell: (r) => <span className="tabular">{jam(r.jam_masuk)}{r.terlambat_menit > 0 && <span className="ml-1 text-xs text-warning">+{r.terlambat_menit}m</span>}</span> },
                  { key: "pulang", header: "Pulang", cell: (r) => <span className="tabular">{jam(r.jam_pulang)}{r.pulang_cepat_menit > 0 && <span className="ml-1 text-xs text-warning">−{r.pulang_cepat_menit}m</span>}</span> },
                  { key: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_HADIR} /> },
                  { key: "ket", header: "Keterangan", cell: (r) => <span className="text-xs text-muted">{r.keterangan ?? ""}</span>, hideOnMobile: true },
                  {
                    key: "aksi",
                    header: "",
                    cell: (r) =>
                      can("sdm.presensi") && (
                        <Button size="icon-sm" variant="ghost" aria-label="Koreksi" onClick={() => { setKoreksi(r); setKv({ jam_masuk: r.jam_masuk ? jam(r.jam_masuk) : "", jam_pulang: r.jam_pulang ? jam(r.jam_pulang) : "", keterangan: "" }); }}>
                          <Pencil />
                        </Button>
                      ),
                  },
                ]}
              />
            )}
          </Card>
        </TabPanel>

        <TabPanel value="rekap">
          <Card padded={false}>
            {!unitId ? <EmptyState title="Pilih unit" /> : rekap.error ? <div className="p-6"><EmptyState title="Gagal memuat rekap" description={errorMessage(rekap.error)} /></div> : !rekap.data ? <div className="p-6"><EmptyState title="Memuat…" /></div> : (
              <>
                <div className="flex items-center justify-between border-b border-border p-4">
                  <div className="flex flex-wrap gap-3 text-xs">
                    {Object.entries(STATUS_HADIR).filter(([k]) => k !== "BELUM").map(([k, v]) => <span key={k} className="inline-flex items-center gap-1.5"><span className={cn("size-2.5 rounded-full", TONE_DOT[k])} />{v.label}</span>)}
                  </div>
                  <Button size="sm" variant="outline" icon={<Download />} onClick={eksporRekap}>Excel</Button>
                </div>
                <div className="scrollbar-thin overflow-x-auto">
                  <table className="w-full border-separate border-spacing-0 text-xs">
                    <thead>
                      <tr className="bg-surface-2 text-muted">
                        <th className="sticky left-0 bg-surface-2 px-3 py-2 text-left">Pegawai</th>
                        {["Kerja", "Hadir", "Telat", "Alpa", "Cuti"].map((h) => <th key={h} className="px-2 py-2 text-right">{h}</th>)}
                        <th className="px-3 py-2 text-left">Harian</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rekap.data.rows.map((r) => (
                        <tr key={r.pegawai_id}>
                          <td className="sticky left-0 border-b border-border bg-surface px-3 py-2 font-semibold">{r.nama}</td>
                          <td className="tabular border-b border-border px-2 text-right">{r.hari_kerja}</td>
                          <td className="tabular border-b border-border px-2 text-right">{r.hadir}</td>
                          <td className="tabular border-b border-border px-2 text-right" title={`${r.terlambat_menit} menit`}>{r.terlambat}</td>
                          <td className={cn("tabular border-b border-border px-2 text-right", r.alpa > 0 && "font-bold text-danger")}>{r.alpa}</td>
                          <td className="tabular border-b border-border px-2 text-right">{r.cuti}</td>
                          <td className="border-b border-border px-3">
                            <div className="flex gap-0.5">
                              {rekap.data!.tanggal.map((t) => (
                                <span key={t} title={`${t}: ${STATUS_HADIR[r.harian[t]]?.label ?? ""}`} className={cn("size-2.5 rounded-sm", TONE_DOT[r.harian[t]] ?? "bg-surface-3")} />
                              ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Card>
        </TabPanel>

        <TabPanel value="impor">
          <Card>
            <Alert tone="info" className="mb-4">
              File CSV dari mesin sidik jari / pengenal wajah dengan kolom <b>nip, tanggal (YYYY-MM-DD), jam (HH:mm)</b> — satu baris per scan. Scan pertama = masuk, terakhir = pulang.
              Shift malam yang pulang esok pagi otomatis dicatat di tanggal mulai shift. Impor ulang aman (tidak dobel).
            </Alert>
            <FileDropzone accept=".csv,text/csv,text/plain" maxSizeMb={3} onFiles={unggah} disabled={busy} />
            {impor && (
              <div className="mt-4 space-y-2 text-sm">
                <p><Badge tone="success">{impor.disimpan} hari-pegawai tersimpan</Badge> dari {impor.baris} baris.</p>
                {impor.gagal.length > 0 && (
                  <ul className="max-h-48 overflow-y-auto rounded-lg bg-danger-soft p-3 text-xs text-danger">
                    {impor.gagal.map((g, i) => <li key={i}>{g.baris ? `Baris ${g.baris}: ` : ""}{g.isi} — {g.alasan}</li>)}
                  </ul>
                )}
              </div>
            )}
          </Card>
        </TabPanel>
      </Tabs>

      <Modal
        onSubmit={simpanKoreksi}
        open={Boolean(koreksi)}
        onOpenChange={(o) => !o && setKoreksi(null)}
        title={`Koreksi presensi — ${koreksi?.nama ?? ""}`}
        description={s.tanggal}
        footer={<><Button variant="ghost" onClick={() => setKoreksi(null)}>Batal</Button><Button type="submit" loading={busy} disabled={kv.keterangan.trim().length < 3}>Simpan</Button></>}
      >
        <FormGrid cols={2}>
          <Field label="Jam masuk"><Input type="time" value={kv.jam_masuk} onChange={(e) => setKv((x) => ({ ...x, jam_masuk: e.target.value }))} /></Field>
          <Field label="Jam pulang" hint="Lebih kecil dari jam masuk = esok hari"><Input type="time" value={kv.jam_pulang} onChange={(e) => setKv((x) => ({ ...x, jam_pulang: e.target.value }))} /></Field>
          <Field label="Alasan koreksi" required className="sm:col-span-2"><Input value={kv.keterangan} onChange={(e) => setKv((x) => ({ ...x, keterangan: e.target.value }))} placeholder="mis. mesin rusak, dinas luar" /></Field>
        </FormGrid>
      </Modal>
    </>
  );
}
