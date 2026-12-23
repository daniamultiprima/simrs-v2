"use client";

/**
 * DETAIL PASIEN — profil, alergi terstruktur, riwayat kunjungan, keluarga.
 */
import { lazy, Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, Baby, CalendarPlus, FolderOpen, GitMerge, History, IdCard, KeyRound, Pencil, Printer, Trash2, Users, ShieldCheck, TriangleAlert } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { ApiError, errorMessage } from "@/lib/api";
import { jenisKelamin, tanggal, tanggalJam, telepon } from "@/lib/format";
import { Card, DescList } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { ErrorState, Spinner } from "@/components/ui/feedback";
import { Tabs, TabPanel } from "@/components/ui/tabs";
import { DataTable } from "@/components/ui/data-table";
import { useConfirm } from "@/components/ui/confirm";
import { useDeletePasien, usePasien, useRiwayatPasien, type RiwayatKunjungan } from "./api";
import { CekPesertaHasil, CekPesertaTombol, useCekPeserta } from "@/features/bpjs/cek-peserta";
import { PasienFoto, FOTO_KET } from "./pasien-foto";
import { PortalAkunPanel } from "./portal-akun-panel";
import { PasienIhsPanel } from "@/features/satusehat/pasien-ihs-panel";
import { RiwayatWajahPanel } from "@/features/dukcapil/riwayat-wajah";
import { usePernah } from "@/hooks/use-pernah";
import { AlergiBanner } from "@/features/alergi/alergi-banner";
import { IZIN_LIHAT_ALERGI } from "@/features/alergi/izin";

// PERFORMA: bagian yang tidak tampil di awal dimuat lazy — form ubah pasien (zod, wilayah,
// validator standar), panel dokumen (penampil media), & panel akses rekam medis.
const PasienForm = lazy(() => import("./pasien-form").then((m) => ({ default: m.PasienForm })));
const LampiranPanel = lazy(() => import("@/components/media/lampiran-panel").then((m) => ({ default: m.LampiranPanel })));
const AlergiPanel = lazy(() => import("@/features/alergi/alergi-panel").then((m) => ({ default: m.AlergiPanel })));
const JadwalImunisasiCard = lazy(() => import("@/features/imunisasi/jadwal-imunisasi-card").then((m) => ({ default: m.JadwalImunisasiCard })));
const TumbuhKembangPanel = lazy(() => import("@/features/tumbuh-kembang/tumbuh-kembang-panel").then((m) => ({ default: m.TumbuhKembangPanel })));
const PasienAksesPanel = lazy(() => import("@/features/keamanan/pasien-akses-panel").then((m) => ({ default: m.PasienAksesPanel })));
const RiwayatUsgPasien = lazy(() => import("@/features/usg/usg-panel").then((m) => ({ default: m.RiwayatUsgPasien })));

const JENIS_LABEL = { RJ: "Rawat Jalan", IGD: "Gawat Darurat", RI: "Rawat Inap" } as const;

