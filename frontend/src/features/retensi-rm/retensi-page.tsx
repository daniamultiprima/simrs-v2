"use client";

/**
 * RETENSI & PEMUSNAHAN REKAM MEDIS — tiga tab:
 *   Jatuh Tempo : RM yang masuk masa inaktif / jatuh tempo pemusnahan (per media) → buat usulan
 *   Usulan      : usulan → diajukan → disetujui pimpinan (berjenjang) → dilaksanakan tim + berita acara ber-hash
 *   Aturan      : masa aktif/inaktif per media (RME ≥ 25 tahun) & daftar pelestarian (dikecualikan)
 * RME tidak dihapus fisik — lihat catatan di backend/src/modules/retensi-rm/retensi.service.js.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Archive, CheckCircle2, FileStack, Flame, Plus, Printer, Save, Send, ShieldAlert, ShieldCheck, Trash2, XCircle } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { AngkaInput } from "@/components/ui/standar-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import {
  LABEL_METODE,
  LABEL_PELESTARIAN,
  METODE_MEDIA,
  STATUS_USULAN,
  TAHAP,
  useAturan,
  useJatuhTempo,
  usePelestarian,
  useRingkasan,
  useRmAction,
  useUsulan,
  useUsulanList,
  type Aturan,
  type Kandidat,
  type Media,
  type Usulan,
} from "./api";

// =============================================================================
// JATUH TEMPO
// =============================================================================
function JatuhTempoTab({ kelola, onUsulan }: { kelola: boolean; onUsulan: (id: number) => void }) {
  const [f, setF] = useUrlState({ media: "ELEKTRONIK", tahap: "JATUH_TEMPO", q: "", page: "1" });
  const { data, isLoading, error, refetch } = useJatuhTempo(f);
  const action = useRmAction();
  const confirm = useConfirm();
  const [pilih, setPilih] = useState<Set<number>>(new Set());
  const kunci = (r: Kandidat) => (f.media === "KERTAS" ? r.berkas_id! : r.pasien_id);
  const rows = data?.rows ?? [];

  const buat = async (semua: boolean) => {
    const ok = await confirm({ title: semua ? "Buat usulan dari semua RM jatuh tempo?" : `Buat usulan untuk ${pilih.size} RM?`, description: "Usulan disimpan sebagai draf, lalu diajukan untuk persetujuan pimpinan.", confirmText: "Buat usulan" });
    if (!ok) return;
    try {
      const u = (await action.mutateAsync({ path: "/retensi-rm/pemusnahan", body: semua ? { media: f.media, semua: true } : { media: f.media, ids: [...pilih] } })) as Usulan;
      toast.success(`Usulan ${u.no_usulan} dibuat (${u.items?.length ?? 0} RM)`);
      setPilih(new Set());
      onUsulan(u.id);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const inaktifkan = async () => {
    try {
      const r = (await action.mutateAsync({ path: "/retensi-rm/berkas/inaktifkan", body: { ids: [...pilih] } })) as { dipindah: number; dilewati: number };
      toast.success(`${r.dipindah} berkas dipindah ke penyimpanan inaktif${r.dilewati ? ` · ${r.dilewati} dilewati` : ""}`);
      setPilih(new Set());
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const cols: Column<Kandidat>[] = [
    ...(kelola
      ? [
          {
            key: "pilih",
            header: "",
            className: "w-10",
            cell: (r: Kandidat) => (
              <Checkbox
                checked={pilih.has(kunci(r))}
                disabled={Boolean(r.dikecualikan)}
                onChange={(e) => {
                  const s = new Set(pilih);
                  if (e.target.checked) s.add(kunci(r));
                  else s.delete(kunci(r));
                  setPilih(s);
                }}
              />
            ),
          },
        ]
      : []),
    { key: "rm", header: "No. RM", cell: (r) => <span className="font-mono">{r.no_rm}</span> },
    { key: "nama", header: "Nama", cell: (r) => <span className="font-semibold">{r.nama}</span> },
    ...(f.media === "KERTAS" ? [{ key: "berkas", header: "Berkas", cell: (r: Kandidat) => `Vol. ${r.volume}${r.lokasi ? ` · ${r.lokasi}` : ""}` }] : []),
    { key: "terakhir", header: "Kunjungan terakhir", cell: (r) => tanggal(r.terakhir) },
    { key: "n", header: "Kunjungan", align: "right", cell: (r) => angka(r.jumlah_kunjungan), hideOnMobile: true },
    { key: "musnah", header: "Boleh dimusnahkan", cell: (r) => tanggal(r.tanggal_musnah), hideOnMobile: true },
    { key: "tahap", header: "Tahap", cell: (r) => (r.dikecualikan ? <Badge tone="neutral">{r.dikecualikan}</Badge> : <StatusBadge status={r.tahap} map={TAHAP} />) },
  ];

  const at = data?.aturan;
  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Media" className="w-48">
            <Select value={f.media} onChange={(e) => { setF({ media: e.target.value, page: "1" }); setPilih(new Set()); }} options={[{ value: "ELEKTRONIK", label: "Rekam medis elektronik" }, { value: "KERTAS", label: "Berkas kertas" }]} />
          </Field>
          <Field label="Tahap" className="w-56">
            <Select value={f.tahap} onChange={(e) => { setF({ tahap: e.target.value, page: "1" }); setPilih(new Set()); }} options={[{ value: "JATUH_TEMPO", label: "Jatuh tempo pemusnahan" }, { value: "INAKTIF", label: "Masa inaktif" }]} />
          </Field>
          <SearchInput value={f.q} onChange={(q) => setF({ q, page: "1" })} placeholder="No. RM / nama" className="w-full sm:w-64" />
          {kelola && (
            <div className="ml-auto flex flex-wrap gap-2">
              {f.tahap === "JATUH_TEMPO" ? (
                <>
                  <Button variant="outline" disabled={!data?.meta.total} loading={action.isPending} onClick={() => buat(true)}>
                    Usulkan semua (maks 500)
                  </Button>
                  <Button icon={<FileStack />} disabled={!pilih.size} loading={action.isPending} onClick={() => buat(false)}>
                    Usulkan terpilih ({pilih.size})
                  </Button>
                </>
              ) : (
                f.media === "KERTAS" && (
                  <Button icon={<Archive />} disabled={!pilih.size} loading={action.isPending} onClick={inaktifkan}>
                    Pindah ke inaktif ({pilih.size})
                  </Button>
                )
              )}
            </div>
          )}
        </div>
        {at && (
          <p className="mt-3 text-xs text-muted">
            Aturan {at.nama}: aktif {at.masa_aktif_tahun} th + inaktif {at.masa_inaktif_tahun} th = {at.masa_aktif_tahun + at.masa_inaktif_tahun} th sejak kunjungan terakhir ({at.dasar_hukum}).
          </p>
        )}
      </Card>
      <Card padded={false}>
        <DataTable columns={cols} rows={rows} rowKey={(r) => `${r.pasien_id}-${r.berkas_id ?? 0}`} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} empty={<EmptyState icon={<Archive />} title="Tidak ada rekam medis pada tahap ini" />} />
        <Pagination meta={data?.meta} onPageChange={(p) => setF({ page: String(p) })} className="px-4 pb-4" />
      </Card>
    </div>
  );
}

// =============================================================================
// USULAN
// =============================================================================
function UsulanDrawer({ id, onOpenChange }: { id: number | null; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const action = useRmAction();
  const { data: u, isLoading } = useUsulan(id);
  const [laks, setLaks] = useState<{ metode: string; lokasi: string; saksi: string; tim: { nama: string; jabatan: string }[] } | null>(null);
  const [verif, setVerif] = useState<{ utuh: boolean } | null>(null);
  const [errLaks, setErrLaks] = useState<Record<string, string>>({});

  const run = async (path: string, msg: string, body?: unknown) => {
    try {
      await action.mutateAsync({ path, body });
      toast.success(msg);
      return true;
    } catch (e) {
      toastGagal(e);
      return false;
    }
  };
  const keluarkan = async (itemId: number) => {
    const r = await confirm({ title: "Keluarkan RM dari usulan?", reason: true, confirmText: "Keluarkan" });
    if (r && r !== true) await run(`/retensi-rm/pemusnahan-item/${itemId}/keluarkan`, "RM dikeluarkan dari usulan", { alasan: r.reason });
  };
  const tolak = async () => {
    const r = await confirm({ title: "Tolak usulan pemusnahan?", tone: "danger", reason: true, confirmText: "Tolak" });
    if (r && r !== true) await run(`/retensi-rm/pemusnahan/${u!.id}/tolak`, "Usulan ditolak", { alasan: r.reason });
  };
  const batal = async () => {
    if (await confirm({ title: `Batalkan usulan ${u?.no_usulan ?? ""}?`, description: "Usulan yang dibatalkan tidak bisa diaktifkan kembali.", tone: "danger", confirmText: "Batalkan usulan" })) {
      await run(`/retensi-rm/pemusnahan/${u!.id}/batal`, "Usulan dibatalkan");
    }
  };
  const laksanakan = async () => {
    if (!laks) return;
    // Semua kolom diperiksa sekaligus: lokasi, tiap baris tim yang terisi sebagian, jumlah anggota lengkap.
    const salah: Record<string, string> = {};
    if (!laks.lokasi.trim()) salah.lokasi = "Lokasi pelaksanaan wajib diisi";
    laks.tim.forEach((t, i) => {
      if (!t.nama.trim() && t.jabatan.trim()) salah[`tim.${i}.nama`] = "Nama wajib diisi";
      if (t.nama.trim() && !t.jabatan.trim()) salah[`tim.${i}.jabatan`] = "Jabatan wajib diisi";
    });
    const tim = laks.tim.filter((t) => t.nama.trim() && t.jabatan.trim()).map((t) => ({ nama: t.nama.trim(), jabatan: t.jabatan.trim() }));
    if (tim.length < 2) salah.tim = "Tim pemusnah minimal 2 orang (nama & jabatan)";
    setErrLaks(salah);
    if (Object.keys(salah).length) return toast.error("Lengkapi isian yang ditandai");
    try {
      await action.mutateAsync({ path: `/retensi-rm/pemusnahan/${u!.id}/laksanakan`, body: { metode: laks.metode, lokasi: laks.lokasi.trim(), saksi: laks.saksi || null, tim } });
      toast.success("Pemusnahan dilaksanakan — berita acara diterbitkan");
      setLaks(null);
      window.open(`/cetak/berita-acara-pemusnahan-rm/${u!.id}`, "_blank");
    } catch (e) {
      toastGagal(e, { setFields: setErrLaks });
    }
  };

  const items = u?.items ?? [];
  return (
    <Drawer
      open={id !== null}
      onOpenChange={(o) => {
        if (!o) setVerif(null);
        onOpenChange(o);
      }}
      width="max-w-4xl"
      title={u ? `Usulan ${u.no_usulan}` : "Usulan pemusnahan"}
      description={u ? `${u.media === "ELEKTRONIK" ? "Rekam medis elektronik" : "Berkas kertas"} · dibuat ${u.dibuat_nama} · ${tanggalJam(u.created_at)}` : undefined}
      footer={
        u && (
          <div className="flex w-full flex-wrap justify-end gap-2">
            {(u.status === "DRAFT" || u.status === "DISETUJUI") && can("retensi_rm.kelola") && (
              <Button variant="danger-ghost" onClick={batal}>
                Batalkan
              </Button>
            )}
            {u.status === "DRAFT" && can("retensi_rm.kelola") && (
              <>
                <Button icon={<Send />} loading={action.isPending} onClick={() => run(`/retensi-rm/pemusnahan/${u.id}/ajukan`, "Usulan diajukan untuk persetujuan")}>
                  Ajukan
                </Button>
              </>
            )}
            {u.status === "DIAJUKAN" && can("retensi_rm.setujui") && (
              <>
                <Button variant="danger-ghost" icon={<XCircle />} onClick={tolak}>
                  Tolak
                </Button>
                <Button icon={<CheckCircle2 />} loading={action.isPending} onClick={() => run(`/retensi-rm/pemusnahan/${u.id}/setujui`, "Usulan disetujui")}>
                  Setujui
                </Button>
              </>
            )}
            {u.status === "DISETUJUI" && can("retensi_rm.musnahkan") && (
              <Button icon={<Flame />} onClick={() => { setErrLaks({}); setLaks({ metode: METODE_MEDIA[u.media][0], lokasi: "", saksi: "", tim: [{ nama: "", jabatan: "Ketua" }, { nama: "", jabatan: "Anggota" }] }); }}>
                Laksanakan pemusnahan
              </Button>
            )}
            {u.status === "DILAKSANAKAN" && (
              <Button variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/berita-acara-pemusnahan-rm/${u.id}`, "_blank")}>
                Cetak berita acara
              </Button>
            )}
          </div>
        )
      }
    >
      {isLoading || !u ? (
        <Spinner />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={u.status} map={STATUS_USULAN} />
            {u.diputus_nama && <Badge tone="neutral">Diputus: {u.diputus_nama} · {tanggalJam(u.diputus_at)}</Badge>}
          </div>
          {u.alasan_tolak && <Alert tone="danger" title="Alasan penolakan">{u.alasan_tolak}</Alert>}
          {u.status === "DILAKSANAKAN" && (
            <Card>
              <DescList
                items={[
                  { label: "Metode", value: LABEL_METODE[u.metode ?? ""] ?? u.metode },
                  { label: "Lokasi", value: u.lokasi },
                  { label: "Pelaksana", value: `${u.dilaksanakan_nama} · ${tanggalJam(u.dilaksanakan_at)}` },
                  { label: "Jumlah dimusnahkan", value: angka(u.jumlah_musnah) },
                  { label: "Hash berita acara", value: <span className="break-all font-mono text-xs">{u.hash_berita_acara}</span> },
                  {
                    label: "Keutuhan",
                    value: verif ? (
                      verif.utuh ? <Badge tone="success">Utuh</Badge> : <Badge tone="danger">Berubah sejak diterbitkan!</Badge>
                    ) : (
                      <VerifButton id={u.id} onHasil={setVerif} />
                    ),
                  },
                ]}
              />
            </Card>
          )}
          <Card padded={false}>
            <CardHeader className="px-4 pt-4" title="Daftar pertelaan" description={`${items.filter((i) => i.status !== "DIKELUARKAN").length} RM · dokumen penting dilestarikan per RM`} />
            <ul className="divide-y divide-border">
              {items.map((i) => (
                <li key={i.id} className="flex items-start gap-3 px-4 py-2.5 text-sm">
                  <span className="flex-1">
                    <span className="font-semibold">
                      {i.no_rm} · {i.nama}
                    </span>
                    {i.berkas_id && <span className="text-muted"> · Vol. {i.volume}</span>}
                    <span className="block text-xs text-muted">
                      Terakhir {tanggal(i.tanggal_terakhir)} · {i.jumlah_kunjungan} kunjungan · Dilestarikan: {(i.dokumen_dilestarikan ?? []).join("; ")}
                    </span>
                    {i.alasan_keluar && <span className="block text-xs text-danger">Dikeluarkan: {i.alasan_keluar}</span>}
                  </span>
                  <Badge tone={i.status === "DIMUSNAHKAN" ? "success" : i.status === "DIKELUARKAN" ? "neutral" : "warning"}>{i.status}</Badge>
                  {u.status === "DRAFT" && i.status === "USUL" && can("retensi_rm.kelola") && <Button size="sm" variant="danger-ghost" icon={<Trash2 />} aria-label="Keluarkan" onClick={() => keluarkan(i.id)} />}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
      <Modal
        open={laks !== null}
        onOpenChange={(o) => !o && setLaks(null)}
        size="lg"
        title="Pelaksanaan Pemusnahan"
        description="Setiap RM divalidasi ulang; yang tidak lagi memenuhi syarat otomatis dikeluarkan. Berita acara ber-hash diterbitkan."
        footer={
          <>
            <Button variant="ghost" onClick={() => setLaks(null)}>
              Batal
            </Button>
            <Button variant="danger" icon={<Flame />} loading={action.isPending} onClick={laksanakan}>
              Laksanakan
            </Button>
          </>
        }
      >
        {laks && u && (
          <div className="space-y-4">
            {u.media === "ELEKTRONIK" && (
              <Alert tone="info">Data klinis RME tidak dihapus otomatis oleh aplikasi. Status pasien ditandai DIMUSNAHKAN; penghapusan/anonimisasi permanen di basis data & cadangan dilakukan pengelola TI sesuai berita acara.</Alert>
            )}
            <FormGrid cols={2}>
              <Field label="Metode" required error={errLaks.metode}>
                <Select value={laks.metode} onChange={(e) => setLaks({ ...laks, metode: e.target.value })} options={METODE_MEDIA[u.media].map((m) => ({ value: m, label: LABEL_METODE[m] }))} />
              </Field>
              <Field label="Lokasi" required error={errLaks.lokasi}>
                <Input value={laks.lokasi} maxLength={150} onChange={(e) => setLaks({ ...laks, lokasi: e.target.value })} />
              </Field>
            </FormGrid>
            <Field label="Saksi" error={errLaks.saksi}>
              <Input value={laks.saksi} maxLength={255} onChange={(e) => setLaks({ ...laks, saksi: e.target.value })} placeholder="mis. Komite Rekam Medis, SPI" />
            </Field>
            <div className="space-y-2">
              <p className="text-[13px] font-semibold">Tim pemusnah (min. 2)</p>
              {laks.tim.map((t, i) => (
                <div key={i} className="flex gap-2">
                  <Input placeholder="Nama" aria-label={`Nama anggota tim ${i + 1}`} maxLength={120} invalid={Boolean(errLaks[`tim.${i}.nama`]) || undefined} value={t.nama} onChange={(e) => setLaks({ ...laks, tim: laks.tim.map((x, j) => (j === i ? { ...x, nama: e.target.value } : x)) })} />
                  <Input placeholder="Jabatan" aria-label={`Jabatan anggota tim ${i + 1}`} maxLength={120} invalid={Boolean(errLaks[`tim.${i}.jabatan`]) || undefined} value={t.jabatan} onChange={(e) => setLaks({ ...laks, tim: laks.tim.map((x, j) => (j === i ? { ...x, jabatan: e.target.value } : x)) })} />
                  {laks.tim.length > 2 && <Button variant="ghost" icon={<Trash2 />} aria-label="Hapus" onClick={() => setLaks({ ...laks, tim: laks.tim.filter((_, j) => j !== i) })} />}
                </div>
              ))}
              {(() => {
                const pesan = [errLaks.tim, ...laks.tim.flatMap((_, i) => [errLaks[`tim.${i}.nama`] && `Baris ${i + 1}: ${errLaks[`tim.${i}.nama`]}`, errLaks[`tim.${i}.jabatan`] && `Baris ${i + 1}: ${errLaks[`tim.${i}.jabatan`]}`])].filter(Boolean);
                return pesan.length ? <p className="text-xs text-danger" role="alert">{pesan.join(" · ")}</p> : null;
              })()}
              <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setLaks({ ...laks, tim: [...laks.tim, { nama: "", jabatan: "Anggota" }] })}>
                Tambah anggota
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </Drawer>
  );
}

/** Tombol periksa keutuhan berita acara (GET /verifikasi). */
function VerifButton({ id, onHasil }: { id: number; onHasil: (r: { utuh: boolean }) => void }) {
  const [loading, setLoading] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      icon={<ShieldCheck />}
      loading={loading}
      onClick={async () => {
        setLoading(true);
        try {
          onHasil(await api.get<{ utuh: boolean }>(`/retensi-rm/pemusnahan/${id}/verifikasi`));
        } catch (e) {
          toast.error(errorMessage(e));
        } finally {
          setLoading(false);
        }
      }}
    >
      Periksa keutuhan
    </Button>
  );
}

