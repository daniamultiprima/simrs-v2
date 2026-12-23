"use client";

/**
 * GIZI — pasien rawat & order diet · distribusi per waktu makan (+ etiket) · rekap produksi dapur
 * · laporan sisa makanan (Comstock, SPM sisa ≤ 20 %).
 * Cetak etiket SELALU mengikuti filter yang sedang aktif (keluhan v1: "print all" mencetak semua).
 */
import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChefHat, ClipboardList, ListChecks, Printer, RefreshCw, Users, UtensilsCrossed } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { angka, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { PageHeader, Card, CardHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable } from "@/components/ui/data-table";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import {
  labelWaktu,
  NAMA_INSTRUMEN,
  SKALA_SISA,
  usePasienRawatGizi,
  useDistribusi,
  useGiziMutation,
  useLaporanSisa,
  WAKTU_MAKAN,
  type PasienRawatGizi,
  type Distribusi,
} from "./api";
import { DietForm } from "./diet-form";

function useUnitRawat() {
  return useQuery({ queryKey: ["unit", "rawat"], queryFn: () => api.get<{ value: number; label: string }[]>("/master/unit/options", { jenis: ["RAWAT_INAP", "ICU"] }), staleTime: 10 * 60_000 });
}

const awalBulan = () => `${toInputDate().slice(0, 8)}01`;
const fmtSisa = (v: number | null) => (v == null ? "—" : `${v.toLocaleString("id-ID")}%`);

export function GiziPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState("pasien");
  const [unitId, setUnitId] = useState("");
  const [tanggal, setTanggal] = useState(toInputDate());
  const [waktu, setWaktu] = useState("SIANG");
  const [dari, setDari] = useState(awalBulan());
  const [sampai, setSampai] = useState(toInputDate());
  const [order, setOrder] = useState<PasienRawatGizi | null>(null);
  const [pendingId, setPendingId] = useState<number | null>(null);
  const units = useUnitRawat();
  const pasien = usePasienRawatGizi(unitId);
  const dist = useDistribusi({ tanggal, waktu_makan: waktu || undefined, unit_id: unitId || undefined });
  const produksi = useQuery({
    queryKey: ["gizi", "produksi", tanggal, waktu, unitId],
    queryFn: () => api.get<{ waktu_makan: string; jenis_diet_nama: string | null; jenis_diet: string; bentuk_makanan: string; porsi: number }[]>("/gizi/produksi", { tanggal, waktu_makan: waktu || undefined, unit_id: unitId || undefined }),
    enabled: tab === "produksi",
  });
  const rentangValid = Boolean(dari && sampai && dari <= sampai);
  const sisa = useLaporanSisa({ dari, sampai, unit_id: unitId || undefined }, tab === "sisa" && rentangValid);
  const generate = useGiziMutation(() => api.post<{ dibuat: number }>("/gizi/distribusi/generate", { tanggal, waktu_makan: waktu, unit_id: unitId ? Number(unitId) : null }));
  const update = useGiziMutation((v: { id: number; body: Record<string, unknown> }) => api.patch(`/gizi/distribusi/${v.id}`, v.body));
  const bisaKelola = can("gizi.kelola");

  /** Satu baris hanya boleh punya satu perubahan berjalan — cegah klik ganda / balapan. */
  const ubah = (id: number, body: Record<string, unknown>) => {
    if (pendingId !== null) return;
    setPendingId(id);
    update
      .mutateAsync({ id, body })
      .then(() => toast.success("Distribusi diperbarui"))
      .catch((er) => toast.error(errorMessage(er)))
      .finally(() => setPendingId(null));
  };

  const cetak = () => {
    const q = new URLSearchParams({ tanggal, ...(waktu ? { waktu_makan: waktu } : {}), ...(unitId ? { unit_id: unitId } : {}) });
    window.open(`/cetak/etiket-gizi/batch?${q}`, "_blank");
  };

  const filterBar = (
    <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:flex-wrap sm:items-center">
      <Select
        value={unitId}
        onChange={(e) => setUnitId(e.target.value)}
        className="w-full sm:w-56"
        aria-label="Ruangan"
        options={[{ value: "", label: units.isLoading ? "Memuat ruangan…" : units.isError ? "Gagal memuat ruangan" : "Semua ruangan" }, ...(units.data ?? [])]}
      />
      {(tab === "distribusi" || tab === "produksi") && (
        <>
          <Input type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value || toInputDate())} className="w-full sm:w-44" aria-label="Tanggal" />
          <Select value={waktu} onChange={(e) => setWaktu(e.target.value)} className="w-full sm:w-40" aria-label="Waktu makan" options={[...(tab === "produksi" ? [{ value: "", label: "Semua waktu" }] : []), ...WAKTU_MAKAN]} />
        </>
      )}
      {tab === "sisa" && (
        <>
          <Input type="date" value={dari} max={sampai} onChange={(e) => setDari(e.target.value)} className="w-full sm:w-44" aria-label="Dari tanggal" />
          <Input type="date" value={sampai} min={dari} onChange={(e) => setSampai(e.target.value)} className="w-full sm:w-44" aria-label="Sampai tanggal" />
        </>
      )}
      {tab === "distribusi" && (
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          {bisaKelola && (
            <Button variant="outline" size="sm" icon={<RefreshCw />} loading={generate.isPending} onClick={() => generate.mutateAsync(undefined).then((r) => toast.success(r.dibuat ? `${r.dibuat} porsi ditambahkan ke daftar` : "Daftar sudah lengkap")).catch((e) => toast.error(errorMessage(e)))}>
              Buat daftar dari order aktif
            </Button>
          )}
          <Button size="sm" icon={<Printer />} disabled={!dist.data?.length} onClick={cetak}>
            Cetak etiket ({dist.data?.length ?? 0})
          </Button>
        </div>
      )}
    </div>
  );

  return (
    <>
      <PageHeader title="Pelayanan Gizi" description="Skrining & asesmen gizi, order diet, distribusi makanan, etiket, dan monitoring sisa makanan." />
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "pasien", label: "Pasien Rawat & Diet", icon: <Users /> },
          { value: "distribusi", label: "Distribusi & Etiket", icon: <ListChecks /> },
          { value: "produksi", label: "Rekap Produksi", icon: <ChefHat /> },
          { value: "sisa", label: "Sisa Makanan", icon: <UtensilsCrossed /> },
        ]}
      >
        <TabPanel value="pasien">
          <Card padded={false}>
            {filterBar}
            <DataTable<PasienRawatGizi>
              rows={pasien.data}
              loading={pasien.isLoading}
              error={pasien.error ? errorMessage(pasien.error) : null}
              onRetry={pasien.refetch}
              rowKey={(r) => r.kunjungan_id}
              empty={<EmptyState title="Tidak ada pasien rawat inap" />}
              columns={[
                { key: "bed", header: "Ruang / bed", cell: (r) => (<div><p className="font-semibold">{r.bed_label ?? "-"}</p><p className="text-xs text-muted">{r.unit_nama}</p></div>) },
                {
                  key: "pasien",
                  header: "Pasien",
                  cell: (r) => (
                    <div>
                      <Link href={`/kunjungan/${r.kunjungan_id}`} className="font-semibold hover:underline">{r.pasien_nama}</Link>
                      <p className="text-xs text-muted">RM {r.no_rm} · {r.jenis_kelamin} · {r.umur}</p>
                      {r.alergi && <Badge tone="danger" className="mt-1">Alergi: {r.alergi}</Badge>}
                    </div>
                  ),
                },
                {
                  key: "skrining",
                  header: "Skrining gizi",
                  cell: (r) =>
                    r.skrining ? (
                      <div className="space-y-0.5">
                        <Badge tone={r.skrining.risiko === "TINGGI" ? "danger" : r.skrining.risiko === "SEDANG" ? "warning" : "success"}>
                          {r.skrining.instrumen} · {r.skrining.total}
                        </Badge>
                        <p className="max-w-56 text-xs text-muted">{r.skrining.kategori}</p>
                      </div>
                    ) : (
                      <span className="text-xs text-subtle">Belum skrining — gunakan {NAMA_INSTRUMEN[r.skrining_disarankan] ?? "MST"}</span>
                    ),
                },
                {
                  key: "diet",
                  header: "Diet aktif",
                  cell: (r) =>
                    r.diet_id ? (
                      <div>
                        <p className="font-semibold">{r.jenis_diet_nama}</p>
                        <p className="text-xs text-muted">{r.bentuk_makanan} · {r.waktu_makan?.map(labelWaktu).join(", ")}{r.kalori ? ` · ${angka(r.kalori)} kkal` : ""}</p>
                        {r.peringatan_alergi && <Badge tone="warning" className="mt-1">Alergi belum dicantumkan di order</Badge>}
                      </div>
                    ) : (
                      <Badge tone="warning">Belum ada order</Badge>
                    ),
                },
                { key: "aksi", header: "", align: "right", cell: (r) => can("gizi.kelola", "rme.tulis") && <Button size="xs" variant={r.diet_id ? "outline" : "primary"} onClick={() => setOrder(r)}>{r.diet_id ? "Ganti diet" : "Order diet"}</Button> },
              ]}
            />
          </Card>
        </TabPanel>

        <TabPanel value="distribusi">
          <Card padded={false}>
            {filterBar}
            <DataTable<Distribusi>
              rows={dist.data}
              loading={dist.isLoading}
              error={dist.error ? errorMessage(dist.error) : null}
              onRetry={dist.refetch}
              rowKey={(d) => d.id}
              empty={<EmptyState title="Belum ada daftar distribusi" description='Klik "Buat daftar dari order aktif" untuk menyusun daftar porsi.' />}
              columns={[
                { key: "bed", header: "Ruang / bed", cell: (d) => (<div><p className="font-semibold">{d.bed_label ?? "-"}</p><p className="text-xs text-muted">{d.unit_nama}</p></div>) },
                { key: "pasien", header: "Pasien", cell: (d) => (<div><p className="font-semibold">{d.pasien_nama}</p><p className="text-xs text-muted">RM {d.no_rm}</p></div>) },
                { key: "diet", header: "Diet", cell: (d) => (<div><p className="font-semibold">{d.jenis_diet_nama}</p><p className="text-xs text-muted">{d.bentuk_makanan}{d.pantangan ? ` · pantang: ${d.pantangan}` : ""}</p>{(d.alergi || d.alergi_pasien) && <Badge tone="danger">Alergi: {d.alergi ?? d.alergi_pasien}</Badge>}</div>) },
                {
                  key: "status",
                  header: "Status",
                  cell: (d) => (
                    <Select
                      value={d.status}
                      disabled={!bisaKelola || pendingId !== null}
                      aria-label="Status distribusi"
                      onChange={(e) => ubah(d.id, { status: e.target.value })}
                      className="h-8 w-36 text-xs"
                      options={[{ value: "DISIAPKAN", label: "Disiapkan" }, { value: "DIANTAR", label: "Diantar" }, { value: "DITUNDA", label: "Ditunda" }]}
                    />
                  ),
                },
                {
                  key: "sisa",
                  header: "Sisa makanan",
                  cell: (d) => (
                    <Select
                      value={d.sisa_persen == null ? "" : String(d.sisa_persen)}
                      disabled={!bisaKelola || d.status !== "DIANTAR" || pendingId !== null}
                      title={d.status !== "DIANTAR" ? "Catat sisa setelah makanan diantar" : "Taksiran visual Comstock"}
                      aria-label="Sisa makanan"
                      onChange={(e) => ubah(d.id, { sisa_persen: e.target.value === "" ? null : Number(e.target.value) })}
                      className="h-8 w-44 text-xs"
                      options={[{ value: "", label: "—" }, ...SKALA_SISA]}
                    />
                  ),
                },
              ]}
            />
            <p className="border-t border-border px-4 py-3 text-xs text-muted">
              Sisa makanan ditaksir visual dengan skala Comstock 6 poin (0 · 25 · 50 · 75 · 95 · 100 % tersisa). Dapat dicatat setelah status &quot;Diantar&quot;.
            </p>
          </Card>
        </TabPanel>

        <TabPanel value="produksi">
          <Card padded={false}>
            {filterBar}
            <DataTable
              rows={produksi.data}
              loading={produksi.isLoading}
              error={produksi.error ? errorMessage(produksi.error) : null}
              onRetry={produksi.refetch}
              rowKey={(r) => `${r.waktu_makan}-${r.jenis_diet}-${r.bentuk_makanan}`}
              empty={<EmptyState title="Belum ada data produksi" description="Susun daftar distribusi terlebih dahulu." />}
              columns={[
                { key: "waktu", header: "Waktu makan", cell: (r) => labelWaktu(r.waktu_makan) },
                { key: "diet", header: "Jenis diet", cell: (r) => r.jenis_diet_nama ?? r.jenis_diet },
                { key: "bentuk", header: "Bentuk", cell: (r) => r.bentuk_makanan },
                { key: "porsi", header: "Porsi", align: "right", cell: (r) => <span className="tabular font-bold">{r.porsi}</span> },
              ]}
            />
          </Card>
        </TabPanel>

        <TabPanel value="sisa">
          <Card padded={false}>
            {filterBar}
            <div className="space-y-5 p-4">
              {!rentangValid ? (
                <Alert tone="warning">Tanggal awal harus sebelum atau sama dengan tanggal akhir.</Alert>
              ) : sisa.isLoading ? (
                <Spinner />
              ) : sisa.error ? (
                <ErrorState message={errorMessage(sisa.error)} onRetry={sisa.refetch} />
              ) : !sisa.data || sisa.data.ringkasan.tercatat === 0 ? (
                <EmptyState icon={<ClipboardList />} title="Belum ada sisa makanan tercatat" description='Catat sisa pada tab "Distribusi & Etiket" setelah makanan diantar.' />
              ) : (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <StatCard label="Porsi diantar" value={sisa.data.ringkasan.porsi} hint={`${sisa.data.ringkasan.tercatat} sisa tercatat`} />
                    <StatCard label="Rata-rata sisa" value={fmtSisa(sisa.data.ringkasan.rata_sisa)} tone={sisa.data.ringkasan.memenuhi_spm ? "success" : "danger"} hint={`Standar SPM ≤ ${sisa.data.ambang_persen}%`} />
                    <StatCard label={`Porsi sisa > ${sisa.data.ambang_persen}%`} value={sisa.data.ringkasan.porsi_sisa_tinggi} tone="warning" />
                    <StatCard label="Pasien asupan < 50%" value={sisa.data.pasien_asupan_kurang.length} tone={sisa.data.pasien_asupan_kurang.length ? "danger" : "success"} hint="Perlu monitoring & evaluasi gizi" />
                  </div>
                  <div className="grid gap-4 lg:grid-cols-2">
                    <Card padded={false}>
                      <CardHeader className="p-4" title="Per ruangan" />
                      <DataTable rows={sisa.data.per_unit} rowKey={(r) => r.unit_id} columns={[
                        { key: "unit", header: "Ruangan", cell: (r) => r.unit_nama },
                        { key: "n", header: "Tercatat", align: "right", cell: (r) => angka(r.tercatat) },
                        { key: "rata", header: "Rata sisa", align: "right", cell: (r) => <span className={r.rata_sisa != null && r.rata_sisa > sisa.data!.ambang_persen ? "font-bold text-danger" : ""}>{fmtSisa(r.rata_sisa)}</span> },
                      ]} />
                    </Card>
                    <Card padded={false}>
                      <CardHeader className="p-4" title="Per jenis diet" />
                      <DataTable rows={sisa.data.per_diet} rowKey={(r) => r.jenis_diet} columns={[
                        { key: "diet", header: "Jenis diet", cell: (r) => r.jenis_diet_nama ?? r.jenis_diet },
                        { key: "n", header: "Tercatat", align: "right", cell: (r) => angka(r.tercatat) },
                        { key: "rata", header: "Rata sisa", align: "right", cell: (r) => <span className={r.rata_sisa != null && r.rata_sisa > sisa.data!.ambang_persen ? "font-bold text-danger" : ""}>{fmtSisa(r.rata_sisa)}</span> },
                      ]} />
                    </Card>
                    <Card padded={false}>
                      <CardHeader className="p-4" title="Per waktu makan" />
                      <DataTable rows={sisa.data.per_waktu} rowKey={(r) => r.waktu_makan} columns={[
                        { key: "w", header: "Waktu", cell: (r) => labelWaktu(r.waktu_makan) },
                        { key: "n", header: "Tercatat", align: "right", cell: (r) => angka(r.tercatat) },
                        { key: "rata", header: "Rata sisa", align: "right", cell: (r) => fmtSisa(r.rata_sisa) },
                      ]} />
                    </Card>
                    <Card padded={false}>
                      <CardHeader className="p-4" title="Pasien dengan asupan < 50%" description="Rata-rata sisa ≥ 50% pada periode ini" />
                      <DataTable
                        rows={sisa.data.pasien_asupan_kurang}
                        rowKey={(r) => r.kunjungan_id}
                        empty={<EmptyState title="Tidak ada" />}
                        columns={[
                          { key: "p", header: "Pasien", cell: (r) => (<div><Link href={`/kunjungan/${r.kunjungan_id}`} className="font-semibold hover:underline">{r.pasien_nama}</Link><p className="text-xs text-muted">RM {r.no_rm} · {r.unit_nama}</p></div>) },
                          { key: "rata", header: "Rata sisa", align: "right", cell: (r) => <span className="font-bold text-danger">{fmtSisa(r.rata_sisa)}</span> },
                        ]}
                      />
                    </Card>
                  </div>
                </>
              )}
            </div>
          </Card>
        </TabPanel>
      </Tabs>
      {order && <DietForm open={Boolean(order)} onOpenChange={(o) => !o && setOrder(null)} kunjunganId={order.kunjungan_id} namaPasien={order.pasien_nama} alergiPasien={order.alergi} />}
    </>
  );
}
