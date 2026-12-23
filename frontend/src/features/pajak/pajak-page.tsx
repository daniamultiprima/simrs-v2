"use client";

/**
 * PAJAK & e-BUPOT CORETAX (N2-08, PER-11/PJ/2025 jo. PER-12/PJ/2026).
 * Tab: Rekap & ekspor per masa (BPMP/BP21/BPPU, BPA1 tahunan) · Bukti potong · Lawan transaksi ·
 * Objek pajak · Pengaturan pemotong. Ekspor XML mengikuti templat resmi DJP; .xlsx berkolom
 * sama dengan lembar DATA converter DJP (untuk pemeriksaan sebelum impor).
 */
import { useState } from "react";
import { toast } from "sonner";
import { Download, FileSpreadsheet, FileText, Landmark, Receipt, Users } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { downloadFromApi } from "@/lib/download";
import { errorMessage } from "@/lib/api";
import { rupiah } from "@/lib/format";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { DataTable, type Column } from "@/components/ui/data-table";
import { useAkt } from "@/features/akuntansi/api";
import { BULAN, LABEL_JENIS, formatNpwp, type BarisEkspor, type JenisBupot, type Pratinjau, type RekapMasa } from "./api";
import { BuktiPotongTab } from "./bukti-potong-tab";
import { LawanTab } from "./lawan-tab";
import { ObjekTab, PengaturanTab } from "./master-tab";

const sekarang = new Date();
const TAHUN = Array.from({ length: 6 }, (_, i) => String(sekarang.getFullYear() - i));

function TombolEkspor({ jenis, tahun, bulan }: { jenis: JenisBupot; tahun: string; bulan: string }) {
  const [sibuk, setSibuk] = useState<string | null>(null);
  const unduh = async (format: "xml" | "xlsx") => {
    setSibuk(format);
    try {
      const nama = await downloadFromApi(`/akuntansi/pajak/ekspor/${jenis}`, { tahun, bulan: jenis === "BPA1" ? undefined : bulan, format }, `${jenis}.${format}`);
      toast.success(`Berkas ${nama} diunduh`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSibuk(null);
    }
  };
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" icon={<Download />} loading={sibuk === "xml"} onClick={() => unduh("xml")}>XML Coretax</Button>
      <Button size="sm" variant="outline" icon={<FileSpreadsheet />} loading={sibuk === "xlsx"} onClick={() => unduh("xlsx")}>Excel</Button>
    </div>
  );
}

function PratinjauTabel({ jenis, tahun, bulan }: { jenis: JenisBupot; tahun: string; bulan: string }) {
  const { data, isLoading, error, refetch } = useAkt<Pratinjau>(`/pajak/pratinjau/${jenis}`, { tahun, bulan: jenis === "BPA1" ? undefined : bulan });
  const kolom: Column<BarisEkspor>[] = [
    { key: "nama", header: "Nama", cell: (r) => <span className="font-semibold">{r.nama}</span> },
    { key: "tin", header: "NPWP / NIK", cell: (r) => <span className="tabular">{r.tin ? formatNpwp(String(r.tin)) : <span className="text-danger">belum ada</span>}</span> },
    { key: "objek", header: "Objek", hideOnMobile: true, cell: (r) => r.kode_objek ?? "-" },
    {
      key: "dasar",
      header: jenis === "BPPU" ? "DPP" : jenis === "BPA1" ? "Gaji" : "Bruto",
      align: "right",
      cell: (r) => <span className="tabular">{rupiah(Number(jenis === "BPPU" ? r.dpp : jenis === "BPA1" ? r.gaji : r.bruto))}</span>,
    },
    { key: "pph", header: jenis === "BPA1" ? "PPh 21 setahun" : "PPh", align: "right", cell: (r) => <span className="tabular font-semibold">{rupiah(Number(jenis === "BPA1" ? r.pph_setahun : r.pph))}</span> },
  ];
  if (error) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  return (
    <div className="space-y-3">
      {data?.masalah.length ? (
        <Alert tone="danger" title="Data belum lengkap — ekspor ditolak sampai diperbaiki">
          <ul className="list-disc pl-5">{data.masalah.slice(0, 10).map((m) => <li key={m}>{m}</li>)}</ul>
        </Alert>
      ) : null}
      {jenis === "BPA1" && data?.belum.length ? (
        <Alert tone="info" title={`${data.belum.length} pegawai belum mencapai masa pajak terakhir`}>
          BPA1 dibuat setelah slip Desember / bulan berhenti bekerja (metode Pasal 17) disetujui: {data.belum.slice(0, 6).map((b) => b.nama).join(", ")}{data.belum.length > 6 ? ", …" : ""}
        </Alert>
      ) : null}
      <DataTable columns={kolom} rows={data?.rows} rowKey={(r) => `${r.nama}-${r.tin}-${r.no_bukti ?? ""}`} loading={isLoading} empty={<EmptyState icon={<FileText />} title={`Tidak ada data ${jenis} untuk masa ini`} />} />
    </div>
  );
}

