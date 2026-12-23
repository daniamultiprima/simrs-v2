"use client";

/**
 * BINGKAI LAYAR TV — dipakai semua layar /display/*.
 *
 *  ┌ logo + nama RS + judul layar ─── [status] [suara] │ jam WIB + tanggal ┐
 *  │ [pita merah pengumuman penting]   [banner offline]                     │
 *  │                     isi (panel)                                        │
 *  └ [INFO] teks berjalan ──────────────────────────────────────────────────┘
 *
 * Fitur TV: layar penuh tanpa scrollbar, tema gelap/terang/otomatis (siang
 * terang, malam gelap), wake lock, kursor tersembunyi, geser anti burn-in,
 * muat ulang otomatis saat ganti hari / diperintah admin, indikator koneksi.
 */
import { useRef, type CSSProperties, type ReactNode } from "react";
import { AlertTriangle, Hospital, Maximize, Megaphone, WifiOff } from "lucide-react";
import { useBranding } from "@/components/providers/branding";
import { detikWib, jamAngkaWib, jamWib, tanggalWib } from "./clock";
import { useDisplayRefresh, useGeserAntiBurn, useKoneksi, useKursorDiam, useMuatUlangHarian, useMuatUlangRemote, useNow, useWakeLock, type OpsiEfektif } from "./hooks";
import type { DataInfo, Tema } from "./api";

export function temaEfektif(tema: Tema, jam: number | null) {
  if (tema !== "otomatis") return tema;
  return jam != null && jam >= 6 && jam < 18 ? "terang" : "gelap";
}

/** Ulangi teks berjalan hingga cukup panjang agar pita tidak pernah kosong. */
function ulangTeks(teks: string) {
  const n = Math.max(2, Math.ceil(220 / Math.max(1, teks.length)));
  return Array.from({ length: n }, () => teks);
}

export function LayarTV({
  judul,
  ikon,
  info,
  opsi,
  children,
  aksi,
}: {
  judul: string;
  ikon?: ReactNode;
  info: DataInfo | undefined;
  opsi: OpsiEfektif;
  children: ReactNode;
  /** Elemen tambahan di header (mis. tombol aktifkan suara). */
  aksi?: ReactNode;
}) {
  const { rumah_sakit: rs, branding } = useBranding();
  const root = useRef<HTMLDivElement>(null);
  const now = useNow(1000);
  const offline = useKoneksi();
  const p = info?.pengaturan;

  useWakeLock();
  useMuatUlangHarian();
  useMuatUlangRemote(opsi.profil);
  useKursorDiam(root);
  useDisplayRefresh("info");
  const geser = useGeserAntiBurn(p?.geser_antiburn ?? true);

  const tema = temaEfektif(opsi.tema ?? p?.tema ?? "gelap", now ? jamAngkaWib(now) : null);
  const logo = tema === "gelap" ? branding.logo_dark_url || branding.logo_url : branding.logo_url;
  const teks =
    opsi.teks ||
    p?.teks_berjalan ||
    branding.slogan ||
    `Selamat datang di ${rs.nama}. Mohon menunggu dengan tertib hingga nomor Anda dipanggil. Terima kasih atas kesabaran Anda.`;
  const kelompok = ulangTeks(teks);
  // Kecepatan tetap ±7 karakter/detik, berapa pun panjang teksnya.
  const durasiMarquee = `${Math.max(20, Math.round((teks.length * kelompok.length) / 7))}s`;

  const layarPenuh = () => {
    if (!document.fullscreenElement) void document.documentElement.requestFullscreen?.().catch(() => {});
  };

  return (
    <div ref={root} className="tv-root" data-tema={tema} style={{ "--skala": opsi.skala } as CSSProperties} onDoubleClick={layarPenuh}>
      <div className="flex h-full w-full flex-col" style={{ transform: geser, transition: "transform 2s ease" }}>
        {/* Header */}
        <header className="tv-header">
          <div className="flex min-w-0 items-center" style={{ gap: "calc(var(--u) * 1.1)" }}>
            {logo ? (
              <div className="tv-logo tv-logo-gambar">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={logo} alt="" className="h-full w-full object-contain" />
              </div>
            ) : (
              <div className="tv-logo tv-logo-isi">
                <Hospital className="tv-icon" style={{ fontSize: "calc(var(--u) * 2.3)" }} />
              </div>
            )}
            <div className="min-w-0">
              <p className="tv-truncate font-extrabold" style={{ fontSize: "calc(var(--u) * 2.2)", lineHeight: 1.1, letterSpacing: "-0.01em" }}>
                {rs.nama}
              </p>
              <p className="tv-eyebrow tv-truncate" style={{ color: "var(--tv-brand)", marginTop: "calc(var(--u) * 0.35)", fontSize: "calc(var(--u) * 1.35)" }}>
                {ikon}
                <span className="tv-truncate">{judul}</span>
                {opsi.profilNama ? <span className="tv-truncate" style={{ color: "var(--tv-subtle)", letterSpacing: "0.06em" }}>· {opsi.profilNama}</span> : null}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center" style={{ gap: "calc(var(--u) * 1.2)" }}>
            <span className={`tv-pill tv-xs ${offline ? "tv-warn" : "tv-ok"}`} role="status" aria-live="polite">
              {offline ? <WifiOff className="tv-icon" /> : <span className="tv-dot tv-dot-hidup" />}
              {offline ? "Menyambung ulang…" : "Terhubung"}
            </span>
            {aksi}
            <span className="tv-pemisah-v" aria-hidden />
            <div className="text-right">
              <p className="tv-num tv-jam" suppressHydrationWarning>
                {now ? jamWib(now) : "--.--"}
                <span className="tv-jam-detik">{now ? detikWib(now) : ""}</span>
              </p>
              <p className="tv-muted font-semibold" style={{ fontSize: "calc(var(--u) * 1.35)", marginTop: "calc(var(--u) * 0.35)" }} suppressHydrationWarning>
                {now ? tanggalWib(now) : " "}
              </p>
            </div>
          </div>
        </header>

        {p?.pengumuman_penting ? (
          <div className="tv-banner tv-banner-darurat tv-md" role="alert">
            <AlertTriangle className="tv-icon" />
            <span className="tv-truncate">{p.pengumuman_penting}</span>
          </div>
        ) : null}

        {offline && (
          <div className="tv-banner tv-banner-offline tv-sm" role="status">
            <WifiOff className="tv-icon" />
            <span className="tv-truncate">Koneksi ke server terputus — menampilkan data terakhir, mencoba menyambung ulang…</span>
          </div>
        )}
        {opsi.profilTidakAda && (
          <div className="tv-banner tv-xs tv-warn" style={{ padding: "calc(var(--u) * 0.3)" }}>
            Profil layar &quot;{opsi.profil}&quot; tidak ditemukan / nonaktif — memakai pengaturan bawaan.
          </div>
        )}

        <main className="flex min-h-0 flex-1 flex-col" style={{ padding: "calc(var(--u) * 1.3) calc(var(--u) * 1.8)" }}>
          {children}
        </main>

        {/* Teks berjalan */}
        <footer className="tv-ticker">
          <div className="tv-ticker-label">
            <Megaphone className="tv-icon" style={{ fontSize: "calc(var(--u) * 1.8)" }} />
            Info
          </div>
          <div className="tv-ticker-jalur" aria-label={teks}>
            <div className="tv-marquee" style={{ "--durasi": durasiMarquee } as CSSProperties} aria-hidden>
              {[0, 1].map((g) => (
                <span key={g} className="inline-flex">
                  {kelompok.map((t, i) => (
                    <span key={i} className="tv-marquee-item">
                      {t}
                    </span>
                  ))}
                </span>
              ))}
            </div>
          </div>
        </footer>
      </div>
      <button
        type="button"
        onClick={layarPenuh}
        className="absolute bottom-[9vh] right-3 rounded-full p-2 opacity-0 transition hover:opacity-80 focus:opacity-80"
        style={{ background: "var(--tv-card-solid)", color: "var(--tv-fg)" }}
        aria-label="Layar penuh"
      >
        <Maximize className="size-5" />
      </button>
    </div>
  );
}

