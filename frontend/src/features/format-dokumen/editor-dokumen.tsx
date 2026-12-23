"use client";

/** EDITOR FORMAT SATU DOKUMEN CETAK + pratinjau langsung. */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ExternalLink, FileText, LayoutTemplate, PenLine, Plus, RotateCcw, Save, Trash2, Type } from "lucide-react";
import { useAllSettings } from "@/components/print/print-layout";
import { hitungUkuran, simpanDrafFormat, type FormatDokumen, type FormatDokumenNilai } from "@/lib/format-dokumen";
import { toastGagal } from "@/lib/umpan-balik";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select, Switch, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, Spinner, ErrorState } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { ambilNilai, selisih, useDetailDokumen, useSimpanFormat, type DetailDokumen, type Registri } from "./api";
import { PratinjauDokumen } from "./pratinjau-dokumen";

export function EditorDokumen({ kode, registri, readOnly }: { kode: string; registri: Registri; readOnly?: boolean }) {
  const detail = useDetailDokumen(kode);
  const settings = useAllSettings();
  if (detail.isLoading || settings.isLoading) return <Spinner />;
  if (detail.error || !detail.data || !settings.data) return <ErrorState message="Gagal memuat format dokumen" error={detail.error} onRetry={() => void detail.refetch()} />;
  // key: muat ulang draf setiap kali versi tersimpan berubah.
  return <Isi key={`${kode}:${detail.data.versi}:${detail.data.updated_at}`} detail={detail.data} registri={registri} readOnly={readOnly} />;
}

/** Baris teks (satu per baris) ↔ array. */
const keBaris = (a: string[]) => a.join("\n");
const dariBaris = (s: string, maks = 5) => s.split("\n").slice(0, maks);

