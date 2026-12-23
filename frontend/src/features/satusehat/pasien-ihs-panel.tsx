"use client";

/**
 * STATUS SATUSEHAT PASIEN — IHS Number (ID Patient SATUSEHAT).
 *
 *  - Pasien ber-NIK      : "Cari IHS" → GET Patient?identifier=nik|{NIK}
 *  - Bayi tanpa NIK      : dicari dari NIK ibu (data Keluarga, hubungan "Ibu");
 *                          bila belum terdaftar → "Daftarkan bayi" (POST Patient, NIK ibu)
 *  - Kembar              : pilih salah satu kandidat
 * Pasien baru ber-NIK juga dicari otomatis oleh server setelah disimpan.
 * Bila integrasi belum aktif (DEV tanpa kredensial) panel hanya menampilkan status.
 */
import { useState } from "react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Baby, CloudCheck, Search } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { AngkaInput } from "@/components/ui/standar-input";
import { useSsStatus, type IhsPasienHasil } from "./api";

type Props = {
  pasienId: number;
  ihsNumber: string | null | undefined;
  /** Pasien tanpa NIK berusia < 1 tahun (boleh didaftarkan via NIK ibu). */
  bayi?: boolean;
};

export function PasienIhsPanel({ pasienId, ihsNumber, bayi }: Props) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const status = useSsStatus();
  const [hasil, setHasil] = useState<IhsPasienHasil | null>(null);
  const [loading, setLoading] = useState<"cari" | "bayi" | "pilih" | null>(null);
  const [kelahiranKe, setKelahiranKe] = useState<number | "">(0);
  const kelahiranValid = kelahiranKe === "" || (Number.isInteger(kelahiranKe) && kelahiranKe >= 0 && kelahiranKe <= 9);
  // Mengikuti izin backend: cari IHS (POST /ihs) · daftarkan bayi (POST /bayi) · pilih kandidat (PUT /ihs).
  const boleh = can("satusehat.mapping", "satusehat.kirim", "pasien.ubah", "pasien.tambah");
  const bolehDaftarBayi = can("satusehat.mapping", "pasien.tambah", "pasien.ubah");
  const bolehPilih = can("satusehat.mapping", "pasien.ubah");
  const aktif = status.data?.aktif ?? false;

  const segarkan = () => qc.invalidateQueries({ queryKey: ["pasien"] });

  const jalankan = async (jenis: "cari" | "bayi" | "pilih", fn: () => Promise<IhsPasienHasil>) => {
    if (loading) return;
    setLoading(jenis);
    try {
      const r = await fn();
      setHasil(r);
      if (r.ihs_number) {
        toast.success(r.pesan);
        await segarkan();
      } else toast.info(r.pesan);
    } catch (e) {
      toastGagal(e);
    } finally {
      setLoading(null);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface-2/40 px-4 py-3 text-sm">
      <CloudCheck className="size-4 text-muted" aria-hidden />
      <span className="font-semibold">SATUSEHAT</span>
      {ihsNumber ? (
        <Badge tone="success" dot>
          IHS {ihsNumber}
        </Badge>
      ) : (
        <Badge tone="warning" dot>
          Belum ada IHS Number
        </Badge>
      )}
      {!status.isLoading && !aktif && <span className="text-xs text-muted">Integrasi SATUSEHAT belum aktif — pencarian IHS tersedia setelah Super Admin mengisi kredensial.</span>}

      {aktif && boleh && !ihsNumber && (
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button size="xs" variant="outline" icon={<Search />} loading={loading === "cari"} onClick={() => jalankan("cari", () => api.post<IhsPasienHasil>(`/satusehat/pasien/${pasienId}/ihs`))}>
            Cari IHS {bayi ? "(NIK ibu)" : "dari NIK"}
          </Button>
          {bayi && bolehDaftarBayi && hasil?.bisa_daftar_bayi && (
            <>
              <AngkaInput
                bulat
                value={kelahiranKe}
                onChange={setKelahiranKe}
                invalid={!kelahiranValid}
                className="h-8 w-20 text-xs"
                aria-label="Urutan kelahiran: 0 = kelahiran tunggal, 1/2/... untuk kembar"
                placeholder="0"
              />
              <Button
                size="xs"
                icon={<Baby />}
                loading={loading === "bayi"}
                disabled={!kelahiranValid}
                title={kelahiranValid ? undefined : "Urutan kelahiran 0–9"}
                onClick={() => jalankan("bayi", () => api.post<IhsPasienHasil>(`/satusehat/pasien/${pasienId}/bayi`, { kelahiran_ke: kelahiranKe === "" ? 0 : kelahiranKe }))}
              >
                Daftarkan bayi ke SATUSEHAT
              </Button>
            </>
          )}
        </div>
      )}

      {hasil?.kandidat?.length ? (
        <div className="w-full space-y-1 pt-2">
          <p className="text-xs text-muted">{hasil.pesan}</p>
          {hasil.kandidat.map((k) => (
            <div key={k.ihs_number ?? `${k.nama}-${k.kelahiran_ke}`} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-1.5 text-xs">
              <span>
                {k.nama ?? "-"} · {k.tanggal_lahir ?? "-"} · {k.jenis_kelamin === "female" ? "P" : k.jenis_kelamin === "male" ? "L" : "-"} · kelahiran ke-{k.kelahiran_ke ?? 0}
              </span>
              {k.ihs_number && bolehPilih && !ihsNumber && (
                <Button size="xs" variant="outline" loading={loading === "pilih"} disabled={Boolean(loading)} onClick={() => jalankan("pilih", () => api.put<IhsPasienHasil>(`/satusehat/pasien/${pasienId}/ihs`, { ihs_number: k.ihs_number }))}>
                  Pilih
                </Button>
              )}
            </div>
          ))}
        </div>
      ) : hasil && !hasil.ihs_number ? (
        <p className="w-full pt-1 text-xs text-muted">{hasil.pesan}</p>
      ) : null}
    </div>
  );
}
