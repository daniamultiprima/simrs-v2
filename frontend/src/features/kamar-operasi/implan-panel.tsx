"use client";

/**
 * IMPLAN TERPASANG (terstruktur, GS1/UDI) pada laporan operasi — N2-38.
 *
 * - Pindai label UDI/GS1 implan (DataMatrix/GS1-128) → GTIN, lot, seri, kedaluwarsa terisi otomatis
 *   (data hasil pindai dikunci), nama dari master barang bila GTIN terdaftar. Bisa juga isi manual.
 * - Minimal satu pengenal: GTIN, lot, atau nomor seri (dasar recall).
 * - IMPLAN KEDALUWARSA ditolak server; hanya bila implan ternyata SUDAH terpasang, isi kronologi
 *   agar pasien tetap masuk registri recall (dan laporkan IKP).
 * - Dicatat/diubah hanya saat operasi BERLANGSUNG (setelah selesai terkunci — gunakan "Koreksi").
 * Teks implan lama (kolom bebas sebelum fitur ini) disalin migrasi sebagai baris "Teks lama".
 */
import { useState } from "react";
import { toast } from "sonner";
import { PackagePlus, Pencil, RotateCcw, Trash2, TriangleAlert } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, toInputDate } from "@/lib/format";
import { MAKS_PANJANG_GS1, pesanGalatGs1, sudahKedaluwarsa, uraiGs1 } from "@/lib/standar/gs1";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Modal } from "@/components/ui/modal";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { PemindaiGs1, type HasilPindai } from "@/components/shared/pemindai-gs1";
import { useOkAksi, type JadwalOperasi } from "./api";
import { LABEL_SISI, SISI_IMPLAN, SUMBER_IMPLAN, useImplan, type Implan, type ImplanInput, type SisiImplan } from "./implan-api";

type Draf = {
  udi_mentah: string;
  barang_id: number | null;
  barang_label: string;
  nama: string;
  gtin: string;
  lot: string;
  serial: string;
  kedaluwarsa: string;
  tgl_produksi: string;
  produsen: string;
  jumlah: string;
  lokasi: string;
  sisi: SisiImplan | "";
  alasan_kedaluwarsa: string;
  catatan: string;
};
type KolomPindai = "gtin" | "lot" | "serial" | "kedaluwarsa" | "tgl_produksi";

const DRAF_KOSONG: Draf = {
  udi_mentah: "", barang_id: null, barang_label: "", nama: "", gtin: "", lot: "", serial: "", kedaluwarsa: "", tgl_produksi: "",
  produsen: "", jumlah: "1", lokasi: "", sisi: "", alasan_kedaluwarsa: "", catatan: "",
};

const dariImplan = (i: Implan): Draf => ({
  udi_mentah: i.udi_mentah ?? "", barang_id: i.barang_id, barang_label: i.barang_nama ?? "", nama: i.nama, gtin: i.gtin ?? "", lot: i.lot ?? "", serial: i.serial ?? "",
  kedaluwarsa: i.kedaluwarsa?.slice(0, 10) ?? "", tgl_produksi: i.tgl_produksi?.slice(0, 10) ?? "", produsen: i.produsen ?? "", jumlah: String(i.jumlah), lokasi: i.lokasi ?? "",
  sisi: i.sisi ?? "", alasan_kedaluwarsa: i.alasan_kedaluwarsa ?? "", catatan: i.catatan ?? "",
});

