"use client";

/**
 * PENGATURAN GRUP RS (grup_rs.kelola — bawaan Super Admin).
 *  - NONAKTIF : jadikan instalasi ini HUB, atau aktivasi sebagai ANGGOTA dengan paket dari hub.
 *  - HUB      : identitas hub, registri anggota (paket aktivasi SEKALI TAMPIL), uji koneksi, rotasi kunci,
 *               terbit ulang paket, cabut akses, log M2M.
 *  - ANGGOTA  : status & opsi berbagi (keuangan, SSO), pemetaan peran SSO → peran lokal, akun SSO, putus.
 */
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Ban, Copy, History, KeyRound, Link2, Pencil, PlugZap, Plus, RefreshCw, Settings2, ShieldCheck, Trash2, UserX, Users } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/hooks/use-auth";
import { toastGagal } from "@/lib/umpan-balik";
import { relatif, tanggalJam } from "@/lib/format";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { useAkunSso, useAnggota, useGrupMutation, useKonfigurasi, useLogM2M, usePemetaan, type AkunSso, type Anggota, type AnggotaDenganPaket, type Konfigurasi, type LogM2M, type Pemetaan } from "./api";

const KODE_RE = /^[A-Z0-9][A-Z0-9_-]{1,19}$/;
const urlSchema = z.string().trim().url("URL tidak valid").max(255).refine((s) => /^https?:\/\//i.test(s), "Gunakan http:// atau https://");
const terapkanGalat = <T extends Record<string, unknown>>(setError: (k: keyof T & string, v: { message: string }) => void) => (f: Record<string, string>) =>
  Object.entries(f).forEach(([k, m]) => setError(k as keyof T & string, { message: m }));

// =============================================================================
// Paket aktivasi (sekali tampil)
// =============================================================================
function PaketDialog({ data, onClose }: { data: AnggotaDenganPaket | null; onClose: () => void }) {
  const salin = () =>
    navigator.clipboard
      .writeText(data?.paket_aktivasi ?? "")
      .then(() => toast.success("Paket aktivasi disalin"))
      .catch(() => toast.error("Gagal menyalin — salin manual"));
  return (
    <Modal open={Boolean(data)} onOpenChange={(o) => !o && onClose()} title={`Paket aktivasi ${data?.anggota.kode ?? ""}`} description="Ditampilkan SEKALI. Berisi kunci rahasia M2M dua arah." footer={<Button onClick={onClose}>Sudah saya serahkan</Button>}>
      {data && (
        <div className="space-y-4">
          <Alert tone="warning" title="Perlakukan seperti password">
            Serahkan ke Super Admin RS anggota lewat saluran aman (bukan chat/email biasa). Admin anggota menempelkannya di Grup RS → Pengaturan → Aktivasi anggota. Bila bocor: <b>Terbitkan ulang</b>.
          </Alert>
          <Field label="Paket aktivasi">
            <div className="flex gap-2">
              <Textarea readOnly rows={5} value={data.paket_aktivasi} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
              <Button variant="outline" icon={<Copy />} onClick={salin} aria-label="Salin paket aktivasi" />
            </div>
          </Field>
        </div>
      )}
    </Modal>
  );
}

// =============================================================================
// NONAKTIF / HUB — identitas hub
// =============================================================================
const hubSchema = z.object({
  kode_rs: z.string().trim().toUpperCase().regex(KODE_RE, "Huruf besar/angka/_/- (2–20 karakter)"),
  nama_rs: z.string().trim().min(3, "Nama wajib diisi").max(150),
  url_api: urlSchema,
  ikut_layanan: z.boolean(),
  izinkan_privat: z.boolean(),
});
type HubValues = z.infer<typeof hubSchema>;

function FormHub({ konf }: { konf: Konfigurasi }) {
  const simpan = useGrupMutation((v: HubValues) => api.put<Konfigurasi>("/grup-rs/konfigurasi/hub", v));
  const { register, handleSubmit, reset, watch, setValue, setError, formState } = useForm<HubValues>({ resolver: zodResolver(hubSchema) });
  useEffect(() => {
    reset({
      kode_rs: konf.peran === "HUB" ? (konf.kode_rs ?? "") : "",
      nama_rs: konf.peran === "HUB" ? (konf.nama_rs ?? "") : "",
      url_api: konf.url_api_hub ?? (typeof window !== "undefined" ? `${window.location.origin}/api/v1` : ""),
      ikut_layanan: konf.peran === "HUB" ? konf.ikut_layanan : true,
      izinkan_privat: Boolean(konf.izinkan_privat),
    });
  }, [konf, reset]);
  const e = formState.errors;
  const submit = handleSubmit(async (v) => {
    try {
      await simpan.mutateAsync(v);
      toast.success(konf.peran === "HUB" ? "Identitas hub disimpan" : "Instalasi ini sekarang menjadi HUB grup");
    } catch (err) {
      toastGagal(err, { setFields: terapkanGalat<HubValues>(setError) });
    }
  });
  return (
    <Card>
      <CardHeader title={konf.peran === "HUB" ? "Identitas hub" : "Jadikan instalasi ini HUB grup"} description="Kode & URL API hub dicantumkan di paket aktivasi anggota dan dipakai sebagai penerbit token SSO." icon={<Settings2 />} />
      <form onSubmit={submit} className="mt-4 space-y-4">
        <FormGrid>
          <Field label="Kode RS hub" required error={e.kode_rs?.message} hint="mis. kode RS Kemenkes / kode internal grup">
            <Input {...register("kode_rs")} placeholder="HUB01" className="uppercase" />
          </Field>
          <Field label="Nama hub / RS induk" required error={e.nama_rs?.message}>
            <Input {...register("nama_rs")} placeholder="RS Induk Grup" />
          </Field>
        </FormGrid>
        <Field label="URL API publik hub" required error={e.url_api?.message} hint="Alamat yang dapat dijangkau server anggota, diakhiri /api/v1. Mode PROD wajib https://.">
          <Input {...register("url_api")} placeholder="https://simrs.rs-induk.id/api/v1" />
        </Field>
        <div className="flex flex-col gap-2">
          <Switch checked={Boolean(watch("ikut_layanan"))} onChange={(v) => setValue("ikut_layanan", v)} label="Hub juga RS pelayanan (ikut rujukan grup & perbandingan KPI)" />
          <Switch checked={Boolean(watch("izinkan_privat"))} onChange={(v) => setValue("izinkan_privat", v)} label="Izinkan alamat jaringan privat (VPN antar-RS) pada mode PROD" />
        </div>
        <div className="flex justify-end">
          <Button type="submit" loading={simpan.isPending}>
            {konf.peran === "HUB" ? "Simpan" : "Jadikan hub"}
          </Button>
        </div>
      </form>
    </Card>
  );
}

// =============================================================================
// NONAKTIF / ANGGOTA — aktivasi
// =============================================================================
const aktivasiSchema = z.object({
  paket_aktivasi: z.string().trim().min(20, "Tempel paket aktivasi dari hub").max(4000).refine((s) => s.startsWith("SIMRSGRUP1."), "Paket aktivasi harus diawali SIMRSGRUP1."),
  izinkan_privat: z.boolean(),
});
type AktivasiValues = z.infer<typeof aktivasiSchema>;

function FormAktivasi() {
  const akt = useGrupMutation((v: AktivasiValues) => api.post<{ status: string; hub: { kode: string; nama: string } }>("/grup-rs/konfigurasi/aktivasi", v));
  const { register, handleSubmit, watch, setValue, setError, formState, reset } = useForm<AktivasiValues>({ resolver: zodResolver(aktivasiSchema), defaultValues: { paket_aktivasi: "", izinkan_privat: false } });
  const submit = handleSubmit(async (v) => {
    try {
      const r = await akt.mutateAsync(v);
      toast.success(`Terhubung ke hub ${r.hub.nama} (${r.hub.kode})`);
      reset({ paket_aktivasi: "", izinkan_privat: false });
    } catch (err) {
      toastGagal(err, { setFields: terapkanGalat<AktivasiValues>(setError) });
    }
  });
  return (
    <Card>
      <CardHeader title="Aktivasi sebagai ANGGOTA grup" description="Tempel paket aktivasi yang diberikan admin hub. Aktivasi selesai bila hub dan RS ini saling terhubung (dua arah)." icon={<PlugZap />} />
      <form onSubmit={submit} className="mt-4 space-y-4">
        <Field label="Paket aktivasi" required error={formState.errors.paket_aktivasi?.message}>
          <Textarea rows={4} {...register("paket_aktivasi")} className="font-mono text-xs" placeholder="SIMRSGRUP1.eyJ2IjoxLCJodWIiOnsi…" autoComplete="off" />
        </Field>
        <Switch checked={Boolean(watch("izinkan_privat"))} onChange={(v) => setValue("izinkan_privat", v)} label="Hub berada di jaringan privat (VPN antar-RS)" />
        <div className="flex justify-end">
          <Button type="submit" loading={akt.isPending} icon={<PlugZap />}>
            Aktivasi
          </Button>
        </div>
      </form>
    </Card>
  );
}

// =============================================================================
// HUB — anggota
// =============================================================================
const anggotaSchema = z.object({
  kode: z.string().trim().toUpperCase().regex(KODE_RE, "Huruf besar/angka/_/- (2–20 karakter)"),
  nama: z.string().trim().min(3, "Nama wajib diisi").max(150),
  url_api: urlSchema,
  url_web: z.union([z.literal(""), urlSchema]),
  izin_keuangan: z.boolean(),
  catatan: z.string().trim().max(500),
});
type AnggotaValues = z.infer<typeof anggotaSchema>;

function AnggotaForm({ open, anggota, onClose, onPaket }: { open: boolean; anggota: Anggota | null; onClose: () => void; onPaket: (p: AnggotaDenganPaket) => void }) {
  const simpan = useGrupMutation(({ id, data }: { id?: number; data: Partial<AnggotaValues> }): Promise<Anggota | AnggotaDenganPaket> =>
    id ? api.patch<Anggota>(`/grup-rs/anggota/${id}`, data) : api.post<AnggotaDenganPaket>("/grup-rs/anggota", data),
  );
  const { register, handleSubmit, reset, watch, setValue, setError, formState } = useForm<AnggotaValues>({ resolver: zodResolver(anggotaSchema) });
  useEffect(() => {
    if (open) reset({ kode: anggota?.kode ?? "", nama: anggota?.nama ?? "", url_api: anggota?.url_api ?? "", url_web: anggota?.url_web ?? "", izin_keuangan: anggota?.izin_keuangan ?? false, catatan: anggota?.catatan ?? "" });
  }, [open, anggota, reset]);
  const e = formState.errors;
  const submit = handleSubmit(async (v) => {
    const data = { ...v, url_web: v.url_web || null, catatan: v.catatan || null } as Partial<AnggotaValues>;
    if (anggota) delete data.kode;
    try {
      const r = await simpan.mutateAsync({ id: anggota?.id, data });
      onClose();
      if (!anggota) onPaket(r as AnggotaDenganPaket);
      else toast.success("Anggota diperbarui");
    } catch (err) {
      toastGagal(err, { setFields: terapkanGalat<AnggotaValues>(setError) });
    }
  });
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={anggota ? `Ubah anggota ${anggota.kode}` : "Daftarkan RS anggota"}
      description="Hub membuat kunci M2M dua arah; paket aktivasi tampil sekali setelah disimpan."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button onClick={submit} loading={simpan.isPending}>
            {anggota ? "Simpan" : "Daftarkan & tampilkan paket"}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <FormGrid>
          <Field label="Kode RS" required error={e.kode?.message}>
            <Input {...register("kode")} disabled={Boolean(anggota)} className="uppercase" placeholder="RS01" />
          </Field>
          <Field label="Nama RS" required error={e.nama?.message}>
            <Input {...register("nama")} />
          </Field>
        </FormGrid>
        <Field label="URL API anggota" required error={e.url_api?.message} hint="Base URL backend anggota, diakhiri /api/v1">
          <Input {...register("url_api")} placeholder="https://simrs.rs-anggota.id/api/v1" />
        </Field>
        <Field label="URL web anggota (untuk SSO)" error={e.url_web?.message} hint="Kosong = SSO ke RS ini tidak tersedia">
          <Input {...register("url_web")} placeholder="https://simrs.rs-anggota.id" />
        </Field>
        <Switch checked={Boolean(watch("izin_keuangan"))} onChange={(v) => setValue("izin_keuangan", v)} label="Minta agregat keuangan (anggota tetap memutuskan berbagi atau tidak)" />
        <Field label="Catatan / dasar PKS pertukaran data" error={e.catatan?.message}>
          <Textarea rows={2} {...register("catatan")} placeholder="Nomor PKS, penanggung jawab TI anggota" />
        </Field>
      </form>
    </Modal>
  );
}

