"use client";

/**
 * KOTAK MASUK WHATSAPP (N3-06) — percakapan yang dialihkan chatbot ke petugas ("Bicara dengan petugas")
 * atau semua pesan masuk bila chatbot nonaktif. Petugas mengambil alih, membalas (hanya dalam jendela
 * layanan 24 jam sejak pesan terakhir pasien — kebijakan WhatsApp), lalu mengembalikan ke chatbot.
 * KEAMANAN: nomor disamarkan; nama pasien hanya tampil bila pasien sudah terverifikasi (No. HP + tanggal
 * lahir) & bukan pasien rahasia; setiap pembukaan percakapan tercatat di audit.
 */
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Bot, Hand, MessagesSquare, RotateCcw, Send } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import { jam, relatif, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useSocketEvent } from "@/hooks/use-socket";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, Textarea } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { Badge, type Tone } from "@/components/ui/badge";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";

type Percakapan = {
  id: number;
  wa_id: string;
  nama_profil: string | null;
  status: "BOT" | "MENUNGGU_PETUGAS" | "DILAYANI_PETUGAS";
  petugas_id: number | null;
  petugas_nama: string | null;
  pasien_id: number | null;
  pasien_nama: string | null;
  no_rm: string | null;
  terakhir_masuk_at: string | null;
  belum_dibaca: number;
  pesan_terakhir: string | null;
  dalam_jendela: boolean;
};
type Pesan = { id: number; arah: "MASUK" | "KELUAR"; pengirim: "PASIEN" | "BOT" | "PETUGAS"; isi: string | null; status: string; error: string | null; created_at: string; petugas_nama: string | null };
const STATUS: Record<Percakapan["status"], { label: string; tone: Tone }> = {
  MENUNGGU_PETUGAS: { label: "Menunggu petugas", tone: "warning" },
  DILAYANI_PETUGAS: { label: "Dilayani", tone: "info" },
  BOT: { label: "Chatbot", tone: "neutral" },
};

export function WaInboxPage() {
  const qc = useQueryClient();
  const [status, setStatus] = useState("PERLU");
  const [q, setQ] = useState("");
  const [pilih, setPilih] = useState<number | null>(null);
  const list = useQuery({
    queryKey: ["wa-inbox", status, q],
    queryFn: ({ signal }) => api.get<Percakapan[]>("/notifikasi/wa/percakapan", { status: status || undefined, q: q || undefined }, signal),
    refetchInterval: 15_000,
  });
  // Ping realtime (tanpa isi pesan) → muat ulang daftar & percakapan terbuka.
  const segarkan = () => qc.invalidateQueries({ queryKey: ["wa-inbox"] });
  useSocketEvent("unit:WA-INBOX", "wa:baru", segarkan);
  useSocketEvent("unit:WA-INBOX", "wa:pesan", segarkan);

  return (
    <>
      <PageHeader title="Kotak Masuk WhatsApp" description="Percakapan pasien yang meminta bantuan petugas melalui chatbot WhatsApp." />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <Card padded={false}>
          <div className="space-y-2 border-b border-border p-3">
            <Select value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: "PERLU", label: "Perlu ditangani" }, { value: "MENUNGGU_PETUGAS", label: "Menunggu petugas" }, { value: "DILAYANI_PETUGAS", label: "Sedang dilayani" }, { value: "BOT", label: "Ditangani chatbot" }, { value: "", label: "Semua" }]} aria-label="Status percakapan" />
            <SearchInput value={q} onChange={setQ} placeholder="Nama, No. RM, 4 digit akhir nomor" />
          </div>
          {list.isLoading ? (
            <Spinner />
          ) : list.error ? (
            <ErrorState message={errorMessage(list.error)} onRetry={list.refetch} />
          ) : !list.data?.length ? (
            <EmptyState icon={<MessagesSquare />} title="Tidak ada percakapan" />
          ) : (
            <ul className="max-h-[70vh] divide-y divide-border overflow-y-auto">
              {list.data.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => setPilih(p.id)} className={cn("w-full p-3 text-left transition-colors hover:bg-surface-2", pilih === p.id && "bg-primary-soft")}>
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate font-semibold">{p.pasien_nama ?? p.nama_profil ?? "Tanpa nama"}</p>
                      {p.belum_dibaca > 0 && p.status !== "BOT" && <Badge tone="danger">{p.belum_dibaca}</Badge>}
                    </div>
                    <p className="tabular text-xs text-muted">{p.wa_id}{p.no_rm ? ` · RM ${p.no_rm}` : ""}</p>
                    <p className="mt-1 line-clamp-1 text-xs text-subtle">{p.pesan_terakhir ?? ""}</p>
                    <div className="mt-1 flex items-center justify-between">
                      <Badge tone={STATUS[p.status].tone}>{STATUS[p.status].label}{p.petugas_nama && p.status === "DILAYANI_PETUGAS" ? ` · ${p.petugas_nama}` : ""}</Badge>
                      <span className="text-[11px] text-subtle">{relatif(p.terakhir_masuk_at)}</span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {pilih ? <PanelPercakapan id={pilih} /> : <Card><EmptyState icon={<MessagesSquare />} title="Pilih percakapan" description="Pilih percakapan di sebelah kiri untuk membaca & membalas." /></Card>}
      </div>
    </>
  );
}

