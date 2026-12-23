"use client";

/**
 * TANDA TANGAN ELEKTRONIK TERSERTIFIKASI (PSrE).
 *   Dokumen        : unggah PDF (cetak → "Simpan sebagai PDF"), tetapkan penanda tangan, tanda tangani
 *                    dengan passphrase sertifikat, unduh PDF asli/bertanda tangan
 *   Verifikasi     : cek keaslian PDF — hash cocok dengan dokumen terbitan RS + verifikasi PSrE
 *   Penanda tangan : pemetaan akun → NIK sertifikat & cek status sertifikat
 * Passphrase hanya diteruskan ke PSrE; tidak disimpan di SIMRS.
 */
import { useState } from "react";
import { toast } from "sonner";
import { BadgeCheck, CloudUpload, Download, FileSignature, PenLine, Plus, ShieldCheck, UserCheck } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert } from "@/components/ui/feedback";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { SatusehatTteTab } from "./satusehat-tab";
import { LABEL_JENIS, STATUS_DOK, useDokumenTte, usePenandaTangan, useTteAction, type DokumenTte, type HasilVerifikasi, type JenisDok, type PenandaTangan } from "./api";

function UnggahModal({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const action = useTteAction();
  const [file, setFile] = useState<File | null>(null);
  const [f, setF] = useState<{ jenis: JenisDok; judul: string; penandatangan_id: number | null; pasien_id: number | null }>({ jenis: "RESUME_MEDIS", judul: "", penandatangan_id: null, pasien_id: null });
  const simpan = async () => {
    if (!file) return toast.error("Pilih berkas PDF");
    if (!f.penandatangan_id) return toast.error("Pilih penanda tangan");
    const fd = new FormData();
    fd.append("file", file);
    fd.append("jenis", f.jenis);
    fd.append("judul", f.judul || file.name.replace(/\.pdf$/i, ""));
    fd.append("penandatangan_id", String(f.penandatangan_id));
    if (f.pasien_id) fd.append("pasien_id", String(f.pasien_id));
    try {
      await action.mutateAsync({ path: "/tte/dokumen", body: fd });
      toast.success("Dokumen diunggah — menunggu tanda tangan");
      setFile(null);
      setF({ jenis: "RESUME_MEDIS", judul: "", penandatangan_id: null, pasien_id: null });
      onOpenChange(false);
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Modal
      onSubmit={simpan}
      open={open}
      onOpenChange={onOpenChange}
      title="Unggah dokumen untuk TTE"
      description="Buka halaman cetak (resume, surat, dll.) → Cetak → Simpan sebagai PDF, lalu unggah di sini."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={action.isPending}>
            Unggah
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Berkas PDF (maks 20 MB)" required>
          <Input type="file" accept="application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <FormGrid cols={2}>
          <Field label="Jenis dokumen" required>
            <Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value as JenisDok })} options={Object.entries(LABEL_JENIS).map(([value, label]) => ({ value, label }))} />
          </Field>
          <Field label="Judul">
            <Input value={f.judul} onChange={(e) => setF({ ...f, judul: e.target.value })} placeholder="mis. Resume medis RI 2026/11/0012" maxLength={200} />
          </Field>
        </FormGrid>
        <Field label="Penanda tangan (DPJP / pejabat)" required hint="Hanya akun yang NIK sertifikatnya sudah didaftarkan di tab Penanda Tangan.">
          <Combobox<number> endpoint="/pengguna/options" value={f.penandatangan_id} onChange={(v) => setF({ ...f, penandatangan_id: v })} placeholder="Cari nama pengguna" />
        </Field>
        <Field label="Pasien (opsional)">
          <Combobox<number> endpoint="/pasien/options" minChars={2} value={f.pasien_id} onChange={(v) => setF({ ...f, pasien_id: v })} placeholder="Cari nama / No. RM" />
        </Field>
      </div>
    </Modal>
  );
}

