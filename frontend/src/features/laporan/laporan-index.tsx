"use client";

/** DAFTAR LAPORAN — kartu dikelompokkan per kategori. */
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { PageHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/feedback";
import { api } from "@/lib/api";
import { LAPORAN } from "./catalog";

/** Laporan yang boleh dibuka peran ini (server: izin laporan.<kategori>). */
function useLaporanAkses() {
  return useQuery({ queryKey: ["laporan", "akses"], queryFn: () => api.get<{ laporan: { nama: string; kategori: string }[]; nilai_uang: boolean }>("/laporan/akses"), staleTime: 5 * 60_000 });
}

export function LaporanIndex() {
  const akses = useLaporanAkses();
  const boleh = new Set((akses.data?.laporan ?? []).map((l) => l.nama));
  const daftar = LAPORAN.filter((l) => boleh.has(l.key));
  const kategori = Array.from(new Set(daftar.map((l) => l.kategori)));
  return (
    <>
      <PageHeader title="Laporan" description="Pilih laporan, atur periode, lalu tampilkan, cetak, atau ekspor ke Excel (CSV)." />
      {akses.isSuccess && !daftar.length && <EmptyState title="Tidak ada laporan untuk peran Anda" description="Hubungi Admin bila Anda memerlukan akses laporan tertentu." />}
      <div className="space-y-8">
        {kategori.map((k) => (
          <section key={k}>
            <h2 className="mb-3 text-xs font-bold uppercase tracking-wider text-subtle">{k}</h2>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {daftar.filter((l) => l.kategori === k).map((l) => (
                <Link
                  key={l.key}
                  href={`/laporan/${l.key}`}
                  className="group flex items-start gap-4 rounded-2xl border border-border bg-surface p-5 shadow-soft transition-all hover:-translate-y-0.5 hover:border-primary-300 hover:shadow-card"
                >
                  <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary-700 dark:text-primary-300">
                    <l.icon className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold">{l.nama}</span>
                    <span className="mt-1 block text-[13px] text-muted">{l.deskripsi}</span>
                  </span>
                  <ChevronRight className="size-5 shrink-0 text-subtle transition-transform group-hover:translate-x-0.5" />
                </Link>
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
