"use client";

/**
 * DETAIL PEGAWAI — profil, komponen gaji, kredensial, keluarga & pendidikan,
 * riwayat jabatan/mutasi, dokumen (dilihat langsung di browser), saldo cuti.
 */
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeft, BadgeCheck, FileText, History, IdCard, LogOut, Pencil, Plus, Trash2, Users, Wallet } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { ApiError, api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggal, tanggalSingkat, toInputDate } from "@/lib/format";
import { Card, CardHeader, DescList } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Checkbox } from "@/components/ui/input";
import { NikInput, UangInput } from "@/components/ui/standar-input";
import { cekNik } from "@/lib/standar";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable } from "@/components/ui/data-table";
import { ErrorState, Spinner, EmptyState, Alert } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { FileDropzone } from "@/components/media/file-dropzone";
import { MediaViewer } from "@/components/media/media-viewer-lazy";
import { formatBytes } from "@/components/media/fetch-file";
import type { MediaFile } from "@/components/media/types";
import { useSdmGet, useSdmMutation, type PegawaiDetail, type SaldoCuti } from "./api";
import { JENIS_KREDENSIAL, STATUS_KEPEGAWAIAN, labelBerlaku } from "./labels";
import { PegawaiForm } from "./pegawai-form";
import { KredensialForm } from "./kredensial-page";

type KomponenRow = { komponen_id: number; kode: string; nama: string; jenis: string; sifat: string; dasar_bpjs: number; nominal: number | null };

