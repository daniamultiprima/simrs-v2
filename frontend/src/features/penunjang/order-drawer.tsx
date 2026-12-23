"use client";

/**
 * DRAWER PROSES ORDER — petugas lab/radiologi mengerjakan order langkah demi langkah:
 *   Terima → (Lab) Ambil sampel → Input hasil → Validasi
 *
 * Lab / PA / mikrobiologi: form input hasil baru tersedia setelah sampel/spesimen dicatat (server menolak
 * 409 SAMPEL_BELUM_DICATAT — waktu sampel dipakai untuk TAT). Radiologi & endoskopi tanpa tahap sampel.
 *
 * Input hasil lab dirancang untuk kecepatan: tekan Enter untuk pindah ke
 * parameter berikutnya, flag (H/L/KRITIS) tampil langsung saat mengetik.
 */
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, ClipboardCheck, Droplet, Inbox, PhoneCall, Printer, Save, ScanLine, XCircle } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import { jenisKelamin, tanggalJam, toInputDateTime, umur } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useQueryClient } from "@tanstack/react-query";
import { Drawer } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Alert, Spinner } from "@/components/ui/feedback";
import { DescList } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm";
import { HasilView } from "./hasil-view";
import { LampiranGallery } from "@/components/media/lampiran-gallery";
import { FileDropzone } from "@/components/media/file-dropzone";
import { uploadLampiran } from "@/components/media/lampiran-panel";
import { cekNilaiAngka, FLAG_STYLE, hitungFlag, penunjangKeys, STATUS_ORDER, useOrder, useOrderAction, type OrderPenunjang } from "./api";
import { JENIS_PENUNJANG } from "./jenis";

const VALIDASI_KHUSUS_DOKTER: string[] = ["RADIOLOGI", "PA", "ENDOSKOPI"];
import { useSyncedState } from "./use-synced-state";
import { HasilEndoskopiInput, HasilMikroInput, HasilPAInput } from "./hasil-lanjut-input";
import { DicomViewerButton } from "./dicom-viewer";
import { UsgOrderSection } from "@/features/usg/usg-order-section";
import { ImagingStatusPanel } from "@/features/satusehat/imaging-status";

