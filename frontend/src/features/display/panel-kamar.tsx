"use client";

/**
 * PANEL KETERSEDIAAN TEMPAT TIDUR — angka yang SAMA dengan yang dikirim ke
 * SIRANAP (modul siranap → hitungKetersediaan):
 *   total = bed aktif · terisi = TERISI · tersedia = KOSONG (siap pakai)
 *   disiapkan = DIBERSIHKAN · dipesan = DIPESAN
 * Hanya angka agregat — tidak ada nama pasien / nomor bed yang ditempati.
 */
import { BedDouble, ShieldPlus, Sparkles } from "lucide-react";
import { useKamarPublik, type DataKamar } from "./api";
import { jamDari } from "./clock";
import { useDisplayRefresh, useHalamanOtomatis } from "./hooks";
import { JudulPanel, PenandaHalaman, PesanPanel } from "./layar-tv";

/** Nama kelas ringkas untuk ubin, mis. "KRIS (Kelas Rawat Inap Standar)" → "KRIS". */
const namaPendek = (nama: string) => nama.replace(/\s*\(.*\)\s*$/, "").replace(/\s*\/\s*Intensif$/i, "");

function Ubin({ nama, tersedia, total, terisi, ringkas }: { nama: string; tersedia: number; total: number; terisi: number; ringkas: boolean }) {
  const habis = tersedia <= 0;
  const persen = total > 0 ? Math.min(100, Math.round((terisi / total) * 100)) : 0;
  return (
    <div className="tv-card flex min-w-0 flex-col" style={{ padding: "calc(var(--u) * 0.9) calc(var(--u) * 1.1)", gap: "calc(var(--u) * 0.35)" }}>
      <div className="flex items-center justify-between" style={{ gap: "calc(var(--u) * 0.5)" }}>
        <p className="tv-md tv-truncate font-extrabold">{nama}</p>
        {habis || !ringkas ? <span className={`tv-pill tv-xs ${habis ? "tv-bad" : "tv-ok"}`}>{habis ? "Penuh" : "Tersedia"}</span> : null}
      </div>
      <p className="flex items-baseline" style={{ gap: "calc(var(--u) * 0.4)" }}>
        <span className={`tv-3xl tv-num font-black ${habis ? "tv-bad-fg" : "tv-ok-fg"}`} style={{ lineHeight: 1, letterSpacing: "-0.02em" }}>
          {tersedia}
        </span>
        <span className="tv-sm tv-muted tv-num font-semibold">/ {total} TT</span>
      </p>
      <div className={`tv-bar ${persen >= 90 ? "tv-bad-fg" : persen >= 70 ? "tv-warn-fg" : "tv-info-fg"}`} title={`Terisi ${persen}%`}>
        <span style={{ width: `${persen}%` }} />
      </div>
      {!ringkas && (
        <p className="tv-xs tv-muted tv-num font-semibold">
          Terisi {terisi} · {persen}%
        </p>
      )}
    </div>
  );
}

type BarisKamar = DataKamar["ruang"][number]["kelas"][number] & { unit_nama: string; key: string };

