"use client";

/**
 * Cetakan dokumen persetujuan + QR verifikasi keaslian (/verifikasi/consent/<token>).
 * Teks yang dicetak adalah salinan final saat ditandatangani (isi_snapshot).
 */
import { errorMessage } from "@/lib/api";
import { tanggal, tanggalJam, umur, jenisKelamin } from "@/lib/format";
import { PrintDocument, PatientBox, useAllSettings } from "@/components/print/print-layout";
import { QrCode } from "@/components/media/qr-code";
import { JENIS_LABEL, useConsent } from "./api";
import { usePasien } from "@/features/pasien/api";
import { useOrigin } from "./use-origin";

function Ttd({ label, nama, url }: { label: string; nama?: string | null; url?: string | null }) {
  return (
    <div className="avoid-break text-center text-[10pt]">
      <p className="font-semibold">{label}</p>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={`Tanda tangan ${label}`} className="mx-auto h-16 object-contain" />
      ) : (
        <div className="h-16" />
      )}
      <p className="font-bold underline">{nama || "(..............................)"}</p>
    </div>
  );
}

export function CetakConsent({ id }: { id: number }) {
  const { data: c, isLoading, error } = useConsent(id);
  const { data: p } = usePasien(c?.pasien_id);
  const settings = useAllSettings();
  const origin = useOrigin();

  return (
    <PrintDocument
      title={c ? JENIS_LABEL[c.jenis].toUpperCase() : "PERSETUJUAN"}
      subtitle={c?.judul}
      loading={isLoading || !p}
      error={error ? errorMessage(error) : c?.status === "DRAFT" ? "Dokumen belum ditandatangani" : null}
    >
      {c && p && (
        <>
          {c.status === "DIBATALKAN" && <p className="mb-3 border-2 border-red-600 p-2 text-center font-bold text-red-700">DOKUMEN DIBATALKAN — {c.alasan_batal}</p>}
          <PatientBox
            rows={[
              ["Nama pasien", p.nama],
              ["No. RM", p.no_rm],
              ["Tanggal lahir / umur", `${tanggal(p.tanggal_lahir)} / ${umur(p.tanggal_lahir)}`],
              ["Jenis kelamin", jenisKelamin(p.jenis_kelamin)],
              ["No. registrasi", c.no_registrasi ?? "-"],
              ["Dokter", c.dokter_nama ?? "-"],
            ]}
          />
          {c.jenis !== "GENERAL" && Object.keys(c.data ?? {}).length > 0 && (
            <table className="mb-4 w-full border-collapse text-[10pt]">
              <tbody>
                {(c.template_fields ?? []).filter((f) => c.data[f.key]).map((f) => (
                  <tr key={f.key} className="align-top">
                    <td className="w-48 border border-black/40 px-2 py-1 font-semibold">{f.label}</td>
                    <td className="whitespace-pre-wrap border border-black/40 px-2 py-1">{c.data[f.key]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="whitespace-pre-wrap text-justify text-[10.5pt] leading-relaxed">{c.isi_snapshot}</p>
          <p className="mt-4 text-[10pt]">
            Ditandatangani oleh <b>{c.penanda_tangan_nama}</b> ({c.penanda_tangan_hubungan}) pada {tanggalJam(c.ditandatangani_at)}
            {settings.data?.dokumen.kota_ttd ? ` di ${settings.data.dokumen.kota_ttd}` : ""}.
          </p>
          <div className="mt-6 grid grid-cols-2 gap-8">
            <Ttd label={c.penanda_tangan_hubungan === "Diri sendiri" ? "Pasien" : "Wali / keluarga"} nama={c.penanda_tangan_nama} url={c.ttd.pasien} />
            {c.jenis !== "GENERAL" && <Ttd label="Dokter yang memberi penjelasan" nama={c.dokter_nama} url={c.ttd.dokter} />}
            {c.saksi1_nama && <Ttd label="Saksi 1" nama={c.saksi1_nama} url={c.ttd.saksi1} />}
            {c.saksi2_nama && <Ttd label="Saksi 2" nama={c.saksi2_nama} url={c.ttd.saksi2} />}
          </div>
          {origin && settings.data?.dokumen.tampilkan_qr !== false && (
            <div className="avoid-break mt-8 flex items-center gap-3 border-t border-black/30 pt-3 text-[8pt]">
              <QrCode value={`${origin}/verifikasi/consent/${c.token}`} size={72} />
              <p>
                Pindai QR untuk memverifikasi keaslian dokumen ini.
                <br />
                Dokumen elektronik — tanda tangan tersimpan di rekam medis elektronik.
              </p>
            </div>
          )}
        </>
      )}
    </PrintDocument>
  );
}
