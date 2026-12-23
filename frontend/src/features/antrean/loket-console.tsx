"use client";

/**
 * KONSOL LOKET ANTREAN — dipakai petugas pendaftaran, poli, farmasi, & kasir.
 *
 * Alur cepat: tekan [Spasi] / [F2] → nomor berikutnya dipanggil & diumumkan di
 * layar TV. Lalu "Layani" (atau langsung "Daftarkan" untuk loket pendaftaran)
 * dan "Selesai". Pengaturan loket disimpan di browser ini.
 *
 * Loket pendaftaran: "Daftarkan Pasien" membuka wizard pendaftaran yang SAMA (PendaftaranFlow)
 * di panel geser kanan — tetap di halaman antrean. Tiket admisi ditautkan lewat `antreanId`
 * (sama dengan /pendaftaran/baru?antrean=<id>); server menutup tiket saat kunjungan tersimpan.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { BellRing, Check, ChevronRight, Megaphone, MonitorSpeaker, Plus, Printer, SkipForward, UserPlus, X } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { jam } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { useSocketEvent } from "@/hooks/use-socket";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { EmptyState, Spinner } from "@/components/ui/feedback";
import { Tabs } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { Drawer } from "@/components/ui/modal";
import { PendaftaranFlow } from "@/features/pendaftaran/pendaftaran-wizard";
import { JENIS_ANTREAN_LABEL, STATUS_ANTREAN, useAntreanList, useAntreanMutations, type Antrean, type AksiAntrean, type JenisAntrean } from "./api";

const STORAGE_KEY = "simrs-loket";
type LoketConfig = { jenis: JenisAntrean; unitId: number | null; unitNama?: string; loket: string };
const DEFAULT_CONFIG: LoketConfig = { jenis: "ADMISI", unitId: null, loket: "Loket 1" };

/** Jenis unit master untuk tiap jenis antrean. */
const UNIT_JENIS: Record<JenisAntrean, string | null> = { ADMISI: null, POLI: "POLI", FARMASI: "FARMASI", KASIR: "KASIR" };

function loadConfig(): LoketConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...DEFAULT_CONFIG, ...JSON.parse(raw) } : DEFAULT_CONFIG;
  } catch {
    return DEFAULT_CONFIG;
  }
}

