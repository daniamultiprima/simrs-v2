"use client";

/**
 * CETAK KWITANSI (lebar 148 mm ≈ A5) — nama RS dari pengaturan, nominal + terbilang.
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { rupiah, tanggal, tanggalJam, terbilang } from "@/lib/format";
import { PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { useBagianFn, useTtd } from "@/components/print/format-dokumen";
import { METODE_LABEL, SUMBER_LABEL, type Pembayaran, type TagihanDetail } from "./api";
import { MeteraiDokumen } from "@/features/emeterai/meterai-kuitansi";

/** sisa_setelah / dibayar_sebelum: posisi SAAT pembayaran ini (bukan saat dicetak ulang). */
type KwitansiData = Pembayaran & { tagihan: TagihanDetail; sisa_setelah?: number; dibayar_sebelum?: number };

export function CetakKwitansi({ id }: { id: number }) {
  const { data, isLoading, error } = useQuery({ queryKey: ["kwitansi", id], queryFn: () => api.get<KwitansiData>(`/billing/pembayaran/${id}`) });
  const { data: settings } = useAllSettings();
  const t = data?.tagihan;
  const rs = settings?.rumah_sakit;
  // Format Dokumen: bagian opsional & blok tanda tangan kasir.
  const bagian = useBagianFn();
  const ttd = useTtd("Kasir", settings?.dokumen.kota_ttd);

  return (
    <PrintDocument title="KUITANSI" verifikasi={{ jenis: "KWITANSI", refId: id }} nomor={data?.no_kwitansi} loading={isLoading} error={error ? errorMessage(error) : null} width="148mm">
      {data && t && rs && (
        <div className="space-y-4">
          {bagian("identitas_rs") && <div className="-mt-2 mb-2 text-center text-[9pt]">
            <p className="font-bold uppercase" style={{ color: settings.dokumen.warna_kop }}>
              {rs.nama}
            </p>
            <p>{[rs.alamat, rs.kota].filter(Boolean).join(", ")}</p>
          </div>}
          {data.dibatalkan_at && <p className="rounded border-2 border-red-600 py-1 text-center font-extrabold text-red-600">DIBATALKAN — {data.alasan_batal}</p>}
          <table className="w-full text-[10pt]">
            <tbody>
              {[
                ["Telah terima dari", t.pasien_nama],
                ["No. RM / Registrasi", [t.no_rm, t.no_registrasi].filter(Boolean).join(" / ") || t.no_resep],
                ["Untuk pembayaran", `Biaya pelayanan ${t.unit_nama ?? "farmasi"} (${t.no_tagihan})`],
                ["Metode", `${METODE_LABEL[data.metode]}${data.referensi ? ` · Ref ${data.referensi}` : ""}`],
              ].map(([k, v]) => (
                <tr key={k as string} className="align-top">
                  <td className="w-36 py-1">{k}</td>
                  <td className="w-3 py-1">:</td>
                  <td className="py-1 font-semibold">{v || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {bagian("terbilang") && <div className="rounded border border-black/60 px-3 py-2">
            <p className="text-[9pt]">Terbilang:</p>
            <p className="font-semibold capitalize italic">{terbilang(data.jumlah)}</p>
          </div>}
          <div className="flex items-end justify-between gap-6">
            {bagian("rincian") ? <div className="text-[9pt]">
              {t.groups.map((g) => (
                <p key={g.sumber}>
                  {SUMBER_LABEL[g.sumber] ?? g.sumber}: {rupiah(g.subtotal)}
                </p>
              ))}
              {t.diskon > 0 && <p>Diskon: − {rupiah(t.diskon)}</p>}
              {t.ditanggung > 0 && <p>Ditanggung {t.penjamin_nama}: − {rupiah(t.ditanggung)}</p>}
              {(data.dibayar_sebelum ?? 0) > 0 && <p>Dibayar sebelumnya: − {rupiah(data.dibayar_sebelum)}</p>}
              <p className="mt-1">Sisa setelah pembayaran ini: {rupiah(data.sisa_setelah ?? t.sisa)}</p>
            </div> : <div />}
            <div className="border-y-2 border-black px-4 py-1 text-[14pt] font-extrabold tabular">{rupiah(data.jumlah)}</div>
          </div>
          {/* Bea meterai (N3-08): kuitansi di atas ambang ditandai "perlu meterai" / nomor seri bila sudah bermeterai. */}
          {!data.dibatalkan_at && <MeteraiDokumen jenis="KUITANSI" refId={id} />}
          {ttd.tampil && <div className="ml-auto w-52 text-center text-[9pt]">
            {ttd.tampilKotaTanggal && <p>
              {ttd.kota ? `${ttd.kota}, ` : ""}
              {tanggal(data.waktu)}
            </p>}
            <p>{ttd.label}</p>
            <div className="h-12" />
            <p className="font-bold underline">{(ttd.tampilNama && data.kasir_nama) || "(..............................)"}</p>
            {bagian("waktu_cetak") && <p className="mt-2 text-[8pt] text-black/60">Dicetak {tanggalJam(new Date())}</p>}
          </div>}
        </div>
      )}
    </PrintDocument>
  );
}
