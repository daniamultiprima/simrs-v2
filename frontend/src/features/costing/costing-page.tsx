"use client";

/**
 * BIAYA PER PASIEN (patient-level costing) — biaya riil per episode dari jurnal (HPP obat/BMHP,
 * jasa pelayanan, RCC pusat biaya) dibandingkan tarif RS & tarif klaim INA-CBG/iDRG.
 * Ringkasan agregat untuk costing.lihat; daftar & rincian episode (tanpa identitas pasien) untuk costing.rinci.
 */
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Calculator, TrendingDown } from "lucide-react";
import { api, errorMessage, type ApiMeta } from "@/lib/api";
import { angka, tanggalSingkat } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, DescList, PageHeader, StatCard } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Drawer } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { BalanceIndicator, ExportPrint, PeriodeFilter, presetPeriode, Rp } from "@/features/akuntansi/components";

type Komponen = Record<"obat" | "bmhp" | "jasa" | "tindakan" | "penunjang" | "kamar" | "administrasi", number>;
type Kelompok = { kunci: string | number; label: string; n: number; hari_rawat: number; biaya_total: number; biaya_rata: number; tarif_rs: number; tarif_klaim: number | null; n_klaim: number; pendapatan_acuan: number; margin: number; margin_persen: number | null; n_rugi: number; komponen: Komponen };
type Ringkasan = {
  total: { episode: number; biaya: number; tarif_rs: number; pendapatan_acuan: number; margin: number; margin_persen: number | null; rugi: number; tagihan_tanpa_tarif_biaya: number };
  kelompok: Kelompok[];
  rekonsiliasi: { total_beban_buku: number; hpp_buku: number; jasa_buku: number; jasa_terserap: number; kolam_terserap: number; tidak_terserap: number; overhead_dialokasikan: number; dasar_alokasi: string; cocok: boolean; hpp_stok: number; selisih_hpp: number; tarif_jasa_per_rupiah: number | null; unit: { unit_id: number; unit_nama: string; kolam_langsung: number; alokasi_overhead: number; total_biaya: number; nilai_pemicu: number; rcc: number }[]; kolam_tanpa_pemicu: { unit_nama: string; nilai: number }[] };
  idrg: { episode_jkn: number; sudah_grouping: number; persen_grouping: number | null; koding_lengkap: number; persen_koding: number | null; terbiaya: number; persen_terbiaya: number | null; rasio_biaya_tarif: { label: string; n: number }[]; cmg_rugi: Kelompok[]; grup_rugi: Kelompok[] };
};
type Episode = { kunjungan_id: number; no_registrasi: string; rahasia: boolean; jenis: string; tanggal_pulang: string; unit_nama: string; dpjp_nama: string | null; penjamin_nama: string; penjamin_jenis: string; kode_grup: string | null; deskripsi_grup: string | null; hari_rawat: number; biaya: Komponen; biaya_total: number; tarif_rs: number; tarif_klaim: number | null; pendapatan_acuan: number; margin: number; margin_persen: number | null; tagihan_tanpa_tarif_biaya: number };
type Rincian = { periode_tarif: { dari: string; sampai: string }; episode: Episode; rincian: { item: { sumber: string; deskripsi: string; tanggal: string; unit_nama: string | null; qty: number; subtotal: number; rcc: number | null; biaya: number | null }[]; obat: { nama: string; qty: number; biaya: number }[]; bmhp: { nama: string; qty: number; biaya: number }[]; jasa: { layanan: string; qty: number; komponen_jasa_tarif: number; biaya: number }[] } };

