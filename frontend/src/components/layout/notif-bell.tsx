"use client";

/**
 * LONCENG NOTIFIKASI STAF (topbar) — jumlah belum dibaca, 20 terbaru, tandai dibaca / semua,
 * klik = buka halaman tujuan. Realtime lewat room pribadi `unit:pengguna-<id>` (event `notif:baru`);
 * notifikasi PENTING/KRITIS juga muncul sebagai toast. Isi per peran ditentukan backend
 * (modules/notif-staf/hooks.js): pasien baru, konsul, hasil penunjang/kritis, TTE, resep, tagihan,
 * klaim, STR/SIP, cuti, alert sistem, integrasi gagal.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import * as Popover from "@radix-ui/react-popover";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Bell, BellOff, Check, CheckCheck, Loader2 } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useSocketEvent } from "@/hooks/use-socket";
import { relatif, tanggalJam } from "@/lib/format";
import { cn } from "@/lib/cn";
import { notifStafKeys, useBacaNotif, useNotifStaf, type NotifStaf } from "@/features/notif-staf/api";

const TITIK: Record<NotifStaf["tingkat"], string> = {
  KRITIS: "bg-danger",
  PENTING: "bg-warning",
  INFO: "bg-primary-600",
};
const LABEL_TINGKAT: Record<NotifStaf["tingkat"], string> = { KRITIS: "Kritis", PENTING: "Penting", INFO: "Info" };

export function NotifBell() {
  const { user } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [hanyaBelum, setHanyaBelum] = useState(false);
  const semua = useNotifStaf({ enabled: Boolean(user) });
  const belum = useNotifStaf({ belum: true, enabled: Boolean(user) && open && hanyaBelum });
  const { satu, semua: bacaSemua } = useBacaNotif();
  const daftar = hanyaBelum ? belum : semua;
  const jumlah = semua.data?.belum_dibaca ?? 0;

  const buka = (n: NotifStaf) => {
    if (!n.dibaca_at) satu.mutate(n.id);
    setOpen(false);
    if (n.tautan) router.push(n.tautan);
  };

  useSocketEvent<NotifStaf>(user ? `unit:pengguna-${user.id}` : null, "notif:baru", (n) => {
    void qc.invalidateQueries({ queryKey: notifStafKeys.semua });
    if (n.tingkat === "INFO") return;
    const opsi = { description: n.pesan ?? undefined, action: n.tautan ? { label: "Buka", onClick: () => buka(n) } : undefined };
    if (n.tingkat === "KRITIS") toast.error(n.judul, { ...opsi, duration: 30_000 });
    else toast.warning(n.judul, { ...opsi, duration: 10_000 });
  });

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className="relative grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2"
        aria-label={jumlah ? `Notifikasi, ${jumlah} belum dibaca` : "Notifikasi"}
      >
        <Bell className="size-[18px]" />
        {jumlah > 0 && (
          <span className="tabular absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-danger px-1 text-[10px] font-bold leading-none text-white ring-2 ring-surface">
            {jumlah > 99 ? "99+" : jumlah}
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          collisionPadding={12}
          className="z-50 flex max-h-[min(560px,calc(100vh-88px))] w-[min(380px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-pop"
        >
          <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
            <p className="text-sm font-bold">Notifikasi</p>
            <div className="ml-1 flex rounded-lg bg-surface-2 p-0.5 text-xs font-semibold" role="tablist" aria-label="Saring notifikasi">
              {[
                { v: false, l: "Semua" },
                { v: true, l: `Belum dibaca${jumlah ? ` (${jumlah})` : ""}` },
              ].map((t) => (
                <button
                  key={String(t.v)}
                  type="button"
                  role="tab"
                  aria-selected={hanyaBelum === t.v}
                  onClick={() => setHanyaBelum(t.v)}
                  className={cn("rounded-md px-2 py-1 text-muted", hanyaBelum === t.v && "bg-surface text-fg shadow-soft")}
                >
                  {t.l}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => bacaSemua.mutate()}
              disabled={!jumlah || bacaSemua.isPending}
              className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-semibold text-primary-700 hover:bg-surface-2 disabled:cursor-default disabled:text-subtle disabled:hover:bg-transparent dark:text-primary-300"
              title="Tandai semua dibaca"
            >
              <CheckCheck className="size-3.5" /> <span className="hidden sm:inline">Tandai semua</span>
            </button>
          </div>

          <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
            {daftar.isLoading ? (
              <div className="grid place-items-center py-10 text-muted">
                <Loader2 className="size-5 animate-spin" />
              </div>
            ) : daftar.isError ? (
              <p className="px-4 py-10 text-center text-sm text-muted">Gagal memuat notifikasi. Coba buka lagi sebentar.</p>
            ) : !daftar.data?.items.length ? (
              <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-sm text-muted">
                <BellOff className="size-6 text-subtle" />
                {hanyaBelum ? "Semua notifikasi sudah dibaca." : "Belum ada notifikasi."}
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {daftar.data.items.map((n) => (
                  <li key={n.id} className={cn("group relative flex gap-2.5 px-3 py-2.5 hover:bg-surface-2", !n.dibaca_at && "bg-primary-soft/40")}>
                    <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.dibaca_at ? "bg-border-strong" : TITIK[n.tingkat])} aria-hidden />
                    <button type="button" onClick={() => buka(n)} className="min-w-0 flex-1 text-left outline-none focus-visible:underline">
                      <p className={cn("text-sm leading-snug", n.dibaca_at ? "text-muted" : "font-semibold text-fg")}>
                        {n.tingkat !== "INFO" && <span className="sr-only">{LABEL_TINGKAT[n.tingkat]}: </span>}
                        {n.judul}
                      </p>
                      {n.pesan && <p className="mt-0.5 line-clamp-2 text-xs text-muted">{n.pesan}</p>}
                      <p className="mt-1 text-[11px] text-subtle" title={tanggalJam(n.created_at)}>
                        {n.tingkat === "KRITIS" && <span className="mr-1 font-bold text-danger">KRITIS ·</span>}
                        {n.tingkat === "PENTING" && <span className="mr-1 font-bold text-warning">Penting ·</span>}
                        {relatif(n.created_at)}
                      </p>
                    </button>
                    {!n.dibaca_at && (
                      <button
                        type="button"
                        onClick={() => satu.mutate(n.id)}
                        className="grid size-7 shrink-0 place-items-center self-start rounded-md text-subtle hover:bg-surface hover:text-fg"
                        title="Tandai dibaca"
                        aria-label={`Tandai dibaca: ${n.judul}`}
                      >
                        <Check className="size-4" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
