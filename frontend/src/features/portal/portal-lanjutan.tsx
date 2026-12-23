"use client";

/**
 * PORTAL PASIEN LANJUTAN (N3-07): resep ulang obat kronis, pengingat minum obat, edukasi kesehatan,
 * pengaduan online bertiket, dan akses keluarga/wali (persetujuan pasien, hak terbatas, beraudit).
 * Semua data mengikuti sesi portal (pasien sendiri atau pasien yang mengizinkan Anda sebagai keluarga).
 */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BookOpen, CheckCircle2, MessageSquareWarning, Pill, Plus, Repeat, Trash2, Users, Video } from "lucide-react";
import { hariIni } from "@/lib/standar";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Badge, type Tone } from "@/components/ui/badge";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { portalApi, usePortalQuery, type HakKeluarga } from "./portal-api";
import { PortalCard, PortalTitle, usePortalProfil } from "./portal-shell";
import { usePortalI18n } from "./i18n";

function Galat({ error }: { error: unknown }) {
  const { galat } = usePortalI18n();
  return <Alert tone="danger">{galat(error)}</Alert>;
}
/** Label hak akses keluarga dalam bahasa Inggris (label Indonesia dikirim server di `hak_tersedia`). */
const HAK_EN: Record<HakKeluarga, string> = {
  ANTREAN: "View queue",
  BOOKING: "Book clinic appointments",
  HASIL: "View test results",
  TAGIHAN: "View bills",
  SURAT: "View medical letters",
  RIWAYAT: "View visit history",
  RESEP_ULANG: "Request repeat prescriptions",
  PENGINGAT: "Manage medication reminders",
  KOMPLAIN: "Submit complaints",
};

// =============================================================================
// RESEP ULANG
// =============================================================================
type ObatKronis = { resep_id: number; no_resep: string; waktu_serah: string; dokter_nama: string | null; unit_nama: string | null; items: { item_id: number; barang_nama: string; kekuatan: string | null; satuan: string; qty: number; signa: string }[] };
type PermintaanRu = { id: number; no_permintaan: string; status: string; catatan_pasien: string | null; catatan_keputusan: string | null; diputuskan_at: string | null; tanggal_ambil: string | null; created_at: string; resep_asal_no: string; resep_baru_no: string | null; dokter_nama: string | null; items: { barang_nama: string; kekuatan: string | null; satuan: string; qty: number; signa: string }[] };
const STATUS_RU: Record<string, { label: [string, string]; tone: Tone }> = {
  DIAJUKAN: { label: ["Menunggu keputusan", "Awaiting decision"], tone: "warning" },
  DISETUJUI: { label: ["Disetujui", "Approved"], tone: "success" },
  DITOLAK: { label: ["Tidak disetujui", "Not approved"], tone: "danger" },
  SELESAI: { label: ["Resep sudah ditulis", "Prescription written"], tone: "primary" },
  DIBATALKAN: { label: ["Dibatalkan", "Cancelled"], tone: "neutral" },
};

