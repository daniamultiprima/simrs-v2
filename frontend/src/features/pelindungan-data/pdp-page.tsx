"use client";

/**
 * PELINDUNGAN DATA PRIBADI (UU 27/2022 + PP 33/2026, berlaku 16-01-2027).
 * Tab: Ringkasan · ROPA · Prosesor & PKS · DPIA · Insiden · Pengaturan DPO.
 * Panel tab dimuat lazy (PERFORMA.md) — modul tab diunduh saat tab dibuka.
 */
import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, BookLock, ClipboardList, FileWarning, Handshake, Inbox, Save, Settings2, ShieldCheck, Siren } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal } from "@/lib/format";
import { api } from "@/lib/api";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Switch, Textarea } from "@/components/ui/input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { AngkaInput, TeleponInput, UangInput } from "@/components/ui/standar-input";
import { Alert, Spinner } from "@/components/ui/feedback";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { LABEL_JENIS, pdpKeys, usePengaturanPdp, useRingkasanPdp, type JenisPermintaan, type PengaturanPdp } from "./api";
import { useQueryClient } from "@tanstack/react-query";

const muat = () => <Spinner className="py-16" />;
const RopaTab = dynamic(() => import("./ropa-tab").then((m) => m.RopaTab), { loading: muat });
const ProsesorTab = dynamic(() => import("./prosesor-tab").then((m) => m.ProsesorTab), { loading: muat });
const DpiaTab = dynamic(() => import("./dpia-tab").then((m) => m.DpiaTab), { loading: muat });
const InsidenTab = dynamic(() => import("./insiden-tab").then((m) => m.InsidenTab), { loading: muat });

function hariMenuju(tgl: string) {
  const ms = new Date(`${tgl}T00:00:00`).getTime() - Date.now();
  return Math.ceil(ms / 86_400_000);
}

