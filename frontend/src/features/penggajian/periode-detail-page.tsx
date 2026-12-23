"use client";

/**
 * DETAIL PERIODE GAJI
 *   Langkah: 1 Hitung → 2 Periksa & input manual → 3 Setujui (orang berbeda) → 4 Kunci (jurnal otomatis)
 */
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeft, Calculator, CheckCircle2, Download, FileSpreadsheet, Lock, Plus, Printer, Trash2, Undo2 } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { errorMessage } from "@/lib/api";
import { angka, rupiah } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { downloadFromApi } from "@/lib/download";
import { cn } from "@/lib/cn";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { UangInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Drawer } from "@/components/ui/modal";
import { DataTable } from "@/components/ui/data-table";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { EmptyState, ErrorState, Spinner, Alert } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { useConfirm } from "@/components/ui/confirm";
import { useOptions, useSdmGet, useSdmMutation } from "../sdm/api";
import { STATUS_PERIODE } from "../sdm/labels";

type SlipRow = { id: number; pegawai_id: number; nama: string; nip: string; unit_nama: string | null; jabatan_nama: string | null; ptkp: string; total_pendapatan: number; bruto_pajak: number; pph21: number; metode_pph: string; iuran_pegawai: number; total_potongan: number; neto: number; jumlah_manual: number };
type Detail = { id: number; nama: string; tahun: number; bulan: number; tanggal_bayar: string; status: string; jasa_pelayanan_persen: number; total_bruto: number; total_potongan: number; total_neto: number; dihitung_by: number | null; slip: SlipRow[]; peringatan: string[] };
type SlipDetail = SlipRow & { items: { id: number; komponen_kode: string; nama: string; jenis: string; nominal: number; is_manual: number; keterangan: string | null }[]; detail: Record<string, unknown> | null; bpjs_kes_perusahaan: number; jht_perusahaan: number; jp_perusahaan: number; jkk: number; jkm: number; tarif_ter: number; kategori_ter: string };
type Rekap = { unit: string; pegawai: number; bruto: number; pph21: number; iuran_pegawai: number; iuran_perusahaan: number; potongan: number; neto: number };

const LANGKAH = ["DRAFT", "DIHITUNG", "DISETUJUI", "DIKUNCI"];

