/** Berkas yang ditampilkan oleh MediaViewer. */
export type MediaFile = {
  /** URL file, mis. "/api/v1/lampiran/12" */
  url: string;
  name: string;
  mime: string;
  /** Keterangan opsional (tanggal, pengunggah). */
  caption?: string;
};
