"use client";

/**
 * KESIAPSIAGAAN BENCANA RS (Permenkes 1/2026 Ps. 103–105):
 *   Kejadian & korban : aktivasi kejadian bencana + REGISTRASI CEPAT KORBAN MASSAL (tanpa identitas →
 *                       pasien sementara + kunjungan IGD), rekap triase & disposisi
 *   Rencana           : rencana penanggulangan bencana RS (HVA, struktur komando, sumber daya), pengesahan
 *   Simulasi          : jadwal & laporan simulasi berkala (≥ 1× setahun)
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ClipboardCheck, FileText, Plus, Siren, Trash2, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, tanggalJam, toInputDate, toInputDateTime } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { LampiranPanel } from "@/components/media/lampiran-panel";
import { DISPOSISI, TRIASE, opsiDari, useAksi } from "./api";

const K = "mfk-bencana";
/** YYYY-MM-DD 365 hari lalu (Permenkes 1/2026 Ps. 103 ayat 5: kesiapsiagaan ≥ 1× setahun). */
const setahunLalu = () => toInputDate(new Date(Date.now() - 365 * 86_400_000));
type Korban = { id: number; no_urut: number; no_tag: string; triase: string; jenis_kelamin: string; perkiraan_umur: number; ciri_ciri: string | null; status_registrasi: string; macet: number; pasien_id: number | null; no_rm: string | null; pasien_nama: string | null; teridentifikasi: number; kunjungan_id: number | null; no_registrasi: string | null; kunjungan_status: string | null; disposisi: string; catatan: string | null };
type Kejadian = { id: number; kode: string; nama: string; jenis_ancaman: string; lokasi: string | null; mulai_at: string; selesai_at: string | null; status: "AKTIF" | "SELESAI"; unit_igd_nama: string; penjamin_nama: string; jumlah_korban: number; korban?: Korban[]; rekap_triase?: Record<string, number>; rekap_disposisi?: Record<string, number>; ringkasan_akhir: string | null };
type Hva = { ancaman: string; kategori: string; probabilitas: number; dampak_manusia: number; dampak_properti: number; dampak_layanan: number; kesiapan: number; skor?: number };
type Rencana = { id: number; judul: string; versi: string; status: string; tanggal_pengesahan: string | null; disahkan_oleh: string | null; berlaku_sampai: string | null; ringkasan: string | null; hva: Hva[]; komando: { jabatan: string; nama: string; telepon?: string | null; cadangan?: string | null }[]; sumber_daya: string | null; prosedur: string | null; kedaluwarsa: boolean };
type Simulasi = { id: number; judul: string; jenis_ancaman: string; metode: string; tanggal_rencana: string; status: string; waktu_pelaksanaan: string | null; peserta_jumlah: number | null; nilai: string | null; temuan: string | null; rekomendasi: string | null; rencana_judul: string | null };

const STATUS_RENCANA = { DRAFT: { label: "Draf", tone: "warning" as const }, DISAHKAN: { label: "Disahkan", tone: "success" as const }, DICABUT: { label: "Dicabut", tone: "neutral" as const } };
const STATUS_SIM = { TERJADWAL: { label: "Terjadwal", tone: "info" as const }, TERLAKSANA: { label: "Terlaksana", tone: "success" as const }, BATAL: { label: "Batal", tone: "neutral" as const } };

// ========================================================================== KEJADIAN & KORBAN
type FormKorban = { triase: string; jenis_kelamin: string; perkiraan_umur: number | ""; ciri_ciri: string; no_tag: string };
const korbanKosong = (): FormKorban => ({ triase: "KUNING", jenis_kelamin: "L", perkiraan_umur: "", ciri_ciri: "", no_tag: "" });

