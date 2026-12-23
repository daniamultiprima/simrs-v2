"use client";

/**
 * CETAK BERITA ACARA persediaan:
 *  - BA STOCK OPNAME: saldo buku (snapshot) vs hitung fisik per batch, nilai selisih kurang/lebih, saksi/penghitung.
 *    Lembar hitung dicetak penuh bila sesi masih berjalan (formulir hitung), hanya baris berselisih + rekap bila sudah selesai.
 *  - BA PEMUSNAHAN: barang & batch, alasan, nilai, metode/tempat/pihak ketiga, saksi (termasuk saksi eksternal Dinkes/BPOM).
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { rupiah, tanggal, tanggalJam } from "@/lib/format";
import { PrintDocument } from "@/components/print/print-layout";
import { TtdKolom } from "@/features/dokumen/ttd";
import type { DetailSesi, Saksi } from "./opname-page";
import { METODE, type DetailBa } from "./pemusnahan-page";

const angka = (n: number | string | null | undefined) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 }).format(Number(n ?? 0));
const ALASAN: Record<string, string> = { KEDALUWARSA: "Kedaluwarsa", RUSAK: "Rusak", RECALL: "Recall / ditarik", LAINNYA: "Lainnya" };

function Identitas({ rows }: { rows: [string, string | null | undefined][] }) {
  return (
    <table className="w-full">
      <tbody>
        {rows.filter(([, v]) => v).map(([k, v]) => (
          <tr key={k}><td className="w-36 py-0.5">{k}</td><td className="w-3">:</td><td className="py-0.5 font-semibold">{v}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

function KolomSaksi({ saksi, tanggalTtd }: { saksi: Saksi[]; tanggalTtd?: string }) {
  if (!saksi.length) return null;
  return (
    <div className="grid grid-cols-3 gap-2 pt-1">
      {saksi.map((s, i) => (
        <TtdKolom key={i} role={[s.jabatan || "Saksi", s.instansi].filter(Boolean).join(" — ")} name={s.nama} date={i === 0 ? tanggalTtd : undefined} />
      ))}
    </div>
  );
}

export function CetakOpname({ id }: { id: number }) {
  const { data: d, isLoading, error } = useQuery({ queryKey: ["logistik", "opname", id], queryFn: () => api.get<DetailSesi>(`/logistik/persediaan/opname/${id}`) });
  const selesai = d?.status === "DISETUJUI";
  // Sesi berjalan → formulir hitung (semua baris). Sesudahnya → BA: hanya baris berselisih.
  const baris = d ? (selesai || d.status === "DIAJUKAN" ? d.items.filter((i) => Number(i.selisih ?? 0) !== 0) : d.items) : [];
  const formulir = d ? !(selesai || d.status === "DIAJUKAN") : false;
  return (
    <PrintDocument title={formulir ? "LEMBAR HITUNG STOCK OPNAME" : "BERITA ACARA STOCK OPNAME"} nomor={d?.no_sesi} loading={isLoading} error={error ? errorMessage(error) : null}>
      {d && (
        <div className="space-y-3 text-[9.5pt]">
          {!selesai && !formulir && <p className="rounded border-2 border-black/70 py-1 text-center font-extrabold">STATUS: {d.status}{d.catatan_review ? ` — ${d.catatan_review}` : ""}</p>}
          {d.status === "BATAL" && <p className="rounded border-2 border-black/70 py-1 text-center font-extrabold">DIBATALKAN{d.catatan_review ? ` — ${d.catatan_review}` : ""}</p>}
          <Identitas rows={[
            ["Unit", d.unit_nama],
            ["Tanggal opname", tanggal(d.tanggal)],
            ["Saldo buku per", tanggalJam(d.cutoff_at)],
            ["Jenis barang", d.jenis_barang ?? "Semua"],
            ["Keterangan", d.keterangan],
          ]} />
          {!formulir && (
            <p>
              Pada tanggal {tanggal(d.tanggal)} telah dilakukan penghitungan fisik persediaan di {d.unit_nama} atas {d.rekap.jumlah_item} batch barang,
              dengan hasil {d.rekap.item_selisih ? `${d.rekap.item_selisih} batch berselisih sebagaimana rincian berikut` : "seluruh batch sesuai dengan saldo buku"}.
            </p>
          )}
          <table className="w-full border-collapse text-[8.5pt]">
            <thead>
              <tr className="border-y border-black">
                <th className="w-6 py-0.5 text-left font-semibold">No.</th><th className="pl-2 text-left font-semibold">Barang</th><th className="pl-2 text-left font-semibold">Batch / ED</th>
                <th className="pl-2 text-right font-semibold">Buku</th><th className="w-20 pl-2 text-right font-semibold">Fisik</th>
                {!formulir && <><th className="pl-2 text-right font-semibold">Selisih</th><th className="pl-2 text-right font-semibold">Harga</th><th className="w-24 pl-2 text-right font-semibold">Nilai selisih</th></>}
                {formulir && <th className="w-32 pl-2 text-left font-semibold">Catatan</th>}
              </tr>
            </thead>
            <tbody>
              {baris.map((i, n) => (
                <tr key={i.id} className="border-b border-black/20">
                  <td className="py-0.5">{n + 1}</td>
                  <td className="pl-2">{i.nama}<span className="text-black/60"> · {i.kode}{i.baru ? " · ditemukan saat hitung" : ""}</span></td>
                  <td className="whitespace-nowrap pl-2">{i.no_batch}{i.expired_at ? ` / ${tanggal(i.expired_at)}` : ""}</td>
                  <td className="whitespace-nowrap pl-2 text-right tabular">{angka(i.qty_buku)} {i.satuan}</td>
                  <td className="pl-2 text-right tabular">{formulir ? (i.qty_fisik != null ? angka(i.qty_fisik) : "") : angka(i.qty_fisik)}</td>
                  {!formulir && <>
                    <td className="pl-2 text-right tabular">{Number(i.selisih) > 0 ? "+" : ""}{angka(i.selisih)}</td>
                    <td className="whitespace-nowrap pl-2 text-right tabular">{rupiah(i.harga)}</td>
                    <td className="whitespace-nowrap pl-2 text-right tabular">{rupiah(Number(i.selisih) * Number(i.harga))}</td>
                  </>}
                  {formulir && <td className="pl-2">{i.catatan ?? ""}</td>}
                </tr>
              ))}
              {baris.length === 0 && <tr><td colSpan={8} className="py-1 text-center">Tidak ada selisih — fisik sesuai saldo buku.</td></tr>}
            </tbody>
          </table>
          {!formulir && (
            <table className="ml-auto w-1/2 text-[9pt]">
              <tbody>
                <tr><td className="py-0.5">Nilai persediaan menurut buku</td><td className="whitespace-nowrap pl-2 text-right tabular">{rupiah(d.rekap.nilai_buku)}</td></tr>
                <tr><td className="py-0.5">Nilai persediaan menurut fisik</td><td className="whitespace-nowrap pl-2 text-right tabular">{rupiah(d.rekap.nilai_fisik)}</td></tr>
                <tr><td className="py-0.5">Selisih kurang</td><td className="pl-2 text-right tabular">({rupiah(d.rekap.nilai_kurang)})</td></tr>
                <tr><td className="py-0.5">Selisih lebih</td><td className="whitespace-nowrap pl-2 text-right tabular">{rupiah(d.rekap.nilai_lebih)}</td></tr>
                <tr className="border-t border-black font-semibold"><td className="py-0.5">Selisih bersih</td><td className="whitespace-nowrap pl-2 text-right tabular">{rupiah(Number(d.rekap.nilai_lebih) - Number(d.rekap.nilai_kurang))}</td></tr>
              </tbody>
            </table>
          )}
          {!formulir && d.rekap.bergerak > 0 && <p className="text-[8pt]">Catatan: {d.rekap.bergerak} batch mengalami transaksi sesudah saldo buku dibekukan; yang diterapkan ke stok adalah selisihnya, transaksi tersebut tetap tercatat.</p>}
          <KolomSaksi saksi={d.saksi ?? []} tanggalTtd={d.tanggal} />
          <div className="grid grid-cols-3 gap-2 pt-1">
            <TtdKolom role="Dibuat oleh" name={d.dibuat_nama} />
            <TtdKolom role="Diajukan" name={d.diajukan_nama} />
            <TtdKolom role="Disetujui" name={selesai ? d.diputus_nama : null} />
          </div>
          <p className="text-right text-[7.5pt] text-black/60">Dicetak {tanggalJam(new Date())}</p>
        </div>
      )}
    </PrintDocument>
  );
}

export function CetakPemusnahan({ id }: { id: number }) {
  const { data: d, isLoading, error } = useQuery({ queryKey: ["logistik", "pemusnahan", id], queryFn: () => api.get<DetailBa>(`/logistik/persediaan/pemusnahan/${id}`) });
  return (
    <PrintDocument title="BERITA ACARA PEMUSNAHAN" subtitle="Obat / Bahan Medis Habis Pakai / Persediaan" nomor={d?.no_ba} loading={isLoading} error={error ? errorMessage(error) : null}>
      {d && (
        <div className="space-y-3 text-[9.5pt]">
          {d.status !== "DISETUJUI" && <p className="rounded border-2 border-black/70 py-1 text-center font-extrabold">STATUS: {d.status === "BATAL" ? "DIBATALKAN" : d.status}{d.catatan_review ? ` — ${d.catatan_review}` : ""}</p>}
          <p>
            Pada tanggal {tanggal(d.tanggal)}{d.tempat ? ` bertempat di ${d.tempat}` : ""}, telah dilakukan pemusnahan persediaan milik {d.unit_nama} dengan
            cara {METODE[d.metode].toLowerCase()}{d.pihak_ketiga ? ` oleh/melalui ${d.pihak_ketiga}` : ""}, disaksikan oleh pihak-pihak yang bertanda tangan di bawah ini,
            atas barang sebagai berikut:
          </p>
          <table className="w-full border-collapse text-[8.5pt]">
            <thead>
              <tr className="border-y border-black">
                <th className="w-6 py-0.5 text-left font-semibold">No.</th><th className="pl-2 text-left font-semibold">Nama barang</th><th className="pl-2 text-left font-semibold">Batch</th>
                <th className="pl-2 text-left font-semibold">ED</th><th className="pl-2 text-right font-semibold">Jumlah</th><th className="pl-2 text-left font-semibold">Alasan</th>
                <th className="pl-2 text-right font-semibold">Harga</th><th className="w-24 pl-2 text-right font-semibold">Nilai</th>
              </tr>
            </thead>
            <tbody>
              {d.items.map((i, n) => (
                <tr key={i.id} className="border-b border-black/20">
                  <td className="py-0.5">{n + 1}</td>
                  <td className="pl-2">{i.nama}<span className="text-black/60"> · {i.kode}{["NARKOTIKA", "PSIKOTROPIKA"].includes(i.golongan) ? ` · ${i.golongan.toLowerCase()}` : ""}</span></td>
                  <td className="whitespace-nowrap pl-2">{i.no_batch}</td><td className="whitespace-nowrap pl-2">{i.expired_at ? tanggal(i.expired_at) : "-"}</td>
                  <td className="whitespace-nowrap pl-2 text-right tabular">{angka(i.qty)} {i.satuan}</td>
                  <td className="pl-2">{ALASAN[i.alasan] ?? i.alasan}{i.keterangan ? ` — ${i.keterangan}` : ""}</td>
                  <td className="whitespace-nowrap pl-2 text-right tabular">{rupiah(i.harga)}</td>
                  <td className="whitespace-nowrap pl-2 text-right tabular">{rupiah(Number(i.qty) * Number(i.harga))}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-black font-semibold"><td colSpan={7} className="py-0.5">Total {d.items.length} batch</td><td className="whitespace-nowrap pl-2 text-right tabular">{rupiah(d.nilai)}</td></tr>
            </tfoot>
          </table>
          <Identitas rows={[
            ["Metode", METODE[d.metode]],
            ["Tempat", d.tempat],
            ["Pihak ketiga / PBF", d.pihak_ketiga],
            ["Keterangan", d.keterangan],
          ]} />
          {d.ada_khusus && <p className="text-[8.5pt]">Pemusnahan memuat narkotika/psikotropika dan disaksikan petugas Dinas Kesehatan kab/kota / Balai POM; berita acara ini dilaporkan sesuai ketentuan.</p>}
          <p>Demikian berita acara ini dibuat dengan sebenarnya untuk dipergunakan sebagaimana mestinya.</p>
          <KolomSaksi saksi={d.saksi ?? []} tanggalTtd={d.tanggal} />
          <div className="grid grid-cols-3 gap-2 pt-1">
            <TtdKolom role="Disusun oleh" name={d.dibuat_nama} />
            <TtdKolom role="Diajukan" name={d.diajukan_nama} />
            <TtdKolom role="Disetujui" name={d.status === "DISETUJUI" ? d.diputus_nama : null} />
          </div>
          <p className="text-right text-[7.5pt] text-black/60">Dicetak {tanggalJam(new Date())}</p>
        </div>
      )}
    </PrintDocument>
  );
}
