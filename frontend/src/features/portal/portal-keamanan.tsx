"use client";

/**
 * KEAMANAN AKUN portal pasien — password opsional.
 *  - Belum punya password → "Buat password" (berikutnya bisa masuk dengan password, selain kode WA/email).
 *  - Sudah punya → ganti / hapus. Bila sesi ini masuk DENGAN password, password lama wajib diisi;
 *    sesi dari kode WA/email (alur "lupa password") boleh langsung membuat password baru.
 *  - Setelah password berubah, sesi lain di perangkat lain otomatis keluar.
 */
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { KeyRound, Lock, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Alert, Spinner } from "@/components/ui/feedback";
import { ApiError } from "@/lib/api";
import { portalApi } from "./portal-api";
import { PortalCard } from "./portal-shell";
import { usePortalI18n } from "./i18n";

type Keamanan = {
  punya_password: boolean;
  password_diubah_at: string | null;
  /** Password sementara dari rumah sakit — wajib diganti pasien. */
  wajib_ganti: boolean;
  metode_sesi: "PASSWORD" | "OTP_WA" | "OTP_EMAIL" | null;
  metode_login: { password: boolean; wa: boolean; email: boolean };
};

/** Aturan sama dengan server (portal.auth cekPasswordBaru) — pesan lebih cepat sebelum dikirim. */
function cekPassword(pw: string): string | null {
  if (pw.length < 8) return "Password minimal 8 karakter";
  if (new TextEncoder().encode(pw).length > 72) return "Password maksimal 72 karakter";
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return "Password harus memuat huruf dan angka";
  return null;
}

