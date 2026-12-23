"use client";

/**
 * CEK ELIGIBILITAS TPA di form pendaftaran — tampil hanya bila penjamin terpilih dipetakan ke TPA.
 * Host-to-host: kirim ke TPA. TPA manual: petugas mencatat hasil cek dari portal/telepon TPA.
 * Hasil TPA ditampilkan berdampingan dengan plafon kontrak internal. Pendaftaran tetap bisa dilanjutkan
 * (keputusan penjaminan akhir lewat GL/LOG — menu Bridging TPA).
 */
import { useState } from "react";
import { BadgeCheck, Search, ShieldAlert } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/feedback";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input } from "@/components/ui/input";
import { useInfoPenjamin, type HasilEligibilitas, type JenisLayanan } from "./api";

export function EligibilitasTpa({ pasienId, penjaminId, jenisLayanan, kunjunganId }: { pasienId: number | null | undefined; penjaminId: number | null | undefined; jenisLayanan: JenisLayanan; kunjunganId?: number | null }) {
  const { can } = useAuth();
  const info = useInfoPenjamin(penjaminId, Boolean(pasienId) && can("tpa.eligibilitas", "tpa.lihat", "pendaftaran.lihat"));
  const [noPeserta, setNoPeserta] = useState("");
  const [manual, setManual] = useState({ eligible: true, ref_tpa: "", catatan: "" });
  const [hasil, setHasil] = useState<HasilEligibilitas | null>(null);
  const [loading, setLoading] = useState(false);
  const [galat, setGalat] = useState<Record<string, string>>({});
  const i = info.data;
  if (!pasienId || !i || !i.lewat_tpa) return null;
  const bolehCek = can("tpa.eligibilitas");

  const cek = async () => {
    setLoading(true);
    setGalat({});
    setHasil(null);
    try {
      const r = await api.post<HasilEligibilitas>("/tpa/eligibilitas", {
        pasien_id: pasienId,
        penjamin_id: penjaminId,
        jenis_layanan: jenisLayanan,
        kunjungan_id: kunjunganId ?? null,
        no_peserta: noPeserta.trim() || null,
        ...(i.mode === "MANUAL" ? { manual: { eligible: manual.eligible, ref_tpa: manual.ref_tpa || null, catatan: manual.catatan || null } } : {}),
      });
      setHasil(r);
    } catch (e) {
      toastGagal(e, { setFields: setGalat });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-border p-3 sm:col-span-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">Penjaminan lewat TPA: {i.tpa.nama}</span>
        <Badge tone={i.mode === "MANUAL" ? "neutral" : i.koneksi_aktif ? "success" : "warning"}>{i.mode === "MANUAL" ? "manual" : i.koneksi_aktif ? "host-to-host" : "koneksi belum aktif"}</Badge>
        {jenisLayanan === "RI" && i.wajib_gl_ri && <Badge tone="info">Rawat inap wajib GL awal</Badge>}
      </div>
      {bolehCek && (
        <FormGrid cols={2}>
          <Field label="No. peserta / polis" error={galat.no_peserta} hint="Kosong = dari kepesertaan kontrak penjamin">
            <Input value={noPeserta} onChange={(e) => setNoPeserta(e.target.value)} maxLength={60} invalid={Boolean(galat.no_peserta)} />
          </Field>
          {i.mode === "MANUAL" && (
            <>
              <Field label="Ref. cek TPA (portal/telepon)">
                <Input value={manual.ref_tpa} onChange={(e) => setManual({ ...manual, ref_tpa: e.target.value })} maxLength={80} />
              </Field>
              <Field label="Catatan hasil cek">
                <Input value={manual.catatan} onChange={(e) => setManual({ ...manual, catatan: e.target.value })} maxLength={255} />
              </Field>
              <Checkbox label="Peserta eligible menurut TPA" checked={manual.eligible} onChange={(e) => setManual({ ...manual, eligible: e.target.checked })} />
            </>
          )}
          <div className="flex items-end">
            <Button variant="outline" icon={<Search />} loading={loading} onClick={cek} disabled={i.mode === "HOST_TO_HOST" && !i.koneksi_aktif}>
              {i.mode === "MANUAL" ? "Catat hasil cek" : "Cek eligibilitas TPA"}
            </Button>
          </div>
        </FormGrid>
      )}
      {i.mode === "HOST_TO_HOST" && !i.koneksi_aktif && <Alert tone="warning">Koneksi TPA belum diaktifkan Super Admin — cek eligibilitas lewat portal TPA.</Alert>}
      {hasil && (
        <Alert tone={hasil.hasil === "ELIGIBLE" ? "success" : hasil.hasil === "GAGAL" ? "warning" : "danger"} title={hasil.hasil === "ELIGIBLE" ? "Peserta eligible" : hasil.hasil === "GAGAL" ? "TPA tidak dapat dihubungi" : "Peserta TIDAK eligible"}>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {hasil.hasil === "ELIGIBLE" ? <BadgeCheck className="size-4" /> : <ShieldAlert className="size-4" />}
            <span>No. peserta {hasil.no_peserta}</span>
            {hasil.plan && <span>· plan {hasil.plan}</span>}
            {hasil.sisa_limit != null && <span>· sisa limit TPA {rupiah(hasil.sisa_limit)}</span>}
            {hasil.ref_tpa && <span>· ref {hasil.ref_tpa}</span>}
          </div>
          {hasil.pesan && <div className="mt-1 text-sm">{hasil.pesan}</div>}
          <div className="mt-1 text-xs">
            Kontrak RS:{" "}
            {hasil.kontrak.dijamin
              ? `${hasil.kontrak.kontrak?.no_kontrak ?? ""} · plafon kunjungan ${hasil.kontrak.plafon_kunjungan != null ? rupiah(hasil.kontrak.plafon_kunjungan) : "tanpa batas"} · sisa plafon tahunan ${hasil.kontrak.sisa_plafon_tahunan != null ? rupiah(hasil.kontrak.sisa_plafon_tahunan) : "tanpa batas"}`
              : (hasil.kontrak.alasan ?? "tidak dijamin")}
          </div>
        </Alert>
      )}
    </div>
  );
}
