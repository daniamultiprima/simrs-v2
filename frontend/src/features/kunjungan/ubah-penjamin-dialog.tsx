"use client";

/**
 * UBAH PENJAMIN / SEP SETELAH PENDAFTARAN — dipakai di daftar Pendaftaran & header RME.
 *
 * PATCH /kunjungan/:id (izin pendaftaran.ubah) dengan aturan server (kunjungan.penjamin.js):
 *  - wajib ALASAN; tercatat di riwayat penjamin (append-only) + jejak audit;
 *  - tagihan FINAL/LUNAS → ditolak (kasir membuka kembali tagihan lebih dulu);
 *  - tagihan TERBUKA dihitung ulang (harga obat per jenis penjamin, tanggungan lama dinolkan);
 *  - BPJS: No. kartu 13 digit; menautkan No. SEP yang sudah terbit (tidak boleh dipakai kunjungan
 *    lain) atau "Terbitkan SEP" lewat bridging VClaim; non-BPJS: No. SEP harus dikosongkan.
 */
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { FileBadge, History, Layers, Link2, Receipt, ShieldAlert } from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { rupiah, tanggalJam } from "@/lib/format";
import { cekNik } from "@/lib/standar";
import type { ID, Option } from "@/lib/types";
import { useAuth } from "@/hooks/use-auth";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { SepFormDialog } from "@/features/bpjs/sep-form";
import { useKunjungan, useUbahKunjungan, type KunjunganDetail } from "./api";
import { MultiPenjaminDialog } from "./multi-penjamin-dialog";
import { JknTertundaForm } from "@/features/kontrak/jkn-tertunda-form";
import { STATUS_JKN, useJknTertundaKunjungan } from "@/features/kontrak/penjaminan-api";

type PenjaminOpt = Option<number> & { jenis?: string };
type Nilai = {
  penjamin_id: ID | null;
  kelas_hak_id: ID | null;
  kelas_hak_nama: string;
  no_kartu: string;
  no_rujukan: string;
  perujuk: string;
  no_sep: string;
};
type Riwayat = {
  id: ID;
  sebelum: Record<string, unknown>;
  sesudah: Record<string, unknown>;
  alasan: string;
  oleh: string | null;
  created_at: string;
  penjamin_lama: string | null;
  penjamin_baru: string | null;
  harga_ulang: { total_lama: number; total_baru: number; item_berubah: unknown[] } | null;
};

const FIELD = ["penjamin_id", "kelas_hak_id", "no_kartu", "no_rujukan", "perujuk", "no_sep"] as const;
const norm = (v: unknown) => (v === undefined || v === null || v === "" ? null : String(v));

function awal(k: KunjunganDetail): Nilai {
  const x = k as KunjunganDetail & { kelas_hak_id?: ID | null };
  return {
    penjamin_id: k.penjamin_id,
    kelas_hak_id: x.kelas_hak_id ?? null,
    kelas_hak_nama: k.kelas_hak_nama ?? "",
    no_kartu: k.no_kartu ?? "",
    no_rujukan: k.no_rujukan ?? "",
    perujuk: k.perujuk ?? "",
    no_sep: k.no_sep ?? "",
  };
}

