"use client";

/**
 * JASA PELAYANAN BERBASIS ATURAN (remunerasi indeks/poin/tim) — /penggajian/jasa-pelayanan
 *   Tab "Simulasi & penetapan": pratinjau distribusi per pegawai untuk satu periode gaji → tetapkan
 *        (slip gaji memakai hasil ini sebagai komponen JASPEL) · Excel · cetak rekap.
 *   Tab "Aturan distribusi": porsi peran (pelaksana/DPJP/operator/anestesi/tim unit/kebersamaan)
 *        per layanan / kategori layanan / unit.
 *   Tab "Indeks pegawai": nilai faktor & poin per pegawai (nilai khusus menimpa bawaan grade/jabatan).
 *   Tab "Faktor indeks": bobot & sumber nilai faktor (+ nilai per grade/jabatan).
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Download, Pencil, Play, Plus, Printer, Trash2, Undo2 } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { errorMessage } from "@/lib/api";
import { angka, rupiah, tanggalJam } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { toastGagal } from "@/lib/umpan-balik";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Switch } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Combobox } from "@/components/ui/combobox";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable } from "@/components/ui/data-table";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { useConfirm } from "@/components/ui/confirm";
import { useSdmGet, useSdmMutation } from "../sdm/api";
import { MitraPanel } from "./mitra-panel";
import { NAMA_BULAN } from "../sdm/labels";
import { LABEL_PERAN, type Aturan, type Distribusi, type Faktor, type FaktorRef, type IndeksPegawai, type OpsiJaspel, type Peran, type PeriodeJaspel, type PorsiPeran } from "./api";

type PeriodeGaji = { id: number; nama: string; tahun: number; bulan: number; status: string };

export function JaspelPage() {
  const [s, setS] = useUrlState({ tab: "simulasi" });
  return (
    <>
      <PageHeader
        title="Jasa Pelayanan (Remunerasi)"
        description="Distribusi komponen jasa pelayanan tarif tindakan menurut aturan tim & indeks/poin pegawai. Hasil yang ditetapkan masuk ke slip gaji sebagai komponen Jasa pelayanan."
      />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "simulasi", label: "Simulasi & penetapan" },
          { value: "aturan", label: "Aturan distribusi" },
          { value: "indeks", label: "Indeks pegawai" },
          { value: "faktor", label: "Faktor indeks" },
        ]}
      >
        <TabPanel value="simulasi"><SimulasiTab /></TabPanel>
        <TabPanel value="aturan"><AturanTab /></TabPanel>
        <TabPanel value="indeks"><IndeksTab /></TabPanel>
        <TabPanel value="faktor"><FaktorTab /></TabPanel>
      </Tabs>
    </>
  );
}

// =============================================================================
// SIMULASI & PENETAPAN
// =============================================================================
function SimulasiTab() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const m = useSdmMutation();
  // /jaspel/periode-gaji (izin jaspel.lihat) — bukan /penggajian/periode yang butuh gaji.lihat (403 untuk Keuangan/Manajemen).
  const daftar = useSdmGet<PeriodeGaji[]>("/jaspel/periode-gaji", {}, { staleTime: 60_000 });
  const [periodeId, setPeriodeId] = useState<string>("");
  const pid = periodeId || (daftar.data?.[0] ? String(daftar.data[0].id) : "");
  const tersimpan = useSdmGet<PeriodeJaspel>(pid ? `/jaspel/periode/${pid}` : null);
  const [opsi, setOpsi] = useState({ sumber_pool: "DITAGIH" as "DITAGIH" | "DIBAYAR", persen_dibagi: 100 as number | "", geser_bulan: "0" });
  const [sim, setSim] = useState<Distribusi | null>(null);
  const persenSalah = opsi.persen_dibagi === "" || opsi.persen_dibagi < 0 || opsi.persen_dibagi > 100;
  const body = { sumber_pool: opsi.sumber_pool, persen_dibagi: opsi.persen_dibagi === "" ? 0 : opsi.persen_dibagi, geser_bulan: Number(opsi.geser_bulan) };
  const periode = daftar.data?.find((p) => String(p.id) === pid);
  const bisaUbah = periode ? ["DRAFT", "DIHITUNG"].includes(periode.status) : false;
  const dist = sim ?? tersimpan.data?.distribusi ?? null;
  const modeTersimpan = !sim && Boolean(tersimpan.data?.distribusi);

  const jalankan = () =>
    m.mutate({ method: "post", path: "/jaspel/simulasi", body: { gaji_periode_id: Number(pid), ...body } }, { onSuccess: (d) => setSim(d as Distribusi) });
  const tetapkan = async () => {
    if (!(await confirm({ title: "Tetapkan distribusi jasa pelayanan?", description: "Slip periode ini akan memakai hasil ini sebagai komponen Jasa pelayanan (menggantikan % jasa pelayanan periode). Periode yang sudah dihitung kembali ke DRAFT dan perlu dihitung ulang." }))) return;
    m.mutate({ method: "post", path: `/jaspel/periode/${pid}/tetapkan`, body, pesan: "Distribusi ditetapkan — hitung ulang gaji periode ini" }, { onSuccess: () => setSim(null) });
  };
  const batal = async () => {
    if (!(await confirm({ title: "Batalkan penetapan?", description: "Slip kembali memakai % jasa pelayanan periode setelah dihitung ulang.", tone: "danger" }))) return;
    m.mutate({ method: "delete", path: `/jaspel/periode/${pid}/tetapkan`, pesan: "Penetapan dibatalkan" }, { onSuccess: () => setSim(null) });
  };
  const unduh = () =>
    dist &&
    exportExcel({
      filename: `jasa-pelayanan-${periode ? `${periode.tahun}-${String(periode.bulan).padStart(2, "0")}` : pid}`,
      sheets: [
        {
          name: "Per pegawai",
          title: `Distribusi Jasa Pelayanan — gaji ${periode?.nama ?? ""} (layanan ${dist.bulan_layanan}, ${dist.sumber_pool === "DIBAYAR" ? "tagihan lunas" : "ditagih"}, ${angka(dist.persen_dibagi, 2)}% dibagi)`,
          columns: [
            { header: "NIP", key: "nip", width: 14, format: "text" },
            { header: "Nama", key: "nama", width: 30 },
            { header: "Unit", key: "unit_nama", width: 22 },
            { header: "Jabatan", key: "jabatan_nama", width: 20 },
            { header: "Poin", key: "poin", width: 8, format: "number" },
            { header: "Tindakan", key: "jumlah_tindakan", width: 9, format: "number" },
            { header: "Langsung", key: "langsung", width: 14, format: "rupiah" },
            { header: "Tim unit", key: "tim", width: 14, format: "rupiah" },
            { header: "Kebersamaan", key: "kebersamaan", width: 14, format: "rupiah" },
            { header: "Total", key: "total", width: 15, format: "rupiah" },
          ],
          rows: dist.hasil,
        },
        {
          name: "Per aturan",
          title: "Pool per aturan distribusi",
          columns: [{ header: "Aturan", key: "nama", width: 40 }, { header: "Tindakan", key: "tindakan", format: "number" }, { header: "Nominal", key: "nominal", width: 16, format: "rupiah" }],
          rows: dist.per_aturan,
        },
        {
          name: "Tidak tersalur",
          title: "Tidak tersalur (dibayar di luar slip / perlu tindak lanjut)",
          columns: [{ header: "Alasan", key: "alasan", width: 44 }, { header: "Nama", key: "nama", width: 30 }, { header: "Nominal", key: "nominal", width: 16, format: "rupiah" }],
          rows: dist.tidak_tersalur,
        },
      ],
    }).catch(toastGagal);

  return (
    <div className="space-y-4">
      <Card>
        <FormGrid cols={4}>
          <Field label="Periode gaji">
            <Select value={pid} onChange={(e) => { setPeriodeId(e.target.value); setSim(null); }} options={(daftar.data ?? []).map((p) => ({ value: String(p.id), label: `${p.nama} (${p.status})` }))} placeholder={daftar.isLoading ? "Memuat…" : daftar.data?.length ? "Pilih periode gaji" : "Belum ada periode gaji"} />
          </Field>
          <Field label="Bulan layanan">
            <Select value={opsi.geser_bulan} onChange={(e) => setOpsi({ ...opsi, geser_bulan: e.target.value })} options={[{ value: "0", label: "Sama dengan bulan gaji" }, { value: "1", label: "Bulan sebelumnya" }]} />
          </Field>
          <Field label="Sumber pool" hint="Dibayar = hanya tindakan pada tagihan LUNAS">
            <Select value={opsi.sumber_pool} onChange={(e) => setOpsi({ ...opsi, sumber_pool: e.target.value as "DITAGIH" | "DIBAYAR" })} options={[{ value: "DITAGIH", label: "Ditagih (semua tindakan)" }, { value: "DIBAYAR", label: "Dibayar (tagihan lunas)" }]} />
          </Field>
          <Field label="% jasa pelayanan dibagikan" error={persenSalah ? "Isi 0–100" : undefined}>
            <AngkaInput trailing="%" invalid={persenSalah} value={opsi.persen_dibagi} onChange={(n) => setOpsi({ ...opsi, persen_dibagi: n })} />
          </Field>
        </FormGrid>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button icon={<Play />} disabled={!pid || persenSalah} loading={m.isPending} onClick={jalankan}>Simulasikan</Button>
          {can("jaspel.kelola") && <Button variant="success" icon={<CheckCircle2 />} disabled={!pid || persenSalah || !bisaUbah} onClick={tetapkan}>Tetapkan ke periode</Button>}
          {can("jaspel.kelola") && tersimpan.data?.distribusi && <Button variant="danger-ghost" icon={<Undo2 />} disabled={!bisaUbah} onClick={batal}>Batalkan penetapan</Button>}
          <Button variant="outline" icon={<Download />} disabled={!dist} onClick={unduh}>Excel</Button>
          {tersimpan.data?.distribusi && <Link href={`/cetak/jasa-pelayanan/${pid}`} target="_blank"><Button variant="outline" icon={<Printer />}>Cetak rekap</Button></Link>}
        </div>
        {periode && !bisaUbah && <Alert tone="warning" className="mt-3">Periode {periode.nama} berstatus {periode.status} — penetapan tidak bisa diubah sebelum persetujuan gaji dibatalkan.</Alert>}
      </Card>

      {modeTersimpan && tersimpan.data?.distribusi && (
        <Alert tone="success" title="Sudah ditetapkan">
          Ditetapkan {tanggalJam(tersimpan.data.distribusi.ditetapkan_at)} oleh {tersimpan.data.distribusi.ditetapkan_nama ?? "-"} — slip periode ini memakai hasil di bawah. Jalankan simulasi untuk membandingkan konfigurasi baru.
        </Alert>
      )}
      {!dist && pid && !tersimpan.isLoading && (
        <Alert tone="info">Belum ada penetapan untuk periode ini — slip memakai % jasa pelayanan periode ({angka(tersimpan.data?.periode.jasa_pelayanan_persen ?? 0, 2)}%). Jalankan simulasi untuk melihat distribusi berbasis aturan.</Alert>
      )}
      {sim && <Badge tone="warning">Hasil simulasi — belum disimpan</Badge>}

      {dist && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCard label={`Jasa pelayanan ${dist.bulan_layanan}`} value={rupiah(dist.total_jasa)} hint={`${angka(dist.jumlah_tindakan)} tindakan`} />
            <StatCard label="Pool dibagikan" value={rupiah(dist.total_pool)} hint={`${angka(dist.persen_dibagi, 2)}% · ${dist.sumber_pool === "DIBAYAR" ? "tagihan lunas" : "ditagih"}`} />
            <StatCard label="Tersalur ke slip" value={rupiah(dist.total_tersalur)} hint={`${angka(dist.hasil.length)} pegawai`} tone="success" />
            <StatCard label="Tidak tersalur" value={rupiah(dist.total_tidak_tersalur)} hint="Nakes bukan pegawai / tanpa penerima" tone={dist.total_tidak_tersalur ? "warning" : "info"} />
          </div>
          <Card padded={false}>
            <DataTable
              rows={dist.hasil}
              rowKey={(r) => r.pegawai_id}
              empty={<EmptyState title="Tidak ada pegawai penerima" description="Pastikan pegawai punya komponen gaji (digaji pada periode) & tindakan bertarif jasa pelayanan." />}
              columns={[
                { key: "nama", header: "Pegawai", cell: (r) => <div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{[r.nip, r.unit_nama, r.jabatan_nama].filter(Boolean).join(" · ")}</p></div> },
                { key: "poin", header: "Poin", align: "right", cell: (r) => <span className="tabular">{angka(r.poin, 2)}</span> },
                { key: "tindakan", header: "Tindakan", align: "right", hideOnMobile: true, cell: (r) => angka(r.jumlah_tindakan) },
                { key: "langsung", header: "Langsung", align: "right", hideOnMobile: true, cell: (r) => <span className="tabular">{rupiah(r.langsung)}</span> },
                { key: "tim", header: "Tim unit", align: "right", hideOnMobile: true, cell: (r) => <span className="tabular">{rupiah(r.tim)}</span> },
                { key: "kebersamaan", header: "Kebersamaan", align: "right", hideOnMobile: true, cell: (r) => <span className="tabular">{rupiah(r.kebersamaan)}</span> },
                { key: "total", header: "Total", align: "right", cell: (r) => <span className="tabular font-semibold">{rupiah(r.total)}</span> },
              ]}
            />
          </Card>
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <p className="mb-2 text-sm font-semibold">Pool per aturan</p>
              <ul className="space-y-1 text-sm">
                {dist.per_aturan.map((a) => <li key={String(a.aturan_id)} className="flex justify-between gap-3"><span>{a.nama} <span className="text-muted">({angka(a.tindakan)} tindakan)</span></span><span className="tabular">{rupiah(a.nominal)}</span></li>)}
                {!dist.per_aturan.length && <li className="text-muted">-</li>}
              </ul>
            </Card>
            <Card>
              <p className="mb-2 text-sm font-semibold">Tidak tersalur</p>
              <ul className="space-y-1 text-sm">
                {dist.tidak_tersalur.map((t, i) => <li key={i} className="flex justify-between gap-3"><span>{t.nama} <span className="text-muted">— {t.alasan}</span></span><span className="tabular">{rupiah(t.nominal)}</span></li>)}
                {!dist.tidak_tersalur.length && <li className="text-muted">Semua tersalur ke pegawai.</li>}
              </ul>
            </Card>
          </div>
          {/* N2-08: porsi dokter mitra disalurkan dengan PPh 21 bukan pegawai (hanya distribusi yang sudah ditetapkan). */}
          {modeTersimpan && pid && <MitraPanel gajiPeriodeId={pid} />}
        </>
      )}
    </div>
  );
}

