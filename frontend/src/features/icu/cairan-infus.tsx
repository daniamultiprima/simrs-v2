"use client";

/**
 * Cairan masuk/keluar & infus kontinu (titrasi) pada flowsheet ICU.
 * Laju pompa dihitung dari dosis (atau sebaliknya) di server; isian dosis + laju yang tidak
 * konsisten (> 5 %) ditolak untuk mencegah salah program pompa.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Pause, SlidersHorizontal, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { jam, tanggalJam, toInputDateTime } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { EmptyState } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { LABEL_CAIRAN, LABEL_KONSENTRASI, LABEL_SATUAN_DOSIS, bolehUbahCatatan, fmt, num, useIcuMutation, useReferensiIcu, type Cairan, type Infus } from "./api";

const angkaValid = (v: number | "") => v === "" || !Number.isNaN(v);

// -----------------------------------------------------------------------------
export function CairanDialog({ kid, open, onOpenChange }: { kid: number; open: boolean; onOpenChange: (o: boolean) => void }) {
  const ref = useReferensiIcu();
  const [arah, setArah] = useState<"MASUK" | "KELUAR">("MASUK");
  const [jenis, setJenis] = useState("");
  const [volume, setVolume] = useState<number | "">("");
  const [waktu, setWaktu] = useState(toInputDateTime());
  const [ket, setKet] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  // Setiap dialog dibuka: waktu bawaan = SEKARANG (bukan saat halaman dimuat) & isian dikosongkan.
  const [terbuka, setTerbuka] = useState(open);
  if (terbuka !== open) {
    setTerbuka(open);
    if (open) {
      setWaktu(toInputDateTime());
      setVolume("");
      setKet("");
      setErr({});
    }
  }
  const simpan = useIcuMutation(kid, (b: unknown) => api.post(`/icu/kunjungan/${kid}/cairan`, b));
  const pilihan = ref.data?.jenis_cairan[arah] ?? [];

  const kirim = async () => {
    if (volume === "") return setErr({ volume_ml: "Isi volume (mL)" });
    if (!angkaValid(volume)) return setErr({ volume_ml: "Isi angka yang valid, mis. 150 atau 1.200" });
    try {
      await simpan.mutateAsync({ arah, jenis, volume_ml: volume, waktu: waktu || undefined, keterangan: ket || undefined });
      toast.success("Cairan tercatat");
      onOpenChange(false);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Catat cairan masuk / keluar"
      onSubmit={kirim}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={simpan.isPending} disabled={!jenis}>
            Simpan
          </Button>
        </>
      }
    >
      <FormGrid cols={2}>
        <Field label="Arah" required>
          <Select
            value={arah}
            onChange={(e) => {
              setArah(e.target.value as "MASUK" | "KELUAR");
              setJenis("");
            }}
            options={[{ value: "MASUK", label: "Masuk (intake)" }, { value: "KELUAR", label: "Keluar (output)" }]}
          />
        </Field>
        <Field label="Jenis" required error={err.jenis}>
          <Select value={jenis} onChange={(e) => setJenis(e.target.value)} placeholder="— Pilih —" options={pilihan.map((j) => ({ value: j, label: LABEL_CAIRAN[j] ?? j }))} />
        </Field>
        <Field label="Volume" required error={err.volume_ml}>
          <AngkaInput value={volume} onChange={setVolume} trailing="mL" invalid={Boolean(err.volume_ml)} />
        </Field>
        <Field label="Waktu" error={err.waktu}>
          <Input type="datetime-local" value={waktu} onChange={(e) => setWaktu(e.target.value)} />
        </Field>
      </FormGrid>
      <Field label="Keterangan" className="mt-3" error={err.keterangan}>
        <Input value={ket} maxLength={150} onChange={(e) => setKet(e.target.value)} placeholder="mis. RL 500 mL, PRC 1 kantong, warna urin" />
      </Field>
      <p className="mt-3 text-xs text-muted">Infus kontinu (syringe/infusion pump) TIDAK perlu dicatat di sini — volumenya dihitung otomatis dari laju titrasi.</p>
    </Modal>
  );
}

// -----------------------------------------------------------------------------
type InfusForm = {
  obat: string;
  kategori: string;
  vasoaktif: string;
  sediaan: string;
  konsentrasi: number | "";
  konsentrasi_satuan: string;
  satuan_dosis: string;
  berat_badan: number | "";
  dosis: number | "";
  laju_ml_jam: number | "";
  mulai_at: string;
  catatan: string;
};
const infusKosong = (bb: number | null): InfusForm => ({
  obat: "", kategori: "LAINNYA", vasoaktif: "", sediaan: "", konsentrasi: "", konsentrasi_satuan: "", satuan_dosis: "ML_JAM",
  berat_badan: bb ?? "", dosis: "", laju_ml_jam: "", mulai_at: toInputDateTime(), catatan: "",
});

export function InfusDialog({ kid, open, onOpenChange, bb }: { kid: number; open: boolean; onOpenChange: (o: boolean) => void; bb: number | null }) {
  const [f, setF] = useState<InfusForm>(() => infusKosong(bb));
  const [err, setErr] = useState<Record<string, string>>({});
  // Setiap dialog dibuka: isian baru, waktu mulai = sekarang, BB = BB terakhir tercatat.
  const [terbuka, setTerbuka] = useState(open);
  if (terbuka !== open) {
    setTerbuka(open);
    if (open) {
      setF(infusKosong(bb));
      setErr({});
    }
  }
  const set = <K extends keyof InfusForm>(k: K, v: InfusForm[K]) => setF((p) => ({ ...p, [k]: v }));
  const simpan = useIcuMutation(kid, (b: unknown) => api.post(`/icu/kunjungan/${kid}/infus`, b));
  const perKg = f.satuan_dosis.includes("_KG_");
  // Pratinjau laju di klien (server tetap menghitung ulang & memvalidasi).
  const pratinjau = (() => {
    const d = f.dosis;
    const c = f.konsentrasi;
    if (d === "" || c === "" || Number.isNaN(d) || Number.isNaN(c) || !f.konsentrasi_satuan || f.satuan_dosis === "ML_JAM") return null;
    const mcg = f.konsentrasi_satuan === "MG_ML" ? c * 1000 : f.konsentrasi_satuan === "MCG_ML" ? c : null;
    const mg = mcg === null ? null : mcg / 1000;
    const w = f.berat_badan === "" ? null : Number(f.berat_badan);
    switch (f.satuan_dosis) {
      case "MCG_KG_MENIT": return mcg && w ? (d * w * 60) / mcg : null;
      case "MCG_MENIT": return mcg ? (d * 60) / mcg : null;
      case "MG_JAM": return mg ? d / mg : null;
      case "MG_KG_JAM": return mg && w ? (d * w) / mg : null;
      case "UNIT_JAM": return f.konsentrasi_satuan === "UNIT_ML" ? d / c : null;
      default: return null;
    }
  })();

  const kirim = async () => {
    const salah: Record<string, string> = {};
    for (const k of ["konsentrasi", "berat_badan", "dosis", "laju_ml_jam"] as const) if (!angkaValid(f[k])) salah[k] = "Isi angka yang valid, mis. 0,05";
    if (f.satuan_dosis === "ML_JAM" && f.laju_ml_jam === "") salah.laju_ml_jam = "Laju pompa wajib diisi";
    if (Object.keys(salah).length) return setErr(salah);
    const vasoaktif = f.kategori === "VASOPRESOR" || f.kategori === "INOTROPIK" ? f.vasoaktif || null : null;
    try {
      await simpan.mutateAsync({
        obat: f.obat, kategori: f.kategori, vasoaktif, sediaan: f.sediaan || null,
        konsentrasi: f.konsentrasi === "" ? null : f.konsentrasi, konsentrasi_satuan: f.konsentrasi_satuan || null, satuan_dosis: f.satuan_dosis,
        berat_badan: f.berat_badan === "" ? null : f.berat_badan, dosis: f.satuan_dosis === "ML_JAM" || f.dosis === "" ? null : f.dosis,
        laju_ml_jam: f.laju_ml_jam === "" ? null : f.laju_ml_jam, mulai_at: f.mulai_at || undefined, catatan: f.catatan.trim() || null,
      });
      toast.success("Infus dimulai");
      onOpenChange(false);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Mulai infus kontinu"
      description="Syringe / infusion pump: vasopresor, inotropik, sedasi, analgesik, insulin, cairan rumatan."
      onSubmit={kirim}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={simpan.isPending} disabled={!f.obat.trim()}>
            Mulai infus
          </Button>
        </>
      }
    >
      <FormGrid cols={2}>
        <Field label="Obat / cairan" required error={err.obat}>
          <Input value={f.obat} maxLength={100} onChange={(e) => set("obat", e.target.value)} placeholder="mis. Norepinefrin" />
        </Field>
        <Field label="Kategori" error={err.kategori}>
          <Select value={f.kategori} onChange={(e) => set("kategori", e.target.value)} options={["VASOPRESOR", "INOTROPIK", "SEDASI", "ANALGESIK", "INSULIN", "ANTIARITMIA", "ELEKTROLIT", "CAIRAN", "NUTRISI", "LAINNYA"].map((k) => ({ value: k, label: k.charAt(0) + k.slice(1).toLowerCase() }))} />
        </Field>
        {(f.kategori === "VASOPRESOR" || f.kategori === "INOTROPIK") && (
          <Field label="Obat vasoaktif (untuk SOFA)" error={err.vasoaktif}>
            <Select value={f.vasoaktif} onChange={(e) => set("vasoaktif", e.target.value)} placeholder="—" options={["NOREPINEFRIN", "EPINEFRIN", "DOPAMIN", "DOBUTAMIN", "VASOPRESIN", "MILRINON", "FENILEFRIN"].map((k) => ({ value: k, label: k.charAt(0) + k.slice(1).toLowerCase() }))} />
          </Field>
        )}
        <Field label="Sediaan / pengenceran" error={err.sediaan}>
          <Input value={f.sediaan} maxLength={150} onChange={(e) => set("sediaan", e.target.value)} placeholder="mis. 4 mg dalam 50 mL NaCl 0,9%" />
        </Field>
        <Field label="Konsentrasi" error={err.konsentrasi} hint="Jumlah obat per mL larutan">
          <div className="flex gap-2">
            <AngkaInput value={f.konsentrasi} onChange={(v) => set("konsentrasi", v)} className="flex-1" />
            <Select value={f.konsentrasi_satuan} onChange={(e) => set("konsentrasi_satuan", e.target.value)} placeholder="satuan" options={Object.entries(LABEL_KONSENTRASI).map(([value, label]) => ({ value, label }))} />
          </div>
        </Field>
        <Field label="Satuan dosis" error={err.satuan_dosis}>
          <Select value={f.satuan_dosis} onChange={(e) => set("satuan_dosis", e.target.value)} options={Object.entries(LABEL_SATUAN_DOSIS).map(([value, label]) => ({ value, label }))} />
        </Field>
        {perKg && (
          <Field label="Berat badan dosis" error={err.berat_badan} required>
            <AngkaInput value={f.berat_badan} onChange={(v) => set("berat_badan", v)} trailing="kg" />
          </Field>
        )}
        {f.satuan_dosis !== "ML_JAM" && (
          <Field label={`Dosis awal (${LABEL_SATUAN_DOSIS[f.satuan_dosis]})`} error={err.dosis}>
            <AngkaInput value={f.dosis} onChange={(v) => set("dosis", v)} />
          </Field>
        )}
        <Field label="Laju pompa" error={err.laju_ml_jam} hint={pratinjau !== null ? `Dari dosis: ±${fmt(pratinjau, 2)} mL/jam (kosongkan agar dihitung otomatis)` : undefined}>
          <AngkaInput value={f.laju_ml_jam} onChange={(v) => set("laju_ml_jam", v)} trailing="mL/jam" />
        </Field>
        <Field label="Mulai" error={err.mulai_at}>
          <Input type="datetime-local" value={f.mulai_at} onChange={(e) => set("mulai_at", e.target.value)} />
        </Field>
        <Field label="Catatan" error={err.catatan}>
          <Input value={f.catatan} maxLength={255} onChange={(e) => set("catatan", e.target.value)} placeholder="mis. target MAP ≥ 65 mmHg" />
        </Field>
      </FormGrid>
    </Modal>
  );
}

// -----------------------------------------------------------------------------
function TitrasiDialog({ kid, infus, onClose }: { kid: number; infus: Infus; onClose: () => void }) {
  const [dosis, setDosis] = useState<number | "">("");
  const [laju, setLaju] = useState<number | "">("");
  const [alasan, setAlasan] = useState("");
  const [waktu, setWaktu] = useState(toInputDateTime());
  const [err, setErr] = useState<Record<string, string>>({});
  const simpan = useIcuMutation(kid, (b: unknown) => api.post(`/icu/infus/${infus.id}/titrasi`, b));
  const akhir = infus.titrasi.at(-1);
  const kirim = async () => {
    const salah: Record<string, string> = {};
    if (!angkaValid(dosis)) salah.dosis = "Isi angka yang valid, mis. 0,08";
    if (!angkaValid(laju)) salah.laju_ml_jam = "Isi angka yang valid, mis. 4,5";
    if (Object.keys(salah).length) return setErr(salah);
    try {
      await simpan.mutateAsync({ dosis: dosis === "" || infus.satuan_dosis === "ML_JAM" ? null : dosis, laju_ml_jam: laju === "" ? null : laju, alasan: alasan || undefined, waktu: waktu || undefined });
      toast.success("Titrasi tercatat");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Titrasi ${infus.obat}`}
      description={`Saat ini: ${akhir?.dosis !== null && akhir?.dosis !== undefined ? `${fmt(akhir.dosis, 3)} ${LABEL_SATUAN_DOSIS[infus.satuan_dosis]} · ` : ""}${fmt(akhir?.laju_ml_jam, 2)} mL/jam`}
      onSubmit={kirim}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" loading={simpan.isPending} disabled={dosis === "" && laju === ""}>
            Simpan titrasi
          </Button>
        </>
      }
    >
      <FormGrid cols={2}>
        {infus.satuan_dosis !== "ML_JAM" && (
          <Field label={`Dosis baru (${LABEL_SATUAN_DOSIS[infus.satuan_dosis]})`} error={err.dosis}>
            <AngkaInput value={dosis} onChange={setDosis} />
          </Field>
        )}
        <Field label="Laju baru" error={err.laju_ml_jam} hint="Kosongkan agar dihitung dari dosis">
          <AngkaInput value={laju} onChange={setLaju} trailing="mL/jam" />
        </Field>
        <Field label="Waktu" error={err.waktu}>
          <Input type="datetime-local" value={waktu} onChange={(e) => setWaktu(e.target.value)} />
        </Field>
        <Field label="Alasan / target" error={err.alasan}>
          <Input value={alasan} maxLength={255} onChange={(e) => setAlasan(e.target.value)} placeholder="mis. MAP < 65 mmHg" />
        </Field>
      </FormGrid>
    </Modal>
  );
}

export function InfusPanel({ kid, infus, writable }: { kid: number; infus: Infus[]; writable: boolean }) {
  const confirm = useConfirm();
  const [titrasi, setTitrasi] = useState<Infus | null>(null);
  const stop = useIcuMutation(kid, (v: { id: number; alasan: string }) => api.post(`/icu/infus/${v.id}/stop`, { alasan: v.alasan }));
  if (!infus.length) return <EmptyState title="Belum ada infus kontinu pada hari ini" />;
  const hentikan = async (i: Infus) => {
    const r = await confirm({ title: `Hentikan ${i.obat}?`, reason: true, reasonLabel: "Alasan / keterangan" });
    if (!r || r === true) return;
    try {
      await stop.mutateAsync({ id: i.id, alasan: r.reason });
      toast.success("Infus dihentikan");
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <div className="space-y-3">
      {infus.map((i) => (
        <div key={i.id} className="rounded-xl border border-border p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="font-bold">
                {i.obat} <Badge tone={i.status === "BERJALAN" ? "success" : "neutral"}>{i.status === "BERJALAN" ? "Berjalan" : "Berhenti"}</Badge>{" "}
                {i.vasoaktif && <Badge tone="danger">{i.vasoaktif.toLowerCase()}</Badge>}
              </p>
              <p className="text-xs text-muted">
                {i.sediaan ?? "-"} · {i.konsentrasi ? `${fmt(i.konsentrasi, 4)} ${LABEL_KONSENTRASI[i.konsentrasi_satuan ?? ""] ?? ""}` : "konsentrasi -"} · dosis {LABEL_SATUAN_DOSIS[i.satuan_dosis]}
                {num(i.berat_badan) ? ` · BB ${fmt(i.berat_badan, 1)} kg` : ""} · mulai {tanggalJam(i.mulai_at)}
                {i.selesai_at ? ` · berhenti ${tanggalJam(i.selesai_at)}` : ""} · volume hari ini {fmt(i.volume_total, 1)} mL
              </p>
              {(i.catatan || i.alasan_stop) && (
                <p className="text-xs text-muted">
                  {[i.catatan, i.alasan_stop ? `Alasan henti: ${i.alasan_stop}` : null].filter(Boolean).join(" · ")}
                </p>
              )}
            </div>
            {writable && i.status === "BERJALAN" && (
              <div className="flex gap-2">
                <Button size="sm" variant="outline" icon={<SlidersHorizontal />} onClick={() => setTitrasi(i)}>
                  Titrasi
                </Button>
                <Button size="sm" variant="danger-ghost" icon={<Pause />} onClick={() => hentikan(i)}>
                  Hentikan
                </Button>
              </div>
            )}
          </div>
          <ol className="mt-2 flex flex-wrap gap-1.5 text-xs">
            {i.titrasi.map((t) => (
              <li key={t.id} className="rounded-lg bg-surface-2 px-2 py-1" title={t.alasan ?? undefined}>
                <span className="font-semibold">{jam(t.waktu)}</span> {t.dosis !== null ? `${fmt(t.dosis, 3)} · ` : ""}
                {fmt(t.laju_ml_jam, 2)} mL/jam{t.petugas_nama ? ` · ${t.petugas_nama}` : ""}
              </li>
            ))}
          </ol>
        </div>
      ))}
      {titrasi && <TitrasiDialog kid={kid} infus={titrasi} onClose={() => setTitrasi(null)} />}
    </div>
  );
}

export function CairanList({ kid, cairan, writable }: { kid: number; cairan: Cairan[]; writable: boolean }) {
  const { user } = useAuth();
  const confirm = useConfirm();
  const hapus = useIcuMutation(kid, (v: { id: number; alasan: string }) => api.delete(`/icu/cairan/${v.id}`, { alasan: v.alasan }));
  if (!cairan.length) return <EmptyState title="Belum ada catatan cairan pada hari ini" />;
  return (
    <div className="scrollbar-thin overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-muted">
            <th className="py-1.5">Waktu</th>
            <th>Arah</th>
            <th>Jenis</th>
            <th className="text-right">Volume</th>
            <th>Keterangan</th>
            <th>Petugas</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {cairan.map((c) => (
            <tr key={c.id} className="border-t border-border">
              <td className="py-1.5 tabular">{jam(c.waktu)}</td>
              <td>
                <Badge tone={c.arah === "MASUK" ? "info" : "warning"}>{c.arah === "MASUK" ? "Masuk" : "Keluar"}</Badge>
              </td>
              <td>{LABEL_CAIRAN[c.jenis] ?? c.jenis}</td>
              <td className="text-right tabular">{fmt(c.volume_ml, 1)} mL</td>
              <td className="text-muted">{c.keterangan ?? ""}</td>
              <td className="text-muted">{c.petugas_nama ?? ""}</td>
              <td className="text-right">
                {writable && bolehUbahCatatan(c, user?.id) && (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label="Hapus catatan cairan"
                    onClick={async () => {
                      const r = await confirm({ title: "Hapus catatan cairan?", tone: "danger", reason: true });
                      if (!r || r === true) return;
                      try {
                        await hapus.mutateAsync({ id: c.id, alasan: r.reason });
                        toast.success("Catatan cairan dihapus");
                      } catch (e) {
                        toastGagal(e);
                      }
                    }}
                  >
                    <Trash2 />
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

