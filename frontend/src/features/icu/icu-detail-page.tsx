"use client";

/**
 * FLOWSHEET ICU / HCU satu kunjungan (/icu/[id], id = kunjungan).
 *
 * Tab: Flowsheet 24 jam (grid per jam + ringkasan balans) · Observasi (daftar, ubah/hapus penulis
 * ≤ 24 jam) · Cairan & infus (catat intake/output, mulai infus, titrasi, hentikan) · Skor
 * (SOFA / APACHE II / qSOFA, prefill dari data, riwayat) · Tren (beberapa hari).
 * Hari flowsheet = jam mulai (bawaan 07.00) s.d. jam yang sama esok hari.
 */
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Activity, ChevronLeft, ChevronRight, Droplets, FileText, HeartPulse, LineChart, Pencil, Plus, Printer, RefreshCw, Syringe, Trash2, Calculator, TableProperties } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { jam, parseDate, tanggalHari, tanggalJam, toInputDate, umur } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { LABEL_DUKUNGAN, LABEL_JENIS_SKOR, bolehUbahCatatan, fmt, useFlowsheet, useIcuMutation, type JenisSkor, type Observasi } from "./api";
import { FlowsheetGrid, RingkasanBalans } from "./flowsheet-grid";
import { ObservasiDialog } from "./observasi-dialog";
import { CairanDialog, CairanList, InfusDialog, InfusPanel } from "./cairan-infus";
import { SkorPanel, SkorTerakhirBadge } from "./skor-panel";
import { TrenPanel } from "./tren-panel";

function geserTanggal(tgl: string, n: number) {
  const d = parseDate(tgl) ?? new Date();
  d.setDate(d.getDate() + n);
  return toInputDate(d);
}

const newsTone = (n: number | null) => (n === null ? "neutral" : n >= 7 ? "danger" : n >= 5 ? "warning" : "success");

