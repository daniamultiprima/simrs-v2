"use client";

/**
 * PARAMETER GAJI & PAJAK — iuran BPJS, batas upah, aturan lembur & jadwal, PTKP,
 * tabel TER PPh 21 (baca saja), dan master komponen gaji.
 * Batas upah BPJS & tabel pajak berubah mengikuti regulasi — perbarui setiap tahun.
 */
import { useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { angka, rupiah, tanggalJam } from "@/lib/format";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable } from "@/components/ui/data-table";
import { Alert, Spinner } from "@/components/ui/feedback";
import { AngkaInput } from "@/components/ui/standar-input";
import { useSdmGet, useSdmList, useSdmMutation } from "../sdm/api";

type Param = { parameter: { kunci: string; nilai: number; keterangan: string; updated_at: string }[]; ptkp: { status: string; nilai: number; kategori_ter: string }[]; ter: { kategori: string; baris: number }[] };
type Komponen = { id: number; kode: string; nama: string; jenis: string; sifat: string; kena_pajak: number; dasar_bpjs: number; is_sistem: number; urutan: number; aktif: number };

const isUang = (k: string) => /BATAS_UPAH|MAKS_BULAN/.test(k);

/**
 * Angka format Indonesia: "500.000" = lima ratus ribu (BUKAN 500), "0,5" = setengah.
 * Sebelumnya Number("500.000") = 500 & Number("abc") = NaN (→ null → tersimpan 0) tanpa peringatan.
 */
