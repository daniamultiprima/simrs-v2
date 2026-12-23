"use client";

/**
 * Cetak LEMBAR SERAH TERIMA DINAS (SBAR): satu pasien (/cetak/serah-terima/<id>) atau satu ruang &
 * shift (/cetak/serah-terima-ruang/<unit_id>?tanggal=&shift_id=). Hanya catatan yang sudah diserahkan.
 */
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { tanggal as fmtTanggal, tanggalJam } from "@/lib/format";
import { PatientBox, PrintDocument } from "@/components/print/print-layout";
import { STATUS_ST, type SerahTerima } from "./api";

const BAGIAN = [
  ["situation", "S — Situation"],
  ["background", "B — Background"],
  ["assessment", "A — Assessment"],
  ["recommendation", "R — Recommendation"],
] as const;

function Lembar({ st }: { st: SerahTerima }) {
  const d = st.data_otomatis;
  return (
    <div className="mb-6 break-inside-avoid-page">
      <PatientBox
        rows={[
          ["Nama pasien", d?.pasien.nama ?? "-"],
          ["No. RM", d?.pasien.no_rm ?? "-"],
          ["Ruang / bed", `${st.unit_nama}${d?.pasien.bed ? ` · ${d.pasien.bed}` : ""}`],
          ["DPJP", d?.pasien.dpjp_nama ?? "-"],
          ["Shift", `${fmtTanggal(st.tanggal)} · ${st.shift_nama}${st.shift_tujuan_nama ? ` → ${st.shift_tujuan_nama}` : ""}`],
          ["Status", STATUS_ST[st.status].label],
        ]}
      />
      <table className="w-full border-collapse text-[9.5pt]">
        <tbody>
          {BAGIAN.map(([k, label]) => (
            <tr key={k} className="break-inside-avoid align-top">
              <th className="w-[34mm] border border-black/40 bg-black/5 px-1.5 py-1 text-left">{label}</th>
              <td className="whitespace-pre-line border border-black/40 px-1.5 py-1">{st[k] || "-"}</td>
            </tr>
          ))}
          {st.catatan && (
            <tr className="align-top">
              <th className="border border-black/40 bg-black/5 px-1.5 py-1 text-left">Catatan</th>
              <td className="border border-black/40 px-1.5 py-1">{st.catatan}</td>
            </tr>
          )}
        </tbody>
      </table>
      <table className="mt-2 w-full border-collapse text-[9pt]">
        <tbody>
          <tr className="align-top">
            <td className="w-1/2 border border-black/40 px-1.5 py-1">
              <b>Yang menyerahkan</b>
              <br />
              {st.penyerah_nakes ?? st.penyerah_nama ?? "-"}
              <br />
              {st.diserahkan_at ? tanggalJam(st.diserahkan_at) : "-"}
            </td>
            <td className="border border-black/40 px-1.5 py-1">
              <b>Yang menerima</b>
              <br />
              {st.diterima_at ? (
                <>
                  {st.penerima_nakes ?? st.penerima_nama}
                  <br />
                  {tanggalJam(st.diterima_at)} · terverifikasi kata sandi akun
                  {st.catatan_penerima ? (
                    <>
                      <br />
                      Catatan: {st.catatan_penerima}
                    </>
                  ) : null}
                </>
              ) : (
                "Belum diterima"
              )}
            </td>
          </tr>
        </tbody>
      </table>
      {st.adendum?.length > 0 && (
        <div className="mt-2 text-[9pt]">
          <b>Adendum:</b>
          <ul className="list-disc pl-5">
            {st.adendum.map((a) => (
              <li key={a.id}>
                {tanggalJam(a.created_at)} — {a.penulis_nakes ?? a.penulis_nama}: {a.isi}
              </li>
            ))}
          </ul>
        </div>
      )}
      {st.hash_isi && <p className="mt-1 text-[7pt] text-black/60">Sidik isi (SHA-256): {st.hash_isi}</p>}
    </div>
  );
}

export function CetakSerahTerima({ id }: { id: number }) {
  const q = useQuery({ queryKey: ["serah-terima", "cetak", id], queryFn: () => api.get<SerahTerima>(`/serah-terima/${id}`) });
  const draf = q.data?.status === "DRAF";
  return (
    <PrintDocument title="SERAH TERIMA DINAS (SBAR)" subtitle={q.data ? `${fmtTanggal(q.data.tanggal)} · shift ${q.data.shift_nama}` : undefined} loading={q.isLoading} error={q.error ? errorMessage(q.error) : draf ? "Catatan masih draf — serahkan terlebih dahulu sebelum dicetak." : null}>
      {q.data && !draf && <Lembar st={q.data} />}
    </PrintDocument>
  );
}

type LembarRuang = {
  unit: { nama: string };
  shift: { nama: string; tanggal: string; mulai: string; selesai: string };
  dicetak_at: string;
  items: (SerahTerima | { id: number; terbatas: true; pesan: string })[];
};

export function CetakSerahTerimaRuang({ unitId }: { unitId: number }) {
  const sp = useSearchParams();
  const tanggal = sp.get("tanggal") ?? "";
  const shiftId = sp.get("shift_id") ?? "";
  const q = useQuery({
    queryKey: ["serah-terima", "cetak-ruang", unitId, tanggal, shiftId],
    queryFn: () => api.get<LembarRuang>("/serah-terima/ruang/lembar", { unit_id: unitId, tanggal, shift_id: shiftId }),
    enabled: Boolean(tanggal && shiftId),
  });
  return (
    <PrintDocument
      title="LEMBAR SERAH TERIMA DINAS RUANGAN (SBAR)"
      subtitle={q.data ? `${q.data.unit.nama} · ${fmtTanggal(q.data.shift.tanggal)} · shift ${q.data.shift.nama} (${q.data.shift.mulai.slice(11, 16)}–${q.data.shift.selesai.slice(11, 16)})` : undefined}
      loading={q.isLoading}
      error={!tanggal || !shiftId ? "Parameter tanggal & shift_id wajib" : q.error ? errorMessage(q.error) : null}
    >
      {q.data &&
        (q.data.items.length ? (
          q.data.items.map((it) => ("terbatas" in it ? <p key={it.id} className="mb-4 border border-black/40 p-2 text-[9pt]">Catatan #{it.id}: {it.pesan}</p> : <Lembar key={it.id} st={it} />))
        ) : (
          <p className="text-[10pt]">Belum ada serah terima yang diserahkan untuk ruang & shift ini.</p>
        ))}
    </PrintDocument>
  );
}
