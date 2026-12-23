"use client";

/**
 * Tab CPPT — Catatan Perkembangan Pasien Terintegrasi (SOAP).
 *
 * Aturan yang tercermin di UI (diperiksa ulang di backend):
 *  - Ubah/hapus hanya oleh penulis, ≤ 24 jam, dan belum diverifikasi DPJP
 *  - Hapus wajib menuliskan alasan
 *  - Tombol verifikasi hanya untuk DPJP pasien
 *  - Catatan yang ditulis DPJP sendiri otomatis terverifikasi
 *  - [N2-28] Templat/teks cepat & salin dari CPPT sebelumnya (features/rme/dokumentasi-cepat): salinan
 *    ditandai; isi S/O/A/P yang belum diubah wajib dikonfirmasi penulis (diperiksa ulang backend)
 */
import { useRef, useState } from "react";
import { toast } from "sonner";
import { BadgeCheck, ClipboardCopy, NotebookPen, Pencil, Trash2, X } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Checkbox, Textarea } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Badge } from "@/components/ui/badge";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { DrafOtomatisBanner, DrafOtomatisIndikator } from "@/components/forms/draf-otomatis";
import { useDrafOtomatis } from "@/hooks/use-draf-otomatis";
import { useCppt, useCpptMutations } from "../api";
import { PROFESI_TONE, useNow } from "../components";
import type { Cppt, KunjunganDetail } from "../types";
import { CpptCepatToolbar, soapIdentik, useTeksCepatKetik } from "../dokumentasi-cepat/cppt-cepat";
import type { CpptSumber, HasilTerapkan } from "../dokumentasi-cepat/api";
import { TombolAiScribe } from "@/features/ai/scribe-dialog";
import type { IsiSoap } from "@/features/ai/api";

const PARTS = [
  { key: "subjective", label: "S — Subjective", hint: "Keluhan / anamnesis" },
  { key: "objective", label: "O — Objective", hint: "Pemeriksaan fisik, TTV, hasil penunjang" },
  { key: "assessment", label: "A — Assessment", hint: "Diagnosis / masalah" },
  { key: "plan", label: "P — Plan", hint: "Rencana terapi & tindakan" },
] as const;
type SoapKey = (typeof PARTS)[number]["key"] | "instruksi";
const EMPTY: Record<SoapKey, string> = { subjective: "", objective: "", assessment: "", plan: "", instruksi: "" };
const EDIT_HOURS = 24;

