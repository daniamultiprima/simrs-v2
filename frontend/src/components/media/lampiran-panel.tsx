"use client";

/**
 * PANEL LAMPIRAN GENERIK — dipakai di modul mana pun yang punya berkas:
 * dokumen pasien (KTP/KK/kartu BPJS), hasil penunjang, berkas pegawai, dsb.
 *
 *   <LampiranPanel entitas="pasien" entitasId={pasien.id} canUpload={can("pasien.ubah")}
 *                  jenisOptions={["KTP", "KK", "Kartu BPJS", "Surat Rujukan"]} />
 *
 * Endpoint: /api/v1/lampiran (izin per entitas dicek di server).
 * Unggah lewat seret-lepas / pilih / tempel / kamera, dengan progres; klik
 * thumbnail untuk membuka MediaViewer (zoom, putar, PDF, DICOM).
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Camera, FileText, Paperclip, ScanLine, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { EmptyState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { FileDropzone } from "./file-dropzone";
import { CameraCapture } from "./camera-capture";
import { MediaViewer } from "./media-viewer-lazy";
import { formatBytes } from "./fetch-file";
import type { MediaFile } from "./types";

export type LampiranRow = { id: number; nama_asli: string; mime: string; ukuran: number; keterangan: string | null; created_at: string; diunggah_oleh: string | null; url: string };

export const lampiranKey = (entitas: string, id: number) => ["lampiran", entitas, id] as const;

export function useLampiran(entitas: string, entitasId: number | null | undefined) {
  return useQuery({
    queryKey: lampiranKey(entitas, entitasId ?? 0),
    queryFn: ({ signal }) => api.get<LampiranRow[]>("/lampiran", { entitas, entitas_id: entitasId! }, signal),
    enabled: Boolean(entitasId),
  });
}

/** Unggah satu file dengan progres (XHR, karena fetch belum punya progres unggah). */
export function uploadLampiran(file: File, entitas: string, entitasId: number, keterangan: string | undefined, onProgress?: (pct: number) => void, retried = false): Promise<LampiranRow> {
  return new Promise<LampiranRow>((resolve, reject) => {
    const fd = new FormData();
    fd.append("entitas", entitas);
    fd.append("entitas_id", String(entitasId));
    if (keterangan) fd.append("keterangan", keterangan);
    fd.append("file", file); // field file terakhir agar field teks sudah terbaca server
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/v1/lampiran");
    xhr.withCredentials = true;
    xhr.setRequestHeader("X-Requested-With", "simrs");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      // Access token kedaluwarsa saat memilih berkas → perbarui sesi lewat klien API
      // (satu refresh bersama) lalu unggah ulang SEKALI, alih-alih gagal "Sesi berakhir".
      if (xhr.status === 401 && !retried) {
        api
          .get("/auth/me")
          .then(() => uploadLampiran(file, entitas, entitasId, keterangan, onProgress, true))
          .then(resolve, reject);
        return;
      }
      try {
        const json = JSON.parse(xhr.responseText);
        if (xhr.status < 300 && json.success) resolve(json.data);
        else reject(new Error(json?.error?.message ?? `Unggah gagal (${xhr.status})`));
      } catch {
        reject(new Error(`Unggah gagal (${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error("Koneksi terputus saat mengunggah"));
    xhr.send(fd);
  });
}

const kindOf = (mime: string) => (mime === "application/pdf" ? "pdf" : mime === "application/dicom" ? "dicom" : mime.startsWith("image/") ? "image" : "file");

export function LampiranPanel({
  entitas,
  entitasId,
  canUpload = false,
  canDelete,
  accept = "image/*,application/pdf",
  jenisOptions,
  title = "Lampiran",
  maxSizeMb = 10,
  filter,
}: {
  entitas: string;
  entitasId: number;
  canUpload?: boolean;
  canDelete?: boolean;
  accept?: string;
  /** Pilihan jenis dokumen (disimpan sebagai keterangan), mis. ["KTP","KK"]. */
  jenisOptions?: string[];
  title?: string;
  maxSizeMb?: number;
  /** Saring baris yang ditampilkan (mis. sembunyikan foto profil). */
  filter?: (row: LampiranRow) => boolean;
}) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data, isLoading } = useLampiran(entitas, entitasId);
  const [jenis, setJenis] = useState(jenisOptions?.[0] ?? "");
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [camera, setCamera] = useState(false);
  const [viewer, setViewer] = useState<number | null>(null);

  const rows = (data ?? []).filter((r) => (filter ? filter(r) : true));
  const files: MediaFile[] = rows.map((r) => ({ url: r.url, name: r.nama_asli, mime: r.mime, caption: [r.keterangan, tanggalJam(r.created_at), r.diunggah_oleh].filter(Boolean).join(" · ") }));

  const upload = async (list: File[]) => {
    for (const f of list) {
      const key = `${f.name}-${f.size}-${Date.now()}`;
      setProgress((p) => ({ ...p, [key]: 0 }));
      try {
        await uploadLampiran(f, entitas, entitasId, jenis || undefined, (pct) => setProgress((p) => ({ ...p, [key]: pct })));
        toast.success(`${f.name} terunggah`);
      } catch (e) {
        toastGagal(e, { judul: f.name });
      } finally {
        setProgress((p) => {
          const n = { ...p };
          delete n[key];
          return n;
        });
      }
    }
    qc.invalidateQueries({ queryKey: lampiranKey(entitas, entitasId) });
  };

  const del = useMutation({
    mutationFn: ({ id, alasan }: { id: number; alasan: string }) => api.delete(`/lampiran/${id}`, { alasan }),
    onSuccess: () => {
      toast.success("Lampiran dihapus");
      qc.invalidateQueries({ queryKey: lampiranKey(entitas, entitasId) });
    },
    onError: (e) => toastGagal(e),
  });

  const onDelete = async (r: LampiranRow) => {
    const res = await confirm({ title: `Hapus "${r.nama_asli}"?`, description: "Berkas disembunyikan & tercatat di audit log.", tone: "danger", reason: true, confirmText: "Hapus" });
    // Ditunggu agar tombol hapus terkunci sampai selesai (anti hapus ganda); toast dari hook.
    if (res && typeof res === "object") await del.mutateAsync({ id: r.id, alasan: res.reason }).catch(() => undefined);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-bold">
          <Paperclip className="size-4 text-subtle" /> {title}
          <span className="text-xs font-medium text-subtle">({rows.length})</span>
        </h3>
        {canUpload && (
          <div className="flex items-center gap-2">
            {jenisOptions && jenisOptions.length > 0 && (
              <div className="w-44">
                <Select value={jenis} onChange={(e) => setJenis(e.target.value)} options={jenisOptions.map((j) => ({ value: j, label: j }))} aria-label="Jenis dokumen" />
              </div>
            )}
            <Button variant="outline" size="sm" icon={<Camera />} onClick={() => setCamera(true)}>
              Kamera
            </Button>
          </div>
        )}
      </div>

      {canUpload && <FileDropzone accept={accept} maxSizeMb={maxSizeMb} multiple onFiles={upload} />}

      {Object.entries(progress).map(([k, pct]) => (
        <div key={k} className="space-y-1">
          <p className="truncate text-xs text-muted">{k.split("-").slice(0, -2).join("-")}</p>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-3">
            <div className="h-full bg-primary-600 transition-[width]" style={{ width: `${pct}%` }} />
          </div>
        </div>
      ))}

      {isLoading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <EmptyState title="Belum ada lampiran" description={canUpload ? "Unggah scan dokumen atau ambil foto langsung dari kamera." : undefined} className="py-8" />
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {rows.map((r, idx) => {
            const k = kindOf(r.mime);
            return (
              <li key={r.id} className="group relative overflow-hidden rounded-xl border border-border bg-surface">
                <button type="button" onClick={() => setViewer(idx)} className="block w-full text-left" aria-label={`Buka ${r.nama_asli}`}>
                  <div className={cn("grid aspect-[4/3] place-items-center overflow-hidden bg-surface-2")}>
                    {k === "image" ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={r.url} alt="" loading="lazy" className="size-full object-cover transition-transform group-hover:scale-105" />
                    ) : k === "dicom" ? (
                      <ScanLine className="size-10 text-subtle" />
                    ) : (
                      <FileText className="size-10 text-danger/70" />
                    )}
                  </div>
                  <div className="space-y-0.5 p-2">
                    <p className="truncate text-xs font-semibold">{r.keterangan ? `${r.keterangan} · ` : ""}{r.nama_asli}</p>
                    <p className="truncate text-[11px] text-subtle">
                      {formatBytes(r.ukuran)} · {tanggalJam(r.created_at)}
                    </p>
                  </div>
                </button>
                {(canDelete ?? canUpload) && (
                  <button
                    type="button"
                    onClick={() => onDelete(r)}
                    disabled={del.isPending}
                    className="absolute right-1.5 top-1.5 grid size-7 place-items-center rounded-md bg-black/50 text-white transition-opacity hover:bg-danger focus:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0"
                    aria-label={`Hapus ${r.nama_asli}`}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <CameraCapture open={camera} onOpenChange={setCamera} onCapture={(f) => void upload([f])} />
      <MediaViewer files={files} index={viewer ?? 0} open={viewer !== null} onOpenChange={(o) => !o && setViewer(null)} />
    </div>
  );
}
