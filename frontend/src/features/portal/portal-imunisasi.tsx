"use client";

/**
 * JADWAL & KARTU IMUNISASI ANAK (portal pasien).
 *
 * Orang tua/wali membuka data anak lewat akses keluarga (hak "Lihat riwayat kunjungan" / RIWAYAT) —
 * server: GET /api/v1/portal/imunisasi & /portal/imunisasi/kartu (backend modules/imunisasi/portal.routes.js).
 * Jadwal rutin mengikuti KMK HK.01.07/MENKES/1098/2024; status dihitung server (jatuh tempo, terlambat/kejar,
 * dosis tidak sah, Imunisasi Dasar Lengkap & Baduta Lengkap). Kartu dapat dicetak / disimpan PDF dari browser.
 */
import { CalendarCheck2, Printer, Syringe } from "lucide-react";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { cn } from "@/lib/cn";
import { usePortalQuery } from "./portal-api";
import { PortalCard, PortalTitle } from "./portal-shell";
import { usePortalI18n } from "./i18n";

type Status = "SELESAI" | "JATUH_TEMPO" | "TERLAMBAT" | "AKAN_DATANG" | "LEWAT_USIA" | "TIDAK_TERCATAT";
type Kelengkapan = { status: "LENGKAP" | "LENGKAP_TERLAMBAT" | "DALAM_PROSES" | "BELUM_LENGKAP" | "TIDAK_ADA"; selesai: number; jumlah: number; tanggal_lengkap: string | null };
type Slot = {
  kode: string;
  label: string;
  kategori: string;
  kelompok: string;
  usia_label: string;
  status: Status;
  tgl_rekomendasi: string;
  tgl_jatuh_tempo: string | null;
  tgl_paling_awal: string | null;
  dapat_diberi_sekarang: boolean;
  kejar: boolean;
  perlu_ulang: boolean;
  tanggal_diberikan: string | null;
};
type JadwalPortal = {
  tersedia: boolean;
  alasan?: string;
  anak?: boolean;
  pasien: { nama: string; tanggal_lahir: string | null; jenis_kelamin?: string | null };
  usia_bulan?: number;
  idl?: Kelengkapan;
  baduta?: Kelengkapan;
  items?: Slot[];
};
type KartuPortal = {
  rs: string | null;
  pasien: { nama: string; tanggal_lahir: string | null; no_rm: string };
  dosis: { tanggal: string; vaksin_nama: string; dosis_ke: number; no_batch: string | null; tempat: string | null; petugas: string | null; sah: boolean; sumber: "RS" | "LUAR" }[];
};

const STATUS: Record<Status, { id: string; en: string; tone: Tone; cls: string }> = {
  SELESAI: { id: "Sudah", en: "Done", tone: "success", cls: "border-success/40 bg-success-soft" },
  JATUH_TEMPO: { id: "Waktunya sekarang", en: "Due now", tone: "warning", cls: "border-warning/50 bg-warning-soft" },
  TERLAMBAT: { id: "Terlambat — segera kejar", en: "Overdue — catch up", tone: "danger", cls: "border-danger/40 bg-danger-soft" },
  AKAN_DATANG: { id: "Akan datang", en: "Upcoming", tone: "neutral", cls: "border-border bg-surface" },
  LEWAT_USIA: { id: "Lewat batas usia", en: "Past age limit", tone: "neutral", cls: "border-border bg-surface-2 opacity-70" },
  TIDAK_TERCATAT: { id: "Belum tercatat", en: "Not recorded", tone: "info", cls: "border-info/40 bg-info-soft" },
};
const KELENGKAPAN: Record<Kelengkapan["status"], { id: string; en: string; tone: Tone }> = {
  LENGKAP: { id: "Lengkap", en: "Complete", tone: "success" },
  LENGKAP_TERLAMBAT: { id: "Lengkap (terlambat)", en: "Complete (late)", tone: "info" },
  DALAM_PROSES: { id: "Dalam proses", en: "In progress", tone: "primary" },
  BELUM_LENGKAP: { id: "Belum lengkap", en: "Incomplete", tone: "danger" },
  TIDAK_ADA: { id: "-", en: "-", tone: "neutral" },
};

