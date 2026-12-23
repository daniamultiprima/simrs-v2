"use client";

/**
 * KELOLA DOKUMENTASI CEPAT (N2-28) — /dokumentasi-cepat
 *  - Templat CPPT & teks cepat: PRIBADI (milik sendiri, izin rme.tulis) dan UNIT (izin
 *    dokumentasi_cepat.kelola_unit; pengguna dibatasi unit hanya untuk unit kerjanya — dicek backend).
 *  - Resep favorit pribadi (izin farmasi.resep): lihat, ubah nama/catatan, hapus. Isinya disusun dari
 *    formulir resep di ruang kerja RME ("Simpan sbg favorit").
 * Placeholder yang tersedia diambil dari server (daftar putih) dan bisa disisipkan ke kolom aktif.
 */
import { Suspense, useRef, useState } from "react";
import { toast } from "sonner";
import { FileText, Pencil, Plus, Star, Trash2, Zap } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggalJam } from "@/lib/format";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Field } from "@/components/ui/field";
import { Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Badge } from "@/components/ui/badge";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import {
  kelompokObat,
  useFavoritMutations,
  usePlaceholder,
  useResepFavorit,
  useTemplatKelola,
  useTemplatMutations,
  type JenisTemplat,
  type LingkupTemplat,
  type ResepFavorit,
  type TemplatCppt,
  type TemplatInput,
} from "./api";

const IZIN_UNIT = "dokumentasi_cepat.kelola_unit";
const PROFESI = ["DOKTER", "PERAWAT", "BIDAN", "GIZI", "APOTEKER", "FISIOTERAPIS", "LAINNYA"];
const KOLOM_TEMPLAT = [
  { key: "subjective", label: "S — Subjective" },
  { key: "objective", label: "O — Objective" },
  { key: "assessment", label: "A — Assessment" },
  { key: "plan", label: "P — Plan" },
  { key: "instruksi", label: "Instruksi" },
] as const;
type KolomTeks = (typeof KOLOM_TEMPLAT)[number]["key"] | "isi";

type FormTemplat = {
  id?: number;
  jenis: JenisTemplat;
  lingkup: LingkupTemplat;
  unit_id: number | null;
  unit_nama?: string | null;
  nama: string;
  singkatan: string;
  profesi: string;
  aktif: boolean;
} & Record<KolomTeks, string>;

const kosong = (jenis: JenisTemplat): FormTemplat => ({
  jenis, lingkup: "PRIBADI", unit_id: null, nama: "", singkatan: "", profesi: "", aktif: true,
  subjective: "", objective: "", assessment: "", plan: "", instruksi: "", isi: "",
});

