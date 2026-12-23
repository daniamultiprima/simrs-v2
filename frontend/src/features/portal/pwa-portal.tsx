"use client";

/**
 * PWA PORTAL PASIEN — daftarkan service worker (/sw-portal.mjs, cakupan /portal/) dan tawarkan pemasangan:
 *  - Android/Chrome/Edge: tombol "Pasang" memakai event `beforeinstallprompt`.
 *  - iPhone/iPad (Safari): petunjuk "Bagikan → Tambah ke Layar Utama" (iOS tidak punya prompt otomatis).
 * Tidak tampil bila sudah terpasang (display-mode standalone). "Nanti" menyembunyikan tawaran 14 hari.
 */
import { useEffect, useState } from "react";
import { Download, Share, X } from "lucide-react";
import { usePortalI18n } from "./i18n";

type BeforeInstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

const KUNCI_TUNDA = "portal-pwa-tunda-sampai";
const tundaAktif = () => {
  try {
    return Number(localStorage.getItem(KUNCI_TUNDA) ?? 0) > Date.now();
  } catch {
    return false;
  }
};
const sudahTerpasang = () =>
  typeof window !== "undefined" &&
  (window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
const iosSafari = () => {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  return ios && /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS/i.test(ua);
};

export function PwaPortal() {
  const { t } = usePortalI18n();
  const [prompt, setPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [ios, setIos] = useState(false);
  const [tutup, setTutup] = useState(true);

  useEffect(() => {
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
      navigator.serviceWorker.register("/sw-portal.mjs", { scope: "/portal/" }).catch(() => undefined);
    }
    if (sudahTerpasang() || tundaAktif()) return;
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPrompt(e as BeforeInstallPromptEvent);
      setTutup(false);
    };
    const onTerpasang = () => {
      setPrompt(null);
      setTutup(true);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onTerpasang);
    // iOS tidak memicu beforeinstallprompt → tampilkan petunjuk manual (sedikit tertunda agar tidak mengganggu).
    const timer = iosSafari() ? setTimeout(() => { setIos(true); setTutup(false); }, 2500) : undefined;
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onTerpasang);
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (tutup || (!prompt && !ios)) return null;

  const nanti = () => {
    try {
      localStorage.setItem(KUNCI_TUNDA, String(Date.now() + 14 * 24 * 3600_000));
    } catch {
      /* penyimpanan lokal tidak tersedia */
    }
    setTutup(true);
  };
  const pasang = async () => {
    if (!prompt) return;
    await prompt.prompt();
    const pilihan = await prompt.userChoice.catch(() => null);
    setPrompt(null);
    setTutup(true);
    if (pilihan?.outcome === "dismissed") nanti();
  };

  return (
    <div role="dialog" aria-label={t("Pasang aplikasi Portal Pasien", "Install the Patient Portal app")} className="fixed inset-x-3 bottom-3 z-40 mx-auto max-w-md rounded-2xl border border-border bg-surface p-4 shadow-lg" style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}>
      <div className="flex items-start gap-3">
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary-600 text-white">
          <Download className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-bold">{t("Pasang Portal Pasien di HP", "Install the Patient Portal on your phone")}</p>
          {ios ? (
            <p className="mt-1 text-sm text-muted">
              {t("Ketuk ikon", "Tap the")} <Share className="inline size-4 align-text-bottom" aria-label={t("Bagikan", "Share")} /> {t("Bagikan di Safari, lalu pilih", "Share icon in Safari, then choose")}{" "}
              <b>{t("Tambah ke Layar Utama", "Add to Home Screen")}</b>.
            </p>
          ) : (
            <p className="mt-1 text-sm text-muted">{t("Buka antrean, hasil, dan tagihan langsung dari layar utama — seperti aplikasi.", "Open queues, results and bills straight from your home screen — like an app.")}</p>
          )}
          <div className="mt-3 flex gap-2">
            {!ios && (
              <button type="button" onClick={pasang} className="inline-flex items-center gap-2 rounded-xl bg-primary-600 px-4 py-2 text-sm font-bold text-white">
                <Download className="size-4" /> {t("Pasang", "Install")}
              </button>
            )}
            <button type="button" onClick={nanti} className="rounded-xl px-3 py-2 text-sm font-semibold text-muted hover:text-fg">
              {t("Nanti", "Later")}
            </button>
          </div>
        </div>
        <button type="button" onClick={nanti} aria-label={t("Tutup", "Close")} className="rounded-lg p-1 text-subtle hover:text-fg">
          <X className="size-4" />
        </button>
      </div>
    </div>
  );
}
