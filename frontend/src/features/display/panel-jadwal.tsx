"use client";

/**
 * PANEL JADWAL DOKTER
 *  - rentang "hari"  : jadwal praktik hari ini + status realtime (Praktik / Belum hadir /
 *                      Belum mulai / Cuti / Tidak praktik / Kuota penuh / Selesai), sisa
 *                      kuota (termasuk kuota Mobile JKN) & nomor yang sedang dilayani.
 *  - rentang "minggu": jadwal 7 hari ke depan, hari berganti otomatis; dokter yang
 *                      tercatat cuti pada tanggal tsb diberi tanda.
 * Diperbarui realtime saat kehadiran dokter / master jadwal / antrean poli berubah.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Clock3, Stethoscope } from "lucide-react";
import { useSocketEvent } from "@/hooks/use-socket";
import { useJadwalHariIni, useJadwalMingguan, type DokterJadwal, type JadwalMingguan, type StatusJadwal } from "./api";
import { useDisplayRefresh, useHalamanOtomatis } from "./hooks";
import { JudulPanel, PenandaHalaman, PesanPanel } from "./layar-tv";
import { TeksPas } from "./teks-pas";

export const STATUS_JADWAL: Record<StatusJadwal, { label: string; cls: string }> = {
  PRAKTIK: { label: "Praktik", cls: "tv-ok" },
  BELUM_HADIR: { label: "Belum hadir", cls: "tv-warn" },
  BELUM_MULAI: { label: "Belum mulai", cls: "tv-info" },
  CUTI: { label: "Cuti", cls: "tv-bad" },
  TIDAK_PRAKTIK: { label: "Tidak praktik", cls: "tv-bad" },
  PENUH: { label: "Kuota penuh", cls: "tv-warn" },
  SELESAI: { label: "Selesai", cls: "tv-neutral" },
};

const KOLOM = "minmax(0,1.1fr) minmax(0,2.2fr) calc(var(--u) * 15) calc(var(--u) * 14) calc(var(--u) * 12)";
const KOLOM_RINGKAS = "minmax(0,2fr) calc(var(--u) * 15) minmax(0,1fr)";

/** "dr. Budi Santoso, Sp.A" → "BS" (avatar inisial). */
function inisial(nama: string | null) {
  const inti = (nama ?? "").split(",")[0].replace(/^\s*((prof|dr|drg|ns|bd|apt)\.?\s+)+/i, "").trim();
  const kata = inti.split(/\s+/).filter((k) => /^[A-Za-z]/.test(k));
  return ((kata[0]?.[0] ?? "") + (kata.length > 1 ? kata[kata.length - 1][0] : "")).toUpperCase() || "DR";
}

function Dokter({ nama, sub }: { nama: string | null; sub: string }) {
  return (
    <span className="flex min-w-0 items-center" style={{ gap: "calc(var(--u) * 0.9)" }}>
      <span className="tv-avatar" aria-hidden>
        {inisial(nama)}
      </span>
      {/* flex-1: lebar mengikuti ruang tersedia (bukan isi) agar TeksPas mengukur dengan benar. */}
      <span className="min-w-0 flex-1">
        <TeksPas className="tv-md font-extrabold" min={0.78} judul={nama ?? undefined}>
          {nama ?? "-"}
        </TeksPas>
        <span className="tv-sm tv-muted tv-truncate block">{sub}</span>
      </span>
    </span>
  );
}

function Jam({ mulai, selesai }: { mulai: string; selesai: string }) {
  return (
    <span className="tv-md tv-num flex items-center whitespace-nowrap font-bold" style={{ gap: "calc(var(--u) * 0.45)" }}>
      <Clock3 className="tv-icon tv-subtle" style={{ fontSize: "0.8em" }} />
      {mulai.slice(0, 5).replace(":", ".")}–{selesai.slice(0, 5).replace(":", ".")}
    </span>
  );
}

function Status({ label, cls }: { label: string; cls: string }) {
  return (
    <span className={`tv-pill tv-sm ${cls}`}>
      <span className="tv-dot" />
      {label}
    </span>
  );
}

