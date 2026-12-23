"use client";

/**
 * SIDEBAR — navigasi utama.
 * - Menu disaring sesuai izin pengguna
 * - Bisa diciutkan (ikon saja) di desktop; jadi panel geser di HP/tablet
 * - Gaya warna mengikuti pengaturan branding: terang / gelap / warna brand
 * - Menu aktif jelas: latar, garis penanda di kiri, ikon berwarna, teks tebal;
 *   grup yang memuat halaman aktif ikut disorot & otomatis terbuka
 * - Jarak antar-item & antar-grup lega (min. 40 px per item — nyaman disentuh)
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronsLeft, Hospital } from "lucide-react";
import * as Tooltip from "@radix-ui/react-tooltip";
import { MenuIcon } from "./menu-icon";
import { useAuth } from "@/hooks/use-auth";
import { useBranding } from "@/components/providers/branding";
import { useTheme } from "@/components/providers/theme";
import { cn } from "@/lib/cn";

const GROUP_KEY = "simrs-menu-dilipat";

export function Sidebar({ collapsed, onToggle, mobileOpen, onMobileClose }: { collapsed: boolean; onToggle: () => void; mobileOpen: boolean; onMobileClose: () => void }) {
  const pathname = usePathname();
  const { user } = useAuth();
  // Grup menu yang sedang dilipat (disimpan per browser).
  const [closed, setClosed] = useState<string[]>([]);
  useEffect(() => {
    try {
      setClosed(JSON.parse(localStorage.getItem(GROUP_KEY) ?? "[]"));
    } catch {
      /* abaikan */
    }
  }, []);
  const toggleGroup = (kode: string) =>
    setClosed((prev) => {
      const next = prev.includes(kode) ? prev.filter((k) => k !== kode) : [...prev, kode];
      try {
        localStorage.setItem(GROUP_KEY, JSON.stringify(next));
      } catch {
        /* abaikan */
      }
      return next;
    });
  const { rumah_sakit, branding, aplikasi } = useBranding();

  const style = branding.warna_sidebar;
  // Sidebar berlatar gelap (gaya gelap/warna brand, atau mode gelap) → pakai "logo untuk latar gelap" bila ada.
  const { isDark } = useTheme();
  const logo = (isDark || style !== "terang") && branding.logo_dark_url ? branding.logo_dark_url : branding.logo_url;
  // active: latar + garis penanda kiri (before:) + ikon berwarna.
  const palette = {
    terang: {
      root: "bg-surface border-r border-border",
      text: "text-muted",
      hover: "hover:bg-surface-2 hover:text-fg",
      active: "bg-primary-soft text-primary-800 before:bg-primary-600 dark:text-primary-200 dark:before:bg-primary-400 [&_svg]:text-primary-600 dark:[&_svg]:text-primary-300",
      group: "text-subtle",
      groupActive: "text-primary-700 dark:text-primary-300",
      line: "border-border",
    },
    gelap: {
      root: "bg-slate-950 text-slate-300",
      text: "text-slate-400",
      hover: "hover:bg-white/5 hover:text-white",
      active: "bg-white/10 text-white before:bg-primary-400 [&_svg]:text-primary-300",
      group: "text-slate-500",
      groupActive: "text-slate-200",
      line: "border-white/10",
    },
    warna: {
      root: "bg-primary-800 text-white",
      text: "text-white/75",
      hover: "hover:bg-white/10 hover:text-white",
      active: "bg-white/20 text-white before:bg-white",
      group: "text-white/55",
      groupActive: "text-white",
      line: "border-white/15",
    },
  }[style];

  // Menu berasal dari server (GET /auth/me) — sudah disaring izin, menu peran,
  // & menu yang disembunyikan untuk pengguna ini. Diatur dari Konsol Super Admin.
  const groups = user?.menu ?? [];

  // Pilih item aktif dengan prefix terpanjang (mis. /farmasi/stok vs /farmasi).
  const allHrefs = groups.flatMap((g) => g.items.filter((i) => !i.eksternal).map((i) => i.href));
  const activeHref = allHrefs.filter((h) => pathname === h || pathname.startsWith(`${h}/`)).sort((a, b) => b.length - a.length)[0];

  // Gulirkan menu aktif ke area terlihat (daftar menu panjang).
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    navRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [activeHref]);

  return (
    <>
      {/* Latar gelap saat sidebar terbuka di HP */}
      <div onClick={onMobileClose} className={cn("fixed inset-0 z-40 bg-slate-950/40 transition-opacity lg:hidden", mobileOpen ? "block" : "hidden")} />

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex flex-col transition-[width,transform] duration-200 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 print:hidden",
          palette.root,
          collapsed ? "lg:w-[76px]" : "lg:w-64",
          mobileOpen ? "w-72 translate-x-0" : "w-72 -translate-x-full",
        )}
      >
        {/* Logo & nama RS — tautan ke Dashboard (halaman awal). */}
        <Link
          href="/dashboard"
          onClick={onMobileClose}
          title="Ke Dashboard"
          className={cn("flex h-16 shrink-0 items-center gap-3 px-4 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500", collapsed && "lg:justify-center lg:px-0")}
        >
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt="" className="size-9 shrink-0 rounded-lg object-contain" />
          ) : (
            <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary-600 text-white shadow-soft">
              <Hospital className="size-5" />
            </div>
          )}
          <div className={cn("min-w-0", collapsed && "lg:hidden")}>
            <p className="truncate text-sm font-extrabold leading-tight">{rumah_sakit.nama_singkat || rumah_sakit.nama}</p>
            <p className={cn("truncate text-[11px]", palette.group)}>{aplikasi?.nama_aplikasi || "Sistem Informasi RS"}</p>
          </div>
        </Link>

        <nav ref={navRef} className="scrollbar-thin flex-1 overflow-y-auto px-3 pb-3" aria-label="Menu utama">
          {groups.map((group, gi) => {
            // Grup bisa dilipat agar menu yang panjang tetap ringkas. Grup yang berisi
            // halaman aktif selalu terbuka. Saat sidebar diciutkan (ikon saja) semua tampil.
            const hasActive = group.items.some((i) => i.href === activeHref);
            const isOpen = collapsed || hasActive || !closed.includes(group.kode);
            return (
              <div key={group.kode} className={cn("py-2.5", gi > 0 && cn("border-t", palette.line), collapsed && "lg:border-t-0 lg:py-1")}>
                <button
                  type="button"
                  onClick={() => toggleGroup(group.kode)}
                  aria-expanded={isOpen}
                  className={cn(
                    "mb-1.5 flex w-full items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider transition-colors hover:opacity-80",
                    hasActive ? palette.groupActive : palette.group,
                    collapsed && "lg:hidden",
                  )}
                >
                  <span className="truncate">{group.label}</span>
                  <ChevronDown className={cn("size-3.5 shrink-0 transition-transform duration-200", !isOpen && "-rotate-90")} />
                </button>
                {/* Animasi buka/tutup grup: grid-rows 0fr ↔ 1fr */}
                <div className={cn("grid transition-[grid-template-rows] duration-200 ease-out", isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
                  <ul className="min-h-0 space-y-1 overflow-hidden" inert={!isOpen}>
                    {group.items.map((item) => {
                      const active = item.href === activeHref;
                      const link = (
                        <Link
                          href={item.href}
                          target={item.eksternal ? "_blank" : undefined}
                          rel={item.eksternal ? "noopener noreferrer" : undefined}
                          onClick={onMobileClose}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "relative flex min-h-10 items-center gap-3 rounded-xl px-3 py-2 text-[13.5px] font-semibold leading-snug transition-colors",
                            // garis penanda aktif — warnanya dari palette.active
                            "before:absolute before:inset-y-2.5 before:left-1 before:w-1 before:rounded-full before:bg-transparent before:transition-colors",
                            palette.text,
                            active ? cn(palette.active, "font-bold") : palette.hover,
                            collapsed && "lg:justify-center lg:px-0",
                          )}
                        >
                          <MenuIcon name={item.ikon} />
                          <span className={cn("line-clamp-2 min-w-0", collapsed && "lg:hidden")}>{item.label}</span>
                        </Link>
                      );
                      return (
                        <li key={item.kode}>
                          {collapsed ? (
                            <Tooltip.Root>
                              <Tooltip.Trigger asChild>{link}</Tooltip.Trigger>
                              <Tooltip.Portal>
                                <Tooltip.Content side="right" sideOffset={8} className="z-[70] rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white shadow-pop">
                                  {item.label}
                                </Tooltip.Content>
                              </Tooltip.Portal>
                            </Tooltip.Root>
                          ) : (
                            link
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </div>
            );
          })}
        </nav>

        <button
          onClick={onToggle}
          className={cn("m-3 hidden items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold lg:flex", palette.text, palette.hover, collapsed && "justify-center")}
          aria-label={collapsed ? "Lebarkan menu" : "Ciutkan menu"}
        >
          <ChevronsLeft className={cn("size-4 transition-transform", collapsed && "rotate-180")} />
          {!collapsed && "Ciutkan"}
        </button>
      </aside>
    </>
  );
}
