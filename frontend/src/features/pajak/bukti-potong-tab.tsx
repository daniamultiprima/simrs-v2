"use client";

/** Daftar bukti potong BP21/BPPU (dari jasa dokter mitra, utang vendor, manual) + nomor Coretax + bukti potong manual. */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Ban, FilePlus2, FileText, Hash } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggalSingkat, toInputDate } from "@/lib/format";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Combobox } from "@/components/ui/combobox";
import { SearchInput } from "@/components/ui/search-input";
import { UangInput } from "@/components/ui/standar-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/feedback";
import { useAkt, useAktAction, useAktList, useAktMutation } from "@/features/akuntansi/api";
import { BULAN, DOKUMEN, LABEL_SUMBER_BUPOT, formatNpwp, type BuktiPotong, type ObjekPajak } from "./api";

function NomorDjp({ bp, onClose }: { bp: BuktiPotong | null; onClose: () => void }) {
  const [no, setNo] = useState("");
  const simpan = useAktMutation<{ no_bupot_djp: string | null }>("patch", () => `/pajak/bukti-potong/${bp?.id}/djp`);
  useEffect(() => setNo(bp?.no_bupot_djp ?? ""), [bp]);
  const kirim = async () => {
    try {
      await simpan.mutateAsync({ no_bupot_djp: no.trim() || null });
      toast.success("Nomor Coretax disimpan");
      onClose();
    } catch (e) { toastGagal(e); }
  };
  return (
    <Modal open={Boolean(bp)} onOpenChange={(o) => !o && onClose()} title={`Nomor bukti potong Coretax — ${bp?.no_bukti ?? ""}`} description="Isi nomor yang diterbitkan Coretax setelah berkas diimpor & ditandatangani. Kosongkan untuk menghapus."
      onSubmit={kirim}
      footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" loading={simpan.isPending}>Simpan</Button></>}>
      <Field label="Nomor bukti potong (Coretax)"><Input value={no} maxLength={40} onChange={(e) => setNo(e.target.value)} placeholder="Mis. 2611ABCDE1" /></Field>
    </Modal>
  );
}

function BatalBupot({ bp, onClose }: { bp: BuktiPotong | null; onClose: () => void }) {
  const [alasan, setAlasan] = useState("");
  const [err, setErr] = useState<string>();
  const aksi = useAktAction();
  useEffect(() => { setAlasan(""); setErr(undefined); }, [bp]);
  return (
    <Modal open={Boolean(bp)} onOpenChange={(o) => !o && onClose()} title={`Batalkan ${bp?.no_bukti ?? ""}?`} description="Hanya bukti potong manual. Bila sudah diterbitkan di Coretax, batalkan juga di Coretax."
      footer={<><Button variant="ghost" onClick={onClose}>Tutup</Button><Button variant="danger" loading={aksi.isPending} onClick={async () => {
        if (alasan.trim().length < 3) return setErr("Minimal 3 karakter");
        try {
          await aksi.mutateAsync({ path: `/pajak/bukti-potong/${bp!.id}/batal`, body: { alasan: alasan.trim() } });
          toast.success("Bukti potong dibatalkan");
          onClose();
        } catch (e) { toastGagal(e, { setFields: (f) => setErr(f.alasan) }); }
      }}>Batalkan</Button></>}>
      <Field label="Alasan" required error={err}><Input value={alasan} onChange={(e) => setAlasan(e.target.value)} /></Field>
    </Modal>
  );
}

