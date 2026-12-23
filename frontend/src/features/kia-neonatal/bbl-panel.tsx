"use client";

/**
 * BAYI BARU LAHIR — panel per pasien bayi (RME → KIA & KB untuk bayi < 28 hari / bayi lahir di RS).
 *   Ringkasan  : apa yang sudah / jatuh tempo / terlambat (KMK HK.01.07/MENKES/84/2026, PMK 25/2014 & 53/2014,
 *                Permenkes 21/2021 Ps. 21), bukti SHK untuk klaim BPJS (KMK 1511/2023), kelayakan ROP
 *   Esensial   : IMD, vitamin K1, salep/tetes mata, HB0 (HB0 dibaca dari modul Imunisasi — tidak diduplikasi)
 *   Skrining   : sampel darah kering SHK+G6PD+CAH (status sampel → kirim → hasil), PJB kritis dengan
 *                kalkulator oksimetri, ikterus dengan bantuan zona Kramer, OAE/ROP/lainnya
 *   KN1–KN3    : linimasa jendela kunjungan + form (TTV, tanda bahaya MTBM, ASI, tali pusat, KIE)
 *   Ballard    : kalkulator New Ballard → perkiraan usia gestasi
 * Props: pasienId (bayi), kunjunganId (kunjungan aktif bayi ATAU ibunya — dipakai untuk hak tulis), writable.
 */
import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Activity, Baby, CalendarClock, ClipboardCheck, Droplets, ExternalLink, HeartPulse, Pencil, Plus, Ruler, Sun, Syringe, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Checkbox, Input, Radio, Select, Textarea } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { AngkaInput } from "@/components/ui/standar-input";
import { useConfirm } from "@/components/ui/confirm";
import {
  STATUS_LABEL,
  STATUS_TONE,
  useBayi,
  useBblMutation,
  useDefinisiBbl,
  type Ballard,
  type DefinisiBbl,
  type DetailBayi,
  type HasilSkrining,
  type ItemRingkasan,
  type JenisSkrining,
  type KunjunganNeonatal,
  type Skrining,
  type StatusSkrining,
  type YaTidak,
} from "./api";
import {
  ITEM_BALLARD,
  JENDELA_KN,
  PJB_MAKS_PERCOBAAN,
  ZONA_KRAMER,
  dariInputWaktu,
  evaluasiPjb,
  hitungBallard,
  keInputWaktu,
  knKe,
  perkiraanKramer,
  tandaBahayaOtomatis,
  teksUmur,
  umurJam,
} from "./rules";

type NA = number | "";
const nA = (v: number | string | null | undefined): NA => (v === null || v === undefined || v === "" ? "" : Number(v));
const kirimA = (v: NA) => (v === "" || Number.isNaN(v) ? null : v);
const sekarangInput = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const DBS: JenisSkrining[] = ["SHK", "G6PD", "CAH"];
const TERLAKSANA: StatusSkrining[] = ["SAMPEL_DIAMBIL", "DIKIRIM", "HASIL_ADA"];
const HASIL_TONE: Record<HasilSkrining, "success" | "danger" | "warning"> = { NORMAL: "success", TIDAK_NORMAL: "danger", PERLU_ULANG: "warning" };
const HASIL_LABEL: Record<HasilSkrining, string> = { NORMAL: "Normal", TIDAK_NORMAL: "Tidak normal", PERLU_ULANG: "Perlu ulang" };
const PROFESI_PETUGAS = ["BIDAN", "PERAWAT", "DOKTER", "DOKTER_SPESIALIS"];

function StatusBadgeBbl({ status }: { status: ItemRingkasan["status"] }) {
  return <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>;
}

export function BblPanel({ pasienId, kunjunganId, writable }: { pasienId: number; kunjunganId: number; writable: boolean }) {
  const { can } = useAuth();
  const q = useBayi(pasienId);
  const def = useDefinisiBbl();
  const bolehTulis = writable && can("rme.tulis");
  if (q.isLoading || def.isLoading) return <Card><Spinner /></Card>;
  if (q.error || def.error || !q.data || !def.data) return <Card><ErrorState message={errorMessage(q.error ?? def.error)} onRetry={() => { q.refetch(); def.refetch(); }} /></Card>;
  const d = q.data;
  if (!d.ringkasan || !d.lahir.waktu_lahir) return <Alert tone="warning">Tanggal lahir bayi belum diisi di data pasien — lengkapi data pasien untuk memakai panel bayi baru lahir.</Alert>;
  const p = { d, def: def.data, pid: pasienId, kid: kunjunganId, bolehTulis };
  return (
    <div className="space-y-4">
      <RingkasanCard d={d} />
      <EsensialCard {...p} />
      <SkriningCard {...p} />
      <KnCard {...p} />
      <BallardCard {...p} />
    </div>
  );
}

type PanelProps = { d: DetailBayi; def: DefinisiBbl; pid: number; kid: number; bolehTulis: boolean };

