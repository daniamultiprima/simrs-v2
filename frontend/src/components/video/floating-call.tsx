"use client";

/**
 * JENDELA PANGGILAN VIDEO MELAYANG (picture-in-picture) — dipasang SEKALI di kerangka aplikasi
 * (petugas) / kerangka portal (pasien), sehingga panggilan tetap tampil & berjalan saat berpindah halaman:
 * dokter menulis CPPT/diagnosis/e-resep di RME, pasien membuka hasil lab/resep/riwayat/tagihan.
 *
 * Desktop: jendela dapat digeser (tarik judul), diubah ukurannya (sudut kanan bawah), dikecilkan menjadi
 * bilah kendali. Ponsel: menempel di atas layar (konten digeser ke bawah) dan dapat diciutkan menjadi
 * gelembung kecil. Suara lawan diputar elemen <audio> tersendiri → tetap terdengar saat diciutkan.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import Link from "next/link";
import { Loader2, Maximize2, Mic, MicOff, Minimize2, MoveDiagonal2, PhoneOff, RefreshCw, SwitchCamera, UserRound, Video, VideoOff, Volume2, VolumeX, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { TEKS_KUALITAS, type KeadaanPanggilan } from "./call-engine";
import { lupakanPanggilanTersimpan, panggilanTersimpanMentah, setTampilan, tutupPanggilan, useKeadaanPanggilan, usePanggilanAktif, type MetaPanggilan, type PanggilanAktif } from "./call-store";

export type AksiPanggilan = (p: { keadaan: KeadaanPanggilan; meta: MetaPanggilan; aktif: PanggilanAktif; ringkas: boolean }) => ReactNode;

type Props = {
  /** Tombol tambahan khusus konteks (dokter: Buka RME/Selesaikan sesi; pasien: Hasil/Resep/Riwayat). */
  aksi?: AksiPanggilan;
  /** Panggilan terputus karena halaman dimuat ulang → sambung lagi (memanggil endpoint gabung). */
  sambungLagi?: (meta: MetaPanggilan) => Promise<void>;
  /** Jarak gelembung dari bawah layar di ponsel (mis. di atas navigasi bawah portal). */
  bawahGelembung?: number;
  /** Peran pengguna kerangka ini — tawaran "Sambung lagi" hanya untuk panggilan berperan sama. */
  peran?: MetaPanggilan["peran"];
};

const KUNCI_POSISI = "simrs-panggilan-posisi";
const LEBAR_AWAL = 360;
const LEBAR_MIN = 260;
const LEBAR_MAKS = 760;

function useLayarKecil() {
  return useSyncExternalStore(
    (fn) => {
      const mq = window.matchMedia("(max-width: 639px)");
      mq.addEventListener("change", fn);
      return () => mq.removeEventListener("change", fn);
    },
    () => window.matchMedia("(max-width: 639px)").matches,
    () => false,
  );
}

const inisial = (nama: string) =>
  nama
    .replace(/^(dr|drg|ns|bd)\.?\s+/i, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((k) => k[0]?.toUpperCase() ?? "")
    .join("") || "?";

function durasi(ms: number) {
  const d = Math.max(0, Math.floor(ms / 1000));
  const j = Math.floor(d / 3600);
  const m = Math.floor((d % 3600) / 60);
  const s = d % 60;
  return `${j ? `${j}:` : ""}${String(m).padStart(j ? 2 : 1, "0")}:${String(s).padStart(2, "0")}`;
}

/** Elemen video untuk MediaStream (selalu muted — suara lewat <audio>). */
function VideoStream({ stream, versi, cermin, className }: { stream: MediaStream | null; versi?: number; cermin?: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (v.srcObject !== stream) v.srcObject = stream;
    else if (stream && v.videoWidth === 0) {
      // Track baru ditambahkan ke stream yang sama (Safari tidak selalu memuat ulang sendiri).
      v.srcObject = null;
      v.srcObject = stream;
    }
    if (stream) void v.play().catch(() => {});
  }, [stream, versi]);
  return <video ref={ref} autoPlay playsInline muted className={className} style={cermin ? { transform: "scaleX(-1)" } : undefined} />;
}

