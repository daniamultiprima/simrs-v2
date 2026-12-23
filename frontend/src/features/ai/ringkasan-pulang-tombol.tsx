"use client";

/**
 * N3-02b — DRAF RINGKASAN PULANG (AI) di form Resume Medis.
 * Data kunjungan (CPPT, diagnosis, tindakan, hasil penunjang, obat — tersamar) → draf isian Resume Medis.
 * Draf ditampilkan dulu; dokter memilih memasukkannya ke form (bawaan: hanya kolom yang masih kosong),
 * lalu meninjau & menyimpan lewat tombol "Simpan Asesmen" biasa. Tidak ada penyimpanan otomatis.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/input";
import { Alert } from "@/components/ui/feedback";
import { PenandaAi } from "./penanda-ai";
import { tandaiDraf, useStatusAi, type DrafAi, type IsiRingkasan } from "./api";

const KOLOM: { key: keyof Omit<IsiRingkasan, "catatan_ai">; label: string }[] = [
  { key: "indikasi_rawat", label: "Indikasi dirawat / alasan kunjungan" },
  { key: "ringkasan_riwayat", label: "Ringkasan riwayat penyakit & pemeriksaan fisik" },
  { key: "perjalanan_penyakit", label: "Perjalanan penyakit selama dirawat" },
  { key: "kondisi_pulang", label: "Kondisi saat pulang" },
  { key: "instruksi_pulang", label: "Instruksi tindak lanjut & edukasi pulang" },
];

export function TombolAiRingkasan({ kunjunganId, nilai, onTerapkan }: { kunjunganId: number; nilai: Record<string, unknown>; onTerapkan: (isian: Record<string, string>) => void }) {
  const { can } = useAuth();
  const boleh = can("ai.klinis");
  const status = useStatusAi(boleh);
  const [busy, setBusy] = useState(false);
  const [draf, setDraf] = useState<DrafAi<IsiRingkasan> | null>(null);
  const [hanyaKosong, setHanyaKosong] = useState(true);
  const fitur = status.data?.fitur.RINGKASAN_PULANG;
  if (!boleh || !fitur?.aktif) return null;

  const kosong = (k: string) => {
    const v = nilai[k];
    return v === undefined || v === null || String(v).trim() === "";
  };

  const minta = async () => {
    setBusy(true);
    try {
      setDraf(await api.post<DrafAi<IsiRingkasan>>("/ai/ringkasan-pulang", { kunjungan_id: kunjunganId }));
      setHanyaKosong(true);
    } catch (e) {
      toastGagal(e, { judul: "Draf ringkasan AI gagal" });
    } finally {
      setBusy(false);
    }
  };
  const tutup = async (pakai: boolean) => {
    if (!draf) return;
    if (pakai) {
      const isian = Object.fromEntries(KOLOM.filter((k) => draf.isi[k.key] && (!hanyaKosong || kosong(k.key))).map((k) => [k.key, draf.isi[k.key]]));
      if (!Object.keys(isian).length) {
        toast.info("Semua kolom sudah terisi — matikan pilihan \"hanya kolom kosong\" untuk menimpa");
        return;
      }
      onTerapkan(isian);
      await tandaiDraf(draf.id, "DITERAPKAN");
      toast.info("Draf AI masuk ke form Resume Medis — tinjau & perbaiki sebelum menyimpan");
    } else {
      await tandaiDraf(draf.id, "DIBUANG");
    }
    setDraf(null);
  };

  return (
    <>
      <Button size="sm" variant="outline" icon={<Sparkles />} loading={busy} disabled={!fitur.siap} title={fitur.siap ? undefined : (fitur.alasan ?? undefined)} onClick={minta}>
        Draf ringkasan AI
      </Button>
      {draf && (
        <Modal
          open
          onOpenChange={(o) => !o && void tutup(false)}
          title="Draf ringkasan pulang (AI)"
          description={<PenandaAi />}
          size="lg"
          footer={
            <>
              <Button variant="ghost" onClick={() => void tutup(false)}>
                Buang
              </Button>
              <Button icon={<Sparkles />} onClick={() => void tutup(true)}>
                Masukkan ke form
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <PenandaAi varian="kotak" />
            <dl className="space-y-2 text-sm">
              {KOLOM.map((k) => (
                <div key={k.key} className="rounded-lg border border-border p-2">
                  <dt className="text-xs font-bold text-primary-700 dark:text-primary-300">
                    {k.label} {!kosong(k.key) && <span className="font-normal text-subtle">· kolom sudah terisi</span>}
                  </dt>
                  <dd className="whitespace-pre-wrap">{draf.isi[k.key] || <span className="text-subtle">(tidak ada data)</span>}</dd>
                </div>
              ))}
            </dl>
            {draf.isi.catatan_ai && <Alert tone="warning" title="Perlu dikonfirmasi">{draf.isi.catatan_ai}</Alert>}
            <Checkbox label="Hanya isi kolom yang masih kosong (isian dokter tidak ditimpa)" checked={hanyaKosong} onChange={(e) => setHanyaKosong(e.target.checked)} />
          </div>
        </Modal>
      )}
    </>
  );
}
