"use client";

/**
 * SKOR KEPARAHAN — SOFA (Vincent 1996), APACHE II (Knaus 1985), qSOFA (Sepsis-3).
 *
 *  - "Isi dari data terekam" → nilai TERBURUK 24 jam (TTV/observasi, lab, infus vasoaktif, urin)
 *    dari server, lengkap dengan sumber tiap nilai untuk ditinjau klinisi sebelum disimpan.
 *  - Skor dihitung ulang di server setiap isian berubah (kalkulator tanpa simpan).
 *  - Simpan → riwayat skor kunjungan (tampil juga di flowsheet & tren). Hapus hanya penulis ≤ 24 jam.
 * Skor adalah alat bantu; keputusan klinis tetap pada DPJP / intensivis.
 */
import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Calculator, DatabaseZap, RotateCcw, Save, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam, toInputDateTime } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { useDebounce } from "@/hooks/use-debounce";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field } from "@/components/ui/field";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Alert } from "@/components/ui/feedback";
import { Tabs } from "@/components/ui/tabs";
import { DataTable, type Column } from "@/components/ui/data-table";
import { useConfirm } from "@/components/ui/confirm";
import {
  LABEL_JENIS_SKOR,
  bolehUbahCatatan,
  fmt,
  prefillSkor,
  useHitungSkor,
  useIcuMutation,
  useReferensiIcu,
  useSkorRiwayat,
  type HasilSkor,
  type JenisSkor,
  type SkorTersimpan,
} from "./api";

type Nilai = number | "" | boolean | string;
type Def = { k: string; label: string; satuan?: string; tipe?: "angka" | "bool" | "pilih"; bulat?: boolean; hint?: string };

const VASO = "µg/kg/menit";
const FIELD: Record<JenisSkor, { grup: string; isi: Def[] }[]> = {
  SOFA: [
    {
      grup: "Respirasi & koagulasi",
      isi: [
        { k: "pao2", label: "PaO₂", satuan: "mmHg" },
        { k: "fio2", label: "FiO₂", hint: "Fraksi 0,21–1 atau persen 21–100" },
        { k: "dukungan_napas", label: "Dengan ventilasi mekanik / NIV", tipe: "bool" },
        { k: "trombosit", label: "Trombosit", satuan: "10³/µL" },
      ],
    },
    {
      grup: "Hati, ginjal & SSP",
      isi: [
        { k: "bilirubin", label: "Bilirubin total", satuan: "mg/dL" },
        { k: "kreatinin", label: "Kreatinin", satuan: "mg/dL" },
        { k: "urin_ml_24j", label: "Produksi urin 24 jam", satuan: "mL" },
        { k: "gcs", label: "GCS", bulat: true, hint: "Perkiraan GCS tanpa sedasi bila tersedasi" },
      ],
    },
    {
      grup: "Kardiovaskular (vasoaktif ≥ 1 jam)",
      isi: [
        { k: "map", label: "MAP terendah", satuan: "mmHg" },
        { k: "dopamin", label: "Dopamin", satuan: VASO },
        { k: "dobutamin", label: "Dobutamin", satuan: VASO },
        { k: "epinefrin", label: "Epinefrin", satuan: VASO },
        { k: "norepinefrin", label: "Norepinefrin", satuan: VASO },
      ],
    },
  ],
  APACHE_II: [
    {
      grup: "Tanda vital (nilai terburuk 24 jam)",
      isi: [
        { k: "suhu", label: "Suhu rektal/inti", satuan: "°C", hint: "Knaus memakai suhu rektal — sesuaikan bila aksila" },
        { k: "map", label: "MAP", satuan: "mmHg" },
        { k: "nadi", label: "Nadi", satuan: "x/mnt", bulat: true },
        { k: "respirasi", label: "Respirasi", satuan: "x/mnt", bulat: true },
        { k: "gcs", label: "GCS", bulat: true },
      ],
    },
    {
      grup: "Oksigenasi & asam-basa",
      isi: [
        { k: "fio2", label: "FiO₂", hint: "Fraksi 0,21–1 atau persen 21–100" },
        { k: "pao2", label: "PaO₂", satuan: "mmHg" },
        { k: "paco2", label: "PaCO₂", satuan: "mmHg" },
        { k: "aado2", label: "A-aDO₂", satuan: "mmHg", hint: "Kosongkan → dihitung dari FiO₂, PaO₂, PaCO₂ (FiO₂ ≥ 0,5)" },
        { k: "ph", label: "pH arteri" },
        { k: "hco3", label: "HCO₃ serum", satuan: "mmol/L", hint: "Dipakai bila tanpa AGD" },
      ],
    },
    {
      grup: "Laboratorium",
      isi: [
        { k: "natrium", label: "Natrium", satuan: "mmol/L" },
        { k: "kalium", label: "Kalium", satuan: "mmol/L" },
        { k: "kreatinin", label: "Kreatinin", satuan: "mg/dL" },
        { k: "gagal_ginjal_akut", label: "Gagal ginjal akut (poin kreatinin ×2)", tipe: "bool" },
        { k: "hematokrit", label: "Hematokrit", satuan: "%" },
        { k: "leukosit", label: "Leukosit", satuan: "10³/µL" },
      ],
    },
    {
      grup: "Umur, penyakit kronis & admisi",
      isi: [
        { k: "umur", label: "Umur", satuan: "tahun", bulat: true },
        { k: "penyakit_kronis", label: "Insufisiensi organ berat / imunokompromais (definisi Knaus)", tipe: "bool" },
        { k: "jenis_admisi", label: "Jenis admisi", tipe: "pilih" },
        { k: "kategori_diagnosis", label: "Kategori diagnosis (untuk prediksi mortalitas)", tipe: "pilih" },
      ],
    },
  ],
  QSOFA: [
    {
      grup: "Kriteria qSOFA",
      isi: [
        { k: "respirasi", label: "Respirasi", satuan: "x/mnt", bulat: true, hint: "≥ 22 → 1 poin" },
        { k: "sistolik", label: "Tekanan sistolik", satuan: "mmHg", bulat: true, hint: "≤ 100 → 1 poin" },
        { k: "gcs", label: "GCS", bulat: true, hint: "< 15 (perubahan status mental) → 1 poin" },
      ],
    },
  ],
};

