"use client";

/**
 * ANJUNGAN SEP MANDIRI (N2-29) — dipakai di /kiosk (layar sentuh, tanpa login).
 *   1. Pilih dokumen: rujukan / surat kontrol / kartu JKN → pindai QR / barcode atau ketik nomor.
 *   2. Server memeriksa kepesertaan, rujukan / surat kontrol, data RM, jadwal dokter. Layar hanya
 *      menampilkan data tersamar (nama & No. kartu) — tanpa No. RM / data klinis.
 *   3. Validasi biometrik (sidik jari / FRISTA) di alat yang tersedia → "Periksa".
 *   4. Pilih dokter → SEP & nomor antrean poli diterbitkan, dicetak otomatis (struk 80 mm).
 * Gagal di langkah mana pun → pesan jelas + arahan ke loket pendaftaran.
 * Token perangkat dipasang petugas sekali: buka /kiosk?pasang-apm=1 (lihat KioskPasangApm).
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, CreditCard, Fingerprint, FileText, RefreshCw, ScanLine, Stethoscope, UserRound } from "lucide-react";
import { QrScanner } from "@/components/media/qr-scanner";
import { errorMessage } from "@/lib/api";
import { tanggal } from "@/lib/format";
import { cn } from "@/lib/cn";
import { TicketContent } from "./ticket";
import { apmFetch, bacaTokenApm, simpanTokenApm, type HasilCek, type HasilSep, type StatusApm } from "./kiosk-sep-api";

type Jenis = "RUJUKAN" | "KONTROL" | "KARTU";
/** `panjang`: panjang nomor yang sah (KARTU: No. kartu JKN 13 digit ATAU NIK KTP 16 digit). */
const JENIS: Record<Jenis, { judul: string; contoh: string; panjang: readonly number[]; icon: typeof FileText }> = {
  RUJUKAN: { judul: "Surat rujukan", contoh: "19 karakter, mis. 0101R0011025P000123", panjang: [19], icon: FileText },
  KONTROL: { judul: "Surat kontrol", contoh: "19 karakter, mis. 0301R0011125K000123", panjang: [19], icon: Stethoscope },
  KARTU: { judul: "Kartu JKN / KTP", contoh: "13 digit No. kartu JKN atau 16 digit NIK KTP", panjang: [13, 16], icon: CreditCard },
};
const maksPanjang = (j: Jenis) => Math.max(...JENIS[j].panjang);
const panjangSah = (j: Jenis, n: string) => JENIS[j].panjang.includes(n.length);
const IDLE_MS = 180_000;
const RESET_HASIL = 20;

/** Status anjungan SEP mandiri (tombol di beranda kiosk hanya tampil bila aktif). */
export function useStatusApm() {
  const [status, setStatus] = useState<StatusApm | null>(null);
  useEffect(() => {
    if (!bacaTokenApm()) return;
    let batal = false;
    const muat = () =>
      apmFetch<StatusApm>("/status")
        .then((s) => !batal && setStatus(s))
        .catch(() => !batal && setStatus(null));
    void muat();
    const t = setInterval(muat, 5 * 60_000);
    return () => {
      batal = true;
      clearInterval(t);
    };
  }, []);
  return status;
}

