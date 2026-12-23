"use client";

/**
 * DIKLAT & PENILAIAN KINERJA
 *  - Rekap jam pelajaran per pegawai per tahun vs target (default 20 JPL — syarat akreditasi)
 *  - Penilaian kinerja berbobot oleh atasan / petugas SDM
 */
import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { angka, tanggalSingkat } from "@/lib/format";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Checkbox } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Combobox } from "@/components/ui/combobox";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/feedback";
import { useSdmGet, useSdmMutation } from "./api";
import { useConfirm } from "@/components/ui/confirm";

type Rekap = { tahun: number; target: number; rows: { pegawai_id: number; nama: string; nip: string; unit_nama: string | null; jam: number; jumlah: number; memenuhi: boolean }[] };
type Diklat = { id: number; pegawai_nama: string; nama: string; penyelenggara: string | null; jenis: string; tanggal_mulai: string; tanggal_selesai: string; jam_pelajaran: number };
type Penilaian = { id: number; pegawai_id: number; pegawai_nama: string; periode: string; nilai_akhir: number; predikat: string; status: string; penilai_nama: string | null };
type Ind = { nama: string; bobot: number | ""; target: number | ""; capaian: number | "" };

function DiklatForm({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const m = useSdmMutation();
  const [peg, setPeg] = useState<number | null>(null);
  const [v, setV] = useState<{ nama: string; penyelenggara: string; jenis: string; tanggal_mulai: string; tanggal_selesai: string; jam_pelajaran: number | ""; no_sertifikat: string }>({ nama: "", penyelenggara: "", jenis: "INTERNAL", tanggal_mulai: "", tanggal_selesai: "", jam_pelajaran: "", no_sertifikat: "" });
  const set = (k: string, x: string) => setV((s) => ({ ...s, [k]: x }));
  const jplSalah = v.jam_pelajaran !== "" && (Number.isNaN(v.jam_pelajaran) || v.jam_pelajaran <= 0);
  return (
    <Modal onSubmit={() => m.mutate({ method: "post", path: "/sdm/diklat", body: { pegawai_id: peg, ...v, tanggal_selesai: v.tanggal_selesai || v.tanggal_mulai, penyelenggara: v.penyelenggara || null, no_sertifikat: v.no_sertifikat || null }, pesan: "Diklat dicatat" }, { onSuccess: () => onOpenChange(false) })} open={open} onOpenChange={onOpenChange} title="Catat diklat / pelatihan" footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={m.isPending} disabled={!peg || !v.nama || !v.tanggal_mulai || v.jam_pelajaran === "" || jplSalah}>Simpan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Pegawai" required className="sm:col-span-2"><Combobox endpoint="/sdm/pegawai/options" value={peg} onChange={(x) => setPeg(x as number | null)} /></Field>
        <Field label="Nama pelatihan" required className="sm:col-span-2"><Input value={v.nama} onChange={(e) => set("nama", e.target.value)} placeholder="mis. BTCLS, PPI dasar, BHD" /></Field>
        <Field label="Penyelenggara"><Input value={v.penyelenggara} onChange={(e) => set("penyelenggara", e.target.value)} /></Field>
        <Field label="Jenis"><Select value={v.jenis} onChange={(e) => set("jenis", e.target.value)} options={[{ value: "INTERNAL", label: "In-house" }, { value: "EKSTERNAL", label: "Eksternal" }, { value: "DARING", label: "Daring (Plataran Sehat, dll.)" }]} /></Field>
        <Field label="Mulai" required><Input type="date" value={v.tanggal_mulai} onChange={(e) => set("tanggal_mulai", e.target.value)} /></Field>
        <Field label="Selesai"><Input type="date" value={v.tanggal_selesai} onChange={(e) => set("tanggal_selesai", e.target.value)} /></Field>
        <Field label="Jam pelajaran (JPL)" required error={jplSalah ? "Isi angka > 0, mis. 2 atau 1,5" : undefined}><AngkaInput value={v.jam_pelajaran} onChange={(x) => setV((s) => ({ ...s, jam_pelajaran: x }))} invalid={jplSalah} /></Field>
        <Field label="No. sertifikat"><Input value={v.no_sertifikat} onChange={(e) => set("no_sertifikat", e.target.value)} /></Field>
      </FormGrid>
    </Modal>
  );
}

/** Nilai dari AngkaInput: "" (kosong) → NaN. */
const num = (x: number | "") => (x === "" ? NaN : x);

function PenilaianForm({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const m = useSdmMutation();
  const [peg, setPeg] = useState<number | null>(null);
  const [periode, setPeriode] = useState(String(new Date().getFullYear()));
  const [final, setFinal] = useState(false);
  const [ind, setInd] = useState<Ind[]>([
    { nama: "Kepatuhan SOP & keselamatan pasien", bobot: 30, target: 100, capaian: "" },
    { nama: "Kualitas pelayanan / kepuasan pasien", bobot: 30, target: 100, capaian: "" },
    { nama: "Kedisiplinan & kehadiran", bobot: 20, target: 100, capaian: "" },
    { nama: "Kerja sama tim", bobot: 20, target: 100, capaian: "" },
  ]);
  // Angka tidak valid (mis. huruf) sebelumnya menghasilkan nilai NaN namun tetap bisa disimpan.
  const tidakValid = ind.some((i) => [i.bobot, i.target, i.capaian].some((x) => x !== "" && !Number.isFinite(x)));
  const nilai = useMemo(() => {
    const rows = ind.filter((i) => num(i.target) > 0 && i.capaian !== "");
    const tb = rows.reduce((s, i) => s + num(i.bobot), 0);
    if (!tb) return null;
    return Math.round((rows.reduce((s, i) => s + Math.min(120, (num(i.capaian) / num(i.target)) * 100) * num(i.bobot), 0) / tb) * 100) / 100;
  }, [ind]);
  const ubah = (i: number, k: keyof Ind, x: string | number) => setInd((arr) => arr.map((r, j) => (j === i ? { ...r, [k]: x } : r)));
  return (
    <Modal open={open} onOpenChange={onOpenChange} size="lg" title="Penilaian kinerja" footer={<><span className="mr-auto text-sm">{tidakValid ? <b className="text-danger">Bobot/target/capaian harus angka</b> : <>Nilai: <b className="tabular">{nilai == null ? "-" : angka(nilai, 2)}</b></>}</span><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button loading={m.isPending} disabled={!peg || nilai == null || tidakValid} onClick={() => m.mutate({ method: "post", path: "/sdm/penilaian", body: { pegawai_id: peg, periode, final, indikator: ind.filter((i) => i.nama && i.capaian !== "").map((i) => ({ nama: i.nama, bobot: num(i.bobot), target: num(i.target), capaian: num(i.capaian) })) }, pesan: "Penilaian disimpan" }, { onSuccess: () => onOpenChange(false) })}>Simpan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Pegawai" required><Combobox endpoint="/sdm/pegawai/options" value={peg} onChange={(x) => setPeg(x as number | null)} /></Field>
        <Field label="Periode" hint="2026, 2026-S1, atau 2026-Q1"><Input value={periode} onChange={(e) => setPeriode(e.target.value)} /></Field>
      </FormGrid>
      <table className="mt-4 w-full text-sm">
        <thead><tr className="text-left text-xs text-muted"><th className="py-1">Indikator</th><th className="w-20">Bobot</th><th className="w-20">Target</th><th className="w-24">Capaian</th><th className="w-8" /></tr></thead>
        <tbody>
          {ind.map((r, i) => (
            <tr key={i}>
              <td className="py-1 pr-2"><Input value={r.nama} onChange={(e) => ubah(i, "nama", e.target.value)} /></td>
              <td className="pr-2"><AngkaInput value={r.bobot} onChange={(x) => ubah(i, "bobot", x)} invalid={r.bobot !== "" && Number.isNaN(r.bobot)} aria-label="Bobot" /></td>
              <td className="pr-2"><AngkaInput value={r.target} onChange={(x) => ubah(i, "target", x)} invalid={r.target !== "" && Number.isNaN(r.target)} aria-label="Target" /></td>
              <td className="pr-2"><AngkaInput value={r.capaian} onChange={(x) => ubah(i, "capaian", x)} invalid={r.capaian !== "" && Number.isNaN(r.capaian)} aria-label="Capaian" /></td>
              <td><Button variant="danger-ghost" size="icon-sm" aria-label="Hapus" onClick={() => setInd((a) => a.filter((_, j) => j !== i))}><Trash2 /></Button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 flex items-center justify-between">
        <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setInd((a) => [...a, { nama: "", bobot: 10, target: 100, capaian: "" }])}>Indikator</Button>
        <Checkbox label="Finalkan (tidak bisa diubah lagi)" checked={final} onChange={(e) => setFinal(e.target.checked)} />
      </div>
    </Modal>
  );
}

export function PengembanganPage() {
  const { can } = useAuth();
  const m = useSdmMutation();
  const confirm = useConfirm();
  const [s, setS] = useUrlState({ tab: "rekap", tahun: String(new Date().getFullYear()), target: "20" });
  const [dOpen, setDOpen] = useState(false);
  const [pOpen, setPOpen] = useState(false);
  const rekap = useSdmGet<Rekap>(s.tab === "rekap" ? "/sdm/diklat/rekap" : null, { tahun: s.tahun, target: s.target });
  const diklat = useSdmGet<Diklat[]>(s.tab === "diklat" ? "/sdm/diklat" : null, { tahun: s.tahun });
  const nilai = useSdmGet<Penilaian[]>(s.tab === "penilaian" ? "/sdm/penilaian" : null);

  return (
    <>
      <PageHeader
        title="Diklat & Penilaian Kinerja"
        description="Pendidikan berkelanjutan & evaluasi kinerja pegawai."
        actions={<>{can("sdm.kelola") && <Button variant="outline" icon={<Plus />} onClick={() => setDOpen(true)}>Diklat</Button>}<Button icon={<Plus />} onClick={() => setPOpen(true)}>Penilaian</Button></>}
      />
      <Tabs value={s.tab} onValueChange={(tab) => setS({ tab })} items={[{ value: "rekap", label: "Rekap jam diklat" }, { value: "diklat", label: "Riwayat diklat" }, { value: "penilaian", label: "Penilaian kinerja" }]}>
        <div className="mt-4 flex flex-wrap gap-3">
          <Field label="Tahun" className="w-32"><Input inputMode="numeric" maxLength={4} value={s.tahun} onChange={(e) => setS({ tahun: e.target.value.replace(/\D/g, "").slice(0, 4) })} /></Field>
          {s.tab === "rekap" && <Field label="Target JPL/tahun" className="w-40"><Input inputMode="numeric" maxLength={3} value={s.target} onChange={(e) => setS({ target: e.target.value.replace(/\D/g, "").slice(0, 3) })} /></Field>}
        </div>
        <TabPanel value="rekap">
          <Card padded={false}>
            <DataTable
              rows={rekap.data?.rows}
              loading={rekap.isLoading}
              rowKey={(r) => r.pegawai_id}
              columns={[
                { key: "nama", header: "Pegawai", cell: (r) => <div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{r.unit_nama ?? r.nip}</p></div> },
                { key: "jumlah", header: "Pelatihan", align: "right", cell: (r) => r.jumlah },
                {
                  key: "jam",
                  header: "Jam pelajaran",
                  cell: (r) => (
                    <div className="flex items-center gap-3">
                      <div className="h-2 w-32 overflow-hidden rounded-full bg-surface-2"><div className={r.memenuhi ? "h-full rounded-full bg-success" : "h-full rounded-full bg-warning"} style={{ width: `${Math.min(100, (r.jam / Math.max(1, rekap.data!.target)) * 100)}%` }} /></div>
                      <span className="tabular font-semibold">{angka(r.jam, 1)}</span>
                    </div>
                  ),
                },
                { key: "status", header: "", cell: (r) => (r.memenuhi ? <Badge tone="success">Memenuhi</Badge> : <Badge tone="warning">Kurang {angka(Math.max(0, rekap.data!.target - r.jam), 1)} JPL</Badge>) },
              ]}
            />
          </Card>
        </TabPanel>
        <TabPanel value="diklat">
          <Card padded={false}>
            <DataTable
              rows={diklat.data}
              loading={diklat.isLoading}
              rowKey={(d) => d.id}
              empty={<EmptyState title="Belum ada riwayat diklat" />}
              columns={[
                { key: "peg", header: "Pegawai", cell: (d) => d.pegawai_nama },
                { key: "nama", header: "Pelatihan", cell: (d) => <div><p className="font-semibold">{d.nama}</p><p className="text-xs text-muted">{d.penyelenggara ?? d.jenis}</p></div> },
                { key: "tgl", header: "Tanggal", cell: (d) => tanggalSingkat(d.tanggal_mulai) },
                { key: "jpl", header: "JPL", align: "right", cell: (d) => angka(d.jam_pelajaran, 1) },
                { key: "aksi", header: "", cell: (d) => can("sdm.kelola") && <Button variant="danger-ghost" size="icon-sm" aria-label="Hapus" disabled={m.isPending} onClick={async () => { if (await confirm({ title: "Hapus data diklat?", tone: "danger" })) m.mutate({ method: "delete", path: `/sdm/diklat/${d.id}`, pesan: "Dihapus" }); }}><Trash2 /></Button> },
              ]}
            />
          </Card>
        </TabPanel>
        <TabPanel value="penilaian">
          <Card padded={false}>
            <DataTable
              rows={nilai.data}
              loading={nilai.isLoading}
              rowKey={(n) => n.id}
              empty={<EmptyState title="Belum ada penilaian" />}
              columns={[
                { key: "peg", header: "Pegawai", cell: (n) => <b>{n.pegawai_nama}</b> },
                { key: "periode", header: "Periode" },
                { key: "nilai", header: "Nilai", align: "right", cell: (n) => <span className="tabular font-bold">{angka(n.nilai_akhir, 2)}</span> },
                { key: "predikat", header: "Predikat", cell: (n) => <Badge tone={n.nilai_akhir >= 76 ? "success" : n.nilai_akhir >= 61 ? "warning" : "danger"}>{n.predikat}</Badge> },
                { key: "status", header: "Status", cell: (n) => <Badge tone={n.status === "FINAL" ? "primary" : "neutral"}>{n.status}</Badge> },
                { key: "penilai", header: "Penilai", cell: (n) => n.penilai_nama ?? "-", hideOnMobile: true },
              ]}
            />
          </Card>
        </TabPanel>
      </Tabs>
      <DiklatForm open={dOpen} onOpenChange={setDOpen} />
      <PenilaianForm open={pOpen} onOpenChange={setPOpen} />
    </>
  );
}