function GajiTab({ pegawaiId, canEdit }: { pegawaiId: number; canEdit: boolean }) {
  const qc = useQueryClient();
  const { data, isLoading } = useSdmGet<KomponenRow[]>(`/penggajian/komponen-pegawai/${pegawaiId}`);
  const [draft, setDraft] = useState<Record<number, number | "">>({});
  const [saving, setSaving] = useState(false);
  if (isLoading || !data) return <Spinner />;
  // Nominal dari API bisa berupa string DECIMAL ("5250000.00") — normalkan ke number rupiah bulat
  // (jangan diteruskan sebagai teks: "5250000.00" bukan format Indonesia).
  const val = (r: KomponenRow): number | "" => draft[r.komponen_id] ?? (r.nominal != null ? Math.round(Number(r.nominal)) : "");
  const upah = data.filter((r) => r.dasar_bpjs).reduce((s, r) => s + Number(val(r) || 0), 0);

  const simpan = async () => {
    setSaving(true);
    try {
      await api.put(`/penggajian/komponen-pegawai/${pegawaiId}`, { komponen: data.map((r) => ({ komponen_id: r.komponen_id, nominal: val(r) === "" ? null : Number(val(r)) })) });
      toast.success("Komponen gaji disimpan");
      setDraft({});
      qc.invalidateQueries({ queryKey: ["sdm"] });
    } catch (e) {
      toastGagal(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader
        title="Komponen gaji tetap"
        description="Nominal berulang setiap bulan. Lembur, jasa pelayanan, iuran BPJS & PPh 21 dihitung otomatis saat proses gaji."
        actions={canEdit && <Button loading={saving} onClick={simpan} disabled={!Object.keys(draft).length}>Simpan</Button>}
      />
      <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {data.map((r) => (
          <Field key={r.komponen_id} label={<span>{r.nama} {r.dasar_bpjs ? <Badge tone="info" className="ml-1">dasar BPJS</Badge> : null} {r.jenis === "POTONGAN" ? <Badge tone="warning" className="ml-1">potongan</Badge> : null}</span>}>
            <UangInput value={val(r)} disabled={!canEdit} onChange={(x) => setDraft((d) => ({ ...d, [r.komponen_id]: x }))} aria-label={r.nama} />
          </Field>
        ))}
      </div>
      <p className="mt-4 text-sm text-muted">Upah dasar BPJS & lembur: <b className="tabular text-fg">{rupiah(upah)}</b> · upah sejam lembur ≈ {rupiah(Math.round(upah / 173))}</p>
    </Card>
  );
}

function DokumenTab({ pegawaiId, canEdit }: { pegawaiId: number; canEdit: boolean }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data, isLoading } = useSdmGet<{ id: number; nama_asli: string; mime: string; ukuran: number; keterangan: string | null; created_at: string; url: string }[]>("/lampiran", { entitas: "pegawai", entitas_id: pegawaiId });
  const [viewer, setViewer] = useState<number | null>(null);
  const [ket, setKet] = useState("");
  const upload = async (files: File[]) => {
    for (const f of files) {
      const form = new FormData();
      form.append("entitas", "pegawai");
      form.append("entitas_id", String(pegawaiId));
      form.append("keterangan", ket || f.name);
      form.append("file", f);
      try {
        await api.upload("/lampiran", form);
        toast.success(`${f.name} diunggah`);
      } catch (e) {
        toastGagal(e, { judul: f.name });
      }
    }
    setKet("");
    qc.invalidateQueries({ queryKey: ["sdm", "/lampiran"] });
  };
  const files: MediaFile[] = (data ?? []).map((d) => ({ url: d.url, name: d.nama_asli, mime: d.mime, caption: d.keterangan ?? undefined }));
  return (
    <Card>
      <CardHeader title="Dokumen pegawai" description="Ijazah, STR/SIP, sertifikat, kontrak kerja, foto. Klik untuk melihat (zoom, putar, PDF)." />
      {canEdit && (
        <div className="mb-5 grid gap-3 sm:grid-cols-[1fr_2fr]">
          <Field label="Keterangan dokumen"><Input value={ket} onChange={(e) => setKet(e.target.value)} placeholder="mis. Ijazah S1 Keperawatan" /></Field>
          <FileDropzone accept="image/png,image/jpeg,image/webp,application/pdf" maxSizeMb={10} multiple onFiles={upload} />
        </div>
      )}
      {isLoading ? (
        <Spinner />
      ) : !data?.length ? (
        <EmptyState title="Belum ada dokumen" icon={<FileText />} />
      ) : (
        <ul className="divide-y divide-border">
          {data.map((d, i) => (
            <li key={d.id} className="flex items-center gap-3 py-2.5">
              <button className="flex min-w-0 flex-1 items-center gap-3 text-left hover:text-primary-700" onClick={() => setViewer(i)}>
                <FileText className="size-5 shrink-0 text-subtle" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{d.keterangan || d.nama_asli}</span>
                  <span className="text-xs text-muted">{d.nama_asli} · {formatBytes(d.ukuran)} · {tanggalSingkat(d.created_at)}</span>
                </span>
              </button>
              {canEdit && (
                <Button
                  variant="danger-ghost"
                  size="icon-sm"
                  aria-label="Hapus dokumen"
                  onClick={async () => {
                    const r = await confirm({ title: "Hapus dokumen?", tone: "danger", reason: true });
                    if (!r || r === true) return;
                    try {
                      await api.delete(`/lampiran/${d.id}`, { alasan: r.reason });
                      toast.success("Dokumen dihapus");
                    } catch (e) {
                      toast.error(errorMessage(e));
                    }
                    qc.invalidateQueries({ queryKey: ["sdm", "/lampiran"] });
                  }}
                >
                  <Trash2 />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <MediaViewer files={files} index={viewer ?? 0} open={viewer !== null} onOpenChange={(o) => !o && setViewer(null)} />
    </Card>
  );
}

function SubForm({ pegawaiId, jenis, open, onOpenChange }: { pegawaiId: number; jenis: "keluarga" | "pendidikan" | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const m = useSdmMutation();
  const [v, setV] = useState<Record<string, string | boolean>>({});
  // Pesan per field dari server (sebelumnya hanya toast umum "Data yang diisi belum benar").
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (k: string, x: string | boolean) => setV((s) => ({ ...s, [k]: x }));
  const simpan = () => {
    setErr({});
    if (jenis === "keluarga" && String(v.nik ?? "").trim()) {
      const pesan = cekNik(v.nik);
      if (pesan) return setErr({ nik: pesan });
    }
    m.mutate(
      { method: "post", path: `/sdm/pegawai/${pegawaiId}/${jenis}`, body: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === "" ? null : x])), pesan: "Data disimpan" },
      { onSuccess: () => { setV({}); onOpenChange(false); }, onError: (e) => e instanceof ApiError && e.fields && setErr(e.fields) },
    );
  };
  return (
    <Modal onSubmit={simpan} open={open} onOpenChange={onOpenChange} title={jenis === "keluarga" ? "Tambah anggota keluarga" : "Tambah riwayat pendidikan"} footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={m.isPending}>Simpan</Button></>}>
      {jenis === "keluarga" ? (
        <FormGrid cols={2}>
          <Field label="Nama" required error={err.nama}><Input value={String(v.nama ?? "")} onChange={(e) => set("nama", e.target.value)} /></Field>
          <Field label="Hubungan" required error={err.hubungan}><Select value={String(v.hubungan ?? "")} onChange={(e) => set("hubungan", e.target.value)} placeholder="— Pilih —" options={["SUAMI", "ISTRI", "ANAK", "ORANG_TUA", "LAINNYA"].map((x) => ({ value: x, label: x.replace("_", " ") }))} /></Field>
          <Field label="NIK" error={err.nik}><NikInput value={String(v.nik ?? "")} invalid={!!err.nik} onChange={(x) => set("nik", x)} /></Field>
          <Field label="Tanggal lahir" error={err.tanggal_lahir}><Input type="date" value={String(v.tanggal_lahir ?? "")} onChange={(e) => set("tanggal_lahir", e.target.value)} /></Field>
          <Checkbox label="Tanggungan PTKP (maks 3)" checked={Boolean(v.is_tanggungan)} onChange={(e) => set("is_tanggungan", e.target.checked)} />
        </FormGrid>
      ) : (
        <FormGrid cols={2}>
          <Field label="Jenjang" required error={err.jenjang}><Select value={String(v.jenjang ?? "")} onChange={(e) => set("jenjang", e.target.value)} placeholder="— Pilih —" options={["SMA/SMK", "D3", "D4", "S1", "Profesi", "S2", "Spesialis", "S3"].map((x) => ({ value: x, label: x }))} /></Field>
          <Field label="Institusi" required error={err.institusi}><Input value={String(v.institusi ?? "")} onChange={(e) => set("institusi", e.target.value)} /></Field>
          <Field label="Jurusan"><Input value={String(v.jurusan ?? "")} onChange={(e) => set("jurusan", e.target.value)} /></Field>
          <Field label="Tahun lulus" error={err.tahun_lulus}><Input inputMode="numeric" maxLength={4} value={String(v.tahun_lulus ?? "")} onChange={(e) => set("tahun_lulus", e.target.value.replace(/\D/g, "").slice(0, 4))} /></Field>
          <Field label="No. ijazah" error={err.no_ijazah}><Input value={String(v.no_ijazah ?? "")} onChange={(e) => set("no_ijazah", e.target.value)} /></Field>
        </FormGrid>
      )}
    </Modal>
  );
}

export function PegawaiDetailPage({ id }: { id: number }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const m = useSdmMutation();
  const { data: p, isLoading, error, refetch } = useSdmGet<PegawaiDetail>(`/sdm/pegawai/${id}`);
  const saldo = useSdmGet<SaldoCuti[]>(`/sdm/cuti/saldo/${id}`, { tahun: new Date().getFullYear() });
  const [tab, setTab] = useState("profil");
  const [edit, setEdit] = useState(false);
  const [sub, setSub] = useState<"keluarga" | "pendidikan" | null>(null);
  const [kredOpen, setKredOpen] = useState(false);
  const [keluar, setKeluar] = useState(false);
  const [kv, setKv] = useState({ tanggal_keluar: toInputDate(), alasan_keluar: "" });
  const canEdit = can("sdm.kelola");

  if (isLoading) return <Spinner />;
  if (error || !p) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;

  const hapusSub = async (jenis: string, rid: number) => {
    if (!(await confirm({ title: "Hapus data ini?", tone: "danger" }))) return;
    // Ditunggu agar tombol (anti klik ganda) terkunci sampai selesai; toast sukses/galat dari hook.
    await m.mutateAsync({ method: "delete", path: `/sdm/pegawai/${id}/${jenis}/${rid}`, pesan: "Dihapus" }).catch(() => undefined);
  };

  return (
    <div className="space-y-6">
      <Link href="/sdm/pegawai" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> Data Pegawai
      </Link>
      <Card className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="grid size-16 place-items-center rounded-2xl bg-primary-soft text-xl font-extrabold text-primary-700 dark:text-primary-300">{p.nama.slice(0, 1)}</div>
          <div>
            <h1 className="text-xl font-extrabold">{p.nama_lengkap}</h1>
            <div className="mt-1 flex flex-wrap gap-2 text-sm text-muted">
              <Badge tone="primary">NIP {p.nip}</Badge>
              <Badge>{STATUS_KEPEGAWAIAN[p.status_kepegawaian]}</Badge>
              {p.jabatan_nama && <span>{p.jabatan_nama}</span>}
              {p.unit_nama && <span>· {p.unit_nama}</span>}
              {!p.aktif && <Badge tone="danger">Nonaktif{p.tanggal_keluar ? ` sejak ${tanggalSingkat(p.tanggal_keluar)}` : ""}</Badge>}
            </div>
          </div>
        </div>
        {canEdit && (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" icon={<Pencil />} onClick={() => setEdit(true)}>Ubah</Button>
            {p.aktif ? <Button variant="danger-ghost" size="sm" icon={<LogOut />} onClick={() => setKeluar(true)}>Catat berhenti</Button> : null}
          </div>
        )}
      </Card>

      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "profil", label: "Profil", icon: <IdCard /> },
          { value: "gaji", label: "Gaji", icon: <Wallet />, hidden: !can("gaji.lihat", "gaji.proses") },
          { value: "kredensial", label: "Kredensial", icon: <BadgeCheck />, badge: p.kredensial.some((k) => k.sisa_hari != null && k.sisa_hari <= 90) ? <Badge tone="warning">!</Badge> : null },
          { value: "keluarga", label: "Keluarga & Pendidikan", icon: <Users /> },
          { value: "riwayat", label: "Riwayat", icon: <History /> },
          { value: "dokumen", label: "Dokumen", icon: <FileText /> },
        ]}
      >
        <TabPanel value="profil">
          <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
            <Card>
              <DescList
                cols={3}
                items={[
                  { label: "NIK", value: p.nik },
                  { label: "Jenis kelamin", value: p.jenis_kelamin === "L" ? "Laki-laki" : "Perempuan" },
                  { label: "Tempat, tanggal lahir", value: `${p.tempat_lahir ?? "-"}, ${tanggal(p.tanggal_lahir)}` },
                  { label: "Tanggal masuk", value: tanggal(p.tanggal_masuk) },
                  { label: "Grade", value: p.grade_nama },
                  { label: "Atasan langsung", value: p.atasan_nama },
                  { label: "Status PTKP", value: <span>{p.ptkp}{p.saran_ptkp !== p.ptkp && <Badge tone="warning" className="ml-2">data keluarga: {p.saran_ptkp}</Badge>}</span> },
                  { label: "NPWP", value: p.npwp ?? (p.nik ? "NIK (berlaku sebagai NPWP)" : "-") },
                  { label: "BPJS Kesehatan", value: p.ikut_bpjs_kes ? p.no_bpjs_kes ?? "Ikut (no. belum diisi)" : "Tidak ikut" },
                  { label: "BPJS Ketenagakerjaan", value: p.ikut_bpjs_tk ? p.no_bpjs_tk ?? "Ikut (no. belum diisi)" : "Tidak ikut" },
                  { label: "Rekening", value: p.bank_nama ? `${p.bank_nama} ${p.bank_rekening ?? ""}` : "-" },
                  { label: "Akun pengguna", value: p.pengguna_username ? `@${p.pengguna_username}` : "Belum terhubung" },
                  { label: "No. HP", value: p.no_hp },
                  { label: "Email", value: p.email },
                  { label: "Alamat", value: p.alamat },
                ]}
              />
            </Card>
            <Card>
              <CardHeader title={`Saldo cuti ${new Date().getFullYear()}`} />
              {saldo.data?.length ? (
                <ul className="space-y-3">
                  {saldo.data.map((s) => (
                    <li key={s.jenis_cuti_id} className="text-sm">
                      <div className="flex justify-between"><span>{s.nama}</span><b className="tabular">{Number(s.kuota) - Number(s.terpakai)} / {Number(s.kuota)} hari</b></div>
                      {Number(s.menunggu) > 0 && <p className="text-xs text-warning">{Number(s.menunggu)} hari menunggu persetujuan</p>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">Belum ada data saldo.</p>
              )}
            </Card>
          </div>
        </TabPanel>

        <TabPanel value="gaji"><GajiTab pegawaiId={id} canEdit={can("gaji.proses")} /></TabPanel>

        <TabPanel value="kredensial">
          <Card padded={false}>
            <div className="flex items-center justify-between border-b border-border p-4">
              <p className="text-sm text-muted">STR berlaku seumur hidup; SIP berlaku 5 tahun (UU 17/2023).</p>
              {canEdit && <Button size="sm" icon={<Plus />} onClick={() => setKredOpen(true)}>Tambah</Button>}
            </div>
            <DataTable
              rows={p.kredensial}
              rowKey={(k) => k.id}
              empty={<EmptyState title="Belum ada kredensial" />}
              columns={[
                { key: "jenis", header: "Jenis", cell: (k) => <b>{JENIS_KREDENSIAL[k.jenis] ?? k.jenis}</b> },
                { key: "nomor", header: "Nomor", className: "tabular" },
                { key: "instansi", header: "Penerbit / tempat praktik", cell: (k) => k.tempat_praktik ?? k.instansi ?? "-" },
                { key: "berlaku", header: "Berlaku s.d.", cell: (k) => (k.berlaku_sampai ? tanggalSingkat(k.berlaku_sampai) : "Seumur hidup") },
                { key: "status", header: "Status", cell: (k) => { const b = labelBerlaku(k.sisa_hari, k.berlaku_sampai); return <Badge tone={b.tone}>{b.label}</Badge>; } },
              ]}
            />
          </Card>
        </TabPanel>

        <TabPanel value="keluarga">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="Keluarga" actions={canEdit && <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setSub("keluarga")}>Tambah</Button>} />
              {p.keluarga.length ? (
                <ul className="divide-y divide-border">
                  {p.keluarga.map((k) => (
                    <li key={k.id} className="flex items-center justify-between py-2 text-sm">
                      <span><b>{k.nama}</b> <span className="text-muted">· {k.hubungan.replace("_", " ")} {k.tanggal_lahir ? `· ${tanggalSingkat(k.tanggal_lahir)}` : ""}</span> {k.is_tanggungan ? <Badge tone="info">tanggungan</Badge> : null}</span>
                      {canEdit && <Button variant="danger-ghost" size="icon-sm" aria-label="Hapus" onClick={() => hapusSub("keluarga", k.id)}><Trash2 /></Button>}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted">Belum ada data.</p>}
            </Card>
            <Card>
              <CardHeader title="Pendidikan" actions={canEdit && <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setSub("pendidikan")}>Tambah</Button>} />
              {p.pendidikan.length ? (
                <ul className="divide-y divide-border">
                  {p.pendidikan.map((d) => (
                    <li key={d.id} className="flex items-center justify-between py-2 text-sm">
                      <span><b>{d.jenjang}</b> {d.jurusan ? `${d.jurusan} — ` : ""}{d.institusi} <span className="text-muted">{d.tahun_lulus ?? ""}</span></span>
                      {canEdit && <Button variant="danger-ghost" size="icon-sm" aria-label="Hapus" onClick={() => hapusSub("pendidikan", d.id)}><Trash2 /></Button>}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted">Belum ada data.</p>}
            </Card>
          </div>
        </TabPanel>

        <TabPanel value="riwayat">
          <Card padded={false}>
            <DataTable
              rows={p.riwayat}
              rowKey={(r) => r.id}
              columns={[
                { key: "tanggal", header: "Tanggal", cell: (r) => tanggalSingkat(r.tanggal) },
                { key: "jenis", header: "Jenis", cell: (r) => <Badge>{r.jenis}</Badge> },
                { key: "ket", header: "Keterangan", cell: (r) => r.keterangan ?? "-" },
                { key: "posisi", header: "Unit / jabatan / grade", cell: (r) => [r.unit_nama, r.jabatan_nama, r.grade_nama].filter(Boolean).join(" · ") || "-" },
                { key: "sk", header: "No. SK", cell: (r) => r.no_sk ?? "-" },
              ]}
            />
          </Card>
        </TabPanel>

        <TabPanel value="dokumen"><DokumenTab pegawaiId={id} canEdit={canEdit} /></TabPanel>
      </Tabs>

      <PegawaiForm open={edit} onOpenChange={setEdit} pegawai={p} />
      <SubForm pegawaiId={id} jenis={sub} open={sub !== null} onOpenChange={(o) => !o && setSub(null)} />
      <KredensialForm open={kredOpen} onOpenChange={setKredOpen} pegawaiId={id} />
      <Modal
        open={keluar}
        onOpenChange={setKeluar}
        title="Catat pegawai berhenti"
        footer={<><Button variant="ghost" onClick={() => setKeluar(false)}>Batal</Button><Button variant="danger" loading={m.isPending} disabled={kv.alasan_keluar.trim().length < 3} onClick={() => m.mutate({ method: "post", path: `/sdm/pegawai/${id}/keluar`, body: kv, pesan: "Pegawai dinonaktifkan" }, { onSuccess: () => setKeluar(false) })}>Simpan</Button></>}
      >
        <Alert tone="warning" className="mb-4">Gaji bulan berhenti akan dihitung prorata dan PPh 21 dihitung ulang setahun (masa pajak terakhir).</Alert>
        <FormGrid cols={2}>
          <Field label="Tanggal berhenti" required><Input type="date" value={kv.tanggal_keluar} onChange={(e) => setKv((s) => ({ ...s, tanggal_keluar: e.target.value }))} /></Field>
          <Field label="Alasan" required><Input value={kv.alasan_keluar} onChange={(e) => setKv((s) => ({ ...s, alasan_keluar: e.target.value }))} placeholder="Mengundurkan diri / kontrak berakhir / pensiun" /></Field>
        </FormGrid>
      </Modal>
    </div>
  );
}
