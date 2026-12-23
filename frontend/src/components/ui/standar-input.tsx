"use client";

/**
 * INPUT BERSTANDAR — masker & normalisasi sesuai docs/STANDAR-DATA.md.
 * Semua komponen TERKENDALI (value/onChange) → pakai <Controller> di react-hook-form.
 *
 *   NikInput        16 digit, tampil "3201 0101 0180 0001", nilai = digit saja
 *   NoBpjsInput     13 digit, tampil "0001 2345 6789 0"
 *   NpwpInput       16 digit (15 digit lama diterima), tampil "0012 3456 7890 1000"
 *   TeleponInput    ketik bebas, dirapikan "0812-3456-7890" saat keluar kolom (disimpan E.164 oleh server)
 *   RtRwInput       dipadatkan 3 digit "005" saat keluar kolom
 *   KodePosInput    5 digit
 *   UangInput       "Rp 1.250.000" (pemisah ribuan otomatis), nilai = angka
 *   AngkaInput      jumlah/persen format Indonesia ("1.500", "12,5"), nilai = angka
 *   TanggalInput    DD/MM/YYYY (seragam di semua browser) + tombol kalender, nilai = "YYYY-MM-DD"
 *   NegaraCombobox  ISO 3166-1 (nama Indonesia), nilai = alpha-2
 *   BahasaInput     beberapa bahasa (BCP 47), nilai = nama dipisah koma
 *   NikInfo         uraian NIK + PERINGATAN (tidak memblokir) bila tidak cocok tgl lahir/JK/wilayah
 */
import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CalendarDays, CheckCircle2, X } from "lucide-react";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useDebounce } from "@/hooks/use-debounce";
import {
  BAHASA,
  KODE_PROVINSI,
  bulatRupiah,
  NEGARA,
  cariBahasa,
  cekNikKonsisten,
  formatAngkaRupiah,
  formatTanggal,
  formatTelepon,
  hanyaDigit,
  normalKodePos,
  normalRtRw,
  normalTanggal,
  parseNik,
  parseRupiah,
  validTanggal,
} from "@/lib/standar";
import { Input, inputBase } from "./input";
import { Combobox } from "./combobox";
import { useFieldControl } from "./field-context";

type Dasar = { id?: string; invalid?: boolean; disabled?: boolean; readOnly?: boolean; placeholder?: string; className?: string; autoFocus?: boolean; name?: string; "aria-label"?: string };

/** Kelompokkan digit: ("3201010101800001", [4,4,4,4]) → "3201 0101 0180 0001". */
function kelompok(d: string, pola: number[], pemisah = " ") {
  const out: string[] = [];
  let i = 0;
  for (const n of pola) {
    if (i >= d.length) break;
    out.push(d.slice(i, i + n));
    i += n;
  }
  if (i < d.length) out.push(d.slice(i));
  return out.join(pemisah);
}

/** Posisi kursor setelah `n` digit di teks terformat. */
function posisiSetelahDigit(teks: string, n: number) {
  if (n <= 0) return 0;
  let c = 0;
  for (let i = 0; i < teks.length; i++) {
    if (/\d/.test(teks[i])) c++;
    if (c === n) return i + 1;
  }
  return teks.length;
}

/**
 * Input angka bermasker (digit dikelompokkan), nilai = digit saja.
 * TANPA atribut maxLength: browser memotong teks tempelan SEBELUM pemisah dibuang (mis. "NIK: 3201 0101 …"
 * kehilangan digit akhir). Panjang dibatasi setelah digit diambil (`maks`).
 */
function DigitInput({ value, onChange, pola, maks, ...p }: Dasar & { value?: string | null; onChange: (v: string) => void; pola: number[] | ((d: string) => number[]); maks: number }) {
  const ref = useRef<HTMLInputElement>(null);
  const d0 = hanyaDigit(value).slice(0, maks);
  const tampil = kelompok(d0, typeof pola === "function" ? pola(d0) : pola);
  return (
    <Input
      ref={ref}
      {...p}
      inputMode="numeric"
      autoComplete="off"
      value={tampil}
      className={cn("tabular-nums tracking-wide", p.className)}
      onChange={(e) => {
        const el = e.target;
        const nSebelum = hanyaDigit(el.value.slice(0, el.selectionStart ?? el.value.length)).length;
        const d = hanyaDigit(el.value).slice(0, maks);
        onChange(d);
        requestAnimationFrame(() => {
          const t = ref.current;
          if (t && document.activeElement === t) {
            const pos = posisiSetelahDigit(t.value, nSebelum);
            t.setSelectionRange(pos, pos);
          }
        });
      }}
    />
  );
}

