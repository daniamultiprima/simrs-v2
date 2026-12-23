"use client";

/**
 * FORMULARIUM RS & KESELAMATAN OBAT (P1-10, P2-20) — tab:
 *   Obat & formularium : status formularium RS + restriksi (spesialis, indikasi, ICD-10, jumlah, layanan)
 *                        dan atribut keselamatan (LASA, tall-man, high-alert, ATC, AWaRe, DDD, kelas alergi)
 *   Pasangan LASA      : pasangan obat nama/ucapan/kemasan mirip (kedua obat otomatis ditandai LASA)
 *   Kebijakan          : PPRA (Watch wajib persetujuan, dosis awal darurat), formularium ketat & tahan dosis > maksimum
 *   Serah obat         : syarat penyerahan obat RJ/IGD/pulang/bebas per penjamin (setelah lunas / deposit)
 *   Referensi alergen  : alergen berkode (KFA/ATC/SNOMED) & kelas reaksi silang (CDSS alergi)
 *
 * Peringatan yang dihasilkan aturan ini muncul saat dokter menulis resep (panel resep RME) — lihat
 * backend modules/farmasi-klinis/keselamatan.service.js.
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { BookOpen, Download, Gavel, Link2, Pill, Plus, Printer, ShieldAlert, ShieldCheck, Trash2, Wallet } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Switch, Textarea } from "@/components/ui/input";
import { AngkaInput, TanggalInput } from "@/components/ui/standar-input";
import { normalIcd10, validAtc } from "@/lib/standar";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { ReferensiAlergiTab } from "./referensi-alergi-tab";
import {
  AWARE,
  DDD_RUTE,
  DDD_SATUAN,
  JENIS_LASA,
  LAYANAN,
  STATUS_FORMULARIUM,
  SYARAT_SERAH,
  useFkMutation,
  useFormulariumRs,
  useKebijakan,
  useLasa,
  useObatKeselamatan,
  useSerahObat,
  type Aware,
  type FormulariumRs,
  type JenisLasa,
  type Kebijakan,
  type Layanan,
  type ObatKeselamatan,
  type PenjaminSerah,
  type StatusFormularium,
  type SyaratSerah,
} from "./api";
import { NamaObat, ObatBadges, ringkasRestriksi } from "./shared";

const bukaCetak = (path: string) => window.open(path, "_blank", "noopener");
/** "A41, J18.9 ; K35" → ["A41","J18.9","K35"] */
const daftar = (s: string) => s.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
const dddTeks = (o: Pick<ObatKeselamatan, "ddd_nilai" | "ddd_satuan" | "ddd_rute">) => (o.ddd_nilai != null ? `${angka(o.ddd_nilai, 4)} ${o.ddd_satuan ?? ""} ${o.ddd_rute ?? ""}`.trim() : "—");

// =============================================================================
// DRAWER OBAT: status formularium + atribut keselamatan
// =============================================================================
type FormAtribut = { lasa: boolean; high_alert: boolean; nama_tallman: string; atc_kode: string; kelas_alergi: string; aware: string; ddd_nilai: number | ""; ddd_satuan: string; ddd_rute: string; kandungan_ddd: number | "" };
type FormStatus = { status: StatusFormularium | ""; spesialis: string; indikasi: string; icd: string; maks_qty: number | ""; maks_hari: number | ""; layanan: Layanan[]; catatan: string; sk_nomor: string; berlaku_mulai: string };

const numOrEmpty = (v: number | string | null | undefined): number | "" => (v === null || v === undefined || v === "" ? "" : Number(v));
const kosongNull = (v: string) => (v.trim() ? v.trim() : null);
const angkaNull = (v: number | "") => (v === "" || Number.isNaN(v) ? null : v);

