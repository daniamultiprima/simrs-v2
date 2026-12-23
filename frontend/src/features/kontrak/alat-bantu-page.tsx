"use client";

/**
 * KLAIM ALAT BANTU KESEHATAN JKN (non-INA-CBG) — Permenkes 3/2023 Ps. 47.
 *
 * Tab Klaim : catat pemberian (resep spesialis, plafon per kelas hak, cek frekuensi riwayat pasien),
 *             tagihan TERPISAH dari paket INA-CBG (kasir memungut selisih), serahkan / tolak / batal,
 *             tahap klaim mengikuti invoice kolektif ke penjamin klaim alat bantu; ekspor daftar klaim.
 * Tab Master: jenis alat, plafon per kelas, frekuensi, syarat resep; penjamin tujuan klaim.
 */
import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Accessibility, Ban, CheckCircle2, FileSpreadsheet, Pencil, Plus, Receipt, Settings2, XCircle } from "lucide-react";
import { api, errorMessage, type ApiMeta } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggalSingkat, toInputDate } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { useDebounce } from "@/hooks/use-debounce";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { AngkaInput, UangInput } from "@/components/ui/standar-input";
import { Modal } from "@/components/ui/modal";
import { Tabs } from "@/components/ui/tabs";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { KunjunganPicker, type KunjunganTerpilih } from "./kunjungan-picker";
import { KATEGORI_ALAT, TAHAP_KLAIM, usePenjaminanMutation, useJenisAlat, useKlaimAlatList, usePengaturanAlat, type JenisAlat, type KlaimAlat } from "./penjaminan-api";

export function AlatBantuPage() {
  const { can } = useAuth();
  const [s, set] = useUrlState({ tab: "klaim", q: "", status: "", jenis_id: "", dari: "", sampai: "", page: "1" });
  const kelolaAlat = can("penjaminan.alat_bantu");
  return (
    <>
      <PageHeader title="Klaim Alat Bantu JKN" description="Kacamata, alat bantu dengar, protesa, korset, collar neck, kruk — dibayar di luar paket INA-CBG sampai plafon kelas (Permenkes 3/2023 Ps. 47)." />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => set({ tab })}
        items={[{ value: "klaim", label: "Klaim", icon: <Accessibility className="size-4" /> }, { value: "master", label: "Master & pengaturan", icon: <Settings2 className="size-4" /> }]}
        className="mb-4"
      />
      {s.tab === "klaim" ? <TabKlaim s={s} set={set} boleh={kelolaAlat} /> : <TabMaster boleh={kelolaAlat} />}
    </>
  );
}

type Filter = { q: string; status: string; jenis_id: string; dari: string; sampai: string; page: string };

