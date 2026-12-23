"use client";

/**
 * DOKUMEN CETAK PENDAFTARAN (pengganti php/print/pasien & .../GelangPasien.php):
 *   - KartuPasienPrint  : kartu berobat ukuran KTP (86 × 54 mm) + barcode No. RM
 *   - BuktiDaftarPrint  : struk bukti pendaftaran 80 mm
 *   - GelangPrint       : gelang identitas SKP 1 (biru/merah muda + penanda merah alergi,
 *                         kuning risiko jatuh, ungu DNR)
 *   - TiketAntreanPrint : cetak ulang tiket antrean 80 mm
 * Identitas RS, logo, & warna mengikuti pengaturan branding.
 */
import { useQuery } from "@tanstack/react-query";
import { Hospital } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { jam, tanggal, tanggalJam, umur } from "@/lib/format";
import { useBranding } from "@/components/providers/branding";
import { usePasien } from "@/features/pasien/api";
import { useKunjungan, JENIS_KUNJUNGAN_LABEL } from "@/features/kunjungan/api";
import { Barcode } from "@/features/antrean/barcode";
import { QrCode } from "@/components/media/qr-code";
import { NarrowPrint } from "@/features/antrean/narrow-print";
import { useBagianFn } from "@/components/print/format-dokumen";
import { TicketContent } from "@/features/antrean/ticket";
import type { Antrean } from "@/features/antrean/api";
import { useGelang } from "@/features/dokumen/api";
import { useGelangBayi } from "@/features/kia-obstetri/api";

/** Paksa warna latar ikut tercetak (default browser membuang warna latar). */
const exact = { printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" } as const;

function Logo({ size = 28 }: { size?: number }) {
  const { branding } = useBranding();
  return branding.logo_url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={branding.logo_url} alt="" style={{ width: size, height: size }} className="rounded bg-white object-contain" />
  ) : (
    <span style={{ width: size, height: size }} className="grid place-items-center rounded bg-white/20">
      <Hospital className="size-4" />
    </span>
  );
}

// ---------------------------------------------------------------------------
export function KartuPasienPrint({ id }: { id: number }) {
  const bagian = useBagianFn(); // Format Dokumen → bagian opsional kartu
  const { rumah_sakit: rs } = useBranding();
  const { data: p, isLoading, error } = usePasien(id);
  return (
    <NarrowPrint title={`Kartu Pasien ${p?.no_rm ?? ""}`} pageSize="86mm 54mm" ready={!isLoading && Boolean(p)} error={error ? errorMessage(error) : null}>
      {p && (
        <div className="flex h-[54mm] w-[86mm] flex-col overflow-hidden rounded-[3mm] border border-black/20" style={exact}>
          <div className="flex items-center gap-2 bg-primary-700 px-3 py-1.5 text-white" style={exact}>
            <Logo />
            <div className="min-w-0 leading-tight">
              <p className="truncate text-[10px] font-extrabold uppercase">{rs.nama}</p>
              <p className="text-[7px] opacity-80">KARTU BEROBAT · {rs.telepon}</p>
            </div>
          </div>
          <div className="flex flex-1 flex-col justify-between px-3 py-2">
            <div>
              {/* Nama lengkap WAJIB utuh (identifikasi SKP 1): nama panjang turun ke 2 baris dengan huruf
                  lebih kecil, bukan dipotong "…". */}
              <p className={`line-clamp-2 font-extrabold uppercase leading-tight ${p.nama.length > 28 ? "text-[10.5px]" : "text-[13px]"}`}>{p.nama}</p>
              <p className="text-[8px]">
                {p.jenis_kelamin === "L" ? "Laki-laki" : "Perempuan"} · Lahir {tanggal(p.tanggal_lahir)}
              </p>
              <p className="mt-1 text-[8px] text-black/60">No. Rekam Medis</p>
              <p className="tabular text-[20px] font-black leading-none tracking-wider">{p.no_rm}</p>
            </div>
            <div className="flex items-end justify-between">
              {bagian("barcode") && <Barcode value={p.no_rm} height={22} moduleWidth={1.1} showText={false} />}
              {/* QR berisi No. RM — bisa dipindai kamera HP/tablet di loket & poli. */}
              {bagian("qr") && <QrCode value={p.no_rm} size={38} />}
              {bagian("pesan") && <p className="max-w-[22mm] text-right text-[6px] leading-tight text-black/60">Bawa kartu ini setiap berobat</p>}
            </div>
          </div>
        </div>
      )}
    </NarrowPrint>
  );
}

