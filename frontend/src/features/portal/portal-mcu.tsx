"use client";

/**
 * HASIL MCU & PERSETUJUAN BERBAGI KE PERUSAHAAN (portal pasien, N3-16).
 *
 * Karyawan yang MCU-nya dibiayai perusahaan memutuskan sendiri apakah HR perusahaan boleh melihat HASIL
 * RINCI (isian pemeriksaan, catatan & saran dokter, ringkasan penunjang). Tanpa persetujuan, HR hanya
 * melihat kesimpulan kelaikan kerja. Persetujuan dapat dicabut kapan saja (UU 27/2022 PDP).
 * Hanya pemilik akun (bukan akses keluarga) yang dapat mengubah persetujuan — server menolak 403.
 */
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Building2, ClipboardCheck, ShieldCheck } from "lucide-react";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { portalApi, usePortalQuery } from "./portal-api";
import { PortalCard, PortalTitle, usePortalProfil } from "./portal-shell";
import { usePortalI18n } from "./i18n";

type McuSaya = {
  id: number;
  no_mcu: string;
  tanggal: string;
  status: "TERDAFTAR" | "PEMERIKSAAN" | "MENUNGGU_KESIMPULAN" | "SELESAI";
  kesimpulan: "FIT" | "FIT_CATATAN" | "TEMPORARY_UNFIT" | "UNFIT" | null;
  paket_nama: string;
  perusahaan: string;
  portal_aktif: boolean;
  persetujuan_rinci: boolean;
};

const KESIMPULAN: Record<string, { id: string; en: string; tone: Tone }> = {
  FIT: { id: "Fit (layak kerja)", en: "Fit for work", tone: "success" },
  FIT_CATATAN: { id: "Fit dengan catatan", en: "Fit with notes", tone: "info" },
  TEMPORARY_UNFIT: { id: "Sementara tidak layak", en: "Temporarily unfit", tone: "warning" },
  UNFIT: { id: "Tidak layak", en: "Unfit", tone: "danger" },
};
const STATUS: Record<string, [string, string]> = {
  TERDAFTAR: ["Terdaftar", "Registered"],
  PEMERIKSAAN: ["Dalam pemeriksaan", "In examination"],
  MENUNGGU_KESIMPULAN: ["Menunggu kesimpulan dokter", "Awaiting doctor's conclusion"],
  SELESAI: ["Selesai", "Completed"],
};

