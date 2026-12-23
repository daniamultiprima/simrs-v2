"use client";

/**
 * WIZARD PENDAFTARAN KUNJUNGAN — 3 langkah sederhana:
 *   1. Pasien     : cari pasien lama / daftarkan pasien baru / pasien tanpa identitas (IGD)
 *   2. Kunjungan  : jenis layanan, poli & dokter (dari jadwal hari ini), penjamin, rujukan
 *   3. Konfirmasi : periksa ringkasan → simpan → cetak bukti / label / gelang
 *
 * Parameter URL (halaman /pendaftaran/baru):
 *   ?pasien=<id>   langsung memilih pasien (dari halaman Data Pasien)
 *   ?antrean=<id>  menautkan tiket antrean admisi
 *
 * Logika wizard ada di <PendaftaranFlow> — dipakai halaman ini DAN panel geser "Daftarkan Pasien"
 * di konsol antrean (variant="drawer", antreanId = tiket admisi) sehingga validasi, BPJS (cek
 * peserta, rujukan, SEP), event SATUSEHAT (server), & cetak identik di kedua tempat.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle, Ambulance, ArrowLeft, ArrowRight, BedDouble, Check, CheckCircle2, ClipboardCheck, FileText, IdCard,
  Repeat, RotateCcw, Stethoscope, Tag, UserPen, UserPlus, UserRound, UserX,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import { jenisKelamin, tanggal, toInputDateTime, telepon } from "@/lib/format";
import { cekNama } from "@/lib/standar/teks";
import { cekTelepon } from "@/lib/standar/telepon";
import { useAuth } from "@/hooks/use-auth";
import type { ID, JenisKunjungan, Option, Pasien } from "@/lib/types";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { Combobox } from "@/components/ui/combobox";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { RefSelect } from "@/components/shared/ref-select";
import { usePasien, usePasienList } from "@/features/pasien/api";
import { PasienForm } from "@/features/pasien/pasien-form";
import { useDaftarKunjungan, type DaftarKunjunganInput } from "@/features/kunjungan/api";
import { DokterPicker } from "./dokter-picker";
import { BpjsCheck } from "./bpjs-check";
import { SepQuickCreate } from "@/features/bpjs/sep-quick-create";
import { EligibilitasTpa } from "@/features/tpa/eligibilitas-tpa";

/**
 * Pasien tidak dikenal (KMK 1423/2022 I.2): perkiraan umur (kelompok), lokasi &
 * waktu ditemukan, serta pengantar / penanggung jawab. Tanggal lahir diperkirakan
 * dari kelompok umur dan dikoreksi kemudian saat identitas diketahui.
 */
type MrX = { nama: string; jenis_kelamin: "L" | "P" | ""; tanggal_lahir: string; kelompok_umur: string; lokasi: string; ditemukan_at: string; pengantar_nama: string; pengantar_hp: string };
/** Galat No. HP pengantar (divalidasi server sebagai kontak pasien) — null bila kosong / valid. */
const galatHpPengantar = (hp: string) => {
  if (!hp.trim()) return null;
  const c = cekTelepon(hp);
  return c.ok ? null : c.pesan;
};
const MRX_KOSONG: MrX = { nama: "Mr. X", jenis_kelamin: "", tanggal_lahir: "", kelompok_umur: "", lokasi: "", ditemukan_at: "", pengantar_nama: "", pengantar_hp: "" };
/** Kelompok umur KMK 1423 → umur tengah (tahun) untuk perkiraan tanggal lahir. */
const KELOMPOK_UMUR = [
  { value: "1", label: "0–5 tahun", tengah: 3 },
  { value: "2", label: "6–11 tahun", tengah: 9 },
  { value: "3", label: "12–17 tahun", tengah: 15 },
  { value: "4", label: "18–40 tahun", tengah: 30 },
  { value: "5", label: "41–65 tahun", tengah: 53 },
  { value: "6", label: "> 65 tahun", tengah: 70 },
];
function perkiraanLahir(kelompok: string) {
  const k = KELOMPOK_UMUR.find((x) => x.value === kelompok);
  if (!k) return "";
  const d = new Date();
  return `${d.getFullYear() - k.tengah}-07-01`;
}
type FormState = {
  jenis: JenisKunjungan;
  unit_id: ID | null;
  unit_nama: string;
  dokter_id: ID | null;
  dokter_nama: string;
  penjamin_id: ID | null;
  cara_masuk: string;
  perujuk: string;
  no_rujukan: string;
  no_kartu: string;
  keluhan_utama: string;
  is_prioritas: boolean;
  /** Dikirim sebagai `abaikan_kuota` (RJ): dokter dipilih di luar jadwal / kuota. */
  luar_jadwal: boolean;
  /** Peringatan pemilihan dokter di luar jadwal (ditampilkan di Konfirmasi; tidak dikirim). */
  dokter_peringatan: string;
};
export type HasilPendaftaran = { id: ID; no_registrasi: string; pasien_id: ID; antrean: { kode: string } | null; unit_nama?: string };

const EMPTY_FORM: FormState = {
  jenis: "RJ", unit_id: null, unit_nama: "", dokter_id: null, dokter_nama: "", penjamin_id: null, cara_masuk: "DATANG_SENDIRI",
  perujuk: "", no_rujukan: "", no_kartu: "", keluhan_utama: "", is_prioritas: false, luar_jadwal: false, dokter_peringatan: "",
};

