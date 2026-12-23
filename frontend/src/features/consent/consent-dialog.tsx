"use client";

/**
 * Alur persetujuan dalam satu dialog:
 *   1) Pilih jenis & isi penjelasan dokter (diagnosis, tindakan, risiko, alternatif, …)
 *   2) Pasien/wali membaca pernyataan → tanda tangan (pasien, dokter, saksi) di layar
 *   3) Simpan → dokumen terkunci, bisa dicetak dengan QR verifikasi.
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, PenLine, Printer } from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/api";
import type { Kunjungan } from "@/lib/types";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Alert } from "@/components/ui/feedback";
import { SignaturePad } from "@/components/media/signature-pad";
import { JENIS_LABEL, useConsent, useConsentMutation, useConsentTemplates, type Consent } from "./api";
import { FormError } from "@/components/ui/form-error";

const HUBUNGAN = ["Diri sendiri", "Suami", "Istri", "Ayah", "Ibu", "Anak", "Saudara", "Wali"];

export function ConsentDialog({
  open,
  onOpenChange,
  pasienId,
  kunjungan,
  consentId,
  jenisAwal,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  pasienId?: number | null;
  kunjungan?: Kunjungan | null;
  /** Lanjutkan draf yang sudah ada. */
  consentId?: number | null;
  jenisAwal?: string;
}) {
  const templates = useConsentTemplates();
  const [draftId, setDraftId] = useState<number | null>(consentId ?? null);
  const draft = useConsent(draftId);
  const [step, setStep] = useState<1 | 2>(1);
  const [templateId, setTemplateId] = useState<string>("");
  const [dokterId, setDokterId] = useState<number | null>(null);
  const [pasien, setPasien] = useState<number | null>(pasienId ?? null);
  const [data, setData] = useState<Record<string, string>>({});
  const [ttd, setTtd] = useState({ pasien: null as string | null, dokter: null as string | null, saksi1: null as string | null, saksi2: null as string | null });
  const [pt, setPt] = useState({ nama: "", hubungan: "Diri sendiri", saksi1: "", saksi2: "", keputusan: "SETUJU" as "SETUJU" | "MENOLAK" });
  const [error, setError] = useState<string | null>(null);
  const [waliUntuk, setWaliUntuk] = useState<number | null>(null);

  // Reset seluruh isian saat dialog dibuka / target berubah — dilakukan saat render
  // (pola React "adjust state when a prop changes"), bukan di effect.
  const resetKey = open ? `${consentId ?? "baru"}-${pasienId ?? ""}-${kunjungan?.id ?? ""}-${jenisAwal ?? ""}` : null;
  const [prevKey, setPrevKey] = useState<string | null>(null);
  if (resetKey !== prevKey) {
    setPrevKey(resetKey);
    if (resetKey) {
      setDraftId(consentId ?? null);
      setStep(consentId ? 2 : 1);
      setError(null);
      setPasien(pasienId ?? kunjungan?.pasien_id ?? null);
      setDokterId(kunjungan?.dokter_id ?? null);
      setData({});
      setTtd({ pasien: null, dokter: null, saksi1: null, saksi2: null });
      setPt({ nama: kunjungan?.pasien_nama ?? "", hubungan: "Diri sendiri", saksi1: "", saksi2: "", keputusan: "SETUJU" });
      setTemplateId("");
    }
  }

  // Template default dipilih begitu daftar template tersedia.
  if (open && !templateId && templates.data) {
    const t = templates.data.find((x) => x.kode === (jenisAwal ?? "GENERAL"));
    if (t) setTemplateId(String(t.id));
  }

  const tpl = useMemo(() => templates.data?.find((t) => String(t.id) === templateId), [templates.data, templateId]);
  // Formulir penolakan selalu berkeputusan MENOLAK.
  if (tpl?.jenis === "PENOLAKAN" && pt.keputusan !== "MENOLAK") setPt((p) => ({ ...p, keputusan: "MENOLAK" }));

  const buat = useConsentMutation((body: Record<string, unknown>) => (draftId ? api.patch<Consent>(`/consent/${draftId}`, body) : api.post<Consent>("/consent", body)));
  const tandatangan = useConsentMutation((body: Record<string, unknown>) => api.post<Consent>(`/consent/${draftId}/tandatangan`, body));

  const lanjut = async () => {
    setError(null);
    if (!tpl) return setError("Pilih jenis persetujuan");
    if (!pasien) return setError("Pilih pasien");
    const kurang = tpl.fields.filter((f) => f.wajib && !data[f.key]?.trim());
    if (kurang.length) return setError(`Lengkapi: ${kurang.map((f) => f.label).join(", ")}`);
    try {
      const c = await buat.mutateAsync(draftId ? { dokter_id: dokterId, data } : { template_id: tpl.id, pasien_id: pasien, kunjungan_id: kunjungan?.id ?? null, dokter_id: dokterId, data });
      setDraftId(c.id);
      setStep(2);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const simpan = async () => {
    setError(null);
    // Selaras dengan backend (Permenkes 290/2008): penanda tangan, ttd dokter pemberi penjelasan, dan minimal satu saksi.
    if (tandatangan.isPending) return;
    if (!pt.hubungan) return setError("Pilih hubungan penanda tangan dengan pasien");
    if (ttdSendiriDitolak) return setError(c?.kecakapan?.keterangan ?? "Pasien belum dewasa — penanda tangan harus orang tua/wali");
    if (!pt.nama.trim()) return setError("Nama penanda tangan wajib diisi");
    if (!ttd.pasien) return setError("Tanda tangan pasien / wali wajib");
    if (butuhDokter && !ttd.dokter) return setError("Tanda tangan dokter yang memberi penjelasan wajib");
    if (butuhDokter && !pt.saksi1.trim() && !pt.saksi2.trim()) return setError("Minimal satu saksi (keluarga atau petugas) wajib untuk persetujuan/penolakan tindakan");
    if (pt.saksi1.trim() && !ttd.saksi1) return setError("Tanda tangan saksi 1 wajib bila nama saksi diisi");
    if (pt.saksi2.trim() && !ttd.saksi2) return setError("Tanda tangan saksi 2 wajib bila nama saksi diisi");
    try {
      const c = await tandatangan.mutateAsync({
        keputusan: pt.keputusan,
        penanda_tangan_nama: pt.nama.trim(),
        penanda_tangan_hubungan: pt.hubungan,
        saksi1_nama: pt.saksi1.trim() || null,
        saksi2_nama: pt.saksi2.trim() || null,
        ttd_pasien: ttd.pasien,
        ttd_dokter: ttd.dokter ?? undefined,
        ttd_saksi1: ttd.saksi1 ?? undefined,
        ttd_saksi2: ttd.saksi2 ?? undefined,
      });
      toast.success("Persetujuan tersimpan & terkunci");
      onOpenChange(false);
      window.open(`/cetak/consent/${c.id}`, "_blank");
    } catch (e) {
      setError(e instanceof ApiError && e.fields ? Object.values(e.fields).join(" · ") : errorMessage(e));
    }
  };

  const c = draft.data;
  const butuhDokter = (c?.jenis ?? tpl?.jenis) !== "GENERAL";
  // Pasien belum dewasa & belum menikah tidak boleh menandatangani sendiri → wajib orang tua/wali.
  const perluWali = Boolean(c?.kecakapan?.belum_dewasa);
  const ttdSendiriDitolak = perluWali && pt.hubungan === "Diri sendiri";
  // Sekali per dokumen: bila pasien belum dewasa, kosongkan pilihan "Diri sendiri" agar petugas memilih wali.
  if (c && perluWali && waliUntuk !== c.id) {
    setWaliUntuk(c.id);
    if (pt.hubungan === "Diri sendiri") setPt((p) => ({ ...p, hubungan: "", nama: p.nama === c.pasien_nama ? "" : p.nama }));
  }

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={step === 1 ? "Buat Persetujuan" : c?.judul ?? "Tanda Tangan Persetujuan"}
      description={step === 1 ? "Langkah 1 dari 2 — penjelasan oleh dokter / petugas" : "Langkah 2 dari 2 — pasien/wali membaca & menandatangani"}
      footer={
        step === 1 ? (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Batal
            </Button>
            <Button icon={<PenLine />} loading={buat.isPending} onClick={lanjut}>
              Lanjut ke tanda tangan
            </Button>
          </>
        ) : (
          <>
            {!consentId && (
              <Button variant="ghost" icon={<ArrowLeft />} onClick={() => setStep(1)}>
                Kembali
              </Button>
            )}
            <Button icon={<Printer />} loading={tandatangan.isPending} disabled={!c || ttdSendiriDitolak} onClick={simpan}>
              Simpan & cetak
            </Button>
          </>
        )
      }
    >
      <div className="space-y-5">
        {step === 1 ? (
          <>
            <FormGrid cols={2}>
              <Field label="Jenis persetujuan" required>
                <Select value={templateId} onChange={(e) => setTemplateId(e.target.value)} placeholder="— Pilih —" options={(templates.data ?? []).map((t) => ({ value: t.id, label: t.nama }))} disabled={Boolean(draftId)} />
              </Field>
              {!kunjungan && !pasienId && (
                <Field label="Pasien" required>
                  <Combobox endpoint="/pasien/options" minChars={2} value={pasien} onChange={(v) => setPasien(v as number | null)} placeholder="Cari nama / No. RM" />
                </Field>
              )}
              {butuhDokter && (
                <Field label="Dokter yang memberi penjelasan" required>
                  <Combobox endpoint="/master/nakes/options" params={{ profesi: ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"] }} value={dokterId} onChange={(v) => setDokterId(v as number | null)} placeholder="Pilih dokter" initialLabel={kunjungan?.dokter_nama ?? undefined} />
                </Field>
              )}
            </FormGrid>
            {tpl?.fields.length ? (
              <div className="space-y-3 rounded-2xl border border-border p-4">
                <p className="text-sm font-bold">Penjelasan {tpl.jenis === "GENERAL" ? "tambahan" : "kepada pasien / keluarga"}</p>
                {tpl.fields.map((f) => (
                  <Field key={f.key} label={f.label} required={f.wajib}>
                    <Textarea rows={2} maxLength={4000} value={data[f.key] ?? ""} onChange={(e) => setData((p) => ({ ...p, [f.key]: e.target.value }))} />
                  </Field>
                ))}
              </div>
            ) : null}
          </>
        ) : (
          <>
            <div className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-2xl bg-surface-2 p-4 text-sm leading-relaxed">{c?.isi_snapshot ?? "Memuat…"}</div>
            {perluWali && (
              <Alert tone={ttdSendiriDitolak ? "danger" : "warning"} title="Pasien belum dewasa">
                {c?.kecakapan?.keterangan} Pilih hubungan orang tua/wali dan isi nama penanda tangan.
              </Alert>
            )}
            <FormGrid cols={2}>
              <Field label="Nama penanda tangan" required>
                <Input value={pt.nama} maxLength={150} onChange={(e) => setPt((p) => ({ ...p, nama: e.target.value }))} />
              </Field>
              <Field label="Hubungan dengan pasien" required>
                <Select
                  value={pt.hubungan}
                  onChange={(e) => {
                    const hubungan = e.target.value;
                    // Penanda tangan selain pasien sendiri: kosongkan nama agar diisi nama wali/keluarga.
                    setPt((p) => ({ ...p, hubungan, nama: hubungan === "Diri sendiri" ? c?.pasien_nama ?? p.nama : p.nama === c?.pasien_nama ? "" : p.nama }));
                  }}
                  placeholder="— Pilih —"
                  invalid={ttdSendiriDitolak}
                  options={HUBUNGAN.map((h) => ({ value: h, label: h === "Diri sendiri" && perluWali ? "Diri sendiri (tidak diizinkan — pasien belum dewasa)" : h }))}
                />
              </Field>
              {c?.jenis !== "GENERAL" && c?.jenis !== "PENOLAKAN" && (
                <Field label="Keputusan">
                  <Select value={pt.keputusan} onChange={(e) => setPt((p) => ({ ...p, keputusan: e.target.value as "SETUJU" | "MENOLAK" }))} options={[{ value: "SETUJU", label: "Menyetujui" }, { value: "MENOLAK", label: "Menolak" }]} />
                </Field>
              )}
            </FormGrid>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={`Tanda tangan ${pt.hubungan === "Diri sendiri" ? "pasien" : "wali"}`} required>
                <SignaturePad value={ttd.pasien} onChange={(v) => setTtd((p) => ({ ...p, pasien: v }))} />
              </Field>
              {butuhDokter && (
                <Field label={`Tanda tangan dokter${c?.dokter_nama ? ` (${c.dokter_nama})` : ""}`} required>
                  <SignaturePad value={ttd.dokter} onChange={(v) => setTtd((p) => ({ ...p, dokter: v }))} />
                </Field>
              )}
              <div className="space-y-2">
                <Input value={pt.saksi1} maxLength={150} onChange={(e) => setPt((p) => ({ ...p, saksi1: e.target.value }))} placeholder={`Nama saksi 1 (keluarga)${butuhDokter ? "" : " — opsional"}`} aria-label="Nama saksi 1" />
                {pt.saksi1 && <SignaturePad value={ttd.saksi1} onChange={(v) => setTtd((p) => ({ ...p, saksi1: v }))} height={140} />}
              </div>
              <div className="space-y-2">
                <Input value={pt.saksi2} maxLength={150} onChange={(e) => setPt((p) => ({ ...p, saksi2: e.target.value }))} placeholder={`Nama saksi 2 (petugas)${butuhDokter ? "" : " — opsional"}`} aria-label="Nama saksi 2" />
                {pt.saksi2 && <SignaturePad value={ttd.saksi2} onChange={(v) => setTtd((p) => ({ ...p, saksi2: v }))} height={140} />}
              </div>
            </div>
            {butuhDokter && <p className="text-xs text-muted">Minimal satu saksi (keluarga atau petugas) wajib — nama & tanda tangan.</p>}
            <p className="text-xs text-subtle">Setelah disimpan, dokumen terkunci dan tercatat di jejak audit. {c ? JENIS_LABEL[c.jenis] : ""} dapat diverifikasi keasliannya melalui QR code pada cetakan.</p>
          </>
        )}
        {/* Pesan galat tepat di atas tombol aksi (footer) & digulir ke pandangan — di langkah 2 yang
            panjang, pesan di puncak dialog tidak terlihat saat menekan "Simpan & cetak". */}
        {error && <FormError>{error}</FormError>}
      </div>
    </Modal>
  );
}
