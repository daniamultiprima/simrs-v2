"use client";

/**
 * RUJUK KE RS LAIN — dari layar kunjungan (RJ / IGD / RI).
 *
 * Alur: pilih jenis (BPJS penuh / partial / rujuk balik FKTP, atau umum) + tanda gawat darurat →
 * faskes tujuan (referensi faskes VClaim + ketersediaan spesialistik & sarana untuk JKN) → alasan,
 * diagnosis & ringkasan klinis (terisi otomatis dari RME) → kondisi saat dirujuk, transport,
 * konfirmasi faskes tujuan & persetujuan → simpan. Hasil: nomor rujukan BPJS (VClaim, pasien JKN),
 * cetak Surat Rujukan & Lembar Transfer, kirim SATUSEHAT Rujukan, lalu pulangkan (cara pulang Dirujuk).
 *
 * Dasar: Permenkes 16/2024 (rujukan berbasis kompetensi), PMK 47/2018 (stabilisasi & komunikasi
 * pra-rujukan gawat darurat), PMK 290/2008 (persetujuan; tanpa persetujuan hanya bila gawat darurat).
 */
import { useState } from "react";
import { toast } from "sonner";
import { CloudUpload, FileText, LogOut, Printer, Send, Siren } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import { tanggal, toInputDate, toInputDateTime } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Drawer } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox, Input, Radio, Select, Switch, Textarea } from "@/components/ui/input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { PrbDialog, usePrbSaran } from "@/features/bpjs/prb-dialog";
import { ALASAN_LABEL, STATUS_RUJUKAN, useBpjsRujukan, useDrafKlinis, useSaveRujukan, type DrafKlinis, type Rujukan, type TipeBpjs } from "./api";
import { FaskesBpjsPicker } from "./faskes-bpjs-picker";
import { SatusehatRujukanDrawer } from "./satusehat-panel";

type Kategori = TipeBpjs | "UMUM";
const KATEGORI: { value: Kategori; label: string; ket: string; bpjs: boolean }[] = [
  { value: "PENUH", label: "BPJS — rujukan penuh", ket: "Pengelolaan pasien diserahkan ke RS tujuan (spesialistik)", bpjs: true },
  { value: "PARTIAL", label: "BPJS — rujukan partial", ket: "Hanya pemeriksaan penunjang / tindakan tertentu, pasien kembali", bpjs: true },
  { value: "RUJUK_BALIK", label: "BPJS — rujuk balik ke FKTP", ket: "Kondisi stabil, pengobatan lanjutan di FKTP (non-PRB)", bpjs: true },
  { value: "UMUM", label: "Umum / non-BPJS", ket: "Pasien umum, asuransi lain, atau faskes non-mitra BPJS", bpjs: false },
];
const TRANSPORT = ["Ambulans dengan tenaga medis", "Ambulans", "Kendaraan pribadi", "Kendaraan umum"];
const HUBUNGAN = ["Pasien sendiri", "Suami/Istri", "Orang tua", "Anak", "Saudara kandung", "Wali/Keluarga lain"];

type Kunj = { id: number; pasien_id: number; pasien_nama?: string | null; no_registrasi?: string | null; jenis: string };
type Props = { open: boolean; onOpenChange: (o: boolean) => void; kunjungan: Kunj; onPulangkan?: () => void };

export function RujukKeluarDialog(props: Props) {
  if (!props.open) return null;
  return <Pemuat {...props} />;
}

/** Muat draf klinis dulu → form dipasang dengan nilai awal dari RME (tanpa setState di effect). */
function Pemuat(props: Props) {
  const draf = useDrafKlinis(props.kunjungan.id);
  if (draf.isLoading || draf.error || !draf.data) {
    return (
      <Drawer open onOpenChange={props.onOpenChange} title="Rujuk ke RS lain" description={`${props.kunjungan.pasien_nama} · ${props.kunjungan.no_registrasi}`} width="max-w-3xl">
        {draf.error ? <ErrorState message={errorMessage(draf.error)} error={draf.error} onRetry={() => draf.refetch()} /> : <Spinner label="Menyiapkan ringkasan klinis dari rekam medis…" />}
      </Drawer>
    );
  }
  return <FormRujuk {...props} draf={draf.data} />;
}

