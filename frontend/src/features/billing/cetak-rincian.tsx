"use client";

/**
 * CETAK RINCIAN TAGIHAN (A4) — semua item per kelompok + ringkasan.
 */
import { api, errorMessage } from "@/lib/api";
import { useQuery } from "@tanstack/react-query";
import { angka, jenisKelamin, rupiah, tanggal, tanggalJam, tanggalSingkat } from "@/lib/format";
import { PatientBox, PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { useBagianFn } from "@/components/print/format-dokumen";
import { METODE_LABEL, SUMBER_LABEL, type TagihanDetail } from "./api";

export function CetakRincian({ id }: { id: number }) {
  const { data: t, isLoading, error } = useQuery({ queryKey: ["rincian", id], queryFn: () => api.get<TagihanDetail>(`/billing/tagihan/${id}`) });
  const { data: settings } = useAllSettings();
  const bagian = useBagianFn();

  return (
    <PrintDocument title="RINCIAN BIAYA PELAYANAN" verifikasi={{ jenis: "RINCIAN_TAGIHAN", refId: id }} nomor={t?.no_tagihan} loading={isLoading} error={error ? errorMessage(error) : null}>
      {t && (
        <>
          <PatientBox
            rows={[
              ["Nama pasien", t.pasien_nama],
              ["No. RM", t.no_rm],
              ["Jenis kelamin", jenisKelamin(t.jenis_kelamin)],
              ["Tgl. lahir", tanggal(t.tanggal_lahir)],
              ["No. registrasi", t.no_registrasi ?? t.no_resep],
              ["Unit / dokter", [t.unit_nama, t.dokter_nama].filter(Boolean).join(" / ")],
              ["Tgl. masuk", tanggalJam(t.waktu_daftar)],
              ["Penjamin", `${t.penjamin_nama}${t.no_sep ? ` (SEP ${t.no_sep})` : ""}`],
            ]}
          />
          <table className="w-full border-collapse text-[9.5pt]">
            <thead>
              <tr className="border-y border-black">
                <th className="w-8 py-1 text-right">No.</th>
                <th className="py-1 pl-2 text-left">Uraian</th>
                <th className="w-[21mm] py-1 text-left">Tanggal</th>
                <th className="w-14 py-1 text-right">Qty</th>
                <th className="w-24 py-1 text-right">Harga</th>
                <th className="w-28 py-1 text-right">Jumlah</th>
              </tr>
            </thead>
            {/* Kelompok TIDAK dipaksa satu halaman (dulu "avoid-break" per kelompok → tiap kelompok
                loncat ke halaman baru, banyak ruang kosong). Cukup baris tidak terbelah & judul
                kelompok tidak yatim di dasar halaman. */}
            {t.groups.map((g) => (
              <tbody key={g.sumber}>
                <tr className="break-inside-avoid [break-after:avoid]">
                  <td colSpan={6} className="pt-2 font-bold">
                    {SUMBER_LABEL[g.sumber] ?? g.sumber}
                  </td>
                </tr>
                {g.items.map((it, i) => (
                  <tr key={it.id} className="break-inside-avoid align-top">
                    <td className="tabular py-0.5 text-right">{i + 1}.</td>
                    <td className="py-0.5 pl-2">{it.deskripsi}</td>
                    <td className="whitespace-nowrap py-0.5">{tanggalSingkat(it.waktu)}</td>
                    <td className="tabular py-0.5 text-right">{angka(it.qty, 2)}</td>
                    <td className="tabular py-0.5 text-right">{angka(it.harga)}</td>
                    <td className="tabular py-0.5 text-right">{angka(it.subtotal)}</td>
                  </tr>
                ))}
                <tr className="break-inside-avoid border-t border-black/30">
                  <td colSpan={5} className="py-0.5 text-right italic">
                    Subtotal {SUMBER_LABEL[g.sumber] ?? g.sumber}
                  </td>
                  <td className="tabular py-0.5 text-right font-semibold">{angka(g.subtotal)}</td>
                </tr>
              </tbody>
            ))}
          </table>
          {/* Ringkasan + pembayaran + tanda tangan satu blok: tanda tangan tidak yatim di halaman baru. */}
          <div className="avoid-break">
          <table className="ml-auto mt-4 w-80 text-[10pt]">
            <tbody>
              {(
                [
                  ["Total", t.total],
                  ["Diskon", t.diskon],
                  // Multi-penjamin: satu baris per penjamin (porsi tersimpan); satu penjamin: seperti semula.
                  ...(t.porsi_penjamin?.length
                    ? t.porsi_penjamin.filter((p) => p.nominal > 0).map((p) => [`Ditanggung ${p.penjamin_nama}`, p.nominal])
                    : [[`Ditanggung ${t.penjamin_nama}`, t.ditanggung]]),
                  ["Telah dibayar", t.dibayar],
                ] as [string, number][]
              ).map(([k, v]) =>
                k !== "Total" && v === 0 ? null : (
                  <tr key={k as string}>
                    <td className="py-0.5">{k}</td>
                    <td className="tabular py-0.5 text-right">{k === "Total" ? rupiah(v as number) : `− ${rupiah(v as number)}`}</td>
                  </tr>
                ),
              )}
              <tr className="border-t-2 border-black font-extrabold">
                <td className="py-1">SISA TAGIHAN</td>
                <td className="tabular py-1 text-right">{rupiah(t.sisa)}</td>
              </tr>
            </tbody>
          </table>
          {bagian("pembayaran") && t.pembayaran.filter((b) => !b.dibatalkan_at).length > 0 && (
            <p className="mt-2 text-[9pt]">
              Pembayaran:{" "}
              {t.pembayaran
                .filter((b) => !b.dibatalkan_at)
                .map((b) => `${b.no_kwitansi} (${METODE_LABEL[b.metode]}) ${rupiah(b.jumlah)}`)
                .join("; ")}
            </p>
          )}
          <Signature role="Kasir" city={settings?.dokumen.kota_ttd} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
