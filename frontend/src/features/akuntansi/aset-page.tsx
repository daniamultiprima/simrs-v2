"use client";

/** ASET TETAP — register, jadwal penyusutan, posting penyusutan bulanan, pelepasan. */
import { useState } from "react";
import { toast } from "sonner";
import { CalendarClock, LogOut, Plus } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggalSingkat, toInputDate } from "@/lib/format";
import { AngkaInput, UangInput } from "@/components/ui/standar-input";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, DescList, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { DataTable, type Column } from "@/components/ui/data-table";
import { LampiranPanel } from "@/components/media/lampiran-panel";
import { Drawer, Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { Combobox } from "@/components/ui/combobox";
import { Badge } from "@/components/ui/badge";
import { Alert, Spinner } from "@/components/ui/feedback";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useAkt, useAktAction, useAktMutation } from "./api";
import { AkunCombobox, ExportPrint, Rp } from "./components";

const KELOMPOK = [
  { value: "TANAH", label: "Tanah" },
  { value: "GEDUNG", label: "Gedung & bangunan" },
  { value: "ALAT_MEDIS", label: "Alat kesehatan / medis" },
  { value: "ALAT_NON_MEDIS", label: "Peralatan non-medis" },
  { value: "KENDARAAN", label: "Kendaraan" },
  { value: "INVENTARIS", label: "Inventaris kantor" },
  { value: "TAKBERWUJUD", label: "Aset takberwujud (software)" },
];
/** Umur manfaat default (bulan) — mengikuti kelompok harta umum; dapat diubah. */
const UMUR_DEFAULT: Record<string, number> = { GEDUNG: 240, ALAT_MEDIS: 96, ALAT_NON_MEDIS: 48, KENDARAAN: 96, INVENTARIS: 48, TAKBERWUJUD: 48, TANAH: 0 };

type Aset = { id: number; kode: string; nama: string; kelompok: string; tanggal_perolehan: string; harga_perolehan: number; nilai_residu: number; umur_bulan: number; metode: string; unit_nama: string | null; lokasi: string | null; no_seri: string | null; merk: string | null; status: string; akumulasi: number; nilai_buku: number; terakhir_disusutkan: string | null };
type JadwalRow = { ke: number; tahun: number; bulan: number; nilai: number; akumulasi: number; nilai_buku: number; diposting: boolean };

