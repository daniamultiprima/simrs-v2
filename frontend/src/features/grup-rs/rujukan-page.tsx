"use client";

/**
 * RUJUKAN INTERNAL GRUP RS (grup_rs.rujukan + rujukan.lihat/kelola).
 *  - Kirim: pilih rujukan KELUAR yang sudah dibuat (status DIKIRIM) → pilih RS anggota tujuan.
 *    Yang dikirim hanya RINGKASAN rujukan (identitas minimum + isi klinis rujukan), lewat hub.
 *  - Masuk: tinjau ringkasan → TERIMA (pilih/cocokkan pasien lokal → rujukan masuk lokal dibuat) atau
 *    TOLAK (alasan). Jawaban dikirim balik ke RS asal & memperbarui rujukan aslinya.
 */
import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, Inbox, RefreshCw, Send, X } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/hooks/use-auth";
import { useDebounce } from "@/hooks/use-debounce";
import { toastGagal } from "@/lib/umpan-balik";
import { jenisKelamin, relatif, tanggal, tanggalJam } from "@/lib/format";
import { Card, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Radio, Select } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { Drawer, Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { useDirektori, useGrupMutation, useKandidatPasien, useKonfigurasi, useRujukanGrup, useRujukanGrupDetail, type RujukanGrup, type StatusRujukanGrup } from "./api";

const TONE_STATUS: Record<StatusRujukanGrup, "warning" | "success" | "danger" | "neutral"> = { MENUNGGU: "warning", DITERIMA: "success", DITOLAK: "danger", BATAL: "neutral" };
type RujukanLokal = { id: number; no_rujukan: string; pasien_nama: string; no_rm: string; faskes_nama: string; diagnosa_teks: string | null; tanggal_rujukan: string };

function KirimModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [cari, setCari] = useState("");
  const [rujukanId, setRujukanId] = useState<number | null>(null);
  const [tujuan, setTujuan] = useState("");
  const [galat, setGalat] = useState<Record<string, string>>({});
  const q = useDebounce(cari, 300);
  const direktori = useDirektori(open);
  const daftar = useQuery({
    queryKey: ["grup-rs", "rujukan-lokal", q],
    queryFn: () => api.list<RujukanLokal>("/rujukan", { arah: "KELUAR", status: "DIKIRIM", q, limit: 20 }),
    enabled: open,
  });
  const kirim = useGrupMutation((v: { rujukan_id: number; tujuan_kode: string }) => api.post<{ terkirim: boolean; galat: string | null }>("/grup-rs/rujukan/kirim", v));
  const tutup = () => {
    setCari("");
    setRujukanId(null);
    setTujuan("");
    setGalat({});
    onClose();
  };
  const submit = async () => {
    const g: Record<string, string> = {};
    if (!rujukanId) g.rujukan_id = "Pilih rujukan keluar";
    if (!tujuan) g.tujuan_kode = "Pilih RS tujuan";
    setGalat(g);
    if (Object.keys(g).length) return;
    try {
      const r = await kirim.mutateAsync({ rujukan_id: rujukanId!, tujuan_kode: tujuan });
      if (r.terkirim) toast.success("Rujukan terkirim ke RS tujuan");
      else toast.warning(`Rujukan tersimpan & akan dikirim ulang otomatis: ${r.galat ?? "RS tujuan belum terjangkau"}`);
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
      title="Kirim rujukan ke RS grup"
      description="Buat rujukan keluar dulu di menu Rujukan, lalu kirim ringkasannya ke RS anggota grup."
      footer={
        <>
          <Button variant="ghost" onClick={tutup}>
            Batal
          </Button>
          <Button icon={<Send />} onClick={submit} loading={kirim.isPending}>
            Kirim
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="RS tujuan" required error={galat.tujuan_kode}>
          <Select value={tujuan} onChange={(e) => setTujuan(e.target.value)} placeholder={direktori.isLoading ? "Memuat…" : "Pilih RS anggota"} options={(direktori.data ?? []).map((d) => ({ value: d.kode, label: `${d.nama} (${d.kode})` }))} />
        </Field>
        {direktori.error && <Alert tone="danger">{(direktori.error as Error).message}</Alert>}
        <Field label="Rujukan keluar (status DIKIRIM)" required error={galat.rujukan_id}>
          <Input value={cari} onChange={(e) => setCari(e.target.value)} placeholder="Cari no. rujukan / nama pasien / No. RM…" />
        </Field>
        <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-border p-2">
          {daftar.isLoading ? (
            <Spinner />
          ) : daftar.error ? (
            <p className="p-2 text-sm text-danger">{(daftar.error as Error).message}</p>
          ) : !daftar.data?.data.length ? (
            <p className="p-2 text-sm text-muted">Tidak ada rujukan keluar berstatus DIKIRIM.</p>
          ) : (
            daftar.data.data.map((r) => (
              <Radio
                key={r.id}
                name="rujukan"
                checked={rujukanId === r.id}
                onChange={() => setRujukanId(r.id)}
                label={
                  <span className="text-sm">
                    <span className="font-mono text-xs">{r.no_rujukan}</span> · {r.pasien_nama} ({r.no_rm}) · {r.diagnosa_teks ?? "-"} · {tanggal(r.tanggal_rujukan)}
                  </span>
                }
              />
            ))
          )}
        </div>
        <Alert tone="info" title="Data yang dikirim">
          Nama, jenis kelamin, tanggal lahir, NIK & No. BPJS (untuk pendaftaran/SEP di RS tujuan) serta isi klinis rujukan. Alamat, telepon, dan rekam medis lain tidak dikirim.
        </Alert>
      </div>
    </Modal>
  );
}

function DetailRujukan({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const kelola = can("rujukan.kelola");
  const { data, isLoading, error } = useRujukanGrupDetail(id);
  const menungguMasuk = data?.arah === "MASUK" && data.status === "MENUNGGU";
  const kandidat = useKandidatPasien(id, Boolean(menungguMasuk && kelola));
  const [pasienId, setPasienId] = useState<number | null>(null);
  const aksi = useGrupMutation(({ jenis, body }: { jenis: string; body?: unknown }) => api.post<{ terkirim?: boolean; ok?: boolean }>(`/grup-rs/rujukan/${id}/${jenis}`, body ?? {}));

  const terima = async () => {
    if (!pasienId) return toast.info("Pilih pasien lokal lebih dulu (daftarkan pasien baru bila belum ada)");
    try {
      const r = await aksi.mutateAsync({ jenis: "terima", body: { pasien_id: pasienId } });
      toast.success(r.terkirim ? "Rujukan diterima & RS asal diberi tahu" : "Rujukan diterima (pemberitahuan ke RS asal dikirim ulang otomatis)");
    } catch (e) {
      toastGagal(e);
    }
  };
  const denganAlasan = async (jenis: "tolak" | "batal", judul: string) => {
    const r = await confirm({ title: judul, reason: true, reasonLabel: "Alasan", confirmText: jenis === "tolak" ? "Tolak" : "Batalkan", tone: "danger" });
    if (!r || r === true) return;
    try {
      await aksi.mutateAsync({ jenis, body: { alasan: r.reason } });
      toast.success(jenis === "tolak" ? "Rujukan ditolak" : "Rujukan dibatalkan");
    } catch (e) {
      toastGagal(e);
    }
  };
  const kirimUlang = async () => {
    try {
      const r = await aksi.mutateAsync({ jenis: "kirim-ulang" });
      if (r.ok) toast.success("Terkirim");
      else toast.warning("Belum terkirim — dicoba ulang otomatis");
    } catch (e) {
      toastGagal(e);
    }
  };
  const pl = data?.payload;
  return (
    <Drawer
      open={Boolean(id)}
      onOpenChange={(o) => {
        if (!o) {
          onClose();
          setPasienId(null);
        }
      }}
      title={data ? `Rujukan ${data.arah === "MASUK" ? "masuk dari" : "keluar ke"} ${data.mitra_nama ?? data.mitra_kode}` : "Rujukan grup"}
      description={data ? `No. asal ${pl?.rujukan.no_rujukan_asal ?? "-"} · ${tanggalJam(data.created_at)}` : undefined}
      width="max-w-3xl"
      footer={
        data && kelola ? (
          <div className="flex flex-wrap justify-end gap-2">
            {data.kirim_status === "GAGAL" && (
              <Button variant="outline" icon={<RefreshCw />} onClick={kirimUlang} loading={aksi.isPending}>
                Kirim ulang
              </Button>
            )}
            {menungguMasuk && (
              <>
                <Button variant="danger-ghost" icon={<X />} onClick={() => denganAlasan("tolak", "Tolak rujukan ini?")} loading={aksi.isPending}>
                  Tolak
                </Button>
                <Button icon={<Check />} onClick={terima} loading={aksi.isPending} disabled={!pasienId}>
                  Terima
                </Button>
              </>
            )}
            {data.arah === "KELUAR" && data.status === "MENUNGGU" && (
              <Button variant="danger-ghost" icon={<X />} onClick={() => denganAlasan("batal", "Batalkan rujukan ke RS grup?")} loading={aksi.isPending}>
                Batalkan
              </Button>
            )}
          </div>
        ) : undefined
      }
    >
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorState message={(error as Error).message} error={error} />
      ) : data && pl ? (
        <div className="space-y-5">
          <div className="flex flex-wrap gap-2">
            <Badge tone={TONE_STATUS[data.status]}>{data.status}</Badge>
            {data.kirim_status && <Badge tone={data.kirim_status === "GAGAL" ? "danger" : data.kirim_status === "MENUNGGU" ? "warning" : "success"}>Pesan {data.kirim_jenis?.toLowerCase()}: {data.kirim_status}</Badge>}
          </div>
          {data.kirim_galat && <Alert tone="warning">{data.kirim_galat}</Alert>}
          {data.alasan && <Alert tone="info" title="Alasan">{data.alasan}</Alert>}
          <DescList
            items={[
              { label: "Pasien", value: `${pl.pasien.nama} · ${jenisKelamin(pl.pasien.jenis_kelamin)} · lahir ${tanggal(pl.pasien.tanggal_lahir)}` },
              { label: "NIK / No. BPJS", value: `${pl.pasien.nik ?? "-"} / ${pl.pasien.no_bpjs ?? "-"}` },
              { label: "Jenis · alasan", value: `${pl.rujukan.jenis} · ${pl.rujukan.alasan}` },
              { label: "Kompetensi dibutuhkan", value: pl.rujukan.kompetensi_kelompok ?? "-" },
              { label: "Poli tujuan", value: pl.rujukan.poli_tujuan ?? "-" },
              { label: "Diagnosis", value: [pl.rujukan.diagnosa_kode, pl.rujukan.diagnosa_teks].filter(Boolean).join(" ") || "-" },
              { label: "Dokter perujuk", value: pl.rujukan.dokter_perujuk ?? "-" },
              { label: "Tanggal rujukan", value: tanggalJam(pl.rujukan.tanggal_rujukan) },
              { label: "No. rujukan BPJS", value: pl.rujukan.no_rujukan_bpjs ?? "-" },
              { label: "Transportasi · pendamping", value: `${pl.rujukan.transportasi ?? "-"} · ${pl.rujukan.pendamping ?? "-"}` },
            ]}
          />
          {(["ringkasan_klinis", "pemeriksaan_penunjang", "terapi", "kondisi_saat_dirujuk"] as const).map((k) =>
            pl.rujukan[k] ? (
              <div key={k}>
                <p className="text-xs font-semibold uppercase text-muted">{k.replace(/_/g, " ")}</p>
                <p className="whitespace-pre-wrap text-sm">{pl.rujukan[k]}</p>
              </div>
            ) : null,
          )}
          {data.rujukan_id && data.no_rujukan && (
            <p className="text-sm">
              Rujukan lokal: <span className="font-mono">{data.no_rujukan}</span>
            </p>
          )}
          {menungguMasuk && kelola && (
            <Card>
              <p className="mb-2 text-sm font-semibold">Pasien di RS ini</p>
              {kandidat.isLoading ? (
                <Spinner />
              ) : kandidat.data?.length ? (
                <div className="mb-3 space-y-1">
                  {kandidat.data.map((k) => (
                    <Radio
                      key={k.id}
                      name="kandidat"
                      checked={pasienId === k.id}
                      onChange={() => setPasienId(k.id)}
                      label={
                        <span className="text-sm">
                          {k.nama} · {k.no_rm} · {tanggal(k.tanggal_lahir)} {Number(k.cocok_nik) ? <Badge tone="success">NIK cocok</Badge> : Number(k.cocok_bpjs) ? <Badge tone="info">BPJS cocok</Badge> : <Badge tone="neutral">Nama & tgl lahir</Badge>}
                        </span>
                      }
                    />
                  ))}
                </div>
              ) : (
                <p className="mb-3 text-sm text-muted">Tidak ada pasien yang cocok. Cari manual atau daftarkan pasien baru.</p>
              )}
              <Field label="Atau cari pasien">
                <Combobox endpoint="/pasien/options" value={pasienId} onChange={(v) => setPasienId(v as number | null)} placeholder="Ketik nama / No. RM…" minChars={2} />
              </Field>
              <p className="mt-2 text-xs text-muted">
                Belum terdaftar? <Link href="/pasien" className="text-primary-600 underline">Daftarkan pasien</Link> lalu kembali ke sini.
              </p>
            </Card>
          )}
        </div>
      ) : null}
    </Drawer>
  );
}

function DaftarRujukan({ arah }: { arah: "MASUK" | "KELUAR" }) {
  const [status, setStatus] = useState(arah === "MASUK" ? "MENUNGGU" : "");
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState<number | null>(null);
  const { data, isLoading, error, refetch } = useRujukanGrup({ arah, status, page });
  const columns: Column<RujukanGrup>[] = [
    { key: "pasien", header: "Pasien", cell: (r) => <div><p className="font-medium">{r.pasien_nama ?? "-"}</p><p className="text-xs text-muted">{[r.diagnosa_kode, r.diagnosa_teks].filter(Boolean).join(" ") || "-"}</p></div> },
    { key: "mitra", header: arah === "MASUK" ? "Dari RS" : "Ke RS", cell: (r) => `${r.mitra_nama ?? ""} (${r.mitra_kode})` },
    { key: "status", header: "Status", cell: (r) => <Badge tone={TONE_STATUS[r.status]}>{r.status}</Badge> },
    { key: "kirim", header: "Pengiriman", hideOnMobile: true, cell: (r) => (r.kirim_status ? <Badge tone={r.kirim_status === "GAGAL" ? "danger" : r.kirim_status === "MENUNGGU" ? "warning" : "success"}>{r.kirim_status}</Badge> : "—") },
    { key: "waktu", header: "Waktu", hideOnMobile: true, cell: (r) => relatif(r.created_at) },
  ];
  return (
    <div className="space-y-4">
      <Field label="Status" className="w-48">
        <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} options={[{ value: "", label: "Semua" }, { value: "MENUNGGU", label: "Menunggu" }, { value: "DITERIMA", label: "Diterima" }, { value: "DITOLAK", label: "Ditolak" }, { value: "BATAL", label: "Batal" }]} />
      </Field>
      <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} error={error ? (error as Error).message : null} onRetry={() => void refetch()} onRowClick={(r) => setDetail(r.id)} empty={arah === "MASUK" ? "Belum ada rujukan masuk dari RS grup" : "Belum ada rujukan dikirim ke RS grup"} />
      <Pagination meta={data?.meta} onPageChange={setPage} />
      <DetailRujukan id={detail} onClose={() => setDetail(null)} />
    </div>
  );
}

