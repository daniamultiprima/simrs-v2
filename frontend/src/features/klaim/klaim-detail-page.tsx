"use client";

/**
 * DETAIL KLAIM — audit pra-kirim (checklist), koding ICD-10/ICD-9-CM,
 * grouping (E-Klaim / manual), finalisasi, kirim, verifikasi BPJS, riwayat status,
 * berkas klaim elektronik (E-Klaim file_upload), TTE resume DPJP, & selisih naik kelas JKN.
 */
import { useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, ArrowLeft, CheckCircle2, ListChecks, Plus, Save, Trash2, XCircle } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggalJam, tanggalSingkat } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader, DescList } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { Select } from "@/components/ui/input";
import { ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { cn } from "@/lib/cn";
import { SimpleFormModal, opsi } from "@/features/bpjs/blocks";
import { hariIni } from "@/features/bpjs/api";
import { LpkButton, TglPulangSepButton } from "@/features/bpjs/klaim-bpjs-actions";
import { statusInfo, useKlaimDetail, type KlaimDetail } from "./api";
import { BerkasKlaimPanel } from "./berkas-panel";
import { TteResumePanel } from "./tte-resume-panel";
import { NaikKelasPanel } from "./naik-kelas-panel";
import { EklaimLanjutPanel } from "./eklaim-lanjut-panel";
import { SengketaPanel } from "./sengketa-panel";
import { KATEGORI_SENGKETA } from "./api-lanjut";
import { SaranKodingAi, type KodeDiterimaAi } from "@/features/ai/saran-koding-panel";

type Dx ={ kode: string; tipe: string; nama?: string | null };
type Px = { kode: string; nama?: string | null };

export function KlaimDetailPage({ kunjunganId }: { kunjunganId: number }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data, isLoading, error, refetch } = useKlaimDetail(kunjunganId);
  const [busy, setBusy] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const [verif, setVerif] = useState(false);
  const [bayar, setBayar] = useState(false);

  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;

  const { klaim, kunjungan: k, audit } = data;
  const st = statusInfo(klaim.status);
  const bisaKoding = ["DRAFT", "KODING", "SIAP", "GROUPED", "PENDING"].includes(klaim.status) && can("klaim.koding");
  const refresh = () => qc.invalidateQueries({ queryKey: ["klaim"] });

  const aksi = async (nama: string, path: string, body?: unknown, pesan?: string) => {
    setBusy(nama);
    try {
      await api.post(`/klaim/${kunjunganId}/${path}`, body);
      toast.success(pesan ?? "Berhasil");
      refresh();
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(null);
    }
  };

  const error_ = audit.hasil.filter((h) => !h.ok && h.severity === "error");
  const warn = audit.hasil.filter((h) => !h.ok && h.severity === "peringatan");

  return (
    <div className="space-y-6">
      <Link href="/klaim" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> Klaim JKN
      </Link>

      <Card>
        <CardHeader
          title={k.pasien_nama}
          description={`${k.no_rm} · ${k.no_registrasi} · ${k.unit_nama}`}
          actions={<Badge tone={st.tone} dot>{st.label}</Badge>}
        />
        <DescList
          cols={3}
          items={[
            { label: "No. SEP", value: klaim.no_sep },
            { label: "Jenis rawat", value: k.jenis },
            { label: "Masuk – pulang", value: `${tanggalSingkat(k.waktu_daftar)} – ${tanggalSingkat(k.waktu_selesai)}` },
            { label: "DPJP", value: k.dokter_nama },
            { label: "Tarif RS", value: rupiah(klaim.tarif_rs) },
            { label: "Hasil grouping", value: klaim.kode_grup ? `${klaim.kode_grup} — ${klaim.deskripsi_grup ?? ""} (${rupiah(klaim.tarif_klaim)})` : "-" },
            { label: "Disetujui BPJS", value: klaim.nominal_disetujui != null ? rupiah(klaim.nominal_disetujui) : "-" },
            { label: "Dibayar", value: klaim.nominal_dibayar != null ? `${rupiah(klaim.nominal_dibayar)} (${tanggalSingkat(klaim.tgl_bayar)})` : "-" },
            { label: "Catatan verifikator", value: klaim.catatan_verifikator },
          ]}
        />
        <div className="mt-5 flex flex-wrap gap-2 border-t border-border pt-4">
          {/* DRAFT dengan koding RME yang sudah benar → koder langsung menandai siap (server: DRAFT → KODING → SIAP).
              Sebelumnya tombol tidak muncul di DRAFT, koder harus mengubah koding pura-pura dulu. */}
          {(data.transisi.includes("SIAP") || klaim.status === "DRAFT") && can("klaim.koding") && (
            <Button loading={busy === "siap"} disabled={!audit.lolos} onClick={() => aksi("siap", "siap", undefined, "Klaim siap grouping")}>Tandai siap</Button>
          )}
          {data.transisi.includes("GROUPED") && can("klaim.koding", "klaim.kelola") && (
            <>
              <Button loading={busy === "grouping"} onClick={() => aksi("grouping", "grouping", undefined, "Grouping selesai")}>Grouping via E-Klaim</Button>
              <Button variant="outline" onClick={() => setManual(true)}>Input hasil grouping manual</Button>
            </>
          )}
          {data.transisi.includes("FINAL") && can("klaim.kelola") && (
            <Button variant="success" loading={busy === "final"} disabled={!audit.lolos} onClick={() => aksi("final", "final", undefined, "Klaim difinalkan")}>Finalkan klaim</Button>
          )}
          {data.transisi.includes("TERKIRIM") && can("klaim.kelola") && (
            <>
              <Button loading={busy === "kirim"} onClick={() => aksi("kirim", "kirim", {}, "Terkirim ke BPJS")}>Kirim via E-Klaim</Button>
              <Button variant="outline" onClick={() => aksi("kirim", "kirim", { manual: true }, "Ditandai terkirim")}>Tandai terkirim (kolektif)</Button>
            </>
          )}
          {["LAYAK", "PENDING", "DISPUTE", "TIDAK_LAYAK"].some((x) => data.transisi.includes(x as never)) && can("klaim.kelola") && (
            <Button variant="outline" onClick={() => setVerif(true)}>Input hasil verifikasi BPJS</Button>
          )}
          {data.transisi.includes("DIBAYAR") && can("klaim.kelola") && (
            <Button variant="success" onClick={() => setBayar(true)}>Catat pembayaran BPJS</Button>
          )}
          {/* [BPJS] Tanggal pulang SEP (rawat inap) & LPK VClaim langsung dari klaim. */}
          {klaim.no_sep && k.jenis === "RI" && can("bpjs.sep", "rawat_inap.layani", "klaim.koding", "klaim.kelola") && (
            <TglPulangSepButton noSep={klaim.no_sep} tglPulang={k.waktu_selesai} statusAwal={{ MENINGGAL: "4", APS: "3" }[String(k.cara_pulang ?? "")] ?? "1"} />
          )}
          {klaim.no_sep && can("bpjs.lpk", "klaim.koding") && <LpkButton kunjunganId={kunjunganId} />}
          {data.transisi.includes("KODING") && ["FINAL", "PENDING", "GROUPED", "SIAP"].includes(klaim.status) && can("klaim.kelola", "klaim.koding") && (
            <Button
              variant="ghost"
              onClick={async () => {
                const r = await confirm({ title: "Buka ulang koding?", description: "Hasil grouping akan dihapus dan klaim kembali ke tahap koding.", reason: true });
                if (r && typeof r === "object") aksi("buka", "buka", { alasan: r.reason }, "Koding dibuka ulang");
              }}
            >
              Buka ulang koding
            </Button>
          )}
        </div>
      </Card>

      {/* grid-cols-1 = minmax(0,1fr): tanpa ini kolom tunggal di HP melebar mengikuti isi
          (baris koding + pilihan tipe) → halaman bergeser horizontal (613px pada layar 390px). */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-6">
          {/* Audit pra-kirim */}
          <Card>
            <CardHeader
              icon={<ListChecks />}
              title="Audit pra-kirim"
              description={`${audit.error} kesalahan · ${audit.peringatan} peringatan${audit.error ? " — klaim tidak bisa difinalkan" : ""}`}
              actions={audit.lolos ? <Badge tone="success">Lolos</Badge> : <Badge tone="danger">Perlu perbaikan</Badge>}
            />
            <ul className="space-y-2">
              {[...error_, ...warn, ...audit.hasil.filter((h) => h.ok)].map((h) => (
                <li key={h.kode} className={cn("flex items-start gap-3 rounded-xl border px-3 py-2 text-sm", h.ok ? "border-border" : h.severity === "error" ? "border-danger/30 bg-danger-soft" : "border-warning/30 bg-warning-soft")}>
                  {h.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : h.severity === "error" ? <XCircle className="mt-0.5 size-4 shrink-0 text-danger" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />}
                  <span className="min-w-0 flex-1">{h.pesan}</span>
                  {!h.ok && <Badge tone={h.severity === "error" ? "danger" : "warning"}>{h.severity}</Badge>}
                </li>
              ))}
            </ul>
          </Card>

          {/* Koding — editor diremount saat data koding dari server berubah. */}
          <KodingEditor key={JSON.stringify(data.koding)} kunjunganId={kunjunganId} koding={data.koding} editable={bisaKoding} onSaved={refresh} />

          {/* Berkas pendukung E-Klaim (dibangkitkan dari RME/tagihan → file_upload setelah grouping). */}
          <BerkasKlaimPanel kunjunganId={kunjunganId} />
        </div>

        <div className="min-w-0 space-y-6">
          {/* N1-06/07/08: payor, SITB, special CMG stage 2, data klinis E-Klaim 5.10.6 · N2-01 pending/dispute. */}
          <EklaimLanjutPanel kunjunganId={kunjunganId} />
          <SengketaPanel kunjunganId={kunjunganId} />
          <TteResumePanel kunjunganId={kunjunganId} />
          {/* Hanya tampil untuk rawat inap JKN (atau info poli eksekutif). */}
          <NaikKelasPanel kunjunganId={kunjunganId} />
          <Card>
            <CardHeader title="Rincian tagihan RS" />
            <ul className="space-y-1 text-sm">
              {data.tagihan.map((t) => (
                <li key={t.sumber} className="flex justify-between"><span className="text-muted">{t.sumber}</span><span className="tabular font-semibold">{rupiah(t.subtotal)}</span></li>
              ))}
              <li className="flex justify-between border-t border-border pt-2 font-bold"><span>Total</span><span className="tabular">{rupiah(klaim.tarif_rs)}</span></li>
            </ul>
          </Card>
          <Card>
            <CardHeader title="Riwayat status" />
            <ol className="relative space-y-4 border-l border-border pl-5">
              {data.riwayat.map((r) => (
                <li key={r.id}>
                  <span className="absolute -left-1.5 mt-1 size-3 rounded-full bg-primary-600" />
                  <p className="text-sm font-semibold">{statusInfo(r.ke_status).label}</p>
                  <p className="text-xs text-muted">{tanggalJam(r.created_at)} · {r.pengguna_nama ?? "Sistem"}</p>
                  {r.catatan && <p className="text-xs">{r.catatan}</p>}
                </li>
              ))}
              {!data.riwayat.length && <li className="text-sm text-muted">Belum ada riwayat.</li>}
            </ol>
          </Card>
        </div>
      </div>

      <SimpleFormModal
        open={manual}
        onOpenChange={setManual}
        title="Hasil grouping manual"
        description="Untuk RS yang melakukan grouping langsung di aplikasi E-Klaim."
        fields={[
          { key: "kode_grup", label: "Kode CBG / iDRG", required: true, upper: true },
          { key: "tarif_klaim", label: "Tarif klaim (Rp)", type: "money", required: true },
          { key: "deskripsi", label: "Deskripsi grup", span: true },
          { key: "severity", label: "Severity", hint: "mis. I / II / III" },
        ]}
        submit={async (v) => {
          await api.post(`/klaim/${kunjunganId}/grouping-manual`, tanpaKosong(v));
          toast.success("Hasil grouping tersimpan");
          refresh();
        }}
      />
      <SimpleFormModal
        open={bayar}
        onOpenChange={setBayar}
        title="Pembayaran klaim BPJS"
        description="Dana klaim diterima → piutang BPJS dilunasi otomatis; selisih dengan tarif RS dicatat sebagai selisih klaim."
        fields={[
          { key: "nominal", label: "Nominal dibayar (Rp)", type: "money", required: true, default: String(klaim.nominal_disetujui ?? klaim.tarif_klaim ?? ""), hint: "Maksimal sebesar nominal disetujui BPJS" },
          { key: "tanggal", label: "Tanggal bayar", type: "date", required: true, max: hariIni() },
        ]}
        submit={async (v) => {
          await api.post("/klaim/bayar", { tanggal: v.tanggal, items: [{ kunjungan_id: kunjunganId, nominal: Number(v.nominal) }] });
          toast.success("Pembayaran klaim tercatat");
          refresh();
        }}
      />
      <SimpleFormModal
        open={verif}
        onOpenChange={setVerif}
        title="Hasil verifikasi BPJS"
        fields={[
          { key: "status", label: "Status", type: "select", options: opsi({ LAYAK: "Layak", PENDING: "Pending", DISPUTE: "Dispute", TIDAK_LAYAK: "Tidak layak" }), default: "LAYAK", required: true },
          { key: "nominal_disetujui", label: "Nominal disetujui (Rp)", type: "money", default: String(klaim.tarif_klaim ?? "") },
          { key: "tanggal", label: "Tanggal verifikasi", type: "date", max: hariIni() },
          { key: "kategori", label: "Kategori alasan (pending/dispute)", type: "select", options: [{ value: "", label: "-" }, ...opsi(KATEGORI_SENGKETA)], hint: "Dipakai untuk rekap penyebab pending & tenggat tanggapan" },
          { key: "catatan", label: "Catatan verifikator", type: "textarea", span: true },
        ]}
        submit={async (v) => {
          const sengketa = v.status === "PENDING" || v.status === "DISPUTE";
          await api.post(`/klaim/${kunjunganId}/verifikasi`, {
            ...tanpaKosong(v),
            kategori: sengketa ? v.kategori || undefined : undefined,
            nominal_disetujui: v.status === "LAYAK" && v.nominal_disetujui ? Number(v.nominal_disetujui) : undefined,
          });
          toast.success("Hasil verifikasi tersimpan");
          refresh();
        }}
      />
    </div>
  );
}

/** Isian kosong tidak dikirim → server memakai nilai bawaan (tanggal hari ini, severity dari kode grup). */
const tanpaKosong = (v: Record<string, string>) => Object.fromEntries(Object.entries(v).filter(([, x]) => String(x ?? "").trim() !== ""));

/** Editor koding klaim (state awal dari server; disimpan ke klaim.koding, RME tidak berubah). */
function KodingEditor({ kunjunganId, koding, editable, onSaved }: { kunjunganId: number; koding: KlaimDetail["koding"]; editable: boolean; onSaved: () => void }) {
  const [dx, setDx] = useState<Dx[]>(koding.diagnosa);
  const [px, setPx] = useState<Px[]>(koding.prosedur);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const simpan = async () => {
    setSaving(true);
    try {
      await api.put(`/klaim/${kunjunganId}/koding`, { diagnosa: dx.map(({ kode, tipe }) => ({ kode, tipe })), prosedur: px.map(({ kode }) => ({ kode })) });
      toast.success("Koding tersimpan");
      onSaved();
    } catch (e) {
      toastGagal(e);
    } finally {
      setSaving(false);
    }
  };
  // N3-01: kode yang DITERIMA koder dari saran AI masuk ke form (belum tersimpan — tetap lewat "Simpan koding").
  const terimaAi = (s: KodeDiterimaAi) => {
    if (s.jenis === "ICD10") {
      if (dx.some((x) => x.kode === s.kode)) return false;
      const tipe = s.tipe ?? "SEKUNDER";
      setDx((d) => [...(tipe === "PRIMER" ? d.map((x) => (x.tipe === "PRIMER" ? { ...x, tipe: "SEKUNDER" } : x)) : d), { kode: s.kode, nama: s.nama, tipe }]);
    } else {
      if (px.some((x) => x.kode === s.kode)) return false;
      setPx((p) => [...p, { kode: s.kode, nama: s.nama }]);
    }
    setDirty(true);
    return true;
  };
  return (
    <Card>
      <CardHeader
        title="Koding"
        description={koding.sumber === "RME" ? "Diambil dari diagnosis & prosedur di RME. Ubah bila perlu — tersimpan sebagai koding klaim (RME tidak berubah)." : "Koding oleh koder."}
        actions={editable && <Button size="sm" icon={<Save />} loading={saving} disabled={!dirty} onClick={simpan}>Simpan koding</Button>}
      />
      <p className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">Diagnosis (ICD-10)</p>
      <KodeList items={dx} editable={editable} tipe onChange={(v) => { setDx(v as Dx[]); setDirty(true); }} endpoint="/lookup/icd10" />
      <p className="mb-2 mt-5 text-xs font-bold uppercase tracking-wide text-muted">Prosedur (ICD-9-CM)</p>
      <KodeList items={px} editable={editable} onChange={(v) => { setPx(v); setDirty(true); }} endpoint="/lookup/icd9" />
      {dirty && <p className="mt-3 text-xs text-warning">Ada perubahan koding yang belum disimpan.</p>}
      <SaranKodingAi kunjunganId={kunjunganId} bisaTerapkan={editable} onTerima={terimaAi} />
    </Card>
  );
}

/** Daftar kode ICD yang bisa ditambah / dihapus / diubah tipenya. */
function KodeList<T extends { kode: string; nama?: string | null; tipe?: string }>({ items, onChange, editable, tipe, endpoint }: { items: T[]; onChange: (v: T[]) => void; editable: boolean; tipe?: boolean; endpoint: string }) {
  return (
    <div className="space-y-2">
      {items.map((it, i) => (
        <div key={`${it.kode}-${i}`} className="flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm">
          <span className="tabular w-16 shrink-0 font-bold">{it.kode}</span>
          <span className="min-w-0 flex-1 truncate">{it.nama ?? ""}</span>
          {tipe && (
            <Select
              className="w-36"
              value={it.tipe}
              disabled={!editable}
              onChange={(e) => onChange(items.map((x, j) => (j === i ? { ...x, tipe: e.target.value } : e.target.value === "PRIMER" && x.tipe === "PRIMER" ? { ...x, tipe: "SEKUNDER" } : x)))}
              options={opsi({ PRIMER: "Utama", SEKUNDER: "Sekunder", KOMPLIKASI: "Komplikasi", PENYEBAB_LUAR: "Penyebab luar" })}
            />
          )}
          {editable && <Button size="icon-sm" variant="danger-ghost" aria-label="Hapus" onClick={() => onChange(items.filter((_, j) => j !== i))}><Trash2 /></Button>}
        </div>
      ))}
      {editable && (
        <div className="flex items-center gap-2">
          <Plus className="size-4 text-subtle" />
          <Combobox
            endpoint={endpoint}
            minChars={2}
            value={null}
            onChange={(v, opt) => {
              if (!v || items.some((x) => x.kode === v)) return;
              const nama = (opt as { nama?: string } | null)?.nama ?? null;
              onChange([...items, { kode: String(v), nama, ...(tipe ? { tipe: items.some((x) => x.tipe === "PRIMER") ? "SEKUNDER" : "PRIMER" } : {}) } as unknown as T]);
            }}
            placeholder="Tambah kode…"
            clearable={false}
          />
        </div>
      )}
    </div>
  );
}

export type { KlaimDetail };
