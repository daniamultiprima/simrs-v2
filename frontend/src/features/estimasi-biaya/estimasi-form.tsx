"use client";

/**
 * FORM ESTIMASI BIAYA (baru / ubah DRAF).
 * Petugas memilih pasien, penjamin, jenis layanan, kelas kamar & perkiraan lama rawat, lalu menambah
 * item: layanan master (tarif aktual per kelas), paket, atau perkiraan manual (mis. obat & BMHP).
 * "Hitung" memanggil server (tarif & kontrak penjamin aktual) tanpa menyimpan; "Simpan draf" menyimpan.
 */
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Calculator, Plus, Save, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, toInputDate } from "@/lib/format";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { AngkaInput, TanggalInput, UangInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert } from "@/components/ui/feedback";
import { Combobox } from "@/components/ui/combobox";
import type { Option } from "@/lib/types";
import { DasarJaminan, RingkasEstimasi, TabelItemEstimasi } from "./hasil-view";
import {
  LABEL_JENIS,
  LABEL_SUMBER,
  NAIK_KELAS,
  bodyDariIsian,
  useEstimasiAction,
  useOpsiEstimasi,
  type Estimasi,
  type HasilHitung,
  type Isian,
  type ItemIsian,
  type JenisLayanan,
  type SumberTagihan,
} from "./api";

export const ISIAN_KOSONG: Isian = {
  pasien_id: null,
  kunjungan_id: null,
  penjamin_id: null,
  jenis_layanan: "RAWAT_INAP",
  kelas_id: null,
  los_min: "",
  los_maks: "",
  tanggal_rencana: "",
  dokter_id: null,
  diagnosa_kerja: "",
  rencana_tindakan: "",
  catatan: "",
  jkn: { hak_kelas: "", naik_kelas: "", tarif_kelas_1: "", tarif_kelas_2: "" },
  items: [],
};

type Galat = Record<string, string>;

/** Validasi sisi klien (server tetap memvalidasi ulang). */
function validasi(f: Isian, penjaminJenis: string | null): Galat {
  const e: Galat = {};
  if (!f.pasien_id) e.pasien_id = "Pilih pasien";
  if (!f.penjamin_id) e.penjamin_id = "Pilih penjamin";
  const adaLos = f.los_min !== "" || f.los_maks !== "";
  if (f.jenis_layanan === "RAWAT_INAP" && f.los_min === "") e.los_min = "Isi perkiraan lama rawat";
  if (adaLos) {
    if (f.los_min === "" || !(f.los_min >= 1)) e.los_min = "Minimal 1 hari";
    if (f.los_maks === "" || !(f.los_maks >= 1)) e.los_maks = "Minimal 1 hari";
    else if (f.los_min !== "" && f.los_maks < f.los_min) e.los_maks = "Tidak boleh lebih kecil dari minimum";
    if (!f.kelas_id) e.kelas_id = "Pilih kelas kamar";
  }
  if (f.tanggal_rencana && f.tanggal_rencana < toInputDate()) e.tanggal_rencana = "Tidak boleh sebelum hari ini";
  if (!adaLos && f.items.length === 0) e.items = "Tambahkan minimal satu item";
  f.items.forEach((it, i) => {
    if (it.jenis === "LAYANAN") {
      if (!it.layanan_id) e[`items.${i}.layanan_id`] = "Pilih layanan";
      if (it.qty_min === "" || !(it.qty_min > 0)) e[`items.${i}.qty_min`] = "Jumlah > 0";
      if (it.qty_maks !== "" && it.qty_min !== "" && it.qty_maks < it.qty_min) e[`items.${i}.qty_maks`] = "≥ minimum";
      if (it.per_hari && !adaLos) e[`items.${i}.per_hari`] = "Isi lama rawat";
    } else if (it.jenis === "PAKET") {
      if (!it.paket_id) e[`items.${i}.paket_id`] = "Pilih paket";
    } else {
      if (!it.deskripsi.trim()) e[`items.${i}.deskripsi`] = "Uraian wajib diisi";
      if (it.harga_min === "") e[`items.${i}.harga_min`] = "Wajib diisi";
      if (it.harga_maks !== "" && it.harga_min !== "" && it.harga_maks < it.harga_min) e[`items.${i}.harga_maks`] = "≥ minimum";
      if (it.per_hari && !adaLos) e[`items.${i}.per_hari`] = "Isi lama rawat";
    }
  });
  if (penjaminJenis === "BPJS" && f.jkn.naik_kelas) {
    if (!f.jkn.hak_kelas) e["jkn.hak_kelas"] = "Isi hak kelas peserta";
    if (f.jkn.tarif_kelas_1 === "") e["jkn.tarif_kelas_1"] = "Isi perkiraan tarif INA-CBG kelas 1";
    if (f.jkn.hak_kelas === "2" && f.jkn.tarif_kelas_2 === "") e["jkn.tarif_kelas_2"] = "Isi perkiraan tarif INA-CBG kelas 2";
  }
  return e;
}