/** Tombol buka viewer PACS (radiologi) — URL dibentuk server dari template integrasi PACS. */
function PacsButton({ orderId }: { orderId: number }) {
  const [loading, setLoading] = useState(false);
  const buka = async () => {
    setLoading(true);
    try {
      const r = await api.get<{ aktif: boolean; items: { order_item_id: number; accession: string; url: string | null }[] }>(`/penunjang/order/${orderId}/pacs`);
      const url = r.items.find((i) => i.url)?.url;
      if (!r.aktif || !url) toast.info("Integrasi PACS belum diaktifkan (Pengaturan → Integrasi → PACS)");
      else window.open(url, "_blank", "noopener,noreferrer");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };
  return (
    <Button variant="outline" icon={<ScanLine />} loading={loading} onClick={buka}>
      Buka di PACS
    </Button>
  );
}

/** Grid input hasil lab. */
function HasilLabInput({ order, onSaved }: { order: OrderPenunjang; onSaved: () => void }) {
  const action = useOrderAction();
  // Isi nilai awal dari hasil tersimpan (diinisialisasi ulang saat order direfetch).
  const [values, setValues] = useSyncedState<Record<string, string>>(order, () => {
    const init: Record<string, string> = {};
    for (const it of order.items ?? []) for (const p of it.parameter) init[`${it.id}:${p.id}`] = p.hasil?.nilai ?? "";
    return init;
  });
  const refs = useRef<(HTMLInputElement | null)[]>([]);

  const rows = useMemo(() => (order.items ?? []).filter((i) => i.status !== "BATAL").flatMap((it) => it.parameter.map((p) => ({ it, p }))), [order]);
  const dirty = rows.some(({ it, p }) => (values[`${it.id}:${p.id}`] ?? "") !== (p.hasil?.nilai ?? ""));

  const save = async () => {
    const hasil = rows
      .filter(({ it, p }) => (values[`${it.id}:${p.id}`] ?? "") !== (p.hasil?.nilai ?? ""))
      .map(({ it, p }) => ({ order_item_id: it.id, parameter_id: p.id, nilai: values[`${it.id}:${p.id}`] ?? "" }));
    if (!hasil.length) return toast.info("Tidak ada perubahan");
    // Angka tidak valid / negatif ditolak server — tampilkan lebih dulu & fokus ke kolomnya.
    const salah = rows.map(({ it, p }, idx) => ({ idx, pesan: cekNilaiAngka(p, values[`${it.id}:${p.id}`] ?? "") })).find((x) => x.pesan);
    if (salah) {
      refs.current[salah.idx]?.focus();
      return toast.error(salah.pesan);
    }
    try {
      const res = await action.mutateAsync({ method: "put", path: `/penunjang/order/${order.id}/hasil-lab`, body: { hasil } });
      const kritis = ((res as { kritis?: { parameter: string; nilai: string }[] }).kritis ?? []);
      if (kritis.length) toast.error(`Nilai KRITIS: ${kritis.map((k) => `${k.parameter} ${k.nilai}`).join(", ")} — segera laporkan ke DPJP`, { duration: 12000 });
      else toast.success("Hasil tersimpan");
      onSaved();
    } catch (e) {
      toastGagal(e);
    }
  };

  if (!rows.length) return <p className="text-sm text-muted">Pemeriksaan ini belum memiliki parameter. Gunakan isian hasil teks di bawah.</p>;

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-sm">
          <thead className="bg-surface-2 text-xs text-muted">
            <tr>
              <th className="px-3 py-2 text-left">Parameter</th>
              <th className="w-40 px-3 py-2 text-left">Hasil</th>
              <th className="w-24 px-3 py-2 text-left">Flag</th>
              <th className="px-3 py-2 text-left">Satuan</th>
              <th className="px-3 py-2 text-left">Rujukan</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ it, p }, idx) => {
              const key = `${it.id}:${p.id}`;
              const flag = hitungFlag(p, values[key] ?? "");
              // Baris judul pemeriksaan bila item berganti.
              const header = idx === 0 || rows[idx - 1].it.id !== it.id;
              return [
                header && (
                  <tr key={`h-${it.id}`} className="bg-surface-2/50">
                    <td colSpan={5} className="px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-muted">
                      {it.layanan_nama}
                    </td>
                  </tr>
                ),
                <tr key={key} className={cn("border-t border-border", (flag === "HH" || flag === "LL") && "bg-danger-soft")}>
                  <td className="px-3 py-1.5">{p.nama}</td>
                  <td className="px-3 py-1.5">
                    <input
                      ref={(el) => {
                        refs.current[idx] = el;
                      }}
                      value={values[key] ?? ""}
                      onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          const next = refs.current[idx + 1];
                          if (next) next.focus();
                          else save();
                        }
                      }}
                      inputMode={p.tipe_hasil === "ANGKA" ? "decimal" : "text"}
                      maxLength={100}
                      className="tabular h-8 w-full rounded-md border border-border-strong bg-surface px-2 text-right outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-600/15 aria-[invalid=true]:border-danger"
                      aria-label={`Hasil ${p.nama}`}
                      aria-invalid={cekNilaiAngka(p, values[key] ?? "") ? true : undefined}
                    />
                  </td>
                  <td className={cn("px-3 py-1.5 text-xs", flag ? FLAG_STYLE[flag].cls : "")}>{cekNilaiAngka(p, values[key] ?? "") ? <span className="font-semibold text-danger">Tidak valid</span> : flag && flag !== "N" ? FLAG_STYLE[flag].label : flag === "N" ? <span className="text-success">Normal</span> : ""}</td>
                  <td className="px-3 py-1.5 text-muted">{p.satuan}</td>
                  <td className="px-3 py-1.5 text-muted">{p.nilai_rujukan}</td>
                </tr>,
              ];
            })}
          </tbody>
        </table>
      </div>
      <div className="flex justify-end">
        <Button icon={<Save />} onClick={save} loading={action.isPending} disabled={!dirty}>
          Simpan Hasil
        </Button>
      </div>
    </div>
  );
}