const TONE_ANGGOTA = { MENUNGGU_AKTIVASI: "warning", AKTIF: "success", DICABUT: "danger" } as const;

function AnggotaTab() {
  const confirm = useConfirm();
  const { data, isLoading, error, refetch } = useAnggota();
  const [form, setForm] = useState<{ open: boolean; anggota: Anggota | null }>({ open: false, anggota: null });
  const [paket, setPaket] = useState<AnggotaDenganPaket | null>(null);
  const aksi = useGrupMutation(({ id, jenis, body }: { id: number; jenis: string; body?: unknown }) => api.post<unknown>(`/grup-rs/anggota/${id}/${jenis}`, body ?? {}));

  const uji = async (a: Anggota) => {
    try {
      const r = (await aksi.mutateAsync({ id: a.id, jenis: "uji" })) as { durasi_ms: number };
      toast.success(`${a.kode} terhubung (${r.durasi_ms} ms)`);
    } catch (e) {
      toastGagal(e);
    }
  };
  const rotasi = async (a: Anggota) => {
    if (!(await confirm({ title: `Rotasi kunci ${a.kode}?`, description: "Kunci baru dipasang otomatis lewat M2M. Anggota harus sedang terjangkau.", confirmText: "Rotasi" }))) return;
    try {
      await aksi.mutateAsync({ id: a.id, jenis: "rotasi" });
      toast.success("Kunci dirotasi");
    } catch (e) {
      toastGagal(e);
    }
  };
  const terbitUlang = async (a: Anggota) => {
    if (!(await confirm({ title: `Terbitkan ulang paket aktivasi ${a.kode}?`, description: "Kunci lama LANGSUNG tidak berlaku. Anggota harus aktivasi ulang dengan paket baru.", confirmText: "Terbitkan ulang", tone: "danger" }))) return;
    try {
      setPaket((await aksi.mutateAsync({ id: a.id, jenis: "terbitkan-ulang" })) as AnggotaDenganPaket);
    } catch (e) {
      toastGagal(e);
    }
  };
  const cabut = async (a: Anggota) => {
    const r = await confirm({ title: `Cabut akses ${a.kode}?`, description: "Kunci dihapus: semua panggilan M2M, SSO, sinkron master & rujukan ke/dari RS ini berhenti.", reason: true, reasonLabel: "Alasan pencabutan", confirmText: "Cabut", tone: "danger" });
    if (!r || r === true) return;
    try {
      const out = (await aksi.mutateAsync({ id: a.id, jenis: "cabut", body: { alasan: r.reason } })) as { diberitahu: boolean };
      toast.success(out.diberitahu ? "Akses dicabut & anggota diberi tahu" : "Akses dicabut (anggota tidak terjangkau untuk diberi tahu)");
    } catch (e) {
      toastGagal(e);
    }
  };

  const columns: Column<Anggota>[] = [
    {
      key: "rs",
      header: "RS anggota",
      cell: (a) => (
        <div className="min-w-0">
          <p className="font-semibold">{a.nama}</p>
          <p className="font-mono text-xs text-muted">
            {a.kode} · {a.url_api}
          </p>
        </div>
      ),
    },
    { key: "status", header: "Status", cell: (a) => <Badge tone={TONE_ANGGOTA[a.status]}>{a.status.replace("_", " ")}</Badge> },
    { key: "kontak", header: "Kontak terakhir", hideOnMobile: true, cell: (a) => (a.terakhir_kontak_at ? relatif(a.terakhir_kontak_at) : "—") },
    { key: "kpi", header: "KPI terakhir", hideOnMobile: true, cell: (a) => (a.kpi_galat ? <span className="text-xs text-danger">{a.kpi_galat}</span> : a.kpi_terakhir_sukses_at ? relatif(a.kpi_terakhir_sukses_at) : "—") },
    { key: "kunci", header: "Kunci", hideOnMobile: true, cell: (a) => (a.kunci_hub_id ? <span className="font-mono text-xs">{a.kunci_hub_id.slice(0, 9)}… · {a.kunci_dibuat_at ? relatif(a.kunci_dibuat_at) : ""}</span> : "—") },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (a) => (
        <div className="flex flex-wrap justify-end gap-1">
          <Button size="xs" variant="ghost" icon={<Pencil />} onClick={() => setForm({ open: true, anggota: a })}>
            Ubah
          </Button>
          {a.status === "AKTIF" && (
            <>
              <Button size="xs" variant="ghost" icon={<PlugZap />} onClick={() => uji(a)}>
                Uji
              </Button>
              <Button size="xs" variant="ghost" icon={<RefreshCw />} onClick={() => rotasi(a)}>
                Rotasi
              </Button>
            </>
          )}
          <Button size="xs" variant="ghost" icon={<KeyRound />} onClick={() => terbitUlang(a)}>
            Terbit ulang
          </Button>
          {a.status !== "DICABUT" && (
            <Button size="xs" variant="danger-ghost" icon={<Ban />} onClick={() => cabut(a)}>
              Cabut
            </Button>
          )}
        </div>
      ),
    },
  ];
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button icon={<Plus />} onClick={() => setForm({ open: true, anggota: null })}>
          Daftarkan anggota
        </Button>
      </div>
      <DataTable columns={columns} rows={data} rowKey={(a) => a.id} loading={isLoading} error={error ? (error as Error).message : null} onRetry={() => void refetch()} empty="Belum ada RS anggota" />
      <AnggotaForm open={form.open} anggota={form.anggota} onClose={() => setForm({ open: false, anggota: null })} onPaket={setPaket} />
      <PaketDialog data={paket} onClose={() => setPaket(null)} />
    </div>
  );
}

