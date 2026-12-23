"use client";

/**
 * DAFTAR JURNAL + DETAIL — semua jurnal (manual & otomatis) dengan filter.
 * Jurnal POSTED tidak bisa diubah; koreksi dengan "Batalkan" (membuat jurnal pembalik).
 */
import { useState } from "react";
import { toast } from "sonner";
import { Ban, Check, Pencil, Plus, Printer, Send, Trash2, X } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalSingkat, tanggalJam } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { Card, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Drawer } from "@/components/ui/modal";
import { Spinner, Alert } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { useAkt, useAktAction, useAktList, useAktMutation, type JurnalDetail, type JurnalRow } from "./api";
import { ExportPrint, LABEL_SUMBER, PeriodeFilter, presetPeriode, Rp, StatusJurnalBadge } from "./components";
import { JurnalForm } from "./jurnal-form";
import { LampiranPanel } from "@/components/media/lampiran-panel";
import { tampilkanPeringatanAnggaran } from "@/features/anggaran/peringatan-anggaran";

export function JurnalDetailDrawer({ id, onOpenChange, onEdit }: { id: number | null; onOpenChange: (o: boolean) => void; onEdit?: (j: JurnalDetail) => void }) {
  const { user, can } = useAuth();
  const confirm = useConfirm();
  const { data: j, isLoading } = useAkt<JurnalDetail>(`/jurnal/${id}`, undefined, { enabled: Boolean(id) });
  const aksi = useAktAction<JurnalDetail>();
  // Path dari argumen (bukan closure `id`): drawer ditutup lebih dulu sehingga `id` sudah null saat mutasi berjalan.
  const hapus = useAktMutation<number>("delete", (jid) => `/jurnal/${jid}`);

  const run = async (path: string, body: unknown, pesan: string) => {
    try {
      const r = await aksi.mutateAsync({ path, body });
      toast.success(pesan);
      tampilkanPeringatanAnggaran(r);
    } catch (e) {
      toastGagal(e);
    }
  };
  const milikSendiri = j?.dibuat_oleh === user?.id;

  return (
    <Drawer open={Boolean(id)} onOpenChange={onOpenChange} width="max-w-3xl" title={j ? `Jurnal ${j.no_jurnal}` : "Jurnal"} description={j?.keterangan}
      footer={
        j && (
          <div className="flex w-full flex-wrap justify-end gap-2">
            <Button variant="ghost" size="sm" icon={<Printer />} onClick={() => window.open(`/cetak/voucher-jurnal/${j.id}`, "_blank", "noopener")}>Cetak voucher</Button>
            {["MANUAL", "IMPOR_ACCURATE"].includes(j.sumber) && milikSendiri && ["DRAFT", "DITOLAK"].includes(j.status) && (
              <>
                <Button variant="danger-ghost" size="sm" icon={<Trash2 />} disabled={j.status !== "DRAFT"} onClick={async () => {
                  if (!(await confirm({ title: "Hapus draf jurnal?", tone: "danger" }))) return;
                  // Tutup drawer dulu: invalidasi cache setelah hapus tidak boleh memuat ulang detail jurnal yang sudah tidak ada (404).
                  onOpenChange(false);
                  try { await hapus.mutateAsync(j.id); toast.success("Draf dihapus"); } catch (e) { toastGagal(e); }
                }}>Hapus</Button>
                <Button variant="outline" size="sm" icon={<Pencil />} onClick={() => onEdit?.(j)}>Ubah</Button>
                <Button size="sm" icon={<Send />} onClick={() => run(`/jurnal/${j.id}/ajukan`, {}, "Jurnal diajukan")}>Ajukan</Button>
              </>
            )}
            {j.status === "DIAJUKAN" && can("akuntansi.setujui") && !milikSendiri && (
              <>
                <Button variant="danger-ghost" size="sm" icon={<X />} onClick={async () => {
                  const r = await confirm({ title: "Tolak jurnal?", reason: true, reasonLabel: "Alasan penolakan", tone: "danger", confirmText: "Tolak" });
                  if (r && typeof r === "object") run(`/jurnal/${j.id}/tolak`, { catatan: r.reason }, "Jurnal ditolak");
                }}>Tolak</Button>
                <Button size="sm" variant="success" icon={<Check />} onClick={() => run(`/jurnal/${j.id}/setujui`, {}, "Jurnal disetujui & diposting")}>Setujui & posting</Button>
              </>
            )}
            {j.status === "POSTED" && can("akuntansi.setujui") && j.jenis !== "PENUTUP" && (
              <Button variant="danger-ghost" size="sm" icon={<Ban />} onClick={async () => {
                const r = await confirm({ title: "Batalkan jurnal?", description: "Jurnal tidak dihapus — sistem membuat jurnal pembalik bertanggal hari ini.", reason: true, tone: "danger", confirmText: "Batalkan" });
                if (r && typeof r === "object") run(`/jurnal/${j.id}/batal`, { alasan: r.reason }, "Jurnal dibalik");
              }}>Batalkan (balik)</Button>
            )}
          </div>
        )
      }
    >
      {isLoading || !j ? (
        <Spinner />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusJurnalBadge status={j.status} />
            <span className="text-sm text-muted">{LABEL_SUMBER[j.sumber] ?? j.sumber}</span>
          </div>
          {j.status === "DITOLAK" && j.catatan_review && <Alert tone="danger" title="Ditolak">{j.catatan_review}</Alert>}
          {j.balik_tanggal && (
            <Alert tone={j.balik_no ? "success" : "info"} title="Balik otomatis">
              {j.balik_no
                ? `Dibalik otomatis oleh ${j.balik_no} tanggal ${tanggalSingkat(j.balik_tanggal)}${j.balik_status === "DIBATALKAN" ? " (jurnal balik dibatalkan)" : ""}.`
                : `Akan dibalik otomatis tanggal ${tanggalSingkat(j.balik_tanggal)}${j.status === "POSTED" ? "" : " setelah jurnal disetujui"}.`}
            </Alert>
          )}
          {j.dibalik_dari_no && <Alert tone="info">Jurnal balik otomatis dari {j.dibalik_dari_no}.</Alert>}
          {j.status === "DIBATALKAN" && <Alert tone="info" title="Jurnal ini telah dibalik">{j.alasan_batal} {j.dibatalkan_nama ? `— ${j.dibatalkan_nama}` : ""}</Alert>}
          <DescList cols={3} items={[
            { label: "Tanggal", value: tanggalSingkat(j.tanggal) },
            { label: "Jenis", value: j.jenis },
            { label: "Total", value: <Rp v={j.total} bold /> },
            { label: "Dibuat oleh", value: j.dibuat_nama ?? "Sistem (otomatis)" },
            { label: "Disetujui", value: j.disetujui_nama ?? "-" },
            { label: "Referensi", value: j.asal_no ? `Pembalik dari ${j.asal_no}` : j.ref_tipe ? `${j.ref_tipe} #${j.ref_id}` : "-" },
          ]} />
          <table className="w-full text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted">
              <tr><th className="py-2 text-left">Akun</th><th className="text-left">Unit / penjamin</th><th className="text-right">Debit</th><th className="text-right">Kredit</th></tr>
            </thead>
            <tbody>
              {j.baris.map((b) => (
                <tr key={b.id} className="border-b border-border/60 align-top">
                  <td className={b.kredit > 0 ? "py-2 pl-6" : "py-2"}>
                    <span className="tabular mr-2 text-xs text-subtle">{b.akun_kode}</span>{b.akun_nama}
                    {b.keterangan && <p className="text-xs text-muted">{b.keterangan}</p>}
                  </td>
                  <td className="py-2 text-xs text-muted">{[b.unit_nama, b.penjamin_nama].filter(Boolean).join(" · ") || "-"}</td>
                  <td className="py-2 text-right">{b.debit ? <Rp v={b.debit} /> : ""}</td>
                  <td className="py-2 text-right">{b.kredit ? <Rp v={b.kredit} /> : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {/* Bukti transaksi (nota, faktur, kuitansi) — diperiksa penyetuju sebelum posting.
              Bukti jurnal yang sudah diposting/dibalik tidak boleh dihapus (jejak audit). */}
          <LampiranPanel
            entitas="jurnal"
            entitasId={j.id}
            title="Bukti transaksi"
            canUpload={can("akuntansi.jurnal") && j.status !== "DIBATALKAN"}
            canDelete={can("akuntansi.jurnal") && ["DRAFT", "DITOLAK"].includes(j.status)}
            jenisOptions={["Nota / kuitansi", "Faktur", "Bukti transfer", "Memo internal", "Lainnya"]}
          />
        </div>
      )}
    </Drawer>
  );
}

export function JurnalPage() {
  const { can } = useAuth();
  const awal = presetPeriode("bulan");
  const [s, setS] = useUrlState({ dari: awal.dari, sampai: awal.sampai, status: "", sumber: "", q: "", page: "1" });
  const { data, isLoading, error, refetch } = useAktList<JurnalRow>("/jurnal", { dari: s.dari, sampai: s.sampai, status: s.status, sumber: s.sumber, q: s.q, page: s.page, limit: 30 });
  const [detail, setDetail] = useState<number | null>(null);
  const [form, setForm] = useState<{ open: boolean; jurnal?: JurnalDetail | null }>({ open: false });

  const columns: Column<JurnalRow>[] = [
    { key: "tanggal", header: "Tanggal", cell: (r) => tanggalSingkat(r.tanggal), className: "whitespace-nowrap" },
    { key: "no", header: "No. jurnal", cell: (r) => <span className="tabular font-semibold">{r.no_jurnal}</span> },
    { key: "ket", header: "Keterangan", cell: (r) => <div className="max-w-md"><p className="line-clamp-1">{r.keterangan}</p><p className="text-xs text-muted">{LABEL_SUMBER[r.sumber] ?? r.sumber}</p></div> },
    { key: "total", header: "Total", align: "right", cell: (r) => <Rp v={r.total} bold /> },
    { key: "status", header: "Status", cell: (r) => <StatusJurnalBadge status={r.status} /> },
    { key: "oleh", header: "Dibuat", hideOnMobile: true, cell: (r) => <span className="text-xs text-muted">{r.dibuat_nama ?? "Sistem"}</span> },
  ];

  return (
    <>
      <PageHeader
        title="Jurnal"
        description="Jurnal otomatis dari pelayanan & kasir, serta jurnal manual yang disetujui berjenjang."
        actions={
          <>
            <ExportPrint filename={`jurnal-${s.dari}-${s.sampai}`} disabled={!data?.data.length} sheets={() => [{ name: "Jurnal", title: "Daftar Jurnal", subtitle: `${s.dari} s.d. ${s.sampai}`, columns: [{ header: "Tanggal", key: "tanggal", format: "date" }, { header: "No. Jurnal", key: "no_jurnal" }, { header: "Keterangan", key: "keterangan", width: 50 }, { header: "Sumber", key: "sumber" }, { header: "Status", key: "status" }, { header: "Total", key: "total", format: "rupiah" }], rows: data?.data ?? [] }]} />
            {can("akuntansi.jurnal") && <Button icon={<Plus />} onClick={() => setForm({ open: true, jurnal: null })}>Jurnal baru</Button>}
          </>
        }
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <PeriodeFilter dari={s.dari} sampai={s.sampai} onChange={(v) => setS({ ...v, page: "1" })} />
          <Select className="w-44" value={s.status} onChange={(e) => setS({ status: e.target.value, page: "1" })} options={[{ value: "", label: "Semua status" }, { value: "DRAFT", label: "Draf" }, { value: "DIAJUKAN", label: "Menunggu" }, { value: "POSTED", label: "Diposting" }, { value: "DITOLAK", label: "Ditolak" }, { value: "DIBATALKAN", label: "Dibalik" }]} />
          <Select className="w-48" value={s.sumber} onChange={(e) => setS({ sumber: e.target.value, page: "1" })} options={[{ value: "", label: "Semua sumber" }, ...Object.entries(LABEL_SUMBER).map(([value, label]) => ({ value, label }))]} />
          <SearchInput value={s.q} onChange={(q) => setS({ q, page: "1" })} placeholder="No. jurnal / keterangan" />
        </div>
        <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} onRowClick={(r) => setDetail(r.id)} />
        <Pagination meta={data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border" />
      </Card>
      <JurnalDetailDrawer id={detail} onOpenChange={(o) => !o && setDetail(null)} onEdit={(j) => { setDetail(null); setForm({ open: true, jurnal: j }); }} />
      <JurnalForm open={form.open} onOpenChange={(o) => setForm((f) => ({ ...f, open: o }))} jurnal={form.jurnal} />
    </>
  );
}

/** Kotak masuk persetujuan jurnal (pemisahan tugas: tidak menampilkan jurnal milik sendiri). */
export function PersetujuanPage() {
  const { data, isLoading, error, refetch } = useAkt<(JurnalRow & { diajukan_at: string })[]>("/jurnal/persetujuan");
  const [detail, setDetail] = useState<number | null>(null);
  return (
    <>
      <PageHeader title="Persetujuan Jurnal" description="Jurnal manual yang diajukan bawahan / staf keuangan. Periksa baris & bukti sebelum menyetujui." />
      <Card padded={false}>
        <DataTable
          rows={data}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          rowKey={(r) => r.id}
          onRowClick={(r) => setDetail(r.id)}
          columns={[
            { key: "tgl", header: "Tanggal", cell: (r) => tanggalSingkat(r.tanggal) },
            { key: "no", header: "No. jurnal", cell: (r) => <b className="tabular">{r.no_jurnal}</b> },
            { key: "ket", header: "Keterangan", cell: (r) => r.keterangan },
            { key: "oleh", header: "Diajukan oleh", cell: (r) => <span className="text-muted">{r.dibuat_nama} · {tanggalJam(r.diajukan_at)}</span> },
            { key: "total", header: "Total", align: "right", cell: (r) => <Rp v={r.total} bold /> },
          ]}
          empty={<p className="py-10 text-center text-sm text-muted">Tidak ada jurnal yang menunggu persetujuan Anda. 🎉</p>}
        />
      </Card>
      <JurnalDetailDrawer id={detail} onOpenChange={(o) => !o && setDetail(null)} />
    </>
  );
}
