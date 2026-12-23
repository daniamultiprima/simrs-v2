"use client";

/**
 * DIALOG ADMISI RAWAT INAP.
 * Bisa dibuka dari:
 *  - Bed board (bed kosong diklik → bed sudah terpilih, cari pasien)
 *  - Ruang kerja RME IGD/RJ ("Rawat Inapkan" → pasien & penjamin dari kunjungan asal)
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { BedDouble } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { toInputDate } from "@/lib/format";
import { cekNik } from "@/lib/standar";
import type { Pasien } from "@/lib/types";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input, Textarea, inputBase } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Alert } from "@/components/ui/feedback";
import { cn } from "@/lib/cn";
import { PasienPicker } from "./pasien-picker";
import { useRawatInapMutations } from "./api";
import { BedPicker } from "./bed-picker";
import { useAuth } from "@/hooks/use-auth";

export type AdmitDefaults = {
  bedId?: number | null;
  asal?: { id: number; no_registrasi: string; pasien_nama?: string; penjamin_id: number; dokter_id: number | null; keluhan_utama: string | null; no_kartu?: string | null } | null;
  /**
   * Admisi dari daftar tunggu (Manajemen Bed): pasien, bed pesanan, DPJP & indikasi diambil dari
   * permintaan; permintaan otomatis SELESAI (permintaan_bed_id). Kunjungan asal (IGD/RJ) bila ada ikut ditutup.
   */
  permintaan?: {
    id: number;
    no_permintaan: string;
    pasien_id: number;
    pasien_nama: string;
    no_rm: string | null;
    kunjungan_asal_id: number | null;
    asal_no_registrasi: string | null;
    tempat_tidur_id: number | null;
    dokter_id: number | null;
    indikasi: string;
  } | null;
};

type Props = { open: boolean; onOpenChange: (o: boolean) => void; defaults?: AdmitDefaults };

/** Form dibuat baru setiap dialog dibuka → nilai awal selalu dari `defaults`. */
export function AdmitDialog(props: Props) {
  return props.open ? <AdmitForm {...props} /> : null;
}

