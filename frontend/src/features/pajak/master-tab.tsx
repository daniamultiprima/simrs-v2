"use client";

/** Master objek pajak (kode Coretax) & pengaturan pemotong (NPWP/NITKU RS, PPh 21 dokter mitra). */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Pencil, Plus, Save } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { AngkaInput, NpwpInput } from "@/components/ui/standar-input";
import { cekNpwp, hanyaDigit, normalNpwp, validNitku } from "@/lib/standar";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Alert, Spinner } from "@/components/ui/feedback";
import { useAkt, useAktMutation } from "@/features/akuntansi/api";
import type { ObjekPajak, PengaturanPajak } from "./api";

type FormObjek = { kode: string; nama: string; jenis: "PPH21" | "PPH23"; bukti: "BP21" | "BPPU"; metode: "TARIF" | "PS17"; tarif: number | ""; deemed: number | ""; aktif: boolean };

function FormObjekModal({ data, open, onOpenChange }: { data: ObjekPajak | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [f, setF] = useState<FormObjek>({ kode: "", nama: "", jenis: "PPH23", bukti: "BPPU", metode: "TARIF", tarif: 2, deemed: 100, aktif: true });
  const [err, setErr] = useState<Record<string, string>>({});
  const tambah = useAktMutation<Record<string, unknown>>("post", "/pajak/objek");
  const ubah = useAktMutation<Record<string, unknown>>("patch", () => `/pajak/objek/${data?.kode}`);
  useEffect(() => {
    if (!open) return;
    setErr({});
    setF(data ? { kode: data.kode, nama: data.nama, jenis: data.jenis, bukti: data.bukti === "BP21" ? "BP21" : "BPPU", metode: data.metode === "PS17" ? "PS17" : "TARIF", tarif: data.tarif == null ? "" : Number(data.tarif), deemed: Number(data.deemed), aktif: Boolean(data.aktif) } : { kode: "", nama: "", jenis: "PPH23", bukti: "BPPU", metode: "TARIF", tarif: 2, deemed: 100, aktif: true });
  }, [open, data]);
  const setJenis = (jenis: FormObjek["jenis"]) => setF({ ...f, jenis, bukti: jenis === "PPH23" ? "BPPU" : "BP21", metode: jenis === "PPH23" ? "TARIF" : f.metode });
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!/^\d{2}-\d{3}-\d{2}$/.test(f.kode)) e.kode = "Format 24-104-36";
    if (!f.nama.trim()) e.nama = "Wajib diisi";
    // Kosong TIDAK dianggap 0 (dulu Number("") = 0 lolos sebagai tarif 0%).
    if (f.metode === "TARIF") {
      if (f.tarif === "") e.tarif = "Wajib diisi";
      else if (!Number.isFinite(f.tarif)) e.tarif = "Angka tidak valid (contoh 2 atau 2,5)";
      else if (f.tarif < 0 || f.tarif > 100) e.tarif = "0–100";
    }
    if (f.deemed === "") e.deemed = "Wajib diisi";
    else if (!(f.deemed > 0 && f.deemed <= 100)) e.deemed = Number.isFinite(f.deemed) ? "Lebih dari 0 s.d. 100" : "Angka tidak valid (contoh 50 atau 12,5)";
    setErr(e);
    if (Object.keys(e).length) return;
    const body = { nama: f.nama, jenis: f.jenis, bukti: f.bukti, metode: f.metode, tarif: f.metode === "PS17" ? null : f.tarif, deemed: f.deemed, aktif: f.aktif };
    try {
      await (data ? ubah.mutateAsync(body) : tambah.mutateAsync({ ...body, kode: f.kode }));
      toast.success("Objek pajak disimpan");
      onOpenChange(false);
    } catch (er) { toastGagal(er, { setFields: setErr }); }
  };
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={data ? `Ubah objek ${data.kode}` : "Objek pajak baru"} description="Kode & tarif mengikuti sheet REF converter resmi DJP."
      onSubmit={simpan}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={tambah.isPending || ubah.isPending}>Simpan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Kode objek" required error={err.kode}><Input value={f.kode} disabled={Boolean(data)} placeholder="24-104-36" onChange={(e) => setF({ ...f, kode: e.target.value })} /></Field>
        <Field label="Jenis"><Select value={f.jenis} onChange={(e) => setJenis(e.target.value as FormObjek["jenis"])} options={[{ value: "PPH23", label: "PPh 23 (BPPU)" }, { value: "PPH21", label: "PPh 21 bukan pegawai (BP21)" }]} /></Field>
        <Field label="Nama objek" required error={err.nama} className="sm:col-span-2"><Input value={f.nama} maxLength={255} onChange={(e) => setF({ ...f, nama: e.target.value })} /></Field>
        <Field label="Metode"><Select value={f.metode} disabled={f.jenis === "PPH23"} onChange={(e) => setF({ ...f, metode: e.target.value as FormObjek["metode"] })} options={[{ value: "TARIF", label: "Tarif tetap" }, { value: "PS17", label: "Tarif Pasal 17 progresif atas DPP" }]} /></Field>
        {f.metode === "TARIF" && <Field label="Tarif (%)" required error={err.tarif}><AngkaInput trailing="%" value={f.tarif} invalid={!!err.tarif} onChange={(v) => setF({ ...f, tarif: v })} /></Field>}
        <Field label="DPP / norma (% bruto)" error={err.deemed}><AngkaInput trailing="%" value={f.deemed} invalid={!!err.deemed} onChange={(v) => setF({ ...f, deemed: v })} /></Field>
        <div className="sm:col-span-2"><Switch checked={f.aktif} onChange={(v) => setF({ ...f, aktif: v })} label="Aktif" /></div>
      </FormGrid>
    </Modal>
  );
}