function RekapTab() {
  const { can } = useAuth();
  const [s, set] = useUrlState({ tahun: String(sekarang.getFullYear()), bulan: String(sekarang.getMonth() + 1), jenis: "BPMP" });
  const { data, isLoading, error, refetch } = useAkt<RekapMasa>("/pajak/rekap", { tahun: s.tahun, bulan: s.bulan });
  const jenis = s.jenis as JenisBupot;
  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Select aria-label="Tahun pajak" className="w-28" value={s.tahun} onChange={(e) => set({ tahun: e.target.value })} options={TAHUN.map((t) => ({ value: t, label: t }))} />
          <Select aria-label="Masa pajak" className="w-40" value={s.bulan} onChange={(e) => set({ bulan: e.target.value })} options={BULAN.map((b, i) => ({ value: String(i + 1), label: b }))} />
          <p className="text-sm text-muted">Masa {BULAN[Number(s.bulan) - 1]} {s.tahun} — bukti potong diunggah ke Coretax (menu e-Bupot → Impor Data) paling lambat sebelum SPT Masa disampaikan.</p>
        </div>
      </Card>
      {error ? (
        <ErrorState message={errorMessage(error)} onRetry={refetch} />
      ) : isLoading || !data ? (
        <Spinner />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard icon={<Users />} label="BPMP — pegawai tetap" value={rupiah(data.bpmp.pph)} hint={`${data.bpmp.jumlah} pegawai · bruto ${rupiah(data.bpmp.bruto)}`} />
            <StatCard icon={<Receipt />} tone="info" label="BP21 — bukan pegawai" value={rupiah(data.bp21.pph)} hint={`${data.bp21.jumlah} bukti · bruto ${rupiah(data.bp21.bruto)}`} />
            <StatCard icon={<Landmark />} tone="accent" label="BPPU — PPh 23 vendor" value={rupiah(data.bppu.pph)} hint={`${data.bppu.jumlah} bukti · DPP ${rupiah(data.bppu.bruto)}`} />
          </div>
          {data.peringatan.length > 0 && (
            <Alert tone="warning" title="Perlu diperhatikan">
              <ul className="list-disc pl-5">{data.peringatan.map((p) => <li key={p}>{p}</li>)}</ul>
            </Alert>
          )}
        </>
      )}
      <Card>
        <CardHeader
          title="Pratinjau & ekspor berkas impor Coretax"
          description="XML sesuai templat resmi DJP (Template XML & Converter Excel ke XML). NPWP & ID TKU pemotong diambil dari tab Pengaturan."
          actions={can("pajak.kelola") ? <TombolEkspor jenis={jenis} tahun={s.tahun} bulan={s.bulan} /> : null}
        />
        <Select aria-label="Jenis bukti potong" className="mb-4 max-w-md" value={s.jenis} onChange={(e) => set({ jenis: e.target.value })} options={(Object.keys(LABEL_JENIS) as JenisBupot[]).map((j) => ({ value: j, label: j === "BPA1" ? `${LABEL_JENIS[j]} — tahun ${s.tahun}` : LABEL_JENIS[j] }))} />
        <PratinjauTabel jenis={jenis} tahun={s.tahun} bulan={s.bulan} />
      </Card>
    </div>
  );
}

export function PajakPage() {
  const { can } = useAuth();
  const [s, set] = useUrlState({ tab: "rekap" });
  return (
    <>
      <PageHeader title="Pajak & e-Bupot Coretax" description="PPh 21 pegawai (BPMP/BPA1) dari penggajian, PPh 21 dokter mitra (BP21) dari jasa pelayanan, PPh 23 vendor (BPPU) dari utang usaha — rekap per masa & ekspor impor Coretax." />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => set({ tab })}
        items={[
          { value: "rekap", label: "Rekap & ekspor" },
          { value: "bupot", label: "Bukti potong" },
          { value: "lawan", label: "Lawan transaksi" },
          { value: "objek", label: "Objek pajak" },
          { value: "pengaturan", label: "Pengaturan", hidden: !can("pajak.kelola") },
        ]}
      >
        <TabPanel value="rekap"><RekapTab /></TabPanel>
        <TabPanel value="bupot"><BuktiPotongTab /></TabPanel>
        <TabPanel value="lawan"><LawanTab /></TabPanel>
        <TabPanel value="objek"><ObjekTab /></TabPanel>
        <TabPanel value="pengaturan"><PengaturanTab /></TabPanel>
      </Tabs>
    </>
  );
}
