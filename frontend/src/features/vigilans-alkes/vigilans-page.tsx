"use client";

/**
 * VIGILANS ALAT KESEHATAN — laporan Kejadian Tidak Diinginkan (KTD) alkes dari unit/IPSRS (Permenkes 5/2026
 * Ps. 104), investigasi fasyankes, dan data format Lampiran 3 Juknis KTD Alkes untuk input e-Watch Alkes.
 * Tenggat eksternal: berdampak luas ≤ 48 jam, kematian/cedera serius ≤ 10 hari, lainnya ≤ 30 hari.
 */
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Plus, Printer, Save, ShieldAlert } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, tanggalJam, toInputDate, toInputDateTime } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { LampiranPanel } from "@/components/media/lampiran-panel";
import { useUnitOptions } from "@/features/cssd/shared";
import { opsiDari, teksSisaMenit, useAksi } from "@/features/mfk/api";
import type { Tone } from "@/components/ui/badge";

const K = "vigilans-alkes";
/** Rentang ekspor bawaan: 90 hari terakhir. */
const rentangAwal = () => ({ dari: toInputDate(new Date(Date.now() - 90 * 86_400_000)), sampai: toInputDate() });
export const STATUS_VIG: Record<string, { label: string; tone: Tone }> = {
  DILAPORKAN: { label: "Dilaporkan", tone: "warning" },
  INVESTIGASI: { label: "Investigasi", tone: "info" },
  SIAP_KIRIM: { label: "Siap kirim e-Watch", tone: "primary" },
  DIKIRIM: { label: "Dikirim e-Watch", tone: "success" },
  SELESAI: { label: "Selesai", tone: "success" },
  BUKAN_KTD: { label: "Bukan KTD wajib lapor", tone: "neutral" },
};
const DAMPAK: Record<string, string> = {
  BERDAMPAK_LUAS: "Ancaman serius berdampak luas (≤ 48 jam)",
  KEMATIAN_CEDERA_SERIUS: "Kematian / cedera serius (≤ 10 hari)",
  DAMPAK_LAIN: "Berpotensi kematian/cedera serius bila berulang (≤ 30 hari)",
};
const DAMPAK_PASIEN: Record<string, string> = { KEMATIAN: "Kematian", CEDERA_SERIUS: "Cedera serius / permanen", TIDAK_CEDERA_BERPOTENSI: "Tidak cedera (berpotensi serius bila terulang)", TIDAK_CEDERA: "Tidak cedera" };
const OPERATOR: Record<string, string> = { DOKTER: "Dokter", PERAWAT: "Perawat", TEKNISI_LAB: "Teknisi laboratorium", NAKES_NON_LAB: "Nakes non-laboratorium", LAINNYA: "Lainnya" };
const PAKAI: Record<string, string> = { BARU: "Baru / pertama kali", REUSE_SEKALI_PAKAI: "Pakai ulang alat sekali pakai", REUSE_BERULANG: "Pakai ulang alat berulang", LAINNYA: "Lainnya" };
const TINDAKAN_ALAT: Record<string, string> = { DIISOLASI: "Diisolasi / tidak dipakai", DIKEMBALIKAN_PELAKU_USAHA: "Dikembalikan ke pelaku usaha", TETAP_DIPAKAI: "Tetap dipakai", DIMUSNAHKAN: "Dimusnahkan", LAINNYA: "Lainnya" };

type Vig = Record<string, unknown> & {
  id: number; no_laporan: string; status: string; dampak_ktd: string; nama_produk: string; merek: string | null; tanggal_kejadian: string; tanggal_diketahui: string; batas_lapor_at: string; sisa_menit: number | null; tepat_waktu: number | null;
  unit_nama: string | null; alat_kode: string | null; alat_nama: string | null; pelapor_nama: string | null; pelapor_id: number; no_ewatch: string | null; tenggat_label?: string; kronologi: string; pasien_nama?: string | null; no_rm?: string | null; implan?: { nama: string; lot: string | null; serial: string | null } | null;
};
type Form = Record<string, string | number | boolean | null>;

