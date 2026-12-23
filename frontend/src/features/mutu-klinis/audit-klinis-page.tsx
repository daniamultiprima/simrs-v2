"use client";

/**
 * AUDIT KLINIS (N2-18) — siklus audit: topik & standar → kriteria terukur + target → sampel kasus dari RME →
 * penilaian kepatuhan per kriteria → analisis & rencana perbaikan → re-audit (siklus berikut).
 */
import { useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ClipboardCheck, Plus, RefreshCcw, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Radio, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Combobox } from "@/components/ui/combobox";
import { useConfirm } from "@/components/ui/confirm";
import { STATUS_AUDIT, opsiDari, pct, useAksi } from "./shared";

const K = "audit-klinis";
type Kriteria = { kode: string; uraian: string; target_persen: number; pengecualian?: string | null };
type RekapKriteria = Kriteria & { ya: number; tidak: number; na: number; kepatuhan: number | null; tercapai: boolean | null };
type Rekap = { sampel_dinilai: number; patuh_semua: number; kepatuhan_menyeluruh: number | null; kriteria: RekapKriteria[]; per_dpjp: { dokter_id: number | null; dokter_nama: string; sampel: number; patuh_semua: number; persen: number | null }[] };
type Audit = {
  id: number; no_audit: string; judul: string; topik: string; standar_acuan: string; tujuan: string | null; jenis_kunjungan: string[]; icd10_awalan: string[]; unit_ids: number[];
  dokter_id: number | null; dokter_nama: string | null; periode_dari: string; periode_sampai: string; kriteria: Kriteria[]; besar_sampel: number; populasi: number | null; siklus: number;
  induk_id: number | null; induk_no: string | null; status: string; analisis: string | null; rencana_perbaikan: string | null; tanggal_reaudit: string | null; jumlah_sampel: number; sampel_selesai: number;
  dibuat_nama: string | null; selesai_nama: string | null; selesai_at: string | null;
  rekap?: Rekap; induk?: { id: number; no_audit: string; siklus: number; periode_dari: string; periode_sampai: string; rekap: Rekap } | null; lanjutan?: { id: number; no_audit: string; siklus: number; status: string }[];
};
type Sampel = { id: number; urutan: number; kunjungan_id: number; status: string; hasil: Record<string, string> | null; patuh_semua: number | null; catatan: string | null; no_registrasi: string; jenis: string; waktu_selesai: string; no_rm: string; pasien: string; unit_nama: string | null; dokter_nama: string | null; icd_utama: string | null; pengaudit_nama: string | null };
type DetailSampel = {
  sampel: { id: number; hasil: Record<string, string> | null; catatan: string | null; status: string };
  kunjungan: { id: number; no_registrasi: string; jenis: string; waktu_daftar: string; waktu_selesai: string; cara_pulang: string | null; keadaan_pulang: string | null; keluhan_utama: string | null; no_rm: string; pasien: string; jenis_kelamin: string; unit_nama: string | null; dokter_nama: string | null };
  diagnosa: { icd10_kode: string; nama: string; tipe: string }[]; prosedur: { icd9_kode: string; nama: string; waktu: string }[];
  obat: { nama: string; aware: string | null; signa: string | null; rute: string | null }[]; cppt: { total: number; terverifikasi: number }; pathway: { nama: string; los_target_hari: number; status: string; alasan_keluar: string | null }[];
};
type Form = { judul: string; topik: string; standar_acuan: string; tujuan: string; jenis_kunjungan: string[]; icd10: string; unit_id: string; dokter_id: number | null; periode_dari: string; periode_sampai: string; kriteria: { kode: string; uraian: string; target_persen: string; pengecualian: string }[]; besar_sampel: string };

