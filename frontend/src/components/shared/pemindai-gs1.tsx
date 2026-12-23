"use client";

/**
 * PEMINDAI BARCODE GS1 / UDI (obat, alkes, implan) — scanner keyboard-wedge (USB/Bluetooth).
 *
 *   <PemindaiGs1 label="Pindai kemasan" onHasil={(h) => isi(h)} />
 *
 * - Arahkan kursor ke kolom lalu pindai; scanner mengetik isi barcode + Enter → diurai.
 * - Pemisah FNC1/GS: scanner keyboard-wedge biasanya mengetiknya sebagai Ctrl+] — ditangkap di sini
 *   dan ditampilkan sebagai "␝"; karakter GS (0x1D) yang ditempel juga ditampilkan "␝". Ke server &
 *   ke `onHasil` dikirim kembali sebagai 0x1D. Pengganti lain yang diterima pengurai: ~ ^ | {GS}.
 * - Pratinjau instan diurai di browser (lib/standar/gs1 — logika SAMA dengan server); bila
 *   `cariBarang`, server (sumber kebenaran) mengurai ulang & mencocokkan barang master lewat GTIN
 *   (atau kode barang internal bila bukan GS1) — POST /gs1/urai.
 * - Kedaluwarsa dibandingkan dengan `tanggalAcuan` (bawaan hari ini) → peringatan merah.
 * Keputusan akhir (tolak kedaluwarsa, cocok obat) tetap dilakukan endpoint penyimpan.
 */
import { useState, type KeyboardEvent } from "react";
import { CheckCircle2, ScanLine, TriangleAlert } from "lucide-react";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { tanggal as fmtTanggal, toInputDate } from "@/lib/format";
import { sudahKedaluwarsa, uraiGs1, type HasilGs1 } from "@/lib/standar/gs1";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

export type BarangGs1 = {
  id: number;
  kode: string;
  nama: string;
  nama_generik: string | null;
  kekuatan: string | null;
  jenis: string;
  satuan: string;
  gtin: string | null;
  kfa_kode: string | null;
  high_alert: number;
  aktif: number;
};

export type HasilPindai = {
  /** Teks hasil pindai apa adanya (pemisah GS sebagai 0x1D). */
  mentah: string;
  hasil: HasilGs1;
  barang: BarangGs1 | null;
  cocok_lewat: "GTIN" | "KODE" | null;
  /** Kedaluwarsa pada `tanggalAcuan`. */
  kedaluwarsa: boolean;
};

const GS = "\u001d";
const TAMPIL_GS = "␝";
/** Nilai tampilan (␝) → nilai kirim (0x1D). */
export const keMentahGs1 = (s: string) => s.replace(/␝/g, GS);
const keTampil = (s: string) => s.replace(/\u001d/g, TAMPIL_GS);

const LABEL_JENIS: Record<HasilGs1["jenis"], string> = { GS1: "GS1", GTIN: "GTIN/EAN", DIGITAL_LINK: "GS1 Digital Link", BUKAN_GS1: "Kode internal", KOSONG: "-" };

