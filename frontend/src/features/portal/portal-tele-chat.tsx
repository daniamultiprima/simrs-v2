"use client";

/**
 * CHAT DOKTER — PORTAL PASIEN (/portal/telekonsultasi/chat/[id]).
 * Layar penuh gaya aplikasi pesan (menutupi navigasi bawah portal). Pesan & lampiran lewat REST portal,
 * realtime lewat namespace /tele-chat (token terikat sesi ini). Dokter dapat mengajak beralih ke video —
 * panggilan bawaan tampil melayang di atas chat.
 */
import { useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Video } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/feedback";
import { masukRuangPasien } from "@/features/telekonsultasi/tele-call-portal";
import type { TautanVideo } from "@/features/telekonsultasi/api";
import { STATUS_CHAT_AKTIF, unggahDenganProgres, useChatSoket, type HalamanPesan, type PesanChat, type StatusChat } from "@/features/telekonsultasi/chat/chat-inti";
import { ChatRoom, SisaWaktu, type ChatAdapter } from "@/features/telekonsultasi/chat/chat-room";
import { portalApi, usePortalQuery } from "./portal-api";

type DetailChat = {
  id: number;
  no_sesi: string;
  jenis: "VIDEO" | "CHAT";
  unit_nama: string;
  dokter_nama: string;
  status: StatusChat;
  persetujuan_at: string | null;
  chat_batas_at: string | null;
  chat_balas_at: string | null;
  video_tersedia: boolean;
  tagihan: { id: number; status: string; sisa: number; dapat_dibayar_online: boolean } | null;
};
type InfoChat = { chat?: { lampiran_maks_mb: number; lampiran_tipe: ("image" | "pdf")[]; mode_durasi: string; durasi_menit: number; wajib_bayar: boolean } };

const BASE = "/api/v1/portal/telekonsultasi";