const JENIS = { RI: "Rawat inap", RJ: "Rawat jalan", IGD: "IGD" };
const formKosong = (): Form => ({ judul: "", topik: "", standar_acuan: "", tujuan: "", jenis_kunjungan: ["RI"], icd10: "", unit_id: "", dokter_id: null, periode_dari: toInputDate(new Date(Date.now() - 90 * 86_400_000)), periode_sampai: toInputDate(), kriteria: [{ kode: "K1", uraian: "", target_persen: "100", pengecualian: "" }], besar_sampel: "" });
const keBody = (f: Form) => ({
  judul: f.judul, topik: f.topik, standar_acuan: f.standar_acuan, tujuan: f.tujuan || null, jenis_kunjungan: f.jenis_kunjungan,
  icd10_awalan: f.icd10.split(/[,;\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean), unit_ids: f.unit_id ? [Number(f.unit_id)] : [], dokter_id: f.dokter_id,
  periode_dari: f.periode_dari, periode_sampai: f.periode_sampai,
  kriteria: f.kriteria.map((k) => ({ kode: k.kode.trim().toUpperCase(), uraian: k.uraian, target_persen: k.target_persen === "" ? null : Number(k.target_persen), pengecualian: k.pengecualian || null })),
  besar_sampel: f.besar_sampel === "" ? 0 : Number(f.besar_sampel),
});

function RekapTabel({ rekap, induk }: { rekap: Rekap; induk?: Rekap | null }) {
  return (
    <DataTable
      columns={[
        { key: "k", header: "Kriteria", cell: (k: RekapKriteria) => <div><p className="font-semibold">{k.kode} · {k.uraian}</p>{k.pengecualian && <p className="text-xs text-muted">Pengecualian: {k.pengecualian}</p>}</div> },
        { key: "n", header: "Ya / Tidak / NA", align: "center", cell: (k) => `${k.ya} / ${k.tidak} / ${k.na}` },
        { key: "p", header: "Kepatuhan", align: "right", cell: (k) => <Badge tone={k.tercapai == null ? "neutral" : k.tercapai ? "success" : "danger"}>{pct(k.kepatuhan)}</Badge> },
        { key: "t", header: "Target", align: "right", cell: (k) => `${k.target_persen}%` },
        ...(induk ? [{ key: "s", header: "Siklus lalu", align: "right" as const, cell: (k: RekapKriteria) => pct(induk.kriteria.find((x) => x.kode === k.kode)?.kepatuhan ?? null) }] : []),
      ]}
      rows={rekap.kriteria}
      rowKey={(k) => k.kode}
    />
  );
}

function NilaiModal({ audit, sampel, onClose }: { audit: Audit; sampel: Sampel | null; onClose: () => void }) {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: [K, "sampel", audit.id, sampel?.id], queryFn: () => api.get<DetailSampel>(`/mutu/audit-klinis/${audit.id}/sampel/${sampel!.id}`), enabled: Boolean(sampel) });
  const aksi = useAksi(K);
  const [hasil, setHasil] = useState<Record<string, string>>({});
  const [catatan, setCatatan] = useState("");
  const [siapId, setSiapId] = useState<number | null>(null);
  if (data && siapId !== data.sampel.id) {
    setSiapId(data.sampel.id);
    setHasil(data.sampel.hasil ?? {});
    setCatatan(data.sampel.catatan ?? "");
  }
  const bisaIsi = audit.status === "PENGUMPULAN";
  const simpan = async () => {
    const kurang = audit.kriteria.filter((k) => !hasil[k.kode]);
    if (kurang.length) return toast.error(`Nilai semua kriteria (belum: ${kurang.map((k) => k.kode).join(", ")})`);
    try {
      await aksi.mutateAsync({ method: "put", path: `/mutu/audit-klinis/${audit.id}/sampel/${sampel!.id}`, body: { hasil, catatan: catatan || null } });
      toast.success("Penilaian sampel tersimpan");
      onClose();
    } catch (e) {
      toastGagal(e);
    }
  };
  const k = data?.kunjungan;
  return (
    <Modal open={Boolean(sampel)} onOpenChange={(o) => !o && onClose()} size="xl" title={sampel ? `Sampel #${sampel.urutan} — RM ${sampel.no_rm}` : "Sampel"} onSubmit={bisaIsi ? simpan : undefined} footer={<><Button variant="ghost" onClick={onClose}>Tutup</Button>{bisaIsi && <Button type="submit" loading={aksi.isPending}>Simpan penilaian</Button>}</>}>
      {isLoading ? <Skeleton className="h-48" /> : error || !data || !k ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : (
        <div className="space-y-4">
          <DescList cols={3} items={[
            { label: "Pasien", value: `${k.pasien} (${k.jenis_kelamin}) · RM ${k.no_rm}` },
            { label: "Kunjungan", value: `${k.no_registrasi} · ${k.jenis}` },
            { label: "Periode", value: `${tanggal(k.waktu_daftar)} – ${tanggal(k.waktu_selesai)}` },
            { label: "Ruang / DPJP", value: `${k.unit_nama ?? "-"} · ${k.dokter_nama ?? "-"}` },
            { label: "Cara/keadaan pulang", value: [k.cara_pulang, k.keadaan_pulang].filter(Boolean).join(" · ") || "-" },
            { label: "CPPT terverifikasi", value: `${data.cppt.terverifikasi}/${data.cppt.total}` },
          ]} />
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <div><p className="font-semibold">Diagnosis</p><ul className="list-disc pl-5 text-muted">{data.diagnosa.map((d) => <li key={`${d.icd10_kode}${d.tipe}`}>{d.icd10_kode} {d.nama} <span className="text-xs">({d.tipe.toLowerCase()})</span></li>)}{!data.diagnosa.length && <li>-</li>}</ul></div>
            <div><p className="font-semibold">Prosedur</p><ul className="list-disc pl-5 text-muted">{data.prosedur.map((p) => <li key={`${p.icd9_kode}${p.waktu}`}>{p.icd9_kode} {p.nama}</li>)}{!data.prosedur.length && <li>-</li>}</ul></div>
            <div><p className="font-semibold">Obat ({data.obat.length})</p><p className="text-muted">{data.obat.slice(0, 15).map((o) => `${o.nama}${o.aware ? ` [${o.aware}]` : ""}`).join(", ") || "-"}</p></div>
            <div><p className="font-semibold">Clinical pathway</p><p className="text-muted">{data.pathway.map((p) => `${p.nama} (target ${p.los_target_hari} hr, ${p.status.toLowerCase()})`).join("; ") || "-"}</p></div>
          </div>
          <Link href={`/kunjungan/${k.id}`} target="_blank" className="inline-block text-sm font-semibold text-primary-600 hover:underline">Buka RME lengkap ↗</Link>
          <Card>
            <CardHeader title="Penilaian kriteria" description="YA = sesuai standar · TIDAK = tidak sesuai · NA = tidak berlaku/pengecualian" />
            <div className="space-y-3">
              {audit.kriteria.map((kr) => (
                <div key={kr.kode} className="flex flex-col gap-2 border-b border-border pb-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="text-sm"><p className="font-semibold">{kr.kode} · {kr.uraian}</p>{kr.pengecualian && <p className="text-xs text-muted">Pengecualian: {kr.pengecualian}</p>}</div>
                  <div className="flex gap-3">
                    {["YA", "TIDAK", "NA"].map((v) => <Radio key={v} name={`k-${kr.kode}`} label={v} disabled={!bisaIsi} checked={hasil[kr.kode] === v} onChange={() => setHasil({ ...hasil, [kr.kode]: v })} />)}
                  </div>
                </div>
              ))}
              <Field label="Catatan"><Textarea rows={2} maxLength={2000} disabled={!bisaIsi} value={catatan} onChange={(e) => setCatatan(e.target.value)} /></Field>
            </div>
          </Card>
        </div>
      )}
    </Modal>
  );
}