export function ObjekTab() {
  const { can } = useAuth();
  const { data, isLoading, error, refetch } = useAkt<ObjekPajak[]>("/pajak/objek", { aktif: "semua" });
  const [edit, setEdit] = useState<ObjekPajak | null>(null);
  const [open, setOpen] = useState(false);
  const kolom: Column<ObjekPajak>[] = [
    { key: "kode", header: "Kode", cell: (o) => <span className="tabular font-semibold">{o.kode}</span> },
    { key: "nama", header: "Objek", cell: (o) => <div className="max-w-xl"><p>{o.nama}</p><p className="text-xs text-muted">{o.bukti}</p></div> },
    { key: "tarif", header: "Tarif", cell: (o) => (o.metode === "PS17" ? `Ps. 17 × ${o.deemed}% bruto` : o.metode === "TER" ? "TER (slip gaji)" : `${o.tarif}%${o.deemed < 100 ? ` × ${o.deemed}%` : ""}`) },
    { key: "aktif", header: "", cell: (o) => (o.aktif ? null : <Badge tone="neutral">Nonaktif</Badge>) },
    { key: "aksi", header: "", align: "right", cell: (o) => can("pajak.kelola") && (o.bukti === "BP21" || o.bukti === "BPPU") ? <Button size="icon-sm" variant="ghost" aria-label="Ubah" onClick={() => { setEdit(o); setOpen(true); }}><Pencil /></Button> : null },
  ];
  return (
    <Card padded={false}>
      <div className="flex items-center justify-between border-b border-border p-4">
        <p className="text-sm text-muted">Daftar mengikuti referensi kode objek pajak Coretax yang lazim dipakai RS.</p>
        {can("pajak.kelola") && <Button size="sm" icon={<Plus />} onClick={() => { setEdit(null); setOpen(true); }}>Tambah objek</Button>}
      </div>
      <DataTable columns={kolom} rows={data} rowKey={(o) => o.kode} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} />
      <FormObjekModal data={edit} open={open} onOpenChange={setOpen} />
    </Card>
  );
}

