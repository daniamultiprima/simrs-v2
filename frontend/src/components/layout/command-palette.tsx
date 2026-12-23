"use client";

/**
 * PENCARIAN CEPAT (Ctrl+K / ⌘K) — lompat ke menu mana pun atau cari pasien
 * langsung dari keyboard. Mempercepat kerja petugas yang sudah terbiasa.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Command } from "cmdk";
import * as Dialog from "@radix-ui/react-dialog";
import { useQuery } from "@tanstack/react-query";
import { CornerDownLeft, Search, User } from "lucide-react";
import { MenuIcon } from "./menu-icon";
import { useAuth } from "@/hooks/use-auth";
import { useDebounce } from "@/hooks/use-debounce";
import { api } from "@/lib/api";
import type { Pasien } from "@/lib/types";

export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const { can, user } = useAuth();
  const [search, setSearch] = useState("");
  const q = useDebounce(search, 250);

  // Pintasan Ctrl+K / ⌘K dipasang di AppShell (komponen ini dimuat lazy saat pertama dibuka).

  const { data: pasien } = useQuery({
    queryKey: ["palette-pasien", q],
    queryFn: ({ signal }) => api.get<Pasien[]>("/pasien", { q, limit: 5 }, signal),
    enabled: open && q.length >= 3 && can("pasien.lihat"),
  });

  const go = (href: string) => {
    onOpenChange(false);
    setSearch("");
    router.push(href);
  };

  const items = (user?.menu ?? []).flatMap((g) => g.items.map((i) => ({ ...i, group: g.label })));

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[80] bg-slate-950/40 backdrop-blur-sm data-[state=open]:animate-fade-in" />
        <Dialog.Content className="fixed left-1/2 top-[12vh] z-[80] w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-2xl border border-border bg-surface shadow-pop data-[state=open]:animate-slide-up">
          <Dialog.Title className="sr-only">Pencarian cepat</Dialog.Title>
          <Dialog.Description className="sr-only">Cari menu atau pasien</Dialog.Description>
          <Command loop>
            <div className="flex items-center gap-3 border-b border-border px-4">
              <Search className="size-5 text-subtle" />
              <Command.Input
                autoFocus
                value={search}
                onValueChange={setSearch}
                placeholder="Cari menu, atau ketik No. RM / NIK / nama pasien..."
                className="h-14 w-full bg-transparent text-[15px] outline-none placeholder:text-subtle"
              />
              <kbd className="rounded border border-border bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold text-subtle">ESC</kbd>
            </div>
            <Command.List className="scrollbar-thin max-h-[60vh] overflow-y-auto p-2">
              <Command.Empty className="py-10 text-center text-sm text-muted">Tidak ada hasil</Command.Empty>

              {pasien && pasien.length > 0 && (
                <Command.Group heading="Pasien" className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-2 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-bold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:text-subtle">
                  {pasien.map((p) => (
                    <Command.Item
                      key={`p-${p.id}`}
                      // Hasil sudah disaring SERVER. Kata kunci ikut dimasukkan agar filter cmdk tidak
                      // membuangnya — mis. cari NIK lengkap sementara NIK di daftar disamarkan (••••).
                      value={`pasien ${p.id} ${p.no_rm} ${p.nama} ${p.nik ?? ""} ${search}`}
                      onSelect={() => go(`/pasien/${p.id}`)}
                      className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm data-[selected=true]:bg-primary-soft"
                    >
                      <User className="size-4 text-subtle" />
                      <span className="flex-1 truncate font-semibold">{p.nama}</span>
                      <span className="tabular text-xs text-muted">{p.no_rm}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}

              <Command.Group heading="Menu" className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:py-2 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-bold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:text-subtle">
                {items.map((i) => (
                  <Command.Item
                    key={i.kode}
                    value={`${i.label} ${i.group} ${i.kata_kunci ?? ""}`}
                    onSelect={() => (i.eksternal ? window.open(i.href, "_blank", "noopener") : go(i.href))}
                    className="group flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm data-[selected=true]:bg-primary-soft"
                  >
                    <MenuIcon name={i.ikon} className="size-4 text-subtle" />
                    <span className="flex-1 font-medium">{i.label}</span>
                    <span className="text-xs text-subtle">{i.group}</span>
                    <CornerDownLeft className="size-3.5 text-subtle opacity-0 group-data-[selected=true]:opacity-100" />
                  </Command.Item>
                ))}
              </Command.Group>
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