// =============================================================================
// ANGGOTA — status, opsi, pemetaan SSO, akun SSO
// =============================================================================
function StatusAnggota({ konf }: { konf: Konfigurasi }) {
  const confirm = useConfirm();
  const opsi = useGrupMutation((v: Partial<Record<"bagikan_keuangan" | "sso_aktif" | "sso_percaya_2fa_hub" | "izinkan_privat", boolean>>) => api.patch<Konfigurasi>("/grup-rs/konfigurasi/opsi", v));
  const putus = useGrupMutation((alasan: string) => api.post<{ diberitahu: boolean }>("/grup-rs/konfigurasi/putus", { alasan }));
  const reset = useGrupMutation(() => api.post<unknown>("/grup-rs/konfigurasi/reset", {}));
  const ubah = async (k: "bagikan_keuangan" | "sso_aktif" | "sso_percaya_2fa_hub" | "izinkan_privat", v: boolean) => {
    try {
      await opsi.mutateAsync({ [k]: v });
      toast.success("Opsi disimpan");
    } catch (e) {
      toastGagal(e);
    }
  };
  const doPutus = async () => {
    const r = await confirm({ title: "Putuskan dari hub?", description: "Kunci M2M dihapus; sinkron KPI/master, rujukan grup & SSO berhenti. Bergabung lagi memerlukan paket aktivasi baru dari hub.", reason: true, reasonLabel: "Alasan", confirmText: "Putuskan", tone: "danger" });
    if (!r || r === true) return;
    try {
      const out = await putus.mutateAsync(r.reason);
      toast.success(out.diberitahu ? "Diputus & hub diberi tahu" : "Diputus (hub tidak terjangkau)");
    } catch (e) {
      toastGagal(e);
    }
  };
  const doReset = async () => {
    if (!(await confirm({ title: "Kembalikan ke NONAKTIF?", description: "Identitas grup di instalasi ini dihapus.", confirmText: "Reset", tone: "danger" }))) return;
    try {
      await reset.mutateAsync();
      toast.success("Konfigurasi grup direset");
    } catch (e) {
      toastGagal(e);
    }
  };
  const aktif = konf.status === "AKTIF";
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Keanggotaan grup" icon={<Link2 />} />
        <div className="mt-3">
          <DescList
            items={[
              { label: "RS ini", value: `${konf.nama_rs ?? "-"} (${konf.kode_rs ?? "-"})` },
              { label: "Hub", value: konf.hub ? `${konf.hub.nama} (${konf.hub.kode}) — ${konf.hub.url_api ?? ""}` : "-" },
              { label: "Status", value: <Badge tone={aktif ? "success" : "warning"}>{konf.status}</Badge> },
              { label: "Aktivasi", value: konf.aktivasi_at ? tanggalJam(konf.aktivasi_at) : "—" },
              { label: "Kunci (ID)", value: konf.kunci_anggota_id ? <span className="font-mono text-xs">{konf.kunci_anggota_id}</span> : "—" },
              { label: "Galat terakhir", value: konf.galat_terakhir ?? "—" },
            ]}
          />
        </div>
        <div className="mt-4 flex flex-col gap-2">
          <Switch checked={Boolean(konf.bagikan_keuangan)} onChange={(v) => ubah("bagikan_keuangan", v)} label="Bagikan agregat pendapatan & penerimaan ke hub" disabled={opsi.isPending} />
          <Switch checked={konf.sso_aktif} onChange={(v) => ubah("sso_aktif", v)} label="Terima SSO grup (pengguna hub masuk tanpa login ulang sesuai pemetaan peran)" disabled={opsi.isPending} />
          <Switch checked={Boolean(konf.sso_percaya_2fa_hub)} onChange={(v) => ubah("sso_percaya_2fa_hub", v)} label="Login 2FA di hub dianggap memenuhi 2FA RS ini" disabled={opsi.isPending} />
          <Switch checked={Boolean(konf.izinkan_privat)} onChange={(v) => ubah("izinkan_privat", v)} label="Hub di jaringan privat (VPN antar-RS)" disabled={opsi.isPending} />
        </div>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          {aktif ? (
            <Button variant="danger-ghost" icon={<Ban />} onClick={doPutus} loading={putus.isPending}>
              Putuskan dari hub
            </Button>
          ) : (
            <Button variant="danger-ghost" icon={<Trash2 />} onClick={doReset} loading={reset.isPending}>
              Reset ke NONAKTIF
            </Button>
          )}
        </div>
      </Card>
      {!aktif && <FormAktivasi />}
    </div>
  );
}

