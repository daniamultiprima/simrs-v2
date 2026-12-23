"use client";

/**
 * FOTO PASIEN — identifikasi visual (mengurangi salah pasien, sasaran
 * keselamatan pasien #1). Diambil dari kamera atau diunggah, disimpan sebagai
 * lampiran entitas "pasien" dengan keterangan "FOTO" (foto terbaru dipakai).
 * Klik foto untuk melihat besar (zoom/putar). Foto dari kamera MAUPUN berkas
 * unggahan melewati tahap pangkas & putar (dan dikompres ≤ 1 MB) sebelum disimpan.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { toast } from "sonner";
import { Camera, ImagePlus } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { CameraCapture } from "@/components/media/camera-capture";
import { MediaViewer } from "@/components/media/media-viewer-lazy";
import { lampiranKey, uploadLampiran, useLampiran } from "@/components/media/lampiran-panel";

export const FOTO_KET = "FOTO";

export function PasienFoto({ pasienId, nama, canEdit }: { pasienId: number; nama: string; canEdit: boolean }) {
  const qc = useQueryClient();
  const { data } = useLampiran("pasien", pasienId);
  const foto = data?.find((l) => l.keterangan === FOTO_KET && l.mime.startsWith("image/"));
  const [camera, setCamera] = useState(false);
  /** Berkas gambar yang dipilih → dibuka di editor pangkas/putar (CameraCapture mode unggah). */
  const [berkas, setBerkas] = useState<File | null>(null);
  const [view, setView] = useState(false);
  const [busy, setBusy] = useState(false);

  const simpan = async (file: File) => {
    setBusy(true);
    try {
      await uploadLampiran(file, "pasien", pasienId, FOTO_KET);
      toast.success("Foto pasien disimpan");
      qc.invalidateQueries({ queryKey: lampiranKey("pasien", pasienId) });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const pilihFile = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/webp";
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return;
      if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return void toast.error("Pilih berkas gambar JPG / PNG / WEBP");
      setBerkas(f);
      setCamera(true);
    };
    input.click();
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => foto && setView(true)}
        className="grid size-20 place-items-center overflow-hidden rounded-2xl border-4 border-surface bg-primary-soft text-2xl font-extrabold text-primary-700 shadow-card dark:text-primary-300"
        aria-label={foto ? "Lihat foto pasien" : "Belum ada foto"}
      >
        {foto ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={foto.url} alt={`Foto ${nama}`} className="size-full object-cover" />
        ) : (
          nama.slice(0, 1)
        )}
      </button>
      {canEdit && (
        <Dropdown.Root>
          <Dropdown.Trigger
            disabled={busy}
            className="absolute -bottom-1 -right-1 grid size-7 place-items-center rounded-full border-2 border-surface bg-primary-600 text-white shadow disabled:opacity-60"
            aria-label="Ubah foto pasien"
          >
            <Camera className="size-3.5" />
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <Dropdown.Content align="start" sideOffset={6} className="z-50 min-w-44 rounded-xl border border-border bg-surface p-1 shadow-pop">
              <Dropdown.Item onSelect={() => (setBerkas(null), setCamera(true))} className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-surface-2">
                <Camera className="size-4" /> Ambil dari kamera
              </Dropdown.Item>
              <Dropdown.Item onSelect={pilihFile} className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-surface-2">
                <ImagePlus className="size-4" /> Unggah file
              </Dropdown.Item>
            </Dropdown.Content>
          </Dropdown.Portal>
        </Dropdown.Root>
      )}
      <CameraCapture open={camera} onOpenChange={(o) => (setCamera(o), !o && setBerkas(null))} onCapture={(f) => void simpan(f)} facing="user" file={berkas} />
      {foto && <MediaViewer files={[{ url: foto.url, name: `Foto ${nama}`, mime: foto.mime }]} open={view} onOpenChange={setView} />}
    </div>
  );
}
