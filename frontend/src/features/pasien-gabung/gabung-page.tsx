"use client";

/**
 * GABUNG PASIEN GANDA (Master Patient Index).
 *
 *  - Kandidat  : pasangan pasien yang kemungkinan orang yang sama (NIK / No. BPJS / paspor sama,
 *                atau nama mirip + tanggal lahir sama), diurutkan menurut skor.
 *  - Pilih manual: pilih dua pasien sendiri lalu bandingkan.
 *  - Riwayat   : log penggabungan (append-only) beserta snapshot kedua data.
 *
 * Penggabungan dilakukan di dialog BANDINGKAN: pilih data yang dipertahankan, pilih nilai
 * per field, konfirmasi peringatan, isi alasan → satu transaksi di server.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { GitMerge, History, ListChecks, Search, UserX, X } from "lucide-react";
import { ApiError, errorMessage } from "@/lib/api";
import { jenisKelamin, tanggal, tanggalJam } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { PageHeader, Card } from "@/components/ui/card";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { Combobox } from "@/components/ui/combobox";
import { Field } from "@/components/ui/field";
import { Alert, EmptyState } from "@/components/ui/feedback";
import { Modal } from "@/components/ui/modal";
import { useConfirm } from "@/components/ui/confirm";
import {
  useBukanGanda,
  useKandidatGanda,
  useRiwayatGabung,
  useRiwayatGabungDetail,
  type Kandidat,
  type PasienRingkas,
  type RiwayatGabung,
} from "./api";
import { BandingDialog } from "./banding-dialog";

const skorTone = (s: number) => (s >= 90 ? "danger" : s >= 75 ? "warning" : "info");

function PasienSel({ p }: { p: PasienRingkas }) {
  return (
    <div className="min-w-0">
      <Link href={`/pasien/${p.id}`} className="font-semibold text-fg hover:text-primary-700" onClick={(e) => e.stopPropagation()}>
        {p.nama}
      </Link>
      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
        <Badge tone="primary">RM {p.no_rm}</Badge>
        <span>{jenisKelamin(p.jenis_kelamin)}</span>·<span>{tanggal(p.tanggal_lahir)}</span>
        {p.is_rahasia ? <Badge tone="danger">Rahasia</Badge> : null}
      </div>
      <div className="mt-0.5 text-xs text-subtle">
        {p.jumlah_kunjungan} kunjungan{p.nik ? ` · NIK ${p.nik}` : ""}
      </div>
    </div>
  );
}

export function GabungPasienPage() {
  const router = useRouter();
  const [state, setState] = useUrlState({ tab: "kandidat", q: "", page: "1", pasien: "", a: "", b: "" });
  const pasienFilter = state.pasien ? Number(state.pasien) : undefined;
  const kandidat = useKandidatGanda({ pasien_id: pasienFilter, q: state.q || undefined, page: Number(state.page) || 1, limit: 20 });
  const bukan = useBukanGanda();
  const confirm = useConfirm();
  const [manualA, setManualA] = useState<number | null>(null);
  const [manualB, setManualB] = useState<number | null>(null);

  const bandingA = state.a ? Number(state.a) : null;
  const bandingB = state.b ? Number(state.b) : null;
  const saranTetap = useMemo(() => {
    const k = kandidat.data?.data.find((x) => (x.a.id === bandingA && x.b.id === bandingB) || (x.a.id === bandingB && x.b.id === bandingA));
    return k?.saran_tetap_id ?? null;
  }, [kandidat.data, bandingA, bandingB]);

  const bukaBanding = (a: number, b: number) => setState({ a: String(a), b: String(b) });

  const tandaiBukan = async (k: Kandidat) => {
    const ok = await confirm({
      title: "Bukan orang yang sama?",
      description: `${k.a.nama} (RM ${k.a.no_rm}) dan ${k.b.nama} (RM ${k.b.no_rm}) tidak akan ditampilkan lagi sebagai kandidat ganda.`,
      confirmText: "Ya, bukan ganda",
    });
    if (!ok) return;
    try {
      await bukan.mutateAsync({ a: k.a.id, b: k.b.id, alasan: "Diperiksa petugas: bukan orang yang sama" });
      toast.success("Pasangan ditandai bukan data ganda");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const kolomKandidat: Column<Kandidat>[] = [
    { key: "skor", header: "Skor", cell: (k) => <Badge tone={skorTone(k.skor)}>{k.skor}</Badge>, className: "w-16" },
    { key: "a", header: "Pasien A", cell: (k) => <PasienSel p={k.a} /> },
    { key: "b", header: "Pasien B", cell: (k) => <PasienSel p={k.b} /> },
    { key: "alasan", header: "Kemiripan", cell: (k) => <ul className="list-disc pl-4 text-xs text-muted">{k.alasan.map((a) => <li key={a}>{a}</li>)}</ul>, hideOnMobile: true },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (k) => (
        <div className="flex justify-end gap-1.5">
          <Button size="sm" icon={<GitMerge />} onClick={() => bukaBanding(k.a.id, k.b.id)}>
            Bandingkan
          </Button>
          <Button size="sm" variant="ghost" icon={<UserX />} onClick={() => tandaiBukan(k)} disabled={bukan.isPending} title="Tandai bukan data ganda" aria-label="Tandai bukan data ganda">
            {/* `hidden` (bukan `sr-only`): span sr-only ber-position absolute lolos dari wadah gulir tabel → halaman meluber di HP. */}
            <span className="hidden sm:inline">Bukan ganda</span>
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Gabung Pasien Ganda"
        description="Satukan rekam medis pasien yang terdaftar lebih dari sekali (No. RM ganda). Semua kunjungan, resep, tagihan, dokumen & riwayat dipindah ke data yang dipertahankan."
      />

      <Tabs
        value={state.tab}
        onValueChange={(tab) => setState({ tab, page: "1" })}
        items={[
          { value: "kandidat", label: "Kandidat Ganda", icon: <ListChecks /> },
          { value: "manual", label: "Pilih Manual", icon: <Search /> },
          { value: "riwayat", label: "Riwayat Penggabungan", icon: <History /> },
        ]}
      >
        <TabPanel value="kandidat">
          <Card>
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <SearchInput value={state.q} onChange={(q) => setState({ q, page: "1" })} placeholder="Saring nama / No. RM…" className="w-full sm:w-72" />
              {pasienFilter ? (
                <Button size="sm" variant="outline" iconRight={<X />} onClick={() => setState({ pasien: "", page: "1" })}>
                  Hanya kandidat untuk pasien #{pasienFilter}
                </Button>
              ) : null}
              {kandidat.isFetching && !kandidat.isLoading ? <span className="text-xs text-subtle">Memuat…</span> : null}
            </div>
            <DataTable
              columns={kolomKandidat}
              rows={kandidat.data?.data}
              rowKey={(k) => k.kunci}
              loading={kandidat.isLoading}
              error={kandidat.error ? errorMessage(kandidat.error) : null}
              onRetry={() => kandidat.refetch()}
              empty={
                <EmptyState
                  icon={<ListChecks />}
                  title="Tidak ada kandidat pasien ganda"
                  description={pasienFilter ? "Tidak ditemukan pasien lain yang mirip dengan pasien ini." : "Belum ditemukan pasangan pasien dengan identitas / nama + tanggal lahir yang mirip."}
                />
              }
            />
            <Pagination meta={kandidat.data?.meta} onPageChange={(p) => setState({ page: String(p) })} className="mt-4" />
          </Card>
        </TabPanel>

        <TabPanel value="manual">
          <Card>
            <p className="mb-4 text-sm text-muted">Pilih dua pasien yang Anda yakini orang yang sama, lalu bandingkan datanya berdampingan.</p>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Pasien pertama" required>
                <Combobox endpoint="/pasien-gabung/cari" minChars={2} value={manualA} onChange={(v) => setManualA(v)} placeholder="Ketik nama / No. RM / NIK" />
              </Field>
              <Field label="Pasien kedua" required error={manualA && manualA === manualB ? "Pilih pasien yang berbeda" : undefined}>
                <Combobox endpoint="/pasien-gabung/cari" minChars={2} value={manualB} onChange={(v) => setManualB(v)} placeholder="Ketik nama / No. RM / NIK" />
              </Field>
            </div>
            <div className="mt-4 flex justify-end">
              <Button icon={<GitMerge />} disabled={!manualA || !manualB || manualA === manualB} onClick={() => manualA && manualB && bukaBanding(manualA, manualB)}>
                Bandingkan
              </Button>
            </div>
          </Card>
        </TabPanel>

        <TabPanel value="riwayat">
          <RiwayatTab />
        </TabPanel>
      </Tabs>

      {bandingA && bandingB ? (
        <BandingDialog
          key={`${bandingA}-${bandingB}`}
          a={bandingA}
          b={bandingB}
          saranTetapId={saranTetap}
          onClose={() => setState({ a: "", b: "" })}
          onDone={(tetapId) => router.push(`/pasien/${tetapId}`)}
        />
      ) : null}
    </div>
  );
}

