"use client";

/**
 * FORMULARIUM RUMAH SAKIT (hasil penetapan Komite/Tim Farmasi & Terapi) — dari tabel formularium_rs
 * (GET /farmasi-klinis/formularium), dikelompokkan per kelas terapi. Memuat status (formularium /
 * restriksi / non-formularium), aturan restriksi, kategori AWaRe, serta penanda LASA & high-alert.
 * Berbeda dengan /cetak/formularium yang mencetak SELURUH obat aktif di master barang.
 *   ?status=FORMULARIUM|RESTRIKSI|NON_FORMULARIUM  (kosong = semua)
 */
import { useSearchParams } from "next/navigation";
import { errorMessage } from "@/lib/api";
import { angka, tanggal } from "@/lib/format";
import { PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { AWARE, STATUS_FORMULARIUM, useFormulariumRs, type FormulariumRs, type StatusFormularium } from "./api";
import { ringkasRestriksi } from "./shared";

const GOL: Record<string, string> = { NARKOTIKA: "N", PSIKOTROPIKA: "P", KERAS: "K", BEBAS_TERBATAS: "BT", BEBAS: "B", LAINNYA: "" };
const KOLOM = ["No", "Nama generik / dagang", "Sediaan", "Gol.", "Fornas", "Status", "Restriksi / catatan", "AWaRe", "Penanda"];

export function CetakFormulariumRs() {
  const sp = useSearchParams();
  const statusQ = sp.get("status") ?? "";
  const status = (Object.keys(STATUS_FORMULARIUM) as string[]).includes(statusQ) ? (statusQ as StatusFormularium) : undefined;
  const { data, isLoading, error } = useFormulariumRs({ status });
  const settings = useAllSettings();

  const grup = new Map<string, FormulariumRs[]>();
  for (const it of data ?? []) {
    const k = it.kelas_terapi || "Lain-lain";
    if (!grup.has(k)) grup.set(k, []);
    grup.get(k)!.push(it);
  }
  const awal = new Map<string, number>();
  let jalan = 0;
  for (const [k, items] of grup) {
    awal.set(k, jalan);
    jalan += items.length;
  }
  const sk = [...new Set((data ?? []).map((d) => d.sk_nomor).filter(Boolean))];
  const berlaku = (data ?? []).map((d) => d.berlaku_mulai).filter(Boolean).sort()[0];
  const hitung = (s: StatusFormularium) => (data ?? []).filter((d) => d.status === s).length;
  const kota = settings.data?.dokumen.kota_ttd;

  return (
    <PrintDocument
      title="FORMULARIUM RUMAH SAKIT"
      subtitle={`${status ? STATUS_FORMULARIUM[status].label : "Formularium, restriksi & non-formularium"}${sk.length ? ` · SK ${sk.join(", ")}` : ""}${berlaku ? ` · berlaku ${tanggal(berlaku)}` : ""}`}
      loading={isLoading}
      error={error ? errorMessage(error) : data && !data.length ? "Belum ada obat yang ditetapkan dalam Formularium RS (Farmasi → Formularium & Keselamatan Obat)." : null}
    >
      {data && data.length > 0 && (
        <>
          <p className="mb-2 text-[9pt]">
            Jumlah: <b>{angka(data.length)}</b> obat — {angka(hitung("FORMULARIUM"))} formularium, {angka(hitung("RESTRIKSI"))} restriksi, {angka(hitung("NON_FORMULARIUM"))} non-formularium. Golongan: N narkotika, P psikotropika, K keras, BT bebas
            terbatas, B bebas. Penanda: HA = high-alert, LASA = nama/rupa mirip (ditulis tall-man). AWaRe = klasifikasi antibiotik (Permenkes 28/2021).
          </p>
          <table className="w-full border-collapse text-[8pt]">
            <thead>
              <tr className="bg-black/5" style={{ printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}>
                {KOLOM.map((h) => (
                  <th key={h} className="border border-black/50 px-1.5 py-1 text-left">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...grup.entries()].map(([kelas, items]) => (
                <Grup key={kelas} judul={kelas}>
                  {items.map((it, i) => (
                    <tr key={it.barang_id} className="avoid-break align-top">
                      <td className="border border-black/40 px-1.5 text-right">{(awal.get(kelas) ?? 0) + i + 1}</td>
                      <td className="border border-black/40 px-1.5">
                        <b>{it.nama_generik || "-"}</b>
                        <br />
                        {it.nama_tallman || it.nama}
                      </td>
                      <td className="border border-black/40 px-1.5">{[it.bentuk, it.kekuatan].filter(Boolean).join(" ") || "-"} ({it.satuan})</td>
                      <td className="border border-black/40 px-1.5 text-center font-bold">{GOL[it.golongan] ?? ""}</td>
                      <td className="border border-black/40 px-1.5 text-center">{it.is_fornas ? "✓" : ""}</td>
                      <td className="border border-black/40 px-1.5 font-semibold">{STATUS_FORMULARIUM[it.status].label}</td>
                      <td className="border border-black/40 px-1.5">{[...(it.status === "RESTRIKSI" ? ringkasRestriksi(it) : []), it.catatan].filter(Boolean).join("; ") || "-"}</td>
                      <td className="border border-black/40 px-1.5">{it.aware ? AWARE[it.aware].label : ""}</td>
                      <td className="border border-black/40 px-1.5 font-bold">{[it.high_alert ? "HA" : "", it.lasa ? "LASA" : ""].filter(Boolean).join(" ")}</td>
                    </tr>
                  ))}
                </Grup>
              ))}
            </tbody>
          </table>
          <div className="mt-6 grid grid-cols-2">
            <Signature role="Ketua Komite/Tim Farmasi & Terapi" city={kota} />
            <Signature role="Direktur" name={settings.data?.rumah_sakit.direktur || null} city={kota} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}

function Grup({ judul, children }: { judul: string; children: React.ReactNode }) {
  return (
    <>
      <tr>
        <td colSpan={KOLOM.length} className="border border-black/40 bg-black/[0.06] px-1.5 py-0.5 text-[8.5pt] font-black" style={{ printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}>
          {judul}
        </td>
      </tr>
      {children}
    </>
  );
}
