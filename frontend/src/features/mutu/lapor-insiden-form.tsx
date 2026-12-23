"use client";

/**
 * FORM LAPOR INSIDEN — wajib bisa diisi semua petugas (budaya keselamatan, tanpa menyalahkan).
 * Pelapor boleh memilih tampil anonim; identitas tetap tersimpan untuk keperluan audit.
 * Laporkan sesegera mungkin (idealnya ≤ 2×24 jam setelah kejadian).
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Send, ShieldCheck } from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { toInputDateTime } from "@/lib/format";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select, Textarea, Checkbox } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Alert } from "@/components/ui/feedback";
import { GRADING_CLS, JENIS_IKP, gradingLokal, useMatriks, useMutuMutation, type Ikp } from "./api";
import { MatriksGrading } from "./matriks-grading";
import { FormError } from "@/components/ui/form-error";

const TINDAKAN_OLEH = [
  { value: "TIM", label: "Tim" },
  { value: "DOKTER", label: "Dokter" },
  { value: "PERAWAT", label: "Perawat" },
  { value: "PETUGAS_LAIN", label: "Petugas lainnya" },
];
const PELAPOR_PERTAMA = [
  { value: "KARYAWAN", label: "Karyawan (dokter/perawat/petugas)" },
  { value: "PASIEN", label: "Pasien" },
  { value: "KELUARGA", label: "Keluarga / pendamping pasien" },
  { value: "PENGUNJUNG", label: "Pengunjung" },
  { value: "LAINNYA", label: "Lainnya" },
];
const KATEGORI = ["Kesalahan obat", "Pasien jatuh", "Identifikasi pasien", "Prosedur / tindakan", "Infeksi", "Transfusi", "Alat medis", "Dokumentasi", "Komunikasi", "Lainnya"];

export function LaporInsidenForm({ onSaved }: { onSaved?: (i: Ikp) => void }) {
  const matriks = useMatriks();
  const units = useQuery({ queryKey: ["unit", "options", "all"], queryFn: () => api.get<{ value: number; label: string }[]>("/master/unit/options"), staleTime: 10 * 60_000 });
  const kosong = { jenis: "KNC" as Ikp["jenis"], tanggal_insiden: toInputDateTime(), unit_id: "", pasien_id: null as number | null, kategori: "", kronologi: "", tindakan_segera: "", tindakan_oleh: "", pelapor_pertama: "KARYAWAN", dampak: 1, probabilitas: 1, anonim: false };
  const [f, setF] = useState(kosong);
  const [err, setErr] = useState<string | null>(null);
  const [errF, setErrF] = useState<Record<string, string>>({});
  const [terkirim, setTerkirim] = useState<Ikp | null>(null);
  const simpan = useMutuMutation((b: Record<string, unknown>) => api.post<Ikp>("/mutu/ikp", b));
  const grading = gradingLokal(matriks.data?.matriks, f.dampak, f.probabilitas, f.jenis);

  const submit = async () => {
    setErr(null);
    // Validasi semua kolom sekaligus → pesan di bawah tiap kolom (bukan satu per satu).
    const salah: Record<string, string> = {};
    if (!f.tanggal_insiden) salah.tanggal_insiden = "Waktu kejadian wajib diisi";
    else if (f.tanggal_insiden > toInputDateTime()) salah.tanggal_insiden = "Waktu kejadian tidak boleh di masa depan";
    if (!f.unit_id) salah.unit_id = "Lokasi (unit) kejadian wajib dipilih";
    if (!f.kronologi.trim()) salah.kronologi = "Kronologi kejadian wajib diisi";
    setErrF(salah);
    if (Object.keys(salah).length) return setErr("Lengkapi kolom yang ditandai");
    try {
      const r = await simpan.mutateAsync({ ...f, unit_id: f.unit_id ? Number(f.unit_id) : undefined, kategori: f.kategori || null, tindakan_segera: f.tindakan_segera || null, tindakan_oleh: f.tindakan_oleh || null, pelapor_pertama: f.pelapor_pertama || null, tanggal_insiden: f.tanggal_insiden.replace("T", " ") });
      toast.success(`Laporan ${r.no_laporan} terkirim`);
      setTerkirim(r);
      setErrF({});
      setF(kosong);
      onSaved?.(r);
    } catch (e) {
      if (e instanceof ApiError && e.fields) setErrF(e.fields);
      setErr(e instanceof ApiError && e.fields ? Object.values(e.fields).join(" · ") : errorMessage(e));
      toastGagal(e);
    }
  };

  return (
    <Card>
      <CardHeader icon={<ShieldCheck />} title="Laporan Insiden Keselamatan Pasien" description="Laporan bersifat rahasia dan untuk pembelajaran, bukan untuk menyalahkan individu." />
      {terkirim && (
        <Alert tone="success" title={`Terima kasih — laporan ${terkirim.no_laporan} sudah diterima`} className="mb-4">
          Tim Keselamatan Pasien akan memverifikasi & menindaklanjuti.
        </Alert>
      )}
      {err && <FormError className="mb-4">{err}</FormError>}
      <div className="space-y-4">
        <FormGrid cols={3}>
          <Field label="Jenis insiden" required>
            <Select value={f.jenis} onChange={(e) => setF((p) => ({ ...p, jenis: e.target.value as Ikp["jenis"] }))} options={Object.entries(JENIS_IKP).map(([v, l]) => ({ value: v, label: l }))} />
          </Field>
          <Field label="Waktu kejadian" required error={errF.tanggal_insiden}>
            <Input type="datetime-local" value={f.tanggal_insiden} max={toInputDateTime()} onChange={(e) => setF((p) => ({ ...p, tanggal_insiden: e.target.value }))} />
          </Field>
          <Field label="Lokasi (unit)" required error={errF.unit_id}>
            <Select value={f.unit_id} onChange={(e) => setF((p) => ({ ...p, unit_id: e.target.value }))} placeholder="— Pilih —" options={units.data ?? []} />
          </Field>
          <Field label="Kategori">
            <Select value={f.kategori} onChange={(e) => setF((p) => ({ ...p, kategori: e.target.value }))} placeholder="— Pilih —" options={KATEGORI.map((k) => ({ value: k, label: k }))} />
          </Field>
          <Field label="Pasien terkait (opsional)">
            <Combobox endpoint="/pasien/options" minChars={2} value={f.pasien_id} onChange={(v) => setF((p) => ({ ...p, pasien_id: v as number | null }))} placeholder="Cari pasien" />
          </Field>
        </FormGrid>
        <Field label="Kronologi kejadian" required error={errF.kronologi} hint="Tuliskan fakta: apa, kapan, di mana, bagaimana. Hindari menyebut nama petugas.">
          <Textarea rows={4} maxLength={5000} value={f.kronologi} onChange={(e) => setF((p) => ({ ...p, kronologi: e.target.value }))} />
        </Field>
        <Field label="Tindakan segera yang dilakukan">
          <Textarea rows={2} maxLength={3000} value={f.tindakan_segera} onChange={(e) => setF((p) => ({ ...p, tindakan_segera: e.target.value }))} />
        </Field>
        <FormGrid cols={2}>
          <Field label="Tindakan dilakukan oleh">
            <Select value={f.tindakan_oleh} onChange={(e) => setF((p) => ({ ...p, tindakan_oleh: e.target.value }))} placeholder="— Pilih —" options={TINDAKAN_OLEH} />
          </Field>
          <Field label="Orang pertama yang melaporkan">
            <Select value={f.pelapor_pertama} onChange={(e) => setF((p) => ({ ...p, pelapor_pertama: e.target.value }))} options={PELAPOR_PERTAMA} />
          </Field>
        </FormGrid>
        <Field label="Grading risiko" hint="Klik sel sesuai dampak & kemungkinan terulang.">
          <MatriksGrading matriks={matriks.data?.matriks} dampak={f.dampak} probabilitas={f.probabilitas} onPilih={(d, p) => setF((x) => ({ ...x, dampak: d, probabilitas: p }))} />
        </Field>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {grading && <span className={`rounded-lg px-3 py-1 text-sm font-bold ${GRADING_CLS[grading]}`}>Grading: {grading}</span>}
            <Checkbox checked={f.anonim} onChange={(e) => setF((p) => ({ ...p, anonim: e.target.checked }))} label="Tampilkan sebagai anonim" />
          </div>
          <Button icon={<Send />} loading={simpan.isPending} onClick={submit}>
            Kirim laporan
          </Button>
        </div>
      </div>
    </Card>
  );
}
