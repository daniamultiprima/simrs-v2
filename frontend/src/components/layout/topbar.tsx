"use client";

/**
 * TOPBAR — tombol menu (HP), pencarian cepat, jam, notifikasi staf (lonceng), tema, dan menu pengguna.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { KeyRound, LogOut, Menu, Monitor, Moon, Search, Sun, UserRound } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { hapusSemuaDraf, jumlahDrafTersimpan } from "@/hooks/use-draf-otomatis";
import { useConfirm } from "@/components/ui/confirm";
import { useTheme, type ThemeChoice } from "@/components/providers/theme";
import { inisial, tanggalHari } from "@/lib/format";
import { cn } from "@/lib/cn";
import { QrScanButton } from "@/components/media/qr-scan-button";
import { NotifBell } from "./notif-bell";

function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  if (!now) return null;
  return (
    <div className="hidden text-right leading-tight xl:block">
      <p className="tabular text-sm font-bold text-fg">{now.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}</p>
      <p className="text-[11px] text-muted">{tanggalHari(now)}</p>
    </div>
  );
}

const THEMES: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { value: "terang", label: "Terang", icon: Sun },
  { value: "gelap", label: "Gelap", icon: Moon },
  { value: "sistem", label: "Ikuti sistem", icon: Monitor },
];

export function Topbar({ onMenu, onSearch }: { onMenu: () => void; onSearch: () => void }) {
  const { user, logout } = useAuth();
  const confirm = useConfirm();

  /**
   * Keluar SENGAJA: draf formulir klinis milik pengguna ini di peramban ini dihapus (PC bersama) —
   * dengan konfirmasi bila masih ada draf. Logout otomatis (idle/sesi habis) tidak menghapus draf (N2-35).
   */
  const keluar = async () => {
    const id = user?.id;
    const n = id ? jumlahDrafTersimpan(id) : 0;
    if (
      n > 0 &&
      !(await confirm({
        title: "Keluar dan hapus draf?",
        description: `Ada ${n} draf formulir klinis yang belum disimpan ke server di peramban ini. Draf akan dihapus saat Anda keluar. Pilih Batal untuk kembali dan menyimpannya lebih dulu.`,
        tone: "danger",
        confirmText: "Keluar & hapus draf",
      }))
    )
      return;
    try {
      await logout();
    } catch {
      /* gagal menghubungi server — logout() tetap menghapus sesi lokal & mengarahkan ke login */
    } finally {
      // Setelah logout: penanda sesi sudah hilang sehingga autosave yang tertunda tidak menulis ulang.
      if (id) hapusSemuaDraf(id);
    }
  };
  const { choice, setChoice, isDark } = useTheme();

  const itemCls = "flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-surface-2";

  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-2 border-b sm:gap-3 border-border bg-surface/85 px-4 backdrop-blur-md sm:px-6 print:hidden">
      <button onClick={onMenu} className="grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2 lg:hidden" aria-label="Buka menu">
        <Menu className="size-5" />
      </button>

      <button
        onClick={onSearch}
        className="flex h-10 w-full min-w-0 max-w-md items-center gap-3 rounded-xl border border-border bg-surface-2/70 px-3 text-sm text-subtle transition-colors hover:border-border-strong"
      >
        <Search className="size-4" />
        <span className="flex-1 truncate text-left">Cari menu atau pasien...</span>
        <kbd className="hidden rounded border border-border bg-surface px-1.5 text-[10px] font-semibold sm:block">Ctrl K</kbd>
      </button>

      <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-3">
        <Clock />
        {/* Pindai QR/barcode gelang, kartu pasien, kode booking (kamera). */}
        <QrScanButton />
        <NotifBell />

        <Dropdown.Root>
          <Dropdown.Trigger className="grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2" aria-label="Ganti tema">
            {isDark ? <Moon className="size-[18px]" /> : <Sun className="size-[18px]" />}
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <Dropdown.Content align="end" sideOffset={8} className="z-50 min-w-44 rounded-xl border border-border bg-surface p-1 shadow-pop">
              {THEMES.map((t) => (
                <Dropdown.Item key={t.value} onSelect={() => setChoice(t.value)} className={cn(itemCls, choice === t.value && "font-semibold text-primary-700 dark:text-primary-300")}>
                  <t.icon className="size-4" /> {t.label}
                </Dropdown.Item>
              ))}
            </Dropdown.Content>
          </Dropdown.Portal>
        </Dropdown.Root>

        <Dropdown.Root>
          <Dropdown.Trigger className="flex items-center gap-2.5 rounded-xl p-1 pr-2 hover:bg-surface-2">
            {user?.fotoPath ? (
              // Foto profil (diunggah di /akun). `v` = id lampiran → gambar baru langsung tampil tanpa cache lama.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/api/v1/auth/foto/${user.id}?v=${encodeURIComponent(user.fotoPath)}`} alt="" className="size-9 rounded-full object-cover" />
            ) : (
              <span className="grid size-9 place-items-center rounded-full bg-primary-600 text-xs font-bold text-white">{inisial(user?.nama)}</span>
            )}
            <span className="hidden text-left leading-tight md:block">
              <span className="block max-w-40 truncate text-sm font-bold text-fg">{user?.nama ?? "..."}</span>
              <span className="block text-[11px] text-muted">{user?.peran.nama}</span>
            </span>
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <Dropdown.Content align="end" sideOffset={8} className="z-50 min-w-56 rounded-xl border border-border bg-surface p-1 shadow-pop">
              <div className="px-2.5 py-2">
                <p className="text-sm font-bold">{user?.nama}</p>
                <p className="text-xs text-muted">@{user?.username}</p>
              </div>
              <Dropdown.Separator className="my-1 h-px bg-border" />
              <Dropdown.Item asChild className={itemCls}>
                <Link href="/akun">
                  <UserRound className="size-4" /> Profil saya
                </Link>
              </Dropdown.Item>
              <Dropdown.Item asChild className={itemCls}>
                <Link href="/akun/password">
                  <KeyRound className="size-4" /> Ganti password
                </Link>
              </Dropdown.Item>
              <Dropdown.Item onSelect={() => void keluar()} className={cn(itemCls, "text-danger")}>
                <LogOut className="size-4" /> Keluar
              </Dropdown.Item>
            </Dropdown.Content>
          </Dropdown.Portal>
        </Dropdown.Root>
      </div>
    </header>
  );
}
