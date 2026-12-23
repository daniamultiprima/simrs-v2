"use client";

/**
 * SATUSEHAT RUJUKAN untuk satu rujukan KELUAR (N1-10, Playbook v6.1 — SANDBOX):
 *   1. pra permintaan (tipe perawatan, kelompok layanan, transportasi) → kriteria rujukan
 *   2. jawab kuesioner kriteria & jejaring wilayah → rekomendasi kandidat (jarak, strata, tempat tidur)
 *   3. RJ: kirim ServiceRequest + CarePlan ke 1 faskes → Nomor Rujukan Nasional
 *      RI/IGD/maternal/neonatal: kirim tugas rujukan ke ≥1 kandidat → persetujuan → ServiceRequest final
 *   Rujuk balik: ServiceRequest kategori SR000007 ke faskes asal → Nomor Rujuk Balik.
 * Data klinis diambil dari rujukan yang sudah dicatat (tidak ada form rujukan kedua).
 */
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { CheckCircle2, RefreshCw, Send } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Drawer } from "@/components/ui/modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Radio } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { Alert, ErrorState, Skeleton } from "@/components/ui/feedback";
import { LabelFase } from "@/features/satusehat/interop-page";
import { STATUS_SS, kunciOpsi, labelOpsi, useAksiRujukanSs, useReferensiRujukanSs, useStatusRujukanSs, type QItem, type Questionnaire, type StatusRujukanSs } from "./satusehat-api";

type Jawaban = Record<string, unknown>;

/** Isian satu Questionnaire (rekursif untuk grup). */
function IsiKuesioner({ q, nilai, onChange }: { q: Questionnaire; nilai: Jawaban; onChange: (j: Jawaban) => void }) {
  const set = (linkId: string, v: unknown) => onChange({ ...nilai, [linkId]: v });
  const render = (items: QItem[] = []) =>
    items.map((it) => {
      if (it.type === "display") return <p key={it.linkId} className="text-sm text-muted">{it.text}</p>;
      if (it.type === "group")
        return (
          <fieldset key={it.linkId} className="space-y-3 rounded-xl border border-border p-3">
            <legend className="px-1 text-sm font-semibold">{it.text ?? it.linkId}</legend>
            {render(it.item)}
          </fieldset>
        );
      const v = nilai[it.linkId];
      const label = `${it.text ?? it.linkId}`;
      let kontrol: ReactNode;
      if (it.type === "boolean") {
        kontrol = (
          <Select value={v === true ? "true" : v === false ? "false" : ""} onChange={(e) => set(it.linkId, e.target.value === "" ? undefined : e.target.value === "true")}>
            <option value="">— pilih —</option>
            <option value="true">Ya</option>
            <option value="false">Tidak</option>
          </Select>
        );
      } else if ((it.type === "choice" || it.type === "open-choice") && it.repeats) {
        const pilih = Array.isArray(v) ? (v as string[]) : [];
        kontrol = (
          <div className="flex flex-col gap-1.5">
            {(it.answerOption ?? []).map((o) => {
              const k = kunciOpsi(o);
              return <Checkbox key={k} label={labelOpsi(o)} checked={pilih.includes(k)} onChange={(e) => set(it.linkId, e.target.checked ? [...pilih, k] : pilih.filter((x) => x !== k))} />;
            })}
          </div>
        );
      } else if (it.type === "choice" || it.type === "open-choice") {
        kontrol = (
          <Select value={(v as string) ?? ""} onChange={(e) => set(it.linkId, e.target.value || undefined)}>
            <option value="">— pilih —</option>
            {(it.answerOption ?? []).map((o) => (
              <option key={kunciOpsi(o)} value={kunciOpsi(o)}>{labelOpsi(o)}</option>
            ))}
          </Select>
        );
      } else if (it.type === "integer" || it.type === "decimal") {
        kontrol = <Input type="number" step={it.type === "integer" ? 1 : "any"} value={(v as string | number | undefined) ?? ""} onChange={(e) => set(it.linkId, e.target.value === "" ? undefined : e.target.value)} />;
      } else if (it.type === "date") {
        kontrol = <Input type="date" value={(v as string) ?? ""} onChange={(e) => set(it.linkId, e.target.value || undefined)} />;
      } else {
        kontrol = <Input value={(v as string) ?? ""} maxLength={2000} onChange={(e) => set(it.linkId, e.target.value || undefined)} />;
      }
      return (
        <Field key={it.linkId} label={label} required={it.required}>
          {kontrol}
        </Field>
      );
    });
  return <div className="space-y-3">{render(q.item)}</div>;
}

