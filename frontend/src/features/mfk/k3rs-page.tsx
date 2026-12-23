"use client";

/**
 * K3RS — laporan kecelakaan kerja, tertusuk jarum/pajanan (+ PEP & jadwal tindak lanjut), penyakit
 * akibat kerja, dan laporan bulanan Formulir 1 Permenkes 66/2016.
 * Pelapor biasa (k3rs.lapor) hanya melihat laporannya sendiri; data pajanan/PEP/PAK hanya tim K3RS.
 */
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarClock, FileText, Plus, Printer, Save, ShieldAlert, Syringe, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, tanggalJam, toInputDate, toInputDateTime } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useUnitOptions } from "@/features/cssd/shared";
import { JENIS_K3, JENIS_PEP, STATUS_K3, STATUS_PEP, opsiDari, useAksi } from "./api";

const K = "mfk-k3";
type Insiden = {
  id: number;
  no_laporan: string;
  waktu_kejadian: string;
  jenis: string;
  sub_jenis: string | null;
  korban_jenis: string;
  korban_nama: string;
  korban_profesi: string | null;
  unit_nama: string | null;
  lokasi: string | null;
  uraian: string;
  bagian_tubuh: string | null;
  penyebab: string | null;
  tingkat_cedera: string;
  hari_hilang: number;
  tindakan_segera: string | null;
  status: string;
  pelapor_nama: string | null;
  penyebab_dasar: string | null;
  tindakan_korektif: string | null;
  bpjstk_dilaporkan: number;
  bpjstk_no: string | null;
  bpjstk_tanggal: string | null;
  // rahasia (hanya tim K3RS)
  sumber_pasien_id?: number | null;
  sumber_pasien_nama?: string | null;
  sumber_no_rm?: string | null;
  sumber_hiv?: string | null;
  sumber_hbv?: string | null;
  sumber_hcv?: string | null;
  status_vaksin_hb?: string | null;
  pep_keputusan?: string | null;
  pep_mulai_at?: string | null;
  pep_regimen?: string | null;
  pep_alasan?: string | null;
  pak_diagnosis?: string | null;
  pak_icd10?: string | null;
  jeda_pep?: { jam: number; kategori: string } | null;
  pep_jadwal?: { id: number; jenis: string; tanggal_rencana: string; status: string; tanggal_realisasi: string | null; hasil: string | null }[];
};
const PAJANAN = ["TERTUSUK_JARUM", "PAJANAN_CAIRAN_TUBUH"];
const CEDERA: Record<string, string> = { TIDAK_ADA: "Tidak ada", RINGAN: "Ringan", SEDANG: "Sedang", BERAT: "Berat", MENINGGAL: "Meninggal" };
const KORBAN: Record<string, string> = { SDM: "SDM RS", KONTRAKTOR: "Pekerja kontraktor", PASIEN: "Pasien", PENGUNJUNG: "Pengunjung", LAINNYA: "Lainnya" };
const SEROSTATUS = [{ value: "TIDAK_DIKETAHUI", label: "Tidak diketahui" }, { value: "POSITIF", label: "Positif" }, { value: "NEGATIF", label: "Negatif" }];

