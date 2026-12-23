"use client";

/**
 * Tombol aksi satu aktivasi sesuai mesin status server:
 *   AKTIF    → Terima (rrt.respon) · Tiba · Selesaikan · Batalkan
 *   DITERIMA → Tiba di lokasi · Selesaikan · Batalkan
 *   TIBA     → Selesaikan · Batalkan
 *   RRT berjalan untuk pasien → Eskalasi Code Blue (rrt.aktifkan / rrt.respon)
 */
import { useState } from "react";
import { toast } from "sonner";
import { CheckCheck, Flag, MapPinCheck, Plus, Siren, X } from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { toInputDateTime } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { useConfirm } from "@/components/ui/confirm";
import { LABEL_HASIL, STATUS_BERJALAN, useRrtAksi, type AktivasiRrt, type HasilRrt } from "./api";

export function AksiRrt({ a, size = "sm" }: { a: AktivasiRrt; size?: "xs" | "sm" }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const aksi = useRrtAksi();
  const [tiba, setTiba] = useState(false);
  const [selesai, setSelesai] = useState(false);
  if (!STATUS_BERJALAN.includes(a.status)) return null;
  const respon = can("rrt.respon");
  const aktifkan = can("rrt.aktifkan", "rrt.respon");

  const jalan = async (path: string, body: unknown, pesan: string) => {
    try {
      await aksi.mutateAsync({ path, body });
      toast.success(pesan);
    } catch (e) {
      toastGagal(e);
    }
  };
  const batal = async () => {
    const r = await confirm({ title: `Batalkan aktivasi ${a.no_aktivasi}?`, description: "Mis. alarm palsu atau pasien sudah tertangani tim lain.", tone: "danger", reason: true, reasonLabel: "Alasan pembatalan" });
    if (!r || r === true) return;
    await jalan(`/rrt/${a.id}/batal`, { alasan: r.reason }, "Aktivasi dibatalkan");
  };
  const eskalasi = async () => {
    if (!(await confirm({ title: "Eskalasi ke Code Blue?", description: "Henti jantung / henti napas: aktivasi berubah menjadi CODE BLUE dan tim dipanggil ulang.", tone: "danger", confirmText: "Eskalasi Code Blue" }))) return;
    await jalan("/rrt", { jenis: "CODE_BLUE", kunjungan_id: a.kunjungan_id }, "Eskalasi Code Blue — tim dipanggil");
  };

  return (
    <div className="flex flex-wrap gap-1.5">
      {respon && a.status === "AKTIF" && (
        <Button size={size} icon={<CheckCheck />} loading={aksi.isPending && aksi.variables?.path.endsWith("/terima")} onClick={() => jalan(`/rrt/${a.id}/terima`, {}, "Panggilan diterima — segera menuju lokasi")}>
          Terima
        </Button>
      )}
      {respon && (a.status === "AKTIF" || a.status === "DITERIMA") && (
        <Button size={size} variant={a.status === "DITERIMA" ? "primary" : "outline"} icon={<MapPinCheck />} onClick={() => setTiba(true)}>
          Tiba di lokasi
        </Button>
      )}
      {respon && (
        <Button size={size} variant={a.status === "TIBA" ? "success" : "outline"} icon={<Flag />} onClick={() => setSelesai(true)}>
          Selesaikan
        </Button>
      )}
      {aktifkan && a.jenis === "RRT" && a.kunjungan_id && (
        <Button size={size} variant="danger" icon={<Siren />} onClick={eskalasi}>
          Code Blue
        </Button>
      )}
      {aktifkan && (
        <Button size={size} variant="danger-ghost" icon={<X />} onClick={batal}>
          Batalkan
        </Button>
      )}
      {tiba && <TibaDialog a={a} onClose={() => setTiba(false)} />}
      {selesai && <SelesaiDialog a={a} onClose={() => setSelesai(false)} />}
    </div>
  );
}

