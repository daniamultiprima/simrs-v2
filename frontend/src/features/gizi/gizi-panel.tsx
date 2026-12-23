"use client";

/**
 * Panel "Gizi" di ruang kerja RME: hasil skrining gizi + order diet aktif + asesmen gizi (ADIME).
 * ADIME = Asesmen · Diagnosis gizi (terminologi IDNT: domain NI/NC/NB, format PES) · Intervensi ·
 * Monitoring & Evaluasi (Proses Asuhan Gizi Terstandar / Nutrition Care Process).
 */
import { useState } from "react";
import { toast } from "sonner";
import { Salad, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import type { Kunjungan } from "@/lib/types";
import { angka, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Badge } from "@/components/ui/badge";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { DOMAIN_DIAGNOSIS, NAMA_INSTRUMEN, labelWaktu, useGiziKunjungan, useGiziMutation } from "./api";
import { DietForm } from "./diet-form";

/** Nilai AngkaInput (format Indonesia "65,5" / "1.800"): number, "" kosong, NaN tidak valid. */
type Num = number | "";
const KOSONG = {
  asesmen: "",
  berat_badan: "" as Num,
  tinggi_badan: "" as Num,
  lila: "" as Num,
  diagnosis_domain: "",
  diagnosis_kode: "",
  diagnosis: "",
  intervensi: "",
  kebutuhan_kalori: "" as Num,
  kebutuhan_protein: "" as Num,
  monitoring: "",
  evaluasi: "",
};
const KODE_IDNT = /^N[ICB]-\d{1,2}(\.\d{1,2}){0,3}$/;

/** IMT dari BB (kg) & TB (cm); null bila tidak lengkap. */
function imt(bb: Num, tb: Num) {
  const b = Number(bb);
  const t = Number(tb) / 100;
  return b > 0 && t > 0 ? Math.round((b / (t * t)) * 10) / 10 : null;
}

export function GiziPanel({ kunjungan }: { kunjungan: Kunjungan }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { data, isLoading, error, refetch } = useGiziKunjungan(kunjungan.id);
  const [form, setForm] = useState(false);
  const [a, setA] = useState(KOSONG);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const set = (k: keyof typeof KOSONG, v: string | number) => setA((p) => ({ ...p, [k]: v }));
  const num = (v: Num) => (v === "" ? null : v);
  const simpan = useGiziMutation(() =>
    api.post(`/gizi/kunjungan/${kunjungan.id}/asesmen`, {
      ...a,
      diagnosis_domain: a.diagnosis_domain || null,
      diagnosis_kode: a.diagnosis_kode.trim().toUpperCase() || null,
      berat_badan: num(a.berat_badan),
      tinggi_badan: num(a.tinggi_badan),
      lila: num(a.lila),
      kebutuhan_kalori: num(a.kebutuhan_kalori),
      kebutuhan_protein: num(a.kebutuhan_protein),
    }),
  );
  const hapus = useGiziMutation((v: { id: number; alasan: string }) => api.delete(`/gizi/asesmen/${v.id}`, { alasan: v.alasan }));
  const selesai = useGiziMutation((id: number) => api.post(`/gizi/order/${id}/selesai`));
  const bisaTulis = can("gizi.kelola");

  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  const aktif = data.aktif;
  const nilaiImt = imt(a.berat_badan, a.tinggi_badan);

  const submit = async () => {
    if (simpan.isPending) return;
    const e: Record<string, string> = {};
    if (!a.asesmen.trim() && !a.diagnosis.trim() && !a.intervensi.trim()) e.asesmen = "Isi minimal asesmen, diagnosis gizi, atau intervensi";
    const kode = a.diagnosis_kode.trim().toUpperCase();
    if (kode && !KODE_IDNT.test(kode)) e.diagnosis_kode = "Format kode IDNT, mis. NI-2.1";
    else if (kode && a.diagnosis_domain && !kode.startsWith(a.diagnosis_domain)) e.diagnosis_kode = `Kode harus diawali ${a.diagnosis_domain}`;
    if ((kode || a.diagnosis_domain) && !a.diagnosis.trim()) e.diagnosis = "Tuliskan pernyataan diagnosis gizi (format PES)";
    for (const [k, min, max] of [["berat_badan", 0.3, 400], ["tinggi_badan", 20, 250], ["lila", 5, 80], ["kebutuhan_kalori", 0, 10000], ["kebutuhan_protein", 0, 500]] as const) {
      const v = num(a[k]);
      if (v !== null && (Number.isNaN(v) || v < min || v > max)) e[k] = `Harus angka ${min}–${max}`;
    }
    setErrs(e);
    if (Object.keys(e).length) return;
    try {
      await simpan.mutateAsync(undefined);
      setA(KOSONG);
      toast.success("Asesmen gizi disimpan");
    } catch (er) {
      toastGagal(er, { setFields: setErrs });
    }
  };

  const hentikan = async () => {
    if (!aktif || selesai.isPending) return;
    if (!(await confirm({ title: "Hentikan order diet?", description: "Order diet aktif akan ditutup dan tidak lagi masuk daftar distribusi makanan.", tone: "danger", confirmText: "Hentikan" }))) return;
    await selesai.mutateAsync(aktif.id).then(() => toast.success("Order diet dihentikan")).catch((e) => toast.error(errorMessage(e)));
  };

  const s = data.skrining;
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
      <div className="space-y-4">
        <Card>
          <CardHeader title="Skrining gizi" />
          {s ? (
            <div className="space-y-1 text-sm">
              <Badge tone={s.risiko === "TINGGI" ? "danger" : s.risiko === "SEDANG" ? "warning" : "success"}>{s.instrumen} · skor {s.total}</Badge>
              <p>{s.kategori}</p>
              <p className="text-xs text-subtle">{tanggalJam(s.waktu)}</p>
              {s.berisiko && !data.asesmen.length && <Alert tone="warning">Pasien berisiko malnutrisi — lakukan asesmen gizi lanjut oleh nutrisionis/dietisien.</Alert>}
            </div>
          ) : (
            <p className="text-sm text-muted">
              Belum ada skrining gizi. Isi formulir <b>{NAMA_INSTRUMEN[data.skrining_disarankan] ?? "MST"}</b> pada tab Asesmen.
            </p>
          )}
        </Card>
        <Card>
          <CardHeader icon={<Salad />} title="Order diet" actions={can("gizi.kelola", "rme.tulis") && kunjungan.status === "DILAYANI" && kunjungan.jenis !== "RJ" && <Button size="sm" onClick={() => setForm(true)}>{aktif ? "Ubah" : "Order diet"}</Button>} />
          {data.alergi_pasien && <Alert tone="danger" title="Riwayat alergi" className="mb-3">{data.alergi_pasien}</Alert>}
          {aktif ? (
            <div className="space-y-2 text-sm">
              <p className="text-lg font-bold">{aktif.jenis_diet_nama}</p>
              <div className="flex flex-wrap gap-1.5">
                <Badge tone="primary">{aktif.bentuk_makanan}</Badge>
                {aktif.waktu_makan.map((w) => (
                  <Badge key={w}>{labelWaktu(w)}</Badge>
                ))}
                {aktif.kalori ? <Badge tone="info">{angka(aktif.kalori)} kkal</Badge> : null}
              </div>
              {aktif.alergi && <p className="text-danger">Alergi: {aktif.alergi}</p>}
              {aktif.pantangan && <p className="text-muted">Pantangan: {aktif.pantangan}</p>}
              <p className="text-xs text-subtle">Sejak {aktif.tanggal_mulai} · oleh {aktif.pemesan_nama ?? "-"}</p>
              {can("gizi.kelola", "rme.tulis") && (
                <Button size="xs" variant="danger-ghost" loading={selesai.isPending} onClick={hentikan}>
                  Hentikan order
                </Button>
              )}
            </div>
          ) : (
            <EmptyState title="Belum ada order diet" description={kunjungan.jenis === "RJ" ? "Order diet hanya untuk pasien rawat inap / IGD." : undefined} />
          )}
        </Card>
      </div>

      <Card>
        <CardHeader title="Asesmen gizi (ADIME)" description="Asesmen · Diagnosis gizi (IDNT, format PES) · Intervensi · Monitoring & Evaluasi" />
        {bisaTulis && (
          <div className="mb-5 space-y-3 rounded-xl border border-border p-4">
            <p className="text-xs font-bold uppercase tracking-wide text-muted">A — Asesmen</p>
            <FormGrid cols={3}>
              <Field label="Berat badan" error={errs.berat_badan}>
                <AngkaInput value={a.berat_badan} onChange={(v) => set("berat_badan", v)} invalid={!!errs.berat_badan} trailing="kg" placeholder="mis. 65,5" />
              </Field>
              <Field label="Tinggi badan" error={errs.tinggi_badan} hint={nilaiImt ? `IMT ${nilaiImt.toLocaleString("id-ID")} kg/m²` : undefined}>
                <AngkaInput value={a.tinggi_badan} onChange={(v) => set("tinggi_badan", v)} invalid={!!errs.tinggi_badan} trailing="cm" />
              </Field>
              <Field label="LILA" error={errs.lila}>
                <AngkaInput value={a.lila} onChange={(v) => set("lila", v)} invalid={!!errs.lila} trailing="cm" />
              </Field>
            </FormGrid>
            <Field label="Asesmen (antropometri, biokimia, klinis/fisik, riwayat makan, riwayat personal)" error={errs.asesmen}>
              <Textarea rows={2} maxLength={4000} value={a.asesmen} onChange={(e) => set("asesmen", e.target.value)} />
            </Field>
            <p className="pt-1 text-xs font-bold uppercase tracking-wide text-muted">D — Diagnosis gizi</p>
            <FormGrid cols={2}>
              <Field label="Domain" hint={DOMAIN_DIAGNOSIS.find((d) => d.value === a.diagnosis_domain)?.contoh}>
                <Select value={a.diagnosis_domain} onChange={(e) => set("diagnosis_domain", e.target.value)} placeholder="— Pilih domain —" options={DOMAIN_DIAGNOSIS.map((d) => ({ value: d.value, label: d.label }))} />
              </Field>
              <Field label="Kode IDNT" error={errs.diagnosis_kode} hint="Opsional, mis. NI-2.1">
                <Input value={a.diagnosis_kode} maxLength={20} className="uppercase" onChange={(e) => set("diagnosis_kode", e.target.value)} placeholder={a.diagnosis_domain ? `${a.diagnosis_domain}-` : "NI-2.1"} />
              </Field>
            </FormGrid>
            <Field label="Pernyataan diagnosis (PES)" error={errs.diagnosis} hint="Problem berkaitan dengan Etiologi ditandai dengan Sign/Symptom">
              <Textarea rows={2} maxLength={2000} value={a.diagnosis} onChange={(e) => set("diagnosis", e.target.value)} placeholder="mis. Asupan oral tidak adekuat berkaitan dengan mual ditandai asupan energi 45% kebutuhan" />
            </Field>
            <p className="pt-1 text-xs font-bold uppercase tracking-wide text-muted">I — Intervensi</p>
            <Field label="Intervensi (preskripsi diet, edukasi/konseling, koordinasi)">
              <Textarea rows={2} maxLength={2000} value={a.intervensi} onChange={(e) => set("intervensi", e.target.value)} />
            </Field>
            <FormGrid cols={2}>
              <Field label="Kebutuhan energi" error={errs.kebutuhan_kalori}>
                <AngkaInput bulat value={a.kebutuhan_kalori} onChange={(v) => set("kebutuhan_kalori", v)} invalid={!!errs.kebutuhan_kalori} trailing="kkal" placeholder="mis. 1.800" />
              </Field>
              <Field label="Kebutuhan protein" error={errs.kebutuhan_protein}>
                <AngkaInput value={a.kebutuhan_protein} onChange={(v) => set("kebutuhan_protein", v)} invalid={!!errs.kebutuhan_protein} trailing="g" />
              </Field>
            </FormGrid>
            <p className="pt-1 text-xs font-bold uppercase tracking-wide text-muted">ME — Monitoring & Evaluasi</p>
            <FormGrid cols={2}>
              <Field label="Monitoring (indikator yang dipantau)">
                <Textarea rows={2} maxLength={2000} value={a.monitoring} onChange={(e) => set("monitoring", e.target.value)} placeholder="mis. asupan/sisa makanan, BB, GDS" />
              </Field>
              <Field label="Evaluasi (hasil dibanding target)">
                <Textarea rows={2} maxLength={2000} value={a.evaluasi} onChange={(e) => set("evaluasi", e.target.value)} />
              </Field>
            </FormGrid>
            <div className="flex justify-end">
              <Button size="sm" loading={simpan.isPending} onClick={submit}>
                Simpan asesmen
              </Button>
            </div>
          </div>
        )}
        {data.asesmen.length ? (
          <ul className="space-y-3">
            {data.asesmen.map((x) => (
              <li key={x.id} className="rounded-xl border border-border p-3 text-sm">
                <div className="mb-1 flex items-center justify-between text-xs text-muted">
                  <span>{tanggalJam(x.waktu)} · {x.petugas_nama ?? "-"}</span>
                  {bisaTulis && (
                    <button
                      aria-label="Hapus asesmen"
                      className="text-danger disabled:opacity-50"
                      disabled={hapus.isPending}
                      onClick={async () => {
                        const r = await confirm({ title: "Hapus asesmen gizi?", tone: "danger", reason: true, confirmText: "Hapus" });
                        if (r && r !== true) await hapus.mutateAsync({ id: x.id, alasan: r.reason }).then(() => toast.success("Asesmen gizi dihapus")).catch((e) => toast.error(errorMessage(e)));
                      }}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </div>
                {Boolean(x.berat_badan || x.tinggi_badan || x.lila) && (
                  <p className="text-xs text-muted">
                    {[x.berat_badan && `BB ${angka(x.berat_badan, 2)} kg`, x.tinggi_badan && `TB ${angka(x.tinggi_badan, 2)} cm`, x.lila && `LILA ${angka(x.lila, 2)} cm`].filter(Boolean).join(" · ")}
                  </p>
                )}
                {[["A", x.asesmen], ["D", x.diagnosis ? `${x.diagnosis_kode ? `[${x.diagnosis_kode}] ` : x.diagnosis_domain ? `[${x.diagnosis_domain}] ` : ""}${x.diagnosis}` : null], ["I", x.intervensi], ["M", x.monitoring], ["E", x.evaluasi]].filter(([, v]) => v).map(([k, v]) => (
                  <p key={k} className="whitespace-pre-wrap"><b className="mr-1">{k}:</b>{v}</p>
                ))}
                {Boolean(x.kebutuhan_kalori || x.kebutuhan_protein) && (
                  <p className="text-xs text-muted">
                    Kebutuhan {[x.kebutuhan_kalori && `energi ${angka(x.kebutuhan_kalori)} kkal`, x.kebutuhan_protein && `protein ${angka(x.kebutuhan_protein, 1)} g`].filter(Boolean).join(" · ")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="Belum ada asesmen gizi" />
        )}
      </Card>
      <DietForm open={form} onOpenChange={setForm} kunjunganId={kunjungan.id} order={aktif} namaPasien={kunjungan.pasien_nama} alergiPasien={data.alergi_pasien} />
    </div>
  );
}
