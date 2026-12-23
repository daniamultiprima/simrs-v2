"use client";

/**
 * PTO & VISITE APOTEKER (Permenkes 72/2016 pelayanan farmasi klinik).
 *
 *  - Worklist pasien rawat inap aktif: pasien yang belum pernah di-PTO, memakai obat high-alert
 *    atau antibiotik, dan dengan obat terbanyak tampil di atas (urutan dari server).
 *  - Klik pasien → obat 7 hari terakhir + catatan PTO/visite (format SOAP farmasi) dengan masalah
 *    terkait obat (DRP) berkode PCNE V9.1, rekomendasi & tindak lanjut dokter.
 *  - Catatan dapat diubah / dihapus (dengan alasan) oleh penulisnya dalam 24 jam.
 */
import { useState } from "react";
import { toast } from "sonner";
import { ClipboardCheck, Pencil, Plus, Stethoscope, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, jenisKelamin, relatif, tanggalJam, toInputDateTime, umur } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { TINDAK_LANJUT, useFkMutation, usePtoKunjungan, usePtoPasien, type CatatanPto, type PtoKunjungan, type TindakLanjut } from "./api";
import { NamaObat, ObatBadges, useRuangRawat } from "./shared";

const opsiTindak = Object.entries(TINDAK_LANJUT).map(([value, v]) => ({ value, label: v.label }));
const kosong = (s: string) => !s.trim();

export function PtoPage() {
  const [s, setS] = useUrlState({ unit: "", k: "" });
  const ruang = useRuangRawat();
  const list = usePtoPasien(s.unit);
  const kid = s.k ? Number(s.k) : null;
  const terpilih = list.data?.find((r) => r.kunjungan_id === kid);

  return (
    <div className="space-y-6">
      <PageHeader
        title="PTO & Visite Apoteker"
        description="Pemantauan terapi obat pasien rawat inap: pasien belum dipantau, pengguna obat high-alert & antibiotik diprioritaskan."
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Select value={s.unit} onChange={(e) => setS({ unit: e.target.value })} className="w-full sm:w-64" placeholder="Semua ruangan" options={ruang.data ?? []} aria-label="Ruangan" />
          <span className="text-sm text-muted">{list.data ? `${list.data.length} pasien aktif` : ""}</span>
        </div>
        <DataTable
          rows={list.data}
          rowKey={(r) => r.kunjungan_id}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={() => list.refetch()}
          onRowClick={(r) => setS({ k: String(r.kunjungan_id) })}
          empty={<EmptyState title="Tidak ada pasien rawat inap aktif" description="Pasien rawat inap di ruangan unit kerja Anda tampil di sini." icon={<ClipboardCheck />} />}
          columns={[
            {
              key: "pasien",
              header: "Pasien",
              cell: (r) => (
                <div>
                  <p className="font-semibold">{r.pasien_nama}</p>
                  <p className="text-xs text-muted">
                    RM {r.no_rm} · {jenisKelamin(r.jenis_kelamin)} · {umur(r.tanggal_lahir)}
                  </p>
                  {r.alergi && <p className="text-xs font-semibold text-danger">Alergi: {r.alergi}</p>}
                </div>
              ),
            },
            { key: "ruang", header: "Ruangan / bed", hideOnMobile: true, cell: (r) => <div><p>{r.unit_nama}</p><p className="text-xs text-muted">{r.bed_nama ?? "-"}</p></div> },
            { key: "obat", header: "Obat aktif", align: "right", cell: (r) => <span className="tabular font-semibold">{angka(r.obat_aktif)}</span> },
            { key: "ha", header: "High-alert", align: "center", cell: (r) => (r.high_alert > 0 ? <Badge tone="danger">{r.high_alert}</Badge> : <span className="text-subtle">0</span>) },
            { key: "ab", header: "Antibiotik", align: "center", cell: (r) => (r.antibiotik > 0 ? <Badge tone="warning">{r.antibiotik}</Badge> : <span className="text-subtle">0</span>) },
            {
              key: "pto",
              header: "PTO terakhir",
              cell: (r) => (r.pto_terakhir ? <span title={tanggalJam(r.pto_terakhir)}>{relatif(r.pto_terakhir)}</span> : <Badge tone="warning">Belum pernah</Badge>),
            },
          ]}
        />
      </Card>

      <Drawer
        open={kid != null}
        onOpenChange={(o) => !o && setS({ k: "" })}
        width="max-w-5xl"
        title={terpilih ? terpilih.pasien_nama : "PTO pasien"}
        description={terpilih ? `RM ${terpilih.no_rm} · ${terpilih.no_registrasi} · ${terpilih.unit_nama}${terpilih.bed_nama ? ` / ${terpilih.bed_nama}` : ""}` : undefined}
      >
        {kid != null && <PtoKunjunganPanel key={kid} kid={kid} />}
      </Drawer>
    </div>
  );
}