function BupotManual({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const awal = () => ({ jenis: "BPPU" as "BP21" | "BPPU", lawan_id: null as number | null, kode_objek: null as string | null, bruto: "" as number | "", dpp: "" as number | "", dokumen_jenis: "CommercialInvoice", dokumen_no: "", dokumen_tanggal: toInputDate(), tanggal_potong: toInputDate() });
  const [f, setF] = useState(awal);
  const [err, setErr] = useState<Record<string, string>>({});
  const objek = useAkt<(ObjekPajak & { value: string; label: string })[]>("/pajak/objek", { bukti: f.jenis }, { enabled: open });
  const simpan = useAktMutation<Record<string, unknown>>("post", "/pajak/bukti-potong");
  useEffect(() => {
    if (open) { setF(awal()); setErr({}); }
  }, [open]);
  const kirim = async () => {
    const e: Record<string, string> = {};
    if (!f.lawan_id) e.lawan_id = "Wajib dipilih";
    if (!f.kode_objek) e.kode_objek = "Wajib dipilih";
    if (f.bruto === "" || !(f.bruto > 0)) e.bruto = "Harus lebih dari 0";
    if (!f.dokumen_no.trim()) e.dokumen_no = "Wajib diisi";
    if (f.tanggal_potong < f.dokumen_tanggal) e.tanggal_potong = "Tidak boleh sebelum tanggal dokumen";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await simpan.mutateAsync({ ...f, dpp: f.jenis === "BPPU" && f.dpp !== "" ? f.dpp : null });
      toast.success("Bukti potong dibuat");
      onOpenChange(false);
    } catch (er) { toastGagal(er, { setFields: setErr }); }
  };
  return (
    <Modal open={open} onOpenChange={onOpenChange} size="lg" title="Bukti potong manual" description="Untuk pemotongan yang jurnalnya dicatat terpisah (mis. honor narasumber via kas keluar). Utang jasa vendor sebaiknya dicatat di Utang Usaha dengan opsi PPh 23 agar jurnal & bukti potong terbentuk bersamaan."
      onSubmit={kirim}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={simpan.isPending}>Simpan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Jenis"><Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value as "BP21" | "BPPU", kode_objek: null })} options={[{ value: "BPPU", label: "BPPU — PPh 23" }, { value: "BP21", label: "BP21 — PPh 21 bukan pegawai" }]} /></Field>
        <Field label="Lawan transaksi" required error={err.lawan_id}><Combobox endpoint="/akuntansi/pajak/lawan" value={f.lawan_id} onChange={(v) => setF({ ...f, lawan_id: v as number | null })} invalid={!!err.lawan_id} placeholder="Cari nama / NPWP" /></Field>
        <Field label="Objek pajak" required error={err.kode_objek} className="sm:col-span-2"><Combobox options={objek.data ?? []} value={f.kode_objek} onChange={(v) => setF({ ...f, kode_objek: v as string | null })} invalid={!!err.kode_objek} /></Field>
        <Field label="Penghasilan bruto" required error={err.bruto}><UangInput value={f.bruto} invalid={!!err.bruto} onChange={(v) => setF({ ...f, bruto: v })} /></Field>
        {f.jenis === "BPPU" && <Field label="DPP (tanpa PPN)" hint="Kosong = bruto" error={err.dpp}><UangInput value={f.dpp} onChange={(v) => setF({ ...f, dpp: v })} /></Field>}
        <Field label="Jenis dokumen dasar"><Select value={f.dokumen_jenis} onChange={(e) => setF({ ...f, dokumen_jenis: e.target.value })} options={DOKUMEN} /></Field>
        <Field label="Nomor dokumen" required error={err.dokumen_no}><Input value={f.dokumen_no} maxLength={60} onChange={(e) => setF({ ...f, dokumen_no: e.target.value })} /></Field>
        <Field label="Tanggal dokumen" error={err.dokumen_tanggal}><Input type="date" value={f.dokumen_tanggal} onChange={(e) => setF({ ...f, dokumen_tanggal: e.target.value })} /></Field>
        <Field label="Tanggal pemotongan" error={err.tanggal_potong} hint="Menentukan masa pajak"><Input type="date" value={f.tanggal_potong} onChange={(e) => setF({ ...f, tanggal_potong: e.target.value })} /></Field>
      </FormGrid>
    </Modal>
  );
}

