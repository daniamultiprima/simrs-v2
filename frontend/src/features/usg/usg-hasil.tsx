"use client";

/**
 * Tampilan hasil USG (baca saja) — dipakai form (pratinjau langsung), laci detail, riwayat & radiologi.
 *   <PanelHitung jenis hitung />       UK/HPL/koreksi, TBJ & persentil per janin, volume, temuan otomatis
 *   <UsgDetailView id onUbah />        detail lengkap satu laporan + aksi (final, buka, koreksi HPL, cetak, hapus)
 */
import { useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, CalendarClock, CheckCircle2, FileSignature, LockOpen, Pencil, Printer, Trash2 } from "lucide-react";
import { errorMessage, api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { LampiranGallery } from "@/components/media/lampiran-gallery";
import {
  LABEL_JENIS, labelDari, nadaCentil, teksCentil, teksUk, useUsgDefinisi, useUsgDetail, useUsgMutation,
  type DetailObstetri, type Hitung, type HitungJanin, type JenisUsg, type Temuan, type UsgDefinisi, type UsgDetail, type UsgPemeriksaan,
} from "./api";

export function DaftarTemuan({ items, ringkas = false }: { items: Temuan[]; ringkas?: boolean }) {
  if (!items.length) return null;
  if (ringkas) {
    return (
      <div className="flex flex-wrap gap-1">
        {items.map((t, i) => (
          <Badge key={`${t.kode}-${i}`} tone={t.tingkat}>{t.pesan.length > 60 ? `${t.pesan.slice(0, 58)}…` : t.pesan}</Badge>
        ))}
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      {items.map((t, i) => (
        <Alert key={`${t.kode}-${i}`} tone={t.tingkat === "danger" ? "danger" : "warning"}>{t.pesan}</Alert>
      ))}
    </div>
  );
}

const PARAM: { k: "bpd" | "hc" | "ac" | "fl"; label: string }[] = [
  { k: "bpd", label: "BPD" },
  { k: "hc", label: "HC" },
  { k: "ac", label: "AC" },
  { k: "fl", label: "FL" },
];

/** Tabel biometri satu janin: nilai, UK Hadlock, persentil INTERGROWTH-21st, TBJ & persentil Hadlock. */
export function TabelBiometri({ hj, nilai }: { hj: HitungJanin; nilai: Partial<Record<"bpd" | "hc" | "ac" | "fl" | "crl", number | null | undefined>> }) {
  const baris = PARAM.filter((p) => nilai[p.k] !== null && nilai[p.k] !== undefined);
  return (
    <table className="w-full text-sm">
      <thead className="text-left text-xs text-subtle">
        <tr>
          <th className="py-1 pr-2">Parameter</th>
          <th className="pr-2 text-right">Nilai</th>
          <th className="pr-2">UK (Hadlock)</th>
          <th>Persentil</th>
        </tr>
      </thead>
      <tbody>
        {nilai.crl !== null && nilai.crl !== undefined && (
          <tr className="border-t border-border">
            <td className="py-1 pr-2 font-semibold">CRL</td>
            <td className="pr-2 text-right tabular-nums">{nilai.crl} mm</td>
            <td className="pr-2">{teksUk(hj.uk_crl_hari)} <span className="text-xs text-subtle">(Robinson)</span></td>
            <td>-</td>
          </tr>
        )}
        {baris.map((p) => (
          <tr key={p.k} className="border-t border-border">
            <td className="py-1 pr-2 font-semibold">{p.label}</td>
            <td className="pr-2 text-right tabular-nums">{nilai[p.k]} mm</td>
            <td className="pr-2">{teksUk(hj.uk_biometri[p.k])}</td>
            <td>{hj.centil[p.k] ? <Badge tone={nadaCentil(hj.centil[p.k])}>{teksCentil(hj.centil[p.k])}</Badge> : "-"}</td>
          </tr>
        ))}
        {hj.tbj && (
          <tr className="border-t border-border">
            <td className="py-1 pr-2 font-semibold">TBJ</td>
            <td className="pr-2 text-right font-semibold tabular-nums">{hj.tbj.gram.toLocaleString("id-ID")} g</td>
            <td className="pr-2 text-xs text-subtle">{hj.tbj.metode}</td>
            <td>{hj.centil.tbj ? <Badge tone={nadaCentil(hj.centil.tbj)}>{teksCentil(hj.centil.tbj)}</Badge> : "-"}</td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

/** Ringkasan hitungan per jenis (dipakai pratinjau form & detail). */
export function PanelHitung({ jenis, hitung, detail, kompak = false }: { jenis: JenisUsg; hitung: Hitung | undefined; detail?: unknown; kompak?: boolean }) {
  if (!hitung) return <p className="text-sm text-muted">Isi ukuran untuk melihat hitungan otomatis.</p>;
  if (jenis === "OBSTETRI") {
    const d = (detail ?? { janin: [] }) as DetailObstetri;
    const k = hitung.koreksi;
    return (
      <div className="space-y-3 text-sm">
        <dl className={`grid gap-x-4 gap-y-1 ${kompak ? "grid-cols-2" : "grid-cols-2 md:grid-cols-4"}`}>
          <div><dt className="text-xs text-subtle">UK acuan{hitung.sumber_acuan ? ` (${hitung.sumber_acuan})` : ""}</dt><dd className="font-semibold">{teksUk(hitung.uk_acuan_hari)}</dd></div>
          <div><dt className="text-xs text-subtle">UK menurut USG</dt><dd className="font-semibold">{teksUk(hitung.uk_usg_hari)}</dd>{hitung.sumber_uk_usg && <dd className="text-[11px] text-subtle">{hitung.sumber_uk_usg}</dd>}</div>
          <div><dt className="text-xs text-subtle">HPL menurut USG</dt><dd className="font-semibold">{tanggal(hitung.hpl_usg)}</dd></div>
          <div><dt className="text-xs text-subtle">Trimester</dt><dd className="font-semibold">{hitung.trimester ?? "-"}</dd></div>
          {hitung.afi_cm !== null && hitung.afi_cm !== undefined && <div><dt className="text-xs text-subtle">AFI</dt><dd className="font-semibold">{String(hitung.afi_cm).replace(".", ",")} cm</dd></div>}
          {hitung.diskordansi_persen !== null && hitung.diskordansi_persen !== undefined && <div><dt className="text-xs text-subtle">Diskordansi TBJ</dt><dd className="font-semibold">{String(hitung.diskordansi_persen).replace(".", ",")}%</dd></div>}
        </dl>
        {k && (
          <Alert tone={k.saran ? "warning" : "info"} title={k.saran ? `Saran koreksi HPL → ${tanggal(k.hpl)}` : "Penanggalan kehamilan"}>
            {k.alasan}{k.catatan ? `. ${k.catatan}` : ""}
          </Alert>
        )}
        {(hitung.janin ?? []).map((hj, i) => {
          const j = d.janin?.[i] ?? {};
          const ada = [j.crl_mm, j.bpd_mm, j.hc_mm, j.ac_mm, j.fl_mm].some((v) => v !== null && v !== undefined) || hj.tbj;
          if (!ada) return null;
          return (
            <div key={hj.label} className="rounded-lg border border-border p-2">
              {(hitung.janin?.length ?? 0) > 1 && <p className="mb-1 text-xs font-bold uppercase tracking-wide text-subtle">Janin {hj.label}</p>}
              <TabelBiometri hj={hj} nilai={{ crl: j.crl_mm, bpd: j.bpd_mm, hc: j.hc_mm, ac: j.ac_mm, fl: j.fl_mm }} />
            </div>
          );
        })}
        <DaftarTemuan items={hitung.flags} />
      </div>
    );
  }
  return (
    <div className="space-y-2 text-sm">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
        {hitung.volume_uterus_ml !== null && hitung.volume_uterus_ml !== undefined && <div><dt className="text-xs text-subtle">Volume uterus</dt><dd className="font-semibold">{hitung.volume_uterus_ml} mL</dd></div>}
        {hitung.volume_ovarium_ml?.kanan !== null && hitung.volume_ovarium_ml?.kanan !== undefined && <div><dt className="text-xs text-subtle">Volume ovarium kanan</dt><dd className="font-semibold">{hitung.volume_ovarium_ml.kanan} mL</dd></div>}
        {hitung.volume_ovarium_ml?.kiri !== null && hitung.volume_ovarium_ml?.kiri !== undefined && <div><dt className="text-xs text-subtle">Volume ovarium kiri</dt><dd className="font-semibold">{hitung.volume_ovarium_ml.kiri} mL</dd></div>}
        {hitung.volume_prostat_ml !== null && hitung.volume_prostat_ml !== undefined && <div><dt className="text-xs text-subtle">Volume prostat</dt><dd className="font-semibold">{hitung.volume_prostat_ml} mL</dd></div>}
      </dl>
      {hitung.organ_abnormal && hitung.organ_abnormal.length > 0 && <p className="text-xs text-muted">Organ abnormal: {hitung.organ_abnormal.join(", ")}</p>}
      {hitung.flags.length === 0 ? <p className="text-xs text-success">Tidak ada temuan di luar batas lazim dari ukuran yang diisi.</p> : <DaftarTemuan items={hitung.flags} />}
    </div>
  );
}

export function BadgeStatusUsg({ u }: { u: Pick<UsgPemeriksaan, "status"> }) {
  return u.status === "FINAL" ? <Badge tone="success"><CheckCircle2 className="size-3" /> Final</Badge> : <Badge tone="warning">Draf</Badge>;
}

/** Judul ringkas laporan: "Obstetri TM2 · 20+3 mg · TBJ 350 g". */
export function judulUsg(u: Pick<UsgPemeriksaan, "jenis" | "trimester" | "uk_usg_hari" | "tbj_gram" | "jumlah_janin" | "layanan_nama">) {
  return [
    `USG ${LABEL_JENIS[u.jenis]}${u.jenis === "OBSTETRI" && u.trimester ? ` TM${u.trimester}` : ""}`,
    u.jumlah_janin && u.jumlah_janin > 1 ? `${u.jumlah_janin} janin` : null,
    u.uk_usg_hari !== null && u.uk_usg_hari !== undefined ? teksUk(u.uk_usg_hari) : null,
    u.tbj_gram ? `TBJ ${u.tbj_gram.toLocaleString("id-ID")} g` : null,
  ].filter(Boolean).join(" · ");
}

/** Detail lengkap satu laporan + aksi. `onUbah` dipanggil bila pengguna memilih ubah (DRAF). */
/** `kunjunganKini` = kunjungan yang sedang dibuka (koreksi HPL ditulis atas kunjungan aktif, bukan kunjungan USG lama). */
export function UsgDetailView({ id, onUbah, onDihapus, bolehTulis, kunjunganKini }: { id: number; onUbah?: (u: UsgDetail) => void; onDihapus?: () => void; bolehTulis?: boolean; kunjunganKini?: number | null }) {
  const { can, user } = useAuth();
  const confirm = useConfirm();
  const q = useUsgDetail(id);
  const def = useUsgDefinisi();
  const final = useUsgMutation(() => api.post(`/usg/${id}/final`));
  const buka = useUsgMutation((alasan: string) => api.post(`/usg/${id}/buka`, { alasan }));
  const koreksi = useUsgMutation(() => api.post(`/usg/${id}/koreksi-hpl`, kunjunganKini ? { kunjungan_id: kunjunganKini } : {}));
  const hapus = useUsgMutation((alasan: string) => api.delete(`/usg/${id}`, { alasan }));
  const [sibuk, setSibuk] = useState(false);

  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const u = q.data;
  const dokter = Boolean(user?.nakesId) && (user?.nakesProfesi ?? "").startsWith("DOKTER");
  const tulis = (bolehTulis ?? true) && (u.order_item_id ? can("radiologi.proses", "radiologi.validasi") : can("rme.tulis"));
  const jalankan = async (fn: () => Promise<unknown>, pesan: string) => {
    setSibuk(true);
    try {
      await fn();
      toast.success(pesan);
    } catch (e) {
      toastGagal(e);
    } finally {
      setSibuk(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-base font-bold">{judulUsg(u)}</span>
        <BadgeStatusUsg u={u} />
        {u.no_order && <Badge tone="info">Order {u.no_order}{u.layanan_nama ? ` · ${u.layanan_nama}` : ""}</Badge>}
        {u.koreksi_hpl_at && <Badge tone="primary"><CalendarClock className="size-3" /> HPL dikoreksi</Badge>}
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm md:grid-cols-4">
        <div><dt className="text-xs text-subtle">Waktu</dt><dd>{tanggalJam(u.waktu)}</dd></div>
        <div><dt className="text-xs text-subtle">Cara / alat</dt><dd>{[labelDari(def.data?.cara, u.cara), u.alat].filter((x) => x && x !== "-").join(" · ") || "-"}</dd></div>
        <div><dt className="text-xs text-subtle">Pemeriksa</dt><dd>{u.pemeriksa_nama ?? "-"}</dd></div>
        <div><dt className="text-xs text-subtle">Dokter (TTD)</dt><dd>{u.dokter_nama ? `${u.dokter_nama}${u.final_at ? ` · ${tanggalJam(u.final_at)}` : ""}` : "-"}</dd></div>
        {u.indikasi && <div className="col-span-2 md:col-span-4"><dt className="text-xs text-subtle">Indikasi</dt><dd>{u.indikasi}</dd></div>}
      </dl>

      <PanelHitung jenis={u.jenis} hitung={u.hitung} detail={u.detail} />

      <section className="rounded-xl border border-border bg-surface-2/40 p-3 text-sm">
        <p className="whitespace-pre-wrap">{u.ringkasan.uraian}</p>
        {u.kesimpulan && <p className="mt-2"><b>Kesimpulan:</b> <span className="whitespace-pre-wrap">{u.kesimpulan}</span></p>}
        {u.saran && <p className="mt-1"><b>Saran:</b> <span className="whitespace-pre-wrap">{u.saran}</span></p>}
      </section>

      {u.lampiran.length > 0 && (
        <LampiranGallery items={u.lampiran.map((l) => ({ id: l.id, url: l.url, name: l.nama_asli, mime: l.mime, caption: u.gambar_cetak.includes(l.id) ? "Dicetak" : undefined }))} />
      )}

      {u.status === "DRAF" && !dokter && tulis && <Alert tone="info">Laporan tersimpan sebagai draf. Tanda tangan (final) dilakukan oleh dokter.</Alert>}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/usg/${u.id}`, "_blank")}>Cetak laporan</Button>
        {u.status === "DRAF" && tulis && onUbah && <Button size="sm" variant="outline" icon={<Pencil />} onClick={() => onUbah(u)}>Ubah</Button>}
        {u.status === "DRAF" && tulis && dokter && (
          <Button
            size="sm"
            icon={<FileSignature />}
            loading={sibuk && final.isPending}
            onClick={async () => {
              if (!(await confirm({ title: "Tandatangani laporan USG?", description: "Laporan dikunci (final) atas nama Anda dan ringkasannya dikirim ke ANC/order radiologi.", confirmText: "Tandatangani" }))) return;
              await jalankan(() => final.mutateAsync(), "Laporan USG ditandatangani");
            }}
          >
            Tandatangani (final)
          </Button>
        )}
        {u.status === "FINAL" && tulis && dokter && (
          <Button
            size="sm"
            variant="ghost"
            icon={<LockOpen />}
            onClick={async () => {
              const r = await confirm({ title: "Buka kembali laporan final?", description: "Laporan kembali menjadi draf untuk diralat. Alasan tercatat di audit log.", reason: true, confirmText: "Buka kembali", tone: "danger" });
              if (r && r !== true) await jalankan(() => buka.mutateAsync(r.reason), "Laporan dibuka kembali (draf)");
            }}
          >
            Buka kembali
          </Button>
        )}
        {u.status === "FINAL" && u.jenis === "OBSTETRI" && u.kehamilan && u.kehamilan.hpl_dasar !== "USG" && u.hitung.hpl_usg && can("rme.tulis") && (
          <Button
            size="sm"
            variant={u.hitung.koreksi?.saran ? "primary" : "outline"}
            icon={<CalendarClock />}
            onClick={async () => {
              const ok = await confirm({
                title: `Koreksi HPL menjadi ${tanggal(u.hitung.hpl_usg)}?`,
                description: `HPL kehamilan saat ini ${tanggal(u.kehamilan?.hpl)} (dasar HPHT). ${u.hitung.koreksi?.alasan ?? ""}. Usia kehamilan seluruh kunjungan ANC dihitung ulang dan HPL tidak diubah lagi oleh USG berikutnya.`,
                confirmText: "Terapkan HPL USG",
              });
              if (ok) await jalankan(() => koreksi.mutateAsync(), "HPL kehamilan dikoreksi berdasarkan USG");
            }}
          >
            Terapkan HPL USG
          </Button>
        )}
        {u.status === "DRAF" && tulis && (
          <Button
            size="sm"
            variant="danger-ghost"
            icon={<Trash2 />}
            onClick={async () => {
              const r = await confirm({ title: "Hapus draf laporan USG?", description: "Gambar laporan ikut disembunyikan. Tercatat di audit log.", reason: true, tone: "danger", confirmText: "Hapus" });
              if (r && r !== true) {
                await jalankan(() => hapus.mutateAsync(r.reason), "Draf laporan USG dihapus");
                onDihapus?.();
              }
            }}
          >
            Hapus
          </Button>
        )}
      </div>
      {u.hitung.flags.some((f) => f.tingkat === "danger") && (
        <p className="flex items-center gap-1 text-xs text-danger"><AlertTriangle className="size-3.5" /> Ada temuan yang memerlukan tindak lanjut segera.</p>
      )}
    </div>
  );
}

export type { UsgDefinisi };
