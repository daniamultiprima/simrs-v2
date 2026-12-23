"use client";

/**
 * KERANGKA APLIKASI (setelah login): sidebar + topbar + area konten.
 * Juga bertindak sebagai penjaga sesi: jika /auth/me gagal (belum login /
 * sesi habis), pengguna diarahkan ke halaman login.
 */
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Loader2, Megaphone, RefreshCw, WifiOff, Wrench } from "lucide-react";
import { ApiError, clearSessionMarker } from "@/lib/api";
import { dengarSesi } from "@/lib/sesi-tab";
import { resetSocket } from "@/hooks/use-socket";
import { useBranding } from "@/components/providers/branding";
import { useIdleLogout } from "@/hooks/use-idle-logout";
import { useAuth } from "@/hooks/use-auth";
import { ConfirmProvider } from "@/components/ui/confirm";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";
import { PenjagaHalaman } from "./penjaga-halaman";
import { DowntimeBanner } from "./downtime-banner";
import { RrtAlarm } from "./rrt-alarm";
import { SistemAlert } from "./sistem-alert";
import { TeleCallHostPetugas } from "@/features/telekonsultasi/tele-call-petugas";

const COLLAPSE_KEY = "simrs-sidebar-collapsed";

// PERFORMA: pencarian cepat (cmdk + dialog) dimuat lazy saat pertama kali dibuka —
// tidak membebani JS awal setiap halaman.
const CommandPalette = lazy(() => import("./command-palette").then((m) => ({ default: m.CommandPalette })));

export function AppShell({ children }: { children: ReactNode }) {
  const { user, isLoading, error, refetch } = useAuth();
  const { aplikasi } = useBranding();
  const maintenance = error instanceof ApiError && error.code === "MAINTENANCE";
  useIdleLogout(Boolean(user));
  const router = useRouter();
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpenState] = useState(false);
  // Setelah pernah dibuka, palet tetap terpasang (animasi tutup & isi pencarian tidak hilang).
  const [paletteDipakai, setPaletteDipakai] = useState(false);
  const setPaletteOpen = (o: boolean) => {
    if (o) setPaletteDipakai(true);
    setPaletteOpenState(o);
  };

  // Pintasan Ctrl+K / ⌘K → buka/tutup pencarian cepat (hanya setelah kerangka aplikasi tampil).
  const siap = Boolean(user);
  useEffect(() => {
    if (!siap) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteDipakai(true);
        setPaletteOpenState((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [siap]);

  // Sesi berubah di tab lain: logout → tab ini ikut ke login (muat penuh = cache & data
  // pasien di memori dibuang); pengguna LAIN login → muat ulang dengan identitas baru.
  const userId = user?.id;
  useEffect(
    () =>
      dengarSesi((e) => {
        if (e.jenis === "keluar") {
          resetSocket();
          window.location.replace(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
        } else if (e.jenis === "masuk" && userId != null && e.userId !== userId) {
          resetSocket();
          window.location.reload();
        }
      }),
    [userId],
  );

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(COLLAPSE_KEY) === "1");
    } catch {
      /* abaikan */
    }
  }, []);

  // Sesi tidak berlaku (401/403) → ke login. Gangguan jaringan / server (bukan
  // masalah sesi) → JANGAN lempar ke login; tampilkan pesan + tombol coba lagi.
  const gangguan = Boolean(error) && !(error instanceof ApiError && (error.status === 401 || error.status === 403));
  useEffect(() => {
    if (isLoading || maintenance || gangguan) return;
    if (error || !user) {
      clearSessionMarker();
      router.replace(`/login?next=${encodeURIComponent(pathname)}${error ? "&expired=1" : ""}`);
    }
  }, [isLoading, error, user, router, pathname, maintenance, gangguan]);

  const toggle = () => {
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, c ? "0" : "1");
      } catch {
        /* abaikan */
      }
      return !c;
    });
  };

  if (maintenance) {
    return (
      <div className="grid min-h-screen place-items-center px-6 text-center">
        <div className="max-w-md">
          <div className="mx-auto mb-5 grid size-16 place-items-center rounded-2xl bg-warning-soft text-warning">
            <Wrench className="size-8" />
          </div>
          <h1 className="text-xl font-extrabold">Sedang dalam pemeliharaan</h1>
          <p className="mt-2 text-sm text-muted">{(error as ApiError).message}</p>
        </div>
      </div>
    );
  }

  if (gangguan && !user) {
    return (
      <div className="grid min-h-screen place-items-center px-6 text-center">
        <div className="max-w-md">
          <div className="mx-auto mb-5 grid size-16 place-items-center rounded-2xl bg-danger-soft text-danger">
            <WifiOff className="size-8" />
          </div>
          <h1 className="text-xl font-extrabold">Tidak dapat terhubung ke server</h1>
          <p className="mt-2 text-sm text-muted">Periksa jaringan atau hubungi unit IT. Data Anda tidak hilang.</p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="mt-6 inline-flex h-10 items-center gap-2 rounded-xl bg-primary-600 px-5 text-sm font-semibold text-white hover:bg-primary-700"
          >
            <RefreshCw className="size-4" /> Coba lagi
          </button>
        </div>
      </div>
    );
  }

  if (isLoading || !user) {
    return (
      <div className="grid min-h-screen place-items-center">
        <Loader2 className="size-6 animate-spin text-primary-600" />
      </div>
    );
  }

  return (
    <ConfirmProvider>
      <div className="flex min-h-screen">
        <Sidebar collapsed={collapsed} onToggle={toggle} mobileOpen={mobileOpen} onMobileClose={() => setMobileOpen(false)} />
        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar onMenu={() => setMobileOpen(true)} onSearch={() => setPaletteOpen(true)} />
          {/* Downtime berlangsung (semua petugas) & mode input susulan pasca-downtime. */}
          <DowntimeBanner />
          <RrtAlarm />
          <SistemAlert />
          {aplikasi?.pengumuman && (
            <div className="flex items-center gap-2 border-b border-border bg-accent-soft px-6 py-2 text-sm font-medium text-fg print:hidden">
              <Megaphone className="size-4 shrink-0 text-accent-500" />
              <span className="min-w-0 flex-1">{aplikasi.pengumuman}</span>
            </div>
          )}
          {/* Cetak halaman (laporan, RL, rekap kasir): sidebar/topbar disembunyikan & konten selebar kertas. */}
          <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 sm:px-6 lg:px-8 print:max-w-none print:p-0">
            <PenjagaHalaman>{children}</PenjagaHalaman>
          </main>
          {aplikasi?.teks_footer && <footer className="no-print border-t border-border px-6 py-3 text-center text-xs text-subtle">{aplikasi.teks_footer}</footer>}
        </div>
      </div>
      {paletteDipakai && (
        <Suspense fallback={null}>
          <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
        </Suspense>
      )}
      {/* Panggilan video telekonsultasi (bawaan) melayang — tetap berjalan saat berpindah halaman. */}
      <TeleCallHostPetugas />
    </ConfirmProvider>
  );
}
