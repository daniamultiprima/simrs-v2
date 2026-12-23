"use client";

/**
 * SERAH TERIMA DINAS (SBAR) & KETERGANTUNGAN PASIEN — per ruang, tanggal dinas, dan shift.
 *   Tab "Serah terima"   : daftar pasien + status SBAR; panel SBAR per pasien; serahkan/terima massal
 *   Tab "Ketergantungan" : kategori per pasien (Douglas/Orem) + kebutuhan perawat vs jadwal dinas SDM
 * Ruangan/tanggal/shift disimpan di URL; pembaruan seketika lewat socket unit.
 */
import { Suspense, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BedDouble, ClipboardCheck, Printer, Send, Settings2, Users } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam, umur } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useSocketEvent } from "@/hooks/use-socket";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { DataTable } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Field } from "@/components/ui/field";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { KATEGORI, LABEL_PERIODE, STATUS_KEBUTUHAN, STATUS_ST, useDaftarRuang, useKebutuhanShift, useShiftDinas, useUnitRawat, type PasienRuang, type Periode, type ShiftInfo } from "./api";
import { SbarPanel } from "./sbar-panel";
import { TerimaDialog } from "./terima-dialog";
import { KetergantunganDialog } from "./ketergantungan-dialog";

export function SerahTerimaPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Inner />
    </Suspense>
  );
}

