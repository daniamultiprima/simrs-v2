"use client";

/**
 * PEMILIH FASKES TUJUAN BPJS — referensi faskes VClaim (FKTP / FKRTL), lalu ketersediaan
 * spesialistik (kapasitas vs jumlah rujukan) & sarana di faskes tujuan (VClaim Rujukan/ListSpesialistik
 * & Rujukan/ListSarana). Dipakai form "Rujuk ke RS lain".
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, Spinner } from "@/components/ui/feedback";

type Faskes = { kode: string; nama: string };
type Spesialistik = { kodeSpesialis: string; namaSpesialis: string; kapasitas: string; jumlahRujukan: string; persentase: string };
type Sarana = { kodeSarana: string; namaSarana: string };

type Props = {
  /** 1 = FKTP (rujuk balik), 2 = FKRTL / rumah sakit. */
  jenis: "1" | "2";
  tglRujukan: string;
  faskes: Faskes | null;
  onFaskes: (f: Faskes | null) => void;
  poli: string | null;
  onPoli: (kode: string | null, nama: string | null) => void;
  /** Tampilkan pilihan spesialistik (bukan untuk rujuk balik). */
  pilihPoli: boolean;
  error?: { faskes?: string; poli?: string };
};

export function FaskesBpjsPicker({ jenis, tglRujukan, faskes, onFaskes, poli, onPoli, pilihPoli, error }: Props) {
  const [q, setQ] = useState("");
  const [cari, setCari] = useState("");
  const hasil = useQuery({
    queryKey: ["bpjs", "faskes", jenis, cari],
    queryFn: ({ signal }) => api.get<{ faskes?: Faskes[] }>("/bpjs/referensi/faskes", { q: cari, jenis }, signal),
    enabled: cari.length >= 3,
    retry: false,
  });
  const ppk = faskes?.kode ?? "";
  const spesialistik = useQuery({
    queryKey: ["bpjs", "rujukan-spesialistik", ppk, tglRujukan],
    queryFn: ({ signal }) => api.get<{ list?: Spesialistik[] }>("/bpjs/rujukan/spesialistik", { ppk, tgl: tglRujukan }, signal),
    enabled: Boolean(ppk) && pilihPoli,
    retry: false,
  });
  const sarana = useQuery({
    queryKey: ["bpjs", "rujukan-sarana", ppk],
    queryFn: ({ signal }) => api.get<{ list?: Sarana[] }>("/bpjs/rujukan/sarana", { ppk }, signal),
    enabled: Boolean(ppk) && jenis === "2",
    retry: false,
  });

  const jalankan = () => setCari(q.trim());

  return (
    <div className="space-y-3">
      {faskes ? (
        <div className={cn("flex items-center justify-between gap-3 rounded-xl border px-3 py-2", error?.faskes ? "border-danger" : "border-border")}>
          <div>
            <p className="font-semibold">{faskes.nama}</p>
            <p className="text-xs text-muted">Kode PPK {faskes.kode}</p>
          </div>
          <Button size="sm" variant="ghost" onClick={() => { onFaskes(null); onPoli(null, null); }}>
            Ganti
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex gap-2">
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  jalankan();
                }
              }}
              placeholder={jenis === "1" ? "Cari FKTP (nama / kode, min. 3 huruf)" : "Cari rumah sakit (nama / kode, min. 3 huruf)"}
              invalid={Boolean(error?.faskes)}
              aria-label="Cari faskes BPJS"
            />
            <Button variant="outline" icon={<Search />} onClick={jalankan} disabled={q.trim().length < 3}>
              Cari
            </Button>
          </div>
          {error?.faskes && <p className="text-xs text-danger">{error.faskes}</p>}
          {hasil.isFetching && <Spinner label="Mencari di VClaim…" />}
          {hasil.error && <Alert tone="warning">{errorMessage(hasil.error)}</Alert>}
          {hasil.data?.faskes && (
            <ul className="max-h-48 divide-y divide-border overflow-auto rounded-xl border border-border">
              {hasil.data.faskes.length === 0 && <li className="p-3 text-sm text-muted">Tidak ditemukan.</li>}
              {hasil.data.faskes.map((f) => (
                <li key={f.kode}>
                  <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-surface-2" onClick={() => onFaskes(f)}>
                    <span className="font-semibold">{f.nama}</span> <span className="text-xs text-muted">· {f.kode}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {faskes && pilihPoli && (
        <div className="space-y-1.5">
          <p className="text-xs font-bold uppercase tracking-wide text-muted">Spesialistik tujuan & ketersediaan ({tglRujukan})</p>
          {spesialistik.isLoading && <Spinner label="Memuat spesialistik…" />}
          {spesialistik.error && <Alert tone="warning">{errorMessage(spesialistik.error)}</Alert>}
          {spesialistik.data && (spesialistik.data.list ?? []).length === 0 && <Alert tone="warning">Faskes ini tidak memiliki spesialistik yang dapat dirujuk pada tanggal tersebut.</Alert>}
          <div className="grid gap-1.5 sm:grid-cols-2">
            {(spesialistik.data?.list ?? []).map((s) => {
              const pct = Number(s.persentase);
              const penuh = Number(s.jumlahRujukan) >= Number(s.kapasitas) && Number(s.kapasitas) > 0;
              return (
                <button
                  type="button"
                  key={s.kodeSpesialis}
                  onClick={() => onPoli(s.kodeSpesialis, s.namaSpesialis)}
                  className={cn(
                    "flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm",
                    poli === s.kodeSpesialis ? "border-primary-500 bg-primary-soft" : "border-border hover:bg-surface-2",
                  )}
                  aria-pressed={poli === s.kodeSpesialis}
                >
                  <span>
                    <span className="font-semibold">{s.namaSpesialis}</span> <span className="text-xs text-muted">({s.kodeSpesialis})</span>
                    <span className="block text-xs text-muted">
                      {s.jumlahRujukan}/{s.kapasitas} rujukan
                    </span>
                  </span>
                  <Badge tone={penuh ? "danger" : pct >= 80 ? "warning" : "success"}>{penuh ? "Penuh" : `${Number.isFinite(pct) ? pct.toFixed(0) : "-"}%`}</Badge>
                </button>
              );
            })}
          </div>
          {error?.poli && <p className="text-xs text-danger">{error.poli}</p>}
        </div>
      )}

      {faskes && jenis === "2" && (sarana.data?.list ?? []).length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-bold uppercase tracking-wide text-muted">Sarana tersedia</p>
          <div className="flex flex-wrap gap-1.5">
            {(sarana.data?.list ?? []).map((s) => (
              <Badge key={s.kodeSarana} tone="info">
                {s.namaSarana}
              </Badge>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
