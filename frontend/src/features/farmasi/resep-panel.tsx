"use client";

/**
 * PANEL RESEP ELEKTRONIK — ditanam di ruang kerja RME (/kunjungan/[id]).
 *
 * Dokter cukup: cari obat → isi jumlah → klik aturan pakai cepat (3x1, 2x1, ...)
 * → Kirim. Resep langsung masuk worklist depo farmasi (realtime).
 *  - Peringatan alergi otomatis (dicocokkan dengan riwayat alergi pasien)
 *  - Racikan: kelompokkan beberapa obat menjadi satu racikan (puyer/kapsul)
 *  - [N2-28] Resep favorit pribadi & resep ulang dari kunjungan sebelumnya (hanya mengisi formulir)
 *  - [Keselamatan obat] penanda high-alert / LASA (tall-man) / AWaRe saat memilih obat, kolom indikasi
 *    (obat restriksi formularium), peringatan formularium/LASA/PPRA dari server, dan pengajuan
 *    persetujuan Tim PPRA bila antibiotik Reserve/Watch ditolak tanpa persetujuan (409 PPRA).
 *  - [Stok] pemilih obat menampilkan stok LAYAK di depo tujuan resep (tanpa batch kedaluwarsa) + label
 *    generik / generik bermerek / paten. Jumlah melebihi stok → peringatan kuning (bukan blokir: farmasi
 *    masih bisa transfer dari gudang) + tawaran obat pengganti zat aktif sama yang stoknya ada.
 */
import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, FlaskRound, Pill, Plus, Printer, Send, ShieldCheck, ShieldQuestion, Siren, Tag, Trash2 } from "lucide-react";
import { ApiError, errorMessage, newIdempotencyKey } from "@/lib/api";
import { parseRupiah } from "@/lib/standar/uang";
import { cn } from "@/lib/cn";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggalJam } from "@/lib/format";
import type { Kunjungan } from "@/lib/types";
import { useAuth } from "@/hooks/use-auth";
import { useSocketEvent } from "@/hooks/use-socket";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Field } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { farmasiKeys, groupItems, namaObat, STATUS_RESEP, useFarmasiAction, usePenggantiObat, useResepKunjungan, useStokObatResep, type Resep } from "./api";
// [CDSS] pemeriksaan keamanan obat (alergi, interaksi, duplikasi, dosis) sebelum & saat kirim resep.
// [Keselamatan obat] /cdss/cek-resep juga memeriksa formularium RS, LASA & PPRA (features/farmasi-klinis).
import { AWARE, cekResepAman, fkKeys, type PeringatanResep, type PpraObat } from "@/features/farmasi-klinis/api";
import { NamaObat, ObatBadges, SafetyAlerts } from "@/features/farmasi-klinis/shared";
import { PpraAjukanModal, PpraKunjunganCard, type ObatPpra } from "@/features/farmasi-klinis/ppra-ajukan";
import { BARANG_FARMASI, kategoriGenerik } from "@/features/farmasi/jenis-barang";
import { kunjunganTerkunci } from "@/features/penunjang/order-panel";
import { ResepCepatToolbar, type IsiResepCepat } from "@/features/rme/dokumentasi-cepat/resep-cepat";
import { kelompokObat, type ItemFavoritInput, type ItemObatCepat } from "@/features/rme/dokumentasi-cepat/api";

const SIGNA_CEPAT = ["3x1", "2x1", "1x1", "4x1", "3x1 sesudah makan", "1x1 malam", "k/p (bila perlu)"];
const RUTE = ["Oral", "IV", "IM", "SC", "Topikal", "Inhalasi", "Rektal", "Tetes mata", "Tetes telinga"];

type Barang = {
  value: number;
  label: string;
  nama?: string;
  nama_generik?: string | null;
  satuan?: string;
  harga_jual?: number;
  stok_total?: number;
  /** Stok layak di depo tujuan resep / di depo-gudang lain (GET /farmasi/obat-resep). */
  stok_depo?: number;
  stok_lain?: number;
  depo_nama?: string;
  kategori_generik?: string | null;
  kekuatan?: string | null;
  is_fornas?: number;
  jenis?: string;
  // Atribut keselamatan (opsi /master/barang/options memuat kolom barang lengkap).
  high_alert?: number;
  lasa?: number;
  nama_tallman?: string | null;
  aware?: "ACCESS" | "WATCH" | "RESERVE" | null;
};
// kronis: [Obat kronis JKN] resep 30 hari → 7 hari ditagih ke kunjungan, 23 hari via Apotek Online.
// indikasi: wajib untuk obat RESTRIKSI formularium yang mensyaratkan indikasi (keselamatan.service#evaluasiFormularium).
type DraftItem = { key: string; barang: Barang | null; qty: string; signa: string; rute: string; catatan: string; indikasi: string; kronis?: boolean };
type DraftRacikan = { key: string; grup: string; nama: string; jumlah: string; signa: string; komponen: { key: string; barang: Barang | null; qty: string }[] };

/** Panjang minimal alasan klinis melanjutkan dosis di atas batas maksimum (sama dengan server: resep.service ALASAN_DOSIS_MIN). */
const ALASAN_DOSIS_MIN = 10;
/** Peringatan dosis melebihi batas maksimum (kode DOSIS_MAKS_* — cdss.service.js). */
const dosisMaks = (list: PeringatanResep[]) => list.filter((p) => p.jenis === "DOSIS" && p.kode?.startsWith("DOSIS_MAKS_"));

type TanyaOverride = {
  judul: string;
  peringatan: PeringatanResep[];
  keterangan: string;
  /** 0 = tanpa kolom alasan (peringatan saja, tidak ditahan server). */
  minAlasan: number;
  tombol: string;
  alasan?: string;
  error?: string;
};

/**
 * Dialog "Tetap kirim" peringatan keamanan obat. Bila resep akan ditahan server (dosis melebihi maksimum —
 * kebijakan KFT, atau kontraindikasi), alasan klinis WAJIB (pesan per kolom) dan dikirim sebagai `cdss_alasan`
 * (tercatat di CDSS → Log override). Bukan kirim-dengan-Enter: tombol override harus diklik dengan sengaja.
 */
