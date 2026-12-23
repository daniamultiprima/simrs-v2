"use client";

/**
 * INVENTARIS ALAT — alat kesehatan & non-medis, status kondisi, kalibrasi,
 * pemeliharaan preventif, dan riwayat perbaikan. Label QR bisa dicetak untuk
 * ditempel di alat (dipindai untuk membuka riwayat alat).
 */
import { useState } from "react";
import { toast } from "sonner";
import { Gauge, Plus, QrCode as QrIcon, Wrench, ShieldCheck, ClipboardCheck, FileText, Trash2, AlertTriangle } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggalSingkat, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { useQuery } from "@tanstack/react-query";
import { PageHeader, Card, DescList, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch, Textarea, Checkbox } from "@/components/ui/input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Drawer, Modal } from "@/components/ui/modal";
import { Combobox } from "@/components/ui/combobox";
import { Spinner, EmptyState, Alert } from "@/components/ui/feedback";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { FileDropzone } from "@/components/media/file-dropzone";
import { MediaViewer } from "@/components/media/media-viewer-lazy";
import type { MediaFile } from "@/components/media/types";
import { useAlat, useAlatList, useAlatMutation, type Alat, type RingkasanAlat } from "./api";
import { KalibrasiBadge, PemeliharaanBadge, STATUS_ALAT, STATUS_WO } from "./ui";
import { AngkaInput, UangInput } from "@/components/ui/standar-input";

const KATEGORI = [{ value: "ALKES", label: "Alat kesehatan" }, { value: "NON_MEDIS", label: "Non-medis" }, { value: "IT", label: "Perangkat IT" }, { value: "KENDARAAN", label: "Kendaraan" }, { value: "LAINNYA", label: "Lainnya" }];
type Vals = Record<string, string | number | boolean | null>;

type AlatFormProps = { open: boolean; onOpenChange: (o: boolean) => void; row: Alat | null; onSaved: (a: Alat) => void };

function AlatForm(props: AlatFormProps) {
  return props.open ? <AlatFormBody key={props.row?.id ?? "baru"} {...props} /> : null;
}

