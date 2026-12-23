"use client";

/**
 * PANEL ANTREAN (poli / pendaftaran / kasir).
 *
 * Saat petugas menekan "Panggil", server mengirim 'antrean:dipanggil' ke room
 * antrean:<JENIS> (payload publik: nomor & tujuan, tanpa nama pasien) →
 * nomor tampil besar, berkedip, dan diumumkan:
 *   "Nomor antrean, A, nol, satu, dua. Silakan menuju Poli Anak."
 *
 *  ┌──────────────────────────┐ ┌ Berikutnya: A-013 A-014 … ┐
 *  │   SEDANG DIPANGGIL       │ ├ Panggilan sebelumnya ─────┤
 *  │        A-012             │ │ A-011  Poli Anak    09.12 │
 *  │   Silakan menuju         │ │ …                         │
 *  │   Poli Anak              │ ├ Menunggu per layanan ─────┤
 *  └──────────────────────────┘ └ [Poli Anak 4] [Gigi 2] … ┘
 */
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BellRing, Clock3, History, ListOrdered, Megaphone, Users } from "lucide-react";
import { useSocketEvent } from "@/hooks/use-socket";
import { JENIS_ANTREAN_LABEL, useDisplayData, type AntreanPublik, type DataDisplay } from "@/features/antrean/api";
import { umumkan } from "@/features/antrean/announcer";
import { jamDari } from "./clock";
import { useHalamanOtomatis } from "./hooks";
import { JudulPanel, PesanPanel } from "./layar-tv";
import { TeksPas } from "./teks-pas";

/** Kartu besar nomor yang sedang dipanggil (dipakai juga panel farmasi). */
export function KartuDipanggil({
  utama,
  baru,
  kosong,
  tujuanBawaan = "Loket",
  ringkas = false,
}: {
  utama: AntreanPublik | null;
  /** Panggilan baru (≤10 detik) → sorotan berkedip + label "Panggilan baru". */
  baru: boolean;
  kosong: string;
  tujuanBawaan?: string;
  ringkas?: boolean;
}) {
  const tujuan = utama ? utama.loket || utama.unit_nama || tujuanBawaan : "";
  const sub = utama ? [utama.loket && utama.unit_nama && utama.loket !== utama.unit_nama ? utama.unit_nama : null, utama.dokter_nama].filter(Boolean).join(" · ") : "";
  return (
    <section
      key={utama ? `${utama.id}-${utama.jumlah_panggil}` : "kosong"}
      className={`tv-sorot ${utama ? "" : "tv-sorot-kosong"} ${baru && utama ? "tv-flash tv-kilau" : ""}`}
      aria-live="assertive"
    >
      {baru && utama && !ringkas ? <span className="tv-baru">Panggilan baru</span> : null}
      <span className="tv-sorot-label">
        {utama ? <span className="tv-dot tv-dot-hidup" style={{ color: "var(--tv-accent)" }} /> : null}
        {utama ? "Sedang dipanggil" : "Nomor antrean"}
      </span>
      {utama ? (
        <>
          <TeksPas className="tv-hero tv-num tv-muncul font-black" min={0.4} style={{ marginTop: "calc(var(--u) * 1.2)", textShadow: "0 calc(var(--u) * 0.3) calc(var(--u) * 1.5) rgba(0,0,0,0.25)" }}>
            {utama.kode}
          </TeksPas>
          <div className="tv-sorot-garis" aria-hidden />
          <p className={`${ringkas ? "tv-sm" : "tv-md"} tv-sorot-redup font-semibold`}>Silakan menuju</p>
          <TeksPas className={`${ringkas ? "tv-xl" : "tv-2xl"} font-extrabold`} min={0.5} judul={tujuan} style={{ lineHeight: 1.15, letterSpacing: "-0.01em" }}>
            {tujuan}
          </TeksPas>
          {sub && !ringkas ? (
            <TeksPas className="tv-md tv-sorot-redup font-semibold" min={0.7} style={{ marginTop: "calc(var(--u) * 0.4)" }}>
              {sub}
            </TeksPas>
          ) : null}
        </>
      ) : (
        <div className="flex flex-col items-center" style={{ gap: "calc(var(--u) * 0.9)", marginTop: "calc(var(--u) * 1.6)" }}>
          <span className="grid place-items-center rounded-full" style={{ width: "calc(var(--u) * 8)", height: "calc(var(--u) * 8)", background: "var(--tv-brand-soft)", color: "var(--tv-brand)" }}>
            <BellRing className="tv-icon" style={{ fontSize: "calc(var(--u) * 3.6)" }} />
          </span>
          <p className={`${ringkas ? "tv-lg" : "tv-xl"} font-extrabold`}>Belum ada panggilan</p>
          <p className="tv-md tv-muted font-semibold">{kosong}</p>
        </div>
      )}
    </section>
  );
}