function Inner() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const confirm = useConfirm();
  const shiftQ = useShiftDinas();
  const units = useUnitRawat();
  const [s, setS] = useUrlState({ unit: "", tanggal: "", shift: "", tab: "sbar" });
  // Bawaan: shift dinas yang sedang berjalan.
  const tanggal = s.tanggal || shiftQ.data?.saat_ini?.tanggal || shiftQ.data?.hari_ini || "";
  const shiftId = s.shift || String(shiftQ.data?.saat_ini?.shift_id ?? shiftQ.data?.shifts[0]?.shift_id ?? "");
  const shift = shiftQ.data?.shifts.find((x) => String(x.shift_id) === shiftId) ?? null;
  const lihatSt = can("serah_terima.lihat", "serah_terima.tulis", "serah_terima.terima");
  const lihatKt = can("ketergantungan.lihat", "ketergantungan.nilai", "ketergantungan.rekap");
  const tab = (s.tab === "ketergantungan" && lihatKt) || !lihatSt ? "ketergantungan" : "sbar";
  const daftar = useDaftarRuang(s.unit, tanggal, shiftId, lihatSt);
  const unitJenis = daftar.data?.unit.jenis;
  const kebutuhan = useKebutuhanShift(s.unit, tanggal, shiftId, lihatKt && tab === "ketergantungan" && unitJenis !== "IGD");
  const [pilih, setPilih] = useState<PasienRuang | null>(null);
  const [nilai, setNilai] = useState<{ kunjungan_id: number; pasien_nama: string; no_rm: string } | null>(null);
  const [terimaMassal, setTerimaMassal] = useState(false);
  const [aturShift, setAturShift] = useState(false);
  const [sibuk, setSibuk] = useState(false);
  const muat = () => qc.invalidateQueries({ queryKey: ["serah-terima"] });
  useSocketEvent(s.unit ? `unit:${s.unit}` : null, "serah-terima:update", muat);

  const rows = daftar.data?.pasien ?? [];
  const diserahkan = rows.filter((r) => r.status === "DISERAHKAN" && r.serah_terima_id);

  const serahkanSemua = async () => {
    const ok = await confirm({ title: "Serahkan semua pasien?", description: "Pasien yang belum punya catatan dibuatkan SBAR dari draf otomatis, lalu semua draf diserahkan. Periksa dahulu pasien dengan kondisi khusus.", confirmText: "Serahkan semua" });
    if (!ok) return;
    setSibuk(true);
    try {
      const r = await api.post<{ diserahkan: unknown[]; dilewati: { kunjungan_id: number; pesan: string }[] }>("/serah-terima/ruang/serahkan", { unit_id: Number(s.unit), tanggal, shift_id: Number(shiftId) });
      if (r.dilewati.length) toast.warning(`${r.diserahkan.length} diserahkan, ${r.dilewati.length} dilewati`, { description: r.dilewati.map((d) => d.pesan).join("\n"), classNames: { description: "whitespace-pre-line" } });
      else toast.success(`${r.diserahkan.length} serah terima diserahkan`);
      muat();
    } catch (e) {
      toastGagal(e);
    } finally {
      setSibuk(false);
    }
  };

  if (shiftQ.isLoading) return <Spinner />;
  if (shiftQ.error) return <ErrorState message={errorMessage(shiftQ.error)} error={shiftQ.error} onRetry={shiftQ.refetch} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Serah terima dinas"
        description="SBAR otomatis dari rekam medis per pasien per shift, ditandatangani penyerah & penerima, serta klasifikasi ketergantungan pasien."
        actions={
          <div className="flex flex-wrap gap-2">
            {can("ketergantungan.rekap") && (
              <Link href="/serah-terima/kebutuhan-perawat">
                <Button variant="outline" icon={<Users />}>
                  Kebutuhan perawat
                </Button>
              </Link>
            )}
            {can("serah_terima.kelola") && (
              <Button variant="outline" icon={<Settings2 />} onClick={() => setAturShift(true)}>
                Shift dinas
              </Button>
            )}
          </div>
        }
      />
      {!shiftQ.data?.shifts.length && <Alert tone="warning">Pemetaan shift dinas keperawatan belum diatur. Hubungi kepala ruangan/admin untuk mengatur shift pagi, siang, dan malam.</Alert>}
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Select value={s.unit} onChange={(e) => setS({ unit: e.target.value })} className="w-full sm:w-64" placeholder="Pilih ruangan…" options={units.data ?? []} aria-label="Ruangan" />
          <Input type="date" value={tanggal} onChange={(e) => setS({ tanggal: e.target.value })} className="w-full sm:w-44" aria-label="Tanggal dinas" />
          <Select
            value={shiftId}
            onChange={(e) => setS({ shift: e.target.value })}
            className="w-full sm:w-56"
            aria-label="Shift"
            options={(shiftQ.data?.shifts ?? []).map((x) => ({ value: String(x.shift_id), label: `${x.nama} (${x.jam_mulai}–${x.jam_selesai})` }))}
          />
        </div>
        {!s.unit ? (
          <EmptyState title="Pilih ruangan" description="Pilih ruang rawat inap / intensif / IGD untuk menyusun serah terima dinas." icon={<BedDouble />} />
        ) : (
          <Tabs
            value={tab}
            onValueChange={(v) => setS({ tab: v })}
            className="p-4"
            items={[
              { value: "sbar", label: "Serah terima (SBAR)", hidden: !lihatSt },
              { value: "ketergantungan", label: "Ketergantungan & kebutuhan perawat", hidden: !lihatKt },
            ]}
          >
            <TabPanel value="sbar" className="space-y-4 pt-4">
              {daftar.data && (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <StatCard label="Pasien" value={daftar.data.ringkasan.total} tone="primary" />
                  <StatCard label="Belum / draf" value={daftar.data.ringkasan.belum + daftar.data.ringkasan.draf} tone="warning" />
                  <StatCard label="Menunggu penerima" value={daftar.data.ringkasan.diserahkan} tone="info" />
                  <StatCard label="Diterima" value={daftar.data.ringkasan.diterima} tone="success" />
                </div>
              )}
              <div className="flex flex-wrap items-center justify-end gap-2">
                {daftar.data?.shift.berikut && <span className="mr-auto text-sm text-muted">Diserahkan ke shift {daftar.data.shift.berikut.nama} ({daftar.data.shift.berikut.tanggal})</span>}
                <Button variant="outline" icon={<Printer />} disabled={!daftar.data} onClick={() => window.open(`/cetak/serah-terima-ruang/${s.unit}?tanggal=${tanggal}&shift_id=${shiftId}`, "_blank", "noopener")}>
                  Cetak lembar ruang
                </Button>
                {can("serah_terima.tulis") && (
                  <Button variant="outline" icon={<Send />} loading={sibuk} disabled={!daftar.data || !rows.some((r) => r.status === "BELUM" || r.status === "DRAF")} onClick={serahkanSemua}>
                    Serahkan semua
                  </Button>
                )}
                {can("serah_terima.terima") && (
                  <Button variant="success" icon={<ClipboardCheck />} disabled={!diserahkan.length} onClick={() => setTerimaMassal(true)}>
                    Terima {diserahkan.length ? `(${diserahkan.length})` : ""}
                  </Button>
                )}
              </div>
              <DataTable
                loading={daftar.isLoading}
                error={daftar.error ? errorMessage(daftar.error) : null}
                onRetry={daftar.refetch}
                rows={rows}
                rowKey={(r) => r.kunjungan_id}
                onRowClick={setPilih}
                empty={<EmptyState title="Tidak ada pasien di ruangan ini" icon={<BedDouble />} />}
                columns={[
                  { key: "bed", header: "Bed", cell: (r) => <span className="font-semibold">{r.bed_nama ?? (r.jenis === "IGD" ? "IGD" : "-")}</span> },
                  {
                    key: "pasien",
                    header: "Pasien",
                    cell: (r) => (
                      <div>
                        <p className="font-semibold">{r.pasien_nama}</p>
                        <p className="text-xs text-muted">
                          RM {r.no_rm} · {r.jenis_kelamin ?? "-"} · {r.tanggal_lahir ? umur(r.tanggal_lahir) : "-"}
                        </p>
                      </div>
                    ),
                  },
                  { key: "news", header: "NEWS2", hideOnMobile: true, cell: (r) => (r.news2_skor == null ? "-" : <Badge tone={r.news2_skor >= 7 ? "danger" : r.news2_skor >= 5 ? "warning" : "success"}>{r.news2_skor}</Badge>) },
                  { key: "ktg", header: "Ketergantungan", hideOnMobile: true, cell: (r) => (r.ketergantungan ? <Badge tone={KATEGORI[r.ketergantungan].tone}>{KATEGORI[r.ketergantungan].label}</Badge> : <span className="text-xs text-muted">belum dinilai</span>) },
                  {
                    key: "status",
                    header: "Serah terima",
                    cell: (r) => (
                      <div>
                        <Badge tone={STATUS_ST[r.status].tone}>{STATUS_ST[r.status].label}</Badge>
                        {r.diterima_at ? (
                          <p className="text-xs text-muted">
                            {r.penyerah_nama} → {r.penerima_nama}, {tanggalJam(r.diterima_at)}
                          </p>
                        ) : r.diserahkan_at ? (
                          <p className="text-xs text-muted">oleh {r.penyerah_nama}, {tanggalJam(r.diserahkan_at)}</p>
                        ) : null}
                      </div>
                    ),
                  },
                ]}
              />
            </TabPanel>
            <TabPanel value="ketergantungan" className="space-y-4 pt-4">
              {unitJenis === "IGD" || (kebutuhan.error && /ruang rawat/i.test(errorMessage(kebutuhan.error))) ? (
                <Alert tone="info">Klasifikasi ketergantungan & kebutuhan perawat Douglas hanya untuk ruang rawat inap / intensif.</Alert>
              ) : kebutuhan.isLoading ? (
                <Spinner />
              ) : kebutuhan.error ? (
                <ErrorState message={errorMessage(kebutuhan.error)} error={kebutuhan.error} onRetry={kebutuhan.refetch} />
              ) : kebutuhan.data ? (
                <>
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <StatCard label="Pasien di ruang" value={kebutuhan.data.jumlah_pasien} hint={`Minimal ${kebutuhan.data.MINIMAL} · parsial ${kebutuhan.data.PARSIAL} · total ${kebutuhan.data.TOTAL}`} tone="primary" />
                    <StatCard label={`Kebutuhan perawat (${LABEL_PERIODE[kebutuhan.data.periode as Periode].toLowerCase()})`} value={kebutuhan.data.kebutuhan} hint={`Σ koefisien Douglas ${kebutuhan.data.jam_perawat.toLocaleString("id-ID")}`} tone="accent" />
                    <StatCard label="Perawat terjadwal" value={kebutuhan.data.terjadwal} hint={kebutuhan.data.perawat.join(", ") || "Belum ada jadwal dinas"} tone="info" />
                    <StatCard label="Selisih" value={`${kebutuhan.data.selisih > 0 ? "+" : ""}${kebutuhan.data.selisih}`} hint={STATUS_KEBUTUHAN[kebutuhan.data.status].label} tone={kebutuhan.data.status === "KURANG" ? "danger" : kebutuhan.data.status === "BELUM_LENGKAP" ? "warning" : "success"} />
                  </div>
                  {kebutuhan.data.belum_dinilai > 0 && <Alert tone="warning">{kebutuhan.data.belum_dinilai} pasien belum dinilai pada shift ini (atau 24 jam terakhir) sehingga kebutuhan perawat belum lengkap.</Alert>}
                  <DataTable
                    rows={kebutuhan.data.pasien}
                    rowKey={(r) => r.kunjungan_id}
                    empty={<EmptyState title="Tidak ada pasien pada shift ini" icon={<BedDouble />} />}
                    columns={[
                      { key: "bed", header: "Bed", cell: (r) => r.bed_nama ?? "-" },
                      { key: "pasien", header: "Pasien", cell: (r) => `${r.pasien_nama} (RM ${r.no_rm})` },
                      {
                        key: "kategori",
                        header: "Kategori",
                        cell: (r) =>
                          r.kategori ? (
                            <span className="flex flex-wrap items-center gap-1">
                              <Badge tone={KATEGORI[r.kategori].tone}>{KATEGORI[r.kategori].label}</Badge>
                              {r.sumber === "DIBAWA" && <span className="text-xs text-muted">(penilaian shift sebelumnya)</span>}
                            </span>
                          ) : (
                            <Badge tone="warning">Belum dinilai</Badge>
                          ),
                      },
                      {
                        key: "aksi",
                        header: "",
                        align: "right",
                        cell: (r) =>
                          can("ketergantungan.nilai") ? (
                            <Button size="xs" variant={r.sumber === "SHIFT_INI" ? "ghost" : "secondary"} onClick={() => setNilai(r)}>
                              {r.sumber === "SHIFT_INI" ? "Ubah" : "Nilai"}
                            </Button>
                          ) : null,
                      },
                    ]}
                  />
                </>
              ) : null}
            </TabPanel>
          </Tabs>
        )}
      </Card>

      <Drawer open={Boolean(pilih)} onOpenChange={(o) => !o && setPilih(null)} title={pilih ? `SBAR — ${pilih.pasien_nama}` : "SBAR"} description={pilih ? `RM ${pilih.no_rm} · ${pilih.bed_nama ?? pilih.jenis}` : undefined} width="max-w-3xl">
        {pilih && <SbarPanel kunjunganId={pilih.kunjungan_id} tanggal={tanggal} shiftId={shiftId} onBerubah={muat} />}
      </Drawer>
      <KetergantunganDialog open={Boolean(nilai)} onOpenChange={(o) => !o && setNilai(null)} pasien={nilai} tanggal={tanggal} shift={shift} onSelesai={muat} />
      <TerimaDialog
        open={terimaMassal}
        onOpenChange={setTerimaMassal}
        target={s.unit ? { unit_id: Number(s.unit), tanggal, shift_id: Number(shiftId), ids: diserahkan.map((r) => r.serah_terima_id as number) } : null}
        judul={`Terima ${diserahkan.length} serah terima`}
        onSelesai={muat}
      />
      {shiftQ.data && <AturShift key={JSON.stringify(shiftQ.data.shifts)} open={aturShift} onOpenChange={setAturShift} data={shiftQ.data} onSelesai={() => qc.invalidateQueries({ queryKey: ["serah-terima"] })} />}
    </div>
  );
}