// =============================================================================
// ATURAN DISTRIBUSI
// =============================================================================
type FormAturan = { id?: number; nama: string; layanan_id: number | null; layanan_label?: string; kategori_layanan: string; unit_id: number | null; unit_label?: string; aktif: boolean; catatan: string; peran: { peran: Peran; profesi: string; persen: number | "" }[] };
const ATURAN_KOSONG: FormAturan = { nama: "", layanan_id: null, kategori_layanan: "", unit_id: null, aktif: true, catatan: "", peran: [{ peran: "PELAKSANA", profesi: "", persen: 70 }, { peran: "TIM_UNIT", profesi: "", persen: 20 }, { peran: "KEBERSAMAAN", profesi: "", persen: 10 }] };

function ringkasPorsi(p: PorsiPeran[]) {
  return p.map((x) => `${LABEL_PERAN[x.peran]}${x.profesi ? ` ${x.profesi.toLowerCase().replace(/_/g, " ")}` : ""} ${angka(x.persen, 2)}%`).join(" · ");
}

function AturanTab() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const m = useSdmMutation();
  const aturan = useSdmGet<Aturan[]>("/jaspel/aturan");
  const opsi = useSdmGet<OpsiJaspel>("/jaspel/opsi", {}, { staleTime: 10 * 60_000 });
  const [f, setF] = useState<FormAturan | null>(null);
  const total = useMemo(() => (f ? f.peran.reduce((a, p) => a + (p.persen === "" ? 0 : p.persen), 0) : 0), [f]);
  const totalSalah = Math.abs(total - 100) > 0.001;

  const simpan = () => {
    if (!f) return;
    const body = {
      nama: f.nama, layanan_id: f.layanan_id, kategori_layanan: f.kategori_layanan || null, unit_id: f.unit_id, aktif: f.aktif, catatan: f.catatan || null,
      peran: f.peran.map((p) => ({ peran: p.peran, profesi: p.peran === "TIM_UNIT" && p.profesi ? p.profesi : null, persen: p.persen === "" ? 0 : p.persen })),
    };
    m.mutate({ method: f.id ? "patch" : "post", path: f.id ? `/jaspel/aturan/${f.id}` : "/jaspel/aturan", body, pesan: "Aturan disimpan" }, { onSuccess: () => setF(null) });
  };
  const hapus = async (a: Aturan) => {
    if (await confirm({ title: `Hapus aturan "${a.nama}"?`, tone: "danger" })) m.mutate({ method: "delete", path: `/jaspel/aturan/${a.id}`, pesan: "Aturan dihapus" });
  };
  const setPeran = (i: number, patch: Partial<FormAturan["peran"][number]>) => f && setF({ ...f, peran: f.peran.map((p, j) => (j === i ? { ...p, ...patch } : p)) });

  return (
    <div className="space-y-4">
      <Alert tone="info">
        Tiap tindakan memakai aturan <b>paling spesifik</b> yang cocok: layanan &gt; kategori layanan &gt; unit &gt; aturan umum. Tindakan tanpa aturan cocok → 100% ke pelaksana. Peran yang tidak terisi
        (mis. tanpa dokter anestesi) dan tim unit tanpa anggota → kebersamaan. Nakes yang bukan pegawai penerima gaji (dokter mitra) dilaporkan sebagai <b>tidak tersalur</b>.
      </Alert>
      <Card padded={false}>
        <div className="flex items-center justify-between border-b border-border p-4">
          <p className="text-sm text-muted">{angka(aturan.data?.filter((a) => a.aktif).length ?? 0)} aturan aktif</p>
          {can("jaspel.kelola") && <Button size="sm" icon={<Plus />} onClick={() => setF({ ...ATURAN_KOSONG, peran: ATURAN_KOSONG.peran.map((p) => ({ ...p })) })}>Aturan baru</Button>}
        </div>
        <DataTable
          rows={aturan.data}
          loading={aturan.isLoading}
          error={aturan.error ? errorMessage(aturan.error) : null}
          onRetry={aturan.refetch}
          rowKey={(a) => a.id}
          empty={<EmptyState title="Belum ada aturan" description="Tanpa aturan, penggajian tetap memakai % jasa pelayanan per periode." />}
          columns={[
            { key: "nama", header: "Aturan", cell: (a) => <div><p className="font-semibold">{a.nama} {!a.aktif && <Badge tone="neutral">nonaktif</Badge>}</p><p className="text-xs text-muted">{[a.layanan_nama && `Layanan: ${a.layanan_nama}`, a.kategori_layanan && `Kategori: ${a.kategori_layanan}`, a.unit_nama && `Unit: ${a.unit_nama}`].filter(Boolean).join(" · ") || "Aturan umum (semua tindakan)"}</p></div> },
            { key: "porsi", header: "Porsi peran", cell: (a) => <span className="text-sm">{ringkasPorsi(a.peran)}</span> },
            {
              key: "aksi", header: "", align: "right",
              cell: (a) => can("jaspel.kelola") && (
                <div className="flex justify-end gap-1">
                  <Button size="sm" variant="ghost" icon={<Pencil />} aria-label="Ubah" onClick={() => setF({ id: a.id, nama: a.nama, layanan_id: a.layanan_id, layanan_label: a.layanan_nama ?? undefined, kategori_layanan: a.kategori_layanan ?? "", unit_id: a.unit_id, unit_label: a.unit_nama ?? undefined, aktif: Boolean(a.aktif), catatan: a.catatan ?? "", peran: a.peran.map((p) => ({ peran: p.peran, profesi: p.profesi ?? "", persen: p.persen })) })} />
                  <Button size="sm" variant="danger-ghost" icon={<Trash2 />} aria-label="Hapus" onClick={() => hapus(a)} />
                </div>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        open={Boolean(f)}
        onOpenChange={(o) => !o && setF(null)}
        size="lg"
        title={f?.id ? "Ubah aturan distribusi" : "Aturan distribusi baru"}
        onSubmit={simpan}
        footer={<><Button variant="ghost" onClick={() => setF(null)}>Batal</Button><Button type="submit" loading={m.isPending} disabled={!f?.nama.trim() || totalSalah}>Simpan</Button></>}
      >
        {f && (
          <div className="space-y-4">
            <FormGrid cols={2}>
              <Field label="Nama aturan" required><Input value={f.nama} maxLength={120} onChange={(e) => setF({ ...f, nama: e.target.value })} placeholder="mis. Operasi besar" /></Field>
              <Field label="Kategori layanan" hint="Kosong = semua kategori">
                <Select value={f.kategori_layanan} onChange={(e) => setF({ ...f, kategori_layanan: e.target.value })} options={[{ value: "", label: "(semua)" }, ...(opsi.data?.kategori_layanan ?? [])]} />
              </Field>
              <Field label="Layanan tertentu" hint="Paling spesifik"><Combobox<number> endpoint="/master/layanan/options" value={f.layanan_id} initialLabel={f.layanan_label} onChange={(v) => setF({ ...f, layanan_id: v })} placeholder="(semua layanan)" clearable /></Field>
              <Field label="Unit tindakan"><Combobox<number> endpoint="/master/unit/options" value={f.unit_id} initialLabel={f.unit_label} onChange={(v) => setF({ ...f, unit_id: v })} placeholder="(semua unit)" clearable /></Field>
              <Field label="Catatan"><Input value={f.catatan} maxLength={255} onChange={(e) => setF({ ...f, catatan: e.target.value })} /></Field>
              <Field label="Status"><Switch checked={f.aktif} onChange={(v) => setF({ ...f, aktif: v })} label={f.aktif ? "Aktif" : "Nonaktif"} /></Field>
            </FormGrid>
            <div>
              <p className="mb-2 text-sm font-semibold">Porsi peran <span className={totalSalah ? "text-danger" : "text-success"}>(total {angka(total, 2)}%{totalSalah ? " — harus 100%" : ""})</span></p>
              <div className="space-y-2">
                {f.peran.map((p, i) => (
                  <div key={i} className="grid grid-cols-[1fr_1fr_8rem_auto] items-end gap-2">
                    <Field label={i === 0 ? "Peran" : undefined}><Select value={p.peran} onChange={(e) => setPeran(i, { peran: e.target.value as Peran })} options={(opsi.data?.peran ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Field>
                    <Field label={i === 0 ? "Profesi (tim unit)" : undefined}>
                      <Select value={p.profesi} disabled={p.peran !== "TIM_UNIT"} onChange={(e) => setPeran(i, { profesi: e.target.value })} options={[{ value: "", label: "(semua profesi)" }, ...(opsi.data?.profesi ?? [])]} />
                    </Field>
                    <Field label={i === 0 ? "Porsi" : undefined}><AngkaInput trailing="%" value={p.persen} onChange={(n) => setPeran(i, { persen: n })} /></Field>
                    <Button variant="danger-ghost" icon={<Trash2 />} aria-label="Hapus porsi" disabled={f.peran.length <= 1} onClick={() => setF({ ...f, peran: f.peran.filter((_, j) => j !== i) })} />
                  </div>
                ))}
              </div>
              <Button variant="outline" size="sm" className="mt-2" icon={<Plus />} onClick={() => setF({ ...f, peran: [...f.peran, { peran: "TIM_UNIT", profesi: "", persen: "" }] })}>Tambah porsi</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

// =============================================================================
// INDEKS PEGAWAI
// =============================================================================
function IndeksTab() {
  const { can } = useAuth();
  const m = useSdmMutation();
  const [q, setQ] = useState("");
  const [unitId, setUnitId] = useState<number | null>(null);
  const data = useSdmGet<{ faktor: Faktor[]; rows: IndeksPegawai[] }>("/jaspel/indeks", { q: q || undefined, unit_id: unitId ?? undefined });
  const [edit, setEdit] = useState<{ peg: IndeksPegawai; nilai: Record<number, number | ""> } | null>(null);
  const faktor = data.data?.faktor ?? [];

  const simpan = () => {
    if (!edit) return;
    const nilai = Object.fromEntries(faktor.map((f) => [String(f.id), edit.nilai[f.id] === "" || edit.nilai[f.id] === undefined ? null : edit.nilai[f.id]]));
    m.mutate({ method: "put", path: `/jaspel/indeks/${edit.peg.id}`, body: { nilai }, pesan: "Indeks pegawai disimpan" }, { onSuccess: () => setEdit(null) });
  };

  return (
    <div className="space-y-4">
      <Alert tone="info">Poin = Σ (bobot faktor × nilai). Nilai bawaan berasal dari grade/jabatan (tab Faktor indeks); isi nilai khusus untuk menimpanya. Kosongkan untuk kembali ke bawaan.</Alert>
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={q} onChange={setQ} placeholder="Cari nama / NIP…" className="w-64" />
          <div className="w-60"><Combobox<number> endpoint="/master/unit/options" value={unitId} onChange={(v) => setUnitId(v)} placeholder="Semua unit" clearable /></div>
        </div>
        <DataTable
          rows={data.data?.rows}
          loading={data.isLoading}
          error={data.error ? errorMessage(data.error) : null}
          onRetry={data.refetch}
          rowKey={(r) => r.id}
          empty={<EmptyState title="Tidak ada pegawai aktif" />}
          columns={[
            { key: "nama", header: "Pegawai", cell: (r) => <div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{[r.nip, r.unit_nama, r.jabatan_nama, r.grade_nama].filter(Boolean).join(" · ")}</p></div> },
            ...faktor.map((f) => ({
              key: f.kode, header: f.kode, align: "right" as const, hideOnMobile: true,
              cell: (r: IndeksPegawai) => <span className={r.khusus[f.kode] ? "tabular font-semibold text-primary-700" : "tabular"}>{angka(r.nilai[f.kode] ?? 0, 2)}</span>,
            })),
            { key: "poin", header: "Poin", align: "right", cell: (r) => <span className="tabular font-semibold">{angka(r.poin, 2)}</span> },
            { key: "aksi", header: "", align: "right", cell: (r) => can("jaspel.kelola") && <Button size="sm" variant="ghost" icon={<Pencil />} aria-label="Ubah indeks" onClick={() => setEdit({ peg: r, nilai: Object.fromEntries(faktor.map((f) => [f.id, r.khusus[f.kode] ? r.nilai[f.kode] : ""])) })} /> },
          ]}
        />
      </Card>
      <Modal
        open={Boolean(edit)}
        onOpenChange={(o) => !o && setEdit(null)}
        title={`Indeks — ${edit?.peg.nama ?? ""}`}
        onSubmit={simpan}
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Batal</Button><Button type="submit" loading={m.isPending}>Simpan</Button></>}
      >
        {edit && (
          <FormGrid cols={2}>
            {faktor.map((f) => (
              <Field key={f.id} label={`${f.nama} (bobot ${angka(f.bobot, 2)})`} hint={edit.peg.khusus[f.kode] ? "Nilai khusus — kosongkan untuk kembali ke bawaan" : `Bawaan saat ini: ${angka(edit.peg.nilai[f.kode] ?? 0, 2)}`}>
                <AngkaInput value={edit.nilai[f.id] ?? ""} placeholder="(bawaan)" onChange={(n) => setEdit({ ...edit, nilai: { ...edit.nilai, [f.id]: n } })} />
              </Field>
            ))}
          </FormGrid>
        )}
      </Modal>
    </div>
  );
}

// =============================================================================
// FAKTOR INDEKS
// =============================================================================
type FormFaktor = { id?: number; kode: string; nama: string; bobot: number | ""; sumber: Faktor["sumber"]; nilai_default: number | ""; keterangan: string; urutan: number | ""; aktif: boolean };

function FaktorTab() {
  const { can } = useAuth();
  const m = useSdmMutation();
  const faktor = useSdmGet<Faktor[]>("/jaspel/faktor");
  const [f, setF] = useState<FormFaktor | null>(null);
  const [refFaktor, setRefFaktor] = useState<Faktor | null>(null);
  const ref = useSdmGet<FaktorRef[]>(refFaktor ? `/jaspel/faktor/${refFaktor.id}/ref` : null);
  const [nilaiRef, setNilaiRef] = useState<Record<number, number | "">>({});

  const simpan = () => {
    if (!f) return;
    const body = { nama: f.nama, bobot: f.bobot === "" ? null : f.bobot, sumber: f.sumber, nilai_default: f.nilai_default === "" ? 0 : f.nilai_default, keterangan: f.keterangan || null, urutan: f.urutan === "" ? 0 : f.urutan, aktif: f.aktif };
    m.mutate({ method: f.id ? "patch" : "post", path: f.id ? `/jaspel/faktor/${f.id}` : "/jaspel/faktor", body: f.id ? body : { ...body, kode: f.kode }, pesan: "Faktor disimpan" }, { onSuccess: () => setF(null) });
  };
  const simpanRef = () => {
    if (!refFaktor || !ref.data) return;
    const items = ref.data.map((r) => {
      const v = r.ref_id in nilaiRef ? nilaiRef[r.ref_id] : r.nilai;
      return { ref_id: r.ref_id, nilai: v === "" || v === null || v === undefined ? null : v };
    });
    m.mutate({ method: "put", path: `/jaspel/faktor/${refFaktor.id}/ref`, body: { items }, pesan: "Nilai per grade/jabatan disimpan" }, { onSuccess: () => setRefFaktor(null) });
  };

  return (
    <div className="space-y-4">
      <Card padded={false}>
        <div className="flex items-center justify-between border-b border-border p-4">
          <p className="text-sm text-muted">Faktor aktif dijumlahkan menjadi poin pegawai.</p>
          {can("jaspel.kelola") && <Button size="sm" icon={<Plus />} onClick={() => setF({ kode: "", nama: "", bobot: 1, sumber: "MANUAL", nilai_default: 1, keterangan: "", urutan: 60, aktif: true })}>Faktor baru</Button>}
        </div>
        <DataTable
          rows={faktor.data}
          loading={faktor.isLoading}
          error={faktor.error ? errorMessage(faktor.error) : null}
          onRetry={faktor.refetch}
          rowKey={(x) => x.id}
          columns={[
            { key: "kode", header: "Kode", className: "font-bold w-28" },
            { key: "nama", header: "Faktor", cell: (x) => <div><p>{x.nama} {!x.aktif && <Badge tone="neutral">nonaktif</Badge>}</p>{x.keterangan && <p className="text-xs text-muted">{x.keterangan}</p>}</div> },
            { key: "bobot", header: "Bobot", align: "right", cell: (x) => angka(x.bobot, 2) },
            { key: "sumber", header: "Nilai bawaan dari", cell: (x) => ({ MANUAL: "Nilai default", GRADE: "Grade pegawai", JABATAN: "Jabatan pegawai" })[x.sumber] },
            { key: "default", header: "Default", align: "right", cell: (x) => angka(x.nilai_default, 2) },
            {
              key: "aksi", header: "", align: "right",
              cell: (x) => can("jaspel.kelola") && (
                <div className="flex justify-end gap-1">
                  {x.sumber !== "MANUAL" && <Button size="sm" variant="outline" onClick={() => { setNilaiRef({}); setRefFaktor(x); }}>Nilai per {x.sumber === "GRADE" ? "grade" : "jabatan"}</Button>}
                  <Button size="sm" variant="ghost" icon={<Pencil />} aria-label="Ubah" onClick={() => setF({ ...x, keterangan: x.keterangan ?? "", aktif: Boolean(x.aktif) })} />
                </div>
              ),
            },
          ]}
        />
      </Card>
      <Modal
        open={Boolean(f)}
        onOpenChange={(o) => !o && setF(null)}
        title={f?.id ? "Ubah faktor indeks" : "Faktor indeks baru"}
        onSubmit={simpan}
        footer={<><Button variant="ghost" onClick={() => setF(null)}>Batal</Button><Button type="submit" loading={m.isPending} disabled={!f?.nama.trim() || f?.bobot === "" || (!f?.id && !/^[A-Z0-9_]{2,20}$/.test(f?.kode ?? ""))}>Simpan</Button></>}
      >
        {f && (
          <FormGrid cols={2}>
            <Field label="Kode" required hint="Huruf besar/angka/_"><Input value={f.kode} disabled={Boolean(f.id)} maxLength={20} onChange={(e) => setF({ ...f, kode: e.target.value.toUpperCase() })} /></Field>
            <Field label="Nama" required><Input value={f.nama} maxLength={100} onChange={(e) => setF({ ...f, nama: e.target.value })} /></Field>
            <Field label="Bobot" required><AngkaInput value={f.bobot} onChange={(n) => setF({ ...f, bobot: n })} /></Field>
            <Field label="Nilai bawaan dari"><Select value={f.sumber} onChange={(e) => setF({ ...f, sumber: e.target.value as Faktor["sumber"] })} options={[{ value: "MANUAL", label: "Nilai default" }, { value: "GRADE", label: "Grade pegawai" }, { value: "JABATAN", label: "Jabatan pegawai" }]} /></Field>
            <Field label="Nilai default"><AngkaInput value={f.nilai_default} onChange={(n) => setF({ ...f, nilai_default: n })} /></Field>
            <Field label="Urutan"><AngkaInput bulat value={f.urutan} onChange={(n) => setF({ ...f, urutan: n })} /></Field>
            <Field label="Keterangan"><Input value={f.keterangan} maxLength={255} onChange={(e) => setF({ ...f, keterangan: e.target.value })} /></Field>
            <Field label="Status"><Switch checked={f.aktif} onChange={(v) => setF({ ...f, aktif: v })} label={f.aktif ? "Aktif" : "Nonaktif"} /></Field>
          </FormGrid>
        )}
      </Modal>
      <Modal
        open={Boolean(refFaktor)}
        onOpenChange={(o) => !o && setRefFaktor(null)}
        title={`${refFaktor?.nama ?? ""} — nilai per ${refFaktor?.sumber === "GRADE" ? "grade" : "jabatan"}`}
        onSubmit={simpanRef}
        footer={<><Button variant="ghost" onClick={() => setRefFaktor(null)}>Batal</Button><Button type="submit" loading={m.isPending} disabled={!ref.data}>Simpan</Button></>}
      >
        <div className="space-y-2">
          {ref.data?.map((r) => (
            <div key={r.ref_id} className="grid grid-cols-[1fr_8rem] items-center gap-3">
              <span className="text-sm">{r.kode} — {r.nama}</span>
              <AngkaInput value={r.ref_id in nilaiRef ? nilaiRef[r.ref_id] : (r.nilai ?? "")} placeholder="(default)" onChange={(n) => setNilaiRef({ ...nilaiRef, [r.ref_id]: n })} />
            </div>
          ))}
          {ref.data && !ref.data.length && <EmptyState title="Belum ada grade/jabatan aktif" />}
        </div>
      </Modal>
    </div>
  );
}

/** Label periode gaji (dipakai cetak). */
export const namaPeriode = (tahun: number, bulan: number) => `${NAMA_BULAN[bulan - 1]} ${tahun}`;
