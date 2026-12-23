"use client";

/**
 * IMPOR PESANAN e-KATALOG v6 / INAPROC → PO LOGISTIK (N3-19).
 *
 * Alur: pilih profil pemetaan kolom → unggah berkas ekspor pesanan (CSV/XLSX) → Periksa (pratinjau per
 * paket & per baris) → lengkapi pemetaan produk/penyedia yang belum ada → pilih paket SIAP → Buat PO
 * (satu PO DRAFT per paket). Paket yang sudah pernah diimpor ditolak.
 * Format ekspor e-Katalog tidak dipublikasikan LKPP — nama kolom diatur di tab "Profil kolom".
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Download, FileSearch, FileUp, Link2, Pencil, Plus, ShoppingCart, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { downloadFromApi } from "@/lib/download";
import { angka, rupiah, tanggal, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { AngkaInput, TanggalInput } from "@/components/ui/standar-input";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { FileDropzone } from "@/components/media/file-dropzone";
import { useGudangOptions } from "@/features/logistik/api";
import {
  BASE, STATUS_BARIS, STATUS_PAKET, usePPAction, usePPGet, usePPList,
  type BarisPratinjau, type HasilProses, type KolomInaproc, type PaketPratinjau, type PetaPenyedia, type PetaProduk, type Pratinjau, type ProfilInaproc, type RiwayatPaket,
} from "./api";

export function InaprocPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState("impor");
  const kelola = can("pengadaan_pemerintah.inaproc");
  // Pengguna yang hanya boleh melihat (tanpa izin impor) langsung diarahkan ke riwayat.
  const aktif = !kelola && tab === "impor" ? "riwayat" : tab;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Impor Pesanan e-Katalog / INAPROC"
        description="Ubah rincian paket e-purchasing Katalog Elektronik v6 menjadi PO logistik (DRAFT). INAPROC tidak menyediakan API untuk SIMRS — unggah berkas ekspor pesanan (CSV/XLSX)."
      />
      <Tabs
        value={aktif}
        onValueChange={setTab}
        items={[
          { value: "impor", label: "Impor berkas", icon: <FileUp />, hidden: !kelola },
          { value: "produk", label: "Pemetaan produk" },
          { value: "penyedia", label: "Pemetaan penyedia" },
          { value: "profil", label: "Profil kolom" },
          { value: "riwayat", label: "Riwayat" },
        ]}
      >
        {kelola && (
          <TabPanel value="impor">
            <ImporTab />
          </TabPanel>
        )}
        <TabPanel value="produk">
          <PetaProdukTab />
        </TabPanel>
        <TabPanel value="penyedia">
          <PetaPenyediaTab />
        </TabPanel>
        <TabPanel value="profil">
          <ProfilTab />
        </TabPanel>
        <TabPanel value="riwayat">
          <RiwayatTab />
        </TabPanel>
      </Tabs>
    </div>
  );
}

// =============================================================================
// Impor berkas
// =============================================================================
function ImporTab() {
  const { can } = useAuth();
  const profil = usePPGet<ProfilInaproc[]>("/inaproc/profil");
  const gudang = useGudangOptions();
  const [profilId, setProfilId] = useState("");
  const [ppn, setPpn] = useState("11");
  const [termasukPpn, setTermasukPpn] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [cek, setCek] = useState<Pratinjau | null>(null);
  const [pilih, setPilih] = useState<string[]>([]);
  const [gudangId, setGudangId] = useState("");
  const [tglKirim, setTglKirim] = useState("");
  const [busy, setBusy] = useState<"" | "periksa" | "proses">("");
  const [hasil, setHasil] = useState<HasilProses | null>(null);
  const [petaProduk, setPetaProduk] = useState<Partial<PetaProduk> & { penyedia?: string } | null>(null);
  const [petaPenyedia, setPetaPenyedia] = useState<string | null>(null);
  const confirm = useConfirm();

  const profilAktif = profilId || String(profil.data?.[0]?.id ?? "");
  const form = (extra: Record<string, string> = {}) => {
    const fd = new FormData();
    fd.append("berkas", file!);
    fd.append("profil_id", profilAktif);
    fd.append("ppn_persen", ppn);
    fd.append("harga_termasuk_ppn", String(termasukPpn));
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
    return fd;
  };

  const periksa = async () => {
    if (!file || !profilAktif) return;
    setBusy("periksa");
    setHasil(null);
    try {
      const r = await api.upload<Pratinjau>(`${BASE}/inaproc/periksa`, form());
      setCek(r);
      setPilih(r.paket.filter((p) => p.status === "SIAP").map((p) => p.no_paket));
    } catch (e) {
      setCek(null);
      toastGagal(e);
    } finally {
      setBusy("");
    }
  };

  const proses = async () => {
    if (!cek || !pilih.length) return;
    if (!gudangId) return toast.error("Pilih gudang tujuan PO");
    const ok = await confirm({ title: `Buat ${pilih.length} PO DRAFT?`, description: "Satu PO per paket. PO masih DRAFT — periksa lalu terbitkan dari menu Pesanan Pembelian.", confirmText: "Buat PO" });
    if (!ok) return;
    setBusy("proses");
    try {
      const r = await api.upload<HasilProses>(`${BASE}/inaproc/proses`, form({ gudang_id: gudangId, paket: JSON.stringify(pilih), ...(tglKirim ? { tanggal_kirim: tglKirim } : {}) }));
      setHasil(r);
      if (r.berhasil) toast.success(`${r.berhasil} PO dibuat`);
      if (r.gagal) toast.error(`${r.gagal} paket gagal — lihat rincian`);
      await periksa();
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy("");
    }
  };

  const siap = cek?.paket.filter((p) => p.status === "SIAP") ?? [];
  const toggle = (no: string) => setPilih((s) => (s.includes(no) ? s.filter((x) => x !== no) : [...s, no]));
  const totalPilih = (cek?.paket ?? []).filter((p) => pilih.includes(p.no_paket)).reduce((s, p) => s + p.perkiraan_po.total, 0);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="1. Unggah berkas pesanan" description="Unduh rincian paket dari aplikasi Katalog Elektronik (Excel/CSV), lalu unggah di sini. Berkas tidak disimpan." />
        {profil.isLoading ? (
          <Spinner />
        ) : profil.error ? (
          <ErrorState message="Gagal memuat profil pemetaan" error={profil.error} onRetry={() => profil.refetch()} />
        ) : (
          <div className="space-y-4">
            <FormGrid cols={3}>
              <Field label="Profil pemetaan kolom" required>
                <Select value={profilAktif} onChange={(e) => { setProfilId(e.target.value); setCek(null); }} options={(profil.data ?? []).map((p) => ({ value: String(p.id), label: p.nama }))} />
              </Field>
              <Field label="Tarif PPN" required hint="Dipakai untuk PO & menghitung DPP">
                <Select value={ppn} onChange={(e) => { setPpn(e.target.value); setCek(null); }} options={["11", "12", "0"].map((v) => ({ value: v, label: `${v}%` }))} />
              </Field>
              <Field label="Harga katalog" hint="Asumsi bawaan: harga tayang e-Katalog sudah termasuk PPN">
                <Checkbox checked={termasukPpn} onChange={(e) => { setTermasukPpn(e.target.checked); setCek(null); }} label="Sudah termasuk PPN" />
              </Field>
            </FormGrid>
            <FileDropzone accept=".csv,.xlsx,.txt" maxSizeMb={5} onFiles={(f) => { setFile(f[0] ?? null); setCek(null); setHasil(null); }} />
            {file && <p className="text-sm text-muted">Berkas: <b className="text-fg">{file.name}</b> ({angka(file.size / 1024, 1)} KB)</p>}
            <div className="flex flex-wrap gap-2">
              <Button icon={<FileSearch />} onClick={periksa} loading={busy === "periksa"} disabled={!file || !profilAktif || busy === "proses"}>Periksa</Button>
              <Button variant="outline" icon={<Download />} onClick={() => downloadFromApi(`${BASE}/inaproc/templat`, { format: "xlsx" }).catch((e) => toastGagal(e))}>Contoh berkas</Button>
            </div>
          </div>
        )}
      </Card>

      {cek && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Baris produk" value={cek.total_baris} hint={`judul di baris ${cek.baris_header} · ${cek.format.toUpperCase()}`} />
            <StatCard label="Terpetakan" value={cek.terpetakan} tone="success" />
            <StatCard label="Belum dipetakan" value={cek.belum_terpetakan} tone="warning" />
            <StatCard label="Bergalat" value={cek.bergalat} tone="danger" />
          </div>
          <Card>
            <CardHeader title="Kolom dikenali" description={`Profil: ${cek.profil.nama}`} />
            <div className="flex flex-wrap gap-2 text-xs">
              {Object.entries(cek.kolom).map(([k, v]) => (
                <Badge key={k} tone={v ? "success" : "neutral"}>{k}: {v ?? "—"}</Badge>
              ))}
            </div>
          </Card>

          <Card>
            <CardHeader title="2. Paket" description="Satu paket = satu PO. Hanya paket berstatus SIAP yang dapat dipilih." />
            <div className="space-y-3">
              {cek.paket.map((p) => (
                <PaketCard key={p.no_paket} p={p} dipilih={pilih.includes(p.no_paket)} onToggle={() => toggle(p.no_paket)} onPetakanPenyedia={(n) => setPetaPenyedia(n)} />
              ))}
            </div>
          </Card>

          <Card>
            <CardHeader title="Baris berkas" description={cek.baris_terpotong ? "Ditampilkan 500 baris (baris bermasalah lebih dulu)." : "Baris bermasalah ditampilkan lebih dulu."} />
            <BarisTable rows={cek.baris} onPetakan={(b) => setPetaProduk({ kode_produk: b.kode_produk, nama_produk: b.nama_produk, penyedia: "" })} />
          </Card>

          <Card>
            <CardHeader title="3. Buat PO" description={`${pilih.length} dari ${siap.length} paket siap dipilih · perkiraan total ${rupiah(totalPilih)}`} />
            {!can("logistik.beli") ? (
              <Alert tone="warning">Membuat PO memerlukan izin pembelian logistik (logistik.beli).</Alert>
            ) : (
              <div className="space-y-3">
                <FormGrid cols={2}>
                  <Field label="Gudang tujuan" required>
                    <Select value={gudangId} onChange={(e) => setGudangId(e.target.value)} placeholder="— Pilih gudang —" options={(gudang.data ?? []).map((g) => ({ value: String(g.value), label: g.label }))} />
                  </Field>
                  <Field label="Jadwal kirim (opsional)">
                    <TanggalInput value={tglKirim} onChange={setTglKirim} />
                  </Field>
                </FormGrid>
                <Button icon={<ShoppingCart />} onClick={proses} loading={busy === "proses"} disabled={!pilih.length || busy === "periksa"}>Buat {pilih.length || ""} PO</Button>
              </div>
            )}
          </Card>
        </>
      )}

      {hasil && (
        <Card>
          <CardHeader title="Hasil proses" description={`${hasil.nama_berkas} · ${hasil.berhasil} berhasil, ${hasil.gagal} gagal`} />
          <ul className="divide-y divide-border text-sm">
            {hasil.hasil.map((h) => (
              <li key={h.no_paket} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="font-mono">{h.no_paket}</span>
                {h.status === "BERHASIL" ? (
                  <Link className="text-primary-600 underline" href={`/logistik/po?id=${h.po_id}`}>{h.no_po} · {rupiah(h.total_po)}</Link>
                ) : (
                  <span className="text-danger">{h.pesan}</span>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <ProdukModal nilai={petaProduk} onClose={(simpan) => { setPetaProduk(null); if (simpan && file) void periksa(); }} />
      <PenyediaModal nilai={petaPenyedia === null ? null : { penyedia_nama: petaPenyedia }} onClose={(simpan) => { setPetaPenyedia(null); if (simpan && file) void periksa(); }} />
    </div>
  );
}

function PaketCard({ p, dipilih, onToggle, onPetakanPenyedia }: { p: PaketPratinjau; dipilih: boolean; onToggle: () => void; onPetakanPenyedia: (nama: string) => void }) {
  const { can } = useAuth();
  const s = STATUS_PAKET[p.status];
  return (
    <div className="rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {p.status === "SIAP" ? (
            <Checkbox checked={dipilih} onChange={onToggle} label={<span className="font-mono font-semibold">{p.no_paket}</span>} />
          ) : (
            <p className="font-mono font-semibold">{p.no_paket}</p>
          )}
          <p className="text-sm text-muted [overflow-wrap:anywhere]">
            {p.penyedia ?? "-"} {p.pemasok ? <>→ <b className="text-fg">{p.pemasok.nama}</b></> : null} · {p.tanggal ? tanggal(p.tanggal) : "tanpa tanggal"} · {p.jumlah_baris} baris
          </p>
        </div>
        <div className="text-right text-sm">
          <Badge tone={s.tone}>{s.label}</Badge>
          <p className="mt-1">Katalog {rupiah(p.total_katalog)}{p.ongkir > 0 ? ` + ongkir ${rupiah(p.ongkir)}` : ""}</p>
          <p className="text-muted">PO ≈ {rupiah(p.perkiraan_po.total)} (DPP {rupiah(p.perkiraan_po.subtotal)} + PPN {rupiah(p.perkiraan_po.ppn)})</p>
        </div>
      </div>
      {p.galat.length > 0 && (
        <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-danger">
          {p.galat.map((g, i) => (
            <li key={i}>{g}</li>
          ))}
        </ul>
      )}
      {p.sudah?.po_id && (
        <Link className="mt-1 inline-block text-sm text-primary-600 underline" href={`/logistik/po?id=${p.sudah.po_id}`}>Lihat {p.sudah.no_po}</Link>
      )}
      {p.penyedia && !p.pemasok && can("pengadaan_pemerintah.inaproc") && (
        <Button className="mt-2" size="sm" variant="outline" icon={<Link2 />} onClick={() => onPetakanPenyedia(p.penyedia!)}>Petakan penyedia</Button>
      )}
      {p.items.length > 0 && (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm">
            <thead className="text-left text-xs text-muted">
              <tr><th className="py-1">Barang SIMRS</th><th className="py-1 text-right">Jumlah</th><th className="py-1 text-right">Harga (DPP)</th><th className="py-1 text-right">Subtotal</th></tr>
            </thead>
            <tbody>
              {p.items.map((i) => (
                <tr key={i.barang_id} className="border-t border-border">
                  <td className="py-1">{i.nama} <span className="text-xs text-subtle">({i.kode})</span></td>
                  <td className="py-1 text-right tabular-nums">{angka(i.qty, 2)} {i.satuan}</td>
                  <td className="py-1 text-right tabular-nums">{rupiah(i.harga)}</td>
                  <td className="py-1 text-right tabular-nums">{rupiah(i.qty * i.harga)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function BarisTable({ rows, onPetakan }: { rows: BarisPratinjau[]; onPetakan: (b: BarisPratinjau) => void }) {
  const { can } = useAuth();
  const columns: Column<BarisPratinjau>[] = [
    { key: "baris", header: "Baris", cell: (b) => b.baris, className: "w-14" },
    { key: "paket", header: "Paket", cell: (b) => <span className="font-mono text-xs">{b.no_paket}</span>, hideOnMobile: true },
    {
      key: "produk",
      header: "Produk katalog",
      cell: (b) => (
        <div className="min-w-0">
          <p className="font-mono text-xs">{b.kode_produk || "-"}</p>
          <p className="text-sm [overflow-wrap:anywhere]">{b.nama_produk ?? "-"}</p>
        </div>
      ),
    },
    { key: "qty", header: "Qty × harga", cell: (b) => (b.qty !== null && b.harga_satuan !== null ? `${angka(b.qty, 2)} ${b.satuan ?? ""} × ${rupiah(b.harga_satuan)}` : "-"), hideOnMobile: true },
    {
      key: "barang",
      header: "Barang SIMRS",
      cell: (b) => (b.barang ? <span>{b.barang.nama} <span className="text-xs text-subtle">×{angka(b.barang.faktor, 4)} → {angka(b.qty_barang, 2)} {b.barang.satuan}</span></span> : "—"),
    },
    {
      key: "status",
      header: "Status",
      cell: (b) => (
        <div className="space-y-1">
          <StatusBadge status={b.status} map={STATUS_BARIS} />
          {b.galat.map((g, i) => <p key={i} className="text-xs text-danger">{g}</p>)}
          {b.peringatan.map((g, i) => <p key={`p${i}`} className="text-xs text-warning">{g}</p>)}
          {b.status === "BELUM_TERPETAKAN" && can("pengadaan_pemerintah.inaproc") && (
            <Button size="xs" variant="outline" icon={<Link2 />} onClick={() => onPetakan(b)}>Petakan</Button>
          )}
        </div>
      ),
    },
  ];
  return <DataTable columns={columns} rows={rows} rowKey={(b) => b.baris} empty={<EmptyState title="Tidak ada baris" />} />;
}

// =============================================================================
// Pemetaan produk
// =============================================================================
function PetaProdukTab() {
  const { can } = useAuth();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const list = usePPList<PetaProduk>("/inaproc/peta-produk", { q, page });
  const act = usePPAction();
  const confirm = useConfirm();
  const [edit, setEdit] = useState<(Partial<PetaProduk> & { penyedia?: string }) | null>(null);
  const kelola = can("pengadaan_pemerintah.inaproc");
  const hapus = async (r: PetaProduk) => {
    if (!(await confirm({ title: `Hapus pemetaan ${r.kode_produk}?`, tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await act.mutateAsync({ method: "delete", path: `/inaproc/peta-produk/${r.id}` });
      toast.success("Pemetaan dihapus");
    } catch (e) {
      toastGagal(e);
    }
  };
  const columns: Column<PetaProduk>[] = [
    { key: "kode", header: "ID produk katalog", cell: (r) => <span className="font-mono text-xs">{r.kode_produk}</span> },
    { key: "penyedia", header: "Penyedia", cell: (r) => r.penyedia_kunci || <span className="text-subtle">semua penyedia</span>, hideOnMobile: true },
    { key: "nama", header: "Nama produk", cell: (r) => r.nama_produk ?? "-", hideOnMobile: true },
    { key: "barang", header: "Barang SIMRS", cell: (r) => <span>{r.barang_nama} <span className="text-xs text-subtle">({r.barang_kode})</span></span> },
    { key: "faktor", header: "Faktor", cell: (r) => `×${angka(r.faktor, 4)} ${r.barang_satuan}`, align: "right" },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (r) =>
        kelola ? (
          <div className="flex justify-end gap-1">
            <Button size="icon-sm" variant="ghost" aria-label="Ubah" icon={<Pencil />} onClick={() => setEdit({ ...r, penyedia: r.penyedia_kunci })} />
            <Button size="icon-sm" variant="danger-ghost" aria-label="Hapus" icon={<Trash2 />} onClick={() => hapus(r)} />
          </div>
        ) : null,
    },
  ];
  return (
    <Card>
      <CardHeader
        title="Produk katalog → barang SIMRS"
        description="Faktor = isi satuan katalog dalam satuan barang SIMRS (mis. 1 box = 10 pcs → faktor 10). Penyedia kosong = berlaku untuk semua penyedia."
        actions={kelola ? <Button size="sm" icon={<Plus />} onClick={() => setEdit({ faktor: 1, penyedia: "" })}>Tambah</Button> : null}
      />
      <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Cari kode/nama produk, barang, penyedia..." className="mb-3" />
      <DataTable columns={columns} rows={list.data?.data} rowKey={(r) => r.id} loading={list.isLoading} error={list.error ? (list.error as Error).message : null} onRetry={() => list.refetch()} empty={<EmptyState title="Belum ada pemetaan produk" />} />
      <Pagination meta={list.data?.meta} onPageChange={setPage} className="mt-3" />
      <ProdukModal nilai={edit} onClose={() => setEdit(null)} />
    </Card>
  );
}

function ProdukModal({ nilai, onClose }: { nilai: (Partial<PetaProduk> & { penyedia?: string }) | null; onClose: (disimpan: boolean) => void }) {
  return (
    <Modal open={nilai !== null} onOpenChange={(o) => !o && onClose(false)} title={nilai?.id ? "Ubah pemetaan produk" : "Petakan produk katalog"}>
      {nilai && <ProdukForm key={nilai.id ?? `baru-${nilai.kode_produk ?? ""}`} awal={nilai} onDone={onClose} />}
    </Modal>
  );
}

function ProdukForm({ awal, onDone }: { awal: Partial<PetaProduk> & { penyedia?: string }; onDone: (disimpan: boolean) => void }) {
  const act = usePPAction();
  const [f, setF] = useState({ kode_produk: awal.kode_produk ?? "", penyedia: awal.penyedia ?? "", barang_id: awal.barang_id ?? null as number | null, faktor: (awal.faktor ?? 1) as number | "", nama_produk: awal.nama_produk ?? "", catatan: awal.catatan ?? "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!f.kode_produk.trim()) e.kode_produk = "Wajib diisi";
    if (!f.barang_id) e.barang_id = "Pilih barang";
    if (f.faktor === "" || Number.isNaN(f.faktor) || Number(f.faktor) <= 0) e.faktor = "Faktor harus > 0";
    setErr(e);
    if (Object.keys(e).length) return;
    const body = { ...f, kode_produk: f.kode_produk.trim(), penyedia: f.penyedia.trim() || null, nama_produk: f.nama_produk || null, catatan: f.catatan || null };
    try {
      await act.mutateAsync(awal.id ? { method: "patch", path: `/inaproc/peta-produk/${awal.id}`, body } : { path: "/inaproc/peta-produk", body });
      toast.success("Pemetaan produk disimpan");
      onDone(true);
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <div className="space-y-3">
      <FormGrid cols={2}>
        <Field label="ID / kode produk katalog" required error={err.kode_produk}>
          <Input value={f.kode_produk} maxLength={80} onChange={(e) => setF({ ...f, kode_produk: e.target.value })} />
        </Field>
        <Field label="Penyedia (opsional)" hint="Kosong = semua penyedia" error={err.penyedia}>
          <Input value={f.penyedia} maxLength={200} onChange={(e) => setF({ ...f, penyedia: e.target.value })} />
        </Field>
      </FormGrid>
      <Field label="Barang SIMRS" required error={err.barang_id}>
        <Combobox<number> endpoint="/master/barang/options" value={f.barang_id} initialLabel={awal.barang_nama} onChange={(v) => setF({ ...f, barang_id: v })} placeholder="Cari barang..." />
      </Field>
      <FormGrid cols={2}>
        <Field label="Faktor konversi" required hint="Qty katalog × faktor = qty barang" error={err.faktor}>
          <AngkaInput value={f.faktor} onChange={(v) => setF({ ...f, faktor: v })} />
        </Field>
        <Field label="Nama produk katalog" error={err.nama_produk}>
          <Input value={f.nama_produk} maxLength={255} onChange={(e) => setF({ ...f, nama_produk: e.target.value })} />
        </Field>
      </FormGrid>
      <Field label="Catatan" error={err.catatan}>
        <Input value={f.catatan} maxLength={255} onChange={(e) => setF({ ...f, catatan: e.target.value })} />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => onDone(false)}>Batal</Button>
        <Button onClick={simpan} loading={act.isPending}>Simpan</Button>
      </div>
    </div>
  );
}

// =============================================================================
// Pemetaan penyedia
// =============================================================================
function PetaPenyediaTab() {
  const { can } = useAuth();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const list = usePPList<PetaPenyedia>("/inaproc/peta-penyedia", { q, page });
  const act = usePPAction();
  const confirm = useConfirm();
  const [edit, setEdit] = useState<Partial<PetaPenyedia> | null>(null);
  const kelola = can("pengadaan_pemerintah.inaproc");
  const hapus = async (r: PetaPenyedia) => {
    if (!(await confirm({ title: `Hapus pemetaan ${r.penyedia_nama}?`, tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await act.mutateAsync({ method: "delete", path: `/inaproc/peta-penyedia/${r.id}` });
      toast.success("Pemetaan dihapus");
    } catch (e) {
      toastGagal(e);
    }
  };
  const columns: Column<PetaPenyedia>[] = [
    { key: "penyedia", header: "Penyedia katalog", cell: (r) => r.penyedia_nama },
    { key: "pemasok", header: "Pemasok SIMRS", cell: (r) => <span>{r.pemasok_nama} <span className="text-xs text-subtle">({r.pemasok_kode})</span></span> },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (r) =>
        kelola ? (
          <div className="flex justify-end gap-1">
            <Button size="icon-sm" variant="ghost" aria-label="Ubah" icon={<Pencil />} onClick={() => setEdit(r)} />
            <Button size="icon-sm" variant="danger-ghost" aria-label="Hapus" icon={<Trash2 />} onClick={() => hapus(r)} />
          </div>
        ) : null,
    },
  ];
  return (
    <Card>
      <CardHeader
        title="Penyedia katalog → pemasok SIMRS"
        description="Nama penyedia dicocokkan tanpa memperhatikan huruf besar, spasi, dan tanda baca."
        actions={kelola ? <Button size="sm" icon={<Plus />} onClick={() => setEdit({})}>Tambah</Button> : null}
      />
      <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Cari penyedia / pemasok..." className="mb-3" />
      <DataTable columns={columns} rows={list.data?.data} rowKey={(r) => r.id} loading={list.isLoading} error={list.error ? (list.error as Error).message : null} onRetry={() => list.refetch()} empty={<EmptyState title="Belum ada pemetaan penyedia" />} />
      <Pagination meta={list.data?.meta} onPageChange={setPage} className="mt-3" />
      <PenyediaModal nilai={edit} onClose={() => setEdit(null)} />
    </Card>
  );
}

function PenyediaModal({ nilai, onClose }: { nilai: Partial<PetaPenyedia> | null; onClose: (disimpan: boolean) => void }) {
  return (
    <Modal open={nilai !== null} onOpenChange={(o) => !o && onClose(false)} title={nilai?.id ? "Ubah pemetaan penyedia" : "Petakan penyedia katalog"}>
      {nilai && <PenyediaForm key={nilai.id ?? `baru-${nilai.penyedia_nama ?? ""}`} awal={nilai} onDone={onClose} />}
    </Modal>
  );
}

function PenyediaForm({ awal, onDone }: { awal: Partial<PetaPenyedia>; onDone: (disimpan: boolean) => void }) {
  const act = usePPAction();
  const [nama, setNama] = useState(awal.penyedia_nama ?? "");
  const [pemasok, setPemasok] = useState<number | null>(awal.pemasok_id ?? null);
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!nama.trim()) e.penyedia_nama = "Wajib diisi";
    if (!pemasok) e.pemasok_id = "Pilih pemasok";
    setErr(e);
    if (Object.keys(e).length) return;
    const body = { penyedia_nama: nama.trim(), pemasok_id: pemasok };
    try {
      await act.mutateAsync(awal.id ? { method: "patch", path: `/inaproc/peta-penyedia/${awal.id}`, body } : { path: "/inaproc/peta-penyedia", body });
      toast.success("Pemetaan penyedia disimpan");
      onDone(true);
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <div className="space-y-3">
      <Field label="Nama penyedia (sesuai e-Katalog)" required error={err.penyedia_nama}>
        <Input value={nama} maxLength={200} onChange={(e) => setNama(e.target.value)} />
      </Field>
      <Field label="Pemasok SIMRS" required error={err.pemasok_id} hint="Belum ada? Tambahkan dulu di Logistik → Pemasok & Barang Umum.">
        <Combobox<number> endpoint="/logistik/pemasok/options" value={pemasok} initialLabel={awal.pemasok_nama} onChange={(v) => setPemasok(v)} placeholder="Pilih pemasok" />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => onDone(false)}>Batal</Button>
        <Button onClick={simpan} loading={act.isPending}>Simpan</Button>
      </div>
    </div>
  );
}

// =============================================================================
// Profil kolom
// =============================================================================
function ProfilTab() {
  const { can } = useAuth();
  const profil = usePPGet<ProfilInaproc[]>("/inaproc/profil");
  const kolom = usePPGet<KolomInaproc[]>("/inaproc/kolom");
  const act = usePPAction();
  const confirm = useConfirm();
  const [edit, setEdit] = useState<Partial<ProfilInaproc> | null>(null);
  const kelola = can("pengadaan_pemerintah.inaproc");
  if (profil.isLoading || kolom.isLoading) return <Spinner />;
  if (profil.error || kolom.error) return <ErrorState message="Gagal memuat profil" error={profil.error ?? kolom.error} onRetry={() => { profil.refetch(); kolom.refetch(); }} />;
  const hapus = async (p: ProfilInaproc) => {
    if (!(await confirm({ title: `Hapus profil ${p.nama}?`, tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await act.mutateAsync({ method: "delete", path: `/inaproc/profil/${p.id}` });
      toast.success("Profil dihapus");
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <div className="space-y-3">
      <Alert tone="info" title="Asumsi format">
        Format ekspor pesanan e-Katalog v6 tidak dipublikasikan LKPP. Profil menyimpan nama-nama judul kolom yang dicari pada berkas (tidak peka huruf besar, spasi, maupun tanda baca). Bila
        berkas dari aplikasi Katalog berbeda, ubah/tambah profil.
      </Alert>
      {kelola && (
        <div className="flex justify-end">
          <Button size="sm" icon={<Plus />} onClick={() => setEdit({ kolom: profil.data?.[0]?.kolom ?? {} })}>Profil baru</Button>
        </div>
      )}
      {(profil.data ?? []).map((p) => (
        <Card key={p.id}>
          <CardHeader
            title={<span>{p.nama} {p.bawaan && <Badge tone="info">bawaan</Badge>}</span>}
            description={p.catatan ?? undefined}
            actions={
              kelola ? (
                <div className="flex gap-1">
                  <Button size="sm" variant="outline" icon={<Pencil />} onClick={() => setEdit(p)}>Ubah</Button>
                  {!p.bawaan && <Button size="sm" variant="danger-ghost" icon={<Trash2 />} onClick={() => hapus(p)}>Hapus</Button>}
                </div>
              ) : null
            }
          />
          <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
            {(kolom.data ?? []).map((k) => (
              <div key={k.key} className="min-w-0">
                <dt className="text-xs font-semibold text-muted">{k.label}{k.wajib ? " *" : ""}</dt>
                <dd className="[overflow-wrap:anywhere]">{(p.kolom[k.key] ?? []).join(" · ") || <span className="text-subtle">—</span>}</dd>
              </div>
            ))}
          </dl>
        </Card>
      ))}
      <Modal open={edit !== null} onOpenChange={(o) => !o && setEdit(null)} title={edit?.id ? "Ubah profil pemetaan" : "Profil pemetaan baru"} size="lg">
        {edit && <ProfilForm key={edit.id ?? "baru"} awal={edit} kolom={kolom.data ?? []} onDone={() => setEdit(null)} />}
      </Modal>
    </div>
  );
}

function ProfilForm({ awal, kolom, onDone }: { awal: Partial<ProfilInaproc>; kolom: KolomInaproc[]; onDone: () => void }) {
  const act = usePPAction();
  const [nama, setNama] = useState(awal.id ? (awal.nama ?? "") : "");
  const [catatan, setCatatan] = useState(awal.catatan ?? "");
  const [teks, setTeks] = useState<Record<string, string>>(() => Object.fromEntries(kolom.map((k) => [k.key, (awal.kolom?.[k.key] ?? []).join("\n")])));
  const [err, setErr] = useState<Record<string, string>>({});
  const daftar = useMemo(
    () => Object.fromEntries(kolom.map((k) => [k.key, [...new Set((teks[k.key] ?? "").split(/[\n;]/).map((s) => s.trim()).filter(Boolean))]])),
    [kolom, teks],
  );
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!nama.trim()) e.nama = "Wajib diisi";
    for (const k of kolom) {
      if (k.wajib && !daftar[k.key].length) e[`kolom.${k.key}`] = "Minimal satu nama kolom";
      if (daftar[k.key].length > 15) e[`kolom.${k.key}`] = "Maksimal 15 nama";
    }
    setErr(e);
    if (Object.keys(e).length) return;
    const body = { nama: nama.trim(), catatan: catatan || null, kolom: daftar };
    try {
      await act.mutateAsync(awal.id ? { method: "patch", path: `/inaproc/profil/${awal.id}`, body } : { path: "/inaproc/profil", body });
      toast.success("Profil disimpan");
      onDone();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <div className="space-y-3">
      <FormGrid cols={2}>
        <Field label="Nama profil" required error={err.nama}>
          <Input value={nama} maxLength={80} onChange={(e) => setNama(e.target.value)} />
        </Field>
        <Field label="Catatan" error={err.catatan}>
          <Input value={catatan} maxLength={255} onChange={(e) => setCatatan(e.target.value)} />
        </Field>
      </FormGrid>
      <p className="text-xs text-muted">Satu nama judul kolom per baris (atau pisahkan dengan titik koma). Kolom bertanda * wajib.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {kolom.map((k) => (
          <Field key={k.key} label={`${k.label}${k.wajib ? " *" : ""}`} error={err[`kolom.${k.key}`]}>
            <Textarea rows={3} value={teks[k.key] ?? ""} onChange={(e) => setTeks({ ...teks, [k.key]: e.target.value })} />
          </Field>
        ))}
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>Batal</Button>
        <Button onClick={simpan} loading={act.isPending}>Simpan</Button>
      </div>
    </div>
  );
}

// =============================================================================
// Riwayat
// =============================================================================
function RiwayatTab() {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const list = usePPList<RiwayatPaket>("/inaproc/riwayat", { q, page });
  const columns: Column<RiwayatPaket>[] = [
    { key: "paket", header: "No. paket", cell: (r) => <span className="font-mono text-xs">{r.no_paket}</span> },
    { key: "penyedia", header: "Penyedia → pemasok", cell: (r) => <span className="[overflow-wrap:anywhere]">{r.penyedia_nama ?? "-"} → {r.pemasok_nama}</span>, hideOnMobile: true },
    { key: "katalog", header: "Nilai katalog", cell: (r) => `${rupiah(r.total_katalog)}${Number(r.ongkir) > 0 ? ` + ongkir ${rupiah(r.ongkir)}` : ""}`, align: "right", hideOnMobile: true },
    { key: "po", header: "PO", cell: (r) => <Link className="text-primary-600 underline" href={`/logistik/po?id=${r.po_id}`}>{r.no_po}</Link> },
    { key: "status", header: "Status PO", cell: (r) => <Badge tone={r.po_status === "BATAL" ? "danger" : r.po_status === "DRAFT" ? "warning" : "success"}>{r.po_status}</Badge> },
    { key: "waktu", header: "Diimpor", cell: (r) => <span className="text-xs">{tanggalJam(r.created_at)}<br />{r.diimpor_oleh ?? ""}</span>, hideOnMobile: true },
  ];
  return (
    <Card>
      <CardHeader title="Paket yang sudah menjadi PO" description="Paket ber-PO aktif tidak dapat diimpor lagi. Bila PO dibatalkan, paket boleh diimpor ulang." />
      <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Cari no. paket, penyedia, no. PO..." className="mb-3" />
      <DataTable columns={columns} rows={list.data?.data} rowKey={(r) => r.id} loading={list.isLoading} error={list.error ? (list.error as Error).message : null} onRetry={() => list.refetch()} empty={<EmptyState title="Belum ada paket yang diimpor" />} />
      <Pagination meta={list.data?.meta} onPageChange={setPage} className="mt-3" />
    </Card>
  );
}
