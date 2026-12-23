"use client";

/** Lawan transaksi pajak: dokter mitra (tertaut nakes) & vendor (badan/orang pribadi) — NPWP/NIK 16 digit & NITKU. */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Pencil, Plus, Users } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Combobox } from "@/components/ui/combobox";
import { SearchInput } from "@/components/ui/search-input";
import { NpwpInput } from "@/components/ui/standar-input";
import { cekNpwp, hanyaDigit, normalNpwp, validNitku } from "@/lib/standar";
import { DataTable, type Column } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/feedback";
import { useAkt, useAktMutation } from "@/features/akuntansi/api";
import { PTKP, formatNpwp, type Lawan } from "./api";

type Form = { jenis: "ORANG_PRIBADI" | "BADAN"; nama: string; npwp: string; nitku: string; ptkp: string; alamat: string; email: string; nakes_id: number | null; pemasok_id: number | null; catatan: string; aktif: boolean };
const kosong = (): Form => ({ jenis: "BADAN", nama: "", npwp: "", nitku: "", ptkp: "", alamat: "", email: "", nakes_id: null, pemasok_id: null, catatan: "", aktif: true });

function FormLawan({ data, open, onOpenChange }: { data: Lawan | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [f, setF] = useState<Form>(kosong);
  const [err, setErr] = useState<Record<string, string>>({});
  const tambah = useAktMutation<Form>("post", "/pajak/lawan");
  const ubah = useAktMutation<Form>("patch", () => `/pajak/lawan/${data?.id}`);
  useEffect(() => {
    if (!open) return;
    setErr({});
    setF(data ? { jenis: data.jenis, nama: data.nama, npwp: data.npwp ?? "", nitku: data.nitku ?? "", ptkp: data.ptkp ?? "", alamat: data.alamat ?? "", email: data.email ?? "", nakes_id: data.nakes_id, pemasok_id: data.pemasok_id, catatan: data.catatan ?? "", aktif: Boolean(data.aktif) } : kosong());
  }, [open, data]);
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!f.nama.trim()) e.nama = "Wajib diisi";
    const npwpGalat = f.npwp ? cekNpwp(f.npwp) : null;
    if (npwpGalat) e.npwp = npwpGalat;
    if (f.nitku) {
      const npwp16 = f.npwp ? normalNpwp(f.npwp) : null;
      if (f.nitku.length !== 22) e.nitku = `NITKU harus 22 digit (NPWP 16 digit + 6 digit nomor tempat usaha) — terisi ${f.nitku.length} digit`;
      else if (!validNitku(f.nitku)) e.nitku = "NITKU tidak valid: 16 digit pertama bukan NPWP/NIK yang sah";
      else if (!f.npwp) e.nitku = "Isi NPWP / NIK terlebih dahulu — NITKU diawali NPWP 16 digit lawan transaksi";
      else if (npwp16 && f.nitku.slice(0, 16) !== npwp16) e.nitku = `NITKU harus diawali NPWP lawan transaksi ini (${npwp16}), lalu 6 digit nomor tempat usaha`;
    }
    setErr(e);
    if (Object.keys(e).length) return;
    const body = { ...f, npwp: f.npwp ? (normalNpwp(f.npwp) ?? f.npwp) : "", ptkp: f.jenis === "ORANG_PRIBADI" ? f.ptkp : "", nakes_id: f.jenis === "ORANG_PRIBADI" ? f.nakes_id : null };
    try {
      await (data ? ubah : tambah).mutateAsync(body as Form);
      toast.success("Lawan transaksi disimpan");
      onOpenChange(false);
    } catch (er) { toastGagal(er, { setFields: setErr }); }
  };
  return (
    <Modal open={open} onOpenChange={onOpenChange} size="lg" title={data ? `Ubah ${data.nama}` : "Lawan transaksi baru"} description="Identitas penerima penghasilan pada bukti potong. NIK berlaku sebagai NPWP orang pribadi (PMK 136/2023)."
      onSubmit={simpan}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={tambah.isPending || ubah.isPending}>Simpan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Jenis wajib pajak" required><Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value as Form["jenis"] })} options={[{ value: "BADAN", label: "Badan (PT/CV/Yayasan)" }, { value: "ORANG_PRIBADI", label: "Orang pribadi" }]} /></Field>
        <Field label="Nama" required error={err.nama}><Input value={f.nama} maxLength={150} onChange={(e) => setF({ ...f, nama: e.target.value })} /></Field>
        <Field label="NPWP / NIK" error={err.npwp} hint="16 digit; NPWP lama 15 digit diubah otomatis"><NpwpInput value={f.npwp} onChange={(v) => setF({ ...f, npwp: v })} invalid={!!err.npwp} /></Field>
        <Field label="NITKU / ID TKU" error={err.nitku} hint="Kosong = NPWP + 000000 (pusat / orang pribadi)"><Input value={f.nitku} inputMode="numeric" autoComplete="off" className="tabular-nums" onChange={(e) => setF({ ...f, nitku: hanyaDigit(e.target.value).slice(0, 22) })} /></Field>
        {f.jenis === "ORANG_PRIBADI" && (
          <>
            <Field label="Status PTKP" hint="Untuk BP21"><Select value={f.ptkp} onChange={(e) => setF({ ...f, ptkp: e.target.value })} options={[{ value: "", label: "— (TK/0)" }, ...PTKP.map((p) => ({ value: p, label: p }))]} /></Field>
            <Field label="Dokter / nakes mitra" error={err.nakes_id}><Combobox endpoint="/master/nakes/options" value={f.nakes_id} onChange={(v) => setF({ ...f, nakes_id: v as number | null })} initialLabel={data?.nakes_nama ?? undefined} placeholder="Tautkan ke nakes (opsional)" /></Field>
          </>
        )}
        <Field label="Alamat" className="sm:col-span-2"><Input value={f.alamat} maxLength={255} onChange={(e) => setF({ ...f, alamat: e.target.value })} /></Field>
        <Field label="Email" error={err.email}><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Catatan"><Input value={f.catatan} maxLength={255} onChange={(e) => setF({ ...f, catatan: e.target.value })} /></Field>
        <div className="sm:col-span-2"><Switch checked={f.aktif} onChange={(v) => setF({ ...f, aktif: v })} label="Aktif" /></div>
      </FormGrid>
    </Modal>
  );
}

