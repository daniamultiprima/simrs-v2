"use client";

/**
 * PENGGAJIAN — daftar periode bulanan & ringkasan tahunan (dasar bukti potong 1721-A1).
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Plus } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { angka, rupiah, tanggalSingkat } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable } from "@/components/ui/data-table";
import { errorMessage } from "@/lib/api";
import { EmptyState, Alert } from "@/components/ui/feedback";
import { AngkaInput } from "@/components/ui/standar-input";
import { useSdmGet, useSdmMutation } from "../sdm/api";
import { NAMA_BULAN, STATUS_PERIODE } from "../sdm/labels";

type Periode = { id: number; nama: string; tahun: number; bulan: number; tanggal_bayar: string; status: string; jumlah_slip: number; total_bruto: number; total_neto: number; dihitung_nama: string | null; disetujui_nama: string | null };
type A1 = { pegawai_id: number; nama: string; nip: string; nik: string | null; ptkp: string; masa_awal: number; masa_akhir: number; jumlah_bulan: number; bruto: number; biaya_jabatan: number; iuran_pensiun: number; neto: number; ptkp_nilai: number; pkp: number; pph21_terutang: number; pph21_dipotong: number; selisih: number };

export function PeriodeListPage() {
  const router = useRouter();
  const { can } = useAuth();
  const m = useSdmMutation();
  const [s, setS] = useUrlState({ tab: "periode", tahun: String(new Date().getFullYear()) });
  const periode = useSdmGet<Periode[]>("/penggajian/periode", { tahun: s.tahun });
  const a1 = useSdmGet<A1[]>(s.tab === "a1" ? "/penggajian/a1" : null, { tahun: s.tahun });
  const [open, setOpen] = useState(false);
  const now = new Date();
  const [v, setV] = useState({ tahun: String(now.getFullYear()), bulan: String(now.getMonth() + 1), tanggal_bayar: "", jasa_pelayanan_persen: 0 as number | "" });
  // Persen dulu dikirim mentah sebagai teks ("12,5" → tidak terbaca server).
  const persenSalah = v.jasa_pelayanan_persen !== "" && !(v.jasa_pelayanan_persen >= 0 && v.jasa_pelayanan_persen <= 100);
  const tahunSalah = !/^\d{4}$/.test(v.tahun);

  const eksporA1 = () =>
    a1.data &&
    exportExcel({
      filename: `ringkasan-pph21-${s.tahun}`,
      sheets: [{
        name: "PPh21 Tahunan",
        title: `Ringkasan PPh 21 Tahunan ${s.tahun} (dasar bukti potong 1721-A1)`,
        columns: [
          { header: "NIP", key: "nip", width: 12, format: "text" },
          { header: "Nama", key: "nama", width: 28 },
          { header: "NIK", key: "nik", width: 18, format: "text" },
          { header: "PTKP", key: "ptkp", width: 7 },
          { header: "Masa", key: "masa", width: 9 },
          { header: "Bruto", key: "bruto", width: 15, format: "rupiah" },
          { header: "Biaya jabatan", key: "biaya_jabatan", width: 14, format: "rupiah" },
          { header: "Iuran JHT+JP", key: "iuran_pensiun", width: 14, format: "rupiah" },
          { header: "Neto", key: "neto", width: 15, format: "rupiah" },
          { header: "PTKP (Rp)", key: "ptkp_nilai", width: 13, format: "rupiah" },
          { header: "PKP", key: "pkp", width: 15, format: "rupiah" },
          { header: "PPh terutang", key: "pph21_terutang", width: 14, format: "rupiah" },
          { header: "PPh dipotong", key: "pph21_dipotong", width: 14, format: "rupiah" },
        ],
        rows: a1.data.map((r) => ({ ...r, masa: `${r.masa_awal}–${r.masa_akhir}` })),
      }],
    });

  return (
    <>
      <PageHeader
        title="Penggajian"
        description="Proses gaji bulanan: hitung → periksa → setujui → kunci. PPh 21 memakai TER (PP 58/2023) dan dihitung ulang setahun di Desember."
        actions={can("gaji.proses") && <Button icon={<Plus />} onClick={() => setOpen(true)}>Periode baru</Button>}
      />
      <Tabs value={s.tab} onValueChange={(tab) => setS({ tab })} items={[{ value: "periode", label: "Periode gaji" }, { value: "a1", label: "Ringkasan tahunan (A1)" }]}>
        <div className="mt-4 flex items-end gap-3">
          <Field label="Tahun" className="w-32"><Input inputMode="numeric" maxLength={4} value={s.tahun} onChange={(e) => setS({ tahun: e.target.value.replace(/\D/g, "").slice(0, 4) })} /></Field>
          {s.tab === "a1" && <Button variant="outline" icon={<Download />} onClick={eksporA1} disabled={!a1.data?.length}>Excel</Button>}
        </div>
        <TabPanel value="periode">
          <Card padded={false}>
            <DataTable
              rows={periode.data}
              loading={periode.isLoading}
              error={periode.error ? errorMessage(periode.error) : null}
              onRetry={periode.refetch}
              rowKey={(p) => p.id}
              onRowClick={(p) => router.push(`/penggajian/${p.id}`)}
              empty={<EmptyState title="Belum ada periode gaji" action={can("gaji.proses") && <Button icon={<Plus />} onClick={() => setOpen(true)}>Buat periode</Button>} />}
              columns={[
                { key: "nama", header: "Periode", cell: (p) => <b>{p.nama}</b> },
                { key: "bayar", header: "Tanggal bayar", cell: (p) => tanggalSingkat(p.tanggal_bayar) },
                { key: "slip", header: "Pegawai", align: "right", cell: (p) => angka(p.jumlah_slip) },
                { key: "bruto", header: "Total pendapatan", align: "right", cell: (p) => <span className="tabular">{rupiah(p.total_bruto)}</span> },
                { key: "neto", header: "Total diterima", align: "right", cell: (p) => <span className="tabular font-semibold">{rupiah(p.total_neto)}</span> },
                { key: "status", header: "Status", cell: (p) => <StatusBadge status={p.status} map={STATUS_PERIODE} /> },
              ]}
            />
          </Card>
        </TabPanel>
        <TabPanel value="a1">
          <Alert tone="info" className="mb-4">Dihitung dari slip periode yang sudah disetujui. Selisih ≠ 0 berarti masa pajak terakhir (Desember) belum diproses atau ada penghasilan di luar sistem.</Alert>
          <Card padded={false}>
            <DataTable
              rows={a1.data}
              loading={a1.isLoading}
              error={a1.error ? errorMessage(a1.error) : null}
              onRetry={a1.refetch}
              rowKey={(r) => r.pegawai_id}
              empty={<EmptyState title="Belum ada data tahun ini" />}
              columns={[
                { key: "nama", header: "Pegawai", cell: (r) => <div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{r.nip} · {r.ptkp} · masa {r.masa_awal}–{r.masa_akhir}</p></div> },
                { key: "bruto", header: "Bruto", align: "right", cell: (r) => <span className="tabular">{rupiah(r.bruto)}</span> },
                { key: "neto", header: "Neto", align: "right", cell: (r) => <span className="tabular">{rupiah(r.neto)}</span>, hideOnMobile: true },
                { key: "pkp", header: "PKP", align: "right", cell: (r) => <span className="tabular">{rupiah(r.pkp)}</span>, hideOnMobile: true },
                { key: "terutang", header: "PPh terutang", align: "right", cell: (r) => <span className="tabular">{rupiah(r.pph21_terutang)}</span> },
                { key: "dipotong", header: "PPh dipotong", align: "right", cell: (r) => <span className="tabular">{rupiah(r.pph21_dipotong)}</span> },
                { key: "selisih", header: "Selisih", align: "right", cell: (r) => <span className={r.selisih === 0 ? "tabular text-success" : "tabular font-semibold text-warning"}>{rupiah(r.selisih)}</span> },
              ]}
            />
          </Card>
        </TabPanel>
      </Tabs>

      <Modal
        onSubmit={() => m.mutate({ method: "post", path: "/penggajian/periode", body: { ...v, tahun: Number(v.tahun), bulan: Number(v.bulan), jasa_pelayanan_persen: v.jasa_pelayanan_persen === "" ? 0 : v.jasa_pelayanan_persen }, pesan: "Periode dibuat" }, { onSuccess: () => setOpen(false) })}
        open={open}
        onOpenChange={setOpen}
        title="Periode gaji baru"
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Batal</Button><Button type="submit" loading={m.isPending} disabled={!v.tanggal_bayar || persenSalah || tahunSalah}>Buat</Button></>}
      >
        <FormGrid cols={2}>
          <Field label="Bulan"><Select value={v.bulan} onChange={(e) => setV((x) => ({ ...x, bulan: e.target.value }))} options={NAMA_BULAN.map((n, i) => ({ value: String(i + 1), label: n }))} /></Field>
          <Field label="Tahun" error={tahunSalah ? "4 digit, mis. 2026" : undefined}><Input inputMode="numeric" maxLength={4} invalid={tahunSalah} value={v.tahun} onChange={(e) => setV((x) => ({ ...x, tahun: e.target.value.replace(/\D/g, "").slice(0, 4) }))} /></Field>
          <Field label="Tanggal bayar" required><Input type="date" value={v.tanggal_bayar} onChange={(e) => setV((x) => ({ ...x, tanggal_bayar: e.target.value }))} /></Field>
          <Field label="% jasa pelayanan dibagikan" error={persenSalah ? "Isi 0–100 (contoh 12,5)" : undefined} hint="Dari komponen jasa pelayanan tarif tindakan nakes (0 = tidak dibagikan)">
            <AngkaInput trailing="%" invalid={persenSalah} value={v.jasa_pelayanan_persen} onChange={(n) => setV((x) => ({ ...x, jasa_pelayanan_persen: n }))} />
          </Field>
        </FormGrid>
      </Modal>
    </>
  );
}
