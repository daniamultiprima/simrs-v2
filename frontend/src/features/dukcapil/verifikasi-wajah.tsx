"use client";

/**
 * VERIFIKASI WAJAH KE DUKCAPIL (biometrik) — N3-12.
 *
 *   <VerifikasiWajahTombol pasienId={12} />          pasien tersimpan (NIK dari data pasien)
 *   <VerifikasiWajahTombol nik="3174…" />            sebelum pasien disimpan (NIK dari form)
 *
 * Alur: persetujuan pasien/wali (wajib, UU 27/2022 — data biometrik) → foto kamera depan →
 * pratinjau → kirim. Foto dikecilkan di browser (≤ 640 px, ≤ batas KB server) dan TIDAK disimpan
 * server kecuali Super Admin mengizinkan penyimpanan DAN petugas mengisi dasar pemrosesan.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Camera, RefreshCw, ScanFace } from "lucide-react";
import { ApiError, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { CameraCapture } from "@/components/media/camera-capture";
import { LABEL_HASIL_WAJAH, TUJUAN_WAJAH, useKlienDukcapil, useVerifikasiWajah, type VerifikasiWajah } from "./api";

/** Kecilkan foto ke JPEG ≤ maksKb (sisi terpanjang ≤ 640 px). */
async function kecilkanFoto(file: File, maksKb: number): Promise<string> {
  const bmp = await createImageBitmap(file);
  const skala = Math.min(1, 640 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * skala));
  c.height = Math.max(1, Math.round(bmp.height * skala));
  c.getContext("2d")?.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  for (const q of [0.88, 0.8, 0.7, 0.6, 0.5]) {
    const url = c.toDataURL("image/jpeg", q);
    // Panjang base64 ≈ 4/3 ukuran byte.
    if (((url.length - 23) * 3) / 4 <= maksKb * 1024) return url;
  }
  throw new Error(`Foto tidak dapat diperkecil di bawah ${maksKb} KB`);
}

type Form = { persetujuan: boolean; persetujuan_oleh: "PASIEN" | "WALI"; nama_wali: string; tujuan: string; simpan_foto: boolean; dasar_penyimpanan: string };
const KOSONG: Form = { persetujuan: false, persetujuan_oleh: "PASIEN", nama_wali: "", tujuan: "PENDAFTARAN", simpan_foto: false, dasar_penyimpanan: "" };