function TabKlaim({ s, set, boleh }: { s: Filter; set: (p: Partial<Filter>) => void; boleh: boolean }) {
  const confirm = useConfirm();
  const mut = usePenjaminanMutation();
  const params = { q: s.q || undefined, status: s.status || undefined, jenis_id: s.jenis_id || undefined, dari: s.dari || undefined, sampai: s.sampai || undefined, page: Number(s.page) };
  const { data, isLoading, error, refetch } = useKlaimAlatList(params);
  const jenis = useJenisAlat(true);
  const [baru, setBaru] = useState(false);
  const [serah, setSerah] = useState<KlaimAlat | null>(null);
  const [mengekspor, setMengekspor] = useState(false);
  const meta = data?.meta as (ApiMeta & { total_klaim?: number; total_selisih?: number }) | undefined;

  const aksiAlasan = async (r: KlaimAlat, jenisAksi: "tolak" | "batal") => {
    const hasil = await confirm({
      title: jenisAksi === "tolak" ? `Tandai klaim ${r.no_klaim} ditolak BPJS?` : `Batalkan klaim ${r.no_klaim}?`,
      description: jenisAksi === "tolak" ? "Piutang tagihan alat bantu tetap ada — tindak lanjuti (tagih pasien / hapus buku) di Akuntansi → Piutang." : "Tagihan alat bantu ikut dibatalkan (jurnal dibalik bila sudah difinalkan). Tagihan FINAL harus dibuka kembali di kasir lebih dulu.",
      tone: "danger",
      reason: true,
      reasonMinLength: 5,
      reasonLabel: "Alasan",
      confirmText: jenisAksi === "tolak" ? "Tandai ditolak" : "Batalkan",
    });
    if (!hasil || typeof hasil !== "object") return;
    try {
      await mut.mutateAsync({ method: "post", path: `/kontrak/penjaminan/alat-bantu/${r.id}/${jenisAksi}`, body: { alasan: hasil.reason } });
      toast.success(jenisAksi === "tolak" ? "Klaim ditandai ditolak" : "Klaim dibatalkan");
    } catch (e) {
      toastGagal(e);
    }
  };

  const ekspor = async () => {
    setMengekspor(true);
    try {
      const rows: KlaimAlat[] = [];
      for (let page = 1; page <= 50; page++) {
        const r = await api.list<KlaimAlat>("/kontrak/penjaminan/alat-bantu", { ...params, page, limit: 100 });
        rows.push(...r.data);
        if (page >= (r.meta?.totalPages ?? 1)) break;
      }
      await exportExcel({
        filename: `klaim-alat-bantu-${toInputDate()}`,
        sheets: [{
          name: "Klaim Alat Bantu",
          title: "Daftar Klaim Alat Bantu Kesehatan JKN (non-INA-CBG)",
          subtitle: "Permenkes 3/2023 Ps. 47",
          columns: [
            { header: "No. klaim", key: "no_klaim" },
            { header: "Tgl resep", key: "tanggal_resep", format: "date" },
            { header: "Tgl serah", key: "tanggal_serah", format: "date" },
            { header: "No. SEP", key: "no_sep" },
            { header: "No. kartu", key: "no_kartu" },
            { header: "No. RM", key: "no_rm" },
            { header: "Pasien", key: "pasien_nama", width: 26 },
            { header: "Alat", key: "jenis_nama", width: 24 },
            { header: "Kelas", key: "kelas_hak" },
            { header: "Dokter peresep", key: "dokter_nama", width: 24 },
            { header: "Harga", key: "harga", format: "rupiah" },
            { header: "Plafon", key: "plafon", format: "rupiah" },
            { header: "Nilai klaim", key: "nilai_klaim", format: "rupiah" },
            { header: "Selisih pasien", key: "selisih_pasien", format: "rupiah" },
            { header: "Tahap", key: "tahap" },
            { header: "Invoice", key: "no_invoice" },
          ],
          rows: rows.map((r) => ({ ...r, tahap: TAHAP_KLAIM[r.tahap_klaim]?.label ?? r.tahap_klaim })),
        }],
      });
    } catch (e) {
      toastGagal(e);
    } finally {
      setMengekspor(false);
    }
  };

  return (
    <>
      <div className="mb-4 flex flex-wrap justify-end gap-2">
        <Button variant="outline" icon={<FileSpreadsheet />} loading={mengekspor} onClick={ekspor}>Export Excel</Button>
        {boleh && <Button icon={<Plus />} onClick={() => setBaru(true)}>Catat pemberian</Button>}
      </div>
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="Jumlah klaim" value={meta?.total ?? "-"} icon={<Accessibility />} />
        <StatCard label="Nilai klaim (non-batal)" value={rupiah(meta?.total_klaim ?? 0)} tone="success" />
        <StatCard label="Selisih dibayar pasien" value={rupiah(meta?.total_selisih ?? 0)} tone="warning" />
      </div>
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="Cari no. klaim, RM, nama, SEP, registrasi" />
          <Select value={s.jenis_id} onChange={(e) => set({ jenis_id: e.target.value, page: "1" })} className="w-48" placeholder="Semua alat" options={(jenis.data ?? []).map((j) => ({ value: String(j.id), label: j.nama }))} />
          <Select value={s.status} onChange={(e) => set({ status: e.target.value, page: "1" })} className="w-40" placeholder="Semua status" options={[{ value: "TERCATAT", label: "Tercatat" }, { value: "DISERAHKAN", label: "Diserahkan" }, { value: "DITOLAK", label: "Ditolak" }, { value: "BATAL", label: "Batal" }]} />
          <div className="flex items-center gap-2">
            <Input type="date" value={s.dari} onChange={(e) => set({ dari: e.target.value, page: "1" })} className="w-40" aria-label="Dari" />
            <span className="text-subtle">–</span>
            <Input type="date" value={s.sampai} min={s.dari || undefined} onChange={(e) => set({ sampai: e.target.value, page: "1" })} className="w-40" aria-label="Sampai" />
          </div>
        </div>
        <DataTable
          rows={data?.data}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          rowKey={(r) => r.id}
          empty={<EmptyState icon={<Accessibility />} title="Belum ada klaim alat bantu" />}
          columns={[
            { key: "no", header: "Klaim", cell: (r) => (<div><p className="font-semibold">{r.no_klaim}</p><p className="text-xs text-muted">{r.jenis_nama} · kelas {r.kelas_hak} · {tanggalSingkat(r.tanggal_resep)}</p></div>) },
            { key: "pasien", header: "Pasien", cell: (r) => (<div><p>{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm}{r.no_sep ? ` · SEP ${r.no_sep}` : ""}</p></div>) },
            { key: "nilai", header: "Harga / klaim / selisih", align: "right", hideOnMobile: true, className: "tabular", cell: (r) => (<div className="text-xs"><p>{rupiah(r.harga)}</p><p className="text-success">{rupiah(r.nilai_klaim)}</p><p className="text-warning">{rupiah(r.selisih_pasien)}</p></div>) },
            {
              key: "status",
              header: "Status",
              cell: (r) => (
                <div className="space-y-1">
                  <Badge tone={r.status === "DISERAHKAN" ? "success" : r.status === "TERCATAT" ? "info" : r.status === "DITOLAK" ? "danger" : "neutral"}>{r.status === "TERCATAT" ? "Tercatat" : r.status === "DISERAHKAN" ? `Diserahkan ${tanggalSingkat(r.tanggal_serah)}` : r.status === "DITOLAK" ? "Ditolak" : "Batal"}</Badge>
                  <p><Badge tone={TAHAP_KLAIM[r.tahap_klaim]?.tone ?? "neutral"}>{TAHAP_KLAIM[r.tahap_klaim]?.label ?? r.tahap_klaim}</Badge></p>
                  {r.no_invoice && <p className="text-xs text-muted">{r.no_invoice}</p>}
                </div>
              ),
            },
            {
              key: "aksi",
              header: "",
              align: "right",
              cell: (r) => (
                <div className="flex flex-wrap justify-end gap-1">
                  {r.tagihan_id && r.status !== "BATAL" && (
                    <Link href={`/kasir?tagihan=${r.tagihan_id}`}><Button size="icon-sm" variant="ghost" aria-label="Buka tagihan di kasir"><Receipt /></Button></Link>
                  )}
                  {boleh && r.status === "TERCATAT" && <Button size="sm" variant="outline" icon={<CheckCircle2 />} onClick={() => setSerah(r)}>Serahkan</Button>}
                  {boleh && r.status === "DISERAHKAN" && <Button size="icon-sm" variant="danger-ghost" aria-label="Tandai ditolak BPJS" onClick={() => aksiAlasan(r, "tolak")}><XCircle /></Button>}
                  {boleh && ["TERCATAT", "DISERAHKAN"].includes(r.status) && <Button size="icon-sm" variant="danger-ghost" aria-label="Batalkan" onClick={() => aksiAlasan(r, "batal")}><Ban /></Button>}
                </div>
              ),
            },
          ]}
        />
        <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
      </Card>
      {baru && <KlaimForm onClose={() => setBaru(false)} />}
      {serah && <SerahDialog klaim={serah} onClose={() => setSerah(null)} />}
    </>
  );
}