// ============================================================================= LAPOR
function LaporModal({ open, onOpenChange, onDibuat }: { open: boolean; onOpenChange: (o: boolean) => void; onDibuat: (id: number) => void }) {
  const units = useUnitOptions();
  const aksi = useAksi(K);
  const awal = { waktu_kejadian: toInputDateTime(), jenis: "TERTUSUK_JARUM", sub_jenis: "", korban_jenis: "SDM", korban_diri_sendiri: true, korban_nama: "", korban_profesi: "", unit_id: "", lokasi: "", uraian: "", bagian_tubuh: "", penyebab: "", tingkat_cedera: "RINGAN", hari_hilang: 0 as number | "", tindakan_segera: "" };
  const [f, setF] = useState(awal);
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!f.korban_diri_sendiri && !f.korban_nama.trim()) e.korban_nama = "Isi nama korban";
    if (f.uraian.trim().length < 10) e.uraian = "Kronologi minimal 10 karakter";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      const r = (await aksi.mutateAsync({ path: "/mfk/k3", body: { ...f, unit_id: f.unit_id ? Number(f.unit_id) : null, hari_hilang: f.hari_hilang === "" ? 0 : f.hari_hilang, korban_diri_sendiri: f.korban_jenis === "SDM" && f.korban_diri_sendiri } })) as Insiden & { arahan: string | null };
      toast.success(`Laporan ${r.no_laporan} terkirim`, r.arahan ? { description: r.arahan, duration: 15000 } : undefined);
      setF(awal);
      onOpenChange(false);
      onDibuat(r.id);
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  const lingkungan = f.jenis === "KECELAKAAN_LINGKUNGAN";
  return (
    <Modal open={open} onOpenChange={onOpenChange} size="lg" title="Lapor insiden K3" description="Laporkan segera. Untuk tertusuk jarum/pajanan: cuci area dengan air mengalir & sabun, jangan memencet luka, lalu hubungi Tim K3RS/PPI atau IGD (PEP ideal ≤ 4 jam, maks. 72 jam)."
      onSubmit={simpan}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Kirim laporan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Jenis insiden" required>
          <Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value, korban_jenis: e.target.value === "KECELAKAAN_LINGKUNGAN" ? "PENGUNJUNG" : "SDM" })} options={opsiDari(JENIS_K3)} />
        </Field>
        <Field label="Waktu kejadian" required error={err.waktu_kejadian}>
          <Input type="datetime-local" value={f.waktu_kejadian} max={toInputDateTime()} onChange={(e) => setF({ ...f, waktu_kejadian: e.target.value })} />
        </Field>
        <Field label="Korban" required error={err.korban_jenis}>
          <Select value={f.korban_jenis} onChange={(e) => setF({ ...f, korban_jenis: e.target.value })} options={opsiDari(KORBAN).filter((o) => (lingkungan ? !["SDM"].includes(o.value) : ["SDM", "KONTRAKTOR"].includes(o.value)))} />
        </Field>
        {f.korban_jenis === "SDM" && (
          <div className="flex items-end pb-2">
            <Switch checked={f.korban_diri_sendiri} onChange={(v) => setF({ ...f, korban_diri_sendiri: v })} label="Saya sendiri korbannya" />
          </div>
        )}
        {!(f.korban_jenis === "SDM" && f.korban_diri_sendiri) && (
          <Field label="Nama korban" required error={err.korban_nama}>
            <Input value={f.korban_nama} maxLength={150} onChange={(e) => setF({ ...f, korban_nama: e.target.value })} />
          </Field>
        )}
        <Field label="Profesi / jabatan korban">
          <Input value={f.korban_profesi} maxLength={80} onChange={(e) => setF({ ...f, korban_profesi: e.target.value })} />
        </Field>
        <Field label="Unit lokasi">
          <Select value={f.unit_id} onChange={(e) => setF({ ...f, unit_id: e.target.value })} placeholder="—" options={(units.data ?? []).map((u) => ({ value: String(u.value), label: u.label }))} />
        </Field>
        <Field label="Lokasi rinci">
          <Input value={f.lokasi} maxLength={150} onChange={(e) => setF({ ...f, lokasi: e.target.value })} />
        </Field>
        <Field label="Sub-jenis" hint="mis. terpeleset, tergores, sengatan listrik, bahan kimia">
          <Input value={f.sub_jenis} maxLength={60} onChange={(e) => setF({ ...f, sub_jenis: e.target.value })} />
        </Field>
        <Field label="Penyebab (alat/benda/bahan)">
          <Input value={f.penyebab} maxLength={255} onChange={(e) => setF({ ...f, penyebab: e.target.value })} />
        </Field>
        <Field label="Bagian tubuh">
          <Input value={f.bagian_tubuh} maxLength={120} onChange={(e) => setF({ ...f, bagian_tubuh: e.target.value })} />
        </Field>
        <Field label="Tingkat cedera">
          <Select value={f.tingkat_cedera} onChange={(e) => setF({ ...f, tingkat_cedera: e.target.value })} options={opsiDari(CEDERA)} />
        </Field>
        <Field label="Hari tidak masuk kerja">
          <AngkaInput bulat value={f.hari_hilang} onChange={(v) => setF({ ...f, hari_hilang: v })} trailing="hari" />
        </Field>
        <Field label="Kronologi" required error={err.uraian} className="sm:col-span-2">
          <Textarea value={f.uraian} rows={3} maxLength={5000} onChange={(e) => setF({ ...f, uraian: e.target.value })} />
        </Field>
        <Field label="Tindakan segera yang sudah dilakukan" className="sm:col-span-2">
          <Textarea value={f.tindakan_segera} rows={2} maxLength={2000} onChange={(e) => setF({ ...f, tindakan_segera: e.target.value })} />
        </Field>
      </FormGrid>
    </Modal>
  );
}

