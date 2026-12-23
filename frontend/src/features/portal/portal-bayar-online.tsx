"use client";

/**
 * BAYAR TAGIHAN ONLINE DI PORTAL PASIEN (QRIS / halaman pembayaran penyedia).
 * - Nominal = sisa tagihan, dihitung server (pasien tidak mengetik nominal).
 * - Status dipantau otomatis (polling); setelah lunas, rincian tagihan diperbarui.
 * - Setelah kembali dari halaman pembayaran penyedia, status tetap diambil dari server
 *   (parameter di URL tidak dipercaya).
 */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CreditCard, Link2, QrCode } from "lucide-react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/feedback";
import { LABEL_METODE_PG, type MetodePG, type OpsiPG, type ProviderPG, type TransaksiPG } from "@/features/pembayaran-online/api";
import { TampilanTransaksi } from "@/features/pembayaran-online/tampilan-transaksi";
import { portalApi, usePortalQuery } from "./portal-api";
import { PortalCard } from "./portal-shell";
import { usePortalI18n } from "./i18n";

const BASE = "/pembayaran-online";
/** Label metode bahasa Inggris (label Indonesia dari LABEL_METODE_PG modul pembayaran online). */
const METODE_EN: Record<MetodePG, string> = { QRIS: "QRIS (scan on screen)", LINK: "Payment page (VA, e-wallet, card)", VA: "Bank virtual account (transfer)" };