export function LoketConsole() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [cfg, setCfg] = useState<LoketConfig>(DEFAULT_CONFIG);
  const [tab, setTab] = useState("menunggu");
  /** Tiket admisi yang sedang didaftarkan di panel geser (null = panel tertutup). */
  const [daftarTiket, setDaftarTiket] = useState<Antrean | null>(null);
  const { berikutnya, aksi } = useAntreanMutations();
  /**
   * Kunci kirim sinkron: `isPending` dari react-query baru berubah setelah render berikutnya, sehingga
   * klik ganda (atau Spasi ditekan dua kali) sempat mengirim dua permintaan — "Panggil Berikutnya"
   * memanggil DUA nomor sekaligus dan "Lewati" ganda berakhir galat 409.
   */
  const sibuk = useRef(false);

  useEffect(() => setCfg(loadConfig()), []);
  const saveCfg = (next: Partial<LoketConfig>) => {
    setCfg((c) => {
      const merged = { ...c, ...next };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
      } catch {
        /* abaikan */
      }
      return merged;
    });
  };

  const needUnit = UNIT_JENIS[cfg.jenis] !== null;
  const ready = !needUnit || Boolean(cfg.unitId);
  const { data: rows, isLoading } = useAntreanList({ jenis: cfg.jenis, unit_id: needUnit ? cfg.unitId : null });

  // Realtime: segarkan daftar bila ada perubahan dari loket lain / anjungan.
  const room = ready ? (needUnit ? `antrean:${cfg.jenis}-${cfg.unitId}` : `antrean:${cfg.jenis}`) : null;
  useSocketEvent(room, "antrean:update", () => qc.invalidateQueries({ queryKey: ["antrean", "list"] }));

  const groups = useMemo(() => {
    const list = rows ?? [];
    return {
      menunggu: list.filter((a) => a.status === "MENUNGGU"),
      dipanggil: list.filter((a) => a.status === "DIPANGGIL" || a.status === "LEWAT"),
      selesai: list.filter((a) => a.status === "SELESAI" || a.status === "DILAYANI" || a.status === "BATAL"),
    };
  }, [rows]);

  // Nomor yang sedang ditangani loket ini (dipanggil/dilayani terakhir).
  const current = useMemo(
    () =>
      (rows ?? [])
        .filter((a) => (a.status === "DIPANGGIL" || a.status === "DILAYANI") && a.loket === cfg.loket.trim()) // server menyimpan nama loket yang sudah di-trim
        .sort((a, b) => String(b.dipanggil_at ?? "").localeCompare(String(a.dipanggil_at ?? "")))[0] ?? null,
    [rows, cfg.loket],
  );

  const panggilBerikutnya = useCallback(async () => {
    if (!ready || sibuk.current) return;
    if (!cfg.loket.trim()) return toast.error("Isi nama loket terlebih dahulu");
    sibuk.current = true;
    try {
      const a = await berikutnya.mutateAsync({ jenis: cfg.jenis, unit_id: needUnit ? cfg.unitId : null, loket: cfg.loket.trim() });
      if (a) toast.success(`Memanggil ${a.kode}`);
      else toast.info("Tidak ada antrean yang menunggu");
    } catch (e) {
      toastGagal(e);
    } finally {
      sibuk.current = false;
    }
  }, [ready, berikutnya, cfg, needUnit]);

  const jalankan = async (a: Antrean, act: AksiAntrean) => {
    if (sibuk.current) return;
    if (act === "batal" && !(await confirm({ title: `Batalkan antrean ${a.kode}?`, tone: "danger", confirmText: "Batalkan" }))) return;
    if (sibuk.current) return;
    sibuk.current = true;
    try {
      await aksi.mutateAsync({ id: a.id, aksi: act, loket: cfg.loket.trim() });
    } catch (e) {
      toastGagal(e);
    } finally {
      sibuk.current = false;
    }
  };

  // Shortcut keyboard: Spasi / F2 = panggil berikutnya, F3 = panggil ulang.
  useEffect(() => {
    // Panel pendaftaran terbuka → shortcut loket nonaktif (Spasi/F2 tidak boleh memanggil nomor baru).
    if (daftarTiket) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(tag) && e.key === " ") return;
      if (e.key === "F2" || (e.key === " " && !["INPUT", "TEXTAREA", "SELECT"].includes(tag))) {
        e.preventDefault();
        void panggilBerikutnya();
      }
      if (e.key === "F3" && current?.status === "DIPANGGIL") {
        e.preventDefault();
        void jalankan(current, "panggil-ulang");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panggilBerikutnya, current, jalankan, daftarTiket]);

  const bukaPendaftaran = (a: Antrean) => {
    // Sama dengan alur lama (tautan ke /pendaftaran/baru): nomor yang baru dipanggil ditandai "dilayani".
    if (a.status === "DIPANGGIL") aksi.mutateAsync({ id: a.id, aksi: "layani", loket: cfg.loket.trim() }).catch((e) => toastGagal(e, { judul: `Status antrean ${a.kode} belum diperbarui` }));
    setDaftarTiket(a);
  };
  const tutupPendaftaran = () => {
    setDaftarTiket(null);
    qc.invalidateQueries({ queryKey: ["antrean"] });
  };

  const buatManual = async () => {
    try {
      const a = await api.post<Antrean>("/antrean", { jenis: cfg.jenis, unit_id: needUnit ? cfg.unitId : null });
      toast.success(`Nomor ${a.kode} dibuat`);
      qc.invalidateQueries({ queryKey: ["antrean"] });
      window.open(`/cetak/tiket-antrean/${a.id}`, "_blank");
    } catch (e) {
      toastGagal(e);
    }
  };

  const listRows = groups[tab as keyof typeof groups] ?? [];
  const displayHref = cfg.jenis === "FARMASI" ? "/display/farmasi" : `/display/antrean?jenis=${cfg.jenis}${needUnit && cfg.unitId ? `&unit=${cfg.unitId}` : ""}`;

  return (
    <>
      <PageHeader
        title="Antrean"
        description="Panggil, layani, dan selesaikan antrean. Tekan Spasi atau F2 untuk memanggil nomor berikutnya."
        actions={
          <>
            <Button variant="outline" size="sm" icon={<MonitorSpeaker />} onClick={() => window.open(displayHref, "_blank")}>
              Buka Layar TV
            </Button>
            {can("antrean.kelola") && ready && (
              <Button variant="outline" size="sm" icon={<Plus />} onClick={buatManual}>
                Nomor Manual
              </Button>
            )}
          </>
        }
      />

      {/* Pengaturan loket */}
      <Card className="mb-6">
        <div className="grid gap-4 sm:grid-cols-[200px_1fr_200px]">
          <Field label="Jenis layanan">
            <Select
              value={cfg.jenis}
              onChange={(e) => saveCfg({ jenis: e.target.value as JenisAntrean, unitId: null, unitNama: undefined })}
              options={(Object.keys(JENIS_ANTREAN_LABEL) as JenisAntrean[]).map((j) => ({ value: j, label: JENIS_ANTREAN_LABEL[j] }))}
            />
          </Field>
          <Field label={needUnit ? "Unit / ruang" : "Unit"}>
            {needUnit ? (
              <Combobox
                endpoint="/master/unit/options"
                params={{ jenis: UNIT_JENIS[cfg.jenis] ?? undefined }}
                value={cfg.unitId}
                initialLabel={cfg.unitNama}
                onChange={(v, opt) => saveCfg({ unitId: (v as number) ?? null, unitNama: opt?.label })}
                placeholder="Pilih unit"
              />
            ) : (
              <Input value="Pendaftaran / Admisi" readOnly />
            )}
          </Field>
          <Field label="Nama loket / ruang">
            <Input value={cfg.loket} onChange={(e) => saveCfg({ loket: e.target.value.slice(0, 20) })} placeholder="mis. Loket 2" />
          </Field>
        </div>
      </Card>

      {!ready ? (
        <Card>
          <EmptyState title="Pilih unit terlebih dahulu" description="Tentukan poli / depo / kasir yang Anda layani." />
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,420px)_1fr]">
          {/* Panel nomor saat ini */}
          <div className="space-y-4">
            <Card className="overflow-hidden p-0">
              <div className="bg-gradient-to-br from-primary-600 to-primary-800 px-6 py-8 text-center text-white">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-white/70">{current ? (current.status === "DILAYANI" ? "Sedang dilayani" : "Sedang dipanggil") : "Belum ada panggilan"}</p>
                <p className="tabular mt-2 text-7xl font-black tracking-tight">{current?.kode ?? "—"}</p>
                <p className="mt-2 text-sm text-white/80">
                  {current ? `${current.unit_nama ?? "Pendaftaran"} · ${cfg.loket}${current.jumlah_panggil > 1 ? ` · dipanggil ${current.jumlah_panggil}×` : ""}` : cfg.loket}
                </p>
                {current?.pasien_nama && <p className="mt-1 text-sm font-semibold">{current.pasien_nama}</p>}
              </div>
              {current && (
                <div className="grid grid-cols-2 gap-2 p-4">
                  {current.status === "DIPANGGIL" && (
                    <>
                      <Button variant="outline" icon={<Megaphone />} onClick={() => jalankan(current, "panggil-ulang")} loading={aksi.isPending}>
                        Panggil Ulang
                      </Button>
                      <Button variant="outline" icon={<SkipForward />} onClick={() => jalankan(current, "lewati")}>
                        Lewati
                      </Button>
                    </>
                  )}
                  {cfg.jenis === "ADMISI" ? (
                    can("pendaftaran.tambah") && (
                      <Button className="col-span-2" icon={<UserPlus />} onClick={() => bukaPendaftaran(current)}>
                        Daftarkan Pasien
                      </Button>
                    )
                  ) : (
                    current.status === "DIPANGGIL" && (
                      <Button className="col-span-2" icon={<ChevronRight />} onClick={() => jalankan(current, "layani")}>
                        Layani
                      </Button>
                    )
                  )}
                  <Button variant="success" className="col-span-2" icon={<Check />} onClick={() => jalankan(current, "selesai")}>
                    Selesai
                  </Button>
                </div>
              )}
            </Card>

            <Button size="lg" className="h-16 w-full text-lg" icon={<BellRing className="!size-6" />} onClick={panggilBerikutnya} loading={berikutnya.isPending}>
              Panggil Berikutnya
              <kbd className="ml-2 rounded border border-white/30 px-1.5 text-xs font-semibold">Spasi</kbd>
            </Button>
            <div className="grid grid-cols-3 gap-3 text-center">
              {(
                [
                  ["Menunggu", groups.menunggu.length, "text-warning"],
                  ["Dipanggil", groups.dipanggil.length, "text-info"],
                  ["Selesai", groups.selesai.filter((a) => a.status !== "BATAL").length, "text-success"],
                ] as const
              ).map(([l, n, c]) => (
                <Card key={l} className="p-3">
                  <p className={cn("tabular text-2xl font-extrabold", c)}>{n}</p>
                  <p className="text-xs text-muted">{l}</p>
                </Card>
              ))}
            </div>
          </div>

          {/* Daftar antrean */}
          <Card padded={false}>
            <div className="px-5 pt-4">
              <CardHeader title={`Antrean ${JENIS_ANTREAN_LABEL[cfg.jenis]} hari ini`} description={cfg.unitNama} className="mb-2" />
              <Tabs
                value={tab}
                onValueChange={setTab}
                items={[
                  { value: "menunggu", label: "Menunggu", badge: <Badge tone="warning">{groups.menunggu.length}</Badge> },
                  { value: "dipanggil", label: "Dipanggil / Lewat", badge: <Badge tone="info">{groups.dipanggil.length}</Badge> },
                  { value: "selesai", label: "Selesai", badge: <Badge>{groups.selesai.length}</Badge> },
                ]}
              />
            </div>
            {isLoading ? (
              <Spinner />
            ) : listRows.length === 0 ? (
              <EmptyState title="Tidak ada antrean" />
            ) : (
              <ul className="divide-y divide-border">
                {listRows.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                    <span className="tabular w-20 text-lg font-extrabold">{a.kode}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{a.pasien_nama ?? (a.dokter_nama || a.unit_nama || "Pendaftaran")}</p>
                      <p className="text-xs text-muted">
                        Ambil {jam(a.created_at)} · {a.sumber}
                        {a.loket ? ` · ${a.loket}` : ""}
                        {a.dokter_nama && a.pasien_nama ? ` · ${a.dokter_nama}` : ""}
                      </p>
                    </div>
                    {a.is_prioritas ? <Badge tone="danger">Prioritas</Badge> : null}
                    <Badge tone={STATUS_ANTREAN[a.status].tone}>{STATUS_ANTREAN[a.status].label}</Badge>
                    <div className="flex gap-1">
                      {(a.status === "MENUNGGU" || a.status === "LEWAT") && (
                        <Button size="xs" variant="secondary" icon={<Megaphone />} onClick={() => jalankan(a, "panggil")}>
                          Panggil
                        </Button>
                      )}
                      <Button size="icon-sm" variant="ghost" aria-label="Cetak tiket" onClick={() => window.open(`/cetak/tiket-antrean/${a.id}`, "_blank")}>
                        <Printer />
                      </Button>
                      {["MENUNGGU", "DIPANGGIL", "LEWAT"].includes(a.status) && (
                        <Button size="icon-sm" variant="danger-ghost" aria-label="Batalkan" onClick={() => jalankan(a, "batal")}>
                          <X />
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      {/* Pendaftaran tanpa meninggalkan halaman antrean. Klik di luar panel tidak menutup (isian wizard
          tidak hilang tanpa sengaja); `key` = tiket → state wizard selalu baru per tiket. */}
      <Drawer
        open={Boolean(daftarTiket)}
        onOpenChange={(o) => {
          if (!o) tutupPendaftaran();
        }}
        dismissable={false}
        width="max-w-3xl"
        title={daftarTiket ? `Daftarkan Pasien — Tiket ${daftarTiket.kode}` : "Daftarkan Pasien"}
        description="Tiket antrean pendaftaran ini akan ditautkan ke kunjungan yang dibuat."
      >
        {daftarTiket && (
          <PendaftaranFlow
            key={daftarTiket.id}
            variant="drawer"
            antreanId={daftarTiket.id}
            onTutup={tutupPendaftaran}
            onTerdaftar={() => qc.invalidateQueries({ queryKey: ["antrean"] })}
          />
        )}
      </Drawer>
    </>
  );
}