const DIM = [{ value: "grup", label: "Grup INA-CBG/iDRG" }, { value: "cmg", label: "CMG" }, { value: "dpjp", label: "DPJP" }, { value: "penjamin", label: "Penjamin" }, { value: "unit", label: "Unit" }, { value: "jenis", label: "Jenis kunjungan" }];
const KOMP: [keyof Komponen, string][] = [["obat", "Obat"], ["bmhp", "BMHP"], ["jasa", "Jasa"], ["tindakan", "Tindakan"], ["penunjang", "Penunjang"], ["kamar", "Kamar"], ["administrasi", "Administrasi"]];
const marginBadge = (p: number | null) => (p == null ? "-" : <Badge tone={p < 0 ? "danger" : p < 10 ? "warning" : "success"}>{angka(p, 1)}%</Badge>);

function useCosting<T>(path: string, params: Record<string, string | number | undefined>, enabled = true) {
  return useQuery({ queryKey: ["costing", path, params], queryFn: ({ signal }) => api.get<T>(`/costing${path}`, params, signal), placeholderData: keepPreviousData, enabled, retry: false });
}

function DetailEpisode({ id, filter, onClose }: { id: number | null; filter: Record<string, string>; onClose: () => void }) {
  const { data, isLoading, error } = useCosting<Rincian>(`/episode/${id}`, { dari: filter.dari, sampai: filter.sampai }, Boolean(id));
  return (
    <Drawer open={Boolean(id)} onOpenChange={(o) => !o && onClose()} title={`Episode ${data?.episode.no_registrasi ?? ""}`} description={data ? `${data.episode.unit_nama} · ${data.episode.penjamin_nama} · pulang ${tanggalSingkat(data.episode.tanggal_pulang)}` : undefined}>
      {error ? <Alert tone="danger">{errorMessage(error)}</Alert> : isLoading || !data ? <Spinner /> : (
        <div className="space-y-5 text-sm">
          <DescList cols={3} items={[
            { label: "Biaya riil", value: <Rp v={data.episode.biaya_total} bold /> }, { label: "Tarif RS", value: <Rp v={data.episode.tarif_rs} /> }, { label: "Tarif klaim", value: data.episode.tarif_klaim == null ? "-" : <Rp v={data.episode.tarif_klaim} /> },
            { label: "Margin", value: <Rp v={data.episode.margin} /> }, { label: "Grup", value: data.episode.kode_grup ?? "-" }, { label: "Periode tarif biaya", value: `${data.periode_tarif.dari} s.d. ${data.periode_tarif.sampai}` },
          ]} />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{KOMP.map(([k, l]) => <div key={k} className="rounded-lg bg-surface-2/60 p-2"><p className="text-xs text-muted">{l}</p><Rp v={data.episode.biaya[k]} /></div>)}</div>
          <Card padded={false}><CardHeader className="p-3 pb-0" title="Item tagihan × RCC unit" />
            <div className="overflow-x-auto p-3"><table className="w-full min-w-[520px]"><thead className="text-xs uppercase text-muted"><tr><th className="text-left">Item</th><th className="text-right">Tagihan</th><th className="text-right">RCC</th><th className="text-right">Biaya</th></tr></thead>
              <tbody>{data.rincian.item.map((i, n) => <tr key={n} className="border-t border-border/60"><td className="py-1">{i.deskripsi}<p className="text-xs text-muted">{i.sumber} · {i.unit_nama ?? "-"}</p></td><td className="text-right"><Rp v={i.subtotal} /></td><td className="text-right tabular">{i.rcc == null ? "—" : angka(i.rcc, 4)}</td><td className="text-right">{i.biaya == null ? <span className="text-xs text-warning">tanpa tarif biaya</span> : <Rp v={i.biaya} />}</td></tr>)}</tbody></table></div>
          </Card>
          {[["Obat (harga pokok)", data.rincian.obat], ["BMHP (harga pokok)", data.rincian.bmhp]].map(([judul, rows]) => (rows as { nama: string; qty: number; biaya: number }[]).length > 0 && (
            <Card key={judul as string} padded={false}><CardHeader className="p-3 pb-0" title={judul as string} />
              <div className="p-3"><table className="w-full"><tbody>{(rows as { nama: string; qty: number; biaya: number }[]).map((o, n) => <tr key={n} className="border-t border-border/60"><td className="py-1">{o.nama}</td><td className="text-right tabular">{angka(o.qty, 2)}</td><td className="text-right"><Rp v={o.biaya} /></td></tr>)}</tbody></table></div>
            </Card>
          ))}
          {data.rincian.jasa.some((j) => j.biaya) && (
            <Card padded={false}><CardHeader className="p-3 pb-0" title="Jasa pelayanan (komponen tarif × tarif jasa periode)" />
              <div className="p-3"><table className="w-full"><tbody>{data.rincian.jasa.map((j, n) => <tr key={n} className="border-t border-border/60"><td className="py-1">{j.layanan}</td><td className="text-right tabular">{angka(j.qty, 2)}</td><td className="text-right"><Rp v={j.biaya} /></td></tr>)}</tbody></table></div>
            </Card>
          )}
        </div>
      )}
    </Drawer>
  );
}

