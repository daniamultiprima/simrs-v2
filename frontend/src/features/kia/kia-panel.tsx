"use client";

/**
 * Panel "KIA & KB" di ruang kerja RME — pencatatan terstruktur sumber laporan RL SIRS 6.3:
 *   Kebidanan (RL 3.6) · Kelahiran (pasien bayi, akta, SKL) · Neonatal, bayi & balita (RL 3.7) · Pelayanan KB (RL 3.16).
 * Daftar kegiatan diambil dari backend (/kia/definisi) supaya nomor baris RL satu sumber.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Baby, HeartPulse, Pencil, Plus, Trash2, Users } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal } from "@/lib/format";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input, Radio, Select, Textarea } from "@/components/ui/input";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { AngkaInput } from "@/components/ui/standar-input";
import { useConfirm } from "@/components/ui/confirm";
import {
  hariIni,
  useKiaDefinisi,
  useKiaKunjungan,
  useKiaMutation,
  type CatatanKb,
  type CatatanNeonatal,
  type GrupDef,
  type KegiatanDef,
  type KiaDefinisi,
  type KiaKunjungan,
  type Opsi,
} from "./api";
import { KelahiranCard } from "./kelahiran-card";
import { PersalinanRingkasCard } from "@/features/kia-obstetri/persalinan-ringkas-card";
import { AncPanel } from "@/features/kia-maternal/anc-panel";
import { NifasPanel } from "@/features/kia-maternal/nifas-panel";
import { useKunjungan } from "@/features/rme/kunjungan-hooks";
import { TumbuhKembangPanel } from "@/features/tumbuh-kembang/tumbuh-kembang-panel";

const label = (opsi: Opsi[], v: string | null | undefined) => opsi.find((o) => o.value === v)?.label ?? v ?? "-";

export function KiaPanel({ kunjunganId, writable }: { kunjunganId: number; writable: boolean }) {
  const def = useKiaDefinisi();
  const data = useKiaKunjungan(kunjunganId);
  const kj = useKunjungan(kunjunganId).data;
  if (def.isLoading || data.isLoading) return <Spinner />;
  if (def.error || data.error || !def.data || !data.data) return <ErrorState message={errorMessage(def.error ?? data.error)} onRetry={() => { def.refetch(); data.refetch(); }} />;
  const d = data.data;
  const anak = d.kunjungan.umur_bulan !== null && d.kunjungan.umur_bulan < 60;
  const pasien = { id: kj?.pasien_id ?? 0, nama: kj?.pasien_nama, no_rm: kj?.no_rm, jenis_kelamin: kj?.jenis_kelamin ?? d.kunjungan.jenis_kelamin, tanggal_lahir: kj?.tanggal_lahir };
  return (
    <div className="space-y-4">
      <Alert tone="info">
        Isian di sini menjadi sumber laporan RL 3.6 (Kebidanan), RL 3.7 (Neonatal, Bayi & Balita) dan RL 3.16 (KB). Hidup/mati & dirujuk diambil otomatis dari status pulang kunjungan.
      </Alert>
      {d.kunjungan.jenis_kelamin === "P" && !anak && <KebidananCard kid={kunjunganId} def={def.data} data={d} writable={writable} />}
      {d.kunjungan.jenis_kelamin === "P" && !anak && <AncPanel kunjunganId={kunjunganId} pasien={pasien} writable={writable} />}
      {d.kunjungan.jenis_kelamin === "P" && !anak && <KelahiranCard kid={kunjunganId} tanggalKunjungan={d.kunjungan.tanggal_daftar} writable={writable} />}
      {d.kunjungan.jenis_kelamin === "P" && !anak && <PersalinanRingkasCard kunjunganId={kunjunganId} pasien={{ jenis_kelamin: d.kunjungan.jenis_kelamin }} writable={writable} />}
      {d.kunjungan.jenis_kelamin === "P" && !anak && <NifasPanel kunjunganId={kunjunganId} pasien={pasien} writable={writable} />}
      <NeonatalCard kid={kunjunganId} def={def.data} data={d} writable={writable} />
      {pasien.id > 0 && d.kunjungan.umur_bulan !== null && d.kunjungan.umur_bulan < 216 && <TumbuhKembangPanel pasienId={pasien.id} kunjunganId={kunjunganId} writable={writable} />}
      {!anak && <KbCard kid={kunjunganId} def={def.data} data={d} writable={writable} />}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Pilihan kegiatan per kelompok (cek = checkbox, pilih = radio maksimal satu)
// -----------------------------------------------------------------------------
function KegiatanPicker({ grup, kegiatan, value, onChange, disabled }: { grup: GrupDef[]; kegiatan: KegiatanDef[]; value: string[]; onChange: (v: string[]) => void; disabled?: boolean }) {
  const toggle = (k: string, on: boolean) => onChange(on ? [...value, k] : value.filter((x) => x !== k));
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {grup.map((g) => {
        const items = kegiatan.filter((k) => k.grup === g.key);
        if (!items.length) return null;
        const terpilih = items.find((k) => value.includes(k.key))?.key ?? "";
        return (
          <fieldset key={g.key} className="rounded-xl border border-border p-3">
            <legend className="px-1 text-xs font-bold uppercase tracking-wide text-subtle">{g.judul}</legend>
            <div className="flex flex-col gap-1.5">
              {g.tipe === "pilih" ? (
                <>
                  <Radio name={`grup-${g.key}`} disabled={disabled} checked={!terpilih} onChange={() => onChange(value.filter((x) => !items.some((i) => i.key === x)))} label="Tidak ada" />
                  {items.map((k) => (
                    <Radio
                      key={k.key}
                      name={`grup-${g.key}`}
                      disabled={disabled}
                      checked={terpilih === k.key}
                      onChange={() => onChange([...value.filter((x) => !items.some((i) => i.key === x)), k.key])}
                      label={<>{k.no && <span className="tabular text-subtle">{k.no} </span>}{k.label}</>}
                    />
                  ))}
                </>
              ) : (
                items.map((k) => (
                  <Checkbox
                    key={k.key}
                    disabled={disabled}
                    checked={value.includes(k.key)}
                    onChange={(e) => toggle(k.key, e.target.checked)}
                    label={<>{k.no && <span className="tabular text-subtle">{k.no} </span>}{k.label}</>}
                  />
                ))
              )}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

/** Pilihan penyebab utama kematian dari komplikasi yang dicentang. */
function SebabKematian({ kegiatan, value, terpilih, onChange, disabled }: { kegiatan: KegiatanDef[]; value: string; terpilih: string[]; onChange: (v: string) => void; disabled?: boolean }) {
  const opsi = kegiatan.filter((k) => k.sebab && terpilih.includes(k.key)).map((k) => ({ value: k.key, label: `${k.no} ${k.label}` }));
  return (
    <Field label="Penyebab utama kematian" hint="Diisi bila pasien meninggal; kematian hanya dihitung pada komplikasi ini">
      <Select disabled={disabled || !opsi.length} value={opsi.some((o) => o.value === value) ? value : ""} onChange={(e) => onChange(e.target.value)} placeholder="— Tidak ada / hidup —" options={opsi} />
    </Field>
  );
}