export function GrupRsRujukanPage() {
  const { can } = useAuth();
  const { data: konf, isLoading, error, refetch } = useKonfigurasi();
  const [tab, setTab] = useState("masuk");
  const [kirim, setKirim] = useState(false);
  if (isLoading) return <Spinner label="Memuat…" />;
  if (error || !konf) return <ErrorState message={(error as Error)?.message ?? "Gagal memuat"} onRetry={() => void refetch()} error={error} />;
  if (!konf.simpul) {
    return (
      <div className="space-y-5">
        <PageHeader title="Rujukan Grup" />
        <EmptyState icon={<Send />} title="Belum menjadi simpul layanan grup" description="Rujukan grup tersedia untuk anggota yang aktif, atau hub yang diatur ikut layanan." />
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <PageHeader
        title="Rujukan Grup"
        description={`Rujukan antar-RS dalam grup lewat hub — RS ini: ${konf.nama_rs ?? ""} (${konf.simpul}). Hanya ringkasan rujukan yang dipertukarkan.`}
        actions={
          can("rujukan.kelola") ? (
            <Button icon={<Send />} onClick={() => setKirim(true)}>
              Kirim rujukan
            </Button>
          ) : undefined
        }
      />
      <Card>
        <Tabs
          value={tab}
          onValueChange={setTab}
          items={[
            { value: "masuk", label: "Masuk", icon: <Inbox className="size-4" /> },
            { value: "keluar", label: "Keluar", icon: <Send className="size-4" /> },
          ]}
        >
          <TabPanel value="masuk" className="pt-4">
            <DaftarRujukan arah="MASUK" />
          </TabPanel>
          <TabPanel value="keluar" className="pt-4">
            <DaftarRujukan arah="KELUAR" />
          </TabPanel>
        </Tabs>
      </Card>
      <KirimModal open={kirim} onClose={() => setKirim(false)} />
    </div>
  );
}