export function PemindaiGs1({
  label = "Pindai barcode",
  hint,
  error,
  placeholder = "Arahkan kursor ke sini lalu pindai barcode kemasan",
  value,
  onChange,
  onHasil,
  cariBarang = true,
  kosongkanSetelahPindai = false,
  tanggalAcuan,
  disabled,
  autoFocus,
  className,
}: {
  label?: string;
  hint?: string;
  error?: string;
  placeholder?: string;
  /** Mode terkendali (nilai mentah, GS sebagai 0x1D). Tanpa `value` → kolom dikelola sendiri. */
  value?: string;
  onChange?: (mentah: string) => void;
  onHasil?: (h: HasilPindai) => void;
  cariBarang?: boolean;
  kosongkanSetelahPindai?: boolean;
  tanggalAcuan?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  className?: string;
}) {
  const [lokal, setLokal] = useState("");
  const [pratinjau, setPratinjau] = useState<HasilPindai | null>(null);
  const [memuat, setMemuat] = useState(false);
  const tampil = keTampil(value ?? lokal);
  const acuan = tanggalAcuan ?? toInputDate();

  const ubah = (teksTampil: string) => {
    const mentah = keMentahGs1(teksTampil.replace(/\u001d/g, TAMPIL_GS));
    if (value === undefined) setLokal(mentah);
    onChange?.(mentah);
    // Isi berubah → pratinjau lama tidak berlaku lagi (diurai ulang saat Enter).
    setPratinjau(null);
  };

  const proses = async () => {
    const mentah = keMentahGs1(tampil).trim();
    if (!mentah) return;
    let hasil = uraiGs1(mentah);
    let barang: BarangGs1 | null = null;
    let cocok: HasilPindai["cocok_lewat"] = null;
    setPratinjau({ mentah, hasil, barang, cocok_lewat: null, kedaluwarsa: sudahKedaluwarsa(hasil.kedaluwarsa, acuan) });
    if (cariBarang) {
      setMemuat(true);
      try {
        const r = await api.post<{ hasil: HasilGs1; barang: BarangGs1 | null; cocok_lewat: HasilPindai["cocok_lewat"] }>("/gs1/urai", { kode: mentah });
        hasil = r.hasil;
        barang = r.barang;
        cocok = r.cocok_lewat;
      } catch {
        // Tanpa izin / jaringan putus → tetap pakai hasil urai lokal (barang tidak dicocokkan).
      } finally {
        setMemuat(false);
      }
    }
    const h: HasilPindai = { mentah, hasil, barang, cocok_lewat: cocok, kedaluwarsa: sudahKedaluwarsa(hasil.kedaluwarsa, acuan) };
    setPratinjau(h);
    onHasil?.(h);
    if (kosongkanSetelahPindai) {
      if (value === undefined) setLokal("");
      onChange?.("");
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // FNC1/GS dari scanner keyboard-wedge = Ctrl+] (ASCII 29).
    if (e.ctrlKey && (e.key === "]" || e.code === "BracketRight")) {
      e.preventDefault();
      const el = e.currentTarget;
      const awal = el.selectionStart ?? el.value.length;
      const akhir = el.selectionEnd ?? el.value.length;
      ubah(`${el.value.slice(0, awal)}${TAMPIL_GS}${el.value.slice(akhir)}`);
      requestAnimationFrame(() => el.setSelectionRange(awal + 1, awal + 1));
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      void proses();
    }
  };

  const h = pratinjau?.hasil;
  return (
    <div className={cn("space-y-2", className)}>
      <Field label={label} error={error} hint={hint ?? "Scanner USB/Bluetooth: pindai lalu Enter. Ketik manual juga bisa (tekan Enter)."}>
        <Input
          value={tampil}
          onChange={(e) => ubah(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          disabled={disabled}
          autoFocus={autoFocus}
          autoComplete="off"
          spellCheck={false}
          maxLength={512}
          leading={<ScanLine />}
          trailing={memuat ? "…" : undefined}
          invalid={Boolean(error)}
          className="font-mono"
        />
      </Field>
      {h && h.jenis !== "KOSONG" && (
        <div
          className={cn(
            "rounded-xl border p-3 text-sm",
            pratinjau.kedaluwarsa || (h.gs1 && !h.valid) ? "border-danger/40 bg-danger-soft/40" : h.gs1 ? "border-success/30 bg-success-soft/30" : "border-border bg-surface-2/60",
          )}
          aria-live="polite"
        >
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <Badge tone={h.gs1 ? (h.valid ? "success" : "danger") : "neutral"}>{LABEL_JENIS[h.jenis]}</Badge>
            {pratinjau.barang ? (
              <span className="flex items-center gap-1 font-semibold">
                <CheckCircle2 className="size-4 text-success" /> {pratinjau.barang.nama}
                {pratinjau.barang.kekuatan ? ` ${pratinjau.barang.kekuatan}` : ""}
                <span className="font-normal text-muted">({pratinjau.barang.kode})</span>
              </span>
            ) : cariBarang && !memuat && h.gs1 && h.gtin ? (
              <span className="text-muted">GTIN belum terdaftar di master barang</span>
            ) : null}
          </div>
          {h.gs1 && (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
              <div><dt className="text-xs text-muted">GTIN</dt><dd className="font-mono">{h.gtin ?? "-"}</dd></div>
              <div><dt className="text-xs text-muted">Lot / batch</dt><dd className="font-mono">{h.batch ?? "-"}</dd></div>
              <div>
                <dt className="text-xs text-muted">Kedaluwarsa</dt>
                <dd className={cn("font-semibold", pratinjau.kedaluwarsa && "text-danger")}>{h.kedaluwarsa ? fmtTanggal(h.kedaluwarsa) : "-"}</dd>
              </div>
              <div><dt className="text-xs text-muted">No. seri</dt><dd className="font-mono">{h.serial ?? "-"}</dd></div>
            </dl>
          )}
          {pratinjau.kedaluwarsa && (
            <p className="mt-2 flex items-center gap-1 font-bold text-danger"><TriangleAlert className="size-4" /> KEDALUWARSA — jangan digunakan.</p>
          )}
          {h.galat.filter((g) => g.kode !== "BUKAN_GS1").map((g, i) => (
            <p key={i} className="mt-1 text-danger">{g.pesan}</p>
          ))}
          {h.peringatan.map((p, i) => (
            <p key={`p${i}`} className="mt-1 text-warning">{p}</p>
          ))}
        </div>
      )}
    </div>
  );
}