const JENIS_ADMISI = [
  { value: "NON_OPERATIF", label: "Non-operatif" },
  { value: "PASCA_BEDAH_DARURAT", label: "Pasca bedah darurat" },
  { value: "PASCA_BEDAH_ELEKTIF", label: "Pasca bedah elektif" },
];

const LABEL_KOMPONEN: Record<JenisSkor, Record<string, string>> = {
  SOFA: { respirasi: "Respirasi (PaO₂/FiO₂)", koagulasi: "Koagulasi (trombosit)", hati: "Hati (bilirubin)", kardiovaskular: "Kardiovaskular", ssp: "SSP (GCS)", ginjal: "Ginjal (kreatinin/urin)" },
  APACHE_II: {
    suhu: "Suhu", map: "MAP", nadi: "Nadi", respirasi: "Respirasi", oksigenasi: "Oksigenasi", asam_basa: "Asam-basa", natrium: "Natrium", kalium: "Kalium",
    kreatinin: "Kreatinin", hematokrit: "Hematokrit", leukosit: "Leukosit", gcs: "GCS", umur: "Umur",
  },
  QSOFA: { respirasi: "Respirasi ≥ 22", mental: "Status mental (GCS < 15)", sistolik: "Sistolik ≤ 100" },
};

function formAwal(jenis: JenisSkor): Record<string, Nilai> {
  const f: Record<string, Nilai> = {};
  for (const g of FIELD[jenis]) for (const d of g.isi) f[d.k] = d.tipe === "bool" ? false : "";
  return f;
}

