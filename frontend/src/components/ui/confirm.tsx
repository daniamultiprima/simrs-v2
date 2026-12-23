"use client";

/**
 * Dialog konfirmasi yang bisa dipanggil seperti fungsi:
 *
 *   const confirm = useConfirm();
 *   if (await confirm({ title: "Hapus pasien?", tone: "danger" })) { ... }
 *
 * Opsi `reason: true` menampilkan kolom alasan (wajib) — dipakai untuk aksi
 * yang harus tercatat alasannya (batal kunjungan, hapus CPPT, batal bayar).
 */
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, HelpCircle } from "lucide-react";
import { Modal } from "./modal";
import { Button } from "./button";
import { Input, Textarea } from "./input";
import { Field } from "./field";

type ConfirmOptions = {
  title: string;
  description?: ReactNode;
  confirmText?: string;
  cancelText?: string;
  tone?: "danger" | "primary";
  reason?: boolean;
  reasonLabel?: string;
  /** Panjang minimal isian (default 3) — samakan dengan validasi server. */
  reasonMinLength?: number;
  /** Isian rahasia (mis. konfirmasi password): input tersamar & TIDAK di-trim. */
  reasonSecret?: boolean;
};
type ConfirmResult = false | { reason: string } | true;
type Ctx = (opts: ConfirmOptions) => Promise<ConfirmResult>;

const ConfirmContext = createContext<Ctx | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const [reason, setReason] = useState("");
  const resolver = useRef<(v: ConfirmResult) => void>(null);

  const confirm = useCallback<Ctx>((o) => {
    // Dialog sebelumnya belum dijawab (mis. dua klik cepat) → anggap dibatalkan,
    // jangan biarkan promise-nya menggantung selamanya.
    resolver.current?.(false);
    setReason("");
    setOpts(o);
    return new Promise<ConfirmResult>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const close = (v: ConfirmResult) => {
    resolver.current?.(v);
    resolver.current = null;
    setOpts(null);
  };

  const danger = opts?.tone === "danger";
  const minLen = opts?.reasonMinLength ?? 3;
  const reasonValue = opts?.reasonSecret ? reason : reason.trim();
  const reasonMissing = Boolean(opts?.reason) && reasonValue.length < minLen;

  return (
    <ConfirmContext value={confirm}>
      {children}
      <Modal
        open={Boolean(opts)}
        onOpenChange={(o) => !o && close(false)}
        size="sm"
        dismissable
        title={
          <span className="flex items-center gap-2">
            {danger ? <AlertTriangle className="size-5 text-danger" /> : <HelpCircle className="size-5 text-primary-600" />}
            {opts?.title}
          </span>
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => close(false)}>
              {opts?.cancelText ?? "Batal"}
            </Button>
            <Button variant={danger ? "danger" : "primary"} disabled={reasonMissing} onClick={() => close(opts?.reason ? { reason: reasonValue } : true)}>
              {opts?.confirmText ?? "Ya, lanjutkan"}
            </Button>
          </>
        }
      >
        {opts?.description && <div className="text-sm text-muted">{opts.description}</div>}
        {opts?.reason && (
          <Field label={opts.reasonLabel ?? "Alasan"} required className="mt-4">
            {opts.reasonSecret ? (
              <Input
                type="password"
                autoFocus
                autoComplete="current-password"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !reasonMissing) close({ reason: reasonValue });
                }}
              />
            ) : (
              <Textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder={`Tuliskan alasan (minimal ${minLen} karakter)`} />
            )}
          </Field>
        )}
      </Modal>
    </ConfirmContext>
  );
}

export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error("useConfirm harus dipakai di dalam <ConfirmProvider>");
  return ctx;
}
