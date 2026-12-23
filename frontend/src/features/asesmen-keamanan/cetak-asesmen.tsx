"use client";

/** Cetak LAPORAN SELF SECURITY ASSESSMENT (bukti kredensialing FKRTL 2026; OWASP ASVS 4.0.3 L2). */
import { errorMessage } from "@/lib/api";
import { angka, tanggal, tanggalJam } from "@/lib/format";
import { PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { LABEL_SUMBER, STATUS_ASESMEN, STATUS_BUTIR, STATUS_TEMUAN, TINGKAT_TEMUAN, useAsesmen, type HasilButir } from "./api";

const th = "border border-black/50 px-1.5 py-1 text-left align-top font-semibold";
const td = "border border-black/50 px-1.5 py-1 align-top";

export function CetakAsesmen({ id }: { id: number }) {
  const { data: a, isLoading, error } = useAsesmen(id);
  const settings = useAllSettings();
  const kota = settings.data?.dokumen.kota_ttd;
  const grup = new Map<string, HasilButir[]>();
  for (const h of a?.hasil ?? []) grup.set(h.bab, [...(grup.get(h.bab) ?? []), h]);
  const skor = a ? (a.status === "SELESAI" ? a.skor : a.rekap.skor_sementara) : null;
  return (
    <PrintDocument title="LAPORAN SELF SECURITY ASSESSMENT SIMRS" subtitle={a ? `${a.judul} · ${a.periode}` : undefined} nomor={a?.no_asesmen} loading={isLoading} error={error ? errorMessage(error) : null}>
      {a && (
        <>
          {a.status !== "SELESAI" && <p className="mb-3 border-2 border-black p-1.5 text-center font-bold">{a.status === "BATAL" ? "DIBATALKAN" : "DRAF — ASESMEN BELUM SELESAI"}</p>}
          <table className="mb-3 w-full text-[10pt]">
            <tbody>
              {[
                ["Rumah sakit", settings.data?.rumah_sakit.nama ?? "-"],
                ["Acuan", `${LABEL_SUMBER.ASVS} 4.0.3 & kriteria kredensialing FKRTL 2026`],
                ["Penanggung jawab", a.penanggung_jawab ?? "-"],
                ["Dibuka / selesai", `${tanggal(a.created_at)} / ${a.selesai_at ? tanggal(a.selesai_at) : "-"}`],
                ["Status", STATUS_ASESMEN[a.status]?.label ?? a.status],
                ["Skor kepatuhan", skor != null ? `${angka(skor, 2)}% (memenuhi = 1, sebagian = 0,5; tidak berlaku dikecualikan)` : "-"],
                ["Rekap butir", `${a.rekap.memenuhi} memenuhi · ${a.rekap.sebagian} sebagian · ${a.rekap.tidak} tidak memenuhi · ${a.rekap.tidak_berlaku} tidak berlaku · ${a.rekap.belum} belum dinilai`],
              ].map(([k, v]) => (
                <tr key={k} className="align-top"><td className="w-40 py-0.5">{k}</td><td className="w-3">:</td><td className="py-0.5 font-semibold">{v}</td></tr>
              ))}
            </tbody>
          </table>
          {a.ringkasan && (<><p className="font-bold">Ringkasan</p><p className="mb-3 whitespace-pre-wrap">{a.ringkasan}</p></>)}
          {[...grup.entries()].map(([bab, items]) => (
            <div key={bab} className="mb-3">
              <p className="mb-1 font-bold">{bab}</p>
              <table className="w-full border-collapse text-[8.5pt]">
                <thead><tr>{["Kode", "Butir", "Status", "Bukti / catatan"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                <tbody>
                  {items.map((h) => (
                    <tr key={h.id} className="avoid-break">
                      <td className={`${td} w-16 font-mono`}>{h.kode}</td>
                      <td className={td}>{h.judul}</td>
                      <td className={`${td} w-24`}>{STATUS_BUTIR[h.status]?.label}</td>
                      <td className={td}>{[h.bukti, h.catatan].filter(Boolean).join(" — ") || "-"}{h.jumlah_bukti ? ` (${h.jumlah_bukti} lampiran)` : ""}{h.dinilai_at ? <span className="block text-[7.5pt]">{h.penilai_nama ?? "-"}, {tanggalJam(h.dinilai_at)}</span> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          {a.temuan.length > 0 && (
            <div className="avoid-break mb-3">
              <p className="mb-1 font-bold">Temuan & rencana perbaikan</p>
              <table className="w-full border-collapse text-[8.5pt]">
                <thead><tr>{["No.", "Temuan", "Tingkat", "Status", "Target"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                <tbody>
                  {a.temuan.map((t) => (
                    <tr key={t.id}><td className={td}>{t.no_temuan}</td><td className={td}>{t.judul}</td><td className={td}>{TINGKAT_TEMUAN[t.tingkat]?.label}</td><td className={td}>{STATUS_TEMUAN[t.status]?.label}</td><td className={td}>{tanggal(t.target_selesai)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="grid grid-cols-2 gap-6">
            <Signature role="Penanggung Jawab Asesmen" name={a.penanggung_jawab} date={a.selesai_at} city={kota} />
            <Signature role="Direktur" name={settings.data?.rumah_sakit.direktur ?? null} date={a.selesai_at} city={kota} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