function AtributForm({ o, boleh, onSaved }: { o: ObatKeselamatan; boleh: boolean; onSaved: () => void }) {
  const [f, setF] = useState<FormAtribut>({
    lasa: Boolean(o.lasa),
    high_alert: Boolean(o.high_alert),
    nama_tallman: o.nama_tallman ?? "",
    atc_kode: o.atc_kode ?? "",
    kelas_alergi: o.kelas_alergi ?? "",
    aware: o.aware ?? "",
    ddd_nilai: numOrEmpty(o.ddd_nilai),
    ddd_satuan: o.ddd_satuan ?? "",
    ddd_rute: o.ddd_rute ?? "",
    kandungan_ddd: numOrEmpty(o.kandungan_ddd),
  });
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (p: Partial<FormAtribut>) => setF((x) => ({ ...x, ...p }));
  const simpan = useFkMutation((body: Record<string, unknown>) => api.patch(`/farmasi-klinis/obat/${o.id}`, body));
  const kirim = async () => {
    const e: Record<string, string> = {};
    if (f.ddd_nilai !== "" && !f.ddd_satuan) e.ddd_satuan = "Satuan DDD wajib diisi";
    if (f.ddd_nilai !== "" && !f.ddd_rute) e.ddd_rute = "Rute DDD wajib diisi";
    if (f.atc_kode.trim() && !validAtc(f.atc_kode)) e.atc_kode = "Kode ATC WHO tingkat 1–5, mis. J01CA04 (J, J01, J01C, J01CA, J01CA04)";
    // Teks tidak valid (NaN) dulu diam-diam dikirim null (= nilai lama terhapus).
    if (Number.isNaN(f.ddd_nilai)) e.ddd_nilai = "Angka tidak valid (contoh 1,5 atau 0,015)";
    if (Number.isNaN(f.kandungan_ddd)) e.kandungan_ddd = "Angka tidak valid (contoh 500 atau 0,5)";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await simpan.mutateAsync({
        lasa: f.lasa,
        high_alert: f.high_alert,
        nama_tallman: kosongNull(f.nama_tallman),
        atc_kode: f.atc_kode.trim() ? f.atc_kode.trim().toUpperCase() : null,
        kelas_alergi: kosongNull(f.kelas_alergi),
        aware: f.aware || null,
        ddd_nilai: angkaNull(f.ddd_nilai),
        ddd_satuan: f.ddd_satuan || null,
        ddd_rute: f.ddd_rute || null,
        kandungan_ddd: angkaNull(f.kandungan_ddd),
      });
      toast.success(`Atribut keselamatan ${o.nama} disimpan`);
      onSaved();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <FormSection title="Atribut keselamatan obat" description="Dipakai CDSS resep, eMAR, etiket, label UDD, dan laporan PPRA (DDD).">
      <div className="flex flex-wrap gap-6">
        <Switch checked={f.high_alert} onChange={(v) => set({ high_alert: v })} label="High-alert (verifikasi ganda)" disabled={!boleh} />
        <Switch checked={f.lasa} onChange={(v) => set({ lasa: v })} label="LASA / NORUM" disabled={!boleh} />
      </div>
      <FormGrid cols={2}>
        <Field label="Nama tall-man lettering" error={err.nama_tallman} hint={`Huruf kapital pembeda, mis. hidrOKSIzin. Nama: ${o.nama}`}>
          <Input value={f.nama_tallman} onChange={(e) => set({ nama_tallman: e.target.value })} maxLength={200} placeholder={o.nama} disabled={!boleh} />
        </Field>
        <Field label="Kode ATC (WHO)" error={err.atc_kode} hint="Level 5, mis. J01CA04">
          <Input value={f.atc_kode} onChange={(e) => set({ atc_kode: e.target.value.toUpperCase() })} maxLength={10} className="font-mono" disabled={!boleh} />
        </Field>
        <Field label="Kelas alergi / reaksi silang" error={err.kelas_alergi} hint={o.kelas_alergi_efektif && !o.kelas_alergi ? `Saat ini diturunkan dari ATC: ${o.kelas_alergi_efektif}` : "Kosongkan untuk diturunkan dari ATC (mis. PENISILIN)"}>
          <Input value={f.kelas_alergi} onChange={(e) => set({ kelas_alergi: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_") })} maxLength={40} placeholder={o.kelas_alergi_efektif ?? ""} disabled={!boleh} />
        </Field>
        <Field label="Kategori AWaRe (antibiotik)" error={err.aware}>
          <Select value={f.aware} onChange={(e) => set({ aware: e.target.value })} disabled={!boleh} placeholder="— Bukan antibiotik / belum dikategorikan —" options={(Object.keys(AWARE) as Aware[]).map((k) => ({ value: k, label: `${AWARE[k].label} — ${AWARE[k].ket}` }))} />
        </Field>
      </FormGrid>
      <FormGrid cols={4}>
        <Field label="DDD WHO" error={err.ddd_nilai}>
          <AngkaInput value={f.ddd_nilai} onChange={(v) => set({ ddd_nilai: v })} disabled={!boleh} />
        </Field>
        <Field label="Satuan DDD" error={err.ddd_satuan}>
          <Select value={f.ddd_satuan} onChange={(e) => set({ ddd_satuan: e.target.value })} disabled={!boleh} placeholder="—" options={DDD_SATUAN.map((s) => ({ value: s, label: s }))} />
        </Field>
        <Field label="Rute DDD" error={err.ddd_rute}>
          <Select value={f.ddd_rute} onChange={(e) => set({ ddd_rute: e.target.value })} disabled={!boleh} placeholder="—" options={Object.entries(DDD_RUTE).map(([value, label]) => ({ value, label }))} />
        </Field>
        <Field label="Isi per satuan obat" error={err.kandungan_ddd} hint={`Dalam satuan DDD per 1 ${o.satuan}. Kosong = dari kekuatan (${o.kekuatan ?? "-"})`}>
          <AngkaInput value={f.kandungan_ddd} onChange={(v) => set({ kandungan_ddd: v })} disabled={!boleh} />
        </Field>
      </FormGrid>
      {boleh && (
        <div className="flex justify-end">
          <Button icon={<ShieldCheck />} loading={simpan.isPending} onClick={kirim}>
            Simpan atribut
          </Button>
        </div>
      )}
    </FormSection>
  );
}

function StatusForm({ o, fr, boleh, onSaved }: { o: ObatKeselamatan; fr: FormulariumRs | undefined; boleh: boolean; onSaved: () => void }) {
  const confirm = useConfirm();
  const awal = (): FormStatus => ({
    status: o.formularium_status ?? "",
    spesialis: (o.restriksi_spesialis ?? []).join(", "),
    indikasi: o.restriksi_indikasi ?? "",
    icd: (o.restriksi_icd ?? []).join(", "),
    maks_qty: numOrEmpty(o.maks_qty_resep),
    maks_hari: numOrEmpty(o.maks_hari),
    layanan: o.hanya_layanan ?? [],
    catatan: o.formularium_catatan ?? "",
    sk_nomor: fr?.sk_nomor ?? "",
    berlaku_mulai: fr?.berlaku_mulai ?? "",
  });
  const [f, setF] = useState<FormStatus>(awal);
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (p: Partial<FormStatus>) => setF((x) => ({ ...x, ...p }));
  const simpan = useFkMutation((body: Record<string, unknown>) => api.put(`/farmasi-klinis/formularium/${o.id}`, body));
  const hapus = useFkMutation(() => api.delete(`/farmasi-klinis/formularium/${o.id}`));
  const res = f.status === "RESTRIKSI";

  const kirim = async () => {
    if (!f.status) return setErr({ status: "Status wajib dipilih" });
    if (res) {
      // "E119" / "e11.9" → "E11.9" (normalIcd10); awalan kategori "A41" tetap.
      const salahIcd = daftar(f.icd).filter((x) => normalIcd10(x) === null);
      if (salahIcd.length) return setErr({ restriksi_icd: `Kode ICD-10 tidak dikenali: ${salahIcd.join(", ")} (contoh A41, J18.9, E119)` });
      if (Number.isNaN(f.maks_qty)) return setErr({ maks_qty_resep: "Angka tidak valid (contoh 30 atau 2,5)" });
      if (Number.isNaN(f.maks_hari)) return setErr({ maks_hari: "Angka bulat tidak valid" });
    }
    const body = {
      status: f.status,
      restriksi_spesialis: res ? daftar(f.spesialis) : null,
      restriksi_indikasi: res ? kosongNull(f.indikasi) : null,
      restriksi_icd: res ? daftar(f.icd).map((x) => normalIcd10(x) ?? x.toUpperCase()) : null,
      maks_qty_resep: res ? angkaNull(f.maks_qty) : null,
      maks_hari: res ? angkaNull(f.maks_hari) : null,
      hanya_layanan: res ? f.layanan : null,
      catatan: kosongNull(f.catatan),
      sk_nomor: kosongNull(f.sk_nomor),
      berlaku_mulai: f.berlaku_mulai || null,
    };
    if (res && !body.restriksi_spesialis?.length && !body.restriksi_icd?.length && !body.hanya_layanan?.length && !body.restriksi_indikasi && body.maks_qty_resep == null) {
      return setErr({ restriksi_indikasi: "Status RESTRIKSI wajib memiliki minimal satu aturan restriksi" });
    }
    setErr({});
    try {
      await simpan.mutateAsync(body);
      toast.success(`Status formularium ${o.nama} disimpan`);
      onSaved();
    } catch (x) {
      // Galat array per elemen (restriksi_icd.0) → tampilkan di kolom induk.
      toastGagal(x, { setFields: (fl) => setErr(Object.fromEntries(Object.entries(fl).map(([k, v]) => [k.split(".")[0], v]))) });
    }
  };
  const keluarkan = async () => {
    if (!(await confirm({ title: `Keluarkan ${o.nama} dari daftar formularium?`, description: "Status kembali 'belum ditetapkan'. Bila kebijakan formularium ketat aktif, obat ini akan diperingatkan saat diresepkan.", tone: "danger", confirmText: "Keluarkan" }))) return;
    try {
      await hapus.mutateAsync(undefined);
      toast.success("Dikeluarkan dari formularium");
      onSaved();
    } catch (x) {
      toastGagal(x);
    }
  };

  return (
    <FormSection title="Status Formularium RS" description="Ditetapkan Komite/Tim Farmasi & Terapi (Permenkes 72/2016). Pelanggaran restriksi menahan resep sampai dokter menuliskan alasan klinis.">
      <FormGrid cols={2}>
        <Field label="Status" required error={err.status}>
          <Select
            value={f.status}
            onChange={(e) => set({ status: e.target.value as FormStatus["status"] })}
            disabled={!boleh}
            placeholder="— Belum ditetapkan —"
            options={(Object.keys(STATUS_FORMULARIUM) as StatusFormularium[]).map((k) => ({ value: k, label: STATUS_FORMULARIUM[k].label }))}
          />
        </Field>
        <Field label="Catatan / alternatif" error={err.catatan}>
          <Input value={f.catatan} onChange={(e) => set({ catatan: e.target.value })} maxLength={500} disabled={!boleh} placeholder={f.status === "NON_FORMULARIUM" ? "mis. Gunakan loratadin (formularium)" : ""} />
        </Field>
      </FormGrid>
      {res && (
        <div className="space-y-4 rounded-xl border border-warning/30 bg-warning-soft/30 p-4">
          <p className="text-sm font-semibold">Aturan restriksi (minimal satu)</p>
          <FormGrid cols={2}>
            <Field label="Hanya untuk dokter spesialis" error={err.restriksi_spesialis} hint="Pisahkan dengan koma, mis. Penyakit Dalam, Anak. Dicocokkan dengan spesialisasi dokter.">
              <Input value={f.spesialis} onChange={(e) => set({ spesialis: e.target.value })} disabled={!boleh} />
            </Field>
            <Field label="Diagnosis yang memenuhi (awalan ICD-10)" error={err.restriksi_icd} hint="Pisahkan dengan koma, mis. A41, J18, E11.9 (E119 diterima)">
              <Input value={f.icd} onChange={(e) => set({ icd: e.target.value.toUpperCase() })} className="font-mono" disabled={!boleh} />
            </Field>
            <Field label="Indikasi yang disetujui KFT" error={err.restriksi_indikasi} hint="Bila diisi, dokter wajib menuliskan indikasi pada item resep.">
              <Textarea rows={2} value={f.indikasi} onChange={(e) => set({ indikasi: e.target.value })} maxLength={500} disabled={!boleh} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Maks. jumlah per resep" error={err.maks_qty_resep}>
                <AngkaInput value={f.maks_qty} onChange={(v) => set({ maks_qty: v })} trailing={o.satuan} disabled={!boleh} />
              </Field>
              <Field label="Maks. lama pemberian" error={err.maks_hari}>
                <AngkaInput bulat value={f.maks_hari} onChange={(v) => set({ maks_hari: v })} trailing="hari" disabled={!boleh} />
              </Field>
            </div>
          </FormGrid>
          <Field label="Hanya untuk layanan" error={err.hanya_layanan} hint="Kosong = semua layanan">
            <div className="flex flex-wrap gap-4">
              {(Object.keys(LAYANAN) as Layanan[]).map((l) => (
                <Checkbox key={l} label={LAYANAN[l]} checked={f.layanan.includes(l)} disabled={!boleh} onChange={(e) => set({ layanan: e.target.checked ? [...f.layanan, l] : f.layanan.filter((x) => x !== l) })} />
              ))}
            </div>
          </Field>
        </div>
      )}
      <FormGrid cols={2}>
        <Field label="Nomor SK penetapan" error={err.sk_nomor}>
          <Input value={f.sk_nomor} onChange={(e) => set({ sk_nomor: e.target.value })} maxLength={80} disabled={!boleh} />
        </Field>
        <Field label="Berlaku mulai" error={err.berlaku_mulai}>
          <TanggalInput value={f.berlaku_mulai} onChange={(v) => set({ berlaku_mulai: v })} disabled={!boleh} />
        </Field>
      </FormGrid>
      {boleh && (
        <div className="flex flex-wrap justify-end gap-2">
          {o.formularium_status && (
            <Button variant="danger-ghost" icon={<Trash2 />} loading={hapus.isPending} onClick={keluarkan}>
              Keluarkan dari formularium
            </Button>
          )}
          <Button icon={<BookOpen />} loading={simpan.isPending} onClick={kirim}>
            Simpan status
          </Button>
        </div>
      )}
    </FormSection>
  );
}

function ObatDrawer({ obat, onClose }: { obat: ObatKeselamatan | null; onClose: () => void }) {
  const { can } = useAuth();
  // No. SK & tanggal berlaku hanya ada di /formularium → ambil baris obat ini sebelum form diisi.
  const detail = useFormulariumRs({ q: obat?.kode }, Boolean(obat?.formularium_status));
  const fr = detail.data?.find((x) => x.barang_id === obat?.id);
  return (
    <Drawer
      open={obat !== null}
      onOpenChange={(o) => !o && onClose()}
      width="max-w-3xl"
      title={obat ? <NamaObat o={obat} /> : "Obat"}
      description={obat ? [obat.kode, obat.nama_generik, [obat.bentuk, obat.kekuatan].filter(Boolean).join(" "), obat.satuan].filter(Boolean).join(" · ") : undefined}
    >
      {obat && (
        <div className="space-y-8">
          <div className="flex flex-wrap items-center gap-2">
            {obat.formularium_status ? <StatusBadge status={obat.formularium_status} map={STATUS_FORMULARIUM} /> : <Badge>Belum ditetapkan</Badge>}
            {obat.is_fornas ? <Badge tone="primary">FORNAS</Badge> : <Badge>Non-FORNAS</Badge>}
            <ObatBadges o={obat} />
          </div>
          {/* key: form diisi ulang dari data terbaru setelah simpan (list dimuat ulang → objek baru). */}
          {obat.formularium_status && detail.isLoading ? (
            <Spinner />
          ) : (
            <StatusForm key={`s${obat.id}-${fr?.updated_at ?? ""}`} o={obat} fr={fr} boleh={can("formularium.kelola")} onSaved={onClose} />
          )}
          <AtributForm key={`a${obat.id}`} o={obat} boleh={can("formularium.kelola", "ppra.kelola", "cdss.kelola")} onSaved={onClose} />
        </div>
      )}
    </Drawer>
  );
}

function ObatTab() {
  const [f, setF] = useUrlState({ q: "", status: "", aware: "", lasa: "", antibiotik: "", page: "1" });
  const { data, isLoading, error, refetch } = useObatKeselamatan({ q: f.q, status: f.status, aware: f.aware, lasa: f.lasa, antibiotik: f.antibiotik, page: Number(f.page) || 1, limit: 25 });
  const [pilih, setPilih] = useState<ObatKeselamatan | null>(null);
  const columns: Column<ObatKeselamatan>[] = [
    {
      key: "obat",
      header: "Obat",
      cell: (o) => (
        <div className="min-w-0">
          <p className="font-semibold">
            <NamaObat o={o} /> {o.kekuatan && <span className="font-normal text-muted">{o.kekuatan}</span>}
          </p>
          <p className="text-xs text-muted">{[o.kode, o.nama_generik, o.bentuk].filter(Boolean).join(" · ")}</p>
          <ObatBadges o={o} className="mt-1" />
        </div>
      ),
    },
    { key: "atc", header: "ATC / kelas alergi", hideOnMobile: true, cell: (o) => <div className="text-xs"><p className="font-mono">{o.atc_kode ?? "—"}</p><p className="text-muted">{o.kelas_alergi_efektif ?? ""}</p></div> },
    { key: "ddd", header: "DDD WHO", hideOnMobile: true, cell: (o) => <span className="text-xs">{dddTeks(o)}</span> },
    {
      key: "status",
      header: "Formularium RS",
      cell: (o) => (
        <div className="space-y-1">
          {o.formularium_status ? <StatusBadge status={o.formularium_status} map={STATUS_FORMULARIUM} /> : <Badge>Belum ditetapkan</Badge>}
          {o.formularium_status === "RESTRIKSI" && <p className="max-w-xs text-xs text-muted">{ringkasRestriksi(o).join(" · ")}</p>}
          {o.formularium_status === "NON_FORMULARIUM" && o.formularium_catatan && <p className="max-w-xs text-xs text-muted">{o.formularium_catatan}</p>}
        </div>
      ),
    },
  ];
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-4">
        <SearchInput value={f.q} onChange={(q) => setF({ q, page: "1" })} placeholder="Nama / generik / kode / ATC" className="w-full sm:w-72" shortcut={false} />
        <Select
          className="w-full sm:w-48"
          aria-label="Status formularium"
          value={f.status}
          onChange={(e) => setF({ status: e.target.value, page: "1" })}
          placeholder="Semua status"
          options={[...(Object.keys(STATUS_FORMULARIUM) as StatusFormularium[]).map((k) => ({ value: k, label: STATUS_FORMULARIUM[k].label })), { value: "BELUM", label: "Belum ditetapkan" }]}
        />
        <Select className="w-full sm:w-40" aria-label="AWaRe" value={f.aware} onChange={(e) => setF({ aware: e.target.value, page: "1" })} placeholder="Semua AWaRe" options={(Object.keys(AWARE) as Aware[]).map((k) => ({ value: k, label: AWARE[k].label }))} />
        <Checkbox label="LASA" checked={f.lasa === "1"} onChange={(e) => setF({ lasa: e.target.checked ? "1" : "", page: "1" })} />
        <Checkbox label="Antibiotik" checked={f.antibiotik === "1"} onChange={(e) => setF({ antibiotik: e.target.checked ? "1" : "", page: "1" })} />
      </div>
      <DataTable
        columns={columns}
        rows={data?.data}
        rowKey={(o) => o.id}
        loading={isLoading}
        error={error ? errorMessage(error) : null}
        onRetry={() => refetch()}
        onRowClick={setPilih}
        empty={<EmptyState icon={<Pill />} title="Tidak ada obat yang cocok" />}
      />
      <Pagination meta={data?.meta} onPageChange={(p) => setF({ page: String(p) })} className="border-t border-border p-4" />
      <ObatDrawer obat={pilih} onClose={() => setPilih(null)} />
    </Card>
  );
}

// =============================================================================
// PASANGAN LASA
// =============================================================================
function LasaTab() {
  const { can } = useAuth();
  const boleh = can("formularium.kelola", "cdss.kelola");
  const confirm = useConfirm();
  const { data = [], isLoading, error, refetch } = useLasa();
  const [buka, setBuka] = useState(false);
  const [f, setF] = useState<{ a: number | null; b: number | null; jenis: JenisLasa; catatan: string }>({ a: null, b: null, jenis: "NAMA_MIRIP", catatan: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const tambah = useFkMutation((body: object) => api.post("/farmasi-klinis/lasa", body));
  const hapus = useFkMutation((id: number) => api.delete(`/farmasi-klinis/lasa/${id}`));
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!f.a) e.barang_a = "Obat pertama wajib dipilih";
    if (!f.b) e.barang_b = "Obat kedua wajib dipilih";
    if (f.a && f.a === f.b) e.barang_b = "Pilih dua obat yang berbeda";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await tambah.mutateAsync({ barang_a: f.a, barang_b: f.b, jenis: f.jenis, catatan: kosongNull(f.catatan) });
      toast.success("Pasangan LASA dicatat — kedua obat ditandai LASA");
      setBuka(false);
      setF({ a: null, b: null, jenis: "NAMA_MIRIP", catatan: "" });
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  const columns: Column<(typeof data)[number]>[] = [
    { key: "a", header: "Obat A", cell: (l) => <span className="font-semibold">{l.tallman_a || l.nama_a} <span className="font-normal text-muted">{l.kekuatan_a}</span></span> },
    { key: "b", header: "Obat B", cell: (l) => <span className="font-semibold">{l.tallman_b || l.nama_b} <span className="font-normal text-muted">{l.kekuatan_b}</span></span> },
    { key: "jenis", header: "Kemiripan", cell: (l) => <Badge tone="warning">{JENIS_LASA[l.jenis]}</Badge> },
    { key: "catatan", header: "Catatan", hideOnMobile: true, cell: (l) => l.catatan ?? "—" },
    { key: "tgl", header: "Dicatat", hideOnMobile: true, cell: (l) => tanggal(l.created_at) },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (l) =>
        boleh ? (
          <Button
            size="icon-sm"
            variant="danger-ghost"
            aria-label="Hapus pasangan"
            onClick={async (e) => {
              e.stopPropagation();
              if (!(await confirm({ title: `Hapus pasangan LASA ${l.nama_a} – ${l.nama_b}?`, description: "Penanda LASA pada masing-masing obat tidak otomatis dihapus — ubah di tab Obat bila perlu.", tone: "danger", confirmText: "Hapus" }))) return;
              try {
                await hapus.mutateAsync(l.id);
                toast.success("Pasangan LASA dihapus");
              } catch (x) {
                toastGagal(x);
              }
            }}
          >
            <Trash2 />
          </Button>
        ) : null,
    },
  ];
  return (
    <Card padded={false}>
      <CardHeader
        className="p-4"
        title="Pasangan obat LASA / NORUM"
        description="Look-Alike Sound-Alike (SKP 3). Dokter mendapat peringatan bila kedua obat pasangan ada dalam satu resep."
        icon={<Link2 />}
        actions={boleh && <Button size="sm" icon={<Plus />} onClick={() => setBuka(true)}>Tambah pasangan</Button>}
      />
      <DataTable columns={columns} rows={data} rowKey={(l) => l.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} empty={<EmptyState icon={<Link2 />} title="Belum ada pasangan LASA" />} />
      <Modal
        open={buka}
        onOpenChange={setBuka}
        title="Tambah pasangan LASA"
        onSubmit={simpan}
        footer={
          <>
            <Button variant="ghost" onClick={() => setBuka(false)}>Batal</Button>
            <Button type="submit" loading={tambah.isPending}>Simpan</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Obat pertama" required error={err.barang_a}>
            <Combobox<number> endpoint="/master/barang/options" params={{ jenis: "OBAT" }} value={f.a} onChange={(v) => setF({ ...f, a: v })} placeholder="Cari obat" />
          </Field>
          <Field label="Obat kedua" required error={err.barang_b}>
            <Combobox<number> endpoint="/master/barang/options" params={{ jenis: "OBAT" }} value={f.b} onChange={(v) => setF({ ...f, b: v })} placeholder="Cari obat" />
          </Field>
          <Field label="Jenis kemiripan">
            <Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value as JenisLasa })} options={(Object.keys(JENIS_LASA) as JenisLasa[]).map((k) => ({ value: k, label: JENIS_LASA[k] }))} />
          </Field>
          <Field label="Catatan" error={err.catatan}>
            <Input value={f.catatan} onChange={(e) => setF({ ...f, catatan: e.target.value })} maxLength={255} placeholder="mis. kemasan vial serupa" />
          </Field>
        </div>
      </Modal>
    </Card>
  );
}

