"use client";

/**
 * BACA KTP-el & PINDAI QR IKD — tombol pengisi otomatis form pasien (N3-12).
 *
 *   <BacaIdentitas onAutofill={(isian, hasil) => ...} />
 *
 * KTP-el: browser terhubung ke AGEN PEMBACA di PC loket (WebSocket lokal, protokol simrs-ektp/1 —
 * lihat backend modules/dukcapil/baca-identitas.js). Hasil baca + tanda tangan agen diteruskan ke
 * server untuk divalidasi (struktur NIK, tanda tangan HMAC, verifikasi chip) & dipetakan ke isian form.
 * QR IKD: kamera / pemindai USB → server mengurai (mode LOKAL, hasil belum terverifikasi) atau
 * meneruskannya ke layanan Dukcapil (mode LAYANAN).
 * Tombol tampil hanya bila integrasinya aktif & pengguna punya izin dukcapil.identitas.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { CreditCard, QrCode } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Alert } from "@/components/ui/feedback";
import { QrScanner } from "@/components/media/qr-scanner";
import { useKlienDukcapil, type HasilBacaIdentitas, type IsianIdentitas } from "./api";

type PesanAgen =
  | { tipe: "halo"; protokol?: string; perangkat?: string; sam?: boolean }
  | { tipe: "status"; id: string; pesan?: string }
  | { tipe: "hasil"; id: string; waktu?: number; verifikasi_chip?: boolean; data?: Record<string, unknown>; tanda_tangan?: string }
  | { tipe: "galat"; id: string; kode?: string; pesan?: string };

/** Ringkas hasil untuk pesan sukses. */
function ringkasan(h: HasilBacaIdentitas) {
  const n = Object.keys(h.data).length;
  const asal = h.sumber === "EKTP" ? "KTP-el" : "QR IKD";
  return `${n} isian dari ${asal} diisikan${h.terverifikasi ? "" : " (belum terverifikasi Dukcapil)"} — periksa kembali sebelum menyimpan`;
}

/** Satu sesi baca (dipasang ulang lewat `key` untuk "Baca ulang" → state selalu bersih). */
function SesiBaca({
  agenUrl,
  batasDetik,
  onHasil,
  onSelesai,
  onPerangkat,
}: {
  agenUrl: string;
  batasDetik: number;
  onHasil: (h: HasilBacaIdentitas) => void;
  onSelesai: () => void;
  onPerangkat: (nama: string | null) => void;
}) {
  const [status, setStatus] = useState("Menghubungkan ke agen pembaca…");
  const [galat, setGalat] = useState<string | null>(null);
  const cb = useRef({ onHasil, onSelesai, onPerangkat });
  useEffect(() => {
    cb.current = { onHasil, onSelesai, onPerangkat };
  }, [onHasil, onSelesai, onPerangkat]);

  useEffect(() => {
    let selesai = false;
    let ws: WebSocket | null = null;
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    let namaPerangkat: string | null = null;
    const tutupWs = () => {
      try {
        ws?.close();
      } catch {
        /* koneksi sudah tertutup */
      }
    };
    const gagal = (pesan: string) => {
      if (selesai) return;
      selesai = true;
      setGalat(pesan);
      tutupWs();
    };
    const batas = window.setTimeout(() => gagal("Waktu menunggu kartu habis. Pastikan KTP-el menempel pada pembaca lalu baca ulang."), batasDetik * 1000);
    try {
      ws = new WebSocket(agenUrl);
    } catch {
      window.clearTimeout(batas);
      queueMicrotask(() => setGalat("URL agen pembaca tidak valid — hubungi Super Admin (Konsol Sistem → Integrasi)."));
      return;
    }
    const soket = ws;
    soket.onopen = () => setStatus("Terhubung. Menunggu agen…");
    soket.onerror = () => gagal("Agen pembaca KTP-el tidak dapat dihubungi. Pastikan aplikasi agen berjalan di komputer ini dan pembaca tersambung.");
    soket.onclose = () => gagal("Koneksi ke agen terputus.");
    soket.onmessage = async (ev) => {
      let m: PesanAgen;
      try {
        m = JSON.parse(String(ev.data)) as PesanAgen;
      } catch {
        return;
      }
      if (selesai) return;
      if (m.tipe === "halo") {
        namaPerangkat = m.perangkat ? String(m.perangkat).slice(0, 80) : null;
        cb.current.onPerangkat(namaPerangkat);
        if (m.protokol && m.protokol !== "simrs-ektp/1") return gagal(`Protokol agen tidak dikenal (${m.protokol}).`);
        setStatus("Tempelkan KTP-el pada pembaca…");
        soket.send(JSON.stringify({ tipe: "baca", id }));
        return;
      }
      if (m.id !== id) return;
      if (m.tipe === "status") return setStatus(m.pesan ? String(m.pesan).slice(0, 160) : "Membaca kartu…");
      if (m.tipe === "galat") return gagal(m.pesan ? String(m.pesan).slice(0, 200) : `Kartu gagal dibaca (${m.kode ?? "galat"})`);
      if (m.tipe === "hasil") {
        selesai = true;
        window.clearTimeout(batas);
        tutupWs();
        setStatus("Memvalidasi data kartu…");
        try {
          const h = await api.post<HasilBacaIdentitas>("/dukcapil/identitas/ektp", {
            data: m.data ?? {},
            waktu: m.waktu ?? null,
            verifikasi_chip: m.verifikasi_chip === true,
            tanda_tangan: m.tanda_tangan ?? null,
            perangkat: namaPerangkat,
          });
          cb.current.onHasil(h);
          cb.current.onSelesai();
        } catch (e) {
          toastGagal(e);
          setGalat("Data kartu ditolak server — lihat pesan galat. Isi data manual bila perlu.");
        }
      }
    };
    return () => {
      selesai = true;
      window.clearTimeout(batas);
      tutupWs();
    };
  }, [agenUrl, batasDetik]);

  return galat ? <Alert tone="danger">{galat}</Alert> : <p className="text-sm text-muted">{status}</p>;
}

