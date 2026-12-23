"use client";

/**
 * CETAK RESEP — format klasik "R/" sesuai standar pelayanan kefarmasian.
 */
import { errorMessage } from "@/lib/api";
import { angka, jenisKelamin, tanggal, tanggalJam, umur } from "@/lib/format";
import { PatientBox, PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { groupItems, JENIS_RESEP_LABEL, namaObat, STATUS_RESEP, useResep } from "./api";

export function CetakResep({ id }: { id: number }) {
  const { data: r, isLoading, error } = useResep(id);
  const { data: settings } = useAllSettings();

  return (
    <PrintDocument title="RESEP" verifikasi={{ jenis: "RESEP", refId: id }} nomor={r?.no_resep} loading={isLoading} error={error ? errorMessage(error) : null}>
      {r && (
        <>
          <PatientBox
            rows={[
              ["Nama pasien", r.pasien_nama],
              ["No. RM", r.no_rm ?? "-"],
              ["Umur / JK", r.tanggal_lahir ? `${umur(r.tanggal_lahir)} / ${jenisKelamin(r.jenis_kelamin)}` : "-"],
              ["Alergi", r.alergi ?? "Tidak ada"],
              ["Asal / jenis", `${r.unit_asal_nama ?? "-"} / ${JENIS_RESEP_LABEL[r.jenis]}`],
              ["Dokter", r.dokter_nama ?? "-"],
              ["Penjamin", r.penjamin_nama ?? "Umum"],
              ["Tanggal resep", tanggalJam(r.waktu_resep)],
            ]}
          />

          {/* "R/" sebaris dengan nama obat (format resep klasik) — dulu R/ di baris sendiri sehingga
              resep 15 obat memakan 3 halaman. */}
          <div className="space-y-2 pl-2">
            {groupItems(r.items ?? []).map((g) => (
              <div key={g.key} className="avoid-break flex gap-2 border-b border-dashed border-black/40 pb-1.5">
                <p className="w-8 shrink-0 font-serif text-[14pt] font-bold italic leading-none">R/</p>
                <div className="min-w-0 flex-1">
                  {g.racikan ? (
                    <>
                      {g.items.map((i) => (
                        <p key={i.id}>
                          {namaObat(i)} <span className="ml-2">{angka(i.qty, 2)} {i.satuan}</span>
                        </p>
                      ))}
                      <p className="italic">
                        m.f. {g.nama || "racikan"} dtd No. {g.jumlah ?? "-"}
                      </p>
                    </>
                  ) : (
                    <p>
                      {namaObat(g.items[0])} <span className="ml-2">No. {angka(g.items[0].qty, 2)}</span>
                    </p>
                  )}
                  <p className="font-semibold">
                    S. {g.items[0].signa}
                    {g.items[0].rute && g.items[0].rute !== "Oral" && !g.items[0].signa.toLowerCase().includes(g.items[0].rute.toLowerCase()) ? ` (${g.items[0].rute})` : ""}
                  </p>
                  {g.items[0].catatan && <p className="text-[9pt]">{g.items[0].catatan}</p>}
                </div>
              </div>
            ))}
          </div>

          {r.catatan && <p className="mt-3 text-[9.5pt]">Catatan: {r.catatan}</p>}
          <p className="mt-3 text-[9pt]">
            Status: {STATUS_RESEP[r.status].label}
            {r.apoteker_nama ? ` · Ditelaah oleh ${r.apoteker_nama}` : ""}
            {r.waktu_serah ? ` · Diserahkan ${tanggalJam(r.waktu_serah)} kepada ${r.diterima_oleh}` : ""}
          </p>

          <Signature role="Dokter Penulis Resep" name={r.dokter_nama} date={r.waktu_resep} city={settings?.dokumen.kota_ttd || settings?.rumah_sakit.kota} />
          <p className="mt-6 text-center text-[8pt] italic">Dicetak {tanggal(new Date())}</p>
        </>
      )}
    </PrintDocument>
  );
}
