"use client";

/**
 * RINGKASAN KEUANGAN — posisi kas, piutang (termasuk status klaim BPJS), hutang,
 * kinerja bulan berjalan, tren 6 bulan, dan hal yang perlu ditindaklanjuti.
 */
import Link from "next/link";
import { AlertTriangle, BadgeCheck, HandCoins, Landmark, ReceiptText, TrendingUp, Wallet } from "lucide-react";
import { Card, CardHeader, PageHeader, StatCard } from "@/components/ui/card";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { errorMessage } from "@/lib/api";
import { angka, rupiah, tanggal } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useAkt } from "./api";
import { Rp } from "./components";
import { TrenChart } from "./charts-lazy";

/** Bagian bernilai null = tidak diizinkan untuk peran ini (server menyaring per izin). */
type Ringkasan = {
  per: string;
  akses?: { kas: boolean; piutang: boolean; hutang: boolean; kinerja: boolean };
  kas: { id: number; nama: string; jenis: string; saldo: number }[] | null;
  total_kas: number | null;
  piutang: { porsi: string; jumlah: number; sisa: number }[] | null;
  piutang_bpjs: { status_klaim: string; jumlah: number; sisa: number }[] | null;
  hutang: { sisa: number; lewat: number; tujuh_hari: number } | null;
  bulan_ini: { pendapatan: number; beban: number; laba: number } | null;
  tren: { bulan: string; pendapatan: number; beban: number; laba: number }[] | null;
  jurnal_menunggu: number;
  jurnal_draft: number;
  posting_gagal: number;
};

const KLAIM_LABEL: Record<string, string> = { BELUM_DIAJUKAN: "Belum diajukan", DIAJUKAN: "Diajukan", PENDING: "Pending", DISPUTE: "Dispute" };

export function RingkasanPage() {
  const { can } = useAuth();
  const { data, isLoading, error, refetch } = useAkt<Ringkasan>("/ringkasan");
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;

  const totalPiutang = (data.piutang ?? []).reduce((a, p) => a + p.sisa, 0);
  return (
    <div className="space-y-6">
      <PageHeader title="Ringkasan Keuangan" description={`Posisi per ${tanggal(data.per)} · basis akrual (SAK EP)`} />

      {(data.posting_gagal > 0 || data.jurnal_menunggu > 0) && (
        <div className="grid gap-3 md:grid-cols-2">
          {data.posting_gagal > 0 && (
            <Alert tone="danger" title={`${data.posting_gagal} jurnal otomatis gagal`}>
              Biasanya karena pemetaan akun belum diatur. <Link className="font-semibold underline" href="/akuntansi/tutup-buku">Periksa & posting ulang</Link>
            </Alert>
          )}
          {data.jurnal_menunggu > 0 && can("akuntansi.setujui") && (
            <Alert tone="warning" title={`${data.jurnal_menunggu} jurnal menunggu persetujuan`}>
              <Link className="font-semibold underline" href="/akuntansi/persetujuan">Buka kotak persetujuan</Link>
            </Alert>
          )}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {data.kas && <StatCard label="Kas & setara kas" value={rupiah(data.total_kas ?? 0)} icon={<Wallet />} tone="primary" hint={`${data.kas.length} rekening aktif`} />}
        {data.piutang && <StatCard label="Piutang terbuka" value={rupiah(totalPiutang)} icon={<HandCoins />} tone="info" hint="Pasien + penjamin" />}
        {data.hutang && <StatCard label="Utang pemasok" value={rupiah(data.hutang.sisa)} icon={<ReceiptText />} tone="warning" hint={`${rupiah(data.hutang.tujuh_hari)} jatuh tempo ≤ 7 hari`} />}
        {data.bulan_ini && <StatCard label="Laba bulan ini" value={rupiah(data.bulan_ini.laba)} icon={<TrendingUp />} tone={data.bulan_ini.laba >= 0 ? "success" : "danger"} hint={`Pendapatan ${rupiah(data.bulan_ini.pendapatan)}`} />}
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        {data.tren && (
        <Card className="xl:col-span-2">
          <CardHeader title="Pendapatan & beban 6 bulan terakhir" icon={<TrendingUp />} />
          <TrenChart data={data.tren} />
          {/* overflow-x-auto: di layar 390px kolom laba (angka dalam kurung) melebar → halaman ikut bergeser. */}
          <div className="mt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Tabel tren pendapatan dan beban</caption>
            <thead>
              <tr className="border-b border-border text-xs uppercase text-muted">
                <th className="py-1.5 text-left">Bulan</th>
                <th className="text-right">Pendapatan</th>
                <th className="text-right">Beban</th>
                <th className="text-right">Laba</th>
              </tr>
            </thead>
            <tbody>
              {data.tren.map((t) => (
                <tr key={t.bulan} className="border-b border-border/60">
                  <td className="py-1.5">{t.bulan}</td>
                  <td className="text-right"><Rp v={t.pendapatan} /></td>
                  <td className="text-right"><Rp v={t.beban} /></td>
                  <td className="text-right"><Rp v={t.laba} bold /></td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </Card>
        )}

        <div className="space-y-6">
          {data.kas && (
          <Card>
            <CardHeader title="Saldo kas & bank" icon={<Landmark />} />
            <ul className="space-y-2 text-sm">
              {data.kas.map((k) => (
                <li key={k.id} className="flex items-center justify-between gap-3">
                  <span className="truncate text-muted">{k.nama}</span>
                  <Rp v={k.saldo} bold />
                </li>
              ))}
            </ul>
          </Card>
          )}
          {data.piutang_bpjs && (
          <Card>
            <CardHeader title="Piutang klaim BPJS" icon={<BadgeCheck />} description="Sisa piutang per status klaim" />
            {data.piutang_bpjs.length === 0 ? (
              <p className="text-sm text-muted">Tidak ada piutang BPJS terbuka.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {data.piutang_bpjs.map((p) => (
                  <li key={p.status_klaim} className="flex items-center justify-between gap-3">
                    <span className="text-muted">
                      {KLAIM_LABEL[p.status_klaim] ?? p.status_klaim} <span className="text-xs">({angka(p.jumlah)})</span>
                    </span>
                    <Rp v={p.sisa} bold />
                  </li>
                ))}
              </ul>
            )}
          </Card>
          )}
          {data.hutang && data.hutang.lewat > 0 && (
            <Alert tone="danger" title="Utang lewat jatuh tempo">
              <span className="flex items-center gap-2">
                <AlertTriangle className="size-4" /> {rupiah(data.hutang.lewat)} — <Link href="/akuntansi/hutang?jt=lewat" className="font-semibold underline">lihat</Link>
              </span>
            </Alert>
          )}
        </div>
      </div>
    </div>
  );
}
