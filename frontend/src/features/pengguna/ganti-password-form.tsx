"use client";

/**
 * GANTI PASSWORD SENDIRI.
 * Aturan sama dengan backend. Setelah berhasil, semua sesi (termasuk sesi ini)
 * berakhir → diarahkan ke halaman login.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import { api, clearSessionMarker } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { resetSocket } from "@/hooks/use-socket";
import { siarkanSesi } from "@/lib/sesi-tab";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Alert } from "@/components/ui/feedback";
import { checkPasswordMin, passwordSchema, usePasswordMin } from "./password-rules";
import { PasswordMeter } from "./password-meter";

const schema = z
  .object({
    oldPassword: z.string().min(1, "Password lama wajib diisi"),
    newPassword: passwordSchema,
    confirm: z.string(),
  })
  .refine((d) => d.newPassword === d.confirm, { path: ["confirm"], message: "Konfirmasi tidak sama" })
  .refine((d) => d.oldPassword !== d.newPassword, { path: ["newPassword"], message: "Password baru harus berbeda" });
type Values = z.infer<typeof schema>;

export function GantiPasswordForm() {
  const router = useRouter();
  const qc = useQueryClient();
  const [show, setShow] = useState(false);
  const { register, handleSubmit, watch, setError, formState } = useForm<Values>({ resolver: zodResolver(schema) });
  const e = formState.errors;
  const passMin = usePasswordMin();

  const onSubmit = handleSubmit(async (v) => {
    const minErr = checkPasswordMin(v.newPassword, passMin);
    if (minErr) return setError("newPassword", { message: minErr });
    try {
      await api.post("/auth/change-password", { oldPassword: v.oldPassword, newPassword: v.newPassword });
      toast.success("Password diganti. Silakan login dengan password baru.");
      clearSessionMarker();
      siarkanSesi("keluar"); // semua sesi dicabut server → tab lain ikut ke halaman login
      resetSocket();
      qc.clear();
      router.replace("/login");
    } catch (err) {
      toastGagal(err, { judul: "Gagal mengganti password", setFields: (f) => Object.entries(f).forEach(([k, m]) => setError(k as keyof Values, { message: m })) });
    }
  });

  const type = show ? "text" : "password";
  return (
    <div className="mx-auto max-w-lg">
      <PageHeader title="Ganti Password" description="Gunakan password yang kuat & tidak dipakai di aplikasi lain." />
      <Card>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          <Field label="Password lama" error={e.oldPassword?.message}>
            <Input type={type} autoComplete="current-password" {...register("oldPassword")} invalid={!!e.oldPassword} />
          </Field>
          <Field label="Password baru" error={e.newPassword?.message} hint={`Minimal ${passMin} karakter, berisi huruf & angka`}>
            <Input type={type} autoComplete="new-password" {...register("newPassword")} invalid={!!e.newPassword} />
            <PasswordMeter value={watch("newPassword") ?? ""} />
          </Field>
          <Field label="Ulangi password baru" error={e.confirm?.message}>
            <Input type={type} autoComplete="new-password" {...register("confirm")} invalid={!!e.confirm} />
          </Field>
          <button type="button" onClick={() => setShow((s) => !s)} className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-fg">
            {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />} {show ? "Sembunyikan" : "Tampilkan"} password
          </button>
          <Alert tone="info">Setelah diganti, Anda akan keluar dari semua perangkat dan perlu login ulang.</Alert>
          <Button type="submit" icon={<KeyRound />} loading={formState.isSubmitting} className="w-full">
            Ganti password
          </Button>
        </form>
      </Card>
    </div>
  );
}