function OverrideDialog({ tanya, onJawab }: { tanya: TanyaOverride | null; onJawab: (v: string | boolean) => void }) {
  const [alasan, setAlasan] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [untuk, setUntuk] = useState<TanyaOverride | null>(null);
  // Dialog baru (atau dibuka ulang dengan galat server) → isi kolom dari permintaan tersebut.
  if (tanya !== untuk) {
    setUntuk(tanya);
    setAlasan(tanya?.alasan ?? "");
    setError(tanya?.error);
  }
  const kirim = () => {
    const a = alasan.trim();
    if (tanya?.minAlasan && a.length < tanya.minAlasan) {
      setError(a ? `Alasan klinis minimal ${tanya.minAlasan} karakter (sekarang ${a.length})` : "Alasan klinis wajib diisi untuk tetap mengirim resep");
      return;
    }
    onJawab(tanya?.minAlasan ? a : true);
  };
  return (
    <Modal
      open={tanya !== null}
      onOpenChange={(o) => !o && onJawab(false)}
      size="sm"
      dismissable
      title={
        <span className="flex items-center gap-2">
          <AlertTriangle className="size-5 shrink-0 text-danger" />
          {tanya?.judul}
        </span>
      }
      footer={
        <>
          <Button variant="ghost" onClick={() => onJawab(false)}>
            Perbaiki resep
          </Button>
          <Button variant="danger" onClick={kirim}>
            {tanya?.tombol ?? "Tetap kirim"}
          </Button>
        </>
      }
    >
      {tanya && (
        <div className="space-y-3">
          <SafetyAlerts items={tanya.peringatan} />
          <p className="text-sm text-muted">{tanya.keterangan}</p>
          {tanya.minAlasan > 0 && (
            <Field label="Alasan klinis melanjutkan" required error={error} hint={`Minimal ${tanya.minAlasan} karakter. Tercatat di log override CDSS & ditinjau Komite Farmasi dan Terapi.`}>
              <Textarea
                autoFocus
                rows={3}
                maxLength={255}
                value={alasan}
                invalid={!!error}
                placeholder="mis. Nyeri kanker berat, dosis disepakati dengan DPJP & apoteker"
                onChange={(e) => {
                  setAlasan(e.target.value);
                  if (error) setError(undefined);
                }}
              />
            </Field>
          )}
        </div>
      )}
    </Modal>
  );
}

let seq = 0;
const uid = () => `k${++seq}`;
/** Jumlah dari input teks — format Indonesia ("1,5") didukung; Number("1,5") = NaN. */
const jml = (v: string) => parseRupiah(v) ?? NaN;
const emptyItem = (): DraftItem => ({ key: uid(), barang: null, qty: "", signa: "", rute: "Oral", catatan: "", indikasi: "" });

/** Cocokkan nama obat dengan teks alergi pasien (sama dengan logika server). */
function cocokAlergi(alergi: string | null | undefined, list: Barang[]) {
  if (!alergi) return [];
  const tokens = alergi.toLowerCase().split(/[,;/\n]|\bdan\b/).map((t) => t.trim()).filter((t) => t.length >= 3);
  return list.filter((b) => {
    const names = [b.nama ?? b.label, b.nama_generik].filter(Boolean).map((n) => String(n).toLowerCase());
    return tokens.some((t) => names.some((n) => n.includes(t) || (n.length >= 4 && t.includes(n))));
  });
}

/** [BPJS] Obat di luar Formularium Nasional untuk pasien JKN → peringatan (tidak memblokir). */
const nonFornas = (b: Barang | null | undefined) => Boolean(b && b.is_fornas === 0 && (b.jenis ?? "OBAT") === "OBAT");

/** Label kecil generik / bermerek / paten di daftar pilihan obat. */
function KategoriChip({ k }: { k?: string | null }) {
  const kat = kategoriGenerik(k);
  return kat ? <span className={cn("rounded px-1 text-[10px] font-bold", kat.chip)} title={kat.label}>{kat.singkat}</span> : null;
}

function BarangPicker({ value, onChange, jkn, kunjunganId }: { value: Barang | null; onChange: (b: Barang | null) => void; jkn?: boolean; kunjunganId: number }) {
  // Stok yang tampil = stok layak di depo tujuan resep kunjungan ini (bukan total semua gudang + kedaluwarsa).
  const params = useMemo(() => ({ ...BARANG_FARMASI, kunjungan_id: kunjunganId }), [kunjunganId]);
  return (
    <div className="space-y-1">
    <Combobox<number>
      endpoint="/farmasi/obat-resep"
      params={params}
      value={value?.value ?? null}
      initialLabel={value?.label}
      onChange={(_, opt) => onChange(opt as unknown as Barang | null)}
      placeholder="Cari obat / alkes..."
      renderOption={(o) => (
        <div className="flex items-center justify-between gap-3">
          <span className="truncate">{o.label}</span>
          <span className="flex shrink-0 items-center gap-2">
            <KategoriChip k={(o as unknown as Barang).kategori_generik} />
            {Number((o as unknown as Barang).high_alert) ? <span className="rounded bg-danger-soft px-1 text-[10px] font-bold text-danger">HIGH-ALERT</span> : null}
            {Number((o as unknown as Barang).lasa) ? <span className="rounded bg-warning-soft px-1 text-[10px] font-bold text-warning">LASA</span> : null}
            {(o as unknown as Barang).aware ? <span className="rounded bg-surface-2 px-1 text-[10px] font-bold text-muted">AWaRe {AWARE[(o as unknown as Barang).aware!].label}</span> : null}
            {jkn && nonFornas(o as unknown as Barang) && <span className="rounded bg-warning-soft px-1 text-[10px] font-bold text-warning">Non-FORNAS</span>}
            <span
              className={cn("tabular text-xs", Number(o.stok_depo) > 0 ? "text-subtle" : "font-semibold text-danger")}
              title={`Stok layak (belum kedaluwarsa) di ${String(o.depo_nama ?? "depo tujuan resep")}${Number(o.stok_lain) > 0 ? ` · ${angka(Number(o.stok_lain))} di gudang/depo lain` : ""}`}
            >
              stok {angka(Number(o.stok_depo ?? 0))}
              {Number(o.stok_depo) <= 0 && Number(o.stok_lain) > 0 ? <span className="font-normal text-subtle"> (gudang {angka(Number(o.stok_lain))})</span> : null}
            </span>
          </span>
        </div>
      )}
    />
    {jkn && nonFornas(value) && (
      <span className="inline-flex rounded-md bg-warning-soft px-1.5 py-0.5 text-[11px] font-semibold text-warning">Di luar FORNAS — berisiko tidak dijamin JKN</span>
    )}
    {/* [Keselamatan obat] nama tall-man untuk obat LASA + penanda high-alert / AWaRe */}
    {value && (
      <span className="flex flex-wrap items-center gap-1.5 text-[11px]">
        {value.nama_tallman && <span className="font-semibold">Baca: <NamaObat o={value} /></span>}
        <ObatBadges o={value} />
      </span>
    )}
    </div>
  );
}