function AlatFormBody({ open, onOpenChange, row, onSaved }: AlatFormProps) {
  const [v, setV] = useState<Vals>(() =>
    // Angka dari API → number (string numerik Postgres "1.500" bisa terbaca 1500 oleh AngkaInput).
    row ? ({ ...row, wajib_kalibrasi: Boolean(row.wajib_kalibrasi), nilai_perolehan: row.nilai_perolehan == null ? "" : Number(row.nilai_perolehan), interval_pemeliharaan_hari: row.interval_pemeliharaan_hari == null ? "" : Number(row.interval_pemeliharaan_hari), interval_kalibrasi_bulan: row.interval_kalibrasi_bulan == null ? "" : Number(row.interval_kalibrasi_bulan) } as unknown as Vals) : { kategori: "ALKES", sumber_perolehan: "PEMBELIAN", status: "BAIK", interval_kalibrasi_bulan: 12, wajib_kalibrasi: false, nilai_perolehan: 0 },
  );
  const [err, setErr] = useState<Record<string, string>>({});
  const bind = (k: string) => ({ value: (v[k] ?? "") as string, onChange: (e: { target: { value: string } }) => setV((p) => ({ ...p, [k]: e.target.value })) });
  const save = useAlatMutation<void>(row ? "patch" : "post", () => (row ? `/alat/${row.id}` : "/alat"), () => {
    const keys = ["kode", "nama", "kategori", "merk", "tipe", "no_seri", "no_izin_edar", "kelas_risiko", "unit_id", "tanggal_perolehan", "nilai_perolehan", "sumber_perolehan", "pemasok_id", "garansi_sampai", "status", "interval_pemeliharaan_hari", "wajib_kalibrasi", "interval_kalibrasi_bulan", "catatan"];
    return Object.fromEntries(keys.map((k) => [k, v[k] === "" || v[k] === undefined ? null : v[k]]));
  });
  const submit = async () => {
    // Validasi angka di klien (dulu <input type="number"> + min/max hanya petunjuk; NaN → null diam-diam).
    const bulat = (x: unknown, min: number, maks: number) => x === "" || x === null || x === undefined || (Number.isInteger(x) && Number(x) >= min && Number(x) <= maks);
    const galat: Record<string, string> = {};
    if (!bulat(v.interval_pemeliharaan_hari, 1, 3650)) galat.interval_pemeliharaan_hari = "Bilangan bulat ≥ 1, atau kosongkan";
    if (!bulat(v.interval_kalibrasi_bulan, 1, 120)) galat.interval_kalibrasi_bulan = "Bilangan bulat 1–120";
    if (Object.keys(galat).length) return setErr(galat);
    try {
      const a = (await save.mutateAsync()) as Alat;
      toast.success("Data alat tersimpan");
      onOpenChange(false);
      onSaved(a);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  const f = (k: string, label: string, props: Record<string, unknown> = {}, cls?: string) => (
    <Field label={label} error={err[k]} required={Boolean(props.required)} className={cls}>
      <Input {...bind(k)} invalid={Boolean(err[k])} {...props} />
    </Field>
  );
  return (
    <Drawer open={open} onOpenChange={onOpenChange} dismissable={false} width="max-w-3xl" title={row ? `Ubah alat — ${row.kode}` : "Alat baru"} onSubmit={submit} footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={save.isPending}>Simpan</Button></>}>
      <div className="space-y-8">
        <FormSection title="Identitas alat">
          <FormGrid cols={3}>
            {f("kode", "Kode inventaris", { required: true })}
            {f("nama", "Nama alat", { required: true }, "sm:col-span-2")}
            <Field label="Kategori"><Select {...bind("kategori")} options={KATEGORI} /></Field>
            {f("merk", "Merk")}
            {f("tipe", "Tipe / model")}
            {f("no_seri", "No. seri")}
            {f("no_izin_edar", "No. izin edar (AKL/AKD)")}
            <Field label="Kelas risiko alkes"><Select {...bind("kelas_risiko")} placeholder="—" options={["A", "B", "C", "D"].map((k) => ({ value: k, label: `Kelas ${k}` }))} /></Field>
          </FormGrid>
        </FormSection>
        <FormSection title="Lokasi & perolehan">
          <FormGrid cols={3}>
            <Field label="Lokasi / unit"><Combobox<number> endpoint="/master/unit/options" value={(v.unit_id as number) ?? null} initialLabel={row?.unit_nama ?? undefined} onChange={(x) => setV((p) => ({ ...p, unit_id: x }))} /></Field>
            {f("tanggal_perolehan", "Tanggal perolehan", { type: "date" })}
            {/* Rupiah format Indonesia ("25.000.000"); input type=number membaca titik sebagai desimal. */}
            <Field label="Nilai perolehan" error={err.nilai_perolehan}><UangInput value={(v.nilai_perolehan ?? "") as number | ""} onChange={(x) => setV((p) => ({ ...p, nilai_perolehan: x === "" ? 0 : x }))} invalid={Boolean(err.nilai_perolehan)} /></Field>
            <Field label="Sumber"><Select {...bind("sumber_perolehan")} options={["PEMBELIAN", "HIBAH", "KSO", "SEWA", "LAINNYA"].map((s) => ({ value: s, label: s }))} /></Field>
            <Field label="Pemasok"><Combobox<number> endpoint="/logistik/pemasok/options" value={(v.pemasok_id as number) ?? null} initialLabel={row?.pemasok_nama ?? undefined} onChange={(x) => setV((p) => ({ ...p, pemasok_id: x }))} /></Field>
            {f("garansi_sampai", "Garansi sampai", { type: "date" })}
          </FormGrid>
        </FormSection>
        <FormSection title="Pemeliharaan & kalibrasi">
          <FormGrid cols={3}>
            <Field label="Interval preventif (hari)" error={err.interval_pemeliharaan_hari}>
              <AngkaInput bulat trailing="hari" placeholder="kosong = tidak terjadwal" value={(v.interval_pemeliharaan_hari ?? "") as number | ""} onChange={(x) => setV((p) => ({ ...p, interval_pemeliharaan_hari: x }))} invalid={Boolean(err.interval_pemeliharaan_hari)} />
            </Field>
            <Field label="Wajib kalibrasi"><Switch checked={Boolean(v.wajib_kalibrasi)} onChange={(c) => setV((p) => ({ ...p, wajib_kalibrasi: c }))} label={v.wajib_kalibrasi ? "Ya" : "Tidak"} /></Field>
            <Field label="Interval kalibrasi (bulan)" error={err.interval_kalibrasi_bulan}>
              <AngkaInput bulat trailing="bulan" value={(v.interval_kalibrasi_bulan ?? "") as number | ""} onChange={(x) => setV((p) => ({ ...p, interval_kalibrasi_bulan: x }))} invalid={Boolean(err.interval_kalibrasi_bulan)} />
            </Field>
            {row && <Field label="Kondisi"><Select {...bind("status")} options={["BAIK", "RUSAK_RINGAN", "RUSAK_BERAT", "DIPERBAIKI"].map((s) => ({ value: s, label: STATUS_ALAT[s].label }))} /></Field>}
            <Field label="Catatan" className="sm:col-span-3"><Textarea rows={2} {...bind("catatan")} /></Field>
          </FormGrid>
        </FormSection>
      </div>
    </Drawer>
  );
}

function AlatDetail({ id, onClose, onEdit }: { id: number | null; onClose: () => void; onEdit: (a: Alat) => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { data: a, isLoading, refetch } = useAlat(id);
  const [tab, setTab] = useState("info");
  const [pm, setPm] = useState<Vals>({ jenis: "PREVENTIF", tanggal: toInputDate(), hasil: "BAIK", pelaksana: "", catatan: "" });
  const [kal, setKal] = useState<Vals>({ tanggal: toInputDate(), lembaga: "", no_sertifikat: "", berlaku_sampai: "", hasil: "LAIK", biaya: 0 });
  const [sertifikat, setSertifikat] = useState<File | null>(null);
  const [lihat, setLihat] = useState<MediaFile | null>(null);
  const [lapor, setLapor] = useState(false);
  const kelola = can("alat.kelola");

  /** Saran masa berlaku = tanggal kalibrasi + interval (bulan) - 1 hari. */
  const saranBerlaku = (tgl: string) => {
    if (!a || !tgl) return "";
    const d = new Date(`${tgl}T00:00:00`);
    d.setMonth(d.getMonth() + a.interval_kalibrasi_bulan);
    d.setDate(d.getDate() - 1);
    return toInputDate(d);
  };
  // Field "Berlaku sampai" menampilkan saran otomatis bila belum diubah — nilai yang dikirim harus sama dengan yang tampil.
  const berlakuKal = () => (kal.berlaku_sampai as string) || saranBerlaku(kal.tanggal as string);

  const simpanPm = useAlatMutation<void>("post", () => `/alat/${id}/pemeliharaan`, () => pm);
  const simpanKal = useAlatMutation<void>("post", () => `/alat/${id}/kalibrasi`, () => ({ ...kal, berlaku_sampai: berlakuKal() }));
  const hapus = useAlatMutation<string>("delete", () => `/alat/${id}`, (alasan) => ({ alasan }));

  const submitKal = async () => {
    if (!String(kal.lembaga ?? "").trim() || !berlakuKal()) return toast.error("Lembaga & masa berlaku wajib diisi");
    try {
      const r = (await simpanKal.mutateAsync()) as { id: number };
      if (sertifikat) {
        const fd = new FormData();
        fd.append("file", sertifikat);
        fd.append("entitas", "alat_kalibrasi");
        fd.append("entitas_id", String(r.id));
        fd.append("keterangan", `Sertifikat kalibrasi ${kal.no_sertifikat || ""}`.trim());
        await api.upload("/lampiran", fd);
      }
      toast.success("Kalibrasi tercatat");
      setSertifikat(null);
      setKal((k) => ({ ...k, lembaga: "", no_sertifikat: "" }));
      refetch();
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <>
      <Drawer
        open={Boolean(id)}
        onOpenChange={(o) => !o && onClose()}
        width="max-w-4xl"
        title={a ? `${a.kode} — ${a.nama}` : "Detail alat"}
        description={a ? `${a.merk ?? ""} ${a.tipe ?? ""} · ${a.unit_nama ?? "tanpa lokasi"}` : undefined}
        footer={
          a && (
            <>
              {kelola && <Button variant="danger-ghost" icon={<Trash2 />} onClick={async () => { const r = await confirm({ title: "Hapus aset dari inventaris?", description: "Riwayat tetap disimpan.", tone: "danger", reason: true, reasonLabel: "Alasan penghapusan (mis. rusak berat & dimusnahkan, dihibahkan)" }); if (r && typeof r === "object") { try { await hapus.mutateAsync(r.reason); toast.success("Aset dihapus dari inventaris"); onClose(); } catch (e) { toastGagal(e); } } }}>Hapus aset</Button>}
              <Button variant="outline" icon={<Wrench />} onClick={() => setLapor(true)}>Lapor kerusakan</Button>
              {kelola && <Button onClick={() => onEdit(a)}>Ubah data</Button>}
            </>
          )
        }
      >
        {isLoading || !a ? <Spinner /> : (
          <Tabs value={tab} onValueChange={setTab} items={[{ value: "info", label: "Info" }, { value: "kalibrasi", label: "Kalibrasi", icon: <Gauge /> }, { value: "pemeliharaan", label: "Pemeliharaan", icon: <ShieldCheck /> }, { value: "perbaikan", label: "Perbaikan", icon: <Wrench />, badge: a.wo_terbuka ? <Badge tone="warning">{a.wo_terbuka}</Badge> : null }]}>
            <TabPanel value="info">
              {(a.kalibrasi.status === "KEDALUWARSA" || a.kalibrasi.status === "TIDAK_LAIK") && <Alert tone="danger" className="mb-4" title="Alat tidak boleh dipakai">Kalibrasi {a.kalibrasi.status === "TIDAK_LAIK" ? "dinyatakan tidak laik" : "sudah kedaluwarsa"}. Jadwalkan kalibrasi ulang.</Alert>}
              <DescList cols={3} items={[
                { label: "Kondisi", value: <StatusBadge status={a.status} map={STATUS_ALAT} /> },
                { label: "Kalibrasi", value: <KalibrasiBadge k={a.kalibrasi} /> },
                { label: "Pemeliharaan", value: <PemeliharaanBadge p={a.pemeliharaan} /> },
                { label: "Kategori", value: KATEGORI.find((k) => k.value === a.kategori)?.label },
                { label: "No. seri", value: a.no_seri },
                { label: "Izin edar", value: a.no_izin_edar },
                { label: "Kelas risiko", value: a.kelas_risiko ? `Kelas ${a.kelas_risiko}` : "-" },
                { label: "Perolehan", value: `${tanggalSingkat(a.tanggal_perolehan)} · ${a.sumber_perolehan}` },
                { label: "Nilai", value: rupiah(a.nilai_perolehan) },
                { label: "Pemasok", value: a.pemasok_nama },
                { label: "Garansi", value: tanggalSingkat(a.garansi_sampai) },
                { label: "Jadwal preventif berikutnya", value: tanggalSingkat(a.pemeliharaan.jadwal) },
              ]} />
              {a.catatan && <p className="mt-4 whitespace-pre-wrap text-sm text-muted">{a.catatan}</p>}
            </TabPanel>

            <TabPanel value="kalibrasi">
              {kelola && (
                <Card className="mb-5">
                  <p className="mb-3 font-bold">Catat kalibrasi / uji</p>
                  <FormGrid cols={3}>
                    <Field label="Tanggal" required><Input type="date" max={toInputDate()} value={kal.tanggal as string} onChange={(e) => setKal((k) => ({ ...k, tanggal: e.target.value, berlaku_sampai: saranBerlaku(e.target.value) }))} /></Field>
                    <Field label="Lembaga penguji" required className="sm:col-span-2"><Input value={kal.lembaga as string} onChange={(e) => setKal((k) => ({ ...k, lembaga: e.target.value }))} placeholder="mis. LPFK / laboratorium kalibrasi terakreditasi" /></Field>
                    <Field label="No. sertifikat"><Input value={kal.no_sertifikat as string} onChange={(e) => setKal((k) => ({ ...k, no_sertifikat: e.target.value }))} /></Field>
                    <Field label="Berlaku sampai" required><Input type="date" value={berlakuKal()} onChange={(e) => setKal((k) => ({ ...k, berlaku_sampai: e.target.value }))} /></Field>
                    <Field label="Hasil"><Select value={kal.hasil as string} onChange={(e) => setKal((k) => ({ ...k, hasil: e.target.value }))} options={[{ value: "LAIK", label: "Laik pakai" }, { value: "TIDAK_LAIK", label: "Tidak laik pakai" }]} /></Field>
                    <Field label="Biaya"><UangInput value={kal.biaya as number} onChange={(v) => setKal((k) => ({ ...k, biaya: v === "" ? 0 : v }))} /></Field>
                    <Field label="Sertifikat (PDF/foto)" className="sm:col-span-2">
                      {sertifikat ? <div className="flex items-center gap-2 text-sm"><FileText className="size-4" />{sertifikat.name}<Button size="xs" variant="ghost" onClick={() => setSertifikat(null)}>Ganti</Button></div> : <FileDropzone accept="application/pdf,image/png,image/jpeg" maxSizeMb={10} onFiles={(fs) => setSertifikat(fs[0] ?? null)} />}
                    </Field>
                  </FormGrid>
                  <div className="mt-4 flex justify-end"><Button icon={<ClipboardCheck />} loading={simpanKal.isPending} onClick={submitKal}>Simpan kalibrasi</Button></div>
                </Card>
              )}
              {a.riwayat?.kalibrasi.length ? (
                <ul className="space-y-2">
                  {a.riwayat.kalibrasi.map((k) => (
                    <li key={k.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3 text-sm">
                      <div><p className="font-semibold">{tanggalSingkat(k.tanggal)} · {k.lembaga}</p><p className="text-xs text-muted">Sertifikat {k.no_sertifikat ?? "-"} · berlaku s.d. {tanggalSingkat(k.berlaku_sampai)}{k.biaya ? ` · ${rupiah(k.biaya)}` : ""}</p></div>
                      <div className="flex items-center gap-2">
                        <Badge tone={k.hasil === "LAIK" ? "success" : "danger"}>{k.hasil === "LAIK" ? "Laik" : "Tidak laik"}</Badge>
                        {k.sertifikat_id && <Button size="xs" variant="outline" icon={<FileText />} onClick={() => setLihat({ url: `/api/v1/lampiran/${k.sertifikat_id}`, name: `Sertifikat ${k.no_sertifikat ?? ""}`, mime: k.sertifikat_mime ?? "application/pdf" })}>Lihat</Button>}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : <EmptyState title="Belum ada riwayat kalibrasi" />}
            </TabPanel>

            <TabPanel value="pemeliharaan">
              {kelola && (
                <Card className="mb-5">
                  <FormGrid cols={4}>
                    <Field label="Jenis"><Select value={pm.jenis as string} onChange={(e) => setPm((p) => ({ ...p, jenis: e.target.value }))} options={[{ value: "PREVENTIF", label: "Pemeliharaan preventif" }, { value: "UJI_FUNGSI", label: "Uji fungsi" }]} /></Field>
                    <Field label="Tanggal"><Input type="date" max={toInputDate()} value={pm.tanggal as string} onChange={(e) => setPm((p) => ({ ...p, tanggal: e.target.value }))} /></Field>
                    <Field label="Pelaksana" required><Input value={pm.pelaksana as string} onChange={(e) => setPm((p) => ({ ...p, pelaksana: e.target.value }))} placeholder="Teknisi / vendor" /></Field>
                    <Field label="Hasil"><Select value={pm.hasil as string} onChange={(e) => setPm((p) => ({ ...p, hasil: e.target.value }))} options={[{ value: "BAIK", label: "Baik" }, { value: "PERLU_PERBAIKAN", label: "Perlu perbaikan" }]} /></Field>
                    <Field label="Catatan" className="sm:col-span-3"><Input value={pm.catatan as string} onChange={(e) => setPm((p) => ({ ...p, catatan: e.target.value }))} /></Field>
                    <div className="flex items-end"><Button className="w-full" loading={simpanPm.isPending} onClick={async () => { if (!pm.pelaksana) return toast.error("Isi pelaksana"); try { await simpanPm.mutateAsync(); toast.success("Tercatat"); setPm((p) => ({ ...p, catatan: "" })); } catch (e) { toastGagal(e); } }}>Simpan</Button></div>
                  </FormGrid>
                </Card>
              )}
              {a.riwayat?.pemeliharaan.length ? (
                <DataTable rows={a.riwayat.pemeliharaan} rowKey={(m) => m.id} columns={[
                  { key: "tgl", header: "Tanggal", cell: (m) => tanggalSingkat(m.tanggal) },
                  { key: "jenis", header: "Jenis", cell: (m) => (m.jenis === "PREVENTIF" ? "Preventif" : "Uji fungsi") },
                  { key: "pel", header: "Pelaksana", cell: (m) => m.pelaksana },
                  { key: "hasil", header: "Hasil", cell: (m) => <Badge tone={m.hasil === "BAIK" ? "success" : "warning"}>{m.hasil === "BAIK" ? "Baik" : "Perlu perbaikan"}</Badge> },
                  { key: "cat", header: "Catatan", hideOnMobile: true, cell: (m) => <span className="text-muted">{m.catatan ?? "-"}</span> },
                ]} />
              ) : <EmptyState title="Belum ada riwayat pemeliharaan" />}
            </TabPanel>

            <TabPanel value="perbaikan">
              {a.riwayat?.perbaikan.length ? (
                <ul className="space-y-2">
                  {a.riwayat.perbaikan.map((w) => (
                    <li key={w.id} className="rounded-xl border border-border p-3 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2"><b>{w.no_wo}</b><StatusBadge status={w.status} map={STATUS_WO} /></div>
                      <p className="mt-1">{w.keluhan}</p>
                      <p className="text-xs text-muted">{tanggalJam(w.dilaporkan_at)} · {w.pelapor_nama}{w.tindakan ? ` · ${w.tindakan}` : ""}{w.downtime_menit != null ? ` · downtime ${angka(Math.round(w.downtime_menit / 60))} jam` : ""}</p>
                    </li>
                  ))}
                </ul>
              ) : <EmptyState title="Belum pernah diperbaiki" />}
            </TabPanel>
          </Tabs>
        )}
      </Drawer>
      <MediaViewer files={lihat ? [lihat] : []} open={Boolean(lihat)} onOpenChange={(o) => !o && setLihat(null)} />
      {a && <LaporKerusakan alat={a} open={lapor} onOpenChange={setLapor} />}
    </>
  );
}

type LaporProps = { alat: { id: number; nama: string; kode: string; unit_id?: number | null } | null; open: boolean; onOpenChange: (o: boolean) => void };

/** Lapor kerusakan — dipasang ulang setiap dibuka (isian selalu kosong). */
export function LaporKerusakan(props: LaporProps) {
  return props.open ? <LaporKerusakanBody key={props.alat?.id ?? "pilih"} {...props} /> : null;
}

function LaporKerusakanBody({ alat, open, onOpenChange }: LaporProps) {
  const [alatId, setAlatId] = useState<number | null>(alat?.id ?? null);
  const [keluhan, setKeluhan] = useState("");
  const [prioritas, setPrioritas] = useState("SEDANG");
  const [unitId, setUnitId] = useState<number | null>(alat?.unit_id ?? null);
  const save = useAlatMutation<void>("post", () => "/alat/perbaikan", () => ({ alat_id: alatId, keluhan, prioritas, unit_pelapor_id: unitId }));
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Lapor kerusakan alat" description={alat ? `${alat.kode} — ${alat.nama}` : "Teknisi (IPSRS) akan menindaklanjuti."} onSubmit={async () => {
      if (!alatId || !keluhan.trim()) return toast.error("Pilih alat & uraikan kerusakan");
      try { await save.mutateAsync(); toast.success("Laporan kerusakan terkirim"); onOpenChange(false); } catch (e) { toastGagal(e); }
    }} footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" icon={<AlertTriangle />} loading={save.isPending}>Kirim laporan</Button></>}>
      <div className="space-y-4">
        {!alat && <Field label="Alat" required><Combobox<number> endpoint="/alat/options" value={alatId} onChange={(v, o) => { setAlatId(v); setUnitId((o?.unit_id as number) ?? null); }} placeholder="Cari kode / nama alat" /></Field>}
        <Field label="Uraian kerusakan" required><Textarea value={keluhan} onChange={(e) => setKeluhan(e.target.value)} placeholder="Gejala, sejak kapan, pesan error di layar" /></Field>
        <Field label="Prioritas"><Select value={prioritas} onChange={(e) => setPrioritas(e.target.value)} options={[{ value: "RENDAH", label: "Rendah" }, { value: "SEDANG", label: "Sedang" }, { value: "TINGGI", label: "Tinggi — mengganggu layanan" }, { value: "DARURAT", label: "Darurat — alat penunjang hidup / satu-satunya" }]} /></Field>
      </div>
    </Modal>
  );
}

export function AlatPage() {
  const { can } = useAuth();
  const [s, set] = useUrlState({ q: "", page: "1", status: "", kategori: "", kalibrasi: "", pemeliharaan: "", id: "" });
  const { data, isLoading, error, refetch } = useAlatList({ q: s.q, page: Number(s.page), status: s.status || undefined, kategori: s.kategori || undefined, kalibrasi: s.kalibrasi || undefined, pemeliharaan: s.pemeliharaan || undefined });
  const ring = useQuery({ queryKey: ["alat", "ringkasan"], queryFn: () => api.get<RingkasanAlat>("/alat/ringkasan") });
  const [form, setForm] = useState<{ row: Alat | null } | null>(null);
  const [pilih, setPilih] = useState<Set<number>>(new Set());
  const r = ring.data;
  const toggle = (id: number) => setPilih((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <>
      <PageHeader
        title="Inventaris & Kalibrasi Alat"
        description="Kondisi, kalibrasi, & pemeliharaan alat kesehatan dan non-medis."
        actions={
          <>
            {pilih.size > 0 && <Button variant="outline" icon={<QrIcon />} onClick={() => window.open(`/cetak/label-alat?ids=${[...pilih].join(",")}`, "_blank")}>Cetak label ({pilih.size})</Button>}
            {can("alat.kelola") && <Button icon={<Plus />} onClick={() => setForm({ row: null })}>Alat baru</Button>}
          </>
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Total alat" value={angka(r?.total ?? 0)} hint={`Nilai ${rupiah(r?.nilai_perolehan ?? 0)}`} />
        <StatCard label="Rusak / diperbaiki" value={`${angka(r?.rusak ?? 0)} / ${angka(r?.diperbaiki ?? 0)}`} tone={r?.rusak ? "warning" : "success"} hint={`${angka(r?.wo_terbuka ?? 0)} work order terbuka`} />
        <StatCard label="Kalibrasi ≤ 30 hari" value={angka(r?.kalibrasi_segera ?? 0)} tone={r?.kalibrasi_segera ? "warning" : "success"} />
        <StatCard label="Kalibrasi kedaluwarsa / belum" value={angka(r?.kalibrasi_kedaluwarsa ?? 0)} tone={r?.kalibrasi_kedaluwarsa ? "danger" : "success"} hint={`Pemeliharaan jatuh tempo: ${angka(r?.pemeliharaan_jatuh_tempo ?? 0)}`} />
      </div>
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="Kode, nama, merk, no. seri" />
          <Select value={s.kategori} onChange={(e) => set({ kategori: e.target.value, page: "1" })} className="w-44" placeholder="Semua kategori" options={KATEGORI} />
          <Select value={s.status} onChange={(e) => set({ status: e.target.value, page: "1" })} className="w-44" placeholder="Semua kondisi" options={["BAIK", "RUSAK_RINGAN", "RUSAK_BERAT", "DIPERBAIKI"].map((k) => ({ value: k, label: STATUS_ALAT[k].label }))} />
          <Checkbox label="Kalibrasi jatuh tempo" checked={s.kalibrasi === "jatuh_tempo"} onChange={(e) => set({ kalibrasi: e.target.checked ? "jatuh_tempo" : "", page: "1" })} />
          <Checkbox label="Pemeliharaan jatuh tempo" checked={s.pemeliharaan === "jatuh_tempo"} onChange={(e) => set({ pemeliharaan: e.target.checked ? "jatuh_tempo" : "", page: "1" })} />
        </div>
        <DataTable<Alat>
          rows={data?.data}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          rowKey={(a) => a.id}
          onRowClick={(a) => set({ id: String(a.id) })}
          columns={[
            { key: "pilih", header: "", className: "w-10", cell: (a) => <span onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Pilih ${a.kode}`} className="size-4 accent-[var(--brand)]" checked={pilih.has(a.id)} onChange={() => toggle(a.id)} /></span> },
            { key: "nama", header: "Alat", cell: (a) => (<div><p className="font-semibold">{a.nama}</p><p className="text-xs text-muted">{a.kode}{a.merk ? ` · ${a.merk}` : ""}{a.no_seri ? ` · SN ${a.no_seri}` : ""}</p></div>) },
            { key: "lokasi", header: "Lokasi", hideOnMobile: true, cell: (a) => a.unit_nama ?? "-" },
            { key: "kondisi", header: "Kondisi", cell: (a) => <StatusBadge status={a.status} map={STATUS_ALAT} /> },
            { key: "kal", header: "Kalibrasi", cell: (a) => <KalibrasiBadge k={a.kalibrasi} /> },
            { key: "pm", header: "Pemeliharaan", hideOnMobile: true, cell: (a) => <PemeliharaanBadge p={a.pemeliharaan} /> },
            { key: "wo", header: "WO", align: "right", hideOnMobile: true, cell: (a) => (a.wo_terbuka ? <Badge tone="warning">{a.wo_terbuka}</Badge> : "-") },
          ]}
        />
        <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
      </Card>
      <AlatForm open={Boolean(form)} onOpenChange={(o) => !o && setForm(null)} row={form?.row ?? null} onSaved={(a) => set({ id: String(a.id) })} />
      <AlatDetail id={s.id ? Number(s.id) : null} onClose={() => set({ id: "" })} onEdit={(a) => setForm({ row: a })} />
      {!can("alat.kelola") && <p className="mt-3 text-xs text-subtle">Anda dapat melaporkan kerusakan dari detail alat. Pengelolaan data dilakukan oleh IPSRS.</p>}
    </>
  );
}