export function PortalTeleChat({ id }: { id: number }) {
  const router = useRouter();
  const qc = useQueryClient();
  const detail = usePortalQuery<DetailChat>(["tele", "sesi", id], `/telekonsultasi/sesi/${id}`, { refetchInterval: 20_000 });
  const info = usePortalQuery<InfoChat>(["tele", "info"], "/telekonsultasi/info");
  const ambilToken = useCallback(async () => (await portalApi.post<{ token: string }>(`/telekonsultasi/sesi/${id}/chat/token`)).token, [id]);
  const { soket, tersambung } = useChatSoket(detail.data?.jenis === "CHAT" ? `pasien:${id}` : null, ambilToken);

  const adapter: ChatAdapter = useMemo(
    () => ({
      muatPesan: (sebelum) => portalApi.get<HalamanPesan>(`/telekonsultasi/sesi/${id}/pesan?limit=40${sebelum ? `&sebelum=${sebelum}` : ""}`),
      kirimTeks: (teks, klienId) => portalApi.post<PesanChat>(`/telekonsultasi/sesi/${id}/pesan`, { teks, klien_id: klienId }),
      kirimBerkas: (file, klienId, onProgres) => {
        const f = new FormData();
        f.append("klien_id", klienId);
        f.append("file", file);
        return unggahDenganProgres<PesanChat>(`${BASE}/sesi/${id}/lampiran`, f, onProgres);
      },
      urlLampiran: (lampiranId, unduh) => `${BASE}/sesi/${id}/lampiran/${lampiranId}${unduh ? "?unduh=1" : ""}`,
      tandai: (jenis, sampaiId) => portalApi.post(`/telekonsultasi/sesi/${id}/tanda`, { jenis, sampai_id: sampaiId }),
    }),
    [id],
  );

  const segarkan = () => void qc.invalidateQueries({ queryKey: ["portal", "tele"] });
  const gabungVideo = async () => {
    const s = detail.data;
    if (!s) return;
    try {
      const r = await portalApi.post<{ tautan: TautanVideo }>(`/telekonsultasi/sesi/${id}/gabung`);
      masukRuangPasien({ id: s.id, dokter_nama: s.dokter_nama, unit_nama: s.unit_nama, no_sesi: s.no_sesi, status: s.status }, r.tautan);
    } catch (e) {
      toastGagal(e, { judul: "Belum dapat bergabung ke video" });
    }
  };

  if (detail.isLoading) return <Spinner className="min-h-[60vh]" />;
  const s = detail.data;
  if (!s || s.jenis !== "CHAT") {
    return (
      <div className="py-10 text-center text-sm text-muted">
        Sesi chat tidak ditemukan. <Link href="/portal/telekonsultasi" className="font-semibold text-primary-600">Kembali</Link>
      </div>
    );
  }
  const aktif = STATUS_CHAT_AKTIF.includes(s.status);
  const cfg = info.data?.chat;

  const banner =
    s.status === "TERJADWAL" ? (
      <div className="border-b border-border bg-info-soft px-4 py-2 text-sm">
        {!s.persetujuan_at ? "Berikan persetujuan telemedis terlebih dahulu di halaman Telekonsultasi." : s.tagihan?.status === "LUNAS" ? (
          <span className="inline-flex items-center gap-2"><Loader2 className="size-4 animate-spin" /> Pembayaran lunas — membuka ruang chat…</span>
        ) : (
          <>Selesaikan pembayaran konsultasi untuk membuka chat. {s.tagihan?.dapat_dibayar_online && <Link className="font-semibold text-primary-600" href={`/portal/tagihan/${s.tagihan.id}`}>Bayar sekarang</Link>}</>
        )}
      </div>
    ) : s.status === "DIBUKA" ? (
      <div className="border-b border-border bg-warning-soft px-4 py-2 text-[13px]">
        Ceritakan keluhan Anda, kirim foto bila perlu. Dokter akan segera membalas{cfg?.mode_durasi === "SEJAK_BALASAN" ? ` — waktu konsultasi ${cfg.durasi_menit} menit dihitung sejak balasan pertama dokter` : ""}. Gawat darurat? Segera ke IGD terdekat.
      </div>
    ) : s.status === "BERLANGSUNG" && s.chat_batas_at ? (
      <div className="flex items-center justify-between border-b border-border bg-surface px-4 py-1.5 text-xs text-muted">
        <span>Konsultasi berlangsung</span>
        <SisaWaktu batasAt={s.chat_batas_at} className="font-semibold text-fg" />
      </div>
    ) : null;

  return (
    <div className="fixed inset-0 z-30 bg-surface">
      <div className="mx-auto h-full max-w-3xl border-x border-border">
        <ChatRoom
          sesiId={s.id}
          peran="PASIEN"
          status={s.status}
          adapter={adapter}
          soket={soket}
          tersambung={tersambung}
          judul={s.dokter_nama}
          subjudul={`${s.unit_nama} · ${s.no_sesi}`}
          onKembali={() => router.push("/portal/telekonsultasi")}
          banner={banner}
          lampiranTipe={cfg?.lampiran_tipe ?? ["image", "pdf"]}
          lampiranMaksMb={cfg?.lampiran_maks_mb ?? 5}
          catatanNonaktif={
            s.status === "TERJADWAL"
              ? "Chat dibuka setelah persetujuan & pembayaran selesai."
              : s.status === "SELESAI"
                ? "Sesi chat telah berakhir. Riwayat tetap dapat dibaca; resep tampil di menu Resep."
                : "Sesi chat tidak aktif."
          }
          onStatus={(st) => {
            segarkan();
            if (st === "BERLANGSUNG") toast.success("Dokter sudah membalas");
            if (st === "SELESAI") toast.info("Sesi chat telah diakhiri");
          }}
          onVideo={() => {
            segarkan();
            toast("Dokter mengajak panggilan video", { duration: 30_000, action: { label: "Gabung video", onClick: () => void gabungVideo() } });
          }}
          aksi={
            aktif && s.video_tersedia ? (
              <Button size="sm" variant="secondary" icon={<Video />} onClick={() => void gabungVideo()}>
                Video
              </Button>
            ) : null
          }
        />
      </div>
    </div>
  );
}
