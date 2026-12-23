"use client";

/**
 * MONITORING BIAYA JKN — biaya berjalan pasien BPJS dibanding estimasi tarif klaim
 * (hasil grouper bila sudah ada, selain itu plafon yang diatur RS). Membantu
 * casemix & DPJP mengendalikan biaya sebelum melewati tarif INA-CBG.
 */
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Gauge, Plus, Save, Settings2, Trash2 } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggalSingkat } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { UangInput } from "@/components/ui/standar-input";
import { Modal } from "@/components/ui/modal";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState, Spinner } from "@/components/ui/feedback";
import type { MonitorRow } from "./api";
import { LEVEL_TONE } from "./biaya-jkn-chip";

const LEVEL_LABEL: Record<MonitorRow["level"], string> = { AMAN: "Aman", WASPADA: "Waspada ≥75%", MELEWATI: "Melewati", TIDAK_ADA_ESTIMASI: "Tanpa estimasi" };

export function MonitoringJknPage() {
  const { can } = useAuth();
  const [s, set] = useUrlState({ jenis: "", level: "", unit: "" });
  const [plafon, setPlafon] = useState(false);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["kontrak", "monitoring", "list", s],
    queryFn: ({ signal }) => api.get<{ rows: MonitorRow[]; ringkasan: { total: number; melewati: number; waspada: number } }>("/kontrak/monitoring-jkn", { jenis: s.jenis || undefined, level: s.level || undefined, unit_id: s.unit || undefined }, signal),
    refetchInterval: 120_000,
  });

  return (
    <>
      <PageHeader
        title="Monitoring Biaya JKN"
        description="Biaya berjalan pasien BPJS yang masih dirawat vs estimasi tarif INA-CBG (RI sesuai hak kelas; RJ/IGD tidak berkelas). Info kendali biaya RS — bukan batas layanan dan tidak ditagihkan ke pasien."
        actions={(can("penjamin.kontrak") || can("klaim.kelola")) && <Button variant="outline" icon={<Settings2 />} onClick={() => setPlafon(true)}>Atur Plafon</Button>}
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="Pasien JKN aktif" value={data?.ringkasan.total ?? "-"} icon={<Gauge />} />
        <StatCard label="Waspada (≥75%)" value={data?.ringkasan.waspada ?? "-"} tone="warning" icon={<AlertTriangle />} />
        <StatCard label="Melewati estimasi" value={data?.ringkasan.melewati ?? "-"} tone="danger" icon={<AlertTriangle />} />
      </div>
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Select value={s.jenis} onChange={(e) => set({ jenis: e.target.value })} className="w-44" placeholder="Semua layanan" options={[{ value: "RJ", label: "Rawat jalan" }, { value: "IGD", label: "IGD" }, { value: "RI", label: "Rawat inap" }]} />
          <Select value={s.level} onChange={(e) => set({ level: e.target.value })} className="w-44" placeholder="Semua level" options={Object.entries(LEVEL_LABEL).map(([value, label]) => ({ value, label }))} />
          <div className="w-64"><Combobox endpoint="/master/unit/options" value={s.unit ? Number(s.unit) : null} onChange={(v) => set({ unit: v ? String(v) : "" })} placeholder="Semua unit" /></div>
        </div>
        <DataTable
          rows={data?.rows}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          rowKey={(r) => r.kunjungan_id}
          empty={<EmptyState icon={<Gauge />} title="Tidak ada pasien JKN aktif" />}
          columns={[
            { key: "pasien", header: "Pasien", cell: (r) => (<div><Link href={`/kunjungan/${r.kunjungan_id}`} className="font-semibold hover:text-primary-600">{r.pasien_nama}</Link><p className="text-xs text-muted">RM {r.no_rm} · {r.no_registrasi}</p></div>) },
            { key: "unit", header: "Unit", hideOnMobile: true, cell: (r) => (<div><p>{r.unit_nama}</p><p className="text-xs text-muted">{r.jenis}{r.kelas_nama ? ` · ${r.kelas_nama}` : ""}{r.jenis === "RI" && r.hak_kelas ? ` · hak kelas ${r.hak_kelas}` : ""}{r.naik_kelas ? ` · naik ke ${r.naik_kelas.label}` : ""} · {tanggalSingkat(r.waktu_daftar)}</p></div>) },
            { key: "biaya", header: "Biaya berjalan", align: "right", className: "tabular", cell: (r) => rupiah(r.biaya) },
            { key: "est", header: "Estimasi", align: "right", className: "tabular", cell: (r) => (<div>{r.estimasi ? rupiah(r.estimasi) : "-"}<p className="text-[11px] text-subtle">{r.sumber_estimasi === "GROUPER" ? "grouper" : "plafon RS"}</p></div>) },
            {
              key: "persen",
              header: "Pemakaian",
              cell: (r) => (
                <div className="flex min-w-36 items-center gap-2">
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-2">
                    <div className={cn("h-full rounded-full", r.level === "MELEWATI" ? "bg-danger" : r.level === "WASPADA" ? "bg-warning" : "bg-success")} style={{ width: `${Math.min(100, r.persen ?? 0)}%` }} />
                  </div>
                  <span className={cn("rounded-md px-1.5 py-0.5 text-xs font-bold ring-1 ring-inset", LEVEL_TONE[r.level])}>{r.persen != null ? `${angka(r.persen, 1)}%` : "—"}</span>
                </div>
              ),
            },
          ]}
        />
      </Card>
      {plafon && <PlafonModal onClose={() => setPlafon(false)} />}
    </>
  );
}

