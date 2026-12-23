"use client";

/**
 * PANEL USG — ruang kerja RME (tab "USG"), kartu USG di panel Kehamilan & ANC, dan riwayat USG pasien.
 *   <UsgPanel kunjunganId writable />                 laporan USG kunjungan + grafik pertumbuhan kehamilan aktif
 *   <UsgKehamilanCard kunjunganId kehamilan writable />  USG obstetri satu kehamilan (dipakai AncPanel)
 *   <RiwayatUsgPasien pasienId />                       semua USG pasien (detail pasien)
 */
import { useState } from "react";
import { Baby, LineChart, Plus, ScanLine } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { tanggal, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Drawer } from "@/components/ui/modal";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { teksUk, useUsgGrafik, useUsgKunjungan, useUsgPasien, type JenisUsg, type KehamilanRingkas, type UsgPemeriksaan } from "./api";
import { BadgeStatusUsg, DaftarTemuan, UsgDetailView, judulUsg } from "./usg-hasil";
import { UsgForm } from "./usg-form";
import { GrafikJanin, TabelPertumbuhan } from "./grafik-janin";

/** Daftar kartu laporan USG (klik → laci detail). */
export function DaftarUsg({ rows, onBuka }: { rows: UsgPemeriksaan[]; onBuka: (u: UsgPemeriksaan) => void }) {
  if (!rows.length) return null;
  return (
    <ul className="space-y-2">
      {rows.map((u) => (
        <li key={u.id}>
          <button type="button" onClick={() => onBuka(u)} className="w-full rounded-xl border border-border p-3 text-left transition-colors hover:bg-surface-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{judulUsg(u)}</span>
              <BadgeStatusUsg u={u} />
              {u.no_order && <Badge tone="info">Radiologi {u.no_order}</Badge>}
              <span className="ml-auto text-xs text-muted">{tanggalJam(u.waktu)} · {u.dokter_nama ?? u.pemeriksa_nama ?? "-"}</span>
            </div>
            {u.kesimpulan && <p className="mt-1 line-clamp-2 text-sm text-muted">{u.kesimpulan}</p>}
            {u.hitung.flags.length > 0 && <div className="mt-1.5"><DaftarTemuan items={u.hitung.flags} ringkas /></div>}
          </button>
        </li>
      ))}
    </ul>
  );
}

type FormState = { jenis: JenisUsg; usg: UsgPemeriksaan | null; orderItem?: { order_item_id: number; layanan_nama: string } | null };

/** Laci detail + form ubah (dipakai beberapa panel). */
export function UsgLaci({ id, onClose, kunjunganId, kehamilan, jenisKelamin, bolehTulis = true }: { id: number | null; onClose: () => void; kunjunganId: number; kehamilan?: KehamilanRingkas | null; jenisKelamin?: "L" | "P" | null; bolehTulis?: boolean }) {
  const [ubah, setUbah] = useState<UsgPemeriksaan | null>(null);
  return (
    <>
      <Drawer open={id !== null && !ubah} onOpenChange={(o) => !o && onClose()} width="max-w-4xl" title="Laporan USG">
        {id !== null && <UsgDetailView id={id} bolehTulis={bolehTulis} kunjunganKini={kunjunganId || null} onUbah={(u) => setUbah(u)} onDihapus={onClose} />}
      </Drawer>
      {ubah && <UsgForm kunjunganId={ubah.kunjungan_id ?? kunjunganId} jenisAwal={ubah.jenis} kehamilan={kehamilan} jenisKelamin={jenisKelamin} usg={ubah} onClose={() => setUbah(null)} />}
    </>
  );
}

