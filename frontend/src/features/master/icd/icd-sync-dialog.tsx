"use client";

/**
 * SINKRON ICD-10 DARI BPJS VCLAIM (GET /referensi/diagnosa/{kata kunci}).
 * Berguna untuk memastikan kode yang dipakai dikenal BPJS. Bila bridging VClaim belum aktif,
 * server menjawab 503 INTEGRASI_NONAKTIF → ditampilkan sebagai info, bukan galat.
 */
import { useState } from "react";
import { toast } from "sonner";
import { RefreshCw, Upload } from "lucide-react";
import { ApiError, errorMessage } from "@/lib/api";
import { angka } from "@/lib/format";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Checkbox, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/feedback";
import { useIcdSyncBpjs, type HasilImpor } from "./api";
import { RingkasanImpor } from "./icd-import-dialog";

export function IcdSyncDialog({ open, onOpenChange, bpjsAktif }: { open: boolean; onOpenChange: (o: boolean) => void; bpjsAktif: boolean }) {
  const [teks, setTeks] = useState("");
  const [timpa, setTimpa] = useState(false);
  const [hasil, setHasil] = useState<HasilImpor | null>(null);
  const [nonaktif, setNonaktif] = useState<string | null>(null);
  const sync = useIcdSyncBpjs();
  const kata = [...new Set(teks.split(/[\s,;]+/).map((k) => k.trim()).filter((k) => k.length >= 3))].slice(0, 30);

  const jalankan = async (mode: "preview" | "commit") => {
    setNonaktif(null);
    try {
      const r = await sync.mutateAsync({ kata_kunci: kata, mode, timpa_nama: timpa });
      setHasil(r);
      if (mode === "commit") {
        toast.success(`Sinkron selesai: ${angka(r.baru)} kode baru, ${angka(r.diperbarui)} diperbarui`);
        onOpenChange(false);
        setHasil(null);
      }
    } catch (e) {
      if (e instanceof ApiError && (e.code === "INTEGRASI_NONAKTIF" || e.status === 503)) setNonaktif(e.message);
      else toast.error(errorMessage(e));
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) setHasil(null);
      }}
      size="lg"
      title="Sinkron ICD-10 dari BPJS (VClaim)"
      description="Referensi diagnosa BPJS dicari per kata kunci (kode atau nama), maks 30 kata kunci sekali jalan."
      footer={
        !hasil ? (
          <Button icon={<RefreshCw />} onClick={() => jalankan("preview")} disabled={!kata.length} loading={sync.isPending}>
            Ambil & pratinjau
          </Button>
        ) : (
          <Button icon={<Upload />} onClick={() => jalankan("commit")} disabled={!hasil.valid} loading={sync.isPending}>
            Simpan ({angka(hasil.valid)} kode)
          </Button>
        )
      }
    >
      {nonaktif || !bpjsAktif ? (
        <Alert tone="warning" title="Bridging BPJS VClaim belum aktif" className="mb-4">
          {nonaktif ?? "Super Admin dapat mengaktifkannya di Konsol Sistem → Integrasi. Gunakan impor berkas E-Klaim sebagai gantinya."}
        </Alert>
      ) : null}
      {hasil ? (
        <div className="space-y-3">
          {hasil.per_kata_kunci && (
            <p className="text-xs text-muted">
              {hasil.per_kata_kunci.map((p) => `${p.kata_kunci}: ${angka(p.jumlah)}${p.pesan ? ` (${p.pesan})` : ""}`).join(" · ")}
            </p>
          )}
          <RingkasanImpor h={hasil} />
        </div>
      ) : (
        <div className="space-y-4">
          <Field label="Kata kunci" hint={`Pisahkan dengan spasi/koma, minimal 3 karakter. Terbaca: ${kata.length} kata kunci`}>
            <Textarea rows={3} value={teks} onChange={(e) => setTeks(e.target.value)} placeholder="mis. A09 J18 I10 E11 dengue" />
          </Field>
          <Checkbox checked={timpa} onChange={(e) => setTimpa(e.target.checked)} label="Timpa nama yang sudah ada dengan nama BPJS (nama yang pernah diubah RS tetap dipertahankan)" />
        </div>
      )}
    </Modal>
  );
}
