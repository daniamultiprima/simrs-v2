"use client";

/**
 * FORM RUJUKAN — rujukan keluar (berbasis kompetensi), pencatatan rujukan masuk,
 * dan rujuk balik. Data klinis diambil dari kunjungan bila dipilih.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalSingkat, toInputDateTime } from "@/lib/format";
import type { Option } from "@/lib/types";
import { Drawer } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { Alert } from "@/components/ui/feedback";
import { ALASAN_LABEL, useSaveRujukan, type Rujukan } from "./api";

type Values = Record<string, string | number | null>;

const EMPTY: Values = {
  arah: "KELUAR", jenis: "RUJUKAN", pasien_id: null, kunjungan_id: null, faskes_kode: "", faskes_nama: "", faskes_tipe: "FKRTL", poli_tujuan: "",
  alasan: "KOMPETENSI", kompetensi_kelompok: "", diagnosa_kode: null, diagnosa_teks: "", ringkasan_klinis: "", pemeriksaan_penunjang: "", terapi: "",
  kondisi_saat_dirujuk: "", transportasi: "", pendamping: "", tanggal_rujukan: "", no_rujukan_bpjs: "", dokter_id: null,
};

type Props = { open: boolean; onOpenChange: (o: boolean) => void; rujukan?: Rujukan | null; defaults?: Partial<Values>; onSaved?: (r: Rujukan) => void };

/** Nilai awal form: dari rujukan yang diubah, atau kosong + default. */
function initialValues(rujukan?: Rujukan | null, defaults?: Partial<Values>): Values {
  if (!rujukan) return { ...EMPTY, tanggal_rujukan: toInputDateTime(), ...defaults } as Values;
  const x: Values = { ...EMPTY };
  for (const k of Object.keys(EMPTY)) x[k] = (rujukan as unknown as Record<string, string | number | null>)[k] ?? EMPTY[k];
  x.tanggal_rujukan = rujukan.tanggal_rujukan ? toInputDateTime(new Date(rujukan.tanggal_rujukan.replace(" ", "T"))) : "";
  return x;
}

/** Form dipasang ulang setiap kali dibuka (key) sehingga state awal selalu segar. */
export function RujukanForm(props: Props) {
  if (!props.open) return null;
  return <RujukanFormInner key={props.rujukan?.id ?? "baru"} {...props} />;
}