function TombolBulat({ label, aktif = true, bahaya, onClick, disabled, children }: { label: string; aktif?: boolean; bahaya?: boolean; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={bahaya ? undefined : !aktif}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "grid size-10 shrink-0 place-items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-40 [&_svg]:size-[18px]",
        bahaya ? "bg-red-600 text-white hover:bg-red-700" : aktif ? "bg-white/12 text-white hover:bg-white/20" : "bg-white text-slate-900 hover:bg-white/90",
      )}
    >
      {children}
    </button>
  );
}

function IndikatorSinyal({ k }: { k: KeadaanPanggilan }) {
  if (k.status !== "terhubung" || !k.kualitas) return null;
  const warna = k.kualitas === "baik" ? "bg-emerald-400" : k.kualitas === "sedang" ? "bg-amber-400" : "bg-red-500";
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap" title={k.rttMs != null ? `Jeda ±${k.rttMs} ms${k.relay ? " · lewat server relai (TURN)" : ""}` : undefined}>
      <span className={cn("size-2 rounded-full", warna)} />
      {TEKS_KUALITAS[k.kualitas]}
      {k.relay && <span className="text-white/50">· relai</span>}
    </span>
  );
}

export function FloatingCall({ aksi, sambungLagi, bawahGelembung = 16, peran }: Props) {
  const aktif = usePanggilanAktif();
  const k = useKeadaanPanggilan(aktif?.mesin);
  if (!aktif || !k) return sambungLagi ? <TawaranSambungLagi sambungLagi={sambungLagi} peran={peran} /> : null;
  return <JendelaPanggilan key={aktif.id} aktif={aktif} k={k} aksi={aksi} bawahGelembung={bawahGelembung} />;
}

