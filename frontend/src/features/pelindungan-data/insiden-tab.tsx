"use client";

/**
 * REGISTER INSIDEN — kegagalan pelindungan data pribadi (UU 27/2022 Ps. 46; PP 33/2026).
 * Alur: Investigasi → Dipastikan (hitung mundur 3×24 jam) → notifikasi subjek data & lembaga
 * (+ laporan BSSN bila insiden siber) → Ditutup dengan pelajaran/tindak lanjut.
 * Bila hasil investigasi bukan kegagalan pelindungan data → "Bukan insiden" (wajib dasar kesimpulan).
 * Bukti (log, foto, surat) disimpan sebagai lampiran entitas `pdp_insiden`.
 */
import { useState } from "react";
import { toast } from "sonner";
import { BellRing, CheckCircle2, FileSearch, Pencil, Plus, Printer, ShieldAlert, Siren, XCircle } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggalJam, toInputDateTime } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, DescList } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { AngkaInput } from "@/components/ui/standar-input";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { LampiranPanel } from "@/components/media/lampiran-panel";
import {
  LABEL_JENIS_INSIDEN,
  LABEL_SUMBER_TEMUAN,
  STATUS_INSIDEN,
  TINGKAT,
  menitMenuju,
  teksSisa,
  useInsiden,
  useInsidenList,
  usePdpAction,
  usePengaturanPdp,
  useProsesorList,
  useSekarang,
  type Insiden,
} from "./api";

const TINGKAT_INSIDEN = ["RENDAH", "SEDANG", "TINGGI", "KRITIS"] as const;
const TERBUKA = ["DIPASTIKAN", "DITANGANI"];
const opsi = (m: Record<string, string>) => Object.entries(m).map(([value, label]) => ({ value, label }));
const daftar = (s: string) => s.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean);

/** Notifikasi wajib yang belum tercatat. */
function notifKurang(i: Insiden) {
  if (!i.wajib_notifikasi || !TERBUKA.includes(i.status)) return [];
  return [!i.notif_subjek_at && "subjek data", !i.notif_lembaga_at && "lembaga"].filter(Boolean) as string[];
}

/** Lencana hitung mundur 3×24 jam sejak insiden dipastikan. */
function TenggatNotifikasi({ i, sekarang }: { i: Insiden; sekarang: number }) {
  const kurang = notifKurang(i);
  if (!kurang.length) {
    if (i.wajib_notifikasi && TERBUKA.includes(i.status)) return <Badge tone="success">Notifikasi lengkap</Badge>;
    return <span className="text-xs text-muted">-</span>;
  }
  const sisa = menitMenuju(i.tenggat_notifikasi_at, sekarang);
  if (sisa === null) return <span className="text-xs text-muted">-</span>;
  return <Badge tone={sisa < 0 ? "danger" : sisa < 24 * 60 ? "warning" : "info"}>{teksSisa(sisa)}</Badge>;
}

// =============================================================================
// Form catat / ubah insiden
// =============================================================================
type Form = {
  judul: string; jenis: string; sumber_temuan: string; waktu_kejadian: string; waktu_diketahui: string; kronologi: string; kategori_data: string;
  data_spesifik: boolean; jumlah_subjek: number | ""; dampak: string; tingkat: string; prosesor_id: string; penahanan: string; pemulihan: string;
  wajib_notifikasi: boolean; alasan_tanpa_notifikasi: string;
};
const keInput = (v: string | null | undefined) => (v ? v.slice(0, 16).replace(" ", "T") : "");