export function IcuDetailPage({ kunjunganId }: { kunjunganId: number }) {
  const { can } = useAuth();
  const [url, setUrl] = useUrlState({ tab: "flowsheet", tanggal: "", jam_mulai: "7", iwl: "15" });
  const jamMulai = Math.min(23, Math.max(0, Number(url.jam_mulai) || 0));
  const iwl = Math.min(50, Math.max(0, Number(url.iwl) || 0));
  const fs = useFlowsheet(kunjunganId, url.tanggal || undefined, jamMulai, iwl);
  const [obsOpen, setObsOpen] = useState(false);
  const [obsUbah, setObsUbah] = useState<Observasi | null>(null);
  const [cairanOpen, setCairanOpen] = useState(false);
  const [infusOpen, setInfusOpen] = useState(false);

  const d = fs.data;
  const p = d?.pasien;
  const aktif = Boolean(p && p.status !== "SELESAI" && p.status !== "BATAL");
  const writable = can("icu.tulis") && aktif;
  const tglAktif = d?.periode.tanggal ?? url.tanggal;

  const cetak = () => {
    const q = new URLSearchParams({ tanggal: d?.periode.tanggal ?? "", jam_mulai: String(jamMulai) });
    window.open(`/cetak/icu-flowsheet/${kunjunganId}?${q}`, "_blank", "noopener");
  };

  if (fs.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-16" />
        <Skeleton className="h-24" />
        <Skeleton className="h-96" />
      </div>
    );
  }
  if (fs.error || !d) {
    return (
      <>
        <PageHeader title="Flowsheet ICU / HCU" breadcrumb={<Link href="/icu">ICU / HCU</Link>} />
        <ErrorState message={fs.error ? errorMessage(fs.error) : "Data flowsheet tidak ditemukan"} error={fs.error} onRetry={fs.refetch} />
      </>
    );
  }

  const skor = d.skor_terakhir;
  const obsTerakhir = d.observasi.at(-1);

  return (
    <>
      <PageHeader
        breadcrumb={
          <Link href="/icu" className="hover:text-fg">
            ICU / HCU
          </Link>
        }
        title={p?.pasien_nama ?? `Kunjungan #${kunjunganId}`}
        description={
          p
            ? `RM ${p.no_rm} · ${p.jenis_kelamin} · ${umur(p.tanggal_lahir)} · ${p.unit_nama}${p.kamar_nama || p.bed_kode ? ` · ${[p.kamar_nama, p.bed_kode].filter(Boolean).join(" / ")}` : ""} · DPJP ${p.dpjp_nama || "-"}`
            : undefined
        }
        actions={
          <>
            <Button variant="outline" size="sm" icon={<FileText />} onClick={() => window.open(`/kunjungan/${kunjunganId}`, "_blank", "noopener")}>
              Rekam medis
            </Button>
            <Button variant="outline" size="sm" icon={<Printer />} onClick={cetak}>
              Cetak flowsheet
            </Button>
            {writable && (
              <>
                <Button variant="outline" size="sm" icon={<Droplets />} onClick={() => setCairanOpen(true)}>
                  Cairan
                </Button>
                <Button variant="outline" size="sm" icon={<Syringe />} onClick={() => setInfusOpen(true)}>
                  Mulai infus
                </Button>
                <Button
                  size="sm"
                  icon={<Plus />}
                  onClick={() => {
                    setObsUbah(null);
                    setObsOpen(true);
                  }}
                >
                  Observasi
                </Button>
              </>
            )}
          </>
        }
      />

      {p?.alergi && (
        <Alert tone="danger" title="Alergi" className="mb-4">
          {p.alergi}
        </Alert>
      )}
      {!aktif && p && (
        <Alert tone="info" className="mb-4">
          Kunjungan berstatus {p.status.toLowerCase()} — flowsheet hanya dapat dibaca.
        </Alert>
      )}

      <Card className="mb-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
          <div>
            <p className="text-xs text-muted">Diagnosis utama</p>
            <p className="font-semibold">{p?.diagnosa_utama ?? "-"}</p>
          </div>
          <div>
            <p className="text-xs text-muted">Berat badan</p>
            <p className="font-semibold">{p?.berat_badan ? `${fmt(p.berat_badan, 1)} kg` : <span className="text-warning">Belum tercatat</span>}</p>
          </div>
          <div>
            <p className="text-xs text-muted">Observasi terakhir (hari ini)</p>
            <p className="font-semibold">
              {obsTerakhir ? (
                <>
                  {jam(obsTerakhir.waktu)} · NEWS2 <Badge tone={newsTone(obsTerakhir.skor_ews)}>{obsTerakhir.skor_ews ?? "-"}</Badge>
                </>
              ) : (
                <span className="text-muted">Belum ada</span>
              )}
            </p>
          </div>
          <div>
            <p className="mb-1 text-xs text-muted">Skor terakhir</p>
            <div className="flex flex-wrap gap-1.5">
              {(["SOFA", "APACHE_II", "QSOFA"] as JenisSkor[]).map((j) => (
                <SkorTerakhirBadge
                  key={j}
                  label={LABEL_JENIS_SKOR[j]}
                  skor={skor[j]?.skor}
                  extra={skor[j]?.prediksi_mortalitas != null ? <span className="text-muted">({fmt(skor[j]?.prediksi_mortalitas, 1)}%)</span> : null}
                />
              ))}
            </div>
          </div>
          <div>
            <p className="text-xs text-muted">Balans kumulatif rawat</p>
            <p className={cn("tabular font-semibold", d.balans_kumulatif_rawat.balans > 0 ? "text-info" : d.balans_kumulatif_rawat.balans < 0 ? "text-warning" : "")}>
              {d.balans_kumulatif_rawat.balans > 0 ? "+" : ""}
              {fmt(d.balans_kumulatif_rawat.balans, 1)} mL
            </p>
          </div>
        </div>
      </Card>

      <Card className="mb-4" padded={false}>
        <div className="flex flex-wrap items-center gap-3 p-3">
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" aria-label="Hari sebelumnya" onClick={() => setUrl({ tanggal: geserTanggal(tglAktif, -1) })}>
              <ChevronLeft />
            </Button>
            <Input type="date" value={tglAktif} onChange={(e) => setUrl({ tanggal: e.target.value })} className="w-44" aria-label="Tanggal flowsheet" />
            <Button variant="ghost" size="icon" aria-label="Hari berikutnya" onClick={() => setUrl({ tanggal: geserTanggal(tglAktif, 1) })}>
              <ChevronRight />
            </Button>
          </div>
          <span className="text-sm font-semibold text-muted">
            {tanggalHari(d.periode.tanggal)} · {tanggalJam(d.periode.dari)} → {tanggalJam(d.periode.sampai)}
          </span>
          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            {url.tanggal && (
              <Button variant="ghost" size="sm" onClick={() => setUrl({ tanggal: "" })}>
                Hari berjalan
              </Button>
            )}
            <label className="flex items-center gap-1.5 text-xs text-muted">
              Mulai jam
              <Select
                value={String(jamMulai)}
                onChange={(e) => setUrl({ jam_mulai: e.target.value })}
                className="w-24"
                options={Array.from({ length: 24 }, (_, h) => ({ value: h, label: `${String(h).padStart(2, "0")}.00` }))}
              />
            </label>
            <label className="flex items-center gap-1.5 text-xs text-muted">
              IWL
              <Select
                value={String(iwl)}
                onChange={(e) => setUrl({ iwl: e.target.value })}
                className="w-36"
                options={[0, 5, 10, 15, 20, 25, 30, 35, 40, 50].map((v) => ({ value: v, label: `${v} mL/kg/hari` }))}
              />
            </label>
            <Button variant="ghost" size="icon" aria-label="Muat ulang" icon={<RefreshCw />} loading={fs.isFetching} onClick={() => fs.refetch()} />
          </div>
        </div>
      </Card>

      <Tabs
        value={url.tab}
        onValueChange={(t) => setUrl({ tab: t })}
        items={[
          { value: "flowsheet", label: "Flowsheet 24 jam", icon: <TableProperties /> },
          { value: "observasi", label: "Observasi", icon: <Activity />, badge: <Badge>{d.observasi.length}</Badge> },
          { value: "cairan", label: "Cairan & infus", icon: <Droplets />, badge: d.infus.some((i) => i.status === "BERJALAN") ? <Badge tone="info">{d.infus.filter((i) => i.status === "BERJALAN").length} infus</Badge> : undefined },
          { value: "skor", label: "Skor SOFA / APACHE II", icon: <Calculator /> },
          { value: "tren", label: "Tren", icon: <LineChart /> },
        ]}
      >
        <TabPanel value="flowsheet">
          <div className="space-y-4">
            <RingkasanBalans fs={d} />
            {d.observasi.length || d.cairan.length || d.infus.length ? (
              <FlowsheetGrid fs={d} />
            ) : (
              <EmptyState
                icon={<HeartPulse />}
                title="Belum ada data pada hari flowsheet ini"
                description={writable ? "Catat observasi per jam, cairan masuk/keluar, atau mulai infus kontinu." : undefined}
                action={
                  writable ? (
                    <Button
                      size="sm"
                      icon={<Plus />}
                      onClick={() => {
                        setObsUbah(null);
                        setObsOpen(true);
                      }}
                    >
                      Observasi
                    </Button>
                  ) : undefined
                }
              />
            )}
            <p className="text-xs text-muted">
              Setiap kolom menampilkan observasi terakhir pada jam tersebut. ᵃ = MAP invasif (arteri line). Sel merah: MAP &lt; 65 mmHg, SpO₂ &lt; 92 %, urin &lt; 0,5 mL/kg/jam, NEWS2 ≥ 7.
            </p>
          </div>
        </TabPanel>
        <TabPanel value="observasi">
          <DaftarObservasi
            kid={kunjunganId}
            rows={d.observasi}
            writable={writable}
            onUbah={(o) => {
              setObsUbah(o);
              setObsOpen(true);
            }}
          />
        </TabPanel>
        <TabPanel value="cairan">
          <div className="grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader
                icon={<Syringe />}
                title="Infus kontinu & titrasi"
                description="Volume dihitung otomatis dari laju × waktu dan masuk ke balans."
                actions={
                  writable && (
                    <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setInfusOpen(true)}>
                      Mulai infus
                    </Button>
                  )
                }
              />
              <InfusPanel kid={kunjunganId} infus={d.infus} writable={writable} />
            </Card>
            <Card>
              <CardHeader
                icon={<Droplets />}
                title="Cairan masuk / keluar"
                description="Oral, enteral, kolf, transfusi, urin, drain, NGT, dll."
                actions={
                  writable && (
                    <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setCairanOpen(true)}>
                      Catat cairan
                    </Button>
                  )
                }
              />
              <CairanList kid={kunjunganId} cairan={[...d.cairan].reverse()} writable={writable} />
            </Card>
          </div>
        </TabPanel>
        <TabPanel value="skor">
          <SkorPanel kid={kunjunganId} writable={writable} />
        </TabPanel>
        <TabPanel value="tren">
          <TrenPanel kid={kunjunganId} />
        </TabPanel>
      </Tabs>

      <ObservasiDialog kid={kunjunganId} open={obsOpen} onOpenChange={setObsOpen} ubah={obsUbah} />
      <CairanDialog kid={kunjunganId} open={cairanOpen} onOpenChange={setCairanOpen} />
      <InfusDialog kid={kunjunganId} open={infusOpen} onOpenChange={setInfusOpen} bb={p?.berat_badan ?? null} />
    </>
  );
}

