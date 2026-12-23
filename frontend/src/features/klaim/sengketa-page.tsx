"use client";

/**
 * PENDING & DISPUTE KLAIM JKN (ANALISIS-GAP-2026-NOV N2-01): worklist kasus dengan kategori alasan,
 * tenggat tanggapan (SLA), jawaban + lampiran bukti, eskalasi TKMKB, riwayat; impor massal hasil
 * verifikasi BPJS (CSV/XLSX) dengan pratinjau.
 */
import { useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, FileUp, Paperclip, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { downloadFromApi } from "@/lib/download";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggalJam, tanggalSingkat } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { SearchInput } from "@/components/ui/search-input";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { Drawer, Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { SimpleFormModal, opsi } from "@/features/bpjs/blocks";
import { hariIni } from "@/features/bpjs/api";
import { statusInfo } from "./api";
import { KATEGORI_SENGKETA, STATUS_SENGKETA, useSengketaList, type Sengketa, type SengketaDetail } from "./api-lanjut";

export function SengketaPage() {
  const [s, setS] = useUrlState({ tab: "kasus", status: "AKTIF", jenis: "", kategori: "", terlambat: "", q: "", page: "1", id: "" });
  return (
    <>
      <PageHeader title="Pending & Dispute Klaim" description="Tanggapi hasil verifikasi BPJS sebelum tenggat: kategori alasan, jawaban & bukti, eskalasi TKMKB untuk dispute." breadcrumb="Rekam Medis & Klaim" />
      <Tabs value={s.tab} onValueChange={(tab) => setS({ tab })} items={[{ value: "kasus", label: "Kasus" }, { value: "impor", label: "Impor hasil verifikasi" }]}>
        <TabPanel value="kasus" className="pt-4"><DaftarKasus s={s} setS={setS} /></TabPanel>
        <TabPanel value="impor" className="pt-4"><ImporVerifikasi /></TabPanel>
      </Tabs>
      {s.id && <DetailKasus id={Number(s.id)} onClose={() => setS({ id: "" })} />}
    </>
  );
}

type Filter = { status: string; jenis: string; kategori: string; terlambat: string; q: string; page: string; id: string; tab: string };
function DaftarKasus({ s, setS }: { s: Filter; setS: (p: Partial<Filter>) => void }) {
  const list = useSengketaList({ status: s.status || undefined, jenis: s.jenis || undefined, kategori: s.kategori || undefined, terlambat: s.terlambat || undefined, q: s.q || undefined, page: Number(s.page) });
  const rekap = list.data?.meta.rekap;
  const perKategori = Object.entries(KATEGORI_SENGKETA).map(([k, label]) => ({ k, label, n: rekap?.kategori.filter((x) => x.kategori === k).reduce((a, x) => a + x.n, 0) ?? 0 })).filter((x) => x.n > 0);
  const terlambat = rekap?.status.reduce((a, x) => a + x.terlambat, 0) ?? 0;
  return (
    <>
      {terlambat > 0 && (
        <Alert tone="danger" className="mb-4" title={`${angka(terlambat)} kasus melewati tenggat tanggapan`}>
          <button type="button" className="font-semibold underline" onClick={() => setS({ terlambat: "1", status: "", page: "1" })}>Tampilkan</button>
        </Alert>
      )}
      {perKategori.length > 0 && (
        <div className="scrollbar-thin mb-4 flex gap-2 overflow-x-auto pb-1">
          {perKategori.map((x) => (
            <button key={x.k} type="button" onClick={() => setS({ kategori: s.kategori === x.k ? "" : x.k, page: "1" })} className={cn("shrink-0 rounded-xl border px-4 py-2 text-left", s.kategori === x.k ? "border-primary-600 bg-primary-soft" : "border-border bg-surface")}>
              <p className="text-xs text-muted">{x.label}</p>
              <p className="tabular text-lg font-extrabold">{angka(x.n)}</p>
            </button>
          ))}
        </div>
      )}
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => setS({ q, page: "1" })} placeholder="Nama, No. RM, No. SEP, No. registrasi" />
          <Select className="w-44" value={s.status} onChange={(e) => setS({ status: e.target.value, page: "1" })} options={[{ value: "AKTIF", label: "Belum selesai" }, { value: "", label: "Semua status" }, ...Object.entries(STATUS_SENGKETA).map(([value, v]) => ({ value, label: v.label }))]} />
          <Select className="w-36" value={s.jenis} onChange={(e) => setS({ jenis: e.target.value, page: "1" })} options={[{ value: "", label: "Pending & dispute" }, { value: "PENDING", label: "Pending" }, { value: "DISPUTE", label: "Dispute" }]} />
          <Select className="w-56" value={s.kategori} onChange={(e) => setS({ kategori: e.target.value, page: "1" })} options={[{ value: "", label: "Semua kategori" }, ...opsi(KATEGORI_SENGKETA)]} />
          <Checkbox checked={s.terlambat === "1"} onChange={(e) => setS({ terlambat: e.target.checked ? "1" : "", page: "1" })} label="Lewat tenggat" />
        </div>
        <DataTable<Sengketa>
          rows={list.data?.data}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={list.refetch}
          rowKey={(r) => r.id}
          onRowClick={(r) => setS({ id: String(r.id) })}
          columns={[
            { key: "pasien", header: "Pasien", cell: (r) => <div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">{r.no_rm} · {r.no_sep ?? r.no_registrasi}</p></div> },
            { key: "jenis", header: "Jenis", cell: (r) => <Badge tone={r.jenis === "DISPUTE" ? "danger" : "warning"}>{r.jenis === "DISPUTE" ? "Dispute" : "Pending"}</Badge> },
            { key: "kategori", header: "Kategori", cell: (r) => <span className="text-xs">{KATEGORI_SENGKETA[r.kategori] ?? r.kategori}</span>, hideOnMobile: true },
            { key: "terima", header: "Diterima", cell: (r) => tanggalSingkat(r.tgl_terima), hideOnMobile: true },
            {
              key: "tenggat",
              header: "Tenggat",
              cell: (r) => (
                <div>
                  <p>{tanggalSingkat(r.tenggat)}</p>
                  {r.sisa_hari != null && <p className={cn("text-xs", r.terlambat ? "text-danger" : r.sisa_hari <= 2 ? "text-warning" : "text-muted")}>{r.sisa_hari < 0 ? `lewat ${-r.sisa_hari} hari` : `sisa ${r.sisa_hari} hari`}</p>}
                </div>
              ),
            },
            { key: "nilai", header: "Tarif klaim", cell: (r) => rupiah(r.tarif_klaim), align: "right", hideOnMobile: true },
            { key: "pic", header: "PIC", cell: (r) => r.pic_nama ?? "-", hideOnMobile: true },
            { key: "status", header: "Status", cell: (r) => <Badge tone={r.terlambat ? "danger" : STATUS_SENGKETA[r.status].tone} dot>{r.terlambat ? "Lewat tenggat" : STATUS_SENGKETA[r.status].label}</Badge> },
          ]}
        />
        <Pagination meta={list.data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border" />
      </Card>
    </>
  );
}

function DetailKasus({ id, onClose }: { id: number; onClose: () => void }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const q = useQuery({ queryKey: ["klaim", "sengketa", "detail", id], queryFn: () => api.get<SengketaDetail>(`/klaim/sengketa/${id}`) });
  const [form, setForm] = useState<"ubah" | "jawab" | "eskalasi" | "tkmkb" | null>(null);
  const [unggah, setUnggah] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["klaim"] });
  const d = q.data;
  const terbuka = d && ["TERBUKA", "DIJAWAB", "ESKALASI"].includes(d.status);
  const tulis = can("klaim.koding", "klaim.kelola");
  const kirimLampiran = async (file: File) => {
    if (file.size > 10 * 1024 * 1024) return toast.error("Ukuran berkas maksimal 10 MB");
    const fd = new FormData();
    fd.append("file", file);
    setUnggah(true);
    try {
      await api.upload(`/klaim/sengketa/${id}/lampiran`, fd);
      toast.success("Lampiran diunggah");
      refresh();
    } catch (e) {
      toastGagal(e);
    } finally {
      setUnggah(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };
  const lihat = async (lid: number, nama: string) => {
    try {
      await downloadFromApi(`/klaim/sengketa/${id}/lampiran/${lid}`, { unduh: 1 }, nama);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Drawer open onOpenChange={(o) => !o && onClose()} title={d ? `${d.jenis === "DISPUTE" ? "Dispute" : "Pending"} — ${d.pasien_nama}` : "Kasus"} description={d ? `${d.no_rm} · ${d.no_sep ?? d.no_registrasi} · ${d.unit_nama}` : undefined}>
      {q.isLoading && <Spinner />}
      {q.error && <ErrorState message={errorMessage(q.error)} onRetry={q.refetch} />}
      {d && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={d.terlambat ? "danger" : STATUS_SENGKETA[d.status].tone} dot>{d.terlambat ? "Lewat tenggat" : STATUS_SENGKETA[d.status].label}</Badge>
            <Badge tone="neutral">{statusInfo(d.status_klaim).label}</Badge>
            <Link href={`/klaim/${d.kunjungan_id}`} className="text-sm font-semibold text-primary-700 hover:underline">Buka klaim</Link>
          </div>
          <DescList
            cols={2}
            items={[
              { label: "Kategori", value: KATEGORI_SENGKETA[d.kategori] ?? d.kategori },
              { label: "Sumber", value: d.sumber === "IMPOR" ? "Impor hasil verifikasi" : "Input manual" },
              { label: "Diterima", value: tanggalSingkat(d.tgl_terima) },
              { label: "Tenggat", value: `${tanggalSingkat(d.tenggat)}${d.sisa_hari != null ? ` (${d.sisa_hari < 0 ? `lewat ${-d.sisa_hari}` : `sisa ${d.sisa_hari}`} hari)` : ""}` },
              { label: "PIC", value: d.pic_nama ?? "-" },
              { label: "Tarif klaim", value: rupiah(d.tarif_klaim) },
              { label: "Alasan verifikator", value: d.alasan ?? "-" },
              { label: "Jawaban RS", value: d.jawaban ? `${d.jawaban} (${tanggalSingkat(d.tgl_jawab)})` : "-" },
              ...(d.jenis === "DISPUTE" ? [{ label: "TKMKB", value: d.tkmkb_tgl ? `Eskalasi ${tanggalSingkat(d.tkmkb_tgl)}${d.tkmkb_hasil ? ` · hasil ${d.tkmkb_hasil === "LAYAK" ? "layak" : "tidak layak"}` : ""}` : "-" }] : []),
              ...(d.hasil ? [{ label: "Hasil akhir", value: d.hasil.replace("_", " ").toLowerCase() }] : []),
            ]}
          />
          {terbuka && tulis && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setForm("ubah")}>Ubah kategori / PIC / tenggat</Button>
              {d.status !== "ESKALASI" && <Button size="sm" onClick={() => setForm("jawab")}>{d.jawaban ? "Perbarui jawaban" : "Jawab"}</Button>}
              {d.jenis === "DISPUTE" && d.status !== "ESKALASI" && can("klaim.kelola") && <Button size="sm" variant="outline" onClick={() => setForm("eskalasi")}>Eskalasi ke TKMKB</Button>}
              {d.status === "ESKALASI" && can("klaim.kelola") && <Button size="sm" variant="success" onClick={() => setForm("tkmkb")}>Catat hasil TKMKB</Button>}
            </div>
          )}
          {d.jenis === "PENDING" && terbuka && <p className="text-xs text-muted">Setelah berkas diperbaiki, kirim ulang klaim dari halaman klaim — kasus otomatis ditandai dijawab.</p>}

          <Card>
            <CardHeader
              icon={<Paperclip />}
              title="Lampiran bukti"
              actions={terbuka && tulis && (
                <>
                  <input ref={fileRef} type="file" accept="application/pdf,image/jpeg,image/png" className="hidden" onChange={(e) => e.target.files?.[0] && kirimLampiran(e.target.files[0])} />
                  <Button size="sm" variant="outline" icon={<FileUp />} loading={unggah} onClick={() => fileRef.current?.click()}>Unggah</Button>
                </>
              )}
            />
            {d.lampiran.length ? (
              <ul className="space-y-1 text-sm">
                {d.lampiran.map((l) => (
                  <li key={l.id} className="flex items-center justify-between gap-2">
                    <button type="button" className="min-w-0 truncate text-left font-semibold text-primary-700 hover:underline" onClick={() => lihat(l.id, l.nama_asli)}>{l.nama_asli}</button>
                    <span className="flex shrink-0 items-center gap-1 text-xs text-muted">
                      {tanggalSingkat(l.created_at)}
                      {terbuka && tulis && (
                        <Button
                          size="icon-sm"
                          variant="danger-ghost"
                          aria-label="Hapus lampiran"
                          onClick={async () => {
                            if (!(await confirm({ title: "Hapus lampiran?", description: l.nama_asli }))) return;
                            try {
                              await api.delete(`/klaim/sengketa/${id}/lampiran/${l.id}`);
                              toast.success("Lampiran dihapus");
                              refresh();
                            } catch (e) {
                              toastGagal(e);
                            }
                          }}
                        >
                          <Trash2 />
                        </Button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Belum ada lampiran (PDF/JPG/PNG, maks 10 MB).</p>
            )}
          </Card>

          <Card>
            <CardHeader title="Riwayat" />
            <ol className="space-y-2 text-sm">
              {d.riwayat.map((r) => (
                <li key={r.id}>
                  <p className="font-semibold">{r.aksi.replace("_", " ").toLowerCase()}</p>
                  <p className="text-xs text-muted">{tanggalJam(r.created_at)} · {r.pengguna_nama ?? "Sistem"}</p>
                  {r.catatan && <p className="whitespace-pre-line text-xs">{r.catatan}</p>}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      )}
      {d && (
        <>
          {form === "ubah" && <UbahKasus d={d} onClose={() => setForm(null)} onSaved={refresh} />}
          <SimpleFormModal
            open={form === "jawab"}
            onOpenChange={(o) => !o && setForm(null)}
            title="Jawaban RS"
            initial={{ jawaban: d.jawaban ?? "" }}
            fields={[
              { key: "jawaban", label: "Jawaban / klarifikasi", type: "textarea", required: true, span: true },
              { key: "tgl_jawab", label: "Tanggal jawaban", type: "date", max: hariIni() },
            ]}
            submit={async (v) => {
              if (v.jawaban.trim().length < 5) throw new Error("Jawaban minimal 5 karakter");
              await api.post(`/klaim/sengketa/${id}/jawab`, { jawaban: v.jawaban.trim(), tgl_jawab: v.tgl_jawab || undefined });
              toast.success("Jawaban tersimpan");
              refresh();
            }}
          />
          <SimpleFormModal
            open={form === "eskalasi"}
            onOpenChange={(o) => !o && setForm(null)}
            title="Eskalasi ke TKMKB"
            description="Dispute yang tidak disepakati diajukan ke Tim Kendali Mutu & Kendali Biaya."
            fields={[
              { key: "tanggal", label: "Tanggal eskalasi", type: "date", max: hariIni(), required: true },
              { key: "catatan", label: "Pokok sengketa", type: "textarea", required: true, span: true },
            ]}
            submit={async (v) => {
              await api.post(`/klaim/sengketa/${id}/eskalasi`, { tanggal: v.tanggal, catatan: v.catatan.trim() });
              toast.success("Kasus dieskalasi ke TKMKB");
              refresh();
            }}
          />
          <SimpleFormModal
            open={form === "tkmkb"}
            onOpenChange={(o) => !o && setForm(null)}
            title="Hasil TKMKB"
            description="Dicatat sebagai hasil verifikasi akhir klaim (Layak / Tidak layak)."
            fields={[
              { key: "hasil", label: "Hasil", type: "select", options: opsi({ LAYAK: "Layak", TIDAK_LAYAK: "Tidak layak" }), default: "LAYAK", required: true },
              { key: "tanggal", label: "Tanggal", type: "date", max: hariIni(), required: true },
              { key: "nominal_disetujui", label: "Nominal disetujui (Rp)", type: "money", default: String(d.tarif_klaim ?? ""), hint: "Hanya untuk hasil layak" },
              { key: "catatan", label: "Catatan", type: "textarea", span: true },
            ]}
            submit={async (v) => {
              await api.post(`/klaim/sengketa/${id}/hasil-tkmkb`, { hasil: v.hasil, tanggal: v.tanggal, catatan: v.catatan.trim() || undefined, nominal_disetujui: v.hasil === "LAYAK" && v.nominal_disetujui ? Number(v.nominal_disetujui) : null });
              toast.success("Hasil TKMKB tersimpan");
              refresh();
            }}
          />
        </>
      )}
    </Drawer>
  );
}

/** Ubah kategori, PIC (pengguna berizin klaim), tenggat & alasan. */
function UbahKasus({ d, onClose, onSaved }: { d: SengketaDetail; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState({ kategori: d.kategori, tenggat: String(d.tenggat).slice(0, 10), alasan: d.alasan ?? "", pic_id: d.pic_id });
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const simpan = async () => {
    if (v.tenggat < String(d.tgl_terima).slice(0, 10)) return setErr({ tenggat: "Tenggat tidak boleh sebelum tanggal terima" });
    setBusy(true);
    setErr({});
    try {
      await api.patch(`/klaim/sengketa/${d.id}`, { kategori: v.kategori, tenggat: v.tenggat, alasan: v.alasan.trim() || null, pic_id: v.pic_id ?? null });
      toast.success("Kasus diperbarui");
      onSaved();
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Ubah kasus" onSubmit={simpan} footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" loading={busy}>Simpan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Kategori" required error={err.kategori}><Select value={v.kategori} onChange={(e) => setV({ ...v, kategori: e.target.value })} options={opsi(KATEGORI_SENGKETA)} /></Field>
        <Field label="Tenggat" required error={err.tenggat}><Input type="date" min={String(d.tgl_terima).slice(0, 10)} value={v.tenggat} onChange={(e) => setV({ ...v, tenggat: e.target.value })} /></Field>
        <Field label="Penanggung jawab (PIC)" error={err.pic_id} className="sm:col-span-2">
          <Combobox<number> endpoint="/klaim/sengketa/opsi-pic" value={v.pic_id} initialLabel={d.pic_nama ?? undefined} onChange={(x) => setV({ ...v, pic_id: x })} placeholder="Cari nama petugas klaim" />
        </Field>
        <Field label="Alasan verifikator" error={err.alasan} className="sm:col-span-2"><Textarea rows={3} value={v.alasan} onChange={(e) => setV({ ...v, alasan: e.target.value })} maxLength={2000} /></Field>
      </FormGrid>
    </Modal>
  );
}

type Pratinjau = { baris: number; no_sep: string; pasien: string | null; kunjungan_id: number | null; status_lama: string | null; status_baru: string | null; tanggal: string | null; kategori: string | null; nominal_disetujui: number | null; galat: string[] };
type HasilPeriksa = { format: string; total: number; valid: number; bergalat: number; baris: Pratinjau[] };

function ImporVerifikasi() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [cek, setCek] = useState<HasilPeriksa | null>(null);
  const [lewati, setLewati] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const riwayat = useQuery({ queryKey: ["klaim", "impor-verifikasi"], queryFn: () => api.get<{ id: number; nama_berkas: string; total: number; diproses: number; dilewati: number; pengguna_nama: string | null; created_at: string }[]>("/klaim/sengketa/impor/riwayat") });
  if (!can("klaim.kelola")) return <Alert tone="info">Impor hasil verifikasi membutuhkan izin kelola klaim.</Alert>;
  const form = (extra?: Record<string, string>) => {
    const fd = new FormData();
    fd.append("berkas", file as File);
    for (const [k, v] of Object.entries(extra ?? {})) fd.append(k, v);
    return fd;
  };
  const periksa = async () => {
    setBusy("periksa");
    try {
      setCek(await api.upload<HasilPeriksa>("/klaim/sengketa/impor/periksa", form()));
    } catch (e) {
      setCek(null);
      toastGagal(e);
    } finally {
      setBusy(null);
    }
  };
  const proses = async () => {
    setBusy("proses");
    try {
      const r = await api.upload<{ diproses: number; dilewati: number }>("/klaim/sengketa/impor/proses", form(lewati ? { lewati_galat: "true" } : {}));
      toast.success(`${r.diproses} hasil verifikasi diterapkan${r.dilewati ? `, ${r.dilewati} baris dilewati` : ""}`);
      setCek(null);
      setFile(null);
      qc.invalidateQueries({ queryKey: ["klaim"] });
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(null);
    }
  };
  const unduh = async (format: "xlsx" | "csv") => {
    try {
      await downloadFromApi("/klaim/sengketa/impor/templat", { format }, `templat-hasil-verifikasi-klaim.${format}`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Impor hasil verifikasi BPJS" description="Kolom: no_sep, status (LAYAK/PENDING/DISPUTE/TIDAK_LAYAK), tanggal, kategori, alasan, nominal_disetujui. Periksa dulu — tidak ada yang disimpan sampai Proses." />
        <div className="flex flex-wrap items-end gap-2">
          <Button size="sm" variant="outline" icon={<Download />} onClick={() => unduh("xlsx")}>Templat XLSX</Button>
          <Button size="sm" variant="ghost" icon={<Download />} onClick={() => unduh("csv")}>Templat CSV</Button>
          <Input type="file" accept=".csv,.xlsx,.txt,.tsv" className="max-w-xs" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setCek(null); }} aria-label="Berkas hasil verifikasi" />
          <Button size="sm" loading={busy === "periksa"} disabled={!file} onClick={periksa}>Periksa</Button>
        </div>
      </Card>
      {cek && (
        <Card padded={false}>
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <p className="text-sm"><b>{cek.total}</b> baris · <span className="text-success">{cek.valid} valid</span> · <span className={cek.bergalat ? "text-danger" : ""}>{cek.bergalat} bergalat</span></p>
            <div className="flex flex-wrap items-center gap-3">
              {cek.bergalat > 0 && <Checkbox checked={lewati} onChange={(e) => setLewati(e.target.checked)} label="Lewati baris bergalat" />}
              <Button loading={busy === "proses"} disabled={!cek.valid || (cek.bergalat > 0 && !lewati)} onClick={proses}>Proses {cek.valid} baris</Button>
            </div>
          </div>
          <DataTable<Pratinjau>
            rows={cek.baris}
            rowKey={(r) => r.baris}
            rowClassName={(r) => (r.galat.length ? "bg-danger-soft" : undefined)}
            columns={[
              { key: "baris", header: "Baris", cell: (r) => r.baris },
              { key: "sep", header: "No. SEP", cell: (r) => <span className="tabular text-xs">{r.no_sep}</span> },
              { key: "pasien", header: "Pasien", cell: (r) => r.pasien ?? "-", hideOnMobile: true },
              { key: "status", header: "Status", cell: (r) => `${r.status_lama ? statusInfo(r.status_lama).label : "-"} → ${r.status_baru ? statusInfo(r.status_baru).label : "?"}` },
              { key: "kategori", header: "Kategori", cell: (r) => (r.kategori ? KATEGORI_SENGKETA[r.kategori] : "-"), hideOnMobile: true },
              { key: "galat", header: "Galat", cell: (r) => (r.galat.length ? <span className="text-xs text-danger">{r.galat.join("; ")}</span> : <Badge tone="success">OK</Badge>) },
            ]}
          />
        </Card>
      )}
      <Card>
        <CardHeader title="Riwayat impor" />
        {riwayat.isLoading ? <Spinner /> : riwayat.error ? <ErrorState message={errorMessage(riwayat.error)} onRetry={riwayat.refetch} /> : riwayat.data?.length ? (
          <ul className="space-y-1 text-sm">
            {riwayat.data.map((r) => (
              <li key={r.id} className="flex flex-wrap justify-between gap-2"><span>{r.nama_berkas}</span><span className="text-xs text-muted">{tanggalJam(r.created_at)} · {r.pengguna_nama ?? "-"} · {r.diproses}/{r.total} diproses{r.dilewati ? `, ${r.dilewati} dilewati` : ""}</span></li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">Belum ada impor.</p>}
      </Card>
    </div>
  );
}