const awalForm = (): Form => ({
  dampak_ktd: "KEMATIAN_CEDERA_SERIUS", jenis_laporan: "AWAL", tanggal_kejadian: toInputDateTime(), tanggal_diketahui: toInputDateTime(), unit_id: null, lokasi_kejadian: "", kontak_telepon: "", kontak_email: "",
  kategori_alat: "ALKES", alat_id: null, implan_id: null, nama_produk: "", merek: "", tipe_model: "", kode_produk: "", no_lot_seri: "", tanggal_kedaluwarsa: "", no_izin_edar: "", aksesori_terkait: "", versi_ifu: "",
  status_pakai: "BARU", tindakan_alat: "DIISOLASI", pelaku_usaha_nama: "", pelaku_usaha_alamat: "", pelaku_usaha_kontak: "", pelaku_usaha_telepon: "", pelaku_usaha_email: "", tanggal_lapor_pelaku_usaha: "",
  kronologi: "", operator: "PERAWAT", operator_keterangan: "", lebih_satu_pengguna: null, jumlah_tes: "", pasien_id: null, jumlah_terdampak: 1, terdampak_jenis_kelamin: null, terdampak_umur: "", tindakan_pada_pasien: "", dampak_pasien: null,
});
const INVESTIGASI = ["penyebab_langsung", "akar_masalah", "faktor_kontributor", "rekomendasi"];
const bersihkan = (f: Form) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v === "" ? null : v]));

