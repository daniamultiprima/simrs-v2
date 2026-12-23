"use client";

/**
 * LAYAR TV PUBLIK — satu komponen untuk semua rute /display/<jenis>.
 *
 * Parameter URL (semua opsional; ?profil=<kode> memuat opsi tersimpan dari admin):
 *   profil=lobi-utama     opsi tersimpan (Pengaturan → Layar Informasi)
 *   unit=3,4              filter poli (antrean/jadwal), depo (farmasi), ruang (kamar)
 *   unit_kamar=, unit_farmasi=   filter khusus panel kamar / farmasi di layar gabungan
 *   panel=antrean,kamar,jadwal   panel layar gabungan (maks 4)
 *   jenis=POLI|ADMISI|KASIR      jenis antrean
 *   rentang=hari|minggu   jadwal dokter
 *   tema=gelap|terang|otomatis · skala=0.7–1.6 · interval=5–120 (detik ganti halaman)
 *   suara=0               matikan suara panggilan · teks=…  teks berjalan khusus layar ini
 */
import type { ReactNode } from "react";
import { Ambulance, BedDouble, LayoutDashboard, Megaphone, Pill, Presentation, Stethoscope, Volume2, VolumeX } from "lucide-react";
import { useInfoLayar, type JenisLayar, type Panel } from "./api";
import { PANEL_LABEL } from "./meta";
import { useOpsiLayar, type OpsiEfektif } from "./hooks";
import { LayarTV } from "./layar-tv";
import { nyalakanSuara, useSuara } from "./suara";
import { PanelAntrean } from "./panel-antrean";
import { PanelFarmasi } from "./panel-farmasi";
import { PanelJadwal } from "./panel-jadwal";
import { PanelKamar } from "./panel-kamar";
import { PanelInformasi } from "./panel-informasi";
import { PanelIgd } from "./panel-igd";
import type { DataInfo } from "./api";

const JUDUL: Record<JenisLayar, { judul: string; ikon: ReactNode }> = {
  antrean: { judul: "Layar Antrean", ikon: <Megaphone className="tv-icon" /> },
  farmasi: { judul: "Antrean Farmasi", ikon: <Pill className="tv-icon" /> },
  "jadwal-dokter": { judul: "Jadwal Praktik Dokter", ikon: <Stethoscope className="tv-icon" /> },
  kamar: { judul: "Ketersediaan Tempat Tidur", ikon: <BedDouble className="tv-icon" /> },
  informasi: { judul: "Informasi & Pengumuman", ikon: <Presentation className="tv-icon" /> },
  igd: { judul: "Status IGD", ikon: <Ambulance className="tv-icon" /> },
  gabungan: { judul: "Informasi Layanan", ikon: <LayoutDashboard className="tv-icon" /> },
};

function IsiPanel({ panel, opsi, info, suara, ringkas, interval }: { panel: Panel; opsi: OpsiEfektif; info: DataInfo | undefined; suara: boolean; ringkas: boolean; interval: number }) {
  switch (panel) {
    case "antrean":
      return <PanelAntrean jenis={opsi.jenisAntrean} unitIds={opsi.unitIds} suara={suara} ringkas={ringkas} />;
    case "farmasi":
      return <PanelFarmasi unitIds={opsi.unitFarmasi} suara={suara} interval={interval} ringkas={ringkas} />;
    case "jadwal":
      return <PanelJadwal unitIds={opsi.unitIds} interval={interval} rentang={opsi.rentang} ringkas={ringkas} />;
    case "kamar":
      return <PanelKamar unitIds={opsi.unitKamar} interval={interval} ringkas={ringkas} />;
    case "informasi":
      return <PanelInformasi info={info} ringkas={ringkas} />;
    case "igd":
      return <PanelIgd ringkas={ringkas} />;
  }
}

const PANEL_DARI_JENIS: Record<Exclude<JenisLayar, "gabungan">, Panel> = {
  antrean: "antrean",
  farmasi: "farmasi",
  "jadwal-dokter": "jadwal",
  kamar: "kamar",
  informasi: "informasi",
  igd: "igd",
};

export function LayarDisplay({ jenis }: { jenis: JenisLayar }) {
  const opsi = useOpsiLayar(jenis);
  const { data: info } = useInfoLayar(jenis);
  const panels: Panel[] = jenis === "gabungan" ? opsi.panel : [PANEL_DARI_JENIS[jenis]];
  const pakaiSuara = opsi.suara && (info?.pengaturan.suara_antrean ?? true) && panels.some((p) => p === "antrean" || p === "farmasi");
  const suaraNyala = useSuara(pakaiSuara);
  const interval = opsi.interval ?? info?.pengaturan.interval_halaman ?? 10;
  const ringkas = panels.length > 1;
  const { judul, ikon } = JUDUL[jenis];

  const tombolSuara = pakaiSuara ? (
    <button
      type="button"
      onClick={nyalakanSuara}
      className={`tv-pill tv-xs ${suaraNyala ? "tv-neutral" : "tv-warn animate-pulse"}`}
      aria-label={suaraNyala ? "Suara panggilan aktif" : "Aktifkan suara panggilan"}
    >
      {suaraNyala ? <Volume2 className="tv-icon" /> : <VolumeX className="tv-icon" />}
      {suaraNyala ? "Suara aktif" : "Sentuh layar untuk mengaktifkan suara"}
    </button>
  ) : null;

  return (
    <LayarTV judul={jenis === "gabungan" ? panels.map((p) => PANEL_LABEL[p]).join(" · ") || judul : judul} ikon={ikon} info={info} opsi={opsi} aksi={tombolSuara}>
      {opsi.memuatProfil ? null : (
        <div className={`tv-gabung tv-gabung-${Math.min(4, Math.max(1, panels.length))} min-h-0 flex-1`}>
          {panels.map((p) => (
            <section key={p} className={`tv-panel ${ringkas ? "tv-panel-ringkas" : ""}`}>
              <IsiPanel panel={p} opsi={opsi} info={info} suara={pakaiSuara && suaraNyala} ringkas={ringkas} interval={interval} />
            </section>
          ))}
        </div>
      )}
    </LayarTV>
  );
}
