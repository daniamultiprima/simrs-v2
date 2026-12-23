"use client";

/**
 * WHATSAPP SCAN QR (Baileys) — panel di kartu integrasi WHATSAPP_BAILEYS (Konsol → Integrasi).
 *
 * Super Admin menekan "Hubungkan" → server membuat QR → QR dirender DI BROWSER dari teks mentahnya
 * (library `qrcode`, data: URL) → dipindai dari WhatsApp di HP (Perangkat tertaut → Tautkan perangkat).
 * Status di-poll tiap 2 detik selama MENGHUBUNGKAN / MENUNGGU_SCAN; berhenti setelah terhubung/putus.
 * Endpoint: /api/v1/notifikasi/wa-baileys/{status,hubungkan,putuskan,uji} (izin sistem.kelola / sistem.integrasi).
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { toast } from "sonner";
import { Link2, Link2Off, QrCode, Send, Smartphone } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { relatif } from "@/lib/format";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Alert, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { TeleponInput } from "@/components/ui/standar-input";

export type WaBaileysStatus = {
  status: "NONAKTIF" | "MENGHUBUNGKAN" | "MENUNGGU_SCAN" | "TERHUBUNG" | "TERPUTUS";
  /** Teks mentah QR (hanya selama MENUNGGU_SCAN). */
  qr: string | null;
  qr_kedaluwarsa_at: string | null;
  /** Nomor tertaut tersamar, mis. "+62812****890". */
  nomor: string | null;
  nama: string | null;
  terhubung_at: string | null;
  galat: string | null;
  /** false = dimatikan di server ini (env WA_BAILEYS=0). */
  diizinkan: boolean;
  /** Saklar "Integrasi aktif" tersimpan (dapat tertunda ±30 dtk karena cache server). */
  aktif: boolean;
};

type HasilUjiWa = { ok: boolean; pesan: string; durasi_ms: number };

const KEY = ["sistem", "wa-baileys"] as const;
const BASE = "/notifikasi/wa-baileys";
const POLL: WaBaileysStatus["status"][] = ["MENGHUBUNGKAN", "MENUNGGU_SCAN"];

const LABEL: Record<WaBaileysStatus["status"], { label: string; tone: Tone }> = {
  NONAKTIF: { label: "Tidak terhubung", tone: "neutral" },
  MENGHUBUNGKAN: { label: "Menghubungkan…", tone: "info" },
  MENUNGGU_SCAN: { label: "Menunggu pindai QR", tone: "warning" },
  TERHUBUNG: { label: "Terhubung", tone: "success" },
  TERPUTUS: { label: "Terputus", tone: "danger" },
};

function useWaBaileysStatus() {
  return useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => api.get<WaBaileysStatus>(`${BASE}/status`, undefined, signal),
    refetchInterval: (q) => (q.state.data && POLL.includes(q.state.data.status) ? 2000 : false),
    refetchIntervalInBackground: false,
  });
}

/** QR dari teks mentah — dirender di browser (tidak ada gambar QR yang lewat jaringan). */
function QrWhatsApp({ value, size = 264 }: { value: string; size?: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let batal = false;
    QRCode.toDataURL(value, { errorCorrectionLevel: "L", margin: 2, width: size * 2 })
      .then((url) => !batal && setSrc(url))
      .catch(() => !batal && setSrc(null));
    return () => {
      batal = true;
    };
  }, [value, size]);
  if (!src) return <div className="animate-pulse rounded-xl bg-surface-2" style={{ width: size, height: size }} aria-label="Menyiapkan QR" />;
  // eslint-disable-next-line @next/next/no-img-element -- data: URL buatan sendiri, bukan aset statis
  return <img src={src} width={size} height={size} alt="QR untuk menautkan WhatsApp" className="rounded-xl border border-border bg-white p-1" />;
}