function DialogWajah({ open, onOpenChange, pasienId, nik }: { open: boolean; onOpenChange: (o: boolean) => void; pasienId?: number; nik?: string }) {
  const klien = useKlienDukcapil();
  const verif = useVerifikasiWajah();
  const [f, setF] = useState<Form>(KOSONG);
  const [foto, setFoto] = useState<string | null>(null);
  const [kamera, setKamera] = useState(false);
  const [hasil, setHasil] = useState<VerifikasiWajah | null>(null);
  const [galat, setGalat] = useState<Record<string, string>>({});
  const w = klien.data?.wajah;

  const tutup = (o: boolean) => {
    if (!o) {
      // Foto dibuang dari memori browser saat dialog ditutup.
      setFoto(null);
      setHasil(null);
      setF(KOSONG);
      setGalat({});
    }
    onOpenChange(o);
  };

  const ambilFoto = async (file: File) => {
    try {
      setFoto(await kecilkanFoto(file, w?.maks_kb ?? 1024));
      setHasil(null);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const kirim = async () => {
    const g: Record<string, string> = {};
    if (!f.persetujuan) g.persetujuan = "Persetujuan pasien/wali wajib dicentang";
    if (f.persetujuan_oleh === "WALI" && !f.nama_wali.trim()) g.nama_wali = "Nama wali wajib diisi";
    if (f.simpan_foto && f.dasar_penyimpanan.trim().length < 10) g.dasar_penyimpanan = "Isi dasar/tujuan penyimpanan (min. 10 karakter)";
    if (!foto) g.foto = "Ambil foto wajah terlebih dahulu";
    setGalat(g);
    if (Object.keys(g).length || !foto) return;
    try {
      const r = await verif.mutateAsync({
        ...(pasienId ? { pasien_id: pasienId } : { nik }),
        foto,
        persetujuan: true,
        persetujuan_oleh: f.persetujuan_oleh,
        nama_wali: f.persetujuan_oleh === "WALI" ? f.nama_wali.trim() : null,
        tujuan: f.tujuan,
        simpan_foto: f.simpan_foto,
        dasar_penyimpanan: f.simpan_foto ? f.dasar_penyimpanan.trim() : null,
      });
      setHasil(r);
      if (!r.foto_disimpan) setFoto(null);
      if (r.hasil === "COCOK") toast.success(`Wajah cocok dengan data kependudukan (skor ${r.skor})`);
      else if (r.hasil === "TIDAK_COCOK") toast.warning(`Wajah TIDAK cocok (skor ${r.skor ?? "-"}, ambang ${r.ambang}) — lakukan identifikasi manual`, { duration: 10_000 });
      else toast.warning(`${LABEL_HASIL_WAJAH[r.hasil].label}${r.pesan ? `: ${r.pesan}` : ""}`, { duration: 10_000 });
    } catch (e) {
      if (e instanceof ApiError && e.fields) setGalat(e.fields);
      toastGagal(e);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={tutup}
      size="md"
      title={
        <span className="flex items-center gap-2">
          <ScanFace className="size-5 text-primary-600" /> Verifikasi Wajah (Dukcapil)
        </span>
      }
      description="Foto wajah dicocokkan dengan data kependudukan. Foto tidak disimpan setelah verifikasi kecuali penyimpanan diizinkan dan dasar pemrosesannya diisi."
      footer={
        <>
          <Button variant="ghost" onClick={() => tutup(false)}>
            Tutup
          </Button>
          <Button icon={<ScanFace />} loading={verif.isPending} disabled={!w?.aktif} onClick={kirim}>
            Verifikasi
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {klien.isError && <Alert tone="danger">{errorMessage(klien.error)}</Alert>}
        {w && !w.aktif && <Alert tone="warning">Verifikasi wajah Dukcapil belum diaktifkan (menunggu PKS). Super Admin dapat mengaturnya di Konsol Sistem → Integrasi.</Alert>}
        <Field label="Persetujuan pemrosesan data biometrik" required error={galat.persetujuan}>
          <Checkbox
            checked={f.persetujuan}
            onChange={(e) => setF({ ...f, persetujuan: e.target.checked })}
            label="Pasien/wali telah diberi penjelasan dan menyetujui foto wajahnya dicocokkan dengan data Dukcapil (UU 27/2022 PDP)."
          />
        </Field>
        <FormGrid cols={2}>
          <Field label="Persetujuan diberikan oleh">
            <Select value={f.persetujuan_oleh} onChange={(e) => setF({ ...f, persetujuan_oleh: e.target.value as Form["persetujuan_oleh"] })} options={[{ value: "PASIEN", label: "Pasien sendiri" }, { value: "WALI", label: "Wali / keluarga" }]} />
          </Field>
          {f.persetujuan_oleh === "WALI" ? (
            <Field label="Nama wali" required error={galat.nama_wali}>
              <Input value={f.nama_wali} onChange={(e) => setF({ ...f, nama_wali: e.target.value })} maxLength={120} invalid={!!galat.nama_wali} />
            </Field>
          ) : (
            <Field label="Tujuan">
              <Select value={f.tujuan} onChange={(e) => setF({ ...f, tujuan: e.target.value })} options={TUJUAN_WAJAH} />
            </Field>
          )}
        </FormGrid>
        {w?.simpan_foto_diizinkan && pasienId ? (
          <div className="space-y-2 rounded-xl border border-dashed border-border-strong p-3">
            <Checkbox checked={f.simpan_foto} onChange={(e) => setF({ ...f, simpan_foto: e.target.checked })} label={`Simpan foto sebagai bukti (dihapus otomatis setelah ${w.retensi_hari} hari)`} />
            {f.simpan_foto && (
              <Field label="Dasar / tujuan penyimpanan" required error={galat.dasar_penyimpanan} hint="Mis. persyaratan bukti identitas klaim penjamin, persetujuan tertulis pasien.">
                <Textarea rows={2} value={f.dasar_penyimpanan} onChange={(e) => setF({ ...f, dasar_penyimpanan: e.target.value })} maxLength={255} />
              </Field>
            )}
          </div>
        ) : null}
        <Field label="Foto wajah" required error={galat.foto}>
          <div className="flex flex-wrap items-center gap-3">
            {foto ? (
              // eslint-disable-next-line @next/next/no-img-element -- pratinjau data URL lokal (tidak lewat optimizer)
              <img src={foto} alt="Pratinjau foto wajah" className="h-32 w-28 rounded-lg border border-border object-cover" />
            ) : (
              <div className="grid h-32 w-28 place-items-center rounded-lg border border-dashed border-border-strong text-subtle">
                <ScanFace className="size-8" />
              </div>
            )}
            <Button type="button" variant="outline" size="sm" icon={foto ? <RefreshCw /> : <Camera />} onClick={() => setKamera(true)}>
              {foto ? "Ambil ulang" : "Buka kamera"}
            </Button>
          </div>
        </Field>
        {hasil && (
          <Alert tone={hasil.hasil === "COCOK" ? "success" : hasil.hasil === "TIDAK_COCOK" ? "danger" : "warning"} title={LABEL_HASIL_WAJAH[hasil.hasil].label}>
            {hasil.skor != null ? `Skor ${hasil.skor} (ambang ${hasil.ambang}).` : hasil.pesan}
            {hasil.foto_disimpan ? ` Foto disimpan s.d. ${hasil.retensi_sampai}.` : " Foto tidak disimpan."}
            {hasil.catatan ? ` ${hasil.catatan}.` : ""}
          </Alert>
        )}
      </div>
      <CameraCapture open={kamera} onOpenChange={setKamera} onCapture={(file) => void ambilFoto(file)} facing="user" />
    </Modal>
  );
}

/** Tombol kecil di bawah isian NIK / profil pasien. */
export function VerifikasiWajahTombol({ pasienId, nik }: { pasienId?: number; nik?: string | null }) {
  const { can } = useAuth();
  const boleh = can("dukcapil.wajah");
  const klien = useKlienDukcapil(boleh);
  const [open, setOpen] = useState(false);
  const nikSah = /^\d{16}$/.test(String(nik ?? ""));
  if (!boleh || !klien.data?.wajah.aktif || (!pasienId && !nikSah)) return null;
  return (
    <>
      <Button type="button" size="xs" variant="outline" icon={<ScanFace />} onClick={() => setOpen(true)}>
        Verifikasi wajah
      </Button>
      {open && <DialogWajah open={open} onOpenChange={setOpen} pasienId={pasienId} nik={pasienId ? undefined : String(nik)} />}
    </>
  );
}

/** Lencana hasil (dipakai riwayat). */
export function LencanaWajah({ hasil }: { hasil: VerifikasiWajah["hasil"] }) {
  return <Badge tone={LABEL_HASIL_WAJAH[hasil].tone}>{LABEL_HASIL_WAJAH[hasil].label}</Badge>;
}