function UsulanTab({ bukaId, setBukaId }: { bukaId: number | null; setBukaId: (id: number | null) => void }) {
  const [status, setStatus] = useState("");
  const { data = [], isLoading, error, refetch } = useUsulanList(status);
  const cols: Column<Usulan>[] = [
    { key: "no", header: "No. usulan", cell: (r) => <span className="font-mono text-xs">{r.no_usulan}</span> },
    { key: "media", header: "Media", cell: (r) => (r.media === "ELEKTRONIK" ? "RME" : "Kertas") },
    { key: "n", header: "Jumlah RM", align: "right", cell: (r) => angka(r.jumlah_item) },
    { key: "oleh", header: "Dibuat", cell: (r) => `${r.dibuat_nama} · ${tanggal(r.created_at)}`, hideOnMobile: true },
    { key: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_USULAN} /> },
  ];
  return (
    <div className="space-y-5">
      <Card>
        <Field label="Status" className="w-56">
          <Select value={status} onChange={(e) => setStatus(e.target.value)} placeholder="Semua" options={Object.entries(STATUS_USULAN).map(([value, v]) => ({ value, label: v.label }))} />
        </Field>
      </Card>
      <Card padded={false}>
        <DataTable columns={cols} rows={data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} onRowClick={(r) => setBukaId(r.id)} empty={<EmptyState icon={<FileStack />} title="Belum ada usulan pemusnahan" />} />
      </Card>
      <UsulanDrawer id={bukaId} onOpenChange={(o) => !o && setBukaId(null)} />
    </div>
  );
}

