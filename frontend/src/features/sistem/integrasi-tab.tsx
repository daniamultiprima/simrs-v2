"use client";

/**
 * INTEGRASI & KREDENSIAL — BPJS (VClaim, Antrean, Aplicares, Apotek), SATUSEHAT,
 * E-Klaim, SIRANAP, SMTP, WhatsApp.
 *
 * Keamanan:
 *  - Kredensial rahasia disimpan TERENKRIPSI di server (AES-256-GCM) dan tidak
 *    pernah dikirim balik ke browser. Di sini hanya terlihat "Terisi ••••1234".
 *  - Field rahasia yang dibiarkan kosong = nilai lama dipertahankan.
 *    "Hapus" = kredensial dihapus. Mengetik nilai baru = diganti.
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, ChevronDown, Copy, Eye, EyeOff, KeyRound, PlugZap, RotateCcw, Save, ShieldCheck, Trash2, XCircle } from "lucide-react";
import { ApiError } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { relatif } from "@/lib/format";
import { cn } from "@/lib/cn";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { useIntegrasi, useSimpanIntegrasi, useUjiIntegrasi, type HasilUji, type Integrasi } from "./api";
import { WaBaileysPanel } from "./wa-baileys-panel";

/** Petunjuk memperoleh kredensial per integrasi. */
const BANTUAN: Record<string, string> = {
  BPJS_VCLAIM:
    "Cons ID, Secret Key & User Key diperoleh dari BPJS Kesehatan (kantor cabang / portal trust-mark pengembang) setelah RS menandatangani kerja sama bridging. Gunakan kredensial DEV untuk uji coba, lalu ganti ke PROD.",
  BPJS_ANTREAN:
    "User Key Antrean RS diterbitkan BPJS terpisah dari VClaim. Username & password WS RS dibuat oleh RS dan didaftarkan ke BPJS — dipakai Mobile JKN saat memanggil web service RS (ambil antrean, check-in, jadwal operasi).",
  BPJS_APLICARES: "Kredensial Aplicares mengikuti Cons ID/Secret VClaim (kosongkan untuk memakai yang sama). Ketersediaan kamar dikirim otomatis saat status bed berubah.",
  BPJS_APOTEK: "User Key Apotek Online diterbitkan BPJS untuk instalasi farmasi yang melayani klaim obat kronis / PRB.",
  SATUSEHAT:
    "Daftarkan RS di portal SATUSEHAT (satusehat.kemkes.go.id/platform) untuk mendapatkan Organization ID, Client ID & Client Secret (1 Client ID = 1 Organization ID). Mulai dari Sandbox/staging (DEV: api-satusehat-stg.dto.kemkes.go.id) sebelum produksi. Isi koordinat RS (latitude/longitude) — wajib untuk Location. Panduan lengkap: docs/SATUSEHAT.md.",
  EKLAIM: "Encryption Key diambil dari aplikasi E-Klaim INA-CBG di server lokal RS (menu Setup → Integrasi). URL WS biasanya http://<ip-server-eklaim>/E-Klaim/ws.php.",
  SIRANAP: "Kode RS & password bridging RS Online (v3) diperoleh dari akun RS di sirs.kemkes.go.id. Base URL: https://sirs.kemkes.go.id/fo/index.php. Ketersediaan tempat tidur dikirim otomatis saat status bed berubah.",
  SMTP: "Gunakan akun email khusus aplikasi (mis. app password Gmail / SMTP hosting RS). Port 587 (STARTTLS) atau 465 (SSL).",
  WHATSAPP: "Isi endpoint HTTP gateway WhatsApp pilihan RS (pihak ketiga). Pesan dikirim dengan metode POST & token di header.",
  WHATSAPP_BAILEYS:
    "Tidak perlu kredensial: klik Hubungkan di bawah, lalu di HP buka WhatsApp → Perangkat tertaut → Tautkan perangkat → pindai QR. Aktifkan integrasi & Simpan agar notifikasi dikirim lewat nomor ini (bila Cloud API resmi aktif, Cloud API tetap diutamakan). Jeda antar pesan bawaan 3000 ms & maks 20 pesan/menit untuk mengurangi risiko blokir.",
  PG_MIDTRANS:
    "Server Key ada di Dashboard Midtrans → Settings → Access Keys (sandbox: dashboard.sandbox.midtrans.com, diawali SB-Mid-server-). Daftarkan URL webhook di bawah pada Settings → Payment → Notification URL. QRIS Core API harus diaktifkan oleh Midtrans untuk akun Anda. Mode Development = sandbox.",
  PG_XENDIT:
    "Buat Secret API Key di Dashboard Xendit → Settings → API Keys (izin Money-in: Write; kunci uji xnd_development_…). Webhook Verification Token ada di Settings → Webhooks; daftarkan URL webhook di bawah untuk event Payments (payment.capture/failure) dan Payment Session. Mode Development wajib kunci uji.",
  PG_STRIPE:
    "Secret key / restricted key di Dashboard Stripe → Developers → API keys (sk_test_… untuk Development). Tambahkan endpoint webhook (URL di bawah) untuk event checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, checkout.session.expired, lalu salin Signing secret (whsec_…). Catatan: akun bisnis Indonesia & QRIS di Stripe masih berstatus preview.",
  SITB:
    "Adapter siap, menunggu spesifikasi/PKS bridging dari tim SITB (Ditjen P2P). Selama belum aktif, notifikasi TBC ditinjau di menu Pelaporan Program & Surveilans lalu diinput di sitb.kemkes.go.id dan ditandai \"dilaporkan manual\". Lihat docs/INTEGRASI-WAJIB.md.",
  SIHA: "Adapter siap, menunggu spesifikasi/PKS SIHA. Notifikasi HIV/IMS hanya terlihat oleh pengguna berizin surveilans.siha (petugas PDP).",
  SKDR: "Adapter siap, menunggu spesifikasi/PKS SKDR (skdr.surveilans.org). Isi kode unit pelapor (RS sentinel) dari Dinas Kesehatan; minggu epidemiologi bawaan dimulai Senin (ISO) — ubah ke MINGGU bila juknis daerah menetapkan demikian.",
  MPDN: "Adapter siap, menunggu spesifikasi/PKS MPDN (mpdn.kemkes.go.id). Notifikasi kematian ibu/perinatal dibuat otomatis saat pasien dipulangkan meninggal.",
  TTE: "BSRE: isi Base URL Esign Client Service (gateway BSrE yang terpasang di jaringan RS/instansi) + username/password client. PERURI/PRIVY/VIDA: adapter generik menunggu spesifikasi & PKS penyedia. NIK penanda tangan didaftarkan di menu Tanda Tangan Elektronik → Penanda Tangan.",
  DUKCAPIL:
    "Hanya setelah PKS hak akses data kependudukan dengan Ditjen Dukcapil (Permendagri 102/2019). Isi alamat web service di jaringan khusus/VPN, user ID, password & IP terdaftar sesuai dokumen PKS. Hasil verifikasi saja yang disimpan (bukan data kependudukan).",
};

