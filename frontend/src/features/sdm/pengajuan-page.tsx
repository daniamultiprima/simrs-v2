"use client";

/**
 * PENGAJUAN & PERSETUJUAN — cuti, lembur, tukar dinas.
 * Atasan melihat pengajuan bawahannya; petugas SDM melihat semua.
 * Server menentukan siapa yang berhak menyetujui (rantai atasan / izin sdm.setujui).
 */
import { useState } from "react";
import { Plus } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { errorMessage } from "@/lib/api";
import { jam, rupiah, tanggalSingkat } from "@/lib/format";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Select } from "@/components/ui/input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { useSdmGet, useSdmList, useSdmMutation, type Cuti, type Lembur } from "./api";
import { STATUS_PENGAJUAN } from "./labels";
import { CutiForm, LemburForm } from "./pengajuan-forms";

type Tukar = { id: number; tanggal: string; shift_kode: string; shift_nama: string; pemohon_nama: string; pengganti_nama: string; alasan: string; status: string; disetujui_nama: string | null };

function Aksi({ base, id, status }: { base: string; id: number; status: string }) {
  const m = useSdmMutation();
  const confirm = useConfirm();
  if (status !== "DIAJUKAN") return null;
  return (
    <div className="flex gap-1">
      <Button size="xs" variant="success" loading={m.isPending} onClick={() => !m.isPending && m.mutate({ method: "post", path: `${base}/${id}/setujui`, pesan: "Disetujui" })}>Setujui</Button>
      <Button
        size="xs"
        variant="danger-ghost"
        disabled={m.isPending}
        onClick={async () => {
          const r = await confirm({ title: "Tolak pengajuan?", tone: "danger", reason: true, reasonLabel: "Alasan penolakan" });
          if (r && r !== true) m.mutate({ method: "post", path: `${base}/${id}/tolak`, body: { catatan: r.reason }, pesan: "Ditolak" });
        }}
      >
        Tolak
      </Button>
    </div>
  );
}