const STEPS = [
  { n: 1, label: "Pasien", icon: UserRound },
  { n: 2, label: "Kunjungan", icon: Stethoscope },
  { n: 3, label: "Konfirmasi", icon: ClipboardCheck },
];

type PenjaminOpt = Option<number> & { jenis?: string; kode?: string };

/**
 * No. kartu JKN: 13 digit (server menolak selain itu). Kosong hanya boleh bila data pasien sudah
 * memuat No. BPJS (dipakai otomatis) — tanpa itu kunjungan JKN tidak bisa dibuatkan SEP/klaim.
 * Peserta JKN boleh hanya membawa KTP: kolom ini juga menerima NIK (16 digit), lalu tombol
 * "Cek Kepesertaan BPJS" (VClaim Peserta/nik) mengganti isinya dengan No. kartu 13 digit.
 */
function galatNoKartu(noKartu: string, noBpjsPasien?: string | null) {
  if (!noKartu) return noBpjsPasien ? null : "No. kartu BPJS wajib diisi untuk penjamin BPJS (atau ketik NIK lalu Cek Kepesertaan)";
  if (noKartu.length === 16) return "NIK terbaca — klik Cek Kepesertaan BPJS untuk mengambil No. kartu (13 digit)";
  return noKartu.length !== 13 ? "Isi No. kartu BPJS (13 digit) atau NIK (16 digit)" : null;
}

/** Halaman /pendaftaran/baru — membaca parameter URL lalu menjalankan wizard. */
export function PendaftaranWizard() {
  const params = useSearchParams();
  return <PendaftaranFlow antreanId={Number(params.get("antrean")) || null} pasienIdAwal={Number(params.get("pasien")) || null} />;
}