type Terkendali = Dasar & { value?: string | null; onChange: (v: string) => void; onBlur?: () => void };

export function NikInput(p: Terkendali) {
  return <DigitInput placeholder="16 digit sesuai KTP / KK" {...p} pola={[4, 4, 4, 4]} maks={16} />;
}

export function NoKkInput(p: Terkendali) {
  return <DigitInput placeholder="16 digit No. Kartu Keluarga" {...p} pola={[4, 4, 4, 4]} maks={16} />;
}

/**
 * No. kartu JKN 13 digit. Menyimpan sampai 16 digit agar NIK yang tertempel/terketik TIDAK diam-diam
 * terpotong menjadi 13 digit (nomor kartu yang salah tapi lolos validasi) — validasi (cekNoBpjs)
 * menolak 16 digit dengan pesan "itu NIK" dan petugas memakai Cek Kepesertaan untuk mengambil No. kartu.
 */
export function NoBpjsInput(p: Terkendali) {
  return <DigitInput placeholder="13 digit" {...p} pola={(d) => (d.length > 13 ? [4, 4, 4, 4] : [4, 4, 4, 1])} maks={16} />;
}

/** NPWP 16 digit (PMK 112/2022). 15 digit format lama tetap diterima — server menambah "0". */
export function NpwpInput(p: Terkendali) {
  return <DigitInput placeholder="16 digit (NIK untuk orang pribadi)" {...p} pola={[4, 4, 4, 4]} maks={16} />;
}

/** Telepon: ketik bebas; saat keluar kolom dirapikan ke format lokal. Nilai E.164 dari server ditampilkan lokal. */
export function TeleponInput({ value, onChange, onBlur, ...p }: Terkendali) {
  const [draf, setDraf] = useState<string | null>(null);
  const tampil = draf ?? (value ? formatTelepon(value) || value : "");
  return (
    <Input
      {...p}
      type="tel"
      inputMode="tel"
      autoComplete="tel"
      maxLength={24}
      placeholder={p.placeholder ?? "0812-3456-7890"}
      value={tampil}
      onChange={(e) => {
        const v = e.target.value.replace(/[^\d+\s()-]/g, "");
        setDraf(v);
        onChange(v);
      }}
      onBlur={() => {
        if (draf !== null) {
          const rapi = formatTelepon(draf);
          if (rapi !== draf) onChange(rapi);
        }
        setDraf(null);
        onBlur?.();
      }}
    />
  );
}

/** RT/RW: 1–3 digit, dipadatkan "005" saat keluar kolom (KMK 1423/2022). */
export function RtRwInput({ value, onChange, onBlur, ...p }: Terkendali) {
  return (
    <Input
      {...p}
      inputMode="numeric"
      placeholder={p.placeholder ?? "000"}
      className={cn("tabular-nums", p.className)}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 3))}
      onBlur={() => {
        const n = normalRtRw(value);
        if (n && n !== value) onChange(n);
        onBlur?.();
      }}
    />
  );
}

export function KodePosInput({ value, onChange, onBlur, ...p }: Terkendali) {
  return (
    <Input
      {...p}
      inputMode="numeric"
      placeholder={p.placeholder ?? "5 digit"}
      className={cn("tabular-nums", p.className)}
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 5))}
      onBlur={() => {
        const n = normalKodePos(value);
        if (n && n !== value) onChange(n);
        onBlur?.();
      }}
    />
  );
}

/**
 * Uang rupiah (ISO 4217 IDR): pemisah ribuan otomatis. `desimal` > 0 mengizinkan koma desimal
 * (mis. harga satuan obat). Nilai keluar = number, atau "" bila kosong.
 */