export function PengajuanPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "cuti", status: "DIAJUKAN", page: "1" });
  const [cutiOpen, setCutiOpen] = useState(false);
  const [lemburOpen, setLemburOpen] = useState(false);
  const q = { status: s.status || undefined, page: Number(s.page) };
  const cuti = useSdmList<Cuti>(s.tab === "cuti" ? "/sdm/cuti" : null, q);
  const lembur = useSdmList<Lembur>(s.tab === "lembur" ? "/sdm/lembur" : null, q);
  const tukar = useSdmGet<Tukar[]>(s.tab === "tukar" ? "/sdm/jadwal/tukar" : null, { status: s.status || undefined });

  return (
    <>
      <PageHeader
        title="Cuti, Lembur & Tukar Dinas"
        description="Persetujuan berjenjang mengikuti atasan langsung. Pemohon tidak dapat menyetujui pengajuannya sendiri."
        actions={can("sdm.kelola") && (<><Button variant="outline" icon={<Plus />} onClick={() => setLemburOpen(true)}>Lembur</Button><Button icon={<Plus />} onClick={() => setCutiOpen(true)}>Cuti</Button></>)}
      />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab, page: "1" })}
        items={[
          { value: "cuti", label: "Cuti & izin" },
          { value: "lembur", label: "Lembur" },
          { value: "tukar", label: "Tukar dinas" },
        ]}
      >
        <div className="mt-4 flex justify-end">
          <Select className="w-full sm:w-56" aria-label="Status" value={s.status} onChange={(e) => setS({ status: e.target.value, page: "1" })} options={[{ value: "", label: "Semua status" }, ...Object.entries(STATUS_PENGAJUAN).map(([value, v]) => ({ value, label: v.label }))]} />
        </div>
        <TabPanel value="cuti">
          <Card padded={false}>
            <DataTable
              rows={cuti.data?.data}
              loading={cuti.isLoading}
              error={cuti.error ? errorMessage(cuti.error) : null}
              rowKey={(c) => c.id}
              empty={<EmptyState title="Tidak ada pengajuan cuti" />}
              columns={[
                { key: "pegawai", header: "Pegawai", cell: (c) => <div><p className="font-semibold">{c.pegawai_nama}</p><p className="text-xs text-muted">{c.unit_nama ?? c.nip}</p></div> },
                { key: "jenis", header: "Jenis", cell: (c) => c.jenis_nama },
                { key: "tgl", header: "Tanggal", cell: (c) => <span>{tanggalSingkat(c.tanggal_mulai)}{c.tanggal_selesai !== c.tanggal_mulai ? ` – ${tanggalSingkat(c.tanggal_selesai)}` : ""} <Badge className="ml-1">{Number(c.jumlah_hari)} hr</Badge></span> },
                { key: "alasan", header: "Alasan", cell: (c) => <span className="line-clamp-2 text-muted">{c.alasan}{c.pengganti_nama ? ` · pengganti: ${c.pengganti_nama}` : ""}</span>, hideOnMobile: true },
                { key: "status", header: "Status", cell: (c) => <div><StatusBadge status={c.status} map={STATUS_PENGAJUAN} />{c.disetujui_nama && <p className="mt-0.5 text-[11px] text-subtle">oleh {c.disetujui_nama}</p>}</div> },
                { key: "aksi", header: "", cell: (c) => <Aksi base="/sdm/cuti" id={c.id} status={c.status} /> },
              ]}
            />
            <Pagination meta={cuti.data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border" />
          </Card>
        </TabPanel>
        <TabPanel value="lembur">
          <Card padded={false}>
            <DataTable
              rows={lembur.data?.data}
              loading={lembur.isLoading}
              error={lembur.error ? errorMessage(lembur.error) : null}
              rowKey={(l) => l.id}
              empty={<EmptyState title="Tidak ada pengajuan lembur" />}
              columns={[
                { key: "pegawai", header: "Pegawai", cell: (l) => <div><p className="font-semibold">{l.pegawai_nama}</p><p className="text-xs text-muted">{l.unit_nama ?? l.nip}</p></div> },
                { key: "tgl", header: "Waktu", cell: (l) => <span className="tabular">{tanggalSingkat(l.tanggal)} · {jam(l.jam_mulai)}–{jam(l.jam_selesai)}</span> },
                { key: "durasi", header: "Durasi", cell: (l) => <span>{Math.round(l.durasi_menit / 6) / 10} jam <Badge tone={l.jenis_hari === "LIBUR" ? "accent" : "neutral"}>{l.jenis_hari === "LIBUR" ? "hari libur" : "hari kerja"}</Badge></span> },
                { key: "alasan", header: "Uraian", cell: (l) => <span className="line-clamp-2 text-muted">{l.alasan}</span>, hideOnMobile: true },
                { key: "upah", header: "Upah", align: "right", cell: (l) => (l.upah != null ? <span className="tabular">{rupiah(l.upah)}</span> : "-") },
                { key: "status", header: "Status", cell: (l) => <div><StatusBadge status={l.status} map={STATUS_PENGAJUAN} />{l.periode_id ? (l.periode_status === "DIKUNCI" ? <p className="mt-0.5 text-[11px] text-success">sudah dibayar</p> : <p className="mt-0.5 text-[11px] text-info">masuk gaji {l.periode_bulan}/{l.periode_tahun}</p>) : null}</div> },
                { key: "aksi", header: "", cell: (l) => <Aksi base="/sdm/lembur" id={l.id} status={l.status} /> },
              ]}
            />
            <Pagination meta={lembur.data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border" />
          </Card>
        </TabPanel>
        <TabPanel value="tukar">
          <Card padded={false}>
            <DataTable
              rows={tukar.data}
              loading={tukar.isLoading}
              error={tukar.error ? errorMessage(tukar.error) : null}
              rowKey={(t) => t.id}
              empty={<EmptyState title="Tidak ada permintaan tukar dinas" />}
              columns={[
                { key: "tgl", header: "Jadwal", cell: (t) => <span>{tanggalSingkat(t.tanggal)} · <b>{t.shift_kode}</b> {t.shift_nama}</span> },
                { key: "pemohon", header: "Pemohon → Pengganti", cell: (t) => <span><b>{t.pemohon_nama}</b> → {t.pengganti_nama}</span> },
                { key: "alasan", header: "Alasan", cell: (t) => <span className="text-muted">{t.alasan}</span>, hideOnMobile: true },
                { key: "status", header: "Status", cell: (t) => <StatusBadge status={t.status} map={STATUS_PENGAJUAN} /> },
                { key: "aksi", header: "", cell: (t) => <Aksi base="/sdm/jadwal/tukar" id={t.id} status={t.status} /> },
              ]}
            />
          </Card>
        </TabPanel>
      </Tabs>
      <CutiForm open={cutiOpen} onOpenChange={setCutiOpen} />
      <LemburForm open={lemburOpen} onOpenChange={setLemburOpen} />
    </>
  );
}