export function PanelKamar({ unitIds, interval, ringkas = false }: { unitIds: number[]; interval: number; ringkas?: boolean }) {
  const { data, isLoading, isError } = useKamarPublik(unitIds);
  useDisplayRefresh("kamar");
  const baris: BarisKamar[] = (data?.ruang ?? []).flatMap((r) => r.kelas.map((k) => ({ ...k, unit_nama: r.unit_nama, key: `${r.unit_id}-${k.kelas_id}` })));
  const { ref, tampil, halaman, jumlahHalaman } = useHalamanOtomatis(baris, interval);
  const isolasi = baris.reduce((s, b) => ({ total: s.total + b.isolasi_total, tersedia: s.tersedia + b.isolasi_tersedia }), { total: 0, tersedia: 0 });
  const grid = ringkas ? "minmax(0,2fr) minmax(0,1.1fr) repeat(2, minmax(0,0.8fr))" : "minmax(0,2fr) minmax(0,1.3fr) repeat(3, minmax(0,0.7fr))";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <JudulPanel
        ikon={<BedDouble className="tv-icon" />}
        kanan={
          data ? (
            <span className="flex shrink-0 items-center" style={{ gap: "calc(var(--u) * 0.5)" }}>
              {!ringkas && data.total.disiapkan > 0 ? (
                <span className="tv-pill tv-sm tv-info">
                  <Sparkles className="tv-icon" /> Disiapkan <b className="tv-num">{data.total.disiapkan}</b>
                </span>
              ) : null}
              <span className="tv-pill tv-md tv-ok">
                Tersedia <b className="tv-num">{data.total.tersedia}</b>
                <span className="tv-sm" style={{ opacity: 0.75 }}>/ {data.total.total}</span>
              </span>
            </span>
          ) : null
        }
      >
        Ketersediaan Kamar Rawat Inap
      </JudulPanel>

      {isLoading ? (
        <PesanPanel>Memuat data kamar…</PesanPanel>
      ) : isError && !data ? (
        <PesanPanel>Data kamar belum dapat dimuat</PesanPanel>
      ) : !baris.length ? (
        <PesanPanel ikon={<BedDouble className="tv-icon" />}>Belum ada data tempat tidur</PesanPanel>
      ) : (
        <>
          {/* Ringkasan per kelas */}
          <div className="grid shrink-0" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(calc(var(--u) * 14), 1fr))", gap: "calc(var(--u) * 0.8)", marginBottom: "calc(var(--u) * 1.2)" }}>
            {(data?.per_kelas ?? []).map((k) => (
              <Ubin key={k.kelas_kode ?? k.kelas_nama} nama={namaPendek(k.kelas_nama)} tersedia={k.tersedia} total={k.total} terisi={k.terisi} ringkas={ringkas} />
            ))}
            {isolasi.total > 0 && <Ubin nama="Isolasi" tersedia={isolasi.tersedia} total={isolasi.total} terisi={isolasi.total - isolasi.tersedia} ringkas={ringkas} />}
          </div>

          {/* Tabel per ruang × kelas (layar gabungan: kolom Total disembunyikan agar muat). */}
          <div className="tv-row-head tv-sm shrink-0" style={{ gridTemplateColumns: grid }}>
            <span>Ruang</span>
            <span>Kelas</span>
            {!ringkas && <span className="text-right">Total</span>}
            <span className="text-right">Terisi</span>
            <span className="text-right">Tersedia</span>
          </div>
          <div ref={ref} className="tv-list">
            {tampil.map((b) => (
              <div key={b.key} className="tv-row" style={{ gridTemplateColumns: grid }}>
                <span className="tv-md tv-truncate font-bold">{b.unit_nama}</span>
                <span className="flex min-w-0 items-center" style={{ gap: "calc(var(--u) * 0.4)" }}>
                  <span className="tv-pill tv-sm tv-neutral" style={{ color: "var(--tv-fg)", maxWidth: "100%" }}>
                    <span className="tv-truncate">{namaPendek(b.kelas_nama)}</span>
                  </span>
                  {b.isolasi_total > 0 ? <ShieldPlus className="tv-icon tv-warn-fg tv-md" aria-label="Ada kamar isolasi" /> : null}
                </span>
                {!ringkas && <span className="tv-lg tv-num tv-muted text-right font-bold">{b.total}</span>}
                <span className="tv-lg tv-num tv-muted text-right font-bold">{b.terisi}</span>
                <span className="flex items-center justify-end">
                  <span className={`tv-xl tv-num font-black ${b.tersedia > 0 ? "tv-ok-fg" : "tv-bad-fg"}`} style={{ lineHeight: 1 }}>
                    {b.tersedia}
                  </span>
                </span>
              </div>
            ))}
          </div>
          <PenandaHalaman halaman={halaman} jumlah={jumlahHalaman} />
          <p className={`${ringkas ? "tv-xs" : "tv-sm"} tv-subtle tv-truncate shrink-0 text-center font-medium`} style={{ marginTop: "calc(var(--u) * 0.6)" }}>
            Diperbarui {jamDari(data?.diperbarui)} WIB{data && data.total.disiapkan > 0 ? ` · ${data.total.disiapkan} tempat tidur sedang disiapkan` : ""} · Ketersediaan dapat berubah sewaktu-waktu, konfirmasi di
            loket pendaftaran.
          </p>
        </>
      )}
    </div>
  );
}