type Plafon = { jenis: "RJ" | "IGD" | "RI"; kelas_id: number | null; kelas_nama?: string | null; plafon: number; keterangan: string | null };

function PlafonModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["kontrak", "plafon-jkn"], queryFn: () => api.get<Plafon[]>("/kontrak/plafon-jkn") });
  const [rows, setRows] = useState<Plafon[] | null>(null);
  const [saving, setSaving] = useState(false);
  const items = rows ?? data ?? [];
  const upd = (i: number, p: Partial<Plafon>) => setRows(items.map((r, j) => (j === i ? { ...r, ...p } : r)));

  const simpan = async () => {
    // Kolom plafon kosong dulu tersimpan 0 → semua pasien kelas itu langsung "Melewati".
    if (items.some((r) => !(Number(r.plafon) > 0))) return toast.error("Isi plafon (> 0) di setiap baris, atau hapus barisnya");
    setSaving(true);
    try {
      await api.put("/kontrak/plafon-jkn", { items: items.map(({ jenis, kelas_id, plafon, keterangan }) => ({ jenis, kelas_id, plafon: Number(plafon), keterangan })) });
      toast.success("Plafon disimpan");
      qc.invalidateQueries({ queryKey: ["kontrak"] });
      onClose();
    } catch (e) {
      toastGagal(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title="Plafon estimasi JKN"
      description="Dipakai bila kunjungan belum punya hasil grouper. Isikan rata-rata tarif INA-CBG RS Anda; aturan per kelas mengalahkan aturan umum."
      onSubmit={simpan}
      footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" icon={<Save />} loading={saving}>Simpan</Button></>}
    >
      {isLoading ? (
        <Spinner />
      ) : (
        <div className="space-y-3">
          {items.map((r, i) => (
            <div key={i} className="grid gap-3 sm:grid-cols-[8rem_1fr_10rem_auto]">
              <Select value={r.jenis} onChange={(e) => upd(i, { jenis: e.target.value as Plafon["jenis"] })} options={[{ value: "RJ", label: "Rawat jalan" }, { value: "IGD", label: "IGD" }, { value: "RI", label: "Rawat inap" }]} aria-label="Layanan" />
              <Combobox endpoint="/master/kelas/options" value={r.kelas_id} onChange={(v) => upd(i, { kelas_id: v as number | null })} initialLabel={r.kelas_nama ?? undefined} placeholder="Semua kelas" />
              <UangInput value={r.plafon || ""} placeholder="0" invalid={rows !== null && !(Number(r.plafon) > 0)} onChange={(n) => upd(i, { plafon: n === "" ? 0 : n })} aria-label="Plafon" />
              <Button variant="danger-ghost" size="icon" aria-label="Hapus" onClick={() => setRows(items.filter((_, j) => j !== i))}><Trash2 /></Button>
            </div>
          ))}
          <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setRows([...items, { jenis: "RI", kelas_id: null, plafon: 0, keterangan: null }])}>Tambah baris</Button>
        </div>
      )}
    </Modal>
  );
}