/** URL webhook untuk didaftarkan di dashboard penyedia + tombol salin. */
function WebhookUrl({ path, urlPublik }: { path: string; urlPublik: string }) {
  const base = (urlPublik || (typeof window !== "undefined" ? window.location.origin : "")).replace(/\/+$/, "");
  const url = `${base}${path}`;
  return (
    <Field label="URL webhook / notifikasi (daftarkan di dashboard penyedia)" hint={urlPublik ? undefined : "Isi “URL publik SIMRS” agar alamat ini bisa dijangkau penyedia dari internet (wajib https di produksi)."}>
      <div className="flex gap-2">
        <Input readOnly value={url} className="font-mono text-[13px]" onFocus={(e) => e.currentTarget.select()} />
        <Button
          variant="outline"
          icon={<Copy />}
          onClick={() =>
            navigator.clipboard
              .writeText(url)
              .then(() => toast.success("URL webhook disalin"))
              .catch(() => toast.error("Gagal menyalin"))
          }
        >
          Salin
        </Button>
      </div>
    </Field>
  );
}

type Draft = {
  aktif: boolean;
  mode: "DEV" | "PROD";
  konfigurasi: Record<string, string | number | boolean | null>;
  /** "" = pertahankan, string = ganti, null = hapus */
  rahasia: Record<string, string | null>;
};

