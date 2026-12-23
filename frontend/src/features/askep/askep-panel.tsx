"use client";

/**
 * Tab ASKEP di RME — proses keperawatan lengkap:
 *   Diagnosis (SDKI) → Luaran + kriteria hasil skala 1–5 (SLKI) → Intervensi (SIKI)
 *   → Implementasi (setiap tindakan) → Evaluasi SOAP per shift.
 * Memilih diagnosis otomatis menyarankan luaran & intervensi yang terpetakan.
 */
import { Fragment, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCheck, ClipboardPlus, HeartPulse, ListChecks, NotebookPen, Plus, Trash2, XCircle } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam, toInputDateTime } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Modal } from "@/components/ui/modal";
import { EmptyState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { askepApi, SKALA, STATUS_MASALAH, useAskep, useAskepMutation, useDiagnosaAskep, type DiagnosaDetail, type KriteriaNilai, type Rencana, type RencanaInput } from "./api";

const shiftSekarang = () => {
  const h = new Date().getHours();
  return h >= 7 && h < 14 ? "PAGI" : h >= 14 && h < 21 ? "SORE" : "MALAM";
};

export function AskepPanel({ kunjunganId, writable }: { kunjunganId: number; writable: boolean }) {
  const { can } = useAuth();
  const { data, isLoading } = useAskep(kunjunganId);
  const [form, setForm] = useState(false);
  const bisa = writable && can("askep.tulis");
  const rows = data ?? [];

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader
          title="Asuhan keperawatan"
          description="Standar SDKI–SLKI–SIKI (PPNI). Evaluasi dengan status Teratasi menutup rencana otomatis."
          icon={<HeartPulse />}
          actions={bisa ? <Button size="sm" icon={<Plus />} onClick={() => setForm(true)}>Diagnosis keperawatan</Button> : null}
        />
        {isLoading ? <Spinner /> : !rows.length && <EmptyState title="Belum ada rencana asuhan" description="Tambahkan diagnosis keperawatan berdasarkan hasil pengkajian." icon={<HeartPulse />} />}
      </Card>
      {rows.map((r) => <RencanaCard key={r.id} r={r} kunjunganId={kunjunganId} bisa={bisa} />)}
      {form && <RencanaForm kunjunganId={kunjunganId} onClose={() => setForm(false)} />}
    </div>
  );
}