export function PortalImunisasi() {
  const { t, tanggal, bahasa, galat } = usePortalI18n();
  const jadwal = usePortalQuery<JadwalPortal>(["imunisasi"], "/imunisasi");
  const kartu = usePortalQuery<KartuPortal>(["imunisasi", "kartu"], "/imunisasi/kartu");
  const tx = (v: { id: string; en: string }) => (bahasa === "en" ? v.en : v.id);
  const d = jadwal.data;
  const sekarang = (d?.items ?? []).filter((x) => x.dapat_diberi_sekarang);
  const kelompok = new Map<string, Slot[]>();
  for (const it of d?.items ?? []) {
    const k = `${it.tgl_rekomendasi}|${it.usia_label}`;
    kelompok.set(k, [...(kelompok.get(k) ?? []), it]);
  }

  return (
    <>
      <PortalTitle title={t("Imunisasi anak", "Child immunization")} description={t("Jadwal imunisasi nasional & kartu imunisasi", "National immunization schedule & immunization card")} back="/portal/beranda" />
      {jadwal.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-24 rounded-2xl" />
          <Skeleton className="h-48 rounded-2xl" />
        </div>
      ) : jadwal.error ? (
        <Alert tone="danger">{galat(jadwal.error)}</Alert>
      ) : !d ? null : !d.tersedia ? (
        <EmptyState icon={<Syringe />} title={t("Jadwal belum dapat ditampilkan", "Schedule not available yet")} description={d.alasan} />
      ) : d.anak === false ? (
        <Alert tone="info">{t("Jadwal imunisasi anak tidak berlaku untuk usia 18 tahun ke atas.", "The child immunization schedule does not apply from age 18.")}</Alert>
      ) : (
        <div className="space-y-4 print:hidden">
          <PortalCard>
            <p className="font-semibold">{d.pasien.nama}</p>
            <p className="text-sm text-muted">
              {t("Lahir", "Born")} {tanggal(d.pasien.tanggal_lahir)} · {t("usia {n} bulan", "{n} months old", { n: String(d.usia_bulan ?? 0) })}
            </p>
            <div className="mt-3 flex flex-wrap gap-2 text-sm">
              {d.idl && d.idl.status !== "TIDAK_ADA" && (
                <span>
                  {t("Imunisasi dasar lengkap", "Basic immunization complete")}: <Badge tone={KELENGKAPAN[d.idl.status].tone}>{tx(KELENGKAPAN[d.idl.status])}</Badge>
                </span>
              )}
              {d.baduta && d.baduta.status !== "TIDAK_ADA" && (
                <span>
                  {t("Lanjutan baduta", "Under-two boosters")}: <Badge tone={KELENGKAPAN[d.baduta.status].tone}>{tx(KELENGKAPAN[d.baduta.status])}</Badge>
                </span>
              )}
            </div>
          </PortalCard>
          {sekarang.length > 0 && (
            <Alert tone={sekarang.some((x) => x.status === "TERLAMBAT") ? "warning" : "info"} title={t("Sudah waktunya imunisasi", "Immunization due")}>
              {sekarang.map((x) => x.label).join(", ")}. {t("Silakan datang ke rumah sakit, puskesmas, atau posyandu dengan membawa buku KIA.", "Please visit the hospital, community health centre or posyandu and bring the KIA (maternal & child health) book.")}
            </Alert>
          )}
          <PortalCard>
            <p className="mb-3 flex items-center gap-2 font-semibold">
              <CalendarCheck2 className="size-4" /> {t("Jadwal per usia", "Schedule by age")}
            </p>
            <div className="space-y-3">
              {[...kelompok.entries()]
                .sort(([a], [b]) => (a < b ? -1 : 1))
                .map(([k, items]) => (
                  <div key={k}>
                    <p className="text-sm font-semibold">
                      {items[0].usia_label} <span className="font-normal text-subtle">· {tanggal(items[0].tgl_rekomendasi)}</span>
                    </p>
                    <div className="mt-1 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                      {items.map((it) => (
                        <div key={it.kode} className={cn("rounded-lg border px-2.5 py-1.5 text-xs", STATUS[it.status].cls, it.kategori === "IDAI_OPSIONAL" && "border-dashed")}>
                          <div className="font-semibold">{it.label}</div>
                          <div className="text-[11px] text-muted">
                            {it.tanggal_diberikan
                              ? `✓ ${tanggal(it.tanggal_diberikan)}`
                              : it.status === "AKAN_DATANG" && it.tgl_jatuh_tempo
                                ? tanggal(it.tgl_jatuh_tempo)
                                : tx(STATUS[it.status])}
                            {it.perlu_ulang ? ` · ${t("perlu diulang", "needs repeat")}` : ""}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
            </div>
            <p className="mt-3 text-[11px] text-subtle">{t("Jadwal imunisasi rutin sesuai KMK HK.01.07/MENKES/1098/2024. Konsultasikan dengan dokter/bidan untuk imunisasi kejar.", "Routine schedule per Indonesian Ministry of Health decree HK.01.07/MENKES/1098/2024. Ask your doctor/midwife about catch-up immunization.")}</p>
          </PortalCard>
        </div>
      )}

      {kartu.data && kartu.data.dosis.length > 0 && (
        <PortalCard className="mt-4 print:border-0 print:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <p className="font-semibold">{t("Kartu imunisasi", "Immunization card")}</p>
            <Button size="sm" variant="outline" icon={<Printer />} className="print:hidden" onClick={() => window.print()}>
              {t("Cetak / simpan PDF", "Print / save PDF")}
            </Button>
          </div>
          <p className="mt-1 text-sm text-muted">
            {kartu.data.pasien.nama} · RM {kartu.data.pasien.no_rm} · {t("lahir", "born")} {tanggal(kartu.data.pasien.tanggal_lahir)}
            {kartu.data.rs ? ` · ${kartu.data.rs}` : ""}
          </p>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-subtle">
                <tr>
                  <th className="py-1 pr-2">{t("Tanggal", "Date")}</th>
                  <th className="py-1 pr-2">{t("Vaksin", "Vaccine")}</th>
                  <th className="py-1 pr-2">{t("Dosis", "Dose")}</th>
                  <th className="py-1 pr-2">{t("Batch", "Batch")}</th>
                  <th className="py-1">{t("Tempat", "Place")}</th>
                </tr>
              </thead>
              <tbody>
                {kartu.data.dosis.map((x, i) => (
                  <tr key={i} className="border-t border-border">
                    <td className="py-1 pr-2 whitespace-nowrap">{tanggal(x.tanggal)}</td>
                    <td className="py-1 pr-2">
                      {x.vaksin_nama}
                      {!x.sah && <span className="text-danger"> ({t("tidak sah", "invalid")})</span>}
                    </td>
                    <td className="py-1 pr-2">{x.dosis_ke}</td>
                    <td className="py-1 pr-2">{x.no_batch ?? "-"}</td>
                    <td className="py-1">{x.tempat ?? "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </PortalCard>
      )}
      {kartu.error && !jadwal.error && <Alert tone="danger" className="mt-4">{galat(kartu.error)}</Alert>}
    </>
  );
}
