"use client";

/**
 * DRAWER DETAIL TAGIHAN (layar kerja kasir).
 * Alur: periksa rincian → atur diskon/tanggungan → Finalkan → Bayar → Cetak kuitansi.
 */
import { KontrakInfo } from "@/features/kontrak/kontrak-info";
import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Ban, CheckCircle2, FileText, Lock, LockOpen, Plus, Printer, QrCode, ShieldCheck, Wallet } from "lucide-react";
import { ApiError, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Drawer } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { UangInput } from "@/components/ui/standar-input";
import { useSimulasiKontrak } from "@/features/kontrak/api";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { useBillingAction, useTagihan, METODE_LABEL, PENJAMIN_KLAIM, STATUS_TAGIHAN, type TagihanItem } from "./api";
import { BadgePiutangJkn, JknKasirPanel } from "./jkn-kasir-panel";
import { useSocketEvent } from "@/hooks/use-socket";
import { TambahItemDialog } from "./tambah-item-dialog";
import { KontrakOverrideDialog, type Perbandingan } from "./kontrak-override-dialog";
import { DepositRingkas } from "./deposit-ui";
import { RincianItems, RingkasanTagihan } from "./rincian-items";
import { PorsiPenjaminPanel } from "./porsi-penjamin-panel";
import { BayarDialog } from "./bayar-dialog";
import { BayarOnlineDialog } from "@/features/pembayaran-online/bayar-online-dialog";
import { PembandingEstimasiPanel } from "@/features/estimasi-biaya/pembanding-panel";
import { TpaStatusPanel } from "@/features/tpa/tpa-status-panel";
import { toastHasilAksi } from "@/features/persetujuan/api";

const openPrint = (path: string) => window.open(path, "_blank", "noopener");

