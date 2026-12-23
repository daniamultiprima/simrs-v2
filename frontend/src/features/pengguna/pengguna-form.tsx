"use client";

/**
 * FORM PENGGUNA (tambah/ubah).
 *  - Peran (hanya peran di bawah level Anda), atasan langsung (persetujuan berjenjang),
 *    tautan tenaga kesehatan, unit yang boleh diakses.
 *  - Penyesuaian khusus pengguna (seperti pilihan menu per user di SIMRS lama):
 *    izin tambahan, izin dicabut, menu disembunyikan — dengan pratinjau menu.
 * Password hanya diisi saat tambah; untuk mengganti gunakan "Reset password".
 */
import { useEffect, useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Dices, Eye, EyeOff, Info } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { Alert } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { IzinMatrix, MenuChecklist, MenuPreview } from "./izin-matrix";
import { api, ApiError } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { Drawer } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { TeleponInput } from "@/components/ui/standar-input";
import { cekTelepon } from "@/lib/standar";
import { Combobox } from "@/components/ui/combobox";
import { JENIS_UNIT } from "@/config/master-resources";
import { cn } from "@/lib/cn";
import { effectiveIzin, levelLabel, previewMenu, useAksesMutation, useIzinKatalog, useMenuKatalog, usePeranList, type Pengguna } from "./api";
import { checkPasswordMin, generatePassword, passwordSchema, usePasswordMin } from "./password-rules";
import { PasswordMeter } from "./password-meter";

const baseSchema = z.object({
  username: z.string().trim().toLowerCase().min(1, "Username wajib diisi").regex(/^[a-z0-9._-]{3,50}$/, "3–50 karakter: huruf kecil, angka, titik, strip"),
  nama: z.string().trim().min(1, "Nama wajib diisi").max(150),
  email: z.string().trim().email("Email tidak valid").optional().or(z.literal("")),
  no_hp: z
    .string()
    .trim()
    .max(24)
    .optional()
    .superRefine((v, ctx) => {
      if (!v) return;
      const h = cekTelepon(v);
      if (!h.ok) ctx.addIssue({ code: "custom", message: h.pesan });
    }),
  peran_id: z.string().min(1, "Peran wajib dipilih"),
  password: z.string().optional(),
});
type Values = z.infer<typeof baseSchema>;

type Unit = { id: number; kode: string; nama: string; jenis: string; aktif: number };

