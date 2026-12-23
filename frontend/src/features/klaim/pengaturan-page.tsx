"use client";

/**
 * PENGATURAN KLAIM JKN (izin klaim.kelola): batas kirim hari kerja (aging), kedaluwarsa 6 bulan (N1-01),
 * SITB wajib (N1-06), payor E-Klaim (N1-08), SLA pending/dispute (N2-01), aturan denda keterlambatan
 * (N2-02), ambang analitik kecurangan (N2-07).
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { usePengaturanLanjut, type PayorEklaim, type PengaturanLanjut } from "./api-lanjut";

type PengaturanKirim = { batas_kirim_hari_kerja: number; peringatan_hari_kerja: number };

export function PengaturanKlaimPage() {
  const { can } = useAuth();
  const lanjut = usePengaturanLanjut();
  const kirim = useQuery({ queryKey: ["klaim", "pengaturan"], queryFn: () => api.get<PengaturanKirim>("/klaim/pengaturan") });
  if (!can("klaim.kelola")) return <EmptyState title="Butuh izin kelola klaim" description="Pengaturan klaim JKN hanya untuk pengelola klaim." />;
  return (
    <>
      <PageHeader title="Pengaturan Klaim JKN" description="Aturan yang dapat dikonfigurasi: batas pengajuan, SITB, payor E-Klaim, tenggat pending/dispute, denda keterlambatan, dan ambang analitik kecurangan." breadcrumb="Rekam Medis & Klaim" />
      {kirim.isLoading || lanjut.isLoading ? <Spinner /> : kirim.error || lanjut.error ? (
        <ErrorState message={errorMessage(kirim.error ?? lanjut.error)} onRetry={() => { kirim.refetch(); lanjut.refetch(); }} />
      ) : kirim.data && lanjut.data ? (
        <Form key={JSON.stringify([kirim.data, lanjut.data])} awalKirim={kirim.data} awal={lanjut.data} />
      ) : null}
    </>
  );
}

const n = (v: string) => (v.trim() === "" ? NaN : Number(v.replace(",", ".")));

function Form({ awalKirim, awal }: { awalKirim: PengaturanKirim; awal: PengaturanLanjut }) {
  const qc = useQueryClient();
  const [k, setK] = useState({ batas: String(awalKirim.batas_kirim_hari_kerja), peringatan: String(awalKirim.peringatan_hari_kerja) });
  const [v, setV] = useState({
    kedaluwarsa_bulan: String(awal.kedaluwarsa_bulan),
    peringatan_kedaluwarsa_hari: String(awal.peringatan_kedaluwarsa_hari),
    sitb_wajib: awal.sitb_wajib,
    sla: { pending_hari: String(awal.sla.pending_hari), dispute_hari: String(awal.sla.dispute_hari), jenis_hari: awal.sla.jenis_hari },
    denda: { jatuh_tempo_hari: String(awal.denda.jatuh_tempo_hari), jenis_hari: awal.denda.jenis_hari, persen_per_bulan: String(awal.denda.persen_per_bulan), metode: awal.denda.metode },
    fraud: { min_klaim: String(awal.fraud.min_klaim), ambang_z: String(awal.fraud.ambang_z), readmisi_hari: String(awal.fraud.readmisi_hari), fragmentasi_hari: String(awal.fraud.fragmentasi_hari), cppt_min_karakter: String(awal.fraud.cppt_min_karakter) },
  });
  const [payor, setPayor] = useState<PayorEklaim[]>(awal.payor);
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const cekBulat = (e: Record<string, string>, key: string, s: string, min: number, max: number) => {
    const x = n(s);
    if (!Number.isInteger(x) || x < min || x > max) e[key] = `Bilangan bulat ${min}–${max}`;
  };
  const simpan = async () => {
    const e: Record<string, string> = {};
    cekBulat(e, "batas", k.batas, 1, 60);
    cekBulat(e, "peringatan", k.peringatan, 0, 30);
    cekBulat(e, "kedaluwarsa_bulan", v.kedaluwarsa_bulan, 1, 24);
    cekBulat(e, "peringatan_kedaluwarsa_hari", v.peringatan_kedaluwarsa_hari, 0, 120);
    cekBulat(e, "sla.pending_hari", v.sla.pending_hari, 1, 90);
    cekBulat(e, "sla.dispute_hari", v.sla.dispute_hari, 1, 180);
    cekBulat(e, "denda.jatuh_tempo_hari", v.denda.jatuh_tempo_hari, 1, 90);
    const pct = n(v.denda.persen_per_bulan);
    if (!(pct >= 0 && pct <= 10)) e["denda.persen_per_bulan"] = "0–10";
    cekBulat(e, "fraud.min_klaim", v.fraud.min_klaim, 1, 1000);
    const z = n(v.fraud.ambang_z);
    if (!(z >= 0.5 && z <= 10)) e["fraud.ambang_z"] = "0,5–10";
    cekBulat(e, "fraud.readmisi_hari", v.fraud.readmisi_hari, 1, 90);
    cekBulat(e, "fraud.fragmentasi_hari", v.fraud.fragmentasi_hari, 1, 60);
    cekBulat(e, "fraud.cppt_min_karakter", v.fraud.cppt_min_karakter, 10, 1000);
    const kode = payor.map((p) => p.kode);
    payor.forEach((p, i) => {
      if (!/^[A-Z0-9_]{2,30}$/.test(p.kode)) e[`payor.${i}.kode`] = "Huruf besar/angka/_ (2–30)";
      else if (kode.indexOf(p.kode) !== i) e[`payor.${i}.kode`] = "Kode ganda";
      if (p.label.trim().length < 2) e[`payor.${i}.label`] = "Wajib diisi";
      // Kosong = payor belum dikonfigurasi (mis. Jampersal) — klaim payor itu ditolak backend sampai diisi.
      if (!/^(\d{1,5})?$/.test(p.payor_id)) e[`payor.${i}.payor_id`] = "Angka (Payplan ID)";
    });
    const jkn = payor.find((p) => p.kode === "JKN");
    if (!jkn || jkn.nomor_klaim || jkn.bayi || !jkn.payor_id.trim() || !jkn.payor_cd.trim()) e.payor = "Payor JKN wajib ada, tanpa nomor klaim, dan payor_id & payor_cd terisi";
    if (Object.keys(e).length) {
      setErr(e);
      return toast.error("Periksa isian yang ditandai");
    }
    setBusy(true);
    setErr({});
    try {
      await api.put("/klaim/pengaturan", { batas_kirim_hari_kerja: n(k.batas), peringatan_hari_kerja: n(k.peringatan) });
      await api.put("/klaim/pengaturan-lanjut", {
        kedaluwarsa_bulan: n(v.kedaluwarsa_bulan),
        peringatan_kedaluwarsa_hari: n(v.peringatan_kedaluwarsa_hari),
        sitb_wajib: v.sitb_wajib,
        payor: payor.map((p) => ({ ...p, kode: p.kode.trim(), label: p.label.trim(), payor_id: p.payor_id.trim(), payor_cd: p.payor_cd.trim() })),
        sla: { pending_hari: n(v.sla.pending_hari), dispute_hari: n(v.sla.dispute_hari), jenis_hari: v.sla.jenis_hari },
        denda: { jatuh_tempo_hari: n(v.denda.jatuh_tempo_hari), jenis_hari: v.denda.jenis_hari, persen_per_bulan: pct, metode: v.denda.metode },
        fraud: { min_klaim: n(v.fraud.min_klaim), ambang_z: z, readmisi_hari: n(v.fraud.readmisi_hari), fragmentasi_hari: n(v.fraud.fragmentasi_hari), cppt_min_karakter: n(v.fraud.cppt_min_karakter) },
      });
      toast.success("Pengaturan klaim disimpan");
      qc.invalidateQueries({ queryKey: ["klaim"] });
    } catch (er) {
      toastGagal(er, { setFields: setErr });
    } finally {
      setBusy(false);
    }
  };
  const setPy = (i: number, p: Partial<PayorEklaim>) => setPayor((o) => o.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const hari = [{ value: "KALENDER", label: "Hari kalender" }, { value: "KERJA", label: "Hari kerja (Sen–Jum, kecuali libur nasional)" }];
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Batas pengajuan klaim" description="Aging: hari kerja sejak pulang & kedaluwarsa klaim (Perpres 82/2018: 6 bulan sejak pelayanan selesai)." />
        <FormGrid cols={4}>
          <Field label="Batas kirim (hari kerja)" required error={err.batas ?? err.batas_kirim_hari_kerja}><Input inputMode="numeric" value={k.batas} onChange={(e) => setK({ ...k, batas: e.target.value })} /></Field>
          <Field label="Peringatan sebelum batas (hari kerja)" required error={err.peringatan ?? err.peringatan_hari_kerja}><Input inputMode="numeric" value={k.peringatan} onChange={(e) => setK({ ...k, peringatan: e.target.value })} /></Field>
          <Field label="Kedaluwarsa (bulan)" required error={err.kedaluwarsa_bulan}><Input inputMode="numeric" value={v.kedaluwarsa_bulan} onChange={(e) => setV({ ...v, kedaluwarsa_bulan: e.target.value })} /></Field>
          <Field label="Peringatan kedaluwarsa (hari)" required error={err.peringatan_kedaluwarsa_hari}><Input inputMode="numeric" value={v.peringatan_kedaluwarsa_hari} onChange={(e) => setV({ ...v, peringatan_kedaluwarsa_hari: e.target.value })} /></Field>
        </FormGrid>
        <div className="mt-3"><Checkbox checked={v.sitb_wajib} onChange={(e) => setV({ ...v, sitb_wajib: e.target.checked })} label="Blokir finalisasi klaim TB (A15–A19) tanpa validasi SITB (E-Klaim E2066)" /></div>
      </Card>

      <Card>
        <CardHeader title="Payor E-Klaim" description="payor_id = Payplan ID, payor_cd = Code dari aplikasi E-Klaim (Pengaturan & Pemeliharaan → Setup → Jaminan)." actions={<Button size="sm" variant="outline" icon={<Plus />} disabled={payor.length >= 20} onClick={() => setPayor([...payor, { kode: "", label: "", payor_id: "", payor_cd: "", nomor_klaim: true, bayi: false }])}>Tambah</Button>} />
        <Alert tone="info" className="mb-3">payor_cd Jaminan Bayi Baru Lahir (payor 73) sengaja dikosongkan — salin dari E-Klaim RS. Jampersal (Jaminan Persalinan) disediakan tanpa payor_id/payor_cd: konfirmasi dulu juknis Jampersal yang berlaku, lalu salin Payplan ID & Code dari E-Klaim RS (payor_id kosong = belum dikonfigurasi, klaim ditolak). Payor dengan &quot;nomor klaim&quot; memakai generate_claim_number sebagai nomor SEP E-Klaim.</Alert>
        {err.payor && <p className="mb-2 text-sm text-danger">{err.payor}</p>}
        <div className="space-y-3">
          {payor.map((p, i) => (
            <div key={i} className="rounded-xl border border-border p-3">
              <FormGrid cols={4}>
                <Field label="Kode" required error={err[`payor.${i}.kode`]}><Input value={p.kode} disabled={p.kode === "JKN" && awal.payor.some((x) => x.kode === "JKN")} onChange={(e) => setPy(i, { kode: e.target.value.toUpperCase() })} maxLength={30} /></Field>
                <Field label="Label" required error={err[`payor.${i}.label`]}><Input value={p.label} onChange={(e) => setPy(i, { label: e.target.value })} maxLength={80} /></Field>
                <Field label="payor_id" required={p.kode === "JKN"} error={err[`payor.${i}.payor_id`]}><Input inputMode="numeric" value={p.payor_id} onChange={(e) => setPy(i, { payor_id: e.target.value.replace(/\D/g, "") })} maxLength={5} /></Field>
                <Field label="payor_cd" error={err[`payor.${i}.payor_cd`]}><Input value={p.payor_cd} onChange={(e) => setPy(i, { payor_cd: e.target.value })} maxLength={30} /></Field>
              </FormGrid>
              <div className="mt-2 flex flex-wrap items-center gap-4">
                <Checkbox checked={p.nomor_klaim} disabled={p.kode === "JKN"} onChange={(e) => setPy(i, { nomor_klaim: e.target.checked })} label="Pakai nomor klaim (generate_claim_number)" />
                <Checkbox checked={p.bayi} disabled={p.kode === "JKN"} onChange={(e) => setPy(i, { bayi: e.target.checked })} label="Jaminan bayi baru lahir (klaim ibu)" />
                {p.kode !== "JKN" && <Button size="xs" variant="danger-ghost" icon={<Trash2 />} onClick={() => setPayor(payor.filter((_, j) => j !== i))}>Hapus</Button>}
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <CardHeader title="Tenggat tanggapan pending / dispute" description="Bukan angka regulasi — sesuaikan dengan PKS & juknis verifikasi klaim yang berlaku." />
        <FormGrid cols={3}>
          <Field label="Pending (hari)" required error={err["sla.pending_hari"]}><Input inputMode="numeric" value={v.sla.pending_hari} onChange={(e) => setV({ ...v, sla: { ...v.sla, pending_hari: e.target.value } })} /></Field>
          <Field label="Dispute (hari)" required error={err["sla.dispute_hari"]}><Input inputMode="numeric" value={v.sla.dispute_hari} onChange={(e) => setV({ ...v, sla: { ...v.sla, dispute_hari: e.target.value } })} /></Field>
          <Field label="Jenis hari"><Select value={v.sla.jenis_hari} onChange={(e) => setV({ ...v, sla: { ...v.sla, jenis_hari: e.target.value as "KERJA" | "KALENDER" } })} options={hari} /></Field>
        </FormGrid>
      </Card>

      <Card>
        <CardHeader title="Denda keterlambatan bayar BPJS" description="Perpres 82/2018: bayar paling lambat 15 hari sejak berkas lengkap; ganti rugi 1% per bulan. Cocokkan penafsiran dengan PKS." />
        <FormGrid cols={4}>
          <Field label="Jatuh tempo (hari)" required error={err["denda.jatuh_tempo_hari"]}><Input inputMode="numeric" value={v.denda.jatuh_tempo_hari} onChange={(e) => setV({ ...v, denda: { ...v.denda, jatuh_tempo_hari: e.target.value } })} /></Field>
          <Field label="Jenis hari"><Select value={v.denda.jenis_hari} onChange={(e) => setV({ ...v, denda: { ...v.denda, jenis_hari: e.target.value as "KERJA" | "KALENDER" } })} options={hari} /></Field>
          <Field label="Persen per bulan" required error={err["denda.persen_per_bulan"]}><Input inputMode="decimal" value={v.denda.persen_per_bulan} onChange={(e) => setV({ ...v, denda: { ...v.denda, persen_per_bulan: e.target.value } })} /></Field>
          <Field label="Cara hitung bulan"><Select value={v.denda.metode} onChange={(e) => setV({ ...v, denda: { ...v.denda, metode: e.target.value as PengaturanLanjut["denda"]["metode"] } })} options={[{ value: "PRORATA", label: "Prorata harian (hari/30)" }, { value: "BULAN_PENUH", label: "Per bulan penuh" }, { value: "BULAN_MULAI", label: "Setiap bulan yang dimulai" }]} /></Field>
        </FormGrid>
      </Card>

      <Card>
        <CardHeader title="Ambang analitik kecurangan (Tim PK)" description="Disepakati Tim Pencegahan Kecurangan JKN RS." />
        <FormGrid cols={4}>
          <Field label="Minimal klaim per kelompok" required error={err["fraud.min_klaim"]}><Input inputMode="numeric" value={v.fraud.min_klaim} onChange={(e) => setV({ ...v, fraud: { ...v.fraud, min_klaim: e.target.value } })} /></Field>
          <Field label="Ambang z" required error={err["fraud.ambang_z"]}><Input inputMode="decimal" value={v.fraud.ambang_z} onChange={(e) => setV({ ...v, fraud: { ...v.fraud, ambang_z: e.target.value } })} /></Field>
          <Field label="Readmisi (hari)" required error={err["fraud.readmisi_hari"]}><Input inputMode="numeric" value={v.fraud.readmisi_hari} onChange={(e) => setV({ ...v, fraud: { ...v.fraud, readmisi_hari: e.target.value } })} /></Field>
          <Field label="Fragmentasi RJ (hari)" required error={err["fraud.fragmentasi_hari"]}><Input inputMode="numeric" value={v.fraud.fragmentasi_hari} onChange={(e) => setV({ ...v, fraud: { ...v.fraud, fragmentasi_hari: e.target.value } })} /></Field>
          <Field label="CPPT identik minimal (karakter)" required error={err["fraud.cppt_min_karakter"]}><Input inputMode="numeric" value={v.fraud.cppt_min_karakter} onChange={(e) => setV({ ...v, fraud: { ...v.fraud, cppt_min_karakter: e.target.value } })} /></Field>
        </FormGrid>
      </Card>

      <div className="flex justify-end"><Button loading={busy} onClick={simpan}>Simpan pengaturan</Button></div>
    </div>
  );
}
