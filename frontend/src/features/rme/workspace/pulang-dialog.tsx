"use client";

/**
 * Dialog PULANGKAN pasien (selesai pelayanan).
 * Untuk rawat inap, bed otomatis dibebaskan & biaya kamar dihitung final.
 */
import { useState } from "react";
import { toast } from "sonner";
import { LogOut, Send } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { parseDate, toInputDateTime } from "@/lib/format";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/feedback";
import { RefSelect } from "@/components/shared/ref-select";
import { useKunjunganAction } from "../kunjungan-hooks";
import { PrbDialog, usePrbSaran } from "@/features/bpjs/prb-dialog";
import { useAuth } from "@/hooks/use-auth";
import { STATUS_RUJUKAN, useRujukanList, useStatusRujukan } from "@/features/rujukan/api";
import type { KunjunganDetail } from "../types";

type Props = {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  kunjungan: KunjunganDetail;
  diagnosaCount: number;
  /** Cara pulang terpilih saat dibuka (mis. "DIRUJUK" dari alur Rujuk ke RS lain). */
  caraAwal?: string;
  /** Buka form Rujuk ke RS lain (bila cara pulang Dirujuk tetapi rujukan belum dibuat). */
  onRujuk?: () => void;
};

/** Isi form baru dibuat setiap dialog dibuka (state awal selalu bersih). */
export function PulangDialog(props: Props) {
  return props.open ? <PulangForm {...props} /> : null;
}