export function CpptTab({ kunjungan, writable }: { kunjungan: KunjunganDetail; writable: boolean }) {
  const { user, can } = useAuth();
  const { data, isLoading } = useCppt(kunjungan.id);
  const { create, update, remove, verify } = useCpptMutations(kunjungan.id);
  const confirm = useConfirm();
  const [form, setForm] = useState(EMPTY);
  const [editId, setEditId] = useState<number | null>(null);
  const [penulisId, setPenulisId] = useState<number | null>(null);
  // SKP 2: instruksi lisan / telepon — Tulis, Baca ulang, Konfirmasi (TBaK).
  const [tbak, setTbak] = useState(false);
  const [pemberiId, setPemberiId] = useState<number | null>(null);
  const [tbakOk, setTbakOk] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // [N2-28] Penanda salin-maju & templat (tidak ikut draf otomatis: dipilih ulang secara sadar).
  const [salin, setSalin] = useState<CpptSumber | null>(null);
  const [konfirmasiSalin, setKonfirmasiSalin] = useState(false);
  const [templatId, setTemplatId] = useState<number | null>(null);
  const fokus = useRef<SoapKey>("subjective");
  const kolomRef = useRef<Partial<Record<SoapKey, HTMLTextAreaElement | null>>>({});
  // N2-35: draf S/O/A/P + instruksi tersimpan otomatis (terenkripsi) per pengguna+kunjungan(+entri yang diubah).
  // TBaK tidak ikut didraf — konfirmasi baca ulang harus dilakukan sadar saat menyimpan.
  const draf = useDrafOtomatis({ form: "cppt", kunjunganId: kunjungan.id, entriId: editId, nilai: form, aktif: writable });

  const now = useNow(60_000);
  const isSuper = user?.izin.includes("*") ?? false;
  const isDpjp = Boolean(user?.nakesId && kunjungan.dokter_id && user.nakesId === kunjungan.dokter_id);
  const canVerify = (c: Cppt) => can("rme.verifikasi") && (isDpjp || isSuper || Boolean(c.tbak && user?.nakesId && c.tbak_pemberi_id === user.nakesId));

  const editable = (c: Cppt) => writable && c.created_by === user?.id && !c.is_verified && now - new Date(c.created_at.replace(" ", "T")).getTime() <= EDIT_HOURS * 3_600_000;

  // [N2-28] Teks cepat saat mengetik ("/kata-kunci" + Tab).
  const teksCepat = useTeksCepatKetik({ kunjunganId: kunjungan.id, aktif: writable, setNilai: (k, fn) => setForm((f) => ({ ...f, [k]: fn(f[k as SoapKey]) })) });
  const salinIdentik = Boolean(salin && soapIdentik(form, salin));
  const isianAda = Object.values(form).some((v) => v.trim());

  const sisipkan = (teks: string) => {
    const k = fokus.current;
    // Posisi kursor terakhir di kolom tsb. (tetap tersimpan di elemen walau fokus pindah ke dialog).
    const kursor = kolomRef.current[k]?.selectionStart;
    setForm((f) => {
      const lama = f[k];
      const pos = Math.min(kursor ?? lama.length, lama.length);
      const sambung = pos > 0 && !/\s$/.test(lama.slice(0, pos)) ? " " : "";
      return { ...f, [k]: lama.slice(0, pos) + sambung + teks + lama.slice(pos) };
    });
  };

  const pakaiTemplat = async (r: HasilTerapkan) => {
    if (isianAda && !(await confirm({ title: "Ganti isian dengan templat?", description: `Kolom yang diisi templat "${r.nama}" akan ditimpa.`, confirmText: "Pakai templat" }))) return;
    setForm((f) => ({ ...f, ...Object.fromEntries(Object.entries(r.hasil).filter(([k, v]) => k in EMPTY && v != null)) }));
    setTemplatId(r.id);
    toast.success(`Templat "${r.nama}" dipakai — sesuaikan dengan kondisi pasien`);
  };

  const pakaiSalin = async (c: CpptSumber) => {
    if (isianAda && !(await confirm({ title: "Ganti isian dengan salinan CPPT?", description: "Isian yang sedang diketik akan ditimpa.", confirmText: "Salin" }))) return;
    setForm({ subjective: c.subjective ?? "", objective: c.objective ?? "", assessment: c.assessment ?? "", plan: c.plan ?? "", instruksi: c.instruksi ?? "" });
    setSalin(c);
    setKonfirmasiSalin(false);
    toast.info("CPPT disalin & ditandai — perbarui sesuai kondisi pasien saat ini");
  };

  // N3-02 AI scribe: draf SOAP masuk sebagai ISIAN form (wajib ditinjau; tidak tersimpan otomatis).
  const pakaiDrafAi = async (isi: IsiSoap) => {
    if (isianAda && !(await confirm({ title: "Ganti isian dengan draf AI?", description: "Kolom S/O/A/P yang sedang diketik akan ditimpa draf AI.", confirmText: "Pakai draf" }))) return false;
    setForm((f) => ({ ...f, subjective: isi.subjective ?? "", objective: isi.objective ?? "", assessment: isi.assessment ?? "", plan: isi.plan ?? "" }));
    return true;
  };

  const reset = () => {
    setSalin(null);
    setKonfirmasiSalin(false);
    setTemplatId(null);
    setForm(EMPTY);
    setEditId(null);
    setErrors({});
    setTbak(false);
    setPemberiId(null);
    setTbakOk(false);
  };

  const submit = async () => {
    if (create.isPending || update.isPending) return;
    const e: Record<string, string> = {};
    if (!Object.values(form).some((v) => v.trim())) e.subjective = "Isi minimal salah satu bagian S / O / A / P";
    if (!user?.nakesId && !editId && !penulisId) e.petugas_id = "Pilih tenaga kesehatan penulis";
    if (tbak && !editId) {
      if (!form.instruksi.trim()) e.instruksi = "Tuliskan instruksi lisan/telepon yang diterima";
      if (!pemberiId) e.tbak_pemberi_id = "Pilih dokter pemberi instruksi";
      if (!tbakOk) e.tbak_konfirmasi = "Konfirmasi baca ulang wajib";
    }
    if (!editId && salinIdentik && !konfirmasiSalin) e.konfirmasi_salin = "Isi masih sama persis dengan CPPT yang disalin — sesuaikan, atau konfirmasi bahwa isinya masih berlaku";
    setErrors(e);
    if (Object.keys(e).length) return;
    const body = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim() || null]));
    try {
      if (editId) await update.mutateAsync({ id: editId, ...body, ...(konfirmasiSalin ? { konfirmasi_salin: true } : {}) });
      else
        await create.mutateAsync({
          ...body,
          penulis_id: user?.nakesId ? undefined : penulisId,
          ...(tbak ? { tbak: true, tbak_pemberi_id: pemberiId, tbak_konfirmasi: tbakOk } : {}),
          ...(salin ? { disalin_dari_id: salin.id, konfirmasi_salin: konfirmasiSalin } : {}),
          ...(templatId ? { templat_id: templatId } : {}),
        });
      toast.success(editId ? "CPPT diperbarui" : "CPPT tersimpan");
      draf.hapusSetelahSimpan();
      reset();
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    }
  };

  const batalUbah = async () => {
    if (draf.isianBerubah && !(await confirm({ title: "Batalkan perubahan?", description: "Perubahan yang belum disimpan pada catatan ini akan dibuang.", tone: "danger", confirmText: "Buang perubahan" }))) return;
    draf.buang();
    reset();
  };

  const onEdit = (c: Cppt) => {
    setSalin(null);
    setKonfirmasiSalin(false);
    setTemplatId(null);
    setEditId(c.id);
    setForm({ subjective: c.subjective ?? "", objective: c.objective ?? "", assessment: c.assessment ?? "", plan: c.plan ?? "", instruksi: c.instruksi ?? "" });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const onDelete = async (c: Cppt) => {
    const r = await confirm({ title: "Hapus CPPT?", description: "Catatan tidak hilang permanen — tetap tersimpan di jejak audit beserta alasannya.", tone: "danger", reason: true, confirmText: "Hapus" });
    if (!r || r === true) return;
    try {
      await remove.mutateAsync({ id: c.id, alasan: r.reason });
      toast.success("CPPT dihapus");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const onVerify = async (c: Cppt) => {
    try {
      await verify.mutateAsync({ id: c.id, dokter_id: user?.nakesId ? null : c.tbak ? c.tbak_pemberi_id : kunjungan.dokter_id });
      toast.success("CPPT diverifikasi");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const belum = data?.filter((c) => !c.is_verified).length ?? 0;

  return (
    <div className="space-y-5">
      {writable && (
        <Card>
          <CardHeader
            title={editId ? "Ubah CPPT" : "Tulis CPPT"}
            description={user?.nakesProfesi ? `Sebagai ${user.nakesProfesi.replace(/_/g, " ").toLowerCase()} · ${user.nama}` : "Pilih tenaga kesehatan penulis"}
            icon={<NotebookPen />}
            actions={editId && <Button variant="ghost" size="sm" icon={<X />} onClick={batalUbah}>Batal ubah</Button>}
          />
          <DrafOtomatisBanner
            draf={draf}
            className="mb-4"
            onPulihkan={(v) => setForm({ ...EMPTY, ...Object.fromEntries(Object.entries(v ?? {}).filter(([k, x]) => k in EMPTY && typeof x === "string")) })}
          />
          {!editId && <CpptCepatToolbar kunjunganId={kunjungan.id} onTemplat={pakaiTemplat} onTeksCepat={sisipkan} onSalin={pakaiSalin} />}
          {!editId && (
            <div className="mb-4 flex justify-end empty:hidden">
              <TombolAiScribe kunjunganId={kunjungan.id} onTerapkan={pakaiDrafAi} />
            </div>
          )}
          {!editId && salin && (
            <Alert tone={salinIdentik ? "warning" : "info"} className="mb-4" title={`Disalin dari CPPT ${tanggalJam(salin.waktu)} · ${salin.penulis_nama}`}>
              <span className="flex flex-wrap items-center gap-2">
                {salinIdentik ? "Isi S/O/A/P masih sama persis dengan sumber — perbarui sesuai kondisi pasien saat ini." : "Isi sudah disesuaikan. Catatan tetap ditandai sebagai salinan."}
                <Button size="xs" variant="ghost" onClick={() => { setSalin(null); setKonfirmasiSalin(false); }}>
                  Lepas penanda
                </Button>
              </span>
            </Alert>
          )}
          {!user?.nakesId && !editId && (
            <Field label="Penulis (tenaga kesehatan)" required error={errors.petugas_id || errors.penulis_id} className="mb-4 max-w-md">
              <Combobox endpoint="/master/nakes/options" value={penulisId} onChange={(v) => setPenulisId(v as number | null)} placeholder="Pilih nakes" />
            </Field>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            {PARTS.map((p) => (
              <Field key={p.key} label={p.label} hint={p.hint} error={errors[p.key]}>
                <Textarea
                  ref={(el) => { kolomRef.current[p.key] = el; }}
                  rows={4}
                  maxLength={5000}
                  value={form[p.key]}
                  onFocus={() => { fokus.current = p.key; }}
                  onKeyDown={teksCepat(p.key)}
                  onChange={(e) => setForm((f) => ({ ...f, [p.key]: e.target.value }))}
                  invalid={!!errors[p.key]}
                />
              </Field>
            ))}
            <Field label="Instruksi PPA / pasca bedah" required={tbak} error={errors.instruksi} className="md:col-span-2">
              <Textarea
                ref={(el) => { kolomRef.current.instruksi = el; }}
                rows={2}
                maxLength={5000}
                value={form.instruksi}
                onFocus={() => { fokus.current = "instruksi"; }}
                onKeyDown={teksCepat("instruksi")}
                onChange={(e) => setForm((f) => ({ ...f, instruksi: e.target.value }))}
                invalid={!!errors.instruksi}
              />
            </Field>
          </div>
          {!editId && (
            <div className="mt-4 space-y-3 rounded-xl border border-border bg-surface-2/50 p-3">
              <Checkbox
                label="Instruksi lisan / via telepon (TBaK — tulis, baca ulang, konfirmasi)"
                checked={tbak}
                onChange={(e) => {
                  setTbak(e.target.checked);
                  // Default pemberi instruksi: DPJP pasien (bila bukan penulis sendiri).
                  if (e.target.checked && !pemberiId && kunjungan.dokter_id && kunjungan.dokter_id !== user?.nakesId) setPemberiId(kunjungan.dokter_id);
                }}
              />
              {tbak && (
                <div className="grid gap-3 md:grid-cols-2">
                  <Field label="Dokter pemberi instruksi" required error={errors.tbak_pemberi_id}>
                    <Combobox
                      endpoint="/master/nakes/options"
                      params={{ profesi: ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"] }}
                      value={pemberiId}
                      onChange={(v) => setPemberiId(v as number | null)}
                      placeholder="Pilih dokter"
                      initialLabel={pemberiId === kunjungan.dokter_id ? kunjungan.dokter_nama ?? undefined : undefined}
                    />
                  </Field>
                  <Field error={errors.tbak_konfirmasi} hint="Verifikasi (tanda tangan) oleh pemberi instruksi dilakukan kemudian.">
                    <Checkbox label="Instruksi sudah ditulis, dibaca ulang, dan dikonfirmasi oleh pemberi instruksi" checked={tbakOk} onChange={(e) => setTbakOk(e.target.checked)} />
                  </Field>
                </div>
              )}
            </div>
          )}
          {((!editId && salin && salinIdentik) || errors.konfirmasi_salin) && (
            <Field error={errors.konfirmasi_salin} className="mt-4">
              <Checkbox
                label="Saya sudah memeriksa ulang: isi catatan yang disalin masih sesuai dengan kondisi pasien saat ini"
                checked={konfirmasiSalin}
                onChange={(e) => setKonfirmasiSalin(e.target.checked)}
              />
            </Field>
          )}
          <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
            <DrafOtomatisIndikator draf={draf} className="mr-auto" />
            <Button onClick={submit} loading={create.isPending || update.isPending}>
              {editId ? "Simpan Perubahan" : "Simpan CPPT"}
            </Button>
          </div>
        </Card>
      )}

      <div className="flex items-center justify-between">
        <h3 className="font-bold">Riwayat CPPT</h3>
        {belum > 0 && <Badge tone="warning">{belum} belum diverifikasi DPJP</Badge>}
      </div>

      {isLoading ? (
        <Skeleton className="h-40 w-full rounded-2xl" />
      ) : !data?.length ? (
        <Card>
          <EmptyState icon={<NotebookPen />} title="Belum ada CPPT" />
        </Card>
      ) : (
        <div className="space-y-3">
          {data.map((c) => (
            <Card key={c.id} className="p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={PROFESI_TONE[c.profesi] ?? "neutral"}>{c.profesi}</Badge>
                  <span className="text-sm font-semibold">{c.penulis_nama}</span>
                  <span className="text-xs text-subtle">{tanggalJam(c.waktu)}</span>
                  {c.tbak ? <Badge tone="accent">TBaK · {c.tbak_pemberi_nama ?? "dokter"}</Badge> : null}
                  {c.disalin_dari_id ? (
                    <Badge tone={c.salin_identik ? "warning" : "info"}>
                      <ClipboardCopy className="size-3" /> {c.salin_identik ? "Salinan tanpa perubahan" : "Disalin & disesuaikan"}
                      {c.disalin_dari_waktu ? ` · ${tanggalJam(c.disalin_dari_waktu)}` : ""}
                    </Badge>
                  ) : null}
                  {c.templat_id ? <Badge tone="neutral">Templat</Badge> : null}
                </div>
                <div className="flex items-center gap-1.5">
                  {c.is_verified ? (
                    <Badge tone="success">
                      <BadgeCheck className="size-3.5" /> Diverifikasi {c.verifikator_nama ? `· ${c.verifikator_nama}` : ""}
                    </Badge>
                  ) : (
                    <>
                      <Badge tone="warning">Belum diverifikasi</Badge>
                      {canVerify(c) && (
                        <Button size="xs" variant="success" icon={<BadgeCheck />} onClick={() => onVerify(c)} loading={verify.isPending && verify.variables?.id === c.id}>
                          Verifikasi
                        </Button>
                      )}
                    </>
                  )}
                  {editable(c) && (
                    <>
                      <Button variant="ghost" size="icon-sm" onClick={() => onEdit(c)} aria-label="Ubah">
                        <Pencil />
                      </Button>
                      <Button variant="danger-ghost" size="icon-sm" onClick={() => onDelete(c)} aria-label="Hapus">
                        <Trash2 />
                      </Button>
                    </>
                  )}
                </div>
              </div>
              <dl className="grid gap-x-6 gap-y-2 text-sm md:grid-cols-2">
                {[...PARTS, { key: "instruksi" as const, label: "Instruksi", hint: "" }].map((p) =>
                  c[p.key] ? (
                    <div key={p.key} className="min-w-0">
                      <dt className="text-xs font-bold text-primary-700 dark:text-primary-300">{p.label.split(" — ")[0]}</dt>
                      <dd className="whitespace-pre-wrap break-words text-fg">{c[p.key]}</dd>
                    </div>
                  ) : null,
                )}
              </dl>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
