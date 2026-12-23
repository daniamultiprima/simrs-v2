"use client";

/**
 * FORM PEMBUATAN SURAT — 2 langkah:
 *   1. Pilih jenis surat (kartu bergambar)
 *   2. Pilih pasien (+ kunjungan, opsional) & dokter → isi field khusus jenis
 * Field khusus dirender oleh <DynamicForm> dari katalog backend, jadi menambah
 * jenis/field surat baru cukup di backend (surat.catalog.js).
 */
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Baby, BedDouble, CalendarCheck, Cross, FileText, FlaskConical, HeartPulse, Scale, Send, UserRound, X } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import { tanggal, toInputDate } from "@/lib/format";
import type { Pasien } from "@/lib/types";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { SearchInput } from "@/components/ui/search-input";
import { Alert } from "@/components/ui/feedback";
import { DynamicForm, validateDynamicForm, type FormData } from "@/components/forms/dynamic-form";
import type { RiwayatKunjungan } from "@/features/pasien/api";
import { useCreateSurat, useJenisSurat, type JenisSurat } from "./api";

export const SURAT_ICON: Record<string, typeof FileText> = {
  bed: BedDouble,
  heart: HeartPulse,
  baby: Baby,
  cross: Cross,
  scale: Scale,
  flask: FlaskConical,
  send: Send,
  calendar: CalendarCheck,
};

const DOKTER_PROFESI = ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"];

/** Data pasien minimal yang dibutuhkan form surat (hasil /pasien/options atau prafill dari modul lain). */
export type PasienPilih = Pick<Pasien, "id" | "no_rm" | "nama" | "jenis_kelamin" | "tanggal_lahir"> & { umur?: Pasien["umur"] };

/**
 * Prafill dari modul lain (mis. RME → KIA & KB → Kelahiran → "Buat Surat Keterangan Lahir"):
 * jenis surat langsung terpilih, pasien/kunjungan/dokter & isian field terisi — tetap bisa diubah.
 * Jaga identitas objek stabil (useMemo/useState) agar isian tidak ter-reset saat render ulang.
 */
export type SuratAwal = { jenis: string; pasien: PasienPilih; kunjunganId?: number | null; dokterId?: number | null; data?: FormData };