/** Sisa detik QR berlaku (diperbarui tiap detik). */
function SisaQr({ sampai }: { sampai: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const sisa = Math.max(0, Math.round((new Date(sampai).getTime() - now) / 1000));
  return <span>{sisa > 0 ? `QR diperbarui otomatis dalam ±${sisa} detik` : "Memperbarui QR…"}</span>;
}

/** `aktif` = saklar "Integrasi aktif" yang tersimpan (dari kartu integrasi, segar setelah Simpan). */
export function WaBaileysPanel({ aktif }: { aktif: boolean }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data, isLoading, error, refetch } = useWaBaileysStatus();
  const [tujuan, setTujuan] = useState("");
  const [hasilUji, setHasilUji] = useState<HasilUjiWa | null>(null);

  const simpan = (s: WaBaileysStatus) => qc.setQueryData(KEY, s);
  const hubungkan = useMutation({ mutationFn: () => api.post<WaBaileysStatus>(`${BASE}/hubungkan`), onSuccess: simpan });
  const putuskan = useMutation({ mutationFn: () => api.post<WaBaileysStatus>(`${BASE}/putuskan`), onSuccess: simpan });
  const uji = useMutation({ mutationFn: (no: string) => api.post<HasilUjiWa>(`${BASE}/uji`, { tujuan: no }) });

  if (isLoading) return <Spinner className="py-4" label="Memuat status WhatsApp…" />;
  if (error || !data) {
    return (
      <Alert tone="danger" title="Status WhatsApp scan QR tidak dapat dimuat">
        {errorMessage(error)}{" "}
        <button type="button" className="font-semibold underline" onClick={() => refetch()}>
          Coba lagi
        </button>
      </Alert>
    );
  }

  const s = data;
  const lbl = LABEL[s.status];

  const onHubungkan = async () => {
    try {
      const r = await hubungkan.mutateAsync();
      if (r.status === "TERHUBUNG") toast.success("WhatsApp terhubung");
      else if (r.status === "TERPUTUS" && r.galat) toast.error(r.galat);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const onPutuskan = async () => {
    const yes = await confirm({
      title: "Putuskan WhatsApp?",
      tone: "danger",
      description: "Perangkat tertaut SIMRS akan dikeluarkan dari WhatsApp dan sesinya dihapus. Pesan WhatsApp berhenti terkirim lewat nomor ini sampai QR dipindai lagi.",
      confirmText: "Ya, putuskan",
    });
    if (!yes) return;
    try {
      await putuskan.mutateAsync();
      setHasilUji(null);
      toast.success("WhatsApp diputuskan & sesi dihapus");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const onUji = async () => {
    if (!tujuan.trim()) return toast.warning("Isi nomor WhatsApp tujuan pesan uji");
    setHasilUji(null);
    try {
      setHasilUji(await uji.mutateAsync(tujuan));
    } catch (e) {
      setHasilUji({ ok: false, pesan: errorMessage(e), durasi_ms: 0 });
    }
  };

  return (
    <div className="space-y-4 rounded-xl border border-border bg-surface-2/40 p-4">
      <Alert tone="warning" title="Pustaka TIDAK RESMI — risiko nomor diblokir WhatsApp">
        Fitur ini memakai Baileys (protokol WhatsApp Web yang tidak resmi). WhatsApp dapat membatasi atau memblokir nomor yang dipakai, terutama untuk pesan massal. Gunakan{" "}
        <b>nomor khusus RS</b> (bukan nomor pribadi), jaga jeda antar pesan, dan untuk produksi utamakan <b>WhatsApp Business Platform — Cloud API (resmi)</b>. Bila Cloud API aktif, pesan selalu
        dikirim lewat Cloud API.
      </Alert>

      <div className="flex flex-wrap items-center gap-2">
        <Smartphone className="size-5 text-subtle" />
        <span className="font-semibold">Status koneksi:</span>
        <Badge tone={lbl.tone} dot>
          {lbl.label}
        </Badge>
        {s.status === "TERHUBUNG" && (
          <span className="text-sm text-muted">
            {s.nama ?? "-"} · <span className="font-mono">{s.nomor ?? "-"}</span>
            {s.terhubung_at ? ` · sejak ${relatif(s.terhubung_at)}` : ""}
          </span>
        )}
        {!aktif && <Badge tone="warning">Integrasi belum diaktifkan</Badge>}
      </div>

      {!s.diizinkan && (
        <Alert tone="info" title="Dimatikan di server ini">
          Environment <code>WA_BAILEYS=0</code> diset pada instans server ini — hubungkan dari instans yang menjalankan WhatsApp scan QR.
        </Alert>
      )}
      {s.galat && s.status !== "TERHUBUNG" && (
        <Alert tone={s.status === "TERPUTUS" ? "danger" : "info"} title={s.status === "TERPUTUS" ? "Koneksi terputus" : "Informasi"}>
          {s.galat}
        </Alert>
      )}
      {!aktif && (
        <p className="text-xs text-muted">
          Nyalakan saklar <b>Integrasi aktif</b> di atas lalu <b>Simpan</b> agar notifikasi & chatbot memakai nomor ini. QR tetap dapat dipindai lebih dulu.
        </p>
      )}

      {s.status === "MENUNGGU_SCAN" && s.qr ? (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          <QrWhatsApp value={s.qr} />
          <div className="space-y-2 text-sm">
            <p className="flex items-center gap-1.5 font-semibold">
              <QrCode className="size-4" /> Cara menautkan
            </p>
            <ol className="list-decimal space-y-1 pl-5 text-muted">
              <li>Buka WhatsApp di HP yang memakai nomor RS.</li>
              <li>
                Ketuk <b>⋮ / Setelan</b> → <b>Perangkat tertaut</b> → <b>Tautkan perangkat</b>.
              </li>
              <li>Pindai QR di samping ini dengan kamera HP.</li>
              <li>Tunggu hingga status berubah menjadi “Terhubung”.</li>
            </ol>
            {s.qr_kedaluwarsa_at && (
              <p className="text-xs text-subtle">
                <SisaQr sampai={s.qr_kedaluwarsa_at} />
              </p>
            )}
          </div>
        </div>
      ) : s.status === "MENGHUBUNGKAN" ? (
        <Spinner className="justify-start py-2" label="Menghubungkan ke WhatsApp…" />
      ) : null}

      <div className="flex flex-wrap gap-2">
        {s.status !== "TERHUBUNG" && (
          <Button icon={<Link2 />} onClick={onHubungkan} loading={hubungkan.isPending} disabled={!s.diizinkan || s.status === "MENUNGGU_SCAN"}>
            {s.status === "TERPUTUS" ? "Hubungkan ulang" : s.status === "MENGHUBUNGKAN" ? "Hubungkan sekarang" : "Hubungkan"}
          </Button>
        )}
        {(s.status !== "NONAKTIF" || s.nomor) && (
          <Button variant="danger-ghost" icon={<Link2Off />} onClick={onPutuskan} loading={putuskan.isPending}>
            Putuskan
          </Button>
        )}
      </div>

      {s.status === "TERHUBUNG" && (
        <div className="space-y-2 border-t border-border pt-4">
          <Field label="Kirim pesan uji ke nomor WhatsApp" hint="Pesan uji dikirim langsung lewat nomor tertaut (tidak melalui antrean notifikasi).">
            <div className="flex flex-wrap gap-2">
              <div className="min-w-48 flex-1">
                <TeleponInput value={tujuan} onChange={setTujuan} aria-label="Nomor WhatsApp tujuan" />
              </div>
              <Button variant="outline" icon={<Send />} onClick={onUji} loading={uji.isPending}>
                Kirim pesan uji
              </Button>
            </div>
          </Field>
          {hasilUji && (
            <Alert tone={hasilUji.ok ? "success" : "danger"} title={hasilUji.ok ? "Pesan uji terkirim" : "Pesan uji gagal"}>
              {hasilUji.pesan} {hasilUji.durasi_ms ? `· ${hasilUji.durasi_ms} ms` : ""}
            </Alert>
          )}
        </div>
      )}
    </div>
  );
}