// ============================================================================= DETAIL
function DetailDrawer({ id, onClose, kelola }: { id: number | null; onClose: () => void; kelola: boolean }) {
  const { data: d, isLoading, error, refetch } = useQuery({ queryKey: [K, "detail", id], queryFn: () => api.get<Insiden>(`/mfk/k3/${id}`), enabled: Boolean(id) });
  const aksi = useAksi(K);
  const [ubah, setUbah] = useState<Record<string, unknown>>({});
  const [prev, setPrev] = useState(id);
  if (prev !== id) {
    setPrev(id);
    setUbah({});
  }
  const v = <T,>(k: keyof Insiden, bawaan: T) => (k in ubah ? (ubah[k] as T) : ((d?.[k] as T) ?? bawaan));
  const set = (k: string, x: unknown) => setUbah({ ...ubah, [k]: x });
  const simpan = async () => {
    if (!Object.keys(ubah).length) return toast.info("Tidak ada perubahan");
    const body = Object.fromEntries(Object.entries(ubah).map(([k, x]) => [k, x === "" ? null : x]));
    try {
      await aksi.mutateAsync({ method: "patch", path: `/mfk/k3/${id}`, body });
      toast.success("Tersimpan");
      setUbah({});
    } catch (e) {
      toastGagal(e);
    }
  };
  const jalankan = async (path: string, body: unknown, pesan: string) => {
    try {
      await aksi.mutateAsync({ path, body });
      toast.success(pesan);
    } catch (e) {
      toastGagal(e);
    }
  };
  const [pep, setPep] = useState<{ id: number; status: string; tanggal_realisasi: string; hasil: string } | null>(null);
  const [errPep, setErrPep] = useState<Record<string, string>>({});
  const simpanPep = async () => {
    if (!pep) return;
    const salah: Record<string, string> = {};
    if (pep.status === "SELESAI" && !pep.tanggal_realisasi) salah.tanggal_realisasi = "Tanggal pelaksanaan wajib diisi";
    else if (pep.status === "SELESAI" && pep.tanggal_realisasi > toInputDate()) salah.tanggal_realisasi = "Tanggal tidak boleh melebihi hari ini";
    setErrPep(salah);
    if (Object.keys(salah).length) return toast.error("Lengkapi isian yang ditandai");
    try {
      await aksi.mutateAsync({ method: "patch", path: `/mfk/k3/pep/${pep.id}`, body: { status: pep.status, tanggal_realisasi: pep.status === "SELESAI" ? pep.tanggal_realisasi : null, hasil: pep.hasil } });
      toast.success("Tersimpan");
      setPep(null);
    } catch (e) {
      toastGagal(e, { setFields: setErrPep });
    }
  };
  return (
    <Drawer open={id !== null} onOpenChange={(o) => !o && onClose()} width="max-w-3xl" title={d ? `Laporan K3 ${d.no_laporan}` : "Laporan K3"} description={d ? JENIS_K3[d.jenis] : undefined}>
      {isLoading ? (
        <Skeleton className="h-64" />
      ) : error || !d ? (
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />
      ) : (
        <div className="space-y-5">
          <DescList
            items={[
              { label: "Status", value: <StatusBadge status={d.status} map={STATUS_K3} /> },
              { label: "Waktu", value: tanggalJam(d.waktu_kejadian) },
              { label: "Korban", value: `${d.korban_nama} (${KORBAN[d.korban_jenis]}${d.korban_profesi ? ` · ${d.korban_profesi}` : ""})` },
              { label: "Lokasi", value: [d.unit_nama, d.lokasi].filter(Boolean).join(" — ") || "-" },
              { label: "Penyebab / bagian tubuh", value: [d.penyebab, d.bagian_tubuh].filter(Boolean).join(" · ") || "-" },
              { label: "Cedera / hari hilang", value: `${CEDERA[d.tingkat_cedera]} · ${d.hari_hilang} hari` },
              { label: "Kronologi", value: d.uraian },
              { label: "Tindakan segera", value: d.tindakan_segera ?? "-" },
              { label: "Pelapor", value: d.pelapor_nama ?? "-" },
            ]}
          />
          {!kelola && PAJANAN.includes(d.jenis) && <Alert tone="info">Data pajanan, PEP & tindak lanjut dikelola Tim K3RS/PPI secara rahasia.</Alert>}
          {kelola && d.status !== "SELESAI" && (
            <>
              {PAJANAN.includes(d.jenis) && (
                <Card>
                  <CardHeader title="Pajanan & profilaksis pasca pajanan (PEP)" description="Rahasia — hanya Tim K3RS/PPI. PEP ARV ideal dimulai ≤ 4 jam, tidak dianjurkan > 72 jam." icon={<ShieldAlert />} />
                  <FormGrid cols={3}>
                    <Field label="Pasien sumber (bila diketahui)" className="sm:col-span-3">
                      <Combobox<number> endpoint="/pasien/options" minChars={2} value={v<number | null>("sumber_pasien_id", null)} onChange={(x) => set("sumber_pasien_id", x)} initialLabel={d.sumber_pasien_nama ? `${d.sumber_pasien_nama} (${d.sumber_no_rm})` : undefined} placeholder="Cari nama / No. RM" />
                    </Field>
                    <Field label="Status HIV sumber"><Select value={v("sumber_hiv", "")} onChange={(e) => set("sumber_hiv", e.target.value)} placeholder="—" options={SEROSTATUS} /></Field>
                    <Field label="Status HBV sumber"><Select value={v("sumber_hbv", "")} onChange={(e) => set("sumber_hbv", e.target.value)} placeholder="—" options={SEROSTATUS} /></Field>
                    <Field label="Status HCV sumber"><Select value={v("sumber_hcv", "")} onChange={(e) => set("sumber_hcv", e.target.value)} placeholder="—" options={SEROSTATUS} /></Field>
                    <Field label="Vaksin hepatitis B petugas"><Select value={v("status_vaksin_hb", "")} onChange={(e) => set("status_vaksin_hb", e.target.value)} placeholder="—" options={[{ value: "LENGKAP", label: "Lengkap" }, { value: "TIDAK_LENGKAP", label: "Tidak lengkap" }, { value: "BELUM", label: "Belum" }, { value: "TIDAK_DIKETAHUI", label: "Tidak diketahui" }]} /></Field>
                    <Field label="Keputusan PEP"><Select value={v<string>("pep_keputusan", "")} onChange={(e) => set("pep_keputusan", e.target.value)} placeholder="—" options={[{ value: "DIBERIKAN", label: "Diberikan" }, { value: "TIDAK_DIBERIKAN", label: "Tidak diberikan" }, { value: "TIDAK_PERLU", label: "Tidak perlu" }]} /></Field>
                    {v<string>("pep_keputusan", "") === "DIBERIKAN" && (
                      <>
                        <Field label="Mulai PEP" required><Input type="datetime-local" value={String(v("pep_mulai_at", "")).replace(" ", "T").slice(0, 16)} onChange={(e) => set("pep_mulai_at", e.target.value)} /></Field>
                        <Field label="Regimen" className="sm:col-span-2"><Input value={v("pep_regimen", "")} maxLength={150} onChange={(e) => set("pep_regimen", e.target.value)} /></Field>
                      </>
                    )}
                    {v<string>("pep_keputusan", "") && v<string>("pep_keputusan", "") !== "DIBERIKAN" && (
                      <Field label="Alasan" className="sm:col-span-2"><Input value={v("pep_alasan", "")} maxLength={255} onChange={(e) => set("pep_alasan", e.target.value)} /></Field>
                    )}
                  </FormGrid>
                  {d.jeda_pep && <p className="mt-2 text-sm">Jeda pajanan → PEP: <b>{angka(d.jeda_pep.jam, 1)} jam</b> <Badge tone={d.jeda_pep.kategori === "IDEAL" ? "success" : d.jeda_pep.kategori === "DALAM_72_JAM" ? "warning" : "danger"}>{d.jeda_pep.kategori === "IDEAL" ? "≤ 4 jam" : d.jeda_pep.kategori === "DALAM_72_JAM" ? "≤ 72 jam" : "> 72 jam"}</Badge></p>}
                </Card>
              )}
              {d.jenis === "PENYAKIT_AKIBAT_KERJA" && (
                <Card>
                  <CardHeader title="Diagnosis penyakit akibat kerja" />
                  <FormGrid cols={2}>
                    <Field label="Diagnosis PAK"><Input value={v("pak_diagnosis", "")} maxLength={255} onChange={(e) => set("pak_diagnosis", e.target.value)} /></Field>
                    <Field label="Kode ICD-10"><Combobox<string> endpoint="/lookup/icd10" minChars={2} value={v<string | null>("pak_icd10", null)} onChange={(x) => set("pak_icd10", x)} initialLabel={d.pak_icd10 ?? undefined} placeholder="Cari ICD-10" /></Field>
                  </FormGrid>
                </Card>
              )}
              <Card>
                <CardHeader title="Investigasi & jaminan kecelakaan kerja" />
                <FormGrid cols={2}>
                  <Field label="Penyebab dasar" className="sm:col-span-2"><Textarea rows={2} value={v("penyebab_dasar", "")} onChange={(e) => set("penyebab_dasar", e.target.value)} /></Field>
                  <Field label="Tindakan korektif / pencegahan" className="sm:col-span-2"><Textarea rows={2} value={v("tindakan_korektif", "")} onChange={(e) => set("tindakan_korektif", e.target.value)} /></Field>
                  <div className="flex items-end pb-2"><Switch checked={Boolean(v("bpjstk_dilaporkan", 0))} onChange={(x) => set("bpjstk_dilaporkan", x)} label="Dilaporkan ke BPJS Ketenagakerjaan" /></div>
                  <Field label="No. laporan BPJS TK"><Input value={v("bpjstk_no", "")} maxLength={60} onChange={(e) => set("bpjstk_no", e.target.value)} /></Field>
                  <Field label="Hari tidak masuk kerja"><AngkaInput bulat value={v<number | "">("hari_hilang", 0)} onChange={(x) => set("hari_hilang", x === "" ? 0 : x)} trailing="hari" /></Field>
                </FormGrid>
                <div className="mt-4 flex flex-wrap justify-end gap-2">
                  <Button icon={<Save />} loading={aksi.isPending} onClick={simpan}>Simpan</Button>
                </div>
              </Card>
              <div className="flex flex-wrap gap-2">
                {d.status === "DILAPORKAN" && <Button variant="outline" onClick={() => jalankan(`/mfk/k3/${d.id}/status`, { status: "INVESTIGASI" }, "Status: investigasi")}>Mulai investigasi</Button>}
                {PAJANAN.includes(d.jenis) && !d.pep_jadwal?.length && <Button variant="outline" icon={<CalendarClock />} onClick={() => jalankan(`/mfk/k3/${d.id}/pep-jadwal`, {}, "Jadwal tindak lanjut pasca pajanan dibuat")}>Buat jadwal tindak lanjut PEP</Button>}
                {d.status === "INVESTIGASI" && <Button variant="outline" onClick={() => jalankan(`/mfk/k3/${d.id}/status`, { status: "TINDAK_LANJUT" }, "Status: tindak lanjut")}>Tindak lanjut</Button>}
                {["INVESTIGASI", "TINDAK_LANJUT"].includes(d.status) && <Button onClick={() => jalankan(`/mfk/k3/${d.id}/status`, { status: "SELESAI" }, "Laporan selesai")}>Tandai selesai</Button>}
              </div>
            </>
          )}
          {kelola && d.status === "SELESAI" && <Button variant="outline" onClick={() => jalankan(`/mfk/k3/${d.id}/status`, { status: "TINDAK_LANJUT" }, "Laporan dibuka kembali")}>Buka kembali</Button>}
          {kelola && Boolean(d.pep_jadwal?.length) && (
            <Card padded={false}>
              <CardHeader className="p-4 pb-0" title="Jadwal tindak lanjut pasca pajanan" />
              <DataTable
                columns={[
                  { key: "j", header: "Kegiatan", cell: (r: NonNullable<Insiden["pep_jadwal"]>[number]) => JENIS_PEP[r.jenis] },
                  { key: "t", header: "Rencana", cell: (r) => tanggal(r.tanggal_rencana) },
                  { key: "s", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_PEP} /> },
                  { key: "h", header: "Hasil", cell: (r) => r.hasil ?? "-", hideOnMobile: true },
                ]}
                rows={d.pep_jadwal}
                rowKey={(r) => r.id}
                onRowClick={d.status === "SELESAI" ? undefined : (r) => { setErrPep({}); setPep({ id: r.id, status: r.status === "TERJADWAL" ? "SELESAI" : r.status, tanggal_realisasi: r.tanggal_realisasi ?? toInputDate(), hasil: r.hasil ?? "" }); }}
              />
            </Card>
          )}
        </div>
      )}
      <Modal open={Boolean(pep)} onOpenChange={(o) => !o && setPep(null)} title="Catat tindak lanjut" onSubmit={simpanPep}
        footer={<><Button variant="ghost" onClick={() => setPep(null)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Simpan</Button></>}>
        {pep && (
          <FormGrid cols={2}>
            <Field label="Status" error={errPep.status}><Select value={pep.status} onChange={(e) => setPep({ ...pep, status: e.target.value })} options={opsiDari(STATUS_PEP)} /></Field>
            {pep.status === "SELESAI" && <Field label="Tanggal pelaksanaan" required error={errPep.tanggal_realisasi}><Input type="date" value={pep.tanggal_realisasi} max={toInputDate()} onChange={(e) => setPep({ ...pep, tanggal_realisasi: e.target.value })} /></Field>}
            <Field label="Hasil / catatan" className="sm:col-span-2" error={errPep.hasil}><Input value={pep.hasil} maxLength={255} onChange={(e) => setPep({ ...pep, hasil: e.target.value })} /></Field>
          </FormGrid>
        )}
      </Modal>
    </Drawer>
  );
}

