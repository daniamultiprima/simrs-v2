"use client";

/**
 * DIALOG PEMBERIAN OBAT — penerapan "6 BENAR" (pasien, obat, dosis, rute,
 * waktu, dokumentasi). Pemeriksaan final tetap di server (cekEnamBenar);
 * layar ini menuntun perawat dan menampilkan kesalahan per langkah.
 *
 *  1. Benar pasien  : pindai QR gelang (No. RM). Bila tidak bisa, isi alasan &
 *                     centang konfirmasi 2 identitas (nama + tanggal lahir).
 *  2. Benar obat    : (opsional) pindai barcode GS1/EAN kemasan (GTIN harus = obat terjadwal,
 *                     obat kedaluwarsa ditolak; batch/ED/seri tersimpan) atau ketik kode obat.
 *  3/5. Dosis/rute  : prefilled dari jadwal; perubahan wajib dijelaskan.
 *  4. Benar waktu   : di luar ±60 menit → alasan wajib.
 *  6. Dokumentasi   : otomatis (petugas, jam). Obat HIGH-ALERT → petugas kedua.
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, ScanLine, ShieldAlert, TriangleAlert, UserCheck } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam, toInputDateTime } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/feedback";
import { QrScanner } from "@/components/media/qr-scanner";
import { PemindaiGs1 } from "@/components/shared/pemindai-gs1";
import { emarApi, RUTE, useEmarMutation, type BeriInput, type EmarItem } from "./api";

export type PasienEmar = { kunjunganId: number; no_rm: string; nama: string; tanggal_lahir?: string | null; alergi?: string | null };

const JENDELA_MENIT = 60;
const normRm = (s: string) => s.replace(/\D/g, "").replace(/^0+/, "");

/** Langkah identifikasi pasien — dipakai dialog jadwal & PRN. */
export function IdentifikasiPasien({
  pasien,
  scan,
  setScan,
  manual,
  setManual,
  konfirmasi,
  setKonfirmasi,
  error,
}: {
  pasien: PasienEmar;
  scan: string;
  setScan: (v: string) => void;
  manual: string;
  setManual: (v: string) => void;
  konfirmasi: boolean;
  setKonfirmasi: (v: boolean) => void;
  error?: string;
}) {
  const [kamera, setKamera] = useState(false);
  const [modeManual, setModeManual] = useState(false);
  const cocok = scan ? normRm(scan) === normRm(pasien.no_rm) : null;
  return (
    <div className={cn("rounded-xl border p-4", error ? "border-danger/40 bg-danger-soft/40" : cocok ? "border-success/30 bg-success-soft/40" : "border-border")}>
      <p className="mb-3 flex items-center gap-2 text-sm font-bold"><UserCheck className="size-4" /> 1 · Benar pasien</p>
      {!modeManual ? (
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Pindai gelang pasien" className="min-w-52 flex-1" hint="Scanner barcode USB juga bisa — arahkan kursor ke kolom ini lalu pindai.">
            <Input
              value={scan}
              onChange={(e) => setScan(e.target.value)}
              placeholder="No. RM dari gelang"
              autoFocus
              invalid={cocok === false}
              trailing={cocok ? <CheckCircle2 className="size-4 text-success" /> : null}
            />
          </Field>
          <Button variant="outline" icon={<ScanLine />} onClick={() => setKamera(true)}>Kamera</Button>
          <Button variant="ghost" size="sm" onClick={() => { setModeManual(true); setScan(""); }}>Tidak bisa memindai?</Button>
        </div>
      ) : (
        <div className="space-y-3">
          <Field label="Alasan identifikasi manual" required hint="Mis. gelang rusak / scanner tidak berfungsi.">
            <Input value={manual} onChange={(e) => setManual(e.target.value)} maxLength={255} />
          </Field>
          <Checkbox
            checked={konfirmasi}
            onChange={(e) => setKonfirmasi(e.target.checked)}
            label={<span>Saya sudah mengonfirmasi <b>2 identitas</b>: nama <b>{pasien.nama}</b> dan tanggal lahir <b>{pasien.tanggal_lahir ?? "-"}</b> langsung kepada pasien/keluarga.</span>}
          />
          <Button variant="ghost" size="sm" onClick={() => { setModeManual(false); setManual(""); setKonfirmasi(false); }}>Kembali ke pemindaian</Button>
        </div>
      )}
      {cocok === false && <p className="mt-2 text-sm font-semibold text-danger">Gelang BUKAN milik pasien ini (RM {pasien.no_rm}). Hentikan & periksa ulang!</p>}
      {error && <p className="mt-2 text-sm font-semibold text-danger">{error}</p>}
      <QrScanner open={kamera} onOpenChange={setKamera} onResult={(t) => { setScan(t.trim()); setKamera(false); }} />
    </div>
  );
}