function AturShift({ open, onOpenChange, data, onSelesai }: { open: boolean; onOpenChange: (o: boolean) => void; data: ShiftInfo; onSelesai: () => void }) {
  const awal = (p: Periode) => String(data.shifts.find((x) => x.periode === p)?.shift_id ?? "");
  const [f, setF] = useState<Record<Periode, string>>({ PAGI: awal("PAGI"), SIANG: awal("SIANG"), MALAM: awal("MALAM") });
  const [err, setErr] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const simpan = async () => {
    const items = (Object.entries(f) as [Periode, string][]).filter(([, v]) => v).map(([periode, v]) => ({ periode, shift_id: Number(v) }));
    if (!items.length) return setErr({ items: "Pilih minimal satu shift" });
    if (new Set(items.map((i) => i.shift_id)).size !== items.length) return setErr({ items: "Satu shift hanya boleh untuk satu periode" });
    setLoading(true);
    try {
      await api.put("/serah-terima/shift", { items });
      toast.success("Pemetaan shift dinas tersimpan");
      onOpenChange(false);
      onSelesai();
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    } finally {
      setLoading(false);
    }
  };
  const opsi = data.master.map((m) => ({ value: String(m.id), label: `${m.kode} — ${m.nama} (${m.jam_mulai}–${m.jam_selesai})` }));
  return (
    <Modal
      onSubmit={simpan}
      open={open}
      onOpenChange={onOpenChange}
      title="Shift dinas keperawatan"
      description="Petakan master shift SDM ke periode koefisien Douglas. Serah terima & penilaian ketergantungan dilakukan per shift ini."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={loading}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {(["PAGI", "SIANG", "MALAM"] as Periode[]).map((p) => (
          <Field key={p} label={`Periode ${LABEL_PERIODE[p].toLowerCase()}`}>
            <Select value={f[p]} onChange={(e) => setF({ ...f, [p]: e.target.value })} placeholder="— Tidak dipakai —" options={opsi} />
          </Field>
        ))}
        {err.items && <p className="text-sm text-danger">{err.items}</p>}
      </div>
    </Modal>
  );
}
