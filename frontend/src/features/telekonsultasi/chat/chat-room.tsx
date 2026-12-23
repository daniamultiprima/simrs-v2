"use client";

/**
 * RUANG CHAT TELEKONSULTASI — tampilan bersama dokter (aplikasi petugas) & pasien (portal), gaya aplikasi pesan:
 * gelembung + jam, centang terkirim/diterima/dibaca, indikator mengetik, status online lawan bicara, kirim foto
 * (kamera ponsel; dikompres & EXIF dibuang di peramban), PDF, pratinjau/lightbox, riwayat bergulir ke atas
 * (muat lebih lama), kirim ulang otomatis-idempoten (klien_id). Sesi berakhir → riwayat baca-saja.
 * Data lewat `adapter` (REST petugas / portal) + `soket` (namespace /tele-chat).
 */
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { AlertCircle, ArrowDown, ArrowLeft, Camera, Check, CheckCheck, Clock, FileText, ImageIcon, Loader2, Paperclip, SendHorizontal, Settings2, Zap } from "lucide-react";
import { cn } from "@/lib/cn";
import { inisial, jam, parseDate, tanggal } from "@/lib/format";
import { MediaViewer } from "@/components/media/media-viewer-lazy";
import type { MediaFile } from "@/components/media/types";
import { STATUS_CHAT_AKTIF, buatKlienId, kompresGambar, ukuranBerkas, type ChatSoket, type HalamanPesan, type PeranChat, type PesanChat, type StatusChat } from "./chat-inti";

export type ChatAdapter = {
  muatPesan: (sebelum?: number) => Promise<HalamanPesan>;
  kirimTeks: (teks: string, klienId: string) => Promise<PesanChat>;
  kirimBerkas: (file: File, klienId: string, onProgres: (persen: number) => void) => Promise<PesanChat>;
  urlLampiran: (lampiranId: number, unduh?: boolean) => string;
  tandai: (jenis: "diterima" | "dibaca", sampaiId: number) => Promise<unknown>;
};

export type TemplateChat = { id: number; judul: string; teks: string; pengguna_id?: number | null };

type Tertunda = {
  klien_id: string;
  jenis: PesanChat["jenis"];
  teks: string | null;
  file?: File;
  pratinjau?: string;
  progres?: number;
  gagal?: string;
  dikirim_at: string;
};

const sekarangStr = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

function gabungPesan(lama: PesanChat[], baru: PesanChat[]) {
  if (!baru.length) return lama;
  const peta = new Map(lama.map((p) => [p.id, p]));
  for (const p of baru) {
    const ada = peta.get(p.id);
    // Stempel diterima/dibaca tidak boleh mundur (respons lama tiba setelah event realtime).
    peta.set(p.id, ada ? { ...p, diterima_at: p.diterima_at ?? ada.diterima_at, dibaca_at: p.dibaca_at ?? ada.dibaca_at } : p);
  }
  return [...peta.values()].sort((a, b) => a.id - b.id);
}

function labelTanggal(s: string) {
  const d = parseDate(s);
  if (!d) return "";
  const hari = new Date();
  const kemarin = new Date(hari.getFullYear(), hari.getMonth(), hari.getDate() - 1);
  if (d.toDateString() === hari.toDateString()) return "Hari ini";
  if (d.toDateString() === kemarin.toDateString()) return "Kemarin";
  return tanggal(s);
}

const pakaiLayarSentuh = () => typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;

/** Sisa waktu sesi (mm:ss / j:mm:ss) — diperbarui tiap detik. */
export function SisaWaktu({ batasAt, className }: { batasAt: string | null | undefined; className?: string }) {
  const [kini, setKini] = useState(() => Date.now());
  useEffect(() => {
    if (!batasAt) return;
    const t = setInterval(() => setKini(Date.now()), 1000);
    return () => clearInterval(t);
  }, [batasAt]);
  const batas = parseDate(batasAt ?? null)?.getTime();
  if (!batas) return null;
  const sisa = Math.max(0, Math.floor((batas - kini) / 1000));
  const j = Math.floor(sisa / 3600);
  const m = Math.floor((sisa % 3600) / 60);
  const d = sisa % 60;
  const teks = `${j ? `${j}:${String(m).padStart(2, "0")}` : m}:${String(d).padStart(2, "0")}`;
  return (
    <span className={cn("tabular inline-flex items-center gap-1", sisa <= 300 && "text-danger", className)}>
      <Clock className="size-3.5" /> {sisa > 0 ? `Sisa ${teks}` : "Waktu habis"}
    </span>
  );
}