function KejadianDrawer({ id, onClose, kelola, korban }: { id: number | null; onClose: () => void; kelola: boolean; korban: boolean }) {
  const { data: k, isLoading, error, refetch } = useQuery({ queryKey: [K, "kejadian", id], queryFn: () => api.get<Kejadian>(`/mfk/bencana/kejadian/${id}`), enabled: Boolean(id), refetchInterval: 15_000 });
  const aksi = useAksi(K);
  const confirm = useConfirm();
  const [baris, setBaris] = useState<FormKorban[]>([korbanKosong()]);
  const [cara, setCara] = useState("AMBULANS");
  const [errUmur, setErrUmur] = useState<Record<number, string>>({});
  const daftar = async () => {
    const terisi = (b: FormKorban) => b.perkiraan_umur !== "" || b.ciri_ciri || b.no_tag;
    const isi = baris.filter(terisi);
    // Tandai SEMUA baris yang umurnya kosong/tidak wajar sekaligus.
    const salah: Record<number, string> = {};
    baris.forEach((b, i) => {
      if (!terisi(b) && !(i === 0 && !isi.length)) return;
      const u = b.perkiraan_umur;
      if (u === "") salah[i] = "Perkiraan umur wajib diisi";
      else if (!Number.isInteger(u)) salah[i] = "Umur harus bilangan bulat (tahun)";
      else if (u < 0 || u > 120) salah[i] = "Umur 0–120 tahun";
    });
    setErrUmur(salah);
    if (Object.keys(salah).length) return toast.error(isi.length ? "Periksa perkiraan umur yang ditandai" : "Isi minimal satu korban (perkiraan umur)");
    try {
      const r = (await aksi.mutateAsync({ path: `/mfk/bencana/kejadian/${id}/korban`, body: { cara_masuk: cara, korban: isi.map((b) => ({ ...b, no_tag: b.no_tag || null })) } })) as { berhasil: { no_tag: string; no_registrasi: string }[]; gagal: { baris: number; pesan: string }[] };
      toast.success(`${r.berhasil.length} korban terdaftar di IGD`, { description: r.berhasil.map((b) => `${b.no_tag} → ${b.no_registrasi}`).join(", ") });
      if (r.gagal.length) toast.error(`${r.gagal.length} gagal`, { description: r.gagal.map((g) => `Baris ${g.baris}: ${g.pesan}`).join("\n") });
      setBaris([korbanKosong()]);
    } catch (e) {
      toastGagal(e);
    }
  };
  const ubahKorban = async (kid: number, body: Record<string, unknown>) => {
    try {
      await aksi.mutateAsync({ method: "patch", path: `/mfk/bencana/korban/${kid}`, body });
    } catch (e) {
      toastGagal(e);
    }
  };
  const tutup = async () => {
    const ok = await confirm({ title: "Akhiri kejadian bencana?", description: "Registrasi korban baru ditutup.", reason: true, reasonLabel: "Ringkasan penanganan", reasonMinLength: 5 });
    if (!ok || ok === true) return;
    try {
      await aksi.mutateAsync({ path: `/mfk/bencana/kejadian/${id}/selesai`, body: { ringkasan_akhir: ok.reason } });
      toast.success("Kejadian diakhiri");
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Drawer open={id !== null} onOpenChange={(o) => !o && onClose()} width="max-w-5xl" title={k ? `${k.kode} — ${k.nama}` : "Kejadian bencana"} description={k ? `${k.jenis_ancaman} · mulai ${tanggalJam(k.mulai_at)}` : undefined}>
      {isLoading ? <Skeleton className="h-64" /> : error || !k ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {Object.entries(TRIASE).map(([kode, t]) => (
              <Card key={kode}><Badge tone={t.tone}>{kode}</Badge><p className="mt-1 text-2xl font-bold">{angka(k.rekap_triase?.[kode] ?? 0)}</p><p className="text-xs text-muted">{t.label}</p></Card>
            ))}
          </div>
          <DescList items={[
            { label: "Status", value: <Badge tone={k.status === "AKTIF" ? "danger" : "neutral"}>{k.status === "AKTIF" ? "Aktif" : "Selesai"}</Badge> },
            { label: "IGD tujuan / cara bayar", value: `${k.unit_igd_nama} · ${k.penjamin_nama}` },
            { label: "Disposisi", value: Object.entries(k.rekap_disposisi ?? {}).map(([d, n]) => `${DISPOSISI[d]} ${n}`).join(" · ") || "-" },
            ...(k.ringkasan_akhir ? [{ label: "Ringkasan akhir", value: k.ringkasan_akhir }] : []),
          ]} />
          {k.status === "AKTIF" && korban && (
            <Card>
              <CardHeader title="Registrasi cepat korban" description="Korban tanpa identitas didaftarkan sebagai pasien sementara (KORBAN <kode> <no>) + kunjungan IGD. Lengkapi identitas di Data Pasien setelah teridentifikasi (gabungkan bila pasien lama)." icon={<UserPlus />} />
              <Field label="Cara datang" className="mb-3 w-56">
                <Select value={cara} onChange={(e) => setCara(e.target.value)} options={[{ value: "AMBULANS", label: "Ambulans" }, { value: "DATANG_SENDIRI", label: "Datang sendiri" }, { value: "DIANTAR_POLISI", label: "Diantar polisi" }, { value: "RUJUKAN_FKRTL", label: "Rujukan RS lain" }, { value: "RUJUKAN_FKTP", label: "Rujukan FKTP" }]} />
              </Field>
              {baris.map((b, i) => (
                <div key={i} className="mb-2 grid gap-2 rounded-xl border border-border p-2 sm:grid-cols-[9rem_6rem_6rem_1fr_8rem_auto]">
                  <Select aria-label="Triase" value={b.triase} onChange={(e) => setBaris(baris.map((x, j) => (j === i ? { ...x, triase: e.target.value } : x)))} options={Object.keys(TRIASE).map((t) => ({ value: t, label: t }))} />
                  <Select aria-label="Jenis kelamin" value={b.jenis_kelamin} onChange={(e) => setBaris(baris.map((x, j) => (j === i ? { ...x, jenis_kelamin: e.target.value } : x)))} options={[{ value: "L", label: "L" }, { value: "P", label: "P" }]} />
                  <AngkaInput bulat aria-label={`Perkiraan umur korban ${i + 1}`} placeholder="Umur" invalid={Boolean(errUmur[i]) || undefined} value={b.perkiraan_umur} onChange={(v) => { setBaris(baris.map((x, j) => (j === i ? { ...x, perkiraan_umur: v } : x))); if (errUmur[i]) setErrUmur({ ...errUmur, [i]: "" }); }} trailing="th" />
                  <Input aria-label="Ciri-ciri" placeholder="Ciri fisik / pakaian" maxLength={255} value={b.ciri_ciri} onChange={(e) => setBaris(baris.map((x, j) => (j === i ? { ...x, ciri_ciri: e.target.value } : x)))} />
                  <Input aria-label="No. tag" placeholder="No. tag (opsional)" maxLength={30} value={b.no_tag} onChange={(e) => setBaris(baris.map((x, j) => (j === i ? { ...x, no_tag: e.target.value.toUpperCase() } : x)))} />
                  <Button size="icon" variant="ghost" aria-label="Hapus baris" disabled={baris.length === 1} onClick={() => { setBaris(baris.filter((_, j) => j !== i)); setErrUmur({}); }}><Trash2 /></Button>
                  {errUmur[i] && <p className="text-xs text-danger sm:col-span-6" role="alert">Korban {i + 1}: {errUmur[i]}</p>}
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" icon={<Plus />} disabled={baris.length >= 30} onClick={() => setBaris([...baris, korbanKosong()])}>Tambah korban</Button>
                <Button className="ml-auto" icon={<UserPlus />} loading={aksi.isPending} onClick={daftar}>Daftarkan ke IGD</Button>
              </div>
            </Card>
          )}
          <Card padded={false}>
            <DataTable
              columns={[
                { key: "t", header: "Tag", cell: (r: Korban) => <div><p className="font-mono font-semibold">{r.no_tag}</p><Badge tone={TRIASE[r.triase].tone}>{r.triase}</Badge></div> },
                { key: "p", header: "Pasien", cell: (r) => (r.pasien_id ? <div><Link className="font-semibold text-primary hover:underline" href={`/pasien/${r.pasien_id}`}>{r.pasien_nama}</Link><p className="text-xs text-muted">RM {r.no_rm} · {r.jenis_kelamin} ±{r.perkiraan_umur} th {r.teridentifikasi ? "· teridentifikasi" : ""}</p></div> : <Badge tone={r.macet ? "danger" : "warning"}>{r.macet ? "Registrasi macet" : "Sedang didaftarkan"}</Badge>) },
                { key: "c", header: "Ciri", cell: (r) => r.ciri_ciri ?? "-", hideOnMobile: true },
                { key: "k", header: "Kunjungan", cell: (r) => r.no_registrasi ?? "-", hideOnMobile: true },
                {
                  key: "d", header: "Disposisi", cell: (r) => r.status_registrasi === "TERDAFTAR" && korban ? (
                    <Select aria-label="Disposisi" value={r.disposisi} onChange={(e) => ubahKorban(r.id, { disposisi: e.target.value })} options={opsiDari(DISPOSISI)} />
                  ) : r.macet ? (
                    <Button size="sm" variant="danger-ghost" onClick={async () => { try { await aksi.mutateAsync({ method: "delete", path: `/mfk/bencana/korban/${r.id}` }); toast.success("Dihapus"); } catch (e) { toastGagal(e); } }}>Hapus</Button>
                  ) : DISPOSISI[r.disposisi],
                },
              ]}
              rows={k.korban}
              rowKey={(r) => r.id}
              empty={<EmptyState icon={<Users />} title="Belum ada korban terdaftar" />}
            />
          </Card>
          {kelola && k.status === "AKTIF" && <Button variant="danger-ghost" onClick={tutup}>Akhiri kejadian</Button>}
        </div>
      )}
    </Drawer>
  );
}

function KejadianTab({ kelola, korban }: { kelola: boolean; korban: boolean }) {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: [K, "kejadian-list"], queryFn: () => api.get<Kejadian[]>("/mfk/bencana/kejadian") });
  const aksi = useAksi(K);
  const [id, setId] = useState<number | null>(null);
  const [form, setForm] = useState<{ nama: string; jenis_ancaman: string; lokasi: string; mulai_at: string; unit_igd_id: number | null; penjamin_id: number | null } | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  const aktifkan = async () => {
    if (!form) return;
    const salah: Record<string, string> = {};
    if (!form.nama.trim()) salah.nama = "Nama kejadian wajib diisi";
    if (!form.jenis_ancaman.trim()) salah.jenis_ancaman = "Jenis ancaman wajib diisi";
    if (!form.mulai_at) salah.mulai_at = "Waktu mulai wajib diisi";
    if (!form.unit_igd_id) salah.unit_igd_id = "IGD tujuan wajib dipilih";
    if (!form.penjamin_id) salah.penjamin_id = "Cara bayar bawaan wajib dipilih";
    setErr(salah);
    if (Object.keys(salah).length) return toast.error("Lengkapi isian yang ditandai");
    try {
      const k = (await aksi.mutateAsync({ path: "/mfk/bencana/kejadian", body: form })) as Kejadian;
      toast.success(`Kejadian ${k.kode} diaktifkan`);
      setForm(null);
      setId(k.id);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  const aktif = (data ?? []).filter((k) => k.status === "AKTIF");
  return (
    <div className="space-y-5">
      {aktif.length > 0 && <Alert tone="danger" title="Kejadian bencana aktif">{aktif.map((k) => `${k.kode} ${k.nama} (${k.jumlah_korban} korban)`).join(" · ")}</Alert>}
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <p className="text-sm text-muted">Aktivasi kode bencana/korban massal membuka registrasi cepat korban di IGD.</p>
          {kelola && <Button className="ml-auto" icon={<Siren />} onClick={() => { setErr({}); setForm({ nama: "", jenis_ancaman: "", lokasi: "", mulai_at: toInputDateTime(), unit_igd_id: null, penjamin_id: null }); }}>Aktifkan kejadian</Button>}
        </div>
        <DataTable
          columns={[
            { key: "k", header: "Kode", cell: (r: Kejadian) => <span className="font-mono font-semibold">{r.kode}</span> },
            { key: "n", header: "Kejadian", cell: (r) => <div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{r.jenis_ancaman}</p></div> },
            { key: "m", header: "Mulai", cell: (r) => tanggalJam(r.mulai_at), hideOnMobile: true },
            { key: "j", header: "Korban", align: "right", cell: (r) => angka(r.jumlah_korban) },
            { key: "s", header: "Status", cell: (r) => <Badge tone={r.status === "AKTIF" ? "danger" : "neutral"}>{r.status === "AKTIF" ? "Aktif" : "Selesai"}</Badge> },
          ]}
          rows={data}
          rowKey={(r) => r.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={() => refetch()}
          onRowClick={(r) => setId(r.id)}
          empty={<EmptyState icon={<Siren />} title="Belum ada kejadian bencana" />}
        />
      </Card>
      <KejadianDrawer id={id} onClose={() => setId(null)} kelola={kelola} korban={korban} />
      <Modal open={Boolean(form)} onOpenChange={(o) => !o && setForm(null)} title="Aktifkan kejadian bencana" footer={<><Button variant="ghost" onClick={() => setForm(null)}>Batal</Button><Button loading={aksi.isPending} onClick={aktifkan}>Aktifkan</Button></>}>
        {form && (
          <FormGrid cols={2}>
            <Field label="Nama kejadian" required error={err.nama} className="sm:col-span-2"><Input value={form.nama} maxLength={200} onChange={(e) => setForm({ ...form, nama: e.target.value })} /></Field>
            <Field label="Jenis ancaman" required error={err.jenis_ancaman}><Input value={form.jenis_ancaman} maxLength={100} onChange={(e) => setForm({ ...form, jenis_ancaman: e.target.value })} placeholder="mis. kecelakaan massal" /></Field>
            <Field label="Mulai" required error={err.mulai_at}><Input type="datetime-local" value={form.mulai_at} max={toInputDateTime()} onChange={(e) => setForm({ ...form, mulai_at: e.target.value })} /></Field>
            <Field label="Lokasi kejadian" className="sm:col-span-2"><Input value={form.lokasi} maxLength={255} onChange={(e) => setForm({ ...form, lokasi: e.target.value })} /></Field>
            <Field label="IGD tujuan" required error={err.unit_igd_id}><Combobox<number> endpoint="/master/unit/options" params={{ jenis: "IGD" }} value={form.unit_igd_id} onChange={(v) => setForm({ ...form, unit_igd_id: v })} /></Field>
            <Field label="Cara bayar bawaan" required error={err.penjamin_id}><Combobox<number> endpoint="/master/penjamin/options" value={form.penjamin_id} onChange={(v) => setForm({ ...form, penjamin_id: v })} /></Field>
          </FormGrid>
        )}
      </Modal>
    </div>
  );
}

// ========================================================================== RENCANA
const hvaKosong = (): Hva => ({ ancaman: "", kategori: "ALAM", probabilitas: 1, dampak_manusia: 1, dampak_properti: 1, dampak_layanan: 1, kesiapan: 1 });
const SKALA = [0, 1, 2, 3].map((n) => ({ value: String(n), label: String(n) }));

function RencanaTab({ kelola }: { kelola: boolean }) {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: [K, "rencana"], queryFn: () => api.get<Rencana[]>("/mfk/bencana/rencana") });
  const aksi = useAksi(K);
  const [edit, setEdit] = useState<(Omit<Rencana, "id" | "status" | "tanggal_pengesahan" | "disahkan_oleh" | "berlaku_sampai" | "kedaluwarsa"> & { id: number | null; status: string }) | null>(null);
  const [sah, setSah] = useState<{ id: number; tanggal_pengesahan: string; disahkan_oleh: string; berlaku_sampai: string } | null>(null);
  const [lihat, setLihat] = useState<Rencana | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  const [errSah, setErrSah] = useState<Record<string, string>>({});
  const simpan = async () => {
    if (!edit) return;
    // Semua kolom diperiksa sekaligus (termasuk tiap baris HVA & komando) → pesan per kolom/baris.
    const salah: Record<string, string> = {};
    if (!edit.judul.trim()) salah.judul = "Judul rencana wajib diisi";
    if (!edit.versi.trim()) salah.versi = "Versi wajib diisi";
    edit.hva.forEach((h, i) => {
      if (!h.ancaman.trim()) salah[`hva.${i}.ancaman`] = "Nama ancaman wajib diisi";
    });
    edit.komando.forEach((c, i) => {
      if (!c.jabatan.trim()) salah[`komando.${i}.jabatan`] = "Jabatan wajib diisi";
      if (!c.nama.trim()) salah[`komando.${i}.nama`] = "Nama petugas wajib diisi";
    });
    setErr(salah);
    if (Object.keys(salah).length) return toast.error("Lengkapi isian yang ditandai");
    const body = { judul: edit.judul, versi: edit.versi, ringkasan: edit.ringkasan, hva: edit.hva.map((h) => ({ ancaman: h.ancaman, kategori: h.kategori, probabilitas: h.probabilitas, dampak_manusia: h.dampak_manusia, dampak_properti: h.dampak_properti, dampak_layanan: h.dampak_layanan, kesiapan: h.kesiapan })), komando: edit.komando, sumber_daya: edit.sumber_daya, prosedur: edit.prosedur };
    try {
      await aksi.mutateAsync(edit.id ? { method: "patch", path: `/mfk/bencana/rencana/${edit.id}`, body } : { path: "/mfk/bencana/rencana", body });
      toast.success("Rencana tersimpan");
      setEdit(null);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  const sahkan = async () => {
    if (!sah) return;
    const salah: Record<string, string> = {};
    if (!sah.tanggal_pengesahan) salah.tanggal_pengesahan = "Tanggal pengesahan wajib diisi";
    else if (sah.tanggal_pengesahan > toInputDate()) salah.tanggal_pengesahan = "Tanggal tidak boleh melebihi hari ini";
    if (!sah.disahkan_oleh.trim()) salah.disahkan_oleh = "Nama pejabat pengesah wajib diisi";
    if (!sah.berlaku_sampai) salah.berlaku_sampai = "Isi batas tinjauan ulang";
    else if (sah.tanggal_pengesahan && sah.berlaku_sampai <= sah.tanggal_pengesahan) salah.berlaku_sampai = "Batas tinjauan harus sesudah tanggal pengesahan";
    setErrSah(salah);
    if (Object.keys(salah).length) return toast.error("Lengkapi isian yang ditandai");
    try {
      await aksi.mutateAsync({ path: `/mfk/bencana/rencana/${sah.id}/sahkan`, body: { ...sah, disahkan_oleh: sah.disahkan_oleh.trim() } });
      toast.success("Rencana disahkan — versi sebelumnya dicabut");
      setSah(null);
    } catch (e) {
      toastGagal(e, { setFields: setErrSah });
    }
  };
  /** Pesan galat baris (HVA / komando) digabung di bawah baris. */
  const pesanBaris = (awalan: string, i: number, kolom: string[]) => kolom.map((k) => err[`${awalan}.${i}.${k}`]).filter(Boolean).join(" · ");
  return (
    <div className="space-y-5">
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <p className="text-sm text-muted">Rencana penanggulangan bencana RS (Permenkes 1/2026 Ps. 105 huruf b) — hanya satu versi berlaku.</p>
          {kelola && <Button className="ml-auto" icon={<Plus />} onClick={() => { setErr({}); setEdit({ id: null, status: "DRAFT", judul: "Rencana Penanggulangan Bencana Rumah Sakit", versi: "1.0", ringkasan: "", hva: [hvaKosong()], komando: [{ jabatan: "Komandan insiden", nama: "" }], sumber_daya: "", prosedur: "" }); }}>Rencana baru</Button>}
        </div>
        <DataTable
          columns={[
            { key: "j", header: "Rencana", cell: (r: Rencana) => <div><p className="font-semibold">{r.judul}</p><p className="text-xs text-muted">Versi {r.versi}</p></div> },
            { key: "s", header: "Status", cell: (r) => <div className="flex gap-1"><StatusBadge status={r.status} map={STATUS_RENCANA} />{r.kedaluwarsa && <Badge tone="danger">Perlu ditinjau</Badge>}</div> },
            { key: "t", header: "Disahkan", cell: (r) => (r.tanggal_pengesahan ? `${tanggal(r.tanggal_pengesahan)} · ${r.disahkan_oleh}` : "-"), hideOnMobile: true },
            { key: "b", header: "Tinjau ulang", cell: (r) => (r.berlaku_sampai ? tanggal(r.berlaku_sampai) : "-"), hideOnMobile: true },
          ]}
          rows={data}
          rowKey={(r) => r.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={() => refetch()}
          onRowClick={(r) => setLihat(r)}
          empty={<EmptyState icon={<FileText />} title="Belum ada rencana penanggulangan bencana" />}
        />
      </Card>
      <Drawer open={Boolean(lihat)} onOpenChange={(o) => !o && setLihat(null)} width="max-w-3xl" title={lihat ? `${lihat.judul} v${lihat.versi}` : ""}>
        {lihat && (
          <div className="space-y-5">
            {lihat.ringkasan && <p className="whitespace-pre-line text-sm">{lihat.ringkasan}</p>}
            <Card padded={false}>
              <CardHeader className="p-4 pb-0" title="Analisis kerentanan bahaya (HVA)" description="Skor risiko = probabilitas × rata-rata (dampak manusia, properti, layanan, kesiapan), skala 0–3." />
              <DataTable columns={[{ key: "a", header: "Ancaman", cell: (r: Hva) => r.ancaman }, { key: "k", header: "Kategori", cell: (r) => r.kategori, hideOnMobile: true }, { key: "s", header: "Skor risiko", align: "right", cell: (r) => <Badge tone={(r.skor ?? 0) >= 50 ? "danger" : (r.skor ?? 0) >= 25 ? "warning" : "success"}>{angka(r.skor ?? 0, 1)}%</Badge> }]} rows={lihat.hva} rowKey={(r) => r.ancaman} />
            </Card>
            <DescList cols={1} items={[
              { label: "Struktur komando", value: lihat.komando.map((c) => `${c.jabatan}: ${c.nama}${c.telepon ? ` (${c.telepon})` : ""}${c.cadangan ? ` · cadangan ${c.cadangan}` : ""}`).join("\n") || "-" },
              { label: "Sumber daya & kapasitas lonjakan", value: lihat.sumber_daya || "-" },
              { label: "Prosedur / kode darurat", value: lihat.prosedur || "-" },
            ]} />
            <LampiranPanel entitas="bencana_rencana" entitasId={lihat.id} title="Dokumen rencana (PDF) & lampiran" canUpload={kelola} accept="application/pdf,image/*" />
            {kelola && lihat.status === "DRAFT" && (
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => { setErr({}); setEdit({ ...lihat, ringkasan: lihat.ringkasan ?? "", sumber_daya: lihat.sumber_daya ?? "", prosedur: lihat.prosedur ?? "" }); setLihat(null); }}>Ubah</Button>
                <Button icon={<ClipboardCheck />} onClick={() => { setErrSah({}); setSah({ id: lihat.id, tanggal_pengesahan: toInputDate(), disahkan_oleh: "", berlaku_sampai: toInputDate(new Date(Date.now() + 365 * 86_400_000)) }); setLihat(null); }}>Sahkan</Button>
              </div>
            )}
          </div>
        )}
      </Drawer>
      <Modal open={Boolean(edit)} onOpenChange={(o) => !o && setEdit(null)} size="xl" title={edit?.id ? "Ubah rencana" : "Rencana penanggulangan bencana baru"} onSubmit={simpan} footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Simpan draf</Button></>}>
        {edit && (
          <div className="space-y-4">
            <FormGrid cols={2}>
              <Field label="Judul" required error={err.judul}><Input value={edit.judul} maxLength={200} onChange={(e) => setEdit({ ...edit, judul: e.target.value })} /></Field>
              <Field label="Versi" required error={err.versi}><Input value={edit.versi} maxLength={20} onChange={(e) => setEdit({ ...edit, versi: e.target.value })} /></Field>
              <Field label="Ringkasan" className="sm:col-span-2" error={err.ringkasan}><Textarea maxLength={10000} rows={2} value={edit.ringkasan ?? ""} onChange={(e) => setEdit({ ...edit, ringkasan: e.target.value })} /></Field>
            </FormGrid>
            <p className="text-sm font-semibold">Analisis kerentanan bahaya (skala 0–3; kesiapan 3 = paling tidak siap)</p>
            {edit.hva.map((h, i) => (
              <div key={i} className="grid gap-2 rounded-xl border border-border p-2 sm:grid-cols-[1fr_8rem_repeat(5,4.5rem)_auto]">
                <Input aria-label={`Ancaman baris ${i + 1}`} placeholder="Ancaman" invalid={Boolean(err[`hva.${i}.ancaman`]) || undefined} value={h.ancaman} maxLength={100} onChange={(e) => setEdit({ ...edit, hva: edit.hva.map((x, j) => (j === i ? { ...x, ancaman: e.target.value } : x)) })} />
                <Select aria-label="Kategori" value={h.kategori} onChange={(e) => setEdit({ ...edit, hva: edit.hva.map((x, j) => (j === i ? { ...x, kategori: e.target.value } : x)) })} options={[{ value: "ALAM", label: "Alam" }, { value: "TEKNOLOGI", label: "Teknologi" }, { value: "MANUSIA", label: "Manusia" }, { value: "BAHAN_BERBAHAYA", label: "Bahan berbahaya" }, { value: "KESEHATAN", label: "Kesehatan" }]} />
                {(["probabilitas", "dampak_manusia", "dampak_properti", "dampak_layanan", "kesiapan"] as const).map((kk) => (
                  <Select key={kk} aria-label={kk} title={kk.replace("_", " ")} value={String(h[kk])} onChange={(e) => setEdit({ ...edit, hva: edit.hva.map((x, j) => (j === i ? { ...x, [kk]: Number(e.target.value) } : x)) })} options={SKALA} />
                ))}
                <Button size="icon" variant="ghost" aria-label="Hapus" onClick={() => { setEdit({ ...edit, hva: edit.hva.filter((_, j) => j !== i) }); setErr({}); }}><Trash2 /></Button>
                {pesanBaris("hva", i, ["ancaman", "kategori", "probabilitas", "dampak_manusia", "dampak_properti", "dampak_layanan", "kesiapan"]) && <p className="text-xs text-danger sm:col-span-8" role="alert">Baris {i + 1}: {pesanBaris("hva", i, ["ancaman", "kategori", "probabilitas", "dampak_manusia", "dampak_properti", "dampak_layanan", "kesiapan"])}</p>}
              </div>
            ))}
            <p className="text-xs text-muted">Kolom angka: probabilitas · dampak manusia · dampak properti · dampak layanan · kesiapan.</p>
            <Button variant="outline" icon={<Plus />} onClick={() => setEdit({ ...edit, hva: [...edit.hva, hvaKosong()] })}>Tambah ancaman</Button>
            <p className="text-sm font-semibold">Struktur komando insiden</p>
            {edit.komando.map((c, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_9rem_1fr_auto]">
                <Input aria-label={`Jabatan baris ${i + 1}`} placeholder="Jabatan" invalid={Boolean(err[`komando.${i}.jabatan`]) || undefined} value={c.jabatan} maxLength={100} onChange={(e) => setEdit({ ...edit, komando: edit.komando.map((x, j) => (j === i ? { ...x, jabatan: e.target.value } : x)) })} />
                <Input aria-label={`Nama baris ${i + 1}`} placeholder="Nama" invalid={Boolean(err[`komando.${i}.nama`]) || undefined} value={c.nama} maxLength={150} onChange={(e) => setEdit({ ...edit, komando: edit.komando.map((x, j) => (j === i ? { ...x, nama: e.target.value } : x)) })} />
                <Input aria-label={`Telepon baris ${i + 1}`} placeholder="Telepon" invalid={Boolean(err[`komando.${i}.telepon`]) || undefined} value={c.telepon ?? ""} maxLength={30} onChange={(e) => setEdit({ ...edit, komando: edit.komando.map((x, j) => (j === i ? { ...x, telepon: e.target.value } : x)) })} />
                <Input aria-label="Cadangan" placeholder="Cadangan" value={c.cadangan ?? ""} maxLength={150} onChange={(e) => setEdit({ ...edit, komando: edit.komando.map((x, j) => (j === i ? { ...x, cadangan: e.target.value } : x)) })} />
                <Button size="icon" variant="ghost" aria-label="Hapus" onClick={() => { setEdit({ ...edit, komando: edit.komando.filter((_, j) => j !== i) }); setErr({}); }}><Trash2 /></Button>
                {pesanBaris("komando", i, ["jabatan", "nama", "telepon", "cadangan"]) && <p className="text-xs text-danger sm:col-span-5" role="alert">Baris {i + 1}: {pesanBaris("komando", i, ["jabatan", "nama", "telepon", "cadangan"])}</p>}
              </div>
            ))}
            <Button variant="outline" icon={<Plus />} onClick={() => setEdit({ ...edit, komando: [...edit.komando, { jabatan: "", nama: "" }] })}>Tambah jabatan</Button>
            <Field label="Sumber daya, kapasitas lonjakan, jalur evakuasi & titik kumpul" error={err.sumber_daya}><Textarea rows={3} maxLength={10000} value={edit.sumber_daya ?? ""} onChange={(e) => setEdit({ ...edit, sumber_daya: e.target.value })} /></Field>
            <Field label="Prosedur aktivasi/deaktivasi & kode darurat" error={err.prosedur}><Textarea rows={3} maxLength={10000} value={edit.prosedur ?? ""} onChange={(e) => setEdit({ ...edit, prosedur: e.target.value })} /></Field>
          </div>
        )}
      </Modal>
      <Modal open={Boolean(sah)} onOpenChange={(o) => !o && setSah(null)} title="Sahkan rencana" footer={<><Button variant="ghost" onClick={() => setSah(null)}>Batal</Button><Button loading={aksi.isPending} onClick={sahkan}>Sahkan</Button></>}>
        {sah && (
          <FormGrid cols={2}>
            <Field label="Tanggal pengesahan" required error={errSah.tanggal_pengesahan}><Input type="date" value={sah.tanggal_pengesahan} max={toInputDate()} onChange={(e) => setSah({ ...sah, tanggal_pengesahan: e.target.value })} /></Field>
            <Field label="Tinjau ulang paling lambat" required error={errSah.berlaku_sampai}><Input type="date" min={sah.tanggal_pengesahan || undefined} value={sah.berlaku_sampai} onChange={(e) => setSah({ ...sah, berlaku_sampai: e.target.value })} /></Field>
            <Field label="Disahkan oleh (nama & jabatan)" required error={errSah.disahkan_oleh} className="sm:col-span-2"><Input value={sah.disahkan_oleh} maxLength={150} onChange={(e) => setSah({ ...sah, disahkan_oleh: e.target.value })} /></Field>
          </FormGrid>
        )}
      </Modal>
    </div>
  );
}

// ========================================================================== SIMULASI
function SimulasiTab({ kelola }: { kelola: boolean }) {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: [K, "simulasi"], queryFn: () => api.get<{ rows: Simulasi[]; terakhir_terlaksana: string | null }>("/mfk/bencana/simulasi") });
  const aksi = useAksi(K);
  const [baru, setBaru] = useState<{ judul: string; jenis_ancaman: string; metode: string; tanggal_rencana: string; unit_terlibat: string; skenario: string } | null>(null);
  const [lap, setLap] = useState<{ id: number; waktu_pelaksanaan: string; peserta_jumlah: number | ""; waktu_respon_menit: number | ""; nilai: string; temuan: string; rekomendasi: string; tindak_lanjut: string } | null>(null);
  const [foto, setFoto] = useState<Simulasi | null>(null);
  const [errBaru, setErrBaru] = useState<Record<string, string>>({});
  const [errLap, setErrLap] = useState<Record<string, string>>({});
  const jadwalkan = async () => {
    if (!baru) return;
    // Semua kolom diperiksa sekaligus → pesan di bawah tiap kolom.
    const salah: Record<string, string> = {};
    if (!baru.judul.trim()) salah.judul = "Judul simulasi wajib diisi";
    if (!baru.jenis_ancaman.trim()) salah.jenis_ancaman = "Jenis ancaman wajib diisi";
    if (!baru.tanggal_rencana) salah.tanggal_rencana = "Tanggal rencana wajib diisi";
    setErrBaru(salah);
    if (Object.keys(salah).length) return toast.error("Lengkapi isian yang ditandai");
    try {
      await aksi.mutateAsync({ path: "/mfk/bencana/simulasi", body: baru });
      toast.success("Simulasi dijadwalkan");
      setBaru(null);
    } catch (e) {
      toastGagal(e, { setFields: setErrBaru });
    }
  };
  const simpanLaporan = async () => {
    if (!lap) return;
    const salah: Record<string, string> = {};
    if (!lap.waktu_pelaksanaan) salah.waktu_pelaksanaan = "Waktu pelaksanaan wajib diisi";
    else if (lap.waktu_pelaksanaan > toInputDateTime()) salah.waktu_pelaksanaan = "Waktu pelaksanaan tidak boleh melebihi waktu sekarang";
    const p = lap.peserta_jumlah;
    if (p === "") salah.peserta_jumlah = "Jumlah peserta wajib diisi";
    else if (!Number.isInteger(p)) salah.peserta_jumlah = "Jumlah peserta harus bilangan bulat";
    else if (p < 1) salah.peserta_jumlah = "Minimal 1 peserta";
    const w = lap.waktu_respon_menit;
    if (w !== "" && !Number.isInteger(w)) salah.waktu_respon_menit = "Waktu respons harus bilangan bulat (menit)";
    else if (w !== "" && w < 0) salah.waktu_respon_menit = "Waktu respons tidak boleh negatif";
    if (lap.temuan.trim().length < 5) salah.temuan = lap.temuan.trim() ? "Temuan minimal 5 karakter" : "Temuan wajib diisi";
    if (lap.rekomendasi.trim().length < 5) salah.rekomendasi = lap.rekomendasi.trim() ? "Rekomendasi minimal 5 karakter" : "Rekomendasi wajib diisi";
    setErrLap(salah);
    if (Object.keys(salah).length) return toast.error("Lengkapi isian yang ditandai");
    try {
      await aksi.mutateAsync({ path: `/mfk/bencana/simulasi/${lap.id}/laporan`, body: { ...lap, waktu_respon_menit: w === "" ? null : w } });
      toast.success("Laporan simulasi tersimpan");
      setLap(null);
    } catch (e) {
      toastGagal(e, { setFields: setErrLap });
    }
  };
  const lewatSetahun = !data?.terakhir_terlaksana || data.terakhir_terlaksana < setahunLalu();
  return (
    <div className="space-y-5">
      {data && lewatSetahun && <Alert tone="warning" title="Simulasi bencana">{data.terakhir_terlaksana ? `Simulasi terakhir ${tanggal(data.terakhir_terlaksana)} — lebih dari setahun.` : "Belum ada simulasi terlaksana."} Kesiapsiagaan (termasuk simulasi) diselenggarakan paling sedikit 1× setahun (Permenkes 1/2026 Ps. 103 ayat 5).</Alert>}
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <p className="text-sm text-muted">Simulasi berkala untuk mengevaluasi rencana penanggulangan bencana (Ps. 105 huruf c).</p>
          {kelola && <Button className="ml-auto" icon={<Plus />} onClick={() => { setErrBaru({}); setBaru({ judul: "", jenis_ancaman: "", metode: "FUNGSIONAL", tanggal_rencana: toInputDate(), unit_terlibat: "", skenario: "" }); }}>Jadwalkan simulasi</Button>}
        </div>
        <DataTable
          columns={[
            { key: "t", header: "Tanggal", cell: (r: Simulasi) => tanggal(r.waktu_pelaksanaan ?? r.tanggal_rencana) },
            { key: "j", header: "Simulasi", cell: (r) => <div><p className="font-semibold">{r.judul}</p><p className="text-xs text-muted">{r.jenis_ancaman} · {r.metode.toLowerCase().replace("_", " ")}</p></div> },
            { key: "n", header: "Penilaian", cell: (r) => (r.nilai ? <Badge tone={r.nilai === "BAIK" ? "success" : r.nilai === "CUKUP" ? "warning" : "danger"}>{r.nilai}</Badge> : "-"), hideOnMobile: true },
            { key: "s", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_SIM} /> },
            ...(kelola ? [{ key: "x", header: "", align: "right" as const, cell: (r: Simulasi) => r.status === "BATAL" ? null : <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); setErrLap({}); setLap({ id: r.id, waktu_pelaksanaan: toInputDateTime(), peserta_jumlah: r.peserta_jumlah ?? "", waktu_respon_menit: "", nilai: r.nilai ?? "CUKUP", temuan: r.temuan ?? "", rekomendasi: r.rekomendasi ?? "", tindak_lanjut: "" }); }}>Laporan</Button> }] : []),
          ]}
          rows={data?.rows}
          rowKey={(r) => r.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={() => refetch()}
          onRowClick={(r) => setFoto(r)}
          empty={<EmptyState icon={<ClipboardCheck />} title="Belum ada simulasi" />}
        />
      </Card>
      <Drawer open={Boolean(foto)} onOpenChange={(o) => !o && setFoto(null)} title={foto?.judul ?? ""}>
        {foto && (
          <div className="space-y-4">
            <DescList cols={1} items={[{ label: "Temuan", value: foto.temuan ?? "-" }, { label: "Rekomendasi", value: foto.rekomendasi ?? "-" }, { label: "Peserta", value: foto.peserta_jumlah ?? "-" }]} />
            <LampiranPanel entitas="bencana_simulasi" entitasId={foto.id} title="Daftar hadir, foto & laporan" canUpload={kelola} accept="application/pdf,image/*" />
          </div>
        )}
      </Drawer>
      <Modal open={Boolean(baru)} onOpenChange={(o) => !o && setBaru(null)} title="Jadwalkan simulasi" onSubmit={jadwalkan} footer={<><Button variant="ghost" onClick={() => setBaru(null)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Simpan</Button></>}>
        {baru && (
          <FormGrid cols={2}>
            <Field label="Judul" required error={errBaru.judul} className="sm:col-span-2"><Input value={baru.judul} maxLength={200} onChange={(e) => setBaru({ ...baru, judul: e.target.value })} /></Field>
            <Field label="Jenis ancaman" required error={errBaru.jenis_ancaman}><Input value={baru.jenis_ancaman} maxLength={100} onChange={(e) => setBaru({ ...baru, jenis_ancaman: e.target.value })} /></Field>
            <Field label="Metode" error={errBaru.metode}><Select value={baru.metode} onChange={(e) => setBaru({ ...baru, metode: e.target.value })} options={[{ value: "TABLETOP", label: "Tabletop" }, { value: "FUNGSIONAL", label: "Fungsional" }, { value: "SKALA_PENUH", label: "Skala penuh" }]} /></Field>
            <Field label="Tanggal rencana" required error={errBaru.tanggal_rencana}><Input type="date" value={baru.tanggal_rencana} onChange={(e) => setBaru({ ...baru, tanggal_rencana: e.target.value })} /></Field>
            <Field label="Unit terlibat" error={errBaru.unit_terlibat}><Input value={baru.unit_terlibat} maxLength={255} onChange={(e) => setBaru({ ...baru, unit_terlibat: e.target.value })} /></Field>
            <Field label="Skenario" error={errBaru.skenario} className="sm:col-span-2"><Textarea rows={3} maxLength={10000} value={baru.skenario} onChange={(e) => setBaru({ ...baru, skenario: e.target.value })} /></Field>
          </FormGrid>
        )}
      </Modal>
      <Modal open={Boolean(lap)} onOpenChange={(o) => !o && setLap(null)} size="lg" title="Laporan pelaksanaan simulasi" onSubmit={simpanLaporan} footer={<><Button variant="ghost" onClick={() => setLap(null)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Simpan</Button></>}>
        {lap && (
          <FormGrid cols={2}>
            <Field label="Waktu pelaksanaan" required error={errLap.waktu_pelaksanaan}><Input type="datetime-local" value={lap.waktu_pelaksanaan} max={toInputDateTime()} onChange={(e) => setLap({ ...lap, waktu_pelaksanaan: e.target.value })} /></Field>
            <Field label="Jumlah peserta" required error={errLap.peserta_jumlah}><AngkaInput bulat value={lap.peserta_jumlah} onChange={(v) => setLap({ ...lap, peserta_jumlah: v })} /></Field>
            <Field label="Waktu respons tim (menit)" error={errLap.waktu_respon_menit}><AngkaInput bulat value={lap.waktu_respon_menit} onChange={(v) => setLap({ ...lap, waktu_respon_menit: v })} /></Field>
            <Field label="Penilaian" required error={errLap.nilai}><Select value={lap.nilai} onChange={(e) => setLap({ ...lap, nilai: e.target.value })} options={[{ value: "BAIK", label: "Baik" }, { value: "CUKUP", label: "Cukup" }, { value: "KURANG", label: "Kurang" }]} /></Field>
            <Field label="Temuan" required error={errLap.temuan} className="sm:col-span-2"><Textarea rows={3} maxLength={10000} value={lap.temuan} onChange={(e) => setLap({ ...lap, temuan: e.target.value })} /></Field>
            <Field label="Rekomendasi" required error={errLap.rekomendasi} className="sm:col-span-2"><Textarea rows={2} maxLength={10000} value={lap.rekomendasi} onChange={(e) => setLap({ ...lap, rekomendasi: e.target.value })} /></Field>
            <Field label="Tindak lanjut" error={errLap.tindak_lanjut} className="sm:col-span-2"><Textarea rows={2} maxLength={10000} value={lap.tindak_lanjut} onChange={(e) => setLap({ ...lap, tindak_lanjut: e.target.value })} /></Field>
          </FormGrid>
        )}
      </Modal>
    </div>
  );
}

export function BencanaPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ tab: "kejadian" });
  const kelola = can("bencana.kelola");
  const lihat = can("bencana.lihat", "bencana.kelola");
  return (
    <div className="space-y-6">
      <PageHeader title="Kesiapsiagaan Bencana" description="Rencana penanggulangan bencana RS, simulasi berkala, dan registrasi cepat korban massal ke IGD (Permenkes 1/2026 Ps. 103–105, program Fasyankes Aman Bencana)." />
      <Tabs value={s.tab} onValueChange={(tab) => setS({ tab })} items={[
        { value: "kejadian", label: "Kejadian & korban", icon: <Siren /> },
        { value: "rencana", label: "Rencana bencana", icon: <FileText />, hidden: !lihat },
        { value: "simulasi", label: "Simulasi", icon: <ClipboardCheck />, hidden: !lihat },
      ]}>
        <TabPanel value="kejadian" className="pt-5"><KejadianTab kelola={kelola} korban={can("bencana.korban", "bencana.kelola")} /></TabPanel>
        <TabPanel value="rencana" className="pt-5"><RencanaTab kelola={kelola} /></TabPanel>
        <TabPanel value="simulasi" className="pt-5"><SimulasiTab kelola={kelola} /></TabPanel>
      </Tabs>
    </div>
  );
}