// =============================================================================
// KEBIJAKAN
// =============================================================================
const KEBIJAKAN_INFO: { key: keyof Kebijakan; label: string; ket: string }[] = [
  { key: "ppra_watch_wajib_setuju", label: "Antibiotik Watch wajib persetujuan Tim PPRA", ket: "Bawaan: hanya kelompok Reserve. Aktifkan bila RS memperketat penggunaan kelompok Watch (mis. karbapenem dikategorikan Watch di formularium lokal)." },
  { key: "ppra_darurat_izinkan", label: "Izinkan dosis awal darurat sebelum keputusan PPRA", ket: "Permintaan bertanda darurat yang masih menunggu (≤ 24 jam) boleh dipakai untuk meresepkan dosis awal; peringatan mayor tercatat." },
  { key: "formularium_ketat", label: "Formularium ketat", ket: "Obat yang belum ditetapkan statusnya dianggap di luar formularium — resep ditahan sampai dokter menuliskan alasan." },
  { key: "cdss_tahan_dosis_maks", label: "Tahan resep dengan dosis melebihi batas maksimum", ket: "Bawaan: aktif. Dosis per kali / per hari di atas batas CDSS ditolak server sampai dokter menuliskan alasan klinis (minimal 10 karakter); override tercatat di CDSS → Log override. Nonaktif: hanya peringatan." },
];