export function ChatRoom({
  sesiId,
  peran,
  status,
  adapter,
  soket,
  tersambung,
  judul,
  subjudul,
  aksi,
  banner,
  onKembali,
  templates,
  onKelolaTemplate,
  lampiranTipe = ["image", "pdf"],
  lampiranMaksMb = 5,
  bisaKirim = true,
  catatanNonaktif,
  onStatus,
  onVideo,
  className,
}: {
  sesiId: number;
  peran: PeranChat;
  status: StatusChat;
  adapter: ChatAdapter;
  soket: ChatSoket;
  tersambung: boolean;
  judul: string;
  subjudul?: ReactNode;
  aksi?: ReactNode;
  banner?: ReactNode;
  onKembali?: () => void;
  templates?: TemplateChat[];
  onKelolaTemplate?: () => void;
  lampiranTipe?: ("image" | "pdf")[];
  lampiranMaksMb?: number;
  bisaKirim?: boolean;
  catatanNonaktif?: ReactNode;
  onStatus?: (status: StatusChat, batasAt?: string | null) => void;
  onVideo?: () => void;
  className?: string;
}) {
  const lawan: PeranChat = peran === "DOKTER" ? "PASIEN" : "DOKTER";
  const [pesan, setPesan] = useState<PesanChat[]>([]);
  const [tertunda, setTertunda] = useState<Tertunda[]>([]);
  const [adaLagi, setAdaLagi] = useState(false);
  const [memuat, setMemuat] = useState(true);
  const [galatMuat, setGalatMuat] = useState<string | null>(null);
  const [memuatLama, setMemuatLama] = useState(false);
  const [online, setOnline] = useState(false);
  const [mengetik, setMengetik] = useState(false);
  const [teks, setTeks] = useState("");
  const [menuLampiran, setMenuLampiran] = useState(false);
  const [menuTemplate, setMenuTemplate] = useState(false);
  const [viewer, setViewer] = useState<{ open: boolean; index: number }>({ open: false, index: 0 });
  const [terlihat, setTerlihat] = useState(true);
  const [adaBaru, setAdaBaru] = useState(false);

  const gulirRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const kameraRef = useRef<HTMLInputElement>(null);
  const galeriRef = useRef<HTMLInputElement>(null);
  const dokumenRef = useRef<HTMLInputElement>(null);
  const dekatBawah = useRef(true);
  const pulihkan = useRef<number | null>(null);
  const keBawah = useRef(false);
  const ketikTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ketikTerkirim = useRef(false);
  const lawanKetikTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tandaTerkirim = useRef({ dibaca: 0, diterima: 0 });
  const adapterRef = useRef(adapter);
  useEffect(() => {
    adapterRef.current = adapter;
  });
  const onStatusRef = useRef(onStatus);
  const onVideoRef = useRef(onVideo);
  useEffect(() => {
    onStatusRef.current = onStatus;
    onVideoRef.current = onVideo;
  });

  const aktif = STATUS_CHAT_AKTIF.includes(status) && bisaKirim;

  // ---- muat awal & isi celah setelah menyambung ulang ----------------------------------------------
  const muatTerbaru = useCallback(async (awal: boolean) => {
    try {
      const r = await adapterRef.current.muatPesan();
      setPesan((l) => (awal ? r.items : gabungPesan(l, r.items)));
      if (awal) setAdaLagi(r.ada_lagi);
      setGalatMuat(null);
      keBawah.current = awal || dekatBawah.current;
    } catch (e) {
      if (awal) setGalatMuat(e instanceof Error ? e.message : "Gagal memuat chat");
    } finally {
      if (awal) setMemuat(false);
    }
  }, []);

  useEffect(() => {
    tandaTerkirim.current = { dibaca: 0, diterima: 0 };
    void muatTerbaru(true);
  }, [sesiId, muatTerbaru]);

  // ---- realtime -----------------------------------------------------------------------------------
  useEffect(() => {
    const gabungRoom = () => {
      if (peran !== "DOKTER") return;
      soket.emit("chat:gabung", { sesi_id: sesiId }, (r) => {
        const h = r as { ok?: boolean; pasien_online?: boolean };
        if (h?.ok) setOnline(Boolean(h.pasien_online));
      });
    };
    gabungRoom();
    const lepas = [
      soket.on("sambung", () => {
        gabungRoom();
        void muatTerbaru(false);
      }),
      soket.on<PesanChat>("chat:pesan", (p) => {
        if (p.sesi_id !== sesiId) return;
        if (p.pengirim === peran && p.klien_id) setTertunda((l) => l.filter((t) => t.klien_id !== p.klien_id));
        if (p.pengirim === lawan) {
          setMengetik(false);
          if (!dekatBawah.current) setAdaBaru(true);
        }
        keBawah.current = dekatBawah.current || p.pengirim === peran;
        setPesan((l) => gabungPesan(l, [p]));
      }),
      soket.on<{ sesi_id: number; pengirim: string; jenis: "diterima" | "dibaca"; sampai_id: number; at: string }>("chat:tanda", (d) => {
        if (d.sesi_id !== sesiId) return;
        setPesan((l) =>
          l.map((p) =>
            p.pengirim === d.pengirim && p.id <= d.sampai_id
              ? { ...p, diterima_at: p.diterima_at ?? d.at, dibaca_at: d.jenis === "dibaca" ? (p.dibaca_at ?? d.at) : p.dibaca_at }
              : p,
          ),
        );
      }),
      soket.on<{ sesi_id: number; peran: string; ketik: boolean }>("chat:ketik", (d) => {
        if (d.sesi_id !== sesiId || d.peran === peran) return;
        setMengetik(d.ketik);
        if (lawanKetikTimer.current) clearTimeout(lawanKetikTimer.current);
        if (d.ketik) lawanKetikTimer.current = setTimeout(() => setMengetik(false), 7000);
      }),
      soket.on<{ sesi_id: number; peran: string; online: boolean }>("chat:hadir", (d) => {
        if (d.sesi_id === sesiId && d.peran === lawan) setOnline(d.online);
      }),
      soket.on<{ sesi_id: number; status: StatusChat; batas_at?: string | null }>("chat:status", (d) => {
        if (d.sesi_id === sesiId) onStatusRef.current?.(d.status, d.batas_at);
      }),
      soket.on<{ sesi_id: number }>("chat:video", (d) => {
        if (d.sesi_id === sesiId) onVideoRef.current?.();
      }),
    ];
    return () => {
      lepas.forEach((f) => f());
      if (peran === "DOKTER") soket.emit("chat:tinggal", { sesi_id: sesiId });
      if (lawanKetikTimer.current) clearTimeout(lawanKetikTimer.current);
      setOnline(false);
      setMengetik(false);
    };
  }, [soket, sesiId, peran, lawan, muatTerbaru]);

  // ---- centang diterima / dibaca atas pesan lawan --------------------------------------------------
  useEffect(() => {
    const ubah = () => setTerlihat(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", ubah);
    window.addEventListener("focus", ubah);
    return () => {
      document.removeEventListener("visibilitychange", ubah);
      window.removeEventListener("focus", ubah);
    };
  }, []);
  const maksLawan = useMemo(() => {
    let dibaca = 0;
    let diterima = 0;
    for (const p of pesan) {
      if (p.pengirim !== lawan) continue;
      if (!p.dibaca_at) dibaca = Math.max(dibaca, p.id);
      if (!p.diterima_at) diterima = Math.max(diterima, p.id);
    }
    return { dibaca, diterima };
  }, [pesan, lawan]);
  useEffect(() => {
    if (!bisaKirim) return;
    const t = tandaTerkirim.current;
    if (terlihat && maksLawan.dibaca > t.dibaca) {
      t.dibaca = maksLawan.dibaca;
      t.diterima = Math.max(t.diterima, maksLawan.dibaca);
      void adapterRef.current.tandai("dibaca", maksLawan.dibaca).catch(() => (t.dibaca = 0));
    } else if (!terlihat && maksLawan.diterima > t.diterima) {
      t.diterima = maksLawan.diterima;
      void adapterRef.current.tandai("diterima", maksLawan.diterima).catch(() => (t.diterima = 0));
    }
  }, [maksLawan, terlihat, bisaKirim]);

  // ---- gulir --------------------------------------------------------------------------------------
  useLayoutEffect(() => {
    const el = gulirRef.current;
    if (!el) return;
    if (pulihkan.current != null) {
      el.scrollTop = el.scrollHeight - pulihkan.current;
      pulihkan.current = null;
    } else if (keBawah.current) {
      el.scrollTop = el.scrollHeight;
      keBawah.current = false;
      setAdaBaru(false);
    }
  }, [pesan, tertunda, memuat]);

  const muatLebihLama = async () => {
    const el = gulirRef.current;
    if (!el || memuatLama || !adaLagi || !pesan.length) return;
    setMemuatLama(true);
    try {
      const r = await adapter.muatPesan(pesan[0].id);
      pulihkan.current = el.scrollHeight - el.scrollTop;
      setPesan((l) => gabungPesan(l, r.items));
      setAdaLagi(r.ada_lagi);
    } catch {
      toast.error("Gagal memuat pesan lama");
    } finally {
      setMemuatLama(false);
    }
  };
  const onGulir = () => {
    const el = gulirRef.current;
    if (!el) return;
    dekatBawah.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (dekatBawah.current) setAdaBaru(false);
    if (el.scrollTop < 80) void muatLebihLama();
  };
  const gulirKeBawah = () => {
    const el = gulirRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    setAdaBaru(false);
  };

  // ---- mengetik -----------------------------------------------------------------------------------
  const kabarKetik = (ketik: boolean) => {
    if (ketik === ketikTerkirim.current) return;
    ketikTerkirim.current = ketik;
    soket.emit("chat:ketik", { sesi_id: sesiId, ketik });
  };
  const ubahTeks = (v: string) => {
    setTeks(v);
    if (!aktif) return;
    if (v.trim()) kabarKetik(true);
    if (ketikTimer.current) clearTimeout(ketikTimer.current);
    ketikTimer.current = setTimeout(() => kabarKetik(false), 4000);
  };
  useEffect(() => () => {
    if (ketikTimer.current) clearTimeout(ketikTimer.current);
  }, []);
  // Kotak tulis tumbuh mengikuti isi (maks. ±6 baris).
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [teks]);

  // ---- kirim --------------------------------------------------------------------------------------
  const prosesTertunda = async (t: Tertunda) => {
    setTertunda((l) => l.map((x) => (x.klien_id === t.klien_id ? { ...x, gagal: undefined, progres: t.file ? 0 : undefined } : x)));
    try {
      const p = t.file
        ? await adapterRef.current.kirimBerkas(t.file, t.klien_id, (persen) => setTertunda((l) => l.map((x) => (x.klien_id === t.klien_id ? { ...x, progres: persen } : x))))
        : await adapterRef.current.kirimTeks(t.teks ?? "", t.klien_id);
      setPesan((l) => gabungPesan(l, [p]));
      setTertunda((l) => l.filter((x) => x.klien_id !== t.klien_id));
      if (t.pratinjau) URL.revokeObjectURL(t.pratinjau);
    } catch (e) {
      const pesanGalat = e instanceof Error ? e.message : "Gagal mengirim";
      const tetap = (e as { status?: number })?.status;
      // 4xx selain jaringan = ditolak server (mis. sesi berakhir/berkas tidak sah) → tampilkan alasannya.
      if (tetap && tetap >= 400 && tetap < 500) toast.error(pesanGalat);
      setTertunda((l) => l.map((x) => (x.klien_id === t.klien_id ? { ...x, gagal: pesanGalat, progres: undefined } : x)));
    }
  };

  const kirimTeks = () => {
    const isi = teks.trim();
    if (!isi || !aktif) return;
    if (isi.length > 4000) {
      toast.error("Pesan terlalu panjang (maks. 4000 karakter)");
      return;
    }
    setTeks("");
    kabarKetik(false);
    const t: Tertunda = { klien_id: buatKlienId(), jenis: "TEKS", teks: isi, dikirim_at: sekarangStr() };
    keBawah.current = true;
    setTertunda((l) => [...l, t]);
    void prosesTertunda(t);
    inputRef.current?.focus();
  };

  const pilihBerkas = async (f: File | undefined) => {
    setMenuLampiran(false);
    if (!f || !aktif) return;
    const pdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
    const gambar = !pdf && (f.type.startsWith("image/") || /\.(heic|heif|jpe?g|png|webp)$/i.test(f.name));
    if ((pdf && !lampiranTipe.includes("pdf")) || (gambar && !lampiranTipe.includes("image")) || (!pdf && !gambar)) {
      toast.error(`Jenis berkas tidak diizinkan. Kirim ${lampiranTipe.map((x) => (x === "image" ? "foto/gambar" : "PDF")).join(" atau ")}.`);
      return;
    }
    if (f.type === "image/svg+xml" || /\.svg$/i.test(f.name)) {
      toast.error("Gambar SVG tidak diizinkan");
      return;
    }
    let berkas = f;
    if (gambar) {
      try {
        berkas = await kompresGambar(f, { maksByte: lampiranMaksMb * 1024 * 1024 * 0.95 });
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Gambar tidak dapat diproses");
        return;
      }
    }
    if (berkas.size > lampiranMaksMb * 1024 * 1024) {
      toast.error(`Ukuran berkas maksimal ${lampiranMaksMb} MB`);
      return;
    }
    const t: Tertunda = {
      klien_id: buatKlienId(),
      jenis: gambar ? "GAMBAR" : "DOKUMEN",
      teks: null,
      file: berkas,
      pratinjau: gambar ? URL.createObjectURL(berkas) : undefined,
      progres: 0,
      dikirim_at: sekarangStr(),
    };
    keBawah.current = true;
    setTertunda((l) => [...l, t]);
    void prosesTertunda(t);
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !pakaiLayarSentuh()) {
      e.preventDefault();
      kirimTeks();
    }
  };

  // ---- lampiran untuk penampil ---------------------------------------------------------------------
  const berkasViewer: (MediaFile & { id: number })[] = useMemo(
    () =>
      pesan
        .filter((p) => p.lampiran)
        .map((p) => ({ id: p.lampiran!.id, url: adapter.urlLampiran(p.lampiran!.id), name: p.lampiran!.nama, mime: p.lampiran!.mime, caption: `${p.pengirim === "DOKTER" ? "Dokter" : "Pasien"} · ${jam(p.dikirim_at)}` })),
    [pesan, adapter],
  );
  const bukaViewer = (lampiranId: number) => {
    const i = berkasViewer.findIndex((b) => b.id === lampiranId);
    if (i >= 0) setViewer({ open: true, index: i });
  };

  // ---- tampilan -----------------------------------------------------------------------------------
  const statusLawan = mengetik ? "sedang mengetik…" : online ? "online" : null;

  return (
    <div className={cn("flex h-full min-h-0 flex-col bg-surface-2/50", className)}>
      {/* Kepala */}
      <div className="flex items-center gap-2 border-b border-border bg-surface px-2 py-2 sm:px-3">
        {onKembali && (
          <button type="button" onClick={onKembali} className="grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-surface-2" aria-label="Kembali">
            <ArrowLeft className="size-5" />
          </button>
        )}
        <div className="relative shrink-0">
          <div className="grid size-10 place-items-center rounded-full bg-primary-soft text-sm font-bold text-primary-700 dark:text-primary-300">{inisial(judul)}</div>
          <span className={cn("absolute bottom-0 right-0 size-3 rounded-full ring-2 ring-surface", online ? "bg-success" : "bg-border-strong")} aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold leading-tight">{judul}</p>
          <p className={cn("truncate text-xs", statusLawan ? "text-success" : "text-muted")}>{statusLawan ?? subjudul}</p>
        </div>
        {!tersambung && (
          <span className="hidden items-center gap-1 text-[11px] text-warning sm:inline-flex" title="Menyambung ulang ke server realtime">
            <Loader2 className="size-3 animate-spin" /> Menyambung…
          </span>
        )}
        {aksi && <div className="flex shrink-0 items-center gap-1">{aksi}</div>}
      </div>
      {banner}

      {/* Pesan */}
      <div className="relative min-h-0 flex-1">
        <div ref={gulirRef} onScroll={onGulir} className="scrollbar-thin h-full overflow-y-auto px-3 py-3 sm:px-5" aria-live="polite">
          {memuat ? (
            <div className="grid h-full place-items-center text-muted">
              <Loader2 className="size-6 animate-spin" />
            </div>
          ) : galatMuat ? (
            <div className="grid h-full place-items-center p-6 text-center text-sm text-danger">
              <div>
                <p>{galatMuat}</p>
                <button type="button" className="mt-2 font-semibold text-primary-600" onClick={() => { setMemuat(true); void muatTerbaru(true); }}>
                  Coba lagi
                </button>
              </div>
            </div>
          ) : (
            <>
              {adaLagi && (
                <div className="mb-2 flex justify-center">
                  <button type="button" onClick={() => void muatLebihLama()} className="rounded-full bg-surface px-3 py-1 text-xs text-muted shadow-soft">
                    {memuatLama ? <Loader2 className="size-3.5 animate-spin" /> : "Muat pesan sebelumnya"}
                  </button>
                </div>
              )}
              {!pesan.length && !tertunda.length && <p className="mt-10 text-center text-sm text-muted">Belum ada pesan.</p>}
              {pesan.map((p, i) => {
                const pemisah = i === 0 || pesan[i - 1].dikirim_at.slice(0, 10) !== p.dikirim_at.slice(0, 10);
                return (
                  <Fragment key={p.id}>
                    {pemisah && <PemisahTanggal teks={labelTanggal(p.dikirim_at)} />}
                    <Gelembung p={p} milikSaya={p.pengirim === peran} peran={peran} urlLampiran={adapter.urlLampiran} onBuka={bukaViewer} />
                  </Fragment>
                );
              })}
              {tertunda.map((t) => (
                <GelembungTertunda key={t.klien_id} t={t} onUlang={() => void prosesTertunda(t)} />
              ))}
              {mengetik && (
                <div className="mb-1 flex">
                  <div className="rounded-2xl rounded-bl-sm bg-surface px-3 py-2 shadow-soft">
                    <span className="flex gap-1" aria-label="sedang mengetik">
                      {[0, 1, 2].map((i) => (
                        <span key={i} className="size-1.5 animate-bounce rounded-full bg-muted" style={{ animationDelay: `${i * 150}ms` }} />
                      ))}
                    </span>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
        {adaBaru && (
          <button type="button" onClick={gulirKeBawah} className="absolute bottom-3 right-4 inline-flex items-center gap-1 rounded-full bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white shadow-pop">
            <ArrowDown className="size-3.5" /> Pesan baru
          </button>
        )}
      </div>

      {/* Komposer */}
      {aktif ? (
        <div className="relative border-t border-border bg-surface px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2">
          {menuLampiran && (
            <div className="absolute bottom-full left-2 mb-2 w-56 overflow-hidden rounded-xl border border-border bg-surface shadow-pop">
              {lampiranTipe.includes("image") && (
                <>
                  <MenuItem icon={<Camera />} label="Kamera" onClick={() => kameraRef.current?.click()} />
                  <MenuItem icon={<ImageIcon />} label="Foto / galeri" onClick={() => galeriRef.current?.click()} />
                </>
              )}
              {lampiranTipe.includes("pdf") && <MenuItem icon={<FileText />} label="Dokumen PDF" onClick={() => dokumenRef.current?.click()} />}
              <p className="border-t border-border px-3 py-1.5 text-[11px] text-muted">Maks. {lampiranMaksMb} MB · foto dikompres otomatis</p>
            </div>
          )}
          {menuTemplate && templates && (
            <div className="absolute bottom-full left-2 right-2 mb-2 max-h-72 overflow-y-auto rounded-xl border border-border bg-surface shadow-pop sm:right-auto sm:w-96">
              <div className="flex items-center justify-between border-b border-border px-3 py-2">
                <p className="text-xs font-bold uppercase tracking-wide text-muted">Balasan cepat</p>
                {onKelolaTemplate && (
                  <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-primary-600" onClick={() => { setMenuTemplate(false); onKelolaTemplate(); }}>
                    <Settings2 className="size-3.5" /> Kelola
                  </button>
                )}
              </div>
              {!templates.length && <p className="px-3 py-3 text-sm text-muted">Belum ada template.</p>}
              {templates.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className="block w-full border-b border-border/60 px-3 py-2 text-left last:border-0 hover:bg-surface-2"
                  onClick={() => {
                    setMenuTemplate(false);
                    ubahTeks(teks ? `${teks.trimEnd()} ${t.teks}` : t.teks);
                    inputRef.current?.focus();
                  }}
                >
                  <p className="text-sm font-semibold">{t.judul}</p>
                  <p className="line-clamp-2 text-xs text-muted">{t.teks}</p>
                </button>
              ))}
            </div>
          )}
          <div className="flex items-end gap-1.5">
            {lampiranTipe.length > 0 && (
              <button
                type="button"
                className="grid size-10 shrink-0 place-items-center rounded-full text-muted hover:bg-surface-2"
                aria-label="Lampirkan"
                onClick={() => {
                  setMenuTemplate(false);
                  setMenuLampiran((v) => !v);
                }}
              >
                <Paperclip className="size-5" />
              </button>
            )}
            {templates && (
              <button
                type="button"
                className="grid size-10 shrink-0 place-items-center rounded-full text-muted hover:bg-surface-2"
                aria-label="Balasan cepat"
                title="Balasan cepat"
                onClick={() => {
                  setMenuLampiran(false);
                  setMenuTemplate((v) => !v);
                }}
              >
                <Zap className="size-5" />
              </button>
            )}
            <textarea
              ref={inputRef}
              value={teks}
              onChange={(e) => ubahTeks(e.target.value)}
              onKeyDown={onKey}
              onFocus={() => {
                setMenuLampiran(false);
                setMenuTemplate(false);
              }}
              rows={1}
              maxLength={4000}
              placeholder="Tulis pesan…"
              aria-label="Tulis pesan"
              className="max-h-36 min-h-10 flex-1 resize-none rounded-2xl border border-border bg-surface-2/60 px-3.5 py-2 text-[15px] leading-snug outline-none focus:border-primary-400"
            />
            <button
              type="button"
              onClick={kirimTeks}
              disabled={!teks.trim()}
              className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-600 text-white transition-opacity disabled:opacity-40"
              aria-label="Kirim"
            >
              <SendHorizontal className="size-5" />
            </button>
          </div>
          <input ref={kameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { void pilihBerkas(e.target.files?.[0]); e.target.value = ""; }} />
          <input ref={galeriRef} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" className="hidden" onChange={(e) => { void pilihBerkas(e.target.files?.[0]); e.target.value = ""; }} />
          <input ref={dokumenRef} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => { void pilihBerkas(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
      ) : (
        <div className="border-t border-border bg-surface px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 text-center text-sm text-muted">
          {catatanNonaktif ?? (status === "TERJADWAL" ? "Ruang chat belum dibuka." : "Sesi chat telah berakhir. Riwayat chat tetap dapat dibaca.")}
        </div>
      )}

      <MediaViewer files={berkasViewer} index={viewer.index} open={viewer.open} onOpenChange={(o) => setViewer((v) => ({ ...v, open: o }))} />
    </div>
  );
}

function MenuItem({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-surface-2 [&_svg]:size-4.5 [&_svg]:text-primary-600">
      {icon} {label}
    </button>
  );
}

function PemisahTanggal({ teks }: { teks: string }) {
  return (
    <div className="my-3 flex justify-center">
      <span className="rounded-full bg-surface px-3 py-0.5 text-[11px] font-semibold text-muted shadow-soft">{teks}</span>
    </div>
  );
}

function Centang({ p }: { p: PesanChat }) {
  if (p.dibaca_at) return <CheckCheck className="size-3.5 text-sky-300" aria-label="Dibaca" />;
  if (p.diterima_at) return <CheckCheck className="size-3.5 opacity-80" aria-label="Diterima" />;
  return <Check className="size-3.5 opacity-80" aria-label="Terkirim" />;
}

function Gelembung({ p, milikSaya, peran, urlLampiran, onBuka }: { p: PesanChat; milikSaya: boolean; peran: PeranChat; urlLampiran: ChatAdapter["urlLampiran"]; onBuka: (lampiranId: number) => void }) {
  if (p.pengirim === "SISTEM") {
    return (
      <div className="my-2 flex justify-center">
        <p className="max-w-[90%] whitespace-pre-wrap rounded-xl bg-warning-soft/70 px-3 py-1.5 text-center text-xs text-fg/80">{p.teks}</p>
      </div>
    );
  }
  return (
    <div className={cn("mb-1 flex", milikSaya ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[82%] rounded-2xl px-2.5 py-1.5 shadow-soft sm:max-w-[70%]",
          milikSaya ? "rounded-br-sm bg-primary-600 text-white" : "rounded-bl-sm bg-surface text-fg",
        )}
      >
        {!milikSaya && peran === "DOKTER" && p.oleh_wali && <p className="mb-0.5 text-[11px] font-semibold text-accent-500">Keluarga/wali pasien</p>}
        {p.lampiran && p.jenis === "GAMBAR" && (
          <button type="button" onClick={() => onBuka(p.lampiran!.id)} className="-mx-1 mb-1 block overflow-hidden rounded-xl">
            {/* eslint-disable-next-line @next/next/no-img-element -- lampiran terproteksi (cookie), bukan aset statis */}
            <img src={urlLampiran(p.lampiran.id)} alt={p.lampiran.nama} loading="lazy" className="max-h-72 w-full max-w-[260px] bg-black/5 object-cover" />
          </button>
        )}
        {p.lampiran && p.jenis === "DOKUMEN" && (
          <button type="button" onClick={() => onBuka(p.lampiran!.id)} className={cn("mb-1 flex w-full items-center gap-2 rounded-xl p-2 text-left", milikSaya ? "bg-white/15" : "bg-surface-2")}>
            <FileText className="size-8 shrink-0" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{p.lampiran.nama}</span>
              <span className="text-[11px] opacity-80">PDF · {ukuranBerkas(p.lampiran.ukuran)}</span>
            </span>
          </button>
        )}
        {p.teks && <p className="whitespace-pre-wrap break-words px-1 text-[15px] leading-snug">{p.teks}</p>}
        <p className={cn("mt-0.5 flex items-center justify-end gap-1 px-1 text-[10.5px]", milikSaya ? "text-white/75" : "text-muted")}>
          {jam(p.dikirim_at)}
          {milikSaya && <Centang p={p} />}
        </p>
      </div>
    </div>
  );
}

function GelembungTertunda({ t, onUlang }: { t: Tertunda; onUlang: () => void }) {
  return (
    <div className="mb-1 flex justify-end">
      <div className={cn("max-w-[82%] rounded-2xl rounded-br-sm px-2.5 py-1.5 shadow-soft sm:max-w-[70%]", t.gagal ? "bg-danger-soft text-fg" : "bg-primary-600/85 text-white")}>
        {t.pratinjau && (
          // eslint-disable-next-line @next/next/no-img-element -- pratinjau lokal (blob:)
          <img src={t.pratinjau} alt="" className="-mx-1 mb-1 max-h-72 w-full max-w-[260px] rounded-xl object-cover opacity-80" />
        )}
        {t.jenis === "DOKUMEN" && t.file && (
          <p className="mb-1 flex items-center gap-2 text-sm">
            <FileText className="size-5" /> {t.file.name}
          </p>
        )}
        {t.teks && <p className="whitespace-pre-wrap break-words px-1 text-[15px] leading-snug">{t.teks}</p>}
        <p className="mt-0.5 flex items-center justify-end gap-1 px-1 text-[10.5px] opacity-80">
          {t.gagal ? (
            <button type="button" onClick={onUlang} className="inline-flex items-center gap-1 font-semibold text-danger">
              <AlertCircle className="size-3.5" /> Gagal terkirim — ketuk untuk coba lagi
            </button>
          ) : (
            <>
              {t.progres != null && t.progres < 100 ? `${t.progres}%` : null}
              <Clock className="size-3" aria-label="Mengirim" />
            </>
          )}
        </p>
      </div>
    </div>
  );
}