export function PengaturanTab() {
  const { data, isLoading } = useAkt<PengaturanPajak>("/pajak/pengaturan");
  const objek = useAkt<(ObjekPajak & { value: string; label: string })[]>("/pajak/objek", { bukti: "BP21" });
  const [f, setF] = useState({ npwp_pemotong: "", nitku_pemotong: "", nama_pemotong: "", pph21_bp_kode: "21-100-07", pph21_bp_deemed: 50 as number | "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = useAktMutation<Record<string, unknown>>("put", "/pajak/pengaturan");
  useEffect(() => {
    if (data) setF({ npwp_pemotong: data.npwp_pemotong ?? "", nitku_pemotong: data.nitku_pemotong ?? "", nama_pemotong: data.nama_pemotong ?? "", pph21_bp_kode: data.pph21_bp_kode, pph21_bp_deemed: Number(data.pph21_bp_deemed) });
  }, [data]);
  if (isLoading || !data) return <Spinner />;
  return (
    <Card>
      <CardHeader title="Pengaturan pemotong" description="Identitas RS pada berkas impor e-Bupot (root <TIN> & ID TKU pemotong) dan aturan PPh 21 jasa dokter mitra (PMK 168/2023)." />
      {!data.lengkap && <Alert tone="warning" className="mb-4">NPWP & NITKU pemotong belum diisi — ekspor berkas Coretax belum bisa dilakukan.</Alert>}
      <FormGrid cols={2}>
        <Field label="NPWP pemotong (RS)" required error={err.npwp_pemotong}><NpwpInput value={f.npwp_pemotong} onChange={(v) => setF({ ...f, npwp_pemotong: v })} invalid={!!err.npwp_pemotong} /></Field>
        <Field label="NITKU / ID TKU pemotong" error={err.nitku_pemotong} hint="Kosong = NPWP + 000000 (kantor pusat)"><Input value={f.nitku_pemotong} inputMode="numeric" autoComplete="off" className="tabular-nums" onChange={(e) => setF({ ...f, nitku_pemotong: hanyaDigit(e.target.value).slice(0, 22) })} /></Field>
        <Field label="Nama pemotong" required error={err.nama_pemotong}><Input value={f.nama_pemotong} maxLength={150} onChange={(e) => setF({ ...f, nama_pemotong: e.target.value })} /></Field>
        <Field label="Objek PPh 21 jasa dokter mitra" error={err.pph21_bp_kode}><Select value={f.pph21_bp_kode} onChange={(e) => setF({ ...f, pph21_bp_kode: e.target.value })} options={(objek.data ?? []).filter((o) => o.metode === "PS17").map((o) => ({ value: o.kode, label: o.label }))} /></Field>
        <Field label="DPP (% penghasilan bruto)" error={err.pph21_bp_deemed} hint="PMK 168/2023: 50% × bruto, tarif Pasal 17 tidak kumulatif"><AngkaInput trailing="%" value={f.pph21_bp_deemed} invalid={!!err.pph21_bp_deemed} onChange={(v) => setF({ ...f, pph21_bp_deemed: v })} /></Field>
      </FormGrid>
      <div className="mt-4 flex justify-end">
        <Button icon={<Save />} loading={simpan.isPending} onClick={async () => {
          const e: Record<string, string> = {};
          const npwpGalat = cekNpwp(f.npwp_pemotong);
          if (npwpGalat) e.npwp_pemotong = npwpGalat;
          const npwp16 = normalNpwp(f.npwp_pemotong);
          if (f.nitku_pemotong) {
            if (f.nitku_pemotong.length !== 22) e.nitku_pemotong = `NITKU harus 22 digit (NPWP 16 digit + 6 digit nomor tempat usaha) — terisi ${f.nitku_pemotong.length} digit`;
            else if (!validNitku(f.nitku_pemotong)) e.nitku_pemotong = "NITKU tidak valid: 16 digit pertama bukan NPWP yang sah";
            else if (npwp16 && f.nitku_pemotong.slice(0, 16) !== npwp16) e.nitku_pemotong = `NITKU harus diawali NPWP pemotong (${npwp16}), lalu 6 digit nomor tempat usaha`;
          }
          if (!f.nama_pemotong.trim()) e.nama_pemotong = "Wajib diisi";
          if (f.pph21_bp_deemed === "") e.pph21_bp_deemed = "Wajib diisi";
          else if (!(f.pph21_bp_deemed > 0 && f.pph21_bp_deemed <= 100)) e.pph21_bp_deemed = Number.isFinite(f.pph21_bp_deemed) ? "Lebih dari 0 s.d. 100" : "Angka tidak valid (contoh 50)";
          setErr(e);
          if (Object.keys(e).length) return;
          try {
            await simpan.mutateAsync({ ...f, npwp_pemotong: npwp16 ?? f.npwp_pemotong, pph21_bp_deemed: f.pph21_bp_deemed });
            toast.success("Pengaturan pajak disimpan");
          } catch (er) { toastGagal(er, { setFields: setErr }); }
        }}>Simpan</Button>
      </div>
    </Card>
  );
}
