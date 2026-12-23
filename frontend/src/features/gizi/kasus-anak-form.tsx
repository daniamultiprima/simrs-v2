"use client";

/**
 * FORM REGISTER GIZI ANAK — satu pengukuran antropometri + tatalaksana & keluaran.
 * Z-skor diisi dari WHO Anthro / KMS digital; status gizi & kriteria gizi buruk dihitung server
 * (Permenkes 2/2020; Kemenkes 2019) — pratinjau di bawah form hanya untuk membantu petugas.
 */
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Baby, Ruler } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { jenisKelamin, tanggal as fmtTanggal, tanggalJam, toInputDate } from "@/lib/format";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Checkbox, Input, Radio, Select, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Combobox } from "@/components/ui/combobox";
import { Alert, Spinner } from "@/components/ui/feedback";
import {
  KELUARAN_GIZI,
  LABEL_STATUS_GIZI,
  TATALAKSANA_GIZI,
  pratinjauGizi,
  usePrefillKasusAnak,
  useSimpanKasusAnak,
  type Edema,
  type KasusAnak,
  type KasusAnakInput,
} from "./api";

type Nilai = Omit<KasusAnakInput, "pasien_id" | "berat_kg" | "tinggi_cm" | "lila_cm" | "zs_bb_u" | "zs_tb_u" | "zs_bb_tb"> & {
  pasien_id: number | null;
  berat_kg: number | "";
  tinggi_cm: number | "";
  lila_cm: number | "";
  zs_bb_u: number | "";
  zs_tb_u: number | "";
  zs_bb_tb: number | "";
};

const awal = (k?: KasusAnak | null): Nilai => ({
  pasien_id: k?.pasien_id ?? null,
  kunjungan_id: k?.kunjungan_id ?? null,
  tanggal_ukur: k?.tanggal_ukur?.slice(0, 10) ?? toInputDate(),
  berat_kg: k ? Number(k.berat_kg) : "",
  tinggi_cm: k ? Number(k.tinggi_cm) : "",
  cara_ukur: k?.cara_ukur ?? "",
  lila_cm: k?.lila_cm == null ? "" : Number(k.lila_cm),
  edema: k?.edema ?? "TIDAK",
  zs_bb_u: k?.zs_bb_u == null ? "" : Number(k.zs_bb_u),
  zs_tb_u: k?.zs_tb_u == null ? "" : Number(k.zs_tb_u),
  zs_bb_tb: k?.zs_bb_tb == null ? "" : Number(k.zs_bb_tb),
  komplikasi: Boolean(k?.komplikasi),
  komplikasi_ket: k?.komplikasi_ket ?? "",
  tatalaksana: k?.tatalaksana ?? "",
  keluaran: k?.keluaran ?? "DALAM_PERAWATAN",
  tanggal_keluar: k?.tanggal_keluar?.slice(0, 10) ?? "",
  dirujuk_ke: k?.dirujuk_ke ?? "",
  catatan: k?.catatan ?? "",
});

/** "" → null; NaN (teks bukan angka) dikirim apa adanya agar server menolak "Harus angka". */
const angka = (v: number | "") => (v === "" ? null : v);
const teks = (v: string | null) => (v && v.trim() ? v.trim() : null);