function JendelaPanggilan({ aktif, k, aksi, bawahGelembung }: { aktif: PanggilanAktif; k: KeadaanPanggilan; aksi?: AksiPanggilan; bawahGelembung: number }) {
  const { mesin, meta, tampilan } = aktif;
  const kecilLayar = useLayarKecil();
  const ref = useRef<HTMLElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const berakhir = k.status === "berakhir";
  // Jendela hanya dirender di klien (store kosong saat SSR) → posisi awal aman dibaca dari window/localStorage.
  const [pos, setPos] = useState<{ x: number; y: number; w: number } | null>(() => {
    if (typeof window === "undefined") return null;
    let awal: { x: number; y: number; w: number } | null = null;
    try {
      awal = JSON.parse(localStorage.getItem(KUNCI_POSISI) ?? "null");
    } catch {
      awal = null;
    }
    const w = Math.min(awal?.w ?? LEBAR_AWAL, LEBAR_MAKS, window.innerWidth - 16);
    const p = awal ?? { w, x: window.innerWidth - w - 24, y: window.innerHeight - (w * 0.75 + 170) - 24 };
    return { w, x: Math.max(8, Math.min(p.x, window.innerWidth - w - 8)), y: Math.max(8, Math.min(p.y, window.innerHeight - (w * 0.75 + 150) - 8)) };
  });
  const [kini, setKini] = useState(() => Date.now());

  // ---- suara lawan bicara ----
  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    if (a.srcObject !== k.remote) a.srcObject = k.remote;
    a.muted = !k.speaker;
    if (k.remote && k.speaker) {
      a.play()
        .then(() => mesin.setPerluKetuk(false))
        .catch((e: unknown) => {
          if ((e as { name?: string })?.name === "NotAllowedError") mesin.setPerluKetuk(true);
        });
    }
  }, [k.remote, k.versiRemote, k.speaker, mesin]);
  const nyalakanSuara = () => {
    void audioRef.current?.play().then(() => mesin.setPerluKetuk(false)).catch(() => {});
  };

  // ---- penghitung durasi ----
  useEffect(() => {
    if (!k.mulaiTerhubung || berakhir) return;
    const t = setInterval(() => setKini(Date.now()), 1000);
    return () => clearInterval(t);
  }, [k.mulaiTerhubung, berakhir]);

  // ---- cegah tab tertutup tak sengaja saat panggilan berjalan ----
  useEffect(() => {
    if (berakhir) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [berakhir]);

  // ---- posisi & ukuran (desktop) ----
  const jepit = useCallback((p: { x: number; y: number; w: number }) => {
    const w = Math.min(Math.max(p.w, LEBAR_MIN), Math.min(LEBAR_MAKS, window.innerWidth - 16));
    const h = ref.current?.offsetHeight ?? w * 0.75 + 150;
    return { w, x: Math.min(Math.max(p.x, 8), Math.max(8, window.innerWidth - w - 8)), y: Math.min(Math.max(p.y, 8), Math.max(8, window.innerHeight - h - 8)) };
  }, []);
  useEffect(() => {
    if (kecilLayar) return;
    const h = () => setPos((p) => (p ? jepit(p) : p));
    window.addEventListener("resize", h);
    return () => window.removeEventListener("resize", h);
  }, [kecilLayar, jepit]);
  // Tinggi berubah (kecil ↔ penuh, baris aksi) → jaga tetap di dalam layar.
  useEffect(() => {
    if (kecilLayar || !ref.current) return;
    const ro = new ResizeObserver(() => setPos((p) => (p ? jepit(p) : p)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [kecilLayar, jepit, tampilan]);
  const simpanPosisi = (p: { x: number; y: number; w: number }) => {
    try {
      localStorage.setItem(KUNCI_POSISI, JSON.stringify(p));
    } catch {
      /* abaikan */
    }
  };
  const seret = (e: ReactPointerEvent<HTMLElement>, mode: "geser" | "ukur") => {
    if (kecilLayar || !pos || e.button !== 0) return;
    if (mode === "geser" && (e.target as HTMLElement).closest("button,a,input")) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const awal = { ...pos, cx: e.clientX, cy: e.clientY };
    let akhir = pos;
    const gerak = (ev: PointerEvent) => {
      const dx = ev.clientX - awal.cx;
      const dy = ev.clientY - awal.cy;
      akhir = jepit(mode === "geser" ? { w: awal.w, x: awal.x + dx, y: awal.y + dy } : { x: awal.x, y: awal.y, w: awal.w + dx });
      setPos(akhir);
    };
    const lepas = () => {
      el.removeEventListener("pointermove", gerak);
      el.removeEventListener("pointerup", lepas);
      el.removeEventListener("pointercancel", lepas);
      simpanPosisi(akhir);
    };
    el.addEventListener("pointermove", gerak);
    el.addEventListener("pointerup", lepas);
    el.addEventListener("pointercancel", lepas);
  };
  const geserPapanKetik = (e: ReactKeyboardEvent) => {
    if (kecilLayar || !pos) return;
    const d = e.shiftKey ? 40 : 12;
    const arah: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] };
    const v = arah[e.key];
    if (!v) return;
    e.preventDefault();
    const p = jepit({ ...pos, x: pos.x + v[0], y: pos.y + v[1] });
    setPos(p);
    simpanPosisi(p);
  };

  // ---- ponsel: menempel di atas → konten digeser ke bawah ----
  const dokAtas = kecilLayar && tampilan === "penuh";
  useEffect(() => {
    if (!dokAtas || !ref.current) return;
    const el = ref.current;
    const sebelum = document.body.style.paddingTop;
    const atur = () => {
      document.body.style.paddingTop = `${el.offsetHeight}px`;
    };
    atur();
    const ro = new ResizeObserver(atur);
    ro.observe(el);
    return () => {
      ro.disconnect();
      document.body.style.paddingTop = sebelum;
    };
  }, [dokAtas]);

  const remoteVideo = k.remote?.getVideoTracks()[0];
  const tampilRemote = Boolean(remoteVideo && remoteVideo.readyState === "live" && !remoteVideo.muted && k.peerKamera !== false);
  const tampilLokal = Boolean(k.lokal && k.adaVideo && k.kamera);
  const namaLawan = k.peer?.nama || meta.namaLawan || meta.judul;
  const sibuk = ["menyiapkan", "menyambung-server", "menyambung", "pulih", "tersendat"].includes(k.status);
  const teksStatus = berakhir ? "Panggilan berakhir" : k.status === "terhubung" ? (k.mulaiTerhubung ? durasi(kini - k.mulaiTerhubung) : "Terhubung") : k.pesan;
  const audio = <audio ref={audioRef} autoPlay className="hidden" />;

  // ---- gelembung (ponsel, diciutkan) ----
  if (kecilLayar && tampilan === "kecil") {
    return (
      <>
        {audio}
        <button
          type="button"
          onClick={() => setTampilan("penuh")}
          aria-label={`Panggilan video dengan ${namaLawan} — ketuk untuk membuka`}
          style={{ bottom: `calc(${bawahGelembung}px + env(safe-area-inset-bottom))` }}
          className={cn(
            "fixed right-3 z-[45] grid size-20 place-items-center overflow-hidden rounded-full bg-slate-900 text-white shadow-2xl ring-4",
            berakhir ? "ring-slate-400" : k.status === "terhubung" ? "ring-emerald-500" : k.status === "gagal" ? "ring-red-500" : "ring-amber-400 animate-pulse",
          )}
        >
          {tampilRemote ? <VideoStream stream={k.remote} versi={k.versiRemote} className="size-full object-cover" /> : <span className="text-lg font-bold">{inisial(namaLawan)}</span>}
          {k.status === "terhubung" && k.mulaiTerhubung && <span className="absolute inset-x-0 bottom-1 text-center text-[10px] font-semibold tabular-nums drop-shadow">{durasi(kini - k.mulaiTerhubung)}</span>}
          {!k.mic && <MicOff className="absolute right-2 top-2 size-3.5 rounded-full bg-red-600 p-0.5" />}
        </button>
      </>
    );
  }

  const ringkas = tampilan === "kecil"; // desktop: bilah kendali tanpa video
  const kontenAksi = aksi?.({ keadaan: k, meta, aktif, ringkas });

  return (
    <section
      ref={ref}
      role="region"
      aria-label={`Panggilan video dengan ${namaLawan}`}
      className={cn(
        "fixed z-[45] flex flex-col overflow-hidden bg-slate-950 text-white shadow-2xl print:hidden",
        kecilLayar ? "inset-x-0 top-0 border-b border-white/10 pt-[env(safe-area-inset-top)]" : "rounded-2xl border border-white/10",
        !kecilLayar && !pos && "invisible",
      )}
      style={!kecilLayar && pos ? { left: pos.x, top: pos.y, width: pos.w } : undefined}
    >
      {audio}
      {/* Judul — tarik untuk menggeser (desktop) */}
      <header
        onPointerDown={(e) => seret(e, "geser")}
        onKeyDown={geserPapanKetik}
        tabIndex={kecilLayar ? undefined : 0}
        aria-label={kecilLayar ? undefined : "Judul jendela panggilan — tarik atau gunakan tombol panah untuk memindahkan"}
        className={cn("flex items-center gap-2 bg-slate-900/90 px-3 py-2", !kecilLayar && "cursor-grab touch-none select-none active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-primary-400")}
      >
        <span className={cn("size-2.5 shrink-0 rounded-full", berakhir ? "bg-slate-500" : k.status === "terhubung" ? "bg-emerald-400" : k.status === "gagal" ? "bg-red-500" : "animate-pulse bg-amber-400")} />
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-sm font-semibold">{meta.judul}</p>
          <p className="flex items-center gap-2 truncate text-[11px] text-white/70">
            {meta.subjudul && <span className="truncate">{meta.subjudul}</span>}
            <span className={cn("shrink-0", k.status === "terhubung" && "tabular-nums")}>{k.status === "terhubung" ? teksStatus : ""}</span>
            <IndikatorSinyal k={k} />
          </p>
        </div>
        <button
          type="button"
          onClick={() => setTampilan(tampilan === "penuh" ? "kecil" : "penuh")}
          title={tampilan === "penuh" ? "Kecilkan" : "Perbesar"}
          aria-label={tampilan === "penuh" ? "Kecilkan jendela panggilan" : "Perbesar jendela panggilan"}
          className="grid size-8 place-items-center rounded-md text-white/80 hover:bg-white/10 hover:text-white"
        >
          {tampilan === "penuh" ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
        </button>
        {berakhir && (
          <button type="button" onClick={() => tutupPanggilan()} title="Tutup" aria-label="Tutup jendela panggilan" className="grid size-8 place-items-center rounded-md text-white/80 hover:bg-white/10 hover:text-white">
            <X className="size-4" />
          </button>
        )}
      </header>

      {/* Area video */}
      {!ringkas && (
        <div className={cn("relative bg-black", kecilLayar ? "h-[34vh] max-h-80" : "aspect-[4/3]")}>
          {berakhir ? (
            <div className="grid size-full place-items-center p-4 text-center">
              <div>
                <PhoneOff className="mx-auto mb-2 size-7 text-white/60" />
                <p className="font-semibold">Panggilan berakhir</p>
                <p className="mt-1 text-sm text-white/70">{k.alasanBerakhir}</p>
              </div>
            </div>
          ) : (
            <>
              <VideoStream stream={k.remote} versi={k.versiRemote} className={cn("size-full", kecilLayar ? "object-cover" : "object-contain", !tampilRemote && "invisible")} />
              {!tampilRemote && (
                <div className="absolute inset-0 grid place-items-center p-4 text-center">
                  <div>
                    <div className="mx-auto mb-2 grid size-16 place-items-center rounded-full bg-white/10 text-xl font-bold">{k.peer ? inisial(namaLawan) : <UserRound className="size-7 text-white/60" />}</div>
                    <p className="flex items-center justify-center gap-1.5 text-sm text-white/80" aria-live="polite">
                      {sibuk && <Loader2 className="size-3.5 animate-spin" />}
                      {k.status === "terhubung" ? (k.peerKamera === false || !remoteVideo ? `Kamera ${namaLawan} mati` : "Memuat video…") : k.pesan}
                    </p>
                    {k.status === "gagal" && (
                      <button type="button" onClick={() => mesin.sambungUlang()} className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-lg bg-white px-3 text-sm font-semibold text-slate-900 hover:bg-white/90">
                        <RefreshCw className="size-4" /> Sambung ulang
                      </button>
                    )}
                  </div>
                </div>
              )}
              {tampilRemote && k.status !== "terhubung" && (
                <p className="absolute inset-x-0 top-0 flex items-center gap-1.5 bg-black/55 px-3 py-1.5 text-xs" aria-live="polite">
                  {sibuk && <Loader2 className="size-3.5 animate-spin" />}
                  {k.pesan}
                </p>
              )}
              {k.peerMic === false && k.status === "terhubung" && (
                <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[11px]">
                  <MicOff className="size-3" /> {namaLawan} membisukan mikrofon
                </span>
              )}
              {/* Video sendiri (kecil) */}
              <div className="absolute bottom-2 right-2 aspect-[3/4] w-[26%] min-w-16 overflow-hidden rounded-lg border border-white/20 bg-slate-800 shadow-lg">
                {tampilLokal ? (
                  <VideoStream stream={k.lokal} cermin={k.facing === "user"} className="size-full object-cover" />
                ) : (
                  <div className="grid size-full place-items-center text-white/60">{k.adaVideo ? <VideoOff className="size-5" /> : <UserRound className="size-5" />}</div>
                )}
              </div>
              {k.perluKetuk && (
                <button type="button" onClick={nyalakanSuara} className="absolute inset-x-0 bottom-0 mx-auto mb-2 flex w-fit items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-sm font-semibold text-slate-900 shadow">
                  <Volume2 className="size-4" /> Ketuk untuk menyalakan suara
                </button>
              )}
            </>
          )}
        </div>
      )}

      {!berakhir && k.galatMedia && (
        <div className="flex items-start gap-2 bg-amber-500/15 px-3 py-2 text-xs text-amber-100">
          <p className="min-w-0 flex-1">{k.galatMedia}</p>
          <button type="button" onClick={() => void mesin.cobaMediaLagi()} className="shrink-0 font-semibold underline">
            Coba kamera lagi
          </button>
        </div>
      )}
      {ringkas && !berakhir && <p className="px-3 pt-2 text-xs text-white/70" aria-live="polite">{teksStatus}</p>}

      {/* Kendali */}
      {!berakhir && (
        <div className="flex items-center justify-center gap-2 px-3 py-2.5">
          <TombolBulat label={k.mic ? "Matikan mikrofon" : "Nyalakan mikrofon"} aktif={k.mic} disabled={!k.adaAudio} onClick={() => mesin.toggleMic()}>
            {k.mic ? <Mic /> : <MicOff />}
          </TombolBulat>
          <TombolBulat label={k.kamera ? "Matikan kamera" : "Nyalakan kamera"} aktif={k.kamera} disabled={!k.adaVideo} onClick={() => mesin.toggleKamera()}>
            {k.kamera && k.adaVideo ? <Video /> : <VideoOff />}
          </TombolBulat>
          {k.bisaGantiKamera && k.adaVideo && (
            <TombolBulat label="Ganti kamera depan/belakang" onClick={() => void mesin.gantiKamera()}>
              <SwitchCamera />
            </TombolBulat>
          )}
          <TombolBulat label={k.speaker ? "Bisukan suara lawan bicara" : "Nyalakan suara lawan bicara"} aktif={k.speaker} onClick={() => mesin.toggleSpeaker()}>
            {k.speaker ? <Volume2 /> : <VolumeX />}
          </TombolBulat>
          <TombolBulat label="Tutup panggilan (sesi tetap terbuka, dapat bergabung lagi)" bahaya onClick={() => void mesin.akhiri()}>
            <PhoneOff />
          </TombolBulat>
        </div>
      )}

      {kontenAksi && <div className={cn("flex flex-wrap items-center justify-center gap-1.5 border-t border-white/10 px-3 py-2", berakhir && "pt-3")}>{kontenAksi}</div>}

      {!kecilLayar && (
        <div
          onPointerDown={(e) => seret(e, "ukur")}
          className="absolute bottom-0 right-0 grid size-5 cursor-nwse-resize touch-none place-items-center text-white/40 hover:text-white"
          aria-hidden
        >
          <MoveDiagonal2 className="size-3" />
        </div>
      )}
    </section>
  );
}

/** Kartu kecil setelah muat ulang halaman: tawarkan menyambung lagi ke panggilan yang terputus. */
const tanpaLangganan = () => () => {};
function TawaranSambungLagi({ sambungLagi, peran }: { sambungLagi: (meta: MetaPanggilan) => Promise<void>; peran?: MetaPanggilan["peran"] }) {
  // sessionStorage hanya di klien: snapshot server null → tidak ada selisih hidrasi.
  const mentah = useSyncExternalStore(tanpaLangganan, panggilanTersimpanMentah, () => null);
  const [ditutup, setDitutup] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const meta = useMemo(() => {
    if (!mentah || mentah === ditutup) return null;
    try {
      const v = JSON.parse(mentah) as MetaPanggilan;
      return v?.sesiId && (!peran || v.peran === peran) ? v : null;
    } catch {
      return null;
    }
  }, [mentah, ditutup, peran]);
  if (!meta) return null;
  const tutup = () => {
    lupakanPanggilanTersimpan();
    setDitutup(mentah);
  };
  return (
    <div role="status" className="fixed bottom-24 right-3 z-[45] w-[min(22rem,calc(100vw-1.5rem))] rounded-2xl border border-white/10 bg-slate-900 p-3 text-sm text-white shadow-2xl sm:bottom-4 sm:right-4">
      <p className="font-semibold">Panggilan video terputus</p>
      <p className="mt-0.5 text-xs text-white/70">Halaman dimuat ulang saat panggilan dengan {meta.namaLawan || meta.judul} berlangsung.</p>
      <div className="mt-2 flex justify-end gap-2">
        <button type="button" onClick={tutup} className="h-8 rounded-lg px-3 text-xs font-semibold text-white/80 hover:bg-white/10">
          Abaikan
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await sambungLagi(meta);
              setDitutup(mentah);
            } catch {
              tutup();
            } finally {
              setBusy(false);
            }
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold hover:bg-emerald-700 disabled:opacity-60"
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Video className="size-3.5" />} Sambung lagi
        </button>
      </div>
    </div>
  );
}

/** Tombol aksi gaya jendela panggilan (untuk dipakai host). */
export function TombolAksiPanggilan({ children, onClick, href, nada = "biasa", disabled, title }: { children: ReactNode; onClick?: () => void; href?: string; nada?: "biasa" | "utama" | "sukses"; disabled?: boolean; title?: string }) {
  const cls = cn(
    "inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors disabled:opacity-50 [&_svg]:size-3.5",
    nada === "utama" ? "bg-primary-600 text-white hover:bg-primary-700" : nada === "sukses" ? "bg-emerald-600 text-white hover:bg-emerald-700" : "bg-white/10 text-white hover:bg-white/20",
  );
  // Navigasi klien (next/link) — muat ulang penuh akan memutus panggilan.
  if (href) {
    return (
      <Link href={href} className={cls} title={title} onClick={onClick}>
        {children}
      </Link>
    );
  }
  return (
    <button type="button" className={cls} onClick={onClick} disabled={disabled} title={title}>
      {children}
    </button>
  );
}