function RiwayatTab() {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [detailId, setDetailId] = useState<number | null>(null);
  const r = useRiwayatGabung({ q: q || undefined, page });
  const kolom: Column<RiwayatGabung>[] = [
    { key: "waktu", header: "Waktu", cell: (x) => tanggalJam(x.created_at), className: "whitespace-nowrap" },
    {
      key: "tetap",
      header: "Dipertahankan",
      cell: (x) => (
        <Link href={`/pasien/${x.pasien_tetap_id}`} className="font-semibold hover:text-primary-700" onClick={(e) => e.stopPropagation()}>
          {x.nama_tetap} <span className="text-xs font-normal text-muted">RM {x.no_rm_tetap}</span>
        </Link>
      ),
    },
    { key: "gabung", header: "Digabungkan", cell: (x) => <span>{x.nama_gabung ?? "-"} <span className="text-xs text-muted">RM {x.no_rm_gabung}</span></span> },
    { key: "alasan", header: "Alasan", cell: (x) => <span className="line-clamp-2 text-xs">{x.alasan}</span>, hideOnMobile: true },
    { key: "oleh", header: "Petugas", cell: (x) => x.oleh ?? "-", hideOnMobile: true },
  ];
  return (
    <Card>
      <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Cari No. RM / nama…" className="mb-4 w-full sm:w-72" />
      <DataTable
        columns={kolom}
        rows={r.data?.data}
        rowKey={(x) => x.id}
        loading={r.isLoading}
        error={r.error ? errorMessage(r.error) : null}
        onRetry={() => r.refetch()}
        onRowClick={(x) => setDetailId(x.id)}
        empty={<EmptyState icon={<History />} title="Belum ada penggabungan" />}
      />
      <Pagination meta={r.data?.meta} onPageChange={setPage} className="mt-4" />
      {detailId ? <RiwayatDetail id={detailId} onClose={() => setDetailId(null)} /> : null}
    </Card>
  );
}