function toDraft(i: Integrasi): Draft {
  return {
    aktif: i.aktif,
    mode: i.mode,
    konfigurasi: Object.fromEntries(i.fields.filter((f) => !f.rahasia).map((f) => [f.key, f.nilai ?? (f.type === "bool" ? false : "")])),
    rahasia: Object.fromEntries(i.fields.filter((f) => f.rahasia).map((f) => [f.key, ""])),
  };
}

function SecretInput({ label, terisi, pratinjau, value, onChange }: { label: string; terisi?: boolean; pratinjau?: string; value: string | null; onChange: (v: string | null) => void }) {
  const [editing, setEditing] = useState(false);
  const [show, setShow] = useState(false);
  const deleted = value === null;

  if (terisi && !editing && !deleted) {
    return (
      <Field label={label}>
        <div className="flex h-10 items-center gap-2 rounded-lg border border-border-strong bg-surface-2 px-3 text-sm">
          <KeyRound className="size-4 text-success" />
          <span className="font-mono text-muted">Terisi {pratinjau}</span>
          <div className="ml-auto flex gap-1">
            <Button size="xs" variant="ghost" onClick={() => setEditing(true)}>
              Ganti
            </Button>
            <Button size="xs" variant="danger-ghost" onClick={() => onChange(null)}>
              Hapus
            </Button>
          </div>
        </div>
      </Field>
    );
  }
  if (deleted) {
    return (
      <Field label={label}>
        <div className="flex h-10 items-center gap-2 rounded-lg border border-danger/40 bg-danger-soft px-3 text-sm text-danger">
          <Trash2 className="size-4" /> Akan dihapus saat disimpan
          <Button size="xs" variant="ghost" className="ml-auto" onClick={() => onChange("")}>
            Urungkan
          </Button>
        </div>
      </Field>
    );
  }
  return (
    <Field label={label} hint={terisi ? "Kosongkan untuk tetap memakai nilai lama" : undefined}>
      <div className="relative">
        <Input type={show ? "text" : "password"} autoComplete="new-password" value={value ?? ""} onChange={(e) => onChange(e.target.value)} placeholder={terisi ? "Nilai baru" : "Belum diisi"} className="pr-16 font-mono" />
        <div className="absolute inset-y-0 right-2 flex items-center gap-1">
          <button type="button" onClick={() => setShow((s) => !s)} className="rounded p-1 text-subtle hover:text-fg" aria-label={show ? "Sembunyikan" : "Tampilkan"}>
            {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
          {terisi && (
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                onChange("");
              }}
              className="rounded p-1 text-subtle hover:text-fg"
              aria-label="Batal ganti"
            >
              <RotateCcw className="size-4" />
            </button>
          )}
        </div>
      </div>
    </Field>
  );
}

/** Batas derajat koordinat (field konfigurasi SATUSEHAT Location.position). */
const KOORDINAT: Record<string, { maks: number; label: string }> = { latitude: { maks: 90, label: "Latitude" }, longitude: { maks: 180, label: "Longitude" } };

/**
 * Koordinat desimal: koma desimal Indonesia ("-6,2297") & tanda minus unicode diterima → "-6.2297".
 * Server SATUSEHAT membaca dengan Number(), sehingga "-6,2297" dulu = NaN → "koordinat belum diisi".
 */
function normalKoordinat(v: unknown, maks: number): { v: string } | { galat: string } {
  const s = String(v ?? "").trim().replace(/[−–]/g, "-").replace(/\s/g, "");
  if (!s) return { v: "" };
  const t = /^-?\d+,\d+$/.test(s) ? s.replace(",", ".") : s;
  if (!/^-?\d{1,3}(\.\d+)?$/.test(t)) return { galat: "harus angka desimal, mis. -6.2297 atau -6,2297" };
  if (Math.abs(Number(t)) > maks) return { galat: `harus di antara -${maks} dan ${maks}` };
  return { v: t };
}

