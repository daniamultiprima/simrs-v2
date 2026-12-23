"use client";

/**
 * SATUSEHAT RME & KYC (N3-17) — halaman petugas:
 *  - KYC (Verifikasi Profil) SATUSEHAT Mobile: (1) URL validasi untuk petugas verifikator — dibuka di
 *    jendela baru (juknis: disematkan sebagai iframe; CSP aplikasi tidak mengizinkan frame domain luar),
 *    pasien memasukkan kode akses 6 digit dari aplikasinya; (2) Kode verifikasi per NIK pasien yang
 *    muncul di SATUSEHAT Mobile pasien. Kode/URL tidak disimpan.
 *  - Persetujuan pasien untuk membaca riwayat lintas fasyankes (catat / cabut / daftar).
 *  - Log akses riwayat & log KYC.
 */
import { useState } from "react";
import { toast } from "sonner";
import { BadgeCheck, ExternalLink, History, KeyRound, ShieldCheck } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Alert, Spinner } from "@/components/ui/feedback";
import { SearchInput } from "@/components/ui/search-input";
import { Tabs } from "@/components/ui/tabs";
import { CARA_PERSETUJUAN, useLogAkses, useLogKyc, usePersetujuanList, useSsRmeAction, useStatusModul, type LogAkses, type LogKyc, type Persetujuan } from "./api";
import { PersetujuanDialog } from "./persetujuan-dialog";

export function SatusehatRmePage() {
  const { can } = useAuth();
  const status = useStatusModul();
  const bolehKyc = can("satusehat_rme.kyc");
  const bolehPersetujuan = can("satusehat_rme.persetujuan");
  const bolehLog = can("satusehat_rme.log");
  const awal = bolehKyc ? "kyc" : bolehPersetujuan ? "persetujuan" : "log";
  const [s, setS] = useUrlState({ tab: awal });
  const st = status.data;
  return (
    <div className="space-y-6">
      <PageHeader title="SATUSEHAT RME & KYC" description="Verifikasi profil SATUSEHAT Mobile, persetujuan pasien untuk riwayat lintas fasyankes, dan jejak aksesnya." />
      {status.isLoading ? (
        <Spinner />
      ) : st ? (
        <div className="flex flex-wrap gap-2 text-sm">
          <Badge tone={st.satusehat_aktif ? "success" : "danger"}>SATUSEHAT {st.satusehat_aktif ? "aktif" : "nonaktif"}</Badge>
          <Badge tone={st.riwayat_aktif && st.dasar_akses ? "success" : "warning"}>Riwayat lintas fasyankes {st.riwayat_aktif ? (st.dasar_akses ? "aktif" : "aktif — dasar akses kosong") : "nonaktif"}</Badge>
          <Badge tone={st.kyc_aktif ? "success" : "warning"}>KYC {st.kyc_aktif ? `aktif (${st.kyc_mode})` : "nonaktif"}</Badge>
          <Badge>Mode {st.mode}</Badge>
        </div>
      ) : (
        <Alert tone="danger">{errorMessage(status.error)}</Alert>
      )}
      <Tabs
        value={s.tab}
        onValueChange={(tab) => setS({ tab })}
        items={[
          { value: "kyc", label: "KYC SATUSEHAT Mobile", icon: <BadgeCheck />, hidden: !bolehKyc },
          { value: "persetujuan", label: "Persetujuan Pasien", icon: <ShieldCheck />, hidden: !bolehPersetujuan && !bolehLog },
          { value: "log", label: "Log Akses", icon: <History />, hidden: !bolehLog },
        ]}
      />
      {s.tab === "kyc" && bolehKyc && <TabKyc aktif={Boolean(st?.kyc_aktif)} />}
      {s.tab === "persetujuan" && (bolehPersetujuan || bolehLog) && <TabPersetujuan boleh={bolehPersetujuan} />}
      {s.tab === "log" && bolehLog && <TabLog />}
    </div>
  );
}

