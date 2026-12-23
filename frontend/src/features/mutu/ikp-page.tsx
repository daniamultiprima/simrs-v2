"use client";

/**
 * INSIDEN KESELAMATAN PASIEN — daftar, verifikasi, investigasi (sederhana / RCA), tindak lanjut.
 * Pengguna tanpa izin kelola hanya melihat laporannya sendiri.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Plus } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { exportExcel } from "@/lib/export-excel";
import { PageHeader, Card, DescList, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { DataTable } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { EmptyState, Spinner } from "@/components/ui/feedback";
import { GRADING_CLS, JENIS_IKP, useMutuMutation, type Ikp } from "./api";
import { LaporInsidenForm } from "./lapor-insiden-form";

const STATUS: Record<Ikp["status"], { label: string; tone: "neutral" | "info" | "warning" | "success" | "danger" }> = {
  DILAPORKAN: { label: "Dilaporkan", tone: "warning" },
  DIVERIFIKASI: { label: "Diverifikasi", tone: "info" },
  INVESTIGASI: { label: "Investigasi", tone: "info" },
  SELESAI: { label: "Selesai", tone: "success" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
};
const TULANG = ["manusia", "metode", "alat", "lingkungan", "material", "manajemen"] as const;

function DetailIkp({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { can } = useAuth();
  const { data: i, isLoading } = useQuery({ queryKey: ["mutu", "ikp", id], queryFn: () => api.get<Ikp>(`/mutu/ikp/${id}`), enabled: Boolean(id) });
  const [f, setF] = useState({ tindak_lanjut: "", rekomendasi: "", akar: "", mengapa: ["", "", "", "", ""], tulang: {} as Record<string, string> });
  // Isi form investigasi dari data laporan saat laporan (lain) selesai dimuat.
  const [prevId, setPrevId] = useState<number | null>(null);
  if (i && i.id !== prevId) {
    setPrevId(i.id);
    setF({ tindak_lanjut: i.tindak_lanjut ?? "", rekomendasi: i.rekomendasi ?? "", akar: i.rca?.akar_masalah ?? "", mengapa: [...(i.rca?.lima_mengapa ?? []), "", "", "", "", ""].slice(0, 5), tulang: i.rca?.tulang_ikan ?? {} });
  }
  const simpan = useMutuMutation(() => api.patch<Ikp>(`/mutu/ikp/${id}`, { tindak_lanjut: f.tindak_lanjut || null, rekomendasi: f.rekomendasi || null, rca: { lima_mengapa: f.mengapa.filter(Boolean), tulang_ikan: Object.fromEntries(Object.entries(f.tulang).filter(([, v]) => v)), akar_masalah: f.akar || undefined } }));
  const status = useMutuMutation((s: string) => api.post<Ikp>(`/mutu/ikp/${id}/status`, { status: s }));
  const kelola = can("ikp.kelola") && i && !["SELESAI", "DITOLAK"].includes(i.status);
  const aksi: Record<string, string[]> = { DILAPORKAN: ["DIVERIFIKASI", "DITOLAK"], DIVERIFIKASI: ["INVESTIGASI", "SELESAI"], INVESTIGASI: ["SELESAI"] };
  // Menutup laporan memeriksa tindak lanjut & RCA yang TERSIMPAN — simpan isian form dulu
  // agar petugas tidak ditolak "tindak lanjut wajib diisi" padahal sudah mengetiknya.
  const ubah = async (s: string) => {
    try {
      if (s === "SELESAI") await simpan.mutateAsync(undefined);
      await status.mutateAsync(s);
      toast.success("Status diperbarui");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Drawer
      open={Boolean(id)}
      onOpenChange={(o) => !o && onClose()}
      width="max-w-3xl"
      title={i?.no_laporan ?? "Insiden"}
      description={i ? JENIS_IKP[i.jenis] : undefined}
      footer={
        kelola && (
          <div className="flex w-full justify-between gap-2">
            <Button variant="outline" loading={simpan.isPending} onClick={() => simpan.mutateAsync(undefined).then(() => toast.success("Investigasi disimpan")).catch((e) => toastGagal(e))}>
              Simpan investigasi
            </Button>
            <div className="flex gap-2">
              {(aksi[i!.status] ?? []).map((s) => (
                <Button key={s} variant={s === "DITOLAK" ? "danger-ghost" : "primary"} loading={status.isPending && status.variables === s} onClick={() => ubah(s)}>
                  {s === "DIVERIFIKASI" ? "Verifikasi" : s === "INVESTIGASI" ? "Mulai investigasi" : s === "SELESAI" ? "Tutup laporan" : "Tolak"}
                </Button>
              ))}
            </div>
          </div>
        )
      }
    >
      {isLoading || !i ? (
        <Spinner />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap gap-2">
            <span className={`rounded-lg px-3 py-1 text-sm font-bold ${GRADING_CLS[i.grading]}`}>{i.grading} — {i.tindak_saran.label}</span>
            <Badge tone={STATUS[i.status].tone} dot>{STATUS[i.status].label}</Badge>
            {i.jenis_investigasi && <Badge>{i.jenis_investigasi === "RCA" ? "RCA" : "Investigasi sederhana"}{i.tenggat_investigasi ? ` · tenggat ${tanggal(i.tenggat_investigasi)}` : ""}</Badge>}
          </div>
          <DescList
            items={[
              { label: "Waktu kejadian", value: tanggalJam(i.tanggal_insiden) },
              { label: "Lokasi", value: i.unit_nama },
              { label: "Kategori", value: i.kategori },
              { label: "Pasien", value: i.pasien_nama ? `${i.pasien_nama} (RM ${i.no_rm})` : "-" },
              { label: "Pelapor", value: i.pelapor_nama },
              { label: "Dampak × probabilitas", value: `${i.dampak} × ${i.probabilitas}` },
              { label: "Verifikator", value: i.verifikator_nama },
              { label: "Dilaporkan", value: tanggalJam(i.created_at) },
            ]}
          />
          <div>
            <p className="mb-1 text-sm font-bold">Kronologi</p>
            <p className="whitespace-pre-wrap rounded-xl bg-surface-2 p-3 text-sm">{i.kronologi}</p>
          </div>
          {i.tindakan_segera && (
            <div>
              <p className="mb-1 text-sm font-bold">Tindakan segera</p>
              <p className="whitespace-pre-wrap text-sm">{i.tindakan_segera}</p>
              {i.tindakan_oleh && <p className="mt-1 text-xs text-muted">Dilakukan oleh: {i.tindakan_oleh.replace(/_/g, " ").toLowerCase()}</p>}
            </div>
          )}
          {(can("ikp.kelola") || i.rca) && (
            <div className="space-y-3 rounded-2xl border border-border p-4">
              <p className="font-bold">{i.grading === "KUNING" || i.grading === "MERAH" ? "Root Cause Analysis (wajib)" : "Investigasi"}</p>
              <Field label="5 Mengapa (why–why)">
                <div className="space-y-1.5">
                  {f.mengapa.map((m, idx) => (
                    <Input key={idx} disabled={!kelola} value={m} onChange={(e) => setF((p) => ({ ...p, mengapa: p.mengapa.map((x, j) => (j === idx ? e.target.value : x)) }))} placeholder={`Mengapa ${idx + 1}?`} />
                  ))}
                </div>
              </Field>
              <Field label="Diagram tulang ikan (faktor penyebab)">
                <FormGrid cols={3}>
                  {TULANG.map((t) => (
                    <Textarea key={t} disabled={!kelola} rows={2} value={f.tulang[t] ?? ""} onChange={(e) => setF((p) => ({ ...p, tulang: { ...p.tulang, [t]: e.target.value } }))} placeholder={t[0].toUpperCase() + t.slice(1)} />
                  ))}
                </FormGrid>
              </Field>
              <Field label="Akar masalah">
                <Textarea disabled={!kelola} rows={2} value={f.akar} onChange={(e) => setF((p) => ({ ...p, akar: e.target.value }))} />
              </Field>
              <Field label="Tindak lanjut" required>
                <Textarea disabled={!kelola} rows={3} value={f.tindak_lanjut} onChange={(e) => setF((p) => ({ ...p, tindak_lanjut: e.target.value }))} />
              </Field>
              <Field label="Rekomendasi">
                <Textarea disabled={!kelola} rows={2} value={f.rekomendasi} onChange={(e) => setF((p) => ({ ...p, rekomendasi: e.target.value }))} />
              </Field>
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}

export function IkpPage() {
  const { can } = useAuth();
  const awal = `${toInputDate().slice(0, 4)}-01-01`;
  const [fl, setFl] = useState({ dari: awal, sampai: toInputDate(), status: "", grading: "", jenis: "" });
  const [detail, setDetail] = useState<number | null>(null);
  const [lapor, setLapor] = useState(false);
  const list = useQuery({ queryKey: ["mutu", "ikp", "list", fl], queryFn: () => api.get<Ikp[]>("/mutu/ikp", { ...fl, status: fl.status || undefined, grading: fl.grading || undefined, jenis: fl.jenis || undefined }) });
  const n = (fn: (i: Ikp) => boolean) => list.data?.filter(fn).length ?? 0;

  const unduh = () =>
    exportExcel({
      filename: `insiden-keselamatan-pasien-${fl.dari}-${fl.sampai}`,
      sheets: [
        {
          name: "IKP",
          title: `Rekap Insiden Keselamatan Pasien ${fl.dari} s.d. ${fl.sampai}`,
          columns: [
            { header: "No. laporan", key: "no_laporan", width: 18 },
            { header: "Waktu", key: "tanggal_insiden", width: 18, format: "date" },
            { header: "Jenis", key: "jenis", width: 10 },
            { header: "Kategori", key: "kategori", width: 20 },
            { header: "Lokasi", key: "unit_nama", width: 24 },
            { header: "Grading", key: "grading", width: 10 },
            { header: "Status", key: "status_label", width: 14 },
            { header: "Kronologi", key: "kronologi", width: 60 },
            { header: "Tindak lanjut", key: "tindak_lanjut", width: 50 },
          ],
          // Laporan eksternal tidak memuat identitas pasien maupun pelapor.
          rows: (list.data ?? []).map(({ no_laporan, tanggal_insiden, jenis, kategori, unit_nama, grading, status, kronologi, tindak_lanjut }) => ({ no_laporan, tanggal_insiden, jenis, kategori, unit_nama, grading, status_label: STATUS[status]?.label ?? status, kronologi, tindak_lanjut })),
        },
      ],
    }).catch((e) => toast.error(errorMessage(e)));

  return (
    <>
      <PageHeader
        title="Insiden Keselamatan Pasien"
        description={can("ikp.kelola") ? "Verifikasi, investigasi & tindak lanjut seluruh laporan insiden." : "Laporan insiden yang Anda kirim."}
        actions={
          <>
            {can("ikp.kelola") && <Button variant="outline" icon={<Download />} onClick={unduh} disabled={!list.data?.length}>Ekspor (tanpa identitas)</Button>}
            <Button icon={<Plus />} onClick={() => setLapor(true)}>Lapor insiden</Button>
          </>
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Total laporan" value={list.data?.length ?? 0} />
        <StatCard label="Perlu verifikasi" value={n((i) => i.status === "DILAPORKAN")} tone="warning" />
        <StatCard label="Kuning / merah" value={n((i) => i.grading === "KUNING" || i.grading === "MERAH")} tone="danger" />
        <StatCard label="Selesai" value={n((i) => i.status === "SELESAI")} tone="success" />
      </div>
      <Card padded={false}>
        <div className="flex flex-wrap gap-3 border-b border-border p-4">
          <Input type="date" value={fl.dari} onChange={(e) => setFl((p) => ({ ...p, dari: e.target.value }))} className="w-40" />
          <Input type="date" value={fl.sampai} onChange={(e) => setFl((p) => ({ ...p, sampai: e.target.value }))} className="w-40" />
          <Select value={fl.jenis} onChange={(e) => setFl((p) => ({ ...p, jenis: e.target.value }))} className="w-40" options={[{ value: "", label: "Semua jenis" }, ...Object.keys(JENIS_IKP).map((k) => ({ value: k, label: k }))]} />
          <Select value={fl.grading} onChange={(e) => setFl((p) => ({ ...p, grading: e.target.value }))} className="w-40" options={[{ value: "", label: "Semua grading" }, ...["BIRU", "HIJAU", "KUNING", "MERAH"].map((g) => ({ value: g, label: g }))]} />
          <Select value={fl.status} onChange={(e) => setFl((p) => ({ ...p, status: e.target.value }))} className="w-44" options={[{ value: "", label: "Semua status" }, ...Object.entries(STATUS).map(([v, s]) => ({ value: v, label: s.label }))]} />
        </div>
        <DataTable<Ikp>
          rows={list.data}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={() => list.refetch()}
          rowKey={(i) => i.id}
          onRowClick={(i) => setDetail(i.id)}
          empty={<EmptyState title="Belum ada laporan insiden" />}
          columns={[
            { key: "no", header: "No. laporan", className: "font-semibold whitespace-nowrap", cell: (i) => i.no_laporan },
            { key: "waktu", header: "Waktu", cell: (i) => tanggalJam(i.tanggal_insiden), className: "whitespace-nowrap" },
            { key: "jenis", header: "Jenis", cell: (i) => <Badge>{i.jenis}</Badge> },
            { key: "kronologi", header: "Kronologi", cell: (i) => <span className="line-clamp-2 text-muted">{i.kronologi}</span> },
            { key: "unit", header: "Lokasi", cell: (i) => i.unit_nama, hideOnMobile: true },
            { key: "grading", header: "Grading", cell: (i) => <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${GRADING_CLS[i.grading]}`}>{i.grading}</span> },
            { key: "status", header: "Status", cell: (i) => <Badge tone={STATUS[i.status].tone} dot>{STATUS[i.status].label}</Badge> },
          ]}
        />
      </Card>
      <DetailIkp id={detail} onClose={() => setDetail(null)} />
      <Modal open={lapor} onOpenChange={setLapor} size="xl" title="Lapor insiden" dismissable={false}>
        <LaporInsidenForm onSaved={() => setLapor(false)} />
      </Modal>
    </>
  );
}
