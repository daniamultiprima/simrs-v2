"use client";

/**
 * FORMULIR JURNAL MANUAL — banyak baris, indikator seimbang langsung.
 *
 * UX:
 *  - Enter di kolom nominal terakhir menambah baris baru (cepat untuk jurnal panjang)
 *  - Tombol "Seimbangkan" mengisi selisih ke baris terakhir
 *  - Simpan sebagai Draf atau langsung Ajukan ke atasan untuk disetujui
 */
import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { toast } from "sonner";
import { Plus, Scale, Trash2 } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { toInputDate } from "@/lib/format";
import { Drawer } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { cn } from "@/lib/cn";
import { useAktMutation, type JurnalDetail } from "./api";
import { AkunCombobox, BalanceIndicator, rupiahAkt } from "./components";

export type Baris = { key: number; akun_id: number | null; akun_label?: string; unit_id: number | null; unit_label?: string; debit: string; kredit: string; keterangan: string };
let seq = 0;
export const kosong = (): Baris => ({ key: ++seq, akun_id: null, unit_id: null, debit: "", kredit: "", keterangan: "" });
/** "1.250.000,50", "1.500" (pemisah ribuan) atau "1250000.5" → sen (integer). */
export const toSen = (s: string) => {
  const t = s.trim().replace(/^rp\.?\s*/i, "").replace(/\s/g, "");
  if (!t) return 0;
  // "1.500" / "1.250.000" = format Indonesia (titik ribuan), BUKAN 1,5.
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, "") : t);
  // Negatif tidak sah (debit/kredit selalu ≥ 0) — sebelumnya "-500" ikut menyeimbangkan total
  // lalu baru ditolak server dengan pesan umum.
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
};

/** Total debit/kredit (sen) baris formulir. */
export function hitungTotal(baris: Baris[]) {
  let d = 0;
  let k = 0;
  let invalid = false;
  for (const b of baris) {
    const ds = toSen(b.debit);
    const ks = toSen(b.kredit);
    if (Number.isNaN(ds) || Number.isNaN(ks)) invalid = true;
    else {
      d += ds;
      k += ks;
    }
  }
  return { d, k, invalid, selisih: d - k };
}

/** Validasi baris formulir (akun terisi, satu sisi, ≥ 2 baris, seimbang). Mengisi `err`; kembalikan baris terisi. */
export function periksaBarisForm(baris: Baris[], err: Record<string, string>) {
  const isi = baris.filter((b) => b.akun_id || b.debit || b.kredit);
  isi.forEach((b, i) => {
    if (!b.akun_id) err[`b${b.key}`] = `Baris ${i + 1}: pilih akun`;
    if (toSen(b.debit) > 0 && toSen(b.kredit) > 0) err[`b${b.key}`] = `Baris ${i + 1}: isi debit ATAU kredit`;
  });
  const t = hitungTotal(baris);
  if (isi.length < 2) err.baris = "Minimal 2 baris";
  else if (t.invalid || t.d !== t.k || t.d <= 0) err.baris = "Jurnal belum seimbang";
  return isi.map((b) => ({ akun_id: b.akun_id, unit_id: b.unit_id, debit: toSen(b.debit) / 100, kredit: toSen(b.kredit) / 100, keterangan: b.keterangan || null }));
}