function SerahDialog({ klaim, onClose }: { klaim: KlaimAlat; onClose: () => void }) {
  const mut = usePenjaminanMutation();
  const [tgl, setTgl] = useState(toInputDate());
  const simpan = async () => {
    try {
      await mut.mutateAsync({ method: "post", path: `/kontrak/penjaminan/alat-bantu/${klaim.id}/serahkan`, body: { tanggal_serah: tgl } });
      toast.success("Alat ditandai diserahkan");
      onClose();
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="sm" title={`Serahkan ${klaim.jenis_nama}`} description={`${klaim.pasien_nama} · ${klaim.no_klaim}`} footer={<div className="flex w-full justify-end gap-2"><Button variant="ghost" onClick={onClose}>Batal</Button><Button loading={mut.isPending} onClick={simpan}>Simpan</Button></div>}>
      <Field label="Tanggal diserahkan" required hint="Menjadi acuan frekuensi pemberian berikutnya.">
        <Input type="date" value={tgl} min={klaim.tanggal_resep.slice(0, 10)} max={toInputDate()} onChange={(e) => setTgl(e.target.value)} />
      </Field>
    </Modal>
  );
}

type Pratinjau = { kelas_hak: string | null; plafon: number | null; nilai_klaim: number | null; selisih_pasien: number | null; frekuensi: { boleh: boolean; boleh_mulai: string | null; frekuensi_bulan: number; terakhir: { no_klaim: string; tanggal: string } | null } };

function KlaimForm({ onClose }: { onClose: () => void }) {
  const mut = usePenjaminanMutation();
  const jenis = useJenisAlat();
  const peng = usePengaturanAlat();
  const [k, setK] = useState<KunjunganTerpilih | null>(null);
  const [f, setF] = useState<{ jenis_id: string; kelas_hak: string; dokter_peresep_id: number | null; tanggal_resep: string; spesifikasi: string; harga: number | "" }>({ jenis_id: "", kelas_hak: "", dokter_peresep_id: null, tanggal_resep: toInputDate(), spesifikasi: "", harga: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const j: JenisAlat | undefined = jenis.data?.find((x) => String(x.id) === f.jenis_id);
  const harga = useDebounce(f.harga, 300);
  const pv = useQuery({
    queryKey: ["penjaminan", "alat", "pratinjau", k?.id, f.jenis_id, f.kelas_hak, harga, f.tanggal_resep],
    queryFn: ({ signal }) => api.get<Pratinjau>("/kontrak/penjaminan/alat-bantu/pratinjau", { kunjungan_id: k!.id, jenis_id: f.jenis_id, kelas_hak: f.kelas_hak || undefined, harga: harga === "" ? undefined : harga, tanggal_resep: f.tanggal_resep || undefined }, signal),
    enabled: Boolean(k && f.jenis_id),
    retry: false,
  });
  // Hak kelas: pilihan petugas, atau hak kelas kunjungan (dari pratinjau server).
  const kelas = f.kelas_hak || (pv.data?.kelas_hak ? String(pv.data.kelas_hak) : "");

  const spesialisWajib = Boolean(j?.syarat_resep_spesialis);
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!k) e.kunjungan_id = "Pilih kunjungan JKN";
    else if (k.penjamin_jenis && k.penjamin_jenis !== "BPJS") e.kunjungan_id = "Kunjungan bukan peserta JKN (penjamin BPJS)";
    if (!f.jenis_id) e.jenis_id = "Pilih jenis alat";
    if (!kelas) e.kelas_hak = "Pilih hak kelas";
    if (spesialisWajib && !f.dokter_peresep_id) e.dokter_peresep_id = `Resep dokter spesialis wajib (${j?.spesialis_syarat ?? "spesialis"})`;
    if (!f.tanggal_resep) e.tanggal_resep = "Tanggal resep wajib";
    if (f.harga === "" || !(f.harga > 0)) e.harga = "Harga harus lebih dari 0";
    setErr(e);
    if (Object.keys(e).length || !k) return;
    try {
      const r = (await mut.mutateAsync({
        method: "post",
        path: "/kontrak/penjaminan/alat-bantu",
        body: { kunjungan_id: k.id, jenis_id: Number(f.jenis_id), kelas_hak: kelas, dokter_peresep_id: f.dokter_peresep_id, tanggal_resep: f.tanggal_resep, spesifikasi: f.spesifikasi.trim() || null, harga: f.harga },
      })) as KlaimAlat;
      toast.success(`Klaim ${r.no_klaim} dicatat — tagihan ${r.no_tagihan ?? ""} dibuat (selisih pasien ${rupiah(r.selisih_pasien)})`);
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title="Catat pemberian alat bantu kesehatan JKN"
      description="Tagihan dibuat terpisah dari paket INA-CBG: nilai klaim (≤ plafon kelas) ditagihkan ke BPJS, selisih dibayar pasien di kasir."
      onSubmit={simpan}
      footer={<div className="flex w-full justify-end gap-2"><Button variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" loading={mut.isPending} disabled={pv.data ? !pv.data.frekuensi.boleh : false}>Simpan</Button></div>}
    >
      <div className="space-y-4">
        {peng.data && !peng.data.penjamin_id && <Alert tone="warning">Penjamin klaim alat bantu belum diatur — buka tab Master & pengaturan.</Alert>}
        <Field label="Kunjungan JKN" required error={err.kunjungan_id}>
          <KunjunganPicker value={k} onChange={setK} invalid={!!err.kunjungan_id} />
        </Field>
        <FormGrid cols={2}>
          <Field label="Jenis alat" required error={err.jenis_id} hint={j ? `${j.frekuensi_bulan} bulan sekali${j.syarat_lain ? ` · ${j.syarat_lain}` : ""}` : undefined}>
            <Select value={f.jenis_id} onChange={(e) => set({ jenis_id: e.target.value })} placeholder="— Pilih —" options={(jenis.data ?? []).map((x) => ({ value: String(x.id), label: `${x.nama} (${KATEGORI_ALAT[x.kategori] ?? x.kategori})` }))} invalid={!!err.jenis_id} />
          </Field>
          <Field label="Hak kelas JKN" required error={err.kelas_hak}>
            <Select value={kelas} onChange={(e) => set({ kelas_hak: e.target.value })} placeholder="— Pilih —" options={[{ value: "1", label: "Kelas 1" }, { value: "2", label: "Kelas 2" }, { value: "3", label: "Kelas 3" }]} invalid={!!err.kelas_hak} />
          </Field>
          <Field label="Dokter peresep" required={spesialisWajib} error={err.dokter_peresep_id} hint={spesialisWajib ? `Wajib dokter spesialis (${j?.spesialis_syarat ?? "-"})` : undefined}>
            <Combobox<number> endpoint="/master/nakes/options" params={{ profesi: j?.kategori === "PROTESA_GIGI" ? ["DOKTER_SPESIALIS", "DOKTER_GIGI"] : ["DOKTER_SPESIALIS"] }} value={f.dokter_peresep_id} onChange={(v) => set({ dokter_peresep_id: v })} placeholder="Cari dokter" invalid={!!err.dokter_peresep_id} />
          </Field>
          <Field label="Tanggal resep" required error={err.tanggal_resep}>
            <Input type="date" value={f.tanggal_resep} max={toInputDate()} min={k?.waktu_daftar.slice(0, 10)} onChange={(e) => set({ tanggal_resep: e.target.value })} />
          </Field>
          <Field label="Harga alat (RS)" required error={err.harga}>
            <UangInput value={f.harga} onChange={(n) => set({ harga: n })} invalid={!!err.harga} />
          </Field>
          <Field label="Spesifikasi" error={err.spesifikasi} hint="mis. ukuran lensa (S/C/aksis), sisi telinga, rahang">
            <Input value={f.spesifikasi} maxLength={500} onChange={(e) => set({ spesifikasi: e.target.value })} />
          </Field>
        </FormGrid>
        {pv.error ? (
          <Alert tone="danger">{errorMessage(pv.error)}</Alert>
        ) : pv.data ? (
          <div className="space-y-2">
            {!pv.data.frekuensi.boleh && (
              <Alert tone="danger" title="Belum memenuhi frekuensi">
                Terakhir diberikan {tanggalSingkat(pv.data.frekuensi.terakhir?.tanggal)} ({pv.data.frekuensi.terakhir?.no_klaim}); dapat diberikan lagi mulai {tanggalSingkat(pv.data.frekuensi.boleh_mulai)}.
              </Alert>
            )}
            <dl className="grid grid-cols-3 gap-3 text-sm">
              {[["Plafon kelas", pv.data.plafon], ["Nilai klaim BPJS", pv.data.nilai_klaim], ["Selisih pasien", pv.data.selisih_pasien]].map(([l, v]) => (
                <div key={l as string} className="rounded-lg bg-surface-2 px-3 py-2">
                  <dt className="text-xs text-muted">{l}</dt>
                  <dd className="tabular font-bold">{v == null ? "-" : rupiah(v as number)}</dd>
                </div>
              ))}
            </dl>
            {pv.data.plafon == null && kelas && <p className="text-xs text-warning">Plafon kelas ini belum diatur di master.</p>}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// MASTER & PENGATURAN
// -----------------------------------------------------------------------------
function TabMaster({ boleh }: { boleh: boolean }) {
  const jenis = useJenisAlat(true);
  const [edit, setEdit] = useState<JenisAlat | "baru" | null>(null);
  return (
    <div className="space-y-6">
      <PengaturanCard boleh={boleh} />
      <Card padded={false}>
        <div className="flex items-center justify-between gap-3 border-b border-border p-4">
          <div>
            <p className="font-bold">Jenis alat, plafon & frekuensi</p>
            <p className="text-xs text-muted">Nilai bawaan mengikuti lampiran Permenkes 3/2023 — verifikasi & sesuaikan bila ada perubahan regulasi.</p>
          </div>
          {boleh && <Button size="sm" icon={<Plus />} onClick={() => setEdit("baru")}>Jenis baru</Button>}
        </div>
        <DataTable
          rows={jenis.data}
          loading={jenis.isLoading}
          error={jenis.error ? errorMessage(jenis.error) : null}
          onRetry={jenis.refetch}
          rowKey={(r) => r.id}
          columns={[
            { key: "nama", header: "Jenis", cell: (r) => (<div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{r.kode} · {KATEGORI_ALAT[r.kategori] ?? r.kategori}</p></div>) },
            { key: "plafon", header: "Plafon kelas 1 / 2 / 3", className: "tabular", cell: (r) => <span className="text-xs">{(["1", "2", "3"] as const).map((k) => (r.plafon[k] == null ? "-" : rupiah(r.plafon[k]))).join(" / ")}</span> },
            { key: "frek", header: "Frekuensi", cell: (r) => `${r.frekuensi_bulan} bulan` },
            { key: "syarat", header: "Syarat resep", hideOnMobile: true, cell: (r) => (r.syarat_resep_spesialis ? r.spesialis_syarat ?? "Spesialis" : "-") },
            { key: "aktif", header: "Status", cell: (r) => <Badge tone={r.aktif ? "success" : "neutral"}>{r.aktif ? "Aktif" : "Nonaktif"}</Badge> },
            { key: "aksi", header: "", align: "right", cell: (r) => boleh && <Button variant="ghost" size="icon-sm" aria-label="Ubah" onClick={() => setEdit(r)}><Pencil /></Button> },
          ]}
        />
      </Card>
      {edit && <JenisForm jenis={edit === "baru" ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function PengaturanCard({ boleh }: { boleh: boolean }) {
  const mut = usePenjaminanMutation();
  const peng = usePengaturanAlat();
  const [pilih, setPilih] = useState<number | null>(null);
  if (peng.isLoading) return <Spinner />;
  if (peng.error || !peng.data) return <ErrorState message={errorMessage(peng.error)} onRetry={peng.refetch} />;
  const simpan = async (path: string, body?: unknown) => {
    try {
      await mut.mutateAsync({ method: path.endsWith("penjamin-khusus") ? "post" : "put", path, body });
      toast.success("Pengaturan disimpan");
      setPilih(null);
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Card>
      <CardHeader title="Penjamin tujuan klaim alat bantu" description="Tagihan alat bantu dibebankan ke penjamin ini (jenis Jaminan Lain) agar piutang & pengajuan klaim bulanan (Tagihan ke Penjamin) terpisah dari piutang klaim INA-CBG." />
      <p className="mb-3 text-sm">Saat ini: <b>{peng.data.penjamin_nama ?? "belum diatur"}</b></p>
      {boleh && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="sm:w-96">
            <Combobox<number> endpoint="/master/penjamin/options" params={{ jenis: ["JAMINAN_LAIN", "ASURANSI", "PERUSAHAAN"] }} value={pilih} onChange={(v) => setPilih(v)} placeholder="Pilih penjamin" />
          </div>
          <Button variant="outline" disabled={!pilih} loading={mut.isPending} onClick={() => simpan("/kontrak/penjaminan/alat-bantu/pengaturan", { penjamin_id: pilih })}>Simpan</Button>
          {!peng.data.penjamin_id && <Button loading={mut.isPending} onClick={() => simpan("/kontrak/penjaminan/alat-bantu/pengaturan/penjamin-khusus")}>Buat penjamin khusus</Button>}
        </div>
      )}
    </Card>
  );
}

function JenisForm({ jenis, onClose }: { jenis: JenisAlat | null; onClose: () => void }) {
  const mut = usePenjaminanMutation();
  const [f, setF] = useState({
    kode: jenis?.kode ?? "",
    nama: jenis?.nama ?? "",
    kategori: jenis?.kategori ?? "KACAMATA",
    frekuensi_bulan: (jenis?.frekuensi_bulan ?? 24) as number | "",
    syarat_resep_spesialis: jenis ? Boolean(jenis.syarat_resep_spesialis) : true,
    spesialis_syarat: jenis?.spesialis_syarat ?? "",
    syarat_lain: jenis?.syarat_lain ?? "",
    aktif: jenis ? Boolean(jenis.aktif) : true,
    p1: (jenis?.plafon["1"] ?? "") as number | "",
    p2: (jenis?.plafon["2"] ?? "") as number | "",
    p3: (jenis?.plafon["3"] ?? "") as number | "",
  });
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!/^[A-Z0-9_-]{2,20}$/.test(f.kode)) e.kode = "Kode 2–20 huruf besar/angka";
    if (!f.nama.trim()) e.nama = "Nama wajib diisi";
    if (f.frekuensi_bulan === "" || !Number.isInteger(f.frekuensi_bulan) || f.frekuensi_bulan < 1 || f.frekuensi_bulan > 240) e.frekuensi_bulan = "1–240 bulan";
    if (f.p1 === "" && f.p2 === "" && f.p3 === "") e.plafon = "Isi plafon minimal satu kelas";
    setErr(e);
    if (Object.keys(e).length) return;
    const body = {
      kode: f.kode, nama: f.nama.trim(), kategori: f.kategori, frekuensi_bulan: f.frekuensi_bulan, syarat_resep_spesialis: f.syarat_resep_spesialis,
      spesialis_syarat: f.spesialis_syarat.trim() || null, syarat_lain: f.syarat_lain.trim() || null, aktif: f.aktif,
      plafon: { 1: f.p1 === "" ? null : f.p1, 2: f.p2 === "" ? null : f.p2, 3: f.p3 === "" ? null : f.p3 },
    };
    try {
      await mut.mutateAsync(jenis ? { method: "put", path: `/kontrak/penjaminan/alat-bantu/jenis/${jenis.id}`, body } : { method: "post", path: "/kontrak/penjaminan/alat-bantu/jenis", body });
      toast.success("Jenis alat disimpan");
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="lg" title={jenis ? `Ubah ${jenis.nama}` : "Jenis alat baru"} onSubmit={simpan} footer={<div className="flex w-full justify-end gap-2"><Button variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" loading={mut.isPending}>Simpan</Button></div>}>
      <FormGrid cols={2}>
        <Field label="Kode" required error={err.kode}><Input value={f.kode} maxLength={20} onChange={(e) => set({ kode: e.target.value.toUpperCase() })} /></Field>
        <Field label="Nama" required error={err.nama}><Input value={f.nama} maxLength={120} onChange={(e) => set({ nama: e.target.value })} /></Field>
        <Field label="Kategori" required><Select value={f.kategori} onChange={(e) => set({ kategori: e.target.value })} options={Object.entries(KATEGORI_ALAT).map(([value, label]) => ({ value, label }))} /></Field>
        <Field label="Frekuensi (bulan sekali)" required error={err.frekuensi_bulan}><AngkaInput bulat value={f.frekuensi_bulan} onChange={(n) => set({ frekuensi_bulan: n })} trailing="bulan" /></Field>
        <Field label="Plafon kelas 1" error={err.plafon}><UangInput value={f.p1} onChange={(n) => set({ p1: n })} /></Field>
        <Field label="Plafon kelas 2"><UangInput value={f.p2} onChange={(n) => set({ p2: n })} /></Field>
        <Field label="Plafon kelas 3"><UangInput value={f.p3} onChange={(n) => set({ p3: n })} /></Field>
        <Field label="Spesialis peresep"><Input value={f.spesialis_syarat} maxLength={150} onChange={(e) => set({ spesialis_syarat: e.target.value })} placeholder="mis. Sp.M" /></Field>
        <Field label="Syarat lain" className="sm:col-span-2"><Textarea rows={2} maxLength={500} value={f.syarat_lain} onChange={(e) => set({ syarat_lain: e.target.value })} /></Field>
        <Switch checked={f.syarat_resep_spesialis} onChange={(v) => set({ syarat_resep_spesialis: v })} label="Wajib resep dokter spesialis" />
        <Switch checked={f.aktif} onChange={(v) => set({ aktif: v })} label="Aktif" />
      </FormGrid>
    </Modal>
  );
}
