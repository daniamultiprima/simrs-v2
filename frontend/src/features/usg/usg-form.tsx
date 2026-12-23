"use client";

/**
 * FORM LAPORAN USG TERSTRUKTUR — obstetri (TM1 / TM2–3, tunggal-kembar), ginekologi, abdomen, lainnya.
 * Hitungan (UK CRL/biometri, HPL USG, TBJ Hadlock, persentil INTERGROWTH-21st & Hadlock 1991, cairan ketuban,
 * previa, diskordansi, O-RADS, volume) tampil LANGSUNG dari server (POST /usg/pratinjau) di panel kanan.
 * Simpan → DRAF (gambar dapat diunggah setelah draf tersimpan); dokter dapat "Simpan & tandatangani".
 *
 *   <UsgForm kunjunganId={12} jenisAwal="OBSTETRI" kehamilan={keh} usg={null} onClose={...} />
 */
import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Calculator, CheckCheck, FileSignature, ImageIcon, Plus, Save, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, toInputDateTime } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs } from "@/components/ui/tabs";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Alert, Spinner } from "@/components/ui/feedback";
import { AngkaInput, TanggalInput } from "@/components/ui/standar-input";
import { LampiranPanel, useLampiran } from "@/components/media/lampiran-panel";
import {
  teksUk, useUsgDefinisi, usePratinjauUsg, useUsgMutation, LABEL_JENIS,
  type DetailAbdomen, type DetailGinekologi, type DetailObstetri, type Hitung, type Janin, type JenisUsg, type KehamilanRingkas,
  type Num, type Opsi, type Organ, type Ovarium, type UsgDefinisi, type UsgPemeriksaan,
} from "./api";
import { PanelHitung } from "./usg-hasil";

const PROFESI_PEMERIKSA = ["DOKTER_SPESIALIS", "DOKTER", "BIDAN", "RADIOGRAFER"];
const keNum = (v: number | ""): Num => (v === "" || Number.isNaN(v) ? null : v);
const kosongJanin = (): Janin => ({ anatomi: {} });

type Props = {
  kunjunganId: number;
  jenisAwal: JenisUsg;
  kehamilan?: KehamilanRingkas | null;
  /** Laporan untuk item order radiologi (layanan USG). */
  orderItem?: { order_item_id: number; layanan_nama: string } | null;
  /** Jenis kelamin pasien (template abdomen: prostat / uterus). */
  jenisKelamin?: "L" | "P" | null;
  usg?: UsgPemeriksaan | null;
  onClose: () => void;
  onSaved?: (u: UsgPemeriksaan) => void;
};

/** Field angka ringkas. */
function Angka({ label, value, onChange, satuan, hint, error, bulat }: { label: ReactNode; value: Num | undefined; onChange: (v: Num) => void; satuan?: string; hint?: ReactNode; error?: string; bulat?: boolean }) {
  return (
    <Field label={label} hint={hint} error={error}>
      <AngkaInput bulat={bulat} value={value ?? ""} onChange={(v) => onChange(keNum(v))} trailing={satuan} invalid={Boolean(error)} />
    </Field>
  );
}
function Pilih({ label, value, onChange, options, error }: { label: ReactNode; value: string | null | undefined; onChange: (v: string | null) => void; options: Opsi[]; error?: string }) {
  return (
    <Field label={label} error={error}>
      <Select value={value ?? ""} placeholder="—" onChange={(e) => onChange(e.target.value || null)} options={options} invalid={Boolean(error)} />
    </Field>
  );
}

/** UK (hari) pada tanggal dari HPL kehamilan / HPHT. */
function ukPada(tgl: string, keh?: KehamilanRingkas | null, hpht?: string | null) {
  const t = Date.parse(`${tgl.slice(0, 10)}T00:00:00Z`);
  if (keh?.hpl) return 280 - Math.round((Date.parse(`${keh.hpl}T00:00:00Z`) - t) / 86_400_000);
  if (hpht) return Math.round((t - Date.parse(`${hpht}T00:00:00Z`)) / 86_400_000);
  return null;
}

