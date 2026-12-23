"use client";

/**
 * DIALOG AKSES DARURAT (break-the-glass).
 *
 * Muncul otomatis ketika server menolak membuka rekam medis pasien RAHASIA
 * (kode error "RAHASIA" — lihat lib/api.ts). Petugas yang benar-benar butuh
 * (mis. kondisi gawat darurat) dapat membuka akses 60 menit dengan alasan
 * tertulis. Setiap akses darurat dicatat, diberitahukan ke peninjau
 * (Komite Rekam Medis / Admin), dan ditinjau kemudian.
 */
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ShieldAlert } from "lucide-react";
import { api, RAHASIA_EVENT } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Alert } from "@/components/ui/feedback";

type Detail = { pasien_id?: number; kunjungan_id?: number };

export function BtgDialogHost() {
  const qc = useQueryClient();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [alasan, setAlasan] = useState("");
  const [busy, setBusy] = useState(false);

  // Dialog yang sedang terbuka (ref → dibaca di pendengar event tanpa closure basi).
  const terbuka = useRef<Detail | null>(null);
  useEffect(() => {
    terbuka.current = detail;
  }, [detail]);

  useEffect(() => {
    const onEvent = (e: Event) => {
      const d = (e as CustomEvent<Detail>).detail ?? {};
      if (!d.pasien_id && !d.kunjungan_id) return;
      // Beberapa query yang ditolak bersamaan memicu event berulang untuk pasien yang
      // sama → jangan buka ulang & JANGAN hapus alasan yang sedang diketik petugas.
      const cur = terbuka.current;
      if (cur && (cur.pasien_id ?? null) === (d.pasien_id ?? null) && (cur.kunjungan_id ?? null) === (d.kunjungan_id ?? null)) return;
      terbuka.current = d;
      setDetail(d);
      setAlasan("");
    };
    window.addEventListener(RAHASIA_EVENT, onEvent);
    return () => window.removeEventListener(RAHASIA_EVENT, onEvent);
  }, []);

  const submit = async () => {
    if (!detail || alasan.trim().length < 10) return;
    setBusy(true);
    try {
      await api.post("/keamanan/btg", { ...(detail.kunjungan_id ? { kunjungan_id: detail.kunjungan_id } : { pasien_id: detail.pasien_id }), alasan: alasan.trim() });
      toast.success("Akses darurat dibuka selama 60 menit dan dicatat");
      setDetail(null);
      // Muat ulang data yang tadi ditolak.
      await qc.invalidateQueries();
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={Boolean(detail)}
      onOpenChange={(o) => !o && setDetail(null)}
      size="md"
      dismissable
      title={
        <span className="flex items-center gap-2">
          <ShieldAlert className="size-5 text-danger" /> Rekam medis rahasia
        </span>
      }
      description="Pasien ini dilindungi khusus (VIP / kasus sensitif)."
      footer={
        <>
          <Button variant="ghost" onClick={() => setDetail(null)}>
            Batal
          </Button>
          <Button variant="danger" loading={busy} disabled={alasan.trim().length < 10} onClick={submit}>
            Buka akses darurat
          </Button>
        </>
      }
    >
      <Alert tone="warning">
        Akses darurat hanya untuk kebutuhan pelayanan yang mendesak. Nama Anda, waktu, alasan, dan setiap halaman yang Anda buka akan
        dicatat dan ditinjau oleh Komite Rekam Medis.
      </Alert>
      <Field label="Alasan membuka rekam medis" required className="mt-4" hint="Minimal 10 karakter, mis. 'Pasien datang ke IGD tidak sadar, perlu riwayat alergi'.">
        <Textarea value={alasan} onChange={(e) => setAlasan(e.target.value)} rows={3} autoFocus />
      </Field>
    </Modal>
  );
}
