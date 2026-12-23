"use client";

/**
 * PANEL SATUSEHAT DI FORM MASTER DATA
 *   nakes          : cari IHS Practitioner dari NIK (GET Practitioner?identifier=nik|...)
 *   unit / kamar   : buat Organization sub-unit + Location (atau isi ID manual)
 *   barang         : cari kode KFA lewat API KFA v2 → mengisi field "Kode KFA"
 *   lab-parameter / layanan : bantuan kode LOINC → mengisi field "Kode LOINC"
 * Saat integrasi belum aktif (DEV tanpa kredensial), panel hanya menampilkan
 * petunjuk — form master tetap bisa disimpan seperti biasa.
 */
import { useState } from "react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { CloudCheck, MapPin, Search } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { useLocations, useSsStatus } from "./api";

export type SatusehatPanelKind = "nakes" | "unit" | "kamar" | "barang" | "lab-parameter" | "layanan";

type Row = Record<string, unknown> & { id: number };

const JUDUL: Record<SatusehatPanelKind, string> = {
  nakes: "IHS Practitioner",
  unit: "Location & Organization",
  kamar: "Location kamar",
  barang: "Kode KFA (Kamus Farmasi & Alkes)",
  "lab-parameter": "Kode LOINC parameter",
  layanan: "Kode LOINC pemeriksaan",
};

function Bingkai({ kind, children }: { kind: SatusehatPanelKind; children: React.ReactNode }) {
  return (
    <section className="mt-8 space-y-3 rounded-xl border border-border bg-surface-2/40 p-4">
      <p className="flex items-center gap-2 text-sm font-bold">
        <CloudCheck className="size-4 text-muted" aria-hidden /> SATUSEHAT — {JUDUL[kind]}
      </p>
      {children}
    </section>
  );
}

function LokasiPanel({ kind, row }: { kind: "unit" | "kamar"; row: Row }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const loc = useLocations();
  const [manual, setManual] = useState("");
  const [busy, setBusy] = useState(false);
  const item = (kind === "unit" ? loc.data?.units : loc.data?.kamar)?.find((x) => x.id === row.id);
  const simpan = async (locationId?: string) => {
    setBusy(true);
    try {
      await api.put("/satusehat/location", { [kind === "unit" ? "unit_id" : "kamar_id"]: row.id, location_id: locationId || undefined });
      toast.success(locationId ? "ID Location disimpan" : "Location dibuat di SATUSEHAT");
      setManual("");
      await qc.invalidateQueries({ queryKey: ["satusehat"] });
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };
  if (loc.error) return <p className="text-xs text-muted">Status Location tidak dapat dimuat: {errorMessage(loc.error)}</p>;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      {item?.location_id ? <Badge tone="success" dot>Location {item.location_id}</Badge> : <Badge tone="warning" dot>Belum dipetakan</Badge>}
      {!item && !loc.isLoading && <span className="text-xs text-muted">{kind === "unit" ? "Hanya unit layanan (bukan kasir/admisi) yang dipetakan." : "Kamar nonaktif tidak dipetakan."}</span>}
      {item && !item.location_id && can("satusehat.mapping", "master.kelola") && (
        <>
          <Button size="xs" icon={<MapPin />} loading={busy} onClick={() => simpan()}>
            Buat di SATUSEHAT
          </Button>
          <Input value={manual} onChange={(e) => setManual(e.target.value.trim())} placeholder="atau ID Location manual" className="h-8 w-56 text-xs" />
          {manual && (
            <Button size="xs" variant="outline" loading={busy} onClick={() => simpan(manual)}>
              Simpan ID
            </Button>
          )}
        </>
      )}
    </div>
  );
}

