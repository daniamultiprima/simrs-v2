"use client";

/**
 * Form buat / ubah jadwal operasi.
 * - Ketersediaan ruang OK & dokter (operator/anestesi) tampil langsung di form (garis waktu per ruang,
 *   bentrok ditandai, saran jam kosong). Server tetap menegakkan aturan yang sama saat simpan
 *   (kunci ruang & dokter + cek tumpang tindih → 409 JADWAL_BENTROK); CITO boleh "paksa".
 * - Jadwal elektif yang diundur > 1 jam wajib alasan (dasar INM penundaan operasi).
 */
import { useState } from "react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import type { Kunjungan } from "@/lib/types";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select, Textarea, Checkbox } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { AngkaInput } from "@/components/ui/standar-input";
import { toInputDate } from "@/lib/format";
import { useOkMutation, useRuangOk, type JadwalOperasi } from "./api";
import { KunjunganPicker } from "./kunjungan-picker";
import { KetersediaanOk } from "./ketersediaan-ok";
import { FormError } from "@/components/ui/form-error";

type Form = {
  tanggal_operasi: string;
  jam_mulai: string;
  durasi_menit: number | "";
  ruang_ok: string;
  jenis_tindakan: string;
  layanan_id: number | null;
  dokter_operator_id: number | null;
  dokter_anestesi_id: number | null;
  jenis_anestesi: string;
  prioritas: "ELEKTIF" | "CITO";
  is_sc_emergensi: boolean;
  catatan: string;
  alasan_tunda: string;
  paksa: boolean;
};

