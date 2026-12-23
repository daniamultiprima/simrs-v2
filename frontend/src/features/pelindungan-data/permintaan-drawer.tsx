"use client";

/**
 * DETAIL & PEMROSESAN TIKET permintaan subjek data / pelepasan informasi RM.
 *
 * Alur (backend modules/pelindungan-data):
 *   BARU ─verifikasi identitas & otorisasi→ DIVERIFIKASI (tenggat layanan mulai) ─→ DIPROSES
 *     ↘ MENUNGGU_PEMOHON (kelengkapan) ↗          ↘ SELESAI / DITOLAK / DIBATALKAN
 *   Salinan RM / akses: siapkan rilis (dokumen, redaksi, watermark, biaya) → disetujui pejabat lain
 *   (pemisahan tugas, izin permintaan_data.setujui) → diserahkan (izin permintaan_data.serahkan) → selesai.
 *   Penghapusan: dibatasi retensi RM (Permenkes 24/2022 Ps. 39) — hanya data non-RM yang dapat dihapus.
 */
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { BadgeCheck, CheckCircle2, FileCheck2, PackageCheck, PauseCircle, Play, Plus, Printer, ShieldCheck, Trash2, XCircle } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggal, tanggalJam, toInputDateTime } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { DescList } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { AngkaInput, TanggalInput } from "@/components/ui/standar-input";
import { Drawer, Modal } from "@/components/ui/modal";
import { Alert, Spinner } from "@/components/ui/feedback";
import { LampiranPanel } from "@/components/media/lampiran-panel";
import {
  LABEL_DOKUMEN_RM,
  LABEL_HUBUNGAN,
  LABEL_JENIS,
  LABEL_KEPUTUSAN,
  LABEL_METODE_SERAH,
  LABEL_OTORISASI,
  LABEL_SUMBER_PERMINTAAN,
  OTORISASI_SAH,
  STATUS_PERMINTAAN,
  STATUS_RILIS,
  useConsentPasien,
  useKunjunganPasien,
  usePdpAction,
  usePengaturanPdp,
  usePermintaan,
  useRetensi,
  menitMenuju,
  teksSisa,
  useSekarang,
  type DokumenRilis,
  type Permintaan,
  type Sla,
} from "./api";

const AKHIR = ["SELESAI", "DITOLAK", "DIBATALKAN"];
const RILIS_JENIS = ["SALINAN_RM", "AKSES"];
const HAPUS_NON_RM = ["PENGHAPUSAN", "PENARIKAN_PERSETUJUAN", "PEMBATASAN", "KEBERATAN"];
const LABEL_LOG: Record<string, string> = {
  DITERIMA: "Diterima", DIVERIFIKASI: "Diverifikasi", DIPROSES: "Diproses", MENUNGGU_PEMOHON: "Menunggu pemohon", DIBATALKAN: "Dibatalkan", SELESAI: "Selesai", DITOLAK: "Ditolak",
  RILIS_DISIAPKAN: "Salinan disiapkan", RILIS_DISETUJUI: "Pelepasan disetujui", DISERAHKAN: "Diserahkan", ESKALASI_MENDEKATI: "Peringatan: mendekati tenggat", ESKALASI_LEWAT: "Eskalasi: lewat tenggat",
};
const opsi = (m: Record<string, string>) => Object.entries(m).map(([value, label]) => ({ value, label }));

/** Lencana hitung mundur SLA (verifikasi / layanan) — berdetak tanpa menunggu refetch. */
export function SlaBadge({ sla, sekarang, panjang = false }: { sla: Sla; sekarang: number; panjang?: boolean }) {
  if (!sla) return <span className="text-xs text-muted">-</span>;
  const sisa = menitMenuju(sla.tenggat, sekarang) ?? sla.sisa_menit;
  const level = sisa < 0 ? 2 : sla.level;
  return (
    <Badge tone={level === 2 ? "danger" : level === 1 ? "warning" : "info"} dot>
      {sla.tahap === "VERIFIKASI" ? "Verifikasi" : "Layanan"} · {teksSisa(sisa)}
      {panjang ? ` (tenggat ${tanggalJam(sla.tenggat)})` : ""}
    </Badge>
  );
}

type Kirim = (p: { method?: "post" | "put"; path: string; body: unknown }, pesan: string) => Promise<boolean>;