function AsetBaru({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const kosong = { kode: "", nama: "", kelompok: "ALAT_MEDIS", tanggal_perolehan: toInputDate(), harga_perolehan: "" as number | "", nilai_residu: 0 as number | "", umur_bulan: 96 as number | "", metode: "GARIS_LURUS", unit_id: null as number | null, lokasi: "", merk: "", no_seri: "", akun_sumber_id: null as number | null };
  const [f, setF] = useState(kosong);
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = useAktMutation<Record<string, unknown>>("post", "/aset");
  return (
    <Modal open={open} onOpenChange={onOpenChange} size="lg" title="Daftarkan aset tetap"
      onSubmit={async () => {
        // Validasi angka di klien: kosong/NaN dulu terkirim 0 / null tanpa pesan di field.
        const galat: Record<string, string> = {};
        if (f.harga_perolehan === "" || !(f.harga_perolehan > 0)) galat.harga_perolehan = "Wajib diisi (> 0)";
        if (f.nilai_residu !== "" && f.harga_perolehan !== "" && f.nilai_residu > f.harga_perolehan) galat.nilai_residu = "Tidak boleh melebihi harga perolehan";
        if (f.kelompok !== "TANAH" && (f.umur_bulan === "" || !Number.isInteger(f.umur_bulan) || f.umur_bulan < 1)) galat.umur_bulan = "Isi bilangan bulat ≥ 1 bulan";
        setErr(galat);
        if (Object.keys(galat).length) return;
        try {
          await simpan.mutateAsync({ ...f, harga_perolehan: f.harga_perolehan, nilai_residu: f.nilai_residu === "" ? 0 : f.nilai_residu, umur_bulan: f.umur_bulan === "" ? 0 : f.umur_bulan });
          toast.success("Aset terdaftar");
          setF(kosong);
          onOpenChange(false);
        } catch (e) { toastGagal(e, { setFields: setErr }); }
      }}
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={simpan.isPending}>Simpan</Button></>}>
      <FormGrid cols={2}>
        <Field label="Kode aset" required error={err.kode}><Input value={f.kode} onChange={(e) => setF({ ...f, kode: e.target.value.toUpperCase() })} placeholder="AM-2026-001" /></Field>
        <Field label="Nama aset" required error={err.nama}><Input value={f.nama} onChange={(e) => setF({ ...f, nama: e.target.value })} /></Field>
        <Field label="Kelompok" error={err.kelompok}><Select value={f.kelompok} onChange={(e) => setF({ ...f, kelompok: e.target.value, umur_bulan: UMUR_DEFAULT[e.target.value] ?? 48 })} options={KELOMPOK} /></Field>
        <Field label="Tanggal perolehan" error={err.tanggal_perolehan}><Input type="date" value={f.tanggal_perolehan} onChange={(e) => setF({ ...f, tanggal_perolehan: e.target.value })} /></Field>
        <Field label="Harga perolehan" required error={err.harga_perolehan}><UangInput desimal={2} value={f.harga_perolehan} invalid={!!err.harga_perolehan} onChange={(v) => setF({ ...f, harga_perolehan: v })} /></Field>
        <Field label="Nilai residu" error={err.nilai_residu}><UangInput desimal={2} value={f.nilai_residu} invalid={!!err.nilai_residu} onChange={(v) => setF({ ...f, nilai_residu: v })} /></Field>
        <Field label="Umur manfaat (bulan)" error={err.umur_bulan} hint={f.kelompok === "TANAH" ? "Tanah tidak disusutkan" : `${angka(Number(f.umur_bulan || 0) / 12, 1)} tahun`}><AngkaInput bulat trailing="bulan" value={f.umur_bulan} invalid={!!err.umur_bulan} disabled={f.kelompok === "TANAH"} onChange={(v) => setF({ ...f, umur_bulan: v })} /></Field>
        <Field label="Metode penyusutan"><Select value={f.metode} onChange={(e) => setF({ ...f, metode: e.target.value })} options={[{ value: "GARIS_LURUS", label: "Garis lurus" }, { value: "SALDO_MENURUN", label: "Saldo menurun ganda" }]} /></Field>
        <Field label="Unit / lokasi"><Combobox<number> endpoint="/master/unit/options" value={f.unit_id} onChange={(v) => setF({ ...f, unit_id: v })} /></Field>
        <Field label="Merk / no. seri"><div className="flex gap-2"><Input value={f.merk} onChange={(e) => setF({ ...f, merk: e.target.value })} placeholder="Merk" /><Input value={f.no_seri} onChange={(e) => setF({ ...f, no_seri: e.target.value })} placeholder="No. seri" /></div></Field>
        <Field label="Catat jurnal perolehan dari akun (opsional)" className="sm:col-span-2" hint="Isi bila pembelian belum dijurnal: mis. Bank (dibayar tunai), Utang usaha, atau Modal (saldo awal). Kosongkan bila sudah dijurnal.">
          <AkunCombobox value={f.akun_sumber_id} onChange={(v) => setF({ ...f, akun_sumber_id: v })} placeholder="(tidak membuat jurnal)" />
        </Field>
      </FormGrid>
    </Modal>
  );
}

