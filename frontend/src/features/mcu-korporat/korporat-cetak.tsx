"use client";

/**
 * CETAK DARI PORTAL MCU KORPORAT (HR) — sertifikat kelaikan kerja, hasil rinci (bila karyawan setuju),
 * dan rincian tagihan. Data dari API korporat (sesi HR), BUKAN dari API petugas: kop RS diambil dari
 * /saya (identitas RS publik). Isi sertifikat mengikuti cetak MCU petugas (features/mcu/cetak-mcu.tsx);
 * hasil rinci hanya bila server mengirim `rinci` (persetujuan karyawan berlaku).
 */
import type { ReactNode } from "react";
import { Printer } from "lucide-react";
import { ApiError, errorMessage } from "@/lib/api";
import { jenisKelamin, rupiah, tanggal } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { ErrorState, Spinner } from "@/components/ui/feedback";
import { KESIMPULAN, useKorporatQuery, type PesertaDetailHr, type Saya, type TagihanDetail } from "./korporat-api";

const LABEL_POS: Record<string, string> = { anamnesis: "Anamnesis", fisik: "Pemeriksaan fisik", visus: "Visus & buta warna", audiometri: "Audiometri", spirometri: "Spirometri" };

function Lembar({ judul, nomor, saya, loading, error, children }: { judul: string; nomor?: string; saya?: Saya; loading: boolean; error: unknown; children?: ReactNode }) {
  if (loading) return <Spinner className="min-h-dvh" />;
  if (error || !saya) {
    const pesan = error instanceof ApiError && error.status === 401 ? "Sesi portal korporat berakhir. Masuk kembali di /portal/korporat lalu cetak ulang." : errorMessage(error ?? new Error("Data tidak tersedia"));
    return (
      <div className="mx-auto max-w-md p-6">
        <ErrorState message={pesan} />
      </div>
    );
  }
  const rs = saya.rs;
  return (
    <div className="min-h-dvh bg-surface-2 py-6 print:bg-white print:py-0">
      <div className="mx-auto mb-4 flex max-w-[210mm] justify-end px-4 print:hidden">
        <Button icon={<Printer />} onClick={() => window.print()}>
          Cetak / Simpan PDF
        </Button>
      </div>
      <article className="mx-auto max-w-[210mm] bg-white p-[15mm] text-[10.5pt] text-black shadow print:max-w-none print:p-0 print:shadow-none">
        <header className="mb-5 flex items-center gap-4 border-b-[3px] pb-3" style={{ borderColor: rs.warna_kop ?? "#0e7c86" }}>
          {rs.logo_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={rs.logo_url} alt="" className="h-16 w-16 object-contain" />
          )}
          <div className="flex-1 text-center leading-tight">
            <p className="text-[15pt] font-extrabold uppercase" style={{ color: rs.warna_kop ?? undefined }}>
              {rs.nama}
            </p>
            <p className="text-[9pt]">{[rs.alamat, rs.kota].filter(Boolean).join(", ")}</p>
            <p className="text-[9pt]">{[rs.telepon && `Telp. ${rs.telepon}`, rs.email].filter(Boolean).join(" · ")}</p>
          </div>
        </header>
        <h1 className="text-center text-[13pt] font-bold underline">{judul}</h1>
        {nomor && <p className="mb-4 text-center text-[9.5pt]">No. {nomor}</p>}
        {children}
        <p className="mt-8 border-t border-black/30 pt-1 text-[8pt] text-black/60">
          Dicetak dari Portal MCU Korporat oleh {saya.nama} ({saya.perusahaan}) pada {tanggal(new Date())}. Dokumen bersifat rahasia — gunakan hanya untuk keperluan kesehatan kerja.
        </p>
      </article>
    </div>
  );
}

