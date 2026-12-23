"use client";

/**
 * LEMBAR CHECKLIST KESELAMATAN OPERASI (WHO Surgical Safety Checklist — adaptasi Indonesia)
 * Tiga fase berdampingan seperti formulir WHO: SIGN IN (sebelum induksi) · TIME OUT
 * (sebelum insisi) · SIGN OUT (sebelum pasien keluar kamar operasi), lengkap dengan
 * petugas & waktu pengisian tiap fase dan tanda tangan tim. Standar: STARKES 2024 (SKP 4
 * — kepastian tepat lokasi, tepat prosedur, tepat pasien operasi).
 */
import { errorMessage } from "@/lib/api";
import { jenisKelamin, tanggal, tanggalJam, umur } from "@/lib/format";
import { PatientBox, PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { TtdKolom } from "./ttd";
import { useChecklistDef, useJadwal } from "@/features/kamar-operasi/api";

const FASE = [
  ["sign_in", "SIGN IN", "Sebelum induksi anestesi", "Perawat + dokter anestesi"],
  ["time_out", "TIME OUT", "Sebelum insisi kulit", "Perawat + dokter anestesi + operator"],
  ["sign_out", "SIGN OUT", "Sebelum pasien keluar kamar operasi", "Perawat + dokter anestesi + operator"],
] as const;

export function CetakChecklistOperasi({ id }: { id: number }) {
  const { data: j, isLoading, error } = useJadwal(id);
  const def = useChecklistDef();
  const settings = useAllSettings();
  const kota = settings.data?.dokumen.kota_ttd;

  return (
    <PrintDocument
      title="CHECKLIST KESELAMATAN OPERASI"
      subtitle="WHO Surgical Safety Checklist"
      nomor={j?.kodebooking}
      loading={isLoading || def.isLoading}
      error={error ? errorMessage(error) : def.error ? errorMessage(def.error) : null}
    >
      {j && def.data && (
        <>
          <PatientBox
            rows={[
              ["Nama pasien", j.pasien_nama],
              ["No. RM", j.no_rm],
              ["Tgl. lahir / umur", `${tanggal(j.tanggal_lahir)} / ${umur(j.tanggal_lahir)}`],
              ["Jenis kelamin", jenisKelamin(j.jenis_kelamin)],
              ["Tanggal operasi", tanggal(j.tanggal_operasi)],
              ["Ruang", j.ruang_nama],
              ["Tindakan", j.jenis_tindakan],
              ["Operator", j.operator_nama],
            ]}
          />
          {/* 8 pt & baris rapat: checklist 3 fase + tanda tangan tim muat satu lembar A4. */}
          <div className="grid grid-cols-3 gap-2 text-[8pt] leading-snug">
            {FASE.map(([f, judul, kapan, oleh]) => {
              const d = j.checklist?.[f];
              const lengkap = j.checklist_status?.[f];
              return (
                <section key={f} className="avoid-break flex flex-col rounded border border-black/60">
                  <header className="border-b border-black/60 bg-black/5 px-2 py-1 text-center" style={{ printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}>
                    <p className="text-[10pt] font-extrabold">{judul}</p>
                    <p className="text-[7.5pt]">{kapan}</p>
                    <p className="text-[7pt] italic">({oleh})</p>
                  </header>
                  <ul className="flex-1 space-y-0.5 px-2 py-1">
                    {def.data[f].items.map((it) => {
                      const v = d?.items?.[it.key];
                      return (
                        <li key={it.key} className="flex gap-1.5 leading-tight">
                          <span className="mt-[1px] inline-grid size-3 shrink-0 place-items-center border border-black text-[7pt] font-bold leading-none">{v ? "✓" : ""}</span>
                          <span>
                            {it.label}
                            {!it.wajib && <span className="italic text-black/60"> (bila relevan)</span>}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  {d?.catatan && <p className="border-t border-black/30 px-2 py-1 italic">Catatan: {d.catatan}</p>}
                  <footer className="border-t border-black/60 px-2 py-1">
                    <p>
                      Status: <b>{lengkap ? "LENGKAP" : d ? "BELUM LENGKAP" : "BELUM DIISI"}</b>
                    </p>
                    <p>Oleh: {d?.oleh_nama ?? "...................."}</p>
                    <p>Waktu: {d?.waktu ? tanggalJam(d.waktu) : "...................."}</p>
                  </footer>
                </section>
              );
            })}
          </div>
          <p className="mt-2 text-[7.5pt] italic">
            Checklist ini tidak dimaksudkan menyeluruh. Penambahan & modifikasi disesuaikan dengan praktik lokal (WHO, 2009). Seluruh butir wajib dikonfirmasi lisan oleh tim.
          </p>
          {/* Kota & tanggal cukup sekali (kolom kanan); blok ttd ringkas agar muat satu halaman A4 bersama checklist. */}
          <div className="avoid-break mt-3 grid grid-cols-3">
            <TtdKolom role="Perawat Sirkuler" city={kota} />
            <TtdKolom role="Dokter Anestesi" name={j.anestesi_nama} city={kota} />
            <TtdKolom role="Dokter Operator" name={j.operator_nama} date={j.tanggal_operasi} city={kota} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