export function BuktiPotongTab() {
  const { can } = useAuth();
  const kelola = can("pajak.kelola");
  const [s, set] = useUrlState({ jenis: "", tahun: String(new Date().getFullYear()), bulan: "", status: "AKTIF", q: "", page: "1" });
  const { data, isLoading, error, refetch } = useAktList<BuktiPotong, { total_pph: number }>("/pajak/bukti-potong", { jenis: s.jenis, tahun: s.tahun, bulan: s.bulan, status: s.status, q: s.q, page: s.page, limit: 30 });
  const [djp, setDjp] = useState<BuktiPotong | null>(null);
  const [batal, setBatal] = useState<BuktiPotong | null>(null);
  const [baru, setBaru] = useState(false);
  const kolom: Column<BuktiPotong>[] = [
    { key: "no", header: "No. / masa", cell: (b) => <div><p className="tabular font-semibold">{b.no_bukti}</p><p className="text-xs text-muted">{b.jenis} · {BULAN[b.masa_bulan - 1]} {b.masa_tahun}</p></div> },
    { key: "nama", header: "Penerima", cell: (b) => <div className="min-w-0"><p className="truncate font-semibold">{b.nama}</p><p className="tabular text-xs text-muted">{formatNpwp(b.counterpart_tin)}</p></div> },
    { key: "objek", header: "Objek", hideOnMobile: true, cell: (b) => <div className="max-w-xs"><p>{b.kode_objek}</p><p className="truncate text-xs text-muted">{b.objek_nama}</p></div> },
    { key: "dpp", header: "Bruto / DPP", align: "right", hideOnMobile: true, cell: (b) => <div className="tabular"><p>{rupiah(b.bruto)}</p><p className="text-xs text-muted">DPP {rupiah(b.dpp)} · {Number(b.tarif)}%</p></div> },
    { key: "pph", header: "PPh", align: "right", cell: (b) => <span className="tabular font-bold">{rupiah(b.pph)}</span> },
    { key: "sumber", header: "Sumber", hideOnMobile: true, cell: (b) => <div><p>{LABEL_SUMBER_BUPOT[b.sumber]}</p><p className="text-xs text-muted">{b.dokumen_no} · {tanggalSingkat(b.tanggal_potong)}{b.no_jurnal ? ` · ${b.no_jurnal}` : ""}</p></div> },
    { key: "status", header: "Status", cell: (b) => b.status === "BATAL" ? <Badge tone="neutral">Batal</Badge> : b.no_bupot_djp ? <Badge tone="success">Coretax {b.no_bupot_djp}</Badge> : <Badge tone="warning">Belum dilaporkan</Badge> },
    {
      key: "aksi", header: "", align: "right", cell: (b) => kelola && b.status === "AKTIF" ? (
        <div className="flex justify-end gap-1">
          <Button size="icon-sm" variant="ghost" aria-label="Isi nomor Coretax" onClick={() => setDjp(b)}><Hash /></Button>
          {b.sumber === "MANUAL" && <Button size="icon-sm" variant="danger-ghost" aria-label="Batalkan" onClick={() => setBatal(b)}><Ban /></Button>}
        </div>
      ) : null,
    },
  ];
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <Select aria-label="Jenis" className="w-32" value={s.jenis} onChange={(e) => set({ jenis: e.target.value, page: "1" })} options={[{ value: "", label: "Semua jenis" }, { value: "BP21", label: "BP21" }, { value: "BPPU", label: "BPPU" }]} />
        <Input aria-label="Tahun" type="number" className="w-24" value={s.tahun} onChange={(e) => set({ tahun: e.target.value, page: "1" })} />
        <Select aria-label="Masa" className="w-36" value={s.bulan} onChange={(e) => set({ bulan: e.target.value, page: "1" })} options={[{ value: "", label: "Semua masa" }, ...BULAN.map((b, i) => ({ value: String(i + 1), label: b }))]} />
        <Select aria-label="Status" className="w-32" value={s.status} onChange={(e) => set({ status: e.target.value, page: "1" })} options={[{ value: "AKTIF", label: "Aktif" }, { value: "BATAL", label: "Batal" }, { value: "", label: "Semua" }]} />
        <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="Nama / NPWP / no. dokumen" />
        <span className="ml-auto text-sm text-muted">Total PPh: <b className="tabular">{rupiah(data?.meta.total_pph ?? 0)}</b></span>
        {kelola && <Button size="sm" icon={<FilePlus2 />} onClick={() => setBaru(true)}>Bukti potong manual</Button>}
      </div>
      <DataTable columns={kolom} rows={data?.data} rowKey={(b) => b.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} empty={<EmptyState icon={<FileText />} title="Belum ada bukti potong" description="Bukti potong terbentuk dari penyaluran jasa dokter mitra, utang jasa vendor dengan PPh 23, atau input manual." />} />
      <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
      <NomorDjp bp={djp} onClose={() => setDjp(null)} />
      <BatalBupot bp={batal} onClose={() => setBatal(null)} />
      <BupotManual open={baru} onOpenChange={setBaru} />
    </Card>
  );
}