/** Validasi ringan di layar (aturan lengkap di server). */
function cekDraf(d: Draf, tanggalPasang: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (!d.nama.trim() && !d.barang_id) e.nama = "Nama implan wajib diisi";
  if (!d.gtin.trim() && !d.lot.trim() && !d.serial.trim()) e.lot = "Isi minimal GTIN, lot, atau nomor seri";
  if (d.gtin.trim()) {
    // GTIN polos (8/12/13/14 digit, digit cek) ATAU teks GS1 tempelan — GTIN diambil dari AI (01).
    const h = uraiGs1(d.gtin);
    if (!h.gtin) e.gtin = h.galat.find((g) => g.kode !== "BUKAN_GS1")?.pesan ?? "Bukan GTIN — isi 8/12/13/14 digit barcode kemasan (digit cek benar)";
  }
  if (d.lot.length > 20) e.lot = "Lot maksimal 20 karakter";
  if (d.serial.length > 20) e.serial = "Nomor seri maksimal 20 karakter";
  const n = Number(d.jumlah);
  if (!Number.isInteger(n) || n < 1 || n > 999) e.jumlah = "Jumlah 1–999";
  if (sudahKedaluwarsa(d.kedaluwarsa || null, tanggalPasang) && d.alasan_kedaluwarsa.trim().length < 10) {
    e.kedaluwarsa = "Implan kedaluwarsa — jangan dipasang";
    e.alasan_kedaluwarsa = "Hanya bila SUDAH terpasang: tulis kronologi (min. 10 karakter)";
  }
  return e;
}

const keInput = (d: Draf, tanpaPindai = false): ImplanInput => ({
  ...(tanpaPindai ? {} : { udi_mentah: d.udi_mentah || null }),
  barang_id: d.barang_id,
  nama: d.nama.trim() || null,
  gtin: (d.gtin.trim() && uraiGs1(d.gtin).gtin) || d.gtin.trim() || null,
  lot: d.lot.trim() || null,
  serial: d.serial.trim() || null,
  kedaluwarsa: d.kedaluwarsa || null,
  tgl_produksi: d.tgl_produksi || null,
  produsen: d.produsen.trim() || null,
  jumlah: Number(d.jumlah),
  lokasi: d.lokasi.trim() || null,
  sisi: d.sisi || null,
  alasan_kedaluwarsa: d.alasan_kedaluwarsa.trim() || null,
  catatan: d.catatan.trim() || null,
});