export function PasienDetailPage({ id }: { id: number }) {
  const router = useRouter();
  const { can } = useAuth();
  const confirm = useConfirm();
  const { data: p, isLoading, error, refetch } = usePasien(id);
  const riwayat = useRiwayatPasien(id);
  const del = useDeletePasien();
  const [tab, setTab] = useState("profil");
  const [editOpen, setEditOpen] = useState(false);
  const formTerpasang = usePernah(editOpen);
  const cekBpjs = useCekPeserta({ nik: p?.nik, noKartu: p?.no_bpjs });
  // Data ganda yang sudah digabung → arahkan ke No. RM tujuan (backend 410 PASIEN_DIGABUNG).
  const tujuanGabung = error instanceof ApiError && error.code === "PASIEN_DIGABUNG" ? Number(error.fields?.digabung_ke_id) || null : null;
  useEffect(() => {
    if (!tujuanGabung) return;
    toast.info(errorMessage(error));
    router.replace(`/pasien/${tujuanGabung}`);
  }, [tujuanGabung, error, router]);

  if (isLoading || tujuanGabung) return <Spinner />;
  if (error || !p) return <ErrorState message={errorMessage(error)} error={error} onRetry={refetch} />;

  const domisili = p.domisili_sama === 0 || p.domisili_sama === false
    ? [p.alamat_domisili, p.rt_domisili && `RT ${p.rt_domisili}`, p.rw_domisili && `RW ${p.rw_domisili}`, p.domisili_wilayah].filter(Boolean).join(", ")
    : "Sama dengan alamat identitas";
  const bolehCekBpjs = Boolean(p.no_bpjs || p.nik) && can("bpjs.lihat", "pendaftaran.lihat", "klaim.lihat");
  const alamatLengkap = [p.alamat, p.rt && `RT ${p.rt}`, p.rw && `RW ${p.rw}`, p.kelurahan_nama, p.kecamatan_nama, p.kabupaten_nama, p.provinsi_nama].filter(Boolean).join(", ");

  const onDelete = async () => {
    if (!(await confirm({ title: "Hapus data pasien?", description: "Hanya bisa dilakukan untuk pasien yang belum pernah berkunjung (salah input).", tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await del.mutateAsync(id);
      toast.success("Data pasien dihapus");
      router.replace("/pasien");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <div className="space-y-6">
      <Link href="/pasien" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> Data Pasien
      </Link>

      {/* Kartu identitas */}
      <Card className="overflow-hidden p-0">
        <div className="h-20 bg-gradient-to-r from-primary-600 to-primary-800" />
        <div className="-mt-10 flex flex-wrap items-end justify-between gap-4 px-6 pb-5">
          {/* Hanya foto yang menumpang di banner; nama & badge selalu di bawah banner agar terbaca. */}
          <div className="flex min-w-0 items-start gap-4">
            <PasienFoto pasienId={p.id} nama={p.nama} canEdit={can("pasien.ubah", "pasien.tambah")} />
            <div className="min-w-0 pt-12">
              <h1 className="text-xl font-extrabold tracking-tight">{p.nama}</h1>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
                <Badge tone="primary">RM {p.no_rm}</Badge>
                <span>{jenisKelamin(p.jenis_kelamin)}</span>·<span>{p.umur.teks}</span>
                {p.no_bpjs && <Badge tone="success">BPJS {p.no_bpjs}</Badge>}
                {p.is_meninggal ? <Badge>Meninggal</Badge> : null}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" icon={<Printer />} onClick={() => window.open(`/cetak/kartu-pasien/${p.id}`, "_blank")}>
              Kartu / Label
            </Button>
            <Button variant="outline" size="sm" icon={<Printer />} onClick={() => window.open(`/cetak/label-pasien/${p.id}?ukuran=a4&jumlah=30`, "_blank")}>
              Stiker RM (A4)
            </Button>
            {can("pasien.gabung") && (
              <Button variant="outline" size="sm" icon={<GitMerge />} onClick={() => router.push(`/pasien/gabung?pasien=${p.id}`)} title="Cari & gabungkan data pasien ganda">
                Cari Data Ganda
              </Button>
            )}
            {can("pasien.ubah") && (
              <Button variant="outline" size="sm" icon={<Pencil />} onClick={() => setEditOpen(true)}>
                Ubah
              </Button>
            )}
            {can("pendaftaran.tambah") && !p.is_meninggal && (
              <Button size="sm" icon={<CalendarPlus />} onClick={() => router.push(`/pendaftaran/baru?pasien=${p.id}`)}>
                Daftarkan Kunjungan
              </Button>
            )}
          </div>
        </div>
        {/* Alergi TERSTRUKTUR (P1-09): merah = berlaku, hijau = NKA, kuning = belum dikaji; klik untuk rincian. */}
        <div className="px-6 pb-5 empty:hidden">
          <AlergiBanner pasienId={p.id} fallback={p.alergi} />
        </div>
      </Card>

      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "profil", label: "Profil", icon: <IdCard /> },
          { value: "alergi", label: "Alergi", icon: <TriangleAlert />, hidden: !can(...IZIN_LIHAT_ALERGI) },
          { value: "riwayat", label: "Riwayat Kunjungan", icon: <History />, badge: riwayat.data?.length ? <Badge>{riwayat.data.length}</Badge> : null },
          { value: "keluarga", label: "Keluarga", icon: <Users /> },
          { value: "dokumen", label: "Dokumen", icon: <FolderOpen /> },
          // Anak < 18 tahun: jadwal imunisasi (KMK 1098/2024) & tumbuh kembang (PMK 2/2020, PMK 66/2014).
          { value: "anak", label: "Imunisasi & Tumbuh Kembang", icon: <Baby />, hidden: !anakDiBawah18(p.tanggal_lahir) || !can("rme.lihat", "rme.tulis", "imunisasi.lihat", "imunisasi.catat") },
          // Riwayat laporan USG terstruktur + grafik pertumbuhan janin (modules/usg).
          { value: "usg", label: "USG", hidden: !can("rme.lihat", "radiologi.lihat") },
          // KEAMANAN: status rahasia & log siapa membuka rekam medis (hanya untuk yang berwenang)
          { value: "keamanan", label: "Akses RM", icon: <ShieldCheck />, hidden: !can("keamanan.akses_log", "akses.rahasia") },
          // Super Admin: reset password portal pasien yang lupa password (wajib alasan, tercatat di audit).
          { value: "portal", label: "Akun Portal", icon: <KeyRound />, hidden: !can("sistem.kelola") },
        ]}
      >
        <TabPanel value="profil">
          <Card>
            {/* SATUSEHAT: IHS Number pasien (cari dari NIK / NIK ibu untuk bayi) */}
            <div className="mb-5">
              <PasienIhsPanel pasienId={p.id} ihsNumber={p.ihs_number} bayi={!p.nik && p.umur.tahun < 1} />
            </div>
            <DescList
              cols={3}
              items={[
                p.kewarganegaraan && p.kewarganegaraan !== "Indonesia"
                  ? { label: `Kewarganegaraan · ${p.jenis_identitas_lain ?? "Identitas"}`, value: [p.kewarganegaraan, p.no_identitas_lain].filter(Boolean).join(" · ") }
                  : { label: "NIK", value: p.nik },
                {
                  label: "No. BPJS",
                  // [BPJS] Cek status kepesertaan JKN (VClaim) tepat di samping nomor yang dipakai (No. kartu, atau NIK).
                  value: bolehCekBpjs ? (
                    <span className="flex flex-wrap items-center gap-2">
                      <span>{p.no_bpjs ?? "-"}</span>
                      <CekPesertaTombol state={cekBpjs} label="Cek status peserta" />
                    </span>
                  ) : (
                    p.no_bpjs
                  ),
                },
                { label: "Tempat, tanggal lahir", value: `${p.tempat_lahir ?? "-"}, ${tanggal(p.tanggal_lahir)}` },
                { label: "Golongan darah", value: p.golongan_darah === "-" ? "-" : `${p.golongan_darah} ${p.rhesus === "?" ? "" : `Rh${p.rhesus}`}` },
                { label: "Agama", value: p.agama_nama ?? p.agama },
                { label: "Status kawin", value: p.status_kawin_nama ?? p.status_kawin },
                { label: "Pendidikan", value: p.pendidikan_nama ?? p.pendidikan },
                { label: "Pekerjaan", value: p.pekerjaan_nama ?? p.pekerjaan },
                { label: "Penjamin default", value: p.penjamin_nama },
                { label: "No. HP", value: telepon(p.no_hp, "") || null },
                { label: "Telepon rumah", value: telepon(p.telepon_rumah, "") || null },
                { label: "Email", value: p.email },
                { label: "Suku · Bahasa", value: [p.suku, p.bahasa].filter(Boolean).join(" · ") },
                { label: "Nama ibu kandung", value: p.nama_ibu },
                { label: "Alamat (identitas)", value: alamatLengkap },
                { label: "Alamat domisili", value: domisili },
                { label: "Terdaftar sejak", value: tanggal(p.created_at) },
              ]}
            />
            <div className="mt-4 empty:hidden">
              <CekPesertaHasil state={cekBpjs} />
            </div>
            {/* N3-12: riwayat & tombol verifikasi wajah Dukcapil (tersembunyi bila belum aktif & tanpa riwayat). */}
            <div className="mt-4 empty:hidden">
              <RiwayatWajahPanel pasienId={p.id} />
            </div>
            {can("pasien.hapus") && (
              <div className="mt-6 border-t border-border pt-4">
                <Button variant="danger-ghost" size="sm" icon={<Trash2 />} onClick={onDelete} loading={del.isPending}>
                  Hapus pasien (salah input)
                </Button>
              </div>
            )}
          </Card>
        </TabPanel>

        <TabPanel value="alergi">
          <Suspense fallback={<Spinner />}>
            <AlergiPanel pasienId={p.id} />
          </Suspense>
        </TabPanel>

        <TabPanel value="riwayat">
          <Card padded={false}>
            <DataTable<RiwayatKunjungan>
              rows={riwayat.data}
              loading={riwayat.isLoading}
              rowKey={(r) => r.id}
              onRowClick={can("rme.lihat", "rme.tulis") ? (r) => router.push(`/kunjungan/${r.id}`) : undefined}
              columns={[
                { key: "waktu", header: "Tanggal", cell: (r) => tanggalJam(r.waktu_daftar), className: "whitespace-nowrap" },
                { key: "jenis", header: "Jenis", cell: (r) => <Badge tone={r.jenis === "IGD" ? "danger" : r.jenis === "RI" ? "info" : "primary"}>{JENIS_LABEL[r.jenis]}</Badge> },
                { key: "unit", header: "Unit / Dokter", cell: (r) => (<div><p className="font-semibold">{r.unit_nama}</p><p className="text-xs text-muted">{r.dokter_nama ?? "-"}</p></div>) },
                { key: "diagnosa", header: "Diagnosis", cell: (r) => <span className="line-clamp-2 text-muted">{r.diagnosa ?? "-"}</span> },
                { key: "penjamin", header: "Penjamin", cell: (r) => r.penjamin_nama, hideOnMobile: true },
                { key: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
              ]}
            />
          </Card>
        </TabPanel>

        <TabPanel value="keluarga">
          <Card>
            {p.kontak?.length ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {p.kontak.map((k, i) => (
                  <div key={k.id ?? i} className="rounded-xl border border-border p-4">
                    <p className="font-semibold">
                      {k.nama} {k.is_penanggung ? <Badge tone="primary" className="ml-1">Penanggung jawab</Badge> : null}
                    </p>
                    <p className="text-sm text-muted">{k.hubungan} · {telepon(k.no_hp)}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted">Belum ada data keluarga.</p>
            )}
          </Card>
        </TabPanel>
        {can("sistem.kelola") && (
          <TabPanel value="portal">
            <PortalAkunPanel pasienId={p.id} nama={p.nama} />
          </TabPanel>
        )}
        {anakDiBawah18(p.tanggal_lahir) && (
          <TabPanel value="anak">
            <Suspense fallback={<Spinner />}>
              <div className="space-y-4">
                {can("imunisasi.lihat", "imunisasi.catat", "rme.lihat") && <JadwalImunisasiCard pasienId={p.id} />}
                {can("rme.lihat", "rme.tulis") && <TumbuhKembangPanel pasienId={p.id} writable={can("rme.tulis")} />}
              </div>
            </Suspense>
          </TabPanel>
        )}
        <TabPanel value="usg">
          <Suspense fallback={<Spinner />}>
            <RiwayatUsgPasien pasienId={p.id} />
          </Suspense>
        </TabPanel>
        <TabPanel value="keamanan">
          <Suspense fallback={<Spinner />}>
            <PasienAksesPanel pasienId={p.id} isRahasia={(p as { is_rahasia?: number }).is_rahasia} alasanRahasia={(p as { alasan_rahasia?: string | null }).alasan_rahasia} />
          </Suspense>
        </TabPanel>
        {/* Scan identitas & dokumen penjaminan (KTP, KK, kartu BPJS/asuransi, rujukan). */}
        <TabPanel value="dokumen">
          <Card>
            <Suspense fallback={<Spinner />}>
              <LampiranPanel
                entitas="pasien"
                entitasId={p.id}
                title="Dokumen pasien"
                canUpload={can("pasien.ubah", "pasien.tambah")}
                jenisOptions={["KTP", "KK", "Kartu BPJS", "Kartu Asuransi", "Surat Rujukan", "Akta Lahir", "Lainnya"]}
                filter={(l) => l.keterangan !== FOTO_KET}
              />
            </Suspense>
          </Card>
        </TabPanel>
      </Tabs>

      {formTerpasang && (
        <Suspense fallback={null}>
          <PasienForm open={editOpen} onOpenChange={setEditOpen} pasien={p} />
        </Suspense>
      )}
    </div>
  );
}

/** Pasien anak (< 18 tahun) — tab imunisasi & tumbuh kembang. */
function anakDiBawah18(tanggalLahir: string | null | undefined) {
  if (!tanggalLahir) return false;
  const [y, m, d] = String(tanggalLahir).slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return false;
  const now = new Date();
  const umur = now.getFullYear() - y - (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d) ? 1 : 0);
  return umur < 18;
}