function Isi({ detail, registri, readOnly }: { detail: DetailDokumen; registri: Registri; readOnly?: boolean }) {
  const def = detail.definisi;
  const settings = useAllSettings().data!;
  const asal = useMemo(() => ambilNilai(detail.efektif), [detail.efektif]);
  const [d, setD] = useState<FormatDokumenNilai>(asal);
  const [err, setErr] = useState<Record<string, string>>({});
  const [idContoh, setIdContoh] = useState("");
  const { simpan, reset } = useSimpanFormat("dokumen");
  const confirm = useConfirm();
  const set = <K extends keyof FormatDokumenNilai>(k: K, v: FormatDokumenNilai[K]) => setD((p) => ({ ...p, [k]: v }));
  const setTtd = <K extends keyof FormatDokumenNilai["ttd"]>(k: K, v: FormatDokumenNilai["ttd"][K]) => setD((p) => ({ ...p, ttd: { ...p.ttd, [k]: v } }));
  const setMargin = (k: keyof FormatDokumenNilai["margin"], v: number | "") => setD((p) => ({ ...p, margin: { ...p.margin, [k]: v === "" ? 0 : v } }));

  const ukuran = hitungUkuran(d, registri.kertas);
  const cfg: FormatDokumen = { ...detail.efektif, ...d, ...ukuran };
  const dirty = JSON.stringify(d) !== JSON.stringify(asal);
  const sempit = def.komponen === "NarrowPrint";
  const layar = def.komponen === "Layar";
  const nilaiSimpan = () => {
    const n = selisih(detail.bawaan, { ...d, baris_header: d.baris_header.filter((x) => x.trim()), baris_footer: d.baris_footer.filter((x) => x.trim()), ttd: { ...d.ttd, tambahan: d.ttd.tambahan.filter((t) => t.label.trim()) } });
    return n;
  };

  const onSimpan = async () => {
    setErr({});
    try {
      await simpan.mutateAsync({ kode: def.kode, nilai: nilaiSimpan(), versi: detail.versi });
      toast.success(`Format "${def.nama}" disimpan — berlaku untuk cetakan berikutnya`);
    } catch (e) {
      toastGagal(e, { setFields: setErr, judul: "Gagal menyimpan format" });
    }
  };
  const onReset = async () => {
    if (!(await confirm({ title: "Kembalikan format bawaan?", description: `Semua pengaturan khusus untuk "${def.nama}" dihapus; dokumen kembali mengikuti format bawaan & pengaturan Dokumen RS.`, tone: "danger", confirmText: "Kembalikan default" }))) return;
    try {
      await reset.mutateAsync(def.kode);
      toast.success("Format dikembalikan ke bawaan");
    } catch (e) {
      toastGagal(e);
    }
  };
  const ruteContoh = def.rute[0];
  const bukaNyata = () => {
    if (!ruteContoh) return;
    const url = ruteContoh.replace(/\[[^\]]+\]/g, idContoh.trim() || "1");
    simpanDrafFormat(cfg);
    window.open(`${url}${url.includes("?") ? "&" : "?"}draf_format=1`, "_blank");
  };

  const opsiKertas = Object.entries(registri.kertas).map(([k, v]) => ({ value: k, label: v.nama }));

  return (
    <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <fieldset disabled={readOnly} className="min-w-0 space-y-5">
        <Card>
          <CardHeader
            title={def.nama}
            description={
              <>
                <span className="font-mono text-xs">{def.rute.join(" · ")}</span>
                {def.catatan && <span className="mt-1 block">{def.catatan}</span>}
              </>
            }
            actions={
              <div className="flex flex-wrap items-center gap-2">
                {detail.versi > 0 ? <Badge tone="warning">Diubah</Badge> : <Badge>Bawaan</Badge>}
                <Badge tone="info">{layar ? "Halaman aplikasi" : sempit ? "Struk / kartu / label" : "Dokumen ber-kop"}</Badge>
              </div>
            }
          />
          {detail.updated_by_nama && <p className="text-xs text-muted">Terakhir diubah {detail.updated_by_nama} · versi {detail.versi}</p>}
        </Card>

        <Card>
          <CardHeader title="Kertas & tata letak" icon={<LayoutTemplate />} />
          <FormGrid cols={2}>
            <Field label="Ukuran kertas" error={err.kertas} hint={def.kertas ? undefined : "Bawaan mengikuti Pengaturan → Dokumen → Ukuran kertas"}>
              <Select value={d.kertas} onChange={(e) => set("kertas", e.target.value)} options={opsiKertas} />
            </Field>
            <Field label="Orientasi">
              <Select value={d.orientasi} onChange={(e) => set("orientasi", e.target.value as "potret" | "lanskap")} options={[{ value: "potret", label: "Potret (tegak)" }, { value: "lanskap", label: "Lanskap (mendatar)" }]} />
            </Field>
            {d.kertas === "KUSTOM" && (
              <>
                <Field label="Lebar kustom (mm)" error={err.kustom_lebar}>
                  <AngkaInput value={d.kustom_lebar} onChange={(v) => set("kustom_lebar", v === "" ? 0 : v)} />
                </Field>
                <Field label="Tinggi kustom (mm)" hint="0 = gulungan (tinggi mengikuti isi)">
                  <AngkaInput value={d.kustom_tinggi} onChange={(v) => set("kustom_tinggi", v === "" ? 0 : v)} />
                </Field>
              </>
            )}
          </FormGrid>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(["atas", "kanan", "bawah", "kiri"] as const).map((k) => (
              <Field key={k} label={`Margin ${k} (mm)`} error={err[`margin.${k}`]}>
                <AngkaInput value={d.margin[k]} onChange={(v) => setMargin(k, v)} />
              </Field>
            ))}
          </div>
          {!layar && (
            <FormGrid cols={2} className="mt-4">
              <Field label="Font" hint="Kosong = bawaan (font Dokumen RS / font aplikasi)">
                <Select value={d.font} onChange={(e) => set("font", e.target.value)} options={registri.font.map((f) => ({ value: f, label: f || "Bawaan" }))} />
              </Field>
              <Field label="Ukuran huruf dasar (pt)" error={err.ukuran_font} hint={`Bawaan ${detail.bawaan.ukuran_font} pt — seluruh isi diskalakan proporsional`}>
                <AngkaInput value={d.ukuran_font} onChange={(v) => set("ukuran_font", v === "" ? detail.bawaan.ukuran_font : v)} />
              </Field>
              <Field label="Saran jumlah rangkap" hint="Ditampilkan di bilah cetak">
                <Select value={String(d.salinan)} onChange={(e) => set("salinan", Number(e.target.value))} options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `${n} rangkap` }))} />
              </Field>
              {d.label && (
                <Field label="Jumlah label per cetak" hint={def.label?.maks ? `Maksimal ${def.label.maks}` : undefined}>
                  <AngkaInput bulat value={d.label.jumlah} onChange={(v) => set("label", { jumlah: v === "" ? 1 : Math.max(1, Math.min(def.label?.maks ?? 200, v)) })} />
                </Field>
              )}
            </FormGrid>
          )}
        </Card>

        {!layar && !sempit && (
          <Card>
            <CardHeader title="Kop, judul & kaki dokumen" icon={<Type />} description="Placeholder: {nama_rs} {alamat_rs} {kota_rs} {telepon_rs} {kode_rs} {direktur} {judul} {nomor} {tanggal} {jam} {petugas}" />
            <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              <Switch checked={d.tampilkan_kop} onChange={(v) => set("tampilkan_kop", v)} label="Tampilkan kop surat" />
              <Switch checked={d.tampilkan_logo} onChange={(v) => set("tampilkan_logo", v)} label="Logo RS di kop" />
              <Switch checked={d.tampilkan_logo_kanan} onChange={(v) => set("tampilkan_logo_kanan", v)} label="Logo kanan di kop" />
              <Switch checked={d.tampilkan_judul} onChange={(v) => set("tampilkan_judul", v)} label="Tampilkan judul & nomor" />
              <Switch checked={d.tampilkan_qr} onChange={(v) => set("tampilkan_qr", v)} label="QR verifikasi keaslian" />
              <Switch checked={d.tampilkan_footer} onChange={(v) => set("tampilkan_footer", v)} label="Teks footer" />
              <Switch checked={d.nomor_halaman} onChange={(v) => set("nomor_halaman", v)} label="Nomor halaman (Halaman x dari y)" />
            </div>
            <FormGrid cols={2} className="mt-4">
              <Field label="Judul kustom" hint={`Kosong = judul bawaan${def.judul ? ` (${def.judul})` : " dokumen"}`} error={err.judul}>
                <Input value={d.judul} onChange={(e) => set("judul", e.target.value)} maxLength={150} placeholder={def.judul || "(dinamis)"} />
              </Field>
              <Field label="Watermark" hint='mis. "SALINAN", "ASLI", "ARSIP"' error={err.watermark}>
                <Input value={d.watermark} onChange={(e) => set("watermark", e.target.value)} maxLength={40} />
              </Field>
              <Field label="Teks footer" className="sm:col-span-2" hint="Bawaan dari Pengaturan → Dokumen" error={err.teks_footer}>
                <Input value={d.teks_footer} onChange={(e) => set("teks_footer", e.target.value)} maxLength={255} />
              </Field>
              <Field label="Baris kepala tambahan (di bawah judul)" hint="Satu baris per baris, maks 5" error={err.baris_header}>
                <Textarea rows={3} value={keBaris(d.baris_header)} onChange={(e) => set("baris_header", dariBaris(e.target.value))} placeholder="Dicetak oleh {petugas} pada {tanggal} {jam}" />
              </Field>
              <Field label="Baris kaki tambahan" hint="Satu baris per baris, maks 5" error={err.baris_footer}>
                <Textarea rows={3} value={keBaris(d.baris_footer)} onChange={(e) => set("baris_footer", dariBaris(e.target.value))} placeholder="{nama_rs} · {alamat_rs}" />
              </Field>
            </FormGrid>
          </Card>
        )}

        {!layar && !sempit && (
          <Card>
            <CardHeader title="Tanda tangan" icon={<PenLine />} />
            <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              <Switch checked={d.ttd.tampil_kota_tanggal} onChange={(v) => setTtd("tampil_kota_tanggal", v)} label='Baris "Kota, tanggal"' />
              <Switch checked={d.ttd.tampil_nama} onChange={(v) => setTtd("tampil_nama", v)} label="Nama penanda tangan" />
              <Switch checked={d.ttd.tampil_nip} onChange={(v) => setTtd("tampil_nip", v)} label="NIP" />
              <Switch checked={d.ttd.tampil_sip} onChange={(v) => setTtd("tampil_sip", v)} label="SIP" />
              <Switch checked={d.ttd.tte_qr} onChange={(v) => setTtd("tte_qr", v)} label="QR TTE di ruang tanda tangan" />
            </div>
            <Field label="Kota tanda tangan" className="mt-4" hint={`Kosong = Pengaturan → Dokumen (${settings.dokumen.kota_ttd || "belum diisi"})`}>
              <Input value={d.ttd.kota} onChange={(e) => setTtd("kota", e.target.value)} maxLength={80} />
            </Field>
            {d.ttd.blok.length > 0 && (
              <div className="mt-4 space-y-2">
                <p className="text-sm font-semibold">Penanda tangan pada dokumen</p>
                {d.ttd.blok.map((b, i) => (
                  <div key={b.asal} className="grid items-center gap-2 sm:grid-cols-[1fr_auto]">
                    <Input aria-label={`Label ${b.asal}`} value={b.label} placeholder={b.asal} onChange={(e) => setTtd("blok", d.ttd.blok.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} maxLength={120} />
                    <Switch checked={b.tampil} onChange={(v) => setTtd("blok", d.ttd.blok.map((x, j) => (j === i ? { ...x, tampil: v } : x)))} label="Tampil" />
                  </div>
                ))}
              </div>
            )}
            <div className="mt-4 space-y-2">
              <p className="text-sm font-semibold">Blok tanda tangan tambahan</p>
              {d.ttd.tambahan.map((t, i) => (
                <div key={i} className="grid items-center gap-2 sm:grid-cols-[1fr_1fr_auto]">
                  <Input aria-label="Jabatan" value={t.label} placeholder="mis. Mengetahui, Kepala Ruangan" onChange={(e) => setTtd("tambahan", d.ttd.tambahan.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} maxLength={120} />
                  <Input aria-label="Nama" value={t.nama} placeholder="Nama (opsional)" onChange={(e) => setTtd("tambahan", d.ttd.tambahan.map((x, j) => (j === i ? { ...x, nama: e.target.value } : x)))} maxLength={120} />
                  <Button variant="ghost" size="sm" icon={<Trash2 />} aria-label="Hapus" onClick={() => setTtd("tambahan", d.ttd.tambahan.filter((_, j) => j !== i))} />
                </div>
              ))}
              {d.ttd.tambahan.length < 4 && (
                <Button variant="outline" size="sm" icon={<Plus />} onClick={() => setTtd("tambahan", [...d.ttd.tambahan, { label: "", nama: "" }])}>
                  Tambah blok
                </Button>
              )}
            </div>
          </Card>
        )}

        {def.bagian.length > 0 && (
          <Card>
            <CardHeader title="Bagian yang ditampilkan" icon={<FileText />} />
            <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              {def.bagian.map((b) => (
                <Switch key={b.kode} checked={d.bagian[b.kode] !== false} onChange={(v) => set("bagian", { ...d.bagian, [b.kode]: v })} label={b.label} />
              ))}
            </div>
          </Card>
        )}
      </fieldset>

      <div className="min-w-0 space-y-3 2xl:sticky 2xl:top-20 2xl:self-start">
        <Card>
          <CardHeader title="Pratinjau langsung" description="Data contoh — tampilan mengikuti pengaturan di sebelah kiri." />
          <PratinjauDokumen cfg={cfg} def={def} settings={settings} />
          {!layar && ruteContoh && (
            <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-border pt-3">
              {/\[/.test(ruteContoh) && (
                <Field label="ID data nyata" className="w-36">
                  <Input value={idContoh} onChange={(e) => setIdContoh(e.target.value.replace(/\D/g, ""))} placeholder="mis. 12" inputMode="numeric" />
                </Field>
              )}
              <Button variant="outline" icon={<ExternalLink />} onClick={bukaNyata}>
                Pratinjau dokumen nyata (draf)
              </Button>
            </div>
          )}
        </Card>
        {readOnly && <Alert tone="info">Anda hanya dapat melihat format. Perubahan memerlukan izin &quot;Pengaturan · Format Dokumen&quot;.</Alert>}
      </div>

      {!readOnly && (
        <div className="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary-200 bg-surface px-5 py-3 shadow-pop 2xl:col-span-2 dark:border-primary-800">
          <p className="text-sm font-semibold">{dirty ? "Ada perubahan yang belum disimpan." : "Tidak ada perubahan."}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" icon={<RotateCcw />} onClick={() => void onReset()} disabled={detail.versi === 0 || reset.isPending}>
              Kembalikan default
            </Button>
            <Button variant="outline" onClick={() => setD(asal)} disabled={!dirty}>
              Batalkan
            </Button>
            <Button icon={<Save />} onClick={() => void onSimpan()} loading={simpan.isPending} disabled={!dirty}>
              Simpan
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
