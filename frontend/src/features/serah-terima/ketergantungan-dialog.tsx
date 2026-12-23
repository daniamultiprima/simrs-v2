"use client";

/**
 * PENILAIAN KETERGANTUNGAN PASIEN (Douglas / tingkat perawatan diri Orem) per shift.
 * Kategori dihitung ulang oleh server dengan aturan yang sama: kelompok dengan kriteria terpenuhi
 * terbanyak; seri → kategori ketergantungan lebih tinggi.
 */
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal as fmtTanggal, tanggalJam } from "@/lib/format";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Checkbox, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { KATEGORI, LABEL_PERIODE, useInstrumen, useRiwayatKetergantungan, type InstrumenKetergantungan, type Kategori, type PenilaianKetergantungan, type ShiftDinas } from "./api";

const URUT: Kategori[] = ["MINIMAL", "PARSIAL", "TOTAL"];

/** Pratinjau kategori (aturan sama dengan backend ketergantungan.calc.js). */
export function kategoriDari(kriteria: string[], peta: Map<string, Kategori>): Kategori | null {
  if (!kriteria.length) return null;
  const n: Record<Kategori, number> = { MINIMAL: 0, PARSIAL: 0, TOTAL: 0 };
  for (const k of kriteria) {
    const kat = peta.get(k);
    if (kat) n[kat] += 1;
  }
  let pilih: Kategori = "MINIMAL";
  for (const k of URUT) if (n[k] > n[pilih] || (n[k] === n[pilih] && URUT.indexOf(k) > URUT.indexOf(pilih))) pilih = k;
  return n[pilih] > 0 ? pilih : (URUT.find((k) => n[k] > 0) ?? null);
}

export function KetergantunganDialog({
  open,
  onOpenChange,
  pasien,
  tanggal,
  shift,
  onSelesai,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  pasien: { kunjungan_id: number; pasien_nama: string; no_rm: string } | null;
  tanggal: string;
  shift: ShiftDinas | null;
  onSelesai: () => void;
}) {
  const instrumen = useInstrumen(open && Boolean(pasien));
  const riwayat = useRiwayatKetergantungan(open && pasien ? pasien.kunjungan_id : null);
  // Penilaian shift ini (bila sudah ada) menjadi isian awal formulir.
  const ada = riwayat.data?.find((r) => r.tanggal === tanggal && r.shift_id === shift?.shift_id) ?? null;
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Klasifikasi ketergantungan pasien"
      description={pasien && shift ? `${pasien.pasien_nama} (RM ${pasien.no_rm}) · ${fmtTanggal(tanggal)} · shift ${shift.nama} (${LABEL_PERIODE[shift.periode]})` : undefined}
    >
      {instrumen.isLoading || riwayat.isLoading ? (
        <Spinner />
      ) : instrumen.error || riwayat.error ? (
        <ErrorState message="Data penilaian gagal dimuat" error={instrumen.error ?? riwayat.error} onRetry={() => (instrumen.error ? instrumen.refetch() : riwayat.refetch())} />
      ) : instrumen.data && pasien && shift ? (
        <FormPenilaian
          key={`${pasien.kunjungan_id}-${tanggal}-${shift.shift_id}-${ada?.updated_at ?? "baru"}`}
          instrumen={instrumen.data}
          riwayat={riwayat.data ?? []}
          ada={ada}
          kunjunganId={pasien.kunjungan_id}
          tanggal={tanggal}
          shift={shift}
          onBatal={() => onOpenChange(false)}
          onSelesai={() => {
            onOpenChange(false);
            onSelesai();
          }}
        />
      ) : null}
    </Modal>
  );
}

function FormPenilaian({
  instrumen,
  riwayat,
  ada,
  kunjunganId,
  tanggal,
  shift,
  onBatal,
  onSelesai,
}: {
  instrumen: InstrumenKetergantungan;
  riwayat: PenilaianKetergantungan[];
  ada: PenilaianKetergantungan | null;
  kunjunganId: number;
  tanggal: string;
  shift: ShiftDinas;
  onBatal: () => void;
  onSelesai: () => void;
}) {
  const [pilih, setPilih] = useState<string[]>(ada?.kriteria ?? []);
  const [catatan, setCatatan] = useState(ada?.catatan ?? "");
  const [err, setErr] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const peta = new Map(instrumen.kriteria.map((k) => [k.kode, k.kategori] as const));
  const pratinjau = kategoriDari(pilih, peta);
  const toggle = (kode: string) => setPilih((p) => (p.includes(kode) ? p.filter((x) => x !== kode) : [...p, kode]));

  const simpan = async () => {
    if (!pilih.length) return setErr({ kriteria: "Centang minimal satu kriteria" });
    setLoading(true);
    try {
      const r = await api.put<{ kategori: Kategori }>(`/serah-terima/ketergantungan/kunjungan/${kunjunganId}`, { tanggal, shift_id: shift.shift_id, kriteria: pilih, catatan: catatan.trim() || null });
      toast.success(`Ketergantungan ${KATEGORI[r.kategori].label.toLowerCase()} tersimpan`);
      onSelesai();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <Alert tone="info">
        Centang semua kriteria yang terpenuhi pada shift ini. Kategori = kelompok dengan kriteria terbanyak; bila seri dipilih kategori ketergantungan lebih tinggi.
        {ada && <span className="mt-1 block text-xs">Sudah dinilai {tanggalJam(ada.updated_at)} oleh {ada.penilai_nama} — simpan untuk memperbarui.</span>}
      </Alert>
      <Field label="Kriteria terpenuhi" required error={err.kriteria}>
        <div className="grid gap-4 md:grid-cols-3">
          {URUT.map((kat) => (
            <div key={kat} className="space-y-2 rounded-lg border border-border p-3">
              <Badge tone={KATEGORI[kat].tone}>{instrumen.label[kat]}</Badge>
              {instrumen.kriteria
                .filter((k) => k.kategori === kat)
                .map((k) => (
                  <Checkbox key={k.kode} checked={pilih.includes(k.kode)} onChange={() => toggle(k.kode)} label={<span className="text-sm">{k.teks}</span>} />
                ))}
            </div>
          ))}
        </div>
      </Field>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">Hasil:</span>
        {pratinjau ? <Badge tone={KATEGORI[pratinjau].tone}>{KATEGORI[pratinjau].label} care</Badge> : <span className="text-muted">belum ada kriteria dipilih</span>}
        {pratinjau && <span className="text-xs text-muted">koefisien Douglas shift {LABEL_PERIODE[shift.periode].toLowerCase()}: {instrumen.koefisien[pratinjau][shift.periode].toLocaleString("id-ID")}</span>}
      </div>
      <Field label="Catatan" error={err.catatan}>
        <Textarea value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={500} rows={2} />
      </Field>
      {riwayat.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase text-muted">Riwayat penilaian</p>
          <ul className="max-h-40 space-y-1 overflow-y-auto text-sm">
            {riwayat.slice(0, 12).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2">
                <span className="text-muted">
                  {fmtTanggal(r.tanggal)} · {r.shift_nama}
                </span>
                <Badge tone={KATEGORI[r.kategori].tone}>{KATEGORI[r.kategori].label}</Badge>
                <span className="text-xs text-muted">{r.penilai_nama}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button variant="ghost" onClick={onBatal}>
          Batal
        </Button>
        <Button loading={loading} onClick={simpan}>
          Simpan penilaian
        </Button>
      </div>
    </div>
  );
}
