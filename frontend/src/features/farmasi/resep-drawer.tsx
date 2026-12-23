"use client";

/**
 * DRAWER PROSES RESEP (apoteker / TTK):
 *   Baru → Telaah (checklist) → Siapkan (jumlah diberikan) → Serahkan (penerima)
 *   + Retur setelah diserahkan, Batal sebelum diserahkan.
 *   [Keselamatan obat] penanda LASA (nama tall-man) / high-alert / AWaRe, indikasi & persetujuan PPRA per
 *   item; [P2-20] syarat serah obat per penjamin (setelah lunas / tertutup deposit).
 *   [N2-25] penanda racikan per resep (koreksi apoteker saat telaah, wajib alasan);
 *   [N2-26] item yang diberikan kurang dari resep WAJIB dicatat alasan & tindak lanjutnya (diganti /
 *   beli di luar); pasien JKN + obat FORNAS/formularium yang dibeli di luar berhak penggantian biaya.
 */
import { useState } from "react";
import { toast } from "sonner";
import { CheckCheck, ClipboardCheck, HandHeart, PackageCheck, Printer, RotateCcw, Tag, XCircle } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { parseRupiah } from "@/lib/standar/uang";
import { cn } from "@/lib/cn";
import { angka, jenisKelamin, rupiah, tanggalJam, umur } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Drawer } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { Field } from "@/components/ui/field";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { DescList } from "@/components/ui/card";
import { Alert, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { ALASAN_KOSONG, JENIS_RESEP_LABEL, namaObat, STATUS_GANTI, STATUS_RESEP, TELAAH_CHECKLIST, TINDAK_LANJUT, useFarmasiAction, useResep, type Resep } from "./api";
import { BARANG_FARMASI } from "./jenis-barang";
import { ApotekOnlinePanel } from "@/features/bpjs/apotek-online-panel";
import { NamaObat, ObatBadges } from "@/features/farmasi-klinis/shared";

/** Jalankan aksi; true bila berhasil (form bisa dikosongkan). */
type RunFn = (path: string, body: unknown, msg: string) => Promise<boolean>;

/** Jumlah dari input teks (format Indonesia "1,5" didukung). Kosong/tidak valid → NaN. */
const jumlah = (v: string | undefined) => parseRupiah(v ?? "") ?? NaN;

function Telaah({ resep, onRun, pending }: { resep: Resep; onRun: RunFn; pending: boolean }) {
  const [check, setCheck] = useState<Record<string, Record<string, boolean>>>({});
  const [catatan, setCatatan] = useState("");
  const [error, setError] = useState("");
  // [N2-25] Penanda racikan per resep — awal dari server (otomatis dari item racikan).
  const [racikan, setRacikan] = useState(Boolean(Number(resep.racikan)));
  const [alasanRacik, setAlasanRacik] = useState("");
  const [errRacik, setErrRacik] = useState("");
  const ubahRacik = racikan !== Boolean(Number(resep.racikan));
  const semua = TELAAH_CHECKLIST.every((g) => g.items.every((i) => check[g.key]?.[i.key]));
  // Ketiga aspek (administratif, farmasetik, klinis) selalu dikirim lengkap — poin yang tidak dicentang = tidak sesuai.
  const simpan = () => {
    if (!semua && !catatan.trim()) {
      setError("Ada poin yang tidak sesuai — tuliskan tindak lanjut / hasil konfirmasi ke dokter penulis resep");
      return;
    }
    setError("");
    if (ubahRacik && !alasanRacik.trim()) {
      setErrRacik("Alasan perubahan penanda racikan wajib diisi");
      return;
    }
    setErrRacik("");
    const telaah = Object.fromEntries(TELAAH_CHECKLIST.map((g) => [g.key, Object.fromEntries(g.items.map((i) => [i.key, Boolean(check[g.key]?.[i.key])]))]));
    onRun(
      `/farmasi/resep/${resep.id}/telaah`,
      { telaah, catatan: catatan.trim() || null, ...(ubahRacik ? { racikan, racikan_alasan: alasanRacik.trim() } : {}) },
      "Telaah tersimpan",
    );
  };
  const setAll = () => setCheck(Object.fromEntries(TELAAH_CHECKLIST.map((g) => [g.key, Object.fromEntries(g.items.map((i) => [i.key, true]))])));

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="font-bold">Telaah Resep</h3>
        <Button size="xs" variant="outline" icon={<CheckCheck />} onClick={setAll}>
          Semua sesuai
        </Button>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {TELAAH_CHECKLIST.map((g) => (
          <div key={g.key} className="rounded-xl border border-border p-3">
            <p className="mb-2 text-sm font-semibold">{g.label}</p>
            <div className="space-y-1.5">
              {g.items.map((i) => (
                <label key={i.key} className="flex cursor-pointer items-start gap-2 text-[13px]">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 accent-[var(--brand)]"
                    checked={Boolean(check[g.key]?.[i.key])}
                    onChange={(e) => setCheck((c) => ({ ...c, [g.key]: { ...c[g.key], [i.key]: e.target.checked } }))}
                  />
                  {i.label}
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>
      <Field label="Catatan telaah / rekomendasi ke dokter" required={!semua} error={error} hint={semua ? "Opsional bila semua poin sesuai." : undefined}>
        <Textarea rows={2} value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={500} invalid={!!error} />
      </Field>
      {!semua && <Alert tone="warning">Poin yang tidak dicentang dianggap tidak sesuai. Konfirmasikan ke dokter penulis resep dan catat tindak lanjutnya.</Alert>}
      <div className="space-y-2 rounded-xl border border-border p-3">
        <Checkbox
          label={`Resep racikan (standar waktu tunggu ${racikan ? "≤ 60" : "≤ 30"} menit)`}
          checked={racikan}
          onChange={(e) => setRacikan(e.target.checked)}
        />
        <p className="text-xs text-muted">Ditandai otomatis dari item racikan. Ubah bila penyiapan memang memerlukan peracikan (mis. tablet digerus menjadi puyer) atau sebaliknya.</p>
        {ubahRacik && (
          <Field label="Alasan perubahan penanda racikan" required error={errRacik}>
            <Input value={alasanRacik} onChange={(e) => setAlasanRacik(e.target.value)} maxLength={255} invalid={!!errRacik} />
          </Field>
        )}
      </div>
      <div className="flex justify-end">
        <Button icon={<ClipboardCheck />} loading={pending} onClick={simpan}>
          Simpan Telaah
        </Button>
      </div>
    </section>
  );
}

function Siapkan({ resep, onRun, pending }: { resep: Resep; onRun: RunFn; pending: boolean }) {
  // Isi awal sekali saat dipasang (komponen di-key per resep) — bukan setiap refetch: event socket resep
  // lain di depo memicu refetch dan isian petugas yang sedang diketik tidak boleh tertimpa.
  // Ditampilkan dalam format Indonesia ("2,5", "1.500") — bukan "2.50" mentah dari DECIMAL server.
  const [qty, setQty] = useState<Record<number, string>>(() => Object.fromEntries((resep.items ?? []).map((i) => [i.id, angka(i.qty_diberikan ?? i.qty, 2)])));
  const kurang = (resep.items ?? []).filter((i) => jumlah(qty[i.id]) > i.stok_tersedia);
  const tidakValid = (resep.items ?? []).filter((i) => {
    const q = jumlah(qty[i.id]);
    return !(q >= 0) || q > Number(i.qty);
  });
  // [N2-26] Item yang diberikan kurang dari resep → wajib catatan alasan & tindak lanjut.
  type Kosong = { alasan: string; tindak_lanjut: string; pengganti_barang_id: number | null; konfirmasi_dokter: string; catatan: string };
  const [kosong, setKosong] = useState<Record<number, Kosong>>({});
  const [errKosong, setErrKosong] = useState<Record<number, string>>({});
  const kurangDiberi = (resep.items ?? []).filter((i) => {
    const q = jumlah(qty[i.id]);
    return q >= 0 && q < Number(i.qty);
  });
  const isiKosong = (id: number) => kosong[id] ?? { alasan: "", tindak_lanjut: "TIDAK_ADA", pengganti_barang_id: null, konfirmasi_dokter: "", catatan: "" };
  const setK = (id: number, patch: Partial<Kosong>) => setKosong((k) => ({ ...k, [id]: { ...isiKosong(id), ...patch } }));
  const jkn = /bpjs|jkn/i.test(resep.penjamin_nama ?? "");
  const cekKosong = () => {
    const err: Record<number, string> = {};
    for (const i of kurangDiberi) {
      const k = isiKosong(i.id);
      if (!k.alasan) err[i.id] = "Pilih alasan";
      else if (k.alasan === "LAINNYA" && !k.catatan.trim()) err[i.id] = "Jelaskan alasan lainnya";
      else if (k.tindak_lanjut === "BELI_LUAR" && !ALASAN_KOSONG[k.alasan]?.kekosongan) err[i.id] = "Beli di luar hanya untuk alasan ketersediaan obat";
      else if (k.tindak_lanjut === "DIGANTI" && (!k.pengganti_barang_id || !k.konfirmasi_dokter.trim())) err[i.id] = "Pilih obat pengganti & isi nama dokter/pasien yang menyetujui";
    }
    setErrKosong(err);
    return Object.keys(err).length === 0;
  };
  const payloadKosong = () =>
    kurangDiberi.map((i) => {
      const k = isiKosong(i.id);
      return {
        item_id: i.id,
        alasan: k.alasan,
        tindak_lanjut: k.tindak_lanjut,
        pengganti_barang_id: k.tindak_lanjut === "DIGANTI" ? k.pengganti_barang_id : null,
        konfirmasi_dokter: k.tindak_lanjut === "DIGANTI" ? k.konfirmasi_dokter.trim() : null,
        catatan: k.catatan.trim() || null,
      };
    });

  return (
    <section className="space-y-3">
      <h3 className="font-bold">Penyiapan Obat</h3>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-sm">
          <thead className="bg-surface-2 text-xs text-muted">
            <tr>
              <th className="px-3 py-2 text-left">Obat</th>
              <th className="px-3 py-2 text-right">Diresepkan</th>
              <th className="w-32 px-3 py-2 text-left">Diberikan</th>
              <th className="px-3 py-2 text-right">Stok depo</th>
            </tr>
          </thead>
          <tbody>
            {resep.items?.map((i) => (
              <tr key={i.id} className="border-t border-border">
                <td className="px-3 py-2">
                  <p className="font-semibold">{namaObat(i)}</p>
                  <p className="text-xs text-muted">
                    {i.racikan_grup ? `${i.racikan_grup} · ` : ""}
                    {i.signa}
                  </p>
                </td>
                <td className="tabular px-3 py-2 text-right">{angka(i.qty, 2)}</td>
                <td className="px-3 py-2">
                  <Input className="h-8" inputMode="decimal" value={qty[i.id] ?? ""} onChange={(e) => setQty((q) => ({ ...q, [i.id]: e.target.value }))} aria-label={`Jumlah diberikan ${i.barang_nama}`} />
                </td>
                <td className={cn("tabular px-3 py-2 text-right", jumlah(qty[i.id]) > i.stok_tersedia ? "font-bold text-danger" : "text-muted")}>{angka(i.stok_tersedia, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {kurang.length > 0 && <Alert tone="danger">Stok tidak cukup untuk: {kurang.map((i) => i.barang_nama).join(", ")}. Kurangi jumlah diberikan atau mutasi stok dari gudang.</Alert>}
      {tidakValid.length > 0 && <Alert tone="warning">Jumlah diberikan harus diisi 0 s.d. jumlah diresepkan: {tidakValid.map((i) => i.barang_nama).join(", ")}.</Alert>}
      {kurangDiberi.length > 0 && (
        <div className="space-y-3 rounded-xl border border-warning/40 bg-warning-soft/40 p-3">
          <p className="text-sm font-semibold">Obat diberikan kurang dari resep — catat alasan & tindak lanjut</p>
          {kurangDiberi.map((i) => {
            const k = isiKosong(i.id);
            const kosongStok = ALASAN_KOSONG[k.alasan]?.kekosongan;
            return (
              <div key={i.id} className="space-y-2 rounded-lg border border-border bg-surface p-3">
                <p className="text-sm font-semibold">
                  {namaObat(i)} <span className="font-normal text-muted">— kurang {angka(Number(i.qty) - jumlah(qty[i.id]), 2)} {i.satuan}</span>
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Field label="Alasan" required>
                    <Select value={k.alasan} onChange={(e) => setK(i.id, { alasan: e.target.value, ...(ALASAN_KOSONG[e.target.value]?.kekosongan ? {} : k.tindak_lanjut === "BELI_LUAR" ? { tindak_lanjut: "TIDAK_ADA" } : {}) })} placeholder="Pilih alasan" options={Object.entries(ALASAN_KOSONG).map(([value, a]) => ({ value, label: a.label }))} />
                  </Field>
                  <Field label="Tindak lanjut" required>
                    <Select
                      value={k.tindak_lanjut}
                      onChange={(e) => setK(i.id, { tindak_lanjut: e.target.value })}
                      options={Object.entries(TINDAK_LANJUT).filter(([v]) => v !== "BELI_LUAR" || kosongStok).map(([value, label]) => ({ value, label }))}
                    />
                  </Field>
                  {k.tindak_lanjut === "DIGANTI" && (
                    <>
                      <Field label="Obat pengganti" required>
                        <Combobox<number> endpoint="/master/barang/options" params={BARANG_FARMASI} value={k.pengganti_barang_id} onChange={(v) => setK(i.id, { pengganti_barang_id: v })} placeholder="Cari obat pengganti..." />
                      </Field>
                      <Field label="Disetujui oleh (dokter/pasien)" required hint="PP 51/2009 Ps. 24 — tulis resep pengganti melalui dokter bila perlu">
                        <Input value={k.konfirmasi_dokter} onChange={(e) => setK(i.id, { konfirmasi_dokter: e.target.value })} maxLength={150} />
                      </Field>
                    </>
                  )}
                  <Field label="Catatan" className="sm:col-span-2" required={k.alasan === "LAINNYA"}>
                    <Input value={k.catatan} onChange={(e) => setK(i.id, { catatan: e.target.value })} maxLength={500} />
                  </Field>
                </div>
                {k.tindak_lanjut === "BELI_LUAR" && jkn && <Alert tone="info">Pasien JKN: bila obat termasuk FORNAS/formularium RS, pasien berhak penggantian biaya. Minta pasien menyimpan nota pembelian (dicatat di menu Kekosongan Obat).</Alert>}
                {errKosong[i.id] && <p className="text-xs font-semibold text-danger">{errKosong[i.id]}</p>}
              </div>
            );
          })}
        </div>
      )}
      <div className="flex justify-end">
        <Button
          icon={<PackageCheck />}
          disabled={kurang.length > 0 || tidakValid.length > 0}
          loading={pending}
          onClick={() => {
            if (!cekKosong()) return;
            onRun(
              `/farmasi/resep/${resep.id}/siapkan`,
              { items: (resep.items ?? []).map((i) => ({ id: i.id, qty_diberikan: jumlah(qty[i.id]) })), kekosongan: payloadKosong() },
              "Obat disiapkan — siap diserahkan",
            );
          }}
        >
          Obat Siap
        </Button>
      </div>
    </section>
  );
}

function Serahkan({ resep, onRun, pending }: { resep: Resep; onRun: RunFn; pending: boolean }) {
  const [penerima, setPenerima] = useState(resep.pasien_nama ?? "");
  const [identitas, setIdentitas] = useState(false);
  const [pio, setPio] = useState(false);
  const [pioCatatan, setPioCatatan] = useState("");
  const siap = Boolean(penerima.trim()) && identitas && pio;
  return (
    <section className="space-y-3">
      <h3 className="font-bold">Penyerahan Obat</h3>
      <Alert tone="info">Pastikan identitas pasien (nama & tanggal lahir / No. RM) sesuai, lalu berikan informasi obat (PIO).</Alert>
      <Field label="Diterima oleh" required>
        <Input value={penerima} onChange={(e) => setPenerima(e.target.value)} maxLength={150} placeholder="Nama penerima (pasien / keluarga)" />
      </Field>
      <div className="space-y-2 rounded-xl border border-border p-3">
        <Checkbox label="Identitas pasien sudah dicocokkan (nama & tanggal lahir / No. RM)" checked={identitas} onChange={(e) => setIdentitas(e.target.checked)} />
        <Checkbox label="Informasi obat (PIO) sudah diberikan: nama obat, dosis, cara & waktu pakai, efek samping, penyimpanan" checked={pio} onChange={(e) => setPio(e.target.checked)} />
      </div>
      <Field label="Catatan PIO" hint="Opsional — mis. edukasi khusus atau penerima bukan pasien.">
        <Input value={pioCatatan} onChange={(e) => setPioCatatan(e.target.value)} maxLength={255} />
      </Field>
      <div className="flex justify-end">
        <Button
          variant="success"
          icon={<HandHeart />}
          disabled={!siap}
          loading={pending}
          onClick={() => onRun(`/farmasi/resep/${resep.id}/serahkan`, { diterima_oleh: penerima.trim(), identitas_dicek: identitas, pio, pio_catatan: pioCatatan.trim() || null }, "Obat diserahkan")}
        >
          Serahkan Obat
        </Button>
      </div>
    </section>
  );
}

function Retur({ resep, onRun, pending }: { resep: Resep; onRun: RunFn; pending: boolean }) {
  const confirm = useConfirm();
  const [qty, setQty] = useState<Record<number, string>>({});
  const items = (resep.items ?? []).filter((i) => Number(i.qty_diberikan) > 0);
  const payload = items.filter((i) => jumlah(qty[i.id]) > 0).map((i) => ({ id: i.id, qty: jumlah(qty[i.id]) }));
  const lebih = items.filter((i) => jumlah(qty[i.id]) > Number(i.qty_diberikan));
  if (!items.length) return null;
  return (
    <section className="space-y-3">
      <h3 className="font-bold">Retur Obat</h3>
      <p className="text-sm text-muted">Isi jumlah obat yang dikembalikan pasien. Stok dikembalikan ke batch asal & tagihan disesuaikan otomatis.</p>
      <div className="space-y-2">
        {items.map((i) => (
          <div key={i.id} className="flex items-center gap-3 text-sm">
            <span className="flex-1">
              {namaObat(i)} <span className="text-muted">(diberikan {angka(i.qty_diberikan, 2)})</span>
            </span>
            <Input className="h-8 w-28" inputMode="decimal" placeholder="0" value={qty[i.id] ?? ""} onChange={(e) => setQty((q) => ({ ...q, [i.id]: e.target.value }))} />
          </div>
        ))}
      </div>
      <div className="flex justify-end">
        {lebih.length > 0 && <span className="mr-auto self-center text-sm text-danger">Jumlah retur melebihi jumlah diberikan: {lebih.map((i) => i.barang_nama).join(", ")}</span>}
        <Button
          variant="outline"
          icon={<RotateCcw />}
          disabled={!payload.length || lebih.length > 0}
          loading={pending}
          onClick={async () => {
            // Retur mengubah stok & tagihan pasien → konfirmasi dulu (QA3: dulu langsung diproses sekali klik).
            const ok = await confirm({
              title: "Proses retur obat?",
              description: `${payload.map((p) => `${namaObat(items.find((i) => i.id === p.id)!)} ${angka(p.qty, 2)}`).join(", ")} dikembalikan ke stok depo dan tagihan pasien disesuaikan.`,
              confirmText: "Proses retur",
            });
            if (!ok) return;
            // Kosongkan isian setelah berhasil agar retur yang sama tidak terkirim dua kali.
            if (await onRun(`/farmasi/resep/${resep.id}/retur`, { items: payload }, "Retur obat tersimpan")) setQty({});
          }}
        >
          Proses Retur
        </Button>
      </div>
    </section>
  );
}

export function ResepDrawer({ resepId, onOpenChange }: { resepId: number | null; onOpenChange: (o: boolean) => void }) {
  const { can, user } = useAuth();
  // Telaah resep = kewenangan apoteker (aturan sama di server); TTK tetap bisa menyiapkan & menyerahkan.
  const bolehTelaah = can("farmasi.telaah") && (!user?.nakesId || user.nakesProfesi === "APOTEKER");
  const confirm = useConfirm();
  const { data: r, isLoading } = useResep(resepId);
  const action = useFarmasiAction();

  const run = async (path: string, body: unknown, msg: string) => {
    try {
      await action.mutateAsync({ path, body });
      toast.success(msg);
      return true;
    } catch (e) {
      toast.error(errorMessage(e), { duration: 8000 });
      return false;
    }
  };
  const batal = async () => {
    const res = await confirm({ title: `Batalkan resep ${r?.no_resep}?`, tone: "danger", reason: true });
    if (res && res !== true) run(`/farmasi/resep/${r!.id}/batal`, { alasan: res.reason }, "Resep dibatalkan");
  };

  const total = (r?.items ?? []).reduce((s, i) => s + Number(i.qty_diberikan ?? i.qty) * i.harga, 0);

  return (
    <Drawer
      open={resepId !== null}
      onOpenChange={onOpenChange}
      width="max-w-4xl"
      title={r ? r.no_resep : "Resep"}
      description={r ? `${r.pasien_nama}${r.no_rm ? ` · RM ${r.no_rm}` : ""}` : undefined}
      footer={
        r && (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div>
              {["DIKIRIM", "DITELAAH", "DISIAPKAN"].includes(r.status) && (can("farmasi.telaah") || can("farmasi.serah")) && (
                <Button variant="danger-ghost" icon={<XCircle />} onClick={batal}>
                  Batalkan
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button variant="outline" icon={<Printer />} onClick={() => window.open(`/cetak/resep/${r.id}`, "_blank")}>
                Resep
              </Button>
              {["DITELAAH", "DISIAPKAN", "DISERAHKAN"].includes(r.status) && (
                <Button variant="outline" icon={<Tag />} onClick={() => window.open(`/cetak/etiket/${r.id}`, "_blank")}>
                  Etiket
                </Button>
              )}
            </div>
          </div>
        )
      }
    >
      {isLoading || !r ? (
        <Spinner />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={r.status} map={STATUS_RESEP} />
            <Badge>{JENIS_RESEP_LABEL[r.jenis]}</Badge>
            {r.is_cito ? <Badge tone="danger">CITO</Badge> : null}
            {Number(r.racikan) ? <Badge tone="accent">Racikan · ≤ 60 menit</Badge> : <Badge>Non-racikan · ≤ 30 menit</Badge>}
            {r.antrean_kode && <Badge tone="info">Antrean {r.antrean_kode}</Badge>}
          </div>
          {r.alergi && <Alert tone="danger" title="Alergi pasien">{r.alergi}</Alert>}
          {/* [P2-20] syarat serah obat per penjamin — server menolak penyerahan bila belum terpenuhi */}
          {r.syarat_serah && ["DIKIRIM", "DITELAAH", "DISIAPKAN"].includes(r.status) && (
            <Alert tone={r.syarat_serah.boleh ? "info" : "warning"} title={`Serah obat: ${r.syarat_serah.syarat === "LUNAS" ? "setelah lunas" : "setelah lunas / tertutup deposit"} (${r.syarat_serah.penjamin})`}>
              {r.syarat_serah.pesan}
            </Alert>
          )}
          <DescList
            cols={3}
            items={[
              { label: "Pasien", value: r.jenis_kelamin ? `${r.pasien_nama} (${jenisKelamin(r.jenis_kelamin)}, ${umur(r.tanggal_lahir)})` : r.pasien_nama },
              { label: "Asal", value: r.unit_asal_nama ?? "Penjualan bebas" },
              { label: "Dokter", value: r.dokter_nama },
              { label: "Penjamin", value: r.penjamin_nama ?? "Umum" },
              { label: "Waktu resep", value: tanggalJam(r.waktu_resep) },
              { label: "Apoteker", value: r.apoteker_nama },
              { label: "Diserahkan", value: r.waktu_serah ? `${tanggalJam(r.waktu_serah)} — ${r.diterima_oleh}` : "-" },
              { label: "Perkiraan biaya", value: rupiah(total) },
              { label: "Catatan", value: r.catatan },
            ]}
          />

          <section>
            <h3 className="mb-2 font-bold">Isi Resep</h3>
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead className="bg-surface-2 text-xs text-muted">
                  <tr>
                    <th className="px-3 py-2 text-left">Obat</th>
                    <th className="px-3 py-2 text-left">Aturan pakai</th>
                    <th className="px-3 py-2 text-right">Jumlah</th>
                    <th className="px-3 py-2 text-right">Diberikan</th>
                  </tr>
                </thead>
                <tbody>
                  {r.items?.map((i) => (
                    <tr key={i.id} className="border-t border-border">
                      <td className="px-3 py-2">
                        <p className="font-semibold">
                          {i.racikan_grup && <Badge tone="accent" className="mr-1.5">{i.racikan_grup}</Badge>}
                          <NamaObat o={{ nama: i.barang_nama, nama_tallman: i.nama_tallman }} />
                          {i.kekuatan ? ` ${i.kekuatan}` : ""}
                        </p>
                        <ObatBadges o={i} className="mt-1" />
                        {i.indikasi && <p className="text-xs text-muted">Indikasi: {i.indikasi}</p>}
                        {i.ppra_permintaan_id ? <p className="text-xs font-semibold text-success">Terkait permintaan PPRA #{i.ppra_permintaan_id}</p> : null}
                        {i.racikan_grup && <p className="text-xs text-muted">{i.racikan_nama ?? "Racikan"} · {i.racikan_jumlah ?? "-"} bks</p>}
                        {["PSIKOTROPIKA", "NARKOTIKA"].includes(i.golongan) && <Badge tone="danger" className="mt-1">{i.golongan}</Badge>}
                      </td>
                      <td className="px-3 py-2">{i.signa}{i.rute ? <span className="text-muted"> · {i.rute}</span> : null}</td>
                      <td className="tabular px-3 py-2 text-right">{angka(i.qty, 2)} {i.satuan}</td>
                      <td className="tabular px-3 py-2 text-right">{i.qty_diberikan == null ? "-" : angka(i.qty_diberikan, 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {(r.kekosongan?.length ?? 0) > 0 && (
            <section>
              <h3 className="mb-2 font-bold">Item tidak/sebagian terlayani</h3>
              <div className="space-y-2">
                {r.kekosongan!.map((k) => (
                  <div key={k.id} className="rounded-xl border border-border p-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold">{k.barang_nama}{k.kekuatan ? ` ${k.kekuatan}` : ""}</p>
                      <Badge tone={k.jenis === "TIDAK_TERLAYANI" ? "danger" : "warning"}>{k.jenis === "TIDAK_TERLAYANI" ? "Tidak terlayani" : "Sebagian"} · kurang {angka(k.qty_kurang, 2)}</Badge>
                      {Number(k.hak_penggantian) ? <Badge tone={STATUS_GANTI[k.penggantian_status].tone}>Penggantian JKN: {STATUS_GANTI[k.penggantian_status].label}</Badge> : null}
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      {k.alasan_label} · {TINDAK_LANJUT[k.tindak_lanjut]}
                      {k.pengganti_nama ? ` → ${k.pengganti_nama} (disetujui ${k.konfirmasi_dokter})` : ""}
                      {k.catatan ? ` · ${k.catatan}` : ""}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {r.status === "DIKIRIM" && bolehTelaah && <Telaah key={r.id} resep={r} onRun={run} pending={action.isPending} />}
          {r.status === "DIKIRIM" && can("farmasi.telaah") && !bolehTelaah && <Alert tone="info">Resep menunggu telaah apoteker. Penyiapan obat dapat dilakukan setelah resep ditelaah.</Alert>}
          {r.status === "DITELAAH" && can("farmasi.serah") && <Siapkan key={r.id} resep={r} onRun={run} pending={action.isPending} />}
          {r.status === "DISIAPKAN" && can("farmasi.serah") && <Serahkan key={r.id} resep={r} onRun={run} pending={action.isPending} />}
          {r.status === "DISERAHKAN" && can("farmasi.serah") && <Retur key={r.id} resep={r} onRun={run} pending={action.isPending} />}
          {/* [BPJS] Klaim obat PRB / kronis 23 hari / kemoterapi lewat Apotek Online (pasien JKN ber-SEP). */}
          {["DISIAPKAN", "DISERAHKAN"].includes(r.status) && r.kunjungan_id && <ApotekOnlinePanel resepId={r.id} />}
        </div>
      )}
    </Drawer>
  );
}
