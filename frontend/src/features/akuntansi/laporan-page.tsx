"use client";

/**
 * LAPORAN KEUANGAN (SAK EP) — satu halaman, tab per laporan, ekspor Excel & cetak.
 */
import { useState } from "react";
import { toast } from "sonner";
import { FileCheck2, Save } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Field, FormGrid } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { useAkt, useAktMutation } from "./api";
import { BalanceIndicator, ExportPrint, PeriodeFilter, presetPeriode, Rp, StatementTable } from "./components";
import { arusKasRows, labaRugiRows, OPINI, posisiRows, type ArusKas, type LabaRugi, type NeracaSaldo, type PerubahanEkuitas, type Posisi } from "./laporan-data";

const cols = (extra: { header: string; key: string }[] = []) => [{ header: "Kode", key: "kode" }, { header: "Uraian", key: "nama", width: 50 }, { header: "Nilai", key: "nilai", format: "rupiah" as const }, ...extra.map((e) => ({ ...e, format: "rupiah" as const }))];
const qs = (o: Record<string, string>) => new URLSearchParams(o).toString();

function NeracaSaldoTab({ dari, sampai }: { dari: string; sampai: string }) {
  const { data, isLoading, error } = useAkt<NeracaSaldo>("/laporan/neraca-saldo", { dari, sampai });
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} />;
  const keys = ["awal_debit", "awal_kredit", "mutasi_debit", "mutasi_kredit", "akhir_debit", "akhir_kredit"] as const;
  return (
    <Card>
      <CardHeader title="Neraca saldo" description={`${tanggal(dari)} – ${tanggal(sampai)}`} actions={<><BalanceIndicator ok={data.seimbang} /><ExportPrint filename={`neraca-saldo-${dari}-${sampai}`} printHref={`/cetak/akuntansi/neraca-saldo?${qs({ dari, sampai })}`} sheets={() => [{ name: "Neraca Saldo", title: "Neraca Saldo", subtitle: `${dari} s.d. ${sampai}`, columns: [{ header: "Kode", key: "kode" }, { header: "Akun", key: "nama", width: 40 }, ...keys.map((k) => ({ header: k.replace("_", " "), key: k, format: "rupiah" as const }))], rows: data.rows }]} /></>} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[980px] text-sm">
          <thead className="border-b border-border text-xs uppercase text-muted">
            <tr><th rowSpan={2} className="py-2 text-left">Akun</th><th colSpan={2} className="text-center">Saldo awal</th><th colSpan={2} className="text-center">Mutasi</th><th colSpan={2} className="text-center">Saldo akhir</th></tr>
            <tr>{["Debit", "Kredit", "Debit", "Kredit", "Debit", "Kredit"].map((h, i) => <th key={i} className="py-1 text-right">{h}</th>)}</tr>
          </thead>
          <tbody>{data.rows.map((r) => <tr key={r.akun_id} className="border-b border-border/60"><td className="py-1.5"><span className="tabular mr-2 text-xs text-subtle">{r.kode}</span>{r.nama}</td>{keys.map((k) => <td key={k} className="text-right"><Rp v={r[k]} muted /></td>)}</tr>)}</tbody>
          <tfoot className="border-t-2 border-border font-bold"><tr><td className="py-2">Total</td>{keys.map((k) => <td key={k} className="text-right"><Rp v={data.total[k]} /></td>)}</tr></tfoot>
        </table>
      </div>
    </Card>
  );
}

function PosisiTab({ per, banding }: { per: string; banding: string }) {
  const { data, isLoading, error } = useAkt<{ kini: Posisi; banding: Posisi }>("/laporan/posisi-keuangan", { per, banding });
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} />;
  const rows = posisiRows(data.kini, data.banding);
  return (
    <Card>
      <CardHeader title="Laporan Posisi Keuangan" description={`Per ${tanggal(per)} (pembanding ${tanggal(banding)})`} actions={<><BalanceIndicator ok={data.kini.seimbang} labelOk="Aset = Liabilitas + Ekuitas" /><ExportPrint filename={`posisi-keuangan-${per}`} printHref={`/cetak/akuntansi/posisi-keuangan?${qs({ per, banding })}`} sheets={() => [{ name: "Posisi Keuangan", title: "Laporan Posisi Keuangan", subtitle: `Per ${per}`, columns: cols([{ header: `Per ${banding}`, key: "banding" }]), rows }]} /></>} />
      <StatementTable rows={rows} kolomBanding labelKini={tanggal(per)} labelBanding={tanggal(banding)} />
    </Card>
  );
}