const pemetaanSchema = z.object({
  peran_hub: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{2,40}$/, "Kode peran hub: huruf besar/angka/_"),
  username_hub: z.string().trim().max(50),
  peran_id: z.string().min(1, "Peran lokal wajib dipilih"),
  wajib_2fa: z.boolean(),
  aktif: z.boolean(),
  catatan: z.string().trim().max(255),
});
type PemetaanValues = z.infer<typeof pemetaanSchema>;
type PeranLokal = { id: number; kode: string; nama: string; level: number; bisa_ditetapkan?: boolean };

function PemetaanForm({ open, item, onClose }: { open: boolean; item: Pemetaan | null; onClose: () => void }) {
  const peran = useQuery({ queryKey: ["grup-rs", "peran-lokal"], queryFn: () => api.get<PeranLokal[]>("/peran"), enabled: open });
  const simpan = useGrupMutation(({ id, data }: { id?: number; data: Record<string, unknown> }) => (id ? api.patch(`/grup-rs/sso/pemetaan/${id}`, data) : api.post("/grup-rs/sso/pemetaan", data)));
  const { register, handleSubmit, reset, watch, setValue, setError, formState } = useForm<PemetaanValues>({ resolver: zodResolver(pemetaanSchema) });
  useEffect(() => {
    if (open) reset({ peran_hub: item?.peran_hub ?? "", username_hub: item?.username_hub ?? "", peran_id: item ? String(item.peran_id) : "", wajib_2fa: Boolean(item?.wajib_2fa), aktif: item ? Boolean(item.aktif) : true, catatan: item?.catatan ?? "" });
  }, [open, item, reset]);
  const e = formState.errors;
  const submit = handleSubmit(async (v) => {
    try {
      await simpan.mutateAsync({ id: item?.id, data: { ...v, peran_id: Number(v.peran_id), username_hub: v.username_hub || null, catatan: v.catatan || null } });
      toast.success("Pemetaan SSO disimpan");
      onClose();
    } catch (err) {
      toastGagal(err, { setFields: terapkanGalat<PemetaanValues>(setError) });
    }
  });
  const opsiPeran = (peran.data ?? []).filter((p) => p.level < 100 && p.bisa_ditetapkan !== false).map((p) => ({ value: String(p.id), label: `${p.nama} (${p.kode})` }));
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={item ? "Ubah pemetaan SSO" : "Tambah pemetaan SSO"}
      description="Pengguna hub dengan peran ini mendapat peran LOKAL berikut di RS ini. RS ini yang memutuskan izin."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button onClick={submit} loading={simpan.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <FormGrid>
          <Field label="Kode peran di hub" required error={e.peran_hub?.message} hint="mis. MANAJEMEN, AUDITOR_GRUP">
            <Input {...register("peran_hub")} className="uppercase" />
          </Field>
          <Field label="Khusus username hub (opsional)" error={e.username_hub?.message}>
            <Input {...register("username_hub")} placeholder="kosong = semua pengguna peran itu" />
          </Field>
        </FormGrid>
        <Field label="Peran lokal" required error={e.peran_id?.message}>
          <Select {...register("peran_id")} options={opsiPeran} placeholder={peran.isLoading ? "Memuat…" : "Pilih peran"} />
        </Field>
        <div className="flex flex-col gap-2">
          <Switch checked={Boolean(watch("wajib_2fa"))} onChange={(v) => setValue("wajib_2fa", v)} label="Wajib 2FA (sesi hub ber-2FA atau 2FA lokal)" />
          <Switch checked={Boolean(watch("aktif"))} onChange={(v) => setValue("aktif", v)} label="Aktif" />
        </div>
        <Field label="Catatan" error={e.catatan?.message}>
          <Input {...register("catatan")} />
        </Field>
      </form>
    </Modal>
  );
}

