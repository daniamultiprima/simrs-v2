"use client";

/**
 * Tab GIGI (ODONTOGRAM) di ruang kerja RME.
 *  - Satu snapshot per kunjungan; bila belum ada, bagan diawali salinan
 *    pemeriksaan kunjungan sebelumnya (riwayat lama tidak berubah).
 *  - Klik permukaan gigi → pilih kode permukaan; kode seluruh gigi di panel kanan.
 *  - DMF-T / def-t dihitung langsung (server menghitung ulang saat simpan).
 *  - Tindakan per gigi dengan saran ICD-10/ICD-9-CM & tagihan otomatis bila layanan dipilih.
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { History, Lock, Plus, Printer, Save, Smile, Trash2 } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { AngkaInput } from "@/components/ui/standar-input";
import { Modal } from "@/components/ui/modal";
import { useConfirm } from "@/components/ui/confirm";
import { cn } from "@/lib/cn";
import type { KunjunganDetail } from "@/features/rme/types";
import { useOdontoAction, useOdontoKunjungan, useSaran, type Dasar, type InfoOdonto, type Pemeriksaan, type TindakanInput } from "./api";
import { LegendaOdonto, OdontogramChart, type Pilihan } from "./odontogram-chart";
import {
  hitungDmf, KODE_GIGI, KODE_PERMUKAAN, KONDISI, LABEL_PERMUKAAN, OKLUSI, PALATUM, permukaanGigi, TANPA_PERMUKAAN, TORUS_MANDIBULARIS, TORUS_PALATINUS,
  type GigiData, type Permukaan,
} from "./kode";

/** Apakah nama unit menunjukkan poli gigi & mulut (untuk menampilkan tab Gigi di RME). */
// Dipindah ke unit-gigi.ts (ringan) agar ruang kerja RME bisa memuat panel ini secara lazy.
export { isUnitGigi } from "./unit-gigi";

const INFO_KOSONG: InfoOdonto = { oklusi: null, torus_palatinus: null, torus_mandibularis: null, palatum: null, diastema: null, gigi_anomali: null, lain_lain: null, foto_jumlah: null, foto_jenis: null, rontgen_jumlah: null, rontgen_jenis: null };

export function OdontogramPanel({ kunjungan, writable }: { kunjungan: KunjunganDetail; writable: boolean }) {
  const { can } = useAuth();
  const { data, isLoading, error, refetch } = useOdontoKunjungan(kunjungan.id);
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  const p = data.pemeriksaan;
  const bisaTulis = writable && can("odontogram.tulis") && p?.status !== "FINAL";
  // key → editor dibentuk ulang dari data server setiap kali tersimpan.
  return <Editor key={`${p?.id ?? "baru"}-${p?.d_tetap}-${p?.gigi.length}-${p?.status}-${data.dasar?.id ?? 0}`} kunjungan={kunjungan} pemeriksaan={p} dasar={data.dasar} bisaTulis={bisaTulis} />;
}