export function PendaftaranFlow({
  antreanId = null,
  pasienIdAwal = null,
  variant = "halaman",
  onTutup,
  onTerdaftar,
}: {
  /** Tiket antrean admisi yang ditautkan ke kunjungan (server menutup tiket tsb). */
  antreanId?: ID | null;
  pasienIdAwal?: ID | null;
  /** "drawer": tanpa header halaman, satu kolom, tombol Batal/Selesai memanggil `onTutup`. */
  variant?: "halaman" | "drawer";
  onTutup?: () => void;
  /** Dipanggil sekali setelah kunjungan tersimpan (mis. segarkan daftar antrean). */
  onTerdaftar?: (h: HasilPendaftaran) => void;
}) {
  const router = useRouter();
  const { can } = useAuth();
  const diDrawer = variant === "drawer";
  const [step, setStep] = useState(1);
  const [pasienId, setPasienId] = useState<ID | null>(pasienIdAwal);
  const [mrX, setMrX] = useState<MrX | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [hasil, setHasil] = useState<HasilPendaftaran | null>(null);
  const [pasienFormOpen, setPasienFormOpen] = useState(false);
  const [editPasienOpen, setEditPasienOpen] = useState(false);
  /** Pasien yang baru saja dibuat dari wizard ini → tawarkan pemeriksaan ulang data (salah ketik). */
  const [pasienBaruId, setPasienBaruId] = useState<ID | null>(null);
  const daftar = useDaftarKunjungan();

  const { data: pasien, isLoading: pasienLoading } = usePasien(pasienId);
  const { data: penjaminOpts } = useQuery({ queryKey: ["penjamin-opts"], queryFn: () => api.get<PenjaminOpt[]>("/master/penjamin/options"), staleTime: 5 * 60_000 });
  const { data: igdUnits } = useQuery({ queryKey: ["unit-igd"], queryFn: () => api.get<Option<number>[]>("/master/unit/options", { jenis: "IGD" }), staleTime: 5 * 60_000 });

  const set = (patch: Partial<FormState>) => setForm((f) => ({ ...f, ...patch }));
  const penjamin = penjaminOpts?.find((p) => p.value === form.penjamin_id);
  const isBpjs = penjamin?.jenis === "BPJS";

  // Pasien terpilih → isi default penjamin & no. kartu.
  useEffect(() => {
    if (!pasien) return;
    const umum = penjaminOpts?.find((p) => p.jenis === "UMUM");
    setForm((f) => ({ ...f, penjamin_id: f.penjamin_id ?? pasien.penjamin_id ?? umum?.value ?? null, no_kartu: f.no_kartu || pasien.no_bpjs || "" }));
  }, [pasien, penjaminOpts]);

  // Mr. X selalu IGD.
  useEffect(() => {
    if (mrX) set({ jenis: "IGD" });
  }, [mrX]);

  // Mr. X belum punya penjamin default (efek di atas hanya untuk pasien terdaftar) →
  // tanpa ini tombol "Lanjut" di langkah 2 mati sampai penjamin dipilih manual.
  const adaMrX = Boolean(mrX);
  useEffect(() => {
    if (!adaMrX) return;
    const umum = penjaminOpts?.find((p) => p.jenis === "UMUM");
    setForm((f) => (f.penjamin_id ? f : { ...f, penjamin_id: umum?.value ?? null }));
  }, [adaMrX, penjaminOpts]);

  // IGD → unit IGD otomatis.
  useEffect(() => {
    if (form.jenis === "IGD" && igdUnits?.length && !form.unit_id) set({ unit_id: igdUnits[0].value, unit_nama: igdUnits[0].label });
  }, [form.jenis, igdUnits, form.unit_id]);

  const pasienReady = Boolean(pasien && !pasien.is_meninggal) || Boolean(mrX && !cekNama(mrX.nama) && mrX.jenis_kelamin && mrX.tanggal_lahir && !galatHpPengantar(mrX.pengantar_hp));
  // No. kartu JKN 13 digit (server menolak selain itu) — kosong = pakai No. BPJS di data pasien.
  const galatKartu = isBpjs ? galatNoKartu(form.no_kartu, pasien?.no_bpjs) : null;
  const kunjunganReady = Boolean(form.unit_id && form.penjamin_id && (form.jenis !== "RJ" || form.dokter_id) && !galatKartu);
  // Field rujukan hanya tampil untuk JKN / cara masuk rujukan — nilai tersembunyi (sisa isian sebelum
  // penjamin/cara masuk diganti) tidak ikut terkirim.
  const rujukanTampil = isBpjs || form.cara_masuk.startsWith("RUJUKAN");
  /** Cegah kirim ganda (klik ganda "Simpan Pendaftaran" sebelum tombol sempat terkunci). */
  const mengirim = useRef(false);

  const submit = async () => {
    if (mengirim.current) return;
    const body: DaftarKunjunganInput = {
      jenis: form.jenis,
      unit_id: form.unit_id!,
      dokter_id: form.dokter_id,
      penjamin_id: form.penjamin_id!,
      cara_masuk: form.cara_masuk,
      perujuk: (rujukanTampil && form.perujuk.trim()) || null,
      no_rujukan: (rujukanTampil && form.no_rujukan.trim()) || null,
      no_kartu: (isBpjs && form.no_kartu) || null,
      keluhan_utama: form.keluhan_utama || null,
      antrean_id: antreanId,
      is_prioritas: form.is_prioritas,
      abaikan_kuota: form.luar_jadwal,
    };
    if (mrX) {
      const kel = KELOMPOK_UMUR.find((x) => x.value === mrX.kelompok_umur)?.label;
      body.pasien_baru = {
        nama: mrX.nama,
        jenis_kelamin: mrX.jenis_kelamin,
        tanggal_lahir: mrX.tanggal_lahir,
        catatan: [
          "Pasien tanpa identitas (didaftarkan dari IGD).",
          kel && `Perkiraan umur: ${kel}.`,
          mrX.lokasi && `Lokasi ditemukan: ${mrX.lokasi}.`,
          mrX.ditemukan_at && `Waktu ditemukan: ${mrX.ditemukan_at.replace("T", " ")}.`,
        ].filter(Boolean).join(" "),
        kontak: mrX.pengantar_nama ? [{ nama: mrX.pengantar_nama, hubungan: "LAINNYA", no_hp: mrX.pengantar_hp || null, alamat: null, is_penanggung: true }] : [],
      };
    } else body.pasien_id = pasienId!;
    mengirim.current = true;
    try {
      const k = await daftar.mutateAsync(body);
      const h: HasilPendaftaran = { id: k.id, no_registrasi: k.no_registrasi, pasien_id: k.pasien_id, antrean: k.antrean, unit_nama: k.unit_nama };
      setHasil(h);
      toast.success(`Terdaftar — ${k.no_registrasi}`);
      onTerdaftar?.(h);
    } catch (e) {
      // Galat validasi dari server: tampilkan pesan per field (bukan hanya "Data yang diisi
      // belum benar") & kembali ke langkah yang memuat field tersebut — di langkah Konfirmasi
      // field-nya tidak terlihat sehingga petugas tidak tahu apa yang harus diperbaiki.
      toastGagal(e);
      if (e instanceof ApiError && e.fields) {
        if (Object.keys(e.fields).some((k) => k.startsWith("pasien_baru"))) setStep(1);
        else setStep(2);
      }
    } finally {
      mengirim.current = false;
    }
  };

  const reset = () => {
    setHasil(null);
    setStep(1);
    setPasienId(null);
    setMrX(null);
    setPasienBaruId(null);
    setForm(EMPTY_FORM);
    if (!diDrawer) router.replace("/pendaftaran/baru");
  };

  // -------------------------------------------------------------------------
  // Layar sukses
  // -------------------------------------------------------------------------
  if (hasil) {
    const open = (url: string) => window.open(url, "_blank");
    return (
      <div className={cn("mx-auto max-w-xl", diDrawer ? "py-2" : "py-6")}>
        <Card className="text-center">
          <div className="mx-auto mb-4 grid size-16 place-items-center rounded-full bg-success-soft text-success">
            <CheckCircle2 className="size-9" />
          </div>
          <h1 className="text-2xl font-extrabold">Pendaftaran berhasil</h1>
          <p className="mt-1 text-muted">{pasien?.nama ?? mrX?.nama?.toUpperCase()} · {hasil.unit_nama}</p>
          <div className="mt-6 grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-surface-2 p-4">
              <p className="text-xs text-muted">No. registrasi</p>
              <p className="tabular text-lg font-extrabold">{hasil.no_registrasi}</p>
            </div>
            <div className="rounded-xl bg-primary-soft p-4">
              {/* IGD tidak memakai nomor antrean poli — pasien langsung ke triase. */}
              <p className="text-xs text-muted">{hasil.antrean ? "Nomor antrean poli" : "Langkah berikutnya"}</p>
              {hasil.antrean ? (
                <p className="tabular text-3xl font-black text-primary-700 dark:text-primary-300">{hasil.antrean.kode}</p>
              ) : (
                <p className="text-lg font-extrabold text-primary-700 dark:text-primary-300">{form.jenis === "IGD" ? "Langsung ke triase IGD" : "Menuju unit layanan"}</p>
              )}
            </div>
          </div>
          <div className="mt-6 grid gap-2 sm:grid-cols-3">
            <Button variant="outline" icon={<FileText />} onClick={() => open(`/cetak/bukti-daftar/${hasil.id}`)}>Bukti</Button>
            <Button variant="outline" icon={<IdCard />} onClick={() => open(`/cetak/kartu-pasien/${hasil.pasien_id}`)}>Kartu / label</Button>
            <Button variant="outline" icon={<Tag />} onClick={() => open(`/cetak/gelang/${hasil.id}`)}>Gelang</Button>
          </div>
          {/* [BPJS] Pasien JKN: terbitkan SEP langsung dari layar ini. */}
          {isBpjs && <SepQuickCreate kunjunganId={hasil.id} />}
          <div className="mt-6 flex flex-wrap justify-center gap-2 border-t border-border pt-5">
            {diDrawer ? (
              // Dari konsol antrean: tiket admisi sudah ditutup server → kembali ke antrean.
              <Button icon={<Check />} onClick={onTutup}>Selesai — kembali ke antrean</Button>
            ) : (
              <Button icon={<RotateCcw />} onClick={reset}>Daftarkan pasien lain</Button>
            )}
            {can("rme.lihat", "rme.tulis") && <Button variant="ghost" onClick={() => router.push(`/kunjungan/${hasil.id}`)}>Buka rekam medis</Button>}
            {!diDrawer && <Button variant="ghost" onClick={() => router.push("/pendaftaran")}>Ke daftar kunjungan</Button>}
          </div>
        </Card>
      </div>
    );
  }

  return (
    <>
      {!diDrawer && (
        <PageHeader
          title="Daftar Kunjungan"
          description={antreanId ? "Tiket antrean pendaftaran akan ditautkan ke kunjungan ini." : "Rawat jalan & gawat darurat. Rawat inap didaftarkan dari menu Rawat Inap."}
          breadcrumb={<Link href="/pendaftaran" className="hover:text-fg">Pendaftaran</Link>}
        />
      )}

      {/* Stepper */}
      <ol className={cn("flex items-center gap-2", diDrawer ? "mb-4" : "mb-6")}>
        {STEPS.map((s, i) => {
          const done = step > s.n;
          const active = step === s.n;
          return (
            <li key={s.n} className="flex flex-1 items-center gap-2">
              <button
                type="button"
                disabled={s.n > step}
                onClick={() => setStep(s.n)}
                className={cn(
                  "flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-semibold transition-colors",
                  active ? "bg-primary-600 text-white" : done ? "bg-primary-soft text-primary-700 dark:text-primary-300" : "text-subtle",
                )}
              >
                <span className={cn("grid size-6 place-items-center rounded-full text-xs", active ? "bg-white/20" : done ? "bg-primary-600 text-white" : "bg-surface-3")}>
                  {done ? <Check className="size-3.5" /> : s.n}
                </span>
                <span className="hidden sm:inline">{s.label}</span>
              </button>
              {i < STEPS.length - 1 && <span className={cn("h-px flex-1", done ? "bg-primary-400" : "bg-border")} />}
            </li>
          );
        })}
      </ol>

      <div className={cn("grid gap-6", !diDrawer && "lg:grid-cols-[1fr_340px]")}>
        <div className="min-w-0">
          {/* Panel sempit (drawer): ringkasan pasien di atas langkah 2–3 sebagai pengganti kolom samping. */}
          {diDrawer && step > 1 && (
            <div className="mb-4">
              <PasienSummary pasien={pasien ?? null} mrX={mrX} ringkas />
            </div>
          )}
          {step === 1 && (
            <StepPasien
              pasien={pasien ?? null}
              loading={pasienLoading && Boolean(pasienId)}
              mrX={mrX}
              pasienBaru={Boolean(pasien && pasien.id === pasienBaruId)}
              canEdit={can("pasien.ubah")}
              onPick={(id) => {
                setMrX(null);
                setPasienId(id);
              }}
              onClear={() => {
                setPasienId(null);
                setPasienBaruId(null);
                setForm((f) => ({ ...f, penjamin_id: null, no_kartu: "" }));
              }}
              onNew={() => setPasienFormOpen(true)}
              onEdit={() => setEditPasienOpen(true)}
              onMrX={setMrX}
            />
          )}
          {step === 2 && <StepKunjungan form={form} set={set} isMrX={Boolean(mrX)} isBpjs={isBpjs} pasien={pasien ?? null} penjaminOpts={penjaminOpts ?? []} />}
          {step === 3 && (
            <Card>
              <CardHeader title="Periksa kembali" description="Pastikan data sudah benar sebelum disimpan." />
              <DescList
                cols={2}
                items={[
                  { label: "Pasien", value: pasien ? `${pasien.nama} (RM ${pasien.no_rm})` : `${mrX?.nama.toUpperCase()} — pasien baru tanpa identitas` },
                  { label: "Jenis kunjungan", value: form.jenis === "RJ" ? "Rawat Jalan" : "Gawat Darurat" },
                  { label: "Poli / unit", value: form.unit_nama },
                  { label: "Dokter", value: form.dokter_nama || "-" },
                  { label: "Penjamin", value: penjamin?.label },
                  { label: "No. kartu", value: isBpjs ? form.no_kartu || pasien?.no_bpjs : null },
                  { label: "Perujuk", value: rujukanTampil ? form.perujuk : null },
                  { label: "No. rujukan", value: rujukanTampil ? form.no_rujukan : null },
                  { label: "Keluhan", value: form.keluhan_utama },
                  { label: "Prioritas", value: form.is_prioritas ? "Ya" : "Tidak" },
                ]}
              />
              {pasien?.alergi && (
                <Alert tone="danger" title="Riwayat alergi" className="mt-4">
                  {pasien.alergi}
                </Alert>
              )}
              {(form.dokter_peringatan || form.luar_jadwal) && (
                <Alert tone="warning" title="Dokter di luar jadwal" className="mt-4">
                  {form.dokter_peringatan || "Didaftarkan di luar jadwal / kuota dokter."}
                </Alert>
              )}
            </Card>
          )}

          <div className="mt-6 flex justify-between gap-3">
            <Button variant="ghost" icon={<ArrowLeft />} onClick={() => (step > 1 ? setStep(step - 1) : diDrawer ? onTutup?.() : router.push("/pendaftaran"))}>
              {step === 1 ? "Batal" : "Kembali"}
            </Button>
            {step < 3 ? (
              <Button iconRight={<ArrowRight />} disabled={step === 1 ? !pasienReady : !kunjunganReady} onClick={() => setStep(step + 1)}>
                Lanjut
              </Button>
            ) : (
              <Button icon={<Check />} onClick={submit} loading={daftar.isPending}>
                Simpan Pendaftaran
              </Button>
            )}
          </div>
        </div>

        {/* Ringkasan pasien di samping */}
        {!diDrawer && (
          <aside className="space-y-4">
            <PasienSummary pasien={pasien ?? null} mrX={mrX} />
          </aside>
        )}
      </div>

      <PasienForm
        open={pasienFormOpen}
        onOpenChange={setPasienFormOpen}
        onSaved={(p) => {
          setMrX(null);
          setPasienId(p.id);
          setPasienBaruId(p.id);
        }}
      />
      {/* Koreksi data pasien terpilih (PATCH /pasien/:id, validasi sama dengan menu Data Pasien).
          useSavePasien memperbarui cache detail → kartu pasien terpilih ikut segar. */}
      {pasien && (
        <PasienForm
          open={editPasienOpen}
          onOpenChange={setEditPasienOpen}
          pasien={pasien}
          onSaved={(p) => {
            // No. kartu JKN yang terisi otomatis dari data lama ikut dikoreksi.
            const lama = pasien.no_bpjs ?? "";
            setForm((f) => (f.no_kartu === lama ? { ...f, no_kartu: p.no_bpjs ?? "" } : f));
          }}
        />
      )}
    </>
  );
}

