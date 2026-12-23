"use client";

/**
 * INPUT HASIL PENUNJANG LANJUT (di dalam drawer order):
 *  - HasilPAInput         : Patologi Anatomi — spesimen, makroskopis, mikroskopis (editor teks kaya),
 *                           diagnosis, ICD-O
 *  - HasilMikroInput      : Mikrobiologi — spesimen, Gram, hasil kultur, isolat + uji sensitivitas S/I/R
 *  - HasilEndoskopiInput  : Endoskopi — prosedur, temuan per lokasi, kesimpulan, saran, kirim biopsi ke PA
 *
 * HTML dari editor disanitasi lagi di server sebelum disimpan.
 */
import { useMemo, useState } from "react";
import { useSyncedState } from "./use-synced-state";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Microscope, Plus, Save, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import type { Option } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea, Checkbox } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { RichTextEditor } from "@/components/media/rich-text";
import {
  useAntibiotik,
  useOrderAction,
  type Isolat,
  type OrderItem,
  type OrderPenunjang,
  type TemuanEndoskopi,
} from "./api";

const aktifItems = (o: OrderPenunjang) =>
  (o.items ?? []).filter((i) => i.status !== "BATAL");

function ItemCard({
  item,
  children,
}: {
  item: OrderItem;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-4 rounded-2xl border border-border p-5">
      <p className="font-bold">{item.layanan_nama}</p>
      {children}
    </div>
  );
}

function SaveBar({
  onSave,
  loading,
}: {
  onSave: () => void;
  loading: boolean;
}) {
  return (
    <div className="flex justify-end">
      <Button icon={<Save />} onClick={onSave} loading={loading}>
        Simpan Hasil
      </Button>
    </div>
  );
}

// =============================================================================
// PATOLOGI ANATOMI
// =============================================================================
type PAForm = {
  no_sediaan: string;
  jenis_spesimen: string;
  lokasi_jaringan: string;
  fiksasi: string;
  makroskopis: string;
  mikroskopis: string;
  kesimpulan: string;
  icdo_morfologi: string;
  icdo_topografi: string;
  catatan: string;
};
const PA_KOSONG: PAForm = {
  no_sediaan: "",
  jenis_spesimen: "",
  lokasi_jaringan: "",
  fiksasi: "Formalin 10%",
  makroskopis: "",
  mikroskopis: "",
  kesimpulan: "",
  icdo_morfologi: "",
  icdo_topografi: "",
  catatan: "",
};