function dariInsiden(i: Insiden | null): Form {
  return {
    judul: i?.judul ?? "",
    jenis: i?.jenis ?? "",
    sumber_temuan: i?.sumber_temuan ?? "LAPORAN_PETUGAS",
    waktu_kejadian: keInput(i?.waktu_kejadian),
    waktu_diketahui: i ? keInput(i.waktu_diketahui) : toInputDateTime(),
    kronologi: i?.kronologi ?? "",
    kategori_data: (i?.kategori_data ?? []).join("\n"),
    data_spesifik: Boolean(i?.data_spesifik),
    jumlah_subjek: i?.jumlah_subjek ?? "",
    dampak: i?.dampak ?? "",
    tingkat: i?.tingkat ?? "SEDANG",
    prosesor_id: i?.prosesor_id ? String(i.prosesor_id) : "",
    penahanan: i?.penahanan ?? "",
    pemulihan: i?.pemulihan ?? "",
    wajib_notifikasi: i ? Boolean(i.wajib_notifikasi) : true,
    alasan_tanpa_notifikasi: i?.alasan_tanpa_notifikasi ?? "",
  };
}

function InsidenForm({ awal, onClose, onSaved }: { awal: Insiden | null; onClose: () => void; onSaved?: (i: Insiden) => void }) {
  const act = usePdpAction();
  const { data: prosesor } = useProsesorList();
  const [f, setF] = useState<Form>(() => dariInsiden(awal));
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));
  const simpan = async () => {
    setErr({});
    const body = {
      ...f,
      jenis: f.jenis || undefined,
      waktu_kejadian: f.waktu_kejadian || null,
      kategori_data: daftar(f.kategori_data),
      jumlah_subjek: f.jumlah_subjek === "" ? null : f.jumlah_subjek,
      prosesor_id: f.prosesor_id ? Number(f.prosesor_id) : null,
      alasan_tanpa_notifikasi: f.wajib_notifikasi ? null : f.alasan_tanpa_notifikasi,
    };
    try {
      const out = (await act.mutateAsync(awal ? { method: "patch", path: `/pelindungan-data/insiden/${awal.id}`, body } : { path: "/pelindungan-data/insiden", body })) as Insiden;
      toast.success(awal ? "Insiden diperbarui" : `Insiden ${out.no_insiden} dicatat — segera investigasi & pastikan`);
      onSaved?.(out);
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Modal
      open
      onSubmit={simpan}
      onOpenChange={(o) => !o && onClose()}
      size="xl"
      title={awal ? `Ubah insiden ${awal.no_insiden}` : "Catat insiden pelindungan data"}
      description="Catat secepatnya walau informasi belum lengkap — tenggat notifikasi dihitung sejak insiden dipastikan."
      footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button type="submit" loading={act.isPending}>Simpan</Button></>}
    >
      <div className="space-y-6">
        <FormSection title="Kejadian">
          <FormGrid cols={3}>
            <Field label="Judul singkat" required error={err.judul} className="sm:col-span-3"><Input value={f.judul} maxLength={200} onChange={(e) => set({ judul: e.target.value })} placeholder="mis. Laptop berisi data pasien hilang" /></Field>
            <Field label="Jenis insiden" required error={err.jenis}><Select value={f.jenis} placeholder="Pilih…" onChange={(e) => set({ jenis: e.target.value })} options={opsi(LABEL_JENIS_INSIDEN)} /></Field>
            <Field label="Sumber temuan" error={err.sumber_temuan}><Select value={f.sumber_temuan} onChange={(e) => set({ sumber_temuan: e.target.value })} options={opsi(LABEL_SUMBER_TEMUAN)} /></Field>
            <Field label="Tingkat" error={err.tingkat}><Select value={f.tingkat} onChange={(e) => set({ tingkat: e.target.value })} options={TINGKAT_INSIDEN.map((t) => ({ value: t, label: TINGKAT[t].label }))} /></Field>
            <Field label="Waktu kejadian" error={err.waktu_kejadian} hint="Kosongkan bila belum diketahui"><Input type="datetime-local" value={f.waktu_kejadian} onChange={(e) => set({ waktu_kejadian: e.target.value })} /></Field>
            <Field label="Waktu diketahui" required error={err.waktu_diketahui}><Input type="datetime-local" value={f.waktu_diketahui} onChange={(e) => set({ waktu_diketahui: e.target.value })} /></Field>
            <Field label="Prosesor terkait" error={err.prosesor_id}><Select value={f.prosesor_id} placeholder="— tidak ada —" onChange={(e) => set({ prosesor_id: e.target.value })} options={(prosesor?.data ?? []).map((p) => ({ value: String(p.id), label: p.nama }))} /></Field>
            <Field label="Kronologi" required error={err.kronologi} className="sm:col-span-3"><Textarea rows={4} value={f.kronologi} onChange={(e) => set({ kronologi: e.target.value })} /></Field>
          </FormGrid>
        </FormSection>
        <FormSection title="Data & subjek terdampak">
          <FormGrid cols={3}>
            <Field label="Kategori data" hint="Satu per baris, mis. identitas, diagnosis" error={err.kategori_data}><Textarea rows={3} value={f.kategori_data} onChange={(e) => set({ kategori_data: e.target.value })} /></Field>
            <Field label="Perkiraan jumlah subjek" error={err.jumlah_subjek}><AngkaInput value={f.jumlah_subjek} onChange={(v) => set({ jumlah_subjek: v === "" ? "" : v })} /></Field>
            <div className="pt-6"><Checkbox checked={f.data_spesifik} onChange={(e) => set({ data_spesifik: e.target.checked })} label="Melibatkan data spesifik (kesehatan, biometrik, anak, keuangan)" /></div>
            <Field label="Dampak terhadap subjek data" error={err.dampak} className="sm:col-span-3"><Textarea rows={2} value={f.dampak} onChange={(e) => set({ dampak: e.target.value })} /></Field>
          </FormGrid>
        </FormSection>
        <FormSection title="Penanganan">
          <FormGrid>
            <Field label="Penahanan (containment)" error={err.penahanan}><Textarea rows={3} value={f.penahanan} onChange={(e) => set({ penahanan: e.target.value })} placeholder="mis. akun dinonaktifkan, perangkat dikunci jarak jauh" /></Field>
            <Field label="Pemulihan" error={err.pemulihan}><Textarea rows={3} value={f.pemulihan} onChange={(e) => set({ pemulihan: e.target.value })} /></Field>
          </FormGrid>
        </FormSection>
        <FormSection title="Kewajiban notifikasi (UU PDP Ps. 46)">
          <div className="space-y-3">
            <Checkbox checked={f.wajib_notifikasi} onChange={(e) => set({ wajib_notifikasi: e.target.checked })} label="Wajib notifikasi ke subjek data & lembaga paling lambat 3×24 jam sejak dipastikan" />
            {!f.wajib_notifikasi && (
              <Field label="Alasan tidak wajib notifikasi" required error={err.alasan_tanpa_notifikasi}>
                <Textarea rows={2} value={f.alasan_tanpa_notifikasi} onChange={(e) => set({ alasan_tanpa_notifikasi: e.target.value })} placeholder="mis. data terenkripsi kuat & kunci tidak ikut bocor" />
              </Field>
            )}
          </div>
        </FormSection>
      </div>
    </Modal>
  );
}