export function TagihanDrawer({ id, onOpenChange }: { id: number | null; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const action = useBillingAction();
  const { data: t, isLoading, error, refetch } = useTagihan(id);
  const [bayarOpen, setBayarOpen] = useState(false);
  const [onlineOpen, setOnlineOpen] = useState(false);
  const [diskon, setDiskon] = useState(0);
  const [ditanggung, setDitanggung] = useState(0);
  const [itemOpen, setItemOpen] = useState(false);
  const [override, setOverride] = useState<Perbandingan | null>(null);
  // Simulasi kontrak (null bila penjamin tidak berkontrak) — dipakai untuk peringatan override manual.
  const { data: sim } = useSimulasiKontrak(t && t.penjamin_jenis !== "UMUM" ? t.id : null);
  // Item tagihan bertambah dari pelayanan (tindakan/obat/lab/kamar) → rincian dimuat ulang seketika.
  useSocketEvent(t?.kunjungan_id && t.status === "TERBUKA" ? `kunjungan:${t.kunjungan_id}` : null, "tagihan:item", () => void refetch());

  useEffect(() => {
    if (t) {
      setDiskon(t.diskon);
      setDitanggung(t.ditanggung);
    }
  }, [t]);

  const run = async (method: "post" | "patch", path: string, body: unknown, msg: string) => {
    try {
      const r = await action.mutateAsync({ method, path, body });
      toastHasilAksi(r, () => toast.success(msg));
    } catch (e) {
      toastGagal(e);
    }
  };

  /**
   * Finalkan. Penjamin berkontrak + diskon/tanggungan diisi MANUAL yang berbeda dari hasil kontrak →
   * tampilkan pilihan (terapkan kontrak / pertahankan manual) — tidak lagi ditimpa diam-diam.
   * Server juga menolak (409 KONTRAK_OVERRIDE) bila keputusan belum dikirim → dialog yang sama.
   */
  const finalkan = async () => {
    if (!t) return;
    const beda = sim && t.penyesuaian_manual && (Math.round(sim.hasil.diskon) !== t.diskon || Math.round(sim.hasil.ditanggung) !== t.ditanggung);
    if (beda && sim) {
      setOverride({
        kontrak_nama: sim.kontrak.nama,
        manual_diskon: t.diskon,
        manual_ditanggung: t.ditanggung,
        kontrak_diskon: Math.round(sim.hasil.diskon),
        kontrak_ditanggung: Math.round(sim.hasil.ditanggung),
        kontrak_bagian_pasien: Math.round(sim.hasil.bagian_pasien),
      });
      return;
    }
    if (!(await confirm({ title: "Finalkan tagihan?", description: "Item tagihan akan dikunci. Tindakan/obat baru tidak bisa ditambahkan sampai tagihan dibuka kembali." }))) return;
    try {
      await action.mutateAsync({ method: "post", path: `/billing/tagihan/${t.id}/final` });
      toast.success("Tagihan difinalkan");
    } catch (e) {
      if (e instanceof ApiError && e.code === "KONTRAK_OVERRIDE" && e.fields) setOverride(e.fields as unknown as Perbandingan);
      else if (e instanceof ApiError && e.code === "JKN_TERTUNDA") {
        // Peserta JKN nonaktif sementara (SE 539/2026): tetap finalkan hanya dengan alasan (diaudit).
        const r = await confirm({
          title: "Peserta JKN tertunda — tetap finalkan?",
          description: e.message,
          tone: "danger",
          reason: true,
          reasonMinLength: 5,
          reasonLabel: "Alasan tetap memfinalkan (mis. pasien memilih membayar umum)",
          confirmText: "Tetap finalkan",
        });
        if (r && typeof r === "object") {
          try {
            await action.mutateAsync({ method: "post", path: `/billing/tagihan/${t.id}/final`, body: { abaikan_jkn_tertunda: true, alasan_jkn_tertunda: r.reason } });
            toast.success("Tagihan difinalkan");
          } catch (e2) {
            toastGagal(e2);
          }
        }
      } else toastGagal(e);
    }
  };

  const hapusItem = async (it: TagihanItem) => {
    if (!t) return;
    const r = await confirm({ title: `Hapus item "${it.deskripsi}"?`, tone: "danger", reason: true, reasonLabel: "Alasan menghapus item", confirmText: "Hapus" });
    if (r && typeof r === "object") {
      try {
        await action.mutateAsync({ method: "delete", path: `/billing/tagihan/${t.id}/item/${it.id}`, body: { alasan: r.reason } });
        toast.success("Item dihapus");
      } catch (e) {
        toastGagal(e);
      }
    }
  };

  const editable = t && (t.status === "TERBUKA" || t.status === "FINAL");
  const ditutupPenjamin = Boolean(t && PENJAMIN_KLAIM.includes(t.penjamin_jenis) && t.ditanggung > 0);

  /**
   * Pasien JKN: yang boleh dipungut hanya selisih naik kelas / layanan di luar manfaat JKN
   * (Perpres 82/2018 Ps. 68) → konfirmasi bila sisa melebihi selisih naik kelas.
   */
  const bukaBayar = async () => {
    if (!t) return;
    const sah = t.jkn?.selisih_naik_kelas ?? 0;
    if (t.jkn && t.sisa > sah) {
      const ok = await confirm({
        title: "Pungut biaya dari pasien JKN?",
        description: `Bagian pasien JKN yang sah ${sah > 0 ? `hanya selisih naik kelas ${rupiah(sah)}` : "Rp0"}. Lanjutkan hanya untuk layanan di luar manfaat JKN (mis. atas permintaan pasien, sudah disetujui). Layanan sesuai hak peserta tidak boleh ditagihkan.`,
        tone: "danger",
        confirmText: "Tetap terima pembayaran",
      });
      if (!ok) return;
    }
    setBayarOpen(true);
  };
  const status = t ? STATUS_TAGIHAN[t.status] : null;

  return (
    <Drawer
      open={id !== null}
      onOpenChange={onOpenChange}
      width="max-w-3xl"
      title={t ? `Tagihan ${t.no_tagihan}` : "Tagihan"}
      description={t ? `${t.pasien_nama ?? "-"}${t.no_rm ? ` · RM ${t.no_rm}` : ""}` : undefined}
      footer={
        t && (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex gap-2">
              <Button variant="outline" size="sm" icon={<FileText />} onClick={() => openPrint(`/cetak/rincian-tagihan/${t.id}`)}>
                Rincian
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              {t.status === "TERBUKA" && can("kasir.final") && (
                <Button icon={<Lock />} loading={action.isPending} onClick={finalkan}>
                  Finalkan
                </Button>
              )}
              {t.status === "FINAL" && t.dibayar === 0 && can("kasir.final") && (
                <Button
                  variant="outline"
                  icon={<LockOpen />}
                  onClick={async () => {
                    const r = await confirm({ title: "Buka kembali tagihan?", reason: true, reasonLabel: "Alasan membuka kembali" });
                    if (r && typeof r === "object") run("post", `/billing/tagihan/${t.id}/buka`, { alasan: r.reason }, "Tagihan dibuka kembali");
                  }}
                >
                  Buka kembali
                </Button>
              )}
              {t.status === "FINAL" && t.sisa === 0 && can("kasir.bayar") && (
                // Penjamin klaim/kontrak (BPJS Kesehatan/Ketenagakerjaan, asuransi, perusahaan): bagian penjamin
                // tidak dibayar di kasir — tagihan ditutup sebagai piutang klaim/invoice penjamin.
                <Button
                  variant="success"
                  icon={<ShieldCheck />}
                  onClick={() => run("post", `/billing/tagihan/${t.id}/lunaskan-penjamin`, undefined, ditutupPenjamin ? "Tagihan ditutup — piutang penjamin tercatat" : "Tagihan dilunaskan")}
                >
                  {ditutupPenjamin ? "Ditanggung penjamin — tutup tagihan (piutang klaim)" : "Lunaskan (ditanggung)"}
                </Button>
              )}
              {t.status === "FINAL" && t.sisa > 0 && can("kasir.bayar") && (
                <Button variant="outline" icon={<QrCode />} onClick={() => setOnlineOpen(true)}>
                  Bayar online / QRIS
                </Button>
              )}
              {t.status === "FINAL" && t.sisa > 0 && can("kasir.bayar") && (
                <Button icon={<Wallet />} onClick={bukaBayar}>
                  {t.penjamin_jenis === "UMUM" ? `Bayar ${rupiah(t.sisa)}` : `Bayar bagian pasien ${rupiah(t.sisa)}`}
                </Button>
              )}
            </div>
          </div>
        )
      }
    >
      {isLoading ? (
        <Spinner />
      ) : error || !t ? (
        <ErrorState message={errorMessage(error)} onRetry={refetch} />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {status && <Badge tone={status.tone} dot>{status.label}</Badge>}
            <Badge tone="primary">{t.penjamin_nama}</Badge>
            {t.no_registrasi && <span className="text-muted">{t.no_registrasi}</span>}
            {t.unit_nama && <span className="text-muted">· {t.unit_nama}</span>}
            {t.no_sep && <Badge tone="success">SEP {t.no_sep}</Badge>}
            {t.penjamin_jenis === "BPJS" && t.kunjungan_id && <BadgePiutangJkn status={t.jkn?.klaim_status ?? t.klaim_status} />}
          </div>

          {t.status === "TERBUKA" && (
            <Alert tone="info">Tagihan masih terbuka — item bertambah otomatis dari pelayanan. Finalkan saat pasien akan membayar/pulang.</Alert>
          )}

          {t.jkn_tertunda && ["MENUNGGU", "AKTIF_KEMBALI"].includes(t.jkn_tertunda.status) && (
            <Alert tone="warning" title="Peserta JKN nonaktif sementara (SE 539/2026)">
              {t.jkn_tertunda.status === "MENUNGGU"
                ? `Menunggu reaktivasi s.d. ${t.jkn_tertunda.batas_layanan}. Jangan tagih pasien sebelum status kepesertaan jelas.`
                : "Kepesertaan sudah aktif kembali — konversi penjamin ke JKN di menu JKN Tertunda sebelum memfinalkan."}{" "}
              <Link href="/kontrak-penjamin/jkn-tertunda" className="font-semibold underline">Buka JKN Tertunda</Link>
            </Alert>
          )}
          {t.alat_bantu_no && <Alert tone="info">Tagihan alat bantu kesehatan JKN (non-INA-CBG) — klaim {t.alat_bantu_no}. Bagian ditanggung = nilai klaim BPJS; pasien membayar selisih di atas plafon.</Alert>}

          {t.kontrak_dilewati_alasan && (
            <Alert tone="warning">Kontrak penjamin TIDAK diterapkan — nilai manual dipertahankan: {t.kontrak_dilewati_alasan}</Alert>
          )}

          <div className="space-y-2">
            {t.status === "TERBUKA" && can("kasir.item") && (
              <div className="flex justify-end">
                <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setItemOpen(true)}>
                  Tambah item
                </Button>
              </div>
            )}
            <RincianItems tagihan={t} defaultOpen onHapusItem={can("kasir.item") ? hapusItem : undefined} />
          </div>
          <RingkasanTagihan tagihan={t} />
          {/* [JKN] piutang klaim, selisih naik kelas, bagian pasien yang sah */}
          <JknKasirPanel tagihan={t} />
          {/* Penjamin non-JKN tanpa kontrak & tanpa porsi: bagian dijamin belum diisi → jangan tagih pasien penuh. */}
          {t.penjamin_jenis !== "UMUM" && t.penjamin_jenis !== "BPJS" && !t.multi_penjamin && !sim && t.ditanggung === 0 && t.status !== "LUNAS" && t.status !== "BATAL" && (
            <Alert tone="warning" title={`Bagian ditanggung ${t.penjamin_nama} masih Rp0`}>
              Penjamin ini belum punya kontrak aktif. Isi bagian ditanggung sesuai surat jaminan (mis. JKK BPJS Ketenagakerjaan / GL asuransi) di Penyesuaian — pasien hanya membayar bagian di luar
              jaminan. Kecelakaan kerja ditagihkan ke BPJS Ketenagakerjaan, bukan ke BPJS Kesehatan (Perpres 82/2018 Ps. 52).
            </Alert>
          )}
          {/* [Kontrak penjamin] rincian diskon / eksklusi / plafon untuk asuransi & perusahaan */}
          <KontrakInfo tagihanId={t.id} status={t.status} />
          {/* [Multi-penjamin] porsi per penjamin (COB berjenjang) */}
          <PorsiPenjaminPanel tagihan={t} />
          {/* [Estimasi biaya N2-27] estimasi tertaut vs biaya berjalan */}
          <PembandingEstimasiPanel kunjunganId={t.kunjungan_id} />
          {/* [TPA N3-05] status GL / LOG final penjamin yang dikelola TPA (informasi) */}
          <TpaStatusPanel kunjunganId={t.kunjungan_id} />

          {editable && can("kasir.final") && (
            <div className="rounded-xl border border-border p-4">
              <p className="mb-3 text-sm font-bold">Penyesuaian</p>
              <FormGrid cols={2}>
                <Field label="Diskon" hint={`Maks. ${rupiah(t.total - t.ditanggung)}`}>
                  <div className="flex gap-2">
                    {/* UangInput: koma = desimal. Dulu semua non-digit dibuang → "150.000,50" jadi Rp 15.000.050. */}
                    <UangInput aria-label="Diskon" value={diskon || ""} onChange={(n) => setDiskon(n === "" ? 0 : n)} />
                    <Button
                      variant="outline"
                      disabled={diskon === t.diskon}
                      onClick={async () => {
                        // Cek batas lebih dulu — jangan minta alasan untuk diskon yang pasti ditolak server.
                        if (diskon > t.total - t.ditanggung) return toast.error(`Diskon maksimal ${rupiah(t.total - t.ditanggung)}`);
                        const r = await confirm({ title: `Terapkan diskon ${rupiah(diskon)}?`, reason: true, reasonLabel: "Alasan diskon" });
                        if (r && typeof r === "object") run("patch", `/billing/tagihan/${t.id}/diskon`, { diskon, alasan: r.reason }, "Diskon diperbarui");
                      }}
                    >
                      Terapkan
                    </Button>
                  </div>
                </Field>
                {t.multi_penjamin ? (
                  <p className="self-end text-xs text-muted">Multi-penjamin: bagian ditanggung dihitung otomatis per penjamin (lihat panel Multi-penjamin).</p>
                ) : t.penjamin_jenis !== "UMUM" && (
                  <Field
                    label={`Ditanggung ${t.penjamin_nama}`}
                    hint={
                      sim
                        ? `Penjamin berkontrak (${sim.kontrak.nama}) — nilai manual akan dikonfirmasi saat finalisasi (terapkan kontrak / pertahankan manual).`
                        : t.penjamin_jenis === "BPJS"
                          ? "Otomatis saat finalisasi: total − diskon − selisih naik kelas. Isi manual hanya bila ada layanan di luar manfaat JKN."
                          : "Mis. plafon asuransi / bagian yang dijamin penjamin"
                    }
                  >
                    <div className="flex gap-2">
                      <UangInput aria-label={`Ditanggung ${t.penjamin_nama}`} value={ditanggung || ""} onChange={(n) => setDitanggung(n === "" ? 0 : n)} />
                      <Button variant="outline" disabled={ditanggung === t.ditanggung} onClick={() => run("patch", `/billing/tagihan/${t.id}/penjamin`, { ditanggung }, "Tanggungan diperbarui")}>
                        Simpan
                      </Button>
                    </div>
                    <button type="button" className="mt-1 text-left text-xs font-semibold text-primary-600 hover:underline" onClick={() => setDitanggung(t.total - t.diskon)}>
                      Tanggung penuh ({rupiah(t.total - t.diskon)})
                    </button>
                  </Field>
                )}
              </FormGrid>
            </div>
          )}

          {/* Deposit / uang muka pasien — saldo bisa dipakai lewat metode bayar "Deposit". */}
          {t.pasien_id && (can("kasir.deposit") || (t.deposit_saldo ?? 0) > 0) && (
            <DepositRingkas pasienId={t.pasien_id} pasienNama={t.pasien_nama} kunjunganId={t.kunjungan_id} compact />
          )}

          <div>
            <p className="mb-2 text-sm font-bold">Riwayat pembayaran</p>
            {t.pembayaran.length === 0 ? (
              <p className="text-sm text-muted">Belum ada pembayaran.</p>
            ) : (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {t.pembayaran.map((b) => (
                  <li key={b.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                    <CheckCircle2 className={b.dibatalkan_at ? "size-4 text-subtle" : "size-4 text-success"} />
                    <div className="min-w-0 flex-1">
                      <p className={b.dibatalkan_at ? "font-semibold text-muted line-through" : "font-semibold"}>
                        {b.no_kwitansi} · {METODE_LABEL[b.metode]}
                      </p>
                      <p className="text-xs text-muted">
                        {tanggalJam(b.waktu)} · {b.kasir_nama}
                        {b.referensi ? ` · Ref ${b.referensi}` : ""}
                        {b.dibatalkan_at ? ` · Dibatalkan: ${b.alasan_batal}` : ""}
                      </p>
                    </div>
                    <span className="tabular font-bold">{rupiah(b.jumlah)}</span>
                    {!b.dibatalkan_at && (
                      <div className="flex gap-1">
                        <Button variant="ghost" size="icon-sm" aria-label="Cetak kuitansi" onClick={() => openPrint(`/cetak/kwitansi/${b.id}`)}>
                          <Printer />
                        </Button>
                        {can("kasir.batal") && (
                          <Button
                            variant="danger-ghost"
                            size="icon-sm"
                            aria-label="Batalkan pembayaran"
                            onClick={async () => {
                              const r = await confirm({ title: `Batalkan pembayaran ${b.no_kwitansi}?`, tone: "danger", reason: true, reasonLabel: "Alasan pembatalan", confirmText: "Batalkan" });
                              if (r && typeof r === "object") run("post", `/billing/pembayaran/${b.id}/batal`, { alasan: r.reason }, "Pembayaran dibatalkan");
                            }}
                          >
                            <Ban />
                          </Button>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {t.kunjungan_id && (
            <Link href={`/kunjungan/${t.kunjungan_id}`} className="inline-block text-sm font-semibold text-primary-600 hover:underline">
              Buka rekam medis kunjungan →
            </Link>
          )}

          <TambahItemDialog open={itemOpen} onOpenChange={setItemOpen} tagihan={t} />
          <KontrakOverrideDialog open={override !== null} onOpenChange={(o) => !o && setOverride(null)} tagihan={t} data={override} />
          <BayarDialog open={bayarOpen} onOpenChange={setBayarOpen} tagihan={t} onPaid={(res) => openPrint(`/cetak/kwitansi/${res.pembayaran_id}`)} />
          {/* Pembayaran online (QRIS / payment gateway) — kuitansi dicetak otomatis saat lunas */}
          <BayarOnlineDialog open={onlineOpen} onOpenChange={setOnlineOpen} tagihan={t} onPaid={(pid) => openPrint(`/cetak/kwitansi/${pid}`)} />
        </div>
      )}
    </Drawer>
  );
}
