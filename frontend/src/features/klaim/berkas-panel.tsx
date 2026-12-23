"use client";

/**
 * BERKAS KLAIM ELEKTRONIK per kunjungan (P1-01) — dipakai di detail klaim & worklist /klaim/berkas.
 *
 * Alur Manual WS E-Klaim 5.8: new_claim (grouping) → bangkitkan berkas dari RME/tagihan →
 * file_upload per file_class (hanya saat klaim GROUPED, sebelum claim_final) → file_get untuk
 * rekonsiliasi → claim_final → get_claim_status · claim_print.
 * Kelengkapan berkas wajib ikut diperiksa di audit pra-kirim (gerbang_berkas).
 */
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { CheckCircle2, CircleDashed, CloudCheck, CloudUpload, Eye, FilePlus2, KeyRound, Printer, RefreshCw, Trash2, Upload, Wand2, XCircle } from "lucide-react";
import { ApiError, errorMessage } from "@/lib/api";
import { downloadFromApi } from "@/lib/download";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Alert, ErrorState, Skeleton } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { DataTable } from "@/components/ui/data-table";
import { MediaViewer } from "@/components/media/media-viewer-lazy";
import { formatBytes } from "@/components/media/fetch-file";
import type { MediaFile } from "@/components/media/types";
import {
  FILE_CLASS,
  STATUS_BERKAS,
  SUMBER_BERKAS,
  labelFileClass,
  statusInfo,
  useBerkasKlaim,
  useKlaimElAksi,
  usePengaturanKlaimElektronik,
  useUnggahBerkasKlaim,
  type BerkasKlaim,
  type BerkasKlaimInfo,
  type HasilBangkitkan,
  type HasilKirim,
  type HasilSinkron,
  type StatusKlaimBpjs,
} from "./api";

const LIHAT = ["klaim.lihat", "klaim.koding", "klaim.kelola"];
const UBAH = ["klaim.koding", "klaim.kelola"];
/** Status klaim yang sudah melewati claim_final → claim_print tersedia. */
const SUDAH_FINAL = ["FINAL", "TERKIRIM", "LAYAK", "PENDING", "DISPUTE", "TIDAK_LAYAK", "DIBAYAR"];

const mimeBerkas = (nama: string) => (/\.png$/i.test(nama) ? "image/png" : /\.jpe?g$/i.test(nama) ? "image/jpeg" : "application/pdf");
export const fileBerkas = (b: BerkasKlaim): MediaFile => ({
  url: `/api/v1/klaim-elektronik/berkas/${b.id}/unduh`,
  name: b.nama_berkas,
  mime: mimeBerkas(b.nama_berkas),
  caption: `${labelFileClass(b.file_class)} · ${b.judul}`,
});

