"use client";

/**
 * OPPE PER DPJP (N2-18) — evaluasi praktik profesional berkelanjutan oleh Komite Medik: data otomatis RME
 * (volume, luaran, dokumentasi, antibiotik) + penilaian sejawat → status ambang → rekomendasi
 * (lanjut / pemantauan / FPPE / tinjau kewenangan klinis), tertaut kredensial & kewenangan klinis SDM.
 */
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Calculator, Plus, Settings2, Users, UserRoundCheck } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Combobox } from "@/components/ui/combobox";
import { useConfirm } from "@/components/ui/confirm";
import { REKOMENDASI_OPPE, STATUS_OPPE, STATUS_OPPE_IND, opsiDari, useAksi } from "@/features/mutu-klinis/shared";

const K = "sdm-oppe";
type Indikator = { kode: string; nama: string; kelompok: string; satuan: string; arah: string; target: number | null; ambang_kritis: number | null; minimal_kasus: number; definisi: string | null; num: number | null; den: number | null; nilai: number | null; status: string };
type Oppe = {
  id: number; no_oppe: string; nakes_id: number; dokter_nama: string; spesialisasi: string | null; no_sip: string | null; sip_berlaku: string | null; pegawai_id: number | null; pegawai_nama: string | null;
  periode_dari: string; periode_sampai: string; status: string; rekomendasi_auto: string | null; rekomendasi: string | null; alasan_beda: string | null; catatan_komite: string | null; tindak_lanjut: string | null;
  difinalkan_nama: string | null; difinalkan_at: string | null; dihitung_at: string | null; jumlah_sejawat: number; kewenangan_no_surat: string | null; kewenangan_berlaku_sampai: string | null;
  indikator?: Indikator[]; rekomendasi_auto_kini?: string; sejawat?: { jumlah: number; rata: number | null; per_aspek: Record<string, number | null> };
  sejawat_daftar?: { id: number; penilai_nama: string; aspek: Record<string, number>; skor_rata: number; catatan: string | null; milik_saya: boolean; updated_at: string }[];
  aspek_sejawat?: Record<string, string>;
  kredensial?: { jenis: string; nomor: string; berlaku_sampai: string | null; sisa_hari: number | null }[];
  kewenangan?: { id: number; no_surat: string | null; tanggal_mulai: string; berlaku_sampai: string; status: string; rincian: { kewenangan: string; kategori: string }[] }[];
  riwayat?: { id: number; no_oppe: string; periode_dari: string; periode_sampai: string; status: string; rekomendasi: string | null }[];
};
type DefInd = { kode: string; nama: string; kelompok: string; satuan: string; arah: string; target: number | null; ambang_kritis: number | null; minimal_kasus: number; aktif: number };
const KELOMPOK: Record<string, string> = { VOLUME: "Volume", LUARAN: "Luaran klinis", DOKUMENTASI: "Kepatuhan dokumentasi", ANTIBIOTIK: "Peresepan antibiotik", SEJAWAT: "Penilaian sejawat" };
const nilaiTeks = (i: Indikator) => (i.nilai == null ? "-" : i.satuan === "PERSEN" ? `${Number(i.nilai).toLocaleString("id-ID", { maximumFractionDigits: 2 })}%` : angka(Number(i.nilai), 2));

