"use client";

/**
 * MATRIKS IZIN — dikelompokkan per grup (Pendaftaran, Pelayanan, Keuangan, ...)
 * lalu per modul. Dipakai di editor peran & penyesuaian per pengguna.
 *
 * `grantable`: daftar izin yang dimiliki pengguna yang sedang login. Izin di luar
 * daftar ini dinonaktifkan karena server menolak pemberian izin yang tidak
 * dimiliki pemberi (anti eskalasi hak).
 */
import { useMemo, useState } from "react";
import { ChevronDown, Lock, Search } from "lucide-react";
import { cn } from "@/lib/cn";
import type { IzinModul, MenuKatalogGroup } from "./api";

export const AKSI_LABEL: Record<string, string> = {
  lihat: "Lihat",
  semua_ruang: "Semua ruang rawat",
  semua_depo: "Semua depo",
  semua_unit: "Semua unit",
  tambah: "Tambah",
  ubah: "Ubah",
  hapus: "Hapus",
  kelola: "Kelola",
  layani: "Layani",
  tulis: "Tulis",
  verifikasi: "Verifikasi",
  batal: "Batalkan",
  order: "Order",
  proses: "Proses",
  validasi: "Validasi",
  resep: "Tulis resep",
  telaah: "Telaah",
  serah: "Serahkan",
  stok: "Kelola stok",
  bayar: "Terima bayar",
  final: "Finalisasi",
  ekspor: "Ekspor",
  kelola_bed: "Kelola bed",
  integrasi: "Integrasi & kredensial",
  menu: "Menu",
  setujui: "Setujui",
  posting: "Posting",
};