// ============================================================================= DAFTAR
function DaftarTab({ kelola }: { kelola: boolean }) {
  const [f, setF] = useUrlState({ jenis: "", status: "", page: "1" });
  const list = useQuery({ queryKey: [K, "list", f], queryFn: ({ signal }) => api.list<Insiden>("/mfk/k3", { jenis: f.jenis || undefined, status: f.status || undefined, page: Number(f.page) || 1 }, signal), placeholderData: keepPreviousData });
  const [baru, setBaru] = useState(false);
  const [id, setId] = useState<number | null>(null);
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
        <Field label="Jenis" className="w-60"><Select value={f.jenis} onChange={(e) => setF({ jenis: e.target.value, page: "1" })} placeholder="Semua" options={opsiDari(JENIS_K3)} /></Field>
        <Field label="Status" className="w-44"><Select value={f.status} onChange={(e) => setF({ status: e.target.value, page: "1" })} placeholder="Semua" options={opsiDari(STATUS_K3)} /></Field>
        <Button className="ml-auto" icon={<Plus />} onClick={() => setBaru(true)}>Lapor insiden</Button>
      </div>
      <DataTable
        columns={[
          { key: "n", header: "No.", cell: (r: Insiden) => <span className="font-mono text-[13px] font-semibold">{r.no_laporan}</span> },
          { key: "w", header: "Waktu", cell: (r) => tanggalJam(r.waktu_kejadian), hideOnMobile: true },
          { key: "j", header: "Jenis", cell: (r) => JENIS_K3[r.jenis] },
          { key: "k", header: "Korban", cell: (r) => r.korban_nama },
          { key: "s", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_K3} /> },
        ]}
        rows={list.data?.data}
        rowKey={(r) => r.id}
        loading={list.isLoading}
        error={list.error ? errorMessage(list.error) : null}
        onRetry={() => list.refetch()}
        onRowClick={(r) => setId(r.id)}
        empty={<EmptyState icon={<Syringe />} title="Belum ada laporan" description={kelola ? undefined : "Hanya laporan yang Anda buat yang tampil di sini."} />}
      />
      <Pagination meta={list.data?.meta} onPageChange={(p) => setF({ page: String(p) })} className="p-4" />
      <LaporModal open={baru} onOpenChange={setBaru} onDibuat={setId} />
      <DetailDrawer id={id} onClose={() => setId(null)} kelola={kelola} />
    </Card>
  );
}