function TemplatForm({ awal, onClose }: { awal: FormTemplat; onClose: () => void }) {
  const { can } = useAuth();
  const [f, setF] = useState(awal);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const fokus = useRef<KolomTeks>(awal.jenis === "TEKS_CEPAT" ? "isi" : "subjective");
  const ph = usePlaceholder();
  const { simpan } = useTemplatMutations();
  const baru = !awal.id;
  const kolom: { key: KolomTeks; label: string }[] = f.jenis === "TEKS_CEPAT" ? [{ key: "isi", label: "Isi teks cepat" }] : [...KOLOM_TEMPLAT];

  const sisip = (sintaks: string) => setF((x) => ({ ...x, [fokus.current]: `${x[fokus.current]}${x[fokus.current] && !/\s$/.test(x[fokus.current]) ? " " : ""}${sintaks}` }));

  const kirim = async () => {
    const e: Record<string, string> = {};
    if (!f.nama.trim()) e.nama = "Nama wajib diisi";
    if (f.lingkup === "UNIT" && !f.unit_id) e.unit_id = "Pilih unit";
    if (f.jenis === "TEKS_CEPAT") {
      if (!/^[a-z0-9_-]{2,30}$/.test(f.singkatan.trim().toLowerCase())) e.singkatan = "Kata kunci 2–30 karakter: huruf kecil, angka, - atau _";
      if (!f.isi.trim()) e.isi = "Isi teks cepat wajib diisi";
    } else if (!KOLOM_TEMPLAT.some((k) => f[k.key].trim())) e.subjective = "Isi minimal salah satu bagian S / O / A / P / instruksi";
    setErrors(e);
    if (Object.keys(e).length) return;
    const teks = Object.fromEntries(kolom.map((k) => [k.key, f[k.key].trim() || null]));
    const body: TemplatInput & { id?: number } = {
      id: f.id,
      nama: f.nama.trim(),
      profesi: f.profesi || null,
      aktif: f.aktif,
      ...teks,
      ...(f.jenis === "TEKS_CEPAT" ? { singkatan: f.singkatan.trim().toLowerCase() } : {}),
      ...(baru ? { jenis: f.jenis, lingkup: f.lingkup, unit_id: f.lingkup === "UNIT" ? f.unit_id : null } : {}),
    };
    try {
      await simpan.mutateAsync(body);
      toast.success(baru ? "Tersimpan" : "Perubahan disimpan");
      onClose();
    } catch (err) {
      toastGagal(err, { setFields: setErrors });
    }
  };

  return (
    <Modal
      onSubmit={kirim}
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={`${baru ? "Tambah" : "Ubah"} ${f.jenis === "TEKS_CEPAT" ? "teks cepat" : "templat CPPT"}`}
      description="Tulis teks klinis umum; data pasien diisi otomatis lewat placeholder saat dipakai. Penulis tetap wajib menyesuaikan isinya."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" loading={simpan.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nama" required error={errors.nama}>
            <Input value={f.nama} maxLength={100} onChange={(e) => setF({ ...f, nama: e.target.value })} invalid={!!errors.nama} />
          </Field>
          {f.jenis === "TEKS_CEPAT" && (
            <Field label="Kata kunci" required error={errors.singkatan} hint="Ketik /kata-kunci lalu Tab di form CPPT">
              <Input value={f.singkatan} maxLength={30} leading="/" onChange={(e) => setF({ ...f, singkatan: e.target.value.toLowerCase() })} invalid={!!errors.singkatan} />
            </Field>
          )}
          <Field label="Lingkup" hint={baru ? undefined : "Lingkup & unit tidak dapat diubah"}>
            <Select
              value={f.lingkup}
              disabled={!baru}
              onChange={(e) => setF({ ...f, lingkup: e.target.value as LingkupTemplat })}
              options={[
                ...(can("rme.tulis") ? [{ value: "PRIBADI", label: "Pribadi (hanya saya)" }] : []),
                ...(can(IZIN_UNIT) ? [{ value: "UNIT", label: "Unit (semua PPA unit)" }] : []),
              ]}
            />
          </Field>
          {f.lingkup === "UNIT" && (
            <Field label="Unit" required error={errors.unit_id}>
              {baru ? (
                <Combobox<number> endpoint="/master/unit/options" value={f.unit_id} onChange={(v) => setF({ ...f, unit_id: v })} placeholder="Pilih unit" />
              ) : (
                <Input value={f.unit_nama ?? ""} disabled readOnly />
              )}
            </Field>
          )}
          <Field label="Profesi (opsional)">
            <Select value={f.profesi} onChange={(e) => setF({ ...f, profesi: e.target.value })} placeholder="Semua profesi" options={PROFESI.map((p) => ({ value: p, label: p }))} />
          </Field>
          <Field label="Status">
            <Switch checked={f.aktif} onChange={(v) => setF({ ...f, aktif: v })} label={f.aktif ? "Aktif" : "Nonaktif"} />
          </Field>
        </div>

        <div>
          <p className="mb-1.5 text-xs font-semibold text-muted">Placeholder (klik untuk menyisipkan ke kolom yang terakhir diisi):</p>
          {ph.isError ? (
            <p className="text-xs text-danger">Gagal memuat daftar placeholder.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {(ph.data ?? []).map((p) => (
                <button key={p.kode} type="button" title={p.label} onClick={() => sisip(p.sintaks)} className="rounded-md border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] hover:border-primary-500">
                  {p.sintaks}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {kolom.map((k) => (
            <Field key={k.key} label={k.label} error={errors[k.key]} className={k.key === "instruksi" || k.key === "isi" ? "md:col-span-2" : undefined}>
              <Textarea
                rows={k.key === "isi" ? 4 : 3}
                maxLength={k.key === "isi" ? 2000 : 5000}
                value={f[k.key]}
                onFocus={() => {
                  fokus.current = k.key;
                }}
                onChange={(e) => setF({ ...f, [k.key]: e.target.value })}
                invalid={!!errors[k.key]}
              />
            </Field>
          ))}
        </div>
      </div>
    </Modal>
  );
}

function TemplatTab({ jenis }: { jenis: JenisTemplat }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const [lingkup, setLingkup] = useState<"" | LingkupTemplat>("");
  const [q, setQ] = useState("");
  const [form, setForm] = useState<FormTemplat | null>(null);
  const daftar = useTemplatKelola({ jenis, ...(lingkup ? { lingkup } : {}), ...(q.trim() ? { q: q.trim() } : {}) });
  const { hapus } = useTemplatMutations();
  const bolehTambah = can("rme.tulis", IZIN_UNIT);

  const ubah = (t: TemplatCppt) =>
    setForm({
      id: t.id, jenis: t.jenis, lingkup: t.lingkup, unit_id: t.unit_id, unit_nama: t.unit_nama, nama: t.nama, singkatan: t.singkatan ?? "", profesi: t.profesi ?? "", aktif: Boolean(t.aktif),
      subjective: t.subjective ?? "", objective: t.objective ?? "", assessment: t.assessment ?? "", plan: t.plan ?? "", instruksi: t.instruksi ?? "", isi: t.isi ?? "",
    });

  const hapusT = async (t: TemplatCppt) => {
    if (!(await confirm({ title: `Hapus "${t.nama}"?`, description: "CPPT yang pernah memakai templat ini tetap tersimpan.", tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await hapus.mutateAsync(t.id);
      toast.success("Dihapus");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <Input className="w-64" placeholder="Cari nama / kata kunci…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari" />
        <Select className="w-44" value={lingkup} onChange={(e) => setLingkup(e.target.value as "" | LingkupTemplat)} aria-label="Lingkup" placeholder="Semua lingkup" options={[{ value: "PRIBADI", label: "Pribadi" }, { value: "UNIT", label: "Unit" }]} />
        {bolehTambah && (
          <Button
            className="ml-auto"
            icon={<Plus />}
            onClick={() => setForm({ ...kosong(jenis), lingkup: can("rme.tulis") ? "PRIBADI" : "UNIT" })}
          >
            Tambah {jenis === "TEKS_CEPAT" ? "teks cepat" : "templat"}
          </Button>
        )}
      </div>
      {daftar.isLoading ? (
        <Skeleton className="h-48 w-full rounded-2xl" />
      ) : daftar.isError ? (
        <ErrorState message="Gagal memuat templat" error={daftar.error} onRetry={() => daftar.refetch()} />
      ) : !daftar.data?.length ? (
        <Card>
          <EmptyState icon={jenis === "TEKS_CEPAT" ? <Zap /> : <FileText />} title={jenis === "TEKS_CEPAT" ? "Belum ada teks cepat" : "Belum ada templat CPPT"} />
        </Card>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {daftar.data.map((t) => (
            <Card key={t.id} className="p-4">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="font-semibold">{t.nama}</span>
                {t.singkatan && <Badge tone="accent">/{t.singkatan}</Badge>}
                <Badge tone={t.lingkup === "PRIBADI" ? "neutral" : "info"}>{t.lingkup === "PRIBADI" ? "Pribadi" : t.unit_nama ?? "Unit"}</Badge>
                {t.profesi && <Badge tone="neutral">{t.profesi}</Badge>}
                {!t.aktif && <Badge tone="warning">Nonaktif</Badge>}
                {t.boleh_ubah && (
                  <span className="ml-auto flex gap-1">
                    <Button size="icon-sm" variant="ghost" onClick={() => ubah(t)} aria-label={`Ubah ${t.nama}`}>
                      <Pencil />
                    </Button>
                    <Button size="icon-sm" variant="danger-ghost" onClick={() => hapusT(t)} aria-label={`Hapus ${t.nama}`}>
                      <Trash2 />
                    </Button>
                  </span>
                )}
              </div>
              <p className="line-clamp-4 whitespace-pre-wrap break-words text-xs text-muted">
                {t.jenis === "TEKS_CEPAT" ? t.isi : KOLOM_TEMPLAT.filter((k) => t[k.key]).map((k) => `${k.label.split(" — ")[0]}: ${t[k.key]}`).join("\n")}
              </p>
              <p className="mt-2 text-[11px] text-subtle">
                Dipakai {angka(t.dipakai)}× {t.terakhir_dipakai_at ? `· terakhir ${tanggalJam(t.terakhir_dipakai_at)}` : ""}
              </p>
            </Card>
          ))}
        </div>
      )}
      {form && <TemplatForm key={form.id ?? "baru"} awal={form} onClose={() => setForm(null)} />}
    </div>
  );
}

function FavoritTab() {
  const confirm = useConfirm();
  const daftar = useResepFavorit();
  const { simpan, hapus } = useFavoritMutations();
  const [ubah, setUbah] = useState<ResepFavorit | null>(null);
  const [nama, setNama] = useState("");
  const [catatan, setCatatan] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const mulaiUbah = (f: ResepFavorit) => {
    setUbah(f);
    setNama(f.nama);
    setCatatan(f.catatan ?? "");
    setErrors({});
  };
  const kirim = async () => {
    if (!ubah) return;
    if (!nama.trim()) return setErrors({ nama: "Nama wajib diisi" });
    try {
      await simpan.mutateAsync({ id: ubah.id, nama: nama.trim(), catatan: catatan.trim() || null });
      toast.success("Perubahan disimpan");
      setUbah(null);
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    }
  };

  return (
    <div className="space-y-4">
      <Alert tone="info">Resep favorit disusun dari formulir resep di ruang kerja pasien (tombol “Simpan sbg favorit”). Saat dipakai, resep tetap melalui pemeriksaan keamanan obat sebelum dikirim.</Alert>
      {daftar.isLoading ? (
        <Skeleton className="h-48 w-full rounded-2xl" />
      ) : daftar.isError ? (
        <ErrorState message="Gagal memuat resep favorit" error={daftar.error} onRetry={() => daftar.refetch()} />
      ) : !daftar.data?.length ? (
        <Card>
          <EmptyState icon={<Star />} title="Belum ada resep favorit" />
        </Card>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {daftar.data.map((f) => {
            const { tunggal, racikan } = kelompokObat(f.items);
            return (
              <Card key={f.id} className="p-4">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{f.nama}</span>
                  {f.item_nonaktif > 0 && <Badge tone="danger">{f.item_nonaktif} obat nonaktif</Badge>}
                  <span className="ml-auto flex gap-1">
                    <Button size="icon-sm" variant="ghost" onClick={() => mulaiUbah(f)} aria-label={`Ubah ${f.nama}`}>
                      <Pencil />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="danger-ghost"
                      aria-label={`Hapus ${f.nama}`}
                      onClick={async () => {
                        if (!(await confirm({ title: `Hapus favorit "${f.nama}"?`, tone: "danger", confirmText: "Hapus" }))) return;
                        try {
                          await hapus.mutateAsync(f.id);
                          toast.success("Favorit dihapus");
                        } catch (e) {
                          toastGagal(e);
                        }
                      }}
                    >
                      <Trash2 />
                    </Button>
                  </span>
                </div>
                <ul className="space-y-0.5 text-xs">
                  {tunggal.map((i) => (
                    <li key={i.id} className={!i.barang_aktif ? "text-subtle line-through" : undefined}>
                      {i.barang_nama} × {angka(i.qty, 2)} {i.satuan} — {i.signa}
                    </li>
                  ))}
                  {racikan.map((r) => (
                    <li key={r.grup}>
                      {r.komponen[0].racikan_nama || `Racikan ${r.grup}`} ({r.komponen[0].racikan_jumlah ?? "-"} bks) — {r.komponen[0].signa}: {r.komponen.map((k) => `${k.barang_nama} ${angka(k.qty, 2)}`).join(", ")}
                    </li>
                  ))}
                </ul>
                {f.catatan && <p className="mt-1 text-[11px] text-muted">Catatan: {f.catatan}</p>}
                <p className="mt-2 text-[11px] text-subtle">Dipakai {angka(f.dipakai)}×</p>
              </Card>
            );
          })}
        </div>
      )}
      <Modal
        onSubmit={kirim}
        open={ubah !== null}
        onOpenChange={(o) => !o && setUbah(null)}
        size="sm"
        title="Ubah resep favorit"
        footer={
          <>
            <Button variant="ghost" onClick={() => setUbah(null)}>
              Batal
            </Button>
            <Button type="submit" loading={simpan.isPending}>
              Simpan
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Nama" required error={errors.nama}>
            <Input value={nama} maxLength={100} onChange={(e) => setNama(e.target.value)} invalid={!!errors.nama} />
          </Field>
          <Field label="Catatan untuk apoteker" error={errors.catatan}>
            <Input value={catatan} maxLength={400} onChange={(e) => setCatatan(e.target.value)} />
          </Field>
        </div>
      </Modal>
    </div>
  );
}

function Isi() {
  const { can } = useAuth();
  const bolehTemplat = can("rme.tulis", IZIN_UNIT);
  const bolehResep = can("farmasi.resep");
  const [url, setUrl] = useUrlState({ tab: bolehTemplat ? "templat" : "favorit" });
  const tab = (url.tab === "favorit" && bolehResep) || !bolehTemplat ? "favorit" : url.tab;

  if (!bolehTemplat && !bolehResep) {
    return <EmptyState title="Anda tidak memiliki akses" description="Halaman ini untuk PPA penulis CPPT, dokter penulis resep, dan pengelola templat unit." />;
  }
  return (
    <Tabs
      value={tab}
      onValueChange={(v) => setUrl({ tab: v })}
      items={[
        { value: "templat", label: "Templat CPPT", icon: <FileText />, hidden: !bolehTemplat },
        { value: "teks", label: "Teks cepat", icon: <Zap />, hidden: !bolehTemplat },
        { value: "favorit", label: "Resep favorit", icon: <Star />, hidden: !bolehResep },
      ]}
    >
      <TabPanel value="templat" className="pt-4">
        <TemplatTab jenis="TEMPLAT" />
      </TabPanel>
      <TabPanel value="teks" className="pt-4">
        <TemplatTab jenis="TEKS_CEPAT" />
      </TabPanel>
      <TabPanel value="favorit" className="pt-4">
        <FavoritTab />
      </TabPanel>
    </Tabs>
  );
}

export function DokumentasiCepatPage() {
  return (
    <div className="space-y-5">
      <PageHeader title="Templat & Resep Favorit" description="Templat/teks cepat CPPT pribadi & unit, serta resep favorit pribadi — mempercepat dokumentasi tanpa melewati pemeriksaan keselamatan." />
      <Suspense fallback={<Skeleton className="h-48 w-full rounded-2xl" />}>
        <Isi />
      </Suspense>
    </div>
  );
}