function PanelPercakapan({ id }: { id: number }) {
  const qc = useQueryClient();
  const { can, user } = useAuth();
  const [teks, setTeks] = useState("");
  const [busy, setBusy] = useState(false);
  const bawah = useRef<HTMLDivElement>(null);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["wa-inbox", "detail", id],
    queryFn: () => api.get<Percakapan & { pesan: Pesan[] }>(`/notifikasi/wa/percakapan/${id}`),
    refetchInterval: 10_000,
  });
  useEffect(() => {
    bawah.current?.scrollIntoView({ block: "end" });
  }, [data?.pesan.length]);

  const aksi = async (path: string, body: unknown, pesan: string) => {
    setBusy(true);
    try {
      await api.post(path, body);
      toast.success(pesan);
      qc.invalidateQueries({ queryKey: ["wa-inbox"] });
      return true;
    } catch (e) {
      toastGagal(e);
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) return <Card><Spinner /></Card>;
  if (error || !data) return <Card><ErrorState message={errorMessage(error)} onRetry={refetch} /></Card>;
  const milikSaya = data.status === "DILAYANI_PETUGAS" && data.petugas_id === user?.id;
  return (
    <Card padded={false} className="flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-4">
        <div>
          <p className="font-bold">{data.pasien_nama ?? data.nama_profil ?? "Tanpa nama"}</p>
          <p className="tabular text-xs text-muted">{data.wa_id}{data.no_rm ? ` · RM ${data.no_rm} (terverifikasi)` : " · belum terverifikasi"}</p>
        </div>
        <div className="flex gap-2">
          {can("wa_inbox.balas") && !milikSaya && data.status !== "DILAYANI_PETUGAS" && <Button size="sm" icon={<Hand />} loading={busy} onClick={() => aksi(`/notifikasi/wa/percakapan/${id}/ambil`, {}, "Percakapan diambil alih")}>Ambil alih</Button>}
          {can("wa_inbox.balas") && (milikSaya || data.status === "MENUNGGU_PETUGAS") && <Button size="sm" variant="outline" icon={<Bot />} loading={busy} onClick={() => aksi(`/notifikasi/wa/percakapan/${id}/selesai`, {}, "Dikembalikan ke chatbot")}>Selesai</Button>}
          <Button size="icon-sm" variant="ghost" aria-label="Muat ulang" onClick={() => refetch()}><RotateCcw /></Button>
        </div>
      </div>
      <div className="max-h-[55vh] min-h-64 space-y-2 overflow-y-auto bg-surface-2/50 p-4">
        {data.pesan.map((m) => (
          <div key={m.id} className={cn("flex", m.arah === "KELUAR" ? "justify-end" : "justify-start")}>
            <div className={cn("max-w-[80%] rounded-2xl px-3 py-2 text-sm shadow-soft", m.arah === "KELUAR" ? (m.pengirim === "PETUGAS" ? "bg-primary-600 text-white" : "bg-surface text-fg") : "border border-border bg-surface")}>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{m.isi}</p>
              <p className={cn("mt-1 text-[10px]", m.pengirim === "PETUGAS" ? "text-white/80" : "text-subtle")}>
                {m.pengirim === "BOT" ? "Chatbot" : m.pengirim === "PETUGAS" ? (m.petugas_nama ?? "Petugas") : "Pasien"} · {jam(m.created_at)}
                {m.arah === "KELUAR" ? ` · ${m.status.toLowerCase()}` : ""}
              </p>
              {m.error && <p className="mt-1 text-[11px] text-danger">{m.error}</p>}
            </div>
          </div>
        ))}
        <div ref={bawah} />
      </div>
      <div className="border-t border-border p-4">
        {!data.dalam_jendela ? (
          <Alert tone="warning">Jendela layanan 24 jam sudah tertutup (pesan terakhir pasien {tanggalJam(data.terakhir_masuk_at)}). Pesan bebas tidak dapat dikirim sampai pasien mengirim pesan lagi.</Alert>
        ) : milikSaya ? (
          <div className="flex gap-2">
            <Textarea rows={2} value={teks} onChange={(e) => setTeks(e.target.value)} maxLength={4000} placeholder="Tulis balasan… (jangan kirim data medis rinci lewat WhatsApp)" />
            <Button
              icon={<Send />}
              loading={busy}
              disabled={!teks.trim()}
              onClick={async () => {
                if (await aksi(`/notifikasi/wa/percakapan/${id}/balas`, { teks: teks.trim() }, "Balasan terkirim")) setTeks("");
              }}
            >
              Kirim
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted">{data.status === "DILAYANI_PETUGAS" ? `Sedang dilayani ${data.petugas_nama ?? "petugas lain"}.` : can("wa_inbox.balas") ? "Ambil alih percakapan untuk membalas." : "Anda hanya dapat membaca percakapan."}</p>
        )}
      </div>
    </Card>
  );
}