export function PortalResepUlang() {
  const { t, tanggal, tanggalJam, toastGagal } = usePortalI18n();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const obat = usePortalQuery<ObatKronis[]>(["resep-ulang", "obat"], "/resep-ulang/obat");
  const daftar = usePortalQuery<PermintaanRu[]>(["resep-ulang"], "/resep-ulang");
  const [pilihResep, setPilihResep] = useState<number | null>(null);
  const [pilihItem, setPilihItem] = useState<number[]>([]);
  const [catatan, setCatatan] = useState("");
  const [busy, setBusy] = useState(false);
  const aktif = (daftar.data ?? []).some((d) => d.status === "DIAJUKAN" || d.status === "DISETUJUI");

  const ajukan = async () => {
    if (!pilihResep || !pilihItem.length) return;
    setBusy(true);
    try {
      const r = await portalApi.post<{ no_permintaan: string }>("/resep-ulang", { resep_id: pilihResep, item_ids: pilihItem, catatan: catatan.trim() || null });
      toast.success(t("Permintaan {no} terkirim. Anda akan diberi tahu keputusannya.", "Request {no} submitted. You will be notified of the decision.", { no: r.no_permintaan }));
      setPilihResep(null);
      setPilihItem([]);
      setCatatan("");
      qc.invalidateQueries({ queryKey: ["portal", "resep-ulang"] });
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };
  const batal = async (p: PermintaanRu) => {
    if (!(await confirm({ title: t("Batalkan permintaan {no}?", "Cancel request {no}?", { no: p.no_permintaan }), tone: "danger", confirmText: t("Batalkan", "Cancel request"), cancelText: t("Kembali", "Back") }))) return;
    try {
      await portalApi.post(`/resep-ulang/${p.id}/batal`);
      qc.invalidateQueries({ queryKey: ["portal", "resep-ulang"] });
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <>
      <PortalTitle title={t("Resep Ulang Obat Kronis", "Repeat Prescription for Chronic Medication")} description={t("Ajukan permintaan resep ulang obat rutin. Dokter/apoteker akan meninjau; resep tetap ditulis dokter.", "Request a repeat prescription for your regular medication. A doctor/pharmacist will review it; the prescription is still written by a doctor.")} back="/portal/beranda" />
      {daftar.error ? <Galat error={daftar.error} /> : null}
      {(daftar.data?.length ?? 0) > 0 && (
        <div className="mb-6 space-y-3">
          {daftar.data!.map((p) => (
            <PortalCard key={p.id}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="tabular font-bold">{p.no_permintaan}</p>
                  <p className="text-xs text-muted">{tanggalJam(p.created_at)} · {t("dari resep", "from prescription")} {p.resep_asal_no}</p>
                </div>
                <Badge tone={STATUS_RU[p.status]?.tone ?? "neutral"}>{STATUS_RU[p.status] ? t(STATUS_RU[p.status].label[0], STATUS_RU[p.status].label[1]) : p.status}</Badge>
              </div>
              <ul className="mt-2 text-sm">
                {p.items.map((i, n) => <li key={n}>• {i.barang_nama}{i.kekuatan ? ` ${i.kekuatan}` : ""} — {i.qty} {i.satuan} ({i.signa})</li>)}
              </ul>
              {p.catatan_keputusan && <p className="mt-2 text-sm"><b>{t("Catatan:", "Notes:")}</b> {p.catatan_keputusan}</p>}
              {p.tanggal_ambil && <p className="text-sm"><b>{t("Datang/ambil:", "Visit/pick-up:")}</b> {tanggal(p.tanggal_ambil)}</p>}
              {p.status === "DIAJUKAN" && <Button size="sm" variant="danger-ghost" className="mt-2" onClick={() => batal(p)}>{t("Batalkan", "Cancel")}</Button>}
            </PortalCard>
          ))}
        </div>
      )}

      <h2 className="mb-3 text-base font-bold">{t("Ajukan permintaan baru", "Submit a new request")}</h2>
      {aktif ? (
        <Alert tone="info">{t("Masih ada permintaan yang sedang diproses. Permintaan baru dapat diajukan setelah itu selesai.", "A request is still in progress. A new request can be submitted once it is completed.")}</Alert>
      ) : obat.isLoading ? (
        <Skeleton className="h-32 rounded-2xl" />
      ) : obat.error ? (
        <Galat error={obat.error} />
      ) : !obat.data?.length ? (
        <EmptyState icon={<Repeat />} title={t("Belum ada obat kronis", "No chronic medication yet")} description={t("Obat rutin (mis. hipertensi, diabetes) dari resep yang diserahkan 120 hari terakhir akan muncul di sini.", "Regular medication (e.g. for hypertension, diabetes) dispensed in the last 120 days will appear here.")} />
      ) : (
        <div className="space-y-3">
          {obat.data.map((g) => (
            <PortalCard key={g.resep_id} className={cn(pilihResep === g.resep_id && "border-primary-400 ring-2 ring-primary-600/15")}>
              <button type="button" className="w-full text-left" onClick={() => { setPilihResep(g.resep_id); setPilihItem(g.items.map((i) => i.item_id)); }}>
                <p className="font-bold">{t("Resep", "Prescription")} {g.no_resep}</p>
                <p className="text-xs text-muted">{tanggal(g.waktu_serah)} · {g.dokter_nama ?? "-"} · {g.unit_nama ?? "-"}</p>
              </button>
              {pilihResep === g.resep_id && (
                <div className="mt-3 space-y-2">
                  {g.items.map((i) => (
                    <Checkbox
                      key={i.item_id}
                      label={`${i.barang_nama}${i.kekuatan ? ` ${i.kekuatan}` : ""} — ${i.qty} ${i.satuan} (${i.signa})`}
                      checked={pilihItem.includes(i.item_id)}
                      onChange={(e) => setPilihItem((x) => (e.target.checked ? [...x, i.item_id] : x.filter((y) => y !== i.item_id)))}
                    />
                  ))}
                  <Field label={t("Catatan untuk dokter (opsional)", "Notes for the doctor (optional)")}>
                    <Textarea rows={2} value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={500} placeholder={t("mis. obat tinggal 5 hari, keluhan saat ini", "e.g. 5 days of medication left, current complaints")} />
                  </Field>
                  <Button className="w-full" icon={<Repeat />} loading={busy} disabled={!pilihItem.length} onClick={ajukan}>{t("Ajukan resep ulang", "Request repeat prescription")}</Button>
                </div>
              )}
            </PortalCard>
          ))}
        </div>
      )}
    </>
  );
}

// =============================================================================
// PENGINGAT MINUM OBAT
// =============================================================================
type Pengingat = { id: number; nama_obat: string; dosis: string | null; jam: string[]; mulai: string; sampai: string | null; aktif: number; dibuat_oleh_nama: string; oleh_saya: boolean };

export function PortalPengingat() {
  const { t, tanggal, toastGagal } = usePortalI18n();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data, isLoading, error } = usePortalQuery<{ pengingat: Pengingat[]; izin: { wa: boolean; email: boolean } }>(["pengingat"], "/pengingat");
  const saran = usePortalQuery<{ barang_id: number; nama_obat: string; signa: string }[]>(["pengingat", "obat"], "/pengingat/obat-aktif");
  const kosong = { nama_obat: "", barang_id: null as number | null, dosis: "", jam: ["07:00"], mulai: hariIni(), sampai: "" };
  const [f, setF] = useState(kosong);
  const [buka, setBuka] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const segarkan = () => qc.invalidateQueries({ queryKey: ["portal", "pengingat"] });

  const simpan = async () => {
    setBusy(true);
    setErrors({});
    try {
      await portalApi.post("/pengingat", { ...f, sampai: f.sampai || null, dosis: f.dosis || null, jam: f.jam.filter(Boolean) });
      toast.success(t("Pengingat dibuat", "Reminder created"));
      setF(kosong);
      setBuka(false);
      segarkan();
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    } finally {
      setBusy(false);
    }
  };
  const ubahAktif = async (p: Pengingat, aktif: boolean) => {
    try {
      await portalApi.patch(`/pengingat/${p.id}`, { aktif });
      segarkan();
    } catch (e) {
      toastGagal(e);
    }
  };
  const hapus = async (p: Pengingat) => {
    if (!(await confirm({ title: t("Hapus pengingat {obat}?", "Delete the reminder for {obat}?", { obat: p.nama_obat }), tone: "danger", confirmText: t("Hapus", "Delete"), cancelText: t("Batal", "Cancel") }))) return;
    try {
      await portalApi.delete(`/pengingat/${p.id}`);
      segarkan();
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <>
      <PortalTitle title={t("Pengingat Minum Obat", "Medication Reminders")} description={t("Pesan pengingat dikirim ke WhatsApp/email Anda sesuai jam yang diatur.", "Reminder messages (in Indonesian) are sent to your WhatsApp/email at the times you set.")} back="/portal/beranda" />
      {data && !data.izin.wa && !data.izin.email && (
        <Alert tone="warning" className="mb-4">
          {t("Pemberitahuan WhatsApp/email Anda belum aktif — pengingat tidak akan terkirim. Aktifkan di menu", "Your WhatsApp/email notifications are not active — reminders will not be sent. Turn them on in")}{" "}
          <Link href="/portal/akun" className="font-semibold underline">{t("Akun", "Account")}</Link>.
        </Alert>
      )}
      {isLoading ? (
        <Skeleton className="h-32 rounded-2xl" />
      ) : error ? (
        <Galat error={error} />
      ) : (
        <div className="space-y-3">
          {!data?.pengingat.length && <EmptyState icon={<Pill />} title={t("Belum ada pengingat", "No reminders yet")} />}
          {data?.pengingat.map((p) => (
            <PortalCard key={p.id}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-bold">{p.nama_obat}</p>
                  {p.dosis && <p className="text-sm text-muted">{p.dosis}</p>}
                  <p className="tabular mt-1 text-sm font-semibold text-primary-600">{p.jam.join(" · ")}</p>
                  <p className="text-xs text-subtle">
                    {tanggal(p.mulai)}
                    {p.sampai ? ` ${t("s.d.", "to")} ${tanggal(p.sampai)}` : ` · ${t("tanpa batas", "no end date")}`}
                    {!p.oleh_saya ? ` · ${t("diatur", "set by")} ${p.dibuat_oleh_nama}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  <Switch checked={Boolean(p.aktif)} onChange={(v) => ubahAktif(p, v)} label={t("Aktif", "Active")} />
                  <Button size="icon-sm" variant="danger-ghost" aria-label={t("Hapus pengingat", "Delete reminder")} onClick={() => hapus(p)}><Trash2 /></Button>
                </div>
              </div>
            </PortalCard>
          ))}
          {!buka ? (
            <Button variant="outline" className="w-full" icon={<Plus />} onClick={() => setBuka(true)}>{t("Tambah pengingat", "Add reminder")}</Button>
          ) : (
            <PortalCard className="space-y-3">
              {(saran.data?.length ?? 0) > 0 && (
                <Field label={t("Pilih dari obat yang diresepkan (opsional)", "Choose from prescribed medication (optional)")}>
                  <Select
                    value={f.barang_id ? String(f.barang_id) : ""}
                    onChange={(e) => {
                      const o = saran.data!.find((x) => String(x.barang_id) === e.target.value);
                      setF({ ...f, barang_id: o?.barang_id ?? null, nama_obat: o?.nama_obat ?? f.nama_obat, dosis: o?.signa ?? f.dosis });
                    }}
                    options={[{ value: "", label: t("— ketik manual —", "— type manually —") }, ...saran.data!.map((o) => ({ value: String(o.barang_id), label: o.nama_obat }))]}
                  />
                </Field>
              )}
              <Field label={t("Nama obat", "Medication name")} required error={errors.nama_obat}><Input value={f.nama_obat} onChange={(e) => setF({ ...f, nama_obat: e.target.value })} maxLength={150} /></Field>
              <Field label={t("Dosis / aturan", "Dose / instructions")} error={errors.dosis}><Input value={f.dosis} onChange={(e) => setF({ ...f, dosis: e.target.value })} maxLength={100} placeholder={t("mis. 1 tablet sesudah makan", "e.g. 1 tablet after meals")} /></Field>
              <Field label={t("Jam minum (maks 6)", "Times to take (max 6)")} required error={errors.jam ?? errors["jam.0"]}>
                <div className="space-y-2">
                  {f.jam.map((j, n) => (
                    <div key={n} className="flex gap-2">
                      <Input type="time" value={j} onChange={(e) => setF({ ...f, jam: f.jam.map((x, k) => (k === n ? e.target.value : x)) })} />
                      {f.jam.length > 1 && <Button size="icon" variant="ghost" aria-label={t("Hapus jam", "Remove time")} onClick={() => setF({ ...f, jam: f.jam.filter((_, k) => k !== n) })}><Trash2 /></Button>}
                    </div>
                  ))}
                  {f.jam.length < 6 && <Button size="sm" variant="ghost" icon={<Plus />} onClick={() => setF({ ...f, jam: [...f.jam, "12:00"] })}>{t("Tambah jam", "Add time")}</Button>}
                </div>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t("Mulai", "Start")} required error={errors.mulai}><Input type="date" min={hariIni()} value={f.mulai} onChange={(e) => setF({ ...f, mulai: e.target.value })} /></Field>
                <Field label={t("Sampai (opsional)", "Until (optional)")} error={errors.sampai}><Input type="date" min={f.mulai} value={f.sampai} onChange={(e) => setF({ ...f, sampai: e.target.value })} /></Field>
              </div>
              <div className="flex gap-2">
                <Button variant="ghost" className="flex-1" onClick={() => { setBuka(false); setErrors({}); }}>{t("Batal", "Cancel")}</Button>
                <Button className="flex-1" loading={busy} disabled={!f.nama_obat.trim()} onClick={simpan}>{t("Simpan", "Save")}</Button>
              </div>
            </PortalCard>
          )}
        </div>
      )}
    </>
  );
}

// =============================================================================
// EDUKASI
// =============================================================================
type Materi = { id: number; judul: string; kategori: string; ringkasan: string | null; url_video: string | null; updated_at: string };

export function PortalEdukasi() {
  const { t, bahasa } = usePortalI18n();
  const [kategori, setKategori] = useState("");
  const { data, isLoading, error } = usePortalQuery<{ materi: Materi[]; kategori: { kategori: string; n: number }[] }>(["edukasi", kategori], `/edukasi${kategori ? `?kategori=${encodeURIComponent(kategori)}` : ""}`);
  return (
    <>
      <PortalTitle title={t("Edukasi Kesehatan", "Health Education")} description={t("Materi dari tim promosi kesehatan rumah sakit.", "Materials from the hospital's health promotion team.")} back="/portal/beranda" />
      {bahasa === "en" && <p className="mb-4 text-xs text-muted">Education materials are published in Indonesian.</p>}
      {(data?.kategori.length ?? 0) > 1 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {[{ kategori: "", n: 0 }, ...data!.kategori].map((k) => (
            <button key={k.kategori || "semua"} type="button" onClick={() => setKategori(k.kategori)} className={cn("rounded-full border px-3 py-1 text-xs font-semibold", kategori === k.kategori ? "border-primary-600 bg-primary-soft text-primary-700" : "border-border")}>
              {k.kategori || t("Semua", "All")}
            </button>
          ))}
        </div>
      )}
      {isLoading ? (
        <Skeleton className="h-32 rounded-2xl" />
      ) : error ? (
        <Galat error={error} />
      ) : !data?.materi.length ? (
        <EmptyState icon={<BookOpen />} title={t("Belum ada materi edukasi", "No education materials yet")} />
      ) : (
        <div className="space-y-3">
          {data.materi.map((m) => (
            <PortalCard key={m.id} href={`/portal/edukasi/${m.id}`}>
              <div className="flex items-start gap-3">
                <BookOpen className="mt-0.5 size-5 shrink-0 text-info" />
                <div className="min-w-0">
                  <p className="font-bold">{m.judul}</p>
                  <p className="text-xs text-muted">{m.kategori}{m.url_video ? ` · ${t("ada video", "includes video")}` : ""}</p>
                  {m.ringkasan && <p className="mt-1 line-clamp-2 text-sm text-muted">{m.ringkasan}</p>}
                </div>
              </div>
            </PortalCard>
          ))}
        </div>
      )}
    </>
  );
}

export function PortalEdukasiDetail({ id }: { id: number }) {
  const { t, tanggal } = usePortalI18n();
  const { data, isLoading, error } = usePortalQuery<Materi & { isi: string; sumber: string | null }>(["edukasi", "detail", id], `/edukasi/${id}`);
  return (
    <>
      <PortalTitle title={data?.judul ?? t("Edukasi", "Education")} description={data ? `${data.kategori} · ${t("diperbarui", "updated")} ${tanggal(data.updated_at)}` : undefined} back="/portal/edukasi" />
      {isLoading ? (
        <Skeleton className="h-48 rounded-2xl" />
      ) : error || !data ? (
        <Galat error={error} />
      ) : (
        <PortalCard>
          {data.ringkasan && <p className="mb-3 font-semibold">{data.ringkasan}</p>}
          {/* Isi berupa teks biasa (tidak dirender sebagai HTML) — aman dari XSS. */}
          <div className="space-y-3 text-[15px] leading-relaxed">
            {data.isi.split(/\n{2,}/).map((para, n) => <p key={n} className="whitespace-pre-line">{para}</p>)}
          </div>
          {data.url_video && /^https:\/\//.test(data.url_video) && (
            <a href={data.url_video} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex items-center gap-2 font-semibold text-primary-600 underline">
              <Video className="size-4" /> {t("Tonton video edukasi", "Watch the education video")}
            </a>
          )}
          {data.sumber && <p className="mt-4 text-xs text-subtle">{t("Sumber:", "Source:")} {data.sumber}</p>}
        </PortalCard>
      )}
    </>
  );
}

// =============================================================================
// PENGADUAN ONLINE BERTIKET
// =============================================================================
type Komplain = { id: number; no_komplain: string; diterima_at: string; kategori: string; status: "BARU" | "DIPROSES" | "SELESAI"; deskripsi: string; unit_nama: string | null; tanggapan: string | null; ditanggapi_at: string | null; selesai_at: string | null };
const KATEGORI: Record<string, [string, string]> = {
  PELAYANAN_MEDIS: ["Pelayanan medis", "Medical care"],
  KEPERAWATAN: ["Keperawatan", "Nursing"],
  ADMINISTRASI: ["Administrasi / pendaftaran", "Administration / registration"],
  BIAYA: ["Biaya / tagihan", "Costs / billing"],
  FASILITAS: ["Fasilitas / kebersihan", "Facilities / cleanliness"],
  PERILAKU_PETUGAS: ["Sikap petugas", "Staff attitude"],
  LAINNYA: ["Lainnya", "Other"],
};
const STATUS_K: Record<Komplain["status"], { label: [string, string]; tone: Tone }> = {
  BARU: { label: ["Diterima", "Received"], tone: "warning" },
  DIPROSES: { label: ["Ditanggapi", "Responded"], tone: "info" },
  SELESAI: { label: ["Selesai", "Resolved"], tone: "success" },
};

export function PortalKomplain() {
  const { t, tanggalJam, toastGagal } = usePortalI18n();
  const qc = useQueryClient();
  const { data, isLoading, error } = usePortalQuery<Komplain[]>(["komplain"], "/komplain");
  const unit = usePortalQuery<{ id: number; nama: string }[]>(["komplain", "unit"], "/komplain/unit");
  const [f, setF] = useState({ kategori: "", unit_id: "", deskripsi: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const kirim = async () => {
    setBusy(true);
    setErrors({});
    try {
      const r = await portalApi.post<{ no_komplain: string }>("/komplain", { kategori: f.kategori, unit_id: f.unit_id ? Number(f.unit_id) : null, deskripsi: f.deskripsi.trim() });
      toast.success(t("Pengaduan tercatat — nomor tiket {no}", "Complaint recorded — ticket number {no}", { no: r.no_komplain }));
      setF({ kategori: "", unit_id: "", deskripsi: "" });
      qc.invalidateQueries({ queryKey: ["portal", "komplain"] });
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PortalTitle title={t("Pengaduan", "Complaints")} description={t("Sampaikan keluhan; Anda mendapat nomor tiket & tanggapan dari petugas pengaduan.", "Submit a complaint; you will receive a ticket number & a response from the complaints officer.")} back="/portal/beranda" />
      <PortalCard className="mb-6 space-y-3">
        <Field label={t("Kategori", "Category")} required error={errors.kategori}>
          <Select value={f.kategori} onChange={(e) => setF({ ...f, kategori: e.target.value })} placeholder={t("Pilih kategori", "Choose a category")} options={Object.entries(KATEGORI).map(([value, label]) => ({ value, label: t(label[0], label[1]) }))} />
        </Field>
        <Field label={t("Unit layanan (opsional)", "Service unit (optional)")} error={errors.unit_id}>
          <Select value={f.unit_id} onChange={(e) => setF({ ...f, unit_id: e.target.value })} options={[{ value: "", label: t("— tidak tahu / umum —", "— not sure / general —") }, ...(unit.data ?? []).map((u) => ({ value: String(u.id), label: u.nama }))]} />
        </Field>
        <Field
          label={t("Isi pengaduan", "Complaint details")}
          required
          error={errors.deskripsi}
          hint={t("{n}/3000 — minimal 20 karakter. Jangan tuliskan kata sandi/kode OTP.", "{n}/3000 — at least 20 characters. Do not write passwords/OTP codes.", { n: f.deskripsi.trim().length })}
        >
          <Textarea rows={5} value={f.deskripsi} onChange={(e) => setF({ ...f, deskripsi: e.target.value })} maxLength={3000} />
        </Field>
        <Button className="w-full" icon={<MessageSquareWarning />} loading={busy} disabled={!f.kategori || f.deskripsi.trim().length < 20} onClick={kirim}>{t("Kirim pengaduan", "Submit complaint")}</Button>
      </PortalCard>
      <h2 className="mb-3 text-base font-bold">{t("Riwayat pengaduan", "Complaint history")}</h2>
      {isLoading ? (
        <Skeleton className="h-24 rounded-2xl" />
      ) : error ? (
        <Galat error={error} />
      ) : !data?.length ? (
        <EmptyState icon={<MessageSquareWarning />} title={t("Belum ada pengaduan", "No complaints yet")} />
      ) : (
        <div className="space-y-3">
          {data.map((k) => (
            <PortalCard key={k.id}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="tabular font-bold">{k.no_komplain}</p>
                  <p className="text-xs text-muted">{tanggalJam(k.diterima_at)} · {KATEGORI[k.kategori] ? t(KATEGORI[k.kategori][0], KATEGORI[k.kategori][1]) : k.kategori}{k.unit_nama ? ` · ${k.unit_nama}` : ""}</p>
                </div>
                <Badge tone={STATUS_K[k.status].tone}>{t(STATUS_K[k.status].label[0], STATUS_K[k.status].label[1])}</Badge>
              </div>
              <p className="mt-2 line-clamp-3 text-sm">{k.deskripsi}</p>
              {k.tanggapan && (
                <div className="mt-3 rounded-xl bg-surface-2 p-3 text-sm">
                  <p className="mb-1 text-xs font-semibold text-muted">{t("Tanggapan rumah sakit", "Hospital response")} · {tanggalJam(k.ditanggapi_at)}</p>
                  <p className="whitespace-pre-line">{k.tanggapan}</p>
                </div>
              )}
            </PortalCard>
          ))}
        </div>
      )}
    </>
  );
}

// =============================================================================
// AKSES KELUARGA
// =============================================================================
type AksesDiberikan = { id: number; hubungan: string; hak: HakKeluarga[]; status: "MENUNGGU" | "AKTIF" | "DITOLAK" | "DICABUT"; berlaku_sampai: string | null; keluarga_nama: string; keluarga_no_rm: string | null; dibuat_oleh: string; kedaluwarsa: boolean; created_at: string };
type AksesDiterima = { id: number; hubungan: string; hak: HakKeluarga[]; status: "MENUNGGU" | "AKTIF"; berlaku_sampai: string | null; pasien_nama: string; pasien_no_rm: string | null; kedaluwarsa: boolean };
const HUBUNGAN: Record<string, [string, string]> = {
  ORANG_TUA: ["Orang tua", "Parent"],
  ANAK: ["Anak", "Child"],
  SUAMI_ISTRI: ["Suami/istri", "Spouse"],
  SAUDARA: ["Saudara", "Sibling"],
  WALI_HUKUM: ["Wali sah", "Legal guardian"],
  LAINNYA: ["Lainnya", "Other"],
};
const STATUS_A: Record<string, { label: [string, string]; tone: Tone }> = {
  MENUNGGU: { label: ["Menunggu diterima", "Awaiting acceptance"], tone: "warning" },
  AKTIF: { label: ["Aktif", "Active"], tone: "success" },
  DITOLAK: { label: ["Ditolak", "Declined"], tone: "neutral" },
  DICABUT: { label: ["Dicabut", "Revoked"], tone: "neutral" },
};

export function PortalKeluarga() {
  const { t, tanggal, toastGagal } = usePortalI18n();
  const qc = useQueryClient();
  const router = useRouter();
  const confirm = useConfirm();
  const { data: me } = usePortalProfil();
  const { data, isLoading, error } = usePortalQuery<{ diberikan: AksesDiberikan[]; diterima: AksesDiterima[]; hak_tersedia: Record<HakKeluarga, string> }>(["keluarga"], "/keluarga", { enabled: Boolean(me) && !me?.konteks });
  const [f, setF] = useState({ no_rm_keluarga: "", tanggal_lahir_keluarga: "", hubungan: "", hak: ["ANTREAN", "BOOKING"] as HakKeluarga[], berlaku_sampai: "", setuju: false });
  const [buka, setBuka] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const segarkan = () => qc.invalidateQueries({ queryKey: ["portal", "keluarga"] });

  const hubungan = (k: string) => (HUBUNGAN[k] ? t(HUBUNGAN[k][0], HUBUNGAN[k][1]) : k);
  const status = (k: string) => (STATUS_A[k] ? t(STATUS_A[k].label[0], STATUS_A[k].label[1]) : k);
  const namaHak = (h: HakKeluarga) => t(data?.hak_tersedia[h] ?? h, HAK_EN[h]);

  if (me?.konteks) return <Alert tone="info">{t("Pengaturan akses keluarga hanya dari akun Anda sendiri. Pilih “Akun saya” di bagian atas layar.", "Family access can only be managed from your own account. Choose “My account” at the top of the screen.")}</Alert>;

  const aksi = async (path: string, body: unknown, pesan: string) => {
    setBusy(true);
    try {
      await portalApi.post(path, body);
      toast.success(pesan);
      segarkan();
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };
  const undang = async () => {
    setBusy(true);
    setErrors({});
    try {
      await portalApi.post("/keluarga/undang", { ...f, berlaku_sampai: f.berlaku_sampai || null });
      toast.success(t("Undangan terkirim — keluarga perlu menerimanya dari portal mereka", "Invitation sent — your family member needs to accept it from their portal"));
      setBuka(false);
      setF({ ...f, no_rm_keluarga: "", tanggal_lahir_keluarga: "", setuju: false });
      segarkan();
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    } finally {
      setBusy(false);
    }
  };
  const buka_data = async (a: AksesDiterima) => {
    setBusy(true);
    try {
      await portalApi.post("/konteks", { akses_id: a.id });
      qc.removeQueries({ queryKey: ["portal"] });
      router.replace("/portal/beranda");
    } catch (e) {
      toastGagal(e);
      setBusy(false);
    }
  };
  const cabut = async (id: number, nama: string) => {
    if (!(await confirm({ title: t("Cabut akses {nama}?", "Revoke access for {nama}?", { nama }), description: t("Akses berhenti seketika. Riwayat akses tetap tercatat.", "Access stops immediately. The access history remains recorded."), tone: "danger", confirmText: t("Cabut", "Revoke"), cancelText: t("Batal", "Cancel") }))) return;
    aksi(`/keluarga/${id}/cabut`, {}, t("Akses dicabut", "Access revoked"));
  };

  return (
    <>
      <PortalTitle title={t("Akses Keluarga", "Family Access")} description={t("Izinkan keluarga membantu urusan berobat Anda dengan hak terbatas, atau buka data keluarga yang Anda dampingi.", "Let family members help with your care with limited rights, or open the records of a family member you assist.")} back="/portal/akun" />
      {isLoading ? (
        <Skeleton className="h-32 rounded-2xl" />
      ) : error || !data ? (
        <Galat error={error} />
      ) : (
        <>
          {data.diterima.length > 0 && (
            <>
              <h2 className="mb-3 text-base font-bold">{t("Keluarga yang Anda dampingi", "Family members you assist")}</h2>
              <div className="mb-6 space-y-3">
                {data.diterima.map((a) => (
                  <PortalCard key={a.id}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-bold">{a.pasien_nama}</p>
                        <p className="text-xs text-muted">{t("RM", "MR")} {a.pasien_no_rm} · {hubungan(a.hubungan)}{a.berlaku_sampai ? ` · ${t("s.d.", "until")} ${tanggal(a.berlaku_sampai)}` : ""}</p>
                      </div>
                      <Badge tone={a.kedaluwarsa ? "neutral" : STATUS_A[a.status].tone}>{a.kedaluwarsa ? t("Kedaluwarsa", "Expired") : status(a.status)}</Badge>
                    </div>
                    <p className="mt-2 text-xs text-muted">{t("Hak:", "Rights:")} {a.hak.map(namaHak).join(", ")}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {a.status === "MENUNGGU" && (
                        <>
                          <Button size="sm" icon={<CheckCircle2 />} loading={busy} onClick={() => aksi(`/keluarga/${a.id}/terima`, {}, t("Undangan diterima", "Invitation accepted"))}>{t("Terima", "Accept")}</Button>
                          <Button size="sm" variant="ghost" loading={busy} onClick={() => aksi(`/keluarga/${a.id}/tolak`, {}, t("Undangan ditolak", "Invitation declined"))}>{t("Tolak", "Decline")}</Button>
                        </>
                      )}
                      {a.status === "AKTIF" && !a.kedaluwarsa && <Button size="sm" icon={<Users />} loading={busy} onClick={() => buka_data(a)}>{t("Buka data {nama}", "Open {nama}'s records", { nama: a.pasien_nama.split(" ")[0] })}</Button>}
                      {a.status === "AKTIF" && <Button size="sm" variant="danger-ghost" onClick={() => cabut(a.id, a.pasien_nama)}>{t("Lepas akses", "Release access")}</Button>}
                    </div>
                  </PortalCard>
                ))}
              </div>
            </>
          )}

          <h2 className="mb-3 text-base font-bold">{t("Keluarga yang Anda izinkan", "Family members you have authorised")}</h2>
          <div className="mb-4 space-y-3">
            {!data.diberikan.length && <p className="text-sm text-muted">{t("Belum ada.", "None yet.")}</p>}
            {data.diberikan.map((a) => (
              <PortalCard key={a.id}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-bold">{a.keluarga_nama}</p>
                    <p className="text-xs text-muted">
                      {t("RM", "MR")} {a.keluarga_no_rm} · {hubungan(a.hubungan)}
                      {a.berlaku_sampai ? ` · ${t("s.d.", "until")} ${tanggal(a.berlaku_sampai)}` : ""}
                      {a.dibuat_oleh === "PETUGAS" ? ` · ${t("ditetapkan petugas", "set by staff")}` : ""}
                    </p>
                  </div>
                  <Badge tone={a.kedaluwarsa && a.status === "AKTIF" ? "neutral" : STATUS_A[a.status].tone}>{a.kedaluwarsa && a.status === "AKTIF" ? t("Kedaluwarsa", "Expired") : status(a.status)}</Badge>
                </div>
                <p className="mt-2 text-xs text-muted">{t("Hak:", "Rights:")} {a.hak.map(namaHak).join(", ")}</p>
                {(a.status === "AKTIF" || a.status === "MENUNGGU") && <Button size="sm" variant="danger-ghost" className="mt-2" onClick={() => cabut(a.id, a.keluarga_nama)}>{t("Cabut akses", "Revoke access")}</Button>}
              </PortalCard>
            ))}
          </div>

          {!buka ? (
            <Button variant="outline" className="w-full" icon={<Plus />} onClick={() => setBuka(true)}>{t("Izinkan keluarga", "Authorise a family member")}</Button>
          ) : (
            <PortalCard className="space-y-3">
              <Alert tone="info">{t("Keluarga harus terdaftar sebagai pasien di rumah sakit ini (punya No. RM) dan menerima undangan dari portal mereka.", "Your family member must be registered as a patient at this hospital (have an MR number) and accept the invitation from their portal.")}</Alert>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t("No. RM atau NIK keluarga", "Family member's MR no. or NIK")} required error={errors.no_rm_keluarga}><Input inputMode="numeric" value={f.no_rm_keluarga} onChange={(e) => setF({ ...f, no_rm_keluarga: e.target.value.replace(/\D/g, "").slice(0, 16) })} /></Field>
                <Field label={t("Tanggal lahir keluarga", "Family member's date of birth")} required error={errors.tanggal_lahir_keluarga}><Input type="date" value={f.tanggal_lahir_keluarga} onChange={(e) => setF({ ...f, tanggal_lahir_keluarga: e.target.value })} /></Field>
              </div>
              <Field label={t("Hubungan", "Relationship")} required error={errors.hubungan}>
                <Select value={f.hubungan} onChange={(e) => setF({ ...f, hubungan: e.target.value })} placeholder={t("Pilih hubungan", "Choose relationship")} options={Object.keys(HUBUNGAN).map((value) => ({ value, label: hubungan(value) }))} />
              </Field>
              <Field label={t("Yang boleh dilakukan keluarga", "What the family member may do")} required error={errors.hak}>
                <div className="space-y-2">
                  {(Object.keys(data.hak_tersedia) as HakKeluarga[]).map((k) => (
                    <Checkbox key={k} label={namaHak(k)} checked={f.hak.includes(k)} onChange={(e) => setF({ ...f, hak: e.target.checked ? [...f.hak, k] : f.hak.filter((x) => x !== k) })} />
                  ))}
                </div>
              </Field>
              <Field label={t("Berlaku sampai (opsional)", "Valid until (optional)")} error={errors.berlaku_sampai}><Input type="date" min={hariIni()} value={f.berlaku_sampai} onChange={(e) => setF({ ...f, berlaku_sampai: e.target.value })} /></Field>
              <Checkbox label={t("Saya menyetujui keluarga tersebut mengakses data kesehatan saya sesuai hak di atas. Saya dapat mencabutnya kapan saja.", "I consent to this family member accessing my health data according to the rights above. I can revoke this at any time.")} checked={f.setuju} onChange={(e) => setF({ ...f, setuju: e.target.checked })} />
              {errors.setuju && <p className="text-xs text-danger">{errors.setuju}</p>}
              <div className="flex gap-2">
                <Button variant="ghost" className="flex-1" onClick={() => setBuka(false)}>{t("Batal", "Cancel")}</Button>
                <Button className="flex-1" loading={busy} disabled={!f.setuju || !f.hak.length || !f.hubungan || !f.no_rm_keluarga || !f.tanggal_lahir_keluarga} onClick={undang}>{t("Kirim undangan", "Send invitation")}</Button>
              </div>
            </PortalCard>
          )}
        </>
      )}
    </>
  );
}