function IsianImplan({ d, set, terkunci, err, tanggalPasang }: { d: Draf; set: (p: Partial<Draf>) => void; terkunci: Set<KolomPindai>; err: Record<string, string>; tanggalPasang: string }) {
  const kedaluwarsa = sudahKedaluwarsa(d.kedaluwarsa || null, tanggalPasang);
  const kunci = (k: KolomPindai) => terkunci.has(k);
  return (
    <div className="space-y-3">
      <FormGrid cols={2}>
        <Field label="Barang master (opsional)" hint="Terisi otomatis bila GTIN terdaftar di master barang">
          <Combobox<number>
            endpoint="/master/barang/options"
            params={{ jenis: "ALKES" }}
            value={d.barang_id}
            initialLabel={d.barang_label || undefined}
            onChange={(v, o) => set({ barang_id: v ?? null, barang_label: o?.label ?? "", nama: d.nama || (o?.label ?? "") })}
            placeholder="Cari alat kesehatan"
          />
        </Field>
        <Field label="Nama implan" required error={err.nama}>
          <Input value={d.nama} maxLength={500} onChange={(e) => set({ nama: e.target.value })} placeholder="mis. Plat tibia 6 lubang, lensa intraokular" invalid={!!err.nama} />
        </Field>
        <Field label="GTIN (UDI-DI)" error={err.gtin} hint={kunci("gtin") ? "Dari barcode" : "8/12/13/14 digit, atau tempel teks GS1 (01)…"}>
          <Input
            value={d.gtin}
            // Teks GS1 tempelan ("(01)0950…(17)261231(10)AB") dulu dibuang non-digitnya lalu dipotong 14 →
            // GTIN rusak. Sekarang disimpan utuh lalu diurai (gs1.ts) saat keluar kolom.
            maxLength={MAKS_PANJANG_GS1}
            autoComplete="off"
            disabled={kunci("gtin")}
            onChange={(e) => set({ gtin: e.target.value })}
            onBlur={() => {
              const t = d.gtin.trim();
              if (!t) return;
              const h = uraiGs1(t);
              if (!h.gtin) return;
              set({
                gtin: h.gtin,
                ...(h.batch && !d.lot.trim() && h.batch.length <= 20 ? { lot: h.batch } : {}),
                ...(h.serial && !d.serial.trim() && h.serial.length <= 20 ? { serial: h.serial } : {}),
                ...(h.kedaluwarsa && !d.kedaluwarsa ? { kedaluwarsa: h.kedaluwarsa } : {}),
                ...(h.tgl_produksi && !d.tgl_produksi ? { tgl_produksi: h.tgl_produksi } : {}),
              });
              if (h.jenis === "GS1" && h.galat.length) toast.warning(`Teks GS1: ${pesanGalatGs1(h)}`);
            }}
            className="font-mono"
            invalid={!!err.gtin}
          />
        </Field>
        <Field label="Lot / batch" error={err.lot}>
          <Input value={d.lot} maxLength={20} disabled={kunci("lot")} onChange={(e) => set({ lot: e.target.value })} className="font-mono" invalid={!!err.lot} />
        </Field>
        <Field label="Nomor seri" error={err.serial}>
          <Input value={d.serial} maxLength={20} disabled={kunci("serial")} onChange={(e) => set({ serial: e.target.value })} className="font-mono" invalid={!!err.serial} />
        </Field>
        <Field label="Kedaluwarsa" error={err.kedaluwarsa}>
          <Input type="date" value={d.kedaluwarsa} disabled={kunci("kedaluwarsa")} onChange={(e) => set({ kedaluwarsa: e.target.value })} invalid={!!err.kedaluwarsa || kedaluwarsa} />
        </Field>
        <Field label="Produsen">
          <Input value={d.produsen} maxLength={150} onChange={(e) => set({ produsen: e.target.value })} />
        </Field>
        <Field label="Jumlah" error={err.jumlah}>
          <Input type="number" min={1} max={999} value={d.jumlah} onChange={(e) => set({ jumlah: e.target.value })} invalid={!!err.jumlah} />
        </Field>
        <Field label="Lokasi pemasangan">
          <Input value={d.lokasi} maxLength={120} onChange={(e) => set({ lokasi: e.target.value })} placeholder="mis. tibia proksimal, mata" />
        </Field>
        <Field label="Sisi">
          <Select value={d.sisi} onChange={(e) => set({ sisi: e.target.value as SisiImplan | "" })} placeholder="—" options={SISI_IMPLAN} />
        </Field>
        <Field label="Catatan" className="sm:col-span-2">
          <Input value={d.catatan} maxLength={255} onChange={(e) => set({ catatan: e.target.value })} />
        </Field>
      </FormGrid>
      {kedaluwarsa && (
        <Alert tone="danger" title="IMPLAN KEDALUWARSA — jangan dipasang">
          <p>Ganti dengan implan lain. Bila implan ini ternyata SUDAH terpasang, tulis kronologinya agar tetap tercatat di registri recall, lalu laporkan sebagai insiden keselamatan pasien.</p>
          <Field label="Kronologi (implan sudah terpasang)" error={err.alasan_kedaluwarsa} className="mt-2">
            <Input value={d.alasan_kedaluwarsa} maxLength={255} onChange={(e) => set({ alasan_kedaluwarsa: e.target.value })} invalid={!!err.alasan_kedaluwarsa} />
          </Field>
        </Alert>
      )}
    </div>
  );
}

function UbahImplanModal({ item, tanggalPasang, onClose }: { item: Implan; tanggalPasang: string; onClose: () => void }) {
  const [d, setD] = useState<Draf>(() => dariImplan(item));
  const [err, setErr] = useState<Record<string, string>>({});
  const ubah = useOkAksi((b: ImplanInput) => api.patch<Implan>(`/kamar-operasi/implan/${item.id}`, b));
  // Kolom yang terbaca dari barcode tidak dapat diubah (server juga menolak).
  const terkunci = new Set<KolomPindai>(item.sumber === "PINDAI" ? (["gtin", "lot", "serial", "kedaluwarsa", "tgl_produksi"] as KolomPindai[]).filter((k) => item[k]) : []);
  const simpan = async () => {
    const e = cekDraf(d, tanggalPasang);
    if (item.sumber === "MIGRASI_TEKS") delete e.lot;
    setErr(e);
    if (Object.keys(e).length) return;
    const b = keInput(d, true);
    for (const k of terkunci) delete b[k];
    try {
      await ubah.mutateAsync(b);
      toast.success("Data implan diperbarui");
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title="Ubah data implan"
      description={item.sumber === "MIGRASI_TEKS" ? "Lengkapi GTIN/lot/seri dari catatan teks lama bila tersedia." : undefined}
      onSubmit={simpan}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={ubah.isPending}>Simpan</Button>
        </>
      }
    >
      <IsianImplan d={d} set={(p) => setD((x) => ({ ...x, ...p }))} terkunci={terkunci} err={err} tanggalPasang={tanggalPasang} />
    </Modal>
  );
}