export function KeamananAkunPortal() {
  const qc = useQueryClient();
  const { t, tanggal, galat } = usePortalI18n();
  const q = useQuery({ queryKey: ["portal", "keamanan"], queryFn: () => portalApi.get<Keamanan>("/akun/keamanan") });
  const [buka, setBuka] = useState(false);
  const [lama, setLama] = useState("");
  const [baru, setBaru] = useState("");
  const [ulang, setUlang] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const params = useSearchParams();
  const [ditutup, setDitutup] = useState(false);
  // Masuk dengan password sementara (atau ?ganti=1) → form ganti password langsung terbuka (sampai ditutup/disimpan).
  const paksaBuka = Boolean(q.data?.wajib_ganti) || params.get("ganti") === "1";
  const formTerbuka = buka || (paksaBuka && !ditutup);

  if (q.isLoading) return <PortalCard className="mb-4 grid place-items-center py-6"><Spinner /></PortalCard>;
  const k = q.data;
  if (!k) return null;
  // Password dimatikan rumah sakit dan pasien belum punya → tidak perlu ditampilkan.
  if (!k.metode_login.password && !k.punya_password) return null;
  // Password sementara dari RS tidak perlu diketik ulang (baru saja dipakai untuk masuk).
  const perluLama = k.punya_password && k.metode_sesi === "PASSWORD" && !k.wajib_ganti;

  const tutup = () => {
    setBuka(false);
    setDitutup(true);
    setLama("");
    setBaru("");
    setUlang("");
    setErr({});
  };
  const simpan = async () => {
    const e: Record<string, string> = {};
    const pesan = cekPassword(baru);
    if (pesan) e.password_baru = t(pesan);
    else if (baru !== ulang) e.ulang = t("Ulangi password tidak sama", "Passwords do not match");
    if (perluLama && !lama) e.password_lama = t("Isi password lama", "Enter your current password");
    setErr(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      await portalApi.put("/akun/password", { password_baru: baru, password_lama: perluLama ? lama : null });
      toast.success(k.punya_password ? t("Password diganti. Perangkat lain otomatis keluar.", "Password changed. Other devices were signed out.") : t("Password dibuat. Berikutnya Anda bisa masuk dengan password.", "Password set. Next time you can sign in with your password."));
      tutup();
      qc.invalidateQueries({ queryKey: ["portal", "keamanan"] });
    } catch (ex) {
      if (ex instanceof ApiError && ex.fields && Object.keys(ex.fields).length) setErr(ex.fields);
      else toast.error(galat(ex));
    } finally {
      setBusy(false);
    }
  };
  const hapus = async () => {
    if (perluLama && !lama) {
      setBuka(true);
      setErr({ password_lama: t("Isi password lama untuk menghapus password", "Enter your current password to remove it") });
      return;
    }
    if (!window.confirm(t("Hapus password? Anda tetap bisa masuk dengan kode WhatsApp/email.", "Remove password? You can still sign in with a WhatsApp/email code."))) return;
    setBusy(true);
    try {
      await portalApi.post("/akun/password/hapus", { password_lama: perluLama ? lama : null });
      toast.success(t("Password dihapus", "Password removed"));
      tutup();
      qc.invalidateQueries({ queryKey: ["portal", "keamanan"] });
    } catch (ex) {
      if (ex instanceof ApiError && ex.fields && Object.keys(ex.fields).length) setErr(ex.fields);
      else toast.error(galat(ex));
    } finally {
      setBusy(false);
    }
  };

  return (
    <PortalCard className="mb-4">
      <p className="mb-1 font-bold">{t("Keamanan akun", "Account security")}</p>
      <p className="mb-4 text-sm text-muted">
        {k.punya_password
          ? t("Anda bisa masuk dengan password atau kode WhatsApp/email.", "You can sign in with your password or a WhatsApp/email code.") +
            (k.password_diubah_at ? ` ${t("Terakhir diubah {tgl}.", "Last changed {tgl}.", { tgl: tanggal(k.password_diubah_at) })}` : "")
          : t("Buat password agar bisa masuk tanpa menunggu kode WhatsApp/email.", "Set a password so you can sign in without waiting for a WhatsApp/email code.")}
      </p>
      {k.wajib_ganti && (
        <Alert tone="warning" className="mb-4">
          {t(
            "Anda memakai password sementara dari rumah sakit. Buat password baru milik Anda sendiri sekarang — petugas tidak boleh mengetahui password Anda.",
            "You are using a temporary password from the hospital. Set your own new password now — hospital staff must not know your password.",
          )}
        </Alert>
      )}
      {!k.metode_login.password && k.punya_password && (
        <Alert tone="warning" className="mb-4">{t("Masuk dengan password sedang dinonaktifkan rumah sakit. Gunakan kode WhatsApp/email.", "Password sign-in is currently disabled by the hospital. Use a WhatsApp/email code.")}</Alert>
      )}
      {formTerbuka ? (
        <div className="space-y-4">
          {perluLama && (
            <Field label={t("Password lama", "Current password")} error={err.password_lama}>
              <Input type="password" autoComplete="current-password" value={lama} onChange={(e) => setLama(e.target.value)} />
            </Field>
          )}
          <Field label={t("Password baru", "New password")} hint={t("Minimal 8 karakter, berisi huruf dan angka. Jangan memakai No. RM, NIK, atau tanggal lahir.", "At least 8 characters with letters and numbers. Do not use your MR no., NIK or date of birth.")} error={err.password_baru}>
            <Input type="password" autoComplete="new-password" value={baru} onChange={(e) => setBaru(e.target.value)} />
          </Field>
          <Field label={t("Ulangi password baru", "Repeat new password")} error={err.ulang}>
            <Input type="password" autoComplete="new-password" value={ulang} onChange={(e) => setUlang(e.target.value)} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button icon={<Lock />} loading={busy} onClick={simpan}>{t("Simpan password", "Save password")}</Button>
            <Button variant="ghost" onClick={tutup} disabled={busy}>{t("Batal", "Cancel")}</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {k.metode_login.password && (
            <Button variant="outline" icon={<KeyRound />} onClick={() => setBuka(true)}>
              {k.punya_password ? t("Ganti password", "Change password") : t("Buat password", "Set a password")}
            </Button>
          )}
          {k.punya_password && (
            <Button variant="danger-ghost" icon={<Trash2 />} loading={busy} onClick={hapus}>{t("Hapus password", "Remove password")}</Button>
          )}
        </div>
      )}
    </PortalCard>
  );
}
