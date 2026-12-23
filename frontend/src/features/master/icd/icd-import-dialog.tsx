"use client";

/**
 * DIALOG IMPOR ICD — pratinjau dulu, baru simpan (payload yang sama dikirim dua kali).
 *
 * Sumber yang didukung:
 *  - Data bawaan ICD-9-CM (CMS v32, domain publik)
 *  - Ekspor E-Klaim / iDRG (code, description/str, system, validcode, accpdx, asterisk, im)
 *  - CSV WHO / Kemenkes (kode;judul), berkas CMS "KODE judul", TSV, berkas .gz
 */
import { useState } from "react";
import { toast } from "sonner";
import { FileText, RotateCcw, Upload } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { angka } from "@/lib/format";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { Alert } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { FileDropzone } from "@/components/media/file-dropzone";
import { useIcdImpor, type HasilImpor, type ImporPayload, type JenisIcd } from "./api";

const FORMAT_OPTS = [
  { value: "auto", label: "Otomatis (dikenali dari isi)" },
  { value: "eklaim", label: "Ekspor E-Klaim / iDRG" },
  { value: "csv", label: "CSV / TSV umum (WHO, Kemenkes)" },
  { value: "cms", label: "Teks CMS \"KODE judul\"" },
];

export function RingkasanImpor({ h }: { h: HasilImpor }) {
  const item = (label: string, v: number, tone?: "success" | "warning" | "danger" | "info") => (
    <div className="rounded-xl border border-border px-3 py-2">
      <p className="text-xs text-muted">{label}</p>
      <p className={`tabular text-lg font-bold ${tone === "danger" && v ? "text-danger" : tone === "warning" && v ? "text-warning" : tone === "success" ? "text-success" : ""}`}>{angka(v)}</p>
    </div>
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 text-xs">
        <Badge tone="primary">format: {h.format}</Badge>
        {h.pemisah && <Badge>pemisah: {h.pemisah === ";" ? "titik koma" : h.pemisah === "," ? "koma" : h.pemisah}</Badge>}
        <Badge>judul: {h.bahasa === "en" ? "Inggris → nama_en" : "Indonesia"}</Badge>
        <Badge>sumber: {h.sumber}</Badge>
        {h.versi && <Badge>versi: {h.versi}</Badge>}
        {h.sistem.dipakai && <Badge tone="info">sistem: {h.sistem.dipakai}</Badge>}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {item("Baris valid", h.valid, "success")}
        {item("Kode baru", h.baru, "info")}
        {item("Sudah ada (diperbarui)", h.diperbarui)}
        {item("Nama lokal dipertahankan", h.nama_dipertahankan)}
        {item("Dilewati (blok/sistem lain)", h.dilewati)}
        {item("Duplikat di berkas", h.duplikat, "warning")}
        {item("Galat", h.galat, "danger")}
        {item("Nama dipotong (> 255)", h.nama_dipotong, "warning")}
      </div>
      {Object.keys(h.sistem.tersedia).length > 1 && (
        <p className="text-xs text-muted">
          Berkas memuat beberapa sistem kode: {Object.entries(h.sistem.tersedia).map(([s, n]) => `${s} (${angka(n)})`).join(", ")}. Hanya <b>{h.sistem.dipakai}</b> yang diimpor — ubah di kolom &quot;Sistem&quot; bila perlu.
        </p>
      )}
      {h.daftar_galat.length > 0 && (
        <div className="max-h-32 overflow-y-auto rounded-xl border border-danger/30 bg-danger-soft/40 p-3 text-xs">
          {h.daftar_galat.slice(0, 50).map((g, i) => (
            <p key={i}>
              {g.baris ? `Baris ${g.baris}: ` : ""}
              {g.pesan}
            </p>
          ))}
        </div>
      )}
      {h.contoh.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-xs">
            <thead className="bg-surface-2 text-left text-muted">
              <tr>
                <th className="px-3 py-2">Kode</th>
                <th className="px-3 py-2">Judul di berkas</th>
                <th className="px-3 py-2">Flag</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {h.contoh.slice(0, 10).map((r) => (
                <tr key={r.kode} className="border-t border-border">
                  <td className="tabular px-3 py-1.5 font-semibold">{r.kode}</td>
                  <td className="px-3 py-1.5">{r.nama}</td>
                  <td className="px-3 py-1.5">
                    <FlagBadges r={r} />
                  </td>
                  <td className="px-3 py-1.5">{r.ada ? <Badge>ada</Badge> : <Badge tone="info">baru</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Lencana flag koding (dipakai juga di tabel master). */
export function FlagBadges({ r }: { r: { validcode?: number | null; accpdx?: string | null; asterisk?: number | null; dagger?: number | null; jenis_kelamin?: string | null; penyebab_luar?: number | null; im?: number | null } }) {
  return (
    <span className="flex flex-wrap gap-1">
      {Number(r.validcode) === 0 && r.validcode !== null && <Badge tone="warning">kategori</Badge>}
      {r.asterisk ? <Badge tone="warning">*</Badge> : null}
      {r.dagger ? <Badge tone="info">†</Badge> : null}
      {r.accpdx === "N" && <Badge tone="danger">bukan utama</Badge>}
      {r.penyebab_luar ? <Badge tone="neutral">penyebab luar</Badge> : null}
      {r.jenis_kelamin && <Badge tone="info">{r.jenis_kelamin === "L" ? "♂ L" : "♀ P"}</Badge>}
      {r.im ? <Badge tone="primary">IM</Badge> : null}
    </span>
  );
}

export function IcdImportDialog({ open, onOpenChange, jenis: jenisAwal, bawaanTersedia }: { open: boolean; onOpenChange: (o: boolean) => void; jenis: JenisIcd; bawaanTersedia: boolean }) {
  const [jenis, setJenis] = useState<JenisIcd>(jenisAwal);
  const [sumber, setSumber] = useState<"berkas" | "bawaan">("berkas");
  const [file, setFile] = useState<File | null>(null);
  const [format, setFormat] = useState<ImporPayload["format"]>("auto");
  const [sistem, setSistem] = useState("");
  const [bahasa, setBahasa] = useState<"" | "id" | "en">("");
  const [timpa, setTimpa] = useState(false);
  const [kolom, setKolom] = useState({ kode: "", nama: "" });
  const [hasil, setHasil] = useState<HasilImpor | null>(null);
  const impor = useIcdImpor();

  const reset = () => {
    setHasil(null);
    impor.reset();
  };
  const payload: ImporPayload =
    sumber === "bawaan" ? { jenis: "icd9cm", format: "bawaan", timpa_nama: timpa } : { jenis, format, file, sistem, bahasa, timpa_nama: timpa, kolom };

  const jalankan = async (mode: "preview" | "commit") => {
    try {
      const r = await impor.mutateAsync({ payload, mode });
      setHasil(r);
      if (mode === "commit") {
        toast.success(`Impor selesai: ${angka(r.baru)} kode baru, ${angka(r.diperbarui)} diperbarui`);
        onOpenChange(false);
        reset();
        setFile(null);
      }
    } catch (e) {
      toastGagal(e);
    }
  };

  const bisaPreview = sumber === "bawaan" || Boolean(file);

  return (
    <Modal
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) reset();
      }}
      size="lg"
      title="Impor master ICD"
      description="Pratinjau dulu — tidak ada data yang disimpan sampai Anda menekan Simpan impor."
      footer={
        <>
          {hasil && (
            <Button variant="ghost" icon={<RotateCcw />} onClick={reset}>
              Ubah pengaturan
            </Button>
          )}
          {!hasil ? (
            <Button icon={<FileText />} onClick={() => jalankan("preview")} disabled={!bisaPreview} loading={impor.isPending}>
              Pratinjau
            </Button>
          ) : (
            <Button icon={<Upload />} onClick={() => jalankan("commit")} disabled={!hasil.valid} loading={impor.isPending}>
              Simpan impor ({angka(hasil.valid)} kode)
            </Button>
          )}
        </>
      }
    >
      {hasil ? (
        <RingkasanImpor h={hasil} />
      ) : (
        <div className="space-y-4">
          <FormGrid>
            <Field label="Sumber data">
              <Select
                value={sumber}
                onChange={(e) => setSumber(e.target.value as "berkas" | "bawaan")}
                options={[
                  { value: "berkas", label: "Unggah berkas" },
                  ...(bawaanTersedia ? [{ value: "bawaan", label: "Data bawaan ICD-9-CM (CMS v32, domain publik)" }] : []),
                ]}
              />
            </Field>
            {sumber === "berkas" && (
              <Field label="Jenis kode">
                <Select value={jenis} onChange={(e) => setJenis(e.target.value as JenisIcd)} options={[{ value: "icd10", label: "ICD-10 (diagnosis)" }, { value: "icd9cm", label: "ICD-9-CM (prosedur)" }]} />
              </Field>
            )}
          </FormGrid>

          {sumber === "bawaan" ? (
            <Alert tone="info" title="ICD-9-CM Volume 3 versi 32 (CMS/NCHS, Amerika Serikat)">
              3.882 kode prosedur valid, judul bahasa Inggris (disimpan di nama_en). Domain publik — lihat backend/database/data/ICD9CM-LISENSI.txt. Nama Indonesia yang sudah ada tetap dipakai.
            </Alert>
          ) : (
            <>
              <FileDropzone accept=".txt,.csv,.tsv,.tab,.gz,.dat" maxSizeMb={15} onFiles={(f) => setFile(f[0] ?? null)} />
              {file && <p className="text-sm">Berkas: <b>{file.name}</b></p>}
              <FormGrid>
                <Field label="Format" hint="Excel: simpan dulu sebagai CSV (UTF-8)">
                  <Select value={format} onChange={(e) => setFormat(e.target.value as ImporPayload["format"])} options={FORMAT_OPTS} />
                </Field>
                <Field label="Bahasa judul" hint="Inggris → juga disimpan di nama_en">
                  <Select value={bahasa} onChange={(e) => setBahasa(e.target.value as "" | "id" | "en")} options={[{ value: "", label: "Otomatis (E-Klaim/CMS = Inggris)" }, { value: "id", label: "Indonesia" }, { value: "en", label: "Inggris" }]} />
                </Field>
                <Field label="Sistem (berkas E-Klaim/iDRG)" hint="Kosong = sistem terbanyak, mis. ICD_10_2010_IM">
                  <Input value={sistem} onChange={(e) => setSistem(e.target.value)} placeholder="ICD_10_2010_IM / ICD_10_2010" />
                </Field>
                <Field label="Pemetaan kolom (opsional)" hint="Nama header atau nomor kolom (mulai 0)">
                  <div className="flex gap-2">
                    <Input value={kolom.kode} onChange={(e) => setKolom({ ...kolom, kode: e.target.value })} placeholder="kolom kode" />
                    <Input value={kolom.nama} onChange={(e) => setKolom({ ...kolom, nama: e.target.value })} placeholder="kolom nama" />
                  </div>
                </Field>
              </FormGrid>
            </>
          )}
          <Checkbox
            checked={timpa}
            onChange={(e) => setTimpa(e.target.checked)}
            label="Timpa nama yang sudah ada dengan judul dari berkas (nama yang pernah diubah RS tetap dipertahankan)"
          />
        </div>
      )}
    </Modal>
  );
}
