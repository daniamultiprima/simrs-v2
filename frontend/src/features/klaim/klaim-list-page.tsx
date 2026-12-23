"use client";

/**
 * KLAIM JKN — papan pipeline per status, tabel worklist, aging batas kirim,
 * dan metrik (pending rate, nilai klaim, proksi CMI).
 * Mode "koding" (/klaim/koding) menampilkan hanya klaim yang perlu dikoding.
 */
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { AlarmClock, FileCheck2, Percent, Wallet } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { angka, rupiah, tanggalSingkat } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useUrlState } from "@/hooks/use-url-state";
import { PageHeader, Card, StatCard, CardHeader } from "@/components/ui/card";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { SearchInput } from "@/components/ui/search-input";
import { Input, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/feedback";
import { STATUS_KLAIM, STATUS_TTE, statusInfo, useKlaimList, useRingkasBerkas, type KlaimRow } from "./api";

type AgingItem = { kunjungan_id: number; no_registrasi: string; pasien_nama: string; no_rm: string; jenis: string; waktu_selesai: string; tarif_rs: number; hari_kerja: number; sisa_hari_kerja: number; kategori: string; status: string; tgl_kedaluwarsa: string | null; sisa_hari_kedaluwarsa: number | null; status_kedaluwarsa: "KEDALUWARSA" | "HAMPIR_KEDALUWARSA" | null };
/** N1-01: KEDALUWARSA = belum diajukan > 6 bulan sejak pulang (Perpres 82/2018), HAMPIR = ≤ 30 hari lagi. */
type Aging = {
  pengaturan: { batas_kirim_hari_kerja: number; kedaluwarsa_bulan: number; peringatan_kedaluwarsa_hari: number };
  ringkas: { TERLAMBAT: number; MENDEKATI: number; AMAN: number; KEDALUWARSA: number; HAMPIR_KEDALUWARSA: number };
  nilai: { KEDALUWARSA: number; HAMPIR_KEDALUWARSA: number };
  bucket: Record<string, number>;
  items: AgingItem[];
  total_perhatian: number;
};
type Metrik = { total: number; terkirim: number; pending_rate: number; total_tarif_klaim: number; total_tarif_rs: number; total_dibayar: number; selisih_tarif: number; indeks_tarif_proksi_cmi: number | null; proporsi_severity_tinggi: number };

export function KlaimListPage({ mode = "semua" }: { mode?: "semua" | "koding" }) {
  const router = useRouter();
  const [s, setS] = useUrlState({ status: mode === "koding" ? "DRAFT" : "", jenis: "", dari: "", sampai: "", q: "", page: "1" });
  const list = useKlaimList({ status: s.status || undefined, jenis: s.jenis || undefined, dari: s.dari || undefined, sampai: s.sampai || undefined, q: s.q || undefined, page: Number(s.page) });
  const aging = useQuery({ queryKey: ["klaim", "aging"], queryFn: () => api.get<Aging>("/klaim/aging") });
  const metrik = useQuery({ queryKey: ["klaim", "metrik"], queryFn: () => api.get<Metrik>("/klaim/metrik") });
  // Kolom berkas klaim elektronik & TTE resume per baris (satu permintaan untuk satu halaman).
  const ringkas = useRingkasBerkas((list.data?.data ?? []).map((r) => r.kunjungan_id));
  const rekap = Object.fromEntries((list.data?.meta.rekap ?? []).map((r) => [r.status, r]));
  const pipeline = mode === "koding" ? STATUS_KLAIM.filter((x) => ["DRAFT", "KODING", "SIAP", "PENDING"].includes(x.value)) : STATUS_KLAIM;

  return (
    <>
      <PageHeader
        title={mode === "koding" ? "Koding & Kelengkapan" : "Klaim JKN"}
        description={mode === "koding" ? "Koding ICD-10 / ICD-9-CM dan pemeriksaan kelengkapan berkas sebelum klaim di-grouping." : "Dari pasien pulang sampai klaim dibayar BPJS: koding → audit → grouping E-Klaim → kirim → verifikasi → bayar."}
        breadcrumb="Rekam Medis & Klaim"
      />

      {aging.data && aging.data.ringkas.KEDALUWARSA > 0 && (
        <Alert tone="danger" title={`${angka(aging.data.ringkas.KEDALUWARSA)} klaim KEDALUWARSA (belum diajukan > ${aging.data.pengaturan.kedaluwarsa_bulan} bulan)`} className="mb-4">
          Klaim yang belum diajukan lebih dari {aging.data.pengaturan.kedaluwarsa_bulan} bulan sejak pelayanan selesai tidak dapat ditagihkan lagi (Perpres 82/2018). Nilai tarif RS {rupiah(aging.data.nilai.KEDALUWARSA)}. Lihat daftar di bawah.
        </Alert>
      )}
      {aging.data && aging.data.ringkas.HAMPIR_KEDALUWARSA > 0 && (
        <Alert tone="warning" title={`${angka(aging.data.ringkas.HAMPIR_KEDALUWARSA)} klaim akan kedaluwarsa dalam ${aging.data.pengaturan.peringatan_kedaluwarsa_hari} hari`} className="mb-4">
          Segera koding, grouping, dan kirim — nilai tarif RS {rupiah(aging.data.nilai.HAMPIR_KEDALUWARSA)}.
        </Alert>
      )}
      {aging.data && (aging.data.ringkas.TERLAMBAT > 0 || aging.data.ringkas.MENDEKATI > 0) && (
        <Alert tone={aging.data.ringkas.TERLAMBAT ? "danger" : "warning"} title="Batas waktu pengajuan klaim" className="mb-6">
          {aging.data.ringkas.TERLAMBAT} klaim melewati batas {aging.data.pengaturan.batas_kirim_hari_kerja} hari kerja dan {aging.data.ringkas.MENDEKATI} klaim mendekati batas.{" "}
          {aging.data.items.filter((i) => !i.status_kedaluwarsa).slice(0, 3).map((i) => `${i.pasien_nama} (${i.sisa_hari_kerja < 0 ? `lewat ${-i.sisa_hari_kerja}` : `sisa ${i.sisa_hari_kerja}`} hk)`).join(", ")}
        </Alert>
      )}

      {mode === "semua" && metrik.data && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Nilai klaim bulan ini" value={rupiah(metrik.data.total_tarif_klaim)} hint={`Tarif RS ${rupiah(metrik.data.total_tarif_rs)}`} icon={<Wallet />} />
          <StatCard label="Selisih (klaim − RS)" value={rupiah(metrik.data.selisih_tarif)} tone={metrik.data.selisih_tarif < 0 ? "danger" : "success"} icon={<FileCheck2 />} />
          <StatCard label="Pending rate" value={`${angka(metrik.data.pending_rate * 100, 1)}%`} hint={`${metrik.data.terkirim} klaim terkirim`} tone={metrik.data.pending_rate > 0.1 ? "warning" : "success"} icon={<Percent />} />
          <StatCard
            label="Indeks case-mix (proksi)"
            value={metrik.data.indeks_tarif_proksi_cmi == null ? "-" : angka(metrik.data.indeks_tarif_proksi_cmi, 2)}
            hint={`Severity II–III: ${angka(metrik.data.proporsi_severity_tinggi * 100, 0)}%`}
            tone="info"
            icon={<AlarmClock />}
          />
        </div>
      )}

      {/* Papan pipeline status */}
      <div className="scrollbar-thin mb-6 flex gap-2 overflow-x-auto pb-1">
        <button onClick={() => setS({ status: "", page: "1" })} className={cn("shrink-0 rounded-xl border px-4 py-2 text-left", !s.status ? "border-primary-600 bg-primary-soft" : "border-border bg-surface")}>
          <p className="text-xs text-muted">Semua</p>
          <p className="tabular text-lg font-extrabold">{angka(list.data?.meta.rekap.reduce((a, r) => a + r.n, 0) ?? 0)}</p>
        </button>
        {pipeline.map((st) => (
          <button key={st.value} onClick={() => setS({ status: st.value, page: "1" })} className={cn("shrink-0 rounded-xl border px-4 py-2 text-left", s.status === st.value ? "border-primary-600 bg-primary-soft" : "border-border bg-surface")}>
            <p className="text-xs text-muted">{st.label}</p>
            <p className="tabular text-lg font-extrabold">{angka(rekap[st.value]?.n ?? 0)}</p>
          </button>
        ))}
      </div>

      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => setS({ q, page: "1" })} placeholder="Nama, No. RM, No. SEP, No. registrasi" />
          <Select value={s.jenis} onChange={(e) => setS({ jenis: e.target.value, page: "1" })} className="w-40" options={[{ value: "", label: "Semua jenis" }, { value: "RJ", label: "Rawat jalan" }, { value: "IGD", label: "IGD" }, { value: "RI", label: "Rawat inap" }]} />
          <Input type="date" value={s.dari} onChange={(e) => setS({ dari: e.target.value, page: "1" })} className="w-40" aria-label="Pulang dari" />
          <Input type="date" value={s.sampai} onChange={(e) => setS({ sampai: e.target.value, page: "1" })} className="w-40" aria-label="Pulang sampai" />
        </div>
        <DataTable<KlaimRow>
          rows={list.data?.data}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          rowKey={(r) => r.kunjungan_id}
          onRowClick={(r) => router.push(`/klaim/${r.kunjungan_id}`)}
          columns={[
            { key: "pasien", header: "Pasien", cell: (r) => <div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">{r.no_rm} · {r.no_registrasi}</p></div> },
            { key: "jenis", header: "Jenis", cell: (r) => <Badge tone={r.jenis === "RI" ? "info" : r.jenis === "IGD" ? "danger" : "primary"}>{r.jenis}</Badge> },
            { key: "sep", header: "No. SEP", cell: (r) => r.no_sep ?? <Badge tone="danger">Belum ada</Badge>, className: "tabular text-xs" },
            { key: "pulang", header: "Pulang", cell: (r) => tanggalSingkat(r.waktu_selesai) },
            { key: "dx", header: "Dx utama", cell: (r) => r.diagnosa_primer ?? "-", hideOnMobile: true },
            { key: "grup", header: "Grup / tarif", cell: (r) => (r.kode_grup ? <div><p className="tabular text-xs font-semibold">{r.kode_grup}</p><p className="text-xs text-muted">{rupiah(r.tarif_klaim)}</p></div> : "-"), hideOnMobile: true },
            { key: "rs", header: "Tarif RS", cell: (r) => rupiah(r.tarif_rs), align: "right", hideOnMobile: true },
            {
              key: "berkas",
              header: "Berkas / TTE",
              hideOnMobile: true,
              cell: (r) => {
                const b = ringkas.data?.[String(r.kunjungan_id)];
                if (!b) return <span className="text-subtle">-</span>;
                const tte = b.tte ? STATUS_TTE[b.tte] : null;
                return (
                  <div className="text-xs">
                    <p className={cn("tabular font-semibold", b.gagal ? "text-danger" : b.berkas && b.terunggah === b.berkas ? "text-success" : "")}>{b.berkas ? `${b.terunggah}/${b.berkas} terunggah` : "Belum ada"}{b.gagal ? ` · ${b.gagal} gagal` : ""}</p>
                    <p className="text-muted">{tte?.label ?? "Resume belum TTE"}</p>
                  </div>
                );
              },
            },
            { key: "status", header: "Status", cell: (r) => <Badge tone={statusInfo(r.status).tone} dot>{statusInfo(r.status).label}</Badge> },
          ]}
        />
        <Pagination meta={list.data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border" />
      </Card>

      {mode === "semua" && aging.data && (
        <Card className="mt-6">
          <CardHeader title="Umur klaim belum terkirim" description={`Hari kerja sejak pasien pulang · batas ${aging.data.pengaturan.batas_kirim_hari_kerja} hari kerja`} />
          <div className="grid grid-cols-4 gap-3">
            {Object.entries(aging.data.bucket).map(([k, v]) => (
              <div key={k} className={cn("rounded-xl p-3 text-center", k === ">10" ? "bg-danger-soft" : k === "8-10" ? "bg-warning-soft" : "bg-surface-2")}>
                <p className="text-xs text-muted">{k} hari kerja</p>
                <p className="tabular text-xl font-extrabold">{v}</p>
              </div>
            ))}
          </div>
        </Card>
      )}
      {aging.data && aging.data.items.some((i) => i.status_kedaluwarsa) && (
        <Card className="mt-6" padded={false}>
          <div className="p-4"><CardHeader title="Klaim kedaluwarsa & hampir kedaluwarsa" description={`Batas pengajuan ${aging.data.pengaturan.kedaluwarsa_bulan} bulan sejak pasien pulang · peringatan H-${aging.data.pengaturan.peringatan_kedaluwarsa_hari}`} /></div>
          <DataTable<AgingItem>
            rows={aging.data.items.filter((i) => i.status_kedaluwarsa)}
            rowKey={(r) => r.kunjungan_id}
            onRowClick={(r) => router.push(`/klaim/${r.kunjungan_id}`)}
            columns={[
              { key: "pasien", header: "Pasien", cell: (r) => <div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">{r.no_rm} · {r.no_registrasi}</p></div> },
              { key: "pulang", header: "Pulang", cell: (r) => tanggalSingkat(r.waktu_selesai) },
              { key: "batas", header: "Batas pengajuan", cell: (r) => tanggalSingkat(r.tgl_kedaluwarsa) },
              { key: "sisa", header: "Sisa", cell: (r) => (r.sisa_hari_kedaluwarsa != null && r.sisa_hari_kedaluwarsa < 0 ? <span className="text-danger">lewat {-r.sisa_hari_kedaluwarsa} hari</span> : `${r.sisa_hari_kedaluwarsa} hari`) },
              { key: "rs", header: "Tarif RS", cell: (r) => rupiah(r.tarif_rs), align: "right", hideOnMobile: true },
              { key: "status", header: "Status", cell: (r) => <Badge tone={r.status_kedaluwarsa === "KEDALUWARSA" ? "danger" : "warning"} dot>{r.status_kedaluwarsa === "KEDALUWARSA" ? "Kedaluwarsa" : "Hampir kedaluwarsa"} · {statusInfo(r.status).label}</Badge> },
            ]}
          />
          {aging.data.total_perhatian > aging.data.items.length && <p className="border-t border-border p-3 text-xs text-muted">Menampilkan {aging.data.items.length} dari {angka(aging.data.total_perhatian)} klaim yang perlu perhatian (diurutkan dari yang paling mendesak).</p>}
        </Card>
      )}
    </>
  );
}
