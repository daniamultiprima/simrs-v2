"use client";

/**
 * KEPUASAN & KOMPLAIN — rekap indeks kepuasan (9 unsur), respon survei, QR per unit,
 * serta pengelolaan pengaduan dengan standar waktu tanggap (dasar INM 12 & 13).
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { MessageSquareWarning, Plus, Printer, QrCode as QrIcon, Smile } from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, relatif, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { PageHeader, Card, CardHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { QrCode } from "@/components/media/qr-code";
import { useOrigin } from "@/features/consent/use-origin";

type Rekap = { responden: number; ikm: number | null; mutu: string | null; unsur: { kode: string; unsur: string; nrr: number | null; indeks: number | null }[]; per_unit: { unit_nama: string; responden: number; ikm: number }[] };
type Komplain = { id: number; no_komplain: string; diterima_at: string; kanal: string; kategori: string; grading: "HIJAU" | "KUNING" | "MERAH"; pelapor_nama: string | null; pelapor_kontak: string | null; unit_nama: string | null; deskripsi: string; pic_nama: string | null; status: "BARU" | "DIPROSES" | "SELESAI"; tanggapan: string | null; ditanggapi_at: string | null; batas_jam: number; tepat_waktu: boolean | null; jam_tanggap: number };

const GRADE_TONE = { HIJAU: "success", KUNING: "warning", MERAH: "danger" } as const;
// PORTAL = komplain online dari portal pasien (N3-07); WHATSAPP juga dari chatbot (N3-06).
const KANAL = ["LANGSUNG", "TELEPON", "WHATSAPP", "EMAIL", "MEDSOS", "KOTAK_SARAN", "SURVEI", "PORTAL", "LAINNYA"];
const KATEGORI = ["PELAYANAN_MEDIS", "KEPERAWATAN", "ADMINISTRASI", "BIAYA", "FASILITAS", "PERILAKU_PETUGAS", "LAINNYA"];
const lbl = (s: string) => s.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());

function KomplainDetail({ k, onClose, onUpdated }: { k: Komplain | null; onClose: () => void; onUpdated: (k: Komplain) => void }) {
  const qc = useQueryClient();
  const [tanggapan, setTanggapan] = useState("");
  // Isi ulang form saat komplain yang dibuka berganti (pola "reset state saat key berubah").
  const [prevId, setPrevId] = useState<number | null>(null);
  if ((k?.id ?? null) !== prevId) {
    setPrevId(k?.id ?? null);
    setTanggapan(k?.tanggapan ?? "");
  }
  const aksi = useMutation({ mutationFn: (v: { path: string; body?: unknown }) => api.post<Komplain>(v.path, v.body), onSuccess: () => qc.invalidateQueries({ queryKey: ["kepuasan"] }) });
  if (!k) return null;
  return (
    <Drawer
      open={Boolean(k)}
      onOpenChange={(o) => !o && onClose()}
      title={k.no_komplain}
      description={`${lbl(k.kategori)} · ${lbl(k.kanal)}`}
      footer={
        k.status !== "SELESAI" && (
          <>
            <Button variant="outline" loading={aksi.isPending} onClick={() => aksi.mutateAsync({ path: `/kepuasan/komplain/${k.id}/tanggapi`, body: { tanggapan } }).then((baru) => { onUpdated(baru); toast.success("Tanggapan disimpan"); }).catch((e) => toastGagal(e))}>
              Simpan tanggapan
            </Button>
            <Button loading={aksi.isPending} disabled={!k.tanggapan || tanggapan.trim() !== (k.tanggapan ?? "").trim()} onClick={() => aksi.mutateAsync({ path: `/kepuasan/komplain/${k.id}/selesai` }).then(() => { toast.success("Pengaduan ditutup"); onClose(); }).catch((e) => toastGagal(e))}>
              Tutup pengaduan
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap gap-2">
          <Badge tone={GRADE_TONE[k.grading]}>{k.grading} · maks {k.batas_jam} jam</Badge>
          <Badge tone={k.status === "SELESAI" ? "success" : "warning"}>{k.status}</Badge>
          {k.tepat_waktu === false && <Badge tone="danger">Melewati standar waktu</Badge>}
        </div>
        <p>Diterima {tanggalJam(k.diterima_at)} · {k.pelapor_nama ?? "Anonim"} {k.pelapor_kontak ? `(${k.pelapor_kontak})` : ""} · {k.unit_nama ?? "-"}</p>
        <p className="whitespace-pre-wrap rounded-xl bg-surface-2 p-3">{k.deskripsi}</p>
        <Field label="Tanggapan / penyelesaian">
          <Textarea rows={5} disabled={k.status === "SELESAI"} value={tanggapan} onChange={(e) => setTanggapan(e.target.value)} />
        </Field>
        {k.ditanggapi_at && <p className="text-xs text-muted">Ditanggapi pertama {tanggalJam(k.ditanggapi_at)} ({k.jam_tanggap} jam setelah diterima)</p>}
      </div>
    </Drawer>
  );
}

export function KepuasanPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState(can("kepuasan.lihat") ? "rekap" : "komplain");
  const [dari, setDari] = useState(`${toInputDate().slice(0, 7)}-01`);
  const [sampai, setSampai] = useState(toInputDate());
  const [baru, setBaru] = useState(false);
  const [detail, setDetail] = useState<Komplain | null>(null);
  const origin = useOrigin();
  const p = { dari, sampai };
  const rekap = useQuery({ queryKey: ["kepuasan", "rekap", p], queryFn: () => api.get<Rekap>("/kepuasan/rekap", p), enabled: tab === "rekap" });
  const respon = useQuery({ queryKey: ["kepuasan", "respon", p], queryFn: () => api.get<{ id: number; unit_nama: string; nilai_ikm: number; saran: string | null; created_at: string }[]>("/kepuasan/respon", p), enabled: tab === "respon" });
  const komplain = useQuery({ queryKey: ["kepuasan", "komplain", p], queryFn: () => api.get<Komplain[]>("/kepuasan/komplain", p), enabled: tab === "komplain" });
  const units = useQuery({ queryKey: ["kepuasan", "unit"], queryFn: () => api.get<{ id: number; kode: string; nama: string; jenis: string }[]>("/kepuasan/unit"), enabled: tab === "qr" });
  const unitOpts = useQuery({ queryKey: ["unit", "options", "all"], queryFn: () => api.get<{ value: number; label: string }[]>("/master/unit/options"), staleTime: 10 * 60_000, enabled: baru });
  const [f, setF] = useState({ kanal: "LANGSUNG", kategori: "PELAYANAN_MEDIS", grading: "HIJAU", pelapor_nama: "", pelapor_kontak: "", unit_id: "", deskripsi: "" });
  const [err, setErr] = useState<string | null>(null);
  const simpan = useMutation({ mutationFn: (b: unknown) => api.post<Komplain>("/kepuasan/komplain", b), onSuccess: () => qc.invalidateQueries({ queryKey: ["kepuasan"] }) });

  const r = rekap.data;
  return (
    <>
      <PageHeader
        title="Survei Kepuasan & Pengaduan"
        description="Survei kepuasan pasien via QR dan pengelolaan pengaduan dengan standar waktu tanggap."
        actions={can("komplain.kelola") && <Button icon={<Plus />} onClick={() => { setErr(null); setBaru(true); }}>Catat pengaduan</Button>}
      />
      <Card padded={false} className="mb-4">
        <div className="flex flex-wrap items-center gap-3 p-4">
          <Input type="date" value={dari} onChange={(e) => setDari(e.target.value)} className="w-40" />
          <Input type="date" value={sampai} onChange={(e) => setSampai(e.target.value)} className="w-40" />
        </div>
      </Card>
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "rekap", label: "Indeks kepuasan", icon: <Smile />, hidden: !can("kepuasan.lihat") },
          { value: "respon", label: "Respon survei", hidden: !can("kepuasan.lihat") },
          { value: "komplain", label: "Pengaduan", icon: <MessageSquareWarning /> },
          { value: "qr", label: "QR survei per unit", icon: <QrIcon />, hidden: !can("kepuasan.lihat") },
        ]}
      >
        <TabPanel value="rekap">
          {rekap.isLoading || !r ? (
            <Spinner />
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                <StatCard label="Indeks kepuasan (25–100)" value={r.ikm == null ? "—" : angka(r.ikm, 2)} hint="Target INM ≥ 76,61" tone={r.ikm != null && r.ikm >= 76.61 ? "success" : "warning"} />
                <StatCard label="Mutu pelayanan" value={r.mutu ?? "—"} tone="info" />
                <StatCard label="Responden" value={angka(r.responden)} />
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card padded={false}>
                  <div className="p-4 pb-0"><CardHeader title="Nilai per unsur" description="NRR = rata-rata skala 1–4; indeks = NRR × 25" /></div>
                  <DataTable rows={r.unsur} rowKey={(u) => u.kode} columns={[{ key: "unsur", header: "Unsur" }, { key: "nrr", header: "NRR", align: "right", cell: (u) => (u.nrr == null ? "—" : angka(u.nrr, 2)) }, { key: "indeks", header: "Indeks", align: "right", cell: (u) => <b className="tabular">{u.indeks == null ? "—" : angka(u.indeks, 2)}</b> }]} />
                </Card>
                <Card padded={false}>
                  <div className="p-4 pb-0"><CardHeader title="Per unit" /></div>
                  <DataTable rows={r.per_unit} rowKey={(u) => u.unit_nama} empty={<EmptyState title="Belum ada respon" />} columns={[{ key: "unit_nama", header: "Unit" }, { key: "responden", header: "Responden", align: "right", cell: (u) => angka(u.responden) }, { key: "ikm", header: "Indeks", align: "right", cell: (u) => <b className="tabular">{angka(u.ikm, 2)}</b> }]} />
                </Card>
              </div>
            </div>
          )}
        </TabPanel>
        <TabPanel value="respon">
          <Card padded={false}>
            <DataTable rows={respon.data} loading={respon.isLoading} rowKey={(x) => x.id} empty={<EmptyState title="Belum ada respon" />} columns={[{ key: "w", header: "Waktu", cell: (x) => tanggalJam(x.created_at) }, { key: "unit_nama", header: "Unit" }, { key: "nilai", header: "Indeks", align: "right", cell: (x) => <b className="tabular">{angka(x.nilai_ikm, 2)}</b> }, { key: "saran", header: "Saran", cell: (x) => <span className="text-muted">{x.saran ?? "-"}</span> }]} />
          </Card>
        </TabPanel>
        <TabPanel value="komplain">
          <Card padded={false}>
            <DataTable<Komplain>
              rows={komplain.data}
              loading={komplain.isLoading}
              // Galat (mis. 403 tanpa izin pengaduan) ditampilkan — sebelumnya tabel kosong "Belum ada pengaduan".
              error={komplain.error ? errorMessage(komplain.error) : null}
              onRetry={() => komplain.refetch()}
              rowKey={(x) => x.id}
              onRowClick={can("komplain.kelola") ? setDetail : undefined}
              empty={<EmptyState title="Belum ada pengaduan" />}
              columns={[
                { key: "no", header: "No.", cell: (x) => <span className="font-semibold">{x.no_komplain}</span> },
                { key: "waktu", header: "Diterima", cell: (x) => relatif(x.diterima_at) },
                { key: "kategori", header: "Kategori", cell: (x) => lbl(x.kategori) },
                { key: "desk", header: "Isi", cell: (x) => <span className="line-clamp-2 text-muted">{x.deskripsi}</span> },
                { key: "grading", header: "Grading", cell: (x) => <Badge tone={GRADE_TONE[x.grading]}>{x.grading}</Badge> },
                { key: "tanggap", header: "Tanggap", cell: (x) => (x.tepat_waktu === true ? <Badge tone="success">Tepat waktu</Badge> : x.tepat_waktu === false ? <Badge tone="danger">Terlambat</Badge> : <Badge tone="warning">Menunggu ({x.jam_tanggap}/{x.batas_jam} jam)</Badge>) },
                { key: "status", header: "Status", cell: (x) => <Badge tone={x.status === "SELESAI" ? "success" : "neutral"}>{x.status}</Badge> },
              ]}
            />
          </Card>
        </TabPanel>
        <TabPanel value="qr">
          <div className="mb-3 flex justify-end">
            <Button variant="outline" icon={<Printer />} onClick={() => window.print()}>Cetak semua QR</Button>
          </div>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
            {units.data?.map((u) => (
              <Card key={u.id} className="avoid-break text-center">
                <p className="mb-2 font-bold">{u.nama}</p>
                {origin && <QrCode value={`${origin}/survei?unit=${encodeURIComponent(u.kode)}`} size={140} className="mx-auto" />}
                <p className="mt-2 text-xs text-muted">Pindai untuk mengisi survei kepuasan</p>
              </Card>
            ))}
          </div>
        </TabPanel>
      </Tabs>

      <Modal
        open={baru}
        onOpenChange={setBaru}
        title="Catat pengaduan"
        onSubmit={() => simpan.mutateAsync({ ...f, unit_id: f.unit_id ? Number(f.unit_id) : null, pelapor_nama: f.pelapor_nama || null, pelapor_kontak: f.pelapor_kontak || null }).then(() => { toast.success("Pengaduan dicatat"); setBaru(false); setF((x) => ({ ...x, deskripsi: "", pelapor_nama: "", pelapor_kontak: "" })); }).catch((e) => setErr(e instanceof ApiError && e.fields ? Object.values(e.fields).join(" · ") : errorMessage(e)))}
        footer={
          <>
            <Button variant="ghost" onClick={() => setBaru(false)}>Batal</Button>
            <Button type="submit" loading={simpan.isPending}>
              Simpan
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {err && <Alert tone="danger">{err}</Alert>}
          <FormGrid cols={3}>
            <Field label="Kanal"><Select value={f.kanal} onChange={(e) => setF((x) => ({ ...x, kanal: e.target.value }))} options={KANAL.map((k) => ({ value: k, label: lbl(k) }))} /></Field>
            <Field label="Kategori"><Select value={f.kategori} onChange={(e) => setF((x) => ({ ...x, kategori: e.target.value }))} options={KATEGORI.map((k) => ({ value: k, label: lbl(k) }))} /></Field>
            <Field label="Grading" hint="Merah ≤24 jam · Kuning ≤3 hari · Hijau ≤7 hari"><Select value={f.grading} onChange={(e) => setF((x) => ({ ...x, grading: e.target.value }))} options={["HIJAU", "KUNING", "MERAH"].map((g) => ({ value: g, label: g }))} /></Field>
            <Field label="Nama pelapor"><Input value={f.pelapor_nama} onChange={(e) => setF((x) => ({ ...x, pelapor_nama: e.target.value }))} /></Field>
            <Field label="Kontak"><Input value={f.pelapor_kontak} onChange={(e) => setF((x) => ({ ...x, pelapor_kontak: e.target.value }))} /></Field>
            <Field label="Unit terkait"><Select value={f.unit_id} onChange={(e) => setF((x) => ({ ...x, unit_id: e.target.value }))} placeholder="— Pilih —" options={unitOpts.data ?? []} /></Field>
          </FormGrid>
          <Field label="Isi pengaduan" required><Textarea rows={4} value={f.deskripsi} onChange={(e) => setF((x) => ({ ...x, deskripsi: e.target.value }))} /></Field>
        </div>
      </Modal>
      <KomplainDetail k={detail} onClose={() => setDetail(null)} onUpdated={setDetail} />
    </>
  );
}
