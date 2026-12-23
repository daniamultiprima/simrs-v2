"use client";

/**
 * FORM SEP 2.0 — buat SEP baru (opsional dari kunjungan) atau ubah SEP.
 *
 * Bila `kunjunganId` diberikan, isian diambil otomatis dari kunjungan
 * (No. kartu, No. RM, poli BPJS, DPJP, kelas hak) lewat /bpjs/sep/draft/:id.
 * Bagian lanjutan (COB, katarak, kecelakaan lalu lintas, prosedur) disembunyikan
 * dalam lipatan agar form tetap ringkas untuk kasus umum.
 */
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronDown, Printer } from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea, Checkbox } from "@/components/ui/input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { Alert, Spinner } from "@/components/ui/feedback";
import { useDebounce } from "@/hooks/use-debounce";
import { hariIni, useCekBiometrik, type AlasanBiometrik, type RujukanBpjs } from "./api";
import { RujukanPicker } from "./rujukan-picker";
import { SuratKontrolPicker, detailSuratKontrol, type SuratKontrolTerpilih } from "./surat-kontrol-picker";
import { BiometrikGerbang, PENGECUALIAN_KOSONG, galatPengecualian, perluAlasanBiometrik, type PengecualianBiometrik } from "./biometrik-gerbang";
import { BpjsErrorState, rincianGalat } from "./components";
import { cekNoBpjs } from "@/lib/standar";

export type SepForm = {
  kunjungan_id?: number;
  noKartu: string;
  tglSep: string;
  ppkPelayanan?: string;
  jnsPelayanan: "1" | "2";
  klsRawat: { klsRawatHak: string; klsRawatNaik: string; pembiayaan: string; penanggungJawab: string };
  noMR: string;
  rujukan: { asalRujukan: "1" | "2"; tglRujukan: string; noRujukan: string; ppkRujukan: string };
  catatan: string;
  diagAwal: string;
  poli: { tujuan: string; eksekutif: "0" | "1" };
  cob: { cob: "0" | "1" };
  katarak: { katarak: "0" | "1" };
  jaminan: {
    lakaLantas: "0" | "1" | "2" | "3";
    noLP: string;
    penjamin: { tglKejadian: string; keterangan: string; suplesi: { suplesi: "0" | "1"; noSepSuplesi: string; lokasiLaka: { kdPropinsi: string; kdKabupaten: string; kdKecamatan: string } } };
  };
  tujuanKunj: "0" | "1" | "2";
  flagProcedure: "" | "0" | "1";
  kdPenunjang: string;
  assesmentPel: string;
  skdp: { noSurat: string; kodeDPJP: string };
  dpjpLayan: string;
  noTelp: string;
  _info?: { pasien?: string; unit?: string; dokter?: string; poliBpjsKosong?: boolean; dpjpKosong?: boolean; spri?: string | null; suratKontrol?: string | null; kodePpkKosong?: boolean; naikKelas?: boolean };
};

export const SEP_KOSONG: SepForm = {
  noKartu: "", tglSep: "", jnsPelayanan: "2",
  klsRawat: { klsRawatHak: "3", klsRawatNaik: "", pembiayaan: "", penanggungJawab: "" },
  noMR: "", rujukan: { asalRujukan: "1", tglRujukan: "", noRujukan: "", ppkRujukan: "" }, catatan: "", diagAwal: "",
  poli: { tujuan: "", eksekutif: "0" }, cob: { cob: "0" }, katarak: { katarak: "0" },
  jaminan: { lakaLantas: "0", noLP: "", penjamin: { tglKejadian: "", keterangan: "", suplesi: { suplesi: "0", noSepSuplesi: "", lokasiLaka: { kdPropinsi: "", kdKabupaten: "", kdKecamatan: "" } } } },
  tujuanKunj: "0", flagProcedure: "", kdPenunjang: "", assesmentPel: "", skdp: { noSurat: "", kodeDPJP: "" }, dpjpLayan: "", noTelp: "",
};