export function JurnalForm({ open, onOpenChange, jurnal }: { open: boolean; onOpenChange: (o: boolean) => void; jurnal?: JurnalDetail | null }) {
  const [tanggal, setTanggal] = useState(toInputDate());
  const [jenis, setJenis] = useState("UMUM");
  const [keterangan, setKeterangan] = useState("");
  const [baris, setBaris] = useState<Baris[]>([kosong(), kosong()]);
  const [balik, setBalik] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const simpan = useAktMutation<Record<string, unknown>, JurnalDetail>(jurnal ? "patch" : "post", jurnal ? `/jurnal/${jurnal.id}` : "/jurnal");

  useEffect(() => {
    if (!open) return;
    setErrors({});
    if (jurnal) {
      setTanggal(jurnal.tanggal);
      setJenis(jurnal.jenis);
      setKeterangan(jurnal.keterangan);
      setBalik(jurnal.balik_tanggal ? String(jurnal.balik_tanggal).slice(0, 10) : "");
      setBaris(jurnal.baris.map((b) => ({ key: ++seq, akun_id: b.akun_id, akun_label: `${b.akun_kode} — ${b.akun_nama}`, unit_id: b.unit_id, unit_label: b.unit_nama ?? undefined, debit: b.debit ? String(b.debit) : "", kredit: b.kredit ? String(b.kredit) : "", keterangan: b.keterangan ?? "" })));
    } else {
      setTanggal(toInputDate());
      setJenis("UMUM");
      setKeterangan("");
      setBalik("");
      setBaris([kosong(), kosong()]);
    }
  }, [open, jurnal]);

  const total = useMemo(() => hitungTotal(baris), [baris]);

  const seimbang = !total.invalid && total.d === total.k && total.d > 0;

  const submit = async (ajukan: boolean) => {
    const err: Record<string, string> = {};
    if (!keterangan.trim()) err.keterangan = "Keterangan wajib diisi";
    const isi = periksaBarisForm(baris, err);
    if (balik && balik <= tanggal) err.balik_tanggal = "Harus sesudah tanggal jurnal";
    setErrors(err);
    if (Object.keys(err).length) return;
    try {
      await simpan.mutateAsync({
        tanggal,
        jenis,
        keterangan,
        ajukan,
        balik_tanggal: jenis !== "SALDO_AWAL" && balik ? balik : null,
        baris: isi,
      });
      toast.success(ajukan ? "Jurnal diajukan untuk disetujui" : "Draf jurnal disimpan");
      onOpenChange(false);
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    }
  };

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      dismissable={false}
      width="max-w-5xl"
      title={jurnal ? `Ubah Jurnal ${jurnal.no_jurnal}` : "Jurnal Umum Baru"}
      description="Jurnal manual wajib disetujui oleh atasan / pejabat keuangan sebelum masuk buku besar."
      footer={
        <>
          {/* Di layar sempit indikator seimbang mendapat baris sendiri (sebelumnya terpotong di kiri footer). */}
          <span className="mr-auto w-full sm:w-auto">
            <BalanceIndicator ok={seimbang} detail={total.invalid ? "ada nominal tidak valid / negatif" : !seimbang ? `selisih ${rupiahAkt(Math.abs(total.selisih) / 100)}` : undefined} />
          </span>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button variant="outline" loading={simpan.isPending} onClick={() => submit(false)}>
            Simpan draf
          </Button>
          <Button loading={simpan.isPending} disabled={!seimbang} onClick={() => submit(true)}>
            Ajukan
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <FormGrid cols={4}>
          <Field label="Tanggal" required>
            <Input type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} />
          </Field>
          <Field label="Jenis">
            <Select value={jenis} onChange={(e) => setJenis(e.target.value)} options={[{ value: "UMUM", label: "Jurnal umum" }, { value: "PENYESUAIAN", label: "Penyesuaian" }, { value: "SALDO_AWAL", label: "Saldo awal" }]} />
          </Field>
          <Field label="Keterangan" required error={errors.keterangan} className="sm:col-span-2">
            <Input value={keterangan} onChange={(e) => setKeterangan(e.target.value)} placeholder="mis. Biaya listrik bulan November" invalid={!!errors.keterangan} />
          </Field>
        </FormGrid>
        {jenis !== "SALDO_AWAL" && (
          <FormGrid cols={4}>
            <Field label="Balik otomatis pada (opsional)" error={errors.balik_tanggal} hint="Untuk akrual: jurnal kebalikan dibuat otomatis pada tanggal ini setelah jurnal disetujui">
              <div className="flex items-center gap-1">
                <Input type="date" value={balik} min={tanggal} onChange={(e) => setBalik(e.target.value)} invalid={!!errors.balik_tanggal} />
                <Button variant="ghost" size="xs" onClick={() => { const [y, m] = tanggal.split("-").map(Number); setBalik(toInputDate(new Date(y, m, 1))); }}>Tgl 1 bln depan</Button>
              </div>
            </Field>
          </FormGrid>
        )}

        <BarisEditor baris={baris} setBaris={setBaris} errors={errors} />
      </div>
    </Drawer>
  );
}

