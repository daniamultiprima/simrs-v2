"use client";

/**
 * COMBOBOX — dropdown dengan pencarian ke server.
 * Dipakai untuk data besar: pasien, dokter, ICD-10, obat, layanan, wilayah.
 *
 *   <Combobox
 *     endpoint="/master/nakes/options" params={{ profesi: "DOKTER" }}
 *     value={dokterId} onChange={(v, opt) => setDokterId(v)}
 *     placeholder="Pilih dokter"
 *   />
 *
 * - Pencarian di-debounce 250 ms (tidak membanjiri server tiap ketikan)
 * - Hasil di-cache oleh React Query
 * - Mendukung navigasi keyboard (panah, Enter, Esc)
 */
import { useState, type ReactNode } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Command } from "cmdk";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronsUpDown, Loader2, Search, X } from "lucide-react";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { Option } from "@/lib/types";
import { useDebounce } from "@/hooks/use-debounce";
import { inputBase } from "./input";
import { useFieldControl } from "./field-context";

type Props<V extends string | number> = {
  /** Endpoint API yang mengembalikan Option[] (value, label). */
  endpoint?: string;
  /** Parameter tambahan untuk endpoint (filter). */
  params?: Record<string, string | number | boolean | undefined | (string | number)[]>;
  /** Atau berikan opsi statis. */
  options?: Option<V>[];
  value: V | null | undefined;
  onChange: (value: V | null, option: Option<V> | null) => void;
  placeholder?: string;
  /** Label yang ditampilkan saat value sudah ada tapi opsi belum dimuat (mode edit). */
  initialLabel?: string;
  /** Minimal huruf sebelum mencari (mis. 2 untuk ICD). */
  minChars?: number;
  disabled?: boolean;
  invalid?: boolean;
  /** id tombol pemicu (bawaan: dari <Field> pembungkus). */
  id?: string;
  "aria-label"?: string;
  clearable?: boolean;
  renderOption?: (opt: Option<V>) => ReactNode;
  className?: string;
};

export function Combobox<V extends string | number>({
  endpoint,
  params,
  options: staticOptions,
  value,
  onChange,
  placeholder = "Pilih...",
  initialLabel,
  minChars = 0,
  disabled,
  invalid: invalidProp,
  id: idProp,
  "aria-label": ariaLabel,
  clearable = true,
  renderOption,
  className,
}: Props<V>) {
  const { invalid, ...a11y } = useFieldControl({ id: idProp, invalid: invalidProp });
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Option<V> | null>(null);
  const q = useDebounce(search, 250);

  const enabled = Boolean(endpoint) && open && q.length >= minChars;
  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: ["combobox", endpoint, params, q],
    queryFn: ({ signal }) => api.get<Option<V>[]>(endpoint!, { ...params, q }, signal),
    enabled,
    staleTime: 60_000,
  });

  // Untuk opsi statis, filter di sisi klien.
  const options = staticOptions ? staticOptions.filter((o) => o.label.toLowerCase().includes(search.toLowerCase())) : (data ?? []);

  const label =
    value == null || value === ""
      ? null
      : (selected?.value === value ? selected.label : null) ?? staticOptions?.find((o) => o.value === value)?.label ?? data?.find((o) => o.value === value)?.label ?? initialLabel ?? String(value);

  return (
    <Popover.Root open={open} onOpenChange={(o) => !disabled && setOpen(o)}>
      <Popover.Trigger asChild>
        <button
          type="button"
          disabled={disabled}
          {...a11y}
          aria-label={ariaLabel}
          className={cn(inputBase, "flex h-10 items-center justify-between gap-2 text-left", invalid && "border-danger", className)}
        >
          <span className={cn("truncate", !label && "text-subtle")}>{label ?? placeholder}</span>
          <span className="flex shrink-0 items-center gap-1 text-subtle">
            {clearable && label && !disabled && (
              <span
                role="button"
                tabIndex={-1}
                aria-label="Kosongkan"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelected(null);
                  onChange(null, null);
                }}
                className="rounded p-0.5 hover:bg-surface-3 hover:text-fg"
              >
                <X className="size-3.5" />
              </span>
            )}
            <ChevronsUpDown className="size-4" />
          </span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          className="z-[60] w-[var(--radix-popover-trigger-width)] min-w-[260px] overflow-hidden rounded-xl border border-border bg-surface shadow-pop data-[state=open]:animate-fade-in"
        >
          <Command shouldFilter={false} loop>
            <div className="flex items-center gap-2 border-b border-border px-3">
              <Search className="size-4 text-subtle" />
              <Command.Input
                value={search}
                onValueChange={setSearch}
                placeholder={minChars > 0 ? `Ketik minimal ${minChars} huruf...` : "Cari..."}
                className="h-10 w-full bg-transparent text-sm outline-none placeholder:text-subtle"
              />
              {isFetching && <Loader2 className="size-4 animate-spin text-subtle" />}
            </div>
            <Command.List className="scrollbar-thin max-h-72 overflow-y-auto p-1">
              {isError && !isFetching ? (
                <div className="px-3 py-5 text-center text-sm text-danger">
                  Gagal memuat pilihan.{" "}
                  <button type="button" className="font-semibold underline" onClick={() => void refetch()}>
                    Coba lagi
                  </button>
                </div>
              ) : (
                !isFetching &&
                q.length >= minChars && <Command.Empty className="px-3 py-6 text-center text-sm text-muted">Tidak ditemukan</Command.Empty>
              )}
              {isFetching && !options.length && <div className="px-3 py-5 text-center text-sm text-muted">Memuat…</div>}
              {options.map((opt) => (
                <Command.Item
                  key={String(opt.value)}
                  value={String(opt.value)}
                  onSelect={() => {
                    setSelected(opt);
                    onChange(opt.value, opt);
                    setOpen(false);
                    setSearch("");
                  }}
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm data-[selected=true]:bg-primary-soft"
                >
                  <Check className={cn("size-4 shrink-0 text-primary-600", opt.value === value ? "opacity-100" : "opacity-0")} />
                  <span className="min-w-0 flex-1">{renderOption ? renderOption(opt) : opt.label}</span>
                </Command.Item>
              ))}
            </Command.List>
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