function SsoTab() {
  const confirm = useConfirm();
  const pemetaan = usePemetaan(true);
  const akun = useAkunSso(true);
  const [form, setForm] = useState<{ open: boolean; item: Pemetaan | null }>({ open: false, item: null });
  const hapus = useGrupMutation((id: number) => api.delete<{ akun_dicabut: number }>(`/grup-rs/sso/pemetaan/${id}`));
  const nonaktif = useGrupMutation((id: number) => api.post(`/grup-rs/sso/akun/${id}/nonaktif`, {}));
  const doHapus = async (p: Pemetaan) => {
    if (!(await confirm({ title: `Hapus pemetaan ${p.peran_hub}?`, description: "Sesi akun SSO yang memakai pemetaan ini langsung dicabut.", confirmText: "Hapus", tone: "danger" }))) return;
    try {
      const r = await hapus.mutateAsync(p.id);
      toast.success(`Pemetaan dihapus (${r.akun_dicabut} akun dicabut sesinya)`);
    } catch (e) {
      toastGagal(e);
    }
  };
  const doNonaktif = async (a: AkunSso) => {
    if (!(await confirm({ title: `Nonaktifkan akun ${a.username}?`, confirmText: "Nonaktifkan", tone: "danger" }))) return;
    try {
      await nonaktif.mutateAsync(a.pengguna_id);
      toast.success("Akun SSO dinonaktifkan");
    } catch (e) {
      toastGagal(e);
    }
  };
  const kolomPemetaan: Column<Pemetaan>[] = [
    { key: "hub", header: "Peran / pengguna hub", cell: (p) => <span className="font-mono text-xs">{p.peran_hub}{p.username_hub ? ` · ${p.username_hub}` : ""}</span> },
    { key: "lokal", header: "Peran lokal", cell: (p) => p.peran_nama },
    { key: "2fa", header: "2FA", cell: (p) => (p.wajib_2fa ? <Badge tone="warning">Wajib</Badge> : "—") },
    { key: "aktif", header: "Status", cell: (p) => (p.aktif ? <Badge tone="success">Aktif</Badge> : <Badge tone="neutral">Nonaktif</Badge>) },
    { key: "akun", header: "Akun", align: "right", cell: (p) => p.jumlah_akun },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (p) => (
        <div className="flex justify-end gap-1">
          <Button size="xs" variant="ghost" icon={<Pencil />} onClick={() => setForm({ open: true, item: p })}>
            Ubah
          </Button>
          <Button size="xs" variant="danger-ghost" icon={<Trash2 />} onClick={() => doHapus(p)}>
            Hapus
          </Button>
        </div>
      ),
    },
  ];
  const kolomAkun: Column<AkunSso>[] = [
    { key: "u", header: "Akun lokal", cell: (a) => <div><p className="font-medium">{a.nama}</p><p className="font-mono text-xs text-muted">{a.username}</p></div> },
    { key: "hub", header: "Pengguna hub", cell: (a) => <span className="font-mono text-xs">{a.hub_kode}/{a.username_hub}</span> },
    { key: "peran", header: "Peran lokal", cell: (a) => a.peran_nama },
    { key: "masuk", header: "Masuk terakhir", hideOnMobile: true, cell: (a) => (a.terakhir_masuk_at ? relatif(a.terakhir_masuk_at) : "—") },
    { key: "aktif", header: "Status", cell: (a) => (a.aktif ? <Badge tone="success">Aktif</Badge> : <Badge tone="neutral">Nonaktif</Badge>) },
    { key: "aksi", header: "", align: "right", cell: (a) => (a.aktif ? <Button size="xs" variant="danger-ghost" icon={<UserX />} onClick={() => doNonaktif(a)}>Nonaktifkan</Button> : null) },
  ];
  return (
    <div className="space-y-5">
      <Alert tone="info" title="SSO grup">
        Pengguna yang login di hub dapat membuka RS ini tanpa login ulang. Setiap pengguna hub mendapat akun lokal tersendiri (jejak audit per orang) dengan peran sesuai pemetaan di bawah. Token berumur 60 detik & sekali pakai.
      </Alert>
      <div className="flex justify-end">
        <Button icon={<Plus />} onClick={() => setForm({ open: true, item: null })}>
          Tambah pemetaan
        </Button>
      </div>
      <DataTable columns={kolomPemetaan} rows={pemetaan.data} rowKey={(p) => p.id} loading={pemetaan.isLoading} empty="Belum ada pemetaan — SSO akan ditolak" />
      <CardHeader title="Akun SSO grup" icon={<Users />} />
      <DataTable columns={kolomAkun} rows={akun.data} rowKey={(a) => a.pengguna_id} loading={akun.isLoading} empty="Belum ada pengguna hub yang masuk lewat SSO" />
      <PemetaanForm open={form.open} item={form.item} onClose={() => setForm({ open: false, item: null })} />
    </div>
  );
}

