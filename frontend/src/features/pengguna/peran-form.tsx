"use client";

/**
 * EDITOR PERAN — tingkatan (level), matriks izin per grup/modul, dan menu peran.
 *
 * Aturan hierarki (dicek juga di server):
 *  - Level peran harus LEBIH RENDAH dari level Anda (kecuali Super Admin).
 *  - Izin yang tidak Anda miliki tidak bisa diberikan (tombolnya terkunci).
 *  - "Semua akses (*)" hanya dapat diberikan Super Admin.
 *  - Menu peran: "Otomatis" = semua menu yang izinnya dimiliki; "Pilih manual" =
 *    hanya menu yang dicentang (tetap tersaring izin).
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ShieldAlert } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input, Switch } from "@/components/ui/input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { cn } from "@/lib/cn";
import { LEVELS, previewMenu, useAksesMutation, useIzinKatalog, useMenuKatalog, type Peran } from "./api";
import { IzinMatrix, MenuChecklist, MenuPreview } from "./izin-matrix";

export function PeranForm({ open, onOpenChange, peran }: { open: boolean; onOpenChange: (o: boolean) => void; peran?: Peran | null }) {
  const { user } = useAuth();
  const { data: katalog, isLoading } = useIzinKatalog();
  const { data: menuKatalog } = useMenuKatalog();
  const myLevel = user?.peran.level ?? 0;
  const isSuper = myLevel >= 100;
  const readOnly = Boolean(peran && !peran.bisa_dikelola);

  const [kode, setKode] = useState("");
  const [nama, setNama] = useState("");
  const [deskripsi, setDeskripsi] = useState("");
  const [level, setLevel] = useState(40);
  const [izin, setIzin] = useState<Set<string>>(new Set());
  const [menuManual, setMenuManual] = useState(false);
  const [menu, setMenu] = useState<Set<string>>(new Set());
  const [tab, setTab] = useState("izin");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useAksesMutation(({ id, data }: { id?: number; data: Record<string, unknown> }) => (id ? api.patch(`/peran/${id}`, data) : api.post("/peran", data)));

  useEffect(() => {
    if (!open) return;
    setKode(peran?.kode ?? "");
    setNama(peran?.nama ?? "");
    setDeskripsi(peran?.deskripsi ?? "");
    setLevel(peran?.level ?? 40);
    setIzin(new Set(peran?.izin ?? []));
    setMenuManual(Array.isArray(peran?.menu));
    setMenu(new Set(peran?.menu ?? []));
    setTab("izin");
    setErrors({});
  }, [open, peran]);

  const semua = izin.has("*");
  // Level yang boleh dipilih: di bawah level sendiri (Super Admin boleh sampai 100).
  const levelOptions = LEVELS.filter((l) => isSuper || l.level < myLevel);
  const preview = useMemo(() => previewMenu(menuKatalog, semua ? ["*"] : [...izin], menuManual ? [...menu] : null, []), [menuKatalog, izin, semua, menuManual, menu]);

  const submit = async () => {
    const errs: Record<string, string> = {};
    if (!/^[A-Z0-9_]{2,40}$/.test(kode)) errs.kode = "2–40 karakter: huruf besar, angka, garis bawah";
    if (!nama.trim()) errs.nama = "Nama wajib diisi";
    if (!semua && izin.size === 0) errs.izin = "Pilih minimal satu izin";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    try {
      await save.mutateAsync({
        id: peran?.id,
        data: { kode, nama: nama.trim(), deskripsi: deskripsi.trim() || null, level, izin: semua ? ["*"] : [...izin].sort(), menu: menuManual ? [...menu].sort() : null },
      });
      toast.success(peran ? "Peran diperbarui — berlaku untuk semua pengguna dengan peran ini" : "Peran dibuat");
      onOpenChange(false);
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    }
  };

  return (
    <Modal
      open={open}
      onSubmit={readOnly ? undefined : submit}
      onOpenChange={onOpenChange}
      size="xl"
      title={peran ? `${readOnly ? "Lihat" : "Ubah"} Peran — ${peran.nama}` : "Tambah Peran"}
      description="Izin menentukan menu & tombol yang terlihat, dan diperiksa ulang oleh server di setiap aksi."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {readOnly ? "Tutup" : "Batal"}
          </Button>
          {!readOnly && (
            <Button type="submit" loading={save.isPending}>
              Simpan
            </Button>
          )}
        </>
      }
    >
      <fieldset disabled={readOnly} className="min-w-0 space-y-6">
        {readOnly && (
          <Alert tone="warning" title="Tidak dapat diubah">
            Peran ini setingkat atau lebih tinggi dari peran Anda.
          </Alert>
        )}
        <FormGrid cols={3}>
          <Field label="Kode" required error={errors.kode} hint={peran?.is_sistem ? "Peran bawaan — kode terkunci" : undefined}>
            <Input value={kode} onChange={(e) => setKode(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ""))} disabled={Boolean(peran?.is_sistem)} invalid={!!errors.kode} />
          </Field>
          <Field label="Nama peran" required error={errors.nama}>
            <Input value={nama} onChange={(e) => setNama(e.target.value)} invalid={!!errors.nama} />
          </Field>
          <Field label="Deskripsi">
            <Input value={deskripsi} onChange={(e) => setDeskripsi(e.target.value)} />
          </Field>
        </FormGrid>

        <FormSection title="Tingkatan" description="Menentukan siapa yang boleh mengelola peran ini & pengguna di dalamnya.">
          <div className="grid gap-2 sm:grid-cols-5">
            {LEVELS.map((l) => {
              const allowed = levelOptions.some((o) => o.level === l.level) || (peran?.kode === "SUPERADMIN" && l.level === 100);
              return (
                <button
                  key={l.level}
                  type="button"
                  disabled={!allowed}
                  onClick={() => setLevel(l.level)}
                  className={cn(
                    "rounded-xl border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                    level === l.level ? "border-primary-600 bg-primary-soft ring-2 ring-primary-600/20" : "border-border-strong hover:bg-surface-2",
                  )}
                >
                  <p className="text-xs font-bold text-subtle">Level {l.level}</p>
                  <p className="text-sm font-semibold">{l.label}</p>
                </button>
              );
            })}
          </div>
          {errors.level && <p className="text-sm font-medium text-danger">{errors.level}</p>}
        </FormSection>

        <Tabs
          value={tab}
          onValueChange={setTab}
          variant="pill"
          items={[
            { value: "izin", label: "Izin" },
            { value: "menu", label: "Menu peran" },
          ]}
        >
          <TabPanel value="izin" className="space-y-4">
            {isSuper && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-2/60 p-4">
                <div>
                  <p className="font-semibold">Semua akses (*)</p>
                  <p className="text-xs text-muted">Termasuk modul baru di masa depan. Hanya untuk pengelola sistem.</p>
                </div>
                <Switch checked={semua} onChange={(on) => setIzin(on ? new Set(["*"]) : new Set())} />
              </div>
            )}
            {semua && (
              <Alert tone="warning" title="Peran ini memiliki akses penuh">
                Semua data pasien, keuangan, kredensial integrasi & pengaturan dapat diakses dan diubah.
              </Alert>
            )}
            {errors.izin && <p className="text-sm font-medium text-danger">{errors.izin}</p>}
            {isLoading || !katalog ? <Spinner /> : <IzinMatrix katalog={katalog} value={izin} onChange={setIzin} grantable={user?.izin ?? []} disabled={semua} />}
          </TabPanel>

          <TabPanel value="menu" className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {[
                { v: false, l: "Otomatis dari izin", h: "Semua menu yang izinnya dimiliki peran" },
                { v: true, l: "Pilih manual", h: "Hanya menu yang dicentang (tetap tersaring izin)" },
              ].map((o) => (
                <button
                  key={o.l}
                  type="button"
                  onClick={() => setMenuManual(o.v)}
                  className={cn("flex-1 rounded-xl border p-3 text-left text-sm", menuManual === o.v ? "border-primary-600 bg-primary-soft ring-2 ring-primary-600/20" : "border-border-strong hover:bg-surface-2")}
                >
                  <p className="font-semibold">{o.l}</p>
                  <p className="text-xs text-muted">{o.h}</p>
                </button>
              ))}
            </div>
            <div className="grid gap-4 lg:grid-cols-[1fr_260px]">
              <div>{menuManual && menuKatalog ? <MenuChecklist katalog={menuKatalog} value={menu} onChange={setMenu} /> : <p className="text-sm text-muted">Menu mengikuti izin yang dicentang.</p>}</div>
              <div>
                <p className="mb-2 text-sm font-bold">Pratinjau menu</p>
                <MenuPreview groups={preview} />
              </div>
            </div>
          </TabPanel>
        </Tabs>

        {peran?.is_sistem ? (
          <p className="flex items-center gap-2 text-xs text-muted">
            <ShieldAlert className="size-4" /> Peran bawaan sistem tidak bisa dihapus.
          </p>
        ) : null}
      </fieldset>
    </Modal>
  );
}