/**
 * [Stok] Peringatan kuning bila jumlah obat ini di resep (semua baris + bahan racikan) melebihi stok layak di
 * depo tujuan, atau stoknya kosong. TIDAK memblokir pengiriman: farmasi masih bisa memindahkan stok dari
 * gudang/depo lain; penyerahan obat tetap dijaga server (stok tidak boleh minus). Ditambah tawaran obat
 * pengganti dengan zat aktif sama yang stoknya ada (generik lebih dulu).
 */
function StokPeringatan({
  barang,
  butuh,
  stok,
  depoNama,
  kunjunganId,
  onGanti,
}: {
  barang: Barang | null;
  butuh: number;
  stok: { stok_depo: number; stok_lain: number } | undefined;
  depoNama?: string;
  kunjunganId: number;
  onGanti: (b: Barang) => void;
}) {
  const depo = stok?.stok_depo ?? barang?.stok_depo;
  const lain = stok?.stok_lain ?? barang?.stok_lain ?? 0;
  const kurang = Boolean(barang) && depo !== undefined && (depo <= 0 || (butuh > 0 && butuh > depo));
  const pengganti = usePenggantiObat(kunjunganId, barang?.value ?? null, kurang);
  if (!barang || !kurang || depo === undefined) return null;
  const satuan = barang.satuan ?? "";
  const tempat = depoNama ?? barang.depo_nama ?? "depo tujuan";
  const alt = (pengganti.data?.items ?? []).slice(0, 3);
  return (
    <div role="status" className="rounded-lg border border-warning/40 bg-warning-soft px-2.5 py-2 text-[12px] text-fg">
      <p className="flex items-start gap-1.5">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
        <span>
          {depo <= 0 ? (
            <>
              Stok <b>{barang.label}</b> di {tempat} <b>kosong</b>.
            </>
          ) : (
            <>
              Jumlah diresepkan <b>{angka(butuh)} {satuan}</b> melebihi stok di {tempat} (<b>{angka(depo)} {satuan}</b>).
            </>
          )}{" "}
          {lain > 0 ? `Tersedia ${angka(lain)} ${satuan} di gudang/depo lain — farmasi dapat memindahkannya lewat transfer.` : "Stok di gudang/depo lain juga tidak ada."}{" "}
          <span className="text-muted">Resep tetap bisa dikirim.</span>
        </span>
      </p>
      {alt.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-5">
          <span className="font-semibold text-muted">Pengganti zat aktif sama:</span>
          {alt.map((a) => (
            <button
              key={a.value}
              type="button"
              onClick={() => onGanti(a as unknown as Barang)}
              className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-1.5 py-0.5 font-semibold hover:border-primary-400 hover:text-primary-700"
              title={`Ganti dengan ${a.label}${a.kekuatan_sama ? "" : " (kekuatan berbeda — sesuaikan jumlah/dosis)"}`}
            >
              <KategoriChip k={a.kategori_generik} />
              {a.label}
              <span className="font-normal text-subtle">stok {angka(a.stok_depo)}</span>
              {!a.kekuatan_sama && <span className="font-normal text-warning">· kekuatan beda</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function SignaChips({ onPick }: { onPick: (s: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {SIGNA_CEPAT.map((s) => (
        <button key={s} type="button" onClick={() => onPick(s)} className="rounded-md border border-border px-1.5 py-0.5 text-[11px] font-semibold text-muted hover:border-primary-400 hover:text-primary-700">
          {s}
        </button>
      ))}
    </div>
  );
}

function Composer({ kunjungan, onSent }: { kunjungan: Kunjungan; onSent: () => void }) {
  const { can } = useAuth();
  const action = useFarmasiAction();
  const confirm = useConfirm();
  const [items, setItems] = useState<DraftItem[]>([emptyItem()]);
  const [racikan, setRacikan] = useState<DraftRacikan[]>([]);
  const [cito, setCito] = useState(false);
  const [catatan, setCatatan] = useState("");
  const [cdss, setCdss] = useState<PeringatanResep[] | null>(null); // hasil "Periksa keamanan" terakhir
  const [cekLoading, setCekLoading] = useState(false);
  // [PPRA] status persetujuan antibiotik dari pemeriksaan terakhir / penolakan server (409 PPRA).
  const [ppra, setPpra] = useState<PpraObat[] | null>(null);
  const [ajukan, setAjukan] = useState<{ obat: ObatPpra; dosis?: string; rute?: string } | null>(null);
  const [bukaIndikasi, setBukaIndikasi] = useState<Record<string, boolean>>({});
  // Dialog override peringatan keamanan obat (promise: alasan | true | false).
  const [tanya, setTanya] = useState<TanyaOverride | null>(null);
  const jawabRef = useRef<((v: string | boolean) => void) | null>(null);
  const tanyaOverride = (t: TanyaOverride) =>
    new Promise<string | boolean>((resolve) => {
      jawabRef.current?.(false);
      jawabRef.current = resolve;
      setTanya(t);
    });
  const jawab = (v: string | boolean) => {
    jawabRef.current?.(v);
    jawabRef.current = null;
    setTanya(null);
  };

  const semuaBarang = useMemo(() => [...items.map((i) => i.barang), ...racikan.flatMap((r) => r.komponen.map((k) => k.barang))].filter(Boolean) as Barang[], [items, racikan]);
  const alergiCocok = cocokAlergi(kunjungan.alergi, semuaBarang);
  const jkn = kunjungan.penjamin_jenis === "BPJS";

  // [Stok] stok layak di depo tujuan untuk obat di formulir + total kebutuhan per obat (baris + bahan racikan).
  const stokResep = useStokObatResep(kunjungan.id, semuaBarang.map((b) => b.value));
  const stokMap = useMemo(() => new Map((stokResep.data?.items ?? []).map((x) => [x.barang_id, x])), [stokResep.data]);
  const kebutuhan = useMemo(() => {
    const m = new Map<number, number>();
    const tambah = (b: Barang | null, q: string) => {
      const n = jml(q);
      if (b && n > 0) m.set(b.value, (m.get(b.value) ?? 0) + n);
    };
    items.forEach((i) => tambah(i.barang, i.qty));
    racikan.forEach((r) => r.komponen.forEach((k) => tambah(k.barang, k.qty)));
    return m;
  }, [items, racikan]);
  const peringatanStok = (b: Barang | null, onGanti: (alt: Barang) => void) => (
    <StokPeringatan barang={b} butuh={b ? (kebutuhan.get(b.value) ?? 0) : 0} stok={b ? stokMap.get(b.value) : undefined} depoNama={stokResep.data?.depo.nama} kunjunganId={kunjungan.id} onGanti={onGanti} />
  );

  // Resep berubah → hasil CDSS lama tidak berlaku lagi.
  const setItem = (key: string, patch: Partial<DraftItem>) => { setCdss(null); setPpra(null); setItems((list) => list.map((i) => (i.key === key ? { ...i, ...patch } : i))); };
  const setRac = (key: string, patch: Partial<DraftRacikan>) => { setCdss(null); setPpra(null); setRacikan((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r))); };
  /** Obat ini disebut peringatan formularium yang meminta indikasi → kolom indikasi ditampilkan. */
  const perluIndikasi = (b: Barang | null) => Boolean(b && cdss?.some((p) => p.jenis === "FORMULARIUM" && /indikasi/i.test(p.pesan) && p.barang?.includes(b.nama ?? b.label)));
  /** Buka formulir permintaan PPRA; dosis & rute diambil dari baris resep antibiotik tsb (bila ada). */
  const bukaAjukan = (p: Pick<PpraObat, "barang_id" | "nama" | "aware">) => {
    const baris = items.find((i) => i.barang?.value === p.barang_id);
    setAjukan({ obat: { barang_id: p.barang_id, nama: p.nama, aware: p.aware }, dosis: baris?.signa || undefined, rute: baris?.rute || undefined });
  };

  const reset = () => {
    setItems([emptyItem()]);
    setRacikan([]);
    setCito(false);
    setCatatan("");
    setCdss(null);
    setPpra(null);
    setBukaIndikasi({});
  };

  /**
   * [N2-28] Isi formulir dari resep favorit pribadi / resep sebelumnya (features/rme/dokumentasi-cepat).
   * Hanya mengisi — pemeriksaan keamanan & pengiriman tetap lewat tombol Periksa/Kirim di bawah.
   * Obat yang sudah nonaktif dilewati; indikasi ikut dari resep sebelumnya (dapat diubah).
   */
  const pakaiCepat = async (isi: IsiResepCepat) => {
    const aktif = isi.items.filter((i) => i.barang_aktif);
    const lewat = isi.items.filter((i) => !i.barang_aktif);
    if (!aktif.length) {
      toast.error("Semua obat pada sumber ini sudah nonaktif — tidak ada yang bisa disalin");
      return;
    }
    const terisi = items.some((i) => i.barang) || racikan.length > 0;
    if (terisi && !(await confirm({ title: "Ganti isi resep?", description: `Formulir resep diisi ulang dari ${isi.label}.`, confirmText: "Ganti" }))) return;
    const asBarang = (i: ItemObatCepat): Barang => ({ value: i.barang_id, label: namaObat(i), nama: i.barang_nama, nama_generik: i.nama_generik, kategori_generik: i.kategori_generik ?? null, kekuatan: i.kekuatan, satuan: i.satuan, harga_jual: i.harga_jual ?? undefined, stok_total: i.stok_total, is_fornas: i.is_fornas, high_alert: i.high_alert, lasa: i.lasa, nama_tallman: i.nama_tallman, aware: i.aware });
    const teksQty = (n: number) => String(n).replace(".", ",");
    const { tunggal, racikan: grup } = kelompokObat(aktif);
    setCdss(null);
    setPpra(null);
    setItems(tunggal.length ? tunggal.map((i) => ({ key: uid(), barang: asBarang(i), qty: teksQty(i.qty), signa: i.signa, rute: i.rute ?? "Oral", catatan: i.catatan ?? "", indikasi: i.indikasi ?? "", kronis: Boolean(i.kronis) && jkn })) : [emptyItem()]);
    setRacikan(grup.map((g) => ({ key: uid(), grup: g.grup, nama: g.komponen[0].racikan_nama ?? "", jumlah: String(g.komponen[0].racikan_jumlah ?? ""), signa: g.komponen[0].signa, komponen: g.komponen.map((k) => ({ key: uid(), barang: asBarang(k), qty: teksQty(k.qty) })) })));
    if (isi.catatan && !catatan.trim()) setCatatan(isi.catatan);
    toast.success(`Diisi dari ${isi.label} — periksa kembali sebelum mengirim`);
    if (lewat.length) toast.warning(`Dilewati (obat nonaktif): ${lewat.map((i) => i.barang_nama).join(", ")}`, { duration: 8000 });
    const kosong = aktif.filter((i) => Number(i.stok_total) <= 0);
    if (kosong.length) toast.warning(`Stok kosong: ${kosong.map((i) => i.barang_nama).join(", ")}`, { duration: 8000 });
  };

  const tambahRacikan = () => {
    const nomor = racikan.length ? Math.max(...racikan.map((r) => Number(r.grup.slice(1)))) + 1 : 1;
    setRacikan((list) => [...list, { key: uid(), grup: `R${nomor}`, nama: "", jumlah: "10", signa: "", komponen: [{ key: uid(), barang: null, qty: "" }] }]);
  };

  const buildPayload = () => {
    const out: Record<string, unknown>[] = [];
    for (const i of items) {
      if (!i.barang && !i.qty && !i.signa) continue; // baris kosong diabaikan
      if (!i.barang) throw new Error("Ada baris obat yang belum dipilih");
      if (!(jml(i.qty) > 0)) throw new Error(`Jumlah ${i.barang.label} belum diisi / tidak valid`);
      if (!i.signa.trim()) throw new Error(`Aturan pakai ${i.barang.label} belum diisi`);
      out.push({ barang_id: i.barang.value, qty: jml(i.qty), signa: i.signa.trim(), rute: i.rute || null, catatan: i.catatan || null, indikasi: i.indikasi.trim() || null, kronis: Boolean(i.kronis) });
    }
    for (const r of racikan) {
      if (!r.signa.trim()) throw new Error(`Aturan pakai racikan ${r.grup} belum diisi`);
      const komp = r.komponen.filter((k) => k.barang);
      if (!komp.length) throw new Error(`Racikan ${r.grup} belum berisi obat`);
      // Number("1.000") = 1 → jumlah bungkus salah diam-diam; pakai parser format Indonesia.
      const bks = r.jumlah.trim() ? jml(r.jumlah) : null;
      if (bks !== null && !(Number.isInteger(bks) && bks > 0)) throw new Error(`Jumlah bungkus racikan ${r.grup} harus bilangan bulat > 0`);
      for (const k of komp) {
        if (!(jml(k.qty) > 0)) throw new Error(`Jumlah ${k.barang!.label} di racikan ${r.grup} belum diisi / tidak valid`);
        out.push({ barang_id: k.barang!.value, qty: jml(k.qty), signa: r.signa.trim(), rute: "Oral", racikan_grup: r.grup, racikan_nama: r.nama || null, racikan_jumlah: bks });
      }
    }
    if (!out.length) throw new Error("Resep masih kosong");
    return out;
  };

  /** [N2-28] Isi formulir saat ini → item resep favorit (tanpa indikasi & penanda kronis — khusus pasien). */
  const drafFavorit = (): ItemFavoritInput[] =>
    buildPayload().map((x) => ({
      barang_id: Number(x.barang_id),
      qty: Number(x.qty),
      signa: String(x.signa),
      rute: (x.rute as string | null | undefined) ?? null,
      catatan: (x.catatan as string | null | undefined) ?? null,
      racikan_grup: (x.racikan_grup as string | null | undefined) ?? null,
      racikan_nama: (x.racikan_nama as string | null | undefined) ?? null,
      racikan_jumlah: (x.racikan_jumlah as number | null | undefined) ?? null,
    }));

  /** Payload resep → item pemeriksaan keamanan (/cdss/cek-resep). */
  const itemCek = (payload: Record<string, unknown>[]) =>
    payload.map((x) => ({ barang_id: Number(x.barang_id), qty: Number(x.qty), signa: String(x.signa ?? ""), racikan_grup: (x.racikan_grup as string | undefined) ?? null, indikasi: (x.indikasi as string | null | undefined) ?? null }));

  /** [CDSS] Periksa keamanan resep tanpa mengirim. */
  const periksa = async () => {
    let payload;
    try {
      payload = buildPayload();
    } catch (e) {
      return toast.error((e as Error).message);
    }
    setCekLoading(true);
    try {
      const h = await cekResepAman({
        kunjungan_id: kunjungan.id,
        items: itemCek(payload),
      });
      setCdss(h.peringatan);
      setPpra(h.ppra.length ? h.ppra : null);
      if (!h.peringatan.length && !h.ppra.some((p) => p.status === "PERLU")) toast.success("Tidak ditemukan masalah keamanan obat");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setCekLoading(false);
    }
  };

  /**
   * Kirim resep. Server bisa menolak sementara:
   *  - ALERGI (409): dokter mengonfirmasi → kirim ulang dengan force
   *  - CDSS  (409): peringatan KONTRAINDIKASI / pelanggaran formularium RS → dokter menulis alasan klinis →
   *    kirim ulang dengan cdss_alasan (override tercatat di log CDSS untuk ditinjau Komite Farmasi & Terapi)
   *  - DOSIS_MELEBIHI_MAKS (409, kebijakan KFT): dosis per kali / per hari di atas batas maksimum → dialog yang
   *    sama dengan alasan klinis WAJIB (>= 10 karakter) → kirim ulang dengan cdss_alasan; 422 (alasan terlalu
   *    pendek) membuka ulang dialog dengan pesan pada kolom alasan
   *  - PPRA  (409): antibiotik Reserve (+Watch sesuai kebijakan) belum disetujui Tim PPRA → tampilkan status
   *    per antibiotik & tombol "Ajukan persetujuan PPRA"; resep dikirim ulang setelah disetujui (atau darurat)
   */
  // Klik ganda pada "Kirim Resep" terjadi dalam satu tick sebelum tombol menjadi "loading" (isPending belum
  // ter-render) → dulu dua resep identik terkirim. Kunci ref menahan klik kedua; kunci idempotensi per niat
  // kirim membuat server tidak memproses ulang permintaan yang sama (kirim ulang jaringan).
  const mengirim = useRef(false);
  const kirim = async () => {
    if (mengirim.current) return;
    mengirim.current = true;
    try {
      await kirimResep();
    } finally {
      mengirim.current = false;
    }
  };

  const kirimResep = async () => {
    let payload;
    try {
      payload = buildPayload();
    } catch (e) {
      return toast.error((e as Error).message);
    }
    let body: Record<string, unknown> = { kunjungan_id: kunjungan.id, is_cito: cito, catatan: catatan || null, items: payload };
    // [Keselamatan obat] Peringatan MAYOR (interaksi mayor, duplikasi) tidak ditahan server, jadi dokter wajib
    // melihatnya SEBELUM resep terkirim: bila belum "Periksa keamanan" untuk isi resep ini, periksa otomatis &
    // minta konfirmasi. Dosis melebihi maksimum DITAHAN server (kebijakan KFT) → dialog yang sama meminta alasan
    // klinis wajib. KONTRAINDIKASI/alergi/PPRA/dosis tetap ditahan server (409) di bawah bila pemeriksaan ini terlewat.
    if (cdss === null) {
      setCekLoading(true);
      let h: Awaited<ReturnType<typeof cekResepAman>> | null = null;
      try {
        h = await cekResepAman({ kunjungan_id: kunjungan.id, items: itemCek(payload) });
      } catch {
        h = null; // pemeriksaan gagal → server tetap memeriksa saat resep dikirim
      } finally {
        setCekLoading(false);
      }
      if (h) {
        setCdss(h.peringatan);
        setPpra(h.ppra.length ? h.ppra : null);
        const mayor = h.peringatan.filter((p) => p.level === "MAYOR" && !p.blokir);
        const ditahan = Boolean(h.dosis_ditahan) && dosisMaks(mayor).length > 0;
        if (mayor.length) {
          const r = await tanyaOverride({
            judul: ditahan ? "Dosis melebihi batas maksimum" : "Periksa peringatan keamanan obat",
            peringatan: mayor,
            keterangan: ditahan
              ? "Sesuaikan dosis bila perlu. Kebijakan Komite Farmasi dan Terapi: resep dengan dosis di atas batas maksimum hanya dapat dikirim dengan alasan klinis."
              : "Sesuaikan resep bila perlu. Bila tetap dikirim, peringatan tercatat & ditelaah apoteker.",
            minAlasan: ditahan ? ALASAN_DOSIS_MIN : 0,
            tombol: "Tetap kirim",
          });
          if (!r) return;
          if (typeof r === "string") body = { ...body, cdss_alasan: r.slice(0, 255) };
        }
      }
    }
    // Satu kunci per niat kirim; percobaan ulang setelah 409 (alergi/CDSS) aman memakai kunci sama karena server
    // melepas kunci untuk respons gagal.
    const idempotencyKey = newIdempotencyKey();
    // Peringatan dialog override terakhir — dipakai ulang bila server menolak alasan (422) agar dialog terbuka lagi.
    let terakhir: { judul: string; peringatan: PeringatanResep[]; min: number } | null = null;
    for (let percobaan = 0; percobaan < 5; percobaan++) {
      try {
        const r = (await action.mutateAsync({ path: "/farmasi/resep", body, idempotencyKey })) as Resep & { cdss?: PeringatanResep[] };
        const sisa = (r.cdss ?? []).filter((p) => p.level !== "INFO");
        toast.success(`Resep ${r.no_resep} terkirim ke farmasi${body.force ? " (alergi dikonfirmasi)" : ""}${body.cdss_alasan ? " — override tercatat di log CDSS" : ""}`);
        if (sisa.length) toast.warning(`${sisa.length} peringatan CDSS tercatat — apoteker akan menelaah`, { duration: 8000 });
        reset();
        onSent();
        return;
      } catch (e) {
        if (e instanceof ApiError && e.code === "ALERGI" && !body.force) {
          const ok = await confirm({
            title: "Peringatan alergi obat",
            tone: "danger",
            description: <p>{e.message}. Lanjutkan hanya jika Anda yakin obat aman diberikan.</p>,
            confirmText: "Saya yakin, tetap kirim",
          });
          if (!ok) return;
          body = { ...body, force: true };
          continue;
        }
        if (e instanceof ApiError && e.code === "PPRA") {
          const perlu = ((e.fields as unknown as { ppra?: PpraObat[] })?.ppra ?? []) as PpraObat[];
          setPpra(perlu);
          toast.error(e.message, { duration: 10_000 });
          // Langsung buka formulir permintaan untuk antibiotik pertama yang belum diajukan.
          const belumDiajukan = perlu.find((p) => !p.permintaan_id);
          if (belumDiajukan && can("ppra.ajukan")) bukaAjukan(belumDiajukan);
          return;
        }
        // KONTRAINDIKASI/formularium (CDSS) atau dosis melebihi maksimum (DOSIS_MELEBIHI_MAKS) → alasan klinis.
        if (e instanceof ApiError && (e.code === "CDSS" || e.code === "DOSIS_MELEBIHI_MAKS") && !body.cdss_alasan) {
          const peringatan = ((e.fields as unknown as { peringatan?: PeringatanResep[] })?.peringatan ?? []) as PeringatanResep[];
          setCdss(peringatan);
          const dosis = e.code === "DOSIS_MELEBIHI_MAKS" || dosisMaks(peringatan).length > 0;
          terakhir = {
            judul: e.code === "DOSIS_MELEBIHI_MAKS" ? "Dosis melebihi batas maksimum" : "Resep ditahan sistem keamanan obat",
            // Tampilkan yang menahan resep + peringatan berat lain (INFO tidak perlu di dialog).
            peringatan: peringatan.filter((p) => p.level !== "INFO"),
            min: dosis ? ALASAN_DOSIS_MIN : 3,
          };
          const r = await tanyaOverride({
            judul: terakhir.judul,
            peringatan: terakhir.peringatan,
            keterangan: dosis
              ? "Resep ditahan server (kebijakan Komite Farmasi dan Terapi). Sesuaikan dosis, atau tuliskan alasan klinis untuk tetap melanjutkan — tercatat sebagai override & ditinjau KFT."
              : "Ubah resep (mis. isi indikasi, sesuaikan jumlah), atau tuliskan alasan klinis untuk tetap melanjutkan (tercatat sebagai override & ditinjau KFT).",
            minAlasan: terakhir.min,
            tombol: "Lanjutkan dengan alasan",
          });
          if (typeof r !== "string") return;
          body = { ...body, cdss_alasan: r.slice(0, 255) };
          continue;
        }
        // Alasan ditolak server (mis. terlalu pendek) → buka ulang dialog dengan pesan pada kolom alasan.
        if (e instanceof ApiError && e.status === 422 && e.fields?.cdss_alasan && body.cdss_alasan) {
          const r = await tanyaOverride({
            judul: terakhir?.judul ?? "Dosis melebihi batas maksimum",
            peringatan: terakhir?.peringatan ?? dosisMaks(cdss ?? []),
            keterangan: "Lengkapi alasan klinis untuk tetap melanjutkan — tercatat sebagai override & ditinjau KFT.",
            minAlasan: Math.max(terakhir?.min ?? 0, ALASAN_DOSIS_MIN),
            tombol: "Lanjutkan dengan alasan",
            alasan: String(body.cdss_alasan),
            error: e.fields.cdss_alasan,
          });
          if (typeof r !== "string") return;
          body = { ...body, cdss_alasan: r.slice(0, 255) };
          continue;
        }
        toastGagal(e, { judul: "Resep gagal dikirim" });
        return;
      }
    }
  };

  return (
    <Card>
      <CardHeader
        title="Tulis Resep"
        description="Resep terkirim langsung ke depo farmasi."
        icon={<Pill />}
        actions={
          <>
            <ResepCepatToolbar kunjunganId={kunjungan.id} onPakai={pakaiCepat} ambilDraf={drafFavorit} />
            <button
              type="button"
              onClick={() => setCito((c) => !c)}
              aria-pressed={cito}
              className={cn("inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-[13px] font-bold", cito ? "border-danger bg-danger text-white" : "border-border-strong text-muted")}
            >
              <Siren className="size-4" /> CITO
            </button>
          </>
        }
      />

      {kunjungan.alergi && (
        <Alert tone={alergiCocok.length ? "danger" : "warning"} title={alergiCocok.length ? `Obat berisiko alergi: ${alergiCocok.map((b) => b.label).join(", ")}` : "Riwayat alergi pasien"} className="mb-4">
          {kunjungan.alergi}
        </Alert>
      )}

      <div className="space-y-3">
        {items.map((it, idx) => (
          <div key={it.key} className="grid grid-cols-1 gap-2 rounded-xl border border-border p-3 lg:grid-cols-[minmax(0,2.2fr)_90px_minmax(0,1.6fr)_120px_36px]">
            <div className="min-w-0">
              <BarangPicker jkn={jkn} kunjunganId={kunjungan.id} value={it.barang} onChange={(b) => setItem(it.key, { barang: b })} />
              {it.barang?.harga_jual != null && <p className="mt-1 text-[11px] text-subtle">{rupiah(it.barang.harga_jual)} / {it.barang.satuan}</p>}
              {/* [Formularium] indikasi — wajib untuk obat restriksi yang mensyaratkan indikasi; terbuka otomatis bila diminta pemeriksaan keamanan */}
              {it.barang && (it.indikasi || bukaIndikasi[it.key] || perluIndikasi(it.barang) || it.barang.aware) ? (
                <Input
                  className={cn("mt-1.5 h-8 text-[13px]", perluIndikasi(it.barang) && !it.indikasi.trim() && "border-danger")}
                  placeholder={perluIndikasi(it.barang) ? "Indikasi (wajib — obat restriksi formularium)" : "Indikasi (mis. diagnosis infeksi)"}
                  aria-label={`Indikasi ${it.barang.label}`}
                  maxLength={255}
                  value={it.indikasi}
                  onChange={(e) => setItem(it.key, { indikasi: e.target.value })}
                />
              ) : it.barang ? (
                <button type="button" className="mt-1 text-[11px] font-semibold text-primary-700 hover:underline" onClick={() => setBukaIndikasi((m) => ({ ...m, [it.key]: true }))}>
                  + Tulis indikasi
                </button>
              ) : null}
              {/* [Obat kronis JKN] tandai obat program rujuk balik / kronis untuk pasien JKN */}
              {jkn && (
                <label className="mt-1.5 inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-muted">
                  <input type="checkbox" className="size-3.5 accent-[var(--brand)]" checked={Boolean(it.kronis)} onChange={(e) => setItem(it.key, { kronis: e.target.checked })} />
                  Obat kronis (7 hari ditagih, 23 hari klaim Apotek Online)
                </label>
              )}
            </div>
            <Input inputMode="decimal" placeholder="Jml" value={it.qty} onChange={(e) => setItem(it.key, { qty: e.target.value })} aria-label="Jumlah" />
            <div className="space-y-1">
              <Input placeholder="Aturan pakai (signa)" value={it.signa} onChange={(e) => setItem(it.key, { signa: e.target.value })} maxLength={100} />
              <SignaChips onPick={(s) => setItem(it.key, { signa: s })} />
            </div>
            <select value={it.rute} onChange={(e) => setItem(it.key, { rute: e.target.value })} className="h-10 rounded-lg border border-border-strong bg-surface px-2 text-sm" aria-label="Rute">
              {RUTE.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
            <Button variant="danger-ghost" size="icon" onClick={() => setItems((l) => (l.length > 1 ? l.filter((x) => x.key !== it.key) : [emptyItem()]))} aria-label={`Hapus baris ${idx + 1}`}>
              <Trash2 />
            </Button>
            {it.barang && <div className="empty:hidden lg:col-span-5">{peringatanStok(it.barang, (alt) => { setItem(it.key, { barang: alt, indikasi: "" }); toast.success(`Diganti dengan ${alt.label} — periksa kembali jumlah & aturan pakai`); })}</div>}
          </div>
        ))}

        {racikan.map((r) => (
          <div key={r.key} className="space-y-2 rounded-xl border border-accent-500/40 bg-accent-soft/40 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="accent">
                <FlaskRound className="size-3" /> Racikan {r.grup}
              </Badge>
              <Input className="h-8 w-56" placeholder="Nama racikan (mis. Puyer batuk)" aria-label="Nama racikan" maxLength={100} value={r.nama} onChange={(e) => setRac(r.key, { nama: e.target.value })} />
              <Input className="h-8 w-28" inputMode="numeric" placeholder="Jml bungkus" aria-label="Jumlah bungkus" value={r.jumlah} onChange={(e) => setRac(r.key, { jumlah: e.target.value })} trailing="bks" />
              <Input className="h-8 w-56" placeholder="Aturan pakai racikan" aria-label="Aturan pakai racikan" maxLength={100} value={r.signa} onChange={(e) => setRac(r.key, { signa: e.target.value })} />
              <Button size="icon-sm" variant="danger-ghost" className="ml-auto" onClick={() => setRacikan((l) => l.filter((x) => x.key !== r.key))} aria-label="Hapus racikan">
                <Trash2 />
              </Button>
            </div>
            <SignaChips onPick={(s) => setRac(r.key, { signa: s })} />
            {r.komponen.map((k) => (
              <div key={k.key} className="grid grid-cols-[minmax(0,1fr)_100px_36px] gap-2">
                <BarangPicker jkn={jkn} kunjunganId={kunjungan.id} value={k.barang} onChange={(b) => setRac(r.key, { komponen: r.komponen.map((x) => (x.key === k.key ? { ...x, barang: b } : x)) })} />
                <Input inputMode="decimal" placeholder="Jml total" value={k.qty} onChange={(e) => setRac(r.key, { komponen: r.komponen.map((x) => (x.key === k.key ? { ...x, qty: e.target.value } : x)) })} />
                <Button size="icon" variant="ghost" onClick={() => setRac(r.key, { komponen: r.komponen.filter((x) => x.key !== k.key) })} aria-label="Hapus komponen">
                  <Trash2 />
                </Button>
                {k.barang && <div className="col-span-3 empty:hidden">{peringatanStok(k.barang, (alt) => { setRac(r.key, { komponen: r.komponen.map((x) => (x.key === k.key ? { ...x, barang: alt } : x)) }); toast.success(`Bahan racikan diganti dengan ${alt.label}`); })}</div>}
              </div>
            ))}
            <Button size="xs" variant="ghost" icon={<Plus />} onClick={() => setRac(r.key, { komponen: [...r.komponen, { key: uid(), barang: null, qty: "" }] })}>
              Tambah bahan racikan
            </Button>
          </div>
        ))}

        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setItems((l) => [...l, emptyItem()])}>
            Tambah obat
          </Button>
          <Button size="sm" variant="outline" icon={<FlaskRound />} onClick={tambahRacikan}>
            Tambah racikan
          </Button>
        </div>

        <Input placeholder="Catatan untuk apoteker (opsional)" value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={400} />

        {/* [CDSS] hasil pemeriksaan keamanan terakhir */}
        {cdss && (cdss.length ? <SafetyAlerts items={cdss} /> : <Alert tone="success">Pemeriksaan keamanan: tidak ada masalah alergi, interaksi, duplikasi, dosis, formularium, atau LASA.</Alert>)}

        {/* [PPRA] status persetujuan antibiotik dalam resep ini */}
        {ppra && ppra.length > 0 && (
          <ul className="space-y-2" aria-label="Status persetujuan PPRA">
            {ppra.map((p) => (
              <li
                key={p.barang_id}
                className={cn(
                  "flex flex-col gap-2 rounded-lg border px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between",
                  p.status === "PERLU" ? "border-danger/40 bg-danger-soft text-fg" : p.status === "DARURAT" ? "border-warning/30 bg-warning-soft text-fg" : "border-success/30 bg-success-soft text-fg",
                )}
              >
                <span className="flex items-start gap-2">
                  <ShieldQuestion className="mt-0.5 size-4 shrink-0" />
                  <span>
                    <b>{p.nama}</b> (antibiotik {AWARE[p.aware]?.label ?? p.aware}):{" "}
                    {p.status === "DISETUJUI"
                      ? "disetujui Tim PPRA."
                      : p.status === "DARURAT"
                        ? "dosis awal darurat — menunggu keputusan Tim PPRA."
                        : p.permintaan_id
                          ? "permintaan persetujuan sedang menunggu keputusan Tim PPRA — resep belum dapat dikirim."
                          : p.ditolak
                            ? "permintaan sebelumnya DITOLAK — pertimbangkan alternatif atau ajukan ulang dengan alasan baru."
                            : "wajib persetujuan Tim PPRA sebelum diresepkan."}
                  </span>
                </span>
                {p.status === "PERLU" && !p.permintaan_id && can("ppra.ajukan") && (
                  <Button size="xs" variant="danger" icon={<ShieldQuestion />} onClick={() => bukaAjukan(p)}>
                    Ajukan persetujuan PPRA
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" icon={<ShieldCheck />} loading={cekLoading} onClick={periksa}>
            Periksa keamanan
          </Button>
          <Button icon={<Send />} loading={action.isPending} onClick={kirim} variant={cito ? "danger" : "primary"}>
            Kirim Resep
          </Button>
        </div>
      </div>
      <OverrideDialog tanya={tanya} onJawab={jawab} />
      <PpraAjukanModal
        open={ajukan !== null}
        onOpenChange={(o) => !o && setAjukan(null)}
        kunjunganId={kunjungan.id}
        obat={ajukan?.obat}
        awal={{ dosis: ajukan?.dosis, rute: ajukan?.rute }}
        onDone={(p) => {
          // Status PPRA di composer diperbarui; darurat → resep boleh dikirim ulang sekarang.
          setPpra((list) => list?.map((x) => (x.barang_id === p.barang_id ? { ...x, permintaan_id: p.id, status: p.darurat ? "DARURAT" : x.status } : x)) ?? null);
          if (p.darurat) toast.info("Kirim ulang resep untuk dosis awal darurat");
        }}
      />
    </Card>
  );
}

/** Ringkasan satu resep (daftar riwayat). */
export function ResepSummary({ resep, actions }: { resep: Resep; actions?: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-border p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold">{resep.no_resep}</span>
          <StatusBadge status={resep.status} map={STATUS_RESEP} />
          {resep.is_cito ? <Badge tone="danger">CITO</Badge> : null}
          {resep.antrean_kode && (
            <Badge tone="info">
              <Tag className="size-3" /> {resep.antrean_kode}
            </Badge>
          )}
          <span className="text-xs text-muted">
            {tanggalJam(resep.waktu_resep)} · {resep.depo_nama} · {resep.dokter_nama ?? "-"}
          </span>
        </div>
        <div className="flex gap-1.5">{actions}</div>
      </div>
      <ul className="space-y-1 text-sm">
        {groupItems(resep.items ?? []).map((g) =>
          g.racikan ? (
            <li key={g.key}>
              <span className="font-semibold">
                {g.key} · {g.nama || "Racikan"}
              </span>{" "}
              <span className="text-muted">({g.jumlah ?? "-"} bks) — {g.items[0].signa}</span>
              <span className="block pl-4 text-xs text-muted">{g.items.map((i) => `${namaObat(i)} ${angka(i.qty, 2)}`).join(" · ")}</span>
            </li>
          ) : (
            <li key={g.key} className="flex flex-wrap justify-between gap-2">
              <span>
                <span className="font-semibold">{namaObat(g.items[0])}</span> <span className="text-muted">× {angka(g.items[0].qty, 2)} {g.items[0].satuan}</span>
                <ObatBadges o={g.items[0]} className="ml-1.5" />
                {g.items[0].indikasi && <span className="block text-xs text-muted">Indikasi: {g.items[0].indikasi}</span>}
              </span>
              <span className="text-muted">{g.items[0].signa}</span>
            </li>
          ),
        )}
      </ul>
      {resep.catatan && <p className="mt-2 text-xs text-muted">Catatan: {resep.catatan}</p>}
    </div>
  );
}

export function ResepPanel({ kunjungan }: { kunjungan: Kunjungan }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const action = useFarmasiAction();
  const { data, isLoading } = useResepKunjungan(kunjungan.id);
  // Sama dengan aturan server (assertKunjunganAktif): batal / selesai > 48 jam → resep baru ditolak,
  // jadi composer tidak ditampilkan (dokter tidak terlanjur menulis resep panjang yang pasti gagal).
  const bolehTulis = can("farmasi.resep") && !kunjunganTerkunci(kunjungan);

  useSocketEvent(`kunjungan:${kunjungan.id}`, "resep:update", () => {
    qc.invalidateQueries({ queryKey: farmasiKeys.kunjungan(kunjungan.id) });
    qc.invalidateQueries({ queryKey: fkKeys.ppra }); // keputusan Tim PPRA dikabarkan lewat event yang sama
  });

  const batal = async (r: Resep) => {
    const res = await confirm({ title: `Batalkan resep ${r.no_resep}?`, tone: "danger", reason: true, confirmText: "Batalkan resep" });
    if (!res || res === true) return;
    try {
      await action.mutateAsync({ path: `/farmasi/resep/${r.id}/batal`, body: { alasan: res.reason } });
      toast.success("Resep dibatalkan");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <div className="space-y-5">
      {bolehTulis && <Composer kunjungan={kunjungan} onSent={() => qc.invalidateQueries({ queryKey: farmasiKeys.kunjungan(kunjungan.id) })} />}
      {/* [PPRA] permintaan persetujuan antibiotik kunjungan ini (tidak tampil bila kosong & tidak berwenang mengajukan) */}
      {can("ppra.lihat", "ppra.ajukan", "ppra.setujui", "ppra.kelola") && <PpraKunjunganCard kunjunganId={kunjungan.id} bolehAjukan={bolehTulis && can("ppra.ajukan")} />}
      <Card>
        <CardHeader title="Resep Kunjungan Ini" icon={<Pill />} />
        {isLoading ? (
          <Spinner />
        ) : !data?.length ? (
          <EmptyState title="Belum ada resep" icon={<AlertTriangle />} />
        ) : (
          <div className="space-y-3">
            {data.map((r) => (
              <ResepSummary
                key={r.id}
                resep={r}
                actions={
                  <>
                    <Button size="xs" variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/resep/${r.id}`, "_blank")}>
                      Cetak
                    </Button>
                    {r.status === "DIKIRIM" && bolehTulis && (
                      <Button size="xs" variant="danger-ghost" onClick={() => batal(r)}>
                        Batal
                      </Button>
                    )}
                  </>
                }
              />
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