// =============================================================================
// ATURAN & PELESTARIAN
// =============================================================================
function AturanCard({ a, kelola }: { a: Aturan; kelola: boolean }) {
  const action = useRmAction();
  const [f, setF] = useState<{ masa_aktif_tahun: number | ""; masa_inaktif_tahun: number | ""; pelestarian_tahun: number | ""; kecualikan_meninggal: boolean; kecualikan_rahasia: boolean; dasar_hukum: string; keterangan: string }>({ masa_aktif_tahun: Number(a.masa_aktif_tahun), masa_inaktif_tahun: Number(a.masa_inaktif_tahun), pelestarian_tahun: Number(a.pelestarian_tahun), kecualikan_meninggal: Boolean(a.kecualikan_meninggal), kecualikan_rahasia: Boolean(a.kecualikan_rahasia), dasar_hukum: a.dasar_hukum ?? "", keterangan: a.keterangan ?? "" });
  const total = Number(f.masa_aktif_tahun || 0) + Number(f.masa_inaktif_tahun || 0);
  /** Wajib bilangan bulat ≥ min (dulu "" terkirim diam-diam sebagai 0). */
  const tahunErr = (v: number | "", min: number) => (v === "" ? "Wajib diisi" : !Number.isInteger(v) ? "Isi tahun bulat" : v < min ? `Minimal ${min}` : undefined);
  // Galat server (422) per kolom — mis. RME minimal 25 tahun — ditampilkan sampai kolomnya diubah.
  const [errServer, setErrServer] = useState<Record<string, string>>({});
  const err = {
    masa_aktif_tahun: tahunErr(f.masa_aktif_tahun, 1) ?? errServer.masa_aktif_tahun,
    masa_inaktif_tahun: tahunErr(f.masa_inaktif_tahun, 0) ?? errServer.masa_inaktif_tahun,
    pelestarian_tahun: tahunErr(f.pelestarian_tahun, 0) ?? errServer.pelestarian_tahun,
  };
  const ubahF = (patch: Partial<typeof f>) => {
    setF({ ...f, ...patch });
    setErrServer({});
  };
  const simpan = async () => {
    if (tahunErr(f.masa_aktif_tahun, 1) || tahunErr(f.masa_inaktif_tahun, 0) || tahunErr(f.pelestarian_tahun, 0)) return toast.error("Periksa isian masa simpan");
    try {
      await action.mutateAsync({ method: "put", path: `/retensi-rm/aturan/${a.media}`, body: { ...f } });
      toast.success("Aturan retensi tersimpan");
    } catch (e) {
      toastGagal(e, { setFields: setErrServer });
    }
  };
  return (
    <Card>
      <CardHeader title={a.nama} description={`Total masa simpan ${total} tahun sejak kunjungan terakhir`} />
      <FormGrid cols={3}>
        <Field label="Masa aktif (tahun)" error={err.masa_aktif_tahun}>
          <AngkaInput bulat disabled={!kelola} value={f.masa_aktif_tahun} onChange={(v) => ubahF({ masa_aktif_tahun: v })} invalid={!!err.masa_aktif_tahun} />
        </Field>
        <Field label="Masa inaktif (tahun)" error={err.masa_inaktif_tahun}>
          <AngkaInput bulat disabled={!kelola} value={f.masa_inaktif_tahun} onChange={(v) => ubahF({ masa_inaktif_tahun: v })} invalid={!!err.masa_inaktif_tahun} />
        </Field>
        <Field label="Pelestarian dokumen penting (tahun)" error={err.pelestarian_tahun}>
          <AngkaInput bulat disabled={!kelola} value={f.pelestarian_tahun} onChange={(v) => ubahF({ pelestarian_tahun: v })} invalid={!!err.pelestarian_tahun} />
        </Field>
      </FormGrid>
      <div className="mt-3 flex flex-wrap gap-6">
        <Switch checked={f.kecualikan_meninggal} disabled={!kelola} onChange={(v) => setF({ ...f, kecualikan_meninggal: v })} label="Kecualikan pasien meninggal" />
        <Switch checked={f.kecualikan_rahasia} disabled={!kelola} onChange={(v) => setF({ ...f, kecualikan_rahasia: v })} label="Kecualikan pasien rahasia/VIP" />
      </div>
      <FormGrid cols={2} className="mt-3">
        <Field label="Dasar hukum" error={errServer.dasar_hukum}>
          <Input disabled={!kelola} maxLength={255} value={f.dasar_hukum} onChange={(e) => ubahF({ dasar_hukum: e.target.value })} />
        </Field>
        <Field label="Keterangan" error={errServer.keterangan}>
          <Input disabled={!kelola} maxLength={500} value={f.keterangan} onChange={(e) => ubahF({ keterangan: e.target.value })} />
        </Field>
      </FormGrid>
      {kelola && (
        <div className="mt-3 flex justify-end">
          <Button variant="outline" icon={<Save />} loading={action.isPending} onClick={simpan}>
            Simpan aturan
          </Button>
        </div>
      )}
    </Card>
  );
}

