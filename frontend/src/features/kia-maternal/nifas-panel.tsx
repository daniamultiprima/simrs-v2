"use client";

/**
 * KUNJUNGAN NIFAS KF1–KF4 (RME → KIA & KB, pasien perempuan) — backend /kia-maternal (migrasi 805).
 * Permenkes 21/2021 Ps. 21: KF1 6 jam–2 hari, KF2 3–7 hari, KF3 8–28 hari, KF4 29–42 hari pascasalin.
 * PP 28/2024 Ps. 11: paket nifas termasuk konseling KB.
 *   - Linimasa KF1–KF4 dengan jendela tanggal & status (selesai / berjalan / akan datang / terlewat).
 *   - Form: KF ke- dihitung otomatis dari waktu persalinan; TTV, involusi, lokia, perdarahan (mL), laktasi,
 *     tanda bahaya, KB pascasalin, vitamin A, skrining depresi pascasalin (EPDS).
 * Props: { kunjunganId, pasien, writable }.
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { CalendarCheck, Pencil, Plus, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, tanggalJam, toInputDateTime } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { AngkaInput } from "@/components/ui/standar-input";
import { useConfirm } from "@/components/ui/confirm";
import {
  keAngka,
  kirimAngka,
  labelDari,
  useMaternalDefinisi,
  useMaternalKunjungan,
  useMaternalMutation,
  type JadwalKf,
  type KunjunganNifas,
  type MaternalDefinisi,
  type MaternalKunjungan,
  type NilaiAngka,
  type PasienRingkas,
} from "./api";
import { DaftarPeringatan } from "./anc-panel";
import { KehamilanForm } from "./kehamilan-form";
import { JENDELA_KF, kfKe, peringatanNifas } from "./rules";

const NADA_KF: Record<JadwalKf["status"], "success" | "primary" | "neutral" | "danger"> = { SELESAI: "success", BERJALAN: "primary", AKAN_DATANG: "neutral", TERLEWAT: "danger" };
const LABEL_KF: Record<JadwalKf["status"], string> = { SELESAI: "Selesai", BERJALAN: "Jendela berjalan", AKAN_DATANG: "Akan datang", TERLEWAT: "Terlewat" };
const keInput = (w?: string | null) => (w ? w.slice(0, 16).replace(" ", "T") : "");
const dariInput = (w: string) => (w ? `${w.replace("T", " ")}:00`.slice(0, 19) : "");

export function NifasPanel({ kunjunganId, pasien, writable }: { kunjunganId: number; pasien: PasienRingkas; writable: boolean }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const def = useMaternalDefinisi();
  const q = useMaternalKunjungan(kunjunganId);
  const [form, setForm] = useState<{ nifas: KunjunganNifas | null } | null>(null);
  const [tutup, setTutup] = useState(false);
  const hapus = useMaternalMutation(kunjunganId, (id: number) => api.delete(`/kia-maternal/nifas/${id}`));
  const bolehTulis = writable && can("rme.tulis");

  if (pasien.jenis_kelamin && pasien.jenis_kelamin !== "P") return null;
  if (def.isLoading || q.isLoading) return <Card><Spinner /></Card>;
  if (def.error || q.error || !def.data || !q.data) return <Card><ErrorState message={errorMessage(def.error ?? q.error)} onRetry={() => { void def.refetch(); void q.refetch(); }} /></Card>;
  const d = q.data;
  if (!d.boleh) return null;
  const keh = d.kehamilan?.kehamilan ?? null;
  const nifasInfo = d.kehamilan?.ringkasan.nifas ?? null;
  // Kunjungan nifas: milik kehamilan + yang dicatat di kunjungan ini tanpa tautan kehamilan.
  const daftar = [...(d.kehamilan?.nifas ?? []), ...d.nifas_kunjungan.filter((n) => !n.kehamilan_id)].sort((a, b) => a.waktu.localeCompare(b.waktu));
  const relevan = Boolean(nifasInfo || daftar.length || d.saran_persalinan);

  return (
    <Card>
      <CardHeader
        icon={<CalendarCheck />}
        title="Kunjungan nifas (KF1–KF4)"
        description="KF1 6 jam–2 hari · KF2 3–7 hari · KF3 8–28 hari · KF4 29–42 hari pascasalin (Permenkes 21/2021 Ps. 21)."
        actions={bolehTulis && relevan && <Button size="sm" icon={<Plus />} onClick={() => setForm({ nifas: null })}>Catat kunjungan nifas</Button>}
      />
      {!relevan ? (
        <EmptyState
          title="Belum ada data persalinan"
          description={keh?.status === "AKTIF" ? "Jadwal KF dimulai setelah kehamilan ditutup sebagai persalinan (panel Kehamilan & ANC → Tutup kehamilan)." : "Catat kehamilan & persalinan terlebih dahulu, atau catat kunjungan nifas dengan waktu persalinan."}
          action={bolehTulis && <Button size="sm" variant="outline" onClick={() => setForm({ nifas: null })}>Catat dengan waktu persalinan</Button>}
        />
      ) : (
        <div className="space-y-4">
          {keh?.status === "AKTIF" && d.saran_persalinan && (
            <Alert tone="info">
              Persalinan tercatat {tanggalJam(d.saran_persalinan.waktu_persalinan)} tetapi kehamilan belum ditutup.{" "}
              {bolehTulis && <Button size="xs" variant="outline" onClick={() => setTutup(true)}>Tutup kehamilan sekarang</Button>}
            </Alert>
          )}
          {nifasInfo && (
            <>
              <p className="text-sm">Persalinan: <b>{tanggalJam(nifasInfo.waktu_persalinan)}</b></p>
              <ol className="grid grid-cols-2 gap-1.5 md:grid-cols-4" aria-label="Linimasa KF1–KF4">
                {nifasInfo.jadwal.map((j) => (
                  <li key={j.ke} className={`rounded-lg border p-2 text-xs ${j.status === "SELESAI" ? "border-success/40 bg-success-soft" : j.status === "BERJALAN" ? "border-primary-300" : "border-border"}`}>
                    <p className="font-semibold">KF{j.ke} <span className="font-normal text-muted">({j.label})</span></p>
                    <p className="text-muted">{tanggal(j.mulai)} – {tanggal(j.akhir)}</p>
                    <Badge tone={NADA_KF[j.status]} className="mt-1">{LABEL_KF[j.status]}</Badge>
                    {j.kunjungan.length > 0 && <p className="mt-1">{j.kunjungan.map((k) => tanggalJam(k.waktu)).join(", ")}</p>}
                  </li>
                ))}
              </ol>
            </>
          )}
          {daftar.length ? (
            <ul className="space-y-2">
              {daftar.map((n) => (
                <li key={n.id} className="rounded-xl border border-border p-3 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <p className="font-semibold">KF{n.ke} · hari ke-{n.hari_pascasalin} · {tanggalJam(n.waktu)}{n.pemeriksa_nama ? ` · ${n.pemeriksa_nama}` : ""}</p>
                      <p className="text-muted">
                        {[
                          n.td_sistolik !== null && `TD ${n.td_sistolik}/${n.td_diastolik}`,
                          n.nadi !== null && `N ${n.nadi}`,
                          n.suhu !== null && `S ${n.suhu} °C`,
                          n.tfu && `TFU ${n.tfu}`,
                          n.lokia && `Lokia ${labelDari(def.data.lokia, n.lokia).split(" (")[0].toLowerCase()}${n.lokia_berbau ? " (berbau)" : ""}`,
                          n.perdarahan ? `Perdarahan${n.perdarahan_ml !== null ? ` ${n.perdarahan_ml} mL` : ""}` : null,
                          n.laktasi && labelDari(def.data.laktasi, n.laktasi),
                          n.kb_metode && `KB: ${labelDari(def.data.kb_metode, n.kb_metode)}`,
                          n.vit_a ? "Vit. A" : null,
                          n.epds_skor !== null && `EPDS ${n.epds_skor}`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      {n.tanda_bahaya.length > 0 && <p className="text-danger">Tanda bahaya: {n.tanda_bahaya.map((t) => labelDari(def.data.tanda_bahaya_nifas, t)).join("; ")}</p>}
                      <div className="flex flex-wrap gap-1">
                        {n.peringatan.map((p) => <Badge key={p.kode} tone={p.tingkat}>{p.pesan.split(" — ")[0]}</Badge>)}
                        {n.rujukan ? <Badge tone="warning">Dirujuk</Badge> : null}
                      </div>
                    </div>
                    {bolehTulis && n.kunjungan_id === kunjunganId && (
                      <div className="flex shrink-0 gap-1">
                        <Button size="xs" variant="ghost" icon={<Pencil />} aria-label={`Ubah KF${n.ke}`} onClick={() => setForm({ nifas: n })} />
                        <Button
                          size="xs"
                          variant="danger-ghost"
                          icon={<Trash2 />}
                          aria-label={`Hapus KF${n.ke}`}
                          onClick={async () => {
                            if (!(await confirm({ title: `Hapus kunjungan nifas KF${n.ke}?`, tone: "danger", confirmText: "Hapus" }))) return;
                            await hapus.mutateAsync(n.id).then(() => toast.success("Kunjungan nifas dihapus")).catch((e) => toastGagal(e));
                          }}
                        />
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Belum ada kunjungan nifas tercatat.</p>
          )}
        </div>
      )}
      {form && <NifasForm kid={kunjunganId} d={d} def={def.data} nifas={form.nifas} onClose={() => setForm(null)} />}
      {tutup && keh && <KehamilanForm kid={kunjunganId} def={def.data} pasien={pasien} keh={keh} saran={d.saran_persalinan} tutup onClose={() => setTutup(false)} />}
    </Card>
  );
}

type FormNifas = {
  waktu: string;
  waktu_persalinan: string;
  pemeriksa_id: number | null;
  td_sistolik: NilaiAngka;
  td_diastolik: NilaiAngka;
  nadi: NilaiAngka;
  suhu: NilaiAngka;
  tfu: string;
  involusi: string;
  kontraksi: string;
  lokia: string;
  lokia_berbau: boolean;
  perdarahan: boolean;
  perdarahan_ml: NilaiAngka;
  laktasi: string;
  masalah_payudara: string;
  tanda_bahaya: string[];
  kb_konseling: boolean;
  kb_metode: string;
  vit_a: boolean;
  epds_skor: NilaiAngka;
  epds_menyakiti_diri: boolean;
  tatalaksana: string;
  rujukan: boolean;
  catatan: string;
};
const BATAS: Partial<Record<keyof FormNifas, [number, number]>> = { td_sistolik: [50, 300], td_diastolik: [20, 200], nadi: [20, 250], suhu: [30, 45], perdarahan_ml: [0, 5000], epds_skor: [0, 30] };
const nilai = (v: NilaiAngka) => (v === "" || Number.isNaN(v) ? null : v);

function NifasForm({ kid, d, def, nifas, onClose }: { kid: number; d: MaternalKunjungan; def: MaternalDefinisi; nifas: KunjunganNifas | null; onClose: () => void }) {
  const keh = d.kehamilan?.kehamilan ?? null;
  const wpBawaan = nifas?.waktu_persalinan ?? d.kehamilan?.ringkasan.nifas?.waktu_persalinan ?? d.saran_persalinan?.waktu_persalinan ?? "";
  const [f, setF] = useState<FormNifas>(() => ({
    waktu: nifas ? keInput(nifas.waktu) : toInputDateTime(),
    waktu_persalinan: keInput(wpBawaan),
    pemeriksa_id: nifas?.pemeriksa_id ?? null,
    td_sistolik: keAngka(nifas?.td_sistolik),
    td_diastolik: keAngka(nifas?.td_diastolik),
    nadi: keAngka(nifas?.nadi),
    suhu: keAngka(nifas?.suhu),
    tfu: nifas?.tfu ?? "",
    involusi: nifas?.involusi ?? "",
    kontraksi: nifas?.kontraksi ?? "",
    lokia: nifas?.lokia ?? "",
    lokia_berbau: Boolean(nifas?.lokia_berbau),
    perdarahan: Boolean(nifas?.perdarahan),
    perdarahan_ml: keAngka(nifas?.perdarahan_ml),
    laktasi: nifas?.laktasi ?? "",
    masalah_payudara: nifas?.masalah_payudara ?? "",
    tanda_bahaya: nifas?.tanda_bahaya ?? [],
    kb_konseling: Boolean(nifas?.kb_konseling),
    kb_metode: nifas?.kb_metode ?? "",
    vit_a: Boolean(nifas?.vit_a),
    epds_skor: keAngka(nifas?.epds_skor),
    epds_menyakiti_diri: Boolean(nifas?.epds_menyakiti_diri),
    tatalaksana: nifas?.tatalaksana ?? "",
    rujukan: Boolean(nifas?.rujukan),
    catatan: nifas?.catatan ?? "",
  }));
  const set = <K extends keyof FormNifas>(k: K, v: FormNifas[K]) => setF((p) => ({ ...p, [k]: v }));
  const [coba, setCoba] = useState(false);
  const [errServer, setErrServer] = useState<Record<string, string>>({});
  const [dibuka] = useState(() => Date.now());
  const kf = kfKe(f.waktu_persalinan, f.waktu);
  const peringatan = peringatanNifas({ td_sistolik: nilai(f.td_sistolik), td_diastolik: nilai(f.td_diastolik), suhu: nilai(f.suhu), nadi: nilai(f.nadi), perdarahan_ml: nilai(f.perdarahan_ml), epds_skor: nilai(f.epds_skor), epds_menyakiti_diri: f.epds_menyakiti_diri });

  const err = useMemo(() => {
    const e: Record<string, string | undefined> = {};
    if (!f.waktu) e.waktu = "Wajib diisi";
    else if (new Date(f.waktu).getTime() > dibuka + 10 * 60_000) e.waktu = "Tidak boleh melebihi waktu sekarang";
    if (!f.waktu_persalinan) e.waktu_persalinan = "Waktu persalinan wajib diisi";
    if (!e.waktu && !e.waktu_persalinan && kf.galat) e.waktu = kf.galat;
    for (const [k, [min, maks]] of Object.entries(BATAS) as [keyof FormNifas, [number, number]][]) {
      const v = f[k] as NilaiAngka;
      if (v !== "" && (Number.isNaN(v) || v < min || v > maks)) e[k] = `${min}–${maks}`;
    }
    if (!e.td_sistolik && !e.td_diastolik) {
      if ((f.td_sistolik === "") !== (f.td_diastolik === "")) e[f.td_sistolik === "" ? "td_sistolik" : "td_diastolik"] = "Isi sistolik dan diastolik";
      else if (f.td_sistolik !== "" && f.td_diastolik !== "" && f.td_diastolik >= f.td_sistolik) e.td_diastolik = "Harus < sistolik";
    }
    if (f.perdarahan_ml !== "" && !f.perdarahan) e.perdarahan = "Centang perdarahan bila volume diisi";
    return Object.fromEntries(Object.entries(e).filter(([, v]) => v)) as Record<string, string>;
  }, [f, kf.galat, dibuka]);
  const galat = (k: string) => (coba ? err[k] : undefined) ?? errServer[k];

  const simpan = useMaternalMutation(kid, () => {
    const body = {
      kehamilan_id: nifas?.kehamilan_id ?? (keh && keh.status === "SELESAI" ? keh.id : null),
      waktu: dariInput(f.waktu),
      waktu_persalinan: f.waktu_persalinan ? dariInput(f.waktu_persalinan) : null,
      pemeriksa_id: f.pemeriksa_id,
      td_sistolik: kirimAngka(f.td_sistolik),
      td_diastolik: kirimAngka(f.td_diastolik),
      nadi: kirimAngka(f.nadi),
      suhu: kirimAngka(f.suhu),
      tfu: f.tfu.trim() || null,
      involusi: f.involusi || null,
      kontraksi: f.kontraksi || null,
      lokia: f.lokia || null,
      lokia_berbau: f.lokia_berbau,
      perdarahan: f.perdarahan,
      perdarahan_ml: f.perdarahan ? kirimAngka(f.perdarahan_ml) : null,
      laktasi: f.laktasi || null,
      masalah_payudara: f.masalah_payudara.trim() || null,
      tanda_bahaya: f.tanda_bahaya,
      kb_konseling: f.kb_konseling,
      kb_metode: f.kb_metode || null,
      vit_a: f.vit_a,
      epds_skor: kirimAngka(f.epds_skor),
      epds_menyakiti_diri: f.epds_menyakiti_diri,
      tatalaksana: f.tatalaksana.trim() || null,
      rujukan: f.rujukan,
      catatan: f.catatan.trim() || null,
    };
    return nifas ? api.put(`/kia-maternal/nifas/${nifas.id}`, body) : api.post(`/kia-maternal/kunjungan/${kid}/nifas`, body);
  });

  const submit = async () => {
    setCoba(true);
    setErrServer({});
    if (Object.keys(err).length) {
      toast.error("Periksa kembali isian kunjungan nifas");
      return;
    }
    try {
      await simpan.mutateAsync();
      toast.success(`Kunjungan nifas KF${kf.ke ?? ""} disimpan`);
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErrServer });
    }
  };

  const angkaField = (k: keyof FormNifas, label: string, trailing?: string, bulat = false, hint?: string) => (
    <Field label={label} error={galat(k)} hint={hint}>
      <AngkaInput bulat={bulat} value={f[k] as NilaiAngka} onChange={(v) => set(k, v as never)} trailing={trailing} invalid={Boolean(galat(k))} />
    </Field>
  );
  const pilih = (k: keyof FormNifas, label: string, options: { value: string; label: string }[]) => (
    <Field label={label} error={galat(k)}>
      <Select value={f[k] as string} placeholder="—" onChange={(e) => set(k, e.target.value as never)} options={options} />
    </Field>
  );
  const jendela = JENDELA_KF.find((j) => j.ke === kf.ke);

  return (
    <Modal
      open
      size="xl"
      onOpenChange={(o) => !o && onClose()}
      title={nifas ? `Ubah kunjungan nifas KF${nifas.ke}` : "Catat kunjungan nifas"}
      description={kf.ke ? `Terhitung KF${kf.ke} (${jendela?.label}) — hari ke-${kf.hari} pascasalin.` : "KF ke- dihitung otomatis dari waktu persalinan."}
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={simpan.isPending}>Simpan</Button>
        </>
      }
    >
      <div className="space-y-5">
        <FormSection title="Kunjungan">
          <FormGrid cols={3}>
            <Field label="Waktu kunjungan" required error={galat("waktu")}>
              <Input type="datetime-local" value={f.waktu} max={toInputDateTime()} onChange={(e) => set("waktu", e.target.value)} invalid={Boolean(galat("waktu"))} />
            </Field>
            <Field label="Waktu persalinan" required error={galat("waktu_persalinan")} hint={keh?.status === "SELESAI" ? "Dari data kehamilan" : undefined}>
              <Input type="datetime-local" value={f.waktu_persalinan} max={toInputDateTime()} onChange={(e) => set("waktu_persalinan", e.target.value)} invalid={Boolean(galat("waktu_persalinan"))} />
            </Field>
            <Field label="Pemeriksa" hint="Kosong = akun Anda (bila tertaut nakes)">
              <Combobox endpoint="/master/nakes/options" params={{ profesi: ["DOKTER_SPESIALIS", "DOKTER", "BIDAN", "PERAWAT"] }} value={f.pemeriksa_id} initialLabel={nifas?.pemeriksa_nama ?? undefined} onChange={(v) => set("pemeriksa_id", (v as number | null) ?? null)} placeholder="Pilih bidan/dokter" />
            </Field>
          </FormGrid>
        </FormSection>

        <FormSection title="Tanda vital & pemeriksaan">
          <FormGrid cols={4}>
            {angkaField("td_sistolik", "TD sistolik", "mmHg", true)}
            {angkaField("td_diastolik", "TD diastolik", "mmHg", true)}
            {angkaField("nadi", "Nadi", "/menit", true)}
            {angkaField("suhu", "Suhu", "°C")}
            <Field label="TFU">
              <Input maxLength={60} value={f.tfu} onChange={(e) => set("tfu", e.target.value)} placeholder="mis. 2 jari bawah pusat" />
            </Field>
            {pilih("involusi", "Involusi uterus", [{ value: "BAIK", label: "Baik" }, { value: "SUBINVOLUSI", label: "Subinvolusi" }])}
            {pilih("kontraksi", "Kontraksi uterus", [{ value: "BAIK", label: "Baik (keras)" }, { value: "LEMBEK", label: "Lembek" }])}
            {pilih("lokia", "Lokia", def.lokia)}
          </FormGrid>
          <div className="mt-3 flex flex-wrap items-end gap-4">
            <Checkbox checked={f.lokia_berbau} onChange={(e) => set("lokia_berbau", e.target.checked)} label="Lokia berbau" />
            <Field label="" error={galat("perdarahan")}>
              <Checkbox checked={f.perdarahan} onChange={(e) => set("perdarahan", e.target.checked)} label="Perdarahan pervaginam" />
            </Field>
            {f.perdarahan && <div className="w-44">{angkaField("perdarahan_ml", "Volume perdarahan", "mL", true, "≥ 500 mL = HPP")}</div>}
          </div>
        </FormSection>

        <FormSection title="Laktasi, KB & vitamin A">
          <FormGrid cols={3}>
            {pilih("laktasi", "Laktasi / ASI", def.laktasi)}
            <Field label="Masalah payudara">
              <Input maxLength={200} value={f.masalah_payudara} onChange={(e) => set("masalah_payudara", e.target.value)} />
            </Field>
            {pilih("kb_metode", "Metode KB pascasalin", def.kb_metode)}
          </FormGrid>
          <div className="mt-3 flex flex-wrap gap-4">
            <Checkbox checked={f.kb_konseling} onChange={(e) => set("kb_konseling", e.target.checked)} label="Konseling KB pascasalin diberikan" />
            <Checkbox checked={f.vit_a} onChange={(e) => set("vit_a", e.target.checked)} label="Kapsul vitamin A diberikan" />
          </div>
        </FormSection>

        <FormSection title="Tanda bahaya nifas & skrining depresi pascasalin">
          <div className="grid gap-1.5 md:grid-cols-2">
            {def.tanda_bahaya_nifas.map((o) => (
              <Checkbox key={o.value} checked={f.tanda_bahaya.includes(o.value)} onChange={(e) => set("tanda_bahaya", e.target.checked ? [...f.tanda_bahaya, o.value] : f.tanda_bahaya.filter((x) => x !== o.value))} label={o.label} />
            ))}
          </div>
          <FormGrid cols={3} className="mt-3">
            {angkaField("epds_skor", "Skor EPDS (0–30)", undefined, true, "≥ 13 kemungkinan depresi")}
            <Field label="EPDS butir 10">
              <div className="flex h-10 items-center"><Checkbox checked={f.epds_menyakiti_diri} onChange={(e) => set("epds_menyakiti_diri", e.target.checked)} label="Ada pikiran menyakiti diri" /></div>
            </Field>
            <Field label="Rujukan">
              <div className="flex h-10 items-center"><Checkbox checked={f.rujukan} onChange={(e) => set("rujukan", e.target.checked)} label="Dirujuk" /></div>
            </Field>
          </FormGrid>
        </FormSection>

        <DaftarPeringatan items={peringatan} />

        <FormGrid cols={2}>
          <Field label="Tatalaksana">
            <Textarea rows={2} maxLength={1000} value={f.tatalaksana} onChange={(e) => set("tatalaksana", e.target.value)} />
          </Field>
          <Field label="Catatan">
            <Textarea rows={2} maxLength={1000} value={f.catatan} onChange={(e) => set("catatan", e.target.value)} />
          </Field>
        </FormGrid>
      </div>
    </Modal>
  );
}
