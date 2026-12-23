"use client";

/**
 * JADWAL DINAS (roster) — grid pegawai × tanggal.
 *
 * Cara cepat:
 *  - Klik sel → berganti ke shift berikutnya (kosong → P → S → M → … → OFF → kosong)
 *  - Fokus sel lalu ketik huruf kode shift (mis. P, S, M, O untuk OFF), Delete untuk kosongkan
 *  - Panah ← → ↑ ↓ untuk berpindah sel
 * Tumpang tindih ditolak server; jeda < 8 jam & > 40 jam/minggu tampil sebagai peringatan.
 */
import { useCallback, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CalendarCheck2, Copy, Send } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { api } from "@/lib/api";
import { angka } from "@/lib/format";
import { toastGagal } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Combobox } from "@/components/ui/combobox";
import { EmptyState, Spinner, Alert } from "@/components/ui/feedback";
import { useSdmGet, type Shift } from "./api";
import { bulanIni } from "./labels";

type Grid = {
  awal: string;
  akhir: string;
  pegawai: { id: number; nama: string; nip: string; jabatan_nama: string | null }[];
  shifts: Shift[];
  jadwal: { id: number; pegawai_id: number; tanggal: string; shift_id: number; status: string; kode: string }[];
  libur: { tanggal: string; nama: string }[];
  peringatan: { pegawai_id: number; nama: string; tanggal: string; pesan: string; level: "error" | "warning" }[];
  status: "KOSONG" | "DRAFT" | "TERBIT";
};

const HARI = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];