// =============================================================================
// Langkah 1 — Pasien
// =============================================================================
function StepPasien({
  pasien,
  loading,
  mrX,
  pasienBaru,
  canEdit,
  onPick,
  onClear,
  onNew,
  onEdit,
  onMrX,
}: {
  pasien: Pasien | null;
  loading: boolean;
  mrX: MrX | null;
  /** Pasien baru saja dibuat dari wizard ini. */
  pasienBaru: boolean;
  canEdit: boolean;
  onPick: (id: ID) => void;
  onClear: () => void;
  onNew: () => void;
  onEdit: () => void;
  onMrX: (v: MrX | null) => void;
}) {
  const [q, setQ] = useState("");
  const { data, isFetching } = usePasienList({ q, limit: 8 });

  if (loading) return <Spinner />;

  if (pasien) {
    return (
      <Card>
        {/* Tombol aksi selalu terlihat & cukup besar untuk disentuh: di HP turun ke baris sendiri (lebar penuh). */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-fg">Pasien terpilih</h2>
          <div className="flex w-full flex-wrap gap-2 sm:w-auto">
            {canEdit && (
              <Button variant="outline" icon={<UserPen />} className="h-11 flex-1 sm:h-10 sm:flex-none" onClick={onEdit}>
                Edit data pasien
              </Button>
            )}
            <Button variant="secondary" icon={<Repeat />} className="h-11 flex-1 sm:h-10 sm:flex-none" onClick={onClear}>
              Ganti pasien
            </Button>
          </div>
        </div>
        {pasienBaru && (
          <Alert tone="success" title={`Pasien baru tersimpan — No. RM ${pasien.no_rm}`} className="mb-4">
            Periksa kembali nama, tanggal lahir, NIK, & No. HP di bawah.{canEdit ? " Ada salah ketik? Klik \u201cEdit data pasien\u201d." : ""}
          </Alert>
        )}
        <PasienCard pasien={pasien} />
      </Card>
    );
  }

  if (mrX) {
    return (
      <Card>
        <CardHeader
          title="Pasien tanpa identitas (IGD)"
          description="Identitas dapat dilengkapi kemudian di menu Data Pasien."
          icon={<UserX />}
          actions={<Button variant="secondary" icon={<Repeat />} onClick={() => onMrX(null)}>Ganti pasien</Button>}
        />
        <FormGrid cols={3}>
          {/* Nama mengikuti aturan nama pasien di server (huruf, spasi, titik, koma, apostrof,
              tanda hubung) — contoh lama "Mr. X laki-laki ±40 th" justru ditolak server (angka & ±).
              Perkiraan umur dicatat di field "Perkiraan umur". */}
          <Field label="Nama / sebutan" required error={mrX.nama.trim() ? (cekNama(mrX.nama) ?? undefined) : undefined} hint='mis. "Mr. X laki-laki" — umur diisi di "Perkiraan umur"'>
            <Input value={mrX.nama} onChange={(e) => onMrX({ ...mrX, nama: e.target.value })} autoFocus />
          </Field>
          <Field label="Jenis kelamin" required>
            <Select value={mrX.jenis_kelamin} onChange={(e) => onMrX({ ...mrX, jenis_kelamin: e.target.value as "L" | "P" })} placeholder="— Pilih —" options={[{ value: "L", label: "Laki-laki" }, { value: "P", label: "Perempuan" }]} />
          </Field>
          <Field label="Perkiraan umur" required hint="Tanggal lahir diperkirakan otomatis — koreksi saat identitas diketahui.">
            <Select
              value={mrX.kelompok_umur}
              onChange={(e) => onMrX({ ...mrX, kelompok_umur: e.target.value, tanggal_lahir: perkiraanLahir(e.target.value) })}
              placeholder="— Pilih —"
              options={KELOMPOK_UMUR.map(({ value, label }) => ({ value, label }))}
            />
          </Field>
          <Field label="Lokasi ditemukan" className="sm:col-span-2">
            <Input value={mrX.lokasi} onChange={(e) => onMrX({ ...mrX, lokasi: e.target.value })} placeholder="mis. Jl. Sudirman depan pasar" />
          </Field>
          <Field label="Waktu ditemukan">
            <Input type="datetime-local" value={mrX.ditemukan_at} max={toInputDateTime()} onChange={(e) => onMrX({ ...mrX, ditemukan_at: e.target.value })} />
          </Field>
          <Field label="Nama pengantar / penanggung jawab" hint="Wajib dicatat bila ada (KMK 1423/2022).">
            <Input value={mrX.pengantar_nama} onChange={(e) => onMrX({ ...mrX, pengantar_nama: e.target.value })} placeholder="mis. petugas ambulans / polisi / warga" />
          </Field>
          {/* Divalidasi di sini: sebelumnya nomor tidak valid baru ditolak server saat "Simpan",
              lalu wizard melompat ke langkah 1 tanpa penanda field yang salah. */}
          <Field label="No. HP pengantar" error={galatHpPengantar(mrX.pengantar_hp) ?? undefined}>
            <Input value={mrX.pengantar_hp} inputMode="tel" onChange={(e) => onMrX({ ...mrX, pengantar_hp: e.target.value.replace(/[^\d+]/g, "").slice(0, 15) })} placeholder="08xxxxxxxxxx" />
          </Field>
        </FormGrid>
      </Card>
    );
  }

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <SearchInput value={q} onChange={setQ} placeholder="Cari No. RM, NIK, No. BPJS, No. HP, nama, atau tgl lahir (dd-mm-yyyy)" className="sm:flex-1 sm:w-auto" autoFocus />
        <Button icon={<UserPlus />} onClick={onNew}>Pasien Baru</Button>
        <Button variant="outline" icon={<UserX />} onClick={() => onMrX({ ...MRX_KOSONG, ditemukan_at: toInputDateTime() })}>Tanpa Identitas (IGD)</Button>
      </div>
      <p className="px-4 pt-3 text-xs font-semibold uppercase tracking-wide text-subtle">{q ? (isFetching ? "Mencari..." : "Hasil pencarian") : "Pasien terbaru"}</p>
      {data?.data.length === 0 ? (
        <EmptyState title="Pasien tidak ditemukan" description="Daftarkan sebagai pasien baru." action={<Button icon={<UserPlus />} onClick={onNew}>Pasien Baru</Button>} />
      ) : (
        <ul className="divide-y divide-border p-2">
          {data?.data.map((p) => (
            <li key={p.id}>
              <button onClick={() => onPick(p.id)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-primary-50/60 dark:hover:bg-primary-900/10">
                <span className="tabular w-24 shrink-0 text-sm font-bold text-primary-700 dark:text-primary-300">{p.no_rm}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 truncate font-semibold">
                    {p.nama}
                    {p.alergi && <AlertTriangle className="size-3.5 text-danger" />}
                    {p.is_meninggal ? <Badge>Meninggal</Badge> : null}
                  </span>
                  <span className="block truncate text-xs text-muted">
                    {jenisKelamin(p.jenis_kelamin)} · {p.umur.teks} · {tanggal(p.tanggal_lahir)} · {p.alamat ?? "-"}
                  </span>
                </span>
                <ArrowRight className="size-4 text-subtle" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function PasienCard({ pasien }: { pasien: Pasien }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        <div className="grid size-14 place-items-center rounded-2xl bg-primary-soft text-xl font-extrabold text-primary-700 dark:text-primary-300">{pasien.nama.slice(0, 1)}</div>
        <div className="min-w-0">
          <p className="truncate text-lg font-extrabold">{pasien.nama}</p>
          <p className="text-sm text-muted">
            RM <b className="tabular text-fg">{pasien.no_rm}</b> · {jenisKelamin(pasien.jenis_kelamin)} · {pasien.umur.teks}
          </p>
        </div>
      </div>
      {pasien.is_meninggal ? <Alert tone="danger">Pasien tercatat sudah meninggal dunia — tidak dapat didaftarkan.</Alert> : null}
      {pasien.alergi && (
        <Alert tone="danger" title="Riwayat alergi">
          {pasien.alergi}
        </Alert>
      )}
      <DescList cols={2} items={[{ label: "NIK", value: pasien.nik }, { label: "No. BPJS", value: pasien.no_bpjs }, { label: "Tanggal lahir", value: tanggal(pasien.tanggal_lahir) }, { label: "No. HP", value: telepon(pasien.no_hp, "") || null }]} />
    </div>
  );
}

function PasienSummary({ pasien, mrX, ringkas }: { pasien: Pasien | null; mrX: MrX | null; ringkas?: boolean }) {
  if (ringkas) {
    if (!pasien && !mrX) return null;
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-surface-2/60 px-4 py-2.5 text-sm">
        <UserRound className="size-4 text-subtle" />
        <span className="font-bold">{pasien?.nama ?? mrX?.nama.toUpperCase()}</span>
        {pasien ? (
          <span className="tabular text-muted">RM {pasien.no_rm} · {jenisKelamin(pasien.jenis_kelamin)} · {pasien.umur.teks}</span>
        ) : (
          <Badge tone="warning">Tanpa identitas</Badge>
        )}
        {pasien?.alergi && <span className="flex items-center gap-1 font-semibold text-danger"><AlertTriangle className="size-4" /> {pasien.alergi}</span>}
      </div>
    );
  }
  if (!pasien && !mrX) {
    return (
      <Card className="text-center text-sm text-muted">
        <UserRound className="mx-auto mb-2 size-8 text-subtle" />
        Belum ada pasien dipilih
      </Card>
    );
  }
  return (
    <Card>
      <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-subtle">Pasien</p>
      {pasien ? (
        <>
          <p className="font-bold">{pasien.nama}</p>
          <p className="tabular text-sm text-muted">RM {pasien.no_rm}</p>
          <p className="text-sm text-muted">{jenisKelamin(pasien.jenis_kelamin)} · {pasien.umur.teks}</p>
          {pasien.alergi && <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-danger"><AlertTriangle className="size-4" /> {pasien.alergi}</p>}
        </>
      ) : (
        <>
          <p className="font-bold">{mrX?.nama.toUpperCase()}</p>
          <Badge tone="warning">Tanpa identitas</Badge>
        </>
      )}
    </Card>
  );
}

// =============================================================================
// Langkah 2 — Kunjungan
// =============================================================================
function StepKunjungan({
  form,
  set,
  isMrX,
  isBpjs,
  pasien,
  penjaminOpts,
}: {
  form: FormState;
  set: (p: Partial<FormState>) => void;
  isMrX: boolean;
  isBpjs: boolean;
  pasien: Pasien | null;
  penjaminOpts: PenjaminOpt[];
}) {
  const galatKartu = galatNoKartu(form.no_kartu, pasien?.no_bpjs);
  const jenisOpts = useMemo(
    () => [
      { value: "RJ" as const, label: "Rawat Jalan", desc: "Poliklinik sesuai jadwal dokter", icon: Stethoscope, disabled: isMrX },
      { value: "IGD" as const, label: "Gawat Darurat", desc: "Pasien darurat / kecelakaan", icon: Ambulance, disabled: false },
    ],
    [isMrX],
  );

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Jenis layanan" />
        <div className="grid gap-3 sm:grid-cols-3">
          {jenisOpts.map((j) => (
            <button
              key={j.value}
              type="button"
              disabled={j.disabled}
              onClick={() => set({ jenis: j.value, unit_id: null, unit_nama: "", dokter_id: null, dokter_nama: "", luar_jadwal: false, dokter_peringatan: "" })}
              className={cn(
                "flex items-start gap-3 rounded-xl border-2 p-4 text-left transition-colors disabled:opacity-40",
                form.jenis === j.value ? "border-primary-600 bg-primary-soft" : "border-border hover:border-primary-300",
              )}
            >
              <j.icon className="mt-0.5 size-5 text-primary-600" />
              <span>
                <span className="block font-bold">{j.label}</span>
                <span className="block text-xs text-muted">{j.desc}</span>
              </span>
            </button>
          ))}
          <Link href="/rawat-inap" className="flex items-start gap-3 rounded-xl border-2 border-dashed border-border p-4 text-left hover:border-primary-300">
            <BedDouble className="mt-0.5 size-5 text-subtle" />
            <span>
              <span className="block font-bold text-muted">Rawat Inap</span>
              <span className="block text-xs text-muted">Daftar dari menu Rawat Inap (pilih kamar & bed)</span>
            </span>
          </Link>
        </div>
      </Card>

      {form.jenis === "RJ" && (
        <Card>
          <CardHeader
            title="Poli & dokter hari ini"
            description="Hanya dokter yang masih praktik hari ini & kuotanya tersedia. Sisa kuota diperbarui otomatis."
          />
          <DokterPicker
            jenis="RJ"
            value={form}
            peringatan={form.dokter_peringatan}
            onChange={(v) => set({ unit_id: v.unit_id, unit_nama: v.unit_nama, dokter_id: v.dokter_id, dokter_nama: v.dokter_nama, luar_jadwal: v.luar_jadwal, dokter_peringatan: v.peringatan })}
          />
        </Card>
      )}

      {form.jenis === "IGD" && (
        <Card>
          <CardHeader title="Gawat darurat" description="Triase dilakukan oleh petugas IGD setelah pendaftaran. Dokter jaga yang sedang bertugas tampil paling atas." />
          <div className="space-y-4">
            <Field label="Unit" required className="sm:max-w-sm">
              <Combobox
                endpoint="/master/unit/options"
                params={{ jenis: "IGD" }}
                value={form.unit_id}
                initialLabel={form.unit_nama}
                onChange={(v, o) => set({ unit_id: (v as number) ?? null, unit_nama: o?.label ?? "", dokter_id: null, dokter_nama: "", dokter_peringatan: "" })}
                clearable={false}
              />
            </Field>
            <div>
              <p className="mb-2 text-sm font-semibold">Dokter jaga <span className="font-normal text-muted">(opsional)</span></p>
              <DokterPicker
                jenis="IGD"
                unitIgdId={form.unit_id}
                value={form}
                peringatan={form.dokter_peringatan}
                onChange={(v) => set({ dokter_id: v.dokter_id, dokter_nama: v.dokter_nama, luar_jadwal: false, dokter_peringatan: v.peringatan })}
              />
            </div>
          </div>
        </Card>
      )}

      <Card>
        <CardHeader title="Penjamin & rujukan" />
        <FormGrid cols={2}>
          <Field label="Penjamin / cara bayar" required>
            <Select value={form.penjamin_id ?? ""} onChange={(e) => set({ penjamin_id: e.target.value ? Number(e.target.value) : null })} placeholder="— Pilih —" options={penjaminOpts.map((p) => ({ value: p.value, label: p.label }))} />
          </Field>
          <Field label="Cara masuk">
            <RefSelect kategori="CARA_MASUK" value={form.cara_masuk} onChange={(e) => set({ cara_masuk: e.target.value || "DATANG_SENDIRI" })} />
          </Field>
          {isBpjs && (
            // [BPJS] No. kartu + tombol cek kepesertaan / pilih rujukan VClaim berdampingan (satu baris penuh);
            // pilih rujukan → isi no. rujukan, perujuk & cara masuk otomatis.
            <div className="sm:col-span-2">
              <BpjsCheck
                noKartu={form.no_kartu}
                nik={pasien?.nik}
                onResult={(p) => set({ no_kartu: p.noKartu })}
                onRujukan={(r) => set({ no_rujukan: r.noKunjungan, perujuk: r.provPerujuk?.nama ?? "", cara_masuk: r.asal === "RS" ? "RUJUKAN_FKRTL" : "RUJUKAN_FKTP" })}
                // [BPJS] Kunjungan kontrol: no. surat kontrol jadi nomor referensi antrean & SKDP SEP.
                onSuratKontrol={(s) => set({ no_rujukan: s.noSuratKontrol, perujuk: s.rujukanAsal?.namaPerujuk ?? form.perujuk, cara_masuk: "KONTROL" })}
                field={
                  <Field label="No. kartu BPJS / NIK" hint={pasien?.no_bpjs && !form.no_kartu ? `Kosong = ${pasien.no_bpjs} (data pasien)` : "13 digit No. kartu, atau 16 digit NIK"} error={galatKartu ?? undefined}>
                    <Input value={form.no_kartu} onChange={(e) => set({ no_kartu: e.target.value.replace(/\D/g, "").slice(0, 16) })} inputMode="numeric" autoComplete="off" invalid={Boolean(galatKartu)} />
                  </Field>
                }
              />
            </div>
          )}
          {/* [TPA] Penjamin asuransi/perusahaan yang dikelola TPA → cek eligibilitas (N3-05). */}
          {!isBpjs && <EligibilitasTpa pasienId={pasien?.id} penjaminId={form.penjamin_id} jenisLayanan={form.jenis} />}
          {/* Data perujuk hanya relevan bila pasien datang dengan rujukan (atau JKN). */}
          {(isBpjs || form.cara_masuk.startsWith("RUJUKAN")) && (
            <>
              <Field label="Faskes / dokter perujuk">
                <Input value={form.perujuk} onChange={(e) => set({ perujuk: e.target.value })} placeholder="mis. Puskesmas Lubuk Pakam" />
              </Field>
              <Field label="No. rujukan">
                <Input value={form.no_rujukan} onChange={(e) => set({ no_rujukan: e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 40) })} placeholder="mis. 0101R0011025P000123" />
              </Field>
            </>
          )}
          <Field label="Keluhan utama" className="sm:col-span-2">
            <Textarea rows={2} value={form.keluhan_utama} onChange={(e) => set({ keluhan_utama: e.target.value })} />
          </Field>
          <Checkbox label="Pasien prioritas (lansia / disabilitas / ibu hamil)" checked={form.is_prioritas} onChange={(e) => set({ is_prioritas: e.target.checked })} />
        </FormGrid>
      </Card>
    </div>
  );
}
