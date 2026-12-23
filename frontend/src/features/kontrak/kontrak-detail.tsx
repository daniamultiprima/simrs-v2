"use client";

/**
 * DETAIL KONTRAK — aturan diskon per kategori, eksklusi, tingkat peserta,
 * daftar peserta (karyawan & keluarga), dan dokumen kontrak / surat jaminan.
 */
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeft, FileText, Pencil, Plus, Save, Trash2, Users } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggalSingkat, umur } from "@/lib/format";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { AngkaInput, UangInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs } from "@/components/ui/tabs";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { LampiranPanel } from "@/components/media/lampiran-panel";
import { useKontrak, useKontrakMutation, usePeserta, type AturanDiskon, type Eksklusi, type KontrakLengkap, type Tingkat } from "./api";
import { KontrakForm } from "./kontrak-form";
import { statusKontrak } from "./kontrak-page";

const SUMBER_OPTS = [
  { value: "SEMUA", label: "Semua kategori (default)" },
  { value: "ADMINISTRASI", label: "Administrasi" },
  { value: "TINDAKAN", label: "Tindakan & jasa" },
  { value: "LAB", label: "Laboratorium" },
  { value: "RADIOLOGI", label: "Radiologi" },
  { value: "OBAT", label: "Obat & BMHP" },
  { value: "KAMAR", label: "Kamar / akomodasi" },
  { value: "LAINNYA", label: "Lainnya" },
];
const HUBUNGAN = [
  { value: "KARYAWAN", label: "Karyawan / pemegang polis" },
  { value: "PASANGAN", label: "Suami / istri" },
  { value: "ANAK", label: "Anak" },
  { value: "LAINNYA", label: "Lainnya" },
];

export function KontrakDetail({ id }: { id: number }) {
  const { can } = useAuth();
  const [s, set] = useUrlState({ tab: "aturan" });
  const [edit, setEdit] = useState(false);
  const { data: k, isLoading, error, refetch } = useKontrak(id);

  if (isLoading) return <Spinner />;
  if (error || !k) return <ErrorState message={error ? errorMessage(error) : "Kontrak tidak ditemukan"} onRetry={refetch} />;
  const bolehUbah = can("penjamin.kontrak");

  return (
    <>
      <PageHeader
        breadcrumb={<Link href="/kontrak-penjamin" className="inline-flex items-center gap-1 text-sm text-muted hover:text-fg"><ArrowLeft className="size-4" /> Kontrak Penjamin</Link>}
        title={<span className="flex flex-wrap items-center gap-3">{k.nama} {statusKontrak(k)}</span>}
        description={`${k.penjamin_nama} · ${k.no_kontrak}`}
        actions={bolehUbah && <Button variant="outline" icon={<Pencil />} onClick={() => setEdit(true)}>Ubah Header</Button>}
      />
      <Card className="mb-6">
        <DescList
          cols={3}
          items={[
            { label: "Masa berlaku", value: `${tanggalSingkat(k.berlaku_mulai)} – ${tanggalSingkat(k.berlaku_sampai)}` },
            { label: "Penagihan", value: k.jenis_tagihan === "KOLEKTIF" ? `Kolektif, termin ${k.termin_hari} hari` : "Per kunjungan" },
            { label: "Hak kelas", value: k.kelas_hak_nama ?? "Tidak dibatasi" },
            { label: "Plafon per kunjungan", value: k.plafon_kunjungan ? rupiah(k.plafon_kunjungan) : "Tanpa batas" },
            { label: "Plafon per tahun", value: k.plafon_tahunan ? rupiah(k.plafon_tahunan) : "Tanpa batas" },
            { label: "Syarat", value: [k.wajib_jaminan ? "Wajib surat jaminan" : null, k.hanya_peserta ? "Hanya peserta terdaftar" : "Semua pasien penjamin ini"].filter(Boolean).join(" · ") },
            {
              label: "Risk sharing peserta (POJK 36/2025)",
              value: k.rs_aktif
                ? `${angka(k.rs_persen ?? 0, 2)}% · maks RJ ${k.rs_maks_rj != null ? rupiah(k.rs_maks_rj) : "tanpa batas"} · maks RI ${k.rs_maks_ri != null ? rupiah(k.rs_maks_ri) : "tanpa batas"} · sejak ${tanggalSingkat(k.rs_berlaku_mulai)}`
                : "Tidak diterapkan",
            },
          ]}
        />
        {k.catatan && <p className="mt-4 text-sm text-muted">{k.catatan}</p>}
      </Card>

      <Tabs
        value={s.tab}
        onValueChange={(tab) => set({ tab })}
        items={[
          { value: "aturan", label: "Aturan & Tingkat" },
          { value: "peserta", label: "Peserta", icon: <Users className="size-4" />, badge: k.hanya_peserta ? <Badge>{angka(k.jumlah_peserta)}</Badge> : undefined },
          { value: "dokumen", label: "Dokumen & GL", icon: <FileText className="size-4" /> },
        ]}
        className="mb-4"
      />
      {s.tab === "aturan" && <AturanEditor key={`${k.id}-${k.diskon.length}-${k.eksklusi.length}-${k.tingkat.map((t) => t.id).join(".")}`} k={k} bolehUbah={bolehUbah} />}
      {s.tab === "peserta" && <PesertaPanel k={k} bolehUbah={bolehUbah} />}
      {s.tab === "dokumen" && (
        <Card>
          <LampiranPanel
            entitas="kontrak"
            entitasId={k.id}
            canUpload={bolehUbah}
            canDelete={bolehUbah}
            title="Dokumen kontrak & surat jaminan (GL)"
            jenisOptions={["Perjanjian Kerja Sama", "Surat Jaminan (GL)", "Addendum", "Daftar Peserta", "Lainnya"]}
          />
        </Card>
      )}
      <KontrakForm open={edit} onOpenChange={setEdit} kontrak={k} />
    </>
  );
}

