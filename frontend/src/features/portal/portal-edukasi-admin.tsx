"use client";

/**
 * PETUGAS — MATERI EDUKASI PORTAL & AKSES KELUARGA (N3-07).
 *  - Edukasi: materi teks (+ tautan video https) yang tampil di portal pasien bila "terbit" (izin edukasi.kelola).
 *  - Akses keluarga: daftar seluruh akses (beraudit) & pemberian akses wali sah dengan dasar tertulis
 *    (anak / pasien tidak cakap) serta pencabutan (izin portal.kelola).
 */
import { useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BookOpen, Pencil, Plus, ShieldOff, Trash2, Users } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { useConfirm } from "@/components/ui/confirm";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { Badge, type Tone } from "@/components/ui/badge";
import { Drawer } from "@/components/ui/modal";
import { Tabs } from "@/components/ui/tabs";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/feedback";

type Edukasi = { id: number; judul: string; kategori: string; ringkasan: string | null; isi: string; url_video: string | null; sumber: string | null; terbit: number; urutan: number; updated_at: string };
type Akses = { id: number; pasien_nama: string; pasien_no_rm: string; keluarga_nama: string; keluarga_no_rm: string; hubungan: string; hak: string[]; status: string; berlaku_sampai: string | null; dibuat_oleh: "PASIEN" | "PETUGAS"; petugas_nama: string | null; dasar: string | null; created_at: string; dicabut_oleh: string | null };

const HAK: Record<string, string> = { ANTREAN: "Antrean", BOOKING: "Booking", HASIL: "Hasil", TAGIHAN: "Tagihan", SURAT: "Surat", RIWAYAT: "Riwayat", RESEP_ULANG: "Resep ulang", PENGINGAT: "Pengingat obat", KOMPLAIN: "Pengaduan" };
const HUBUNGAN: Record<string, string> = { ORANG_TUA: "Orang tua", ANAK: "Anak", SUAMI_ISTRI: "Suami/istri", SAUDARA: "Saudara", WALI_HUKUM: "Wali sah", LAINNYA: "Lainnya" };
const STATUS: Record<string, { label: string; tone: Tone }> = { MENUNGGU: { label: "Menunggu", tone: "warning" }, AKTIF: { label: "Aktif", tone: "success" }, DITOLAK: { label: "Ditolak", tone: "neutral" }, DICABUT: { label: "Dicabut", tone: "neutral" } };

export function PortalEdukasiAdminPage() {
  const { can } = useAuth();
  const [s, set] = useUrlState({ tab: can("edukasi.kelola") ? "edukasi" : "akses" });
  return (
    <>
      <PageHeader title="Edukasi & Akses Keluarga Portal" description="Materi edukasi untuk pasien di portal, dan pengawasan akses keluarga/wali ke data pasien." />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => set({ tab })}
        items={[
          { value: "edukasi", label: "Materi edukasi", hidden: !can("edukasi.kelola", "portal.kelola") },
          { value: "akses", label: "Akses keluarga", hidden: !can("portal.kelola") },
        ]}
        className="mb-5"
      />
      {s.tab === "edukasi" && can("edukasi.kelola", "portal.kelola") && <EdukasiTab />}
      {s.tab === "akses" && can("portal.kelola") && <AksesTab />}
    </>
  );
}

