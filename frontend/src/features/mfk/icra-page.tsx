"use client";

/**
 * ICRA RENOVASI & KONSTRUKSI — pengajuan oleh unit/IPSRS (tipe konstruksi × kelompok risiko pasien →
 * kelas pencegahan I–IV dari matriks ICRA), persetujuan Tim PPI (bukan pengaju), inspeksi kepatuhan
 * selama pekerjaan, penutupan (STARKES PPI/MFK).
 */
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, ClipboardCheck, HardHat, Plus } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { useConfirm } from "@/components/ui/confirm";
import { LampiranPanel } from "@/components/media/lampiran-panel";
import { useUnitOptions } from "@/features/cssd/shared";
import { KELOMPOK_RISIKO, STATUS_ICRA, TIPE_KONSTRUKSI, opsiDari, useAksi } from "./api";

const K = "mfk-icra";
type Langkah = { kode: string; kelas: string; label: string };
type Matriks = { matriks: Record<string, Record<string, string>>; sel_iii_iv: string[]; langkah: Langkah[] };
type Proyek = {
  id: number; no_icra: string; nama_proyek: string; unit_id: number | null; unit_nama: string | null; lokasi: string; deskripsi: string; pelaksana: string | null;
  tanggal_mulai: string; tanggal_selesai: string; tipe_konstruksi: string; kelompok_risiko: string; kelas_minimal: string; kelas_ditetapkan: string | null;
  area_terdampak: string | null; langkah: string[]; langkah_wajib?: string[]; langkah_kurang?: string[]; status: string; diajukan_by: number; diajukan_oleh: string | null; ppi_oleh: string | null; ppi_at: string | null; ppi_catatan: string | null;
  jumlah_inspeksi: number; inspeksi_tidak_patuh: number; inspeksi?: { id: number; tanggal: string; patuh: number; temuan: string | null; tindakan: string | null; petugas_nama: string | null }[];
};
const ROMAWI = ["I", "II", "III", "IV"];
const wajibUntuk = (langkah: Langkah[], kelas: string) => langkah.filter((l) => ROMAWI.indexOf(l.kelas) <= ROMAWI.indexOf(kelas)).map((l) => l.kode);

function DaftarLangkah({ langkah, terpilih, wajib, onChange, disabled }: { langkah: Langkah[]; terpilih: string[]; wajib: string[]; onChange?: (v: string[]) => void; disabled?: boolean }) {
  return (
    <div className="space-y-1.5">
      {langkah.map((l) => (
        <Checkbox
          key={l.kode}
          disabled={disabled}
          checked={terpilih.includes(l.kode)}
          onChange={(e) => onChange?.(e.target.checked ? [...terpilih, l.kode] : terpilih.filter((x) => x !== l.kode))}
          label={<span>Kelas {l.kelas}: {l.label}{wajib.includes(l.kode) ? <Badge className="ml-2" tone={terpilih.includes(l.kode) ? "success" : "danger"}>wajib</Badge> : null}</span>}
        />
      ))}
    </div>
  );
}