export function BeriDialog({ open, onOpenChange, jadwal, pasien }: { open: boolean; onOpenChange: (o: boolean) => void; jadwal: EmarItem | null; pasien: PasienEmar }) {
  return jadwal ? <BeriForm key={jadwal.id} open={open} onOpenChange={onOpenChange} jadwal={jadwal} pasien={pasien} /> : null;
}

function BeriForm({ open, onOpenChange, jadwal, pasien }: { open: boolean; onOpenChange: (o: boolean) => void; jadwal: EmarItem; pasien: PasienEmar }) {
  const { user } = useAuth();
  const [status, setStatus] = useState<BeriInput["status"]>("DIBERIKAN");
  const [scan, setScan] = useState("");
  const [manual, setManual] = useState("");
  const [konfirmasi, setKonfirmasi] = useState(false);
  const [scanObat, setScanObat] = useState("");
  const [waktu, setWaktu] = useState(toInputDateTime());
  const [dosis, setDosis] = useState(jadwal.dosis);
  const [rute, setRute] = useState(jadwal.rute ?? "");
  const [alasan, setAlasan] = useState("");
  const [alasanWaktu, setAlasanWaktu] = useState("");
  const [pemeriksa2, setPemeriksa2] = useState<number | null>(null);
  const [catatan, setCatatan] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const beri = useEmarMutation((d: BeriInput) => emarApi.beri(jadwal.id, d));

  const diLuarJendela = useMemo(() => {
    if (!jadwal.waktu_jadwal || !waktu) return false;
    const t = new Date(jadwal.waktu_jadwal.replace(" ", "T")).getTime();
    return Math.abs(new Date(waktu).getTime() - t) > JENDELA_MENIT * 60_000;
  }, [jadwal.waktu_jadwal, waktu]);
  const berbeda = dosis !== jadwal.dosis || (!!jadwal.rute && rute !== jadwal.rute);
  const diberikan = status === "DIBERIKAN";

  const submit = async () => {
    const e: Record<string, string> = {};
    if (diberikan) {
      if (scan && normRm(scan) !== normRm(pasien.no_rm)) e.scan_rm = "Gelang tidak cocok";
      if (!scan && !(manual.trim().length >= 5 && konfirmasi)) e.scan_rm = "Pindai gelang, atau isi alasan identifikasi manual & konfirmasi 2 identitas";
      if (diLuarJendela && alasanWaktu.trim().length < 3) e.alasan_waktu = "Di luar ±60 menit — isi alasan";
      if (berbeda && !catatan.trim()) e.catatan = "Dosis/rute berbeda dari jadwal — jelaskan";
      if (jadwal.is_high_alert && !pemeriksa2) e.pemeriksa2_id = "Obat HIGH-ALERT wajib double-check petugas kedua";
    } else if (alasan.trim().length < 3) e.alasan = "Alasan wajib diisi";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await beri.mutateAsync(
        diberikan
          ? {
              status,
              scan_rm: scan || null,
              identitas_manual: scan ? null : manual,
              konfirmasi_identitas: scan ? false : konfirmasi,
              scan_obat: scanObat || null,
              waktu_beri: waktu,
              dosis,
              rute: rute || null,
              alasan_waktu: alasanWaktu || null,
              pemeriksa2_id: pemeriksa2,
              catatan: catatan || null,
            }
          : { status, alasan, catatan: catatan || null },
      );
      toast.success(diberikan ? `${jadwal.nama_obat} tercatat diberikan` : "Status pemberian dicatat");
      onOpenChange(false);
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Pemberian obat"
      description={`${pasien.nama} · RM ${pasien.no_rm}`}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button variant={diberikan ? "success" : "primary"} icon={<CheckCircle2 />} loading={beri.isPending} onClick={submit}>
            {diberikan ? "Konfirmasi diberikan" : "Simpan status"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {pasien.alergi && (
          <Alert tone="danger" title="Alergi pasien">{pasien.alergi}</Alert>
        )}
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl bg-surface-2 p-4">
          <div>
            <p className="flex flex-wrap items-center gap-2 text-base font-bold">
              {jadwal.nama_obat}
              {!!jadwal.is_high_alert && <Badge tone="danger" dot>HIGH-ALERT</Badge>}
            </p>
            <p className="text-sm text-muted">{jadwal.dosis}{jadwal.rute ? ` · ${jadwal.rute}` : ""}{jadwal.signa ? ` · ${jadwal.signa}` : ""}</p>
          </div>
          <div className="text-right text-sm">
            <p className="text-muted">Jadwal</p>
            <p className={cn("font-bold tabular", jadwal.terlambat && "text-danger")}>{tanggalJam(jadwal.waktu_jadwal)}</p>
          </div>
        </div>

        <Field label="Hasil">
          <Select
            value={status}
            onChange={(e) => setStatus(e.target.value as BeriInput["status"])}
            options={[
              { value: "DIBERIKAN", label: "Diberikan" },
              { value: "DITUNDA", label: "Ditunda (mis. pasien puasa / sedang tindakan)" },
              { value: "DITOLAK_PASIEN", label: "Ditolak pasien" },
              { value: "TIDAK_DIBERIKAN", label: "Tidak diberikan (mis. obat habis, instruksi dokter)" },
            ]}
          />
        </Field>

        {diberikan ? (
          <>
            <IdentifikasiPasien pasien={pasien} scan={scan} setScan={setScan} manual={manual} setManual={setManual} konfirmasi={konfirmasi} setKonfirmasi={setKonfirmasi} error={err.scan_rm} />
            <PemindaiGs1
              label="2 · Benar obat — pindai barcode kemasan (opsional)"
              hint={`Barcode GS1/EAN kemasan atau kode obat ${jadwal.barang_kode}. Obat kedaluwarsa akan ditolak.`}
              placeholder="Pindai DataMatrix / EAN kemasan atau ketik kode obat"
              value={scanObat}
              onChange={(v) => {
                setScanObat(v);
                setErr(({ scan_obat: _hapus, ...sisa }) => sisa);
              }}
              tanggalAcuan={waktu ? waktu.slice(0, 10) : undefined}
              error={err.scan_obat}
              onHasil={(h) => {
                const salah = h.barang && h.barang.id !== jadwal.barang_id ? `Obat yang dipindai (${h.barang.nama}) BUKAN obat terjadwal (${jadwal.nama_obat}). Hentikan & periksa ulang.` : h.kedaluwarsa ? `OBAT KEDALUWARSA (${h.hasil.kedaluwarsa}) — jangan diberikan` : null;
                setErr(({ scan_obat: _hapus, ...sisa }) => (salah ? { ...sisa, scan_obat: salah } : sisa));
              }}
            />
            <FormGrid>
              <Field label="4 · Waktu pemberian" error={err.waktu_beri}>
                <Input type="datetime-local" value={waktu} onChange={(e) => setWaktu(e.target.value)} />
              </Field>
              <Field label="3 · Dosis">
                <Input value={dosis} onChange={(e) => setDosis(e.target.value)} />
              </Field>
              <Field label="5 · Rute">
                <Select value={rute} onChange={(e) => setRute(e.target.value)} placeholder="—" options={RUTE} />
              </Field>
            </FormGrid>
            {diLuarJendela && (
              <Field label="Alasan pemberian di luar jendela ±60 menit" required error={err.alasan_waktu}>
                <Input value={alasanWaktu} onChange={(e) => setAlasanWaktu(e.target.value)} placeholder="Mis. pasien sedang hemodialisis" invalid={!!err.alasan_waktu} />
              </Field>
            )}
            {!!jadwal.is_high_alert && (
              <div className="rounded-xl border border-danger/30 bg-danger-soft/40 p-4">
                <p className="mb-2 flex items-center gap-2 text-sm font-bold text-danger"><ShieldAlert className="size-4" /> Double-check obat high-alert</p>
                <Field label="Petugas kedua (pemeriksa)" required error={err.pemeriksa2_id}>
                  <Combobox<number> endpoint="/master/nakes/options" params={{ profesi: ["PERAWAT", "BIDAN", "APOTEKER", "TTK", "DOKTER", "DOKTER_SPESIALIS"] }} value={pemeriksa2} onChange={(v) => setPemeriksa2(v)} placeholder="Pilih petugas lain" invalid={!!err.pemeriksa2_id} />
                </Field>
                {pemeriksa2 && pemeriksa2 === user?.nakesId && <p className="mt-1 text-xs font-semibold text-danger">Petugas kedua harus orang yang berbeda.</p>}
              </div>
            )}
          </>
        ) : (
          <Field label="Alasan" required error={err.alasan}>
            <Input value={alasan} onChange={(e) => setAlasan(e.target.value)} invalid={!!err.alasan} />
          </Field>
        )}

        <Field label={berbeda && diberikan ? "Catatan (wajib — dosis/rute berbeda)" : "Catatan"} required={berbeda && diberikan} error={err.catatan}>
          <Textarea rows={2} value={catatan} onChange={(e) => setCatatan(e.target.value)} invalid={!!err.catatan} />
        </Field>
        {diberikan && (
          <p className="flex items-center gap-2 text-xs text-subtle"><TriangleAlert className="size-3.5" /> 6 · Dokumentasi: nama petugas & waktu tercatat otomatis dan tidak dapat diubah.</p>
        )}
      </div>
    </Modal>
  );
}
