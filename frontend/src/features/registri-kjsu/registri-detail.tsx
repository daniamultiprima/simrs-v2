"use client";

/**
 * FORMULIR KASUS REGISTRI KJSU (N1-13). Registrar (registri.tulis) melengkapi & mengajukan; Verifikator
 * (registri.verifikasi, dokter, BUKAN pengaju) memverifikasi atau mengembalikan dengan alasan. Kasus
 * terverifikasi terkunci dan dikirim ke SATUSEHAT (EpisodeOfCare + Observation/Condition + Composition).
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Ban, CheckCircle2, RotateCcw, Save, Send, Trash2, Undo2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { STATUS_ANTRIAN } from "@/features/satusehat/api";
import { STATUS_TONE, useKasus, useOpsiRegistri, useRegistriMutation, type DataRegistri, type JenisRegistri, type Opsi } from "./api";

type Fld = { k: string; label: string; t: "text" | "number" | "datetime" | "date" | "bool" | "select"; opts?: Record<string, string>; min?: number; max?: number; showIf?: (d: DataRegistri) => boolean };
const daftar = (xs: string[]) => Object.fromEntries(xs.map((x) => [x, x]));
const ROKOK = { YA: "Perokok", MANTAN: "Mantan perokok", TIDAK: "Bukan perokok", TIDAK_DIKETAHUI: "Tidak diketahui" };
const UMUM: Fld[] = [
  { k: "status_vital", label: "Status vital", t: "select", opts: { HIDUP: "Hidup", MENINGGAL: "Meninggal" } },
  { k: "tanggal_meninggal", label: "Tanggal meninggal", t: "date", showIf: (d) => d.status_vital === "MENINGGAL" },
];
function fields(jenis: JenisRegistri, o: Opsi): Fld[] {
  if (jenis === "KANKER")
    return [
      { k: "topografi", label: "Topografi ICD-O-3 (mis. C50.2)", t: "text" },
      { k: "morfologi", label: "Morfologi ICD-O-3 (mis. 8500/3)", t: "text" },
      { k: "grade", label: "Grade histologi", t: "select", opts: { G1: "G1 — berdiferensiasi baik", G2: "G2 — sedang", G3: "G3 — buruk", G4: "G4 — tidak berdiferensiasi", GX: "GX — tidak dapat dinilai" } },
      { k: "lateralitas", label: "Lateralitas", t: "select", opts: { KANAN: "Kanan", KIRI: "Kiri", BILATERAL: "Bilateral", TIDAK_BERLAKU: "Tidak berlaku (organ tunggal)", TIDAK_DIKETAHUI: "Tidak diketahui" } },
      { k: "dasar_diagnosis", label: "Dasar diagnosis", t: "select", opts: o.kanker.dasar },
      { k: "tnm_berlaku", label: "TNM dapat diaplikasikan", t: "bool" },
      { k: "t", label: "T", t: "select", opts: daftar(o.kanker.t), showIf: (d) => d.tnm_berlaku !== false },
      { k: "n", label: "N", t: "select", opts: daftar(o.kanker.n), showIf: (d) => d.tnm_berlaku !== false },
      { k: "m", label: "M", t: "select", opts: daftar(o.kanker.m), showIf: (d) => d.tnm_berlaku !== false },
      { k: "stadium", label: "Stadium klinis", t: "select", opts: o.kanker.stadium },
      { k: "edisi_staging", label: "Sistem/edisi staging (mis. AJCC 8)", t: "text" },
      { k: "metastasis_lokasi", label: "Lokasi metastasis jauh", t: "text" },
      ...UMUM,
    ];
  if (jenis === "STROKE")
    return [
      { k: "jenis_stroke", label: "Jenis stroke", t: "select", opts: o.stroke.jenis },
      { k: "waktu_onset", label: "Onset / terakhir terlihat normal", t: "datetime" },
      { k: "wake_up", label: "Wake-up stroke", t: "bool" },
      { k: "waktu_tiba", label: "Tiba di IGD", t: "datetime" },
      { k: "waktu_ct", label: "CT scan kepala", t: "datetime" },
      { k: "nihss_masuk", label: "NIHSS saat masuk (0–42)", t: "number", min: 0, max: 42 },
      { k: "nihss_pulang", label: "NIHSS saat pulang", t: "number", min: 0, max: 42 },
      { k: "mrs_pra", label: "mRS pra-stroke (0–5)", t: "number", min: 0, max: 5 },
      { k: "mrs_pulang", label: "mRS saat pulang (0–6)", t: "number", min: 0, max: 6 },
      { k: "disfagia", label: "Skrining disfagia", t: "select", opts: { NORMAL: "Tidak ada gangguan menelan", GANGGUAN: "Gangguan menelan", TIDAK_DILAKUKAN: "Tidak dilakukan" } },
      { k: "merokok", label: "Status merokok", t: "select", opts: ROKOK },
      { k: "trombolisis", label: "Trombolisis IV", t: "bool" },
      { k: "agen_trombolitik", label: "Agen trombolitik", t: "select", opts: { ALTEPLASE: "Alteplase (rTPA)", TENEKTEPLASE: "Tenekteplase" }, showIf: (d) => d.trombolisis === true },
      { k: "waktu_trombolisis", label: "Waktu mulai trombolisis", t: "datetime", showIf: (d) => d.trombolisis === true },
      { k: "trombektomi", label: "Trombektomi mekanik", t: "bool" },
      { k: "waktu_trombektomi", label: "Waktu trombektomi (groin puncture)", t: "datetime", showIf: (d) => d.trombektomi === true },
      ...UMUM,
    ];
  if (jenis === "JANTUNG")
    return [
      { k: "kategori", label: "Kategori", t: "select", opts: o.jantung.kategori },
      { k: "waktu_onset", label: "Onset nyeri dada", t: "datetime" },
      { k: "waktu_tiba", label: "Tiba di RS (door)", t: "datetime" },
      { k: "ekg_st_elevasi", label: "EKG: ST elevasi", t: "bool" },
      { k: "killip", label: "Klasifikasi Killip", t: "select", opts: { I: "I — tanpa gagal jantung", II: "II — gagal jantung kiri", III: "III — edema paru akut", IV: "IV — syok kardiogenik", NA: "Tidak dapat diaplikasikan" } },
      { k: "grace", label: "Skor GRACE", t: "number", min: 0, max: 400 },
      { k: "reperfusi", label: "Strategi reperfusi", t: "select", opts: { PCI_PRIMER: "IKP primer", FIBRINOLISIS: "Fibrinolisis", TIDAK: "Tanpa reperfusi" } },
      { k: "waktu_wire", label: "Wire menembus lesi (balloon)", t: "datetime", showIf: (d) => d.reperfusi === "PCI_PRIMER" },
      { k: "waktu_fibrinolisis", label: "Mulai obat fibrinolisis", t: "datetime", showIf: (d) => d.reperfusi === "FIBRINOLISIS" },
      { k: "derajat_hipertensi", label: "Derajat hipertensi", t: "select", opts: { "1": "Derajat 1", "2": "Derajat 2", "3": "Derajat 3", SISTOLIK: "Hipertensi sistolik terisolasi" } },
      { k: "merokok", label: "Status merokok", t: "select", opts: ROKOK },
      { k: "pjr_pencegahan", label: "Pencegahan sekunder PJR", t: "select", opts: { TIDAK: "Tidak sama sekali", TIDAK_TERATUR: "Ya, tidak teratur", TERATUR: "Ya, teratur" } },
      { k: "pjr_obat", label: "Obat pencegahan sekunder", t: "select", opts: { BPG: "Benzatin penisilin G IM", PENISILIN_ORAL: "Penisilin oral", ERITROMISIN: "Eritromisin oral" }, showIf: (d) => Boolean(d.pjr_pencegahan) && d.pjr_pencegahan !== "TIDAK" },
      ...UMUM,
    ];
  return [
    { k: "kategori", label: "Kategori", t: "select", opts: o.uronefro.kategori },
    { k: "stadium_ckd", label: "Stadium CKD (KDIGO)", t: "select", opts: daftar(["G1", "G2", "G3a", "G3b", "G4", "G5"]) },
    { k: "egfr", label: "eGFR (mL/menit/1,73 m²)", t: "number", min: 0, max: 200 },
    { k: "hipertensi", label: "Hipertensi", t: "bool" },
    { k: "ht_obat", label: "Hipertensi — minum obat", t: "bool", showIf: (d) => d.hipertensi === true },
    { k: "ht_terkontrol", label: "Hipertensi — terkontrol", t: "bool", showIf: (d) => d.hipertensi === true },
    { k: "dm", label: "Diabetes melitus", t: "bool" },
    { k: "dm_obat", label: "DM — minum obat", t: "bool", showIf: (d) => d.dm === true },
    { k: "dm_terkontrol", label: "DM — terkontrol", t: "bool", showIf: (d) => d.dm === true },
    { k: "batu", label: "Batu saluran kemih", t: "bool" },
    { k: "batu_lokasi", label: "Lokasi batu", t: "select", opts: o.uronefro.lokasi_batu, showIf: (d) => d.batu === true || d.kategori === "BSK" },
    { k: "hidronefrosis", label: "Hidronefrosis", t: "select", opts: { TIDAK: "Tidak ada", G1: "Derajat 1", G2: "Derajat 2", G3: "Derajat 3", G4: "Derajat 4" }, showIf: (d) => d.batu === true || d.kategori === "BSK" },
    { k: "dialisis", label: "Terapi pengganti ginjal", t: "select", opts: { TIDAK: "Belum/tidak", HD: "Hemodialisis", CAPD: "CAPD", TRANSPLANTASI: "Transplantasi" } },
    { k: "tanggal_mulai_dialisis", label: "Mulai terapi pengganti ginjal", t: "date", showIf: (d) => Boolean(d.dialisis) && d.dialisis !== "TIDAK" },
    { k: "akses_vaskular", label: "Akses vaskular", t: "select", opts: { AVF: "AV fistula", AVG: "AV graft", CDL: "Kateter (CDL)", TIDAK_BERLAKU: "Tidak berlaku" }, showIf: (d) => d.dialisis === "HD" },
    ...UMUM,
  ];
}
const INDIKATOR: Record<string, string> = { onset_ke_pintu: "Onset → pintu", pintu_ke_ct: "Pintu → CT", pintu_ke_jarum: "Door-to-needle", pintu_ke_trombektomi: "Door-to-groin", pintu_ke_balon: "Door-to-balloon" };

function Input1({ f, d, set, dis, err }: { f: Fld; d: DataRegistri; set: (k: string, v: unknown) => void; dis: boolean; err?: string }) {
  const v = d[f.k];
  if (f.t === "bool")
    return <Field label={f.label} error={err}><Select value={v === true ? "true" : v === false ? "false" : ""} disabled={dis} placeholder="—" options={[{ value: "true", label: "Ya" }, { value: "false", label: "Tidak" }]} onChange={(e) => set(f.k, e.target.value === "" ? undefined : e.target.value === "true")} /></Field>;
  if (f.t === "select")
    return <Field label={f.label} error={err}><Select value={(v as string) ?? ""} disabled={dis} placeholder="—" options={Object.entries(f.opts ?? {}).map(([value, label]) => ({ value, label }))} onChange={(e) => set(f.k, e.target.value || undefined)} invalid={Boolean(err)} /></Field>;
  const type = f.t === "datetime" ? "datetime-local" : f.t;
  const val = v == null ? "" : f.t === "datetime" ? String(v).slice(0, 16).replace(" ", "T") : String(v);
  return (
    <Field label={f.label} error={err}>
      <Input type={type} min={f.min} max={f.max} value={val} disabled={dis} invalid={Boolean(err)} onChange={(e) => set(f.k, e.target.value === "" ? undefined : f.t === "number" ? Number(e.target.value) : f.t === "datetime" ? e.target.value.replace("T", " ") : e.target.value)} />
    </Field>
  );
}

type Terapi = { jenis: string; tanggal_mulai?: string; tanggal_selesai?: string; keterangan?: string };

export function RegistriDetail({ id }: { id: number }) {
  const { can, user } = useAuth();
  const { data: o } = useOpsiRegistri();
  const { data: k, isLoading, error, refetch } = useKasus(id);
  const [d, setD] = useState<DataRegistri>({});
  const [tgl, setTgl] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const [dialog, setDialog] = useState<null | "kembalikan" | "bukan">(null);
  const [alasan, setAlasan] = useState("");
  useEffect(() => {
    if (k) {
      setD(k.data ?? {});
      setTgl(String(k.tanggal_diagnosis).slice(0, 10));
    }
  }, [k]);
  const simpan = useRegistriMutation(() => api.put<{ kelengkapan: Record<string, string> }>(`/registri-kjsu/${id}`, { data: d, tanggal_diagnosis: tgl }));
  const ajukan = useRegistriMutation(() => api.post(`/registri-kjsu/${id}/ajukan`));
  const verif = useRegistriMutation((b: { setuju: boolean; catatan?: string }) => api.post(`/registri-kjsu/${id}/verifikasi`, b));
  const bukan = useRegistriMutation((a: string) => api.post(`/registri-kjsu/${id}/bukan-kasus`, { alasan: a }));
  const buka = useRegistriMutation(() => api.post(`/registri-kjsu/${id}/buka-kembali`));

  if (isLoading || !o) return <Spinner label="Memuat kasus…" />;
  if (error || !k) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  const bolehTulis = can("registri.tulis") && ["KANDIDAT", "DRAF"].includes(k.status);
  const bolehVerif = can("registri.verifikasi") && k.status === "DIAJUKAN" && Number(k.registrar_id) !== Number(user?.id);
  const set = (key: string, v: unknown) => setD((x) => ({ ...x, [key]: v }));
  const fs = fields(k.jenis, o).filter((f) => !f.showIf || f.showIf(d));
  const terapi = (d.terapi as Terapi[] | undefined) ?? [];
  const jalankan = async (fn: () => Promise<unknown>, pesan: string, fields = false) => {
    setErr({});
    try {
      await fn();
      toast.success(pesan);
      return true;
    } catch (e) {
      toastGagal(e, fields ? { setFields: (f) => setErr(Object.fromEntries(Object.entries(f).map(([kk, v]) => [kk.replace(/^data\./, ""), v]))) } : {});
      return false;
    }
  };

  return (
    <>
      <PageHeader
        title={`Registri ${o.jenis[k.jenis].label} — ${k.pasien_nama}`}
        description={`RM ${k.no_rm} · ${k.icd10_kode} ${k.icd10_nama ?? ""} · kunjungan ${k.no_registrasi} (${tanggal(k.tanggal_kunjungan)})`}
        breadcrumb={<Link href="/registri-kjsu" className="inline-flex items-center gap-1 text-xs text-muted hover:underline"><ArrowLeft className="size-3" /> Worklist registri</Link>}
        actions={
          <div className="flex flex-wrap gap-2">
            {bolehTulis && <Button variant="outline" icon={<Ban />} onClick={() => { setAlasan(""); setDialog("bukan"); }}>Bukan kasus</Button>}
            {bolehTulis && <Button variant="outline" icon={<Save />} loading={simpan.isPending} onClick={() => jalankan(() => simpan.mutateAsync(undefined), "Draf tersimpan", true)}>Simpan draf</Button>}
            {can("registri.tulis") && k.status === "DRAF" && <Button icon={<Send />} loading={ajukan.isPending} onClick={() => jalankan(() => ajukan.mutateAsync(undefined), "Diajukan ke verifikator", true)}>Ajukan verifikasi</Button>}
            {bolehVerif && <Button variant="outline" icon={<Undo2 />} onClick={() => { setAlasan(""); setDialog("kembalikan"); }}>Kembalikan</Button>}
            {bolehVerif && <Button icon={<CheckCircle2 />} loading={verif.isPending} onClick={() => jalankan(() => verif.mutateAsync({ setuju: true }), "Kasus terverifikasi")}>Verifikasi</Button>}
            {can("registri.tulis") && k.status === "BUKAN_KASUS" && <Button variant="outline" icon={<RotateCcw />} loading={buka.isPending} onClick={() => jalankan(() => buka.mutateAsync(undefined), "Kasus dibuka kembali")}>Buka kembali</Button>}
          </div>
        }
      />
      <div className="grid gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          {k.status === "DIAJUKAN" && Number(k.registrar_id) === Number(user?.id) && <Alert tone="info">Menunggu verifikator lain — pengaju tidak dapat memverifikasi kasusnya sendiri.</Alert>}
          {k.catatan_verifikasi && k.status === "DRAF" && <Alert tone="warning" title="Dikembalikan verifikator">{k.catatan_verifikasi}</Alert>}
          {k.status === "BUKAN_KASUS" && <Alert tone="info">Ditandai bukan kasus: {k.alasan_bukan_kasus}</Alert>}
          <Card>
            <CardHeader title="Data registri" description="Variabel inti registri sesuai playbook SATUSEHAT & Lampiran SE Yankes 46830/2024." />
            <FormGrid cols={3}>
              <Field label="Tanggal diagnosis" required><Input type="date" value={tgl} disabled={!bolehTulis} onChange={(e) => setTgl(e.target.value)} /></Field>
              {fs.map((f) => <Input1 key={f.k} f={f} d={d} set={set} dis={!bolehTulis} err={err[f.k]} />)}
            </FormGrid>
            {k.jenis === "KANKER" && (
              <div className="mt-4 space-y-2">
                <p className="text-sm font-semibold">Terapi</p>
                {terapi.map((t, i) => (
                  <div key={i} className="grid gap-2 rounded-lg border border-border p-2 md:grid-cols-5">
                    <Select value={t.jenis} disabled={!bolehTulis} options={Object.entries(o.kanker.terapi).map(([value, label]) => ({ value, label }))} onChange={(e) => set("terapi", terapi.map((x, j) => (j === i ? { ...x, jenis: e.target.value } : x)))} />
                    <Input type="date" aria-label="Mulai" value={t.tanggal_mulai ?? ""} disabled={!bolehTulis} onChange={(e) => set("terapi", terapi.map((x, j) => (j === i ? { ...x, tanggal_mulai: e.target.value || undefined } : x)))} />
                    <Input type="date" aria-label="Selesai" value={t.tanggal_selesai ?? ""} disabled={!bolehTulis} invalid={Boolean(err[`terapi.${i}.tanggal_selesai`])} onChange={(e) => set("terapi", terapi.map((x, j) => (j === i ? { ...x, tanggal_selesai: e.target.value || undefined } : x)))} />
                    <Input placeholder="Keterangan / regimen" maxLength={255} value={t.keterangan ?? ""} disabled={!bolehTulis} onChange={(e) => set("terapi", terapi.map((x, j) => (j === i ? { ...x, keterangan: e.target.value || undefined } : x)))} />
                    {bolehTulis && <Button size="sm" variant="outline" icon={<Trash2 />} onClick={() => set("terapi", terapi.filter((_, j) => j !== i))}>Hapus</Button>}
                  </div>
                ))}
                {bolehTulis && terapi.length < 20 && <Button size="sm" variant="outline" onClick={() => set("terapi", [...terapi, { jenis: "BEDAH" }])}>Tambah terapi</Button>}
              </div>
            )}
            <Field label="Catatan" className="mt-4" error={err.catatan}>
              <Textarea rows={2} maxLength={1000} value={(d.catatan as string) ?? ""} disabled={!bolehTulis} onChange={(e) => set("catatan", e.target.value || undefined)} />
            </Field>
          </Card>
        </div>
        <div className="space-y-5">
          <Card>
            <CardHeader title="Status" />
            <DescList
              cols={1}
              items={[
                { label: "Status", value: <Badge tone={STATUS_TONE[k.status]}>{o.status[k.status]}</Badge> },
                { label: "Tenggat (14 hari kerja)", value: k.sisa_hari_kerja == null ? "-" : k.sisa_hari_kerja < 0 ? `Lewat ${-k.sisa_hari_kerja} hari kerja` : `${k.sisa_hari_kerja} hari kerja lagi` },
                { label: "Registrar", value: k.registrar_nama ? `${k.registrar_nama} · ${tanggalJam(k.diajukan_at)}` : "-" },
                { label: "Verifikator", value: k.verifikator_nama && k.verifikasi_at ? `${k.verifikator_nama} · ${tanggalJam(k.verifikasi_at)}` : "-" },
                { label: "Dilaporkan ke", value: o.jenis[k.jenis].pengampu },
              ]}
            />
          </Card>
          {Object.keys(k.indikator).length > 0 && (
            <Card>
              <CardHeader title="Indikator waktu (menit)" />
              <DescList cols={1} items={Object.entries(k.indikator).map(([kk, v]) => ({ label: INDIKATOR[kk] ?? kk, value: v == null ? "-" : `${v} menit` }))} />
            </Card>
          )}
          {Object.keys(k.kelengkapan).length > 0 && ["KANDIDAT", "DRAF"].includes(k.status) && (
            <Alert tone="warning" title="Belum lengkap untuk diajukan">
              <ul className="list-disc pl-4">{Object.values(k.kelengkapan).map((m) => <li key={m}>{m}</li>)}</ul>
            </Alert>
          )}
          {k.satusehat && (
            <Card>
              <CardHeader title="SATUSEHAT" />
              <p className="text-sm">Status: <Badge tone={STATUS_ANTRIAN[k.satusehat.status].tone}>{STATUS_ANTRIAN[k.satusehat.status].label}</Badge></p>
              {k.satusehat.last_error && <Alert tone="danger" className="mt-2">{k.satusehat.last_error}</Alert>}
              {(k.satusehat.prasyarat ?? []).length > 0 && <ul className="mt-2 list-disc pl-4 text-xs">{k.satusehat.prasyarat!.map((m) => <li key={m}>{m}</li>)}</ul>}
              {(k.satusehat.catatan ?? []).length > 0 && <ul className="mt-2 list-disc pl-4 text-xs text-muted">{k.satusehat.catatan!.map((m) => <li key={m}>{m}</li>)}</ul>}
            </Card>
          )}
        </div>
      </div>
      <Modal
        open={dialog !== null}
        onOpenChange={(x) => !x && setDialog(null)}
        title={dialog === "kembalikan" ? "Kembalikan ke registrar" : "Tandai bukan kasus"}
        footer={
          <>
            <Button variant="outline" onClick={() => setDialog(null)}>Batal</Button>
            <Button
              disabled={alasan.trim().length < 3}
              loading={verif.isPending || bukan.isPending}
              onClick={async () => {
                const okk = dialog === "kembalikan" ? await jalankan(() => verif.mutateAsync({ setuju: false, catatan: alasan.trim() }), "Dikembalikan ke registrar") : await jalankan(() => bukan.mutateAsync(alasan.trim()), "Ditandai bukan kasus");
                if (okk) setDialog(null);
              }}
            >
              Simpan
            </Button>
          </>
        }
      >
        <Field label="Alasan" required hint="Minimal 3 karakter">
          <Textarea rows={3} maxLength={dialog === "kembalikan" ? 500 : 255} value={alasan} onChange={(e) => setAlasan(e.target.value)} />
        </Field>
      </Modal>
    </>
  );
}
