"use client";

/**
 * VALIDASI DATA PERANGKAT — perawat memeriksa nilai dari monitor/ventilator/pompa, boleh mengoreksi
 * atau mengosongkan nilai (artefak), memetakan laju pompa ke infus kontinu, lalu menyetujui (masuk
 * flowsheet ICU) atau menolak. Data yang tidak divalidasi TIDAK menjadi rekam medis.
 */
import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, ExternalLink, ShieldAlert, X } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DescList } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Alert, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Select, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Drawer } from "@/components/ui/modal";
import { useConfirm } from "@/components/ui/confirm";
import { STATUS_ANTRIAN, useReferensi, type Antrian } from "./api";

type Nilai = number | "";

export function ValidasiDrawer({ id, onClose }: { id: number | null; onClose: () => void }) {
  return (
    <Drawer open={id != null} onOpenChange={(o) => !o && onClose()} title="Validasi data perangkat" description="Periksa nilai sebelum masuk flowsheet ICU" width="max-w-3xl">
      {id != null && <Isi key={id} id={id} onClose={onClose} />}
    </Drawer>
  );
}

function Isi({ id, onClose }: { id: number; onClose: () => void }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const ref = useReferensi();
  const q = useQuery({ queryKey: ["perangkat", "antrian", "detail", id], queryFn: () => api.get<Antrian>(`/perangkat/antrian/${id}`) });
  const [koreksi, setKoreksi] = useState<Record<string, Nilai>>({});
  const [kesadaran, setKesadaran] = useState("");
  const [dukungan, setDukungan] = useState("");
  const [infus, setInfus] = useState<Record<number, string>>({});
  const [catatan, setCatatan] = useState("");
  const [galat, setGalat] = useState<Record<string, string>>({});
  const [sibuk, setSibuk] = useState(false);

  if (q.error) return <ErrorState message={errorMessage(q.error)} onRetry={q.refetch} />;
  if (!q.data) return <Skeleton className="h-80 w-full" />;
  const d = q.data;
  const label = Object.fromEntries((ref.data?.parameter ?? []).map((p) => [p.kode, p.label]));
  const params = Object.entries(d.nilai);
  const bisa = d.status === "MENUNGGU" && can("perangkat.validasi") && !d.lewat_batas;
  const nilaiAkhir = (k: string) => (k in koreksi ? koreksi[k] : d.nilai[k]?.nilai ?? "");

  const setujui = async () => {
    const observasi: Record<string, number | string | null> = {};
    for (const [k, v] of Object.entries(koreksi)) {
      if (v !== "" && Number.isNaN(v)) return setGalat({ [k]: "Isi angka yang valid" });
      observasi[k] = v === "" ? null : v;
    }
    if (kesadaran) observasi.kesadaran = kesadaran;
    if (dukungan) observasi.dukungan_napas = dukungan;
    const peta = Object.entries(infus).filter(([, v]) => v).map(([pid, iid]) => ({ perangkat_id: Number(pid), infus_id: Number(iid) }));
    setSibuk(true);
    setGalat({});
    try {
      await api.post(`/perangkat/antrian/${id}/setujui`, { observasi, catatan: catatan.trim() || null, infus: peta });
      toast.success("Data perangkat disetujui dan masuk flowsheet ICU");
      await qc.invalidateQueries({ queryKey: ["perangkat", "antrian"] });
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setGalat, label });
    } finally {
      setSibuk(false);
    }
  };
  const tolak = async () => {
    const ok = await confirm({ title: "Tolak data perangkat?", description: "Data tidak akan masuk rekam medis.", tone: "danger", reason: true, reasonLabel: "Alasan (mis. artefak, sensor terlepas)" });
    if (!ok || ok === true) return;
    setSibuk(true);
    try {
      await api.post(`/perangkat/antrian/${id}/tolak`, { alasan: ok.reason });
      toast.success("Data perangkat ditolak");
      await qc.invalidateQueries({ queryKey: ["perangkat", "antrian"] });
      onClose();
    } catch (e) {
      toastGagal(e);
    } finally {
      setSibuk(false);
    }
  };

  return (
    <div className="space-y-5">
      <DescList
        items={[
          { label: "Pasien", value: `${d.pasien_nama}${d.no_rm ? ` · RM ${d.no_rm}` : ""}` },
          { label: "Lokasi", value: `${d.unit_nama} · ${d.kamar_nama ?? "-"} · ${d.bed_kode ?? "-"}` },
          { label: "Waktu pengamatan", value: `${tanggalJam(d.waktu_observasi)} (slot ${tanggalJam(d.slot_mulai)})` },
          { label: "Status", value: <Badge tone={d.lewat_batas ? "neutral" : STATUS_ANTRIAN[d.status].tone}>{d.lewat_batas ? "Lewat batas validasi" : STATUS_ANTRIAN[d.status].label}</Badge> },
          { label: "Perangkat", value: (d.perangkat ?? []).map((p) => `${p.nama} (${p.kode})`).join(", ") || "-" },
          { label: "Jumlah pesan", value: d.jumlah_pesan },
        ]}
      />
      {d.identitas_cocok === 0 && (
        <Alert tone="danger" title="Identitas tidak cocok">
          No. RM di pesan perangkat ({d.no_rm_pesan}) berbeda dengan pasien di bed. Data harus ditolak dan asosiasi perangkat diperiksa.
        </Alert>
      )}
      {d.peringatan.length > 0 && (
        <Alert tone="warning" title="Periksa sebelum menyetujui">
          <ul className="list-disc pl-5">
            {d.peringatan.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Alert>
      )}
      {d.status === "DITOLAK" && <Alert tone="danger" title="Ditolak">{d.alasan_tolak}</Alert>}
      {d.status === "DISETUJUI" && (
        <Alert tone="success" title={`Disetujui oleh ${d.validator_nama ?? "-"} · ${tanggalJam(d.divalidasi_at)}`}>
          {d.diubah_perawat ? "Nilai dikoreksi perawat sebelum disimpan. " : ""}
          <Link href={`/icu/${d.kunjungan_id}`} className="inline-flex items-center gap-1 font-semibold underline">
            Buka flowsheet ICU <ExternalLink className="size-3.5" />
          </Link>
        </Alert>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted">
              <th className="py-2">Parameter</th>
              <th className="py-2">Nilai perangkat</th>
              <th className="py-2">Nilai disimpan</th>
            </tr>
          </thead>
          <tbody>
            {params.map(([k, v]) => (
              <tr key={k} className="border-b border-border/60 align-top">
                <td className="py-2 font-semibold">{label[k] ?? k}</td>
                <td className="py-2">
                  <span className="tabular-nums">{v.nilai}</span>
                  <p className="text-xs text-subtle">
                    {v.ref_id || v.kode_mdc} · {v.satuan || "tanpa satuan"} · {v.perangkat_kode}
                  </p>
                </td>
                <td className="py-2">
                  {bisa ? (
                    <Field error={galat[k]}>
                      <div className="flex items-center gap-2">
                        <AngkaInput value={nilaiAkhir(k)} onChange={(x) => setKoreksi({ ...koreksi, [k]: x })} invalid={Boolean(galat[k])} aria-label={`Nilai ${label[k] ?? k}`} />
                        <Button size="sm" variant="ghost" icon={<X />} aria-label="Kosongkan nilai" onClick={() => setKoreksi({ ...koreksi, [k]: "" })} />
                      </div>
                    </Field>
                  ) : (
                    <span className="tabular-nums">{String(d.nilai_final?.observasi?.[k] ?? "-")}</span>
                  )}
                </td>
              </tr>
            ))}
            {!params.length && (
              <tr>
                <td colSpan={3} className="py-3 text-muted">
                  Tidak ada parameter tanda vital/ventilator — hanya laju pompa.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {d.pompa.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-bold">Laju pompa infus</h3>
          {d.pompa.map((p) => (
            <div key={p.perangkat_id} className="grid grid-cols-1 items-center gap-2 sm:grid-cols-2">
              <p className="text-sm">
                {p.perangkat_nama ?? p.perangkat_kode}: <b className="tabular-nums">{p.laju_ml_jam} mL/jam</b> <span className="text-xs text-subtle">({tanggalJam(p.waktu)})</span>
              </p>
              {bisa && (
                <Select
                  value={infus[p.perangkat_id] ?? ""}
                  onChange={(e) => setInfus({ ...infus, [p.perangkat_id]: e.target.value })}
                  placeholder="— Tidak dicatat sebagai titrasi —"
                  options={(d.infus_berjalan ?? []).map((i) => ({ value: String(i.id), label: `${i.obat} (${i.kategori})` }))}
                />
              )}
            </div>
          ))}
          {bisa && !(d.infus_berjalan ?? []).length && <p className="text-xs text-muted">Belum ada infus kontinu berjalan di flowsheet ICU pasien ini.</p>}
        </div>
      )}

      {bisa && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Kesadaran (AVPU, opsional)" hint="Tidak dikirim perangkat — isi bila dinilai">
              <Select value={kesadaran} onChange={(e) => setKesadaran(e.target.value)} placeholder="—" options={[{ value: "ALERT", label: "Alert" }, { value: "CONFUSION", label: "Confusion (baru)" }, { value: "VERBAL", label: "Verbal" }, { value: "PAIN", label: "Pain" }, { value: "UNRESPONSIVE", label: "Unresponsive" }]} />
            </Field>
            <Field label="Dukungan napas (opsional)" error={galat.dukungan_napas}>
              <Select value={dukungan} onChange={(e) => setDukungan(e.target.value)} placeholder="—" options={["SPONTAN", "NASAL", "MASKER", "NRM", "HFNC", "NIV", "VENTILATOR"].map((x) => ({ value: x, label: x }))} />
            </Field>
          </div>
          <Field label="Catatan" hint="Kosong = otomatis berisi kode perangkat sumber">
            <Textarea value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={255} rows={2} />
          </Field>
          {galat._ && <Alert tone="danger">{galat._}</Alert>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" icon={<ShieldAlert />} onClick={tolak} disabled={sibuk}>
              Tolak
            </Button>
            <Button icon={<Check />} onClick={setujui} loading={sibuk} disabled={d.identitas_cocok === 0}>
              Setujui ke flowsheet
            </Button>
          </div>
        </>
      )}
      {d.status === "MENUNGGU" && d.lewat_batas && <Alert tone="warning">Data melewati batas waktu validasi dan tidak dapat disetujui lagi.</Alert>}
    </div>
  );
}
