"use client";

/**
 * KEAMANAN & AUDIT (admin): ringkasan, akses darurat, log akses rekam medis,
 * sesi & 2FA pengguna, riwayat login, integritas audit, status backup, dan anomali akses
 * data sensitif (deteksi otomatis — SATUSEHAT Security Assessment).
 */
import { useState } from "react";
import { toast } from "sonner";
import {
  Activity, AlertTriangle, CheckCircle2, DatabaseBackup, Eye, KeyRound, Laptop, List, LogIn, LogOut, Radar, ShieldAlert, ShieldCheck, UserX,
} from "lucide-react";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, relatif, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Drawer, Modal } from "@/components/ui/modal";
import { Field, FormGrid } from "@/components/ui/field";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable, Pagination } from "@/components/ui/data-table";
import { Combobox } from "@/components/ui/combobox";
import { Alert, EmptyState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import {
  ringkasPerangkat, useAksesAnomali, useAksesRm, useAnomali, useBackupStatus, useBtgList, useIntegritas, useKeamananAction, useLoginLog, useRingkasanKeamanan, useSesiPengguna,
  type AksesRm, type Anomali, type Btg, type JenisAnomali, type LoginLog,
} from "./api";

function Ringkasan() {
  const { data } = useRingkasanKeamanan();
  return (
    <div className="grid gap-4 sm:grid-cols-3 xl:grid-cols-6">
      <StatCard label="Login gagal (24 jam)" value={angka(data?.login_gagal_24jam)} icon={<LogIn />} tone={(data?.login_gagal_24jam ?? 0) > 20 ? "danger" : "info"} />
      <StatCard label="Akses darurat belum ditinjau" value={angka(data?.btg_belum_ditinjau)} icon={<ShieldAlert />} tone={(data?.btg_belum_ditinjau ?? 0) > 0 ? "warning" : "success"} />
      <StatCard label="Perangkat login aktif" value={angka(data?.perangkat_aktif)} icon={<Laptop />} tone="primary" />
      <StatCard label="Admin tanpa 2FA" value={angka(data?.admin_tanpa_2fa)} icon={<UserX />} tone={(data?.admin_tanpa_2fa ?? 0) > 0 ? "danger" : "success"} hint="Level ≥ Admin RS" />
      <StatCard label="Anomali akses belum ditinjau" value={angka(data?.anomali_belum_ditinjau)} icon={<Radar />} tone={(data?.anomali_belum_ditinjau ?? 0) > 0 ? "danger" : "success"} hint="Deteksi otomatis tiap 5 menit" />
      <StatCard label="Audit belum tersambung" value={angka(data?.audit_belum_tersambung)} icon={<Activity />} tone="accent" hint="Normalnya 0 dalam hitungan detik" />
    </div>
  );
}

function BtgTab() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const [st, setSt] = useUrlState({ btg_status: "belum", btg_page: "1" });
  const { data, isLoading } = useBtgList({ status: st.btg_status, page: Number(st.btg_page) });
  const act = useKeamananAction();

  const tinjau = async (b: Btg) => {
    const r = await confirm({ title: `Tinjau akses darurat ${b.pengguna_nama}`, description: `Pasien ${b.pasien_nama} (RM ${b.no_rm}) · ${b.jumlah_akses} kali membuka data. Alasan: "${b.alasan}"`, reason: true, reasonLabel: "Catatan peninjauan (wajar / perlu tindak lanjut)", confirmText: "Simpan tinjauan" });
    if (!r || r === true) return;
    try {
      await act.mutateAsync({ method: "post", path: `/keamanan/btg/${b.id}/tinjau`, body: { catatan: r.reason } });
      toast.success("Tinjauan disimpan");
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <Select value={st.btg_status} onChange={(e) => setSt({ btg_status: e.target.value, btg_page: "1" })} className="w-48" options={[{ value: "belum", label: "Belum ditinjau" }, { value: "sudah", label: "Sudah ditinjau" }, { value: "", label: "Semua" }]} />
        <p className="text-sm text-muted">Setiap pembukaan rekam medis rahasia dengan akses darurat wajib ditinjau.</p>
      </div>
      <DataTable<Btg>
        rows={data?.data}
        loading={isLoading}
        rowKey={(r) => r.id}
        empty={<EmptyState icon={<ShieldCheck />} title="Tidak ada akses darurat" description="Belum ada akses darurat pada filter ini." />}
        columns={[
          { key: "waktu", header: "Waktu", cell: (r) => <span className="whitespace-nowrap">{tanggalJam(r.created_at)}</span> },
          { key: "pengguna", header: "Pengguna", cell: (r) => (<div><p className="font-semibold">{r.pengguna_nama}</p><p className="text-xs text-muted">@{r.username} · IP {r.ip ?? "-"}</p></div>) },
          { key: "pasien", header: "Pasien", cell: (r) => (<div><p className="font-semibold">{r.pasien_nama}</p><p className="tabular text-xs text-muted">RM {r.no_rm}</p></div>) },
          { key: "alasan", header: "Alasan", cell: (r) => <span className="line-clamp-2 max-w-72 text-muted">{r.alasan}</span> },
          { key: "akses", header: "Dibuka", align: "center", cell: (r) => <Badge tone={r.jumlah_akses > 10 ? "warning" : "neutral"}>{r.jumlah_akses}×</Badge> },
          {
            key: "status",
            header: "Tinjauan",
            cell: (r) =>
              r.ditinjau_at ? (
                <div className="text-xs"><Badge tone="success">Ditinjau</Badge><p className="mt-1 text-muted">{r.peninjau_nama}: {r.catatan_tinjau}</p></div>
              ) : can("keamanan.btg_tinjau") ? (
                <Button size="xs" variant="outline" onClick={() => tinjau(r)}>Tinjau</Button>
              ) : (
                <Badge tone="warning">Menunggu</Badge>
              ),
          },
        ]}
      />
      <Pagination meta={data?.meta} onPageChange={(p) => setSt({ btg_page: String(p) })} className="border-t border-border" />
    </Card>
  );
}

function AksesRmTab() {
  const [st, setSt] = useUrlState({ rm_pengguna: "", rm_dari: "", rm_sampai: "", rm_btg: "", rm_page: "1" });
  const { data, isLoading } = useAksesRm({ pengguna_id: st.rm_pengguna || undefined, dari: st.rm_dari || undefined, sampai: st.rm_sampai || undefined, btg: st.rm_btg || undefined, page: Number(st.rm_page) });
  return (
    <Card padded={false}>
      <div className="border-b border-border p-4">
        <FormGrid cols={4}>
          <Field label="Pengguna">
            <Combobox endpoint="/pengguna/options" value={st.rm_pengguna ? Number(st.rm_pengguna) : null} onChange={(v) => setSt({ rm_pengguna: v ? String(v) : "", rm_page: "1" })} placeholder="Semua pengguna" />
          </Field>
          <Field label="Dari tanggal"><Input type="date" value={st.rm_dari} max={st.rm_sampai || undefined} onChange={(e) => setSt({ rm_dari: e.target.value, ...(st.rm_sampai && e.target.value > st.rm_sampai ? { rm_sampai: e.target.value } : {}), rm_page: "1" })} /></Field>
          <Field label="Sampai tanggal"><Input type="date" value={st.rm_sampai} min={st.rm_dari || undefined} onChange={(e) => setSt({ rm_sampai: e.target.value, ...(e.target.value && st.rm_dari > e.target.value ? { rm_dari: e.target.value } : {}), rm_page: "1" })} /></Field>
          <Field label="Jenis">
            <Select value={st.rm_btg} onChange={(e) => setSt({ rm_btg: e.target.value, rm_page: "1" })} options={[{ value: "", label: "Semua akses" }, { value: "true", label: "Akses darurat saja" }]} />
          </Field>
        </FormGrid>
      </div>
      <DataTable<AksesRm>
        rows={data?.data}
        loading={isLoading}
        rowKey={(r) => r.id}
        empty={<EmptyState icon={<Eye />} title="Belum ada catatan akses" />}
        columns={[
          { key: "waktu", header: "Waktu", cell: (r) => <span className="whitespace-nowrap">{tanggalJam(r.created_at)}</span> },
          { key: "pengguna", header: "Pengguna", cell: (r) => (<div><p className="font-semibold">{r.pengguna_nama}</p><p className="text-xs text-muted">{r.peran_nama}</p></div>) },
          { key: "pasien", header: "Pasien", cell: (r) => (<div><p className="font-semibold">{r.pasien_nama}</p><p className="tabular text-xs text-muted">RM {r.no_rm}{r.no_registrasi ? ` · ${r.no_registrasi}` : ""}</p></div>) },
          { key: "aksi", header: "Aksi", cell: (r) => <div className="flex gap-1"><Badge tone={r.aksi === "TULIS" ? "primary" : r.aksi === "BTG" ? "danger" : "neutral"}>{r.aksi}</Badge>{r.is_btg ? <Badge tone="danger">Darurat</Badge> : null}</div> },
          { key: "sumber", header: "Halaman", hideOnMobile: true, cell: (r) => <span className="text-xs text-muted">{r.sumber ?? "-"}</span> },
          { key: "ip", header: "IP", hideOnMobile: true, cell: (r) => <span className="tabular text-xs text-muted">{r.ip ?? "-"}</span> },
        ]}
      />
      <Pagination meta={data?.meta} onPageChange={(p) => setSt({ rm_page: String(p) })} className="border-t border-border" />
    </Card>
  );
}

const LABEL_ANOMALI: Record<JenisAnomali, { label: string; satuan: string }> = {
  VOLUME_AKSES_RM: { label: "Akses RM massal", satuan: "pasien dibuka" },
  CETAK_MASSAL: { label: "Cetak RM massal", satuan: "pasien dicetak" },
  BTG_BERULANG: { label: "Akses darurat berulang", satuan: "akses darurat" },
};
const jendela = (m: number) => (m >= 120 && m % 60 === 0 ? `${m / 60} jam` : `${m} menit`);

function TinjauAnomaliDialog({ anomali, onClose }: { anomali: Anomali; onClose: () => void }) {
  const act = useKeamananAction();
  const [hasil, setHasil] = useState<"" | "WAJAR" | "TINDAK_LANJUT">("");
  const [catatan, setCatatan] = useState("");
  const valid = hasil !== "" && catatan.trim().length >= 5;
  const simpan = async () => {
    if (!valid) return;
    try {
      await act.mutateAsync({ method: "post", path: `/keamanan/anomali/${anomali.id}/tinjau`, body: { hasil, catatan: catatan.trim() } });
      toast.success("Tinjauan anomali disimpan");
      onClose();
    } catch (e) {
      toastGagal(e);
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Tinjau anomali: ${anomali.pengguna_nama}`}
      description={`${LABEL_ANOMALI[anomali.jenis].label} · ${anomali.nilai} ${LABEL_ANOMALI[anomali.jenis].satuan} dalam ${jendela(anomali.jendela_menit)} (ambang ${anomali.ambang})`}
      onSubmit={simpan}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Batal</Button>
          <Button type="submit" loading={act.isPending} disabled={!valid}>Simpan tinjauan</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Hasil tinjauan" required>
          <Select
            value={hasil}
            onChange={(e) => setHasil(e.target.value as typeof hasil)}
            placeholder="Pilih hasil"
            options={[
              { value: "WAJAR", label: "Wajar — sesuai tugas (mis. rekap laporan, visite massal, audit RM)" },
              { value: "TINDAK_LANJUT", label: "Perlu tindak lanjut — dicurigai penyalahgunaan / akun dibobol" },
            ]}
          />
        </Field>
        <Field label="Catatan" hint="Dasar penilaian, konfirmasi ke atasan/pengguna, dan tindakan yang diambil (min. 5 karakter).">
          <Textarea rows={4} value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={1000} />
        </Field>
        {hasil === "TINDAK_LANJUT" && (
          <Alert tone="warning">
            Pertimbangkan: paksa logout akun (tab Sesi &amp; 2FA), reset password, nonaktifkan akun sementara, dan laporkan ke PIC keamanan informasi sesuai prosedur penanganan insiden.
          </Alert>
        )}
      </div>
    </Modal>
  );
}

function RincianAnomali({ anomali, onClose }: { anomali: Anomali; onClose: () => void }) {
  const { data, isLoading } = useAksesAnomali(anomali.id);
  return (
    <Drawer open onOpenChange={(o) => !o && onClose()} title={`Rincian akses: ${anomali.pengguna_nama}`} description={`${tanggalJam(anomali.mulai)} – ${tanggalJam(anomali.selesai)} · membuka rincian ini tercatat di jejak audit`}>
      {isLoading ? (
        <Spinner />
      ) : (
        <DataTable<NonNullable<typeof data>[number]>
          rows={data}
          rowKey={(r) => r.id}
          empty={<EmptyState icon={<Eye />} title="Tidak ada catatan akses pada rentang ini" />}
          columns={[
            { key: "waktu", header: "Waktu", cell: (r) => <span className="whitespace-nowrap text-xs">{tanggalJam(r.created_at)}</span> },
            { key: "pasien", header: "Pasien", cell: (r) => (<div><p className="font-semibold">{r.pasien_nama}</p><p className="tabular text-xs text-muted">RM {r.no_rm}</p></div>) },
            { key: "aksi", header: "Aksi", cell: (r) => <Badge tone={r.aksi === "CETAK" ? "warning" : r.aksi === "BTG" ? "danger" : "neutral"}>{r.aksi}</Badge> },
            { key: "sumber", header: "Halaman / alasan", cell: (r) => <span className="line-clamp-2 text-xs text-muted">{r.sumber ?? "-"}</span> },
            { key: "ip", header: "IP", cell: (r) => <span className="tabular text-xs text-muted">{r.ip ?? "-"}</span> },
          ]}
        />
      )}
    </Drawer>
  );
}

function AnomaliTab() {
  const { can } = useAuth();
  const [st, setSt] = useUrlState({ anm_status: "baru", anm_jenis: "", anm_page: "1" });
  const { data, isLoading } = useAnomali({ status: st.anm_status || undefined, jenis: st.anm_jenis || undefined, page: Number(st.anm_page) });
  const act = useKeamananAction();
  const [tinjau, setTinjau] = useState<Anomali | null>(null);
  const [rincian, setRincian] = useState<Anomali | null>(null);
  const deteksi = data?.meta?.deteksi;

  const periksa = async () => {
    try {
      const r = (await act.mutateAsync({ method: "post", path: "/keamanan/anomali/periksa" })) as { baru?: number; naik?: number; dilewati?: boolean };
      if (r?.dilewati) toast.warning("Deteksi anomali sedang dinonaktifkan di Konsol Super Admin → Keamanan");
      else toast.success(`Pemeriksaan selesai: ${r?.baru ?? 0} temuan baru, ${r?.naik ?? 0} naik ke kritis`);
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Card padded={false}>
      <div className="space-y-3 border-b border-border p-4">
        {deteksi && !deteksi.aktif ? (
          <Alert tone="danger" title="Deteksi anomali nonaktif">Aktifkan kembali di Konsol Super Admin → Keamanan → Monitoring akses data sensitif.</Alert>
        ) : deteksi ? (
          <p className="text-sm text-muted">
            Deteksi otomatis tiap 5 menit: ≥ {deteksi.ambang.pasien_per_jam} pasien berbeda dibuka / jam, ≥ {deteksi.ambang.cetak_per_jam} pasien dicetak / jam, ≥ {deteksi.ambang.btg_per_hari} akses darurat / 24 jam per akun. Temuan 30 hari: {angka(deteksi.temuan_30_hari)}.
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <Select value={st.anm_status} onChange={(e) => setSt({ anm_status: e.target.value, anm_page: "1" })} className="w-48" options={[{ value: "baru", label: "Belum ditinjau" }, { value: "ditinjau", label: "Sudah ditinjau" }, { value: "", label: "Semua" }]} />
          <Select
            value={st.anm_jenis}
            onChange={(e) => setSt({ anm_jenis: e.target.value, anm_page: "1" })}
            className="w-56"
            options={[{ value: "", label: "Semua jenis" }, ...(Object.keys(LABEL_ANOMALI) as JenisAnomali[]).map((k) => ({ value: k, label: LABEL_ANOMALI[k].label }))]}
          />
          <Button size="sm" variant="outline" icon={<Radar />} loading={act.isPending} onClick={periksa} className="ml-auto">Periksa sekarang</Button>
        </div>
      </div>
      <DataTable<Anomali>
        rows={data?.data}
        loading={isLoading}
        rowKey={(r) => r.id}
        empty={<EmptyState icon={<ShieldCheck />} title="Tidak ada anomali" description="Belum ada pola akses tidak wajar pada filter ini." />}
        columns={[
          { key: "waktu", header: "Terdeteksi", cell: (r) => <span className="whitespace-nowrap text-xs">{tanggalJam(r.created_at)}</span> },
          {
            key: "jenis",
            header: "Jenis",
            cell: (r) => (
              <div className="flex flex-col gap-1">
                <span className="font-semibold">{LABEL_ANOMALI[r.jenis]?.label ?? r.jenis}</span>
                <Badge tone={r.tingkat === "KRITIS" ? "danger" : "warning"}>{r.tingkat === "KRITIS" ? "Kritis" : "Peringatan"}</Badge>
              </div>
            ),
          },
          { key: "pengguna", header: "Pengguna", cell: (r) => (<div><p className="font-semibold">{r.pengguna_nama}</p><p className="text-xs text-muted">@{r.username} · {r.peran_nama}</p></div>) },
          { key: "nilai", header: "Jumlah", align: "center", cell: (r) => (<div className="text-xs"><p className="tabular text-base font-bold">{angka(r.nilai)}</p><p className="text-muted">ambang {r.ambang} / {jendela(r.jendela_menit)}</p></div>) },
          { key: "rentang", header: "Rentang akses", hideOnMobile: true, cell: (r) => <span className="text-xs text-muted">{tanggalJam(r.mulai)} – {tanggalJam(r.selesai)}<br />IP {r.ip_terakhir ?? "-"}</span> },
          {
            key: "tinjau",
            header: "Tinjauan",
            cell: (r) => (
              <div className="flex flex-col items-start gap-1.5 text-xs">
                {r.status === "DITINJAU" ? (
                  <>
                    <Badge tone={r.hasil_tinjau === "WAJAR" ? "success" : "danger"}>{r.hasil_tinjau === "WAJAR" ? "Wajar" : "Tindak lanjut"}</Badge>
                    <span className="line-clamp-2 max-w-60 text-muted">{r.peninjau_nama}: {r.catatan_tinjau}</span>
                  </>
                ) : can("keamanan.btg_tinjau") ? (
                  <Button size="xs" variant="outline" onClick={() => setTinjau(r)}>Tinjau</Button>
                ) : (
                  <Badge tone="warning">Menunggu</Badge>
                )}
                <Button size="xs" variant="ghost" icon={<List />} onClick={() => setRincian(r)}>Rincian</Button>
              </div>
            ),
          },
        ]}
      />
      <Pagination meta={data?.meta} onPageChange={(p) => setSt({ anm_page: String(p) })} className="border-t border-border" />
      {tinjau && <TinjauAnomaliDialog anomali={tinjau} onClose={() => setTinjau(null)} />}
      {rincian && <RincianAnomali anomali={rincian} onClose={() => setRincian(null)} />}
    </Card>
  );
}

function SesiPenggunaTab() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const [userId, setUserId] = useState<number | null>(null);
  const { data, isLoading } = useSesiPengguna(userId);
  const act = useKeamananAction();

  const run = async (path: string, method: "post" | "delete", body?: unknown, ok = "Berhasil") => {
    try {
      await act.mutateAsync({ method, path, body });
      toast.success(ok);
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <Card>
      <CardHeader icon={<Laptop />} title="Sesi & 2FA pengguna" description="Keluarkan paksa pengguna (mis. akun dicurigai dipakai orang lain) atau reset 2FA bila HP hilang." />
      <Field label="Pilih pengguna" className="max-w-md">
        <Combobox endpoint="/pengguna/options" value={userId} onChange={(v) => setUserId((v as number) ?? null)} placeholder="Cari nama / username" />
      </Field>
      {userId && (
        <div className="mt-5 space-y-4">
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              size="sm"
              icon={<LogOut />}
              onClick={async () => (await confirm({ title: "Keluarkan pengguna dari semua perangkat?", tone: "danger", confirmText: "Keluarkan" })) && run(`/keamanan/pengguna/${userId}/sesi`, "delete", undefined, "Pengguna dikeluarkan dari semua perangkat")}
            >
              Paksa logout semua perangkat
            </Button>
            {can("keamanan.reset_2fa") && (
              <Button
                variant="outline"
                size="sm"
                icon={<KeyRound />}
                onClick={async () => {
                  const r = await confirm({ title: "Reset verifikasi 2 langkah?", description: "Pengguna harus mendaftar ulang 2FA. Pastikan identitas pemohon sudah diverifikasi langsung.", reason: true, reasonMinLength: 5, reasonLabel: "Alasan (mis. HP hilang, dikonfirmasi tatap muka)", tone: "danger", confirmText: "Reset 2FA" });
                  if (r && r !== true) await run(`/keamanan/pengguna/${userId}/reset-2fa`, "post", { alasan: r.reason }, "2FA di-reset");
                }}
              >
                Reset 2FA
              </Button>
            )}
          </div>
          {isLoading ? (
            <Spinner />
          ) : data?.length ? (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {data.map((s) => (
                <li key={s.keluarga} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <p className="flex items-center gap-2 font-semibold">{ringkasPerangkat(s.user_agent)} {s.is_2fa ? <Badge tone="success">2FA</Badge> : null}</p>
                    <p className="text-xs text-muted">IP {s.ip ?? "-"} · login {tanggalJam(s.login_at)} · aktif {relatif(s.last_used_at)}</p>
                  </div>
                  <Button size="sm" variant="danger-ghost" icon={<LogOut />} onClick={() => run(`/keamanan/sesi/${s.keluarga}`, "delete", undefined, "Perangkat dikeluarkan")}>
                    Keluarkan
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Pengguna ini sedang tidak login di perangkat mana pun.</p>
          )}
        </div>
      )}
    </Card>
  );
}

function LoginTab() {
  const [st, setSt] = useUrlState({ lg_gagal: "", lg_page: "1" });
  const { data, isLoading } = useLoginLog({ gagal: st.lg_gagal || undefined, page: Number(st.lg_page) });
  return (
    <Card padded={false}>
      <div className="flex items-center gap-3 border-b border-border p-4">
        <Select value={st.lg_gagal} onChange={(e) => setSt({ lg_gagal: e.target.value, lg_page: "1" })} className="w-52" options={[{ value: "", label: "Semua login" }, { value: "true", label: "Login gagal saja" }]} />
      </div>
      <DataTable<LoginLog>
        rows={data?.data}
        loading={isLoading}
        rowKey={(r) => r.id}
        columns={[
          { key: "waktu", header: "Waktu", cell: (r) => tanggalJam(r.created_at) },
          { key: "hasil", header: "Hasil", cell: (r) => (r.aksi === "LOGIN" ? <Badge tone="success" dot>Berhasil</Badge> : <Badge tone="danger" dot>Gagal</Badge>) },
          { key: "pengguna", header: "Pengguna", cell: (r) => r.pengguna_nama ?? (typeof r.data?.username === "string" ? `${r.data.username} (tidak cocok)` : "-") },
          { key: "metode", header: "Metode", cell: (r) => (r.data?.metode === "2FA" ? <Badge tone="primary">2FA</Badge> : r.data?.tahap === "2FA" ? <Badge tone="warning">Kode 2FA</Badge> : <span className="text-muted">Password</span>) },
          { key: "ip", header: "IP", cell: (r) => <span className="tabular text-muted">{r.ip ?? "-"}</span> },
        ]}
      />
      <Pagination meta={data?.meta} onPageChange={(p) => setSt({ lg_page: String(p) })} className="border-t border-border" />
    </Card>
  );
}

function IntegritasTab() {
  const [run, setRun] = useState(false);
  const { data, isFetching, refetch } = useIntegritas(run);
  return (
    <Card>
      <CardHeader
        icon={<ShieldCheck />}
        title="Integritas jejak audit"
        description="Setiap catatan audit terkunci dengan rantai hash. Mengubah atau menghapus satu catatan saja akan terdeteksi di sini."
        actions={<Button loading={isFetching} onClick={() => (run ? refetch() : setRun(true))}>Periksa sekarang</Button>}
      />
      {!data && !isFetching && <p className="text-sm text-muted">Tekan &quot;Periksa sekarang&quot; untuk memverifikasi seluruh rantai audit.</p>}
      {data &&
        (data.ok ? (
          <Alert tone="success" title="Rantai audit utuh">
            {angka(data.diperiksa)} catatan diverifikasi (seq terakhir {angka(data.head_seq)}). {data.belum_tersambung > 0 ? `${data.belum_tersambung} catatan lama belum tersambung.` : "Tidak ada catatan tertinggal."}
          </Alert>
        ) : (
          <Alert tone="danger" title="PERINGATAN: jejak audit telah dimanipulasi">
            Kerusakan pertama pada urutan #{data.rusak?.seq} (id {data.rusak?.id ?? "-"}): {data.rusak?.alasan}. Segera amankan server, simpan salinan database, dan laporkan ke penanggung jawab keamanan informasi.
          </Alert>
        ))}
    </Card>
  );
}

function BackupTab() {
  const { data, isLoading } = useBackupStatus();
  const [sekarang] = useState(() => Date.now()); // waktu acuan saat halaman dibuka
  if (isLoading) return <Spinner />;
  const lama = data?.terakhir ? (sekarang - new Date(data.terakhir).getTime()) / 3_600_000 : Infinity;
  return (
    <Card>
      <CardHeader icon={<DatabaseBackup />} title="Cadangan data (backup)" description="Backup terenkripsi harian melindungi data dari kerusakan server & serangan ransomware." />
      {!data?.dikonfigurasi && (
        <Alert tone="danger" title="Backup belum dikonfigurasi">
          Isi BACKUP_KEY & BACKUP_DIR di .env server lalu jadwalkan perintah <code>npm run backup</code> setiap hari (lihat docs/KEAMANAN.md).
        </Alert>
      )}
      {data?.terakhir ? (
        <div className="mt-4 space-y-3">
          <Alert tone={lama > 26 ? "warning" : "success"} title={lama > 26 ? "Backup terakhir lebih dari 1 hari yang lalu" : "Backup berjalan normal"}>
            Terakhir {tanggalJam(data.terakhir)} ({relatif(data.terakhir)}) · {data.file} · {angka((data.ukuran ?? 0) / 1048576, 1)} MB
          </Alert>
          {data.riwayat?.length ? (
            <ul className="divide-y divide-border text-sm">
              {data.riwayat.slice(0, 10).map((r) => (
                <li key={r.waktu} className="flex items-center justify-between py-2">
                  <span className="flex items-center gap-2">{r.ok ? <CheckCircle2 className="size-4 text-success" /> : <AlertTriangle className="size-4 text-danger" />} {tanggalJam(r.waktu)}</span>
                  <span className="tabular text-muted">{angka(r.ukuran / 1048576, 1)} MB</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : (
        <p className="mt-4 text-sm text-muted">{data?.pesan}</p>
      )}
    </Card>
  );
}

export function KeamananPage() {
  const { can } = useAuth();
  const [st, setSt] = useUrlState({ tab: "btg" });
  const tabs = [
    { value: "btg", label: "Akses darurat", icon: <ShieldAlert />, hidden: !can("keamanan.btg_tinjau") },
    { value: "akses", label: "Log akses RM", icon: <Eye />, hidden: !can("keamanan.akses_log") },
    { value: "anomali", label: "Anomali akses", icon: <Radar />, hidden: !can("keamanan.akses_log") },
    { value: "sesi", label: "Sesi & 2FA", icon: <Laptop />, hidden: !can("keamanan.sesi") },
    { value: "login", label: "Riwayat login", icon: <LogIn />, hidden: !can("keamanan.sesi", "audit.lihat") },
    { value: "integritas", label: "Integritas audit", icon: <ShieldCheck />, hidden: !can("keamanan.integritas") },
    { value: "backup", label: "Backup", icon: <DatabaseBackup />, hidden: !can("keamanan.backup", "sistem.kelola") },
  ];
  const visible = tabs.filter((t) => !t.hidden);
  const tab = visible.some((t) => t.value === st.tab) ? st.tab : (visible[0]?.value ?? "btg");

  // Dibuka lewat URL tanpa izin keamanan apa pun → jangan tampilkan ringkasan "0" & tabel kosong
  // yang menyesatkan (semua API-nya 403).
  if (!visible.length) {
    return (
      <div className="space-y-6">
        <PageHeader title="Keamanan & Audit" description="Pantau akses rekam medis, sesi login, integritas jejak audit, dan cadangan data." />
        <Card>
          <EmptyState icon={<ShieldAlert />} title="Tidak ada akses" description="Halaman ini memerlukan izin Keamanan & Audit. Hubungi admin bila Anda memerlukannya." />
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Keamanan & Audit" description="Pantau akses rekam medis, sesi login, integritas jejak audit, dan cadangan data." />
      <Ringkasan />
      <Tabs value={tab} onValueChange={(v) => setSt({ tab: v })} items={tabs}>
        <TabPanel value="btg"><BtgTab /></TabPanel>
        <TabPanel value="akses"><AksesRmTab /></TabPanel>
        <TabPanel value="anomali"><AnomaliTab /></TabPanel>
        <TabPanel value="sesi"><SesiPenggunaTab /></TabPanel>
        <TabPanel value="login"><LoginTab /></TabPanel>
        <TabPanel value="integritas"><IntegritasTab /></TabPanel>
        <TabPanel value="backup"><BackupTab /></TabPanel>
      </Tabs>
    </div>
  );
}