function PulangForm({ open, onOpenChange, kunjungan, diagnosaCount, caraAwal, onRujuk }: Props) {
  const { pulang } = useKunjunganAction();
  const { can } = useAuth();
  const [cara, setCara] = useState(caraAwal ?? "");
  const [keadaan, setKeadaan] = useState("");
  const [waktu, setWaktu] = useState(() => toInputDateTime());
  const [kontrol, setKontrol] = useState("");
  const [catatan, setCatatan] = useState("");
  const [noSuratMeninggal, setNoSuratMeninggal] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const ri = kunjungan.jenis === "RI";
  const meninggal = cara === "MENINGGAL";

  /** Keadaan meninggal < 48 / ≥ 48 jam sejak mulai dirawat (RL 3 rawat inap) untuk waktu pulang `w`. */
  const keadaanMeninggal = (w: string) => {
    const masuk = parseDate(kunjungan.waktu_mulai ?? kunjungan.waktu_daftar)?.getTime();
    const keluar = w ? new Date(w).getTime() : Date.now();
    return masuk && keluar - masuk >= 48 * 3_600_000 ? "MENINGGAL_LEBIH_48" : "MENINGGAL_KURANG_48";
  };
  /** Cara pulang "Meninggal" → keadaan otomatis dari lama dirawat. */
  const pilihCara = (v: string) => {
    setCara(v);
    if (v === "MENINGGAL") setKeadaan(keadaanMeninggal(waktu));
    else if (keadaan.startsWith("MENINGGAL")) setKeadaan("");
  };
  /** Waktu pulang diubah SETELAH memilih "Meninggal" → hitung ulang < / ≥ 48 jam (sebelumnya tertinggal nilai lama). */
  const ubahWaktu = (w: string) => {
    setWaktu(w);
    if (cara === "MENINGGAL" && keadaan.startsWith("MENINGGAL")) setKeadaan(keadaanMeninggal(w));
  };
  // [BPJS] Pasien JKN ber-SEP: perbarui tanggal pulang SEP (rawat inap) & buat surat kontrol.
  const jkn = kunjungan.penjamin_jenis === "BPJS" && Boolean(kunjungan.no_sep);
  const [updateSep, setUpdateSep] = useState(jkn && kunjungan.jenis === "RI");
  const [suratKontrol, setSuratKontrol] = useState(jkn);
  // [BPJS] Kelayakan PRB (diagnosis kronis stabil) → tawarkan penerbitan SRB setelah pulang.
  const prb = usePrbSaran(kunjungan.id, jkn && !ri);
  const prbLayak = Boolean(prb.data?.layak && !prb.data?.noSrb);
  const [buatSrb, setBuatSrb] = useState(true);
  const [tahapPrb, setTahapPrb] = useState(false);
  // [RUJUKAN] Cara pulang "Dirujuk" → tautkan ke rujukan keluar kunjungan ini (surat rujukan, BPJS, SATUSEHAT).
  const dirujuk = cara === "DIRUJUK";
  const bisaLihatRujukan = can("rujukan.lihat", "rujukan.kelola");
  const rujukan = useRujukanList({ kunjungan_id: kunjungan.id, arah: "KELUAR", dari: String(kunjungan.waktu_daftar ?? "").slice(0, 10) || undefined }, { enabled: dirujuk && bisaLihatRujukan });
  const rujukanAktif = dirujuk && bisaLihatRujukan ? (rujukan.data?.data ?? []).filter((r) => !["BATAL", "DITOLAK"].includes(r.status)) : [];
  const [tanpaRujukan, setTanpaRujukan] = useState(false);
  const ubahStatusRujukan = useStatusRujukan();

  /** Langkah BPJS setelah pulang. Gagal tidak membatalkan pulang — petugas bisa mengulang di menu Bridging BPJS. */
  const langkahBpjs = async () => {
    if (updateSep && kunjungan.jenis === "RI") {
      const statusPulang = { ATAS_PERSETUJUAN: "1", KONTROL: "1", APS: "3", MENINGGAL: "4" }[cara] ?? "5";
      try {
        const tgl = (waktu || toInputDateTime()).slice(0, 10);
        await api.put(`/bpjs/sep/${kunjungan.no_sep}/tgl-pulang`, { statusPulang, tglPulang: tgl, ...(statusPulang === "4" ? { noSuratMeninggal: noSuratMeninggal.trim(), tglMeninggal: tgl } : {}) });
        toast.success("Tanggal pulang SEP diperbarui");
      } catch (e) {
        toast.warning(`Update tanggal pulang SEP gagal: ${errorMessage(e)}`);
      }
    }
    if (suratKontrol && kontrol && !meninggal) {
      try {
        const r = await api.post<{ noSuratKontrol?: string }>("/bpjs/surat-kontrol", { kunjungan_id: kunjungan.id, tglRencanaKontrol: kontrol });
        toast.success(`Surat kontrol BPJS: ${r?.noSuratKontrol ?? "terbit"}`);
      } catch (e) {
        toast.warning(`Surat kontrol BPJS gagal: ${errorMessage(e)}`);
      }
    }
  };

  const submit = async () => {
    if (pulang.isPending) return;
    const e: Record<string, string> = {};
    if (!cara) e.cara_pulang = "Pilih cara pulang";
    if (cara === "DIRAWAT") e.cara_pulang = "Untuk rawat inap gunakan tombol \"Rawat Inapkan\" (admisi) — bukan Pulangkan";
    if (ri && !keadaan) e.keadaan_pulang = "Keadaan pulang wajib dipilih untuk rawat inap";
    if (meninggal && keadaan && !keadaan.startsWith("MENINGGAL")) e.keadaan_pulang = "Pilih keadaan \"Meninggal < 48 jam\" / \"≥ 48 jam\"";
    if (!meninggal && keadaan.startsWith("MENINGGAL")) e.cara_pulang = "Keadaan Meninggal — cara pulang harus \"Meninggal\"";
    if (waktu && waktu > toInputDateTime()) e.waktu_selesai = "Waktu pulang tidak boleh melebihi sekarang";
    if (cara === "KONTROL" && !kontrol) e.kontrol_tanggal = "Isi tanggal kontrol ulang";
    if (kontrol && kontrol < (waktu || toInputDateTime()).slice(0, 10)) e.kontrol_tanggal = "Tanggal kontrol tidak boleh sebelum tanggal pulang";
    if (meninggal && jkn && ri && updateSep && !noSuratMeninggal.trim()) e.no_surat_meninggal = "No. surat kematian wajib untuk update SEP pasien meninggal";
    if (dirujuk && bisaLihatRujukan && !rujukan.isLoading && rujukanAktif.length === 0 && !tanpaRujukan) e.cara_pulang = "Buat rujukan keluar dulu (tombol Buat rujukan) atau centang \"tanpa surat rujukan SIMRS\"";
    setErrors(e);
    if (Object.keys(e).length) return;
    try {
      await pulang.mutateAsync({
        id: kunjungan.id,
        cara_pulang: cara,
        keadaan_pulang: keadaan || null,
        waktu_selesai: waktu ? waktu.replace("T", " ") : undefined,
        catatan: catatan.trim() || null,
        kontrol_tanggal: meninggal ? null : kontrol || null,
      });
      toast.success("Pelayanan pasien selesai");
      // Pasien berangkat ke faskes tujuan → rujukan yang masih DIBUAT menjadi DIKIRIM.
      if (dirujuk && can("rujukan.kelola")) {
        for (const r of rujukanAktif.filter((x) => x.status === "DIBUAT")) {
          await ubahStatusRujukan.mutateAsync({ id: r.id, status: "DIKIRIM" }).catch((x) => toast.warning(`Status rujukan ${r.no_rujukan}: ${errorMessage(x)}`));
        }
      }
      if (jkn) await langkahBpjs();
      if (jkn && prbLayak && buatSrb && !meninggal) {
        setTahapPrb(true); // lanjut ke form SRB; dialog pulang ditutup setelahnya
        return;
      }
      onOpenChange(false);
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    }
  };

  if (tahapPrb) return <PrbDialog open kunjunganId={kunjungan.id} onOpenChange={(o) => !o && onOpenChange(false)} />;

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={
        <span className="flex items-center gap-2">
          <LogOut className="size-5 text-primary-600" /> Pulangkan Pasien
        </span>
      }
      description={`${kunjungan.pasien_nama} · ${kunjungan.no_registrasi}`}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button onClick={submit} loading={pulang.isPending}>
            Selesaikan Pelayanan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {diagnosaCount === 0 && (
          <Alert tone="warning" title="Diagnosis belum diisi">
            Lengkapi diagnosis ICD-10 sebelum memulangkan pasien agar resume & klaim lengkap.
          </Alert>
        )}
        {kunjungan.jenis === "RI" && <Alert tone="info">Bed akan dibebaskan dan biaya kamar dihitung final sampai waktu pulang.</Alert>}
        <FormGrid cols={2}>
          <Field label="Cara pulang" required error={errors.cara_pulang}>
            <RefSelect kategori="CARA_PULANG" value={cara} onChange={(e) => pilihCara(e.target.value)} invalid={!!errors.cara_pulang} />
          </Field>
          <Field label="Keadaan pulang" required={ri} error={errors.keadaan_pulang} hint={meninggal ? "Otomatis dari lama dirawat — periksa kembali." : undefined}>
            <RefSelect kategori="KEADAAN_PULANG" value={keadaan} onChange={(e) => setKeadaan(e.target.value)} invalid={!!errors.keadaan_pulang} />
          </Field>
          <Field label="Waktu pulang" error={errors.waktu_selesai}>
            <Input type="datetime-local" value={waktu} max={toInputDateTime()} onChange={(e) => ubahWaktu(e.target.value)} invalid={!!errors.waktu_selesai} />
          </Field>
          {!meninggal && (
            <Field label="Tanggal kontrol" error={errors.kontrol_tanggal}>
              <Input type="date" value={kontrol} min={(waktu || toInputDateTime()).slice(0, 10)} onChange={(e) => setKontrol(e.target.value)} invalid={!!errors.kontrol_tanggal} />
            </Field>
          )}
        </FormGrid>
        {dirujuk && bisaLihatRujukan && rujukanAktif.length > 0 && (
          <Alert tone="success" title="Tertaut ke rujukan keluar">
            {rujukanAktif.map((r) => `${r.no_rujukan} → ${r.faskes_nama} (${STATUS_RUJUKAN[r.status].label}${r.no_rujukan_bpjs ? `, BPJS ${r.no_rujukan_bpjs}` : ""})`).join("; ")}
          </Alert>
        )}
        {dirujuk && (!bisaLihatRujukan || (!rujukan.isLoading && rujukanAktif.length === 0)) && (
          <Alert tone="warning" title="Belum ada rujukan keluar untuk kunjungan ini">
            <p>Surat rujukan, nomor rujukan BPJS (pasien JKN), lembar transfer & SATUSEHAT Rujukan dibuat dari form Rujuk ke RS lain.</p>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              {onRujuk && (
                <Button size="sm" icon={<Send />} onClick={onRujuk}>
                  Buat rujukan
                </Button>
              )}
              {bisaLihatRujukan && <Checkbox label="Lanjutkan tanpa surat rujukan SIMRS (dicatat di catatan)" checked={tanpaRujukan} onChange={(e) => setTanpaRujukan(e.target.checked)} />}
            </div>
          </Alert>
        )}
        {meninggal && <Alert tone="warning">Status pasien di data induk akan ditandai meninggal. Terbitkan Surat Keterangan Kematian dari menu Surat.</Alert>}
        <Field label="Catatan">
          <Textarea rows={2} value={catatan} maxLength={400} onChange={(e) => setCatatan(e.target.value)} />
        </Field>
        {jkn && (
          <div className="space-y-2 rounded-xl border border-border bg-surface-2/60 p-3">
            <p className="text-xs font-bold uppercase tracking-wide text-muted">BPJS (SEP {kunjungan.no_sep})</p>
            {kunjungan.jenis === "RI" && <Checkbox label="Perbarui tanggal pulang di SEP" checked={updateSep} onChange={(e) => setUpdateSep(e.target.checked)} />}
            {kunjungan.jenis === "RI" && updateSep && meninggal && (
              <Field label="No. surat kematian" required error={errors.no_surat_meninggal}>
                <Input value={noSuratMeninggal} maxLength={40} onChange={(e) => setNoSuratMeninggal(e.target.value)} invalid={!!errors.no_surat_meninggal} />
              </Field>
            )}
            <Checkbox label={kontrol ? "Terbitkan surat kontrol BPJS untuk tanggal kontrol" : "Terbitkan surat kontrol BPJS (isi tanggal kontrol)"} checked={suratKontrol && !meninggal} onChange={(e) => setSuratKontrol(e.target.checked)} disabled={!kontrol || meninggal} />
            {prbLayak && !meninggal && (
              <Checkbox
                label={`Diagnosis ${prb.data?.diagnosa ?? ""} masuk program PRB ${prb.data?.program?.nama ?? ""} — terbitkan Surat Rujuk Balik setelah pulang`}
                checked={buatSrb}
                onChange={(e) => setBuatSrb(e.target.checked)}
              />
            )}
            {prb.data?.noSrb && <p className="text-xs text-muted">SRB sudah terbit: {prb.data.noSrb}</p>}
          </div>
        )}
      </div>
    </Modal>
  );
}