function PtoKunjunganPanel({ kid }: { kid: number }) {
  const { can } = useAuth();
  const { data, isLoading, error, refetch } = usePtoKunjungan(kid);
  const [tulis, setTulis] = useState(false);
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={() => refetch()} error={error} />;
  const ref = data.referensi;
  return (
    <div className="space-y-6">
      {data.kunjungan.alergi && <Alert tone="danger" title="Alergi pasien">{data.kunjungan.alergi}</Alert>}

      <section>
        <h3 className="mb-2 font-bold">Obat 7 hari terakhir</h3>
        {!data.obat.length ? (
          <p className="text-sm text-muted">Tidak ada resep dalam 7 hari terakhir.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-surface-2 text-xs text-muted">
                <tr>
                  <th className="px-3 py-2 text-left">Obat</th>
                  <th className="px-3 py-2 text-left">Aturan pakai</th>
                  <th className="px-3 py-2 text-right">Jumlah</th>
                  <th className="px-3 py-2 text-left">Resep</th>
                </tr>
              </thead>
              <tbody>
                {data.obat.map((o) => (
                  <tr key={o.id} className="border-t border-border align-top">
                    <td className="px-3 py-2">
                      <p className="font-semibold">
                        <NamaObat o={o} /> {o.kekuatan}
                      </p>
                      <ObatBadges o={o} className="mt-1" />
                    </td>
                    <td className="px-3 py-2">
                      {o.signa}
                      {o.rute ? <span className="text-muted"> · {o.rute}</span> : null}
                    </td>
                    <td className="tabular px-3 py-2 text-right">
                      {angka(o.qty, 2)} {o.satuan}
                      {o.qty_diberikan != null && <p className="text-xs text-muted">diberikan {angka(o.qty_diberikan, 2)}</p>}
                    </td>
                    <td className="px-3 py-2">
                      <p>{o.no_resep}</p>
                      <p className="text-xs text-muted">
                        {o.status} · {tanggalJam(o.waktu_resep)}
                      </p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold">Catatan PTO & visite</h3>
          {can("pto.tulis") && !tulis && (
            <Button size="sm" icon={<Plus />} onClick={() => setTulis(true)}>
              Tulis catatan
            </Button>
          )}
        </div>
        {tulis && <FormPto kid={kid} data={data} onDone={() => setTulis(false)} />}
        {!data.catatan.length ? (
          <EmptyState title="Belum ada catatan PTO" icon={<Stethoscope />} />
        ) : (
          <ol className="space-y-3">
            {data.catatan.map((c) => (
              <CatatanItem key={c.id} c={c} ref_={ref} />
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

function labelKode(map: Record<string, string>, k?: string | null) {
  if (!k) return null;
  return map[k] ? `${k} — ${map[k]}` : k;
}

function CatatanItem({ c, ref_ }: { c: CatatanPto; ref_: PtoKunjungan["referensi"] }) {
  const { user, can } = useAuth();
  const confirm = useConfirm();
  const hapus = useFkMutation((alasan: string) => api.delete(`/farmasi-klinis/pto/${c.id}`, { alasan }));
  const [ubah, setUbah] = useState(false);
  // Waktu acuan saat kartu dipasang (render harus murni); server tetap menegakkan batas 24 jam.
  const [sekarang] = useState(() => Date.now());
  // Server: hanya penulis, ≤ 24 jam sejak dibuat.
  const bolehUbah = can("pto.tulis") && user?.id === c.created_by && sekarang - new Date(c.created_at.replace(" ", "T")).getTime() <= 24 * 3_600_000;

  const onHapus = async () => {
    const r = await confirm({ title: "Hapus catatan PTO?", tone: "danger", reason: true, reasonLabel: "Alasan penghapusan", confirmText: "Hapus" });
    if (!r || r === true) return;
    try {
      await hapus.mutateAsync(r.reason);
      toast.success("Catatan PTO dihapus");
    } catch (e) {
      toastGagal(e);
    }
  };

  const bagian: [string, string | null][] = [
    ["S — Subjektif", c.subjektif],
    ["O — Objektif", c.objektif],
    ["A — Asesmen", c.asesmen],
    ["P — Rekomendasi", c.rekomendasi],
  ];
  return (
    <li className="rounded-xl border border-border p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={c.jenis === "VISITE" ? "info" : "primary"}>{c.jenis === "VISITE" ? "Visite" : "PTO"}</Badge>
          <span className="text-sm font-semibold">{tanggalJam(c.waktu)}</span>
          <span className="text-xs text-muted">{c.apoteker_nama || c.penulis_nama || "-"}</span>
          <StatusBadge status={c.tindak_lanjut} map={TINDAK_LANJUT} />
        </div>
        {bolehUbah && (
          <div className="flex gap-1">
            <Button size="xs" variant="outline" icon={<Pencil />} onClick={() => setUbah(true)}>
              Ubah
            </Button>
            <Button size="xs" variant="danger-ghost" icon={<Trash2 />} loading={hapus.isPending} onClick={onHapus}>
              Hapus
            </Button>
          </div>
        )}
      </div>
      <dl className="space-y-1.5 text-sm">
        {bagian
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs font-semibold text-muted">{k}</dt>
              <dd className="whitespace-pre-line">{v}</dd>
            </div>
          ))}
      </dl>
      {!!c.drp?.length && (
        <div className="mt-3">
          <p className="mb-1 text-xs font-semibold text-muted">Masalah terkait obat (DRP · PCNE)</p>
          <ul className="space-y-1">
            {c.drp.map((d, i) => (
              <li key={i} className="rounded-lg bg-warning-soft/50 px-3 py-1.5 text-sm">
                <b>{labelKode(ref_.masalah, d.masalah)}</b>
                {d.penyebab && <span className="text-muted"> · Penyebab {labelKode(ref_.penyebab, d.penyebab)}</span>}
                {d.obat && <span> · {d.obat}</span>}
                {d.uraian && <p className="text-xs text-muted">{d.uraian}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(c.dokter_dihubungi || c.catatan_tindak) && (
        <p className="mt-2 text-xs text-muted">
          {c.dokter_dihubungi && <>Dokter dihubungi: {c.dokter_dihubungi}. </>}
          {c.catatan_tindak}
        </p>
      )}
      {ubah && <UbahPto c={c} onClose={() => setUbah(false)} />}
    </li>
  );
}

type DrpForm = { masalah: string; penyebab: string; obat: string; uraian: string };

function FormPto({ kid, data, onDone }: { kid: number; data: PtoKunjungan; onDone: () => void }) {
  const simpan = useFkMutation((b: Record<string, unknown>) => api.post(`/farmasi-klinis/pto/kunjungan/${kid}`, b));
  const [f, setF] = useState({ jenis: "PTO", waktu: "", subjektif: "", objektif: "", asesmen: "", rekomendasi: "", tindak_lanjut: "TIDAK_PERLU", dokter_dihubungi: "", catatan_tindak: "" });
  const [drp, setDrp] = useState<DrpForm[]>([]);
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const namaObat = [...new Set(data.obat.map((o) => `${o.nama_tallman || o.nama}${o.kekuatan ? ` ${o.kekuatan}` : ""}`))];
  const opsiMasalah = Object.entries(data.referensi.masalah).map(([k, v]) => ({ value: k, label: `${k} — ${v}` }));
  const opsiPenyebab = Object.entries(data.referensi.penyebab).map(([k, v]) => ({ value: k, label: `${k} — ${v}` }));

  const kirim = async () => {
    const e: Record<string, string> = {};
    const drpIsi = drp.filter((d) => d.masalah);
    if (drp.some((d) => !d.masalah)) e.drp = "Pilih kode masalah untuk setiap baris DRP (atau hapus barisnya)";
    if (kosong(f.subjektif) && kosong(f.objektif) && kosong(f.asesmen) && kosong(f.rekomendasi) && !drpIsi.length) e.asesmen = "Isi minimal satu bagian catatan (S/O/A/P atau DRP)";
    if (drpIsi.length && kosong(f.rekomendasi)) e.rekomendasi = "DRP ditemukan — tuliskan rekomendasi";
    if (f.waktu && new Date(f.waktu).getTime() > Date.now()) e.waktu = "Waktu tidak boleh melebihi waktu sekarang";
    setErr(e);
    if (Object.keys(e).length) return;
    const t = (v: string) => v.trim() || null;
    try {
      await simpan.mutateAsync({
        jenis: f.jenis,
        waktu: f.waktu ? f.waktu.replace("T", " ") : undefined,
        subjektif: t(f.subjektif),
        objektif: t(f.objektif),
        asesmen: t(f.asesmen),
        rekomendasi: t(f.rekomendasi),
        drp: drpIsi.length ? drpIsi.map((d) => ({ masalah: d.masalah, penyebab: d.penyebab || null, obat: t(d.obat), uraian: t(d.uraian) })) : null,
        tindak_lanjut: f.tindak_lanjut,
        dokter_dihubungi: t(f.dokter_dihubungi),
        catatan_tindak: t(f.catatan_tindak),
      });
      toast.success("Catatan PTO tersimpan");
      onDone();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  return (
    <Card className="space-y-4">
      <FormGrid cols={2}>
        <Field label="Jenis">
          <Select value={f.jenis} onChange={(e) => set({ jenis: e.target.value })} options={[{ value: "PTO", label: "Pemantauan terapi obat (PTO)" }, { value: "VISITE", label: "Visite apoteker" }]} />
        </Field>
        <Field label="Waktu" hint="Kosongkan untuk waktu sekarang." error={err.waktu}>
          <Input type="datetime-local" value={f.waktu} max={toInputDateTime()} onChange={(e) => set({ waktu: e.target.value })} />
        </Field>
      </FormGrid>
      <FormGrid cols={2}>
        <Field label="S — Subjektif" error={err.subjektif}>
          <Textarea rows={2} maxLength={2000} value={f.subjektif} onChange={(e) => set({ subjektif: e.target.value })} placeholder="Keluhan pasien terkait obat" />
        </Field>
        <Field label="O — Objektif" error={err.objektif}>
          <Textarea rows={2} maxLength={2000} value={f.objektif} onChange={(e) => set({ objektif: e.target.value })} placeholder="TTV, hasil lab (kreatinin, SGOT/SGPT, kadar obat), dll." />
        </Field>
        <Field label="A — Asesmen" error={err.asesmen}>
          <Textarea rows={2} maxLength={2000} value={f.asesmen} onChange={(e) => set({ asesmen: e.target.value })} />
        </Field>
        <Field label="P — Rekomendasi" error={err.rekomendasi} required={drp.length > 0}>
          <Textarea rows={2} maxLength={2000} value={f.rekomendasi} onChange={(e) => set({ rekomendasi: e.target.value })} />
        </Field>
      </FormGrid>

      <div className="space-y-2">
        <p className="text-[13px] font-semibold">Masalah terkait obat (DRP — PCNE V9.1)</p>
        {drp.map((d, i) => {
          const ubahDrp = (p: Partial<DrpForm>) => setDrp(drp.map((x, n) => (n === i ? { ...x, ...p } : x)));
          return (
            <div key={i} className="grid gap-2 rounded-lg border border-border p-3 md:grid-cols-[1.3fr_1.1fr_1fr_auto]">
              <Select value={d.masalah} onChange={(e) => ubahDrp({ masalah: e.target.value })} placeholder="— Kode masalah —" options={opsiMasalah} aria-label="Kode masalah" />
              <Select value={d.penyebab} onChange={(e) => ubahDrp({ penyebab: e.target.value })} placeholder="— Penyebab (opsional) —" options={opsiPenyebab} aria-label="Penyebab" />
              <Select value={d.obat} onChange={(e) => ubahDrp({ obat: e.target.value })} placeholder="— Obat terkait —" options={namaObat.map((n) => ({ value: n, label: n }))} aria-label="Obat terkait" />
              <Button size="icon" variant="danger-ghost" aria-label="Hapus DRP" onClick={() => setDrp(drp.filter((_, n) => n !== i))}>
                <Trash2 />
              </Button>
              <Input className="md:col-span-4" value={d.uraian} maxLength={500} onChange={(e) => ubahDrp({ uraian: e.target.value })} placeholder="Uraian masalah (opsional)" aria-label="Uraian DRP" />
            </div>
          );
        })}
        {err.drp && <p className="text-xs font-medium text-danger">{err.drp}</p>}
        <Button size="sm" variant="outline" icon={<Plus />} disabled={drp.length >= 20} onClick={() => setDrp([...drp, { masalah: "", penyebab: "", obat: "", uraian: "" }])}>
          Tambah DRP
        </Button>
      </div>

      <FormGrid cols={3}>
        <Field label="Tindak lanjut dokter">
          <Select value={f.tindak_lanjut} onChange={(e) => set({ tindak_lanjut: e.target.value })} options={opsiTindak} />
        </Field>
        <Field label="Dokter dihubungi">
          <Input value={f.dokter_dihubungi} maxLength={150} onChange={(e) => set({ dokter_dihubungi: e.target.value })} />
        </Field>
        <Field label="Catatan tindak lanjut">
          <Input value={f.catatan_tindak} maxLength={500} onChange={(e) => set({ catatan_tindak: e.target.value })} />
        </Field>
      </FormGrid>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          Batal
        </Button>
        <Button icon={<ClipboardCheck />} loading={simpan.isPending} onClick={kirim}>
          Simpan catatan
        </Button>
      </div>
    </Card>
  );
}

function UbahPto({ c, onClose }: { c: CatatanPto; onClose: () => void }) {
  const ubah = useFkMutation((b: Record<string, unknown>) => api.patch(`/farmasi-klinis/pto/${c.id}`, b));
  const awal = { tindak_lanjut: c.tindak_lanjut, dokter_dihubungi: c.dokter_dihubungi ?? "", catatan_tindak: c.catatan_tindak ?? "", rekomendasi: c.rekomendasi ?? "", asesmen: c.asesmen ?? "" };
  const [f, setF] = useState(awal);
  const [err, setErr] = useState<Record<string, string>>({});
  const adaDrp = Boolean(c.drp?.length);

  const simpan = async () => {
    const body: Record<string, unknown> = {};
    (Object.keys(awal) as (keyof typeof awal)[]).forEach((k) => {
      if (f[k] !== awal[k]) body[k] = k === "tindak_lanjut" ? f[k] : f[k].trim() || null;
    });
    if (!Object.keys(body).length) return onClose();
    if (adaDrp && kosong(f.rekomendasi)) return setErr({ rekomendasi: "DRP ditemukan — rekomendasi tidak boleh dikosongkan" });
    try {
      await ubah.mutateAsync(body);
      toast.success("Catatan PTO diperbarui");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Ubah catatan PTO"
      description="Perubahan hanya dapat dilakukan penulis dalam 24 jam sejak catatan dibuat."
      onSubmit={simpan}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" loading={ubah.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="A — Asesmen" error={err.asesmen}>
          <Textarea rows={2} maxLength={2000} value={f.asesmen} onChange={(e) => setF({ ...f, asesmen: e.target.value })} />
        </Field>
        <Field label="P — Rekomendasi" error={err.rekomendasi} required={adaDrp}>
          <Textarea rows={2} maxLength={2000} value={f.rekomendasi} onChange={(e) => setF({ ...f, rekomendasi: e.target.value })} />
        </Field>
        <FormGrid cols={2}>
          <Field label="Tindak lanjut dokter">
            <Select value={f.tindak_lanjut} onChange={(e) => setF({ ...f, tindak_lanjut: e.target.value as TindakLanjut })} options={opsiTindak} />
          </Field>
          <Field label="Dokter dihubungi" error={err.dokter_dihubungi}>
            <Input value={f.dokter_dihubungi} maxLength={150} onChange={(e) => setF({ ...f, dokter_dihubungi: e.target.value })} />
          </Field>
        </FormGrid>
        <Field label="Catatan tindak lanjut" error={err.catatan_tindak}>
          <Input value={f.catatan_tindak} maxLength={500} onChange={(e) => setF({ ...f, catatan_tindak: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