// ---- KYC ------------------------------------------------------------------------------
function TabKyc({ aktif }: { aktif: boolean }) {
  const action = useSsRmeAction();
  const [url, setUrl] = useState<{ url: string; agen_nama: string } | null>(null);
  const [pasien, setPasien] = useState<number | null>(null);
  const [kode, setKode] = useState<{ challenge_code: string; ihs_number: string | null; ihs_sama: boolean | null; kedaluwarsa: string | null } | null>(null);

  const mintaUrl = async () => {
    try {
      const r = (await action.mutateAsync({ path: "/kyc/url-validasi" })) as { url: string; agen_nama: string };
      setUrl(r);
      window.open(r.url, "kyc-satusehat", "noopener,width=480,height=820");
    } catch (e) {
      toastGagal(e);
    }
  };
  const mintaKode = async () => {
    if (!pasien) return toast.error("Pilih pasien");
    try {
      setKode((await action.mutateAsync({ path: "/kyc/kode-verifikasi", body: { pasien_id: pasien } })) as typeof kode);
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {!aktif && (
        <Alert tone="warning" title="KYC belum diaktifkan" className="lg:col-span-2">
          Super Admin: Konsol Sistem → Integrasi → <b>SATUSEHAT RME</b> (aktifkan KYC, isi Base URL KYC & mode). Kredensial memakai integrasi SATUSEHAT.
        </Alert>
      )}
      <Card>
        <CardHeader title="Verifikasi profil (URL validasi)" description="Petugas verifikator membuka halaman validasi SATUSEHAT; pasien menunjukkan kode akses 6 digit dari SATUSEHAT Mobile." icon={<BadgeCheck />} />
        <div className="space-y-3 text-sm">
          <ol className="list-decimal space-y-1 pl-5 text-muted">
            <li>Pasien membuka SATUSEHAT Mobile → Profil → Kode Identitas → Kode Akses.</li>
            <li>Tekan tombol di bawah; halaman validasi SATUSEHAT terbuka (NIK petugas dari data Nakes/SDM akun Anda).</li>
            <li>Masukkan kode akses pasien di halaman tersebut dan ikuti langkahnya. Verifikasi tidak dapat diwakilkan.</li>
          </ol>
          <Button icon={<ExternalLink />} loading={action.isPending} disabled={!aktif} onClick={mintaUrl}>
            Buka halaman validasi KYC
          </Button>
          {url && (
            <Alert tone="success">
              Halaman validasi dibuat untuk agen <b>{url.agen_nama}</b>. Bila jendela tidak terbuka (popup diblokir),{" "}
              <a href={url.url} target="_blank" rel="noopener noreferrer" className="font-semibold underline">buka di sini</a>.
            </Alert>
          )}
        </div>
      </Card>
      <Card>
        <CardHeader title="Kode verifikasi pasien" description="Kode muncul di SATUSEHAT Mobile pasien untuk validasi (berlaku singkat)." icon={<KeyRound />} />
        <div className="space-y-3 text-sm">
          <Field label="Pasien (ber-NIK)" required>
            <Combobox<number> endpoint="/pasien/options" minChars={2} value={pasien} onChange={(v) => { setPasien(v); setKode(null); }} placeholder="Cari nama / No. RM" />
          </Field>
          <Button loading={action.isPending} disabled={!aktif || !pasien} onClick={mintaKode}>
            Minta kode verifikasi
          </Button>
          {kode && (
            <Alert tone="info" title="Kode verifikasi">
              <p className="font-mono text-2xl tracking-[0.3em]">{kode.challenge_code}</p>
              <p className="mt-1 text-xs">Berlaku sampai {kode.kedaluwarsa ? tanggalJam(kode.kedaluwarsa) : "-"} · IHS {kode.ihs_number ?? "-"}</p>
              {kode.ihs_sama === false && <p className="mt-1 text-xs text-danger">ID IHS dari SATUSEHAT berbeda dengan IHS tercatat pada data pasien — periksa data pasien.</p>}
            </Alert>
          )}
        </div>
      </Card>
    </div>
  );
}

// ---- Persetujuan ----------------------------------------------------------------------
function TabPersetujuan({ boleh }: { boleh: boolean }) {
  const [f, setF] = useState({ status: "BERLAKU", q: "", page: 1 });
  const data = usePersetujuanList({ status: f.status, q: f.q, page: f.page, limit: 20 });
  const [pasien, setPasien] = useState<number | null>(null);
  const [catat, setCatat] = useState(false);
  const columns: Column<Persetujuan>[] = [
    { key: "pasien", header: "Pasien", cell: (r) => <div><p className="font-semibold">{r.pasien_nama}</p><p className="font-mono text-xs text-muted">{r.no_rm}</p></div> },
    { key: "cara", header: "Cara", hideOnMobile: true, cell: (r) => <div><p>{CARA_PERSETUJUAN[r.cara]}</p><p className="text-xs text-muted">{r.keterangan}</p></div> },
    { key: "lingkup", header: "Data", hideOnMobile: true, cell: (r) => <span className="text-xs">{r.ruang_lingkup.join(", ")}</span> },
    { key: "berlaku", header: "Berlaku s.d.", cell: (r) => tanggal(r.berlaku_sampai) },
    { key: "status", header: "Status", cell: (r) => (r.berlaku ? <Badge tone="success">Berlaku</Badge> : r.status === "DICABUT" ? <Badge tone="danger">Dicabut</Badge> : <Badge>Kedaluwarsa</Badge>) },
    { key: "oleh", header: "Dicatat", hideOnMobile: true, cell: (r) => <span className="text-xs">{r.dicatat_oleh} · {tanggalJam(r.created_at)}</span> },
  ];
  return (
    <div className="space-y-4">
      {boleh && (
        <Card>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Catat persetujuan untuk pasien" className="min-w-64 flex-1">
              <Combobox<number> endpoint="/pasien/options" minChars={2} value={pasien} onChange={setPasien} placeholder="Cari nama / No. RM" />
            </Field>
            <Button icon={<ShieldCheck />} disabled={!pasien} onClick={() => setCatat(true)}>Catat persetujuan</Button>
          </div>
          {pasien && <PersetujuanDialog pasienId={pasien} open={catat} onClose={() => setCatat(false)} />}
        </Card>
      )}
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <Field label="Status">
            <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value, page: 1 })} options={[{ value: "BERLAKU", label: "Berlaku" }, { value: "KEDALUWARSA", label: "Kedaluwarsa" }, { value: "DICABUT", label: "Dicabut" }, { value: "", label: "Semua" }]} />
          </Field>
          <SearchInput value={f.q} onChange={(q) => setF({ ...f, q, page: 1 })} placeholder="Nama / No. RM" className="w-full sm:w-64" />
        </div>
        <DataTable columns={columns} rows={data.data?.data} rowKey={(r) => r.id} loading={data.isLoading} error={data.error ? errorMessage(data.error) : null} onRetry={() => data.refetch()} empty="Belum ada persetujuan" />
        <Pagination meta={data.data?.meta} onPageChange={(p) => setF({ ...f, page: p })} className="border-t border-border p-4" />
      </Card>
    </div>
  );
}