function TibaDialog({ a, onClose }: { a: AktivasiRrt; onClose: () => void }) {
  const aksi = useRrtAksi();
  const [waktu, setWaktu] = useState(toInputDateTime());
  const [err, setErr] = useState<Record<string, string>>({});
  const kirim = async () => {
    try {
      await aksi.mutateAsync({ path: `/rrt/${a.id}/tiba`, body: { waktu: waktu || undefined } });
      toast.success("Tim tercatat tiba di lokasi");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Modal
      onSubmit={kirim}
      open
      onOpenChange={(o) => !o && onClose()}
      size="sm"
      title={`Tim tiba — ${a.no_aktivasi}`}
      description="Waktu tiba adalah dasar indikator waktu respons tim (target ≤ 5 menit)."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" loading={aksi.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <Field label="Waktu tim tiba" error={err.waktu}>
        <Input type="datetime-local" value={waktu} onChange={(e) => setWaktu(e.target.value)} />
      </Field>
    </Modal>
  );
}

function SelesaiDialog({ a, onClose }: { a: AktivasiRrt; onClose: () => void }) {
  const aksi = useRrtAksi();
  const [hasil, setHasil] = useState<HasilRrt | "">("");
  const [tindakan, setTindakan] = useState("");
  const [anggota, setAnggota] = useState<string[]>([]);
  const [nama, setNama] = useState("");
  const [catatan, setCatatan] = useState("");
  const [waktu, setWaktu] = useState(toInputDateTime());
  const [err, setErr] = useState<Record<string, string>>({});

  const tambah = () => {
    const n = nama.trim();
    if (n.length < 2) return setErr({ ...err, anggota_tim: "Nama minimal 2 huruf" });
    if (anggota.length >= 15) return setErr({ ...err, anggota_tim: "Maksimal 15 anggota" });
    if (anggota.includes(n)) return setNama("");
    setAnggota([...anggota, n]);
    setNama("");
    setErr({ ...err, anggota_tim: "" });
  };

  const kirim = async () => {
    const e: Record<string, string> = {};
    if (!hasil) e.hasil = "Luaran wajib dipilih";
    const tim = nama.trim().length >= 2 ? [...anggota, nama.trim()] : anggota;
    if (hasil && hasil !== "ALARM_PALSU" && !tim.length) e.anggota_tim = "Catat minimal satu anggota tim yang merespons";
    if (Object.keys(e).length) return setErr(e);
    try {
      await aksi.mutateAsync({
        path: `/rrt/${a.id}/selesai`,
        body: { hasil, tindakan: tindakan.trim() || null, anggota_tim: tim, catatan: catatan.trim() || null, waktu: waktu || undefined },
      });
      toast.success(`Aktivasi ${a.no_aktivasi} selesai`);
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
      title={`Selesaikan ${a.no_aktivasi}`}
      description={a.tiba_at ? undefined : "Waktu tiba belum dicatat — akan disamakan dengan waktu selesai."}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="success" loading={aksi.isPending} onClick={kirim}>
            Simpan & selesai
          </Button>
        </>
      }
    >
      <FormGrid cols={2}>
        <Field label="Luaran" required error={err.hasil}>
          <Select value={hasil} onChange={(e) => setHasil(e.target.value as HasilRrt | "")} placeholder="— Pilih —" options={Object.entries(LABEL_HASIL).map(([value, label]) => ({ value, label }))} />
        </Field>
        <Field label="Waktu selesai" error={err.waktu}>
          <Input type="datetime-local" value={waktu} onChange={(e) => setWaktu(e.target.value)} />
        </Field>
      </FormGrid>
      <Field label="Tindakan" className="mt-3" error={err.tindakan}>
        <Textarea rows={3} maxLength={2000} value={tindakan} onChange={(e) => setTindakan(e.target.value)} placeholder="mis. O₂ NRM 15 L/mnt, RJP 2 siklus, adrenalin 1 mg IV, intubasi, DC shock 200 J" />
      </Field>
      <Field label="Anggota tim yang merespons" required={hasil !== "ALARM_PALSU"} className="mt-3" error={err.anggota_tim} hint="Tulis nama & peran, mis. “dr. Rina (ketua)”, “Ns. Budi”. Tekan Enter untuk menambah.">
        <div className="flex gap-2">
          <Input
            value={nama}
            maxLength={100}
            onChange={(e) => setNama(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                tambah();
              }
            }}
            placeholder="Nama anggota tim"
          />
          <Button variant="outline" icon={<Plus />} onClick={tambah}>
            Tambah
          </Button>
        </div>
      </Field>
      {anggota.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {anggota.map((n) => (
            <Badge key={n} tone="primary">
              {n}
              <button type="button" aria-label={`Hapus ${n}`} className="ml-1 hover:text-danger" onClick={() => setAnggota(anggota.filter((x) => x !== n))}>
                <X className="size-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}
      <Field label="Catatan" className="mt-3" error={err.catatan}>
        <Textarea rows={2} maxLength={1000} value={catatan} onChange={(e) => setCatatan(e.target.value)} placeholder="Rencana lanjutan, serah terima ke DPJP/ruangan" />
      </Field>
    </Modal>
  );
}