function DetailAset({ id, onOpenChange }: { id: number | null; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const { data: a } = useAkt<Aset & { jadwal: JadwalRow[] }>(`/aset/${id}`, undefined, { enabled: Boolean(id) });
  const [lepas, setLepas] = useState(false);
  const [f, setF] = useState({ tanggal: toInputDate(), nilai_pelepasan: 0 as number | "", akun_penerimaan_id: null as number | null, keterangan: "" });
  const aksi = useAktAction<{ laba_rugi: number }>();
  return (
    <Drawer open={Boolean(id)} onOpenChange={onOpenChange} width="max-w-3xl" title={a ? `${a.kode} — ${a.nama}` : "Aset"} description={a ? KELOMPOK.find((k) => k.value === a.kelompok)?.label : ""}
      footer={a && a.status === "AKTIF" && can("aset.kelola") && <Button variant="danger-ghost" icon={<LogOut />} onClick={() => setLepas(true)}>Lepas / jual aset</Button>}>
      {!a ? <Spinner /> : (
        <div className="space-y-5">
          <DescList cols={3} items={[
            { label: "Tanggal perolehan", value: tanggalSingkat(a.tanggal_perolehan) }, { label: "Harga perolehan", value: <Rp v={a.harga_perolehan} /> }, { label: "Nilai residu", value: <Rp v={a.nilai_residu} /> },
            { label: "Umur / metode", value: `${a.umur_bulan} bln · ${a.metode === "GARIS_LURUS" ? "garis lurus" : "saldo menurun"}` }, { label: "Unit", value: a.unit_nama }, { label: "Status", value: a.status },
          ]} />
          {a.jadwal.length > 0 && (
            <div className="max-h-[420px] overflow-y-auto rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-surface-2 text-xs uppercase text-muted"><tr><th className="px-3 py-2 text-left">Ke</th><th className="text-left">Periode</th><th className="text-right">Penyusutan</th><th className="text-right">Akumulasi</th><th className="px-3 text-right">Nilai buku</th></tr></thead>
                <tbody>{a.jadwal.map((r) => (
                  <tr key={r.ke} className={`border-t border-border/60 ${r.diposting ? "" : "text-muted"}`}>
                    <td className="px-3 py-1">{r.ke}</td><td>{String(r.bulan).padStart(2, "0")}/{r.tahun} {r.diposting && <Badge tone="success" className="ml-1">diposting</Badge>}</td>
                    <td className="text-right"><Rp v={r.nilai} /></td><td className="text-right"><Rp v={r.akumulasi} /></td><td className="px-3 text-right"><Rp v={r.nilai_buku} /></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          <LampiranPanel entitas="aset_tetap" entitasId={a.id} title="Dokumen aset" canUpload={can("aset.kelola")} jenisOptions={["Faktur pembelian", "BAST / serah terima", "Foto aset", "Berita acara pelepasan", "Lainnya"]} />
        </div>
      )}
      <Modal open={lepas} onOpenChange={setLepas} title="Pelepasan aset" footer={<><Button variant="ghost" onClick={() => setLepas(false)}>Batal</Button><Button variant="danger" loading={aksi.isPending} onClick={async () => {
        try { const r = await aksi.mutateAsync({ path: `/aset/${id}/lepas`, body: { ...f, nilai_pelepasan: f.nilai_pelepasan === "" ? 0 : f.nilai_pelepasan } }); toast.success(`Aset dilepas — ${r.laba_rugi >= 0 ? "laba" : "rugi"} ${rupiah(Math.abs(r.laba_rugi))}`); setLepas(false); } catch (e) { toastGagal(e); }
      }}>Lepas aset</Button></>}>
        <FormGrid cols={2}>
          <Field label="Tanggal"><Input type="date" value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value })} /></Field>
          <Field label="Nilai jual / pelepasan" hint="0 bila dihapus/dimusnahkan"><UangInput desimal={2} value={f.nilai_pelepasan} onChange={(v) => setF({ ...f, nilai_pelepasan: v })} /></Field>
          {Number(f.nilai_pelepasan) > 0 &&<Field label="Diterima di akun" className="sm:col-span-2"><AkunCombobox value={f.akun_penerimaan_id} onChange={(v) => setF({ ...f, akun_penerimaan_id: v })} kas /></Field>}
          <Field label="Keterangan" className="sm:col-span-2"><Input value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} /></Field>
        </FormGrid>
      </Modal>
    </Drawer>
  );
}

function PenyusutanPanel() {
  const now = new Date();
  const [tahun, setTahun] = useState(now.getFullYear());
  const [bulan, setBulan] = useState(now.getMonth() + 1);
  const { data, isLoading } = useAkt<{ baris: { aset_id: number; kode: string; nama: string; kelompok: string; nilai: number; akumulasi: number; nilai_buku: number; sudah: boolean }[]; per_kelompok: { kelompok: string; nilai: number; jumlah: number }[]; total: number }>("/aset/penyusutan", { tahun, bulan });
  const posting = useAktMutation<{ tahun: number; bulan: number }, { jurnal: { no_jurnal: string } | null }>("post", "/aset/penyusutan");
  const belum = data?.baris.filter((b) => !b.sudah) ?? [];
  return (
    <Card>
      <CardHeader title="Penyusutan bulanan" description="Pratinjau lalu posting sekali per bulan (jurnal: Dr beban penyusutan / Cr akumulasi per kelompok)." icon={<CalendarClock />}
        actions={<>
          <Select className="w-32" value={bulan} onChange={(e) => setBulan(Number(e.target.value))} options={Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: new Date(2000, i, 1).toLocaleString("id-ID", { month: "long" }) }))} />
          {/* Tahun: bukan AngkaInput (2026 akan tampil "2.026"); hanya digit, maks 4. */}
          <Input inputMode="numeric" maxLength={4} aria-label="Tahun" className="w-24 tabular-nums" value={tahun || ""} onChange={(e) => setTahun(Number(e.target.value.replace(/\D/g, "").slice(0, 4)))} />
          <Button loading={posting.isPending} disabled={!belum.length} onClick={async () => {
            try { const r = await posting.mutateAsync({ tahun, bulan }); toast.success(r.jurnal ? `Diposting: ${r.jurnal.no_jurnal}` : "Tidak ada yang perlu diposting"); } catch (e) { toastGagal(e); }
          }}>Posting penyusutan</Button>
        </>} />
      {isLoading || !data ? <Spinner /> : data.baris.length === 0 ? <p className="py-6 text-center text-sm text-muted">Tidak ada aset yang disusutkan pada periode ini.</p> : (
        <>
          {belum.length === 0 && <Alert tone="success" className="mb-3">Penyusutan periode ini sudah diposting.</Alert>}
          <div className="mb-3 flex flex-wrap gap-2">{data.per_kelompok.map((k) => <Badge key={k.kelompok} tone="primary">{KELOMPOK.find((x) => x.value === k.kelompok)?.label}: {rupiah(k.nilai)} ({k.jumlah})</Badge>)}</div>
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">Aset</th><th className="text-right">Penyusutan</th><th className="text-right">Akumulasi</th><th className="text-right">Nilai buku</th></tr></thead>
            <tbody>{data.baris.map((b) => <tr key={b.aset_id} className="border-b border-border/60"><td className="py-1.5"><span className="tabular text-xs text-subtle">{b.kode}</span> {b.nama}</td><td className="text-right"><Rp v={b.nilai} /></td><td className="text-right"><Rp v={b.akumulasi} /></td><td className="text-right"><Rp v={b.nilai_buku} /></td></tr>)}</tbody>
            <tfoot className="border-t-2 border-border font-bold"><tr><td className="py-2">Total</td><td className="text-right"><Rp v={data.total} /></td><td colSpan={2} /></tr></tfoot>
          </table></div>
        </>
      )}
    </Card>
  );
}