/** Isian form → objek input server (kosong dibuang, angka tidak valid dilaporkan). */
function keInput(jenis: JenisSkor, f: Record<string, Nilai>) {
  const input: Record<string, number | boolean | string> = {};
  const salah: Record<string, string> = {};
  for (const g of FIELD[jenis])
    for (const d of g.isi) {
      const v = f[d.k];
      if (d.tipe === "bool") input[d.k] = Boolean(v);
      else if (d.tipe === "pilih") {
        if (v) input[d.k] = String(v);
      } else if (v !== "" && v !== undefined) {
        if (typeof v === "number" && Number.isNaN(v)) salah[d.k] = "Isi angka yang valid";
        else input[d.k] = Number(v);
      }
    }
  return { input, salah };
}

export function SkorPanel({ kid, writable }: { kid: number; writable: boolean }) {
  const { can } = useAuth();
  const ref = useReferensiIcu();
  const [jenis, setJenis] = useState<JenisSkor>("SOFA");
  const [f, setF] = useState<Record<string, Nilai>>(() => formAwal("SOFA"));
  const [sumber, setSumber] = useState<Record<string, string>>({});
  const [rentang, setRentang] = useState<string | null>(null);
  const [waktu, setWaktu] = useState(toInputDateTime());
  const [catatan, setCatatan] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const [memuat, setMemuat] = useState(false);

  const { input, salah } = useMemo(() => keInput(jenis, f), [jenis, f]);
  const inputDebounced = useDebounce(input, 350);
  const adaIsian = Object.entries(inputDebounced).some(([, v]) => typeof v !== "boolean");
  const hasil = useHitungSkor(jenis, inputDebounced, adaIsian && !Object.keys(salah).length && can("icu.lihat"));
  const simpan = useIcuMutation(kid, (b: unknown) => api.post<SkorTersimpan>(`/icu/kunjungan/${kid}/skor`, b));

  const gantiJenis = (j: string) => {
    setJenis(j as JenisSkor);
    setF(formAwal(j as JenisSkor));
    setSumber({});
    setRentang(null);
    setErr({});
  };
  const set = (k: string, v: Nilai) => {
    setF((p) => ({ ...p, [k]: v }));
    setErr((p) => {
      if (!p[k]) return p;
      const n = { ...p };
      delete n[k];
      return n;
    });
  };

  const isiDariData = async () => {
    setMemuat(true);
    try {
      const pre = await prefillSkor(kid, jenis, waktu);
      const baru = formAwal(jenis);
      for (const [k, v] of Object.entries(pre.input)) if (k in baru) baru[k] = typeof v === "boolean" ? v : typeof v === "number" ? v : String(v);
      setF(baru);
      setSumber(pre.sumber);
      setRentang(`${tanggalJam(pre.dari)} – ${tanggalJam(pre.sampai)}`);
      setErr({});
      const n = Object.keys(pre.input).length;
      if (n) toast.success(`${n} nilai terisi dari data terekam — tinjau sebelum menyimpan`);
      else toast.info("Belum ada data terekam 24 jam terakhir untuk skor ini — isi manual");
    } catch (e) {
      toastGagal(e);
    } finally {
      setMemuat(false);
    }
  };

  const kirim = async () => {
    if (Object.keys(salah).length) return setErr(salah);
    try {
      await simpan.mutateAsync({ jenis, waktu: waktu || undefined, input, catatan: catatan.trim() || null });
      toast.success(`Skor ${LABEL_JENIS_SKOR[jenis]} tersimpan`);
      setCatatan("");
    } catch (e) {
      toastGagal(e, { setFields: (x) => setErr(Object.fromEntries(Object.entries(x).map(([k, v]) => [k.replace(/^input\./, ""), v]))) });
    }
  };

  const muat = (s: SkorTersimpan) => {
    const baru = formAwal(s.jenis);
    for (const [k, v] of Object.entries(s.input ?? {})) if (k in baru) baru[k] = v;
    setJenis(s.jenis);
    setF(baru);
    setSumber({});
    setRentang(`Dimuat dari skor ${tanggalJam(s.waktu)}`);
    setErr({});
  };

  const pilihan = (k: string) =>
    k === "jenis_admisi" ? JENIS_ADMISI : k === "kategori_diagnosis" ? (ref.data?.kategori_diagnosis ?? []).map((x) => ({ value: x.kode, label: x.label })) : [];

  const kolom = (d: Def) => {
    const hint = sumber[d.k] ? <span className="text-info">Sumber: {sumber[d.k]}</span> : d.hint;
    if (d.tipe === "bool")
      return (
        <div key={d.k} className="flex flex-col justify-end gap-1 sm:col-span-2">
          <Checkbox checked={Boolean(f[d.k])} onChange={(e) => set(d.k, e.target.checked)} label={d.label} />
          {hint && <p className="text-xs text-muted">{hint}</p>}
        </div>
      );
    if (d.tipe === "pilih")
      return (
        <Field key={d.k} label={d.label} hint={hint} error={err[d.k]} className={d.k === "kategori_diagnosis" ? "sm:col-span-2" : undefined}>
          <Select value={String(f[d.k] ?? "")} onChange={(e) => set(d.k, e.target.value)} placeholder="— Pilih —" options={pilihan(d.k)} />
        </Field>
      );
    return (
      <Field key={d.k} label={d.label} hint={hint} error={err[d.k]}>
        <AngkaInput bulat={d.bulat} value={f[d.k] as number | ""} onChange={(v) => set(d.k, v)} trailing={d.satuan} invalid={Boolean(err[d.k])} />
      </Field>
    );
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <Card>
        <CardHeader
          icon={<Calculator />}
          title="Kalkulator skor"
          description="Isi nilai terburuk 24 jam. Gunakan “Isi dari data terekam” lalu tinjau setiap nilai."
          actions={
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="ghost" icon={<RotateCcw />} onClick={() => gantiJenis(jenis)}>
                Kosongkan
              </Button>
              <Button size="sm" variant="outline" icon={<DatabaseZap />} loading={memuat} onClick={isiDariData}>
                Isi dari data terekam
              </Button>
            </div>
          }
        />
        <Tabs
          variant="pill"
          value={jenis}
          onValueChange={gantiJenis}
          items={(["SOFA", "APACHE_II", "QSOFA"] as JenisSkor[]).map((j) => ({ value: j, label: LABEL_JENIS_SKOR[j] }))}
          className="mb-4"
        />
        <div className="mb-4 grid gap-3 sm:grid-cols-2">
          <Field label="Waktu penilaian" hint="Prefill mengambil 24 jam sebelum waktu ini" error={err.waktu}>
            <Input type="datetime-local" value={waktu} onChange={(e) => setWaktu(e.target.value)} />
          </Field>
          {rentang && (
            <div className="flex items-end">
              <p className="rounded-lg bg-info-soft px-3 py-2 text-xs text-info">Data: {rentang}</p>
            </div>
          )}
        </div>
        <div className="space-y-5">
          {FIELD[jenis].map((g) => (
            <section key={g.grup}>
              <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">{g.grup}</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">{g.isi.map(kolom)}</div>
            </section>
          ))}
        </div>
        {writable && (
          <div className="mt-5 flex flex-wrap items-end gap-3 border-t border-border pt-4">
            <Field label="Catatan" className="min-w-0 flex-1" error={err.catatan}>
              <Input value={catatan} maxLength={255} onChange={(e) => setCatatan(e.target.value)} placeholder="mis. hari rawat ke-2, pasca resusitasi cairan" />
            </Field>
            <Button icon={<Save />} loading={simpan.isPending} disabled={!adaIsian || Boolean(Object.keys(salah).length)} onClick={kirim}>
              Simpan skor
            </Button>
          </div>
        )}
      </Card>
      <HasilKartu jenis={jenis} hasil={adaIsian ? hasil.data : undefined} memuat={hasil.isFetching} galat={hasil.error ? errorMessage(hasil.error) : null} />
      <div className="xl:col-span-2">
        <RiwayatSkor kid={kid} writable={writable} onMuat={muat} />
      </div>
    </div>
  );
}