export function UangInput({
  value,
  onChange,
  onBlur,
  desimal = 0,
  ...p
}: Dasar & { value?: number | string | null; onChange: (v: number | "") => void; onBlur?: () => void; desimal?: number }) {
  const ref = useRef<HTMLInputElement>(null);
  const [draf, setDraf] = useState<string | null>(null);
  const tampil = draf ?? (value === "" || value === null || value === undefined ? "" : formatAngkaRupiah(value));
  return (
    <Input
      ref={ref}
      {...p}
      leading="Rp"
      inputMode={desimal ? "decimal" : "numeric"}
      className={cn("text-right tabular-nums", p.className)}
      value={tampil}
      onChange={(e) => {
        const el = e.target;
        // Koma = pemisah desimal (format Indonesia), juga untuk rupiah bulat: koma & pecahan tetap
        // tampil selama mengetik lalu nilainya DIBULATKAN ke rupiah. Sebelumnya (desimal = 0) koma
        // dibuang sehingga "500.000,50" (diketik / ditempel) menjadi Rp 50.000.050 (100× lipat).
        const maksPecahan = desimal || 2;
        let t = el.value.replace(/[^\d,]/g, "");
        {
          const [bulat, ...pecahan] = t.split(",");
          t = pecahan.length ? `${bulat},${pecahan.join("").slice(0, maksPecahan)}` : bulat;
        }
        const kiriKursor = el.value.slice(0, el.selectionStart ?? el.value.length);
        const nSebelum = hanyaDigit(kiriKursor).length;
        const kursorSetelahKoma = kiriKursor.includes(",");
        const [bulat, pecahan] = t.split(",");
        const teksRibuan = bulat ? formatAngkaRupiah(Number(bulat)) : "";
        const baru = pecahan !== undefined ? `${teksRibuan || "0"},${pecahan}` : teksRibuan;
        setDraf(baru);
        // "1.500.000," (koma baru diketik) belum berpecahan → nilai tetap 1.500.000, BUKAN kosong
        // (dulu nilai sementara "" membuat plafon tersimpan "tanpa batas" bila langsung disimpan).
        const n = parseRupiah(baru.replace(/,$/, ""));
        onChange(baru === "" || n === null ? "" : bulatRupiah(n, desimal));
        requestAnimationFrame(() => {
          const r = ref.current;
          if (r && document.activeElement === r) {
            let pos = posisiSetelahDigit(r.value, nSebelum);
            // Kursor setelah koma desimal harus tetap di KANAN koma. Tanpa ini, setelah mengetik ","
            // kursor kembali ke kiri koma sehingga "1.500.000,00" diketik menjadi Rp 150.000.000.
            const koma = r.value.indexOf(",");
            if (kursorSetelahKoma && koma >= 0 && pos <= koma) pos = koma + 1;
            r.setSelectionRange(pos, pos);
          }
        });
      }}
      onPaste={(e) => {
        // Teks tempelan dari ERP/Excel ("1500000.00", "Rp 1.500.000,50") dibaca utuh dengan parseRupiah —
        // pemrosesan per-ketikan membuang titik desimal sehingga "1500000.00" menjadi Rp 150.000.000 (100×).
        const n = parseRupiah(e.clipboardData.getData("text"));
        if (n === null) return;
        e.preventDefault();
        setDraf(null);
        onChange(bulatRupiah(n, desimal));
      }}
      onBlur={() => {
        setDraf(null);
        onBlur?.();
      }}
    />
  );
}

const fmtAngka = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 4 });

/**
 * Angka umum (jumlah, persen, nilai rujukan) dengan FORMAT INDONESIA: "1.500" = seribu lima ratus,
 * "12,5" = dua belas koma lima, "1.250,5". Pengganti <input type="number">: di Chromium mengetik
 * "1.500" ke input number menghasilkan 1,5 dan "1.250,5" → 1,2505 (diam-diam salah 1000×).
 * Nilai keluar = number, "" bila kosong, atau NaN bila teks tidak valid (biar validasi pemanggil menolak).
 */
export function AngkaInput({
  value,
  onChange,
  onBlur,
  bulat = false,
  leading,
  trailing,
  ...p
}: Dasar & {
  value?: number | string | null;
  onChange: (v: number | "") => void;
  onBlur?: () => void;
  /** Hanya bilangan bulat (keyboard numerik di ponsel). */
  bulat?: boolean;
  leading?: ReactNode;
  trailing?: ReactNode;
}) {
  const [draf, setDraf] = useState<string | null>(null);
  const n = value === "" || value === null || value === undefined ? null : typeof value === "number" ? value : parseRupiah(String(value));
  const tampil = draf ?? (n === null || Number.isNaN(n) ? (typeof value === "string" ? value : "") : fmtAngka.format(n));
  return (
    <Input
      {...p}
      leading={leading}
      trailing={trailing}
      inputMode={bulat ? "numeric" : "decimal"}
      autoComplete="off"
      className={cn("tabular-nums", p.className)}
      value={tampil}
      onChange={(e) => {
        const t = e.target.value.replace(/[^\d.,-]/g, "");
        setDraf(t);
        if (t.trim() === "") return onChange("");
        const v = parseRupiah(t);
        onChange(v === null ? NaN : v);
      }}
      onBlur={() => {
        setDraf(null);
        onBlur?.();
      }}
    />
  );
}