function PepTab() {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: [K, "pep"], queryFn: () => api.get<{ id: number; insiden_id: number; no_laporan: string; korban_nama: string; jenis: string; tanggal_rencana: string; sisa_hari: number }[]>("/mfk/k3/pep-jatuh-tempo", { hari: 14 }) });
  const [id, setId] = useState<number | null>(null);
  return (
    <Card padded={false}>
      <CardHeader className="p-4 pb-0" title="Tindak lanjut pasca pajanan — terlambat & 14 hari ke depan" />
      <DataTable
        columns={[
          { key: "t", header: "Rencana", cell: (r) => tanggal(r.tanggal_rencana) },
          { key: "s", header: "Sisa", cell: (r) => <Badge tone={r.sisa_hari < 0 ? "danger" : r.sisa_hari <= 2 ? "warning" : "info"}>{r.sisa_hari < 0 ? `terlambat ${-r.sisa_hari} hari` : r.sisa_hari === 0 ? "hari ini" : `${r.sisa_hari} hari lagi`}</Badge> },
          { key: "j", header: "Kegiatan", cell: (r) => JENIS_PEP[r.jenis] },
          { key: "k", header: "Petugas", cell: (r) => `${r.korban_nama} (${r.no_laporan})` },
        ]}
        rows={data}
        rowKey={(r) => r.id}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={() => refetch()}
        onRowClick={(r) => setId(r.insiden_id)}
        empty={<EmptyState icon={<CalendarClock />} title="Tidak ada tindak lanjut jatuh tempo" />}
      />
      <DetailDrawer id={id} onClose={() => setId(null)} kelola />
    </Card>
  );
}

