"use client";

/**
 * AREA UNGGAH FILE — seret & lepas, klik untuk memilih, atau tempel (Ctrl+V)
 * gambar dari clipboard (mis. hasil screenshot alat).
 *
 *   <FileDropzone accept="image/*,application/pdf" maxSizeMb={10} multiple onFiles={(files) => unggah(files)} />
 *
 * File yang melebihi ukuran / tipe tidak sesuai ditolak dengan pesan jelas
 * (validasi akhir tetap di server).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { UploadCloud } from "lucide-react";
import { cn } from "@/lib/cn";
import { formatBytes } from "./fetch-file";

/** Cocokkan file dengan string accept (".pdf,image/*,application/dicom"). */
function matchAccept(file: File, accept?: string) {
  if (!accept) return true;
  const name = file.name.toLowerCase();
  return accept
    .split(",")
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean)
    .some((a) => (a.startsWith(".") ? name.endsWith(a) : a.endsWith("/*") ? file.type.startsWith(a.slice(0, -1)) : file.type === a));
}

export function FileDropzone({
  accept,
  maxSizeMb = 10,
  multiple,
  onFiles,
  disabled,
}: {
  accept?: string;
  maxSizeMb?: number;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  const handle = useCallback(
    (list: FileList | File[] | null) => {
      if (!list || disabled) return;
      const arr = Array.from(list).slice(0, multiple ? 20 : 1);
      const ok: File[] = [];
      const errs: string[] = [];
      for (const f of arr) {
        if (!matchAccept(f, accept)) errs.push(`${f.name}: tipe file tidak didukung`);
        else if (f.size > maxSizeMb * 1024 * 1024) errs.push(`${f.name}: ${formatBytes(f.size)} melebihi batas ${maxSizeMb} MB`);
        else ok.push(f);
      }
      setErrors(errs);
      if (ok.length) onFiles(ok);
    },
    [accept, maxSizeMb, multiple, onFiles, disabled],
  );

  // Tempel dari clipboard saat kursor/fokus di area ini.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length) {
        e.preventDefault();
        handle(files);
      }
    };
    el.addEventListener("paste", onPaste);
    return () => el.removeEventListener("paste", onPaste);
  }, [handle]);

  return (
    <div className="space-y-1.5">
      <div
        ref={boxRef}
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled}
        aria-label="Unggah file: seret ke sini, klik, atau tempel"
        onClick={() => !disabled && inputRef.current?.click()}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), inputRef.current?.click())}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          handle(e.dataTransfer.files);
        }}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors",
          over ? "border-primary-600 bg-primary-soft" : "border-border-strong hover:border-primary-400 hover:bg-surface-2",
          disabled && "cursor-not-allowed opacity-50",
        )}
      >
        <UploadCloud className={cn("size-7", over ? "text-primary-600" : "text-subtle")} />
        <p className="text-sm font-semibold">
          Seret file ke sini, <span className="text-primary-700 dark:text-primary-300">pilih file</span>, atau tempel (Ctrl+V)
        </p>
        <p className="text-xs text-subtle">
          {accept ? accept.replaceAll(",", ", ") : "Semua tipe"} · maks {maxSizeMb} MB{multiple ? " · bisa beberapa file" : ""}
        </p>
        <input
          ref={inputRef}
          type="file"
          className="hidden"
          accept={accept}
          multiple={multiple}
          onChange={(e) => {
            handle(e.target.files);
            e.target.value = ""; // izinkan memilih file yang sama lagi
          }}
        />
      </div>
      {errors.map((e) => (
        <p key={e} className="text-xs font-medium text-danger">
          {e}
        </p>
      ))}
    </div>
  );
}
