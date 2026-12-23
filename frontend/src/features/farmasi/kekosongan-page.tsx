"use client";

/**
 * KEKOSONGAN OBAT & PENGGANTIAN BIAYA PASIEN JKN (N2-26).
 *  - Daftar item yang tidak/sebagian terlayani saat penyiapan (alasan, tindak lanjut).
 *  - Penggantian biaya pasien JKN: catat bukti beli (nota + foto) → verifikasi petugas lain → kasir membayar.
 *  - Stok kritis obat FORNAS/formularium per depo & rekap (obat tersering kosong, % resep terdampak).
 * Tombol mengikuti izin server: bukti (farmasi.serah / obat_kosong.verifikasi), verifikasi
 * (obat_kosong.verifikasi), bayar (obat_kosong.bayar).
 */
import { useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Banknote, CheckCircle2, FileCheck2, PackageX, Paperclip, XCircle } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { parseRupiah } from "@/lib/standar/uang";
import { angka, rupiah, tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { Drawer } from "@/components/ui/modal";
import { Tabs } from "@/components/ui/tabs";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { ALASAN_KOSONG, STATUS_GANTI, TINDAK_LANJUT, useDepoOptions, useStokKritis, type Kekosongan } from "./api";

type Rekap = {
  periode: { dari: string; sampai: string };
  item_kekosongan: number;
  resep_terdampak: number;
  resep_disiapkan: number;
  persen_resep_terdampak: number | null;
  beli_luar: number;
  diganti: number;
  item_jkn: number;
  per_alasan: { alasan: string; label: string; n: number }[];
  obat_tersering: { id: number; nama: string; kekuatan: string | null; satuan: string; is_fornas: number; kejadian: number; qty_kurang: number; beli_luar: number }[];
  penggantian: { status: string; n: number; nominal_nota: number; nominal_disetujui: number }[];
};

const awal30 = () => toInputDate(new Date(Date.now() - 30 * 86_400_000));

export function KekosonganObatPage() {
  const { can } = useAuth();
  const kasirSaja = can("obat_kosong.bayar") && !can("obat_kosong.lihat", "obat_kosong.verifikasi", "farmasi.serah", "farmasi.telaah");
  const [s, set] = useUrlState({ tab: kasirSaja ? "ganti" : "daftar" });
  const tabs = [
    { value: "daftar", label: "Item tidak terlayani", hidden: kasirSaja },
    { value: "ganti", label: "Penggantian JKN" },
    { value: "kritis", label: "Stok kritis", hidden: kasirSaja },
    { value: "rekap", label: "Rekap", hidden: kasirSaja },
  ];
  return (
    <>
      <PageHeader title="Kekosongan Obat" description="Item resep yang tidak/sebagian terlayani, tindak lanjut (diganti / beli di luar), dan penggantian biaya bagi pasien JKN." />
      <Tabs value={s.tab} onValueChange={(tab) => set({ tab })} items={tabs} className="mb-5" />
      {s.tab === "daftar" && !kasirSaja && <DaftarTab hak={false} />}
      {s.tab === "ganti" && <DaftarTab hak />}
      {s.tab === "kritis" && !kasirSaja && <KritisTab />}
      {s.tab === "rekap" && !kasirSaja && <RekapTab />}
    </>
  );
}

function DaftarTab({ hak }: { hak: boolean }) {
  const [f, setF] = useState({ dari: awal30(), sampai: toInputDate(), alasan: "", status: "", q: "", page: 1, hanya_kekosongan: !hak });
  const [buka, setBuka] = useState<number | null>(null);
  const params = { dari: f.dari, sampai: f.sampai, alasan: f.alasan || undefined, status: f.status || undefined, q: f.q || undefined, page: f.page, hak: hak ? true : undefined, hanya_kekosongan: f.hanya_kekosongan ? true : undefined };
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["farmasi", "kekosongan", params],
    queryFn: ({ signal }) => api.list<Kekosongan>("/farmasi/kekosongan", params, signal),
    placeholderData: keepPreviousData,
  });
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <SearchInput value={f.q} onChange={(q) => setF({ ...f, q, page: 1 })} placeholder="Obat, No. resep, No. RM, nama, no. bukti" />
        <Input type="date" className="w-40" value={f.dari} onChange={(e) => setF({ ...f, dari: e.target.value, page: 1 })} aria-label="Dari tanggal" />
        <Input type="date" className="w-40" value={f.sampai} onChange={(e) => setF({ ...f, sampai: e.target.value, page: 1 })} aria-label="Sampai tanggal" />
        {hak ? (
          <Select className="w-56" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value, page: 1 })} options={[{ value: "", label: "Semua status" }, ...Object.entries(STATUS_GANTI).filter(([k]) => k !== "TIDAK_BERLAKU").map(([value, v]) => ({ value, label: v.label }))]} />
        ) : (
          <>
            <Select className="w-56" value={f.alasan} onChange={(e) => setF({ ...f, alasan: e.target.value, page: 1 })} options={[{ value: "", label: "Semua alasan" }, ...Object.entries(ALASAN_KOSONG).map(([value, a]) => ({ value, label: a.label }))]} />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={f.hanya_kekosongan} onChange={(e) => setF({ ...f, hanya_kekosongan: e.target.checked, page: 1 })} />
              Hanya karena ketersediaan obat
            </label>
          </>
        )}
      </div>
      <DataTable
        rows={data?.data}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={refetch}
        rowKey={(r) => r.id}
        onRowClick={(r) => setBuka(r.id)}
        empty={<EmptyState icon={<PackageX />} title={hak ? "Belum ada penggantian biaya JKN" : "Tidak ada item kosong pada periode ini"} />}
        columns={[
          { key: "waktu", header: "Dicatat", className: "whitespace-nowrap", cell: (r) => <span className="text-xs">{tanggalJam(r.created_at)}</span> },
          { key: "obat", header: "Obat", cell: (r) => (<div><p className="font-semibold">{r.barang_nama}{r.kekuatan ? ` ${r.kekuatan}` : ""}</p><p className="text-xs text-muted">{r.no_resep} · {r.depo_nama}</p></div>) },
          { key: "pasien", header: "Pasien", hideOnMobile: true, cell: (r) => (<div><p>{r.pasien_nama ?? "-"}</p><p className="text-xs text-muted">{r.no_rm ? `RM ${r.no_rm}` : ""}{r.penjamin_jenis ? ` · ${r.penjamin_jenis}` : ""}</p></div>) },
          { key: "kurang", header: "Kurang", align: "right", cell: (r) => <span className="tabular">{angka(r.qty_kurang, 2)} {r.satuan}</span> },
          { key: "alasan", header: "Alasan / tindak lanjut", hideOnMobile: true, cell: (r) => (<div className="text-xs"><p>{r.alasan_label}</p><p className="text-muted">{TINDAK_LANJUT[r.tindak_lanjut]}</p></div>) },
          { key: "status", header: "Penggantian", cell: (r) => (Number(r.hak_penggantian) ? <Badge tone={STATUS_GANTI[r.penggantian_status].tone}>{STATUS_GANTI[r.penggantian_status].label}</Badge> : <span className="text-xs text-muted">—</span>) },
        ]}
      />
      <Pagination meta={data?.meta} onPageChange={(page) => setF({ ...f, page })} className="border-t border-border" />
      <DetailKekosongan id={buka} onClose={() => setBuka(null)} />
    </Card>
  );
}