export function IzinMatrix({
  katalog,
  value,
  onChange,
  grantable,
  disabled,
  tone = "primary",
}: {
  katalog: IzinModul[];
  value: Set<string>;
  onChange: (next: Set<string>) => void;
  /** Izin aktor; "*" = bebas. */
  grantable: string[];
  disabled?: boolean;
  /** Warna centang: primary (tambah) / danger (cabut). */
  tone?: "primary" | "danger";
}) {
  const [q, setQ] = useState("");
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const free = grantable.includes("*");
  const can = (code: string) => free || grantable.includes(code);

  const groups = useMemo(() => {
    const term = q.trim().toLowerCase();
    const m = new Map<string, IzinModul[]>();
    for (const mod of katalog) {
      if (term && !`${mod.label} ${mod.modul} ${mod.aksi.map((a) => a.kode).join(" ")}`.toLowerCase().includes(term)) continue;
      m.set(mod.grup, [...(m.get(mod.grup) ?? []), mod]);
    }
    return [...m.entries()];
  }, [katalog, q]);

  const setMany = (codes: string[], on: boolean) => {
    const next = new Set(value);
    for (const c of codes) if (can(c)) (on ? next.add(c) : next.delete(c));
    onChange(next);
  };
  const toggle = (code: string) => setMany([code], !value.has(code));
  const onCls = tone === "danger" ? "border-danger bg-danger-soft text-danger" : "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300";

  return (
    <div className={cn("space-y-3", disabled && "pointer-events-none opacity-50")}>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari izin / modul..." className="h-9 w-full rounded-lg border border-border-strong bg-surface pl-9 pr-3 text-sm outline-none focus:border-primary-500" />
      </div>
      {groups.map(([grup, mods]) => {
        const codes = mods.flatMap((m) => m.aksi.map((a) => a.kode)).filter(can);
        const all = codes.length > 0 && codes.every((c) => value.has(c));
        const some = codes.some((c) => value.has(c));
        const isClosed = closed.has(grup) && !q;
        return (
          <div key={grup} className="overflow-hidden rounded-xl border border-border">
            <div className="flex items-center gap-3 bg-surface-2/70 px-4 py-2.5">
              <button
                type="button"
                onClick={() => setClosed((s) => (s.has(grup) ? new Set([...s].filter((x) => x !== grup)) : new Set([...s, grup])))}
                className="flex flex-1 items-center gap-2 text-left text-sm font-bold"
              >
                <ChevronDown className={cn("size-4 transition-transform", isClosed && "-rotate-90")} />
                {grup}
                <span className="text-xs font-medium text-muted">({codes.filter((c) => value.has(c)).length}/{codes.length})</span>
              </button>
              <label className="flex items-center gap-2 text-xs font-semibold text-muted">
                <input
                  type="checkbox"
                  checked={all}
                  ref={(el) => {
                    if (el) el.indeterminate = some && !all;
                  }}
                  onChange={(e) => setMany(codes, e.target.checked)}
                  className="size-4 accent-[var(--brand)]"
                  disabled={!codes.length}
                />
                Semua
              </label>
            </div>
            {!isClosed && (
              <table className="w-full text-sm">
                <tbody>
                  {mods.map((m) => {
                    const modCodes = m.aksi.map((a) => a.kode).filter(can);
                    const modAll = modCodes.length > 0 && modCodes.every((c) => value.has(c));
                    return (
                      <tr key={m.modul} className="border-t border-border">
                        <td className="w-56 px-4 py-2.5 align-top font-semibold">{m.label}</td>
                        <td className="px-4 py-2.5">
                          <div className="flex flex-wrap gap-1.5">
                            {m.aksi.map((a) => {
                              const allowed = can(a.kode);
                              const on = value.has(a.kode);
                              return (
                                <button
                                  key={a.kode}
                                  type="button"
                                  onClick={() => allowed && toggle(a.kode)}
                                  disabled={!allowed}
                                  title={allowed ? a.kode : `${a.kode} — Anda tidak memiliki izin ini, sehingga tidak dapat memberikannya`}
                                  className={cn(
                                    "inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors",
                                    on ? onCls : "border-border-strong text-muted hover:bg-surface-2",
                                    !allowed && "cursor-not-allowed opacity-40",
                                  )}
                                >
                                  {!allowed && <Lock className="size-3" />}
                                  {on ? "✓ " : ""}
                                  {AKSI_LABEL[a.aksi] ?? a.aksi}
                                </button>
                              );
                            })}
                          </div>
                        </td>
                        <td className="w-16 px-4 py-2.5 text-center align-top">
                          <input type="checkbox" checked={modAll} onChange={(e) => setMany(modCodes, e.target.checked)} disabled={!modCodes.length} className="size-4 accent-[var(--brand)]" aria-label={`Semua izin ${m.label}`} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        );
      })}
      {groups.length === 0 && <p className="py-4 text-center text-sm text-muted">Tidak ada izin yang cocok.</p>}
    </div>
  );
}

/** Daftar centang menu (grup → item). */
export function MenuChecklist({ katalog, value, onChange, disabled, tone = "primary" }: { katalog: MenuKatalogGroup[]; value: Set<string>; onChange: (next: Set<string>) => void; disabled?: boolean; tone?: "primary" | "danger" }) {
  const toggle = (codes: string[], on: boolean) => {
    const next = new Set(value);
    for (const c of codes) (on ? next.add(c) : next.delete(c));
    onChange(next);
  };
  const onCls = tone === "danger" ? "border-danger bg-danger-soft text-danger" : "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300";
  return (
    <div className={cn("grid gap-3 sm:grid-cols-2", disabled && "pointer-events-none opacity-50")}>
      {katalog.map((g) => {
        const codes = g.items.map((i) => i.kode);
        const all = codes.length > 0 && codes.every((c) => value.has(c));
        return (
          <div key={g.kode} className="rounded-xl border border-border p-3">
            <label className="mb-2 flex items-center justify-between gap-2 text-sm font-bold">
              {g.label}
              <input type="checkbox" checked={all} onChange={(e) => toggle(codes, e.target.checked)} className="size-4 accent-[var(--brand)]" aria-label={`Semua menu ${g.label}`} />
            </label>
            <div className="flex flex-wrap gap-1.5">
              {g.items.map((m) => (
                <button
                  key={m.kode}
                  type="button"
                  onClick={() => toggle([m.kode], !value.has(m.kode))}
                  className={cn("rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors", value.has(m.kode) ? onCls : "border-border-strong text-muted hover:bg-surface-2")}
                >
                  {value.has(m.kode) ? "✓ " : ""}
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Pratinjau sidebar sederhana. */
export function MenuPreview({ groups }: { groups: MenuKatalogGroup[] }) {
  if (!groups.length) return <p className="rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted">Tidak ada menu yang akan tampil.</p>;
  return (
    <div className="space-y-3 rounded-xl border border-border bg-surface-2/40 p-3">
      {groups.map((g) => (
        <div key={g.kode}>
          <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-subtle">{g.label}</p>
          <ul className="space-y-0.5">
            {g.items.map((m) => (
              <li key={m.kode} className="rounded-lg px-2 py-1 text-[13px] font-medium">
                {m.label}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
