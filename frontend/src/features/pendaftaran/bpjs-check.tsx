"use client";

/**
 * Cek kepesertaan BPJS (VClaim) dari form pendaftaran, lalu:
 *  - tampilkan status peserta, hak kelas, faskes, PRB, COB
 *  - tampilkan status validasi biometrik (FRISTA / sidik jari) hari ini
 *  - pilih rujukan aktif peserta (FKTP / RS) untuk mengisi no. rujukan otomatis
 *  - pilih surat kontrol / SPRI (kunjungan kontrol) → cara masuk KONTROL & no. surat
 * Jika bridging belum diaktifkan, tampil pesan informatif dan petugas tetap
 * bisa melanjutkan pendaftaran secara manual.
 */
import { useState, type ReactNode } from "react";
import { BadgeCheck, Search, ShieldAlert } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import type { PesertaBpjs } from "@/features/bpjs/api";
import { RujukanPicker, type RujukanTerpilih } from "@/features/bpjs/rujukan-picker";
import { FingerprintStatus } from "@/features/bpjs/fingerprint-status";
import { SuratKontrolPicker, type SuratKontrolTerpilih } from "@/features/bpjs/surat-kontrol-picker";
import { StatusPesertaBadge } from "@/features/bpjs/cek-peserta";

export type { PesertaBpjs };

export function BpjsCheck({
  noKartu,
  nik,
  onResult,
  onRujukan,
  onSuratKontrol,
  field,
}: {
  /** Field No. kartu yang dipakai cek — tombol cek & pemilih rujukan tampil sejajar di sampingnya. */
  field?: ReactNode;
  noKartu?: string | null;
  nik?: string | null;
  onResult?: (p: PesertaBpjs) => void;
  /** Dipanggil saat petugas memilih rujukan dari VClaim. */
  onRujukan?: (r: RujukanTerpilih) => void;
  /** Dipanggil saat petugas memilih surat kontrol / SPRI dari VClaim. */
  onSuratKontrol?: (s: SuratKontrolTerpilih) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [peserta, setPeserta] = useState<PesertaBpjs | null>(null);
  const [error, setError] = useState<{ tone: "warning" | "danger"; msg: string } | null>(null);

  const cek = async () => {
    setLoading(true);
    setError(null);
    setPeserta(null);
    try {
      // Kolom nomor boleh berisi No. kartu (13 digit) ATAU NIK KTP (16 digit) — peserta JKN cukup menunjukkan KTP.
      const query =
        noKartu && /^\d{13}$/.test(noKartu) ? { noka: noKartu }
        : noKartu && /^\d{16}$/.test(noKartu) ? { nik: noKartu }
        : nik && /^\d{16}$/.test(nik) ? { nik }
        : null;
      if (!query) {
        setError({ tone: "warning", msg: "Isi No. kartu BPJS (13 digit) atau NIK pasien (16 digit) terlebih dahulu." });
        return;
      }
      const p = await api.get<PesertaBpjs>("/bpjs/peserta", query);
      setPeserta(p);
      onResult?.(p);
    } catch (e) {
      if (e instanceof ApiError && (e.code === "INTEGRASI_NONAKTIF" || e.status === 503)) setError({ tone: "warning", msg: "Bridging BPJS belum diaktifkan. Lanjutkan pendaftaran secara manual." });
      else setError({ tone: "danger", msg: e instanceof Error ? e.message : "Gagal cek kepesertaan" });
    } finally {
      setLoading(false);
    }
  };

  // Pemilih rujukan/surat kontrol butuh No. kartu 13 digit (bukan NIK).
  const kartu = peserta?.noKartu ?? (noKartu && /^\d{13}$/.test(noKartu) ? noKartu : null);
  const tombol = (
    <>
      <Button variant="outline" size="sm" icon={<Search />} onClick={cek} loading={loading}>
        Cek Kepesertaan BPJS
      </Button>
      {onRujukan && <RujukanPicker noKartu={kartu} onPilih={onRujukan} />}
      {onSuratKontrol && <SuratKontrolPicker noKartu={kartu} onPilih={onSuratKontrol} />}
    </>
  );
  return (
    <div className="w-full space-y-3">
      {field ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
          <div className="min-w-0 sm:w-56 sm:shrink-0">{field}</div>
          {/* sm:pt = tinggi label Field (26px) + (40px input − 32px tombol) / 2 → tombol sejajar tengah input. */}
          <div className="flex flex-wrap gap-2 sm:pt-[30px]">{tombol}</div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">{tombol}</div>
      )}
      {error && <Alert tone={error.tone}>{error.msg}</Alert>}
      {peserta && (
        <div className="rounded-xl border border-border bg-surface-2/60 p-4 text-sm">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            {peserta.aktif ? <BadgeCheck className="size-5 text-success" /> : <ShieldAlert className="size-5 text-danger" />}
            <span className="font-bold">{peserta.nama}</span>
            <StatusPesertaBadge peserta={peserta} />
            {peserta.prolanis && <Badge tone="info">{peserta.prolanis}</Badge>}
            {peserta.cob && <Badge tone="warning">COB: {peserta.cob}</Badge>}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[13px]">
            <dt className="text-muted">No. kartu</dt>
            <dd className="tabular font-medium">{peserta.noKartu}</dd>
            <dt className="text-muted">Jenis peserta</dt>
            <dd className="font-medium">{peserta.jenisPeserta}</dd>
            <dt className="text-muted">Hak kelas</dt>
            <dd className="font-medium">{peserta.hakKelas}</dd>
            <dt className="text-muted">Faskes tingkat 1</dt>
            <dd className="font-medium">{peserta.faskes}</dd>
          </dl>
        </div>
      )}
      {peserta?.aktif && <FingerprintStatus noKartu={peserta.noKartu} />}
    </div>
  );
}
