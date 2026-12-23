"use client";

/**
 * ANJUNGAN PASIEN MANDIRI (APM) — layar sentuh untuk mengambil nomor antrean.
 * Tidak memerlukan login. Tiket dicetak otomatis ke printer thermal 80 mm
 * (atur printer default browser anjungan + mode kiosk agar tanpa dialog).
 */
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Accessibility, ClipboardList, Fingerprint, Hospital, QrCode, ScanLine, Stethoscope, UserRound } from "lucide-react";
import { QrScanner } from "@/components/media/qr-scanner";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import { tanggalHari } from "@/lib/format";
import { useBranding } from "@/components/providers/branding";
import { Spinner } from "@/components/ui/feedback";
import { useLayananHariIni, type TiketAntrean } from "./api";
import { TicketContent } from "./ticket";
import { KioskPasangApm, KioskSepMandiri, useStatusApm } from "./kiosk-sep";

const RESET_SECONDS = 10;

export function KioskScreen() {
  const { rumah_sakit: rs, branding } = useBranding();
  const [step, setStep] = useState<"home" | "poli" | "booking" | "tiket" | "sep" | "pasang-apm">("home");
  // [N2-29] SEP mandiri: tampil bila perangkat terdaftar & bridging aktif; pemasangan token: /kiosk?pasang-apm=1
  const apm = useStatusApm();
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("pasang-apm") === "1") setStep("pasang-apm");
  }, []);
  const [kodeBooking, setKodeBooking] = useState("");
  const [scanOpen, setScanOpen] = useState(false);
  const [pesan, setPesan] = useState<string | null>(null);
  const [prioritas, setPrioritas] = useState(false);
  const [tiket, setTiket] = useState<(TiketAntrean & { tujuan: string }) | null>(null);
  const tiketRef = useRef<HTMLDivElement>(null);
  const [tinggiTiketMm, setTinggiTiketMm] = useState(100);
  // Ukur tiket sebelum window.print() (dipanggil 300 ms setelah tiket tampil).
  useEffect(() => {
    const el = tiketRef.current;
    if (tiket && el) setTinggiTiketMm(Math.ceil((el.getBoundingClientRect().height * 25.4) / 96) + 2);
  }, [tiket]);
  const [busy, setBusy] = useState(false);
  const [countdown, setCountdown] = useState(RESET_SECONDS);
  const [now, setNow] = useState<Date | null>(null);
  const layanan = useLayananHariIni();

  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const reset = () => {
    setStep("home");
    setTiket(null);
    setPrioritas(false);
    setKodeBooking("");
    setPesan(null);
  };

  /** Check-in pasien yang sudah booking (portal pasien / Mobile JKN). */
  const checkin = async (kode: string) => {
    const k = kode.trim().toUpperCase();
    if (busy || k.length < 5) return;
    setBusy(true);
    try {
      const t = await api.post<TiketAntrean & { tujuan: string | null; pesan: string | null }>("/antrean/publik/checkin", { kode: k });
      setPesan(t.pesan);
      if (t.kode) {
        setTiket({ ...t, tujuan: t.tujuan ?? "Poliklinik" });
        setStep("tiket");
      } else {
        toast.success(t.pesan ?? "Check-in berhasil. Silakan ke loket pendaftaran.");
        reset();
      }
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };

  // Setelah tiket keluar: cetak otomatis, lalu kembali ke awal dalam 10 detik.
  useEffect(() => {
    if (step !== "tiket") return;
    setCountdown(RESET_SECONDS);
    const p = setTimeout(() => window.print(), 300);
    const t = setInterval(() => setCountdown((c) => c - 1), 1000);
    return () => {
      clearTimeout(p);
      clearInterval(t);
    };
  }, [step]);
  useEffect(() => {
    if (step === "tiket" && countdown <= 0) reset();
  }, [countdown, step]);

  // Anjungan ditinggal di tengah jalan (layar poli / booking, atau tombol prioritas tersentuh) →
  // kembali ke awal setelah 60 detik tanpa sentuhan, agar pasien berikutnya tidak mewarisi pilihan.
  useEffect(() => {
    if (step === "tiket" || step === "sep" || step === "pasang-apm" || (step === "home" && !prioritas)) return;
    let t = setTimeout(reset, 60_000);
    const aktif = () => {
      clearTimeout(t);
      t = setTimeout(reset, 60_000);
    };
    window.addEventListener("pointerdown", aktif);
    window.addEventListener("keydown", aktif);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pointerdown", aktif);
      window.removeEventListener("keydown", aktif);
    };
  }, [step, prioritas]);

  const ambil = async (body: { jenis: "ADMISI" | "POLI"; unit_id?: number; nakes_id?: number }, tujuan: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const t = await api.post<TiketAntrean>("/antrean/publik/ambil", { ...body, is_prioritas: prioritas });
      setTiket({ ...t, tujuan });
      setStep("tiket");
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };

  const bigBtn = "flex w-full items-center gap-5 rounded-3xl border-2 border-border bg-surface p-7 text-left shadow-card transition active:scale-[0.98] hover:border-primary-400 disabled:opacity-50";

  return (
    <>
      {/* Hanya tiket yang tercetak; tampilan anjungan disembunyikan saat print.
          "80mm auto" bukan ukuran @page yang sah (browser jatuh ke A4 global → tiket
          diperkecil di printer thermal) → tinggi kertas = tinggi tiket yang diukur. */}
      {step !== "sep" && <style>{`@media print { @page { size: 80mm ${tinggiTiketMm}mm; margin: 0; } }`}</style>}
      {tiket && (
        // Dirender di luar layar (bukan display:none) agar tingginya bisa diukur.
        <div ref={tiketRef} aria-hidden className="pointer-events-none fixed -left-[10000px] top-0 print:static">
          <TicketContent
            rsNama={rs.nama}
            rsAlamat={rs.alamat}
            kode={tiket.kode}
            tujuan={tiket.tujuan}
            dokter={tiket.dokter_nama}
            waktu={tiket.created_at}
            menungguSebelum={tiket.menunggu_sebelum}
            prioritas={Boolean(tiket.is_prioritas)}
          />
        </div>
      )}

      <div className="flex min-h-screen select-none flex-col bg-gradient-to-b from-primary-50 to-bg print:hidden dark:from-primary-900/20">
        <header className="flex items-center justify-between gap-4 px-10 py-6">
          <div className="flex items-center gap-4">
            {branding.logo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={branding.logo_url} alt="" className="size-16 object-contain" />
            ) : (
              <div className="grid size-16 place-items-center rounded-2xl bg-primary-600 text-white">
                <Hospital className="size-8" />
              </div>
            )}
            <div>
              <p className="text-2xl font-extrabold">{rs.nama}</p>
              <p className="text-muted">{branding.slogan || "Anjungan Pasien Mandiri"}</p>
            </div>
          </div>
          <div className="text-right">
            <p className="tabular text-3xl font-extrabold">{now?.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}</p>
            <p className="text-muted">{now ? tanggalHari(now) : ""}</p>
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center px-8 pb-10">
          {step === "home" && (
            <div className="space-y-6">
              <h1 className="text-center text-4xl font-extrabold tracking-tight">Silakan pilih layanan</h1>
              <button className={bigBtn} disabled={busy} onClick={() => ambil({ jenis: "ADMISI" }, "Loket Pendaftaran")}>
                <span className="grid size-20 shrink-0 place-items-center rounded-2xl bg-primary-600 text-white">
                  <ClipboardList className="size-10" />
                </span>
                <span>
                  <span className="block text-3xl font-extrabold">Pendaftaran</span>
                  <span className="block text-lg text-muted">Pasien baru, pasien lama, BPJS, umum, asuransi</span>
                </span>
              </button>
              <button className={bigBtn} disabled={busy} onClick={() => setStep("poli")}>
                <span className="grid size-20 shrink-0 place-items-center rounded-2xl bg-accent-500 text-white">
                  <Stethoscope className="size-10" />
                </span>
                <span>
                  <span className="block text-3xl font-extrabold">Antrean Poliklinik</span>
                  <span className="block text-lg text-muted">Pilih poli & dokter yang praktik hari ini</span>
                </span>
              </button>
              <button className={bigBtn} disabled={busy} onClick={() => setStep("booking")}>
                <span className="grid size-20 shrink-0 place-items-center rounded-2xl bg-success text-white">
                  <QrCode className="size-10" />
                </span>
                <span>
                  <span className="block text-3xl font-extrabold">Saya sudah booking</span>
                  <span className="block text-lg text-muted">Check-in dengan kode booking Mobile JKN / portal pasien</span>
                </span>
              </button>
              {apm?.sep_mandiri.aktif && (
                <button className={bigBtn} disabled={busy} onClick={() => setStep("sep")}>
                  <span className="grid size-20 shrink-0 place-items-center rounded-2xl bg-primary-700 text-white">
                    <Fingerprint className="size-10" />
                  </span>
                  <span>
                    <span className="block text-3xl font-extrabold">SEP mandiri BPJS</span>
                    <span className="block text-lg text-muted">Rujukan / surat kontrol → validasi sidik jari / wajah → SEP & nomor poli</span>
                  </span>
                </button>
              )}
              <button
                onClick={() => setPrioritas((p) => !p)}
                className={cn("mx-auto flex items-center gap-3 rounded-2xl border-2 px-6 py-4 text-lg font-bold transition", prioritas ? "border-danger bg-danger-soft text-danger" : "border-border bg-surface text-muted")}
              >
                <Accessibility className="size-7" />
                {prioritas ? "✓ Antrean prioritas (lansia / disabilitas / ibu hamil)" : "Lansia / disabilitas / ibu hamil? Sentuh di sini"}
              </button>
            </div>
          )}

          {step === "poli" && (
            <div>
              <button onClick={() => setStep("home")} className="mb-6 inline-flex items-center gap-2 text-lg font-semibold text-muted">
                <ArrowLeft className="size-6" /> Kembali
              </button>
              <h1 className="mb-6 text-3xl font-extrabold">Pilih poli & dokter</h1>
              {layanan.isLoading ? (
                <Spinner />
              ) : !layanan.data?.length ? (
                <p className="rounded-2xl bg-surface p-10 text-center text-xl text-muted">Tidak ada jadwal praktik poli hari ini.</p>
              ) : (
                <div className="space-y-6">
                  {layanan.data.map((p) => (
                    <section key={p.unit_id}>
                      <h2 className="mb-3 text-xl font-bold">{p.unit_nama}</h2>
                      <div className="grid gap-3 sm:grid-cols-2">
                        {p.dokter.map((d) => (
                          <button
                            key={d.jadwal_id}
                            disabled={busy || d.sisa <= 0 || d.sudah_tutup}
                            onClick={() => {
                              void ambil({ jenis: "POLI", unit_id: p.unit_id, nakes_id: d.nakes_id }, p.unit_nama);
                            }}
                            className={cn(bigBtn, "p-5")}
                          >
                            <span className="grid size-14 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary-700 dark:text-primary-300">
                              <UserRound className="size-7" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-lg font-bold">{d.nama}</span>
                              <span className="block text-muted">
                                {d.jam_mulai}–{d.jam_selesai}
                              </span>
                            </span>
                            <span className={cn("rounded-xl px-3 py-1 text-sm font-bold", d.sisa > 0 && !d.sudah_tutup ? "bg-success-soft text-success" : "bg-danger-soft text-danger")}>
                              {d.sudah_tutup ? "Sudah tutup" : d.sisa > 0 ? `Sisa ${d.sisa}` : "Penuh"}
                            </span>
                          </button>
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              )}
            </div>
          )}

          {step === "sep" && <KioskSepMandiri rsNama={rs.nama} rsAlamat={rs.alamat} onSelesai={reset} />}
          {step === "pasang-apm" && <KioskPasangApm onSelesai={() => window.location.replace("/kiosk")} />}

          {step === "booking" && (
            <div className="mx-auto w-full max-w-xl">
              <button onClick={reset} className="mb-6 inline-flex items-center gap-2 text-lg font-semibold text-muted">
                <ArrowLeft className="size-6" /> Kembali
              </button>
              <h1 className="mb-2 text-3xl font-extrabold">Check-in booking</h1>
              <p className="mb-8 text-lg text-muted">Pindai QR kode booking dari aplikasi, atau ketik kodenya.</p>
              <button className={cn(bigBtn, "mb-6 justify-center")} disabled={busy} onClick={() => setScanOpen(true)}>
                <ScanLine className="size-10 text-primary-600" />
                <span className="text-2xl font-extrabold">Pindai QR</span>
              </button>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void checkin(kodeBooking);
                }}
                className="flex gap-3"
              >
                <input
                  value={kodeBooking}
                  onChange={(e) => setKodeBooking(e.target.value.toUpperCase())}
                  placeholder="Kode booking"
                  autoComplete="off"
                  maxLength={30}
                  className="h-16 min-w-0 flex-1 rounded-2xl border-2 border-border-strong bg-surface px-5 text-2xl font-bold tracking-wider outline-none focus:border-primary-500"
                />
                <button type="submit" disabled={busy || kodeBooking.trim().length < 5} className="rounded-2xl bg-primary-600 px-8 text-xl font-bold text-white disabled:opacity-50">
                  Check-in
                </button>
              </form>
              <QrScanner
                open={scanOpen}
                onOpenChange={setScanOpen}
                onResult={(text) => {
                  setScanOpen(false);
                  setKodeBooking(text.toUpperCase());
                  void checkin(text);
                }}
              />
            </div>
          )}

          {step === "tiket" && tiket && (
            <div className="mx-auto w-full max-w-lg text-center">
              <div className="rounded-3xl bg-surface p-10 shadow-pop">
                <p className="text-lg font-semibold text-muted">Nomor antrean Anda</p>
                <p className="tabular my-3 text-8xl font-black tracking-tight text-primary-700 dark:text-primary-300">{tiket.kode}</p>
                <p className="text-2xl font-bold">{tiket.tujuan}</p>
                {tiket.dokter_nama && <p className="text-lg text-muted">{tiket.dokter_nama}</p>}
                <p className="mt-4 text-lg">{tiket.menunggu_sebelum} antrean di depan Anda</p>
                {pesan && <p className="mt-4 rounded-xl bg-warning-soft px-4 py-3 font-semibold text-warning">{pesan}</p>}
                <p className="mt-6 text-muted">Tiket sedang dicetak. Silakan ambil tiket Anda.</p>
              </div>
              <button onClick={reset} className="mt-8 rounded-2xl bg-primary-600 px-10 py-4 text-xl font-bold text-white">
                Selesai ({Math.max(0, countdown)})
              </button>
            </div>
          )}
        </main>
      </div>
    </>
  );
}