function IntegrasiCard({ item }: { item: Integrasi }) {
  const confirm = useConfirm();
  const simpan = useSimpanIntegrasi();
  const uji = useUjiIntegrasi();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => toDraft(item));
  const [hasil, setHasil] = useState<HasilUji | null>(null);
  // Sinkronkan draf setiap kali data server berubah (setelah simpan).
  useEffect(() => setDraft(toDraft(item)), [item]);

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(toDraft(item)), [draft, item]);
  const ok = item.uji_status?.startsWith("OK");
  const setCfg = (k: string, v: string | number | boolean | null) => setDraft((d) => ({ ...d, konfigurasi: { ...d.konfigurasi, [k]: v } }));
  const setSecret = (k: string, v: string | null) => setDraft((d) => ({ ...d, rahasia: { ...d.rahasia, [k]: v } }));

  const setMode = async (mode: "DEV" | "PROD") => {
    if (mode === "PROD" && draft.mode !== "PROD") {
      const yes = await confirm({
        title: "Beralih ke mode PRODUKSI?",
        tone: "danger",
        description: "Data akan dikirim ke server PRODUKSI (data nyata pasien & klaim). Pastikan URL & kredensial yang diisi adalah kredensial produksi, bukan DEV.",
        confirmText: "Ya, mode produksi",
      });
      if (!yes) return;
    }
    setDraft((d) => ({ ...d, mode }));
  };

  const isiDefaultDev = () =>
    setDraft((d) => ({ ...d, konfigurasi: { ...d.konfigurasi, ...Object.fromEntries(item.fields.filter((f) => f.default_dev).map((f) => [f.key, f.default_dev!])) } }));

  const onSave = async () => {
    let data = draft;
    for (const [k, { maks, label }] of Object.entries(KOORDINAT)) {
      if (!(k in draft.konfigurasi)) continue;
      const h = normalKoordinat(draft.konfigurasi[k], maks);
      if ("galat" in h) return toast.error(`${label} ${h.galat}`);
      data = { ...data, konfigurasi: { ...data.konfigurasi, [k]: h.v } };
    }
    if (data !== draft) setDraft(data);
    try {
      await simpan.mutateAsync({ kode: item.kode, data });
      toast.success(`${item.nama} disimpan`);
    } catch (e) {
      toastGagal(e);
    }
  };

  const onTest = async () => {
    if (dirty) return toast.warning("Simpan perubahan dulu sebelum uji koneksi");
    setHasil(null);
    try {
      setHasil(await uji.mutateAsync(item.kode));
    } catch (e) {
      setHasil({ ok: false, pesan: e instanceof ApiError ? e.message : "Uji koneksi gagal", durasi_ms: 0 });
    }
  };

  const hasDefaultDev = item.fields.some((f) => f.default_dev);

  return (
    <Card padded={false} className={cn("overflow-hidden", item.aktif && "border-primary-200 dark:border-primary-800")}>
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-start gap-4 p-5 text-left" aria-expanded={open}>
        <div className={cn("grid size-11 shrink-0 place-items-center rounded-xl", item.aktif ? "bg-primary-soft text-primary-700 dark:text-primary-300" : "bg-surface-2 text-subtle")}>
          <PlugZap className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-bold">{item.nama}</p>
            {item.aktif ? <Badge tone="success" dot>Aktif</Badge> : <Badge dot>Nonaktif</Badge>}
            <Badge tone={item.mode === "PROD" ? "danger" : "info"}>{item.mode === "PROD" ? "PRODUKSI" : "DEV"}</Badge>
            {item.uji_status && (
              <Badge tone={ok ? "success" : "warning"}>
                {ok ? "Uji OK" : "Uji gagal"} · {item.uji_terakhir_at ? relatif(item.uji_terakhir_at) : ""}
              </Badge>
            )}
          </div>
          <p className="mt-0.5 text-sm text-muted">{item.deskripsi}</p>
        </div>
        <ChevronDown className={cn("mt-2 size-5 shrink-0 text-subtle transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div className="space-y-5 border-t border-border p-5">
          {BANTUAN[item.kode] && (
            <Alert tone="info" title="Cara memperoleh kredensial">
              {BANTUAN[item.kode]}
            </Alert>
          )}

          <div className="flex flex-wrap items-center gap-4">
            <Switch checked={draft.aktif} onChange={(v) => setDraft((d) => ({ ...d, aktif: v }))} label={draft.aktif ? "Integrasi aktif" : "Integrasi nonaktif"} />
            <div className="flex rounded-lg bg-surface-2 p-1" role="radiogroup" aria-label="Mode">
              {(["DEV", "PROD"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={draft.mode === m}
                  onClick={() => setMode(m)}
                  className={cn("rounded-md px-3 py-1 text-xs font-bold", draft.mode === m ? (m === "PROD" ? "bg-danger text-white" : "bg-surface text-fg shadow-soft") : "text-muted")}
                >
                  {m === "DEV" ? "Development" : "Produksi"}
                </button>
              ))}
            </div>
            {hasDefaultDev && draft.mode === "DEV" && (
              <Button size="sm" variant="ghost" onClick={isiDefaultDev}>
                Isi URL default DEV
              </Button>
            )}
          </div>

          <FormGrid cols={2}>
            {item.fields.map((f) =>
              f.rahasia ? (
                <SecretInput key={`${f.key}-${f.pratinjau ?? ""}-${f.terisi ? 1 : 0}`} label={f.label} terisi={f.terisi} pratinjau={f.pratinjau} value={draft.rahasia[f.key] ?? ""} onChange={(v) => setSecret(f.key, v)} />
              ) : f.type === "bool" ? (
                <Field key={f.key} label={f.label}>
                  <Switch checked={Boolean(draft.konfigurasi[f.key])} onChange={(v) => setCfg(f.key, v)} label={draft.konfigurasi[f.key] ? "Ya" : "Tidak"} />
                </Field>
              ) : (
                <Field key={f.key} label={f.label} className={f.type === "url" ? "sm:col-span-2" : undefined}>
                  <Input
                    type={f.type === "number" ? "number" : f.type === "url" ? "url" : "text"}
                    value={String(draft.konfigurasi[f.key] ?? "")}
                    onChange={(e) => setCfg(f.key, f.type === "number" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value)}
                    onBlur={
                      KOORDINAT[f.key]
                        ? () => {
                            const h = normalKoordinat(draft.konfigurasi[f.key], KOORDINAT[f.key].maks);
                            if ("v" in h && h.v !== String(draft.konfigurasi[f.key] ?? "")) setCfg(f.key, h.v);
                          }
                        : undefined
                    }
                    inputMode={KOORDINAT[f.key] ? "decimal" : undefined}
                    placeholder={f.placeholder}
                    className={f.type === "url" ? "font-mono text-[13px]" : undefined}
                  />
                </Field>
              ),
            )}
          </FormGrid>

          {item.webhook_path && <WebhookUrl path={item.webhook_path} urlPublik={String(draft.konfigurasi.url_publik ?? "")} />}

          {item.kode === "WHATSAPP_BAILEYS" && <WaBaileysPanel aktif={item.aktif} />}

          {hasil && (
            <Alert tone={hasil.ok ? "success" : "danger"} title={hasil.ok ? "Koneksi berhasil" : "Koneksi gagal"}>
              <span className="flex items-center gap-2">
                {hasil.ok ? <CheckCircle2 className="size-4" /> : <XCircle className="size-4" />}
                {hasil.pesan} {hasil.durasi_ms ? `· ${hasil.durasi_ms} ms` : ""}
              </span>
            </Alert>
          )}
          {!hasil && item.uji_status && <p className="text-xs text-subtle">Hasil uji terakhir: {item.uji_status}</p>}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <p className="flex items-center gap-1.5 text-xs text-subtle">
              <ShieldCheck className="size-4" /> Kredensial disimpan terenkripsi & tercatat di audit log (tanpa nilainya).
            </p>
            <div className="flex gap-2">
              {dirty && (
                <Button variant="ghost" onClick={() => setDraft(toDraft(item))}>
                  Batalkan
                </Button>
              )}
              {item.bisa_uji !== false ? (
                <Button variant="outline" icon={<PlugZap />} onClick={onTest} loading={uji.isPending}>
                  Uji koneksi
                </Button>
              ) : (
                <span className="self-center text-xs text-subtle">Uji koneksi belum tersedia untuk integrasi ini</span>
              )}
              <Button icon={<Save />} onClick={onSave} loading={simpan.isPending} disabled={!dirty}>
                Simpan
              </Button>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

export function IntegrasiTab() {
  const { data, isLoading, error, refetch } = useIntegrasi();
  if (isLoading) return <Spinner />;
  if (error) return <ErrorState message={error instanceof ApiError ? error.message : "Gagal memuat"} onRetry={refetch} />;
  const aktif = data?.filter((i) => i.aktif).length ?? 0;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        <b className="text-fg">{aktif}</b> dari {data?.length ?? 0} integrasi aktif. Klik kartu untuk mengatur kredensial.
      </p>
      {data?.map((i) => <IntegrasiCard key={i.kode} item={i} />)}
    </div>
  );
}
