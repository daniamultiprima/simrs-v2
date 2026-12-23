"use client";

/**
 * BERANDA & ANTREAN portal pasien.
 */
import Link from "next/link";
import { Baby, BookOpen, CalendarPlus, ChevronRight, FileText, FlaskConical, History, ListOrdered, MessageSquareWarning, Pill, Receipt, Repeat, Syringe, Users, Video } from "lucide-react";
import { hariIni } from "@/lib/standar";
import { cn } from "@/lib/cn";
import { Badge } from "@/components/ui/badge";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { bolehFitur, usePortalQuery, type AntreanSaya, type BookingSaya, type HakKeluarga } from "./portal-api";
import { PortalCard, PortalTitle, usePortalProfil } from "./portal-shell";
import { usePortalI18n, type PortalI18n } from "./i18n";

const MENU: { href: string; label: [string, string]; icon: typeof CalendarPlus; tone: string; hak: HakKeluarga | null; sendiri?: boolean }[] = [
  { href: "/portal/booking/baru", label: ["Booking poli", "Book a clinic"], icon: CalendarPlus, tone: "bg-primary-soft text-primary-700 dark:text-primary-300", hak: "BOOKING" },
  // N3-03: telekonsultasi video (booking, persetujuan telemedis, masuk ruang).
  { href: "/portal/telekonsultasi", label: ["Telekonsultasi", "Teleconsultation"], icon: Video, tone: "bg-accent-soft text-accent-500", hak: "BOOKING" },
  { href: "/portal/antrean", label: ["Antrean saya", "My queue"], icon: ListOrdered, tone: "bg-info-soft text-info", hak: "ANTREAN" },
  { href: "/portal/hasil", label: ["Hasil lab/radiologi", "Lab/radiology results"], icon: FlaskConical, tone: "bg-success-soft text-success", hak: "HASIL" },
  { href: "/portal/riwayat", label: ["Riwayat berobat", "Visit history"], icon: History, tone: "bg-accent-soft text-accent-500", hak: "RIWAYAT" },
  // Jadwal & kartu imunisasi anak (KMK 1098/2024) — wali lewat akses keluarga hak RIWAYAT.
  { href: "/portal/imunisasi", label: ["Imunisasi anak", "Child immunization"], icon: Syringe, tone: "bg-primary-soft text-primary-700 dark:text-primary-300", hak: "RIWAYAT" },
  { href: "/portal/tumbuh-kembang", label: ["Tumbuh kembang anak", "Child growth"], icon: Baby, tone: "bg-success-soft text-success", hak: "RIWAYAT" },
  { href: "/portal/tagihan", label: ["Tagihan", "Bills"], icon: Receipt, tone: "bg-warning-soft text-warning", hak: "TAGIHAN" },
  { href: "/portal/surat", label: ["Surat keterangan", "Medical letters"], icon: FileText, tone: "bg-surface-2 text-fg", hak: "SURAT" },
  // N3-07
  { href: "/portal/resep-ulang", label: ["Resep ulang obat", "Repeat prescription"], icon: Repeat, tone: "bg-primary-soft text-primary-700 dark:text-primary-300", hak: "RESEP_ULANG" },
  { href: "/portal/pengingat", label: ["Pengingat obat", "Medication reminders"], icon: Pill, tone: "bg-success-soft text-success", hak: "PENGINGAT" },
  { href: "/portal/edukasi", label: ["Edukasi kesehatan", "Health education"], icon: BookOpen, tone: "bg-info-soft text-info", hak: null },
  { href: "/portal/komplain", label: ["Pengaduan", "Complaints"], icon: MessageSquareWarning, tone: "bg-danger-soft text-danger", hak: "KOMPLAIN" },
  { href: "/portal/keluarga", label: ["Akses keluarga", "Family access"], icon: Users, tone: "bg-accent-soft text-accent-500", hak: null, sendiri: true },
];

/** "±12 menit" / "segera" / null (sesuai bahasa aktif). */
export const teksEstimasi = (m: number | null | undefined, t: PortalI18n["t"]) =>
  m == null ? null : m <= 0 ? t("segera", "shortly") : t("±{m} menit", "±{m} min", { m });

