"use client";

/**
 * RUANG KERJA REKAM MEDIS ELEKTRONIK — satu layar untuk seluruh pelayanan
 * satu kunjungan: TTV, triase, asesmen, CPPT, diagnosis, tindakan, order
 * penunjang, resep, dan tagihan.
 *
 * Header pasien selalu terlihat (sticky) dengan peringatan alergi. Tab aktif
 * disimpan di URL (?tab=cppt) agar mudah kembali/dibagikan.
 *
 * Mode BACA SAJA otomatis jika kunjungan batal, sudah selesai > 48 jam, atau
 * pengguna tidak punya izin menulis RME.
 */
import { IcareButton } from "@/features/bpjs/icare-button";
import { SepKunjunganButton } from "@/features/bpjs/sep-kunjungan-button";
import { BiayaJknChip } from "@/features/kontrak/biaya-jkn-chip";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import {
  Activity, ArrowLeft, ArrowRightLeft, BedDouble, ClipboardList, CreditCard, FileHeart, FlaskConical, LayoutList, Lock, LogOut, NotebookPen, Pill, Play, Printer, Siren, Stethoscope, Syringe,
  Baby, Cable, FileStack, HeartPulse, IdCard, MonitorDot, Send, Sticker, Tag,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useSocketEvent } from "@/hooks/use-socket";
import { useUrlState } from "@/hooks/use-url-state";
import { errorMessage } from "@/lib/api";
import { jenisKelamin, tanggalJam, umur } from "@/lib/format";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge, TriaseBadge } from "@/components/ui/badge";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { isUnitGigi } from "@/features/odontogram/unit-gigi";
import { AdmitDialog } from "@/features/rawat-inap/admit-dialog";
import { PindahBedDialog } from "@/features/rawat-inap/pindah-bed-dialog";
import { UbahPenjaminDialog } from "@/features/kunjungan/ubah-penjamin-dialog";
import { AlergiBanner } from "@/features/alergi/alergi-banner";
import { AktivasiRrtDialog } from "@/features/rrt/aktivasi-dialog";
import { WaktuIgdPanel } from "@/features/igd/waktu-igd-panel";
import { useKunjungan, useKunjunganAction } from "../kunjungan-hooks";
import { useDiagnosa, rmeKeys } from "../api";
import { Meta } from "../components";
import type { KunjunganDetail } from "../types";
import { PulangDialog } from "./pulang-dialog";
import { RingkasanTab } from "./ringkasan-tab";

const JENIS = { RJ: "Rawat Jalan", IGD: "Gawat Darurat", RI: "Rawat Inap" } as const;
const GRACE_HOURS = 48;

/**
 * PERFORMA: panel tab dimuat LAZY (per tab) — sebelumnya ke-20 panel (TTV + recharts,
 * asesmen, CPPT, resep, penunjang, tagihan, odontogram, …) ikut JS awal ruang kerja.
 * Tab Ringkasan (tab bawaan) tetap statis. Modul panel diunduh lebih awal saat pengguna
 * mengarahkan kursor/fokus ke tombol tab tsb (lihat `muatTabDariEvent`) dan, untuk tab utama, saat
 * browser senggang setelah ruang kerja tampil — sehingga pindah tab tetap instan.
 */
const MUAT_TAB = {
  ttv: () => import("./ttv-tab"),
  triase: () => import("./triase-tab"),
  asesmen: () => import("./asesmen-tab"),
  cppt: () => import("./cppt-tab"),
  diagnosa: () => import("./diagnosa-tab"),
  klinisTerkode: () => import("@/features/satusehat/klinis-terkode-panel"),
  tindakan: () => import("./tindakan-tab"),
  penunjang: () => import("@/features/penunjang/order-panel"),
  resep: () => import("@/features/farmasi/resep-panel"),
  consent: () => import("@/features/consent/consent-panel"),
  operasi: () => import("@/features/kamar-operasi/operasi-panel"),
  gizi: () => import("@/features/gizi/gizi-panel"),
  konsul: () => import("@/features/konsul/konsul-panel"),
  emar: () => import("@/features/emar/emar-panel"),
  bmhp: () => import("@/features/bmhp/bmhp-panel"),
  askep: () => import("@/features/askep/askep-panel"),
  pathway: () => import("@/features/pathway/pathway-panel"),
  kia: () => import("@/features/kia/kia-panel"),
  usg: () => import("@/features/usg/usg-panel"),
  gigi: () => import("@/features/odontogram/odontogram-panel"),
  rehab: () => import("@/features/rehab-medik/rehab-panel"),
  hitungKamar: () => import("@/features/rawat-inap/hitung-kamar-bar"),
  tagihan: () => import("@/features/billing/tagihan-panel"),
  riwayatSatusehat: () => import("@/features/satusehat-rme/riwayat-panel"),
  integrasi: () => import("./integrasi-tab"),
  tele: () => import("@/features/telekonsultasi/chat/chat-transkrip"),
};
/** Tab klinis yang paling sering dibuka — modulnya diunduh saat browser senggang setelah ruang kerja tampil. */
const TAB_UTAMA: (keyof typeof MUAT_TAB)[] = ["ttv", "asesmen", "cppt", "diagnosa", "tindakan", "penunjang", "resep", "tagihan"];

