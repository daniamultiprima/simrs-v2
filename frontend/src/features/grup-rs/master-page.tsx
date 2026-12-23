"use client";

/**
 * MASTER BERSAMA GRUP RS (grup_rs.master).
 *  HUB     : susun paket berversi dari master hub (obat & atribut keselamatan / formularium, layanan & tarif
 *            acuan, ICD, templat formulir) → terbitkan ke semua anggota aktif → pantau distribusi & laporan.
 *  ANGGOTA : paket masuk → PRATINJAU PERBEDAAN per item terhadap data lokal → terima/tolak per item.
 *            Data lokal tidak pernah ditimpa tanpa persetujuan; setiap penerapan tercatat (log sinkron).
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, History, Inbox, Package, Plus, RefreshCw, Search, Send, Trash2, X } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/hooks/use-auth";
import { useDebounce } from "@/hooks/use-debounce";
import { toastGagal } from "@/lib/umpan-balik";
import { relatif, tanggalJam } from "@/lib/format";
import { Card, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Drawer, Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import {
  LABEL_JENIS,
  tampilNilai,
  useGrupMutation,
  useKonfigurasi,
  useMasuk,
  useMasukList,
  usePaket,
  usePaketList,
  useSinkronLog,
  useSumberMaster,
  type JenisMaster,
  type MasukItem,
  type MasukRingkas,
  type PaketRingkas,
  type SinkronLog,
} from "./api";

const JENIS_OPSI = (Object.keys(LABEL_JENIS) as JenisMaster[]).map((j) => ({ value: j, label: LABEL_JENIS[j] }));

// =============================================================================
// HUB
// =============================================================================
function BuatPaket({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [jenis, setJenis] = useState<JenisMaster>("OBAT");
  const [judul, setJudul] = useState("");
  const [catatan, setCatatan] = useState("");
  const [cari, setCari] = useState("");
  const [pilih, setPilih] = useState<Map<string, string>>(new Map());
  const [sertakanTarif, setSertakanTarif] = useState(true);
  const [sertakanFormularium, setSertakanFormularium] = useState(true);
  const [galat, setGalat] = useState<Record<string, string>>({});
  const q = useDebounce(cari, 300);
  const sumber = useSumberMaster(jenis, q, open);
  const simpan = useGrupMutation((v: unknown) => api.post<{ id: number }>("/grup-rs/master/paket", v));

  const tutup = () => {
    setJudul("");
    setCatatan("");
    setCari("");
    setPilih(new Map());
    setGalat({});
    onClose();
  };
  const toggle = (kunci: string, label: string) =>
    setPilih((m) => {
      const n = new Map(m);
      if (n.has(kunci)) n.delete(kunci);
      else n.set(kunci, label);
      return n;
    });
  const submit = async () => {
    const g: Record<string, string> = {};
    if (judul.trim().length < 3) g.judul = "Judul wajib diisi (min. 3 karakter)";
    if (!pilih.size) g.kunci = "Pilih minimal satu item";
    if (pilih.size > 500) g.kunci = "Maksimal 500 item per paket";
    setGalat(g);
    if (Object.keys(g).length) return;
    try {
      await simpan.mutateAsync({
        jenis,
        judul: judul.trim(),
        catatan: catatan.trim() || null,
        kunci: [...pilih.keys()],
        opsi: { sertakan_tarif: jenis === "LAYANAN" && sertakanTarif, sertakan_formularium: jenis === "OBAT" && sertakanFormularium },
      });
      toast.success("Paket disimpan sebagai draf — periksa lalu terbitkan");
      tutup();
    } catch (e) {
      toastGagal(e, { setFields: setGalat });
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && tutup()}
      size="lg"
      title="Susun paket master"
      description="Item dipotret dari master hub saat ini. Field lokal RS (harga, stok, unit, GTIN kemasan) tidak ikut."
      footer={
        <>
          <Button variant="ghost" onClick={tutup}>
            Batal
          </Button>
          <Button onClick={submit} loading={simpan.isPending}>
            Simpan draf ({pilih.size} item)
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid>
          <Field label="Jenis master" required>
            <Select
              value={jenis}
              onChange={(e) => {
                setJenis(e.target.value as JenisMaster);
                setPilih(new Map());
              }}
              options={JENIS_OPSI}
            />
          </Field>
          <Field label="Judul paket" required error={galat.judul}>
            <Input value={judul} onChange={(e) => setJudul(e.target.value)} maxLength={150} placeholder="mis. Formularium grup 2027 rev. 1" />
          </Field>
        </FormGrid>
        <Field label="Catatan untuk anggota" error={galat.catatan}>
          <Textarea rows={2} value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={1000} placeholder="Dasar keputusan (mis. SK KFT grup), hal yang perlu diperhatikan" />
        </Field>
        {jenis === "LAYANAN" && <Checkbox checked={sertakanTarif} onChange={(e) => setSertakanTarif(e.currentTarget.checked)} label="Sertakan tarif acuan per kelas (berlaku & yang akan berlaku)" />}
        {jenis === "OBAT" && <Checkbox checked={sertakanFormularium} onChange={(e) => setSertakanFormularium(e.currentTarget.checked)} label="Sertakan status formularium & restriksi" />}
        <Field label="Cari item master hub" error={galat.kunci}>
          <Input value={cari} onChange={(e) => setCari(e.target.value)} placeholder="Kode atau nama…" leading={<Search className="size-4" />} />
        </Field>
        <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-border p-2">
          {sumber.isLoading ? (
            <Spinner />
          ) : !sumber.data?.length ? (
            <p className="p-2 text-sm text-muted">Tidak ada item.</p>
          ) : (
            sumber.data.map((s) => <Checkbox key={s.kunci} checked={pilih.has(s.kunci)} onChange={() => toggle(s.kunci, s.label)} label={<span className="text-sm">{s.label}</span>} />)
          )}
        </div>
        {pilih.size > 0 && (
          <div className="flex flex-wrap gap-1">
            {[...pilih].map(([k, l]) => (
              <Badge key={k} tone="primary">
                <button type="button" className="inline-flex items-center gap-1" onClick={() => toggle(k, l)} aria-label={`Hapus ${k}`}>
                  {k} <X className="size-3" />
                </button>
              </Badge>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}

const TONE_DIST = { MENUNGGU: "warning", TERKIRIM: "success", GAGAL: "danger" } as const;

function DetailPaket({ id, onClose }: { id: number | null; onClose: () => void }) {
  const confirm = useConfirm();
  const { data, isLoading, error } = usePaket(id);
  const terbit = useGrupMutation((pid: number) => api.post<{ terkirim: number; gagal: number }>(`/grup-rs/master/paket/${pid}/terbit`, {}));
  const ulang = useGrupMutation((pid: number) => api.post<{ terkirim: number; gagal: number }>(`/grup-rs/master/paket/${pid}/kirim-ulang`, {}));
  const hapus = useGrupMutation((pid: number) => api.delete(`/grup-rs/master/paket/${pid}`));
  const doTerbit = async () => {
    if (!data || !(await confirm({ title: `Terbitkan "${data.judul}"?`, description: `Paket mendapat nomor versi baru ${LABEL_JENIS[data.jenis]} dan dikirim ke semua anggota aktif. Tidak dapat dihapus setelah terbit.`, confirmText: "Terbitkan" }))) return;
    try {
      const r = await terbit.mutateAsync(data.id);
      toast.success(`Terbit — terkirim ke ${r.terkirim} anggota${r.gagal ? `, ${r.gagal} gagal (dicoba ulang otomatis)` : ""}`);
    } catch (e) {
      toastGagal(e);
    }
  };
  const doUlang = async () => {
    if (!data) return;
    try {
      const r = await ulang.mutateAsync(data.id);
      toast.success(`Dikirim ulang: ${r.terkirim} berhasil, ${r.gagal} gagal`);
    } catch (e) {
      toastGagal(e);
    }
  };
  const doHapus = async () => {
    if (!data || !(await confirm({ title: "Hapus draf paket?", confirmText: "Hapus", tone: "danger" }))) return;
    try {
      await hapus.mutateAsync(data.id);
      onClose();
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Drawer
      open={Boolean(id)}
      onOpenChange={(o) => !o && onClose()}
      title={data ? data.judul : "Paket master"}
      description={data ? `${LABEL_JENIS[data.jenis]} · ${data.status === "TERBIT" ? `versi ${data.versi}` : "DRAF"}` : undefined}
      width="max-w-3xl"
      footer={
        data && (
          <div className="flex flex-wrap justify-end gap-2">
            {data.status === "DRAFT" ? (
              <>
                <Button variant="danger-ghost" icon={<Trash2 />} onClick={doHapus} loading={hapus.isPending}>
                  Hapus draf
                </Button>
                <Button icon={<Send />} onClick={doTerbit} loading={terbit.isPending}>
                  Terbitkan
                </Button>
              </>
            ) : (
              <Button variant="outline" icon={<RefreshCw />} onClick={doUlang} loading={ulang.isPending}>
                Kirim ulang yang gagal / anggota baru
              </Button>
            )}
          </div>
        )
      }
    >
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorState message={(error as Error).message} />
      ) : data ? (
        <div className="space-y-5">
          {data.catatan && <Alert tone="info">{data.catatan}</Alert>}
          {data.status === "TERBIT" && (
            <div>
              <p className="mb-2 text-sm font-semibold">Distribusi ke anggota</p>
              <DataTable
                columns={[
                  { key: "rs", header: "RS", cell: (d) => `${d.nama} (${d.kode})` },
                  { key: "st", header: "Kirim", cell: (d) => <Badge tone={TONE_DIST[d.status]}>{d.status}</Badge> },
                  { key: "lap", header: "Keputusan anggota", cell: (d) => (d.laporan ? `${d.laporan.diterapkan} diterapkan · ${d.laporan.ditolak} ditolak · ${d.laporan.menunggu} menunggu` : "Belum dilaporkan") },
                  { key: "g", header: "Galat", hideOnMobile: true, cell: (d) => <span className="text-xs text-danger">{d.galat ?? ""}</span> },
                ]}
                rows={data.distribusi}
                rowKey={(d) => d.id}
                empty="Belum ada anggota aktif saat terbit"
              />
            </div>
          )}
          <div>
            <p className="mb-2 text-sm font-semibold">Item ({data.items.length})</p>
            <div className="divide-y divide-border rounded-lg border border-border">
              {data.items.map((it) => (
                <details key={it.kode} className="p-2 text-sm">
                  <summary className="cursor-pointer">
                    <span className="font-mono text-xs">{it.kode}</span> {String(it.nama ?? "")}
                  </summary>
                  <pre className="mt-2 max-h-60 overflow-auto rounded bg-surface-2 p-2 text-xs">{JSON.stringify(it, null, 2)}</pre>
                </details>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </Drawer>
  );
}

function PaketHub() {
  const [jenis, setJenis] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [buat, setBuat] = useState(false);
  const [detail, setDetail] = useState<number | null>(null);
  const { data, isLoading, error, refetch } = usePaketList({ status, jenis, page });
  const columns: Column<PaketRingkas>[] = [
    { key: "judul", header: "Paket", cell: (p) => <div><p className="font-semibold">{p.judul}</p><p className="text-xs text-muted">{LABEL_JENIS[p.jenis]}</p></div> },
    { key: "versi", header: "Versi", cell: (p) => (p.status === "TERBIT" ? <Badge tone="primary">v{p.versi}</Badge> : <Badge tone="neutral">Draf</Badge>) },
    { key: "item", header: "Item", align: "right", cell: (p) => p.jumlah_item },
    { key: "dist", header: "Terkirim", align: "right", cell: (p) => (p.status === "TERBIT" ? `${p.distribusi_terkirim}/${p.distribusi_total}${p.distribusi_gagal ? ` (${p.distribusi_gagal} gagal)` : ""}` : "—") },
    { key: "lap", header: "Dilaporkan", align: "right", hideOnMobile: true, cell: (p) => (p.status === "TERBIT" ? `${p.distribusi_dilaporkan}/${p.distribusi_total}` : "—") },
    { key: "waktu", header: "Waktu", hideOnMobile: true, cell: (p) => relatif(p.terbit_at ?? p.created_at) },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap gap-3">
          <Field label="Jenis" className="w-56">
            <Select value={jenis} onChange={(e) => { setJenis(e.target.value); setPage(1); }} options={[{ value: "", label: "Semua" }, ...JENIS_OPSI]} />
          </Field>
          <Field label="Status" className="w-40">
            <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} options={[{ value: "", label: "Semua" }, { value: "DRAFT", label: "Draf" }, { value: "TERBIT", label: "Terbit" }]} />
          </Field>
        </div>
        <Button icon={<Plus />} onClick={() => setBuat(true)}>
          Susun paket
        </Button>
      </div>
      <DataTable columns={columns} rows={data?.data} rowKey={(p) => p.id} loading={isLoading} error={error ? (error as Error).message : null} onRetry={() => void refetch()} onRowClick={(p) => setDetail(p.id)} empty="Belum ada paket master" />
      <Pagination meta={data?.meta} onPageChange={setPage} />
      <BuatPaket open={buat} onClose={() => setBuat(false)} />
      <DetailPaket id={detail} onClose={() => setDetail(null)} />
    </div>
  );
}

// =============================================================================
// ANGGOTA
// =============================================================================
const TONE_AKSI = { BARU: "info", UBAH: "warning", SAMA: "neutral", GALAT: "danger" } as const;

function DetailMasuk({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { data, isLoading, error } = useMasuk(id);
  const [pilih, setPilih] = useState<Set<string>>(new Set());
  const putuskan = useGrupMutation((v: { items: { kunci: string; keputusan: "TERIMA" | "TOLAK"; alasan?: string }[] }) => api.post<{ ringkas: Record<string, number>; laporan_terkirim: boolean }>(`/grup-rs/master/masuk/${id}/keputusan`, v));
  const menunggu = useMemo(() => (data?.items ?? []).filter((i) => i.status === "MENUNGGU"), [data]);
  const bolehLokal = data ? can(data.izin_lokal) : false;
  const toggle = (k: string) =>
    setPilih((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const semua = () => setPilih(new Set(menunggu.filter((i) => i.aksi !== "GALAT").map((i) => i.kunci)));
  const kirim = async (keputusan: "TERIMA" | "TOLAK") => {
    const kunci = [...pilih];
    if (!kunci.length) return toast.info("Pilih item lebih dulu");
    let alasan: string | undefined;
    if (keputusan === "TOLAK") {
      const r = await confirm({ title: `Tolak ${kunci.length} item?`, description: "Data lokal tetap seperti sekarang. Alasan dilaporkan ke hub.", reason: true, reasonLabel: "Alasan penolakan", confirmText: "Tolak", tone: "danger" });
      if (!r || r === true) return;
      alasan = r.reason;
    } else if (!(await confirm({ title: `Terapkan ${kunci.length} item ke data lokal?`, description: "Hanya field master bersama yang diubah (harga, stok, unit lokal tidak tersentuh). Semua perubahan tercatat di log sinkron.", confirmText: "Terapkan" }))) return;
    try {
      const r = await putuskan.mutateAsync({ items: kunci.map((k) => ({ kunci: k, keputusan, ...(alasan ? { alasan } : {}) })) });
      toast.success(`Selesai: ${r.ringkas.TAMBAH ?? 0} ditambah, ${r.ringkas.UBAH ?? 0} diubah, ${r.ringkas.SAMA ?? 0} sudah sama, ${r.ringkas.TOLAK ?? 0} ditolak${r.laporan_terkirim ? "" : " (laporan ke hub dikirim ulang otomatis)"}`);
      setPilih(new Set());
    } catch (e) {
      toastGagal(e);
    }
  };
  const kolom: Column<MasukItem>[] = [
    {
      key: "pilih",
      header: "",
      cell: (i) => (i.status === "MENUNGGU" && i.aksi !== "GALAT" ? <Checkbox checked={pilih.has(i.kunci)} onChange={() => toggle(i.kunci)} aria-label={`Pilih ${i.kunci}`} /> : null),
    },
    { key: "item", header: "Item", cell: (i) => <div><p className="font-mono text-xs">{i.kunci}</p><p className="text-sm">{i.nama ?? ""}</p></div> },
    {
      key: "aksi",
      header: "Pratinjau",
      cell: (i) =>
        i.status !== "MENUNGGU" ? (
          <Badge tone={i.status === "DITERAPKAN" ? "success" : "neutral"}>{i.status}</Badge>
        ) : i.aksi ? (
          <Badge tone={TONE_AKSI[i.aksi]}>{i.aksi === "BARU" ? "Baru" : i.aksi === "UBAH" ? `Ubah ${i.beda.length} field` : i.aksi === "SAMA" ? "Sudah sama" : "Tidak bisa"}</Badge>
        ) : null,
    },
    {
      key: "beda",
      header: "Perbedaan (lokal → grup)",
      cell: (i) =>
        i.galat ? (
          <span className="text-xs text-danger">{i.galat}</span>
        ) : i.status !== "MENUNGGU" ? (
          <span className="text-xs text-muted">{i.alasan ?? ""} {i.diputuskan_oleh_nama ? `· ${i.diputuskan_oleh_nama}` : ""}</span>
        ) : i.aksi === "BARU" ? (
          <span className="text-xs text-muted">Item belum ada di RS ini — akan ditambahkan</span>
        ) : (
          <ul className="space-y-0.5 text-xs">
            {i.beda.slice(0, 8).map((b) => (
              <li key={b.field}>
                <span className="font-mono">{b.field}</span>: <span className="text-danger line-through">{tampilNilai(b.lokal)}</span> → <span className="text-success">{tampilNilai(b.grup)}</span>
              </li>
            ))}
            {i.beda.length > 8 && <li className="text-muted">+{i.beda.length - 8} field lain</li>}
          </ul>
        ),
    },
  ];
  return (
    <Drawer
      open={Boolean(id)}
      onOpenChange={(o) => {
        if (!o) {
          onClose();
          setPilih(new Set());
        }
      }}
      title={data ? `${data.judul} (v${data.versi})` : "Paket masuk"}
      description={data ? `${LABEL_JENIS[data.jenis]} dari hub ${data.hub_kode} · diterima ${tanggalJam(data.diterima_at)}` : undefined}
      width="max-w-4xl"
      footer={
        data && menunggu.length > 0 && bolehLokal ? (
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={semua}>
              Pilih semua yang bisa
            </Button>
            <Button variant="danger-ghost" icon={<X />} onClick={() => kirim("TOLAK")} loading={putuskan.isPending}>
              Tolak terpilih
            </Button>
            <Button icon={<Check />} onClick={() => kirim("TERIMA")} loading={putuskan.isPending}>
              Terapkan terpilih ({pilih.size})
            </Button>
          </div>
        ) : undefined
      }
    >
      {isLoading ? (
        <Spinner label="Menyusun pratinjau…" />
      ) : error ? (
        <ErrorState message={(error as Error).message} />
      ) : data ? (
        <div className="space-y-4">
          {data.catatan && <Alert tone="info" title="Catatan hub">{data.catatan}</Alert>}
          {!bolehLokal && menunggu.length > 0 && (
            <Alert tone="warning" title="Izin lokal diperlukan">
              Menerapkan master jenis ini memerlukan izin <code>{data.izin_lokal}</code> di RS ini.
            </Alert>
          )}
          <DataTable columns={kolom} rows={data.items} rowKey={(i) => i.id} empty="Paket kosong" />
        </div>
      ) : null}
    </Drawer>
  );
}

function MasukAnggota() {
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState<number | null>(null);
  const { data, isLoading, error, refetch } = useMasukList({ status, jenis: "", page });
  const columns: Column<MasukRingkas>[] = [
    { key: "judul", header: "Paket", cell: (m) => <div><p className="font-semibold">{m.judul}</p><p className="text-xs text-muted">{LABEL_JENIS[m.jenis]} · v{m.versi}</p></div> },
    { key: "status", header: "Status", cell: (m) => <Badge tone={m.status === "SELESAI" ? "success" : m.status === "SEBAGIAN" ? "warning" : "info"}>{m.status}</Badge> },
    { key: "jumlah", header: "Item", align: "right", cell: (m) => `${m.diterapkan} diterapkan · ${m.ditolak} ditolak · ${m.menunggu} menunggu` },
    { key: "lap", header: "Laporan ke hub", hideOnMobile: true, cell: (m) => (m.laporan_terkirim ? <Badge tone="success">Terkirim</Badge> : <Badge tone="warning">Antre</Badge>) },
    { key: "waktu", header: "Diterima", hideOnMobile: true, cell: (m) => relatif(m.diterima_at) },
  ];
  return (
    <div className="space-y-4">
      <Field label="Status" className="w-48">
        <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} options={[{ value: "", label: "Semua" }, { value: "BARU", label: "Baru" }, { value: "SEBAGIAN", label: "Sebagian" }, { value: "SELESAI", label: "Selesai" }]} />
      </Field>
      <DataTable columns={columns} rows={data?.data} rowKey={(m) => m.id} loading={isLoading} error={error ? (error as Error).message : null} onRetry={() => void refetch()} onRowClick={(m) => setDetail(m.id)} empty="Belum ada paket master dari hub" />
      <Pagination meta={data?.meta} onPageChange={setPage} />
      <DetailMasuk id={detail} onClose={() => setDetail(null)} />
    </div>
  );
}

function LogSinkron() {
  const [page, setPage] = useState(1);
  const { data, isLoading } = useSinkronLog(page);
  const columns: Column<SinkronLog>[] = [
    { key: "w", header: "Waktu", className: "whitespace-nowrap", cell: (l) => tanggalJam(l.created_at) },
    { key: "item", header: "Item", cell: (l) => <span className="font-mono text-xs">{l.jenis} · {l.kunci} · v{l.versi}</span> },
    { key: "aksi", header: "Aksi", cell: (l) => <Badge tone={l.aksi === "TOLAK" ? "neutral" : l.aksi === "SAMA" ? "info" : "success"}>{l.aksi}</Badge> },
    { key: "oleh", header: "Oleh", cell: (l) => l.pengguna_nama ?? "—" },
    { key: "ket", header: "Keterangan", hideOnMobile: true, cell: (l) => <span className="text-xs">{l.alasan ?? l.judul ?? ""}</span> },
  ];
  return (
    <div className="space-y-4">
      <DataTable columns={columns} rows={data?.data} rowKey={(l) => l.id} loading={isLoading} empty="Belum ada sinkron" />
      <Pagination meta={data?.meta} onPageChange={setPage} />
    </div>
  );
}

export function GrupRsMasterPage() {
  const { data: konf, isLoading, error, refetch } = useKonfigurasi();
  const [tab, setTab] = useState("masuk");
  if (isLoading) return <Spinner label="Memuat…" />;
  if (error || !konf) return <ErrorState message={(error as Error)?.message ?? "Gagal memuat"} onRetry={() => void refetch()} error={error} />;
  return (
    <div className="space-y-5">
      <PageHeader title="Master Bersama Grup" description="Paket master berversi: obat & atribut keselamatan, layanan & tarif acuan, ICD, templat formulir. Anggota meninjau & memutuskan per item." />
      {konf.peran === "HUB" ? (
        <Card>
          <PaketHub />
        </Card>
      ) : konf.peran === "ANGGOTA" ? (
        <Card>
          <DescList items={[{ label: "Hub", value: konf.hub ? `${konf.hub.nama} (${konf.hub.kode})` : "-" }, { label: "Status", value: konf.status }]} />
          <Tabs
            className="mt-4"
            value={tab}
            onValueChange={setTab}
            items={[
              { value: "masuk", label: "Paket masuk", icon: <Inbox className="size-4" /> },
              { value: "log", label: "Log sinkron", icon: <History className="size-4" /> },
            ]}
          >
            <TabPanel value="masuk" className="pt-4">
              <MasukAnggota />
            </TabPanel>
            <TabPanel value="log" className="pt-4">
              <LogSinkron />
            </TabPanel>
          </Tabs>
        </Card>
      ) : (
        <EmptyState icon={<Package />} title="Instalasi ini belum tergabung dalam grup RS" description="Atur peran hub/anggota di Grup RS → Pengaturan." />
      )}
    </div>
  );
}
