"use client";

/**
 * BRIDGING TPA / ASURANSI SWASTA (N3-05) — tab:
 *   Kasus      : worklist kasus GL/LOG per kunjungan & penjamin (buka kasus, detail & pengajuan)
 *   Fast-track : pasien rawat inap lewat TPA menjelang pulang — status GL/LOG final & pemakaian GL
 *   Log        : transaksi ke TPA (GL awal, tambahan, final, klaim) beserta keputusan
 *   Master     : TPA, slot koneksi, pemetaan penjamin
 */
import { useState } from "react";
import { FileBadge, ListChecks, LogOut, Plus, ScrollText, Settings2 } from "lucide-react";
import { rupiah, tanggal, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { SearchInput } from "@/components/ui/search-input";
import { Checkbox, Select } from "@/components/ui/input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { KasusDrawer } from "./kasus-drawer";
import { BukaKasusModal } from "./buka-kasus-modal";
import { MasterTpa } from "./master-tpa";
import {
  LABEL_JENIS_TRX, LANGKAH, LEVEL_GL, STATUS_KASUS, STATUS_TRANSAKSI,
  useFastTrack, useKasusList, useLogTransaksi, useMitraList,
  type FastTrackRow, type Kasus, type Transaksi,
} from "./api";

const pasien = (r: { rahasia?: boolean; pasien_nama?: string; no_rm?: string }) => (r.rahasia ? "Pasien rahasia" : `${r.pasien_nama ?? "-"} · ${r.no_rm ?? ""}`);

export function TpaPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "kasus", kasus: "" });
  const [buka, setBuka] = useState<{ id: number; label: string; penjaminId?: number } | null | "pilih">(null);
  const kasusId = s.kasus ? Number(s.kasus) : null;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Bridging TPA / Asuransi Swasta"
        description="Eligibilitas peserta, GL/LOG awal, tambahan, LOG final sebelum pasien pulang (fast-track discharge) & klaim elektronik. Angka penjaminan mengikuti kontrak penjamin."
        actions={can("tpa.ajukan") && <Button icon={<Plus />} onClick={() => setBuka("pilih")}>Buka kasus</Button>}
      />
      <Tabs
        value={s.tab}
        onValueChange={(v) => setS({ tab: v })}
        items={[
          { value: "kasus", label: "Kasus GL/LOG", icon: <FileBadge /> },
          { value: "fast-track", label: "Fast-track pulang", icon: <LogOut /> },
          { value: "log", label: "Log transaksi", icon: <ScrollText /> },
          { value: "master", label: "Master TPA", icon: <Settings2 /> },
        ]}
      >
        <TabPanel value="kasus" className="pt-4">
          <DaftarKasus onBuka={(id) => setS({ kasus: String(id) })} />
        </TabPanel>
        <TabPanel value="fast-track" className="pt-4">
          <FastTrack onBuka={(id) => setS({ kasus: String(id) })} onBukaKasus={(r) => setBuka({ id: r.kunjungan_id, label: `${r.no_registrasi} · ${r.rahasia ? "Pasien rahasia" : r.pasien_nama}`, penjaminId: r.penjamin_id })} />
        </TabPanel>
        <TabPanel value="log" className="pt-4">
          <LogTransaksi onBuka={(id) => setS({ kasus: String(id) })} />
        </TabPanel>
        <TabPanel value="master" className="pt-4">
          <MasterTpa />
        </TabPanel>
      </Tabs>
      <KasusDrawer id={kasusId} onOpenChange={(o) => !o && setS({ kasus: "" })} />
      <BukaKasusModal
        key={buka === null ? "tutup" : buka === "pilih" ? "pilih" : `k${buka.id}-${buka.penjaminId ?? ""}`}
        open={buka !== null}
        onOpenChange={(o) => !o && setBuka(null)}
        kunjunganAwal={buka && buka !== "pilih" ? buka : null}
        onDibuat={(id) => setS({ kasus: String(id), tab: "kasus" })}
      />
    </div>
  );
}