const FIELD_SNAPSHOT: [string, string][] = [
  ["no_rm", "No. RM"], ["nama", "Nama"], ["nik", "NIK"], ["no_bpjs", "No. BPJS"], ["ihs_number", "IHS Number"], ["jenis_kelamin", "JK"],
  ["tanggal_lahir", "Tgl lahir"], ["tempat_lahir", "Tempat lahir"], ["nama_ibu", "Nama ibu"], ["no_hp", "No. HP"], ["alamat", "Alamat"], ["alergi", "Alergi"],
];

/** Nilai snapshot untuk tampilan: tanggal lahir DD/MM/YYYY, JK dalam kata, kosong → "—". */
function nilaiSnapshot(k: string, v: unknown) {
  if (v == null || v === "") return "—";
  if (k === "tanggal_lahir") return tanggal(String(v));
  if (k === "jenis_kelamin") return jenisKelamin(String(v));
  return String(v);
}

function RiwayatDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const d = useRiwayatGabungDetail(id);
  const x = d.data;
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Detail Penggabungan" description="Snapshot data sebelum digabung (tidak dapat diubah)." size="lg" dismissable>
      {d.isLoading ? (
        <p className="py-6 text-center text-sm text-muted">Memuat…</p>
      ) : d.error || !x ? (
        <Alert tone="danger">{errorMessage(d.error)}</Alert>
      ) : (
        <div className="space-y-4 text-sm">
          <p>
            <b>{x.oleh ?? "-"}</b> · {tanggalJam(x.created_at)} — {x.alasan}
          </p>
          <div className="scrollbar-thin overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead>
                <tr className="text-muted">
                  <th className="py-1.5 pr-3">Field</th>
                  <th className="py-1.5 pr-3">Dipertahankan (sebelum)</th>
                  <th className="py-1.5 pr-3">Digabungkan (sebelum)</th>
                  <th className="py-1.5">Hasil</th>
                </tr>
              </thead>
              <tbody>
                {FIELD_SNAPSHOT.map(([k, label]) => (
                  <tr key={k} className="border-t border-border">
                    <td className="py-1.5 pr-3 font-semibold">{label}</td>
                    <td className="py-1.5 pr-3">{nilaiSnapshot(k, x.snapshot_tetap?.[k])}</td>
                    <td className="py-1.5 pr-3">{nilaiSnapshot(k, x.snapshot_gabung?.[k])}</td>
                    <td className="py-1.5">{nilaiSnapshot(k, x.hasil?.[k])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {x.pemindahan ? (
            <div>
              <p className="mb-1 font-semibold">Data dipindahkan</p>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(x.pemindahan.tabel).map(([t, n]) => (
                  <Badge key={t}>{`${t.split(".")[0]}: ${n}`}</Badge>
                ))}
                {!Object.keys(x.pemindahan.tabel).length && !x.pemindahan.bentrok.length ? <span className="text-xs text-muted">Tidak ada data terkait yang perlu dipindah.</span> : null}
                {x.pemindahan.bentrok.length ? <Badge tone="warning">{`${x.pemindahan.bentrok.length} baris bentrok ditangani`}</Badge> : null}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}

/** Untuk pesan error API yang membawa detail field. */
export function detailApi(e: unknown): Record<string, unknown> {
  return e instanceof ApiError && e.fields ? (e.fields as unknown as Record<string, unknown>) : {};
}
