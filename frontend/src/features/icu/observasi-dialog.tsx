"use client";

/**
 * Form OBSERVASI INTENSIF per jam: TTV (→ tanda_vital + NEWS2, tampil juga di tab TTV RME),
 * neurologis (GCS, RASS, CPOT, pupil), hemodinamik (MAP invasif, CVP, irama), dan respirasi /
 * setelan ventilator. Validasi lintas kolom dicek ulang di server.
 */
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { toInputDateTime } from "@/lib/format";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field, FormSection } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { LABEL_DUKUNGAN, RASS, num, useIcuMutation, useReferensiIcu, type Observasi } from "./api";

type Nilai = number | "" | string;
type Form = Record<string, Nilai>;

const ANGKA: Record<string, { label: string; satuan?: string; bulat?: boolean }> = {
  sistolik: { label: "Sistolik", satuan: "mmHg", bulat: true },
  diastolik: { label: "Diastolik", satuan: "mmHg", bulat: true },
  nadi: { label: "Nadi", satuan: "x/mnt", bulat: true },
  respirasi: { label: "Respirasi", satuan: "x/mnt", bulat: true },
  suhu: { label: "Suhu", satuan: "°C" },
  spo2: { label: "SpO₂", satuan: "%", bulat: true },
  skala_nyeri: { label: "Nyeri (NRS 0–10)", bulat: true },
  cpot: { label: "CPOT (0–8)", bulat: true },
  map_invasif: { label: "MAP invasif", satuan: "mmHg", bulat: true },
  cvp: { label: "CVP", satuan: "mmHg" },
  pupil_kiri: { label: "Pupil kiri", satuan: "mm" },
  pupil_kanan: { label: "Pupil kanan", satuan: "mm" },
  o2_lpm: { label: "Aliran O₂", satuan: "L/mnt" },
  fio2: { label: "FiO₂", satuan: "%", bulat: true },
  peep: { label: "PEEP", satuan: "cmH₂O" },
  tidal_volume: { label: "Volume tidal", satuan: "mL", bulat: true },
  rr_set: { label: "RR setelan", satuan: "x/mnt", bulat: true },
  pressure_support: { label: "PS / P insp", satuan: "cmH₂O" },
  pip: { label: "Tekanan puncak", satuan: "cmH₂O" },
  plateau: { label: "Plateau", satuan: "cmH₂O" },
  etco2: { label: "EtCO₂", satuan: "mmHg", bulat: true },
};
const VENT_ONLY = ["vent_mode", "peep", "tidal_volume", "rr_set", "pressure_support", "pip", "plateau"];
const PILIHAN = ["kesadaran", "gcs_e", "gcs_v", "gcs_m", "rass", "irama", "refleks_kiri", "refleks_kanan", "dukungan_napas", "vent_mode", "gula_darah", "catatan"];

function awal(o?: Observasi | null): Form {
  const f: Form = { waktu: o ? o.waktu.slice(0, 16).replace(" ", "T") : toInputDateTime() };
  for (const k of Object.keys(ANGKA)) {
    const v = o ? num((o as unknown as Record<string, unknown>)[k]) : null;
    f[k] = v === null ? "" : v;
  }
  for (const k of PILIHAN) {
    const v = o ? (o as unknown as Record<string, unknown>)[k] : null;
    f[k] = v === null || v === undefined ? "" : String(v);
  }
  if (!o) f.kesadaran = "ALERT";
  return f;
}

