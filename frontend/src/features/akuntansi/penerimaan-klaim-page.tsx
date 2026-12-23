"use client";

/**
 * PENERIMAAN KLAIM BPJS (backend akuntansi/klaim-penerimaan.js).
 *  - Pembayaran klaim : satu transfer BPJS → cicilan per klaim LAYAK; klaim yang mencapai nominal disetujui (atau
 *    ditandai "lunas") → sisa piutang ke Selisih Klaim & status klaim DIBAYAR. Bisa memotong uang muka klaim (UMK)
 *    dan memuat denda keterlambatan per Berita Acara.
 *  - Uang muka klaim : UMK dari BPJS (liabilitas) — dipotongkan pada pembayaran berikutnya (FIFO).
 *  - Batal : jurnal dibalik, kartu piutang/status klaim/UMK/denda BA dipulihkan; hanya penerimaan terakhir tiap klaim.
 */
import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { toast } from "sonner";
import { Ban, Plus, Trash2 } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalSingkat, toInputDate } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { Card, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Drawer, Modal } from "@/components/ui/modal";
import { Badge } from "@/components/ui/badge";
import { Alert, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { UangInput } from "@/components/ui/standar-input";
import { useAkt, useAktAction, useAktList } from "./api";
import { RekeningSelect, Rp, rupiahAkt } from "./components";

type Jenis = "PELUNASAN" | "UANG_MUKA";
type Penerimaan = {
  id: number; no_bukti: string; jenis: Jenis; tanggal: string; rekening_nama: string; nominal: number; total_klaim: number; total_denda: number; potong_uang_muka: number;
  terpakai: number; sisa_uang_muka: number; referensi: string | null; keterangan: string | null; no_jurnal: string | null; status: "AKTIF" | "BATAL"; jumlah_klaim: number; jumlah_lunas: number;
};
type Rinci = { id: number; klaim_id: number; no_sep: string | null; pasien_nama: string; no_rm: string; no_registrasi: string; jenis: string; jumlah: number; lunas: number; selisih: number; batal: number; klaim_status: string; nominal_disetujui: number | null; tarif_klaim: number | null; akun_kode: string };
type Detail = Penerimaan & {
  rekening_akun_kode: string; jurnal_status: string | null; dibuat_nama: string | null; batal_nama: string | null; batal_at: string | null; alasan_batal: string | null; hambatan_batal: string | null;
  rinci: Rinci[]; denda: { id: number; ba_id: number | null; no_ba: string | null; tgl_ba: string | null; jumlah: number; batal: number }[];
  uang_muka: { id: number; no_bukti: string; tanggal: string; jumlah: number; batal: number }[]; pemakaian: { id: number; no_bukti: string; tanggal: string; jumlah: number; batal: number }[];
};
type Kandidat = {
  klaim_id: number; no_sep: string | null; pasien_nama: string; no_rm: string; no_registrasi: string; jenis: string; tgl_verifikasi: string | null; no_ba: string | null;
  batas: number; sudah_dibayar: number; sisa_bayar: number; piutang_id: number | null; sisa_piutang: number | null; piutang_status: string | null;
};
type BaOpsi = { id: number; no_ba: string; tgl_ba: string; jenis_rawat: string; periode: string | null; jatuh_tempo: string; estimasi_denda: number; denda_diterima: number | null; denda_dibukukan: number };

const sen = (v: number | "" | undefined | null) => Math.round(Number(v || 0) * 100);

/** Tabel klaim LAYAK + isian cicilan & tanda lunas. */
function PilihKlaim({ baId, nilai, setNilai, lunas, setLunas }: {
  baId: number | null; nilai: Record<number, number | "">; setNilai: Dispatch<SetStateAction<Record<number, number | "">>>; lunas: Record<number, boolean>; setLunas: Dispatch<SetStateAction<Record<number, boolean>>>;
}) {
  const [q, setQ] = useState("");
  const { data, isLoading } = useAkt<Kandidat[]>("/klaim-penerimaan/kandidat", { q, ba_id: baId ?? undefined, limit: 300 });
  const rows = data ?? [];
  const semua = () => {
    setNilai((lama) => {
      const n = { ...lama };
      for (const r of rows) if (r.piutang_id && r.piutang_status === "TERBUKA" && r.sisa_bayar > 0) n[r.klaim_id] = r.sisa_bayar;
      return n;
    });
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={q} onChange={setQ} placeholder="No. SEP / pasien / No. RM" />
        <span className="text-xs text-muted">{rows.length} klaim LAYAK belum lunas{baId ? " pada BA terpilih" : ""}</span>
        <Button variant="ghost" size="xs" className="ml-auto" disabled={!rows.length} onClick={semua}>Isi semua penuh</Button>
      </div>
      <div className="max-h-[42vh] overflow-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-surface text-xs uppercase text-muted"><tr className="border-b border-border">
            <th className="px-2 py-2 text-left">SEP / pasien</th><th className="pl-3 text-right">Disetujui</th><th className="pl-3 text-right">Sudah dibayar</th><th className="pl-3 text-right">Sisa bayar</th><th className="pl-3 text-right">Sisa piutang</th><th className="w-48 pr-2 text-right">Diterima</th><th className="w-16 pr-2 text-center">Lunas</th>
          </tr></thead>
          <tbody>
            {isLoading && <tr><td colSpan={7} className="py-6"><Spinner /></td></tr>}
            {!isLoading && rows.length === 0 && <tr><td colSpan={7} className="py-6 text-center text-muted">Tidak ada klaim LAYAK yang belum lunas.</td></tr>}
            {rows.map((r) => {
              const v = nilai[r.klaim_id] ?? "";
              const tanpaPiutang = !r.piutang_id || r.piutang_status !== "TERBUKA";
              const pas = v !== "" && sen(v) === sen(r.sisa_bayar);
              const lebih = sen(v) > sen(r.sisa_bayar);
              // Cicilan yang menghabiskan sisa piutang tanpa ditandai lunas ditolak server — tampilkan lebih awal.
              const habis = !pas && !lunas[r.klaim_id] && v !== "" && r.sisa_piutang != null && sen(v) >= sen(r.sisa_piutang);
              return (
                <tr key={r.klaim_id} className="border-b border-border/60 align-top">
                  <td className="px-2 py-1.5"><p className="tabular font-medium">{r.no_sep ?? `Klaim #${r.klaim_id}`}</p><p className="text-xs text-muted">{r.pasien_nama} · {r.no_rm} · {r.jenis}{r.no_ba ? ` · BA ${r.no_ba}` : ""}</p></td>
                  <td className="pl-3 text-right"><Rp v={r.batas} /></td>
                  <td className="pl-3 text-right"><Rp v={r.sudah_dibayar} muted /></td>
                  <td className="pl-3 text-right"><Rp v={r.sisa_bayar} bold /></td>
                  <td className="pl-3 text-right">{tanpaPiutang ? <span className="text-xs text-warning">{r.piutang_id ? r.piutang_status : "belum terbentuk"}</span> : <Rp v={r.sisa_piutang ?? 0} muted />}</td>
                  <td className="py-1 pr-2">
                    <div className="flex items-center justify-end gap-1">
                      <UangInput desimal={2} className="w-32 text-right" value={v} disabled={tanpaPiutang} invalid={lebih || habis} onChange={(x) => setNilai((n) => ({ ...n, [r.klaim_id]: x }))} />
                      <Button variant="ghost" size="xs" disabled={tanpaPiutang} onClick={() => setNilai((n) => ({ ...n, [r.klaim_id]: r.sisa_bayar }))}>Penuh</Button>
                    </div>
                    {lebih && <p className="text-right text-xs text-danger">melebihi sisa bayar</p>}
                    {habis && <p className="text-right text-xs text-danger">menghabiskan piutang — centang lunas</p>}
                  </td>
                  <td className="pr-2 pt-2 text-center">
                    <input type="checkbox" className="size-4 accent-primary" aria-label={`Pelunasan akhir ${r.no_sep ?? r.klaim_id}`} disabled={tanpaPiutang || v === "" || pas} checked={pas || Boolean(lunas[r.klaim_id])} onChange={(e) => { const c = e.target.checked; setLunas((l) => ({ ...l, [r.klaim_id]: c })); }} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">Lunas = pelunasan akhir: sisa piutang (tarif RS − total dibayar) dibukukan ke Selisih Klaim dan status klaim menjadi DIBAYAR. Otomatis bila total dibayar = nominal disetujui.</p>
    </div>
  );
}

function FormPenerimaan({ open, onOpenChange, saldoUmk }: { open: boolean; onOpenChange: (o: boolean) => void; saldoUmk: number }) {
  const awal = () => ({ jenis: "PELUNASAN" as Jenis, tanggal: toInputDate(), rekening_id: null as number | null, nominal: "" as number | "", referensi: "", keterangan: "", potong: "" as number | "" });
  const [f, setF] = useState(awal);
  const [baId, setBaId] = useState<number | null>(null);
  const [nilai, setNilai] = useState<Record<number, number | "">>({});
  const [lunas, setLunas] = useState<Record<number, boolean>>({});
  const [denda, setDenda] = useState<{ ba_id: number | null; jumlah: number | "" }[]>([]);
  const [err, setErr] = useState<Record<string, string>>({});
  const ba = useAkt<BaOpsi[]>("/klaim-penerimaan/ba-options", undefined, { enabled: open && f.jenis === "PELUNASAN" });
  const kirim = useAktAction<{ no_bukti: string; lunas?: number; cicilan?: number }>();
  useEffect(() => {
    if (open) {
      setF(awal());
      setBaId(null);
      setNilai({});
      setLunas({});
      setDenda([]);
      setErr({});
    }
  }, [open]);
  const items = useMemo(() => Object.entries(nilai).filter(([, v]) => sen(v) > 0).map(([id, v]) => ({ klaim_id: Number(id), jumlah: Number(v), lunas: Boolean(lunas[Number(id)]) })), [nilai, lunas]);
  const totalKlaim = items.reduce((a, x) => a + sen(x.jumlah), 0);
  const totalDenda = denda.reduce((a, d) => a + sen(d.jumlah), 0);
  const potong = sen(f.potong);
  const hitung = totalKlaim + totalDenda - potong;
  const beda = f.jenis === "PELUNASAN" && f.nominal !== "" && sen(f.nominal) !== hitung;
  const baMap = new Map((ba.data ?? []).map((b) => [b.id, b]));
  return (
    <Modal open={open} onOpenChange={onOpenChange} size="xl" title="Catat penerimaan klaim BPJS" description="Satu transfer BPJS = satu bukti & satu jurnal. Cicilan mengurangi piutang klaim; pelunasan akhir menutup klaim (DIBAYAR)."
      onSubmit={async () => {
        const e: Record<string, string> = {};
        if (!f.rekening_id) e.rekening_id = "Pilih rekening penerima";
        if (f.jenis === "UANG_MUKA") {
          if (f.nominal === "" || !(Number(f.nominal) > 0)) e.nominal = "Harus lebih dari 0";
        } else {
          if (!items.length && !denda.some((d) => sen(d.jumlah) > 0)) e.items = "Isi minimal satu klaim atau denda";
          if (denda.some((d) => !(sen(d.jumlah) > 0))) e.items = "Jumlah denda harus lebih dari 0 (hapus baris kosong)";
          if (potong > saldoUmk * 100) e.potong = `Saldo uang muka hanya ${rupiahAkt(saldoUmk)}`;
          if (potong > totalKlaim) e.potong = "Tidak boleh melebihi total klaim yang dibayar";
          if (f.nominal === "") e.nominal = "Isi nominal transfer sesuai rekening koran";
          else if (beda) e.nominal = `Tidak sama dengan klaim + denda − UMK = ${rupiahAkt(hitung / 100)}`;
        }
        setErr(e);
        if (Object.keys(e).length) return;
        try {
          const body = f.jenis === "UANG_MUKA"
            ? { jenis: f.jenis, tanggal: f.tanggal, rekening_id: f.rekening_id, nominal: f.nominal, referensi: f.referensi || null, keterangan: f.keterangan || null }
            : { jenis: f.jenis, tanggal: f.tanggal, rekening_id: f.rekening_id, nominal: f.nominal, referensi: f.referensi || null, keterangan: f.keterangan || null, items, denda: denda.map((d) => ({ ba_id: d.ba_id, jumlah: d.jumlah })), potong_uang_muka: potong ? potong / 100 : null };
          const r = await kirim.mutateAsync({ path: "/klaim-penerimaan", body });
          toast.success(f.jenis === "UANG_MUKA" ? `Uang muka klaim ${r.no_bukti} dicatat` : `${r.no_bukti}: ${r.cicilan ?? 0} cicilan, ${r.lunas ?? 0} klaim lunas`);
          onOpenChange(false);
        } catch (x) { toastGagal(x, { setFields: setErr }); }
      }}
      footer={<>
        {f.jenis === "PELUNASAN" && <span className={`mr-auto text-sm ${beda ? "text-danger" : ""}`}>Klaim <Rp v={totalKlaim / 100} bold />{totalDenda ? <> + denda <Rp v={totalDenda / 100} /></> : null}{potong ? <> − UMK <Rp v={potong / 100} /></> : null} = <Rp v={hitung / 100} bold />{f.nominal === "" || beda ? <Button variant="ghost" size="xs" className="ml-1" disabled={hitung < 0} onClick={() => setF({ ...f, nominal: hitung / 100 })}>Pakai sebagai nominal</Button> : null}</span>}
        <Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button><Button type="submit" loading={kirim.isPending}>Simpan &amp; jurnal</Button>
      </>}>
      <FormGrid cols={4}>
        <Field label="Jenis"><Select value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value as Jenis })} options={[{ value: "PELUNASAN", label: "Pembayaran klaim" }, { value: "UANG_MUKA", label: "Uang muka klaim (UMK)" }]} /></Field>
        <Field label="Tanggal diterima"><Input type="date" value={f.tanggal} max={toInputDate()} onChange={(e) => setF({ ...f, tanggal: e.target.value })} /></Field>
        <Field label="Rekening penerima" required error={err.rekening_id}><RekeningSelect value={f.rekening_id} invalid={!!err.rekening_id} onChange={(v) => setF({ ...f, rekening_id: v })} /></Field>
        <Field label={f.jenis === "UANG_MUKA" ? "Nominal UMK" : "Nominal transfer"} required error={err.nominal}><UangInput desimal={2} value={f.nominal} invalid={!!err.nominal} onChange={(v) => setF({ ...f, nominal: v })} /></Field>
        <Field label="Referensi" hint="No. SP2D / remitansi"><Input value={f.referensi} onChange={(e) => setF({ ...f, referensi: e.target.value })} /></Field>
        <Field label="Keterangan" className="sm:col-span-3"><Input value={f.keterangan} onChange={(e) => setF({ ...f, keterangan: e.target.value })} placeholder="Kosong = keterangan otomatis" /></Field>
      </FormGrid>
      {f.jenis === "UANG_MUKA" ? (
        <Alert tone="info" className="mt-3">Dijurnal Dr rekening / Cr Uang Muka Klaim BPJS (liabilitas). Dipotongkan pada pembayaran klaim berikutnya lewat isian &quot;Potong UMK&quot;.</Alert>
      ) : (
        <div className="mt-3 space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Saring klaim per BA" className="w-72"><Select value={baId ?? ""} onChange={(e) => setBaId(e.target.value ? Number(e.target.value) : null)} options={[{ value: "", label: "Semua klaim LAYAK" }, ...(ba.data ?? []).map((b) => ({ value: b.id, label: `${b.no_ba} · ${tanggalSingkat(b.tgl_ba)}` }))]} /></Field>
            <Field label="Potong UMK" error={err.potong} hint={`Saldo ${rupiahAkt(saldoUmk)}`} className="w-48"><UangInput desimal={2} value={f.potong} invalid={!!err.potong} disabled={!(saldoUmk > 0)} onChange={(v) => setF({ ...f, potong: v })} /></Field>
          </div>
          {err.items && <Alert tone="danger">{err.items}</Alert>}
          <PilihKlaim baId={baId} nilai={nilai} setNilai={setNilai} lunas={lunas} setLunas={setLunas} />
          <div className="space-y-2 rounded-xl border border-border p-3">
            <div className="flex items-center gap-2"><p className="text-sm font-semibold">Denda keterlambatan bayar</p><span className="text-xs text-muted">Perpres 82/2018 — dibukukan sebagai pendapatan lain; BA terisi otomatis</span>
              <Button variant="ghost" size="xs" icon={<Plus />} className="ml-auto" onClick={() => setDenda([...denda, { ba_id: baId, jumlah: "" }])}>Tambah denda</Button></div>
            {denda.length === 0 && <p className="text-xs text-muted">Tidak ada denda pada transfer ini.</p>}
            {denda.map((d, i) => {
              const b = d.ba_id ? baMap.get(d.ba_id) : null;
              return (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <Select className="w-72" value={d.ba_id ?? ""} onChange={(e) => setDenda(denda.map((x, j) => (j === i ? { ...x, ba_id: e.target.value ? Number(e.target.value) : null } : x)))} options={[{ value: "", label: "Tanpa BA" }, ...(ba.data ?? []).map((o) => ({ value: o.id, label: `${o.no_ba} · ${tanggalSingkat(o.tgl_ba)}` }))]} />
                  <UangInput desimal={2} className="w-40 text-right" value={d.jumlah} onChange={(v) => setDenda(denda.map((x, j) => (j === i ? { ...x, jumlah: v } : x)))} />
                  {b && <span className="text-xs text-muted">estimasi <Rp v={b.estimasi_denda} />{b.denda_dibukukan ? <> · sudah dibukukan <Rp v={b.denda_dibukukan} /></> : null}{b.estimasi_denda > 0 && !d.jumlah ? <Button variant="ghost" size="xs" onClick={() => setDenda(denda.map((x, j) => (j === i ? { ...x, jumlah: Math.max(0, b.estimasi_denda - b.denda_dibukukan) } : x)))}>Pakai estimasi</Button> : null}</span>}
                  <Button variant="ghost" size="xs" icon={<Trash2 />} aria-label="Hapus denda" onClick={() => setDenda(denda.filter((_, j) => j !== i))} />
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Modal>
  );
}

function DetailPenerimaan({ id, onOpenChange }: { id: number | null; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const aksi = useAktAction();
  const { data: p } = useAkt<Detail>(`/klaim-penerimaan/${id}`, undefined, { enabled: Boolean(id) });
  return (
    <Drawer open={Boolean(id)} onOpenChange={onOpenChange} title={p ? p.no_bukti : "Penerimaan klaim"} description={p ? `${p.jenis === "UANG_MUKA" ? "Uang muka klaim" : "Pembayaran klaim"} · ${tanggalSingkat(p.tanggal)} · ${p.rekening_nama}` : ""}>
      {!p ? <Spinner /> : (
        <div className="space-y-5">
          <DescList cols={3} items={[
            { label: "Status", value: <Badge tone={p.status === "AKTIF" ? "success" : "neutral"}>{p.status}</Badge> },
            { label: "Uang masuk", value: <Rp v={p.nominal} bold /> },
            { label: "Jurnal", value: p.no_jurnal ? `${p.no_jurnal}${p.jurnal_status === "DIBATALKAN" ? " (dibalik)" : ""}` : "-" },
            ...(p.jenis === "PELUNASAN"
              ? [{ label: "Klaim dibayar", value: <Rp v={p.total_klaim} /> }, { label: "Denda", value: <Rp v={p.total_denda} /> }, { label: "Potongan UMK", value: <Rp v={p.potong_uang_muka} /> }]
              : [{ label: "Terpakai", value: <Rp v={p.terpakai} /> }, { label: "Sisa", value: <Rp v={p.sisa_uang_muka} bold /> }, { label: "Akun rekening", value: p.rekening_akun_kode }]),
            { label: "Referensi", value: p.referensi ?? "-" }, { label: "Dicatat oleh", value: p.dibuat_nama ?? "-" }, { label: "Keterangan", value: p.keterangan ?? "-" },
          ]} />
          {p.status === "BATAL" && <Alert tone="warning">Dibatalkan{p.batal_nama ? ` oleh ${p.batal_nama}` : ""}{p.batal_at ? ` ${tanggalSingkat(p.batal_at)}` : ""}: {p.alasan_batal}</Alert>}
          {p.rinci.length > 0 && (
            <table className="w-full text-sm">
              <thead className="border-b border-border text-xs uppercase text-muted"><tr><th className="py-2 text-left">SEP / pasien</th><th className="text-right">Diterima</th><th className="pl-4 text-left">Sifat</th><th className="pl-3 text-right">Selisih</th><th className="whitespace-nowrap pl-4 text-left">Status klaim</th></tr></thead>
              <tbody>{p.rinci.map((r) => (
                <tr key={r.id} className={`border-b border-border/60 ${r.batal ? "opacity-50" : ""}`}>
                  <td className="py-1.5"><p className="tabular">{r.no_sep ?? `Klaim #${r.klaim_id}`}</p><p className="text-xs text-muted">{r.pasien_nama} · {r.no_rm} · piutang {r.akun_kode}</p></td>
                  <td className="text-right"><Rp v={r.jumlah} /></td>
                  <td className="pl-4">{r.lunas ? <Badge tone="success">pelunasan akhir</Badge> : <Badge tone="info">cicilan</Badge>}</td>
                  <td className={`pl-3 text-right ${Number(r.selisih) > 0 ? "text-danger" : ""}`}>{Number(r.selisih) ? <Rp v={Math.abs(Number(r.selisih))} /> : "-"}{Number(r.selisih) < 0 && <span className="text-xs text-success"> lebih</span>}</td>
                  <td className="pl-4"><Badge tone={r.klaim_status === "DIBAYAR" ? "success" : "neutral"}>{r.klaim_status}</Badge></td>
                </tr>
              ))}</tbody>
            </table>
          )}
          {p.denda.length > 0 && (
            <div><p className="mb-1 text-sm font-semibold">Denda keterlambatan</p>
              {p.denda.map((d) => <p key={d.id} className={`flex justify-between text-sm ${d.batal ? "opacity-50" : ""}`}><span>{d.no_ba ? `BA ${d.no_ba} (${tanggalSingkat(d.tgl_ba!)})` : "Tanpa BA"}</span><Rp v={d.jumlah} /></p>)}
            </div>
          )}
          {p.uang_muka.length > 0 && (
            <div><p className="mb-1 text-sm font-semibold">Uang muka klaim yang dipotongkan</p>
              {p.uang_muka.map((u) => <p key={u.id} className={`flex justify-between text-sm ${u.batal ? "opacity-50" : ""}`}><span className="tabular">{u.no_bukti} · {tanggalSingkat(u.tanggal)}</span><Rp v={u.jumlah} /></p>)}
            </div>
          )}
          {p.pemakaian.length > 0 && (
            <div><p className="mb-1 text-sm font-semibold">Dipotongkan pada</p>
              {p.pemakaian.map((u) => <p key={u.id} className={`flex justify-between text-sm ${u.batal ? "opacity-50" : ""}`}><span className="tabular">{u.no_bukti} · {tanggalSingkat(u.tanggal)}{u.batal ? " (batal)" : ""}</span><Rp v={u.jumlah} /></p>)}
            </div>
          )}
          {p.status === "AKTIF" && can("akuntansi.setujui") && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border p-3">
              {p.hambatan_batal ? <p className="text-sm text-muted">Belum bisa dibatalkan: {p.hambatan_batal}.</p> : <p className="text-sm text-muted">Pembatalan membalik jurnal dan memulihkan piutang, status klaim, uang muka, serta denda BA.</p>}
              <Button variant="danger-ghost" icon={<Ban />} className="ml-auto" disabled={Boolean(p.hambatan_batal)} loading={aksi.isPending} onClick={async () => {
                const r = await confirm({ title: `Batalkan ${p.no_bukti}?`, description: "Jurnal dibalik pada hari ini (atau periode terbuka berikutnya).", tone: "danger", confirmText: "Batalkan penerimaan", reason: true, reasonLabel: "Alasan pembatalan" });
                if (!r || r === true) return;
                try {
                  await aksi.mutateAsync({ path: `/klaim-penerimaan/${p.id}/batal`, body: { alasan: r.reason } });
                  toast.success(`${p.no_bukti} dibatalkan`);
                } catch (x) { toastGagal(x); }
              }}>Batalkan</Button>
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}

export function PenerimaanKlaimPage() {
  const { can } = useAuth();
  const [s, setS] = useUrlState({ jenis: "", status: "AKTIF", q: "", page: "1" });
  const { data, isLoading, error, refetch } = useAktList<Penerimaan, { saldo_uang_muka: number }>("/klaim-penerimaan", { jenis: s.jenis, status: s.status, q: s.q, page: s.page, limit: 30 });
  const [baru, setBaru] = useState(false);
  const [detail, setDetail] = useState<number | null>(null);
  const columns: Column<Penerimaan>[] = [
    { key: "no", header: "Bukti", cell: (p) => <div><p className="tabular font-semibold">{p.no_bukti}</p><p className="text-xs text-muted">{tanggalSingkat(p.tanggal)}{p.referensi ? ` · ${p.referensi}` : ""}</p></div> },
    { key: "jenis", header: "Jenis", cell: (p) => (p.jenis === "UANG_MUKA" ? <Badge tone="warning">Uang muka</Badge> : <Badge tone="info">Pembayaran</Badge>) },
    { key: "isi", header: "Isi", cell: (p) => (p.jenis === "UANG_MUKA"
      ? <span className="text-sm">sisa <Rp v={p.sisa_uang_muka} /></span>
      : <span className="text-sm">{p.jumlah_klaim} klaim{p.jumlah_lunas ? ` (${p.jumlah_lunas} lunas)` : ""}{Number(p.total_denda) ? <> · denda <Rp v={p.total_denda} /></> : null}{Number(p.potong_uang_muka) ? <> · UMK −<Rp v={p.potong_uang_muka} /></> : null}</span>) },
    { key: "rek", header: "Rekening", cell: (p) => p.rekening_nama },
    { key: "nominal", header: "Uang masuk", align: "right", cell: (p) => <Rp v={p.nominal} bold /> },
    { key: "status", header: "Status", cell: (p) => <div><Badge tone={p.status === "AKTIF" ? "success" : "neutral"}>{p.status}</Badge>{p.no_jurnal && <p className="text-xs text-muted tabular">{p.no_jurnal}</p>}</div> },
  ];
  return (
    <>
      <PageHeader title="Penerimaan Klaim BPJS" description="Transfer BPJS Kesehatan: cicilan / pelunasan per klaim LAYAK, uang muka klaim, dan denda keterlambatan — langsung dijurnal & mengurangi kartu piutang klaim."
        actions={can("piutang.kelola") && <Button icon={<Plus />} onClick={() => setBaru(true)}>Catat penerimaan</Button>} />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Select className="w-40" value={s.jenis} onChange={(e) => setS({ jenis: e.target.value, page: "1" })} options={[{ value: "", label: "Semua jenis" }, { value: "PELUNASAN", label: "Pembayaran" }, { value: "UANG_MUKA", label: "Uang muka" }]} />
          <Select className="w-32" value={s.status} onChange={(e) => setS({ status: e.target.value, page: "1" })} options={[{ value: "AKTIF", label: "Aktif" }, { value: "BATAL", label: "Batal" }, { value: "SEMUA", label: "Semua" }]} />
          <SearchInput value={s.q} onChange={(q) => setS({ q, page: "1" })} placeholder="No. bukti / referensi / No. SEP" />
          <span className="ml-auto text-sm text-muted">Saldo uang muka klaim <Rp v={data?.meta.saldo_uang_muka ?? 0} bold /></span>
        </div>
        <DataTable columns={columns} rows={data?.data} rowKey={(p) => p.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} onRowClick={(p) => setDetail(p.id)} empty={<p className="py-8 text-center text-sm text-muted">Belum ada penerimaan klaim.</p>} />
        <Pagination meta={data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border" />
      </Card>
      <FormPenerimaan open={baru} onOpenChange={setBaru} saldoUmk={data?.meta.saldo_uang_muka ?? 0} />
      <DetailPenerimaan id={detail} onOpenChange={(o) => !o && setDetail(null)} />
    </>
  );
}