function DaftarObservasi({ kid, rows, writable, onUbah }: { kid: number; rows: Observasi[]; writable: boolean; onUbah: (o: Observasi) => void }) {
  const { user } = useAuth();
  const confirm = useConfirm();
  const hapus = useIcuMutation(kid, (v: { id: number; alasan: string }) => api.delete(`/icu/observasi/${v.id}`, { alasan: v.alasan }));
  if (!rows.length) return <EmptyState title="Belum ada observasi pada hari flowsheet ini" />;
  const th = "px-2 py-1.5 font-semibold";
  return (
    <Card padded={false}>
      <div className="scrollbar-thin overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-surface-2 text-left text-xs text-muted">
            <tr>
              <th className={th}>Waktu</th>
              <th className={th}>TD / MAP</th>
              <th className={th}>Nadi</th>
              <th className={th}>RR</th>
              <th className={th}>Suhu</th>
              <th className={th}>SpO₂</th>
              <th className={th}>NEWS2</th>
              <th className={th}>GCS / RASS</th>
              <th className={th}>Napas</th>
              <th className={th}>Catatan</th>
              <th className={th}>Petugas</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {[...rows].reverse().map((o) => (
              <tr key={o.id} className="border-t border-border align-top">
                <td className="tabular px-2 py-1.5 font-semibold">{jam(o.waktu)}</td>
                <td className="tabular px-2 py-1.5 whitespace-nowrap">
                  {o.sistolik ? `${o.sistolik}/${o.diastolik ?? "-"}` : "-"}
                  {o.map !== null && <span className={cn("ml-1 text-xs", o.map < 65 ? "font-semibold text-danger" : "text-muted")}>MAP {o.map}{o.map_sumber === "INVASIF" ? "ᵃ" : ""}</span>}
                </td>
                <td className="tabular px-2 py-1.5">{o.nadi ?? "-"}</td>
                <td className="tabular px-2 py-1.5">{o.respirasi ?? "-"}</td>
                <td className="tabular px-2 py-1.5">{fmt(o.suhu, 1) || "-"}</td>
                <td className={cn("tabular px-2 py-1.5", o.spo2 !== null && o.spo2 < 92 && "font-semibold text-danger")}>{o.spo2 ?? "-"}</td>
                <td className="px-2 py-1.5">
                  <Badge tone={newsTone(o.skor_ews)}>{o.skor_ews ?? "-"}</Badge>
                </td>
                <td className="tabular px-2 py-1.5 whitespace-nowrap">
                  {o.gcs_total ?? "-"} / {o.rass === null ? "-" : o.rass > 0 ? `+${o.rass}` : o.rass}
                </td>
                <td className="px-2 py-1.5 whitespace-nowrap">
                  {o.dukungan_napas ? (LABEL_DUKUNGAN[o.dukungan_napas] ?? o.dukungan_napas).split(" (")[0] : "-"}
                  {o.fio2 ? <span className="ml-1 text-xs text-muted">FiO₂ {o.fio2}%</span> : null}
                  {o.vent_mode ? <span className="ml-1 text-xs text-muted">{o.vent_mode} PEEP {fmt(o.peep, 1)}</span> : null}
                </td>
                <td className="max-w-56 px-2 py-1.5 text-muted">{o.catatan ?? ""}</td>
                <td className="px-2 py-1.5 text-muted whitespace-nowrap">{o.petugas_nama ?? "-"}</td>
                <td className="px-2 py-1.5 text-right whitespace-nowrap">
                  {writable && bolehUbahCatatan(o, user?.id) && (
                    <>
                      <Button size="icon-sm" variant="ghost" aria-label="Ubah observasi" onClick={() => onUbah(o)}>
                        <Pencil />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label="Hapus observasi"
                        onClick={async () => {
                          const r = await confirm({
                            title: `Hapus observasi pukul ${jam(o.waktu)}?`,
                            description: "TTV & NEWS2 terkait di rekam medis ikut ditandai terhapus.",
                            tone: "danger",
                            reason: true,
                            reasonLabel: "Alasan penghapusan",
                          });
                          if (!r || r === true) return;
                          try {
                            await hapus.mutateAsync({ id: o.id, alasan: r.reason });
                            toast.success("Observasi dihapus");
                          } catch (e) {
                            toastGagal(e);
                          }
                        }}
                      >
                        <Trash2 />
                      </Button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t border-border px-3 py-2 text-xs text-muted">Observasi hanya dapat diubah / dihapus oleh penulisnya dalam 24 jam (rekam medis = dokumen hukum).</p>
    </Card>
  );
}