export function ObservasiDialog({ kid, open, onOpenChange, ubah }: { kid: number; open: boolean; onOpenChange: (o: boolean) => void; ubah?: Observasi | null }) {
  const ref = useReferensiIcu();
  const [f, setF] = useState<Form>(() => awal(ubah));
  const [err, setErr] = useState<Record<string, string>>({});
  // Muat ulang form setiap kali dialog dibuka untuk observasi lain.
  const [kunci, setKunci] = useState<string>(`${open}-${ubah?.id ?? 0}`);
  if (kunci !== `${open}-${ubah?.id ?? 0}`) {
    setKunci(`${open}-${ubah?.id ?? 0}`);
    setF(awal(ubah));
    setErr({});
  }
  const set = (k: string, v: Nilai) =>
    setF((p) => {
      const n = { ...p, [k]: v };
      // Setelan ventilator yang tersembunyi tidak boleh ikut terkirim (server menolaknya bila bukan Ventilator/NIV).
      if (k === "dukungan_napas" && v !== "VENTILATOR" && v !== "NIV") for (const c of VENT_ONLY) if (!(c === "peep" && v === "HFNC")) n[c] = "";
      return n;
    });
  const vent = f.dukungan_napas === "VENTILATOR" || f.dukungan_napas === "NIV";
  const simpan = useIcuMutation(kid, (body: Record<string, unknown>) => (ubah ? api.patch(`/icu/observasi/${ubah.id}`, body) : api.post(`/icu/kunjungan/${kid}/observasi`, body)));

  const kirim = async () => {
    const body: Record<string, unknown> = {};
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(f)) {
      if (k in ANGKA) {
        if (v === "") body[k] = ubah ? null : undefined;
        else if (typeof v === "number" && Number.isNaN(v)) e[k] = "Isi angka yang valid";
        else body[k] = v;
      } else if (k === "waktu") {
        // Ubah: kirim waktu hanya bila benar-benar diganti (isian menit tidak memuat detik → jangan geser waktu asli).
        const asal = ubah ? ubah.waktu.slice(0, 16).replace(" ", "T") : null;
        body.waktu = v && String(v) !== asal ? String(v) : undefined;
      } else body[k] = v === "" ? (ubah ? null : undefined) : ["gcs_e", "gcs_v", "gcs_m", "rass"].includes(k) ? Number(v) : v;
    }
    // AVPU terisi "Alert" otomatis → bukan pengukuran. Tanpa ini formulir kosong tetap tersimpan sebagai TTV
    // ber-NEWS2 0 yang menutupi skor tinggi sebelumnya di flowsheet, papan ICU & info pra-operasi.
    if (!ubah && !Object.entries(f).some(([k, v]) => !["waktu", "kesadaran", "catatan"].includes(k) && v !== "")) e._ = "Isi minimal satu parameter observasi selain AVPU";
    if (Object.keys(e).length) return setErr(e);
    try {
      await simpan.mutateAsync(body);
      toast.success(ubah ? "Observasi diperbarui" : "Observasi tersimpan (TTV & NEWS2 ikut tercatat di RME)");
      onOpenChange(false);
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  const angka = (k: string) => (
    <Field key={k} label={ANGKA[k].label} error={err[k]}>
      <AngkaInput bulat={ANGKA[k].bulat} value={f[k] as number | ""} onChange={(v) => set(k, v)} trailing={ANGKA[k].satuan} invalid={Boolean(err[k])} />
    </Field>
  );
  const pilih = (k: string, label: string, options: { value: string | number; label: string }[]) => (
    <Field label={label} error={err[k]}>
      <Select value={String(f[k] ?? "")} onChange={(e) => set(k, e.target.value)} placeholder="—" options={options} />
    </Field>
  );
  const rentang = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => ({ value: a + i, label: String(a + i) }));

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title={ubah ? "Ubah observasi intensif" : "Observasi intensif"}
      description="TTV tersimpan ke rekam medis (tab TTV, NEWS2). Isi yang diukur saja."
      onSubmit={kirim}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={simpan.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      {err._ && <p className="mb-3 text-sm font-semibold text-danger">{err._}</p>}
      <div className="space-y-5">
        <Field label="Waktu observasi" error={err.waktu}>
          <Input type="datetime-local" value={String(f.waktu)} onChange={(e) => set("waktu", e.target.value)} className="max-w-xs" />
        </Field>
        <FormSection title="Tanda vital">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {["sistolik", "diastolik", "nadi", "respirasi", "suhu", "spo2"].map(angka)}
            <Field label="GDS" error={err.gula_darah}>
              <Input value={String(f.gula_darah)} maxLength={20} onChange={(e) => set("gula_darah", e.target.value)} placeholder="mg/dL" />
            </Field>
          </div>
        </FormSection>
        <FormSection title="Neurologis & nyeri">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {pilih("kesadaran", "AVPU (NEWS2)", [
              { value: "ALERT", label: "Alert" }, { value: "CONFUSION", label: "Confusion (baru)" }, { value: "VERBAL", label: "Verbal" }, { value: "PAIN", label: "Pain" }, { value: "UNRESPONSIVE", label: "Unresponsive" },
            ])}
            {pilih("gcs_e", "GCS E", rentang(1, 4))}
            {pilih("gcs_v", "GCS V", rentang(1, 5))}
            {pilih("gcs_m", "GCS M", rentang(1, 6))}
            {pilih("rass", "RASS", RASS.map((r) => ({ value: r.v, label: r.label })))}
            {angka("skala_nyeri")}
            {angka("cpot")}
            <div />
            {angka("pupil_kiri")}
            {pilih("refleks_kiri", "Refleks cahaya kiri", [{ value: "POSITIF", label: "+" }, { value: "LAMBAT", label: "Lambat" }, { value: "NEGATIF", label: "−" }])}
            {angka("pupil_kanan")}
            {pilih("refleks_kanan", "Refleks cahaya kanan", [{ value: "POSITIF", label: "+" }, { value: "LAMBAT", label: "Lambat" }, { value: "NEGATIF", label: "−" }])}
          </div>
        </FormSection>
        <FormSection title="Hemodinamik">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {angka("map_invasif")}
            {angka("cvp")}
            {pilih("irama", "Irama EKG", (ref.data?.irama ?? []).map((i) => ({ value: i, label: i.replace(/_/g, " ") })))}
          </div>
        </FormSection>
        <FormSection title="Respirasi & ventilator">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {pilih("dukungan_napas", "Dukungan napas", (ref.data?.dukungan_napas ?? []).map((d) => ({ value: d, label: LABEL_DUKUNGAN[d] ?? d })))}
            {angka("o2_lpm")}
            {angka("fio2")}
            {angka("etco2")}
            {vent && (
              <>
                {pilih("vent_mode", "Mode ventilator", (ref.data?.vent_mode ?? []).map((m) => ({ value: m, label: m })))}
                {angka("peep")}
                {angka("tidal_volume")}
                {angka("rr_set")}
                {angka("pressure_support")}
                {angka("pip")}
                {angka("plateau")}
              </>
            )}
            {!vent && f.dukungan_napas === "HFNC" && angka("peep")}
          </div>
        </FormSection>
        <Field label="Catatan" error={err.catatan}>
          <Input value={String(f.catatan)} maxLength={255} onChange={(e) => set("catatan", e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
