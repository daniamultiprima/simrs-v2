"use client";

/**
 * PENGATURAN NOTIFIKASI PERANGKAT (N2-30): aktif/nonaktif push di perangkat ini, jenis notifikasi,
 * daftar perangkat berlangganan, kirim uji — dan untuk Super Admin: status integrasi & bangkitkan kunci VAPID.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { BellOff, BellRing, KeyRound, Send, Smartphone, Trash2 } from "lucide-react";
import { ApiError, errorMessage } from "@/lib/api";
import { relatif } from "@/lib/format";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { Checkbox, Input, Switch } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { useConfirm } from "@/components/ui/confirm";
import { aktifkanPush, matikanPush, statusPushLokal, type StatusPushLokal } from "./push-klien";
import { useBangkitkanVapid, useCabutPerangkat, usePerangkatSaya, usePreferensiPush, useSimpanPreferensi, useStatusPushAdmin, useUjiPush } from "./api";

export function NotifikasiPerangkatDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { user, can } = useAuth();
  const bolehPush = can("notifikasi_push.terima");
  const admin = can("sistem.integrasi");
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Notifikasi perangkat" description="Pemberitahuan ke HP/PC ini: nilai kritis, konsul masuk, verifikasi CPPT, dokumen TTE, aktivasi RRT. Isi notifikasi tanpa data pasien." size="lg" dismissable>
      <div className="space-y-6">
        {user && bolehPush ? <PanelPengguna userId={user.id} aktifDialog={open} /> : <Alert tone="info">Akun Anda tidak memiliki izin menerima notifikasi perangkat.</Alert>}
        {admin && <PanelAdmin aktifDialog={open} />}
      </div>
    </Modal>
  );
}

function PanelPengguna({ userId, aktifDialog }: { userId: number; aktifDialog: boolean }) {
  const [lokal, setLokal] = useState<StatusPushLokal | null>(null);
  const [proses, setProses] = useState(false);
  const perangkat = usePerangkatSaya(aktifDialog);
  const pref = usePreferensiPush(aktifDialog);
  const simpanPref = useSimpanPreferensi();
  const cabut = useCabutPerangkat();
  const uji = useUjiPush();
  const confirm = useConfirm();

  const muatLokal = useCallback(() => {
    void statusPushLokal(userId).then(setLokal);
  }, [userId]);
  useEffect(() => {
    if (aktifDialog) muatLokal();
  }, [aktifDialog, muatLokal]);

  const ubah = async (aktif: boolean) => {
    setProses(true);
    try {
      if (aktif) {
        await aktifkanPush(userId);
        toast.success("Notifikasi perangkat ini aktif");
      } else {
        await matikanPush(userId);
        toast.success("Notifikasi perangkat ini dimatikan");
      }
    } catch (e) {
      if (e instanceof ApiError) toastGagal(e);
      else toast.error(e instanceof Error ? e.message : "Gagal mengubah notifikasi");
    } finally {
      setProses(false);
      muatLokal();
      void perangkat.refetch();
    }
  };

  const togglePref = (kode: string, aktif: boolean) => {
    const sekarang = (pref.data?.jenis ?? []).filter((j) => !j.aktif).map((j) => j.kode);
    const baru = aktif ? sekarang.filter((k) => k !== kode) : [...sekarang, kode];
    simpanPref.mutate(baru, { onError: (e) => toastGagal(e) });
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border border-border p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          {lokal?.berlangganan ? <BellRing className="mt-0.5 size-5 text-success" /> : <BellOff className="mt-0.5 size-5 text-muted" />}
          <div>
            <p className="font-semibold">Perangkat ini</p>
            <p className="text-xs text-muted">
              {!lokal
                ? "Memeriksa…"
                : !lokal.didukung
                  ? "Tidak didukung peramban ini (butuh HTTPS; di iOS pasang aplikasi ke Layar Utama lebih dulu)."
                  : lokal.izinPeramban === "denied"
                    ? "Izin notifikasi diblokir di peramban — ubah di pengaturan situs."
                    : lokal.berlangganan
                      ? "Notifikasi aktif untuk akun Anda di perangkat ini."
                      : "Notifikasi belum aktif di perangkat ini."}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Switch checked={Boolean(lokal?.berlangganan)} onChange={(v) => void ubah(v)} disabled={!lokal?.didukung || proses || lokal?.izinPeramban === "denied"} label={proses ? "Memproses…" : lokal?.berlangganan ? "Aktif" : "Nonaktif"} />
          <Button
            size="sm"
            variant="outline"
            icon={<Send />}
            loading={uji.isPending}
            disabled={!perangkat.data?.length}
            onClick={() =>
              uji.mutate(undefined, {
                onSuccess: (r) => toast.success(`Uji terkirim ke ${r.terkirim} dari ${r.perangkat} perangkat`),
                onError: (e) => toastGagal(e),
              })
            }
          >
            Kirim uji
          </Button>
        </div>
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold">Jenis notifikasi</h3>
        {pref.isLoading ? (
          <Spinner />
        ) : pref.error ? (
          <ErrorState message={errorMessage(pref.error)} onRetry={pref.refetch} />
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {pref.data?.jenis.map((j) => (
              <li key={j.kode} className="rounded-lg border border-border px-3 py-2">
                <Checkbox checked={j.aktif} disabled={j.wajib || simpanPref.isPending} onChange={(e) => togglePref(j.kode, e.target.checked)} label={j.label} />
                {j.wajib && <p className="mt-1 text-[11px] text-subtle">Wajib bagi anggota tim RRT.</p>}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold">Perangkat berlangganan</h3>
        {perangkat.isLoading ? (
          <Spinner />
        ) : perangkat.error ? (
          <ErrorState message={errorMessage(perangkat.error)} onRetry={perangkat.refetch} />
        ) : !perangkat.data?.length ? (
          <p className="text-sm text-muted">Belum ada perangkat.</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {perangkat.data.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                <Smartphone className="size-4 shrink-0 text-muted" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{p.perangkat ?? "Perangkat"}</p>
                  <p className="truncate text-xs text-subtle">
                    {p.layanan ?? "-"} · didaftarkan {relatif(p.updated_at)}
                    {p.terakhir_kirim_at ? ` · kirim terakhir ${relatif(p.terakhir_kirim_at)}` : ""}
                  </p>
                </div>
                {p.gagal_beruntun > 0 && <Badge tone="warning">Gagal {p.gagal_beruntun}×</Badge>}
                <Button
                  size="icon-sm"
                  variant="danger-ghost"
                  aria-label="Cabut perangkat"
                  loading={cabut.isPending && cabut.variables === p.id}
                  onClick={async () => {
                    if (!(await confirm({ title: "Cabut perangkat ini?", description: "Perangkat tidak akan menerima notifikasi lagi sampai diaktifkan ulang.", tone: "danger", confirmText: "Cabut" }))) return;
                    cabut.mutate(p.id, { onSuccess: () => { toast.success("Perangkat dicabut"); muatLokal(); }, onError: (e) => toastGagal(e) });
                  }}
                >
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function PanelAdmin({ aktifDialog }: { aktifDialog: boolean }) {
  const st = useStatusPushAdmin(aktifDialog);
  const bangkit = useBangkitkanVapid();
  const confirm = useConfirm();
  const [subject, setSubject] = useState("");
  const [ganti, setGanti] = useState(false);
  const [err, setErr] = useState<Record<string, string>>({});
  const d = st.data;
  const subjekEfektif = subject.trim() || d?.subject || "";
  const subjekValid = /^mailto:[^\s@]+@[^\s@]+$/i.test(subjekEfektif) || /^https:\/\/\S+$/i.test(subjekEfektif);
  const adaKunci = Boolean(d?.public_key && d?.kunci_privat_terisi);

  const jalankan = async () => {
    setErr({});
    if (!subjekValid) {
      setErr({ subject: "Isi kontak: mailto:alamat@rs.id atau https://…" });
      return;
    }
    if (adaKunci) {
      if (!ganti) {
        setErr({ ganti: 'Centang "ganti kunci" untuk merotasi kunci yang sudah ada' });
        return;
      }
      const ok = await confirm({ title: "Rotasi kunci VAPID?", description: "Semua perangkat yang berlangganan akan dicabut dan petugas harus mengaktifkan notifikasi ulang.", tone: "danger", confirmText: "Rotasi kunci" });
      if (!ok) return;
    }
    bangkit.mutate(
      { ganti, subject: subject.trim() || undefined },
      {
        onSuccess: (r) => {
          toast.success(r.dirotasi ? `Kunci dirotasi — ${r.langganan_dihapus} langganan lama dicabut` : "Kunci VAPID dibangkitkan");
          setGanti(false);
        },
        onError: (e) => toastGagal(e, { setFields: setErr }),
      },
    );
  };

  return (
    <section className="space-y-3 rounded-xl border border-dashed border-border-strong p-4">
      <div className="flex items-center gap-2">
        <KeyRound className="size-4 text-muted" />
        <h3 className="text-sm font-semibold">Konfigurasi server (Super Admin)</h3>
      </div>
      {st.isLoading ? (
        <Spinner />
      ) : st.error ? (
        <ErrorState message={errorMessage(st.error)} onRetry={st.refetch} />
      ) : d ? (
        <>
          <div className="flex flex-wrap gap-2 text-xs">
            <Badge tone={d.siap ? "success" : d.aktif ? "warning" : "neutral"}>{d.siap ? "Siap" : d.aktif ? "Aktif, belum lengkap" : "Nonaktif"}</Badge>
            <Badge tone="neutral">Mode {d.mode}</Badge>
            <Badge tone="info">{d.langganan} perangkat · {d.pengguna_berlangganan} akun</Badge>
            <Badge tone="primary">{d.terkirim_24j} terkirim / 24 jam</Badge>
          </div>
          {d.alasan && <Alert tone="warning">{d.alasan}</Alert>}
          <p className="text-xs text-muted">
            Aktifkan/nonaktifkan & mode DEV/PROD di Konsol Sistem → Integrasi → &quot;Notifikasi Push Aplikasi Petugas&quot;. Mode PROD hanya menerima layanan push resmi (FCM, Mozilla, Apple, WNS) lewat HTTPS.
          </p>
          <Field label="Kontak VAPID" hint={d.subject ? `Saat ini: ${d.subject}` : "mailto:alamat@rs.id atau https://situs-rs"} error={err.subject}>
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={d.subject ?? "mailto:it@rs-anda.id"} />
          </Field>
          {adaKunci && (
            <div>
              <Checkbox checked={ganti} onChange={(e) => setGanti(e.target.checked)} label="Ganti kunci (rotasi — semua perangkat harus berlangganan ulang)" />
              {err.ganti && <p className="mt-1 text-xs text-danger">{err.ganti}</p>}
            </div>
          )}
          <Button icon={<KeyRound />} variant={adaKunci ? "outline" : "primary"} loading={bangkit.isPending} onClick={() => void jalankan()}>
            {adaKunci ? "Bangkitkan ulang kunci VAPID" : "Bangkitkan kunci VAPID"}
          </Button>
        </>
      ) : null}
    </section>
  );
}