// =============================================================================
// RINGKASAN
// =============================================================================
function RingkasanCard({ d }: { d: DetailBayi }) {
  const r = d.ringkasan!;
  const daftar = (judul: string, items: ItemRingkasan[]) => (
    <div className="rounded-xl border border-border p-3">
      <p className="mb-2 text-xs font-bold uppercase tracking-wide text-subtle">{judul}</p>
      <ul className="space-y-1.5 text-sm">
        {items.map((it) => (
          <li key={it.kode} className="flex flex-wrap items-start justify-between gap-2">
            <span className="min-w-0">
              {it.label}
              {it.catatan && <span className="block text-xs text-muted">{it.catatan}</span>}
              {!["SELESAI", "TIDAK_DILAKUKAN"].includes(it.status) && it.batas_akhir && <span className="block text-xs text-muted">Batas {tanggalJam(it.batas_akhir)}</span>}
            </span>
            <StatusBadgeBbl status={it.status} />
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <Card>
      <CardHeader
        icon={<Baby />}
        title="Bayi baru lahir"
        description={`${d.bayi.nama} · RM ${d.bayi.no_rm}${d.bayi.ibu_nama ? ` · Ibu ${d.bayi.ibu_nama}` : ""} — lahir ${tanggalJam(d.lahir.waktu_lahir)} (umur ${teksUmur(r.umur_jam)})`}
        actions={
          <div className="flex flex-wrap gap-1">
            {r.jumlah.terlambat > 0 && <Badge tone="danger">{r.jumlah.terlambat} terlambat</Badge>}
            {r.jumlah.jatuh_tempo > 0 && <Badge tone="warning">{r.jumlah.jatuh_tempo} jatuh tempo</Badge>}
            {r.jumlah.tindak_lanjut > 0 && <Badge tone="danger">{r.jumlah.tindak_lanjut} perlu tindak lanjut</Badge>}
          </div>
        }
      />
      <div className="mb-3 flex flex-wrap gap-1.5 text-sm">
        <Badge tone="neutral">BB lahir {r.berat_lahir_gram !== null ? `${angka(r.berat_lahir_gram)} g` : "—"}</Badge>
        <Badge tone="neutral">UK {r.usia_gestasi_minggu !== null ? `${r.usia_gestasi_minggu} mg${d.lahir.sumber_gestasi === "BALLARD" ? " (Ballard)" : ""}` : "—"}</Badge>
        {r.berat_lahir_gram !== null && r.berat_lahir_gram < 2500 && <Badge tone="warning">BBLR</Badge>}
        {r.usia_gestasi_minggu !== null && r.usia_gestasi_minggu < 37 && <Badge tone="warning">Prematur</Badge>}
        {r.rop.layak && <Badge tone="accent">Layak skrining ROP</Badge>}
        {r.klaim.bpjs && <Badge tone={r.klaim.bukti_shk_lengkap ? "success" : "danger"}>{r.klaim.bukti_shk_lengkap ? "Bukti SHK BPJS ada" : "Bukti SHK BPJS belum lengkap"}</Badge>}
      </div>
      {r.peringatan.length > 0 && (
        <Alert tone="warning" className="mb-3">
          <ul className="list-disc pl-4">{r.peringatan.map((p) => <li key={p}>{p}</li>)}</ul>
        </Alert>
      )}
      {r.klaim.bpjs && !r.klaim.bukti_shk_lengkap && <Alert tone="danger" className="mb-3" title="Klaim paket persalinan BPJS">{r.klaim.pesan} ({r.klaim.dasar}).</Alert>}
      {r.rop.layak && r.rop.jendela && <p className="mb-3 text-xs text-muted">ROP: {r.rop.alasan.join("; ")} — {r.rop.jendela.keterangan} (Pedoman Nasional ROP; penanda kelayakan saja).</p>}
      <div className="grid gap-3 lg:grid-cols-3">
        {daftar("Esensial 0–6 jam", r.esensial)}
        {daftar("Skrining (KMK 84/2026)", r.skrining)}
        {daftar("Kunjungan neonatal", r.kn)}
      </div>
    </Card>
  );
}

// =============================================================================
// ESENSIAL
// =============================================================================
type EsForm = {
  berat_lahir_gram: NA;
  usia_gestasi_minggu: NA;
  imd_status: YaTidak | "";
  imd_mulai: string;
  imd_durasi_menit: NA;
  imd_alasan_tidak: string;
  vitk_status: YaTidak | "";
  vitk_waktu: string;
  vitk_dosis_mg: NA;
  vitk_rute: "IM" | "ORAL" | "";
  vitk_petugas_id: number | null;
  vitk_alasan_tidak: string;
  mata_status: YaTidak | "";
  mata_waktu: string;
  mata_obat: string;
  mata_petugas_id: number | null;
  mata_alasan_tidak: string;
  hb0_status: YaTidak | "";
  hb0_waktu: string;
  hb0_alasan_tidak: string;
  catatan: string;
};

function EsensialCard({ d, pid, kid, bolehTulis }: PanelProps) {
  const [buka, setBuka] = useState(false);
  const e = d.esensial;
  const baris = (ikon: ReactNode, label: string, status: YaTidak | null | undefined, rinci: string | null, alasan: string | null | undefined) => (
    <li className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-border p-3 text-sm">
      <span className="flex min-w-0 items-start gap-2">
        <span className="mt-0.5 text-subtle [&>svg]:size-4">{ikon}</span>
        <span>
          <span className="font-semibold">{label}</span>
          {status === "YA" && rinci && <span className="block text-xs text-muted">{rinci}</span>}
          {status === "TIDAK" && <span className="block text-xs text-muted">Alasan: {alasan ?? "-"}</span>}
        </span>
      </span>
      <Badge tone={status === "YA" ? "success" : status === "TIDAK" ? "neutral" : "warning"}>{status === "YA" ? "Diberikan" : status === "TIDAK" ? "Tidak dilakukan" : "Belum dicatat"}</Badge>
    </li>
  );
  const hb0Status: YaTidak | null = d.hb0 ? "YA" : (e?.hb0_status ?? null);
  return (
    <Card>
      <CardHeader
        icon={<Syringe />}
        title="Pelayanan esensial bayi baru lahir"
        description="IMD, injeksi vitamin K1, salep/tetes mata antibiotik & imunisasi HB0 (PMK 25/2014 & 53/2014). HB0 dicatat di modul Imunisasi agar terkirim ke SATUSEHAT/ASIK."
        actions={bolehTulis && <Button size="sm" icon={<Pencil />} onClick={() => setBuka(true)}>Catat / ubah</Button>}
      />
      <ul className="grid gap-2 md:grid-cols-2">
        {baris(<HeartPulse />, "Inisiasi menyusu dini (IMD)", e?.imd_status, e?.imd_mulai ? `Mulai ${tanggalJam(e.imd_mulai)}${e.imd_durasi_menit != null ? ` · ${e.imd_durasi_menit} menit` : ""}` : null, e?.imd_alasan_tidak)}
        {baris(<Syringe />, "Vitamin K1", e?.vitk_status, e?.vitk_waktu ? `${tanggalJam(e.vitk_waktu)} · ${Number(e.vitk_dosis_mg)} mg ${e.vitk_rute ?? ""}${e.vitk_petugas_nama ? ` · ${e.vitk_petugas_nama}` : ""}` : null, e?.vitk_alasan_tidak)}
        {baris(<Droplets />, "Salep/tetes mata antibiotik", e?.mata_status, e?.mata_waktu ? `${tanggalJam(e.mata_waktu)}${e.mata_obat ? ` · ${e.mata_obat}` : ""}${e.mata_petugas_nama ? ` · ${e.mata_petugas_nama}` : ""}` : null, e?.mata_alasan_tidak)}
        {baris(<Syringe />, "Imunisasi Hepatitis B0", hb0Status, d.hb0 ? `${tanggalJam(d.hb0.waktu)} · batch ${d.hb0.no_batch} (modul Imunisasi)` : e?.hb0_waktu ? `${tanggalJam(e.hb0_waktu)} (dicatat manual)` : null, e?.hb0_alasan_tidak)}
      </ul>
      {!d.hb0 && (
        <p className="mt-2 text-xs text-muted">
          HB0 yang diberikan di RS dicatat di{" "}
          <Link href="/imunisasi" className="inline-flex items-center gap-0.5 text-primary-700 hover:underline dark:text-primary-300">
            Imunisasi <ExternalLink className="size-3" />
          </Link>{" "}
          — otomatis terbaca di sini.
        </p>
      )}
      {e?.catatan && <p className="mt-2 text-xs text-muted">Catatan: {e.catatan}</p>}
      {buka && <EsensialForm d={d} pid={pid} kid={kid} onClose={() => setBuka(false)} />}
    </Card>
  );
}

function YaTidakPilih({ name, value, onChange }: { name: string; value: YaTidak | ""; onChange: (v: YaTidak | "") => void }) {
  return (
    <div className="flex flex-wrap gap-3">
      <Radio name={name} checked={value === ""} onChange={() => onChange("")} label="Belum dicatat" />
      <Radio name={name} checked={value === "YA"} onChange={() => onChange("YA")} label="Ya / diberikan" />
      <Radio name={name} checked={value === "TIDAK"} onChange={() => onChange("TIDAK")} label="Tidak dilakukan" />
    </div>
  );
}

function EsensialForm({ d, pid, kid, onClose }: { d: DetailBayi; pid: number; kid: number; onClose: () => void }) {
  const e = d.esensial;
  const [f, setF] = useState<EsForm>(() => ({
    berat_lahir_gram: nA(e?.berat_lahir_gram),
    usia_gestasi_minggu: nA(e?.usia_gestasi_minggu),
    imd_status: e?.imd_status ?? (d.kelahiran && Number(d.kelahiran.imd) ? "YA" : ""),
    imd_mulai: keInputWaktu(e?.imd_mulai ?? (d.kelahiran && Number(d.kelahiran.imd) ? d.kelahiran.waktu_lahir : null)),
    imd_durasi_menit: nA(e?.imd_durasi_menit),
    imd_alasan_tidak: e?.imd_alasan_tidak ?? "",
    vitk_status: e?.vitk_status ?? "",
    vitk_waktu: keInputWaktu(e?.vitk_waktu),
    vitk_dosis_mg: e?.vitk_dosis_mg != null ? Number(e.vitk_dosis_mg) : 1,
    vitk_rute: e?.vitk_rute ?? "IM",
    vitk_petugas_id: e?.vitk_petugas_id ?? null,
    vitk_alasan_tidak: e?.vitk_alasan_tidak ?? "",
    mata_status: e?.mata_status ?? "",
    mata_waktu: keInputWaktu(e?.mata_waktu),
    mata_obat: e?.mata_obat ?? "",
    mata_petugas_id: e?.mata_petugas_id ?? null,
    mata_alasan_tidak: e?.mata_alasan_tidak ?? "",
    hb0_status: d.hb0 ? "YA" : (e?.hb0_status ?? ""),
    hb0_waktu: keInputWaktu(e?.hb0_waktu),
    hb0_alasan_tidak: e?.hb0_alasan_tidak ?? "",
    catatan: e?.catatan ?? "",
  }));
  const [err, setErr] = useState<Record<string, string>>({});
  const set = <K extends keyof EsForm>(k: K, v: EsForm[K]) => setF((x) => ({ ...x, [k]: v }));
  const simpan = useBblMutation(pid, (body: unknown) => api.put(`/kia-neonatal/bayi/${pid}/esensial`, body));
  const submit = () =>
    simpan
      .mutateAsync({
        kunjungan_id: kid,
        berat_lahir_gram: d.lahir.lahir_di_rs ? null : kirimA(f.berat_lahir_gram),
        usia_gestasi_minggu: d.lahir.lahir_di_rs ? null : kirimA(f.usia_gestasi_minggu),
        imd_status: f.imd_status || null,
        imd_mulai: dariInputWaktu(f.imd_mulai),
        imd_durasi_menit: kirimA(f.imd_durasi_menit),
        imd_alasan_tidak: f.imd_alasan_tidak,
        vitk_status: f.vitk_status || null,
        vitk_waktu: dariInputWaktu(f.vitk_waktu),
        vitk_dosis_mg: kirimA(f.vitk_dosis_mg),
        vitk_rute: f.vitk_rute || null,
        vitk_petugas_id: f.vitk_petugas_id,
        vitk_alasan_tidak: f.vitk_alasan_tidak,
        mata_status: f.mata_status || null,
        mata_waktu: dariInputWaktu(f.mata_waktu),
        mata_obat: f.mata_obat,
        mata_petugas_id: f.mata_petugas_id,
        mata_alasan_tidak: f.mata_alasan_tidak,
        hb0_status: f.hb0_status || null,
        hb0_imunisasi_id: d.hb0?.id ?? null,
        hb0_waktu: d.hb0 ? null : dariInputWaktu(f.hb0_waktu),
        hb0_alasan_tidak: f.hb0_alasan_tidak,
        catatan: f.catatan,
      })
      .then(() => {
        toast.success("Pelayanan esensial tersimpan");
        onClose();
      })
      .catch((x) => toastGagal(x, { setFields: setErr }));
  const umurPada = (v: string) => {
    const j = umurJam(d.lahir.waktu_lahir, dariInputWaktu(v));
    return j === null ? undefined : `Umur ${teksUmur(j)}`;
  };
  return (
    <Modal
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title="Pelayanan esensial bayi baru lahir"
      description={`Lahir ${tanggalJam(d.lahir.waktu_lahir)}. Vitamin K1 & salep mata ≤ 6 jam, HB0 < 24 jam.`}
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={simpan.isPending}>Simpan</Button>
        </>
      }
    >
      <div className="space-y-4">
        {!d.lahir.lahir_di_rs && (
          <FormSection title="Data lahir (bayi tidak lahir di RS ini)">
            <FormGrid>
              <Field label="Berat lahir" error={err.berat_lahir_gram}>
                <AngkaInput bulat value={f.berat_lahir_gram} onChange={(v) => set("berat_lahir_gram", v)} trailing="gram" />
              </Field>
              <Field label="Usia gestasi" error={err.usia_gestasi_minggu}>
                <AngkaInput bulat value={f.usia_gestasi_minggu} onChange={(v) => set("usia_gestasi_minggu", v)} trailing="minggu" />
              </Field>
            </FormGrid>
          </FormSection>
        )}
        <FormSection title="Inisiasi menyusu dini (IMD)">
          <YaTidakPilih name="imd" value={f.imd_status} onChange={(v) => set("imd_status", v)} />
          {f.imd_status === "YA" && (
            <FormGrid>
              <Field label="Mulai" required error={err.imd_mulai} hint={umurPada(f.imd_mulai)}>
                <Input type="datetime-local" value={f.imd_mulai} onChange={(x) => set("imd_mulai", x.target.value)} />
              </Field>
              <Field label="Durasi" error={err.imd_durasi_menit} hint={f.imd_durasi_menit !== "" && f.imd_durasi_menit < 60 ? "IMD dianjurkan minimal 1 jam" : undefined}>
                <AngkaInput bulat value={f.imd_durasi_menit} onChange={(v) => set("imd_durasi_menit", v)} trailing="menit" />
              </Field>
            </FormGrid>
          )}
          {f.imd_status === "TIDAK" && (
            <Field label="Alasan" required error={err.imd_alasan_tidak}>
              <Input value={f.imd_alasan_tidak} onChange={(x) => set("imd_alasan_tidak", x.target.value)} maxLength={255} placeholder="mis. bayi asfiksia, ibu tidak sadar" />
            </Field>
          )}
        </FormSection>
        <FormSection title="Vitamin K1 (fitomenadion)">
          <YaTidakPilih name="vitk" value={f.vitk_status} onChange={(v) => set("vitk_status", v)} />
          {f.vitk_status === "YA" && (
            <FormGrid cols={2}>
              <Field label="Waktu pemberian" required error={err.vitk_waktu} hint={umurPada(f.vitk_waktu)}>
                <Input type="datetime-local" value={f.vitk_waktu} onChange={(x) => set("vitk_waktu", x.target.value)} />
              </Field>
              <Field label="Dosis" required error={err.vitk_dosis_mg} hint="Lazim 1 mg IM paha kiri">
                <AngkaInput value={f.vitk_dosis_mg} onChange={(v) => set("vitk_dosis_mg", v)} trailing="mg" />
              </Field>
              <Field label="Rute" required error={err.vitk_rute}>
                <Select value={f.vitk_rute} onChange={(x) => set("vitk_rute", x.target.value as EsForm["vitk_rute"])} options={[{ value: "IM", label: "Intramuskular" }, { value: "ORAL", label: "Oral" }]} />
              </Field>
              <Field label="Petugas" error={err.vitk_petugas_id} hint="Kosong = akun Anda">
                <Combobox<number> endpoint="/master/nakes/options" params={{ profesi: PROFESI_PETUGAS }} value={f.vitk_petugas_id} initialLabel={e?.vitk_petugas_nama ?? undefined} onChange={(v) => set("vitk_petugas_id", v)} placeholder="Pilih petugas" />
              </Field>
            </FormGrid>
          )}
          {f.vitk_status === "TIDAK" && (
            <Field label="Alasan" required error={err.vitk_alasan_tidak}>
              <Input value={f.vitk_alasan_tidak} onChange={(x) => set("vitk_alasan_tidak", x.target.value)} maxLength={255} />
            </Field>
          )}
        </FormSection>
        <FormSection title="Salep / tetes mata antibiotik">
          <YaTidakPilih name="mata" value={f.mata_status} onChange={(v) => set("mata_status", v)} />
          {f.mata_status === "YA" && (
            <FormGrid cols={3}>
              <Field label="Waktu" required error={err.mata_waktu} hint={umurPada(f.mata_waktu)}>
                <Input type="datetime-local" value={f.mata_waktu} onChange={(x) => set("mata_waktu", x.target.value)} />
              </Field>
              <Field label="Obat" error={err.mata_obat}>
                <Input value={f.mata_obat} onChange={(x) => set("mata_obat", x.target.value)} maxLength={60} placeholder="mis. Kloramfenikol 1%" list="opsi-salep-mata" />
                <datalist id="opsi-salep-mata">
                  {["Kloramfenikol 1%", "Tetrasiklin 1%", "Eritromisin 0,5%", "Gentamisin 0,3%"].map((x) => <option key={x} value={x} />)}
                </datalist>
              </Field>
              <Field label="Petugas" error={err.mata_petugas_id} hint="Kosong = akun Anda">
                <Combobox<number> endpoint="/master/nakes/options" params={{ profesi: PROFESI_PETUGAS }} value={f.mata_petugas_id} initialLabel={e?.mata_petugas_nama ?? undefined} onChange={(v) => set("mata_petugas_id", v)} placeholder="Pilih petugas" />
              </Field>
            </FormGrid>
          )}
          {f.mata_status === "TIDAK" && (
            <Field label="Alasan" required error={err.mata_alasan_tidak}>
              <Input value={f.mata_alasan_tidak} onChange={(x) => set("mata_alasan_tidak", x.target.value)} maxLength={255} />
            </Field>
          )}
        </FormSection>
        <FormSection title="Imunisasi Hepatitis B0">
          {d.hb0 ? (
            <Alert tone="success">Tercatat di modul Imunisasi: {tanggalJam(d.hb0.waktu)} · batch {d.hb0.no_batch}.</Alert>
          ) : (
            <>
              <YaTidakPilih name="hb0" value={f.hb0_status} onChange={(v) => set("hb0_status", v)} />
              {f.hb0_status === "YA" && (
                <Field label="Waktu pemberian (di luar RS / belum tercatat di Imunisasi)" required error={err.hb0_waktu} hint="Pemberian di RS sebaiknya dicatat di menu Imunisasi (batch vaksin & lapor SATUSEHAT).">
                  <Input type="datetime-local" value={f.hb0_waktu} onChange={(x) => set("hb0_waktu", x.target.value)} />
                </Field>
              )}
              {f.hb0_status === "TIDAK" && (
                <Field label="Alasan" required error={err.hb0_alasan_tidak}>
                  <Input value={f.hb0_alasan_tidak} onChange={(x) => set("hb0_alasan_tidak", x.target.value)} maxLength={255} />
                </Field>
              )}
            </>
          )}
        </FormSection>
        <Field label="Catatan" error={err.catatan}>
          <Textarea rows={2} value={f.catatan} onChange={(x) => set("catatan", x.target.value)} maxLength={500} />
        </Field>
      </div>
    </Modal>
  );
}

// =============================================================================
// SKRINING
// =============================================================================
type SkrMode = { row: Skrining | null; jenis: JenisSkrining[] };

function SkriningCard({ d, def, pid, kid, bolehTulis }: PanelProps) {
  const confirm = useConfirm();
  const [form, setForm] = useState<SkrMode | null>(null);
  const hapus = useBblMutation(pid, (id: number) => api.delete(`/kia-neonatal/skrining/${id}?kunjungan_id=${kid}`));
  const label = (s: Skrining) => (s.jenis === "LAINNYA" ? `Lainnya: ${s.jenis_lain ?? ""}` : (def.jenis_skrining.find((j) => j.value === s.jenis)?.label ?? s.jenis));
  const statusLabel = (s: StatusSkrining) => def.status_skrining.find((x) => x.value === s)?.label ?? s;
  const ringkasNilai = (s: Skrining) =>
    [
      s.jenis === "PJB" && s.spo2_tangan != null && `Tangan ${Number(s.spo2_tangan)}% · kaki ${Number(s.spo2_kaki)}% · selisih ${Number(s.spo2_selisih)}%`,
      s.jenis === "IKTERUS" && s.kramer_zona != null && `Kramer zona ${s.kramer_zona}`,
      s.bilirubin_mg_dl != null && `Bilirubin ${Number(s.bilirubin_mg_dl)} mg/dL (${s.bilirubin_metode ?? "-"})`,
      s.nilai != null && `${Number(s.nilai)} ${s.satuan ?? ""}`,
    ]
      .filter(Boolean)
      .join(" · ");
  return (
    <Card>
      <CardHeader
        icon={<ClipboardCheck />}
        title="Skrining bayi baru lahir"
        description="Umur 2 hari (> 24 jam, sebelum pulang): SHK, G6PD, CAH (satu sampel darah kering), PJB kritis, ikterus (KMK HK.01.07/MENKES/84/2026). Prematur/BBLR: SHK ulang umur 2 minggu."
        actions={
          bolehTulis && (
            <div className="flex flex-wrap gap-1">
              <Button size="sm" icon={<Droplets />} onClick={() => setForm({ row: null, jenis: DBS })}>Sampel darah kering</Button>
              <Button size="sm" variant="outline" icon={<HeartPulse />} onClick={() => setForm({ row: null, jenis: ["PJB"] })}>PJB</Button>
              <Button size="sm" variant="outline" icon={<Sun />} onClick={() => setForm({ row: null, jenis: ["IKTERUS"] })}>Ikterus</Button>
              <Button size="sm" variant="ghost" icon={<Plus />} onClick={() => setForm({ row: null, jenis: [] })}>Lainnya</Button>
            </div>
          )
        }
      />
      {d.skrining.length ? (
        <ul className="space-y-2">
          {d.skrining.map((s) => (
            <li key={s.id} className="rounded-xl border border-border p-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold">
                    {label(s)}
                    {s.percobaan_ke > 1 && <span className="font-normal text-muted"> · ke-{s.percobaan_ke}</span>}
                  </p>
                  <p className="text-xs text-muted">
                    {[
                      s.waktu_pengambilan && `Diambil ${tanggalJam(s.waktu_pengambilan)}${s.umur_jam != null ? ` (umur ${teksUmur(s.umur_jam)})` : ""}`,
                      s.status === "DIJADWALKAN" && s.waktu_jadwal && `Jadwal ${tanggalJam(s.waktu_jadwal)}`,
                      s.no_spesimen && `Spesimen ${s.no_spesimen}`,
                      s.lab_tujuan && `Lab ${s.lab_tujuan}`,
                      s.waktu_kirim && `Kirim ${tanggalJam(s.waktu_kirim)}`,
                      s.waktu_hasil && `Hasil ${tanggalJam(s.waktu_hasil)}`,
                      s.petugas_nama,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {ringkasNilai(s) && <p className="text-xs">{ringkasNilai(s)}</p>}
                  {s.alasan_tunda && <p className="text-xs text-muted">Alasan: {s.alasan_tunda}</p>}
                  {s.tindak_lanjut && <p className="text-xs">Tindak lanjut: {s.tindak_lanjut}</p>}
                  <div className="flex flex-wrap gap-1">
                    <Badge tone={s.status === "HASIL_ADA" ? "success" : s.status === "DITUNDA" ? "accent" : s.status === "TIDAK_DILAKUKAN" ? "neutral" : "info"}>{statusLabel(s.status)}</Badge>
                    {s.hasil && <Badge tone={HASIL_TONE[s.hasil]}>{HASIL_LABEL[s.hasil]}</Badge>}
                  </div>
                </div>
                {bolehTulis && (
                  <div className="flex shrink-0 gap-1">
                    <Button size="xs" variant="ghost" icon={<Pencil />} aria-label={`Ubah ${label(s)}`} onClick={() => setForm({ row: s, jenis: [s.jenis] })} />
                    <Button
                      size="xs"
                      variant="danger-ghost"
                      icon={<Trash2 />}
                      aria-label={`Hapus ${label(s)}`}
                      onClick={async () => {
                        if (!(await confirm({ title: `Hapus catatan ${label(s)}?`, tone: "danger", confirmText: "Hapus" }))) return;
                        await hapus.mutateAsync(s.id).then(() => toast.success("Catatan skrining dihapus")).catch((x) => toastGagal(x));
                      }}
                    />
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="Belum ada catatan skrining" description="Ambil sampel darah kering (SHK, G6PD, CAH) dan lakukan oksimetri PJB setelah umur 24 jam, sebelum bayi pulang." />
      )}
      {form && <SkriningForm d={d} def={def} pid={pid} kid={kid} mode={form} onClose={() => setForm(null)} />}
    </Card>
  );
}

type SkrForm = {
  jenis: JenisSkrining[];
  jenis_lain: string;
  status: StatusSkrining;
  waktu_jadwal: string;
  waktu_pengambilan: string;
  alasan_tunda: string;
  lab_tujuan: string;
  no_spesimen: string;
  waktu_kirim: string;
  waktu_hasil: string;
  hasil: HasilSkrining | "";
  nilai: NA;
  satuan: string;
  spo2_tangan: NA;
  spo2_kaki: NA;
  kramer_zona: number | null;
  bilirubin_mg_dl: NA;
  bilirubin_metode: "TSB" | "TCB" | "";
  tindak_lanjut: string;
  petugas_id: number | null;
  catatan: string;
};
const ALASAN_TUNDA = ["Dirawat di NICU / sakit berat", "Menerima transfusi darah", "Bayi pulang sebelum 24 jam", "Orang tua menolak", "Bayi meninggal"];

function SkriningForm({ d, def, pid, kid, mode, onClose }: { d: DetailBayi; def: DefinisiBbl; pid: number; kid: number; mode: SkrMode; onClose: () => void }) {
  const r = mode.row;
  const baru = !r;
  const [f, setF] = useState<SkrForm>(() => ({
    jenis: mode.jenis,
    jenis_lain: r?.jenis_lain ?? "",
    status: r?.status ?? (mode.jenis[0] === "PJB" || mode.jenis[0] === "IKTERUS" ? "HASIL_ADA" : "SAMPEL_DIAMBIL"),
    waktu_jadwal: keInputWaktu(r?.waktu_jadwal),
    waktu_pengambilan: r ? keInputWaktu(r.waktu_pengambilan) : sekarangInput(),
    alasan_tunda: r?.alasan_tunda ?? "",
    lab_tujuan: r?.lab_tujuan ?? (d.skrining.find((s) => s.lab_tujuan)?.lab_tujuan ?? ""),
    no_spesimen: r?.no_spesimen ?? "",
    waktu_kirim: keInputWaktu(r?.waktu_kirim),
    waktu_hasil: keInputWaktu(r?.waktu_hasil),
    hasil: r?.hasil ?? "",
    nilai: nA(r?.nilai),
    satuan: r?.satuan ?? "",
    spo2_tangan: nA(r?.spo2_tangan),
    spo2_kaki: nA(r?.spo2_kaki),
    kramer_zona: r?.kramer_zona ?? null,
    bilirubin_mg_dl: nA(r?.bilirubin_mg_dl),
    bilirubin_metode: r?.bilirubin_metode ?? "",
    tindak_lanjut: r?.tindak_lanjut ?? "",
    petugas_id: r?.petugas_id ?? null,
    catatan: r?.catatan ?? "",
  }));
  const [err, setErr] = useState<Record<string, string>>({});
  const set = <K extends keyof SkrForm>(k: K, v: SkrForm[K]) => setF((x) => ({ ...x, [k]: v }));
  const simpan = useBblMutation(pid, (body: Record<string, unknown>) => (r ? api.put(`/kia-neonatal/skrining/${r.id}`, body) : api.post(`/kia-neonatal/bayi/${pid}/skrining`, body)));
  const j0 = f.jenis[0];
  const isDbs = f.jenis.length > 0 && f.jenis.every((j) => DBS.includes(j));
  const isPjb = j0 === "PJB";
  const isIkterus = j0 === "IKTERUS";
  const terlaksana = TERLAKSANA.includes(f.status);
  const umur = terlaksana ? umurJam(d.lahir.waktu_lahir, dariInputWaktu(f.waktu_pengambilan)) : null;
  const percobaan = r?.percobaan_ke ?? d.skrining.filter((s) => s.jenis === j0 && TERLAKSANA.includes(s.status)).length + 1;
  const pjb = isPjb ? evaluasiPjb(f.spo2_tangan, f.spo2_kaki, percobaan) : null;
  const kramer = isIkterus ? perkiraanKramer(f.kramer_zona, umur) : null;
  const satuanBawaan = def.jenis_skrining.find((j) => j.value === j0)?.satuan ?? "";

  const submit = () => {
    if (!f.jenis.length) return setErr({ jenis: "Pilih jenis skrining" });
    const body: Record<string, unknown> = {
      kunjungan_id: kid,
      jenis_lain: f.jenis_lain,
      status: f.status,
      waktu_jadwal: f.status === "DIJADWALKAN" ? dariInputWaktu(f.waktu_jadwal) : null,
      waktu_pengambilan: terlaksana ? dariInputWaktu(f.waktu_pengambilan) : null,
      alasan_tunda: ["DITUNDA", "TIDAK_DILAKUKAN"].includes(f.status) ? f.alasan_tunda : null,
      lab_tujuan: f.lab_tujuan,
      no_spesimen: f.no_spesimen,
      waktu_kirim: ["DIKIRIM", "HASIL_ADA"].includes(f.status) ? dariInputWaktu(f.waktu_kirim) : null,
      waktu_hasil: f.status === "HASIL_ADA" ? dariInputWaktu(f.waktu_hasil) : null,
      hasil: f.status === "HASIL_ADA" ? f.hasil || null : null,
      nilai: kirimA(f.nilai),
      satuan: f.satuan || (f.nilai !== "" ? satuanBawaan : ""),
      spo2_tangan: isPjb ? kirimA(f.spo2_tangan) : null,
      spo2_kaki: isPjb ? kirimA(f.spo2_kaki) : null,
      kramer_zona: isIkterus ? f.kramer_zona : null,
      bilirubin_mg_dl: isIkterus ? kirimA(f.bilirubin_mg_dl) : null,
      bilirubin_metode: isIkterus ? f.bilirubin_metode || null : null,
      tindak_lanjut: f.tindak_lanjut,
      petugas_id: f.petugas_id,
      catatan: f.catatan,
    };
    if (baru) body.jenis = f.jenis;
    return simpan
      .mutateAsync(body)
      .then(() => {
        toast.success("Skrining tersimpan");
        onClose();
      })
      .catch((x) => toastGagal(x, { setFields: setErr }));
  };

  const judul = baru ? (isDbs ? "Sampel darah kering (kertas saring)" : isPjb ? `Skrining PJB kritis — pemeriksaan ke-${percobaan}` : isIkterus ? "Penilaian ikterus" : "Skrining lain") : `Ubah skrining ${j0}`;
  return (
    <Modal
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={judul}
      description={`Lahir ${tanggalJam(d.lahir.waktu_lahir)}. Jendela skrining: umur 24–72 jam (ideal 48–72 jam); ditunda (NICU) paling lambat umur 14 hari.`}
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={simpan.isPending}>Simpan</Button>
        </>
      }
    >
      <div className="space-y-4">
        {baru && isDbs && (
          <Field label="Pemeriksaan dari sampel ini" error={err.jenis}>
            <div className="flex flex-wrap gap-3">
              {DBS.map((j) => (
                <Checkbox key={j} checked={f.jenis.includes(j)} onChange={(x) => set("jenis", x.target.checked ? [...f.jenis, j] : f.jenis.filter((y) => y !== j))} label={def.jenis_skrining.find((x) => x.value === j)?.label ?? j} />
              ))}
            </div>
          </Field>
        )}
        {baru && !isDbs && !isPjb && !isIkterus && (
          <FormGrid>
            <Field label="Jenis skrining" required error={err.jenis}>
              <Select value={j0 ?? ""} placeholder="Pilih jenis" onChange={(x) => set("jenis", x.target.value ? [x.target.value as JenisSkrining] : [])} options={def.jenis_skrining.map((j) => ({ value: j.value, label: j.label }))} />
            </Field>
            {j0 === "LAINNYA" && (
              <Field label="Nama pemeriksaan" required error={err.jenis_lain}>
                <Input value={f.jenis_lain} onChange={(x) => set("jenis_lain", x.target.value)} maxLength={100} />
              </Field>
            )}
          </FormGrid>
        )}
        <FormGrid>
          <Field label="Status" required error={err.status}>
            <Select value={f.status} onChange={(x) => set("status", x.target.value as StatusSkrining)} options={def.status_skrining} />
          </Field>
          {f.status === "DIJADWALKAN" && (
            <Field label="Waktu jadwal" required error={err.waktu_jadwal}>
              <Input type="datetime-local" value={f.waktu_jadwal} onChange={(x) => set("waktu_jadwal", x.target.value)} />
            </Field>
          )}
          {terlaksana && (
            <Field
              label={isDbs ? "Waktu pengambilan sampel" : "Waktu pemeriksaan"}
              required
              error={err.waktu_pengambilan}
              hint={umur !== null ? `Umur ${teksUmur(umur)}${umur < 24 && (isDbs || isPjb) ? " — kurang dari 24 jam!" : umur > 72 ? " — lewat 72 jam" : ""}` : undefined}
            >
              <Input type="datetime-local" value={f.waktu_pengambilan} onChange={(x) => set("waktu_pengambilan", x.target.value)} />
            </Field>
          )}
        </FormGrid>
        {["DITUNDA", "TIDAK_DILAKUKAN"].includes(f.status) && (
          <Field label="Alasan" required error={err.alasan_tunda}>
            <Input value={f.alasan_tunda} onChange={(x) => set("alasan_tunda", x.target.value)} maxLength={255} list="opsi-alasan-tunda" />
            <datalist id="opsi-alasan-tunda">{ALASAN_TUNDA.map((a) => <option key={a} value={a} />)}</datalist>
          </Field>
        )}
        {isDbs && terlaksana && (
          <FormSection title="Spesimen & pengiriman" description="Kertas saring dikirim ke laboratorium jejaring; nomor kertas saring menjadi bukti pengambilan sampel (klaim BPJS).">
            <FormGrid cols={3}>
              <Field label="No. kertas saring / spesimen" required={f.status !== "SAMPEL_DIAMBIL"} error={err.no_spesimen}>
                <Input value={f.no_spesimen} onChange={(x) => set("no_spesimen", x.target.value)} maxLength={40} />
              </Field>
              <Field label="Laboratorium tujuan" required={f.status !== "SAMPEL_DIAMBIL"} error={err.lab_tujuan}>
                <Input value={f.lab_tujuan} onChange={(x) => set("lab_tujuan", x.target.value)} maxLength={150} />
              </Field>
              {f.status !== "SAMPEL_DIAMBIL" && (
                <Field label="Waktu kirim" required error={err.waktu_kirim}>
                  <Input type="datetime-local" value={f.waktu_kirim} onChange={(x) => set("waktu_kirim", x.target.value)} />
                </Field>
              )}
            </FormGrid>
          </FormSection>
        )}
        {isPjb && terlaksana && (
          <FormSection title="Kalkulator oksimetri PJB kritis" description="Ukur SpO₂ tangan kanan (preduktal) dan salah satu kaki (postduktal) saat bayi tenang & hangat.">
            <FormGrid>
              <Field label="SpO₂ tangan kanan" required error={err.spo2_tangan}>
                <AngkaInput value={f.spo2_tangan} onChange={(v) => set("spo2_tangan", v)} trailing="%" />
              </Field>
              <Field label="SpO₂ kaki" required error={err.spo2_kaki}>
                <AngkaInput value={f.spo2_kaki} onChange={(v) => set("spo2_kaki", v)} trailing="%" />
              </Field>
            </FormGrid>
            {pjb ? (
              <Alert tone={pjb.hasil === "LULUS" ? "success" : pjb.hasil === "ULANG" ? "warning" : "danger"} title={`${pjb.hasil === "LULUS" ? "LULUS" : pjb.hasil === "ULANG" ? "ULANG" : "GAGAL"} · selisih ${angka(pjb.selisih, 1)}%`}>
                {pjb.pesan}. Hasil skrining diisi otomatis sesuai algoritma (maksimal {PJB_MAKS_PERCOBAAN} pemeriksaan).
              </Alert>
            ) : (
              <p className="text-xs text-muted">Lulus bila ≥ 95% di salah satu lokasi dan selisih ≤ 3%; gagal bila &lt; 90%; selain itu ulang (maks. {PJB_MAKS_PERCOBAAN}×).</p>
            )}
          </FormSection>
        )}
        {isIkterus && terlaksana && (
          <FormSection title="Bantuan zona Kramer" description="Nilai di bawah cahaya alami; tekan kulit hingga pucat. Perkiraan kasar — konfirmasi dengan bilirubin serum/transkutan.">
            <div className="grid gap-1.5">
              <Radio name="kramer" checked={f.kramer_zona === 0} onChange={() => set("kramer_zona", 0)} label="0 — Tidak kuning" />
              {ZONA_KRAMER.map((z) => (
                <Radio key={z.zona} name="kramer" checked={f.kramer_zona === z.zona} onChange={() => set("kramer_zona", z.zona)} label={`${z.zona} — ${z.area} (± ${z.rentang} mg/dL)`} />
              ))}
            </div>
            {kramer && <Alert tone={kramer.klasifikasi === "BERAT" || kramer.klasifikasi === "BERKEPANJANGAN" ? "danger" : kramer.klasifikasi === "PERIKSA" ? "warning" : "success"}>{kramer.pesan}{kramer.perkiraan !== null ? ` · perkiraan ± ${kramer.perkiraan} mg/dL` : ""}</Alert>}
            <FormGrid>
              <Field label="Bilirubin (bila diperiksa)" error={err.bilirubin_mg_dl}>
                <AngkaInput value={f.bilirubin_mg_dl} onChange={(v) => set("bilirubin_mg_dl", v)} trailing="mg/dL" />
              </Field>
              <Field label="Metode" error={err.bilirubin_metode}>
                <Select value={f.bilirubin_metode} placeholder="-" onChange={(x) => set("bilirubin_metode", x.target.value as SkrForm["bilirubin_metode"])} options={[{ value: "TSB", label: "Serum (TSB)" }, { value: "TCB", label: "Transkutan (TcB)" }]} />
              </Field>
            </FormGrid>
          </FormSection>
        )}
        {f.status === "HASIL_ADA" && (
          <FormGrid cols={3}>
            {!isPjb && (
              <Field label="Hasil" required={!isIkterus} error={err.hasil} hint={isIkterus ? "Kosong = otomatis dari zona Kramer" : undefined}>
                <Select value={f.hasil} placeholder="Pilih hasil" onChange={(x) => set("hasil", x.target.value as SkrForm["hasil"])} options={def.hasil_skrining} />
              </Field>
            )}
            {!isPjb && !isIkterus && (
              <Field label={`Nilai${j0 === "SHK" ? " TSH" : ""}`} error={err.nilai}>
                <AngkaInput value={f.nilai} onChange={(v) => set("nilai", v)} trailing={f.satuan || satuanBawaan || undefined} />
              </Field>
            )}
            {isDbs && (
              <Field label="Waktu hasil" error={err.waktu_hasil}>
                <Input type="datetime-local" value={f.waktu_hasil} onChange={(x) => set("waktu_hasil", x.target.value)} />
              </Field>
            )}
          </FormGrid>
        )}
        <FormGrid>
          <Field label="Tindak lanjut" error={err.tindak_lanjut} hint={f.hasil === "TIDAK_NORMAL" || pjb?.hasil === "GAGAL" ? "Wajib diisi untuk hasil tidak normal" : undefined}>
            <Input value={f.tindak_lanjut} onChange={(x) => set("tindak_lanjut", x.target.value)} maxLength={500} placeholder="mis. periksa konfirmasi TSH & FT4, rujuk dokter anak" />
          </Field>
          <Field label="Petugas" error={err.petugas_id} hint="Kosong = akun Anda">
            <Combobox<number> endpoint="/master/nakes/options" params={{ profesi: PROFESI_PETUGAS }} value={f.petugas_id} initialLabel={r?.petugas_nama ?? undefined} onChange={(v) => set("petugas_id", v)} placeholder="Pilih petugas" />
          </Field>
        </FormGrid>
        <Field label="Catatan" error={err.catatan}>
          <Textarea rows={2} value={f.catatan} onChange={(x) => set("catatan", x.target.value)} maxLength={500} />
        </Field>
      </div>
    </Modal>
  );
}

// =============================================================================
// KUNJUNGAN NEONATAL
// =============================================================================
function KnCard({ d, def, pid, kid, bolehTulis }: PanelProps) {
  const confirm = useConfirm();
  const [form, setForm] = useState<{ row: KunjunganNeonatal | null } | null>(null);
  const hapus = useBblMutation(pid, (id: number) => api.delete(`/kia-neonatal/kn/${id}?kunjungan_id=${kid}`));
  const opsiLabel = (list: { value: string; label: string }[], v: string) => list.find((x) => x.value === v)?.label ?? v;
  const r = d.ringkasan!;
  return (
    <Card>
      <CardHeader
        icon={<CalendarClock />}
        title="Kunjungan neonatal (KN1–KN3)"
        description="KN1 6 jam–2 hari, KN2 hari 3–7, KN3 hari 8–28 (Permenkes 21/2021 Pasal 21) — pemeriksaan berbasis MTBM, skrining & KIE."
        actions={bolehTulis && <Button size="sm" icon={<Plus />} onClick={() => setForm({ row: null })}>Catat kunjungan</Button>}
      />
      <ol className="mb-3 grid gap-2 md:grid-cols-3">
        {r.kn.map((k) => (
          <li key={k.kode} className="rounded-xl border border-border p-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">{k.label}</span>
              <StatusBadgeBbl status={k.status} />
            </div>
            <p className="mt-1 text-xs text-muted">{k.status === "SELESAI" && k.waktu ? `Dilakukan ${tanggalJam(k.waktu)}` : `${tanggalJam(k.batas_mulai)} – ${tanggalJam(k.batas_akhir)}`}</p>
          </li>
        ))}
      </ol>
      {d.kn.length ? (
        <ul className="space-y-2">
          {d.kn.map((k) => (
            <li key={k.id} className="rounded-xl border border-border p-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold">
                    KN{k.kn_ke} · {tanggalJam(k.waktu)} <span className="font-normal text-muted">(umur {teksUmur(k.umur_jam)})</span>
                  </p>
                  <p className="text-xs text-muted">
                    {[
                      k.bb_gram != null && `BB ${angka(k.bb_gram)} g`,
                      k.pb_cm != null && `PB ${angka(Number(k.pb_cm), 1)} cm`,
                      k.lk_cm != null && `LK ${angka(Number(k.lk_cm), 1)} cm`,
                      k.suhu_c != null && `Suhu ${angka(Number(k.suhu_c), 1)} °C`,
                      k.nadi != null && `Nadi ${k.nadi}`,
                      k.napas != null && `Napas ${k.napas}`,
                      k.asi_eksklusif && `ASI eksklusif ${k.asi_eksklusif === "YA" ? "ya" : "tidak"}`,
                      k.tali_pusat && `Tali pusat: ${opsiLabel(def.tali_pusat, k.tali_pusat)}`,
                      k.ikterus_zona != null && k.ikterus_zona > 0 && `Kuning zona ${k.ikterus_zona}`,
                      k.petugas_nama,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {k.tanda_bahaya.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {k.tanda_bahaya.map((t) => <Badge key={t} tone="danger">{opsiLabel(def.tanda_bahaya, t)}</Badge>)}
                      {k.tindakan && <Badge tone="warning">{opsiLabel(def.tindakan_kn, k.tindakan)}</Badge>}
                    </div>
                  )}
                  {k.kie.length > 0 && <p className="text-xs text-muted">KIE: {k.kie.map((x) => opsiLabel(def.topik_kie, x)).join(", ")}</p>}
                  {k.catatan && <p className="text-xs text-muted">Catatan: {k.catatan}</p>}
                </div>
                {bolehTulis && (
                  <div className="flex shrink-0 gap-1">
                    <Button size="xs" variant="ghost" icon={<Pencil />} aria-label={`Ubah KN${k.kn_ke}`} onClick={() => setForm({ row: k })} />
                    <Button
                      size="xs"
                      variant="danger-ghost"
                      icon={<Trash2 />}
                      aria-label={`Hapus KN${k.kn_ke}`}
                      onClick={async () => {
                        if (!(await confirm({ title: `Hapus kunjungan KN${k.kn_ke}?`, tone: "danger", confirmText: "Hapus" }))) return;
                        await hapus.mutateAsync(k.id).then(() => toast.success("Kunjungan neonatal dihapus")).catch((x) => toastGagal(x));
                      }}
                    />
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="Belum ada kunjungan neonatal" description="KN1 dapat dicatat sejak umur 6 jam (sebelum bayi pulang)." />
      )}
      {form && <KnForm d={d} def={def} pid={pid} kid={kid} row={form.row} onClose={() => setForm(null)} />}
    </Card>
  );
}

type KnF = {
  waktu: string;
  bb_gram: NA;
  pb_cm: NA;
  lk_cm: NA;
  suhu_c: NA;
  nadi: NA;
  napas: NA;
  tanda_bahaya: string[];
  asi_eksklusif: YaTidak | "";
  tali_pusat: string;
  ikterus_zona: string;
  imunisasi_catatan: string;
  kie: string[];
  tindakan: string;
  catatan: string;
  petugas_id: number | null;
};

function KnForm({ d, def, pid, kid, row, onClose }: { d: DetailBayi; def: DefinisiBbl; pid: number; kid: number; row: KunjunganNeonatal | null; onClose: () => void }) {
  const [f, setF] = useState<KnF>(() => ({
    waktu: row ? keInputWaktu(row.waktu) : sekarangInput(),
    bb_gram: nA(row?.bb_gram),
    pb_cm: nA(row?.pb_cm),
    lk_cm: nA(row?.lk_cm),
    suhu_c: nA(row?.suhu_c),
    nadi: nA(row?.nadi),
    napas: nA(row?.napas),
    tanda_bahaya: row?.tanda_bahaya ?? [],
    asi_eksklusif: row?.asi_eksklusif ?? "",
    tali_pusat: row?.tali_pusat ?? "",
    ikterus_zona: row?.ikterus_zona != null ? String(row.ikterus_zona) : "",
    imunisasi_catatan: row?.imunisasi_catatan ?? (d.hb0 ? `HB0 ${tanggalJam(d.hb0.waktu)}` : ""),
    kie: row?.kie ?? [],
    tindakan: row?.tindakan ?? "",
    catatan: row?.catatan ?? "",
    petugas_id: row?.petugas_id ?? null,
  }));
  const [err, setErr] = useState<Record<string, string>>({});
  const set = <K extends keyof KnF>(k: K, v: KnF[K]) => setF((x) => ({ ...x, [k]: v }));
  const simpan = useBblMutation(pid, (body: unknown) => (row ? api.put(`/kia-neonatal/kn/${row.id}`, body) : api.post(`/kia-neonatal/bayi/${pid}/kn`, body)));
  const jam = umurJam(d.lahir.waktu_lahir, dariInputWaktu(f.waktu));
  const ke = knKe(jam);
  const otomatis = useMemo(() => tandaBahayaOtomatis(f.suhu_c, f.napas), [f.suhu_c, f.napas]);
  const adaBahaya = f.tanda_bahaya.length > 0 || otomatis.length > 0;
  const toggle = (k: "tanda_bahaya" | "kie", v: string, on: boolean) => set(k, on ? [...f[k], v] : f[k].filter((x) => x !== v));
  const submit = () =>
    simpan
      .mutateAsync({
        kunjungan_id: kid,
        waktu: dariInputWaktu(f.waktu),
        bb_gram: kirimA(f.bb_gram),
        pb_cm: kirimA(f.pb_cm),
        lk_cm: kirimA(f.lk_cm),
        suhu_c: kirimA(f.suhu_c),
        nadi: kirimA(f.nadi),
        napas: kirimA(f.napas),
        tanda_bahaya: f.tanda_bahaya,
        asi_eksklusif: f.asi_eksklusif || null,
        tali_pusat: f.tali_pusat || null,
        ikterus_zona: f.ikterus_zona === "" ? null : Number(f.ikterus_zona),
        imunisasi_catatan: f.imunisasi_catatan,
        kie: f.kie,
        tindakan: f.tindakan || null,
        catatan: f.catatan,
        petugas_id: f.petugas_id,
      })
      .then(() => {
        toast.success("Kunjungan neonatal tersimpan");
        onClose();
      })
      .catch((x) => toastGagal(x, { setFields: setErr }));
  return (
    <Modal
      open
      size="xl"
      onOpenChange={(o) => !o && onClose()}
      title={row ? `Ubah kunjungan KN${row.kn_ke}` : "Catat kunjungan neonatal"}
      description={`Lahir ${tanggalJam(d.lahir.waktu_lahir)}. KN ke- ditentukan otomatis dari umur bayi.`}
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={simpan.isPending}>Simpan</Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid>
          <Field label="Waktu kunjungan" required error={err.waktu} hint={jam !== null ? `Umur ${teksUmur(jam)} → ${ke ? `${JENDELA_KN[ke - 1].label} (${JENDELA_KN[ke - 1].rentang})` : "di luar jendela KN (6 jam – 28 hari)"}` : undefined}>
            <Input type="datetime-local" value={f.waktu} onChange={(x) => set("waktu", x.target.value)} />
          </Field>
          <Field label="Petugas" error={err.petugas_id} hint="Kosong = akun Anda">
            <Combobox<number> endpoint="/master/nakes/options" params={{ profesi: PROFESI_PETUGAS }} value={f.petugas_id} initialLabel={row?.petugas_nama ?? undefined} onChange={(v) => set("petugas_id", v)} placeholder="Pilih petugas" />
          </Field>
        </FormGrid>
        <FormSection title="Antropometri & tanda vital">
          <FormGrid cols={3}>
            <Field label="Berat badan" error={err.bb_gram}><AngkaInput bulat value={f.bb_gram} onChange={(v) => set("bb_gram", v)} trailing="gram" leading={<Ruler className="size-4" />} /></Field>
            <Field label="Panjang badan" error={err.pb_cm}><AngkaInput value={f.pb_cm} onChange={(v) => set("pb_cm", v)} trailing="cm" /></Field>
            <Field label="Lingkar kepala" error={err.lk_cm}><AngkaInput value={f.lk_cm} onChange={(v) => set("lk_cm", v)} trailing="cm" /></Field>
            <Field label="Suhu" error={err.suhu_c}><AngkaInput value={f.suhu_c} onChange={(v) => set("suhu_c", v)} trailing="°C" /></Field>
            <Field label="Nadi" error={err.nadi}><AngkaInput bulat value={f.nadi} onChange={(v) => set("nadi", v)} trailing="×/mnt" /></Field>
            <Field label="Napas" error={err.napas}><AngkaInput bulat value={f.napas} onChange={(v) => set("napas", v)} trailing="×/mnt" leading={<Activity className="size-4" />} /></Field>
          </FormGrid>
        </FormSection>
        <FormSection title="Tanda bahaya (MTBM)" description={otomatis.length ? `Otomatis dari TTV: ${otomatis.map((t) => def.tanda_bahaya.find((x) => x.value === t)?.label ?? t).join(", ")}` : undefined}>
          <div className="grid gap-1.5 md:grid-cols-2">
            {def.tanda_bahaya.map((t) => (
              <Checkbox key={t.value} checked={f.tanda_bahaya.includes(t.value) || otomatis.includes(t.value)} disabled={otomatis.includes(t.value)} onChange={(x) => toggle("tanda_bahaya", t.value, x.target.checked)} label={t.label} />
            ))}
          </div>
          <Field label="Tindakan" required={adaBahaya} error={err.tindakan}>
            <Select value={f.tindakan} placeholder="-" onChange={(x) => set("tindakan", x.target.value)} options={def.tindakan_kn} />
          </Field>
          {adaBahaya && <Alert tone="danger">Ada tanda bahaya — lakukan tatalaksana sesuai MTBM atau rujuk.</Alert>}
        </FormSection>
        <FormSection title="Pemeriksaan & KIE">
          <FormGrid cols={3}>
            <Field label="ASI eksklusif" error={err.asi_eksklusif}>
              <Select value={f.asi_eksklusif} placeholder="-" onChange={(x) => set("asi_eksklusif", x.target.value as KnF["asi_eksklusif"])} options={[{ value: "YA", label: "Ya" }, { value: "TIDAK", label: "Tidak" }]} />
            </Field>
            <Field label="Tali pusat" error={err.tali_pusat}>
              <Select value={f.tali_pusat} placeholder="-" onChange={(x) => set("tali_pusat", x.target.value)} options={def.tali_pusat} />
            </Field>
            <Field label="Ikterus (zona Kramer)" error={err.ikterus_zona}>
              <Select value={f.ikterus_zona} placeholder="-" onChange={(x) => set("ikterus_zona", x.target.value)} options={[{ value: "0", label: "0 — tidak kuning" }, ...ZONA_KRAMER.map((z) => ({ value: String(z.zona), label: `${z.zona} — ${z.area}` }))]} />
            </Field>
          </FormGrid>
          <Field label="Status imunisasi" error={err.imunisasi_catatan}>
            <Input value={f.imunisasi_catatan} onChange={(x) => set("imunisasi_catatan", x.target.value)} maxLength={255} placeholder="mis. HB0 sudah, BCG & polio 1 dijadwalkan" />
          </Field>
          <Field label="KIE yang diberikan" error={err.kie}>
            <div className="grid gap-1.5 md:grid-cols-2">
              {def.topik_kie.map((t) => <Checkbox key={t.value} checked={f.kie.includes(t.value)} onChange={(x) => toggle("kie", t.value, x.target.checked)} label={t.label} />)}
            </div>
          </Field>
          <Field label="Catatan" error={err.catatan}>
            <Textarea rows={2} value={f.catatan} onChange={(x) => set("catatan", x.target.value)} maxLength={500} />
          </Field>
        </FormSection>
      </div>
    </Modal>
  );
}

// =============================================================================
// BALLARD
// =============================================================================
function BallardCard({ d, pid, kid, bolehTulis }: PanelProps) {
  const confirm = useConfirm();
  const [buka, setBuka] = useState(false);
  const hapus = useBblMutation(pid, (id: number) => api.delete(`/kia-neonatal/ballard/${id}?kunjungan_id=${kid}`));
  return (
    <Card>
      <CardHeader
        icon={<Ruler />}
        title="New Ballard Score"
        description="Perkiraan usia gestasi dari maturitas neuromuskular & fisik (alat klinis; paling akurat dalam 96 jam pertama). Dipakai bila usia gestasi tidak diketahui."
        actions={bolehTulis && <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setBuka(true)}>Hitung Ballard</Button>}
      />
      {d.ballard.length ? (
        <ul className="space-y-2">
          {d.ballard.map((b: Ballard) => (
            <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-sm">
              <span>
                <span className="font-semibold">Skor {b.skor_total} → ± {angka(Number(b.usia_gestasi_minggu), 1)} minggu</span>
                <span className="block text-xs text-muted">
                  {tanggalJam(b.waktu)}
                  {b.umur_jam != null ? ` (umur ${teksUmur(b.umur_jam)})` : ""} · neuromuskular {b.skor_neuromuskular} · fisik {b.skor_fisik}
                  {b.petugas_nama ? ` · ${b.petugas_nama}` : ""}
                </span>
              </span>
              {bolehTulis && (
                <Button
                  size="xs"
                  variant="danger-ghost"
                  icon={<Trash2 />}
                  aria-label="Hapus skor Ballard"
                  onClick={async () => {
                    if (!(await confirm({ title: "Hapus skor Ballard?", tone: "danger", confirmText: "Hapus" }))) return;
                    await hapus.mutateAsync(b.id).then(() => toast.success("Skor Ballard dihapus")).catch((x) => toastGagal(x));
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">Belum ada penilaian Ballard.</p>
      )}
      {buka && <BallardForm d={d} pid={pid} kid={kid} onClose={() => setBuka(false)} />}
    </Card>
  );
}

function BallardForm({ d, pid, kid, onClose }: { d: DetailBayi; pid: number; kid: number; onClose: () => void }) {
  const [waktu, setWaktu] = useState(sekarangInput());
  const [nilai, setNilai] = useState<Record<string, number | undefined>>({});
  const [catatan, setCatatan] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const h = hitungBallard(nilai);
  const simpan = useBblMutation(pid, (body: unknown) => api.post(`/kia-neonatal/bayi/${pid}/ballard`, body));
  const submit = () => {
    if (!h.lengkap) return setErr({ nilai: `Lengkapi 12 butir (${h.terisi}/12 terisi)` });
    return simpan
      .mutateAsync({ kunjungan_id: kid, waktu: dariInputWaktu(waktu), nilai, catatan })
      .then(() => {
        toast.success("Skor Ballard tersimpan");
        onClose();
      })
      .catch((x) => toastGagal(x, { setFields: setErr }));
  };
  const kelompok = (k: "neuromuskular" | "fisik", judul: string) => (
    <FormSection title={judul}>
      <div className="grid gap-3 md:grid-cols-2">
        {ITEM_BALLARD.filter((i) => i.kelompok === k).map((it) => (
          <Field key={it.key} label={it.label} error={err[`nilai.${it.key}`]}>
            <Select
              value={nilai[it.key] === undefined ? "" : String(nilai[it.key])}
              placeholder="Pilih"
              onChange={(x) => setNilai((n) => ({ ...n, [it.key]: x.target.value === "" ? undefined : Number(x.target.value) }))}
              options={it.opsi.map((o) => ({ value: String(o.skor), label: `${o.skor} — ${o.teks}` }))}
            />
          </Field>
        ))}
      </div>
    </FormSection>
  );
  return (
    <Modal
      open
      size="xl"
      onOpenChange={(o) => !o && onClose()}
      title="Kalkulator New Ballard Score"
      description={`Lahir ${tanggalJam(d.lahir.waktu_lahir)}. Perkiraan usia gestasi = 24 + 0,4 × skor (−10 → 20 mg, 50 → 44 mg).`}
      onSubmit={submit}
      footer={
        <>
          <span className="mr-auto text-sm font-semibold">
            {h.terisi}/12 · skor {h.total}
            {h.gestasi !== null ? ` → ± ${angka(h.gestasi, 1)} minggu` : ""}
          </span>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={simpan.isPending} disabled={!h.lengkap}>Simpan</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Waktu pemeriksaan" required error={err.waktu}>
          <Input type="datetime-local" value={waktu} onChange={(x) => setWaktu(x.target.value)} />
        </Field>
        {err.nilai && <Alert tone="danger">{err.nilai}</Alert>}
        {kelompok("neuromuskular", `Maturitas neuromuskular (${h.neuromuskular})`)}
        {kelompok("fisik", `Maturitas fisik (${h.fisik})`)}
        <Field label="Catatan" error={err.catatan}>
          <Textarea rows={2} value={catatan} onChange={(x) => setCatatan(x.target.value)} maxLength={500} />
        </Field>
      </div>
    </Modal>
  );
}