// -----------------------------------------------------------------------------
// Aturan diskon, eksklusi, tingkat — disimpan sekaligus (PUT /:id/aturan)
// -----------------------------------------------------------------------------
type EksklusiRow = Eksklusi & { _label?: string };

function AturanEditor({ k, bolehUbah }: { k: KontrakLengkap; bolehUbah: boolean }) {
  const [diskon, setDiskon] = useState<AturanDiskon[]>(k.diskon.map((d) => ({ ...d, nilai: Number(d.nilai) })));
  const [eksklusi, setEksklusi] = useState<EksklusiRow[]>(k.eksklusi.map((e) => ({ ...e, _label: e.layanan_nama ?? e.barang_nama ?? undefined })));
  const [tingkat, setTingkat] = useState<Tingkat[]>(k.tingkat);
  const [dirty, setDirty] = useState(false);
  const mut = useKontrakMutation();
  const touch = () => setDirty(true);

  const diskonSalah = (d: AturanDiskon) => !(Number(d.nilai) >= 0) || (d.tipe === "PERSEN" && Number(d.nilai) > 100);
  const simpan = async () => {
    // NaN (teks tidak valid) → JSON null; persen > 100 dulu hanya dibatasi atribut max (tidak diperiksa).
    if (diskon.some(diskonSalah)) return toast.error("Nilai diskon tidak valid — persen 0–100, nominal ≥ 0");
    if (tingkat.some((t) => t.rs_persen != null && !(Number(t.rs_persen) >= 0 && Number(t.rs_persen) <= 100))) return toast.error("Risk sharing per tingkat harus 0–100%");
    try {
      await mut.mutateAsync({
        method: "put",
        path: `/kontrak/${k.id}/aturan`,
        body: {
          diskon,
          eksklusi: eksklusi.map(({ jenis, layanan_id, barang_id, sumber, keterangan }) => ({ jenis, layanan_id, barang_id, sumber, keterangan: keterangan || null })),
          tingkat: tingkat.map((t) => ({ ...t, kode: t.kode.toUpperCase() })),
        },
      });
      setDirty(false);
      toast.success("Aturan kontrak disimpan");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title="Diskon per kategori"
          description="Diskon dari RS untuk penjamin. Aturan kategori spesifik mengalahkan aturan 'Semua kategori'."
          actions={bolehUbah && <Button size="sm" variant="outline" icon={<Plus />} onClick={() => { setDiskon((d) => [...d, { sumber: SUMBER_OPTS.find((o) => !d.some((x) => x.sumber === o.value))?.value ?? "LAINNYA", tipe: "PERSEN", nilai: 0 }]); touch(); }}>Tambah</Button>}
        />
        {diskon.length === 0 ? (
          <p className="py-4 text-sm text-subtle">Tanpa diskon — seluruh biaya dijamin sesuai tarif.</p>
        ) : (
          <div className="space-y-3">
            {diskon.map((d, i) => (
              <div key={i} className="grid gap-3 sm:grid-cols-[1fr_10rem_10rem_auto]">
                <Select value={d.sumber} disabled={!bolehUbah} onChange={(e) => { setDiskon((a) => a.map((x, j) => (j === i ? { ...x, sumber: e.target.value } : x))); touch(); }} options={SUMBER_OPTS} aria-label="Kategori" />
                <Select value={d.tipe} disabled={!bolehUbah} onChange={(e) => { setDiskon((a) => a.map((x, j) => (j === i ? { ...x, tipe: e.target.value as AturanDiskon["tipe"] } : x))); touch(); }} options={[{ value: "PERSEN", label: "Persen (%)" }, { value: "NOMINAL", label: "Nominal (Rp)" }]} aria-label="Tipe" />
                {/* Format Indonesia: <input type="number"> membaca "50.000" sebagai 50 (diskon nominal salah 1000×). */}
                {d.tipe === "NOMINAL" ? (
                  <UangInput disabled={!bolehUbah} value={d.nilai || ""} placeholder="0" invalid={diskonSalah(d)} onChange={(n) => { setDiskon((a) => a.map((x, j) => (j === i ? { ...x, nilai: n === "" ? 0 : n } : x))); touch(); }} aria-label="Nilai" />
                ) : (
                  <AngkaInput disabled={!bolehUbah} value={d.nilai || ""} placeholder="0" trailing="%" invalid={diskonSalah(d)} onChange={(n) => { setDiskon((a) => a.map((x, j) => (j === i ? { ...x, nilai: n === "" ? 0 : n } : x))); touch(); }} aria-label="Nilai" />
                )}
                {bolehUbah && <Button variant="danger-ghost" size="icon" aria-label="Hapus" onClick={() => { setDiskon((a) => a.filter((_, j) => j !== i)); touch(); }}><Trash2 /></Button>}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Eksklusi (tidak dijamin)"
          description="Layanan, obat, atau kategori yang tidak ditanggung penjamin — dibebankan ke pasien."
          actions={bolehUbah && <Button size="sm" variant="outline" icon={<Plus />} onClick={() => { setEksklusi((a) => [...a, { jenis: "LAYANAN", layanan_id: null, barang_id: null, sumber: null, keterangan: "" }]); touch(); }}>Tambah</Button>}
        />
        {eksklusi.length === 0 ? (
          <p className="py-4 text-sm text-subtle">Tidak ada eksklusi.</p>
        ) : (
          <div className="space-y-3">
            {eksklusi.map((e, i) => {
              const upd = (patch: Partial<EksklusiRow>) => { setEksklusi((a) => a.map((x, j) => (j === i ? { ...x, ...patch } : x))); touch(); };
              return (
                <div key={i} className="grid gap-3 sm:grid-cols-[11rem_1fr_1fr_auto]">
                  <Select value={e.jenis} disabled={!bolehUbah} onChange={(ev) => upd({ jenis: ev.target.value as Eksklusi["jenis"], layanan_id: null, barang_id: null, sumber: null, _label: undefined })} options={[{ value: "LAYANAN", label: "Layanan" }, { value: "BARANG", label: "Obat / barang" }, { value: "SUMBER", label: "Kategori" }]} aria-label="Jenis eksklusi" />
                  {e.jenis === "LAYANAN" && <Combobox endpoint="/master/layanan/options" value={e.layanan_id ?? null} onChange={(v, o) => upd({ layanan_id: v as number | null, _label: o?.label })} initialLabel={e._label} disabled={!bolehUbah} placeholder="Cari layanan" />}
                  {e.jenis === "BARANG" && <Combobox endpoint="/master/barang/options" value={e.barang_id ?? null} onChange={(v, o) => upd({ barang_id: v as number | null, _label: o?.label })} initialLabel={e._label} disabled={!bolehUbah} placeholder="Cari obat / BMHP" />}
                  {e.jenis === "SUMBER" && <Select value={e.sumber ?? ""} disabled={!bolehUbah} onChange={(ev) => upd({ sumber: ev.target.value })} placeholder="Pilih kategori" options={SUMBER_OPTS.slice(1)} aria-label="Kategori" />}
                  <Input value={e.keterangan ?? ""} disabled={!bolehUbah} onChange={(ev) => upd({ keterangan: ev.target.value })} maxLength={255} placeholder="Keterangan (opsional)" />
                  {bolehUbah && <Button variant="danger-ghost" size="icon" aria-label="Hapus" onClick={() => { setEksklusi((a) => a.filter((_, j) => j !== i)); touch(); }}><Trash2 /></Button>}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Tingkat peserta"
          description={`Golongan peserta / produk (mis. Direksi, Manajer, Staf) dengan hak kelas & plafon sendiri. Kosongkan bila semua peserta sama.${k.rs_aktif ? " Risk sharing per produk: kosong = ikut kontrak." : ""}`}
          actions={bolehUbah && <Button size="sm" variant="outline" icon={<Plus />} onClick={() => { setTingkat((a) => [...a, { kode: "", nama: "", kelas_hak_id: null, plafon_kunjungan: null, plafon_tahunan: null }]); touch(); }}>Tambah</Button>}
        />
        {tingkat.length === 0 ? (
          <p className="py-4 text-sm text-subtle">Belum ada tingkat — peserta memakai hak & plafon kontrak.</p>
        ) : (
          <div className="space-y-4">
            {tingkat.map((t, i) => {
              const upd = (patch: Partial<Tingkat>) => { setTingkat((a) => a.map((x, j) => (j === i ? { ...x, ...patch } : x))); touch(); };
              const money = (v: number | "") => (v === "" ? null : v);
              return (
                <div key={t.id ?? `baru-${i}`} className="grid gap-3 rounded-xl border border-border p-3 sm:grid-cols-[7rem_1fr_1fr_9rem_9rem_auto]">
                  <Input value={t.kode} disabled={!bolehUbah} onChange={(e) => upd({ kode: e.target.value.toUpperCase() })} maxLength={20} placeholder="Kode" aria-label="Kode" />
                  <Input value={t.nama} disabled={!bolehUbah} onChange={(e) => upd({ nama: e.target.value })} maxLength={100} placeholder="Nama tingkat" aria-label="Nama" />
                  <Combobox endpoint="/master/kelas/options" value={t.kelas_hak_id ?? null} onChange={(v) => upd({ kelas_hak_id: v as number | null })} initialLabel={t.kelas_hak_nama ?? undefined} disabled={!bolehUbah} placeholder="Hak kelas (ikut kontrak)" />
                  <UangInput value={t.plafon_kunjungan ?? ""} disabled={!bolehUbah} onChange={(n) => upd({ plafon_kunjungan: money(n) })} placeholder="Plafon/kunj." aria-label="Plafon per kunjungan" />
                  <UangInput value={t.plafon_tahunan ?? ""} disabled={!bolehUbah} onChange={(n) => upd({ plafon_tahunan: money(n) })} placeholder="Plafon/tahun" aria-label="Plafon per tahun" />
                  {bolehUbah && <Button variant="danger-ghost" size="icon" aria-label="Hapus" onClick={() => { setTingkat((a) => a.filter((_, j) => j !== i)); touch(); }}><Trash2 /></Button>}
                  {Boolean(k.rs_aktif) && (
                    <div className="grid gap-3 sm:col-span-6 sm:grid-cols-3">
                      <AngkaInput value={t.rs_persen ?? ""} disabled={!bolehUbah} onChange={(n) => upd({ rs_persen: n === "" ? null : n })} trailing="%" placeholder={`Risk sharing (ikut kontrak ${angka(k.rs_persen ?? 0, 2)})`} aria-label="Risk sharing persen" />
                      <UangInput value={t.rs_maks_rj ?? ""} disabled={!bolehUbah} onChange={(n) => upd({ rs_maks_rj: money(n) })} placeholder="Maks RJ (ikut kontrak)" aria-label="Maks risk sharing rawat jalan" />
                      <UangInput value={t.rs_maks_ri ?? ""} disabled={!bolehUbah} onChange={(n) => upd({ rs_maks_ri: money(n) })} placeholder="Maks RI (ikut kontrak)" aria-label="Maks risk sharing rawat inap" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {bolehUbah && (
        <div className="sticky bottom-4 z-10 flex items-center justify-end gap-3 rounded-xl border border-border bg-surface/95 p-3 shadow-soft backdrop-blur">
          {dirty && <span className="text-sm text-warning">Ada perubahan yang belum disimpan</span>}
          <Button icon={<Save />} loading={mut.isPending} disabled={!dirty} onClick={simpan}>Simpan Aturan</Button>
        </div>
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Peserta
// -----------------------------------------------------------------------------
function PesertaPanel({ k, bolehUbah }: { k: KontrakLengkap; bolehUbah: boolean }) {
  const confirm = useConfirm();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [form, setForm] = useState<{ pasien_id: number | null; tingkat_id: string; no_peserta: string; hubungan: string } | null>(null);
  const mut = useKontrakMutation();
  const { data, isLoading, error, refetch } = usePeserta(k.id, { q: q || undefined, page });

  const simpan = async () => {
    if (!form?.pasien_id) return toast.error("Pilih pasien");
    try {
      await mut.mutateAsync({ method: "post", path: `/kontrak/${k.id}/peserta`, body: { pasien_id: form.pasien_id, tingkat_id: form.tingkat_id ? Number(form.tingkat_id) : null, no_peserta: form.no_peserta || null, hubungan: form.hubungan, aktif: true } });
      toast.success("Peserta disimpan");
      setForm(null);
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Card padded={false}>
      {!k.hanya_peserta && <Alert tone="info" className="m-4 mb-0">Kontrak ini tidak membatasi peserta — daftar ini dipakai untuk menentukan tingkat & nomor peserta saja.</Alert>}
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Cari nama, No. RM, atau no. peserta" />
        {bolehUbah && <Button className="ml-auto" icon={<Plus />} onClick={() => setForm({ pasien_id: null, tingkat_id: "", no_peserta: "", hubungan: "KARYAWAN" })}>Tambah Peserta</Button>}
      </div>
      <DataTable
        rows={data?.data}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={refetch}
        rowKey={(r) => r.id}
        empty={<EmptyState icon={<Users />} title="Belum ada peserta" />}
        columns={[
          { key: "pasien", header: "Pasien", cell: (r) => (<div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm} · {umur(r.tanggal_lahir)}</p></div>) },
          { key: "no", header: "No. peserta", className: "tabular", cell: (r) => r.no_peserta ?? "-" },
          { key: "hub", header: "Hubungan", cell: (r) => HUBUNGAN.find((h) => h.value === r.hubungan)?.label ?? r.hubungan },
          { key: "tingkat", header: "Tingkat", cell: (r) => (r.tingkat_nama ? <Badge tone="info">{r.tingkat_nama}</Badge> : <span className="text-subtle">-</span>) },
          { key: "aktif", header: "Status", cell: (r) => (r.aktif ? <Badge tone="success">Aktif</Badge> : <Badge>Nonaktif</Badge>) },
          {
            key: "aksi",
            header: "",
            align: "right",
            cell: (r) =>
              bolehUbah && (
                <Button
                  variant="danger-ghost"
                  size="icon-sm"
                  aria-label="Hapus peserta"
                  onClick={async () => {
                    if (!(await confirm({ title: `Hapus ${r.pasien_nama} dari peserta?`, tone: "danger", confirmText: "Hapus" }))) return;
                    try {
                      await mut.mutateAsync({ method: "delete", path: `/kontrak/${k.id}/peserta/${r.id}` });
                      toast.success("Peserta dihapus");
                    } catch (e) {
                      toast.error(errorMessage(e));
                    }
                  }}
                >
                  <Trash2 />
                </Button>
              ),
          },
        ]}
      />
      <Pagination meta={data?.meta} onPageChange={setPage} className="border-t border-border" />

      <Modal
        open={!!form}
        onOpenChange={(o) => !o && setForm(null)}
        title="Tambah / perbarui peserta"
        description="Jika pasien sudah terdaftar, datanya diperbarui."
        onSubmit={simpan}
        footer={<><Button variant="ghost" onClick={() => setForm(null)}>Batal</Button><Button type="submit" loading={mut.isPending}>Simpan</Button></>}
      >
        {form && (
          <FormGrid>
            <Field label="Pasien" required className="sm:col-span-2">
              <Combobox endpoint="/pasien/options" value={form.pasien_id} onChange={(v) => setForm({ ...form, pasien_id: v as number | null })} placeholder="Cari No. RM / nama / NIK" minChars={2} />
            </Field>
            <Field label="No. peserta / kartu">
              <Input value={form.no_peserta} onChange={(e) => setForm({ ...form, no_peserta: e.target.value })} maxLength={60} />
            </Field>
            <Field label="Hubungan">
              <Select value={form.hubungan} onChange={(e) => setForm({ ...form, hubungan: e.target.value })} options={HUBUNGAN} />
            </Field>
            <Field label="Tingkat" className="sm:col-span-2" hint={k.tingkat.length ? undefined : "Belum ada tingkat — atur di tab Aturan & Tingkat."}>
              <Select value={form.tingkat_id} onChange={(e) => setForm({ ...form, tingkat_id: e.target.value })} placeholder="Tanpa tingkat" options={k.tingkat.map((t) => ({ value: String(t.id), label: `${t.kode} — ${t.nama}` }))} />
            </Field>
          </FormGrid>
        )}
      </Modal>
    </Card>
  );
}
