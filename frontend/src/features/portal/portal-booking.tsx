"use client";

/**
 * BOOKING POLI ONLINE (pasien non-JKN; pasien JKN memakai Mobile JKN sesuai ketentuan BPJS).
 * Alur: pilih tanggal → pilih poli & dokter → cara bayar & keluhan → kode booking.
 * Hari-H: check-in di anjungan / loket dengan kode booking.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, CheckCircle2, Clock, Stethoscope } from "lucide-react";
import { rincianGalat } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Select, Textarea } from "@/components/ui/input";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { portalApi, usePortalQuery, type BookingSaya, type Slot } from "./portal-api";
import { PortalCard, PortalTitle, usePortalProfil } from "./portal-shell";
import { usePortalI18n } from "./i18n";

const STATUS: Record<BookingSaya["status"], { label: [string, string]; tone: Tone }> = {
  DIPESAN: { label: ["Terjadwal", "Scheduled"], tone: "info" },
  CHECKIN: { label: ["Sudah check-in", "Checked in"], tone: "success" },
  BATAL: { label: ["Dibatalkan", "Cancelled"], tone: "neutral" },
  TIDAK_DATANG: { label: ["Tidak hadir", "No-show"], tone: "warning" },
};

export function PortalBookingList() {
  const { t, tanggalHari, galat } = usePortalI18n();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data, isLoading } = usePortalQuery<BookingSaya[]>(["booking"], "/booking");

  const batal = async (b: BookingSaya) => {
    if (!(await confirm({ title: t("Batalkan booking?", "Cancel this booking?"), description: `${b.unit_nama}, ${tanggalHari(b.tanggal)}`, tone: "danger", confirmText: t("Batalkan", "Cancel booking"), cancelText: t("Kembali", "Back") }))) return;
    try {
      await portalApi.post(`/booking/${b.id}/batal`);
      toast.success(t("Booking dibatalkan", "Booking cancelled"));
      qc.invalidateQueries({ queryKey: ["portal", "booking"] });
    } catch (e) {
      toast.error(galat(e));
    }
  };

  return (
    <>
      <PortalTitle title={t("Booking Saya", "My Bookings")} description={t("Maksimal 3 booking aktif. Check-in pada hari-H di anjungan atau loket pendaftaran.", "Up to 3 active bookings. Check in on the day at the kiosk or registration desk.")} />
      <Link href="/portal/booking/baru" className="mb-5 flex h-12 items-center justify-center gap-2 rounded-xl bg-primary-600 font-semibold text-white shadow-soft active:bg-primary-700">
        <CalendarPlus className="size-5" /> {t("Booking Baru", "New Booking")}
      </Link>
      {isLoading ? (
        <Skeleton className="h-32 rounded-2xl" />
      ) : !data?.length ? (
        <EmptyState icon={<CalendarPlus />} title={t("Belum ada booking", "No bookings yet")} />
      ) : (
        <div className="space-y-3">
          {data.map((b) => (
            <PortalCard key={b.id}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-bold">{b.unit_nama}</p>
                  <p className="text-sm text-muted">{b.dokter_nama}</p>
                  <p className="mt-1 text-sm">{tanggalHari(b.tanggal)} · {b.jam_mulai.slice(0, 5)}–{b.jam_selesai.slice(0, 5)}</p>
                  <p className="text-xs text-muted">{t("Nomor urut", "Sequence no.")} {b.nomor_urut} · {b.penjamin_nama}</p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <Badge tone={STATUS[b.status].tone}>{t(STATUS[b.status].label[0], STATUS[b.status].label[1])}</Badge>
                  {b.jenis === "TELEKONSULTASI" && (
                    <Link href="/portal/telekonsultasi" className="text-xs font-semibold text-accent-500">
                      {t("Telekonsultasi video →", "Video teleconsultation →")}
                    </Link>
                  )}
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between gap-3 border-t border-border pt-3">
                <div>
                  <p className="text-[11px] text-muted">{t("Kode booking", "Booking code")}</p>
                  <p className="tabular text-lg font-extrabold tracking-wide text-primary-600">{b.kode_booking}</p>
                </div>
                {b.status === "DIPESAN" && <Button size="sm" variant="danger-ghost" onClick={() => batal(b)}>{t("Batalkan", "Cancel")}</Button>}
              </div>
            </PortalCard>
          ))}
        </div>
      )}
    </>
  );
}

export function PortalBookingBaru() {
  const { t, tanggalHari, galat, locale } = usePortalI18n();
  const qc = useQueryClient();
  const { data: me } = usePortalProfil();
  const { data: slots, isLoading } = usePortalQuery<Slot[]>(["jadwal"], "/jadwal");
  const { data: penjamin } = usePortalQuery<{ id: number; nama: string; jenis: string }[]>(["penjamin"], "/penjamin");
  const [tgl, setTgl] = useState<string | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [pj, setPj] = useState("");
  const [keluhan, setKeluhan] = useState("");
  const [loading, setLoading] = useState(false);
  const [hasil, setHasil] = useState<{ kode_booking: string; nomor_urut: number; tanggal: string; jam_mulai: string } | null>(null);

  const tanggalList = useMemo(() => [...new Set((slots ?? []).map((s) => s.tanggal))], [slots]);
  const tanggalAktif = tgl ?? tanggalList[0] ?? null;
  const slotHari = (slots ?? []).filter((s) => s.tanggal === tanggalAktif);
  const pjAktif = pj || String(penjamin?.find((p) => p.jenis === "UMUM")?.id ?? penjamin?.[0]?.id ?? "");

  const pesan = async () => {
    if (!slot || !pjAktif) return;
    setLoading(true);
    try {
      const r = await portalApi.post<{ kode_booking: string; nomor_urut: number; tanggal: string; jam_mulai: string }>("/booking", { jadwal_id: slot.jadwal_id, tanggal: slot.tanggal, penjamin_id: Number(pjAktif), keluhan: keluhan.trim() || null });
      setHasil(r);
      qc.invalidateQueries({ queryKey: ["portal"] });
    } catch (e) {
      const rinci = rincianGalat(e, { kecuali: galat(e) });
      toast.error(`${t("Booking gagal", "Booking failed")}: ${galat(e)}`, rinci ? { description: rinci, classNames: { description: "whitespace-pre-line" } } : undefined);
    } finally {
      setLoading(false);
    }
  };

  if (hasil) {
    return (
      <div className="pt-6 text-center">
        <CheckCircle2 className="mx-auto size-16 text-success" />
        <h1 className="mt-3 text-xl font-extrabold">{t("Booking berhasil", "Booking confirmed")}</h1>
        <p className="mt-1 text-sm text-muted">{slot?.unit_nama} · {slot?.dokter_nama}</p>
        <PortalCard className="mx-auto mt-6 max-w-sm">
          <p className="text-xs text-muted">{t("Kode booking", "Booking code")}</p>
          <p className="tabular my-1 text-3xl font-extrabold tracking-widest text-primary-600">{hasil.kode_booking}</p>
          <p className="text-sm">{tanggalHari(hasil.tanggal)} · {t("mulai", "from")} {hasil.jam_mulai}</p>
          <p className="text-sm text-muted">{t("Nomor urut", "Sequence no.")} {hasil.nomor_urut}</p>
        </PortalCard>
        <Alert tone="info" className="mx-auto mt-5 max-w-sm text-left">{t(
          "Datang 30 menit sebelum jadwal dan check-in dengan kode ini di anjungan atau loket pendaftaran. Bawa kartu identitas & kartu asuransi (bila ada).",
          "Arrive 30 minutes before your appointment and check in with this code at the kiosk or registration desk. Bring your ID (passport/KITAS for foreign nationals) & insurance card (if any).",
        )}</Alert>
        <Link href="/portal/booking" className="mt-6 inline-block font-semibold text-primary-600">{t("Lihat booking saya", "View my bookings")}</Link>
      </div>
    );
  }

  return (
    <>
      <PortalTitle title={t("Booking Poli", "Book a Clinic")} back="/portal/booking" description={t("Pilih tanggal, lalu jadwal dokter yang tersedia.", "Choose a date, then an available doctor schedule.")} />
      {me?.peserta_jkn && <Alert tone="info" className="mb-5">{t("Untuk berobat dengan BPJS Kesehatan, ambil antrean melalui aplikasi Mobile JKN. Booking di sini untuk pasien umum / asuransi.", "To be treated under BPJS Kesehatan, take a queue number via the Mobile JKN app. Bookings here are for self-pay / private insurance patients.")}</Alert>}

      {isLoading ? (
        <Skeleton className="h-48 rounded-2xl" />
      ) : !tanggalList.length ? (
        <EmptyState icon={<Stethoscope />} title={t("Belum ada jadwal tersedia", "No schedules available yet")} description={t("Silakan coba lagi nanti atau hubungi pendaftaran.", "Please try again later or contact registration.")} />
      ) : (
        <>
          <div className="scrollbar-thin -mx-4 mb-5 flex gap-2 overflow-x-auto px-4 pb-1">
            {tanggalList.map((t) => {
              const d = new Date(`${t}T00:00:00`);
              const aktif = t === tanggalAktif;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => { setTgl(t); setSlot(null); }}
                  className={cn("flex min-w-16 shrink-0 flex-col items-center rounded-2xl border px-3 py-2 transition-colors", aktif ? "border-primary-600 bg-primary-600 text-white" : "border-border bg-surface")}
                >
                  <span className="text-[11px] font-semibold opacity-80">{d.toLocaleDateString(locale, { weekday: "short" })}</span>
                  <span className="text-lg font-extrabold">{d.getDate()}</span>
                  <span className="text-[11px] opacity-80">{d.toLocaleDateString(locale, { month: "short" })}</span>
                </button>
              );
            })}
          </div>

          <div className="space-y-3">
            {slotHari.map((s) => {
              const pilih = slot?.jadwal_id === s.jadwal_id && slot.tanggal === s.tanggal;
              const penuh = s.sisa <= 0;
              return (
                <button
                  key={`${s.jadwal_id}-${s.tanggal}`}
                  type="button"
                  disabled={penuh}
                  onClick={() => setSlot(s)}
                  className={cn("w-full rounded-2xl border bg-surface p-4 text-left shadow-soft transition-colors disabled:opacity-50", pilih ? "border-primary-600 ring-2 ring-primary-600/25" : "border-border")}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-bold">{s.unit_nama}</p>
                      <p className="text-sm text-muted">{s.dokter_nama}{s.spesialisasi ? ` · ${s.spesialisasi}` : ""}</p>
                      <p className="mt-1 flex items-center gap-1 text-sm"><Clock className="size-3.5" /> {s.jam_mulai}–{s.jam_selesai}</p>
                    </div>
                    <Badge tone={penuh ? "danger" : s.sisa <= 3 ? "warning" : "success"}>{penuh ? t("Penuh", "Full") : t("Sisa {n}", "{n} left", { n: s.sisa })}</Badge>
                  </div>
                </button>
              );
            })}
          </div>

          {slot && (
            <div className="mt-6 space-y-4 rounded-2xl border border-border bg-surface p-4 shadow-soft">
              <Field label={t("Cara bayar", "Payment method")}>
                <Select value={pjAktif} onChange={(e) => setPj(e.target.value)} options={(penjamin ?? []).map((p) => ({ value: String(p.id), label: p.nama }))} className="h-12" />
              </Field>
              <Field label={t("Keluhan (opsional)", "Complaint (optional)")}>
                <Textarea value={keluhan} onChange={(e) => setKeluhan(e.target.value)} maxLength={300} rows={3} placeholder={t("Tuliskan keluhan singkat", "Briefly describe your complaint")} />
              </Field>
              <Button size="lg" className="w-full" loading={loading} disabled={!pjAktif} onClick={pesan}>
                {t("Pesan", "Book")} {slot.unit_nama} · {tanggalHari(slot.tanggal)}
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
}
