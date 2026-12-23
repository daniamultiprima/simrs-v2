"use client";

/**
 * KELAYAKAN & PENERBITAN SRB (Program Rujuk Balik) dari kunjungan JKN.
 *
 *  - usePrbSaran(kunjunganId): saran lokal — diagnosis masuk program PRB? (tanpa memanggil BPJS)
 *  - PrbDialog: form SRB terisi otomatis (No. SEP, No. kartu, program PRB, DPJP, alamat);
 *    dokter/petugas melengkapi obat PRB (kode obat dari referensi obat PRB VClaim).
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, Spinner } from "@/components/ui/feedback";
import { BpjsErrorState } from "./components";

export type PrbSaran = {
  layak: boolean;
  diagnosa: string | null;
  program: { kode: string; nama: string } | null;
  noSrb: string | null;
  noSep: string | null;
  noKartu: string | null;
  kodeDPJP: string | null;
  alamat: string | null;
};

export function usePrbSaran(kunjunganId: number | null | undefined, enabled = true) {
  return useQuery({
    queryKey: ["bpjs", "prb-saran", kunjunganId],
    queryFn: () => api.get<PrbSaran>(`/bpjs/prb/saran/${kunjunganId}`),
    enabled: Boolean(kunjunganId) && enabled,
    retry: false,
    staleTime: 60_000,
  });
}

type ObatPrb = { kdObat: string; nama: string; signa1: string; signa2: string; jmlObat: string };
type RefObat = { kode: string; nama: string };

/** Cari obat PRB di referensi VClaim (/referensi/obatprb/{nama}). */
function CariObatPrb({ onPilih }: { onPilih: (o: RefObat) => void }) {
  const [q, setQ] = useState("");
  const [hasil, setHasil] = useState<RefObat[] | null>(null);
  const [loading, setLoading] = useState(false);
  const cari = async () => {
    if (q.trim().length < 3) return;
    setLoading(true);
    try {
      const r = await api.get<{ list?: RefObat[] } | RefObat[]>("/bpjs/referensi/obat-prb", { q: q.trim() });
      setHasil((Array.isArray(r) ? r : r?.list) ?? []);
    } catch (e) {
      toastGagal(e);
    } finally {
      setLoading(false);
    }
  };
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void cari();
            }
          }} placeholder="Cari obat PRB (min. 3 huruf)" />
        <Button type="button" variant="outline" onClick={cari} loading={loading}>
          Cari
        </Button>
      </div>
      {hasil && (
        <div className="max-h-40 space-y-1 overflow-y-auto">
          {!hasil.length && <p className="text-xs text-muted">Tidak ditemukan.</p>}
          {hasil.map((o) => (
            <button type="button" key={o.kode} onClick={() => onPilih(o)} className="block w-full rounded-lg border border-border px-2 py-1 text-left text-sm hover:border-primary-400">
              <span className="tabular font-semibold">{o.kode}</span> · {o.nama}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function PrbDialog({ open, onOpenChange, kunjunganId, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; kunjunganId: number; onSaved?: (noSrb: string) => void }) {
  const saran = usePrbSaran(kunjunganId, open);
  if (!open) return null;
  return (
    <Modal open onOpenChange={onOpenChange} size="lg" title="Surat Rujuk Balik (PRB)" description="Pasien penyakit kronis stabil dikembalikan ke FKTP dengan obat PRB.">
      {saran.isLoading ? <Spinner /> : saran.error ? <BpjsErrorState error={saran.error} /> : saran.data ? <PrbForm saran={saran.data} kunjunganId={kunjunganId} onDone={(no) => {
            onSaved?.(no);
            onOpenChange(false);
          }} onCancel={() => onOpenChange(false)} /> : null}
    </Modal>
  );
}

function PrbForm({ saran, kunjunganId, onDone, onCancel }: { saran: PrbSaran; kunjunganId: number; onDone: (no: string) => void; onCancel: () => void }) {
  const [v, setV] = useState({ programPRB: saran.program?.kode ?? "", kodeDPJP: saran.kodeDPJP ?? "", alamat: saran.alamat ?? "", email: "", keterangan: "", saran: "" });
  const [obat, setObat] = useState<ObatPrb[]>([]);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  if (saran.noSrb) return <Alert tone="success">SRB sudah diterbitkan: {saran.noSrb}</Alert>;
  if (!saran.noSep || !saran.noKartu) return <Alert tone="warning">Kunjungan belum memiliki SEP / No. kartu BPJS.</Alert>;

  const simpan = async () => {
    setSaving(true);
    setErrors({});
    try {
      const r = await api.post<{ noSRB?: string }>("/bpjs/prb", { kunjungan_id: kunjunganId, noSep: saran.noSep, noKartu: saran.noKartu, ...v, obat: obat.map((o) => ({ kdObat: o.kdObat, signa1: o.signa1, signa2: o.signa2, jmlObat: o.jmlObat })) });
      toast.success(`SRB terbit: ${r?.noSRB ?? "-"}`);
      onDone(r?.noSRB ?? "");
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    } finally {
      setSaving(false);
    }
  };
  const ubahObat = (i: number, patch: Partial<ObatPrb>) => setObat((a) => a.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  return (
    <div className="space-y-4">
      {saran.program && (
        <Alert tone="info">
          Diagnosis {saran.diagnosa} termasuk program PRB <b>{saran.program.nama}</b> (kode {saran.program.kode}). Pastikan kondisi pasien stabil sesuai penilaian DPJP.
        </Alert>
      )}
      <FormGrid cols={2}>
        <Field label="No. SEP">
          <Input value={saran.noSep} readOnly />
        </Field>
        <Field label="No. kartu">
          <Input value={saran.noKartu} readOnly />
        </Field>
        <Field label="Program PRB (kode)" required error={errors.programPRB} hint="01 DM, 02 Hipertensi, 03 Asma, 04 Jantung, 05 PPOK, 06 Skizofrenia, 07 Stroke, 08 Epilepsi, 09 SLE">
          <Input value={v.programPRB} onChange={(e) => setV({ ...v, programPRB: e.target.value })} />
        </Field>
        <Field label="Kode DPJP" required error={errors.kodeDPJP}>
          <Input value={v.kodeDPJP} onChange={(e) => setV({ ...v, kodeDPJP: e.target.value })} />
        </Field>
        <Field label="Alamat" required error={errors.alamat} className="sm:col-span-2">
          <Input value={v.alamat} onChange={(e) => setV({ ...v, alamat: e.target.value })} />
        </Field>
        <Field label="Email" error={errors.email}>
          <Input type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} />
        </Field>
        <Field label="Keterangan">
          <Input value={v.keterangan} onChange={(e) => setV({ ...v, keterangan: e.target.value })} />
        </Field>
        <Field label="Saran untuk FKTP" className="sm:col-span-2">
          <Textarea rows={2} value={v.saran} onChange={(e) => setV({ ...v, saran: e.target.value })} />
        </Field>
      </FormGrid>
      <div className="space-y-2">
        <p className="text-sm font-bold">Obat PRB {errors.obat && <span className="text-danger">— {errors.obat}</span>}</p>
        <CariObatPrb onPilih={(o) => setObat((a) => (a.some((x) => x.kdObat === o.kode) ? a : [...a, { kdObat: o.kode, nama: o.nama, signa1: "1", signa2: "1", jmlObat: "30" }]))} />
        {obat.map((o, i) => (
          <div key={o.kdObat} className="grid grid-cols-[1fr_64px_64px_80px_36px] items-center gap-2">
            <span className="truncate text-sm">
              <b className="tabular">{o.kdObat}</b> {o.nama}
            </span>
            <Input aria-label="Signa (kali)" value={o.signa1} onChange={(e) => ubahObat(i, { signa1: e.target.value })} />
            <Input aria-label="Signa (dosis)" value={o.signa2} onChange={(e) => ubahObat(i, { signa2: e.target.value })} />
            <Input aria-label="Jumlah" value={o.jmlObat} onChange={(e) => ubahObat(i, { jmlObat: e.target.value })} />
            <Button type="button" size="icon" variant="danger-ghost" onClick={() => setObat((a) => a.filter((_, j) => j !== i))} aria-label="Hapus obat">
              <Trash2 />
            </Button>
          </div>
        ))}
        {!obat.length && (
          <p className="flex items-center gap-1 text-xs text-muted">
            <Plus className="size-3" /> Tambahkan minimal satu obat dari referensi obat PRB.
          </p>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-border pt-3">
        <Button variant="ghost" onClick={onCancel}>
          Nanti saja
        </Button>
        <Button onClick={simpan} loading={saving} disabled={!obat.length || !v.programPRB || !v.kodeDPJP || !v.alamat}>
          Terbitkan SRB
        </Button>
      </div>
    </div>
  );
}