/** Isian hasil teks (expertise radiologi / lab non-parameter). */
function HasilTeksInput({ order, onSaved }: { order: OrderPenunjang; onSaved: () => void }) {
  const action = useOrderAction();
  const items = (order.items ?? []).filter((i) => i.status !== "BATAL" && (order.jenis === "RADIOLOGI" || i.parameter.length === 0));
  const [values, setValues] = useSyncedState<Record<number, { hasil_teks: string; kesan: string }>>(order, () =>
    Object.fromEntries((order.items ?? []).map((i) => [i.id, { hasil_teks: i.hasil_teks ?? "", kesan: i.kesan ?? "" }])),
  );

  if (!items.length) return null;
  const save = async () => {
    if (items.every((i) => !values[i.id]?.hasil_teks?.trim() && !values[i.id]?.kesan?.trim())) {
      toast.error(order.jenis === "RADIOLOGI" ? "Isi hasil / ekspertise terlebih dahulu" : "Isi hasil terlebih dahulu");
      return;
    }
    try {
      await action.mutateAsync({ method: "put", path: `/penunjang/order/${order.id}/hasil-teks`, body: { items: items.map((i) => ({ order_item_id: i.id, ...values[i.id] })) } });
      toast.success("Hasil tersimpan");
      onSaved();
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-4">
      {items.map((i) => (
        <div key={i.id} className="space-y-3 rounded-xl border border-border p-4">
          <p className="font-bold">{i.layanan_nama}</p>
          <Field label={order.jenis === "RADIOLOGI" ? "Hasil / ekspertise" : "Hasil"}>
            <Textarea rows={6} value={values[i.id]?.hasil_teks ?? ""} onChange={(e) => setValues((v) => ({ ...v, [i.id]: { ...v[i.id], hasil_teks: e.target.value } }))} />
          </Field>
          <Field label="Kesan">
            <Textarea rows={2} value={values[i.id]?.kesan ?? ""} onChange={(e) => setValues((v) => ({ ...v, [i.id]: { ...v[i.id], kesan: e.target.value } }))} />
          </Field>
        </div>
      ))}
      <div className="flex justify-end">
        <Button icon={<Save />} onClick={save} loading={action.isPending}>
          Simpan Hasil
        </Button>
      </div>
    </div>
  );
}

/**
 * Lampiran hasil (PDF hasil alat, foto, DICOM). Diunggah lewat modul lampiran
 * generik (mendukung DICOM & progres), ditampilkan dengan MediaViewer / PdfViewer.
 */
function LampiranInput({ order, onChanged }: { order: OrderPenunjang; onChanged: () => void }) {
  const [progress, setProgress] = useState<number | null>(null);
  const confirm = useConfirm();
  const upload = async (files: File[]) => {
    for (const file of files) {
      setProgress(0);
      try {
        await uploadLampiran(file, "order_penunjang", order.id, undefined, setProgress);
        toast.success(`${file.name} diunggah`);
      } catch (e) {
        toast.error(errorMessage(e));
      }
    }
    setProgress(null);
    onChanged();
  };
  const hapus = async (id: number) => {
    if (!(await confirm({ title: "Hapus lampiran ini?", tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await api.delete(`/penunjang/lampiran/${id}`);
      toast.success("Lampiran dihapus");
      onChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const items = (order.lampiran ?? []).map((l) => ({ id: l.id, url: `/api/v1/lampiran/${l.id}`, name: l.nama_asli, mime: l.mime }));
  return (
    <div className="space-y-3">
      <LampiranGallery items={items} onDelete={hapus} inlinePdf />
      <FileDropzone accept="application/pdf,image/png,image/jpeg,image/webp,.dcm,application/dicom" maxSizeMb={10} multiple onFiles={upload} disabled={progress !== null} />
      {progress !== null && (
        <div className="h-1.5 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-valuenow={progress}>
          <div className="h-full bg-primary-600 transition-[width]" style={{ width: `${progress}%` }} />
        </div>
      )}
    </div>
  );
}

const MEDIA_LAPOR = [
  { value: "TELEPON", label: "Telepon" },
  { value: "LANGSUNG", label: "Langsung (lisan)" },
  { value: "PESAN", label: "Pesan tertulis / SIMRS" },
];

/**
 * PELAPORAN NILAI KRITIS (SKP 2 — komunikasi efektif; INM pelaporan hasil kritis ≤ 30 menit).
 * Petugas mencatat kepada siapa hasil kritis dilaporkan, kapan, media, dan konfirmasi
 * baca ulang. Hasil berisi nilai kritis tidak bisa divalidasi sebelum laporan tercatat.
 */
function LaporKritis({ order, bolehLapor }: { order: OrderPenunjang; bolehLapor: boolean }) {
  const action = useOrderAction();
  const [penerima, setPenerima] = useState("");
  const [media, setMedia] = useState("TELEPON");
  const [waktu, setWaktu] = useState(() => toInputDateTime());
  const [bacaUlang, setBacaUlang] = useState(false);
  const [catatan, setCatatan] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const kritis = (order.items ?? []).flatMap((it) => it.parameter.filter((p) => p.hasil && (p.hasil.flag === "HH" || p.hasil.flag === "LL")).map((p) => `${p.nama} ${p.hasil!.nilai}${p.satuan ? ` ${p.satuan}` : ""}`));
  if (order.jenis !== "LAB" || !kritis.length) return null;

  if (order.kritis_lapor_at) {
    const m = MEDIA_LAPOR.find((x) => x.value === order.kritis_media)?.label ?? order.kritis_media ?? "-";
    return (
      <Alert tone="success" title="Nilai kritis sudah dilaporkan">
        {tanggalJam(order.kritis_lapor_at)} · kepada {order.kritis_penerima} ({m}) · oleh {order.kritis_pelapor_nama ?? "-"} · baca ulang terkonfirmasi
        {order.kritis_catatan ? ` · ${order.kritis_catatan}` : ""}
      </Alert>
    );
  }

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!penerima.trim()) e.penerima = "Isi nama & profesi penerima laporan";
    if (!waktu) e.waktu = "Waktu lapor wajib diisi";
    else if (waktu > toInputDateTime()) e.waktu = "Waktu lapor tidak boleh melebihi waktu sekarang";
    if (!bacaUlang) e.baca_ulang = "Konfirmasi bahwa penerima sudah membaca ulang hasil";
    setErrors(e);
    if (Object.keys(e).length) return;
    try {
      await action.mutateAsync({
        path: `/penunjang/order/${order.id}/lapor-kritis`,
        body: { penerima: penerima.trim(), media, waktu: waktu.replace("T", " "), baca_ulang: true, catatan: catatan.trim() || null },
      });
      toast.success("Pelaporan nilai kritis tercatat");
    } catch (err) {
      toastGagal(err, { setFields: setErrors });
    }
  };

  return (
    <section className="space-y-3 rounded-xl border border-danger/40 bg-danger-soft/40 p-4">
      <div className="flex items-start gap-2">
        <PhoneCall className="mt-0.5 size-4 shrink-0 text-danger" />
        <div>
          <h3 className="font-bold text-danger">Nilai kritis — wajib dilaporkan ≤ 30 menit</h3>
          <p className="text-sm">{kritis.join(" · ")}</p>
        </div>
      </div>
      {bolehLapor ? (
        <>
          <FormGrid cols={3}>
            <Field label="Dilaporkan kepada" required error={errors.penerima} className="sm:col-span-2">
              <Input value={penerima} onChange={(e) => setPenerima(e.target.value)} maxLength={150} placeholder="mis. dr. Andi (DPJP) / Ns. Rina (perawat ruangan)" invalid={!!errors.penerima} />
            </Field>
            <Field label="Media">
              <Select value={media} onChange={(e) => setMedia(e.target.value)} options={MEDIA_LAPOR} />
            </Field>
            <Field label="Waktu lapor" required error={errors.waktu}>
              <Input type="datetime-local" value={waktu} max={toInputDateTime()} onChange={(e) => setWaktu(e.target.value)} invalid={!!errors.waktu} />
            </Field>
            <Field label="Catatan" className="sm:col-span-2">
              <Input value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={255} placeholder="opsional, mis. instruksi DPJP" />
            </Field>
          </FormGrid>
          <div>
            <Checkbox label="Penerima sudah membaca ulang (read back) hasil kritis dan mengonfirmasi" checked={bacaUlang} onChange={(e) => setBacaUlang(e.target.checked)} />
            {errors.baca_ulang && <p className="mt-1 text-xs font-medium text-danger">{errors.baca_ulang}</p>}
          </div>
          <div className="flex justify-end">
            <Button variant="danger" icon={<PhoneCall />} loading={action.isPending} onClick={submit}>
              Catat Pelaporan
            </Button>
          </div>
        </>
      ) : (
        <p className="text-sm text-muted">Belum dilaporkan. Petugas laboratorium perlu mencatat pelaporan sebelum hasil divalidasi.</p>
      )}
    </section>
  );
}

export function OrderDrawer({ orderId, onOpenChange }: { orderId: number | null; onOpenChange: (o: boolean) => void }) {
  const { can, user } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data: o, isLoading } = useOrder(orderId);
  const action = useOrderAction();
  const cfg = JENIS_PENUNJANG[o?.jenis ?? "LAB"] ?? JENIS_PENUNJANG.LAB;
  const prefix = cfg.izin;
  const bolehProses = can(`${prefix}.proses`);
  // Expertise radiologi, diagnosis PA & laporan endoskopi divalidasi DOKTER (aturan sama di server).
  const khususDokter = !!o && VALIDASI_KHUSUS_DOKTER.includes(o.jenis) && !!user?.nakesId && !(user.nakesProfesi ?? "").startsWith("DOKTER");
  const bolehValidasi = can(`${prefix}.validasi`) && !khususDokter;
  const refresh = () => orderId && qc.invalidateQueries({ queryKey: penunjangKeys.detail(orderId) });

  const run = async (path: string, msg: string, body?: unknown) => {
    try {
      await action.mutateAsync({ path, body });
      toast.success(msg);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const batal = async () => {
    const res = await confirm({ title: `Batalkan order ${o?.no_order}?`, description: "Tindakan & tagihan yang sudah terbentuk ikut dibatalkan.", tone: "danger", reason: true });
    if (res && res !== true) run(`/penunjang/order/${o!.id}/batal`, "Order dibatalkan", { alasan: res.reason });
  };

  const validasi = async () => {
    if (!o) return;
    const ok = await confirm({
      title: `Validasi hasil ${o.no_order}?`,
      description: "Hasil dikunci (tidak bisa diubah lagi) dan langsung tampil di rekam medis dokter pengirim.",
      confirmText: "Validasi & kirim",
    });
    if (ok) run(`/penunjang/order/${o.id}/validasi`, "Hasil divalidasi & dikirim ke dokter");
  };

  const bisaInput = o && ["DITERIMA", "SAMPEL_DIAMBIL", "DIPROSES"].includes(o.status);
  // Jenis bersampel yang masih DITERIMA: sampel/spesimen belum dicatat → hasil manual belum boleh diisi.
  const menungguSampel = !!o && cfg.sampel && o.status === "DITERIMA";
  const labelSampel = o?.jenis === "LAB" ? "Sampel Diambil" : "Spesimen Diterima";
  const catatSampel = () => o && run(`/penunjang/order/${o.id}/sampel`, o.jenis === "LAB" ? "Sampel dicatat — silakan input hasil" : "Spesimen dicatat — silakan input hasil");

  return (
    <Drawer
      open={orderId !== null}
      onOpenChange={onOpenChange}
      width="max-w-4xl"
      title={o ? `${o.no_order}` : "Order"}
      description={o ? `${o.pasien_nama} · RM ${o.no_rm}` : undefined}
      footer={
        o && (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div>
              {bolehProses && !["SELESAI", "BATAL"].includes(o.status) && (
                <Button variant="danger-ghost" icon={<XCircle />} onClick={batal}>
                  Batalkan
                </Button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {o.jenis === "RADIOLOGI" && o.status !== "BATAL" && <PacsButton orderId={o.id} />}
              {o.jenis === "RADIOLOGI" && !["DIMINTA", "BATAL"].includes(o.status) && <DicomViewerButton orderId={o.id} />}
              {/* Label tabung spesimen (barcode per wadah) — dicetak saat/ sebelum pengambilan sampel. */}
              {o.jenis === "LAB" && o.status !== "BATAL" && (
                <Button variant="outline" icon={<ScanLine />} onClick={() => window.open(`/cetak/label-spesimen/${o.id}`, "_blank")}>
                  Label Spesimen
                </Button>
              )}
              {o.status === "SELESAI" && (
                <Button variant="outline" icon={<Printer />} onClick={() => window.open(`${cfg.cetak}/${o.id}`, "_blank")}>
                  Cetak Hasil
                </Button>
              )}
              {o.status === "DIMINTA" && bolehProses && (
                <Button icon={<Inbox />} loading={action.isPending} onClick={() => run(`/penunjang/order/${o.id}/terima`, "Order diterima")}>
                  Terima Order
                </Button>
              )}
              {menungguSampel && bolehProses && (
                <Button icon={<Droplet />} variant="secondary" loading={action.isPending} onClick={catatSampel}>
                  {labelSampel}
                </Button>
              )}
              {o.status === "DIPROSES" && bolehValidasi && (
                <Button icon={<ClipboardCheck />} variant="success" loading={action.isPending} onClick={validasi}>
                  Validasi Hasil
                </Button>
              )}
            </div>
          </div>
        )
      }
    >
      {isLoading || !o ? (
        <Spinner />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={o.status} map={STATUS_ORDER} />
            {o.prioritas === "CITO" && <Badge tone="danger">CITO</Badge>}
            {o.status === "SELESAI" && <Badge tone="success"><CheckCircle2 className="size-3" /> Divalidasi {o.validator_nama ?? ""}</Badge>}
          </div>
          {o.alergi && <Alert tone="danger" title="Alergi">{o.alergi}</Alert>}
          <DescList
            cols={3}
            items={[
              { label: "Pasien", value: `${o.pasien_nama} (${jenisKelamin(o.jenis_kelamin)}, ${umur(o.tanggal_lahir)})` },
              { label: "No. registrasi", value: o.no_registrasi },
              { label: "Asal", value: `${o.unit_asal_nama} (${o.kunjungan_jenis})` },
              { label: "Dokter pengirim", value: o.dokter_pengirim_nama },
              { label: "Penjamin", value: o.penjamin_nama },
              { label: "Waktu order", value: tanggalJam(o.waktu_order) },
              { label: "Diagnosis klinis", value: o.diagnosa_klinis },
              // Radiologi & endoskopi tidak punya tahap sampel/spesimen (dulu selalu tampil "-").
              ...(cfg.sampel ? [{ label: o.jenis === "LAB" ? "Sampel diambil" : "Spesimen diterima", value: o.waktu_sampel ? tanggalJam(o.waktu_sampel) : "-" }] : []),
              { label: "Catatan", value: o.catatan },
            ]}
          />

          <LaporKritis order={o} bolehLapor={bolehProses || bolehValidasi} />

          {/* ACSN, ServiceRequest SATUSEHAT, Modality Worklist & ImagingStudy (N1-04). */}
          {o.jenis === "RADIOLOGI" && <ImagingStatusPanel orderId={o.id} />}

          {khususDokter && o.status === "DIPROSES" && can(`${prefix}.validasi`) && (
            <Alert tone="info">Hasil tersimpan sebagai draf. Validasi {cfg.judul.toLowerCase()} dilakukan oleh dokter.</Alert>
          )}
          {o.status === "DIMINTA" && <Alert tone="info">Terima order terlebih dahulu untuk mulai mengerjakan. Tagihan pemeriksaan terbentuk saat order diterima.</Alert>}

          {bisaInput && bolehProses && menungguSampel ? (
            <>
              {/* Input hasil manual menunggu sampel/spesimen dicatat (aturan sama di server — sampel.js). */}
              <Alert tone="warning" title={o.jenis === "LAB" ? "Catat pengambilan sampel terlebih dahulu" : "Catat penerimaan spesimen terlebih dahulu"}>
                <p>
                  Form input hasil tersedia setelah {o.jenis === "LAB" ? "sampel dicatat diambil" : "spesimen dicatat diterima"}. Waktu ini dipakai untuk menghitung waktu tunggu (TAT) hasil. Hasil dari alat (LIS/HL7) tetap diterima otomatis.
                </p>
                <Button className="mt-3" size="sm" icon={<Droplet />} loading={action.isPending} onClick={catatSampel}>
                  Catat {labelSampel.toLowerCase()}
                </Button>
              </Alert>
              <section>
                <h3 className="mb-3 font-bold">Lampiran</h3>
                <LampiranInput order={o} onChanged={refresh} />
              </section>
            </>
          ) : bisaInput && bolehProses ? (
            <>
              {o.jenis === "LAB" && (
                <section>
                  <h3 className="mb-3 font-bold">Input Hasil</h3>
                  <HasilLabInput order={o} onSaved={refresh} />
                </section>
              )}
              {/* Layanan USG: laporan terstruktur (features/usg) mengisi hasil/kesan item order secara otomatis. */}
              {o.jenis === "RADIOLOGI" && <UsgOrderSection order={o} editable />}
              {(o.jenis === "LAB" || o.jenis === "RADIOLOGI") && <HasilTeksInput order={o} onSaved={refresh} />}
              {o.jenis === "PA" && (
                <section>
                  <h3 className="mb-3 font-bold">Hasil Patologi Anatomi</h3>
                  <HasilPAInput order={o} onSaved={refresh} />
                </section>
              )}
              {o.jenis === "MIKRO" && (
                <section>
                  <h3 className="mb-3 font-bold">Hasil Kultur & Sensitivitas</h3>
                  <HasilMikroInput order={o} onSaved={refresh} />
                </section>
              )}
              {o.jenis === "ENDOSKOPI" && (
                <section>
                  <h3 className="mb-3 font-bold">Laporan Endoskopi</h3>
                  <HasilEndoskopiInput order={o} onSaved={refresh} />
                </section>
              )}
              <section>
                <h3 className="mb-3 font-bold">Lampiran</h3>
                <LampiranInput order={o} onChanged={refresh} />
              </section>
            </>
          ) : (
            <HasilView order={o} />
          )}
        </div>
      )}
    </Drawer>
  );
}
