"use client";

/**
 * RIWAYAT, HASIL, TAGIHAN & SURAT di portal pasien.
 * KEAMANAN: server hanya mengembalikan data milik pasien sesi; hasil penunjang
 * hanya yang sudah divalidasi DAN dirilis petugas. Id di URL tidak cukup untuk
 * membuka data orang lain (server membalas "tidak ditemukan").
 */
import { FileText, FlaskConical, History, Printer, Receipt } from "lucide-react";
import { cn } from "@/lib/cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { JENIS_KUNJUNGAN, usePortalQuery, type HasilDetail, type HasilRingkas, type Riwayat, type SuratDetail, type SuratRingkas, type TagihanDetail, type TagihanRingkas } from "./portal-api";
import { PortalCard, PortalTitle } from "./portal-shell";
import { PortalBayarOnline } from "./portal-bayar-online";
import { usePortalI18n } from "./i18n";

// Label Indonesia; terjemahan Inggris dari kamus (i18n-kamus.ts) lewat t().
const METODE: Record<string, string> = { TUNAI: "Tunai", DEBIT: "Kartu debit", KREDIT: "Kartu kredit", TRANSFER: "Transfer", QRIS: "QRIS", GATEWAY: "Pembayaran online" };
const SUMBER: Record<string, string> = { ADMINISTRASI: "Administrasi", TINDAKAN: "Tindakan", LAB: "Laboratorium", RADIOLOGI: "Radiologi", OBAT: "Obat", KAMAR: "Kamar", LAINNYA: "Lainnya" };
/** Nama jenis surat (kode backend) — Indonesia / Inggris. */
const JENIS_SURAT: Record<string, [string, string]> = {
  KET_SAKIT: ["Surat Keterangan Sakit", "Sick Leave Certificate"],
  KET_SEHAT: ["Surat Keterangan Sehat", "Medical Fitness Certificate"],
  KET_LAHIR: ["Surat Keterangan Lahir", "Birth Certificate (Hospital)"],
  KET_KEMATIAN: ["Surat Keterangan Kematian", "Death Certificate (Hospital)"],
  KET_RAWAT_INAP: ["Surat Keterangan Rawat Inap", "Inpatient Care Certificate"],
};

function Loading() {
  return (
    <div className="space-y-3">
      <Skeleton className="h-20 rounded-2xl" />
      <Skeleton className="h-20 rounded-2xl" />
    </div>
  );
}

