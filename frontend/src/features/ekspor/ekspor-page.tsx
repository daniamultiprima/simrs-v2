"use client";

/**
 * PUSAT EKSPOR DATA — /ekspor
 * Satu tempat untuk mengunduh dataset besar (diproses & dialirkan dari server):
 * pasien, kunjungan, tagihan, pembayaran, stok, resep, order penunjang, diagnosis,
 * surat, pegawai, pemasok, COA, ICD, jejak audit, dan seluruh master data.
 * Hanya dataset yang diizinkan peran pengguna yang tampil; data pribadi disamarkan
 * bagi pengguna tanpa izin "lihat data lengkap"; setiap ekspor tercatat di jejak audit.
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { FileSpreadsheet, FileText, ShieldAlert } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { downloadFromApi } from "@/lib/download";
import { PageHeader, Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ErrorState, Spinner } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { SearchInput } from "@/components/ui/search-input";

type Dataset = { kode: string; nama: string; modul: string; pii: boolean; filter: string[]; pilihan?: Record<string, string[]> };

/** Filter ID dipilih lewat daftar (pengguna tidak perlu tahu ID internal). */
const FILTER_RELASI: Record<string, { endpoint: string; params?: Record<string, string | string[]>; placeholder: string }> = {
  unit_id: { endpoint: "/master/unit/options", placeholder: "Semua unit" },
  depo_id: { endpoint: "/master/unit/options", params: { jenis: "FARMASI" }, placeholder: "Semua depo" },
  penjamin_id: { endpoint: "/master/penjamin/options", placeholder: "Semua penjamin" },
  dokter_id: { endpoint: "/master/nakes/options", params: { profesi: ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"] }, placeholder: "Semua dokter" },
  nakes_id: { endpoint: "/master/nakes/options", placeholder: "Semua tenaga kesehatan" },
  kelas_id: { endpoint: "/master/kelas/options", placeholder: "Semua kelas" },
  kamar_id: { endpoint: "/master/kamar/options", placeholder: "Semua kamar" },
  layanan_id: { endpoint: "/master/layanan/options", placeholder: "Semua layanan" },
  pengguna_id: { endpoint: "/pengguna/options", placeholder: "Semua pengguna" },
};
/** Label nilai pilihan yang umum; selain ini ditampilkan apa adanya (huruf besar → kapital). */
const LABEL_NILAI: Record<string, string> = { true: "Aktif", false: "Nonaktif", semua: "Semua", L: "Laki-laki", P: "Perempuan", RJ: "Rawat jalan", RI: "Rawat inap", IGD: "IGD" };
const labelNilai = (v: string) => LABEL_NILAI[v] ?? v.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());

const LABEL_FILTER: Record<string, string> = {
  q: "Kata kunci",
  dari: "Dari tanggal",
  sampai: "Sampai tanggal",
  jenis: "Jenis",
  status: "Status",
  unit_id: "Unit",
  depo_id: "Depo farmasi",
  penjamin_id: "Penjamin",
  dokter_id: "Dokter",
  jenis_kelamin: "Jenis kelamin",
  kedaluwarsa_hari: "Kedaluwarsa ≤ (hari)",
  aktif: "Status aktif",
  prioritas: "Prioritas",
  metode: "Metode bayar",
  tipe: "Tipe",
  status_kepegawaian: "Status kepegawaian",
  kategori: "Kategori",
  golongan: "Golongan",
  profesi: "Profesi",
  hari: "Hari",
  tingkat: "Tingkat",
  aksi: "Aksi",
  entitas: "Entitas",
  nakes_id: "Tenaga kesehatan",
  kelas_id: "Kelas",
  kamar_id: "Kamar",
  layanan_id: "Layanan",
  pengguna_id: "Pengguna",
};

export function EksporPage() {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["ekspor", "katalog"], queryFn: () => api.get<Dataset[]>("/ekspor") });
  const [cari, setCari] = useState("");
  const [pilih, setPilih] = useState<string>("");
  const [f, setF] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");

  const list = useMemo(() => (data ?? []).filter((d) => !cari || d.nama.toLowerCase().includes(cari.toLowerCase())), [data, cari]);
  const ds = data?.find((d) => d.kode === pilih) ?? null;
  const utama = list.filter((d) => !d.kode.startsWith("master-"));
  const master = list.filter((d) => d.kode.startsWith("master-"));

  const unduh = async (format: "xlsx" | "csv") => {
    if (!ds) return;
    setBusy(format);
    try {
      const name = await downloadFromApi(`/ekspor/${ds.kode}`, { ...f, format });
      toast.success(`Berkas ${name} diunduh`);
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy("");
    }
  };

  if (isLoading) return <Spinner className="py-20" />;
  if (error) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;

  const daftar = (items: Dataset[], judul: string) =>
    items.length ? (
      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{judul}</p>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((d) => (
            <button
              key={d.kode}
              type="button"
              onClick={() => {
                setPilih(d.kode);
                setF({});
              }}
              className={`flex items-center justify-between gap-2 rounded-xl border p-3 text-left text-sm transition-colors ${pilih === d.kode ? "border-primary-500 bg-primary-soft" : "border-border bg-surface hover:bg-surface-2"}`}
            >
              <span className="font-semibold">{d.nama}</span>
              {d.pii && <Badge tone="warning">Data pribadi</Badge>}
            </button>
          ))}
        </div>
      </div>
    ) : null;

  return (
    <>
      <PageHeader title="Pusat Ekspor Data" description="Unduh data lengkap sesuai filter dalam format Excel (.xlsx) atau CSV. Diproses bertahap di server — aman untuk ratusan ribu baris." />
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <Card>
          <SearchInput value={cari} onChange={setCari} placeholder="Cari dataset..." />
          <div className="mt-4 flex flex-col gap-5">
            {daftar(utama, "Data transaksi & klinis")}
            {daftar(master, "Master data")}
          </div>
        </Card>
        <Card className="h-fit lg:sticky lg:top-20">
          {!ds ? (
            <p className="text-sm text-muted">Pilih dataset di sebelah kiri.</p>
          ) : (
            <div className="flex flex-col gap-3">
              <div>
                <p className="text-base font-bold">{ds.nama}</p>
                <p className="text-xs text-muted">
                  Berkas: {ds.modul}-YYYY-MM-DD.xlsx · maks 200.000 baris
                </p>
              </div>
              {ds.pii && (
                <p className="flex gap-2 rounded-lg bg-warning-soft p-2 text-xs text-warning">
                  <ShieldAlert className="size-4 shrink-0" /> Berisi data pribadi (UU 27/2022 PDP). NIK/HP/alamat disamarkan bila Anda tidak berhak melihat data lengkap. Simpan berkas dengan aman.
                </p>
              )}
              {ds.filter.map((k) => {
                const pilihan = ds.pilihan?.[k];
                const relasi = FILTER_RELASI[k];
                return (
                  <Field key={k} label={LABEL_FILTER[k] ?? k}>
                    {pilihan ? (
                      <Select value={f[k] ?? ""} onChange={(e) => setF((o) => ({ ...o, [k]: e.target.value }))} options={[{ value: "", label: "Semua" }, ...pilihan.filter((v) => v !== "semua").map((v) => ({ value: v, label: labelNilai(v) }))]} />
                    ) : relasi ? (
                      <Combobox<number> endpoint={relasi.endpoint} params={relasi.params} value={f[k] ? Number(f[k]) : null} onChange={(v) => setF((o) => ({ ...o, [k]: v == null ? "" : String(v) }))} placeholder={relasi.placeholder} />
                    ) : (
                      <Input type={k === "dari" || k === "sampai" ? "date" : "text"} inputMode={k === "kedaluwarsa_hari" ? "numeric" : undefined} value={f[k] ?? ""} onChange={(e) => setF((o) => ({ ...o, [k]: e.target.value }))} />
                    )}
                  </Field>
                );
              })}
              <div className="flex gap-2">
                <Button icon={<FileSpreadsheet />} loading={busy === "xlsx"} disabled={Boolean(busy)} onClick={() => void unduh("xlsx")}>
                  Excel
                </Button>
                <Button variant="outline" icon={<FileText />} loading={busy === "csv"} disabled={Boolean(busy)} onClick={() => void unduh("csv")}>
                  CSV
                </Button>
              </div>
              <p className="text-[11px] text-subtle">Setiap ekspor tercatat di jejak audit (pengguna, dataset, filter, jumlah baris).</p>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