function DetailKekosongan({ id, onClose }: { id: number | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { data: k, isLoading, error } = useQuery({ queryKey: ["farmasi", "kekosongan", "detail", id], queryFn: () => api.get<Kekosongan>(`/farmasi/kekosongan/${id}`), enabled: Boolean(id) });
  const [bukti, setBukti] = useState({ beli_apotek: "", beli_no_nota: "", beli_tanggal: toInputDate(), beli_qty: "", beli_nominal: "" });
  const [berkas, setBerkas] = useState<File | null>(null);
  const [verif, setVerif] = useState({ nominal: "", catatan: "" });
  const [bayar, setBayar] = useState({ metode: "TUNAI", referensi: "", penerima: "" });
  const [resepPg, setResepPg] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  // Isi ulang formulir setiap data/status catatan berubah (pola "simpan nilai sebelumnya", tanpa efek).
  const versi = k ? `${k.id}:${k.penggantian_status}:${k.beli_no_nota ?? ""}` : "";
  const [versiForm, setVersiForm] = useState("");
  if (k && versi !== versiForm) {
    setVersiForm(versi);
    setBukti({ beli_apotek: k.beli_apotek ?? "", beli_no_nota: k.beli_no_nota ?? "", beli_tanggal: k.beli_tanggal?.slice(0, 10) ?? toInputDate(), beli_qty: k.beli_qty != null ? String(Number(k.beli_qty)) : String(Number(k.qty_kurang)), beli_nominal: k.beli_nominal != null ? String(Number(k.beli_nominal)) : "" });
    setVerif({ nominal: k.beli_nominal != null ? String(Number(k.beli_nominal)) : "", catatan: "" });
    setBayar({ metode: "TUNAI", referensi: "", penerima: k.pasien_nama ?? "" });
    setErrors({});
    setBerkas(null);
  }

  const segarkan = () => qc.invalidateQueries({ queryKey: ["farmasi", "kekosongan"] });
  const jalankan = async (fn: () => Promise<unknown>, pesan: string) => {
    setBusy(true);
    setErrors({});
    try {
      await fn();
      toast.success(pesan);
      segarkan();
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    } finally {
      setBusy(false);
    }
  };

  const simpanBukti = () =>
    jalankan(async () => {
      let lampiranId: number | null = k?.beli_lampiran_id ?? null;
      if (berkas) {
        const fd = new FormData();
        fd.append("file", berkas);
        fd.append("entitas", "resep_kekosongan");
        fd.append("entitas_id", String(id));
        fd.append("keterangan", `Nota pembelian ${bukti.beli_no_nota}`.trim());
        lampiranId = (await api.upload<{ id: number }>("/lampiran", fd)).id;
      }
      await api.post(`/farmasi/kekosongan/${id}/bukti`, { ...bukti, beli_qty: parseRupiah(bukti.beli_qty) ?? bukti.beli_qty, beli_nominal: bukti.beli_nominal, lampiran_id: lampiranId });
    }, "Bukti pembelian tercatat — menunggu verifikasi");

  const putuskan = (setuju: boolean) =>
    jalankan(() => api.post(`/farmasi/kekosongan/${id}/verifikasi`, { setuju, nominal_disetujui: setuju ? verif.nominal || undefined : undefined, catatan: verif.catatan || null }), setuju ? "Penggantian disetujui" : "Penggantian ditolak");

  const status = k?.penggantian_status;
  return (
    <Drawer open={id !== null} onOpenChange={(o) => !o && onClose()} title={k ? `${k.barang_nama}${k.kekuatan ? ` ${k.kekuatan}` : ""}` : "Kekosongan obat"} description={k ? `${k.no_resep} · ${k.pasien_nama ?? "-"}` : undefined} width="max-w-3xl">
      {isLoading ? (
        <Spinner />
      ) : error || !k ? (
        <ErrorState message={errorMessage(error)} />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2">
            <Badge tone={k.jenis === "TIDAK_TERLAYANI" ? "danger" : "warning"}>{k.jenis === "TIDAK_TERLAYANI" ? "Tidak terlayani" : "Sebagian terlayani"}</Badge>
            {Number(k.is_fornas) ? <Badge tone="info">FORNAS</Badge> : null}
            {Number(k.is_formularium) ? <Badge tone="info">Formularium RS</Badge> : null}
            {Number(k.hak_penggantian) ? <Badge tone={STATUS_GANTI[k.penggantian_status].tone}>Penggantian JKN: {STATUS_GANTI[k.penggantian_status].label}</Badge> : null}
          </div>
          <DescList
            cols={3}
            items={[
              { label: "Diresepkan", value: `${angka(k.qty_resep, 2)} ${k.satuan}` },
              { label: "Diberikan", value: `${angka(k.qty_diberikan, 2)} ${k.satuan}` },
              { label: "Kurang", value: `${angka(k.qty_kurang, 2)} ${k.satuan}` },
              { label: "Stok saat dicatat", value: angka(k.stok_saat_dicatat, 2) },
              { label: "Alasan", value: k.alasan_label },
              { label: "Tindak lanjut", value: TINDAK_LANJUT[k.tindak_lanjut] },
              { label: "Pengganti", value: k.pengganti_nama ? `${k.pengganti_nama} (disetujui ${k.konfirmasi_dokter})` : "-" },
              { label: "Resep pengganti", value: k.resep_pengganti_no ?? "-" },
              { label: "Penjamin", value: k.penjamin_jenis ?? "-" },
              { label: "Dicatat", value: `${tanggalJam(k.created_at)} · ${k.dicatat_oleh_nama ?? "-"}` },
              { label: "Depo", value: k.depo_nama },
              { label: "Catatan", value: k.catatan },
            ]}
          />

          {k.tindak_lanjut === "DIGANTI" && can("farmasi.serah", "farmasi.telaah") && (
            <Card>
              <CardHeader title="Tautkan resep pengganti" description="Masukkan ID resep baru (ditulis dokter) yang memuat obat pengganti." />
              <div className="flex flex-wrap items-end gap-2">
                <Field label="ID resep" error={errors.resep_id}>
                  <Input inputMode="numeric" className="w-40" value={resepPg} onChange={(e) => setResepPg(e.target.value.replace(/\D/g, ""))} />
                </Field>
                <Button variant="outline" loading={busy} disabled={!resepPg} onClick={() => jalankan(() => api.post(`/farmasi/kekosongan/${id}/resep-pengganti`, { resep_id: Number(resepPg) }), "Resep pengganti ditautkan")}>Tautkan</Button>
              </div>
            </Card>
          )}

          {Number(k.hak_penggantian) ? (
            <>
              {(status === "MENUNGGU_BUKTI" || status === "MENUNGGU_VERIFIKASI") && can("farmasi.serah", "obat_kosong.verifikasi") && (
                <Card>
                  <CardHeader title="Bukti pembelian di luar" description="Catat nota asli pasien. Jumlah yang diganti maksimal sebanyak kekurangan obat." icon={<FileCheck2 />} />
                  <FormGrid>
                    <Field label="Nama apotek" required error={errors.beli_apotek}><Input value={bukti.beli_apotek} onChange={(e) => setBukti({ ...bukti, beli_apotek: e.target.value })} maxLength={150} /></Field>
                    <Field label="No. nota" required error={errors.beli_no_nota}><Input value={bukti.beli_no_nota} onChange={(e) => setBukti({ ...bukti, beli_no_nota: e.target.value })} maxLength={60} /></Field>
                    <Field label="Tanggal beli" required error={errors.beli_tanggal}><Input type="date" value={bukti.beli_tanggal} max={toInputDate()} onChange={(e) => setBukti({ ...bukti, beli_tanggal: e.target.value })} /></Field>
                    <Field label={`Jumlah dibeli (maks ${angka(k.qty_kurang, 2)})`} required error={errors.beli_qty}><Input inputMode="decimal" value={bukti.beli_qty} onChange={(e) => setBukti({ ...bukti, beli_qty: e.target.value })} /></Field>
                    <Field label="Nominal nota (Rp)" required error={errors.beli_nominal}><Input inputMode="numeric" value={bukti.beli_nominal} onChange={(e) => setBukti({ ...bukti, beli_nominal: e.target.value })} /></Field>
                    <Field label="Foto/PDF nota" hint={k.beli_lampiran_id ? "Sudah ada lampiran — unggah lagi untuk mengganti" : "Opsional, JPG/PNG/PDF"}>
                      <Input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setBerkas(e.target.files?.[0] ?? null)} />
                    </Field>
                  </FormGrid>
                  <div className="mt-4 flex justify-end"><Button icon={<Paperclip />} loading={busy} onClick={simpanBukti}>Simpan bukti</Button></div>
                </Card>
              )}
              {k.beli_no_nota && (
                <DescList
                  cols={3}
                  items={[
                    { label: "Apotek", value: k.beli_apotek },
                    { label: "No. nota", value: k.beli_no_nota },
                    { label: "Tanggal beli", value: tanggal(k.beli_tanggal) },
                    { label: "Jumlah", value: angka(k.beli_qty, 2) },
                    { label: "Nominal nota", value: rupiah(k.beli_nominal) },
                    { label: "Dicatat oleh", value: k.bukti_oleh_nama },
                    { label: "Lampiran", value: k.beli_lampiran_id ? <a className="font-semibold text-primary-600 underline" href={`/api/v1/lampiran/${k.beli_lampiran_id}`} target="_blank" rel="noreferrer">Lihat nota</a> : "-" },
                    { label: "Disetujui", value: k.nominal_disetujui != null ? `${rupiah(k.nominal_disetujui)} · ${k.verifikasi_oleh_nama ?? ""}` : "-" },
                    { label: "Catatan verifikasi", value: k.verifikasi_catatan },
                  ]}
                />
              )}
              {(status === "MENUNGGU_VERIFIKASI" || status === "MENUNGGU_BUKTI") && can("obat_kosong.verifikasi") && (
                <Card>
                  <CardHeader title="Verifikasi penggantian" description="Dilakukan petugas selain pencatat bukti. Nominal disetujui tidak boleh melebihi nota." icon={<CheckCircle2 />} />
                  <FormGrid>
                    {status === "MENUNGGU_VERIFIKASI" && <Field label="Nominal disetujui (Rp)" error={errors.nominal_disetujui}><Input inputMode="numeric" value={verif.nominal} onChange={(e) => setVerif({ ...verif, nominal: e.target.value })} /></Field>}
                    <Field label="Catatan (wajib bila ditolak)" error={errors.catatan}><Input value={verif.catatan} onChange={(e) => setVerif({ ...verif, catatan: e.target.value })} maxLength={255} /></Field>
                  </FormGrid>
                  <div className="mt-4 flex flex-wrap justify-end gap-2">
                    <Button variant="danger-ghost" icon={<XCircle />} loading={busy} onClick={() => putuskan(false)}>Tolak</Button>
                    {status === "MENUNGGU_VERIFIKASI" && <Button icon={<CheckCircle2 />} loading={busy} onClick={() => putuskan(true)}>Setujui</Button>}
                  </div>
                </Card>
              )}
              {status === "DISETUJUI" && can("obat_kosong.bayar") && (
                <Card>
                  <CardHeader title={`Bayar pengembalian dana ${rupiah(k.nominal_disetujui)}`} description="Diserahkan kasir (bukan verifikator) dengan nomor bukti PGO." icon={<Banknote />} />
                  <FormGrid>
                    <Field label="Metode"><Select value={bayar.metode} onChange={(e) => setBayar({ ...bayar, metode: e.target.value })} options={[{ value: "TUNAI", label: "Tunai" }, { value: "TRANSFER", label: "Transfer" }]} /></Field>
                    <Field label="Penerima" required error={errors.penerima}><Input value={bayar.penerima} onChange={(e) => setBayar({ ...bayar, penerima: e.target.value })} maxLength={150} /></Field>
                    {bayar.metode === "TRANSFER" && <Field label="No. referensi transfer" required error={errors.referensi}><Input value={bayar.referensi} onChange={(e) => setBayar({ ...bayar, referensi: e.target.value })} maxLength={80} /></Field>}
                  </FormGrid>
                  <div className="mt-4 flex justify-end">
                    <Button variant="success" icon={<Banknote />} loading={busy} onClick={() => jalankan(() => api.post(`/farmasi/kekosongan/${id}/bayar`, { ...bayar, referensi: bayar.referensi || null }), "Pengembalian dana dibayar")}>Bayar</Button>
                  </div>
                </Card>
              )}
              {status === "DIBAYAR" && <Alert tone="success" title={`Dibayar ${rupiah(k.nominal_disetujui)} — bukti ${k.bayar_no_bukti}`}>{tanggalJam(k.bayar_at)} · {k.bayar_metode}{k.bayar_referensi ? ` (${k.bayar_referensi})` : ""} · diterima {k.bayar_penerima} · kasir {k.bayar_oleh_nama}</Alert>}
            </>
          ) : (
            <Alert tone="info">Item ini tidak termasuk hak penggantian biaya (bukan pasien JKN / bukan obat FORNAS-formularium / tidak dibeli di luar).</Alert>
          )}
        </div>
      )}
    </Drawer>
  );
}

