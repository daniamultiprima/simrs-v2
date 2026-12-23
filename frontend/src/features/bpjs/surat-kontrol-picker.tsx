"use client";

/**
 * Pilih SURAT KONTROL / SPRI peserta dari VClaim (rencana kontrol per No. kartu per bulan).
 * Setelah dipilih, detail surat diambil (/bpjs/surat-kontrol/:no) agar rujukan asal
 * (provPerujuk) & SEP asal ikut terisi. Dipakai di pendaftaran & form SEP.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarCheck, ChevronLeft, ChevronRight } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalSingkat } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Spinner } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { BpjsErrorState } from "./components";

type ItemKontrol = {
  noSuratKontrol: string;
  jnsPelayanan?: string;
  jnsKontrol?: string;
  namaJnsKontrol?: string;
  tglRencanaKontrol: string;
  tglTerbitKontrol?: string;
  noSepAsalKontrol?: string;
  poliTujuan?: string;
  namaPoliTujuan?: string;
  tglSEP?: string;
  kodeDokter?: string;
  namaDokter?: string;
  terbitSEP?: string;
};

type DetailKontrol = {
  noSuratKontrol: string;
  tglRencanaKontrol: string;
  jnsKontrol?: string;
  poliTujuan?: string;
  kodeDokter?: string;
  sep?: {
    noSep?: string;
    tglSep?: string;
    jnsPelayanan?: string;
    provPerujuk?: { kdProviderPerujuk?: string; nmProviderPerujuk?: string; asalRujukan?: string; noRujukan?: string; tglRujukan?: string } | null;
  } | null;
};

/** Hasil pilihan yang siap dipakai form. */
export type SuratKontrolTerpilih = {
  noSuratKontrol: string;
  tglRencanaKontrol: string;
  /** "1" SPRI, "2" surat kontrol */
  jnsKontrol: string;
  poliTujuan: string;
  kodeDokter: string;
  noSepAsal: string | null;
  tglSepAsal: string | null;
  sepAsalRawatInap: boolean;
  rujukanAsal: { asalRujukan: "1" | "2"; noRujukan: string; tglRujukan: string; ppkRujukan: string; namaPerujuk: string } | null;
};

/** Ambil detail surat kontrol & ubah ke bentuk SuratKontrolTerpilih. */
export async function detailSuratKontrol(no: string, item?: ItemKontrol): Promise<SuratKontrolTerpilih> {
  const d = await api.get<DetailKontrol>(`/bpjs/surat-kontrol/${encodeURIComponent(no)}`);
  const pr = d?.sep?.provPerujuk;
  return {
    noSuratKontrol: d?.noSuratKontrol ?? no,
    tglRencanaKontrol: d?.tglRencanaKontrol ?? item?.tglRencanaKontrol ?? "",
    jnsKontrol: String(d?.jnsKontrol ?? item?.jnsKontrol ?? "2"),
    poliTujuan: d?.poliTujuan ?? item?.poliTujuan ?? "",
    kodeDokter: String(d?.kodeDokter ?? item?.kodeDokter ?? ""),
    noSepAsal: d?.sep?.noSep ?? item?.noSepAsalKontrol ?? null,
    tglSepAsal: d?.sep?.tglSep ?? item?.tglSEP ?? null,
    sepAsalRawatInap: /inap/i.test(d?.sep?.jnsPelayanan ?? item?.jnsPelayanan ?? ""),
    rujukanAsal: pr?.noRujukan
      ? { asalRujukan: pr.asalRujukan === "2" ? "2" : "1", noRujukan: pr.noRujukan, tglRujukan: pr.tglRujukan ?? "", ppkRujukan: pr.kdProviderPerujuk ?? "", namaPerujuk: pr.nmProviderPerujuk ?? "" }
      : null,
  };
}

