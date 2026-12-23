"use client";

/**
 * KOTAK CHAT TELEKONSULTASI — sisi dokter (/telekonsultasi/chat?sesi=ID).
 * Kiri: daftar chat aktif (lencana belum dibaca, lama pasien menunggu, pesan terakhir); kanan: ruang chat
 * (balasan cepat, foto/PDF, Buka RME, ajak video, selesai + ringkasan). Realtime lewat namespace /tele-chat.
 * Notifikasi chat baru / pesan baru ke dokter dikirim lewat lonceng staf (notif_staf) oleh backend.
 */
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, CheckCircle2, FileText, ImageIcon, MessageCircle, MessageSquareText, Play, Search, Trash2, Video } from "lucide-react";
import { api, errorMessage, perbaruiSesi } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { jam, parseDate, tanggalSingkat, umur } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Checkbox, Input, Textarea } from "@/components/ui/input";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { Modal } from "@/components/ui/modal";
import { useConfirm } from "@/components/ui/confirm";
import { bukaTautan, tautanBawaan, type SesiTele, type TautanVideo } from "../api";
import { ingatkanTutupKunjungan, mulaiPanggilanDokter } from "../tele-call-petugas";
import { STATUS_CHAT_AKTIF, unggahDenganProgres, useChatSoket, type ChatSoket, type HalamanPesan, type PesanChat, type StatusChat } from "./chat-inti";
import { ChatRoom, SisaWaktu, type ChatAdapter, type TemplateChat } from "./chat-room";

type BarisInbox = {
  id: number;
  no_sesi: string;
  status: StatusChat;
  pasien_id: number;
  pasien_nama: string;
  no_rm: string;
  jenis_kelamin: string;
  tanggal_lahir: string;
  unit_nama: string;
  nakes_id: number;
  dokter_nama: string;
  keluhan: string | null;
  kunjungan_id: number | null;
  persetujuan_at: string | null;
  dibuka_at: string | null;
  mulai_at: string | null;
  chat_batas_at: string | null;
  selesai_at: string | null;
  created_at: string;
  belum_dibaca: number;
  menunggu_sejak: string | null;
  akhir_id: number | null;
  akhir_pengirim: "PASIEN" | "DOKTER" | "SISTEM" | null;
  akhir_jenis: PesanChat["jenis"] | null;
  akhir_teks: string | null;
  akhir_at: string | null;
};

type DetailChat = {
  sesi: SesiTele & { jenis: "CHAT"; chat_batas_at: string | null; chat_balas_at: string | null; ringkasan: string | null };
  bisa_layani: boolean;
  video_tersedia: boolean;
  tagihan: { id: number; no_tagihan: string; status: string; sisa: number } | null;
  pengaturan: { mode_durasi: "SEJAK_BALASAN" | "SAMPAI_DITUTUP"; durasi_menit: number; lampiran_maks_mb: number; lampiran_tipe: ("image" | "pdf")[]; wajib_bayar: boolean };
};

const menitSejak = (s: string | null) => {
  const d = parseDate(s);
  return d ? Math.max(0, Math.floor((Date.now() - d.getTime()) / 60_000)) : null;
};
const lamaTeks = (m: number) => (m < 60 ? `${m} mnt` : `${Math.floor(m / 60)} j ${m % 60} mnt`);

export function ChatInboxPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <IsiInbox />
    </Suspense>
  );
}

