"use client";

/**
 * PANGGILAN VIDEO TELEKONSULTASI — sisi DOKTER (aplikasi petugas).
 * <TeleCallHostPetugas /> dipasang sekali di kerangka aplikasi (components/layout/app-shell.tsx) sehingga
 * jendela video melayang tetap berjalan saat dokter membuka RME kunjungan untuk menulis CPPT, diagnosis
 * & e-resep. Aksi di jendela: Buka RME · Mulai sesi · Selesaikan sesi (+ pengingat menutup kunjungan).
 * Sesi otomatis "Mulai" (durasi dihitung) saat video pasien pertama kali tersambung.
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, FileText, Play } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useConfirm } from "@/components/ui/confirm";
import { FloatingCall, TombolAksiPanggilan } from "@/components/video/floating-call";
import { mulaiPanggilan, perbaruiMeta, useKeadaanPanggilan, usePanggilanAktif, type MetaPanggilan } from "@/components/video/call-store";
import { aksesDari, bukaTautan, tautanBawaan, type SesiTele, type TautanVideo } from "./api";

const gabungUlang = (sesiId: number) => async () => aksesDari((await api.post<{ tautan: TautanVideo }>(`/telekonsultasi/sesi/${sesiId}/gabung`)).tautan);

/** Mulai panggilan bawaan sebagai dokter sesi (jendela melayang). */
export function mulaiPanggilanDokter(s: Pick<SesiTele, "id" | "pasien_nama" | "no_rm" | "no_sesi" | "kunjungan_id" | "status">, t: TautanVideo) {
  const meta: MetaPanggilan = {
    sesiId: s.id,
    peran: "DOKTER",
    judul: s.pasien_nama,
    subjudul: `RM ${s.no_rm} · ${s.no_sesi}`,
    kunjunganId: s.kunjungan_id,
    namaLawan: s.pasien_nama,
    statusSesi: s.status,
  };
  return mulaiPanggilan(meta, aksesDari(t), gabungUlang(s.id));
}

/**
 * Buka ruang / gabung sebagai dokter: BAWAAN → panggilan melayang + pindah ke RME kunjungan;
 * JITSI/URL_TEMPLATE → tab baru (perilaku lama).
 */
export function masukRuangDokter(router: ReturnType<typeof useRouter>, sesi: Parameters<typeof mulaiPanggilanDokter>[0], tautan: TautanVideo) {
  if (!tautanBawaan(tautan)) {
    bukaTautan(tautan);
    return false;
  }
  mulaiPanggilanDokter(sesi, tautan);
  if (sesi.kunjungan_id) router.push(`/kunjungan/${sesi.kunjungan_id}`);
  return true;
}

/** Pengingat setelah sesi video selesai: kunjungan RME tetap harus ditutup (Pulang). */
export function ingatkanTutupKunjungan(router: ReturnType<typeof useRouter>, kunjunganId: number | null | undefined) {
  if (!kunjunganId) {
    toast.success("Sesi selesai");
    return;
  }
  toast.success("Sesi video selesai — tutup kunjungannya di RME", {
    description: "Lengkapi CPPT, diagnosis & resep, lalu klik Pulang agar kunjungan tidak menggantung.",
    duration: 15_000,
    action: { label: "Buka RME", onClick: () => router.push(`/kunjungan/${kunjunganId}`) },
  });
}

export function TeleCallHostPetugas() {
  const router = useRouter();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const aktif = usePanggilanAktif();
  const k = useKeadaanPanggilan(aktif?.mesin);
  const [busy, setBusy] = useState<"mulai" | "selesai" | null>(null);
  const otomatis = useRef<number | null>(null);
  const dokter = aktif?.meta.peran === "DOKTER";
  const sesiId = aktif?.meta.sesiId;
  const statusSesi = k?.statusSesi ?? aktif?.meta.statusSesi ?? null;

  const mulaiSesi = async (id: number, auto: boolean) => {
    setBusy("mulai");
    try {
      await api.post(`/telekonsultasi/sesi/${id}/mulai`);
      perbaruiMeta({ statusSesi: "BERLANGSUNG" });
      toast.success(auto ? "Pasien tersambung — sesi dimulai, durasi mulai dihitung" : "Sesi dimulai");
      void qc.invalidateQueries({ queryKey: ["tele"] });
    } catch (e) {
      if (!auto) toastGagal(e);
    } finally {
      setBusy(null);
    }
  };

  // Video pasien tersambung pertama kali saat sesi masih DIBUKA → otomatis Mulai (durasi = konsultasi nyata).
  const terhubung = k?.status === "terhubung";
  useEffect(() => {
    if (!dokter || !sesiId || !terhubung || statusSesi !== "DIBUKA" || otomatis.current === sesiId) return;
    otomatis.current = sesiId;
    void mulaiSesi(sesiId, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dipicu oleh perubahan koneksi/status saja
  }, [dokter, sesiId, terhubung, statusSesi]);

  const selesaikan = async (meta: MetaPanggilan) => {
    if (!(await confirm({ title: "Selesaikan sesi telekonsultasi?", description: "Panggilan video diakhiri untuk dokter & pasien. Durasi dihitung sejak mulai. Setelah ini lengkapi CPPT, diagnosis & resep di RME lalu tutup kunjungan (Pulang)." }))) return;
    setBusy("selesai");
    try {
      await api.post(`/telekonsultasi/sesi/${meta.sesiId}/selesai`, {});
      perbaruiMeta({ statusSesi: "SELESAI" });
      void qc.invalidateQueries({ queryKey: ["tele"] });
      ingatkanTutupKunjungan(router, meta.kunjunganId);
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(null);
    }
  };

  const sambungLagi = async (meta: MetaPanggilan) => {
    try {
      const r = await api.post<{ tautan: TautanVideo }>(`/telekonsultasi/sesi/${meta.sesiId}/gabung`);
      if (tautanBawaan(r.tautan)) mulaiPanggilan(meta, aksesDari(r.tautan), gabungUlang(meta.sesiId));
      else bukaTautan(r.tautan);
    } catch (e) {
      toastGagal(e, { judul: "Tidak dapat bergabung kembali" });
      throw e;
    }
  };

  return (
    <FloatingCall
      peran="DOKTER"
      sambungLagi={sambungLagi}
      aksi={({ meta, keadaan }) => {
        if (meta.peran !== "DOKTER") return null;
        const st = keadaan.statusSesi ?? meta.statusSesi;
        const berakhir = keadaan.status === "berakhir";
        return (
          <>
            {meta.kunjunganId && (
              <TombolAksiPanggilan href={`/kunjungan/${meta.kunjunganId}`} nada={berakhir ? "utama" : "biasa"} title="Buka rekam medis kunjungan telekonsultasi (CPPT, diagnosis, e-resep)">
                <FileText /> Buka RME
              </TombolAksiPanggilan>
            )}
            {!berakhir && st === "DIBUKA" && (
              <TombolAksiPanggilan onClick={() => void mulaiSesi(meta.sesiId, false)} disabled={busy !== null} title="Mulai menghitung durasi konsultasi">
                <Play /> {busy === "mulai" ? "Memulai…" : "Mulai sesi"}
              </TombolAksiPanggilan>
            )}
            {st === "BERLANGSUNG" && (
              <TombolAksiPanggilan nada="sukses" onClick={() => void selesaikan(meta)} disabled={busy !== null}>
                <CheckCircle2 /> {busy === "selesai" ? "Menyelesaikan…" : "Selesaikan sesi"}
              </TombolAksiPanggilan>
            )}
          </>
        );
      }}
    />
  );
}
