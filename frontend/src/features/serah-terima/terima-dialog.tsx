"use client";

/**
 * KONFIRMASI PENERIMAAN SERAH TERIMA — perawat shift berikutnya mengetik username & kata sandi
 * AKUNNYA SENDIRI di perangkat yang sama (tanda tangan penerimaan = autentikasi ulang akun).
 * Penerima harus berbeda dari penyerah; server memeriksa izin & unit kerja akun penerima.
 */
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/feedback";

type Target = { tunggal: number } | { unit_id: number; tanggal: string; shift_id: number; ids: number[] };

export function TerimaDialog({ open, onOpenChange, target, judul, onSelesai }: { open: boolean; onOpenChange: (o: boolean) => void; target: Target | null; judul: string; onSelesai: () => void }) {
  const [f, setF] = useState({ username: "", password: "", catatan_penerima: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const tutup = (o: boolean) => {
    if (!o) {
      setF({ username: "", password: "", catatan_penerima: "" });
      setErr({});
    }
    onOpenChange(o);
  };
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!f.username.trim()) e.username = "Username penerima wajib diisi";
    if (!f.password) e.password = "Kata sandi penerima wajib diisi";
    setErr(e);
    if (Object.keys(e).length || !target) return;
    setLoading(true);
    try {
      const body = { username: f.username.trim(), password: f.password, catatan_penerima: f.catatan_penerima.trim() || null };
      if ("tunggal" in target) {
        await api.post(`/serah-terima/${target.tunggal}/terima`, body);
        toast.success("Serah terima diterima");
      } else {
        const r = await api.post<{ diterima: unknown[]; gagal: { id: number; pesan: string }[]; penerima: { nama: string } }>("/serah-terima/ruang/terima", { ...target, ...body });
        if (r.gagal.length) toast.warning(`${r.diterima.length} diterima oleh ${r.penerima.nama}, ${r.gagal.length} gagal`, { description: r.gagal.map((g) => g.pesan).join("\n"), classNames: { description: "whitespace-pre-line" } });
        else toast.success(`${r.diterima.length} serah terima diterima oleh ${r.penerima.nama}`);
      }
      tutup(false);
      onSelesai();
    } catch (x) {
      setF((s) => ({ ...s, password: "" }));
      toastGagal(x, { setFields: setErr });
    } finally {
      setLoading(false);
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={tutup}
      title={judul}
      description="Perawat PENERIMA (shift berikutnya) mengisi username & kata sandi akunnya sendiri sebagai tanda terima."
      footer={
        <>
          <Button variant="ghost" onClick={() => tutup(false)}>
            Batal
          </Button>
          <Button loading={loading} onClick={simpan}>
            Terima & tandatangani
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Alert tone="info">Setelah diterima, catatan serah terima terkunci. Koreksi selanjutnya hanya melalui adendum.</Alert>
        <FormGrid cols={2}>
          <Field label="Username penerima" required error={err.username}>
            <Input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} autoComplete="off" maxLength={100} invalid={Boolean(err.username)} />
          </Field>
          <Field label="Kata sandi penerima" required error={err.password}>
            <Input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" maxLength={200} invalid={Boolean(err.password)} onKeyDown={(e) => e.key === "Enter" && simpan()} />
          </Field>
        </FormGrid>
        <Field label="Catatan penerima" error={err.catatan_penerima}>
          <Textarea value={f.catatan_penerima} onChange={(e) => setF({ ...f, catatan_penerima: e.target.value })} maxLength={500} rows={2} placeholder="Opsional, mis. hal yang perlu diklarifikasi" />
        </Field>
      </div>
    </Modal>
  );
}