export function PortalBayarOnline({ tagihanId, sisa }: { tagihanId: number; sisa: number }) {
  const qc = useQueryClient();
  const { t: tr, rupiah, galat } = usePortalI18n();
  const opsi = usePortalQuery<OpsiPG[]>(["pg-opsi"], `${BASE}/opsi`, { enabled: sisa > 0 });
  const riwayat = usePortalQuery<TransaksiPG[]>(["pg-tagihan", tagihanId], `${BASE}/tagihan/${tagihanId}`);
  const [trxId, setTrxId] = useState<number | null>(null);
  const [pilihan, setPilihan] = useState<{ provider: ProviderPG; metode: MetodePG } | null>(null);
  const [membuat, setMembuat] = useState(false);

  // Lanjutkan transaksi yang masih menunggu (mis. setelah kembali dari halaman pembayaran).
  useEffect(() => {
    if (trxId === null && riwayat.data) {
      const aktif = riwayat.data.find((t) => t.status === "MENUNGGU");
      if (aktif) setTrxId(aktif.id);
    }
  }, [riwayat.data, trxId]);
  useEffect(() => {
    if (!pilihan && opsi.data?.length) setPilihan({ provider: opsi.data[0].provider, metode: opsi.data[0].metode[0] });
  }, [opsi.data, pilihan]);

  const trx = useQuery({
    queryKey: ["portal", "pg-trx", trxId],
    queryFn: ({ signal }) => portalApi.get<TransaksiPG>(`${BASE}/transaksi/${trxId}`, signal),
    enabled: Boolean(trxId),
    refetchInterval: (q) => (q.state.data?.status === "MENUNGGU" ? 4000 : false),
  });
  const t = trx.data;

  useEffect(() => {
    if (t?.status === "DIBAYAR") {
      qc.invalidateQueries({ queryKey: ["portal", "tagihan"] });
      qc.invalidateQueries({ queryKey: ["portal", "pg-tagihan", tagihanId] });
    }
  }, [t?.status, qc, tagihanId]);

  const buat = async () => {
    if (!pilihan) return;
    setMembuat(true);
    try {
      const r = await portalApi.post<TransaksiPG>(`${BASE}/tagihan/${tagihanId}`, pilihan);
      qc.setQueryData(["portal", "pg-trx", r.id], r);
      setTrxId(r.id);
      // Halaman pembayaran penyedia → langsung diarahkan.
      if (r.metode === "LINK" && r.redirect_url) window.location.assign(r.redirect_url);
    } catch (e) {
      toast.error(galat(e));
    } finally {
      setMembuat(false);
    }
  };

  const batal = async () => {
    if (!t) return;
    try {
      await portalApi.post(`${BASE}/transaksi/${t.id}/batal`);
      toast.success(tr("Pembayaran dibatalkan", "Payment cancelled"));
      await trx.refetch();
    } catch (e) {
      toast.error(galat(e));
    }
  };

  if (t) {
    return (
      <PortalCard>
        <p className="mb-3 font-bold">{tr("Pembayaran online", "Online payment")}</p>
        <TampilanTransaksi trx={t} diterimaPada={trx.dataUpdatedAt} mode="portal" qrGambarUrl={`/api/v1/portal${BASE}/transaksi/${t.id}/qr`} />
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {t.status === "MENUNGGU" && t.sumber === "PORTAL" && (
            <Button variant="ghost" size="sm" onClick={batal}>
              {tr("Batalkan", "Cancel")}
            </Button>
          )}
          {t.status !== "MENUNGGU" && t.status !== "DIBAYAR" && sisa > 0 && (
            <Button variant="outline" size="sm" onClick={() => setTrxId(null)}>
              {tr("Buat pembayaran baru", "Create a new payment")}
            </Button>
          )}
        </div>
      </PortalCard>
    );
  }

  if (sisa <= 0) return null;
  if (opsi.isLoading) return null;
  if (!opsi.data?.length) return <Alert tone="info">{tr("Pelunasan dapat dilakukan di kasir rumah sakit.", "Payment can be made at the hospital cashier.")}</Alert>;

  return (
    <PortalCard>
      <p className="font-bold">{tr("Bayar sekarang", "Pay now")}</p>
      <p className="mb-3 text-sm text-muted">
        {tr("Sisa tagihan", "Outstanding amount")} <b className="tabular text-fg">{rupiah(sisa)}</b>. {tr("Pilih cara pembayaran:", "Choose a payment method:")}
      </p>
      <div className="space-y-2" role="radiogroup" aria-label={tr("Cara pembayaran", "Payment method")}>
        {opsi.data.flatMap((o) =>
          o.metode.map((m) => {
            const aktif = pilihan?.provider === o.provider && pilihan.metode === m;
            const melebihi = m === "QRIS" && sisa > o.qris_maks;
            return (
              <button
                key={`${o.provider}-${m}`}
                type="button"
                role="radio"
                aria-checked={aktif}
                disabled={melebihi}
                onClick={() => setPilihan({ provider: o.provider, metode: m })}
                className={cn(
                  "flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm font-semibold transition-colors disabled:opacity-50",
                  aktif ? "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300" : "border-border-strong",
                )}
              >
                {m === "QRIS" ? <QrCode className="size-5 shrink-0" /> : o.provider === "STRIPE" ? <CreditCard className="size-5 shrink-0" /> : <Link2 className="size-5 shrink-0" />}
                <span>
                  {tr(LABEL_METODE_PG[m], METODE_EN[m])}
                  <span className="block text-xs font-normal text-muted">
                    {tr("melalui", "via")} {o.nama}
                    {o.mode === "DEV" ? ` ${tr("(uji coba)", "(test mode)")}` : ""}
                    {melebihi ? ` · ${tr("maks.", "max.")} ${rupiah(o.qris_maks)}` : ""}
                  </span>
                </span>
              </button>
            );
          }),
        )}
      </div>
      <Button className="mt-4 w-full" size="lg" onClick={buat} loading={membuat} disabled={!pilihan}>
        {tr("Bayar", "Pay")} {rupiah(sisa)}
      </Button>
      <p className="mt-2 text-center text-xs text-muted">{tr("Status pembayaran dikonfirmasi langsung oleh penyedia pembayaran. Jangan menutup halaman sampai status berubah.", "The payment status is confirmed directly by the payment provider. Do not close this page until the status changes.")}</p>
    </PortalCard>
  );
}
