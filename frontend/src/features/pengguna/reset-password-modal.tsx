"use client";

/**
 * Reset password pengguna oleh admin. Semua sesi pengguna tsb langsung keluar.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, Dices } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Alert } from "@/components/ui/feedback";
import { useAksesMutation, type Pengguna } from "./api";
import { checkPasswordMin, generatePassword, passwordSchema, usePasswordMin } from "./password-rules";
import { PasswordMeter } from "./password-meter";

export function ResetPasswordModal({ pengguna, onClose }: { pengguna: Pengguna | null; onClose: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reset = useAksesMutation(({ id, password }: { id: number; password: string }) => api.post(`/pengguna/${id}/reset-password`, { password }));
  const passMin = usePasswordMin();

  useEffect(() => {
    if (pengguna) {
      setPassword(generatePassword(passMin));
      setError(null);
    }
  }, [pengguna, passMin]);

  const submit = async () => {
    const p = passwordSchema.safeParse(password);
    if (!p.success) return setError(p.error.issues[0].message);
    const minErr = checkPasswordMin(password, passMin);
    if (minErr) return setError(minErr);
    try {
      await reset.mutateAsync({ id: pengguna!.id, password });
      toast.success(`Password @${pengguna!.username} direset`);
      onClose();
    } catch (e) {
      toastGagal(e, { judul: "Gagal reset password", setFields: (f) => setError(f.password ?? Object.values(f)[0] ?? null) });
    }
  };

  return (
    <Modal
      open={Boolean(pengguna)}
      onOpenChange={(o) => !o && onClose()}
      size="sm"
      title="Reset Password"
      description={pengguna ? `${pengguna.nama} (@${pengguna.username})` : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="danger" onClick={submit} loading={reset.isPending}>
            Reset password
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Alert tone="warning">Pengguna akan keluar dari semua perangkat. Sampaikan password baru secara langsung & minta segera diganti.</Alert>
        <Field label="Password baru" error={error ?? undefined}>
          <div className="flex gap-2">
            <Input value={password} onChange={(e) => setPassword(e.target.value)} className="font-mono" autoComplete="new-password" />
            <Button variant="outline" size="icon" onClick={() => setPassword(generatePassword(passMin))} aria-label="Buat acak">
              <Dices />
            </Button>
            <Button
              variant="outline"
              size="icon"
              onClick={() => navigator.clipboard?.writeText(password).then(() => toast.success("Disalin"))}
              aria-label="Salin"
            >
              <Copy />
            </Button>
          </div>
          <PasswordMeter value={password} />
        </Field>
      </div>
    </Modal>
  );
}