// ---- Log ------------------------------------------------------------------------------
const TONE_LOG: Record<string, "success" | "warning" | "danger" | "neutral"> = { BERHASIL: "success", SEBAGIAN: "warning", GAGAL: "danger", DITOLAK: "danger" };

function TabLog() {
  const [hal, setHal] = useState({ akses: 1, kyc: 1 });
  const akses = useLogAkses({ page: hal.akses, limit: 20 });
  const kyc = useLogKyc({ page: hal.kyc, limit: 20 });
  const kolomAkses: Column<LogAkses>[] = [
    { key: "w", header: "Waktu", className: "whitespace-nowrap", cell: (r) => tanggalJam(r.created_at) },
    { key: "p", header: "Pasien", cell: (r) => <div><p>{r.pasien_nama}</p><p className="font-mono text-xs text-muted">{r.no_rm}{r.no_registrasi ? ` · ${r.no_registrasi}` : ""}</p></div> },
    { key: "u", header: "Petugas", cell: (r) => r.pengguna_nama },
    { key: "r", header: "Data", hideOnMobile: true, cell: (r) => <span className="text-xs">{r.jumlah ? Object.entries(r.jumlah).map(([k, v]) => `${k}: ${v ?? "galat"}`).join(", ") : (r.resource ?? []).join(", ") || "-"}</span> },
    { key: "s", header: "Status", cell: (r) => <Badge tone={TONE_LOG[r.status] ?? "neutral"}>{r.status}</Badge> },
    { key: "m", header: "Keterangan", hideOnMobile: true, cell: (r) => <span className="text-xs">{r.pesan ?? "-"}</span> },
  ];
  const kolomKyc: Column<LogKyc>[] = [
    { key: "w", header: "Waktu", className: "whitespace-nowrap", cell: (r) => tanggalJam(r.created_at) },
    { key: "j", header: "Jenis", cell: (r) => (r.jenis === "URL_VALIDASI" ? "URL validasi" : "Kode verifikasi") },
    { key: "p", header: "Pasien / NIK", cell: (r) => <div><p>{r.pasien_nama ?? "-"}</p><p className="font-mono text-xs text-muted">{r.nik_samaran ?? ""}</p></div> },
    { key: "u", header: "Petugas", cell: (r) => r.pengguna_nama },
    { key: "s", header: "Status", cell: (r) => <Badge tone={TONE_LOG[r.status] ?? "neutral"}>{r.status}</Badge> },
    { key: "m", header: "Keterangan", hideOnMobile: true, cell: (r) => <span className="text-xs">{r.pesan ?? (r.http_status ? `HTTP ${r.http_status}` : "-")}</span> },
  ];
  return (
    <div className="space-y-5">
      <Card padded={false}>
        <div className="border-b border-border p-4 font-semibold">Pembacaan riwayat SATUSEHAT</div>
        <DataTable columns={kolomAkses} rows={akses.data?.data} rowKey={(r) => r.id} loading={akses.isLoading} error={akses.error ? errorMessage(akses.error) : null} empty="Belum ada pembacaan" />
        <Pagination meta={akses.data?.meta} onPageChange={(p) => setHal({ ...hal, akses: p })} className="border-t border-border p-4" />
      </Card>
      <Card padded={false}>
        <div className="border-b border-border p-4 font-semibold">KYC SATUSEHAT Mobile</div>
        <DataTable columns={kolomKyc} rows={kyc.data?.data} rowKey={(r) => r.id} loading={kyc.isLoading} error={kyc.error ? errorMessage(kyc.error) : null} empty="Belum ada kejadian KYC" />
        <Pagination meta={kyc.data?.meta} onPageChange={(p) => setHal({ ...hal, kyc: p })} className="border-t border-border p-4" />
      </Card>
    </div>
  );
}