function AdmitForm({ open, onOpenChange, defaults }: Props) {
  const router = useRouter();
  const { can } = useAuth();
  const { admit } = useRawatInapMutations();
  const asal = defaults?.asal ?? null;
  const permintaan = defaults?.permintaan ?? null;
  const [pasien, setPasien] = useState<Pasien | null>(null);
  const [bedId, setBedId] = useState<number | null>(defaults?.bedId ?? permintaan?.tempat_tidur_id ?? null);
  const [dokterId, setDokterId] = useState<number | null>(asal?.dokter_id ?? permintaan?.dokter_id ?? null);
  const [penjaminId, setPenjaminId] = useState<number | null>(asal?.penjamin_id ?? null);
  const [buatSpri, setBuatSpri] = useState(false);
  const [kelasHakId, setKelasHakId] = useState<number | null>(null);
  const [keluhan, setKeluhan] = useState(asal?.keluhan_utama ?? permintaan?.indikasi ?? "");
  const [noSep, setNoSep] = useState("");
  // [BPJS] No. kartu 13 digit ATAU NIK 16 digit (server mengambil No. kartu via data pasien / VClaim).
  const [noKartu, setNoKartu] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  // SPRI (Surat Perintah Rawat Inap) hanya untuk peserta BPJS/JKN → tampilkan opsi hanya bila
  // penjamin efektif berjenis BPJS. Daftar penjamin kecil (< 50) & dibaca semua pengguna login.
  const penjaminList = useQuery({
    queryKey: ["master", "penjamin", "options-semua"],
    queryFn: () => api.get<{ value: number; label: string; jenis: string }[]>("/master/penjamin/options", { all: "true" }),
    staleTime: 10 * 60_000,
  });
  const penjaminEfektif = penjaminId ?? pasien?.penjamin_id ?? asal?.penjamin_id ?? null;
  const isBpjs = penjaminList.data?.find((p) => p.value === penjaminEfektif)?.jenis === "BPJS";

  const submit = async () => {
    if (admit.isPending) return;
    const e: Record<string, string> = {};
    if (!asal && !permintaan && !pasien) e.pasien_id = "Pilih pasien";
    if (!bedId) e.tempat_tidur_id = "Pilih tempat tidur";
    if (!dokterId) e.dokter_id = "Pilih DPJP";
    // Dari permintaan bed: penjamin kosong → server memakai penjamin kunjungan asal / data pasien.
    if (!asal && !permintaan && !penjaminId && !pasien?.penjamin_id) e.penjamin_id = "Pilih penjamin";
    if (!keluhan.trim()) e.keluhan_utama = "Indikasi rawat inap / diagnosis masuk wajib diisi";
    if (isBpjs && noKartu) {
      if (noKartu.length === 16) {
        const pesanNik = cekNik(noKartu);
        if (pesanNik) e.no_kartu = pesanNik;
      } else if (noKartu.length !== 13) e.no_kartu = "Isi No. kartu BPJS (13 digit) atau NIK (16 digit)";
    }
    setErrors(e);
    if (Object.keys(e).length) return;
    try {
      const k = await admit.mutateAsync({
        pasien_id: asal ? undefined : (permintaan?.pasien_id ?? pasien!.id),
        kunjungan_asal_id: asal?.id ?? permintaan?.kunjungan_asal_id ?? undefined,
        permintaan_bed_id: permintaan?.id,
        tempat_tidur_id: bedId!,
        dokter_id: dokterId!,
        penjamin_id: penjaminId ?? pasien?.penjamin_id ?? undefined,
        kelas_hak_id: kelasHakId,
        keluhan_utama: keluhan.trim() || null,
        no_sep: noSep || null,
        no_kartu: isBpjs && noKartu ? noKartu : undefined,
      });
      toast.success(`Pasien masuk rawat inap — ${k.no_registrasi}`);
      // [BPJS] Opsional: terbitkan SPRI (data kartu, DPJP & poli diisi otomatis dari kunjungan).
      if (buatSpri && isBpjs) {
        try {
          const r = await api.post<{ noSPRI?: string }>("/bpjs/spri", { kunjungan_id: k.id, tglRencanaKontrol: toInputDate() });
          toast.success(`SPRI BPJS: ${r?.noSPRI ?? "terbit"}`);
        } catch (err) {
          toast.warning(`SPRI BPJS gagal: ${errorMessage(err)}`);
        }
      }
      onOpenChange(false);
      // Petugas admisi tanpa izin baca RME tetap di peta bed — membuka RME hanya berujung
      // 403 di setiap panel (tampil seolah "belum ada data").
      if (can("rme.lihat", "rme.tulis")) router.push(`/kunjungan/${k.id}`);
    } catch (err) {
      toastGagal(err, { setFields: setErrors });
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title={
        <span className="flex items-center gap-2">
          <BedDouble className="size-5 text-primary-600" /> Admisi Rawat Inap
        </span>
      }
      description={
        asal
          ? `Dari kunjungan ${asal.no_registrasi}${asal.pasien_nama ? ` — ${asal.pasien_nama}` : ""}. Kunjungan asal akan ditutup dengan cara pulang "Dirawat Inap".`
          : permintaan
            ? `Memenuhi permintaan bed ${permintaan.no_permintaan}${permintaan.asal_no_registrasi ? ` · kunjungan asal ${permintaan.asal_no_registrasi} akan ditutup dengan cara pulang "Dirawat Inap"` : ""}.`
            : "Pilih pasien, bed, dan dokter penanggung jawab."
      }
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button onClick={submit} loading={admit.isPending} icon={<BedDouble />}>
            Masukkan ke Rawat Inap
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {permintaan && !asal ? (
          <Field label="Pasien" error={errors.pasien_id}>
            <div className="rounded-xl border border-primary-300 bg-primary-soft px-3 py-2.5">
              <p className="truncate font-bold">{permintaan.pasien_nama}</p>
              <p className="text-xs text-muted">{permintaan.no_rm ? `RM ${permintaan.no_rm} · ` : ""}Permintaan {permintaan.no_permintaan}</p>
            </div>
          </Field>
        ) : (
          !asal && (
            <Field label="Pasien" required error={errors.pasien_id}>
              <PasienPicker value={pasien} onChange={setPasien} invalid={!!errors.pasien_id} />
            </Field>
          )
        )}
        {pasien?.alergi && <Alert tone="danger" title="Riwayat alergi">{pasien.alergi}</Alert>}

        <Field label="Tempat tidur" required error={errors.tempat_tidur_id} hint="Ketersediaan diperbarui langsung. Bed yang Anda pilih ditahan sementara agar tidak dipilih petugas lain.">
          <BedPicker
            konteks="ADMISI"
            value={bedId}
            pasienId={permintaan?.pasien_id ?? pasien?.id ?? null}
            invalid={!!errors.tempat_tidur_id}
            onChange={(id) => {
              setBedId(id);
              setErrors((e) => {
                const rest = { ...e };
                delete rest.tempat_tidur_id;
                return rest;
              });
            }}
          />
        </Field>

        <FormGrid cols={2}>
          <Field label="DPJP" required error={errors.dokter_id}>
            <Combobox endpoint="/master/nakes/options" params={{ profesi: ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"] }} value={dokterId} onChange={(v) => setDokterId(v as number | null)} placeholder="Pilih dokter penanggung jawab" invalid={!!errors.dokter_id} />
          </Field>
          <Field
            label="Penjamin"
            required={!asal && !permintaan}
            error={errors.penjamin_id}
            hint={asal || permintaan?.kunjungan_asal_id ? "Mengikuti kunjungan asal bila dikosongkan" : permintaan ? "Mengikuti penjamin di data pasien bila dikosongkan" : undefined}
          >
            <Combobox endpoint="/master/penjamin/options" value={penjaminId} onChange={(v) => setPenjaminId(v as number | null)} placeholder="Umum / BPJS / Asuransi" invalid={!!errors.penjamin_id} />
          </Field>
          <Field label="Hak kelas (penjamin)" hint="Isi untuk pasien BPJS/asuransi bila berbeda dengan kelas rawat">
            <Combobox endpoint="/master/kelas/options" value={kelasHakId} onChange={(v) => setKelasHakId(v as number | null)} placeholder="Opsional" />
          </Field>
          {isBpjs && (
            <Field label="No. kartu BPJS / NIK" error={errors.no_kartu} hint="13 digit No. kartu atau 16 digit NIK — kosong = No. kartu kunjungan asal / data pasien">
              <Input value={noKartu} onChange={(e) => setNoKartu(e.target.value.replace(/\D/g, "").slice(0, 16))} inputMode="numeric" autoComplete="off" placeholder="Opsional" invalid={!!errors.no_kartu} />
            </Field>
          )}
          <Field label="No. SEP">
            <Input value={noSep} onChange={(e) => setNoSep(e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 30))} placeholder="Opsional, mis. 0301R0011125V000123" />
          </Field>
          {isBpjs && <Checkbox className="self-end pb-2" label="Terbitkan SPRI BPJS (pasien JKN)" checked={buatSpri} onChange={(e) => setBuatSpri(e.target.checked)} />}
        </FormGrid>
        <Field label="Indikasi rawat inap / diagnosis masuk" required error={errors.keluhan_utama} hint={asal ? "Terisi dari keluhan kunjungan asal — lengkapi bila perlu." : undefined}>
          <Textarea rows={2} maxLength={500} value={keluhan} onChange={(e) => setKeluhan(e.target.value)} className={cn(inputBase)} invalid={!!errors.keluhan_utama} />
        </Field>
      </div>
    </Modal>
  );
}