/** Pilih unit yang boleh diakses. Kosong = semua unit. */
function UnitAccess({ value, onChange, disabled }: { value: number[]; onChange: (v: number[]) => void; disabled?: boolean }) {
  const { data } = useQuery({ queryKey: ["master", "unit", "all"], queryFn: () => api.get<Unit[]>("/master/unit", { limit: 100, aktif: "true" }), staleTime: 60_000 });
  const [q, setQ] = useState("");
  const groups = useMemo(() => {
    const m = new Map<string, Unit[]>();
    for (const u of data ?? []) {
      if (q && !`${u.nama} ${u.kode}`.toLowerCase().includes(q.toLowerCase())) continue;
      m.set(u.jenis, [...(m.get(u.jenis) ?? []), u]);
    }
    return [...m.entries()];
  }, [data, q]);
  const toggle = (id: number) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);

  return (
    <fieldset disabled={disabled} className={cn("min-w-0 rounded-xl border border-border p-3", disabled && "opacity-60")}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari unit..." className="h-9" />
        <span className="shrink-0 text-xs text-muted">{value.length ? `${value.length} unit dipilih` : "Semua unit"}</span>
        {value.length > 0 && (
          <Button size="xs" variant="ghost" onClick={() => onChange([])}>
            Reset
          </Button>
        )}
      </div>
      <div className="scrollbar-thin max-h-60 space-y-3 overflow-y-auto">
        {groups.map(([jenis, units]) => (
          <div key={jenis}>
            <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-subtle">{JENIS_UNIT[jenis] ?? jenis}</p>
            <div className="flex flex-wrap gap-1.5">
              {units.map((u) => (
                <button
                  type="button"
                  key={u.id}
                  onClick={() => toggle(u.id)}
                  className={cn(
                    "rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                    value.includes(u.id) ? "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300" : "border-border-strong hover:bg-surface-2",
                  )}
                >
                  {u.nama}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </fieldset>
  );
}

export function PenggunaForm({ open, onOpenChange, pengguna }: { open: boolean; onOpenChange: (o: boolean) => void; pengguna?: Pengguna | null }) {
  const isEdit = Boolean(pengguna);
  const { user } = useAuth();
  const { data: peran } = usePeranList();
  const { data: katalog } = useIzinKatalog();
  const { data: menuKatalog } = useMenuKatalog();
  const passMin = usePasswordMin();
  const isSelf = pengguna?.id === user?.id;
  const readOnly = Boolean(pengguna && !pengguna.bisa_dikelola && !isSelf);
  const [nakesId, setNakesId] = useState<number | null>(null);
  const [atasanId, setAtasanId] = useState<number | null>(null);
  const [izinTambah, setIzinTambah] = useState<Set<string>>(new Set());
  const [izinKurang, setIzinKurang] = useState<Set<string>>(new Set());
  const [menuSembunyi, setMenuSembunyi] = useState<Set<string>>(new Set());
  const [ovTab, setOvTab] = useState("tambah");
  const [unitIds, setUnitIds] = useState<number[]>([]);
  const [aktif, setAktif] = useState(true);
  const [showPass, setShowPass] = useState(false);
  // Password awal diperiksa BERSAMA kolom lain (bukan setelah semua kolom valid) agar kirim-kosong menandai semuanya sekaligus.
  const schema = useMemo(
    () =>
      baseSchema.superRefine((v, ctx) => {
        if (isEdit) return;
        const p = passwordSchema.safeParse(v.password ?? "");
        const minErr = checkPasswordMin(v.password ?? "", passMin);
        if (!v.password) ctx.addIssue({ code: "custom", path: ["password"], message: "Password awal wajib diisi" });
        else if (!p.success || minErr) ctx.addIssue({ code: "custom", path: ["password"], message: p.success ? minErr! : p.error.issues[0].message });
      }),
    [isEdit, passMin],
  );
  const { register, control, handleSubmit, reset, setError, watch, setValue, formState } = useForm<Values>({ resolver: zodResolver(schema) });
  const errors = formState.errors;

  const save = useAksesMutation(({ id, data }: { id?: number; data: Record<string, unknown> }) => (id ? api.patch(`/pengguna/${id}`, data) : api.post("/pengguna", data)));

  useEffect(() => {
    if (!open) return;
    reset({
      username: pengguna?.username ?? "",
      nama: pengguna?.nama ?? "",
      email: pengguna?.email ?? "",
      no_hp: pengguna?.no_hp ?? "",
      peran_id: pengguna ? String(pengguna.peran_id) : "",
      password: "",
    });
    setNakesId(pengguna?.nakes_id ?? null);
    setAtasanId(pengguna?.atasan_id ?? null);
    setIzinTambah(new Set(pengguna?.izin_tambah ?? []));
    setIzinKurang(new Set(pengguna?.izin_kurang ?? []));
    setMenuSembunyi(new Set(pengguna?.menu_sembunyi ?? []));
    setOvTab("tambah");
    setUnitIds(pengguna?.unit_ids ?? []);
    setAktif(pengguna ? Boolean(pengguna.aktif) : true);
    setShowPass(false);
  }, [open, pengguna, reset]);

  const onSubmit = handleSubmit(async (v) => {
    if (!isEdit) {
      const p = passwordSchema.safeParse(v.password ?? "");
      const minErr = checkPasswordMin(v.password ?? "", passMin);
      if (!p.success || minErr) {
        setError("password", { message: p.success ? minErr! : p.error.issues[0].message });
        return;
      }
    }
    const data: Record<string, unknown> = {
      nama: v.nama,
      email: v.email || null,
      no_hp: v.no_hp || null,
      peran_id: Number(v.peran_id),
      nakes_id: nakesId,
      atasan_id: atasanId,
      unit_ids: unitIds.length ? unitIds : null,
      menu_sembunyi: menuSembunyi.size ? [...menuSembunyi] : null,
      aktif,
    };
    // Hak akses akun sendiri tidak bisa diubah (server menolak) → jangan dikirim.
    if (isSelf) {
      delete data.peran_id;
      delete data.aktif;
      delete data.unit_ids;
      delete data.nakes_id;
    } else {
      Object.assign(data, { izin_tambah: izinTambah.size ? [...izinTambah] : null, izin_kurang: izinKurang.size ? [...izinKurang] : null });
    }
    if (!isEdit) Object.assign(data, { username: v.username, password: v.password });
    try {
      await save.mutateAsync({ id: pengguna?.id, data });
      toast.success(isEdit ? "Pengguna diperbarui" : `Pengguna "${v.username}" dibuat`);
      onOpenChange(false);
    } catch (e) {
      if (e instanceof ApiError && e.code === "CONFLICT") setError("username", { message: e.message });
      toastGagal(e, { setFields: (f) => Object.entries(f).forEach(([k, m]) => setError(k as keyof Values, { message: m })) });
    }
  });

  const password = watch("password") ?? "";
  const peranId = watch("peran_id");
  const selectedPeran = peran?.find((p) => String(p.id) === peranId);
  // Peran yang boleh dipilih: level di bawah aktor DAN seluruh izinnya dimiliki aktor (+ peran saat ini agar tetap tampil).
  const peranOptions = (peran ?? []).filter((p) => (p.bisa_dikelola && p.bisa_ditetapkan !== false) || String(p.id) === peranId);
  const peranTerkunci = (peran ?? []).filter((p) => p.bisa_dikelola && p.bisa_ditetapkan === false);
  const allCodes = useMemo(() => (katalog ?? []).flatMap((m) => m.aksi.map((a) => a.kode)), [katalog]);
  const efektif = useMemo(() => effectiveIzin(selectedPeran?.izin ?? [], [...izinTambah], [...izinKurang], allCodes), [selectedPeran, izinTambah, izinKurang, allCodes]);
  const preview = useMemo(() => previewMenu(menuKatalog, efektif, selectedPeran?.menu ?? null, [...menuSembunyi]), [menuKatalog, efektif, selectedPeran, menuSembunyi]);
  // Izin yang bisa dicabut hanya izin milik peran terpilih.
  const katalogPeran = useMemo(() => {
    if (!katalog || !selectedPeran) return [];
    if (selectedPeran.izin.includes("*")) return katalog;
    const set = new Set(selectedPeran.izin);
    return katalog.map((m) => ({ ...m, aksi: m.aksi.filter((a) => set.has(a.kode)) })).filter((m) => m.aksi.length);
  }, [katalog, selectedPeran]);

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      dismissable={false}
      title={isEdit ? `Ubah Pengguna — @${pengguna?.username}` : "Tambah Pengguna"}
      description="Hak akses ditentukan oleh peran. Batasi unit jika petugas hanya bertugas di unit tertentu."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          {!readOnly && (
            <Button onClick={onSubmit} loading={formState.isSubmitting}>
              Simpan
            </Button>
          )}
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-8">
        {readOnly && (
          <Alert tone="warning" title="Hanya dapat dilihat">
            Pengguna ini memiliki tingkat peran setara atau lebih tinggi dari Anda.
          </Alert>
        )}
        <fieldset disabled={readOnly} className="min-w-0 space-y-8">
        <FormSection title="Akun">
          <FormGrid>
            <Field label="Username" required error={errors.username?.message} hint={isEdit ? "Username tidak bisa diubah" : "Huruf kecil, mis. budi.santoso"}>
              <Input {...register("username")} disabled={isEdit} autoComplete="off" invalid={!!errors.username} />
            </Field>
            <Field label="Nama lengkap" required error={errors.nama?.message}>
              <Input {...register("nama")} invalid={!!errors.nama} />
            </Field>
            {!isEdit && (
              <Field label="Password awal" required error={errors.password?.message} hint={`Min. ${passMin} karakter, berisi huruf & angka`} className="sm:col-span-2">
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Input {...register("password")} type={showPass ? "text" : "password"} autoComplete="new-password" invalid={!!errors.password} />
                    <button type="button" onClick={() => setShowPass((s) => !s)} className="absolute right-3 top-1/2 -translate-y-1/2 text-subtle hover:text-fg" aria-label="Tampilkan password">
                      {showPass ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                  <Button
                    variant="outline"
                    icon={<Dices />}
                    onClick={() => {
                      setValue("password", generatePassword(passMin), { shouldValidate: false });
                      setShowPass(true);
                    }}
                  >
                    Acak
                  </Button>
                </div>
                <PasswordMeter value={password} />
              </Field>
            )}
            <Field label="Email" error={errors.email?.message}>
              <Input type="email" {...register("email")} invalid={!!errors.email} />
            </Field>
            <Field label="No. HP" error={errors.no_hp?.message}>
              <Controller
                control={control}
                name="no_hp"
                render={({ field }) => <TeleponInput value={field.value ?? ""} onChange={field.onChange} onBlur={field.onBlur} name={field.name} invalid={!!errors.no_hp} />}
              />
            </Field>
          </FormGrid>
        </FormSection>

        <FormSection title="Hak Akses">
          <FormGrid>
            <Field
              label="Peran"
              required
              error={errors.peran_id?.message}
              hint={
                isSelf
                  ? "Peran akun sendiri tidak bisa diubah"
                  : selectedPeran
                    ? `${levelLabel(selectedPeran.level)} · level ${selectedPeran.level}`
                    : peranTerkunci.length
                      ? `Hanya peran di bawah tingkat Anda yang seluruh izinnya Anda miliki. Peran lain (${peranTerkunci.map((p) => p.nama).join(", ")}) ditetapkan oleh Super Admin.`
                      : "Hanya peran di bawah tingkat Anda"
              }
            >
              <Select {...register("peran_id")} disabled={isSelf} placeholder="— Pilih peran —" options={peranOptions.map((p) => ({ value: String(p.id), label: `${p.nama} (L${p.level})` }))} invalid={!!errors.peran_id} />
            </Field>
            <Field label="Atasan langsung" hint="Untuk persetujuan berjenjang (cuti, permintaan barang, jurnal).">
              <Combobox endpoint="/pengguna/options" value={atasanId} onChange={(v) => setAtasanId((v as number) ?? null)} initialLabel={pengguna?.atasan_nama ?? undefined} placeholder="Tidak ada" />
            </Field>
            <Field label="Tautkan ke tenaga kesehatan" hint={isSelf ? "Tautan akun sendiri tidak bisa diubah" : "Wajib untuk dokter/perawat agar namanya tercatat di RME & dokumen."}>
              <Combobox endpoint="/master/nakes/options" value={nakesId} onChange={(v) => setNakesId((v as number) ?? null)} initialLabel={pengguna?.nakes_nama ?? undefined} placeholder="Tidak ditautkan" disabled={isSelf} />
            </Field>
          </FormGrid>
          <Field
            label="Unit yang boleh diakses"
            hint={
              isSelf
                ? "Pembatasan unit akun sendiri tidak bisa diubah."
                : "Kosong = semua unit. Untuk petugas farmasi, pilih DEPO tempat ia bertugas — hanya depo itu yang bisa ia buka (kecuali izin farmasi.semua_depo). Apoteker klinis tetap bisa melayani PTO/UDD di semua ruang rawat inap bila perannya punya izin farmasi_klinis.semua_ruang."
            }
          >
            <UnitAccess value={unitIds} onChange={setUnitIds} disabled={isSelf} />
          </Field>
          <Switch checked={aktif} onChange={setAktif} disabled={isSelf} label={aktif ? "Akun aktif" : "Akun nonaktif (tidak bisa login)"} />
        </FormSection>

        <FormSection title="Penyesuaian Khusus Pengguna" description="Opsional. Akses efektif = izin peran + izin tambahan − izin dicabut. Menu yang disembunyikan tidak tampil walau izinnya ada.">
          {isSelf ? (
            <Alert tone="info">Hak akses akun sendiri tidak dapat diubah. Minta atasan / admin dengan tingkat lebih tinggi.</Alert>
          ) : !selectedPeran ? (
            <p className="text-sm text-muted">Pilih peran terlebih dahulu.</p>
          ) : (
            <div className="grid gap-5 xl:grid-cols-[1fr_240px]">
              <Tabs
                value={ovTab}
                onValueChange={setOvTab}
                variant="pill"
                items={[
                  { value: "tambah", label: "Izin tambahan", badge: izinTambah.size ? <Badge tone="primary">{izinTambah.size}</Badge> : null },
                  { value: "kurang", label: "Izin dicabut", badge: izinKurang.size ? <Badge tone="danger">{izinKurang.size}</Badge> : null },
                  { value: "menu", label: "Sembunyikan menu", badge: menuSembunyi.size ? <Badge>{menuSembunyi.size}</Badge> : null },
                ]}
              >
                <TabPanel value="tambah">
                  <p className="mb-3 flex items-start gap-2 text-xs text-muted">
                    <Info className="mt-0.5 size-3.5 shrink-0" /> Izin yang terkunci tidak Anda miliki sehingga tidak dapat diberikan.
                  </p>
                  {katalog && <IzinMatrix katalog={katalog} value={izinTambah} onChange={setIzinTambah} grantable={user?.izin ?? []} />}
                </TabPanel>
                <TabPanel value="kurang">
                  {katalogPeran.length ? <IzinMatrix katalog={katalogPeran} value={izinKurang} onChange={setIzinKurang} grantable={["*"]} tone="danger" /> : <p className="text-sm text-muted">Peran ini tidak memiliki izin.</p>}
                </TabPanel>
                <TabPanel value="menu">{menuKatalog && <MenuChecklist katalog={menuKatalog} value={menuSembunyi} onChange={setMenuSembunyi} tone="danger" />}</TabPanel>
              </Tabs>
              <div>
                <p className="mb-2 text-sm font-bold">Pratinjau menu pengguna</p>
                <MenuPreview groups={preview} />
              </div>
            </div>
          )}
        </FormSection>
        </fieldset>
        <button type="submit" className="hidden" />
      </form>
    </Drawer>
  );
}
