"use client";

/**
 * PENILAIAN 12 KRITERIA KRIS per kamar (verifikasi lapangan).
 * Setiap butir wajib dinilai (memenuhi / belum) + catatan opsional. Butir yang bisa dicek dari
 * data sistem (K07 pembagian ruang, K08 kepadatan) DITOLAK server bila ditandai memenuhi padahal
 * data berkata lain — pesan tampil di butirnya. Setelah tersimpan, bukti foto/PDF dapat diunggah.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Check, ClipboardCheck, Printer, X } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { toInputDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { TanggalInput } from "@/components/ui/standar-input";
import { Alert, Spinner } from "@/components/ui/feedback";
import { LampiranPanel } from "@/components/media/lampiran-panel";
import { useKriteria, useKrisAction, type HasilKriteria, type KamarKris, type Penilaian } from "./api";

export const cetakPenilaian = (id: number) => window.open(`/cetak/kris-penilaian/${id}`, "_blank", "noopener");

export function PenilaianDialog({ kamar, onClose }: { kamar: KamarKris; onClose: () => void }) {
  const { user } = useAuth();
  const kriteria = useKriteria();
  const action = useKrisAction();
  const [tanggal, setTanggal] = useState(() => toInputDate());
  const [penilai, setPenilai] = useState(user?.nama ?? "");
  const [catatan, setCatatan] = useState("");
  const [hasil, setHasil] = useState<Record<string, Partial<HasilKriteria>>>({});
  const [err, setErr] = useState<Record<string, string>>({});
  const [tersimpan, setTersimpan] = useState<Penilaian | null>(null);

  const daftar = kriteria.data?.kriteria ?? [];
  const dinilai = daftar.filter((k) => typeof hasil[k.kode]?.memenuhi === "boolean").length;
  const skor = daftar.filter((k) => hasil[k.kode]?.memenuhi === true).length;

  const set = (kode: string, v: Partial<HasilKriteria>) => {
    setHasil((h) => ({ ...h, [kode]: { ...h[kode], ...v } }));
    setErr((e) => {
      if (!e[`hasil.${kode}`]) return e;
      const sisa = { ...e };
      delete sisa[`hasil.${kode}`];
      return sisa;
    });
  };

  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) e.tanggal = "Tanggal verifikasi wajib diisi (HH/BB/TTTT)";
    if (!penilai.trim()) e.penilai = "Nama tim/petugas penilai wajib diisi";
    for (const k of daftar) if (typeof hasil[k.kode]?.memenuhi !== "boolean") e[`hasil.${k.kode}`] = `Kriteria ${k.kode} belum dinilai`;
    setErr(e);
    if (Object.keys(e).length) return toast.error(`Lengkapi penilaian (${dinilai}/${daftar.length} butir dinilai)`);
    const body = {
      tanggal,
      penilai: penilai.trim(),
      catatan: catatan.trim() || null,
      hasil: Object.fromEntries(daftar.map((k) => [k.kode, { memenuhi: hasil[k.kode]!.memenuhi, catatan: hasil[k.kode]?.catatan?.trim() || null }])),
    };
    try {
      const p = (await action.mutateAsync({ path: `/kris/kamar/${kamar.id}/penilaian`, body })) as Penilaian;
      toast.success(`Penilaian tersimpan — skor ${p.skor}/12${p.memenuhi ? " (memenuhi KRIS)" : ""}`);
      setTersimpan(p);
    } catch (x) {
      toastGagal(x, { setFields: setErr, label: Object.fromEntries(daftar.map((k) => [`hasil.${k.kode}`, k.kode])) });
    }
  };

  if (tersimpan) {
    return (
      <Modal
        open
        onOpenChange={(o) => !o && onClose()}
        size="lg"
        title="Bukti Penilaian KRIS"
        description={`${kamar.nama} · ${tersimpan.tanggal} · skor ${tersimpan.skor}/12`}
        footer={
          <>
            <Button variant="outline" icon={<Printer />} onClick={() => cetakPenilaian(tersimpan.id)}>
              Cetak
            </Button>
            <Button onClick={onClose}>Selesai</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Alert tone={tersimpan.memenuhi ? "success" : "warning"} title={tersimpan.memenuhi ? "Kamar memenuhi 12 kriteria KRIS" : `${12 - tersimpan.skor} kriteria belum terpenuhi`}>
            Unggah foto / hasil ukur sebagai bukti verifikasi (dinding, ventilasi, luxmeter, nakas, tirai, kamar mandi, outlet O₂, dll.).
          </Alert>
          <LampiranPanel entitas="kamar_kris_penilaian" entitasId={tersimpan.id} canUpload canDelete title="Bukti foto / dokumen" jenisOptions={daftar.map((k) => `${k.kode} — ${k.label}`)} />
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="xl"
      title={
        <span className="flex items-center gap-2">
          <ClipboardCheck className="size-5 text-primary-600" /> Penilaian 12 Kriteria KRIS
        </span>
      }
      description={`${kamar.nama} (${kamar.kode}) · ${kamar.unit_nama} · ${kamar.jumlah_tt} TT`}
      onSubmit={simpan}
      footer={
        <>
          <span className="mr-auto text-sm text-muted">
            Dinilai <b className="text-fg">{dinilai}</b>/{daftar.length || 12} · memenuhi <b className="text-fg">{skor}</b>
          </span>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" loading={action.isPending} icon={<ClipboardCheck />}>
            Simpan Penilaian
          </Button>
        </>
      }
    >
      {kriteria.isLoading ? (
        <Spinner />
      ) : (
        <div className="space-y-5">
          {kamar.peringatan.length > 0 && (
            <Alert tone="warning" title="Data kamar di sistem">
              <ul className="list-disc pl-4">
                {kamar.peringatan.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
              <p className="mt-1">Butir yang bertentangan dengan data sistem tidak dapat ditandai memenuhi — perbaiki atribut kamar dulu.</p>
            </Alert>
          )}
          <FormGrid cols={2}>
            <Field label="Tanggal verifikasi" required error={err.tanggal}>
              <TanggalInput value={tanggal} onChange={setTanggal} max={toInputDate()} invalid={!!err.tanggal} />
            </Field>
            <Field label="Tim / petugas penilai" required error={err.penilai}>
              <Input value={penilai} maxLength={150} onChange={(e) => setPenilai(e.target.value)} invalid={!!err.penilai} placeholder="Mis. Tim KRIS RS / Kemenkes / BPJS" />
            </Field>
          </FormGrid>

          <ol className="divide-y divide-border rounded-xl border border-border">
            {daftar.map((k) => {
              const h = hasil[k.kode];
              const e = err[`hasil.${k.kode}`];
              return (
                <li key={k.kode} className={cn("grid gap-3 p-4 lg:grid-cols-[1fr_auto]", e && "bg-danger-soft/40")}>
                  <div className="min-w-0">
                    <p className="font-semibold">
                      <span className="mr-1.5 text-primary-700 dark:text-primary-300">{k.kode}</span>
                      {k.label}
                    </p>
                    <p className="mt-0.5 text-xs text-muted">{k.detail}</p>
                    <p className="mt-0.5 text-xs text-subtle">Bukti: {k.bukti}</p>
                    {e && <p className="mt-1 text-xs font-medium text-danger">{e}</p>}
                  </div>
                  <div className="flex flex-col gap-2 lg:w-72">
                    <div role="radiogroup" aria-label={`Hasil ${k.kode}`} className="grid grid-cols-2 gap-1 rounded-lg bg-surface-2 p-1">
                      <button
                        type="button"
                        role="radio"
                        aria-checked={h?.memenuhi === true}
                        onClick={() => set(k.kode, { memenuhi: true })}
                        className={cn("inline-flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-xs font-semibold", h?.memenuhi === true ? "bg-success text-white" : "text-muted hover:bg-surface")}
                      >
                        <Check className="size-3.5" /> Memenuhi
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={h?.memenuhi === false}
                        onClick={() => set(k.kode, { memenuhi: false })}
                        className={cn("inline-flex items-center justify-center gap-1 rounded-md px-2 py-1.5 text-xs font-semibold", h?.memenuhi === false ? "bg-danger text-white" : "text-muted hover:bg-surface")}
                      >
                        <X className="size-3.5" /> Belum
                      </button>
                    </div>
                    <Input aria-label={`Catatan ${k.kode}`} className="h-9" maxLength={300} value={h?.catatan ?? ""} onChange={(ev) => set(k.kode, { catatan: ev.target.value })} placeholder="Catatan / hasil ukur (opsional)" />
                  </div>
                </li>
              );
            })}
          </ol>

          <Field label="Catatan umum" error={err.catatan}>
            <Textarea rows={2} maxLength={1000} value={catatan} onChange={(e) => setCatatan(e.target.value)} placeholder="Rekomendasi perbaikan, tindak lanjut, target waktu" />
          </Field>
        </div>
      )}
    </Modal>
  );
}
