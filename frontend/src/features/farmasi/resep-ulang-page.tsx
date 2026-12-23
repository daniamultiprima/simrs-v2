"use client";

/**
 * PERMINTAAN RESEP ULANG OBAT KRONIS DARI PORTAL PASIEN (N3-07).
 * Dokter/apoteker menyetujui atau menolak permintaan; resep baru tetap ditulis dokter di RME, lalu
 * ditautkan di sini (status SELESAI). Pasien menerima pemberitahuan keputusan (bila menyetujui notifikasi).
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, Link2, Repeat, XCircle } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, tanggal, tanggalJam, toInputDate, umur } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, CardHeader, DescList, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Badge, type Tone } from "@/components/ui/badge";
import { Drawer } from "@/components/ui/modal";
import { DataTable } from "@/components/ui/data-table";
import { Alert, EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";

type Ringkas = { id: number; no_permintaan: string; status: string; created_at: string; diputuskan_at: string | null; tanggal_ambil: string | null; no_rm: string; pasien_nama: string; resep_asal_no: string; dokter_nama: string | null; depo_nama: string | null; jumlah_obat: number; oleh_keluarga: number };
type Detail = Ringkas & {
  pasien_id: number;
  tanggal_lahir: string;
  jenis_kelamin: "L" | "P";
  alergi: string | null;
  catatan_pasien: string | null;
  catatan_keputusan: string | null;
  diputuskan_peran: string | null;
  diputuskan_oleh_nama: string | null;
  diajukan_oleh_nama: string;
  resep_asal_serah: string | null;
  resep_baru_no: string | null;
  items: { id: number; barang_nama: string; kekuatan: string | null; satuan: string; qty: number; signa: string }[];
};
const STATUS: Record<string, { label: string; tone: Tone }> = {
  DIAJUKAN: { label: "Diajukan", tone: "warning" },
  DISETUJUI: { label: "Disetujui", tone: "primary" },
  DITOLAK: { label: "Ditolak", tone: "danger" },
  SELESAI: { label: "Selesai (resep ditulis)", tone: "success" },
  DIBATALKAN: { label: "Dibatalkan pasien", tone: "neutral" },
};

export function ResepUlangPage() {
  const [s, set] = useUrlState({ status: "DIAJUKAN", saya: "" });
  const { user } = useAuth();
  const [buka, setBuka] = useState<number | null>(null);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["resep-ulang", s],
    queryFn: ({ signal }) => api.get<Ringkas[]>("/portal/admin/resep-ulang", { status: s.status || undefined, saya: s.saya ? true : undefined }, signal),
    refetchInterval: 60_000,
  });
  return (
    <>
      <PageHeader title="Resep Ulang dari Portal" description="Permintaan resep ulang obat kronis yang diajukan pasien/keluarga melalui portal. Resep baru tetap ditulis dokter di RME." />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <Select className="w-56" value={s.status} onChange={(e) => set({ status: e.target.value })} options={[{ value: "", label: "Semua status" }, ...Object.entries(STATUS).map(([value, v]) => ({ value, label: v.label }))]} />
          {user?.nakesId ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={Boolean(s.saya)} onChange={(e) => set({ saya: e.target.checked ? "1" : "" })} />
              Hanya pasien saya (dokter resep asal)
            </label>
          ) : null}
        </div>
        <DataTable
          rows={data}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          rowKey={(r) => r.id}
          onRowClick={(r) => setBuka(r.id)}
          empty={<EmptyState icon={<Repeat />} title="Tidak ada permintaan" />}
          columns={[
            { key: "no", header: "No. Permintaan", cell: (r) => (<div><p className="font-semibold">{r.no_permintaan}</p><p className="text-xs text-muted">{tanggalJam(r.created_at)}</p></div>) },
            { key: "pasien", header: "Pasien", cell: (r) => (<div><p>{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm}{r.oleh_keluarga ? " · diajukan keluarga" : ""}</p></div>) },
            { key: "asal", header: "Resep asal", hideOnMobile: true, cell: (r) => (<div><p>{r.resep_asal_no}</p><p className="text-xs text-muted">{r.dokter_nama ?? "-"}</p></div>) },
            { key: "obat", header: "Obat", align: "center", cell: (r) => r.jumlah_obat },
            { key: "status", header: "Status", cell: (r) => <Badge tone={STATUS[r.status]?.tone ?? "neutral"}>{STATUS[r.status]?.label ?? r.status}</Badge> },
          ]}
        />
      </Card>
      <DetailResepUlang id={buka} onClose={() => setBuka(null)} />
    </>
  );
}

function DetailResepUlang({ id, onClose }: { id: number | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { can, user } = useAuth();
  const bolehPutus = can("resep_ulang.validasi") && ["DOKTER", "DOKTER_SPESIALIS", "DOKTER_GIGI", "APOTEKER"].includes(String(user?.nakesProfesi ?? ""));
  const { data: d, isLoading, error } = useQuery({ queryKey: ["resep-ulang", "detail", id], queryFn: () => api.get<Detail>(`/portal/admin/resep-ulang/${id}`), enabled: Boolean(id) });
  const [catatan, setCatatan] = useState("");
  const [tglAmbil, setTglAmbil] = useState("");
  const [resepId, setResepId] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const kirim = async (path: string, body: unknown, pesan: string) => {
    setBusy(true);
    setErrors({});
    try {
      await api.post(path, body);
      toast.success(pesan);
      qc.invalidateQueries({ queryKey: ["resep-ulang"] });
      setCatatan("");
    } catch (e) {
      toastGagal(e, { setFields: setErrors });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer open={id !== null} onOpenChange={(o) => !o && onClose()} title={d?.no_permintaan ?? "Resep ulang"} description={d ? `${d.pasien_nama} · RM ${d.no_rm}` : undefined} width="max-w-3xl">
      {isLoading ? (
        <Spinner />
      ) : error || !d ? (
        <ErrorState message={errorMessage(error)} />
      ) : (
        <div className="space-y-5">
          <Badge tone={STATUS[d.status]?.tone ?? "neutral"}>{STATUS[d.status]?.label ?? d.status}</Badge>
          {d.alergi && <Alert tone="danger" title="Alergi pasien">{d.alergi}</Alert>}
          <DescList
            cols={3}
            items={[
              { label: "Pasien", value: `${d.pasien_nama} (${d.jenis_kelamin}, ${umur(d.tanggal_lahir)})` },
              { label: "Diajukan oleh", value: d.diajukan_oleh_nama },
              { label: "Diajukan", value: tanggalJam(d.created_at) },
              { label: "Resep asal", value: `${d.resep_asal_no} · ${tanggal(d.resep_asal_serah)}` },
              { label: "Dokter resep asal", value: d.dokter_nama },
              { label: "Depo", value: d.depo_nama },
              { label: "Catatan pasien", value: d.catatan_pasien },
              { label: "Keputusan", value: d.diputuskan_at ? `${d.diputuskan_peran ?? ""} ${d.diputuskan_oleh_nama ?? ""} · ${tanggalJam(d.diputuskan_at)}` : "-" },
              { label: "Catatan keputusan", value: d.catatan_keputusan },
              { label: "Tanggal ambil", value: d.tanggal_ambil ? tanggal(d.tanggal_ambil) : "-" },
              { label: "Resep baru", value: d.resep_baru_no ?? "-" },
            ]}
          />
          <Card padded={false}>
            <DataTable
              rows={d.items}
              rowKey={(i) => i.id}
              columns={[
                { key: "obat", header: "Obat kronis", cell: (i) => `${i.barang_nama}${i.kekuatan ? ` ${i.kekuatan}` : ""}` },
                { key: "qty", header: "Jumlah", align: "right", cell: (i) => `${angka(i.qty, 2)} ${i.satuan}` },
                { key: "signa", header: "Aturan pakai", cell: (i) => i.signa },
              ]}
            />
          </Card>

          {d.status === "DIAJUKAN" && (bolehPutus ? (
            <Card>
              <CardHeader title="Keputusan" description="Telaah kesesuaian terapi kronis (kontrol terakhir, alergi, interaksi). Penolakan wajib beralasan." />
              <FormGrid>
                <Field label="Tanggal pasien datang / ambil" hint="Opsional, bila disetujui" error={errors.tanggal_ambil}>
                  <Input type="date" min={toInputDate()} value={tglAmbil} onChange={(e) => setTglAmbil(e.target.value)} />
                </Field>
                <Field label="Catatan untuk pasien" className="sm:col-span-2" error={errors.catatan}>
                  <Textarea rows={2} value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={500} />
                </Field>
              </FormGrid>
              <div className="mt-4 flex justify-end gap-2">
                <Button variant="danger-ghost" icon={<XCircle />} loading={busy} onClick={() => kirim(`/portal/admin/resep-ulang/${id}/putuskan`, { setuju: false, catatan: catatan.trim() || null }, "Permintaan ditolak")}>Tolak</Button>
                <Button icon={<CheckCircle2 />} loading={busy} onClick={() => kirim(`/portal/admin/resep-ulang/${id}/putuskan`, { setuju: true, catatan: catatan.trim() || null, tanggal_ambil: tglAmbil || null }, "Permintaan disetujui")}>Setujui</Button>
              </div>
            </Card>
          ) : (
            <Alert tone="info">Permintaan diputuskan oleh dokter atau apoteker (akun yang terhubung ke data nakes).</Alert>
          ))}
          {d.status === "DISETUJUI" && can("resep_ulang.validasi") && (
            <Card>
              <CardHeader title="Tautkan resep baru" description="Setelah dokter menulis resep di RME, masukkan ID resep tersebut untuk menyelesaikan permintaan." />
              <div className="flex flex-wrap items-end gap-2">
                <Field label="ID resep baru" error={errors.resep_id}>
                  <Input inputMode="numeric" className="w-40" value={resepId} onChange={(e) => setResepId(e.target.value.replace(/\D/g, ""))} />
                </Field>
                <Button variant="outline" icon={<Link2 />} loading={busy} disabled={!resepId} onClick={() => kirim(`/portal/admin/resep-ulang/${id}/selesai`, { resep_id: Number(resepId) }, "Permintaan selesai")}>Selesaikan</Button>
              </div>
            </Card>
          )}
        </div>
      )}
    </Drawer>
  );
}
