"use client";

/**
 * Komponen bersama halaman Bridging BPJS:
 *  - BpjsErrorState : error ramah; khusus 503 menampilkan ajakan mengisi kredensial di Konsol Sistem
 *  - DataView       : menampilkan objek/array respons BPJS sebagai tabel yang mudah dibaca
 *  - BpjsShell      : kerangka halaman (judul + tab sub-menu BPJS)
 */
import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { KeyRound } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { PageHeader } from "@/components/ui/card";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { Button } from "@/components/ui/button";
import { isIntegrasiOff } from "./api";

/**
 * Rincian galat validasi (422) yang tidak tampil di bawah isian form — mis. kunci bersarang
 * "rujukan.tglRujukan" — agar petugas tahu bagian mana yang salah, bukan hanya "Data yang diisi belum benar".
 */
export function rincianGalat(fields: Record<string, string> | undefined, ditampilkan: string[] = []) {
  if (!fields) return undefined;
  const sisa = Object.entries(fields).filter(([k]) => !ditampilkan.includes(k));
  return sisa.length ? sisa.map(([k, m]) => `${k}: ${m}`).join(" · ") : undefined;
}

export function BpjsErrorState({ error }: { error: unknown }) {
  const { can } = useAuth();
  if (!error) return null;
  if (isIntegrasiOff(error)) {
    return (
      <Alert tone="warning" title="Bridging belum aktif">
        <p>{errorMessage(error)}</p>
        {can("sistem.integrasi") ? (
          <Link href="/sistem?tab=integrasi" className="mt-2 inline-block">
            <Button size="sm" variant="outline" icon={<KeyRound />}>
              Isi kredensial di Konsol Sistem
            </Button>
          </Link>
        ) : (
          <p className="mt-1 text-xs">Hubungi Super Admin untuk mengaktifkan integrasi.</p>
        )}
      </Alert>
    );
  }
  return <Alert tone="danger">{errorMessage(error)}</Alert>;
}

const label = (k: string) =>
  k
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .replace(/^./, (c) => c.toUpperCase());

function Value({ v }: { v: unknown }) {
  if (v === null || v === undefined || v === "") return <span className="text-subtle">-</span>;
  if (Array.isArray(v)) return <DataView data={v} compact />;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    // Objek {kode, nama} / {kode, keterangan} ditampilkan ringkas.
    const keys = Object.keys(o);
    if (keys.length <= 3 && ("nama" in o || "keterangan" in o)) {
      return (
        <span>
          {String(o.nama ?? o.keterangan ?? "")} {o.kode ? <span className="text-xs text-subtle">({String(o.kode)})</span> : null}
        </span>
      );
    }
    return <DataView data={o} compact />;
  }
  return <span className="break-words">{String(v)}</span>;
}

/** Tampilkan respons BPJS apa adanya dengan rapi (objek → daftar label:nilai, array → tabel). */
export function DataView({ data, compact }: { data: unknown; compact?: boolean }) {
  if (data === null || data === undefined) return <EmptyState title="Tidak ada data" />;
  if (Array.isArray(data)) {
    if (!data.length) return <p className="text-sm text-muted">Tidak ada data.</p>;
    // Elemen null/primitif (respons BPJS kadang berisi null) → tampilkan sebagai teks, jangan Object.keys(null).
    if (data.some((r) => r === null || typeof r !== "object")) return <span>{data.map((r) => (r === null || r === undefined ? "-" : typeof r === "object" ? JSON.stringify(r) : String(r))).join(", ")}</span>;
    const cols = [...new Set(data.flatMap((r) => Object.keys(r as object)))].slice(0, 10);
    return (
      <div className="scrollbar-thin overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-[13px]">
          <thead className="bg-surface-2">
            <tr>
              {cols.map((c) => (
                <th key={c} className="px-3 py-2 text-left font-semibold text-muted">
                  {label(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.map((r, i) => (
              <tr key={i} className="border-t border-border align-top">
                {cols.map((c) => (
                  <td key={c} className="px-3 py-2">
                    <Value v={(r as Record<string, unknown>)[c]} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (typeof data === "object") {
    const entries = Object.entries(data as Record<string, unknown>);
    // Respons berbentuk { list: [...] } / { rujukan: [...] } → langsung tampilkan isinya.
    if (entries.length === 1 && typeof entries[0][1] === "object") return <DataView data={entries[0][1]} compact={compact} />;
    return (
      <dl className={cn("grid gap-x-6 gap-y-2", compact ? "grid-cols-1 text-[13px]" : "grid-cols-1 text-sm sm:grid-cols-2")}>
        {entries.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-xs text-subtle">{label(k)}</dt>
            <dd className="font-medium">
              <Value v={v} />
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  return <span>{String(data)}</span>;
}

const TABS = [
  { href: "/bpjs", label: "Ringkasan" },
  { href: "/bpjs/peserta", label: "Kepesertaan" },
  { href: "/bpjs/sep", label: "SEP" },
  { href: "/bpjs/biometrik", label: "Biometrik" },
  { href: "/bpjs/rujukan", label: "Rujukan" },
  { href: "/bpjs/kontrol", label: "Kontrol & SPRI" },
  { href: "/bpjs/prb", label: "PRB" },
  { href: "/bpjs/lpk", label: "LPK" },
  { href: "/bpjs/monitoring", label: "Monitoring" },
  { href: "/bpjs/antrean", label: "Antrean Online" },
  { href: "/bpjs/aplicares", label: "Aplicares" },
  { href: "/bpjs/mapping", label: "Mapping" },
];

/** Kerangka halaman BPJS dengan navigasi tab antar sub-menu. */
export function BpjsShell({ title, description, actions, children }: { title: string; description?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const pathname = usePathname();
  return (
    <>
      <PageHeader title={title} description={description} actions={actions} breadcrumb="Bridging BPJS Kesehatan" />
      <nav className="scrollbar-thin -mt-2 mb-6 flex gap-1 overflow-x-auto border-b border-border" aria-label="Sub-menu BPJS">
        {TABS.map((t) => {
          const active = t.href === "/bpjs" ? pathname === "/bpjs" : pathname.startsWith(t.href);
          return (
            <Link
              key={t.href}
              href={t.href}
              className={cn(
                "-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold transition-colors",
                active ? "border-primary-600 text-primary-700 dark:text-primary-300" : "border-transparent text-muted hover:text-fg",
              )}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
      {children}
    </>
  );
}
