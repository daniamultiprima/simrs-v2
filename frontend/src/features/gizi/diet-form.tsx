"use client";

/**
 * Form order diet (dokter / nutrisionis). Satu pasien hanya boleh punya satu
 * order AKTIF; bila sudah ada, pengguna diminta memilih "ganti order".
 */
import { useState } from "react";
import { toast } from "sonner";
import { api, ApiError, errorMessage } from "@/lib/api";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select, Checkbox } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Alert } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { BENTUK, WAKTU_MAKAN, useGiziMutation, useJenisDiet, type DietOrder, type WaktuMakan } from "./api";
import { FormError } from "@/components/ui/form-error";

export function DietForm({
  open,
  onOpenChange,
  kunjunganId,
  order,
  namaPasien,
  alergiPasien,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  kunjunganId: number;
  order?: DietOrder | null;
  namaPasien?: string;
  /** Riwayat alergi pada data pasien — ditampilkan sebagai peringatan. */
  alergiPasien?: string | null;
}) {
  const jenis = useJenisDiet();
  const confirm = useConfirm();
  const [f, setF] = useState({ jenis_diet: "", bentuk_makanan: "BIASA", waktu_makan: ["PAGI", "SIANG", "MALAM"] as WaktuMakan[], kalori: "" as number | "", alergi: "", pantangan: "", catatan: "" });
  const [error, setError] = useState<string | null>(null);

  // Isi ulang form saat dialog dibuka / order berganti (tanpa setState di effect).
  const resetKey = open ? String(order?.id ?? "baru") : null;
  const [prevKey, setPrevKey] = useState<string | null>(null);
  if (resetKey !== prevKey) {
    setPrevKey(resetKey);
    if (resetKey) {
      setError(null);
      setF(
        order
          ? { jenis_diet: order.jenis_diet, bentuk_makanan: order.bentuk_makanan, waktu_makan: order.waktu_makan, kalori: order.kalori ? Number(order.kalori) : "", alergi: order.alergi ?? "", pantangan: order.pantangan ?? "", catatan: order.catatan ?? "" }
          : { jenis_diet: "", bentuk_makanan: "BIASA", waktu_makan: ["PAGI", "SIANG", "MALAM"], kalori: "", alergi: "", pantangan: "", catatan: "" },
      );
    }
  }

  const save = useGiziMutation((body: Record<string, unknown>) => (order ? api.patch(`/gizi/order/${order.id}`, body) : api.post("/gizi/order", body)));

  // "1.800" kkal: input type=number membacanya 1,8 → AngkaInput format Indonesia.
  const kaloriSalah = f.kalori !== "" && !(Number.isInteger(f.kalori) && f.kalori >= 0 && f.kalori <= 10000);
  const submit = async (ganti = false) => {
    if (save.isPending) return;
    setError(null);
    if (!f.jenis_diet) return setError("Jenis diet wajib dipilih");
    if (!f.waktu_makan.length) return setError("Pilih minimal satu waktu makan");
    if (kaloriSalah) return setError("Kebutuhan energi harus bilangan bulat 0–10.000 kkal");
    const body = { kunjungan_id: kunjunganId, jenis_diet: f.jenis_diet, bentuk_makanan: f.bentuk_makanan, waktu_makan: f.waktu_makan, kalori: f.kalori === "" ? null : f.kalori, alergi: f.alergi || null, pantangan: f.pantangan || null, catatan: f.catatan || null, ...(order ? {} : { ganti }) };
    if (order) delete (body as Record<string, unknown>).kunjungan_id;
    try {
      const r = (await save.mutateAsync(body)) as { peringatan_alergi?: string | null } | undefined;
      toast.success("Order diet disimpan");
      if (r?.peringatan_alergi) toast.warning(r.peringatan_alergi);
      onOpenChange(false);
    } catch (e) {
      // Hanya konflik "order aktif sudah ada" yang ditawari ganti — 409 lain (mis. pasien sudah pulang) tampil apa adanya.
      if (e instanceof ApiError && e.code === "DIET_AKTIF" && !order && !ganti) {
        if (await confirm({ title: "Pasien sudah punya order diet aktif", description: "Hentikan order lama dan ganti dengan order ini?", confirmText: "Ganti order" })) return submit(true);
        return;
      }
      setError(e instanceof ApiError && e.fields ? Object.values(e.fields).join(" · ") : errorMessage(e));
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={order ? "Ubah Order Diet" : "Order Diet"}
      description={namaPasien}
      onSubmit={() => submit(false)}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={save.isPending} disabled={jenis.isLoading}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <FormError>{error}</FormError>}
        {alergiPasien && (
          <Alert tone="warning" title="Riwayat alergi pasien">
            {alergiPasien}
            {!f.alergi.trim() && <span className="block text-xs">Cantumkan alergi makanan yang relevan pada kolom &quot;Alergi makanan&quot; agar tercetak di etiket.</span>}
          </Alert>
        )}
        {jenis.isError && <Alert tone="danger">Gagal memuat daftar jenis diet: {errorMessage(jenis.error)}</Alert>}
        {jenis.data && jenis.data.length === 0 && <Alert tone="warning">Master jenis diet masih kosong. Tambahkan di Master Data → Referensi Umum → kategori &quot;Jenis Diet&quot;.</Alert>}
        <FormGrid cols={2}>
          <Field label="Jenis diet" required>
            <Select value={f.jenis_diet} onChange={(e) => setF((p) => ({ ...p, jenis_diet: e.target.value }))} placeholder={jenis.isLoading ? "Memuat…" : "— Pilih —"} options={jenis.data ?? []} disabled={jenis.isLoading} />
          </Field>
          <Field label="Bentuk makanan">
            <Select value={f.bentuk_makanan} onChange={(e) => setF((p) => ({ ...p, bentuk_makanan: e.target.value }))} options={BENTUK.map((b) => ({ value: b, label: b[0] + b.slice(1).toLowerCase() }))} />
          </Field>
          <Field label="Kebutuhan energi">
            <AngkaInput bulat value={f.kalori} onChange={(v) => setF((p) => ({ ...p, kalori: v }))} invalid={kaloriSalah} trailing="kkal" />
          </Field>
          <Field label="Alergi makanan" hint="Tercetak di etiket makanan">
            <Input value={f.alergi} maxLength={255} onChange={(e) => setF((p) => ({ ...p, alergi: e.target.value }))} placeholder="mis. udang, kacang, susu sapi" />
          </Field>
        </FormGrid>
        <Field label="Waktu makan" required>
          <div className="flex flex-wrap gap-4">
            {WAKTU_MAKAN.map((w) => (
              <Checkbox key={w.value} checked={f.waktu_makan.includes(w.value)} onChange={(e) => setF((p) => ({ ...p, waktu_makan: e.target.checked ? [...p.waktu_makan, w.value] : p.waktu_makan.filter((x) => x !== w.value) }))} label={w.label} />
            ))}
          </div>
        </Field>
        <FormGrid cols={2}>
          <Field label="Pantangan">
            <Input value={f.pantangan} maxLength={255} onChange={(e) => setF((p) => ({ ...p, pantangan: e.target.value }))} />
          </Field>
          <Field label="Catatan untuk dapur">
            <Input value={f.catatan} maxLength={255} onChange={(e) => setF((p) => ({ ...p, catatan: e.target.value }))} />
          </Field>
        </FormGrid>
      </div>
    </Modal>
  );
}
