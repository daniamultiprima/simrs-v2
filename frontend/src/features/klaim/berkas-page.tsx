"use client";

/**
 * BERKAS KLAIM ELEKTRONIK — /klaim/berkas (P1-01, P1-02)
 *
 * Worklist lintas klaim JKN (kunjungan selesai ≤ 120 hari): kelengkapan berkas E-Klaim, unggahan
 * gagal (coba-ulang otomatis), berkas siap unggah setelah grouping, dan resume yang belum ber-TTE.
 * Klik baris → panel berkas & TTE resume kunjungan tersebut. Pengaturan gerbang klaim elektronik
 * (TTE resume, kelengkapan berkas, unggah otomatis, % VIP naik kelas) untuk pengelola klaim.
 */
import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ExternalLink, Settings2 } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggalJam, tanggalSingkat } from "@/lib/format";
import { cn } from "@/lib/cn";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { AngkaInput } from "@/components/ui/standar-input";
import { Drawer, Modal } from "@/components/ui/modal";
import { EmptyState } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { BerkasKlaimPanel } from "./berkas-panel";
import { TteResumePanel } from "./tte-resume-panel";
import {
  FILE_CLASS,
  STATUS_TTE,
  labelFileClass,
  statusInfo,
  usePengaturanKlaimElektronik,
  useSimpanPengaturanKlaimElektronik,
  useWorklistBerkas,
  type GerbangBerkas,
  type GerbangTte,
  type PengaturanKlaimElektronik,
  type WorklistBerkasRow,
} from "./api";

const FILTER = [
  { value: "", label: "Semua" },
  { value: "BELUM", label: "Belum dibangkitkan" },
  { value: "GAGAL", label: "Gagal unggah" },
  { value: "SIAP_UNGGAH", label: "Siap unggah" },
  { value: "TTE", label: "Resume belum ber-TTE" },
];

const GERBANG_TTE: Record<GerbangTte, string> = { NONAKTIF: "Nonaktif", PERINGATAN: "Peringatan saja", WAJIB_RI: "Wajib untuk rawat inap", WAJIB: "Wajib untuk semua" };
const GERBANG_BERKAS: Record<GerbangBerkas, string> = { NONAKTIF: "Nonaktif", PERINGATAN: "Peringatan saja", WAJIB: "Wajib sebelum final" };