function Editor({ kunjungan, pemeriksaan: p, dasar, bisaTulis }: { kunjungan: KunjunganDetail; pemeriksaan: Pemeriksaan | null; dasar: Dasar | null; bisaTulis: boolean }) {
  const sumber = p ?? dasar;
  const [gigi, setGigi] = useState<GigiData[]>(sumber?.gigi ?? []);
  const [info, setInfo] = useState<InfoOdonto>(() => ({ ...INFO_KOSONG, ...(sumber ? pickInfo(sumber) : {}) }));
  const [pilih, setPilih] = useState<Pilihan>(null);
  const [dirty, setDirty] = useState(false);
  const [tindakanAwal, setTindakanAwal] = useState<Partial<TindakanInput> | null>(null);
  const action = useOdontoAction();
  const confirm = useConfirm();
  const dmf = useMemo(() => hitungDmf(gigi), [gigi]);
  const setI = (patch: Partial<InfoOdonto>) => {
    setDirty(true);
    setInfo((x) => ({ ...x, ...patch }));
  };
  const map = new Map(gigi.map((g) => [g.gigi, g]));
  const terpilih = pilih ? (map.get(pilih.gigi) ?? { gigi: pilih.gigi, kondisi: null, permukaan: null, catatan: null }) : null;

  const ubahGigi = (g: GigiData) => {
    setDirty(true);
    const bersih: GigiData = { ...g, permukaan: g.permukaan && Object.values(g.permukaan).some(Boolean) ? Object.fromEntries(Object.entries(g.permukaan).filter(([, v]) => v)) : null };
    setGigi((list) => [...list.filter((x) => x.gigi !== g.gigi), bersih].filter((x) => x.kondisi || x.permukaan || x.catatan).sort((a, b) => a.gigi - b.gigi));
  };

  const jumlahErr = (v: number | null | undefined) => (v == null ? undefined : !Number.isInteger(v) || v < 0 ? "Isi bilangan bulat ≥ 0" : undefined);
  const simpan = async () => {
    if (jumlahErr(info.foto_jumlah) || jumlahErr(info.rontgen_jumlah)) return toast.error("Jumlah foto / rontgen tidak valid");
    try {
      await action.mutateAsync({ method: "put", path: `/odontogram/kunjungan/${kunjungan.id}`, body: { ...info, gigi } });
      toast.success("Odontogram disimpan");
      setDirty(false);
    } catch (e) {
      toastGagal(e);
    }
  };
  const finalkan = async () => {
    if (!p) return;
    if (dirty) return toast.error("Simpan perubahan terlebih dahulu");
    if (!(await confirm({ title: "Finalkan odontogram?", description: "Setelah final, odontogram kunjungan ini terkunci (tidak bisa diubah).", confirmText: "Finalkan" }))) return;
    try {
      await action.mutateAsync({ path: `/odontogram/pemeriksaan/${p.id}/final` });
      toast.success("Odontogram difinalkan");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const hapusTindakan = async (id: number, nama: string) => {
    if (!(await confirm({ title: `Batalkan tindakan "${nama}"?`, description: "Item tagihan terkait ikut dibatalkan (bila tagihan masih terbuka).", tone: "danger", confirmText: "Batalkan" }))) return;
    try {
      await action.mutateAsync({ method: "delete", path: `/odontogram/tindakan/${id}` });
      toast.success("Tindakan dibatalkan");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <div className="space-y-5">
      {!p && dasar && (
        <Alert tone="info" title="Diawali dari pemeriksaan sebelumnya">
          Bagan disalin dari odontogram {dasar.no_registrasi} ({tanggal(dasar.tanggal)}). Perbarui sesuai temuan hari ini lalu simpan — riwayat lama tetap utuh.
        </Alert>
      )}
      {p?.status === "FINAL" && (
        <Alert tone="info" title="Odontogram final">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="size-3.5" /> Difinalkan {tanggalJam(p.final_at)} — terkunci.
          </span>
        </Alert>
      )}

      <Card>
        <CardHeader
          title="Odontogram"
          icon={<Smile />}
          description={p ? `Pemeriksaan ${tanggalJam(p.tanggal)}${p.dokter_nama ? ` · ${p.dokter_nama}` : ""}` : "Belum disimpan untuk kunjungan ini"}
          actions={
            <div className="flex flex-wrap gap-2">
              {p && (
                <Button size="sm" variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/odontogram/${p.id}`, "_blank", "noopener")}>
                  Cetak
                </Button>
              )}
              {bisaTulis && p && (
                <Button size="sm" variant="outline" icon={<Lock />} onClick={finalkan} loading={action.isPending}>
                  Finalkan
                </Button>
              )}
              {bisaTulis && (
                <Button size="sm" icon={<Save />} onClick={simpan} loading={action.isPending} disabled={!dirty && Boolean(p)}>
                  Simpan
                </Button>
              )}
            </div>
          }
        />
        <div className="grid gap-5 xl:grid-cols-[1fr_320px]">
          <div className="min-w-0 space-y-3">
            <div className="overflow-x-auto rounded-xl border border-border bg-white p-2 text-slate-800">
              <OdontogramChart data={gigi} pilih={pilih} onPilih={setPilih} className="min-w-[640px]" />
            </div>
            <LegendaOdonto />
            <div className="flex flex-wrap gap-2 text-sm">
              <Badge tone="danger">D {dmf.d_tetap}</Badge>
              <Badge tone="warning">M {dmf.m_tetap}</Badge>
              <Badge tone="info">F {dmf.f_tetap}</Badge>
              <Badge tone="primary">DMF-T {dmf.dmft}</Badge>
              <span className="mx-1 text-subtle">|</span>
              <Badge tone="neutral">
                def-t {dmf.deft} (d {dmf.d_sulung} · e {dmf.e_sulung} · f {dmf.f_sulung})
              </Badge>
              {dirty && <Badge tone="warning">Belum disimpan</Badge>}
            </div>
          </div>
          <PanelGigi
            g={terpilih}
            permukaan={pilih?.permukaan ?? null}
            onPermukaan={(perm) => pilih && setPilih({ gigi: pilih.gigi, permukaan: perm })}
            onChange={ubahGigi}
            readOnly={!bisaTulis}
            onTindakan={p && bisaTulis ? (awal) => setTindakanAwal(awal) : undefined}
          />
        </div>
      </Card>

      <Card>
        <CardHeader title="Pemeriksaan intraoral" description="Isian formulir odontogram (PMK 269/2008)." />
        <FormGrid cols={3}>
          <Field label="Oklusi">
            <Select disabled={!bisaTulis} value={info.oklusi ?? ""} placeholder="-" options={OKLUSI} onChange={(e) => setI({ oklusi: e.target.value || null })} />
          </Field>
          <Field label="Torus palatinus">
            <Select disabled={!bisaTulis} value={info.torus_palatinus ?? ""} placeholder="-" options={TORUS_PALATINUS} onChange={(e) => setI({ torus_palatinus: e.target.value || null })} />
          </Field>
          <Field label="Torus mandibularis">
            <Select disabled={!bisaTulis} value={info.torus_mandibularis ?? ""} placeholder="-" options={TORUS_MANDIBULARIS} onChange={(e) => setI({ torus_mandibularis: e.target.value || null })} />
          </Field>
          <Field label="Palatum">
            <Select disabled={!bisaTulis} value={info.palatum ?? ""} placeholder="-" options={PALATUM} onChange={(e) => setI({ palatum: e.target.value || null })} />
          </Field>
          <Field label="Diastema" hint="Kosongkan bila tidak ada">
            <Input disabled={!bisaTulis} value={info.diastema ?? ""} onChange={(e) => setI({ diastema: e.target.value || null })} placeholder="mis. antara 11–21, 2 mm" />
          </Field>
          <Field label="Gigi anomali" hint="Kosongkan bila tidak ada">
            <Input disabled={!bisaTulis} value={info.gigi_anomali ?? ""} onChange={(e) => setI({ gigi_anomali: e.target.value || null })} />
          </Field>
          <Field label="Jumlah foto" error={jumlahErr(info.foto_jumlah)}>
            <AngkaInput disabled={!bisaTulis} bulat value={info.foto_jumlah} onChange={(v) => setI({ foto_jumlah: v === "" ? null : v })} invalid={!!jumlahErr(info.foto_jumlah)} />
          </Field>
          <Field label="Jenis foto">
            <Input disabled={!bisaTulis} value={info.foto_jenis ?? ""} onChange={(e) => setI({ foto_jenis: e.target.value || null })} placeholder="Digital / intraoral" />
          </Field>
          <Field label="Rontgen (jumlah · jenis)">
            <div className="flex gap-2">
              <AngkaInput disabled={!bisaTulis} bulat className="w-20" aria-label="Jumlah rontgen" value={info.rontgen_jumlah} onChange={(v) => setI({ rontgen_jumlah: v === "" ? null : v })} invalid={!!jumlahErr(info.rontgen_jumlah)} />
              <Input disabled={!bisaTulis} value={info.rontgen_jenis ?? ""} onChange={(e) => setI({ rontgen_jenis: e.target.value || null })} placeholder="Dental / PA / OPG / Ceph" />
            </div>
          </Field>
        </FormGrid>
        <Field label="Lain-lain" className="mt-4">
          <Textarea disabled={!bisaTulis} rows={2} value={info.lain_lain ?? ""} onChange={(e) => setI({ lain_lain: e.target.value || null })} />
        </Field>
        {/* Isian intraoral ikut tombol Simpan odontogram di atas — beri tombol yang sama di dekat isian
            agar pengguna tidak perlu menggulir kembali ke bagan (dan tidak lupa menyimpan). */}
        {bisaTulis && (
          <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
            {dirty && <span className="text-xs font-medium text-warning">Ada perubahan yang belum disimpan</span>}
            <Button icon={<Save />} onClick={simpan} loading={action.isPending} disabled={!dirty && Boolean(p)}>
              Simpan odontogram
            </Button>
          </div>
        )}
      </Card>

      <Card padded={false}>
        <div className="p-5 pb-3">
          <CardHeader
            title="Tindakan gigi"
            description="Tindakan per gigi/permukaan. Bila layanan dipilih, tindakan & tagihan terbentuk otomatis."
            actions={p && bisaTulis ? <Button size="sm" icon={<Plus />} onClick={() => setTindakanAwal({})}>Tambah tindakan</Button> : null}
          />
          {!p && <p className="text-sm text-muted">Simpan odontogram terlebih dahulu untuk mencatat tindakan.</p>}
        </div>
        {p && !p.tindakan.length ? (
          <EmptyState title="Belum ada tindakan" icon={<History />} />
        ) : (
          p && (
            <ul className="divide-y divide-border border-t border-border">
              {p.tindakan.map((t) => (
                <li key={t.id} className={cn("flex flex-wrap items-center gap-3 px-5 py-3 text-sm", t.dibatalkan_at && "opacity-50 line-through")}>
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-xs font-bold text-primary-700 dark:text-primary-300">{t.gigi ?? "—"}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">
                      {t.tindakan}
                      {t.permukaan && <span className="ml-1 text-muted">({t.permukaan})</span>}
                    </span>
                    <span className="block text-xs text-muted">
                      {[t.icd10_kode && `ICD-10 ${t.icd10_kode}${t.icd10_nama ? ` ${t.icd10_nama}` : ""}`, t.icd9_kode && `ICD-9-CM ${t.icd9_kode}`, t.layanan_nama && `Tagihan: ${t.layanan_nama}`, t.keterangan].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  {bisaTulis && !t.dibatalkan_at && (
                    <Button size="sm" variant="ghost" icon={<Trash2 />} onClick={() => hapusTindakan(t.id, t.tindakan)} aria-label="Batalkan tindakan" />
                  )}
                </li>
              ))}
            </ul>
          )
        )}
      </Card>

      {p && <TindakanModal pemeriksaanId={p.id} awal={tindakanAwal} onClose={() => setTindakanAwal(null)} />}
    </div>
  );
}

function pickInfo(s: InfoOdonto): InfoOdonto {
  return {
    oklusi: s.oklusi, torus_palatinus: s.torus_palatinus, torus_mandibularis: s.torus_mandibularis, palatum: s.palatum, diastema: s.diastema, gigi_anomali: s.gigi_anomali,
    lain_lain: s.lain_lain ?? null, foto_jumlah: s.foto_jumlah ?? null, foto_jenis: s.foto_jenis ?? null, rontgen_jumlah: s.rontgen_jumlah ?? null, rontgen_jenis: s.rontgen_jenis ?? null,
  };
}

/** Panel kanan: kondisi gigi terpilih & permukaannya. */
function PanelGigi({ g, permukaan, onPermukaan, onChange, readOnly, onTindakan }: { g: GigiData | null; permukaan: Permukaan | null; onPermukaan: (p: Permukaan) => void; onChange: (g: GigiData) => void; readOnly: boolean; onTindakan?: (awal: Partial<TindakanInput>) => void }) {
  const kodeSaran = g ? (permukaan ? g.permukaan?.[permukaan] : null) ?? g.kondisi ?? null : null;
  const saran = useSaran(g?.gigi ?? null, kodeSaran);
  if (!g) {
    return (
      <div className="rounded-xl border border-dashed border-border p-5 text-sm text-muted">
        Klik salah satu permukaan gigi pada bagan untuk mencatat kondisinya.
      </div>
    );
  }
  const tanpaPerm = Boolean(g.kondisi && TANPA_PERMUKAAN.has(g.kondisi));
  return (
    <div className="space-y-4 rounded-xl border border-border p-4">
      <p className="text-base font-bold">Gigi {g.gigi}</p>
      <Field label="Kondisi seluruh gigi">
        <Select
          disabled={readOnly}
          value={g.kondisi ?? ""}
          placeholder="sou — Sehat / normal"
          options={KODE_GIGI}
          onChange={(e) => {
            const k = e.target.value || null;
            onChange({ ...g, kondisi: k, permukaan: k && TANPA_PERMUKAAN.has(k) ? null : g.permukaan });
          }}
        />
      </Field>
      {!tanpaPerm && (
        <div className="space-y-2">
          <p className="text-[13px] font-semibold">Permukaan</p>
          <div className="flex flex-wrap gap-1.5">
            {permukaanGigi(g.gigi).map((pm) => (
              <button
                key={pm}
                type="button"
                onClick={() => onPermukaan(pm)}
                className={cn("rounded-lg border px-2.5 py-1 text-xs font-semibold", permukaan === pm ? "border-primary-600 bg-primary-soft" : "border-border hover:bg-surface-2")}
                title={LABEL_PERMUKAAN[pm]}
              >
                {pm}
                {g.permukaan?.[pm] && <span className="ml-1" style={{ color: KONDISI[g.permukaan[pm]!]?.warna }}>{g.permukaan[pm]}</span>}
              </button>
            ))}
          </div>
          {permukaan && (
            <Field label={`${LABEL_PERMUKAAN[permukaan]} (${permukaan})`}>
              <Select
                disabled={readOnly}
                value={g.permukaan?.[permukaan] ?? ""}
                placeholder="sou — Sehat"
                options={KODE_PERMUKAAN}
                onChange={(e) => onChange({ ...g, permukaan: { ...(g.permukaan ?? {}), [permukaan]: e.target.value || undefined } })}
              />
            </Field>
          )}
        </div>
      )}
      <Field label="Catatan gigi">
        <Input disabled={readOnly} value={g.catatan ?? ""} onChange={(e) => onChange({ ...g, catatan: e.target.value || null })} maxLength={255} />
      </Field>
      {kodeSaran && Boolean(saran.data?.saran.length) && (
        <div className="space-y-1.5">
          <p className="text-[13px] font-semibold">Saran koding ({kodeSaran})</p>
          {saran.data!.saran.map((s) => (
            <div key={`${s.icd10}-${s.icd9}`} className="rounded-lg bg-surface-2 px-2.5 py-2 text-xs">
              <p>
                <b>{s.icd10}</b> {s.nama}
              </p>
              {s.tindakan && (
                <p className="text-muted">
                  {s.icd9 && <b>{s.icd9} </b>}
                  {s.tindakan}
                </p>
              )}
              {onTindakan && s.tindakan && (
                <button type="button" className="mt-1 font-semibold text-primary-700 hover:underline dark:text-primary-300" onClick={() => onTindakan({ gigi: g.gigi, permukaan: permukaan ?? null, icd10_kode: s.icd10, icd9_kode: s.icd9, tindakan: s.tindakan ?? "" })}>
                  Catat tindakan ini
                </button>
              )}
            </div>
          ))}
          <p className="text-[11px] text-subtle">Hanya saran — pilih kode final sesuai temuan klinis.</p>
        </div>
      )}
    </div>
  );
}

function TindakanModal({ pemeriksaanId, awal, onClose }: { pemeriksaanId: number; awal: Partial<TindakanInput> | null; onClose: () => void }) {
  const open = awal !== null;
  return open ? <TindakanForm key={JSON.stringify(awal)} pemeriksaanId={pemeriksaanId} awal={awal} onClose={onClose} /> : null;
}

function TindakanForm({ pemeriksaanId, awal, onClose }: { pemeriksaanId: number; awal: Partial<TindakanInput>; onClose: () => void }) {
  const [f, setF] = useState<TindakanInput>({ gigi: awal.gigi ?? null, permukaan: awal.permukaan ?? null, icd10_kode: awal.icd10_kode ?? null, icd9_kode: awal.icd9_kode ?? null, tindakan: awal.tindakan ?? "", layanan_id: null, keterangan: null });
  const [err, setErr] = useState<Record<string, string>>({});
  const action = useOdontoAction();
  const submit = async () => {
    if (!f.tindakan.trim()) return setErr({ tindakan: "Nama tindakan wajib diisi" });
    if (f.gigi !== null && !Number.isInteger(f.gigi)) return setErr({ gigi: "Nomor gigi FDI 2 digit, mis. 36" });
    try {
      await action.mutateAsync({ path: `/odontogram/pemeriksaan/${pemeriksaanId}/tindakan`, body: f });
      toast.success("Tindakan dicatat");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title="Tindakan gigi"
      onSubmit={submit}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" icon={<Save />} loading={action.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <FormGrid>
        <Field label="Gigi (FDI)" error={err.gigi}>
          <AngkaInput bulat value={f.gigi} onChange={(v) => setF({ ...f, gigi: v === "" ? null : v })} invalid={!!err.gigi} placeholder="mis. 36" />
        </Field>
        <Field label="Permukaan" error={err.permukaan} hint="Gabungan huruf, mis. MO / MOD">
          <Input value={f.permukaan ?? ""} onChange={(e) => setF({ ...f, permukaan: e.target.value.toUpperCase() || null })} maxLength={5} />
        </Field>
        <Field label="Diagnosis (ICD-10)" error={err.icd10_kode}>
          <Combobox<string> endpoint="/lookup/icd10" minChars={2} value={f.icd10_kode} initialLabel={f.icd10_kode ?? undefined} onChange={(v) => setF({ ...f, icd10_kode: v ? String(v) : null })} placeholder="Cari kode / nama (K00–K14)" />
        </Field>
        <Field label="Prosedur (ICD-9-CM)" error={err.icd9_kode}>
          <Combobox<string> endpoint="/lookup/icd9" minChars={2} value={f.icd9_kode} initialLabel={f.icd9_kode ?? undefined} onChange={(v) => setF({ ...f, icd9_kode: v ? String(v) : null })} placeholder="Cari kode / nama prosedur" />
        </Field>
        <Field label="Nama tindakan" required error={err.tindakan} className="sm:col-span-2">
          <Input value={f.tindakan} onChange={(e) => setF({ ...f, tindakan: e.target.value })} maxLength={255} />
        </Field>
        <Field label="Layanan / tarif (opsional)" hint="Dipilih → tindakan & item tagihan dibuat" error={err.layanan_id}>
          <Combobox<number> endpoint="/master/layanan/options" params={{ kategori: "TINDAKAN" }} value={f.layanan_id} onChange={(v) => setF({ ...f, layanan_id: v })} placeholder="Cari layanan" />
        </Field>
        <Field label="Keterangan">
          <Input value={f.keterangan ?? ""} onChange={(e) => setF({ ...f, keterangan: e.target.value || null })} maxLength={255} />
        </Field>
      </FormGrid>
    </Modal>
  );
}