function EdukasiTab() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const confirm = useConfirm();
  const bolehUbah = can("edukasi.kelola");
  const [f, setF] = useState({ q: "", page: 1 });
  const [edit, setEdit] = useState<Partial<Edukasi> | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["portal-edukasi", f],
    queryFn: ({ signal }) => api.list<Edukasi>("/portal/admin/edukasi", { q: f.q || undefined, page: f.page, sort: "urutan", dir: "asc" }, signal),
    placeholderData: keepPreviousData,
  });
  const simpan = async () => {
    if (!edit) return;
    setSaving(true);
    setErrors({});
    const body = { judul: edit.judul, kategori: edit.kategori, ringkasan: edit.ringkasan || null, isi: edit.isi, url_video: edit.url_video || null, sumber: edit.sumber || null, terbit: Boolean(edit.terbit), urutan: edit.urutan ?? 0 };
    try {
      if (edit.id) await api.patch(`/portal/admin/edukasi/${edit.id}`, body);
      else await api.post("/portal/admin/edukasi", body);
      toast.success("Materi disimpan");
      setEdit(null);
      qc.invalidateQueries({ queryKey: ["portal-edukasi"] });
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    } finally {
      setSaving(false);
    }
  };
  const hapus = async () => {
    if (!edit?.id || !(await confirm({ title: `Hapus materi "${edit.judul}"?`, tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await api.delete(`/portal/admin/edukasi/${edit.id}`);
      toast.success("Materi dihapus");
      setEdit(null);
      qc.invalidateQueries({ queryKey: ["portal-edukasi"] });
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
        <SearchInput value={f.q} onChange={(q) => setF({ q, page: 1 })} placeholder="Cari judul / kategori" />
        {bolehUbah && <Button icon={<Plus />} onClick={() => { setErrors({}); setEdit({ judul: "", kategori: "Umum", isi: "", terbit: 0, urutan: 0 }); }}>Materi</Button>}
      </div>
      <DataTable
        rows={data?.data}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={refetch}
        rowKey={(r) => r.id}
        onRowClick={bolehUbah ? (r) => { setErrors({}); setEdit(r); } : undefined}
        empty={<EmptyState icon={<BookOpen />} title="Belum ada materi edukasi" />}
        columns={[
          { key: "judul", header: "Judul", cell: (r) => (<div><p className="font-semibold">{r.judul}</p><p className="text-xs text-muted">{r.kategori}</p></div>) },
          { key: "terbit", header: "Status", cell: (r) => (r.terbit ? <Badge tone="success">Terbit</Badge> : <Badge>Draf</Badge>) },
          { key: "urutan", header: "Urutan", align: "center", hideOnMobile: true, cell: (r) => r.urutan },
          { key: "upd", header: "Diperbarui", hideOnMobile: true, cell: (r) => <span className="text-xs">{tanggalJam(r.updated_at)}</span> },
          { key: "aksi", header: "", align: "right", cell: () => (bolehUbah ? <Pencil className="ml-auto size-4 text-subtle" /> : null) },
        ]}
      />
      <Pagination meta={data?.meta} onPageChange={(page) => setF({ ...f, page })} className="border-t border-border" />
      <Drawer
        onSubmit={simpan}
        open={!!edit}
        onOpenChange={(o) => !o && setEdit(null)}
        title={edit?.id ? "Ubah materi edukasi" : "Materi edukasi baru"}
        dismissable={false}
        width="max-w-3xl"
        footer={<>{edit?.id ? <Button variant="danger-ghost" icon={<Trash2 />} className="mr-auto" onClick={hapus}>Hapus</Button> : null}<Button variant="ghost" onClick={() => setEdit(null)}>Batal</Button><Button type="submit" loading={saving}>Simpan</Button></>}
      >
        {edit && (
          <FormGrid>
            <Field label="Judul" required error={errors.judul} className="sm:col-span-2"><Input value={edit.judul ?? ""} onChange={(e) => setEdit({ ...edit, judul: e.target.value })} maxLength={200} /></Field>
            <Field label="Kategori" required error={errors.kategori}><Input value={edit.kategori ?? ""} onChange={(e) => setEdit({ ...edit, kategori: e.target.value })} maxLength={60} placeholder="mis. Hipertensi, Diabetes, Ibu & anak" /></Field>
            <Field label="Urutan" error={errors.urutan}><Input type="number" min={0} value={edit.urutan ?? 0} onChange={(e) => setEdit({ ...edit, urutan: Number(e.target.value) || 0 })} /></Field>
            <Field label="Ringkasan" error={errors.ringkasan} className="sm:col-span-2"><Input value={edit.ringkasan ?? ""} onChange={(e) => setEdit({ ...edit, ringkasan: e.target.value })} maxLength={500} /></Field>
            <Field label="Isi materi" required error={errors.isi} className="sm:col-span-2" hint="Teks biasa; pisahkan paragraf dengan baris kosong. Tidak menerima HTML.">
              <Textarea rows={12} value={edit.isi ?? ""} onChange={(e) => setEdit({ ...edit, isi: e.target.value })} maxLength={20000} />
            </Field>
            <Field label="Tautan video (https)" error={errors.url_video}><Input value={edit.url_video ?? ""} onChange={(e) => setEdit({ ...edit, url_video: e.target.value })} maxLength={500} placeholder="https://..." /></Field>
            <Field label="Sumber" error={errors.sumber}><Input value={edit.sumber ?? ""} onChange={(e) => setEdit({ ...edit, sumber: e.target.value })} maxLength={255} placeholder="mis. Kemenkes / PKRS RS" /></Field>
            <div className="sm:col-span-2"><Switch checked={Boolean(edit.terbit)} onChange={(v) => setEdit({ ...edit, terbit: v ? 1 : 0 })} label="Terbitkan di portal pasien" /></div>
          </FormGrid>
        )}
      </Drawer>
    </Card>
  );
}

function AksesTab() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [q, setQ] = useState("");
  const [buka, setBuka] = useState(false);
  const kosong = { pasien_id: null as number | null, wali_pasien_id: null as number | null, hubungan: "", hak: ["ANTREAN", "BOOKING", "HASIL"] as string[], berlaku_sampai: "", dasar: "" };
  const [f, setF] = useState(kosong);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["portal-akses", q], queryFn: ({ signal }) => api.get<Akses[]>("/portal/admin/akses-keluarga", { q: q || undefined }, signal) });
  const simpan = async () => {
    setSaving(true);
    setErrors({});
    try {
      await api.post("/portal/admin/akses-keluarga", { ...f, berlaku_sampai: f.berlaku_sampai || null });
      toast.success("Akses keluarga diberikan");
      setBuka(false);
      setF(kosong);
      qc.invalidateQueries({ queryKey: ["portal-akses"] });
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    } finally {
      setSaving(false);
    }
  };
  const cabut = async (a: Akses) => {
    const r = await confirm({ title: `Cabut akses ${a.keluarga_nama} ke data ${a.pasien_nama}?`, tone: "danger", reason: true });
    if (!r || r === true) return;
    try {
      await api.post(`/portal/admin/akses-keluarga/${a.id}/cabut`, { alasan: r.reason });
      toast.success("Akses dicabut");
      qc.invalidateQueries({ queryKey: ["portal-akses"] });
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
        <SearchInput value={q} onChange={setQ} placeholder="Nama / No. RM pasien atau keluarga" />
        <Button icon={<Plus />} onClick={() => { setErrors({}); setBuka(true); }}>Beri akses wali</Button>
      </div>
      <DataTable
        rows={data}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={refetch}
        rowKey={(r) => r.id}
        empty={<EmptyState icon={<Users />} title="Belum ada akses keluarga" />}
        columns={[
          { key: "pasien", header: "Pasien (pemilik data)", cell: (r) => (<div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.pasien_no_rm}</p></div>) },
          { key: "kel", header: "Keluarga", cell: (r) => (<div><p>{r.keluarga_nama}</p><p className="text-xs text-muted">RM {r.keluarga_no_rm} · {HUBUNGAN[r.hubungan] ?? r.hubungan}</p></div>) },
          { key: "hak", header: "Hak", hideOnMobile: true, cell: (r) => <span className="text-xs">{r.hak.map((h) => HAK[h] ?? h).join(", ")}</span> },
          { key: "oleh", header: "Dasar", hideOnMobile: true, cell: (r) => <span className="text-xs">{r.dibuat_oleh === "PETUGAS" ? `Petugas ${r.petugas_nama ?? ""}: ${r.dasar ?? ""}` : "Persetujuan pasien (portal)"}</span> },
          { key: "status", header: "Status", cell: (r) => (<div><Badge tone={STATUS[r.status]?.tone ?? "neutral"}>{STATUS[r.status]?.label ?? r.status}</Badge>{r.berlaku_sampai && <p className="mt-1 text-[11px] text-muted">s.d. {tanggal(r.berlaku_sampai)}</p>}</div>) },
          { key: "aksi", header: "", align: "right", cell: (r) => (["AKTIF", "MENUNGGU"].includes(r.status) ? <Button size="icon-sm" variant="danger-ghost" aria-label="Cabut akses" onClick={() => cabut(r)}><ShieldOff /></Button> : null) },
        ]}
      />
      <Drawer
        onSubmit={simpan}
        open={buka}
        onOpenChange={(o) => !o && setBuka(false)}
        title="Beri akses wali sah"
        description="Untuk wali anak / pasien tidak cakap. Akses langsung aktif dan tercatat atas nama Anda."
        dismissable={false}
        footer={<><Button variant="ghost" onClick={() => setBuka(false)}>Batal</Button><Button type="submit" loading={saving}>Simpan</Button></>}
      >
        <FormGrid>
          <Field label="Pasien (pemilik data)" required error={errors.pasien_id} className="sm:col-span-2"><Combobox<number> endpoint="/pasien/options" minChars={2} value={f.pasien_id} onChange={(v) => setF({ ...f, pasien_id: v })} placeholder="Cari nama / No. RM" /></Field>
          <Field label="Keluarga / wali (harus punya No. RM)" required error={errors.wali_pasien_id} className="sm:col-span-2"><Combobox<number> endpoint="/pasien/options" minChars={2} value={f.wali_pasien_id} onChange={(v) => setF({ ...f, wali_pasien_id: v })} placeholder="Cari nama / No. RM" /></Field>
          <Field label="Hubungan" required error={errors.hubungan}><Select value={f.hubungan} onChange={(e) => setF({ ...f, hubungan: e.target.value })} placeholder="Pilih" options={Object.entries(HUBUNGAN).map(([value, label]) => ({ value, label }))} /></Field>
          <Field label="Berlaku sampai" error={errors.berlaku_sampai}><Input type="date" value={f.berlaku_sampai} onChange={(e) => setF({ ...f, berlaku_sampai: e.target.value })} /></Field>
          <Field label="Hak" required error={errors.hak} className="sm:col-span-2">
            <div className="grid grid-cols-2 gap-2">
              {Object.entries(HAK).map(([k, label]) => (
                <Checkbox key={k} label={label} checked={f.hak.includes(k)} onChange={(e) => setF({ ...f, hak: e.target.checked ? [...f.hak, k] : f.hak.filter((x) => x !== k) })} />
              ))}
            </div>
          </Field>
          <Field label="Dasar pemberian akses" required error={errors.dasar} className="sm:col-span-2" hint="mis. No. formulir persetujuan / penetapan wali / akta kelahiran anak">
            <Textarea rows={2} value={f.dasar} onChange={(e) => setF({ ...f, dasar: e.target.value })} maxLength={255} />
          </Field>
        </FormGrid>
      </Drawer>
    </Card>
  );
}