function PasienPicker({ value, onChange }: { value: PasienPilih | null; onChange: (p: PasienPilih | null) => void }) {
  const [q, setQ] = useState("");
  const { data, isFetching } = useQuery({
    queryKey: ["surat-pasien", q],
    // /pasien/options: juga dapat diakses pembuat surat (izin surat.lihat) — /pasien hanya petugas pendaftaran.
    queryFn: ({ signal }) => api.get<Pasien[]>("/pasien/options", { q }, signal),
    enabled: q.length >= 2 && !value,
  });

  if (value) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-primary-300 bg-primary-soft px-4 py-3">
        <UserRound className="size-5 text-primary-600" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{value.nama}</p>
          <p className="text-xs text-muted">
            RM {value.no_rm} · {value.jenis_kelamin === "L" ? "Laki-laki" : "Perempuan"} · {value.umur?.teks}
          </p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Ganti pasien" onClick={() => onChange(null)}>
          <X />
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <SearchInput value={q} onChange={setQ} placeholder="Cari No. RM / NIK / nama pasien" className="sm:w-full" autoFocus shortcut={false} />
      {q.length >= 2 && (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
          {isFetching && !data && <li className="px-4 py-3 text-sm text-muted">Mencari...</li>}
          {data?.length === 0 && <li className="px-4 py-3 text-sm text-muted">Pasien tidak ditemukan</li>}
          {data?.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => onChange(p)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-2">
                <span className="tabular w-24 text-xs font-bold text-primary-700 dark:text-primary-300">{p.no_rm}</span>
                <span className="flex-1 truncate text-sm font-semibold">{p.nama}</span>
                <span className="text-xs text-muted">{tanggal(p.tanggal_lahir)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function SuratForm({ open, onOpenChange, onCreated, awal }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (id: number) => void; awal?: SuratAwal }) {
  const { data: catalog } = useJenisSurat();
  const create = useCreateSurat();
  const [jenis, setJenis] = useState<JenisSurat | null>(null);
  const [pasien, setPasien] = useState<PasienPilih | null>(null);
  const [kunjunganId, setKunjunganId] = useState<number | null>(null);
  const [dokterId, setDokterId] = useState<number | null>(null);
  const [tgl, setTgl] = useState(toInputDate());
  const [data, setData] = useState<FormData>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open) {
      setJenis((awal && catalog?.find((j) => j.kode === awal.jenis)) || null);
      setPasien(awal?.pasien ?? null);
      setKunjunganId(awal?.kunjunganId ?? null);
      setDokterId(awal?.dokterId ?? null);
      setTgl(toInputDate());
      setData(awal?.data ?? {});
      setErrors({});
    }
    // catalog: tanpa prafill nilainya tidak dipakai (langkah 1 baru tampil setelah katalog termuat).
  }, [open, awal, catalog]);

  const { data: riwayat } = useQuery({
    queryKey: ["pasien", "riwayat", pasien?.id],
    queryFn: () => api.get<RiwayatKunjungan[]>(`/pasien/${pasien!.id}/riwayat`),
    enabled: Boolean(pasien),
  });

  // Pratinjau tanggal selesai istirahat (nilai final tetap dihitung server).
  const selesai = useMemo(() => {
    if (jenis?.kode !== "KET_SAKIT" || !data.tanggal_mulai || !data.jumlah_hari) return null;
    const d = new Date(`${data.tanggal_mulai}T00:00:00`);
    d.setDate(d.getDate() + Number(data.jumlah_hari) - 1);
    return Number.isNaN(d.getTime()) ? null : d;
  }, [jenis, data.tanggal_mulai, data.jumlah_hari]);

  const submit = async () => {
    if (!jenis) return;
    const errs = validateDynamicForm({ sections: jenis.sections }, data);
    if (!pasien) errs._pasien = "Pilih pasien";
    if (!dokterId) errs._dokter = "Pilih dokter penanda tangan";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    try {
      const res = await create.mutateAsync({ jenis: jenis.kode, pasien_id: pasien!.id, kunjungan_id: kunjunganId, dokter_id: dokterId!, tanggal: tgl, data });
      toast.success(`Surat dibuat — ${res.no_surat}`);
      onOpenChange(false);
      onCreated(res.id);
    } catch (e) {
      if (e instanceof ApiError && e.fields) {
        setErrors(Object.fromEntries(Object.entries(e.fields).map(([k, v]) => [k.replace(/^data\./, ""), v])));
      }
      toastGagal(e);
    }
  };

  return (
    <Modal
      open={open}
      // Langkah 1 (pilih jenis) tanpa kirim-Enter; langkah 2 (isian surat) → Enter = Simpan & Cetak.
      onSubmit={jenis ? submit : undefined}
      onOpenChange={onOpenChange}
      size="lg"
      title={jenis ? jenis.nama : "Buat Surat Keterangan"}
      description={jenis ? "Nomor surat dibuat otomatis setelah disimpan." : "Pilih jenis surat"}
      footer={
        jenis && (
          <>
            <Button
              variant="ghost"
              icon={<ArrowLeft />}
              onClick={() => {
                // Isian & galat jenis sebelumnya tidak ikut ke jenis baru (field bernama sama, mis.
                // tanggal_mulai, sempat terisi/bergalat basi di jenis lain).
                setJenis(null);
                setData({});
                setErrors({});
              }}
            >
              Ganti jenis
            </Button>
            <Button type="submit" loading={create.isPending}>
              Simpan & Cetak
            </Button>
          </>
        )
      }
    >
      {!jenis ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {catalog?.map((j) => {
            const Icon = SURAT_ICON[j.icon] ?? FileText;
            return (
              <button
                key={j.kode}
                type="button"
                onClick={() => setJenis(j)}
                className="flex items-center gap-3 rounded-xl border border-border p-4 text-left transition-colors hover:border-primary-400 hover:bg-primary-50/50 dark:hover:bg-primary-900/10"
              >
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary-700 dark:text-primary-300">
                  <Icon className="size-5" />
                </span>
                <span>
                  <span className="block text-sm font-bold">{j.nama}</span>
                  <span className="text-xs text-muted">Kode {j.kode_nomor}</span>
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="space-y-6">
          <Field label={jenis.kode === "KET_LAHIR" ? "Ibu (pasien)" : "Pasien"} required error={errors._pasien}>
            <PasienPicker value={pasien} onChange={(p) => { setPasien(p); setKunjunganId(null); }} />
          </Field>
          {pasien && jenis.kode === "KET_LAHIR" && pasien.jenis_kelamin !== "P" && <Alert tone="warning">Untuk surat keterangan lahir, pilih data ibu (perempuan).</Alert>}
          <FormGrid cols={3}>
            <Field label="Kunjungan terkait (opsional)">
              <Select
                value={kunjunganId ?? ""}
                disabled={!pasien}
                onChange={(e) => setKunjunganId(e.target.value ? Number(e.target.value) : null)}
                placeholder="— Tidak terkait —"
                options={(riwayat ?? []).slice(0, 20).map((k) => ({ value: k.id, label: `${tanggal(k.waktu_daftar)} · ${k.unit_nama}` }))}
              />
            </Field>
            <Field label="Dokter penanda tangan" required error={errors._dokter}>
              <Combobox endpoint="/master/nakes/options" params={{ profesi: DOKTER_PROFESI }} value={dokterId} onChange={(v) => setDokterId(v as number | null)} placeholder="Pilih dokter" />
            </Field>
            <Field label="Tanggal surat" required>
              <Input type="date" value={tgl} onChange={(e) => setTgl(e.target.value)} />
            </Field>
          </FormGrid>
          <DynamicForm schema={{ sections: jenis.sections }} value={data} onChange={setData} errors={errors} />
          {selesai && (
            <p className={cn("rounded-lg bg-info-soft px-3 py-2 text-sm text-info")}>
              Istirahat sampai dengan <b>{tanggal(selesai)}</b> ({String(data.jumlah_hari)} hari).
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
