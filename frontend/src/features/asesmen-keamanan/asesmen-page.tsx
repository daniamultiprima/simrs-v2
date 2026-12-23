"use client";

/**
 * ASESMEN KEAMANAN & PENTEST (kriteria kredensialing FKRTL 2026; OWASP ASVS 4.0.3 Level 2).
 *  - Ringkasan: skor asesmen terakhir, temuan terbuka per tingkat, pentest, hasil pemeriksaan otomatis.
 *  - Asesmen: putaran self security assessment — tiap butir dinilai dengan bukti (teks/lampiran);
 *    butir ber-cek otomatis diberi saran bukti dari konfigurasi & data sistem.
 *  - Pentest & Temuan: lihat temuan-pentest.tsx.
 *  - Katalog: butir ASVS/kredensialing (teks baku, hanya dapat dinonaktifkan) + butir internal RS.
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Ban, Bug, CheckCircle2, ClipboardCheck, ListChecks, Paperclip, Pencil, Plus, Printer, Radar, RefreshCw, ShieldCheck, ShieldQuestion } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, parseDate, tanggal, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge, type Tone } from "@/components/ui/badge";
import { Checkbox, Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { AngkaInput } from "@/components/ui/standar-input";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { LampiranPanel } from "@/components/media/lampiran-panel";
import {
  LABEL_CEK,
  LABEL_SUMBER,
  STATUS_ASESMEN,
  STATUS_BUTIR,
  STATUS_TEMUAN,
  TINGKAT_TEMUAN,
  useAsesmen,
  useAsesmenAction,
  useAsesmenList,
  useCekOtomatis,
  useKontrol,
  useRingkasanAsesmen,
  type Asesmen,
  type HasilButir,
  type HasilCek,
  type Kontrol,
  type StatusButir,
} from "./api";
import { PentestTab, TemuanForm, TemuanTab } from "./temuan-pentest";

const TONE_CEK: Record<string, Tone> = { MEMENUHI: "success", SEBAGIAN: "warning", TIDAK_MEMENUHI: "danger" };
const toneSkor = (s: number | null | undefined): "success" | "warning" | "danger" | "info" => (s == null ? "info" : s >= 85 ? "success" : s >= 60 ? "warning" : "danger");

/** Tanggal (YYYY-MM-DD) kosong atau lebih dari 12 bulan lalu? */
function lewatSetahun(tgl: string | null) {
  const d = parseDate(tgl);
  return !d || d.getTime() < Date.now() - 365 * 86_400_000;
}

function CekBadge({ c }: { c: HasilCek }) {
  return <Badge tone={TONE_CEK[c.status] ?? "neutral"}>{STATUS_BUTIR[c.status]?.label ?? c.status}</Badge>;
}

