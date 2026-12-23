"use client";

/**
 * CEK JAMINAN — sebelum pelayanan: apakah pasien dijamin kontrak penjamin,
 * tingkat pesertanya, plafon, dan apakah perlu surat jaminan (GL).
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, ShieldCheck, XCircle } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { rupiah, tanggalSingkat, toInputDate } from "@/lib/format";
import { Card, DescList, PageHeader } from "@/components/ui/card";
import { Combobox } from "@/components/ui/combobox";
import { Field, FormGrid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { PENJAMIN_KONTRAK } from "./api";

type HasilCek = {
  penjamin: { id: number; nama: string; jenis: string };
  dijamin: boolean;
  alasan: string | null;
  kontrak?: { id: number; no_kontrak: string; nama: string; berlaku_sampai: string; wajib_jaminan: boolean };
  peserta?: { id: number; no_peserta: string | null; hubungan: string } | null;
  tingkat?: { kode: string; nama: string } | null;
  plafon_kunjungan?: number | null;
  sisa_plafon_tahunan?: number | null;
};

export function CekJaminanPage() {
  const [pasienId, setPasienId] = useState<number | null>(null);
  const [penjaminId, setPenjaminId] = useState<number | null>(null);
  const [tgl, setTgl] = useState(toInputDate());
  const { data, isFetching, error } = useQuery({
    queryKey: ["kontrak", "cek", pasienId, penjaminId, tgl],
    queryFn: ({ signal }) => api.get<HasilCek>("/kontrak/cek-jaminan", { pasien_id: pasienId!, penjamin_id: penjaminId!, tanggal: tgl }, signal),
    enabled: Boolean(pasienId && penjaminId),
  });

  return (
    <>
      <PageHeader title="Cek Jaminan" description="Pastikan kepesertaan & sisa plafon pasien asuransi/perusahaan sebelum pelayanan." />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,26rem)_1fr]">
        <Card>
          <FormGrid cols={1}>
            <Field label="Pasien" required>
              <Combobox endpoint="/pasien/options" value={pasienId} onChange={(v) => setPasienId(v as number | null)} placeholder="Cari No. RM / nama / NIK" minChars={2} />
            </Field>
            <Field label="Penjamin" required>
              <Combobox endpoint="/master/penjamin/options" params={PENJAMIN_KONTRAK} value={penjaminId} onChange={(v) => setPenjaminId(v as number | null)} placeholder="Pilih asuransi / perusahaan" />
            </Field>
            <Field label="Tanggal pelayanan">
              <Input type="date" value={tgl} onChange={(e) => setTgl(e.target.value)} />
            </Field>
          </FormGrid>
        </Card>

        <Card>
          {!pasienId || !penjaminId ? (
            <EmptyState icon={<ShieldCheck />} title="Pilih pasien & penjamin" description="Hasil pengecekan tampil di sini." />
          ) : isFetching && !data ? (
            <Spinner />
          ) : error ? (
            <Alert tone="danger">{errorMessage(error)}</Alert>
          ) : data ? (
            <div className="space-y-5">
              <div className="flex items-center gap-4">
                {data.dijamin ? <CheckCircle2 className="size-12 shrink-0 text-success" /> : <XCircle className="size-12 shrink-0 text-danger" />}
                <div>
                  <p className="text-lg font-bold">{data.dijamin ? "Dijamin" : "Tidak dijamin"}</p>
                  <p className="text-sm text-muted">{data.penjamin.nama}</p>
                </div>
              </div>
              {data.alasan && <Alert tone="warning">{data.alasan}</Alert>}
              {data.kontrak && (
                <>
                  <DescList
                    items={[
                      { label: "Kontrak", value: `${data.kontrak.nama} (${data.kontrak.no_kontrak})` },
                      { label: "Berlaku sampai", value: tanggalSingkat(data.kontrak.berlaku_sampai) },
                      { label: "No. peserta", value: data.peserta?.no_peserta ?? "-" },
                      { label: "Tingkat", value: data.tingkat ? <Badge tone="info">{data.tingkat.nama}</Badge> : "-" },
                      { label: "Plafon per kunjungan", value: data.plafon_kunjungan ? rupiah(data.plafon_kunjungan) : "Tanpa batas" },
                      { label: "Sisa plafon tahun ini", value: data.sisa_plafon_tahunan != null ? <b className={data.sisa_plafon_tahunan <= 0 ? "text-danger" : undefined}>{rupiah(data.sisa_plafon_tahunan)}</b> : "Tanpa batas" },
                    ]}
                  />
                  {data.kontrak.wajib_jaminan && <Alert tone="info" title="Wajib surat jaminan (GL)">Minta surat jaminan dari penjamin dan unggah di halaman kontrak sebelum tindakan besar / rawat inap.</Alert>}
                </>
              )}
            </div>
          ) : null}
        </Card>
      </div>
    </>
  );
}
