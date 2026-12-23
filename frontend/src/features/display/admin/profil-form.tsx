"use client";

/**
 * Formulir PROFIL LAYAR — satu profil per TV/monitor: jenis layar, filter unit,
 * panel (layar gabungan), tema, interval, skala huruf, suara, teks berjalan khusus.
 * TV dibuka dengan /display/<jenis>?profil=<kode>; perubahan profil membuat TV
 * tersebut memuat ulang otomatis.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import type { Option } from "@/lib/types";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input, Select, Switch } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { LAYAR, PANEL_LABEL } from "../meta";
import type { JenisLayar, OpsiLayar, Panel } from "../api";
import { OPSI_KOSONG, useSimpanProfil, type ProfilInput, type ProfilLayar } from "./api-admin";

/** Jenis unit yang relevan untuk filter tiap layar. */
const JENIS_UNIT: Record<JenisLayar, string[] | null> = {
  antrean: ["POLI"],
  "jadwal-dokter": ["POLI"],
  gabungan: ["POLI"],
  farmasi: ["FARMASI"],
  kamar: ["RAWAT_INAP", "ICU"],
  informasi: null,
  igd: null,
};

export const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");

export function ProfilForm({ profil, onClose }: { profil: ProfilLayar | null; onClose: () => void }) {
  const [f, setF] = useState<ProfilInput>(() =>
    profil
      ? { kode: profil.kode, nama: profil.nama, jenis: profil.jenis, lokasi: profil.lokasi, aktif: Boolean(profil.aktif), opsi: { ...OPSI_KOSONG, ...profil.opsi } }
      : { kode: "", nama: "", jenis: "gabungan", lokasi: null, aktif: true, opsi: { ...OPSI_KOSONG, panel: ["antrean", "jadwal", "kamar"] } },
  );
  const [kodeManual, setKodeManual] = useState(!!profil);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const simpan = useSimpanProfil();
  const set = <K extends keyof ProfilInput>(k: K, v: ProfilInput[K]) => setF((x) => ({ ...x, [k]: v }));
  const setOpsi = <K extends keyof OpsiLayar>(k: K, v: OpsiLayar[K]) => setF((x) => ({ ...x, opsi: { ...x.opsi, [k]: v } }));

  const jenisUnit = JENIS_UNIT[f.jenis];
  const units = useQuery({
    queryKey: ["display-admin", "unit", jenisUnit],
    queryFn: ({ signal }) => api.get<Option<number>[]>("/master/unit/options", { jenis: jenisUnit ?? [] }, signal),
    enabled: !!jenisUnit,
    staleTime: 5 * 60_000,
  });

  const togglePanel = (p: Panel) => {
    const cur = f.opsi.panel;
    setOpsi("panel", cur.includes(p) ? cur.filter((x) => x !== p) : cur.length >= 4 ? cur : [...cur, p]);
  };
  const toggleUnit = (id: number) => {
    const cur = f.opsi.unit_ids;
    setOpsi("unit_ids", cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].slice(0, 30));
  };

  const kirim = async () => {
    const e: Record<string, string> = {};
    if (!f.nama.trim()) e.nama = "Nama layar wajib diisi";
    if (!/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(f.kode)) e.kode = "Huruf kecil, angka, dan tanda minus (mis. lobi-utama)";
    if (f.jenis === "gabungan" && !f.opsi.panel.length) e.panel = "Pilih minimal satu panel";
    const iv = f.opsi.interval_detik;
    if (iv !== null && !(Number.isInteger(iv) && iv >= 5 && iv <= 120)) e.interval_detik = "Isi bilangan bulat 5–120 (atau kosongkan)";
    if (!(f.opsi.skala >= 0.7 && f.opsi.skala <= 1.6)) e.skala = "Isi 0,7–1,6 (mis. 1,2)";
    setErrors(e);
    if (Object.keys(e).length) return;
    // Opsi yang tidak relevan untuk jenis layar ini dikosongkan.
    const opsi: OpsiLayar = { ...f.opsi, panel: f.jenis === "gabungan" ? f.opsi.panel : [], unit_ids: jenisUnit ? f.opsi.unit_ids : [] };
    // Toast sukses/galat ditangani hook (tetap tampil walau modal sudah tertutup).
    try {
      await simpan.mutateAsync({ id: profil?.id, data: { ...f, opsi } });
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields);
    }
  };

  const pakaiAntrean = f.jenis === "antrean" || (f.jenis === "gabungan" && f.opsi.panel.includes("antrean"));
  const pakaiJadwal = f.jenis === "jadwal-dokter" || (f.jenis === "gabungan" && f.opsi.panel.includes("jadwal"));
  const pakaiSuara = pakaiAntrean || f.jenis === "farmasi" || (f.jenis === "gabungan" && f.opsi.panel.includes("farmasi"));

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={profil ? "Ubah profil layar" : "Tambah profil layar"}
      description="Simpan pengaturan satu TV agar cukup dibuka dengan tautan pendek / kode QR."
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
        <FormGrid cols={2}>
          <Field label="Nama layar" required error={errors.nama}>
            <Input
              value={f.nama}
              maxLength={120}
              placeholder="mis. TV Lobi Utama"
              onChange={(e) => setF((x) => ({ ...x, nama: e.target.value, kode: kodeManual ? x.kode : slug(e.target.value) }))}
            />
          </Field>
          <Field label="Kode (untuk tautan)" required error={errors.kode} hint={`/display/${f.jenis}?profil=${f.kode || "…"}`}>
            <Input
              value={f.kode}
              maxLength={40}
              onChange={(e) => {
                setKodeManual(true);
                set("kode", e.target.value.toLowerCase());
              }}
            />
          </Field>
          <Field label="Jenis layar" required>
            <Select value={f.jenis} onChange={(e) => setF((x) => ({ ...x, jenis: e.target.value as JenisLayar, opsi: { ...x.opsi, unit_ids: [] } }))} options={LAYAR.map((l) => ({ value: l.jenis, label: l.label }))} />
          </Field>
          <Field label="Lokasi TV (catatan)">
            <Input value={f.lokasi ?? ""} maxLength={120} placeholder="mis. Ruang tunggu lantai 1" onChange={(e) => set("lokasi", e.target.value || null)} />
          </Field>
        </FormGrid>

        {f.jenis === "gabungan" && (
          <Field label="Panel (maks 4, urutan sesuai pilihan)" error={errors.panel}>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {(Object.keys(PANEL_LABEL) as Panel[]).map((p) => (
                <Checkbox
                  key={p}
                  label={`${PANEL_LABEL[p]}${f.opsi.panel.includes(p) ? ` (${f.opsi.panel.indexOf(p) + 1})` : ""}`}
                  checked={f.opsi.panel.includes(p)}
                  onChange={() => togglePanel(p)}
                />
              ))}
            </div>
          </Field>
        )}

        {jenisUnit && (
          <Field label={f.jenis === "kamar" ? "Ruang rawat yang ditampilkan" : f.jenis === "farmasi" ? "Depo farmasi yang ditampilkan" : "Poli yang ditampilkan"} hint="Kosongkan = semua.">
            <div className="flex max-h-40 flex-wrap gap-x-4 gap-y-2 overflow-y-auto rounded-lg border border-border p-2">
              {units.isLoading && <span className="text-sm text-subtle">Memuat…</span>}
              {(units.data ?? []).map((u) => (
                <Checkbox key={u.value} label={u.label} checked={f.opsi.unit_ids.includes(Number(u.value))} onChange={() => toggleUnit(Number(u.value))} />
              ))}
            </div>
          </Field>
        )}

        <FormGrid cols={3}>
          <Field label="Tema">
            <Select
              value={f.opsi.tema}
              onChange={(e) => setOpsi("tema", e.target.value as OpsiLayar["tema"])}
              options={[
                { value: "", label: "Ikuti pengaturan umum" },
                { value: "gelap", label: "Gelap" },
                { value: "terang", label: "Terang" },
                { value: "otomatis", label: "Otomatis (siang terang)" },
              ]}
            />
          </Field>
          <Field label="Ganti halaman (detik)" hint="Kosong = pengaturan umum (5–120)" error={errors.interval_detik}>
            <AngkaInput bulat value={f.opsi.interval_detik ?? ""} onChange={(v) => setOpsi("interval_detik", v === "" ? null : v)} trailing="detik" invalid={!!errors.interval_detik} />
          </Field>
          <Field label="Skala huruf" hint="0,7–1,6 (1 = bawaan)" error={errors.skala}>
            {/* Dulu input number: "1,2" ditolak browser → diam-diam kembali ke 1. */}
            <AngkaInput value={f.opsi.skala} onChange={(v) => setOpsi("skala", v === "" ? NaN : v)} invalid={!!errors.skala} />
          </Field>
          {pakaiAntrean && (
            <Field label="Jenis antrean">
              <Select
                value={f.opsi.jenis_antrean}
                onChange={(e) => setOpsi("jenis_antrean", e.target.value as OpsiLayar["jenis_antrean"])}
                options={[
                  { value: "POLI", label: "Poliklinik" },
                  { value: "ADMISI", label: "Pendaftaran" },
                  { value: "KASIR", label: "Kasir" },
                ]}
              />
            </Field>
          )}
          {pakaiJadwal && (
            <Field label="Jadwal dokter">
              <Select
                value={f.opsi.rentang}
                onChange={(e) => setOpsi("rentang", e.target.value as OpsiLayar["rentang"])}
                options={[
                  { value: "hari", label: "Hari ini (status realtime)" },
                  { value: "minggu", label: "Sepekan" },
                ]}
              />
            </Field>
          )}
          {pakaiSuara && (
            <Field label="Suara panggilan">
              <Switch checked={f.opsi.suara} onChange={(v) => setOpsi("suara", v)} label={f.opsi.suara ? "Aktif" : "Mati"} />
            </Field>
          )}
        </FormGrid>
        <Field label="Teks berjalan khusus TV ini" hint="Kosong = teks berjalan umum.">
          <Input value={f.opsi.teks} maxLength={300} onChange={(e) => setOpsi("teks", e.target.value)} />
        </Field>
        <Switch checked={f.aktif} onChange={(v) => set("aktif", v)} label={f.aktif ? "Profil aktif" : "Profil nonaktif (TV memakai pengaturan bawaan)"} />
      </div>
    </Modal>
  );
}