/** Tab yang memuat lebih dari satu modul. */
const MODUL_TAB: Partial<Record<string, (keyof typeof MUAT_TAB)[]>> = {
  diagnosa: ["diagnosa", "klinisTerkode"],
  tagihan: ["tagihan", "hitungKamar"],
};
/** Kursor/fokus masuk ke tombol tab → unduh modul panel tab itu saja (sebelum diklik). */
function muatTabDariEvent(e: { target: EventTarget }) {
  const tab = e.target instanceof Element ? e.target.closest('[role="tab"]') : null;
  // id tombol tab Radix: "<id>-trigger-<value>".
  const nilai = tab?.id.split("-trigger-")[1];
  if (!nilai) return;
  const modul = MODUL_TAB[nilai] ?? (nilai in MUAT_TAB ? [nilai as keyof typeof MUAT_TAB] : []);
  for (const m of modul) void MUAT_TAB[m]();
}

const TtvTab = lazy(() => MUAT_TAB.ttv().then((m) => ({ default: m.TtvTab })));
const TriaseTab = lazy(() => MUAT_TAB.triase().then((m) => ({ default: m.TriaseTab })));
const AsesmenTab = lazy(() => MUAT_TAB.asesmen().then((m) => ({ default: m.AsesmenTab })));
const CpptTab = lazy(() => MUAT_TAB.cppt().then((m) => ({ default: m.CpptTab })));
const DiagnosaTab = lazy(() => MUAT_TAB.diagnosa().then((m) => ({ default: m.DiagnosaTab })));
const KlinisTerkodePanel = lazy(() => MUAT_TAB.klinisTerkode().then((m) => ({ default: m.KlinisTerkodePanel })));
const TindakanTab = lazy(() => MUAT_TAB.tindakan().then((m) => ({ default: m.TindakanTab })));
const OrderPanel = lazy(() => MUAT_TAB.penunjang().then((m) => ({ default: m.OrderPanel })));
const ResepPanel = lazy(() => MUAT_TAB.resep().then((m) => ({ default: m.ResepPanel })));
const ConsentPanel = lazy(() => MUAT_TAB.consent().then((m) => ({ default: m.ConsentPanel })));
const OperasiPanel = lazy(() => MUAT_TAB.operasi().then((m) => ({ default: m.OperasiPanel })));
const GiziPanel = lazy(() => MUAT_TAB.gizi().then((m) => ({ default: m.GiziPanel })));
const KonsulPanel = lazy(() => MUAT_TAB.konsul().then((m) => ({ default: m.KonsulPanel })));
const EmarPanel = lazy(() => MUAT_TAB.emar().then((m) => ({ default: m.EmarPanel })));
const BmhpPanel = lazy(() => MUAT_TAB.bmhp().then((m) => ({ default: m.BmhpPanel })));
const AskepPanel = lazy(() => MUAT_TAB.askep().then((m) => ({ default: m.AskepPanel })));
const PathwayPanel = lazy(() => MUAT_TAB.pathway().then((m) => ({ default: m.PathwayPanel })));
const KiaPanel = lazy(() => MUAT_TAB.kia().then((m) => ({ default: m.KiaPanel })));
const UsgPanel = lazy(() => MUAT_TAB.usg().then((m) => ({ default: m.UsgPanel })));
const JadwalImunisasiCard = lazy(() => import("@/features/imunisasi/jadwal-imunisasi-card").then((m) => ({ default: m.JadwalImunisasiCard })));
const BblPanel = lazy(() => import("@/features/kia-neonatal/bbl-panel").then((m) => ({ default: m.BblPanel })));
const OdontogramPanel = lazy(() => MUAT_TAB.gigi().then((m) => ({ default: m.OdontogramPanel })));
const RehabPanel = lazy(() => MUAT_TAB.rehab().then((m) => ({ default: m.RehabPanel })));
const HitungKamarBar = lazy(() => MUAT_TAB.hitungKamar().then((m) => ({ default: m.HitungKamarBar })));
const TagihanPanel = lazy(() => MUAT_TAB.tagihan().then((m) => ({ default: m.TagihanPanel })));
const RiwayatSatusehatPanel = lazy(() => MUAT_TAB.riwayatSatusehat().then((m) => ({ default: m.RiwayatSatusehatPanel })));
const IntegrasiTab = lazy(() => MUAT_TAB.integrasi().then((m) => ({ default: m.IntegrasiTab })));
const TeleTranskripPanel = lazy(() => MUAT_TAB.tele().then((m) => ({ default: m.TeleTranskripPanel })));
/** Laci profil pasien — dimuat saat tombol "Profil" pertama kali diklik. */
const RujukKeluarDialog = lazy(() => import("@/features/rujukan/rujuk-keluar-dialog").then((m) => ({ default: m.RujukKeluarDialog })));
const ProfilPasienDrawer = lazy(() => import("./profil-pasien-drawer").then((m) => ({ default: m.ProfilPasienDrawer })));
/** Izin tab Integrasi (cermin integrasi-tab.tsx IZIN_SATUSEHAT_TAB + IZIN_BPJS_TAB; konstanta disalin agar modul tab tetap lazy). */
const IZIN_TAB_INTEGRASI = ["satusehat.lihat", "satusehat.kirim", "satusehat.mapping", "bpjs.lihat", "bpjs.sep", "bpjs.monitoring", "bpjs.antrean", "klaim.lihat", "sistem.integrasi"];

