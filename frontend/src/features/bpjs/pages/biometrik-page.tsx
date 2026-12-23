"use client";

/**
 * KEPATUHAN BIOMETRIK SEP (P1-12) — /bpjs/biometrik
 *
 * BPJS mewajibkan validasi biometrik peserta (sidik jari / FRISTA) sebelum SEP diterbitkan
 * (rawat inap peserta ≥ 17 tahun; rawat jalan bertahap per poli). Halaman ini:
 *  - menampilkan & mengatur aturan gerbang RS (mode Nonaktif / Peringatan / Blokir, cakupan RI/RJ/poli/umur)
 *  - laporan kepatuhan: ringkas, per hari, per loket (petugas/unit), per alasan pengecualian
 *  - rincian setiap penerbitan SEP yang melewati gerbang (No. kartu disamarkan server)
 *  - cek cepat: apakah SEP peserta tertentu wajib biometrik & status validasinya hari itu
 * Gerbang sendiri dijalankan server saat POST /bpjs/sep (form SEP mengisi alasan pengecualian).
 */
import { useState } from "react";
import { toast } from "sonner";
import { Ban, Fingerprint, Search, Settings2, ShieldAlert, ShieldCheck, Sigma, TriangleAlert } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggalJam, tanggalSingkat } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { BpjsErrorState, BpjsShell } from "../components";
import { cekNoBpjs } from "@/lib/standar";
import {
  KEPUTUSAN_BIOMETRIK,
  MODE_BIOMETRIK,
  STATUS_BIOMETRIK,
  hariIni,
  useCekBiometrik,
  useDaftarBiometrik,
  useLaporanBiometrik,
  usePengaturanBiometrik,
  useSimpanPengaturanBiometrik,
  type AgregatBiometrik,
  type CekBiometrikParams,
  type LaporanBiometrik,
  type LogBiometrik,
  type ModeBiometrik,
  type PengaturanBiometrik,
} from "../api";

const awalBulanIni = () => `${hariIni().slice(0, 8)}01`;
const TGL = /^\d{4}-\d{2}-\d{2}$/;

/** Persentase kepatuhan = (tervalidasi + pengecualian beralasan) ÷ SEP wajib biometrik. */
function Kepatuhan({ nilai }: { nilai: number | null }) {
  if (nilai == null) return <span className="text-subtle">-</span>;
  const tone = nilai >= 95 ? "success" : nilai >= 80 ? "warning" : "danger";
  return <Badge tone={tone}>{angka(nilai, 1)}%</Badge>;
}

const kolomAgregat = <T extends AgregatBiometrik>(): Column<T>[] => [
  { key: "total", header: "SEP", cell: (r) => angka(r.total), align: "right", className: "tabular" },
  { key: "wajib", header: "Wajib", cell: (r) => angka(r.wajib), align: "right", className: "tabular" },
  { key: "valid", header: "Valid", cell: (r) => angka(r.valid), align: "right", className: "tabular text-success" },
  { key: "pengecualian", header: "Pengecualian", cell: (r) => angka(r.pengecualian), align: "right", className: "tabular", hideOnMobile: true },
  { key: "peringatan", header: "Tanpa validasi", cell: (r) => (r.peringatan ? <span className="font-semibold text-warning">{angka(r.peringatan)}</span> : "0"), align: "right", className: "tabular" },
  { key: "diblokir", header: "Diblokir", cell: (r) => angka(r.diblokir), align: "right", className: "tabular", hideOnMobile: true },
  { key: "kepatuhan", header: "Kepatuhan", cell: (r) => <Kepatuhan nilai={r.kepatuhan} />, align: "right" },
];