export function parseAngkaId(s: string): number {
  const t = s.trim().replace(/^rp\.?\s*/i, "").replace(/\s|%/g, "");
  if (!t) return NaN;
  // Titik = pemisah ribuan hanya bila bagian depan bukan "0" (mis. "0.004" tetap desimal).
  const n = /^-?[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(t) ? Number(t.replace(/\./g, "").replace(",", ".")) : Number(t.replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
}

export function ParameterPage() {
  const { can } = useAuth();
  const m = useSdmMutation();
  const [s, setS] = useUrlState({ tab: "parameter", ter: "A" });
  const p = useSdmGet<Param>("/penggajian/parameter");
  const ter = useSdmGet<{ batas_bawah: number; batas_atas: number | null; tarif_persen: number }[]>(s.tab === "ter" ? "/penggajian/ter" : null, { kategori: s.ter });
  const komp = useSdmList<Komponen>(s.tab === "komponen" ? "/penggajian/komponen" : null, { limit: 100 });
  const [edit, setEdit] = useState<{ path: string; label: string; nilai: string } | null>(null);
  const [kOpen, setKOpen] = useState<Partial<Komponen> | null>(null);
  // Dulu `Number(teks) || 0`: teks salah diam-diam jadi 0.
  const urutanSalah = kOpen?.urutan !== undefined && !(Number.isInteger(kOpen.urutan) && kOpen.urutan >= 0);
  const boleh = can("gaji.proses");

  return (
    <>
      <PageHeader title="Parameter Gaji & Pajak" description="Nilai acuan perhitungan gaji, iuran BPJS, dan PPh 21. Semua perubahan tercatat di audit log." />
      <Tabs value={s.tab} onValueChange={(tab) => setS({ tab })} items={[{ value: "parameter", label: "Iuran & aturan" }, { value: "ptkp", label: "PTKP" }, { value: "ter", label: "Tabel TER PPh 21" }, { value: "komponen", label: "Komponen gaji" }]}>
        <TabPanel value="parameter">
          {!p.data ? <Spinner /> : (
            <Card padded={false}>
              <DataTable
                rows={p.data.parameter}
                rowKey={(r) => r.kunci}
                columns={[
                  { key: "ket", header: "Parameter", cell: (r) => <div><p className="font-semibold">{r.keterangan}</p><p className="font-mono text-[11px] text-subtle">{r.kunci}</p></div> },
                  { key: "nilai", header: "Nilai", align: "right", cell: (r) => <span className="tabular font-bold">{isUang(r.kunci) ? rupiah(r.nilai) : angka(r.nilai, 4)}</span> },
                  { key: "ubah", header: "Diubah", cell: (r) => <span className="text-xs text-muted">{tanggalJam(r.updated_at)}</span>, hideOnMobile: true },
                  { key: "aksi", header: "", cell: (r) => boleh && <Button variant="ghost" size="icon-sm" aria-label="Ubah" onClick={() => setEdit({ path: `/penggajian/parameter/${r.kunci}`, label: r.keterangan, nilai: r.nilai.toLocaleString("id-ID", { maximumFractionDigits: 6 }) })}><Pencil /></Button> },
                ]}
              />
            </Card>
          )}
        </TabPanel>
        <TabPanel value="ptkp">
          <Alert tone="info" className="mb-4">Kategori TER: A = TK/0, TK/1, K/0 · B = TK/2, TK/3, K/1, K/2 · C = K/3 (PP 58/2023).</Alert>
          <Card padded={false}>
            <DataTable
              rows={p.data?.ptkp}
              rowKey={(r) => r.status}
              columns={[
                { key: "status", header: "Status", cell: (r) => <b>{r.status}</b> },
                { key: "nilai", header: "PTKP setahun", align: "right", cell: (r) => <span className="tabular">{rupiah(r.nilai)}</span> },
                { key: "kat", header: "Kategori TER", cell: (r) => <Badge tone="primary">{r.kategori_ter}</Badge> },
                { key: "aksi", header: "", cell: (r) => boleh && <Button variant="ghost" size="icon-sm" aria-label="Ubah" onClick={() => setEdit({ path: `/penggajian/ptkp/${encodeURIComponent(r.status)}`, label: `PTKP ${r.status}`, nilai: r.nilai.toLocaleString("id-ID", { maximumFractionDigits: 6 }) })}><Pencil /></Button> },
              ]}
            />
          </Card>
        </TabPanel>
        <TabPanel value="ter">
          <Alert tone="warning" className="mb-4">Tabel TER bulanan sesuai lampiran PP 58/2023. Cocokkan dengan peraturan terbaru sebelum pelaporan; perubahan tabel dilakukan lewat migrasi database oleh admin sistem.</Alert>
          <div className="mb-3 w-40"><Select value={s.ter} onChange={(e) => setS({ ter: e.target.value })} options={["A", "B", "C"].map((k) => ({ value: k, label: `Kategori ${k}` }))} /></div>
          <Card padded={false}>
            <DataTable
              rows={ter.data}
              loading={ter.isLoading}
              rowKey={(r) => String(r.batas_bawah)}
              columns={[
                { key: "rentang", header: "Penghasilan bruto sebulan", cell: (r) => <span className="tabular">{rupiah(Math.ceil(r.batas_bawah))} – {r.batas_atas == null ? "ke atas" : rupiah(r.batas_atas)}</span> },
                { key: "tarif", header: "Tarif", align: "right", cell: (r) => <b className="tabular">{angka(r.tarif_persen, 2)}%</b> },
              ]}
            />
          </Card>
        </TabPanel>
        <TabPanel value="komponen">
          <div className="mb-3 flex justify-end">{boleh && <Button icon={<Plus />} onClick={() => setKOpen({ jenis: "PENDAPATAN", sifat: "TETAP", kena_pajak: 1, dasar_bpjs: 0, aktif: 1, urutan: 100 })}>Komponen</Button>}</div>
          <Card padded={false}>
            <DataTable
              rows={komp.data?.data}
              loading={komp.isLoading}
              rowKey={(r) => r.id}
              columns={[
                { key: "nama", header: "Komponen", cell: (r) => <div><p className="font-semibold">{r.nama}</p><p className="font-mono text-[11px] text-subtle">{r.kode}</p></div> },
                { key: "jenis", header: "Jenis", cell: (r) => <Badge tone={r.jenis === "PENDAPATAN" ? "success" : "warning"}>{r.jenis}</Badge> },
                { key: "sifat", header: "Sifat", cell: (r) => (r.sifat === "TETAP" ? "Tetap (prorata)" : "Tidak tetap") },
                { key: "flag", header: "Pajak / BPJS", cell: (r) => <span className="flex gap-1">{r.kena_pajak ? <Badge>kena PPh</Badge> : null}{r.dasar_bpjs ? <Badge tone="info">dasar BPJS</Badge> : null}{r.is_sistem ? <Badge tone="accent">otomatis</Badge> : null}</span> },
                { key: "aktif", header: "Aktif", cell: (r) => (r.aktif ? "Ya" : "Tidak") },
                { key: "aksi", header: "", cell: (r) => boleh && !r.is_sistem && <Button variant="ghost" size="icon-sm" aria-label="Ubah" onClick={() => setKOpen(r)}><Pencil /></Button> },
              ]}
            />
          </Card>
        </TabPanel>
      </Tabs>

      <Modal onSubmit={() => edit && m.mutate({ method: "put", path: edit.path, body: { nilai: parseAngkaId(edit.nilai) }, pesan: "Tersimpan" }, { onSuccess: () => setEdit(null) })} open={Boolean(edit)} onOpenChange={(o) => !o && setEdit(null)} title="Ubah nilai" description={edit?.label} size="sm" footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Batal</Button><Button type="submit" loading={m.isPending} disabled={!edit || Number.isNaN(parseAngkaId(edit.nilai)) || parseAngkaId(edit.nilai) < 0}>Simpan</Button></>}>
        <Field label="Nilai" error={edit && edit.nilai.trim() && Number.isNaN(parseAngkaId(edit.nilai)) ? "Isi angka, mis. 500.000 atau 0,5" : undefined} hint={edit && !Number.isNaN(parseAngkaId(edit.nilai)) ? `= ${parseAngkaId(edit.nilai).toLocaleString("id-ID")}` : undefined}><Input inputMode="decimal" autoFocus value={edit?.nilai ?? ""} onChange={(e) => setEdit((x) => (x ? { ...x, nilai: e.target.value } : x))} /></Field>
      </Modal>

      <Modal
        onSubmit={() => kOpen && m.mutate({ method: kOpen.id ? "patch" : "post", path: kOpen.id ? `/penggajian/komponen/${kOpen.id}` : "/penggajian/komponen", body: { kode: kOpen.kode, nama: kOpen.nama, jenis: kOpen.jenis, sifat: kOpen.sifat, kena_pajak: Boolean(kOpen.kena_pajak), dasar_bpjs: Boolean(kOpen.dasar_bpjs), urutan: kOpen.urutan, aktif: Boolean(kOpen.aktif) }, pesan: "Komponen disimpan" }, { onSuccess: () => setKOpen(null) })}
        open={Boolean(kOpen)}
        onOpenChange={(o) => !o && setKOpen(null)}
        title={kOpen?.id ? "Ubah komponen" : "Komponen baru"}
        footer={<><Button variant="ghost" onClick={() => setKOpen(null)}>Batal</Button><Button type="submit" loading={m.isPending} disabled={urutanSalah}>Simpan</Button></>}
      >
        {kOpen && (
          <FormGrid cols={2}>
            <Field label="Kode"><Input value={kOpen.kode ?? ""} disabled={Boolean(kOpen.id)} onChange={(e) => setKOpen((x) => ({ ...x, kode: e.target.value }))} /></Field>
            <Field label="Nama"><Input value={kOpen.nama ?? ""} onChange={(e) => setKOpen((x) => ({ ...x, nama: e.target.value }))} /></Field>
            <Field label="Jenis"><Select value={kOpen.jenis} onChange={(e) => setKOpen((x) => ({ ...x, jenis: e.target.value }))} options={[{ value: "PENDAPATAN", label: "Pendapatan" }, { value: "POTONGAN", label: "Potongan" }]} /></Field>
            <Field label="Sifat"><Select value={kOpen.sifat} onChange={(e) => setKOpen((x) => ({ ...x, sifat: e.target.value }))} options={[{ value: "TETAP", label: "Tetap (diprorata)" }, { value: "TIDAK_TETAP", label: "Tidak tetap" }]} /></Field>
            <Field label="Urutan" error={urutanSalah ? "Isi bilangan bulat ≥ 0" : undefined}><AngkaInput bulat value={kOpen.urutan ?? ""} invalid={urutanSalah} onChange={(v) => setKOpen((x) => ({ ...x, urutan: v === "" ? 0 : v }))} /></Field>
            <div className="flex flex-col justify-end gap-2">
              <Switch checked={Boolean(kOpen.kena_pajak)} onChange={(v) => setKOpen((x) => ({ ...x, kena_pajak: v ? 1 : 0 }))} label="Kena PPh 21" />
              <Switch checked={Boolean(kOpen.dasar_bpjs)} onChange={(v) => setKOpen((x) => ({ ...x, dasar_bpjs: v ? 1 : 0 }))} label="Dasar upah BPJS & lembur" />
              <Switch checked={Boolean(kOpen.aktif)} onChange={(v) => setKOpen((x) => ({ ...x, aktif: v ? 1 : 0 }))} label="Aktif" />
            </div>
          </FormGrid>
        )}
      </Modal>
    </>
  );
}