// -----------------------------------------------------------------------------
// RL 3.6 — Kebidanan (satu catatan per kunjungan)
// -----------------------------------------------------------------------------
function KebidananCard({ kid, def, data, writable }: { kid: number; def: KiaDefinisi; data: KiaKunjungan; writable: boolean }) {
  const confirm = useConfirm();
  const awal = () => ({
    tanggal: data.kebidanan?.tanggal?.slice(0, 10) ?? data.kunjungan.tanggal_daftar?.slice(0, 10) ?? hariIni(),
    asal_rujukan: data.kebidanan?.asal_rujukan ?? data.asal_default,
    kegiatan: data.kebidanan?.kegiatan ?? [],
    sebab_kematian: data.kebidanan?.sebab_kematian ?? "",
    catatan: data.kebidanan?.catatan ?? "",
  });
  const [f, setF] = useState(awal);
  const simpan = useKiaMutation(kid, () => api.put(`/kia/kunjungan/${kid}/kebidanan`, { ...f, sebab_kematian: f.kegiatan.includes(f.sebab_kematian) ? f.sebab_kematian : null, catatan: f.catatan || null }));
  const hapus = useKiaMutation(kid, () => api.delete(`/kia/kunjungan/${kid}/kebidanan`));
  return (
    <Card>
      <CardHeader
        icon={<HeartPulse />}
        title="Kebidanan (RL 3.6)"
        description="Pelayanan kehamilan, persalinan, komplikasi, aborsi & nifas pada kunjungan ini"
        actions={data.kebidanan && <Badge tone="success">Tersimpan {tanggal(data.kebidanan.updated_at)}</Badge>}
      />
      <div className="space-y-4">
        <FormGrid cols={2}>
          <Field label="Tanggal kegiatan" required>
            <Input type="date" disabled={!writable} value={f.tanggal} max={hariIni()} onChange={(e) => setF((p) => ({ ...p, tanggal: e.target.value }))} />
          </Field>
          <Field label="Asal rujukan" hint="Bawaan dari cara masuk pendaftaran">
            <Select disabled={!writable} value={f.asal_rujukan} onChange={(e) => setF((p) => ({ ...p, asal_rujukan: e.target.value }))} options={def.asal_rujukan} />
          </Field>
        </FormGrid>
        <KegiatanPicker grup={def.kebidanan.grup} kegiatan={def.kebidanan.kegiatan} value={f.kegiatan} onChange={(kegiatan) => setF((p) => ({ ...p, kegiatan }))} disabled={!writable} />
        <FormGrid cols={2}>
          <SebabKematian kegiatan={def.kebidanan.kegiatan} terpilih={f.kegiatan} value={f.sebab_kematian} onChange={(v) => setF((p) => ({ ...p, sebab_kematian: v }))} disabled={!writable} />
          <Field label="Catatan">
            <Textarea rows={2} maxLength={500} disabled={!writable} value={f.catatan} onChange={(e) => setF((p) => ({ ...p, catatan: e.target.value }))} />
          </Field>
        </FormGrid>
        {writable && (
          <div className="flex justify-end gap-2">
            {data.kebidanan && (
              <Button
                variant="danger-ghost"
                icon={<Trash2 />}
                loading={hapus.isPending}
                onClick={async () => {
                  if (!(await confirm({ title: "Hapus catatan kebidanan?", tone: "danger", confirmText: "Hapus" }))) return;
                  await hapus.mutateAsync().then(() => { setF({ ...awal(), kegiatan: [], sebab_kematian: "", catatan: "" }); toast.success("Catatan kebidanan dihapus"); }).catch((e) => toastGagal(e));
                }}
              >
                Hapus
              </Button>
            )}
            <Button loading={simpan.isPending} onClick={() => simpan.mutateAsync().then(() => toast.success("Catatan kebidanan disimpan")).catch((e) => toastGagal(e))}>
              Simpan kebidanan
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

// -----------------------------------------------------------------------------
// RL 3.7 — Neonatal, bayi & balita (bisa beberapa catatan, mis. bayi kembar)
// -----------------------------------------------------------------------------
type FormNeo = { tanggal: string; asal_rujukan: string; status_lahir: string; usia_gestasi_minggu: number | ""; berat_lahir_gram: number | ""; kegiatan: string[]; sebab_kematian: string; catatan: string };

function NeonatalCard({ kid, def, data, writable }: { kid: number; def: KiaDefinisi; data: KiaKunjungan; writable: boolean }) {
  const confirm = useConfirm();
  const [form, setForm] = useState<{ id: number | null; v: FormNeo } | null>(null);
  const hapus = useKiaMutation(kid, (id: number) => api.delete(`/kia/neonatal/${id}`));
  const baru = (): FormNeo => ({ tanggal: data.kunjungan.tanggal_daftar?.slice(0, 10) ?? hariIni(), asal_rujukan: data.asal_default, status_lahir: "", usia_gestasi_minggu: "", berat_lahir_gram: "", kegiatan: [], sebab_kematian: "", catatan: "" });
  const dari = (r: CatatanNeonatal): FormNeo => ({
    tanggal: r.tanggal.slice(0, 10),
    asal_rujukan: r.asal_rujukan,
    status_lahir: r.status_lahir ?? "",
    usia_gestasi_minggu: r.usia_gestasi_minggu ? Number(r.usia_gestasi_minggu) : "",
    berat_lahir_gram: r.berat_lahir_gram ? Number(r.berat_lahir_gram) : "",
    kegiatan: r.kegiatan,
    sebab_kematian: r.sebab_kematian ?? "",
    catatan: r.catatan ?? "",
  });
  const namaKeg = (k: string) => def.neonatal.kegiatan.find((x) => x.key === k)?.label ?? k;
  return (
    <Card>
      <CardHeader
        icon={<Baby />}
        title="Neonatal, bayi & balita (RL 3.7)"
        description="Data kelahiran (berat lahir, usia gestasi, lahir hidup/mati), komplikasi neonatal, imunisasi, skrining & gizi"
        actions={writable && <Button size="sm" icon={<Plus />} onClick={() => setForm({ id: null, v: baru() })}>Tambah catatan</Button>}
      />
      {data.neonatal.length ? (
        <ul className="space-y-2">
          {data.neonatal.map((r, i) => (
            <li key={r.id} className="rounded-xl border border-border p-3 text-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1">
                  <p className="font-semibold">
                    #{i + 1} · {tanggal(r.tanggal)} · {r.status_lahir ? label(def.neonatal.status_lahir, r.status_lahir) : "Kunjungan bayi/balita"}
                    {r.berat_lahir_gram ? ` · ${angka(r.berat_lahir_gram)} g` : ""}
                    {r.usia_gestasi_minggu ? ` · ${r.usia_gestasi_minggu} mg` : ""}
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {r.kegiatan.map((k) => (
                      <Badge key={k}>{namaKeg(k)}</Badge>
                    ))}
                  </div>
                </div>
                {writable && (
                  <div className="flex shrink-0 gap-1">
                    <Button size="xs" variant="ghost" icon={<Pencil />} onClick={() => setForm({ id: r.id, v: dari(r) })} aria-label="Ubah catatan" />
                    <Button
                      size="xs"
                      variant="danger-ghost"
                      icon={<Trash2 />}
                      aria-label="Hapus catatan"
                      onClick={async () => {
                        if (await confirm({ title: "Hapus catatan bayi/balita?", tone: "danger", confirmText: "Hapus" })) await hapus.mutateAsync(r.id).then(() => toast.success("Catatan bayi/balita dihapus")).catch((e) => toastGagal(e));
                      }}
                    />
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="Belum ada catatan neonatal / bayi / balita" description="Tambahkan untuk kelahiran di RS atau pelayanan bayi & balita pada kunjungan ini." />
      )}
      {form && <NeonatalForm kid={kid} def={def} id={form.id} awal={form.v} onClose={() => setForm(null)} />}
    </Card>
  );
}

function NeonatalForm({ kid, def, id, awal, onClose }: { kid: number; def: KiaDefinisi; id: number | null; awal: FormNeo; onClose: () => void }) {
  const [f, setF] = useState(awal);
  const set = <K extends keyof FormNeo>(k: K, v: FormNeo[K]) => setF((p) => ({ ...p, [k]: v }));
  const simpan = useKiaMutation(kid, () => {
    const body = {
      ...f,
      status_lahir: f.status_lahir || null,
      usia_gestasi_minggu: f.usia_gestasi_minggu === "" ? null : f.usia_gestasi_minggu,
      berat_lahir_gram: f.berat_lahir_gram === "" ? null : f.berat_lahir_gram,
      sebab_kematian: f.kegiatan.includes(f.sebab_kematian) ? f.sebab_kematian : null,
      catatan: f.catatan || null,
    };
    return id ? api.put(`/kia/neonatal/${id}`, body) : api.post(`/kia/kunjungan/${kid}/neonatal`, body);
  });
  const lahirMati = f.status_lahir.startsWith("MATI");
  /** Wajib bila lahir hidup; batas sama dengan input lama (min/max). Format Indonesia: "3.200" = 3200 g. */
  const rentangErr = (v: number | "", min: number, max: number, wajib: boolean) =>
    v === "" ? (wajib ? "Wajib diisi" : undefined) : !Number.isInteger(v) ? "Isi bilangan bulat, mis. 3.200" : v < min || v > max ? `Rentang ${angka(min)}–${angka(max)}` : undefined;
  const lahirHidup = f.status_lahir === "HIDUP";
  const errGestasi = rentangErr(f.usia_gestasi_minggu, 20, 45, lahirHidup);
  const errBerat = rentangErr(f.berat_lahir_gram, 200, 7000, lahirHidup);
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={id ? "Ubah catatan bayi/balita" : "Catatan bayi/balita baru"}
      description="Kelompok berat lahir × usia gestasi, BBLR, kelompok umur & gizi buruk dihitung otomatis di RL 3.7."
      onSubmit={() => simpan.mutateAsync().then(() => { toast.success("Catatan disimpan"); onClose(); }).catch((e) => toastGagal(e))}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button loading={simpan.isPending} type="submit" disabled={lahirHidup && Boolean(errGestasi || errBerat)}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid cols={2}>
          <Field label="Tanggal kegiatan" required>
            <Input type="date" value={f.tanggal} max={hariIni()} onChange={(e) => set("tanggal", e.target.value)} />
          </Field>
          <Field label="Asal rujukan">
            <Select value={f.asal_rujukan} onChange={(e) => set("asal_rujukan", e.target.value)} options={def.asal_rujukan} />
          </Field>
          <Field label="Kelahiran di RS" hint="Kosongkan untuk kunjungan bayi/balita (bukan kelahiran)">
            <Select value={f.status_lahir} onChange={(e) => set("status_lahir", e.target.value)} placeholder="— Bukan data kelahiran —" options={def.neonatal.status_lahir} />
          </Field>
          {f.status_lahir === "HIDUP" && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Usia gestasi" required error={f.usia_gestasi_minggu === "" ? undefined : errGestasi}>
                <AngkaInput bulat value={f.usia_gestasi_minggu} onChange={(v) => set("usia_gestasi_minggu", v)} trailing="mg" invalid={f.usia_gestasi_minggu !== "" && !!errGestasi} />
              </Field>
              <Field label="Berat lahir" required error={f.berat_lahir_gram === "" ? undefined : errBerat}>
                <AngkaInput bulat value={f.berat_lahir_gram} onChange={(v) => set("berat_lahir_gram", v)} trailing="g" placeholder="mis. 3.200" invalid={f.berat_lahir_gram !== "" && !!errBerat} />
              </Field>
            </div>
          )}
        </FormGrid>
        {lahirMati ? (
          <Alert tone="info">Lahir mati hanya dilaporkan pada baris 2 (kolom mati) — kegiatan lain tidak perlu diisi.</Alert>
        ) : (
          <>
            <KegiatanPicker grup={def.neonatal.grup} kegiatan={def.neonatal.kegiatan} value={f.kegiatan} onChange={(v) => set("kegiatan", v)} />
            <SebabKematian kegiatan={def.neonatal.kegiatan} terpilih={f.kegiatan} value={f.sebab_kematian} onChange={(v) => set("sebab_kematian", v)} />
          </>
        )}
        <Field label="Catatan">
          <Textarea rows={2} maxLength={500} value={f.catatan} onChange={(e) => set("catatan", e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// RL 3.16 — Keluarga berencana
// -----------------------------------------------------------------------------
type FormKb = { tanggal: string; metode: string; pelayanan: string; komplikasi: boolean; kegagalan: boolean; efek_samping: boolean; drop_out: boolean; catatan: string };
const KEJADIAN_KB = [
  ["komplikasi", "Komplikasi KB"],
  ["kegagalan", "Kegagalan KB (hamil)"],
  ["efek_samping", "Efek samping"],
  ["drop_out", "Drop out (berhenti)"],
] as const;

function KbCard({ kid, def, data, writable }: { kid: number; def: KiaDefinisi; data: KiaKunjungan; writable: boolean }) {
  const confirm = useConfirm();
  const [form, setForm] = useState<{ id: number | null; v: FormKb } | null>(null);
  const hapus = useKiaMutation(kid, (id: number) => api.delete(`/kia/kb/${id}`));
  const baru = (): FormKb => ({ tanggal: data.kunjungan.tanggal_daftar?.slice(0, 10) ?? hariIni(), metode: "", pelayanan: "", komplikasi: false, kegagalan: false, efek_samping: false, drop_out: false, catatan: "" });
  const dari = (r: CatatanKb): FormKb => ({
    tanggal: r.tanggal.slice(0, 10),
    metode: r.metode,
    pelayanan: r.pelayanan ?? "",
    komplikasi: Boolean(r.komplikasi),
    kegagalan: Boolean(r.kegagalan),
    efek_samping: Boolean(r.efek_samping),
    drop_out: Boolean(r.drop_out),
    catatan: r.catatan ?? "",
  });
  return (
    <Card>
      <CardHeader
        icon={<Users />}
        title="Pelayanan KB (RL 3.16)"
        description="Metode kontrasepsi, jenis pelayanan (pasca persalinan / pasca keguguran / interval) dan kejadian"
        actions={writable && <Button size="sm" icon={<Plus />} onClick={() => setForm({ id: null, v: baru() })}>Tambah pelayanan KB</Button>}
      />
      {data.kb.length ? (
        <ul className="space-y-2">
          {data.kb.map((r) => (
            <li key={r.id} className="flex items-start justify-between gap-2 rounded-xl border border-border p-3 text-sm">
              <div className="space-y-1">
                <p className="font-semibold">{tanggal(r.tanggal)} · {label(def.kb.metode, r.metode)}</p>
                <div className="flex flex-wrap gap-1">
                  {r.pelayanan && <Badge tone="primary">{label(def.kb.pelayanan, r.pelayanan)}</Badge>}
                  {KEJADIAN_KB.filter(([k]) => Number(r[k])).map(([k, l]) => (
                    <Badge key={k} tone="warning">{l}</Badge>
                  ))}
                </div>
              </div>
              {writable && (
                <div className="flex shrink-0 gap-1">
                  <Button size="xs" variant="ghost" icon={<Pencil />} onClick={() => setForm({ id: r.id, v: dari(r) })} aria-label="Ubah pelayanan KB" />
                  <Button
                    size="xs"
                    variant="danger-ghost"
                    icon={<Trash2 />}
                    aria-label="Hapus pelayanan KB"
                    onClick={async () => {
                      if (await confirm({ title: "Hapus pelayanan KB?", tone: "danger", confirmText: "Hapus" })) await hapus.mutateAsync(r.id).then(() => toast.success("Pelayanan KB dihapus")).catch((e) => toastGagal(e));
                    }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="Belum ada pelayanan KB" />
      )}
      {form && <KbForm kid={kid} def={def} id={form.id} awal={form.v} onClose={() => setForm(null)} />}
    </Card>
  );
}

function KbForm({ kid, def, id, awal, onClose }: { kid: number; def: KiaDefinisi; id: number | null; awal: FormKb; onClose: () => void }) {
  const [f, setF] = useState(awal);
  const set = <K extends keyof FormKb>(k: K, v: FormKb[K]) => setF((p) => ({ ...p, [k]: v }));
  const simpan = useKiaMutation(kid, () => {
    const body = { ...f, pelayanan: f.pelayanan || null, catatan: f.catatan || null };
    return id ? api.put(`/kia/kb/${id}`, body) : api.post(`/kia/kunjungan/${kid}/kb`, body);
  });
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={id ? "Ubah pelayanan KB" : "Pelayanan KB baru"}
      onSubmit={() => simpan.mutateAsync().then(() => { toast.success("Pelayanan KB disimpan"); onClose(); }).catch((e) => toastGagal(e))}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={simpan.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid cols={2}>
          <Field label="Tanggal pelayanan" required>
            <Input type="date" value={f.tanggal} max={hariIni()} onChange={(e) => set("tanggal", e.target.value)} />
          </Field>
          <Field label="Metode kontrasepsi" required>
            <Select value={f.metode} onChange={(e) => set("metode", e.target.value)} placeholder="— Pilih —" options={def.kb.metode} />
          </Field>
          <Field label="Jenis pelayanan" hint="Kosongkan bila kunjungan hanya untuk penanganan kejadian">
            <Select value={f.pelayanan} onChange={(e) => set("pelayanan", e.target.value)} placeholder="— Tidak ada pemasangan/pemberian —" options={def.kb.pelayanan} />
          </Field>
        </FormGrid>
        <div className="flex flex-wrap gap-4">
          {KEJADIAN_KB.map(([k, l]) => (
            <Checkbox key={k} checked={f[k]} onChange={(e) => set(k, e.target.checked)} label={l} />
          ))}
        </div>
        <Field label="Catatan">
          <Textarea rows={2} maxLength={500} value={f.catatan} onChange={(e) => set("catatan", e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
