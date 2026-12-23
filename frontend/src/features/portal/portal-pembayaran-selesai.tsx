"use client";

/**
 * Isi halaman /portal/pembayaran-selesai (bilingual). KEAMANAN: sengaja tidak membaca parameter URL
 * & tidak menampilkan status — status resmi hanya dari server (lihat app/portal/pembayaran-selesai).
 */
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { PemilihBahasa, usePortalI18n } from "./i18n";

export function PortalPembayaranSelesai() {
  const { t } = usePortalI18n();
  return (
    <main className="grid min-h-dvh place-items-center bg-bg p-6">
      <div className="w-full max-w-sm">
        <div className="mb-3 flex justify-end">
          <PemilihBahasa />
        </div>
        <div className="rounded-2xl border border-border bg-surface p-6 text-center shadow-soft">
          <CheckCircle2 className="mx-auto size-12 text-primary-600" />
          <h1 className="mt-3 text-lg font-extrabold">{t("Terima kasih", "Thank you")}</h1>
          <p className="mt-2 text-sm text-muted">
            {t(
              "Bila pembayaran sudah Anda selesaikan, konfirmasi dari penyedia pembayaran akan tercatat otomatis di rumah sakit dalam beberapa saat. Status resmi dapat dilihat di menu Tagihan portal pasien atau ditanyakan ke kasir.",
              "If you have completed the payment, confirmation from the payment provider will be recorded automatically at the hospital within a few moments. The official status can be seen in the Bills menu of the patient portal or checked with the cashier.",
            )}
          </p>
          <Link href="/portal/tagihan" className="mt-5 inline-flex h-10 items-center justify-center rounded-lg bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700">
            {t("Lihat tagihan saya", "View my bills")}
          </Link>
          <p className="mt-3 text-xs text-subtle">{t("Anda dapat menutup halaman ini dengan aman.", "You can safely close this page.")}</p>
        </div>
      </div>
    </main>
  );
}