export function BerkasKlaimPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ status: "", q: "", page: "1" });
  const list = useWorklistBerkas({ status: s.status || undefined, q: s.q || undefined, page: Number(s.page) || 1 });
  const pg = usePengaturanKlaimElektronik();
  const [buka, setBuka] = useState<WorklistBerkasRow | null>(null);
  const [atur, setAtur] = useState(false);

  return (
    <>
      <PageHeader
        title="Berkas Klaim Elektronik"
        description="Kelengkapan & unggahan berkas pendukung E-Klaim (file_upload) dan TTE resume medis untuk klaim JKN — kunjungan selesai 120 hari terakhir."
        breadcrumb="Rekam Medis & Klaim"
        actions={
          can("klaim.kelola") && (
            <Button variant="outline" icon={<Settings2 />} disabled={!pg.data} onClick={() => setAtur(true)}>
              Pengaturan
            </Button>
          )
        }
      />

      {pg.data && (
        <div className="mb-6 flex flex-wrap gap-2 text-xs">
          <Badge tone={pg.data.gerbang_tte_resume === "NONAKTIF" ? "neutral" : pg.data.gerbang_tte_resume === "PERINGATAN" ? "warning" : "danger"}>Gerbang TTE resume: {GERBANG_TTE[pg.data.gerbang_tte_resume]}</Badge>
          <Badge tone={pg.data.gerbang_berkas === "NONAKTIF" ? "neutral" : pg.data.gerbang_berkas === "PERINGATAN" ? "warning" : "danger"}>Gerbang berkas: {GERBANG_BERKAS[pg.data.gerbang_berkas]}</Badge>
          <Badge tone={pg.data.unggah_otomatis ? "success" : "neutral"}>Unggah otomatis: {pg.data.unggah_otomatis ? "aktif" : "tidak"}</Badge>
          <Badge tone="neutral" className="whitespace-normal">Berkas wajib: {pg.data.berkas_wajib.map(labelFileClass).join(", ") || "-"}</Badge>
        </div>
      )}

      <div className="scrollbar-thin mb-4 flex gap-2 overflow-x-auto pb-1">
        {FILTER.map((f) => (
          <button
            key={f.value}
            type="button"
            aria-pressed={s.status === f.value}
            onClick={() => setS({ status: f.value, page: "1" })}
            className={cn("shrink-0 rounded-xl border px-4 py-2 text-sm font-semibold", s.status === f.value ? "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300" : "border-border bg-surface text-muted hover:text-fg")}
          >
            {f.label}
          </button>
        ))}
      </div>

      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => setS({ q, page: "1" })} placeholder="Nama, No. RM, No. SEP, No. registrasi" />
          {list.data && <p className="text-xs text-muted">{angka(list.data.meta.total)} kunjungan</p>}
        </div>
        <DataTable<WorklistBerkasRow>
          rows={list.data?.data}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : null}
          onRetry={() => list.refetch()}
          rowKey={(r) => r.kunjungan_id}
          onRowClick={setBuka}
          empty={<EmptyState title="Tidak ada kunjungan" description={s.status ? "Tidak ada klaim JKN yang cocok dengan filter ini." : "Belum ada kunjungan JKN selesai dalam 120 hari terakhir."} />}
          columns={[
            { key: "pasien", header: "Pasien", cell: (r) => <div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">{r.no_rm} · {r.no_registrasi}</p></div> },
            { key: "jenis", header: "Jenis", cell: (r) => <Badge tone={r.jenis === "RI" ? "info" : r.jenis === "IGD" ? "danger" : "primary"}>{r.jenis}</Badge> },
            { key: "sep", header: "No. SEP", cell: (r) => r.no_sep ?? <Badge tone="danger">Belum ada</Badge>, className: "tabular text-xs" },
            { key: "pulang", header: "Pulang", cell: (r) => tanggalSingkat(r.waktu_selesai), className: "whitespace-nowrap", hideOnMobile: true },
            { key: "klaim", header: "Klaim", cell: (r) => <div><Badge tone={statusInfo(r.klaim_status).tone} dot>{statusInfo(r.klaim_status).label}</Badge>{r.eklaim_status_nama && <p className="mt-1 text-xs text-muted">BPJS: {r.eklaim_status_nama}</p>}</div> },
            {
              key: "berkas",
              header: "Berkas",
              cell: (r) =>
                Number(r.jml_berkas) ? (
                  <div className="text-xs">
                    <p className="tabular font-semibold">{angka(r.jml_terunggah)}/{angka(r.jml_berkas)} terunggah</p>
                    {Number(r.jml_gagal) > 0 && <p className="text-danger">{angka(r.jml_gagal)} gagal{r.coba_lagi_at ? ` · ulang ${tanggalJam(r.coba_lagi_at)}` : ""}</p>}
                  </div>
                ) : (
                  <Badge tone="warning">Belum ada</Badge>
                ),
            },
            { key: "tte", header: "Resume", cell: (r) => (r.tte_status ? <Badge tone={STATUS_TTE[r.tte_status]?.tone ?? "neutral"}>{STATUS_TTE[r.tte_status]?.label ?? r.tte_status}</Badge> : <Badge tone="neutral">Belum TTE</Badge>), hideOnMobile: true },
          ]}
        />
        <Pagination meta={list.data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border" />
      </Card>

      <Drawer
        open={Boolean(buka)}
        onOpenChange={(o) => !o && setBuka(null)}
        width="max-w-3xl"
        title={buka ? buka.pasien_nama : ""}
        description={buka ? `${buka.no_rm} · ${buka.no_registrasi}${buka.no_sep ? ` · SEP ${buka.no_sep}` : ""}` : undefined}
        footer={
          buka && (
            <Link href={`/klaim/${buka.kunjungan_id}`}>
              <Button variant="outline" icon={<ExternalLink />}>Buka detail klaim</Button>
            </Link>
          )
        }
      >
        {buka && (
          <div className="space-y-6">
            <BerkasKlaimPanel kunjunganId={buka.kunjungan_id} />
            <TteResumePanel kunjunganId={buka.kunjungan_id} />
          </div>
        )}
      </Drawer>

      {pg.data && atur && <PengaturanModal awal={pg.data} onClose={() => setAtur(false)} />}
    </>
  );
}

