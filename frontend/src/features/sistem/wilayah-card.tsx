"use client";

/**
 * DATA WILAYAH (Kepmendagri) — status versi, jumlah per tingkat, & pembaruan.
 * Server memuat snapshot bawaan saat tabel kosong dan mengecek versi terbaru
 * sumber terbuka setiap minggu; Super Admin bisa memicunya manual di sini.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ExternalLink, HardDriveDownload, MapPinned, RefreshCw } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggalJam } from "@/lib/format";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/input";
import { ErrorState, Skeleton } from "@/components/ui/feedback";

type StatusWilayah = {
  otomatis: boolean;
  sumber: { nama: string; url: string };
  versi_sha: string | null;
  versi_tanggal: string | null;
  versi_catatan: string | null;
  terakhir_cek: string | null;
  terakhir_sinkron: string | null;
  status: "OK" | "GAGAL" | "BERJALAN" | "BELUM";
  pesan: string | null;
  jumlah: Record<"1" | "2" | "3" | "4", number>;
};

const TINGKAT = [
  ["1", "Provinsi"],
  ["2", "Kab/Kota"],
  ["3", "Kecamatan"],
  ["4", "Kelurahan/Desa"],
] as const;

export function WilayahCard() {
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["wilayah-status"], queryFn: () => api.get<StatusWilayah>("/wilayah/status") });
  const selesai = (pesan: string) => {
    toast.success(pesan);
    qc.invalidateQueries({ queryKey: ["wilayah-status"] });
    qc.invalidateQueries({ queryKey: ["wilayah"] });
  };
  const sinkron = useMutation({
    mutationFn: (paksa: boolean) => api.post<{ diperbarui: boolean; pesan?: string }>("/wilayah/sinkron", { paksa }),
    onSuccess: (r) => selesai(r.diperbarui ? "Data wilayah diperbarui ke versi terbaru" : (r.pesan ?? "Sudah versi terbaru")),
    onError: (e) => toastGagal(e),
  });
  const snapshot = useMutation({
    mutationFn: () => api.post("/wilayah/snapshot"),
    onSuccess: () => selesai("Data wilayah dimuat dari snapshot bawaan"),
    onError: (e) => toastGagal(e),
  });
  const otomatis = useMutation({
    mutationFn: (v: boolean) => api.put("/wilayah/otomatis", { otomatis: v }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["wilayah-status"] }),
    onError: (e) => toastGagal(e),
  });
  const sibuk = sinkron.isPending || snapshot.isPending || data?.status === "BERJALAN";

  return (
    <Card>
      <CardHeader
        icon={<MapPinned />}
        title="Data Wilayah (Kepmendagri)"
        description="Provinsi sampai kelurahan/desa untuk alamat pasien, pegawai & pelaporan. Diperbarui otomatis dari sumber terbuka gratis."
        actions={
          <>
            <Button variant="outline" size="sm" icon={<HardDriveDownload />} loading={snapshot.isPending} disabled={sibuk} onClick={() => snapshot.mutate()}>
              Muat snapshot
            </Button>
            <Button size="sm" icon={<RefreshCw />} loading={sinkron.isPending} disabled={sibuk} onClick={() => sinkron.mutate(false)}>
              Cek pembaruan
            </Button>
          </>
        }
      />
      {isLoading ? (
        <Skeleton className="h-24" />
      ) : error || !data ? (
        <ErrorState message={errorMessage(error)} onRetry={refetch} />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {TINGKAT.map(([k, label]) => (
              <div key={k} className="rounded-xl bg-surface-2 px-4 py-3">
                <p className="text-xs font-medium text-muted">{label}</p>
                <p className="tabular text-lg font-bold text-fg">{angka(data.jumlah[k])}</p>
              </div>
            ))}
          </div>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-subtle">Versi data</dt>
              <dd className="font-medium text-fg">
                {data.versi_sha ? `${data.versi_sha.slice(0, 7)} · ${tanggalJam(data.versi_tanggal)}` : "—"}
                {data.versi_catatan && <span className="block text-xs text-muted">{data.versi_catatan}</span>}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-subtle">Status terakhir</dt>
              <dd className="flex flex-wrap items-center gap-2 font-medium text-fg">
                <Badge tone={data.status === "OK" ? "success" : data.status === "GAGAL" ? "danger" : data.status === "BERJALAN" ? "info" : "neutral"}>{data.status}</Badge>
                <span className="text-xs text-muted">dicek {tanggalJam(data.terakhir_cek)}</span>
              </dd>
              {data.pesan && <dd className="mt-0.5 text-xs text-muted">{data.pesan}</dd>}
            </div>
          </dl>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <Switch checked={data.otomatis} disabled={otomatis.isPending} onChange={(v) => otomatis.mutate(v)} label="Cek pembaruan otomatis setiap minggu" />
            <a href={data.sumber.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-primary-700 hover:underline dark:text-primary-300">
              Sumber: {data.sumber.nama} <ExternalLink className="size-3" />
            </a>
          </div>
        </div>
      )}
    </Card>
  );
}