function DialogEktp({
  onOpenChange,
  agenUrl,
  batasDetik,
  onHasil,
}: {
  onOpenChange: (o: boolean) => void;
  agenUrl: string;
  batasDetik: number;
  onHasil: (h: HasilBacaIdentitas) => void;
}) {
  const [ulang, setUlang] = useState(0);
  const [perangkat, setPerangkat] = useState<string | null>(null);
  const tutup = useCallback(() => onOpenChange(false), [onOpenChange]);
  return (
    <Modal
      open
      onOpenChange={onOpenChange}
      dismissable
      size="sm"
      title={
        <span className="flex items-center gap-2">
          <CreditCard className="size-5 text-primary-600" /> Baca KTP-el
        </span>
      }
      description={perangkat ? `Perangkat: ${perangkat}` : "Data dibaca dari chip KTP-el lewat agen pembaca di komputer loket."}
      footer={
        <>
          <Button variant="ghost" onClick={tutup}>
            Tutup
          </Button>
          <Button variant="outline" onClick={() => setUlang((n) => n + 1)}>
            Baca ulang
          </Button>
        </>
      }
    >
      <SesiBaca key={ulang} agenUrl={agenUrl} batasDetik={batasDetik} onHasil={onHasil} onSelesai={tutup} onPerangkat={setPerangkat} />
    </Modal>
  );
}

export function BacaIdentitas({ onAutofill }: { onAutofill: (isian: IsianIdentitas, hasil: HasilBacaIdentitas) => void }) {
  const { can } = useAuth();
  const boleh = can("dukcapil.identitas");
  const klien = useKlienDukcapil(boleh);
  const [ektpOpen, setEktpOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [memproses, setMemproses] = useState(false);
  if (!boleh || !klien.data) return null;
  const { ektp, ikd } = klien.data;
  if (!ektp.aktif && !ikd.aktif) return null;

  const terapkan = (h: HasilBacaIdentitas) => {
    onAutofill(h.data, h);
    toast.success(ringkasan(h), { duration: 8000 });
    if (h.peringatan.length) toast.warning(`Periksa kembali: ${h.peringatan.join(" · ")}`, { duration: 12_000 });
  };
  const kirimQr = async (qr: string) => {
    setMemproses(true);
    try {
      terapkan(await api.post<HasilBacaIdentitas>("/dukcapil/identitas/ikd", { qr }));
    } catch (e) {
      toastGagal(e);
    } finally {
      setMemproses(false);
    }
  };

  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {ektp.aktif && ektp.agen_url && (
        <Button type="button" size="sm" variant="outline" icon={<CreditCard />} onClick={() => setEktpOpen(true)}>
          Baca KTP-el
        </Button>
      )}
      {ikd.aktif && (
        <Button type="button" size="sm" variant="outline" icon={<QrCode />} loading={memproses} onClick={() => setQrOpen(true)}>
          Pindai QR IKD
        </Button>
      )}
      <span className="text-xs text-subtle">Isi otomatis dari identitas kependudukan — periksa kembali sebelum menyimpan.</span>
      {ektpOpen && ektp.aktif && ektp.agen_url && <DialogEktp onOpenChange={setEktpOpen} agenUrl={ektp.agen_url} batasDetik={ektp.batas_waktu_detik} onHasil={terapkan} />}
      {ikd.aktif && <QrScanner open={qrOpen} onOpenChange={setQrOpen} onResult={(t) => void kirimQr(t)} />}
    </div>
  );
}