function RujukanFormInner({ open, onOpenChange, rujukan, defaults, onSaved }: Props) {
  const [v, setV] = useState<Values>(() => initialValues(rujukan, defaults));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useSaveRujukan();
  const set = (k: string, val: string | number | null) => setV((x) => ({ ...x, [k]: val }));

  // Daftar kunjungan pasien terpilih (untuk menautkan rujukan ke episode pelayanan).
  const riwayat = useQuery({
    queryKey: ["rujukan", "riwayat", v.pasien_id],
    queryFn: () => api.get<{ id: number; no_registrasi: string; jenis: string; waktu_daftar: string; unit_nama: string }[]>(`/pasien/${v.pasien_id}/riwayat`),
    enabled: Boolean(v.pasien_id),
  });
  const kunjunganOpts: Option<number>[] = (riwayat.data ?? []).slice(0, 30).map((k) => ({ value: k.id, label: `${k.no_registrasi} · ${k.jenis} · ${k.unit_nama} · ${tanggalSingkat(k.waktu_daftar)}` }));

  const keluar = v.arah === "KELUAR";

  const submit = async () => {
    const payload = Object.fromEntries(Object.entries(v).map(([k, val]) => [k, val === "" ? null : val]));
    if (rujukan) {
      delete payload.arah;
      delete payload.pasien_id;
    }
    try {
      const r = await save.mutateAsync({ id: rujukan?.id, data: payload });
      toast.success(rujukan ? "Rujukan diperbarui" : `Rujukan ${r.no_rujukan} dibuat`);
      if (r.peringatan) toast.warning(r.peringatan, { duration: 10_000 });
      onOpenChange(false);
      onSaved?.(r);
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    }
  };

  return (
    <Drawer
      onSubmit={submit}
      open={open}
      onOpenChange={onOpenChange}
      dismissable={false}
      width="max-w-3xl"
      title={rujukan ? `Ubah Rujukan ${rujukan.no_rujukan}` : "Rujukan Baru"}
      description="Rujukan berbasis kompetensi (Permenkes 16/2024): tujuan dipilih berdasarkan kompetensi layanan yang dibutuhkan pasien."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={save.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-8">
        <FormSection title="Jenis & pasien">
          <FormGrid cols={3}>
            <Field label="Arah" required>
              <Select value={String(v.arah)} disabled={Boolean(rujukan)} onChange={(e) => set("arah", e.target.value)} options={[{ value: "KELUAR", label: "Rujukan keluar" }, { value: "MASUK", label: "Rujukan masuk" }]} />
            </Field>
            <Field label="Jenis">
              <Select value={String(v.jenis)} onChange={(e) => set("jenis", e.target.value)} options={[{ value: "RUJUKAN", label: "Rujukan" }, { value: "RUJUK_BALIK", label: "Rujuk balik" }]} />
            </Field>
            <Field label="Tanggal & jam" error={errors.tanggal_rujukan}>
              <Input type="datetime-local" value={String(v.tanggal_rujukan ?? "")} onChange={(e) => set("tanggal_rujukan", e.target.value)} />
            </Field>
          </FormGrid>
          <FormGrid cols={2}>
            <Field label="Pasien" required error={errors.pasien_id}>
              <Combobox endpoint="/pasien/options" minChars={2} disabled={Boolean(rujukan)} value={v.pasien_id as number | null} initialLabel={rujukan ? `${rujukan.pasien_nama} — RM ${rujukan.no_rm}` : undefined} onChange={(val) => { set("pasien_id", val); set("kunjungan_id", null); }} placeholder="Cari nama / No. RM / NIK" />
            </Field>
            <Field label="Kunjungan terkait" hint="Opsional — untuk menautkan diagnosis & SEP">
              <Combobox options={kunjunganOpts} value={v.kunjungan_id as number | null} initialLabel={rujukan?.no_registrasi ?? undefined} onChange={(val) => set("kunjungan_id", val)} placeholder={v.pasien_id ? "Pilih kunjungan" : "Pilih pasien dulu"} disabled={!v.pasien_id} />
            </Field>
          </FormGrid>
        </FormSection>

        <FormSection title={keluar ? "Faskes tujuan" : "Faskes asal"}>
          <FormGrid cols={3}>
            <Field label="Nama faskes" required error={errors.faskes_nama} className="sm:col-span-2">
              <Input value={String(v.faskes_nama ?? "")} onChange={(e) => set("faskes_nama", e.target.value)} placeholder="mis. RS Jantung ..." invalid={Boolean(errors.faskes_nama)} />
            </Field>
            <Field label="Kode faskes" hint="Kode PPK BPJS / kode RS">
              <Input value={String(v.faskes_kode ?? "")} onChange={(e) => set("faskes_kode", e.target.value)} />
            </Field>
            <Field label="Tipe faskes">
              <Select value={String(v.faskes_tipe)} onChange={(e) => set("faskes_tipe", e.target.value)} options={[{ value: "FKRTL", label: "Rumah sakit (FKRTL)" }, { value: "FKTP", label: "FKTP / Puskesmas / Klinik" }, { value: "LAINNYA", label: "Lainnya" }]} />
            </Field>
            <Field label="Poli / layanan tujuan">
              <Input value={String(v.poli_tujuan ?? "")} onChange={(e) => set("poli_tujuan", e.target.value)} />
            </Field>
            <Field label="No. rujukan BPJS" hint="Dari VClaim bila peserta JKN">
              <Input value={String(v.no_rujukan_bpjs ?? "")} onChange={(e) => set("no_rujukan_bpjs", e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 30))} placeholder="mis. 0301R0011125B000123" />
            </Field>
          </FormGrid>
        </FormSection>

        <FormSection title="Alasan & klinis">
          <FormGrid cols={2}>
            <Field label="Alasan rujukan" required>
              <Select value={String(v.alasan)} onChange={(e) => set("alasan", e.target.value)} options={Object.entries(ALASAN_LABEL).map(([value, label]) => ({ value, label }))} />
            </Field>
            <Field label="Kelompok kompetensi yang dibutuhkan" hint={v.alasan === "KOMPETENSI" ? "Sangat dianjurkan untuk rujukan karena kompetensi" : undefined}>
              <Combobox endpoint="/master/kompetensi-layanan/options" params={{ all: true }} value={(v.kompetensi_kelompok as string) || null} initialLabel={(v.kompetensi_kelompok as string) || undefined} onChange={(_val, opt) => set("kompetensi_kelompok", (opt?.kelompok as string) ?? null)} placeholder="mis. Kardiovaskular" />
            </Field>
            <Field label="Diagnosis (ICD-10)">
              <Combobox endpoint="/lookup/icd10" minChars={2} value={(v.diagnosa_kode as string) || null} initialLabel={rujukan?.diagnosa_kode ? `${rujukan.diagnosa_kode} — ${rujukan.diagnosa_nama ?? ""}` : undefined} onChange={(val) => set("diagnosa_kode", (val as string) ?? null)} placeholder="Ketik kode / nama penyakit" />
            </Field>
            <Field label="Diagnosis (teks)">
              <Input value={String(v.diagnosa_teks ?? "")} onChange={(e) => set("diagnosa_teks", e.target.value)} />
            </Field>
            <Field label="Ringkasan klinis" className="sm:col-span-2">
              <Textarea rows={3} value={String(v.ringkasan_klinis ?? "")} onChange={(e) => set("ringkasan_klinis", e.target.value)} />
            </Field>
            <Field label="Hasil pemeriksaan penunjang">
              <Textarea rows={2} value={String(v.pemeriksaan_penunjang ?? "")} onChange={(e) => set("pemeriksaan_penunjang", e.target.value)} />
            </Field>
            <Field label="Terapi yang telah diberikan">
              <Textarea rows={2} value={String(v.terapi ?? "")} onChange={(e) => set("terapi", e.target.value)} />
            </Field>
            {keluar && (
              <Field label="Kondisi saat dirujuk" className="sm:col-span-2">
                <Textarea rows={2} value={String(v.kondisi_saat_dirujuk ?? "")} onChange={(e) => set("kondisi_saat_dirujuk", e.target.value)} placeholder="Kesadaran, TTV terakhir, alat terpasang" />
              </Field>
            )}
          </FormGrid>
        </FormSection>

        {keluar && (
          <FormSection title="Pengantaran">
            <FormGrid cols={3}>
              <Field label="Transportasi">
                <Select value={String(v.transportasi ?? "")} onChange={(e) => set("transportasi", e.target.value)} placeholder="— Pilih —" options={["Ambulans", "Ambulans dengan tenaga medis", "Kendaraan pribadi", "Kendaraan umum"].map((x) => ({ value: x, label: x }))} />
              </Field>
              <Field label="Pendamping">
                <Input value={String(v.pendamping ?? "")} onChange={(e) => set("pendamping", e.target.value)} />
              </Field>
              <Field label="Dokter perujuk">
                <Combobox endpoint="/master/nakes/options" params={{ profesi: ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"] }} value={v.dokter_id as number | null} initialLabel={rujukan?.dokter_nama ?? undefined} onChange={(val) => set("dokter_id", val)} placeholder="Pilih dokter" />
              </Field>
            </FormGrid>
          </FormSection>
        )}
        {v.alasan === "KOMPETENSI" && !v.kompetensi_kelompok && <Alert tone="info">Isi kelompok kompetensi agar rujukan tercatat sesuai sistem rujukan berbasis kompetensi.</Alert>}
      </div>
    </Drawer>
  );
}