export function SuratKontrolPicker({ noKartu, onPilih, disabled, label = "Pilih surat kontrol" }: { noKartu?: string | null; onPilih: (s: SuratKontrolTerpilih) => void; disabled?: boolean; label?: string }) {
  const [open, setOpen] = useState(false);
  const [bulan, setBulan] = useState(() => {
    const d = new Date();
    return { m: d.getMonth() + 1, y: d.getFullYear() };
  });
  const [memuat, setMemuat] = useState<string | null>(null);
  const valid = Boolean(noKartu && /^\d{13}$/.test(noKartu));
  const { data, isFetching, error } = useQuery({
    queryKey: ["bpjs", "surat-kontrol-kartu", noKartu, bulan],
    queryFn: () => api.get<{ list?: ItemKontrol[] } | ItemKontrol[]>("/bpjs/surat-kontrol/kartu", { noka: noKartu!, bulan: bulan.m, tahun: bulan.y, filter: 2 }),
    enabled: open && valid,
    retry: false,
  });
  const list = (Array.isArray(data) ? data : data?.list) ?? [];
  const geser = (n: number) =>
    setBulan(({ m, y }) => {
      const t = new Date(y, m - 1 + n, 1);
      return { m: t.getMonth() + 1, y: t.getFullYear() };
    });

  const pilih = async (it: ItemKontrol) => {
    setMemuat(it.noSuratKontrol);
    try {
      onPilih(await detailSuratKontrol(it.noSuratKontrol, it));
      setOpen(false);
    } catch (e) {
      toastGagal(e);
    } finally {
      setMemuat(null);
    }
  };

  return (
    <>
      <Button type="button" variant="outline" size="sm" icon={<CalendarCheck />} disabled={disabled || !valid} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Modal open={open} onOpenChange={setOpen} title="Surat kontrol / SPRI peserta" description={`No. kartu ${noKartu ?? "-"} · berdasarkan tanggal rencana kontrol`} size="lg" dismissable>
        <div className="mb-4 flex items-center gap-2">
          <Button type="button" size="xs" variant="ghost" icon={<ChevronLeft />} onClick={() => geser(-1)} aria-label="Bulan sebelumnya" />
          <span className="min-w-36 text-center text-sm font-semibold">
            {new Date(bulan.y, bulan.m - 1, 1).toLocaleDateString("id-ID", { month: "long", year: "numeric" })}
          </span>
          <Button type="button" size="xs" variant="ghost" icon={<ChevronRight />} onClick={() => geser(1)} aria-label="Bulan berikutnya" />
        </div>
        {isFetching && <Spinner />}
        {error && <BpjsErrorState error={error} />}
        {!isFetching && !error && !list.length && <p className="text-sm text-muted">Tidak ada surat kontrol pada bulan ini.</p>}
        <div className="space-y-2">
          {list.map((it) => (
            <button
              type="button"
              key={it.noSuratKontrol}
              onClick={() => pilih(it)}
              disabled={Boolean(memuat)}
              className="w-full rounded-xl border border-border p-3 text-left transition-colors hover:border-primary-400 hover:bg-primary-50/50 disabled:opacity-60 dark:hover:bg-primary-900/10"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="tabular font-bold">{it.noSuratKontrol}</span>
                <Badge tone="info">{it.namaJnsKontrol ?? (it.jnsKontrol === "1" ? "SPRI" : "Surat Kontrol")}</Badge>
                {it.terbitSEP && <Badge tone={/sudah/i.test(it.terbitSEP) ? "warning" : "success"}>SEP: {it.terbitSEP}</Badge>}
                {memuat === it.noSuratKontrol && <Spinner />}
              </div>
              <p className="mt-1 text-sm">
                {tanggalSingkat(it.tglRencanaKontrol)} · <b>{it.namaPoliTujuan ?? it.poliTujuan}</b> · {it.namaDokter}
              </p>
              {it.noSepAsalKontrol && <p className="text-xs text-muted">SEP asal {it.noSepAsalKontrol} ({it.jnsPelayanan})</p>}
            </button>
          ))}
        </div>
      </Modal>
    </>
  );
}