export function BiometrikPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ dari: awalBulanIni(), sampai: hariIni(), keputusan: "", page: "1" });
  const [atur, setAtur] = useState(false);
  const periodeValid = TGL.test(s.dari) && TGL.test(s.sampai) && s.dari <= s.sampai;
  const periode = { dari: s.dari, sampai: s.sampai };
  const pengaturan = usePengaturanBiometrik();
  const laporan = useLaporanBiometrik(periode, { enabled: periodeValid });
  const daftar = useDaftarBiometrik({ ...periode, keputusan: s.keputusan || undefined, page: Number(s.page) || 1 }, { enabled: periodeValid });
  const r = laporan.data?.ringkas;

  return (
    <BpjsShell
      title="Kepatuhan Biometrik SEP"
      description="Validasi sidik jari / FRISTA sebelum SEP terbit: aturan gerbang RS, pengecualian beralasan, dan kepatuhan per hari & per loket."
      actions={
        can("bpjs.mapping") && (
          <Button icon={<Settings2 />} variant="outline" onClick={() => setAtur(true)} disabled={!pengaturan.data}>
            Atur gerbang
          </Button>
        )
      }
    >
      <div className="space-y-6">
        <AturanRingkas data={pengaturan.data} error={pengaturan.error} />

        <Card className="flex flex-wrap items-end gap-3">
          <Field label="Dari">
            <Input type="date" value={s.dari} max={s.sampai || undefined} onChange={(e) => setS({ dari: e.target.value, page: "1" })} className="w-44" />
          </Field>
          <Field label="Sampai">
            <Input type="date" value={s.sampai} min={s.dari || undefined} max={hariIni()} onChange={(e) => setS({ sampai: e.target.value, page: "1" })} className="w-44" />
          </Field>
          <p className="pb-2 text-xs text-subtle">Kepatuhan = (tervalidasi + pengecualian beralasan) ÷ SEP yang wajib biometrik.</p>
        </Card>

        {!periodeValid ? (
          <Alert tone="warning">Periode tidak valid — tanggal awal harus sebelum atau sama dengan tanggal akhir.</Alert>
        ) : laporan.error ? (
          <BpjsErrorState error={laporan.error} />
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <StatCard label="SEP tercatat" value={r ? angka(r.total) : "…"} hint={r ? `${angka(r.wajib)} wajib biometrik` : undefined} icon={<Sigma />} />
              <StatCard label="Kepatuhan" value={r ? (r.kepatuhan == null ? "-" : `${angka(r.kepatuhan, 1)}%`) : "…"} icon={<ShieldCheck />} tone={r?.kepatuhan == null ? "info" : r.kepatuhan >= 95 ? "success" : r.kepatuhan >= 80 ? "warning" : "danger"} />
              <StatCard label="Tervalidasi" value={r ? angka(r.valid) : "…"} hint={r ? `${angka(r.pengecualian)} pengecualian beralasan` : undefined} icon={<Fingerprint />} tone="success" />
              <StatCard label="Terbit tanpa validasi" value={r ? angka(r.peringatan) : "…"} hint="Mode peringatan" icon={<TriangleAlert />} tone={r?.peringatan ? "warning" : "primary"} />
              <StatCard label="Diblokir" value={r ? angka(r.diblokir) : "…"} hint="Upaya SEP ditolak gerbang" icon={<Ban />} tone={r?.diblokir ? "danger" : "primary"} />
            </div>

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
              <Card padded={false} className="min-w-0">
                <div className="p-5 pb-0">
                  <CardHeader title="Per hari" description={`${tanggalSingkat(s.dari)} – ${tanggalSingkat(s.sampai)}`} />
                </div>
                <DataTable<LaporanBiometrik["per_hari"][number]>
                  rows={laporan.data?.per_hari}
                  loading={laporan.isLoading}
                  rowKey={(x) => x.tanggal}
                  empty={<EmptyState title="Belum ada SEP pada periode ini" />}
                  columns={[{ key: "tanggal", header: "Tanggal", cell: (x) => tanggalSingkat(x.tanggal), className: "whitespace-nowrap" }, ...kolomAgregat<LaporanBiometrik["per_hari"][number]>()]}
                />
              </Card>
              <Card padded={false} className="min-w-0">
                <div className="p-5 pb-0">
                  <CardHeader title="Per loket" description="Petugas penerbit SEP & unit pelayanan kunjungan" />
                </div>
                <DataTable<LaporanBiometrik["per_loket"][number]>
                  rows={laporan.data?.per_loket}
                  loading={laporan.isLoading}
                  rowKey={(x) => `${x.pengguna_id ?? "-"}|${x.unit ?? "-"}`}
                  empty={<EmptyState title="Belum ada SEP pada periode ini" />}
                  columns={[
                    { key: "petugas", header: "Petugas / unit", cell: (x) => <div><p className="font-semibold">{x.petugas ?? "-"}</p><p className="text-xs text-muted">{x.unit ?? "Tanpa kunjungan"}</p></div> },
                    ...kolomAgregat<LaporanBiometrik["per_loket"][number]>(),
                  ]}
                />
              </Card>
            </div>

            <Card>
              <CardHeader title="Alasan pengecualian" description="Alasan yang didokumentasikan petugas saat SEP terbit tanpa validasi biometrik" />
              {laporan.data && !laporan.data.per_alasan.length ? (
                <p className="text-sm text-muted">Tidak ada pengecualian pada periode ini.</p>
              ) : (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {laporan.data?.per_alasan.map((a) => (
                    <li key={a.alasan_kode} className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2 text-sm">
                      <span className="min-w-0">{a.label}</span>
                      <span className="tabular shrink-0 font-bold">{angka(a.n)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card padded={false}>
              <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border p-4">
                <CardHeader className="mb-0" title="Rincian penerbitan SEP" description="Setiap upaya SEP yang melewati gerbang (bukti kepatuhan, tidak dapat dihapus)" />
                <Select
                  aria-label="Filter keputusan"
                  className="w-48"
                  value={s.keputusan}
                  onChange={(e) => setS({ keputusan: e.target.value, page: "1" })}
                  options={[{ value: "", label: "Semua keputusan" }, ...Object.entries(KEPUTUSAN_BIOMETRIK).map(([value, v]) => ({ value, label: v.label }))]}
                />
              </div>
              <DataTable<LogBiometrik>
                rows={daftar.data?.data}
                loading={daftar.isLoading}
                error={daftar.error ? errorMessage(daftar.error) : null}
                onRetry={() => daftar.refetch()}
                rowKey={(x) => x.id}
                empty={<EmptyState title="Tidak ada data" description="Belum ada penerbitan SEP yang cocok dengan filter." />}
                columns={[
                  { key: "waktu", header: "Waktu", cell: (x) => tanggalJam(x.created_at), className: "whitespace-nowrap" },
                  { key: "pasien", header: "Pasien", cell: (x) => <div><p className="font-semibold">{x.pasien_nama ?? "-"}</p><p className="tabular text-xs text-muted">{x.no_rm ?? "-"} · {x.no_kartu}</p></div> },
                  { key: "sep", header: "SEP", cell: (x) => <div><p className="tabular text-xs font-semibold">{x.no_sep ?? "—"}</p><p className="text-xs text-muted">{x.jns_pelayanan === "1" ? "Rawat inap" : `Rawat jalan${x.poli_bpjs ? ` · ${x.poli_bpjs}` : ""}`}{x.umur != null ? ` · ${x.umur} th` : ""}</p></div> },
                  { key: "status", header: "Biometrik", cell: (x) => <div><p className="text-xs font-semibold">{x.wajib ? STATUS_BIOMETRIK[x.status_biometrik] : "Tidak wajib"}</p>{x.pesan_bpjs && <p className="line-clamp-2 text-xs text-muted" title={x.pesan_bpjs}>{x.pesan_bpjs}</p>}</div>, hideOnMobile: true },
                  {
                    key: "keputusan",
                    header: "Keputusan",
                    cell: (x) => (
                      <div>
                        <Badge tone={KEPUTUSAN_BIOMETRIK[x.keputusan].tone} dot>{KEPUTUSAN_BIOMETRIK[x.keputusan].label}</Badge>
                        {x.alasan_label && <p className="mt-1 text-xs text-muted">{x.alasan_label}{x.alasan_teks ? ` — ${x.alasan_teks}` : ""}</p>}
                      </div>
                    ),
                  },
                  { key: "petugas", header: "Petugas", cell: (x) => <div><p className="text-xs">{x.petugas ?? "-"}</p><p className="text-xs text-muted">{x.unit ?? ""} · mode {MODE_BIOMETRIK[x.mode]?.label ?? x.mode}</p></div>, hideOnMobile: true },
                ]}
              />
              <Pagination meta={daftar.data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border" />
            </Card>
          </>
        )}

        {can("bpjs.sep", "pendaftaran.ubah") && <CekBiometrikCard />}
      </div>

      {pengaturan.data && <PengaturanModal key={JSON.stringify(pengaturan.data)} open={atur} onOpenChange={setAtur} awal={pengaturan.data} />}
    </BpjsShell>
  );
}

/** Ringkasan aturan gerbang yang berlaku saat ini. */
function AturanRingkas({ data, error }: { data?: PengaturanBiometrik; error: unknown }) {
  if (error) return <BpjsErrorState error={error} />;
  if (!data) return null;
  const tone = data.mode === "BLOKIR" ? "danger" : data.mode === "PERINGATAN" ? "warning" : "info";
  const cakupan = [
    data.wajib_ri ? "rawat inap" : null,
    data.wajib_rj ? (data.poli_rj.length ? `rawat jalan poli ${data.poli_rj.join(", ")}` : "semua rawat jalan") : null,
  ].filter(Boolean);
  return (
    <Alert tone={tone} title={<span className="inline-flex items-center gap-1.5"><ShieldAlert className="size-4" /> Gerbang biometrik: {MODE_BIOMETRIK[data.mode].label}</span>}>
      <p>{MODE_BIOMETRIK[data.mode].keterangan}</p>
      {data.mode !== "NONAKTIF" && (
        <p className="mt-1">
          Wajib untuk {cakupan.length ? cakupan.join(" & ") : "— (tidak ada cakupan)"}; peserta ≥ {data.umur_min} tahun{data.wajib_rj && data.kecuali_igd ? "; IGD dikecualikan" : ""}.
        </p>
      )}
    </Alert>
  );
}

/** Ubah aturan gerbang (izin bpjs.mapping — server: PUT /sep-biometrik/pengaturan). */
function PengaturanModal({ open, onOpenChange, awal }: { open: boolean; onOpenChange: (o: boolean) => void; awal: PengaturanBiometrik }) {
  const simpan = useSimpanPengaturanBiometrik();
  const [f, setF] = useState<PengaturanBiometrik>({ mode: awal.mode, wajib_ri: awal.wajib_ri, wajib_rj: awal.wajib_rj, poli_rj: awal.poli_rj, umur_min: awal.umur_min, kecuali_igd: awal.kecuali_igd });
  const [poliTeks, setPoliTeks] = useState(awal.poli_rj.join(", "));
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (p: Partial<PengaturanBiometrik>) => setF((x) => ({ ...x, ...p }));

  const submit = async () => {
    setErr({});
    const poli = poliTeks.split(/[\s,;]+/).map((x) => x.trim().toUpperCase()).filter(Boolean);
    try {
      await simpan.mutateAsync({ ...f, poli_rj: [...new Set(poli)] });
      toast.success("Aturan gerbang biometrik disimpan");
      onOpenChange(false);
    } catch (e) {
      toastGagal(e, { setFields: setErr, label: { poli_rj: "Poli rawat jalan", umur_min: "Umur minimum" } });
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title="Aturan gerbang biometrik SEP"
      description="Berlaku untuk setiap penerbitan SEP dari SIMRS. Perubahan tercatat di jejak audit."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button loading={simpan.isPending} onClick={submit}>Simpan</Button>
        </>
      }
    >
      <div className="space-y-5">
        <Field label="Mode" error={err.mode}>
          <div className="grid gap-2 sm:grid-cols-3" role="radiogroup">
            {(Object.keys(MODE_BIOMETRIK) as ModeBiometrik[]).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={f.mode === m}
                onClick={() => set({ mode: m })}
                className={cn("rounded-xl border p-3 text-left transition-colors", f.mode === m ? "border-primary-600 bg-primary-soft" : "border-border hover:bg-surface-2")}
              >
                <p className="text-sm font-bold">{MODE_BIOMETRIK[m].label}</p>
                <p className="mt-0.5 text-xs text-muted">{MODE_BIOMETRIK[m].keterangan}</p>
              </button>
            ))}
          </div>
        </Field>
        <FormGrid cols={2}>
          <div className="space-y-3">
            <Switch checked={f.wajib_ri} onChange={(v) => set({ wajib_ri: v })} label="Wajib untuk rawat inap" />
            <Switch checked={f.wajib_rj} onChange={(v) => set({ wajib_rj: v })} label="Wajib untuk rawat jalan" />
            <Switch checked={f.kecuali_igd} onChange={(v) => set({ kecuali_igd: v })} disabled={!f.wajib_rj} label="Kecualikan IGD (rawat jalan)" />
          </div>
          <div className="space-y-4">
            <Field label="Umur minimum peserta (tahun)" error={err.umur_min} hint="BPJS: rawat inap peserta ≥ 17 tahun yang sadar.">
              <Input type="number" min={0} max={100} value={String(f.umur_min)} onChange={(e) => set({ umur_min: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} className="w-28" />
            </Field>
            <Field label="Kode poli BPJS rawat jalan" error={err.poli_rj ?? Object.entries(err).find(([k]) => k.startsWith("poli_rj."))?.[1]} hint="Pisahkan dengan koma, mis. INT, JAN, MAT. Kosong = semua poli rawat jalan.">
              <Input value={poliTeks} disabled={!f.wajib_rj} onChange={(e) => setPoliTeks(e.target.value.toUpperCase())} placeholder="INT, JAN" />
            </Field>
          </div>
        </FormGrid>
      </div>
    </Modal>
  );
}

/** Cek cepat: apakah SEP peserta ini wajib biometrik & status validasinya (tidak dicatat). */
function CekBiometrikCard() {
  const [f, setF] = useState({ noka: "", tgl: hariIni(), jns: "2" as "1" | "2", poli: "" });
  const [cek, setCek] = useState<CekBiometrikParams | null>(null);
  const q = useCekBiometrik(cek);
  const valid = /^\d{13}$/.test(f.noka) && TGL.test(f.tgl);
  const d = q.data;
  return (
    <Card>
      <CardHeader icon={<Fingerprint />} title="Cek gerbang biometrik peserta" description="Pratinjau keputusan gerbang sebelum SEP diterbitkan — status validasi diambil dari VClaim, tidak dicatat di laporan." />
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          const p: CekBiometrikParams = { noka: f.noka, tgl: f.tgl, jns: f.jns, poli: f.jns === "2" && f.poli ? f.poli : undefined };
          // Parameter sama (mis. pasien baru selesai validasi di FRISTA) → ambil ulang status dari VClaim.
          if (JSON.stringify(p) === JSON.stringify(cek)) void q.refetch();
          else setCek(p);
        }}
      >
        <Field label="No. kartu" hint="13 digit" error={f.noka.length > 13 ? (cekNoBpjs(f.noka) ?? undefined) : undefined}>
          <Input inputMode="numeric" autoComplete="off" value={f.noka} onChange={(e) => setF((x) => ({ ...x, noka: e.target.value.replace(/\D/g, "").slice(0, 16) }))} className="w-48" />
        </Field>
        <Field label="Tanggal pelayanan">
          <Input type="date" value={f.tgl} onChange={(e) => setF((x) => ({ ...x, tgl: e.target.value }))} className="w-44" />
        </Field>
        <Field label="Jenis">
          <Select value={f.jns} onChange={(e) => setF((x) => ({ ...x, jns: e.target.value as "1" | "2" }))} className="w-40" options={[{ value: "2", label: "Rawat jalan" }, { value: "1", label: "Rawat inap" }]} />
        </Field>
        {f.jns === "2" && (
          <Field label="Kode poli BPJS">
            <Input value={f.poli} onChange={(e) => setF((x) => ({ ...x, poli: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10) }))} className="w-28" placeholder="INT" />
          </Field>
        )}
        <Button type="submit" icon={<Search />} disabled={!valid} loading={q.isFetching}>Cek</Button>
      </form>
      {q.error ? (
        <div className="mt-4"><BpjsErrorState error={q.error} /></div>
      ) : d ? (
        <div className="mt-4">
          <HasilCek d={d} />
        </div>
      ) : null}
    </Card>
  );
}

function HasilCek({ d }: { d: NonNullable<ReturnType<typeof useCekBiometrik>["data"]> }) {
  const k = KEPUTUSAN_BIOMETRIK[d.keputusan_tanpa_alasan];
  if (!d.wajib) {
    return (
      <Alert tone="info" title="Tidak wajib biometrik">
        Menurut aturan RS (mode {MODE_BIOMETRIK[d.mode].label}{d.umur != null ? `, umur ${d.umur} th` : ""}), SEP ini tidak memerlukan validasi biometrik.
      </Alert>
    );
  }
  return (
    <Alert tone={d.status === "VALID" ? "success" : d.keputusan_tanpa_alasan === "DIBLOKIR" ? "danger" : "warning"} title={`${STATUS_BIOMETRIK[d.status]} — keputusan gerbang: ${k.label}`}>
      {d.pesan && <p>{d.pesan}</p>}
      <p className="mt-1">
        {d.status === "VALID"
          ? "SEP dapat diterbitkan."
          : d.keputusan_tanpa_alasan === "DIBLOKIR"
            ? "SEP akan ditolak. Arahkan pasien ke alat FRISTA / sidik jari, atau isi alasan pengecualian di form SEP."
            : "SEP tetap dapat terbit, tetapi tercatat tanpa validasi biometrik di laporan kepatuhan."}
      </p>
    </Alert>
  );
}
