"use client";

/**
 * INDEKS MASTER DATA — kartu menuju setiap halaman master, dikelompokkan.
 */
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { MASTER_EXTRA_LINKS, MASTER_RESOURCES, type MasterResource } from "@/config/master-resources";
import { PageHeader } from "@/components/ui/card";

const GROUPS: MasterResource["group"][] = ["Layanan", "Klinis", "Farmasi", "Umum"];
const GROUP_LABEL: Record<MasterResource["group"], string> = {
  Layanan: "Struktur Layanan & Tarif",
  Klinis: "Klinis",
  Farmasi: "Farmasi",
  Umum: "Umum & Referensi",
};

function Tile({ href, title, description, icon: Icon }: { href: string; title: string; description: string; icon: MasterResource["icon"] }) {
  return (
    <Link
      href={href}
      className="group flex items-start gap-4 rounded-2xl border border-border bg-surface p-5 shadow-soft transition-all hover:-translate-y-0.5 hover:border-primary-300 hover:shadow-card"
    >
      <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary-700 dark:text-primary-300">
        <Icon className="size-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-bold text-fg">{title}</p>
        <p className="mt-0.5 line-clamp-2 text-[13px] text-muted">{description}</p>
      </div>
      <ChevronRight className="mt-1 size-4 shrink-0 text-subtle transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
}

export function MasterIndexPage() {
  return (
    <>
      <PageHeader title="Master Data" description="Data dasar yang dipakai seluruh modul. Ubah di sini, semua layar ikut menyesuaikan." />
      <div className="space-y-8">
        {GROUPS.map((g) => {
          const items = MASTER_RESOURCES.filter((r) => r.group === g);
          if (!items.length) return null;
          return (
            <section key={g}>
              <h2 className="mb-3 text-xs font-bold uppercase tracking-wider text-subtle">{GROUP_LABEL[g]}</h2>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {items.map((r) => (
                  <Tile key={r.key} href={`/master/${r.key}`} title={r.title} description={r.description} icon={r.icon} />
                ))}
                {g === "Klinis" && MASTER_EXTRA_LINKS.map((l) => <Tile key={l.href} {...l} />)}
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}
