"use client";

/**
 * Unggah gambar branding (logo, logo gelap, gambar login, logo kanan kop).
 * File diperiksa di browser (tipe & ukuran ≤ 2 MB) lalu diverifikasi ulang
 * oleh server (magic bytes, SVG tanpa script).
 */
import { useRef, useState } from "react";
import { toast } from "sonner";
import { ImageUp, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

const ACCEPT = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"];
const MAX_BYTES = 2 * 1024 * 1024;

export function ImageUpload({
  value,
  onChange,
  label,
  hint,
  dark,
  wide,
  accept = ACCEPT,
  validate,
}: {
  value: string;
  onChange: (url: string) => void;
  label: string;
  hint?: string;
  dark?: boolean;
  wide?: boolean;
  /** Batasi tipe file (default PNG/JPG/WEBP/SVG). */
  accept?: string[];
  /** Validasi tambahan di browser (mis. ukuran piksel ikon PWA). Kembalikan pesan error atau null. */
  validate?: (file: File) => Promise<string | null>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (!accept.includes(file.type)) return toast.error(`Format harus ${accept.map((a) => a.replace("image/", "").replace("+xml", "").toUpperCase()).join(" / ")}`);
    if (file.size > MAX_BYTES) return toast.error("Ukuran gambar maksimal 2 MB");
    if (validate) {
      const msg = await validate(file);
      if (msg) return toast.error(msg);
    }
    const form = new FormData();
    form.append("file", file);
    setUploading(true);
    try {
      const { url } = await api.upload<{ url: string }>("/pengaturan/logo", form);
      onChange(url);
      toast.success("Gambar diunggah — jangan lupa klik Simpan");
    } catch (e) {
      toastGagal(e, { judul: "Gagal mengunggah" });
    } finally {
      setUploading(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div>
      <p className="mb-1.5 text-[13px] font-semibold">{label}</p>
      <div className="flex items-center gap-4">
        <div
          className={cn(
            "grid shrink-0 place-items-center overflow-hidden rounded-xl border border-dashed border-border-strong",
            wide ? "h-20 w-36" : "size-20",
            dark ? "bg-slate-900" : "bg-surface-2",
          )}
        >
          {value ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={value} alt={label} className="max-h-full max-w-full object-contain p-1.5" />
          ) : (
            <ImageUp className="size-6 text-subtle" />
          )}
        </div>
        <div className="space-y-2">
          <div className="flex gap-2">
            <Button size="sm" variant="outline" loading={uploading} onClick={() => input.current?.click()}>
              {value ? "Ganti" : "Unggah"}
            </Button>
            {value && (
              <Button size="sm" variant="danger-ghost" icon={<Trash2 />} onClick={() => onChange("")}>
                Hapus
              </Button>
            )}
          </div>
          {hint && <p className="text-xs text-subtle">{hint}</p>}
        </div>
      </div>
      <input ref={input} type="file" accept={accept.join(",")} className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
    </div>
  );
}

/** Baca dimensi gambar di browser (untuk validasi ikon). */
export function imageSize(file: File): Promise<{ w: number; h: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({ w: img.naturalWidth, h: img.naturalHeight });
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Gambar tidak bisa dibaca"));
    };
    img.src = url;
  });
}
