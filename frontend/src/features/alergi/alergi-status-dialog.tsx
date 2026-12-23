"use client";

/**
 * UBAH STATUS ALERGI (izin alergi.verifikasi) — konfirmasi, sangkal (refuted), salah input
 * (entered-in-error, final), nonaktif / sembuh, atau aktifkan kembali. Selain konfirmasi &
 * aktifkan kembali, alasan WAJIB (tercatat di baris & audit). Baris tidak pernah dihapus.
 */
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { toastGagal } from "@/lib/umpan-balik";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Radio, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/feedback";
import { useStatusAlergi, type AlergiItem, type StatusInput } from "./api";

type Aksi = { key: string; label: string; ket: string; body: Omit<StatusInput, "alasan">; alasan: boolean; tone?: "danger" };

/** Pilihan yang masuk akal untuk status baris saat ini. */
export function aksiStatus(a: AlergiItem): Aksi[] {
  if (a.status_verifikasi === "SALAH_INPUT") return [];
  const out: Aksi[] = [];
  if (a.status_verifikasi !== "TERKONFIRMASI")
    out.push({ key: "konfirmasi", label: a.status_verifikasi === "DISANGKAL" ? "Konfirmasi ulang" : "Konfirmasi", ket: "Riwayat alergi sudah diverifikasi (anamnesis/uji/rekam medis).", body: { status_verifikasi: "TERKONFIRMASI" }, alasan: false });
  if (a.status_verifikasi !== "DISANGKAL")
    out.push({ key: "sangkal", label: "Sangkal (tidak terbukti)", ket: "Terbukti bukan alergi, mis. sudah pernah diberikan tanpa reaksi / uji provokasi negatif.", body: { status_verifikasi: "DISANGKAL" }, alasan: true });
  out.push({ key: "salah", label: "Salah input", ket: "Dicatat pada pasien yang salah / bukan data sebenarnya. Status ini FINAL.", body: { status_verifikasi: "SALAH_INPUT" }, alasan: true, tone: "danger" });
  if (a.status_klinis === "AKTIF") {
    out.push({ key: "nonaktif", label: "Tidak aktif", ket: "Alergi tidak lagi relevan secara klinis.", body: { status_klinis: "TIDAK_AKTIF" }, alasan: true });
    out.push({ key: "sembuh", label: "Sembuh / sudah toleran", ket: "Mis. setelah desensitisasi atau toleran terbukti.", body: { status_klinis: "SEMBUH" }, alasan: true });
  } else {
    out.push({ key: "aktifkan", label: "Aktifkan kembali", ket: "Alergi kembali berlaku untuk pemeriksaan resep (CDSS).", body: { status_klinis: "AKTIF" }, alasan: false });
  }
  return out;
}

export function AlergiStatusDialog({ alergi, pasienId, awal, onClose }: { alergi: AlergiItem; pasienId: number; awal?: string; onClose: () => void }) {
  const pilihan = aksiStatus(alergi);
  const [key, setKey] = useState(awal && pilihan.some((p) => p.key === awal) ? awal : (pilihan[0]?.key ?? ""));
  const [alasan, setAlasan] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const status = useStatusAlergi(pasienId);
  const aksi = pilihan.find((p) => p.key === key);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!aksi) return;
    if (aksi.alasan && alasan.trim().length < 3) {
      setErr({ alasan: "Alasan wajib diisi (minimal 3 karakter)" });
      return;
    }
    try {
      await status.mutateAsync({ id: alergi.id, body: { ...aksi.body, ...(alasan.trim() ? { alasan: alasan.trim() } : {}) } });
      toast.success(`Status alergi "${alergi.nama_zat}" diperbarui`);
      onClose();
    } catch (er) {
      toastGagal(er, { setFields: setErr });
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Status alergi — ${alergi.nama_zat}`}
      description="Perubahan status tercatat beserta nama verifikator, waktu, dan alasan."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" form="form-status-alergi" variant={aksi?.tone === "danger" ? "danger" : "primary"} loading={status.isPending} disabled={!aksi}>
            Simpan status
          </Button>
        </>
      }
    >
      <form id="form-status-alergi" onSubmit={submit} noValidate className="space-y-4">
        <Field label="Tindakan" required error={err.status_verifikasi ?? err.status_klinis}>
          <div className="space-y-2">
            {pilihan.map((p) => (
              <label key={p.key} className="flex cursor-pointer gap-3 rounded-xl border border-border p-3 hover:bg-surface-2 has-[:checked]:border-primary-400 has-[:checked]:bg-primary-soft">
                <Radio name="aksi-status" checked={key === p.key} onChange={() => setKey(p.key)} aria-label={p.label} />
                <span className="min-w-0 text-sm">
                  <span className={p.tone === "danger" ? "font-semibold text-danger" : "font-semibold"}>{p.label}</span>
                  <span className="block text-xs text-muted">{p.ket}</span>
                </span>
              </label>
            ))}
          </div>
        </Field>
        {aksi?.key === "salah" && (
          <Alert tone="warning" title="Tidak dapat dibatalkan">
            Baris salah input tidak dapat diubah lagi. Bila alergi memang ada, catat sebagai alergi baru.
          </Alert>
        )}
        <Field label="Alasan" required={aksi?.alasan} error={err.alasan}>
          <Textarea rows={2} value={alasan} onChange={(e) => setAlasan(e.target.value)} maxLength={255} placeholder={aksi?.alasan ? "Wajib diisi" : "Opsional"} />
        </Field>
      </form>
    </Modal>
  );
}
