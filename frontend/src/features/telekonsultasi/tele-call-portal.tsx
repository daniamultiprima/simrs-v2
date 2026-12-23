"use client";

/**
 * PANGGILAN VIDEO TELEKONSULTASI — sisi PASIEN (portal).
 * <TeleCallHostPortal /> dipasang sekali di kerangka portal (features/portal/portal-shell.tsx): pasien tetap
 * dapat membuka hasil lab, resep, riwayat & tagihan selama panggilan. Di ponsel jendela menempel di atas
 * layar dan dapat diciutkan menjadi gelembung (di atas navigasi bawah portal).
 */
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FlaskConical, History, Pill, Receipt } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { portalApi } from "@/features/portal/portal-api";
import { usePortalI18n } from "@/features/portal/i18n";
import { FloatingCall, TombolAksiPanggilan } from "@/components/video/floating-call";
import { mulaiPanggilan, useKeadaanPanggilan, usePanggilanAktif, type MetaPanggilan } from "@/components/video/call-store";
import { aksesDari, bukaTautan, tautanBawaan, type TautanVideo } from "./api";

type SesiPortal = { id: number; dokter_nama: string; unit_nama: string; no_sesi: string; status: string };

const gabungUlang = (sesiId: number) => async () => aksesDari((await portalApi.post<{ tautan: TautanVideo }>(`/telekonsultasi/sesi/${sesiId}/gabung`)).tautan);

/** Masuk ruang sebagai pasien: BAWAAN → jendela melayang; JITSI/URL_TEMPLATE → tab baru. */
export function masukRuangPasien(s: SesiPortal, t: TautanVideo) {
  if (!tautanBawaan(t)) {
    bukaTautan(t);
    return false;
  }
  const meta: MetaPanggilan = { sesiId: s.id, peran: "PASIEN", judul: s.dokter_nama, subjudul: s.unit_nama, namaLawan: s.dokter_nama, statusSesi: s.status };
  mulaiPanggilan(meta, aksesDari(t), gabungUlang(s.id));
  return true;
}

const TAUTAN_CEPAT = [
  { href: "/portal/hasil", label: ["Hasil", "Results"], icon: FlaskConical },
  { href: "/portal/resep-ulang", label: ["Resep", "Prescriptions"], icon: Pill },
  { href: "/portal/riwayat", label: ["Riwayat", "History"], icon: History },
  { href: "/portal/tagihan", label: ["Tagihan", "Bills"], icon: Receipt },
] as const;

export function TeleCallHostPortal() {
  const qc = useQueryClient();
  const { t } = usePortalI18n();
  const aktif = usePanggilanAktif();
  const k = useKeadaanPanggilan(aktif?.mesin);
  const berakhir = k?.status === "berakhir";
  const statusSesi = k?.statusSesi;

  // Status sesi berubah (mulai/selesai) → segarkan kartu sesi & tagihan di portal.
  useEffect(() => {
    if (statusSesi || berakhir) void qc.invalidateQueries({ queryKey: ["portal", "tele"] });
  }, [statusSesi, berakhir, qc]);

  const sambungLagi = async (meta: MetaPanggilan) => {
    try {
      const r = await portalApi.post<{ tautan: TautanVideo }>(`/telekonsultasi/sesi/${meta.sesiId}/gabung`);
      if (tautanBawaan(r.tautan)) mulaiPanggilan(meta, aksesDari(r.tautan), gabungUlang(meta.sesiId));
      else bukaTautan(r.tautan);
    } catch (e) {
      toastGagal(e, { judul: t("Tidak dapat bergabung kembali", "Unable to rejoin") });
      throw e;
    }
  };

  return (
    <FloatingCall
      bawahGelembung={84}
      peran="PASIEN"
      sambungLagi={sambungLagi}
      aksi={({ meta, ringkas }) =>
        meta.peran !== "PASIEN" || ringkas
          ? null
          : TAUTAN_CEPAT.map(({ href, label, icon: Icon }) => (
              <TombolAksiPanggilan key={href} href={href} title={t(`Buka ${label[0]} tanpa menutup panggilan`, `Open ${label[1]} without leaving the call`)}>
                <Icon /> {t(label[0], label[1])}
              </TombolAksiPanggilan>
            ))
      }
    />
  );
}