function Identitas({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <table className="mb-4 w-full text-[10pt]">
      <tbody>
        {rows.map(([k, v]) => (
          <tr key={k} className="align-top">
            <td className="w-44 py-0.5">{k}</td>
            <td className="w-3">:</td>
            <td className="py-0.5 font-semibold">{v || "-"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function TandaTangan({ saya, dokter, waktu }: { saya: Saya; dokter: string | null; waktu: string | null }) {
  return (
    <div className="mt-8 flex justify-end">
      <div className="w-64 text-center">
        <p>{[saya.rs.kota_ttd, tanggal(waktu)].filter(Boolean).join(", ")}</p>
        <p>Dokter Pemeriksa</p>
        <div className="h-16" />
        <p className="font-semibold underline">{dokter ?? "(............................)"}</p>
      </div>
    </div>
  );
}

export function CetakPesertaKorporat({ id, mode }: { id: number; mode: "sertifikat" | "hasil" }) {
  const saya = useKorporatQuery<Saya>(["saya"], "/saya");
  const d = useKorporatQuery<PesertaDetailHr>(["peserta", id], `/peserta/${id}`);
  const m = d.data;
  const belum = m && (m.status !== "SELESAI" || !m.kesimpulan) ? new Error("Kesimpulan MCU belum dibuat — dokumen belum bisa dicetak") : null;
  const tanpaIzin = m && mode === "hasil" && !m.rinci ? new Error("Karyawan belum menyetujui pembagian hasil rinci — hanya sertifikat kelaikan yang dapat dicetak") : null;
  const k = m?.kesimpulan ? KESIMPULAN[m.kesimpulan] : null;
  return (
    <Lembar
      judul={mode === "sertifikat" ? "SURAT KETERANGAN HASIL MEDICAL CHECK UP" : "LAPORAN HASIL MEDICAL CHECK UP"}
      nomor={m?.no_mcu}
      saya={saya.data}
      loading={saya.isLoading || d.isLoading}
      error={saya.error ?? d.error ?? belum ?? tanpaIzin}
    >
      {m && k && saya.data && (
        <>
          <Identitas
            rows={[
              ["Nama", m.nama],
              ["Jenis kelamin", jenisKelamin(m.jenis_kelamin)],
              ["Tanggal lahir", tanggal(m.tanggal_lahir)],
              ["Perusahaan", m.perusahaan],
              ["NIP / bagian / jabatan", [m.nip_karyawan, m.bagian, m.jabatan].filter(Boolean).join(" / ")],
              ["Paket MCU", m.paket_nama],
              ["Tanggal pemeriksaan", tanggal(m.tanggal)],
            ]}
          />
          {mode === "sertifikat" ? (
            <section className="my-6 space-y-4 text-[11pt] leading-relaxed">
              <p>
                Yang bertanda tangan di bawah ini menerangkan bahwa nama tersebut di atas telah menjalani pemeriksaan kesehatan (<i>Medical Check Up</i>) paket <b>{m.paket_nama}</b> pada
                tanggal <b>{tanggal(m.tanggal)}</b>, dan berdasarkan hasil pemeriksaan dinyatakan:
              </p>
              <p className="border-2 border-black py-3 text-center text-[15pt] font-extrabold tracking-wide">{k.cetak}</p>
              {/* Catatan & saran dokter hanya bila karyawan menyetujui hasil rinci. */}
              {m.rinci?.catatan_kesimpulan && <p className="whitespace-pre-wrap"><b>Catatan:</b> {m.rinci.catatan_kesimpulan}</p>}
              {m.rinci?.saran && <p className="whitespace-pre-wrap"><b>Saran:</b> {m.rinci.saran}</p>}
              <p>Surat keterangan ini dibuat untuk dipergunakan sebagaimana mestinya dan berlaku sesuai ketentuan perusahaan.</p>
            </section>
          ) : (
            m.rinci && (
              <>
                {Object.entries(m.rinci.pos).map(([pos, isi]) => {
                  const baris = Object.entries(isi ?? {}).filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && !v.length));
                  if (!baris.length) return null;
                  return (
                    <section key={pos} className="mb-3">
                      <p className="mb-1 border-b border-black font-bold uppercase">{LABEL_POS[pos] ?? pos}</p>
                      <table className="w-full text-[9.5pt]">
                        <tbody>
                          {baris.map(([kunci, v]) => (
                            <tr key={kunci} className="break-inside-avoid align-top">
                              <td className="w-48 py-0.5 capitalize">{kunci.replace(/_/g, " ")}</td>
                              <td className="w-3">:</td>
                              <td>{Array.isArray(v) ? v.join(", ") : String(v)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </section>
                  );
                })}
                {m.rinci.penunjang.length > 0 && (
                  <section className="mb-3">
                    <p className="mb-1 border-b border-black font-bold uppercase">Pemeriksaan penunjang</p>
                    <ul className="list-disc pl-5 text-[9.5pt]">
                      {m.rinci.penunjang.map((o) => (
                        <li key={o.no_order}>
                          {o.ringkasan ?? o.jenis} ({o.no_order}){o.jumlah_abnormal > 0 ? ` — ${o.jumlah_abnormal} nilai di luar rujukan` : ""}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                <section className="mb-3 border border-black p-2">
                  <p>
                    <b>KESIMPULAN:</b> {k.cetak}
                  </p>
                  {m.rinci.catatan_kesimpulan && <p className="mt-1 whitespace-pre-wrap"><b>Catatan:</b> {m.rinci.catatan_kesimpulan}</p>}
                  {m.rinci.saran && <p className="mt-1 whitespace-pre-wrap"><b>Saran:</b> {m.rinci.saran}</p>}
                </section>
              </>
            )
          )}
          <TandaTangan saya={saya.data} dokter={m.dokter_nama} waktu={m.disimpulkan_at} />
        </>
      )}
    </Lembar>
  );
}

export function CetakTagihanKorporat({ id }: { id: number }) {
  const saya = useKorporatQuery<Saya>(["saya"], "/saya");
  const d = useKorporatQuery<TagihanDetail>(["tagihan", id], `/tagihan/${id}`);
  const t = d.data;
  return (
    <Lembar judul="RINCIAN TAGIHAN MEDICAL CHECK UP" nomor={t?.no_invoice} saya={saya.data} loading={saya.isLoading || d.isLoading} error={saya.error ?? d.error}>
      {t && (
        <>
          <Identitas
            rows={[
              ["Perusahaan", t.perusahaan],
              ["Periode", `${tanggal(t.periode_dari)} – ${tanggal(t.periode_sampai)}`],
              ["Jatuh tempo", tanggal(t.jatuh_tempo)],
            ]}
          />
          <table className="w-full border-collapse text-[9.5pt]">
            <thead>
              <tr className="bg-black/5">
                <th className="border border-black/40 px-1.5 py-0.5 text-left">No. MCU</th>
                <th className="border border-black/40 px-1.5 py-0.5 text-left">Tanggal</th>
                <th className="border border-black/40 px-1.5 py-0.5 text-left">Karyawan</th>
                <th className="border border-black/40 px-1.5 py-0.5 text-left">Paket</th>
                <th className="border border-black/40 px-1.5 py-0.5 text-right">Nominal</th>
              </tr>
            </thead>
            <tbody>
              {t.item_mcu.map((x) => (
                <tr key={x.no_tagihan} className="break-inside-avoid">
                  <td className="border border-black/40 px-1.5 py-0.5 font-mono">{x.no_mcu}</td>
                  <td className="border border-black/40 px-1.5 py-0.5">{tanggal(x.tanggal)}</td>
                  <td className="border border-black/40 px-1.5 py-0.5">{x.nama}{x.nip_karyawan ? ` (${x.nip_karyawan})` : ""}</td>
                  <td className="border border-black/40 px-1.5 py-0.5">{x.paket_nama}</td>
                  <td className="border border-black/40 px-1.5 py-0.5 text-right">{rupiah(x.nominal)}</td>
                </tr>
              ))}
              {t.lainnya.jumlah > 0 && (
                <tr>
                  <td colSpan={4} className="border border-black/40 px-1.5 py-0.5">Layanan lain yang ditanggung perusahaan ({t.lainnya.jumlah} tagihan — rincian pada invoice resmi)</td>
                  <td className="border border-black/40 px-1.5 py-0.5 text-right">{rupiah(t.lainnya.nominal)}</td>
                </tr>
              )}
              <tr className="font-bold">
                <td colSpan={4} className="border border-black/40 px-1.5 py-0.5 text-right">Total</td>
                <td className="border border-black/40 px-1.5 py-0.5 text-right">{rupiah(t.total)}</td>
              </tr>
              <tr>
                <td colSpan={4} className="border border-black/40 px-1.5 py-0.5 text-right">Sudah dibayar</td>
                <td className="border border-black/40 px-1.5 py-0.5 text-right">{rupiah(t.dibayar)}</td>
              </tr>
              <tr className="font-bold">
                <td colSpan={4} className="border border-black/40 px-1.5 py-0.5 text-right">Sisa tagihan</td>
                <td className="border border-black/40 px-1.5 py-0.5 text-right">{rupiah(t.sisa)}</td>
              </tr>
            </tbody>
          </table>
          <p className="mt-3 text-[9pt]">Rincian ini bukan pengganti invoice resmi bertanda tangan yang dikirim rumah sakit.</p>
        </>
      )}
    </Lembar>
  );
}
