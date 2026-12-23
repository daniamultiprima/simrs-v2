"use client";

/**
 * PANEL INFORMASI — slide bergilir yang dikelola admin (Pengaturan → Layar Informasi):
 * pengumuman, edukasi kesehatan, info obat, tarif layanan umum, jam kunjung,
 * gambar, dan video (YouTube via youtube-nocookie / berkas .mp4 https).
 * Konten berupa TEKS POLOS (di-escape React) — tidak ada HTML dari admin yang dirender.
 */
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { CalendarClock, HeartPulse, Info, Megaphone, Pill, ReceiptText } from "lucide-react";
import { rupiah } from "@/lib/format";
import type { DataInfo, JenisSlide, SlidePublik, WarnaSlide } from "./api";
import { useHalamanOtomatis } from "./hooks";
import { PenandaHalaman } from "./layar-tv";

const WARNA: Record<WarnaSlide, string> = { BRAND: "var(--brand)", INFO: "#2563eb", SUKSES: "#059669", PERINGATAN: "#d97706", BAHAYA: "#dc2626" };
const IKON: Record<JenisSlide, ReactNode> = {
  PENGUMUMAN: <Megaphone className="tv-icon" />,
  EDUKASI: <HeartPulse className="tv-icon" />,
  INFO_OBAT: <Pill className="tv-icon" />,
  TARIF: <ReceiptText className="tv-icon" />,
  JAM_KUNJUNG: <CalendarClock className="tv-icon" />,
  GAMBAR: <Info className="tv-icon" />,
  VIDEO: <Info className="tv-icon" />,
};
const LABEL: Record<JenisSlide, string> = {
  PENGUMUMAN: "Pengumuman",
  EDUKASI: "Edukasi Kesehatan",
  INFO_OBAT: "Informasi Obat",
  TARIF: "Tarif Layanan",
  JAM_KUNJUNG: "Jam Kunjung",
  GAMBAR: "Informasi",
  VIDEO: "Video",
};

/** Ukuran huruf mengikuti panjang teks → teks pendek tampil besar, teks panjang tetap muat. */
function kelasUkuran(teks: string, ringkas: boolean) {
  const n = teks.length;
  if (ringkas) return n < 120 ? "tv-xl" : n < 260 ? "tv-lg" : "tv-md";
  return n < 90 ? "tv-2xl" : n < 220 ? "tv-xl" : n < 480 ? "tv-lg" : "tv-md";
}

function Paragraf({ teks, kelas = "tv-lg" }: { teks: string; kelas?: string }) {
  return (
    <div className={`${kelas} font-semibold`} style={{ display: "flex", flexDirection: "column", gap: "calc(var(--u) * 0.8)", lineHeight: 1.35, textWrap: "pretty" }}>
      {teks
        .split(/\n+/)
        .filter((p) => p.trim())
        .map((p, i) => (
          <p key={i}>{p}</p>
        ))}
    </div>
  );
}

function TabelTarif({ slide, onSelesai }: { slide: SlidePublik; onSelesai: () => void }) {
  const rows = slide.tarif ?? [];
  const { ref, tampil, halaman, jumlahHalaman } = useHalamanOtomatis(rows, slide.durasi_detik);
  useEffect(() => {
    const t = setTimeout(onSelesai, slide.durasi_detik * 1000 * Math.max(1, jumlahHalaman));
    return () => clearTimeout(t);
  }, [slide.durasi_detik, jumlahHalaman, onSelesai]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {slide.isi ? <p className="tv-md tv-muted shrink-0" style={{ marginBottom: "calc(var(--u) * 0.6)" }}>{slide.isi}</p> : null}
      <div ref={ref} className="tv-list">
        {tampil.map((r, i) => (
          <div key={`${r.nama}-${i}`} className="tv-row" style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
            <span className="min-w-0">
              <span className="tv-md tv-truncate block font-bold">{r.nama}</span>
              {r.keterangan ? <span className="tv-sm tv-muted tv-truncate block">{r.keterangan}</span> : null}
            </span>
            <span className="tv-lg tv-num font-black">{r.harga == null ? "—" : rupiah(r.harga)}</span>
          </div>
        ))}
      </div>
      <PenandaHalaman halaman={halaman} jumlah={jumlahHalaman} />
      <p className="tv-xs tv-muted shrink-0 text-center" style={{ marginTop: "calc(var(--u) * 0.4)" }}>
        Tarif umum (pasien mandiri). Tarif dapat berubah sesuai ketentuan rumah sakit.
      </p>
    </div>
  );
}