export function JadwalPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [s, setS] = useUrlState({ unit: "", bulan: bulanIni() });
  const unitId = Number(s.unit) || null;
  const { data, isLoading } = useSdmGet<Grid>(unitId ? "/sdm/jadwal" : null, { unit_id: unitId, bulan: s.bulan });
  const [salinOpen, setSalinOpen] = useState(false);
  const [salin, setSalin] = useState({ dari: "", ke: "" });
  const [busy, setBusy] = useState(false);
  const editable = can("sdm.jadwal");
  const gridRef = useRef<HTMLTableElement>(null);

  // Peta sel → daftar shift id (bisa > 1 shift sehari).
  const [lokal, setLokal] = useState<Record<string, number[]>>({});
  const sel = useMemo(() => {
    const m: Record<string, number[]> = {};
    for (const j of data?.jadwal ?? []) (m[`${j.pegawai_id}|${j.tanggal}`] ??= []).push(j.shift_id);
    return { ...m, ...lokal };
  }, [data, lokal]);

  const tanggal = useMemo(() => {
    if (!data) return [];
    const out: string[] = [];
    const d = new Date(`${data.awal}T00:00`);
    const end = new Date(`${data.akhir}T00:00`);
    while (d <= end) {
      out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
      d.setDate(d.getDate() + 1);
    }
    return out;
  }, [data]);
  const libur = useMemo(() => new Map((data?.libur ?? []).map((l) => [l.tanggal, l.nama])), [data]);
  const shiftById = useMemo(() => new Map((data?.shifts ?? []).map((x) => [x.id, x])), [data]);
  const urutan = data?.shifts ?? [];

  const simpan = useCallback(
    async (pegawaiId: number, tgl: string, shiftIds: number[]) => {
      const key = `${pegawaiId}|${tgl}`;
      const sebelum = sel[key] ?? [];
      setLokal((l) => ({ ...l, [key]: shiftIds })); // optimistik
      try {
        const r = await api.put<{ warnings: { pesan: string }[] }>("/sdm/jadwal/sel", { pegawai_id: pegawaiId, tanggal: tgl, unit_id: unitId, shift_ids: shiftIds });
        if (r.warnings.length) toast.warning(r.warnings[0].pesan);
        // Sel yang diubah kembali DRAFT → muat ulang status terbit & daftar peringatan.
        qc.invalidateQueries({ queryKey: ["sdm", "/sdm/jadwal"] });
      } catch (e) {
        setLokal((l) => ({ ...l, [key]: sebelum }));
        toastGagal(e);
      }
    },
    [sel, unitId, qc],
  );

  const putar = (pegawaiId: number, tgl: string) => {
    const cur = sel[`${pegawaiId}|${tgl}`] ?? [];
    const idx = cur.length === 1 ? urutan.findIndex((x) => x.id === cur[0]) : -1;
    const next = idx + 1 < urutan.length ? [urutan[idx + 1].id] : [];
    void simpan(pegawaiId, tgl, next);
  };

  const onKey = (e: React.KeyboardEvent<HTMLButtonElement>, pegawaiId: number, tgl: string, r: number, c: number) => {
    const move = (dr: number, dc: number) => {
      const el = gridRef.current?.querySelector<HTMLButtonElement>(`[data-cell="${r + dr}-${c + dc}"]`);
      el?.focus();
    };
    if (e.key === "ArrowRight") return move(0, 1);
    if (e.key === "ArrowLeft") return move(0, -1);
    if (e.key === "ArrowDown") return move(1, 0);
    if (e.key === "ArrowUp") return move(-1, 0);
    if (!editable) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      void simpan(pegawaiId, tgl, []);
      return move(0, 1);
    }
    const huruf = e.key.toUpperCase();
    const cocok = urutan.find((x) => x.kode.toUpperCase().startsWith(huruf));
    if (cocok && huruf.length === 1) {
      e.preventDefault();
      void simpan(pegawaiId, tgl, [cocok.id]);
      move(0, 1);
    }
  };

  const terbit = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ diterbitkan: number }>("/sdm/jadwal/terbit", { unit_id: unitId, bulan: s.bulan });
      toast.success(`${angka(r.diterbitkan)} jadwal diterbitkan — pegawai dapat melihatnya di Layanan Mandiri`);
      setLokal({});
      qc.invalidateQueries({ queryKey: ["sdm", "/sdm/jadwal"] });
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };

  const doSalin = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ disalin: number; peringatan: unknown[] }>("/sdm/jadwal/salin-minggu", { unit_id: unitId, ...salin });
      toast.success(`${angka(r.disalin)} jadwal disalin${r.peringatan.length ? ` (${r.peringatan.length} peringatan)` : ""}`);
      setSalinOpen(false);
      setLokal({});
      qc.invalidateQueries({ queryKey: ["sdm", "/sdm/jadwal"] });
    } catch (e) {
      toastGagal(e);
    } finally {
      setBusy(false);
    }
  };

  const jamPerPegawai = (pid: number) =>
    tanggal.reduce((t, d) => {
      for (const sid of sel[`${pid}|${d}`] ?? []) {
        const sh = shiftById.get(sid);
        if (!sh || sh.is_libur || !sh.jam_mulai || !sh.jam_selesai) continue;
        const [a, b] = [sh.jam_mulai, sh.jam_selesai].map((x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5)));
        t += ((b - a + 1440) % 1440 || 1440) / 60;
      }
      return t;
    }, 0);

  return (
    <>
      <PageHeader
        title="Jadwal Dinas"
        description="Susun jadwal shift per unit, salin pola mingguan, lalu terbitkan."
        actions={
          editable && unitId && (
            <>
              <Button variant="outline" icon={<Copy />} onClick={() => setSalinOpen(true)}>Salin minggu</Button>
              <Button icon={<Send />} loading={busy} onClick={terbit} disabled={data?.status === "KOSONG"}>Terbitkan</Button>
            </>
          )
        }
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <Field label="Unit" className="w-64"><Combobox endpoint="/master/unit/options" value={unitId} onChange={(x) => { setLokal({}); setS({ unit: x ? String(x) : "" }); }} placeholder="Pilih unit / ruangan" /></Field>
          <Field label="Bulan" className="w-44"><Input type="month" value={s.bulan} onChange={(e) => { setLokal({}); setS({ bulan: e.target.value }); }} /></Field>
          {data && <Badge tone={data.status === "TERBIT" ? "success" : data.status === "DRAFT" ? "warning" : "neutral"}>{data.status === "TERBIT" ? "Terbit" : data.status === "DRAFT" ? "Draft (belum terbit)" : "Belum ada jadwal"}</Badge>}
          <div className="ml-auto flex flex-wrap gap-1.5">
            {urutan.map((x) => (
              <span key={x.id} className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs">
                <span className="size-2.5 rounded-sm" style={{ background: x.warna }} />
                <b>{x.kode}</b> {x.is_libur ? "Libur" : `${x.jam_mulai?.slice(0, 5)}–${x.jam_selesai?.slice(0, 5)}`}
              </span>
            ))}
          </div>
        </div>
        {!unitId ? (
          <EmptyState title="Pilih unit terlebih dahulu" icon={<CalendarCheck2 />} />
        ) : isLoading || !data ? (
          <Spinner />
        ) : !data.pegawai.length ? (
          <EmptyState title="Belum ada pegawai di unit ini" description="Atur unit kerja pegawai di menu Data Pegawai." />
        ) : (
          <div className="scrollbar-thin overflow-x-auto">
            <table ref={gridRef} className="border-separate border-spacing-0 text-xs">
              <thead>
                <tr>
                  <th className="sticky left-0 z-20 min-w-52 border-b border-border bg-surface-2 px-3 py-2 text-left font-semibold">Pegawai</th>
                  {tanggal.map((t) => {
                    const d = new Date(`${t}T00:00`);
                    const merah = d.getDay() === 0 || libur.has(t);
                    return (
                      <th key={t} title={libur.get(t)} className={cn("min-w-9 border-b border-border px-1 py-1.5 text-center font-semibold", merah ? "bg-danger-soft text-danger" : "bg-surface-2 text-muted")}>
                        <div className="tabular">{d.getDate()}</div>
                        <div className="text-[10px] font-medium">{HARI[d.getDay()]}</div>
                      </th>
                    );
                  })}
                  <th className="border-b border-border bg-surface-2 px-2 py-2 text-right font-semibold">Jam</th>
                </tr>
              </thead>
              <tbody>
                {data.pegawai.map((p, r) => (
                  <tr key={p.id}>
                    <td className="sticky left-0 z-10 border-b border-border bg-surface px-3 py-1.5">
                      <p className="truncate font-semibold">{p.nama}</p>
                      <p className="text-[11px] text-subtle">{p.jabatan_nama ?? p.nip}</p>
                    </td>
                    {tanggal.map((t, c) => {
                      const ids = sel[`${p.id}|${t}`] ?? [];
                      const list = ids.map((i) => shiftById.get(i)).filter(Boolean) as Shift[];
                      return (
                        <td key={t} className="border-b border-l border-border p-0.5">
                          <button
                            data-cell={`${r}-${c}`}
                            disabled={!editable && !list.length}
                            onClick={() => editable && putar(p.id, t)}
                            onKeyDown={(e) => onKey(e, p.id, t, r, c)}
                            aria-label={`${p.nama} ${t}: ${list.map((x) => x.nama).join(" + ") || "kosong"}`}
                            className="grid h-8 w-full min-w-8 place-items-center rounded-md font-bold text-white outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
                            style={list.length ? { background: list[0].warna } : undefined}
                          >
                            {list.length ? list.map((x) => x.kode).join("+") : <span className="text-subtle">·</span>}
                          </button>
                        </td>
                      );
                    })}
                    <td className="tabular border-b border-border px-2 text-right font-semibold">{Math.round(jamPerPegawai(p.id))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {data?.peringatan.length ? (
        <Card className="mt-6">
          <p className="mb-3 flex items-center gap-2 font-bold"><AlertTriangle className="size-4 text-warning" /> Peringatan jadwal ({data.peringatan.length})</p>
          <ul className="space-y-1 text-sm">
            {data.peringatan.slice(0, 50).map((w, i) => (
              <li key={i} className={w.level === "error" ? "text-danger" : "text-fg"}>
                <b>{w.nama}</b> · {w.tanggal}: {w.pesan}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Modal open={salinOpen} onOpenChange={setSalinOpen} title="Salin pola satu minggu" footer={<><Button variant="ghost" onClick={() => setSalinOpen(false)}>Batal</Button><Button loading={busy} disabled={!salin.dari || !salin.ke} onClick={doSalin}>Salin</Button></>}>
        <Alert tone="info" className="mb-4">Pilih tanggal <b>Senin</b>. Jadwal 7 hari dari minggu sumber akan menimpa minggu tujuan.</Alert>
        <FormGrid cols={2}>
          <Field label="Minggu sumber (Senin)"><Input type="date" value={salin.dari} onChange={(e) => setSalin((x) => ({ ...x, dari: e.target.value }))} /></Field>
          <Field label="Minggu tujuan (Senin)"><Input type="date" value={salin.ke} onChange={(e) => setSalin((x) => ({ ...x, ke: e.target.value }))} /></Field>
        </FormGrid>
      </Modal>
    </>
  );
}