/** Tabel baris jurnal (akun, unit, debit, kredit) + tambah baris & seimbangkan — dipakai jurnal manual & templat berulang. */
export function BarisEditor({ baris, setBaris, errors }: { baris: Baris[]; setBaris: Dispatch<SetStateAction<Baris[]>>; errors: Record<string, string> }) {
  const total = useMemo(() => hitungTotal(baris), [baris]);
  const set = (key: number, patch: Partial<Baris>) => setBaris((list) => list.map((b) => (b.key === key ? { ...b, ...patch } : b)));
  const seimbangkan = () => {
    if (!total.selisih || baris.length === 0) return;
    const last = baris[baris.length - 1];
    if (total.selisih > 0) set(last.key, { kredit: String((toSen(last.kredit) + total.selisih) / 100), debit: "" });
    else set(last.key, { debit: String((toSen(last.debit) - total.selisih) / 100), kredit: "" });
  };
  return (
    <>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="bg-surface-2/70 text-xs font-semibold uppercase text-muted">
                <tr>
                  <th className="w-8 px-2 py-2">#</th>
                  <th className="px-2 py-2 text-left">Akun</th>
                  <th className="w-48 px-2 py-2 text-left">Unit (pusat biaya)</th>
                  <th className="w-40 px-2 py-2 text-right">Debit</th>
                  <th className="w-40 px-2 py-2 text-right">Kredit</th>
                  <th className="w-48 px-2 py-2 text-left">Keterangan baris</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {baris.map((b, i) => (
                  <tr key={b.key} className={cn("border-t border-border align-top", errors[`b${b.key}`] && "bg-danger-soft/40")}>
                    <td className="px-2 py-2 text-center text-xs text-subtle">{i + 1}</td>
                    <td className="px-2 py-2">
                      <AkunCombobox value={b.akun_id} initialLabel={b.akun_label} onChange={(v) => set(b.key, { akun_id: v })} invalid={!!errors[`b${b.key}`] && !b.akun_id} />
                      {errors[`b${b.key}`] && <p className="mt-1 text-xs text-danger">{errors[`b${b.key}`]}</p>}
                    </td>
                    <td className="px-2 py-2">
                      <Combobox<number> endpoint="/master/unit/options" value={b.unit_id} initialLabel={b.unit_label} onChange={(v) => set(b.key, { unit_id: v })} placeholder="(opsional)" />
                    </td>
                    <td className="px-2 py-2">
                      <Input inputMode="decimal" className="text-right tabular" value={b.debit} onChange={(e) => set(b.key, { debit: e.target.value, kredit: e.target.value ? "" : b.kredit })} placeholder="0" />
                    </td>
                    <td className="px-2 py-2">
                      <Input
                        inputMode="decimal"
                        className="text-right tabular"
                        value={b.kredit}
                        onChange={(e) => set(b.key, { kredit: e.target.value, debit: e.target.value ? "" : b.debit })}
                        onKeyDown={(e) => e.key === "Enter" && i === baris.length - 1 && setBaris((l) => [...l, kosong()])}
                        placeholder="0"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <Input value={b.keterangan} onChange={(e) => set(b.key, { keterangan: e.target.value })} />
                    </td>
                    <td className="px-1 py-2">
                      <Button variant="danger-ghost" size="icon-sm" aria-label={`Hapus baris ${i + 1}`} disabled={baris.length <= 2} onClick={() => setBaris((l) => l.filter((x) => x.key !== b.key))}>
                        <Trash2 />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-border bg-surface-2/50 font-bold">
                <tr>
                  <td colSpan={3} className="px-2 py-2 text-right text-xs uppercase text-muted">
                    Total
                  </td>
                  <td className="tabular px-2 py-2 text-right">{rupiahAkt(total.d / 100)}</td>
                  <td className="tabular px-2 py-2 text-right">{rupiahAkt(total.k / 100)}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>
          {errors.baris && <p className="text-sm font-medium text-danger">{errors.baris}</p>}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" icon={<Plus />} onClick={() => setBaris((l) => [...l, kosong()])}>
              Tambah baris
            </Button>
            <Button variant="ghost" size="sm" icon={<Scale />} disabled={!total.selisih || total.invalid} onClick={seimbangkan}>
              Seimbangkan ke baris terakhir
            </Button>
          </div>
    </>
  );
}
