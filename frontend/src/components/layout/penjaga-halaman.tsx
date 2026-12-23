"use client";

/**
 * PENJAGA HALAMAN — dipasang sekali di AppShell untuk SEMUA halaman (app). Peran tanpa izin yang
 * membuka URL langsung melihat keadaan "Anda tidak memiliki akses" yang bersih; komponen halaman
 * tidak dirender sama sekali (tidak ada request 403 / tabel kosong / "Gagal memuat").
 * Izin per rute: src/config/akses-halaman.json (sama dengan izin menu backend).
 */
import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldX } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { izinHalaman } from "@/lib/akses-halaman";

export function TidakAdaAkses({ izin }: { izin?: string[] }) {
  return (
    <div className="grid min-h-[60vh] place-items-center px-4 text-center" role="alert">
      <div className="max-w-md">
        <div className="mx-auto mb-5 grid size-16 place-items-center rounded-2xl bg-danger-soft text-danger">
          <ShieldX className="size-8" aria-hidden />
        </div>
        <h1 className="text-xl font-extrabold text-fg">Anda tidak memiliki akses</h1>
        <p className="mt-2 text-sm text-muted">Halaman ini tidak termasuk hak akses peran Anda. Hubungi admin RS bila Anda memerlukannya.</p>
        {izin?.length ? <p className="mt-2 break-words text-xs text-subtle">Izin yang diperlukan (salah satu): {izin.join(", ")}</p> : null}
        <Link href="/dashboard" className="mt-6 inline-flex h-10 items-center rounded-xl bg-primary-600 px-5 text-sm font-semibold text-white hover:bg-primary-700">
          Kembali ke beranda
        </Link>
      </div>
    </div>
  );
}

export function PenjagaHalaman({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { user, can } = useAuth();
  const izin = izinHalaman(pathname);
  // AppShell hanya merender anak setelah `user` termuat.
  if (user && izin && !can(...izin)) return <TidakAdaAkses izin={izin} />;
  return <>{children}</>;
}