function AturanTab({ kelola }: { kelola: boolean }) {
  const aturan = useAturan();
  const pel = usePelestarian();
  const action = useRmAction();
  const confirm = useConfirm();
  const [form, setForm] = useState<{ pasien_id: number | null; alasan: string; keterangan: string; sampai: string } | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = async () => {
    if (!form) return;
    // Semua kolom diperiksa sekaligus → pesan di bawah tiap kolom.
    const salah: Record<string, string> = {};
    if (!form.pasien_id) salah.pasien_id = "Pasien wajib dipilih";
    if (form.alasan === "LAINNYA" && !form.keterangan.trim()) salah.keterangan = 'Jelaskan alasan pelestarian (alasan "Lainnya")';
    if (form.sampai && form.sampai < toInputDate()) salah.sampai = "Berlaku sampai tidak boleh sebelum hari ini (kosongkan bila permanen)";
    setErr(salah);
    if (Object.keys(salah).length) return toast.error("Lengkapi isian yang ditandai");
    try {
      await action.mutateAsync({ path: "/retensi-rm/pelestarian", body: { pasien_id: form.pasien_id, alasan: form.alasan, keterangan: form.keterangan.trim() || null, sampai: form.sampai || null } });
      toast.success("Pasien ditambahkan ke daftar pelestarian");
      setForm(null);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  const hapus = async (id: number) => {
    if (await confirm({ title: "Hapus dari daftar pelestarian?", description: "RM pasien dapat kembali diusulkan musnah bila jatuh tempo.", tone: "danger", confirmText: "Hapus" })) {
      try {
        await action.mutateAsync({ method: "delete", path: `/retensi-rm/pelestarian/${id}` });
        toast.success("Dihapus");
      } catch (e) {
        toast.error(errorMessage(e));
      }
    }
  };
  if (aturan.isLoading) return <Spinner />;
  if (aturan.error) return <ErrorState message={errorMessage(aturan.error)} onRetry={() => aturan.refetch()} />;
  return (
    <div className="space-y-5">
      <Alert tone="info" title="Ketentuan">
        Permenkes 24/2022 Pasal 39: RME disimpan paling singkat 25 tahun sejak kunjungan terakhir; setelah itu dapat dimusnahkan kecuali yang masih akan dipergunakan. Berkas kertas (transisi) mengikuti PMK 269/2008 & JRA. Dokumen penting (ringkasan masuk-keluar, resume, persetujuan tindakan, laporan operasi, identifikasi bayi, keterangan kematian) dilestarikan.
      </Alert>
      <div className="grid gap-5 xl:grid-cols-2">
        {(aturan.data ?? []).map((a) => (
          <AturanCard key={`${a.media}-${a.updated_at}`} a={a} kelola={kelola} />
        ))}
      </div>
      <Card padded={false}>
        <CardHeader
          className="px-4 pt-4"
          title="Daftar pelestarian (dikecualikan dari pemusnahan)"
          actions={kelola && <Button size="sm" variant="outline" icon={<ShieldAlert />} onClick={() => { setErr({}); setForm({ pasien_id: null, alasan: "KASUS_HUKUM", keterangan: "", sampai: "" }); }}>Tambah</Button>}
        />
        <DataTable
          columns={[
            { key: "rm", header: "No. RM", cell: (r) => r.no_rm },
            { key: "nama", header: "Nama", cell: (r) => r.nama },
            { key: "alasan", header: "Alasan", cell: (r) => `${LABEL_PELESTARIAN[r.alasan] ?? r.alasan}${r.keterangan ? ` — ${r.keterangan}` : ""}` },
            { key: "sampai", header: "Sampai", cell: (r) => (r.sampai ? tanggal(r.sampai) : "Permanen") },
            { key: "aksi", header: "", cell: (r) => kelola && <Button size="sm" variant="danger-ghost" icon={<Trash2 />} aria-label="Hapus" onClick={() => hapus(r.id)} /> },
          ]}
          rows={pel.data}
          rowKey={(r) => r.id}
          loading={pel.isLoading}
          empty={<EmptyState title="Belum ada RM yang dilestarikan" />}
        />
      </Card>
      <Modal
        open={form !== null}
        onOpenChange={(o) => !o && setForm(null)}
        title="Tambah Pelestarian"
        onSubmit={simpan}
        footer={
          <>
            <Button variant="ghost" onClick={() => setForm(null)}>
              Batal
            </Button>
            <Button type="submit" loading={action.isPending}>
              Simpan
            </Button>
          </>
        }
      >
        {form && (
          <div className="space-y-4">
            <Field label="Pasien" required error={err.pasien_id}>
              <Combobox<number> endpoint="/pasien/options" minChars={2} value={form.pasien_id} onChange={(v) => setForm({ ...form, pasien_id: v })} placeholder="Cari nama / No. RM" />
            </Field>
            <FormGrid cols={2}>
              <Field label="Alasan" error={err.alasan}>
                <Select value={form.alasan} onChange={(e) => setForm({ ...form, alasan: e.target.value })} options={Object.entries(LABEL_PELESTARIAN).map(([value, label]) => ({ value, label }))} />
              </Field>
              <Field label="Berlaku sampai" hint="Kosong = permanen" error={err.sampai}>
                <Input type="date" min={toInputDate()} value={form.sampai} onChange={(e) => setForm({ ...form, sampai: e.target.value })} />
              </Field>
            </FormGrid>
            <Field label="Keterangan" required={form.alasan === "LAINNYA"} error={err.keterangan}>
              <Textarea rows={2} maxLength={500} value={form.keterangan} onChange={(e) => setForm({ ...form, keterangan: e.target.value })} />
            </Field>
          </div>
        )}
      </Modal>
    </div>
  );
}

export function RetensiRmPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "jatuh-tempo" });
  const [bukaUsulan, setBukaUsulan] = useState<number | null>(null);
  const ring = useRingkasan();
  const kelola = can("retensi_rm.kelola");
  return (
    <div className="space-y-6">
      <PageHeader title="Retensi & Pemusnahan Rekam Medis" description="Jadwal retensi, usulan pemusnahan berjenjang, berita acara & daftar pertelaan, serta pelestarian dokumen penting." />
      {ring.data && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Menunggu persetujuan" value={angka(ring.data.menunggu_persetujuan)} icon={<FileStack />} tone="warning" />
          <StatCard label="RME dimusnahkan" value={angka(ring.data.rme_dimusnahkan)} icon={<Flame />} tone="danger" />
          <StatCard label="Berkas inaktif" value={angka(ring.data.berkas_inaktif)} icon={<Archive />} tone="info" />
          <StatCard label="Dilestarikan" value={angka(ring.data.dilestarikan)} icon={<ShieldAlert />} tone="success" />
        </div>
      )}
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "jatuh-tempo", label: "Jatuh Tempo", icon: <Archive /> },
          { value: "usulan", label: "Usulan & Berita Acara", icon: <FileStack /> },
          { value: "aturan", label: "Aturan & Pelestarian", icon: <ShieldAlert /> },
        ]}
      >
        <TabPanel value="jatuh-tempo" className="pt-5">
          <JatuhTempoTab
            kelola={kelola}
            onUsulan={(id) => {
              setS({ tab: "usulan" });
              setBukaUsulan(id);
            }}
          />
        </TabPanel>
        <TabPanel value="usulan" className="pt-5">
          <UsulanTab bukaId={bukaUsulan} setBukaId={setBukaUsulan} />
        </TabPanel>
        <TabPanel value="aturan" className="pt-5">
          <AturanTab kelola={kelola} />
        </TabPanel>
      </Tabs>
    </div>
  );
}
