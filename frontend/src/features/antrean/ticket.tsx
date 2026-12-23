/**
 * Isi tiket antrean (kertas thermal 80 mm). Dipakai anjungan & cetak ulang di loket.
 */
import { tanggalHari, jam } from "@/lib/format";
import { Barcode } from "./barcode";

export function TicketContent({
  rsNama,
  rsAlamat,
  kode,
  tujuan,
  dokter,
  waktu,
  menungguSebelum,
  prioritas,
}: {
  rsNama: string;
  rsAlamat?: string;
  kode: string;
  tujuan: string;
  dokter?: string | null;
  waktu: string;
  menungguSebelum?: number;
  prioritas?: boolean;
}) {
  return (
    <div className="w-[72mm] p-2 text-center font-sans text-black">
      <p className="text-[13px] font-extrabold uppercase leading-tight">{rsNama}</p>
      {rsAlamat && <p className="text-[10px] leading-tight">{rsAlamat}</p>}
      <div className="my-2 border-t border-dashed border-black" />
      <p className="text-[11px] font-semibold uppercase tracking-wide">Nomor Antrean</p>
      <p className="tabular text-[54px] font-black leading-none tracking-tight">{kode}</p>
      {prioritas && <p className="mt-1 inline-block rounded border border-black px-2 text-[10px] font-bold">PRIORITAS</p>}
      <p className="mt-2 text-[14px] font-bold uppercase">{tujuan}</p>
      {dokter && <p className="text-[11px]">{dokter}</p>}
      {menungguSebelum !== undefined && <p className="mt-1 text-[11px]">{menungguSebelum} antrean di depan Anda</p>}
      <div className="mt-2 flex justify-center">
        <Barcode value={kode.replace(/\s/g, "")} height={28} moduleWidth={1.2} showText={false} />
      </div>
      <p className="mt-1 text-[10px]">
        {tanggalHari(waktu)} · {jam(waktu)}
      </p>
      <div className="my-2 border-t border-dashed border-black" />
      <p className="text-[10px] leading-tight">Harap menunggu hingga nomor Anda dipanggil. Tiket berlaku hari ini.</p>
    </div>
  );
}
