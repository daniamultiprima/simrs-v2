"use client";

/** Tab "Pengaturan Umum" layar informasi: teks berjalan, pengumuman penting, tema, interval, dsb. */
import { useState } from "react";
import { Save } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/feedback";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select, Switch, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import type { PengaturanLayar, Tema } from "../api";
import { usePengaturanLayar, useSimpanPengaturan } from "./api-admin";

function Form({ awal }: { awal: PengaturanLayar }) {
  const [f, setF] = useState<PengaturanLayar>(awal);
  const simpan = useSimpanPengaturan();
  const set = <K extends keyof PengaturanLayar>(k: K, v: PengaturanLayar[K]) => setF((x) => ({ ...x, [k]: v }));
  // Rentang divalidasi saat simpan (dulu dijepit per ketukan: mengetik "30" langsung jadi "5"→"50").
  const rentang = (v: number, min: number, max: number) => (Number.isInteger(v) && v >= min && v <= max ? undefined : `Isi bilangan bulat ${min}–${max}`);
  const galat = {
    interval_halaman: rentang(f.interval_halaman, 5, 60),
    interval_slide: rentang(f.interval_slide, 5, 120),
    kapasitas_igd: rentang(f.kapasitas_igd, 0, 500),
  };
  const adaGalat = Object.values(galat).some(Boolean);
  const angkaKe = (v: number | "") => (v === "" ? NaN : v);

  return (
    <Card>
      <CardHeader
        title="Pengaturan umum semua layar"
        description="Berlaku untuk semua TV, kecuali diganti oleh profil TV / parameter URL."
        actions={
          <Button icon={<Save />} loading={simpan.isPending} disabled={adaGalat} onClick={() => !adaGalat && simpan.mutate(f)}>
            Simpan
          </Button>
        }
      />
      <div className="space-y-4">
        <Field label="Teks berjalan" hint="Kosong = slogan RS dari pengaturan branding. Maks 500 karakter.">
          <Textarea rows={2} maxLength={500} value={f.teks_berjalan} onChange={(e) => set("teks_berjalan", e.target.value)} />
        </Field>
        <Field label="Pengumuman penting (pita merah di semua layar)" hint="Mis. gangguan layanan / perubahan jadwal mendadak. Kosongkan untuk menyembunyikan.">
          <Input maxLength={200} value={f.pengumuman_penting} onChange={(e) => set("pengumuman_penting", e.target.value)} />
        </Field>
        <Field label="Jam kunjung pasien rawat inap" hint="Tampil pada slide Jam Kunjung & saat belum ada slide.">
          <Input maxLength={300} value={f.jam_kunjung} onChange={(e) => set("jam_kunjung", e.target.value)} />
        </Field>
        <FormGrid cols={3}>
          <Field label="Tema bawaan">
            <Select
              value={f.tema}
              onChange={(e) => set("tema", e.target.value as Tema)}
              options={[
                { value: "gelap", label: "Gelap (disarankan TV)" },
                { value: "terang", label: "Terang" },
                { value: "otomatis", label: "Otomatis (06–18 terang)" },
              ]}
            />
          </Field>
          <Field label="Ganti halaman daftar (detik)" hint="5–60" error={galat.interval_halaman}>
            <AngkaInput bulat value={f.interval_halaman} onChange={(v) => set("interval_halaman", angkaKe(v))} trailing="detik" invalid={!!galat.interval_halaman} />
          </Field>
          <Field label="Durasi slide bawaan (detik)" hint="5–120" error={galat.interval_slide}>
            <AngkaInput bulat value={f.interval_slide} onChange={(v) => set("interval_slide", angkaKe(v))} trailing="detik" invalid={!!galat.interval_slide} />
          </Field>
          <Field label="Kapasitas IGD (tempat tidur)" hint="0 = indikator kepadatan tidak ditampilkan" error={galat.kapasitas_igd}>
            <AngkaInput bulat value={f.kapasitas_igd} onChange={(v) => set("kapasitas_igd", angkaKe(v))} invalid={!!galat.kapasitas_igd} />
          </Field>
        </FormGrid>
        <div className="grid gap-3 sm:grid-cols-3">
          <Switch checked={f.suara_antrean} onChange={(v) => set("suara_antrean", v)} label="Suara panggilan antrean (TTS)" />
          <Switch checked={f.geser_antiburn} onChange={(v) => set("geser_antiburn", v)} label="Geser isi berkala (cegah burn-in)" />
          <Switch checked={f.farmasi_inisial} onChange={(v) => set("farmasi_inisial", v)} label="Tampilkan inisial pasien di layar farmasi" />
        </div>
        {f.farmasi_inisial && (
          <p className="text-xs text-warning">
            Inisial (mis. &quot;B.S.&quot;) membantu pasien mengenali resepnya, namun tetap merupakan data turunan identitas — aktifkan hanya bila sesuai kebijakan privasi RS.
          </p>
        )}
      </div>
    </Card>
  );
}

export function PengaturanUmum() {
  const { data, isLoading } = usePengaturanLayar();
  if (isLoading || !data) return <Spinner />;
  return <Form awal={data} />;
}
