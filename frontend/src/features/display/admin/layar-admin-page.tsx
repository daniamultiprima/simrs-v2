"use client";

/**
 * PENGATURAN → LAYAR INFORMASI (TV)
 *   Tab "Layar & Tautan"   : daftar layar + profil TV, salin tautan, kode QR, muat ulang semua layar
 *   Tab "Slide"            : pengumuman, edukasi, info obat, tarif, jam kunjung, gambar, video
 *   Tab "Pengaturan umum"  : teks berjalan, pengumuman penting, tema, interval, jam kunjung, dsb.
 * Semua perubahan langsung tampil di TV (realtime via socket) & tercatat di audit.
 */
import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Copy, ExternalLink, Eye, EyeOff, MonitorPlay, Pencil, Plus, QrCode as QrIcon, RefreshCw, Settings2, Trash2, Tv } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { PageHeader, Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { QrCode } from "@/components/media/qr-code";
import { tanggalJam } from "@/lib/format";
import { LAYAR, PANEL_LABEL, urlLayar } from "../meta";
import { JENIS_SLIDE_LABEL, usePengaturanLayar, useHapusProfil, useHapusSlide, useMuatUlangSemua, useProfilList, useSimpanSlide, useSlides, useUrutSlide, type ProfilLayar, type Slide } from "./api-admin";
import { SlideForm } from "./slide-form";
import { ProfilForm } from "./profil-form";
import { PengaturanUmum } from "./pengaturan-umum";

const useOrigin = () =>
  useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "",
  );

function salin(teks: string) {
  void navigator.clipboard
    ?.writeText(teks)
    .then(() => toast.success("Tautan disalin"))
    .catch(() => toast.error("Gagal menyalin — salin manual dari kolom tautan"));
}

function BarisTautan({ judul, sub, path, onQr }: { judul: string; sub?: string; path: string; onQr: () => void }) {
  const origin = useOrigin();
  const url = `${origin}${path}`;
  return (
    <div className="flex flex-col gap-2 border-b border-border py-3 last:border-0 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{judul}</p>
        {sub && <p className="text-xs text-subtle">{sub}</p>}
        <p className="truncate font-mono text-xs text-muted">{url}</p>
      </div>
      <div className="flex shrink-0 gap-1.5">
        <Button size="sm" variant="outline" icon={<Copy />} onClick={() => salin(url)}>
          Salin
        </Button>
        <Button size="sm" variant="outline" icon={<QrIcon />} onClick={onQr}>
          QR
        </Button>
        <a href={path} target="_blank" rel="noopener" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-strong px-2.5 text-sm font-semibold hover:bg-surface-2">
          <ExternalLink className="size-4" /> Buka
        </a>
      </div>
    </div>
  );
}