// =============================================================================
// Detail & alur
// =============================================================================
type Aksi = "pastikan" | "bukan" | "notif" | "tutup" | null;

function InsidenDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const { can } = useAuth();
  const sekarang = useSekarang();
  const { data: i, isLoading, error } = useInsiden(id);
  const { data: cfg } = usePengaturanPdp();
  const act = usePdpAction();
  const [ubah, setUbah] = useState(false);
  const [aksi, setAksi] = useState<Aksi>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  const [waktu, setWaktu] = useState(toInputDateTime());
  const [catatan, setCatatan] = useState("");
  const [notif, setNotif] = useState({ tujuan: "SUBJEK", cara: "", referensi: "" });
  const kelola = can("pdp.insiden");

  const buka = (a: Aksi) => {
    setErr({});
    setWaktu(toInputDateTime());
    setCatatan(a === "tutup" ? (i?.pelajaran ?? "") : "");
    if (a === "notif" && i) setNotif({ tujuan: !i.notif_subjek_at ? "SUBJEK" : !i.notif_lembaga_at ? "LEMBAGA" : "BSSN", cara: "", referensi: "" });
    setAksi(a);
  };
  const kirim = async (path: string, body: unknown, pesan: string) => {
    setErr({});
    try {
      await act.mutateAsync({ path, body });
      toast.success(pesan);
      setAksi(null);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };

  if (isLoading || !i) {
    return (
      <Drawer open onOpenChange={(o) => !o && onClose()} title="Insiden">
        {error ? <Alert tone="danger" title="Gagal memuat insiden">{String(error)}</Alert> : <Spinner className="py-16" />}
      </Drawer>
    );
  }

  const tertutup = ["DITUTUP", "BUKAN_INSIDEN"].includes(i.status);
  const kurang = notifKurang(i);
  const sisa = menitMenuju(i.tenggat_notifikasi_at, sekarang);
  const cetak = (tujuan: string) => window.open(`/cetak/notifikasi-insiden/${i.id}?tujuan=${tujuan}`, "_blank", "noopener");

  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      width="max-w-4xl"
      title={`${i.no_insiden} · ${i.judul}`}
      description={<span className="inline-flex flex-wrap items-center gap-2"><StatusBadge status={i.status} map={STATUS_INSIDEN} /><StatusBadge status={i.tingkat} map={TINGKAT} />{i.data_spesifik ? <Badge tone="danger">Data spesifik</Badge> : null}</span>}
      footer={
        kelola && !tertutup ? (
          <>
            <Button variant="outline" icon={<Pencil />} onClick={() => setUbah(true)}>Ubah data</Button>
            {i.status === "INVESTIGASI" && <Button variant="outline" icon={<XCircle />} onClick={() => buka("bukan")}>Bukan insiden</Button>}
            {i.status === "INVESTIGASI" && <Button variant="danger" icon={<ShieldAlert />} onClick={() => buka("pastikan")}>Pastikan insiden</Button>}
            {TERBUKA.includes(i.status) && <Button variant="outline" icon={<BellRing />} onClick={() => buka("notif")}>Catat notifikasi</Button>}
            {TERBUKA.includes(i.status) && <Button icon={<CheckCircle2 />} onClick={() => buka("tutup")}>Tutup insiden</Button>}
          </>
        ) : undefined
      }
    >
      <div className="space-y-6">
        {kurang.length > 0 && sisa !== null && (
          <Alert tone={sisa < 0 ? "danger" : "warning"} title={sisa < 0 ? `Tenggat notifikasi terlewati (${teksSisa(sisa)})` : `Sisa waktu notifikasi: ${teksSisa(sisa)}`}>
            Belum dinotifikasi: {kurang.join(" & ")}. Tenggat {tanggalJam(i.tenggat_notifikasi_at)} (3×24 jam sejak dipastikan {tanggalJam(i.waktu_dipastikan)}).
          </Alert>
        )}
        {i.status === "INVESTIGASI" && (
          <Alert tone="info" title="Tahap investigasi">
            Kumpulkan bukti dan tentukan apakah benar terjadi kegagalan pelindungan data. Hitung mundur 3×24 jam dimulai sejak insiden <b>dipastikan</b>.
          </Alert>
        )}

        <FormSection title="Ringkasan">
          <DescList
            cols={3}
            items={[
              { label: "Jenis", value: LABEL_JENIS_INSIDEN[i.jenis] ?? i.jenis },
              { label: "Sumber temuan", value: LABEL_SUMBER_TEMUAN[i.sumber_temuan] ?? i.sumber_temuan },
              { label: "Prosesor terkait", value: i.prosesor_nama },
              { label: "Waktu kejadian", value: tanggalJam(i.waktu_kejadian) },
              { label: "Waktu diketahui", value: tanggalJam(i.waktu_diketahui) },
              { label: "Waktu dipastikan", value: tanggalJam(i.waktu_dipastikan) },
              { label: "Kategori data", value: (i.kategori_data ?? []).join(", ") },
              { label: "Jumlah subjek", value: i.jumlah_subjek === null ? "-" : angka(i.jumlah_subjek) },
              { label: "Dicatat oleh", value: `${i.dibuat_nama ?? "-"} · ${tanggalJam(i.created_at)}` },
            ]}
          />
          <DescList
            cols={1}
            items={[
              { label: "Kronologi", value: <span className="whitespace-pre-wrap">{i.kronologi}</span> },
              { label: "Dampak", value: i.dampak && <span className="whitespace-pre-wrap">{i.dampak}</span> },
              { label: "Penahanan", value: i.penahanan && <span className="whitespace-pre-wrap">{i.penahanan}</span> },
              { label: "Pemulihan", value: i.pemulihan && <span className="whitespace-pre-wrap">{i.pemulihan}</span> },
            ]}
          />
        </FormSection>

        <FormSection title="Notifikasi" description={cfg ? `Lembaga: ${cfg.lembaga_nama}${cfg.lembaga_kontak ? ` — ${cfg.lembaga_kontak}` : ""}` : undefined}>
          {i.wajib_notifikasi ? (
            <div className="grid gap-3 sm:grid-cols-3">
              {[
                { judul: "Subjek data", waktu: i.notif_subjek_at, ket: i.notif_subjek_cara, tujuan: "SUBJEK" },
                { judul: "Lembaga PDP", waktu: i.notif_lembaga_at, ket: i.notif_lembaga_ref, tujuan: "LEMBAGA" },
                { judul: "BSSN (insiden siber, opsional)", waktu: i.lapor_bssn_at, ket: null, tujuan: null },
              ].map((n) => (
                <div key={n.judul} className="rounded-xl border border-border p-3">
                  <p className="text-sm font-semibold">{n.judul}</p>
                  {n.waktu ? <p className="mt-1 text-sm text-success">Terkirim {tanggalJam(n.waktu)}</p> : <p className="mt-1 text-sm text-muted">Belum tercatat</p>}
                  {n.ket && <p className="text-xs text-muted">{n.ket}</p>}
                  {n.tujuan && i.status !== "INVESTIGASI" && i.status !== "BUKAN_INSIDEN" && (
                    <Button size="xs" variant="ghost" className="mt-2" icon={<Printer />} onClick={() => cetak(n.tujuan!)}>Draf surat</Button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <Alert tone="info" title="Dinyatakan tidak wajib notifikasi">{i.alasan_tanpa_notifikasi}</Alert>
          )}
        </FormSection>

        {i.pelajaran && (
          <FormSection title={i.status === "BUKAN_INSIDEN" ? "Dasar kesimpulan" : "Pelajaran & tindak lanjut"}>
            <p className="whitespace-pre-wrap text-sm">{i.pelajaran}</p>
            {i.ditutup_at && <p className="text-xs text-muted">Ditutup {tanggalJam(i.ditutup_at)}</p>}
          </FormSection>
        )}

        <LampiranPanel entitas="pdp_insiden" entitasId={i.id} title="Bukti & dokumen" canUpload={kelola && !tertutup} accept="application/pdf,image/*" jenisOptions={["Log / tangkapan layar", "Berita acara", "Surat notifikasi subjek", "Tanda terima lembaga", "Laporan prosesor", "Lainnya"]} />
      </div>

      {ubah && <InsidenForm awal={i} onClose={() => setUbah(false)} />}

      <Modal
        open={aksi !== null}
        // Hanya "Catat notifikasi" yang berupa isian → kirim dengan Enter; aksi lain (pastikan/bukan/tutup) harus diklik.
        onSubmit={aksi === "notif" ? () => kirim(`/pelindungan-data/insiden/${i.id}/notifikasi`, { tujuan: notif.tujuan, waktu, cara: notif.cara || undefined, referensi: notif.referensi || undefined }, "Notifikasi dicatat") : undefined}
        onOpenChange={(o) => !o && setAksi(null)}
        title={aksi === "pastikan" ? "Pastikan kegagalan pelindungan data" : aksi === "bukan" ? "Nyatakan bukan insiden" : aksi === "notif" ? "Catat notifikasi" : "Tutup insiden"}
        footer={
          <>
            <Button variant="outline" onClick={() => setAksi(null)}>Batal</Button>
            {aksi === "pastikan" && <Button variant="danger" loading={act.isPending} onClick={() => kirim(`/pelindungan-data/insiden/${i.id}/pastikan`, { insiden: true, waktu_dipastikan: waktu, catatan: catatan || undefined }, "Insiden dipastikan — tenggat notifikasi 3×24 jam berjalan")}>Pastikan</Button>}
            {aksi === "bukan" && <Button loading={act.isPending} onClick={() => kirim(`/pelindungan-data/insiden/${i.id}/pastikan`, { insiden: false, catatan }, "Dinyatakan bukan insiden")}>Simpan</Button>}
            {aksi === "notif" && <Button type="submit" loading={act.isPending}>Simpan</Button>}
            {aksi === "tutup" && <Button loading={act.isPending} onClick={() => kirim(`/pelindungan-data/insiden/${i.id}/tutup`, { pelajaran: catatan }, "Insiden ditutup")}>Tutup insiden</Button>}
          </>
        }
      >
        <div className="space-y-4">
          {aksi === "pastikan" && (
            <>
              <Alert tone="warning">Setelah dipastikan, notifikasi ke subjek data dan lembaga wajib dilakukan paling lambat 3×24 jam (UU PDP Ps. 46).</Alert>
              <Field label="Waktu dipastikan" required error={err.waktu_dipastikan}><Input type="datetime-local" value={waktu} onChange={(e) => setWaktu(e.target.value)} /></Field>
              <Field label="Catatan" error={err.catatan}><Textarea rows={2} value={catatan} onChange={(e) => setCatatan(e.target.value)} /></Field>
            </>
          )}
          {aksi === "bukan" && (
            <Field label="Dasar kesimpulan bukan insiden" required error={err.catatan}><Textarea rows={4} value={catatan} onChange={(e) => setCatatan(e.target.value)} placeholder="mis. akses tercatat sah sesuai penugasan; tidak ada data yang keluar" /></Field>
          )}
          {aksi === "notif" && (
            <>
              <Field label="Tujuan" required error={err.tujuan}>
                <Select value={notif.tujuan} onChange={(e) => setNotif({ ...notif, tujuan: e.target.value })} options={[{ value: "SUBJEK", label: "Subjek data (pasien terdampak)" }, { value: "LEMBAGA", label: cfg?.lembaga_nama ?? "Lembaga pelindungan data" }, { value: "BSSN", label: "BSSN (insiden siber)" }]} />
              </Field>
              <Field label="Waktu dikirim" required error={err.waktu}><Input type="datetime-local" value={waktu} onChange={(e) => setWaktu(e.target.value)} /></Field>
              {notif.tujuan === "SUBJEK" && <Field label="Cara notifikasi" error={err.cara}><Input value={notif.cara} maxLength={255} onChange={(e) => setNotif({ ...notif, cara: e.target.value })} placeholder="mis. surat & WhatsApp ke 120 pasien" /></Field>}
              {notif.tujuan === "LEMBAGA" && <Field label="Nomor / referensi laporan" error={err.referensi}><Input value={notif.referensi} maxLength={120} onChange={(e) => setNotif({ ...notif, referensi: e.target.value })} /></Field>}
            </>
          )}
          {aksi === "tutup" && (
            <>
              {kurang.length > 0 && <Alert tone="danger">Notifikasi ke {kurang.join(" & ")} belum tercatat — insiden belum dapat ditutup.</Alert>}
              <Field label="Pelajaran & tindak lanjut" required error={err.pelajaran}><Textarea rows={5} value={catatan} onChange={(e) => setCatatan(e.target.value)} placeholder="Akar masalah, perbaikan kontrol, pelatihan, perubahan PKS, ..." /></Field>
            </>
          )}
        </div>
      </Modal>
    </Drawer>
  );
}

// =============================================================================
// Daftar
// =============================================================================
export function InsidenTab() {
  const { can } = useAuth();
  const sekarang = useSekarang();
  const [status, setStatus] = useState("");
  const { data, isLoading, error, refetch } = useInsidenList(status);
  const [buka, setBuka] = useState<number | null>(null);
  const [baru, setBaru] = useState(false);
  const lewat = (data ?? []).filter((i) => notifKurang(i).length && (menitMenuju(i.tenggat_notifikasi_at, sekarang) ?? 1) < 0).length;

  const cols: Column<Insiden>[] = [
    { key: "no", header: "No.", cell: (i) => (<div><p className="font-mono text-xs">{i.no_insiden}</p><p className="text-xs text-muted">{tanggalJam(i.waktu_diketahui)}</p></div>) },
    { key: "judul", header: "Insiden", cell: (i) => (<div><p className="font-semibold">{i.judul}</p><p className="text-xs text-muted">{LABEL_JENIS_INSIDEN[i.jenis] ?? i.jenis}{i.jumlah_subjek ? ` · ${angka(i.jumlah_subjek)} subjek` : ""}</p></div>) },
    { key: "tingkat", header: "Tingkat", cell: (i) => <StatusBadge status={i.tingkat} map={TINGKAT} />, hideOnMobile: true },
    { key: "status", header: "Status", cell: (i) => <StatusBadge status={i.status} map={STATUS_INSIDEN} /> },
    { key: "tenggat", header: "Tenggat notifikasi", cell: (i) => <TenggatNotifikasi i={i} sekarang={sekarang} /> },
    { key: "bukti", header: "Bukti", cell: (i) => <span className="text-xs text-muted">{i.jumlah_bukti} berkas</span>, hideOnMobile: true },
  ];

  return (
    <div className="space-y-4">
      {lewat > 0 && <Alert tone="danger" title={`${lewat} insiden melewati tenggat notifikasi 3×24 jam`}>Segera kirim & catat notifikasi ke subjek data dan lembaga.</Alert>}
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Status" className="w-48">
            <Select value={status} onChange={(e) => setStatus(e.target.value)} placeholder="Semua" options={Object.entries(STATUS_INSIDEN).map(([value, v]) => ({ value, label: v.label }))} />
          </Field>
          {can("pdp.insiden") && <Button className="ml-auto" icon={<Plus />} onClick={() => setBaru(true)}>Catat insiden</Button>}
        </div>
      </Card>
      <Card padded={false}>
        <DataTable
          columns={cols}
          rows={data}
          rowKey={(i) => i.id}
          loading={isLoading}
          error={error ? String(error) : null}
          onRetry={() => refetch()}
          onRowClick={(i) => setBuka(i.id)}
          empty={<EmptyState icon={status ? <FileSearch /> : <Siren />} title={status ? "Tidak ada insiden dengan status ini" : "Belum ada insiden tercatat"} description="Catat setiap dugaan kebocoran, akses tidak sah, kehilangan perangkat, atau salah kirim data pribadi." />}
        />
      </Card>
      {baru && <InsidenForm awal={null} onClose={() => setBaru(false)} onSaved={(i) => setBuka(i.id)} />}
      {buka !== null && <InsidenDrawer key={buka} id={buka} onClose={() => setBuka(null)} />}
    </div>
  );
}