function RencanaCard({ r, kunjunganId, bisa }: { r: Rencana; kunjunganId: number; bisa: boolean }) {
  const { user } = useAuth();
  const confirm = useConfirm();
  const [dlg, setDlg] = useState<null | "impl" | "eval">(null);
  const status = useAskepMutation(kunjunganId, (s: Rencana["status"]) => askepApi.ubahStatus(r.id, s));
  const hapus = useAskepMutation(kunjunganId, (alasan: string) => askepApi.hapus(r.id, alasan));
  const hapusCat = useAskepMutation(kunjunganId, (v: { id: number; alasan: string }) => askepApi.hapusCatatan(v.id, v.alasan));
  const aktif = r.status === "AKTIF";
  const tutup = async (s: "TERATASI" | "DIHENTIKAN") => {
    if (!(await confirm({ title: s === "TERATASI" ? "Tandai masalah teratasi?" : "Hentikan rencana asuhan?", tone: s === "DIHENTIKAN" ? "danger" : "primary" }))) return;
    try {
      await status.mutateAsync(s);
      toast.success("Status rencana diperbarui");
    } catch (e) {
      toastGagal(e);
    }
  };
  const onHapus = async () => {
    const c = await confirm({ title: `Hapus rencana "${r.diagnosa_nama}"?`, description: "Hanya penulis, maksimal 24 jam.", tone: "danger", reason: true });
    if (!c || c === true) return;
    try {
      await hapus.mutateAsync(c.reason);
      toast.success("Rencana dihapus");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex flex-wrap items-center gap-2 text-base font-bold">
            <span className="font-mono text-xs text-muted">{r.diagnosa_kode}</span> {r.diagnosa_nama}
            <Badge tone={aktif ? "primary" : r.status === "TERATASI" ? "success" : "neutral"}>{r.status === "AKTIF" ? "Aktif" : r.status === "TERATASI" ? "Teratasi" : "Dihentikan"}</Badge>
          </p>
          <p className="mt-1 text-sm text-muted">
            {r.penyebab && <>b.d. {r.penyebab} </>}
            {r.tanda_gejala && <>d.d. {r.tanda_gejala}</>}
          </p>
          <p className="text-xs text-subtle">{r.petugas_nama} · {tanggalJam(r.created_at)}{r.target_waktu ? ` · target ${r.target_waktu}` : ""}</p>
        </div>
        {bisa && (
          <div className="flex flex-wrap gap-2">
            {aktif && (
              <>
                <Button variant="outline" size="sm" icon={<ListChecks />} onClick={() => setDlg("impl")}>Implementasi</Button>
                <Button variant="secondary" size="sm" icon={<NotebookPen />} onClick={() => setDlg("eval")}>Evaluasi</Button>
                <Button variant="ghost" size="sm" icon={<CheckCheck />} onClick={() => tutup("TERATASI")}>Teratasi</Button>
                <Button variant="ghost" size="sm" icon={<XCircle />} onClick={() => tutup("DIHENTIKAN")}>Hentikan</Button>
              </>
            )}
            {r.created_by === user?.id && <Button variant="danger-ghost" size="icon-sm" aria-label="Hapus rencana" onClick={onHapus}><Trash2 /></Button>}
          </div>
        )}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-border p-4">
          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-subtle">Luaran (SLKI)</p>
          {r.luaran.map((l) => (
            <div key={l.kode} className="mb-3 last:mb-0">
              <p className="text-sm font-semibold">{l.nama} <span className="font-mono text-xs text-muted">{l.kode}</span></p>
              <table className="mt-1 w-full text-xs">
                <tbody>
                  {l.kriteria.map((k) => (
                    <tr key={k.nama} className="border-t border-border">
                      <td className="py-1">{k.nama}</td>
                      <td className="w-16 py-1 text-center tabular text-muted">{k.awal ?? "-"}</td>
                      <td className="w-6 text-center text-subtle">→</td>
                      <td className="w-16 py-1 text-center font-bold tabular">{k.target}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
        <div className="rounded-xl border border-border p-4">
          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-subtle">Intervensi (SIKI)</p>
          {r.intervensi_detail.map((i) => (
            <details key={i.kode} className="mb-2 last:mb-0">
              <summary className="cursor-pointer text-sm font-semibold">{i.nama} <span className="font-mono text-xs text-muted">{i.kode}</span></summary>
              <div className="mt-2 grid gap-2 pl-4 text-xs sm:grid-cols-2">
                {(["observasi", "terapeutik", "edukasi", "kolaborasi"] as const).map((g) =>
                  i.tindakan?.[g]?.length ? (
                    <div key={g}>
                      <p className="font-semibold capitalize text-muted">{g}</p>
                      <ul className="list-disc pl-4">{i.tindakan[g]!.map((t) => <li key={t}>{t}</li>)}</ul>
                    </div>
                  ) : null,
                )}
              </div>
            </details>
          ))}
        </div>
      </div>

      {r.catatan.length > 0 && (
        <ol className="mt-4 space-y-2 border-l-2 border-border pl-4">
          {r.catatan.map((c) => (
            <li key={c.id} className="relative text-sm">
              <span className={cn("absolute -left-[21px] top-1.5 size-2.5 rounded-full", c.jenis === "EVALUASI" ? "bg-primary-600" : "bg-border-strong")} />
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <Badge tone={c.jenis === "EVALUASI" ? "primary" : "neutral"}>{c.jenis === "EVALUASI" ? `Evaluasi ${c.shift?.toLowerCase() ?? ""}` : "Implementasi"}</Badge>
                {tanggalJam(c.waktu)} · {c.petugas_nama}
                {c.status_masalah && <Badge tone={c.status_masalah === "TERATASI" ? "success" : c.status_masalah === "TERATASI_SEBAGIAN" ? "warning" : "danger"}>{STATUS_MASALAH.find((x) => x.value === c.status_masalah)?.label}</Badge>}
                {bisa && c.created_by === user?.id && (
                  <button
                    type="button"
                    className="text-danger hover:underline disabled:opacity-50"
                    disabled={hapusCat.isPending}
                    onClick={async () => {
                      const x = await confirm({ title: "Hapus catatan ini?", tone: "danger", reason: true });
                      if (!x || x === true) return;
                      try {
                        await hapusCat.mutateAsync({ id: c.id, alasan: x.reason });
                        toast.success("Catatan dihapus");
                      } catch (e) {
                        toastGagal(e);
                      }
                    }}
                  >
                    hapus
                  </button>
                )}
              </div>
              {c.tindakan && <p className="mt-1 whitespace-pre-wrap">{c.tindakan}</p>}
              {c.jenis === "EVALUASI" && (
                <dl className="mt-1 grid gap-x-3 text-[13px] sm:grid-cols-[24px_1fr]">
                  {(["s", "o", "a", "p"] as const).map((k) => c[k] && (<Fragment key={k}><dt className="font-bold uppercase text-muted">{k}</dt><dd className="whitespace-pre-wrap">{c[k]}</dd></Fragment>))}
                </dl>
              )}
            </li>
          ))}
        </ol>
      )}
      {dlg && <CatatanDialog jenis={dlg} r={r} kunjunganId={kunjunganId} onClose={() => setDlg(null)} />}
    </Card>
  );
}

function CatatanDialog({ jenis, r, kunjunganId, onClose }: { jenis: "impl" | "eval"; r: Rencana; kunjunganId: number; onClose: () => void }) {
  const [waktu, setWaktu] = useState(toInputDateTime());
  const [tindakan, setTindakan] = useState("");
  const [f, setF] = useState({ shift: shiftSekarang(), s: "", o: "", a: "", p: "", status_masalah: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const m = useAskepMutation(kunjunganId, () =>
    jenis === "impl" ? askepApi.implementasi(r.id, { waktu, tindakan }) : askepApi.evaluasi(r.id, { waktu, ...f }),
  );
  const pilihanTindakan = r.intervensi_detail.flatMap((i) => [...(i.tindakan?.observasi ?? []), ...(i.tindakan?.terapeutik ?? []), ...(i.tindakan?.edukasi ?? []), ...(i.tindakan?.kolaborasi ?? [])]);

  const submit = async () => {
    const e: Record<string, string> = {};
    if (jenis === "impl" && !tindakan.trim()) e.tindakan = "Tuliskan tindakan yang dilakukan";
    if (jenis === "eval") {
      if (!f.status_masalah) e.status_masalah = "Pilih status masalah";
      if (!f.s && !f.o && !f.a && !f.p) e.a = "Isi minimal satu bagian SOAP";
    }
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await m.mutateAsync(undefined);
      toast.success(jenis === "impl" ? "Implementasi dicatat" : "Evaluasi dicatat");
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="lg" title={jenis === "impl" ? "Catat implementasi" : "Evaluasi (SOAP)"} description={r.diagnosa_nama} onSubmit={submit} footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button type="submit" loading={m.isPending}>Simpan</Button></>}>
      <div className="space-y-4">
        <FormGrid>
          <Field label="Waktu" error={err.waktu}><Input type="datetime-local" value={waktu} onChange={(e) => setWaktu(e.target.value)} /></Field>
          {jenis === "eval" && <Field label="Shift"><Select value={f.shift} onChange={(e) => setF({ ...f, shift: e.target.value as typeof f.shift })} options={[{ value: "PAGI", label: "Pagi" }, { value: "SORE", label: "Sore" }, { value: "MALAM", label: "Malam" }]} /></Field>}
        </FormGrid>
        {jenis === "impl" ? (
          <>
            {pilihanTindakan.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {pilihanTindakan.slice(0, 24).map((t) => (
                  <button key={t} type="button" onClick={() => setTindakan((x) => (x ? `${x}\n- ${t}` : `- ${t}`))} className="rounded-full bg-surface-2 px-2.5 py-1 text-xs hover:bg-primary-soft hover:text-primary-700">+ {t}</button>
                ))}
              </div>
            )}
            <Field label="Tindakan yang dilakukan & respons pasien" required error={err.tindakan}>
              <Textarea rows={6} value={tindakan} onChange={(e) => setTindakan(e.target.value)} invalid={!!err.tindakan} />
            </Field>
          </>
        ) : (
          <>
            <FormGrid>
              <Field label="S — subjektif"><Textarea rows={3} value={f.s} onChange={(e) => setF({ ...f, s: e.target.value })} /></Field>
              <Field label="O — objektif"><Textarea rows={3} value={f.o} onChange={(e) => setF({ ...f, o: e.target.value })} /></Field>
              <Field label="A — analisis" error={err.a}><Textarea rows={3} value={f.a} onChange={(e) => setF({ ...f, a: e.target.value })} placeholder="Masalah teratasi / sebagian / belum" /></Field>
              <Field label="P — perencanaan"><Textarea rows={3} value={f.p} onChange={(e) => setF({ ...f, p: e.target.value })} placeholder="Lanjutkan / modifikasi intervensi" /></Field>
            </FormGrid>
            <Field label="Status masalah" required error={err.status_masalah}>
              <Select value={f.status_masalah} onChange={(e) => setF({ ...f, status_masalah: e.target.value })} placeholder="Pilih" options={STATUS_MASALAH} invalid={!!err.status_masalah} />
            </Field>
          </>
        )}
      </div>
    </Modal>
  );
}

type LuaranPilih = { kode: string; nama: string; kriteria: KriteriaNilai[] };

function RencanaForm({ kunjunganId, onClose }: { kunjunganId: number; onClose: () => void }) {
  const [dx, setDx] = useState<string | null>(null);
  const detail = useDiagnosaAskep(dx);
  const [penyebab, setPenyebab] = useState("");
  const [gejala, setGejala] = useState("");
  const [target, setTarget] = useState("3x24 jam");
  const [luaran, setLuaran] = useState<LuaranPilih[]>([]);
  const [intervensi, setIntervensi] = useState<{ kode: string; nama: string }[]>([]);
  const [err, setErr] = useState<Record<string, string>>({});
  const m = useAskepMutation(kunjunganId, (d: RencanaInput) => askepApi.buat(kunjunganId, d));

  const qc = useQueryClient();
  const d = detail.data;
  // Diagnosis dipilih → isi saran luaran & intervensi dari pemetaan (dapat diubah).
  const pilihDx = async (kode: string | null) => {
    setDx(kode);
    setLuaran([]);
    setIntervensi([]);
    if (!kode) return;
    try {
      const x = await qc.fetchQuery({ queryKey: ["askep", "dx", kode], queryFn: () => api.get<DiagnosaDetail>(`/askep/master/diagnosa/${encodeURIComponent(kode)}`), staleTime: 10 * 60_000 });
      setLuaran(x.luaran.slice(0, 1).map((l) => ({ kode: l.kode, nama: l.nama, kriteria: (l.kriteria ?? []).map((k) => ({ nama: k, awal: 2, target: 4 })) })));
      setIntervensi(x.intervensi.slice(0, 2).map((i) => ({ kode: i.kode, nama: i.nama })));
    } catch (e) {
      toastGagal(e);
    }
  };

  const toggleLuaran = (l: { kode: string; nama: string; kriteria: string[] }) =>
    setLuaran((x) => (x.some((y) => y.kode === l.kode) ? x.filter((y) => y.kode !== l.kode) : [...x, { kode: l.kode, nama: l.nama, kriteria: (l.kriteria ?? []).map((k) => ({ nama: k, awal: 2, target: 4 })) }]));
  const toggleIntervensi = (i: { kode: string; nama: string }) => setIntervensi((x) => (x.some((y) => y.kode === i.kode) ? x.filter((y) => y.kode !== i.kode) : [...x, i]));
  const setKriteria = (kode: string, nama: string, p: Partial<KriteriaNilai>) =>
    setLuaran((x) => x.map((l) => (l.kode === kode ? { ...l, kriteria: l.kriteria.map((k) => (k.nama === nama ? { ...k, ...p } : k)) } : l)));

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!dx) e.diagnosa_kode = "Pilih diagnosis keperawatan";
    if (!luaran.length) e.luaran = "Pilih minimal satu luaran";
    if (!intervensi.length) e.intervensi = "Pilih minimal satu intervensi";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await m.mutateAsync({ diagnosa_kode: dx!, penyebab: penyebab || null, tanda_gejala: gejala || null, target_waktu: target || null, luaran: luaran.map((l) => ({ kode: l.kode, kriteria: l.kriteria })), intervensi: intervensi.map((i) => i.kode) });
      toast.success("Rencana asuhan keperawatan disimpan");
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="xl" title="Rencana asuhan keperawatan" description="Pilih diagnosis — luaran & intervensi terkait disarankan otomatis." onSubmit={submit} footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button type="submit" icon={<ClipboardPlus />} loading={m.isPending}>Simpan rencana</Button></>}>
      <div className="space-y-5">
        <FormGrid>
          <Field label="Diagnosis keperawatan (SDKI)" required error={err.diagnosa_kode} className="md:col-span-2">
            <Combobox<string> endpoint="/askep/master/diagnosa" value={dx} onChange={(v) => void pilihDx(v)} placeholder="Cari mis. nyeri akut, risiko jatuh, pola napas" invalid={!!err.diagnosa_kode} />
          </Field>
          <Field label="Penyebab (berhubungan dengan)"><Input value={penyebab} onChange={(e) => setPenyebab(e.target.value)} placeholder="mis. agen pencedera fisiologis" /></Field>
          <Field label="Tanda & gejala (dibuktikan dengan)"><Input value={gejala} onChange={(e) => setGejala(e.target.value)} placeholder="mis. mengeluh nyeri, tampak meringis" /></Field>
          <Field label="Target waktu"><Input value={target} onChange={(e) => setTarget(e.target.value)} /></Field>
        </FormGrid>

        {dx && detail.isLoading && <Spinner />}
        {d && (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-2">
              <p className="text-sm font-bold">Luaran (SLKI) {err.luaran && <span className="font-medium text-danger">— {err.luaran}</span>}</p>
              {d.luaran.map((l) => <Checkbox key={l.kode} checked={luaran.some((x) => x.kode === l.kode)} onChange={() => toggleLuaran(l)} label={`${l.nama} (${l.kode})`} />)}
              {!d.luaran.length && <p className="text-xs text-muted">Belum ada pemetaan luaran untuk diagnosis ini.</p>}
              <Combobox<string> endpoint="/askep/master/luaran" value={null} onChange={(_, o) => o && toggleLuaran({ kode: String(o.kode), nama: String(o.nama), kriteria: (o.kriteria as string[]) ?? [] })} placeholder="+ Luaran lain" />
            </div>
            <div className="space-y-2">
              <p className="text-sm font-bold">Intervensi (SIKI) {err.intervensi && <span className="font-medium text-danger">— {err.intervensi}</span>}</p>
              {d.intervensi.map((i) => <Checkbox key={i.kode} checked={intervensi.some((x) => x.kode === i.kode)} onChange={() => toggleIntervensi(i)} label={`${i.nama} (${i.kode})`} />)}
              {intervensi.filter((i) => !d.intervensi.some((x) => x.kode === i.kode)).map((i) => <Checkbox key={i.kode} checked onChange={() => toggleIntervensi(i)} label={`${i.nama} (${i.kode})`} />)}
              <Combobox<string> endpoint="/askep/master/intervensi" value={null} onChange={(_, o) => o && toggleIntervensi({ kode: String(o.kode), nama: String(o.nama) })} placeholder="+ Intervensi lain" />
            </div>
          </div>
        )}

        {luaran.map((l) => (
          <div key={l.kode} className="rounded-xl border border-border p-4">
            <p className="mb-2 text-sm font-bold">Kriteria hasil — {l.nama}</p>
            <p className="mb-2 text-xs text-muted">Skala 1 (memburuk/meningkat buruk) – 5 (membaik). Isi skor saat ini & target.</p>
            <div className="space-y-2">
              {l.kriteria.map((k) => (
                <div key={k.nama} className="grid grid-cols-[1fr_80px_80px] items-center gap-2 text-sm">
                  <span>{k.nama}</span>
                  <Select aria-label={`Awal ${k.nama}`} value={k.awal ?? ""} onChange={(e) => setKriteria(l.kode, k.nama, { awal: e.target.value ? Number(e.target.value) : undefined })} placeholder="Awal" options={SKALA} />
                  <Select aria-label={`Target ${k.nama}`} value={k.target} onChange={(e) => setKriteria(l.kode, k.nama, { target: Number(e.target.value) })} options={SKALA} />
                </div>
              ))}
              {!l.kriteria.length && <p className="text-xs text-muted">Tanpa kriteria terperinci.</p>}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}