function TabLayar({ bisaKelola }: { bisaKelola: boolean }) {
  const { data: profil, isLoading, error, refetch } = useProfilList();
  const hapus = useHapusProfil();
  const muatUlang = useMuatUlangSemua();
  const confirm = useConfirm();
  const origin = useOrigin();
  const [qr, setQr] = useState<{ judul: string; path: string } | null>(null);
  const [edit, setEdit] = useState<ProfilLayar | "baru" | null>(null);

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card>
        <CardHeader
          icon={<Tv />}
          title="Profil TV"
          description="Satu profil per TV: filter poli/ruang, panel, tema, skala huruf. Ubah profil → TV terkait memuat ulang otomatis."
          actions={
            bisaKelola && (
              <Button size="sm" icon={<Plus />} onClick={() => setEdit("baru")}>
                Tambah
              </Button>
            )
          }
        />
        {isLoading ? (
          <Spinner />
        ) : error ? (
          <ErrorState message="Gagal memuat profil layar" onRetry={() => refetch()} />
        ) : !profil?.length ? (
          <EmptyState icon={<MonitorPlay />} title="Belum ada profil TV" description="Tambahkan profil untuk tiap TV (mis. Lobi, Poli Anak, Farmasi) agar opsinya tersimpan." />
        ) : (
          profil.map((p) => {
            const path = urlLayar(p.jenis, { profil: p.kode });
            const jenis = LAYAR.find((l) => l.jenis === p.jenis)?.label ?? p.jenis;
            const panel = p.jenis === "gabungan" ? ` · ${p.opsi.panel.map((x) => PANEL_LABEL[x]).join(", ")}` : "";
            return (
              <div key={p.id} className="flex items-start gap-2 border-b border-border last:border-0">
                <div className="min-w-0 flex-1">
                  <BarisTautan judul={p.nama} sub={`${jenis}${panel}${p.lokasi ? ` · ${p.lokasi}` : ""}${p.aktif ? "" : " · NONAKTIF"}`} path={path} onQr={() => setQr({ judul: p.nama, path })} />
                </div>
                {bisaKelola && (
                  <div className="flex shrink-0 gap-1 py-3">
                    <Button size="sm" variant="ghost" icon={<Pencil />} aria-label="Ubah" onClick={() => setEdit(p)} />
                    <Button
                      size="sm"
                      variant="danger-ghost"
                      icon={<Trash2 />}
                      aria-label="Hapus"
                      onClick={async () => {
                        if (await confirm({ title: `Hapus profil "${p.nama}"?`, description: "TV yang memakai profil ini akan kembali ke pengaturan bawaan.", tone: "danger", confirmText: "Hapus" })) await hapus.mutateAsync(p.id).catch(() => undefined); // toast oleh hook
                      }}
                    />
                  </div>
                )}
              </div>
            );
          })
        )}
      </Card>

      <Card>
        <CardHeader
          icon={<MonitorPlay />}
          title="Layar standar"
          description="Tautan tanpa profil (semua poli/ruang). Opsi dapat ditambahkan di URL, mis. ?tema=terang&skala=1.2."
          actions={
            bisaKelola && (
              <Button
                size="sm"
                variant="outline"
                icon={<RefreshCw />}
                loading={muatUlang.isPending}
                onClick={async () => {
                  if (await confirm({ title: "Muat ulang semua layar TV?", description: "Semua TV yang sedang menyala akan memuat ulang halaman (mis. setelah pembaruan aplikasi)." })) muatUlang.mutate();
                }}
              >
                Muat ulang semua TV
              </Button>
            )
          }
        />
        {LAYAR.map((l) => {
          const path = urlLayar(l.jenis, l.jenis === "gabungan" ? { panel: "antrean,jadwal,kamar" } : {});
          return <BarisTautan key={l.jenis} judul={l.label} sub={l.deskripsi} path={path} onQr={() => setQr({ judul: l.label, path })} />;
        })}
        <Alert tone="info" className="mt-3">
          Tips TV: buka tautan di Chrome mode kiosk <code>--kiosk --autoplay-policy=no-user-gesture-required</code> agar layar penuh &amp; suara panggilan langsung aktif. Layar menyesuaikan 1920×1080,
          1366×768, maupun posisi potret.
        </Alert>
      </Card>

      <Modal open={!!qr} onOpenChange={(o) => !o && setQr(null)} title={qr?.judul ?? ""} description="Pindai dengan ponsel / perangkat TV untuk membuka layar ini." size="sm">
        {qr && (
          <div className="flex flex-col items-center gap-3">
            <QrCode value={`${origin}${qr.path}`} size={240} className="rounded-lg p-3" />
            <p className="break-all text-center font-mono text-xs text-muted">{`${origin}${qr.path}`}</p>
            <Button size="sm" variant="outline" icon={<Copy />} onClick={() => salin(`${origin}${qr.path}`)}>
              Salin tautan
            </Button>
          </div>
        )}
      </Modal>
      {edit && <ProfilForm profil={edit === "baru" ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function TabSlide({ bisaKelola }: { bisaKelola: boolean }) {
  const { data, isLoading, error, refetch } = useSlides();
  const durasiBawaan = usePengaturanLayar().data?.interval_slide ?? 12;
  const hapus = useHapusSlide();
  const urut = useUrutSlide();
  const simpan = useSimpanSlide();
  const confirm = useConfirm();
  const [edit, setEdit] = useState<Slide | "baru" | null>(null);
  const slides = data ?? [];

  const pindah = (i: number, arah: -1 | 1) => {
    const j = i + arah;
    if (j < 0 || j >= slides.length) return;
    const ids = slides.map((s) => s.id);
    [ids[i], ids[j]] = [ids[j], ids[i]];
    urut.mutate(ids);
  };

  return (
    <Card>
      <CardHeader
        icon={<MonitorPlay />}
        title="Slide informasi"
        description="Diputar bergilir sesuai urutan di layar Informasi & panel informasi layar gabungan. Teks polos, gambar unggahan, atau video YouTube / MP4."
        actions={
          <div className="flex gap-2">
            <a href="/display/informasi" target="_blank" rel="noopener" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-strong px-2.5 text-sm font-semibold hover:bg-surface-2">
              <ExternalLink className="size-4" /> Pratinjau
            </a>
            {bisaKelola && (
              <Button size="sm" icon={<Plus />} onClick={() => setEdit("baru")}>
                Tambah slide
              </Button>
            )}
          </div>
        }
      />
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorState message="Gagal memuat slide" onRetry={() => refetch()} />
      ) : !slides.length ? (
        <EmptyState icon={<MonitorPlay />} title="Belum ada slide" description="Tambahkan pengumuman, tarif layanan umum, edukasi kesehatan, atau video promosi kesehatan." />
      ) : (
        <ul className="divide-y divide-border">
          {slides.map((s, i) => (
            <li key={s.id} className="flex items-center gap-3 py-3">
              {bisaKelola && (
                <div className="flex flex-col">
                  <Button size="sm" variant="ghost" icon={<ArrowUp />} aria-label="Naikkan" disabled={i === 0 || urut.isPending} onClick={() => pindah(i, -1)} />
                  <Button size="sm" variant="ghost" icon={<ArrowDown />} aria-label="Turunkan" disabled={i === slides.length - 1 || urut.isPending} onClick={() => pindah(i, 1)} />
                </div>
              )}
              <div className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-lg bg-surface-2 px-1 text-center text-[10px] leading-tight text-subtle">
                {s.gambar_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={s.gambar_url} alt="" className="size-full object-cover" />
                ) : (
                  JENIS_SLIDE_LABEL[s.jenis].split(" ")[0]
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{s.judul}</p>
                <p className="truncate text-xs text-subtle">
                  {JENIS_SLIDE_LABEL[s.jenis]} · {s.durasi_detik} detik
                  {s.layar?.length ? ` · hanya: ${s.layar.join(", ")}` : ""}
                  {s.mulai || s.selesai ? ` · tayang ${s.mulai ? tanggalJam(s.mulai) : "…"} s.d. ${s.selesai ? tanggalJam(s.selesai) : "…"}` : ""}
                </p>
              </div>
              <Badge tone={s.aktif ? "success" : "neutral"}>{s.aktif ? "Aktif" : "Nonaktif"}</Badge>
              {bisaKelola && (
                <div className="flex shrink-0 gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={s.aktif ? <EyeOff /> : <Eye />}
                    aria-label={s.aktif ? "Nonaktifkan" : "Aktifkan"}
                    disabled={simpan.isPending}
                    onClick={() => simpan.mutate({ id: s.id, data: { ...s, aktif: !s.aktif } })}
                  />
                  <Button size="sm" variant="ghost" icon={<Pencil />} aria-label="Ubah" onClick={() => setEdit(s)} />
                  <Button
                    size="sm"
                    variant="danger-ghost"
                    icon={<Trash2 />}
                    aria-label="Hapus"
                    onClick={async () => {
                      if (await confirm({ title: `Hapus slide "${s.judul}"?`, tone: "danger", confirmText: "Hapus" })) await hapus.mutateAsync(s.id).catch(() => undefined); // toast oleh hook
                    }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {edit && <SlideForm slide={edit === "baru" ? null : edit} durasiBawaan={durasiBawaan} urutanBaru={(slides.at(-1)?.urutan ?? 0) + 10} onClose={() => setEdit(null)} />}
    </Card>
  );
}

export function LayarAdminPage() {
  const { can } = useAuth();
  const bisaKelola = can("layar_informasi.kelola") || can("pengaturan.ubah");
  const [state, setState] = useUrlState({ tab: "layar" });

  if (!bisaKelola) {
    return <EmptyState icon={<Tv />} title="Tidak ada akses" description='Pengelolaan layar informasi memerlukan izin "Layar Informasi (TV) · kelola" atau "Pengaturan · ubah".' />;
  }

  return (
    <>
      <PageHeader title="Layar Informasi (TV)" description="Antrean, farmasi, jadwal dokter, ketersediaan kamar, IGD, dan pengumuman — tampil realtime di TV tanpa data pribadi pasien." />
      <Tabs
        value={state.tab}
        onValueChange={(tab) => setState({ tab })}
        items={[
          { value: "layar", label: "Layar & Tautan", icon: <Tv /> },
          { value: "slide", label: "Slide & Pengumuman", icon: <MonitorPlay /> },
          { value: "umum", label: "Pengaturan Umum", icon: <Settings2 /> },
        ]}
      >
        <TabPanel value="layar">
          <TabLayar bisaKelola={bisaKelola} />
        </TabPanel>
        <TabPanel value="slide">
          <TabSlide bisaKelola={bisaKelola} />
        </TabPanel>
        <TabPanel value="umum">
          <PengaturanUmum />
        </TabPanel>
      </Tabs>
    </>
  );
}