function KritisTab() {
  const depos = useDepoOptions();
  const [pilihDepo, setDepo] = useState<number | null>(null);
  const depo = pilihDepo ?? ((depos.data?.[0]?.value as number | undefined) ?? null);
  const { data, isLoading, error, refetch } = useStokKritis(depo);
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <Select className="w-64" value={depo ?? ""} onChange={(e) => setDepo(Number(e.target.value))} options={(depos.data ?? []).map((d) => ({ value: String(d.value), label: d.label }))} aria-label="Depo" />
        <p className="text-sm text-muted">Obat FORNAS/formularium RS yang kosong, di bawah stok minimum, atau cukup &lt; 3 hari pemakaian.</p>
      </div>
      <DataTable
        rows={data}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={refetch}
        rowKey={(r) => r.id}
        empty={<EmptyState title="Tidak ada obat kritis" description="Stok obat FORNAS/formularium di depo ini aman." />}
        columns={[
          { key: "nama", header: "Obat", cell: (r) => (<div><p className="font-semibold">{r.nama}{r.kekuatan ? ` ${r.kekuatan}` : ""}</p><p className="text-xs text-muted">{r.kode}{Number(r.is_fornas) ? " · FORNAS" : ""}{r.formularium ? ` · ${r.formularium}` : ""}</p></div>) },
          { key: "tingkat", header: "Status", cell: (r) => <Badge tone={r.tingkat === "KOSONG" ? "danger" : "warning"}>{r.tingkat === "KOSONG" ? "Kosong" : "Kritis"}</Badge> },
          { key: "stok", header: "Stok", align: "right", cell: (r) => <span className="tabular">{angka(r.stok, 2)} {r.satuan}</span> },
          { key: "min", header: "Minimum", align: "right", hideOnMobile: true, cell: (r) => angka(r.stok_minimum) },
          { key: "pakai", header: "Pakai 30 hari", align: "right", hideOnMobile: true, cell: (r) => angka(r.keluar_30, 2) },
          { key: "cukup", header: "Cukup (hari)", align: "right", cell: (r) => (r.cukup_hari == null ? "-" : angka(r.cukup_hari, 1)) },
          { key: "k7", header: "Kosong 7 hari", align: "right", hideOnMobile: true, cell: (r) => r.kosong_7hari || "-" },
        ]}
      />
    </Card>
  );
}