function HasilKartu({ jenis, hasil, memuat, galat }: { jenis: JenisSkor; hasil?: HasilSkor; memuat: boolean; galat: string | null }) {
  const label = LABEL_KOMPONEN[jenis];
  const maks = jenis === "SOFA" ? 24 : jenis === "QSOFA" ? 3 : 71;
  const tone = !hasil
    ? "border-border"
    : jenis === "QSOFA"
      ? hasil.positif
        ? "border-danger/50 bg-danger-soft/40"
        : "border-success/40 bg-success-soft/40"
      : hasil.skor >= (jenis === "SOFA" ? 11 : 25)
        ? "border-danger/50 bg-danger-soft/40"
        : hasil.skor >= (jenis === "SOFA" ? 6 : 15)
          ? "border-warning/50 bg-warning-soft/40"
          : "border-border";
  return (
    <Card className={cn("h-fit border-2 xl:sticky xl:top-20", tone)}>
      <p className="text-sm font-semibold text-muted">Hasil {LABEL_JENIS_SKOR[jenis]}</p>
      {galat ? (
        <Alert tone="danger" className="mt-3">
          {galat}
        </Alert>
      ) : !hasil ? (
        <p className="mt-3 text-sm text-muted">Isi minimal satu komponen untuk menghitung skor.</p>
      ) : (
        <>
          <p className={cn("tabular mt-1 text-4xl font-extrabold", memuat && "opacity-60")}>
            {hasil.skor}
            <span className="text-base font-semibold text-muted"> / {maks}</span>
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {jenis === "QSOFA" ? (
              <Badge tone={hasil.positif ? "danger" : "success"}>{hasil.positif ? "Positif (≥ 2): risiko luaran buruk" : "Negatif"}</Badge>
            ) : null}
            {!hasil.lengkap && <Badge tone="warning">Parsial — {hasil.hilang.length} komponen tanpa data</Badge>}
            {hasil.prediksi_mortalitas !== null && hasil.prediksi_mortalitas !== undefined && <Badge tone="danger">Prediksi mortalitas RS {fmt(hasil.prediksi_mortalitas, 1)}%</Badge>}
          </div>
          {jenis === "APACHE_II" && (
            <p className="mt-2 text-xs text-muted">
              APS {hasil.aps ?? 0} + umur {hasil.poin_umur ?? 0} + kronis {hasil.poin_kronis ?? 0}
              {hasil.prediksi_mortalitas === null ? " · pilih kategori diagnosis untuk prediksi mortalitas" : ""}
            </p>
          )}
          <table className="mt-3 w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="py-1">Komponen</th>
                <th>Nilai</th>
                <th className="text-right">Poin</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(label).map(([k, l]) => {
                const r = hasil.rincian[k];
                return (
                  <tr key={k} className="border-t border-border">
                    <td className="py-1">{l}</td>
                    <td className="text-muted">{r ? (typeof r.nilai === "number" ? fmt(r.nilai, 2) : r.nilai) : "—"}</td>
                    <td className={cn("tabular text-right font-semibold", r && r.skor >= 3 && "text-danger")}>{r ? r.skor : <span className="text-subtle">-</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {jenis === "APACHE_II" && hasil.hilang.length > 0 && <p className="mt-2 text-xs text-muted">Konvensi Knaus: variabel yang tidak diukur dianggap normal (0 poin).</p>}
        </>
      )}
      <p className="mt-3 text-xs text-subtle">Skor adalah alat bantu; keputusan klinis tetap pada DPJP / intensivis.</p>
    </Card>
  );
}

function RiwayatSkor({ kid, writable, onMuat }: { kid: number; writable: boolean; onMuat: (s: SkorTersimpan) => void }) {
  const { user } = useAuth();
  const confirm = useConfirm();
  const [filter, setFilter] = useState<"" | JenisSkor>("");
  const { data, isLoading, error, refetch } = useSkorRiwayat(kid);
  const hapus = useIcuMutation(kid, (v: { id: number; alasan: string }) => api.delete(`/icu/skor/${v.id}`, { alasan: v.alasan }));
  const rows = (data ?? []).filter((s) => !filter || s.jenis === filter);
  // Δ terhadap skor sebelumnya dengan jenis sama (riwayat urut waktu turun). Kenaikan SOFA ≥ 2 = disfungsi organ (Sepsis-3).
  const delta = useMemo(() => {
    const m = new Map<number, number>();
    const all = data ?? [];
    all.forEach((s, i) => {
      const prev = all.slice(i + 1).find((x) => x.jenis === s.jenis);
      if (prev) m.set(s.id, s.skor - prev.skor);
    });
    return m;
  }, [data]);

  const columns: Column<SkorTersimpan>[] = [
    { key: "waktu", header: "Waktu", cell: (s) => <span className="tabular whitespace-nowrap">{tanggalJam(s.waktu)}</span> },
    { key: "jenis", header: "Skor", cell: (s) => <Badge tone="primary">{LABEL_JENIS_SKOR[s.jenis]}</Badge> },
    {
      key: "skor",
      header: "Nilai",
      align: "center",
      cell: (s) => {
        const d = delta.get(s.id);
        return (
          <span className="tabular font-bold">
            {s.skor}
            {d !== undefined && d !== 0 && <span className={cn("ml-1 text-xs", d > 0 ? "text-danger" : "text-success")}>({d > 0 ? `+${d}` : d})</span>}
          </span>
        );
      },
    },
    { key: "pred", header: "Prediksi mortalitas", align: "center", hideOnMobile: true, cell: (s) => (s.prediksi_mortalitas === null ? "-" : `${fmt(s.prediksi_mortalitas, 1)}%`) },
    { key: "lengkap", header: "Kelengkapan", hideOnMobile: true, cell: (s) => (Number(s.lengkap) ? <Badge tone="success">Lengkap</Badge> : <Badge tone="warning">Parsial</Badge>) },
    { key: "petugas", header: "Petugas", hideOnMobile: true, cell: (s) => s.petugas_nama ?? "-" },
    { key: "catatan", header: "Catatan", hideOnMobile: true, cell: (s) => <span className="text-muted">{s.catatan ?? ""}</span> },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (s) => (
        <div className="flex justify-end gap-1">
          <Button size="xs" variant="ghost" onClick={() => onMuat(s)}>
            Muat
          </Button>
          {writable && bolehUbahCatatan(s, user?.id) && (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Hapus skor"
              onClick={async () => {
                const r = await confirm({ title: `Hapus skor ${LABEL_JENIS_SKOR[s.jenis]} ${tanggalJam(s.waktu)}?`, tone: "danger", reason: true, reasonLabel: "Alasan penghapusan" });
                if (!r || r === true) return;
                try {
                  await hapus.mutateAsync({ id: s.id, alasan: r.reason });
                  toast.success("Skor dihapus");
                } catch (e) {
                  toastGagal(e);
                }
              }}
            >
              <Trash2 />
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
        <div>
          <p className="font-bold">Riwayat skor</p>
          <p className="text-xs text-muted">Angka dalam kurung = perubahan dari skor sebelumnya (kenaikan SOFA ≥ 2 menandakan disfungsi organ baru).</p>
        </div>
        <Select
          value={filter}
          onChange={(e) => setFilter(e.target.value as "" | JenisSkor)}
          className="w-40"
          options={[{ value: "", label: "Semua skor" }, ...(["SOFA", "APACHE_II", "QSOFA"] as JenisSkor[]).map((j) => ({ value: j, label: LABEL_JENIS_SKOR[j] }))]}
        />
      </div>
      <DataTable columns={columns} rows={data ? rows : undefined} rowKey={(s) => s.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} empty="Belum ada skor tersimpan" />
    </Card>
  );
}

/** Ringkas skor terakhir (header flowsheet). */
export function SkorTerakhirBadge({ label, skor, extra }: { label: string; skor?: number | null; extra?: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-lg bg-surface-2 px-2 py-1 text-xs">
      <span className="text-muted">{label}</span>
      <span className="tabular font-bold">{skor ?? "-"}</span>
      {extra}
    </span>
  );
}