export function PortalBeranda() {
  const { t, tanggalHari } = usePortalI18n();
  const { data: me } = usePortalProfil();
  const { data: antrean } = usePortalQuery<AntreanSaya[]>(["antrean"], "/antrean", { refetchInterval: 30_000, enabled: Boolean(me) && bolehFitur(me, "ANTREAN") });
  const { data: booking } = usePortalQuery<BookingSaya[]>(["booking"], "/booking", { enabled: Boolean(me) && bolehFitur(me, "BOOKING") });
  // Pesan chat dokter yang belum dibaca → lencana di menu Telekonsultasi.
  const { data: chatBaru } = usePortalQuery<{ jumlah: number }>(["tele", "chat", "belum-dibaca"], "/telekonsultasi/chat/belum-dibaca", { refetchInterval: 30_000, enabled: Boolean(me) && bolehFitur(me, "BOOKING") });
  const menu = MENU.filter((m) => (m.sendiri ? !me?.konteks : !m.hak || bolehFitur(me, m.hak)));
  const today = hariIni(); // tanggal zona RS (toISOString = UTC → salah sebelum 07.00 WIB)
  const mendatang = (booking ?? []).filter((b) => b.status === "DIPESAN" && b.tanggal.slice(0, 10) >= today).slice(0, 2);
  const jam = new Date().getHours();
  const sapa = jam < 11 ? t("Selamat pagi", "Good morning") : jam < 15 ? t("Selamat siang", "Good afternoon") : jam < 19 ? t("Selamat sore", "Good afternoon") : t("Selamat malam", "Good evening");
  const est = antrean?.length ? teksEstimasi(antrean[0].estimasi_menit, t) : null;

  return (
    <>
      <div className="mb-6 rounded-3xl bg-gradient-to-br from-primary-600 to-primary-800 p-5 text-white shadow-soft">
        <p className="text-sm opacity-80">{sapa},</p>
        <p className="text-xl font-extrabold">{me?.nama}</p>
        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          <span className="rounded-lg bg-white/15 px-2 py-1">RM {me?.no_rm}</span>
          {me?.peserta_jkn && <span className="rounded-lg bg-white/15 px-2 py-1">{t("Peserta JKN", "JKN member")}</span>}
        </div>
      </div>

      {me?.alergi && <Alert tone="warning" className="mb-5" title={t("Catatan alergi", "Allergy notes")}>{me.alergi}</Alert>}

      {(antrean?.length ?? 0) > 0 && (
        <Link href="/portal/antrean" className="mb-5 flex items-center gap-4 rounded-2xl border border-info/30 bg-info-soft p-4">
          <ListOrdered className="size-6 shrink-0 text-info" />
          <div className="flex-1">
            <p className="text-sm font-bold">{t("Antrean hari ini:", "Today's queue:")} <span className="tabular">{antrean![0].kode}</span></p>
            <p className="text-xs text-muted">
              {antrean![0].status === "DIPANGGIL"
                ? t("Anda sedang dipanggil!", "You are being called!")
                : antrean![0].obat
                  ? antrean![0].obat.status === "SIAP_DIAMBIL"
                    ? t("Obat siap diambil", "Your medication is ready for pick-up")
                    : `${t("Obat sedang disiapkan", "Your medication is being prepared")}${est ? `, ${t("perkiraan", "estimated")} ${est}` : ""}`
                  : `${t("{n} orang di depan Anda", "{n} people ahead of you", { n: antrean![0].di_depan })}${est ? ` · ${t("perkiraan", "estimated")} ${est}` : ""}`}
            </p>
          </div>
          <ChevronRight className="size-5 text-muted" />
        </Link>
      )}

      <div className="mb-6 grid grid-cols-3 gap-3">
        {menu.map(({ href, label, icon: Icon, tone }) => (
          <Link key={href} href={href} className="relative flex flex-col items-center gap-2 rounded-2xl border border-border bg-surface p-3 text-center shadow-soft transition-colors active:bg-surface-2">
            {href === "/portal/telekonsultasi" && (chatBaru?.jumlah ?? 0) > 0 && (
              <span className="absolute right-2 top-2 grid h-5 min-w-5 place-items-center rounded-full bg-success px-1.5 text-[11px] font-bold text-white" aria-label={t("pesan baru", "new messages")}>{chatBaru!.jumlah}</span>
            )}
            <span className={cn("grid size-11 place-items-center rounded-xl", tone)}><Icon className="size-5" /></span>
            <span className="text-xs font-semibold leading-tight">{t(label[0], label[1])}</span>
          </Link>
        ))}
      </div>

      {bolehFitur(me, "BOOKING") && (<>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-base font-bold">{t("Booking mendatang", "Upcoming bookings")}</h2>
        <Link href="/portal/booking" className="text-sm font-semibold text-primary-600">{t("Semua", "All")}</Link>
      </div>
      {!booking ? (
        <Skeleton className="h-24 rounded-2xl" />
      ) : mendatang.length === 0 ? (
        <PortalCard href="/portal/booking/baru" className="flex items-center gap-3 border-dashed text-sm text-muted">
          <CalendarPlus className="size-5 text-primary-600" /> {t("Belum ada booking. Pesan jadwal poli sekarang.", "No bookings yet. Book a clinic appointment now.")}
        </PortalCard>
      ) : (
        <div className="space-y-3">
          {mendatang.map((b) => (
            <PortalCard key={b.id} href="/portal/booking">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-bold">{b.unit_nama}</p>
                  <p className="text-sm text-muted">{b.dokter_nama}</p>
                  <p className="mt-1 text-sm">{tanggalHari(b.tanggal)} · {b.jam_mulai.slice(0, 5)}</p>
                </div>
                <div className="text-right">
                  <p className="text-[11px] text-muted">{t("Kode", "Code")}</p>
                  <p className="tabular font-extrabold text-primary-600">{b.kode_booking}</p>
                </div>
              </div>
            </PortalCard>
          ))}
        </div>
      )}
      </>)}
    </>
  );
}