function DaftarEpisode({ filter }: { filter: Record<string, string> }) {
  const [p, setP] = useState({ page: 1, urut: "margin", rugi: "" });
  const [id, setId] = useState<number | null>(null);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["costing", "episode", filter, p],
    queryFn: ({ signal }) => api.list<Episode>("/costing/episode", { ...filter, page: p.page, limit: 50, urut: p.urut, rugi: p.rugi }, signal),
    placeholderData: keepPreviousData,
    retry: false,
  });
  const kolom: Column<Episode>[] = [
    { key: "r", header: "Episode", cell: (e) => <div><p className="tabular font-medium">{e.no_registrasi}</p><p className="text-xs text-muted">{e.jenis} · {tanggalSingkat(e.tanggal_pulang)} · {e.unit_nama}</p></div> },
    { key: "g", header: "Grup / DPJP", hideOnMobile: true, cell: (e) => <div><p className="tabular">{e.kode_grup ?? "-"}</p><p className="text-xs text-muted">{e.dpjp_nama ?? "-"}</p></div> },
    { key: "pj", header: "Penjamin", hideOnMobile: true, cell: (e) => e.penjamin_nama },
    { key: "b", header: "Biaya riil", align: "right", cell: (e) => <Rp v={e.biaya_total} bold /> },
    { key: "t", header: "Tarif RS / klaim", align: "right", cell: (e) => <div><Rp v={e.tarif_rs} />{e.tarif_klaim != null && <p className="text-xs text-muted"><Rp v={e.tarif_klaim} /></p>}</div> },
    { key: "m", header: "Margin", align: "right", cell: (e) => <div><Rp v={e.margin} />{marginBadge(e.margin_persen)}</div> },
  ];
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <Select className="w-48" value={p.urut} onChange={(e) => setP({ ...p, urut: e.target.value, page: 1 })} options={[{ value: "margin", label: "Margin terendah" }, { value: "biaya", label: "Biaya tertinggi" }, { value: "tanggal", label: "Tanggal pulang" }]} />
        <Select className="w-40" value={p.rugi} onChange={(e) => setP({ ...p, rugi: e.target.value, page: 1 })} options={[{ value: "", label: "Semua episode" }, { value: "1", label: "Hanya rugi" }]} />
        <p className="text-xs text-muted">Tanpa nama/No. RM. Membuka rincian tercatat di log akses rekam medis.</p>
      </div>
      <DataTable columns={kolom} rows={data?.data} rowKey={(e) => e.kunjungan_id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} onRowClick={(e) => setId(e.kunjungan_id)} />
      <Pagination meta={data?.meta as ApiMeta | undefined} onPageChange={(page) => setP({ ...p, page })} className="border-t border-border" />
      <DetailEpisode id={id} filter={filter} onClose={() => setId(null)} />
    </Card>
  );
}

