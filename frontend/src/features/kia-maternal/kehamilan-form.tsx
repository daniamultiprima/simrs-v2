"use client";

/**
 * Form episode kehamilan (kartu ibu): G-P-A, HPHT/HPL (Naegele atau koreksi USG), TB/BB, golongan
 * darah, riwayat obstetri & penyakit, Kartu Skor Poedji Rochjati (KSPR) dengan skor langsung, dan
 * penutupan episode (persalinan/abortus). Validasi cermin kehamilanSchema backend kia-maternal.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/feedback";
import { AngkaInput, TanggalInput } from "@/components/ui/standar-input";
import { keAngka, kirimAngka, useMaternalMutation, type DetailKehamilan, type Kehamilan, type MaternalDefinisi, type MaternalKunjungan, type NilaiAngka, type PasienRingkas, type RiwayatObstetri, type StatusKehamilan } from "./api";
import { hplNaegele, nadaRisiko, selisihHari, tambahHari, teksUk, usiaKehamilan } from "./rules";

type Form = {
  gravida: NilaiAngka;
  partus: NilaiAngka;
  abortus: NilaiAngka;
  hidup: NilaiAngka;
  hpht: string;
  hpl: string;
  hpl_dasar: "HPHT" | "USG";
  tb_cm: NilaiAngka;
  bb_sebelum_hamil: NilaiAngka;
  golongan_darah: string;
  rhesus: string;
  jarak_kehamilan_bulan: NilaiAngka;
  riwayat_obstetri: RiwayatObstetri[];
  riwayat_penyakit: string;
  kspr_item: string[];
  status: StatusKehamilan;
  tanggal_selesai: string;
  waktu_persalinan: string; // datetime-local
  kunjungan_persalinan_id: number | null;
  catatan: string;
};

const hariIni = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const umurPada = (lahir?: string | null, pada?: string | null) => {
  if (!lahir || !pada) return null;
  const [a, b] = [lahir.slice(0, 10).split("-").map(Number), pada.slice(0, 10).split("-").map(Number)];
  let u = b[0] - a[0];
  if (b[1] < a[1] || (b[1] === a[1] && b[2] < a[2])) u -= 1;
  return u;
};
/** Item KSPR objektif yang ditambahkan server (cermin ksprOtomatis backend). */
function ksprOtomatis(f: Form, umur: number | null) {
  const out: string[] = [];
  const g = f.gravida === "" ? NaN : f.gravida;
  if (umur !== null) {
    if (umur <= 16 && g === 1) out.push("MUDA_HAMIL1");
    if (umur >= 35 && g === 1) out.push("TUA_HAMIL1");
    if (umur >= 35 && g > 1) out.push("TUA_UMUR");
  }
  if (f.tb_cm !== "" && f.tb_cm > 0 && f.tb_cm <= 145) out.push("PENDEK");
  const anak = f.hidup !== "" ? f.hidup : f.partus;
  if (anak !== "" && anak >= 4) out.push("BANYAK_ANAK");
  if (f.abortus !== "" && f.abortus >= 1) out.push("GAGAL_HAMIL");
  return out;
}
const kategori = (skor: number) => (skor >= 12 ? "KRST" : skor >= 6 ? "KRT" : "KRR");