function DaftarKasus({ onBuka }: { onBuka: (id: number) => void }) {
  const [f, setF] = useUrlState({ q: "", status: "", jenis_layanan: "", tpa_id: "", semua: "", page: "1" });
  const mitra = useMitraList();
  const list = useKasusList({ q: f.q || undefined, status: f.status || undefined, jenis_layanan: f.jenis_layanan || undefined, tpa_id: f.tpa_id || undefined, aktif: f.semua ? "false" : undefined, page: f.page, limit: 20 });
  const cols: Column<Kasus>[] = [
    { key: "no", header: "No. kasus", cell: (k) => <span className="font-mono text-xs">{k.no_kasus}</span> },
    { key: "pasien", header: "Pasien", cell: (k) => <div><div className="font-semibold">{pasien(k)}</div><div className="text-xs text-muted">{k.no_registrasi} · {k.unit_nama}</div></div> },
    { key: "penjamin", header: "Penjamin / TPA", hideOnMobile: true, cell: (k) => <div><div>{k.penjamin_nama}</div><div className="text-xs text-muted">{k.tpa_nama}{k.mode === "MANUAL" ? " · manual" : ""}</div></div> },
    { key: "layanan", header: "Layanan", hideOnMobile: true, cell: (k) => k.jenis_layanan },
    { key: "gl", header: "GL / LOG final", align: "right", cell: (k) => <div><div>{Number(k.nilai_gl) ? rupiah(k.nilai_gl) : "-"}</div>{k.nilai_final != null && <div className="text-xs text-muted">final {rupiah(k.nilai_final)}</div>}</div> },
    { key: "status", header: "Status", cell: (k) => <div className="flex flex-wrap gap-1"><StatusBadge status={k.status} map={STATUS_KASUS} />{Number(k.menunggu) > 0 && <Badge tone="warning">menunggu TPA</Badge>}</div> },
    { key: "upd", header: "Diperbarui", hideOnMobile: true, cell: (k) => tanggalJam(k.updated_at) },
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={f.q} onChange={(v) => setF({ q: v, page: "1" })} placeholder="Nama, No. RM, No. kasus, No. peserta" className="w-full sm:w-72" />
        <div className="w-44"><Select value={f.status} onChange={(e) => setF({ status: e.target.value, page: "1" })} placeholder="Semua status" options={Object.entries(STATUS_KASUS).map(([value, v]) => ({ value, label: v.label }))} /></div>
        <div className="w-32"><Select value={f.jenis_layanan} onChange={(e) => setF({ jenis_layanan: e.target.value, page: "1" })} placeholder="Semua layanan" options={["RJ", "IGD", "RI"].map((v) => ({ value: v, label: v }))} /></div>
        <div className="w-48"><Select value={f.tpa_id} onChange={(e) => setF({ tpa_id: e.target.value, page: "1" })} placeholder="Semua TPA" options={(mitra.data ?? []).map((m) => ({ value: String(m.id), label: m.nama }))} /></div>
        <Checkbox label="Termasuk selesai & batal" checked={Boolean(f.semua)} onChange={(e) => setF({ semua: e.target.checked ? "1" : "", page: "1" })} />
      </div>
      <DataTable columns={cols} rows={list.data?.data} rowKey={(k) => k.id} loading={list.isLoading} error={list.error ? "Gagal memuat kasus" : null} onRetry={() => list.refetch()} onRowClick={(k) => onBuka(k.id)} empty="Belum ada kasus GL/LOG berjalan" />
      <Pagination meta={list.data?.meta} onPageChange={(p) => setF({ page: String(p) })} />
    </div>
  );
}