function SlipDrawer({ periodeId, slipId, editable, onClose }: { periodeId: number; slipId: number | null; editable: boolean; onClose: () => void }) {
  const { data, isLoading } = useSdmGet<SlipDetail>(slipId ? `/penggajian/slip/${slipId}` : null);
  const komponen = useOptions("/penggajian/komponen/options", { is_sistem: "false" });
  const m = useSdmMutation();
  const [v, setV] = useState({ komponen_kode: "", nominal: "", keterangan: "" });
  const pend = data?.items.filter((i) => i.jenis === "PENDAPATAN") ?? [];
  const pot = data?.items.filter((i) => i.jenis === "POTONGAN") ?? [];
  const baris = (i: SlipDetail["items"][number]) => (
    <li key={i.id} className="flex items-center justify-between gap-3 py-1.5 text-sm">
      <span className="min-w-0">
        {i.nama} {i.is_manual ? <Badge tone="accent" className="ml-1">manual</Badge> : null}
        {i.keterangan && <span className="block text-xs text-muted">{i.keterangan}</span>}
      </span>
      <span className="flex items-center gap-1">
        <span className={cn("tabular font-semibold", i.nominal < 0 && "text-success")}>{rupiah(i.nominal)}</span>
        {editable && i.is_manual ? (
          <Button variant="danger-ghost" size="icon-sm" aria-label="Hapus" disabled={m.isPending} onClick={() => m.mutate({ method: "delete", path: `/penggajian/periode/${periodeId}/slip/${slipId}/item/${i.id}`, pesan: "Item dihapus" })}><Trash2 /></Button>
        ) : null}
      </span>
    </li>
  );
  const d = data?.detail as { metode?: string; bruto_setahun?: number; biayaJabatan?: number; pkp?: number; pphSetahun?: number; pphSudahDipotong?: number; proporsi?: number; hari_kerja?: number } | null;
  return (
    <Drawer open={Boolean(slipId)} onOpenChange={(o) => !o && onClose()} title={data ? data.nama : "Slip gaji"} description={data ? `${data.nip} · ${data.unit_nama ?? ""} · PTKP ${data.ptkp} (TER ${data.kategori_ter})` : undefined} width="max-w-xl">
      {isLoading || !data ? <Spinner /> : (
        <div className="space-y-5">
          <div>
            <p className="mb-1 text-xs font-bold uppercase text-muted">Pendapatan</p>
            <ul className="divide-y divide-border">{pend.map(baris)}</ul>
            <p className="mt-1 flex justify-between border-t border-border pt-2 font-bold"><span>Total pendapatan</span><span className="tabular">{rupiah(data.total_pendapatan)}</span></p>
          </div>
          <div>
            <p className="mb-1 text-xs font-bold uppercase text-muted">Potongan</p>
            <ul className="divide-y divide-border">{pot.map(baris)}</ul>
            <p className="mt-1 flex justify-between border-t border-border pt-2 font-bold"><span>Total potongan</span><span className="tabular">{rupiah(data.total_potongan)}</span></p>
          </div>
          <p className="flex justify-between rounded-xl bg-primary-soft px-4 py-3 text-lg font-extrabold"><span>Diterima</span><span className="tabular">{rupiah(data.neto)}</span></p>
          <div className="rounded-xl border border-border p-4 text-xs text-muted">
            <p className="mb-1 font-bold text-fg">Rincian PPh 21 — {d?.metode}</p>
            <p>Bruto pajak bulan ini {rupiah(data.bruto_pajak)} (termasuk premi BPJS Kes {rupiah(data.bpjs_kes_perusahaan)}, JKK {rupiah(data.jkk)}, JKM {rupiah(data.jkm)} dibayar pemberi kerja)</p>
            {data.metode_pph === "TER" ? <p>Tarif TER {angka(data.tarif_ter, 2)}% → PPh {rupiah(data.pph21)}</p> : (
              <p>Bruto setahun {rupiah(d?.bruto_setahun)} − biaya jabatan {rupiah(d?.biayaJabatan)} → PKP {rupiah(d?.pkp)} → PPh setahun {rupiah(d?.pphSetahun)} − sudah dipotong {rupiah(d?.pphSudahDipotong)} = {rupiah(data.pph21)}</p>
            )}
            <p className="mt-1">Iuran pemberi kerja: BPJS Kes {rupiah(data.bpjs_kes_perusahaan)} · JHT {rupiah(data.jht_perusahaan)} · JP {rupiah(data.jp_perusahaan)}</p>
            {d?.proporsi != null && d.proporsi < 1 && <p className="mt-1 text-warning">Gaji tetap diprorata {d.hari_kerja} hari (masuk/berhenti di tengah bulan).</p>}
          </div>
          {editable && (
            <Card className="bg-surface-2/50">
              <p className="mb-3 font-bold">Tambah input manual periode ini</p>
              <FormGrid cols={2}>
                <Field label="Komponen"><Select value={v.komponen_kode} onChange={(e) => setV((x) => ({ ...x, komponen_kode: e.target.value }))} placeholder="— Pilih —" options={(komponen.data ?? []).map((k) => ({ value: String((k as { kode?: string }).kode ?? k.value), label: k.label }))} /></Field>
                <Field label="Nominal"><UangInput value={v.nominal} onChange={(n) => setV((x) => ({ ...x, nominal: n === "" ? "" : String(n) }))} aria-label="Nominal" /></Field>
                <Field label="Keterangan" className="sm:col-span-2"><Input value={v.keterangan} onChange={(e) => setV((x) => ({ ...x, keterangan: e.target.value }))} placeholder="mis. THR Idul Fitri, angsuran koperasi" /></Field>
              </FormGrid>
              <Button className="mt-3" size="sm" icon={<Plus />} loading={m.isPending} disabled={!v.komponen_kode || !v.nominal} onClick={() => m.mutate({ method: "post", path: `/penggajian/periode/${periodeId}/slip/${slipId}/item`, body: { ...v, nominal: Number(v.nominal), keterangan: v.keterangan || null }, pesan: "Ditambahkan & dihitung ulang" }, { onSuccess: () => setV({ komponen_kode: "", nominal: "", keterangan: "" }) })}>Tambah</Button>
            </Card>
          )}
          <Link href={`/cetak/slip-gaji/${data.id}`} target="_blank"><Button variant="outline" icon={<Printer />} className="w-full">Cetak slip</Button></Link>
        </div>
      )}
    </Drawer>
  );
}

