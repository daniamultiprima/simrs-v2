"use client";

/**
 * PERBAIKAN ALAT (work order) — semua unit bisa melapor kerusakan; teknisi
 * (IPSRS) memproses: Dilaporkan → Dikerjakan ⇄ Menunggu suku cadang → Selesai.
 * Downtime (laporan → selesai) tercatat otomatis untuk evaluasi mutu.
 */
import { useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Play, Wrench } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, relatif, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { PageHeader, Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Tabs } from "@/components/ui/tabs";
import { useAlatMutation, type WorkOrder } from "./api";
import { PRIORITAS_TONE, STATUS_WO } from "./ui";
import { LaporKerusakan } from "./alat-page";
import { UangInput } from "@/components/ui/standar-input";

const TAB: Record<string, string> = { aktif: "DILAPORKAN,DIKERJAKAN,MENUNGGU_SUKU_CADANG", selesai: "SELESAI,TIDAK_BISA_DIPERBAIKI", semua: "" };
const LANJUT: Record<string, string[]> = {
  DILAPORKAN: ["DIKERJAKAN", "TIDAK_BISA_DIPERBAIKI"],
  DIKERJAKAN: ["MENUNGGU_SUKU_CADANG", "SELESAI", "TIDAK_BISA_DIPERBAIKI"],
  MENUNGGU_SUKU_CADANG: ["DIKERJAKAN", "SELESAI", "TIDAK_BISA_DIPERBAIKI"],
};

export function PerbaikanPage() {
  const { can } = useAuth();
  const [s, set] = useUrlState({ tab: "aktif", q: "", page: "1" });
  const [lapor, setLapor] = useState(false);
  const [wo, setWo] = useState<WorkOrder | null>(null);
  const [status, setStatus] = useState("");
  const [teknisi, setTeknisi] = useState("");
  const [tindakan, setTindakan] = useState("");
  const [biaya, setBiaya] = useState<number | "">("");
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["alat", "wo", s],
    queryFn: () => api.list<WorkOrder>("/alat/perbaikan", { q: s.q, page: Number(s.page), status: TAB[s.tab] || undefined }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const ubah = useAlatMutation<void>("post", () => `/alat/perbaikan/${wo?.id}/status`, () => ({ status, teknisi: teknisi || undefined, tindakan: tindakan || undefined, biaya: biaya === "" ? undefined : biaya }));

  const buka = (w: WorkOrder) => {
    if (!can("alat.kelola") || !LANJUT[w.status]) return;
    setWo(w);
    setStatus(LANJUT[w.status][0]);
    setTeknisi(w.teknisi ?? "");
    setTindakan(w.tindakan ?? "");
    setBiaya(w.biaya || "");
  };

  return (
    <>
      <PageHeader title="Perbaikan Alat" description="Laporan kerusakan & work order teknisi." actions={<Button icon={<AlertTriangle />} onClick={() => setLapor(true)}>Lapor kerusakan</Button>} />
      <Card padded={false}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
          <Tabs variant="pill" value={s.tab} onValueChange={(tab) => set({ tab, page: "1" })} items={[{ value: "aktif", label: "Dalam proses" }, { value: "selesai", label: "Selesai" }, { value: "semua", label: "Semua" }]} />
          <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="No. WO, kode / nama alat" />
        </div>
        <DataTable<WorkOrder>
          rows={data?.data}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          rowKey={(w) => w.id}
          onRowClick={can("alat.kelola") ? buka : undefined}
          columns={[
            { key: "no", header: "Work order", cell: (w) => (<div><p className="font-semibold">{w.no_wo}</p><p className="text-xs text-muted" title={tanggalJam(w.dilaporkan_at)}>{relatif(w.dilaporkan_at)} · {w.pelapor_nama}</p></div>) },
            { key: "alat", header: "Alat", cell: (w) => (<div><p className="font-medium">{w.alat_nama}</p><p className="text-xs text-muted">{w.alat_kode} · {w.unit_nama ?? "-"}</p></div>) },
            { key: "keluhan", header: "Kerusakan", hideOnMobile: true, cell: (w) => <span className="line-clamp-2 text-muted">{w.keluhan}</span> },
            { key: "prio", header: "Prioritas", cell: (w) => <Badge tone={PRIORITAS_TONE[w.prioritas]}>{w.prioritas.charAt(0) + w.prioritas.slice(1).toLowerCase()}</Badge> },
            { key: "teknisi", header: "Teknisi", hideOnMobile: true, cell: (w) => w.teknisi ?? "-" },
            { key: "down", header: "Downtime", align: "right", hideOnMobile: true, cell: (w) => (w.downtime_menit != null ? `${angka(Math.round(w.downtime_menit / 60))} jam` : "-") },
            { key: "status", header: "Status", cell: (w) => <StatusBadge status={w.status} map={STATUS_WO} /> },
          ]}
        />
        <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
      </Card>

      <LaporKerusakan alat={null} open={lapor} onOpenChange={setLapor} />

      <Modal
        open={Boolean(wo)}
        onOpenChange={(o) => !o && setWo(null)}
        title={`Proses ${wo?.no_wo ?? ""}`}
        description={wo ? `${wo.alat_kode} — ${wo.alat_nama}: ${wo.keluhan}` : undefined}
        onSubmit={async () => {
          if (["SELESAI", "TIDAK_BISA_DIPERBAIKI"].includes(status) && !tindakan.trim()) return toast.error("Uraikan tindakan / hasil perbaikan");
          try { await ubah.mutateAsync(); toast.success("Status work order diperbarui"); setWo(null); } catch (e) { toastGagal(e); }
        }}
        footer={<><Button variant="ghost" onClick={() => setWo(null)}>Batal</Button><Button type="submit" icon={status === "DIKERJAKAN" ? <Play /> : <Wrench />} loading={ubah.isPending}>Simpan</Button></>}
      >
        {wo && (
          <FormGrid cols={2}>
            <Field label="Status baru"><Select value={status} onChange={(e) => setStatus(e.target.value)} options={(LANJUT[wo.status] ?? []).map((x) => ({ value: x, label: STATUS_WO[x].label }))} /></Field>
            <Field label="Teknisi"><Input value={teknisi} onChange={(e) => setTeknisi(e.target.value)} placeholder="Nama teknisi / vendor" /></Field>
            <Field label="Tindakan / hasil" className="sm:col-span-2"><Textarea value={tindakan} onChange={(e) => setTindakan(e.target.value)} /></Field>
            <Field label="Biaya perbaikan"><UangInput value={biaya} onChange={(v) => setBiaya(v)} /></Field>
            {wo.biaya > 0 && <p className="self-end text-sm text-muted">Tercatat {rupiah(wo.biaya)}</p>}
          </FormGrid>
        )}
      </Modal>
    </>
  );
}
