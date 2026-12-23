"use client";

/**
 * N3-02a — AI SCRIBE untuk tab CPPT.
 *
 * Alur: (1) persetujuan perekaman pasien/wali dicatat (penjelasan + metode + saksi) → (2) rekam di browser
 * (MediaRecorder) atau unggah berkas audio → (3) transkripsi (audio dihapus server sesuai retensi) →
 * (4) draf SOAP → "Masukkan ke form CPPT": isian form CPPT terisi dan WAJIB ditinjau/diubah dokter sebelum
 * menekan "Simpan CPPT". Tidak ada yang tersimpan ke RME secara otomatis.
 */
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { FileAudio, Mic, Sparkles, Square, Trash2, Upload } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useQueryClient } from "@tanstack/react-query";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Checkbox, Input, Radio, Select, Textarea } from "@/components/ui/input";
import { Alert, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { PenandaAi } from "./penanda-ai";
import { tandaiDraf, usePenjelasanRekam, usePersetujuanRekam, useStatusAi, type DrafAi, type IsiSoap, type PersetujuanRekam, type Transkripsi } from "./api";

const MAKS_DETIK = 30 * 60;
const SOAP = [
  { key: "subjective", label: "S — Subjective" },
  { key: "objective", label: "O — Objective" },
  { key: "assessment", label: "A — Assessment" },
  { key: "plan", label: "P — Plan" },
] as const;

/** Tombol pembuka (tampil hanya untuk pemegang ai.klinis & fitur SCRIBE aktif). */
export function TombolAiScribe({ kunjunganId, onTerapkan }: { kunjunganId: number; onTerapkan: (isi: IsiSoap) => Promise<boolean> | boolean }) {
  const { can } = useAuth();
  const boleh = can("ai.klinis");
  const status = useStatusAi(boleh);
  const [open, setOpen] = useState(false);
  const fitur = status.data?.fitur.SCRIBE;
  if (!boleh || !fitur?.aktif) return null;
  return (
    <>
      <Button size="sm" variant="outline" icon={<Mic />} disabled={!fitur.siap} onClick={() => setOpen(true)} title={fitur.siap ? "Rekam konsultasi → draf SOAP (AI)" : (fitur.alasan ?? undefined)}>
        AI scribe
      </Button>
      {open && <ScribeDialog kunjunganId={kunjunganId} onClose={() => setOpen(false)} onTerapkan={onTerapkan} />}
    </>
  );
}

function ScribeDialog({ kunjunganId, onClose, onTerapkan }: { kunjunganId: number; onClose: () => void; onTerapkan: (isi: IsiSoap) => Promise<boolean> | boolean }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const penjelasan = usePenjelasanRekam(true);
  const daftarPersetujuan = usePersetujuanRekam(kunjunganId, true);
  const [persetujuanId, setPersetujuanId] = useState<number | null>(null);
  const [berkas, setBerkas] = useState<File | null>(null);
  const [proses, setProses] = useState<"transkripsi" | "soap" | null>(null);
  const [transkrip, setTranskrip] = useState<Transkripsi | null>(null);
  const [draf, setDraf] = useState<DrafAi<IsiSoap> | null>(null);
  const aktif = daftarPersetujuan.data ?? [];
  const terpilih = persetujuanId ?? aktif[0]?.id ?? null;

  const tutup = async () => {
    if (draf && draf.status === "DRAF") {
      if (!(await confirm({ title: "Tutup tanpa memakai draf?", description: "Draf SOAP AI akan dibuang (tidak ada yang tersimpan ke CPPT).", confirmText: "Buang draf", tone: "danger" }))) return;
      await tandaiDraf(draf.id, "DIBUANG");
    }
    onClose();
  };

  const transkripsi = async () => {
    if (!berkas || !terpilih) return;
    const maks = (penjelasan.data?.maks_mb ?? 25) * 1024 * 1024;
    if (berkas.size > maks) {
      toast.error(`Ukuran audio maksimal ${penjelasan.data?.maks_mb ?? 25} MB`);
      return;
    }
    const f = new FormData();
    f.append("kunjungan_id", String(kunjunganId));
    f.append("persetujuan_id", String(terpilih));
    f.append("file", berkas, berkas.name || "rekaman.webm");
    setProses("transkripsi");
    try {
      const t = await api.upload<Transkripsi>("/ai/scribe/transkripsi", f);
      setTranskrip(t);
      setDraf(null);
      setBerkas(null);
      toast.success(t.audio_tersimpan ? "Transkrip selesai" : "Transkrip selesai — audio sudah dihapus dari server");
    } catch (e) {
      toastGagal(e, { judul: "Transkripsi gagal" });
    } finally {
      setProses(null);
    }
  };

  const buatSoap = async () => {
    if (!transkrip) return;
    setProses("soap");
    try {
      setDraf(await api.post<DrafAi<IsiSoap>>("/ai/scribe/soap", { kunjungan_id: kunjunganId, transkripsi_id: transkrip.id }));
    } catch (e) {
      toastGagal(e, { judul: "Draf SOAP gagal" });
    } finally {
      setProses(null);
    }
  };

  const terapkan = async () => {
    if (!draf) return;
    const ok = await onTerapkan(draf.isi);
    if (!ok) return;
    await tandaiDraf(draf.id, "DITERAPKAN");
    toast.info("Draf AI masuk ke form CPPT — tinjau & perbaiki sebelum menyimpan");
    onClose();
  };

  const cabut = async (p: PersetujuanRekam) => {
    const r = await confirm({ title: "Cabut persetujuan perekaman?", description: "Audio yang masih tersimpan dari persetujuan ini akan dihapus seketika.", reason: true, tone: "danger", confirmText: "Cabut" });
    if (!r || r === true) return;
    try {
      await api.post(`/ai/scribe/persetujuan/${p.id}/cabut`, { alasan: r.reason });
      toast.success("Persetujuan dicabut");
      if (persetujuanId === p.id) setPersetujuanId(null);
      qc.invalidateQueries({ queryKey: ["ai", "persetujuan", kunjunganId] });
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Modal open onOpenChange={(o) => !o && void tutup()} title="AI scribe — rekam konsultasi → draf SOAP" description={<PenandaAi />} size="lg">
      <div className="space-y-5">
        {/* 1. Persetujuan */}
        <section className="space-y-2">
          <h3 className="text-sm font-bold">1. Persetujuan pasien/wali untuk direkam</h3>
          {daftarPersetujuan.isLoading ? (
            <Spinner />
          ) : aktif.length ? (
            <ul className="space-y-1.5">
              {aktif.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                  <Radio name="persetujuan" checked={terpilih === p.id} onChange={() => setPersetujuanId(p.id)} label={`${p.nama_pemberi} (${p.pemberi === "WALI" ? `wali — ${p.hubungan}` : "pasien"})`} />
                  <span className="text-xs text-muted">
                    {p.metode === "TERTULIS" ? "tertulis" : `lisan, saksi ${p.saksi}`} · {tanggalJam(p.created_at)} · dicatat {p.dicatat_nama ?? "-"}
                  </span>
                  <Button size="xs" variant="danger-ghost" className="ml-auto" onClick={() => cabut(p)}>
                    Cabut
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <FormPersetujuan kunjunganId={kunjunganId} teks={penjelasan.data?.teks ?? ""} onTersimpan={(p) => setPersetujuanId(p.id)} />
          )}
        </section>

        {/* 2. Audio */}
        {terpilih && (
          <section className="space-y-2">
            <h3 className="text-sm font-bold">2. Rekam atau unggah audio konsultasi</h3>
            <Perekam onSelesai={setBerkas} />
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border-strong px-3 py-1.5 text-[13px] font-semibold hover:bg-surface-2">
                <Upload className="size-4" /> Pilih berkas audio
                <input type="file" accept="audio/*,.webm,.ogg,.wav,.mp3,.m4a" className="sr-only" onChange={(e) => setBerkas(e.target.files?.[0] ?? null)} />
              </label>
              {berkas && (
                <span className="inline-flex items-center gap-1 text-xs text-muted">
                  <FileAudio className="size-3.5" /> {berkas.name || "rekaman"} · {(berkas.size / 1024 / 1024).toFixed(1)} MB
                  <Button size="icon-sm" variant="ghost" aria-label="Buang audio" onClick={() => setBerkas(null)}>
                    <Trash2 />
                  </Button>
                </span>
              )}
              <Button size="sm" icon={<Sparkles />} disabled={!berkas} loading={proses === "transkripsi"} onClick={transkripsi} className="ml-auto">
                Transkripsi
              </Button>
            </div>
          </section>
        )}

        {/* 3. Transkrip & draf */}
        {transkrip && (
          <section className="space-y-2">
            <h3 className="text-sm font-bold">3. Transkrip {transkrip.durasi_detik ? `(${Math.round(transkrip.durasi_detik / 60)} menit)` : ""}</h3>
            <Textarea readOnly rows={5} value={transkrip.teks ?? ""} />
            <p className="text-xs text-muted">{transkrip.audio_tersimpan ? `Audio disimpan sementara sampai ${tanggalJam(transkrip.audio_hapus_at)} (retensi RS).` : "Audio sudah dihapus dari server."}</p>
            {!draf && (
              <Button size="sm" icon={<Sparkles />} loading={proses === "soap"} onClick={buatSoap}>
                Buat draf SOAP
              </Button>
            )}
          </section>
        )}
        {draf && (
          <section className="space-y-2">
            <h3 className="text-sm font-bold">4. Draf SOAP</h3>
            <PenandaAi varian="kotak" />
            <dl className="grid gap-3 text-sm md:grid-cols-2">
              {SOAP.map((s) => (
                <div key={s.key} className="min-w-0 rounded-lg border border-border p-2">
                  <dt className="text-xs font-bold text-primary-700 dark:text-primary-300">{s.label}</dt>
                  <dd className="whitespace-pre-wrap break-words">{draf.isi[s.key] || <span className="text-subtle">(kosong)</span>}</dd>
                </div>
              ))}
            </dl>
            {draf.isi.catatan_ai && <Alert tone="warning" title="Perlu dikonfirmasi dokter">{draf.isi.catatan_ai}</Alert>}
          </section>
        )}
        <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
          <Button variant="ghost" onClick={() => void tutup()}>
            Tutup
          </Button>
          {draf && (
            <Button icon={<Sparkles />} onClick={terapkan}>
              Masukkan ke form CPPT
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

function FormPersetujuan({ kunjunganId, teks, onTersimpan }: { kunjunganId: number; teks: string; onTersimpan: (p: PersetujuanRekam) => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ pemberi: "PASIEN", nama_pemberi: "", hubungan: "", metode: "LISAN_DISAKSIKAN", saksi: "", setuju: false });
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const simpan = async () => {
    const e: Record<string, string> = {};
    if (!f.nama_pemberi.trim()) e.nama_pemberi = "Nama pemberi persetujuan wajib diisi";
    if (f.pemberi === "WALI" && !f.hubungan.trim()) e.hubungan = "Hubungan dengan pasien wajib diisi";
    if (f.metode === "LISAN_DISAKSIKAN" && !f.saksi.trim()) e.saksi = "Persetujuan lisan wajib disaksikan";
    if (!f.setuju) e.setuju = "Konfirmasi bahwa penjelasan sudah diberikan & pasien/wali setuju";
    setErr(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const p = await api.post<PersetujuanRekam>("/ai/scribe/persetujuan", {
        kunjungan_id: kunjunganId,
        pemberi: f.pemberi,
        nama_pemberi: f.nama_pemberi.trim(),
        hubungan: f.pemberi === "WALI" ? f.hubungan.trim() : undefined,
        metode: f.metode,
        saksi: f.metode === "LISAN_DISAKSIKAN" ? f.saksi.trim() : f.saksi.trim() || undefined,
        setuju: true,
      });
      toast.success("Persetujuan perekaman tercatat");
      qc.invalidateQueries({ queryKey: ["ai", "persetujuan", kunjunganId] });
      onTersimpan(p);
    } catch (ex) {
      toastGagal(ex, { setFields: setErr });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3 rounded-xl border border-border bg-surface-2/50 p-3">
      <Alert tone="info" title="Bacakan penjelasan ini kepada pasien/wali">{teks}</Alert>
      <FormGrid cols={2}>
        <Field label="Pemberi persetujuan" required>
          <Select value={f.pemberi} onChange={(e) => setF({ ...f, pemberi: e.target.value })} options={[{ value: "PASIEN", label: "Pasien sendiri" }, { value: "WALI", label: "Wali / keluarga" }]} />
        </Field>
        <Field label="Nama pemberi" required error={err.nama_pemberi}>
          <Input value={f.nama_pemberi} maxLength={150} onChange={(e) => setF({ ...f, nama_pemberi: e.target.value })} />
        </Field>
        {f.pemberi === "WALI" && (
          <Field label="Hubungan dengan pasien" required error={err.hubungan}>
            <Input value={f.hubungan} maxLength={60} onChange={(e) => setF({ ...f, hubungan: e.target.value })} placeholder="mis. Anak kandung" />
          </Field>
        )}
        <Field label="Metode" required>
          <Select value={f.metode} onChange={(e) => setF({ ...f, metode: e.target.value })} options={[{ value: "LISAN_DISAKSIKAN", label: "Lisan, disaksikan" }, { value: "TERTULIS", label: "Tertulis (formulir ditandatangani)" }]} />
        </Field>
        <Field label="Saksi" required={f.metode === "LISAN_DISAKSIKAN"} error={err.saksi}>
          <Input value={f.saksi} maxLength={150} onChange={(e) => setF({ ...f, saksi: e.target.value })} placeholder="Nama petugas/keluarga yang menyaksikan" />
        </Field>
      </FormGrid>
      <Field error={err.setuju}>
        <Checkbox label="Penjelasan sudah diberikan dan pasien/wali MENYETUJUI perekaman" checked={f.setuju} onChange={(e) => setF({ ...f, setuju: e.target.checked })} />
      </Field>
      <div className="flex justify-end">
        <Button size="sm" loading={busy} onClick={simpan}>
          Catat persetujuan
        </Button>
      </div>
    </div>
  );
}

/** Perekam audio di browser (MediaRecorder). Bila mikrofon diblokir kebijakan/izin → arahkan ke unggah berkas. */
function Perekam({ onSelesai }: { onSelesai: (f: File) => void }) {
  const [rekam, setRekam] = useState(false);
  const [detik, setDetik] = useState(0);
  const [galat, setGalat] = useState<string | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const potongRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  const bersih = () => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };
  useEffect(
    () => () => {
      if (recRef.current && recRef.current.state !== "inactive") recRef.current.stop();
      bersih();
    },
    [],
  );

  const mulai = async () => {
    setGalat(null);
    if (typeof window === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setGalat("Browser ini tidak mendukung perekaman. Unggah berkas audio.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const tipe = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"].find((t) => MediaRecorder.isTypeSupported(t));
      const rec = new MediaRecorder(stream, tipe ? { mimeType: tipe, audioBitsPerSecond: 32_000 } : undefined);
      potongRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size) potongRef.current.push(e.data);
      };
      rec.onstop = () => {
        const mime = rec.mimeType || "audio/webm";
        const ext = mime.includes("ogg") ? "ogg" : mime.includes("mp4") ? "m4a" : "webm";
        onSelesai(new File(potongRef.current, `rekaman.${ext}`, { type: mime.split(";")[0] }));
        bersih();
        setRekam(false);
      };
      rec.start(1000);
      recRef.current = rec;
      setDetik(0);
      setRekam(true);
      timerRef.current = window.setInterval(() => {
        setDetik((d) => {
          if (d + 1 >= MAKS_DETIK && recRef.current?.state === "recording") recRef.current.stop();
          return d + 1;
        });
      }, 1000);
    } catch (e) {
      bersih();
      const nama = (e as Error)?.name;
      setGalat(nama === "NotAllowedError" || nama === "SecurityError" ? "Akses mikrofon ditolak (izin browser / kebijakan keamanan aplikasi). Unggah berkas audio sebagai gantinya." : "Mikrofon tidak dapat dipakai. Unggah berkas audio.");
    }
  };
  const henti = () => recRef.current?.state === "recording" && recRef.current.stop();
  const mm = `${String(Math.floor(detik / 60)).padStart(2, "0")}:${String(detik % 60).padStart(2, "0")}`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {rekam ? (
        <Button size="sm" variant="danger" icon={<Square />} onClick={henti}>
          Hentikan ({mm})
        </Button>
      ) : (
        <Button size="sm" variant="outline" icon={<Mic />} onClick={mulai}>
          Mulai rekam
        </Button>
      )}
      {rekam && <span className="inline-flex items-center gap-1 text-xs font-semibold text-danger"><span className="size-2 animate-pulse rounded-full bg-danger" /> Merekam… maks. 30 menit</span>}
      {galat && <p className="w-full text-xs text-warning">{galat}</p>}
    </div>
  );
}
