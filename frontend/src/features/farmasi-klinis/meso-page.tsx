"use client";

/**
 * PELAPORAN EFEK SAMPING OBAT (MESO) — formulir kuning BPOM (P2-07; Peraturan BPOM 15/2022).
 *
 *   Draf (meso.lapor) → Final (meso.kelola; opsi catat sebagai alergi pasien) → Terkirim e-MESO
 *   (nomor referensi portal https://e-meso.pom.go.id dicatat) · Batal dengan alasan.
 * Kausalitas dinilai dengan algoritma Naranjo (10 pertanyaan; skor dihitung ulang di server).
 * e-MESO tidak menyediakan API untuk RS → formulir dicetak (/cetak/meso/[id]) / disalin ke portal.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, ExternalLink, FilePlus2, Pencil, Plus, Printer, Send, Trash2, TriangleAlert, XCircle } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Radio, Select, Textarea } from "@/components/ui/input";
import { AngkaInput, TanggalInput } from "@/components/ui/standar-input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { useConfirm } from "@/components/ui/confirm";
import {
  KESUDAHAN,
  KRITERIA_SERIUS,
  NARANJO_KATEGORI,
  STATUS_MESO,
  skorNaranjo,
  useFkMutation,
  useMeso,
  useMesoList,
  useNaranjo,
  type JawabanNaranjo,
  type Kesudahan,
  type KondisiLain,
  type KriteriaSerius,
  type Meso,
  type ObatMeso,
} from "./api";

const JAWABAN: { v: JawabanNaranjo; label: string }[] = [
  { v: "YA", label: "Ya" },
  { v: "TIDAK", label: "Tidak" },
  { v: "TIDAK_TAHU", label: "Tidak tahu" },
];
const HAMIL = { TIDAK: "Tidak hamil", YA: "Hamil", TIDAK_TAHU: "Tidak tahu" } as const;
const KONDISI: { k: keyof Omit<KondisiLain, "lainnya">; label: string }[] = [
  { k: "gangguan_ginjal", label: "Gangguan ginjal" },
  { k: "gangguan_hati", label: "Gangguan hati" },
  { k: "alergi", label: "Alergi" },
  { k: "kondisi_medis_lain", label: "Kondisi medis lain" },
];
const opsi = <K extends string>(m: Record<K, string>) => (Object.entries(m) as [K, string][]).map(([value, label]) => ({ value, label }));
const teks = (v: string) => (v.trim() ? v.trim() : null);

// =============================================================================
// FORM (buat / ubah draf)
// =============================================================================
type BarisObat = { key: string; barang_id: number | null; nama: string; bentuk: string; dicurigai: boolean; rute: string; dosis: string; frekuensi: string; tanggal_mula: string; tanggal_akhir: string; indikasi: string; no_batch: string };
type FormState = {
  pasien_id: number | null;
  pasien_label: string;
  kunjungan_id: string;
  berat_badan_kg: number | "";
  hamil: string;
  penyakit_utama: string;
  kondisi: KondisiLain;
  kesudahan_penyakit: string;
  manifestasi: string;
  tanggal_mula: string;
  tanggal_akhir: string;
  serius: boolean;
  kriteria_serius: KriteriaSerius[];
  kesudahan_eso: string;
  riwayat_eso: string;
  obat: BarisObat[];
  keterangan_tambahan: string;
  data_lab: string;
  naranjo: (JawabanNaranjo | null)[];
};

let seq = 0;
const uid = () => `o${++seq}`;
const barisKosong = (dicurigai = false): BarisObat => ({ key: uid(), barang_id: null, nama: "", bentuk: "", dicurigai, rute: "", dosis: "", frekuensi: "", tanggal_mula: "", tanggal_akhir: "", indikasi: "", no_batch: "" });

function dariMeso(m: Meso | null): FormState {
  if (!m) {
    return {
      pasien_id: null, pasien_label: "", kunjungan_id: "", berat_badan_kg: "", hamil: "", penyakit_utama: "", kondisi: {}, kesudahan_penyakit: "", manifestasi: "",
      tanggal_mula: "", tanggal_akhir: "", serius: false, kriteria_serius: [], kesudahan_eso: "", riwayat_eso: "", obat: [barisKosong(true)], keterangan_tambahan: "", data_lab: "",
      naranjo: Array(10).fill(null),
    };
  }
  return {
    pasien_id: m.pasien_id,
    pasien_label: `${m.pasien_nama} — RM ${m.no_rm}`,
    kunjungan_id: m.kunjungan_id ? String(m.kunjungan_id) : "",
    berat_badan_kg: m.berat_badan_kg == null ? "" : Number(m.berat_badan_kg),
    hamil: m.hamil ?? "",
    penyakit_utama: m.penyakit_utama ?? "",
    kondisi: m.kondisi_lain ?? {},
    kesudahan_penyakit: m.kesudahan_penyakit ?? "",
    manifestasi: m.manifestasi,
    tanggal_mula: m.tanggal_mula,
    tanggal_akhir: m.tanggal_akhir ?? "",
    serius: Boolean(m.serius),
    kriteria_serius: m.kriteria_serius ?? [],
    kesudahan_eso: m.kesudahan_eso ?? "",
    riwayat_eso: m.riwayat_eso ?? "",
    obat: (m.obat?.length ? m.obat : [{ nama: "", dicurigai: true }]).map((o) => ({
      key: uid(),
      barang_id: o.barang_id ?? null,
      nama: o.nama ?? "",
      bentuk: o.bentuk ?? "",
      dicurigai: Boolean(o.dicurigai),
      rute: o.rute ?? "",
      dosis: o.dosis ?? "",
      frekuensi: o.frekuensi ?? "",
      tanggal_mula: o.tanggal_mula ?? "",
      tanggal_akhir: o.tanggal_akhir ?? "",
      indikasi: o.indikasi ?? "",
      no_batch: o.no_batch ?? "",
    })),
    keterangan_tambahan: m.keterangan_tambahan ?? "",
    data_lab: m.data_lab ?? "",
    naranjo: m.naranjo?.length === 10 ? [...m.naranjo] : Array(10).fill(null),
  };
}

type Riwayat = { id: number; no_registrasi: string; jenis: string; status: string; waktu_daftar: string; unit_nama: string | null };

function NaranjoIsian({ value, onChange, error }: { value: (JawabanNaranjo | null)[]; onChange: (v: (JawabanNaranjo | null)[]) => void; error?: string }) {
  const q = useNaranjo();
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} error={q.error} />;
  const daftar = q.data ?? [];
  const terisi = value.some((j) => j);
  const h = skorNaranjo(daftar, value);
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-sm">
          <thead className="bg-surface-2 text-xs text-muted">
            <tr>
              <th className="w-8 px-3 py-2 text-left">No</th>
              <th className="px-3 py-2 text-left">Pertanyaan</th>
              <th className="px-3 py-2 text-left">Jawaban</th>
            </tr>
          </thead>
          <tbody>
            {daftar.map((p, i) => (
              <tr key={p.no} className="border-t border-border align-top">
                <td className="px-3 py-2 text-muted">{p.no}</td>
                <td className="px-3 py-2">
                  {p.teks}
                  <span className="block text-[11px] text-subtle">
                    Ya {p.ya > 0 ? `+${p.ya}` : p.ya} · Tidak {p.tidak > 0 ? `+${p.tidak}` : p.tidak} · Tidak tahu 0
                  </span>
                </td>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap gap-x-3 gap-y-1" role="radiogroup" aria-label={`Jawaban pertanyaan ${p.no}`}>
                    {JAWABAN.map((j) => (
                      <Radio key={j.v} name={`naranjo-${p.no}`} label={j.label} checked={value[i] === j.v} onChange={() => onChange(value.map((x, n) => (n === i ? j.v : x)))} />
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {terisi ? (
          <>
            <span>
              Skor Naranjo: <b className="tabular">{h.skor}</b>
            </span>
            <Badge tone={NARANJO_KATEGORI[h.kategori].tone}>{NARANJO_KATEGORI[h.kategori].label}</Badge>
            <Button size="xs" variant="ghost" onClick={() => onChange(Array(10).fill(null))}>
              Kosongkan
            </Button>
          </>
        ) : (
          <span className="text-muted">Belum dinilai — wajib dilengkapi sebelum laporan difinalkan.</span>
        )}
      </div>
      {error && <p className="text-xs font-medium text-danger">{error}</p>}
    </div>
  );
}

function MesoForm({ awal, onClose, onSaved }: { awal: Meso | null; onClose: () => void; onSaved: (id: number) => void }) {
  const [f, setF] = useState<FormState>(() => dariMeso(awal));
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (patch: Partial<FormState>) => setF((s) => ({ ...s, ...patch }));
  const setObat = (key: string, patch: Partial<BarisObat>) => setF((s) => ({ ...s, obat: s.obat.map((o) => (o.key === key ? { ...o, ...patch } : o)) }));
  const riwayat = useQuery({
    queryKey: ["pasien", f.pasien_id, "riwayat"],
    queryFn: ({ signal }) => api.get<Riwayat[]>(`/pasien/${f.pasien_id}/riwayat`, undefined, signal),
    enabled: f.pasien_id != null,
  });
  const simpan = useFkMutation((body: Record<string, unknown>) => (awal ? api.patch<Meso>(`/farmasi-klinis/meso/${awal.id}`, body) : api.post<Meso>("/farmasi-klinis/meso", body)));
  const hariIni = toInputDate();

  const kirim = async () => {
    const e: Record<string, string> = {};
    if (!awal && !f.pasien_id) e.pasien_id = "Pasien wajib dipilih";
    if (!f.manifestasi.trim()) e.manifestasi = "Manifestasi ESO wajib diisi";
    if (!f.tanggal_mula) e.tanggal_mula = "Tanggal mula ESO wajib diisi";
    else if (f.tanggal_mula > hariIni) e.tanggal_mula = "Tanggal tidak boleh di masa depan";
    if (f.tanggal_akhir && f.tanggal_mula && f.tanggal_akhir < f.tanggal_mula) e.tanggal_akhir = "Tanggal akhir sebelum tanggal mula";
    if (f.serius && !f.kriteria_serius.length) e.kriteria_serius = "Pilih kriteria ESO serius";
    if (Number.isNaN(f.berat_badan_kg)) e.berat_badan_kg = "Berat badan tidak valid";
    const obat = f.obat.filter((o) => o.nama.trim() || o.barang_id);
    if (!obat.length) e.obat = "Minimal satu obat";
    else if (!obat.some((o) => o.dicurigai)) e.obat = "Tandai minimal satu obat yang dicurigai";
    if (Object.keys(e).length) {
      setErr(e);
      toast.error("Periksa kembali isian laporan");
      return;
    }
    setErr({});
    const body: Record<string, unknown> = {
      kunjungan_id: f.kunjungan_id ? Number(f.kunjungan_id) : null,
      berat_badan_kg: f.berat_badan_kg === "" ? null : f.berat_badan_kg,
      hamil: f.hamil || null,
      penyakit_utama: teks(f.penyakit_utama),
      kondisi_lain: Object.values(f.kondisi).some(Boolean) ? { ...f.kondisi, lainnya: teks(f.kondisi.lainnya ?? "") } : null,
      kesudahan_penyakit: f.kesudahan_penyakit || null,
      manifestasi: f.manifestasi.trim(),
      tanggal_mula: f.tanggal_mula,
      tanggal_akhir: f.tanggal_akhir || null,
      serius: f.serius,
      kriteria_serius: f.serius ? f.kriteria_serius : null,
      kesudahan_eso: f.kesudahan_eso || null,
      riwayat_eso: teks(f.riwayat_eso),
      obat: obat.map<ObatMeso>((o) => ({
        barang_id: o.barang_id,
        nama: o.nama.trim(),
        bentuk: teks(o.bentuk),
        dicurigai: o.dicurigai,
        rute: teks(o.rute),
        dosis: teks(o.dosis),
        frekuensi: teks(o.frekuensi),
        tanggal_mula: o.tanggal_mula || null,
        tanggal_akhir: o.tanggal_akhir || null,
        indikasi: teks(o.indikasi),
        no_batch: teks(o.no_batch),
      })),
      keterangan_tambahan: teks(f.keterangan_tambahan),
      data_lab: teks(f.data_lab),
      // Backend: tepat 10 jawaban (YA/TIDAK/TIDAK_TAHU/null) atau null bila belum dinilai.
      naranjo: f.naranjo.some(Boolean) ? f.naranjo : null,
    };
    if (!awal) body.pasien_id = f.pasien_id;
    try {
      const r = await simpan.mutateAsync(body);
      toast.success(awal ? "Draf laporan diperbarui" : `Laporan ${r.no_laporan} tersimpan sebagai draf`);
      onSaved(r.id);
    } catch (x) {
      toastGagal(x, { setFields: setErr, judul: "Laporan gagal disimpan" });
    }
  };

  const errObat = err.obat ?? Object.entries(err).find(([k]) => k.startsWith("obat."))?.[1];
  const errNaranjo = err.naranjo ?? Object.entries(err).find(([k]) => k.startsWith("naranjo."))?.[1];

  return (
    <Drawer
      open
      onOpenChange={(o) => !o && onClose()}
      dismissable={false}
      width="max-w-5xl"
      title={awal ? `Ubah Draf ${awal.no_laporan}` : "Laporan Efek Samping Obat Baru"}
      description="Isian mengikuti Formulir Pelaporan Efek Samping Obat BPOM (formulir kuning)."
      onSubmit={kirim}
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" icon={<CheckCircle2 />} loading={simpan.isPending}>
            Simpan Draf
          </Button>
        </div>
      }
    >
      <div className="space-y-8">
        <FormSection title="Informasi pasien">
          <FormGrid cols={2}>
            <Field label="Pasien" required error={err.pasien_id}>
              {awal ? (
                <Input value={f.pasien_label} readOnly disabled />
              ) : (
                <Combobox<number>
                  endpoint="/pasien/options"
                  value={f.pasien_id}
                  initialLabel={f.pasien_label || undefined}
                  onChange={(v, o) => set({ pasien_id: v, pasien_label: o?.label ?? "", kunjungan_id: "" })}
                  placeholder="Cari nama / No. RM / NIK"
                  invalid={!!err.pasien_id}
                />
              )}
            </Field>
            <Field label="Kunjungan terkait" error={err.kunjungan_id} hint={f.pasien_id && riwayat.error ? "Riwayat kunjungan tidak dapat dimuat" : "Opsional"}>
              <Select
                value={f.kunjungan_id}
                onChange={(e) => set({ kunjungan_id: e.target.value })}
                disabled={!f.pasien_id || riwayat.isLoading}
                placeholder={riwayat.isLoading ? "Memuat…" : "— Tidak terkait kunjungan —"}
                options={(riwayat.data ?? []).map((k) => ({ value: String(k.id), label: `${k.no_registrasi} · ${k.jenis} · ${tanggal(k.waktu_daftar)}${k.unit_nama ? ` · ${k.unit_nama}` : ""}` }))}
              />
            </Field>
            <Field label="Berat badan" error={err.berat_badan_kg}>
              <AngkaInput value={f.berat_badan_kg} onChange={(v) => set({ berat_badan_kg: v })} trailing="kg" invalid={!!err.berat_badan_kg} />
            </Field>
            <Field label="Kehamilan">
              <Select value={f.hamil} onChange={(e) => set({ hamil: e.target.value })} placeholder="—" options={opsi(HAMIL)} />
            </Field>
            <Field label="Penyakit utama" className="sm:col-span-2">
              <Input value={f.penyakit_utama} onChange={(e) => set({ penyakit_utama: e.target.value })} maxLength={255} />
            </Field>
            <Field label="Kondisi lain yang menyertai" className="sm:col-span-2">
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {KONDISI.map((k) => (
                  <Checkbox key={k.k} label={k.label} checked={Boolean(f.kondisi[k.k])} onChange={(e) => set({ kondisi: { ...f.kondisi, [k.k]: e.target.checked } })} />
                ))}
              </div>
              <Input className="mt-2" placeholder="Kondisi lain (sebutkan)" value={f.kondisi.lainnya ?? ""} onChange={(e) => set({ kondisi: { ...f.kondisi, lainnya: e.target.value } })} maxLength={255} />
            </Field>
            <Field label="Kesudahan penyakit utama">
              <Select value={f.kesudahan_penyakit} onChange={(e) => set({ kesudahan_penyakit: e.target.value })} placeholder="—" options={opsi(KESUDAHAN)} />
            </Field>
          </FormGrid>
        </FormSection>

        <FormSection title="Efek samping obat (ESO)">
          <FormGrid cols={2}>
            <Field label="Bentuk / manifestasi ESO" required error={err.manifestasi} className="sm:col-span-2">
              <Textarea rows={3} value={f.manifestasi} onChange={(e) => set({ manifestasi: e.target.value })} maxLength={1000} invalid={!!err.manifestasi} placeholder="mis. Ruam makulopapular generalisata disertai gatal 2 jam setelah injeksi" />
            </Field>
            <Field label="Tanggal mula terjadi" required error={err.tanggal_mula}>
              <TanggalInput value={f.tanggal_mula} onChange={(v) => set({ tanggal_mula: v })} max={hariIni} invalid={!!err.tanggal_mula} />
            </Field>
            <Field label="Tanggal berakhir" error={err.tanggal_akhir}>
              <TanggalInput value={f.tanggal_akhir} onChange={(v) => set({ tanggal_akhir: v })} min={f.tanggal_mula || undefined} invalid={!!err.tanggal_akhir} />
            </Field>
            <Field label="Kesudahan ESO">
              <Select value={f.kesudahan_eso} onChange={(e) => set({ kesudahan_eso: e.target.value })} placeholder="—" options={opsi(KESUDAHAN)} />
            </Field>
            <Field label="Riwayat ESO yang pernah dialami">
              <Input value={f.riwayat_eso} onChange={(e) => set({ riwayat_eso: e.target.value })} maxLength={500} />
            </Field>
            <Field label="ESO serius" error={err.kriteria_serius} className="sm:col-span-2">
              <Checkbox label="Termasuk ESO serius" checked={f.serius} onChange={(e) => set({ serius: e.target.checked })} />
              {f.serius && (
                <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2 rounded-lg border border-danger/30 bg-danger-soft/40 p-3">
                  {(Object.keys(KRITERIA_SERIUS) as KriteriaSerius[]).map((k) => (
                    <Checkbox
                      key={k}
                      label={KRITERIA_SERIUS[k]}
                      checked={f.kriteria_serius.includes(k)}
                      onChange={(e) => set({ kriteria_serius: e.target.checked ? [...f.kriteria_serius, k] : f.kriteria_serius.filter((x) => x !== k) })}
                    />
                  ))}
                </div>
              )}
            </Field>
          </FormGrid>
        </FormSection>

        <FormSection title="Obat" description="Cantumkan semua obat yang digunakan; tandai obat yang dicurigai menimbulkan ESO.">
          <div className="space-y-3">
            {f.obat.map((o, i) => (
              <div key={o.key} className={`space-y-3 rounded-xl border p-3 ${o.dicurigai ? "border-danger/40 bg-danger-soft/30" : "border-border"}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">Obat {i + 1}</span>
                  <Checkbox label="Dicurigai" checked={o.dicurigai} onChange={(e) => setObat(o.key, { dicurigai: e.target.checked })} />
                  <Button size="icon-sm" variant="danger-ghost" className="ml-auto" aria-label={`Hapus obat ${i + 1}`} disabled={f.obat.length === 1} onClick={() => set({ obat: f.obat.filter((x) => x.key !== o.key) })}>
                    <Trash2 />
                  </Button>
                </div>
                <FormGrid cols={3}>
                  <Field label="Pilih dari master obat" hint="Atau ketik nama obat di kolom berikut (obat dari luar RS)">
                    <Combobox<number>
                      endpoint="/master/barang/options"
                      params={{ jenis: "OBAT" }}
                      value={o.barang_id}
                      initialLabel={o.barang_id ? o.nama : undefined}
                      onChange={(v, opt) => setObat(o.key, v ? { barang_id: v, nama: opt?.label ?? o.nama, bentuk: typeof opt?.bentuk === "string" ? opt.bentuk : o.bentuk } : { barang_id: null })}
                      placeholder="Cari obat…"
                    />
                  </Field>
                  <Field label="Nama obat / dagang" required error={err[`obat.${i}.nama`]}>
                    <Input value={o.nama} onChange={(e) => setObat(o.key, { nama: e.target.value })} maxLength={200} />
                  </Field>
                  <Field label="Bentuk sediaan">
                    <Input value={o.bentuk} onChange={(e) => setObat(o.key, { bentuk: e.target.value })} maxLength={40} />
                  </Field>
                  <Field label="Rute">
                    <Input value={o.rute} onChange={(e) => setObat(o.key, { rute: e.target.value })} maxLength={30} placeholder="mis. IV, oral" />
                  </Field>
                  <Field label="Dosis">
                    <Input value={o.dosis} onChange={(e) => setObat(o.key, { dosis: e.target.value })} maxLength={60} />
                  </Field>
                  <Field label="Frekuensi">
                    <Input value={o.frekuensi} onChange={(e) => setObat(o.key, { frekuensi: e.target.value })} maxLength={60} placeholder="mis. 1x sehari" />
                  </Field>
                  <Field label="Tanggal mula" error={err[`obat.${i}.tanggal_mula`]}>
                    <TanggalInput value={o.tanggal_mula} onChange={(v) => setObat(o.key, { tanggal_mula: v })} />
                  </Field>
                  <Field label="Tanggal akhir" error={err[`obat.${i}.tanggal_akhir`]}>
                    <TanggalInput value={o.tanggal_akhir} onChange={(v) => setObat(o.key, { tanggal_akhir: v })} />
                  </Field>
                  <Field label="Indikasi">
                    <Input value={o.indikasi} onChange={(e) => setObat(o.key, { indikasi: e.target.value })} maxLength={150} />
                  </Field>
                  <Field label="No. batch">
                    <Input value={o.no_batch} onChange={(e) => setObat(o.key, { no_batch: e.target.value })} maxLength={40} />
                  </Field>
                </FormGrid>
              </div>
            ))}
            {errObat && <p className="text-xs font-medium text-danger">{errObat}</p>}
            <Button size="sm" variant="outline" icon={<Plus />} disabled={f.obat.length >= 20} onClick={() => set({ obat: [...f.obat, barisKosong()] })}>
              Tambah obat
            </Button>
          </div>
        </FormSection>

        <FormSection title="Keterangan tambahan">
          <FormGrid cols={2}>
            <Field label="Keterangan tambahan" hint="Kecepatan timbulnya ESO, reaksi setelah obat dihentikan, pengobatan yang diberikan">
              <Textarea rows={3} value={f.keterangan_tambahan} onChange={(e) => set({ keterangan_tambahan: e.target.value })} maxLength={1000} />
            </Field>
            <Field label="Data laboratorium terkait">
              <Textarea rows={3} value={f.data_lab} onChange={(e) => set({ data_lab: e.target.value })} maxLength={1000} />
            </Field>
          </FormGrid>
        </FormSection>

        <FormSection title="Kausalitas — algoritma Naranjo" description="Naranjo CA dkk., Clin Pharmacol Ther 1981. Dapat dilengkapi kemudian, tetapi wajib sebelum finalisasi.">
          <NaranjoIsian value={f.naranjo} onChange={(naranjo) => set({ naranjo })} error={errNaranjo} />
        </FormSection>
      </div>
    </Drawer>
  );
}

// =============================================================================
// DETAIL & AKSI
// =============================================================================
function NaranjoTabel({ m }: { m: Meso }) {
  const q = useNaranjo();
  if (!m.naranjo) return <p className="text-sm text-muted">Belum dinilai.</p>;
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-sm">
          <tbody>
            {(q.data ?? []).map((p, i) => (
              <tr key={p.no} className="border-t border-border first:border-t-0">
                <td className="w-8 px-3 py-1.5 text-muted">{p.no}</td>
                <td className="px-3 py-1.5">{p.teks}</td>
                <td className="whitespace-nowrap px-3 py-1.5 font-semibold">{JAWABAN.find((j) => j.v === m.naranjo?.[i])?.label ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {m.naranjo_kategori && (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          Skor <b className="tabular">{m.naranjo_skor}</b>
          <Badge tone={NARANJO_KATEGORI[m.naranjo_kategori].tone}>{NARANJO_KATEGORI[m.naranjo_kategori].label}</Badge>
        </p>
      )}
    </div>
  );
}

function FinalModal({ m, open, onOpenChange }: { m: Meso; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [catat, setCatat] = useState(true);
  const [keparahan, setKeparahan] = useState("");
  const [kritikalitas, setKritikalitas] = useState("");
  const aksi = useFkMutation((body: object) => api.post<Meso>(`/farmasi-klinis/meso/${m.id}/final`, body));
  const curiga = m.obat.filter((o) => o.dicurigai).map((o) => o.nama);
  const simpan = async () => {
    try {
      const r = await aksi.mutateAsync({ catat_alergi: catat, keparahan: catat ? keparahan || null : null, kritikalitas: catat ? kritikalitas || null : null });
      toast.success(`Laporan ${r.no_laporan} difinalkan${catat ? ` — ${r.alergi_dibuat ? `${r.alergi_dibuat} alergi obat dicatat di data pasien` : "alergi obat sudah tercatat sebelumnya"}` : ""}`);
      onOpenChange(false);
    } catch (e) {
      toastGagal(e, { judul: "Finalisasi gagal" });
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={`Finalisasi ${m.no_laporan}`}
      description="Laporan final tidak dapat diubah lagi. Cetak/salin ke portal e-MESO BPOM setelah final."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button icon={<CheckCircle2 />} loading={aksi.isPending} onClick={simpan}>
            Finalkan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!m.naranjo && <Alert tone="warning">Penilaian kausalitas Naranjo belum diisi — lengkapi draf terlebih dahulu.</Alert>}
        <Checkbox label={`Catat sebagai alergi obat pasien (${curiga.join(", ") || "obat dicurigai"})`} checked={catat} onChange={(e) => setCatat(e.target.checked)} />
        {catat && (
          <FormGrid cols={2}>
            <Field label="Keparahan reaksi">
              <Select value={keparahan} onChange={(e) => setKeparahan(e.target.value)} placeholder="—" options={[{ value: "RINGAN", label: "Ringan" }, { value: "SEDANG", label: "Sedang" }, { value: "BERAT", label: "Berat" }]} />
            </Field>
            <Field label="Kritikalitas">
              <Select
                value={kritikalitas}
                onChange={(e) => setKritikalitas(e.target.value)}
                placeholder="—"
                options={[{ value: "RENDAH", label: "Rendah" }, { value: "TINGGI", label: "Tinggi" }, { value: "TIDAK_DAPAT_DINILAI", label: "Tidak dapat dinilai" }]}
              />
            </Field>
          </FormGrid>
        )}
        {catat && <p className="text-xs text-muted">Alergi yang sudah tercatat tidak digandakan. Tanpa izin verifikasi alergi, data tercatat berstatus belum terkonfirmasi.</p>}
      </div>
    </Modal>
  );
}

function LaporkanModal({ m, open, onOpenChange }: { m: Meso; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [ref, setRef] = useState(m.bpom_referensi ?? "");
  const [err, setErr] = useState<Record<string, string>>({});
  const aksi = useFkMutation((body: object) => api.post<Meso>(`/farmasi-klinis/meso/${m.id}/dilaporkan`, body));
  const simpan = async () => {
    if (!ref.trim()) return setErr({ bpom_referensi: "Nomor/ID laporan e-MESO wajib diisi" });
    try {
      await aksi.mutateAsync({ bpom_referensi: ref.trim() });
      toast.success("Laporan ditandai terkirim ke e-MESO");
      onOpenChange(false);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Tandai terkirim ke e-MESO"
      description="Kirim laporan melalui portal e-MESO BPOM, lalu catat nomor/ID laporan dari portal."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button icon={<Send />} loading={aksi.isPending} onClick={simpan}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <a href="https://e-meso.pom.go.id" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary-700 underline dark:text-primary-300">
          Buka portal e-MESO BPOM <ExternalLink className="size-3.5" />
        </a>
        <Field label="Nomor / ID laporan e-MESO" required error={err.bpom_referensi}>
          <Input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={60} invalid={!!err.bpom_referensi} />
        </Field>
      </div>
    </Modal>
  );
}

function MesoDetail({ id, onClose, onEdit }: { id: number | null; onClose: () => void; onEdit: (m: Meso) => void }) {
  const { user, can } = useAuth();
  const confirm = useConfirm();
  const { data: m, isLoading, error, refetch } = useMeso(id);
  const [dlg, setDlg] = useState<null | "final" | "lapor">(null);
  const batal = useFkMutation((v: { id: number; alasan: string }) => api.post<Meso>(`/farmasi-klinis/meso/${v.id}/batal`, { alasan: v.alasan }));

  const pelapor = m ? Number(m.pelapor_id) === Number(user?.id) : false;
  const kelola = can("meso.kelola");
  const bolehUbah = m?.status === "DRAF" && can("meso.lapor") && (pelapor || kelola);
  const bolehBatal = m && !["BATAL", "DILAPORKAN"].includes(m.status) && (kelola || (m.status === "DRAF" && pelapor && can("meso.lapor")));

  const doBatal = async () => {
    if (!m) return;
    const r = await confirm({ title: `Batalkan laporan ${m.no_laporan}?`, tone: "danger", reason: true, reasonLabel: "Alasan pembatalan", confirmText: "Batalkan laporan" });
    if (!r || r === true) return;
    try {
      await batal.mutateAsync({ id: m.id, alasan: r.reason });
      toast.success("Laporan dibatalkan");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Drawer
      open={id !== null}
      onOpenChange={(o) => !o && onClose()}
      width="max-w-4xl"
      title={m ? `Laporan ${m.no_laporan}` : "Laporan MESO"}
      description={m ? `${m.pasien_nama} · RM ${m.no_rm}` : undefined}
      footer={
        m && (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div>
              {bolehBatal && (
                <Button variant="danger-ghost" icon={<XCircle />} loading={batal.isPending} onClick={doBatal}>
                  Batalkan
                </Button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/meso/${m.id}`, "_blank", "noopener")}>
                Cetak formulir
              </Button>
              {bolehUbah && (
                <Button variant="outline" icon={<Pencil />} onClick={() => onEdit(m)}>
                  Ubah
                </Button>
              )}
              {m.status === "DRAF" && kelola && (
                <Button icon={<CheckCircle2 />} onClick={() => setDlg("final")}>
                  Finalisasi
                </Button>
              )}
              {["FINAL", "DILAPORKAN"].includes(m.status) && kelola && (
                <Button icon={<Send />} variant={m.status === "FINAL" ? "primary" : "outline"} onClick={() => setDlg("lapor")}>
                  {m.status === "FINAL" ? "Tandai terkirim e-MESO" : "Ubah No. e-MESO"}
                </Button>
              )}
            </div>
          </div>
        )
      }
    >
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorState message={errorMessage(error)} onRetry={() => refetch()} error={error} />
      ) : !m ? null : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={m.status} map={STATUS_MESO} />
            {m.serius ? <Badge tone="danger">ESO serius</Badge> : null}
            {m.alergi_id ? <Badge tone="info">Tercatat sebagai alergi pasien</Badge> : null}
          </div>
          {m.status === "BATAL" && m.alasan_batal && <Alert tone="danger" title="Dibatalkan">{m.alasan_batal}</Alert>}
          {m.status === "DILAPORKAN" && (
            <Alert tone="success" title="Terkirim ke e-MESO">
              No. referensi {m.bpom_referensi} · {tanggalJam(m.dilaporkan_at)}
            </Alert>
          )}
          <DescList
            cols={3}
            items={[
              { label: "Kunjungan", value: m.no_registrasi ?? "-" },
              { label: "Berat badan", value: m.berat_badan_kg != null ? `${angka(m.berat_badan_kg, 1)} kg` : "-" },
              { label: "Kehamilan", value: m.hamil ? HAMIL[m.hamil] : "-" },
              { label: "Penyakit utama", value: m.penyakit_utama ?? "-" },
              {
                label: "Kondisi lain",
                value: [...KONDISI.filter((k) => m.kondisi_lain?.[k.k]).map((k) => k.label), m.kondisi_lain?.lainnya].filter(Boolean).join(", ") || "-",
              },
              { label: "Kesudahan penyakit", value: m.kesudahan_penyakit ? KESUDAHAN[m.kesudahan_penyakit as Kesudahan] : "-" },
            ]}
          />
          <section className="space-y-2">
            <h3 className="font-bold">Efek samping</h3>
            <p className="whitespace-pre-line rounded-xl border border-border p-3 text-sm">{m.manifestasi}</p>
            <DescList
              cols={3}
              items={[
                { label: "Mula", value: tanggal(m.tanggal_mula) },
                { label: "Berakhir", value: tanggal(m.tanggal_akhir) },
                { label: "Kesudahan ESO", value: m.kesudahan_eso ? KESUDAHAN[m.kesudahan_eso] : "-" },
                { label: "Serius", value: m.serius ? (m.kriteria_serius ?? []).map((k) => KRITERIA_SERIUS[k]).join(", ") || "Ya" : "Tidak" },
                { label: "Riwayat ESO", value: m.riwayat_eso ?? "-" },
              ]}
            />
          </section>
          <section className="space-y-2">
            <h3 className="font-bold">Obat</h3>
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead className="bg-surface-2 text-xs text-muted">
                  <tr>
                    {["Obat", "Bentuk / rute", "Dosis / frekuensi", "Tanggal", "Indikasi", "Batch"].map((h) => (
                      <th key={h} className="px-3 py-2 text-left">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {m.obat.map((o, i) => (
                    <tr key={i} className="border-t border-border align-top">
                      <td className="px-3 py-2">
                        <span className="font-semibold">{o.nama}</span>
                        {o.dicurigai && (
                          <Badge tone="danger" className="ml-1.5">
                            Dicurigai
                          </Badge>
                        )}
                      </td>
                      <td className="px-3 py-2">{[o.bentuk, o.rute].filter(Boolean).join(" · ") || "-"}</td>
                      <td className="px-3 py-2">{[o.dosis, o.frekuensi].filter(Boolean).join(" · ") || "-"}</td>
                      <td className="whitespace-nowrap px-3 py-2">{o.tanggal_mula || o.tanggal_akhir ? `${tanggal(o.tanggal_mula)} – ${tanggal(o.tanggal_akhir)}` : "-"}</td>
                      <td className="px-3 py-2">{o.indikasi ?? "-"}</td>
                      <td className="px-3 py-2">{o.no_batch ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          {(m.keterangan_tambahan || m.data_lab) && (
            <DescList
              cols={2}
              items={[
                { label: "Keterangan tambahan", value: m.keterangan_tambahan ?? "-" },
                { label: "Data laboratorium", value: m.data_lab ?? "-" },
              ]}
            />
          )}
          <section className="space-y-2">
            <h3 className="font-bold">Kausalitas (Naranjo)</h3>
            <NaranjoTabel m={m} />
          </section>
          <DescList
            cols={3}
            items={[
              { label: "Pelapor", value: m.pelapor_nama ?? "-" },
              { label: "Profesi", value: m.pelapor_profesi || m.pelapor_profesi_nakes || "-" },
              { label: "Tanggal lapor", value: tanggal(m.tanggal_lapor) },
              { label: "Dibuat", value: tanggalJam(m.created_at) },
              { label: "Diubah", value: tanggalJam(m.updated_at) },
            ]}
          />
          <FinalModal key={`f${m.id}${dlg}`} m={m} open={dlg === "final"} onOpenChange={(o) => setDlg(o ? "final" : null)} />
          <LaporkanModal key={`l${m.id}${dlg}`} m={m} open={dlg === "lapor"} onOpenChange={(o) => setDlg(o ? "lapor" : null)} />
        </div>
      )}
    </Drawer>
  );
}

// =============================================================================
// HALAMAN
// =============================================================================
export function MesoPage() {
  const { can } = useAuth();
  const [f, setF] = useUrlState({ status: "", q: "", dari: "", sampai: "", page: "1" });
  const { data, isLoading, error, refetch } = useMesoList({ status: f.status, q: f.q, dari: f.dari, sampai: f.sampai, page: Number(f.page) || 1 });
  const [detail, setDetail] = useState<number | null>(null);
  const [form, setForm] = useState<{ awal: Meso | null; n: number } | null>(null);

  const columns: Column<Meso>[] = [
    { key: "no", header: "No. laporan", cell: (r) => <span className="font-mono text-[13px] font-semibold">{r.no_laporan}</span> },
    { key: "pasien", header: "Pasien", cell: (r) => <div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm}{r.no_registrasi ? ` · ${r.no_registrasi}` : ""}</p></div> },
    {
      key: "eso",
      header: "Manifestasi / obat dicurigai",
      cell: (r) => (
        <div className="max-w-md">
          <p className="line-clamp-2">{r.manifestasi}</p>
          <p className="text-xs text-muted">{(r.obat ?? []).filter((o) => o.dicurigai).map((o) => o.nama).join(", ") || "-"}</p>
        </div>
      ),
    },
    { key: "mula", header: "Mula ESO", cell: (r) => tanggal(r.tanggal_mula), hideOnMobile: true },
    { key: "serius", header: "Serius", cell: (r) => (r.serius ? <Badge tone="danger">Serius</Badge> : <span className="text-subtle">—</span>), hideOnMobile: true },
    { key: "naranjo", header: "Naranjo", cell: (r) => (r.naranjo_kategori ? <Badge tone={NARANJO_KATEGORI[r.naranjo_kategori].tone}>{NARANJO_KATEGORI[r.naranjo_kategori].label}</Badge> : <span className="text-subtle">Belum</span>), hideOnMobile: true },
    { key: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} map={STATUS_MESO} /> },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pelaporan Efek Samping Obat (MESO)"
        description="Formulir kuning BPOM dengan penilaian kausalitas Naranjo. Laporan final dicetak/disalin ke portal e-MESO, lalu nomor referensinya dicatat."
        actions={
          can("meso.lapor") && (
            <Button icon={<FilePlus2 />} onClick={() => setForm({ awal: null, n: Date.now() })}>
              Laporan baru
            </Button>
          )
        }
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-2 border-b border-border p-4">
          <Select
            className="w-44"
            aria-label="Status"
            value={f.status}
            onChange={(e) => setF({ status: e.target.value, page: "1" })}
            placeholder="Semua status"
            options={(Object.keys(STATUS_MESO) as (keyof typeof STATUS_MESO)[]).map((s) => ({ value: s, label: STATUS_MESO[s].label }))}
          />
          <div className="w-40">
            <TanggalInput aria-label="Mula ESO dari" placeholder="Dari" value={f.dari} onChange={(v) => (v === "" || v.length === 10) && setF({ dari: v, page: "1" })} />
          </div>
          <div className="w-40">
            <TanggalInput aria-label="Mula ESO sampai" placeholder="Sampai" value={f.sampai} onChange={(v) => (v === "" || v.length === 10) && setF({ sampai: v, page: "1" })} />
          </div>
          <SearchInput value={f.q} onChange={(q) => setF({ q, page: "1" })} placeholder="No. laporan / pasien / manifestasi" className="w-full sm:ml-auto sm:w-72" shortcut={false} />
        </div>
        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(r) => r.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={() => refetch()}
          onRowClick={(r) => setDetail(r.id)}
          empty={
            <EmptyState
              icon={<TriangleAlert />}
              title="Belum ada laporan ESO"
              description="Laporkan setiap dugaan efek samping obat, termasuk yang ringan — farmakovigilans bergantung pada pelaporan spontan."
            />
          }
        />
        <Pagination meta={data?.meta} onPageChange={(p) => setF({ page: String(p) })} />
      </Card>

      <MesoDetail
        id={detail}
        onClose={() => setDetail(null)}
        onEdit={(m) => {
          setDetail(null);
          setForm({ awal: m, n: Date.now() });
        }}
      />
      {form && (
        <MesoForm
          key={form.n}
          awal={form.awal}
          onClose={() => setForm(null)}
          onSaved={(id) => {
            setForm(null);
            setDetail(id);
          }}
        />
      )}
    </div>
  );
}
