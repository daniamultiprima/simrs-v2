"use client";

/**
 * KOTAK KONSUL — inbox konsultasi untuk dokter.
 *   Masuk    : ditujukan ke saya / ke poli tempat saya praktik
 *   Terkirim : konsul yang saya minta
 * Konsul baru tiba seketika lewat socket (room "unit:nakes-<id>") + toast.
 */
import { Suspense, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Inbox, MessagesSquare, Send } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { relatif } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { useSocketEvent } from "@/hooks/use-socket";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Select } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs } from "@/components/ui/tabs";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { HelpButton } from "@/components/shared/help-button";
import { labelJenis, STATUS_KONSUL, useKonsulInbox } from "./api";
import { KonsulDetail } from "./konsul-detail";

export function KonsulPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Inner />
    </Suspense>
  );
}

function Inner() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [s, setS] = useUrlState({ kotak: "masuk", status: "AKTIF", q: "" });
  const [pilih, setPilih] = useState<number | null>(null);
  const { data, isLoading, error, refetch } = useKonsulInbox(s);
  const rows = data ?? [];
  const aktif = rows.find((r) => r.id === pilih) ?? null;

  useSocketEvent(user?.nakesId ? `unit:nakes-${user.nakesId}` : null, "konsul:baru", (p: { no_konsul: string; urgensi: string }) => {
    qc.invalidateQueries({ queryKey: ["konsul"] });
    if (p?.no_konsul) toast.info(`Konsultasi baru ${p.no_konsul}${p.urgensi === "CITO" ? " — CITO" : ""}`);
  });
  useSocketEvent(user?.nakesId ? `unit:nakes-${user.nakesId}` : null, "konsul:dijawab", (p: { no_konsul: string }) => {
    qc.invalidateQueries({ queryKey: ["konsul"] });
    if (p?.no_konsul) toast.success(`Konsul ${p.no_konsul} sudah dijawab`);
  });
  useSocketEvent(user?.nakesId ? `unit:nakes-${user.nakesId}` : null, "konsul:update", () => qc.invalidateQueries({ queryKey: ["konsul"] }));

  return (
    <div className="space-y-6">
      <PageHeader title="Kotak konsultasi" description="Konsultasi antar dokter, rawat bersama, dan alih rawat." actions={<HelpButton topic="konsul" />} />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Tabs
            variant="pill"
            value={s.kotak}
            onValueChange={(v) => { setS({ kotak: v }); setPilih(null); }}
            items={[
              { value: "masuk", label: "Masuk", icon: <Inbox /> },
              { value: "terkirim", label: "Terkirim", icon: <Send /> },
            ]}
          />
          <Select
            value={s.status}
            onChange={(e) => setS({ status: e.target.value })}
            className="w-44"
            options={[{ value: "AKTIF", label: "Belum dijawab" }, { value: "DIJAWAB", label: "Dijawab" }, { value: "BATAL", label: "Batal" }, { value: "", label: "Semua status" }]}
          />
          <SearchInput value={s.q} onChange={(q) => setS({ q })} placeholder="Cari pasien / No. RM / No. konsul" className="min-w-60 flex-1" />
        </div>
        {isLoading ? (
          <Spinner />
        ) : error ? (
          <ErrorState message={errorMessage(error)} onRetry={refetch} />
        ) : !rows.length ? (
          <EmptyState title={s.kotak === "masuk" ? "Tidak ada konsul masuk" : "Belum ada konsul terkirim"} description={user?.nakesId ? "Konsultasi baru akan muncul otomatis." : "Akun Anda belum terhubung ke data tenaga kesehatan."} icon={<MessagesSquare />} />
        ) : (
          <div className="grid md:grid-cols-[minmax(280px,360px)_1fr]">
            <ul className="max-h-[70vh] divide-y divide-border overflow-y-auto border-b border-border md:border-b-0 md:border-r">
              {rows.map((r) => (
                <li key={r.id}>
                  <button type="button" onClick={() => setPilih(r.id)} className={cn("w-full px-4 py-3 text-left transition hover:bg-surface-2", aktif?.id === r.id && "bg-primary-soft/60")}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold">{r.pasien_nama}</span>
                      <StatusBadge status={r.status} map={STATUS_KONSUL} />
                    </div>
                    <p className="mt-0.5 truncate text-xs text-muted">
                      {s.kotak === "masuk" ? `Dari ${r.dari_nama}` : `Ke ${r.ke_nama ?? r.ke_unit_nama}`} · {labelJenis(r.jenis)}
                    </p>
                    <p className="mt-1 line-clamp-1 text-xs text-subtle">{r.pertanyaan}</p>
                    <p className="mt-1 flex items-center gap-2 text-[11px] text-subtle">
                      {r.urgensi === "CITO" && <Badge tone="danger">CITO</Badge>}
                      RM {r.no_rm} · {relatif(r.created_at)}
                    </p>
                  </button>
                </li>
              ))}
            </ul>
            <div className="p-5">
              {aktif ? <KonsulDetail k={aktif} autoBaca={s.kotak === "masuk"} /> : <EmptyState title="Pilih konsultasi" description="Klik salah satu konsul di daftar untuk membaca & menjawab." icon={<MessagesSquare />} />}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