export function HasilPAInput({
  order,
  onSaved,
}: {
  order: OrderPenunjang;
  onSaved: () => void;
}) {
  const action = useOrderAction();
  const items = aktifItems(order);
  const [form, setForm] = useSyncedState<Record<number, PAForm>>(order, () =>
    Object.fromEntries(
      aktifItems(order).map((i) => {
        const h = i.hasil_pa;
        return [
          i.id,
          h
            ? (Object.fromEntries(
                Object.keys(PA_KOSONG).map((k) => [
                  k,
                  (h as Record<string, string | null>)[k] ?? "",
                ]),
              ) as PAForm)
            : { ...PA_KOSONG },
        ];
      }),
    ),
  );

  const set = (id: number, k: keyof PAForm, v: string) =>
    setForm((f) => ({ ...f, [id]: { ...f[id], [k]: v } }));

  const save = async () => {
    try {
      await action.mutateAsync({
        method: "put",
        path: `/penunjang/order/${order.id}/hasil-pa`,
        body: {
          items: items.map((i) => ({ order_item_id: i.id, ...form[i.id] })),
        },
      });
      toast.success("Hasil patologi anatomi tersimpan");
      onSaved();
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-4">
      {items.map((i) => {
        const f = form[i.id] ?? PA_KOSONG;
        return (
          <ItemCard key={i.id} item={i}>
            <FormGrid cols={4}>
              <Field label="No. sediaan">
                <Input
                  value={f.no_sediaan}
                  onChange={(e) => set(i.id, "no_sediaan", e.target.value)}
                  placeholder="mis. S-26-0123"
                />
              </Field>
              <Field label="Jenis spesimen">
                <Select
                  value={f.jenis_spesimen}
                  onChange={(e) => set(i.id, "jenis_spesimen", e.target.value)}
                  placeholder="— Pilih —"
                  options={[
                    "Biopsi",
                    "Eksisi",
                    "Reseksi",
                    "Kuretase",
                    "Sitologi",
                    "FNAB",
                    "Pap smear",
                    "Cairan tubuh",
                  ].map((v) => ({ value: v, label: v }))}
                />
              </Field>
              <Field label="Lokasi jaringan">
                <Input
                  value={f.lokasi_jaringan}
                  onChange={(e) => set(i.id, "lokasi_jaringan", e.target.value)}
                  placeholder="mis. Kolon sigmoid"
                />
              </Field>
              <Field label="Fiksasi">
                <Input
                  value={f.fiksasi}
                  onChange={(e) => set(i.id, "fiksasi", e.target.value)}
                />
              </Field>
            </FormGrid>
            <Field label="Makroskopis">
              <RichTextEditor
                value={f.makroskopis}
                onChange={(v) => set(i.id, "makroskopis", v)}
                placeholder="Deskripsi makroskopis: ukuran, warna, konsistensi, jumlah potongan..."
              />
            </Field>
            <Field label="Mikroskopis">
              <RichTextEditor
                value={f.mikroskopis}
                onChange={(v) => set(i.id, "mikroskopis", v)}
                placeholder="Gambaran mikroskopis..."
              />
            </Field>
            <Field label="Kesimpulan / diagnosis histopatologi" required>
              <Textarea
                rows={2}
                value={f.kesimpulan}
                onChange={(e) => set(i.id, "kesimpulan", e.target.value)}
              />
            </Field>
            <FormGrid cols={3}>
              <Field label="ICD-O morfologi" hint="mis. 8140/3 (opsional)">
                <Input
                  value={f.icdo_morfologi}
                  onChange={(e) => set(i.id, "icdo_morfologi", e.target.value)}
                  maxLength={6}
                />
              </Field>
              <Field label="ICD-O topografi" hint="mis. C18.7 (opsional)">
                <Input
                  value={f.icdo_topografi}
                  onChange={(e) =>
                    set(i.id, "icdo_topografi", e.target.value.toUpperCase())
                  }
                  maxLength={5}
                />
              </Field>
              <Field label="Catatan">
                <Input
                  value={f.catatan}
                  onChange={(e) => set(i.id, "catatan", e.target.value)}
                />
              </Field>
            </FormGrid>
          </ItemCard>
        );
      })}
      <SaveBar onSave={save} loading={action.isPending} />
    </div>
  );
}

// =============================================================================
// MIKROBIOLOGI
// =============================================================================
type MikroForm = {
  spesimen: string;
  waktu_tanam: string;
  pewarnaan_gram: string;
  hasil_kultur: "" | "TUMBUH" | "TIDAK_TUMBUH" | "KONTAMINASI";
  kesimpulan: string;
  catatan: string;
  isolat: {
    organisme: string;
    jumlah_koloni: string;
    is_esbl: boolean;
    is_mdro: boolean;
    sens: Record<number, { interpretasi: "" | "S" | "I" | "R"; mic: string }>;
  }[];
};
const MIKRO_KOSONG: MikroForm = {
  spesimen: "",
  waktu_tanam: "",
  pewarnaan_gram: "",
  hasil_kultur: "",
  kesimpulan: "",
  catatan: "",
  isolat: [],
};
const SIR: ("S" | "I" | "R")[] = ["S", "I", "R"];
const SIR_STYLE = {
  S: "bg-success text-white",
  I: "bg-warning text-white",
  R: "bg-danger text-white",
} as const;

function fromIsolat(iso: Isolat): MikroForm["isolat"][number] {
  return {
    organisme: iso.organisme,
    jumlah_koloni: iso.jumlah_koloni ?? "",
    is_esbl: Boolean(iso.is_esbl),
    is_mdro: Boolean(iso.is_mdro),
    sens: Object.fromEntries(
      iso.sensitivitas.map((s) => [
        s.antibiotik_id,
        { interpretasi: s.interpretasi, mic: s.mic ?? "" },
      ]),
    ),
  };
}

export function HasilMikroInput({
  order,
  onSaved,
}: {
  order: OrderPenunjang;
  onSaved: () => void;
}) {
  const action = useOrderAction();
  const { data: antibiotik = [] } = useAntibiotik();
  const items = aktifItems(order);
  const [form, setForm] = useSyncedState<Record<number, MikroForm>>(order, () =>
    Object.fromEntries(
      aktifItems(order).map((i) => {
        const h = i.hasil_mikro;
        return [
          i.id,
          h
            ? {
                spesimen: h.spesimen ?? "",
                waktu_tanam: h.waktu_tanam
                  ? h.waktu_tanam.replace(" ", "T").slice(0, 16)
                  : "",
                pewarnaan_gram: h.pewarnaan_gram ?? "",
                hasil_kultur: h.hasil_kultur ?? "",
                kesimpulan: h.kesimpulan ?? "",
                catatan: h.catatan ?? "",
                isolat: h.isolat.map(fromIsolat),
              }
            : { ...MIKRO_KOSONG, isolat: [] },
        ];
      }),
    ),
  );
  const [filterAb, setFilterAb] = useState("");

  const abTampil = useMemo(
    () =>
      antibiotik.filter(
        (a) =>
          !filterAb ||
          `${a.kode} ${a.nama} ${a.golongan ?? ""}`
            .toLowerCase()
            .includes(filterAb.toLowerCase()),
      ),
    [antibiotik, filterAb],
  );
  const update = (id: number, patch: Partial<MikroForm>) =>
    setForm((f) => ({ ...f, [id]: { ...f[id], ...patch } }));
  const updateIsolat = (
    id: number,
    idx: number,
    patch: Partial<MikroForm["isolat"][number]>,
  ) =>
    setForm((f) => ({
      ...f,
      [id]: {
        ...f[id],
        isolat: f[id].isolat.map((x, j) =>
          j === idx ? { ...x, ...patch } : x,
        ),
      },
    }));

  const save = async () => {
    const body = items.map((i) => {
      const f = form[i.id] ?? MIKRO_KOSONG;
      return {
        order_item_id: i.id,
        spesimen: f.spesimen,
        waktu_tanam: f.waktu_tanam || undefined,
        pewarnaan_gram: f.pewarnaan_gram,
        hasil_kultur: f.hasil_kultur || null,
        kesimpulan: f.kesimpulan,
        catatan: f.catatan,
        isolat:
          f.hasil_kultur === "TUMBUH"
            ? f.isolat
                .filter((x) => x.organisme.trim())
                .map((x) => ({
                  organisme: x.organisme.trim(),
                  jumlah_koloni: x.jumlah_koloni,
                  is_esbl: x.is_esbl,
                  is_mdro: x.is_mdro,
                  sensitivitas: Object.entries(x.sens)
                    .filter(([, v]) => v.interpretasi)
                    .map(([abId, v]) => ({
                      antibiotik_id: Number(abId),
                      interpretasi: v.interpretasi,
                      mic: v.mic,
                    })),
                }))
            : [],
      };
    });
    try {
      await action.mutateAsync({
        method: "put",
        path: `/penunjang/order/${order.id}/hasil-mikro`,
        body: { items: body },
      });
      toast.success("Hasil mikrobiologi tersimpan");
      onSaved();
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-4">
      {items.map((i) => {
        const f = form[i.id] ?? MIKRO_KOSONG;
        return (
          <ItemCard key={i.id} item={i}>
            <FormGrid cols={3}>
              <Field label="Spesimen">
                <Select
                  value={f.spesimen}
                  onChange={(e) => update(i.id, { spesimen: e.target.value })}
                  placeholder="— Pilih —"
                  options={[
                    "Darah",
                    "Urin",
                    "Sputum",
                    "Pus",
                    "Swab luka",
                    "Feses",
                    "Cairan otak",
                    "Cairan pleura",
                    "Ujung kateter",
                    "Lainnya",
                  ].map((v) => ({ value: v, label: v }))}
                />
              </Field>
              <Field label="Waktu tanam">
                <Input
                  type="datetime-local"
                  value={f.waktu_tanam}
                  onChange={(e) =>
                    update(i.id, { waktu_tanam: e.target.value })
                  }
                />
              </Field>
              <Field label="Hasil kultur">
                <Select
                  value={f.hasil_kultur}
                  onChange={(e) =>
                    update(i.id, {
                      hasil_kultur: e.target.value as MikroForm["hasil_kultur"],
                    })
                  }
                  placeholder="— Belum —"
                  options={[
                    { value: "TUMBUH", label: "Tumbuh kuman" },
                    { value: "TIDAK_TUMBUH", label: "Tidak tumbuh kuman" },
                    { value: "KONTAMINASI", label: "Kontaminasi" },
                  ]}
                />
              </Field>
            </FormGrid>
            <Field label="Pewarnaan Gram">
              <Textarea
                rows={2}
                value={f.pewarnaan_gram}
                onChange={(e) =>
                  update(i.id, { pewarnaan_gram: e.target.value })
                }
                placeholder="mis. Batang Gram negatif, leukosit +2"
              />
            </Field>

            {f.hasil_kultur === "TUMBUH" && (
              <div className="space-y-4">
                {f.isolat.map((iso, idx) => (
                  <div
                    key={idx}
                    className="space-y-3 rounded-xl border border-border bg-surface-2/40 p-4"
                  >
                    <div className="flex flex-wrap items-end gap-3">
                      <Field
                        label={`Isolat ${idx + 1} — organisme`}
                        className="min-w-64 flex-1"
                      >
                        <Input
                          value={iso.organisme}
                          onChange={(e) =>
                            updateIsolat(i.id, idx, {
                              organisme: e.target.value,
                            })
                          }
                          placeholder="mis. Escherichia coli"
                          list="daftar-organisme"
                        />
                      </Field>
                      <Field label="Jumlah koloni" className="w-44">
                        <Input
                          value={iso.jumlah_koloni}
                          onChange={(e) =>
                            updateIsolat(i.id, idx, {
                              jumlah_koloni: e.target.value,
                            })
                          }
                          placeholder=">10^5 CFU/mL"
                        />
                      </Field>
                      <div className="flex h-10 items-center gap-4">
                        <Checkbox
                          label="ESBL"
                          checked={iso.is_esbl}
                          onChange={(e) =>
                            updateIsolat(i.id, idx, {
                              is_esbl: e.target.checked,
                            })
                          }
                        />
                        <Checkbox
                          label="MDRO"
                          checked={iso.is_mdro}
                          onChange={(e) =>
                            updateIsolat(i.id, idx, {
                              is_mdro: e.target.checked,
                            })
                          }
                        />
                      </div>
                      <Button
                        variant="danger-ghost"
                        size="icon"
                        aria-label="Hapus isolat"
                        onClick={() =>
                          update(i.id, {
                            isolat: f.isolat.filter((_, j) => j !== idx),
                          })
                        }
                      >
                        <Trash2 />
                      </Button>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                        Uji sensitivitas — klik S / I / R
                      </p>
                      <Input
                        className="h-8 w-56"
                        placeholder="Cari antibiotik..."
                        value={filterAb}
                        onChange={(e) => setFilterAb(e.target.value)}
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2 xl:grid-cols-3">
                      {abTampil.map((a) => {
                        const v = iso.sens[a.id] ?? {
                          interpretasi: "",
                          mic: "",
                        };
                        return (
                          <div
                            key={a.id}
                            className="flex items-center gap-2 border-b border-border/60 py-1"
                          >
                            <span
                              className="min-w-0 flex-1 truncate text-sm"
                              title={a.golongan ?? ""}
                            >
                              <b className="tabular mr-1.5 text-xs text-muted">
                                {a.kode}
                              </b>
                              {a.nama}
                            </span>
                            <div
                              className="flex gap-1"
                              role="radiogroup"
                              aria-label={`Interpretasi ${a.nama}`}
                            >
                              {SIR.map((x) => (
                                <button
                                  key={x}
                                  type="button"
                                  role="radio"
                                  aria-checked={v.interpretasi === x}
                                  onClick={() =>
                                    updateIsolat(i.id, idx, {
                                      sens: {
                                        ...iso.sens,
                                        [a.id]: {
                                          ...v,
                                          interpretasi:
                                            v.interpretasi === x ? "" : x,
                                        },
                                      },
                                    })
                                  }
                                  className={cn(
                                    "size-7 rounded-md border text-xs font-bold transition-colors",
                                    v.interpretasi === x
                                      ? `${SIR_STYLE[x]} border-transparent`
                                      : "border-border-strong text-muted hover:bg-surface-2",
                                  )}
                                >
                                  {x}
                                </button>
                              ))}
                            </div>
                            <input
                              aria-label={`MIC ${a.nama}`}
                              value={v.mic}
                              onChange={(e) =>
                                updateIsolat(i.id, idx, {
                                  sens: {
                                    ...iso.sens,
                                    [a.id]: { ...v, mic: e.target.value },
                                  },
                                })
                              }
                              placeholder="MIC"
                              maxLength={20}
                              className="h-7 w-16 rounded-md border border-border-strong bg-surface px-1.5 text-xs"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
                <datalist id="daftar-organisme">
                  {[
                    "Escherichia coli",
                    "Klebsiella pneumoniae",
                    "Pseudomonas aeruginosa",
                    "Acinetobacter baumannii",
                    "Staphylococcus aureus",
                    "Enterococcus faecalis",
                    "Proteus mirabilis",
                    "Enterobacter cloacae",
                    "Streptococcus pneumoniae",
                    "Candida albicans",
                  ].map((o) => (
                    <option key={o} value={o} />
                  ))}
                </datalist>
                <Button
                  variant="outline"
                  size="sm"
                  icon={<Plus />}
                  disabled={f.isolat.length >= 10}
                  onClick={() =>
                    update(i.id, {
                      isolat: [
                        ...f.isolat,
                        {
                          organisme: "",
                          jumlah_koloni: "",
                          is_esbl: false,
                          is_mdro: false,
                          sens: {},
                        },
                      ],
                    })
                  }
                >
                  Tambah isolat
                </Button>
              </div>
            )}
            <FormGrid cols={2}>
              <Field label="Kesimpulan">
                <Textarea
                  rows={2}
                  value={f.kesimpulan}
                  onChange={(e) => update(i.id, { kesimpulan: e.target.value })}
                />
              </Field>
              <Field label="Catatan">
                <Textarea
                  rows={2}
                  value={f.catatan}
                  onChange={(e) => update(i.id, { catatan: e.target.value })}
                />
              </Field>
            </FormGrid>
          </ItemCard>
        );
      })}
      <SaveBar onSave={save} loading={action.isPending} />
    </div>
  );
}

// =============================================================================
// ENDOSKOPI
// =============================================================================
type EndoForm = {
  prosedur: string;
  indikasi: string;
  sedasi: string;
  temuan: TemuanEndoskopi[];
  kesimpulan: string;
  saran: string;
};
const ENDO_KOSONG: EndoForm = {
  prosedur: "",
  indikasi: "",
  sedasi: "",
  temuan: [],
  kesimpulan: "",
  saran: "",
};
const LOKASI_ENDO = [
  "Esofagus",
  "Gaster — kardia",
  "Gaster — fundus",
  "Gaster — korpus",
  "Gaster — antrum",
  "Pilorus",
  "Duodenum",
  "Ileum terminal",
  "Sekum",
  "Kolon asendens",
  "Kolon transversum",
  "Kolon desendens",
  "Kolon sigmoid",
  "Rektum",
  "Anus",
];

export function HasilEndoskopiInput({
  order,
  onSaved,
}: {
  order: OrderPenunjang;
  onSaved: () => void;
}) {
  const action = useOrderAction();
  const confirm = useConfirm();
  const items = aktifItems(order);
  const [form, setForm] = useSyncedState<Record<number, EndoForm>>(order, () =>
    Object.fromEntries(
      aktifItems(order).map((i) => {
        const h = i.hasil_endoskopi;
        return [
          i.id,
          h
            ? {
                prosedur: h.prosedur ?? "",
                indikasi: h.indikasi ?? "",
                sedasi: h.sedasi ?? "",
                // Draf tanpa temuan tetap menampilkan satu baris kosong siap diisi.
                temuan: h.temuan?.length ? h.temuan : [{ lokasi: "", temuan: "" }],
                kesimpulan: h.kesimpulan ?? "",
                saran: h.saran ?? "",
              }
            : { ...ENDO_KOSONG, temuan: [{ lokasi: "", temuan: "" }] },
        ];
      }),
    ),
  );
  const [biopsi, setBiopsi] = useState<{
    itemId: number;
    layananId: string;
  } | null>(null);
  const layananPA = useQuery({
    queryKey: ["layanan-options", "PA"],
    queryFn: () =>
      api.get<Option<number>[]>("/master/layanan/options", { kategori: "PA" }),
    staleTime: 10 * 60_000,
    enabled: biopsi !== null,
  });

  const update = (id: number, patch: Partial<EndoForm>) =>
    setForm((f) => ({ ...f, [id]: { ...f[id], ...patch } }));

  const save = async () => {
    try {
      const body = items.map((i) => {
        const f = form[i.id] ?? ENDO_KOSONG;
        return {
          order_item_id: i.id,
          ...f,
          temuan: f.temuan.filter((t) => t.lokasi.trim()),
        };
      });
      await action.mutateAsync({
        method: "put",
        path: `/penunjang/order/${order.id}/hasil-endoskopi`,
        body: { items: body },
      });
      toast.success("Hasil endoskopi tersimpan");
      onSaved();
    } catch (e) {
      toastGagal(e);
    }
  };

  const kirimBiopsi = async () => {
    if (!biopsi?.layananId) return toast.error("Pilih jenis pemeriksaan PA");
    if (
      !(await confirm({
        title: "Kirim biopsi ke Patologi Anatomi?",
        description:
          "Order PA baru dibuat untuk kunjungan ini dan muncul di worklist Patologi Anatomi.",
      }))
    )
      return;
    try {
      const r = await api.post<{ biopsi: { no_order: string } }>(
        `/penunjang/order/${order.id}/biopsi`,
        { order_item_id: biopsi.itemId, layanan_id: Number(biopsi.layananId) },
      );
      toast.success(`Order PA ${r.biopsi.no_order} dibuat`);
      setBiopsi(null);
      onSaved();
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-4">
      {items.map((i) => {
        const f = form[i.id] ?? ENDO_KOSONG;
        const sudahBiopsi = Boolean(i.hasil_endoskopi?.biopsi_order_id);
        return (
          <ItemCard key={i.id} item={i}>
            <FormGrid cols={3}>
              <Field label="Prosedur">
                <Input
                  value={f.prosedur}
                  onChange={(e) => update(i.id, { prosedur: e.target.value })}
                  placeholder={i.layanan_nama}
                />
              </Field>
              <Field label="Indikasi">
                <Input
                  value={f.indikasi}
                  onChange={(e) => update(i.id, { indikasi: e.target.value })}
                />
              </Field>
              <Field label="Sedasi">
                <Input
                  value={f.sedasi}
                  onChange={(e) => update(i.id, { sedasi: e.target.value })}
                  placeholder="mis. Propofol IV"
                />
              </Field>
            </FormGrid>
            <div className="space-y-3">
              <p className="text-sm font-semibold">Temuan per lokasi</p>
              {f.temuan.map((t, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 gap-3 rounded-xl border border-border p-3 md:grid-cols-[220px_1fr_auto]"
                >
                  <Input
                    aria-label="Lokasi"
                    value={t.lokasi}
                    onChange={(e) =>
                      update(i.id, {
                        temuan: f.temuan.map((x, j) =>
                          j === idx ? { ...x, lokasi: e.target.value } : x,
                        ),
                      })
                    }
                    placeholder="Lokasi"
                    list="lokasi-endo"
                  />
                  <RichTextEditor
                    value={t.temuan}
                    onChange={(v) =>
                      update(i.id, {
                        temuan: f.temuan.map((x, j) =>
                          j === idx ? { ...x, temuan: v } : x,
                        ),
                      })
                    }
                    placeholder="Deskripsi temuan..."
                  />
                  <Button
                    variant="danger-ghost"
                    size="icon"
                    aria-label="Hapus temuan"
                    onClick={() =>
                      update(i.id, {
                        temuan: f.temuan.filter((_, j) => j !== idx),
                      })
                    }
                  >
                    <Trash2 />
                  </Button>
                </div>
              ))}
              <datalist id="lokasi-endo">
                {LOKASI_ENDO.map((l) => (
                  <option key={l} value={l} />
                ))}
              </datalist>
              <Button
                variant="outline"
                size="sm"
                icon={<Plus />}
                onClick={() =>
                  update(i.id, {
                    temuan: [...f.temuan, { lokasi: "", temuan: "" }],
                  })
                }
              >
                Tambah temuan
              </Button>
            </div>
            <FormGrid cols={2}>
              <Field label="Kesimpulan" required>
                <Textarea
                  rows={2}
                  value={f.kesimpulan}
                  onChange={(e) => update(i.id, { kesimpulan: e.target.value })}
                />
              </Field>
              <Field label="Saran">
                <Textarea
                  rows={2}
                  value={f.saran}
                  onChange={(e) => update(i.id, { saran: e.target.value })}
                />
              </Field>
            </FormGrid>
            <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
              {sudahBiopsi ? (
                <Badge tone="success">
                  <Microscope className="size-3" /> Biopsi sudah dikirim ke
                  Patologi Anatomi
                </Badge>
              ) : biopsi?.itemId === i.id ? (
                <>
                  <Select
                    className="w-72"
                    value={biopsi.layananId}
                    onChange={(e) =>
                      setBiopsi({ itemId: i.id, layananId: e.target.value })
                    }
                    placeholder={
                      layananPA.isLoading
                        ? "Memuat..."
                        : "— Jenis pemeriksaan PA —"
                    }
                    options={layananPA.data ?? []}
                  />
                  <Button size="sm" onClick={kirimBiopsi}>
                    Kirim
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setBiopsi(null)}
                  >
                    Batal
                  </Button>
                </>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<Microscope />}
                  onClick={() => setBiopsi({ itemId: i.id, layananId: "" })}
                >
                  Kirim biopsi ke Patologi Anatomi
                </Button>
              )}
            </div>
          </ItemCard>
        );
      })}
      <Alert tone="info">
        Unggah foto/video endoskopi di bagian Lampiran — gambar dapat diperbesar
        & diberi keterangan.
      </Alert>
      <SaveBar onSave={save} loading={action.isPending} />
    </div>
  );
}