// ---------------------------------------------------------------------------
export function BuktiDaftarPrint({ id }: { id: number }) {
  const bagian = useBagianFn();
  const { rumah_sakit: rs } = useBranding();
  const { data: k, isLoading, error } = useKunjungan(id);
  const rows: [string, string | null | undefined][] = k
    ? [
        ["No. RM", k.no_rm],
        ["Nama", k.pasien_nama],
        ["Umur", umur(k.tanggal_lahir)],
        ["Layanan", JENIS_KUNJUNGAN_LABEL[k.jenis]],
        ["Poli / unit", k.unit_nama],
        ["Dokter", k.dokter_nama],
        ["Penjamin", k.penjamin_nama],
        ["No. SEP", k.no_sep],
        ["Waktu daftar", tanggalJam(k.waktu_daftar)],
      ]
    : [];
  return (
    <NarrowPrint title={`Bukti Pendaftaran ${k?.no_registrasi ?? ""}`} pageSize="80mm auto" ready={!isLoading && Boolean(k)} error={error ? errorMessage(error) : null} autoPrint>
      {k && (
        <div className="w-[72mm] p-2 text-black">
          <div className="text-center">
            <p className="text-[13px] font-extrabold uppercase leading-tight">{rs.nama}</p>
            <p className="text-[10px] leading-tight">{rs.alamat}</p>
            <div className="my-2 border-t border-dashed border-black" />
            <p className="text-[12px] font-bold uppercase">Bukti Pendaftaran</p>
            <p className="tabular text-[11px]">{k.no_registrasi}</p>
            {bagian("antrean") && k.antrean_kode && (
              <>
                <p className="mt-2 text-[10px] uppercase">Nomor antrean poli</p>
                <p className="tabular text-[40px] font-black leading-none">{k.antrean_kode}</p>
              </>
            )}
          </div>
          <table className="mt-3 w-full text-[11px]">
            <tbody>
              {rows.filter(([, v]) => v).map(([l, v]) => (
                <tr key={l} className="align-top">
                  <td className="w-[21mm] py-0.5">{l}</td>
                  {/* Titik dua di kolom sendiri → baris lanjutan nilai panjang (nama) rata kiri. */}
                  <td className="w-2 py-0.5">:</td>
                  <td className="py-0.5 font-semibold">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-2 flex justify-center">
            {bagian("barcode") && <Barcode value={k.no_registrasi} height={26} moduleWidth={1} />}
          </div>
          <div className="my-2 border-t border-dashed border-black" />
          {bagian("pesan") && (
            <p className="text-center text-[10px]">
              {k.jenis === "RJ" ? `Harap menunggu panggilan di ruang tunggu ${k.unit_nama ?? "poli"}. ` : k.jenis === "RI" ? "Simpan bukti ini untuk keperluan administrasi rawat inap. " : ""}
              Semoga lekas sembuh.
            </p>
          )}
        </div>
      )}
    </NarrowPrint>
  );
}

// ---------------------------------------------------------------------------
/**
 * GELANG IDENTITAS PASIEN (SKP 1 — identifikasi pasien, STARKES 2024):
 *   - warna dasar: BIRU = laki-laki, MERAH MUDA = perempuan
 *   - penanda tambahan (klip/strip): MERAH = alergi, KUNING = risiko jatuh (Morse ≥ 25 /
 *     Humpty Dumpty ≥ 12 dari asesmen terakhir), UNGU = DNR (formulir DNR aktif)
 *   - minimal 2 identitas: nama + tanggal lahir + No. RM (barcode Code128 & QR)
 *   - bayi (< 1 th): gelang lebih pendek (kertas GELANG_BAYI 180 × 22 mm) dengan identitas ibu:
 *     nama bayi "BY NY …", No. RM bayi, tanggal & jam lahir, jenis kelamin, BB lahir, nama & No. RM ibu
 *     (dari pasien.ibu_pasien_id / kia_kelahiran via /kia-obstetri/gelang-bayi; tanpa tautan → nama ibu kandung)
 * Ukuran media: dewasa 250 × 28 mm, bayi 180 × 22 mm (printer gelang thermal).
 */
export function GelangPrint({ id }: { id: number }) {
  const bagian = useBagianFn();
  const { rumah_sakit: rs } = useBranding();
  const { data: g, isLoading, error } = useGelang(id);
  const pria = g?.jenis_kelamin === "L";
  const bayi = Boolean(g?.bayi);
  // Data tambahan gelang bayi; gagal dimuat → gelang tetap tercetak dengan data dasar.
  const gb = useGelangBayi(id, bayi);
  const lahir = bayi ? gb.data?.bayi.waktu_lahir : null;
  const ibu = bayi ? (gb.data?.ibu ?? (g?.nama_ibu ? { nama: g.nama_ibu, no_rm: null } : null)) : null;
  const bbLahir = gb.data?.kelahiran?.berat_lahir_gram;
  const tinggi = bayi ? "22mm" : "28mm";
  const strip = (warna: string, label: string) => (
    <div className={`flex items-center justify-center text-white ${bayi ? "w-[7mm]" : "w-[9mm]"}`} style={{ background: warna, ...exact }}>
      <span className="rotate-[-90deg] whitespace-nowrap text-[7px] font-black tracking-wide">{label}</span>
    </div>
  );
  return (
    <NarrowPrint title={`Gelang ${g?.pasien_nama ?? ""}`} pageSize={bayi ? "180mm 22mm" : "250mm 28mm"} ready={!isLoading && Boolean(g) && !(bayi && gb.isLoading)} error={error ? errorMessage(error) : null}>
      {g && (
        <div className={`flex items-stretch overflow-hidden border border-black/30 ${bayi ? "w-[180mm]" : "w-[250mm]"}`} style={{ height: tinggi, ...exact }}>
          {/* Warna dasar identifikasi jenis kelamin */}
          <div className={bayi ? "w-[10mm]" : "w-[14mm]"} style={{ background: pria ? "#0ea5e9" : "#f472b6", ...exact }} />
          {g.alergi && strip("#dc2626", "ALERGI")}
          {g.risiko_jatuh && strip("#eab308", "RISIKO JATUH")}
          {g.dnr && strip("#7e22ce", "DNR")}
          <div className="flex min-w-0 flex-1 items-center gap-3 px-3">
            <div className="min-w-0 flex-1 leading-tight">
              {/* Nama lengkap wajib utuh pada gelang identitas (SKP 1) — nama panjang 2 baris, huruf mengecil. */}
              <p className={`line-clamp-2 font-black uppercase ${(g.pasien_nama?.length ?? 0) > 34 ? (bayi ? "text-[10px]" : "text-[12px]") : bayi ? "text-[12px]" : "text-[15px]"}`}>{g.pasien_nama}</p>
              <p className="text-[10px]">
                RM <b className="tabular text-[12px]">{g.no_rm}</b> · Lahir {lahir && gb.data?.bayi.jam_lahir_tercatat ? tanggalJam(lahir) : tanggal(g.tanggal_lahir)} · {pria ? "L" : "P"}
                {bayi && bbLahir ? ` · BBL ${bbLahir.toLocaleString("id-ID")} g` : ""}
                {g.golongan_darah ? ` · Gol. ${g.golongan_darah}` : ""}
              </p>
              {bayi && ibu && (
                <p className="truncate text-[9px] font-bold">
                  Ibu: {ibu.nama}
                  {ibu.no_rm ? ` · RM ibu ${ibu.no_rm}` : ""}
                </p>
              )}
              <p className="truncate text-[9px]">
                {g.no_registrasi} · {g.unit_nama}
                {g.alergi ? ` · ALERGI: ${g.alergi.replace(/^[\s;,·-]+/, "")}` : ""}
                {g.risiko_jatuh ? ` · RISIKO JATUH (${g.risiko_jatuh.skala} ${g.risiko_jatuh.skor})` : ""}
                {g.dnr ? " · DNR" : ""}
              </p>
            </div>
            {bagian("barcode") && <Barcode value={g.no_rm ?? g.no_registrasi} height={bayi ? 24 : 30} moduleWidth={bayi ? 1 : 1.2} showText={false} />}
            {/* QR No. RM untuk identifikasi cepat dengan kamera (scanner barcode tetap bisa memakai Code128). */}
            {bagian("qr") && <QrCode value={g.no_rm ?? g.no_registrasi} size={bayi ? 36 : 44} />}
            {!bayi && bagian("nama_rs") && <p className="w-[35mm] text-right text-[8px] font-bold uppercase leading-tight">{rs.nama_singkat || rs.nama}</p>}
          </div>
          <div className={`${bayi ? "w-[18mm]" : "w-[30mm]"} border-l border-dashed border-black/30`} />
        </div>
      )}
    </NarrowPrint>
  );
}

// ---------------------------------------------------------------------------
export function TiketAntreanPrint({ id }: { id: number }) {
  const { rumah_sakit: rs } = useBranding();
  const { data: a, isLoading, error } = useQuery({ queryKey: ["antrean", "detail", id], queryFn: () => api.get<Antrean>(`/antrean/${id}`) });
  const tujuan = a ? (a.jenis === "ADMISI" ? "Loket Pendaftaran" : (a.unit_nama ?? "")) : "";
  return (
    <NarrowPrint title={`Tiket ${a?.kode ?? ""}`} pageSize="80mm auto" ready={!isLoading && Boolean(a)} error={error ? errorMessage(error) : null} autoPrint>
      {a && (
        <>
          <TicketContent rsNama={rs.nama} rsAlamat={rs.alamat} kode={a.kode} tujuan={tujuan} dokter={a.dokter_nama} waktu={a.created_at} prioritas={Boolean(a.is_prioritas)} />
          <p className="pb-2 text-center text-[9px] text-black/60">Cetak ulang {jam(new Date())}</p>
        </>
      )}
    </NarrowPrint>
  );
}