// ============================================================================= LAPORAN BULANAN
type LapBulanan = {
  periode: string;
  otomatis: { sdm_tetap: number; sdm_tidak_tetap: number; pak_sdm: number; pak_terbanyak: { nama: string; jumlah: number }[]; kecelakaan_lingkungan_rs: number; kak_sdm: number; kak_terbanyak: { nama: string; jumlah: number }[]; tertusuk_jarum: number; pajanan: number; sdm_absen_insiden: number; hari_absen_insiden: number };
  isian: { sdm_sakit: number | null; kasus_penyakit_umum: number | null; penyakit_umum_terbanyak: { nama: string; jumlah: number }[]; sdm_absen_sakit: number | null; hari_absen_sakit: number | null; catatan: string | null } | null;
};
export function useLaporanBulanan(periode: string) {
  return useQuery({ queryKey: [K, "bulanan", periode], queryFn: () => api.get<LapBulanan>("/mfk/k3/laporan-bulanan", { periode }), enabled: /^\d{4}-\d{2}$/.test(periode) });
}
function BulananTab({ kelola }: { kelola: boolean }) {
  const [periode, setPeriode] = useState(toInputDate().slice(0, 7));
  const { data, isLoading, error, refetch } = useLaporanBulanan(periode);
  const aksi = useAksi(K);
  const [isi, setIsi] = useState<NonNullable<LapBulanan["isian"]> | null>(null);
  const [prev, setPrev] = useState<string | null>(null);
  if (data && prev !== `${data.periode}|${JSON.stringify(data.isian)}`) {
    setPrev(`${data.periode}|${JSON.stringify(data.isian)}`);
    setIsi(data.isian ?? { sdm_sakit: null, kasus_penyakit_umum: null, penyakit_umum_terbanyak: [], sdm_absen_sakit: null, hari_absen_sakit: null, catatan: null });
  }
  const [err, setErr] = useState<Record<string, string>>({});
  const [errPeriode, setErrPeriode] = useState<string | null>(null);
  const ubahIsi = (patch: Partial<NonNullable<LapBulanan["isian"]>>, kunci: string[] = Object.keys(patch)) => {
    if (!isi) return;
    setIsi({ ...isi, ...patch });
    if (kunci.some((k) => err[k])) setErr(Object.fromEntries(Object.entries(err).filter(([k]) => !kunci.includes(k))));
  };
  const simpan = async () => {
    if (!isi) return;
    // Semua kolom diperiksa sekaligus (angka & konsistensi antar-butir, sama dengan server).
    const salah: Record<string, string> = {};
    const cekCacah = (k: "sdm_sakit" | "kasus_penyakit_umum" | "sdm_absen_sakit" | "hari_absen_sakit") => {
      const v = isi[k];
      if (v === null) return;
      if (Number.isNaN(v)) salah[k] = "Harus angka";
      else if (!Number.isInteger(v)) salah[k] = "Harus bilangan bulat";
      else if (v < 0) salah[k] = "Tidak boleh negatif";
    };
    (["sdm_sakit", "kasus_penyakit_umum", "sdm_absen_sakit", "hari_absen_sakit"] as const).forEach(cekCacah);
    const ok = (k: keyof typeof isi) => !salah[k] && typeof isi[k] === "number";
    if (ok("sdm_absen_sakit") && ok("sdm_sakit") && isi.sdm_absen_sakit! > isi.sdm_sakit!) salah.sdm_absen_sakit = "Tidak boleh melebihi jumlah SDM yang sakit (butir 2)";
    if (ok("hari_absen_sakit") && ok("sdm_absen_sakit")) {
      const orang = isi.sdm_absen_sakit!;
      const hari = isi.hari_absen_sakit!;
      if (orang > 0 && hari < orang) salah.hari_absen_sakit = "Minimal 1 hari per SDM yang absen (butir 10)";
      else if (orang === 0 && hari > 0) salah.hari_absen_sakit = "Isi dulu jumlah SDM absen karena sakit (butir 10)";
      else if (hari > orang * 31) salah.hari_absen_sakit = "Melebihi 31 hari per SDM yang absen dalam sebulan";
    }
    const nama = new Set<string>();
    isi.penyakit_umum_terbanyak.forEach((p, i) => {
      const k = p.nama.trim().toLowerCase();
      if (!k) salah[`penyakit_umum_terbanyak.${i}.nama`] = "Nama penyakit wajib diisi";
      else if (nama.has(k)) salah[`penyakit_umum_terbanyak.${i}.nama`] = "Nama penyakit ganda";
      nama.add(k);
      if (Number.isNaN(p.jumlah) || !Number.isInteger(p.jumlah)) salah[`penyakit_umum_terbanyak.${i}.jumlah`] = "Harus bilangan bulat";
      else if (p.jumlah < 1) salah[`penyakit_umum_terbanyak.${i}.jumlah`] = "Jumlah kasus minimal 1";
      else if (ok("kasus_penyakit_umum") && p.jumlah > isi.kasus_penyakit_umum!) salah[`penyakit_umum_terbanyak.${i}.jumlah`] = "Melebihi jumlah kasus penyakit umum (butir 3)";
    });
    setErr(salah);
    setErrPeriode(null);
    if (Object.keys(salah).length) return toast.error("Periksa isian yang ditandai");
    try {
      await aksi.mutateAsync({ method: "put", path: `/mfk/k3/laporan-bulanan/${periode}`, body: { ...isi, penyakit_umum_terbanyak: isi.penyakit_umum_terbanyak.map((p) => ({ ...p, nama: p.nama.trim() })) } });
      toast.success("Isian laporan bulanan tersimpan");
    } catch (e) {
      toastGagal(e, {
        setFields: (f) => {
          setErr(f);
          setErrPeriode(f.periode ?? null);
        },
      });
    }
  };
  /** Pesan galat satu baris penyakit (nama & jumlah). */
  const pesanBaris = (i: number) => [err[`penyakit_umum_terbanyak.${i}.nama`], err[`penyakit_umum_terbanyak.${i}.jumlah`]].filter(Boolean).join(" · ");
  const o = data?.otomatis;
  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Bulan pelaporan" className="w-44" error={errPeriode ?? undefined}><Input type="month" value={periode} max={toInputDate().slice(0, 7)} onChange={(e) => { setPeriode(e.target.value); setErr({}); setErrPeriode(null); }} /></Field>
          <Button className="ml-auto" variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/k3rs-bulanan/${periode}`, "_blank", "noopener")}>Cetak Formulir 1</Button>
        </div>
      </Card>
      {isLoading ? <Skeleton className="h-40" /> : error || !o ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : (
        <>
          <Card>
            <CardHeader title="Data otomatis dari SIMRS" description="Formulir 1 Permenkes 66/2016 (laporan bulanan K3RS) — SDM dari data kepegawaian, kecelakaan & PAK dari laporan K3." />
            <DescList cols={2} items={[
              { label: "1. SDM tetap / tidak tetap", value: `${angka(o.sdm_tetap)} / ${angka(o.sdm_tidak_tetap)}` },
              { label: "5. Kasus PAK pada SDM", value: angka(o.pak_sdm) },
              { label: "6. PAK terbanyak", value: o.pak_terbanyak.map((x) => `${x.nama} (${x.jumlah})`).join(", ") || "-" },
              { label: "7. Kecelakaan di lingkungan RS", value: angka(o.kecelakaan_lingkungan_rs) },
              { label: "8. KAK pada SDM", value: `${angka(o.kak_sdm)} (tertusuk jarum ${o.tertusuk_jarum}, pajanan ${o.pajanan})` },
              { label: "9. KAK terbanyak", value: o.kak_terbanyak.map((x) => `${x.nama} (${x.jumlah})`).join(", ") || "-" },
              { label: "Absen akibat insiden K3", value: `${o.sdm_absen_insiden} orang · ${o.hari_absen_insiden} hari` },
            ]} />
          </Card>
          {isi && (
            <Card>
              <CardHeader title="Isian manual (pelayanan kesehatan kerja)" description="Butir 2–4, 10–11 Formulir 1 — dari klinik karyawan / data absensi sakit." />
              <FormGrid cols={2}>
                <Field label="2. SDM yang sakit" error={err.sdm_sakit}><AngkaInput bulat disabled={!kelola} value={isi.sdm_sakit ?? ""} onChange={(v) => ubahIsi({ sdm_sakit: v === "" ? null : v }, ["sdm_sakit", "sdm_absen_sakit"])} trailing="orang" /></Field>
                <Field label="3. Kasus penyakit umum pada SDM" error={err.kasus_penyakit_umum}><AngkaInput bulat disabled={!kelola} value={isi.kasus_penyakit_umum ?? ""} onChange={(v) => ubahIsi({ kasus_penyakit_umum: v === "" ? null : v })} trailing="kasus" /></Field>
                <Field label="10. SDM absen karena sakit" error={err.sdm_absen_sakit}><AngkaInput bulat disabled={!kelola} value={isi.sdm_absen_sakit ?? ""} onChange={(v) => ubahIsi({ sdm_absen_sakit: v === "" ? null : v }, ["sdm_absen_sakit", "hari_absen_sakit"])} trailing="orang" /></Field>
                <Field label="11. Hari absen karena sakit" error={err.hari_absen_sakit}><AngkaInput bulat disabled={!kelola} value={isi.hari_absen_sakit ?? ""} onChange={(v) => ubahIsi({ hari_absen_sakit: v === "" ? null : v })} trailing="hari" /></Field>
                <Field label="Catatan" className="sm:col-span-2" error={err.catatan}><Input disabled={!kelola} value={isi.catatan ?? ""} maxLength={1000} onChange={(e) => ubahIsi({ catatan: e.target.value || null })} /></Field>
              </FormGrid>
              <p className="mb-2 mt-4 text-sm font-semibold">4. Lima penyakit umum terbanyak</p>
              {err.penyakit_umum_terbanyak && <p className="mb-2 text-xs text-danger" role="alert">{err.penyakit_umum_terbanyak}</p>}
              {isi.penyakit_umum_terbanyak.map((p, i) => (
                <div key={i} className="mb-2 grid grid-cols-[1fr_6rem_auto] gap-2">
                  <Input value={p.nama} maxLength={150} disabled={!kelola} aria-label={`Nama penyakit ${i + 1}`} placeholder="Nama penyakit" invalid={Boolean(err[`penyakit_umum_terbanyak.${i}.nama`]) || undefined} onChange={(e) => ubahIsi({ penyakit_umum_terbanyak: isi.penyakit_umum_terbanyak.map((x, j) => (j === i ? { ...x, nama: e.target.value } : x)) }, [`penyakit_umum_terbanyak.${i}.nama`])} />
                  <AngkaInput bulat value={p.jumlah} disabled={!kelola} aria-label={`Jumlah kasus penyakit ${i + 1}`} invalid={Boolean(err[`penyakit_umum_terbanyak.${i}.jumlah`]) || undefined} onChange={(v) => ubahIsi({ penyakit_umum_terbanyak: isi.penyakit_umum_terbanyak.map((x, j) => (j === i ? { ...x, jumlah: v === "" ? NaN : v } : x)) }, [`penyakit_umum_terbanyak.${i}.jumlah`])} />
                  <Button size="icon" variant="ghost" aria-label={`Hapus penyakit ${i + 1}`} disabled={!kelola} onClick={() => { setIsi({ ...isi, penyakit_umum_terbanyak: isi.penyakit_umum_terbanyak.filter((_, j) => j !== i) }); setErr({}); }}><Trash2 /></Button>
                  {pesanBaris(i) && <p className="col-span-3 -mt-1 text-xs text-danger" role="alert">Baris {i + 1}: {pesanBaris(i)}</p>}
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" icon={<Plus />} disabled={!kelola || isi.penyakit_umum_terbanyak.length >= 5} onClick={() => setIsi({ ...isi, penyakit_umum_terbanyak: [...isi.penyakit_umum_terbanyak, { nama: "", jumlah: 1 }] })}>Tambah penyakit</Button>
                {kelola && <Button className="ml-auto" icon={<Save />} loading={aksi.isPending} onClick={simpan}>Simpan isian</Button>}
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

export function K3rsPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "laporan" });
  const kelola = can("k3rs.kelola");
  const lihat = can("k3rs.lihat", "k3rs.kelola");
  return (
    <div className="space-y-6">
      <PageHeader title="K3RS & Kecelakaan Kerja" description="Pelaporan kecelakaan akibat kerja, tertusuk jarum/pajanan darah & cairan tubuh (penilaian PEP & tindak lanjut), penyakit akibat kerja, dan laporan bulanan K3RS (Permenkes 66/2016)." />
      <Tabs value={s.tab} onValueChange={(tab) => setS({ tab })} items={[
        { value: "laporan", label: "Laporan insiden", icon: <FileText /> },
        { value: "pep", label: "Tindak lanjut PEP", icon: <CalendarClock />, hidden: !kelola },
        { value: "bulanan", label: "Laporan bulanan", icon: <Printer />, hidden: !lihat },
      ]}>
        <TabPanel value="laporan" className="pt-5"><DaftarTab kelola={kelola} /></TabPanel>
        <TabPanel value="pep" className="pt-5"><PepTab /></TabPanel>
        <TabPanel value="bulanan" className="pt-5"><BulananTab kelola={kelola} /></TabPanel>
      </Tabs>
    </div>
  );
}
