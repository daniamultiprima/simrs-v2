"use client";

/**
 * INPUT PINDAI — ramah pemindai barcode/QR mode keyboard (keyboard wedge): pemindai "mengetik"
 * sangat cepat lalu mengirim Enter. Komponen mencatat apakah isian berasal dari pemindai
 * (rata-rata < 40 ms per karakter) atau diketik manual, untuk jejak audit verifikasi.
 * Enter memanggil `onEnter` (mis. pindah ke kolom berikutnya / kirim).
 */
import { forwardRef, useRef, type KeyboardEvent } from "react";
import { ScanLine } from "lucide-react";
import { Input } from "@/components/ui/input";

export type MetodePindai = "PINDAI" | "KETIK";

type Props = {
  value: string;
  onChange: (v: string, metode: MetodePindai) => void;
  onEnter?: () => void;
  placeholder?: string;
  invalid?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  maxLength?: number;
  "aria-label"?: string;
};

export const ScanInput = forwardRef<HTMLInputElement, Props>(function ScanInput({ value, onChange, onEnter, placeholder, invalid, disabled, autoFocus, maxLength = 80, ...rest }, ref) {
  const awal = useRef<number | null>(null);
  const metode = (panjang: number): MetodePindai => {
    if (awal.current == null || panjang < 4) return "KETIK";
    return (performance.now() - awal.current) / panjang < 40 ? "PINDAI" : "KETIK";
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      onEnter?.();
    }
  };
  return (
    <Input
      ref={ref}
      value={value}
      onChange={(e) => {
        const v = e.target.value;
        if (!value || !v) awal.current = v ? performance.now() : null;
        onChange(v, metode(v.length));
      }}
      onKeyDown={onKeyDown}
      placeholder={placeholder}
      invalid={invalid}
      disabled={disabled}
      autoFocus={autoFocus}
      maxLength={maxLength}
      autoComplete="off"
      spellCheck={false}
      inputMode="text"
      leading={<ScanLine className="size-4" />}
      className="font-mono"
      aria-label={rest["aria-label"]}
    />
  );
});
