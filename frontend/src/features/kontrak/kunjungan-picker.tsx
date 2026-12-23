"use client";

/**
 * PEMILIH KUNJUNGAN — cari kunjungan (No. registrasi, No. RM, NIK / No. kartu, nama) dalam
 * rentang 120 hari terakhir. Dipakai form JKN tertunda & klaim alat bantu dari halaman daftar.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { tanggalJam, toInputDate } from "@/lib/format";
import type { Kunjungan } from "@/lib/types";
import { useDebounce } from "@/hooks/use-debounce";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export type KunjunganTerpilih = Pick<Kunjungan, "id" | "no_registrasi" | "pasien_id" | "jenis" | "waktu_daftar" | "no_kartu" | "no_sep" | "penjamin_id"> & {
  no_rm?: string;
  pasien_nama?: string;
  penjamin_nama?: string;
  penjamin_jenis?: string;
  unit_nama?: string;
};

export function KunjunganPicker({ value, onChange, invalid }: { value: KunjunganTerpilih | null; onChange: (k: KunjunganTerpilih | null) => void; invalid?: boolean }) {
  const [q, setQ] = useState("");
  const cari = useDebounce(q.trim(), 300);
  const dari = new Date();
  dari.setDate(dari.getDate() - 120);
  const { data, isFetching, error } = useQuery({
    queryKey: ["kunjungan", "picker", cari],
    queryFn: ({ signal }) => api.list<Kunjungan>("/kunjungan", { q: cari, tanggal: toInputDate(dari), tanggal_akhir: toInputDate(), limit: 10 }, signal),
    enabled: cari.length >= 3 && !value,
  });

  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2 text-sm">
        <div className="min-w-0">
          <p className="truncate font-semibold">{value.pasien_nama ?? "-"} <span className="font-normal text-muted">· RM {value.no_rm ?? "-"}</span></p>
          <p className="truncate text-xs text-muted">{value.no_registrasi} · {tanggalJam(value.waktu_daftar)} · {value.penjamin_nama ?? "-"}</p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Ganti kunjungan" onClick={() => onChange(null)}><X /></Button>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => {
        // Enter di kotak cari tidak mengirim form dialog; satu hasil tunggal langsung dipilih.
        if (e.key !== "Enter") return;
        e.preventDefault();
        if (data?.data.length === 1) onChange(data.data[0]);
      }} leading={<Search className="size-4" />} placeholder="No. registrasi / No. RM / NIK / No. kartu / nama (min. 3 huruf)" invalid={invalid} aria-label="Cari kunjungan" />
      {cari.length >= 3 && (
        <div className="max-h-56 overflow-y-auto rounded-lg border border-border">
          {isFetching ? (
            <p className="p-3 text-xs text-muted">Mencari…</p>
          ) : error ? (
            <p className="p-3 text-xs text-danger">{errorMessage(error)}</p>
          ) : !data?.data.length ? (
            <p className="p-3 text-xs text-subtle">Tidak ada kunjungan 120 hari terakhir yang cocok.</p>
          ) : (
            <ul className="divide-y divide-border">
              {data.data.map((k) => (
                <li key={k.id}>
                  <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-surface-2" onClick={() => onChange(k)}>
                    <span className="font-semibold">{k.pasien_nama}</span> <span className="text-muted">· RM {k.no_rm}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                      {k.no_registrasi} · {tanggalJam(k.waktu_daftar)} <Badge>{k.penjamin_nama ?? "-"}</Badge>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
