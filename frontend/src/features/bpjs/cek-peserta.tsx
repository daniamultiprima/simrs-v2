"use client";

/**
 * CEK PESERTA BPJS (VClaim) — dipakai di form pasien & detail pasien.
 *
 * Mencari peserta berdasarkan No. kartu (13 digit) atau NIK (16 digit), menampilkan
 * badge status kepesertaan (aktif / tidak aktif), hak kelas, jenis peserta & faskes
 * tingkat 1, lalu (opsional) mengisi otomatis data pasien. Bila bridging belum aktif,
 * tampil "Bridging belum aktif" dan petugas tetap bisa mengisi manual.
 */
import { useState, type ReactNode } from "react";
import { BadgeCheck, Search, ShieldAlert, Wand2 } from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import type { PesertaBpjs } from "./api";

/** Data pasien yang bisa diisi otomatis dari VClaim. */
export type AutofillPeserta = {
  nama?: string;
  nik?: string;
  no_bpjs?: string;
  tanggal_lahir?: string;
  jenis_kelamin?: "L" | "P";
  no_hp?: string;
};

/** No. HP dari BPJS ("62812…" / "0812…") → format lokal 08…; kosong bila tidak valid. */
function hpLokal(v?: string | null) {
  const d = String(v ?? "").replace(/[^0-9]/g, "");
  const lokal = d.startsWith("62") ? `0${d.slice(2)}` : d;
  return /^0\d{8,13}$/.test(lokal) ? lokal : "";
}

export function pesertaKeAutofill(p: PesertaBpjs): AutofillPeserta {
  const jk = String(p.jenisKelamin ?? "").toUpperCase();
  return {
    nama: p.nama?.toUpperCase(),
    nik: /^\d{16}$/.test(p.nik ?? "") ? p.nik : undefined,
    no_bpjs: /^\d{13}$/.test(p.noKartu ?? "") ? p.noKartu : undefined,
    tanggal_lahir: /^\d{4}-\d{2}-\d{2}$/.test(p.tglLahir ?? "") ? p.tglLahir : undefined,
    jenis_kelamin: jk === "L" || jk === "P" ? jk : undefined,
    no_hp: hpLokal(p.noTelp) || undefined,
  };
}

/** Badge status kepesertaan ringkas. */
export function StatusPesertaBadge({ peserta }: { peserta: Pick<PesertaBpjs, "aktif" | "status"> }) {
  return (
    <Badge tone={peserta.aktif ? "success" : "danger"}>
      {peserta.aktif ? <BadgeCheck className="mr-1 inline size-3.5" /> : <ShieldAlert className="mr-1 inline size-3.5" />}
      {peserta.status || (peserta.aktif ? "AKTIF" : "TIDAK AKTIF")}
    </Badge>
  );
}

type CekState = {
  cek: () => Promise<void>;
  loading: boolean;
  peserta: PesertaBpjs | null;
  error: { tone: "warning" | "danger"; msg: string } | null;
};

/** Logika cek peserta (No. kartu 13 digit diutamakan, lalu NIK 16 digit). */
export function useCekPeserta({ nik, noKartu, onResult }: { nik?: string | null; noKartu?: string | null; onResult?: (p: PesertaBpjs) => void }): CekState {
  const [loading, setLoading] = useState(false);
  const [peserta, setPeserta] = useState<PesertaBpjs | null>(null);
  const [error, setError] = useState<CekState["error"]>(null);
  const kartuValid = Boolean(noKartu && /^\d{13}$/.test(noKartu));
  const nikValid = Boolean(nik && /^\d{16}$/.test(nik));

  const cek = async () => {
    setError(null);
    setPeserta(null);
    if (!kartuValid && !nikValid) {
      setError({ tone: "warning", msg: "Isi No. kartu BPJS (13 digit) atau NIK (16 digit) terlebih dahulu." });
      return;
    }
    setLoading(true);
    try {
      const p = await api.get<PesertaBpjs>("/bpjs/peserta", kartuValid ? { noka: noKartu! } : { nik: nik! });
      setPeserta(p);
      onResult?.(p);
    } catch (e) {
      if (e instanceof ApiError && (e.code === "INTEGRASI_NONAKTIF" || e.status === 503)) setError({ tone: "warning", msg: "Bridging BPJS belum aktif — data diisi manual." });
      else setError({ tone: "danger", msg: errorMessage(e) });
    } finally {
      setLoading(false);
    }
  };
  return { cek, loading, peserta, error };
}