// =============================================================================
// Verifikasi identitas & otorisasi
// =============================================================================
function PanelVerifikasi({ q, kirim, err, sibuk }: { q: Permintaan; kirim: Kirim; err: Record<string, string>; sibuk: boolean }) {
  const { data: consent } = useConsentPasien(q.pasien_id);
  const sah = OTORISASI_SAH[q.pemohon_hubungan] ?? [];
  const [f, setF] = useState({ metode_verifikasi: q.sumber === "PORTAL" ? "Sesi portal (OTP + tanggal lahir); " : "", otorisasi: sah[0] ?? "", consent_id: "", pemohon_identitas_jenis: q.pemohon_identitas_jenis ?? "KTP", pemohon_identitas_no: "" });
  const perluConsent = f.otorisasi === "PERSETUJUAN_UMUM" || f.otorisasi === "PERSETUJUAN_PASIEN_PENJAMIN";
  const simpan = () =>
    kirim(
      {
        path: `/pelindungan-data/permintaan/${q.id}/verifikasi`,
        body: {
          metode_verifikasi: f.metode_verifikasi,
          otorisasi: f.otorisasi || undefined,
          consent_id: perluConsent && f.consent_id ? Number(f.consent_id) : null,
          pemohon_identitas_jenis: f.pemohon_identitas_no ? f.pemohon_identitas_jenis : undefined,
          pemohon_identitas_no: f.pemohon_identitas_no || undefined,
        },
      },
      "Pemohon terverifikasi — tenggat layanan mulai berjalan",
    );
  return (
    <FormSection title="1. Verifikasi identitas & otorisasi pemohon" description="Cocokkan identitas asli pemohon dan dasar kewenangannya. Unggah salinan bukti (KTP, surat kuasa, surat resmi) di bagian Lampiran.">
      <div className="space-y-4 rounded-xl border border-border p-4">
        <FormGrid>
          <Field label="Cara verifikasi" required error={err.metode_verifikasi} className="sm:col-span-2">
            <Input value={f.metode_verifikasi} maxLength={255} onChange={(e) => setF({ ...f, metode_verifikasi: e.target.value })} placeholder="mis. KTP asli dicocokkan dengan data pasien & foto" />
          </Field>
          <Field label="Dasar otorisasi" required error={err.otorisasi} hint={`Pemohon: ${LABEL_HUBUNGAN[q.pemohon_hubungan] ?? q.pemohon_hubungan}`}>
            <Select value={f.otorisasi} onChange={(e) => setF({ ...f, otorisasi: e.target.value })} options={sah.map((v) => ({ value: v, label: LABEL_OTORISASI[v] ?? v }))} />
          </Field>
          {perluConsent ? (
            <Field label="Dokumen persetujuan pasien" required error={err.consent_id}>
              <Select
                value={f.consent_id}
                placeholder={consent?.length ? "Pilih persetujuan…" : "Tidak ada persetujuan bertanda tangan"}
                onChange={(e) => setF({ ...f, consent_id: e.target.value })}
                options={(consent ?? []).filter((c) => c.keputusan === "SETUJU").map((c) => ({ value: String(c.id), label: `${c.judul} · ${tanggal(c.ditandatangani_at)}${c.pihak_informasi ? ` · pihak: ${c.pihak_informasi}` : ""}` }))}
              />
            </Field>
          ) : (
            <div />
          )}
          <Field label="Jenis identitas" error={err.pemohon_identitas_jenis}>
            <Select value={f.pemohon_identitas_jenis} onChange={(e) => setF({ ...f, pemohon_identitas_jenis: e.target.value })} options={["KTP", "PASPOR", "KITAS", "SIM", "LAINNYA"].map((v) => ({ value: v, label: v }))} />
          </Field>
          <Field label="Nomor identitas (bila belum/ berbeda)" error={err.pemohon_identitas_no} hint={q.pemohon_identitas_no ? `Tercatat: ${q.pemohon_identitas_no}` : "Belum tercatat"}>
            <Input value={f.pemohon_identitas_no} maxLength={40} onChange={(e) => setF({ ...f, pemohon_identitas_no: e.target.value })} />
          </Field>
        </FormGrid>
        <div className="flex justify-end"><Button icon={<BadgeCheck />} loading={sibuk} onClick={simpan}>Verifikasi</Button></div>
      </div>
    </FormSection>
  );
}

// =============================================================================
// Pelepasan informasi (salinan RM)
// =============================================================================
type FormRilis = { dokumen: DokumenRilis[]; periode_dari: string; periode_sampai: string; redaksi: string; watermark: string; jumlah_halaman: number | ""; biaya_lunas: boolean; no_kuitansi: string };