function LangkahMulai({ d, onKirim, loading }: { d: StatusRujukanSs; onKirim: (b: Record<string, unknown>) => void; loading: boolean }) {
  const ref = useReferensiRujukanSs();
  const s = d.satusehat;
  const [v, setV] = useState({
    tipe_perawatan: s?.tipe_perawatan ?? d.saran.tipe_perawatan,
    kelompok_layanan: s?.kelompok_layanan ?? d.saran.kelompok_layanan ?? "",
    jenis_nakes: s?.jenis_nakes ?? "",
    transportasi: s?.transportasi ?? "",
    no_ambulans: s?.no_ambulans ?? "",
  });
  const [galat, setGalat] = useState<string | null>(null);
  return (
    <div className="space-y-3">
      <FormGrid>
        <Field label="Tipe perawatan" required hint="Rawat jalan: tanpa persetujuan; rawat inap/darurat: faskes tujuan menyetujui dulu">
          <Select value={v.tipe_perawatan} onChange={(e) => setV({ ...v, tipe_perawatan: e.target.value as typeof v.tipe_perawatan })} options={(ref.data?.tipe_perawatan ?? []).map((t) => ({ value: t.kode, label: t.label }))} />
        </Field>
        <Field label="Kelompok layanan (kompetensi)" hint="Lampiran 4 playbook — saran dari profil kompetensi">
          <Select value={v.kelompok_layanan} onChange={(e) => setV({ ...v, kelompok_layanan: e.target.value })}>
            <option value="">— tidak diisi —</option>
            {(ref.data?.kelompok_layanan ?? []).map((k) => (
              <option key={k.code} value={k.code}>{k.display.replace("Kelompok Layanan ", "")}</option>
            ))}
          </Select>
        </Field>
        <Field label="Transportasi" hint="Lampiran 2">
          <Select value={v.transportasi} onChange={(e) => setV({ ...v, transportasi: e.target.value })}>
            <option value="">— tidak diisi —</option>
            {(ref.data?.transportasi ?? []).map((t) => (
              <option key={t.kode} value={t.kode}>{t.label}</option>
            ))}
          </Select>
        </Field>
        <Field label="No. registrasi ambulans">
          <Input value={v.no_ambulans} maxLength={30} onChange={(e) => setV({ ...v, no_ambulans: e.target.value })} />
        </Field>
        <Field label="Jenis tenaga kesehatan pelaksana (SNOMED, opsional)" hint="Kode occupation SNOMED CT, mis. 309343006 Physician" error={galat ?? undefined}>
          <Input value={v.jenis_nakes} inputMode="numeric" maxLength={18} onChange={(e) => setV({ ...v, jenis_nakes: e.target.value.replace(/\D/g, "") })} />
        </Field>
      </FormGrid>
      <Button
        icon={<Send />}
        loading={loading}
        onClick={() => {
          if (v.jenis_nakes && !/^\d{6,18}$/.test(v.jenis_nakes)) return setGalat("Kode SNOMED 6–18 digit");
          setGalat(null);
          onKirim({ ...v, kelompok_layanan: v.kelompok_layanan || null, jenis_nakes: v.jenis_nakes || null, transportasi: v.transportasi || null, no_ambulans: v.no_ambulans || null });
        }}
      >
        Kirim pra permintaan
      </Button>
    </div>
  );
}

