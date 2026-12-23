"use client";

/**
 * Status validasi biometrik (sidik jari / FRISTA) peserta pada hari pelayanan.
 * BPJS mewajibkan validasi biometrik sebelum SEP diterbitkan untuk pelayanan
 * tertentu; bila belum, petugas mengarahkan pasien ke alat FRISTA / sidik jari
 * atau mengajukan penjaminan (pengajuan SEP) bila validasi tidak memungkinkan.
 */
import { useQuery } from "@tanstack/react-query";
import { Fingerprint } from "lucide-react";
import { api } from "@/lib/api";
import { Alert } from "@/components/ui/feedback";
import { hariIni, isIntegrasiOff } from "./api";

type Fp = { kode?: string; status?: string };

export function FingerprintStatus({ noKartu, tanggal }: { noKartu?: string | null; tanggal?: string }) {
  const valid = Boolean(noKartu && /^\d{13}$/.test(noKartu));
  const { data, error, isLoading } = useQuery({
    queryKey: ["bpjs", "fingerprint", noKartu, tanggal],
    queryFn: () => api.get<Fp>("/bpjs/fingerprint", { noka: noKartu!, tgl: tanggal ?? hariIni() }),
    enabled: valid,
    retry: false,
    staleTime: 60_000,
  });
  if (!valid || isLoading || isIntegrasiOff(error)) return null;
  if (error) return null;
  const sudah = String(data?.kode) === "1";
  return (
    <Alert tone={sudah ? "success" : "warning"} title={<span className="inline-flex items-center gap-1.5"><Fingerprint className="size-4" /> Validasi biometrik</span>}>
      {sudah ? data?.status ?? "Peserta sudah melakukan validasi hari ini." : `${data?.status ?? "Belum validasi"} — arahkan pasien ke FRISTA / sidik jari sebelum SEP diterbitkan, atau ajukan penjaminan.`}
    </Alert>
  );
}