function RekapTab() {
  const [f, setF] = useState({ dari: awal30(), sampai: toInputDate() });
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["farmasi", "kekosongan", "rekap", f], queryFn: ({ signal }) => api.get<Rekap>("/farmasi/kekosongan/rekap", f, signal) });
  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs font-semibold text-muted">Dari<Input type="date" className="mt-1 w-40" value={f.dari} onChange={(e) => setF({ ...f, dari: e.target.value })} /></label>
          <label className="text-xs font-semibold text-muted">Sampai<Input type="date" className="mt-1 w-40" value={f.sampai} onChange={(e) => setF({ ...f, sampai: e.target.value })} /></label>
        </div>
      </Card>
      {isLoading ? (
        <Spinner />
      ) : error || !data ? (
        <ErrorState message={errorMessage(error)} onRetry={refetch} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Item kosong" value={data.item_kekosongan} tone="warning" />
            <StatCard label="Resep terdampak" value={data.resep_terdampak} hint={data.persen_resep_terdampak == null ? undefined : `${angka(data.persen_resep_terdampak, 2)}% dari ${data.resep_disiapkan} resep disiapkan`} tone="danger" />
            <StatCard label="Pasien beli di luar" value={data.beli_luar} tone="info" />
            <StatCard label="Item pasien JKN" value={data.item_jkn} tone="accent" />
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            <Card padded={false}>
              <div className="border-b border-border p-4"><h2 className="font-bold">Obat tersering kosong</h2></div>
              <DataTable
                rows={data.obat_tersering}
                rowKey={(r) => r.id}
                empty={<EmptyState title="Tidak ada kekosongan" />}
                columns={[
                  { key: "nama", header: "Obat", cell: (r) => `${r.nama}${r.kekuatan ? ` ${r.kekuatan}` : ""}${r.is_fornas ? " (FORNAS)" : ""}` },
                  { key: "n", header: "Kejadian", align: "right", cell: (r) => r.kejadian },
                  { key: "q", header: "Jumlah kurang", align: "right", cell: (r) => `${angka(r.qty_kurang, 2)} ${r.satuan}` },
                  { key: "b", header: "Beli luar", align: "right", cell: (r) => r.beli_luar },
                ]}
              />
            </Card>
            <Card>
              <CardHeader title="Per alasan & penggantian JKN" />
              <ul className="space-y-1 text-sm">
                {data.per_alasan.map((a) => (<li key={a.alasan} className="flex justify-between"><span>{a.label}</span><span className="tabular font-semibold">{a.n}</span></li>))}
                {!data.per_alasan.length && <li className="text-muted">Belum ada data</li>}
              </ul>
              <div className="mt-4 space-y-1 border-t border-border pt-3 text-sm">
                {data.penggantian.map((g) => (
                  <p key={g.status} className="flex justify-between"><span>{STATUS_GANTI[g.status]?.label ?? g.status} ({g.n})</span><span className="tabular">{rupiah(g.nominal_disetujui || g.nominal_nota)}</span></p>
                ))}
                {!data.penggantian.length && <p className="text-muted">Belum ada penggantian JKN</p>}
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