const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));

type SepDialogProps = {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  kunjunganId?: number | null;
  onCreated?: (r: { noSep: string; dokumen_id: number }) => void;
};

export function SepFormDialog(props: SepDialogProps) {
  return props.open ? <SepDraftLoader {...props} /> : null;
}

/** Muat draf dari kunjungan (bila ada), lalu render form dengan nilai awal tersebut. */
function SepDraftLoader(props: SepDialogProps) {
  const { kunjunganId, onOpenChange } = props;
  const draft = useQuery({
    queryKey: ["bpjs", "sep-draft", kunjunganId],
    queryFn: () => api.get<SepForm>(`/bpjs/sep/draft/${kunjunganId}`),
    enabled: Boolean(kunjunganId),
    retry: false,
    gcTime: 0,
  });
  if (kunjunganId && (draft.isLoading || draft.error)) {
    return (
      <Modal open onOpenChange={onOpenChange} size="xl" title="Terbitkan SEP">
        {draft.isLoading ? <Spinner /> : <BpjsErrorState error={draft.error} />}
      </Modal>
    );
  }
  return <SepFormInner {...props} initial={kunjunganId && draft.data ? { ...SEP_KOSONG, ...draft.data } : { ...SEP_KOSONG, tglSep: hariIni() }} />;
}