function LabaRugiTab({ dari, sampai }: { dari: string; sampai: string }) {
  const [format, setFormat] = useState<"sifat" | "fungsi">("fungsi");
  const [unit, setUnit] = useState<{ id: number | null; nama?: string }>({ id: null });
  const tahunLalu = (s: string) => `${Number(s.slice(0, 4)) - 1}${s.slice(4)}`;
  const { data, isLoading, error } = useAkt<{ kini: LabaRugi; banding: LabaRugi | null }>("/laporan/laba-rugi", { dari, sampai, format, banding_dari: tahunLalu(dari), banding_sampai: tahunLalu(sampai), unit_id: unit.id ?? undefined });
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} />;
  const rows = labaRugiRows(data.kini, data.banding);
  return (
    <Card>
      <CardHeader title={unit.id ? `Laba Rugi — ${unit.nama ?? "unit"}` : "Laporan Laba Rugi & Penghasilan Komprehensif Lain"} description={`${tanggal(dari)} – ${tanggal(sampai)} · pembanding periode sama tahun lalu${unit.id ? " · hanya baris jurnal ber-unit ini (overhead tanpa unit tidak termasuk)" : ""}`}
        actions={<><div className="w-56"><Combobox<number> endpoint="/master/unit/options" value={unit.id} initialLabel={unit.nama} onChange={(v, o) => setUnit({ id: v, nama: o?.label ? String(o.label) : undefined })} placeholder="Semua unit (entitas)" /></div><Select className="w-48" value={format} onChange={(e) => setFormat(e.target.value as "sifat" | "fungsi")} options={[{ value: "fungsi", label: "Beban menurut fungsi" }, { value: "sifat", label: "Beban menurut sifat" }]} /><ExportPrint filename={`laba-rugi-${dari}-${sampai}`} printHref={unit.id ? undefined : `/cetak/akuntansi/laba-rugi?${qs({ dari, sampai, format })}`} sheets={() => [{ name: "Laba Rugi", title: unit.id ? `Laporan Laba Rugi — ${unit.nama ?? "unit"}` : "Laporan Laba Rugi", subtitle: `${dari} s.d. ${sampai}`, columns: cols([{ header: "Tahun lalu", key: "banding" }]), rows }]} /></>} />
      <StatementTable rows={rows} kolomBanding labelKini="Periode ini" labelBanding="Tahun lalu" />
    </Card>
  );
}

function EkuitasTab({ dari, sampai }: { dari: string; sampai: string }) {
  const { data, isLoading, error } = useAkt<PerubahanEkuitas>("/laporan/perubahan-ekuitas", { dari, sampai });
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} />;
  return (
    <Card>
      <CardHeader title="Laporan Perubahan Ekuitas" description={`${tanggal(dari)} – ${tanggal(sampai)}`} actions={<><BalanceIndicator ok={data.cocok} labelOk="Rekonsiliasi cocok" /><ExportPrint filename={`perubahan-ekuitas-${dari}-${sampai}`} printHref={`/cetak/akuntansi/perubahan-ekuitas?${qs({ dari, sampai })}`} sheets={() => [{ name: "Perubahan Ekuitas", columns: [{ header: "Uraian", key: "uraian", width: 46 }, { header: "Modal", key: "modal", format: "rupiah" }, { header: "Saldo laba", key: "saldo_laba", format: "rupiah" }, { header: "PKL", key: "pkl", format: "rupiah" }, { header: "Total", key: "total", format: "rupiah" }], rows: data.baris }]} /></>} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">Uraian</th><th className="text-right">Modal disetor</th><th className="text-right">Saldo laba</th><th className="text-right">Penghasilan kompr. lain</th><th className="text-right">Total ekuitas</th></tr></thead>
          <tbody>{data.baris.map((b) => <tr key={b.uraian} className={`border-b border-border/60 ${b.akhir ? "bg-primary-soft font-bold" : ""}`}><td className="py-1.5">{b.uraian}</td><td className="text-right"><Rp v={b.modal} muted={!b.akhir} /></td><td className="text-right"><Rp v={b.saldo_laba} muted={!b.akhir} /></td><td className="text-right"><Rp v={b.pkl} muted={!b.akhir} /></td><td className="text-right"><Rp v={b.total} bold /></td></tr>)}</tbody>
        </table>
      </div>
    </Card>
  );
}