/** Tombol "Cek peserta" (+ "Isi otomatis" setelah ditemukan) — letakkan tepat di samping field NIK / No. kartu. */
export function CekPesertaTombol({
  state,
  label = "Cek peserta BPJS",
  size = "sm",
  onAutofill,
}: {
  state: CekState;
  label?: string;
  size?: "sm" | "md";
  onAutofill?: (d: AutofillPeserta, p: PesertaBpjs) => void;
}) {
  const { peserta } = state;
  return (
    <>
      <Button type="button" variant="outline" size={size} icon={<Search />} onClick={state.cek} loading={state.loading}>
        {label}
      </Button>
      {peserta && onAutofill && (
        <Button type="button" size={size} icon={<Wand2 />} onClick={() => onAutofill(pesertaKeAutofill(peserta), peserta)}>
          Isi otomatis dari BPJS
        </Button>
      )}
    </>
  );
}

/** Hasil cek (galat / ringkasan kepesertaan). */
export function CekPesertaHasil({ state }: { state: CekState }) {
  const { peserta, error } = state;
  if (!peserta && !error) return null;
  return (
    <div className="w-full space-y-2">
      {error && <Alert tone={error.tone}>{error.msg}</Alert>}
      {peserta && (
        <div className="rounded-xl border border-border bg-surface-2/60 p-3 text-sm">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="font-bold">{peserta.nama}</span>
            <StatusPesertaBadge peserta={peserta} />
            {peserta.prolanis && <Badge tone="info">{peserta.prolanis}</Badge>}
            {peserta.cob && <Badge tone="warning">COB: {peserta.cob}</Badge>}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[13px]">
            <dt className="text-muted">No. kartu</dt>
            <dd className="tabular font-medium">{peserta.noKartu}</dd>
            <dt className="text-muted">NIK</dt>
            <dd className="tabular font-medium">{peserta.nik || "-"}</dd>
            <dt className="text-muted">Tgl. lahir / JK</dt>
            <dd className="font-medium">
              {peserta.tglLahir} · {peserta.jenisKelamin ?? "-"}
            </dd>
            <dt className="text-muted">Jenis peserta</dt>
            <dd className="font-medium">{peserta.jenisPeserta || "-"}</dd>
            <dt className="text-muted">Hak kelas</dt>
            <dd className="font-medium">{peserta.hakKelas || "-"}</dd>
            <dt className="text-muted">Faskes tingkat 1</dt>
            <dd className="font-medium">
              {peserta.faskes || "-"} {peserta.kodeFaskes ? <span className="text-xs text-subtle">({peserta.kodeFaskes})</span> : null}
            </dd>
            {peserta.noTelp && (
              <>
                <dt className="text-muted">No. HP (BPJS)</dt>
                <dd className="tabular font-medium">{peserta.noTelp}</dd>
              </>
            )}
          </dl>
        </div>
      )}
    </div>
  );
}

/**
 * Komposit: tombol + hasil. Dengan `fields` (field NIK / No. kartu), tombol diletakkan SEJAJAR
 * di samping input-nya (bukan di baris terpisah jauh dari field yang dipakai).
 */
export function CekPesertaBpjs({
  nik,
  noKartu,
  onAutofill,
  onResult,
  label = "Cek peserta BPJS",
  fields,
}: {
  nik?: string | null;
  noKartu?: string | null;
  /** Bila diisi, tombol "Isi otomatis" muncul setelah peserta ditemukan. */
  onAutofill?: (d: AutofillPeserta, p: PesertaBpjs) => void;
  onResult?: (p: PesertaBpjs) => void;
  label?: string;
  /** Field input yang dipakai cek (NIK / No. kartu) — tombol tampil sejajar di kanannya. */
  fields?: ReactNode;
}) {
  const state = useCekPeserta({ nik, noKartu, onResult });
  return (
    <div className="w-full space-y-2">
      {fields ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
          <div className="min-w-0 flex-1">{fields}</div>
          {/* sm:pt = tinggi label Field (13px × 1.5 + gap 6px) → tombol sejajar dengan input. */}
          <div className="flex shrink-0 flex-wrap gap-2 sm:pt-[26px]">
            <CekPesertaTombol state={state} label={label} size="md" onAutofill={onAutofill} />
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <CekPesertaTombol state={state} label={label} onAutofill={onAutofill} />
        </div>
      )}
      <CekPesertaHasil state={state} />
    </div>
  );
}
