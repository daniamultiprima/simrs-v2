"use client";

/**
 * DETAIL PESERTA MCU — checklist multi-pos, status order penunjang paket,
 * kesimpulan dokter, & cetak hasil / sertifikat.
 *
 * Pos wajib (anamnesis, fisik) harus "selesai" dan semua order penunjang harus
 * tervalidasi sebelum kesimpulan dapat dibuat (dicek juga di server).
 */
import Link from "next/link";
import { useState } from "react";
import { useSyncedState } from "@/features/penunjang/use-synced-state";
import { toast } from "sonner";
import { ArrowLeft, Award, Ban, CheckCircle2, Circle, FileText, Save, Stethoscope } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import { angka, jenisKelamin, tanggal, tanggalJam, umur } from "@/lib/format";
import { AngkaInput } from "@/components/ui/standar-input";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea, Checkbox } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { STATUS_ORDER } from "@/features/penunjang/api";
import { JENIS_PENUNJANG } from "@/features/penunjang/jenis";
import { KESIMPULAN, LABEL_POS, POS_KEYS, STATUS_MCU, kategoriImt, useMcuAction, usePeserta, type Kesimpulan, type PesertaMcu, type PosData, type PosKey } from "./api";
import { PersetujuanHasilCard } from "@/features/mcu-korporat/persetujuan-card";

type Def = { key: string; label: string; type?: "text" | "number" | "area" | "select"; options?: string[]; span?: 2 | 4; step?: string; suffix?: string };

/** Definisi isian per pos — kunci harus sama dengan whitelist server (POS_KEYS). */
const NORMAL = ["Normal", "Tidak normal"];
const FORM_POS: Record<PosKey, Def[]> = {
  anamnesis: [
    { key: "keluhan", label: "Keluhan saat ini", type: "area", span: 2 },
    { key: "riwayat_penyakit", label: "Riwayat penyakit", type: "area", span: 2 },
    { key: "riwayat_keluarga", label: "Riwayat penyakit keluarga", type: "area", span: 2 },
    { key: "riwayat_operasi", label: "Riwayat operasi / rawat inap", type: "area", span: 2 },
    { key: "obat_rutin", label: "Obat rutin" },
    { key: "alergi", label: "Alergi" },
    { key: "merokok", label: "Merokok", type: "select", options: ["Tidak", "Ya, < 10 batang/hari", "Ya, ≥ 10 batang/hari", "Mantan perokok"] },
    { key: "alkohol", label: "Alkohol", type: "select", options: ["Tidak", "Kadang-kadang", "Rutin"] },
    { key: "olahraga", label: "Olahraga", type: "select", options: ["Tidak pernah", "< 3×/minggu", "≥ 3×/minggu"] },
    { key: "pajanan_kerja", label: "Pajanan di tempat kerja", span: 2 },
    { key: "catatan", label: "Catatan", type: "area", span: 4 },
  ],
  fisik: [
    { key: "tinggi_cm", label: "Tinggi badan", type: "number", suffix: "cm", step: "0.1" },
    { key: "berat_kg", label: "Berat badan", type: "number", suffix: "kg", step: "0.1" },
    { key: "lingkar_perut_cm", label: "Lingkar perut", type: "number", suffix: "cm", step: "0.1" },
    { key: "td", label: "Tekanan darah", suffix: "mmHg" },
    { key: "nadi", label: "Nadi", type: "number", suffix: "x/menit" },
    { key: "respirasi", label: "Respirasi", type: "number", suffix: "x/menit" },
    { key: "suhu", label: "Suhu", type: "number", suffix: "°C", step: "0.1" },
    ...["kepala_leher", "mata", "tht", "gigi_mulut", "jantung", "paru", "abdomen", "ekstremitas", "kulit", "neurologis"].map((k) => ({ key: k, label: k.replace("_", " / ").replace(/^./, (c) => c.toUpperCase()).replace("Tht", "THT"), type: "select" as const, options: NORMAL })),
    { key: "catatan", label: "Temuan / catatan", type: "area", span: 4 },
  ],
  visus: [
    { key: "od", label: "Visus OD (kanan)", suffix: "mis. 6/6" },
    { key: "os", label: "Visus OS (kiri)" },
    { key: "kacamata", label: "Memakai kacamata", type: "select", options: ["Tidak", "Ya"] },
    { key: "od_koreksi", label: "OD dengan koreksi" },
    { key: "os_koreksi", label: "OS dengan koreksi" },
    { key: "buta_warna", label: "Tes buta warna (Ishihara)", type: "select", options: ["Normal", "Buta warna parsial", "Buta warna total"] },
    { key: "catatan", label: "Catatan", type: "area", span: 4 },
  ],
  audiometri: [
    { key: "ad_db", label: "AD (telinga kanan)", type: "number", suffix: "dB" },
    { key: "as_db", label: "AS (telinga kiri)", type: "number", suffix: "dB" },
    { key: "kesimpulan", label: "Kesimpulan", type: "select", options: ["Normal", "Tuli konduktif ringan", "Tuli sensorineural ringan", "Tuli sedang", "Tuli berat", "Noise induced hearing loss"], span: 2 },
    { key: "catatan", label: "Catatan", type: "area", span: 4 },
  ],
  spirometri: [
    { key: "fvc", label: "FVC (% prediksi)", type: "number", suffix: "%" },
    { key: "fev1", label: "FEV1 (% prediksi)", type: "number", suffix: "%" },
    { key: "fev1_fvc", label: "FEV1/FVC", type: "number", suffix: "%" },
    { key: "kesimpulan", label: "Kesimpulan", type: "select", options: ["Normal", "Restriksi ringan", "Restriksi sedang", "Obstruksi ringan", "Obstruksi sedang", "Campuran"] },
    { key: "catatan", label: "Catatan", type: "area", span: 4 },
  ],
};

