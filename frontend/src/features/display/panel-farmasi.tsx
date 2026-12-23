"use client";

/**
 * PANEL FARMASI — status resep per NOMOR ANTREAN (tanpa nama pasien):
 *   [nomor dipanggil]  "Sedang disiapkan" (resep dikirim/ditelaah)  "Siap diambil" (berkedip bila dipanggil)
 * Nomor yang dipanggil petugas juga diumumkan dengan suara.
 * Inisial pasien (mis. "B.S.") hanya tampil bila diaktifkan admin.
 * Layar gabungan (ringkas): kartu nomor dipanggil diganti pill di judul.
 */
import { useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Clock3, FlaskConical, Hourglass, Pill } from "lucide-react";
import { useSocketEvent } from "@/hooks/use-socket";
import { useDisplayData, type AntreanPublik } from "@/features/antrean/api";
import { umumkan } from "@/features/antrean/announcer";
import { useFarmasiPublik, type ResepPublik } from "./api";
import { useDisplayRefresh, useHalamanOtomatis } from "./hooks";
import { JudulPanel, PenandaHalaman, PesanPanel } from "./layar-tv";
import { KartuDipanggil } from "./panel-antrean";

function Chip({ r, siap }: { r: ResepPublik; siap: boolean }) {
  const meta = r.inisial || r.racikan || r.cito;
  return (
    <div
      className={`flex flex-col items-center justify-center text-center ${r.dipanggil && siap ? "tv-flash" : ""}`}
      style={{
        borderRadius: "var(--tv-radius-sm)",
        padding: "calc(var(--u) * 0.5)",
        minHeight: "calc(var(--u) * 6.4)",
        background: siap ? "var(--tv-ok-bg)" : "var(--tv-card-2)",
        border: `calc(var(--u) * 0.12) solid ${siap ? "color-mix(in oklab, var(--tv-ok) 55%, transparent)" : "var(--tv-line)"}`,
      }}
    >
      <span className={`tv-xl tv-num font-black ${siap ? "tv-ok-fg" : ""}`} style={{ letterSpacing: "-0.01em", lineHeight: 1.05 }}>
        {r.kode}
      </span>
      {meta ? (
        <span className="tv-xs tv-muted flex items-center font-semibold" style={{ gap: "calc(var(--u) * 0.4)", marginTop: "calc(var(--u) * 0.2)" }}>
          {r.inisial ? <span>{r.inisial}</span> : null}
          {r.racikan ? (
            <span className="flex items-center" style={{ gap: "calc(var(--u) * 0.2)" }}>
              <FlaskConical className="tv-icon" /> Racikan
            </span>
          ) : null}
          {r.cito ? <span className="tv-pill tv-bad" style={{ padding: "0 calc(var(--u) * 0.5)", fontWeight: 900 }}>CITO</span> : null}
        </span>
      ) : null}
    </div>
  );
}

function Kolom({ judul, ikon, items, siap, interval, kosong, warna }: { judul: string; ikon: ReactNode; items: ResepPublik[]; siap: boolean; interval: number; kosong: string; warna: "ok" | "warn" }) {
  const { ref, tampil, halaman, jumlahHalaman } = useHalamanOtomatis(items, interval);
  return (
    <div className="tv-card tv-pad flex min-h-0 flex-col" style={{ borderTop: `calc(var(--u) * 0.3) solid var(--tv-${warna})` }}>
      <div className="flex shrink-0 items-center justify-between" style={{ gap: "calc(var(--u) * 0.8)", marginBottom: "calc(var(--u) * 1)" }}>
        <p className="tv-lg flex min-w-0 items-center font-extrabold" style={{ gap: "calc(var(--u) * 0.6)" }}>
          <span className="tv-ikon-kotak" style={{ fontSize: "calc(var(--u) * 1.5)", background: `var(--tv-${warna}-bg)`, color: `var(--tv-${warna})` }}>
            {ikon}
          </span>
          <span className="tv-truncate">{judul}</span>
        </p>
        <span className={`tv-pill tv-lg tv-num tv-${warna}`}>{items.length}</span>
      </div>
      {items.length === 0 ? (
        <PesanPanel ikon={siap ? <CheckCircle2 className="tv-icon" /> : <Hourglass className="tv-icon" />}>{kosong}</PesanPanel>
      ) : (
        <div ref={ref} className="tv-grid-chip">
          {tampil.map((r) => (
            <Chip key={r.id} r={r} siap={siap} />
          ))}
        </div>
      )}
      <PenandaHalaman halaman={halaman} jumlah={jumlahHalaman} />
    </div>
  );
}