export function UsgPanel({ kunjunganId, writable }: { kunjunganId: number; writable: boolean }) {
  const { can } = useAuth();
  const q = useUsgKunjungan(kunjunganId);
  const [form, setForm] = useState<FormState | null>(null);
  const [buka, setBuka] = useState<number | null>(null);
  const bolehTulis = writable && can("rme.tulis");
  const keh = q.data?.kehamilan ?? null;
  const grafik = useUsgGrafik(keh?.id);

  if (q.isLoading) return <Card><Spinner /></Card>;
  if (q.error || !q.data) return <Card><ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} /></Card>;
  const d = q.data;
  const perempuan = d.kunjungan.jenis_kelamin === "P";
  const jenisBaru: { jenis: JenisUsg; label: string }[] = [
    ...(perempuan ? [{ jenis: "OBSTETRI" as const, label: "Obstetri" }, { jenis: "GINEKOLOGI" as const, label: "Ginekologi" }] : []),
    { jenis: "ABDOMEN", label: "Abdomen" },
    { jenis: "LAINNYA", label: "Lainnya" },
  ];
  const adaGrafik = Boolean(grafik.data?.titik.some((t) => t.tbj_gram !== null || t.hc_mm !== null));

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          icon={<ScanLine />}
          title="Ultrasonografi (USG)"
          description="Laporan USG terstruktur: biometri & taksiran berat janin otomatis (Hadlock, INTERGROWTH-21st), ginekologi (O-RADS), abdomen; gambar & tanda tangan dokter."
          actions={
            bolehTulis && (
              <div className="flex flex-wrap gap-1">
                {jenisBaru.map((j) => (
                  <Button key={j.jenis} size="sm" variant={j.jenis === "OBSTETRI" ? "primary" : "outline"} icon={<Plus />} onClick={() => setForm({ jenis: j.jenis, usg: null })}>
                    {j.label}
                  </Button>
                ))}
              </div>
            )
          }
        />
        {keh && (
          <p className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <Baby className="size-4 text-subtle" />
            Kehamilan G{keh.gravida}P{keh.partus}A{keh.abortus} · HPL {tanggal(keh.hpl)} {keh.hpl_dasar === "USG" ? <Badge tone="primary">HPL USG</Badge> : <Badge>HPL HPHT</Badge>}
            <span className="text-xs text-muted">USG obstetri otomatis tertaut ke episode kehamilan & ANC kunjungan ini.</span>
          </p>
        )}
        {d.order_usg.length > 0 && (
          <div className="mb-3 rounded-xl border border-info/30 bg-info-soft/40 p-3 text-sm">
            <p className="mb-1 font-semibold">Order USG radiologi kunjungan ini</p>
            <ul className="space-y-1">
              {d.order_usg.map((o) => (
                <li key={o.order_item_id} className="flex flex-wrap items-center gap-2">
                  <span>{o.layanan_nama}</span>
                  <Badge tone="neutral">{o.no_order} · {o.order_status.toLowerCase()}</Badge>
                  {o.usg_id ? <Button size="xs" variant="ghost" onClick={() => setBuka(o.usg_id)}>Lihat laporan</Button> : <span className="text-xs text-muted">laporan diisi di worklist radiologi</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {d.pemeriksaan.length === 0 ? (
          <EmptyState icon={<ScanLine />} title="Belum ada laporan USG" description={bolehTulis ? "Pilih jenis USG di kanan atas untuk membuat laporan." : undefined} />
        ) : (
          <DaftarUsg rows={d.pemeriksaan} onBuka={(u) => setBuka(u.id)} />
        )}
      </Card>
      {keh && adaGrafik && grafik.data && (
        <Card>
          <CardHeader icon={<LineChart />} title="Grafik pertumbuhan janin" description={`Kehamilan ini · ${grafik.data.titik.length} titik pengukuran`} />
          <GrafikJanin data={grafik.data} />
          <div className="mt-3"><TabelPertumbuhan data={grafik.data} /></div>
        </Card>
      )}
      {form && (
        <UsgForm
          kunjunganId={kunjunganId}
          jenisAwal={form.jenis}
          kehamilan={keh}
          jenisKelamin={d.kunjungan.jenis_kelamin}
          usg={form.usg}
          orderItem={form.orderItem}
          onClose={() => setForm(null)}
        />
      )}
      <UsgLaci id={buka} onClose={() => setBuka(null)} kunjunganId={kunjunganId} kehamilan={keh} jenisKelamin={d.kunjungan.jenis_kelamin} bolehTulis={bolehTulis || can("radiologi.proses", "radiologi.validasi")} />
    </div>
  );
}

/**
 * Kartu USG di panel Kehamilan & ANC: USG obstetri kehamilan ini, grafik pertumbuhan, tombol catat USG.
 * `kehamilan` = episode kehamilan (kia-maternal), `pasienId` = pemilik.
 */
export function UsgKehamilanCard({ kunjunganId, pasienId, kehamilan, writable }: { kunjunganId: number; pasienId: number; kehamilan: KehamilanRingkas; writable: boolean }) {
  const { can } = useAuth();
  const riwayat = useUsgPasien(pasienId);
  const grafik = useUsgGrafik(kehamilan.id);
  const [form, setForm] = useState(false);
  const [buka, setBuka] = useState<number | null>(null);
  const [lihatGrafik, setLihatGrafik] = useState(true);
  const bolehTulis = writable && can("rme.tulis");
  const rows = (riwayat.data ?? []).filter((u) => u.kehamilan_id === kehamilan.id);
  const adaGrafik = Boolean(grafik.data?.titik.some((t) => t.tbj_gram !== null || t.hc_mm !== null || t.ac_mm !== null));
  return (
    <section className="space-y-3 rounded-xl border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-bold"><ScanLine className="size-4 text-subtle" /> USG kehamilan ({rows.length})</p>
        <div className="flex flex-wrap gap-1">
          {adaGrafik && <Button size="xs" variant="ghost" icon={<LineChart />} onClick={() => setLihatGrafik((v) => !v)}>{lihatGrafik ? "Sembunyikan grafik" : "Grafik pertumbuhan"}</Button>}
          {bolehTulis && kehamilan.status === "AKTIF" && <Button size="xs" icon={<Plus />} onClick={() => setForm(true)}>Catat USG terstruktur</Button>}
        </div>
      </div>
      {riwayat.isLoading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted">Belum ada laporan USG terstruktur pada kehamilan ini. USG oleh dokter dianjurkan pada K1 (TM1) dan K5 (TM3) — Permenkes 21/2021.</p>
      ) : (
        <DaftarUsg rows={rows} onBuka={(u) => setBuka(u.id)} />
      )}
      {adaGrafik && lihatGrafik && grafik.data && <GrafikJanin data={grafik.data} tinggi={260} />}
      {rows.some((u) => u.hitung.uk_usg_hari !== null && u.hitung.uk_usg_hari !== undefined) && (
        <p className="text-xs text-muted">
          UK USG terakhir: {teksUk(rows[0]?.hitung.uk_usg_hari)} ({tanggal(rows[0]?.waktu)}) · HPL USG {tanggal(rows[0]?.hitung.hpl_usg)}
        </p>
      )}
      {form && <UsgForm kunjunganId={kunjunganId} jenisAwal="OBSTETRI" kehamilan={kehamilan} jenisKelamin="P" onClose={() => setForm(false)} />}
      <UsgLaci id={buka} onClose={() => setBuka(null)} kunjunganId={kunjunganId} kehamilan={kehamilan} jenisKelamin="P" bolehTulis={writable} />
    </section>
  );
}

/** Riwayat USG pasien (halaman detail pasien) + grafik per kehamilan. */
export function RiwayatUsgPasien({ pasienId }: { pasienId: number }) {
  const q = useUsgPasien(pasienId);
  const [buka, setBuka] = useState<UsgPemeriksaan | null>(null);
  const kehIds = [...new Set((q.data ?? []).map((u) => u.kehamilan_id).filter((x): x is number => Boolean(x)))];
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  if (!q.data?.length) return <EmptyState icon={<ScanLine />} title="Belum ada laporan USG" />;
  return (
    <div className="space-y-4">
      {kehIds.slice(0, 1).map((hid) => <GrafikKehamilan key={hid} kehamilanId={hid} />)}
      <DaftarUsg rows={q.data} onBuka={setBuka} />
      <UsgLaci id={buka?.id ?? null} onClose={() => setBuka(null)} kunjunganId={buka?.kunjungan_id ?? 0} bolehTulis={false} />
    </div>
  );
}

function GrafikKehamilan({ kehamilanId }: { kehamilanId: number }) {
  const g = useUsgGrafik(kehamilanId);
  if (!g.data || !g.data.titik.some((t) => t.tbj_gram !== null || t.hc_mm !== null)) return null;
  return (
    <Card>
      <CardHeader icon={<LineChart />} title="Grafik pertumbuhan janin (kehamilan terakhir)" description={`HPL ${tanggal(g.data.kehamilan.hpl)}${g.data.kehamilan.hpl_dasar === "USG" ? " (USG)" : ""}`} />
      <GrafikJanin data={g.data} tinggi={260} />
    </Card>
  );
}
