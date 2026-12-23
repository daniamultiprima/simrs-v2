"use client";

/**
 * Formulir slide layar informasi (pengumuman, edukasi, info obat, tarif, jam kunjung,
 * gambar, video). Isi berupa teks polos — tidak ada HTML yang dirender di TV.
 * Gambar diunggah ke folder publik aman (PNG/JPG/WEBP ≤ 5 MB, dicek isi file di server).
 * URL video diperiksa server (https publik / YouTube) via core/url-guard.
 */
import { useRef, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { toast } from "sonner";
import { ImageUp, Plus, Trash2, X } from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { rupiah } from "@/lib/format";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input, Select, Switch, Textarea } from "@/components/ui/input";
import { AngkaInput, UangInput } from "@/components/ui/standar-input";
import { LAYAR } from "../meta";
import type { JenisLayar, JenisSlide, WarnaSlide } from "../api";
import { JENIS_SLIDE_LABEL, WARNA_LABEL, unggahGambar, useSimpanSlide, type Slide, type SlideInput } from "./api-admin";

const keInput = (s: string | null) => (s ? s.slice(0, 16).replace(" ", "T") : "");
const dariInput = (s: string) => (s ? `${s.replace("T", " ")}:00` : null);

const KOSONG: SlideInput = {
  judul: "",
  jenis: "PENGUMUMAN",
  isi: "",
  gambar_url: null,
  video_url: null,
  data: null,
  warna: "BRAND",
  durasi_detik: 12,
  layar: null,
  urutan: 0,
  aktif: true,
  mulai: null,
  selesai: null,
};

