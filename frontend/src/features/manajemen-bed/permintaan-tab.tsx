"use client";

/**
 * DAFTAR TUNGGU / PERMINTAAN BED.
 *   MENUNGGU → (alokasi) DIALOKASIKAN [bed DIPESAN] → (admisi RI) SELESAI | BATAL
 * Alokasi memeriksa kesesuaian bed × pasien (jenis kelamin, usia, isolasi — Perpres 59/2024
 * Ps. 46A); ketidaksesuaian hanya bisa dilewati dengan sengaja (abaikan_kesesuaian).
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { BedDouble, CircleSlash, ExternalLink, Plus, ShieldAlert, TriangleAlert, Unlink, UserRoundPlus } from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { jenisKelamin, tanggal, tanggalJam } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { useSocketEvent } from "@/hooks/use-socket";
import type { Pasien } from "@/lib/types";
import { Card, DescList } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Select, Switch, Textarea } from "@/components/ui/input";
import { TanggalInput } from "@/components/ui/standar-input";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { PasienPicker } from "@/features/rawat-inap/pasien-picker";
import { AdmitDialog } from "@/features/rawat-inap/admit-dialog";
import { useTahanBed } from "@/features/rawat-inap/api";
import {
  LABEL_ISOLASI,
  LABEL_SUMBER,
  PRIORITAS,
  STATUS_PERMINTAAN,
  durasiMenit,
  useBedAction,
  usePermintaan,
  usePermintaanList,
  useTempatTidur,
  type JenisIsolasi,
  type Permintaan,
  type PermintaanInput,
  type Prioritas,
  type SumberPermintaan,
  type UnitOkupansi,
} from "./api";
import { FilterBar, PasienCell, UnitSelect } from "./shared";

const FILTER_STATUS = [
  { value: "AKTIF", label: "Aktif (menunggu & dipesan)" },
  { value: "MENUNGGU", label: "Menunggu bed" },
  { value: "DIALOKASIKAN", label: "Bed dipesan" },
  { value: "SELESAI", label: "Sudah masuk (30 hari)" },
  { value: "BATAL", label: "Batal (30 hari)" },
];
const aktif = (p: Pick<Permintaan, "status">) => p.status === "MENUNGGU" || p.status === "DIALOKASIKAN";

// =============================================================================
// PERMINTAAN BARU
// =============================================================================
type KunjunganAktif = { id: number; no_registrasi: string; jenis: "RJ" | "IGD" | "RI"; unit_nama: string; status: string; waktu_daftar: string };

function PermintaanBaru({ open, onOpenChange, units, onDibuat }: { open: boolean; onOpenChange: (o: boolean) => void; units: UnitOkupansi[] | undefined; onDibuat: (id: number) => void }) {
  const { can } = useAuth();
  const action = useBedAction();
  const [pasien, setPasien] = useState<Pasien | null>(null);
  const [f, setF] = useState({
    kunjungan_asal_id: "",
    sumber: "" as SumberPermintaan | "",
    prioritas: "SEGERA" as Prioritas,
    unit_tujuan_id: "",
    kelas_id: null as number | null,
    dokter_id: null as number | null,
    butuh_isolasi: false,
    jenis_isolasi: "" as JenisIsolasi | "",
    indikasi: "",
    rencana_masuk: "",
    catatan: "",
  });
  const [err, setErr] = useState<Record<string, string>>({});
  // Kunjungan aktif pasien (IGD/RJ) yang mengorder rawat inap — butuh izin baca kunjungan.
  const bolehLihatKunjungan = can("pendaftaran.lihat", "rawat_jalan.lihat", "igd.lihat", "rawat_inap.lihat", "rme.lihat", "kasir.lihat");
  const kunj = useQuery({
    queryKey: ["bed", "kunjungan-aktif", pasien?.id],
    queryFn: ({ signal }) => api.get<KunjunganAktif[]>("/kunjungan", { pasien_id: pasien!.id, aktif: true, limit: 20 }, signal),
    enabled: Boolean(open && pasien && bolehLihatKunjungan),
  });
  const pilihanAsal = (kunj.data ?? []).filter((k) => k.jenis !== "RI" || f.sumber === "PINDAH_RUANG");

  const tutup = () => {
    onOpenChange(false);
    setPasien(null);
    setErr({});
    setF((x) => ({ ...x, kunjungan_asal_id: "", indikasi: "", catatan: "", rencana_masuk: "" }));
  };

  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!pasien) e.pasien_id = "Pilih pasien";
    if (!f.indikasi.trim()) e.indikasi = "Indikasi rawat inap / diagnosis kerja wajib diisi";
    if (f.butuh_isolasi && !f.jenis_isolasi) e.jenis_isolasi = "Jenis isolasi wajib dipilih";
    if (f.prioritas === "ELEKTIF" && !f.rencana_masuk) e.rencana_masuk = "Rencana tanggal masuk wajib untuk admisi elektif";
    if (f.rencana_masuk && !/^\d{4}-\d{2}-\d{2}$/.test(f.rencana_masuk)) e.rencana_masuk = "Tanggal tidak lengkap (HH/BB/TTTT)";
    setErr(e);
    if (Object.keys(e).length) return;
    const body: PermintaanInput = {
      pasien_id: pasien!.id,
      kunjungan_asal_id: f.kunjungan_asal_id ? Number(f.kunjungan_asal_id) : null,
      sumber: f.sumber || null,
      prioritas: f.prioritas,
      unit_tujuan_id: f.unit_tujuan_id ? Number(f.unit_tujuan_id) : null,
      kelas_id: f.kelas_id,
      dokter_id: f.dokter_id,
      butuh_isolasi: f.butuh_isolasi,
      jenis_isolasi: f.butuh_isolasi ? (f.jenis_isolasi as JenisIsolasi) : null,
      indikasi: f.indikasi.trim(),
      rencana_masuk: f.rencana_masuk || null,
      catatan: f.catatan.trim() || null,
    };
    if (!body.sumber) delete body.sumber;
    try {
      const p = (await action.mutateAsync({ path: "/bed/permintaan", body })) as Permintaan;
      toast.success(`Permintaan ${p.no_permintaan} masuk daftar tunggu`);
      tutup();
      onDibuat(p.id);
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(true) : tutup())}
      size="lg"
      title={
        <span className="flex items-center gap-2">
          <UserRoundPlus className="size-5 text-primary-600" /> Permintaan Bed
        </span>
      }
      description="Masukkan pasien ke daftar tunggu rawat inap. Bed dialokasikan oleh petugas admisi/kepala ruang."
      onSubmit={simpan}
      footer={
        <>
          <Button variant="ghost" onClick={tutup}>
            Batal
          </Button>
          <Button type="submit" loading={action.isPending} icon={<Plus />}>
            Simpan Permintaan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Pasien" required error={err.pasien_id}>
          <PasienPicker
            value={pasien}
            onChange={(p) => {
              setPasien(p);
              setF((x) => ({ ...x, kunjungan_asal_id: "" }));
            }}
            invalid={!!err.pasien_id}
          />
        </Field>
        {pasien?.alergi && (
          <Alert tone="danger" title="Riwayat alergi">
            {pasien.alergi}
          </Alert>
        )}
        <FormGrid cols={2}>
          <Field label="Prioritas" required error={err.prioritas} hint={PRIORITAS[f.prioritas].keterangan}>
            <Select value={f.prioritas} onChange={(e) => setF({ ...f, prioritas: e.target.value as Prioritas })} options={Object.entries(PRIORITAS).map(([value, v]) => ({ value, label: v.label }))} />
          </Field>
          <Field label="Sumber permintaan" error={err.sumber} hint="Kosongkan: ditentukan dari kunjungan asal (IGD/Rawat Jalan) atau Elektif">
            <Select value={f.sumber} onChange={(e) => setF({ ...f, sumber: e.target.value as SumberPermintaan | "" })} placeholder="Otomatis" options={Object.entries(LABEL_SUMBER).map(([value, label]) => ({ value, label }))} />
          </Field>
          {pasien && bolehLihatKunjungan && (
            <Field label="Kunjungan asal" error={err.kunjungan_asal_id} hint={kunj.isLoading ? "Memuat kunjungan aktif..." : pilihanAsal.length ? "Kunjungan IGD/RJ yang mengorder rawat inap" : "Tidak ada kunjungan aktif"}>
              <Select
                value={f.kunjungan_asal_id}
                onChange={(e) => setF({ ...f, kunjungan_asal_id: e.target.value })}
                placeholder="— Tanpa kunjungan asal —"
                options={pilihanAsal.map((k) => ({ value: String(k.id), label: `${k.no_registrasi} · ${k.jenis} · ${k.unit_nama}` }))}
              />
            </Field>
          )}
          <Field label="Rencana tanggal masuk" required={f.prioritas === "ELEKTIF"} error={err.rencana_masuk}>
            <TanggalInput value={f.rencana_masuk} onChange={(v) => setF({ ...f, rencana_masuk: v })} invalid={!!err.rencana_masuk} />
          </Field>
          <Field label="Ruang tujuan" error={err.unit_tujuan_id} hint="Kosongkan bila ruang mana pun">
            <UnitSelect units={units} value={f.unit_tujuan_id} onChange={(v) => setF({ ...f, unit_tujuan_id: v })} placeholder="— Ruang mana pun —" />
          </Field>
          <Field label="Kelas yang diminta" error={err.kelas_id}>
            <Combobox<number> endpoint="/master/kelas/options" value={f.kelas_id} onChange={(v) => setF({ ...f, kelas_id: v })} placeholder="Opsional" invalid={!!err.kelas_id} />
          </Field>
          <Field label="DPJP rencana" error={err.dokter_id} hint="Kosongkan: DPJP kunjungan asal">
            <Combobox<number>
              endpoint="/master/nakes/options"
              params={{ profesi: ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"] }}
              value={f.dokter_id}
              onChange={(v) => setF({ ...f, dokter_id: v })}
              placeholder="Opsional"
              invalid={!!err.dokter_id}
            />
          </Field>
          <div className="flex flex-col gap-3 sm:col-span-2 sm:flex-row sm:items-end">
            <div className="pb-2">
              <Switch checked={f.butuh_isolasi} onChange={(v) => setF({ ...f, butuh_isolasi: v, jenis_isolasi: v ? f.jenis_isolasi : "" })} label="Butuh kamar isolasi" />
            </div>
            {f.butuh_isolasi && (
              <Field label="Jenis isolasi" required error={err.jenis_isolasi} className="flex-1">
                <Select
                  value={f.jenis_isolasi}
                  onChange={(e) => setF({ ...f, jenis_isolasi: e.target.value as JenisIsolasi | "" })}
                  placeholder="— Pilih —"
                  invalid={!!err.jenis_isolasi}
                  options={Object.entries(LABEL_ISOLASI).map(([value, label]) => ({ value, label }))}
                />
              </Field>
            )}
          </div>
        </FormGrid>
        <Field label="Indikasi rawat inap / diagnosis kerja" required error={err.indikasi}>
          <Textarea rows={2} maxLength={500} value={f.indikasi} onChange={(e) => setF({ ...f, indikasi: e.target.value })} invalid={!!err.indikasi} />
        </Field>
        <Field label="Catatan" error={err.catatan}>
          <Textarea rows={2} maxLength={500} value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} placeholder="Mis. kebutuhan alat, pendamping, preferensi kamar" />
        </Field>
      </div>
    </Modal>
  );
}

// =============================================================================
// ALOKASI (PESAN) BED
// =============================================================================
const PERUNTUKAN_JK = { L: "Laki-laki", P: "Perempuan", CAMPUR: "Campur" } as const;
const PERUNTUKAN_USIA = { DEWASA: "Dewasa", ANAK: "Anak", BAYI: "Bayi", CAMPUR: "Semua usia" } as const;

function AlokasiDialog({ p, onClose }: { p: Permintaan; onClose: () => void }) {
  const action = useBedAction();
  const { user } = useAuth();
  // Bed yang dipilih ditahan sementara (petugas lain melihat "sedang dipilih"); dilepas saat dialog ditutup.
  const tahan = useTahanBed("ALOKASI");
  const [unit, setUnit] = useState(p.unit_tujuan_id ? String(p.unit_tujuan_id) : "");
  const [bedId, setBedId] = useState<number | null>(null);
  const [abaikan, setAbaikan] = useState(false);
  const [masalahServer, setMasalahServer] = useState<string[] | null>(null);
  const bedQ = useTempatTidur({ status: "KOSONG", permintaan_id: p.id });
  // Tahanan bed dari petugas lain → muat ulang daftar (perubahan status bed sudah ditangani halaman induk).
  useSocketEvent("bed:papan", "bed:tahan", () => void bedQ.refetch());
  const ditahanLain = (b: { ditahan_pengguna_id?: number | null }) => Boolean(b.ditahan_pengguna_id && Number(b.ditahan_pengguna_id) !== Number(user?.id));
  const semua = bedQ.data;
  const unitList = useMemo(() => [...new Map((semua ?? []).map((b) => [b.unit_id, b.unit_nama])).entries()], [semua]);
  const beds = (semua ?? []).filter((b) => !unit || String(b.unit_id) === unit);
  // Bed sesuai dulu, lalu yang kelasnya cocok.
  const urut = [...beds].sort((a, b) => (a.masalah?.length ?? 0) - (b.masalah?.length ?? 0) || Number(b.sesuai_kelas) - Number(a.sesuai_kelas));
  const bed = beds.find((b) => b.id === bedId) ?? null;
  const masalah = masalahServer ?? bed?.masalah ?? [];

  const simpan = async () => {
    if (!bed) return toast.error("Pilih bed yang akan dipesan");
    if (masalah.length && !abaikan) return toast.error("Bed tidak sesuai — centang konfirmasi bila tetap dialokasikan");
    try {
      await action.mutateAsync({ path: `/bed/permintaan/${p.id}/alokasi`, body: { tempat_tidur_id: bed.id, abaikan_kesesuaian: abaikan } });
      toast.success(`${bed.kamar_nama} — ${bed.kode} dipesan untuk ${p.pasien_nama}`);
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.code === "BED_TIDAK_SESUAI") {
        const daftar = (e.fields as unknown as { masalah?: string[] } | undefined)?.masalah;
        setMasalahServer(Array.isArray(daftar) ? daftar : [e.message]);
        toast.error(e.message);
      } else toastGagal(e);
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={
        <span className="flex items-center gap-2">
          <BedDouble className="size-5 text-primary-600" /> {p.tempat_tidur_id ? "Ganti Bed Pesanan" : "Alokasikan Bed"}
        </span>
      }
      description={`${p.no_permintaan} · ${p.pasien_nama} (${jenisKelamin(p.jenis_kelamin)}${p.umur_tahun != null ? `, ${p.umur_tahun} th` : ""})${p.butuh_isolasi ? ` · butuh isolasi ${p.jenis_isolasi ? LABEL_ISOLASI[p.jenis_isolasi].toLowerCase() : ""}` : ""}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button loading={action.isPending} disabled={!bed || (masalah.length > 0 && !abaikan)} onClick={simpan} icon={<BedDouble />}>
            Pesan Bed
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Ruang">
          <Select
            value={unit}
            onChange={(e) => {
              setUnit(e.target.value);
              setBedId(null);
              setMasalahServer(null);
              setAbaikan(false);
            }}
            placeholder="Semua ruang"
            options={unitList.map(([value, label]) => ({ value: String(value), label }))}
          />
        </Field>
        {p.bed_nama && <Alert tone="info">Bed yang dipesan saat ini: {p.bed_nama}. Memesan bed lain otomatis melepas pesanan ini.</Alert>}
        {bedQ.error ? (
          <ErrorState message={errorMessage(bedQ.error)} onRetry={() => bedQ.refetch()} error={bedQ.error} />
        ) : bedQ.isLoading ? (
          <Spinner />
        ) : !urut.length ? (
          <EmptyState icon={<BedDouble />} title="Tidak ada bed siap" description="Semua bed di ruang ini terisi, dipesan, atau belum selesai dibersihkan." />
        ) : (
          <div role="radiogroup" aria-label="Pilih bed" className="grid max-h-[46vh] grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
            {urut.map((b) => {
              const tidakSesuai = (b.masalah?.length ?? 0) > 0;
              const dipilih = b.id === bedId;
              const terkunci = ditahanLain(b) && !dipilih;
              return (
                <button
                  key={b.id}
                  type="button"
                  role="radio"
                  aria-checked={dipilih}
                  disabled={terkunci}
                  title={terkunci ? `Sedang dipilih ${b.ditahan_oleh ?? "petugas lain"}` : undefined}
                  onClick={async () => {
                    setBedId(b.id);
                    setMasalahServer(null);
                    setAbaikan(false);
                    if (!(await tahan.pilih(b.id))) {
                      setBedId(null);
                      void bedQ.refetch();
                    }
                  }}
                  className={cn(
                    "rounded-xl border-2 p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                    dipilih ? "border-primary-600 bg-primary-soft" : tidakSesuai ? "border-warning/40 hover:border-warning" : "border-border hover:border-primary-300",
                  )}
                >
                  <p className="flex items-center gap-2 font-bold">
                    {b.kamar_nama} — {b.kode}
                    {b.is_isolasi && <Badge tone="danger">Isolasi{b.jenis_isolasi ? ` ${LABEL_ISOLASI[b.jenis_isolasi].split(" ")[0].toLowerCase()}` : ""}</Badge>}
                  </p>
                  <p className="text-xs text-muted">
                    {b.unit_nama} · {b.kelas_nama} · {PERUNTUKAN_JK[b.peruntukan_jk]} · {PERUNTUKAN_USIA[b.peruntukan_usia]}
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {tidakSesuai ? (
                      b.masalah!.map((m) => (
                        <Badge key={m} tone="warning">
                          {m}
                        </Badge>
                      ))
                    ) : (
                      <Badge tone="success">Sesuai</Badge>
                    )}
                    {b.sesuai_kelas === false && <Badge tone="neutral">Kelas berbeda dari permintaan</Badge>}
                    {b.sesuai_unit === false && <Badge tone="neutral">Bukan ruang tujuan</Badge>}
                    {terkunci && <Badge tone="danger">Sedang dipilih {b.ditahan_oleh ?? "petugas lain"}</Badge>}
                  </div>
                </button>
              );
            })}
          </div>
        )}
        {tahan.galat && <Alert tone="danger">{tahan.galat}</Alert>}
        {bed && masalah.length > 0 && (
          <Alert tone="warning" title="Bed tidak sesuai pembagian ruang">
            <ul className="list-disc pl-4">
              {masalah.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
            <Checkbox className="mt-2" checked={abaikan} onChange={(e) => setAbaikan(e.target.checked)} label="Tetap alokasikan (keputusan klinis/kepala ruang — tercatat di jejak audit)" />
          </Alert>
        )}
      </div>
    </Modal>
  );
}

// =============================================================================
// DETAIL
// =============================================================================
function PermintaanDrawer({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const action = useBedAction();
  const { data: p, isLoading, error, refetch } = usePermintaan(id);
  const [alokasi, setAlokasi] = useState(false);
  const [admit, setAdmit] = useState(false);
  const minta = can("bed.permintaan", "rawat_inap.kelola_bed");
  const bolehAdmisi = can("rawat_inap.kelola_bed", "pendaftaran.tambah");
  const bukaRme = can("rme.lihat", "rme.tulis");

  const lepas = async () => {
    if (!p) return;
    if (!(await confirm({ title: "Lepas bed pesanan?", description: `${p.bed_nama} kembali kosong dan permintaan kembali ke antrean.`, confirmText: "Lepas" }))) return;
    try {
      await action.mutateAsync({ path: `/bed/permintaan/${p.id}/lepas` });
      toast.success("Pesanan bed dilepas");
    } catch (e) {
      toastGagal(e);
    }
  };
  const batal = async () => {
    if (!p) return;
    const r = await confirm({ title: `Batalkan ${p.no_permintaan}?`, description: p.bed_nama ? `Bed pesanan ${p.bed_nama} ikut dilepas.` : undefined, tone: "danger", reason: true, reasonLabel: "Alasan pembatalan", confirmText: "Batalkan permintaan" });
    if (!r || r === true) return;
    try {
      await action.mutateAsync({ path: `/bed/permintaan/${p.id}/batal`, body: { alasan: r.reason } });
      toast.success("Permintaan dibatalkan");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <>
      <Drawer
        open={id != null}
        onOpenChange={(o) => !o && onClose()}
        title={p ? `Permintaan ${p.no_permintaan}` : "Permintaan bed"}
        description={p ? `Diminta ${tanggalJam(p.diminta_at)} · menunggu ${durasiMenit(p.menit_tunggu)}` : undefined}
        footer={
          p && aktif(p) ? (
            <>
              {minta && (
                <Button variant="danger-ghost" icon={<CircleSlash />} onClick={batal}>
                  Batalkan
                </Button>
              )}
              {minta && p.status === "DIALOKASIKAN" && (
                <Button variant="outline" icon={<Unlink />} onClick={lepas}>
                  Lepas bed
                </Button>
              )}
              {minta && (
                <Button variant={p.status === "DIALOKASIKAN" ? "outline" : "primary"} icon={<BedDouble />} onClick={() => setAlokasi(true)}>
                  {p.status === "DIALOKASIKAN" ? "Ganti bed" : "Alokasikan bed"}
                </Button>
              )}
              {bolehAdmisi && (
                <Button variant={p.status === "DIALOKASIKAN" ? "primary" : "outline"} icon={<UserRoundPlus />} onClick={() => setAdmit(true)}>
                  Admisi rawat inap
                </Button>
              )}
            </>
          ) : null
        }
      >
        {error ? (
          <ErrorState message={errorMessage(error)} onRetry={() => refetch()} error={error} />
        ) : isLoading || !p ? (
          <Spinner />
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={p.status} map={STATUS_PERMINTAAN} />
              <Badge tone={PRIORITAS[p.prioritas].tone}>{PRIORITAS[p.prioritas].label}</Badge>
              {Boolean(p.butuh_isolasi) && <Badge tone="danger">Isolasi {p.jenis_isolasi ? LABEL_ISOLASI[p.jenis_isolasi] : ""}</Badge>}
            </div>
            <Card>
              <DescList
                items={[
                  { label: "Pasien", value: <PasienCell nama={p.pasien_nama} noRm={p.no_rm} jk={jenisKelamin(p.jenis_kelamin)} lahir={p.tanggal_lahir} rahasia={p.rahasia} /> },
                  { label: "Sumber", value: `${LABEL_SUMBER[p.sumber]}${p.asal_no_registrasi ? ` — ${p.asal_no_registrasi} (${p.asal_unit_nama ?? p.asal_jenis})` : ""}` },
                  { label: "Indikasi / diagnosis kerja", value: p.indikasi },
                  { label: "DPJP rencana", value: p.dokter_nama || "-" },
                  { label: "Ruang tujuan", value: p.unit_tujuan_nama ?? "Ruang mana pun" },
                  { label: "Kelas", value: p.kelas_nama ?? "-" },
                  { label: "Rencana masuk", value: p.rencana_masuk ? tanggal(p.rencana_masuk) : "-" },
                  { label: "Bed dipesan", value: p.bed_nama ?? "-" },
                  { label: "Catatan", value: p.catatan ?? "-" },
                ]}
              />
            </Card>
            <Card>
              <h3 className="mb-3 text-sm font-bold">Riwayat</h3>
              <ol className="space-y-2 text-sm">
                <li className="flex justify-between gap-3">
                  <span className="text-muted">Diminta</span>
                  <span className="tabular">{tanggalJam(p.diminta_at)}</span>
                </li>
                {p.dialokasikan_at && (
                  <li className="flex justify-between gap-3">
                    <span className="text-muted">Bed dipesan</span>
                    <span className="tabular">{tanggalJam(p.dialokasikan_at)}</span>
                  </li>
                )}
                {p.masuk_at && (
                  <li className="flex justify-between gap-3">
                    <span className="text-muted">Masuk rawat inap</span>
                    <span className="tabular">{tanggalJam(p.masuk_at)}</span>
                  </li>
                )}
                {p.batal_at && (
                  <li className="flex justify-between gap-3">
                    <span className="text-muted">Dibatalkan</span>
                    <span className="tabular">{tanggalJam(p.batal_at)}</span>
                  </li>
                )}
              </ol>
              {p.alasan_batal && <p className="mt-2 text-sm text-danger">Alasan: {p.alasan_batal}</p>}
              {p.status === "SELESAI" && p.ri_no_registrasi && (
                <p className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                  Kunjungan rawat inap <b>{p.ri_no_registrasi}</b>
                  {bukaRme && p.kunjungan_ri_id && (
                    <Link href={`/kunjungan/${p.kunjungan_ri_id}`} className="inline-flex items-center gap-1 font-semibold text-primary-700 hover:underline dark:text-primary-300">
                      Buka rekam medis <ExternalLink className="size-3.5" />
                    </Link>
                  )}
                </p>
              )}
            </Card>
            {aktif(p) && !minta && !bolehAdmisi && <Alert tone="info">Anda hanya dapat melihat permintaan ini.</Alert>}
          </div>
        )}
      </Drawer>
      {p && alokasi && <AlokasiDialog p={p} onClose={() => setAlokasi(false)} />}
      {p && (
        <AdmitDialog
          open={admit}
          onOpenChange={(o) => {
            setAdmit(o);
            if (!o) refetch();
          }}
          defaults={{
            permintaan: {
              id: p.id,
              no_permintaan: p.no_permintaan,
              pasien_id: p.pasien_id,
              pasien_nama: p.pasien_nama,
              no_rm: p.no_rm,
              kunjungan_asal_id: p.kunjungan_asal_id,
              asal_no_registrasi: p.asal_no_registrasi,
              tempat_tidur_id: p.tempat_tidur_id,
              dokter_id: p.dokter_id,
              indikasi: p.indikasi,
            },
          }}
        />
      )}
    </>
  );
}

// =============================================================================
// DAFTAR
// =============================================================================
export function PermintaanTab({ units, unit, onUnit }: { units: UnitOkupansi[] | undefined; unit: string; onUnit: (u: string) => void }) {
  const { can } = useAuth();
  const [status, setStatus] = useState("AKTIF");
  const [q, setQ] = useState("");
  const [baru, setBaru] = useState(false);
  const [detail, setDetail] = useState<number | null>(null);
  const { data, isLoading, error, refetch } = usePermintaanList({ status, q, unit_id: unit });
  const minta = can("bed.permintaan", "rawat_inap.kelola_bed");

  const kolom: Column<Permintaan>[] = [
    {
      key: "prioritas",
      header: "Prioritas",
      cell: (p) => (
        <div>
          <Badge tone={PRIORITAS[p.prioritas].tone}>{PRIORITAS[p.prioritas].label}</Badge>
          <p className="mt-1 text-xs text-muted">{p.no_permintaan}</p>
        </div>
      ),
    },
    { key: "pasien", header: "Pasien", cell: (p) => <PasienCell nama={p.pasien_nama} noRm={p.no_rm} jk={p.jenis_kelamin} lahir={p.tanggal_lahir} rahasia={p.rahasia} /> },
    {
      key: "kebutuhan",
      header: "Kebutuhan",
      cell: (p) => (
        <div className="min-w-0">
          <p className="truncate font-semibold">{p.unit_tujuan_nama ?? "Ruang mana pun"}</p>
          <p className="flex flex-wrap items-center gap-1 text-xs text-muted">
            {p.kelas_nama ?? "Kelas bebas"}
            {Boolean(p.butuh_isolasi) && (
              <span className="inline-flex items-center gap-0.5 font-semibold text-danger">
                <ShieldAlert className="size-3" /> Isolasi {p.jenis_isolasi ? LABEL_ISOLASI[p.jenis_isolasi].split(" ")[0].toLowerCase() : ""}
              </span>
            )}
            {p.rencana_masuk && <span>· masuk {tanggal(p.rencana_masuk)}</span>}
          </p>
        </div>
      ),
    },
    { key: "sumber", header: "Sumber", hideOnMobile: true, cell: (p) => <div className="text-sm">{LABEL_SUMBER[p.sumber]}<p className="text-xs text-muted">{p.asal_no_registrasi ?? p.indikasi}</p></div> },
    { key: "bed", header: "Bed", cell: (p) => (p.bed_nama ? <span className="font-semibold">{p.bed_nama}</span> : <span className="text-subtle">—</span>) },
    {
      key: "tunggu",
      header: "Menunggu",
      align: "right",
      cell: (p) => (
        <div className="tabular text-right">
          <p className={cn("font-semibold", aktif(p) && p.menit_tunggu >= 240 && "text-danger")}>{durasiMenit(p.menit_tunggu)}</p>
          <p className="text-xs text-muted">{tanggalJam(p.diminta_at)}</p>
        </div>
      ),
    },
    { key: "status", header: "Status", cell: (p) => <StatusBadge status={p.status} map={STATUS_PERMINTAAN} /> },
  ];

  return (
    <Card padded={false}>
      <FilterBar>
        <Select aria-label="Status" className="sm:w-60" value={status} onChange={(e) => setStatus(e.target.value)} options={FILTER_STATUS} />
        <UnitSelect units={units} value={unit} onChange={onUnit} className="sm:w-60" />
        <SearchInput value={q} onChange={setQ} placeholder="Nama / No. RM / No. permintaan" className="sm:w-72" />
        {minta && (
          <Button className="sm:ml-auto" icon={<Plus />} onClick={() => setBaru(true)}>
            Permintaan bed
          </Button>
        )}
      </FilterBar>
      {status === "AKTIF" && data && data.some((p) => p.prioritas === "CITO" && p.status === "MENUNGGU") && (
        <div className="border-b border-border px-4 py-2">
          <p className="flex items-center gap-2 text-sm font-semibold text-danger">
            <TriangleAlert className="size-4" /> Ada permintaan CITO yang belum mendapat bed.
          </p>
        </div>
      )}
      <DataTable
        columns={kolom}
        rows={data}
        rowKey={(p) => p.id}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={() => refetch()}
        onRowClick={(p) => setDetail(p.id)}
        rowClassName={(p) => (p.prioritas === "CITO" && aktif(p) ? "bg-danger-soft/40" : undefined)}
        empty={<EmptyState icon={<UserRoundPlus />} title={status === "AKTIF" ? "Tidak ada pasien menunggu bed" : "Tidak ada permintaan"} description={q ? "Coba kata kunci lain." : undefined} />}
      />
      <PermintaanBaru open={baru} onOpenChange={setBaru} units={units} onDibuat={setDetail} />
      <PermintaanDrawer id={detail} onClose={() => setDetail(null)} />
    </Card>
  );
}
