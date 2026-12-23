"use client";

/**
 * DATA KELAHIRAN → AKTA KELAHIRAN DIGITAL (N2-11). Melengkapi catatan kelahiran (RME → KIA & KB) dengan data
 * ibu/ayah/pelapor/saksi ber-NIK, golongan darah, anak ke-, dokumen SKL dll., lalu dikirim ke SATUSEHAT
 * (RelatedPerson, Observation, DocumentReference, Task akta — Playbook Data Kelahiran v1.0, masih SANDBOX:
 * use case nonaktif bawaan). Nomor transaksi akta diambil dengan "Sinkron status akta".
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { FileUp, RefreshCw, Save, Send, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field, FormGrid, FormSection } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Alert, Spinner } from "@/components/ui/feedback";
import { STATUS_ANTRIAN, type StatusAntrian } from "@/features/satusehat/api";
import { NikInput, NoKkInput, TeleponInput } from "@/components/ui/standar-input";

type Pihak = { nik: string | null; nama: string | null; tanggal_lahir: string | null; no_hp: string | null; email: string | null };
type Row = {
  id: number; kunjungan_id: number; urutan: number; waktu_lahir: string; jenis_kelamin: string; berat_lahir_gram: number | null; bayi_pasien_id: number | null;
  ibu_nama: string; ibu_no_rm: string; bayi_nama: string | null; bayi_no_rm: string | null; bayi_ihs: string | null; no_registrasi: string;
  akta_status: "DRAF" | "SIAP" | null; task_resource_id: string | null; task_status: string | null; task_nomor_transaksi: string | null; satusehat_status: StatusAntrian | null; umur_hari: number;
};
type Akta = {
  status: "DRAF" | "SIAP"; pihak: { ibu: Pihak | null; ayah: Pihak | null; pelapor: Pihak | null; saksi: Pihak[] }; tanggal_lapor: string | null; no_kk: string | null;
  nama_kepala_keluarga: string | null; hubungan_keluarga: string | null; agama_bayi: string | null; lokasi_persalinan: string; anak_ke: number | null;
  golongan_darah: string | null; rhesus: string | null; tanggal_perkawinan: string | null; task_id?: string | null; task_status?: string | null; task_nomor_transaksi?: string | null;
  task_business_status?: string | null; task_sinkron_at?: string | null;
};
type Detail = {
  kelahiran: Row; akta: Akta | null; prafill: { pihak: Akta["pihak"]; lokasi_persalinan: string; anak_ke: number | null };
  dokumen: Record<"SKL" | "BUKU_NIKAH" | "SURAT_KUASA", { id: number; nama_asli: string; ukuran: number } | null>; terkunci: boolean;
  satusehat: { status: StatusAntrian; last_error: string | null; prasyarat: string[] | null } | null;
  opsi: { agama: Record<string, string>; hubungan_keluarga: Record<string, string>; lokasi_persalinan: Record<string, string> };
};
const kosong = (): Pihak => ({ nik: null, nama: null, tanggal_lahir: null, no_hp: null, email: null });
const DOK: [keyof Detail["dokumen"], string][] = [["SKL", "Surat Keterangan Lahir (wajib)"], ["BUKU_NIKAH", "Buku nikah"], ["SURAT_KUASA", "Surat kuasa"]];
const opsiDari = (r: Record<string, string>) => Object.entries(r).map(([value, label]) => ({ value, label }));

function PihakForm({ judul, nilai, onChange, err, prefix, dis, wajib }: { judul: string; nilai: Pihak | null; onChange: (p: Pihak) => void; err: Record<string, string>; prefix: string; dis: boolean; wajib?: boolean }) {
  const p = nilai ?? kosong();
  const set = (k: keyof Pihak, v: string) => onChange({ ...p, [k]: v.trim() === "" ? null : v });
  return (
    <FormSection title={judul}>
      <FormGrid cols={3}>
        <Field label="NIK" required={wajib} error={err[`${prefix}.nik`]}><NikInput value={p.nik ?? ""} disabled={dis} onChange={(v) => set("nik", v)} invalid={Boolean(err[`${prefix}.nik`])} /></Field>
        <Field label="Nama lengkap" required={wajib} error={err[`${prefix}.nama`]}><Input maxLength={150} value={p.nama ?? ""} disabled={dis} onChange={(e) => set("nama", e.target.value)} /></Field>
        <Field label="Tanggal lahir" error={err[`${prefix}.tanggal_lahir`]}><Input type="date" value={p.tanggal_lahir ?? ""} disabled={dis} onChange={(e) => set("tanggal_lahir", e.target.value)} /></Field>
        <Field label="No. HP" error={err[`${prefix}.no_hp`]}><TeleponInput value={p.no_hp ?? ""} disabled={dis} onChange={(v) => set("no_hp", v)} invalid={Boolean(err[`${prefix}.no_hp`])} /></Field>
        <Field label="Email" error={err[`${prefix}.email`]}><Input type="email" maxLength={120} value={p.email ?? ""} disabled={dis} onChange={(e) => set("email", e.target.value)} /></Field>
      </FormGrid>
    </FormSection>
  );
}

function AktaModal({ id, onClose }: { id: number; onClose: () => void }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["kelahiran-akta", id], queryFn: () => api.get<Detail>(`/kia/kelahiran/${id}/akta`) });
  const [a, setA] = useState<Akta | null>(null);
  const [err, setErr] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!q.data || a) return;
    const d = q.data;
    setA(
      d.akta ?? {
        status: "DRAF", pihak: { ibu: d.prafill.pihak.ibu, ayah: d.prafill.pihak.ayah, pelapor: null, saksi: [] }, tanggal_lapor: null, no_kk: null, nama_kepala_keluarga: null,
        hubungan_keluarga: "CHILD", agama_bayi: null, lokasi_persalinan: d.prafill.lokasi_persalinan, anak_ke: null, golongan_darah: null, rhesus: null, tanggal_perkawinan: null,
      },
    );
  }, [q.data, a]);
  const segar = () => qc.invalidateQueries({ queryKey: ["kelahiran-akta"] });
  const simpan = useMutation({ mutationFn: (b: Akta) => api.put(`/kia/kelahiran/${id}/akta`, b), onSuccess: segar });
  const unggah = useMutation({ mutationFn: ({ jenis, file }: { jenis: string; file: File }) => { const fd = new FormData(); fd.append("file", file); return api.upload(`/kia/kelahiran/${id}/akta/dokumen/${jenis}`, fd); }, onSuccess: segar });
  const hapusDok = useMutation({ mutationFn: (jenis: string) => api.delete(`/kia/kelahiran/${id}/akta/dokumen/${jenis}`), onSuccess: segar });
  const kirim = useMutation({ mutationFn: () => api.post<{ pesan: string }>(`/kia/kelahiran/${id}/akta/kirim`), onSuccess: segar });
  const sinkron = useMutation({ mutationFn: () => api.post<{ nomor_transaksi: string | null; status: string | null }>(`/kia/kelahiran/${id}/akta/sinkron`), onSuccess: segar });

  const d = q.data;
  const dis = !can("rme.tulis") || Boolean(d?.terkunci);
  const submit = async (status: "DRAF" | "SIAP") => {
    if (!a) return;
    setErr({});
    try {
      const b = { ...a, status, tanggal_lapor: a.tanggal_lapor ? a.tanggal_lapor.replace("T", " ") : null, pihak: { ...a.pihak, saksi: a.pihak.saksi.filter((s) => s && (s.nik || s.nama)) } };
      await simpan.mutateAsync(b);
      toast.success(status === "SIAP" ? "Data akta siap & diantrekan ke SATUSEHAT" : "Draf data akta tersimpan");
      setA({ ...a, status });
    } catch (e) {
      toastGagal(e, { setFields: setErr });
    }
  };
  const ubah = (patch: Partial<Akta>) => setA((x) => (x ? { ...x, ...patch } : x));
  const saksi = (i: number) => a?.pihak.saksi[i] ?? null;
  const setSaksi = (i: number, p: Pihak) => a && ubah({ pihak: { ...a.pihak, saksi: [0, 1].map((j) => (j === i ? p : a.pihak.saksi[j] ?? kosong())) } });

  return (
    <Modal
      open
      size="xl"
      onOpenChange={(o) => !o && onClose()}
      title={d ? `Data akta — ${d.kelahiran.bayi_nama ?? `Bayi ke-${d.kelahiran.urutan}`}` : "Data akta kelahiran"}
      description={d ? `Ibu ${d.kelahiran.ibu_nama} (RM ${d.kelahiran.ibu_no_rm}) · lahir ${tanggalJam(d.kelahiran.waktu_lahir)}` : undefined}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Tutup</Button>
          {!dis && <Button variant="outline" icon={<Save />} loading={simpan.isPending} onClick={() => submit("DRAF")}>Simpan draf</Button>}
          {!dis && <Button icon={<Send />} loading={simpan.isPending} onClick={() => submit("SIAP")}>Tandai siap kirim</Button>}
        </>
      }
    >
      {q.isLoading || !a || !d ? (
        <Spinner label="Memuat…" />
      ) : (
        <div className="space-y-5">
          {d.terkunci && <Alert tone="info">Permintaan akta sudah terkirim ke SATUSEHAT — data terkunci.</Alert>}
          {!d.kelahiran.bayi_pasien_id && (
            <Alert tone="warning">
              Bayi belum didaftarkan sebagai pasien — daftarkan dulu lewat RME kunjungan persalinan ibu → tab KIA &amp; KB → kartu Kelahiran → “Daftarkan bayi” sebelum data akta dapat dikirim.{" "}
              <Link href={`/kunjungan/${d.kelahiran.kunjungan_id}?tab=kia`} className="font-semibold underline">Buka kunjungan ibu</Link>
            </Alert>
          )}
          {d.satusehat && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              Status kirim: <Badge tone={STATUS_ANTRIAN[d.satusehat.status].tone}>{STATUS_ANTRIAN[d.satusehat.status].label}</Badge>
              {d.akta?.task_nomor_transaksi && <span>· Nomor transaksi <b className="font-mono">{d.akta.task_nomor_transaksi}</b></span>}
              {d.akta?.task_status && <span className="text-muted">· Task {d.akta.task_status}{d.akta.task_business_status ? ` (${d.akta.task_business_status})` : ""}</span>}
              {can("satusehat.kirim") && !d.terkunci && a.status === "SIAP" && <Button size="xs" variant="outline" icon={<Send />} loading={kirim.isPending} onClick={async () => { try { toast.success((await kirim.mutateAsync()).pesan); } catch (e) { toastGagal(e); } }}>Kirim sekarang</Button>}
              {can("satusehat.kirim") && d.terkunci && <Button size="xs" variant="outline" icon={<RefreshCw />} loading={sinkron.isPending} onClick={async () => { try { const r = await sinkron.mutateAsync(); toast.success(r.nomor_transaksi ? `Nomor transaksi ${r.nomor_transaksi}` : `Status Task: ${r.status ?? "-"}`); } catch (e) { toastGagal(e); } }}>Sinkron status akta</Button>}
            </div>
          )}
          {(d.satusehat?.prasyarat ?? []).length > 0 && <Alert tone="warning" title="Kekurangan data"><ul className="list-disc pl-4">{d.satusehat!.prasyarat!.map((m) => <li key={m}>{m}</li>)}</ul></Alert>}
          <PihakForm judul="Ibu" nilai={a.pihak.ibu} onChange={(p) => ubah({ pihak: { ...a.pihak, ibu: p } })} err={err} prefix="pihak.ibu" dis={dis} wajib />
          <PihakForm judul="Ayah (bila ada)" nilai={a.pihak.ayah} onChange={(p) => ubah({ pihak: { ...a.pihak, ayah: p } })} err={err} prefix="pihak.ayah" dis={dis} />
          <PihakForm judul="Pelapor" nilai={a.pihak.pelapor} onChange={(p) => ubah({ pihak: { ...a.pihak, pelapor: p } })} err={err} prefix="pihak.pelapor" dis={dis} wajib />
          <PihakForm judul="Saksi 1" nilai={saksi(0)} onChange={(p) => setSaksi(0, p)} err={err} prefix="pihak.saksi.0" dis={dis} wajib />
          <PihakForm judul="Saksi 2" nilai={saksi(1)} onChange={(p) => setSaksi(1, p)} err={err} prefix="pihak.saksi.1" dis={dis} />
          <FormSection title="Data kelahiran & keluarga">
            <FormGrid cols={3}>
              <Field label="Tanggal & jam lapor" required error={err.tanggal_lapor}><Input type="datetime-local" value={(a.tanggal_lapor ?? "").slice(0, 16).replace(" ", "T")} disabled={dis} onChange={(e) => ubah({ tanggal_lapor: e.target.value || null })} /></Field>
              <Field label="Lokasi persalinan" error={err.lokasi_persalinan}><Select value={a.lokasi_persalinan} disabled={dis} options={opsiDari(d.opsi.lokasi_persalinan)} onChange={(e) => ubah({ lokasi_persalinan: e.target.value })} /></Field>
              <Field label="Anak ke-" error={err.anak_ke}><Input type="number" min={1} max={20} value={a.anak_ke ?? ""} disabled={dis} onChange={(e) => ubah({ anak_ke: e.target.value ? Number(e.target.value) : null })} /></Field>
              <Field label="Golongan darah" error={err.golongan_darah}><Select value={a.golongan_darah ?? ""} disabled={dis} placeholder="Belum diperiksa" options={["A", "B", "O", "AB"].map((v) => ({ value: v, label: v }))} onChange={(e) => ubah({ golongan_darah: e.target.value || null })} /></Field>
              <Field label="Rhesus" error={err.rhesus}><Select value={a.rhesus ?? ""} disabled={dis || !a.golongan_darah} placeholder="-" options={[{ value: "POS", label: "Positif (+)" }, { value: "NEG", label: "Negatif (−)" }]} onChange={(e) => ubah({ rhesus: e.target.value || null })} /></Field>
              <Field label="Agama bayi" error={err.agama_bayi}><Select value={a.agama_bayi ?? ""} disabled={dis} placeholder="—" options={opsiDari(d.opsi.agama)} onChange={(e) => ubah({ agama_bayi: e.target.value || null })} /></Field>
              <Field label="No. Kartu Keluarga" error={err.no_kk}><NoKkInput value={a.no_kk ?? ""} disabled={dis} onChange={(v) => ubah({ no_kk: v || null })} invalid={Boolean(err.no_kk)} /></Field>
              <Field label="Nama kepala keluarga" error={err.nama_kepala_keluarga}><Input maxLength={150} value={a.nama_kepala_keluarga ?? ""} disabled={dis} onChange={(e) => ubah({ nama_kepala_keluarga: e.target.value || null })} /></Field>
              <Field label="Status bayi dalam keluarga" error={err.hubungan_keluarga}><Select value={a.hubungan_keluarga ?? ""} disabled={dis} placeholder="—" options={opsiDari(d.opsi.hubungan_keluarga)} onChange={(e) => ubah({ hubungan_keluarga: e.target.value || null })} /></Field>
              <Field label="Tanggal perkawinan" error={err.tanggal_perkawinan}><Input type="date" value={a.tanggal_perkawinan ?? ""} max={toInputDate()} disabled={dis} onChange={(e) => ubah({ tanggal_perkawinan: e.target.value || null })} /></Field>
            </FormGrid>
          </FormSection>
          <FormSection title="Dokumen pendukung" description="PDF/JPG/PNG maks. 3 MB — dikirim sebagai DocumentReference.">
            {err.skl && <Alert tone="danger" className="mb-2">{err.skl}</Alert>}
            <div className="space-y-2">
              {DOK.map(([jenis, label]) => {
                const dok = d.dokumen[jenis];
                return (
                  <div key={jenis} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-2 text-sm">
                    <span>{label}: {dok ? <a className="text-primary-700 underline" href={`/api/v1/kia/kelahiran/${id}/akta/dokumen/${jenis}`} target="_blank" rel="noreferrer">{dok.nama_asli}</a> : <span className="text-muted">belum diunggah</span>}</span>
                    {!dis && (
                      <span className="flex gap-1.5">
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs font-semibold hover:bg-primary-soft">
                          <FileUp className="size-3.5" /> {dok ? "Ganti" : "Unggah"}
                          <input type="file" accept="application/pdf,image/png,image/jpeg" className="hidden" onChange={async (e) => {
                            const file = e.target.files?.[0];
                            e.target.value = "";
                            if (!file) return;
                            if (file.size > 3 * 1024 * 1024) return toast.error("Ukuran berkas maksimal 3 MB");
                            try { await unggah.mutateAsync({ jenis, file }); toast.success("Dokumen terunggah"); } catch (x) { toastGagal(x); }
                          }} />
                        </label>
                        {dok && <Button size="xs" variant="outline" icon={<Trash2 />} loading={hapusDok.isPending} onClick={async () => { try { await hapusDok.mutateAsync(jenis); toast.success("Dokumen dihapus"); } catch (x) { toastGagal(x); } }}>Hapus</Button>}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </FormSection>
        </div>
      )}
    </Modal>
  );
}

const hariLalu = (n: number) => toInputDate(new Date(Date.now() - n * 86_400_000));

export function KelahiranAktaPage() {
  const [s, set] = useUrlState({ dari: hariLalu(60), sampai: toInputDate(), status: "", q: "", page: "1" });
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["kelahiran-akta", "list", s],
    queryFn: () => api.list<Row>("/kia/kelahiran-akta", { dari: s.dari, sampai: s.sampai, status: s.status || undefined, q: s.q || undefined, page: Number(s.page), limit: 20 }),
    placeholderData: keepPreviousData,
  });
  const [aktif, setAktif] = useState<number | null>(null);
  const columns: Column<Row>[] = [
    { key: "bayi", header: "Bayi", cell: (r) => <div><p className="font-semibold">{r.bayi_nama ?? `Bayi ke-${r.urutan} (belum terdaftar)`}</p><p className="text-xs text-muted">{r.bayi_no_rm ? `RM ${r.bayi_no_rm} · ` : ""}{r.jenis_kelamin} · {r.berat_lahir_gram ?? "-"} g{!r.bayi_ihs && r.bayi_pasien_id ? " · belum ber-IHS" : ""}</p></div> },
    { key: "ibu", header: "Ibu", cell: (r) => <span className="text-sm">{r.ibu_nama} <span className="text-xs text-muted">RM {r.ibu_no_rm}</span></span> },
    { key: "lahir", header: "Lahir", hideOnMobile: true, cell: (r) => <span className="text-xs">{tanggalJam(r.waktu_lahir)}{r.umur_hari > 60 && !r.task_resource_id ? <Badge tone="danger" className="ml-1">&gt; 60 hari</Badge> : null}</span> },
    { key: "akta", header: "Data akta", cell: (r) => <Badge tone={r.akta_status === "SIAP" ? "success" : r.akta_status === "DRAF" ? "warning" : "neutral"}>{r.akta_status ?? "Belum diisi"}</Badge> },
    { key: "ss", header: "SATUSEHAT", cell: (r) => (r.task_nomor_transaksi ? <span className="font-mono text-xs">{r.task_nomor_transaksi}</span> : r.satusehat_status ? <Badge tone={STATUS_ANTRIAN[r.satusehat_status].tone}>{STATUS_ANTRIAN[r.satusehat_status].label}</Badge> : <span className="text-xs text-muted">-</span>) },
  ];
  return (
    <>
      <PageHeader title="Data Kelahiran → Akta" description="Lengkapi data pelaporan kelahiran (UU 24/2013: dilaporkan ≤ 60 hari) untuk penerbitan akta kelahiran digital lewat SATUSEHAT–SIAK." />
      <Alert tone="info" className="mb-4">Playbook Data Kelahiran v1.0 masih di lingkungan Sandbox — kiriman aktif setelah use case “Data Kelahiran” diaktifkan di SATUSEHAT → Use Case Program.</Alert>
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="Nama / No. RM ibu atau bayi" />
          <Field label="Lahir dari"><Input type="date" value={s.dari} max={s.sampai} onChange={(e) => set({ dari: e.target.value, page: "1" })} /></Field>
          <Field label="Sampai"><Input type="date" value={s.sampai} min={s.dari} onChange={(e) => set({ sampai: e.target.value, page: "1" })} /></Field>
          <Select className="w-48" aria-label="Status" value={s.status} onChange={(e) => set({ status: e.target.value, page: "1" })} options={[{ value: "", label: "Semua status" }, { value: "BELUM", label: "Belum diisi" }, { value: "DRAF", label: "Draf" }, { value: "SIAP", label: "Siap kirim" }, { value: "TERKIRIM", label: "Terkirim" }]} />
        </div>
        <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} onRowClick={(r) => setAktif(r.id)} empty="Belum ada kelahiran hidup pada periode ini" />
        <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
      </Card>
      {aktif && <AktaModal id={aktif} onClose={() => setAktif(null)} />}
    </>
  );
}
