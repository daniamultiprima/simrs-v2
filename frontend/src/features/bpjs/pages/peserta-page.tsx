"use client";

/**
 * KEPESERTAAN — cek status peserta (NIK / No. kartu), riwayat pelayanan, rujukan,
 * status validasi biometrik, dan iCare JKN.
 */
import { useState } from "react";
import { BadgeCheck, Search, ShieldAlert } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Card, CardHeader, DescList } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Spinner } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { BpjsShell, BpjsErrorState } from "../components";
import { LookupPanel } from "../blocks";
import { FingerprintStatus } from "../fingerprint-status";
import { IcareButton } from "../icare-button";
import { hariIni, tglGeser, type PesertaBpjs } from "../api";

export function PesertaPage() {
  const [nomor, setNomor] = useState("");
  const [tgl, setTgl] = useState(hariIni());
  const [q, setQ] = useState<{ noka?: string; nik?: string; tgl: string } | null>(null);
  const { data: p, error, isFetching } = useQuery({
    queryKey: ["bpjs", "peserta", q],
    queryFn: () => api.get<PesertaBpjs>("/bpjs/peserta", q!),
    enabled: Boolean(q),
    retry: false,
  });

  const cari = () => {
    const n = nomor.replace(/\D/g, "");
    if (n.length === 13) setQ({ noka: n, tgl });
    else if (n.length === 16) setQ({ nik: n, tgl });
  };

  return (
    <BpjsShell title="Kepesertaan BPJS" description="Cek status peserta JKN berdasarkan NIK (16 digit) atau No. kartu (13 digit).">
      <Card className="mb-6">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            cari();
          }}
        >
          <Field label="NIK / No. kartu" className="min-w-72 flex-1">
            <Input value={nomor} onChange={(e) => setNomor(e.target.value)} inputMode="numeric" placeholder="16 digit NIK atau 13 digit No. kartu" autoFocus />
          </Field>
          <Field label="Tanggal pelayanan">
            <Input type="date" value={tgl} onChange={(e) => setTgl(e.target.value)} />
          </Field>
          <Button type="submit" icon={<Search />} loading={isFetching} disabled={![13, 16].includes(nomor.replace(/\D/g, "").length)}>
            Cek
          </Button>
        </form>
      </Card>

      {isFetching && <Spinner />}
      {error && <BpjsErrorState error={error} />}
      {p && (
        <div className="space-y-6">
          <Card>
            <CardHeader
              icon={p.aktif ? <BadgeCheck /> : <ShieldAlert />}
              title={p.nama}
              description={<Badge tone={p.aktif ? "success" : "danger"}>{p.status}</Badge>}
              actions={<IcareButton noKartu={p.noKartu} />}
            />
            <DescList
              cols={3}
              items={[
                { label: "No. kartu", value: p.noKartu },
                { label: "NIK", value: p.nik },
                { label: "Tanggal lahir", value: p.tglLahir },
                { label: "Jenis peserta", value: p.jenisPeserta },
                { label: "Hak kelas", value: p.hakKelas },
                { label: "Faskes tingkat 1", value: `${p.faskes ?? "-"} (${p.kodeFaskes ?? "-"})` },
                { label: "No. RM di BPJS", value: p.noMR },
                { label: "Prolanis / PRB", value: p.prolanis },
                { label: "COB", value: p.cob },
              ]}
            />
            <div className="mt-4">
              <FingerprintStatus noKartu={p.noKartu} tanggal={q?.tgl ?? tgl} />
            </div>
          </Card>
          <LookupPanel
            title="Rujukan aktif"
            fields={[{ key: "asal", label: "Asal", type: "select", options: [{ value: "FKTP", label: "FKTP" }, { value: "RS", label: "Rumah sakit" }], default: "FKTP" }]}
            build={(v) => ({ path: "/bpjs/rujukan", query: { noka: p.noKartu, asal: v.asal, multi: 1 } })}
            autoRun
          />
          <LookupPanel
            title="Riwayat pelayanan peserta"
            description="Dari Monitoring VClaim (maks. 90 hari per pencarian)."
            fields={[
              { key: "dari", label: "Dari", type: "date", default: () => tglGeser(-89) },
              { key: "sampai", label: "Sampai", type: "date" },
            ]}
            build={(v) => ({ path: "/bpjs/monitoring/histori", query: { noka: p.noKartu, dari: v.dari, sampai: v.sampai } })}
          />
        </div>
      )}
    </BpjsShell>
  );
}
