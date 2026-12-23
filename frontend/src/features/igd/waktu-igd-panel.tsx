"use client";

/**
 * WAKTU IGD satu kunjungan — tiba → triase → kontak dokter → keputusan rawat → admisi RI / keluar,
 * beserta durasi (door-to-triage, door-to-doctor, LOS, boarding) terhadap ambang.
 *
 * Aksi (izin igd.layani; kunjungan IGD aktif atau selesai ≤ 48 jam):
 *   - "Dokter mulai memeriksa"  POST /igd/kunjungan/:kid/dokter-tiba      (akun tertaut data dokter)
 *   - "Keputusan rawat inap"    POST /igd/kunjungan/:kid/keputusan-rawat  (awal boarding)
 *   - "Koreksi waktu"           PATCH /igd/kunjungan/:kid/waktu           (alasan wajib bila mengubah waktu tercatat)
 * Dipakai di laporan Kinerja IGD (drawer) dan dapat dipasang di ruang kerja RME IGD.
 */
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { BedDouble, Clock, Pencil, Stethoscope } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam, toInputDateTime } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Badge, TriaseBadge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Field, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { durasi, useWaktuIgd, useWaktuIgdMutation, type WaktuIgd } from "./api";

type Ambang = { dokter_menit: number; los_jam: number; boarding_jam: number };
const AMBANG_BAWAAN: Ambang = { dokter_menit: 5, los_jam: 6, boarding_jam: 2 };

const keInput = (s: string | null) => (s ? s.slice(0, 16).replace(" ", "T") : "");

export function WaktuIgdPanel({ kid, ambang = AMBANG_BAWAAN }: { kid: number; ambang?: Ambang }) {
  const { can, user } = useAuth();
  const { data: w, isLoading, error, refetch } = useWaktuIgd(kid);
  const [koreksi, setKoreksi] = useState(false);
  const [keputusan, setKeputusan] = useState(false);
  const dokterTiba = useWaktuIgdMutation(kid, () => api.post<WaktuIgd>(`/igd/kunjungan/${kid}/dokter-tiba`));

  if (isLoading) return <Spinner />;
  if (error || !w) return <ErrorState message={error ? errorMessage(error) : "Data tidak ditemukan"} error={error} onRetry={refetch} />;

  const layani = can("igd.layani");
  const aktif = w.status !== "SELESAI" && w.status !== "BATAL";
  const melewati = (v: number | null, batasMenit: number) => v !== null && v > batasMenit;

  const baris: { label: string; waktu: string | null; ket?: ReactNode }[] = [
    { label: "Tiba di IGD", waktu: w.waktu_tiba ?? w.waktu_daftar, ket: w.waktu_tiba ? null : <span className="text-warning">waktu daftar (waktu tiba belum dicatat)</span> },
    { label: "Triase pertama", waktu: w.triase_at, ket: w.triase_level ? <TriaseBadge level={w.triase_level} /> : null },
    {
      label: "Kontak pertama dokter",
      waktu: w.waktu_dokter_at ?? w.waktu_mulai,
      ket: w.waktu_dokter_at ? (w.dokter_pertama_nama || null) : w.waktu_mulai ? <span className="text-warning">dari &quot;Mulai layani&quot; — kontak dokter belum dicatat</span> : null,
    },
    { label: "Keputusan rawat inap", waktu: w.keputusan_rawat_at },
    { label: "Masuk ruang rawat (admisi RI)", waktu: w.admisi_ri_at },
    { label: "Keluar IGD", waktu: w.waktu_selesai, ket: w.cara_pulang ? w.cara_pulang.replace(/_/g, " ").toLowerCase() : null },
  ];

  const metrik: { label: string; nilai: number | null; berjalan?: number | null; batas?: number }[] = [
    { label: "Door-to-triage", nilai: w.door_to_triage },
    { label: `Door-to-doctor (≤ ${ambang.dokter_menit} mnt)`, nilai: w.door_to_doctor, batas: ambang.dokter_menit },
    { label: `Lama tinggal / LOS (≤ ${ambang.los_jam} jam)`, nilai: w.los, berjalan: w.los_berjalan, batas: ambang.los_jam * 60 },
    { label: `Boarding (≤ ${ambang.boarding_jam} jam)`, nilai: w.boarding, berjalan: w.boarding_berjalan, batas: ambang.boarding_jam * 60 },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {metrik.map((m) => {
          const v = m.nilai ?? m.berjalan ?? null;
          const lewat = m.batas !== undefined && melewati(v, m.batas);
          return (
            <div key={m.label} className={cn("rounded-xl border px-3 py-2", lewat ? "border-danger/40 bg-danger-soft/40" : "border-border")}>
              <p className="text-xs text-muted">{m.label}</p>
              <p className={cn("tabular text-lg font-bold", lewat && "text-danger")}>{durasi(v)}</p>
              {m.nilai === null && m.berjalan !== null && m.berjalan !== undefined && <p className="text-xs text-warning">masih berjalan</p>}
            </div>
          );
        })}
      </div>
      <ol className="relative space-y-3 border-l-2 border-border pl-4">
        {baris.map((b) => (
          <li key={b.label} className="relative">
            <span className={cn("absolute -left-[23px] top-1 size-3 rounded-full border-2 border-surface", b.waktu ? "bg-primary-600" : "bg-border-strong")} />
            <p className="text-sm font-semibold">{b.label}</p>
            <p className="text-sm text-muted">
              {b.waktu ? tanggalJam(b.waktu) : "Belum tercatat"}
              {b.ket ? <span className="ml-2 inline-flex items-center gap-1 text-xs">{b.ket}</span> : null}
            </p>
          </li>
        ))}
      </ol>
      {layani && (
        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
          {!w.waktu_dokter_at && aktif && user?.nakesId && (
            <Button
              size="sm"
              icon={<Stethoscope />}
              loading={dokterTiba.isPending}
              onClick={() =>
                dokterTiba
                  .mutateAsync(undefined)
                  .then(() => toast.success("Kontak pertama dokter tercatat"))
                  .catch((e) => toastGagal(e))
              }
            >
              Dokter mulai memeriksa
            </Button>
          )}
          {!w.keputusan_rawat_at && aktif && (
            <Button size="sm" variant="outline" icon={<BedDouble />} onClick={() => setKeputusan(true)}>
              Keputusan rawat inap
            </Button>
          )}
          <Button size="sm" variant="ghost" icon={<Pencil />} onClick={() => setKoreksi(true)}>
            Koreksi waktu
          </Button>
        </div>
      )}
      {layani && !w.waktu_dokter_at && aktif && !user?.nakesId && (
        <p className="text-xs text-muted">Akun Anda tidak tertaut data dokter — catat kontak pertama dokter melalui &quot;Koreksi waktu&quot; dan pilih dokternya.</p>
      )}
      <KeputusanDialog kid={kid} open={keputusan} onOpenChange={setKeputusan} />
      <KoreksiDialog w={w} open={koreksi} onOpenChange={setKoreksi} />
    </div>
  );
}