export function UsgForm({ kunjunganId, jenisAwal, kehamilan = null, orderItem = null, jenisKelamin = null, usg = null, onClose, onSaved }: Props) {
  const { user } = useAuth();
  const def = useUsgDefinisi();
  const [id, setId] = useState<number | null>(usg?.id ?? null);
  const [jenis, setJenis] = useState<JenisUsg>(usg?.jenis ?? jenisAwal);
  const [umum, setUmum] = useState(() => ({
    waktu: usg?.waktu ? usg.waktu.slice(0, 16).replace(" ", "T") : toInputDateTime(),
    pemeriksa_id: usg?.pemeriksa_id ?? null as number | null,
    cara: usg?.cara ?? (jenisAwal === "OBSTETRI" || jenisAwal === "ABDOMEN" ? "TRANSABDOMINAL" : ""),
    alat: usg?.alat ?? "",
    indikasi: usg?.indikasi ?? "",
    hpht: usg?.hpht ?? "",
    temuan: usg?.temuan ?? "",
    kesimpulan: usg?.kesimpulan ?? "",
    saran: usg?.saran ?? "",
  }));
  const kehamilanId = jenis === "OBSTETRI" ? (usg?.kehamilan_id ?? kehamilan?.id ?? null) : null;
  const [obs, setObs] = useState<DetailObstetri>(() => (usg?.jenis === "OBSTETRI" ? (usg.detail as DetailObstetri) : { lokasi: "INTRAUTERIN", janin: [kosongJanin()], cairan: {}, plasenta: {}, serviks: {} }));
  const [gin, setGin] = useState<DetailGinekologi>(() => (usg?.jenis === "GINEKOLOGI" ? (usg.detail as DetailGinekologi) : { uterus: { mioma: [] }, ovarium_kanan: { tervisualisasi: true }, ovarium_kiri: { tervisualisasi: true } }));
  const [abd, setAbd] = useState<DetailAbdomen>(() => (usg?.jenis === "ABDOMEN" ? (usg.detail as DetailAbdomen) : { organ: {} }));
  const [gambar, setGambar] = useState<number[]>(usg?.gambar_cetak ?? []);
  const [errServer, setErrServer] = useState<Record<string, string>>({});
  const [sibuk, setSibuk] = useState<"simpan" | "final" | null>(null);
  const dokter = Boolean(user?.nakesId) && (user?.nakesProfesi ?? "").startsWith("DOKTER");

  const detail = jenis === "OBSTETRI" ? obs : jenis === "GINEKOLOGI" ? gin : jenis === "ABDOMEN" ? abd : {};
  const pr = usePratinjauUsg({ jenis, waktu: umum.waktu, hpht: kehamilanId ? null : umum.hpht || null, kehamilan_id: kehamilanId, detail });
  const hitung: Hitung | undefined = pr.data?.hitung;
  const galat = (k: string) => errServer[k] ?? (pr.data?.galat?.[k] ?? undefined);

  const simpan = useUsgMutation(async (final: boolean) => {
    const body = {
      jenis,
      waktu: umum.waktu,
      pemeriksa_id: umum.pemeriksa_id,
      kehamilan_id: kehamilanId,
      order_item_id: usg?.order_item_id ?? orderItem?.order_item_id ?? null,
      cara: umum.cara || null,
      alat: umum.alat.trim() || null,
      indikasi: umum.indikasi.trim() || null,
      hpht: kehamilanId ? null : umum.hpht || null,
      detail,
      temuan: umum.temuan.trim() || null,
      kesimpulan: umum.kesimpulan.trim() || null,
      saran: umum.saran.trim() || null,
      gambar_cetak: gambar,
    };
    const u = id ? await api.put<UsgPemeriksaan>(`/usg/${id}`, body) : await api.post<UsgPemeriksaan>(`/usg/kunjungan/${kunjunganId}`, body);
    if (final) return api.post<UsgPemeriksaan>(`/usg/${u.id}/final`);
    return u;
  });

  const kirim = async (final: boolean) => {
    setErrServer({});
    if (final && !umum.kesimpulan.trim()) {
      setErrServer({ kesimpulan: "Kesimpulan wajib diisi sebelum ditandatangani" });
      toast.error("Isi kesimpulan sebelum menandatangani");
      return;
    }
    setSibuk(final ? "final" : "simpan");
    try {
      const u = await simpan.mutateAsync(final);
      onSaved?.(u);
      if (final) {
        toast.success("Laporan USG ditandatangani (final)");
        onClose();
      } else if (!id) {
        setId(u.id);
        toast.success("Draf tersimpan — sekarang Anda dapat mengunggah gambar USG");
      } else {
        toast.success("Draf laporan USG disimpan");
      }
    } catch (e) {
      toastGagal(e, { setFields: setErrServer });
    } finally {
      setSibuk(null);
    }
  };

  const setU = <K extends keyof typeof umum>(k: K, v: (typeof umum)[K]) => setUmum((p) => ({ ...p, [k]: v }));
  const ukKini = ukPada(umum.waktu, kehamilanId ? kehamilan : null, kehamilanId ? null : umum.hpht || null);

  return (
    <Modal
      open
      size="full"
      onOpenChange={(o) => !o && onClose()}
      title={`${usg ? "Ubah" : "Laporan"} USG ${LABEL_JENIS[jenis]}${orderItem ? ` — ${orderItem.layanan_nama}` : ""}`}
      description={
        jenis === "OBSTETRI" && kehamilan
          ? `G${kehamilan.gravida ?? "?"}P${kehamilan.partus ?? "?"}A${kehamilan.abortus ?? "?"} · HPL ${tanggal(kehamilan.hpl)}${kehamilan.hpl_dasar === "USG" ? " (USG)" : " (HPHT)"} · UK pada waktu periksa ${teksUk(ukKini)}`
          : "Isi ukuran dalam milimeter seperti tampilan mesin USG; hitungan otomatis tampil di panel kanan."
      }
      onSubmit={() => kirim(false)}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Tutup</Button>
          <Button type="submit" variant="outline" icon={<Save />} loading={sibuk === "simpan"}>Simpan draf</Button>
          {dokter && <Button icon={<FileSignature />} loading={sibuk === "final"} onClick={() => kirim(true)}>Simpan & tandatangani</Button>}
        </>
      }
    >
      {def.isLoading || !def.data ? (
        <Spinner />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 space-y-5">
            <FormSection title="Data pemeriksaan">
              <FormGrid cols={4}>
                {!id && (
                  <Pilih label="Jenis USG" value={jenis} onChange={(v) => v && setJenis(v as JenisUsg)} options={def.data.jenis.filter((j) => jenisKelamin !== "L" || (j.value !== "OBSTETRI" && j.value !== "GINEKOLOGI"))} />
                )}
                <Field label="Waktu pemeriksaan" required error={galat("waktu")}>
                  <Input type="datetime-local" value={umum.waktu} max={toInputDateTime()} onChange={(e) => setU("waktu", e.target.value)} invalid={Boolean(galat("waktu"))} />
                </Field>
                <Pilih label="Cara" value={umum.cara} onChange={(v) => setU("cara", v ?? "")} options={def.data.cara} />
                <Field label="Pemeriksa" hint="Kosong = akun Anda" error={galat("pemeriksa_id")}>
                  <Combobox endpoint="/master/nakes/options" params={{ profesi: PROFESI_PEMERIKSA }} value={umum.pemeriksa_id} initialLabel={usg?.pemeriksa_nama ?? undefined} onChange={(v) => setU("pemeriksa_id", (v as number | null) ?? null)} placeholder="Dokter / bidan / radiografer" />
                </Field>
                <Field label="Alat (merek/tipe)">
                  <Input maxLength={120} value={umum.alat} onChange={(e) => setU("alat", e.target.value)} />
                </Field>
                <Field label="Indikasi" className="md:col-span-2" error={galat("indikasi")}>
                  <Input maxLength={500} value={umum.indikasi} onChange={(e) => setU("indikasi", e.target.value)} placeholder={jenis === "OBSTETRI" ? "ANC K1 / K5, taksiran usia kehamilan, evaluasi pertumbuhan…" : ""} />
                </Field>
                {jenis === "OBSTETRI" && !kehamilanId && (
                  <Field label="HPHT" hint="Tidak ada episode kehamilan tercatat — isi bila diketahui" error={galat("hpht")}>
                    <TanggalInput value={umum.hpht} onChange={(v) => setU("hpht", v)} />
                  </Field>
                )}
              </FormGrid>
            </FormSection>

            {jenis === "OBSTETRI" && <FormObstetri d={obs} set={setObs} def={def.data} hitung={hitung} ukKini={ukKini} galat={galat} />}
            {jenis === "GINEKOLOGI" && <FormGinekologi d={gin} set={setGin} def={def.data} galat={galat} />}
            {jenis === "ABDOMEN" && <FormAbdomen d={abd} set={setAbd} def={def.data} jenisKelamin={jenisKelamin} galat={galat} />}

            <FormSection title="Uraian, kesimpulan & saran">
              <Field label={jenis === "LAINNYA" ? "Uraian hasil" : "Uraian tambahan"} error={galat("temuan")}>
                <Textarea rows={jenis === "LAINNYA" ? 6 : 3} maxLength={5000} value={umum.temuan} onChange={(e) => setU("temuan", e.target.value)} />
              </Field>
              <FormGrid cols={2} className="mt-3">
                <Field label="Kesimpulan" required error={galat("kesimpulan")} hint="Wajib saat ditandatangani">
                  <Textarea rows={3} maxLength={2000} value={umum.kesimpulan} onChange={(e) => setU("kesimpulan", e.target.value)} />
                </Field>
                <Field label="Saran" error={galat("saran")}>
                  <Textarea rows={3} maxLength={1000} value={umum.saran} onChange={(e) => setU("saran", e.target.value)} />
                </Field>
              </FormGrid>
              {hitung && hitung.flags.length > 0 && !umum.kesimpulan && (
                <Button
                  size="xs"
                  variant="ghost"
                  className="mt-2"
                  icon={<CheckCheck />}
                  onClick={() => setU("kesimpulan", hitung.flags.map((f) => f.pesan).join("; "))}
                >
                  Isi kesimpulan dari temuan otomatis
                </Button>
              )}
            </FormSection>

            <FormSection title="Gambar USG" description="Unggah JPEG/PNG dari mesin USG (atau DICOM/PDF), lalu centang gambar yang ikut dicetak.">
              {id ? <GambarUsg usgId={id} pilihan={gambar} onPilihan={setGambar} /> : <Alert tone="info" title="Simpan draf terlebih dahulu"><ImageIcon className="mr-1 inline size-4" />Gambar dapat diunggah setelah laporan tersimpan sebagai draf.</Alert>}
            </FormSection>
          </div>

          <aside className="space-y-3 lg:sticky lg:top-0 lg:self-start">
            <div className="rounded-xl border border-border p-3">
              <p className="mb-2 flex items-center gap-1.5 text-sm font-bold"><Calculator className="size-4 text-subtle" /> Hitungan otomatis {pr.isFetching && <Spinner className="size-3" />}</p>
              {jenis === "LAINNYA" ? <p className="text-sm text-muted">Tanpa templat — isi uraian bebas.</p> : <PanelHitung jenis={jenis} hitung={hitung} detail={detail} kompak />}
            </div>
            <details className="rounded-xl border border-border p-3 text-xs text-muted">
              <summary className="cursor-pointer font-semibold">Rumus & referensi</summary>
              <ul className="mt-2 list-disc space-y-1 pl-4">{def.data.referensi.map((r) => <li key={r}>{r}</li>)}</ul>
            </details>
          </aside>
        </div>
      )}
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// Gambar: unggah (lampiran generik) + pilih yang dicetak
// -----------------------------------------------------------------------------
function GambarUsg({ usgId, pilihan, onPilihan }: { usgId: number; pilihan: number[]; onPilihan: (v: number[]) => void }) {
  const lamp = useLampiran("usg_pemeriksaan", usgId);
  const gambar = (lamp.data ?? []).filter((l) => l.mime.startsWith("image/"));
  return (
    <div className="space-y-3">
      <LampiranPanel entitas="usg_pemeriksaan" entitasId={usgId} canUpload title="Gambar & berkas USG" accept="image/*,application/pdf,application/dicom,.dcm" jenisOptions={["Gambar USG", "Laporan mesin (PDF)", "DICOM"]} />
      {gambar.length > 0 && (
        <div>
          <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-subtle">Dicetak di laporan ({pilihan.length}/12, urut sesuai pilihan)</p>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {gambar.map((g) => {
              const ke = pilihan.indexOf(g.id);
              return (
                <li key={g.id}>
                  <label className={`relative block cursor-pointer overflow-hidden rounded-lg border-2 ${ke >= 0 ? "border-primary-600" : "border-border"}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={g.url} alt={g.nama_asli} className="aspect-[4/3] w-full object-cover" loading="lazy" />
                    <input
                      type="checkbox"
                      className="absolute left-1.5 top-1.5 size-4"
                      checked={ke >= 0}
                      onChange={(e) => onPilihan(e.target.checked ? (pilihan.length < 12 ? [...pilihan, g.id] : pilihan) : pilihan.filter((x) => x !== g.id))}
                      aria-label={`Cetak ${g.nama_asli}`}
                    />
                    {ke >= 0 && <span className="absolute right-1.5 top-1.5 rounded-full bg-primary-600 px-1.5 text-xs font-bold text-white">{ke + 1}</span>}
                  </label>
                </li>
              );
            })}
          </ul>
          <p className="mt-1 text-xs text-muted">Pilihan gambar tersimpan saat “Simpan draf”.</p>
        </div>
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Obstetri
// -----------------------------------------------------------------------------
type Galat = (k: string) => string | undefined;

function FormObstetri({ d, set, def, hitung, ukKini, galat }: { d: DetailObstetri; set: (f: (p: DetailObstetri) => DetailObstetri) => void; def: UsgDefinisi; hitung?: Hitung; ukKini: number | null; galat: Galat }) {
  const adaCrl = d.janin.some((j) => j.crl_mm !== null && j.crl_mm !== undefined);
  const [fase, setFase] = useState<"TM1" | "LANJUT">(() => (adaCrl || (ukKini !== null && ukKini < 14 * 7) ? "TM1" : "LANJUT"));
  const [aktif, setAktif] = useState(0);
  const kembar = d.janin.length > 1;
  const idx = Math.min(aktif, d.janin.length - 1);
  const setJanin = (i: number, patch: Partial<Janin>) => set((p) => ({ ...p, janin: p.janin.map((j, k) => (k === i ? { ...j, ...patch } : j)) }));
  const setBag = <K extends "cairan" | "plasenta" | "serviks">(k: K, patch: NonNullable<DetailObstetri[K]>) => set((p) => ({ ...p, [k]: { ...(p[k] ?? {}), ...patch } }));
  const j = d.janin[idx];
  const hj = hitung?.janin?.[idx];
  const g = (f: string) => galat(`detail.janin.${idx}.${f}`);
  const ukHint = (v: Num | undefined) => (v !== null && v !== undefined ? `≈ ${teksUk(v)}` : undefined);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs value={fase} onValueChange={(v) => setFase(v as "TM1" | "LANJUT")} variant="pill" items={[{ value: "TM1", label: "Trimester 1 (< 14 mg)" }, { value: "LANJUT", label: "Trimester 2–3" }]} />
        <div className="flex flex-wrap items-center gap-2">
          <Tabs value={String(idx)} onValueChange={(v) => setAktif(Number(v))} variant="pill" items={d.janin.map((_, i) => ({ value: String(i), label: `Janin ${String.fromCharCode(65 + i)}` }))} />
          {d.janin.length < 4 && (
            <Button size="xs" variant="outline" icon={<Plus />} onClick={() => { set((p) => ({ ...p, janin: [...p.janin, kosongJanin()] })); setAktif(d.janin.length); }}>Janin</Button>
          )}
          {kembar && (
            <Button size="xs" variant="danger-ghost" icon={<Trash2 />} aria-label={`Hapus janin ${String.fromCharCode(65 + idx)}`} onClick={() => { set((p) => ({ ...p, janin: p.janin.filter((_, k) => k !== idx) })); setAktif(0); }} />
          )}
        </div>
      </div>

      <FormSection title={fase === "TM1" ? "Kehamilan awal" : "Kehamilan"}>
        <FormGrid cols={4}>
          <Pilih label="Lokasi kehamilan" value={d.lokasi} onChange={(v) => set((p) => ({ ...p, lokasi: v }))} options={def.lokasi} />
          {kembar && <Pilih label="Korionisitas" value={d.korionisitas} onChange={(v) => set((p) => ({ ...p, korionisitas: v }))} options={def.korionisitas} />}
          <Field label="Jumlah janin"><div className="flex h-10 items-center font-semibold">{d.janin.length}{kembar ? " (kembar)" : " (tunggal)"}</div></Field>
        </FormGrid>
      </FormSection>

      <FormSection title={`Janin ${String.fromCharCode(65 + idx)}${hj?.uk_usg_hari ? ` — UK USG ${teksUk(hj.uk_usg_hari)}` : ""}`}>
        <FormGrid cols={4}>
          {fase === "TM1" && (
            <>
              <Angka label="Kantong gestasi (MSD)" satuan="mm" value={j.msd_mm} onChange={(v) => setJanin(idx, { msd_mm: v })} error={g("msd_mm")} />
              <Pilih label="Yolk sac" value={j.yolk_sac === true ? "Y" : j.yolk_sac === false ? "N" : null} onChange={(v) => setJanin(idx, { yolk_sac: v === "Y" ? true : v === "N" ? false : null })} options={[{ value: "Y", label: "Tampak" }, { value: "N", label: "Tidak tampak" }]} />
              <Angka label="CRL" satuan="mm" value={j.crl_mm} onChange={(v) => setJanin(idx, { crl_mm: v })} hint={ukHint(hj?.uk_crl_hari) ?? "Robinson; ≤ 84 mm"} error={g("crl_mm")} />
              <Angka label="NT" satuan="mm" value={j.nt_mm} onChange={(v) => setJanin(idx, { nt_mm: v })} hint="CRL 45–84 mm" error={g("nt_mm")} />
            </>
          )}
          <Pilih label="Aktivitas jantung" value={j.aktivitas_jantung} onChange={(v) => setJanin(idx, { aktivitas_jantung: v })} options={[{ value: "ADA", label: "Ada" }, { value: "TIDAK_ADA", label: "Tidak tampak" }]} />
          <Angka label="DJJ" satuan="/mnt" bulat value={j.djj} onChange={(v) => setJanin(idx, { djj: v })} hint="Normal 110–160" error={g("djj")} />
          {fase === "LANJUT" && (
            <>
              <Pilih label="Gerak janin" value={j.gerak} onChange={(v) => setJanin(idx, { gerak: v })} options={[{ value: "ADA", label: "Aktif" }, { value: "BERKURANG", label: "Berkurang" }, { value: "TIDAK_ADA", label: "Tidak ada" }]} />
              <Pilih label="Presentasi" value={j.presentasi} onChange={(v) => setJanin(idx, { presentasi: v })} options={def.presentasi} />
            </>
          )}
        </FormGrid>
        {fase === "LANJUT" && (
          <>
            <p className="mb-1.5 mt-4 text-xs font-bold uppercase tracking-wide text-subtle">Biometri (mm)</p>
            <FormGrid cols={4}>
              <Angka label="BPD (luar–dalam)" satuan="mm" value={j.bpd_mm} onChange={(v) => setJanin(idx, { bpd_mm: v })} hint={ukHint(hj?.uk_biometri.bpd)} error={g("bpd_mm")} />
              <Angka label="HC" satuan="mm" value={j.hc_mm} onChange={(v) => setJanin(idx, { hc_mm: v })} hint={ukHint(hj?.uk_biometri.hc)} error={g("hc_mm")} />
              <Angka label="AC" satuan="mm" value={j.ac_mm} onChange={(v) => setJanin(idx, { ac_mm: v })} hint={ukHint(hj?.uk_biometri.ac)} error={g("ac_mm")} />
              <Angka label="FL" satuan="mm" value={j.fl_mm} onChange={(v) => setJanin(idx, { fl_mm: v })} hint={ukHint(hj?.uk_biometri.fl)} error={g("fl_mm")} />
            </FormGrid>
            {hj?.tbj && (
              <p className="mt-2 text-sm">
                Taksiran berat janin: <b>{hj.tbj.gram.toLocaleString("id-ID")} g</b> <span className="text-xs text-muted">({hj.tbj.metode})</span>
                {hj.centil.tbj && <Badge className="ml-2" tone={hj.centil.tbj.p < 10 || hj.centil.tbj.p > 90 ? "warning" : "success"}>p{Math.round(hj.centil.tbj.p)}</Badge>}
              </p>
            )}
            <FormGrid cols={4} className="mt-3">
              {kembar && <Angka label="SDP janin ini" satuan="cm" value={j.sdp_cm} onChange={(v) => setJanin(idx, { sdp_cm: v })} hint="Normal 2–8 cm" error={g("sdp_cm")} />}
              <Pilih label="Jenis kelamin" value={j.jenis_kelamin} onChange={(v) => setJanin(idx, { jenis_kelamin: v })} options={[{ value: "L", label: "Laki-laki" }, { value: "P", label: "Perempuan" }, { value: "TIDAK_DINILAI", label: "Tidak dinilai" }]} />
              <Angka label="PI a. umbilikalis" value={j.ua_pi} onChange={(v) => setJanin(idx, { ua_pi: v })} error={g("ua_pi")} />
              <Pilih label="EDF a. umbilikalis" value={j.ua_edf} onChange={(v) => setJanin(idx, { ua_edf: v })} options={def.ua_edf} />
              <Angka label="PI a. serebri media" value={j.mca_pi} onChange={(v) => setJanin(idx, { mca_pi: v })} error={g("mca_pi")} />
            </FormGrid>
            <SurveiAnatomi j={j} def={def} onChange={(anatomi, catatan) => setJanin(idx, { anatomi, anomali_catatan: catatan })} />
          </>
        )}
      </FormSection>

      {fase === "LANJUT" && (
        <FormSection title="Plasenta, cairan ketuban & serviks">
          <FormGrid cols={4}>
            <Pilih label="Lokasi plasenta" value={d.plasenta?.lokasi} onChange={(v) => setBag("plasenta", { lokasi: v })} options={def.plasenta} />
            <Pilih label="Grade (Grannum)" value={d.plasenta?.grade !== null && d.plasenta?.grade !== undefined ? String(d.plasenta.grade) : null} onChange={(v) => setBag("plasenta", { grade: v === null ? null : Number(v) })} options={["0", "I", "II", "III"].map((x, i) => ({ value: String(i), label: x }))} />
            <Angka label="Tepi bawah ke OUI" satuan="mm" bulat value={d.plasenta?.jarak_ostium_mm} onChange={(v) => setBag("plasenta", { jarak_ostium_mm: v })} hint="< 20 mm = letak rendah" error={galat("detail.plasenta.jarak_ostium_mm")} />
            <Field label="Previa"><div className="flex h-10 items-center"><Checkbox checked={Boolean(d.plasenta?.menutupi_ostium)} onChange={(e) => setBag("plasenta", { menutupi_ostium: e.target.checked })} label="Menutupi OUI" /></div></Field>
            {!kembar && (
              <>
                {(["afi_q1", "afi_q2", "afi_q3", "afi_q4"] as const).map((q, i) => (
                  <Angka key={q} label={`AFI kuadran ${i + 1}`} satuan="cm" value={d.cairan?.[q]} onChange={(v) => setBag("cairan", { [q]: v })} error={galat(`detail.cairan.${q}`)} />
                ))}
                <Angka label="SDP (kantong terdalam)" satuan="cm" value={d.cairan?.sdp_cm} onChange={(v) => setBag("cairan", { sdp_cm: v })} hint="Oligo < 2 · poli ≥ 8" error={galat("detail.cairan.sdp_cm")} />
              </>
            )}
            <Pilih label="Ketuban (kesan)" value={d.cairan?.kualitatif} onChange={(v) => setBag("cairan", { kualitatif: v })} options={def.cairan_kualitatif} />
            <Angka label="Panjang serviks" satuan="mm" value={d.serviks?.panjang_mm} onChange={(v) => setBag("serviks", { panjang_mm: v })} hint="Pendek bila < 25 mm (16–24 mg)" error={galat("detail.serviks.panjang_mm")} />
            <Field label="Kelainan plasenta" className="md:col-span-2">
              <Input maxLength={200} value={d.plasenta?.kelainan ?? ""} onChange={(e) => setBag("plasenta", { kelainan: e.target.value || null })} placeholder="mis. curiga akreta, solusio, lakuna" />
            </Field>
          </FormGrid>
        </FormSection>
      )}
    </div>
  );
}

function SurveiAnatomi({ j, def, onChange }: { j: Janin; def: UsgDefinisi; onChange: (a: Record<string, string>, catatan: string | null) => void }) {
  const a = j.anatomi ?? {};
  return (
    <fieldset className="mt-4 rounded-xl border border-border p-3">
      <legend className="flex items-center gap-2 px-1 text-xs font-bold uppercase tracking-wide text-subtle">
        Survei anatomi (ISUOG)
        <button type="button" className="rounded px-1.5 py-0.5 text-[11px] font-semibold normal-case text-primary-700 hover:bg-primary-soft dark:text-primary-300" onClick={() => onChange(Object.fromEntries(def.anatomi.map((o) => [o.value, a[o.value] ?? "NORMAL"])), j.anomali_catatan ?? null)}>
          Tandai sisanya normal
        </button>
      </legend>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {def.anatomi.map((o) => (
          <label key={o.value} className="flex items-center justify-between gap-2 text-sm">
            <span className={a[o.value] === "KELAINAN" ? "font-semibold text-danger" : ""}>{o.label}</span>
            <Select
              className="w-40"
              aria-label={o.label}
              value={a[o.value] ?? ""}
              placeholder="—"
              options={def.status_anatomi}
              onChange={(e) => {
                const n = { ...a };
                if (e.target.value) n[o.value] = e.target.value;
                else delete n[o.value];
                onChange(n, j.anomali_catatan ?? null);
              }}
            />
          </label>
        ))}
      </div>
      <Field label="Catatan anatomi / kelainan" className="mt-3">
        <Input maxLength={500} value={j.anomali_catatan ?? ""} onChange={(e) => onChange(a, e.target.value || null)} />
      </Field>
    </fieldset>
  );
}

// -----------------------------------------------------------------------------
// Ginekologi
// -----------------------------------------------------------------------------
function FormGinekologi({ d, set, def, galat }: { d: DetailGinekologi; set: (f: (p: DetailGinekologi) => DetailGinekologi) => void; def: UsgDefinisi; galat: Galat }) {
  const u = d.uterus ?? {};
  const setUt = (patch: Partial<NonNullable<DetailGinekologi["uterus"]>>) => set((p) => ({ ...p, uterus: { ...(p.uterus ?? {}), ...patch } }));
  const setOv = (sisi: "ovarium_kanan" | "ovarium_kiri", patch: Partial<Ovarium>) => set((p) => ({ ...p, [sisi]: { ...(p[sisi] ?? {}), ...patch } }));
  return (
    <div className="space-y-5">
      <FormSection title="Status">
        <div className="flex flex-wrap gap-4">
          <Checkbox checked={Boolean(d.menopause)} onChange={(e) => set((p) => ({ ...p, menopause: e.target.checked }))} label="Pascamenopause" />
          {d.menopause && <Checkbox checked={Boolean(d.perdarahan_pascamenopause)} onChange={(e) => set((p) => ({ ...p, perdarahan_pascamenopause: e.target.checked }))} label="Perdarahan pascamenopause" />}
        </div>
      </FormSection>
      <FormSection title="Uterus">
        <FormGrid cols={4}>
          <Pilih label="Posisi" value={u.posisi} onChange={(v) => setUt({ posisi: v })} options={def.posisi_uterus} />
          <Angka label="Panjang" satuan="mm" value={u.panjang_mm} onChange={(v) => setUt({ panjang_mm: v })} error={galat("detail.uterus.panjang_mm")} />
          <Angka label="Lebar" satuan="mm" value={u.lebar_mm} onChange={(v) => setUt({ lebar_mm: v })} error={galat("detail.uterus.lebar_mm")} />
          <Angka label="Anteroposterior" satuan="mm" value={u.ap_mm} onChange={(v) => setUt({ ap_mm: v })} error={galat("detail.uterus.ap_mm")} />
          <Pilih label="Miometrium" value={u.miometrium} onChange={(v) => setUt({ miometrium: v })} options={def.miometrium} />
          <Angka label="Tebal endometrium" satuan="mm" value={u.endometrium_mm} onChange={(v) => setUt({ endometrium_mm: v })} hint={d.menopause ? "Pascamenopause > 4 mm perlu evaluasi" : undefined} error={galat("detail.uterus.endometrium_mm")} />
          <Pilih label="Pola endometrium" value={u.endometrium_pola} onChange={(v) => setUt({ endometrium_pola: v })} options={def.pola_endometrium} />
          <Pilih label="AKDR / IUD" value={u.iud} onChange={(v) => setUt({ iud: v })} options={def.iud} />
        </FormGrid>
        {(u.miometrium === "MIOMA" || (u.mioma?.length ?? 0) > 0) && (
          <div className="mt-3 space-y-2">
            {(u.mioma ?? []).map((m, i) => (
              <div key={i} className="grid grid-cols-[1fr_140px_auto] items-end gap-2">
                <Field label={`Mioma ${i + 1} — lokasi`}><Input maxLength={60} value={m.lokasi ?? ""} onChange={(e) => setUt({ mioma: (u.mioma ?? []).map((x, k) => (k === i ? { ...x, lokasi: e.target.value } : x)) })} placeholder="intramural fundus, subserosa…" /></Field>
                <Angka label="Ukuran" satuan="mm" value={m.ukuran_mm} onChange={(v) => setUt({ mioma: (u.mioma ?? []).map((x, k) => (k === i ? { ...x, ukuran_mm: v } : x)) })} />
                <Button size="sm" variant="danger-ghost" icon={<Trash2 />} aria-label={`Hapus mioma ${i + 1}`} onClick={() => setUt({ mioma: (u.mioma ?? []).filter((_, k) => k !== i) })} />
              </div>
            ))}
            {(u.mioma?.length ?? 0) < 10 && <Button size="xs" variant="outline" icon={<Plus />} onClick={() => setUt({ mioma: [...(u.mioma ?? []), {}] })}>Tambah mioma</Button>}
          </div>
        )}
      </FormSection>
      <div className="grid gap-5 md:grid-cols-2">
        {(["ovarium_kanan", "ovarium_kiri"] as const).map((s) => {
          const o = d[s] ?? {};
          const tampak = o.tervisualisasi !== false;
          return (
            <FormSection key={s} title={s === "ovarium_kanan" ? "Ovarium kanan" : "Ovarium kiri"}>
              <Checkbox checked={tampak} onChange={(e) => setOv(s, { tervisualisasi: e.target.checked })} label="Tervisualisasi" />
              {tampak && (
                <FormGrid cols={3} className="mt-2">
                  <Angka label="Panjang" satuan="mm" value={o.panjang_mm} onChange={(v) => setOv(s, { panjang_mm: v })} />
                  <Angka label="Lebar" satuan="mm" value={o.lebar_mm} onChange={(v) => setOv(s, { lebar_mm: v })} />
                  <Angka label="AP" satuan="mm" value={o.ap_mm} onChange={(v) => setOv(s, { ap_mm: v })} />
                  <Angka label="Folikel antral" bulat value={o.folikel} onChange={(v) => setOv(s, { folikel: v })} hint="≥ 20 = PCOM" />
                  <Pilih label="Lesi" value={o.lesi} onChange={(v) => setOv(s, { lesi: v })} options={def.lesi_ovarium} />
                  {o.lesi && o.lesi !== "TIDAK_ADA" && <Angka label="Ukuran lesi" satuan="mm" value={o.lesi_ukuran_mm} onChange={(v) => setOv(s, { lesi_ukuran_mm: v })} />}
                  {o.lesi && o.lesi !== "TIDAK_ADA" && (
                    <Field label="Kategori O-RADS US" className="col-span-3">
                      <Select value={o.orads !== null && o.orads !== undefined ? String(o.orads) : ""} placeholder="—" options={def.orads} onChange={(e) => setOv(s, { orads: e.target.value === "" ? null : Number(e.target.value) })} />
                    </Field>
                  )}
                  <Field label="Catatan" className="col-span-3"><Input maxLength={300} value={o.catatan ?? ""} onChange={(e) => setOv(s, { catatan: e.target.value || null })} /></Field>
                </FormGrid>
              )}
            </FormSection>
          );
        })}
      </div>
      <FormSection title="Kavum Douglas">
        <FormGrid cols={4}>
          <Pilih label="Cairan bebas" value={d.cairan_bebas} onChange={(v) => set((p) => ({ ...p, cairan_bebas: v }))} options={def.cairan_bebas} />
        </FormGrid>
      </FormSection>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Abdomen
// -----------------------------------------------------------------------------
/** Ukuran yang relevan per organ. */
const UKUR_ORGAN: Record<string, { ukuran?: string; dinding?: boolean; tiga?: boolean; residu?: boolean; hn?: boolean; batu?: boolean }> = {
  HEPAR: { ukuran: "Ukuran (MCL)" },
  KANDUNG_EMPEDU: { dinding: true, batu: true },
  SALURAN_EMPEDU: { ukuran: "Diameter CBD" },
  PANKREAS: {},
  LIEN: { ukuran: "Panjang" },
  GINJAL_KANAN: { ukuran: "Panjang", hn: true, batu: true },
  GINJAL_KIRI: { ukuran: "Panjang", hn: true, batu: true },
  VESIKA_URINARIA: { dinding: true, residu: true, batu: true },
  PROSTAT: { tiga: true },
  UTERUS_ADNEKSA: {},
  AORTA: { ukuran: "Diameter" },
  CAIRAN_BEBAS: {},
};

function FormAbdomen({ d, set, def, jenisKelamin, galat }: { d: DetailAbdomen; set: (f: (p: DetailAbdomen) => DetailAbdomen) => void; def: UsgDefinisi; jenisKelamin: "L" | "P" | null; galat: Galat }) {
  const organ = useMemo(() => def.organ.filter((o) => !(o.value === "PROSTAT" && jenisKelamin === "P") && !(o.value === "UTERUS_ADNEKSA" && jenisKelamin === "L")), [def.organ, jenisKelamin]);
  const setO = (k: string, patch: Partial<Organ>) => set((p) => ({ ...p, organ: { ...p.organ, [k]: { ...(p.organ[k] ?? {}), ...patch } } }));
  return (
    <FormSection title="Organ abdomen">
      <Button size="xs" variant="ghost" icon={<CheckCheck />} onClick={() => set((p) => ({ ...p, organ: Object.fromEntries(organ.map((o) => [o.value, { ...(p.organ[o.value] ?? {}), status: p.organ[o.value]?.status ?? (o.value === "CAIRAN_BEBAS" ? "NORMAL" : "NORMAL") }])) }))}>
        Tandai yang belum diisi normal
      </Button>
      <div className="mt-2 divide-y divide-border rounded-xl border border-border">
        {organ.map((o) => {
          const x = d.organ[o.value] ?? {};
          const u = UKUR_ORGAN[o.value] ?? {};
          const g = (f: string) => galat(`detail.organ.${o.value}.${f}`);
          return (
            <div key={o.value} className="grid gap-2 p-3 md:grid-cols-[160px_170px_minmax(0,1fr)] md:items-start">
              <p className={`pt-2 text-sm font-semibold ${x.status === "ABNORMAL" ? "text-danger" : ""}`}>{o.label}</p>
              <Select aria-label={`Status ${o.label}`} value={x.status ?? ""} placeholder="—" options={def.status_organ} onChange={(e) => setO(o.value, { status: e.target.value || null })} />
              <div className="grid gap-2 sm:grid-cols-3">
                {u.ukuran && <Angka label={u.ukuran} satuan="mm" value={x.ukuran_mm} onChange={(v) => setO(o.value, { ukuran_mm: v })} error={g("ukuran_mm")} />}
                {u.dinding && <Angka label="Tebal dinding" satuan="mm" value={x.dinding_mm} onChange={(v) => setO(o.value, { dinding_mm: v })} error={g("dinding_mm")} />}
                {u.tiga && (
                  <>
                    <Angka label="Panjang" satuan="mm" value={x.panjang_mm} onChange={(v) => setO(o.value, { panjang_mm: v })} />
                    <Angka label="Lebar" satuan="mm" value={x.lebar_mm} onChange={(v) => setO(o.value, { lebar_mm: v })} />
                    <Angka label="AP" satuan="mm" value={x.ap_mm} onChange={(v) => setO(o.value, { ap_mm: v })} />
                  </>
                )}
                {u.residu && <Angka label="Residu urin" satuan="mL" bulat value={x.residu_ml} onChange={(v) => setO(o.value, { residu_ml: v })} error={g("residu_ml")} />}
                {u.hn && <Pilih label="Hidronefrosis" value={x.hidronefrosis} onChange={(v) => setO(o.value, { hidronefrosis: v })} options={def.hidronefrosis} />}
                {u.batu && <Field label="Batu"><div className="flex h-10 items-center"><Checkbox checked={Boolean(x.batu)} onChange={(e) => setO(o.value, { batu: e.target.checked })} label="Ada batu" /></div></Field>}
                <Field label="Catatan" className={u.tiga ? "sm:col-span-3" : ""}><Input maxLength={300} value={x.catatan ?? ""} onChange={(e) => setO(o.value, { catatan: e.target.value || null })} /></Field>
              </div>
            </div>
          );
        })}
      </div>
    </FormSection>
  );
}