export function LawanTab() {
  const { can } = useAuth();
  const ubahBoleh = can("pajak.kelola", "hutang.kelola");
  const [q, setQ] = useState("");
  const [jenis, setJenis] = useState("");
  const { data, isLoading, error, refetch } = useAkt<Lawan[]>("/pajak/lawan", { q, jenis, aktif: "semua" });
  const [edit, setEdit] = useState<Lawan | null>(null);
  const [open, setOpen] = useState(false);
  const kolom: Column<Lawan>[] = [
    { key: "nama", header: "Nama", cell: (l) => <div><p className="font-semibold">{l.nama}</p><p className="text-xs text-muted">{l.jenis === "BADAN" ? "Badan" : "Orang pribadi"}{l.nakes_nama ? ` · nakes ${l.nakes_nama}` : ""}{l.pemasok_nama ? ` · pemasok ${l.pemasok_nama}` : ""}</p></div> },
    { key: "npwp", header: "NPWP / NITKU", cell: (l) => <div className="tabular"><p>{formatNpwp(l.npwp)}</p><p className="text-xs text-muted">{l.identitas.nitku ?? "-"}</p></div> },
    { key: "ptkp", header: "PTKP", hideOnMobile: true, cell: (l) => l.ptkp ?? "-" },
    { key: "status", header: "Status", cell: (l) => !l.aktif ? <Badge tone="neutral">Nonaktif</Badge> : l.identitas.lengkap ? <Badge tone="success">Lengkap</Badge> : <Badge tone="danger">{l.identitas.masalah[0]}</Badge> },
    { key: "aksi", header: "", align: "right", cell: (l) => ubahBoleh ? <Button size="icon-sm" variant="ghost" aria-label="Ubah" onClick={() => { setEdit(l); setOpen(true); }}><Pencil /></Button> : null },
  ];
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <Select aria-label="Jenis" className="w-44" value={jenis} onChange={(e) => setJenis(e.target.value)} options={[{ value: "", label: "Semua jenis" }, { value: "BADAN", label: "Badan" }, { value: "ORANG_PRIBADI", label: "Orang pribadi" }]} />
        <SearchInput value={q} onChange={setQ} placeholder="Nama / NPWP" />
        {ubahBoleh && <Button size="sm" className="ml-auto" icon={<Plus />} onClick={() => { setEdit(null); setOpen(true); }}>Tambah</Button>}
      </div>
      <DataTable columns={kolom} rows={data} rowKey={(l) => l.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} empty={<EmptyState icon={<Users />} title="Belum ada lawan transaksi" description="Dokter mitra dibuat otomatis dari data nakes saat jasa pelayanannya disalurkan." />} />
      <FormLawan data={edit} open={open} onOpenChange={setOpen} />
    </Card>
  );
}