export function PanelFarmasi({ unitIds, suara, interval, ringkas = false }: { unitIds: number[]; suara: boolean; interval: number; ringkas?: boolean }) {
  const qc = useQueryClient();
  const { data } = useFarmasiPublik(unitIds);
  const antrean = useDisplayData("FARMASI", unitIds);
  const [flash, setFlash] = useState<AntreanPublik | null>(null);
  useDisplayRefresh("farmasi");

  const relevan = (a: Partial<AntreanPublik>) => !unitIds.length || (a.unit_id != null && unitIds.includes(Number(a.unit_id)));
  useSocketEvent<AntreanPublik>("antrean:FARMASI", "antrean:dipanggil", (a) => {
    if (!a?.kode || !relevan(a)) return;
    setFlash(a);
    if (suara) umumkan({ kode: a.kode, tujuan: a.loket || "loket penyerahan obat" });
    void qc.invalidateQueries({ queryKey: ["antrean", "display"] });
    void qc.invalidateQueries({ queryKey: ["display", "farmasi"] });
  });
  useSocketEvent<Partial<AntreanPublik>>("antrean:FARMASI", "antrean:update", (a) => {
    if (relevan(a)) {
      void qc.invalidateQueries({ queryKey: ["antrean", "display"] });
      void qc.invalidateQueries({ queryKey: ["display", "farmasi"] });
    }
  });
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 10_000);
    return () => clearTimeout(t);
  }, [flash]);

  const dipanggil = flash ?? antrean.data?.dipanggil.find((a) => a.status === "DIPANGGIL") ?? null;
  const est = data?.estimasi_menit;

  const kolom = (
    <>
      <Kolom judul="Sedang disiapkan" ikon={<Hourglass className="tv-icon" />} items={data?.diproses ?? []} siap={false} interval={interval} kosong="Tidak ada resep yang sedang diproses" warna="warn" />
      <Kolom judul="Siap diambil" ikon={<CheckCircle2 className="tv-icon" />} items={data?.siap ?? []} siap interval={interval} kosong="Belum ada obat yang siap" warna="ok" />
    </>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <JudulPanel
        ikon={<Pill className="tv-icon" />}
        kanan={
          ringkas && dipanggil ? (
            <span key={`${dipanggil.id}-${dipanggil.jumlah_panggil}`} className={`tv-pill tv-lg ${flash ? "tv-flash" : ""}`} style={{ background: "linear-gradient(135deg, var(--tv-hero-a), var(--tv-hero-b))", color: "#fff" }}>
              Dipanggil <b className="tv-num">{dipanggil.kode}</b>
              {dipanggil.loket ? <span className="tv-sm" style={{ opacity: 0.85 }}>→ {dipanggil.loket}</span> : null}
            </span>
          ) : null
        }
      >
        Antrean Obat / Farmasi
      </JudulPanel>
      {ringkas ? (
        <div className="tv-split tv-split-rata min-h-0 flex-1">{kolom}</div>
      ) : (
        <div className="tv-split tv-split-3 min-h-0 flex-1">
          <KartuDipanggil utama={dipanggil} baru={!!flash} tujuanBawaan="Loket penyerahan obat" kosong="Nomor akan dipanggil saat obat siap" />
          {kolom}
        </div>
      )}
      {!ringkas && (
        <div className="tv-card tv-sm flex shrink-0 flex-wrap items-center justify-center font-semibold" style={{ gap: "calc(var(--u) * 0.6) calc(var(--u) * 1.6)", marginTop: "calc(var(--u) * 1)", padding: "calc(var(--u) * 0.7) calc(var(--u) * 1.4)" }}>
          <span className="tv-muted flex items-center" style={{ gap: "calc(var(--u) * 0.4)" }}>
            <Clock3 className="tv-icon" /> Rata-rata penyiapan hari ini
          </span>
          <span className="tv-pill tv-neutral">
            Non-racikan <b style={{ color: "var(--tv-fg)" }}>{est?.non_racikan != null ? `±${est.non_racikan} menit` : "—"}</b>
          </span>
          <span className="tv-pill tv-neutral">
            Racikan <b style={{ color: "var(--tv-fg)" }}>{est?.racikan != null ? `±${est.racikan} menit` : "—"}</b>
          </span>
          <span className="tv-muted">
            Silakan menuju loket saat nomor Anda berstatus <b className="tv-ok-fg">Siap diambil</b>.
          </span>
        </div>
      )}
    </div>
  );
}