function DokumenTab() {
  const { can, user } = useAuth();
  const [f, setF] = useUrlState({ status: "MENUNGGU,GAGAL,PROSES", saya: "", q: "", page: "1" });
  const { data, isLoading, error, refetch } = useDokumenTte({ ...f, page: Number(f.page) || 1 });
  const action = useTteAction();
  const confirm = useConfirm();
  const [unggah, setUnggah] = useState(false);
  const [ttd, setTtd] = useState<DokumenTte | null>(null);
  const [pass, setPass] = useState("");

  const tutupTtd = () => {
    setTtd(null);
    setPass(""); // passphrase tidak boleh tertinggal di memori komponen
  };
  const tandaTangani = async () => {
    // Cegah kirim ganda (Enter berulang saat permintaan masih berjalan → dua kali TTE di PSrE).
    if (!ttd || !pass || action.isPending) return;
    try {
      await action.mutateAsync({ path: `/tte/dokumen/${ttd.id}/tandatangani`, body: { passphrase: pass } });
      toast.success("Dokumen berhasil ditandatangani secara elektronik");
      setTtd(null);
    } catch (e) {
      toast.error(errorMessage(e), { duration: 8000 });
    } finally {
      setPass("");
    }
  };
  const batal = async (d: DokumenTte) => {
    const r = await confirm({ title: `Batalkan "${d.judul}"?`, tone: "danger", confirmText: "Batalkan", reason: true, reasonLabel: "Alasan" });
    if (!r || typeof r !== "object") return;
    try {
      await action.mutateAsync({ path: `/tte/dokumen/${d.id}/batal`, body: { alasan: r.reason } });
      toast.success("Dokumen dibatalkan");
    } catch (e) {
      toastGagal(e);
    }
  };

  const columns: Column<DokumenTte>[] = [
    {
      key: "judul",
      header: "Dokumen",
      cell: (d) => (
        <div>
          <div className="font-semibold">{d.judul}</div>
          <div className="text-xs text-muted">
            {LABEL_JENIS[d.jenis]}
            {d.pasien_nama && ` · ${d.pasien_nama} (RM ${d.no_rm})`}
          </div>
        </div>
      ),
    },
    { key: "ttd", header: "Penanda tangan", cell: (d) => d.penandatangan_nama ?? "-", hideOnMobile: true },
    { key: "waktu", header: "Waktu", cell: (d) => tanggalJam(d.ditandatangani_at ?? d.created_at), hideOnMobile: true },
    {
      key: "status",
      header: "Status",
      cell: (d) => (
        <div>
          <StatusBadge status={d.status} map={STATUS_DOK} />
          {d.status === "GAGAL" && d.pesan && <div className="mt-0.5 max-w-xs text-[11px] text-danger">{d.pesan}</div>}
        </div>
      ),
    },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (d) => (
        <div className="flex justify-end gap-1">
          {["MENUNGGU", "GAGAL"].includes(d.status) && d.penandatangan_id === user?.id && can("tte.tandatangan") && (
            <Button size="sm" icon={<PenLine />} onClick={() => setTtd(d)}>
              Tanda tangani
            </Button>
          )}
          {d.status === "DITANDATANGANI" && (
            <a href={`/api/v1/tte/dokumen/${d.id}/berkas?versi=ttd`}>
              <Button size="sm" variant="ghost" icon={<Download />}>
                PDF TTE
              </Button>
            </a>
          )}
          {["MENUNGGU", "GAGAL"].includes(d.status) && can("tte.unggah", "tte.kelola") && (
            <Button size="sm" variant="ghost" onClick={() => batal(d)}>
              Batal
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Status" className="w-52">
            <Select
              value={f.status}
              onChange={(e) => setF({ status: e.target.value, page: "1" })}
              options={[{ value: "MENUNGGU,GAGAL,PROSES", label: "Belum ditandatangani" }, ...Object.entries(STATUS_DOK).map(([value, v]) => ({ value, label: v.label })), { value: "", label: "Semua" }]}
            />
          </Field>
          <SearchInput value={f.q} onChange={(q) => setF({ q, page: "1" })} placeholder="Judul / pasien" className="w-full sm:w-56" />
          <Switch checked={f.saya === "1"} onChange={(v) => setF({ saya: v ? "1" : "", page: "1" })} label="Ditujukan ke saya" />
          {can("tte.unggah", "tte.kelola") && (
            <Button className="ml-auto" icon={<Plus />} onClick={() => setUnggah(true)}>
              Unggah PDF
            </Button>
          )}
        </div>
      </Card>
      <Card padded={false}>
        <DataTable columns={columns} rows={data?.rows} rowKey={(d) => d.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} empty="Tidak ada dokumen" />
        <Pagination meta={data?.meta} onPageChange={(p) => setF({ page: String(p) })} className="p-4" />
      </Card>
      <UnggahModal open={unggah} onOpenChange={setUnggah} />
      <Modal
        open={Boolean(ttd)}
        onOpenChange={(o) => {
          if (!o) tutupTtd();
        }}
        title="Tanda tangani dokumen"
        description={ttd?.judul}
        footer={
          <>
            <Button variant="ghost" onClick={tutupTtd}>
              Batal
            </Button>
            <Button icon={<FileSignature />} loading={action.isPending} disabled={!pass} onClick={tandaTangani}>
              Tanda tangani
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Alert tone="warning">Passphrase sertifikat elektronik Anda hanya diteruskan ke PSrE dan tidak disimpan. Salah berulang kali dapat mengunci sertifikat di PSrE.</Alert>
          <Field label="Passphrase" required>
            <Input type="password" autoComplete="off" value={pass} onChange={(e) => setPass(e.target.value)} onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  tandaTangani();
                }
              }} />
          </Field>
        </div>
      </Modal>
    </div>
  );
}

function VerifikasiTab() {
  const action = useTteAction();
  const [hasil, setHasil] = useState<HasilVerifikasi | null>(null);
  const periksa = async (file: File | undefined) => {
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    try {
      setHasil((await action.mutateAsync({ path: "/tte/verifikasi", body: fd })) as HasilVerifikasi);
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card>
        <CardHeader title="Periksa keaslian PDF" description="Hash SHA-256 dicocokkan dengan dokumen yang ditandatangani lewat SIMRS ini, lalu (bila integrasi aktif) tanda tangan & sertifikat diperiksa PSrE." />
        <Input
          type="file"
          accept="application/pdf"
          disabled={action.isPending}
          onChange={(e) => {
            void periksa(e.target.files?.[0]);
            e.target.value = ""; // berkas yang sama bisa diperiksa ulang
          }}
        />
      </Card>
      {hasil && (
        <Card>
          <CardHeader title="Hasil verifikasi" />
          <div className="space-y-3 text-sm">
            {hasil.terdaftar && hasil.dokumen ? (
              <Alert tone="success" title="Dokumen terbitan RS ini">
                {hasil.dokumen.judul} — ditandatangani {hasil.dokumen.penandatangan_nama} ({hasil.dokumen.provider}) {tanggalJam(hasil.dokumen.ditandatangani_at)}
              </Alert>
            ) : (
              <Alert tone="warning" title="Tidak cocok dengan dokumen bertanda tangan di SIMRS">Berkas berbeda (atau sudah diubah) dari PDF hasil TTE yang tercatat.</Alert>
            )}
            {hasil.psre ? (
              hasil.psre.galat ? (
                <Alert tone="danger" title="Verifikasi PSrE gagal">{hasil.psre.galat}</Alert>
              ) : (
                <Alert tone={hasil.psre.valid ? "success" : "danger"} title={hasil.psre.valid ? "Tanda tangan valid (PSrE)" : "Tanda tangan tidak valid / tidak ada"}>
                  {hasil.psre.ringkasan}
                  {hasil.psre.penandatangan?.map((p, i) => (
                    <div key={i}>
                      • {p.nama} {p.waktu && `— ${p.waktu}`}
                    </div>
                  ))}
                </Alert>
              )
            ) : (
              !hasil.integrasi_aktif && <p className="text-muted">Integrasi TTE belum aktif — verifikasi PSrE dilewati.</p>
            )}
            <p className="break-all font-mono text-[11px] text-subtle">SHA-256: {hasil.hash}</p>
          </div>
        </Card>
      )}
    </div>
  );
}

function PenandaTanganTab({ boleh }: { boleh: boolean }) {
  const { data = [], isLoading, error, refetch } = usePenandaTangan();
  const action = useTteAction();
  // `nama` hanya untuk label pengguna saat mengubah data yang sudah terdaftar (klik baris).
  const [baru, setBaru] = useState<{ pengguna_id: number | null; nik: string; provider: string; aktif: boolean; nama?: string; nikSamaran?: string | null } | null>(null);
  const simpan = async () => {
    if (!baru?.pengguna_id || !/^\d{16}$/.test(baru.nik)) return toast.error("Pilih pengguna & isi NIK 16 digit");
    try {
      const { nama: _nama, nikSamaran: _samaran, ...body } = baru;
      await action.mutateAsync({ method: "put", path: "/tte/penanda-tangan", body });
      toast.success("Tersimpan");
      setBaru(null);
    } catch (e) {
      // Pesan + alasan spesifik per kolom (mis. "nik: NIK tidak valid").
      toastGagal(e);
    }
  };
  const cek = async (p: PenandaTangan) => {
    try {
      const r = (await action.mutateAsync({ path: `/tte/penanda-tangan/${p.pengguna_id}/cek` })) as { aktif: boolean; pesan: string };
      toast[r.aktif ? "success" : "warning"](`${p.nama}: ${r.pesan}`);
    } catch (e) {
      toastGagal(e);
    }
  };
  const columns: Column<PenandaTangan>[] = [
    { key: "nama", header: "Pengguna", cell: (p) => `${p.nama} (${p.username})` },
    { key: "nik", header: "NIK sertifikat", cell: (p) => <span className="font-mono">{p.nik}</span> },
    { key: "provider", header: "PSrE", cell: (p) => <Badge tone="info">{p.provider}</Badge> },
    { key: "status", header: "Status sertifikat", cell: (p) => (p.status_psre ? `${p.status_psre} · ${tanggalJam(p.dicek_at)}` : "-"), hideOnMobile: true },
    { key: "aktif", header: "Aktif", cell: (p) => (p.aktif ? "Ya" : "Tidak") },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (p) =>
        boleh ? (
          <Button
            size="sm"
            variant="ghost"
            icon={<BadgeCheck />}
            onClick={(e) => {
              e.stopPropagation(); // jangan ikut membuka form ubah (klik baris)
              void cek(p);
            }}
          >
            Cek
          </Button>
        ) : null,
    },
  ];
  return (
    <div className="space-y-4">
      <Alert tone="info">
        NIK harus sama dengan NIK pada sertifikat elektronik PSrE (BSrE untuk RS pemerintah). Pendaftaran sertifikat dilakukan penanda tangan di portal PSrE; SIMRS hanya menyimpan pemetaan akun → NIK.
      </Alert>
      {boleh && (
        <Button icon={<Plus />} onClick={() => setBaru({ pengguna_id: null, nik: "", provider: "BSRE", aktif: true })}>
          Daftarkan penanda tangan
        </Button>
      )}
      <Card padded={false}>
        <DataTable
          columns={columns}
          rows={data}
          rowKey={(p) => p.pengguna_id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={() => refetch()}
          empty="Belum ada penanda tangan terdaftar"
          // Klik baris → ubah NIK / PSrE / nonaktifkan (simpan = upsert per pengguna).
          onRowClick={boleh ? (p) => setBaru({ pengguna_id: p.pengguna_id, nik: "", nikSamaran: p.nik, provider: p.provider, aktif: Boolean(p.aktif), nama: `${p.nama} (${p.username})` }) : undefined}
        />
      </Card>
      <Modal
        onSubmit={simpan}
        open={Boolean(baru)}
        onOpenChange={(o) => !o && setBaru(null)}
        title="Penanda tangan"
        footer={
          <>
            <Button variant="ghost" onClick={() => setBaru(null)}>
              Batal
            </Button>
            <Button type="submit" loading={action.isPending}>
              Simpan
            </Button>
          </>
        }
      >
        {baru && (
          <div className="space-y-4">
            <Field label="Pengguna" required>
              <Combobox<number> endpoint="/pengguna/options" value={baru.pengguna_id} initialLabel={baru.nama} disabled={Boolean(baru.nama)} onChange={(v) => setBaru({ ...baru, pengguna_id: v })} />
            </Field>
            <FormGrid cols={2}>
              <Field label="NIK (sesuai sertifikat)" required hint={baru.nikSamaran ? `Terdaftar ${baru.nikSamaran} — ketik ulang NIK lengkap (disamarkan demi privasi)` : undefined}>
                <Input inputMode="numeric" maxLength={16} value={baru.nik} onChange={(e) => setBaru({ ...baru, nik: e.target.value.replace(/\D/g, "") })} />
              </Field>
              <Field label="PSrE">
                <Select value={baru.provider} onChange={(e) => setBaru({ ...baru, provider: e.target.value })} options={["BSRE", "PERURI", "PRIVY", "VIDA", "LAINNYA"].map((v) => ({ value: v, label: v }))} />
              </Field>
            </FormGrid>
            <Switch checked={baru.aktif} onChange={(v) => setBaru({ ...baru, aktif: v })} label="Aktif" />
          </div>
        )}
      </Modal>
    </div>
  );
}

export function TtePage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "dokumen" });
  return (
    <div className="space-y-6">
      <PageHeader
        title="Tanda Tangan Elektronik"
        description="TTE tersertifikasi (PP 71/2019; Permenkes 24/2022 Ps. 31) untuk resume medis, ringkasan pulang & surat — wajib pada dokumen klaim JKN berbasis RME. Penyedia diatur di Konsol Sistem → Integrasi (TTE)."
      />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "dokumen", label: "Dokumen", icon: <FileSignature /> },
          { value: "verifikasi", label: "Verifikasi", icon: <ShieldCheck /> },
          { value: "penanda", label: "Penanda Tangan", icon: <UserCheck />, hidden: !can("tte.unggah", "tte.kelola") },
          { value: "satusehat", label: "SATUSEHAT", icon: <CloudUpload />, hidden: !can("tte.lihat", "tte.kelola", "tte.unggah", "satusehat_interop.lihat") },
        ]}
      >
        <TabPanel value="dokumen" className="pt-5">
          <DokumenTab />
        </TabPanel>
        <TabPanel value="verifikasi" className="pt-5">
          <VerifikasiTab />
        </TabPanel>
        <TabPanel value="penanda" className="pt-5">
          <PenandaTanganTab boleh={can("tte.kelola")} />
        </TabPanel>
        <TabPanel value="satusehat" className="pt-5">
          <SatusehatTteTab />
        </TabPanel>
      </Tabs>
    </div>
  );
}