export function UbahPenjaminDialog({ kunjunganId, open, onOpenChange }: { kunjunganId: ID; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const detail = useKunjungan(open ? kunjunganId : null);
  const ubah = useUbahKunjungan();
  const penjamin = useQuery({ queryKey: ["penjamin-opts"], queryFn: () => api.get<PenjaminOpt[]>("/master/penjamin/options"), staleTime: 5 * 60_000, enabled: open });
  const riwayat = useQuery({
    queryKey: ["kunjungan", "riwayat-penjamin", kunjunganId],
    queryFn: ({ signal }) => api.get<Riwayat[]>(`/kunjungan/${kunjunganId}/riwayat-penjamin`, undefined, signal),
    enabled: open,
  });
  const lihatTagihan = can("kasir.lihat", "rme.lihat");
  const tagihan = useQuery({
    queryKey: ["billing", "kunjungan", kunjunganId, "ringkas"],
    queryFn: ({ signal }) => api.get<{ id: ID; no_tagihan: string; status: string; total: number } | null>(`/billing/kunjungan/${kunjunganId}`, undefined, signal),
    enabled: open && lihatTagihan,
    retry: false,
  });
  const [v, setV] = useState<Nilai | null>(null);
  const [alasan, setAlasan] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const [galat, setGalat] = useState<string | null>(null);
  const [sepOpen, setSepOpen] = useState(false);
  // [Penjaminan lanjutan] multi-penjamin (COB) & peserta JKN nonaktif sementara.
  const [multiOpen, setMultiOpen] = useState(false);
  const [jknOpen, setJknOpen] = useState(false);
  const lihatPenjaminan = can("penjaminan.lihat", "penjaminan.kelola", "pendaftaran.ubah");
  const jkn = useJknTertundaKunjungan(kunjunganId, open && lihatPenjaminan);
  const kirim = useRef(false);

  const k = detail.data;
  const asal = k ? awal(k) : null;
  useEffect(() => {
    if (!open) {
      setV(null);
      setAlasan("");
      setErr({});
      setGalat(null);
    } else if (k && !v) setV(awal(k));
  }, [open, k, v]);

  const set = (p: Partial<Nilai>) => setV((x) => (x ? { ...x, ...p } : x));
  const jenisBaru = penjamin.data?.find((p) => p.value === v?.penjamin_id)?.jenis;
  const isBpjs = jenisBaru === "BPJS";
  const berubah = Boolean(v && asal && FIELD.some((f) => norm(v[f]) !== norm(asal[f])));
  const tagihanTerkunci = tagihan.data && ["FINAL", "LUNAS"].includes(tagihan.data.status);
  const batal = k?.status === "BATAL";

  const simpan = async () => {
    if (!v || !asal || !k || kirim.current) return;
    const e: Record<string, string> = {};
    if (!v.penjamin_id) e.penjamin_id = "Penjamin wajib dipilih";
    // Penjamin BPJS: No. kartu 13 digit ATAU NIK 16 digit (server mengambil No. kartu dari data pasien / VClaim).
    if (isBpjs && v.no_kartu) {
      if (v.no_kartu.length === 16) {
        const pesanNik = cekNik(v.no_kartu);
        if (pesanNik) e.no_kartu = pesanNik;
      } else if (!/^\d{13}$/.test(v.no_kartu)) e.no_kartu = "Isi No. kartu BPJS (13 digit) atau NIK (16 digit)";
    }
    if (!isBpjs && v.no_sep) e.no_sep = "Penjamin bukan BPJS — kosongkan No. SEP";
    if (alasan.trim().length < 5) e.alasan = "Alasan wajib diisi (minimal 5 karakter)";
    setErr(e);
    setGalat(null);
    if (Object.keys(e).length) return;
    const body: Record<string, unknown> = { alasan: alasan.trim() };
    for (const f of FIELD) if (norm(v[f]) !== norm(asal[f])) body[f] = v[f] === "" ? null : v[f];
    kirim.current = true;
    try {
      const r = await ubah.mutateAsync({ id: k.id, data: body });
      const h = (r as KunjunganDetail & { perubahan_jaminan?: { harga_ulang: { total_lama: number; total_baru: number } | null } }).perubahan_jaminan?.harga_ulang;
      toast.success(h ? `Penjamin diperbarui · tagihan ${rupiah(h.total_lama)} → ${rupiah(h.total_baru)}` : "Data penjamin / SEP diperbarui");
      qc.invalidateQueries({ queryKey: ["kunjungan", "riwayat-penjamin", kunjunganId] });
      qc.invalidateQueries({ queryKey: ["billing"] });
      qc.invalidateQueries({ queryKey: ["bpjs", "dokumen"] });
      onOpenChange(false);
    } catch (x) {
      if (x instanceof ApiError && x.fields && x.code === "VALIDATION_ERROR") toastGagal(x, { setFields: setErr });
      else setGalat(errorMessage(x));
      if (x instanceof ApiError && x.code === "TAGIHAN_FINAL") tagihan.refetch();
    } finally {
      kirim.current = false;
    }
  };

  return (
    <>
      <Modal
        open={open}
        onOpenChange={(o) => !ubah.isPending && onOpenChange(o)}
        size="lg"
        title={`Ubah penjamin / SEP${k ? ` — ${k.no_registrasi}` : ""}`}
        description={k ? `${k.pasien_nama ?? ""} · RM ${k.no_rm ?? ""} · ${k.penjamin_nama ?? ""}` : undefined}
        onSubmit={simpan}
        footer={
          <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={ubah.isPending}>
              Batal
            </Button>
            <Button type="submit" loading={ubah.isPending} disabled={!v || !berubah || batal || Boolean(tagihanTerkunci)}>
              Simpan perubahan
            </Button>
          </div>
        }
      >
        {detail.isLoading || (open && !v && !detail.error) ? (
          <Spinner label="Memuat data kunjungan…" />
        ) : detail.error || !k || !v ? (
          <ErrorState message={errorMessage(detail.error)} onRetry={() => detail.refetch()} />
        ) : (
          <div className="space-y-4">
            {batal && <Alert tone="danger">Kunjungan sudah dibatalkan — penjamin tidak dapat diubah.</Alert>}
            {tagihan.data ? (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Receipt className="size-4 text-muted" />
                <span>
                  Tagihan {tagihan.data.no_tagihan} · {rupiah(tagihan.data.total)}
                </span>
                <Badge tone={tagihan.data.status === "TERBUKA" ? "success" : "warning"}>{tagihan.data.status}</Badge>
              </div>
            ) : null}
            {tagihanTerkunci ? (
              <Alert tone="warning" title="Tagihan sudah difinalkan / lunas">
                Minta kasir membuka kembali tagihan (Kasir → Buka kembali) sebelum mengubah penjamin atau SEP, agar tagihan dapat dihitung ulang.
              </Alert>
            ) : (
              <p className="text-xs text-subtle">Tagihan yang masih terbuka dihitung ulang otomatis (harga obat sesuai jenis penjamin baru; tanggungan penjamin lama dinolkan).</p>
            )}
            {galat ? <Alert tone="danger">{galat}</Alert> : null}

            <FormGrid cols={2}>
              <Field label="Penjamin / cara bayar" required error={err.penjamin_id}>
                <Select
                  value={v.penjamin_id ?? ""}
                  onChange={(e) => set({ penjamin_id: e.target.value ? Number(e.target.value) : null })}
                  placeholder="— Pilih —"
                  invalid={!!err.penjamin_id}
                  options={(penjamin.data ?? []).map((p) => ({ value: p.value, label: p.label }))}
                />
              </Field>
              <Field label="Hak kelas" error={err.kelas_hak_id} hint="Hak kelas peserta (BPJS kelas 1/2/3 / plan asuransi). Kelas rawat inap diubah lewat Pindah Bed.">
                <Combobox
                  endpoint="/master/kelas/options"
                  value={v.kelas_hak_id}
                  initialLabel={v.kelas_hak_nama || undefined}
                  onChange={(id, o) => set({ kelas_hak_id: (id as number) ?? null, kelas_hak_nama: o?.label ?? "" })}
                  placeholder="Tidak ditentukan"
                />
              </Field>
              <Field
                label={isBpjs ? "No. kartu BPJS / NIK" : "No. kartu / polis"}
                required={isBpjs}
                error={err.no_kartu}
                hint={isBpjs ? "13 digit No. kartu, atau 16 digit NIK (No. kartu dicarikan otomatis) — kosong = No. BPJS di data pasien" : undefined}
              >
                <Input
                  value={v.no_kartu}
                  inputMode={isBpjs ? "numeric" : undefined}
                  autoComplete="off"
                  invalid={!!err.no_kartu}
                  onChange={(e) => set({ no_kartu: isBpjs ? e.target.value.replace(/\D/g, "").slice(0, 16) : e.target.value.slice(0, 30) })}
                />
              </Field>
              <Field label="No. rujukan" error={err.no_rujukan}>
                <Input value={v.no_rujukan} onChange={(e) => set({ no_rujukan: e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 40) })} placeholder="mis. 0101R0011025P000123" />
              </Field>
              <Field label="Faskes / dokter perujuk" error={err.perujuk} className="sm:col-span-2">
                <Input value={v.perujuk} maxLength={150} onChange={(e) => set({ perujuk: e.target.value })} />
              </Field>
              {(isBpjs || v.no_sep) && (
                <Field
                  label="No. SEP"
                  error={err.no_sep}
                  className="sm:col-span-2"
                  hint={isBpjs ? "Tautkan SEP yang sudah terbit (mis. dibuat di aplikasi VClaim), atau terbitkan lewat bridging." : "Penjamin bukan BPJS — kosongkan No. SEP (hapus SEP aktif di menu BPJS → SEP)."}
                >
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                      value={v.no_sep}
                      invalid={!!err.no_sep}
                      leading={<Link2 className="size-4" />}
                      onChange={(e) => set({ no_sep: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 30) })}
                      placeholder="mis. 0301R0011125V000123"
                    />
                    {isBpjs && !asal?.no_sep && asal && penjamin.data?.find((p) => p.value === asal.penjamin_id)?.jenis === "BPJS" && can("bpjs.sep", "pendaftaran.ubah") ? (
                      <Button variant="outline" icon={<FileBadge />} onClick={() => setSepOpen(true)} className="shrink-0">
                        Terbitkan SEP
                      </Button>
                    ) : null}
                  </div>
                  {isBpjs && asal && penjamin.data?.find((p) => p.value === asal.penjamin_id)?.jenis !== "BPJS" ? (
                    <p className="mt-1 text-xs text-subtle">Untuk menerbitkan SEP baru via BPJS: simpan penjamin BPJS lebih dulu, lalu buka dialog ini lagi.</p>
                  ) : null}
                </Field>
              )}
              <Field label="Alasan perubahan" required error={err.alasan} className="sm:col-span-2" hint="Dicatat di riwayat penjamin & jejak audit.">
                <Textarea
                  rows={2}
                  maxLength={255}
                  value={alasan}
                  invalid={!!err.alasan}
                  onChange={(e) => {
                    setAlasan(e.target.value);
                    if (err.alasan) setErr((x) => ({ ...x, alasan: "" }));
                  }}
                  placeholder="mis. pasien menunjukkan kartu BPJS aktif / salah pilih penjamin saat daftar"
                />
              </Field>
            </FormGrid>

            {lihatPenjaminan && (
              <div className="rounded-xl border border-border p-3">
                <p className="mb-2 text-sm font-semibold">Penjaminan lanjutan</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" icon={<Layers />} onClick={() => setMultiOpen(true)}>
                    Multi-penjamin (KLL / kecelakaan kerja / asuransi tambahan)
                  </Button>
                  {jkn.data ? (
                    <Badge tone={STATUS_JKN[jkn.data.status].tone}>JKN tertunda: {STATUS_JKN[jkn.data.status].label} · batas {jkn.data.batas_layanan}</Badge>
                  ) : (
                    can("penjaminan.kelola") && !batal && (
                      <Button size="sm" variant="outline" icon={<ShieldAlert />} onClick={() => setJknOpen(true)}>
                        Peserta JKN nonaktif sementara
                      </Button>
                    )
                  )}
                </div>
                <p className="mt-2 text-xs text-subtle">
                  Multi-penjamin: tagihan dibagi otomatis per penjamin saat difinalkan. JKN nonaktif sementara: pasien tetap dilayani (SE 539/2026), tagihan ditahan sampai konversi ke JKN — kelola di menu JKN Tertunda.
                </p>
              </div>
            )}

            <div className="border-t border-border pt-3">
              <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                <History className="size-4" /> Riwayat perubahan penjamin
              </p>
              {riwayat.isLoading ? (
                <p className="text-xs text-muted">Memuat…</p>
              ) : riwayat.error ? (
                <p className="text-xs text-danger">{errorMessage(riwayat.error)}</p>
              ) : !riwayat.data?.length ? (
                <p className="text-xs text-subtle">Belum pernah diubah.</p>
              ) : (
                <ul className="space-y-2">
                  {riwayat.data.map((r) => (
                    <li key={r.id} className="rounded-lg bg-surface-2 px-3 py-2 text-xs">
                      <div className="flex flex-wrap justify-between gap-2">
                        <span className="font-semibold">
                          {"multi_penjamin" in r.sesudah
                            ? `Multi-penjamin: ${(r.sesudah.multi_penjamin as unknown[]).length ? `${(r.sesudah.multi_penjamin as unknown[]).length} penjamin berurutan` : "dikosongkan (satu penjamin)"}`
                            : r.penjamin_lama === r.penjamin_baru
                              ? r.penjamin_baru
                              : `${r.penjamin_lama ?? "-"} → ${r.penjamin_baru ?? "-"}`}
                          {norm(r.sebelum.no_sep) !== norm(r.sesudah.no_sep) ? ` · SEP ${r.sebelum.no_sep ?? "-"} → ${r.sesudah.no_sep ?? "-"}` : ""}
                        </span>
                        <span className="text-muted">
                          {tanggalJam(r.created_at)} · {r.oleh ?? "-"}
                        </span>
                      </div>
                      <p className="mt-0.5 text-muted">{r.alasan}</p>
                      {r.harga_ulang ? (
                        <p className="mt-0.5 text-muted">
                          Tagihan {rupiah(r.harga_ulang.total_lama)} → {rupiah(r.harga_ulang.total_baru)}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </Modal>
      {k && multiOpen && <MultiPenjaminDialog kunjunganId={k.id} pasienId={k.pasien_id} open={multiOpen} onOpenChange={setMultiOpen} />}
      {k && jknOpen && (
        <JknTertundaForm
          open={jknOpen}
          onOpenChange={setJknOpen}
          kunjungan={{ id: k.id, no_registrasi: k.no_registrasi, pasien_id: k.pasien_id, jenis: k.jenis, waktu_daftar: k.waktu_daftar, no_kartu: k.no_kartu ?? k.no_bpjs, no_sep: k.no_sep, penjamin_id: k.penjamin_id, no_rm: k.no_rm, pasien_nama: k.pasien_nama, penjamin_nama: k.penjamin_nama }}
          onSaved={() => jkn.refetch()}
        />
      )}
      <SepFormDialog
        open={sepOpen}
        onOpenChange={setSepOpen}
        kunjunganId={kunjunganId}
        onCreated={() => {
          qc.invalidateQueries({ queryKey: ["bpjs", "dokumen"] });
          qc.invalidateQueries({ queryKey: ["kunjungan"] });
          setV(null); // muat ulang nilai (No. SEP baru dari server)
        }}
      />
    </>
  );
}
