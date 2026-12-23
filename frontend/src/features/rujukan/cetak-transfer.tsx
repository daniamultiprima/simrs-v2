"use client";

/**
 * LEMBAR TRANSFER PASIEN ANTAR-FASKES + PERSETUJUAN RUJUKAN.
 * Diserahkan bersama Surat Rujukan: kondisi & TTV saat berangkat, stabilisasi, monitoring selama
 * transport (diisi pendamping), serah terima di faskes tujuan, dan pernyataan persetujuan dirujuk
 * (PMK 290/2008; tanpa persetujuan hanya bila gawat darurat — Pasal 4). Komunikasi pra-rujukan &
 * pendampingan nakes untuk gawat darurat: PMK 47/2018.
 */
import { errorMessage } from "@/lib/api";
import { jenisKelamin, tanggal, tanggalJam, umur } from "@/lib/format";
import { PatientBox, PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { TIPE_BPJS_LABEL, useRujukan } from "./api";

const sel = "border border-black px-1.5 py-1 align-top";

function Ttd({ peran, nama }: { peran: string; nama?: string | null }) {
  return (
    <div className="avoid-break text-center text-[10pt]">
      <p className="font-semibold">{peran}</p>
      <div className="h-14" />
      <p>{nama ? <b className="underline">{nama}</b> : "(..............................)"}</p>
    </div>
  );
}

export function CetakTransfer({ id }: { id: number }) {
  const { data: r, isLoading, error } = useRujukan(id);
  const { data: settings } = useAllSettings();
  const t = r?.ttv_dirujuk ?? null;
  const rs = settings?.rumah_sakit.nama ?? "";

  return (
    <PrintDocument title="LEMBAR TRANSFER PASIEN ANTAR FASILITAS KESEHATAN" nomor={r?.no_rujukan} loading={isLoading} error={error ? errorMessage(error) : null}>
      {r && (
        <>
          <PatientBox
            rows={[
              ["Nama", r.pasien_nama],
              ["No. RM", r.no_rm],
              ["Jenis kelamin", jenisKelamin(r.jenis_kelamin)],
              ["Tgl. lahir / umur", `${tanggal(r.tanggal_lahir)} (${umur(r.tanggal_lahir)})`],
              ["Asal pelayanan", [r.kunjungan_jenis === "IGD" ? "IGD" : r.kunjungan_jenis === "RI" ? "Rawat inap" : "Rawat jalan", r.unit_nama, r.no_registrasi].filter(Boolean).join(" · ")],
              ["Faskes tujuan", [r.faskes_nama, r.poli_tujuan].filter(Boolean).join(" · ")],
              ["Jenis rujukan", [r.tipe_bpjs ? TIPE_BPJS_LABEL[r.tipe_bpjs] : "Umum / non-BPJS", r.gawat_darurat ? "GAWAT DARURAT" : null].filter(Boolean).join(" · ")],
              ["No. rujukan BPJS", r.no_rujukan_bpjs],
              ["Waktu rujukan", tanggalJam(r.tanggal_rujukan)],
            ]}
          />

          <p className="mt-3 text-[9.5pt] font-bold uppercase tracking-wide">A. Komunikasi pra-rujukan</p>
          <p className="text-[10.5pt]">
            Faskes tujuan dihubungi: {r.kontak_tujuan_nama ?? "...................................................."}
            {r.kontak_tujuan_waktu ? ` pada ${tanggalJam(r.kontak_tujuan_waktu)}` : " pukul ............"} — menyatakan sanggup menerima.
          </p>

          <p className="mt-3 text-[9.5pt] font-bold uppercase tracking-wide">B. Kondisi saat berangkat</p>
          <table className="w-full border-collapse text-[10pt]">
            <tbody>
              <tr>
                <td className={sel}>Diagnosis</td>
                <td className={sel} colSpan={3}>{r.diagnosa_kode ? `${r.diagnosa_kode} ${r.diagnosa_nama ?? ""}` : r.diagnosa_teks}</td>
              </tr>
              <tr>
                <td className={sel}>Status</td>
                <td className={sel}>{r.kondisi_stabil === null || r.kondisi_stabil === undefined ? "☐ Stabil  ☐ Tidak stabil" : r.kondisi_stabil ? "☑ Stabil" : "☑ Tidak stabil"}</td>
                <td className={sel}>Kesadaran / GCS</td>
                <td className={sel}>{[t?.kesadaran, t?.gcs ? `GCS ${t.gcs}` : null].filter(Boolean).join(" · ") || ""}</td>
              </tr>
              <tr>
                <td className={sel}>TD / Nadi</td>
                <td className={sel}>{t?.sistolik ? `${t.sistolik}/${t.diastolik ?? "-"} mmHg` : "...... mmHg"} · {t?.nadi ?? "...."} x/mnt</td>
                <td className={sel}>RR / Suhu / SpO₂</td>
                <td className={sel}>{t?.respirasi ?? "...."} x/mnt · {t?.suhu ?? "...."} °C · {t?.spo2 ?? "...."}%</td>
              </tr>
              <tr>
                <td className={sel}>Kondisi & alat terpasang</td>
                <td className={`${sel} whitespace-pre-wrap`} colSpan={3}>{r.kondisi_saat_dirujuk}</td>
              </tr>
              <tr>
                <td className={sel}>Tindakan stabilisasi</td>
                <td className={`${sel} whitespace-pre-wrap`} colSpan={3}>{r.tindakan_stabilisasi}</td>
              </tr>
              <tr>
                <td className={sel}>Terapi diberikan</td>
                <td className={`${sel} whitespace-pre-wrap`} colSpan={3}>{r.terapi}</td>
              </tr>
              <tr>
                <td className={sel}>Transport / pendamping</td>
                <td className={sel} colSpan={3}>{[r.transportasi, r.pendamping].filter(Boolean).join(" · ")}</td>
              </tr>
            </tbody>
          </table>

          <p className="mt-3 text-[9.5pt] font-bold uppercase tracking-wide">C. Monitoring selama transport (diisi pendamping)</p>
          <table className="w-full border-collapse text-center text-[10pt]">
            <thead>
              <tr>{["Jam", "TD", "Nadi", "RR", "SpO₂", "Kesadaran", "Tindakan / obat"].map((h) => <th key={h} className={sel}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {[0, 1, 2, 3].map((i) => (
                <tr key={i} className="h-7">{[0, 1, 2, 3, 4, 5, 6].map((j) => <td key={j} className={sel} />)}</tr>
              ))}
            </tbody>
          </table>

          <p className="mt-3 text-[9.5pt] font-bold uppercase tracking-wide">D. Serah terima di faskes tujuan</p>
          <p className="text-[10.5pt]">Diterima tanggal/jam: ............................ Kondisi saat tiba: ☐ Stabil ☐ Memburuk ☐ Meninggal dalam perjalanan</p>
          <div className="mt-2 grid grid-cols-3 gap-4">
            <Ttd peran={`Dokter perujuk (${rs})`} nama={r.dokter_nama} />
            <Ttd peran="Petugas pendamping" nama={r.pendamping} />
            <Ttd peran={`Petugas penerima (${r.faskes_nama})`} />
          </div>

          <div className="avoid-break mt-5 border-t border-black pt-3">
            <p className="text-[9.5pt] font-bold uppercase tracking-wide">E. Persetujuan rujukan</p>
            {r.persetujuan === "DARURAT" ? (
              <p className="text-[10.5pt]">
                Pasien dirujuk <b>tanpa persetujuan</b> karena kondisi gawat darurat untuk menyelamatkan jiwa / mencegah kecacatan (Permenkes 290/2008 Pasal 4). Persetujuan keluarga dimintakan segera setelah memungkinkan.
              </p>
            ) : (
              <>
                <p className="text-[10.5pt]">
                  Saya yang bertanda tangan di bawah ini, {r.persetujuan_nama ? <b>{r.persetujuan_nama}</b> : "............................................"} ({r.persetujuan_hubungan ?? "hubungan: ................"}), telah mendapat penjelasan dari dokter mengenai alasan rujukan, kondisi pasien, risiko selama perjalanan, serta faskes tujuan, dan dengan ini <b>MENYETUJUI</b> pasien di atas dirujuk ke {r.faskes_nama}.
                </p>
                <div className="mt-2 grid grid-cols-3 gap-4">
                  <Ttd peran="Yang menyetujui" nama={r.persetujuan_nama} />
                  <Ttd peran="Saksi" />
                  <Ttd peran="Dokter yang menjelaskan" nama={r.dokter_nama} />
                </div>
              </>
            )}
          </div>
        </>
      )}
    </PrintDocument>
  );
}
