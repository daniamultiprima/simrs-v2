"use client";

/**
 * CETAK CHECKLIST PERSIAPAN PRA-OPERASI & SERAH TERIMA (ruangan → kamar operasi) — /cetak/pra-operasi/<jadwalId>
 * Format dokumen "pra-operasi" (registri backend config/dokumen/25-klinis-kritis.js).
 */
import { errorMessage } from "@/lib/api";
import { jenisKelamin, tanggal, tanggalJam, umur } from "@/lib/format";
import { PrintDocument, PatientBox, Signature, useAllSettings } from "@/components/print/print-layout";
import { STATUS_PRA_OP, useJadwal, usePraOperasi, usePraOperasiDef } from "./api";

export function CetakPraOperasi({ id }: { id: number }) {
  const j = useJadwal(id);
  const p = usePraOperasi(id);
  const def = usePraOperasiDef();
  const settings = useAllSettings();
  const d = p.data?.data;
  const ot = p.data?.otomatis;
  const err = j.error ?? p.error ?? def.error;

  return (
    <PrintDocument
      title="CHECKLIST PERSIAPAN PRA-OPERASI & SERAH TERIMA"
      nomor={j.data?.kodebooking}
      loading={j.isLoading || p.isLoading || def.isLoading}
      error={err ? errorMessage(err) : null}
    >
      {j.data && p.data && (
        <>
          <PatientBox
            rows={[
              ["Nama pasien", j.data.pasien_nama],
              ["No. RM", j.data.no_rm],
              ["Umur / JK", `${umur(j.data.tanggal_lahir)} / ${jenisKelamin(j.data.jenis_kelamin)}`],
              ["No. registrasi", j.data.no_registrasi],
              ["Rencana operasi", j.data.jenis_tindakan],
              ["Jadwal", `${tanggal(j.data.tanggal_operasi)} ${j.data.jam_mulai?.slice(0, 5) ?? ""} · ${j.data.ruang_nama}`],
              ["Operator", j.data.operator_nama],
              ["Alergi", ot?.alergi || "Tidak ada"],
            ]}
          />
          <table className="mb-3 w-full border-collapse text-[9.5pt]">
            <thead>
              <tr>
                <th className="w-8 border border-black/40 px-1 py-1">No</th>
                <th className="border border-black/40 px-2 py-1 text-left">Butir persiapan</th>
                <th className="w-16 border border-black/40 px-1 py-1">Ya</th>
                <th className="w-16 border border-black/40 px-1 py-1">Tidak</th>
              </tr>
            </thead>
            <tbody>
              {(def.data ?? []).map((i, n) => (
                <tr key={i.key}>
                  <td className="border border-black/40 px-1 py-0.5 text-center">{n + 1}</td>
                  <td className="border border-black/40 px-2 py-0.5">
                    {i.label}
                    {i.wajib ? " *" : ""}
                  </td>
                  <td className="border border-black/40 px-1 py-0.5 text-center">{d?.items?.[i.key] ? "✓" : ""}</td>
                  <td className="border border-black/40 px-1 py-0.5 text-center">{d && !d.items?.[i.key] ? "✓" : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <table className="mb-3 w-full border-collapse text-[9.5pt]">
            <tbody>
              {[
                ["Status", STATUS_PRA_OP[p.data.status].label],
                ["Mulai puasa", d?.puasa_mulai ? tanggalJam(d.puasa_mulai) : "-"],
                [
                  "TTV terakhir",
                  ot?.ttv_terakhir
                    ? `${tanggalJam(ot.ttv_terakhir.waktu)} · TD ${ot.ttv_terakhir.sistolik ?? "-"}/${ot.ttv_terakhir.diastolik ?? "-"} mmHg · N ${ot.ttv_terakhir.nadi ?? "-"} · RR ${ot.ttv_terakhir.respirasi ?? "-"} · S ${ot.ttv_terakhir.suhu ?? "-"} °C · SpO₂ ${ot.ttv_terakhir.spo2 ?? "-"}%`
                    : "-",
                ],
                ["Persetujuan", ot?.consent.length ? ot.consent.map((c) => `${c.jenis} (${c.ditandatangani_at ? "ditandatangani" : c.status.toLowerCase()})`).join(", ") : "-"],
                ["Permintaan darah", ot?.darah.length ? ot.darah.map((x) => `${x.no_permintaan} ${x.jumlah_kantong} kantong (${x.status.toLowerCase()})`).join(", ") : "-"],
                ["Catatan ruangan", d?.catatan],
                ["Disiapkan", d?.disiapkan ? `${d.disiapkan.oleh_nama} · ${tanggalJam(d.disiapkan.waktu)}` : "-"],
                ["Diterima kamar operasi", d?.diterima ? `${d.diterima.oleh_nama} · ${tanggalJam(d.diterima.waktu)}${d.diterima.catatan ? ` · ${d.diterima.catatan}` : ""}` : "-"],
              ].map(([k, v]) => (
                <tr key={String(k)} className="align-top">
                  <td className="w-48 border border-black/40 px-2 py-0.5 font-semibold">{k}</td>
                  <td className="border border-black/40 px-2 py-0.5">{v || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[8.5pt]">* Butir wajib. Checklist ini melengkapi WHO Surgical Safety Checklist (Sign In, Time Out, Sign Out) di kamar operasi.</p>
          <div className="grid grid-cols-2 gap-8 [&>div]:mx-auto">
            <Signature role="Perawat Ruangan (Penyerah)" name={d?.disiapkan?.oleh_nama ?? null} date={d?.disiapkan?.waktu ?? null} city={settings.data?.dokumen.kota_ttd} />
            <Signature role="Perawat Kamar Operasi (Penerima)" name={d?.diterima?.oleh_nama ?? null} date={d?.diterima?.waktu ?? null} city={settings.data?.dokumen.kota_ttd} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