function PanelRilis({ q, kirim, err, sibuk, bolehSiapkan }: { q: Permintaan; kirim: Kirim; err: Record<string, string>; sibuk: boolean; bolehSiapkan: boolean }) {
  const { can, user } = useAuth();
  const { data: cfg } = usePengaturanPdp();
  const { data: kunjungan } = useKunjunganPasien(bolehSiapkan ? q.pasien_id : null);
  const rl = q.rilis ?? null;
  const [ubah, setUbah] = useState(!rl);
  const [f, setF] = useState<FormRilis>(() => ({
    dokumen: rl?.dokumen?.length ? rl.dokumen : [{ jenis: "RESUME_MEDIS", kunjungan_id: null, keterangan: "" }],
    periode_dari: rl?.periode_dari ?? "",
    periode_sampai: rl?.periode_sampai ?? "",
    redaksi: rl?.redaksi ?? "",
    watermark: rl?.watermark ?? `SALINAN ${q.no_tiket}`,
    jumlah_halaman: rl?.jumlah_halaman ?? "",
    biaya_lunas: Boolean(rl?.biaya_lunas),
    no_kuitansi: rl?.no_kuitansi ?? "",
  }));
  const [serahBuka, setSerahBuka] = useState(false);
  const [catatanSetuju, setCatatanSetuju] = useState("");
  const set = (p: Partial<FormRilis>) => setF((x) => ({ ...x, ...p }));
  const setDok = (i: number, p: Partial<DokumenRilis>) => set({ dokumen: f.dokumen.map((d, j) => (j === i ? { ...d, ...p } : d)) });
  const akhir = AKHIR.includes(q.status);

  const estimasi = cfg?.biaya_salinan_aktif ? Math.min(f.dokumen.length * cfg.biaya_salinan_per_dokumen, cfg.biaya_salinan_maks > 0 ? cfg.biaya_salinan_maks : Infinity) : 0;
  const simpan = async () => {
    const ok = await kirim(
      {
        method: "put",
        path: `/pelindungan-data/permintaan/${q.id}/rilis`,
        body: {
          ...f,
          dokumen: f.dokumen.map((d) => ({ jenis: d.jenis, kunjungan_id: d.kunjungan_id || null, keterangan: d.keterangan || null })),
          jumlah_halaman: f.jumlah_halaman === "" ? null : f.jumlah_halaman,
        },
      },
      "Salinan disiapkan — menunggu persetujuan pejabat berwenang",
    );
    if (ok) setUbah(false);
  };
  const penyiapSendiri = rl ? Number(rl.disiapkan_by) === user?.id : false;
  const kurangLunas = rl ? Number(rl.biaya) > 0 && !rl.biaya_lunas : false;

  return (
    <FormSection title="2. Pelepasan informasi / salinan rekam medis" description="Siapkan daftar dokumen, samarkan informasi pihak ketiga, beri tanda air. Persetujuan oleh pejabat selain penyiap.">
      <div className="space-y-4 rounded-xl border border-border p-4">
        {rl && !ubah && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={rl.status} map={STATUS_RILIS} />
              <span className="text-xs text-muted">Disiapkan {rl.disiapkan_nama ?? "-"} · {tanggalJam(rl.disiapkan_at)}</span>
              {rl.disetujui_at && <span className="text-xs text-muted">· Disetujui {rl.disetujui_nama ?? "-"} · {tanggalJam(rl.disetujui_at)}</span>}
            </div>
            <ul className="divide-y divide-border rounded-lg border border-border text-sm">
              {rl.dokumen.map((d, i) => {
                const k = kunjungan?.find((x) => x.id === d.kunjungan_id);
                return (
                  <li key={i} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                    <span className="font-medium">{LABEL_DOKUMEN_RM[d.jenis] ?? d.jenis}</span>
                    <span className="text-xs text-muted">{k ? `${k.no_registrasi} · ${k.unit_nama}` : d.kunjungan_id ? `Kunjungan #${d.kunjungan_id}` : ""}{d.keterangan ? ` · ${d.keterangan}` : ""}</span>
                  </li>
                );
              })}
            </ul>
            <DescList
              cols={3}
              items={[
                { label: "Periode", value: rl.periode_dari || rl.periode_sampai ? `${tanggal(rl.periode_dari)} – ${tanggal(rl.periode_sampai)}` : "-" },
                { label: "Halaman", value: rl.jumlah_halaman ?? "-" },
                { label: "Tanda air", value: rl.watermark },
                { label: "Biaya", value: Number(rl.biaya) > 0 ? <span>{rupiah(rl.biaya)} {rl.biaya_lunas ? <Badge tone="success">Lunas</Badge> : <Badge tone="danger">Belum lunas</Badge>}</span> : "Tanpa biaya" },
                { label: "No. kuitansi", value: rl.no_kuitansi },
                { label: "Redaksi", value: rl.redaksi },
                ...(rl.catatan_persetujuan ? [{ label: "Catatan persetujuan", value: rl.catatan_persetujuan }] : []),
              ]}
            />
            {rl.serah && rl.serah.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-semibold">Riwayat penyerahan</p>
                {rl.serah.map((s) => (
                  <div key={s.id} className="rounded-lg bg-surface-2 px-3 py-2 text-sm">
                    <p className="font-medium">{LABEL_METODE_SERAH[s.metode] ?? s.metode} → {s.penerima_nama}{s.penerima_hubungan ? ` (${s.penerima_hubungan})` : ""}</p>
                    <p className="text-xs text-muted">
                      {tanggalJam(s.diserahkan_at)} · petugas {s.petugas_nama ?? "-"}
                      {s.penerima_identitas_no ? ` · identitas ${s.penerima_identitas_no}` : ""}
                      {s.no_resi ? ` · resi ${s.no_resi}` : ""}
                    </p>
                    {s.hash_berkas && <p className="font-mono text-[11px] text-muted [overflow-wrap:anywhere]">SHA-256 {s.hash_berkas}</p>}
                    {s.catatan && <p className="text-xs">{s.catatan}</p>}
                  </div>
                ))}
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/pelepasan-informasi/${q.id}`, "_blank", "noopener")}>Tanda terima</Button>
              {rl.status === "DISIAPKAN" && bolehSiapkan && <Button variant="outline" onClick={() => setUbah(true)}>Ubah</Button>}
              {(rl.status === "DISETUJUI" || rl.status === "DISERAHKAN") && !akhir && can("permintaan_data.serahkan") && (
                <Button icon={<PackageCheck />} variant={rl.status === "DISERAHKAN" ? "outline" : "primary"} onClick={() => setSerahBuka(true)}>{rl.status === "DISERAHKAN" ? "Catat penyerahan lain" : "Catat penyerahan"}</Button>
              )}
            </div>
            {rl.status === "DISIAPKAN" && !akhir && can("permintaan_data.setujui") && (
              <div className="space-y-3 rounded-lg border border-dashed border-border p-3">
                <p className="text-sm font-semibold">Persetujuan pelepasan</p>
                {penyiapSendiri && <Alert tone="warning">Anda menyiapkan salinan ini — persetujuan harus oleh pejabat lain (pemisahan tugas).</Alert>}
                {kurangLunas && <Alert tone="warning">Biaya salinan belum lunas — perbarui status pembayaran sebelum disetujui.</Alert>}
                <Field label="Catatan persetujuan" error={err.catatan}><Input value={catatanSetuju} maxLength={500} onChange={(e) => setCatatanSetuju(e.target.value)} /></Field>
                <div className="flex justify-end">
                  <Button icon={<ShieldCheck />} variant="success" loading={sibuk} disabled={penyiapSendiri || kurangLunas} onClick={() => kirim({ path: `/pelindungan-data/permintaan/${q.id}/rilis/setujui`, body: { catatan: catatanSetuju || undefined } }, "Pelepasan informasi disetujui")}>Setujui pelepasan</Button>
                </div>
              </div>
            )}
          </>
        )}

        {ubah && bolehSiapkan && (
          <div className="space-y-4">
            <div className="space-y-2">
              <p className="text-sm font-semibold">Dokumen yang dilepaskan</p>
              {err.dokumen && <p className="text-sm text-danger">{err.dokumen}</p>}
              {f.dokumen.map((d, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-[12rem_1fr_1fr_auto]">
                  <Select aria-label="Jenis dokumen" value={d.jenis} onChange={(e) => setDok(i, { jenis: e.target.value })} options={opsi(LABEL_DOKUMEN_RM)} />
                  <Select
                    aria-label="Kunjungan"
                    value={d.kunjungan_id ? String(d.kunjungan_id) : ""}
                    placeholder="— semua / tidak spesifik —"
                    onChange={(e) => setDok(i, { kunjungan_id: e.target.value ? Number(e.target.value) : null })}
                    options={(kunjungan ?? []).map((k) => ({ value: String(k.id), label: `${tanggal(k.waktu_daftar)} · ${k.no_registrasi} · ${k.unit_nama}` }))}
                  />
                  <Input aria-label="Keterangan" placeholder="Keterangan" maxLength={255} value={d.keterangan ?? ""} onChange={(e) => setDok(i, { keterangan: e.target.value })} />
                  <Button size="icon" variant="danger-ghost" aria-label="Hapus dokumen" disabled={f.dokumen.length === 1} onClick={() => set({ dokumen: f.dokumen.filter((_, j) => j !== i) })}><Trash2 /></Button>
                </div>
              ))}
              <Button size="sm" variant="outline" icon={<Plus />} onClick={() => set({ dokumen: [...f.dokumen, { jenis: "HASIL_LAB", kunjungan_id: null, keterangan: "" }] })}>Tambah dokumen</Button>
            </div>
            <FormGrid cols={3}>
              <Field label="Periode dari" error={err.periode_dari}><TanggalInput value={f.periode_dari} onChange={(v) => set({ periode_dari: v })} /></Field>
              <Field label="Periode sampai" error={err.periode_sampai}><TanggalInput value={f.periode_sampai} onChange={(v) => set({ periode_sampai: v })} /></Field>
              <Field label="Jumlah halaman" error={err.jumlah_halaman}><AngkaInput value={f.jumlah_halaman} onChange={(v) => set({ jumlah_halaman: v === "" ? "" : v })} /></Field>
              <Field label="Tanda air (watermark)" required error={err.watermark}><Input value={f.watermark} maxLength={120} onChange={(e) => set({ watermark: e.target.value })} /></Field>
              <Field label="Bagian yang disamarkan & alasannya" error={err.redaksi} className="sm:col-span-2"><Input value={f.redaksi} maxLength={1000} onChange={(e) => set({ redaksi: e.target.value })} placeholder="mis. identitas pihak ketiga pada catatan psikososial" /></Field>
            </FormGrid>
            {cfg?.biaya_salinan_aktif ? (
              <FormGrid cols={3}>
                <Field label="Perkiraan biaya" hint={`${rupiah(cfg.biaya_salinan_per_dokumen)} per dokumen${cfg.biaya_salinan_maks > 0 ? `, maks. ${rupiah(cfg.biaya_salinan_maks)}` : ""}`}><p className="pt-2 text-lg font-bold">{rupiah(estimasi)}</p></Field>
                <Field label="Pembayaran"><Checkbox checked={f.biaya_lunas} onChange={(e) => set({ biaya_lunas: e.target.checked })} label="Sudah lunas" /></Field>
                <Field label="No. kuitansi" error={err.no_kuitansi}><Input value={f.no_kuitansi} maxLength={40} onChange={(e) => set({ no_kuitansi: e.target.value })} /></Field>
              </FormGrid>
            ) : (
              <p className="text-xs text-muted">Biaya salinan tidak dikenakan (Pelindungan Data → Pengaturan DPO).</p>
            )}
            <div className="flex justify-end gap-2">
              {rl && <Button variant="outline" onClick={() => setUbah(false)}>Batal</Button>}
              <Button icon={<FileCheck2 />} loading={sibuk} onClick={simpan}>Simpan rilis</Button>
            </div>
          </div>
        )}
        {!rl && !bolehSiapkan && <p className="text-sm text-muted">Salinan belum disiapkan.</p>}
      </div>
      {serahBuka && <SerahModal q={q} onClose={() => setSerahBuka(false)} />}
    </FormSection>
  );
}

function SerahModal({ q, onClose }: { q: Permintaan; onClose: () => void }) {
  const act = usePdpAction();
  const [err, setErr] = useState<Record<string, string>>({});
  const [f, setF] = useState({
    metode: "AMBIL_LANGSUNG", penerima_nama: q.pemohon_nama, penerima_hubungan: LABEL_HUBUNGAN[q.pemohon_hubungan] ?? "", penerima_identitas_no: "",
    diserahkan_at: toInputDateTime(), hash_berkas: "", no_resi: "", catatan: "",
  });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const elektronik = f.metode === "EMAIL_TERENKRIPSI" || f.metode === "PORTAL";
  const fisik = f.metode === "POS_TERCATAT" || f.metode === "KURIR";
  const simpan = async () => {
    setErr({});
    try {
      await act.mutateAsync({ path: `/pelindungan-data/permintaan/${q.id}/serah`, body: { ...f, hash_berkas: elektronik ? f.hash_berkas : "", no_resi: fisik ? f.no_resi : "" } });
      toast.success("Penyerahan dicatat");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="lg" title="Catat penyerahan salinan" footer={<><Button variant="outline" onClick={onClose}>Batal</Button><Button loading={act.isPending} onClick={simpan}>Simpan</Button></>}>
      <FormGrid>
        <Field label="Cara penyerahan" required error={err.metode}><Select value={f.metode} onChange={(e) => set({ metode: e.target.value })} options={opsi(LABEL_METODE_SERAH)} /></Field>
        <Field label="Waktu diserahkan" error={err.diserahkan_at}><Input type="datetime-local" value={f.diserahkan_at} onChange={(e) => set({ diserahkan_at: e.target.value })} /></Field>
        <Field label="Nama penerima" required error={err.penerima_nama}><Input value={f.penerima_nama} maxLength={150} onChange={(e) => set({ penerima_nama: e.target.value })} /></Field>
        <Field label="Hubungan penerima" error={err.penerima_hubungan}><Input value={f.penerima_hubungan} maxLength={60} onChange={(e) => set({ penerima_hubungan: e.target.value })} /></Field>
        <Field label="No. identitas penerima" required={f.metode === "AMBIL_LANGSUNG"} error={err.penerima_identitas_no}><Input value={f.penerima_identitas_no} maxLength={40} onChange={(e) => set({ penerima_identitas_no: e.target.value })} /></Field>
        {fisik && <Field label="No. resi" required error={err.no_resi}><Input value={f.no_resi} maxLength={60} onChange={(e) => set({ no_resi: e.target.value })} /></Field>}
        {elektronik && (
          <Field label="SHA-256 berkas yang dikirim" error={err.hash_berkas} hint="Sidik berkas PDF terenkripsi (64 karakter heksadesimal)" className="sm:col-span-2">
            <Input value={f.hash_berkas} maxLength={64} className="font-mono" onChange={(e) => set({ hash_berkas: e.target.value.trim() })} />
          </Field>
        )}
        <Field label="Catatan" error={err.catatan} className="sm:col-span-2"><Textarea rows={2} maxLength={500} value={f.catatan} onChange={(e) => set({ catatan: e.target.value })} /></Field>
      </FormGrid>
    </Modal>
  );
}

// =============================================================================
// Penyelesaian
// =============================================================================
function PanelSelesai({ q, kirim, err, sibuk }: { q: Permintaan; kirim: Kirim; err: Record<string, string>; sibuk: boolean }) {
  const hapus = q.jenis === "PENGHAPUSAN";
  const { data: ret } = useRetensi(q.id, hapus);
  const terverifikasi = Boolean(q.terverifikasi_at);
  const bolehSelesai = terverifikasi && ["DIVERIFIKASI", "DIPROSES"].includes(q.status);
  const pilihan = Object.keys(LABEL_KEPUTUSAN).filter((k) => {
    if (k === "DITOLAK_RETENSI") return hapus;
    if (k.startsWith("DIPENUHI")) return bolehSelesai && !(k === "DIPENUHI" && hapus && ret && !ret.boleh_hapus_rm);
    return true;
  });
  const [isi, setF] = useState({ keputusan: pilihan[0] ?? "DITOLAK_LAIN", hasil: "", dasar_penolakan: "", hapus_data_non_rm: hapus });
  // Pilihan bisa menyempit setelah cek retensi dimuat → jatuhkan ke pilihan pertama yang sah.
  const f = { ...isi, keputusan: pilihan.includes(isi.keputusan) ? isi.keputusan : (pilihan[0] ?? "DITOLAK_LAIN") };
  const ditolak = f.keputusan.startsWith("DITOLAK");
  const kurangSerah = q.jenis === "SALINAN_RM" && !ditolak && !(q.rilis?.serah?.length);
  return (
    <FormSection title="3. Penyelesaian & jawaban ke pemohon">
      <div className="space-y-4 rounded-xl border border-border p-4">
        {hapus && ret && (
          <Alert tone={ret.boleh_hapus_rm ? "info" : "warning"} title={ret.boleh_hapus_rm ? "Masa retensi RM sudah lewat" : "Rekam medis masih dalam masa retensi"}>
            {ret.alasan}
          </Alert>
        )}
        {q.jenis === "KOREKSI" && (
          <Alert tone="info" title="Koreksi data">
            Lakukan perubahan melalui menu <Link href="/koreksi-data" className="font-semibold underline">Koreksi Data</Link> (data identitas) atau addendum rekam medis oleh PPA terkait, lalu catat hasilnya di sini.
          </Alert>
        )}
        {!terverifikasi && <p className="text-sm text-muted">Tiket belum diverifikasi — hanya dapat ditolak (mis. pemohon tidak berwenang / identitas tidak cocok).</p>}
        <FormGrid>
          <Field label="Keputusan" required error={err.keputusan}><Select value={f.keputusan} onChange={(e) => setF({ ...f, keputusan: e.target.value })} options={pilihan.map((k) => ({ value: k, label: LABEL_KEPUTUSAN[k] }))} /></Field>
          {ditolak ? (
            <Field label="Dasar penolakan" required error={err.dasar_penolakan}><Input value={f.dasar_penolakan} maxLength={500} onChange={(e) => setF({ ...f, dasar_penolakan: e.target.value })} placeholder={f.keputusan === "DITOLAK_RETENSI" ? "Permenkes 24/2022 Ps. 39 — retensi RM" : "mis. pemohon tidak memiliki kewenangan"} /></Field>
          ) : (
            <div />
          )}
          <Field label="Hasil / jawaban ke pemohon" required error={err.hasil} className="sm:col-span-2"><Textarea rows={3} maxLength={2000} value={f.hasil} onChange={(e) => setF({ ...f, hasil: e.target.value })} /></Field>
        </FormGrid>
        {HAPUS_NON_RM.includes(q.jenis) && !ditolak && q.pasien_id && (
          <Checkbox checked={f.hapus_data_non_rm} onChange={(e) => setF({ ...f, hapus_data_non_rm: e.target.checked })} label={`Nonaktifkan izin notifikasi WA/email pasien${hapus ? " & cabut seluruh sesi portal" : ""}`} />
        )}
        {kurangSerah && <Alert tone="warning">Salinan RM belum tercatat diserahkan — catat penyerahan sebelum menyatakan dipenuhi.</Alert>}
        <div className="flex justify-end">
          <Button
            icon={ditolak ? <XCircle /> : <CheckCircle2 />}
            variant={ditolak ? "danger" : "success"}
            loading={sibuk}
            disabled={kurangSerah}
            onClick={() => kirim({ path: `/pelindungan-data/permintaan/${q.id}/selesaikan`, body: { ...f, dasar_penolakan: ditolak ? f.dasar_penolakan : null } }, ditolak ? "Permintaan ditolak" : "Permintaan diselesaikan")}
          >
            {ditolak ? "Tolak permintaan" : "Selesaikan"}
          </Button>
        </div>
      </div>
    </FormSection>
  );
}

// =============================================================================
// Drawer
// =============================================================================
type UbahStatus = { status: "DIPROSES" | "MENUNGGU_PEMOHON" | "DIBATALKAN"; catatan: string; jadiPic: boolean } | null;

export function PermintaanDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const { can, user } = useAuth();
  const sekarang = useSekarang();
  const { data: q, isLoading, error } = usePermintaan(id);
  const act = usePdpAction();
  const [err, setErr] = useState<Record<string, string>>({});
  const [ubahStatus, setUbahStatus] = useState<UbahStatus>(null);
  const kelola = can("permintaan_data.kelola");

  const kirim: Kirim = async ({ method = "post", path, body }, pesan) => {
    setErr({});
    try {
      await act.mutateAsync({ method, path, body });
      toast.success(pesan);
      return true;
    } catch (e) {
      toastGagal(e, { setFields: setErr });
      return false;
    }
  };

  if (isLoading || !q) {
    return (
      <Drawer open onOpenChange={(o) => !o && onClose()} title="Permintaan" width="max-w-4xl">
        {error ? <Alert tone="danger" title="Gagal memuat permintaan">{String(error)}</Alert> : <Spinner className="py-16" />}
      </Drawer>
    );
  }

  const akhir = AKHIR.includes(q.status);
  const terverifikasi = Boolean(q.terverifikasi_at);
  const rincianKoreksi = Array.isArray((q.rincian as { koreksi?: unknown } | null)?.koreksi) ? ((q.rincian as { koreksi: { data?: string; nilai_lama?: string; nilai_baru?: string }[] }).koreksi) : [];

  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      width="max-w-4xl"
      title={`${q.no_tiket} · ${LABEL_JENIS[q.jenis]}`}
      description={<span className="inline-flex flex-wrap items-center gap-2"><StatusBadge status={q.status} map={STATUS_PERMINTAAN} /><SlaBadge sla={q.sla} sekarang={sekarang} panjang /></span>}
      footer={
        kelola && !akhir ? (
          <>
            {terverifikasi && q.status !== "DIPROSES" && <Button variant="outline" icon={<Play />} onClick={() => setUbahStatus({ status: "DIPROSES", catatan: "", jadiPic: true })}>Proses</Button>}
            {q.status !== "MENUNGGU_PEMOHON" && <Button variant="outline" icon={<PauseCircle />} onClick={() => setUbahStatus({ status: "MENUNGGU_PEMOHON", catatan: "", jadiPic: false })}>Menunggu pemohon</Button>}
            <Button variant="danger-ghost" icon={<XCircle />} onClick={() => setUbahStatus({ status: "DIBATALKAN", catatan: "", jadiPic: false })}>Batalkan</Button>
          </>
        ) : undefined
      }
    >
      <div className="space-y-6">
        {q.sla?.level === 2 && <Alert tone="danger" title="Tiket melewati tenggat">Selesaikan segera dan catat alasan keterlambatan pada jawaban ke pemohon.</Alert>}
        <FormSection title="Ringkasan">
          <DescList
            cols={3}
            items={[
              { label: "Pasien", value: q.pasien_nama ? `${q.pasien_nama} (${q.no_rm})` : "Tidak terkait pasien" },
              { label: "Tanggal lahir pasien", value: tanggal(q.pasien_tanggal_lahir) },
              { label: "Sumber", value: LABEL_SUMBER_PERMINTAAN[q.sumber] ?? q.sumber },
              { label: "Pemohon", value: `${q.pemohon_nama} · ${LABEL_HUBUNGAN[q.pemohon_hubungan] ?? q.pemohon_hubungan}` },
              { label: "Identitas", value: q.pemohon_identitas_no ? `${q.pemohon_identitas_jenis ?? ""} ${q.pemohon_identitas_no}` : "-" },
              { label: "Kontak", value: [q.pemohon_hp, q.pemohon_email].filter(Boolean).join(" · ") || "-" },
              { label: "Diterima", value: tanggalJam(q.diterima_at) },
              { label: "Batas verifikasi", value: tanggalJam(q.tenggat_verifikasi_at) },
              { label: "Tenggat layanan", value: q.tenggat_at ? `${tanggalJam(q.tenggat_at)} (${q.sla_jam} jam)` : `${q.sla_jam} jam setelah verifikasi` },
              { label: "Terverifikasi", value: q.terverifikasi_at ? `${tanggalJam(q.terverifikasi_at)} · ${q.verifikator_nama ?? "-"}` : "Belum" },
              { label: "Otorisasi", value: q.otorisasi ? LABEL_OTORISASI[q.otorisasi] ?? q.otorisasi : "-" },
              { label: "PIC", value: q.pic_nama ?? "-" },
            ]}
          />
          <DescList cols={1} items={[{ label: "Uraian permintaan", value: <span className="whitespace-pre-wrap">{q.uraian}</span> }, ...(q.metode_verifikasi ? [{ label: "Cara verifikasi", value: q.metode_verifikasi }] : []), ...(q.consent ? [{ label: "Dasar persetujuan", value: `${q.consent.judul} · ${tanggal(q.consent.ditandatangani_at)}` }] : [])]} />
          {rincianKoreksi.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-muted"><th className="py-1 pr-3">Data</th><th className="py-1 pr-3">Tertulis</th><th className="py-1">Seharusnya</th></tr></thead>
                <tbody>{rincianKoreksi.map((k, i) => (<tr key={i} className="border-t border-border"><td className="py-1 pr-3">{k.data ?? "-"}</td><td className="py-1 pr-3">{k.nilai_lama || "-"}</td><td className="py-1 font-medium">{k.nilai_baru || "-"}</td></tr>))}</tbody>
              </table>
            </div>
          )}
        </FormSection>

        {akhir && (
          <Alert tone={q.status === "SELESAI" ? "success" : q.status === "DITOLAK" ? "danger" : "info"} title={`${STATUS_PERMINTAAN[q.status].label}${q.keputusan ? ` — ${LABEL_KEPUTUSAN[q.keputusan] ?? q.keputusan}` : ""} · ${tanggalJam(q.selesai_at)}${q.penyelesai_nama ? ` · ${q.penyelesai_nama}` : ""}`}>
            {q.hasil && <p className="whitespace-pre-wrap">{q.hasil}</p>}
            {q.dasar_penolakan && <p className="mt-1">Dasar penolakan: {q.dasar_penolakan}</p>}
          </Alert>
        )}

        {!akhir && !terverifikasi && kelola && <PanelVerifikasi q={q} kirim={kirim} err={err} sibuk={act.isPending} />}
        {RILIS_JENIS.includes(q.jenis) && terverifikasi && (q.rilis || !akhir) && <PanelRilis key={`${q.rilis?.id ?? 0}-${q.rilis?.status ?? ""}`} q={q} kirim={kirim} err={err} sibuk={act.isPending} bolehSiapkan={kelola && !akhir && (!q.rilis || q.rilis.status === "DISIAPKAN")} />}
        {!akhir && kelola && <PanelSelesai key={`${q.status}-${q.rilis?.serah?.length ?? 0}`} q={q} kirim={kirim} err={err} sibuk={act.isPending} />}

        <LampiranPanel
          entitas="pdp_permintaan"
          entitasId={q.id}
          title="Lampiran (bukti identitas, surat kuasa, tanda terima)"
          canUpload={can("permintaan_data.kelola", "permintaan_data.serahkan")}
          accept="application/pdf,image/*"
          jenisOptions={["KTP / identitas pemohon", "Surat kuasa", "Dokumen ahli waris / KK", "Surat resmi APH / penetapan pengadilan", "Tanda terima", "Lainnya"]}
        />

        <FormSection title="Linimasa">
          <ol className="space-y-2 border-l-2 border-border pl-4">
            {(q.log ?? []).map((l) => (
              <li key={l.id} className="relative text-sm">
                <span className={`absolute -left-[1.4rem] top-1.5 size-2.5 rounded-full ${l.aksi.startsWith("ESKALASI") ? "bg-danger" : "bg-primary-500"}`} />
                <p className="font-medium">{LABEL_LOG[l.aksi] ?? l.aksi}</p>
                <p className="text-xs text-muted">{tanggalJam(l.created_at)} · {l.pengguna_nama ?? "Sistem"}{l.catatan ? ` — ${l.catatan}` : ""}</p>
              </li>
            ))}
          </ol>
        </FormSection>
      </div>

      <Modal
        open={ubahStatus !== null}
        onOpenChange={(o) => !o && setUbahStatus(null)}
        title={ubahStatus?.status === "DIPROSES" ? "Proses permintaan" : ubahStatus?.status === "MENUNGGU_PEMOHON" ? "Menunggu kelengkapan pemohon" : "Batalkan permintaan"}
        footer={
          <>
            <Button variant="outline" onClick={() => setUbahStatus(null)}>Kembali</Button>
            <Button
              variant={ubahStatus?.status === "DIBATALKAN" ? "danger" : "primary"}
              loading={act.isPending}
              onClick={async () => {
                if (!ubahStatus) return;
                const ok = await kirim({ path: `/pelindungan-data/permintaan/${q.id}/status`, body: { status: ubahStatus.status, catatan: ubahStatus.catatan || undefined, pic_id: ubahStatus.jadiPic ? user?.id : undefined } }, "Status permintaan diperbarui");
                if (ok) setUbahStatus(null);
              }}
            >
              Simpan
            </Button>
          </>
        }
      >
        {ubahStatus && (
          <div className="space-y-3">
            {ubahStatus.status === "MENUNGGU_PEMOHON" && <Alert tone="warning">Tenggat tetap berjalan. Catat kelengkapan apa yang diminta dari pemohon.</Alert>}
            <Field label="Catatan" required={ubahStatus.status !== "DIPROSES"} error={err.catatan}><Textarea rows={3} maxLength={1000} value={ubahStatus.catatan} onChange={(e) => setUbahStatus({ ...ubahStatus, catatan: e.target.value })} /></Field>
            {ubahStatus.status === "DIPROSES" && <Checkbox checked={ubahStatus.jadiPic} onChange={(e) => setUbahStatus({ ...ubahStatus, jadiPic: e.target.checked })} label="Jadikan saya penanggung jawab (PIC)" />}
          </div>
        )}
      </Modal>
    </Drawer>
  );
}