type Baris = DokterJadwal & { unit_nama: string };

function Hari({ unitIds, interval, ringkas }: { unitIds: number[]; interval: number; ringkas: boolean }) {
  const { data, isLoading } = useJadwalHariIni(unitIds);
  const baris = useMemo<Baris[]>(() => (data?.poli ?? []).flatMap((p) => p.dokter.map((d) => ({ ...d, unit_nama: p.unit_nama }))), [data]);
  const { ref, tampil, halaman, jumlahHalaman } = useHalamanOtomatis(baris, interval);
  const grid = ringkas ? KOLOM_RINGKAS : KOLOM;

  return (
    <>
      <JudulPanel
        ikon={<Stethoscope className="tv-icon" />}
        kanan={
          data ? (
            <span className="flex shrink-0 items-center" style={{ gap: "calc(var(--u) * 0.5)" }}>
              <span className="tv-pill tv-sm tv-neutral">{data.hari}</span>
              <span className="tv-pill tv-sm tv-ok">
                <b className="tv-num">{data.ringkas.praktik}</b> praktik
              </span>
              {data.ringkas.cuti ? (
                <span className="tv-pill tv-sm tv-bad">
                  <b className="tv-num">{data.ringkas.cuti}</b> cuti
                </span>
              ) : null}
            </span>
          ) : null
        }
      >
        Jadwal Dokter Hari Ini
      </JudulPanel>
      {isLoading ? (
        <PesanPanel>Memuat jadwal…</PesanPanel>
      ) : baris.length === 0 ? (
        <PesanPanel ikon={<CalendarDays className="tv-icon" />} sub="Silakan hubungi bagian pendaftaran untuk informasi layanan.">
          Tidak ada jadwal praktik hari ini
        </PesanPanel>
      ) : (
        <>
          <div className="tv-row-head tv-sm shrink-0" style={{ gridTemplateColumns: grid }}>
            {!ringkas && <span>Poli</span>}
            <span>Dokter</span>
            <span>Jam</span>
            <span>Status</span>
            {!ringkas && <span className="text-right">Sisa kuota</span>}
          </div>
          <div ref={ref} className="tv-list">
            {tampil.map((d) => {
              const st = STATUS_JADWAL[d.status];
              return (
                <div key={d.jadwal_id} className="tv-row" style={{ gridTemplateColumns: grid }}>
                  {!ringkas && <span className="tv-md tv-clamp-2 font-bold" style={{ lineHeight: 1.15 }}>{d.unit_nama}</span>}
                  <Dokter nama={d.nama} sub={ringkas ? d.unit_nama : d.spesialisasi || "Dokter umum"} />
                  <Jam mulai={d.jam_mulai} selesai={d.jam_selesai} />
                  <span className="min-w-0">
                    <Status label={st.label} cls={st.cls} />
                    {d.status === "PRAKTIK" && d.nomor_dilayani ? (
                      <span className="tv-xs tv-muted tv-truncate block font-semibold" style={{ marginTop: "calc(var(--u) * 0.25)" }}>
                        Dilayani: <b className="tv-num" style={{ color: "var(--tv-fg)" }}>{d.nomor_dilayani}</b>
                      </span>
                    ) : null}
                  </span>
                  {!ringkas && (
                    <span className="text-right">
                      <span className={`tv-lg tv-num block font-black ${d.sisa === 0 ? "tv-bad-fg" : ""}`}>
                        {["CUTI", "TIDAK_PRAKTIK", "SELESAI"].includes(d.status) ? (
                          "—"
                        ) : (
                          <>
                            {d.sisa}
                            <span className="tv-sm tv-muted font-semibold">/{d.kuota}</span>
                          </>
                        )}
                      </span>
                      {d.kuota_jkn > 0 && !["CUTI", "TIDAK_PRAKTIK", "SELESAI"].includes(d.status) ? <span className="tv-xs tv-muted block">JKN {d.sisa_jkn}/{d.kuota_jkn}</span> : null}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          <PenandaHalaman halaman={halaman} jumlah={jumlahHalaman} />
        </>
      )}
    </>
  );
}

function DaftarHari({ hari, interval, onSelesai }: { hari: JadwalMingguan["hari"][number]; interval: number; onSelesai: () => void }) {
  const { ref, tampil, halaman, jumlahHalaman } = useHalamanOtomatis(hari.jadwal, interval);
  // Pindah ke hari berikutnya setelah semua halaman hari ini tampil.
  useEffect(() => {
    const t = setTimeout(onSelesai, Math.max(5, interval) * 1000 * Math.max(1, jumlahHalaman));
    return () => clearTimeout(t);
  }, [interval, jumlahHalaman, onSelesai]);
  if (!hari.jadwal.length) return <PesanPanel ikon={<CalendarDays className="tv-icon" />}>Tidak ada jadwal praktik</PesanPanel>;
  return (
    <>
      <div ref={ref} className="tv-list">
        {tampil.map((j, i) => (
          <div key={`${j.unit_id}-${j.nama}-${j.jam_mulai}-${i}`} className="tv-row" style={{ gridTemplateColumns: KOLOM_RINGKAS, opacity: j.libur ? 0.7 : 1 }}>
            <Dokter nama={j.nama} sub={`${j.unit_nama}${j.spesialisasi ? ` · ${j.spesialisasi}` : ""}`} />
            <Jam mulai={j.jam_mulai} selesai={j.jam_selesai} />
            <span>{j.libur ? <Status label={j.libur === "CUTI" ? "Cuti" : "Tidak praktik"} cls="tv-bad" /> : <Status label="Praktik" cls="tv-ok" />}</span>
          </div>
        ))}
      </div>
      <PenandaHalaman halaman={halaman} jumlah={jumlahHalaman} />
    </>
  );
}

function Minggu({ unitIds, interval }: { unitIds: number[]; interval: number }) {
  const { data, isLoading } = useJadwalMingguan(unitIds);
  const [idx, setIdx] = useState(0);
  const jumlah = data?.hari.length ?? 0;
  const i = jumlah ? idx % jumlah : 0;
  const hari = data?.hari[i];
  const lanjut = useCallback(() => setIdx((x) => x + 1), []);
  return (
    <>
      <JudulPanel
        ikon={<CalendarDays className="tv-icon" />}
        kanan={
          <div className="flex" style={{ gap: "calc(var(--u) * 0.3)" }}>
            {(data?.hari ?? []).map((h, k) => (
              <span key={h.tanggal} className={`tv-pill tv-xs ${k === i ? "" : "tv-neutral"}`} style={k === i ? { background: "linear-gradient(135deg, var(--tv-hero-a), var(--tv-hero-b))", color: "#fff" } : undefined}>
                {k === 0 ? "Hari ini" : h.hari.slice(0, 3)}
              </span>
            ))}
          </div>
        }
      >
        Jadwal Dokter · {hari ? `${hari.hari}, ${hari.tanggal.split("-").reverse().join("/")}` : "Sepekan"}
      </JudulPanel>
      {isLoading || !hari ? <PesanPanel>Memuat jadwal…</PesanPanel> : <DaftarHari key={hari.tanggal} hari={hari} interval={interval} onSelesai={lanjut} />}
    </>
  );
}

export function PanelJadwal({ unitIds, interval, rentang, ringkas = false }: { unitIds: number[]; interval: number; rentang: "hari" | "minggu"; ringkas?: boolean }) {
  const qc = useQueryClient();
  useDisplayRefresh("jadwal");
  // Pendaftaran / panggilan poli mengubah sisa kuota & nomor yang sedang dilayani.
  useSocketEvent("antrean:POLI", "antrean:update", () => {
    void qc.invalidateQueries({ queryKey: ["display", "jadwal", "hari"] });
  });
  return <div className="flex h-full min-h-0 flex-col">{rentang === "minggu" ? <Minggu unitIds={unitIds} interval={interval} /> : <Hari unitIds={unitIds} interval={interval} ringkas={ringkas} />}</div>;
}
