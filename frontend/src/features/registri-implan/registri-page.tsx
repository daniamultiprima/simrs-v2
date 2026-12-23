"use client";

/**
 * REGISTRI IMPLAN & RECALL ALAT KESEHATAN (N2-38) — /registri-implan.
 *
 * Cari implan terpasang per GTIN / lot / nomor seri / produsen / periode operasi → daftar pasien
 * penerima untuk penarikan produk (recall) atau korektif keamanan. Pindai barcode pada surat
 * recall/kemasan untuk langsung mengisi GTIN + lot (+ seri).
 * Privasi: No. HP & alamat disamarkan tanpa izin akses.lihat_lengkap; pasien rahasia disamarkan
 * tanpa akses.rahasia; setiap pencarian & ekspor tercatat di jejak audit (server).
 */
import { useState, type FormEvent } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Search, TriangleAlert, X } from "lucide-react";
import { api, errorMessage, type ApiMeta } from "@/lib/api";
import { downloadFromApi } from "@/lib/download";
import { toastGagal } from "@/lib/umpan-balik";
import { jenisKelamin, tanggal, umur } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { PageHeader, Card, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Alert } from "@/components/ui/feedback";
import { PemindaiGs1, type HasilPindai } from "@/components/shared/pemindai-gs1";
import { MAKS_PANJANG_GS1, uraiGs1 } from "@/lib/standar/gs1";

type BarisRegistri = {
  id: number;
  jadwal_id: number;
  nama: string;
  gtin: string | null;
  lot: string | null;
  serial: string | null;
  kedaluwarsa: string | null;
  produsen: string | null;
  jumlah: number;
  lokasi: string | null;
  sisi: string | null;
  sumber: "PINDAI" | "MANUAL" | "MIGRASI_TEKS";
  kedaluwarsa_saat_pasang: number;
  kodebooking: string;
  tanggal_operasi: string;
  jenis_tindakan: string;
  ruang_nama: string;
  operator_nama: string;
  no_registrasi: string | null;
  pasien_id: number;
  no_rm: string;
  pasien_nama: string;
  jenis_kelamin: string;
  tanggal_lahir: string | null;
  no_hp: string | null;
  alamat: string | null;
  is_meninggal: number;
  rahasia: boolean;
};
type MetaRegistri = ApiMeta & { ringkasan: { implan: number; pasien: number; kedaluwarsa_saat_pasang: number } };

const FILTER = { gtin: "", lot: "", serial: "", produsen: "", q: "", dari: "", sampai: "" };
type Filter = typeof FILTER;

