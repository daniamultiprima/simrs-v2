"use client";

/**
 * FORMULIR SMPK (terbitkan / koreksi) — format WHO International Form of Medical Certificate of Cause of Death,
 * Playbook SATUSEHAT SMPK v1.5. Bagian janin/bayi (< 1 tahun) & kematian perempuan (10–55 tahun) muncul
 * otomatis sesuai umur & jenis kelamin. Setelah Composition terkirim ke SATUSEHAT, data terkunci.
 */
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, FileCheck2, Fingerprint, Printer, RefreshCw, Save, Send, UserPlus } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import type { RiwayatKunjungan } from "@/features/pasien/api";
import { STATUS_ANTRIAN } from "@/features/satusehat/api";
import {
  umurSaat, usePrafill, useSmpk, useSmpkMutation, useSmpkOpsi,
  type Baris, type Eksternal, type Janin, type Lain, type Penyebab, type Perempuan, type SatuanInterval, type SmpkDetail, type SmpkInput, type YaTidak,
} from "./api";

const DOKTER = ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"];
const BARIS_I: { baris: Baris; label: string; interval: string }[] = [
  { baris: "a", label: "I.a Penyebab langsung", interval: "Interval awal penyakit → kematian" },
  { baris: "b", label: "I.b Penyebab terjadinya (a)", interval: "Interval (b) → (a)" },
  { baris: "c", label: "I.c Penyebab terjadinya (b)", interval: "Interval (c) → (b)" },
  { baris: "d", label: "I.d Penyebab terjadinya (c)", interval: "Interval (d) → (c)" },
];
type ModeInterval = "ANGKA" | "TEKS" | "TIDAK_TAHU";
type Row = { key: string; baris: Baris; teks: string; icd: string | null; mode: ModeInterval; nilai: string; satuan: SatuanInterval | ""; intervalTeks: string; verifikasi?: string | null };
const rowKosong = (baris: Baris, key: string): Row => ({ key, baris, teks: "", icd: null, mode: "ANGKA", nilai: "", satuan: "", intervalTeks: "" });
const awalRows = (): Row[] => [...BARIS_I.map((b) => rowKosong(b.baris, b.baris)), rowKosong("II", "II-1")];
const eksternalKosong: Eksternal = { tanggal: null, deskripsi: null, tempat: null, tempat_lain: null };
const janinKosong: Janin = { kembar: null, lahir_mati: null, lama_hidup_jam: null, waktu_lahir: null, berat_lahir: null, usia_kehamilan: null, usia_ibu: null, kondisi_ibu: null, kondisi_ibu_lain: null };
const lainKosong: Lain = { operasi: "TIDAK", tanggal_operasi: null, alasan_operasi: null, autopsi_digunakan: null, dasar: { rekam_medis: true, pemeriksaan_luar: false, autopsi_forensik: false, autopsi_klinis: false, lainnya: null } };
const angkaAtauNull = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));

type Form = {
  dokter_id: number | null; tanggal: string; waktu_meninggal: string; tempat_meninggal: string; tempat_alamat: string; doa: boolean; pemeriksa_jenazah_id: number | null;
  cara_kematian: string; cara_kematian_lain: string; eksternal: Eksternal; janin: Janin; perempuan: Perempuan; lain: Lain;
};
const formAwal = (): Form => ({
  dokter_id: null, tanggal: toInputDate(), waktu_meninggal: "", tempat_meninggal: "RS", tempat_alamat: "", doa: false, pemeriksa_jenazah_id: null,
  cara_kematian: "SAKIT", cara_kematian_lain: "", eksternal: eksternalKosong, janin: janinKosong, perempuan: { hamil_1th: null, kondisi: null, berkontribusi: null }, lain: lainKosong,
});

function dariDetail(d: SmpkDetail): { form: Form; rows: Row[] } {
  const rows = awalRows().filter((r) => r.baris !== "II");
  let ii = 0;
  for (const p of d.penyebab) {
    const r: Row = {
      key: p.baris === "II" ? `II-${(ii += 1)}` : p.baris, baris: p.baris, teks: p.teks, icd: p.icd10_kode,
      mode: p.interval_nilai != null ? "ANGKA" : p.interval_teks ? "TEKS" : "TIDAK_TAHU", nilai: p.interval_nilai != null ? String(Number(p.interval_nilai)) : "",
      satuan: p.interval_satuan ?? "", intervalTeks: p.interval_teks ?? "", verifikasi: p.verifikasi_kode ? `${p.verifikasi_kode} ${p.verifikasi_display ?? ""}`.trim() : null,
    };
    if (p.baris === "II") rows.push(r);
    else rows[rows.findIndex((x) => x.baris === p.baris)] = r;
  }
  if (!rows.some((r) => r.baris === "II")) rows.push(rowKosong("II", "II-1"));
  return {
    rows,
    form: {
      dokter_id: d.dokter_id, tanggal: String(d.tanggal ?? toInputDate()).slice(0, 10), waktu_meninggal: String(d.waktu_meninggal).slice(0, 16).replace(" ", "T"),
      tempat_meninggal: d.tempat_meninggal, tempat_alamat: d.tempat_alamat ?? "", doa: Boolean(Number(d.doa)), pemeriksa_jenazah_id: d.pemeriksa_jenazah_id,
      cara_kematian: d.cara_kematian, cara_kematian_lain: d.cara_kematian_lain ?? "", eksternal: d.eksternal ?? eksternalKosong, janin: { ...janinKosong, ...(d.janin ?? {}) },
      perempuan: d.perempuan ?? { hamil_1th: null, kondisi: null, berkontribusi: null }, lain: { ...lainKosong, ...d.lain, dasar: { ...lainKosong.dasar, ...d.lain?.dasar } },
    },
  };
}