function KebijakanTab() {
  const { can } = useAuth();
  const boleh = can("formularium.kelola", "ppra.kelola");
  const { data, isLoading, error, refetch } = useKebijakan();
  const simpan = useFkMutation((body: Partial<Kebijakan>) => api.put<Kebijakan>("/farmasi-klinis/kebijakan", body));
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={() => refetch()} error={error} />;
  const ubah = async (key: keyof Kebijakan, v: boolean) => {
    try {
      await simpan.mutateAsync({ [key]: v });
      toast.success("Kebijakan diperbarui — berlaku untuk resep berikutnya (≤ 30 detik)");
    } catch (x) {
      toastGagal(x);
    }
  };
  return (
    <Card>
      <CardHeader title="Kebijakan PPRA, Formularium & Dosis" description="Permenkes 28/2021 (PPRA) & Permenkes 72/2016 — ditetapkan Komite Farmasi dan Terapi. Perubahan tercatat di log audit." icon={<Gavel />} />
      <ul className="divide-y divide-border">
        {KEBIJAKAN_INFO.map((k) => (
          <li key={k.key} className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="font-semibold">{k.label}</p>
              <p className="text-sm text-muted">{k.ket}</p>
            </div>
            <Switch checked={data[k.key]} onChange={(v) => ubah(k.key, v)} disabled={!boleh || simpan.isPending} label={data[k.key] ? "Aktif" : "Nonaktif"} />
          </li>
        ))}
      </ul>
      {!boleh && <Alert tone="info" className="mt-2">Perubahan kebijakan memerlukan izin pengelola formularium atau PPRA.</Alert>}
    </Card>
  );
}

