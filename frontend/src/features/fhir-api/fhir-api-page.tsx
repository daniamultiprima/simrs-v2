"use client";

/**
 * KLIEN API FHIR — pengelolaan klien mesin-ke-mesin untuk lapisan FHIR R4 internal
 * baca-saja (Patient / Encounter / Composition / DocumentReference). Backlog P2-19.
 *
 * Tab:
 *  - Klien     : daftar, tambah, ubah scope/IP/masa berlaku, rotasi secret, cabut
 *  - Log akses : setiap token & pembacaan data oleh klien (jejak akses RM untuk API)
 */
import { useState } from "react";
import { toast } from "sonner";
import { Ban, History, KeyRound, Link2, Pencil, Plus, RefreshCw } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { toastGagal } from "@/lib/umpan-balik";
import { relatif, tanggalJam } from "@/lib/format";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Alert } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { cabutKlien, rotasiKlien, useAksesLog, useKlienList, useKlienMutation, type AksesLog, type KlienApi, type KlienDenganSecret } from "./api";
import { KlienForm, SecretDialog } from "./klien-form";

function statusKlien(k: KlienApi) {
  if (k.dicabut_at) return <Badge tone="danger">Dicabut</Badge>;
  if (!k.aktif) return <Badge tone="neutral">Nonaktif</Badge>;
  if (k.kedaluwarsa_at && new Date(k.kedaluwarsa_at.replace(" ", "T")) < new Date()) return <Badge tone="warning">Kedaluwarsa</Badge>;
  return <Badge tone="success">Aktif</Badge>;
}

function KlienTab() {
  const { can } = useAuth();
  const boleh = can("fhir_api.kelola");
  const confirm = useConfirm();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const { data, isLoading, error, refetch } = useKlienList(q, page);
  const [form, setForm] = useState<{ open: boolean; klien: KlienApi | null }>({ open: false, klien: null });
  const [secret, setSecret] = useState<KlienDenganSecret | null>(null);
  const rotasi = useKlienMutation(rotasiKlien);
  const cabut = useKlienMutation(cabutKlien);

  const doRotasi = async (k: KlienApi) => {
    const ok = await confirm({ title: `Rotasi secret ${k.nama}?`, description: "Secret lama & semua token yang sudah terbit langsung tidak berlaku. Sistem klien harus memakai secret baru.", confirmText: "Rotasi", tone: "danger" });
    if (!ok) return;
    try {
      setSecret(await rotasi.mutateAsync(k.id));
    } catch (e) {
      toastGagal(e);
    }
  };
  const doCabut = async (k: KlienApi) => {
    const r = await confirm({ title: `Cabut klien ${k.nama}?`, description: "Klien tidak bisa dipakai lagi (permanen). Buat klien baru bila diperlukan.", reason: true, reasonLabel: "Alasan pencabutan", confirmText: "Cabut", tone: "danger" });
    if (!r || r === true) return;
    try {
      await cabut.mutateAsync({ id: k.id, alasan: r.reason });
      toast.success("Klien dicabut");
    } catch (e) {
      toastGagal(e);
    }
  };

  const columns: Column<KlienApi>[] = [
    {
      key: "nama",
      header: "Klien",
      cell: (k) => (
        <div className="min-w-0">
          <p className="font-semibold">{k.nama}</p>
          <p className="font-mono text-xs text-muted">
            {k.client_id} · secret …{k.secret_akhir}
          </p>
          {k.deskripsi && <p className="line-clamp-1 text-xs text-subtle">{k.deskripsi}</p>}
        </div>
      ),
    },
    {
      key: "scopes",
      header: "Scope",
      cell: (k) => (
        <div className="flex flex-wrap gap-1">
          {k.scopes.map((s) => (
            <Badge key={s} tone={s.startsWith("simrs/") ? "warning" : "info"}>
              {s}
            </Badge>
          ))}
        </div>
      ),
    },
    { key: "ip", header: "IP", hideOnMobile: true, cell: (k) => (k.ip_izin?.length ? <span className="font-mono text-xs">{k.ip_izin.join(", ")}</span> : <span className="text-xs text-warning">Semua IP</span>) },
    { key: "status", header: "Status", cell: (k) => statusKlien(k) },
    { key: "pakai", header: "Terakhir dipakai", hideOnMobile: true, cell: (k) => (k.terakhir_dipakai_at ? relatif(k.terakhir_dipakai_at) : "-") },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (k) =>
        boleh && !k.dicabut_at ? (
          <div className="flex justify-end gap-1">
            <Button size="xs" variant="ghost" icon={<Pencil />} onClick={() => setForm({ open: true, klien: k })}>
              Ubah
            </Button>
            <Button size="xs" variant="ghost" icon={<RefreshCw />} onClick={() => doRotasi(k)}>
              Rotasi
            </Button>
            <Button size="xs" variant="danger-ghost" icon={<Ban />} onClick={() => doCabut(k)}>
              Cabut
            </Button>
          </div>
        ) : null,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SearchInput
          value={q}
          onChange={(v) => {
            setQ(v);
            setPage(1);
          }}
          placeholder="Cari nama / client ID..."
        />
        {boleh && (
          <Button icon={<Plus />} onClick={() => setForm({ open: true, klien: null })}>
            Tambah klien
          </Button>
        )}
      </div>
      <DataTable columns={columns} rows={data?.data} rowKey={(k) => k.id} loading={isLoading} error={error ? String((error as Error).message) : null} onRetry={() => void refetch()} empty="Belum ada klien API" />
      <Pagination meta={data?.meta} onPageChange={setPage} />
      <KlienForm open={form.open} klien={form.klien} onOpenChange={(o) => setForm((f) => ({ ...f, open: o }))} onSecret={setSecret} />
      <SecretDialog klien={secret} onClose={() => setSecret(null)} />
    </div>
  );
}

