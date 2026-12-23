"use client";

/**
 * PROFIL SAYA (/akun) — data kontak & foto pengguna yang sedang login.
 * Hak akses (peran, izin, unit) tidak bisa diubah sendiri — hanya oleh
 * pengguna dengan tingkat lebih tinggi di menu Pengguna & Akses.
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Camera, KeyRound, Save, Trash2, UserRound, ShieldCheck } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { inisial, relatif, tanggal } from "@/lib/format";
import { ME_KEY } from "@/hooks/use-auth";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { TeleponInput } from "@/components/ui/standar-input";
import { cekTelepon, normalTelepon } from "@/lib/standar";
import { Badge } from "@/components/ui/badge";
import { ErrorState, Spinner } from "@/components/ui/feedback";
import { levelLabel, levelTone } from "./api";

type Profil = {
  username: string;
  nama: string;
  email: string | null;
  no_hp: string | null;
  foto_url: string | null;
  login_terakhir: string | null;
  created_at: string;
  peran_nama: string;
  level: number;
  atasan_nama: string | null;
  nakes_nama: string | null;
};

const PROFIL_KEY = ["auth", "profil"] as const;
const FOTO_TYPES = ["image/png", "image/jpeg", "image/webp"];

export function ProfilPage() {
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: PROFIL_KEY, queryFn: () => api.get<Profil>("/auth/me/profil") });
  const [form, setForm] = useState({ nama: "", email: "", no_hp: "" });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [fotoVer, setFotoVer] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (data) setForm({ nama: data.nama, email: data.email ?? "", no_hp: data.no_hp ?? "" });
  }, [data]);

  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;

  const dirty = form.nama !== data.nama || form.email !== (data.email ?? "") || (normalTelepon(form.no_hp) ?? form.no_hp.trim()) !== (normalTelepon(data.no_hp) ?? data.no_hp ?? "");

  const save = async () => {
    const e: Record<string, string> = {};
    if (!form.nama.trim()) e.nama = "Nama wajib diisi";
    if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) e.email = "Email tidak valid";
    // Standar E.164 bersama (lib/standar/telepon); spasi/strip/titik boleh, server menormalkan ke +62….
    if (form.no_hp.trim()) {
      const h = cekTelepon(form.no_hp);
      if (!h.ok) e.no_hp = h.pesan;
    }
    setErrs(e);
    if (Object.keys(e).length) return;
    setSaving(true);
    try {
      await api.patch("/auth/me", { nama: form.nama.trim(), email: form.email.trim(), no_hp: form.no_hp.trim() });
      toast.success("Profil disimpan");
      qc.invalidateQueries({ queryKey: PROFIL_KEY });
      qc.invalidateQueries({ queryKey: ME_KEY });
    } catch (ex) {
      toastGagal(ex, { setFields: setErrs });
    } finally {
      setSaving(false);
    }
  };

  const upload = async (file?: File) => {
    if (!file) return;
    if (!FOTO_TYPES.includes(file.type)) return toast.error("Foto harus JPG, PNG, atau WEBP");
    if (file.size > 2 * 1024 * 1024) return toast.error("Ukuran foto maksimal 2 MB");
    const fd = new FormData();
    fd.append("file", file);
    setUploading(true);
    try {
      await api.upload("/auth/me/foto", fd);
      setFotoVer(Date.now());
      toast.success("Foto profil diperbarui");
      qc.invalidateQueries({ queryKey: PROFIL_KEY });
      qc.invalidateQueries({ queryKey: ME_KEY });
    } catch (ex) {
      toast.error(errorMessage(ex));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const hapusFoto = async () => {
    try {
      await api.delete("/auth/me/foto");
      toast.success("Foto profil dihapus");
      qc.invalidateQueries({ queryKey: PROFIL_KEY });
      qc.invalidateQueries({ queryKey: ME_KEY });
    } catch (ex) {
      toast.error(errorMessage(ex));
    }
  };

  const fotoSrc = data.foto_url ? `${data.foto_url}${data.foto_url.includes("?") ? "&" : "?"}t=${fotoVer}` : null;

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Profil Saya"
        description="Data kontak & foto Anda. Hak akses diatur oleh atasan / admin."
        actions={
          <>
            {/* KEAMANAN: verifikasi 2 langkah & perangkat yang sedang login */}
            <Link href="/akun/keamanan" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-strong px-3 text-sm font-semibold hover:bg-surface-2">
              <ShieldCheck className="size-4" /> Keamanan & 2FA
            </Link>
            <Link href="/akun/password" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-strong px-3 text-sm font-semibold hover:bg-surface-2">
              <KeyRound className="size-4" /> Ganti password
            </Link>
          </>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        <Card className="flex flex-col items-center text-center">
          <div className="relative">
            {fotoSrc ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={fotoSrc} alt={`Foto ${data.nama}`} className="size-32 rounded-full border-4 border-surface object-cover shadow-card" />
            ) : (
              <div className="grid size-32 place-items-center rounded-full bg-primary-600 text-3xl font-extrabold text-white shadow-card">{inisial(data.nama)}</div>
            )}
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              className="absolute bottom-1 right-1 grid size-10 place-items-center rounded-full border-2 border-surface bg-primary-600 text-white shadow-card hover:bg-primary-700 disabled:opacity-60"
              aria-label="Ganti foto"
            >
              <Camera className="size-4" />
            </button>
          </div>
          <input ref={fileRef} type="file" accept={FOTO_TYPES.join(",")} capture="user" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
          <p className="mt-4 text-lg font-extrabold">{data.nama}</p>
          <p className="text-sm text-muted">@{data.username}</p>
          <div className="mt-3 flex flex-wrap justify-center gap-1.5">
            <Badge tone={levelTone(data.level)}>{data.peran_nama}</Badge>
            <Badge>{levelLabel(data.level)}</Badge>
          </div>
          {data.foto_url && (
            <Button size="sm" variant="danger-ghost" icon={<Trash2 />} className="mt-4" onClick={hapusFoto}>
              Hapus foto
            </Button>
          )}
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Data Kontak" icon={<UserRound />} />
            <FormGrid cols={2}>
              <Field label="Nama lengkap" required error={errs.nama} className="sm:col-span-2">
                <Input value={form.nama} onChange={(e) => setForm({ ...form, nama: e.target.value })} maxLength={150} invalid={!!errs.nama} />
              </Field>
              <Field label="Email" error={errs.email} hint="Untuk menerima notifikasi & slip gaji">
                <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} invalid={!!errs.email} />
              </Field>
              <Field label="No. HP" error={errs.no_hp}>
                <TeleponInput value={form.no_hp} onChange={(v) => setForm((x) => ({ ...x, no_hp: v }))} invalid={!!errs.no_hp} />
              </Field>
            </FormGrid>
            <div className="mt-5 flex justify-end">
              <Button icon={<Save />} onClick={save} loading={saving} disabled={!dirty}>
                Simpan
              </Button>
            </div>
          </Card>

          <Card>
            <CardHeader title="Akun & Akses" description="Hubungi admin bila ada yang perlu diubah." />
            <DescList
              items={[
                { label: "Peran", value: `${data.peran_nama} (level ${data.level})` },
                { label: "Atasan langsung", value: data.atasan_nama },
                { label: "Tenaga kesehatan tertaut", value: data.nakes_nama },
                { label: "Login terakhir", value: data.login_terakhir ? relatif(data.login_terakhir) : "-" },
                { label: "Terdaftar sejak", value: tanggal(data.created_at) },
              ]}
            />
          </Card>
        </div>
      </div>
    </div>
  );
}