function LogTab() {
  const [arah, setArah] = useState("");
  const [page, setPage] = useState(1);
  const { data, isLoading } = useLogM2M({ arah, page }, true);
  const columns: Column<LogM2M>[] = [
    { key: "w", header: "Waktu", className: "whitespace-nowrap", cell: (r) => tanggalJam(r.created_at) },
    { key: "arah", header: "Arah", cell: (r) => <Badge tone={r.arah === "MASUK" ? "info" : "neutral"}>{r.arah}</Badge> },
    { key: "mitra", header: "Mitra", cell: (r) => r.mitra_kode ?? "—" },
    { key: "path", header: "Endpoint", cell: (r) => <span className="font-mono text-xs">{r.method} {r.path}</span> },
    { key: "status", header: "HTTP", align: "right", cell: (r) => <span className={(r.status_http ?? 500) >= 400 || r.status_http === null ? "font-semibold text-danger" : ""}>{r.status_http ?? "—"}</span> },
    { key: "galat", header: "Galat", hideOnMobile: true, cell: (r) => <span className="text-xs">{[r.kode_galat, r.pesan].filter(Boolean).join(" — ") || "—"}</span> },
    { key: "ms", header: "ms", align: "right", hideOnMobile: true, cell: (r) => r.durasi_ms ?? "—" },
  ];
  return (
    <div className="space-y-4">
      <Field label="Arah" className="max-w-xs">
        <Select
          value={arah}
          onChange={(e) => {
            setArah(e.target.value);
            setPage(1);
          }}
          options={[
            { value: "", label: "Semua" },
            { value: "MASUK", label: "Masuk (dari mitra)" },
            { value: "KELUAR", label: "Keluar (ke mitra)" },
          ]}
        />
      </Field>
      <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} empty="Belum ada panggilan M2M" />
      <Pagination meta={data?.meta} onPageChange={setPage} />
    </div>
  );
}