function IsiInbox() {
  const params = useSearchParams();
  const router = useRouter();
  const qc = useQueryClient();
  const { can } = useAuth();
  const sesiId = Number(params.get("sesi")) || null;
  const [mode, setMode] = useState<"aktif" | "selesai">("aktif");
  const [semua, setSemua] = useState(false);
  const [cari, setCari] = useState("");
  const pilih = (id: number | null) => router.replace(id ? `/telekonsultasi/chat?sesi=${id}` : "/telekonsultasi/chat", { scroll: false });

  const inbox = useQuery({
    queryKey: ["tele", "chat", "inbox", mode, semua],
    queryFn: () => api.get<BarisInbox[]>("/telekonsultasi/chat/inbox", { mode, semua: semua ? "1" : undefined }),
    refetchInterval: 30_000,
  });
  const ambilToken = useCallback(async () => (await api.post<{ token: string }>("/telekonsultasi/chat/token")).token, []);
  const { soket, tersambung } = useChatSoket("dokter", ambilToken);

  // Perubahan kotak masuk (pesan baru, status, dibaca) → segarkan daftar (digabung per 400 ms).
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const lepas = soket.on("chat:inbox", () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void qc.invalidateQueries({ queryKey: ["tele", "chat", "inbox"] }), 400);
    });
    return () => {
      lepas();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [soket, qc]);

  // Menit tunggu diperbarui tiap 30 detik tanpa memuat ulang data.
  const [, setDetak] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setDetak((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  const baris = useMemo(() => {
    const q = cari.trim().toLowerCase();
    return (inbox.data ?? []).filter((r) => !q || r.pasien_nama.toLowerCase().includes(q) || r.no_rm.includes(q) || r.no_sesi.toLowerCase().includes(q));
  }, [inbox.data, cari]);
  const totalBelum = (inbox.data ?? []).reduce((n, r) => n + Number(r.belum_dibaca), 0);

  return (
    <div className="flex h-[calc(100dvh-8.5rem)] min-h-[460px] overflow-hidden rounded-2xl border border-border bg-surface">
      {/* Daftar */}
      <aside className={cn("flex w-full min-w-0 flex-col border-r border-border md:w-80 lg:w-96", sesiId && "hidden md:flex")}>
        <div className="space-y-2 border-b border-border p-3">
          <div className="flex items-center gap-2">
            <Link href="/telekonsultasi" className="grid size-8 place-items-center rounded-full text-muted hover:bg-surface-2" aria-label="Kembali ke Telekonsultasi">
              <ArrowLeft className="size-4" />
            </Link>
            <h1 className="flex-1 text-lg font-bold">Chat pasien</h1>
            {totalBelum > 0 && <Badge tone="success">{totalBelum} baru</Badge>}
            <span className={cn("size-2 rounded-full", tersambung ? "bg-success" : "bg-warning")} title={tersambung ? "Realtime tersambung — pasien melihat Anda online" : "Menyambung…"} />
          </div>
          <div className="flex rounded-lg bg-surface-2 p-0.5 text-sm">
            {(["aktif", "selesai"] as const).map((m) => (
              <button key={m} type="button" onClick={() => setMode(m)} className={cn("flex-1 rounded-md py-1.5 font-semibold", mode === m ? "bg-surface shadow-soft" : "text-muted")}>
                {m === "aktif" ? "Aktif" : "Selesai (14 hari)"}
              </button>
            ))}
          </div>
          <Input leading={<Search className="size-4" />} placeholder="Cari nama / No. RM" value={cari} onChange={(e) => setCari(e.target.value)} />
          {can("telekonsultasi.kelola") && <Checkbox label="Semua dokter (pemantauan)" checked={semua} onChange={(e) => setSemua(e.target.checked)} />}
        </div>
        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
          {inbox.isLoading ? (
            <Spinner />
          ) : inbox.error ? (
            <ErrorState message={errorMessage(inbox.error)} onRetry={inbox.refetch} />
          ) : !baris.length ? (
            <EmptyState icon={<MessageCircle />} title={mode === "aktif" ? "Tidak ada chat aktif" : "Belum ada chat selesai"} description={mode === "aktif" ? "Chat baru dari portal pasien muncul di sini & di lonceng notifikasi." : undefined} />
          ) : (
            baris.map((r) => <ItemInbox key={r.id} r={r} aktif={r.id === sesiId} semua={semua} onClick={() => pilih(r.id)} />)
          )}
        </div>
      </aside>

      {/* Ruang chat */}
      <section className={cn("min-w-0 flex-1", !sesiId && "hidden md:block")}>
        {sesiId ? (
          <PanelChat key={sesiId} sesiId={sesiId} soket={soket} tersambung={tersambung} onKembali={() => pilih(null)} />
        ) : (
          <div className="grid h-full place-items-center p-6">
            <EmptyState icon={<MessageSquareText />} title="Pilih chat" description="Pilih percakapan di sebelah kiri untuk membalas pasien." />
          </div>
        )}
      </section>
    </div>
  );
}

function ItemInbox({ r, aktif, semua, onClick }: { r: BarisInbox; aktif: boolean; semua: boolean; onClick: () => void }) {
  const tunggu = STATUS_CHAT_AKTIF.includes(r.status) ? menitSejak(r.menunggu_sejak) : null;
  const pratinjau =
    r.akhir_jenis === "GAMBAR" ? (
      <span className="inline-flex items-center gap-1"><ImageIcon className="size-3.5" /> Foto</span>
    ) : r.akhir_jenis === "DOKUMEN" ? (
      <span className="inline-flex items-center gap-1"><FileText className="size-3.5" /> Dokumen</span>
    ) : (
      r.akhir_teks ?? r.keluhan ?? ""
    );
  const waktu = r.akhir_at ?? r.created_at;
  const hariIni = waktu.slice(0, 10) === new Date().toLocaleDateString("sv-SE");
  return (
    <button type="button" onClick={onClick} className={cn("flex w-full gap-3 border-b border-border/70 px-3 py-3 text-left hover:bg-surface-2", aktif && "bg-primary-soft/60")}>
      <div className="grid size-11 shrink-0 place-items-center rounded-full bg-primary-soft text-sm font-bold text-primary-700 dark:text-primary-300">{r.pasien_nama.slice(0, 2).toUpperCase()}</div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <p className="min-w-0 flex-1 truncate font-semibold">{r.pasien_nama}</p>
          <span className={cn("shrink-0 text-[11px]", Number(r.belum_dibaca) ? "font-semibold text-success" : "text-muted")}>{hariIni ? jam(waktu) : tanggalSingkat(waktu)}</span>
        </div>
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-[13px] text-muted">
            {r.akhir_pengirim === "DOKTER" && "Anda: "}
            {pratinjau}
          </p>
          {Number(r.belum_dibaca) > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-success px-1.5 text-[11px] font-bold text-white">{r.belum_dibaca}</span>}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1">
          <span className="text-[11px] text-muted">RM {r.no_rm}{semua ? ` · ${r.dokter_nama}` : ""}</span>
          {r.status === "TERJADWAL" && <Badge tone="neutral">{r.persetujuan_at ? "Menunggu pembayaran" : "Menunggu persetujuan"}</Badge>}
          {r.status === "DIBUKA" && <Badge tone="warning">Belum dibalas</Badge>}
          {tunggu != null && tunggu >= 1 && <Badge tone={tunggu >= 10 ? "danger" : "warning"}>Menunggu {lamaTeks(tunggu)}</Badge>}
          {r.status === "SELESAI" && <Badge tone="neutral">Selesai</Badge>}
          {(r.status === "BATAL" || r.status === "TIDAK_HADIR") && <Badge tone="neutral">{r.status === "BATAL" ? "Batal" : "Tidak hadir"}</Badge>}
        </div>
      </div>
    </button>
  );
}

function PanelChat({ sesiId, soket, tersambung, onKembali }: { sesiId: number; soket: ChatSoket; tersambung: boolean; onKembali: () => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [busy, setBusy] = useState<"video" | "buka" | null>(null);
  const [tutup, setTutup] = useState(false);
  const [kelola, setKelola] = useState(false);
  const detail = useQuery({ queryKey: ["tele", "chat", "detail", sesiId], queryFn: () => api.get<DetailChat>(`/telekonsultasi/chat/${sesiId}`) });
  const template = useQuery({ queryKey: ["tele", "chat", "template"], queryFn: () => api.get<TemplateChat[]>("/telekonsultasi/chat/template"), staleTime: 5 * 60_000 });

  const adapter: ChatAdapter = useMemo(() => {
    const urlUnggah = `/api/v1/telekonsultasi/chat/${sesiId}/lampiran`;
    return {
      muatPesan: (sebelum) => api.get<HalamanPesan>(`/telekonsultasi/chat/${sesiId}/pesan`, { sebelum, limit: 40 }),
      kirimTeks: (teks, klienId) => api.post<PesanChat>(`/telekonsultasi/chat/${sesiId}/pesan`, { teks, klien_id: klienId }),
      kirimBerkas: async (file, klienId, onProgres) => {
        const form = () => {
          const f = new FormData();
          f.append("klien_id", klienId);
          f.append("file", file);
          return f;
        };
        try {
          return await unggahDenganProgres<PesanChat>(urlUnggah, form(), onProgres);
        } catch (e) {
          // Token akses kedaluwarsa → perbarui sesi sekali lalu ulangi (klien_id sama → tidak ganda).
          if ((e as { status?: number }).status === 401 && (await perbaruiSesi())) return unggahDenganProgres<PesanChat>(urlUnggah, form(), onProgres);
          throw e;
        }
      },
      urlLampiran: (id, unduh) => `/api/v1/telekonsultasi/chat/${sesiId}/lampiran/${id}${unduh ? "?unduh=1" : ""}`,
      tandai: (jenis, sampaiId) => api.post(`/telekonsultasi/chat/${sesiId}/tanda`, { jenis, sampai_id: sampaiId }),
    };
  }, [sesiId]);

  if (detail.isLoading) return <Spinner />;
  if (detail.error || !detail.data) return <ErrorState message={errorMessage(detail.error)} onRetry={detail.refetch} />;
  const { sesi: s, bisa_layani, pengaturan } = detail.data;
  const aktif = STATUS_CHAT_AKTIF.includes(s.status as StatusChat);
  const segarkan = () => {
    void qc.invalidateQueries({ queryKey: ["tele", "chat"] });
    void qc.invalidateQueries({ queryKey: ["tele", "sesi"] });
  };

  const ajakVideo = async () => {
    if (!(await confirm({ title: "Ajak pasien beralih ke video?", description: "Pasien menerima ajakan di chat. Panggilan video tampil melayang sehingga Anda tetap dapat menulis RME." }))) return;
    setBusy("video");
    try {
      const r = await api.post<{ sesi: SesiTele; tautan: TautanVideo }>(`/telekonsultasi/chat/${sesiId}/video`);
      if (tautanBawaan(r.tautan)) mulaiPanggilanDokter(r.sesi, r.tautan);
      else bukaTautan(r.tautan);
      segarkan();
    } catch (e) {
      toastGagal(e, { judul: "Gagal memulai video" });
    } finally {
      setBusy(null);
    }
  };
  const bukaChat = async () => {
    setBusy("buka");
    try {
      await api.post(`/telekonsultasi/chat/${sesiId}/buka`);
      toast.success("Ruang chat dibuka — kunjungan rawat jalan terbentuk");
      segarkan();
    } catch (e) {
      toastGagal(e, { judul: "Chat belum dapat dibuka" });
    } finally {
      setBusy(null);
    }
  };

  const umurTeks = umur(s.tanggal_lahir);
  const banner = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-surface px-3 py-1.5 text-xs text-muted">
      <span>{s.unit_nama}</span>
      {s.keluhan && <span className="min-w-0 max-w-full truncate" title={s.keluhan}>Keluhan: <b className="text-fg">{s.keluhan}</b></span>}
      {s.status === "DIBUKA" && <span className="font-semibold text-warning">Menunggu balasan pertama Anda{pengaturan.mode_durasi === "SEJAK_BALASAN" ? ` — sesi ${pengaturan.durasi_menit} menit dihitung sejak balasan pertama` : ""}</span>}
      {s.status === "BERLANGSUNG" && s.chat_batas_at && <SisaWaktu batasAt={s.chat_batas_at} className="font-semibold text-fg" />}
      {s.status === "TERJADWAL" && <span className="font-semibold">{s.persetujuan_at ? (pengaturan.wajib_bayar ? "Menunggu pembayaran pasien" : "Siap dibuka") : "Menunggu persetujuan telemedis pasien"}</span>}
      {!bisa_layani && <Badge tone="neutral">Mode baca — bukan dokter sesi</Badge>}
    </div>
  );

  return (
    <>
      <ChatRoom
        sesiId={sesiId}
        peran="DOKTER"
        status={s.status as StatusChat}
        adapter={adapter}
        soket={soket}
        tersambung={tersambung}
        judul={s.pasien_nama}
        subjudul={`RM ${s.no_rm} · ${s.jenis_kelamin === "P" ? "P" : "L"}${umurTeks ? ` · ${umurTeks}` : ""} · ${s.no_sesi}`}
        onKembali={onKembali}
        banner={banner}
        bisaKirim={bisa_layani}
        templates={bisa_layani ? (template.data ?? []) : undefined}
        onKelolaTemplate={() => setKelola(true)}
        lampiranTipe={pengaturan.lampiran_tipe}
        lampiranMaksMb={pengaturan.lampiran_maks_mb}
        catatanNonaktif={!bisa_layani ? "Hanya dokter sesi yang dapat membalas." : s.status === "TERJADWAL" ? "Chat terbuka otomatis setelah pasien menyetujui & membayar." : undefined}
        onStatus={segarkan}
        aksi={
          <>
            {s.kunjungan_id && (
              <Link href={`/kunjungan/${s.kunjungan_id}`} className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-semibold text-primary-600 hover:bg-surface-2" title="Buka rekam medis (CPPT, diagnosis, e-resep)">
                <FileText className="size-4" /> <span className="hidden sm:inline">Buka RME</span>
              </Link>
            )}
            {bisa_layani && s.status === "TERJADWAL" && s.persetujuan_at && (
              <Button size="xs" variant="secondary" icon={<Play />} loading={busy === "buka"} onClick={bukaChat}>
                Buka chat
              </Button>
            )}
            {bisa_layani && aktif && (
              <Button size="xs" variant="outline" icon={<Video />} loading={busy === "video"} onClick={ajakVideo} title="Ajak beralih ke panggilan video">
                <span className="hidden sm:inline">Video</span>
              </Button>
            )}
            {bisa_layani && aktif && (
              <Button size="xs" variant="success" icon={<CheckCircle2 />} onClick={() => setTutup(true)}>
                <span className="hidden sm:inline">Selesai</span>
              </Button>
            )}
          </>
        }
      />
      {tutup && (
        <SelesaiModal
          sesiId={sesiId}
          onClose={() => setTutup(false)}
          onSelesai={() => {
            setTutup(false);
            segarkan();
            ingatkanTutupKunjungan(router, s.kunjungan_id);
          }}
        />
      )}
      {kelola && <KelolaTemplateModal data={template.data ?? []} onClose={() => setKelola(false)} />}
    </>
  );
}

function SelesaiModal({ sesiId, onClose, onSelesai }: { sesiId: number; onClose: () => void; onSelesai: () => void }) {
  const [ringkasan, setRingkasan] = useState("");
  const [busy, setBusy] = useState(false);
  const simpan = async () => {
    setBusy(true);
    try {
      await api.post(`/telekonsultasi/chat/${sesiId}/selesai`, { ringkasan: ringkasan.trim() || undefined });
      onSelesai();
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Akhiri sesi chat"
      description="Pasien tidak dapat mengirim pesan lagi; riwayat chat tetap tersimpan di rekam medis kunjungan."
      onSubmit={simpan}
      footer={<Button type="submit" variant="success" loading={busy} icon={<CheckCircle2 />}>Akhiri sesi</Button>}
    >
      <Field label="Ringkasan & saran untuk pasien (opsional)" hint="Dikirim ke pasien sebagai pesan penutup. Catatan klinis tetap ditulis di CPPT/diagnosis/e-resep RME.">
        <Textarea rows={5} maxLength={4000} value={ringkasan} onChange={(e) => setRingkasan(e.target.value)} placeholder="Mis. kemungkinan dermatitis kontak; hindari pemicu, oleskan salep sesuai resep 2x sehari, kontrol bila tidak membaik 5 hari." />
      </Field>
    </Modal>
  );
}

function KelolaTemplateModal({ data, onClose }: { data: TemplateChat[]; onClose: () => void }) {
  const qc = useQueryClient();
  const { can, user } = useAuth();
  const [judul, setJudul] = useState("");
  const [teks, setTeks] = useState("");
  const [bersama, setBersama] = useState(false);
  const [busy, setBusy] = useState(false);
  const segarkan = () => qc.invalidateQueries({ queryKey: ["tele", "chat", "template"] });
  const tambah = async () => {
    if (!judul.trim() || !teks.trim()) return;
    setBusy(true);
    try {
      await api.post("/telekonsultasi/chat/template", { judul: judul.trim(), teks: teks.trim(), bersama });
      setJudul("");
      setTeks("");
      void segarkan();
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };
  const hapus = async (id: number) => {
    try {
      await api.delete(`/telekonsultasi/chat/template/${id}`);
      void segarkan();
    } catch (e) {
      toastGagal(e);
    }
  };
  const bolehHapus = (t: TemplateChat) => (t.pengguna_id == null ? can("telekonsultasi.kelola") : t.pengguna_id === user?.id);
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Balasan cepat" description="Template pribadi Anda dan template bersama rumah sakit." size="lg">
      <div className="space-y-2">
        {data.map((t) => (
          <div key={t.id} className="flex items-start gap-2 rounded-lg border border-border p-2.5">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">
                {t.judul} {t.pengguna_id == null && <Badge tone="info">Bersama</Badge>}
              </p>
              <p className="text-xs text-muted">{t.teks}</p>
            </div>
            {bolehHapus(t) && (
              <Button size="icon-sm" variant="danger-ghost" aria-label="Hapus" onClick={() => void hapus(t.id)}>
                <Trash2 />
              </Button>
            )}
          </div>
        ))}
      </div>
      <div className="mt-4 space-y-2 border-t border-border pt-4">
        <Field label="Judul">
          <Input maxLength={60} value={judul} onChange={(e) => setJudul(e.target.value)} />
        </Field>
        <Field label="Isi balasan">
          <Textarea rows={3} maxLength={1000} value={teks} onChange={(e) => setTeks(e.target.value)} />
        </Field>
        {can("telekonsultasi.kelola") && <Checkbox label="Template bersama (semua dokter)" checked={bersama} onChange={(e) => setBersama(e.target.checked)} />}
        <div className="flex justify-end">
          <Button loading={busy} disabled={!judul.trim() || !teks.trim()} onClick={tambah}>
            Tambah template
          </Button>
        </div>
      </div>
    </Modal>
  );
}