function FormRujuk({ onOpenChange, kunjungan, onPulangkan, draf }: Props & { draf: DrafKlinis }) {
  const { can } = useAuth();
  const jkn = draf.kunjungan.jkn;
  const bisaBpjs = can("bpjs.rujukan");
  const [kategori, setKategori] = useState<Kategori>(jkn ? "PENUH" : "UMUM");
  const [gd, setGd] = useState(draf.gawat_darurat);
  const tglRujukan = toInputDate();
  const [faskes, setFaskes] = useState<{ kode: string; nama: string } | null>(null);
  const [faskesManual, setFaskesManual] = useState({ nama: "", kode: "", tipe: "FKRTL" });
  const [poli, setPoli] = useState<{ kode: string | null; nama: string | null }>({ kode: null, nama: null });
  const [poliTeks, setPoliTeks] = useState("");
  const [v, setV] = useState({
    tgl_rencana_kunjungan: tglRujukan,
    sarana_tujuan: "",
    alasan: "KOMPETENSI",
    kompetensi_kelompok: "" as string,
    diagnosa_kode: draf.diagnosa_kode,
    diagnosa_teks: draf.diagnosa_teks ?? "",
    ringkasan_klinis: draf.ringkasan_klinis ?? "",
    pemeriksaan_penunjang: draf.pemeriksaan_penunjang ?? "",
    terapi: draf.terapi ?? "",
    kondisi_saat_dirujuk: draf.kondisi_saat_dirujuk ?? "",
    kondisi_stabil: "" as "" | "1" | "0",
    tindakan_stabilisasi: "",
    transportasi: draf.gawat_darurat ? TRANSPORT[0] : "",
    pendamping: "",
    kontak_tujuan_nama: "",
    kontak_tujuan_waktu: toInputDateTime(),
    persetujuan: "SETUJU" as "SETUJU" | "DARURAT",
    persetujuan_nama: "",
    persetujuan_hubungan: HUBUNGAN[0],
  });
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV((x) => ({ ...x, [k]: val }));
  const [terbitBpjs, setTerbitBpjs] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [hasil, setHasil] = useState<Rujukan | null>(null);
  const [satusehat, setSatusehat] = useState(false);
  const [prbBuka, setPrbBuka] = useState(false);
  const save = useSaveRujukan();
  const bpjs = useBpjsRujukan();
  const prb = usePrbSaran(kunjungan.id, jkn && kunjungan.jenis !== "RI");

  const modeBpjs = kategori !== "UMUM";
  const rujukBalik = kategori === "RUJUK_BALIK";
  const faskesTipe = modeBpjs ? (rujukBalik ? "FKTP" : "FKRTL") : faskesManual.tipe;

  const validasi = (draft: boolean) => {
    const e: Record<string, string> = {};
    if (modeBpjs) {
      if (!faskes) e.faskes_kode = "Pilih faskes tujuan dari referensi VClaim";
      if (!rujukBalik && !poli.kode) e.poli_tujuan_kode = "Pilih spesialistik tujuan";
      if (!v.diagnosa_kode) e.diagnosa_kode = "Diagnosis ICD-10 wajib untuk rujukan BPJS";
      if (v.tgl_rencana_kunjungan && v.tgl_rencana_kunjungan < tglRujukan) e.tgl_rencana_kunjungan = "Tidak boleh sebelum hari ini";
      if (kategori === "PARTIAL" && !v.sarana_tujuan.trim()) e.sarana_tujuan = "Sebutkan pemeriksaan/tindakan yang dibutuhkan";
    } else if (!faskesManual.nama.trim()) e.faskes_nama = "Nama faskes tujuan wajib diisi";
    if (draft) return e;
    if (!v.diagnosa_kode && !v.diagnosa_teks.trim()) e.diagnosa_kode = "Isi diagnosis (ICD-10 atau teks)";
    if (!v.kondisi_stabil) e.kondisi_stabil = "Tentukan kondisi pasien saat dirujuk";
    if (v.kondisi_stabil === "0" && !v.tindakan_stabilisasi.trim()) e.tindakan_stabilisasi = "Pasien tidak stabil — catat tindakan stabilisasi";
    if (gd && !v.kontak_tujuan_nama.trim()) e.kontak_tujuan_nama = "Konfirmasi ke faskes tujuan wajib untuk rujukan gawat darurat";
    if (v.persetujuan === "SETUJU" && !v.persetujuan_nama.trim()) e.persetujuan_nama = "Nama yang menyetujui wajib diisi";
    if (v.persetujuan === "DARURAT" && !gd) e.persetujuan = "Tanpa persetujuan hanya untuk kondisi gawat darurat";
    if (gd && v.kondisi_stabil === "0" && !v.transportasi.startsWith("Ambulans")) e.transportasi = "Pasien tidak stabil wajib dirujuk dengan ambulans";
    return e;
  };

  const simpan = async (draft: boolean) => {
    if (save.isPending || bpjs.terbit.isPending) return;
    const e = validasi(draft);
    setErrors(e);
    if (Object.keys(e).length) {
      toast.error("Lengkapi isian yang ditandai");
      return;
    }
    const akanTerbit = modeBpjs && jkn && bisaBpjs && terbitBpjs && !draft;
    const payload: Record<string, unknown> = {
      arah: "KELUAR",
      jenis: rujukBalik ? "RUJUK_BALIK" : "RUJUKAN",
      status: draft || akanTerbit ? "DIBUAT" : "DIKIRIM",
      kunjungan_id: kunjungan.id,
      pasien_id: kunjungan.pasien_id,
      tipe_bpjs: modeBpjs ? kategori : null,
      gawat_darurat: gd,
      faskes_kode: modeBpjs ? (faskes?.kode ?? null) : faskesManual.kode.trim() || null,
      faskes_nama: modeBpjs ? (faskes?.nama ?? "") : faskesManual.nama.trim(),
      faskes_tipe: faskesTipe,
      poli_tujuan: modeBpjs ? poli.nama : poliTeks.trim() || null,
      poli_tujuan_kode: modeBpjs && !rujukBalik ? poli.kode : null,
      sarana_tujuan: v.sarana_tujuan.trim() || null,
      tgl_rencana_kunjungan: modeBpjs ? v.tgl_rencana_kunjungan || null : null,
      alasan: v.alasan,
      kompetensi_kelompok: v.kompetensi_kelompok || null,
      diagnosa_kode: v.diagnosa_kode || null,
      diagnosa_teks: v.diagnosa_teks.trim() || null,
      ringkasan_klinis: v.ringkasan_klinis.trim() || null,
      pemeriksaan_penunjang: v.pemeriksaan_penunjang.trim() || null,
      terapi: v.terapi.trim() || null,
      kondisi_saat_dirujuk: v.kondisi_saat_dirujuk.trim() || null,
      kondisi_stabil: v.kondisi_stabil === "" ? null : v.kondisi_stabil === "1",
      tindakan_stabilisasi: v.tindakan_stabilisasi.trim() || null,
      ttv_dirujuk: draf.ttv_dirujuk,
      transportasi: v.transportasi || null,
      pendamping: v.pendamping.trim() || null,
      kontak_tujuan_nama: v.kontak_tujuan_nama.trim() || null,
      kontak_tujuan_waktu: v.kontak_tujuan_nama.trim() ? v.kontak_tujuan_waktu.replace("T", " ") : null,
      persetujuan: draft && v.persetujuan === "SETUJU" && !v.persetujuan_nama.trim() ? null : v.persetujuan,
      persetujuan_nama: v.persetujuan === "SETUJU" ? v.persetujuan_nama.trim() || null : null,
      persetujuan_hubungan: v.persetujuan === "SETUJU" ? v.persetujuan_hubungan : null,
      dokter_id: draf.kunjungan.dokter_id,
    };
    let r: Rujukan;
    try {
      r = await save.mutateAsync({ data: payload });
      toast.success(`Rujukan ${r.no_rujukan} ${draft ? "disimpan sebagai draf" : "dibuat"}`);
      if (r.peringatan) toast.warning(r.peringatan, { duration: 10_000 });
    } catch (x) {
      toastGagal(x, { setFields: setErrors });
      return;
    }
    if (akanTerbit) {
      try {
        const b = await bpjs.terbit.mutateAsync({ id: r.id, tgl_rencana_kunjungan: v.tgl_rencana_kunjungan });
        r = { ...r, ...b };
        toast.success(`Nomor rujukan BPJS: ${b.no_rujukan_bpjs}`);
      } catch (x) {
        toast.warning(`Rujukan tersimpan, tetapi nomor BPJS gagal terbit: ${errorMessage(x)}. Ulangi dari tombol di bawah atau menu Rujukan.`, { duration: 12_000 });
      }
    }
    setHasil(r);
  };

  const ulangBpjs = async () => {
    if (!hasil) return;
    try {
      const b = await bpjs.terbit.mutateAsync({ id: hasil.id, tgl_rencana_kunjungan: hasil.tgl_rencana_kunjungan ?? v.tgl_rencana_kunjungan });
      setHasil({ ...hasil, ...b });
      toast.success(`Nomor rujukan BPJS: ${b.no_rujukan_bpjs}`);
    } catch (x) {
      toastGagal(x);
    }
  };

  const cetak = (url: string) => window.open(url, "_blank", "noopener");

  if (prbBuka) return <PrbDialog open kunjunganId={kunjungan.id} onOpenChange={(o) => !o && setPrbBuka(false)} />;
  if (satusehat && hasil) return <SatusehatRujukanDrawer id={hasil.id} onClose={() => setSatusehat(false)} />;

  if (hasil) {
    const perluBpjs = hasil.tipe_bpjs && jkn && !hasil.no_rujukan_bpjs;
    return (
      <Drawer
        open
        onOpenChange={onOpenChange}
        width="max-w-3xl"
        title={<span className="flex items-center gap-2"><Send className="size-5 text-primary-600" /> Rujukan {hasil.no_rujukan}</span>}
        description={`${kunjungan.pasien_nama} → ${hasil.faskes_nama}`}
        footer={
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Tutup</Button>
            {onPulangkan && (
              <Button icon={<LogOut />} onClick={onPulangkan}>
                Pulangkan pasien (dirujuk)
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Info label="Status"><Badge tone={STATUS_RUJUKAN[hasil.status].tone} dot>{STATUS_RUJUKAN[hasil.status].label}</Badge></Info>
            <Info label="No. rujukan BPJS">{hasil.no_rujukan_bpjs ?? (hasil.tipe_bpjs ? "Belum terbit" : "Non-BPJS")}</Info>
            <Info label="Berlaku sampai">{hasil.bpjs_berlaku_sampai ? tanggal(hasil.bpjs_berlaku_sampai) : "-"}</Info>
          </div>
          {perluBpjs && (
            <Alert tone="warning" title="Nomor rujukan BPJS belum terbit">
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span>Pasien JKN memerlukan nomor rujukan keluar dari VClaim agar dapat dilayani di faskes tujuan.</span>
                {bisaBpjs && <Button size="sm" onClick={ulangBpjs} loading={bpjs.terbit.isPending}>Terbitkan sekarang</Button>}
              </div>
            </Alert>
          )}
          {Boolean(hasil.gawat_darurat) && (
            <Alert tone="info" title="Rujukan gawat darurat">
              Pastikan pasien distabilkan, faskes tujuan sudah menyatakan sanggup menerima, dan pasien didampingi tenaga kesehatan selama transport (PMK 47/2018). Serahkan Lembar Transfer kepada petugas penerima.
            </Alert>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" icon={<Printer />} onClick={() => cetak(`/cetak/rujukan/${hasil.id}`)}>Cetak surat rujukan</Button>
            <Button variant="outline" icon={<FileText />} onClick={() => cetak(`/cetak/rujukan/${hasil.id}/transfer`)}>Cetak lembar transfer & persetujuan</Button>
            {can("rujukan.kelola") && (
              <Button variant="outline" icon={<CloudUpload />} onClick={() => setSatusehat(true)}>Kirim SATUSEHAT Rujukan</Button>
            )}
          </div>
          <p className="text-xs text-muted">
            Status rujukan (diterima / ditolak / selesai) dapat diperbarui dari menu <b>Rujukan</b>. Setelah pasien berangkat, pulangkan kunjungan dengan cara pulang <b>Dirujuk</b>.
          </p>
        </div>
      </Drawer>
    );
  }

  const prbLayak = Boolean(prb.data?.layak && !prb.data?.noSrb);
  return (
    <Drawer
      open
      onOpenChange={onOpenChange}
      dismissable={false}
      width="max-w-3xl"
      onSubmit={() => simpan(false)}
      title={<span className="flex items-center gap-2"><Send className="size-5 text-primary-600" /> Rujuk ke RS lain</span>}
      description={`${kunjungan.pasien_nama} · ${kunjungan.no_registrasi} · ${draf.kunjungan.unit_nama}`}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button variant="outline" onClick={() => simpan(true)} loading={save.isPending}>Simpan draf</Button>
          <Button type="submit" icon={<Send />} loading={save.isPending || bpjs.terbit.isPending}>
            {modeBpjs && jkn && bisaBpjs && terbitBpjs ? "Simpan & terbitkan rujukan BPJS" : "Simpan rujukan"}
          </Button>
        </>
      }
    >
      <div className="space-y-8">
        {draf.rujukan_ada.length > 0 && (
          <Alert tone="warning" title="Kunjungan ini sudah memiliki rujukan keluar">
            {draf.rujukan_ada.map((x) => `${x.no_rujukan} → ${x.faskes_nama} (${STATUS_RUJUKAN[x.status].label}${x.no_rujukan_bpjs ? `, BPJS ${x.no_rujukan_bpjs}` : ""})`).join("; ")}. Kelola dari menu Rujukan bila hanya perlu mengubah.
          </Alert>
        )}

        <FormSection title="Jenis rujukan">
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Jenis rujukan">
            {KATEGORI.map((k) => {
              const off = k.bpjs && !jkn;
              return (
                <button
                  type="button"
                  key={k.value}
                  role="radio"
                  aria-checked={kategori === k.value}
                  disabled={off}
                  onClick={() => { setKategori(k.value); setFaskes(null); setPoli({ kode: null, nama: null }); }}
                  className={cn(
                    "rounded-xl border px-3 py-2 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                    kategori === k.value ? "border-primary-500 bg-primary-soft" : "border-border hover:bg-surface-2",
                  )}
                >
                  <span className="font-semibold">{k.label}</span>
                  <span className="block text-xs text-muted">{off ? "Kunjungan bukan JKN / belum ber-SEP" : k.ket}</span>
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <Switch checked={gd} onChange={setGd} label={<span className="flex items-center gap-1.5"><Siren className="size-4 text-danger" /> Rujukan gawat darurat</span>} />
            {gd && <span className="text-xs text-muted">Stabilisasi, konfirmasi faskes tujuan & pendamping nakes wajib (PMK 47/2018). Pasien JKN gawat darurat tetap dijamin di RS tujuan walau tanpa rujukan.</span>}
          </div>
          {prbLayak && (
            <Alert tone="info" title="Pasien memenuhi Program Rujuk Balik (PRB)">
              Diagnosis {prb.data?.diagnosa} termasuk program {prb.data?.program?.nama}. Untuk PRB terbitkan <b>Surat Rujuk Balik (SRB)</b> — bukan rujukan keluar.
              <div className="mt-2"><Button size="sm" variant="outline" onClick={() => setPrbBuka(true)}>Terbitkan SRB</Button></div>
            </Alert>
          )}
        </FormSection>

        <FormSection title="Faskes tujuan">
          {modeBpjs ? (
            <>
              <FaskesBpjsPicker
                jenis={rujukBalik ? "1" : "2"}
                tglRujukan={v.tgl_rencana_kunjungan || tglRujukan}
                faskes={faskes}
                onFaskes={setFaskes}
                poli={poli.kode}
                onPoli={(kode, nama) => setPoli({ kode, nama })}
                pilihPoli={!rujukBalik}
                error={{ faskes: errors.faskes_kode, poli: errors.poli_tujuan_kode }}
              />
              <FormGrid cols={2}>
                <Field label="Rencana kunjungan ke faskes tujuan" required error={errors.tgl_rencana_kunjungan}>
                  <Input type="date" value={v.tgl_rencana_kunjungan} min={tglRujukan} onChange={(e) => set("tgl_rencana_kunjungan", e.target.value)} invalid={Boolean(errors.tgl_rencana_kunjungan)} />
                </Field>
                {kategori === "PARTIAL" && (
                  <Field label="Pemeriksaan / tindakan yang dibutuhkan" required error={errors.sarana_tujuan}>
                    <Input value={v.sarana_tujuan} maxLength={255} onChange={(e) => set("sarana_tujuan", e.target.value)} placeholder="mis. CT scan kepala, hemodialisa" invalid={Boolean(errors.sarana_tujuan)} />
                  </Field>
                )}
              </FormGrid>
              {jkn && (
                bisaBpjs ? (
                  <Checkbox label="Terbitkan nomor rujukan keluar BPJS (VClaim) saat disimpan" checked={terbitBpjs} onChange={(e) => setTerbitBpjs(e.target.checked)} />
                ) : (
                  <p className="text-xs text-muted">Nomor rujukan BPJS diterbitkan petugas BPJS/pendaftaran dari menu Rujukan (izin bpjs.rujukan).</p>
                )
              )}
            </>
          ) : (
            <FormGrid cols={3}>
              <Field label="Nama faskes" required error={errors.faskes_nama} className="sm:col-span-2">
                <Input value={faskesManual.nama} maxLength={150} onChange={(e) => setFaskesManual((f) => ({ ...f, nama: e.target.value }))} placeholder="mis. RSUP ..." invalid={Boolean(errors.faskes_nama)} />
              </Field>
              <Field label="Kode faskes" hint="Kode RS Kemenkes / PPK (opsional)">
                <Input value={faskesManual.kode} maxLength={30} onChange={(e) => setFaskesManual((f) => ({ ...f, kode: e.target.value }))} />
              </Field>
              <Field label="Tipe faskes">
                <Select value={faskesManual.tipe} onChange={(e) => setFaskesManual((f) => ({ ...f, tipe: e.target.value }))} options={[{ value: "FKRTL", label: "Rumah sakit (FKRTL)" }, { value: "FKTP", label: "FKTP / Puskesmas / Klinik" }, { value: "LAINNYA", label: "Lainnya" }]} />
              </Field>
              <Field label="Poli / layanan tujuan" className="sm:col-span-2">
                <Input value={poliTeks} maxLength={100} onChange={(e) => setPoliTeks(e.target.value)} />
              </Field>
            </FormGrid>
          )}
        </FormSection>

        <FormSection title="Alasan & diagnosis">
          <FormGrid cols={2}>
            <Field label="Alasan rujukan" required>
              <Select value={v.alasan} onChange={(e) => set("alasan", e.target.value)} options={Object.entries(ALASAN_LABEL).map(([value, label]) => ({ value, label }))} />
            </Field>
            <Field label="Kelompok kompetensi yang dibutuhkan" hint={v.alasan === "KOMPETENSI" ? "Permenkes 16/2024: rujukan ke RS yang kompeten" : undefined}>
              <Combobox endpoint="/master/kompetensi-layanan/options" params={{ all: true }} value={v.kompetensi_kelompok || null} onChange={(_val, opt) => set("kompetensi_kelompok", (opt?.kelompok as string) ?? "")} placeholder="mis. Kardiovaskular" />
            </Field>
            <Field label="Diagnosis (ICD-10)" required={modeBpjs} error={errors.diagnosa_kode}>
              <Combobox endpoint="/lookup/icd10" minChars={2} value={v.diagnosa_kode} initialLabel={draf.diagnosa_kode ? `${draf.diagnosa_kode} — ${draf.diagnosa_teks ?? ""}` : undefined} onChange={(val) => set("diagnosa_kode", (val as string) ?? null)} placeholder="Ketik kode / nama penyakit" invalid={Boolean(errors.diagnosa_kode)} />
            </Field>
            <Field label="Diagnosis (teks / diagnosis lain)">
              <Input value={v.diagnosa_teks} maxLength={255} onChange={(e) => set("diagnosa_teks", e.target.value)} />
            </Field>
          </FormGrid>
        </FormSection>

        <FormSection title="Ringkasan klinis" description="Terisi otomatis dari rekam medis kunjungan (asesmen, CPPT, TTV, terapi, hasil penunjang tervalidasi) — periksa & sunting seperlunya.">
          <FormGrid cols={2}>
            <Field label="Anamnesis, pemeriksaan & perjalanan penyakit" className="sm:col-span-2">
              <Textarea rows={7} maxLength={5000} value={v.ringkasan_klinis} onChange={(e) => set("ringkasan_klinis", e.target.value)} />
            </Field>
            <Field label="Hasil pemeriksaan penunjang">
              <Textarea rows={4} maxLength={5000} value={v.pemeriksaan_penunjang} onChange={(e) => set("pemeriksaan_penunjang", e.target.value)} />
            </Field>
            <Field label="Terapi / tindakan yang telah diberikan">
              <Textarea rows={4} maxLength={5000} value={v.terapi} onChange={(e) => set("terapi", e.target.value)} />
            </Field>
          </FormGrid>
        </FormSection>

        <FormSection title="Kondisi saat dirujuk">
          <div className="flex flex-wrap gap-4" role="radiogroup" aria-label="Kondisi pasien">
            <Radio name="stabil" label="Stabil" checked={v.kondisi_stabil === "1"} onChange={() => set("kondisi_stabil", "1")} />
            <Radio name="stabil" label="Tidak stabil" checked={v.kondisi_stabil === "0"} onChange={() => set("kondisi_stabil", "0")} />
            {errors.kondisi_stabil && <span className="text-xs text-danger">{errors.kondisi_stabil}</span>}
          </div>
          <FormGrid cols={2}>
            <Field label="Kondisi umum, TTV terakhir, alat terpasang" className="sm:col-span-2" hint={draf.ttv_dirujuk ? undefined : "TTV belum tercatat di kunjungan ini — isi manual / catat TTV dulu."}>
              <Textarea rows={2} maxLength={2000} value={v.kondisi_saat_dirujuk} onChange={(e) => set("kondisi_saat_dirujuk", e.target.value)} placeholder="Kesadaran, TTV, infus/oksigen/kateter terpasang" />
            </Field>
            {(v.kondisi_stabil === "0" || gd) && (
              <Field label="Tindakan stabilisasi sebelum / selama transport" required={v.kondisi_stabil === "0"} error={errors.tindakan_stabilisasi} className="sm:col-span-2">
                <Textarea rows={2} maxLength={3000} value={v.tindakan_stabilisasi} onChange={(e) => set("tindakan_stabilisasi", e.target.value)} placeholder="Airway, breathing, circulation; obat & cairan yang diberikan; monitoring selama perjalanan" invalid={Boolean(errors.tindakan_stabilisasi)} />
              </Field>
            )}
          </FormGrid>
        </FormSection>

        <FormSection title="Transport & komunikasi faskes tujuan">
          <FormGrid cols={2}>
            <Field label="Transportasi" error={errors.transportasi}>
              <Select value={v.transportasi} onChange={(e) => set("transportasi", e.target.value)} placeholder="— Pilih —" options={TRANSPORT.map((x) => ({ value: x, label: x }))} invalid={Boolean(errors.transportasi)} />
            </Field>
            <Field label="Pendamping" hint="Nama tenaga kesehatan / keluarga yang mendampingi">
              <Input value={v.pendamping} maxLength={120} onChange={(e) => set("pendamping", e.target.value)} />
            </Field>
            <Field label="Petugas faskes tujuan yang dihubungi" required={gd} error={errors.kontak_tujuan_nama} hint="Nama & unit penerima yang menyatakan sanggup menerima">
              <Input value={v.kontak_tujuan_nama} maxLength={150} onChange={(e) => set("kontak_tujuan_nama", e.target.value)} placeholder="mis. dr. Andi, IGD RSUD — via telepon" invalid={Boolean(errors.kontak_tujuan_nama)} />
            </Field>
            <Field label="Waktu konfirmasi">
              <Input type="datetime-local" value={v.kontak_tujuan_waktu} onChange={(e) => set("kontak_tujuan_waktu", e.target.value)} />
            </Field>
          </FormGrid>
        </FormSection>

        <FormSection title="Persetujuan rujukan">
          <div className="flex flex-wrap gap-4" role="radiogroup" aria-label="Persetujuan">
            <Radio name="setuju" label="Pasien / keluarga menyetujui" checked={v.persetujuan === "SETUJU"} onChange={() => set("persetujuan", "SETUJU")} />
            <Radio name="setuju" label="Tanpa persetujuan — kondisi gawat darurat" checked={v.persetujuan === "DARURAT"} disabled={!gd} onChange={() => set("persetujuan", "DARURAT")} />
            {errors.persetujuan && <span className="text-xs text-danger">{errors.persetujuan}</span>}
          </div>
          {v.persetujuan === "SETUJU" ? (
            <FormGrid cols={2}>
              <Field label="Nama yang menyetujui" required error={errors.persetujuan_nama}>
                <Input value={v.persetujuan_nama} maxLength={120} onChange={(e) => set("persetujuan_nama", e.target.value)} invalid={Boolean(errors.persetujuan_nama)} />
              </Field>
              <Field label="Hubungan dengan pasien">
                <Select value={v.persetujuan_hubungan} onChange={(e) => set("persetujuan_hubungan", e.target.value)} options={HUBUNGAN.map((x) => ({ value: x, label: x }))} />
              </Field>
            </FormGrid>
          ) : (
            <Alert tone="warning">Rujukan tanpa persetujuan dicatat di rekam medis (PMK 290/2008 Pasal 4). Mintakan persetujuan keluarga segera setelah memungkinkan.</Alert>
          )}
          <p className="text-xs text-muted">Tanda tangan persetujuan & serah terima dibubuhkan pada Lembar Transfer yang dicetak setelah disimpan.</p>
        </FormSection>
      </div>
    </Drawer>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border px-3 py-2">
      <p className="text-xs text-muted">{label}</p>
      <div className="font-semibold">{children}</div>
    </div>
  );
}
