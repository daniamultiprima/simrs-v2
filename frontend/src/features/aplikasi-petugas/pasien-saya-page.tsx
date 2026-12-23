"use client";

/**
 * PASIEN SAYA (N2-30) — worklist DPJP / konsulen / petugas yang ditugaskan, lintas unit (RI, IGD, RJ),
 * dengan tugas tertunda per pasien. Dioptimalkan untuk layar HP (aplikasi petugas / PWA).
 */
import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Bell, ClipboardList, FileSignature, FlaskConical, HeartPulse, MessagesSquare, Pill, Plus, RefreshCw, Siren, UserMinus, UserRoundCheck } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { jenisKelamin, relatif, umur } from "@/lib/format";
import { toastGagal } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { useDebounce } from "@/hooks/use-debounce";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Field } from "@/components/ui/field";
import { Input, Select, Switch } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs } from "@/components/ui/tabs";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import {
  LABEL_HUBUNGAN,
  PERAN_PENUGASAN,
  labelPeran,
  useCariKunjungan,
  useLepasPenugasan,
  usePasienSaya,
  usePenugasanSaya,
  useTambahPenugasan,
  type PasienSaya,
  type RingkasanTugas,
} from "./api";
import { NotifikasiPerangkatDialog } from "./notifikasi-perangkat";

export function PasienSayaPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Inner />
    </Suspense>
  );
}

const JENIS_TONE: Record<string, Tone> = { RI: "primary", IGD: "danger", RJ: "info" };

/** Tugas yang ditampilkan sebagai chip (urut prioritas) + tautan tindak lanjut. */
const CHIP: { key: keyof PasienSaya["tugas"]; label: string; tone: Tone; icon: React.ReactNode; href: (r: PasienSaya) => string }[] = [
  { key: "rrt_aktif", label: "RRT aktif", tone: "danger", icon: <Siren />, href: () => "/rrt" },
  { key: "kritis_belum_konfirmasi", label: "Nilai kritis", tone: "danger", icon: <FlaskConical />, href: (r) => `/kunjungan/${r.kunjungan_id}` },
  { key: "emar_terlambat", label: "Obat terlambat", tone: "warning", icon: <Pill />, href: (r) => `/kunjungan/${r.kunjungan_id}` },
  { key: "konsul_untuk_saya", label: "Konsul untuk saya", tone: "warning", icon: <MessagesSquare />, href: () => "/konsul" },
  { key: "cppt_verifikasi_saya", label: "CPPT perlu verifikasi", tone: "warning", icon: <ClipboardList />, href: () => "/verifikasi-cppt" },
  { key: "tte_menunggu", label: "Dokumen TTE", tone: "info", icon: <FileSignature />, href: () => "/tte" },
];
const INFO: { key: keyof PasienSaya["tugas"]; label: string }[] = [
  { key: "konsul_menunggu", label: "konsul belum dijawab" },
  { key: "cppt_belum_verifikasi", label: "CPPT belum diverifikasi DPJP" },
  { key: "order_proses", label: "order penunjang diproses" },
];