function OppeDrawer({ id, onClose, kelola, nilaiSejawat, userNakes }: { id: number | null; onClose: () => void; kelola: boolean; nilaiSejawat: boolean; userNakes: number | null }) {
  const { data: o, isLoading, error, refetch } = useQuery({ queryKey: [K, "detail", id], queryFn: () => api.get<Oppe>(`/sdm/oppe/${id}`), enabled: Boolean(id) });
  const aksi = useAksi(K);
  const confirm = useConfirm();
  const [sej, setSej] = useState<{ aspek: Record<string, number>; catatan: string } | null>(null);
  const [fin, setFin] = useState<{ rekomendasi: string; alasan_beda: string; catatan_komite: string; tindak_lanjut: string } | null>(null);
  const jalankan = async (path: string, body: unknown, pesan: string) => {
    try {
      await aksi.mutateAsync({ path, body });
      toast.success(pesan);
      return true;
    } catch (e) {
      toastGagal(e);
      return false;
    }
  };
  const terbuka = o && ["DRAFT", "REVIU"].includes(o.status);
  const diriSendiri = o && userNakes != null && Number(userNakes) === Number(o.nakes_id);
  const milik = o?.sejawat_daftar?.find((s) => s.milik_saya);
  return (
    <Drawer open={id !== null} onOpenChange={(x) => !x && onClose()} width="max-w-4xl" title={o ? `${o.no_oppe} — ${o.dokter_nama}` : "OPPE"}>
      {isLoading ? <Skeleton className="h-64" /> : error || !o ? <ErrorState message={errorMessage(error)} onRetry={() => refetch()} /> : (
        <div className="space-y-5">
          <DescList items={[
            { label: "Status", value: <StatusBadge status={o.status} map={STATUS_OPPE} /> },
            { label: "Periode", value: `${tanggal(o.periode_dari)} – ${tanggal(o.periode_sampai)}` },
            { label: "Rekomendasi otomatis (ambang)", value: o.rekomendasi_auto_kini ? <StatusBadge status={o.rekomendasi_auto_kini} map={REKOMENDASI_OPPE} /> : "-" },
            { label: "Keputusan Komite Medik", value: o.rekomendasi ? <StatusBadge status={o.rekomendasi} map={REKOMENDASI_OPPE} /> : "-" },
            { label: "Spesialisasi / SIP", value: `${o.spesialisasi ?? "-"} · SIP ${o.no_sip ?? "-"}${o.sip_berlaku ? ` (s.d. ${tanggal(o.sip_berlaku)})` : ""}` },
            { label: "Dihitung", value: o.dihitung_at ? tanggal(o.dihitung_at) : "-" },
            ...(o.catatan_komite ? [{ label: "Catatan Komite", value: o.catatan_komite }] : []),
            ...(o.alasan_beda ? [{ label: "Alasan berbeda dari ambang", value: o.alasan_beda }] : []),
            ...(o.tindak_lanjut ? [{ label: "Tindak lanjut", value: o.tindak_lanjut }] : []),
          ]} />
          <div className="flex flex-wrap gap-2">
            {kelola && terbuka && <Button variant="outline" icon={<Calculator />} onClick={() => jalankan(`/sdm/oppe/${o.id}/hitung-ulang`, {}, "Dihitung ulang dari RME")}>Hitung ulang</Button>}
            {kelola && o.status === "DRAFT" && <Button onClick={() => jalankan(`/sdm/oppe/${o.id}/reviu`, {}, "Diajukan ke rapat Komite Medik")}>Ajukan ke rapat Komite</Button>}
            {kelola && o.status === "REVIU" && !diriSendiri && <Button onClick={() => setFin({ rekomendasi: o.rekomendasi_auto_kini ?? "LANJUT", alasan_beda: "", catatan_komite: "", tindak_lanjut: "" })}>Finalkan rekomendasi</Button>}
            {nilaiSejawat && terbuka && !diriSendiri && <Button variant="outline" icon={<Users />} onClick={() => setSej({ aspek: milik?.aspek ?? Object.fromEntries(Object.keys(o.aspek_sejawat ?? {}).map((k) => [k, 0])), catatan: milik?.catatan ?? "" })}>{milik ? "Ubah penilaian sejawat" : "Beri penilaian sejawat"}</Button>}
            {kelola && terbuka && <Button variant="danger-ghost" onClick={async () => { const ok = await confirm({ title: "Batalkan OPPE?", reason: true, reasonMinLength: 5, tone: "danger" }); if (ok && ok !== true) await jalankan(`/sdm/oppe/${o.id}/batal`, { alasan: ok.reason }, "OPPE dibatalkan"); }}>Batalkan</Button>}
          </div>
          {o.indikator && Object.keys(KELOMPOK).map((kel) => {
            const rows = o.indikator!.filter((i) => i.kelompok === kel);
            if (!rows.length) return null;
            return (
              <Card key={kel} padded={false}>
                <CardHeader className="p-4 pb-0" title={KELOMPOK[kel]} />
                <DataTable
                  columns={[
                    { key: "n", header: "Indikator", cell: (i: Indikator) => <div title={i.definisi ?? ""}><p className="font-semibold">{i.nama}</p><p className="text-xs text-muted">{i.arah === "NAIK" ? "makin tinggi makin baik" : "makin rendah makin baik"}{i.target != null ? ` · target ${i.target}${i.satuan === "PERSEN" ? "%" : ""} · kritis ${i.ambang_kritis ?? "-"}` : ""}</p></div> },
                    { key: "v", header: "Nilai", align: "right", cell: (i) => <span className="tabular font-semibold">{nilaiTeks(i)}</span> },
                    { key: "d", header: "Num/Den", align: "right", hideOnMobile: true, cell: (i) => (i.den == null ? (i.num ?? "-") : `${i.num ?? "-"}/${i.den}`) },
                    { key: "s", header: "Status", cell: (i) => <StatusBadge status={i.status} map={STATUS_OPPE_IND} /> },
                  ]}
                  rows={rows}
                  rowKey={(i) => i.kode}
                />
              </Card>
            );
          })}
          {o.sejawat && (
            <Card>
              <CardHeader title={`Penilaian sejawat (${o.sejawat.jumlah} penilai) — rerata ${o.sejawat.rata ?? "-"}`} description="Skala 1–5. Identitas penilai hanya terlihat oleh Komite Medik." />
              {o.aspek_sejawat && <div className="grid gap-2 text-sm sm:grid-cols-3">{Object.entries(o.aspek_sejawat).map(([k, l]) => <p key={k}><span className="text-muted">{l}:</span> <span className="font-semibold">{o.sejawat?.per_aspek[k] ?? "-"}</span></p>)}</div>}
              {Boolean(o.sejawat_daftar?.length) && <ul className="mt-3 space-y-1 text-sm">{o.sejawat_daftar!.map((s) => <li key={s.id}><span className="font-semibold">{s.penilai_nama}</span> — {s.skor_rata}{s.catatan ? ` · ${s.catatan}` : ""}</li>)}</ul>}
            </Card>
          )}
          <Card>
            <CardHeader title="Kredensial & kewenangan klinis (SDM)" description={o.pegawai_id ? `Data pegawai: ${o.pegawai_nama}` : "Dokter ini belum tertaut ke data pegawai SDM — tautkan di Data Pegawai agar kredensial tampil."} />
            {o.kredensial && o.kredensial.length > 0 && <ul className="mb-3 space-y-1 text-sm">{o.kredensial.map((k) => <li key={`${k.jenis}${k.nomor}`}>{k.jenis} {k.nomor} — {k.berlaku_sampai ? `s.d. ${tanggal(k.berlaku_sampai)}` : "seumur hidup"}{k.sisa_hari != null && k.sisa_hari < 90 && <Badge className="ml-2" tone={k.sisa_hari < 0 ? "danger" : "warning"}>{k.sisa_hari < 0 ? "kedaluwarsa" : `${k.sisa_hari} hari lagi`}</Badge>}</li>)}</ul>}
            {o.kewenangan && o.kewenangan.length > 0 ? (
              <ul className="space-y-1 text-sm">{o.kewenangan.map((k) => <li key={k.id}><span className="font-semibold">{k.no_surat ?? "Tanpa nomor"}</span> ({k.status.toLowerCase()}, {tanggal(k.tanggal_mulai)} – {tanggal(k.berlaku_sampai)}): {k.rincian.map((r) => `${r.kewenangan}${r.kategori === "SUPERVISI" ? " (supervisi)" : ""}`).join(", ")}</li>)}</ul>
            ) : <p className="text-sm text-muted">Belum ada surat penugasan/kewenangan klinis.</p>}
          </Card>
          {o.riwayat && o.riwayat.length > 0 && (
            <Card>
              <CardHeader title="Riwayat OPPE" />
              <ul className="space-y-1 text-sm">{o.riwayat.map((r) => <li key={r.id}>{r.no_oppe} · {tanggal(r.periode_dari)} – {tanggal(r.periode_sampai)} · {STATUS_OPPE[r.status]?.label ?? r.status}{r.rekomendasi ? ` · ${REKOMENDASI_OPPE[r.rekomendasi]?.label}` : ""}</li>)}</ul>
            </Card>
          )}
        </div>
      )}
      <Modal open={Boolean(sej)} onOpenChange={(x) => !x && setSej(null)} title="Penilaian sejawat" footer={<><Button variant="ghost" onClick={() => setSej(null)}>Batal</Button><Button loading={aksi.isPending} onClick={async () => { if (!o || !sej) return; if (Object.values(sej.aspek).some((v) => !v)) return toast.error("Beri skor 1–5 untuk semua aspek"); if (await jalankan(`/sdm/oppe/${o.id}/sejawat`, { aspek: sej.aspek, catatan: sej.catatan || null }, "Penilaian sejawat tersimpan")) setSej(null); }}>Simpan</Button></>}>
        {sej && o?.aspek_sejawat && (
          <FormGrid cols={1}>
            {Object.entries(o.aspek_sejawat).map(([k, l]) => (
              <Field key={k} label={l}><Select value={String(sej.aspek[k] || "")} onChange={(e) => setSej({ ...sej, aspek: { ...sej.aspek, [k]: Number(e.target.value) } })} placeholder="Pilih skor" options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `${n} — ${["sangat kurang", "kurang", "cukup", "baik", "sangat baik"][n - 1]}` }))} /></Field>
            ))}
            <Field label="Catatan"><Textarea rows={2} maxLength={1000} value={sej.catatan} onChange={(e) => setSej({ ...sej, catatan: e.target.value })} /></Field>
          </FormGrid>
        )}
      </Modal>
      <Modal open={Boolean(fin)} onOpenChange={(x) => !x && setFin(null)} size="lg" title="Rekomendasi Komite Medik" footer={<><Button variant="ghost" onClick={() => setFin(null)}>Batal</Button><Button loading={aksi.isPending} onClick={async () => { if (!o || !fin) return; if (fin.catatan_komite.trim().length < 10) return toast.error("Catatan Komite minimal 10 karakter"); if (fin.rekomendasi !== o.rekomendasi_auto_kini && fin.alasan_beda.trim().length < 10) return toast.error("Isi alasan bila berbeda dari rekomendasi ambang"); if (["FPPE", "REVIEW_KEWENANGAN"].includes(fin.rekomendasi) && !fin.tindak_lanjut.trim()) return toast.error("Isi tindak lanjut"); if (await jalankan(`/sdm/oppe/${o.id}/final`, { ...fin, alasan_beda: fin.alasan_beda || null, tindak_lanjut: fin.tindak_lanjut || null }, "OPPE difinalkan")) setFin(null); }}>Finalkan</Button></>}>
        {fin && o && (
          <FormGrid cols={1}>
            <Alert tone="info">Rekomendasi otomatis dari ambang: <b>{REKOMENDASI_OPPE[o.rekomendasi_auto_kini ?? "LANJUT"]?.label}</b>.</Alert>
            <Field label="Rekomendasi" required><Select value={fin.rekomendasi} onChange={(e) => setFin({ ...fin, rekomendasi: e.target.value })} options={opsiDari(REKOMENDASI_OPPE)} /></Field>
            {fin.rekomendasi !== o.rekomendasi_auto_kini && <Field label="Alasan berbeda dari ambang" required><Textarea rows={2} maxLength={1000} value={fin.alasan_beda} onChange={(e) => setFin({ ...fin, alasan_beda: e.target.value })} /></Field>}
            <Field label="Catatan rapat Komite Medik" required><Textarea rows={3} maxLength={10000} value={fin.catatan_komite} onChange={(e) => setFin({ ...fin, catatan_komite: e.target.value })} /></Field>
            <Field label="Tindak lanjut (rencana FPPE / peninjauan kewenangan)" required={["FPPE", "REVIEW_KEWENANGAN"].includes(fin.rekomendasi)}><Textarea rows={2} maxLength={1000} value={fin.tindak_lanjut} onChange={(e) => setFin({ ...fin, tindak_lanjut: e.target.value })} /></Field>
          </FormGrid>
        )}
      </Modal>
    </Drawer>
  );
}

function AmbangModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const list = useQuery({ queryKey: [K, "indikator"], queryFn: () => api.get<DefInd[]>("/sdm/oppe/indikator"), enabled: open });
  const aksi = useAksi(K);
  const [edit, setEdit] = useState<Record<string, { target: string; ambang_kritis: string; minimal_kasus: string; aktif: boolean }>>({});
  const nilai = (d: DefInd) => edit[d.kode] ?? { target: d.target == null ? "" : String(d.target), ambang_kritis: d.ambang_kritis == null ? "" : String(d.ambang_kritis), minimal_kasus: String(d.minimal_kasus), aktif: Boolean(d.aktif) };
  const simpan = async (d: DefInd) => {
    const v = nilai(d);
    try {
      await aksi.mutateAsync({ method: "put", path: `/sdm/oppe/indikator/${d.kode}`, body: { target: v.target === "" ? null : Number(v.target), ambang_kritis: v.ambang_kritis === "" ? null : Number(v.ambang_kritis), minimal_kasus: Number(v.minimal_kasus || 0), aktif: v.aktif } });
      toast.success(`Ambang ${d.kode} disimpan`);
      setEdit((e) => {
        const rest = { ...e };
        delete rest[d.kode];
        return rest;
      });
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Modal open={open} onOpenChange={(x) => !x && onClose()} size="xl" title="Ambang indikator OPPE" description="Perubahan berlaku untuk OPPE yang belum final; OPPE final menyimpan salinan ambangnya.">
      {list.isLoading ? <Skeleton className="h-48" /> : list.error ? <ErrorState message={errorMessage(list.error)} onRetry={() => list.refetch()} /> : (
        <DataTable
          columns={[
            { key: "n", header: "Indikator", cell: (d: DefInd) => <div><p className="font-semibold">{d.nama}</p><p className="text-xs text-muted">{KELOMPOK[d.kelompok]} · {d.arah === "NAIK" ? "↑ baik" : "↓ baik"}</p></div> },
            { key: "t", header: "Target", cell: (d) => <Input aria-label="Target" type="number" className="w-24" value={nilai(d).target} disabled={d.kelompok === "VOLUME"} onChange={(e) => setEdit({ ...edit, [d.kode]: { ...nilai(d), target: e.target.value } })} /> },
            { key: "k", header: "Kritis", cell: (d) => <Input aria-label="Ambang kritis" type="number" className="w-24" value={nilai(d).ambang_kritis} disabled={d.kelompok === "VOLUME"} onChange={(e) => setEdit({ ...edit, [d.kode]: { ...nilai(d), ambang_kritis: e.target.value } })} /> },
            { key: "m", header: "Min. kasus", cell: (d) => <Input aria-label="Minimal kasus" type="number" className="w-20" value={nilai(d).minimal_kasus} onChange={(e) => setEdit({ ...edit, [d.kode]: { ...nilai(d), minimal_kasus: e.target.value } })} /> },
            { key: "a", header: "Aktif", cell: (d) => <Checkbox aria-label="Aktif" checked={nilai(d).aktif} onChange={(e) => setEdit({ ...edit, [d.kode]: { ...nilai(d), aktif: e.target.checked } })} /> },
            { key: "s", header: "", cell: (d) => (edit[d.kode] ? <Button size="sm" loading={aksi.isPending} onClick={() => simpan(d)}>Simpan</Button> : null) },
          ]}
          rows={list.data}
          rowKey={(d) => d.kode}
        />
      )}
    </Modal>
  );
}