export function BerkasKlaimPanel({ kunjunganId }: { kunjunganId: number }) {
  const { can } = useAuth();
  const { data, isLoading, error, refetch } = useBerkasKlaim(kunjunganId);
  const aksi = useKlaimElAksi();
  const confirm = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  const [bangkit, setBangkit] = useState(false);
  const [unggah, setUnggah] = useState(false);
  const [sinkron, setSinkron] = useState<HasilSinkron | null>(null);
  const [lihat, setLihat] = useState<BerkasKlaim | null>(null);

  if (isLoading) {
    return (
      <Card>
        <Skeleton className="h-6 w-56" />
        <Skeleton className="mt-4 h-24 w-full" />
      </Card>
    );
  }
  if (error || !data) {
    return (
      <Card>
        <CardHeader icon={<CloudUpload />} title="Berkas klaim elektronik" />
        {error instanceof ApiError && error.status === 400 ? <Alert tone="info">{error.message}</Alert> : <ErrorState message={errorMessage(error)} error={error} onRetry={refetch} />}
      </Card>
    );
  }

  const bolehUbah = can(...UBAH) && data.boleh_ubah;
  const pulang = data.kunjungan.status === "SELESAI";
  const antre = data.berkas.filter((b) => b.status === "SIAP" || b.status === "GAGAL");

  const jalan = async <T,>(kunci: string, path: string, body?: unknown, method?: "POST" | "DELETE"): Promise<T | null> => {
    setBusy(kunci);
    try {
      return (await aksi.mutateAsync({ path, body, method })) as T;
    } catch (e) {
      toastGagal(e);
      return null;
    } finally {
      setBusy(null);
    }
  };

  const kirimSemua = async () => {
    const r = await jalan<HasilKirim>("kirim", `/klaim-elektronik/${kunjunganId}/berkas/kirim`, {});
    if (!r) return;
    const gagal = r.hasil.filter((h) => h.status !== "TERUNGGAH");
    if (!r.jumlah) toast.info("Tidak ada berkas yang perlu diunggah");
    else if (!gagal.length) toast.success(`${r.berhasil} berkas terunggah ke E-Klaim`);
    else
      toast.error(`${r.berhasil} dari ${r.jumlah} berkas terunggah`, {
        description: gagal.map((g) => `${labelFileClass(g.file_class)}: ${g.pesan ?? "gagal"}`).join("\n"),
        classNames: { description: "whitespace-pre-line" },
        duration: 10_000,
      });
  };

  const kirimSatu = async (b: BerkasKlaim) => {
    if (await jalan(`kirim-${b.id}`, `/klaim-elektronik/berkas/${b.id}/kirim`)) toast.success(`${labelFileClass(b.file_class)} terunggah ke E-Klaim`);
  };

  const hapus = async (b: BerkasKlaim) => {
    const ok = await confirm({
      title: `Hapus berkas "${b.judul}"?`,
      description: b.eklaim_file_id ? "Berkas juga dihapus dari E-Klaim (file_delete). Riwayat tetap tersimpan." : "Berkas ditandai dihapus; riwayat tetap tersimpan.",
      tone: "danger",
      confirmText: "Hapus",
    });
    if (ok && (await jalan(`hapus-${b.id}`, `/klaim-elektronik/berkas/${b.id}`, undefined, "DELETE"))) toast.success("Berkas dihapus");
  };

  const rekonsiliasi = async () => {
    const r = await jalan<HasilSinkron>("sinkron", `/klaim-elektronik/${kunjunganId}/berkas/sinkron`);
    if (r) setSinkron(r);
  };

  const cekStatus = async () => {
    const r = await jalan<StatusKlaimBpjs>("status", `/klaim-elektronik/${kunjunganId}/status-bpjs`);
    if (r) toast.success(`Status klaim di BPJS: ${r.nama ?? r.kode ?? "tidak ada keterangan"}`);
  };

  const cetak = async () => {
    setBusy("cetak");
    try {
      await downloadFromApi(`/klaim-elektronik/${kunjunganId}/cetak-klaim`, undefined, `klaim_${data.kunjungan.no_sep ?? kunjunganId}.pdf`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card>
      <CardHeader
        icon={<CloudUpload />}
        title="Berkas klaim elektronik"
        description="Berkas pendukung E-Klaim per kelas berkas — dibangkitkan dari RME & tagihan, diunggah setelah grouping dan sebelum klaim difinalkan."
        actions={data.lengkap ? <Badge tone="success">Lengkap</Badge> : <Badge tone="warning">Belum lengkap</Badge>}
      />

      <div className="space-y-3">
        {!data.eklaim_aktif && <EklaimNonaktif />}
        {!pulang && <Alert tone="warning">Pasien belum dipulangkan — berkas dibangkitkan setelah kunjungan selesai.</Alert>}
        {!data.boleh_ubah && (
          <Alert tone="info">
            Klaim berstatus <b>{statusInfo(data.klaim_status).label}</b> — berkas tidak dapat diubah setelah klaim difinalkan. Buka ulang koding bila perlu mengganti berkas.
          </Alert>
        )}
        {data.eklaim_aktif && data.boleh_ubah && !data.boleh_unggah && antre.length > 0 && (
          <Alert tone="info">Unggah ke E-Klaim tersedia setelah klaim di-grouping (status &quot;Sudah grouping&quot;) dan sebelum difinalkan.</Alert>
        )}
        {data.pengaturan.unggah_otomatis && data.eklaim_aktif && <p className="text-xs text-muted">Unggah otomatis aktif: berkas dibangkitkan & diunggah begitu grouping berhasil; unggahan gagal dicoba ulang otomatis.</p>}
      </div>

      {/* Kelengkapan berkas wajib */}
      <div className="mt-4">
        <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">Berkas wajib ({data.eklaim_aktif ? "harus terunggah" : "harus ada"})</p>
        {data.wajib.length ? (
          <ul className="flex flex-wrap gap-2">
            {data.wajib.map((w) => (
              <li
                key={w.file_class}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold",
                  w.terunggah ? "border-success/30 bg-success-soft text-success" : w.ada ? "border-primary-200 bg-primary-soft text-primary-700 dark:border-primary-800 dark:text-primary-300" : "border-danger/30 bg-danger-soft text-danger",
                )}
                title={w.terunggah ? "Terunggah ke E-Klaim" : w.ada ? "Sudah ada, belum terunggah" : "Belum ada"}
              >
                {w.terunggah ? <CloudCheck className="size-3.5" /> : w.ada ? <CheckCircle2 className="size-3.5" /> : <XCircle className="size-3.5" />}
                {labelFileClass(w.file_class)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">Tidak ada kelas berkas wajib untuk kunjungan ini.</p>
        )}
      </div>

      {/* Status di BPJS & cetak */}
      {data.kunjungan.no_sep && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-2 px-3 py-2 text-sm">
          <span className="min-w-0">
            Status di BPJS:{" "}
            {data.status_bpjs ? (
              <>
                <b>{data.status_bpjs.nama ?? data.status_bpjs.kode}</b> <span className="text-xs text-muted">(dicek {tanggalJam(data.status_bpjs.dicek_at)})</span>
              </>
            ) : (
              <span className="text-muted">belum dicek</span>
            )}
          </span>
          <span className="flex flex-wrap gap-2">
            {can(...LIHAT) && (
              <Button size="sm" variant="outline" icon={<RefreshCw />} loading={busy === "status"} onClick={cekStatus}>
                Cek status BPJS
              </Button>
            )}
            {can(...LIHAT) && SUDAH_FINAL.includes(data.klaim_status) && (
              <Button size="sm" variant="outline" icon={<Printer />} loading={busy === "cetak"} onClick={cetak}>
                Cetak klaim (E-Klaim)
              </Button>
            )}
          </span>
        </div>
      )}

      {/* Aksi */}
      {bolehUbah && (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button icon={<Wand2 />} disabled={!pulang} onClick={() => setBangkit(true)}>
            Bangkitkan berkas
          </Button>
          <Button variant="outline" icon={<FilePlus2 />} onClick={() => setUnggah(true)}>
            Unggah manual
          </Button>
          {data.boleh_unggah && (
            <Button variant="secondary" icon={<Upload />} disabled={!antre.length} loading={busy === "kirim"} onClick={kirimSemua}>
              Kirim ke E-Klaim{antre.length ? ` (${antre.length})` : ""}
            </Button>
          )}
          {data.eklaim_aktif && data.kunjungan.no_sep && (
            <Button variant="ghost" icon={<RefreshCw />} loading={busy === "sinkron"} onClick={rekonsiliasi}>
              Rekonsiliasi E-Klaim
            </Button>
          )}
        </div>
      )}

      <div className="mt-4 -mx-5">
        <DataTable<BerkasKlaim>
          rows={data.berkas}
          rowKey={(b) => b.id}
          empty={<p className="px-5 py-6 text-center text-sm text-muted">Belum ada berkas. {bolehUbah && pulang ? "Klik \"Bangkitkan berkas\" untuk membuat PDF dari RME & tagihan." : ""}</p>}
          columns={[
            {
              key: "berkas",
              header: "Berkas",
              cell: (b) => (
                <div className="min-w-0">
                  <p className="font-semibold">{labelFileClass(b.file_class)}</p>
                  <p className="truncate text-xs text-muted" title={b.judul}>{b.judul}</p>
                </div>
              ),
            },
            { key: "sumber", header: "Sumber", cell: (b) => <Badge tone={b.sumber === "TTE" ? "success" : b.sumber === "UNGGAH" ? "info" : "neutral"}>{SUMBER_BERKAS[b.sumber] ?? b.sumber}</Badge>, hideOnMobile: true },
            {
              key: "status",
              header: "Status",
              cell: (b) => (
                <div>
                  <Badge tone={STATUS_BERKAS[b.status].tone} dot>{STATUS_BERKAS[b.status].label}</Badge>
                  {b.status === "TERUNGGAH" && b.upload_dc_bpjs === 1 && <p className="mt-1 text-xs text-success">Diteruskan ke Data Center BPJS</p>}
                  {b.status === "GAGAL" && (
                    <p className="mt-1 max-w-xs text-xs text-danger">
                      {b.pesan}
                      {b.coba_lagi_at ? ` · coba ulang ${tanggalJam(b.coba_lagi_at)}` : b.percobaan ? ` · ${b.percobaan}× gagal, perlu tindakan petugas` : ""}
                    </p>
                  )}
                </div>
              ),
            },
            { key: "ukuran", header: "Ukuran", cell: (b) => formatBytes(Number(b.ukuran)), className: "tabular whitespace-nowrap text-xs", hideOnMobile: true },
            { key: "dibuat", header: "Dibuat", cell: (b) => <div className="text-xs"><p>{tanggalJam(b.created_at)}</p><p className="text-muted">{b.pembuat_nama ?? "Sistem"}</p></div>, hideOnMobile: true },
            {
              key: "aksi",
              header: "",
              align: "right",
              cell: (b) => (
                <div className="flex justify-end gap-1">
                  <Button size="icon-sm" variant="ghost" aria-label="Lihat berkas" title="Lihat" onClick={() => setLihat(b)}><Eye /></Button>
                  {bolehUbah && data.boleh_unggah && (b.status === "SIAP" || b.status === "GAGAL") && (
                    <Button size="icon-sm" variant="ghost" aria-label="Unggah ke E-Klaim" title="Unggah ke E-Klaim" loading={busy === `kirim-${b.id}`} onClick={() => kirimSatu(b)}><Upload /></Button>
                  )}
                  {bolehUbah && b.status !== "MENGUNGGAH" && (
                    <Button size="icon-sm" variant="danger-ghost" aria-label="Hapus berkas" title="Hapus" loading={busy === `hapus-${b.id}`} onClick={() => hapus(b)}><Trash2 /></Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      </div>

      {data.riwayat.length > 0 && (
        <details className="group mt-4">
          <summary className="cursor-pointer text-sm font-semibold text-muted hover:text-fg">Riwayat berkas diganti / dihapus ({data.riwayat.length})</summary>
          <ul className="mt-2 space-y-1.5">
            {data.riwayat.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-1.5 text-xs">
                <span className="min-w-0">
                  <b>{labelFileClass(b.file_class)}</b> · {b.judul} <span className="text-muted">({tanggalJam(b.created_at)})</span>
                </span>
                <span className="flex items-center gap-2">
                  <Badge tone="neutral">{STATUS_BERKAS[b.status].label}</Badge>
                  <Button size="icon-sm" variant="ghost" aria-label="Lihat berkas" onClick={() => setLihat(b)}><Eye /></Button>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {bangkit && <BangkitkanModal kunjunganId={kunjunganId} onClose={() => setBangkit(false)} />}
      {unggah && <UnggahModal kunjunganId={kunjunganId} onClose={() => setUnggah(false)} />}
      <SinkronModal hasil={sinkron} berkas={data} onClose={() => setSinkron(null)} />
      <MediaViewer files={lihat ? [fileBerkas(lihat)] : []} open={Boolean(lihat)} onOpenChange={(o) => !o && setLihat(null)} />
    </Card>
  );
}

/** E-Klaim belum dikonfigurasi (dev / RS belum aktivasi): fitur lokal tetap jalan. */
function EklaimNonaktif() {
  const { can } = useAuth();
  return (
    <Alert tone="info" title="E-Klaim belum aktif">
      Berkas tetap dapat dibangkitkan, dilihat, dan diperiksa kelengkapannya. Unggah ke E-Klaim, rekonsiliasi, status BPJS, dan cetak klaim tersedia setelah integrasi E-Klaim diaktifkan.
      {can("sistem.integrasi") && (
        <Link href="/sistem?tab=integrasi" className="mt-2 block w-fit">
          <Button size="sm" variant="outline" icon={<KeyRound />}>Atur di Konsol Sistem</Button>
        </Link>
      )}
    </Alert>
  );
}

/** Pilih jenis berkas yang dibangkitkan (bawaan: semua). */
function BangkitkanModal({ kunjunganId, onClose }: { kunjunganId: number; onClose: () => void }) {
  const pg = usePengaturanKlaimElektronik();
  const aksi = useKlaimElAksi();
  const [pilih, setPilih] = useState<Set<string> | null>(null);
  const jenis = pg.data?._opsi.jenis ?? [];
  const terpilih = pilih ?? new Set(jenis.filter((j) => j.jenis !== "SEP" || pg.data?.sertakan_sep).map((j) => j.jenis));

  const submit = async () => {
    try {
      const semua = terpilih.size === jenis.length;
      const r = (await aksi.mutateAsync({ path: `/klaim-elektronik/${kunjunganId}/berkas/bangkitkan`, body: semua ? {} : { jenis: [...terpilih] } })) as HasilBangkitkan;
      const n = (h: string) => r.filter((x) => x.hasil === h).length;
      const ringkas = [n("BARU") && `${n("BARU")} berkas baru`, n("SAMA") && `${n("SAMA")} tidak berubah`, n("TIDAK_ADA_DATA") && `${n("TIDAK_ADA_DATA")} tanpa data sumber`].filter(Boolean).join(" · ");
      toast.success("Berkas dibangkitkan", { description: ringkas || undefined });
      onClose();
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Bangkitkan berkas klaim"
      description="PDF dirender server dari RME, hasil penunjang, resep, dan tagihan. Berkas yang isinya tidak berubah tidak dibuat ulang; versi lama diganti (dan dihapus dari E-Klaim bila sudah terunggah)."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button icon={<Wand2 />} loading={aksi.isPending} disabled={!terpilih.size} onClick={submit}>Bangkitkan ({terpilih.size})</Button>
        </>
      }
    >
      {pg.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : pg.error ? (
        <ErrorState message={errorMessage(pg.error)} error={pg.error} onRetry={() => pg.refetch()} />
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {jenis.map((j) => (
            <li key={j.jenis} className="rounded-xl border border-border px-3 py-2">
              <Checkbox
                checked={terpilih.has(j.jenis)}
                onChange={(e) => {
                  const s = new Set(terpilih);
                  if (e.target.checked) s.add(j.jenis);
                  else s.delete(j.jenis);
                  setPilih(s);
                }}
                label={
                  <span>
                    <span className="font-semibold">{j.nama}</span>
                    <span className="block text-xs text-muted">Kelas berkas: {labelFileClass(j.file_class)}</span>
                  </span>
                }
              />
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

/** Unggahan manual: scan kartu identitas, surat kematian, dokumen KIPI, dll. (PDF / gambar ≤ 10 MB). */
function UnggahModal({ kunjunganId, onClose }: { kunjunganId: number; onClose: () => void }) {
  const unggah = useUnggahBerkasKlaim(kunjunganId);
  const [fileClass, setFileClass] = useState("");
  const [judul, setJudul] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!fileClass) e.file_class = "Pilih kelas berkas";
    if (!file) e.file = "Pilih berkas PDF / gambar";
    else if (file.size > 10 * 1024 * 1024) e.file = "Ukuran maksimal 10 MB";
    setErr(e);
    if (Object.keys(e).length || !file) return;
    const fd = new FormData();
    fd.append("file", file);
    fd.append("file_class", fileClass);
    if (judul.trim()) fd.append("judul", judul.trim());
    try {
      await unggah.mutateAsync(fd);
      toast.success("Berkas diunggah");
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr, label: { file_class: "Kelas berkas" } });
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Unggah berkas pendukung"
      description="Untuk berkas yang tidak dapat dibangkitkan otomatis (scan kartu identitas, surat kematian, dokumen KIPI, bebas biaya)."
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" icon={<Upload />} loading={unggah.isPending}>Unggah</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Kelas berkas (file_class E-Klaim)" required error={err.file_class}>
          <Select value={fileClass} onChange={(e) => setFileClass(e.target.value)} placeholder="— Pilih —" options={FILE_CLASS.map((c) => ({ value: c, label: labelFileClass(c) }))} />
        </Field>
        <Field label="Judul" error={err.judul} hint="Opsional — bawaan nama berkas">
          <Input value={judul} maxLength={200} onChange={(e) => setJudul(e.target.value)} />
        </Field>
        <Field label="Berkas" required error={err.file} hint="PDF, PNG, atau JPG — maksimal 10 MB">
          <Input type="file" accept="application/pdf,image/png,image/jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
      </div>
    </Modal>
  );
}

/** Hasil rekonsiliasi file_get: berkas di E-Klaim vs catatan SIMRS. */
function SinkronModal({ hasil, berkas, onClose }: { hasil: HasilSinkron | null; berkas: BerkasKlaimInfo; onClose: () => void }) {
  const semua = [...berkas.berkas, ...berkas.riwayat];
  return (
    <Modal open={Boolean(hasil)} onOpenChange={(o) => !o && onClose()} size="lg" title="Rekonsiliasi berkas E-Klaim" description="Daftar berkas yang tersimpan di E-Klaim untuk SEP ini (file_get)." footer={<Button onClick={onClose}>Tutup</Button>}>
      {hasil && (
        <div className="space-y-4">
          {hasil.tidak_ditemukan.length > 0 && (
            <Alert tone="warning" title={`${hasil.tidak_ditemukan.length} berkas tidak ditemukan di E-Klaim`}>
              {hasil.tidak_ditemukan.map((id) => semua.find((b) => b.id === id)).filter(Boolean).map((b) => labelFileClass(b!.file_class)).join(", ")} — ditandai gagal dan dijadwalkan unggah ulang.
            </Alert>
          )}
          {hasil.eklaim.length ? (
            <ul className="space-y-2">
              {hasil.eklaim.map((f) => (
                <li key={f.file_id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-3 py-2 text-sm">
                  <span className="min-w-0">
                    <b>{labelFileClass(f.file_class)}</b> · <span className="break-all">{f.file_name}</span>
                    {f.file_size ? <span className="text-xs text-muted"> ({formatBytes(f.file_size)})</span> : null}
                    {f.dc_pesan && <span className="block text-xs text-muted">Data Center BPJS: {f.dc_pesan}</span>}
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    {f.upload_dc_bpjs ? <Badge tone="success">Di Data Center BPJS</Badge> : <Badge tone="neutral">Belum di Data Center</Badge>}
                    {f.dikenal ? <Badge tone="primary">Tercatat SIMRS</Badge> : <Badge tone="warning"><CircleDashed className="size-3" /> Tidak tercatat</Badge>}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Belum ada berkas di E-Klaim untuk SEP ini.</p>
          )}
        </div>
      )}
    </Modal>
  );
}