function SepFormInner({ open, onOpenChange, kunjunganId, onCreated, initial }: SepDialogProps & { initial: SepForm }) {
  const qc = useQueryClient();
  const [f, setF] = useState<SepForm>(initial);
  const [lanjut, setLanjut] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [hasil, setHasil] = useState<{ noSep: string; dokumen_id: number } | null>(null);
  // [P1-12] Gerbang biometrik: pratinjau server + alasan pengecualian (dikirim bila perlu).
  const [bio, setBio] = useState<PengecualianBiometrik>(PENGECUALIAN_KOSONG);
  const [bioBlok, setBioBlok] = useState<{ at: number; alasan?: AlasanBiometrik } | null>(null);
  const poliCek = useDebounce(f.poli.tujuan.trim(), 500);
  const cekBio = useCekBiometrik(
    /^\d{13}$/.test(f.noKartu) && /^\d{4}-\d{2}-\d{2}$/.test(f.tglSep)
      ? { kunjungan_id: kunjunganId ?? undefined, noka: f.noKartu, tgl: f.tglSep, jns: f.jnsPelayanan, poli: f.jnsPelayanan === "2" && poliCek ? poliCek : undefined }
      : null,
  );
  // Penolakan server berlaku sampai cek ulang menunjukkan peserta sudah validasi.
  const bioDiblokir = Boolean(bioBlok) && !(cekBio.data?.status === "VALID" && cekBio.dataUpdatedAt > (bioBlok?.at ?? 0));
  const kirimAlasan = perluAlasanBiometrik(cekBio.data, bioDiblokir) && bio.alasan_kode ? bio : undefined;

  const set = (patch: Partial<SepForm>) => setF((x) => ({ ...x, ...patch }));
  const ri = f.jnsPelayanan === "1";

  /** Terapkan surat kontrol / SPRI: SKDP, poli & DPJP tujuan, rujukan asal (dari SEP asal). */
  const pakaiSuratKontrol = (s: SuratKontrolTerpilih) =>
    setF((x) => {
      const rawatInap = x.jnsPelayanan === "1";
      const rujukan = s.rujukanAsal
        ? { asalRujukan: s.rujukanAsal.asalRujukan, noRujukan: s.rujukanAsal.noRujukan, tglRujukan: s.rujukanAsal.tglRujukan, ppkRujukan: s.rujukanAsal.ppkRujukan }
        : s.sepAsalRawatInap && s.noSepAsal
          ? // Kontrol pasca rawat inap: rujukan dari RS sendiri (SEP rawat inap asal).
            { asalRujukan: "2" as const, noRujukan: s.noSepAsal, tglRujukan: s.tglSepAsal ?? "", ppkRujukan: x.ppkPelayanan ?? "" }
          : x.rujukan;
      return {
        ...x,
        skdp: { noSurat: s.noSuratKontrol, kodeDPJP: s.kodeDokter || x.skdp.kodeDPJP },
        rujukan: rawatInap ? { asalRujukan: "2", noRujukan: s.noSuratKontrol, tglRujukan: s.tglRencanaKontrol, ppkRujukan: x.ppkPelayanan ?? "" } : rujukan,
        poli: rawatInap ? x.poli : { ...x.poli, tujuan: x.poli.tujuan || s.poliTujuan },
        dpjpLayan: rawatInap ? "" : x.dpjpLayan || s.kodeDokter,
        assesmentPel: rawatInap ? "" : "5",
      };
    });

  // Draf kontrol berisi No. surat kontrol tetapi belum ada rujukan asal → lengkapi dari VClaim.
  const skDimuat = useRef(false);
  const noSuratAwal = !ri && !initial.rujukan.noRujukan ? initial.skdp.noSurat : "";
  useEffect(() => {
    if (skDimuat.current || !noSuratAwal) return;
    skDimuat.current = true;
    detailSuratKontrol(noSuratAwal)
      .then(pakaiSuratKontrol)
      .catch(() => undefined); // bridging nonaktif / surat tidak ditemukan → petugas isi manual
  }, [noSuratAwal]);

  // No. rujukan sudah ada (dari pendaftaran) tetapi tanggal / PPK perujuk kosong → lengkapi dari VClaim.
  const rujDimuat = useRef(false);
  const rujAwal = !ri && initial.rujukan.noRujukan && (!initial.rujukan.tglRujukan || !initial.rujukan.ppkRujukan) && !initial.skdp.noSurat ? initial.rujukan : null;
  useEffect(() => {
    if (rujDimuat.current || !rujAwal) return;
    rujDimuat.current = true;
    api
      .get<RujukanBpjs[]>("/bpjs/rujukan", { noRujukan: rujAwal.noRujukan, asal: rujAwal.asalRujukan === "2" ? "RS" : "FKTP" })
      .then((list) => {
        const r = list?.[0];
        if (!r) return;
        setF((x) => ({
          ...x,
          rujukan: { ...x.rujukan, tglRujukan: x.rujukan.tglRujukan || r.tglKunjungan, ppkRujukan: x.rujukan.ppkRujukan || (r.provPerujuk?.kode ?? "") },
          diagAwal: x.diagAwal || r.diagnosa?.kode || "",
        }));
      })
      .catch(() => undefined); // bridging nonaktif / rujukan tidak ditemukan → petugas isi manual
  }, [rujAwal]);

  const submit = async () => {
    const galatBio = kirimAlasan ? galatPengecualian(kirimAlasan) : null;
    if (galatBio) {
      toast.error(galatBio);
      return;
    }
    setSaving(true);
    setErrors({});
    try {
      const { _info, ...body } = f;
      void _info;
      const r = await api.post<{ noSep: string; dokumen_id: number; biometrik?: { keputusan: string; status: string; peringatan: string | null } | null }>("/bpjs/sep", {
        ...body,
        kunjungan_id: kunjunganId ?? undefined,
        biometrik: kirimAlasan ? { alasan_kode: kirimAlasan.alasan_kode, alasan_teks: kirimAlasan.alasan_teks.trim() } : undefined,
      });
      toast.success(`SEP terbit: ${r.noSep}`);
      if (r.biometrik?.peringatan) toast.warning(r.biometrik.peringatan, { duration: 10_000 });
      setHasil(r);
      qc.invalidateQueries({ queryKey: ["bpjs", "dokumen"] });
      qc.invalidateQueries({ queryKey: ["kunjungan"] });
      onCreated?.(r);
    } catch (e) {
      if (e instanceof ApiError && e.code === "BIOMETRIK_BELUM") {
        // Gerbang mode BLOKIR: tampilkan pilihan alasan pengecualian & segarkan status dari VClaim.
        const det = e.fields as unknown as { alasan?: AlasanBiometrik } | undefined;
        setBioBlok({ at: Date.now(), alasan: det?.alasan });
        void cekBio.refetch();
        toast.error(e.message, { duration: 10_000 });
        return;
      }
      const fieldErr = e instanceof ApiError ? e.fields : undefined;
      if (fieldErr) setErrors(fieldErr);
      // Isian bersarang (rujukan.*, klsRawat.*, jaminan.*) tidak punya pesan di bawah field → tampilkan di toast.
      toast.error(errorMessage(e), { description: rincianGalat(fieldErr, ["noKartu", "tglSep", "noMR", "noTelp", "diagAwal"]) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      title={hasil ? "SEP berhasil diterbitkan" : "Terbitkan SEP"}
      description={f._info?.pasien ? `${f._info.pasien} · ${f._info.unit ?? ""}` : "Surat Eligibilitas Peserta (VClaim 2.0)"}
      footer={
        hasil ? (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Tutup</Button>
            <Button icon={<Printer />} onClick={() => window.open(`/cetak/sep/${hasil.dokumen_id}`, "_blank")}>Cetak SEP</Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button>
            <Button loading={saving} onClick={submit} disabled={!f.noKartu || !f.diagAwal}>Terbitkan SEP</Button>
          </>
        )
      }
    >
      {hasil ? (
        <div className="py-6 text-center">
          <p className="text-sm text-muted">Nomor SEP</p>
          <p className="tabular mt-1 text-3xl font-black text-primary-700 dark:text-primary-300">{hasil.noSep}</p>
        </div>
      ) : (
        <div className="space-y-6">
          {f._info?.poliBpjsKosong && <Alert tone="warning">Kode poli BPJS untuk unit ini belum dipetakan (Bridging BPJS → Referensi & Mapping).</Alert>}
          {f._info?.dpjpKosong && <Alert tone="warning">Kode DPJP BPJS dokter belum dipetakan.</Alert>}
          {f._info?.kodePpkKosong && <Alert tone="warning">Kode PPK RS belum diisi di Konsol Sistem → Integrasi BPJS VClaim.</Alert>}
          {f._info?.naikKelas && <Alert tone="warning">Kelas bed lebih tinggi dari hak kelas peserta — isi Naik kelas, Pembiayaan &amp; Penanggung jawab bila pasien naik kelas atas permintaan sendiri.</Alert>}
          {ri && !f.skdp.noSurat && <Alert tone="info">SEP rawat inap memerlukan SPRI. Terbitkan SPRI saat admisi atau pilih SPRI yang sudah ada.</Alert>}
          <BiometrikGerbang
            noKartu={f.noKartu}
            tanggal={f.tglSep}
            cek={cekBio.data}
            memuat={cekBio.isFetching}
            galat={cekBio.error}
            diblokir={bioDiblokir}
            alasanServer={bioBlok?.alasan}
            value={bio}
            onChange={setBio}
            onCekUlang={() => void cekBio.refetch()}
          />

          <FormSection title="Peserta & pelayanan">
            <FormGrid cols={3}>
              {/* 16 digit TIDAK dipotong diam-diam menjadi 13 (nomor kartu salah yang lolos cek) — cekNoBpjs memberi tahu bahwa itu NIK. */}
              <Field label="No. kartu" required error={errors.noKartu ?? (f.noKartu.length > 13 ? (cekNoBpjs(f.noKartu) ?? undefined) : undefined)}>
                <Input value={f.noKartu} onChange={(e) => set({ noKartu: e.target.value.replace(/\D/g, "").slice(0, 16) })} inputMode="numeric" autoComplete="off" />
              </Field>
              <Field label="Tanggal SEP" required error={errors.tglSep}>
                <Input type="date" value={f.tglSep} onChange={(e) => set({ tglSep: e.target.value })} />
              </Field>
              <Field label="No. RM" required error={errors.noMR}>
                <Input value={f.noMR} onChange={(e) => set({ noMR: e.target.value })} />
              </Field>
              <Field label="Jenis pelayanan">
                <Select value={f.jnsPelayanan} onChange={(e) => set({ jnsPelayanan: e.target.value as "1" | "2" })} options={opts({ "2": "Rawat jalan", "1": "Rawat inap" })} />
              </Field>
              <Field label="Hak kelas">
                <Select value={f.klsRawat.klsRawatHak} onChange={(e) => set({ klsRawat: { ...f.klsRawat, klsRawatHak: e.target.value } })} options={opts({ "1": "Kelas 1", "2": "Kelas 2", "3": "Kelas 3" })} />
              </Field>
              {ri && (
                <Field label="Naik kelas" hint="Kosongkan bila tidak naik kelas">
                  <Select
                    value={f.klsRawat.klsRawatNaik}
                    onChange={(e) => set({ klsRawat: { ...f.klsRawat, klsRawatNaik: e.target.value } })}
                    options={opts({ "": "Tidak naik", "1": "VVIP", "2": "VIP", "3": "Kelas 1", "4": "Kelas 2", "5": "Kelas 3", "6": "ICCU", "7": "ICU", "8": "Diatas kelas 1" })}
                  />
                </Field>
              )}
              {ri && f.klsRawat.klsRawatNaik && (
                <>
                  <Field label="Pembiayaan naik kelas">
                    <Select value={f.klsRawat.pembiayaan} onChange={(e) => set({ klsRawat: { ...f.klsRawat, pembiayaan: e.target.value } })} options={opts({ "": "— Pilih —", "1": "Pribadi", "2": "Pemberi kerja", "3": "Asuransi tambahan" })} />
                  </Field>
                  <Field label="Penanggung jawab">
                    <Input value={f.klsRawat.penanggungJawab} onChange={(e) => set({ klsRawat: { ...f.klsRawat, penanggungJawab: e.target.value } })} />
                  </Field>
                </>
              )}
              <Field label="No. telepon" required error={errors.noTelp}>
                <Input value={f.noTelp} onChange={(e) => set({ noTelp: e.target.value.replace(/[^0-9+]/g, "").slice(0, 15) })} inputMode="tel" placeholder="0812…" />
              </Field>
            </FormGrid>
          </FormSection>

          <FormSection title="Rujukan / surat kontrol">
            <div className="mb-3 flex flex-wrap gap-2">
              <SuratKontrolPicker noKartu={f.noKartu} onPilih={pakaiSuratKontrol} label={ri ? "Pilih SPRI" : "Pilih surat kontrol"} />
              <RujukanPicker
                noKartu={f.noKartu}
                onPilih={(r) =>
                  set({
                    rujukan: { asalRujukan: r.asal === "RS" ? "2" : "1", tglRujukan: r.tglKunjungan, noRujukan: r.noKunjungan, ppkRujukan: r.provPerujuk?.kode ?? "" },
                    diagAwal: f.diagAwal || r.diagnosa?.kode || "",
                    poli: { ...f.poli, tujuan: f.poli.tujuan || r.poliRujukan?.kode || "" },
                  })
                }
              />
            </div>
            <FormGrid cols={4}>
              <Field label="Asal rujukan">
                <Select value={f.rujukan.asalRujukan} onChange={(e) => set({ rujukan: { ...f.rujukan, asalRujukan: e.target.value as "1" | "2" } })} options={opts({ "1": "FKTP", "2": "Faskes lanjutan (RS)" })} />
              </Field>
              <Field label="No. rujukan">
                <Input value={f.rujukan.noRujukan} onChange={(e) => set({ rujukan: { ...f.rujukan, noRujukan: e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 30) } })} />
              </Field>
              <Field label="Tgl. rujukan">
                <Input type="date" value={f.rujukan.tglRujukan} onChange={(e) => set({ rujukan: { ...f.rujukan, tglRujukan: e.target.value } })} />
              </Field>
              <Field label="Kode PPK perujuk">
                <Input value={f.rujukan.ppkRujukan} onChange={(e) => set({ rujukan: { ...f.rujukan, ppkRujukan: e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 8) } })} />
              </Field>
              <Field label="No. surat kontrol / SPRI" hint="Untuk kunjungan kontrol / rawat inap">
                <Input value={f.skdp.noSurat} onChange={(e) => set({ skdp: { ...f.skdp, noSurat: e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 30) } })} />
              </Field>
              <Field label="DPJP pemberi surat">
                <Input value={f.skdp.kodeDPJP} onChange={(e) => set({ skdp: { ...f.skdp, kodeDPJP: e.target.value } })} />
              </Field>
            </FormGrid>
          </FormSection>

          <FormSection title="Klinis">
            <FormGrid cols={3}>
              <Field label="Diagnosis awal (ICD-10)" required error={errors.diagAwal} className="sm:col-span-2">
                <Combobox endpoint="/lookup/icd10" minChars={2} value={f.diagAwal || null} initialLabel={f.diagAwal} onChange={(v) => set({ diagAwal: String(v ?? "") })} placeholder="Cari kode / nama diagnosis" />
              </Field>
              <Field label="Poli tujuan (kode BPJS)" hint={ri ? "Kosong untuk rawat inap" : undefined}>
                <Input value={f.poli.tujuan} onChange={(e) => set({ poli: { ...f.poli, tujuan: e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 10) } })} />
              </Field>
              {!ri && (
                <>
                  <Field label="DPJP yang melayani (kode BPJS)">
                    <Input value={f.dpjpLayan} onChange={(e) => set({ dpjpLayan: e.target.value })} />
                  </Field>
                  <Field label="Tujuan kunjungan">
                    <Select value={f.tujuanKunj} onChange={(e) => set({ tujuanKunj: e.target.value as SepForm["tujuanKunj"] })} options={opts({ "0": "Normal", "1": "Prosedur", "2": "Konsul dokter" })} />
                  </Field>
                  <Checkbox className="self-end pb-2" label="Poli eksekutif" checked={f.poli.eksekutif === "1"} onChange={(e) => set({ poli: { ...f.poli, eksekutif: e.target.checked ? "1" : "0" } })} />
                </>
              )}
              <Field label="Catatan" className="sm:col-span-3">
                <Textarea rows={2} value={f.catatan} onChange={(e) => set({ catatan: e.target.value })} />
              </Field>
            </FormGrid>
          </FormSection>

          <button type="button" onClick={() => setLanjut((x) => !x)} className="flex items-center gap-1 text-sm font-semibold text-primary-700 dark:text-primary-300">
            <ChevronDown className={lanjut ? "size-4 rotate-180" : "size-4"} /> Opsi lanjutan (prosedur, COB, katarak, kecelakaan lalu lintas)
          </button>
          {lanjut && (
            <FormGrid cols={3}>
              {!ri && f.tujuanKunj !== "0" && (
                <>
                  <Field label="Flag prosedur">
                    <Select value={f.flagProcedure} onChange={(e) => set({ flagProcedure: e.target.value as SepForm["flagProcedure"] })} options={opts({ "": "—", "0": "Prosedur tidak berkelanjutan", "1": "Prosedur & terapi berkelanjutan" })} />
                  </Field>
                  <Field label="Kode penunjang" hint="1–12 sesuai katalog BPJS">
                    <Input value={f.kdPenunjang} onChange={(e) => set({ kdPenunjang: e.target.value })} />
                  </Field>
                </>
              )}
              {!ri && f.tujuanKunj !== "2" && (
                <Field label="Asesmen pelayanan" hint="1–5 bila kunjungan bukan dari rujukan baru">
                  <Input value={f.assesmentPel} onChange={(e) => set({ assesmentPel: e.target.value })} />
                </Field>
              )}
              <Checkbox label="Peserta COB" checked={f.cob.cob === "1"} onChange={(e) => set({ cob: { cob: e.target.checked ? "1" : "0" } })} />
              <Checkbox label="Katarak" checked={f.katarak.katarak === "1"} onChange={(e) => set({ katarak: { katarak: e.target.checked ? "1" : "0" } })} />
              <Field label="Kecelakaan lalu lintas / kerja">
                <Select
                  value={f.jaminan.lakaLantas}
                  onChange={(e) => set({ jaminan: { ...f.jaminan, lakaLantas: e.target.value as SepForm["jaminan"]["lakaLantas"] } })}
                  options={opts({ "0": "Bukan kecelakaan", "1": "KLL & bukan kecelakaan kerja", "2": "KLL & kecelakaan kerja", "3": "Kecelakaan kerja" })}
                />
              </Field>
              {f.jaminan.lakaLantas !== "0" && (
                <>
                  <Field label="No. laporan polisi">
                    <Input value={f.jaminan.noLP} onChange={(e) => set({ jaminan: { ...f.jaminan, noLP: e.target.value } })} />
                  </Field>
                  <Field label="Tgl. kejadian">
                    <Input type="date" value={f.jaminan.penjamin.tglKejadian} onChange={(e) => set({ jaminan: { ...f.jaminan, penjamin: { ...f.jaminan.penjamin, tglKejadian: e.target.value } } })} />
                  </Field>
                  <Field label="Keterangan kejadian" className="sm:col-span-2">
                    <Input value={f.jaminan.penjamin.keterangan} onChange={(e) => set({ jaminan: { ...f.jaminan, penjamin: { ...f.jaminan.penjamin, keterangan: e.target.value } } })} />
                  </Field>
                  {(["kdPropinsi", "kdKabupaten", "kdKecamatan"] as const).map((k) => (
                    <Field key={k} label={{ kdPropinsi: "Kode provinsi lokasi", kdKabupaten: "Kode kabupaten", kdKecamatan: "Kode kecamatan" }[k]}>
                      <Input
                        value={f.jaminan.penjamin.suplesi.lokasiLaka[k]}
                        onChange={(e) => set({ jaminan: { ...f.jaminan, penjamin: { ...f.jaminan.penjamin, suplesi: { ...f.jaminan.penjamin.suplesi, lokasiLaka: { ...f.jaminan.penjamin.suplesi.lokasiLaka, [k]: e.target.value } } } } })}
                      />
                    </Field>
                  ))}
                  <Checkbox
                    label="Suplesi (lanjutan SEP kecelakaan sebelumnya)"
                    checked={f.jaminan.penjamin.suplesi.suplesi === "1"}
                    onChange={(e) => set({ jaminan: { ...f.jaminan, penjamin: { ...f.jaminan.penjamin, suplesi: { ...f.jaminan.penjamin.suplesi, suplesi: e.target.checked ? "1" : "0" } } } })}
                  />
                  {f.jaminan.penjamin.suplesi.suplesi === "1" && (
                    <Field label="No. SEP suplesi">
                      <Input value={f.jaminan.penjamin.suplesi.noSepSuplesi} onChange={(e) => set({ jaminan: { ...f.jaminan, penjamin: { ...f.jaminan.penjamin, suplesi: { ...f.jaminan.penjamin.suplesi, noSepSuplesi: e.target.value } } } })} />
                    </Field>
                  )}
                </>
              )}
            </FormGrid>
          )}
        </div>
      )}
    </Modal>
  );
}
