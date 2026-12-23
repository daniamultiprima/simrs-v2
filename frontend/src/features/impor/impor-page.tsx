"use client";

/**
 * IMPOR DATA MASSAL — /impor
 *
 * Alur: pilih jenis data → unduh templat (Excel/CSV) → isi → unggah →
 *   1. Periksa      : validasi per baris (skema yang sama dengan formulir) tanpa menyimpan
 *   2. Uji coba     : dijalankan penuh di dalam transaksi lalu DIBATALKAN (dry-run)
 *   3. Proses impor : disimpan dalam satu transaksi; laporan hasil per baris bisa diunduh
 *
 * Backend: modules/impor (izin impor.proses + izin modul tujuan, audit, riwayat).
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, Download, ExternalLink, FileSpreadsheet, FileUp, FlaskConical, History, MapPinned, ShieldCheck, Upload, XCircle } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { downloadFromApi, hariIni } from "@/lib/download";
import { exportCsv } from "@/lib/export-csv";
import { angka, tanggalJam } from "@/lib/format";
import { cn } from "@/lib/cn";
import { PageHeader, Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, type Tone } from "@/components/ui/badge";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { FileDropzone } from "@/components/media/file-dropzone";
import { useConfirm } from "@/components/ui/confirm";

type Kolom = { key: string; label: string; tipe: string; wajib: boolean; ket: string | null; contoh: string | null };
type Jenis = { kode: string; nama: string; keterangan: string; maks_baris: number; perlu_tanggal: boolean; kolom: Kolom[]; boleh: boolean };
type Katalog = { jenis: Jenis[]; tautan: { kode: string; nama: string; keterangan: string; href: string }[]; maks_mb: number };
type Galat = { baris: number; kolom: string | null; pesan: string };
type Ringkasan = {
  nama_berkas: string;
  format: string;
  encoding: string | null;
  pemisah: string | null;
  baris_header: number;
  kolom_dikenali: string[];
  kolom_diabaikan: string[];
  total: number;
  valid: number;
  tidak_valid: number;
  galat_berkas: string[];
  galat: Galat[];
};
type Periksa = Ringkasan & { galat_terpotong: boolean; pratinjau: { baris: number; data: Record<string, string>; valid: boolean; galat: Record<string, string> }[] };
type Hasil = Ringkasan & {
  status: "SELESAI" | "UJI_OK" | "DITOLAK" | "GAGAL";
  pesan: string | null;
  uji: boolean;
  tambah: number;
  ubah: number;
  lewati: number;
  gagal: number;
  durasi_ms: number | null;
  baris: { baris: number; status: string; pesan: string | null; ref?: string | null }[];
};
type Riwayat = { id: number; jenis: string; nama_berkas: string; format: string; encoding: string | null; mode: string; uji: number; total: number; tambah: number; ubah: number; lewati: number; gagal: number; status: string; created_at: string; pengguna_nama: string | null };

const STATUS: Record<string, { label: string; tone: Tone }> = {
  SELESAI: { label: "Selesai", tone: "success" },
  UJI_OK: { label: "Uji coba OK", tone: "info" },
  DITOLAK: { label: "Ditolak", tone: "warning" },
  GAGAL: { label: "Gagal", tone: "danger" },
  TAMBAH: { label: "Ditambah", tone: "success" },
  UBAH: { label: "Diperbarui", tone: "info" },
  LEWATI: { label: "Dilewati", tone: "neutral" },
};

export function ImporPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const katalog = useQuery({ queryKey: ["impor", "katalog"], queryFn: () => api.get<Katalog>("/impor") });
  const riwayat = useQuery({ queryKey: ["impor", "riwayat"], queryFn: () => api.get<Riwayat[]>("/impor/riwayat", { limit: 20 }) });
  const [kode, setKode] = useState<string>("");
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<"tambah" | "tambah_ubah">("tambah");
  const [tanggal, setTanggal] = useState(`${new Date().getFullYear()}-01-01`);
  const [lewati, setLewati] = useState(false);
  const [busy, setBusy] = useState<"" | "periksa" | "uji" | "proses">("");
  const [cek, setCek] = useState<Periksa | null>(null);
  const [hasil, setHasil] = useState<Hasil | null>(null);

  const jenis = useMemo(() => katalog.data?.jenis.find((j) => j.kode === kode) ?? null, [katalog.data, kode]);

  const pilih = (k: string) => {
    setKode(k);
    setFile(null);
    setCek(null);
    setHasil(null);
    setMode("tambah");
  };

  const form = (extra: Record<string, string> = {}) => {
    const fd = new FormData();
    fd.append("berkas", file!);
    fd.append("mode", mode);
    if (jenis?.perlu_tanggal) fd.append("tanggal", tanggal);
    fd.append("lewati_galat", String(lewati));
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
    return fd;
  };

  const periksa = async () => {
    if (!file || !jenis) return;
    setBusy("periksa");
    setHasil(null);
    try {
      setCek(await api.upload<Periksa>(`/impor/${jenis.kode}/periksa`, form()));
    } catch (e) {
      setCek(null);
      toastGagal(e);
    } finally {
      setBusy("");
    }
  };

  const proses = async (uji: boolean) => {
    if (!file || !jenis) return;
    if (!uji) {
      const ok = await confirm({
        title: `Proses impor ${jenis.nama}?`,
        description: (
          <>
            Berkas <b>{file.name}</b> akan disimpan ke database dalam satu transaksi
            {mode === "tambah_ubah" ? <> — data yang sudah ada akan <b>diperbarui</b></> : <> — data yang sudah ada dilewati</>}
            {lewati ? ", baris bergalat dilewati" : ""}. Tindakan tercatat di jejak audit.
          </>
        ),
        confirmText: "Proses impor",
      });
      if (!ok) return;
    }
    setBusy(uji ? "uji" : "proses");
    try {
      const r = await api.upload<Hasil>(`/impor/${jenis.kode}/proses`, form({ uji: String(uji) }));
      setHasil(r);
      if (r.status === "SELESAI") toast.success(`Impor selesai: ${r.tambah} ditambah, ${r.ubah} diperbarui`);
      else if (r.status === "UJI_OK") toast.info("Uji coba selesai — belum ada data disimpan");
      else toast.error(r.pesan ?? "Impor tidak diproses");
      qc.invalidateQueries({ queryKey: ["impor", "riwayat"] });
      if (r.status === "SELESAI") {
        qc.invalidateQueries({ queryKey: ["master"] });
        qc.invalidateQueries({ queryKey: ["combobox"] });
      }
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy("");
    }
  };

  const unduhTemplat = async (format: "xlsx" | "csv") => {
    if (!jenis) return;
    try {
      await downloadFromApi(`/impor/${jenis.kode}/templat`, { format }, `templat-impor-${jenis.kode}.${format}`);
    } catch (e) {
      toastGagal(e);
    }
  };

  const unduhLaporan = () => {
    if (!hasil || !jenis) return;
    exportCsv({
      filename: `hasil-impor-${jenis.kode}-${hariIni()}`,
      sheet: {
        columns: [
          { header: "Baris", key: "baris" },
          { header: "Status", key: "status" },
          { header: "Kunci / No.", key: "ref" },
          { header: "Keterangan", key: "pesan" },
        ],
        rows: hasil.baris.map((b) => ({ ...b, status: STATUS[b.status]?.label ?? b.status })),
      },
    });
  };

  if (katalog.isLoading) return <Spinner className="py-20" />;
  if (katalog.error) return <ErrorState message={errorMessage(katalog.error)} onRetry={katalog.refetch} />;
  const kat = katalog.data!;

  return (
    <>
      <PageHeader
        title="Impor Data"
        description="Migrasi & pemutakhiran data massal dari Excel/CSV: pasien, obat & stok awal, tarif, ICD, nakes, pegawai, pemasok, COA & saldo awal."
      />

      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        {/* ---------------------------------------------------------------- Daftar jenis */}
        <div className="flex flex-col gap-2">
          {kat.jenis.map((j) => (
            <button
              key={j.kode}
              type="button"
              disabled={!j.boleh}
              onClick={() => pilih(j.kode)}
              className={cn(
                "flex items-start gap-3 rounded-xl border p-3 text-left transition-colors",
                kode === j.kode ? "border-primary-500 bg-primary-soft" : "border-border bg-surface hover:bg-surface-2",
                !j.boleh && "cursor-not-allowed opacity-50",
              )}
            >
              <FileSpreadsheet className="mt-0.5 size-5 shrink-0 text-primary-600" />
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{j.nama}</span>
                <span className="block text-xs text-muted">{j.boleh ? `${j.kolom.length} kolom · maks ${angka(j.maks_baris)} baris` : "Tidak ada izin"}</span>
              </span>
            </button>
          ))}
          {kat.tautan.map((t) => (
            <Link key={t.kode} href={t.href} className="flex items-start gap-3 rounded-xl border border-dashed border-border bg-surface p-3 hover:bg-surface-2">
              <MapPinned className="mt-0.5 size-5 shrink-0 text-muted" />
              <span className="min-w-0">
                <span className="flex items-center gap-1 text-sm font-semibold">
                  {t.nama} <ExternalLink className="size-3.5" />
                </span>
                <span className="block text-xs text-muted">{t.keterangan}</span>
              </span>
            </Link>
          ))}
        </div>

        {/* ---------------------------------------------------------------- Panel kerja */}
        <div className="flex min-w-0 flex-col gap-4">
          {!jenis ? (
            <Card>
              <EmptyState icon={<FileUp />} title="Pilih jenis data yang akan diimpor" description="Setiap jenis punya templat sendiri. Kolom bertanda WAJIB harus diisi; kolom lain boleh dihapus dari berkas." />
            </Card>
          ) : (
            <>
              <Card>
                <CardHeader
                  title={jenis.nama}
                  description={jenis.keterangan}
                  actions={
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" icon={<Download />} onClick={() => void unduhTemplat("xlsx")}>
                        Templat Excel
                      </Button>
                      <Button size="sm" variant="ghost" icon={<Download />} onClick={() => void unduhTemplat("csv")}>
                        CSV
                      </Button>
                    </div>
                  }
                />
                <details className="mt-3 rounded-lg border border-border">
                  <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">Struktur kolom ({jenis.kolom.length})</summary>
                  <div className="scrollbar-thin max-h-72 overflow-auto">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 bg-surface-2 text-left">
                        <tr>
                          <th className="px-3 py-1.5">Kolom</th>
                          <th className="px-3 py-1.5">Isi</th>
                          <th className="px-3 py-1.5">Keterangan</th>
                        </tr>
                      </thead>
                      <tbody>
                        {jenis.kolom.map((c) => (
                          <tr key={c.key} className="border-t border-border align-top">
                            <td className="px-3 py-1.5 font-mono">
                              {c.key}
                              {c.wajib && <span className="text-danger"> *</span>}
                            </td>
                            <td className="px-3 py-1.5">
                              {c.label}
                              <span className="ml-1 text-subtle">({c.tipe})</span>
                            </td>
                            <td className="px-3 py-1.5 text-muted">
                              {c.ket}
                              {c.contoh && <span className="block text-subtle">contoh: {c.contoh}</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>

                <div className="mt-4 grid gap-4 md:grid-cols-3">
                  <Field label="Mode">
                    <Select
                      value={mode}
                      onChange={(e) => setMode(e.target.value as typeof mode)}
                      options={[
                        { value: "tambah", label: "Tambah saja (data yang ada dilewati)" },
                        { value: "tambah_ubah", label: "Tambah & perbarui data yang ada" },
                      ]}
                    />
                  </Field>
                  {jenis.perlu_tanggal && (
                    <Field label="Tanggal saldo awal" required>
                      <Input type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} />
                    </Field>
                  )}
                  <Field label="Baris bergalat" hint="Tanpa centang: satu galat = seluruh impor ditolak.">
                    <Checkbox checked={lewati} onChange={(e) => setLewati(e.target.checked)} label="Lewati baris bergalat, simpan yang valid" />
                  </Field>
                </div>

                <div className="mt-4">
                  <FileDropzone
                    accept=".xlsx,.csv,.txt"
                    maxSizeMb={kat.maks_mb}
                    onFiles={(f) => {
                      setFile(f[0] ?? null);
                      setCek(null);
                      setHasil(null);
                    }}
                  />
                  {file && (
                    <p className="mt-2 text-sm">
                      Berkas: <b>{file.name}</b> <span className="text-muted">({angka(file.size / 1024, 1)} KB)</span>
                    </p>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap gap-2">
                  <Button icon={<ShieldCheck />} variant="secondary" disabled={!file || Boolean(busy)} loading={busy === "periksa"} onClick={() => void periksa()}>
                    1. Periksa
                  </Button>
                  <Button icon={<FlaskConical />} variant="outline" disabled={!file || Boolean(busy)} loading={busy === "uji"} onClick={() => void proses(true)}>
                    2. Uji coba (tanpa menyimpan)
                  </Button>
                  <Button icon={<Upload />} disabled={!file || Boolean(busy)} loading={busy === "proses"} onClick={() => void proses(false)}>
                    3. Proses impor
                  </Button>
                </div>
                <p className="mt-2 text-xs text-muted">
                  CSV boleh berpemisah koma/titik koma/TAB, encoding UTF-8 atau ANSI (Windows-1252). Nilai yang diawali = + - @ ditolak (perlindungan rumus). Maks {kat.maks_mb} MB.
                </p>
              </Card>

              {cek && !hasil && <PanelPeriksa cek={cek} jenis={jenis} />}
              {hasil && <PanelHasil hasil={hasil} onUnduh={unduhLaporan} />}
            </>
          )}

          <Card padded={false}>
            <div className="p-4">
              <CardHeader title="Riwayat impor" icon={<History />} />
            </div>
            {riwayat.data?.length ? (
              <div className="scrollbar-thin overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead className="bg-surface-2 text-left text-xs uppercase text-muted">
                    <tr>
                      <th className="px-4 py-2">Waktu</th>
                      <th className="px-4 py-2">Jenis</th>
                      <th className="px-4 py-2">Berkas</th>
                      <th className="px-4 py-2 text-right">Total</th>
                      <th className="px-4 py-2 text-right">+ / ~ / − / ✕</th>
                      <th className="px-4 py-2">Status</th>
                      <th className="px-4 py-2">Oleh</th>
                    </tr>
                  </thead>
                  <tbody>
                    {riwayat.data.map((r) => (
                      <tr key={r.id} className="border-t border-border">
                        <td className="px-4 py-2 text-xs">{tanggalJam(r.created_at)}</td>
                        <td className="px-4 py-2">{kat.jenis.find((j) => j.kode === r.jenis)?.nama ?? r.jenis}</td>
                        <td className="max-w-[220px] truncate px-4 py-2 text-xs" title={r.nama_berkas}>
                          {r.nama_berkas} <span className="text-subtle">({r.format}{r.encoding ? `, ${r.encoding}` : ""})</span>
                        </td>
                        <td className="tabular px-4 py-2 text-right">{angka(r.total)}</td>
                        <td className="tabular px-4 py-2 text-right text-xs">
                          {r.tambah} / {r.ubah} / {r.lewati} / {r.gagal}
                        </td>
                        <td className="px-4 py-2">
                          <Badge tone={STATUS[r.status]?.tone ?? "neutral"}>{STATUS[r.status]?.label ?? r.status}</Badge>
                        </td>
                        <td className="px-4 py-2 text-xs">{r.pengguna_nama ?? "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title="Belum ada impor" />
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

function Ringkas({ r }: { r: Ringkasan }) {
  return (
    <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
      <Info label="Format">
        {r.format.toUpperCase()}
        {r.encoding ? ` · ${r.encoding}` : ""}
        {r.pemisah ? ` · pemisah "${r.pemisah}"` : ""}
      </Info>
      <Info label="Total baris">{angka(r.total)}</Info>
      <Info label="Valid">
        <span className="text-success">{angka(r.valid)}</span>
      </Info>
      <Info label="Bergalat">
        <span className={r.tidak_valid ? "text-danger" : ""}>{angka(r.tidak_valid)}</span>
      </Info>
      <Info label="Kolom dikenali" className="col-span-2 sm:col-span-4">
        {r.kolom_dikenali.join(", ")}
        {r.kolom_diabaikan.length > 0 && <span className="block text-xs text-warning">Diabaikan (tidak dikenal): {r.kolom_diabaikan.join(", ")}</span>}
      </Info>
    </div>
  );
}

function Info({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <p className="text-xs text-muted">{label}</p>
      <p className="font-semibold">{children}</p>
    </div>
  );
}

function TabelGalat({ galat }: { galat: Galat[] }) {
  if (!galat.length) return null;
  return (
    <div className="scrollbar-thin mt-3 max-h-80 overflow-auto rounded-lg border border-danger/40">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-danger-soft text-left">
          <tr>
            <th className="w-16 px-3 py-1.5">Baris</th>
            <th className="w-40 px-3 py-1.5">Kolom</th>
            <th className="px-3 py-1.5">Galat</th>
          </tr>
        </thead>
        <tbody>
          {galat.map((g, i) => (
            <tr key={i} className="border-t border-border">
              <td className="tabular px-3 py-1">{g.baris}</td>
              <td className="px-3 py-1 font-mono">{g.kolom ?? "-"}</td>
              <td className="px-3 py-1">{g.pesan}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PanelPeriksa({ cek, jenis }: { cek: Periksa; jenis: Jenis }) {
  const kol = jenis.kolom.filter((c) => cek.kolom_dikenali.includes(c.key));
  return (
    <Card>
      <CardHeader title="Hasil pemeriksaan" description={`${cek.nama_berkas} — judul kolom di baris ${cek.baris_header}`} />
      <div className="mt-3">
        <Ringkas r={cek} />
      </div>
      {cek.galat_berkas.length > 0 && (
        <Alert tone="danger" className="mt-3" title="Galat tingkat berkas">
          {cek.galat_berkas.join("; ")}
        </Alert>
      )}
      {cek.tidak_valid === 0 && cek.galat_berkas.length === 0 ? (
        <Alert tone="success" className="mt-3" title="Semua baris valid">
          Lanjutkan dengan uji coba atau proses impor.
        </Alert>
      ) : (
        <TabelGalat galat={cek.galat} />
      )}
      {cek.galat_terpotong && <p className="mt-1 text-xs text-muted">Hanya 1.000 galat pertama yang ditampilkan.</p>}
      <p className="mt-4 text-sm font-semibold">Pratinjau {cek.pratinjau.length} baris pertama</p>
      <div className="scrollbar-thin mt-2 max-h-96 overflow-auto rounded-lg border border-border">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-surface-2 text-left">
            <tr>
              <th className="px-2 py-1.5">Baris</th>
              {kol.map((c) => (
                <th key={c.key} className="whitespace-nowrap px-2 py-1.5">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cek.pratinjau.map((p) => (
              <tr key={p.baris} className={cn("border-t border-border", !p.valid && "bg-danger-soft/60")}>
                <td className="tabular px-2 py-1">
                  {p.valid ? <CheckCircle2 className="inline size-3.5 text-success" /> : <XCircle className="inline size-3.5 text-danger" />} {p.baris}
                </td>
                {kol.map((c) => (
                  <td key={c.key} className={cn("max-w-[220px] truncate px-2 py-1", p.galat[c.key] && "font-semibold text-danger")} title={p.galat[c.key] ?? p.data[c.key]}>
                    {p.data[c.key] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function PanelHasil({ hasil, onUnduh }: { hasil: Hasil; onUnduh: () => void }) {
  const [filter, setFilter] = useState("");
  const rows = filter ? hasil.baris.filter((b) => b.status === filter) : hasil.baris;
  const st = STATUS[hasil.status];
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            {hasil.uji ? "Hasil uji coba" : "Hasil impor"} <Badge tone={st?.tone ?? "neutral"}>{st?.label ?? hasil.status}</Badge>
          </span>
        }
        description={hasil.durasi_ms ? `Durasi ${angka(hasil.durasi_ms / 1000, 1)} detik` : undefined}
        actions={
          hasil.baris.length > 0 && (
            <Button size="sm" variant="outline" icon={<Download />} onClick={onUnduh}>
              Unduh laporan hasil
            </Button>
          )
        }
      />
      {hasil.pesan && (
        <Alert tone={hasil.status === "SELESAI" || hasil.status === "UJI_OK" ? "info" : "danger"} className="mt-3">
          {hasil.pesan}
        </Alert>
      )}
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["TAMBAH", hasil.tambah],
          ["UBAH", hasil.ubah],
          ["LEWATI", hasil.lewati],
          ["GAGAL", hasil.gagal],
        ].map(([k, n]) => (
          <button
            key={k}
            type="button"
            onClick={() => setFilter(filter === k ? "" : String(k))}
            className={cn("rounded-xl border p-3 text-left", filter === k ? "border-primary-500 bg-primary-soft" : "border-border")}
          >
            <p className="text-xs text-muted">{STATUS[String(k)]?.label ?? k}</p>
            <p className="tabular text-xl font-bold">{angka(Number(n))}</p>
          </button>
        ))}
      </div>
      {hasil.status === "DITOLAK" && <TabelGalat galat={hasil.galat} />}
      {rows.length > 0 && (
        <div className="scrollbar-thin mt-3 max-h-96 overflow-auto rounded-lg border border-border">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-surface-2 text-left">
              <tr>
                <th className="w-16 px-3 py-1.5">Baris</th>
                <th className="w-28 px-3 py-1.5">Status</th>
                <th className="w-32 px-3 py-1.5">Kunci / No.</th>
                <th className="px-3 py-1.5">Keterangan</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 2000).map((b) => (
                <tr key={`${b.baris}-${b.status}`} className="border-t border-border">
                  <td className="tabular px-3 py-1">{b.baris}</td>
                  <td className="px-3 py-1">
                    <Badge tone={STATUS[b.status]?.tone ?? "neutral"}>{STATUS[b.status]?.label ?? b.status}</Badge>
                  </td>
                  <td className="px-3 py-1 font-mono">{b.ref ?? ""}</td>
                  <td className="px-3 py-1">{b.pesan ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