/** Judul bagian di dalam panel. */
export function JudulPanel({ children, kanan, ikon }: { children: ReactNode; kanan?: ReactNode; ikon?: ReactNode }) {
  return (
    <div className="flex shrink-0 items-center justify-between" style={{ gap: "calc(var(--u) * 1)", marginBottom: "calc(var(--u) * 1)" }}>
      <h2 className="tv-lg flex min-w-0 items-center font-extrabold" style={{ gap: "calc(var(--u) * 0.7)", letterSpacing: "-0.01em" }}>
        {ikon ? (
          <span className="tv-ikon-kotak" style={{ fontSize: "calc(var(--u) * 1.6)" }}>
            {ikon}
          </span>
        ) : null}
        <span className="tv-truncate">{children}</span>
      </h2>
      {kanan}
    </div>
  );
}

/** Penanda halaman (daftar panjang berganti otomatis). */
export function PenandaHalaman({ halaman, jumlah }: { halaman: number; jumlah: number }) {
  if (jumlah <= 1) return null;
  return (
    <div className="tv-xs tv-subtle flex shrink-0 items-center justify-center font-bold" style={{ gap: "calc(var(--u) * 0.45)", marginTop: "calc(var(--u) * 0.7)" }}>
      {Array.from({ length: jumlah }, (_, i) => (
        <span key={i} className={`tv-titik ${i === halaman ? "tv-titik-aktif" : ""}`} />
      ))}
      <span className="tv-num" style={{ marginLeft: "calc(var(--u) * 0.5)" }}>
        {halaman + 1}/{jumlah}
      </span>
    </div>
  );
}

/** Pesan kosong / memuat di tengah panel. */
export function PesanPanel({ children, ikon, sub }: { children: ReactNode; ikon?: ReactNode; sub?: ReactNode }) {
  return (
    <div className="tv-muted flex min-h-0 flex-1 flex-col items-center justify-center text-center" style={{ gap: "calc(var(--u) * 0.9)", padding: "calc(var(--u) * 1)" }}>
      {ikon ? (
        <span className="grid place-items-center rounded-full" style={{ width: "calc(var(--u) * 6)", height: "calc(var(--u) * 6)", background: "var(--tv-neutral-bg)", fontSize: "calc(var(--u) * 2.8)", color: "var(--tv-subtle)" }}>
          {ikon}
        </span>
      ) : null}
      <span className="tv-md font-bold" style={{ color: "var(--tv-fg)", opacity: 0.85 }}>
        {children}
      </span>
      {sub ? <span className="tv-sm font-medium">{sub}</span> : null}
    </div>
  );
}
