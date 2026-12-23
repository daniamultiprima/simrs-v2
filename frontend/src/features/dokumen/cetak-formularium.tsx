"use client";

/**
 * FORMULARIUM RUMAH SAKIT — daftar obat yang disepakati Komite/Tim Farmasi & Terapi
 * (Permenkes 72/2016 standar pelayanan kefarmasian di RS; acuan Fornas). Diurutkan
 * menurut nama generik; penanda Fornas, obat kronis (PRB), & golongan
 * narkotika/psikotropika/keras. Filter lewat query: ?jenis=OBAT|ALKES|BMHP&fornas=true&golongan=
 */
import { useSearchParams } from "next/navigation";
import { errorMessage } from "@/lib/api";
import { angka } from "@/lib/format";
import { PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { useFormularium } from "./api";
import { TtdKolom } from "./ttd";

const GOL: Record<string, string> = { NARKOTIKA: "N", PSIKOTROPIKA: "P", KERAS: "K", BEBAS_TERBATAS: "BT", BEBAS: "B", LAINNYA: "" };

export function CetakFormularium() {
  const sp = useSearchParams();
  const q = { jenis: sp.get("jenis") ?? "OBAT", fornas: sp.get("fornas") ?? undefined, golongan: sp.get("golongan") ?? undefined, semua: sp.get("semua") ?? undefined };
  const { data, isLoading, error } = useFormularium(q);
  const settings = useAllSettings();
  const tahun = new Date().getFullYear();
  // Kelompok per huruf awal nama generik.
  const grup = new Map<string, NonNullable<typeof data>["items"]>();
  for (const it of data?.items ?? []) {
    const h = (it.nama_generik || it.nama).trim().charAt(0).toUpperCase() || "#";
    if (!grup.has(h)) grup.set(h, []);
    grup.get(h)!.push(it);
  }
  // Nomor urut awal tiap kelompok (dihitung di luar render baris).
  const awal = new Map<string, number>();
  let jalan = 0;
  for (const [h, items] of grup) {
    awal.set(h, jalan);
    jalan += items.length;
  }

  return (
    <PrintDocument
      title={data?.sumber === "MASTER" && q.jenis === "OBAT" ? "DAFTAR OBAT (MASTER BARANG)" : `FORMULARIUM ${q.jenis === "OBAT" ? "OBAT" : q.jenis} RUMAH SAKIT`}
      subtitle={`Tahun ${tahun}${q.fornas === "true" ? " · khusus item Fornas" : ""}`}
      loading={isLoading}
      error={error ? errorMessage(error) : null}
    >
      {data && (
        <>
          {data.jenis === "OBAT" && data.sumber === "MASTER" && (
            <p className="mb-2 border border-black/60 px-2 py-1 text-[9pt] font-semibold">
              Formularium RS belum ditetapkan di menu Farmasi → Formularium RS. Daftar ini memuat SELURUH obat aktif di master barang, bukan formularium hasil penetapan Komite/Tim Farmasi & Terapi.
            </p>
          )}
          <p className="mb-2 text-[9pt]">
            Jumlah item: <b>{angka(data.total)}</b>
            {data.terpotong ? " (dibatasi 5.000 item)" : ""}. Keterangan golongan: N = narkotika, P = psikotropika, K = obat keras, BT = bebas terbatas, B = bebas. ✓F = tercantum
            Fornas, PRB = obat kronis/program rujuk balik.
            {data.sumber === "FORMULARIUM_RS" && " (R) = obat restriksi — hanya untuk indikasi/penulis resep yang ditetapkan KFT."}
          </p>
          <table className="w-full border-collapse text-[8.5pt]">
            <thead>
              <tr className="bg-black/5" style={{ printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}>
                {["No", "Nama generik", "Nama dagang", "Sediaan / kekuatan", "Satuan", "Gol.", "Fornas", "PRB", "Kode KFA"].map((h) => (
                  <th key={h} className="border border-black/50 px-1.5 py-1 text-left">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...grup.entries()].map(([huruf, items]) => (
                <FragmentGrup key={huruf} huruf={huruf}>
                  {items.map((it, i) => {
                    const no = (awal.get(huruf) ?? 0) + i + 1;
                    return (
                      <tr key={it.kode} className="avoid-break align-top">
                        <td className="border border-black/40 px-1.5 text-right">{no}</td>
                        <td className="border border-black/40 px-1.5 font-semibold">
                          {it.nama_generik || "-"}
                          {it.status_formularium === "RESTRIKSI" && <span title={it.restriksi_indikasi ?? undefined}> (R)</span>}
                        </td>
                        <td className="border border-black/40 px-1.5">{it.nama}</td>
                        <td className="border border-black/40 px-1.5">{[it.bentuk, it.kekuatan].filter(Boolean).join(" ") || "-"}</td>
                        <td className="border border-black/40 px-1.5">{it.satuan}</td>
                        <td className="border border-black/40 px-1.5 text-center font-bold">{GOL[it.golongan] ?? ""}</td>
                        <td className="border border-black/40 px-1.5 text-center">{it.is_fornas ? "✓F" : ""}</td>
                        <td className="border border-black/40 px-1.5 text-center">{it.is_kronis ? "PRB" : ""}</td>
                        <td className="border border-black/40 px-1.5 font-mono text-[7.5pt]">{it.kfa_kode ?? ""}</td>
                      </tr>
                    );
                  })}
                </FragmentGrup>
              ))}
            </tbody>
          </table>
          <div className="mt-6 grid grid-cols-2">
            <TtdKolom role="Ketua Komite/Tim Farmasi & Terapi" date={null} city={settings.data?.dokumen.kota_ttd} />
            <TtdKolom role="Direktur" name={settings.data?.rumah_sakit.direktur || null} date={null} city={settings.data?.dokumen.kota_ttd} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}

function FragmentGrup({ huruf, children }: { huruf: string; children: React.ReactNode }) {
  return (
    <>
      <tr>
        <td colSpan={9} className="border border-black/40 bg-black/[0.06] px-1.5 py-0.5 text-[9pt] font-black" style={{ printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}>
          {huruf}
        </td>
      </tr>
      {children}
    </>
  );
}