export function PeriodeDetailPage({ id }: { id: number }) {
  const { can, user } = useAuth();
  const confirm = useConfirm();
  const m = useSdmMutation();
  const { data, isLoading, error, refetch } = useSdmGet<Detail>(`/penggajian/periode/${id}`);
  const [tab, setTab] = useState("slip");
  const rekap = useSdmGet<Rekap[]>(tab === "rekap" ? `/penggajian/periode/${id}/rekap-unit` : null);
  const [slipId, setSlipId] = useState<number | null>(null);
  const [q, setQ] = useState("");
  const [unduh, setUnduh] = useState(false);
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;

  const step = LANGKAH.indexOf(data.status);
  const editable = can("gaji.proses") && ["DRAFT", "DIHITUNG"].includes(data.status);
  const rows = data.slip.filter((s) => !q || `${s.nama} ${s.nip} ${s.unit_nama}`.toLowerCase().includes(q.toLowerCase()));
  const aksi = (path: string, pesan: string) => m.mutate({ method: "post", path: `/penggajian/periode/${id}/${path}`, pesan });

  const ekspor = () =>
    exportExcel({
      filename: `gaji-${data.tahun}-${String(data.bulan).padStart(2, "0")}`,
      sheets: [{
        name: "Gaji",
        title: `Daftar Gaji ${data.nama}`,
        columns: [
          { header: "NIP", key: "nip", width: 12, format: "text" },
          { header: "Nama", key: "nama", width: 28 },
          { header: "Unit", key: "unit_nama", width: 22 },
          { header: "PTKP", key: "ptkp", width: 7 },
          { header: "Pendapatan", key: "total_pendapatan", width: 15, format: "rupiah" },
          { header: "Bruto pajak", key: "bruto_pajak", width: 15, format: "rupiah" },
          { header: "Iuran BPJS pegawai", key: "iuran_pegawai", width: 16, format: "rupiah" },
          { header: "PPh 21", key: "pph21", width: 13, format: "rupiah" },
          { header: "Total potongan", key: "total_potongan", width: 15, format: "rupiah" },
          { header: "Diterima", key: "neto", width: 15, format: "rupiah" },
        ],
        rows: data.slip,
      }],
    });

  return (
    <div className="space-y-6">
      <Link href="/penggajian" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-fg"><ArrowLeft className="size-4" /> Penggajian</Link>
      <PageHeader
        title={`Gaji ${data.nama}`}
        description={`Dibayar ${data.tanggal_bayar} · jasa pelayanan ${angka(data.jasa_pelayanan_persen, 2)}%`}
        actions={
          <>
            <Button variant="outline" icon={<FileSpreadsheet />} onClick={ekspor} disabled={!data.slip.length}>Excel</Button>
            {["DISETUJUI", "DIKUNCI"].includes(data.status) && (
              <>
                {/* Unduh lewat fetch (sesi diperbarui otomatis & pesan galat tampil) — tautan biasa menampilkan JSON 401 bila token kedaluwarsa. */}
                <Button
                  variant="outline"
                  icon={<Download />}
                  loading={unduh}
                  onClick={async () => {
                    setUnduh(true);
                    try {
                      await downloadFromApi(`/penggajian/periode/${id}/bank.csv`, undefined, `transfer-gaji-${data.tahun}-${String(data.bulan).padStart(2, "0")}.csv`);
                    } catch (e) {
                      toast.error(errorMessage(e));
                    } finally {
                      setUnduh(false);
                    }
                  }}
                >
                  File bank
                </Button>
                <Link href={`/cetak/slip-gaji-periode/${id}`} target="_blank"><Button variant="outline" icon={<Printer />}>Cetak semua slip</Button></Link>
              </>
            )}
          </>
        }
      />

      {/* Langkah proses */}
      <Card>
        <ol className="grid gap-3 sm:grid-cols-4">
          {["Hitung gaji", "Periksa & input manual", "Persetujuan", "Kunci & posting jurnal"].map((label, i) => (
            <li key={label} className={cn("flex items-center gap-3 rounded-xl border px-3 py-2.5 text-sm", i <= step ? "border-primary-600 bg-primary-soft" : "border-border text-muted")}>
              <span className={cn("grid size-7 place-items-center rounded-full text-xs font-bold", i <= step ? "bg-primary-600 text-white" : "bg-surface-2")}>{i + 1}</span>
              <span className="font-semibold">{label}</span>
            </li>
          ))}
        </ol>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <StatusBadge status={data.status} map={STATUS_PERIODE} />
          {editable && <Button icon={<Calculator />} loading={m.isPending} onClick={() => aksi("hitung", "Gaji dihitung")}>{data.status === "DRAFT" ? "Hitung gaji" : "Hitung ulang"}</Button>}
          {data.status === "DIHITUNG" && can("gaji.setujui") && (
            <Button
              variant="success"
              icon={<CheckCircle2 />}
              disabled={data.dihitung_by === user?.id && (user?.peran.level ?? 0) < 100}
              title={data.dihitung_by === user?.id ? "Penyetuju harus berbeda dengan penghitung" : undefined}
              loading={m.isPending}
              onClick={() => aksi("setujui", "Periode disetujui")}
            >
              Setujui
            </Button>
          )}
          {data.status === "DISETUJUI" && can("gaji.setujui") && (
            <>
              <Button variant="ghost" icon={<Undo2 />} disabled={m.isPending} onClick={async () => { if (await confirm({ title: "Batalkan persetujuan?", description: "Periode kembali ke status Dihitung dan dapat diubah." })) aksi("batal-setujui", "Persetujuan dibatalkan"); }}>Batal setujui</Button>
              <Button icon={<Lock />} loading={m.isPending} onClick={async () => { if (await confirm({ title: "Kunci periode gaji?", description: "Data menjadi final, lembur ditandai terbayar, dan jurnal beban gaji dikirim ke akuntansi. Tidak dapat dibatalkan.", confirmText: "Kunci" })) aksi("kunci", "Periode dikunci & diposting"); }}>Kunci & posting</Button>
            </>
          )}
        </div>
        {data.peringatan.length > 0 && <Alert tone="warning" className="mt-4" title="Perhatian">{data.peringatan.join(" · ")} — memengaruhi hitung ulang PPh 21 Desember.</Alert>}
      </Card>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Total pendapatan" value={rupiah(data.total_bruto)} hint={`${data.slip.length} pegawai`} />
        <StatCard label="Total potongan" value={rupiah(data.total_potongan)} tone="warning" />
        <StatCard label="Total ditransfer" value={rupiah(data.total_neto)} tone="success" />
      </div>

      <Tabs value={tab} onValueChange={setTab} items={[{ value: "slip", label: "Slip pegawai" }, { value: "rekap", label: "Rekap per unit" }]}>
        <TabPanel value="slip">
          <Card padded={false}>
            <div className="border-b border-border p-4"><SearchInput value={q} onChange={setQ} placeholder="Cari nama / NIP / unit" shortcut={false} /></div>
            <DataTable
              rows={rows}
              rowKey={(s) => s.id}
              onRowClick={(s) => setSlipId(s.id)}
              empty={<EmptyState title={data.status === "DRAFT" ? "Klik “Hitung gaji” untuk membuat slip" : "Tidak ada slip"} description="Pegawai yang diproses: memiliki komponen gaji tetap (atur di Data Pegawai → tab Gaji)." />}
              columns={[
                { key: "nama", header: "Pegawai", cell: (s) => <div><p className="font-semibold">{s.nama}</p><p className="text-xs text-muted">{s.nip} · {s.unit_nama ?? "-"}</p></div> },
                { key: "pend", header: "Pendapatan", align: "right", cell: (s) => <span className="tabular">{rupiah(s.total_pendapatan)}</span> },
                { key: "iuran", header: "Iuran BPJS", align: "right", cell: (s) => <span className="tabular">{rupiah(s.iuran_pegawai)}</span>, hideOnMobile: true },
                { key: "pph", header: "PPh 21", align: "right", cell: (s) => <span className="tabular">{rupiah(s.pph21)} {s.metode_pph === "PASAL17" && <Badge tone="info">Ps.17</Badge>}</span> },
                { key: "neto", header: "Diterima", align: "right", cell: (s) => <span className="tabular font-bold">{rupiah(s.neto)}</span> },
                { key: "manual", header: "", cell: (s) => (s.jumlah_manual ? <Badge tone="accent">{s.jumlah_manual} manual</Badge> : null) },
              ]}
            />
          </Card>
        </TabPanel>
        <TabPanel value="rekap">
          <Card padded={false}>
            <DataTable
              rows={rekap.data}
              loading={rekap.isLoading}
              rowKey={(r) => r.unit}
              columns={[
                { key: "unit", header: "Unit", cell: (r) => <b>{r.unit}</b> },
                { key: "pegawai", header: "Pegawai", align: "right", cell: (r) => r.pegawai },
                { key: "bruto", header: "Pendapatan", align: "right", cell: (r) => <span className="tabular">{rupiah(r.bruto)}</span> },
                { key: "perusahaan", header: "Iuran perusahaan", align: "right", cell: (r) => <span className="tabular">{rupiah(r.iuran_perusahaan)}</span> },
                { key: "pph", header: "PPh 21", align: "right", cell: (r) => <span className="tabular">{rupiah(r.pph21)}</span> },
                { key: "neto", header: "Diterima", align: "right", cell: (r) => <span className="tabular font-bold">{rupiah(r.neto)}</span> },
              ]}
            />
          </Card>
        </TabPanel>
      </Tabs>
      <SlipDrawer periodeId={id} slipId={slipId} editable={editable} onClose={() => setSlipId(null)} />
    </div>
  );
}
