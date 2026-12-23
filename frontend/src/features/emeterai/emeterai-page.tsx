"use client";

/**
 * e-METERAI (N3-08, UU 10/2020 Ps. 3 ayat 2 huruf g): kuitansi & invoice penjamin bernominal > ambang
 * (bawaan Rp5 juta) wajib bermeterai. Bila integrasi distributor resmi Peruri aktif → "Bubuhkan";
 * tanpa integrasi → dokumen tetap ditandai PERLU (peringatan) dan dapat dibubuhkan di portal distributor
 * lalu dicatat manual (nomor seri + PDF). Biaya bea meterai dijurnal otomatis.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Ban, Download, FileCheck2, Settings, Stamp, Upload } from "lucide-react";
import { useMutation, useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { api, errorMessage } from "@/lib/api";
import { downloadFromApi } from "@/lib/download";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggalJam, tanggalSingkat } from "@/lib/format";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, type Tone } from "@/components/ui/badge";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { UangInput } from "@/components/ui/standar-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Alert, EmptyState } from "@/components/ui/feedback";

type Dok = {
  id: number;
  jenis_dokumen: "KUITANSI" | "INVOICE_PENJAMIN";
  ref_id: number;
  nomor_dokumen: string;
  tanggal_dokumen: string;
  nominal: number;
  status: "PERLU" | "DIPROSES" | "TERBUBUH" | "GAGAL" | "DIBATALKAN";
  cara: "INTEGRASI" | "MANUAL" | null;
  nomor_seri: string | null;
  lampiran_id: number | null;
  biaya: number | null;
  no_jurnal: string | null;
  pesan_galat: string | null;
  catatan: string | null;
  terbubuh_at: string | null;
  diproses_nama: string | null;
};
type Meta = { page: number; limit: number; total: number; totalPages: number; integrasi_aktif: boolean; ringkasan: Record<string, { n: number; biaya: number }> };
type Pengaturan = { ambang: number; tarif: number; kuitansi: boolean; invoice_penjamin: boolean; bukukan_biaya: boolean };

export const STATUS_METERAI: Record<Dok["status"], { label: string; tone: Tone }> = {
  PERLU: { label: "Perlu meterai", tone: "warning" },
  DIPROSES: { label: "Diproses", tone: "info" },
  TERBUBUH: { label: "Bermeterai", tone: "success" },
  GAGAL: { label: "Gagal — ulangi", tone: "danger" },
  DIBATALKAN: { label: "Dibatalkan", tone: "neutral" },
};
const KEY = ["emeterai"] as const;

function useAksi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body, form }: { path: string; body?: unknown; form?: FormData }) => (form ? api.upload<Dok>(path, form) : api.post<Dok>(path, body ?? {})),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

function CatatManual({ dok, onClose }: { dok: Dok | null; onClose: () => void }) {
  const [seri, setSeri] = useState("");
  const [catatan, setCatatan] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  const aksi = useAksi();
  useEffect(() => { setSeri(""); setCatatan(""); setFile(null); setErr({}); }, [dok]);
  return (
    <Modal open={Boolean(dok)} onOpenChange={(o) => !o && onClose()} title={`Catat meterai — ${dok?.nomor_dokumen ?? ""}`} description="Untuk meterai yang dibubuhkan di luar SIMRS (portal distributor resmi / meterai tempel). Unduh PDF asli, bubuhkan, lalu unggah hasilnya."
      onSubmit={async () => {
        if (!/^[A-Za-z0-9._\-/]{6,40}$/.test(seri.trim())) return setErr({ nomor_seri: "Nomor seri 6–40 karakter (huruf, angka, . _ - /)" });
        if (file && file.type !== "application/pdf") return setErr({ file: "Berkas harus PDF" });
        const form = new FormData();
        form.append("nomor_seri", seri.trim());
        if (catatan.trim()) form.append("catatan", catatan.trim());
        if (file) form.append("file", file);
        try {
          await aksi.mutateAsync({ path: `/emeterai/${dok!.id}/manual`, form });
          toast.success("Meterai dicatat & biaya dibukukan");
          onClose();
        } catch (e) { toastGagal(e, { setFields: setErr }); }
      }}
      footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" loading={aksi.isPending}>Simpan</Button></>}>
      <FormGrid cols={1}>
        <Field label="Nomor seri meterai" required error={err.nomor_seri}><Input value={seri} maxLength={40} onChange={(e) => setSeri(e.target.value)} /></Field>
        <Field label="PDF bermeterai (opsional)" error={err.file}><Input type="file" accept="application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
        <Field label="Catatan"><Input value={catatan} maxLength={255} onChange={(e) => setCatatan(e.target.value)} /></Field>
      </FormGrid>
    </Modal>
  );
}

function TidakPerlu({ dok, onClose }: { dok: Dok | null; onClose: () => void }) {
  const [alasan, setAlasan] = useState("");
  const [err, setErr] = useState<string>();
  const aksi = useAksi();
  useEffect(() => { setAlasan(""); setErr(undefined); }, [dok]);
  return (
    <Modal open={Boolean(dok)} onOpenChange={(o) => !o && onClose()} title={`Tandai tidak perlu meterai — ${dok?.nomor_dokumen ?? ""}`}
      footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button variant="danger" loading={aksi.isPending} onClick={async () => {
        if (alasan.trim().length < 3) return setErr("Minimal 3 karakter");
        try {
          await aksi.mutateAsync({ path: `/emeterai/${dok!.id}/batal`, body: { alasan: alasan.trim() } });
          toast.success("Dokumen ditandai tidak perlu meterai");
          onClose();
        } catch (e) { toastGagal(e, { setFields: (f) => setErr(f.alasan) }); }
      }}>Simpan</Button></>}>
      <Field label="Alasan" required error={err}><Input value={alasan} onChange={(e) => setAlasan(e.target.value)} placeholder="Mis. pembayar menolak / meterai dibubuhkan pada dokumen lain" /></Field>
    </Modal>
  );
}

function PengaturanModal({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: [...KEY, "pengaturan"], queryFn: () => api.get<Pengaturan>("/emeterai/pengaturan"), enabled: open });
  const [f, setF] = useState<{ ambang: number | ""; tarif: number | ""; kuitansi: boolean; invoice_penjamin: boolean; bukukan_biaya: boolean } | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = useMutation({ mutationFn: (b: unknown) => api.put("/emeterai/pengaturan", b), onSuccess: () => qc.invalidateQueries({ queryKey: KEY }) });
  useEffect(() => { if (open && data) setF({ ...data }); }, [open, data]);
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Pengaturan e-Meterai" description="UU 10/2020: dokumen penerimaan uang bernominal LEBIH DARI Rp5.000.000 dikenai bea meterai Rp10.000."
      onSubmit={async () => {
        if (!f) return;
        const e: Record<string, string> = {};
        if (f.ambang === "") e.ambang = "Wajib diisi";
        if (f.tarif === "") e.tarif = "Wajib diisi";
        setErr(e);
        if (Object.keys(e).length) return;
        try { await simpan.mutateAsync(f); toast.success("Pengaturan disimpan"); onOpenChange(false); } catch (er) { toastGagal(er, { setFields: setErr }); }
      }}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={simpan.isPending} disabled={!f}>Simpan</Button></>}>
      {f && (
        <FormGrid cols={2}>
          <Field label="Ambang nominal (lebih dari)" error={err.ambang}><UangInput value={f.ambang} onChange={(v) => setF({ ...f, ambang: v })} /></Field>
          <Field label="Tarif bea meterai" error={err.tarif}><UangInput value={f.tarif} onChange={(v) => setF({ ...f, tarif: v })} /></Field>
          <div className="space-y-2 sm:col-span-2">
            <Switch checked={f.kuitansi} onChange={(v) => setF({ ...f, kuitansi: v })} label="Kuitansi kasir" />
            <Switch checked={f.invoice_penjamin} onChange={(v) => setF({ ...f, invoice_penjamin: v })} label="Invoice penjamin" />
            <Switch checked={f.bukukan_biaya} onChange={(v) => setF({ ...f, bukukan_biaya: v })} label="Bukukan biaya meterai sebagai beban RS (Dr Beban Bea Meterai / Cr pemetaan EMETERAI.KREDIT)" />
          </div>
        </FormGrid>
      )}
    </Modal>
  );
}

export function EmeteraiPage() {
  const { can } = useAuth();
  const kelola = can("emeterai.kelola");
  const [s, set] = useUrlState({ status: "BELUM", jenis: "", q: "", page: "1" });
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: [...KEY, "list", s],
    queryFn: ({ signal }) => api.list<Dok>("/emeterai", { status: s.status, jenis: s.jenis, q: s.q, page: s.page, limit: 30 }, signal) as Promise<{ data: Dok[]; meta: Meta }>,
    placeholderData: keepPreviousData,
  });
  const aksi = useAksi();
  const [manual, setManual] = useState<Dok | null>(null);
  const [batal, setBatal] = useState<Dok | null>(null);
  const [atur, setAtur] = useState(false);
  const aktif = data?.meta.integrasi_aktif ?? false;
  const perlu = (data?.meta.ringkasan.PERLU?.n ?? 0) + (data?.meta.ringkasan.GAGAL?.n ?? 0);

  const unduh = async (d: Dok, asli: boolean) => {
    try { await downloadFromApi(`/emeterai/${d.id}/${asli ? "pdf-asli" : "pdf"}`, undefined, `${d.nomor_dokumen}.pdf`); } catch (e) { toast.error(errorMessage(e)); }
  };
  const kolom: Column<Dok>[] = [
    { key: "dok", header: "Dokumen", cell: (d) => <div><p className="tabular font-semibold">{d.nomor_dokumen}</p><p className="text-xs text-muted">{d.jenis_dokumen === "KUITANSI" ? "Kuitansi" : "Invoice penjamin"} · {tanggalSingkat(d.tanggal_dokumen)}</p></div> },
    { key: "nominal", header: "Nominal", align: "right", cell: (d) => <span className="tabular font-semibold">{rupiah(d.nominal)}</span> },
    { key: "status", header: "Status", cell: (d) => <div className="max-w-xs"><Badge tone={STATUS_METERAI[d.status].tone} dot>{STATUS_METERAI[d.status].label}</Badge>{d.nomor_seri && <p className="tabular mt-0.5 text-xs text-muted">Seri {d.nomor_seri}{d.cara === "MANUAL" ? " (manual)" : ""}</p>}{d.pesan_galat && d.status === "GAGAL" && <p className="mt-0.5 text-xs text-danger">{d.pesan_galat}</p>}{d.catatan && <p className="mt-0.5 text-xs text-muted">{d.catatan}</p>}</div> },
    { key: "biaya", header: "Biaya / jurnal", hideOnMobile: true, cell: (d) => (d.biaya != null ? <div className="text-xs"><p className="tabular">{rupiah(d.biaya)}</p><p className="text-muted">{d.no_jurnal ?? "-"}{d.terbubuh_at ? ` · ${tanggalJam(d.terbubuh_at)}` : ""}</p></div> : "-") },
    {
      key: "aksi", header: "", align: "right", cell: (d) => (
        <div className="flex flex-wrap justify-end gap-1">
          {d.status === "TERBUBUH" && d.lampiran_id && <Button size="icon-sm" variant="ghost" aria-label="Unduh PDF bermeterai" onClick={() => unduh(d, false)}><FileCheck2 /></Button>}
          {kelola && ["PERLU", "GAGAL"].includes(d.status) && (
            <>
              <Button size="icon-sm" variant="ghost" aria-label="Unduh PDF asli" onClick={() => unduh(d, true)}><Download /></Button>
              {aktif && (
                <Button size="xs" icon={<Stamp />} loading={aksi.isPending && aksi.variables?.path === `/emeterai/${d.id}/proses`} onClick={async () => {
                  try { const r = await aksi.mutateAsync({ path: `/emeterai/${d.id}/proses` }); toast.success(`Meterai terbubuh — seri ${r.nomor_seri}`); } catch (e) { toastGagal(e); }
                }}>Bubuhkan</Button>
              )}
              <Button size="xs" variant="outline" icon={<Upload />} onClick={() => setManual(d)}>Catat manual</Button>
              <Button size="icon-sm" variant="danger-ghost" aria-label="Tandai tidak perlu" onClick={() => setBatal(d)}><Ban /></Button>
            </>
          )}
        </div>
      ),
    },
  ];
  return (
    <>
      <PageHeader title="e-Meterai" description="Kuitansi & invoice penjamin bernominal di atas ambang wajib bea meterai (UU 10/2020). Penandaan otomatis dari kasir & invoice." actions={can("akuntansi.master") && <Button variant="outline" icon={<Settings />} onClick={() => setAtur(true)}>Pengaturan</Button>} />
      {!aktif && data && (
        <Alert tone="warning" title="Integrasi distributor e-Meterai belum aktif" className="mb-4">
          {perlu > 0 ? `${perlu} dokumen perlu meterai. ` : ""}Bubuhkan meterai lewat portal distributor resmi Peruri (unduh PDF asli), lalu catat nomor seri & unggah PDF bermeterai. Super Admin dapat mengaktifkan integrasi di Konsol Sistem → Integrasi → e-Meterai.
        </Alert>
      )}
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Select aria-label="Status" className="w-44" value={s.status} onChange={(e) => set({ status: e.target.value, page: "1" })} options={[{ value: "BELUM", label: "Belum bermeterai" }, ...Object.entries(STATUS_METERAI).map(([value, v]) => ({ value, label: v.label })), { value: "", label: "Semua" }]} />
          <Select aria-label="Jenis" className="w-44" value={s.jenis} onChange={(e) => set({ jenis: e.target.value, page: "1" })} options={[{ value: "", label: "Semua dokumen" }, { value: "KUITANSI", label: "Kuitansi" }, { value: "INVOICE_PENJAMIN", label: "Invoice penjamin" }]} />
          <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="No. dokumen / seri" />
        </div>
        <DataTable columns={kolom} rows={data?.data} rowKey={(d) => d.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} empty={<EmptyState icon={<Stamp />} title="Tidak ada dokumen" description="Dokumen di atas ambang ditandai otomatis saat kuitansi dibuat / invoice dikirim." />} />
        <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
      </Card>
      <CatatManual dok={manual} onClose={() => setManual(null)} />
      <TidakPerlu dok={batal} onClose={() => setBatal(null)} />
      <PengaturanModal open={atur} onOpenChange={setAtur} />
    </>
  );
}