/** Isi tab lazy: spinner hanya di area tab (kepala pasien & deretan tab tetap tampil). */
function IsiTab({ children }: { children: ReactNode }) {
  return <Suspense fallback={<Spinner />}>{children}</Suspense>;
}

/** Apakah kunjungan masih bisa ditulisi? (cermin aturan backend assertKunjunganAktif) */
/** Jenis unit perawatan intensif (flowsheet ICU). */
const UNIT_INTENSIF = ["ICU", "HCU", "NICU", "PICU", "ICCU"];

function isWritable(k: KunjunganDetail) {
  if (k.status === "BATAL") return false;
  if (k.status === "SELESAI" && k.waktu_selesai) {
    const t = new Date(k.waktu_selesai.replace(" ", "T")).getTime();
    return Date.now() - t <= GRACE_HOURS * 3_600_000;
  }
  return true;
}

export function KunjunganWorkspace({ id }: { id: number }) {
  return (
    <Suspense fallback={<Spinner />}>
      <Workspace id={id} />
    </Suspense>
  );
}

function Workspace({ id }: { id: number }) {
  const qc = useQueryClient();
  const { can, user } = useAuth();
  const { data: k, isLoading, error, refetch } = useKunjungan(id);
  // Peran non-klinis (pendaftaran/kasir) boleh melihat kepala kunjungan, tetapi isi rekam medis
  // (TTV, asesmen, CPPT, diagnosis, …) butuh rme.lihat — jangan memuat & menampilkan widget 403.
  const klinis = can("rme.lihat");
  // Tunggu kepala kunjungan termuat: bila kunjungan ditolak (unit lain / rahasia) jangan ikut 403.
  const diagnosa = useDiagnosa(klinis && k ? id : 0);
  const { mulai } = useKunjunganAction();
  const [state, setState] = useUrlState({ tab: "ringkasan" });
  const [dialog, setDialog] = useState<null | "pulang" | "pulangRujuk" | "rujuk" | "admit" | "pindah" | "penjamin" | "rrt" | "profil">(null);
  // Laci profil dipasang sejak pertama dibuka (lazy) lalu dibiarkan terpasang agar animasi tutup tetap mulus.
  const [profilTerpasang, setProfilTerpasang] = useState(false);

  // Perubahan dari layar lain (perawat input TTV, DPJP verifikasi) langsung tampil.
  useSocketEvent(`kunjungan:${id}`, "rme:update", (p: { tipe?: string }) => {
    if (p?.tipe) qc.invalidateQueries({ queryKey: rmeKeys.part(id, p.tipe) });
    qc.invalidateQueries({ queryKey: rmeKeys.part(id, "timeline") });
  });

  // Setelah kepala kunjungan tampil, unduh modul tab utama saat browser senggang (bukan di jalur
  // muat awal) → pindah tab pertama kali tetap instan tanpa membebani tampilan awal.
  const siap = Boolean(k);
  useEffect(() => {
    if (!siap) return;
    const muat = () => TAB_UTAMA.forEach((t) => void MUAT_TAB[t]());
    if (typeof window.requestIdleCallback === "function") {
      const h = window.requestIdleCallback(muat, { timeout: 3000 });
      return () => window.cancelIdleCallback(h);
    }
    const t = setTimeout(muat, 1500);
    return () => clearTimeout(t);
  }, [siap]);

  if (isLoading) return <Spinner />;
  if (error || !k) return <ErrorState message={errorMessage(error)} error={error} onRetry={refetch} />;

  const writable = isWritable(k) && can("rme.tulis");
  // Profil pasien (GET /pasien/:id) — izin yang sama dengan detail pasien di backend.
  const bisaProfil = can("pasien.lihat", "pendaftaran.lihat", "rme.lihat");
  const aktif = k.status !== "SELESAI" && k.status !== "BATAL";
  const bisaLayani = can(k.jenis === "IGD" ? "igd.layani" : k.jenis === "RI" ? "rawat_inap.layani" : "rawat_jalan.layani");
  const backHref = k.jenis === "IGD" ? "/igd" : k.jenis === "RI" ? "/rawat-inap" : "/rawat-jalan";

  const onMulai = async () => {
    try {
      await mulai.mutateAsync(k.id);
      toast.success("Pelayanan dimulai");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const tabItems = [
    { value: "ringkasan", label: "Ringkasan", icon: <LayoutList /> },
    { value: "ttv", label: "TTV", icon: <Activity />, hidden: !klinis },
    { value: "triase", label: "Triase", icon: <Siren />, hidden: !klinis || k.jenis !== "IGD" },
    { value: "asesmen", label: "Asesmen", icon: <ClipboardList />, hidden: !klinis },
    { value: "cppt", label: "CPPT", icon: <NotebookPen />, hidden: !klinis },
    { value: "diagnosa", label: "Diagnosis", icon: <Stethoscope />, hidden: !klinis, badge: diagnosa.data?.length ? <Badge tone="primary">{diagnosa.data.length}</Badge> : null },
    { value: "tindakan", label: "Tindakan", icon: <Syringe />, hidden: !klinis },
    { value: "penunjang", label: "Penunjang", icon: <FlaskConical />, hidden: !can("rme.lihat", "lab.lihat", "radiologi.lihat") },
    { value: "resep", label: "Resep", icon: <Pill />, hidden: !can("rme.lihat", "farmasi.lihat", "farmasi.resep", "farmasi.telaah", "farmasi.serah") },
    { value: "consent", label: "Persetujuan", hidden: !can("consent.lihat", "rme.lihat") },
    { value: "operasi", label: "Operasi", hidden: !can("ok.lihat", "rme.lihat") || k.jenis === "RJ" },
    { value: "gizi", label: "Gizi", hidden: !can("gizi.lihat", "rme.lihat") || k.jenis !== "RI" },
    // Klinis lanjut: eMAR hanya RI/IGD; askep RI/IGD; pathway khusus RI.
    { value: "konsul", label: "Konsultasi", hidden: !can("konsul.minta", "konsul.jawab", "rme.lihat") },
    { value: "emar", label: "Pemberian Obat", hidden: !can("emar.lihat", "emar.beri", "rme.lihat") || k.jenis === "RJ" },
    { value: "bmhp", label: "BMHP", hidden: !can("bmhp.pakai", "rme.lihat") },
    { value: "askep", label: "Askep", hidden: !can("askep.tulis", "rme.lihat") || k.jenis === "RJ" },
    { value: "pathway", label: "Pathway", hidden: !can("pathway.kelola", "rme.lihat") || k.jenis !== "RI" },
    // Pencatatan KIA & KB (sumber RL 3.6 / 3.7 / 3.16 SIRS 6.3).
    { value: "kia", label: "KIA & KB", hidden: !can("rme.lihat", "rme.tulis") },
    // Laporan USG terstruktur (obstetri/ginekologi/abdomen) — modules/usg.
    { value: "usg", label: "USG", hidden: !can("rme.lihat", "rme.tulis", "radiologi.lihat") },
    // Odontogram hanya di poli gigi & mulut; rehab medik untuk peran KFR (dokter SpKFR / terapis).
    { value: "gigi", label: "Gigi", hidden: !can("odontogram.lihat", "odontogram.tulis") || !isUnitGigi(k.unit_nama) },
    { value: "rehab", label: "Rehab Medik", hidden: !can("rehab.asesmen", "rehab.terapi") },
    { value: "tagihan", label: "Tagihan", icon: <CreditCard />, hidden: !can("kasir.lihat", "rme.lihat") },
    // Riwayat lintas fasyankes dari SATUSEHAT (N3-17) — baca-saja, atas persetujuan pasien.
    { value: "riwayatSatusehat", label: "Riwayat SATUSEHAT", hidden: !can("satusehat_rme.lihat") },
    // Jejak integrasi kunjungan ini: kirim SATUSEHAT per fase + SEP/TaskID/klaim/log bridging BPJS (baca saja).
    { value: "integrasi", label: "Integrasi", icon: <Cable />, hidden: !can(...IZIN_TAB_INTEGRASI) },
    // Kunjungan telekonsultasi (video/chat): transkrip chat + lampiran (bagian RME, baca saja).
    { value: "tele", label: "Telekonsultasi", hidden: k.cara_masuk !== "TELEKONSULTASI" || !can("rme.lihat", "telekonsultasi.lihat", "telekonsultasi.layani", "telekonsultasi.kelola") },
  ];
  // Tab dari URL (?tab=resep) yang tersembunyi untuk peran ini → kembali ke Ringkasan (jangan render panel yang
  // memanggil API tanpa izin → 403, mis. kasir membuka tautan ?tab=resep / ?tab=ttv).
  const tabAktif = tabItems.some((t) => t.value === state.tab && !t.hidden) ? state.tab : "ringkasan";

  const cetak = (path: string) => window.open(path, "_blank", "noopener");
  const menuItem = "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-surface-2";

  return (
    <div className="space-y-5">
      <Link href={backHref} className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> {JENIS[k.jenis]}
      </Link>

      {/* ===== Header pasien (sticky) ===== */}
      <div className="sticky top-16 z-20 -mx-4 bg-bg/90 px-4 pb-2 pt-1 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <Card className="p-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex min-w-0 items-center gap-4">
              <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-primary-600 text-lg font-extrabold text-white">{k.pasien_nama?.slice(0, 1)}</div>
              <div className="min-w-0">
                <h1 className="flex flex-wrap items-center gap-2 text-lg font-extrabold tracking-tight">
                  {k.pasien_nama}
                  <StatusBadge status={k.status} />
                  {k.jenis === "IGD" && <TriaseBadge level={k.triase_level} />}
                </h1>
                <p className="text-[13px] text-muted">
                  <Link href={`/pasien/${k.pasien_id}`} className="tabular font-semibold text-primary-700 hover:underline dark:text-primary-300">
                    RM {k.no_rm}
                  </Link>{" "}
                  · {jenisKelamin(k.jenis_kelamin)} · {k.umur?.teks ?? umur(k.tanggal_lahir)} · <span className="tabular">{k.no_registrasi}</span>
                  {bisaProfil && (
                    <>
                      {" · "}
                      <button
                        type="button"
                        onClick={() => {
                          setProfilTerpasang(true);
                          setDialog("profil");
                        }}
                        className="inline-flex items-center gap-1 font-semibold text-primary-700 hover:underline dark:text-primary-300"
                      >
                        <IdCard className="size-3.5" /> Profil pasien
                      </button>
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {aktif && (k.status === "MENUNGGU" || k.status === "TRIASE") && bisaLayani && (
                <Button size="sm" icon={<Play />} onClick={onMulai} loading={mulai.isPending}>
                  Mulai Layani
                </Button>
              )}
              {aktif && k.jenis !== "RI" && can("rawat_inap.kelola_bed", "pendaftaran.tambah") && (
                <Button size="sm" variant="outline" icon={<BedDouble />} onClick={() => setDialog("admit")}>
                  Rawat Inapkan
                </Button>
              )}
              {aktif && k.jenis === "RI" && can("rawat_inap.kelola_bed") && (
                <Button size="sm" variant="outline" icon={<ArrowRightLeft />} onClick={() => setDialog("pindah")}>
                  Pindah Bed
                </Button>
              )}
              {aktif && bisaLayani && k.status === "DILAYANI" && (
                <Button size="sm" variant="secondary" icon={<LogOut />} onClick={() => setDialog("pulang")}>
                  Pulangkan
                </Button>
              )}
              {/* Rujuk ke RS lain (RJ/IGD/RI): rujukan BPJS/umum/gawat darurat, surat rujukan, SATUSEHAT, lalu pulang "Dirujuk". */}
              {aktif && k.status === "DILAYANI" && can("rujukan.kelola") && (
                <Button size="sm" variant="outline" icon={<Send />} onClick={() => setDialog("rujuk")}>
                  Rujuk
                </Button>
              )}
              {/* Flowsheet intensif untuk pasien di ruang ICU/HCU/NICU/PICU/ICCU. */}
              {k.jenis === "RI" && UNIT_INTENSIF.includes(k.unit_jenis ?? "") && can("icu.lihat") && (
                <Link href={`/icu/${k.id}`} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-semibold text-fg hover:bg-surface-2">
                  <MonitorDot className="size-4" /> Flowsheet ICU
                </Link>
              )}
              {/* Panggil tim reaksi cepat (RRT) / Code Blue dengan pasien ini sudah terpilih. */}
              {aktif && can("rrt.aktifkan", "rrt.respon") && (
                <Button size="sm" variant="danger" icon={<Siren />} onClick={() => setDialog("rrt")}>
                  Panggil RRT
                </Button>
              )}
              {/* [BPJS] Riwayat pelayanan lintas faskes (iCare JKN) untuk pasien JKN. */}
              {k.penjamin_jenis === "BPJS" && <IcareButton noKartu={k.no_kartu} kunjunganId={k.id} />}
              {/* [BPJS] Terbitkan SEP (RJ/IGD/RI ber-SPRI) atau cetak SEP kunjungan ini. */}
              {k.penjamin_jenis === "BPJS" && <SepKunjunganButton kunjunganId={k.id} noSep={k.no_sep} />}
              {/* [Monitoring biaya JKN] biaya berjalan vs estimasi tarif klaim */}
              {k.penjamin_jenis === "BPJS" && <BiayaJknChip kunjunganId={k.id} />}
              <Dropdown.Root>
                <Dropdown.Trigger asChild>
                  <Button size="sm" variant="outline" icon={<Printer />}>
                    Cetak
                  </Button>
                </Dropdown.Trigger>
                <Dropdown.Portal>
                  <Dropdown.Content align="end" sideOffset={6} className="z-50 min-w-52 rounded-xl border border-border bg-surface p-1 shadow-pop">
                    <Dropdown.Item className={menuItem} onSelect={() => cetak(`/cetak/resume/${k.id}`)}>
                      <FileHeart className="size-4" /> Resume medis
                    </Dropdown.Item>
                    <Dropdown.Item className={menuItem} onSelect={() => cetak(`/cetak/cppt/${k.id}`)}>
                      <NotebookPen className="size-4" /> CPPT
                    </Dropdown.Item>
                    {k.jenis === "IGD" && (
                      <Dropdown.Item className={menuItem} onSelect={() => cetak(`/cetak/triase/${k.id}`)}>
                        <Siren className="size-4" /> Lembar triase
                      </Dropdown.Item>
                    )}
                    {/* Dokumen tambahan (modul dokumen): observasi TTV/EWS, RM 1, partograf, gelang SKP 1, label identitas. */}
                    <Dropdown.Item className={menuItem} onSelect={() => cetak(`/cetak/observasi/${k.id}`)}>
                      <HeartPulse className="size-4" /> Lembar observasi TTV & EWS
                    </Dropdown.Item>
                    {k.jenis === "RI" && (
                      <Dropdown.Item className={menuItem} onSelect={() => cetak(`/cetak/ringkasan-masuk-keluar/${k.id}`)}>
                        <FileStack className="size-4" /> Ringkasan masuk & keluar (RM 1)
                      </Dropdown.Item>
                    )}
                    {k.jenis_kelamin === "P" && k.jenis !== "RJ" && (
                      <Dropdown.Item className={menuItem} onSelect={() => cetak(`/cetak/partograf/${k.id}`)}>
                        <Baby className="size-4" /> Partograf
                      </Dropdown.Item>
                    )}
                    <Dropdown.Item className={menuItem} onSelect={() => cetak(`/cetak/gelang/${k.id}`)}>
                      <Tag className="size-4" /> Gelang identitas
                    </Dropdown.Item>
                    <Dropdown.Item className={menuItem} onSelect={() => cetak(`/cetak/label-pasien/${k.pasien_id}`)}>
                      <Sticker className="size-4" /> Label identitas (stiker)
                    </Dropdown.Item>
                  </Dropdown.Content>
                </Dropdown.Portal>
              </Dropdown.Root>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-4 border-t border-border pt-3 sm:grid-cols-3 lg:grid-cols-6">
            <Meta label="Unit">{k.unit_nama}</Meta>
            <Meta label="DPJP">{k.dokter_nama ?? "-"}</Meta>
            <Meta label="Penjamin">
              {/* Nama penjamin boleh terpotong, tombol "Ubah" selalu terlihat. */}
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate" title={`${k.penjamin_nama ?? ""}${k.no_sep ? ` · SEP ${k.no_sep}` : ""}`}>
                  {k.penjamin_nama}
                  {k.no_sep ? ` · SEP ${k.no_sep}` : ""}
                </span>
                {can("pendaftaran.ubah") && k.status !== "BATAL" && (
                  <button type="button" className="shrink-0 text-xs font-semibold text-primary-700 hover:underline dark:text-primary-300" onClick={() => setDialog("penjamin")} aria-label="Ubah penjamin / SEP">
                    Ubah
                  </button>
                )}
              </span>
            </Meta>
            {k.jenis === "RI" ? <Meta label="Bed / kelas">{k.bed_nama ?? "-"}{k.kelas_nama ? ` · ${k.kelas_nama}` : ""}</Meta> : <Meta label="Antrean">{k.antrean_kode ?? "-"}</Meta>}
            <Meta label="Masuk">{tanggalJam(k.waktu_daftar)}</Meta>
            <Meta label={k.status === "SELESAI" ? "Pulang" : "Keluhan"}>{k.status === "SELESAI" ? tanggalJam(k.waktu_selesai) : k.keluhan_utama ?? "-"}</Meta>
          </div>

          {/* Alergi TERSTRUKTUR (P1-09): banner dari baris pasien_alergi + kajian NKA; klik → laci panel alergi
              (tambah/ubah/verifikasi). Tanpa izin/gagal memuat → ringkasan teks k.alergi seperti sebelumnya. */}
          <div className="mt-3 empty:hidden">
            <AlergiBanner pasienId={k.pasien_id} fallback={k.alergi} kunjunganId={k.id} />
          </div>
        </Card>
      </div>

      {!writable && (
        <Alert tone="info" title="Mode baca saja">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="size-3.5" />
            {k.status === "BATAL"
              ? "Kunjungan dibatalkan."
              : k.status === "SELESAI" && !isWritable(k)
                ? `Kunjungan sudah selesai lebih dari ${GRACE_HOURS} jam sehingga rekam medis terkunci.`
                : "Akun Anda tidak memiliki izin menulis rekam medis."}
          </span>
        </Alert>
      )}

      {/* Arahkan kursor / fokus ke tombol tab → modul panel tab itu diunduh lebih dulu (pindah tab instan). */}
      <div onPointerOver={muatTabDariEvent} onFocusCapture={muatTabDariEvent}>
        <Tabs
          value={tabAktif}
          onValueChange={(tab) => setState({ tab })}
          items={tabItems}
        >
          <TabPanel value="ringkasan">
            {klinis ? (
              <RingkasanTab kunjungan={k} onNavigate={(tab) => setState({ tab })} />
            ) : (
              <Alert tone="info" title="Isi rekam medis hanya untuk tenaga kesehatan">
                Peran Anda dapat melihat data kunjungan ini, tetapi tidak memiliki akses ke rekam medis klinis (izin rme.lihat).
              </Alert>
            )}
          </TabPanel>
          <TabPanel value="ttv">
            <IsiTab>
              <TtvTab kunjunganId={k.id} writable={writable} userId={user?.id} />
            </IsiTab>
          </TabPanel>
          {k.jenis === "IGD" && (
            <TabPanel value="triase">
              <IsiTab>
                <TriaseTab kunjungan={k} writable={writable} />
                {/* Waktu tanggap IGD: kedatangan → triase → dokter → keputusan → keluar (indikator mutu). */}
                {can("igd.lihat", "mutu.lihat") && (
                  <div className="mt-5">
                    <WaktuIgdPanel kid={k.id} />
                  </div>
                )}
              </IsiTab>
            </TabPanel>
          )}
          <TabPanel value="asesmen">
            <IsiTab>
              <AsesmenTab kunjungan={k} writable={writable} userId={user?.id} />
            </IsiTab>
          </TabPanel>
          <TabPanel value="cppt">
            <IsiTab>
              <CpptTab kunjungan={k} writable={writable} />
            </IsiTab>
          </TabPanel>
          <TabPanel value="diagnosa">
            <IsiTab>
              <DiagnosaTab kunjunganId={k.id} writable={writable} />
              <div className="mt-5">
                <KlinisTerkodePanel kunjunganId={k.id} writable={writable} />
              </div>
            </IsiTab>
          </TabPanel>
          <TabPanel value="tindakan">
            <IsiTab>
              <TindakanTab kunjunganId={k.id} writable={writable} />
            </IsiTab>
          </TabPanel>
          <TabPanel value="penunjang">
            <IsiTab>
              <OrderPanel kunjungan={k} />
            </IsiTab>
          </TabPanel>
          <TabPanel value="resep">
            <IsiTab>
              <ResepPanel kunjungan={k} />
            </IsiTab>
          </TabPanel>
          {/* Panel modul pelayanan lanjut */}
          <TabPanel value="consent">
            <IsiTab>
              <ConsentPanel kunjungan={k} />
            </IsiTab>
          </TabPanel>
          <TabPanel value="operasi">
            <IsiTab>
              <OperasiPanel kunjungan={k} />
            </IsiTab>
          </TabPanel>
          <TabPanel value="gizi">
            <IsiTab>
              <GiziPanel kunjungan={k} />
            </IsiTab>
          </TabPanel>
          {/* Panel modul klinis lanjut */}
          <TabPanel value="konsul">
            <IsiTab>
              <KonsulPanel kunjungan={k} writable={writable} />
            </IsiTab>
          </TabPanel>
          <TabPanel value="emar">
            <IsiTab>
              {/* eMAR boleh ditulis perawat walau tanpa rme.tulis (izin emar.beri dicek di panel) */}
              <EmarPanel kunjunganId={k.id} writable={isWritable(k)} tanggalLahir={k.tanggal_lahir} />
            </IsiTab>
          </TabPanel>
          <TabPanel value="bmhp">
            <IsiTab>
              <BmhpPanel kunjungan={k} writable={isWritable(k)} />
            </IsiTab>
          </TabPanel>
          <TabPanel value="askep">
            <IsiTab>
              <AskepPanel kunjunganId={k.id} writable={isWritable(k)} />
            </IsiTab>
          </TabPanel>
          <TabPanel value="pathway">
            <IsiTab>
              <PathwayPanel kunjunganId={k.id} writable={writable} />
            </IsiTab>
          </TabPanel>
          <TabPanel value="kia">
            <IsiTab>
              {bayiBaruLahir(k) && <BblPanel pasienId={k.pasien_id} kunjunganId={k.id} writable={writable} />}
              <KiaPanel kunjunganId={k.id} writable={writable} />
              {usiaTahunKunjungan(k) !== null && usiaTahunKunjungan(k)! < 18 && can("imunisasi.lihat", "imunisasi.catat", "rme.lihat") && (
                <JadwalImunisasiCard pasienId={k.pasien_id} writable={writable && can("imunisasi.catat")} />
              )}
            </IsiTab>
          </TabPanel>
          <TabPanel value="usg">
            <IsiTab>
              <UsgPanel kunjunganId={k.id} writable={writable} />
            </IsiTab>
          </TabPanel>
          <TabPanel value="gigi">
            <IsiTab>
              <OdontogramPanel kunjungan={k} writable={isWritable(k)} />
            </IsiTab>
          </TabPanel>
          <TabPanel value="rehab">
            <IsiTab>
              <RehabPanel kunjungan={k} writable={isWritable(k)} />
            </IsiTab>
          </TabPanel>
          <TabPanel value="tagihan">
            <IsiTab>
              {k.jenis === "RI" && aktif && can("rawat_inap.lihat", "kasir.lihat") && <HitungKamarBar kunjunganId={k.id} />}
              <TagihanPanel kunjungan={k} />
            </IsiTab>
          </TabPanel>
          <TabPanel value="riwayatSatusehat">
            <IsiTab>
              <RiwayatSatusehatPanel kunjungan={k} />
            </IsiTab>
          </TabPanel>
          <TabPanel value="integrasi">
            <IsiTab>
              <IntegrasiTab kunjungan={k} />
            </IsiTab>
          </TabPanel>
          {k.cara_masuk === "TELEKONSULTASI" && (
            <TabPanel value="tele">
              <IsiTab>
                <TeleTranskripPanel kunjunganId={k.id} />
              </IsiTab>
            </TabPanel>
          )}
        </Tabs>
      </div>

      <PulangDialog
        open={dialog === "pulang" || dialog === "pulangRujuk"}
        onOpenChange={(o) => !o && setDialog(null)}
        kunjungan={k}
        diagnosaCount={diagnosa.data?.length ?? 0}
        caraAwal={dialog === "pulangRujuk" ? "DIRUJUK" : undefined}
        onRujuk={can("rujukan.kelola") ? () => setDialog("rujuk") : undefined}
      />
      {dialog === "rujuk" && (
        <Suspense fallback={null}>
          <RujukKeluarDialog open onOpenChange={(o) => !o && setDialog(null)} kunjungan={k} onPulangkan={bisaLayani ? () => setDialog("pulangRujuk") : undefined} />
        </Suspense>
      )}
      <AdmitDialog
        open={dialog === "admit"}
        onOpenChange={(o) => !o && setDialog(null)}
        defaults={{ asal: { id: k.id, no_registrasi: k.no_registrasi, pasien_nama: k.pasien_nama, penjamin_id: k.penjamin_id, dokter_id: k.dokter_id, keluhan_utama: k.keluhan_utama, no_kartu: k.no_kartu } }}
      />
      {dialog === "penjamin" && <UbahPenjaminDialog kunjunganId={k.id} open onOpenChange={(o) => !o && setDialog(null)} />}
      {dialog === "rrt" && (
        <AktivasiRrtDialog open onOpenChange={(o) => !o && setDialog(null)} kunjungan={{ id: k.id, pasien_nama: k.pasien_nama, no_rm: k.no_rm, unit_nama: k.unit_nama }} />
      )}
      {profilTerpasang && bisaProfil && (
        <Suspense fallback={null}>
          <ProfilPasienDrawer pasienId={k.pasien_id} kunjunganId={k.id} open={dialog === "profil"} onOpenChange={(o) => !o && setDialog(null)} />
        </Suspense>
      )}
      {k.jenis === "RI" && <PindahBedDialog open={dialog === "pindah"} onOpenChange={(o) => !o && setDialog(null)} kunjunganId={k.id} bedSekarang={k.bed_nama} />}
    </div>
  );
}

/** Bayi baru lahir/neonatus (≤35 hari atau lahir di RS) → panel BBL (skrining KMK 84/2026, KN1–KN3). */
function bayiBaruLahir(k: { cara_masuk?: string | null; tanggal_lahir?: string | null }) {
  if (k.cara_masuk === "LAHIR_DI_RS") return true;
  if (!k.tanggal_lahir) return false;
  const lahir = new Date(`${String(k.tanggal_lahir).slice(0, 10)}T00:00:00`);
  return Number.isFinite(lahir.getTime()) && (Date.now() - lahir.getTime()) / 86_400_000 <= 35;
}

/** Usia pasien (tahun penuh) saat ini — panel anak (imunisasi, tumbuh kembang) hanya untuk < 18 tahun. */
function usiaTahunKunjungan(k: { tanggal_lahir?: string | null }) {
  if (!k.tanggal_lahir) return null;
  const [y, m, d] = String(k.tanggal_lahir).slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return null;
  const now = new Date();
  return now.getFullYear() - y - (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d) ? 1 : 0);
}