function IsianLaporan({ f, set, kelola, err = {} }: { f: Form; set: (k: string, v: unknown) => void; kelola: boolean; err?: Record<string, string> }) {
  const units = useUnitOptions();
  const { can } = useAuth();
  // Daftar inventaris alat hanya untuk pemegang izin alat (rute /alat/options dijaga alat.lihat).
  const bolehAlat = can("alat.lihat", "alat.kelola");
  const s = (k: string) => (f[k] == null ? "" : String(f[k]));
  return (
    <div className="space-y-5">
      <FormGrid cols={2}>
        <Field label="Dampak KTD" required className="sm:col-span-2"><Select value={s("dampak_ktd")} onChange={(e) => set("dampak_ktd", e.target.value)} options={opsiDari(DAMPAK)} /></Field>
        <Field label="Waktu kejadian" required error={err.tanggal_kejadian}><Input type="datetime-local" value={s("tanggal_kejadian").replace(" ", "T").slice(0, 16)} max={toInputDateTime()} onChange={(e) => set("tanggal_kejadian", e.target.value)} /></Field>
        <Field label="Waktu KTD diketahui" required error={err.tanggal_diketahui} hint="awal hitung tenggat lapor"><Input type="datetime-local" value={s("tanggal_diketahui").replace(" ", "T").slice(0, 16)} max={toInputDateTime()} onChange={(e) => set("tanggal_diketahui", e.target.value)} /></Field>
        <Field label="Unit"><Select value={s("unit_id")} onChange={(e) => set("unit_id", e.target.value ? Number(e.target.value) : null)} placeholder="—" options={(units.data ?? []).map((u) => ({ value: String(u.value), label: u.label }))} /></Field>
        <Field label="Lokasi kejadian"><Input value={s("lokasi_kejadian")} maxLength={150} onChange={(e) => set("lokasi_kejadian", e.target.value)} /></Field>
      </FormGrid>
      <p className="text-sm font-semibold">Alat kesehatan</p>
      <FormGrid cols={2}>
        <Field label="Kategori"><Select value={s("kategori_alat")} onChange={(e) => set("kategori_alat", e.target.value)} options={[{ value: "ALKES", label: "Alat kesehatan" }, { value: "IMPLAN", label: "Implan" }, { value: "DIV", label: "Diagnostik in vitro (DIV)" }]} /></Field>
        {bolehAlat && <Field label="Alat inventaris RS"><Combobox<number> endpoint="/alat/options" value={(f.alat_id as number) ?? null} onChange={(v, o) => { set("alat_id", v); if (o && !f.nama_produk) set("nama_produk", o.label); }} placeholder="Cari kode / nama alat" /></Field>}
        {f.kategori_alat === "IMPLAN" && <Field label="Data implan (registri implan)" className="sm:col-span-2"><Combobox<number> endpoint="/alat/vigilans/implan-opsi" minChars={2} value={(f.implan_id as number) ?? null} onChange={(v) => set("implan_id", v)} placeholder="Cari nama / lot / nomor seri / GTIN" /></Field>}
        <Field label="Nama produk" required error={err.nama_produk}><Input value={s("nama_produk")} maxLength={200} onChange={(e) => set("nama_produk", e.target.value)} /></Field>
        <Field label="Merek"><Input value={s("merek")} maxLength={100} onChange={(e) => set("merek", e.target.value)} /></Field>
        <Field label="Tipe / model"><Input value={s("tipe_model")} maxLength={100} onChange={(e) => set("tipe_model", e.target.value)} /></Field>
        <Field label="Kode produk (katalog)"><Input value={s("kode_produk")} maxLength={100} onChange={(e) => set("kode_produk", e.target.value)} /></Field>
        <Field label="No. lot / batch / seri"><Input value={s("no_lot_seri")} maxLength={100} onChange={(e) => set("no_lot_seri", e.target.value)} /></Field>
        <Field label="No. izin edar (AKD/AKL)" error={err.no_izin_edar}><Input value={s("no_izin_edar")} maxLength={60} onChange={(e) => set("no_izin_edar", e.target.value.toUpperCase())} /></Field>
        <Field label="Tanggal kedaluwarsa"><Input type="date" value={s("tanggal_kedaluwarsa")} onChange={(e) => set("tanggal_kedaluwarsa", e.target.value)} /></Field>
        <Field label="Status pakai"><Select value={s("status_pakai")} onChange={(e) => set("status_pakai", e.target.value)} options={opsiDari(PAKAI)} /></Field>
        <Field label="Tindakan terhadap alat"><Select value={s("tindakan_alat")} onChange={(e) => set("tindakan_alat", e.target.value || null)} placeholder="—" options={opsiDari(TINDAKAN_ALAT)} /></Field>
        <Field label="Aksesori terkait"><Input value={s("aksesori_terkait")} maxLength={255} onChange={(e) => set("aksesori_terkait", e.target.value)} /></Field>
      </FormGrid>
      <p className="text-sm font-semibold">Rincian kejadian & pasien</p>
      <FormGrid cols={2}>
        <Field label="Kronologi (apa yang salah dengan alat & dampaknya)" required error={err.kronologi} className="sm:col-span-2"><Textarea rows={3} value={s("kronologi")} maxLength={10000} onChange={(e) => set("kronologi", e.target.value)} /></Field>
        <Field label="Operator saat KTD"><Select value={s("operator")} onChange={(e) => set("operator", e.target.value || null)} placeholder="—" options={opsiDari(OPERATOR)} /></Field>
        <Field label="Lebih dari satu pengguna mengalami masalah?"><Select value={f.lebih_satu_pengguna == null ? "" : f.lebih_satu_pengguna ? "1" : "0"} onChange={(e) => set("lebih_satu_pengguna", e.target.value === "" ? null : e.target.value === "1")} placeholder="—" options={[{ value: "1", label: "Ya" }, { value: "0", label: "Tidak" }]} /></Field>
        {f.kategori_alat === "DIV" && <Field label="Jumlah tes (% tes) yang telah dilakukan"><Input value={s("jumlah_tes")} maxLength={100} onChange={(e) => set("jumlah_tes", e.target.value)} /></Field>}
        <Field label="Pasien terdampak (bila ada)"><Combobox<number> endpoint="/pasien/options" minChars={2} value={(f.pasien_id as number) ?? null} onChange={(v) => set("pasien_id", v)} placeholder="Cari nama / No. RM" /></Field>
        <Field label="Jumlah terdampak"><AngkaInput bulat value={(f.jumlah_terdampak as number) ?? ""} onChange={(v) => set("jumlah_terdampak", v === "" ? null : v)} /></Field>
        <Field label="Dampak pada pasien/pengguna"><Select value={s("dampak_pasien")} onChange={(e) => set("dampak_pasien", e.target.value || null)} placeholder="—" options={opsiDari(DAMPAK_PASIEN)} /></Field>
        <Field label="Tindakan pada pasien" className="sm:col-span-2"><Input value={s("tindakan_pada_pasien")} maxLength={500} onChange={(e) => set("tindakan_pada_pasien", e.target.value)} /></Field>
      </FormGrid>
      {kelola && (
        <>
          <p className="text-sm font-semibold">Pelaku usaha (pemilik produk / distributor)</p>
          <FormGrid cols={2}>
            <Field label="Nama pelaku usaha"><Input value={s("pelaku_usaha_nama")} maxLength={150} onChange={(e) => set("pelaku_usaha_nama", e.target.value)} /></Field>
            <Field label="Kontak"><Input value={s("pelaku_usaha_kontak")} maxLength={150} onChange={(e) => set("pelaku_usaha_kontak", e.target.value)} /></Field>
            <Field label="Telepon"><Input value={s("pelaku_usaha_telepon")} maxLength={20} onChange={(e) => set("pelaku_usaha_telepon", e.target.value)} /></Field>
            <Field label="Email"><Input value={s("pelaku_usaha_email")} maxLength={120} onChange={(e) => set("pelaku_usaha_email", e.target.value)} /></Field>
            <Field label="Alamat" className="sm:col-span-2"><Input value={s("pelaku_usaha_alamat")} maxLength={255} onChange={(e) => set("pelaku_usaha_alamat", e.target.value)} /></Field>
            <Field label="Tanggal dilaporkan ke pelaku usaha"><Input type="date" value={s("tanggal_lapor_pelaku_usaha")} max={toInputDate()} onChange={(e) => set("tanggal_lapor_pelaku_usaha", e.target.value)} /></Field>
          </FormGrid>
          <p className="text-sm font-semibold">Hasil investigasi fasyankes</p>
          <FormGrid cols={2}>
            {[["penyebab_langsung", "Penyebab langsung"], ["akar_masalah", "Akar masalah"], ["faktor_kontributor", "Faktor kontributor"], ["rekomendasi", "Rekomendasi & rencana tindakan"]].map(([k, l]) => (
              <Field key={k} label={l}><Textarea rows={2} maxLength={5000} value={s(k)} onChange={(e) => set(k, e.target.value)} /></Field>
            ))}
          </FormGrid>
        </>
      )}
    </div>
  );
}