/**
 * Tanggal seragam DD/MM/YYYY (tidak bergantung bahasa browser) + tombol kalender.
 * Nilai = "YYYY-MM-DD" (ISO 8601) bila lengkap & valid; teks sementara bila belum lengkap.
 */
export function TanggalInput({
  value,
  onChange,
  onBlur,
  min,
  max,
  ...p
}: Terkendali & { min?: string; max?: string }) {
  const [draf, setDraf] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const tampil = draf ?? (value && validTanggal(value) ? formatTanggal(value) : (value ?? ""));
  return (
    <div className="relative">
      <Input
        {...p}
        inputMode="numeric"
        autoComplete="off"
        placeholder={p.placeholder ?? "HH/BB/TTTT"}
        maxLength={10}
        className={cn("pr-10 tabular-nums", p.className)}
        value={tampil}
        onChange={(e) => {
          const d = hanyaDigit(e.target.value).slice(0, 8);
          const t = [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join("/");
          setDraf(t);
          onChange(d.length === 8 ? (normalTanggal(t) ?? t) : t);
        }}
        onBlur={() => {
          setDraf(null);
          onBlur?.();
        }}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label="Pilih dari kalender"
        disabled={p.disabled}
        onClick={() => {
          try {
            picker.current?.showPicker();
          } catch {
            picker.current?.focus();
          }
        }}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-subtle hover:text-fg disabled:opacity-50"
      >
        <CalendarDays className="size-4" />
      </button>
      <input
        ref={picker}
        type="date"
        tabIndex={-1}
        aria-hidden
        className="pointer-events-none absolute bottom-0 right-0 size-0 opacity-0"
        min={min}
        max={max}
        value={value && validTanggal(value) ? value : ""}
        onChange={(e) => {
          setDraf(null);
          onChange(e.target.value);
        }}
      />
    </div>
  );
}

const OPSI_NEGARA = [...NEGARA]
  .sort((a, b) => (a.alpha2 === "ID" ? -1 : b.alpha2 === "ID" ? 1 : a.nama.localeCompare(b.nama, "id")))
  .map((n) => ({ value: n.alpha2, label: `${n.nama} (${n.alpha2})` }));

/** Negara ISO 3166-1 (nama Indonesia). Nilai = kode alpha-2. */
export function NegaraCombobox({ value, onChange, ...p }: Dasar & { value?: string | null; onChange: (alpha2: string | null) => void }) {
  return <Combobox<string> options={OPSI_NEGARA} value={value ?? null} onChange={(v) => onChange(v)} placeholder={p.placeholder ?? "Cari negara..."} invalid={p.invalid} disabled={p.disabled} className={p.className} id={p.id} aria-label={p["aria-label"]} />;
}

/** Beberapa bahasa yang dikuasai (BCP 47). Nilai = nama dipisah koma; bahasa di luar daftar boleh diketik. */
export function BahasaInput({ value, onChange, ...p }: Dasar & { value?: string | null; onChange: (v: string) => void }) {
  const [q, setQ] = useState("");
  const [buka, setBuka] = useState(false);
  const listId = useId();
  const { invalid, ...a11y } = useFieldControl({ id: p.id, invalid: p.invalid });
  const dipilih = useMemo(
    () =>
      String(value ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    [value],
  );
  const cocok = useMemo(() => {
    const k = q.trim().toLowerCase();
    if (!k) return [];
    return BAHASA.filter((b) => !dipilih.includes(b.nama) && (b.nama.toLowerCase().includes(k) || b.kode === k)).slice(0, 8);
  }, [q, dipilih]);
  const tambah = (nama: string) => {
    const n = cariBahasa(nama)?.nama ?? nama.trim();
    if (n && !dipilih.some((x) => x.toLowerCase() === n.toLowerCase())) onChange([...dipilih, n].join(", "));
    setQ("");
  };
  return (
    <div className="relative">
      <div className={cn(inputBase, "flex min-h-10 flex-wrap items-center gap-1.5 py-1.5", invalid && "border-danger", p.disabled && "opacity-60")}>
        {dipilih.map((b) => (
          <span key={b} className="inline-flex items-center gap-1 rounded-md bg-primary-soft px-2 py-0.5 text-xs font-medium text-primary-700 dark:text-primary-300">
            {b}
            <span className="text-[10px] opacity-70">{cariBahasa(b)?.kode ?? "?"}</span>
            <button type="button" aria-label={`Hapus ${b}`} disabled={p.disabled} onClick={() => onChange(dipilih.filter((x) => x !== b).join(", "))}>
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          {...a11y}
          aria-label={p["aria-label"]}
          role="combobox"
          aria-expanded={buka && cocok.length > 0}
          aria-controls={listId}
          disabled={p.disabled}
          value={q}
          placeholder={dipilih.length ? "" : (p.placeholder ?? "Ketik bahasa, mis. Jawa")}
          className="min-w-24 flex-1 bg-transparent text-sm outline-none"
          onFocus={() => setBuka(true)}
          onBlur={() => setTimeout(() => setBuka(false), 150)}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if ((e.key === "Enter" || e.key === ",") && q.trim()) {
              e.preventDefault();
              tambah(cocok[0]?.nama ?? q);
            } else if (e.key === "Backspace" && !q && dipilih.length) onChange(dipilih.slice(0, -1).join(", "));
          }}
        />
      </div>
      {buka && cocok.length > 0 && (
        <ul id={listId} role="listbox" className="absolute z-30 mt-1 max-h-56 w-full overflow-auto rounded-lg border border-border bg-surface p-1 shadow-lg">
          {cocok.map((b) => (
            <li key={b.kode}>
              <button type="button" role="option" aria-selected={false} onMouseDown={(e) => e.preventDefault()} onClick={() => tambah(b.nama)} className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-surface-2">
                <span>{b.nama}{b.daerah ? <span className="ml-1 text-xs text-subtle">(daerah)</span> : null}</span>
                <span className="text-xs text-subtle">{b.kode}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Uraian NIK + PERINGATAN. Tidak memblokir penyimpanan: data NIK di lapangan memang
 * ada yang tidak cocok dengan tanggal lahir/JK (salah rekam Dukcapil) — petugas cukup memeriksa ulang.
 * `cekServer` → juga cek kode wilayah NIK ke data Kemendagri (GET /pasien/cek-nik).
 */
export function NikInfo({ nik, tanggalLahir, jenisKelamin, cekServer = true }: { nik?: string | null; tanggalLahir?: string | null; jenisKelamin?: string | null; cekServer?: boolean }) {
  const info = useMemo(() => parseNik(nik), [nik]);
  const lokal = useMemo(() => (info.valid ? cekNikKonsisten(nik, { tanggal_lahir: tanggalLahir, jenis_kelamin: jenisKelamin }) : []), [info.valid, nik, tanggalLahir, jenisKelamin]);
  const nikTunda = useDebounce(info.valid ? info.nik : "", 400);
  const server = useQuery({
    queryKey: ["cek-nik", nikTunda],
    queryFn: () => api.get<{ peringatan: string[] }>("/pasien/cek-nik", { nik: nikTunda }),
    enabled: cekServer && nikTunda.length === 16,
    staleTime: 10 * 60_000,
    retry: false,
  });
  if (!info.valid) return null;
  const peringatan: ReactNode[] = [...lokal, ...(server.data?.peringatan ?? []).filter((w) => !lokal.includes(w))];
  return (
    <div className="space-y-1 text-xs">
      <p className="flex items-center gap-1.5 text-subtle">
        <CheckCircle2 className="size-3.5 text-success" />
        {KODE_PROVINSI[info.provinsi ?? ""]} · lahir {info.tanggal_lahir ? formatTanggal(info.tanggal_lahir) : "?"} · {info.jenis_kelamin === "P" ? "perempuan" : "laki-laki"}
      </p>
      {peringatan.map((w, i) => (
        <p key={i} className="flex items-start gap-1.5 font-medium text-warning" role="status">
          <AlertTriangle className="mt-px size-3.5 shrink-0" />
          {w}
        </p>
      ))}
    </div>
  );
}