export function RegistriImplanPage() {
  const { can } = useAuth();
  const [state, setState] = useUrlState({ ...FILTER, page: "1" });
  const [draf, setDraf] = useState<Filter>(() => ({ gtin: state.gtin, lot: state.lot, serial: state.serial, produsen: state.produsen, q: state.q, dari: state.dari, sampai: state.sampai }));
  const [unduh, setUnduh] = useState("");
  const filter: Filter = { gtin: state.gtin, lot: state.lot, serial: state.serial, produsen: state.produsen, q: state.q, dari: state.dari, sampai: state.sampai };
  const aktif = Object.values(filter).some(Boolean);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["registri-implan", filter, state.page],
    queryFn: ({ signal }) => api.list<BarisRegistri>("/registri-implan", { ...filter, page: Number(state.page), limit: 25 }, signal),
    placeholderData: keepPreviousData,
  });
  const meta = data?.meta as MetaRegistri | undefined;

  const cari = (e?: FormEvent) => {
    e?.preventDefault();
    if (draf.dari && draf.sampai && draf.sampai < draf.dari) return toast.error("Tanggal akhir sebelum tanggal awal");
    let f = draf;
    if (draf.gtin.trim()) {
      // GTIN polos atau teks GS1 tempelan ("(01)0950…(10)LOT") → GTIN-14 dari AI (01) + lot/seri bila kosong.
      const h = uraiGs1(draf.gtin);
      if (!h.gtin) return toast.error(h.galat.find((g) => g.kode !== "BUKAN_GS1")?.pesan ?? "GTIN tidak valid — isi 8/12/13/14 digit (digit cek benar) atau tempel teks GS1");
      f = { ...draf, gtin: h.gtin, lot: draf.lot || (h.batch ?? ""), serial: draf.serial || (h.serial ?? "") };
      setDraf(f);
    }
    setState({ ...f, page: "1" });
  };
  const bersihkan = () => {
    setDraf(FILTER);
    setState({ ...FILTER, page: "1" });
  };
  const dariPindai = (h: HasilPindai) => {
    const g = h.hasil;
    if (!g.gs1 || !g.gtin) return toast.error(g.gs1 ? "Barcode tidak memuat GTIN" : "Bukan barcode GS1/UDI");
    if (!g.valid) return toast.error(g.galat.map((x) => x.pesan).join("; "));
    const baru = { ...FILTER, gtin: g.gtin, lot: g.batch ?? "", serial: g.serial ?? "" };
    setDraf(baru);
    setState({ ...baru, page: "1" });
  };
  const ekspor = async (format: "xlsx" | "csv") => {
    setUnduh(format);
    try {
      const nama = await downloadFromApi("/registri-implan/ekspor", { ...filter, format }, `registri-implan.${format}`);
      toast.success(`Berkas ${nama} diunduh`);
    } catch (x) {
      toastGagal(x);
    } finally {
      setUnduh("");
    }
  };
  const ubah = (k: keyof Filter) => (e: { target: { value: string } }) => setDraf((d) => ({ ...d, [k]: e.target.value }));

  return (
    <>
      <PageHeader
        title="Registri Implan & Recall"
        description="Telusuri pasien penerima implan / alat kesehatan per GTIN, lot, nomor seri, atau produsen — untuk penarikan produk (recall)."
        actions={
          can("implan.ekspor") && (
            <div className="flex gap-2">
              <Button variant="outline" icon={<Download />} loading={unduh === "xlsx"} onClick={() => ekspor("xlsx")}>Excel</Button>
              <Button variant="outline" icon={<Download />} loading={unduh === "csv"} onClick={() => ekspor("csv")}>CSV</Button>
            </div>
          )
        }
      />
      <div className="space-y-4">
        <Card>
          <form onSubmit={cari} className="space-y-4">
            <PemindaiGs1 label="Pindai barcode produk / surat recall" cariBarang={false} kosongkanSetelahPindai onHasil={dariPindai} hint="GTIN, lot & nomor seri dari barcode langsung menjadi filter." />
            <FormGrid cols={4}>
              <Field label="GTIN" hint="Digit GTIN atau teks GS1 (01)…"><Input value={draf.gtin} maxLength={MAKS_PANJANG_GS1} autoComplete="off" onChange={ubah("gtin")} className="font-mono" /></Field>
              <Field label="Lot / batch"><Input value={draf.lot} maxLength={20} onChange={ubah("lot")} className="font-mono" /></Field>
              <Field label="Nomor seri"><Input value={draf.serial} maxLength={20} onChange={ubah("serial")} className="font-mono" /></Field>
              <Field label="Produsen"><Input value={draf.produsen} maxLength={150} onChange={ubah("produsen")} /></Field>
              <Field label="Operasi dari"><Input type="date" value={draf.dari} onChange={ubah("dari")} /></Field>
              <Field label="Sampai"><Input type="date" value={draf.sampai} onChange={ubah("sampai")} /></Field>
              <Field label="Cari nama implan / pasien / No. RM" className="sm:col-span-2"><Input value={draf.q} maxLength={100} onChange={ubah("q")} /></Field>
            </FormGrid>
            <div className="flex flex-wrap justify-end gap-2">
              {aktif && <Button type="button" variant="ghost" icon={<X />} onClick={bersihkan}>Hapus filter</Button>}
              <Button type="submit" icon={<Search />}>Cari</Button>
            </div>
          </form>
        </Card>
        {meta && (
          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard label="Implan tercatat" value={meta.ringkasan.implan} />
            <StatCard label="Pasien penerima" value={meta.ringkasan.pasien} />
            <StatCard label="Kedaluwarsa saat dipasang" value={meta.ringkasan.kedaluwarsa_saat_pasang} />
          </div>
        )}
        {aktif && meta && meta.ringkasan.pasien > 0 && (
          <Alert tone="warning" title="Data pribadi pasien">Gunakan daftar ini hanya untuk tindak lanjut recall/keselamatan pasien. Pencarian & ekspor tercatat di jejak audit.</Alert>
        )}
        <Card padded={false}>
          <DataTable<BarisRegistri>
            rows={data?.data}
            loading={isLoading}
            error={error ? errorMessage(error) : null}
            onRetry={refetch}
            rowKey={(r) => r.id}
            empty={aktif ? "Tidak ada implan yang cocok dengan filter" : "Belum ada implan tercatat"}
            columns={[
              {
                key: "pasien",
                header: "Pasien",
                cell: (r) => (
                  <div>
                    <p className="font-semibold">
                      {r.pasien_nama} {r.rahasia && <Badge tone="danger">Rahasia</Badge>} {Number(r.is_meninggal) === 1 && <Badge>Meninggal</Badge>}
                    </p>
                    <p className="text-xs text-muted">
                      RM {r.no_rm}
                      {r.tanggal_lahir ? ` · ${jenisKelamin(r.jenis_kelamin)} · ${umur(r.tanggal_lahir)}` : ""}
                    </p>
                    {(r.no_hp || r.alamat) && <p className="text-xs text-muted">{[r.no_hp, r.alamat].filter(Boolean).join(" · ")}</p>}
                  </div>
                ),
              },
              {
                key: "implan",
                header: "Implan",
                cell: (r) => (
                  <div>
                    <p className="font-semibold">
                      {r.nama} {r.jumlah > 1 ? `×${r.jumlah}` : ""}
                      {Number(r.kedaluwarsa_saat_pasang) === 1 && <Badge tone="danger"><TriangleAlert className="size-3" /> Kedaluwarsa</Badge>}
                      {r.sumber === "MIGRASI_TEKS" && <Badge tone="warning">Teks lama</Badge>}
                    </p>
                    <p className="font-mono text-xs text-muted">GTIN {r.gtin ?? "-"} · Lot {r.lot ?? "-"} · Seri {r.serial ?? "-"}</p>
                    <p className="text-xs text-muted">{[r.produsen, r.kedaluwarsa ? `ED ${tanggal(r.kedaluwarsa)}` : null].filter(Boolean).join(" · ")}</p>
                  </div>
                ),
              },
              {
                key: "operasi",
                header: "Operasi",
                hideOnMobile: true,
                cell: (r) => (
                  <div>
                    <p>{tanggal(r.tanggal_operasi)} · {r.kodebooking}</p>
                    <p className="text-xs text-muted">{r.jenis_tindakan}</p>
                    <p className="text-xs text-muted">{r.operator_nama} · {r.ruang_nama}</p>
                  </div>
                ),
              },
            ]}
          />
          <Pagination meta={meta} onPageChange={(p) => setState({ page: String(p) })} className="border-t border-border" />
        </Card>
      </div>
    </>
  );
}