function DetailDrawer({ id, onClose, kelola, userId }: { id: number | null; onClose: () => void; kelola: boolean; userId?: number }) {
  const { data: v, isLoading, error, refetch } = useQuery({ queryKey: [K, "detail", id], queryFn: () => api.get<Vig>(`/alat/vigilans/${id}`), enabled: Boolean(id) });
  const aksi = useAksi(K);
  const [f, setF] = useState<Form | null>(null);
  const [st, setSt] = useState<{ status: string; no_ewatch: string; alasan: string } | null>(null);
  const [prev, setPrev] = useState<string | null>(null);
  const kunci = v ? `${v.id}:${String(v.updated_at)}` : null;
  if (kunci !== prev) {
    setPrev(kunci);
    if (v) {
      const base = awalForm();
      setF(Object.fromEntries([...Object.keys(base), ...INVESTIGASI].map((k) => [k, (v[k] as string | number | null) ?? (k in base ? null : "")])) as Form);
    } else setF(null);
  }
  const bolehUbah = Boolean(v && (kelola || (v.pelapor_id === userId && v.status === "DILAPORKAN")) && !["DIKIRIM", "SELESAI"].includes(v.status));
  const simpan = async () => {
    if (!f) return;
    try {
      const body = bersihkan(f);
      if (!kelola) for (const k of INVESTIGASI) delete body[k];
      await aksi.mutateAsync({ method: "patch", path: `/alat/vigilans/${id}`, body });
      toast.success("Tersimpan");
    } catch (e) {
      toastGagal(e);
    }
  };
  const ubahStatus = async () => {
    if (!st) return;
    if (st.status === "DIKIRIM" && !st.no_ewatch.trim()) return toast.error("Isi nomor laporan e-Watch");
    if (st.status === "BUKAN_KTD" && st.alasan.trim().length < 5) return toast.error("Isi alasan (min. 5 karakter)");
    try {
      await aksi.mutateAsync({ path: `/alat/vigilans/${id}/status`, body: { status: st.status, no_ewatch: st.no_ewatch || null, alasan: st.alasan || null } });
      toast.success("Status diperbarui");
      setSt(null);
    } catch (e) {
      toastGagal(e);
    }
  };
  const lanjut: Record<string, string[]> = { DILAPORKAN: ["INVESTIGASI", "BUKAN_KTD"], INVESTIGASI: ["SIAP_KIRIM", "BUKAN_KTD"], SIAP_KIRIM: ["DIKIRIM", "INVESTIGASI"], DIKIRIM: ["SELESAI"], BUKAN_KTD: ["INVESTIGASI"], SELESAI: [] };
  return (
    <Drawer open={id !== null} onOpenChange={(o) => !o && onClose()} width="max-w-4xl" title={v ? `KTD alkes ${v.no_laporan}` : "KTD alkes"} description={v?.tenggat_label}>
      {isLoading ? <Skeleton className="h-64" /> : error || !v ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={v.status} map={STATUS_VIG} />
            <span className="text-sm text-muted">Tenggat lapor e-Watch {tanggalJam(v.batas_lapor_at)}</span>
            {v.sisa_menit != null && <Badge tone={v.sisa_menit < 0 ? "danger" : v.sisa_menit < 24 * 60 ? "warning" : "info"}>{teksSisaMenit(v.sisa_menit)}</Badge>}
            {v.tepat_waktu != null && <Badge tone={v.tepat_waktu ? "success" : "danger"}>{v.tepat_waktu ? "Dilaporkan tepat waktu" : "Terlambat"}</Badge>}
            {v.no_ewatch && <Badge tone="success">e-Watch {v.no_ewatch}</Badge>}
            <Button className="ml-auto" size="sm" variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/ktd-alkes/${v.id}`, "_blank", "noopener")}>Formulir Lampiran 3</Button>
          </div>
          <DescList items={[
            { label: "Pelapor", value: v.pelapor_nama ?? "-" },
            { label: "Alat inventaris", value: v.alat_kode ? `${v.alat_kode} — ${v.alat_nama}` : "-" },
            ...(v.implan ? [{ label: "Implan", value: `${v.implan.nama}${v.implan.lot ? ` · lot ${v.implan.lot}` : ""}${v.implan.serial ? ` · SN ${v.implan.serial}` : ""}` }] : []),
            ...(v.pasien_nama ? [{ label: "Pasien", value: `${v.pasien_nama} (RM ${v.no_rm})` }] : []),
          ]} />
          {kelola && lanjut[v.status]?.length > 0 && (
            <Card>
              <CardHeader title="Alur laporan" description="DILAPORKAN → INVESTIGASI → SIAP KIRIM (data Lampiran 3 lengkap) → DIKIRIM (nomor e-Watch) → SELESAI" />
              <div className="flex flex-wrap gap-2">
                {lanjut[v.status].map((s) => <Button key={s} variant={s === "BUKAN_KTD" ? "danger-ghost" : "outline"} onClick={() => setSt({ status: s, no_ewatch: "", alasan: "" })}>{STATUS_VIG[s].label}</Button>)}
              </div>
            </Card>
          )}
          {f && bolehUbah ? (
            <Card>
              <IsianLaporan f={f} set={(k, x) => setF((p) => (p ? { ...p, [k]: x as string } : p))} kelola={kelola} />
              <div className="mt-4 flex justify-end"><Button icon={<Save />} loading={aksi.isPending} onClick={simpan}>Simpan perubahan</Button></div>
            </Card>
          ) : (
            <Alert tone="info">{["DIKIRIM", "SELESAI"].includes(v.status) ? "Laporan sudah dikirim ke e-Watch — tindak lanjut/akhir dibuat sebagai laporan baru (jenis laporan Tindak lanjut/Akhir)." : "Laporan sedang ditangani tim IPSRS/komite."} Kronologi: {v.kronologi}</Alert>
          )}
          <LampiranPanel entitas="alat_vigilans" entitasId={v.id} title="Foto alat, label & dokumen pendukung" canUpload={bolehUbah} accept="image/*,application/pdf" />
        </div>
      )}
      <Modal open={Boolean(st)} onOpenChange={(o) => !o && setSt(null)} title={st ? `Ubah status: ${STATUS_VIG[st.status].label}` : ""} footer={<><Button variant="ghost" onClick={() => setSt(null)}>Batal</Button><Button loading={aksi.isPending} onClick={ubahStatus}>Simpan</Button></>}>
        {st?.status === "DIKIRIM" && <Field label="Nomor laporan e-Watch Alkes" required><Input value={st.no_ewatch} maxLength={60} onChange={(e) => setSt({ ...st, no_ewatch: e.target.value })} /></Field>}
        {st?.status === "BUKAN_KTD" && <Field label="Alasan bukan KTD wajib lapor" required><Textarea rows={2} value={st.alasan} maxLength={255} onChange={(e) => setSt({ ...st, alasan: e.target.value })} /></Field>}
        {st && !["DIKIRIM", "BUKAN_KTD"].includes(st.status) && <p className="text-sm">Lanjutkan ke status {STATUS_VIG[st.status].label}?</p>}
      </Modal>
    </Drawer>
  );
}

export function VigilansPage() {
  const { can, user } = useAuth();
  const kelola = can("vigilans_alkes.kelola");
  const [f, setF] = useUrlState({ status: "DILAPORKAN,INVESTIGASI,SIAP_KIRIM", q: "", page: "1" });
  const list = useQuery({ queryKey: [K, "list", f], queryFn: ({ signal }) => api.list<Vig>("/alat/vigilans", { status: f.status || undefined, q: f.q || undefined, page: Number(f.page) || 1 }, signal), placeholderData: keepPreviousData });
  const aksi = useAksi(K);
  const [id, setId] = useState<number | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [errLapor, setErrLapor] = useState<Record<string, string>>({});
  const [ekspor, setEkspor] = useState(rentangAwal);
  const lapor = async () => {
    if (!form) return;
    // Semua kolom diperiksa sekaligus → pesan di bawah tiap kolom (bukan satu toast per kesalahan).
    const salah: Record<string, string> = {};
    if (!form.tanggal_kejadian) salah.tanggal_kejadian = "Waktu kejadian wajib diisi";
    if (!form.tanggal_diketahui) salah.tanggal_diketahui = "Waktu KTD diketahui wajib diisi";
    else if (String(form.tanggal_diketahui) < String(form.tanggal_kejadian)) salah.tanggal_diketahui = "Waktu diketahui tidak boleh sebelum waktu kejadian";
    if (!String(form.nama_produk ?? "").trim()) salah.nama_produk = "Nama produk wajib diisi";
    if (String(form.kronologi ?? "").trim().length < 20) salah.kronologi = "Kronologi minimal 20 karakter (apa yang salah dengan alat & dampaknya)";
    setErrLapor(salah);
    if (Object.keys(salah).length) return toast.error("Lengkapi isian yang ditandai");
    try {
      const body = bersihkan(form);
      if (!kelola) for (const k of INVESTIGASI) delete body[k];
      const v = (await aksi.mutateAsync({ path: "/alat/vigilans", body })) as Vig;
      setErrLapor({});
      toast.success(`Laporan ${v.no_laporan} terkirim ke tim IPSRS/komite`);
      setForm(null);
      setId(v.id);
    } catch (e) {
      toastGagal(e, { setFields: setErrLapor });
    }
  };
  const unduh = async () => {
    try {
      const rows = await api.get<Record<string, unknown>[]>("/alat/vigilans/ekspor", ekspor);
      const kolom = rows.length ? Object.keys(rows[0]) : ["no_laporan"];
      await exportExcel({ filename: `ktd-alkes-ewatch-${ekspor.dari}-${ekspor.sampai}`, sheets: [{ name: "KTD Alkes", title: "LAPORAN KTD ALAT KESEHATAN (format Lampiran 3 Juknis KTD — input e-Watch Alkes)", subtitle: `${tanggal(ekspor.dari)} s.d. ${tanggal(ekspor.sampai)}`, columns: kolom.map((k) => ({ header: k, key: k, width: Math.min(40, Math.max(12, k.length)) })), rows, tanpaTotal: true }] });
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <div className="space-y-6">
      <PageHeader title="Vigilans Alat Kesehatan (KTD)" description="Laporan kejadian tidak diinginkan terkait alat kesehatan/implan dari unit & IPSRS, investigasi, dan pelaporan ke e-Watch Alkes (Permenkes 5/2026 Ps. 104; Juknis KTD Alkes Farmalkes)." />
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <Field label="Status" className="w-56"><Select value={f.status} onChange={(e) => setF({ status: e.target.value, page: "1" })} options={[{ value: "DILAPORKAN,INVESTIGASI,SIAP_KIRIM", label: "Belum dikirim e-Watch" }, ...Object.entries(STATUS_VIG).map(([value, x]) => ({ value, label: x.label })), { value: "", label: "Semua" }]} /></Field>
          <Field label="Cari" className="w-56"><Input value={f.q} maxLength={60} placeholder="No. / produk / lot" onChange={(e) => setF({ q: e.target.value, page: "1" })} /></Field>
          <Button className="ml-auto" icon={<Plus />} onClick={() => { setErrLapor({}); setForm(awalForm()); }}>Lapor KTD alkes</Button>
        </div>
        <DataTable
          columns={[
            { key: "n", header: "No.", cell: (v: Vig) => <span className="font-mono text-[13px] font-semibold">{v.no_laporan}</span> },
            { key: "p", header: "Produk", cell: (v) => <div><p className="font-semibold">{v.nama_produk}</p><p className="text-xs text-muted">{[v.merek, v.unit_nama].filter(Boolean).join(" · ")}</p></div> },
            { key: "d", header: "Dampak", cell: (v) => DAMPAK[v.dampak_ktd]?.split(" (")[0], hideOnMobile: true },
            { key: "t", header: "Tenggat", cell: (v) => (v.sisa_menit != null ? <Badge tone={v.sisa_menit < 0 ? "danger" : v.sisa_menit < 1440 ? "warning" : "info"}>{teksSisaMenit(v.sisa_menit)}</Badge> : v.tepat_waktu != null ? <Badge tone={v.tepat_waktu ? "success" : "danger"}>{v.tepat_waktu ? "Tepat waktu" : "Terlambat"}</Badge> : "-") },
            { key: "s", header: "Status", cell: (v) => <StatusBadge status={v.status} map={STATUS_VIG} /> },
          ]}
          rows={list.data?.data}
          rowKey={(v) => v.id}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={() => list.refetch()}
          onRowClick={(v) => setId(v.id)}
          empty={<EmptyState icon={<ShieldAlert />} title="Tidak ada laporan KTD alkes" description={can("vigilans_alkes.lihat", "vigilans_alkes.kelola") ? undefined : "Hanya laporan yang Anda buat yang tampil."} />}
        />
        <Pagination meta={list.data?.meta} onPageChange={(p) => setF({ page: String(p) })} className="p-4" />
      </Card>
      {kelola && (
        <Card>
          <CardHeader title="Ekspor format e-Watch Alkes" description="Satu baris per laporan, kolom mengikuti Lampiran 3 Juknis Tata Cara Pelaporan KTD Alkes (tanpa identitas pasien). e-Watch tidak menyediakan API impor — data diinput petugas di e-watch-alkes.kemkes.go.id." />
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Kejadian dari" className="w-44"><Input type="date" value={ekspor.dari} max={ekspor.sampai} onChange={(e) => setEkspor({ ...ekspor, dari: e.target.value })} /></Field>
            <Field label="Sampai" className="w-44"><Input type="date" value={ekspor.sampai} min={ekspor.dari} onChange={(e) => setEkspor({ ...ekspor, sampai: e.target.value })} /></Field>
            <Button variant="outline" icon={<Download />} onClick={unduh}>Unduh Excel</Button>
          </div>
        </Card>
      )}
      <DetailDrawer id={id} onClose={() => setId(null)} kelola={kelola} userId={user?.id} />
      <Modal onSubmit={lapor} open={Boolean(form)} onOpenChange={(o) => !o && setForm(null)} size="xl" title="Laporan KTD alat kesehatan" description="Laporkan bila KTD berhubungan dengan alat & berakibat/berpotensi kematian atau cedera serius. Bila ragu, tetap laporkan." footer={<><Button variant="ghost" onClick={() => setForm(null)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Kirim laporan</Button></>}>
        {form && <IsianLaporan f={form} set={(k, x) => setForm((p) => (p ? { ...p, [k]: x as string } : p))} kelola={kelola} err={errLapor} />}
      </Modal>
    </div>
  );
}
