"use client";

/** EDITOR FORMAT SATU EKSPOR DATA (server / laporan / browser) + pratinjau. */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Columns3, Download, FileSpreadsheet, Plus, RotateCcw, Save, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { FORMAT_RUPIAH_EXCEL, kolomEksporTerakhir, namaBerkas, teksTanggal, type FormatEkspor } from "@/lib/format-dokumen";
import { toastGagal } from "@/lib/umpan-balik";
import { hariIni } from "@/lib/download";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, Spinner, ErrorState } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { selisih, useDetailEkspor, useSimpanFormat, type DetailEkspor, type Registri } from "./api";

const SUMBER: Record<string, string> = { semua: "Semua ekspor", server: "Ekspor server (streaming)", laporan: "Laporan manajemen", klien: "Ekspor di browser" };

export function EditorEkspor({ kode, registri, readOnly }: { kode: string; registri: Registri; readOnly?: boolean }) {
  const detail = useDetailEkspor(kode);
  if (detail.isLoading) return <Spinner />;
  if (detail.error || !detail.data) return <ErrorState message="Gagal memuat format ekspor" error={detail.error} onRetry={() => void detail.refetch()} />;
  return <Isi key={`${kode}:${detail.data.versi}:${detail.data.updated_at}`} detail={detail.data} registri={registri} readOnly={readOnly} />;
}