export function SlideForm({ slide, urutanBaru, durasiBawaan = 12, onClose }: { slide: Slide | null; urutanBaru: number; durasiBawaan?: number; onClose: () => void }) {
  const [f, setF] = useState<SlideInput>(() =>
    slide
      ? { ...slide, aktif: Boolean(slide.aktif), data: slide.data ?? null }
      : { ...KOSONG, urutan: urutanBaru, durasi_detik: durasiBawaan },
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [mengunggah, setMengunggah] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const simpan = useSimpanSlide();
  const set = <K extends keyof SlideInput>(k: K, v: SlideInput[K]) => setF((x) => ({ ...x, [k]: v }));

  const data = f.data ?? { layanan_ids: [], baris: [] };
  const setData = (d: typeof data) => set("data", d);

  // Nama layanan untuk ID yang tersimpan (mode ubah).
  const namaLayanan = useQueries({
    queries: data.layanan_ids.map((id) => ({
      queryKey: ["master", "layanan", id],
      queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ id: number; nama: string }>(`/master/layanan/${id}`, undefined, signal),
      staleTime: 5 * 60_000,
    })),
  });

  const pilihGambar = async (fl: File | undefined) => {
    if (!fl) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(fl.type)) return toast.error("Format gambar harus PNG, JPG, atau WEBP");
    if (fl.size > 5 * 1024 * 1024) return toast.error("Ukuran gambar maksimal 5 MB");
    setMengunggah(true);
    try {
      const { url } = await unggahGambar(fl);
      set("gambar_url", url);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setMengunggah(false);
      if (file.current) file.current.value = "";
    }
  };

  const kirim = async () => {
    const e: Record<string, string> = {};
    if (!f.judul.trim()) e.judul = "Judul wajib diisi";
    if (f.jenis === "GAMBAR" && !f.gambar_url) e.gambar_url = "Unggah gambar";
    if (f.jenis === "VIDEO" && !f.video_url) e.video_url = "Isi URL video";
    if (f.jenis === "TARIF" && !data.layanan_ids.length && !data.baris.length) e.data = "Pilih layanan atau tambah baris tarif";
    if (!(Number.isInteger(f.durasi_detik) && f.durasi_detik >= 3 && f.durasi_detik <= 600)) e.durasi_detik = "Isi bilangan bulat 3–600";
    setErrors(e);
    if (Object.keys(e).length) return;
    // Toast sukses/galat ditangani hook (tetap tampil walau modal sudah tertutup).
    try {
      await simpan.mutateAsync({ id: slide?.id, data: { ...f, data: f.jenis === "TARIF" ? data : null, video_url: f.jenis === "VIDEO" ? f.video_url : null } });
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields);
    }
  };

  const layarDipilih = f.layar ?? [];
  const toggleLayar = (j: JenisLayar) => {
    const next = layarDipilih.includes(j) ? layarDipilih.filter((x) => x !== j) : [...layarDipilih, j];
    set("layar", next.length ? next : null);
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={slide ? "Ubah slide" : "Tambah slide"}
      description="Slide tampil bergilir di layar Informasi dan panel informasi layar gabungan."
      onSubmit={kirim}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" loading={simpan.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid cols={3}>
          <Field label="Jenis" required>
            <Select value={f.jenis} onChange={(e) => set("jenis", e.target.value as JenisSlide)} options={Object.entries(JENIS_SLIDE_LABEL).map(([value, label]) => ({ value, label }))} />
          </Field>
          <Field label="Warna aksen">
            <Select value={f.warna} onChange={(e) => set("warna", e.target.value as WarnaSlide)} options={Object.entries(WARNA_LABEL).map(([value, label]) => ({ value, label }))} />
          </Field>
          <Field label="Durasi tampil (detik)" hint="3–600 detik" error={errors.durasi_detik}>
            <AngkaInput bulat value={f.durasi_detik} onChange={(v) => set("durasi_detik", v === "" ? NaN : v)} trailing="detik" invalid={!!errors.durasi_detik} />
          </Field>
        </FormGrid>
        <Field label="Judul" required error={errors.judul}>
          <Input value={f.judul} maxLength={150} onChange={(e) => set("judul", e.target.value)} placeholder="mis. Jadwal Vaksinasi Anak Bulan Ini" />
        </Field>
        {f.jenis !== "VIDEO" && f.jenis !== "GAMBAR" && (
          <Field label={f.jenis === "TARIF" ? "Keterangan (opsional)" : "Isi"} hint="Teks polos; baris baru = paragraf baru. Maks 2.000 karakter." error={errors.isi}>
            <Textarea rows={f.jenis === "TARIF" ? 2 : 5} maxLength={2000} value={f.isi ?? ""} onChange={(e) => set("isi", e.target.value)} />
          </Field>
        )}

        {f.jenis !== "VIDEO" && f.jenis !== "TARIF" && (
          <Field label={f.jenis === "GAMBAR" ? "Gambar / poster" : "Gambar pendamping (opsional)"} error={errors.gambar_url} hint="PNG/JPG/WEBP maks 5 MB. Disarankan 1920×1080 untuk poster penuh.">
            <div className="flex items-center gap-3">
              <div className="grid h-20 w-36 shrink-0 place-items-center overflow-hidden rounded-lg border border-dashed border-border-strong bg-surface-2">
                {f.gambar_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={f.gambar_url} alt="" className="max-h-full max-w-full object-contain" />
                ) : (
                  <ImageUp className="size-6 text-subtle" />
                )}
              </div>
              <Button size="sm" variant="outline" loading={mengunggah} onClick={() => file.current?.click()}>
                {f.gambar_url ? "Ganti" : "Unggah"}
              </Button>
              {f.gambar_url && (
                <Button size="sm" variant="danger-ghost" icon={<Trash2 />} onClick={() => set("gambar_url", null)}>
                  Hapus
                </Button>
              )}
              <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => pilihGambar(e.target.files?.[0])} />
            </div>
          </Field>
        )}

        {f.jenis === "VIDEO" && (
          <Field label="URL video" required error={errors.video_url} hint="Tautan YouTube (diputar tanpa suara & berulang) atau berkas https://….mp4 / .webm dari server publik.">
            <Input value={f.video_url ?? ""} maxLength={500} onChange={(e) => set("video_url", e.target.value)} placeholder="https://www.youtube.com/watch?v=…" />
          </Field>
        )}

        {f.jenis === "TARIF" && (
          <div className="space-y-3 rounded-xl border border-border p-3">
            <p className="text-[13px] font-semibold">Daftar tarif {errors.data && <span className="ml-2 text-danger">{errors.data}</span>}</p>
            <Field label="Dari master layanan (harga mengikuti tarif umum yang berlaku)">
              <Combobox<number>
                endpoint="/master/layanan/options"
                value={null}
                placeholder="Cari & tambahkan layanan…"
                onChange={(v) => v && !data.layanan_ids.includes(v) && data.layanan_ids.length < 40 && setData({ ...data, layanan_ids: [...data.layanan_ids, v] })}
              />
            </Field>
            {data.layanan_ids.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {data.layanan_ids.map((id, i) => (
                  <span key={id} className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-3 py-1 text-sm">
                    {namaLayanan[i]?.data?.nama ?? `Layanan #${id}`}
                    <button type="button" aria-label="Hapus" onClick={() => setData({ ...data, layanan_ids: data.layanan_ids.filter((x) => x !== id) })}>
                      <X className="size-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <p className="text-[13px] font-semibold">Baris manual</p>
            {data.baris.map((b, i) => (
              <div key={i} className="grid grid-cols-[1fr_9rem_1fr_auto] gap-2">
                <Input placeholder="Nama layanan" value={b.nama} maxLength={120} onChange={(e) => setData({ ...data, baris: data.baris.map((x, k) => (k === i ? { ...x, nama: e.target.value } : x)) })} />
                <UangInput
                  placeholder="Harga"
                  aria-label="Harga"
                  value={b.harga ?? ""}
                  onChange={(v) => setData({ ...data, baris: data.baris.map((x, k) => (k === i ? { ...x, harga: v === "" ? null : v } : x)) })}
                />
                <Input placeholder="Keterangan (opsional)" value={b.keterangan ?? ""} maxLength={120} onChange={(e) => setData({ ...data, baris: data.baris.map((x, k) => (k === i ? { ...x, keterangan: e.target.value || null } : x)) })} />
                <Button size="sm" variant="danger-ghost" icon={<Trash2 />} aria-label="Hapus baris" onClick={() => setData({ ...data, baris: data.baris.filter((_, k) => k !== i) })} />
              </div>
            ))}
            {data.baris.length > 0 && <p className="text-xs text-subtle">Pratinjau: {data.baris.filter((b) => b.nama).map((b) => `${b.nama} ${b.harga == null ? "" : rupiah(b.harga)}`).join(" · ")}</p>}
            <Button size="sm" variant="outline" icon={<Plus />} disabled={data.baris.length >= 40} onClick={() => setData({ ...data, baris: [...data.baris, { nama: "", harga: null, keterangan: null }] })}>
              Tambah baris
            </Button>
          </div>
        )}

        <Field label="Tampil di layar" hint="Kosongkan = tampil di semua layar yang memiliki panel informasi.">
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {LAYAR.filter((l) => l.jenis === "informasi" || l.jenis === "gabungan").map((l) => (
              <Checkbox key={l.jenis} label={l.label} checked={layarDipilih.includes(l.jenis)} onChange={() => toggleLayar(l.jenis)} />
            ))}
          </div>
        </Field>
        <FormGrid cols={3}>
          <Field label="Tampil mulai" hint="Opsional" error={errors.mulai}>
            <Input type="datetime-local" value={keInput(f.mulai)} onChange={(e) => set("mulai", dariInput(e.target.value))} />
          </Field>
          <Field label="Tampil sampai" hint="Opsional" error={errors.selesai}>
            <Input type="datetime-local" value={keInput(f.selesai)} onChange={(e) => set("selesai", dariInput(e.target.value))} />
          </Field>
          <Field label="Status">
            <Switch checked={f.aktif} onChange={(v) => set("aktif", v)} label={f.aktif ? "Aktif" : "Nonaktif"} />
          </Field>
        </FormGrid>
      </div>
    </Modal>
  );
}
