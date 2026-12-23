"use client";

/**
 * TELEKONSULTASI — PORTAL PASIEN (N3-03a).
 * Booking sesi video (jadwal poli yang melayani telekonsultasi) → baca & SETUJUI persetujuan telemedis
 * (dicatat waktu, versi teks, IP) → saat dokter membuka ruang: "Masuk ruang video" (video bawaan: jendela melayang
 * yang tetap tampil saat pasien membuka hasil/resep/riwayat; Jitsi/penyedia lain: tab baru) →
 * tagihan dibayar lewat menu Tagihan (pembayaran online). Hasil konsultasi tercatat di rekam medis RS.
 * CHAT DOKTER (bila diaktifkan RS): pilih poli + dokter yang praktik saat ini / dokter jaga → persetujuan →
 * bayar (bila diwajibkan) → ruang chat terbuka otomatis (/portal/telekonsultasi/chat/[id]).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Clock, CreditCard, Loader2, MessageCircle, Receipt, ShieldCheck, Video } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggalHari, tanggalJam } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Checkbox, Select, Textarea } from "@/components/ui/input";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { Modal } from "@/components/ui/modal";
import { useConfirm } from "@/components/ui/confirm";
import { portalApi, usePortalQuery, type Slot } from "./portal-api";
import { PortalCard, PortalTitle } from "./portal-shell";
import { masukRuangPasien } from "@/features/telekonsultasi/tele-call-portal";
import type { TautanVideo } from "@/features/telekonsultasi/api";

type InfoChat = { aktif: boolean; wajib_bayar: boolean; mode_durasi: "SEJAK_BALASAN" | "SAMPAI_DITUTUP"; durasi_menit: number; lampiran_maks_mb: number; lampiran_tipe: ("image" | "pdf")[] };
type Info = { aktif: boolean; unit: { id: number; nama: string }[]; durasi_menit: number; teks_persetujuan: string; versi_persetujuan: string; wajib_lunas_sebelum_gabung: boolean; bayar_di_muka?: boolean; chat?: InfoChat };
type DokterChat = { id: number; nama: string; spesialisasi: string | null; jaga: boolean; chat_aktif: number; penuh: boolean; online: boolean };
type StatusSesi = "TERJADWAL" | "DIBUKA" | "BERLANGSUNG" | "SELESAI" | "BATAL" | "TIDAK_HADIR";
type Sesi = {
  id: number;
  no_sesi: string;
  jenis?: "VIDEO" | "CHAT";
  belum_dibaca?: number;
  chat_batas_at?: string | null;
  unit_nama: string;
  dokter_nama: string;
  penjamin_nama: string;
  jadwal_mulai: string;
  jadwal_selesai: string;
  keluhan: string | null;
  status: StatusSesi;
  persetujuan_at: string | null;
  persetujuan_versi: string | null;
  durasi_detik: number | null;
  dibatalkan_oleh: "PASIEN" | "PETUGAS" | null;
};
type DetailSesi = Sesi & { tagihan: { id: number; no_tagihan: string; status: string; sisa: number; dapat_dibayar_online: boolean } | null };

const STATUS: Record<StatusSesi, { label: string; tone: Tone }> = {
  TERJADWAL: { label: "Terjadwal", tone: "info" },
  DIBUKA: { label: "Dokter siap — silakan masuk", tone: "success" },
  BERLANGSUNG: { label: "Sedang berlangsung", tone: "primary" },
  SELESAI: { label: "Selesai", tone: "neutral" },
  BATAL: { label: "Dibatalkan", tone: "neutral" },
  TIDAK_HADIR: { label: "Tidak hadir", tone: "warning" },
};
const STATUS_CHAT: Partial<Record<StatusSesi, string>> = { TERJADWAL: "Menunggu persetujuan/pembayaran", DIBUKA: "Menunggu balasan dokter", BERLANGSUNG: "Chat berlangsung" };
const HARI = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];

export function PortalTelekonsultasi() {
  const info = usePortalQuery<Info>(["tele", "info"], "/telekonsultasi/info");
  const sesi = usePortalQuery<Sesi[]>(["tele", "sesi"], "/telekonsultasi/sesi", { refetchInterval: 5_000 });
  const [booking, setBooking] = useState(false);
  const [chatBaru, setChatBaru] = useState(false);
  const [setuju, setSetuju] = useState<Sesi | null>(null);

  if (info.isLoading) return <Skeleton className="h-48 rounded-2xl" />;
  const aktif = info.data?.aktif;
  const daftar = sesi.data ?? [];
  return (
    <>
      <PortalTitle title="Telekonsultasi" description={`Konsultasi ${info.data?.chat?.aktif ? "chat atau video" : "video"} dengan dokter rumah sakit. Dalam keadaan gawat darurat, segera ke IGD terdekat.`} />
      {aktif ? (
        !booking && !chatBaru && (
          <div className={cn("mb-5 grid gap-2", info.data?.chat?.aktif && "sm:grid-cols-2")}>
            {info.data?.chat?.aktif && (
              <Button size="lg" className="w-full" icon={<MessageCircle />} onClick={() => setChatBaru(true)}>
                Chat dokter sekarang
              </Button>
            )}
            <Button size="lg" variant={info.data?.chat?.aktif ? "secondary" : "primary"} className="w-full" icon={<Video />} onClick={() => setBooking(true)}>
              Booking video
            </Button>
          </div>
        )
      ) : (
        <Alert tone="info" className="mb-5">Layanan telekonsultasi belum tersedia. Silakan booking kunjungan poli biasa.</Alert>
      )}
      {booking && info.data && <BookingTele info={info.data} onSelesai={() => setBooking(false)} />}
      {chatBaru && info.data && (
        <ChatBaru
          info={info.data}
          onSelesai={(baru) => {
            setChatBaru(false);
            if (baru) setSetuju(baru); // langsung minta persetujuan telemedis
          }}
        />
      )}

      <h2 className="mb-3 mt-2 font-bold">Sesi saya</h2>
      {sesi.isLoading ? (
        <Skeleton className="h-32 rounded-2xl" />
      ) : !daftar.length ? (
        <EmptyState icon={<Video />} title="Belum ada sesi telekonsultasi" />
      ) : (
        <div className="space-y-3">
          {daftar.map((s) => (
            <KartuSesi key={s.id} s={s} info={info.data} onSetuju={() => setSetuju(s)} />
          ))}
        </div>
      )}
      {setuju && info.data && <PersetujuanModal sesi={setuju} info={info.data} onClose={() => setSetuju(null)} />}
    </>
  );
}

function KartuSesi({ s, info, onSetuju }: { s: Sesi; info?: Info; onSetuju: () => void }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [rinci, setRinci] = useState(false);
  const router = useRouter();
  const aktif = s.status === "TERJADWAL" || s.status === "DIBUKA" || s.status === "BERLANGSUNG";
  const chat = s.jenis === "CHAT";
  const bayarDiMuka = chat ? Boolean(info?.chat?.wajib_bayar) : Boolean(info?.bayar_di_muka);
  // Bayar di muka: status tagihan dipantau terus selama sesi aktif (lunas → menunggu dokter → masuk otomatis).
  const detail = usePortalQuery<DetailSesi>(["tele", "sesi", s.id], `/telekonsultasi/sesi/${s.id}`, {
    enabled: rinci || s.status === "SELESAI" || (aktif && bayarDiMuka),
    refetchInterval: aktif && bayarDiMuka ? 5_000 : undefined,
  });
  const tagihan = detail.data?.tagihan;
  const lunas = tagihan?.status === "LUNAS";
  const bolehMasuk = !(info?.wajib_lunas_sebelum_gabung || bayarDiMuka) || lunas;
  const masuk = async () => {
    setBusy(true);
    try {
      const r = await portalApi.post<{ tautan: TautanVideo }>(`/telekonsultasi/sesi/${s.id}/gabung`);
      masukRuangPasien(s, r.tautan);
    } catch (e) {
      toastGagal(e, { judul: "Belum dapat masuk ruang" });
    } finally {
      setBusy(false);
    }
  };
  const bayar = async () => {
    setBusy(true);
    try {
      const t = await portalApi.post<{ id: number }>(`/telekonsultasi/sesi/${s.id}/bayar`, {});
      router.push(`/portal/tagihan/${t.id}`);
    } catch (e) {
      toastGagal(e, { judul: "Tagihan belum dapat diterbitkan" });
      setBusy(false);
    }
  };
  // Dokter membuka ruang saat pasien sudah siap (persetujuan + lunas bila diwajibkan) → masuk video otomatis sekali.
  const sudahOtomatis = useRef(false);
  const siapOtomatis = !chat && Boolean(s.persetujuan_at) && (s.status === "DIBUKA" || s.status === "BERLANGSUNG") && bolehMasuk && (bayarDiMuka ? detail.isSuccess : true);
  // Chat: ruang terbuka setelah lunas (dipantau di halaman ini) → langsung pindah ke ruang chat sekali.
  const statusAwal = useRef(s.status);
  useEffect(() => {
    if (chat && statusAwal.current === "TERJADWAL" && s.status === "DIBUKA") {
      statusAwal.current = s.status;
      toast.success("Ruang chat dibuka — silakan ceritakan keluhan Anda");
      router.push(`/portal/telekonsultasi/chat/${s.id}`);
    }
  }, [chat, s.status, s.id, router]);
  useEffect(() => {
    if (!siapOtomatis || sudahOtomatis.current) return;
    sudahOtomatis.current = true;
    toast.success("Dokter sudah membuka ruang — menyambungkan video…");
    void masuk();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siapOtomatis]);
  const batal = async () => {
    if (!(await confirm({ title: "Batalkan telekonsultasi?", description: `${s.unit_nama}, ${tanggalJam(s.jadwal_mulai)}`, tone: "danger", confirmText: "Batalkan" }))) return;
    try {
      await portalApi.post(`/telekonsultasi/sesi/${s.id}/batal`, {});
      toast.success("Telekonsultasi dibatalkan");
      qc.invalidateQueries({ queryKey: ["portal"] });
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <PortalCard>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 font-bold">
            {chat ? <MessageCircle className="size-4 text-primary-600" /> : <Video className="size-4 text-primary-600" />} {s.unit_nama}
            {chat && Number(s.belum_dibaca) > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-success px-1.5 text-[11px] font-bold text-white">{s.belum_dibaca}</span>}
          </p>
          <p className="text-sm text-muted">{s.dokter_nama}</p>
          <p className="mt-1 flex items-center gap-1 text-sm"><Clock className="size-3.5" /> {chat ? `Chat · ${tanggalJam(s.jadwal_mulai)}` : `${tanggalHari(s.jadwal_mulai)} · perkiraan ${s.jadwal_mulai.slice(11, 16)}`}</p>
          <p className="text-xs text-muted">{s.no_sesi} · {s.penjamin_nama}</p>
        </div>
        <Badge tone={STATUS[s.status].tone}>{chat ? (STATUS_CHAT[s.status] ?? STATUS[s.status].label) : STATUS[s.status].label}</Badge>
      </div>
      {chat && (s.status === "SELESAI" || ((s.status === "DIBUKA" || s.status === "BERLANGSUNG") && Boolean(s.persetujuan_at))) && (
        <Link href={`/portal/telekonsultasi/chat/${s.id}`} className={cn("mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-xl font-semibold", s.status === "SELESAI" ? "border border-border text-fg" : "bg-primary-600 text-white")}>
          <MessageCircle className="size-5" /> {s.status === "SELESAI" ? "Lihat riwayat chat" : "Buka chat"}
          {Number(s.belum_dibaca) > 0 && <span className="rounded-full bg-white/25 px-2 text-xs">{s.belum_dibaca} baru</span>}
        </Link>
      )}
      {aktif && (
        <div className="mt-3 space-y-2 border-t border-border pt-3">
          {!s.persetujuan_at ? (
            <Button className="w-full" variant="secondary" icon={<ShieldCheck />} onClick={onSetuju}>
              Baca & setujui persetujuan telemedis
            </Button>
          ) : (
            <p className="flex items-center gap-1 text-xs text-success"><CheckCircle2 className="size-3.5" /> Persetujuan telemedis diberikan {tanggalJam(s.persetujuan_at)}</p>
          )}
          {bayarDiMuka && s.persetujuan_at && !lunas && (
            <Button size="lg" className="w-full" icon={<CreditCard />} loading={busy} onClick={bayar}>
              {tagihan?.sisa ? `Bayar konsultasi ${rupiah(tagihan.sisa)}` : "Bayar konsultasi"}
            </Button>
          )}
          {bayarDiMuka && lunas && s.status === "TERJADWAL" && (
            <p className="flex items-center gap-2 rounded-lg bg-success/10 p-2.5 text-sm text-success">
              <Loader2 className="size-4 animate-spin" /> {chat ? "Pembayaran lunas — membuka ruang chat…" : "Pembayaran lunas — menunggu dokter membuka ruang. Video tersambung otomatis, jangan tutup halaman ini."}
            </p>
          )}
          {!chat && s.persetujuan_at && bolehMasuk && (s.status === "DIBUKA" || s.status === "BERLANGSUNG") && (
            <Button size="lg" className="w-full" icon={<Video />} loading={busy} onClick={masuk}>
              Masuk ruang video
            </Button>
          )}
          {s.status === "TERJADWAL" && chat && (
            <p className="text-xs text-muted">Ruang chat terbuka otomatis setelah persetujuan{bayarDiMuka ? " & pembayaran" : ""}. Anda dapat mengirim foto keluhan & dokumen (PDF) di dalam chat.</p>
          )}
          {s.status === "TERJADWAL" && !chat && (
            <p className="text-xs text-muted">Tombol masuk muncul saat dokter membuka ruang. Siapkan koneksi internet stabil, kamera & mikrofon, dan tempat yang tenang.{info?.wajib_lunas_sebelum_gabung ? " Tagihan wajib dilunasi sebelum masuk ruang." : ""}</p>
          )}
          <div className="flex flex-wrap justify-between gap-2">
            <Button size="sm" variant="ghost" icon={<Receipt />} onClick={() => setRinci((r) => !r)}>
              Tagihan
            </Button>
            {s.status === "TERJADWAL" && (
              <Button size="sm" variant="danger-ghost" onClick={batal}>
                Batalkan
              </Button>
            )}
          </div>
        </div>
      )}
      {(rinci || s.status === "SELESAI") && (
        <div className="mt-2 text-sm">
          {detail.isLoading ? (
            <Skeleton className="h-6" />
          ) : tagihan ? (
            <p className="flex flex-wrap items-center gap-2">
              Tagihan {tagihan.no_tagihan}: <b>{tagihan.status === "LUNAS" ? "Lunas" : tagihan.sisa ? rupiah(tagihan.sisa) : tagihan.status}</b>
              {tagihan.dapat_dibayar_online && <Link href={`/portal/tagihan/${tagihan.id}`} className="font-semibold text-primary-600">Bayar online</Link>}
              {!tagihan.dapat_dibayar_online && tagihan.status === "TERBUKA" && <span className="text-xs text-muted">(menunggu diterbitkan kasir)</span>}
            </p>
          ) : (
            <p className="text-xs text-muted">Tagihan terbit setelah dokter membuka ruang konsultasi.</p>
          )}
        </div>
      )}
    </PortalCard>
  );
}

function PersetujuanModal({ sesi, info, onClose }: { sesi: Sesi; info: Info; onClose: () => void }) {
  const qc = useQueryClient();
  const [cek, setCek] = useState(false);
  const [busy, setBusy] = useState(false);
  const kirim = async () => {
    setBusy(true);
    try {
      await portalApi.post(`/telekonsultasi/sesi/${sesi.id}/persetujuan`, { setuju: true, versi: info.versi_persetujuan });
      toast.success("Persetujuan telemedis tercatat");
      qc.invalidateQueries({ queryKey: ["portal", "tele"] });
      onClose();
    } catch (e) {
      toastGagal(e);
      qc.invalidateQueries({ queryKey: ["portal", "tele", "info"] });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Persetujuan pelayanan telemedis"
      description={`Versi ${info.versi_persetujuan}`}
      footer={
        <Button disabled={!cek} loading={busy} onClick={kirim}>
          Saya setuju
        </Button>
      }
    >
      <p className="whitespace-pre-wrap text-sm leading-relaxed">{info.teks_persetujuan}</p>
      <Checkbox className="mt-4" label="Saya telah membaca, memahami, dan menyetujui pernyataan di atas" checked={cek} onChange={(e) => setCek(e.target.checked)} />
    </Modal>
  );
}

function BookingTele({ info, onSelesai }: { info: Info; onSelesai: () => void }) {
  const qc = useQueryClient();
  const { data: slots, isLoading } = usePortalQuery<Slot[]>(["tele", "jadwal"], "/telekonsultasi/jadwal");
  const { data: penjamin } = usePortalQuery<{ id: number; nama: string; jenis: string }[]>(["penjamin"], "/penjamin");
  const [tgl, setTgl] = useState<string | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [pj, setPj] = useState("");
  const [keluhan, setKeluhan] = useState("");
  const [galat, setGalat] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const tanggalList = useMemo(() => [...new Set((slots ?? []).map((s) => s.tanggal))], [slots]);
  const tanggalAktif = tgl ?? tanggalList[0] ?? null;
  const slotHari = (slots ?? []).filter((s) => s.tanggal === tanggalAktif);
  const pjAktif = pj || String(penjamin?.find((p) => p.jenis === "UMUM")?.id ?? penjamin?.[0]?.id ?? "");

  const pesan = async () => {
    if (!slot || !pjAktif) return;
    if (!keluhan.trim()) {
      setGalat({ keluhan: "Tuliskan keluhan singkat untuk dokter" });
      return;
    }
    setLoading(true);
    try {
      await portalApi.post("/telekonsultasi/booking", { jadwal_id: slot.jadwal_id, tanggal: slot.tanggal, penjamin_id: Number(pjAktif), keluhan: keluhan.trim() });
      toast.success("Telekonsultasi dipesan — berikan persetujuan telemedis pada kartu sesi");
      qc.invalidateQueries({ queryKey: ["portal"] });
      onSelesai();
    } catch (e) {
      toastGagal(e, { judul: "Booking gagal", setFields: setGalat });
    } finally {
      setLoading(false);
    }
  };

  return (
    <PortalCard className="mb-6">
      <p className="mb-3 font-bold">Pilih jadwal ({info.unit.map((u) => u.nama).join(", ")})</p>
      {isLoading ? (
        <Skeleton className="h-32 rounded-2xl" />
      ) : !tanggalList.length ? (
        <EmptyState icon={<Video />} title="Belum ada jadwal telekonsultasi tersedia" />
      ) : (
        <>
          <div className="scrollbar-thin -mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1">
            {tanggalList.map((t) => {
              const d = new Date(`${t}T00:00:00`);
              const aktif = t === tanggalAktif;
              return (
                <button key={t} type="button" onClick={() => { setTgl(t); setSlot(null); }} className={cn("flex min-w-16 shrink-0 flex-col items-center rounded-2xl border px-3 py-2", aktif ? "border-primary-600 bg-primary-600 text-white" : "border-border bg-surface")}>
                  <span className="text-[11px] font-semibold opacity-80">{HARI[d.getDay()]}</span>
                  <span className="text-lg font-extrabold">{d.getDate()}</span>
                  <span className="text-[11px] opacity-80">{d.toLocaleDateString("id-ID", { month: "short" })}</span>
                </button>
              );
            })}
          </div>
          <div className="space-y-2">
            {slotHari.map((s) => {
              const pilih = slot?.jadwal_id === s.jadwal_id && slot.tanggal === s.tanggal;
              const penuh = s.sisa <= 0;
              return (
                <button key={`${s.jadwal_id}-${s.tanggal}`} type="button" disabled={penuh} onClick={() => setSlot(s)} className={cn("w-full rounded-xl border p-3 text-left disabled:opacity-50", pilih ? "border-primary-600 ring-2 ring-primary-600/25" : "border-border")}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold">{s.dokter_nama}</p>
                      <p className="text-xs text-muted">{s.unit_nama} · {s.jam_mulai}–{s.jam_selesai}</p>
                    </div>
                    <Badge tone={penuh ? "danger" : "success"}>{penuh ? "Penuh" : `Sisa ${s.sisa}`}</Badge>
                  </div>
                </button>
              );
            })}
          </div>
          {slot && (
            <div className="mt-4 space-y-3">
              <Field label="Cara bayar">
                <Select value={pjAktif} onChange={(e) => setPj(e.target.value)} options={(penjamin ?? []).map((p) => ({ value: String(p.id), label: p.nama }))} />
              </Field>
              <Field label="Keluhan" required error={galat.keluhan}>
                <Textarea value={keluhan} onChange={(e) => setKeluhan(e.target.value)} maxLength={300} rows={3} placeholder="Tuliskan keluhan singkat untuk dokter" />
              </Field>
              <Alert tone="info">Perkiraan jam dihitung dari nomor urut (±{info.durasi_menit} menit per pasien). Dokter dapat meminta Anda datang langsung bila pemeriksaan fisik diperlukan.</Alert>
            </div>
          )}
        </>
      )}
      <div className="mt-4 flex gap-2">
        <Button variant="ghost" onClick={onSelesai}>Batal</Button>
        <Button className="flex-1" disabled={!slot || !pjAktif} loading={loading} onClick={pesan}>
          Pesan telekonsultasi
        </Button>
      </div>
    </PortalCard>
  );
}

/** Mulai chat dokter: poli → dokter yang praktik saat ini (atau dokter jaga) → cara bayar & keluhan. */
function ChatBaru({ info, onSelesai }: { info: Info; onSelesai: (baru: Sesi | null) => void }) {
  const qc = useQueryClient();
  const [unitId, setUnitId] = useState(String(info.unit[0]?.id ?? ""));
  const [dokter, setDokter] = useState<number | "JAGA">("JAGA");
  const [pj, setPj] = useState("");
  const [keluhan, setKeluhan] = useState("");
  const [galat, setGalat] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const daftar = usePortalQuery<DokterChat[]>(["tele", "chat", "dokter", unitId], `/telekonsultasi/chat/dokter?unit_id=${unitId}`, { enabled: Boolean(unitId), refetchInterval: 30_000 });
  const { data: penjamin } = usePortalQuery<{ id: number; nama: string; jenis: string }[]>(["penjamin"], "/penjamin");
  const pjAktif = pj || String(penjamin?.find((p) => p.jenis === "UMUM")?.id ?? penjamin?.[0]?.id ?? "");
  const tersedia = (daftar.data ?? []).filter((d) => !d.penuh);
  const chat = info.chat;

  const mulai = async () => {
    if (!keluhan.trim()) {
      setGalat({ keluhan: "Tuliskan keluhan singkat untuk dokter" });
      return;
    }
    setLoading(true);
    try {
      const s = await portalApi.post<Sesi>("/telekonsultasi/chat", { unit_id: Number(unitId), nakes_id: dokter === "JAGA" ? null : dokter, penjamin_id: Number(pjAktif), keluhan: keluhan.trim() });
      toast.success("Sesi chat dibuat — berikan persetujuan telemedis untuk melanjutkan");
      qc.invalidateQueries({ queryKey: ["portal", "tele"] });
      onSelesai(s);
    } catch (e) {
      toastGagal(e, { judul: "Chat belum dapat dimulai", setFields: setGalat });
    } finally {
      setLoading(false);
    }
  };

  return (
    <PortalCard className="mb-6">
      <p className="mb-3 font-bold">Chat dokter</p>
      <div className="space-y-3">
        <Field label="Poliklinik">
          <Select value={unitId} onChange={(e) => { setUnitId(e.target.value); setDokter("JAGA"); }} options={info.unit.map((u) => ({ value: String(u.id), label: u.nama }))} />
        </Field>
        <div>
          <p className="mb-1.5 text-sm font-medium">Dokter</p>
          {daftar.isLoading ? (
            <Skeleton className="h-24 rounded-xl" />
          ) : !daftar.data?.length ? (
            <Alert tone="warning">Belum ada dokter yang praktik untuk chat di poli ini saat ini. Coba poli lain atau booking video.</Alert>
          ) : (
            <div className="space-y-2">
              <button type="button" disabled={!tersedia.length} onClick={() => setDokter("JAGA")} className={cn("w-full rounded-xl border p-3 text-left disabled:opacity-50", dokter === "JAGA" ? "border-primary-600 ring-2 ring-primary-600/25" : "border-border")}>
                <p className="font-semibold">Dokter yang tersedia paling cepat</p>
                <p className="text-xs text-muted">Sistem memilih dokter yang sedang online dengan antrean chat paling sedikit</p>
              </button>
              {daftar.data.map((d) => (
                <button key={d.id} type="button" disabled={d.penuh} onClick={() => setDokter(d.id)} className={cn("w-full rounded-xl border p-3 text-left disabled:opacity-50", dokter === d.id ? "border-primary-600 ring-2 ring-primary-600/25" : "border-border")}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 font-semibold">
                        <span className={cn("size-2 rounded-full", d.online ? "bg-success" : "bg-border-strong")} aria-hidden /> {d.nama}
                      </p>
                      <p className="text-xs text-muted">{[d.spesialisasi, d.jaga ? "Dokter jaga" : null].filter(Boolean).join(" · ") || "Dokter"}</p>
                    </div>
                    <Badge tone={d.penuh ? "danger" : d.online ? "success" : "neutral"}>{d.penuh ? "Penuh" : d.online ? "Online" : "Praktik"}</Badge>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
        <Field label="Cara bayar" error={galat.penjamin_id} hint="Telekonsultasi tidak dijamin JKN">
          <Select value={pjAktif} onChange={(e) => setPj(e.target.value)} options={(penjamin ?? []).map((p) => ({ value: String(p.id), label: p.nama }))} />
        </Field>
        <Field label="Keluhan" required error={galat.keluhan ?? galat.nakes_id}>
          <Textarea value={keluhan} onChange={(e) => setKeluhan(e.target.value)} maxLength={300} rows={3} placeholder="Mis. ruam gatal di lengan sejak 3 hari" />
        </Field>
        <Alert tone="info">
          {chat?.mode_durasi === "SEJAK_BALASAN" ? `Durasi konsultasi ${chat.durasi_menit} menit sejak dokter pertama kali membalas. ` : "Konsultasi berlangsung sampai dokter mengakhiri sesi. "}
          {chat?.wajib_bayar ? "Biaya konsultasi dibayar online sebelum chat dimulai. " : ""}
          Foto keluhan & dokumen (PDF, maks. {chat?.lampiran_maks_mb ?? 5} MB) dapat dikirim di dalam chat.
        </Alert>
      </div>
      <div className="mt-4 flex gap-2">
        <Button variant="ghost" onClick={() => onSelesai(null)}>Batal</Button>
        <Button className="flex-1" icon={<MessageCircle />} disabled={!unitId || !pjAktif || !daftar.data?.length} loading={loading} onClick={mulai}>
          Lanjutkan
        </Button>
      </div>
    </PortalCard>
  );
}