function PosForm({ m, pos, boleh }: { m: PesertaMcu; pos: PosKey; boleh: boolean }) {
  const action = useMcuAction();
  // PosForm di-remount per pos (key), jadi cukup sinkron terhadap data peserta.
  // Isian angka disimpan sebagai number | "" (NaN = teks tidak valid) — AngkaInput, format Indonesia "37,5".
  const [v, setV] = useSyncedState<Record<string, string | number>>(m, () => {
    const d = m.data?.[pos] ?? {};
    return Object.fromEntries(FORM_POS[pos].map((f) => [f.key, d[f.key] == null || d[f.key] === "" ? "" : f.type === "number" ? Number(d[f.key]) : String(d[f.key])]));
  });
  const selesai = Boolean(m.pos?.[pos]?.selesai);
  const terkunci = !boleh || m.status === "SELESAI" || m.status === "BATAL";

  const imt = pos === "fisik" ? (m.data?.fisik?.imt as number | undefined) : undefined;
  const imtLokal = pos === "fisik" && v.tinggi_cm && v.berat_kg ? Math.round((Number(v.berat_kg) / (Number(v.tinggi_cm) / 100) ** 2) * 10) / 10 : imt;
  const kat = kategoriImt(imtLokal);

  const simpan = async (tandaiSelesai: boolean) => {
    // Hanya kunci yang dikenal server; angka dikirim sebagai number. IMT dihitung server.
    const data: PosData = {};
    for (const f of FORM_POS[pos]) {
      if (f.type === "number") {
        const n = v[f.key];
        if (n === "" || n === undefined) data[f.key] = null;
        // Dulu <input type="number">: "37,5" ditolak browser → kosong → tersimpan null tanpa peringatan.
        else if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return toast.error(`${f.label}: isi angka yang valid, mis. 37,5`);
        else data[f.key] = n;
        continue;
      }
      const raw = String(v[f.key] ?? "").trim();
      data[f.key] = raw === "" ? null : raw;
    }
    if (pos === "fisik" && data.td && !/^\d{2,3}\/\d{2,3}$/.test(String(data.td))) return toast.error("Format tekanan darah mis. 120/80");
    try {
      await action.mutateAsync({ method: "put", path: `/mcu/peserta/${m.id}/pos/${pos}`, body: { data, selesai: tandaiSelesai } });
      toast.success(tandaiSelesai ? `${LABEL_POS[pos].label} selesai` : "Tersimpan");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-5">
      <fieldset disabled={terkunci}>
        <FormGrid cols={4}>
          {FORM_POS[pos].map((f) => (
            <Field key={f.key} label={f.suffix && f.type === "number" ? `${f.label} (${f.suffix})` : f.label} hint={f.suffix && f.type !== "number" ? f.suffix : undefined} className={cn(f.span === 2 && "lg:col-span-2", f.span === 4 && "sm:col-span-2 lg:col-span-4")}>
              {f.type === "area" ? (
                <Textarea rows={2} value={String(v[f.key] ?? "")} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} maxLength={1000} />
              ) : f.type === "select" ? (
                <Select value={String(v[f.key] ?? "")} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} placeholder="—" options={f.options!.map((o) => ({ value: o, label: o }))} />
              ) : f.type === "number" ? (
                <AngkaInput bulat={!f.step} value={v[f.key] ?? ""} invalid={typeof v[f.key] === "number" && !Number.isFinite(v[f.key])} onChange={(n) => setV({ ...v, [f.key]: n })} />
              ) : (
                <Input value={String(v[f.key] ?? "")} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} maxLength={100} />
              )}
            </Field>
          ))}
        </FormGrid>
      </fieldset>
      {pos === "fisik" && imtLokal != null && Number.isFinite(imtLokal) && (
        <p className="text-sm">
          IMT <b className="tabular">{angka(imtLokal, 1)}</b> kg/m² {kat && <Badge tone={kat.tone}>{kat.label}</Badge>}
        </p>
      )}
      {!terkunci && (
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
          {selesai && <Badge tone="success"><CheckCircle2 className="size-3" /> Pos selesai</Badge>}
          <Button variant="outline" icon={<Save />} loading={action.isPending} onClick={() => simpan(selesai)}>
            Simpan
          </Button>
          {!selesai && (
            <Button icon={<CheckCircle2 />} loading={action.isPending} onClick={() => simpan(true)}>
              Simpan & Tandai Selesai
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function KesimpulanCard({ m }: { m: PesertaMcu }) {
  const { can } = useAuth();
  const action = useMcuAction();
  const [k, setK] = useState<Kesimpulan | "">(m.kesimpulan ?? "");
  const [catatan, setCatatan] = useState(m.catatan_kesimpulan ?? "");
  const [saran, setSaran] = useState(m.saran ?? "");
  const [yakin, setYakin] = useState(false);
  const orderBelum = (m.orders ?? []).filter((o) => o.status !== "SELESAI" && o.status !== "BATAL");
  const posBelum = POS_KEYS.filter((p) => LABEL_POS[p].wajib && !m.pos?.[p]?.selesai);
  const siap = !orderBelum.length && !posBelum.length;

  if (m.status === "SELESAI" && m.kesimpulan)
    return (
      <Card>
        <CardHeader title="Kesimpulan" icon={<Award />} actions={<Badge tone={KESIMPULAN[m.kesimpulan].tone}>{KESIMPULAN[m.kesimpulan].label}</Badge>} />
        <div className="space-y-3 text-sm">
          {m.catatan_kesimpulan && <p className="whitespace-pre-wrap"><b>Catatan:</b> {m.catatan_kesimpulan}</p>}
          {m.saran && <p className="whitespace-pre-wrap"><b>Saran:</b> {m.saran}</p>}
          <p className="text-xs text-muted">Oleh {m.dokter_nama ?? "-"} · {tanggalJam(m.disimpulkan_at)}</p>
        </div>
      </Card>
    );
  if (!can("mcu.simpulkan") || m.status === "BATAL") return null;

  const simpan = async () => {
    if (!k) return toast.error("Pilih kesimpulan");
    if (k !== "FIT" && !catatan.trim() && !saran.trim()) return toast.error("Isi catatan / saran untuk kesimpulan selain FIT");
    try {
      await action.mutateAsync({ path: `/mcu/peserta/${m.id}/kesimpulan`, body: { kesimpulan: k, catatan_kesimpulan: catatan || null, saran: saran || null } });
      toast.success("Kesimpulan MCU tersimpan");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Card>
      <CardHeader title="Kesimpulan Dokter" description="Kelaikan kerja berdasarkan seluruh hasil pemeriksaan." icon={<Stethoscope />} />
      {!siap ? (
        <Alert tone="warning" title="Belum bisa disimpulkan">
          {posBelum.length > 0 && <p>Pos wajib belum selesai: {posBelum.map((p) => LABEL_POS[p].label).join(", ")}.</p>}
          {orderBelum.length > 0 && <p>Hasil penunjang belum tervalidasi: {orderBelum.map((o) => o.no_order).join(", ")}.</p>}
        </Alert>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Kesimpulan">
            {(Object.keys(KESIMPULAN) as Kesimpulan[]).map((x) => (
              <button
                key={x}
                type="button"
                role="radio"
                aria-checked={k === x}
                onClick={() => setK(x)}
                className={cn("flex items-center gap-2 rounded-xl border px-4 py-3 text-left text-sm font-semibold transition-colors", k === x ? "border-primary-600 bg-primary-soft" : "border-border-strong hover:bg-surface-2")}
              >
                {k === x ? <CheckCircle2 className="size-4 text-primary-600" /> : <Circle className="size-4 text-subtle" />}
                {KESIMPULAN[x].label}
              </button>
            ))}
          </div>
          <Field label="Catatan temuan" required={k !== "" && k !== "FIT"}>
            <Textarea rows={3} value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={5000} placeholder="mis. Dislipidemia, hipertensi grade 1" />
          </Field>
          <Field label="Saran">
            <Textarea rows={3} value={saran} onChange={(e) => setSaran(e.target.value)} maxLength={5000} placeholder="mis. Diet rendah lemak, kontrol ke dokter penyakit dalam" />
          </Field>
          <Checkbox label="Saya telah meninjau seluruh hasil pemeriksaan peserta ini." checked={yakin} onChange={(e) => setYakin(e.target.checked)} />
          <div className="flex justify-end">
            <Button icon={<Award />} disabled={!yakin || !k} loading={action.isPending} onClick={simpan}>
              Simpan Kesimpulan
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

export function McuDetail({ id }: { id: number }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const action = useMcuAction();
  const { data: m, isLoading, error, refetch } = usePeserta(id);
  const [pos, setPos] = useState<PosKey>("anamnesis");
  const bolehPeriksa = can("mcu.periksa", "mcu.simpulkan");

  if (isLoading) return <Spinner />;
  if (error || !m) return <ErrorState message={error ? errorMessage(error) : "Peserta tidak ditemukan"} onRetry={() => refetch()} />;

  const batal = async () => {
    const r = await confirm({ title: `Batalkan MCU ${m.no_mcu}?`, description: "Order penunjang yang belum selesai & tagihan paket ikut dibatalkan.", tone: "danger", reason: true, confirmText: "Batalkan MCU" });
    if (!r || r === true) return;
    try {
      await action.mutateAsync({ path: `/mcu/peserta/${m.id}/batal`, body: { alasan: r.reason } });
      toast.success("MCU dibatalkan");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={m.pasien_nama}
        description={`${m.no_mcu} · ${m.paket_nama} · ${m.penjamin_nama}`}
        breadcrumb={
          <Link href="/mcu" className="inline-flex items-center gap-1 hover:text-fg">
            <ArrowLeft className="size-3.5" /> Medical Check Up
          </Link>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {m.status === "SELESAI" && (
              <>
                <Button variant="outline" icon={<FileText />} onClick={() => window.open(`/cetak/mcu-hasil/${m.id}`, "_blank")}>
                  Cetak Hasil
                </Button>
                <Button icon={<Award />} onClick={() => window.open(`/cetak/mcu-sertifikat/${m.id}`, "_blank")}>
                  Sertifikat
                </Button>
              </>
            )}
            {can("mcu.daftar", "mcu.kelola") && !["SELESAI", "BATAL"].includes(m.status) && (
              <Button variant="danger-ghost" icon={<Ban />} onClick={batal}>
                Batalkan
              </Button>
            )}
          </div>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-6">
          <Card>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <StatusBadge status={m.status} map={STATUS_MCU} />
              {m.kesimpulan && <Badge tone={KESIMPULAN[m.kesimpulan].tone}>{KESIMPULAN[m.kesimpulan].label}</Badge>}
              {m.batch && <Badge>{m.batch}</Badge>}
            </div>
            {m.alergi && <Alert tone="danger" title="Alergi" className="mb-4">{m.alergi}</Alert>}
            <DescList
              cols={3}
              items={[
                { label: "No. RM", value: m.no_rm },
                { label: "Jenis kelamin / umur", value: `${jenisKelamin(m.jenis_kelamin)} / ${umur(m.tanggal_lahir)}` },
                { label: "Tanggal MCU", value: tanggal(m.tanggal) },
                { label: "NIP karyawan", value: m.nip_karyawan ?? "-" },
                { label: "Bagian / jabatan", value: [m.bagian, m.jabatan].filter(Boolean).join(" / ") || "-" },
                { label: "No. registrasi", value: m.no_registrasi },
              ]}
            />
          </Card>

          <Card>
            <CardHeader title="Pemeriksaan per Pos" description="Pos bertanda * wajib diselesaikan sebelum kesimpulan." />
            <div className="mb-5 flex flex-wrap gap-2" role="tablist">
              {POS_KEYS.map((p) => {
                const done = Boolean(m.pos?.[p]?.selesai);
                return (
                  <button
                    key={p}
                    type="button"
                    role="tab"
                    aria-selected={pos === p}
                    onClick={() => setPos(p)}
                    className={cn("inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-semibold transition-colors", pos === p ? "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300" : "border-border-strong hover:bg-surface-2")}
                  >
                    {done ? <CheckCircle2 className="size-4 text-success" /> : <Circle className="size-4 text-subtle" />}
                    {LABEL_POS[p].label}
                    {LABEL_POS[p].wajib && <span className="text-danger">*</span>}
                  </button>
                );
              })}
            </div>
            {m.pos?.[pos]?.at && <p className="mb-4 text-xs text-muted">Terakhir disimpan {tanggalJam(m.pos[pos]!.at)} oleh {String(m.pos[pos]!.oleh ?? "-")}</p>}
            <PosForm key={pos} m={m} pos={pos} boleh={bolehPeriksa} />
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Pemeriksaan Penunjang" description="Dari paket MCU — dikerjakan di unit masing-masing." />
            {!(m.orders ?? []).length ? (
              <p className="text-sm text-muted">Paket ini tidak berisi pemeriksaan penunjang.</p>
            ) : (
              <ul className="space-y-3">
                {m.orders!.map((o) => {
                  const cfg = JENIS_PENUNJANG[o.jenis];
                  const Icon = cfg?.icon;
                  return (
                    <li key={o.id} className="rounded-xl border border-border p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 text-sm font-semibold">
                          {Icon && <Icon className="size-4 text-primary-600" />} {o.no_order}
                        </span>
                        <StatusBadge status={o.status} map={STATUS_ORDER} />
                      </div>
                      <p className="mt-1 text-xs text-muted">{o.ringkasan ?? "-"}</p>
                      {o.status === "SELESAI" && cfg && (
                        <button type="button" className="mt-1 text-xs font-semibold text-primary-600 hover:underline" onClick={() => window.open(`${cfg.cetak}/${o.id}`, "_blank")}>
                          Lihat hasil
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
          <KesimpulanCard key={`${m.id}-${m.status}`} m={m} />
          <PersetujuanHasilCard pesertaId={m.id} penjaminJenis={m.penjamin_jenis} status={m.status} />
        </div>
      </div>
    </div>
  );
}