function AuditDrawer({ id, onClose, kelola, isi, onBuka }: { id: number | null; onClose: () => void; kelola: boolean; isi: boolean; onBuka: (id: number) => void }) {
  const { data: a, isLoading, error, refetch } = useQuery({ queryKey: [K, "detail", id], queryFn: () => api.get<Audit>(`/mutu/audit-klinis/${id}`), enabled: Boolean(id) });
  const sampel = useQuery({ queryKey: [K, "sampel", id], queryFn: () => api.get<Sampel[]>(`/mutu/audit-klinis/${id}/sampel`), enabled: Boolean(id) && Boolean(a && a.status !== "PERENCANAAN") });
  const aksi = useAksi(K);
  const confirm = useConfirm();
  const [nilai, setNilai] = useState<Sampel | null>(null);
  const [ambil, setAmbil] = useState<{ besar: string; metode: string } | null>(null);
  const [selesai, setSelesai] = useState<{ analisis: string; rencana_perbaikan: string; tanggal_reaudit: string } | null>(null);
  const [reaudit, setReaudit] = useState<{ periode_dari: string; periode_sampai: string } | null>(null);
  const jalankan = async (path: string, body: unknown, pesan: string) => {
    try {
      const r = (await aksi.mutateAsync({ path, body })) as Audit;
      toast.success(pesan);
      return r;
    } catch (e) {
      toastGagal(e);
      return null;
    }
  };
  const buatReaudit = async () => { if (!a || !reaudit) return; const r = await jalankan(`/mutu/audit-klinis/${a.id}/reaudit`, reaudit, "Re-audit dibuat"); if (r) { setReaudit(null); onBuka(r.id); } };
  return (
    <Drawer open={id !== null} onOpenChange={(o) => !o && onClose()} width="max-w-4xl" title={a ? `${a.no_audit} — ${a.judul}` : "Audit klinis"}>
      {isLoading ? <Skeleton className="h-64" /> : error || !a ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : (
        <div className="space-y-5">
          <DescList items={[
            { label: "Status", value: <StatusBadge status={a.status} map={STATUS_AUDIT} /> },
            { label: "Siklus", value: `${a.siklus}${a.induk_no ? ` (re-audit dari ${a.induk_no})` : ""}` },
            { label: "Topik", value: a.topik },
            { label: "Standar acuan", value: a.standar_acuan },
            { label: "Populasi", value: `${a.jenis_kunjungan.map((j) => JENIS[j as keyof typeof JENIS] ?? j).join(", ")}${a.icd10_awalan.length ? ` · ICD ${a.icd10_awalan.join(", ")}` : ""}${a.dokter_nama ? ` · DPJP ${a.dokter_nama}` : ""}` },
            { label: "Periode data", value: `${tanggal(a.periode_dari)} – ${tanggal(a.periode_sampai)}` },
            { label: "Sampel", value: a.status === "PERENCANAAN" ? `rencana ${a.besar_sampel || "otomatis (Slovin)"}` : `${a.sampel_selesai}/${a.jumlah_sampel} dinilai dari populasi ${angka(a.populasi ?? 0)}` },
            ...(a.tanggal_reaudit ? [{ label: "Rencana re-audit", value: tanggal(a.tanggal_reaudit) }] : []),
          ]} />
          <div className="flex flex-wrap gap-2">
            {kelola && a.status === "PERENCANAAN" && <Button icon={<ClipboardCheck />} onClick={() => setAmbil({ besar: String(a.besar_sampel || ""), metode: "ACAK" })}>Ambil sampel</Button>}
            {kelola && a.status === "PENGUMPULAN" && <Button disabled={a.sampel_selesai < a.jumlah_sampel} onClick={() => jalankan(`/mutu/audit-klinis/${a.id}/analisis`, {}, "Masuk tahap analisis")}>Lanjut ke analisis</Button>}
            {kelola && a.status === "ANALISIS" && <Button onClick={() => setSelesai({ analisis: a.analisis ?? "", rencana_perbaikan: a.rencana_perbaikan ?? "", tanggal_reaudit: "" })}>Selesaikan audit</Button>}
            {kelola && a.status === "SELESAI" && !a.lanjutan?.some((x) => x.status !== "BATAL") && <Button icon={<RefreshCcw />} variant="outline" onClick={() => setReaudit({ periode_dari: toInputDate(), periode_sampai: toInputDate(new Date(Date.now() + 90 * 86_400_000)) })}>Buat re-audit</Button>}
            {kelola && !["SELESAI", "BATAL"].includes(a.status) && (
              <Button variant="danger-ghost" onClick={async () => { const ok = await confirm({ title: "Batalkan audit?", reason: true, reasonMinLength: 5, tone: "danger" }); if (ok && ok !== true) await jalankan(`/mutu/audit-klinis/${a.id}/batal`, { alasan: ok.reason }, "Audit dibatalkan"); }}>Batalkan</Button>
            )}
          </div>
          {a.lanjutan && a.lanjutan.length > 0 && <Alert tone="info">Re-audit: {a.lanjutan.map((x) => <button key={x.id} type="button" className="mr-2 font-semibold underline" onClick={() => onBuka(x.id)}>{x.no_audit} (siklus {x.siklus}, {x.status.toLowerCase()})</button>)}</Alert>}
          {a.rekap && a.status !== "PERENCANAAN" && (
            <Card padded={false}>
              <CardHeader className="p-4 pb-0" title={`Kepatuhan per kriteria — menyeluruh ${pct(a.rekap.kepatuhan_menyeluruh)}`} description={`${a.rekap.sampel_dinilai} sampel dinilai · ${a.rekap.patuh_semua} patuh seluruh kriteria${a.induk ? ` · siklus lalu ${pct(a.induk.rekap.kepatuhan_menyeluruh)}` : ""}`} />
              <RekapTabel rekap={a.rekap} induk={a.induk?.rekap} />
            </Card>
          )}
          {a.status === "PERENCANAAN" && (
            <Card>
              <CardHeader title="Kriteria" />
              <ul className="list-disc space-y-1 pl-5 text-sm">{a.kriteria.map((k) => <li key={k.kode}><span className="font-semibold">{k.kode}</span> {k.uraian} — target {k.target_persen}%</li>)}</ul>
            </Card>
          )}
          {(a.analisis || a.rencana_perbaikan) && a.status === "SELESAI" && <DescList cols={1} items={[{ label: "Analisis", value: a.analisis ?? "-" }, { label: "Rencana perbaikan", value: a.rencana_perbaikan ?? "-" }]} />}
          {a.rekap && a.rekap.per_dpjp.length > 0 && (
            <Card padded={false}>
              <CardHeader className="p-4 pb-0" title="Kepatuhan menyeluruh per DPJP" />
              <DataTable columns={[{ key: "d", header: "DPJP", cell: (d: Rekap["per_dpjp"][number]) => d.dokter_nama }, { key: "s", header: "Sampel", align: "right", cell: (d) => d.sampel }, { key: "p", header: "Patuh semua", align: "right", cell: (d) => `${d.patuh_semua} (${pct(d.persen)})` }]} rows={a.rekap.per_dpjp} rowKey={(d) => d.dokter_id ?? 0} />
            </Card>
          )}
          {a.status !== "PERENCANAAN" && (
            <Card padded={false}>
              <CardHeader className="p-4 pb-0" title="Sampel kasus" description="Identitas diminimalkan. Klik untuk menilai/melihat ringkasan RME (tercatat di log akses RM)." />
              <DataTable
                columns={[
                  { key: "u", header: "#", cell: (s: Sampel) => s.urutan },
                  { key: "p", header: "Pasien", cell: (s) => <div><p className="font-semibold">{s.pasien}</p><p className="text-xs text-muted">RM {s.no_rm} · {s.no_registrasi}</p></div> },
                  { key: "d", header: "DPJP / diagnosis", hideOnMobile: true, cell: (s) => `${s.dokter_nama ?? "-"} · ${s.icd_utama ?? "-"}` },
                  { key: "s", header: "Status", cell: (s) => s.status === "SELESAI" ? <Badge tone={s.patuh_semua ? "success" : s.patuh_semua === 0 ? "danger" : "neutral"}>{s.patuh_semua ? "Patuh" : s.patuh_semua === 0 ? "Tidak patuh" : "NA"}</Badge> : <Badge tone="warning">Belum</Badge> },
                ]}
                rows={sampel.data}
                rowKey={(s) => s.id}
                loading={sampel.isLoading}
                error={sampel.error ? errorMessage(sampel.error) : null}
                onRetry={() => sampel.refetch()}
                onRowClick={(s) => (isi || kelola ? setNilai(s) : undefined)}
              />
            </Card>
          )}
        </div>
      )}
      {a && <NilaiModal audit={a} sampel={nilai} onClose={() => setNilai(null)} />}
      <Modal open={Boolean(ambil)} onOpenChange={(o) => !o && setAmbil(null)} title="Ambil sampel dari RME" footer={<><Button variant="ghost" onClick={() => setAmbil(null)}>Batal</Button><Button loading={aksi.isPending} onClick={async () => { if (!a || !ambil) return; const r = await jalankan(`/mutu/audit-klinis/${a.id}/sampel`, { besar_sampel: ambil.besar === "" ? null : Number(ambil.besar), metode: ambil.metode }, "Sampel diambil"); if (r) setAmbil(null); }}>Ambil</Button></>}>
        {ambil && (
          <FormGrid cols={2}>
            <Field label="Besar sampel" hint="Kosong = rencana / saran Slovin (e = 10%)"><Input type="number" min={1} max={500} value={ambil.besar} onChange={(e) => setAmbil({ ...ambil, besar: e.target.value })} /></Field>
            <Field label="Metode"><Select value={ambil.metode} onChange={(e) => setAmbil({ ...ambil, metode: e.target.value })} options={[{ value: "ACAK", label: "Acak sederhana" }, { value: "STRATA_DPJP", label: "Proporsional per DPJP" }]} /></Field>
          </FormGrid>
        )}
      </Modal>
      <Modal open={Boolean(selesai)} onOpenChange={(o) => !o && setSelesai(null)} size="lg" title="Selesaikan audit" footer={<><Button variant="ghost" onClick={() => setSelesai(null)}>Batal</Button><Button loading={aksi.isPending} onClick={async () => { if (!a || !selesai) return; if (selesai.analisis.trim().length < 10 || selesai.rencana_perbaikan.trim().length < 10) return toast.error("Analisis & rencana perbaikan minimal 10 karakter"); const r = await jalankan(`/mutu/audit-klinis/${a.id}/selesai`, { ...selesai, tanggal_reaudit: selesai.tanggal_reaudit || null }, "Audit selesai"); if (r) setSelesai(null); }}>Simpan</Button></>}>
        {selesai && (
          <FormGrid cols={1}>
            <Field label="Analisis penyebab ketidakpatuhan" required><Textarea rows={4} maxLength={10000} value={selesai.analisis} onChange={(e) => setSelesai({ ...selesai, analisis: e.target.value })} /></Field>
            <Field label="Rencana perbaikan" required><Textarea rows={4} maxLength={10000} value={selesai.rencana_perbaikan} onChange={(e) => setSelesai({ ...selesai, rencana_perbaikan: e.target.value })} /></Field>
            <Field label="Rencana tanggal re-audit"><Input type="date" min={a?.periode_sampai?.slice(0, 10)} value={selesai.tanggal_reaudit} onChange={(e) => setSelesai({ ...selesai, tanggal_reaudit: e.target.value })} /></Field>
          </FormGrid>
        )}
      </Modal>
      <Modal open={Boolean(reaudit)} onOpenChange={(o) => !o && setReaudit(null)} title="Re-audit (siklus berikut)" onSubmit={buatReaudit} footer={<><Button variant="ghost" onClick={() => setReaudit(null)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Buat</Button></>}>
        {reaudit && (
          <FormGrid cols={2}>
            <Field label="Periode data dari"><Input type="date" value={reaudit.periode_dari} onChange={(e) => setReaudit({ ...reaudit, periode_dari: e.target.value })} /></Field>
            <Field label="Sampai"><Input type="date" min={reaudit.periode_dari} value={reaudit.periode_sampai} onChange={(e) => setReaudit({ ...reaudit, periode_sampai: e.target.value })} /></Field>
          </FormGrid>
        )}
      </Modal>
    </Drawer>
  );
}

function RencanaModal({ form, setForm, onClose, onSimpan, pending }: { form: Form | null; setForm: (f: Form) => void; onClose: () => void; onSimpan: () => void; pending: boolean }) {
  const units = useQuery({ queryKey: ["unit-options", "semua"], queryFn: () => api.get<{ value: number; label: string }[]>("/master/unit/options"), staleTime: 10 * 60_000 });
  const [pra, setPra] = useState<{ populasi: number; saran_sampel: number } | null>(null);
  const cek = async () => {
    if (!form) return;
    try {
      const b = keBody(form);
      setPra(await api.post<{ populasi: number; saran_sampel: number }>("/mutu/audit-klinis/pratinjau", { jenis_kunjungan: b.jenis_kunjungan, icd10_awalan: b.icd10_awalan, unit_ids: b.unit_ids, dokter_id: b.dokter_id, periode_dari: b.periode_dari, periode_sampai: b.periode_sampai }));
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Modal open={Boolean(form)} onOpenChange={(o) => !o && onClose()} size="xl" title="Rencana audit klinis" footer={<><Button variant="ghost" onClick={onClose}>Batal</Button><Button loading={pending} onClick={onSimpan}>Simpan rencana</Button></>}>
      {form && (
        <div className="space-y-4">
          <FormGrid cols={2}>
            <Field label="Judul" required className="sm:col-span-2"><Input value={form.judul} maxLength={200} onChange={(e) => setForm({ ...form, judul: e.target.value })} /></Field>
            <Field label="Topik & alasan dipilih" required className="sm:col-span-2" hint="Mis. volume tinggi, risiko tinggi, bermasalah (high volume/high risk/problem prone)"><Textarea rows={2} maxLength={500} value={form.topik} onChange={(e) => setForm({ ...form, topik: e.target.value })} /></Field>
            <Field label="Standar acuan" required className="sm:col-span-2" hint="PPK / clinical pathway / PNPK"><Input value={form.standar_acuan} maxLength={500} onChange={(e) => setForm({ ...form, standar_acuan: e.target.value })} /></Field>
            <Field label="Tujuan" className="sm:col-span-2"><Input value={form.tujuan} maxLength={1000} onChange={(e) => setForm({ ...form, tujuan: e.target.value })} /></Field>
            <Field label="Jenis kunjungan" required>
              <div className="flex flex-wrap gap-3">{Object.entries(JENIS).map(([v, l]) => <Checkbox key={v} label={l} checked={form.jenis_kunjungan.includes(v)} onChange={(e) => setForm({ ...form, jenis_kunjungan: e.target.checked ? [...form.jenis_kunjungan, v] : form.jenis_kunjungan.filter((x) => x !== v) })} />)}</div>
            </Field>
            <Field label="Awalan ICD-10 diagnosis utama" hint="Pisahkan koma, mis. I21, I22 (kosong = semua)"><Input value={form.icd10} maxLength={200} onChange={(e) => setForm({ ...form, icd10: e.target.value })} /></Field>
            <Field label="Unit (opsional)"><Select value={form.unit_id} onChange={(e) => setForm({ ...form, unit_id: e.target.value })} placeholder="Semua" options={(units.data ?? []).map((u) => ({ value: String(u.value), label: u.label }))} /></Field>
            <Field label="DPJP (opsional)"><Combobox<number> endpoint="/master/nakes/options" value={form.dokter_id} onChange={(v) => setForm({ ...form, dokter_id: v })} placeholder="Semua DPJP" /></Field>
            <Field label="Periode data dari" required><Input type="date" value={form.periode_dari} onChange={(e) => setForm({ ...form, periode_dari: e.target.value })} /></Field>
            <Field label="Sampai" required><Input type="date" min={form.periode_dari} value={form.periode_sampai} onChange={(e) => setForm({ ...form, periode_sampai: e.target.value })} /></Field>
            <Field label="Besar sampel" hint="Kosong = saran Slovin saat sampel diambil"><Input type="number" min={0} max={500} value={form.besar_sampel} onChange={(e) => setForm({ ...form, besar_sampel: e.target.value })} /></Field>
            <div className="flex items-end gap-2"><Button variant="outline" onClick={cek}>Pratinjau populasi</Button>{pra && <span className="pb-2 text-sm text-muted">Populasi {angka(pra.populasi)} · saran sampel {pra.saran_sampel}</span>}</div>
          </FormGrid>
          <Card>
            <CardHeader title="Kriteria terukur" actions={<Button size="sm" variant="outline" icon={<Plus />} disabled={form.kriteria.length >= 30} onClick={() => setForm({ ...form, kriteria: [...form.kriteria, { kode: `K${form.kriteria.length + 1}`, uraian: "", target_persen: "100", pengecualian: "" }] })}>Kriteria</Button>} />
            <div className="space-y-3">
              {form.kriteria.map((k, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-[6rem_1fr_7rem_auto]">
                  <Input aria-label="Kode" value={k.kode} maxLength={20} onChange={(e) => setForm({ ...form, kriteria: form.kriteria.map((x, j) => (j === i ? { ...x, kode: e.target.value } : x)) })} />
                  <div className="space-y-1">
                    <Input aria-label="Uraian kriteria" placeholder="Uraian kriteria/standar" value={k.uraian} maxLength={500} onChange={(e) => setForm({ ...form, kriteria: form.kriteria.map((x, j) => (j === i ? { ...x, uraian: e.target.value } : x)) })} />
                    <Input aria-label="Pengecualian" placeholder="Pengecualian (opsional)" value={k.pengecualian} maxLength={500} onChange={(e) => setForm({ ...form, kriteria: form.kriteria.map((x, j) => (j === i ? { ...x, pengecualian: e.target.value } : x)) })} />
                  </div>
                  <Input aria-label="Target %" type="number" min={0} max={100} value={k.target_persen} onChange={(e) => setForm({ ...form, kriteria: form.kriteria.map((x, j) => (j === i ? { ...x, target_persen: e.target.value } : x)) })} />
                  <Button variant="danger-ghost" aria-label="Hapus kriteria" icon={<Trash2 />} disabled={form.kriteria.length <= 1} onClick={() => setForm({ ...form, kriteria: form.kriteria.filter((_, j) => j !== i) })} />
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </Modal>
  );
}

export function AuditKlinisPage() {
  const { can } = useAuth();
  const kelola = can("audit_klinis.kelola");
  const isi = can("audit_klinis.isi");
  const [f, setF] = useUrlState({ status: "", page: "1" });
  const list = useQuery({ queryKey: [K, "list", f], queryFn: ({ signal }) => api.list<Audit>("/mutu/audit-klinis", { status: f.status || undefined, page: Number(f.page) || 1 }, signal), placeholderData: keepPreviousData });
  const aksi = useAksi(K);
  const [id, setId] = useState<number | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const simpan = async () => {
    if (!form) return;
    if (!form.judul.trim() || !form.topik.trim() || !form.standar_acuan.trim()) return toast.error("Lengkapi judul, topik & standar acuan");
    if (!form.jenis_kunjungan.length) return toast.error("Pilih minimal satu jenis kunjungan");
    if (form.periode_sampai < form.periode_dari) return toast.error("Periode data tidak valid");
    if (form.kriteria.some((k) => !k.kode.trim() || !k.uraian.trim() || k.target_persen === "" || Number(k.target_persen) < 0 || Number(k.target_persen) > 100)) return toast.error("Lengkapi kode, uraian & target (0–100) setiap kriteria");
    try {
      const r = (await aksi.mutateAsync({ path: "/mutu/audit-klinis", body: keBody(form) })) as Audit;
      toast.success(`Rencana ${r.no_audit} tersimpan`);
      setForm(null);
      setId(r.id);
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <div className="space-y-6">
      <PageHeader title="Audit Klinis" description="Siklus audit klinis/medis: kriteria terukur → sampel kasus dari RME → kepatuhan → rencana perbaikan → re-audit (STARKES PMKP/KPS)." />
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <Field label="Status" className="w-56"><Select value={f.status} onChange={(e) => setF({ status: e.target.value, page: "1" })} placeholder="Semua" options={opsiDari(STATUS_AUDIT)} /></Field>
          {kelola && <Button className="ml-auto" icon={<Plus />} onClick={() => setForm(formKosong())}>Rencana audit</Button>}
        </div>
        <DataTable
          columns={[
            { key: "n", header: "No.", cell: (a: Audit) => <span className="font-mono text-[13px] font-semibold">{a.no_audit}</span> },
            { key: "j", header: "Judul", cell: (a) => <div><p className="font-semibold">{a.judul}</p><p className="text-xs text-muted">Siklus {a.siklus}{a.induk_no ? ` · re-audit ${a.induk_no}` : ""}</p></div> },
            { key: "p", header: "Periode", hideOnMobile: true, cell: (a) => `${tanggal(a.periode_dari)} – ${tanggal(a.periode_sampai)}` },
            { key: "s", header: "Sampel", hideOnMobile: true, cell: (a) => (a.jumlah_sampel ? `${a.sampel_selesai}/${a.jumlah_sampel}` : "-") },
            { key: "t", header: "Status", cell: (a) => <StatusBadge status={a.status} map={STATUS_AUDIT} /> },
          ]}
          rows={list.data?.data}
          rowKey={(a) => a.id}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={() => list.refetch()}
          onRowClick={(a) => setId(a.id)}
          empty={<EmptyState icon={<ClipboardCheck />} title="Belum ada audit klinis" />}
        />
        <Pagination meta={list.data?.meta} onPageChange={(p) => setF({ page: String(p) })} className="p-4" />
      </Card>
      <AuditDrawer id={id} onClose={() => setId(null)} kelola={kelola} isi={isi} onBuka={setId} />
      <RencanaModal form={form} setForm={setForm} onClose={() => setForm(null)} onSimpan={simpan} pending={aksi.isPending} />
    </div>
  );
}
