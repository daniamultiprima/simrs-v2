"use client";

/**
 * ANC TERSTRUKTUR (RME → KIA & KB, pasien perempuan) — backend /kia-maternal (migrasi 805).
 *   - Kartu ringkasan kehamilan: G-P-A, HPHT/HPL/UK, kategori risiko KSPR, linimasa K1–K6 per trimester
 *     (Permenkes 21/2021 Ps. 13: TM1 1×, TM2 2×, TM3 3×; ≥ 2× dokter + USG di TM1 & TM3), daftar periksa 10T,
 *     TTD kumulatif, saran kunjungan berikutnya & saran item KSPR dari temuan.
 *   - Form ANC: UK/trimester/HPL dihitung otomatis; peringatan LiLA < 23,5 (KEK), TD ≥ 140/90 (preeklampsia),
 *     Hb < 11 (anemia), DJJ di luar 120–160.
 *   - Cetak Buku KIA (/cetak/buku-kia/<kehamilanId>) & unduh kohort ibu (CSV).
 * Props: { kunjunganId, pasien, writable } — tulis butuh writable (kunjungan masih bisa ditulis) + izin rme.tulis.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Baby, CalendarClock, Check, Download, HeartPulse, Pencil, Plus, Printer, Stethoscope, Trash2, X } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { downloadFromApi } from "@/lib/download";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { AngkaInput, TanggalInput } from "@/components/ui/standar-input";
import { useConfirm } from "@/components/ui/confirm";
import {
  keAngka,
  kirimAngka,
  labelDari,
  useMaternalDefinisi,
  useMaternalKunjungan,
  useMaternalMutation,
  type DetailKehamilan,
  type KunjunganAnc,
  type MaternalDefinisi,
  type MaternalKunjungan,
  type NilaiAngka,
  type PasienRingkas,
} from "./api";
import { KehamilanForm } from "./kehamilan-form";
import { UsgKehamilanCard } from "@/features/usg/usg-panel";
import { useUsgKunjungan } from "@/features/usg/api";
import { nadaRisiko, peringatanAnc, teksUk, trimester, usiaKehamilan, type Peringatan } from "./rules";

const PROFESI_PEMERIKSA = ["DOKTER_SPESIALIS", "DOKTER", "BIDAN"];
const hariIni = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function DaftarPeringatan({ items }: { items: Peringatan[] }) {
  if (!items.length) return null;
  return (
    <div className="space-y-1.5">
      {items.map((p) => (
        <Alert key={p.kode} tone={p.tingkat === "danger" ? "danger" : "warning"}>{p.pesan}</Alert>
      ))}
    </div>
  );
}

export function AncPanel({ kunjunganId, pasien, writable }: { kunjunganId: number; pasien: PasienRingkas; writable: boolean }) {
  const { can } = useAuth();
  const def = useMaternalDefinisi();
  const q = useMaternalKunjungan(kunjunganId);
  const [formKeh, setFormKeh] = useState<{ tutup: boolean } | null>(null);
  const [formAnc, setFormAnc] = useState<{ anc: KunjunganAnc | null } | null>(null);
  const [kohort, setKohort] = useState(false);
  const bolehTulis = writable && can("rme.tulis");

  if (pasien.jenis_kelamin && pasien.jenis_kelamin !== "P") return null;
  if (def.isLoading || q.isLoading) return <Card><Spinner /></Card>;
  if (def.error || q.error || !def.data || !q.data) return <Card><ErrorState message={errorMessage(def.error ?? q.error)} onRetry={() => { void def.refetch(); void q.refetch(); }} /></Card>;
  const d = q.data;
  if (!d.boleh) return null;
  const detail = d.kehamilan;
  const keh = detail?.kehamilan ?? null;
  const ancIni = d.anc_kunjungan.find((a) => a.kehamilan_id === keh?.id) ?? null;

  return (
    <Card>
      <CardHeader
        icon={<HeartPulse />}
        title="Kehamilan & ANC"
        description="Kartu ibu, pemeriksaan antenatal 10T, skor risiko Poedji Rochjati, cakupan K1–K6 (Permenkes 21/2021 Ps. 13)."
        actions={
          <div className="flex flex-wrap gap-1">
            {can("rme.lihat", "pelaporan.lihat") && <Button size="sm" variant="outline" icon={<Download />} onClick={() => setKohort(true)}>Kohort ibu</Button>}
            {keh && (
              <Link href={`/cetak/buku-kia/${keh.id}`} target="_blank" rel="noopener" className="inline-flex h-8 items-center gap-1 rounded-md border border-border-strong bg-surface px-2.5 text-sm font-medium hover:bg-surface-2">
                <Printer className="size-4" /> Buku KIA
              </Link>
            )}
            {bolehTulis && !keh && <Button size="sm" icon={<Plus />} onClick={() => setFormKeh({ tutup: false })}>Catat kehamilan</Button>}
          </div>
        }
      />
      {!detail || !keh ? (
        <EmptyState
          icon={<Baby />}
          title="Belum ada kehamilan aktif"
          description={bolehTulis ? "Catat kehamilan (G-P-A, HPHT/HPL, riwayat, KSPR) sebelum mengisi pemeriksaan ANC." : "Kehamilan dicatat oleh bidan/dokter pada kunjungan ibu."}
        />
      ) : (
        <div className="space-y-4">
          <RingkasanKehamilan d={detail} def={def.data} />
          {/* USG terstruktur (modules/usg): laporan biometri/TBJ/persentil + grafik pertumbuhan janin kehamilan ini. */}
          <UsgKehamilanCard kunjunganId={kunjunganId} pasienId={keh.pasien_id} kehamilan={keh} writable={writable} />
          <div className="flex flex-wrap gap-2">
            {bolehTulis && keh.status === "AKTIF" && (
              <Button size="sm" icon={ancIni ? <Pencil /> : <Stethoscope />} onClick={() => setFormAnc({ anc: ancIni })}>
                {ancIni ? `Ubah ANC kunjungan ini (K${ancIni.kunjungan_ke})` : "Catat ANC kunjungan ini"}
              </Button>
            )}
            {bolehTulis && <Button size="sm" variant="outline" icon={<Pencil />} onClick={() => setFormKeh({ tutup: false })}>Ubah data kehamilan</Button>}
            {bolehTulis && keh.status === "AKTIF" && <Button size="sm" variant="outline" icon={<Baby />} onClick={() => setFormKeh({ tutup: true })}>Tutup kehamilan (persalinan/abortus)</Button>}
          </div>
          {d.saran_persalinan && keh.status === "AKTIF" && (
            <Alert tone="info">Kelahiran sudah tercatat pada {tanggal(d.saran_persalinan.waktu_persalinan)} — tutup episode kehamilan agar jadwal nifas KF1–KF4 dimulai.</Alert>
          )}
          <DaftarAnc d={detail} kid={kunjunganId} def={def.data} bolehTulis={bolehTulis} onUbah={(a) => setFormAnc({ anc: a })} />
        </div>
      )}
      {d.riwayat.filter((r) => r.id !== keh?.id).length > 0 && (
        <div className="mt-4 text-xs text-muted">
          Riwayat kehamilan tercatat:{" "}
          {d.riwayat.filter((r) => r.id !== keh?.id).map((r) => `G${r.gravida}P${r.partus}A${r.abortus} HPL ${tanggal(r.hpl)} (${r.status.toLowerCase()})`).join(" · ")}
        </div>
      )}
      {formKeh && <KehamilanForm kid={kunjunganId} def={def.data} pasien={pasien} keh={keh} saran={d.saran_persalinan} tutup={formKeh.tutup} onClose={() => setFormKeh(null)} />}
      {formAnc && detail && <AncForm kid={kunjunganId} d={d} detail={detail} def={def.data} anc={formAnc.anc} onClose={() => setFormAnc(null)} />}
      {kohort && <KohortModal onClose={() => setKohort(false)} />}
    </Card>
  );
}