export function ImplanPanel({ j }: { j: JadwalOperasi }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { data, isLoading, error, refetch } = useImplan(j.id);
  const [d, setD] = useState<Draf>(DRAF_KOSONG);
  const [terkunci, setTerkunci] = useState<Set<KolomPindai>>(new Set());
  const [err, setErr] = useState<Record<string, string>>({});
  const [edit, setEdit] = useState<Implan | null>(null);
  const tambah = useOkAksi((b: ImplanInput) => api.post<Implan>(`/kamar-operasi/jadwal/${j.id}/implan`, b));
  const hapus = useOkAksi((v: { id: number; alasan: string }) => api.delete(`/kamar-operasi/implan/${v.id}`, { alasan: v.alasan }));
  const boleh = can("ok.layani") && j.status === "BERLANGSUNG";
  const tanggalPasang = j.mulai_at ? j.mulai_at.slice(0, 10) : toInputDate();
  const set = (p: Partial<Draf>) => setD((x) => ({ ...x, ...p }));
  const reset = () => {
    setD(DRAF_KOSONG);
    setTerkunci(new Set());
    setErr({});
  };

  const terapkanPindai = (h: HasilPindai) => {
    const g = h.hasil;
    if (!g.gs1) {
      if (h.barang) {
        set({ barang_id: h.barang.id, barang_label: h.barang.nama, nama: d.nama || `${h.barang.nama}${h.barang.kekuatan ? ` ${h.barang.kekuatan}` : ""}` });
        return;
      }
      toast.error(g.galat[0]?.kode === "HIBC" ? g.galat[0].pesan : "Bukan barcode GS1/UDI — isi data implan secara manual");
      return;
    }
    if (!g.valid) {
      toast.error(`Barcode tidak terbaca benar: ${g.galat.map((x) => x.pesan).join("; ")}`);
      return;
    }
    const kunci = new Set<KolomPindai>();
    const isi: Partial<Draf> = { udi_mentah: h.mentah };
    const pasang = (k: KolomPindai, v: string | null) => {
      isi[k] = v ?? "";
      if (v) kunci.add(k);
    };
    pasang("gtin", g.gtin);
    pasang("lot", g.batch);
    pasang("serial", g.serial);
    pasang("kedaluwarsa", g.kedaluwarsa);
    pasang("tgl_produksi", g.tgl_produksi);
    if (h.barang) {
      isi.barang_id = h.barang.id;
      isi.barang_label = h.barang.nama;
      isi.nama = `${h.barang.nama}${h.barang.kekuatan ? ` ${h.barang.kekuatan}` : ""}`;
    }
    setD({ ...DRAF_KOSONG, jumlah: d.jumlah, lokasi: d.lokasi, sisi: d.sisi, produsen: d.produsen, ...isi });
    setTerkunci(kunci);
    setErr({});
    if (h.kedaluwarsa) toast.error(`IMPLAN KEDALUWARSA (${tanggal(g.kedaluwarsa)}) — jangan dipasang`);
  };

  const simpan = async () => {
    const e = cekDraf(d, tanggalPasang);
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      const r = await tambah.mutateAsync(keInput(d));
      toast.success(`Implan "${r.nama}" tercatat`);
      reset();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  const doHapus = async (i: Implan) => {
    const r = await confirm({ title: `Hapus implan "${i.nama}"?`, tone: "danger", reason: true, reasonLabel: "Alasan penghapusan" });
    if (!r || r === true) return;
    try {
      await hapus.mutateAsync({ id: i.id, alasan: r.reason });
      toast.success("Implan dihapus");
    } catch (x) {
      toastGagal(x);
    }
  };

  const items = data?.items ?? [];
  const adaMigrasi = items.some((i) => i.sumber === "MIGRASI_TEKS");
  return (
    <div className="space-y-4 rounded-2xl border border-border p-4">
      <div>
        <p className="font-bold">Implan / alat terpasang</p>
        <p className="text-sm text-muted">Pindai label UDI/GS1 implan agar GTIN, lot, nomor seri & kedaluwarsa tercatat — dasar penelusuran pasien bila produk ditarik (recall).</p>
      </div>
      {boleh ? (
        <div className="space-y-3 rounded-xl bg-surface-2/50 p-3">
          <PemindaiGs1 label="Pindai label implan" kosongkanSetelahPindai tanggalAcuan={tanggalPasang} onHasil={terapkanPindai} placeholder="Pindai DataMatrix / GS1-128 pada label implan" />
          <IsianImplan d={d} set={set} terkunci={terkunci} err={err} tanggalPasang={tanggalPasang} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" icon={<RotateCcw />} onClick={reset}>Kosongkan</Button>
            <Button icon={<PackagePlus />} loading={tambah.isPending} onClick={simpan}>Catat implan</Button>
          </div>
        </div>
      ) : (
        can("ok.layani") && j.status !== "SELESAI" && j.status !== "BATAL" && <Alert tone="info">Implan dicatat saat operasi berlangsung.</Alert>
      )}
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorState message={errorMessage(error)} error={error} onRetry={refetch} />
      ) : !items.length ? (
        <EmptyState title="Belum ada implan tercatat" description={data?.teks_lama ? `Catatan lama: ${data.teks_lama}` : "Tidak ada implan / alat yang ditanam."} />
      ) : (
        <ul className="divide-y divide-border">
          {items.map((i) => (
            <li key={i.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  {i.nama}
                  <Badge tone={SUMBER_IMPLAN[i.sumber].tone}>{SUMBER_IMPLAN[i.sumber].label}</Badge>
                  {i.jumlah > 1 && <Badge>×{i.jumlah}</Badge>}
                  {Number(i.kedaluwarsa_saat_pasang) === 1 && (
                    <Badge tone="danger"><TriangleAlert className="size-3" /> Kedaluwarsa saat dipasang</Badge>
                  )}
                </p>
                <p className="font-mono text-xs text-muted">
                  GTIN {i.gtin ?? "-"} · Lot {i.lot ?? "-"} · Seri {i.serial ?? "-"} · ED {i.kedaluwarsa ? tanggal(i.kedaluwarsa) : "-"}
                </p>
                <p className="text-xs text-muted">
                  {[i.produsen, i.lokasi, i.sisi ? LABEL_SISI[i.sisi] : null, i.catatan].filter(Boolean).join(" · ") || "—"}
                  {i.dibuat_nama ? ` · dicatat ${i.dibuat_nama}` : ""}
                </p>
                {i.alasan_kedaluwarsa && <p className="text-xs text-danger">Kronologi: {i.alasan_kedaluwarsa}</p>}
              </div>
              {boleh && (
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" icon={<Pencil />} onClick={() => setEdit(i)}>Ubah</Button>
                  <Button size="sm" variant="danger-ghost" icon={<Trash2 />} loading={hapus.isPending && hapus.variables?.id === i.id} onClick={() => doHapus(i)}>Hapus</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {!!items.length && data?.teks_lama && !adaMigrasi && <p className="text-xs text-subtle">Catatan implan lama (teks bebas): {data.teks_lama}</p>}
      {edit && <UbahImplanModal key={edit.id} item={edit} tanggalPasang={tanggalPasang} onClose={() => setEdit(null)} />}
    </div>
  );
}