export function PortalAntrean() {
  const { t, jam } = usePortalI18n();
  const { data, isLoading, dataUpdatedAt } = usePortalQuery<AntreanSaya[]>(["antrean"], "/antrean", { refetchInterval: 15_000 });
  return (
    <>
      <PortalTitle title={t("Antrean Saya", "My Queue")} description={t("Diperbarui otomatis setiap 15 detik.", "Updated automatically every 15 seconds.")} />
      {isLoading ? (
        <Skeleton className="h-40 rounded-2xl" />
      ) : !data?.length ? (
        <EmptyState icon={<ListOrdered />} title={t("Tidak ada antrean aktif hari ini", "No active queue today")} description={t("Antrean muncul setelah Anda check-in di anjungan / loket pendaftaran.", "Your queue number appears after you check in at the kiosk / registration desk.")} />
      ) : (
        <div className="space-y-4">
          {data.map((a) => {
            const estA = teksEstimasi(a.estimasi_menit, t);
            return (
            <PortalCard key={a.kode} className={cn("text-center", a.status === "DIPANGGIL" && "border-success ring-2 ring-success/30")}>
              <p className="text-sm text-muted">{a.unit_nama ?? a.jenis}</p>
              <p className="tabular my-2 text-5xl font-extrabold tracking-tight">{a.kode}</p>
              {a.status === "DIPANGGIL" ? (
                <Badge tone="success">{t("Anda sedang dipanggil — segera menuju loket/ruang", "You are being called — please go to the counter/room now")}</Badge>
              ) : a.status === "DILAYANI" ? (
                <Badge tone="info">{t("Sedang dilayani", "Being served")}</Badge>
              ) : a.obat ? (
                a.obat.status === "SIAP_DIAMBIL" ? (
                  <Badge tone="success">{t("Obat siap diambil", "Your medication is ready for pick-up")}</Badge>
                ) : (
                  <p className="text-sm">
                    {a.obat.racikan ? t("Obat racikan sedang disiapkan", "Your compounded medication is being prepared") : t("Obat sedang disiapkan", "Your medication is being prepared")}
                    {estA ? <> — {t("perkiraan", "estimated")} <b>{estA}</b></> : null}
                  </p>
                )
              ) : (
                <>
                  <p className="text-sm"><b className="tabular text-lg">{a.di_depan}</b> {t("orang di depan Anda", "people ahead of you")}</p>
                  {estA && <p className="mt-1 text-sm text-muted">{t("Perkiraan dipanggil", "Estimated call")} <b>{estA}</b></p>}
                </>
              )}
              {a.sedang_dipanggil && a.status === "MENUNGGU" && <p className="mt-3 text-xs text-muted">{t("Sedang dipanggil:", "Now calling:")} <span className="tabular font-semibold">{a.sedang_dipanggil}</span></p>}
            </PortalCard>
            );
          })}
          <p className="text-center text-xs text-subtle">
            {t("Terakhir diperbarui {jam}. Perkiraan dihitung dari rata-rata lama layanan dan dapat berubah.", "Last updated {jam}. Estimates are based on average service times and may change.", { jam: jam(new Date(dataUpdatedAt)) })}
          </p>
        </div>
      )}
    </>
  );
}