const AKSI_TONE: Record<AksesLog["aksi"], "info" | "success" | "warning" | "danger" | "neutral"> = {
  TOKEN: "neutral",
  READ: "info",
  SEARCH: "info",
  BINARY: "warning",
  OPERASI: "info",
  DITOLAK: "danger",
};

function LogTab() {
  const [aksi, setAksi] = useState("");
  const [page, setPage] = useState(1);
  const { data, isLoading } = useAksesLog({ klien_id: "", aksi, page });
  const columns: Column<AksesLog>[] = [
    { key: "waktu", header: "Waktu", className: "whitespace-nowrap", cell: (r) => tanggalJam(r.created_at) },
    { key: "klien", header: "Klien", cell: (r) => r.klien_nama ?? <span className="font-mono text-xs">{r.client_id ?? "(tidak dikenal)"}</span> },
    { key: "aksi", header: "Aksi", cell: (r) => <Badge tone={AKSI_TONE[r.aksi]}>{r.aksi}</Badge> },
    { key: "resource", header: "Resource", cell: (r) => (r.resource ? `${r.resource}${r.resource_id ? `/${r.resource_id.slice(0, 8)}…` : ""}` : "-") },
    { key: "param", header: "Keterangan", hideOnMobile: true, cell: (r) => <span className="text-xs">{r.parameter ?? "-"}</span> },
    { key: "jumlah", header: "Pasien", align: "right", cell: (r) => r.pasien_ids?.length ?? 0 },
    { key: "http", header: "HTTP", align: "right", cell: (r) => <span className={r.status_http >= 400 ? "font-semibold text-danger" : ""}>{r.status_http}</span> },
    { key: "ip", header: "IP", hideOnMobile: true, cell: (r) => <span className="font-mono text-xs">{r.ip ?? "-"}</span> },
  ];
  return (
    <div className="space-y-4">
      <Field label="Jenis aksi" className="max-w-xs">
        <Select
          value={aksi}
          onChange={(e) => {
            setAksi(e.target.value);
            setPage(1);
          }}
          options={[
            { value: "", label: "Semua" },
            { value: "TOKEN", label: "Penerbitan token" },
            { value: "READ", label: "Baca resource" },
            { value: "SEARCH", label: "Pencarian" },
            { value: "BINARY", label: "Unduh berkas" },
            { value: "OPERASI", label: "Operasi IHE PIXm ($ihe-pix)" },
            { value: "DITOLAK", label: "Ditolak (401/403/429)" },
          ]}
        />
      </Field>
      <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} empty="Belum ada akses" />
      <Pagination meta={data?.meta} onPageChange={setPage} />
    </div>
  );
}

export function FhirApiPage() {
  const [tab, setTab] = useState("klien");
  return (
    <div className="space-y-5">
      <PageHeader
        title="Klien API FHIR"
        description="Lapisan HL7 FHIR R4 internal baca-saja untuk integrasi mesin-ke-mesin (Patient, Encounter, Composition, DocumentReference, List) — selaras IHE PDQm, PIXm & MHD."
      />
      <Alert tone="info" title="Cara pakai">
        Basis FHIR <code>/api/v1/fhir/r4</code> (CapabilityStatement: <code>/metadata</code>). Klien meminta token di <code>/api/v1/fhir/oauth/token</code> (OAuth2 client_credentials) atau
        memakai header <code>X-API-Key</code>. Pasien rahasia dan NIK/telepon/alamat hanya terbuka dengan scope khusus <code>simrs/…</code>. Setiap akses tercatat.
        <span className="mt-1 block">
          Profil IHE: PDQm <code>Patient?family=…&amp;birthdate=…</code> (scope <code>simrs/pdq-demografi.read</code>), PIXm{" "}
          <code>Patient/$ihe-pix?sourceIdentifier=…</code>, MHD <code>DocumentReference?patient.identifier=…&amp;status=current</code>,{" "}
          <code>List?patient=…&amp;code=folder</code>, <code>Binary/…</code>.
        </span>
      </Alert>
      <Card>
        <Tabs
          value={tab}
          onValueChange={setTab}
          items={[
            { value: "klien", label: "Klien", icon: <KeyRound className="size-4" /> },
            { value: "log", label: "Log akses", icon: <History className="size-4" /> },
          ]}
        >
          <TabPanel value="klien" className="pt-4">
            <KlienTab />
          </TabPanel>
          <TabPanel value="log" className="pt-4">
            <LogTab />
          </TabPanel>
        </Tabs>
      </Card>
      <p className="flex items-center gap-1.5 text-xs text-subtle">
        <Link2 className="size-3.5" /> Spesifikasi: HL7 FHIR R4 4.0.1 · SMART v2 system scopes · RFC 6749 §4.4. Lihat docs/INTEROPERABILITAS.md.
      </p>
    </div>
  );
}
