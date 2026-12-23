"use client";

/**
 * BUKA KASUS TPA — pilih kunjungan → penjamin kunjungan yang dilayani TPA (utama / urutan multi-penjamin)
 * → No. peserta/polis (kosong = ambil dari kepesertaan kontrak).
 */
import { useState } from "react";
import { toast } from "sonner";
import { toastGagal } from "@/lib/umpan-balik";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Alert, Spinner } from "@/components/ui/feedback";
import { KunjunganPicker, type KunjunganTerpilih } from "@/features/kontrak/kunjungan-picker";
import { useKasusKunjungan, useTpaAction, type Kasus } from "./api";

export function BukaKasusModal({
  open,
  onOpenChange,
  kunjunganAwal,
  onDibuat,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Kunjungan sudah diketahui (dari fast-track / kasir). */
  kunjunganAwal?: { id: number; label: string; penjaminId?: number } | null;
  onDibuat: (id: number) => void;
}) {
  const [kunjungan, setKunjungan] = useState<KunjunganTerpilih | null>(null);
  const kid = kunjunganAwal?.id ?? kunjungan?.id ?? null;
  const daftar = useKasusKunjungan(kid, open);
  const [penjaminId, setPenjaminId] = useState<string>(kunjunganAwal?.penjaminId ? String(kunjunganAwal.penjaminId) : "");
  const [noPeserta, setNoPeserta] = useState("");
  const [catatan, setCatatan] = useState("");
  const [galat, setGalat] = useState<Record<string, string>>({});
  const action = useTpaAction();
  const pilihan = daftar.data?.belum_ada_kasus ?? [];
  const pjTerpilih = penjaminId || (pilihan.length === 1 ? String(pilihan[0].penjamin_id) : "");

  const tutup = () => {
    setKunjungan(null);
    setPenjaminId("");
    setNoPeserta("");
    setCatatan("");
    setGalat({});
    onOpenChange(false);
  };
  const simpan = async () => {
    const g: Record<string, string> = {};
    if (!kid) g.kunjungan_id = "Pilih kunjungan";
    if (!pjTerpilih) g.penjamin_id = "Pilih penjamin";
    setGalat(g);
    if (Object.keys(g).length) return;
    try {
      const k = (await action.mutateAsync({ path: "/tpa/kasus", body: { kunjungan_id: kid, penjamin_id: Number(pjTerpilih), no_peserta: noPeserta.trim() || null, catatan: catatan || null } })) as Kasus;
      toast.success(`Kasus ${k.no_kasus} dibuka`);
      tutup();
      onDibuat(k.id);
    } catch (e) {
      toastGagal(e, { setFields: setGalat });
    }
  };

  return (
    <Modal
      onSubmit={simpan}
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(true) : tutup())}
      title="Buka kasus GL / LOG TPA"
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={tutup}>
            Batal
          </Button>
          <Button type="submit" loading={action.isPending} disabled={!kid || (daftar.isSuccess && pilihan.length === 0)}>
            Buka kasus
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Kunjungan" required error={galat.kunjungan_id}>
          {kunjunganAwal ? <Input value={kunjunganAwal.label} readOnly /> : <KunjunganPicker value={kunjungan} onChange={(k) => { setKunjungan(k); setPenjaminId(""); }} invalid={Boolean(galat.kunjungan_id)} />}
        </Field>
        {kid && daftar.isLoading && <Spinner label="Memeriksa penjamin kunjungan…" />}
        {kid && daftar.isSuccess && pilihan.length === 0 && (
          <Alert tone="warning">Tidak ada penjamin kunjungan ini yang dilayani TPA tanpa kasus. Periksa pemetaan penjamin di Master TPA atau kasus yang sudah ada.</Alert>
        )}
        {pilihan.length > 0 && (
          <FormGrid cols={2}>
            <Field label="Penjamin (lewat TPA)" required error={galat.penjamin_id}>
              <Select value={pjTerpilih} onChange={(e) => setPenjaminId(e.target.value)} placeholder="— Pilih —" options={pilihan.map((p) => ({ value: String(p.penjamin_id), label: `${p.penjamin_nama ?? p.penjamin_id} · ${p.tpa_nama}` }))} />
            </Field>
            <Field label="No. peserta / polis" error={galat.no_peserta} hint="Kosong = dari kepesertaan kontrak penjamin">
              <Input value={noPeserta} onChange={(e) => setNoPeserta(e.target.value)} maxLength={60} />
            </Field>
            <Field label="Catatan" className="sm:col-span-2">
              <Textarea rows={2} value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={500} />
            </Field>
          </FormGrid>
        )}
      </div>
    </Modal>
  );
}