// -----------------------------------------------------------------------------
// Ringkasan: identitas kehamilan, risiko, linimasa K1–K6, 10T
// -----------------------------------------------------------------------------
export function RingkasanKehamilan({ d, def }: { d: DetailKehamilan; def: MaternalDefinisi }) {
  const k = d.kehamilan;
  const s = d.ringkasan;
  // Slot target: TM1 ×1, TM2 ×2, TM3 ×3 — diisi kunjungan sesuai trimesternya.
  const slot = ([1, 2, 2, 3, 3, 3] as const).map((tm, i, arr) => {
    const urutDalamTm = arr.slice(0, i).filter((x) => x === tm).length;
    return { tm, kunj: s.cakupan.kunjungan.filter((x) => x.trimester === tm)[urutDalamTm] ?? null };
  });
  const lebih = s.cakupan.kunjungan.filter((x) => !slot.some((sl) => sl.kunj?.id === x.id));
  const ksprLabel = (key: string) => def.kspr.item.find((i) => i.key === key)?.label ?? key;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-lg font-bold">G{k.gravida} P{k.partus} A{k.abortus}{k.hidup !== null ? ` · anak hidup ${k.hidup}` : ""}</span>
        <Badge tone={nadaRisiko(k.kspr_kategori)}>{k.kspr_kategori} · skor {k.kspr_skor}</Badge>
        <Badge tone={k.status === "AKTIF" ? "primary" : k.status === "SELESAI" ? "success" : "neutral"}>
          {k.status === "AKTIF" ? "Hamil" : k.status === "SELESAI" ? `Bersalin ${tanggal(k.tanggal_selesai)}` : `Abortus ${tanggal(k.tanggal_selesai)}`}
        </Badge>
        {k.golongan_darah && <Badge tone="neutral">Gol. darah {k.golongan_darah}{k.rhesus === "NEGATIF" ? " Rh−" : k.rhesus === "POSITIF" ? " Rh+" : ""}</Badge>}
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm md:grid-cols-4">
        <div><dt className="text-xs text-subtle">HPHT</dt><dd>{tanggal(k.hpht)}</dd></div>
        <div><dt className="text-xs text-subtle">HPL{k.hpl_dasar === "USG" ? " (USG)" : ""}</dt><dd>{tanggal(k.hpl)}</dd></div>
        <div><dt className="text-xs text-subtle">Usia kehamilan</dt><dd>{s.uk_kini ? `${teksUk(s.uk_kini)} · TM${s.trimester_kini}` : "-"}</dd></div>
        <div><dt className="text-xs text-subtle">TTD kumulatif</dt><dd className={s.ttd_kumulatif >= s.ttd_target ? "text-success" : ""}>{angka(s.ttd_kumulatif)} / {s.ttd_target} tablet</dd></div>
      </dl>
      {k.kspr_item.length > 0 && <p className="text-xs text-muted">Faktor risiko: {k.kspr_item.map(ksprLabel).join("; ")}</p>}

      <div>
        <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-subtle">Kunjungan ANC (minimal 6×)</p>
        <ol className="grid grid-cols-3 gap-1.5 md:grid-cols-6" aria-label="Linimasa K1–K6">
          {slot.map((sl, i) => (
            <li key={i} className={`rounded-lg border p-2 text-xs ${sl.kunj ? "border-success/40 bg-success-soft" : "border-dashed border-border"}`}>
              <p className="font-semibold">TM{sl.tm}{sl.kunj ? ` · K${sl.kunj.ke}` : ""}</p>
              <p className="text-muted">{sl.kunj ? tanggal(sl.kunj.tanggal) : "belum"}</p>
              {sl.kunj && (sl.kunj.is_dokter || sl.kunj.usg) && <p className="text-primary-700 dark:text-primary-300">{[sl.kunj.is_dokter && "dokter", sl.kunj.usg && "USG"].filter(Boolean).join(" + ")}</p>}
            </li>
          ))}
        </ol>
        {lebih.length > 0 && <p className="mt-1 text-xs text-muted">Kunjungan tambahan: {lebih.map((x) => `K${x.ke} ${tanggal(x.tanggal)} (TM${x.trimester})`).join(", ")}</p>}
        <div className="mt-2 flex flex-wrap gap-1">
          <Badge tone={s.cakupan.memenuhi_k6 ? "success" : "warning"}>{s.cakupan.memenuhi_k6 ? "K6 terpenuhi" : `K${s.cakupan.total} — kurang TM1 ${s.cakupan.kurang_per_trimester[1]}, TM2 ${s.cakupan.kurang_per_trimester[2]}, TM3 ${s.cakupan.kurang_per_trimester[3]}`}</Badge>
          <Badge tone={s.cakupan.memenuhi_dokter ? "success" : "warning"}>Dokter TM1 {s.cakupan.dokter.tm1}× · TM3 {s.cakupan.dokter.tm3}×</Badge>
          <Badge tone={s.cakupan.memenuhi_usg ? "success" : "warning"}>USG TM1 {s.cakupan.usg.tm1}× · TM3 {s.cakupan.usg.tm3}×</Badge>
          {s.status_td && <Badge tone="info">Status Td {s.status_td}</Badge>}
        </div>
        {s.kunjungan_berikutnya && (
          <p className={`mt-2 flex items-center gap-1 text-sm ${s.kunjungan_berikutnya.terlambat ? "text-danger" : ""}`}>
            <CalendarClock className="size-4" />
            Kunjungan berikutnya: <b>{tanggal(s.kunjungan_berikutnya.tanggal)}</b>
            {s.kunjungan_berikutnya.uk_minggu !== null ? ` (UK ±${s.kunjungan_berikutnya.uk_minggu} mg)` : ""}
            {s.kunjungan_berikutnya.terlambat ? " — terlewat, segera periksa" : ""}
            <span className="text-xs text-muted">· {s.kunjungan_berikutnya.alasan}</span>
          </p>
        )}
      </div>

      <div>
        <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-subtle">Pelayanan 10T</p>
        <ul className="grid gap-1 text-sm md:grid-cols-2">
          {s.sepuluh_t.map((t) => (
            <li key={t.kode} className="flex items-start gap-1.5">
              {t.lengkap ? <Check className="mt-0.5 size-4 shrink-0 text-success" /> : <X className="mt-0.5 size-4 shrink-0 text-warning" />}
              <span>
                <b>{t.kode}</b> {t.label} <span className="text-xs text-muted">— {t.keterangan}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
      {s.saran_kspr.length > 0 && <Alert tone="warning" title="Temuan ANC yang belum masuk skor KSPR">{s.saran_kspr.map(ksprLabel).join("; ")} — perbarui KSPR lewat “Ubah data kehamilan”.</Alert>}
      <DaftarPeringatan items={s.peringatan_terakhir} />
    </div>
  );
}

// -----------------------------------------------------------------------------
// Daftar kunjungan ANC
// -----------------------------------------------------------------------------
function DaftarAnc({ d, kid, def, bolehTulis, onUbah }: { d: DetailKehamilan; kid: number; def: MaternalDefinisi; bolehTulis: boolean; onUbah: (a: KunjunganAnc) => void }) {
  const confirm = useConfirm();
  const hapus = useMaternalMutation(kid, (id: number) => api.delete(`/kia-maternal/anc/${id}`));
  if (!d.anc.length) return <p className="text-sm text-muted">Belum ada pemeriksaan ANC pada kehamilan ini.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-190 text-sm">
        <thead className="text-left text-xs text-subtle">
          <tr>
            <th className="py-1 pr-2">K</th><th className="pr-2">Tanggal</th><th className="pr-2">UK</th><th className="pr-2">BB</th><th className="pr-2">TD</th>
            <th className="pr-2">LiLA</th><th className="pr-2">TFU</th><th className="pr-2">DJJ/Pres.</th><th className="pr-2">Hb</th><th className="pr-2">TTD</th><th className="pr-2">Pemeriksa</th><th />
          </tr>
        </thead>
        <tbody>
          {d.anc.map((a) => (
            <tr key={a.id} className="border-t border-border align-top">
              <td className="py-1.5 pr-2 font-semibold">K{a.kunjungan_ke}</td>
              <td className="pr-2">{tanggal(a.tanggal)}</td>
              <td className="pr-2">{a.usia_kehamilan_minggu}+{a.usia_kehamilan_hari} · TM{a.trimester}</td>
              <td className="pr-2">{a.bb_kg ?? "-"}</td>
              <td className="pr-2">{a.td_sistolik !== null ? `${a.td_sistolik}/${a.td_diastolik}` : "-"}</td>
              <td className="pr-2">{a.lila_cm ?? "-"}</td>
              <td className="pr-2">{a.tfu_cm ?? "-"}</td>
              <td className="pr-2">{a.djj ?? "-"}{a.presentasi ? ` · ${labelDari(def.presentasi, a.presentasi)}` : ""}</td>
              <td className="pr-2">{a.hb ?? "-"}</td>
              <td className="pr-2">{a.ttd_diberikan_jumlah} ({a.ttd_kumulatif ?? "-"})</td>
              <td className="pr-2">
                {a.pemeriksa_nama ?? "-"}
                {a.is_dokter ? <Badge tone="primary" className="ml-1">dr</Badge> : null}
                {a.usg ? <Badge tone="info" className="ml-1">USG</Badge> : null}
                {a.peringatan.map((p) => <Badge key={p.kode} tone={p.tingkat} className="ml-1">{p.kode.replace(/_/g, " ").toLowerCase()}</Badge>)}
              </td>
              <td className="whitespace-nowrap text-right">
                {bolehTulis && a.kunjungan_id === kid && (
                  <>
                    <Button size="xs" variant="ghost" icon={<Pencil />} aria-label={`Ubah ANC K${a.kunjungan_ke}`} onClick={() => onUbah(a)} />
                    <Button
                      size="xs"
                      variant="danger-ghost"
                      icon={<Trash2 />}
                      aria-label={`Hapus ANC K${a.kunjungan_ke}`}
                      onClick={async () => {
                        if (!(await confirm({ title: `Hapus ANC K${a.kunjungan_ke}?`, description: "Nomor kunjungan K dihitung ulang.", tone: "danger", confirmText: "Hapus" }))) return;
                        await hapus.mutateAsync(a.id).then(() => toast.success("Catatan ANC dihapus")).catch((e) => toastGagal(e));
                      }}
                    />
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-muted">ANC dapat diubah/dihapus dari kunjungan tempat ANC tersebut dicatat.</p>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Form ANC
// -----------------------------------------------------------------------------
type FormAnc = {
  tanggal: string;
  pemeriksa_id: number | null;
  keluhan: string;
  bb_kg: NilaiAngka;
  td_sistolik: NilaiAngka;
  td_diastolik: NilaiAngka;
  lila_cm: NilaiAngka;
  tfu_cm: NilaiAngka;
  presentasi: string;
  djj: NilaiAngka;
  edema: boolean;
  status_td: string;
  td_diberikan: string;
  ttd_diberikan_jumlah: NilaiAngka;
  hb: NilaiAngka;
  protein_urin: string;
  gula_darah: NilaiAngka;
  hiv: string;
  sifilis: string;
  hbsag: string;
  golongan_darah: string;
  usg: boolean;
  usg_hasil: string;
  skrining_jiwa_instrumen: string;
  skrining_jiwa_skor: NilaiAngka;
  skrining_jiwa_hasil: string;
  skrining_jiwa_catatan: string;
  tatalaksana: string;
  konseling: string[];
  rujukan: boolean;
  rujukan_ke: string;
  catatan: string;
};
const BATAS_ANC: Partial<Record<keyof FormAnc, [number, number]>> = {
  bb_kg: [25, 250], td_sistolik: [50, 300], td_diastolik: [20, 200], lila_cm: [10, 60], tfu_cm: [0, 60], djj: [50, 250], ttd_diberikan_jumlah: [0, 200], hb: [2, 25], gula_darah: [20, 800], skrining_jiwa_skor: [0, 30],
};
const nilai = (v: NilaiAngka) => (v === "" || Number.isNaN(v) ? null : v);

function AncForm({ kid, d, detail, def, anc, onClose }: { kid: number; d: MaternalKunjungan; detail: DetailKehamilan; def: MaternalDefinisi; anc: KunjunganAnc | null; onClose: () => void }) {
  const keh = detail.kehamilan;
  const sebelumnya = [...detail.anc].reverse().find((a) => a.id !== anc?.id) ?? null;
  const [f, setF] = useState<FormAnc>(() => ({
    tanggal: anc?.tanggal ?? hariIni(),
    pemeriksa_id: anc?.pemeriksa_id ?? null,
    keluhan: anc?.keluhan ?? "",
    bb_kg: keAngka(anc?.bb_kg),
    td_sistolik: keAngka(anc?.td_sistolik),
    td_diastolik: keAngka(anc?.td_diastolik),
    lila_cm: keAngka(anc?.lila_cm),
    tfu_cm: keAngka(anc?.tfu_cm),
    presentasi: anc?.presentasi ?? "",
    djj: keAngka(anc?.djj),
    edema: Boolean(anc?.edema),
    // Status Td bawaan = status/dosis terakhir yang tercatat.
    status_td: anc?.status_td ?? detail.ringkasan.status_td ?? "",
    td_diberikan: anc?.td_diberikan ?? "",
    ttd_diberikan_jumlah: keAngka(anc?.ttd_diberikan_jumlah ?? 0),
    hb: keAngka(anc?.hb),
    protein_urin: anc?.protein_urin ?? "",
    gula_darah: keAngka(anc?.gula_darah),
    hiv: anc?.hiv ?? "",
    sifilis: anc?.sifilis ?? "",
    hbsag: anc?.hbsag ?? "",
    golongan_darah: anc?.golongan_darah ?? "",
    usg: Boolean(anc?.usg),
    usg_hasil: anc?.usg_hasil ?? "",
    skrining_jiwa_instrumen: anc?.skrining_jiwa_instrumen ?? "",
    skrining_jiwa_skor: keAngka(anc?.skrining_jiwa_skor),
    skrining_jiwa_hasil: anc?.skrining_jiwa_hasil ?? "",
    skrining_jiwa_catatan: anc?.skrining_jiwa_catatan ?? "",
    tatalaksana: anc?.tatalaksana ?? "",
    konseling: anc?.konseling ?? [],
    rujukan: Boolean(anc?.rujukan),
    rujukan_ke: anc?.rujukan_ke ?? "",
    catatan: anc?.catatan ?? "",
  }));
  const set = <K extends keyof FormAnc>(k: K, v: FormAnc[K]) => setF((p) => ({ ...p, [k]: v }));
  const [coba, setCoba] = useState(false);
  const [errServer, setErrServer] = useState<Record<string, string>>({});
  const uk = usiaKehamilan(keh.hpl, f.tanggal);
  const tm = trimester(uk?.minggu);
  const peringatan = peringatanAnc({ td_sistolik: nilai(f.td_sistolik), td_diastolik: nilai(f.td_diastolik), lila_cm: nilai(f.lila_cm), hb: nilai(f.hb), djj: nilai(f.djj), protein_urin: f.protein_urin || null });
  const urutTd = def.status_td;
  const dosisBerikut = f.status_td ? urutTd[urutTd.indexOf(f.status_td) + 1] ?? null : null;
  const ttdTotal = (detail.ringkasan.ttd_kumulatif - (anc?.ttd_diberikan_jumlah ?? 0)) + (nilai(f.ttd_diberikan_jumlah) ?? 0);
  // Laporan USG terstruktur kunjungan ini (modules/usg) → isi otomatis kolom USG; penanda "[USG #id]" membuat
  // ringkasan diperbarui server saat laporan USG diubah/ditandatangani (teks ketikan manual tidak ditimpa).
  const usgKunj = useUsgKunjungan(kid);
  const usgIni = (usgKunj.data?.pemeriksaan ?? []).find((u) => u.jenis === "OBSTETRI" && u.kehamilan_id === keh.id) ?? null;
  const isiDariUsg = () => {
    if (!usgIni) return;
    const uraian = usgIni.ringkasan.uraian.split("\n").slice(1).join(" ");
    const kesan = usgIni.ringkasan.kesan ? ` Kesan: ${usgIni.ringkasan.kesan.replace(/\n/g, " ")}` : "";
    const teks = `[USG #${usgIni.id}] ${uraian}${kesan}`.trim();
    setF((p) => ({ ...p, usg: true, usg_hasil: teks.length > 1000 ? `${teks.slice(0, 999)}…` : teks }));
  };

  const err = useMemo(() => {
    const e: Record<string, string | undefined> = {};
    const hari = hariIni();
    if (!f.tanggal) e.tanggal = "Wajib diisi";
    else if (f.tanggal > hari) e.tanggal = "Tidak boleh melebihi hari ini";
    else if (f.tanggal < d.kunjungan.tanggal_daftar.slice(0, 10)) e.tanggal = "Sebelum tanggal kunjungan";
    else if (!uk) e.tanggal = "Sebelum HPHT";
    else if (uk.minggu > 45) e.tanggal = "UK > 45 minggu — periksa HPHT/HPL";
    for (const [k, [min, maks]] of Object.entries(BATAS_ANC) as [keyof FormAnc, [number, number]][]) {
      const v = f[k] as NilaiAngka;
      if (v !== "" && (Number.isNaN(v) || v < min || v > maks)) e[k] = `${min}–${maks}`;
    }
    if (!e.td_sistolik && !e.td_diastolik) {
      if ((f.td_sistolik === "") !== (f.td_diastolik === "")) e[f.td_sistolik === "" ? "td_sistolik" : "td_diastolik"] = "Isi sistolik dan diastolik";
      else if (f.td_sistolik !== "" && f.td_diastolik !== "" && f.td_diastolik >= f.td_sistolik) e.td_diastolik = "Harus < sistolik";
    }
    if (f.td_diberikan && f.status_td && f.td_diberikan !== dosisBerikut) e.td_diberikan = `Dosis berikutnya setelah ${f.status_td}: ${dosisBerikut ?? "— (sudah T5)"}`;
    if (f.skrining_jiwa_skor !== "" && !f.skrining_jiwa_instrumen) e.skrining_jiwa_instrumen = "Pilih instrumen";
    if (f.skrining_jiwa_instrumen === "SRQ20" && f.skrining_jiwa_skor !== "" && f.skrining_jiwa_skor > 20) e.skrining_jiwa_skor = "SRQ-20 maksimal 20";
    if (f.usg_hasil && !f.usg) e.usg = "Centang USG bila hasil diisi";
    return Object.fromEntries(Object.entries(e).filter(([, v]) => v)) as Record<string, string>;
  }, [f, uk, d.kunjungan.tanggal_daftar, dosisBerikut]);
  const galat = (k: string) => (coba ? err[k] : undefined) ?? errServer[k];

  const simpan = useMaternalMutation<void, DetailKehamilan>(kid, () => {
    const body = {
      kehamilan_id: keh.id,
      tanggal: f.tanggal,
      pemeriksa_id: f.pemeriksa_id,
      keluhan: f.keluhan.trim() || null,
      bb_kg: kirimAngka(f.bb_kg),
      td_sistolik: kirimAngka(f.td_sistolik),
      td_diastolik: kirimAngka(f.td_diastolik),
      lila_cm: kirimAngka(f.lila_cm),
      tfu_cm: kirimAngka(f.tfu_cm),
      presentasi: f.presentasi || null,
      djj: kirimAngka(f.djj),
      edema: f.edema,
      status_td: f.status_td || null,
      td_diberikan: f.td_diberikan || null,
      ttd_diberikan_jumlah: kirimAngka(f.ttd_diberikan_jumlah) ?? 0,
      hb: kirimAngka(f.hb),
      protein_urin: f.protein_urin || null,
      gula_darah: kirimAngka(f.gula_darah),
      hiv: f.hiv || null,
      sifilis: f.sifilis || null,
      hbsag: f.hbsag || null,
      golongan_darah: f.golongan_darah || null,
      usg: f.usg,
      usg_hasil: f.usg ? f.usg_hasil.trim() || null : null,
      skrining_jiwa_instrumen: f.skrining_jiwa_instrumen || null,
      skrining_jiwa_skor: kirimAngka(f.skrining_jiwa_skor),
      skrining_jiwa_hasil: f.skrining_jiwa_hasil || null,
      skrining_jiwa_catatan: f.skrining_jiwa_catatan.trim() || null,
      tatalaksana: f.tatalaksana.trim() || null,
      konseling: f.konseling,
      rujukan: f.rujukan,
      rujukan_ke: f.rujukan ? f.rujukan_ke.trim() || null : null,
      catatan: f.catatan.trim() || null,
    };
    return anc ? api.put<DetailKehamilan>(`/kia-maternal/anc/${anc.id}`, body) : api.post<DetailKehamilan>(`/kia-maternal/kunjungan/${kid}/anc`, body);
  });

  const submit = async () => {
    setCoba(true);
    setErrServer({});
    if (Object.keys(err).length) {
      toast.error("Periksa kembali isian ANC");
      return;
    }
    try {
      await simpan.mutateAsync();
      toast.success("Pemeriksaan ANC disimpan");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErrServer });
    }
  };

  const angkaField = (k: keyof FormAnc, label: string, trailing?: string, opsi: { bulat?: boolean; hint?: string } = {}) => (
    <Field label={label} error={galat(k)} hint={opsi.hint}>
      <AngkaInput bulat={opsi.bulat} value={f[k] as NilaiAngka} onChange={(v) => set(k, v as never)} trailing={trailing} invalid={Boolean(galat(k))} />
    </Field>
  );
  const pilih = (k: keyof FormAnc, label: string, options: { value: string; label: string }[]) => (
    <Field label={label} error={galat(k)}>
      <Select value={f[k] as string} placeholder="—" onChange={(e) => set(k, e.target.value as never)} options={options} invalid={Boolean(galat(k))} />
    </Field>
  );

  return (
    <Modal
      open
      size="xl"
      onOpenChange={(o) => !o && onClose()}
      title={anc ? `Ubah ANC K${anc.kunjungan_ke}` : "Catat pemeriksaan ANC"}
      description={`G${keh.gravida}P${keh.partus}A${keh.abortus} · HPL ${tanggal(keh.hpl)} · usia kehamilan pada tanggal periksa: ${teksUk(uk)}${tm ? ` (trimester ${tm})` : ""}`}
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={simpan.isPending}>Simpan</Button>
        </>
      }
    >
      <div className="space-y-5">
        <FormSection title="Kunjungan">
          <FormGrid cols={3}>
            <Field label="Tanggal periksa" required error={galat("tanggal")}>
              <TanggalInput value={f.tanggal} max={hariIni()} onChange={(v) => set("tanggal", v)} invalid={Boolean(galat("tanggal"))} />
            </Field>
            <Field label="Pemeriksa" error={galat("pemeriksa_id")} hint="Kosong = akun Anda (bila tertaut nakes). Dokter dihitung untuk syarat ≥ 2× dokter.">
              <Combobox endpoint="/master/nakes/options" params={{ profesi: PROFESI_PEMERIKSA }} value={f.pemeriksa_id} initialLabel={anc?.pemeriksa_nama ?? undefined} onChange={(v) => set("pemeriksa_id", (v as number | null) ?? null)} placeholder="Pilih dokter/bidan" />
            </Field>
            <Field label="Keluhan">
              <Input maxLength={500} value={f.keluhan} onChange={(e) => set("keluhan", e.target.value)} />
            </Field>
          </FormGrid>
        </FormSection>

        <FormSection title="T1–T5 · Pemeriksaan fisik & obstetri">
          <FormGrid cols={4}>
            {angkaField("bb_kg", "Berat badan", "kg", { hint: sebelumnya?.bb_kg ? `Sebelumnya ${sebelumnya.bb_kg} kg` : keh.bb_sebelum_hamil ? `Pra-hamil ${keh.bb_sebelum_hamil} kg` : undefined })}
            {angkaField("td_sistolik", "TD sistolik", "mmHg", { bulat: true })}
            {angkaField("td_diastolik", "TD diastolik", "mmHg", { bulat: true })}
            {angkaField("lila_cm", "LiLA", "cm", { hint: "KEK bila < 23,5 cm" })}
            {angkaField("tfu_cm", "TFU", "cm")}
            {angkaField("djj", "DJJ", "/menit", { bulat: true, hint: "Normal 120–160" })}
            {pilih("presentasi", "Presentasi janin", def.presentasi)}
            <Field label="Edema">
              <div className="flex h-10 items-center"><Checkbox checked={f.edema} onChange={(e) => set("edema", e.target.checked)} label="Bengkak muka/tungkai" /></div>
            </Field>
          </FormGrid>
        </FormSection>

        <FormSection title="T6–T7 · Imunisasi Td & tablet tambah darah">
          <FormGrid cols={3}>
            {pilih("status_td", "Status imunisasi Td (skrining)", def.status_td.map((s) => ({ value: s, label: s })))}
            {pilih("td_diberikan", "Td diberikan hari ini", def.status_td.slice(1).map((s) => ({ value: s, label: s })))}
            {angkaField("ttd_diberikan_jumlah", "TTD diberikan", "tablet", { bulat: true, hint: `Kumulatif menjadi ${ttdTotal} / ${def.batas.ttd}` })}
          </FormGrid>
        </FormSection>

        <FormSection title="T8 · Laboratorium">
          <FormGrid cols={4}>
            {angkaField("hb", "Hb", "g/dL", { hint: "Anemia bila < 11" })}
            {pilih("golongan_darah", "Golongan darah", def.golongan_darah.map((g) => ({ value: g, label: g })))}
            {pilih("protein_urin", "Protein urin", def.protein_urin)}
            {angkaField("gula_darah", "Gula darah sewaktu", "mg/dL", { bulat: true })}
            {pilih("hiv", "HIV", def.reaktif)}
            {pilih("sifilis", "Sifilis", def.reaktif)}
            {pilih("hbsag", "HBsAg", def.reaktif)}
          </FormGrid>
          <div className="mt-3 grid gap-3 md:grid-cols-[auto_1fr]">
            <Field label="USG" error={galat("usg")}>
              <div className="flex h-10 items-center"><Checkbox checked={f.usg} onChange={(e) => set("usg", e.target.checked)} label="USG dilakukan" /></div>
            </Field>
            {f.usg && (
              <Field label="Hasil USG" hint={usgIni ? undefined : "Untuk biometri, TBJ, persentil & grafik pertumbuhan gunakan “Catat USG terstruktur” di kartu USG kehamilan."}>
                <Input maxLength={1000} value={f.usg_hasil} onChange={(e) => set("usg_hasil", e.target.value)} placeholder="Janin tunggal/ganda, intrauterin, biometri, taksiran persalinan…" />
              </Field>
            )}
          </div>
          {usgIni && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-info/30 bg-info-soft/40 px-3 py-2 text-sm">
              <span>Laporan USG terstruktur kunjungan ini tersedia{usgIni.status === "FINAL" ? " (final)" : " (draf)"}.</span>
              <Button size="xs" variant="outline" onClick={isiDariUsg}>Isi hasil USG dari laporan</Button>
            </div>
          )}
        </FormSection>

        <DaftarPeringatan items={peringatan} />

        <FormSection title="T9–T10 · Tatalaksana, temu wicara & skrining kesehatan jiwa">
          <FormGrid cols={4}>
            {pilih("skrining_jiwa_instrumen", "Instrumen skrining jiwa", def.skrining_jiwa)}
            {angkaField("skrining_jiwa_skor", "Skor", undefined, { bulat: true, hint: f.skrining_jiwa_instrumen === "EPDS" ? "Positif ≥ 13" : f.skrining_jiwa_instrumen === "SRQ20" ? "Positif ≥ 6" : undefined })}
            {pilih("skrining_jiwa_hasil", "Hasil", [{ value: "NEGATIF", label: "Negatif" }, { value: "POSITIF", label: "Positif — perlu tindak lanjut" }])}
            <Field label="Catatan skrining">
              <Input maxLength={500} value={f.skrining_jiwa_catatan} onChange={(e) => set("skrining_jiwa_catatan", e.target.value)} />
            </Field>
          </FormGrid>
          <fieldset className="mt-3 rounded-xl border border-border p-3">
            <legend className="px-1 text-xs font-bold uppercase tracking-wide text-subtle">Topik konseling</legend>
            <div className="grid gap-1.5 md:grid-cols-3">
              {def.konseling.map((o) => (
                <Checkbox key={o.value} checked={f.konseling.includes(o.value)} onChange={(e) => set("konseling", e.target.checked ? [...f.konseling, o.value] : f.konseling.filter((x) => x !== o.value))} label={o.label} />
              ))}
            </div>
          </fieldset>
          <FormGrid cols={2} className="mt-3">
            <Field label="Tatalaksana / terapi">
              <Textarea rows={2} maxLength={1000} value={f.tatalaksana} onChange={(e) => set("tatalaksana", e.target.value)} />
            </Field>
            <div className="space-y-2">
              <Checkbox checked={f.rujukan} onChange={(e) => set("rujukan", e.target.checked)} label="Dirujuk" />
              {f.rujukan && <Input aria-label="Tujuan rujukan" placeholder="Tujuan rujukan" maxLength={200} value={f.rujukan_ke} onChange={(e) => set("rujukan_ke", e.target.value)} />}
            </div>
          </FormGrid>
          <Field label="Catatan" className="mt-3">
            <Textarea rows={2} maxLength={1000} value={f.catatan} onChange={(e) => set("catatan", e.target.value)} />
          </Field>
        </FormSection>
      </div>
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// Kohort ibu (CSV)
// -----------------------------------------------------------------------------
function KohortModal({ onClose }: { onClose: () => void }) {
  const hari = hariIni();
  const [dari, setDari] = useState(`${hari.slice(0, 8)}01`);
  const [sampai, setSampai] = useState(hari);
  const [status, setStatus] = useState("");
  const [memuat, setMemuat] = useState(false);
  const galat = !dari || !sampai ? "Isi periode" : dari > sampai ? "Tanggal akhir sebelum tanggal awal" : undefined;
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Unduh kohort ibu"
      description="Semua episode kehamilan yang beririsan dengan periode (HPHT s.d. 42 hari pascapersalinan): K1–K6, risiko, 10T, Td, TTD, lab, KF1–KF4, KB pascasalin."
      onSubmit={async () => {
        if (galat) return;
        setMemuat(true);
        try {
          await downloadFromApi("/kia-maternal/kohort", { dari, sampai, status: status || undefined, format: "csv" }, `kohort-ibu-${dari}-${sampai}.csv`);
          onClose();
        } catch (e) {
          toast.error(errorMessage(e));
        } finally {
          setMemuat(false);
        }
      }}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" icon={<Download />} loading={memuat} disabled={Boolean(galat)}>Unduh CSV</Button>
        </>
      }
    >
      <FormGrid cols={3}>
        <Field label="Dari" required error={galat && !dari ? galat : undefined}>
          <TanggalInput value={dari} onChange={setDari} />
        </Field>
        <Field label="Sampai" required error={galat && dari && sampai ? galat : undefined}>
          <TanggalInput value={sampai} onChange={setSampai} />
        </Field>
        <Field label="Status">
          <Select value={status} onChange={(e) => setStatus(e.target.value)} options={[{ value: "", label: "Semua" }, { value: "AKTIF", label: "Hamil" }, { value: "SELESAI", label: "Bersalin" }, { value: "GUGUR", label: "Abortus" }]} />
        </Field>
      </FormGrid>
    </Modal>
  );
}