/** Pengaturan klaim elektronik (izin klaim.kelola — server: PUT /klaim-elektronik/pengaturan). */
function PengaturanModal({ awal, onClose }: { awal: PengaturanKlaimElektronik; onClose: () => void }) {
  const simpan = useSimpanPengaturanKlaimElektronik();
  const [f, setF] = useState<PengaturanKlaimElektronik>({
    gerbang_tte_resume: awal.gerbang_tte_resume,
    gerbang_berkas: awal.gerbang_berkas,
    berkas_wajib: awal.berkas_wajib,
    unggah_otomatis: awal.unggah_otomatis,
    sertakan_sep: awal.sertakan_sep,
    naik_kelas_pct_vip: awal.naik_kelas_pct_vip,
  });
  // Persen VIP terpisah: kosong ("") / teks tidak valid (NaN) TIDAK boleh terkirim sebagai 0.
  const [pctVip, setPctVip] = useState<number | "">(awal.naik_kelas_pct_vip == null ? "" : Number(awal.naik_kelas_pct_vip));
  const [err, setErr] = useState<Record<string, string>>({});
  const set = (p: Partial<PengaturanKlaimElektronik>) => setF((x) => ({ ...x, ...p }));

  const submit = async () => {
    setErr({});
    if (pctVip === "" || !Number.isFinite(pctVip)) {
      setErr({ naik_kelas_pct_vip: pctVip === "" ? "Wajib diisi (isi 0 bila tidak ada tambahan biaya)" : "Angka tidak valid (contoh 12,5)" });
      return;
    }
    if (pctVip < 0 || pctVip > 75) {
      setErr({ naik_kelas_pct_vip: "Persentase 0–75%" });
      return;
    }
    try {
      await simpan.mutateAsync({ ...f, naik_kelas_pct_vip: pctVip });
      toast.success("Pengaturan klaim elektronik disimpan");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setErr, label: { naik_kelas_pct_vip: "Persentase VIP", berkas_wajib: "Berkas wajib" } });
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title="Pengaturan klaim elektronik"
      description="Gerbang berlaku di audit pra-kirim saat klaim sudah di-grouping (sebelum claim_final). Perubahan tercatat di jejak audit."
      onSubmit={submit}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={simpan.isPending}>Simpan</Button>
        </>
      }
    >
      <div className="space-y-5">
        <FormGrid cols={2}>
          <Field label="Gerbang TTE resume medis" error={err.gerbang_tte_resume} hint="Resume / ringkasan pulang ber-TTE DPJP sebelum klaim difinalkan.">
            <Select value={f.gerbang_tte_resume} onChange={(e) => set({ gerbang_tte_resume: e.target.value as GerbangTte })} options={(Object.keys(GERBANG_TTE) as GerbangTte[]).map((k) => ({ value: k, label: GERBANG_TTE[k] }))} />
          </Field>
          <Field label="Gerbang kelengkapan berkas" error={err.gerbang_berkas} hint="Berkas wajib ada (dan terunggah bila E-Klaim aktif) sebelum final.">
            <Select value={f.gerbang_berkas} onChange={(e) => set({ gerbang_berkas: e.target.value as GerbangBerkas })} options={(Object.keys(GERBANG_BERKAS) as GerbangBerkas[]).map((k) => ({ value: k, label: GERBANG_BERKAS[k] }))} />
          </Field>
        </FormGrid>
        <Field label="Berkas wajib (kelas berkas E-Klaim)" error={err.berkas_wajib} hint="Laboratorium, radiologi, resep, dan ruang rawat hanya diwajibkan bila datanya ada untuk kunjungan tersebut.">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {FILE_CLASS.map((c) => (
              <Checkbox
                key={c}
                label={labelFileClass(c)}
                checked={f.berkas_wajib.includes(c)}
                onChange={(e) => set({ berkas_wajib: e.target.checked ? [...f.berkas_wajib, c] : f.berkas_wajib.filter((x) => x !== c) })}
              />
            ))}
          </div>
        </Field>
        <div className="space-y-3">
          <Switch checked={f.unggah_otomatis} onChange={(v) => set({ unggah_otomatis: v })} label="Bangkitkan & unggah otomatis setelah grouping berhasil" />
          <Switch checked={f.sertakan_sep} onChange={(v) => set({ sertakan_sep: v })} label="Sertakan salinan SEP (kelas lain-lain) di paket berkas" />
        </div>
        <Field label="Tambahan biaya naik kelas VIP (%)" required error={err.naik_kelas_pct_vip} hint="Persentase dari tarif INA-CBG kelas 1 untuk perawatan di atas kelas 1 — maksimal 75% (Permenkes 3/2023).">
          <AngkaInput className="w-32" trailing="%" value={pctVip} onChange={setPctVip} />
        </Field>
      </div>
    </Modal>
  );
}
