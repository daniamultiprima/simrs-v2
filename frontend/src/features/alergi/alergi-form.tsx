"use client";

/**
 * FORM ALERGI — tambah / ubah satu alergi pasien.
 *
 * Zat dipilih dari: (1) referensi alergen berkode (ATC golongan obat / SNOMED makanan & lingkungan),
 * (2) obat formularium (kode KFA & kelas reaksi silang diturunkan server dari master barang), atau
 * (3) teks bebas — boleh dilengkapi kode manual (KFA/ATC/SNOMED/Kemkes) dari browser terminologi.
 * Kode wajib untuk pengiriman SATUSEHAT; baris tanpa kode ditandai "belum berkode".
 */
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Check, Search } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useDebounce } from "@/hooks/use-debounce";
import { toastGagal } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import { toInputDate } from "@/lib/format";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input, Radio, Select, Textarea } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/feedback";
import {
  KATEGORI_ALERGI,
  LABEL_KATEGORI,
  LABEL_KEPARAHAN,
  LABEL_KRITIKALITAS,
  SUMBER_INPUT,
  useReferensiAlergi,
  useTambahAlergi,
  useUbahAlergi,
  type AlergenRef,
  type AlergiInput,
  type AlergiItem,
  type KategoriAlergi,
  type SistemKode,
} from "./api";

type Mode = "ref" | "obat" | "teks";
type Nilai = {
  mode: Mode;
  alergen: AlergenRef | null;
  barang: { id: number; label: string } | null;
  nama_zat: string;
  kategori: KategoriAlergi | "";
  jenis: "ALERGI" | "INTOLERANSI";
  kode_sistem: SistemKode | "";
  kode: string;
  kode_display: string;
  reaksi: string;
  manifestasi_kode: string;
  keparahan: string;
  kritikalitas: string;
  onset_tanggal: string;
  onset_teks: string;
  sumber: string;
  catatan: string;
  konfirmasi: boolean;
};

const awal = (a?: AlergiItem | null): Nilai => ({
  mode: a?.alergen_id ? "ref" : a?.barang_id ? "obat" : "teks",
  alergen: a?.alergen_id ? { id: a.alergen_id, kategori: a.kategori, sistem: (a.kode_sistem ?? "ATC") as SistemKode, kode: a.kode ?? "", display: a.kode_display ?? "", nama: a.alergen_nama ?? a.nama_zat, kelas_silang: a.kelas_silang } : null,
  barang: a?.barang_id ? { id: a.barang_id, label: a.barang_nama ?? a.nama_zat } : null,
  nama_zat: a?.nama_zat ?? "",
  kategori: a?.kategori ?? "",
  jenis: a?.jenis ?? "ALERGI",
  kode_sistem: !a?.alergen_id && !a?.barang_id ? (a?.kode_sistem ?? "") : "",
  kode: !a?.alergen_id && !a?.barang_id ? (a?.kode ?? "") : "",
  kode_display: !a?.alergen_id && !a?.barang_id ? (a?.kode_display ?? "") : "",
  reaksi: a?.reaksi ?? "",
  manifestasi_kode: a?.manifestasi_kode ?? "",
  keparahan: a?.keparahan ?? "",
  kritikalitas: a?.kritikalitas ?? "",
  onset_tanggal: a?.onset_tanggal?.slice(0, 10) ?? "",
  onset_teks: a?.onset_teks ?? "",
  sumber: "PASIEN",
  catatan: a?.catatan ?? "",
  konfirmasi: false,
});

const kosong = (s: string) => (s.trim() === "" ? null : s.trim());

