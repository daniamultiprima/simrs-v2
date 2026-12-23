"use client";

/**
 * HALAMAN /usg — daftar laporan USG terstruktur lintas kunjungan (obstetri, ginekologi, abdomen, lainnya):
 * saring periode/jenis/status/pasien, buka detail (cetak, tanda tangan, koreksi HPL). Pengisian dari RME
 * (tab USG, panel Kehamilan & ANC) atau worklist radiologi (layanan USG).
 */
import { useState } from "react";
import { ScanLine } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { Card, PageHeader } from "@/components/ui/card";
import { Field, FormGrid } from "@/components/ui/field";
import { Select } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { TanggalInput } from "@/components/ui/standar-input";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Badge } from "@/components/ui/badge";
import { LABEL_JENIS, teksUk, useUsgDaftar, type DaftarUsg } from "./api";
import { UsgLaci } from "./usg-panel";

export function UsgPage() {
  const hari = toInputDate();
  const [f, setF] = useState({ dari: `${hari.slice(0, 8)}01`, sampai: hari, jenis: "", status: "", q: "" });
  const q = useUsgDaftar(f);
  const [buka, setBuka] = useState<DaftarUsg | null>(null);
  const cols: Column<DaftarUsg>[] = [
    { key: "waktu", header: "Waktu", cell: (r) => tanggalJam(r.waktu) },
    { key: "pasien", header: "Pasien", cell: (r) => <div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">{r.no_rm} · {r.no_registrasi}</p></div> },
    { key: "jenis", header: "Jenis", cell: (r) => <span>{LABEL_JENIS[r.jenis]}{r.jenis === "OBSTETRI" && r.trimester ? ` TM${r.trimester}` : ""}{r.order_item_id ? <Badge tone="info" className="ml-1">radiologi</Badge> : null}</span> },
    { key: "hasil", header: "Ringkas", cell: (r) => <span className="text-sm">{[r.jumlah_janin && r.jumlah_janin > 1 ? `${r.jumlah_janin} janin` : null, r.uk_usg_hari !== null ? `UK ${teksUk(r.uk_usg_hari)}` : null, r.tbj_gram ? `TBJ ${r.tbj_gram.toLocaleString("id-ID")} g` : null, r.hpl_usg ? `HPL ${tanggal(r.hpl_usg)}` : null].filter(Boolean).join(" · ") || "-"}</span>, hideOnMobile: true },
    { key: "kesimpulan", header: "Kesimpulan", cell: (r) => <span className="line-clamp-2 text-sm text-muted">{r.kesimpulan ?? "-"}</span>, hideOnMobile: true },
    { key: "dokter", header: "Dokter / pemeriksa", cell: (r) => r.dokter_nama ?? r.pemeriksa_nama ?? "-", hideOnMobile: true },
    { key: "status", header: "Status", cell: (r) => (r.status === "FINAL" ? <Badge tone="success">Final</Badge> : <Badge tone="warning">Draf</Badge>) },
  ];
  return (
    <div>
      <PageHeader title="USG" description="Laporan ultrasonografi terstruktur — biometri & taksiran berat janin otomatis, grafik pertumbuhan, ginekologi (O-RADS), abdomen." />
      <Card>
        <FormGrid cols={4} className="mb-4">
          <Field label="Dari"><TanggalInput value={f.dari} onChange={(v) => setF((p) => ({ ...p, dari: v }))} /></Field>
          <Field label="Sampai"><TanggalInput value={f.sampai} onChange={(v) => setF((p) => ({ ...p, sampai: v }))} /></Field>
          <Field label="Jenis">
            <Select value={f.jenis} onChange={(e) => setF((p) => ({ ...p, jenis: e.target.value }))} options={[{ value: "", label: "Semua" }, ...Object.entries(LABEL_JENIS).map(([value, label]) => ({ value, label }))]} />
          </Field>
          <Field label="Status">
            <Select value={f.status} onChange={(e) => setF((p) => ({ ...p, status: e.target.value }))} options={[{ value: "", label: "Semua" }, { value: "DRAF", label: "Draf" }, { value: "FINAL", label: "Final" }]} />
          </Field>
        </FormGrid>
        <SearchInput value={f.q} onChange={(v) => setF((p) => ({ ...p, q: v }))} placeholder="Cari nama pasien / No. RM" className="mb-3 max-w-sm" />
        <DataTable
          columns={cols}
          rows={q.data}
          rowKey={(r) => r.id}
          loading={q.isLoading}
          error={q.error ? errorMessage(q.error) : null}
          onRetry={() => q.refetch()}
          onRowClick={setBuka}
          empty={<div className="py-8 text-center text-sm text-muted"><ScanLine className="mx-auto mb-2 size-8 text-subtle" />Tidak ada laporan USG pada periode ini.</div>}
        />
      </Card>
      <UsgLaci id={buka?.id ?? null} onClose={() => setBuka(null)} kunjunganId={buka?.kunjungan_id ?? 0} />
    </div>
  );
}