export function PortalMcu() {
  const { t, tanggal, galat } = usePortalI18n();
  const profil = usePortalProfil();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const { data, isLoading, error } = usePortalQuery<McuSaya[]>(["mcu"], "/mcu");
  const [proses, setProses] = useState<number | null>(null);
  const wali = Boolean(profil.data?.konteks);
  const ubah = useMutation({
    mutationFn: ({ id, rinci }: { id: number; rinci: boolean }) => portalApi.post<McuSaya>(`/mcu/${id}/persetujuan`, { rinci }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["portal", "mcu"] }),
  });

  const atur = async (m: McuSaya, rinci: boolean) => {
    const ok = await confirm({
      title: rinci ? t("Izinkan perusahaan melihat hasil rinci?", "Allow your employer to see detailed results?") : t("Cabut izin hasil rinci?", "Withdraw access to detailed results?"),
      description: rinci
        ? t(
            "HR {perusahaan} akan dapat melihat isian pemeriksaan, catatan & saran dokter, serta ringkasan pemeriksaan penunjang MCU {no}. Anda dapat mencabutnya kapan saja.",
            "HR of {perusahaan} will be able to see the examination findings, the doctor's notes & advice, and the supporting test summary of MCU {no}. You can withdraw this at any time.",
            { perusahaan: m.perusahaan, no: m.no_mcu },
          )
        : t("Setelah dicabut, HR {perusahaan} hanya melihat kesimpulan kelaikan kerja.", "After withdrawal, HR of {perusahaan} will only see the fitness-for-work conclusion.", { perusahaan: m.perusahaan }),
      confirmText: rinci ? t("Izinkan", "Allow") : t("Cabut izin", "Withdraw"),
      tone: rinci ? undefined : "danger",
    });
    if (!ok) return;
    setProses(m.id);
    try {
      await ubah.mutateAsync({ id: m.id, rinci });
      toast.success(rinci ? t("Izin hasil rinci diberikan", "Access to detailed results granted") : t("Izin hasil rinci dicabut", "Access to detailed results withdrawn"));
    } catch (e) {
      toast.error(galat(e));
    } finally {
      setProses(null);
    }
  };

  return (
    <>
      <PortalTitle
        title={t("Hasil MCU", "MCU results")}
        description={t("Medical check up yang dibiayai perusahaan Anda", "Medical check-ups paid for by your employer")}
        back="/portal/beranda"
      />
      <Alert tone="info" title={t("Privasi hasil MCU Anda", "Privacy of your MCU results")} className="mb-4">
        {t(
          "Perusahaan hanya menerima kesimpulan kelaikan kerja (fit/unfit). Hasil rinci hanya dibuka bila Anda mengizinkannya di sini (atau melalui formulir tertulis di rumah sakit).",
          "Your employer only receives the fitness-for-work conclusion (fit/unfit). Detailed results are shared only if you allow it here (or with a written form at the hospital).",
        )}
      </Alert>
      {wali && (
        <Alert tone="warning" className="mb-4">
          {t("Persetujuan hanya dapat diubah oleh pasien sendiri. Kembali ke akun Anda untuk mengubahnya.", "Only the patient can change this consent. Switch back to your own account to change it.")}
        </Alert>
      )}
      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-28 rounded-2xl" />
          <Skeleton className="h-28 rounded-2xl" />
        </div>
      ) : error ? (
        <Alert tone="danger">{galat(error)}</Alert>
      ) : !data?.length ? (
        <EmptyState icon={<ClipboardCheck />} title={t("Belum ada MCU perusahaan", "No employer-paid MCU yet")} />
      ) : (
        <div className="space-y-3">
          {data.map((m) => {
            const k = m.kesimpulan ? KESIMPULAN[m.kesimpulan] : null;
            const st = STATUS[m.status];
            return (
              <PortalCard key={m.id}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-bold">{m.paket_nama}</p>
                    <p className="flex items-center gap-1 text-sm text-muted">
                      <Building2 className="size-3.5 shrink-0" /> {m.perusahaan}
                    </p>
                    <p className="mt-1 text-xs text-muted">
                      {tanggal(m.tanggal)} · {m.no_mcu}
                    </p>
                  </div>
                  {k ? <Badge tone={k.tone}>{t(k.id, k.en)}</Badge> : <Badge>{st ? t(st[0], st[1]) : m.status}</Badge>}
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  <p className="flex items-center gap-1.5 text-sm">
                    <ShieldCheck className={m.persetujuan_rinci ? "size-4 text-success" : "size-4 text-muted"} />
                    {m.persetujuan_rinci
                      ? t("Perusahaan boleh melihat hasil rinci", "Employer may see detailed results")
                      : t("Perusahaan hanya melihat kesimpulan", "Employer sees the conclusion only")}
                  </p>
                  {!m.portal_aktif ? (
                    <span className="text-xs text-muted">{t("Perusahaan belum memakai portal korporat", "Employer does not use the corporate portal")}</span>
                  ) : (
                    !wali && (
                      <Button
                        size="sm"
                        variant={m.persetujuan_rinci ? "outline" : "primary"}
                        loading={proses === m.id}
                        disabled={proses !== null}
                        onClick={() => atur(m, !m.persetujuan_rinci)}
                      >
                        {m.persetujuan_rinci ? t("Cabut izin", "Withdraw") : t("Izinkan hasil rinci", "Allow detailed results")}
                      </Button>
                    )
                  )}
                </div>
              </PortalCard>
            );
          })}
        </div>
      )}
    </>
  );
}