function IsiSlide({ slide, jamKunjung, onSelesai, ringkas }: { slide: SlidePublik; jamKunjung: string; onSelesai: () => void; ringkas: boolean }) {
  const pakaiTimerSendiri = slide.jenis === "TARIF";
  useEffect(() => {
    if (pakaiTimerSendiri) return;
    const t = setTimeout(onSelesai, slide.durasi_detik * 1000);
    return () => clearTimeout(t);
  }, [slide.durasi_detik, onSelesai, pakaiTimerSendiri]);

  if (slide.jenis === "TARIF") return <TabelTarif slide={slide} onSelesai={onSelesai} />;

  if (slide.jenis === "VIDEO" && slide.video) {
    return (
      <div className="relative min-h-0 flex-1 overflow-hidden" style={{ borderRadius: "var(--tv-radius)", background: "#000", boxShadow: "var(--tv-shadow)" }}>
        {slide.video.tipe === "youtube" ? (
          <iframe
            src={slide.video.src}
            title={slide.judul}
            className="absolute inset-0 h-full w-full"
            allow="autoplay; encrypted-media; picture-in-picture"
            referrerPolicy="strict-origin-when-cross-origin"
            sandbox="allow-scripts allow-same-origin allow-presentation"
          />
        ) : (
          <video src={slide.video.src} className="absolute inset-0 h-full w-full object-contain" autoPlay muted loop playsInline />
        )}
      </div>
    );
  }

  if (slide.jenis === "GAMBAR" && slide.gambar_url) {
    return (
      <div className="relative min-h-0 flex-1 overflow-hidden" style={{ borderRadius: "var(--tv-radius)" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={slide.gambar_url} alt={slide.judul} className="absolute inset-0 h-full w-full object-contain" />
      </div>
    );
  }

  const isi = slide.jenis === "JAM_KUNJUNG" ? [slide.isi, !slide.isi ? jamKunjung : ""].filter(Boolean).join("\n") : slide.isi;
  return (
    <div className="flex min-h-0 flex-1 items-center tv-gap">
      <div className="flex min-w-0 flex-1 flex-col justify-center">
        <Paragraf teks={isi} kelas={kelasUkuran(isi, ringkas)} />
      </div>
      {slide.gambar_url ? (
        <div className="relative h-full min-h-0 shrink-0 overflow-hidden" style={{ width: "40%", borderRadius: "var(--tv-radius)", boxShadow: "var(--tv-shadow)" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={slide.gambar_url} alt="" className="absolute inset-0 h-full w-full object-cover" />
        </div>
      ) : null}
    </div>
  );
}

export function PanelInformasi({ info, ringkas = false }: { info: DataInfo | undefined; ringkas?: boolean }) {
  const [idx, setIdx] = useState(0);
  const [putaran, setPutaran] = useState(0);
  const slides = info?.slides ?? [];
  const jamKunjung = info?.pengaturan.jam_kunjung ?? "";
  // Tanpa slide: tampilkan jam kunjung sebagai isi bawaan.
  const daftar: SlidePublik[] = slides.length
    ? slides
    : [{ id: 0, judul: "Jam Kunjung Pasien", jenis: "JAM_KUNJUNG", isi: jamKunjung || "Selamat datang.", gambar_url: null, video: null, tarif: null, warna: "BRAND", durasi_detik: 30 }];
  const i = idx % daftar.length;
  const s = daftar[i];

  const lanjut = useCallback(() => {
    setIdx((x) => x + 1);
    setPutaran((p) => p + 1);
  }, []);

  const warna = WARNA[s.warna];
  const media = (s.jenis === "VIDEO" && s.video) || (s.jenis === "GAMBAR" && s.gambar_url);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        key={`${s.id}-${putaran}`}
        className={`tv-fade relative flex min-h-0 flex-1 flex-col overflow-hidden ${ringkas ? "" : "tv-card"}`}
        style={
          ringkas
            ? { paddingLeft: "calc(var(--u) * 1.3)" }
            : {
                padding: "calc(var(--u) * 2.2) calc(var(--u) * 2.6)",
                background: `radial-gradient(80% 90% at 0% 0%, color-mix(in oklab, ${warna} 20%, transparent), transparent 65%), var(--tv-card)`,
              }
        }
      >
        <span aria-hidden className="absolute left-0 top-0 h-full" style={{ width: "calc(var(--u) * 0.45)", borderRadius: ringkas ? 99 : 0, background: `linear-gradient(180deg, ${warna}, color-mix(in oklab, ${warna} 30%, transparent))` }} />
        <div className="flex shrink-0 items-start justify-between" style={{ gap: "calc(var(--u) * 1)", marginBottom: media ? "calc(var(--u) * 1)" : "calc(var(--u) * 1.6)" }}>
          <div className="min-w-0">
            <span
              className="tv-pill tv-sm uppercase"
              style={{ color: `color-mix(in oklab, ${warna} 55%, var(--tv-fg))`, background: `color-mix(in oklab, ${warna} 18%, transparent)`, letterSpacing: "0.1em", fontWeight: 800 }}
            >
              {IKON[s.jenis]} {LABEL[s.jenis]}
            </span>
            <h2 className={`${ringkas ? "tv-xl" : "tv-3xl"} tv-clamp-2 font-black`} style={{ marginTop: "calc(var(--u) * 0.8)", lineHeight: 1.08, letterSpacing: "-0.02em" }}>
              {s.judul}
            </h2>
          </div>
          {daftar.length > 1 && (
            <span className="tv-pill tv-sm tv-neutral tv-num shrink-0">
              {i + 1} / {daftar.length}
            </span>
          )}
        </div>
        <div className="flex min-h-0 flex-1 flex-col">
          <IsiSlide slide={s} jamKunjung={jamKunjung} onSelesai={lanjut} ringkas={ringkas} />
        </div>
      </div>
      <div className="flex shrink-0 items-center" style={{ gap: "calc(var(--u) * 1)", marginTop: "calc(var(--u) * 0.9)" }}>
        <div className="flex-1 overflow-hidden" style={{ height: "calc(var(--u) * 0.35)", background: "var(--tv-line)", borderRadius: 99 }}>
          {s.jenis !== "TARIF" && <div key={`${s.id}-${putaran}`} className="tv-progress h-full" style={{ "--durasi": `${s.durasi_detik}s`, background: warna, borderRadius: 99 } as CSSProperties} />}
        </div>
        {daftar.length > 1 && daftar.length <= 12 && (
          <div className="flex shrink-0 items-center" style={{ gap: "calc(var(--u) * 0.45)" }}>
            {daftar.map((d, k) => (
              <span key={`${d.id}-${k}`} className={`tv-titik ${k === i ? "tv-titik-aktif" : ""}`} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