// =============================================================================
// Ringkasan
// =============================================================================
function RingkasanTab({ onBuka }: { onBuka: (tab: string, asesmen?: number) => void }) {
  const { data: r } = useRingkasanAsesmen();
  const { data: cek, isLoading, error, refetch, isFetching } = useCekOtomatis();
  if (!r) return <Spinner className="py-16" />;
  const a = r.asesmen_terakhir;
  const kritisTinggi = (r.temuan_terbuka.KRITIS ?? 0) + (r.temuan_terbuka.TINGGI ?? 0);
  const totalTerbuka = Object.values(r.temuan_terbuka).reduce((n, v) => n + (v ?? 0), 0);
  const pentestLama = lewatSetahun(r.pentest_terakhir);
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Skor asesmen terakhir" value={a?.skor != null ? `${angka(a.skor, 2)}%` : "-"} icon={<ShieldCheck />} tone={toneSkor(a?.skor)} hint={a ? `${a.no_asesmen} · ${a.periode} · ${STATUS_ASESMEN[a.status]?.label ?? a.status}` : "Belum ada asesmen"} />
        <StatCard label="Temuan kritis/tinggi terbuka" value={angka(kritisTinggi)} icon={<Bug />} tone={kritisTinggi ? "danger" : "success"} hint={`${totalTerbuka} temuan belum tuntas`} />
        <StatCard label="Temuan lewat target" value={angka(r.temuan_lewat)} icon={<Ban />} tone={r.temuan_lewat ? "danger" : "success"} />
        <StatCard label="Pentest terakhir" value={r.pentest_terakhir ? tanggal(r.pentest_terakhir) : "Belum ada"} icon={<Radar />} tone={pentestLama ? "warning" : "success"} hint={r.pentest_berikut ? `Berikutnya ${tanggal(r.pentest_berikut)}` : "Belum dijadwalkan"} />
      </div>
      {pentestLama && <Alert tone="warning" title="Pentest independen > 12 bulan / belum ada">Jadwalkan uji penetrasi oleh pihak ketiga independen — syarat kredensialing FKRTL 2026.</Alert>}
      {a?.status === "BERJALAN" && (
        <Alert tone="info" title={`Asesmen ${a.no_asesmen} sedang berjalan`}>
          <button type="button" className="font-semibold underline" onClick={() => onBuka("asesmen", a.id)}>Lanjutkan penilaian</button>
        </Alert>
      )}
      <Card>
        <CardHeader
          title="Pemeriksaan otomatis"
          description="Dihitung dari konfigurasi & data sistem saat ini. Hanya saran bukti — penilai tetap memutuskan status butir."
          actions={<Button size="sm" variant="outline" icon={<RefreshCw />} loading={isFetching} onClick={() => refetch()}>Periksa ulang</Button>}
        />
        {error ? (
          <Alert tone="danger" title="Gagal menjalankan pemeriksaan">{String(error)}</Alert>
        ) : isLoading || !cek ? (
          <Spinner className="py-8" />
        ) : (
          <ul className="divide-y divide-border">
            {Object.entries(cek).map(([k, c]) => (
              <li key={k} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{LABEL_CEK[k] ?? k}</p>
                  <p className="text-xs text-muted">{c.keterangan}</p>
                </div>
                <CekBadge c={c} />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

// =============================================================================
// Asesmen — penilaian butir
// =============================================================================
function ButirEditor({ asesmenId, h, bisaUbah, onTemuan }: { asesmenId: number; h: HasilButir; bisaUbah: boolean; onTemuan: (h: HasilButir) => void }) {
  const act = useAsesmenAction();
  const [buka, setBuka] = useState(false);
  const [dok, setDok] = useState(false);
  const [err, setErr] = useState<Record<string, string>>({});
  const [f, setF] = useState<{ status: StatusButir; bukti: string; catatan: string; muat_ulang_otomatis: boolean }>({ status: h.status === "BELUM" ? (h.hasil_otomatis?.status ?? "MEMENUHI") : h.status, bukti: h.bukti ?? "", catatan: h.catatan ?? "", muat_ulang_otomatis: false });
  const simpan = async () => {
    setErr({});
    try {
      await act.mutateAsync({ method: "put", path: `/asesmen-keamanan/asesmen/${asesmenId}/hasil/${h.kontrol_id}`, body: { ...f, bukti: f.bukti || null, catatan: f.catatan || null } });
      toast.success(`${h.kode}: ${STATUS_BUTIR[f.status as StatusButir].label}`);
      setBuka(false);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <li className="rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm"><span className="mr-2 font-mono text-xs font-semibold">{h.kode}</span>{h.judul}</p>
          {h.panduan_bukti && <p className="mt-0.5 text-xs text-muted">Bukti yang diharapkan: {h.panduan_bukti}</p>}
          {h.hasil_otomatis && <p className="mt-1 flex flex-wrap items-center gap-1 text-xs"><span className="text-muted">Cek otomatis:</span><CekBadge c={h.hasil_otomatis} /><span className="text-muted">{h.hasil_otomatis.keterangan}</span></p>}
          {!buka && h.status !== "BELUM" && (
            <p className="mt-1 text-xs text-muted">
              {h.bukti && <>Bukti: {h.bukti} · </>}
              {h.catatan && <>Catatan: {h.catatan} · </>}
              {h.penilai_nama ?? "-"} {tanggalJam(h.dinilai_at)}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <StatusBadge status={h.status} map={STATUS_BUTIR} />
          <Button size="xs" variant="ghost" icon={<Paperclip />} onClick={() => setDok(true)} aria-label="Lampiran bukti">{h.jumlah_bukti}</Button>
          {bisaUbah && !buka && <Button size="xs" variant="outline" icon={<Pencil />} onClick={() => setBuka(true)}>Nilai</Button>}
          {bisaUbah && h.status === "TIDAK_MEMENUHI" && <Button size="xs" variant="ghost" icon={<Bug />} onClick={() => onTemuan(h)}>Temuan</Button>}
        </div>
      </div>
      {buka && (
        <div className="mt-3 space-y-3 border-t border-border pt-3">
          <FormGrid cols={3}>
            <Field label="Status" error={err.status}>
              <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as StatusButir })} options={(Object.keys(STATUS_BUTIR) as StatusButir[]).map((s) => ({ value: s, label: STATUS_BUTIR[s].label }))} />
            </Field>
            <Field label="Bukti" required={f.status === "MEMENUHI" || f.status === "SEBAGIAN"} error={err.bukti} className="sm:col-span-2" hint="Uraian bukti atau unggah lampiran">
              <Textarea rows={2} maxLength={2000} value={f.bukti} onChange={(e) => setF({ ...f, bukti: e.target.value })} />
            </Field>
            <Field label="Catatan / rencana tindak lanjut" required={f.status === "TIDAK_MEMENUHI" || f.status === "TIDAK_BERLAKU"} error={err.catatan} className="sm:col-span-3">
              <Textarea rows={2} maxLength={1000} value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} />
            </Field>
          </FormGrid>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {h.cek_otomatis ? <Checkbox checked={f.muat_ulang_otomatis} onChange={(e) => setF({ ...f, muat_ulang_otomatis: e.target.checked })} label="Perbarui hasil cek otomatis saat menyimpan" /> : <span />}
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setBuka(false)}>Batal</Button>
              <Button size="sm" loading={act.isPending} onClick={simpan}>Simpan</Button>
            </div>
          </div>
        </div>
      )}
      <Drawer open={dok} onOpenChange={setDok} title={`Bukti ${h.kode}`} description={h.judul}>
        {dok && <LampiranPanel entitas="ssa_hasil" entitasId={h.id} title="Lampiran bukti" canUpload={bisaUbah} accept="image/*,application/pdf" jenisOptions={["Tangkapan layar", "Dokumen kebijakan / SOP", "Laporan uji", "Lainnya"]} />}
      </Drawer>
    </li>
  );
}

function AsesmenDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const { can } = useAuth();
  const kelola = can("asesmen_keamanan.kelola");
  const { data: a, isLoading, error } = useAsesmen(id);
  const act = useAsesmenAction();
  const [filter, setFilter] = useState("");
  const [aksi, setAksi] = useState<"selesai" | "batal" | null>(null);
  const [teks, setTeks] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const [temuan, setTemuan] = useState<HasilButir | null>(null);
  const grup = useMemo(() => {
    const m = new Map<string, HasilButir[]>();
    for (const h of a?.hasil ?? []) {
      if (filter && h.status !== filter) continue;
      m.set(h.bab, [...(m.get(h.bab) ?? []), h]);
    }
    return [...m.entries()];
  }, [a?.hasil, filter]);

  if (isLoading || !a) {
    return (
      <Drawer open onOpenChange={(o) => !o && onClose()} title="Asesmen" width="max-w-5xl">
        {error ? <Alert tone="danger" title="Gagal memuat asesmen">{String(error)}</Alert> : <Spinner className="py-16" />}
      </Drawer>
    );
  }
  const berjalan = a.status === "BERJALAN";
  const bisaUbah = kelola && berjalan;
  const persen = a.rekap.total ? Math.round(((a.rekap.total - a.rekap.belum) / a.rekap.total) * 100) : 0;
  const kirim = async () => {
    setErr({});
    try {
      await act.mutateAsync({ path: `/asesmen-keamanan/asesmen/${a.id}/${aksi}`, body: aksi === "selesai" ? { ringkasan: teks } : { alasan: teks } });
      toast.success(aksi === "selesai" ? "Asesmen diselesaikan" : "Asesmen dibatalkan");
      setAksi(null);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };

  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      width="max-w-5xl"
      title={`${a.no_asesmen} · ${a.judul}`}
      description={<span className="inline-flex flex-wrap items-center gap-2"><StatusBadge status={a.status} map={STATUS_ASESMEN} /><span>{a.periode}</span>{a.penanggung_jawab && <span>· PJ {a.penanggung_jawab}</span>}</span>}
      footer={
        <>
          <Button variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/asesmen-keamanan/${a.id}`, "_blank", "noopener")}>Cetak laporan</Button>
          {bisaUbah && <Button variant="danger-ghost" icon={<Ban />} onClick={() => { setErr({}); setTeks(""); setAksi("batal"); }}>Batalkan</Button>}
          {bisaUbah && <Button icon={<CheckCircle2 />} disabled={a.rekap.belum > 0} onClick={() => { setErr({}); setTeks(""); setAksi("selesai"); }}>Selesaikan</Button>}
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { l: "Dinilai", v: `${a.rekap.total - a.rekap.belum}/${a.rekap.total} (${persen}%)` },
            { l: "Memenuhi", v: a.rekap.memenuhi },
            { l: "Sebagian", v: a.rekap.sebagian },
            { l: "Tidak memenuhi", v: a.rekap.tidak },
            { l: "Tidak berlaku", v: a.rekap.tidak_berlaku },
            { l: a.status === "SELESAI" ? "Skor akhir" : "Skor sementara", v: (a.status === "SELESAI" ? a.skor : a.rekap.skor_sementara) != null ? `${angka((a.status === "SELESAI" ? a.skor : a.rekap.skor_sementara) as number, 2)}%` : "-" },
          ].map((x) => (
            <div key={x.l} className="rounded-xl border border-border p-3">
              <p className="text-xs text-muted">{x.l}</p>
              <p className="tabular text-lg font-bold">{x.v}</p>
            </div>
          ))}
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-surface-2"><div className="h-full bg-primary-600 transition-all" style={{ width: `${persen}%` }} /></div>
        {a.ringkasan && <Alert tone={a.status === "BATAL" ? "warning" : "success"} title={a.status === "BATAL" ? "Dibatalkan" : `Ringkasan — ${a.selesai_nama ?? ""} ${tanggalJam(a.selesai_at)}`}><p className="whitespace-pre-wrap">{a.ringkasan}</p></Alert>}
        {a.temuan.length > 0 && (
          <div className="rounded-xl border border-border p-3">
            <p className="mb-2 text-sm font-semibold">Temuan dari asesmen ini</p>
            <ul className="space-y-1 text-sm">
              {a.temuan.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs">{t.no_temuan}</span>{t.judul}<StatusBadge status={t.tingkat} map={TINGKAT_TEMUAN} /><StatusBadge status={t.status} map={STATUS_TEMUAN} /></li>
              ))}
            </ul>
          </div>
        )}
        <Field label="Saring status" className="w-56">
          <Select value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Semua butir" options={(Object.keys(STATUS_BUTIR) as StatusButir[]).map((s) => ({ value: s, label: STATUS_BUTIR[s].label }))} />
        </Field>
        {grup.map(([bab, items]) => (
          <section key={bab} className="space-y-2">
            <h3 className="text-sm font-bold text-fg">{bab} <span className="font-normal text-muted">({items.length})</span></h3>
            <ul className="space-y-2">
              {items.map((h) => <ButirEditor key={`${h.id}-${h.dinilai_at ?? ""}`} asesmenId={a.id} h={h} bisaUbah={bisaUbah} onTemuan={setTemuan} />)}
            </ul>
          </section>
        ))}
        {!grup.length && <EmptyState icon={<ListChecks />} title="Tidak ada butir dengan status ini" />}
      </div>
      <Modal
        open={aksi !== null}
        onOpenChange={(o) => !o && setAksi(null)}
        title={aksi === "selesai" ? "Selesaikan asesmen" : "Batalkan asesmen"}
        footer={<><Button variant="outline" onClick={() => setAksi(null)}>Kembali</Button><Button variant={aksi === "batal" ? "danger" : "primary"} loading={act.isPending} onClick={kirim}>{aksi === "selesai" ? "Selesaikan" : "Batalkan asesmen"}</Button></>}
      >
        <Field label={aksi === "selesai" ? "Ringkasan hasil & rencana perbaikan" : "Alasan pembatalan"} required error={aksi === "selesai" ? err.ringkasan : err.alasan}>
          <Textarea rows={5} maxLength={aksi === "selesai" ? 2000 : 255} value={teks} onChange={(e) => setTeks(e.target.value)} />
        </Field>
      </Modal>
      {temuan && <TemuanForm awal={null} bawaan={{ asesmen_id: a.id, judul: `${temuan.kode} — ${temuan.judul}`.slice(0, 255), referensi: temuan.sumber === "ASVS" ? `ASVS ${temuan.kode}` : temuan.kode }} onClose={() => setTemuan(null)} />}
    </Drawer>
  );
}

function AsesmenBaru({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number) => void }) {
  const act = useAsesmenAction();
  const bulan = new Date().getMonth();
  const [f, setF] = useState({ judul: "Self Security Assessment SIMRS", periode: `Semester ${bulan < 6 ? "I" : "II"} ${new Date().getFullYear()}`, penanggung_jawab: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = async () => {
    setErr({});
    try {
      const out = (await act.mutateAsync({ path: "/asesmen-keamanan/asesmen", body: f })) as { id: number; no_asesmen: string };
      toast.success(`Asesmen ${out.no_asesmen} dibuka — butir ber-cek otomatis sudah diberi saran bukti`);
      onCreated(out.id);
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Mulai asesmen baru" description="Seluruh butir katalog yang aktif disalin ke asesmen ini." onSubmit={simpan} footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button type="submit" loading={act.isPending}>Mulai</Button></>}>
      <div className="space-y-3">
        <Field label="Judul" required error={err.judul}><Input value={f.judul} maxLength={200} onChange={(e) => setF({ ...f, judul: e.target.value })} /></Field>
        <Field label="Periode" required error={err.periode}><Input value={f.periode} maxLength={40} onChange={(e) => setF({ ...f, periode: e.target.value })} /></Field>
        <Field label="Penanggung jawab" error={err.penanggung_jawab}><Input value={f.penanggung_jawab} maxLength={150} onChange={(e) => setF({ ...f, penanggung_jawab: e.target.value })} placeholder="mis. Kepala Instalasi SIMRS" /></Field>
      </div>
    </Modal>
  );
}

function AsesmenTab({ bukaId, setBukaId }: { bukaId: number | null; setBukaId: (id: number | null) => void }) {
  const { can } = useAuth();
  const { data, isLoading, error, refetch } = useAsesmenList();
  const [baru, setBaru] = useState(false);
  const adaBerjalan = (data ?? []).some((a) => a.status === "BERJALAN");
  const cols: Column<Asesmen>[] = [
    { key: "no", header: "No.", cell: (a) => <span className="font-mono text-xs font-semibold">{a.no_asesmen}</span> },
    { key: "judul", header: "Asesmen", cell: (a) => (<div><p className="font-medium">{a.judul}</p><p className="text-xs text-muted">{a.periode}{a.penanggung_jawab ? ` · PJ ${a.penanggung_jawab}` : ""}</p></div>) },
    { key: "skor", header: "Skor", cell: (a) => (a.skor != null ? <Badge tone={toneSkor(a.skor) === "info" ? "neutral" : toneSkor(a.skor)}>{angka(a.skor, 2)}%</Badge> : <span className="text-xs text-muted">-</span>) },
    { key: "waktu", header: "Dibuka / selesai", cell: (a) => <span className="text-xs">{tanggal(a.created_at)} → {a.selesai_at ? tanggal(a.selesai_at) : "-"}</span>, hideOnMobile: true },
    { key: "status", header: "Status", cell: (a) => <StatusBadge status={a.status} map={STATUS_ASESMEN} /> },
  ];
  return (
    <div className="space-y-4">
      {can("asesmen_keamanan.kelola") && (
        <div className="flex items-center justify-end gap-3">
          {adaBerjalan && <span className="text-xs text-muted">Selesaikan/batalkan asesmen berjalan sebelum membuka yang baru.</span>}
          <Button icon={<Plus />} disabled={adaBerjalan} onClick={() => setBaru(true)}>Asesmen baru</Button>
        </div>
      )}
      <Card padded={false}>
        <DataTable columns={cols} rows={data} rowKey={(a) => a.id} loading={isLoading} error={error ? String(error) : null} onRetry={() => refetch()} onRowClick={(a) => setBukaId(a.id)} empty={<EmptyState icon={<ClipboardCheck />} title="Belum ada asesmen" description="Lakukan self security assessment minimal tiap semester dan sebelum (re)kredensialing." />} />
      </Card>
      {baru && <AsesmenBaru onClose={() => setBaru(false)} onCreated={(id) => setBukaId(id)} />}
      {bukaId && <AsesmenDrawer key={bukaId} id={bukaId} onClose={() => setBukaId(null)} />}
    </div>
  );
}

// =============================================================================
// Katalog butir
// =============================================================================
function KontrolForm({ awal, onClose }: { awal: Kontrol | null; onClose: () => void }) {
  const act = useAsesmenAction();
  const [err, setErr] = useState<Record<string, string>>({});
  const [f, setF] = useState({ kode: awal?.kode ?? "INT-", bab: awal?.bab ?? "Internal RS", judul: awal?.judul ?? "", panduan_bukti: awal?.panduan_bukti ?? "", urutan: awal?.urutan ?? 9000 });
  const simpan = async () => {
    setErr({});
    try {
      if (awal) {
        const { bab, judul, panduan_bukti, urutan } = f;
        await act.mutateAsync({ method: "patch", path: `/asesmen-keamanan/kontrol/${awal.id}`, body: { bab, judul, panduan_bukti, urutan } });
      } else await act.mutateAsync({ path: "/asesmen-keamanan/kontrol", body: f });
      toast.success("Butir periksa disimpan");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="lg" title={awal ? `Ubah ${awal.kode}` : "Tambah butir internal"} onSubmit={simpan} footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button type="submit" loading={act.isPending}>Simpan</Button></>}>
      <FormGrid>
        <Field label="Kode" required error={err.kode} hint="Huruf besar/angka/titik/-"><Input value={f.kode} disabled={Boolean(awal)} maxLength={30} onChange={(e) => setF({ ...f, kode: e.target.value.toUpperCase() })} /></Field>
        <Field label="Urutan" error={err.urutan}><AngkaInput value={f.urutan} onChange={(v) => setF({ ...f, urutan: v === "" ? 0 : v })} /></Field>
        <Field label="Bab / kelompok" required error={err.bab} className="sm:col-span-2"><Input value={f.bab} maxLength={120} onChange={(e) => setF({ ...f, bab: e.target.value })} /></Field>
        <Field label="Butir periksa" required error={err.judul} className="sm:col-span-2"><Textarea rows={2} maxLength={500} value={f.judul} onChange={(e) => setF({ ...f, judul: e.target.value })} /></Field>
        <Field label="Bukti yang diharapkan" error={err.panduan_bukti} className="sm:col-span-2"><Input value={f.panduan_bukti} maxLength={500} onChange={(e) => setF({ ...f, panduan_bukti: e.target.value })} /></Field>
      </FormGrid>
    </Modal>
  );
}

function KatalogTab() {
  const { can } = useAuth();
  const kelola = can("asesmen_keamanan.kelola");
  const { data, isLoading, error, refetch } = useKontrol();
  const act = useAsesmenAction();
  const [form, setForm] = useState<Kontrol | "baru" | null>(null);
  const [sumber, setSumber] = useState("");
  const rows = (data ?? []).filter((k) => !sumber || k.sumber === sumber);
  const toggle = async (k: Kontrol, aktif: boolean) => {
    try {
      await act.mutateAsync({ method: "patch", path: `/asesmen-keamanan/kontrol/${k.id}`, body: { aktif } });
      toast.success(`${k.kode} ${aktif ? "diaktifkan" : "dinonaktifkan"}`);
    } catch (e) {
      toastGagal(e);
    }
  };
  const cols: Column<Kontrol>[] = [
    { key: "kode", header: "Kode", cell: (k) => (<div><p className="font-mono text-xs font-semibold">{k.kode}</p><p className="text-xs text-muted">{LABEL_SUMBER[k.sumber]}</p></div>) },
    { key: "judul", header: "Butir", cell: (k) => (<div className="min-w-0"><p className="text-sm">{k.judul}</p><p className="text-xs text-muted">{k.bab}{k.panduan_bukti ? ` · ${k.panduan_bukti}` : ""}</p></div>) },
    { key: "cek", header: "Cek otomatis", cell: (k) => (k.cek_otomatis ? <Badge tone="info">{LABEL_CEK[k.cek_otomatis] ?? k.cek_otomatis}</Badge> : <span className="text-xs text-muted">-</span>), hideOnMobile: true },
    {
      key: "aktif",
      header: "Aktif",
      cell: (k) => (kelola ? <Switch checked={Boolean(k.aktif)} disabled={act.isPending} onChange={(v) => toggle(k, v)} /> : k.aktif ? <Badge tone="success">Aktif</Badge> : <Badge tone="neutral">Nonaktif</Badge>),
    },
    ...(kelola ? [{ key: "aksi", header: "", align: "right" as const, cell: (k: Kontrol) => (k.sumber === "INTERNAL" ? <Button size="icon-sm" variant="ghost" aria-label="Ubah" onClick={() => setForm(k)}><Pencil /></Button> : null) }] : []),
  ];
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Sumber" className="w-56"><Select value={sumber} onChange={(e) => setSumber(e.target.value)} placeholder="Semua" options={Object.entries(LABEL_SUMBER).map(([value, label]) => ({ value, label }))} /></Field>
          <p className="text-xs text-muted">Teks butir ASVS & kredensialing mengikuti sumber resmi — hanya dapat dinonaktifkan bila tidak berlaku.</p>
          {kelola && <Button className="ml-auto" icon={<Plus />} onClick={() => setForm("baru")}>Butir internal</Button>}
        </div>
      </Card>
      <Card padded={false}>
        <DataTable columns={cols} rows={rows} rowKey={(k) => k.id} loading={isLoading} error={error ? String(error) : null} onRetry={() => refetch()} empty={<EmptyState icon={<ListChecks />} title="Katalog kosong" />} />
      </Card>
      {form !== null && <KontrolForm awal={form === "baru" ? null : form} onClose={() => setForm(null)} />}
    </div>
  );
}

// =============================================================================
// Halaman
// =============================================================================
export function AsesmenKeamananPage() {
  const [u, setU] = useUrlState({ tab: "ringkasan", asesmen: "", pentest: "" });
  const { data: r } = useRingkasanAsesmen();
  const terbuka = r ? Object.entries(r.temuan_terbuka).reduce((n, [, v]) => n + (v ?? 0), 0) : 0;
  const kritis = r ? (r.temuan_terbuka.KRITIS ?? 0) + (r.temuan_terbuka.TINGGI ?? 0) : 0;
  return (
    <div className="space-y-5">
      <PageHeader title="Asesmen Keamanan & Pentest" description="Self security assessment OWASP ASVS 4.0.3 L2, uji penetrasi pihak ketiga, dan remediasi temuan — bukti kredensialing FKRTL 2026." />
      <Tabs
        value={u.tab}
        onValueChange={(tab) => setU({ tab, asesmen: "", pentest: "" })}
        items={[
          { value: "ringkasan", label: "Ringkasan", icon: <ShieldQuestion /> },
          { value: "asesmen", label: "Asesmen", icon: <ClipboardCheck /> },
          { value: "pentest", label: "Pentest", icon: <Radar /> },
          { value: "temuan", label: "Temuan", icon: <Bug />, badge: terbuka ? <Badge tone={kritis ? "danger" : "warning"}>{terbuka}</Badge> : undefined },
          { value: "katalog", label: "Katalog butir", icon: <ListChecks /> },
        ]}
      >
        <TabPanel value="ringkasan" className="pt-5">{u.tab === "ringkasan" && <RingkasanTab onBuka={(tab, asesmen) => setU({ tab, asesmen: asesmen ? String(asesmen) : "", pentest: "" })} />}</TabPanel>
        <TabPanel value="asesmen" className="pt-5">{u.tab === "asesmen" && <AsesmenTab bukaId={u.asesmen ? Number(u.asesmen) : null} setBukaId={(id) => setU({ asesmen: id ? String(id) : "" })} />}</TabPanel>
        <TabPanel value="pentest" className="pt-5">{u.tab === "pentest" && <PentestTab onLihatTemuan={(id) => setU({ tab: "temuan", pentest: String(id), asesmen: "" })} />}</TabPanel>
        <TabPanel value="temuan" className="pt-5">{u.tab === "temuan" && <TemuanTab pentestId={u.pentest} onResetPentest={() => setU({ pentest: "" })} />}</TabPanel>
        <TabPanel value="katalog" className="pt-5">{u.tab === "katalog" && <KatalogTab />}</TabPanel>
      </Tabs>
    </div>
  );
}

