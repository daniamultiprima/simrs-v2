"use client";

/**
 * AKUN PORTAL PASIEN (Super Admin) — bantu pasien yang lupa password portal & tidak bisa menerima kode WA/email.
 *  - Atur password SEMENTARA: diketik petugas atau dibuat acak oleh sistem (ditampilkan SEKALI untuk diserahkan
 *    ke pasien). Pasien wajib menggantinya setelah masuk; semua sesi portal pasien dikeluarkan.
 *  - Buka kunci (salah password berulang) & hapus password (kembali masuk hanya dengan kode).
 * Setiap tindakan wajib alasan dan tercatat di jejak audit; password tidak pernah dicatat.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, KeyRound, LockOpen, Trash2, Wand2 } from "lucide-react";
import { api } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { Modal } from "@/components/ui/modal";

type StatusAkun = {
  punya_password: boolean;
  password_diubah_at: string | null;
  wajib_ganti: boolean;
  terkunci: boolean;
  terkunci_sampai: string | null;
  gagal_login: number;
  login_terakhir: string | null;
  direset_at: string | null;
  direset_oleh_nama: string | null;
  sesi_aktif: number;
  metode_password_aktif: boolean;
};

type Aksi = "password" | "buka-kunci" | "hapus-password";

export function PortalAkunPanel({ pasienId, nama }: { pasienId: number; nama: string }) {
  const qc = useQueryClient();
  const kunci = ["portal-akun-admin", pasienId];
  const q = useQuery({ queryKey: kunci, queryFn: () => api.get<StatusAkun>(`/portal/admin/pasien/${pasienId}/akun`) });
  const [aksi, setAksi] = useState<Aksi | null>(null);
  const [mode, setMode] = useState<"acak" | "ketik">("acak");
  const [pw, setPw] = useState("");
  const [alasan, setAlasan] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [hasilPw, setHasilPw] = useState<string | null>(null);

  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorState message="Gagal memuat akun portal pasien" error={q.error} onRetry={() => void q.refetch()} />;
  const s = q.data!;

  const tutup = () => {
    setAksi(null);
    setPw("");
    setAlasan("");
    setErr({});
    setMode("acak");
  };
  const jalankan = async () => {
    const e: Record<string, string> = {};
    if (alasan.trim().length < 5) e.alasan = "Alasan wajib diisi (minimal 5 karakter), mis. \"Pasien lupa password, HP hilang — verifikasi KTP di loket\"";
    if (aksi === "password" && mode === "ketik" && pw.length < 8) e.password_baru = "Password minimal 8 karakter, berisi huruf & angka";
    setErr(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      if (aksi === "password") {
        const r = await api.post<{ password_sementara: string | null; status: StatusAkun }>(`/portal/admin/pasien/${pasienId}/akun/password`, {
          password_baru: mode === "ketik" ? pw : null,
          alasan: alasan.trim(),
        });
        qc.setQueryData(kunci, r.status);
        if (r.password_sementara) setHasilPw(r.password_sementara);
        toast.success("Password sementara diatur — pasien wajib menggantinya setelah masuk");
      } else {
        const r = await api.post<StatusAkun>(`/portal/admin/pasien/${pasienId}/akun/${aksi}`, { alasan: alasan.trim() });
        qc.setQueryData(kunci, r);
        toast.success(aksi === "buka-kunci" ? "Kunci akun portal dibuka" : "Password portal dihapus — pasien masuk dengan kode WhatsApp/email");
      }
      tutup();
    } catch (ex) {
      toastGagal(ex, { setFields: setErr });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader title="Akun Portal Pasien" description="Bantu pasien yang lupa password portal dan tidak bisa menerima kode WhatsApp/email. Hanya Super Admin; setiap tindakan tercatat di jejak audit." />
      <div className="mb-4 flex flex-wrap gap-2">
        {s.punya_password ? <Badge tone="success">Punya password</Badge> : <Badge>Belum punya password (masuk dengan kode)</Badge>}
        {s.wajib_ganti && <Badge tone="warning">Password sementara — belum diganti pasien</Badge>}
        {s.terkunci && <Badge tone="danger">Terkunci (salah password berulang)</Badge>}
        {!s.metode_password_aktif && <Badge tone="warning">Masuk dengan password sedang dimatikan di Konsol</Badge>}
      </div>
      <dl className="mb-5 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
        {[
          ["Password terakhir diubah", s.password_diubah_at ? tanggalJam(s.password_diubah_at) : "-"],
          ["Masuk terakhir dengan password", s.login_terakhir ? tanggalJam(s.login_terakhir) : "-"],
          ["Sesi portal aktif", String(s.sesi_aktif)],
          ["Terakhir direset", s.direset_at ? `${tanggalJam(s.direset_at)}${s.direset_oleh_nama ? ` oleh ${s.direset_oleh_nama}` : ""}` : "-"],
          ["Terkunci sampai", s.terkunci_sampai ? tanggalJam(s.terkunci_sampai) : "-"],
        ].map(([l, v]) => (
          <div key={l}>
            <dt className="text-xs text-muted">{l}</dt>
            <dd className="font-semibold">{v}</dd>
          </div>
        ))}
      </dl>
      <Alert tone="info" className="mb-4">
        Verifikasi identitas pasien (KTP/KK) di loket sebelum mereset. Utamakan pasien masuk dengan kode WhatsApp/email; reset password hanya bila
        pasien tidak bisa menerima kode.
      </Alert>
      <div className="flex flex-wrap gap-2">
        <Button icon={<KeyRound />} onClick={() => setAksi("password")}>
          {s.punya_password ? "Reset password" : "Atur password"}
        </Button>
        {s.terkunci && (
          <Button variant="outline" icon={<LockOpen />} onClick={() => setAksi("buka-kunci")}>
            Buka kunci
          </Button>
        )}
        {s.punya_password && (
          <Button variant="danger-ghost" icon={<Trash2 />} onClick={() => setAksi("hapus-password")}>
            Hapus password
          </Button>
        )}
      </div>

      <Modal
        open={aksi !== null}
        onOpenChange={(o) => (!o ? tutup() : undefined)}
        title={aksi === "password" ? `Password sementara — ${nama}` : aksi === "buka-kunci" ? "Buka kunci akun portal" : "Hapus password portal"}
        description={
          aksi === "password"
            ? "Pasien masuk dengan password ini lalu WAJIB menggantinya dengan password sendiri. Semua sesi portal pasien akan dikeluarkan."
            : aksi === "hapus-password"
              ? "Pasien kembali masuk hanya dengan kode WhatsApp/email. Semua sesi portal pasien akan dikeluarkan."
              : "Pasien bisa langsung mencoba masuk lagi dengan passwordnya."
        }
        footer={
          <>
            <Button variant="ghost" onClick={tutup} disabled={busy}>Batal</Button>
            <Button variant={aksi === "hapus-password" ? "danger" : "primary"} loading={busy} onClick={jalankan}>
              {aksi === "password" ? "Simpan password sementara" : aksi === "buka-kunci" ? "Buka kunci" : "Hapus password"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {aksi === "password" && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Button variant={mode === "acak" ? "primary" : "outline"} icon={<Wand2 />} onClick={() => setMode("acak")}>Buat otomatis</Button>
                <Button variant={mode === "ketik" ? "primary" : "outline"} icon={<KeyRound />} onClick={() => setMode("ketik")}>Ketik sendiri</Button>
              </div>
              {mode === "acak" ? (
                <p className="text-sm text-muted">Sistem membuat password acak 10 karakter (tanpa huruf/angka yang mudah tertukar) dan menampilkannya sekali setelah disimpan.</p>
              ) : (
                <Field label="Password sementara" hint="Minimal 8 karakter, huruf & angka, bukan No. RM/NIK/tanggal lahir." error={err.password_baru}>
                  <Input type="text" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} />
                </Field>
              )}
            </>
          )}
          <Field label="Alasan" required error={err.alasan} hint="Tercatat di jejak audit.">
            <Textarea rows={2} maxLength={255} value={alasan} onChange={(e) => setAlasan(e.target.value)} placeholder="mis. Pasien lupa password & nomor HP sudah tidak aktif — identitas dicek dengan KTP" />
          </Field>
        </div>
      </Modal>

      <Modal
        open={hasilPw !== null}
        onOpenChange={(o) => (!o ? setHasilPw(null) : undefined)}
        title="Password sementara pasien"
        description="Ditampilkan SEKALI. Serahkan langsung ke pasien (jangan dikirim lewat chat grup), lalu tutup jendela ini."
        footer={<Button onClick={() => setHasilPw(null)}>Sudah diserahkan ke pasien</Button>}
      >
        <div className="flex items-center gap-2">
          <code className="tabular flex-1 rounded-xl bg-surface-2 px-4 py-3 text-center text-2xl font-bold tracking-widest">{hasilPw}</code>
          <Button
            variant="outline"
            size="icon"
            aria-label="Salin password"
            onClick={() => {
              void navigator.clipboard?.writeText(hasilPw ?? "").then(() => toast.success("Disalin"));
            }}
          >
            <Copy />
          </Button>
        </div>
        <Alert tone="warning" className="mt-4">
          Pasien masuk portal dengan No. RM/NIK + tanggal lahir + password ini, lalu langsung diminta membuat password baru miliknya sendiri.
        </Alert>
      </Modal>
    </Card>
  );
}
