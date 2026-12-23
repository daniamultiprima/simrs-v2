"use client";

/**
 * RUJUKAN MASUK SATUSEHAT (N1-10) — RS sebagai fasyankes rujukan:
 *   - Task tugas rujukan (RI/IGD) yang ditujukan ke RS ini → TERIMA / TOLAK (alasan wajib) /
 *     TUNDA (alasan + instruksi stabilisasi wajib) → respon dikirim ke SATUSEHAT (PATCH Task)
 *   - Rujukan rawat jalan dicari dengan Nomor Rujukan Nasional (ServiceRequest)
 *   - Rujukan diterima → daftarkan kunjungan RJ/IGD (atau tautkan kunjungan rawat inap) → Encounter.basedOn
 */
import Link from "next/link";
import { Suspense, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Clock, Download, Eye, Link2, Search, UserPlus, XCircle } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam, tanggalSingkat } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { useQuery } from "@tanstack/react-query";
import { Card, PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Alert, EmptyState, Skeleton } from "@/components/ui/feedback";
import { LabelFase } from "@/features/satusehat/interop-page";
import { STATUS_MASUK, useAksiMasuk, useRujukanMasuk, type RujukanMasuk } from "./satusehat-api";

const TIPE: Record<string, string> = { RAWAT_JALAN: "Rawat jalan", RAWAT_INAP: "Rawat inap", RAWAT_DARURAT: "Rawat darurat", MATERNAL: "Maternal", NEONATAL: "Neonatal" };

