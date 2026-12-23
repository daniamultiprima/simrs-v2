"use client";

/**
 * FORMULIR REHABILITASI MEDIK:
 *  - ProgramForm  : asesmen awal SpKFR & program terapi (buat / ubah)
 *  - SesiForm     : pencatatan sesi terapi oleh terapis (+ tagihan)
 *  - EvaluasiForm : evaluasi ulang dokter setiap N sesi
 *  - JadwalForm   : jadwal sesi berulang per hari dalam seminggu
 */
import { useState } from "react";
import { toast } from "sonner";
import { Plus, Save, Trash2 } from "lucide-react";
import { ApiError } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { toInputDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { Modal } from "@/components/ui/modal";
import { Alert } from "@/components/ui/feedback";
import { cn } from "@/lib/cn";
import { CAPAIAN, HARI, JENIS_TERAPI, KEPUTUSAN, RESPON, useKfrAction, type ItemTerapi, type JenisTerapi, type Program, type SesiInput } from "./api";

type Err = Record<string, string>;
const errDari = (e: unknown): Err => (e instanceof ApiError && e.fields ? (e.fields as Err) : {});
/** Nilai AngkaInput: number, "" (kosong), atau NaN (teks tidak valid). */
type Num = number | "";
/** Pesan galat bilangan bulat dalam rentang; `wajib` → kosong ditolak. */
const cekBulat = (v: Num | null | undefined, min: number, max: number, wajib = false): string | undefined =>
  v === "" || v == null ? (wajib ? "Wajib diisi" : undefined) : Number.isInteger(v) && v >= min && v <= max ? undefined : `Bilangan bulat ${min}–${max}`;

/** Editor daftar program terapi (jenis + modalitas + dosis + layanan default). */
function ItemTerapiEditor({ items, onChange, error }: { items: ItemTerapi[]; onChange: (v: ItemTerapi[]) => void; error?: string }) {
  const set = (i: number, patch: Partial<ItemTerapi>) => onChange(items.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  return (
    <div className="space-y-2">
      {items.map((it, i) => (
        <div key={i} className="grid gap-2 rounded-xl border border-border p-3 md:grid-cols-[160px_1fr_160px_1fr_auto]">
          <Select value={it.jenis} onChange={(e) => set(i, { jenis: e.target.value as JenisTerapi })} options={JENIS_TERAPI} aria-label="Jenis terapi" />
          <Input value={it.modalitas} onChange={(e) => set(i, { modalitas: e.target.value })} placeholder="Modalitas / latihan (mis. TENS, US, latihan penguatan)" maxLength={150} />
          <Input value={it.dosis ?? ""} onChange={(e) => set(i, { dosis: e.target.value || null })} placeholder="Dosis (mis. 15 mnt)" maxLength={150} />
          <Combobox<number> endpoint="/rehab-medik/layanan" value={it.layanan_id ?? null} initialLabel={it.layanan_nama ?? undefined} onChange={(v) => set(i, { layanan_id: v })} placeholder="Layanan tarif (opsional)" />
          <Button variant="ghost" size="sm" icon={<Trash2 />} onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label="Hapus baris" />
        </div>
      ))}
      <Button variant="outline" size="sm" icon={<Plus />} onClick={() => onChange([...items, { jenis: "FISIOTERAPI", modalitas: "", dosis: null, layanan_id: null }])}>
        Tambah program
      </Button>
      {error && <p className="text-xs font-medium text-danger">{error}</p>}
    </div>
  );
}

type ProgramDraft = {
  dokter_id: number | null;
  anamnesis: string;
  pemeriksaan_fisik: string;
  icd10_kode: string | null;
  diagnosis_medis: string;
  diagnosis_fungsi: string;
  keterbatasan_aktivitas: string;
  hambatan_partisipasi: string;
  faktor_lingkungan: string;
  pemeriksaan_penunjang: string;
  tujuan_jangka_pendek: string;
  tujuan_jangka_panjang: string;
  program_terapi: ItemTerapi[];
  tata_laksana_icd9: string;
  frekuensi_per_minggu: Num;
  jumlah_sesi_rencana: Num;
  evaluasi_tiap_sesi: Num;
  edukasi: string;
  perhatian: string;
  suspek_pak: boolean;
};

function draftDari(p?: Program | null): ProgramDraft {
  return {
    dokter_id: p?.dokter_id ?? null,
    anamnesis: p?.anamnesis ?? "",
    pemeriksaan_fisik: p?.pemeriksaan_fisik ?? "",
    icd10_kode: p?.icd10_kode ?? null,
    diagnosis_medis: p?.diagnosis_medis ?? "",
    diagnosis_fungsi: p?.diagnosis_fungsi ?? "",
    keterbatasan_aktivitas: p?.keterbatasan_aktivitas ?? "",
    hambatan_partisipasi: p?.hambatan_partisipasi ?? "",
    faktor_lingkungan: p?.faktor_lingkungan ?? "",
    pemeriksaan_penunjang: p?.pemeriksaan_penunjang ?? "",
    tujuan_jangka_pendek: p?.tujuan_jangka_pendek ?? "",
    tujuan_jangka_panjang: p?.tujuan_jangka_panjang ?? "",
    program_terapi: p?.program_terapi?.length ? p.program_terapi : [{ jenis: "FISIOTERAPI", modalitas: "", dosis: null, layanan_id: null }],
    tata_laksana_icd9: p?.tata_laksana_icd9 ?? "",
    frekuensi_per_minggu: p?.frekuensi_per_minggu ?? 2,
    jumlah_sesi_rencana: p?.jumlah_sesi_rencana ?? 8,
    evaluasi_tiap_sesi: p?.evaluasi_tiap_sesi ?? 8,
    edukasi: p?.edukasi ?? "",
    perhatian: p?.perhatian ?? "",
    suspek_pak: Boolean(p?.suspek_pak),
  };
}

/** Asesmen awal KFR → program baru (kunjunganId) atau ubah program (program). */
export function ProgramForm({ open, onOpenChange, kunjunganId, program, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; kunjunganId?: number; program?: Program | null; onSaved?: (p: Program) => void }) {
  return open ? <ProgramFormInner key={program?.id ?? "baru"} onOpenChange={onOpenChange} kunjunganId={kunjunganId} program={program} onSaved={onSaved} /> : null;
}

function ProgramFormInner({ onOpenChange, kunjunganId, program, onSaved }: { onOpenChange: (o: boolean) => void; kunjunganId?: number; program?: Program | null; onSaved?: (p: Program) => void }) {
  const [f, setF] = useState<ProgramDraft>(() => draftDari(program));
  const [err, setErr] = useState<Err>({});
  const action = useKfrAction();
  const set = (patch: Partial<ProgramDraft>) => setF((x) => ({ ...x, ...patch }));
  const txt = (k: keyof ProgramDraft, label: string, opts: { required?: boolean; rows?: number; hint?: string } = {}) => (
    <Field label={label} required={opts.required} error={err[k]} hint={opts.hint}>
      <Textarea rows={opts.rows ?? 2} value={String(f[k] ?? "")} onChange={(e) => set({ [k]: e.target.value } as Partial<ProgramDraft>)} invalid={!!err[k]} />
    </Field>
  );

  const submit = async () => {
    const e: Err = {};
    if (!f.diagnosis_fungsi.trim()) e.diagnosis_fungsi = "Diagnosis fungsi wajib diisi";
    if (!f.tujuan_jangka_pendek.trim()) e.tujuan_jangka_pendek = "Tujuan jangka pendek wajib diisi";
    if (!f.program_terapi.length || f.program_terapi.some((x) => !x.modalitas.trim())) e.program_terapi = "Lengkapi modalitas setiap program terapi";
    for (const [k, min, max] of [["frekuensi_per_minggu", 1, 14], ["jumlah_sesi_rencana", 1, 200], ["evaluasi_tiap_sesi", 0, 100]] as const) {
      const pesan = cekBulat(f[k], min, max, true);
      if (pesan) e[k] = pesan;
    }
    setErr(e);
    if (Object.keys(e).length) return;
    const body = { ...f, tata_laksana_icd9: f.tata_laksana_icd9.trim() || null, ...(program ? {} : { kunjungan_id: kunjunganId }) };
    try {
      const p = await action.mutateAsync(program ? { method: "patch", path: `/rehab-medik/program/${program.id}`, body } : { path: "/rehab-medik/program", body });
      toast.success(program ? "Program diperbarui" : `Program ${p.no_program} dibuat`);
      onSaved?.(p);
      onOpenChange(false);
    } catch (x) {
      setErr(errDari(x));
      toastGagal(x);
    }
  };

  return (
    <Modal
      onSubmit={submit}
      open
      onOpenChange={onOpenChange}
      size="xl"
      title={program ? `Ubah program ${program.no_program}` : "Asesmen awal Kedokteran Fisik & Rehabilitasi"}
      description="Diagnosis fungsi mengacu kerangka ICF (fungsi & struktur tubuh, aktivitas, partisipasi, lingkungan)."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" icon={<Save />} loading={action.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <FormSection title="Asesmen">
          <FormGrid>
            <Field label="Dokter SpKFR">
              <Combobox<number> endpoint="/master/nakes/options" params={{ profesi: ["DOKTER", "DOKTER_SPESIALIS"] }} value={f.dokter_id} onChange={(v) => set({ dokter_id: v })} placeholder="Default: dokter login / DPJP kunjungan" />
            </Field>
            <Field label="Diagnosis medis (ICD-10)" error={err.icd10_kode}>
              <Combobox<string> endpoint="/lookup/icd10" minChars={2} value={f.icd10_kode} initialLabel={f.icd10_kode ?? undefined} onChange={(v) => set({ icd10_kode: v ? String(v) : null })} placeholder="Cari kode / nama" />
            </Field>
          </FormGrid>
          <Field label="Uraian diagnosis medis">
            <Input value={f.diagnosis_medis} onChange={(e) => set({ diagnosis_medis: e.target.value })} maxLength={255} />
          </Field>
          {txt("anamnesis", "Anamnesis")}
          {txt("pemeriksaan_fisik", "Pemeriksaan fisik & uji fungsi", { hint: "ROM, MMT, keseimbangan, skala Barthel/FIM, dsb." })}
          {txt("pemeriksaan_penunjang", "Pemeriksaan penunjang")}
        </FormSection>
        <FormSection title="Diagnosis fungsi (ICF)">
          {txt("diagnosis_fungsi", "Gangguan fungsi / struktur tubuh", { required: true })}
          <FormGrid>
            {txt("keterbatasan_aktivitas", "Keterbatasan aktivitas")}
            {txt("hambatan_partisipasi", "Hambatan partisipasi")}
          </FormGrid>
          {txt("faktor_lingkungan", "Faktor lingkungan / personal")}
        </FormSection>
        <FormSection title="Tujuan & program terapi">
          <FormGrid>
            {txt("tujuan_jangka_pendek", "Tujuan jangka pendek", { required: true })}
            {txt("tujuan_jangka_panjang", "Tujuan jangka panjang")}
          </FormGrid>
          <ItemTerapiEditor items={f.program_terapi} onChange={(v) => set({ program_terapi: v })} error={err.program_terapi} />
          <FormGrid cols={4}>
            <Field label="Frekuensi / minggu" error={err.frekuensi_per_minggu}>
              <AngkaInput bulat value={f.frekuensi_per_minggu} onChange={(v) => set({ frekuensi_per_minggu: v })} invalid={!!err.frekuensi_per_minggu} />
            </Field>
            <Field label="Jumlah sesi rencana" error={err.jumlah_sesi_rencana}>
              <AngkaInput bulat value={f.jumlah_sesi_rencana} onChange={(v) => set({ jumlah_sesi_rencana: v })} invalid={!!err.jumlah_sesi_rencana} />
            </Field>
            <Field label="Evaluasi ulang tiap (sesi)" hint="0 = tidak diwajibkan" error={err.evaluasi_tiap_sesi}>
              <AngkaInput bulat value={f.evaluasi_tiap_sesi} onChange={(v) => set({ evaluasi_tiap_sesi: v })} invalid={!!err.evaluasi_tiap_sesi} />
            </Field>
            <Field label="Tata laksana (ICD-9-CM)" error={err.tata_laksana_icd9} hint="Pisahkan koma, mis. 93.39, 93.11">
              <Input value={f.tata_laksana_icd9} onChange={(e) => set({ tata_laksana_icd9: e.target.value })} maxLength={100} />
            </Field>
          </FormGrid>
          {txt("perhatian", "Kewaspadaan / kontraindikasi")}
          {txt("edukasi", "Edukasi & program di rumah")}
          <Checkbox checked={f.suspek_pak} onChange={(e) => set({ suspek_pak: e.target.checked })} label="Suspek penyakit akibat kerja" />
        </FormSection>
      </div>
    </Modal>
  );
}

// =============================================================================
// SESI
// =============================================================================
export function SesiForm({ program, sesiId, kunjunganId, kunjunganLabel, onClose }: { program: Program; sesiId: number | null; kunjunganId?: number | null; kunjunganLabel?: string; onClose: () => void }) {
  const [f, setF] = useState<SesiInput>({
    kunjungan_id: kunjunganId ?? null,
    terapis_id: null,
    layanan_id: program.program_terapi.find((t) => t.layanan_id)?.layanan_id ?? null,
    tindakan: program.program_terapi.map((t) => ({ jenis: t.jenis, modalitas: t.modalitas, durasi_menit: null })),
    durasi_menit: null,
    skala_nyeri: "NRS",
    nyeri_sebelum: null,
    nyeri_sesudah: null,
    respon: null,
    catatan: null,
  });
  const [err, setErr] = useState<Err>({});
  const action = useKfrAction();
  const set = (patch: Partial<SesiInput>) => setF((x) => ({ ...x, ...patch }));
  /** AngkaInput → body: "" → null; NaN tetap (ditolak validasi di bawah, tidak terkirim). */
  const angka = (v: Num) => (v === "" ? null : v);

  const submit = async () => {
    const e: Err = {};
    if (!f.kunjungan_id) e.kunjungan_id = "Pilih kunjungan pelayanan (tagihan sesi masuk ke kunjungan ini)";
    if (!f.tindakan.length) e.tindakan = "Minimal satu tindakan/modalitas";
    else if (f.tindakan.some((t) => cekBulat(t.durasi_menit, 1, 480))) e.tindakan = "Durasi tindakan harus bilangan bulat 1–480 menit";
    if (!f.layanan_id) e.layanan_id = "Pilih layanan/tarif sesi terapi (atau atur layanan default di program)";
    const durasi = cekBulat(f.durasi_menit, 1, 480);
    if (durasi) e.durasi_menit = durasi;
    for (const k of ["nyeri_sebelum", "nyeri_sesudah"] as const) {
      const pesan = cekBulat(f[k], 0, 10);
      if (pesan) e[k] = pesan;
    }
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await action.mutateAsync(sesiId ? { path: `/rehab-medik/sesi/${sesiId}/selesai`, body: f } : { path: `/rehab-medik/program/${program.id}/sesi`, body: f });
      toast.success(`Sesi ke-${program.progres.sesi_berikutnya} dicatat`);
      onClose();
    } catch (x) {
      setErr(errDari(x));
      toastGagal(x);
    }
  };

  return (
    <Modal
      onSubmit={submit}
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={`Catat sesi ke-${program.progres.sesi_berikutnya} — ${program.pasien_nama}`}
      description={`${program.no_program} · rencana ${program.jumlah_sesi_rencana} sesi`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" icon={<Save />} loading={action.isPending}>
            Simpan sesi
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {program.progres.evaluasi_jatuh_tempo && <Alert tone="warning">Evaluasi ulang dokter jatuh tempo — sesi baru akan ditolak sampai evaluasi dicatat.</Alert>}
        <FormGrid>
          <Field label="Kunjungan pelayanan" required error={err.kunjungan_id} hint="Kunjungan RJ poli KFR hari ini atau rawat inap yang berjalan">
            <Combobox<number> endpoint={`/rehab-medik/pasien/${program.pasien_id}/kunjungan`} value={f.kunjungan_id} initialLabel={kunjunganLabel} onChange={(v) => set({ kunjungan_id: v })} placeholder="Pilih kunjungan pasien" invalid={!!err.kunjungan_id} />
          </Field>
          <Field label="Terapis" error={err.terapis_id}>
            <Combobox<number> endpoint="/master/nakes/options" params={{ profesi: ["FISIOTERAPIS", "PERAWAT", "LAINNYA"] }} value={f.terapis_id} onChange={(v) => set({ terapis_id: v })} placeholder="Default: pengguna login" />
          </Field>
          <Field label="Layanan / tarif sesi" error={err.layanan_id}>
            <Combobox<number> endpoint="/rehab-medik/layanan" value={f.layanan_id} initialLabel={program.program_terapi.find((t) => t.layanan_id === f.layanan_id)?.layanan_nama ?? undefined} onChange={(v) => set({ layanan_id: v })} placeholder="Pilih layanan" />
          </Field>
          <Field label="Durasi total (menit)" error={err.durasi_menit}>
            <AngkaInput bulat value={f.durasi_menit} onChange={(v) => set({ durasi_menit: angka(v) })} invalid={!!err.durasi_menit} trailing="menit" />
          </Field>
        </FormGrid>
        <div className="space-y-2">
          <p className="text-[13px] font-semibold">Tindakan / modalitas</p>
          {f.tindakan.map((t, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-[150px_1fr_110px_auto]">
              <Select value={t.jenis} options={JENIS_TERAPI} onChange={(e) => set({ tindakan: f.tindakan.map((x, j) => (j === i ? { ...x, jenis: e.target.value as JenisTerapi } : x)) })} aria-label="Jenis" />
              <Input value={t.modalitas} onChange={(e) => set({ tindakan: f.tindakan.map((x, j) => (j === i ? { ...x, modalitas: e.target.value } : x)) })} maxLength={150} />
              <AngkaInput bulat placeholder="menit" aria-label="Durasi (menit)" value={t.durasi_menit} onChange={(v) => set({ tindakan: f.tindakan.map((x, j) => (j === i ? { ...x, durasi_menit: angka(v) } : x)) })} invalid={!!cekBulat(t.durasi_menit, 1, 480)} />
              <Button variant="ghost" size="sm" icon={<Trash2 />} onClick={() => set({ tindakan: f.tindakan.filter((_, j) => j !== i) })} aria-label="Hapus" />
            </div>
          ))}
          <Button variant="outline" size="sm" icon={<Plus />} onClick={() => set({ tindakan: [...f.tindakan, { jenis: "FISIOTERAPI", modalitas: "", durasi_menit: null }] })}>
            Tambah
          </Button>
          {err.tindakan && <p className="text-xs font-medium text-danger">{err.tindakan}</p>}
        </div>
        <FormGrid cols={4}>
          <Field label="Skala nyeri">
            <Select value={f.skala_nyeri} options={[{ value: "NRS", label: "NRS 0–10" }, { value: "VAS", label: "VAS 0–10" }]} onChange={(e) => set({ skala_nyeri: e.target.value as "NRS" | "VAS" })} />
          </Field>
          <Field label="Nyeri sebelum" error={err.nyeri_sebelum}>
            <AngkaInput bulat value={f.nyeri_sebelum} onChange={(v) => set({ nyeri_sebelum: angka(v) })} invalid={!!err.nyeri_sebelum} placeholder="0–10" />
          </Field>
          <Field label="Nyeri sesudah" error={err.nyeri_sesudah}>
            <AngkaInput bulat value={f.nyeri_sesudah} onChange={(v) => set({ nyeri_sesudah: angka(v) })} invalid={!!err.nyeri_sesudah} placeholder="0–10" />
          </Field>
          <Field label="Respon">
            <Select value={f.respon ?? ""} placeholder="-" options={RESPON} onChange={(e) => set({ respon: (e.target.value || null) as SesiInput["respon"] })} />
          </Field>
        </FormGrid>
        <Field label="Catatan (respon pasien, kejadian selama terapi, program rumah)">
          <Textarea rows={3} value={f.catatan ?? ""} onChange={(e) => set({ catatan: e.target.value || null })} />
        </Field>
      </div>
    </Modal>
  );
}

// =============================================================================
// EVALUASI
// =============================================================================
export function EvaluasiForm({ program, onClose }: { program: Program; onClose: () => void }) {
  const [f, setF] = useState({ hasil: "", capaian_tujuan: "SEBAGIAN", keputusan: "LANJUT", tambahan_sesi: "" as Num, catatan: "", program_baru: program.program_terapi });
  const [err, setErr] = useState<Err>({});
  const action = useKfrAction();
  const submit = async () => {
    if (!f.hasil.trim()) return setErr({ hasil: "Hasil evaluasi wajib diisi" });
    const tambahan = cekBulat(f.tambahan_sesi, 0, 100);
    if (tambahan) return setErr({ tambahan_sesi: tambahan });
    try {
      await action.mutateAsync({
        path: `/rehab-medik/program/${program.id}/evaluasi`,
        body: {
          hasil: f.hasil,
          capaian_tujuan: f.capaian_tujuan,
          keputusan: f.keputusan,
          tambahan_sesi: f.tambahan_sesi === "" ? null : f.tambahan_sesi,
          catatan: f.catatan || null,
          program_baru: f.keputusan === "MODIFIKASI" ? f.program_baru : undefined,
        },
      });
      toast.success("Evaluasi dicatat");
      onClose();
    } catch (x) {
      setErr(errDari(x));
      toastGagal(x);
    }
  };
  const tutup = f.keputusan === "SELESAI" || f.keputusan === "RUJUK";
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={`Evaluasi ulang — setelah ${program.progres.selesai} sesi`}
      description={`${program.pasien_nama} · ${program.no_program}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button icon={<Save />} loading={action.isPending} onClick={submit} variant={tutup ? "danger" : undefined}>
            Simpan evaluasi
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Hasil evaluasi (subjektif, uji fungsi ulang)" required error={err.hasil}>
          <Textarea rows={4} value={f.hasil} onChange={(e) => setF({ ...f, hasil: e.target.value })} invalid={!!err.hasil} />
        </Field>
        <FormGrid cols={3}>
          <Field label="Capaian tujuan">
            <Select value={f.capaian_tujuan} options={CAPAIAN} onChange={(e) => setF({ ...f, capaian_tujuan: e.target.value })} />
          </Field>
          <Field label="Keputusan">
            <Select value={f.keputusan} options={KEPUTUSAN} onChange={(e) => setF({ ...f, keputusan: e.target.value })} />
          </Field>
          {!tutup && (
            <Field label="Tambahan sesi" error={err.tambahan_sesi} hint={`Sisa rencana: ${program.progres.sisa}`}>
              <AngkaInput bulat value={f.tambahan_sesi} onChange={(v) => setF({ ...f, tambahan_sesi: v })} invalid={!!err.tambahan_sesi} />
            </Field>
          )}
        </FormGrid>
        {tutup && <Alert tone="warning">Program akan ditutup dan sesi yang masih terjadwal dibatalkan.</Alert>}
        {f.keputusan === "MODIFIKASI" && <ItemTerapiEditor items={f.program_baru} onChange={(v) => setF({ ...f, program_baru: v })} error={err.program_baru} />}
        <Field label="Catatan">
          <Textarea rows={2} value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

// =============================================================================
// JADWAL BERULANG
// =============================================================================
export function JadwalForm({ program, onClose }: { program: Program; onClose: () => void }) {
  const [f, setF] = useState({ tanggal_mulai: toInputDate(), hari: [1, 4] as number[], jumlah: Math.max(1, program.progres.sisa) as Num, jam: "" });
  const action = useKfrAction();
  const jumlahSalah = cekBulat(f.jumlah, 1, 60, true);
  const submit = async () => {
    if (!f.hari.length) return toast.error("Pilih minimal satu hari");
    if (jumlahSalah) return toast.error(`Jumlah sesi: ${jumlahSalah}`);
    try {
      const r = (await action.mutateAsync({ path: `/rehab-medik/program/${program.id}/jadwal`, body: { ...f, jam: f.jam || null } })) as unknown as { dibuat: number; dibatasi: boolean };
      toast.success(`${r.dibuat} sesi dijadwalkan${r.dibatasi ? " (dibatasi sisa sesi rencana)" : ""}`);
      onClose();
    } catch (x) {
      toastGagal(x);
    }
  };
  return (
    <Modal
      onSubmit={submit}
      open
      onOpenChange={(o) => !o && onClose()}
      title="Jadwalkan sesi berulang"
      description={`${program.pasien_nama} · frekuensi rencana ${program.frekuensi_per_minggu}×/minggu`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" loading={action.isPending}>
            Buat jadwal
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid>
          <Field label="Mulai tanggal">
            <Input type="date" value={f.tanggal_mulai} min={toInputDate()} onChange={(e) => setF({ ...f, tanggal_mulai: e.target.value })} />
          </Field>
          <Field label="Jam (opsional)">
            <Input type="time" value={f.jam} onChange={(e) => setF({ ...f, jam: e.target.value })} />
          </Field>
          <Field label="Jumlah sesi" hint={`Sisa sesi rencana: ${program.progres.sisa}`} error={jumlahSalah}>
            <AngkaInput bulat value={f.jumlah} onChange={(v) => setF({ ...f, jumlah: v })} invalid={!!jumlahSalah} />
          </Field>
        </FormGrid>
        <div className="flex flex-wrap gap-1.5">
          {HARI.map((h) => (
            <button
              key={h.value}
              type="button"
              onClick={() => setF({ ...f, hari: f.hari.includes(h.value) ? f.hari.filter((x) => x !== h.value) : [...f.hari, h.value] })}
              className={cn("rounded-lg border px-3 py-1.5 text-sm font-semibold", f.hari.includes(h.value) ? "border-primary-600 bg-primary-soft" : "border-border hover:bg-surface-2")}
            >
              {h.label}
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}
