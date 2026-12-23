"use client";

/**
 * PRIVASI & DATA SAYA (portal pasien) — hak subjek data UU 27/2022 & PP 33/2026:
 *  - kontak Pejabat Pelindungan Data (DPO) & kebijakan privasi RS (GET /portal/pdp/publik, tanpa sesi)
 *  - ajukan permintaan: akses, salinan rekam medis, koreksi, penghapusan, keberatan, penarikan
 *    persetujuan, pembatasan (POST /portal/pdp/permintaan; maks. 5 permintaan terbuka)
 *  - pantau status & tenggat layanan (GET /portal/pdp/permintaan)
 * Pemohon selalu pasien pemilik sesi; salinan RM tetap diambil dengan identitas asli di loket RM.
 */
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Mail, MapPin, Phone, Send, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, type Tone } from "@/components/ui/badge";
import { Select, Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { portalApi, usePortalQuery } from "./portal-api";
import { PortalCard, PortalTitle } from "./portal-shell";
import { PemilihBahasa, usePortalI18n, type PortalI18n } from "./i18n";

export type PdpPublik = {
  nama_rs: string;
  dpo: { nama: string; jabatan: string; email: string; telepon: string; alamat: string };
  kebijakan_privasi: string;
  kebijakan_versi: string;
  sla_jam: Record<string, number>;
  jenis: Record<string, string>;
};
type PermintaanSaya = {
  id: number; no_tiket: string; jenis: string; sumber: string; status: string; uraian: string; diterima_at: string; tenggat_verifikasi_at: string;
  terverifikasi_at: string | null; tenggat_at: string | null; keputusan: string | null; hasil: string | null; dasar_penolakan: string | null; selesai_at: string | null;
  sla: { tahap: "VERIFIKASI" | "LAYANAN"; tenggat: string; sisa_menit: number; level: 0 | 1 | 2 } | null;
};

// Pasangan [Indonesia, Inggris].
const STATUS: Record<string, { label: [string, string]; tone: Tone }> = {
  BARU: { label: ["Menunggu verifikasi", "Awaiting verification"], tone: "info" }, DIVERIFIKASI: { label: ["Diverifikasi", "Verified"], tone: "primary" }, DIPROSES: { label: ["Diproses", "In progress"], tone: "warning" },
  MENUNGGU_PEMOHON: { label: ["Perlu kelengkapan dari Anda", "Waiting for information from you"], tone: "warning" }, SELESAI: { label: ["Selesai", "Completed"], tone: "success" }, DITOLAK: { label: ["Ditolak", "Rejected"], tone: "danger" }, DIBATALKAN: { label: ["Dibatalkan", "Cancelled"], tone: "neutral" },
};
const KEPUTUSAN: Record<string, [string, string]> = {
  DIPENUHI: ["Dipenuhi", "Fulfilled"],
  DIPENUHI_SEBAGIAN: ["Dipenuhi sebagian", "Partially fulfilled"],
  DITOLAK_RETENSI: ["Tidak dapat dihapus (masa simpan rekam medis)", "Cannot be erased (medical record retention period)"],
  DITOLAK_LAIN: ["Ditolak", "Rejected"],
};
/** Nama jenis permintaan dalam bahasa Inggris (label Indonesia dikirim server di `publik.jenis`). */
const JENIS_EN: Record<string, string> = {
  AKSES: "Access to personal data",
  SALINAN_RM: "Copy of medical record",
  KOREKSI: "Correction of data",
  PENGHAPUSAN: "Erasure of data",
  KEBERATAN: "Objection to processing",
  PENARIKAN_PERSETUJUAN: "Withdrawal of consent",
  PEMBATASAN: "Restriction of processing",
};
const PENJELASAN: Record<string, [string, string]> = {
  AKSES: ["Informasi data pribadi apa saja yang kami proses, untuk tujuan apa, dan dibagikan ke siapa.", "Information on which personal data we process, for what purposes, and with whom it is shared."],
  SALINAN_RM: ["Salinan dokumen rekam medis (mis. resume medis, hasil lab). Diambil di loket Rekam Medis dengan KTP asli.", "A copy of medical record documents (e.g. medical summary, lab results). Collected at the Medical Records desk with your original ID (KTP/passport)."],
  KOREKSI: ["Perbaikan data pribadi yang tidak akurat (mis. alamat, nama, tanggal lahir). Sebutkan data yang salah dan yang benar.", "Correction of inaccurate personal data (e.g. address, name, date of birth). State the incorrect and the correct data."],
  PENGHAPUSAN: ["Penghapusan data. Rekam medis wajib disimpan minimal 25 tahun (Permenkes 24/2022), sehingga yang dapat dihapus terbatas pada data non-rekam medis (preferensi kontak, sesi portal).", "Erasure of data. Medical records must be kept for at least 25 years (Ministry of Health Regulation 24/2022), so only non-medical-record data (contact preferences, portal sessions) can be erased."],
  KEBERATAN: ["Keberatan atas cara kami memproses data Anda.", "An objection to the way we process your data."],
  PENARIKAN_PERSETUJUAN: ["Menarik persetujuan yang pernah Anda berikan (mis. pesan pengingat WhatsApp/email).", "Withdrawing a consent you previously gave (e.g. WhatsApp/email reminder messages)."],
  PEMBATASAN: ["Meminta pemrosesan data tertentu ditunda/dibatasi.", "Requesting that certain processing be suspended/restricted."],
};
const namaJenis = (k: string, publik: PdpPublik | undefined, t: PortalI18n["t"]) => t(publik?.jenis[k] ?? k, JENIS_EN[k]);

export const usePdpPublik = () =>
  useQuery({ queryKey: ["portal", "pdp-publik"], queryFn: ({ signal }) => portalApi.get<PdpPublik>("/pdp/publik", signal), staleTime: 10 * 60_000 });

function teksTenggat(menit: number, t: PortalI18n["t"]) {
  const m = Math.abs(menit);
  const h = Math.floor(m / 1440);
  const j = Math.floor((m % 1440) / 60);
  const durasi = h ? t("{h} hari {j} jam", "{h} d {j} h", { h, j }) : j ? t("{j} jam", "{j} h", { j }) : t("{m} menit", "{m} min", { m: m % 60 });
  return menit < 0 ? t("lewat {d}", "{d} overdue", { d: durasi }) : t("{d} lagi", "{d} left", { d: durasi });
}

/** Kontak DPO + kebijakan privasi — dipakai halaman Privasi (bersesi) & halaman publik kebijakan privasi. */
export function KontakDpo({ data }: { data: PdpPublik }) {
  const { t } = usePortalI18n();
  const d = data.dpo;
  const ada = Boolean(d.nama || d.email || d.telepon);
  return (
    <PortalCard className="mb-4">
      <p className="mb-1 flex items-center gap-2 font-bold"><ShieldCheck className="size-4 text-primary-600" />{d.jabatan || t("Pejabat Pelindungan Data Pribadi", "Data Protection Officer")}</p>
      {ada ? (
        <ul className="mt-2 space-y-1.5 text-sm">
          {d.nama && <li className="font-semibold">{d.nama}</li>}
          {d.email && <li className="flex items-center gap-2"><Mail className="size-4 text-muted" /><a className="text-primary-600 underline" href={`mailto:${d.email}`}>{d.email}</a></li>}
          {d.telepon && <li className="flex items-center gap-2"><Phone className="size-4 text-muted" /><a className="text-primary-600 underline" href={`tel:${d.telepon.replace(/[^\d+]/g, "")}`}>{d.telepon}</a></li>}
          {d.alamat && <li className="flex items-start gap-2"><MapPin className="mt-0.5 size-4 shrink-0 text-muted" />{d.alamat}</li>}
        </ul>
      ) : (
        <p className="text-sm text-muted">{t("Hubungi bagian Rekam Medis {rs} untuk pertanyaan seputar data pribadi Anda.", "Contact the Medical Records department of {rs} for questions about your personal data.", { rs: data.nama_rs })}</p>
      )}
    </PortalCard>
  );
}

export function KebijakanPrivasi({ data }: { data: PdpPublik }) {
  const { t, bahasa } = usePortalI18n();
  if (!data.kebijakan_privasi) return null;
  return (
    <PortalCard className="mb-4">
      <p className="font-bold">{t("Kebijakan privasi", "Privacy policy")}</p>
      {bahasa === "en" && <p className="text-xs text-muted">The privacy policy below is published by the hospital in Indonesian.</p>}
      {data.kebijakan_versi && <p className="text-xs text-muted">{data.kebijakan_versi}</p>}
      <div className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">{data.kebijakan_privasi}</div>
    </PortalCard>
  );
}

function FormPermintaan({ publik, onDone }: { publik: PdpPublik; onDone: () => void }) {
  const { t, galat } = usePortalI18n();
  const qc = useQueryClient();
  const [jenis, setJenis] = useState("");
  const [uraian, setUraian] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const [kirim, setKirim] = useState(false);
  const ajukan = async () => {
    setErr({});
    setKirim(true);
    try {
      const r = await portalApi.post<{ no_tiket: string }>("/pdp/permintaan", { jenis: jenis || undefined, uraian });
      toast.success(t("Permintaan {no} terkirim", "Request {no} submitted", { no: r.no_tiket }));
      setJenis("");
      setUraian("");
      await qc.invalidateQueries({ queryKey: ["portal", "pdp-permintaan"] });
      onDone();
    } catch (e) {
      const f = (e as { fields?: Record<string, string> }).fields;
      if (f) setErr(f);
      toast.error(galat(e));
    } finally {
      setKirim(false);
    }
  };
  const jam = jenis ? publik.sla_jam[jenis] : null;
  return (
    <PortalCard className="mb-4">
      <p className="mb-3 font-bold">{t("Ajukan permintaan", "Submit a request")}</p>
      <div className="space-y-3">
        <Field label={t("Jenis permintaan", "Request type")} required error={err.jenis}>
          <Select value={jenis} placeholder={t("Pilih…", "Choose…")} onChange={(e) => setJenis(e.target.value)} options={Object.keys(publik.jenis).map((value) => ({ value, label: namaJenis(value, publik, t) }))} />
        </Field>
        {jenis && (
          <p className="text-xs text-muted">
            {PENJELASAN[jenis] ? t(PENJELASAN[jenis][0], PENJELASAN[jenis][1]) : ""}
            {jam ? ` ${t("Dilayani paling lambat {jam} jam setelah identitas Anda diverifikasi petugas.", "Handled within {jam} hours after staff verify your identity.", { jam })}` : ""}
          </p>
        )}
        <Field label={t("Jelaskan permintaan Anda", "Describe your request")} required error={err.uraian}>
          <Textarea rows={4} maxLength={2000} value={uraian} onChange={(e) => setUraian(e.target.value)} placeholder={t("mis. salinan resume medis rawat inap bulan Oktober 2026 untuk klaim asuransi", "e.g. a copy of the inpatient medical summary from October 2026 for an insurance claim")} />
        </Field>
        <Button className="w-full" size="lg" icon={<Send />} loading={kirim} disabled={!jenis || uraian.trim().length < 3} onClick={ajukan}>{t("Kirim permintaan", "Submit request")}</Button>
      </div>
    </PortalCard>
  );
}

export function PortalPrivasi() {
  const { t, tanggalJam, galat } = usePortalI18n();
  const publik = usePdpPublik();
  const daftar = usePortalQuery<PermintaanSaya[]>(["pdp-permintaan"], "/pdp/permintaan", { refetchInterval: 60_000 });
  const [form, setForm] = useState(false);
  const terbuka = (daftar.data ?? []).filter((p) => !["SELESAI", "DITOLAK", "DIBATALKAN"].includes(p.status)).length;

  return (
    <>
      <PortalTitle title={t("Privasi & Data Saya", "Privacy & My Data")} back="/portal/akun" description={t("Hak Anda atas data pribadi menurut UU 27/2022 tentang Pelindungan Data Pribadi.", "Your rights over your personal data under Law 27/2022 on Personal Data Protection.")} />
      {publik.isLoading ? <Spinner className="py-10" /> : publik.error ? <Alert tone="danger" className="mb-4">{galat(publik.error)}</Alert> : publik.data ? <KontakDpo data={publik.data} /> : null}

      <div className="mb-3 flex items-center justify-between">
        <p className="font-bold">{t("Permintaan saya", "My requests")}</p>
        {!form && publik.data && <Button size="sm" disabled={terbuka >= 5} onClick={() => setForm(true)}>{t("Ajukan permintaan", "Submit a request")}</Button>}
      </div>
      {terbuka >= 5 && <Alert tone="warning" className="mb-3">{t("Anda memiliki 5 permintaan yang masih diproses. Tunggu hingga selesai sebelum mengajukan lagi.", "You have 5 requests in progress. Please wait until they are completed before submitting another.")}</Alert>}
      {form && publik.data && <FormPermintaan publik={publik.data} onDone={() => setForm(false)} />}

      {daftar.isLoading ? (
        <Spinner className="py-8" />
      ) : daftar.error ? (
        <Alert tone="danger">{galat(daftar.error)}</Alert>
      ) : !daftar.data?.length ? (
        <EmptyState icon={<ShieldCheck />} title={t("Belum ada permintaan", "No requests yet")} description={t("Anda dapat meminta akses, salinan rekam medis, atau koreksi data pribadi Anda.", "You can request access to, a copy of your medical record, or correction of your personal data.")} />
      ) : (
        <ul className="mb-4 space-y-3">
          {daftar.data.map((p) => {
            const s = STATUS[p.status] ?? { label: [p.status, p.status] as [string, string], tone: "neutral" as Tone };
            return (
              <li key={p.id}>
                <PortalCard>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold">{namaJenis(p.jenis, publik.data, t)}</p>
                      <p className="tabular text-xs text-muted">{p.no_tiket} · {tanggalJam(p.diterima_at)}</p>
                    </div>
                    <Badge tone={s.tone}>{t(s.label[0], s.label[1])}</Badge>
                  </div>
                  <p className="mt-2 line-clamp-3 text-sm text-muted">{p.uraian}</p>
                  {p.sla && (
                    <p className="mt-2 text-xs text-muted">
                      {p.sla.tahap === "VERIFIKASI" ? t("Menunggu verifikasi identitas", "Awaiting identity verification") : t("Target selesai", "Target completion")}: {tanggalJam(p.sla.tenggat)} ({teksTenggat(p.sla.sisa_menit, t)})
                    </p>
                  )}
                  {p.status === "BARU" && p.jenis === "SALINAN_RM" && <p className="mt-2 text-xs text-muted">{t("Bawa KTP asli ke loket Rekam Medis untuk verifikasi & pengambilan salinan.", "Bring your original ID (KTP/passport) to the Medical Records desk for verification & collection of the copy.")}</p>}
                  {p.selesai_at && (
                    <div className="mt-2 rounded-xl bg-surface-2 p-3 text-sm">
                      {p.keputusan && <p className="font-semibold">{KEPUTUSAN[p.keputusan] ? t(KEPUTUSAN[p.keputusan][0], KEPUTUSAN[p.keputusan][1]) : p.keputusan}</p>}
                      {p.hasil && <p className="whitespace-pre-wrap">{p.hasil}</p>}
                      {p.dasar_penolakan && <p className="mt-1 text-xs text-muted">{t("Dasar:", "Basis:")} {p.dasar_penolakan}</p>}
                    </div>
                  )}
                </PortalCard>
              </li>
            );
          })}
        </ul>
      )}

      {publik.data && <KebijakanPrivasi data={publik.data} />}
    </>
  );
}

/** Halaman publik (tanpa masuk) — kebijakan privasi & kontak DPO. */
export function PortalKebijakanPublik() {
  const { t, galat } = usePortalI18n();
  const { data, isLoading, error } = usePdpPublik();
  return (
    <div className="min-h-dvh bg-surface-2/60">
      <main className="mx-auto max-w-3xl px-4 py-8">
        <div className="mb-2 flex justify-end"><PemilihBahasa /></div>
        <PortalTitle title={t("Kebijakan Privasi", "Privacy Policy")} back="/portal" description={data?.nama_rs} />
        {isLoading ? (
          <Spinner className="py-10" />
        ) : error ? (
          <Alert tone="danger">{galat(error)}</Alert>
        ) : data ? (
          <>
            <KontakDpo data={data} />
            {data.kebijakan_privasi ? <KebijakanPrivasi data={data} /> : <PortalCard className="mb-4"><p className="text-sm text-muted">{t("Kebijakan privasi belum dipublikasikan. Hubungi kontak di atas untuk informasi.", "The privacy policy has not been published yet. Please use the contact above for information.")}</p></PortalCard>}
            <PortalCard>
              <p className="font-bold">{t("Hak Anda sebagai subjek data", "Your rights as a data subject")}</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                {Object.keys(data.jenis).map((k) => (
                  <li key={k}>
                    {namaJenis(k, data, t)}
                    {data.sla_jam[k] ? ` — ${t("dilayani ≤ {jam} jam setelah verifikasi", "handled ≤ {jam} hours after verification", { jam: data.sla_jam[k] })}` : ""}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm">
                {t("Ajukan permintaan setelah", "Submit a request after")} <Link href="/portal" className="font-semibold text-primary-600 underline">{t("masuk ke portal", "signing in to the portal")}</Link>{" "}
                {t("(menu Akun → Privasi & Data Saya) atau langsung di loket Rekam Medis.", "(Account → Privacy & My Data) or directly at the Medical Records desk.")}
              </p>
            </PortalCard>
          </>
        ) : null}
      </main>
    </div>
  );
}