function Inner() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ jenis: "", hubungan: "", tugas: "" });
  const { data, isLoading, isFetching, error, refetch } = usePasienSaya(s);
  const penugasan = usePenugasanSaya();
  const lepas = useLepasPenugasan();
  const confirm = useConfirm();
  const [tambah, setTambah] = useState(false);
  const [notif, setNotif] = useState(false);
  const rows = data?.rows ?? [];
  const idPenugasan = new Map((penugasan.data ?? []).map((p) => [p.kunjungan_id, p.id]));

  const lepasPasien = async (r: PasienSaya) => {
    const id = idPenugasan.get(r.kunjungan_id);
    if (!id) return;
    if (!(await confirm({ title: "Lepas dari daftar Anda?", description: `${r.pasien_nama} tidak lagi tampil sebagai pasien yang ditugaskan kepada Anda.`, confirmText: "Lepas" }))) return;
    lepas.mutate(id, { onSuccess: () => toast.success("Penugasan dilepas"), onError: (e) => toastGagal(e) });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Pasien saya"
        description="Pasien aktif Anda sebagai DPJP, konsulen, atau petugas yang ditugaskan — lintas unit, beserta tugas yang tertunda."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" size="icon" aria-label="Muat ulang" onClick={() => void refetch()} loading={isFetching && !isLoading}>
              <RefreshCw />
            </Button>
            {can("notifikasi_push.terima", "sistem.integrasi") && (
              <Button variant="outline" icon={<Bell />} onClick={() => setNotif(true)}>
                Notifikasi
              </Button>
            )}
            <Button icon={<Plus />} onClick={() => setTambah(true)}>
              Tandai pasien
            </Button>
          </div>
        }
      />

      {data && <Ringkasan r={data.ringkasan} />}

      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Tabs
            variant="pill"
            value={s.jenis || "SEMUA"}
            onValueChange={(v) => setS({ jenis: v === "SEMUA" ? "" : v })}
            items={[
              { value: "SEMUA", label: "Semua" },
              { value: "RI", label: "Rawat inap" },
              { value: "IGD", label: "IGD" },
              { value: "RJ", label: "Rawat jalan" },
            ]}
          />
          <Select
            value={s.hubungan}
            onChange={(e) => setS({ hubungan: e.target.value })}
            className="w-full sm:w-48"
            aria-label="Hubungan"
            options={[
              { value: "", label: "Semua hubungan" },
              { value: "DPJP", label: "Sebagai DPJP" },
              { value: "KONSULEN", label: "Sebagai konsulen" },
              { value: "PENUGASAN", label: "Ditugaskan" },
            ]}
          />
          <Switch checked={s.tugas === "1"} onChange={(v) => setS({ tugas: v ? "1" : "" })} label="Hanya yang ada tugas" />
        </div>

        {isLoading ? (
          <Spinner />
        ) : error ? (
          <ErrorState message={errorMessage(error)} onRetry={refetch} />
        ) : !rows.length ? (
          <EmptyState
            title={s.tugas === "1" ? "Tidak ada tugas tertunda" : "Belum ada pasien"}
            description={
              data?.tanpa_nakes
                ? "Akun Anda belum ditautkan ke data tenaga kesehatan — hanya pasien yang Anda tandai sendiri yang tampil."
                : "Pasien tampil otomatis saat Anda menjadi DPJP/konsulen, atau tandai pasien yang Anda rawat."
            }
            icon={<UserRoundCheck />}
            action={<Button variant="outline" icon={<Plus />} onClick={() => setTambah(true)}>Tandai pasien</Button>}
          />
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((r) => (
              <KartuPasien key={r.kunjungan_id} r={r} bolehLepas={idPenugasan.has(r.kunjungan_id)} onLepas={() => void lepasPasien(r)} />
            ))}
          </ul>
        )}
        {data?.terpotong && <p className="border-t border-border p-3 text-xs text-muted">Daftar dibatasi 300 pasien terbaru — gunakan filter untuk mempersempit.</p>}
      </Card>

      <TambahPasienDialog open={tambah} onOpenChange={setTambah} />
      <NotifikasiPerangkatDialog open={notif} onOpenChange={setNotif} />
    </div>
  );
}