function Isi({ detail, registri, readOnly }: { detail: DetailEkspor; registri: Registri; readOnly?: boolean }) {
  const def = detail.definisi;
  const semua = def.sumber === "semua";
  const asal = useMemo(() => structuredClone(detail.efektif), [detail.efektif]);
  const [d, setD] = useState<FormatEkspor>(asal);
  const [err, setErr] = useState<Record<string, string>>({});
  const [kolomAsli, setKolomAsli] = useState<{ key: string; header: string }[]>(def.kolom ?? []);
  const [memuat, setMemuat] = useState(false);
  const { simpan, reset } = useSimpanFormat("ekspor");
  const confirm = useConfirm();
  const set = <K extends keyof FormatEkspor>(k: K, v: FormatEkspor[K]) => setD((p) => ({ ...p, [k]: v }));
  const dirty = JSON.stringify(d) !== JSON.stringify(asal);

  const onSimpan = async () => {
    setErr({});
    try {
      await simpan.mutateAsync({ kode: def.kode, nilai: selisih(detail.bawaan, { ...d, baris_tambahan: d.baris_tambahan.filter((x) => x.trim()) }), versi: detail.versi });
      toast.success(`Format ekspor "${def.nama}" disimpan`);
    } catch (e) {
      toastGagal(e, { setFields: setErr, judul: "Gagal menyimpan format ekspor" });
    }
  };
  const onReset = async () => {
    if (!(await confirm({ title: "Kembalikan format bawaan?", description: `Pengaturan khusus ekspor "${def.nama}" dihapus.`, tone: "danger", confirmText: "Kembalikan default" }))) return;
    try {
      await reset.mutateAsync(def.kode);
      toast.success("Format ekspor dikembalikan ke bawaan");
    } catch (e) {
      toastGagal(e);
    }
  };
  const muatKolom = async () => {
    setMemuat(true);
    try {
      const k = def.sumber === "server" ? await api.get<{ key: string; header: string }[]>(`/format-dokumen/ekspor/${encodeURIComponent(def.kode)}/kolom`) : kolomEksporTerakhir(def.kode);
      if (!k.length) toast.info("Belum ada daftar kolom. Lakukan ekspor laporan ini sekali di browser ini, lalu muat lagi — atau tambahkan kolom manual (kunci/judul asli).");
      setKolomAsli(k);
      const ada = new Set(d.kolom.map((c) => c.key));
      set("kolom", [...d.kolom, ...k.filter((c) => !ada.has(c.key)).map((c) => ({ key: c.key, label: "", tampil: true }))]);
    } catch (e) {
      toastGagal(e);
    } finally {
      setMemuat(false);
    }
  };
  const pindah = (i: number, arah: -1 | 1) => {
    const a = [...d.kolom];
    const j = i + arah;
    if (j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j], a[i]];
    set("kolom", a);
  };
  const judulAsli = (key: string) => kolomAsli.find((c) => c.key === key)?.header ?? key;

  const contohBerkas = namaBerkas(d.nama_berkas, { berkas: `${def.awalan[0] ?? def.kode}-${hariIni()}`, modul: def.kode, judul: d.judul || def.nama, rs: "RSU", kode_rs: "1234567", pengguna: "admin" });
  const kolomPratinjau = d.kolom.length ? d.kolom.filter((c) => c.tampil).map((c) => c.label || judulAsli(c.key)) : ["Kolom asli 1", "Kolom asli 2", "…"];

  return (
    <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <fieldset disabled={readOnly} className="min-w-0 space-y-5">
        <Card>
          <CardHeader
            title={def.nama}
            description={semua ? "Berlaku untuk SEMUA ekspor, kecuali field yang diatur khusus pada ekspor tertentu." : `Awalan nama berkas: ${def.awalan.join(", ") || def.kode}`}
            actions={
              <div className="flex flex-wrap gap-2">
                {detail.versi > 0 ? <Badge tone="warning">Diubah</Badge> : <Badge>Bawaan</Badge>}
                <Badge tone="info">{SUMBER[def.sumber]}</Badge>
              </div>
            }
          />
        </Card>

        <Card>
          <CardHeader title="Berkas & judul" icon={<FileSpreadsheet />} description={`Placeholder: ${Object.keys(registri.placeholder_ekspor).join(" ")}`} />
          <FormGrid cols={2}>
            <Field label="Pola nama berkas" className="sm:col-span-2" error={err.nama_berkas} hint={<>Contoh hasil: <b className="font-mono">{contohBerkas}.xlsx</b></>}>
              <Input value={d.nama_berkas} onChange={(e) => set("nama_berkas", e.target.value)} maxLength={120} className="font-mono" />
            </Field>
            {!semua && (
              <>
                <Field label="Judul laporan" hint="Kosong = judul bawaan" error={err.judul}>
                  <Input value={d.judul} onChange={(e) => set("judul", e.target.value)} maxLength={150} placeholder={def.nama} />
                </Field>
                <Field label="Nama sheet" hint="Maks 31 karakter" error={err.judul_sheet}>
                  <Input value={d.judul_sheet} onChange={(e) => set("judul_sheet", e.target.value)} maxLength={31} />
                </Field>
              </>
            )}
          </FormGrid>
          <div className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-2">
            <Switch checked={d.header_identitas} onChange={(v) => set("header_identitas", v)} label="Baris identitas RS (nama & alamat)" />
            <Switch checked={d.header_periode} onChange={(v) => set("header_periode", v)} label="Baris periode / keterangan" />
            <Switch checked={d.header_dicetak} onChange={(v) => set("header_dicetak", v)} label="Baris diekspor oleh & tanggal" />
            <Switch checked={d.header_filter} onChange={(v) => set("header_filter", v)} label="Baris filter (ekspor server)" />
          </div>
          <Field label="Baris kepala tambahan" className="mt-4" hint="Satu per baris, maks 3. Placeholder: {nama_rs} {alamat_rs} {kode_rs} {pengguna} {judul} {tanggal}" error={err.baris_tambahan}>
            <Textarea rows={2} value={d.baris_tambahan.join("\n")} onChange={(e) => set("baris_tambahan", e.target.value.split("\n").slice(0, 3))} />
          </Field>
        </Card>

        <Card>
          <CardHeader title="Format angka, tanggal & lembar kerja" icon={<Download />} />
          <FormGrid cols={3}>
            <Field label="Tanggal">
              <Select value={d.format_tanggal} onChange={(e) => set("format_tanggal", e.target.value)} options={registri.format_tanggal.map((f) => ({ value: f, label: `${f} (${teksTanggal("2026-11-04", f)})` }))} />
            </Field>
            <Field label="Angka">
              <Select value={d.format_angka} onChange={(e) => set("format_angka", e.target.value)} options={registri.format_angka.map((f) => ({ value: f, label: f }))} />
            </Field>
            <Field label="Rupiah">
              <Select value={d.format_rupiah} onChange={(e) => set("format_rupiah", e.target.value)} options={registri.format_rupiah.map((f) => ({ value: f, label: f }))} />
            </Field>
            <Field label="Pemisah CSV bawaan">
              <Select value={d.pemisah_csv} onChange={(e) => set("pemisah_csv", e.target.value as "," | ";")} options={[{ value: ",", label: "Koma ( , )" }, { value: ";", label: "Titik koma ( ; ) — Excel Indonesia" }]} />
            </Field>
            <Field label="Desimal di CSV">
              <Select value={d.desimal_csv} onChange={(e) => set("desimal_csv", e.target.value as "titik" | "koma")} options={[{ value: "titik", label: "Titik (1250.5)" }, { value: "koma", label: "Koma (1250,5)" }]} />
            </Field>
            <Field label="Orientasi cetak / PDF">
              <Select value={d.orientasi_cetak} onChange={(e) => set("orientasi_cetak", e.target.value as "potret" | "lanskap")} options={[{ value: "lanskap", label: "Lanskap" }, { value: "potret", label: "Potret" }]} />
            </Field>
          </FormGrid>
          <div className="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-2">
            <Switch checked={d.bekukan_header} onChange={(v) => set("bekukan_header", v)} label="Bekukan baris judul kolom" />
            <Switch checked={d.lebar_otomatis} onChange={(v) => set("lebar_otomatis", v)} label="Lebar kolom otomatis" />
            <Switch checked={d.filter_otomatis} onChange={(v) => set("filter_otomatis", v)} label="Filter otomatis" />
            <Switch checked={d.baris_total} onChange={(v) => set("baris_total", v)} label="Baris TOTAL (ekspor browser)" />
            <Switch checked={d.identitas_di_csv} onChange={(v) => set("identitas_di_csv", v)} label="Baris judul/identitas juga di CSV" />
          </div>
        </Card>

        {!semua && (
          <Card>
            <CardHeader
              title="Kolom"
              icon={<Columns3 />}
              description="Urutkan, ganti judul, atau sembunyikan kolom. Kosong = semua kolom asli."
              actions={
                <Button variant="outline" size="sm" onClick={() => void muatKolom()} loading={memuat}>
                  Muat kolom
                </Button>
              }
            />
            <div className="space-y-2">
              {d.kolom.map((c, i) => (
                <div key={c.key} className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto]">
                  <p className="truncate font-mono text-xs" title={c.key}>
                    {c.key} <span className="font-sans text-muted">{judulAsli(c.key) !== c.key ? `· ${judulAsli(c.key)}` : ""}</span>
                  </p>
                  <Input aria-label={`Judul kolom ${c.key}`} value={c.label} placeholder={judulAsli(c.key)} onChange={(e) => set("kolom", d.kolom.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} maxLength={80} />
                  <Switch checked={c.tampil} onChange={(v) => set("kolom", d.kolom.map((x, j) => (j === i ? { ...x, tampil: v } : x)))} label="Tampil" />
                  <div className="flex gap-1">
                    <Button variant="ghost" size="xs" icon={<ArrowUp />} aria-label="Naik" onClick={() => pindah(i, -1)} />
                    <Button variant="ghost" size="xs" icon={<ArrowDown />} aria-label="Turun" onClick={() => pindah(i, 1)} />
                    <Button variant="ghost" size="xs" icon={<Trash2 />} aria-label="Hapus aturan" onClick={() => set("kolom", d.kolom.filter((_, j) => j !== i))} />
                  </div>
                </div>
              ))}
              <TambahKolom onTambah={(key) => !d.kolom.some((c) => c.key === key) && set("kolom", [...d.kolom, { key, label: "", tampil: true }])} />
              <Field label="Kolom yang tidak tercantum di daftar">
                <Select value={d.kolom_lain} onChange={(e) => set("kolom_lain", e.target.value as "tampil" | "sembunyi")} options={[{ value: "tampil", label: "Tetap ditampilkan di belakang" }, { value: "sembunyi", label: "Disembunyikan" }]} />
              </Field>
            </div>
          </Card>
        )}
      </fieldset>

      <div className="min-w-0 space-y-3 2xl:sticky 2xl:top-20 2xl:self-start">
        <Card>
          <CardHeader title="Pratinjau lembar Excel" description={`${contohBerkas}.xlsx`} />
          <div className="overflow-x-auto rounded-lg border border-border bg-white p-3 text-[12px] text-black">
            <p className="font-bold">{(d.judul || def.nama).toUpperCase()}</p>
            {d.header_identitas && <p className="italic text-black/60">RSU Contoh — Jl. Contoh No. 1, Kota</p>}
            {d.header_periode && <p className="italic text-black/60">Periode 01-11-2026 s.d. 30-11-2026</p>}
            {d.header_dicetak && <p className="italic text-black/60">Diekspor {new Date().toLocaleString("id-ID")} oleh Administrator</p>}
            {d.baris_tambahan.filter(Boolean).map((b, i) => (
              <p key={i} className="italic text-black/60">
                {b}
              </p>
            ))}
            <table className="mt-2 border-collapse">
              <thead>
                <tr>
                  {kolomPratinjau.map((h, i) => (
                    <th key={i} className="whitespace-nowrap border border-white px-2 py-1 text-white" style={{ background: "#0E7C86" }}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
            </table>
            <p className="mt-2 text-black/60">
              Contoh nilai: tanggal <b>{teksTanggal("2026-11-04", d.format_tanggal)}</b> · angka <b>{d.format_angka}</b> · rupiah <b>{FORMAT_RUPIAH_EXCEL[d.format_rupiah]?.split(";")[0]}</b> · CSV pemisah <b>{d.pemisah_csv}</b>
            </p>
          </div>
        </Card>
        {readOnly && <Alert tone="info">Anda hanya dapat melihat format.</Alert>}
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

function TambahKolom({ onTambah }: { onTambah: (key: string) => void }) {
  const [v, setV] = useState("");
  return (
    <div className="flex gap-2">
      <Input aria-label="Kunci atau judul kolom" value={v} onChange={(e) => setV(e.target.value)} placeholder="Kunci / judul kolom asli (mis. no_rm atau No. RM)" maxLength={80} />
      <Button
        variant="outline"
        icon={<Plus />}
        onClick={() => {
          if (v.trim()) onTambah(v.trim());
          setV("");
        }}
      >
        Tambah
      </Button>
    </div>
  );
}
