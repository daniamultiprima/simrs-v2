"use client";

/**
 * DOKUMEN — kop surat, warna, font, kertas, footer, kota tanda tangan.
 * Pratinjau memakai komponen <Letterhead> yang sama dengan semua halaman cetak,
 * jadi yang terlihat di sini = yang tercetak.
 */
import { toast } from "sonner";
import { FileText, Settings2 } from "lucide-react";
import type { Dokumen } from "@/lib/types";
import { Letterhead, Signature } from "@/components/print/print-layout";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Spinner } from "@/components/ui/feedback";
import { isHex } from "./color";
import { ImageUpload } from "./image-upload";
import { SaveBar, SettingCard } from "./setting-card";
import { useSettingGroup } from "./use-setting-group";

const FONTS: Dokumen["font_dokumen"][] = ["Arial", "Times New Roman", "Plus Jakarta Sans", "Inter"];

export function DokumenTab() {
  const g = useSettingGroup("dokumen");
  if (g.isLoading || !g.draft || !g.all) return <Spinner />;
  const d = g.draft;

  return (
    <div className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-[1fr_1.1fr]">
        {/* min-w-0: kolom grid tidak boleh melebar mengikuti pratinjau kop (HP 390px meluber). */}
        <div className="min-w-0 space-y-6">
          <SettingCard title="Kop Surat" description="Dipakai seluruh dokumen cetak: resume, hasil lab, kuitansi, surat keterangan, dll." icon={<FileText />}>
            <div className="space-y-4">
              <Field label="Baris kop 1" hint='mis. nama yayasan / grup RS (opsional)'>
                <Input value={d.baris_kop_1} onChange={(e) => g.set("baris_kop_1", e.target.value)} maxLength={150} />
              </Field>
              <Field label="Baris kop 2" hint='mis. motto atau unit induk (opsional)'>
                <Input value={d.baris_kop_2} onChange={(e) => g.set("baris_kop_2", e.target.value)} maxLength={150} />
              </Field>
              <FormGrid cols={2}>
                <Field label="Warna kop" error={g.errors.warna_kop}>
                  <div className="flex items-center gap-2">
                    <input type="color" value={isHex(d.warna_kop) ? d.warna_kop : "#000000"} onChange={(e) => g.set("warna_kop", e.target.value.toUpperCase())} className="h-10 w-14 cursor-pointer rounded-lg border border-border-strong p-1" aria-label="Warna kop" />
                    <Input value={d.warna_kop} onChange={(e) => g.set("warna_kop", e.target.value.trim())} maxLength={7} className="font-mono uppercase" invalid={!isHex(d.warna_kop)} />
                  </div>
                </Field>
                <div className="flex items-end pb-2">
                  <Switch checked={d.tampilkan_logo} onChange={(v) => g.set("tampilkan_logo", v)} label="Tampilkan logo di kop" />
                </div>
              </FormGrid>
              <ImageUpload label="Logo kanan (opsional)" value={d.logo_kanan_url} onChange={(v) => g.set("logo_kanan_url", v)} hint="mis. logo grup RS / akreditasi" />
            </div>
          </SettingCard>

          <SettingCard title="Format Dokumen" icon={<Settings2 />}>
            <FormGrid cols={2}>
              <Field label="Ukuran kertas">
                <Select value={d.ukuran_kertas} onChange={(e) => g.set("ukuran_kertas", e.target.value as Dokumen["ukuran_kertas"])} options={[{ value: "A4", label: "A4 (210 × 297 mm)" }, { value: "F4", label: "F4 / Folio (215 × 330 mm)" }, { value: "Letter", label: "Letter" }]} />
              </Field>
              <Field label="Font dokumen">
                <Select value={d.font_dokumen} onChange={(e) => g.set("font_dokumen", e.target.value)} options={FONTS.map((f) => ({ value: f, label: f }))} />
              </Field>
              <Field label="Kota tanda tangan" hint='Ditulis sebelum tanggal, mis. "Lubuk Pakam, 3 November 2026"'>
                <Input value={d.kota_ttd} onChange={(e) => g.set("kota_ttd", e.target.value)} maxLength={80} />
              </Field>
              <div className="flex items-end pb-2">
                <Switch checked={d.tampilkan_qr} onChange={(v) => g.set("tampilkan_qr", v)} label="QR verifikasi dokumen" />
              </div>
              <Field label="Teks footer" className="sm:col-span-2" hint="mis. nomor akreditasi atau pesan layanan">
                <Input value={d.teks_footer} onChange={(e) => g.set("teks_footer", e.target.value)} maxLength={255} />
              </Field>
            </FormGrid>
          </SettingCard>
        </div>

        <div className="min-w-0 xl:sticky xl:top-20 xl:self-start">
          <SettingCard title="Pratinjau cetak">
            <div className="overflow-hidden rounded-lg border border-border bg-white p-6 text-black shadow-inner" style={{ fontFamily: d.font_dokumen }}>
              <Letterhead settings={{ ...g.all, dokumen: d }} />
              <div className="mb-4 text-center">
                <p className="text-[13pt] font-extrabold uppercase underline">Surat Keterangan Sakit</p>
                <p className="text-[10pt]">Nomor: 001/SKS/RS/XI/2026</p>
              </div>
              <p className="text-[10pt] leading-relaxed">Yang bertanda tangan di bawah ini menerangkan bahwa pasien tersebut di atas memerlukan istirahat selama 3 (tiga) hari.</p>
              <Signature role="Dokter Pemeriksa" name="dr. Contoh Nama" city={d.kota_ttd} />
              {d.teks_footer && <p className="mt-6 border-t border-black/30 pt-2 text-center text-[8pt]">{d.teks_footer}</p>}
            </div>
          </SettingCard>
        </div>
      </div>
      <SaveBar dirty={g.dirty} saving={g.saving} onSave={() => (isHex(d.warna_kop) ? void g.save() : toast.error("Warna kop harus kode hex 6 digit, mis. #0E7C86"))} onReset={g.reset} />
    </div>
  );
}
