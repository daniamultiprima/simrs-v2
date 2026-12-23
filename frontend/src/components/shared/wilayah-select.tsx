"use client";

/**
 * Pilih alamat wilayah (kode Kemendagri) — dua cara:
 *   1. CARI CEPAT: ketik "sunggal medan" → pilih kelurahan, 4 tingkat terisi otomatis.
 *   2. BERTINGKAT: Provinsi → Kab/Kota → Kecamatan → Kelurahan/Desa (setiap daftar bisa dicari).
 *
 * Yang disimpan hanya kode kelurahan (10 digit); tingkat di atasnya diturunkan
 * dari kode tersebut saat mode edit. Data wilayah dimuat & diperbarui otomatis
 * oleh server (Konsol Super Admin → Info Sistem → Data Wilayah).
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MapPin } from "lucide-react";
import { api } from "@/lib/api";
import { Combobox } from "@/components/ui/combobox";
import { Field, FormGrid } from "@/components/ui/field";
import type { Option } from "@/lib/types";

type W = { value: string; label: string };
type HasilCari = Option<string> & { kelurahan: string; kecamatan: string; kabupaten: string; provinsi: string; kecamatan_kode: string; kabupaten_kode: string; provinsi_kode: string };

function useWilayah(induk: string | null, enabled = true) {
  return useQuery({
    queryKey: ["wilayah", induk ?? "root"],
    queryFn: () => api.get<W[]>("/lookup/wilayah", induk ? { induk } : { level: 1 }),
    enabled,
    staleTime: 60 * 60_000, // data wilayah jarang berubah
  });
}

export function WilayahSelect({ value, onChange, error }: { value: string | null | undefined; onChange: (kodeKelurahan: string | null) => void; error?: string }) {
  // Pilihan tingkat atas oleh pengguna. null = belum memilih → ambil dari kode tersimpan.
  const [pilihManual, setPilih] = useState<{ prov: string; kab: string; kec: string } | null>(null);
  // Pilihan bertingkat hanya berlaku selama konsisten dengan `value`. Bila value diganti
  // dari luar (form di-reset / membuka data pasien lain), tingkat atas diturunkan ulang
  // dari kode — tanpa ini provinsi/kecamatan lama tetap tampil untuk kelurahan baru.
  const awalan = pilihManual ? pilihManual.kec || pilihManual.kab || pilihManual.prov : "";
  const pilih = pilihManual && (!value || value.startsWith(awalan)) ? pilihManual : null;

  // Mode edit: tingkat atas diturunkan dari rantai kode kelurahan yang tersimpan.
  const { data: chain } = useQuery({
    queryKey: ["wilayah-chain", value],
    queryFn: () => api.get<{ kode: string; level: number }[]>(`/lookup/wilayah/${value}/lengkap`),
    enabled: Boolean(value) && !pilih,
    staleTime: Infinity,
  });
  const dariKode = { prov: chain?.find((c) => c.level === 1)?.kode ?? "", kab: chain?.find((c) => c.level === 2)?.kode ?? "", kec: chain?.find((c) => c.level === 3)?.kode ?? "" };
  const { prov, kab, kec } = pilih ?? dariKode;
  const setProv = (v: string) => setPilih({ prov: v, kab: "", kec: "" });
  const setKab = (v: string) => setPilih({ prov, kab: v, kec: "" });
  const setKec = (v: string) => setPilih({ prov, kab, kec: v });

  const provinsi = useWilayah(null);
  const kabupaten = useWilayah(prov || null, Boolean(prov));
  const kecamatan = useWilayah(kab || null, Boolean(kab));
  const kelurahan = useWilayah(kec || null, Boolean(kec));
  const kosong = provinsi.isSuccess && provinsi.data.length === 0;

  return (
    <div className="space-y-3">
      <Field label="Cari cepat alamat" hint="Ketik nama kelurahan/desa diikuti kecamatan atau kota, mis. “sunggal medan”.">
        <Combobox<string>
          endpoint="/lookup/wilayah/cari"
          minChars={3}
          value={null}
          clearable={false}
          placeholder="Ketik kelurahan / kecamatan / kota…"
          onChange={(v, opt) => {
            if (!v || !opt) return;
            const o = opt as HasilCari;
            setPilih({ prov: o.provinsi_kode, kab: o.kabupaten_kode, kec: o.kecamatan_kode });
            onChange(v);
          }}
          renderOption={(opt) => {
            const o = opt as HasilCari;
            return (
              <span className="flex min-w-0 items-start gap-2">
                <MapPin className="mt-0.5 size-4 shrink-0 text-subtle" />
                <span className="min-w-0">
                  <span className="block truncate font-semibold text-fg">{o.kelurahan}</span>
                  <span className="block truncate text-xs text-muted">{o.kecamatan} · {o.kabupaten} · {o.provinsi}</span>
                </span>
              </span>
            );
          }}
        />
      </Field>

      {kosong && (
        <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
          Data wilayah belum dimuat di server. Super Admin dapat memuatnya dari Konsol Super Admin → Info Sistem → Data Wilayah.
        </p>
      )}

      <FormGrid cols={4}>
        <Field label="Provinsi">
          <Combobox<string>
            options={provinsi.data ?? []}
            value={prov || null}
            placeholder={provinsi.isLoading ? "Memuat…" : "Pilih provinsi"}
            onChange={(v) => { setProv(v ?? ""); onChange(null); }}
          />
        </Field>
        <Field label="Kabupaten / Kota">
          <Combobox<string>
            options={kabupaten.data ?? []}
            value={kab || null}
            disabled={!prov}
            placeholder={kabupaten.isFetching ? "Memuat…" : "Pilih kab/kota"}
            onChange={(v) => { setKab(v ?? ""); onChange(null); }}
          />
        </Field>
        <Field label="Kecamatan">
          <Combobox<string>
            options={kecamatan.data ?? []}
            value={kec || null}
            disabled={!kab}
            placeholder={kecamatan.isFetching ? "Memuat…" : "Pilih kecamatan"}
            onChange={(v) => { setKec(v ?? ""); onChange(null); }}
          />
        </Field>
        <Field label="Kelurahan / Desa" error={error}>
          <Combobox<string>
            options={kelurahan.data ?? []}
            value={value || null}
            disabled={!kec}
            invalid={!!error}
            placeholder={kelurahan.isFetching ? "Memuat…" : "Pilih kelurahan/desa"}
            onChange={(v) => onChange(v)}
          />
        </Field>
      </FormGrid>
    </div>
  );
}