function KeputusanModal({ m, keputusan, onClose }: { m: RujukanMasuk; keputusan: "TERIMA" | "TOLAK" | "TUNDA"; onClose: () => void }) {
  const [alasan, setAlasan] = useState("");
  const [stabilisasi, setStabilisasi] = useState("");
  const [pasienId, setPasienId] = useState<number | null>(m.pasien_id);
  const [err, setErr] = useState<Record<string, string>>({});
  const aksi = useAksiMasuk();
  const judul = { TERIMA: "Terima rujukan", TOLAK: "Tolak rujukan", TUNDA: "Tunda rujukan (stabilisasi)" }[keputusan];
  const submit = async () => {
    const e: Record<string, string> = {};
    if (keputusan !== "TERIMA" && alasan.trim().length < 3) e.alasan = "Alasan wajib diisi (min. 3 karakter)";
    if (keputusan === "TUNDA" && stabilisasi.trim().length < 3) e.stabilisasi = "Instruksi stabilisasi wajib diisi";
    if (keputusan === "TERIMA" && !pasienId) e.pasien_id = "Pilih pasien lokal";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await aksi.mutateAsync({ path: `/${m.id}/keputusan`, body: { keputusan, alasan: alasan.trim() || null, stabilisasi: stabilisasi.trim() || null, pasien_id: pasienId } });
      toast.success(`${judul} — respon tercatat${m.sumber === "TASK" ? " & dikirim ke SATUSEHAT" : ""}`);
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={judul}
      description={`${m.nama_perujuk ?? m.org_perujuk ?? "Fasyankes perujuk"} · IHS pasien ${m.pasien_ihs ?? "-"}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Batal</Button>
          <Button variant={keputusan === "TOLAK" ? "danger" : "primary"} loading={aksi.isPending} onClick={submit}>{judul}</Button>
        </>
      }
    >
      <div className="space-y-3">
        {keputusan !== "TOLAK" && (
          <Field label="Pasien lokal" required={keputusan === "TERIMA"} error={err.pasien_id} hint={m.pasien_id ? "Dicocokkan otomatis dari IHS Number" : "Cari pasien dengan IHS Number yang sama, atau daftarkan pasien baru dulu di Data Pasien"}>
            <Combobox endpoint="/pasien/options" minChars={2} value={pasienId} initialLabel={m.pasien_nama ? `${m.pasien_nama} — RM ${m.no_rm}` : undefined} onChange={(v) => setPasienId((v as number) ?? null)} placeholder="Cari nama / No. RM / NIK" />
          </Field>
        )}
        {keputusan !== "TERIMA" && (
          <Field label="Alasan" required error={err.alasan}>
            <Textarea rows={2} maxLength={500} value={alasan} onChange={(e) => setAlasan(e.target.value)} placeholder={keputusan === "TOLAK" ? "mis. kompetensi bedah saraf tidak tersedia" : "mis. tempat tidur ICU penuh, tersedia ±6 jam lagi"} />
          </Field>
        )}
        {keputusan === "TUNDA" && (
          <Field label="Instruksi / kondisi stabilisasi di faskes perujuk" required error={err.stabilisasi}>
            <Textarea rows={3} maxLength={2000} value={stabilisasi} onChange={(e) => setStabilisasi(e.target.value)} placeholder="mis. pertahankan airway, infus RL 20 tpm, pantau TTV tiap 15 menit" />
          </Field>
        )}
        {m.sumber === "TASK" && keputusan === "TUNDA" && <Alert tone="info">Penundaan dikirim sebagai catatan Task; tugas rujukan tetap menunggu keputusan akhir (terima/tolak).</Alert>}
      </div>
    </Modal>
  );
}

function DaftarModal({ m, onClose }: { m: RujukanMasuk; onClose: () => void }) {
  const [v, setV] = useState<{ jenis: "RJ" | "IGD"; unit_id: number | null; dokter_id: number | null; penjamin_id: number | null; no_kartu: string; keluhan_utama: string }>({ jenis: m.tipe_perawatan === "RAWAT_JALAN" ? "RJ" : "IGD", unit_id: null, dokter_id: null, penjamin_id: null, no_kartu: "", keluhan_utama: "" });
  const [kunjunganId, setKunjunganId] = useState<number | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  const aksi = useAksiMasuk();
  const riwayat = useQuery({
    queryKey: ["rujukan", "masuk", "riwayat", m.pasien_id],
    queryFn: () => api.get<{ id: number; no_registrasi: string; jenis: string; waktu_daftar: string; unit_nama: string }[]>(`/pasien/${m.pasien_id}/riwayat`),
    enabled: Boolean(m.pasien_id),
  });
  const daftar = async () => {
    const e: Record<string, string> = {};
    if (!v.unit_id) e.unit_id = "Wajib dipilih";
    if (!v.penjamin_id) e.penjamin_id = "Wajib dipilih";
    if (v.jenis === "RJ" && !v.dokter_id) e.dokter_id = "Dokter wajib untuk rawat jalan";
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      const r = (await aksi.mutateAsync({ path: `/${m.id}/daftar`, body: { ...v, no_kartu: v.no_kartu || null, keluhan_utama: v.keluhan_utama || null } })) as { no_registrasi: string };
      toast.success(`Kunjungan ${r.no_registrasi} terdaftar`);
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  const tautkan = async () => {
    if (!kunjunganId) return setErr({ kunjungan_id: "Pilih kunjungan" });
    try {
      await aksi.mutateAsync({ path: `/${m.id}/tautkan`, body: { kunjungan_id: kunjunganId } });
      toast.success("Rujukan ditautkan ke kunjungan");
      onClose();
    } catch (x) {
      toastGagal(x, { setFields: setErr });
    }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="lg" title="Daftarkan kunjungan dari rujukan" description={`${m.pasien_nama ?? "-"} · rujukan ${m.nomor_rujukan ?? m.task_id ?? ""}`}>
      <div className="space-y-4">
        <FormGrid>
          <Field label="Jenis kunjungan" required>
            <Select value={v.jenis} onChange={(e) => setV({ ...v, jenis: e.target.value as "RJ" | "IGD", unit_id: null })} options={[{ value: "RJ", label: "Rawat jalan" }, { value: "IGD", label: "Gawat darurat" }]} />
          </Field>
          <Field label={v.jenis === "RJ" ? "Poliklinik" : "Unit IGD"} required error={err.unit_id}>
            <Combobox key={v.jenis} endpoint="/master/unit/options" params={{ jenis: v.jenis === "RJ" ? "POLI" : "IGD" }} value={v.unit_id} onChange={(x) => setV({ ...v, unit_id: (x as number) ?? null })} />
          </Field>
          <Field label="Dokter" required={v.jenis === "RJ"} error={err.dokter_id}>
            <Combobox endpoint="/master/nakes/options" params={{ profesi: ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI"] }} value={v.dokter_id} onChange={(x) => setV({ ...v, dokter_id: (x as number) ?? null })} />
          </Field>
          <Field label="Penjamin" required error={err.penjamin_id}>
            <Combobox endpoint="/master/penjamin/options" value={v.penjamin_id} onChange={(x) => setV({ ...v, penjamin_id: (x as number) ?? null })} />
          </Field>
          <Field label="No. kartu penjamin" error={err.no_kartu}>
            <Input value={v.no_kartu} maxLength={30} onChange={(e) => setV({ ...v, no_kartu: e.target.value })} />
          </Field>
          <Field label="Keluhan utama">
            <Input value={v.keluhan_utama} maxLength={500} onChange={(e) => setV({ ...v, keluhan_utama: e.target.value })} />
          </Field>
        </FormGrid>
        <Button icon={<UserPlus />} loading={aksi.isPending} onClick={daftar}>Daftarkan kunjungan</Button>
        <div className="space-y-2 rounded-xl border border-border p-3">
          <p className="text-sm font-semibold">Rawat inap / kunjungan sudah ada</p>
          <p className="text-xs text-muted">Admisi rawat inap dilakukan di menu Rawat Inap (pemilihan bed), lalu tautkan kunjungannya di sini agar Encounter memuat basedOn ServiceRequest rujukan.</p>
          <Field error={err.kunjungan_id}>
            <div className="flex flex-wrap gap-2">
              <Select value={kunjunganId ?? ""} onChange={(e) => setKunjunganId(e.target.value ? Number(e.target.value) : null)} className="min-w-64 flex-1">
                <option value="">— pilih kunjungan pasien —</option>
                {(riwayat.data ?? []).slice(0, 20).map((k) => (
                  <option key={k.id} value={k.id}>{`${k.no_registrasi} · ${k.jenis} · ${k.unit_nama} · ${tanggalSingkat(k.waktu_daftar)}`}</option>
                ))}
              </Select>
              <Button variant="outline" icon={<Link2 />} loading={aksi.isPending} onClick={tautkan}>Tautkan</Button>
            </div>
          </Field>
        </div>
      </div>
    </Modal>
  );
}

function DetailModal({ m, onClose }: { m: RujukanMasuk; onClose: () => void }) {
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Detail rujukan masuk" description={m.nama_perujuk ?? m.org_perujuk ?? undefined}>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div><dt className="text-xs text-muted">Sumber</dt><dd>{m.sumber === "TASK" ? `Task ${m.task_id}` : `ServiceRequest ${m.service_request_id}`}</dd></div>
        <div><dt className="text-xs text-muted">Nomor rujukan</dt><dd className="font-mono">{m.nomor_rujukan ?? "-"}</dd></div>
        <div><dt className="text-xs text-muted">Tipe perawatan</dt><dd>{m.tipe_perawatan ? TIPE[m.tipe_perawatan] : "-"}</dd></div>
        <div><dt className="text-xs text-muted">IHS pasien</dt><dd className="font-mono">{m.pasien_ihs ?? "-"}</dd></div>
        <div className="sm:col-span-2"><dt className="text-xs text-muted">Diagnosis</dt><dd>{(m.diagnosis ?? []).map((d) => d.display ?? d.reference).filter(Boolean).join("; ") || "-"}</dd></div>
        {m.ringkasan?.judul && <div className="sm:col-span-2"><dt className="text-xs text-muted">Rencana rujukan</dt><dd>{m.ringkasan.judul}{m.ringkasan.deskripsi ? ` — ${m.ringkasan.deskripsi}` : ""}</dd></div>}
        {m.ringkasan?.catatan && <div className="sm:col-span-2"><dt className="text-xs text-muted">Catatan</dt><dd>{m.ringkasan.catatan}</dd></div>}
        {m.alasan && <div className="sm:col-span-2"><dt className="text-xs text-muted">Alasan</dt><dd>{m.alasan}</dd></div>}
        {m.stabilisasi && <div className="sm:col-span-2"><dt className="text-xs text-muted">Stabilisasi</dt><dd>{m.stabilisasi}</dd></div>}
        {m.respon_error && <div className="sm:col-span-2"><Alert tone="danger">Respon ke SATUSEHAT gagal: {m.respon_error}</Alert></div>}
        <div><dt className="text-xs text-muted">Encounter.basedOn</dt><dd>{m.encounter_ok_at ? `terverifikasi ${tanggalJam(m.encounter_ok_at)}` : m.kunjungan_id ? "menunggu Encounter/ServiceRequest" : "-"}</dd></div>
      </dl>
    </Modal>
  );
}

function Isi() {
  const { can } = useAuth();
  const [s, set] = useUrlState({ status: "", q: "", page: "1" });
  const { data, isLoading, error, refetch } = useRujukanMasuk({ status: s.status || undefined, q: s.q || undefined, page: Number(s.page) });
  const aksi = useAksiMasuk();
  const [nomor, setNomor] = useState("");
  const [dialog, setDialog] = useState<{ jenis: "TERIMA" | "TOLAK" | "TUNDA" | "DAFTAR" | "DETAIL"; m: RujukanMasuk } | null>(null);
  const boleh = can("satusehat_interop.rujukan_masuk");

  const columns: Column<RujukanMasuk>[] = [
    { key: "waktu", header: "Diterima", cell: (r) => <span className="text-xs">{tanggalJam(r.created_at)}</span> },
    { key: "perujuk", header: "Perujuk", cell: (r) => (<div><p className="font-semibold">{r.nama_perujuk ?? r.org_perujuk ?? "-"}</p><p className="text-xs text-muted">{r.sumber === "TASK" ? "Tugas rujukan" : "Nomor rujukan"} · {r.tipe_perawatan ? TIPE[r.tipe_perawatan] : "-"}</p></div>) },
    {
      key: "pasien",
      header: "Pasien",
      cell: (r) =>
        r.pasien_id ? (
          <Link href={`/pasien/${r.pasien_id}`} className="hover:underline"><p>{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm}{r.no_registrasi ? ` · ${r.no_registrasi}` : ""}</p></Link>
        ) : (
          <span className="text-xs text-warning">Belum cocok (IHS {r.pasien_ihs ?? "-"})</span>
        ),
    },
    { key: "dx", header: "Diagnosis", hideOnMobile: true, cell: (r) => <span className="text-xs">{(r.diagnosis ?? []).map((d) => d.display).filter(Boolean).join("; ") || "-"}</span> },
    { key: "status", header: "Status", cell: (r) => <Badge tone={STATUS_MASUK[r.status].tone} dot>{STATUS_MASUK[r.status].label}</Badge> },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (r) => (
        <div className="flex flex-wrap justify-end gap-1.5">
          <Button size="xs" variant="ghost" icon={<Eye />} aria-label="Detail" onClick={() => setDialog({ jenis: "DETAIL", m: r })} />
          {boleh && (r.status === "BARU" || r.status === "DITUNDA") && (
            <>
              <Button size="xs" variant="outline" icon={<CheckCircle2 />} onClick={() => setDialog({ jenis: "TERIMA", m: r })}>Terima</Button>
              {r.status === "BARU" && <Button size="xs" variant="outline" icon={<Clock />} onClick={() => setDialog({ jenis: "TUNDA", m: r })}>Tunda</Button>}
              <Button size="xs" variant="danger-ghost" icon={<XCircle />} onClick={() => setDialog({ jenis: "TOLAK", m: r })}>Tolak</Button>
            </>
          )}
          {boleh && can("pendaftaran.tambah") && r.status === "DITERIMA" && (
            <Button size="xs" icon={<UserPlus />} onClick={() => setDialog({ jenis: "DAFTAR", m: r })}>Daftarkan</Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Rujukan Masuk SATUSEHAT"
        description="Tugas rujukan dari fasyankes lain (Playbook Rujukan v6.1): terima, tolak beralasan, atau tunda dengan instruksi stabilisasi, lalu bentuk kunjungan."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <LabelFase kode="rujukan" />
            {boleh && (
              <Button
                variant="outline"
                icon={<Download />}
                loading={aksi.isPending && aksi.variables?.path === "/tarik"}
                onClick={async () => {
                  try {
                    const r = (await aksi.mutateAsync({ path: "/tarik" })) as { baru: number };
                    toast.success(`${r.baru} rujukan masuk baru`);
                  } catch (e) {
                    toastGagal(e);
                  }
                }}
              >
                Ambil rujukan masuk
              </Button>
            )}
          </div>
        }
      />
      {boleh && (
        <Card className="mb-4">
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Cari dengan Nomor Rujukan Nasional / Rujuk Balik" className="min-w-64 flex-1">
              <Input value={nomor} maxLength={64} onChange={(e) => setNomor(e.target.value)} placeholder="Nomor dari pasien / surat rujukan" />
            </Field>
            <Button
              icon={<Search />}
              disabled={nomor.trim().length < 4}
              loading={aksi.isPending && aksi.variables?.path === "/cari"}
              onClick={async () => {
                try {
                  await aksi.mutateAsync({ path: "/cari", body: { nomor: nomor.trim() } });
                  toast.success("Rujukan ditemukan & masuk ke daftar");
                  setNomor("");
                } catch (e) {
                  toastGagal(e);
                }
              }}
            >
              Cari
            </Button>
          </div>
        </Card>
      )}
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="Perujuk, nomor, pasien" />
          <Select value={s.status} onChange={(e) => set({ status: e.target.value, page: "1" })} className="w-48">
            <option value="">Semua status</option>
            {Object.entries(STATUS_MASUK).map(([k, x]) => (
              <option key={k} value={k}>{x.label}</option>
            ))}
          </Select>
        </div>
        <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} empty={<EmptyState title="Belum ada rujukan masuk" description="Tekan “Ambil rujukan masuk” atau cari dengan nomor rujukan." />} />
        <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
      </Card>
      {dialog?.jenis === "DETAIL" && <DetailModal m={dialog.m} onClose={() => setDialog(null)} />}
      {dialog && ["TERIMA", "TOLAK", "TUNDA"].includes(dialog.jenis) && <KeputusanModal m={dialog.m} keputusan={dialog.jenis as "TERIMA" | "TOLAK" | "TUNDA"} onClose={() => setDialog(null)} />}
      {dialog?.jenis === "DAFTAR" && <DaftarModal m={dialog.m} onClose={() => setDialog(null)} />}
    </>
  );
}

export function RujukanMasukPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <Isi />
    </Suspense>
  );
}
