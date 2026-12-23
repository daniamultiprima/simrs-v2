"use client";

/**
 * Modal (dialog di tengah) & Drawer (panel geser dari kanan).
 * Berbasis Radix Dialog → aksesibel: fokus terkunci di dalam, tombol Esc menutup,
 * pembaca layar membaca judulnya.
 *
 *   <Modal open={open} onOpenChange={setOpen} title="Tambah Pasien" footer={<Button>Simpan</Button>}>
 *     ...isi form...
 *   </Modal>
 *
 * KIRIM DENGAN ENTER — beri `onSubmit` & jadikan tombol utama `type="submit"` (TANPA onClick):
 *   <Modal ... onSubmit={simpan} footer={<><Button variant="outline" onClick={tutup}>Batal</Button>
 *     <Button type="submit" loading={m.isPending}>Simpan</Button></>}>
 * Isi + footer dibungkus <form>, sehingga Enter di kolom isian menjalankan `onSubmit` (Enter di <textarea>
 * tetap baris baru; Enter di Combobox tidak ikut karena daftar pilihannya di Portal). Saat tombol submit
 * nonaktif/loading, browser tidak mengirim lewat Enter → tidak ada kirim ganda. JANGAN pakai `onSubmit`
 * bila isi dialog sudah punya <form> sendiri (form bersarang tidak sah), dan JANGAN untuk dialog aksi
 * berbahaya (hapus/batal/konfirmasi) — tombol aksi itu harus diklik dengan sengaja.
 */
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { cn } from "@/lib/cn";

const SIZES = { sm: "max-w-md", md: "max-w-xl", lg: "max-w-3xl", xl: "max-w-5xl", full: "max-w-[96vw]" } as const;

type BaseProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** Cegah tertutup saat klik di luar (mis. form panjang yang belum disimpan). */
  dismissable?: boolean;
  /** Aktifkan kirim dengan Enter (lihat catatan di atas). Tombol utama footer wajib `type="submit"`. */
  onSubmit?: () => unknown;
};

/** Jeda penahan kirim ganda bila `onSubmit` tidak mengembalikan Promise (cukup sampai tombol ter-render loading). */
const JEDA_KIRIM_MS = 500;

/** Isi + footer; dibungkus <form> bila `onSubmit` diisi. */
function Badan({ children, footer, footerClass, onSubmit }: { children: ReactNode; footer?: ReactNode; footerClass: string; onSubmit?: () => unknown }) {
  // Enter ganda tanpa jeda (pemindai/makro) bisa tiba SEBELUM `isPending` membuat tombol submit nonaktif
  // (status mutasi baru ter-render di tick berikutnya) → tahan di sini: sampai Promise selesai, atau ±500 ms.
  const sibuk = useRef(false);
  const isi = (
    <>
      <div className="scrollbar-thin flex-1 overflow-y-auto px-6 py-5">{children}</div>
      {footer && <footer className={footerClass}>{footer}</footer>}
    </>
  );
  if (!onSubmit) return isi;
  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        // Event React merambat menembus Portal → jangan sampai mengirim <form> halaman di belakang dialog.
        e.stopPropagation();
        if (sibuk.current) return;
        sibuk.current = true;
        const lepas = () => {
          sibuk.current = false;
        };
        let hasil: unknown;
        try {
          hasil = onSubmit();
        } catch (err) {
          lepas();
          throw err;
        }
        if (hasil && typeof (hasil as PromiseLike<unknown>).then === "function") (hasil as PromiseLike<unknown>).then(lepas, lepas);
        else setTimeout(lepas, JEDA_KIRIM_MS);
      }}
    >
      {isi}
    </form>
  );
}

export function Modal({ open, onOpenChange, title, description, children, footer, size = "md", dismissable = false, onSubmit }: BaseProps & { size?: keyof typeof SIZES }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-[2px] data-[state=open]:animate-fade-in" />
        <Dialog.Content
          onInteractOutside={(e) => !dismissable && e.preventDefault()}
          className={cn(
            "fixed left-1/2 top-1/2 z-50 flex max-h-[92vh] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col",
            "rounded-2xl border border-border bg-surface shadow-pop data-[state=open]:animate-slide-up",
            SIZES[size],
          )}
        >
          <header className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
            <div className="min-w-0">
              <Dialog.Title className="text-lg font-bold text-fg">{title}</Dialog.Title>
              {description ? (
                <Dialog.Description className="mt-0.5 text-[13px] text-muted">{description}</Dialog.Description>
              ) : (
                <Dialog.Description className="sr-only">{typeof title === "string" ? title : "Dialog"}</Dialog.Description>
              )}
            </div>
            <Dialog.Close className="-mr-2 grid size-8 place-items-center rounded-lg text-subtle hover:bg-surface-2 hover:text-fg" aria-label="Tutup">
              <X className="size-5" />
            </Dialog.Close>
          </header>
          <Badan footer={footer} onSubmit={onSubmit} footerClass="flex flex-wrap items-center justify-end gap-2 border-t border-border bg-surface-2/50 px-6 py-3.5 rounded-b-2xl">
            {children}
          </Badan>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Drawer({ open, onOpenChange, title, description, children, footer, width = "max-w-2xl", dismissable = true, onSubmit }: BaseProps & { width?: string }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/30 data-[state=open]:animate-fade-in" />
        <Dialog.Content
          onInteractOutside={(e) => !dismissable && e.preventDefault()}
          className={cn("fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-border bg-surface shadow-pop data-[state=open]:animate-slide-in-right", width)}
        >
          <header className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
            <div className="min-w-0">
              <Dialog.Title className="text-lg font-bold text-fg">{title}</Dialog.Title>
              <Dialog.Description className={description ? "mt-0.5 text-[13px] text-muted" : "sr-only"}>{description ?? "Panel"}</Dialog.Description>
            </div>
            <Dialog.Close className="-mr-2 grid size-8 place-items-center rounded-lg text-subtle hover:bg-surface-2 hover:text-fg" aria-label="Tutup">
              <X className="size-5" />
            </Dialog.Close>
          </header>
          <Badan footer={footer} onSubmit={onSubmit} footerClass="flex flex-wrap items-center justify-end gap-2 border-t border-border px-6 py-3.5">
            {children}
          </Badan>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