// =============================================================================
// SERAH OBAT PER PENJAMIN
// =============================================================================
function SerahTab() {
  const { can } = useAuth();
  const boleh = can("formularium.kelola", "pengaturan.ubah");
  const { data = [], isLoading, error, refetch } = useSerahObat();
  const simpan = useFkMutation((v: { id: number; serah_obat_syarat: SyaratSerah }) => api.put(`/farmasi-klinis/serah-obat/${v.id}`, { serah_obat_syarat: v.serah_obat_syarat }));
  const [sibuk, setSibuk] = useState<number | null>(null);
  const ubah = async (p: PenjaminSerah, s: SyaratSerah) => {
    setSibuk(p.id);
    try {
      await simpan.mutateAsync({ id: p.id, serah_obat_syarat: s });
      toast.success(`${p.nama}: ${SYARAT_SERAH[s].label}`);
    } catch (x) {
      toastGagal(x);
    } finally {
      setSibuk(null);
    }
  };
  const columns: Column<PenjaminSerah>[] = [
    { key: "nama", header: "Penjamin", cell: (p) => <div><p className="font-semibold">{p.nama}</p><p className="text-xs text-muted">{p.kode} · {p.jenis}{p.aktif ? "" : " · nonaktif"}</p></div> },
    {
      key: "syarat",
      header: "Syarat serah obat",
      cell: (p) =>
        boleh ? (
          <Select
            className="w-full sm:w-64"
            aria-label={`Syarat serah obat ${p.nama}`}
            value={p.serah_obat_syarat}
            disabled={sibuk === p.id}
            onChange={(e) => ubah(p, e.target.value as SyaratSerah)}
            options={(Object.keys(SYARAT_SERAH) as SyaratSerah[]).map((k) => ({ value: k, label: SYARAT_SERAH[k].label }))}
          />
        ) : (
          <Badge tone={SYARAT_SERAH[p.serah_obat_syarat].tone}>{SYARAT_SERAH[p.serah_obat_syarat].label}</Badge>
        ),
    },
    { key: "ket", header: "Keterangan", hideOnMobile: true, cell: (p) => <span className="text-sm text-muted">{SYARAT_SERAH[p.serah_obat_syarat].ket}</span> },
  ];
  return (
    <Card padded={false}>
      <CardHeader
        className="p-4"
        title="Serah obat setelah lunas (per penjamin)"
        description="Berlaku untuk resep rawat jalan, IGD, obat pulang, dan penjualan bebas. Resep rawat inap masuk tagihan berjalan. Resep yang sudah disiapkan sebelum aturan diubah mengikuti alur lama."
        icon={<Wallet />}
      />
      <DataTable columns={columns} rows={data} rowKey={(p) => p.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={() => refetch()} empty={<EmptyState title="Belum ada penjamin" />} />
    </Card>
  );
}

// =============================================================================
// HALAMAN
// =============================================================================
export function FormulariumPage() {
  const [s, setS] = useUrlState({ tab: "obat" });
  const ringkas = useFormulariumRs();
  const jumlah = useMemo(() => {
    const out: Record<StatusFormularium, number> = { FORMULARIUM: 0, RESTRIKSI: 0, NON_FORMULARIUM: 0 };
    for (const r of ringkas.data ?? []) out[r.status]++;
    return out;
  }, [ringkas.data]);
  const terakhir = useMemo(() => (ringkas.data ?? []).reduce<string | null>((m, r) => (!m || r.updated_at > m ? r.updated_at : m), null), [ringkas.data]);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Formularium & Keselamatan Obat"
        description={
          <>
            Formularium RS {ringkas.data ? `· ${angka(jumlah.FORMULARIUM)} formularium, ${angka(jumlah.RESTRIKSI)} restriksi, ${angka(jumlah.NON_FORMULARIUM)} non-formularium` : ""}
            {terakhir ? ` · diperbarui ${tanggalJam(terakhir)}` : ""}
          </>
        }
        actions={
          <>
            <Button variant="outline" icon={<Printer />} onClick={() => bukaCetak("/cetak/formularium-rs")}>
              Cetak Formularium RS
            </Button>
            <Button variant="ghost" icon={<Download />} onClick={() => bukaCetak("/cetak/formularium?jenis=OBAT&semua=1")} title="Daftar seluruh obat aktif di master barang (bukan penetapan KFT)">
              Daftar obat master
            </Button>
          </>
        }
      />
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "obat", label: "Obat & formularium", icon: <Pill /> },
          { value: "lasa", label: "Pasangan LASA", icon: <Link2 /> },
          { value: "kebijakan", label: "Kebijakan", icon: <Gavel /> },
          { value: "serah", label: "Serah obat per penjamin", icon: <Wallet /> },
          { value: "alergen", label: "Referensi alergen", icon: <ShieldAlert /> },
        ]}
      >
        <TabPanel value="obat" className="pt-5">
          <ObatTab />
        </TabPanel>
        <TabPanel value="lasa" className="pt-5">
          <LasaTab />
        </TabPanel>
        <TabPanel value="kebijakan" className="pt-5">
          <KebijakanTab />
        </TabPanel>
        <TabPanel value="serah" className="pt-5">
          <SerahTab />
        </TabPanel>
        <TabPanel value="alergen" className="pt-5">
          {s.tab === "alergen" && <ReferensiAlergiTab />}
        </TabPanel>
      </Tabs>
    </div>
  );
}