export function GrupRsPengaturanPage() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { data: konf, isLoading, error, refetch } = useKonfigurasi();
  const [tab, setTab] = useState("utama");
  const reset = useGrupMutation(() => api.post<unknown>("/grup-rs/konfigurasi/reset", {}));
  if (!can("grup_rs.kelola")) return <EmptyState title="Tidak ada akses" description="Pengaturan grup RS hanya untuk pemegang izin grup_rs.kelola (bawaan Super Admin)." />;
  if (isLoading) return <Spinner label="Memuat…" />;
  if (error || !konf) return <ErrorState message={(error as Error)?.message ?? "Gagal memuat"} onRetry={() => void refetch()} error={error} />;

  const resetHub = async () => {
    if (!(await confirm({ title: "Hentikan peran HUB?", description: "Hanya bisa bila semua anggota sudah dicabut.", confirmText: "Hentikan", tone: "danger" }))) return;
    try {
      await reset.mutateAsync();
      toast.success("Instalasi kembali NONAKTIF");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Pengaturan Grup RS"
        description="Federasi multi-RS: setiap RS tetap satu instalasi & satu database. Hub dan anggota terhubung lewat API M2M bertanda tangan (HMAC-SHA256) dengan kunci dua arah."
        actions={<Badge tone={konf.peran === "NONAKTIF" ? "neutral" : "primary"}>Peran: {konf.peran}</Badge>}
      />
      {konf.peran === "NONAKTIF" && (
        <div className="grid gap-5 xl:grid-cols-2">
          <FormHub konf={konf} />
          <FormAktivasi />
        </div>
      )}
      {konf.peran === "HUB" && (
        <Card>
          <Tabs
            value={tab}
            onValueChange={setTab}
            items={[
              { value: "utama", label: "Anggota", icon: <Users className="size-4" /> },
              { value: "hub", label: "Identitas hub", icon: <Settings2 className="size-4" /> },
              { value: "log", label: "Log M2M", icon: <History className="size-4" /> },
            ]}
          >
            <TabPanel value="utama" className="pt-4">
              <AnggotaTab />
            </TabPanel>
            <TabPanel value="hub" className="space-y-4 pt-4">
              <FormHub konf={konf} />
              <div className="flex justify-end">
                <Button variant="danger-ghost" icon={<Trash2 />} onClick={resetHub} loading={reset.isPending}>
                  Hentikan peran hub
                </Button>
              </div>
            </TabPanel>
            <TabPanel value="log" className="pt-4">
              <LogTab />
            </TabPanel>
          </Tabs>
        </Card>
      )}
      {konf.peran === "ANGGOTA" && (
        <Card>
          <Tabs
            value={tab}
            onValueChange={setTab}
            items={[
              { value: "utama", label: "Keanggotaan", icon: <Link2 className="size-4" /> },
              { value: "sso", label: "SSO grup", icon: <ShieldCheck className="size-4" /> },
              { value: "log", label: "Log M2M", icon: <History className="size-4" /> },
            ]}
          >
            <TabPanel value="utama" className="pt-4">
              <StatusAnggota konf={konf} />
            </TabPanel>
            <TabPanel value="sso" className="pt-4">
              <SsoTab />
            </TabPanel>
            <TabPanel value="log" className="pt-4">
              <LogTab />
            </TabPanel>
          </Tabs>
        </Card>
      )}
    </div>
  );
}
