"use client";

/**
 * CETAK LAPORAN SHIFT KASIR — rekap uang tunai (modal, masuk, keluar, kas sistem), hitung fisik per pecahan,
 * selisih (+ no. jurnal), non-tunai per metode, setoran ke bank, daftar transaksi. Shift BUKA dicetak
 * sebagai laporan SEMENTARA (belum dihitung fisik).
 */
import { errorMessage } from "@/lib/api";
import { jam, rupiah, tanggal, tanggalJam } from "@/lib/format";
import { PrintDocument } from "@/components/print/print-layout";
import { useBagianFn } from "@/components/print/format-dokumen";
import { TtdKolom } from "@/features/dokumen/ttd";
import { METODE_LABEL, type MetodeBayar } from "./api";
import { JENIS_TRX_SHIFT, PECAHAN, useShiftDetail } from "./shift-api";

const labelMetode = (m: string | null) => (m ? (METODE_LABEL[m as MetodeBayar] ?? m) : "-");

export function CetakShift({ id }: { id: number }) {
  const { data: s, isLoading, error } = useShiftDetail(id);
  const bagian = useBagianFn();
  const r = s ? (s.ringkasan ?? s.ringkasan_live) : null;
  const sel = s?.selisih ?? null;
  return (
    <PrintDocument title="LAPORAN SHIFT KASIR" nomor={s?.no_shift} loading={isLoading} error={error ? errorMessage(error) : null}>
      {s && r && (
        <div className="space-y-4 text-[10pt]">
          {s.status === "BUKA" && <p className="rounded border-2 border-amber-600 py-1 text-center font-extrabold text-amber-700">LAPORAN SEMENTARA — SHIFT MASIH BERJALAN (BELUM DIHITUNG FISIK)</p>}
          <table className="w-full">
            <tbody>
              {(
                [
                  ["Kasir", `${s.kasir_nama}${s.loket ? ` · ${s.loket}` : ""}`],
                  ["Dibuka", tanggalJam(s.dibuka_at)],
                  ["Ditutup", s.ditutup_at ? `${tanggalJam(s.ditutup_at)}${s.ditutup_nama && s.ditutup_nama !== s.kasir_nama ? ` oleh ${s.ditutup_nama}` : ""}` : "-"],
                ] as [string, string][]
              ).map(([k, v]) => (
                <tr key={k}>
                  <td className="w-32 py-0.5">{k}</td>
                  <td className="w-3 py-0.5">:</td>
                  <td className="py-0.5 font-semibold">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="grid grid-cols-2 gap-4">
            <table className="w-full border-collapse self-start">
              <thead>
                <tr className="border-y border-black">
                  <th colSpan={2} className="py-1 text-left">Uang tunai</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="py-0.5">Modal awal</td>
                  <td className="py-0.5 text-right tabular">{rupiah(r.tunai.modal)}</td>
                </tr>
                {r.tunai.rincian
                  .filter((x) => x.jumlah)
                  .map((x) => (
                    <tr key={x.kode}>
                      <td className="py-0.5">
                        {x.arah > 0 ? "+" : "−"} {x.label} ({x.n})
                      </td>
                      <td className="py-0.5 text-right tabular">{rupiah(x.jumlah)}</td>
                    </tr>
                  ))}
                <tr className="border-t border-black font-bold">
                  <td className="py-0.5">Kas sistem</td>
                  <td className="py-0.5 text-right tabular">{rupiah(r.tunai.sistem)}</td>
                </tr>
                {s.fisik_tunai != null && (
                  <>
                    <tr className="font-bold">
                      <td className="py-0.5">Uang fisik (hitung)</td>
                      <td className="py-0.5 text-right tabular">{rupiah(s.fisik_tunai)}</td>
                    </tr>
                    <tr className={sel ? "font-bold" : ""}>
                      <td className="py-0.5">Selisih {sel ? (sel < 0 ? "(kurang)" : "(lebih)") : ""}</td>
                      <td className="py-0.5 text-right tabular">{sel ? rupiah(sel) : "Pas"}</td>
                    </tr>
                  </>
                )}
              </tbody>
            </table>
            <div className="space-y-3">
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-y border-black">
                    <th colSpan={2} className="py-1 text-left">Non-tunai</th>
                  </tr>
                </thead>
                <tbody>
                  {r.per_metode.length === 0 && (
                    <tr>
                      <td className="py-0.5 text-black/60">Tidak ada</td>
                    </tr>
                  )}
                  {r.per_metode.map((m) => (
                    <tr key={m.metode}>
                      <td className="py-0.5">
                        {labelMetode(m.metode)} ({m.n})
                      </td>
                      <td className="py-0.5 text-right tabular">{rupiah(m.jumlah)}</td>
                    </tr>
                  ))}
                  {r.pakai_deposit.n > 0 && (
                    <tr className="text-black/70">
                      <td className="py-0.5">Dibayar dari deposit ({r.pakai_deposit.n})</td>
                      <td className="py-0.5 text-right tabular">{rupiah(r.pakai_deposit.jumlah)}</td>
                    </tr>
                  )}
                </tbody>
              </table>
              {bagian("pecahan") && s.pecahan && Object.keys(s.pecahan).length > 0 && (
                <table className="w-full border-collapse text-[9pt]">
                  <thead>
                    <tr className="border-y border-black">
                      <th colSpan={3} className="py-1 text-left">Rincian hitung fisik</th>
                    </tr>
                  </thead>
                  <tbody>
                    {PECAHAN.filter((p) => s.pecahan?.[String(p)]).map((p) => (
                      <tr key={p}>
                        <td className="py-0.5 tabular">{rupiah(p)}</td>
                        <td className="py-0.5 text-right tabular">× {s.pecahan![String(p)]}</td>
                        <td className="py-0.5 text-right tabular">{rupiah(p * s.pecahan![String(p)])}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {(s.catatan_tutup || s.jurnal_selisih_no) && (
            <p className="text-[9pt]">
              {s.catatan_tutup && <>Catatan: {s.catatan_tutup}. </>}
              {s.jurnal_selisih_no && <>Selisih dijurnal: {s.jurnal_selisih_no}{s.jurnal_selisih_status === "DIBATALKAN" ? " (dibatalkan)" : ""}.</>}
            </p>
          )}
          {s.setoran_no_bukti && (
            <p className="rounded border border-black/60 px-3 py-1.5 text-[9pt]">
              Disetor <b>{rupiah(s.setoran_jumlah)}</b> ke {s.setoran_rekening} pada {tanggal(s.setoran_tanggal)} — bukti {s.setoran_no_bukti}
              {s.setoran_referensi ? `, slip ${s.setoran_referensi}` : ""}
              {s.disetor_nama ? `, oleh ${s.disetor_nama}` : ""}. Sisa di laci (modal): {rupiah((s.fisik_tunai ?? 0) - (s.setoran_jumlah ?? 0))}.
            </p>
          )}

          {bagian("transaksi") && (
            <table className="w-full border-collapse text-[8.5pt]">
              <thead>
                <tr className="border-y border-black">
                  <th className="py-0.5 text-left">Jam</th>
                  <th className="py-0.5 text-left">Jenis</th>
                  <th className="py-0.5 text-left">No.</th>
                  <th className="py-0.5 text-left">Pasien / penerima</th>
                  <th className="py-0.5 text-left">Metode</th>
                  <th className="py-0.5 text-right">Jumlah</th>
                </tr>
              </thead>
              <tbody>
                {s.transaksi.map((t) => (
                  <tr key={`${t.jenis}-${t.id}`} className="align-top">
                    <td className="py-0.5 tabular">{jam(t.waktu)}</td>
                    <td className="py-0.5">{JENIS_TRX_SHIFT[t.jenis].label}</td>
                    <td className="py-0.5 tabular">
                      {t.nomor}
                      {t.jenis === "BAYAR" && t.dibatalkan_at ? " (batal)" : ""}
                    </td>
                    <td className="py-0.5">{t.nama ?? "-"}</td>
                    <td className="py-0.5">{labelMetode(t.metode)}</td>
                    <td className="py-0.5 text-right tabular">
                      {JENIS_TRX_SHIFT[t.jenis].arah < 0 ? "− " : ""}
                      {rupiah(t.jumlah)}
                    </td>
                  </tr>
                ))}
                {s.transaksi.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-2 text-center text-black/60">
                      Tidak ada transaksi
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}

          <div className="grid grid-cols-2 gap-6 pt-2">
            <TtdKolom role="Kasir" name={s.kasir_nama} date={s.ditutup_at ?? s.dibuka_at} />
            <TtdKolom role="Supervisor Kasir" />
          </div>
          <p className="text-right text-[7.5pt] text-black/60">Dicetak {tanggalJam(new Date())}</p>
        </div>
      )}
    </PrintDocument>
  );
}