function PanelIsi({ id }: { id: number }) {
  const { can } = useAuth();
  const { data: d, isLoading, error, refetch } = useStatusRujukanSs(id);
  const aksi = useAksiRujukanSs(id);
  const [jawab, setJawab] = useState<{ kriteria: Jawaban; area: Jawaban } | null>(null);
  const [pilih, setPilih] = useState<string[]>([]);
  const [tujuanBalik, setTujuanBalik] = useState<string | null>(null);
  const boleh = can("rujukan.kelola");

  if (isLoading) return <Skeleton className="h-64" />;
  if (error || !d) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  const s = d.satusehat;
  const j = jawab ?? { kriteria: (s?.jawaban?.kriteria as Jawaban) ?? {}, area: (s?.jawaban?.area as Jawaban) ?? {} };
  const jalan = async (langkah: string, body?: Record<string, unknown>, pesan?: string) => {
    try {
      const r = await aksi.mutateAsync({ langkah, body });
      if (pesan) toast.success(pesan);
      if (r.satusehat?.pesan) toast.info(r.satusehat.pesan);
    } catch (e) {
      toastGagal(e);
    }
  };
  const persetujuan = s && s.tipe_perawatan !== "RAWAT_JALAN";
  const status = s?.status;

  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{d.rujukan.no_rujukan}</span>
        {d.rujukan.jenis === "RUJUK_BALIK" && <Badge tone="accent">Rujuk balik</Badge>}
        {s && <Badge tone={STATUS_SS[s.status].tone} dot>{STATUS_SS[s.status].label}</Badge>}
        <LabelFase kode="rujukan" />
      </div>
      {d.prasyarat.length > 0 && (
        <Alert tone="warning" title="Prasyarat">
          <ul className="list-disc pl-5">{d.prasyarat.map((p) => <li key={p}>{p}</li>)}</ul>
        </Alert>
      )}
      {s?.pesan && <Alert tone="info">{s.pesan}</Alert>}
      {s?.status === "TERKIRIM" && (
        <Alert tone="success" title={d.rujukan.jenis === "RUJUK_BALIK" ? "Nomor Rujuk Balik" : "Nomor Rujukan Nasional"}>
          <p className="font-mono text-base">{s.nomor_rujukan ?? "belum tersedia"}</p>
          <p className="text-xs">Tujuan: {s.nama_tujuan ?? s.org_tujuan} · ServiceRequest {s.service_request_id}</p>
          {!s.nomor_rujukan && boleh && (
            <Button size="xs" variant="outline" className="mt-2" icon={<RefreshCw />} loading={aksi.isPending} onClick={() => jalan("nomor")}>Muat ulang nomor</Button>
          )}
        </Alert>
      )}

      {boleh && d.rujukan.jenis === "RUJUK_BALIK" && status !== "TERKIRIM" && (
        <div className="space-y-3">
          <Field label="Faskes tujuan rujuk balik" required hint="Dari master faskes (Master Sarana Index) — SATUSEHAT Lanjutan → Master faskes">
            <Combobox endpoint="/satusehat-interop/faskes/options" value={tujuanBalik} onChange={(v) => setTujuanBalik((v as string) ?? null)} placeholder="Cari faskes asal (FKTP)" />
          </Field>
          <Button icon={<Send />} disabled={!tujuanBalik} loading={aksi.isPending} onClick={() => jalan("rujuk-balik", { org_id: tujuanBalik }, "Rujuk balik terkirim")}>
            Kirim rujuk balik
          </Button>
        </div>
      )}

      {boleh && d.rujukan.jenis !== "RUJUK_BALIK" && (!s || s.status === "DRAFT" || s.status === "GAGAL") && d.prasyarat.length === 0 && (
        <LangkahMulai d={d} loading={aksi.isPending} onKirim={(b) => jalan("mulai", b, "Pra permintaan terkirim")} />
      )}

      {boleh && s && (status === "KRITERIA" || status === "KANDIDAT") && (
        <div className="space-y-3 rounded-xl border border-border p-3">
          <p className="font-semibold">Kriteria rujukan & jejaring wilayah</p>
          {!s.kriteria?.kriteria && !s.kriteria?.area ? (
            <Button size="sm" variant="outline" icon={<RefreshCw />} loading={aksi.isPending} onClick={() => jalan("kriteria")}>Muat ulang kriteria</Button>
          ) : (
            <>
              {s.kriteria?.kriteria && <IsiKuesioner q={s.kriteria.kriteria} nilai={j.kriteria} onChange={(x) => setJawab({ ...j, kriteria: x })} />}
              {s.kriteria?.area && <IsiKuesioner q={s.kriteria.area} nilai={j.area} onChange={(x) => setJawab({ ...j, area: x })} />}
              <Button icon={<Send />} loading={aksi.isPending} onClick={() => jalan("kandidat", { jawaban: j }, "Pencarian kandidat terkirim")}>
                Cari kandidat faskes
              </Button>
            </>
          )}
        </div>
      )}

      {d.kandidat.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="font-semibold">Kandidat faskes rujukan</p>
            {boleh && status === "KANDIDAT" && (
              <Button size="xs" variant="ghost" icon={<RefreshCw />} loading={aksi.isPending} onClick={() => jalan("kandidat/muat")}>Muat ulang</Button>
            )}
          </div>
          {d.kandidat.map((k) => {
            const bisaPilih = boleh && (status === "KANDIDAT" || status === "DITOLAK_TUJUAN") && k.status === "KANDIDAT";
            return (
              <label key={k.org_id} className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3">
                {bisaPilih &&
                  (persetujuan ? (
                    <Checkbox checked={pilih.includes(k.org_id)} onChange={(e) => setPilih(e.target.checked ? [...pilih, k.org_id] : pilih.filter((x) => x !== k.org_id))} aria-label={`Pilih ${k.nama}`} />
                  ) : (
                    <Radio name="kandidat" checked={pilih[0] === k.org_id} onChange={() => setPilih([k.org_id])} aria-label={`Pilih ${k.nama}`} />
                  ))}
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{k.nama ?? k.org_id}</p>
                  <p className="text-xs text-muted">
                    {k.jarak ? `${Number(k.jarak)} ${k.jarak_satuan ?? ""} · ` : ""}strata {k.strata ?? "-"} · kode BPJS {k.kode_bpjs ?? "-"} · ID {k.org_id}
                  </p>
                  {k.catatan && <p className="text-xs text-danger">{k.catatan}</p>}
                </div>
                <Badge tone={k.status === "DITERIMA" || k.status === "DIPILIH" ? "success" : k.status === "DITOLAK" ? "danger" : k.status === "MENUNGGU" ? "warning" : "neutral"}>{k.status}</Badge>
              </label>
            );
          })}
          {boleh && (status === "KANDIDAT" || status === "DITOLAK_TUJUAN") && (
            <Button icon={<Send />} disabled={!pilih.length} loading={aksi.isPending} onClick={() => jalan("kirim", { org_ids: pilih }, persetujuan ? "Tugas rujukan terkirim ke faskes tujuan" : "Permintaan rujukan terkirim")}>
              {persetujuan ? `Kirim tugas rujukan (${pilih.length})` : "Kirim permintaan rujukan"}
            </Button>
          )}
          {boleh && status === "MENUNGGU_PERSETUJUAN" && (
            <Button variant="outline" icon={<RefreshCw />} loading={aksi.isPending} onClick={() => jalan("persetujuan")}>Cek persetujuan faskes tujuan</Button>
          )}
          {boleh && status === "DISETUJUI" && (
            <div className="flex flex-wrap gap-2">
              {d.kandidat.filter((k) => k.status === "DITERIMA").map((k) => (
                <Button key={k.org_id} icon={<CheckCircle2 />} loading={aksi.isPending} onClick={() => jalan("final", { org_id: k.org_id }, "Permintaan rujukan terkirim")}>
                  Rujuk ke {k.nama ?? k.org_id}
                </Button>
              ))}
              <Button variant="outline" icon={<RefreshCw />} loading={aksi.isPending} onClick={() => jalan("persetujuan")}>Cek ulang</Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function SatusehatRujukanDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  return (
    <Drawer open onOpenChange={(o) => !o && onClose()} title="SATUSEHAT Rujukan" description="Playbook Rujukan Pasien v6.1 — pra permintaan, rekomendasi faskes berbasis kompetensi, permintaan rujukan, persetujuan, rujuk balik." width="max-w-3xl">
      <PanelIsi id={id} />
    </Drawer>
  );
}
