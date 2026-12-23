"use client";

/**
 * Kerangka portal pasien (mobile-first): header ringkas + navigasi bawah.
 * Memastikan sesi portal valid (GET /portal/me); bila tidak → halaman masuk.
 * Teks mengikuti bahasa pilihan pasien (features/portal/i18n.tsx).
 */
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, ClipboardCheck, FlaskConical, Home, ListOrdered, UserRound, Users } from "lucide-react";
import { cn } from "@/lib/cn";
import { useBranding } from "@/components/providers/branding";
import { Spinner } from "@/components/ui/feedback";
import { ConfirmProvider } from "@/components/ui/confirm";
import { PORTAL_EXPIRED_EVENT, PORTAL_KONTEKS_EVENT, portalApi, usePortalQuery, type Profil } from "./portal-api";
import { PemilihBahasa, usePortalI18n } from "./i18n";
import { TeleCallHostPortal } from "@/features/telekonsultasi/tele-call-portal";

// Label navigasi: [Indonesia, Inggris]. "Hasil MCU" → halaman /portal/mcu (persetujuan & hasil MCU karyawan).
const NAV = [
  { href: "/portal/beranda", label: ["Beranda", "Home"], icon: Home },
  { href: "/portal/booking", label: ["Booking", "Booking"], icon: CalendarPlus },
  { href: "/portal/antrean", label: ["Antrean", "Queue"], icon: ListOrdered },
  { href: "/portal/hasil", label: ["Hasil", "Results"], icon: FlaskConical },
  { href: "/portal/mcu", label: ["Hasil MCU", "MCU results"], icon: ClipboardCheck },
  { href: "/portal/akun", label: ["Akun", "Account"], icon: UserRound },
] as const;

export function usePortalProfil() {
  return usePortalQuery<Profil>(["me"], "/me");
}

export function PortalShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const qc = useQueryClient();
  const { t } = usePortalI18n();
  const { rumah_sakit, branding } = useBranding();
  const { data: me, error, isLoading } = usePortalProfil();

  // Sesi habis (401 dari request mana pun) → bersihkan cache & kembali ke halaman masuk.
  useEffect(() => {
    const keluar = () => {
      qc.removeQueries({ queryKey: ["portal"] });
      router.replace("/portal?habis=1");
    };
    window.addEventListener(PORTAL_EXPIRED_EVENT, keluar);
    return () => window.removeEventListener(PORTAL_EXPIRED_EVENT, keluar);
  }, [qc, router]);

  useEffect(() => {
    if (error) router.replace("/portal");
  }, [error, router]);

  // Akses keluarga dicabut/kedaluwarsa saat dipakai → server mengembalikan sesi ke akun sendiri.
  useEffect(() => {
    const berakhir = () => {
      toast.info(t("Akses keluarga sudah tidak berlaku. Anda kembali ke akun sendiri."));
      qc.removeQueries({ queryKey: ["portal"] });
      router.replace("/portal/beranda");
    };
    window.addEventListener(PORTAL_KONTEKS_EVENT, berakhir);
    return () => window.removeEventListener(PORTAL_KONTEKS_EVENT, berakhir);
  }, [qc, router, t]);

  const [kembali, setKembali] = useState(false);
  const keAkunSendiri = async () => {
    setKembali(true);
    try {
      await portalApi.post("/konteks", { akses_id: null });
      qc.removeQueries({ queryKey: ["portal"] });
      router.replace("/portal/beranda");
    } catch {
      toast.error(t("Gagal kembali ke akun sendiri, coba lagi", "Failed to return to your own account, please try again"));
    } finally {
      setKembali(false);
    }
  };

  if (isLoading || !me) return <Spinner className="min-h-dvh" label={t("Memuat portal...", "Loading portal...")} />;

  return (
    <ConfirmProvider>
    <div className="min-h-dvh bg-surface-2/60">
      <header className="sticky top-0 z-20 border-b border-border bg-surface/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-3 px-4">
          {branding.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={branding.logo_url} alt="" className="size-8 rounded-lg object-contain" />
          ) : (
            <div className="grid size-8 place-items-center rounded-lg bg-primary-600 text-sm font-extrabold text-white">{(rumah_sakit.nama_singkat || "RS").slice(0, 2)}</div>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold leading-tight">{rumah_sakit.nama}</p>
            <p className="truncate text-xs text-muted">{t("Portal Pasien", "Patient Portal")}</p>
          </div>
          <PemilihBahasa />
          <span className="tabular hidden rounded-lg sm:inline bg-primary-soft px-2 py-1 text-xs font-semibold text-primary-700 dark:text-primary-300">RM {me.no_rm}</span>
        </div>
        {me.konteks && (
          <div className="border-t border-warning/30 bg-warning-soft">
            <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-2 text-xs">
              <Users className="size-4 shrink-0 text-warning" />
              <p className="flex-1">
                {t("Anda membuka data", "You are viewing the records of")} <b>{me.nama}</b> {t("sebagai keluarga", "as a family member")} ({me.konteks.pemilik_nama}). {t("Setiap akses tercatat.", "Every access is logged.")}
              </p>
              <button type="button" onClick={keAkunSendiri} disabled={kembali} className="shrink-0 font-semibold text-primary-700 underline disabled:opacity-60 dark:text-primary-300">
                {t("Akun saya", "My account")}
              </button>
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-3xl px-4 pb-28 pt-5">{children}</main>

      <nav aria-label={t("Navigasi portal", "Portal navigation")} className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <ul className="mx-auto grid max-w-3xl grid-cols-6">
          {NAV.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <li key={href}>
                <Link href={href} aria-current={active ? "page" : undefined} className={cn("flex h-16 flex-col items-center justify-center gap-1 px-0.5 text-center text-[10px] font-semibold leading-tight transition-colors sm:text-[11px]", active ? "text-primary-600" : "text-muted hover:text-fg")}>
                  <Icon className={cn("size-5 shrink-0", active && "stroke-[2.5]")} />
                  {t(label[0], label[1])}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {/* Panggilan video telekonsultasi (bawaan) melayang — tetap berjalan saat pasien membuka menu lain. */}
      <TeleCallHostPortal />
    </div>
    </ConfirmProvider>
  );
}

/** Judul halaman portal + tombol kembali opsional. */
export function PortalTitle({ title, description, back }: { title: string; description?: ReactNode; back?: string }) {
  const { t } = usePortalI18n();
  return (
    <div className="mb-5">
      {back && <Link href={back} className="mb-2 inline-block text-sm font-semibold text-primary-600">← {t("Kembali", "Back")}</Link>}
      <h1 className="text-xl font-extrabold tracking-tight">{title}</h1>
      {description && <p className="mt-1 text-sm text-muted">{description}</p>}
    </div>
  );
}

/** Kartu daftar portal yang nyaman disentuh (min. tinggi 56px). */
export function PortalCard({ children, href, className }: { children: ReactNode; href?: string; className?: string }) {
  const cls = cn("block rounded-2xl border border-border bg-surface p-4 shadow-soft", href && "transition-colors hover:border-primary-300 active:bg-surface-2", className);
  // `href` portal selalu path internal yang dibangun dari id numerik.
  return href ? <Link href={href} className={cls}>{children}</Link> : <div className={cls}>{children}</div>;
}
