"use client";

/**
 * NURSE CALL REALTIME — komponen bersama bed board, manajemen bed & halaman Nurse Call (N3-13).
 *
 *   <PanggilanAktifPanel room="unit:RI" />      daftar panggilan terbuka + tombol tanggapi/hadir/selesai/batal
 *   <IndikatorPanggilanBed bedId={bed.id} />    lonceng berkedip pada kotak bed yang sedang memanggil
 *
 * Realtime: server mengirim 'nursecall:update' (tanpa data pasien) ke room bed board / manajemen bed;
 * komponen memuat ulang daftar lewat API berizin. Tanpa izin nurse_call.* komponen tidak tampil.
 */
import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BellRing, Check, Footprints, Hand, X } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { jam } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { useSocketEvent } from "@/hooks/use-socket";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ErrorState } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { JENIS_PANGGILAN, STATUS_PANGGILAN, durasi, useNurseCallAktif, type Panggilan } from "./api";

const IZIN_LIHAT = ["nurse_call.lihat", "nurse_call.tanggapi", "nurse_call.laporan", "nurse_call.kelola"];

/** Detik berjalan sejak panggilan (dikoreksi selisih jam server ↔ browser). */
function useDetik(aktif: boolean) {
  const [kini, setKini] = useState(() => Date.now());
  useEffect(() => {
    if (!aktif) return;
    const t = setInterval(() => setKini(Date.now()), 1000);
    return () => clearInterval(t);
  }, [aktif]);
  return kini;
}

const msLokal = (s: string) => new Date(s.replace(" ", "T")).getTime();

/** Muat ulang daftar panggilan saat server mengumumkan perubahan. */
export function useNurseCallRealtime(room: string | null) {
  const qc = useQueryClient();
  useSocketEvent(room, "nursecall:update", () => {
    void qc.invalidateQueries({ queryKey: ["perangkat", "nurse-call"] });
  });
}

export function PanggilanAktifPanel({ room = "unit:RI", unitId = null, className }: { room?: string | null; unitId?: number | null; className?: string }) {
  const { can } = useAuth();
  const boleh = can(...IZIN_LIHAT);
  const tanggapi = can("nurse_call.tanggapi");
  const q = useNurseCallAktif(boleh, unitId);
  useNurseCallRealtime(boleh ? room : null);
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [sibuk, setSibuk] = useState<number | null>(null);
  const rows = useMemo(() => q.data?.rows ?? [], [q.data]);
  const kini = useDetik(rows.length > 0);
  const geser = useMemo(() => (q.data ? msLokal(q.data.server_waktu) - q.dataUpdatedAt : 0), [q.data, q.dataUpdatedAt]);

  if (!boleh) return null;
  if (q.error) return <ErrorState message="Daftar panggilan nurse call gagal dimuat" error={q.error} onRetry={q.refetch} />;
  if (!rows.length) return null;

  const aksi = async (p: Panggilan, jalur: "tanggapi" | "hadir" | "selesai" | "batal") => {
    let body: Record<string, string> = {};
    if (jalur === "batal") {
      const ok = await confirm({ title: "Batalkan panggilan?", description: "Gunakan hanya untuk panggilan tidak sengaja / uji perangkat.", tone: "danger", reason: true, reasonLabel: "Alasan pembatalan" });
      if (!ok || ok === true) return;
      body = { catatan: ok.reason };
    }
    setSibuk(p.id);
    try {
      await api.post(`/perangkat/nurse-call/panggilan/${p.id}/${jalur}`, body);
      toast.success(jalur === "tanggapi" ? "Panggilan ditanggapi" : jalur === "hadir" ? "Kehadiran dicatat" : jalur === "selesai" ? "Panggilan selesai" : "Panggilan dibatalkan");
      await qc.invalidateQueries({ queryKey: ["perangkat", "nurse-call"] });
    } catch (e) {
      toastGagal(e);
    } finally {
      setSibuk(null);
    }
  };

  const target = q.data?.target_respon_detik ?? 300;
  return (
    <Card className={cn("border-danger/40", className)}>
      <div className="mb-3 flex items-center gap-2">
        <BellRing className="size-5 animate-pulse text-danger" />
        <h2 className="font-bold">Panggilan nurse call aktif</h2>
        <Badge tone="danger">{rows.length}</Badge>
        <span className="ml-auto text-xs text-subtle">Target respons {durasi(target)}</span>
      </div>
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {rows.map((p) => {
          const berjalan = Math.max(0, Math.round((kini + geser - msLokal(p.dipanggil_at)) / 1000));
          const lewat = !p.hadir_at && berjalan > target;
          return (
            <li key={p.id} className={cn("rounded-xl border-2 p-3", p.jenis === "DARURAT" ? "border-danger bg-danger-soft" : lewat ? "border-warning bg-warning-soft" : "border-border bg-surface")}>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={JENIS_PANGGILAN[p.jenis].tone}>{JENIS_PANGGILAN[p.jenis].label}</Badge>
                <Badge tone={STATUS_PANGGILAN[p.status].tone}>{STATUS_PANGGILAN[p.status].label}</Badge>
                <span className={cn("ml-auto text-sm font-bold tabular-nums", lewat && "text-danger")}>{p.hadir_at ? `respons ${durasi(p.respon_detik)}` : durasi(berjalan)}</span>
              </div>
              <p className="mt-2 truncate font-semibold">
                {p.unit_nama} · {p.kamar_nama ?? "-"}
                {p.bed_kode ? ` · ${p.bed_kode}` : ""}
              </p>
              <p className="truncate text-xs text-muted">
                {p.titik_nama} · sejak {jam(p.dipanggil_at)}
                {p.pasien_nama ? ` · ${p.pasien_nama}` : ""}
              </p>
              {tanggapi && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {p.status === "AKTIF" && (
                    <Button size="sm" variant="outline" icon={<Hand />} loading={sibuk === p.id} onClick={() => aksi(p, "tanggapi")}>
                      Tanggapi
                    </Button>
                  )}
                  {!p.hadir_at && (
                    <Button size="sm" variant="outline" icon={<Footprints />} loading={sibuk === p.id} onClick={() => aksi(p, "hadir")}>
                      Hadir
                    </Button>
                  )}
                  <Button size="sm" icon={<Check />} loading={sibuk === p.id} onClick={() => aksi(p, "selesai")}>
                    Selesai
                  </Button>
                  <Button size="sm" variant="ghost" icon={<X />} disabled={sibuk === p.id} onClick={() => aksi(p, "batal")} aria-label="Batalkan panggilan">
                    Batal
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** Lonceng berkedip di kotak bed yang punya panggilan terbuka (memakai data panel yang sama). */
export function IndikatorPanggilanBed({ bedId }: { bedId: number }) {
  const { can } = useAuth();
  const q = useNurseCallAktif(can(...IZIN_LIHAT));
  const p = q.data?.rows.find((r) => r.tempat_tidur_id === bedId);
  if (!p) return null;
  return (
    <span
      className={cn("absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold", p.jenis === "DARURAT" ? "animate-pulse bg-danger text-white" : "bg-warning-soft text-warning")}
      title={`${JENIS_PANGGILAN[p.jenis].label} — ${STATUS_PANGGILAN[p.status].label}`}
    >
      <BellRing className="size-3.5" /> {p.status === "HADIR" ? "Ditangani" : JENIS_PANGGILAN[p.jenis].label}
    </span>
  );
}