// -----------------------------------------------------------------------------
export function PortalRiwayat() {
  const { t, tanggalHari } = usePortalI18n();
  const { data, isLoading } = usePortalQuery<Riwayat[]>(["riwayat"], "/riwayat");
  return (
    <>
      <PortalTitle title={t("Riwayat Berobat", "Visit History")} back="/portal/beranda" />
      {isLoading ? <Loading /> : !data?.length ? <EmptyState icon={<History />} title={t("Belum ada riwayat", "No visit history yet")} /> : (
        <ol className="relative space-y-3 border-l-2 border-border pl-5">
          {data.map((k) => (
            <li key={k.id} className="relative">
              <span className="absolute -left-[27px] top-5 size-3 rounded-full border-2 border-surface bg-primary-600" />
              <PortalCard>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-bold">{k.unit_nama}</p>
                    <p className="text-sm text-muted">{k.dokter_nama ?? "-"}</p>
                  </div>
                  <Badge>{JENIS_KUNJUNGAN[k.jenis] ? t(JENIS_KUNJUNGAN[k.jenis]) : k.jenis}</Badge>
                </div>
                <p className="mt-2 text-xs text-muted">{tanggalHari(k.waktu_daftar)} · {k.penjamin_nama} · {k.no_registrasi}</p>
              </PortalCard>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

// -----------------------------------------------------------------------------
export function PortalHasilList() {
  const { t, tanggalJam } = usePortalI18n();
  const { data, isLoading } = usePortalQuery<HasilRingkas[]>(["hasil"], "/hasil");
  return (
    <>
      <PortalTitle title={t("Hasil Pemeriksaan", "Test Results")} description={t("Hasil tampil setelah divalidasi dokter dan dirilis oleh rumah sakit.", "Results appear after they are validated by a doctor and released by the hospital.")} />
      {isLoading ? <Loading /> : !data?.length ? <EmptyState icon={<FlaskConical />} title={t("Belum ada hasil", "No results yet")} /> : (
        <div className="space-y-3">
          {data.map((h) => (
            <PortalCard key={h.id} href={`/portal/hasil/${h.id}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-bold">{h.unit_nama}</p>
                  <p className="line-clamp-2 text-sm text-muted">{h.pemeriksaan ?? "-"}</p>
                </div>
                <Badge tone={h.jenis === "LAB" ? "success" : "info"}>{h.jenis === "LAB" ? t("Lab") : t("Radiologi")}</Badge>
              </div>
              <p className="mt-2 text-xs text-muted">{t("Selesai", "Completed")} {tanggalJam(h.waktu_selesai)} · {h.no_order}</p>
            </PortalCard>
          ))}
        </div>
      )}
    </>
  );
}

const flagTone = (f: string | null) => (!f || f === "N" ? "" : /H|L|\*|A|K/i.test(f) ? "text-danger font-bold" : "");

export function PortalHasilDetail({ id }: { id: number }) {
  const { t, tanggalJam, galat, bahasa } = usePortalI18n();
  const { data: h, isLoading, error } = usePortalQuery<HasilDetail>(["hasil", id], `/hasil/${id}`);
  return (
    <>
      <PortalTitle title={t("Detail Hasil", "Result Details")} back="/portal/hasil" />
      {isLoading ? <Loading /> : error || !h ? <Alert tone="danger">{error ? galat(error) : t("Hasil tidak ditemukan", "Result not found")}</Alert> : (
        <div className="space-y-4">
          <PortalCard>
            <p className="font-bold">{h.unit_nama}</p>
            <dl className="mt-2 grid grid-cols-2 gap-2 text-xs">
              <div><dt className="text-muted">{t("No. order", "Order no.")}</dt><dd className="tabular font-semibold">{h.no_order}</dd></div>
              <div><dt className="text-muted">{t("Selesai", "Completed")}</dt><dd className="font-semibold">{tanggalJam(h.waktu_selesai)}</dd></div>
              <div><dt className="text-muted">{t("Dokter pengirim", "Referring doctor")}</dt><dd className="font-semibold">{h.dokter_pengirim ?? "-"}</dd></div>
              <div><dt className="text-muted">{t("Divalidasi", "Validated by")}</dt><dd className="font-semibold">{h.validator_nama ?? "-"}</dd></div>
            </dl>
          </PortalCard>
          {h.items.map((it) => (
            <PortalCard key={it.id}>
              <p className="mb-2 font-bold">{it.pemeriksaan}</p>
              {it.hasil.length > 0 && (
                <div className="-mx-1 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="text-left text-[11px] text-muted"><th className="px-1 py-1">{t("Parameter", "Parameter")}</th><th className="px-1 py-1 text-right">{t("Hasil", "Result")}</th><th className="px-1 py-1">{t("Rujukan", "Reference")}</th></tr></thead>
                    <tbody>
                      {it.hasil.map((r, i) => (
                        <tr key={i} className="border-t border-border">
                          <td className="px-1 py-1.5">{r.parameter}</td>
                          <td className={cn("tabular px-1 py-1.5 text-right", flagTone(r.flag))}>{r.nilai} {r.satuan}{r.flag && r.flag !== "N" ? ` (${r.flag})` : ""}</td>
                          <td className="px-1 py-1.5 text-xs text-muted">{r.nilai_rujukan ?? "-"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {it.hasil_teks && <p className="whitespace-pre-wrap text-sm">{it.hasil_teks}</p>}
              {it.kesan && <p className="mt-2 rounded-xl bg-surface-2 p-3 text-sm"><b>{t("Kesan:", "Impression:")}</b> {it.kesan}</p>}
            </PortalCard>
          ))}
          <Alert tone="info">{t("Konsultasikan hasil pemeriksaan dengan dokter Anda. Nilai di luar rujukan tidak selalu berarti sakit.", "Please discuss your results with your doctor. Values outside the reference range do not always mean illness.")}</Alert>
          {bahasa === "en" && h.items.some((it) => it.hasil_teks || it.kesan) && <p className="text-center text-xs text-subtle">Narrative results and impressions are written by the doctor in Indonesian.</p>}
        </div>
      )}
    </>
  );
}

// -----------------------------------------------------------------------------
export function PortalTagihanList() {
  const { t, tanggal, rupiah } = usePortalI18n();
  const { data, isLoading } = usePortalQuery<TagihanRingkas[]>(["tagihan"], "/tagihan");
  return (
    <>
      <PortalTitle title={t("Tagihan", "Bills")} back="/portal/beranda" />
      {isLoading ? <Loading /> : !data?.length ? <EmptyState icon={<Receipt />} title={t("Belum ada tagihan", "No bills yet")} /> : (
        <div className="space-y-3">
          {data.map((tg) => {
            const sisa = Math.max(0, Number(tg.total) - Number(tg.diskon) - Number(tg.ditanggung) - Number(tg.dibayar));
            return (
              <PortalCard key={tg.id} href={`/portal/tagihan/${tg.id}`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="tabular font-bold">{tg.no_tagihan}</p>
                    <p className="text-xs text-muted">{tg.jenis ? (JENIS_KUNJUNGAN[tg.jenis] ? t(JENIS_KUNJUNGAN[tg.jenis]) : tg.jenis) : t("Farmasi")} · {tanggal(tg.difinalkan_at)}</p>
                  </div>
                  <Badge tone={tg.status === "LUNAS" ? "success" : "warning"}>{tg.status === "LUNAS" ? t("Lunas", "Paid") : t("Belum lunas", "Unpaid")}</Badge>
                </div>
                <p className="mt-2 text-sm">{tg.status === "LUNAS" ? t("Dibayar", "Paid") : t("Sisa", "Outstanding")} <b className="tabular">{rupiah(tg.status === "LUNAS" ? tg.dibayar : sisa)}</b></p>
              </PortalCard>
            );
          })}
        </div>
      )}
    </>
  );
}

export function PortalTagihanDetail({ id }: { id: number }) {
  const { t: tr, tanggal, rupiah, angka, galat } = usePortalI18n();
  const { data: t, isLoading, error } = usePortalQuery<TagihanDetail>(["tagihan", id], `/tagihan/${id}`);
  const groups = new Map<string, number>();
  for (const it of t?.items ?? []) groups.set(it.sumber, (groups.get(it.sumber) ?? 0) + Number(it.subtotal));
  return (
    <>
      <PortalTitle title={tr("Rincian Tagihan", "Bill Details")} back="/portal/tagihan" />
      {isLoading ? <Loading /> : error || !t ? <Alert tone="danger">{error ? galat(error) : tr("Tagihan tidak ditemukan", "Bill not found")}</Alert> : (
        <div className="space-y-4">
          <PortalCard>
            <div className="flex items-center justify-between">
              <p className="tabular font-bold">{t.no_tagihan}</p>
              <Badge tone={t.status === "LUNAS" ? "success" : "warning"}>{t.status === "LUNAS" ? tr("Lunas", "Paid") : tr("Belum lunas", "Unpaid")}</Badge>
            </div>
            <dl className="mt-3 space-y-1.5 text-sm">
              {[...groups].map(([s, v]) => (
                <div key={s} className="flex justify-between"><dt className="text-muted">{SUMBER[s] ? tr(SUMBER[s]) : s}</dt><dd className="tabular">{rupiah(v)}</dd></div>
              ))}
              <div className="flex justify-between border-t border-border pt-1.5 font-semibold"><dt>{tr("Total", "Total")}</dt><dd className="tabular">{rupiah(t.total)}</dd></div>
              {t.diskon > 0 && <div className="flex justify-between"><dt className="text-muted">{tr("Diskon", "Discount")}</dt><dd className="tabular">− {rupiah(t.diskon)}</dd></div>}
              {t.ditanggung > 0 && <div className="flex justify-between"><dt className="text-muted">{tr("Ditanggung penjamin", "Covered by insurer")}</dt><dd className="tabular">− {rupiah(t.ditanggung)}</dd></div>}
              <div className="flex justify-between"><dt className="text-muted">{tr("Sudah dibayar", "Already paid")}</dt><dd className="tabular">{rupiah(t.dibayar)}</dd></div>
              <div className="flex justify-between text-base font-extrabold"><dt>{tr("Sisa", "Outstanding")}</dt><dd className="tabular">{rupiah(t.sisa)}</dd></div>
            </dl>
          </PortalCard>
          <PortalCard>
            <p className="mb-2 font-bold">{tr("Rincian layanan", "Service details")}</p>
            <ul className="divide-y divide-border text-sm">
              {t.items.map((it, i) => (
                <li key={i} className="flex justify-between gap-3 py-2">
                  <span className="min-w-0">{it.deskripsi} <span className="text-xs text-muted">× {angka(it.qty, 2)}</span></span>
                  <span className="tabular shrink-0">{rupiah(it.subtotal)}</span>
                </li>
              ))}
            </ul>
          </PortalCard>
          {t.pembayaran.length > 0 && (
            <PortalCard>
              <p className="mb-2 font-bold">{tr("Pembayaran", "Payments")}</p>
              <ul className="space-y-1 text-sm">
                {t.pembayaran.map((p) => (
                  <li key={p.no_kwitansi} className="flex justify-between"><span>{tanggal(p.waktu)} · {METODE[p.metode] ? tr(METODE[p.metode]) : p.metode}</span><b className="tabular">{rupiah(p.jumlah)}</b></li>
                ))}
              </ul>
            </PortalCard>
          )}
          {/* Pembayaran online (QRIS / halaman pembayaran) — bila diaktifkan RS; selain itu bayar di kasir */}
          {t.status === "FINAL" && <PortalBayarOnline tagihanId={t.id} sisa={t.sisa} />}
        </div>
      )}
    </>
  );
}

// -----------------------------------------------------------------------------
export function PortalSuratList() {
  const { t, tanggal } = usePortalI18n();
  const { data, isLoading } = usePortalQuery<SuratRingkas[]>(["surat"], "/surat");
  return (
    <>
      <PortalTitle title={t("Surat Keterangan", "Medical Letters")} back="/portal/beranda" description={t("Surat yang telah dirilis rumah sakit untuk Anda.", "Letters released to you by the hospital.")} />
      {isLoading ? <Loading /> : !data?.length ? <EmptyState icon={<FileText />} title={t("Belum ada surat", "No letters yet")} /> : (
        <div className="space-y-3">
          {data.map((s) => (
            <PortalCard key={s.id} href={`/portal/surat/${s.id}`}>
              <p className="font-bold">{namaSurat(s.jenis, t)}</p>
              <p className="tabular text-xs text-muted">{s.no_surat} · {tanggal(s.tanggal)}</p>
            </PortalCard>
          ))}
        </div>
      )}
    </>
  );
}

const labelKey = (k: string) => k.replaceAll("_", " ").replace(/^\w/, (c) => c.toUpperCase());
const namaSurat = (jenis: string, t: (id: string, en?: string) => string) => (JENIS_SURAT[jenis] ? t(JENIS_SURAT[jenis][0], JENIS_SURAT[jenis][1]) : jenis.replaceAll("_", " "));

export function PortalSuratDetail({ id }: { id: number }) {
  const { t, tanggal, bahasa, galat } = usePortalI18n();
  const { data: s, isLoading, error } = usePortalQuery<SuratDetail>(["surat", id], `/surat/${id}`);
  let isi: Record<string, unknown> = {};
  if (s?.data) {
    try {
      isi = typeof s.data === "string" ? JSON.parse(s.data) : s.data;
    } catch {
      isi = {};
    }
  }
  const baris = Object.entries(isi).filter(([, v]) => v !== null && v !== "" && typeof v !== "object");
  return (
    <>
      <PortalTitle title={t("Surat Keterangan", "Medical Letter")} back="/portal/surat" />
      {isLoading ? <Loading /> : error || !s ? <Alert tone="danger">{error ? galat(error) : t("Surat tidak ditemukan", "Letter not found")}</Alert> : (
        <div className="space-y-4">
          <PortalCard className="print:border-0 print:shadow-none">
            <p className="text-center text-lg font-extrabold uppercase">{namaSurat(s.jenis, t)}</p>
            <p className="tabular text-center text-xs text-muted">No. {s.no_surat}</p>
            <dl className="mt-4 space-y-1.5 text-sm">
              <div className="flex gap-3"><dt className="w-32 shrink-0 text-muted">{t("Nama", "Name")}</dt><dd className="font-semibold">{s.pasien.nama}</dd></div>
              <div className="flex gap-3"><dt className="w-32 shrink-0 text-muted">{t("No. RM", "MR no.")}</dt><dd className="tabular">{s.pasien.no_rm}</dd></div>
              <div className="flex gap-3"><dt className="w-32 shrink-0 text-muted">{t("Tanggal lahir", "Date of birth")}</dt><dd>{tanggal(s.pasien.tanggal_lahir)}</dd></div>
              {baris.map(([k, v]) => (
                <div key={k} className="flex gap-3"><dt className="w-32 shrink-0 text-muted">{labelKey(k)}</dt><dd className="whitespace-pre-wrap">{String(v)}</dd></div>
              ))}
            </dl>
            <div className="mt-6 text-right text-sm">
              <p>{tanggal(s.tanggal)}</p>
              <p className="mt-8 font-bold">{s.dokter_nama}</p>
              {s.no_sip && <p className="text-xs text-muted">SIP {s.no_sip}</p>}
            </div>
          </PortalCard>
          {bahasa === "en" && baris.length > 0 && (
            <p className="text-center text-xs text-subtle">The letter details are recorded by the doctor in Indonesian. An official English version can be requested at the hospital.</p>
          )}
          <Button variant="outline" className="w-full print:hidden" icon={<Printer />} onClick={() => window.print()}>{t("Cetak / Simpan PDF", "Print / Save as PDF")}</Button>
          <p className="text-center text-xs text-subtle print:hidden">{t("Surat asli bertanda tangan dapat diminta di rumah sakit. Keaslian dapat dicek melalui QR pada surat cetak RS.", "The original signed letter can be requested at the hospital. Authenticity can be checked via the QR code on the hospital's printed letter.")}</p>
        </div>
      )}
    </>
  );
}