const DOKTER = { profesi: ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"] };

export function JadwalForm({
  open,
  onOpenChange,
  jadwal,
  kunjungan: kunjunganAwal,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  jadwal?: JadwalOperasi | null;
  kunjungan?: Kunjungan | null;
  onSaved?: (j: JadwalOperasi) => void;
}) {
  // Dimuat saat dialog dibuka saja: form ini selalu terpasang di tab Operasi RME, dan peran yang hanya
  // boleh membaca RME (mis. nutrisionis) tidak berizin ok.lihat → 403 berulang tanpa pernah membuka form.
  const ruang = useRuangOk(open);
  const [kunjungan, setKunjungan] = useState<Kunjungan | null>(kunjunganAwal ?? null);
  const [f, setF] = useState<Form>(() => empty());
  const [error, setError] = useState<string | null>(null);
  // Pesan galat per kolom (validasi klien + `details` 422 server).
  const [fe, setFe] = useState<Record<string, string>>({});
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((p) => ({ ...p, [k]: v }));

  function empty(): Form {
    return { tanggal_operasi: toInputDate(), jam_mulai: "", durasi_menit: 60, ruang_ok: "", jenis_tindakan: "", layanan_id: null, dokter_operator_id: null, dokter_anestesi_id: null, jenis_anestesi: "", prioritas: "ELEKTIF", is_sc_emergensi: false, catatan: "", alasan_tunda: "", paksa: false };
  }

  // Isi ulang form saat dialog dibuka / data berganti (pola reset-saat-render).
  const resetKey = open ? `${jadwal?.id ?? "baru"}-${kunjunganAwal?.id ?? ""}` : null;
  const [prevKey, setPrevKey] = useState<string | null>(null);
  if (resetKey !== prevKey) {
    setPrevKey(resetKey);
    if (resetKey) {
      setError(null);
      setFe({});
      setKunjungan(kunjunganAwal ?? null);
      if (jadwal) {
        setF({
          tanggal_operasi: jadwal.tanggal_operasi,
          jam_mulai: jadwal.jam_mulai?.slice(0, 5) ?? "",
          durasi_menit: Number(jadwal.durasi_menit),
          ruang_ok: String(jadwal.ruang_ok),
          jenis_tindakan: jadwal.jenis_tindakan,
          layanan_id: jadwal.layanan_id,
          dokter_operator_id: jadwal.dokter_operator_id,
          dokter_anestesi_id: jadwal.dokter_anestesi_id,
          jenis_anestesi: jadwal.jenis_anestesi ?? "",
          prioritas: jadwal.prioritas,
          is_sc_emergensi: Boolean(jadwal.is_sc_emergensi),
          catatan: jadwal.catatan ?? "",
          alasan_tunda: "",
          paksa: false,
        });
      } else setF(empty());
    }
  }

  const save = useOkMutation((body: Record<string, unknown>) =>
    jadwal ? api.patch<JadwalOperasi>(`/kamar-operasi/jadwal/${jadwal.id}`, body) : api.post<JadwalOperasi>("/kamar-operasi/jadwal", body),
  );

  const durasiErr = f.durasi_menit === "" ? "Wajib diisi" : !Number.isInteger(f.durasi_menit) ? "Isi menit bulat, mis. 90" : f.durasi_menit < 10 ? "Minimal 10 menit" : undefined;

  const submit = async () => {
    setError(null);
    const galat: Record<string, string> = {};
    if (!jadwal && !kunjungan) galat.kunjungan_id = "Pilih kunjungan pasien terlebih dahulu";
    if (!f.tanggal_operasi) galat.tanggal_operasi = "Tanggal operasi wajib diisi";
    if (!f.ruang_ok) galat.ruang_ok = "Ruang operasi wajib dipilih";
    if (!f.jenis_tindakan.trim()) galat.jenis_tindakan = "Jenis tindakan wajib diisi";
    if (!f.dokter_operator_id) galat.dokter_operator_id = "Dokter operator wajib dipilih";
    setFe(galat);
    if (Object.keys(galat).length || durasiErr) return setError("Lengkapi isian yang ditandai");
    const body: Record<string, unknown> = {
      ...f,
      ruang_ok: f.ruang_ok ? Number(f.ruang_ok) : undefined,
      jam_mulai: f.jam_mulai || null,
      jenis_anestesi: f.jenis_anestesi || null,
      catatan: f.catatan || null,
      alasan_tunda: f.alasan_tunda || undefined,
    };
    if (!jadwal) body.kunjungan_id = kunjungan!.id;
    try {
      const j = await save.mutateAsync(body);
      toast.success(jadwal ? "Jadwal diperbarui" : `Jadwal operasi ${j.kodebooking} dibuat`);
      onOpenChange(false);
      onSaved?.(j);
    } catch (e) {
      if (e instanceof ApiError && e.fields) setFe(e.fields as Record<string, string>);
      // Bentrok jadwal (409): pesan server sudah lengkap (ruang/dokter, jam, kode booking) — tampilkan utuh.
      setError(e instanceof ApiError ? (e.code === "JADWAL_BENTROK" || !e.fields ? e.message : Object.values(e.fields).join(" · ")) : "Gagal menyimpan");
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title={jadwal ? `Ubah Jadwal ${jadwal.kodebooking}` : "Jadwalkan Operasi"}
      description="Jadwal operasi juga ditampilkan ke pasien JKN melalui Mobile JKN."
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={save.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {error && <FormError>{error}</FormError>}
        {!jadwal && (
          <Field label="Pasien / kunjungan" required error={fe.kunjungan_id}>
            <KunjunganPicker value={kunjungan} onChange={setKunjungan} />
          </Field>
        )}
        <FormGrid cols={3}>
          <Field label="Tanggal operasi" required error={fe.tanggal_operasi}>
            <Input type="date" value={f.tanggal_operasi} onChange={(e) => set("tanggal_operasi", e.target.value)} />
          </Field>
          <Field label="Jam mulai" error={fe.jam_mulai}>
            <Input type="time" value={f.jam_mulai} onChange={(e) => set("jam_mulai", e.target.value)} />
          </Field>
          <Field label="Perkiraan durasi" error={durasiErr}>
            <AngkaInput bulat value={f.durasi_menit} onChange={(v) => set("durasi_menit", v)} trailing="menit" invalid={!!durasiErr} />
          </Field>
          <Field label="Ruang operasi" required error={fe.ruang_ok}>
            <Select value={f.ruang_ok} onChange={(e) => set("ruang_ok", e.target.value)} placeholder="— Pilih —" options={(ruang.data ?? []).map((r) => ({ value: r.id, label: r.nama }))} />
          </Field>
          <Field label="Prioritas">
            <Select value={f.prioritas} onChange={(e) => set("prioritas", e.target.value as Form["prioritas"])} options={[{ value: "ELEKTIF", label: "Elektif (terencana)" }, { value: "CITO", label: "CITO (segera)" }]} />
          </Field>
          <Field label="Jenis anestesi">
            <Select value={f.jenis_anestesi} onChange={(e) => set("jenis_anestesi", e.target.value)} placeholder="— Pilih —" options={["UMUM", "SPINAL", "EPIDURAL", "BLOK", "LOKAL", "SEDASI"].map((v) => ({ value: v, label: v }))} />
          </Field>
        </FormGrid>
        {f.tanggal_operasi && (
          <KetersediaanOk
            tanggal={f.tanggal_operasi}
            jamMulai={f.jam_mulai}
            durasi={typeof f.durasi_menit === "number" ? f.durasi_menit : 60}
            ruangId={f.ruang_ok ? Number(f.ruang_ok) : null}
            operatorId={f.dokter_operator_id}
            anestesiId={f.dokter_anestesi_id}
            kecualiId={jadwal?.id}
            onPilihRuang={(id) => set("ruang_ok", String(id))}
            onPilihJam={(hhmm) => set("jam_mulai", hhmm)}
          />
        )}
        <Field label="Jenis tindakan / nama operasi" required error={fe.jenis_tindakan}>
          <Input value={f.jenis_tindakan} onChange={(e) => set("jenis_tindakan", e.target.value)} placeholder="mis. Appendektomi laparoskopi" />
        </Field>
        <FormGrid cols={2}>
          <Field label="Tarif tindakan (masuk tagihan saat selesai)" hint="Kosongkan bila tarif dicatat terpisah">
            <Combobox endpoint="/master/layanan/options" params={{ kategori: ["OPERASI", "TINDAKAN"] }} value={f.layanan_id} onChange={(v) => set("layanan_id", v as number | null)} placeholder="Cari tindakan…" initialLabel={jadwal?.layanan_nama ?? undefined} />
          </Field>
          <Field label="Dokter operator" required error={fe.dokter_operator_id}>
            <Combobox endpoint="/master/nakes/options" params={DOKTER} value={f.dokter_operator_id} onChange={(v) => set("dokter_operator_id", v as number | null)} placeholder="Pilih dokter" initialLabel={jadwal?.operator_nama} />
          </Field>
          <Field label="Dokter anestesi">
            <Combobox endpoint="/master/nakes/options" params={DOKTER} value={f.dokter_anestesi_id} onChange={(v) => set("dokter_anestesi_id", v as number | null)} placeholder="Pilih dokter anestesi" initialLabel={jadwal?.anestesi_nama ?? undefined} />
          </Field>
          <div className="flex flex-col justify-end gap-2 pb-1">
            <Checkbox checked={f.is_sc_emergensi} onChange={(e) => setF((p) => ({ ...p, is_sc_emergensi: e.target.checked, prioritas: e.target.checked ? "CITO" : p.prioritas }))} label="Seksio sesarea emergensi (dicatat untuk INM waktu tanggap SC)" />
            {f.prioritas === "CITO" && <Checkbox checked={f.paksa} onChange={(e) => set("paksa", e.target.checked)} label="CITO: tetap jadwalkan walau ruang / dokter bentrok" />}
          </div>
        </FormGrid>
        {jadwal && jadwal.prioritas === "ELEKTIF" && (
          <Field label="Alasan perubahan / penundaan" error={fe.alasan_tunda} hint="Wajib bila jadwal diundur lebih dari 1 jam (indikator mutu penundaan operasi elektif)">
            <Input value={f.alasan_tunda} onChange={(e) => set("alasan_tunda", e.target.value)} />
          </Field>
        )}
        <Field label="Catatan">
          <Textarea rows={2} value={f.catatan} onChange={(e) => set("catatan", e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