export function KehamilanForm({
  kid,
  def,
  pasien,
  keh,
  saran,
  tutup = false,
  onClose,
}: {
  kid: number;
  def: MaternalDefinisi;
  pasien: PasienRingkas;
  keh: Kehamilan | null;
  saran?: MaternalKunjungan["saran_persalinan"];
  /** Buka langsung pada mode tutup episode (persalinan). */
  tutup?: boolean;
  onClose: () => void;
}) {
  const [f, setF] = useState<Form>(() => ({
    gravida: keAngka(keh?.gravida ?? 1),
    partus: keAngka(keh?.partus ?? 0),
    abortus: keAngka(keh?.abortus ?? 0),
    hidup: keAngka(keh?.hidup),
    hpht: keh?.hpht ?? "",
    hpl: keh?.hpl ?? "",
    hpl_dasar: keh?.hpl_dasar ?? "HPHT",
    tb_cm: keAngka(keh?.tb_cm),
    bb_sebelum_hamil: keAngka(keh?.bb_sebelum_hamil),
    golongan_darah: keh?.golongan_darah ?? "",
    rhesus: keh?.rhesus ?? "",
    jarak_kehamilan_bulan: keAngka(keh?.jarak_kehamilan_bulan),
    riwayat_obstetri: keh?.riwayat_obstetri ?? [],
    riwayat_penyakit: keh?.riwayat_penyakit ?? "",
    kspr_item: keh?.kspr_item ?? [],
    status: tutup && keh?.status === "AKTIF" ? "SELESAI" : (keh?.status ?? "AKTIF"),
    tanggal_selesai: keh?.tanggal_selesai ?? (tutup && saran ? saran.waktu_persalinan.slice(0, 10) : ""),
    waktu_persalinan: (keh?.waktu_persalinan ?? (tutup && saran ? saran.waktu_persalinan : ""))?.slice(0, 16).replace(" ", "T") ?? "",
    kunjungan_persalinan_id: keh?.kunjungan_persalinan_id ?? (tutup && saran ? saran.kunjungan_id : null),
    catatan: keh?.catatan ?? "",
  }));
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((p) => ({ ...p, [k]: v }));
  const [coba, setCoba] = useState(false);
  const [errServer, setErrServer] = useState<Record<string, string>>({});
  const hari = hariIni();

  const hpl = f.hpl_dasar === "HPHT" ? hplNaegele(f.hpht) : f.hpl || null;
  const uk = f.status === "AKTIF" ? usiaKehamilan(hpl, hari) : null;
  const umur = umurPada(pasien.tanggal_lahir, hpl ? tambahHari(hpl, -280) : hari);
  const otomatis = ksprOtomatis(f, umur);
  const semuaItem = [...new Set([...f.kspr_item, ...otomatis])];
  const skor = 2 + semuaItem.reduce((s, k) => s + (def.kspr.item.find((i) => i.key === k)?.skor ?? 0), 0);

  // Tanpa useMemo: React Compiler memoisasi otomatis (aturan react-hooks/preserve-manual-memoization).
  const err = (() => {
    const e: Record<string, string | undefined> = {};
    const angka = (k: keyof Form, min: number, maks: number, wajib = false) => {
      const v = f[k] as NilaiAngka;
      if (v === "") e[k] = wajib ? "Wajib diisi" : undefined;
      else if (Number.isNaN(v)) e[k] = "Harus angka";
      else if (v < min || v > maks) e[k] = `${min}–${maks}`;
    };
    angka("gravida", 1, 20, true);
    angka("partus", 0, 20);
    angka("abortus", 0, 20);
    angka("hidup", 0, 20);
    angka("tb_cm", 100, 220);
    angka("bb_sebelum_hamil", 25, 250);
    angka("jarak_kehamilan_bulan", 0, 600);
    const g = Number(f.gravida || 0);
    if (!e.gravida && Number(f.partus || 0) + Number(f.abortus || 0) > g - 1) e.gravida = "Partus + abortus harus ≤ gravida − 1";
    if (f.hpl_dasar === "HPHT" && !f.hpht) e.hpht = "HPHT wajib diisi (atau pilih HPL dari USG)";
    if (f.hpht && f.hpht > hari) e.hpht = "Tidak boleh melebihi hari ini";
    if (f.hpl_dasar === "USG" && !f.hpl) e.hpl = "HPL hasil USG wajib diisi";
    if (f.status === "AKTIF" && hpl) {
      if (!uk) e[f.hpl_dasar === "HPHT" ? "hpht" : "hpl"] = "HPL terlalu jauh di masa depan";
      else if (uk.minggu > 45) e[f.hpl_dasar === "HPHT" ? "hpht" : "hpl"] = `UK hari ini ${uk.minggu} minggu (> 45) — kehamilan kemungkinan sudah berakhir`;
    }
    if (f.status !== "AKTIF" && !f.tanggal_selesai && !f.waktu_persalinan) e.tanggal_selesai = "Tanggal persalinan/abortus wajib diisi";
    if (f.tanggal_selesai && f.tanggal_selesai > hari) e.tanggal_selesai = "Tidak boleh melebihi hari ini";
    if (f.status === "SELESAI" && f.waktu_persalinan && f.tanggal_selesai && f.waktu_persalinan.slice(0, 10) !== f.tanggal_selesai) e.waktu_persalinan = "Tanggal berbeda dengan tanggal persalinan";
    if (f.riwayat_penyakit.length > 1000) e.riwayat_penyakit = "Maksimal 1000 karakter";
    return Object.fromEntries(Object.entries(e).filter(([, v]) => v)) as Record<string, string>;
  })();
  const galat = (k: string) => (coba ? err[k] : undefined) ?? errServer[k];

  const simpan = useMaternalMutation<void, DetailKehamilan>(kid, () => {
    const body = {
      gravida: kirimAngka(f.gravida),
      partus: kirimAngka(f.partus) ?? 0,
      abortus: kirimAngka(f.abortus) ?? 0,
      hidup: kirimAngka(f.hidup),
      hpht: f.hpht || null,
      hpl: f.hpl_dasar === "USG" ? f.hpl || null : null,
      hpl_dasar: f.hpl_dasar,
      tb_cm: kirimAngka(f.tb_cm),
      bb_sebelum_hamil: kirimAngka(f.bb_sebelum_hamil),
      golongan_darah: f.golongan_darah || null,
      rhesus: f.rhesus || null,
      jarak_kehamilan_bulan: kirimAngka(f.jarak_kehamilan_bulan),
      riwayat_obstetri: f.riwayat_obstetri,
      riwayat_penyakit: f.riwayat_penyakit.trim() || null,
      kspr_item: f.kspr_item,
      status: f.status,
      tanggal_selesai: f.status === "AKTIF" ? null : f.tanggal_selesai || (f.waktu_persalinan ? f.waktu_persalinan.slice(0, 10) : null),
      waktu_persalinan: f.status === "SELESAI" && f.waktu_persalinan ? `${f.waktu_persalinan.replace("T", " ")}:00`.slice(0, 19) : null,
      kunjungan_persalinan_id: f.status === "SELESAI" ? f.kunjungan_persalinan_id : null,
      catatan: f.catatan.trim() || null,
    };
    return keh ? api.put<DetailKehamilan>(`/kia-maternal/kunjungan/${kid}/kehamilan/${keh.id}`, body) : api.post<DetailKehamilan>(`/kia-maternal/kunjungan/${kid}/kehamilan`, body);
  });

  const submit = async () => {
    setCoba(true);
    setErrServer({});
    if (Object.keys(err).length) {
      toast.error("Periksa kembali isian kehamilan");
      return;
    }
    try {
      await simpan.mutateAsync();
      toast.success(keh ? "Data kehamilan disimpan" : "Kehamilan dicatat");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErrServer });
    }
  };

  const toggleKspr = (k: string, on: boolean) => set("kspr_item", on ? [...f.kspr_item, k] : f.kspr_item.filter((x) => x !== k));
  const ubahRiwayat = (i: number, patch: Partial<RiwayatObstetri>) => set("riwayat_obstetri", f.riwayat_obstetri.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <Modal
      open
      size="xl"
      onOpenChange={(o) => !o && onClose()}
      title={keh ? (tutup ? "Tutup kehamilan (persalinan / abortus)" : "Ubah data kehamilan") : "Catat kehamilan"}
      description="Kartu ibu: identitas kehamilan, HPHT/HPL, riwayat & skor risiko Poedji Rochjati. HPL dihitung otomatis (Naegele: HPHT + 280 hari) kecuali dikoreksi USG."
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={simpan.isPending}>Simpan</Button>
        </>
      }
    >
      <div className="space-y-5">
        <FormSection title="Kehamilan">
          <FormGrid cols={4}>
            <Field label="Gravida (G)" required error={galat("gravida")} hint="Termasuk kehamilan ini">
              <AngkaInput bulat value={f.gravida} onChange={(v) => set("gravida", v)} invalid={Boolean(galat("gravida"))} />
            </Field>
            <Field label="Partus (P)" error={galat("partus")}>
              <AngkaInput bulat value={f.partus} onChange={(v) => set("partus", v)} invalid={Boolean(galat("partus"))} />
            </Field>
            <Field label="Abortus (A)" error={galat("abortus")}>
              <AngkaInput bulat value={f.abortus} onChange={(v) => set("abortus", v)} invalid={Boolean(galat("abortus"))} />
            </Field>
            <Field label="Anak hidup" error={galat("hidup")}>
              <AngkaInput bulat value={f.hidup} onChange={(v) => set("hidup", v)} invalid={Boolean(galat("hidup"))} />
            </Field>
            <Field label="Dasar HPL" required>
              <Select value={f.hpl_dasar} onChange={(e) => set("hpl_dasar", e.target.value as Form["hpl_dasar"])} options={[{ value: "HPHT", label: "HPHT (Naegele)" }, { value: "USG", label: "Koreksi USG" }]} />
            </Field>
            <Field label="HPHT" required={f.hpl_dasar === "HPHT"} error={galat("hpht")}>
              <TanggalInput value={f.hpht} max={hari} onChange={(v) => set("hpht", v)} invalid={Boolean(galat("hpht"))} />
            </Field>
            <Field label="HPL" required={f.hpl_dasar === "USG"} error={galat("hpl")} hint={f.hpl_dasar === "HPHT" ? "Otomatis HPHT + 280 hari" : f.hpht ? `Naegele: ${tanggal(hplNaegele(f.hpht))}` : undefined}>
              {f.hpl_dasar === "HPHT" ? <Input value={hpl ? tanggal(hpl) : "-"} readOnly /> : <TanggalInput value={f.hpl} onChange={(v) => set("hpl", v)} invalid={Boolean(galat("hpl"))} />}
            </Field>
            <Field label="Usia kehamilan hari ini">
              <Input value={f.status === "AKTIF" ? teksUk(uk) : "-"} readOnly />
            </Field>
            <Field label="Tinggi badan" error={galat("tb_cm")}>
              <AngkaInput value={f.tb_cm} onChange={(v) => set("tb_cm", v)} trailing="cm" invalid={Boolean(galat("tb_cm"))} />
            </Field>
            <Field label="BB sebelum hamil" error={galat("bb_sebelum_hamil")}>
              <AngkaInput value={f.bb_sebelum_hamil} onChange={(v) => set("bb_sebelum_hamil", v)} trailing="kg" invalid={Boolean(galat("bb_sebelum_hamil"))} />
            </Field>
            <Field label="Golongan darah">
              <Select value={f.golongan_darah} placeholder="—" onChange={(e) => set("golongan_darah", e.target.value)} options={def.golongan_darah.map((g) => ({ value: g, label: g }))} />
            </Field>
            <Field label="Rhesus">
              <Select value={f.rhesus} placeholder="—" onChange={(e) => set("rhesus", e.target.value)} options={[{ value: "POSITIF", label: "Positif (+)" }, { value: "NEGATIF", label: "Negatif (−)" }]} />
            </Field>
            <Field label="Jarak kehamilan" error={galat("jarak_kehamilan_bulan")}>
              <AngkaInput bulat value={f.jarak_kehamilan_bulan} onChange={(v) => set("jarak_kehamilan_bulan", v)} trailing="bulan" invalid={Boolean(galat("jarak_kehamilan_bulan"))} />
            </Field>
          </FormGrid>
        </FormSection>

        <FormSection title="Riwayat kehamilan & persalinan lalu">
          <div className="space-y-2">
            {f.riwayat_obstetri.map((r, i) => (
              <div key={i} className="grid grid-cols-2 gap-2 rounded-lg border border-border p-2 md:grid-cols-6">
                <AngkaInput bulat aria-label="Tahun" placeholder="Tahun" value={keAngka(r.tahun)} onChange={(v) => ubahRiwayat(i, { tahun: kirimAngka(v) })} />
                <Select aria-label="Hasil" value={r.hasil ?? ""} placeholder="Hasil" onChange={(e) => ubahRiwayat(i, { hasil: e.target.value || null })} options={def.hasil_riwayat} />
                <Input aria-label="Cara persalinan" placeholder="Cara (spontan/SC/…)" maxLength={60} value={r.cara ?? ""} onChange={(e) => ubahRiwayat(i, { cara: e.target.value })} />
                <Input aria-label="Penolong" placeholder="Penolong" maxLength={60} value={r.penolong ?? ""} onChange={(e) => ubahRiwayat(i, { penolong: e.target.value })} />
                <AngkaInput bulat aria-label="Berat lahir" placeholder="BB lahir" trailing="g" value={keAngka(r.bb_gram)} onChange={(v) => ubahRiwayat(i, { bb_gram: kirimAngka(v) })} />
                <div className="flex gap-1">
                  <Input aria-label="Keterangan" placeholder="Keterangan" maxLength={200} value={r.keterangan ?? ""} onChange={(e) => ubahRiwayat(i, { keterangan: e.target.value })} />
                  <Button size="sm" variant="danger-ghost" icon={<Trash2 />} aria-label="Hapus riwayat" onClick={() => set("riwayat_obstetri", f.riwayat_obstetri.filter((_, j) => j !== i))} />
                </div>
              </div>
            ))}
            {f.riwayat_obstetri.length < 20 && (
              <Button size="sm" variant="outline" icon={<Plus />} onClick={() => set("riwayat_obstetri", [...f.riwayat_obstetri, {}])}>
                Tambah riwayat
              </Button>
            )}
          </div>
          <Field label="Riwayat penyakit / alergi" error={galat("riwayat_penyakit")} className="mt-3">
            <Textarea rows={2} maxLength={1000} value={f.riwayat_penyakit} onChange={(e) => set("riwayat_penyakit", e.target.value)} />
          </Field>
        </FormSection>

        <FormSection title="Kartu Skor Poedji Rochjati (KSPR)" description="Skor awal 2. Item objektif (umur, TB ≤ 145 cm, anak ≥ 4, riwayat abortus) dicentang otomatis oleh sistem.">
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <span>Skor: <b className="tabular-nums">{skor}</b></span>
            <Badge tone={nadaRisiko(kategori(skor))}>{def.kspr.kategori[kategori(skor)] ?? kategori(skor)}</Badge>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {(["I", "II", "III"] as const).map((kel) => (
              <fieldset key={kel} className="rounded-xl border border-border p-3">
                <legend className="px-1 text-xs font-bold uppercase tracking-wide text-subtle">Kelompok {kel} — {def.kspr.kelompok[kel]}</legend>
                <div className="flex flex-col gap-1.5">
                  {def.kspr.item.filter((i) => i.kelompok === kel).map((i) => {
                    const auto = otomatis.includes(i.key);
                    return (
                      <Checkbox
                        key={i.key}
                        checked={auto || f.kspr_item.includes(i.key)}
                        disabled={auto}
                        onChange={(e) => toggleKspr(i.key, e.target.checked)}
                        label={<span className="text-sm">{i.no}. {i.label} <span className="text-subtle">({i.skor}){auto ? " · otomatis" : ""}</span></span>}
                      />
                    );
                  })}
                </div>
              </fieldset>
            ))}
          </div>
        </FormSection>

        <FormSection title="Status kehamilan">
          <FormGrid cols={3}>
            <Field label="Status" error={galat("status")}>
              <Select
                value={f.status}
                onChange={(e) => set("status", e.target.value as StatusKehamilan)}
                options={[{ value: "AKTIF", label: "Aktif (sedang hamil)" }, { value: "SELESAI", label: "Selesai — persalinan" }, { value: "GUGUR", label: "Gugur — abortus" }]}
              />
            </Field>
            {f.status !== "AKTIF" && (
              <Field label={f.status === "SELESAI" ? "Tanggal persalinan" : "Tanggal abortus"} required error={galat("tanggal_selesai")}>
                <TanggalInput value={f.tanggal_selesai} max={hari} onChange={(v) => set("tanggal_selesai", v)} invalid={Boolean(galat("tanggal_selesai"))} />
              </Field>
            )}
            {f.status === "SELESAI" && (
              <Field label="Waktu persalinan" error={galat("waktu_persalinan")} hint="Dasar jendela kunjungan nifas KF1–KF4">
                <Input type="datetime-local" value={f.waktu_persalinan} onChange={(e) => setF((p) => ({ ...p, waktu_persalinan: e.target.value, tanggal_selesai: p.tanggal_selesai || e.target.value.slice(0, 10) }))} invalid={Boolean(galat("waktu_persalinan"))} />
              </Field>
            )}
          </FormGrid>
          {saran && keh?.status === "AKTIF" && f.status === "AKTIF" && (
            <Alert tone="info" className="mt-3">
              Kelahiran tercatat {tanggal(saran.waktu_persalinan)} ({selisihHari(saran.waktu_persalinan, hari)} hari lalu). Ubah status menjadi <b>Selesai — persalinan</b> untuk memulai jadwal nifas.
            </Alert>
          )}
          <Field label="Catatan" className="mt-3">
            <Textarea rows={2} maxLength={1000} value={f.catatan} onChange={(e) => set("catatan", e.target.value)} />
          </Field>
        </FormSection>
      </div>
    </Modal>
  );
}