function ArusKasTab({ dari, sampai }: { dari: string; sampai: string }) {
  const { data, isLoading, error } = useAkt<ArusKas>("/laporan/arus-kas", { dari, sampai });
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} />;
  const rows = arusKasRows(data);
  return (
    <Card>
      <CardHeader title="Laporan Arus Kas (metode tidak langsung)" description={`${tanggal(dari)} – ${tanggal(sampai)}`} actions={<><BalanceIndicator ok={data.cocok} labelOk="Kas awal + arus = kas akhir" /><ExportPrint filename={`arus-kas-${dari}-${sampai}`} printHref={`/cetak/akuntansi/arus-kas?${qs({ dari, sampai })}`} sheets={() => [{ name: "Arus Kas", columns: cols(), rows }]} /></>} />
      <StatementTable rows={rows} />
    </Card>
  );
}

type LrUnitRow = { unit_id: number | null; nama: string; pendapatan_usaha: number; beban_pokok: number; laba_kotor: number; beban_usaha: number; pendapatan_lain: number; beban_lain: number; laba: number; margin: number | null; alokasi_overhead: number; laba_setelah_alokasi: number };
function LabaRugiUnitTab({ dari, sampai }: { dari: string; sampai: string }) {
  const [alokasi, setAlokasi] = useState(false);
  const { data, isLoading, error } = useAkt<{ rows: LrUnitRow[]; total: LrUnitRow; alokasi: boolean; persen_tanpa_unit: number }>("/laporan/laba-rugi-unit", { dari, sampai, alokasi: alokasi ? 1 : 0 });
  const kolom: { key: keyof LrUnitRow; header: string; hanyaAlokasi?: boolean }[] = [
    { key: "pendapatan_usaha", header: "Pendapatan usaha" }, { key: "beban_pokok", header: "Beban pokok" }, { key: "laba_kotor", header: "Laba kotor" },
    { key: "beban_usaha", header: "Beban usaha" }, { key: "pendapatan_lain", header: "Pend. lain" }, { key: "beban_lain", header: "Beban lain & pajak" }, { key: "laba", header: "Laba (rugi)" },
    { key: "alokasi_overhead", header: "Alokasi overhead", hanyaAlokasi: true }, { key: "laba_setelah_alokasi", header: "Laba setelah alokasi", hanyaAlokasi: true },
  ];
  const tampil = kolom.filter((k) => !k.hanyaAlokasi || alokasi);
  return (
    <Card>
      <CardHeader title="Laba rugi per unit" description={`${tanggal(dari)} – ${tanggal(sampai)} · dari pusat biaya/pendapatan (unit) di baris jurnal`}
        actions={<><Switch checked={alokasi} onChange={setAlokasi} label="Alokasikan overhead tanpa unit (sebanding pendapatan)" />{data && <ExportPrint filename={`laba-rugi-unit-${dari}-${sampai}`} sheets={() => [{ name: "LR per Unit", title: "Laba Rugi per Unit", subtitle: `${dari} s.d. ${sampai}${alokasi ? " · overhead dialokasikan" : ""}`, tanpaTotal: true, columns: [{ header: "Unit", key: "nama", width: 32 }, ...tampil.map((k) => ({ header: k.header, key: k.key as string, format: "rupiah" as const })), { header: "Margin %", key: "margin", format: "number" as const }], rows: [...data.rows, data.total] }]} />}</>} />
      {isLoading ? <Spinner /> : error || !data ? <ErrorState message={errorMessage(error)} /> : (
        <>
          {data.persen_tanpa_unit > 0 && <Alert tone={data.persen_tanpa_unit > 30 ? "warning" : "info"} className="mb-3">{data.persen_tanpa_unit}% nilai pendapatan & beban periode ini tidak diberi unit di jurnalnya (baris &quot;(tanpa unit)&quot;). {alokasi ? "Beban usaha & lain tanpa unit sudah dibagi ke unit sebanding pendapatan usahanya." : "Aktifkan alokasi untuk membagi overhead ke unit."}</Alert>}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] text-sm">
              <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">Unit</th>{tampil.map((k) => <th key={k.key} className="text-right">{k.header}</th>)}<th className="text-right">Margin</th></tr></thead>
              <tbody>{data.rows.map((r) => (
                <tr key={String(r.unit_id)} className={`border-b border-border/60 ${r.unit_id === null ? "italic text-muted" : ""}`}>
                  <td className="py-1.5">{r.nama}</td>
                  {tampil.map((k) => <td key={k.key} className={`text-right ${k.key === "laba" || k.key === "laba_setelah_alokasi" ? "font-semibold" : ""}`}><Rp v={r[k.key] as number} muted={k.key !== "laba" && k.key !== "laba_setelah_alokasi"} /></td>)}
                  <td className="text-right tabular-nums text-xs">{r.margin == null ? "-" : `${r.margin.toLocaleString("id-ID")}%`}</td>
                </tr>
              ))}</tbody>
              <tfoot className="border-t-2 border-border font-bold"><tr><td className="py-2">Total entitas</td>{tampil.map((k) => <td key={k.key} className="text-right"><Rp v={data.total[k.key] as number} /></td>)}<td className="text-right text-xs">{data.total.margin == null ? "-" : `${data.total.margin.toLocaleString("id-ID")}%`}</td></tr></tfoot>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

function PendapatanTab({ dari, sampai }: { dari: string; sampai: string }) {
  const [per, setPer] = useState<"unit" | "penjamin">("unit");
  const { data, isLoading } = useAkt<{ rows: { ref_id: number | null; nama: string; total: number; rincian: { kode: string; akun: string; nilai: number }[] }[]; total: number }>("/laporan/pendapatan", { dari, sampai, per });
  return (
    <Card>
      <CardHeader title={`Pendapatan per ${per}`} description={`${tanggal(dari)} – ${tanggal(sampai)} (bersih setelah diskon & selisih klaim)`} actions={<><Select className="w-40" value={per} onChange={(e) => setPer(e.target.value as "unit" | "penjamin")} options={[{ value: "unit", label: "Per unit" }, { value: "penjamin", label: "Per penjamin" }]} />{data && <ExportPrint filename={`pendapatan-${per}-${dari}-${sampai}`} sheets={() => [{ name: "Pendapatan", columns: [{ header: per === "unit" ? "Unit" : "Penjamin", key: "nama", width: 36 }, { header: "Total", key: "total", format: "rupiah" }], rows: data.rows }]} />}</>} />
      {isLoading || !data ? <Spinner /> : (
        <table className="w-full text-sm">
          <tbody>
            {data.rows.map((g) => (
              <tr key={String(g.ref_id)} className="border-b border-border/60 align-top">
                <td className="py-2 font-semibold">{g.nama}<ul className="mt-1 space-y-0.5 text-xs font-normal text-muted">{g.rincian.map((r) => <li key={r.kode} className="flex justify-between gap-3"><span>{r.kode} {r.akun}</span><Rp v={r.nilai} /></li>)}</ul></td>
                <td className="w-44 py-2 text-right"><Rp v={g.total} bold /></td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t-2 border-border font-bold"><tr><td className="py-2">Total pendapatan</td><td className="text-right"><Rp v={data.total} /></td></tr></tfoot>
        </table>
      )}
    </Card>
  );
}

/** Kerangka Catatan atas Laporan Keuangan (CALK) — diisi akuntan RS. */
function CalkTab() {
  const butir = [
    ["Umum", "Pendirian, badan hukum/penyelenggara, izin operasional, tingkat kompetensi layanan (Permenkes 6/2026), jumlah tempat tidur, susunan direksi."],
    ["Dasar penyusunan", "Laporan keuangan disusun sesuai Standar Akuntansi Keuangan Entitas Privat (SAK EP) dengan basis akrual dan konsep biaya historis, mata uang Rupiah."],
    ["Kebijakan akuntansi signifikan", "Kas & setara kas; piutang & cadangan kerugian kredit (matriks provisi berdasarkan umur); persediaan (FEFO, biaya perolehan); aset tetap & penyusutan (garis lurus / saldo menurun, umur manfaat); pengakuan pendapatan pelayanan (saat jasa diserahkan, termasuk tarif klaim JKN INA-CBG/iDRG dan selisihnya); imbalan kerja; pajak penghasilan."],
    ["Kas dan setara kas", "Rincian per rekening kas & bank (lihat Kas & Bank)."],
    ["Piutang usaha", "Rincian per penjamin & status klaim BPJS, umur piutang, mutasi cadangan kerugian kredit."],
    ["Persediaan", "Obat, BMHP, alat kesehatan, barang non-medis, bahan makanan."],
    ["Aset tetap", "Mutasi harga perolehan & akumulasi penyusutan per kelompok (register aset)."],
    ["Liabilitas", "Utang pemasok (umur utang), utang pajak, utang BPJS, liabilitas imbalan kerja."],
    ["Pendapatan & beban", "Rincian per unit/instalasi dan per penjamin; beban per fungsi & sifat."],
    ["Peristiwa setelah periode pelaporan", "Diisi bila ada."],
  ];
  return (
    <Card>
      <CardHeader title="Catatan atas Laporan Keuangan (kerangka)" description="Kerangka CALK sesuai SAK EP — lengkapi narasinya sebelum diserahkan ke auditor." />
      <ol className="list-decimal space-y-3 pl-5 text-sm">{butir.map(([j, isi]) => <li key={j}><p className="font-semibold">{j}</p><p className="text-muted">{isi}</p></li>)}</ol>
    </Card>
  );
}

/** Paket laporan tahunan untuk Kemenkes (Permenkes 6/2026 Ps. 73: laporan keuangan diaudit). */
function PaketTahunanTab() {
  const { can } = useAuth();
  const [tahun, setTahun] = useState(new Date().getFullYear() - 1);
  const { data, isLoading } = useAkt<{ tahun: number; auditor: Record<string, string>; sudah_tutup_buku: boolean; posisi: Posisi; laba_rugi: LabaRugi; arus_kas: ArusKas }>(`/laporan/paket-tahunan/${tahun}`);
  const [f, setF] = useState<Record<string, string> | null>(null);
  const simpan = useAktMutation<Record<string, unknown>>("put", `/laporan/paket-tahunan/${tahun}`);
  const aud = f ?? data?.auditor ?? {};
  return (
    <Card>
      <CardHeader title="Paket Laporan Keuangan Tahunan" icon={<FileCheck2 />} description="Wajib disampaikan ke Kementerian Kesehatan setiap tahun setelah diaudit (Permenkes No. 6 Tahun 2026 Pasal 73)."
        actions={<><Input inputMode="numeric" maxLength={4} aria-label="Tahun" className="w-28 tabular-nums" value={tahun || ""} onChange={(e) => { setTahun(Number(e.target.value.replace(/\D/g, "").slice(0, 4))); setF(null); }} /><Button variant="outline" size="sm" onClick={() => window.open(`/cetak/akuntansi/paket-tahunan?tahun=${tahun}`, "_blank", "noopener")}>Cetak paket</Button></>} />
      {isLoading || !data ? <Spinner /> : (
        <div className="space-y-5">
          {!data.sudah_tutup_buku && <Alert tone="warning" title={`Tahun ${tahun} belum ditutup`}>Lakukan tutup buku tahunan sebelum laporan final diserahkan.</Alert>}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-surface-2 p-3"><p className="text-xs text-muted">Total aset 31/12/{tahun}</p><p className="text-lg font-bold"><Rp v={data.posisi.total_aset} /></p></div>
            <div className="rounded-xl bg-surface-2 p-3"><p className="text-xs text-muted">Laba bersih {tahun}</p><p className="text-lg font-bold"><Rp v={data.laba_rugi.laba_bersih} /></p></div>
            <div className="rounded-xl bg-surface-2 p-3"><p className="text-xs text-muted">Kas akhir tahun</p><p className="text-lg font-bold"><Rp v={data.arus_kas.kas_akhir} /></p></div>
          </div>
          <FormGrid cols={3}>
            <Field label="Kantor Akuntan Publik"><Input value={aud.nama_kap ?? ""} onChange={(e) => setF({ ...aud, nama_kap: e.target.value })} /></Field>
            <Field label="Akuntan publik (penanggung jawab)"><Input value={aud.akuntan_publik ?? ""} onChange={(e) => setF({ ...aud, akuntan_publik: e.target.value })} /></Field>
            <Field label="Opini"><Select value={aud.opini ?? "BELUM_DIAUDIT"} onChange={(e) => setF({ ...aud, opini: e.target.value })} options={Object.entries(OPINI).map(([value, label]) => ({ value, label }))} /></Field>
            <Field label="No. laporan auditor independen"><Input value={aud.no_laporan_audit ?? ""} onChange={(e) => setF({ ...aud, no_laporan_audit: e.target.value })} /></Field>
            <Field label="Tanggal laporan audit"><Input type="date" value={aud.tanggal_laporan_audit ?? ""} onChange={(e) => setF({ ...aud, tanggal_laporan_audit: e.target.value })} /></Field>
            <Field label="Catatan" className="sm:col-span-3"><Textarea rows={2} value={aud.catatan ?? ""} onChange={(e) => setF({ ...aud, catatan: e.target.value })} /></Field>
          </FormGrid>
          {can("akuntansi.tutup_buku", "akuntansi.master") && <div className="flex justify-end"><Button icon={<Save />} disabled={!f} loading={simpan.isPending} onClick={async () => {
            try { await simpan.mutateAsync(aud); toast.success("Data audit disimpan"); setF(null); } catch (e) { toastGagal(e); }
          }}>Simpan data audit</Button></div>}
        </div>
      )}
    </Card>
  );
}

export function LaporanPage() {
  const awal = presetPeriode("tahun");
  const [s, setS] = useUrlState({ tab: "posisi", dari: awal.dari, sampai: awal.sampai });
  const perBanding = `${Number(s.sampai.slice(0, 4)) - 1}-12-31`;
  const butuhPeriode = !["calk", "paket"].includes(s.tab);
  return (
    <>
      <PageHeader title="Laporan Keuangan" description="Disusun otomatis dari jurnal — SAK EP (laporan posisi keuangan, laba rugi & PKL, perubahan ekuitas, arus kas, CALK)." actions={butuhPeriode && <PeriodeFilter dari={s.dari} sampai={s.sampai} onChange={(v) => setS(v)} />} />
      <Tabs value={s.tab} onValueChange={(tab) => setS({ tab })} items={[
        { value: "posisi", label: "Posisi keuangan" }, { value: "lr", label: "Laba rugi" }, { value: "ekuitas", label: "Perubahan ekuitas" }, { value: "aruskas", label: "Arus kas" },
        { value: "ns", label: "Neraca saldo" }, { value: "pendapatan", label: "Pendapatan" }, { value: "lrunit", label: "L/R per unit" }, { value: "calk", label: "CALK" }, { value: "paket", label: "Paket tahunan" },
      ]}>
        <TabPanel value="posisi"><PosisiTab per={s.sampai} banding={perBanding} /></TabPanel>
        <TabPanel value="lr"><LabaRugiTab dari={s.dari} sampai={s.sampai} /></TabPanel>
        <TabPanel value="ekuitas"><EkuitasTab dari={s.dari} sampai={s.sampai} /></TabPanel>
        <TabPanel value="aruskas"><ArusKasTab dari={s.dari} sampai={s.sampai} /></TabPanel>
        <TabPanel value="ns"><NeracaSaldoTab dari={s.dari} sampai={s.sampai} /></TabPanel>
        <TabPanel value="pendapatan"><PendapatanTab dari={s.dari} sampai={s.sampai} /></TabPanel>
        <TabPanel value="lrunit"><LabaRugiUnitTab dari={s.dari} sampai={s.sampai} /></TabPanel>
        <TabPanel value="calk"><CalkTab /></TabPanel>
        <TabPanel value="paket"><PaketTahunanTab /></TabPanel>
      </Tabs>
    </>
  );
}