export function MasterSatusehatPanel({
  kind,
  row,
  values,
  setField,
}: {
  kind: SatusehatPanelKind;
  row?: Row | null;
  /** Nilai field form saat ini (mis. kfa_kode, loinc, ihs_id). */
  values: Record<string, unknown>;
  /** Isi field form master (disimpan bersama tombol "Simpan"). */
  setField: (key: string, value: string) => void;
}) {
  const status = useSsStatus();
  const [busy, setBusy] = useState(false);
  const aktif = status.data?.aktif ?? false;

  if (status.isLoading) return null;
  if (!aktif && (kind === "nakes" || kind === "unit" || kind === "kamar" || kind === "barang")) {
    return (
      <Bingkai kind={kind}>
        <p className="text-xs text-muted">
          Integrasi SATUSEHAT belum aktif. {kind === "barang" ? "Kode KFA tetap bisa diketik manual pada field di atas." : kind === "nakes" ? "ID IHS tetap bisa diisi manual pada field di atas." : "Pemetaan Location dapat dilakukan setelah kredensial diisi Super Admin."}
        </p>
      </Bingkai>
    );
  }

  if (kind === "unit" || kind === "kamar") {
    if (!row) return <Bingkai kind={kind}><p className="text-xs text-muted">Simpan data dulu, lalu buka kembali untuk membuat Location.</p></Bingkai>;
    return (
      <Bingkai kind={kind}>
        <LokasiPanel kind={kind} row={row} />
      </Bingkai>
    );
  }

  if (kind === "nakes") {
    const ihs = String(values.ihs_id ?? "");
    return (
      <Bingkai kind={kind}>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {ihs ? <Badge tone="success" dot>IHS {ihs}</Badge> : <Badge tone="warning" dot>Belum ada IHS</Badge>}
          {row ? (
            <Button
              size="xs"
              variant="outline"
              icon={<Search />}
              loading={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const r = await api.post<{ ihs_id: string | null; pesan: string }>(`/satusehat/nakes/${row.id}/ihs`);
                  if (r.ihs_id) {
                    setField("ihs_id", r.ihs_id);
                    toast.success(r.pesan);
                  } else toast.info(r.pesan);
                } catch (e) {
                  toastGagal(e);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Cari IHS dari NIK
            </Button>
          ) : (
            <span className="text-xs text-muted">Simpan data (dengan NIK) dulu untuk mencari IHS.</span>
          )}
        </div>
        <p className="text-xs text-muted">Pencarian memakai NIK yang sudah tersimpan. NIK harus terdaftar sebagai tenaga kesehatan (SISDMK).</p>
      </Bingkai>
    );
  }

  if (kind === "barang") {
    // Alat kesehatan & BMHP memakai KFA ALKES (product_type=alkes); obat memakai KFA farmasi.
    const alkes = ["ALKES", "BMHP"].includes(String(values.jenis ?? ""));
    return (
      <Bingkai kind={kind}>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {values.kfa_kode ? <Badge tone="success" dot>KFA {String(values.kfa_kode)}</Badge> : <Badge tone="warning" dot>Belum ada kode KFA</Badge>}
          <div className="w-full sm:w-96">
            <Combobox<string>
              endpoint="/satusehat/kfa"
              params={{ jenis: alkes ? "alkes" : "farmasi" }}
              minChars={3}
              value={null}
              onChange={(v) => v && setField("kfa_kode", String(v))}
              placeholder={alkes ? "Cari alat kesehatan / BMHP di KFA (min. 3 huruf)..." : "Cari nama obat di KFA (min. 3 huruf)..."}
            />
          </div>
        </div>
        <p className="text-xs text-muted">
          {alkes
            ? "Pilih produk alat kesehatan/BMHP KFA yang sesuai merek & ukuran. Kode terisi ke field “Kode KFA”; tekan Simpan."
            : "Pilih produk (kode 93xxxxxx) yang sesuai merek, kekuatan & bentuk sediaan. Kode terisi ke field “Kode KFA”; tekan Simpan."}
        </p>
      </Bingkai>
    );
  }

  // LOINC (parameter lab / layanan lab-radiologi)
  return (
    <Bingkai kind={kind}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {values.loinc ? <Badge tone="success" dot>LOINC {String(values.loinc)}</Badge> : <Badge tone="warning" dot>Belum ada kode LOINC</Badge>}
        <a className="text-xs font-semibold text-primary-600 underline" href={`https://loinc.org/search/?t=1&s=${encodeURIComponent(String(row?.nama ?? values.nama ?? ""))}`} target="_blank" rel="noopener noreferrer">
          Cari di loinc.org
        </a>
      </div>
      <p className="text-xs text-muted">
        {kind === "lab-parameter" ? "Kode per parameter hasil, mis. Hemoglobin 718-7, Leukosit 6690-2, Glukosa sewaktu 2345-7." : "Kode panel/pemeriksaan, mis. Darah lengkap 58410-2, Foto thorax PA 24648-8."} Format: angka-angka cek (mis. 718-7).
      </p>
    </Bingkai>
  );
}
