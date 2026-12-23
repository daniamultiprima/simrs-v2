"use client";

/**
 * Cetakan laporan operasi + daftar implan terpasang (GS1/UDI) + laporan anestesi + ringkasan checklist keselamatan bedah.
 */
import { errorMessage } from "@/lib/api";
import { angka, jam, tanggal, tanggalJam, umur, jenisKelamin } from "@/lib/format";
import { PrintDocument, PatientBox, Signature, useAllSettings } from "@/components/print/print-layout";
import { RichTextView } from "@/components/media/rich-text";
import { useChecklistDef, useJadwal } from "./api";
import { LABEL_SISI, useImplan } from "./implan-api";

export function CetakLaporanOperasi({ id }: { id: number }) {
  const { data: j, isLoading, error } = useJadwal(id);
  const def = useChecklistDef();
  const settings = useAllSettings();
  const implan = useImplan(id);
  const daftarImplan = implan.data?.items ?? [];
  const l = j?.laporan;

  return (
    <PrintDocument title="LAPORAN OPERASI" nomor={j?.kodebooking} loading={isLoading || def.isLoading || implan.isLoading} error={error ? errorMessage(error) : implan.error ? errorMessage(implan.error) : null}>
      {j && (
        <>
          <PatientBox
            rows={[
              ["Nama pasien", j.pasien_nama],
              ["No. RM", j.no_rm],
              ["Umur / JK", `${umur(j.tanggal_lahir)} / ${jenisKelamin(j.jenis_kelamin)}`],
              ["No. registrasi", j.no_registrasi],
              ["Tanggal operasi", tanggal(j.tanggal_operasi)],
              ["Ruang", j.ruang_nama],
              ["Operator", j.operator_nama],
              ["Anestesi", [j.anestesi_nama, l?.anestesi?.jenis ?? j.jenis_anestesi].filter(Boolean).join(" · ") || "-"],
              ["Mulai – selesai", j.mulai_at ? `${jam(j.mulai_at)} – ${jam(j.selesai_at)}` : "-"],
              ["Prioritas", j.prioritas + (j.is_sc_emergensi ? " (SC emergensi)" : "")],
            ]}
          />
          <table className="mb-4 w-full border-collapse text-[10pt]">
            <tbody>
              {[
                ["Jenis operasi", j.jenis_tindakan],
                ["Diagnosis pra operasi", l?.diagnosa_pra],
                ["Diagnosis pasca operasi", l?.diagnosa_pasca],
                ["Prosedur (ICD-9-CM)", l?.icd9_kode],
                ["Asisten", l?.asisten],
                ["Perdarahan", l?.perdarahan_ml != null ? `${angka(l.perdarahan_ml)} ml` : null],
                ["Transfusi", l?.transfusi_ml != null ? `${angka(l.transfusi_ml)} ml` : null],
                ["Komplikasi", l?.komplikasi],
                ["Implan", daftarImplan.length ? `${daftarImplan.length} jenis — lihat daftar implan` : (implan.data?.teks_lama ?? l?.implan ?? "Tidak ada")],
                ["Jaringan ke PA", l?.jaringan_pa ? `Ya — ${l.jaringan_keterangan ?? ""}` : "Tidak"],
              ].map(([k, v]) => (
                <tr key={String(k)} className="align-top">
                  <td className="w-48 border border-black/40 px-2 py-1 font-semibold">{k}</td>
                  <td className="border border-black/40 px-2 py-1">{v || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="font-bold">Uraian tindakan</p>
          <div className="mb-3 text-[10pt]">{l?.uraian_tindakan ? <RichTextView html={l.uraian_tindakan} /> : "-"}</div>
          {l?.temuan && (
            <>
              <p className="font-bold">Temuan</p>
              <div className="mb-3 text-[10pt]"><RichTextView html={l.temuan} /></div>
            </>
          )}
          {daftarImplan.length > 0 && (
            <>
              <p className="font-bold">Implan / alat terpasang</p>
              <table className="mb-3 w-full border-collapse text-[9pt]">
                <thead>
                  <tr className="text-left">
                    {["Nama implan", "GTIN", "Lot", "No. seri", "Kedaluwarsa", "Produsen", "Jml", "Lokasi / sisi"].map((h) => (
                      <th key={h} className="border border-black/40 px-1.5 py-1">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {daftarImplan.map((i) => (
                    <tr key={i.id} className="align-top">
                      <td className="border border-black/40 px-1.5 py-1">
                        {i.nama}
                        {Number(i.kedaluwarsa_saat_pasang) === 1 ? " (KEDALUWARSA saat dipasang)" : ""}
                      </td>
                      <td className="border border-black/40 px-1.5 py-1 font-mono">{i.gtin ?? "-"}</td>
                      <td className="border border-black/40 px-1.5 py-1 font-mono">{i.lot ?? "-"}</td>
                      <td className="border border-black/40 px-1.5 py-1 font-mono">{i.serial ?? "-"}</td>
                      <td className="border border-black/40 px-1.5 py-1">{i.kedaluwarsa ? tanggal(i.kedaluwarsa) : "-"}</td>
                      <td className="border border-black/40 px-1.5 py-1">{i.produsen ?? "-"}</td>
                      <td className="border border-black/40 px-1.5 py-1 text-right">{i.jumlah}</td>
                      <td className="border border-black/40 px-1.5 py-1">{[i.lokasi, i.sisi ? LABEL_SISI[i.sisi] : null].filter(Boolean).join(" · ") || "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          <p className="font-bold">Laporan anestesi</p>
          <p className="mb-3 text-[10pt]">
            ASA {l?.anestesi?.asa ?? "-"} · Obat: {l?.anestesi?.obat || "-"} · Monitoring: {l?.anestesi?.monitoring || "-"}
          </p>
          <p className="font-bold">WHO Surgical Safety Checklist</p>
          <table className="mb-2 w-full border-collapse text-[9pt]">
            <tbody>
              {(["sign_in", "time_out", "sign_out"] as const).map((f) => {
                const d = j.checklist?.[f];
                return (
                  <tr key={f}>
                    <td className="w-56 border border-black/40 px-2 py-1 font-semibold">{def.data?.[f].label}</td>
                    <td className="border border-black/40 px-2 py-1">{j.checklist_status[f] ? `Lengkap — ${d?.oleh_nama}, ${tanggalJam(d?.waktu)}` : "Belum lengkap"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <Signature role="Dokter Operator" name={j.operator_nama} date={j.selesai_at ?? j.tanggal_operasi} city={settings.data?.dokumen.kota_ttd} />
        </>
      )}
    </PrintDocument>
  );
}