export function OppePage() {
  const { can, user } = useAuth();
  const kelola = can("oppe.kelola");
  const [f, setF] = useUrlState({ status: "", nakes_id: "", page: "1" });
  const list = useQuery({ queryKey: [K, "list", f], queryFn: ({ signal }) => api.list<Oppe>("/sdm/oppe", { status: f.status || undefined, nakes_id: f.nakes_id || undefined, page: Number(f.page) || 1 }, signal), placeholderData: keepPreviousData });
  const aksi = useAksi(K);
  const [id, setId] = useState<number | null>(null);
  const [baru, setBaru] = useState<{ nakes_id: number | null; periode_dari: string; periode_sampai: string; massal: boolean } | null>(null);
  const [ambang, setAmbang] = useState(false);
  const buat = async () => {
    if (!baru) return;
    if (baru.periode_sampai < baru.periode_dari) return toast.error("Periode tidak valid");
    if (!baru.massal && !baru.nakes_id) return toast.error("Pilih dokter");
    try {
      if (baru.massal) {
        const r = (await aksi.mutateAsync({ path: "/sdm/oppe/massal", body: { periode_dari: baru.periode_dari, periode_sampai: baru.periode_sampai } })) as { dibuat: number };
        toast.success(`${r.dibuat} OPPE dibuat untuk dokter yang beraktivitas pada periode ini`);
      } else {
        const r = (await aksi.mutateAsync({ path: "/sdm/oppe", body: { nakes_id: baru.nakes_id, periode_dari: baru.periode_dari, periode_sampai: baru.periode_sampai } })) as Oppe;
        toast.success(`${r.no_oppe} dibuat & dihitung`);
        setId(r.id);
      }
      setBaru(null);
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <div className="space-y-6">
      <PageHeader
        title="OPPE Dokter"
        description="Evaluasi praktik profesional berkelanjutan per DPJP — data otomatis RME + penilaian sejawat → rekomendasi Komite Medik atas kewenangan klinis (STARKES KPS)."
        actions={kelola && <Button variant="outline" icon={<Settings2 />} onClick={() => setAmbang(true)}>Ambang indikator</Button>}
      />
      {!can("oppe.lihat", "oppe.kelola") && can("oppe.diri") && <Alert tone="info">Anda melihat OPPE Anda sendiri{can("oppe.nilai_sejawat") ? " dan OPPE sejawat yang membutuhkan penilaian sejawat" : ""}.</Alert>}
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <Field label="Status" className="w-44"><Select value={f.status} onChange={(e) => setF({ status: e.target.value, page: "1" })} placeholder="Semua" options={opsiDari(STATUS_OPPE)} /></Field>
          {can("oppe.lihat", "oppe.kelola") && <Field label="Dokter" className="w-64"><Combobox<number> endpoint="/master/nakes/options" value={f.nakes_id ? Number(f.nakes_id) : null} onChange={(v) => setF({ nakes_id: v ? String(v) : "", page: "1" })} placeholder="Semua dokter" /></Field>}
          {kelola && (
            <div className="ml-auto flex gap-2">
              <Button variant="outline" icon={<Users />} onClick={() => setBaru({ nakes_id: null, periode_dari: toInputDate(new Date(Date.now() - 180 * 86_400_000)), periode_sampai: toInputDate(), massal: true })}>Buat massal</Button>
              <Button icon={<Plus />} onClick={() => setBaru({ nakes_id: null, periode_dari: toInputDate(new Date(Date.now() - 180 * 86_400_000)), periode_sampai: toInputDate(), massal: false })}>OPPE baru</Button>
            </div>
          )}
        </div>
        <DataTable
          columns={[
            { key: "n", header: "No.", cell: (o: Oppe) => <span className="font-mono text-[13px] font-semibold">{o.no_oppe}</span> },
            { key: "d", header: "Dokter", cell: (o) => <div><p className="font-semibold">{o.dokter_nama}</p><p className="text-xs text-muted">{o.spesialisasi ?? "-"}</p></div> },
            { key: "p", header: "Periode", hideOnMobile: true, cell: (o) => `${tanggal(o.periode_dari)} – ${tanggal(o.periode_sampai)}` },
            { key: "r", header: "Rekomendasi", cell: (o) => <StatusBadge status={o.rekomendasi ?? o.rekomendasi_auto ?? "LANJUT"} map={REKOMENDASI_OPPE} /> },
            { key: "s", header: "Status", cell: (o) => <StatusBadge status={o.status} map={STATUS_OPPE} /> },
          ]}
          rows={list.data?.data}
          rowKey={(o) => o.id}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={() => list.refetch()}
          onRowClick={(o) => setId(o.id)}
          empty={<EmptyState icon={<UserRoundCheck />} title="Belum ada OPPE" />}
        />
        <Pagination meta={list.data?.meta} onPageChange={(p) => setF({ page: String(p) })} className="p-4" />
      </Card>
      <OppeDrawer id={id} onClose={() => setId(null)} kelola={kelola} nilaiSejawat={can("oppe.nilai_sejawat")} userNakes={user?.nakesId ?? null} />
      <AmbangModal open={ambang} onClose={() => setAmbang(false)} />
      <Modal onSubmit={buat} open={Boolean(baru)} onOpenChange={(x) => !x && setBaru(null)} title={baru?.massal ? "OPPE massal" : "OPPE baru"} description={baru?.massal ? "Dibuat untuk semua dokter aktif yang menjadi DPJP/operator pada periode, kecuali yang sudah punya OPPE periode sama." : undefined} footer={<><Button variant="ghost" onClick={() => setBaru(null)}>Batal</Button><Button type="submit" loading={aksi.isPending}>Buat & hitung</Button></>}>
        {baru && (
          <FormGrid cols={2}>
            {!baru.massal && <Field label="Dokter" required className="sm:col-span-2"><Combobox<number> endpoint="/master/nakes/options" value={baru.nakes_id} onChange={(v) => setBaru({ ...baru, nakes_id: v })} placeholder="Cari dokter" /></Field>}
            <Field label="Periode dari" required><Input type="date" value={baru.periode_dari} onChange={(e) => setBaru({ ...baru, periode_dari: e.target.value })} /></Field>
            <Field label="Sampai" required><Input type="date" min={baru.periode_dari} value={baru.periode_sampai} onChange={(e) => setBaru({ ...baru, periode_sampai: e.target.value })} /></Field>
          </FormGrid>
        )}
      </Modal>
    </div>
  );
}
