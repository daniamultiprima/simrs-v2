"use client";

/**
 * Tabel data standar + paginasi.
 *
 *   <DataTable
 *     columns={[
 *       { key: "no_rm", header: "No. RM", className: "w-28" },
 *       { key: "nama", header: "Nama", cell: (r) => <b>{r.nama}</b> },
 *     ]}
 *     rows={data} loading={isLoading} rowKey={(r) => r.id}
 *     onRowClick={(r) => router.push(`/pasien/${r.id}`)}
 *   />
 *   <Pagination meta={meta} onPageChange={setPage} />
 */
import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";
import type { ApiMeta } from "@/lib/api";
import { angka } from "@/lib/format";
import { EmptyState, ErrorState, Skeleton } from "./feedback";

export type Column<T> = {
  key: string;
  header: ReactNode;
  cell?: (row: T, index: number) => ReactNode;
  className?: string;
  headerClassName?: string;
  align?: "left" | "center" | "right";
  /** Sembunyikan kolom di layar kecil. */
  hideOnMobile?: boolean;
};

type Props<T> = {
  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey: (row: T) => string | number;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onRowClick?: (row: T) => void;
  /**
   * Dipanggil saat kursor/fokus masuk ke baris (niat membuka) — mis. untuk
   * `router.prefetch` halaman detail agar klik terasa instan. Jangan dipakai untuk
   * memuat data pasien (akses rekam medis tercatat di audit).
   */
  onRowIntent?: (row: T) => void;
  empty?: ReactNode;
  className?: string;
  /** Nomor urut awal (untuk kolom "No" saat paginasi). */
  startIndex?: number;
  rowClassName?: (row: T) => string | undefined;
};

export function DataTable<T>({ columns, rows, rowKey, loading, error, onRetry, onRowClick, onRowIntent, empty, className, rowClassName }: Props<T>) {
  const alignCls = (a?: string) => (a === "right" ? "text-right" : a === "center" ? "text-center" : "text-left");

  return (
    <div className={cn("scrollbar-thin overflow-x-auto", className)}>
      <table className="w-full min-w-[640px] border-separate border-spacing-0 text-sm">
        <thead>
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={cn(
                  "sticky top-0 z-10 border-b border-border bg-surface-2/80 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-muted backdrop-blur",
                  "first:rounded-tl-xl last:rounded-tr-xl",
                  alignCls(c.align),
                  c.hideOnMobile && "hidden md:table-cell",
                  c.headerClassName,
                )}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading &&
            Array.from({ length: 6 }).map((_, i) => (
              <tr key={`sk-${i}`}>
                {columns.map((c) => (
                  <td key={c.key} className={cn("border-b border-border px-4 py-3.5", c.hideOnMobile && "hidden md:table-cell")}>
                    <Skeleton className="h-4 w-full max-w-[180px]" />
                  </td>
                ))}
              </tr>
            ))}

          {!loading && error && (
            <tr>
              <td colSpan={columns.length}>
                {/* Sel melebar mengikuti min-w tabel (640px); di HP pesan diletakkan "sticky" di area
                    yang terlihat agar tidak terpotong di tengah tabel yang bisa digeser. */}
                <div className="sticky left-0 max-w-[calc(100vw-3rem)] md:max-w-none">
                  <ErrorState message={error} onRetry={onRetry} />
                </div>
              </td>
            </tr>
          )}

          {!loading && !error && rows?.length === 0 && (
            <tr>
              <td colSpan={columns.length}>
                <div className="sticky left-0 max-w-[calc(100vw-3rem)] md:max-w-none">{empty ?? <EmptyState />}</div>
              </td>
            </tr>
          )}

          {!loading &&
            !error &&
            rows?.map((row, i) => (
              <tr
                key={rowKey(row)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                onKeyDown={onRowClick ? (e) => e.key === "Enter" && onRowClick(row) : undefined}
                onPointerEnter={onRowIntent ? () => onRowIntent(row) : undefined}
                onFocus={onRowIntent ? () => onRowIntent(row) : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                className={cn("group transition-colors", onRowClick && "cursor-pointer hover:bg-primary-50/60 dark:hover:bg-primary-900/10", rowClassName?.(row))}
              >
                {columns.map((c) => (
                  <td
                    key={c.key}
                    className={cn("border-b border-border px-4 py-3 align-middle text-fg", alignCls(c.align), c.hideOnMobile && "hidden md:table-cell", c.className)}
                  >
                    {c.cell ? c.cell(row, i) : String((row as Record<string, unknown>)[c.key] ?? "-")}
                  </td>
                ))}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pagination({ meta, onPageChange, className }: { meta?: ApiMeta; onPageChange: (page: number) => void; className?: string }) {
  if (!meta || meta.total === 0) return null;
  const from = (meta.page - 1) * meta.limit + 1;
  const to = Math.min(meta.page * meta.limit, meta.total);

  // Tampilkan maksimal 5 nomor halaman di sekitar halaman aktif.
  const pages: number[] = [];
  const start = Math.max(1, Math.min(meta.page - 2, meta.totalPages - 4));
  for (let p = start; p <= Math.min(meta.totalPages, start + 4); p++) pages.push(p);

  const btn = "grid h-8 min-w-8 place-items-center rounded-md px-2 text-[13px] font-semibold transition-colors disabled:opacity-40";
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[13px] text-muted", className)}>
      {from > meta.total ? (
        // Halaman di luar jangkauan (mis. data di halaman terakhir baru saja dihapus / URL lama).
        <span>
          Halaman {angka(meta.page)} kosong.{" "}
          <button type="button" className="font-semibold text-primary-700 underline dark:text-primary-300" onClick={() => onPageChange(meta.totalPages)}>
            Ke halaman terakhir
          </button>
        </span>
      ) : (
        <span className="tabular">
          Menampilkan <b className="text-fg">{angka(from)}</b>–<b className="text-fg">{angka(to)}</b> dari <b className="text-fg">{angka(meta.total)}</b>
        </span>
      )}
      <div className="flex items-center gap-1">
        <button type="button" className={cn(btn, "hover:bg-surface-2")} disabled={meta.page <= 1} onClick={() => onPageChange(Math.min(meta.page - 1, meta.totalPages))} aria-label="Halaman sebelumnya">
          <ChevronLeft className="size-4" />
        </button>
        {pages.map((p) => (
          <button
            type="button"
            key={p}
            onClick={() => onPageChange(p)}
            aria-current={p === meta.page ? "page" : undefined}
            className={cn(btn, p === meta.page ? "bg-primary-600 text-white" : "hover:bg-surface-2")}
          >
            {p}
          </button>
        ))}
        <button type="button" className={cn(btn, "hover:bg-surface-2")} disabled={meta.page >= meta.totalPages} onClick={() => onPageChange(meta.page + 1)} aria-label="Halaman berikutnya">
          <ChevronRight className="size-4" />
        </button>
      </div>
    </div>
  );
}