function RiwayatPanggilan({ riwayat, ringkas }: { riwayat: AntreanPublik[]; ringkas: boolean }) {
  // Tanpa berganti halaman: panggilan yang tidak muat disembunyikan (tidak terpotong).
  const { ref, tampil } = useHalamanOtomatis(riwayat, 10, false);
  return (
    <div className="tv-card tv-pad flex min-h-0 flex-1 flex-col">
      <p className="tv-eyebrow shrink-0" style={{ marginBottom: "calc(var(--u) * 0.9)" }}>
        <History className="tv-icon" /> Panggilan sebelumnya
      </p>
      {riwayat.length === 0 ? (
        <PesanPanel ikon={<History className="tv-icon" />}>Belum ada panggilan sebelumnya</PesanPanel>
      ) : (
        <div ref={ref} className="tv-list" style={{ gap: "calc(var(--u) * 0.6)" }}>
          {tampil.map((a, i) => (
            <div
              key={a.id}
              className="grid items-center"
              style={{
                gridTemplateColumns: ringkas ? "auto minmax(0,1fr)" : "auto minmax(0,1fr) auto",
                gap: "calc(var(--u) * 1.1)",
                minHeight: ringkas ? "calc(var(--u) * 4.2)" : "calc(var(--u) * 5)",
                padding: "calc(var(--u) * 0.5) calc(var(--u) * 1.1)",
                borderRadius: "var(--tv-radius-sm)",
                background: "var(--tv-card-2)",
                borderLeft: `calc(var(--u) * 0.35) solid ${i === 0 ? "var(--tv-brand)" : "transparent"}`,
                opacity: i === 0 ? 1 : 0.9,
              }}
            >
              <span className={`${ringkas ? "tv-lg" : "tv-xl"} tv-num font-black`} style={{ letterSpacing: "-0.01em" }}>
                {a.kode}
              </span>
              <span className="min-w-0">
                <span className={`${ringkas ? "tv-sm" : "tv-md"} tv-truncate block font-bold`}>{a.loket || a.unit_nama || "Loket"}</span>
                {!ringkas && a.loket && a.unit_nama && a.loket !== a.unit_nama ? <span className="tv-sm tv-muted tv-truncate block">{a.unit_nama}</span> : null}
              </span>
              {!ringkas && (
                <span className="tv-sm tv-muted tv-num flex items-center font-semibold" style={{ gap: "calc(var(--u) * 0.35)" }}>
                  <Clock3 className="tv-icon" />
                  {jamDari(a.dipanggil_at)}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Berikutnya({ items }: { items: AntreanPublik[] }) {
  return (
    <div className="tv-card tv-pad shrink-0">
      <p className="tv-eyebrow" style={{ marginBottom: "calc(var(--u) * 0.9)" }}>
        <ListOrdered className="tv-icon" /> Antrean berikutnya
      </p>
      {items.length === 0 ? (
        <p className="tv-md tv-muted flex items-center font-semibold" style={{ height: "calc(var(--u) * 4)" }}>
          Belum ada antrean menunggu
        </p>
      ) : (
        // Satu baris tetap; chip yang tidak muat turun ke baris kedua yang tersembunyi.
        <div className="flex flex-wrap overflow-hidden" style={{ gap: "calc(var(--u) * 0.7)", height: "calc(var(--u) * 4)" }}>
          {items.slice(0, 12).map((a, i) => (
            <span
              key={a.id}
              className="tv-lg tv-num inline-flex items-center font-black"
              style={{
                height: "calc(var(--u) * 4)",
                padding: "0 calc(var(--u) * 1.2)",
                borderRadius: "var(--tv-radius-sm)",
                background: i === 0 ? "var(--tv-brand-soft)" : "var(--tv-card-2)",
                color: i === 0 ? "var(--tv-brand)" : "var(--tv-fg)",
                border: `1px solid ${i === 0 ? "color-mix(in oklab, var(--tv-brand) 40%, transparent)" : "var(--tv-line)"}`,
              }}
            >
              {a.kode}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function MenungguPerLayanan({ items }: { items: DataDisplay["menunggu"] }) {
  const { ref, tampil, halaman, jumlahHalaman } = useHalamanOtomatis(items, 8);
  return (
    <div className="tv-card tv-pad tv-sembunyi-potret shrink-0">
      <div className="flex items-center justify-between" style={{ marginBottom: "calc(var(--u) * 0.9)" }}>
        <p className="tv-eyebrow">
          <Users className="tv-icon" /> Menunggu per layanan
        </p>
        {jumlahHalaman > 1 ? (
          <span className="tv-xs tv-subtle tv-num font-bold">
            {halaman + 1}/{jumlahHalaman}
          </span>
        ) : null}
      </div>
      <div
        ref={ref}
        className="grid overflow-hidden"
        style={{ gridTemplateColumns: "repeat(auto-fill, minmax(calc(var(--u) * 15), 1fr))", gridAutoRows: "calc(var(--u) * 5.6)", height: "calc(var(--u) * 5.6)", gap: "calc(var(--u) * 0.7)" }}
      >
        {tampil.map((m) => (
          <div
            key={m.unit_id ?? 0}
            className="flex items-center justify-between"
            style={{ gap: "calc(var(--u) * 0.8)", padding: "0 calc(var(--u) * 1)", borderRadius: "var(--tv-radius-sm)", background: "var(--tv-card-2)", border: "1px solid var(--tv-line)" }}
          >
            <span className="tv-sm tv-clamp-2 min-w-0 font-bold" style={{ lineHeight: 1.15 }}>
              {m.unit_nama}
            </span>
            <span className="tv-xl tv-num shrink-0 font-black" style={{ color: Number(m.jumlah) > 0 ? "var(--tv-brand)" : "var(--tv-subtle)" }}>
              {m.jumlah}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function PanelAntrean({
  jenis,
  unitIds,
  suara,
  ringkas = false,
}: {
  jenis: "POLI" | "ADMISI" | "KASIR";
  unitIds: number[];
  /** Suara diizinkan (opsi layar) DAN sudah diaktifkan browser. */
  suara: boolean;
  /** Mode panel kecil (layar gabungan). */
  ringkas?: boolean;
}) {
  const qc = useQueryClient();
  const { data, isError } = useDisplayData(jenis, unitIds);
  const [flash, setFlash] = useState<AntreanPublik | null>(null);

  const relevan = (a: AntreanPublik) => !unitIds.length || (a.unit_id != null && unitIds.includes(Number(a.unit_id)));

  useSocketEvent<AntreanPublik>(`antrean:${jenis}`, "antrean:dipanggil", (a) => {
    if (!a?.kode || !relevan(a)) return;
    setFlash(a);
    if (suara) umumkan({ kode: a.kode, tujuan: a.loket || a.unit_nama || "loket" });
    void qc.invalidateQueries({ queryKey: ["antrean", "display"] });
  });
  useSocketEvent<Partial<AntreanPublik>>(`antrean:${jenis}`, "antrean:update", (a) => {
    if (!a?.kode || relevan(a as AntreanPublik)) void qc.invalidateQueries({ queryKey: ["antrean", "display"] });
  });

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 10_000);
    return () => clearTimeout(t);
  }, [flash]);

  const utama = flash ?? data?.dipanggil[0] ?? null;
  const riwayat = (data?.dipanggil ?? []).filter((a) => a.id !== utama?.id).slice(0, 8);
  const totalMenunggu = (data?.menunggu ?? []).reduce((s, m) => s + Number(m.jumlah), 0);
  const menunggu = data?.menunggu ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <JudulPanel
        ikon={<Megaphone className="tv-icon" />}
        kanan={
          <span className="tv-pill tv-neutral tv-sm">
            <Users className="tv-icon" /> Menunggu <b className="tv-num" style={{ color: "var(--tv-fg)" }}>{totalMenunggu}</b>
          </span>
        }
      >
        Antrean {JENIS_ANTREAN_LABEL[jenis]}
      </JudulPanel>

      <div className="tv-split min-h-0 flex-1">
        <KartuDipanggil
          utama={utama}
          baru={!!flash}
          ringkas={ringkas}
          kosong={isError ? "Data antrean belum dapat dimuat" : "Mohon menunggu, nomor Anda akan dipanggil"}
        />

        <section className="flex min-h-0 flex-col tv-gap">
          {!ringkas && <Berikutnya items={data?.berikutnya ?? []} />}
          <RiwayatPanggilan riwayat={riwayat} ringkas={ringkas} />
          {!ringkas && menunggu.length > 0 && <MenungguPerLayanan items={menunggu} />}
        </section>
      </div>
    </div>
  );
}