export function EstimasiForm({ awal, estimasi, label = {} }: { awal?: Isian; estimasi?: Estimasi; label?: { pasien?: string; penjamin?: string; penjamin_jenis?: string; dokter?: string } }) {
  const router = useRouter();
  const opsi = useOpsiEstimasi();
  const action = useEstimasiAction();
  const [f, setF] = useState<Isian>(awal ?? ISIAN_KOSONG);
  const [err, setErr] = useState<Galat>({});
  const [penjaminJenis, setPenjaminJenis] = useState<string | null>(label.penjamin_jenis ?? null);
  const [hasil, setHasil] = useState<HasilHitung | null>(null);
  const [menghitung, setMenghitung] = useState(false);

  const ubah = (patch: Partial<Isian>) => {
    setF((x) => ({ ...x, ...patch }));
    setHasil(null);
  };
  const ubahItem = (i: number, patch: Partial<ItemIsian>) => {
    setF((x) => ({ ...x, items: x.items.map((it, j) => (j === i ? ({ ...it, ...patch } as ItemIsian) : it)) }));
    setHasil(null);
  };
  const hapusItem = (i: number) => {
    setF((x) => ({ ...x, items: x.items.filter((_, j) => j !== i) }));
    setHasil(null);
  };
  const tambah = (jenis: ItemIsian["jenis"]) => {
    const baru: ItemIsian =
      jenis === "LAYANAN"
        ? { jenis, layanan_id: null, qty_min: 1, qty_maks: "", per_hari: false, tidak_dijamin: false }
        : jenis === "PAKET"
          ? { jenis, paket_id: null, tidak_dijamin: false }
          : { jenis, deskripsi: "", sumber: "OBAT", harga_min: "", harga_maks: "", qty_min: 1, qty_maks: "", per_hari: false, tidak_dijamin: false };
    setF((x) => ({ ...x, items: [...x.items, baru] }));
    setHasil(null);
  };

  const kelasOpsi = useMemo(
    () =>
      (opsi.data?.kelas ?? []).map((k) => ({
        value: String(k.id),
        label: k.jumlah_kamar ? `${k.nama} — ${k.tarif_min === k.tarif_maks ? rupiah(k.tarif_min) : `${rupiah(k.tarif_min)}–${rupiah(k.tarif_maks)}`}/hari` : `${k.nama} (tanpa kamar aktif)`,
      })),
    [opsi.data],
  );

  const periksa = () => {
    const e = validasi(f, penjaminJenis);
    setErr(e);
    if (Object.keys(e).length) {
      toast.error("Periksa kembali isian yang ditandai");
      return false;
    }
    return true;
  };

  const hitung = async () => {
    if (!periksa()) return;
    setMenghitung(true);
    try {
      setHasil(await api.post<HasilHitung>("/estimasi-biaya/hitung", bodyDariIsian(f)));
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    } finally {
      setMenghitung(false);
    }
  };

  const simpan = async () => {
    if (!periksa()) return;
    try {
      const r = estimasi
        ? await action.mutateAsync({ method: "PUT", path: `/estimasi-biaya/${estimasi.id}`, body: bodyDariIsian(f) })
        : await action.mutateAsync({ path: "/estimasi-biaya", body: bodyDariIsian(f) });
      toast.success(estimasi ? "Estimasi diperbarui" : `Draf ${r.no_estimasi} disimpan`);
      router.push(`/estimasi-biaya/${r.id}`);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };

  const adaLos = f.los_min !== "" || f.los_maks !== "";
  const BARU = !estimasi;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Pasien & rencana layanan" />
        <FormGrid cols={2}>
          <Field label="Pasien" required error={err.pasien_id}>
            <Combobox<number>
              endpoint="/estimasi-biaya/opsi/pasien"
              minChars={2}
              value={f.pasien_id}
              initialLabel={label.pasien}
              disabled={!BARU}
              onChange={(v) => ubah({ pasien_id: v, kunjungan_id: null })}
              placeholder="Cari nama / No. RM / No. kartu"
            />
          </Field>
          <Field label="Kunjungan (opsional)" hint="Tautkan bila pasien sudah terdaftar — pembanding biaya berjalan tampil di kasir" error={err.kunjungan_id}>
            <Combobox<number>
              key={f.pasien_id ?? 0}
              endpoint="/estimasi-biaya/opsi/kunjungan"
              params={{ pasien_id: f.pasien_id ?? undefined }}
              disabled={!f.pasien_id}
              value={f.kunjungan_id}
              onChange={(v) => ubah({ kunjungan_id: v })}
              placeholder="— Belum ada kunjungan —"
              clearable
            />
          </Field>
          <Field label="Penjamin" required error={err.penjamin_id}>
            <Combobox<number>
              endpoint="/estimasi-biaya/opsi/penjamin"
              value={f.penjamin_id}
              initialLabel={label.penjamin}
              onChange={(v, o) => {
                setPenjaminJenis(((o as (Option<number> & { jenis?: string }) | null)?.jenis as string | undefined) ?? null);
                ubah({ penjamin_id: v });
              }}
              placeholder="Umum / BPJS / asuransi / perusahaan"
            />
          </Field>
          <Field label="Jenis layanan" required>
            <Select
              value={f.jenis_layanan}
              onChange={(e) => ubah({ jenis_layanan: e.target.value as JenisLayanan })}
              options={Object.entries(LABEL_JENIS).map(([value, l]) => ({ value, label: l }))}
            />
          </Field>
          <Field label="Kelas kamar / tarif" required={adaLos || f.jenis_layanan === "RAWAT_INAP"} error={err.kelas_id} hint="Tarif layanan mengikuti kelas ini (bila ada tarif khusus kelas)">
            <Select value={f.kelas_id ? String(f.kelas_id) : ""} onChange={(e) => ubah({ kelas_id: e.target.value ? Number(e.target.value) : null })} placeholder={adaLos || f.jenis_layanan === "RAWAT_INAP" ? "— Pilih kelas kamar —" : "— Tanpa kelas (tarif umum) —"} invalid={Boolean(err.kelas_id)} options={kelasOpsi} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Lama rawat min (hari)" required={f.jenis_layanan === "RAWAT_INAP"} error={err.los_min}>
              <AngkaInput value={f.los_min} onChange={(v) => ubah({ los_min: v === "" ? "" : Math.round(v) })} invalid={Boolean(err.los_min)} />
            </Field>
            <Field label="Lama rawat maks (hari)" required={f.jenis_layanan === "RAWAT_INAP"} error={err.los_maks}>
              <AngkaInput value={f.los_maks} onChange={(v) => ubah({ los_maks: v === "" ? "" : Math.round(v) })} invalid={Boolean(err.los_maks)} />
            </Field>
          </div>
          <Field label="Rencana tanggal layanan" error={err.tanggal_rencana} hint="Dasar tarif & kontrak yang berlaku (kosong = hari ini)">
            <TanggalInput value={f.tanggal_rencana} onChange={(v) => ubah({ tanggal_rencana: v ?? "" })} />
          </Field>
          <Field label="DPJP / operator">
            <Combobox<number> endpoint="/estimasi-biaya/opsi/dokter" value={f.dokter_id} initialLabel={label.dokter} onChange={(v) => ubah({ dokter_id: v })} placeholder="Opsional" clearable />
          </Field>
          <Field label="Diagnosis kerja">
            <Input value={f.diagnosa_kerja} onChange={(e) => ubah({ diagnosa_kerja: e.target.value })} maxLength={255} />
          </Field>
          <Field label="Rencana tindakan">
            <Input value={f.rencana_tindakan} onChange={(e) => ubah({ rencana_tindakan: e.target.value })} maxLength={500} />
          </Field>
        </FormGrid>
      </Card>

      {penjaminJenis === "BPJS" && (
        <Card>
          <CardHeader title="Peserta JKN" description="Pelayanan sesuai hak kelas dijamin paket INA-CBG. Isi bagian ini hanya bila pasien meminta naik kelas rawat inap (PMK 3/2023 Ps. 48)." />
          <FormGrid cols={4}>
            <Field label="Hak kelas" error={err["jkn.hak_kelas"]}>
              <Select value={f.jkn.hak_kelas} onChange={(e) => ubah({ jkn: { ...f.jkn, hak_kelas: e.target.value } })} placeholder="—" options={[{ value: "1", label: "Kelas 1" }, { value: "2", label: "Kelas 2" }, { value: "3", label: "Kelas 3" }]} />
            </Field>
            <Field label="Naik kelas ke">
              <Select value={f.jkn.naik_kelas} onChange={(e) => ubah({ jkn: { ...f.jkn, naik_kelas: e.target.value } })} placeholder="Tidak naik kelas" options={Object.entries(NAIK_KELAS).map(([value, l]) => ({ value, label: l }))} />
            </Field>
            <Field label="Perkiraan tarif INA-CBG kelas 1" error={err["jkn.tarif_kelas_1"]}>
              <UangInput value={f.jkn.tarif_kelas_1} onChange={(v) => ubah({ jkn: { ...f.jkn, tarif_kelas_1: v } })} disabled={!f.jkn.naik_kelas} />
            </Field>
            <Field label="Perkiraan tarif INA-CBG kelas 2" error={err["jkn.tarif_kelas_2"]}>
              <UangInput value={f.jkn.tarif_kelas_2} onChange={(v) => ubah({ jkn: { ...f.jkn, tarif_kelas_2: v } })} disabled={!f.jkn.naik_kelas || f.jkn.hak_kelas !== "2"} />
            </Field>
          </FormGrid>
        </Card>
      )}

      <Card>
        <CardHeader
          title="Item biaya"
          description={adaLos ? "Biaya kamar dihitung otomatis dari kelas × lama rawat." : "Tambahkan layanan, paket, atau perkiraan manual."}
          actions={
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" icon={<Plus className="size-4" />} onClick={() => tambah("LAYANAN")}>
                Layanan
              </Button>
              <Button size="sm" variant="outline" icon={<Plus className="size-4" />} onClick={() => tambah("PAKET")}>
                Paket
              </Button>
              <Button size="sm" variant="outline" icon={<Plus className="size-4" />} onClick={() => tambah("MANUAL")}>
                Perkiraan manual
              </Button>
            </div>
          }
        />
        {err.items && <Alert tone="danger">{err.items}</Alert>}
        <div className="space-y-3">
          {f.items.map((it, i) => (
            <div key={i} className="rounded-xl border border-border p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase text-muted">
                  {i + 1}. {it.jenis === "LAYANAN" ? "Layanan" : it.jenis === "PAKET" ? "Paket" : "Perkiraan manual"}
                </p>
                <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" />} onClick={() => hapusItem(i)} aria-label={`Hapus item ${i + 1}`}>
                  Hapus
                </Button>
              </div>
              {it.jenis === "LAYANAN" && (
                <FormGrid cols={4}>
                  <Field label="Layanan" required error={err[`items.${i}.layanan_id`]} className="sm:col-span-2">
                    <Combobox<number> endpoint="/estimasi-biaya/opsi/layanan" value={it.layanan_id} initialLabel={it.label} onChange={(v, o) => ubahItem(i, { layanan_id: v, label: o?.label })} placeholder="Cari tindakan / pemeriksaan" />
                  </Field>
                  <Field label={it.per_hari ? "Jumlah/hari min" : "Jumlah min"} required error={err[`items.${i}.qty_min`]}>
                    <AngkaInput value={it.qty_min} onChange={(v) => ubahItem(i, { qty_min: v })} invalid={Boolean(err[`items.${i}.qty_min`])} />
                  </Field>
                  <Field label={it.per_hari ? "Jumlah/hari maks" : "Jumlah maks"} error={err[`items.${i}.qty_maks`]} hint="Kosong = sama">
                    <AngkaInput value={it.qty_maks} onChange={(v) => ubahItem(i, { qty_maks: v })} />
                  </Field>
                  <Field error={err[`items.${i}.per_hari`]} className="sm:col-span-4">
                    <div className="flex flex-wrap gap-4">
                      <Checkbox checked={it.per_hari} onChange={(e) => ubahItem(i, { per_hari: e.target.checked })} label="Dikalikan lama rawat (mis. visite, asuhan)" />
                      <Checkbox checked={it.tidak_dijamin} onChange={(e) => ubahItem(i, { tidak_dijamin: e.target.checked })} label="Tidak dijamin penjamin" />
                    </div>
                  </Field>
                </FormGrid>
              )}
              {it.jenis === "PAKET" && (
                <FormGrid cols={2}>
                  <Field label="Paket" required error={err[`items.${i}.paket_id`]}>
                    <Combobox<number> endpoint="/estimasi-biaya/opsi/paket" value={it.paket_id} initialLabel={it.label} onChange={(v, o) => ubahItem(i, { paket_id: v, label: o?.label })} placeholder="Cari paket layanan" />
                  </Field>
                  <Field label=" ">
                    <Checkbox checked={it.tidak_dijamin} onChange={(e) => ubahItem(i, { tidak_dijamin: e.target.checked })} label="Tidak dijamin penjamin" />
                  </Field>
                </FormGrid>
              )}
              {it.jenis === "MANUAL" && (
                <FormGrid cols={4}>
                  <Field label="Uraian" required error={err[`items.${i}.deskripsi`]} className="sm:col-span-2">
                    <Input value={it.deskripsi} onChange={(e) => ubahItem(i, { deskripsi: e.target.value })} maxLength={200} placeholder="mis. Obat & BMHP selama rawat" />
                  </Field>
                  <Field label="Kategori">
                    <Select value={it.sumber} onChange={(e) => ubahItem(i, { sumber: e.target.value as SumberTagihan })} options={Object.entries(LABEL_SUMBER).map(([value, l]) => ({ value, label: l }))} />
                  </Field>
                  <Field label="Jumlah" error={err[`items.${i}.qty_min`]}>
                    <AngkaInput value={it.qty_min} onChange={(v) => ubahItem(i, { qty_min: v })} />
                  </Field>
                  <Field label="Harga min" required error={err[`items.${i}.harga_min`]}>
                    <UangInput value={it.harga_min} onChange={(v) => ubahItem(i, { harga_min: v })} invalid={Boolean(err[`items.${i}.harga_min`])} />
                  </Field>
                  <Field label="Harga maks" error={err[`items.${i}.harga_maks`]} hint="Kosong = sama">
                    <UangInput value={it.harga_maks} onChange={(v) => ubahItem(i, { harga_maks: v })} />
                  </Field>
                  <Field error={err[`items.${i}.per_hari`]} className="sm:col-span-2">
                    <div className="flex flex-wrap gap-4 pt-6">
                      <Checkbox checked={it.per_hari} onChange={(e) => ubahItem(i, { per_hari: e.target.checked })} label="Per hari rawat" />
                      <Checkbox checked={it.tidak_dijamin} onChange={(e) => ubahItem(i, { tidak_dijamin: e.target.checked })} label="Tidak dijamin" />
                    </div>
                  </Field>
                </FormGrid>
              )}
            </div>
          ))}
          {!f.items.length && <p className="text-sm text-muted">{adaLos ? "Biaya kamar akan dihitung otomatis. Tambahkan tindakan, operasi, obat & BMHP bila perlu." : "Belum ada item."}</p>}
        </div>
      </Card>

      <Card>
        <CardHeader title="Catatan" />
        <Textarea value={f.catatan} onChange={(e) => ubah({ catatan: e.target.value })} rows={2} maxLength={500} placeholder="Catatan untuk pasien (opsional)" />
      </Card>

      {hasil && (
        <Card>
          <CardHeader title="Hasil perhitungan" description={`Tarif & kontrak per ${hasil.tanggal_hitung}`} />
          <div className="space-y-4">
            <RingkasEstimasi r={hasil.ringkas} mode={hasil.mode} />
            <DasarJaminan mode={hasil.mode} kontrak={hasil.kontrak} peringatan={hasil.peringatan} />
            <TabelItemEstimasi items={hasil.items} />
          </div>
        </Card>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={() => router.back()}>
          Batal
        </Button>
        <Button variant="outline" icon={<Calculator className="size-4" />} loading={menghitung} onClick={hitung}>
          Hitung
        </Button>
        <Button icon={<Save className="size-4" />} loading={action.isPending} onClick={simpan}>
          {estimasi ? "Simpan perubahan" : "Simpan draf"}
        </Button>
      </div>
    </div>
  );
}