function Ringkasan({ r }: { r: RingkasanTugas }) {
  const item: { label: string; n: number; tone: string; icon: React.ReactNode }[] = [
    { label: "Pasien", n: r.pasien, tone: "text-primary-700 dark:text-primary-300", icon: <UserRoundCheck /> },
    { label: "RRT aktif", n: r.rrt_aktif, tone: "text-danger", icon: <Siren /> },
    { label: "Nilai kritis", n: r.kritis_belum_konfirmasi, tone: "text-danger", icon: <FlaskConical /> },
    { label: "Obat terlambat", n: r.emar_terlambat, tone: "text-warning", icon: <Pill /> },
    { label: "Konsul untuk saya", n: r.konsul_untuk_saya, tone: "text-warning", icon: <MessagesSquare /> },
    { label: "CPPT verifikasi", n: r.cppt_verifikasi_saya, tone: "text-warning", icon: <ClipboardList /> },
    { label: "Dokumen TTE", n: r.tte_menunggu, tone: "text-info", icon: <FileSignature /> },
  ];
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
      {item.map((i) => (
        <Card key={i.label} className="flex items-center gap-3 !p-3">
          <span className={cn("[&_svg]:size-5", i.n > 0 || i.label === "Pasien" ? i.tone : "text-subtle")}>{i.icon}</span>
          <div className="min-w-0">
            <p className="tabular text-xl font-bold leading-none">{i.n}</p>
            <p className="truncate text-[11px] text-muted">{i.label}</p>
          </div>
        </Card>
      ))}
    </div>
  );
}

function KartuPasien({ r, bolehLepas, onLepas }: { r: PasienSaya; bolehLepas: boolean; onLepas: () => void }) {
  const router = useRouter();
  const chips = CHIP.filter((c) => r.tugas[c.key] > 0);
  const info = INFO.filter((c) => r.tugas[c.key] > 0);
  return (
    <li className={cn("p-4", r.tugas.rrt_aktif > 0 && "bg-danger-soft/40")}>
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <button type="button" onClick={() => router.push(`/kunjungan/${r.kunjungan_id}`)} className="min-w-0 flex-1 text-left">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={JENIS_TONE[r.jenis] ?? "neutral"}>{r.jenis}</Badge>
            <span className="truncate text-[15px] font-semibold">{r.pasien_nama}</span>
            {r.rahasia && <Badge tone="danger">Rahasia</Badge>}
            {r.tugas_total > 0 && <Badge tone="warning">{r.tugas_total} tugas</Badge>}
          </div>
          <p className="mt-1 text-xs text-muted">
            {r.no_rm ? `RM ${r.no_rm}` : ""}
            {r.tanggal_lahir ? ` · ${umur(r.tanggal_lahir)}` : ""}
            {r.jenis_kelamin ? ` · ${jenisKelamin(r.jenis_kelamin)}` : ""}
          </p>
          <p className="mt-0.5 text-xs text-muted">
            {r.unit_nama}
            {r.kamar ? ` · ${r.kamar}${r.bed ? ` / ${r.bed}` : ""}` : ""} · masuk {relatif(r.waktu_daftar)}
          </p>
          {r.diagnosa && <p className="mt-0.5 line-clamp-1 text-xs text-subtle">{r.diagnosa}</p>}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
            {r.hubungan.map((h) => (
              <Badge key={h} tone="neutral">
                {LABEL_HUBUNGAN[h] ?? h}
              </Badge>
            ))}
            {r.peran_penugasan.map((p) => (
              <Badge key={p} tone="accent">
                {labelPeran(p)}
              </Badge>
            ))}
            {r.dpjp_nama && !r.hubungan.includes("DPJP") && <span className="text-subtle">DPJP: {r.dpjp_nama}</span>}
          </div>
        </button>
        <div className="flex shrink-0 items-center gap-2">
          {bolehLepas && (
            <Button size="sm" variant="ghost" icon={<UserMinus />} onClick={onLepas}>
              Lepas
            </Button>
          )}
          <Button size="sm" variant="outline" icon={<HeartPulse />} onClick={() => router.push(`/kunjungan/${r.kunjungan_id}`)}>
            Buka RME
          </Button>
        </div>
      </div>
      {(chips.length > 0 || info.length > 0) && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {chips.map((c) => (
            <Link
              key={c.key}
              href={c.href(r)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset [&_svg]:size-3.5",
                c.tone === "danger" ? "bg-danger-soft text-danger ring-danger/25" : c.tone === "warning" ? "bg-warning-soft text-warning ring-warning/25" : "bg-info-soft text-info ring-info/25",
              )}
            >
              {c.icon}
              {c.label}: {r.tugas[c.key]}
            </Link>
          ))}
          {info.length > 0 && <span className="text-[11px] text-subtle">{info.map((i) => `${r.tugas[i.key]} ${i.label}`).join(" · ")}</span>}
        </div>
      )}
    </li>
  );
}

function TambahPasienDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [q, setQ] = useState("");
  const qd = useDebounce(q, 300);
  const [pilih, setPilih] = useState<number | null>(null);
  const [peran, setPeran] = useState("PPJA");
  const [catatan, setCatatan] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const cari = useCariKunjungan(open ? qd : "");
  const simpan = useTambahPenugasan();

  const tutup = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      setQ("");
      setPilih(null);
      setCatatan("");
      setErr({});
    }
  };
  const kirim = () => {
    setErr({});
    if (!pilih) {
      setErr({ kunjungan_id: "Pilih pasien dari hasil pencarian" });
      return;
    }
    simpan.mutate(
      { kunjungan_id: pilih, peran, catatan: catatan.trim() || null },
      {
        onSuccess: () => {
          toast.success("Pasien ditambahkan ke daftar Anda");
          tutup(false);
        },
        onError: (e) => toastGagal(e, { setFields: setErr }),
      },
    );
  };

  return (
    <Modal
      open={open}
      onOpenChange={tutup}
      title="Tandai pasien saya"
      description="Untuk perawat penanggung jawab (PPJA), perawat pelaksana, bidan, atau dokter jaga. Hanya pasien aktif di unit yang boleh Anda akses."
      onSubmit={kirim}
      footer={
        <>
          <Button variant="ghost" onClick={() => tutup(false)}>
            Batal
          </Button>
          <Button type="submit" loading={simpan.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Cari pasien" required error={err.kunjungan_id} hint="Nama, No. RM, atau No. registrasi (min. 2 karakter)">
          <SearchInput value={q} onChange={(v) => { setQ(v); setPilih(null); }} placeholder="Ketik nama / No. RM" autoFocus shortcut={false} />
        </Field>
        {qd.trim().length >= 2 && (
          <div className="max-h-64 overflow-y-auto rounded-lg border border-border">
            {cari.isLoading ? (
              <Spinner />
            ) : cari.error ? (
              <ErrorState message={errorMessage(cari.error)} onRetry={cari.refetch} />
            ) : !cari.data?.length ? (
              <p className="p-3 text-sm text-muted">Tidak ada pasien aktif yang cocok.</p>
            ) : (
              <ul className="divide-y divide-border">
                {cari.data.map((h) => (
                  <li key={h.kunjungan_id}>
                    <button
                      type="button"
                      disabled={Boolean(h.sudah)}
                      onClick={() => setPilih(h.kunjungan_id)}
                      className={cn("w-full px-3 py-2 text-left text-sm transition hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-60", pilih === h.kunjungan_id && "bg-primary-soft/60")}
                    >
                      <span className="font-medium">{h.pasien_nama}</span> <span className="text-xs text-muted">RM {h.no_rm}</span>
                      <span className="block text-xs text-subtle">
                        {h.jenis} · {h.unit_nama}
                        {h.kamar ? ` · ${h.kamar}${h.bed ? ` / ${h.bed}` : ""}` : ""} · {h.no_registrasi}
                        {h.sudah ? " · sudah di daftar Anda" : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <Field label="Peran saya" required error={err.peran}>
          <Select value={peran} onChange={(e) => setPeran(e.target.value)} options={PERAN_PENUGASAN} />
        </Field>
        <Field label="Catatan" error={err.catatan}>
          <Input value={catatan} maxLength={150} onChange={(e) => setCatatan(e.target.value)} placeholder="Opsional, mis. dinas pagi" />
        </Field>
      </div>
    </Modal>
  );
}