function YaTidakSelect({ value, onChange, opsi, disabled, invalid }: { value: YaTidak | null; onChange: (v: YaTidak | null) => void; opsi: Record<string, string>; disabled?: boolean; invalid?: boolean }) {
  return <Select value={value ?? ""} disabled={disabled} invalid={invalid} placeholder="— Pilih —" onChange={(e) => onChange((e.target.value || null) as YaTidak | null)} options={Object.entries(opsi).map(([value, label]) => ({ value, label }))} />;
}

export function SmpkForm({ id }: { id: number | null }) {
  const router = useRouter();
  const sp = useSearchParams();
  const { can } = useAuth();
  const opsi = useSmpkOpsi();
  const detail = useSmpk(id);
  const [pasienId, setPasienId] = useState<number | null>(null);
  const [kunjunganId, setKunjunganId] = useState<number | null>(sp.get("kunjungan") ? Number(sp.get("kunjungan")) : null);
  const [suratId, setSuratId] = useState<number | null>(sp.get("surat") ? Number(sp.get("surat")) : null);
  const [f, setF] = useState<Form>(formAwal);
  const [rows, setRows] = useState<Row[]>(awalRows);
  const [err, setErr] = useState<Record<string, string>>({});
  const [siap, setSiap] = useState(id === null);
  const prafill = usePrafill(id ? null : kunjunganId, suratId);
  const riwayat = useQuery({ queryKey: ["pasien", "riwayat", pasienId], queryFn: () => api.get<RiwayatKunjungan[]>(`/pasien/${pasienId}/riwayat`), enabled: Boolean(pasienId) && !id });
  const d = detail.data;
  const terkunci = Boolean(d?.satusehat.terkunci);
  const bolehUbah = can("surat.tambah") && !terkunci;

  useEffect(() => {
    if (d) {
      const x = dariDetail(d);
      setF(x.form);
      setRows(x.rows);
      setSiap(true);
    }
  }, [d]);
  // Prafill: dokter kunjungan, waktu pulang meninggal, DoA triase, isi surat lama.
  useEffect(() => {
    const p = prafill.data;
    if (!p || id) return;
    setF((x) => ({
      ...x,
      dokter_id: x.dokter_id ?? p.surat_lama?.dokter_id ?? p.kunjungan.dokter_id,
      waktu_meninggal: x.waktu_meninggal || (p.kunjungan.tanggal_meninggal ? String(p.kunjungan.tanggal_meninggal).slice(0, 16).replace(" ", "T") : p.kunjungan.cara_pulang === "MENINGGAL" && p.kunjungan.waktu_selesai ? String(p.kunjungan.waktu_selesai).slice(0, 16).replace(" ", "T") : ""),
      doa: x.doa || p.doa_triase,
      tempat_meninggal: p.doa_triase ? "DOA" : p.kunjungan.jenis === "IGD" ? "IGD" : x.tempat_meninggal,
    }));
    if (p.surat_lama?.data?.sebab_langsung) setRows((r) => r.map((x) => (x.baris === "a" && !x.teks ? { ...x, teks: String(p.surat_lama!.data.sebab_langsung) } : x)));
  }, [prafill.data, id]);

  const identitas = d ?? prafill.data?.kunjungan ?? null;
  const umur = useMemo(() => {
    if (!identitas || !f.waktu_meninggal) return null;
    return umurSaat(String(identitas.tanggal_lahir), identitas.jam_lahir ?? null, f.waktu_meninggal.replace("T", " "));
  }, [identitas, f.waktu_meninggal]);
  const bayi = umur ? umur.hari >= 0 && umur.hari < 365 : false;
  const perempuanSubur = Boolean(identitas && identitas.jenis_kelamin === "P" && umur && umur.tahun >= 10 && umur.tahun < 56);
  const eksternalWajib = opsi.data?.cara_eksternal.includes(f.cara_kematian) ?? false;

  const ubah = (patch: Partial<Form>) => setF((x) => ({ ...x, ...patch }));
  const ubahRow = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  // Baris yang dikirim (baris kosong dilewati) + peta indeks payload → kunci baris (untuk galat per baris).
  const terisi = rows.filter((r) => r.teks.trim());
  const payload = (): SmpkInput => ({
    kunjungan_id: id ? Number(d!.kunjungan_id) : kunjunganId!,
    dokter_id: f.dokter_id ?? 0,
    tanggal: f.tanggal,
    surat_id: id ? undefined : suratId,
    waktu_meninggal: f.waktu_meninggal.replace("T", " "),
    tempat_meninggal: f.tempat_meninggal,
    tempat_alamat: f.tempat_alamat.trim() || null,
    tempat_kelurahan_kode: null,
    doa: f.doa,
    pemeriksa_jenazah_id: f.doa ? f.pemeriksa_jenazah_id : null,
    cara_kematian: f.cara_kematian,
    cara_kematian_lain: f.cara_kematian === "LAINNYA" ? f.cara_kematian_lain.trim() || null : null,
    eksternal: eksternalWajib || f.eksternal.tanggal || f.eksternal.deskripsi || f.eksternal.tempat ? { ...f.eksternal, tanggal: f.eksternal.tanggal ? f.eksternal.tanggal.replace("T", " ") : null } : null,
    janin: bayi ? f.janin : null,
    perempuan: perempuanSubur ? f.perempuan : null,
    lain: f.lain,
    penyebab: terisi.map((r): Penyebab => ({
      baris: r.baris,
      teks: r.teks.trim(),
      icd10_kode: r.icd,
      interval_nilai: r.mode === "ANGKA" ? angkaAtauNull(r.nilai) : null,
      interval_satuan: r.mode === "ANGKA" && r.satuan ? r.satuan : null,
      interval_teks: r.mode === "TEKS" ? r.intervalTeks.trim() || null : null,
      interval_tidak_diketahui: r.mode === "TIDAK_TAHU",
    })),
  });
  const galatBaris = (key: string, field: string) => {
    const i = terisi.findIndex((r) => r.key === key);
    return i >= 0 ? err[`penyebab.${i}.${field}`] : undefined;
  };

  const simpan = useSmpkMutation((b: SmpkInput) => (id ? api.put<{ id: number }>(`/smpk/${id}`, b) : api.post<{ id: number; no_surat: string }>("/smpk", b)));
  const kirim = useSmpkMutation(() => api.post<{ pesan: string }>(`/smpk/${id}/kirim`));
  const sinkron = useSmpkMutation(() => api.post<{ pesan: string }>(`/smpk/${id}/sinkron-verifikasi`));
  const nikSementara = useSmpkMutation(() => api.post<{ nik_sementara: string }>(`/smpk/${id}/nik-sementara`));
  const daftar = useSmpkMutation(() => api.post<{ pesan: string }>(`/smpk/${id}/daftar-pasien`));

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!id && !kunjunganId) e.kunjungan_id = "Pilih kunjungan saat meninggal";
    if (!f.dokter_id) e.dokter_id = "Pilih dokter yang menerangkan";
    if (!f.waktu_meninggal) e.waktu_meninggal = "Isi waktu meninggal";
    if (!rows.find((r) => r.baris === "a")?.teks.trim()) e.penyebab = "Baris I.a (penyebab langsung) wajib diisi";
    if (Object.keys(e).length) {
      setErr(e);
      toast.error("Lengkapi isian yang ditandai");
      return;
    }
    setErr({});
    try {
      const r = await simpan.mutateAsync(payload());
      toast.success(id ? "SMPK diperbarui" : "SMPK diterbitkan");
      if (!id) router.replace(`/smpk/${r.id}`);
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  const aksi = async (fn: () => Promise<unknown>, ok: (r: never) => string) => {
    try {
      const r = await fn();
      toast.success(ok(r as never));
    } catch (x) {
      toastGagal(x);
    }
  };

  if (id && detail.isLoading) return <Spinner label="Memuat SMPK…" />;
  if (id && detail.error) return <ErrorState message={errorMessage(detail.error)} onRetry={detail.refetch} />;
  if (!opsi.data || !siap) return <Spinner label="Memuat formulir…" />;
  const o = opsi.data;
  const opsiDari = (r: Record<string, string>) => Object.entries(r).map(([value, label]) => ({ value, label }));
  const dis = !bolehUbah;

  return (
    <>
      <PageHeader
        title={id ? `SMPK ${d?.no_surat ?? ""}` : "Terbitkan SMPK"}
        description="Sertifikat Medis Penyebab Kematian — format WHO, Playbook SATUSEHAT SMPK v1.5"
        breadcrumb={<Link href="/smpk" className="inline-flex items-center gap-1 text-xs text-muted hover:underline"><ArrowLeft className="size-3" /> Daftar SMPK</Link>}
        actions={
          <div className="flex flex-wrap gap-2">
            {id && <Link href={`/cetak/smpk/${id}`} target="_blank"><Button variant="outline" icon={<Printer />}>Cetak</Button></Link>}
            {bolehUbah && <Button icon={<Save />} loading={simpan.isPending} onClick={submit}>{id ? "Simpan koreksi" : "Terbitkan"}</Button>}
          </div>
        }
      />
      {terkunci && <Alert tone="info" className="mb-4">SMPK sudah terkirim ke SATUSEHAT — data terkunci. Kode ICD-10 resmi ditetapkan Tim Sentral Koder Kemenkes (tarik dengan “Sinkron verifikasi kode”).</Alert>}

      <div className="grid gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          <Card>
            <CardHeader title="Jenazah & kunjungan" />
            {id && d ? (
              <FormGrid cols={3}>
                <Field label="Nama">{d.pasien_nama}</Field>
                <Field label="No. RM / NIK">{d.no_rm} · {d.nik ?? d.nik_sementara ?? (d.jenis_identitas_lain ? `${d.jenis_identitas_lain} (WNA)` : "tanpa identitas")}</Field>
                <Field label="Lahir">{tanggal(d.tanggal_lahir)} · {d.jenis_kelamin === "P" ? "Perempuan" : "Laki-laki"}</Field>
                <Field label="Kunjungan">{d.no_registrasi} · {d.unit_nama}</Field>
              </FormGrid>
            ) : (
              <FormGrid cols={2}>
                <Field label="Pasien (jenazah)" required error={err.kunjungan_id}>
                  <Combobox<number> endpoint="/pasien/options" minChars={2} value={pasienId} onChange={(v) => { setPasienId(v); setKunjunganId(null); setSuratId(null); }} placeholder="Cari nama / No. RM" />
                </Field>
                <Field label="Kunjungan saat meninggal" required hint="Encounter kunjungan ini menjadi acuan pengiriman SATUSEHAT">
                  <Select
                    value={kunjunganId ?? ""}
                    disabled={!pasienId && !kunjunganId}
                    placeholder="— Pilih kunjungan —"
                    onChange={(e) => setKunjunganId(e.target.value ? Number(e.target.value) : null)}
                    options={[
                      ...(kunjunganId && !(riwayat.data ?? []).some((k) => k.id === kunjunganId) && prafill.data ? [{ value: kunjunganId, label: `${prafill.data.kunjungan.no_registrasi} · ${prafill.data.kunjungan.unit_nama}` }] : []),
                      ...(riwayat.data ?? []).filter((k) => k.status !== "BATAL").slice(0, 20).map((k) => ({ value: k.id, label: `${tanggal(k.waktu_daftar)} · ${k.jenis} · ${k.unit_nama}` })),
                    ]}
                  />
                </Field>
                {prafill.data && (
                  <div className="space-y-2 md:col-span-2">
                    <p className="text-sm">
                      <b>{prafill.data.kunjungan.nama}</b> · RM {prafill.data.kunjungan.no_rm} · lahir {tanggal(prafill.data.kunjungan.tanggal_lahir)} · {prafill.data.kunjungan.jenis_kelamin === "P" ? "Perempuan" : "Laki-laki"}
                    </p>
                    {prafill.data.smpk_ada && <Alert tone="warning">Pasien ini sudah memiliki SMPK — <Link className="underline" href={`/smpk/${prafill.data.smpk_ada}`}>buka SMPK</Link>.</Alert>}
                    {prafill.data.surat_lama && <Alert tone="info">Melengkapi surat keterangan kematian lama <b>{prafill.data.surat_lama.no_surat}</b> menjadi SMPK (nomor surat tetap).</Alert>}
                    {prafill.data.doa_triase && <Alert tone="warning">Triase IGD mencatat pasien meninggal saat tiba (DoA).</Alert>}
                  </div>
                )}
              </FormGrid>
            )}
          </Card>

          <Card>
            <CardHeader title="1. Informasi kematian" />
            <FormGrid cols={3}>
              <Field label="Waktu meninggal" required error={err.waktu_meninggal}>
                <Input type="datetime-local" value={f.waktu_meninggal} disabled={dis} onChange={(e) => ubah({ waktu_meninggal: e.target.value })} invalid={Boolean(err.waktu_meninggal)} />
              </Field>
              <Field label="Tempat meninggal" required error={err.tempat_meninggal}>
                <Select value={f.tempat_meninggal} disabled={dis} options={opsiDari(o.tempat_meninggal)} onChange={(e) => ubah({ tempat_meninggal: e.target.value, doa: e.target.value === "DOA" ? true : f.doa })} />
              </Field>
              <Field label="Meninggal saat tiba (DoA)" error={err.doa}>
                <Checkbox checked={f.doa} disabled={dis} onChange={(e) => ubah({ doa: e.target.checked })} label="Ya, Dead on Arrival" />
              </Field>
              {["RUMAH", "LAINNYA", "DOA"].includes(f.tempat_meninggal) && (
                <Field label="Alamat tempat meninggal" required={f.tempat_meninggal !== "DOA"} error={err.tempat_alamat} className="md:col-span-2">
                  <Input value={f.tempat_alamat} disabled={dis} maxLength={255} onChange={(e) => ubah({ tempat_alamat: e.target.value })} invalid={Boolean(err.tempat_alamat)} />
                </Field>
              )}
              {f.doa && (
                <Field label="Petugas pemeriksa jenazah" required error={err.pemeriksa_jenazah_id}>
                  <Combobox<number> endpoint="/master/nakes/options" value={f.pemeriksa_jenazah_id} disabled={dis} initialLabel={d?.pemeriksa_nama ?? undefined} onChange={(v) => ubah({ pemeriksa_jenazah_id: v })} placeholder="Pilih petugas" invalid={Boolean(err.pemeriksa_jenazah_id)} />
                </Field>
              )}
              <Field label="Cara mati" required error={err.cara_kematian}>
                <Select value={f.cara_kematian} disabled={dis} options={opsiDari(o.cara_kematian)} onChange={(e) => ubah({ cara_kematian: e.target.value })} />
              </Field>
              {f.cara_kematian === "LAINNYA" && (
                <Field label="Uraian cara mati lainnya" required error={err.cara_kematian_lain} className="md:col-span-2">
                  <Input value={f.cara_kematian_lain} disabled={dis} maxLength={255} onChange={(e) => ubah({ cara_kematian_lain: e.target.value })} invalid={Boolean(err.cara_kematian_lain)} />
                </Field>
              )}
            </FormGrid>
          </Card>

          {(eksternalWajib || f.eksternal.deskripsi) && (
            <Card>
              <CardHeader title="2. Penyebab eksternal" description="Wajib bila cara mati kecelakaan, bunuh diri, kekerasan, keputusan hukum, atau perang/konflik." />
              <FormGrid cols={3}>
                <Field label="Tanggal & jam kejadian" required={eksternalWajib} error={err["eksternal.tanggal"]}>
                  <Input type="datetime-local" value={(f.eksternal.tanggal ?? "").slice(0, 16).replace(" ", "T")} disabled={dis} onChange={(e) => ubah({ eksternal: { ...f.eksternal, tanggal: e.target.value || null } })} />
                </Field>
                <Field label="Tempat kejadian" required={eksternalWajib} error={err["eksternal.tempat"]}>
                  <Select value={f.eksternal.tempat ?? ""} disabled={dis} placeholder="— Pilih —" options={opsiDari(o.tempat_kejadian)} onChange={(e) => ubah({ eksternal: { ...f.eksternal, tempat: e.target.value || null } })} />
                </Field>
                {f.eksternal.tempat === "LAINNYA" && (
                  <Field label="Tempat lainnya" required error={err["eksternal.tempat_lain"]}>
                    <Input value={f.eksternal.tempat_lain ?? ""} disabled={dis} maxLength={255} onChange={(e) => ubah({ eksternal: { ...f.eksternal, tempat_lain: e.target.value || null } })} />
                  </Field>
                )}
                <Field label="Deskripsi penyebab eksternal / jenis racun" required={eksternalWajib} error={err["eksternal.deskripsi"]} className="md:col-span-3">
                  <Textarea rows={2} value={f.eksternal.deskripsi ?? ""} disabled={dis} maxLength={1000} onChange={(e) => ubah({ eksternal: { ...f.eksternal, deskripsi: e.target.value || null } })} />
                </Field>
              </FormGrid>
            </Card>
          )}

          {bayi && (
            <Card>
              <CardHeader title="3. Kematian janin / bayi (< 1 tahun)" description="Kehamilan kembar, usia kehamilan, usia & kondisi ibu dikirim dengan rujukan ke pasien ibu." />
              <FormGrid cols={3}>
                <Field label="Kehamilan kembar" required error={err["janin.kembar"]}><YaTidakSelect value={f.janin.kembar} opsi={o.ya_tidak} disabled={dis} onChange={(v) => ubah({ janin: { ...f.janin, kembar: v } })} invalid={Boolean(err["janin.kembar"])} /></Field>
                <Field label="Lahir mati" required error={err["janin.lahir_mati"]}><YaTidakSelect value={f.janin.lahir_mati} opsi={o.ya_tidak} disabled={dis} onChange={(v) => ubah({ janin: { ...f.janin, lahir_mati: v } })} invalid={Boolean(err["janin.lahir_mati"])} /></Field>
                {umur && umur.jam < 24 && (
                  <Field label="Lama bertahan hidup (jam)" required error={err["janin.lama_hidup_jam"]}>
                    <Input type="number" min={0} max={24} step="0.5" value={f.janin.lama_hidup_jam ?? ""} disabled={dis} onChange={(e) => ubah({ janin: { ...f.janin, lama_hidup_jam: angkaAtauNull(e.target.value) } })} />
                  </Field>
                )}
                <Field label="Berat lahir (gram)" required error={err["janin.berat_lahir"]}>
                  <Input type="number" min={200} max={7000} value={f.janin.berat_lahir ?? ""} disabled={dis} onChange={(e) => ubah({ janin: { ...f.janin, berat_lahir: angkaAtauNull(e.target.value) } })} />
                </Field>
                <Field label="Usia kehamilan (minggu)" required error={err["janin.usia_kehamilan"]}>
                  <Input type="number" min={20} max={45} value={f.janin.usia_kehamilan ?? ""} disabled={dis} onChange={(e) => ubah({ janin: { ...f.janin, usia_kehamilan: angkaAtauNull(e.target.value) } })} />
                </Field>
                <Field label="Usia ibu (tahun)" required error={err["janin.usia_ibu"]}>
                  <Input type="number" min={10} max={60} value={f.janin.usia_ibu ?? ""} disabled={dis} onChange={(e) => ubah({ janin: { ...f.janin, usia_ibu: angkaAtauNull(e.target.value) } })} />
                </Field>
                <Field label="Jam lahir" hint="Kosong = dari data pasien">
                  <Input type="time" value={(f.janin.waktu_lahir ?? "").slice(0, 5)} disabled={dis} onChange={(e) => ubah({ janin: { ...f.janin, waktu_lahir: e.target.value || null } })} />
                </Field>
                <Field label="Kondisi ibu mempengaruhi janin/neonatal" required error={err["janin.kondisi_ibu"]} className="md:col-span-2">
                  <Select value={f.janin.kondisi_ibu ?? ""} disabled={dis} placeholder="— Pilih —" options={opsiDari(o.kondisi_ibu)} onChange={(e) => ubah({ janin: { ...f.janin, kondisi_ibu: e.target.value || null } })} />
                </Field>
                {f.janin.kondisi_ibu === "M6" && (
                  <Field label="Sebutkan kondisi/penyakit ibu" required error={err["janin.kondisi_ibu_lain"]} className="md:col-span-3">
                    <Input value={f.janin.kondisi_ibu_lain ?? ""} disabled={dis} maxLength={500} onChange={(e) => ubah({ janin: { ...f.janin, kondisi_ibu_lain: e.target.value || null } })} />
                  </Field>
                )}
              </FormGrid>
            </Card>
          )}

          {perempuanSubur && (
            <Card>
              <CardHeader title="4. Kematian perempuan (10–55 tahun)" />
              <FormGrid cols={3}>
                <Field label="Hamil dalam 1 tahun terakhir" required error={err["perempuan.hamil_1th"]}>
                  <YaTidakSelect value={f.perempuan.hamil_1th} opsi={o.ya_tidak} disabled={dis} onChange={(v) => ubah({ perempuan: { ...f.perempuan, hamil_1th: v } })} invalid={Boolean(err["perempuan.hamil_1th"])} />
                </Field>
                {f.perempuan.hamil_1th === "YA" && (
                  <>
                    <Field label="Kondisi saat meninggal" required error={err["perempuan.kondisi"]}>
                      <Select value={f.perempuan.kondisi ?? ""} disabled={dis} placeholder="— Pilih —" options={opsiDari(o.kondisi_hamil)} onChange={(e) => ubah({ perempuan: { ...f.perempuan, kondisi: e.target.value || null } })} />
                    </Field>
                    <Field label="Kehamilan berkontribusi pada kematian" required error={err["perempuan.berkontribusi"]}>
                      <YaTidakSelect value={f.perempuan.berkontribusi} opsi={o.ya_tidak} disabled={dis} onChange={(v) => ubah({ perempuan: { ...f.perempuan, berkontribusi: v } })} />
                    </Field>
                  </>
                )}
              </FormGrid>
            </Card>
          )}

          <Card>
            <CardHeader title="5. Data medis penyebab kematian" description="Satu penyebab per baris, dari penyebab langsung (a) mundur ke penyebab dasar (baris terbawah yang diisi). Interval b–d dihitung ke baris DI ATASNYA." />
            {err.penyebab && <Alert tone="danger" className="mb-3">{err.penyebab}</Alert>}
            <div className="space-y-4">
              {rows.map((r) => {
                const meta = BARIS_I.find((b) => b.baris === r.baris);
                const label = meta?.label ?? "II. Kondisi lain yang berkontribusi";
                return (
                  <div key={r.key} className="rounded-xl border border-border p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold">{label}{r.baris === "a" && <span className="text-danger"> *</span>}</p>
                      {r.verifikasi && <Badge tone="success">Verifikasi koder: {r.verifikasi}</Badge>}
                    </div>
                    <FormGrid cols={2}>
                      <Field label="Uraian" error={galatBaris(r.key, "teks")}>
                        <Input value={r.teks} disabled={dis} maxLength={500} onChange={(e) => ubahRow(r.key, { teks: e.target.value })} placeholder={r.baris === "a" ? "Penyakit/kondisi yang langsung menyebabkan kematian (bukan cara mati)" : ""} />
                      </Field>
                      <Field label="Kode ICD-10" required={r.baris !== "II" && Boolean(r.teks.trim())} error={galatBaris(r.key, "icd10_kode")}>
                        <Combobox<string> endpoint="/lookup/icd10" minChars={2} value={r.icd} initialLabel={r.icd ?? undefined} disabled={dis} onChange={(v) => ubahRow(r.key, { icd: v ? String(v) : null })} placeholder="Cari kode / nama" invalid={Boolean(galatBaris(r.key, "icd10_kode"))} />
                      </Field>
                      <Field label={meta?.interval ?? "Interval awal kondisi → kematian"} error={galatBaris(r.key, "interval_nilai") ?? galatBaris(r.key, "interval_satuan")} className="md:col-span-2">
                        <div className="flex flex-wrap gap-2">
                          <Select className="w-52" value={r.mode} disabled={dis} onChange={(e) => ubahRow(r.key, { mode: e.target.value as ModeInterval })} options={[{ value: "ANGKA", label: "Angka + satuan" }, { value: "TEKS", label: "Tidak pasti (“beberapa …”)" }, { value: "TIDAK_TAHU", label: "Tidak diketahui" }]} />
                          {r.mode === "ANGKA" && (
                            <>
                              <Input className="w-28" type="number" min={0} step="any" value={r.nilai} disabled={dis} onChange={(e) => ubahRow(r.key, { nilai: e.target.value })} aria-label="Nilai interval" />
                              <Select className="w-36" value={r.satuan} disabled={dis} placeholder="Satuan" options={opsiDari(o.satuan_interval)} onChange={(e) => ubahRow(r.key, { satuan: e.target.value as SatuanInterval })} />
                            </>
                          )}
                          {r.mode === "TEKS" && <Input className="w-64" value={r.intervalTeks} disabled={dis} maxLength={100} placeholder="mis. beberapa tahun" onChange={(e) => ubahRow(r.key, { intervalTeks: e.target.value })} />}
                        </div>
                      </Field>
                    </FormGrid>
                    {prafill.data?.diagnosa.length && !dis && !r.icd ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {prafill.data.diagnosa.slice(0, 4).map((x) => (
                          <button key={x.kode} type="button" className="rounded-full border border-border px-2 py-0.5 text-xs hover:bg-primary-soft" onClick={() => ubahRow(r.key, { icd: x.kode, teks: r.teks || x.nama })}>
                            {x.kode} {x.nama}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
              {!dis && rows.filter((r) => r.baris === "II").length < 3 && (
                <Button size="sm" variant="outline" onClick={() => setRows((rs) => [...rs, rowKosong("II", `II-${rs.length + 1}`)])}>Tambah kondisi lain (II)</Button>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader title="6. Data medis lainnya" />
            <FormGrid cols={3}>
              <Field label="Operasi dalam 4 minggu sebelum meninggal" required>
                <YaTidakSelect value={f.lain.operasi} opsi={o.ya_tidak} disabled={dis} onChange={(v) => ubah({ lain: { ...f.lain, operasi: v ?? "TIDAK" } })} />
              </Field>
              {f.lain.operasi === "YA" && (
                <>
                  <Field label="Tanggal operasi" required error={err["lain.tanggal_operasi"]}>
                    <Input type="date" value={f.lain.tanggal_operasi ?? ""} disabled={dis} onChange={(e) => ubah({ lain: { ...f.lain, tanggal_operasi: e.target.value || null } })} />
                  </Field>
                  <Field label="Alasan operasi" required error={err["lain.alasan_operasi"]}>
                    <Input value={f.lain.alasan_operasi ?? ""} disabled={dis} maxLength={500} onChange={(e) => ubah({ lain: { ...f.lain, alasan_operasi: e.target.value || null } })} />
                  </Field>
                </>
              )}
              <Field label="Dasar diagnosis penyebab kematian" required error={err["lain.dasar"]} className="md:col-span-3">
                <div className="flex flex-wrap gap-4">
                  {([["rekam_medis", "Rekam medis"], ["pemeriksaan_luar", "Pemeriksaan luar"], ["autopsi_forensik", "Autopsi forensik"], ["autopsi_klinis", "Autopsi klinis"]] as const).map(([k, l]) => (
                    <Checkbox key={k} label={l} checked={f.lain.dasar[k]} disabled={dis} onChange={(e) => ubah({ lain: { ...f.lain, dasar: { ...f.lain.dasar, [k]: e.target.checked } } })} />
                  ))}
                  <Input className="w-64" placeholder="Lainnya…" value={f.lain.dasar.lainnya ?? ""} disabled={dis} maxLength={255} onChange={(e) => ubah({ lain: { ...f.lain, dasar: { ...f.lain.dasar, lainnya: e.target.value || null } } })} />
                </div>
              </Field>
              {(f.lain.dasar.autopsi_forensik || f.lain.dasar.autopsi_klinis) && (
                <Field label="Hasil autopsi digunakan untuk SMPK" required error={err["lain.autopsi_digunakan"]}>
                  <YaTidakSelect value={f.lain.autopsi_digunakan} opsi={o.ya_tidak} disabled={dis} onChange={(v) => ubah({ lain: { ...f.lain, autopsi_digunakan: v } })} />
                </Field>
              )}
            </FormGrid>
          </Card>

          <Card>
            <CardHeader title="Pengesahan" />
            <FormGrid cols={2}>
              <Field label="Dokter yang menerangkan" required error={err.dokter_id}>
                <Combobox<number> endpoint="/master/nakes/options" params={{ profesi: DOKTER }} value={f.dokter_id} initialLabel={d?.dokter_nama ?? undefined} disabled={dis} onChange={(v) => ubah({ dokter_id: v })} placeholder="Pilih dokter" invalid={Boolean(err.dokter_id)} />
              </Field>
              <Field label="Tanggal pengisian" required error={err.tanggal}>
                <Input type="date" value={f.tanggal} max={toInputDate()} disabled={dis} onChange={(e) => ubah({ tanggal: e.target.value })} />
              </Field>
            </FormGrid>
          </Card>
        </div>

        {id && d && (
          <div className="space-y-5">
            <Card>
              <CardHeader title="SATUSEHAT" icon={<FileCheck2 className="size-4" />} />
              <div className="space-y-3 text-sm">
                <p>
                  Status:{" "}
                  {d.satusehat.antrean ? <Badge tone={STATUS_ANTRIAN[d.satusehat.antrean.status].tone}>{STATUS_ANTRIAN[d.satusehat.antrean.status].label}</Badge> : <Badge>Belum diantrekan</Badge>}
                  {d.satusehat.antrean?.terkirim_at && <span className="ml-1 text-xs text-muted">{tanggalJam(d.satusehat.antrean.terkirim_at)}</span>}
                </p>
                {d.satusehat.composition_id && <p className="break-all text-xs text-muted">Composition/{d.satusehat.composition_id}</p>}
                {d.satusehat.antrean?.last_error && <Alert tone="danger">{d.satusehat.antrean.last_error}</Alert>}
                {(d.satusehat.antrean?.prasyarat ?? []).length > 0 && (
                  <Alert tone="warning" title="Kekurangan data">
                    <ul className="list-disc pl-4">{d.satusehat.antrean!.prasyarat!.map((m) => <li key={m}>{m}</li>)}</ul>
                  </Alert>
                )}
                {(d.satusehat.antrean?.catatan ?? []).length > 0 && <ul className="list-disc pl-4 text-xs text-muted">{d.satusehat.antrean!.catatan!.map((m) => <li key={m}>{m}</li>)}</ul>}
                {!d.ihs_number && (
                  <Alert tone="warning">
                    Jenazah belum memiliki IHS Number.{" "}
                    {!d.nik && !d.jenis_identitas_lain && "Untuk jenazah tanpa identitas, buat NIK sementara (format playbook v1.3) lalu daftarkan."}
                    {d.jenis_identitas_lain === "PASPOR" && " WNA ber-paspor dapat didaftarkan dengan identifier paspor."}
                  </Alert>
                )}
                {d.nik_sementara && <p className="text-xs">NIK sementara: <span className="font-mono">{d.nik_sementara}</span></p>}
                <div className="flex flex-wrap gap-2">
                  {can("satusehat.kirim") && (
                    <Button size="sm" icon={<Send />} loading={kirim.isPending} onClick={() => aksi(() => kirim.mutateAsync(undefined), (r: { pesan: string }) => r.pesan)}>Kirim sekarang</Button>
                  )}
                  {can("satusehat.kirim") && d.satusehat.composition_id && (
                    <Button size="sm" variant="outline" icon={<RefreshCw />} loading={sinkron.isPending} onClick={() => aksi(() => sinkron.mutateAsync(undefined), (r: { pesan: string }) => r.pesan)}>Sinkron verifikasi kode</Button>
                  )}
                  {can("surat.tambah") && !d.nik && !d.jenis_identitas_lain && !d.nik_sementara && !d.ihs_number && (
                    <Button size="sm" variant="outline" icon={<Fingerprint />} loading={nikSementara.isPending} onClick={() => aksi(() => nikSementara.mutateAsync(undefined), (r: { nik_sementara: string }) => `NIK sementara: ${r.nik_sementara}`)}>Buat NIK sementara</Button>
                  )}
                  {can("satusehat.kirim") && !d.ihs_number && !d.nik && (d.nik_sementara || d.jenis_identitas_lain === "PASPOR") && (
                    <Button size="sm" variant="outline" icon={<UserPlus />} loading={daftar.isPending} onClick={() => aksi(() => daftar.mutateAsync(undefined), (r: { pesan: string }) => r.pesan)}>Daftarkan ke SATUSEHAT</Button>
                  )}
                </div>
              </div>
            </Card>
          </div>
        )}
      </div>
    </>
  );
}
