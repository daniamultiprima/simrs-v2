"use client";

/**
 * FORM KLIEN API FHIR (tambah/ubah) + DIALOG SECRET SEKALI TAMPIL.
 * Secret klien tidak pernah tersimpan di server dalam bentuk asli — hanya muncul
 * sekali setelah dibuat / dirotasi. Tutup dialog = secret tidak bisa dilihat lagi.
 */
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { Copy, KeyRound } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Switch, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert } from "@/components/ui/feedback";
import { toastGagal } from "@/lib/umpan-balik";
import { toInputDateTime } from "@/lib/format";
import { simpanKlien, useKlienMutation, useScopeKatalog, type KlienApi, type KlienDenganSecret, type KlienInput } from "./api";

const IP_RE = /^(\d{1,3}(\.\d{1,3}){3}(\/(\d|[12]\d|3[0-2]))?|[0-9a-fA-F:]+)$/;

const schema = z.object({
  nama: z.string().trim().min(1, "Nama klien wajib diisi").max(120),
  deskripsi: z.string().trim().max(500).optional(),
  scopes: z.array(z.string()).min(1, "Pilih minimal satu scope"),
  ip_izin: z
    .string()
    .max(1000)
    .refine((s) => s.split(/[\s,]+/).filter(Boolean).every((x) => IP_RE.test(x)), "Alamat IP/CIDR tidak valid (contoh 10.10.1.5 atau 10.10.0.0/16)"),
  kedaluwarsa_at: z.string().optional(),
  aktif: z.boolean(),
});
type Values = z.infer<typeof schema>;

export function KlienForm({ open, onOpenChange, klien, onSecret }: { open: boolean; onOpenChange: (o: boolean) => void; klien?: KlienApi | null; onSecret: (k: KlienDenganSecret) => void }) {
  const isEdit = Boolean(klien);
  const { data: katalog } = useScopeKatalog();
  const save = useKlienMutation(simpanKlien);
  const { register, handleSubmit, reset, setError, watch, setValue, formState } = useForm<Values>({ resolver: zodResolver(schema) });
  const errors = formState.errors;

  useEffect(() => {
    if (!open) return;
    reset({
      nama: klien?.nama ?? "",
      deskripsi: klien?.deskripsi ?? "",
      scopes: klien?.scopes ?? [],
      ip_izin: (klien?.ip_izin ?? []).join("\n"),
      kedaluwarsa_at: klien?.kedaluwarsa_at ? klien.kedaluwarsa_at.slice(0, 16).replace(" ", "T") : "",
      aktif: klien ? Boolean(klien.aktif) : true,
    });
  }, [open, klien, reset]);

  const submit = handleSubmit(async (v) => {
    const data: KlienInput = {
      nama: v.nama,
      deskripsi: v.deskripsi?.trim() || null,
      scopes: v.scopes,
      ip_izin: v.ip_izin.split(/[\s,]+/).filter(Boolean),
      kedaluwarsa_at: v.kedaluwarsa_at ? `${v.kedaluwarsa_at.replace("T", " ")}:00` : null,
      aktif: v.aktif,
    };
    try {
      const out = await save.mutateAsync({ id: klien?.id, data });
      onOpenChange(false);
      if ("client_secret" in out) onSecret(out as KlienDenganSecret);
      else toast.success("Klien API diperbarui");
    } catch (e) {
      toastGagal(e, { setFields: (f) => Object.entries(f).forEach(([k, m]) => setError(k as keyof Values, { message: m })) });
    }
  });

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={isEdit ? `Ubah klien ${klien?.nama}` : "Tambah klien API FHIR"}
      description="Klien mesin-ke-mesin membaca data RME lewat /api/v1/fhir/r4 (baca-saja). Beri scope seminimal mungkin."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button onClick={submit} loading={save.isPending}>
            {isEdit ? "Simpan" : "Buat klien & tampilkan secret"}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <FormGrid>
          <Field label="Nama klien" required error={errors.nama?.message}>
            <Input {...register("nama")} placeholder="mis. Bridging E-Klaim, Data Warehouse" />
          </Field>
          <Field label="Kedaluwarsa (opsional)" hint="Kosong = berlaku sampai dicabut" error={errors.kedaluwarsa_at?.message}>
            <Input type="datetime-local" min={toInputDateTime()} {...register("kedaluwarsa_at")} />
          </Field>
        </FormGrid>
        <Field label="Deskripsi / pemilik sistem / dasar PKS" error={errors.deskripsi?.message}>
          <Textarea rows={2} {...register("deskripsi")} placeholder="Sistem, vendor, penanggung jawab, nomor PKS pemrosesan data" />
        </Field>
        <Field label="Scope (hak baca)" required error={errors.scopes?.message}>
          <div className="grid gap-2 sm:grid-cols-2">
            {(katalog ?? []).map((s) => (
              <Checkbox key={s.scope} value={s.scope} {...register("scopes")} label={<span><code className="text-xs">{s.scope}</code><br /><span className="text-xs text-muted">{s.label}</span></span>} />
            ))}
          </div>
        </Field>
        <Field label="IP yang diizinkan (opsional)" hint="Satu per baris; IP atau CIDR IPv4. Kosong = semua IP (tidak disarankan untuk produksi)." error={errors.ip_izin?.message}>
          <Textarea rows={3} {...register("ip_izin")} placeholder={"10.10.1.5\n10.20.0.0/16"} className="font-mono text-xs" />
        </Field>
        {isEdit && <Switch checked={watch("aktif")} onChange={(v) => setValue("aktif", v)} label="Klien aktif" />}
      </form>
    </Modal>
  );
}

export function SecretDialog({ klien, onClose }: { klien: KlienDenganSecret | null; onClose: () => void }) {
  const salin = (teks: string, label: string) =>
    navigator.clipboard
      .writeText(teks)
      .then(() => toast.success(`${label} disalin`))
      .catch(() => toast.error("Gagal menyalin — salin manual"));
  return (
    <Modal
      open={Boolean(klien)}
      onOpenChange={(o) => !o && onClose()}
      title="Simpan kredensial klien sekarang"
      description="Secret hanya ditampilkan SEKALI. SIMRS hanya menyimpan hash-nya."
      footer={<Button onClick={onClose}>Sudah saya simpan</Button>}
    >
      {klien && (
        <div className="space-y-4">
          <Alert tone="warning" title="Perlakukan seperti password">
            Kirim ke pengelola sistem klien lewat saluran aman (bukan chat/email biasa). Jika hilang atau bocor, lakukan <b>Rotasi secret</b>.
          </Alert>
          {[
            ["Client ID", klien.client_id],
            ["Client Secret", klien.client_secret],
            ["API key (alternatif header X-API-Key)", `${klien.client_id}.${klien.client_secret}`],
          ].map(([label, nilai]) => (
            <Field key={label} label={label}>
              <div className="flex gap-2">
                <Input readOnly value={nilai} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
                <Button variant="outline" icon={<Copy />} onClick={() => salin(nilai, label)} aria-label={`Salin ${label}`} />
              </div>
            </Field>
          ))}
          <p className="flex items-start gap-2 text-xs text-muted">
            <KeyRound className="mt-0.5 size-4 shrink-0" />
            Token: <code>POST /api/v1/fhir/oauth/token</code> (grant_type=client_credentials, HTTP Basic client_id:secret) → Bearer 15 menit. Basis FHIR: <code>/api/v1/fhir/r4</code>.
          </p>
        </div>
      )}
    </Modal>
  );
}