function ProyekDrawer({ id, onClose, matriks, setujui, ajukan, userId }: { id: number | null; onClose: () => void; matriks?: Matriks; setujui: boolean; ajukan: boolean; userId?: number }) {
  const { data: p, isLoading, error, refetch } = useQuery({ queryKey: [K, "detail", id], queryFn: () => api.get<Proyek>(`/mfk/icra/${id}`), enabled: Boolean(id) });
  const aksi = useAksi(K);
  const confirm = useConfirm();
  const [kep, setKep] = useState<{ keputusan: string; kelas: string; catatan: string; langkah: string[] } | null>(null);
  const [insp, setInsp] = useState<{ tanggal: string; patuh: string; temuan: string; tindakan: string } | null>(null);
  const jalankan = async (path: string, body: unknown, ok: string) => {
    try {
      await aksi.mutateAsync({ path, body });
      toast.success(ok);
      return true;
    } catch (e) {
      toastGagal(e);
      return false;
    }
  };
  const simpanInspeksi = async () => { if (!insp || !p) return; if (insp.patuh === "0" && (!insp.temuan.trim() || !insp.tindakan.trim())) return toast.error("Isi temuan & tindakan perbaikan"); if (await jalankan(`/mfk/icra/${p.id}/inspeksi`, { ...insp, patuh: insp.patuh === "1" }, "Inspeksi tercatat")) setInsp(null); };
  return (
    <Drawer open={id !== null} onOpenChange={(o) => !o && onClose()} width="max-w-3xl" title={p ? `${p.no_icra} — ${p.nama_proyek}` : "ICRA"}>
      {isLoading ? <Skeleton className="h-64" /> : error || !p ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : (
        <div className="space-y-5">
          <DescList items={[
            { label: "Status", value: <StatusBadge status={p.status} map={STATUS_ICRA} /> },
            { label: "Lokasi", value: [p.unit_nama, p.lokasi].filter(Boolean).join(" — ") },
            { label: "Periode", value: `${tanggal(p.tanggal_mulai)} s.d. ${tanggal(p.tanggal_selesai)}` },
            { label: "Pelaksana", value: p.pelaksana ?? "-" },
            { label: "Tipe konstruksi", value: TIPE_KONSTRUKSI[p.tipe_konstruksi] },
            { label: "Kelompok risiko", value: KELOMPOK_RISIKO[p.kelompok_risiko] },
            { label: "Kelas pencegahan", value: `minimal ${p.kelas_minimal}${p.kelas_ditetapkan ? ` · ditetapkan PPI: ${p.kelas_ditetapkan}` : ""}` },
            { label: "Diajukan / keputusan PPI", value: `${p.diajukan_oleh ?? "-"}${p.ppi_oleh ? ` · ${p.ppi_oleh} (${tanggal(p.ppi_at)})` : ""}` },
            { label: "Deskripsi pekerjaan", value: p.deskripsi },
            ...(p.area_terdampak ? [{ label: "Area terdampak", value: p.area_terdampak }] : []),
            ...(p.ppi_catatan ? [{ label: "Catatan PPI", value: p.ppi_catatan }] : []),
          ]} />
          {matriks && (
            <Card>
              <CardHeader title="Langkah pengendalian" description={p.langkah_kurang?.length ? `${p.langkah_kurang.length} langkah wajib belum dicentang` : "Seluruh langkah wajib kelas ini terpenuhi"} />
              <DaftarLangkah langkah={matriks.langkah} terpilih={p.langkah} wajib={p.langkah_wajib ?? []} disabled />
            </Card>
          )}
          <LampiranPanel entitas="icra_proyek" entitasId={p.id} title="Denah, foto & dokumen" canUpload={ajukan || setujui} accept="application/pdf,image/*" />
          <div className="flex flex-wrap gap-2">
            {setujui && p.status === "DIAJUKAN" && p.diajukan_by !== userId && <Button icon={<ClipboardCheck />} onClick={() => setKep({ keputusan: "DISETUJUI", kelas: matriks && (matriks.sel_iii_iv.includes(`${p.kelompok_risiko}:${p.tipe_konstruksi}`)) ? "IV" : p.kelas_minimal, catatan: "", langkah: p.langkah })}>Keputusan PPI</Button>}
            {setujui && p.status === "DIAJUKAN" && p.diajukan_by === userId && <Alert tone="info">Keputusan harus diberikan anggota Tim PPI lain (pemisahan tugas).</Alert>}
            {ajukan && p.status === "DISETUJUI" && <Button onClick={() => jalankan(`/mfk/icra/${p.id}/mulai`, {}, "Pekerjaan dimulai")}>Mulai pekerjaan</Button>}
            {setujui && p.status === "BERJALAN" && <Button variant="outline" onClick={() => setInsp({ tanggal: toInputDate(), patuh: "1", temuan: "", tindakan: "" })}>Catat inspeksi PPI</Button>}
            {ajukan && p.status === "BERJALAN" && <Button icon={<CheckCircle2 />} onClick={() => jalankan(`/mfk/icra/${p.id}/selesai`, {}, "ICRA ditutup")}>Selesai</Button>}
            {ajukan && ["DIAJUKAN", "DISETUJUI", "DITOLAK"].includes(p.status) && (
              <Button variant="danger-ghost" onClick={async () => { const ok = await confirm({ title: "Batalkan ICRA?", reason: true, reasonMinLength: 5, tone: "danger" }); if (ok && ok !== true) await jalankan(`/mfk/icra/${p.id}/batal`, { alasan: ok.reason }, "ICRA dibatalkan"); }}>Batalkan</Button>
            )}
          </div>
          {Boolean(p.inspeksi?.length) && (
            <Card padded={false}>
              <CardHeader className="p-4 pb-0" title="Inspeksi kepatuhan" />
              <DataTable columns={[
                { key: "t", header: "Tanggal", cell: (x: NonNullable<Proyek["inspeksi"]>[number]) => tanggal(x.tanggal) },
                { key: "p", header: "Hasil", cell: (x) => <Badge tone={x.patuh ? "success" : "danger"}>{x.patuh ? "Patuh" : "Tidak patuh"}</Badge> },
                { key: "m", header: "Temuan / tindakan", cell: (x) => [x.temuan, x.tindakan].filter(Boolean).join(" → ") || "-" },
                { key: "o", header: "Petugas", cell: (x) => x.petugas_nama ?? "-", hideOnMobile: true },
              ]} rows={p.inspeksi} rowKey={(x) => x.id} />
            </Card>
          )}
        </div>
      )}
      <Modal open={Boolean(kep)} onOpenChange={(o) => !o && setKep(null)} size="lg" title="Keputusan Tim PPI" footer={<><Button variant="ghost" onClick={() => setKep(null)}>Batal</Button><Button loading={aksi.isPending} onClick={async () => { if (!kep || !p) return; if (kep.keputusan === "DITOLAK" && kep.catatan.trim().length < 5) return toast.error("Isi alasan penolakan"); if (await jalankan(`/mfk/icra/${p.id}/keputusan`, { keputusan: kep.keputusan, kelas_ditetapkan: kep.keputusan === "DISETUJUI" ? kep.kelas : undefined, catatan: kep.catatan, langkah: kep.langkah }, kep.keputusan === "DISETUJUI" ? "ICRA disetujui" : "ICRA ditolak")) setKep(null); }}>Simpan</Button></>}>
        {kep && p && matriks && (
          <div className="space-y-4">
            <FormGrid cols={2}>
              <Field label="Keputusan"><Select value={kep.keputusan} onChange={(e) => setKep({ ...kep, keputusan: e.target.value })} options={[{ value: "DISETUJUI", label: "Disetujui" }, { value: "DITOLAK", label: "Ditolak / perlu perbaikan" }]} /></Field>
              {kep.keputusan === "DISETUJUI" && <Field label="Kelas pencegahan" hint={`minimal ${p.kelas_minimal}`}><Select value={kep.kelas} onChange={(e) => setKep({ ...kep, kelas: e.target.value })} options={ROMAWI.filter((r) => ROMAWI.indexOf(r) >= ROMAWI.indexOf(p.kelas_minimal)).map((r) => ({ value: r, label: `Kelas ${r}` }))} /></Field>}
              <Field label="Catatan" required={kep.keputusan === "DITOLAK"} className="sm:col-span-2"><Textarea rows={2} maxLength={1000} value={kep.catatan} onChange={(e) => setKep({ ...kep, catatan: e.target.value })} /></Field>
            </FormGrid>
            {kep.keputusan === "DISETUJUI" && <DaftarLangkah langkah={matriks.langkah} terpilih={kep.langkah} wajib={wajibUntuk(matriks.langkah, kep.kelas)} onChange={(v) => setKep({ ...kep, langkah: v })} />}
          </div>
        )}
      </Modal>
      <Modal open={Boolean(insp)} onOpenChange={(o) => !o && setInsp(null)} title="Inspeksi kepatuhan ICRA" onSubmit={simpanInspeksi} footer={<><Button variant="ghost" onClick={() => setInsp(null)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Simpan</Button></>}>
        {insp && (
          <FormGrid cols={2}>
            <Field label="Tanggal"><Input type="date" value={insp.tanggal} max={toInputDate()} onChange={(e) => setInsp({ ...insp, tanggal: e.target.value })} /></Field>
            <Field label="Hasil"><Select value={insp.patuh} onChange={(e) => setInsp({ ...insp, patuh: e.target.value })} options={[{ value: "1", label: "Patuh" }, { value: "0", label: "Tidak patuh" }]} /></Field>
            <Field label="Temuan" className="sm:col-span-2"><Input value={insp.temuan} maxLength={500} onChange={(e) => setInsp({ ...insp, temuan: e.target.value })} /></Field>
            <Field label="Tindakan perbaikan" className="sm:col-span-2"><Input value={insp.tindakan} maxLength={500} onChange={(e) => setInsp({ ...insp, tindakan: e.target.value })} /></Field>
          </FormGrid>
        )}
      </Modal>
    </Drawer>
  );
}

export function IcraPage() {
  const { can, user } = useAuth();
  const ajukan = can("icra.ajukan", "icra.setujui");
  const setujui = can("icra.setujui");
  const [f, setF] = useUrlState({ status: "", page: "1" });
  const matriks = useQuery({ queryKey: [K, "matriks"], queryFn: () => api.get<Matriks>("/mfk/icra/matriks"), staleTime: Infinity });
  const list = useQuery({ queryKey: [K, "list", f], queryFn: ({ signal }) => api.list<Proyek>("/mfk/icra", { status: f.status || undefined, page: Number(f.page) || 1 }, signal), placeholderData: keepPreviousData });
  const units = useUnitOptions();
  const aksi = useAksi(K);
  const [id, setId] = useState<number | null>(null);
  const [form, setForm] = useState<{ nama_proyek: string; unit_id: string; lokasi: string; deskripsi: string; pelaksana: string; tanggal_mulai: string; tanggal_selesai: string; tipe_konstruksi: string; kelompok_risiko: string; area_terdampak: string; langkah: string[] } | null>(null);
  const m = matriks.data;
  const kelasMin = form && m ? m.matriks[form.kelompok_risiko]?.[form.tipe_konstruksi] : undefined;
  const wajib = m && kelasMin ? wajibUntuk(m.langkah, kelasMin) : [];
  const kurang = form ? wajib.filter((k) => !form.langkah.includes(k)) : [];
  const [err, setErr] = useState<Record<string, string>>({});
  const ajukanIcra = async () => {
    if (!form) return;
    // Semua kolom diperiksa sekaligus → pesan di bawah tiap kolom.
    const salah: Record<string, string> = {};
    if (!form.nama_proyek.trim()) salah.nama_proyek = "Nama proyek wajib diisi";
    if (!form.lokasi.trim()) salah.lokasi = "Lokasi pekerjaan wajib diisi";
    if (form.deskripsi.trim().length < 10) salah.deskripsi = "Deskripsi pekerjaan minimal 10 karakter";
    if (!form.tanggal_mulai) salah.tanggal_mulai = "Tanggal mulai wajib diisi";
    if (!form.tanggal_selesai) salah.tanggal_selesai = "Tanggal selesai wajib diisi";
    else if (form.tanggal_selesai < form.tanggal_mulai) salah.tanggal_selesai = "Tanggal selesai sebelum tanggal mulai";
    setErr(salah);
    if (Object.keys(salah).length) return toast.error("Lengkapi isian yang ditandai");
    if (kurang.length) return toast.error(`${kurang.length} langkah wajib kelas ${kelasMin} belum dicentang`);
    try {
      const p = (await aksi.mutateAsync({ path: "/mfk/icra", body: { ...form, unit_id: form.unit_id ? Number(form.unit_id) : null } })) as Proyek;
      toast.success(`ICRA ${p.no_icra} diajukan ke Tim PPI`);
      setForm(null);
      setId(p.id);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <div className="space-y-6">
      <PageHeader title="ICRA Renovasi & Konstruksi" description="Penilaian risiko pengendalian infeksi sebelum renovasi/konstruksi: matriks tipe konstruksi × kelompok risiko pasien → kelas pencegahan, persetujuan & inspeksi Tim PPI." />
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <Field label="Status" className="w-48"><Select value={f.status} onChange={(e) => setF({ status: e.target.value, page: "1" })} placeholder="Semua" options={opsiDari(STATUS_ICRA)} /></Field>
          {ajukan && <Button className="ml-auto" icon={<Plus />} onClick={() => { setErr({}); setForm({ nama_proyek: "", unit_id: "", lokasi: "", deskripsi: "", pelaksana: "", tanggal_mulai: toInputDate(), tanggal_selesai: toInputDate(), tipe_konstruksi: "B", kelompok_risiko: "SEDANG", area_terdampak: "", langkah: [] }); }}>Ajukan ICRA</Button>}
        </div>
        <DataTable
          columns={[
            { key: "n", header: "No.", cell: (p: Proyek) => <span className="font-mono text-[13px] font-semibold">{p.no_icra}</span> },
            { key: "p", header: "Proyek", cell: (p) => <div><p className="font-semibold">{p.nama_proyek}</p><p className="text-xs text-muted">{[p.unit_nama, p.lokasi].filter(Boolean).join(" — ")}</p></div> },
            { key: "k", header: "Kelas", cell: (p) => `${p.tipe_konstruksi} × ${p.kelompok_risiko.toLowerCase()} → ${p.kelas_ditetapkan ?? p.kelas_minimal}` , hideOnMobile: true },
            { key: "t", header: "Periode", cell: (p) => `${tanggal(p.tanggal_mulai)} – ${tanggal(p.tanggal_selesai)}`, hideOnMobile: true },
            { key: "s", header: "Status", cell: (p) => <div className="flex gap-1"><StatusBadge status={p.status} map={STATUS_ICRA} />{p.inspeksi_tidak_patuh > 0 && <Badge tone="danger">{p.inspeksi_tidak_patuh} tidak patuh</Badge>}</div> },
          ]}
          rows={list.data?.data}
          rowKey={(p) => p.id}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={() => list.refetch()}
          onRowClick={(p) => setId(p.id)}
          empty={<EmptyState icon={<HardHat />} title="Belum ada pengajuan ICRA" />}
        />
        <Pagination meta={list.data?.meta} onPageChange={(p) => setF({ page: String(p) })} className="p-4" />
      </Card>
      <ProyekDrawer id={id} onClose={() => setId(null)} matriks={m} setujui={setujui} ajukan={ajukan} userId={user?.id} />
      <Modal open={Boolean(form)} onOpenChange={(o) => !o && setForm(null)} size="xl" title="Pengajuan ICRA" onSubmit={ajukanIcra} footer={<><Button variant="ghost" onClick={() => setForm(null)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Ajukan ke PPI</Button></>}>
        {form && (
          <div className="space-y-4">
            <FormGrid cols={2}>
              <Field label="Nama proyek" required error={err.nama_proyek} className="sm:col-span-2"><Input value={form.nama_proyek} maxLength={200} onChange={(e) => setForm({ ...form, nama_proyek: e.target.value })} /></Field>
              <Field label="Unit"><Select value={form.unit_id} onChange={(e) => setForm({ ...form, unit_id: e.target.value })} placeholder="—" options={(units.data ?? []).map((u) => ({ value: String(u.value), label: u.label }))} /></Field>
              <Field label="Lokasi pekerjaan" required error={err.lokasi}><Input value={form.lokasi} maxLength={255} onChange={(e) => setForm({ ...form, lokasi: e.target.value })} /></Field>
              <Field label="Pelaksana / kontraktor"><Input value={form.pelaksana} maxLength={150} onChange={(e) => setForm({ ...form, pelaksana: e.target.value })} /></Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Mulai" required error={err.tanggal_mulai}><Input type="date" value={form.tanggal_mulai} onChange={(e) => setForm({ ...form, tanggal_mulai: e.target.value })} /></Field>
                <Field label="Selesai" required error={err.tanggal_selesai}><Input type="date" value={form.tanggal_selesai} min={form.tanggal_mulai} onChange={(e) => setForm({ ...form, tanggal_selesai: e.target.value })} /></Field>
              </div>
              <Field label="Deskripsi pekerjaan" required error={err.deskripsi} className="sm:col-span-2"><Textarea rows={2} maxLength={5000} value={form.deskripsi} onChange={(e) => setForm({ ...form, deskripsi: e.target.value })} /></Field>
              <Field label="Tipe konstruksi" required className="sm:col-span-2"><Select value={form.tipe_konstruksi} onChange={(e) => setForm({ ...form, tipe_konstruksi: e.target.value })} options={opsiDari(TIPE_KONSTRUKSI)} /></Field>
              <Field label="Kelompok risiko pasien area terdampak" required className="sm:col-span-2"><Select value={form.kelompok_risiko} onChange={(e) => setForm({ ...form, kelompok_risiko: e.target.value })} options={opsiDari(KELOMPOK_RISIKO)} /></Field>
              <Field label="Area sekitar terdampak (atas, bawah, samping)" className="sm:col-span-2"><Input value={form.area_terdampak} maxLength={500} onChange={(e) => setForm({ ...form, area_terdampak: e.target.value })} /></Field>
            </FormGrid>
            {kelasMin && <Alert tone={kurang.length ? "warning" : "success"} title={`Kelas pencegahan minimal: ${kelasMin}${m?.sel_iii_iv.includes(`${form.kelompok_risiko}:${form.tipe_konstruksi}`) ? " (matriks III/IV — PPI dapat menetapkan IV)" : ""}`}>{kurang.length ? `${kurang.length} langkah wajib belum dicentang.` : "Seluruh langkah wajib terpenuhi."}</Alert>}
            {m && <DaftarLangkah langkah={m.langkah} terpilih={form.langkah} wajib={wajib} onChange={(v) => setForm({ ...form, langkah: v })} />}
          </div>
        )}
      </Modal>
    </div>
  );
}