function Ringkasan() {
  const { data } = useRingkasanPdp();
  const { can } = useAuth();
  if (!data) return <Spinner className="py-16" />;
  const sisa = hariMenuju(data.berlaku_pp);
  return (
    <div className="space-y-5">
      <Alert tone={sisa > 0 ? "warning" : "info"} title={sisa > 0 ? `PP 33/2026 berlaku penuh ${tanggal(data.berlaku_pp)} (${sisa} hari lagi)` : `PP 33/2026 berlaku sejak ${tanggal(data.berlaku_pp)}`}>
        Kewajiban: ROPA, DPIA untuk pemrosesan berisiko tinggi, layanan hak subjek data ≤ 3×24 jam, notifikasi kegagalan pelindungan data ≤ 3×24 jam, DPO, PKS prosesor.
        Denda administratif s.d. 2% pendapatan tahunan (Ps. 185).
      </Alert>
      {!data.dpo_terisi && (
        <Alert tone="danger" title="Kontak Pejabat Pelindungan Data (DPO) belum diisi">
          Isi di tab Pengaturan DPO — kontak ini tampil di portal pasien.
        </Alert>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Permintaan subjek terbuka" value={angka(data.permintaan.terbuka)} icon={<Inbox />} tone="primary" hint={`${data.permintaan.selesai_30} selesai 30 hari terakhir`} />
        <StatCard label="Lewat tenggat 3×24 jam" value={angka(data.permintaan.lewat)} icon={<AlertTriangle />} tone={data.permintaan.lewat ? "danger" : "success"} hint={`${data.permintaan.mendekati} mendekati tenggat`} />
        <StatCard label="Insiden terbuka" value={angka(data.insiden.terbuka)} icon={<Siren />} tone={data.insiden.notifikasi_lewat ? "danger" : data.insiden.terbuka ? "warning" : "success"} hint={`${data.insiden.belum_notifikasi} belum dinotifikasi`} />
        <StatCard label="DPIA menunggu DPO" value={angka(data.dpia.menunggu_dpo)} icon={<ClipboardList />} tone={data.dpia.menunggu_dpo ? "warning" : "info"} hint={`${data.dpia.disetujui} disetujui`} />
        <StatCard label="ROPA aktif" value={angka(data.ropa.aktif)} icon={<BookLock />} tone="info" hint={`${data.ropa.draf} draf · ${data.ropa.perlu_tinjau} perlu ditinjau`} />
        <StatCard label="ROPA wajib DPIA belum ada" value={angka(data.ropa.dpia_kurang)} icon={<FileWarning />} tone={data.ropa.dpia_kurang ? "danger" : "success"} />
        <StatCard label="Prosesor aktif" value={angka(data.prosesor.aktif)} icon={<Handshake />} tone="accent" hint={`${data.prosesor.tanpa_klausul} tanpa klausul PDP`} />
        <StatCard label="PKS kedaluwarsa" value={angka(data.prosesor.kedaluwarsa)} icon={<FileWarning />} tone={data.prosesor.kedaluwarsa ? "danger" : "success"} hint={`${data.prosesor.segera_berakhir} berakhir ≤ 60 hari`} />
      </div>
      {can("permintaan_data.lihat", "permintaan_data.kelola") && (
        <Card>
          <CardHeader title="Permintaan hak subjek data & salinan rekam medis" description="Tiket akses, salinan RM, koreksi, penghapusan, keberatan — dikelola Instalasi Rekam Medis." actions={<Link href="/pelepasan-informasi" className="text-sm font-semibold text-primary-600">Buka daftar permintaan →</Link>} />
        </Card>
      )}
    </div>
  );
}

function PengaturanTab() {
  const { can } = useAuth();
  const { data, isLoading } = usePengaturanPdp();
  if (isLoading || !data) return <Spinner className="py-16" />;
  return <FormPengaturan key={JSON.stringify(data)} awal={data} bolehUbah={can("pdp.kelola")} />;
}

function FormPengaturan({ awal, bolehUbah }: { awal: PengaturanPdp; bolehUbah: boolean }) {
  const qc = useQueryClient();
  const [f, setF] = useState<PengaturanPdp>(awal);
  const [err, setErr] = useState<Record<string, string>>({});
  const [simpan, setSimpan] = useState(false);
  const set = (p: Partial<PengaturanPdp>) => setF((x) => ({ ...x, ...p }));
  const kirim = async () => {
    setSimpan(true);
    setErr({});
    try {
      await api.put("/pengaturan/pdp", { ...f, _dasar: awal });
      await qc.invalidateQueries({ queryKey: pdpKeys.all });
      await qc.invalidateQueries({ queryKey: ["pengaturan"] });
      toast.success("Pengaturan pelindungan data disimpan");
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    } finally {
      setSimpan(false);
    }
  };
  return (
    <Card>
      <div className="space-y-8">
        <FormSection title="Pejabat Pelindungan Data Pribadi (DPO)" description="UU 27/2022 Ps. 53 — kontak ini ditampilkan di portal pasien (halaman Privasi & Data Saya).">
          <FormGrid>
            <Field label="Nama DPO" required error={err.dpo_nama}><Input value={f.dpo_nama} disabled={!bolehUbah} onChange={(e) => set({ dpo_nama: e.target.value })} /></Field>
            <Field label="Jabatan" error={err.dpo_jabatan}><Input value={f.dpo_jabatan} disabled={!bolehUbah} onChange={(e) => set({ dpo_jabatan: e.target.value })} /></Field>
            <Field label="Email" error={err.dpo_email}><Input type="email" value={f.dpo_email} disabled={!bolehUbah} onChange={(e) => set({ dpo_email: e.target.value })} /></Field>
            <Field label="Telepon / WA" error={err.dpo_telepon}><TeleponInput value={f.dpo_telepon} disabled={!bolehUbah} onChange={(v) => set({ dpo_telepon: v })} /></Field>
            <Field label="Alamat surat" className="sm:col-span-2" error={err.dpo_alamat}><Input value={f.dpo_alamat} disabled={!bolehUbah} onChange={(e) => set({ dpo_alamat: e.target.value })} /></Field>
          </FormGrid>
        </FormSection>
        <FormSection title="Kebijakan privasi" description="Ringkasan kebijakan privasi untuk pasien (teks biasa). Tampil di portal.">
          <FormGrid cols={1}>
            <Field label="Versi / tanggal berlaku" error={err.kebijakan_versi} className="max-w-xs"><Input value={f.kebijakan_versi} disabled={!bolehUbah} placeholder="mis. v1 — 16/01/2027" onChange={(e) => set({ kebijakan_versi: e.target.value })} /></Field>
            <Field label="Isi kebijakan" error={err.kebijakan_privasi}><Textarea rows={8} value={f.kebijakan_privasi} disabled={!bolehUbah} onChange={(e) => set({ kebijakan_privasi: e.target.value })} /></Field>
          </FormGrid>
        </FormSection>
        <FormSection title="Tenggat layanan hak subjek data (jam)" description="Bawaan 72 jam (3×24 jam) sejak permintaan diterima & diverifikasi — PP 33/2026. Jam verifikasi = batas waktu memverifikasi identitas pemohon.">
          <FormGrid cols={4}>
            {(Object.keys(LABEL_JENIS) as JenisPermintaan[]).map((j) => (
              <Field key={j} label={LABEL_JENIS[j]} error={err[`sla_jam.${j}`]}>
                <AngkaInput value={f.sla_jam[j]} disabled={!bolehUbah} onChange={(v) => set({ sla_jam: { ...f.sla_jam, [j]: v === "" ? 0 : v } })} />
              </Field>
            ))}
            <Field label="Batas verifikasi identitas (jam)" error={err.jam_verifikasi}><AngkaInput value={f.jam_verifikasi} disabled={!bolehUbah} onChange={(v) => set({ jam_verifikasi: v === "" ? 0 : v })} /></Field>
            <Field label="Peringatan mendekati tenggat (%)" error={err.ambang_eskalasi_persen} hint="Eskalasi level 1 saat waktu terpakai ≥ nilai ini"><AngkaInput value={f.ambang_eskalasi_persen} disabled={!bolehUbah} onChange={(v) => set({ ambang_eskalasi_persen: v === "" ? 0 : v })} /></Field>
          </FormGrid>
        </FormSection>
        <FormSection title="Biaya salinan rekam medis" description="Opsional — sesuai kebijakan tarif RS. Biaya harus lunas sebelum salinan disetujui.">
          <FormGrid cols={3}>
            <Field label="Kenakan biaya"><Switch checked={f.biaya_salinan_aktif} disabled={!bolehUbah} onChange={(v) => set({ biaya_salinan_aktif: v })} label={f.biaya_salinan_aktif ? "Ya" : "Tidak"} /></Field>
            <Field label="Biaya per dokumen" error={err.biaya_salinan_per_dokumen}><UangInput value={f.biaya_salinan_per_dokumen} disabled={!bolehUbah || !f.biaya_salinan_aktif} onChange={(v) => set({ biaya_salinan_per_dokumen: Number(v ?? 0) })} /></Field>
            <Field label="Biaya maksimum (0 = tanpa batas)" error={err.biaya_salinan_maks}><UangInput value={f.biaya_salinan_maks} disabled={!bolehUbah || !f.biaya_salinan_aktif} onChange={(v) => set({ biaya_salinan_maks: Number(v ?? 0) })} /></Field>
          </FormGrid>
        </FormSection>
        <FormSection title="Lembaga pelindungan data" description="Tujuan notifikasi kegagalan pelindungan data (UU PDP Ps. 46).">
          <FormGrid>
            <Field label="Nama lembaga" error={err.lembaga_nama}><Input value={f.lembaga_nama} disabled={!bolehUbah} onChange={(e) => set({ lembaga_nama: e.target.value })} /></Field>
            <Field label="Kontak / kanal pelaporan" error={err.lembaga_kontak}><Input value={f.lembaga_kontak} disabled={!bolehUbah} onChange={(e) => set({ lembaga_kontak: e.target.value })} /></Field>
          </FormGrid>
        </FormSection>
        {bolehUbah && (
          <div className="flex justify-end">
            <Button icon={<Save />} loading={simpan} onClick={kirim}>Simpan pengaturan</Button>
          </div>
        )}
      </div>
    </Card>
  );
}

export function PdpPage() {
  const { can } = useAuth();
  const [t, setT] = useUrlState({ tab: "ringkasan" });
  return (
    <div className="space-y-5">
      <PageHeader title="Pelindungan Data Pribadi" description="UU 27/2022 & PP 33/2026 — catatan pemrosesan (ROPA), DPIA, prosesor & PKS, insiden, dan kontak DPO." />
      <Tabs
        value={t.tab}
        onValueChange={(tab) => setT({ tab })}
        items={[
          { value: "ringkasan", label: "Ringkasan", icon: <ShieldCheck /> },
          { value: "ropa", label: "ROPA", icon: <BookLock /> },
          { value: "prosesor", label: "Prosesor & PKS", icon: <Handshake /> },
          { value: "dpia", label: "DPIA", icon: <ClipboardList /> },
          { value: "insiden", label: "Insiden", icon: <Siren />, hidden: !can("pdp.insiden", "pdp.dpo") },
          { value: "pengaturan", label: "Pengaturan DPO", icon: <Settings2 /> },
        ]}
      >
        <TabPanel value="ringkasan" className="pt-5"><Ringkasan /></TabPanel>
        <TabPanel value="ropa" className="pt-5">{t.tab === "ropa" && <RopaTab />}</TabPanel>
        <TabPanel value="prosesor" className="pt-5">{t.tab === "prosesor" && <ProsesorTab />}</TabPanel>
        <TabPanel value="dpia" className="pt-5">{t.tab === "dpia" && <DpiaTab />}</TabPanel>
        <TabPanel value="insiden" className="pt-5">{t.tab === "insiden" && <InsidenTab />}</TabPanel>
        <TabPanel value="pengaturan" className="pt-5">{t.tab === "pengaturan" && <PengaturanTab />}</TabPanel>
      </Tabs>
    </div>
  );
}
