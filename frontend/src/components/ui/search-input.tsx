"use client";

/**
 * Kotak pencarian dengan debounce bawaan.
 *   <SearchInput value={q} onChange={setQ} placeholder="Cari No. RM / NIK / nama" />
 * `onChange` dipanggil 300 ms setelah pengguna berhenti mengetik.
 * Tekan "/" di mana saja untuk langsung fokus ke kotak pencarian (shortcut).
 */
import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { inputBase, invalidCls } from "./input";
import { useFieldControl } from "./field-context";

export function SearchInput({
  value,
  onChange,
  placeholder = "Cari...",
  className,
  autoFocus,
  shortcut = true,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
  shortcut?: boolean;
}) {
  const [text, setText] = useState(value);
  // `invalid` bukan atribut DOM — jangan ikut disebar ke <input> (React: "non-boolean attribute invalid").
  const { invalid, ...a11y } = useFieldControl({});
  const ref = useRef<HTMLInputElement>(null);

  // Sinkron jika value diubah dari luar (mis. tombol reset filter).
  // Bandingkan versi trim agar spasi yang sedang diketik tidak terhapus.
  useEffect(() => {
    setText((t) => (t.trim() === value ? t : value));
  }, [value]);

  useEffect(() => {
    if (text.trim() === value) return;
    const t = setTimeout(() => onChange(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text, value, onChange]);

  useEffect(() => {
    if (!shortcut) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key === "/" && tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcut]);

  return (
    <div className={cn("relative w-full sm:w-80", className)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle" />
      <input
        ref={ref}
        type="search"
        {...a11y}
        // Tanpa <Field>/label → nama aksesibel dari placeholder (placeholder bukan label).
        aria-label={a11y.id ? undefined : placeholder}
        autoFocus={autoFocus}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && setText("")}
        placeholder={placeholder}
        className={cn(inputBase, "h-10 pl-9 pr-9 [&::-webkit-search-cancel-button]:hidden", invalid && invalidCls)}
      />
      {text ? (
        <button type="button" onClick={() => setText("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-subtle hover:text-fg" aria-label="Hapus pencarian">
          <X className="size-4" />
        </button>
      ) : (
        shortcut && <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded border border-border bg-surface-2 px-1.5 text-[10px] font-semibold text-subtle sm:block">/</kbd>
      )}
    </div>
  );
}
