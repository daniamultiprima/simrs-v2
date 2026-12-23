"use client";

/**
 * PASIEN TANPA NIK DI MPI SATUSEHAT (N2-13) — WNA (paspor/KITAS), pasien tak dikenal, bayi tanpa NIK.
 * Metode MPI resmi yang terdokumentasi publik hanya NIK & NIK ibu (bayi): SIMRS tidak mengarang
 * identifier paspor & tidak mencari berdasarkan nama. Data pasien ini DITAHAN (tidak dikirim) dan
 * ditandai di sini; petugas mencatat tindak lanjut, mencari IHS (bayi/NIK), atau mengisi IHS Number
 * yang diperoleh dari kanal resmi SATUSEHAT (diverifikasi ke server sebelum disimpan).
 */
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { ClipboardCheck, Search } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Alert } from "@/components/ui/feedback";
import { STATUS_TL, useTanpaNik, type StatusTl, type TanpaNikRow } from "./b1-api";
import { useSsMutation, type IhsPasienHasil } from "./api";

const hariLalu = (n: number) => toInputDate(new Date(Date.now() - n * 86_400_000));
const KATEGORI = [
  { value: "", label: "Semua tanpa NIK" },
  { value: "WNA", label: "WNA (paspor/KITAS)" },
  { value: "TANPA_IDENTITAS", label: "Tanpa identitas / tak dikenal" },
  { value: "BAYI", label: "Bayi tanpa NIK" },
  { value: "NIK", label: "Ber-NIK tetapi IHS belum ditemukan" },
];
const TONE: Record<string, "danger" | "warning" | "info" | "neutral"> = { WNA: "info", TANPA_IDENTITAS: "danger", BAYI: "warning", NIK: "warning" };
const RE_IHS = /^[A-Za-z0-9\-.]{1,64}$/;