export function AlergiForm({
  open,
  onOpenChange,
  pasienId,
  kunjunganId,
  alergi,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  pasienId: number;
  kunjunganId?: number | null;
  /** Baris yang diubah; kosong = tambah baru. */
  alergi?: AlergiItem | null;
}) {
  const { can } = useAuth();
  const [v, setV] = useState<Nilai>(() => awal(alergi));
  const [err, setErr] = useState<Record<string, string>>({});
  const [cari, setCari] = useState("");
  const q = useDebounce(cari, 250);
  const ref = useReferensiAlergi(q, v.mode === "ref" ? v.kategori : "", open);
  const tambah = useTambahAlergi(pasienId);
  const ubah = useUbahAlergi(pasienId);
  const ubahMode = Boolean(alergi);
  const set = (patch: Partial<Nilai>) => setV((s) => ({ ...s, ...patch }));
  const manifestasi = ref.data?.manifestasi ?? [];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const lokal: Record<string, string> = {};
    if (v.mode === "ref" && !v.alergen) lokal.alergen_id = "Pilih alergen dari daftar referensi";
    if (v.mode === "obat" && !v.barang) lokal.barang_id = "Pilih obat dari formularium";
    if (v.mode === "teks" && !v.nama_zat.trim()) lokal.nama_zat = "Nama zat/alergen wajib diisi";
    if (v.mode === "teks" && !v.kategori) lokal.kategori = "Kategori wajib dipilih";
    if (v.mode === "teks" && (v.kode_sistem || v.kode.trim()) && !(v.kode_sistem && v.kode.trim() && v.kode_display.trim())) lokal.kode = "Sistem kode, kode, dan display harus diisi bersamaan";
    if (Object.keys(lokal).length) {
      setErr(lokal);
      return;
    }
    const m = manifestasi.find((x) => x.kode === v.manifestasi_kode);
    const body: AlergiInput = {
      jenis: v.jenis,
      nama_zat: kosong(v.nama_zat),
      alergen_id: v.mode === "ref" ? (v.alergen?.id ?? null) : null,
      barang_id: v.mode === "obat" ? (v.barang?.id ?? null) : null,
      reaksi: kosong(v.reaksi),
      manifestasi_kode: v.manifestasi_kode || null,
      manifestasi_display: v.manifestasi_kode ? (m?.display ?? alergi?.manifestasi_display ?? null) : null,
      keparahan: (v.keparahan || null) as AlergiInput["keparahan"],
      kritikalitas: (v.kritikalitas || null) as AlergiInput["kritikalitas"],
      onset_tanggal: v.onset_tanggal || null,
      onset_teks: kosong(v.onset_teks),
      catatan: kosong(v.catatan),
    };
    if (v.mode === "teks") {
      body.kategori = v.kategori as KategoriAlergi;
      body.kode_sistem = (v.kode_sistem || null) as SistemKode | null;
      body.kode = kosong(v.kode);
      body.kode_display = kosong(v.kode_display);
    } else if (v.mode === "obat" && v.kategori) {
      body.kategori = v.kategori as KategoriAlergi;
    }
    try {
      if (alergi) {
        await ubah.mutateAsync({ id: alergi.id, body });
        toast.success("Alergi diperbarui");
      } else {
        await tambah.mutateAsync({
          ...body,
          sumber: v.sumber as AlergiInput["sumber"],
          kunjungan_id: kunjunganId ?? null,
          status_verifikasi: v.konfirmasi ? "TERKONFIRMASI" : "BELUM_TERKONFIRMASI",
        });
        toast.success("Alergi dicatat");
      }
      onOpenChange(false);
    } catch (er) {
      toastGagal(er, { setFields: setErr, label: { nama_zat: "Nama zat", kode: "Kode", kode_display: "Display kode", alergen_id: "Alergen", barang_id: "Obat" } });
    }
  };

  const pilihMode = (mode: Mode) => {
    setErr({});
    set({ mode, ...(mode === "ref" ? { barang: null } : mode === "obat" ? { alergen: null, kategori: "OBAT" } : { alergen: null, barang: null }) });
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={ubahMode ? `Ubah alergi — ${alergi?.nama_zat}` : "Catat alergi / intoleransi"}
      description="Alergi berlaku dipakai CDSS untuk memeriksa resep. Pilih zat berkode bila tersedia (wajib untuk SATUSEHAT)."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" form="form-alergi" loading={tambah.isPending || ubah.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <form id="form-alergi" onSubmit={submit} noValidate className="space-y-5">
        <Field label="Sumber zat" required>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            <Radio name="mode" checked={v.mode === "ref"} onChange={() => pilihMode("ref")} label="Referensi alergen (berkode)" />
            <Radio name="mode" checked={v.mode === "obat"} onChange={() => pilihMode("obat")} label="Obat formularium" />
            <Radio name="mode" checked={v.mode === "teks"} onChange={() => pilihMode("teks")} label="Teks bebas" />
          </div>
        </Field>

        {v.mode === "ref" && (
          <div className="space-y-3">
            <FormGrid cols={2}>
              <Field label="Cari alergen" hint="Nama, sinonim, atau kode (mis. penisilin, J01C, seafood)">
                <Input value={cari} onChange={(e) => setCari(e.target.value)} leading={<Search />} placeholder="Ketik untuk mencari…" />
              </Field>
              <Field label="Kategori">
                <Select value={v.kategori} onChange={(e) => set({ kategori: e.target.value as KategoriAlergi | "" })} placeholder="Semua kategori" options={KATEGORI_ALERGI} />
              </Field>
            </FormGrid>
            <div className={cn("scrollbar-thin max-h-56 overflow-y-auto rounded-xl border", err.alergen_id ? "border-danger" : "border-border")} role="listbox" aria-label="Daftar alergen referensi">
              {ref.isLoading ? (
                <Spinner />
              ) : ref.isError ? (
                <p className="p-4 text-sm text-danger">Gagal memuat referensi alergen.</p>
              ) : !ref.data?.alergen.length ? (
                <p className="p-4 text-sm text-muted">Tidak ada alergen yang cocok. Gunakan &quot;Obat formularium&quot; atau &quot;Teks bebas&quot;.</p>
              ) : (
                ref.data.alergen.map((a) => {
                  const dipilih = v.alergen?.id === a.id;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      role="option"
                      aria-selected={dipilih}
                      onClick={() => {
                        setErr({});
                        set({ alergen: a, nama_zat: ubahMode && v.nama_zat ? v.nama_zat : a.nama, kategori: a.kategori });
                      }}
                      className={cn("flex w-full items-start justify-between gap-3 border-b border-border px-3 py-2 text-left text-sm last:border-b-0 hover:bg-surface-2", dipilih && "bg-primary-soft")}
                    >
                      <span className="min-w-0">
                        <span className="block font-semibold">{a.nama}</span>
                        <span className="block text-xs text-muted">
                          {a.sistem} {a.kode} · {a.display}
                          {a.kelas_silang ? ` · kelas ${a.kelas_silang.toLowerCase()}` : ""}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        <Badge>{LABEL_KATEGORI[a.kategori]}</Badge>
                        {dipilih && <Check className="size-4 text-primary-600" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
            {err.alergen_id && <p className="text-xs font-medium text-danger">{err.alergen_id}</p>}
          </div>
        )}

        {v.mode === "obat" && (
          <FormGrid cols={2}>
            <Field label="Obat" required error={err.barang_id} hint="Kode KFA & kelas reaksi silang (ATC) diambil dari master obat.">
              <Combobox<number>
                endpoint="/master/barang/options"
                params={{ jenis: "OBAT" }}
                minChars={2}
                value={v.barang?.id ?? null}
                initialLabel={v.barang?.label}
                onChange={(id, o) => {
                  setErr({});
                  const nama = (o?.nama_generik as string | undefined) || (o?.nama as string | undefined) || o?.label || "";
                  set({ barang: id ? { id, label: o?.label ?? String(id) } : null, nama_zat: id && (!ubahMode || !v.nama_zat) ? nama : v.nama_zat });
                }}
                placeholder="Cari nama obat"
                invalid={!!err.barang_id}
              />
            </Field>
            <Field label="Kategori">
              <Select value={v.kategori || "OBAT"} onChange={(e) => set({ kategori: e.target.value as KategoriAlergi })} options={KATEGORI_ALERGI.filter((k) => k.value === "OBAT" || k.value === "BIOLOGIS")} />
            </Field>
          </FormGrid>
        )}

        <FormGrid cols={2}>
          <Field label="Nama zat / alergen" required={v.mode === "teks"} error={err.nama_zat} hint={v.mode === "teks" ? undefined : "Boleh disesuaikan (mis. nama dagang yang disebut pasien)."}>
            <Input value={v.nama_zat} onChange={(e) => set({ nama_zat: e.target.value })} maxLength={150} invalid={!!err.nama_zat} placeholder="mis. Amoksisilin" />
          </Field>
          {v.mode === "teks" ? (
            <Field label="Kategori" required error={err.kategori}>
              <Select value={v.kategori} onChange={(e) => set({ kategori: e.target.value as KategoriAlergi | "" })} placeholder="Pilih kategori" options={KATEGORI_ALERGI} invalid={!!err.kategori} />
            </Field>
          ) : (
            <Field label="Jenis">
              <Select value={v.jenis} onChange={(e) => set({ jenis: e.target.value as Nilai["jenis"] })} options={[{ value: "ALERGI", label: "Alergi (reaksi imunologis)" }, { value: "INTOLERANSI", label: "Intoleransi (non-imunologis)" }]} />
            </Field>
          )}
        </FormGrid>

        {v.mode === "teks" && (
          <>
            <Field label="Jenis">
              <Select value={v.jenis} onChange={(e) => set({ jenis: e.target.value as Nilai["jenis"] })} options={[{ value: "ALERGI", label: "Alergi (reaksi imunologis)" }, { value: "INTOLERANSI", label: "Intoleransi (non-imunologis)" }]} />
            </Field>
            <FormGrid cols={3}>
              <Field label="Sistem kode" hint="Opsional — obat: KFA/ATC; makanan & lingkungan: SNOMED CT" error={err.kode_sistem}>
                <Select
                  value={v.kode_sistem}
                  onChange={(e) => set({ kode_sistem: e.target.value as SistemKode | "" })}
                  placeholder="Belum berkode"
                  options={[{ value: "KFA", label: "KFA" }, { value: "ATC", label: "WHO ATC" }, { value: "SNOMED", label: "SNOMED CT" }, { value: "KEMKES", label: "Istilah Klinik Kemkes" }]}
                />
              </Field>
              <Field label="Kode" error={err.kode}>
                <Input value={v.kode} onChange={(e) => set({ kode: e.target.value })} maxLength={30} disabled={!v.kode_sistem} invalid={!!err.kode} />
              </Field>
              <Field label="Display resmi" error={err.kode_display}>
                <Input value={v.kode_display} onChange={(e) => set({ kode_display: e.target.value })} maxLength={255} disabled={!v.kode_sistem} invalid={!!err.kode_display} placeholder="Salin dari browser KFA/SNOMED" />
              </Field>
            </FormGrid>
          </>
        )}

        <FormGrid cols={2}>
          <Field label="Manifestasi (SNOMED CT)" error={err.manifestasi_kode}>
            <Select value={v.manifestasi_kode} onChange={(e) => set({ manifestasi_kode: e.target.value })} placeholder={ref.isLoading ? "Memuat…" : "Tidak diketahui"} options={manifestasi.map((m) => ({ value: m.kode, label: m.nama }))}>
              {v.manifestasi_kode && !manifestasi.some((m) => m.kode === v.manifestasi_kode) && <option value={v.manifestasi_kode}>{alergi?.manifestasi_display ?? v.manifestasi_kode}</option>}
            </Select>
          </Field>
          <Field label="Reaksi (uraian)" error={err.reaksi}>
            <Input value={v.reaksi} onChange={(e) => set({ reaksi: e.target.value })} maxLength={255} placeholder="mis. biduran seluruh tubuh 30 menit setelah minum obat" />
          </Field>
          <Field label="Keparahan reaksi">
            <Select value={v.keparahan} onChange={(e) => set({ keparahan: e.target.value })} placeholder="Tidak diketahui" options={Object.entries(LABEL_KEPARAHAN).map(([value, label]) => ({ value, label }))} />
          </Field>
          <Field label="Kritikalitas" hint="Tinggi = risiko reaksi mengancam jiwa bila terpapar lagi (mis. riwayat anafilaksis/SJS).">
            <Select value={v.kritikalitas} onChange={(e) => set({ kritikalitas: e.target.value })} placeholder="Belum dinilai" options={Object.entries(LABEL_KRITIKALITAS).map(([value, label]) => ({ value, label }))} />
          </Field>
          <Field label="Tanggal onset" error={err.onset_tanggal}>
            <Input type="date" value={v.onset_tanggal} max={toInputDate()} onChange={(e) => set({ onset_tanggal: e.target.value })} />
          </Field>
          <Field label="Onset (keterangan)">
            <Input value={v.onset_teks} onChange={(e) => set({ onset_teks: e.target.value })} maxLength={60} placeholder='mis. "masa kanak-kanak", "2019"' />
          </Field>
          {!ubahMode && (
            <Field label="Sumber informasi">
              <Select value={v.sumber} onChange={(e) => set({ sumber: e.target.value })} options={SUMBER_INPUT} />
            </Field>
          )}
        </FormGrid>

        <Field label="Catatan" error={err.catatan}>
          <Textarea rows={2} value={v.catatan} onChange={(e) => set({ catatan: e.target.value })} maxLength={500} />
        </Field>

        {!ubahMode && can("alergi.verifikasi") && (
          <Checkbox checked={v.konfirmasi} onChange={(e) => set({ konfirmasi: e.target.checked })} label="Langsung konfirmasi (sudah diverifikasi dokter/apoteker)" />
        )}
        {err.status_verifikasi && <p className="text-xs font-medium text-danger">{err.status_verifikasi}</p>}
      </form>
    </Modal>
  );
}
