"use client";

/**
 * AKUN portal pasien — data diri (disamarkan), persetujuan notifikasi WA/email, tautan Privasi & Data Saya
 * (hak subjek data UU 27/2022), keluar.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { ChevronRight, LogOut, ShieldCheck, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/input";
import { Alert } from "@/components/ui/feedback";
import { portalApi, type Profil } from "./portal-api";
import { PortalCard, PortalTitle, usePortalProfil } from "./portal-shell";
import { PemilihBahasa, usePortalI18n } from "./i18n";
import { KeamananAkunPortal } from "./portal-keamanan";

export function PortalAkun() {
  const router = useRouter();
  const qc = useQueryClient();
  const { t, tanggal, galat } = usePortalI18n();
  const { data: me } = usePortalProfil();
  const [saving, setSaving] = useState(false);

  if (!me) return null;

  const izin = me.notifikasi;
  const ubahIzin = async (patch: Partial<NonNullable<Profil["notifikasi"]>>) => {
    if (!izin) return;
    const next = { ...izin, ...patch };
    setSaving(true);
    try {
      await portalApi.put("/preferensi", next);
      qc.setQueryData<Profil>(["portal", "me"], { ...me, notifikasi: next });
      toast.success(t("Preferensi disimpan", "Preferences saved"));
    } catch (e) {
      toast.error(galat(e));
    } finally {
      setSaving(false);
    }
  };

  const keluar = async () => {
    try {
      await portalApi.post("/logout");
    } catch {
      // tetap keluar di sisi klien
    }
    qc.removeQueries({ queryKey: ["portal"] });
    router.replace("/portal");
  };

  return (
    <>
      <PortalTitle title={t("Akun Saya", "My Account")} />
      <PortalCard className="mb-4">
        <p className="text-lg font-extrabold">{me.nama}</p>
        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
          {[
            [t("No. RM", "MR no."), me.no_rm],
            [t("Tanggal lahir", "Date of birth"), tanggal(me.tanggal_lahir)],
            [t("Jenis kelamin", "Sex"), me.jenis_kelamin === "L" ? t("Laki-laki") : me.jenis_kelamin === "P" ? t("Perempuan") : "-"],
            [t("NIK", "NIK (national ID)"), me.nik ?? "-"],
            [t("No. BPJS", "BPJS no."), me.no_bpjs ?? "-"],
            [t("No. HP", "Mobile no."), me.no_hp ?? "-"],
            [t("Email", "Email"), me.email ?? "-"],
          ].map(([l, v]) => (
            <div key={l}>
              <dt className="text-xs text-muted">{l}</dt>
              <dd className="tabular font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-xs text-subtle">{t("Perubahan data diri dilakukan di loket pendaftaran dengan menunjukkan identitas.", "Personal details can be changed at the registration desk by showing your ID.")}</p>
      </PortalCard>

      {!me.konteks && <KeamananAkunPortal />}

      <PortalCard className="mb-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-bold">{t("Bahasa", "Language")}</p>
          <p className="text-sm text-muted">{t("Bahasa tampilan portal di perangkat ini.", "Portal display language on this device.")}</p>
        </div>
        <PemilihBahasa />
      </PortalCard>

      {izin ? (
        <PortalCard className="mb-4">
          <p className="mb-1 font-bold">{t("Pemberitahuan", "Notifications")}</p>
          <p className="mb-4 text-sm text-muted">
            {t(
              "Pengingat kontrol, giliran antrean, obat siap diambil, hasil pemeriksaan, survei, dan informasi tagihan. Balas STOP di WhatsApp untuk berhenti kapan saja.",
              "Follow-up reminders, queue turns, medication ready for pick-up, test results, surveys and billing information. Reply STOP on WhatsApp to unsubscribe at any time. Messages are sent in Indonesian.",
            )}
          </p>
          <div className="space-y-4">
            <Switch checked={izin.izin_wa} disabled={saving || !me.no_hp} onChange={(v) => ubahIzin({ izin_wa: v })} label={t("Terima via WhatsApp", "Receive via WhatsApp")} />
            <Switch checked={izin.izin_email} disabled={saving || !me.email} onChange={(v) => ubahIzin({ izin_email: v })} label={t("Terima via email", "Receive via email")} />
          </div>
          <Alert tone="info" className="mt-4">{t("Kode masuk portal tetap dikirim saat Anda memintanya, walau pemberitahuan dimatikan.", "Portal sign-in codes are still sent when you request them, even if notifications are turned off.")}</Alert>
        </PortalCard>
      ) : (
        <Alert tone="info" className="mb-4">{t("Anda sedang membuka data pasien sebagai keluarga. Pengaturan pemberitahuan dan hak atas data pribadi hanya dapat diubah oleh pasien sendiri.", "You are viewing a patient's data as a family member. Notification settings and personal data rights can only be changed by the patients themselves.")}</Alert>
      )}

      {!me.konteks && (
        <Link href="/portal/keluarga" className="mb-4 flex items-center gap-3 rounded-2xl border border-border bg-surface p-4 shadow-soft transition-colors hover:border-primary-300 active:bg-surface-2">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-500"><Users className="size-5" /></span>
          <span className="min-w-0 flex-1">
            <span className="block font-bold">{t("Akses Keluarga", "Family Access")}</span>
            <span className="block text-sm text-muted">{t("Izinkan keluarga membantu (antrean, booking, resep ulang) atau buka data keluarga yang Anda dampingi", "Let family members help (queue, bookings, repeat prescriptions) or open the records of a family member you assist")}</span>
          </span>
          <ChevronRight className="size-5 shrink-0 text-subtle" />
        </Link>
      )}

      {!me.konteks && <Link href="/portal/privasi" className="mb-4 flex items-center gap-3 rounded-2xl border border-border bg-surface p-4 shadow-soft transition-colors hover:border-primary-300 active:bg-surface-2">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary-700 dark:text-primary-300"><ShieldCheck className="size-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block font-bold">{t("Privasi & Data Saya", "Privacy & My Data")}</span>
          <span className="block text-sm text-muted">{t("Minta salinan rekam medis, koreksi data, kontak petugas pelindungan data", "Request a copy of your medical record, correct your data, contact the data protection officer")}</span>
        </span>
        <ChevronRight className="size-5 shrink-0 text-subtle" />
      </Link>}

      <Button variant="danger-ghost" size="lg" className="w-full" icon={<LogOut />} onClick={keluar}>{t("Keluar", "Sign out")}</Button>
    </>
  );
}