function TindakLanjutModal({ row, onClose }: { row: TanpaNikRow; onClose: () => void }) {
  const { can } = useAuth();
  const [status, setStatus] = useState<StatusTl>(row.tindak_lanjut?.status ?? "PERLU_TINDAK_LANJUT");
  const [catatan, setCatatan] = useState(row.tindak_lanjut?.catatan ?? "");
  const [ihs, setIhs] = useState("");
  const [galat, setGalat] = useState<Record<string, string>>({});
  const simpan = useSsMutation((b: { status: StatusTl; catatan: string | null }) => api.put(`/satusehat/pasien-tanpa-nik/${row.pasien_id}`, b));
  const isiIhs = useSsMutation((ihsNumber: string) => api.put<{ ihs_number: string; pesan: string }>(`/satusehat/pasien/${row.pasien_id}/ihs`, { ihs_number: ihsNumber }));

  const submit = async () => {
    if (catatan.length > 500) return setGalat({ catatan: "Maksimal 500 karakter" });
    setGalat({});
    try {
      await simpan.mutateAsync({ status, catatan: catatan.trim() || null });
      toast.success("Tindak lanjut tersimpan");
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setGalat });
    }
  };
  const submitIhs = async () => {
    if (!RE_IHS.test(ihs.trim())) return setGalat({ ihs_number: "Format IHS Number tidak valid" });
    setGalat({});
    try {
      const r = await isiIhs.mutateAsync(ihs.trim());
      toast.success(r.pesan);
      onClose();
    } catch (e) {
      toastGagal(e, { setFields: setGalat });
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Tindak lanjut — ${row.nama}`}
      description={`RM ${row.no_rm} · ${row.kategori_label}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Tutup
          </Button>
          <Button icon={<ClipboardCheck />} loading={simpan.isPending} onClick={submit}>
            Simpan tindak lanjut
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {row.alasan && <Alert tone="warning">{row.alasan}</Alert>}
        <Field label="Status tindak lanjut" required>
          <Select value={status} onChange={(e) => setStatus(e.target.value as StatusTl)} options={Object.entries(STATUS_TL).map(([value, label]) => ({ value, label }))} />
        </Field>
        <Field label="Catatan" error={galat.catatan} hint="Mis. nomor tiket helpdesk SATUSEHAT atau alasan tidak dapat dikirim. Jangan menulis nomor paspor/identitas.">
          <Textarea rows={3} value={catatan} maxLength={500} onChange={(e) => setCatatan(e.target.value)} invalid={Boolean(galat.catatan)} />
        </Field>
        {can("satusehat.mapping", "pasien.ubah") && (
          <div className="space-y-2 rounded-xl border border-border p-3">
            <p className="text-sm font-semibold">IHS Number dari kanal resmi SATUSEHAT</p>
            <p className="text-xs text-muted">Diverifikasi ke SATUSEHAT (GET Patient) sebelum disimpan. Setelah tersimpan, Encounter & data klinis yang tertahan ikut terkirim saat dikirim ulang.</p>
            <Field error={galat.ihs_number}>
              <div className="flex gap-2">
                <Input value={ihs} onChange={(e) => setIhs(e.target.value)} placeholder="mis. P02478375538" invalid={Boolean(galat.ihs_number)} maxLength={64} />
                <Button variant="outline" loading={isiIhs.isPending} disabled={!ihs.trim()} onClick={submitIhs}>
                  Simpan IHS
                </Button>
              </div>
            </Field>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function PasienTanpaNikPage() {
  const { can } = useAuth();
  const today = toInputDate();
  const [s, set] = useUrlState({ dari: hariLalu(89), sampai: today, kategori: "", q: "", page: "1" });
  const { data, isLoading, error, refetch } = useTanpaNik({ dari: s.dari, sampai: s.sampai, kategori: s.kategori, q: s.q, page: Number(s.page) });
  const [aktif, setAktif] = useState<TanpaNikRow | null>(null);
  const cari = useSsMutation((id: number) => api.post<IhsPasienHasil>(`/satusehat/pasien/${id}/ihs`));
  const bisaUbah = can("satusehat.mapping", "pasien.ubah");

  const columns: Column<TanpaNikRow>[] = [
    {
      key: "pasien",
      header: "Pasien",
      cell: (r) => (
        <Link href={`/pasien/${r.pasien_id}`} className="block hover:underline">
          <p className="font-semibold">{r.nama}</p>
          <p className="text-xs text-muted">
            RM {r.no_rm} · {r.jenis_kelamin} · lahir {tanggal(r.tanggal_lahir)}
            {r.kewarganegaraan ? ` · ${r.kewarganegaraan}` : ""}
            {r.jenis_identitas_lain ? ` · ${r.jenis_identitas_lain}` : ""}
          </p>
        </Link>
      ),
    },
    {
      key: "kategori",
      header: "Kategori & alasan",
      cell: (r) => (
        <div className="max-w-lg space-y-1">
          <Badge tone={TONE[r.kategori] ?? "neutral"}>{r.kategori_label}</Badge>
          {r.alasan && <p className="text-xs text-muted">{r.alasan}</p>}
        </div>
      ),
    },
    { key: "kunjungan", header: "Kunjungan", hideOnMobile: true, cell: (r) => <span className="text-xs">{r.jumlah_kunjungan}× · terakhir {r.kunjungan_terakhir ? tanggalJam(r.kunjungan_terakhir) : "-"}</span> },
    {
      key: "tl",
      header: "Tindak lanjut",
      cell: (r) =>
        r.tindak_lanjut ? (
          <div className="text-xs">
            <Badge tone={r.tindak_lanjut.status === "SELESAI" ? "success" : r.tindak_lanjut.status === "TIDAK_DAPAT_DIKIRIM" ? "neutral" : "warning"}>{STATUS_TL[r.tindak_lanjut.status]}</Badge>
            {r.tindak_lanjut.catatan && <p className="mt-1 text-muted">{r.tindak_lanjut.catatan}</p>}
          </div>
        ) : (
          <Badge tone="warning">Belum</Badge>
        ),
    },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (r) => (
        <div className="flex flex-wrap justify-end gap-1.5">
          {r.otomatis && can("satusehat.mapping", "satusehat.kirim", "pasien.ubah") && (
            <Button
              size="xs"
              variant="outline"
              icon={<Search />}
              loading={cari.isPending && cari.variables === r.pasien_id}
              disabled={cari.isPending}
              onClick={async () => {
                try {
                  const x = await cari.mutateAsync(r.pasien_id);
                  if (x.ihs_number) toast.success(x.pesan);
                  else toast.info(x.pesan);
                } catch (e) {
                  toastGagal(e);
                }
              }}
            >
              Cari IHS
            </Button>
          )}
          {bisaUbah && (
            <Button size="xs" variant="outline" icon={<ClipboardCheck />} onClick={() => setAktif(r)}>
              Tindak lanjut
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader title="Pasien tanpa NIK (MPI)" description="Pasien yang belum memiliki IHS Number SATUSEHAT karena tidak ber-NIK — datanya ditahan, tidak dikirim dengan identitas yang salah." />
      <Alert tone="info" className="mb-5" title="Penanganan aman">
        MPI SATUSEHAT yang terdokumentasi publik hanya mendukung NIK dan NIK ibu (bayi). Untuk WNA/pasien tak dikenal, lengkapi NIK bila sudah diketahui (IHS dicari otomatis), atau ajukan ke SATUSEHAT lalu isi IHS
        Number resmi. Kunjungan pasien ini tercatat sebagai kekurangan di dashboard Kepatuhan.
      </Alert>
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => set({ q, page: "1" })} placeholder="Nama / No. RM" />
          <Field label="Berkunjung dari">
            <Input type="date" value={s.dari} max={s.sampai} onChange={(e) => set({ dari: e.target.value, page: "1" })} />
          </Field>
          <Field label="Sampai">
            <Input type="date" value={s.sampai} min={s.dari} max={today} onChange={(e) => set({ sampai: e.target.value, page: "1" })} />
          </Field>
          <Select value={s.kategori} options={KATEGORI} onChange={(e) => set({ kategori: e.target.value, page: "1" })} className="w-64" aria-label="Kategori" />
        </div>
        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(r) => r.pasien_id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
        />
        <Pagination meta={data?.meta} onPageChange={(p) => set({ page: String(p) })} className="border-t border-border" />
      </Card>
      {aktif && <TindakLanjutModal row={aktif} onClose={() => setAktif(null)} />}
    </>
  );
}