function FastTrack({ onBuka, onBukaKasus }: { onBuka: (id: number) => void; onBukaKasus: (r: FastTrackRow) => void }) {
  const { can } = useAuth();
  const [hanya, setHanya] = useState(true);
  const q = useFastTrack(hanya);
  const cols: Column<FastTrackRow>[] = [
    { key: "pasien", header: "Pasien", cell: (r) => <div><div className="font-semibold">{pasien(r)}</div><div className="text-xs text-muted">{r.no_registrasi} · {r.unit_nama}</div></div> },
    { key: "pulang", header: "Rencana pulang", cell: (r) => (r.order_pulang_at ? <Badge tone="accent">Order pulang {tanggalJam(r.order_pulang_at)}</Badge> : r.estimasi_pulang ? tanggal(r.estimasi_pulang) : "-") },
    { key: "pj", header: "Penjamin / TPA", hideOnMobile: true, cell: (r) => <div><div>{r.penjamin_nama}</div><div className="text-xs text-muted">{r.tpa_nama}</div></div> },
    { key: "status", header: "Status", cell: (r) => (r.status ? <StatusBadge status={r.status} map={STATUS_KASUS} /> : <Badge tone="danger">Belum ada kasus</Badge>) },
    {
      key: "gl",
      header: "Tanggungan / GL",
      align: "right",
      cell: (r) => (
        <div>
          <div>{rupiah(r.tanggungan)} / {Number(r.nilai_gl ?? 0) ? rupiah(r.nilai_gl) : "-"}</div>
          <Badge tone={LEVEL_GL[r.pemakaian_gl.level].tone}>{r.pemakaian_gl.persen != null ? `${r.pemakaian_gl.persen}%` : LEVEL_GL[r.pemakaian_gl.level].label}</Badge>
        </div>
      ),
    },
    { key: "langkah", header: "Langkah", cell: (r) => <Badge tone={LANGKAH[r.langkah].tone}>{LANGKAH[r.langkah].label}</Badge> },
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Checkbox label="Hanya yang sudah order pulang / estimasi pulang ≤ besok" checked={hanya} onChange={(e) => setHanya(e.target.checked)} />
        <span className="text-xs text-muted">LOG final diajukan sebelum pasien pulang agar kasir dapat langsung memfinalkan tagihan.</span>
      </div>
      <DataTable
        columns={cols}
        rows={q.data}
        rowKey={(r) => `${r.kunjungan_id}-${r.penjamin_id}`}
        loading={q.isLoading}
        error={q.error ? "Gagal memuat daftar fast-track" : null}
        onRetry={() => q.refetch()}
        onRowClick={(r) => (r.kasus_id ? onBuka(r.kasus_id) : can("tpa.ajukan") ? onBukaKasus(r) : undefined)}
        empty={<span className="inline-flex items-center gap-2"><ListChecks className="size-4" /> Tidak ada pasien rawat inap lewat TPA {hanya ? "yang dijadwalkan pulang" : "saat ini"}</span>}
      />
    </div>
  );
}

function LogTransaksi({ onBuka }: { onBuka: (id: number) => void }) {
  const [f, setF] = useUrlState({ lstatus: "", ljenis: "", lpage: "1" });
  const q = useLogTransaksi({ status: f.lstatus || undefined, jenis: f.ljenis || undefined, page: f.lpage, limit: 20 });
  const cols: Column<Transaksi>[] = [
    { key: "waktu", header: "Diajukan", cell: (t) => tanggalJam(t.diajukan_at) },
    { key: "ref", header: "Ref. SIMRS", cell: (t) => <div><div className="font-mono text-xs">{t.ref_rs}</div><div className="text-xs text-muted">{t.tpa_nama}</div></div> },
    { key: "pasien", header: "Pasien", hideOnMobile: true, cell: (t) => pasien(t) },
    { key: "jenis", header: "Jenis", cell: (t) => LABEL_JENIS_TRX[t.jenis] },
    { key: "nilai", header: "Diajukan / disetujui", align: "right", cell: (t) => <div><div>{rupiah(t.nilai_diajukan)}</div>{t.nilai_disetujui != null && <div className="text-xs text-success">{rupiah(t.nilai_disetujui)}</div>}</div> },
    { key: "status", header: "Status", cell: (t) => <div><StatusBadge status={t.status} map={STATUS_TRANSAKSI} /><div className="text-xs text-muted">{t.sumber === "MANUAL" ? "manual" : (t.diputus_sumber ?? "")}</div></div> },
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <div className="w-48"><Select value={f.lstatus} onChange={(e) => setF({ lstatus: e.target.value, lpage: "1" })} placeholder="Semua status" options={Object.entries(STATUS_TRANSAKSI).map(([value, v]) => ({ value, label: v.label }))} /></div>
        <div className="w-40"><Select value={f.ljenis} onChange={(e) => setF({ ljenis: e.target.value, lpage: "1" })} placeholder="Semua jenis" options={Object.entries(LABEL_JENIS_TRX).map(([value, label]) => ({ value, label }))} /></div>
      </div>
      <DataTable columns={cols} rows={q.data?.data} rowKey={(t) => t.id} loading={q.isLoading} error={q.error ? "Gagal memuat log" : null} onRetry={() => q.refetch()} onRowClick={(t) => onBuka(t.kasus_id)} empty="Belum ada transaksi" />
      <Pagination meta={q.data?.meta} onPageChange={(p) => setF({ lpage: String(p) })} />
    </div>
  );
}
