"use client";

/**
 * KLAIM BPJS KESEHATAN VIA SATUSEHAT (N2-16b) — Coverage, Account (+Encounter.account), ChargeItem per
 * item tagihan (KPTL/KFA), Invoice saat pulang, eligibilitas (CoverageEligibilityRequest Q0006) dan
 * pemantauan ClaimResponse. Modul billing hanya DIBACA.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Eye, FileCheck2, Plus, RefreshCw, Search, Send, ShieldCheck } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, rupiah, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Drawer, Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { STATUS_KLAIM, useInteropMutation, useKlaimDetail, useKlaimList, type KlaimDetail, type KlaimRow, type StatusKlaim } from "./interop-api";
import { LabelFase } from "./interop-page";

const ICD10_RE = /^[A-Z]\d{2}(\.\d{1,2})?$/;

function EligibilitasModal({ d, onClose }: { d: KlaimDetail; onClose: () => void }) {
  const [v, setV] = useState({
    jenis_pelayanan: d.kunjungan.jenis === "RI" ? "RI" : "RJ",
    tanggal_sep: toInputDate(),
    diagnosa_awal: "",
    catatan: "",
    poli_kode: "",
    poli_nama: d.kunjungan.unit_nama ?? "",
    eksekutif: false,
    cob: false,
    katarak: false,
    rujukan_nomor: d.kunjungan.no_rujukan ?? "",
    rujukan_asal: "FKTP",
    rujukan_tanggal: "",
    skdp_nomor: "",
  });
  const [err, setErr] = useState<Record<string, string>>({});
  const kirim = useInteropMutation((body: Record<string, unknown>) => api.post<{ no_sep: string | null; dicatat_ke_kunjungan: boolean; pesan: string | null; menunggu?: boolean }>(`/satusehat-interop/klaim/${d.kunjungan.id}/eligibilitas`, body));
  const set = (k: keyof typeof v, val: string | boolean) => setV((x) => ({ ...x, [k]: val }));
  const submit = async () => {
    const e: Record<string, string> = {};
    if (!ICD10_RE.test(v.diagnosa_awal.trim().toUpperCase())) e.diagnosa_awal = "Kode ICD-10 tidak valid (mis. J18.9)";
    if (!v.tanggal_sep) e.tanggal_sep = "Wajib diisi";
    if (v.jenis_pelayanan === "RJ" && !v.poli_kode.trim()) e["poli.kode"] = "Kode poli wajib untuk rawat jalan";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      const r = await kirim.mutateAsync({
        jenis_pelayanan: v.jenis_pelayanan,
        tanggal_sep: v.tanggal_sep,
        diagnosa_awal: v.diagnosa_awal.trim().toUpperCase(),
        catatan: v.catatan || null,
        poli: v.poli_kode ? { kode: v.poli_kode.trim(), nama: v.poli_nama || null, eksekutif: v.eksekutif } : null,
        cob: v.cob,
        katarak: v.katarak,
        rujukan: v.rujukan_nomor ? { nomor: v.rujukan_nomor.trim(), asal: v.rujukan_asal, tanggal: v.rujukan_tanggal || null } : null,
        skdp: v.skdp_nomor ? { nomor: v.skdp_nomor.trim() } : null,
      });
      if (r.menunggu) toast.info("Permintaan eligibilitas terkirim — respons V-Klaim belum tersedia, cek beberapa saat lagi");
      else if (r.no_sep) toast.success(`SEP ${r.no_sep}${r.dicatat_ke_kunjungan ? " dicatat ke kunjungan" : ""}`);
      if (r.pesan) toast.warning(r.pesan);
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title="Eligibilitas peserta via SATUSEHAT"
      description="CoverageEligibilityRequest + QuestionnaireResponse Q0006 → SEP dari V-Klaim. Hanya untuk kunjungan yang BELUM memiliki SEP VClaim."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Batal</Button>
          <Button icon={<Send />} loading={kirim.isPending} onClick={submit}>Kirim eligibilitas</Button>
        </>
      }
    >
      <FormGrid>
        <Field label="Jenis pelayanan" required>
          <Select value={v.jenis_pelayanan} onChange={(e) => set("jenis_pelayanan", e.target.value)} options={[{ value: "RJ", label: "Rawat jalan (AMB)" }, { value: "RI", label: "Rawat inap (IMP)" }]} />
        </Field>
        <Field label="Tanggal SEP" required error={err.tanggal_sep}>
          <Input type="date" value={v.tanggal_sep} onChange={(e) => set("tanggal_sep", e.target.value)} />
        </Field>
        <Field label="Diagnosa awal (ICD-10)" required error={err.diagnosa_awal}>
          <Input value={v.diagnosa_awal} maxLength={7} onChange={(e) => set("diagnosa_awal", e.target.value)} placeholder="J18.9" />
        </Field>
        <Field label="Kode poli tujuan" hint="Kode clinical-speciality Kemkes (Lampiran Terminologi Poli Tujuan)" error={err["poli.kode"]} required={v.jenis_pelayanan === "RJ"}>
          <Input value={v.poli_kode} maxLength={20} onChange={(e) => set("poli_kode", e.target.value)} />
        </Field>
        <Field label="Nama poli">
          <Input value={v.poli_nama} maxLength={100} onChange={(e) => set("poli_nama", e.target.value)} />
        </Field>
        <Field label="No. rujukan" hint="Kosongkan bila tanpa rujukan">
          <Input value={v.rujukan_nomor} maxLength={40} onChange={(e) => set("rujukan_nomor", e.target.value)} />
        </Field>
        <Field label="Asal rujukan">
          <Select value={v.rujukan_asal} onChange={(e) => set("rujukan_asal", e.target.value)} options={[{ value: "FKTP", label: "FKTP" }, { value: "FKRTL", label: "FKRTL" }]} />
        </Field>
        <Field label="Tanggal rujukan">
          <Input type="date" value={v.rujukan_tanggal} onChange={(e) => set("rujukan_tanggal", e.target.value)} />
        </Field>
        <Field label="No. surat kontrol (SKDP)">
          <Input value={v.skdp_nomor} maxLength={40} onChange={(e) => set("skdp_nomor", e.target.value)} />
        </Field>
        <Field label="Catatan peserta">
          <Textarea rows={2} value={v.catatan} maxLength={200} onChange={(e) => set("catatan", e.target.value)} />
        </Field>
      </FormGrid>
      <div className="mt-3 flex flex-wrap gap-4">
        <Checkbox label="Poli eksekutif" checked={v.eksekutif} onChange={(e) => set("eksekutif", e.target.checked)} />
        <Checkbox label="CoB" checked={v.cob} onChange={(e) => set("cob", e.target.checked)} />
        <Checkbox label="Katarak" checked={v.katarak} onChange={(e) => set("katarak", e.target.checked)} />
      </div>
    </Modal>
  );
}

function KlaimDrawer({ kid, onClose }: { kid: number; onClose: () => void }) {
  const { can } = useAuth();
  const { data: d, isLoading, error, refetch } = useKlaimDetail(kid);
  const [elig, setElig] = useState(false);
  const aksi = useInteropMutation((p: string) => api.post<Record<string, unknown>>(`/satusehat-interop/klaim/${kid}/${p}`));
  const boleh = can("satusehat_interop.klaim");
  const jalan = async (p: string, ok: (r: Record<string, unknown>) => string) => {
    try {
      const r = await aksi.mutateAsync(p);
      toast.success(ok(r));
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Drawer open onOpenChange={(o) => !o && onClose()} title="Klaim BPJS via SATUSEHAT" description={d ? `${d.kunjungan.pasien_nama} · RM ${d.kunjungan.no_rm} · ${d.kunjungan.no_registrasi}` : undefined} width="max-w-3xl">
      {isLoading ? (
        <Skeleton className="h-64" />
      ) : error || !d ? (
        <ErrorState message={errorMessage(error)} onRetry={refetch} />
      ) : (
        <div className="space-y-4 text-sm">
          <dl className="grid gap-2 sm:grid-cols-3">
            <div><dt className="text-xs text-muted">Status</dt><dd>{d.klaim ? <Badge tone={STATUS_KLAIM[d.klaim.status].tone} dot>{STATUS_KLAIM[d.klaim.status].label}</Badge> : <Badge>Belum diantrekan</Badge>}</dd></div>
            <div><dt className="text-xs text-muted">No. kartu / SEP</dt><dd>{d.kunjungan.no_kartu ?? "-"} / {d.kunjungan.no_sep ?? d.klaim?.no_sep ?? "-"}</dd></div>
            <div><dt className="text-xs text-muted">Tagihan</dt><dd>{d.kunjungan.no_tagihan ?? "-"} · {d.kunjungan.tagihan_status ?? "-"} · {rupiah(d.kunjungan.tagihan_total)}</dd></div>
            <div><dt className="text-xs text-muted">Encounter</dt><dd className="font-mono text-xs">{d.encounter_id ?? "belum terkirim"}</dd></div>
            <div><dt className="text-xs text-muted">Coverage / Account</dt><dd className="font-mono text-xs">{d.klaim?.coverage_id ?? "-"} / {d.klaim?.account_id ?? "-"}</dd></div>
            <div><dt className="text-xs text-muted">Invoice</dt><dd className="font-mono text-xs">{d.klaim?.invoice_id ?? "-"}{d.klaim?.invoice_total ? ` · ${rupiah(d.klaim.invoice_total)}` : ""}</dd></div>
          </dl>
          {d.klaim?.prasyarat?.length ? (
            <Alert tone="warning" title="Prasyarat belum lengkap">
              <ul className="list-disc pl-5">{d.klaim.prasyarat.map((p) => <li key={p}>{p}</li>)}</ul>
            </Alert>
          ) : null}
          {d.klaim?.catatan?.length ? (
            <Alert tone="info" title="Catatan pengiriman">
              <ul className="list-disc pl-5">{d.klaim.catatan.map((p) => <li key={p}>{p}</li>)}</ul>
            </Alert>
          ) : null}
          {d.klaim?.last_error && <Alert tone="danger">{d.klaim.last_error}</Alert>}
          {boleh && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" icon={<Search />} loading={aksi.isPending && aksi.variables === "coverage"} onClick={() => jalan("coverage", (r) => (r.coverage ? `Coverage ${(r.coverage as { id: string }).id}` : "Coverage peserta tidak ditemukan"))}>
                Cari Coverage
              </Button>
              <Button size="sm" icon={<Send />} loading={aksi.isPending && aksi.variables === "kirim"} onClick={() => jalan("kirim", (r) => `Status: ${STATUS_KLAIM[r.status as StatusKlaim]?.label ?? String(r.status)}`)}>
                Kirim Account / ChargeItem / Invoice
              </Button>
              {!d.kunjungan.no_sep && !d.klaim?.eligibility_id && (
                <Button size="sm" variant="outline" icon={<ShieldCheck />} onClick={() => setElig(true)}>
                  Eligibilitas (SEP) via SATUSEHAT
                </Button>
              )}
              {d.klaim?.eligibility_id && (
                <Button size="sm" variant="outline" icon={<RefreshCw />} loading={aksi.isPending && aksi.variables === "eligibilitas/cek"} onClick={() => jalan("eligibilitas/cek", (r) => (r.menunggu ? String(r.pesan) : `SEP ${String(r.no_sep ?? "-")}`))}>
                  Cek respons eligibilitas
                </Button>
              )}
              <Button size="sm" variant="outline" icon={<FileCheck2 />} loading={aksi.isPending && aksi.variables === "claim-response"} onClick={() => jalan("claim-response", (r) => (r ? `ClaimResponse ${String(r.outcome ?? "")} · excess ${rupiah(Number(r.excess ?? 0))}` : "Belum ada ClaimResponse"))}>
                Cek ClaimResponse
              </Button>
            </div>
          )}
          {d.klaim?.claim_response && (
            <Card>
              <p className="font-semibold">ClaimResponse terakhir</p>
              <p className="text-xs text-muted">{d.klaim.claim_response_at ? `Dicek ${tanggalJam(d.klaim.claim_response_at)}` : ""}</p>
              <p className="mt-1">Hasil: {d.klaim.claim_response.outcome ?? "-"} · {d.klaim.claim_response.disposisi ?? ""}</p>
              <p>Excess (iur pasien): <b>{rupiah(d.klaim.claim_response.excess)}</b>{d.klaim.claim_response.pembayaran != null ? ` · dibayar ${rupiah(d.klaim.claim_response.pembayaran)}` : ""}</p>
            </Card>
          )}
          <div>
            <p className="mb-2 font-semibold">Item tagihan → ChargeItem</p>
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-xs">
                <thead className="bg-surface-2 text-left text-muted">
                  <tr><th className="p-2">Item</th><th className="p-2">Kode</th><th className="p-2 text-right">Qty × harga</th><th className="p-2">ChargeItem</th></tr>
                </thead>
                <tbody>
                  {d.items.map((i) => (
                    <tr key={i.id} className="border-t border-border">
                      <td className="p-2">{i.deskripsi}{i.dihapus && <Badge tone="neutral" className="ml-1">dihapus</Badge>}</td>
                      <td className="p-2">{i.kode ? `${i.kode.kodeSistem} ${i.kode.kode}` : <span className="text-warning">belum berkode</span>}</td>
                      <td className="p-2 text-right">{angka(i.qty, 2)} × {rupiah(i.harga)}</td>
                      <td className="p-2 font-mono">{i.chargeitem_id ? `${i.chargeitem_id}${i.dibatalkan ? " (entered-in-error)" : i.perlu_update ? " (perlu PUT)" : ""}` : "-"}</td>
                    </tr>
                  ))}
                  {!d.items.length && (
                    <tr><td colSpan={4} className="p-3 text-center text-muted">Tagihan belum memiliki item</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
          {elig && <EligibilitasModal d={d} onClose={() => setElig(false)} />}
        </div>
      )}
    </Drawer>
  );
}

export function KlaimPanel() {
  const { can } = useAuth();
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [buka, setBuka] = useState<number | null>(null);
  const [noReg, setNoReg] = useState("");
  const { data, isLoading, error, refetch } = useKlaimList({ status: status || undefined, q: q || undefined, page });
  const antrekan = useInteropMutation((no_registrasi: string) => api.post<KlaimDetail>("/satusehat-interop/klaim/antrekan", { no_registrasi }));

  const columns: Column<KlaimRow>[] = [
    { key: "pasien", header: "Pasien", cell: (r) => (<div><p className="font-semibold">{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm} · {r.no_registrasi} · {r.jenis}</p></div>) },
    { key: "sep", header: "SEP", hideOnMobile: true, cell: (r) => <span className="font-mono text-xs">{r.no_sep ?? r.no_sep_satusehat ?? "-"}</span> },
    {
      key: "status",
      header: "Status",
      cell: (r) => (
        <div className="max-w-sm space-y-1">
          <Badge tone={STATUS_KLAIM[r.status].tone} dot>{STATUS_KLAIM[r.status].label}</Badge>
          {r.prasyarat?.[0] && <p className="text-xs text-warning">{r.prasyarat[0]}</p>}
          {r.status === "GAGAL" && r.last_error && <p className="text-xs text-danger">{r.last_error}</p>}
        </div>
      ),
    },
    { key: "ci", header: "ChargeItem / Invoice", hideOnMobile: true, cell: (r) => <span className="text-xs">{r.jumlah_chargeitem} item · {r.invoice_total ? rupiah(r.invoice_total) : "belum ada invoice"}</span> },
    { key: "cr", header: "ClaimResponse", hideOnMobile: true, cell: (r) => (r.claim_response ? <span className="text-xs">{r.claim_response.outcome ?? "-"} · excess {rupiah(r.claim_response.excess)}</span> : <span className="text-xs text-muted">-</span>) },
    { key: "aksi", header: "", align: "right", cell: (r) => <Button size="xs" variant="outline" icon={<Eye />} onClick={() => setBuka(r.kunjungan_id)}>Detail</Button> },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm">
          <span className="font-semibold">Playbook Klaim BPJS Kesehatan V2</span>
          <LabelFase kode="klaim" />
        </div>
        {can("satusehat_interop.klaim") && (
          <div className="flex gap-2">
            <Input value={noReg} onChange={(e) => setNoReg(e.target.value)} placeholder="No. registrasi kunjungan BPJS" className="w-56" maxLength={40} aria-label="No. registrasi" />
            <Button
              variant="outline"
              icon={<Plus />}
              disabled={!noReg.trim()}
              loading={antrekan.isPending}
              onClick={async () => {
                try {
                  const d = await antrekan.mutateAsync(noReg.trim());
                  setNoReg("");
                  setBuka(d.kunjungan.id);
                } catch (e) {
                  toastGagal(e);
                }
              }}
            >
              Tambahkan
            </Button>
          </div>
        )}
      </div>
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="No. registrasi, SEP, pasien" />
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-48">
            <option value="">Semua status</option>
            {Object.entries(STATUS_KLAIM).map(([k, v]) => (
              <option key={k} value={k}>{v.label}</option>
            ))}
          </Select>
        </div>
        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(r) => r.kunjungan_id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          empty={<EmptyState title="Belum ada klaim SATUSEHAT" description="Kunjungan BPJS masuk otomatis (bila diaktifkan) atau ditambahkan dengan No. registrasi." />}
        />
        <Pagination meta={data?.meta} onPageChange={setPage} className="border-t border-border" />
      </Card>
      {buka && <KlaimDrawer kid={buka} onClose={() => setBuka(null)} />}
    </div>
  );
}