export function AsetPage() {
  const { can } = useAuth();
  const [q, setQ] = useState("");
  const [kelompok, setKelompok] = useState("");
  const [status, setStatus] = useState("AKTIF");
  const [baru, setBaru] = useState(false);
  const [detail, setDetail] = useState<number | null>(null);
  const list = useQuery({
    queryKey: ["akuntansi", "/aset#list", { q, kelompok, status }],
    queryFn: () => api.list<Aset>("/akuntansi/aset", { q, kelompok, status }) as unknown as Promise<{ data: Aset[]; meta: { total_harga: number; total_akumulasi: number; total_nilai_buku: number } & Record<string, number> }>,
  });
  const columns: Column<Aset>[] = [
    { key: "kode", header: "Kode", cell: (a) => <span className="tabular font-semibold">{a.kode}</span> },
    { key: "nama", header: "Aset", cell: (a) => <div><p>{a.nama}</p><p className="text-xs text-muted">{KELOMPOK.find((k) => k.value === a.kelompok)?.label} · {a.unit_nama ?? a.lokasi ?? "-"}</p></div> },
    { key: "tgl", header: "Perolehan", hideOnMobile: true, cell: (a) => tanggalSingkat(a.tanggal_perolehan) },
    { key: "harga", header: "Harga", align: "right", cell: (a) => <Rp v={a.harga_perolehan} /> },
    { key: "akum", header: "Akumulasi", align: "right", hideOnMobile: true, cell: (a) => <Rp v={a.akumulasi} muted /> },
    { key: "nb", header: "Nilai buku", align: "right", cell: (a) => <Rp v={a.nilai_buku} bold /> },
  ];
  const m = list.data?.meta;
  return (
    <>
      <PageHeader title="Aset Tetap" description="Register aset, jadwal & posting penyusutan, serta pelepasan aset (SAK EP)." actions={<>
        <ExportPrint filename="register-aset" disabled={!list.data?.data.length} sheets={() => [{ name: "Aset", title: "Register Aset Tetap", columns: [{ header: "Kode", key: "kode" }, { header: "Nama", key: "nama", width: 40 }, { header: "Kelompok", key: "kelompok" }, { header: "Tgl perolehan", key: "tanggal_perolehan", format: "date" }, { header: "Harga", key: "harga_perolehan", format: "rupiah" }, { header: "Akumulasi", key: "akumulasi", format: "rupiah" }, { header: "Nilai buku", key: "nilai_buku", format: "rupiah" }], rows: list.data?.data ?? [] }]} />
        {can("aset.kelola") && <Button icon={<Plus />} onClick={() => setBaru(true)}>Aset baru</Button>}
      </>} />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="Total harga perolehan" value={<Rp v={m?.total_harga ?? 0} />} />
        <StatCard label="Akumulasi penyusutan" value={<Rp v={m?.total_akumulasi ?? 0} />} tone="warning" />
        <StatCard label="Nilai buku" value={<Rp v={m?.total_nilai_buku ?? 0} />} tone="success" />
      </div>
      <div className="space-y-6">
        <Card padded={false}>
          <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
            <SearchInput value={q} onChange={setQ} placeholder="Kode / nama / no. seri" />
            <Select className="w-56" value={kelompok} onChange={(e) => setKelompok(e.target.value)} options={[{ value: "", label: "Semua kelompok" }, ...KELOMPOK]} />
            <Select className="w-36" value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: "AKTIF", label: "Aktif" }, { value: "DILEPAS", label: "Dilepas" }, { value: "", label: "Semua" }]} />
          </div>
          <DataTable columns={columns} rows={list.data?.data} rowKey={(a) => a.id} loading={list.isLoading} onRowClick={(a) => setDetail(a.id)} />
        </Card>
        {can("aset.kelola") && <PenyusutanPanel />}
      </div>
      <AsetBaru open={baru} onOpenChange={setBaru} />
      <DetailAset id={detail} onOpenChange={(o) => !o && setDetail(null)} />
    </>
  );
}