export function CostingPage() {
  const { can } = useAuth();
  const awal = presetPeriode("bulan");
  const [s, setS] = useUrlState({ dari: awal.dari, sampai: awal.sampai, per: "grup", jenis: "", penjamin_jenis: "", tab: "ringkasan" });
  const filter = { dari: s.dari, sampai: s.sampai, jenis: s.jenis, penjamin_jenis: s.penjamin_jenis };
  const { data, isLoading, error, refetch } = useCosting<Ringkasan>("/ringkasan", { ...filter, per: s.per });
  const kolom: Column<Kelompok>[] = [
    { key: "l", header: DIM.find((d) => d.value === s.per)?.label ?? "Kelompok", cell: (g) => g.label },
    { key: "n", header: "Episode", align: "right", cell: (g) => <span>{angka(g.n)}{g.n_rugi > 0 && <span className="ml-1 text-xs text-danger">({g.n_rugi} rugi)</span>}</span> },
    { key: "br", header: "Biaya rata-rata", align: "right", hideOnMobile: true, cell: (g) => <Rp v={g.biaya_rata} /> },
    { key: "b", header: "Biaya riil", align: "right", cell: (g) => <Rp v={g.biaya_total} bold /> },
    { key: "t", header: "Tarif RS", align: "right", hideOnMobile: true, cell: (g) => <Rp v={g.tarif_rs} /> },
    { key: "k", header: "Tarif klaim", align: "right", hideOnMobile: true, cell: (g) => (g.tarif_klaim == null ? "-" : <Rp v={g.tarif_klaim} />) },
    { key: "m", header: "Margin", align: "right", cell: (g) => <div><Rp v={g.margin} /> {marginBadge(g.margin_persen)}</div> },
  ];
  return (
    <>
      <PageHeader title="Biaya per Pasien" description="Biaya riil per episode (HPP obat/BMHP, jasa, biaya pusat biaya ber-RCC) vs tarif RS & tarif klaim INA-CBG/iDRG — margin per kasus, grup, DPJP, penjamin." actions={<PeriodeFilter dari={s.dari} sampai={s.sampai} onChange={(v) => setS(v)} />} />
      <div className="mb-4 flex flex-wrap gap-3">
        <Select className="w-48" value={s.per} onChange={(e) => setS({ per: e.target.value })} options={DIM} />
        <Select className="w-44" value={s.jenis} onChange={(e) => setS({ jenis: e.target.value })} options={[{ value: "", label: "Semua kunjungan" }, { value: "RJ", label: "Rawat jalan" }, { value: "IGD", label: "IGD" }, { value: "RI", label: "Rawat inap" }]} />
        <Select className="w-44" value={s.penjamin_jenis} onChange={(e) => setS({ penjamin_jenis: e.target.value })} options={[{ value: "", label: "Semua penjamin" }, ...["BPJS", "UMUM", "ASURANSI", "PERUSAHAAN", "PEMERINTAH"].map((x) => ({ value: x, label: x }))]} />
      </div>
      {error ? <ErrorState message={errorMessage(error)} onRetry={refetch} /> : isLoading || !data ? <Spinner /> : (
        <Tabs value={s.tab} onValueChange={(tab) => setS({ tab })} items={[{ value: "ringkasan", label: "Ringkasan" }, { value: "idrg", label: "Kesiapan iDRG" }, { value: "rekonsiliasi", label: "Rekonsiliasi & RCC" }, { value: "episode", label: "Daftar episode", hidden: !can("costing.rinci") }]}>
          <TabPanel value="ringkasan">
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <StatCard label="Episode pulang" value={angka(data.total.episode)} icon={<Calculator />} />
                <StatCard label="Biaya riil" value={<Rp v={data.total.biaya} className="whitespace-normal" />} tone="warning" />
                <StatCard label="Pendapatan acuan (klaim/tarif)" value={<Rp v={data.total.pendapatan_acuan} className="whitespace-normal" />} tone="success" />
                <StatCard label="Margin" value={<Rp v={data.total.margin} className="whitespace-normal" />} hint={data.total.margin_persen == null ? undefined : `${angka(data.total.margin_persen, 1)}% · ${data.total.rugi} episode rugi`} tone={data.total.margin < 0 ? "danger" : "info"} icon={<TrendingDown />} />
              </div>
              {data.total.tagihan_tanpa_tarif_biaya > 0 && <Alert tone="warning">Sebagian item tagihan berada di unit tanpa beban/pemicu periode ini sehingga belum berbiaya (<Rp v={data.total.tagihan_tanpa_tarif_biaya} />). Tandai unit pada jurnal beban agar hasil lebih akurat.</Alert>}
              <Card padded={false}>
                <CardHeader className="p-4 pb-0" title="Margin per kelompok" actions={<ExportPrint filename={`costing-${s.per}-${s.dari}-${s.sampai}`} sheets={() => [{ name: "Costing", title: "Biaya per Pasien", subtitle: `${s.dari} s.d. ${s.sampai}`, columns: [{ header: "Kelompok", key: "label", width: 40 }, { header: "Episode", key: "n", format: "number" }, { header: "Biaya riil", key: "biaya_total", format: "rupiah" }, { header: "Tarif RS", key: "tarif_rs", format: "rupiah" }, { header: "Tarif klaim", key: "tarif_klaim", format: "rupiah" }, { header: "Pendapatan acuan", key: "pendapatan_acuan", format: "rupiah" }, { header: "Margin", key: "margin", format: "rupiah" }, { header: "Margin %", key: "margin_persen", format: "number" }, ...KOMP.map(([k, l]) => ({ header: l, key: k, format: "rupiah" as const }))], rows: data.kelompok.map((g) => ({ ...g, ...g.komponen })) }]} />} />
                <DataTable columns={kolom} rows={data.kelompok} rowKey={(g) => String(g.kunci)} empty={<p className="py-8 text-center text-sm text-muted">Tidak ada episode pulang pada periode ini.</p>} />
              </Card>
              <p className="text-xs text-muted">Pendapatan acuan = tarif klaim (bila sudah di-grouping) atau tarif RS neto diskon. Metode: HPP stok untuk obat/BMHP, jasa pelayanan dari beban jasa dibagi komponen jasa tarif, biaya pusat biaya lain dengan rasio biaya-tarif (RCC) per unit.</p>
            </div>
          </TabPanel>
          <TabPanel value="idrg">
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <StatCard label="Episode JKN" value={angka(data.idrg.episode_jkn)} />
                <StatCard label="Sudah di-grouping" value={data.idrg.persen_grouping == null ? "-" : `${angka(data.idrg.persen_grouping, 1)}%`} hint={`${data.idrg.sudah_grouping} episode`} tone="info" />
                <StatCard label="Koding diagnosis lengkap" value={data.idrg.persen_koding == null ? "-" : `${angka(data.idrg.persen_koding, 1)}%`} tone="success" />
                <StatCard label="Terbiaya" value={data.idrg.persen_terbiaya == null ? "-" : `${angka(data.idrg.persen_terbiaya, 1)}%`} tone="warning" />
              </div>
              <Card><CardHeader title="Sebaran rasio biaya riil ÷ tarif klaim" description="> 1 berarti biaya melebihi tarif klaim." />
                <div className="flex flex-wrap gap-3">{data.idrg.rasio_biaya_tarif.map((r) => <div key={r.label} className="rounded-lg bg-surface-2/60 px-4 py-2 text-center"><p className="text-xs text-muted">{r.label}</p><p className="text-lg font-bold">{angka(r.n)}</p></div>)}</div>
              </Card>
              <Card padded={false}><CardHeader className="p-4 pb-0" title="Grup dengan margin negatif terbesar" /><DataTable columns={kolom.map((c) => (c.key === "l" ? { ...c, header: "Grup" } : c))} rows={data.idrg.grup_rugi} rowKey={(g) => String(g.kunci)} empty={<p className="py-6 text-center text-sm text-muted">Tidak ada grup rugi.</p>} /></Card>
              <Card padded={false}><CardHeader className="p-4 pb-0" title="CMG dengan margin negatif" /><DataTable columns={kolom.map((c) => (c.key === "l" ? { ...c, header: "CMG" } : c))} rows={data.idrg.cmg_rugi} rowKey={(g) => String(g.kunci)} empty={<p className="py-6 text-center text-sm text-muted">Tidak ada CMG rugi.</p>} /></Card>
            </div>
          </TabPanel>
          <TabPanel value="rekonsiliasi">
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2"><BalanceIndicator ok={data.rekonsiliasi.cocok} labelOk="HPP + jasa + kolam = total beban buku besar" /><BalanceIndicator ok={data.rekonsiliasi.selisih_hpp === 0} labelOk="HPP stok = akun HPP" labelBad="HPP stok ≠ akun HPP" detail={data.rekonsiliasi.selisih_hpp ? <Rp v={data.rekonsiliasi.selisih_hpp} /> : undefined} /></div>
              <Card><DescList cols={3} items={[
                { label: "Total beban buku besar", value: <Rp v={data.rekonsiliasi.total_beban_buku} bold /> }, { label: "HPP (buku besar)", value: <Rp v={data.rekonsiliasi.hpp_buku} /> }, { label: "HPP dari kartu stok", value: <Rp v={data.rekonsiliasi.hpp_stok} /> },
                { label: "Beban jasa / terserap", value: <><Rp v={data.rekonsiliasi.jasa_buku} /> / <Rp v={data.rekonsiliasi.jasa_terserap} /></> }, { label: "Kolam biaya terserap", value: <Rp v={data.rekonsiliasi.kolam_terserap} /> }, { label: "Tidak terserap", value: <Rp v={data.rekonsiliasi.tidak_terserap} /> },
                { label: "Overhead dialokasikan", value: <Rp v={data.rekonsiliasi.overhead_dialokasikan} /> }, { label: "Dasar alokasi overhead", value: data.rekonsiliasi.dasar_alokasi === "PENDAPATAN" ? "Porsi pendapatan unit" : "Nilai pemicu" }, { label: "Tarif jasa per Rp komponen", value: data.rekonsiliasi.tarif_jasa_per_rupiah == null ? "-" : angka(data.rekonsiliasi.tarif_jasa_per_rupiah, 4) },
              ]} /></Card>
              <Card padded={false}><CardHeader className="p-4 pb-0" title="RCC per pusat biaya" />
                <DataTable columns={[
                  { key: "u", header: "Unit", cell: (u: Ringkasan["rekonsiliasi"]["unit"][number]) => u.unit_nama },
                  { key: "k", header: "Beban langsung", align: "right", cell: (u) => <Rp v={u.kolam_langsung} /> },
                  { key: "o", header: "Overhead", align: "right", cell: (u) => <Rp v={u.alokasi_overhead} /> },
                  { key: "p", header: "Nilai tagihan (pemicu)", align: "right", cell: (u) => <Rp v={u.nilai_pemicu} /> },
                  { key: "r", header: "RCC", align: "right", cell: (u) => angka(u.rcc, 4) },
                ]} rows={data.rekonsiliasi.unit} rowKey={(u) => u.unit_id} />
              </Card>
              {data.rekonsiliasi.kolam_tanpa_pemicu.length > 0 && <Alert tone="info" title="Beban unit tanpa tagihan (dialokasikan sebagai overhead)">{data.rekonsiliasi.kolam_tanpa_pemicu.map((k) => `${k.unit_nama}`).join(", ")}</Alert>}
            </div>
          </TabPanel>
          {can("costing.rinci") && <TabPanel value="episode"><DaftarEpisode filter={filter} /></TabPanel>}
        </Tabs>
      )}
    </>
  );
}