function KeputusanDialog({ kid, open, onOpenChange }: { kid: number; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [waktu, setWaktu] = useState(toInputDateTime());
  const [catatan, setCatatan] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const [terbuka, setTerbuka] = useState(open);
  if (terbuka !== open) {
    setTerbuka(open);
    if (open) {
      setWaktu(toInputDateTime());
      setCatatan("");
      setErr({});
    }
  }
  const simpan = useWaktuIgdMutation(kid, (b: { waktu?: string; catatan?: string }) => api.post<WaktuIgd>(`/igd/kunjungan/${kid}/keputusan-rawat`, b));
  const kirim = async () => {
    try {
      await simpan.mutateAsync({ waktu: waktu || undefined, catatan: catatan.trim() || undefined });
      toast.success("Keputusan rawat inap tercatat — boarding mulai dihitung");
      onOpenChange(false);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      title="Keputusan rawat inap"
      description="Waktu dokter memutuskan pasien dirawat inap. Boarding = keputusan → pasien masuk ruang rawat."
      onSubmit={kirim}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={simpan.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Waktu keputusan" error={err.waktu || err.keputusan_rawat_at}>
          <Input type="datetime-local" value={waktu} onChange={(e) => setWaktu(e.target.value)} />
        </Field>
        <Field label="Catatan" error={err.catatan}>
          <Input value={catatan} maxLength={255} onChange={(e) => setCatatan(e.target.value)} placeholder="mis. rawat HCU, menunggu bed" />
        </Field>
      </div>
    </Modal>
  );
}

function KoreksiDialog({ w, open, onOpenChange }: { w: WaktuIgd; open: boolean; onOpenChange: (o: boolean) => void }) {
  const awal = () => ({
    waktu_tiba: keInput(w.waktu_tiba),
    waktu_dokter_at: keInput(w.waktu_dokter_at),
    dokter_pertama_id: w.dokter_pertama_id,
    keputusan_rawat_at: keInput(w.keputusan_rawat_at),
    alasan: "",
  });
  const [f, setF] = useState(awal);
  const [err, setErr] = useState<Record<string, string>>({});
  const [terbuka, setTerbuka] = useState(open);
  if (terbuka !== open) {
    setTerbuka(open);
    if (open) {
      setF(awal());
      setErr({});
    }
  }
  const simpan = useWaktuIgdMutation(w.id, (b: Record<string, unknown>) => api.patch<WaktuIgd>(`/igd/kunjungan/${w.id}/waktu`, b));
  const asal = awal();
  const berubah = (k: "waktu_tiba" | "waktu_dokter_at" | "keputusan_rawat_at") => f[k] !== asal[k];
  const ubahTercatat = (["waktu_tiba", "waktu_dokter_at", "keputusan_rawat_at"] as const).some((k) => berubah(k) && asal[k]);

  const kirim = async () => {
    const body: Record<string, unknown> = {};
    if (berubah("waktu_tiba") && f.waktu_tiba) body.waktu_tiba = f.waktu_tiba;
    if (berubah("waktu_dokter_at") && f.waktu_dokter_at) body.waktu_dokter_at = f.waktu_dokter_at;
    if (f.dokter_pertama_id !== asal.dokter_pertama_id && f.dokter_pertama_id) body.dokter_pertama_id = f.dokter_pertama_id;
    if (berubah("keputusan_rawat_at")) body.keputusan_rawat_at = f.keputusan_rawat_at || null;
    if (!Object.keys(body).length) return setErr({ _: "Tidak ada perubahan" });
    if (ubahTercatat && f.alasan.trim().length < 3) return setErr({ alasan: "Alasan wajib diisi untuk mengoreksi waktu yang sudah tercatat" });
    if (f.alasan.trim()) body.alasan = f.alasan.trim();
    try {
      await simpan.mutateAsync(body);
      toast.success("Waktu IGD dikoreksi");
      onOpenChange(false);
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Koreksi waktu IGD"
      description="Waktu ini dasar indikator mutu (waktu tanggap & LOS). Koreksi waktu yang sudah tercatat wajib beralasan dan tercatat di jejak audit."
      onSubmit={kirim}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={simpan.isPending}>
            Simpan koreksi
          </Button>
        </>
      }
    >
      {err._ && (
        <Alert tone="warning" className="mb-3">
          {err._}
        </Alert>
      )}
      <FormGrid cols={2}>
        <Field label="Waktu tiba" hint={`Terdaftar ${tanggalJam(w.waktu_daftar)}`} error={err.waktu_tiba}>
          <Input type="datetime-local" value={f.waktu_tiba} onChange={(e) => setF({ ...f, waktu_tiba: e.target.value })} />
        </Field>
        <Field label="Kontak pertama dokter" error={err.waktu_dokter_at}>
          <Input type="datetime-local" value={f.waktu_dokter_at} onChange={(e) => setF({ ...f, waktu_dokter_at: e.target.value })} />
        </Field>
        <Field label="Dokter yang pertama memeriksa" error={err.dokter_pertama_id}>
          <Combobox<number>
            endpoint="/master/nakes/options"
            params={{ profesi: ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"] }}
            value={f.dokter_pertama_id}
            initialLabel={w.dokter_pertama_nama || undefined}
            onChange={(v) => setF({ ...f, dokter_pertama_id: v })}
            placeholder="Cari nama dokter"
          />
        </Field>
        <Field label="Keputusan rawat inap" hint="Kosongkan untuk menghapus" error={err.keputusan_rawat_at}>
          <Input type="datetime-local" value={f.keputusan_rawat_at} onChange={(e) => setF({ ...f, keputusan_rawat_at: e.target.value })} />
        </Field>
      </FormGrid>
      <Field label="Alasan koreksi" required={ubahTercatat} className="mt-3" error={err.alasan}>
        <Input value={f.alasan} maxLength={255} onChange={(e) => setF({ ...f, alasan: e.target.value })} placeholder="mis. jam tiba dicatat satpam pukul 08.12" />
      </Field>
    </Modal>
  );
}

/** Lencana kecil durasi vs ambang (dipakai tabel kinerja). */
export function DurasiBadge({ menit, berjalan, batas }: { menit: number | null; berjalan?: number | null; batas?: number }) {
  const v = menit ?? berjalan ?? null;
  if (v === null) return <span className="text-subtle">-</span>;
  const lewat = batas !== undefined && v > batas;
  return (
    <span className={cn("tabular whitespace-nowrap", lewat && "font-semibold text-danger")}>
      {durasi(v)}
      {menit === null && berjalan !== null && berjalan !== undefined && (
        <Badge tone="warning" className="ml-1">
          <Clock className="size-3" /> berjalan
        </Badge>
      )}
    </span>
  );
}