/** Pemasangan token perangkat oleh petugas (sekali per perangkat). */
export function KioskPasangApm({ onSelesai }: { onSelesai: () => void }) {
  const [token, setToken] = useState("");
  const [pesan, setPesan] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pasang = async () => {
    setBusy(true);
    setPesan(null);
    try {
      const s = await apmFetch<StatusApm>("/status", undefined, token.trim());
      simpanTokenApm(token.trim());
      setPesan(`Terpasang: ${s.perangkat.nama}${s.sep_mandiri.aktif ? "" : ` — SEP mandiri belum aktif (${s.sep_mandiri.alasan})`}`);
      setTimeout(onSelesai, 2500);
    } catch (e) {
      setPesan(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto w-full max-w-xl space-y-4">
      <h1 className="text-3xl font-extrabold">Pasang perangkat anjungan</h1>
      <p className="text-muted">Tempel token perangkat dari menu Pendaftaran → Anjungan SEP Mandiri. Token hanya disimpan di perangkat ini.</p>
      <input
        value={token}
        onChange={(e) => setToken(e.target.value)}
        type="password"
        autoComplete="off"
        placeholder="apm_…"
        className="h-14 w-full rounded-2xl border-2 border-border-strong bg-surface px-4 text-lg outline-none focus:border-primary-500"
      />
      <div className="flex gap-3">
        <button disabled={busy || token.trim().length < 20} onClick={pasang} className="rounded-2xl bg-primary-600 px-8 py-4 text-lg font-bold text-white disabled:opacity-50">
          Pasang
        </button>
        <button
          onClick={() => {
            simpanTokenApm(null);
            setPesan("Token perangkat dihapus dari anjungan ini.");
          }}
          className="rounded-2xl border-2 border-border px-6 py-4 font-semibold"
        >
          Hapus token
        </button>
        <button onClick={onSelesai} className="rounded-2xl px-6 py-4 font-semibold text-muted">
          Kembali
        </button>
      </div>
      {pesan && <p className="rounded-xl bg-surface p-4 font-semibold">{pesan}</p>}
    </div>
  );
}

/** Lembar cetak SEP ringkas (struk 80 mm) + tiket antrean. */
function CetakSepStruk({ h, rsNama, rsAlamat }: { h: HasilSep; rsNama: string; rsAlamat?: string }) {
  const s = h.sep;
  const baris: [string, string | null | undefined][] = [
    ["No. SEP", s.noSep],
    ["Tgl. SEP", tanggal(s.tglSep)],
    ["No. Kartu", s.peserta.noKartu],
    ["No. MR", s.peserta.noMr],
    ["Nama", s.peserta.nama],
    ["Tgl. Lahir", s.peserta.tglLahir ? `${tanggal(s.peserta.tglLahir)} (${s.peserta.kelamin ?? "-"})` : null],
    ["Peserta", s.peserta.jnsPeserta],
    ["Jns. Rawat", s.jnsPelayanan],
    ["Poli", s.poli],
    ["Dokter", s.dpjp],
    ["Faskes Perujuk", s.perujuk],
    ["No. Rujukan", s.noRujukan],
    ["Diagnosa Awal", s.diagnosa],
    ["Kls. Hak", s.peserta.hakKelas],
  ];
  return (
    <div className="w-[72mm] p-2 font-sans text-black">
      <p className="text-center text-[12px] font-extrabold uppercase leading-tight">{rsNama}</p>
      <p className="text-center text-[11px] font-bold">SURAT ELIGIBILITAS PESERTA</p>
      <p className="text-center text-[9px]">BPJS Kesehatan — SEP mandiri anjungan</p>
      <div className="my-1 border-t border-dashed border-black" />
      <table className="w-full text-[9.5px] leading-tight">
        <tbody>
          {baris.map(([k, v]) => (
            <tr key={k} className="align-top">
              <td className="w-[22mm] pr-1">{k}</td>
              <td className="font-semibold">{v || "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[8px] italic leading-tight">*Saya menyetujui BPJS Kesehatan untuk menggunakan informasi medis pasien jika diperlukan. SEP bukan sebagai bukti penjaminan peserta.</p>
      <div className="my-2 border-t border-dashed border-black" />
      <TicketContent rsNama={rsNama} rsAlamat={rsAlamat} kode={h.antrean.kode} tujuan={h.antrean.tujuan} dokter={h.antrean.dokter_nama} waktu={h.antrean.created_at} menungguSebelum={h.antrean.menunggu_sebelum} />
    </div>
  );
}

export function KioskSepMandiri({ rsNama, rsAlamat, onSelesai }: { rsNama: string; rsAlamat?: string; onSelesai: () => void }) {
  const [step, setStep] = useState<"pilih" | "input" | "rujukan" | "konfirmasi" | "hasil">("pilih");
  const [jenis, setJenis] = useState<Jenis>("RUJUKAN");
  const [nomor, setNomor] = useState("");
  const [scanOpen, setScanOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);
  const [cek, setCek] = useState<HasilCek | null>(null);
  const [pilihanDokter, setPilihanDokter] = useState<{ unit_id: number; nakes_id: number } | null>(null);
  const [bioPesan, setBioPesan] = useState<string | null>(null);
  const [hasil, setHasil] = useState<HasilSep | null>(null);
  const [hitung, setHitung] = useState(RESET_HASIL);
  const cetakRef = useRef<HTMLDivElement>(null);
  const [tinggiMm, setTinggiMm] = useState(200);
  // Ref agar timer tidak ter-reset setiap induk merender ulang (jam anjungan berdetak tiap 30 detik).
  const selesaiRef = useRef(onSelesai);
  useEffect(() => {
    selesaiRef.current = onSelesai;
  });

  // Ditinggal tanpa sentuhan → kembali ke beranda (data sesi dibuang).
  useEffect(() => {
    if (step === "hasil") return;
    const selesai = () => selesaiRef.current();
    let t = setTimeout(selesai, IDLE_MS);
    const aktif = () => {
      clearTimeout(t);
      t = setTimeout(selesai, IDLE_MS);
    };
    window.addEventListener("pointerdown", aktif);
    window.addEventListener("keydown", aktif);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pointerdown", aktif);
      window.removeEventListener("keydown", aktif);
    };
  }, [step]);

  // Hasil: ukur struk → cetak → kembali ke beranda setelah hitung mundur.
  useEffect(() => {
    if (step !== "hasil") return;
    const el = cetakRef.current;
    if (el) setTinggiMm(Math.ceil((el.getBoundingClientRect().height * 25.4) / 96) + 4);
    setHitung(RESET_HASIL);
    const p = setTimeout(() => window.print(), 400);
    const t = setInterval(() => setHitung((c) => c - 1), 1000);
    return () => {
      clearTimeout(p);
      clearInterval(t);
    };
  }, [step]);
  useEffect(() => {
    if (step === "hasil" && hitung <= 0) selesaiRef.current();
  }, [hitung, step]);

  const kirimCek = async (j: Jenis, no: string) => {
    if (busy) return;
    setBusy(true);
    setGalat(null);
    try {
      const r = await apmFetch<HasilCek>("/sep/cek", { jenis: j, nomor: no.trim().toUpperCase() });
      setCek(r);
      if (r.pilihan_rujukan) setStep("rujukan");
      else {
        const sesuai = r.dokter.find((d) => d.sesuai_surat);
        setPilihanDokter(sesuai ? { unit_id: sesuai.unit_id, nakes_id: sesuai.nakes_id } : r.dokter.length === 1 ? { unit_id: r.dokter[0].unit_id, nakes_id: r.dokter[0].nakes_id } : null);
        setBioPesan(null);
        setStep("konfirmasi");
      }
    } catch (e) {
      setGalat(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const periksaBio = async () => {
    if (!cek?.sesi || busy) return;
    setBusy(true);
    setGalat(null);
    try {
      const r = await apmFetch<{ valid: boolean; status: string; pesan: string }>("/sep/biometrik", { sesi: cek.sesi });
      setBioPesan(r.pesan);
      setCek({ ...cek, biometrik: { status: r.status, valid: r.valid } });
    } catch (e) {
      setGalat(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const terbitkan = async () => {
    if (!cek?.sesi || !pilihanDokter || busy) return;
    setBusy(true);
    setGalat(null);
    try {
      const r = await apmFetch<HasilSep>("/sep/terbitkan", { sesi: cek.sesi, ...pilihanDokter });
      setHasil(r);
      setStep("hasil");
    } catch (e) {
      setGalat(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const bigBtn = "flex w-full items-center gap-5 rounded-3xl border-2 border-border bg-surface p-6 text-left shadow-card transition active:scale-[0.98] hover:border-primary-400 disabled:opacity-50";
  const kembali = (ke: () => void) => (
    <button onClick={ke} className="mb-6 inline-flex items-center gap-2 text-lg font-semibold text-muted">
      <ArrowLeft className="size-6" /> Kembali
    </button>
  );

  return (
    <>
      <style>{`@media print { @page { size: 80mm ${tinggiMm}mm; margin: 0; } }`}</style>
      {/* Portal ke <body>: layar anjungan (print:hidden) tidak ikut tercetak, hanya struk ini. */}
      {hasil &&
        createPortal(
          <div ref={cetakRef} aria-hidden className="pointer-events-none fixed -left-[10000px] top-0 print:static">
            <CetakSepStruk h={hasil} rsNama={rsNama} rsAlamat={rsAlamat} />
          </div>,
          document.body,
        )}
      <div className="mx-auto w-full max-w-3xl print:hidden">
        {galat && (
          <div role="alert" className="mb-6 rounded-2xl border-2 border-danger bg-danger-soft p-5 text-lg font-semibold text-danger">
            {galat}
          </div>
        )}

        {step === "pilih" && (
          <div className="space-y-5">
            {kembali(onSelesai)}
            <h1 className="text-3xl font-extrabold">SEP mandiri peserta BPJS Kesehatan</h1>
            <p className="text-lg text-muted">Pilih dokumen yang Anda bawa.</p>
            {(Object.keys(JENIS) as Jenis[]).map((j) => {
              const Ikon = JENIS[j].icon;
              return (
                <button
                  key={j}
                  className={bigBtn}
                  onClick={() => {
                    setJenis(j);
                    setNomor("");
                    setGalat(null);
                    setStep("input");
                  }}
                >
                  <span className="grid size-16 shrink-0 place-items-center rounded-2xl bg-primary-600 text-white">
                    <Ikon className="size-8" />
                  </span>
                  <span>
                    <span className="block text-2xl font-extrabold">{JENIS[j].judul}</span>
                    <span className="block text-muted">{JENIS[j].contoh}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {step === "input" && (
          <div className="mx-auto max-w-xl">
            {kembali(() => setStep("pilih"))}
            <h1 className="mb-2 text-3xl font-extrabold">{JENIS[jenis].judul}</h1>
            <p className="mb-6 text-lg text-muted">Pindai kode pada dokumen, atau ketik nomornya ({JENIS[jenis].contoh}).</p>
            <button className={cn(bigBtn, "mb-6 justify-center")} disabled={busy} onClick={() => setScanOpen(true)}>
              <ScanLine className="size-10 text-primary-600" />
              <span className="text-2xl font-extrabold">Pindai</span>
            </button>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void kirimCek(jenis, nomor);
              }}
              className="flex gap-3"
            >
              <input
                value={nomor}
                onChange={(e) => setNomor((jenis === "KARTU" ? e.target.value.replace(/\D/g, "") : e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, "")).slice(0, maksPanjang(jenis)))}
                inputMode={jenis === "KARTU" ? "numeric" : "text"}
                autoComplete="off"
                placeholder="Nomor"
                aria-label={`Nomor ${JENIS[jenis].judul}`}
                className="h-16 min-w-0 flex-1 rounded-2xl border-2 border-border-strong bg-surface px-5 text-2xl font-bold tracking-wider outline-none focus:border-primary-500"
              />
              <button type="submit" disabled={busy || !panjangSah(jenis, nomor)} className="rounded-2xl bg-primary-600 px-8 text-xl font-bold text-white disabled:opacity-50">
                {busy ? "Memeriksa…" : "Lanjut"}
              </button>
            </form>
            <QrScanner
              open={scanOpen}
              onOpenChange={setScanOpen}
              onResult={(text) => {
                setScanOpen(false);
                const bersih = (jenis === "KARTU" ? text.replace(/\D/g, "") : text.toUpperCase().replace(/[^0-9A-Z]/g, "")).slice(0, maksPanjang(jenis));
                setNomor(bersih);
                if (panjangSah(jenis, bersih)) void kirimCek(jenis, bersih);
              }}
            />
          </div>
        )}

        {step === "rujukan" && cek?.pilihan_rujukan && (
          <div>
            {kembali(() => setStep("input"))}
            <h1 className="mb-6 text-3xl font-extrabold">Pilih rujukan yang dipakai hari ini</h1>
            <div className="space-y-3">
              {cek.pilihan_rujukan.map((r) => (
                <button key={r.nomor} className={bigBtn} disabled={busy} onClick={() => void kirimCek("RUJUKAN", r.nomor)}>
                  <FileText className="size-10 shrink-0 text-primary-600" />
                  <span>
                    <span className="block text-xl font-bold">{r.poli}</span>
                    <span className="block text-muted">
                      {r.perujuk} · {tanggal(r.tanggal)}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {step === "konfirmasi" && cek?.sesi && (
          <div className="space-y-6">
            {kembali(() => setStep("pilih"))}
            <div className="rounded-3xl bg-surface p-6 shadow-card">
              <p className="text-muted">Peserta</p>
              <p className="text-2xl font-extrabold tracking-wide">{cek.peserta.nama}</p>
              <p className="text-lg text-muted">
                No. kartu {cek.peserta.no_kartu}
                {cek.peserta.hak_kelas ? ` · ${cek.peserta.hak_kelas}` : ""}
              </p>
              <p className="mt-3 text-lg">
                {cek.referensi.jenis === "KONTROL" ? "Surat kontrol" : "Rujukan"} {cek.referensi.nomor} — <b>{cek.referensi.poli}</b>
                {cek.referensi.perujuk ? ` · ${cek.referensi.perujuk}` : ""}
              </p>
            </div>

            <div className={cn("rounded-3xl border-2 p-6", cek.biometrik.valid ? "border-success bg-success-soft" : "border-warning bg-warning-soft")}>
              <p className="flex items-center gap-3 text-2xl font-extrabold">
                <Fingerprint className="size-8" /> {cek.biometrik.valid ? "Validasi biometrik berhasil" : "Validasi biometrik diperlukan"}
              </p>
              {!cek.biometrik.valid && (
                <>
                  <p className="mt-2 text-lg">Letakkan jari Anda pada alat sidik jari, atau lakukan pengenalan wajah (FRISTA) di alat yang tersedia, lalu sentuh &quot;Periksa&quot;.</p>
                  {bioPesan && <p className="mt-2 font-semibold">{bioPesan}</p>}
                  <button disabled={busy} onClick={periksaBio} className="mt-4 inline-flex items-center gap-2 rounded-2xl bg-primary-600 px-8 py-4 text-xl font-bold text-white disabled:opacity-50">
                    <RefreshCw className={cn("size-6", busy && "animate-spin")} /> Periksa
                  </button>
                </>
              )}
            </div>

            <div>
              <h2 className="mb-3 text-xl font-bold">Pilih dokter</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {cek.dokter.map((d) => {
                  const dipilih = pilihanDokter?.nakes_id === d.nakes_id && pilihanDokter.unit_id === d.unit_id;
                  return (
                    <button
                      key={`${d.unit_id}:${d.nakes_id}`}
                      onClick={() => setPilihanDokter({ unit_id: d.unit_id, nakes_id: d.nakes_id })}
                      className={cn(bigBtn, "p-4", dipilih && "border-primary-600 ring-4 ring-primary-200")}
                      aria-pressed={dipilih}
                    >
                      <UserRound className="size-8 shrink-0 text-primary-600" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-lg font-bold">{d.nama}</span>
                        <span className="block text-muted">
                          {d.unit_nama} · {d.jam} · sisa {d.sisa}
                        </span>
                        {d.sesuai_surat && <span className="mt-1 inline-block rounded-lg bg-success-soft px-2 text-sm font-bold text-success">Sesuai surat kontrol</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              disabled={busy || !cek.biometrik.valid || !pilihanDokter}
              onClick={terbitkan}
              className="w-full rounded-3xl bg-primary-600 py-6 text-2xl font-extrabold text-white disabled:opacity-50"
            >
              {busy ? "Memproses SEP…" : "Terbitkan SEP & ambil nomor antrean"}
            </button>
          </div>
        )}

        {step === "hasil" && hasil && (
          <div className="mx-auto max-w-lg text-center">
            <div className="rounded-3xl bg-surface p-10 shadow-pop">
              <p className="text-lg font-semibold text-muted">SEP terbit · Nomor antrean Anda</p>
              <p className="tabular my-3 text-8xl font-black tracking-tight text-primary-700 dark:text-primary-300">{hasil.antrean.kode}</p>
              <p className="text-2xl font-bold">{hasil.antrean.tujuan}</p>
              {hasil.antrean.dokter_nama && <p className="text-lg text-muted">{hasil.antrean.dokter_nama}</p>}
              <p className="mt-4 text-lg">{hasil.antrean.menunggu_sebelum} antrean di depan Anda</p>
              <p className="mt-2 text-muted">No. SEP {hasil.sep.noSep}</p>
              {hasil.peringatan && <p className="mt-4 rounded-xl bg-warning-soft px-4 py-3 font-semibold text-warning">{hasil.peringatan}</p>}
              <p className="mt-6 text-muted">SEP & tiket sedang dicetak. Silakan ambil lembar Anda.</p>
            </div>
            <div className="mt-8 flex justify-center gap-3">
              <button onClick={() => window.print()} className="rounded-2xl border-2 border-border px-8 py-4 text-xl font-bold">
                Cetak ulang
              </button>
              <button onClick={onSelesai} className="rounded-2xl bg-primary-600 px-10 py-4 text-xl font-bold text-white">
                Selesai ({Math.max(0, hitung)})
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