export function KasusAnakForm({ open, onOpenChange, kasus }: { open: boolean; onOpenChange: (o: boolean) => void; kasus?: KasusAnak | null }) {
  const [v, setV] = useState<Nilai>(() => awal(kasus));
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (p: Partial<Nilai>) => setV((s) => ({ ...s, ...p }));
  const prefill = usePrefillKasusAnak(v.pasien_id, v.tanggal_ukur);
  const simpan = useSimpanKasusAnak();
  const pf = prefill.data;
  const umur = pf?.umur_bulan ?? (kasus && kasus.tanggal_ukur.slice(0, 10) === v.tanggal_ukur ? kasus.umur_bulan : null);
  const num = (x: number | "") => (x === "" || Number.isNaN(x) ? null : x);
  const pv = pratinjauGizi({ umur_bulan: umur, lila_cm: num(v.lila_cm), edema: v.edema, zs_bb_u: num(v.zs_bb_u), zs_tb_u: num(v.zs_tb_u), zs_bb_tb: num(v.zs_bb_tb) });
  const caraSalah = umur !== null && v.cara_ukur !== "" && ((umur < 24 && v.cara_ukur === "BERDIRI") || (umur >= 24 && v.cara_ukur === "TERLENTANG"));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const lokal: Record<string, string> = {};
    if (!v.pasien_id) lokal.pasien_id = "Pasien wajib dipilih";
    if (!v.cara_ukur) lokal.cara_ukur = "Cara ukur wajib dipilih";
    if (!v.tatalaksana) lokal.tatalaksana = "Tatalaksana wajib dipilih";
    if (v.zs_bb_tb === "" && v.zs_tb_u === "") lokal.zs_bb_tb = "Isi minimal z-skor BB/TB atau TB/U (dari WHO Anthro)";
    if (pf && !pf.boleh_dicatat) lokal.pasien_id = `Register hanya untuk anak umur ≤ 72 bulan (umur: ${pf.umur_bulan ?? "?"} bulan)`;
    if (Object.keys(lokal).length) {
      setErr(lokal);
      return;
    }
    const body: KasusAnakInput = {
      ...(kasus ? {} : { pasien_id: v.pasien_id! }),
      kunjungan_id: v.kunjungan_id,
      tanggal_ukur: v.tanggal_ukur,
      berat_kg: angka(v.berat_kg),
      tinggi_cm: angka(v.tinggi_cm),
      cara_ukur: v.cara_ukur,
      lila_cm: angka(v.lila_cm),
      edema: v.edema,
      zs_bb_u: angka(v.zs_bb_u),
      zs_tb_u: angka(v.zs_tb_u),
      zs_bb_tb: angka(v.zs_bb_tb),
      komplikasi: v.komplikasi,
      komplikasi_ket: v.komplikasi ? teks(v.komplikasi_ket) : null,
      tatalaksana: v.tatalaksana,
      keluaran: v.keluaran,
      tanggal_keluar: v.keluaran === "DALAM_PERAWATAN" ? null : v.tanggal_keluar || null,
      dirujuk_ke: teks(v.dirujuk_ke),
      catatan: teks(v.catatan),
    };
    try {
      const r = await simpan.mutateAsync({ id: kasus?.id, body });
      toast.success(r.gizi_buruk ? "Tersimpan — memenuhi kriteria GIZI BURUK" : r.stunting ? "Tersimpan — anak stunting" : "Pengukuran tersimpan");
      onOpenChange(false);
    } catch (er) {
      toastGagal(er, { setFields: setErr, label: { berat_kg: "Berat badan", tinggi_cm: "Panjang/tinggi badan", lila_cm: "LiLA", zs_bb_u: "Z BB/U", zs_tb_u: "Z TB/U", zs_bb_tb: "Z BB/TB" } });
    }
  };

  const pakaiUkurTerakhir = () => {
    const u = pf?.ukur_terakhir;
    if (!u) return;
    set({
      ...(u.berat_badan != null ? { berat_kg: Number(u.berat_badan) } : {}),
      ...(u.tinggi_badan != null ? { tinggi_cm: Number(u.tinggi_badan) } : {}),
      ...(u.lila != null ? { lila_cm: Number(u.lila) } : {}),
    });
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title={kasus ? `Ubah pengukuran — ${kasus.pasien_nama}` : "Catat pengukuran gizi anak"}
      description="Register gizi buruk & stunting (SIGIZI). Z-skor dari WHO Anthro / KMS digital; status dihitung otomatis sesuai Permenkes 2/2020."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" form="form-kasus-anak" loading={simpan.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <form id="form-kasus-anak" onSubmit={submit} noValidate className="space-y-7">
        <FormSection title="Anak & kunjungan">
          <FormGrid cols={2}>
            <Field label="Pasien anak" required error={err.pasien_id}>
              <Combobox<number>
                endpoint="/pasien/options"
                minChars={2}
                value={v.pasien_id}
                initialLabel={kasus ? `${kasus.pasien_nama} — RM ${kasus.no_rm}` : undefined}
                onChange={(id) => {
                  setErr({});
                  set({ pasien_id: id, kunjungan_id: null });
                }}
                disabled={Boolean(kasus)}
                placeholder="Cari nama / No. RM"
                invalid={!!err.pasien_id}
              />
            </Field>
            <Field label="Tanggal ukur" required error={err.tanggal_ukur}>
              <Input type="date" value={v.tanggal_ukur} max={toInputDate()} onChange={(e) => set({ tanggal_ukur: e.target.value })} invalid={!!err.tanggal_ukur} />
            </Field>
          </FormGrid>

          {v.pasien_id && prefill.isLoading && <Spinner label="Memuat data anak…" />}
          {prefill.isError && <Alert tone="danger" title="Gagal memuat data anak">{(prefill.error as Error).message}</Alert>}
          {pf && (
            <div className="space-y-3 rounded-xl border border-border bg-surface-2/50 p-4 text-sm">
              <p className="flex flex-wrap items-center gap-2">
                <Baby className="size-4 text-primary-600" />
                <span className="font-semibold">{pf.pasien.nama}</span>
                <Badge tone="primary">RM {pf.pasien.no_rm}</Badge>
                <span className="text-muted">
                  {jenisKelamin(pf.pasien.jenis_kelamin)} · lahir {fmtTanggal(pf.pasien.tanggal_lahir)}
                </span>
                {pf.umur_bulan !== null && <Badge tone={pf.boleh_dicatat ? "info" : "danger"}>Umur {pf.umur_bulan} bulan</Badge>}
                {pf.riwayat.length > 0 && <Badge>{pf.riwayat.length} pengukuran sebelumnya</Badge>}
              </p>
              {pf.pasien.nama_ibu && <p className="text-muted">Ibu: {pf.pasien.nama_ibu}{pf.pasien.alamat ? ` · ${pf.pasien.alamat}` : ""}</p>}
              {!pf.boleh_dicatat && <Alert tone="danger">Register hanya untuk anak umur 0–72 bulan pada tanggal ukur.</Alert>}
              <FormGrid cols={2}>
                <Field label="Kunjungan terkait" hint="Opsional — dipakai untuk menelusuri pelayanan.">
                  <Select
                    value={v.kunjungan_id ?? ""}
                    onChange={(e) => set({ kunjungan_id: e.target.value ? Number(e.target.value) : null })}
                    placeholder="Tanpa kunjungan"
                    options={pf.kunjungan.map((k) => ({ value: k.id, label: `${k.no_registrasi} · ${k.unit_nama} · ${fmtTanggal(k.waktu_daftar)}` }))}
                  />
                </Field>
                {pf.ukur_terakhir && (
                  <div className="flex flex-col justify-end gap-1.5">
                    <p className="text-xs text-muted">
                      Terakhir ({pf.ukur_terakhir.sumber === "TTV" ? "TTV" : "asesmen gizi"}, {tanggalJam(pf.ukur_terakhir.waktu)}):{" "}
                      {[pf.ukur_terakhir.berat_badan != null && `BB ${pf.ukur_terakhir.berat_badan} kg`, pf.ukur_terakhir.tinggi_badan != null && `TB ${pf.ukur_terakhir.tinggi_badan} cm`, pf.ukur_terakhir.lila != null && `LiLA ${pf.ukur_terakhir.lila} cm`].filter(Boolean).join(" · ")}
                    </p>
                    <Button size="sm" variant="outline" icon={<Ruler />} onClick={pakaiUkurTerakhir} className="self-start">
                      Pakai ukuran terakhir
                    </Button>
                  </div>
                )}
              </FormGrid>
            </div>
          )}
        </FormSection>

        <FormSection title="Antropometri" description="Anak < 24 bulan diukur panjang badan (terlentang), ≥ 24 bulan tinggi badan (berdiri).">
          <FormGrid cols={4}>
            <Field label="Berat badan" required error={err.berat_kg}>
              <AngkaInput value={v.berat_kg} onChange={(x) => set({ berat_kg: x })} trailing="kg" invalid={!!err.berat_kg} />
            </Field>
            <Field label="Panjang / tinggi badan" required error={err.tinggi_cm}>
              <AngkaInput value={v.tinggi_cm} onChange={(x) => set({ tinggi_cm: x })} trailing="cm" invalid={!!err.tinggi_cm} />
            </Field>
            <Field label="LiLA" error={err.lila_cm} hint="Lingkar lengan atas (6–59 bulan)">
              <AngkaInput value={v.lila_cm} onChange={(x) => set({ lila_cm: x })} trailing="cm" invalid={!!err.lila_cm} />
            </Field>
            <Field label="Edema bilateral" error={err.edema}>
              <Select value={v.edema} onChange={(e) => set({ edema: e.target.value as Edema })} options={[{ value: "TIDAK", label: "Tidak ada" }, { value: "+", label: "+ (kaki)" }, { value: "++", label: "++ (kaki & tangan/tungkai bawah)" }, { value: "+++", label: "+++ (seluruh tubuh/wajah)" }]} />
            </Field>
          </FormGrid>
          <Field label="Cara ukur" required error={err.cara_ukur}>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              <Radio name="cara_ukur" checked={v.cara_ukur === "TERLENTANG"} onChange={() => set({ cara_ukur: "TERLENTANG" })} label="Panjang badan (terlentang)" />
              <Radio name="cara_ukur" checked={v.cara_ukur === "BERDIRI"} onChange={() => set({ cara_ukur: "BERDIRI" })} label="Tinggi badan (berdiri)" />
              {pf?.cara_ukur_disarankan && !v.cara_ukur && (
                <button type="button" className="text-xs font-semibold text-primary-700 hover:underline dark:text-primary-300" onClick={() => set({ cara_ukur: pf.cara_ukur_disarankan! })}>
                  Pakai yang disarankan ({pf.cara_ukur_disarankan === "TERLENTANG" ? "terlentang" : "berdiri"})
                </button>
              )}
            </div>
          </Field>
          {caraSalah && (
            <Alert tone="warning">
              Cara ukur tidak sesuai umur ({umur} bulan). Pastikan z-skor dari WHO Anthro sudah memakai koreksi {umur !== null && umur < 24 ? "+0,7" : "−0,7"} cm.
            </Alert>
          )}
          <FormGrid cols={3}>
            <Field label="Z-skor BB/U" error={err.zs_bb_u}>
              <AngkaInput value={v.zs_bb_u} onChange={(x) => set({ zs_bb_u: x })} placeholder="mis. -2,4" invalid={!!err.zs_bb_u} />
            </Field>
            <Field label="Z-skor PB/U atau TB/U" error={err.zs_tb_u}>
              <AngkaInput value={v.zs_tb_u} onChange={(x) => set({ zs_tb_u: x })} placeholder="mis. -2,1" invalid={!!err.zs_tb_u} />
            </Field>
            <Field label="Z-skor BB/PB atau BB/TB" error={err.zs_bb_tb} hint="Minimal isi BB/TB atau TB/U">
              <AngkaInput value={v.zs_bb_tb} onChange={(x) => set({ zs_bb_tb: x })} placeholder="mis. -3,2" invalid={!!err.zs_bb_tb} />
            </Field>
          </FormGrid>

          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-border p-3 text-sm" aria-live="polite">
            <span className="text-muted">Pratinjau status:</span>
            {pv.status_bb_tb && <Badge tone={pv.status_bb_tb === "GIZI_BAIK" ? "success" : pv.status_bb_tb === "GIZI_BURUK" ? "danger" : "warning"}>BB/TB: {LABEL_STATUS_GIZI[pv.status_bb_tb]}</Badge>}
            {pv.status_tb_u && <Badge tone={pv.stunting ? "warning" : "success"}>TB/U: {LABEL_STATUS_GIZI[pv.status_tb_u]}</Badge>}
            {pv.status_bb_u && <Badge>BB/U: {LABEL_STATUS_GIZI[pv.status_bb_u]}</Badge>}
            {pv.gizi_buruk && <Badge tone="danger" dot>GIZI BURUK — {pv.kriteria.join(", ")}</Badge>}
            {pv.stunting && <Badge tone="warning" dot>Stunting</Badge>}
            {!pv.status_bb_tb && !pv.status_tb_u && !pv.gizi_buruk && <span className="text-subtle">isi z-skor untuk melihat status</span>}
          </div>
        </FormSection>

        <FormSection title="Tatalaksana & keluaran">
          <FormGrid cols={3}>
            <Field label="Tatalaksana" required error={err.tatalaksana}>
              <Select value={v.tatalaksana} onChange={(e) => set({ tatalaksana: e.target.value as Nilai["tatalaksana"] })} placeholder="Pilih" options={TATALAKSANA_GIZI} invalid={!!err.tatalaksana} />
            </Field>
            <Field label="Keluaran" error={err.keluaran}>
              <Select value={v.keluaran} onChange={(e) => set({ keluaran: e.target.value as Nilai["keluaran"], ...(e.target.value === "DALAM_PERAWATAN" ? { tanggal_keluar: "" } : {}) })} options={KELUARAN_GIZI} />
            </Field>
            <Field label="Tanggal keluar" required={v.keluaran !== "DALAM_PERAWATAN"} error={err.tanggal_keluar}>
              <Input type="date" value={v.tanggal_keluar ?? ""} min={v.tanggal_ukur} max={toInputDate()} disabled={v.keluaran === "DALAM_PERAWATAN"} onChange={(e) => set({ tanggal_keluar: e.target.value })} invalid={!!err.tanggal_keluar} />
            </Field>
          </FormGrid>
          <FormGrid cols={2}>
            <div className="space-y-2">
              <Checkbox checked={v.komplikasi} onChange={(e) => set({ komplikasi: e.target.checked })} label="Ada komplikasi medis (indikasi rawat inap fase stabilisasi)" />
              {v.komplikasi && (
                <Field label="Komplikasi" required error={err.komplikasi_ket}>
                  <Input value={v.komplikasi_ket ?? ""} onChange={(e) => set({ komplikasi_ket: e.target.value })} maxLength={255} placeholder="mis. diare dehidrasi, pneumonia, hipoglikemia" invalid={!!err.komplikasi_ket} />
                </Field>
              )}
            </div>
            <Field label="Rujukan tindak lanjut" required={v.keluaran === "DIRUJUK"} error={err.dirujuk_ke} hint="Puskesmas / TFC / RS tujuan pemantauan setelah pulang">
              <Input value={v.dirujuk_ke ?? ""} onChange={(e) => set({ dirujuk_ke: e.target.value })} maxLength={150} invalid={!!err.dirujuk_ke} />
            </Field>
          </FormGrid>
          <Field label="Catatan" error={err.catatan}>
            <Textarea rows={2} value={v.catatan ?? ""} onChange={(e) => set({ catatan: e.target.value })} maxLength={500} />
          </Field>
        </FormSection>
      </form>
    </Modal>
  );
}
