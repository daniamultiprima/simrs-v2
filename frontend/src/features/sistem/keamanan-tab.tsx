"use client";

/**
 * KEAMANAN AKUN — kebijakan yang berlaku untuk seluruh pengguna.
 * Diterapkan oleh server (login, buat/reset password) & browser (logout idle).
 */
import { toast } from "sonner";
import { useState } from "react";
import { KeyRound, LockKeyhole, Network, Pill, Radar, ShieldCheck, Timer } from "lucide-react";
import { Select, Switch, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, Spinner } from "@/components/ui/feedback";
import { SaveBar, SettingCard } from "@/features/pengaturan/setting-card";
import { useSettingGroup } from "@/features/pengaturan/use-setting-group";
import { PortalLoginCard } from "./portal-login-card";

function NumberField({ label, hint, value, onChange, min, max, unit, error }: { label: string; hint?: string; value: number; onChange: (v: number) => void; min: number; max: number; unit: string; error?: string }) {
  return (
    <Field label={label} hint={hint ?? `Rentang ${min}–${max}`} error={error}>
      {/* Kosong/tidak valid → NaN (dulu kosong diam-diam jadi 0); `valid` di bawah menolak NaN. */}
      <AngkaInput bulat value={Number.isFinite(value) ? value : ""} onChange={(v) => onChange(v === "" ? NaN : v)} trailing={unit} invalid={!!error || !Number.isInteger(value) || value < min || value > max} />
    </Field>
  );
}

/** Validasi ringan di browser (server memvalidasi ulang dengan ketat). */
const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}(\/(3[0-2]|[12]?\d))?$/;
const IPV6 = /^[0-9a-f:]+(\/(12[0-8]|1[01]\d|\d?\d))?$/i;
const ipCidrValid = (s: string) => IPV4.test(s) || (s.includes(":") && IPV6.test(s));

/** Daftar IP satu per baris — teks mentah disimpan lokal agar baris kosong saat mengetik tidak hilang. */
function DaftarIpField({ nilai, onChange, error }: { nilai: string[]; onChange: (v: string[]) => void; error?: string }) {
  const [teks, setTeks] = useState(() => nilai.join("\n"));
  const entri = teks.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
  const salah = entri.filter((x) => !ipCidrValid(x));
  return (
    <Field
      label="Alamat IP / CIDR yang diizinkan"
      hint="Satu per baris, mis. 10.10.1.5 atau 10.10.0.0/16. Kosong = tidak dibatasi. Alamat Anda saat ini wajib termasuk. Memerlukan reverse proxy yang meneruskan IP klien (lihat dokumen arsitektur jaringan)."
      error={error ?? (salah.length ? `Tidak valid: ${salah.slice(0, 3).join(", ")}` : undefined)}
    >
      <Textarea
        rows={4}
        value={teks}
        invalid={!!error || salah.length > 0}
        onChange={(e) => {
          setTeks(e.target.value);
          onChange(e.target.value.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean));
        }}
        placeholder={"10.10.1.0/24\n192.168.5.20"}
        className="font-mono text-xs"
      />
    </Field>
  );
}

export function KeamananTab() {
  const g = useSettingGroup("keamanan");
  if (g.isLoading || !g.draft) return <Spinner />;
  const d = g.draft;
  const lv2fa = d.wajib_2fa_level ?? 0;
  const ipIzin = d.admin_ip_izin ?? [];
  const angkaOk = (v: number | undefined, min: number, max: number) => v === undefined || (Number.isInteger(v) && v >= min && v <= max);
  const valid =
    ipIzin.every(ipCidrValid) &&
    ipIzin.length <= 50 &&
    angkaOk(d.admin_ip_level, 1, 100) &&
    angkaOk(d.anomali_pasien_per_jam, 5, 100000) &&
    angkaOk(d.anomali_cetak_per_jam, 2, 100000) &&
    angkaOk(d.anomali_btg_per_hari, 1, 1000) &&
    d.password_min >= 8 && d.password_min <= 64 && d.logout_idle_menit >= 0 && d.logout_idle_menit <= 720 && d.maks_gagal_login >= 3 && d.maks_gagal_login <= 20 && d.kunci_menit >= 1 && d.kunci_menit <= 1440 && lv2fa >= 0 && lv2fa <= 100;

  return (
    <div className="space-y-6">
      <SettingCard title="Password" description="Berlaku saat membuat pengguna, reset, dan ganti password. Password lama tetap berlaku sampai diganti." icon={<KeyRound />}>
        <FormGrid cols={2}>
          <NumberField label="Panjang minimal" value={d.password_min} onChange={(v) => g.set("password_min", v)} min={8} max={64} unit="karakter" hint="Minimal 8. Selalu wajib berisi huruf & angka." error={g.errors.password_min} />
        </FormGrid>
      </SettingCard>

      <SettingCard title="Penguncian Akun" description="Mencegah tebak-tebakan password (brute force)." icon={<LockKeyhole />}>
        <FormGrid cols={2}>
          <NumberField label="Kunci setelah salah password" value={d.maks_gagal_login} onChange={(v) => g.set("maks_gagal_login", v)} min={3} max={20} unit="kali" error={g.errors.maks_gagal_login} />
          <NumberField label="Lama terkunci" value={d.kunci_menit} onChange={(v) => g.set("kunci_menit", v)} min={1} max={1440} unit="menit" error={g.errors.kunci_menit} />
        </FormGrid>
      </SettingCard>

      <SettingCard title="Verifikasi 2 Langkah (2FA)" description="Wajibkan kode dari aplikasi authenticator bagi akun dengan hak akses tinggi." icon={<ShieldCheck />}>
        <FormGrid cols={2}>
          <Field label="Wajib 2FA untuk" hint="Pengguna yang belum mendaftar 2FA hanya bisa membuka halaman Akun → Keamanan sampai mendaftar." error={g.errors.wajib_2fa_level}>
            <Select
              value={String(d.wajib_2fa_level ?? 0)}
              onChange={(e) => g.set("wajib_2fa_level", Number(e.target.value))}
              options={[
                { value: "0", label: "Tidak diwajibkan" },
                { value: "100", label: "Super Admin saja (level 100)" },
                { value: "80", label: "Admin RS ke atas (level ≥ 80) — disarankan" },
                { value: "60", label: "Kepala unit / manajemen ke atas (level ≥ 60)" },
                { value: "40", label: "Semua staf (level ≥ 40)" },
                { value: "1", label: "Semua pengguna" },
              ]}
            />
          </Field>
        </FormGrid>
        {(d.wajib_2fa_level ?? 0) > 0 && (
          <Alert tone="warning" className="mt-4">
            Pastikan para admin sudah mendaftarkan 2FA (Akun → Keamanan) sebelum menyimpan. Pantau &quot;Admin tanpa 2FA&quot; di menu Keamanan &amp; Audit.
          </Alert>
        )}
      </SettingCard>

      <SettingCard
        title="Pembatasan IP Akun Admin"
        description="Akun pada level yang dipilih hanya dapat login & memakai sistem dari jaringan yang diizinkan (mis. LAN RS / kantor IT / VPN). Ditolak juga untuk sesi yang sudah login. Pilih &quot;Semua akun petugas&quot; untuk membatasi seluruh akses aplikasi petugas; portal pasien tidak terpengaruh."
        icon={<Network />}
      >
        <FormGrid cols={2}>
          <DaftarIpField nilai={ipIzin} onChange={(v) => g.set("admin_ip_izin", v)} error={g.errors.admin_ip_izin} />
          <Field label="Berlaku untuk" error={g.errors.admin_ip_level}>
            <Select
              value={String(d.admin_ip_level ?? 80)}
              onChange={(e) => g.set("admin_ip_level", Number(e.target.value))}
              options={[
                { value: "100", label: "Super Admin saja (level 100)" },
                { value: "80", label: "Admin RS ke atas (level ≥ 80) — disarankan" },
                { value: "60", label: "Kepala unit / manajemen ke atas (level ≥ 60)" },
                { value: "1", label: "Semua akun petugas (level ≥ 1)" },
              ]}
            />
          </Field>
        </FormGrid>
        <Alert tone="info" className="mt-4">
          Bila semua admin terkunci karena salah isi, administrator server dapat menjalankan backend dengan variabel lingkungan <code>ADMIN_IP_IZIN_ABAIKAN=true</code> sementara untuk memperbaiki daftar.
        </Alert>
      </SettingCard>

      <SettingCard
        title="Monitoring Akses Data Sensitif"
        description="Deteksi otomatis pola akses rekam medis tidak wajar (akses/cetak massal, akses darurat berulang). Temuan dikirim ke lonceng notifikasi petugas keamanan & SIEM, lalu ditinjau di Keamanan & Audit → Anomali akses."
        icon={<Radar />}
      >
        <div className="mb-4">
          <Switch checked={d.anomali_aktif ?? true} onChange={(v) => g.set("anomali_aktif", v)} label="Deteksi anomali aktif" />
        </div>
        <FormGrid cols={3}>
          <NumberField label="Pasien berbeda dibuka per akun" value={d.anomali_pasien_per_jam ?? 60} onChange={(v) => g.set("anomali_pasien_per_jam", v)} min={5} max={100000} unit="/ jam" hint="Bawaan 60. Sesuaikan dengan beban kerja tertinggi yang wajar (mis. petugas rekam medis)." error={g.errors.anomali_pasien_per_jam} />
          <NumberField label="Pasien berbeda dicetak per akun" value={d.anomali_cetak_per_jam ?? 20} onChange={(v) => g.set("anomali_cetak_per_jam", v)} min={2} max={100000} unit="/ jam" hint="Bawaan 20." error={g.errors.anomali_cetak_per_jam} />
          <NumberField label="Akses darurat (BTG) per akun" value={d.anomali_btg_per_hari ?? 3} onChange={(v) => g.set("anomali_btg_per_hari", v)} min={1} max={1000} unit="/ 24 jam" hint="Bawaan 3." error={g.errors.anomali_btg_per_hari} />
        </FormGrid>
        {d.anomali_aktif === false && (
          <Alert tone="warning" className="mt-4">
            Deteksi anomali dinonaktifkan — akses massal ke rekam medis tidak akan terdeteksi otomatis.
          </Alert>
        )}
      </SettingCard>

      <SettingCard title="Sesi" description="Layar RME tidak boleh terbuka saat petugas meninggalkan meja (kerahasiaan rekam medis)." icon={<Timer />}>
        <FormGrid cols={2}>
          <NumberField label="Logout otomatis bila tidak aktif" value={d.logout_idle_menit} onChange={(v) => g.set("logout_idle_menit", v)} min={0} max={720} unit="menit" hint="0 = nonaktif. Disarankan 15–30 menit." error={g.errors.logout_idle_menit} />
        </FormGrid>
        {d.logout_idle_menit === 0 && (
          <Alert tone="warning" className="mt-4">
            Logout otomatis dinonaktifkan. Pastikan setiap komputer memakai kunci layar sistem operasi.
          </Alert>
        )}
      </SettingCard>

      <SettingCard
        title="Depo Farmasi per Petugas"
        description="Petugas farmasi (telaah/penyerahan/stok) hanya membuka depo pada unit kerja akunnya. Kepala Instalasi Farmasi (izin farmasi.semua_depo) melihat semua depo."
        icon={<Pill />}
      >
        <FormGrid cols={2}>
          <Field label="Petugas yang belum ditugaskan ke depo" hint="Isi depo petugas di Pengguna → Unit yang boleh diakses.">
            <Select
              value={d.depo_tanpa_penugasan ?? "TOLAK"}
              onChange={(e) => g.set("depo_tanpa_penugasan", e.target.value as "TOLAK" | "SEMUA")}
              options={[
                { value: "TOLAK", label: "Tidak bisa membuka depo mana pun — disarankan" },
                { value: "SEMUA", label: "Boleh semua depo (masa transisi)" },
              ]}
            />
          </Field>
        </FormGrid>
        {d.depo_tanpa_penugasan === "SEMUA" && (
          <Alert tone="warning" className="mt-4">
            Masa transisi aktif: petugas farmasi tanpa penugasan depo masih bisa mengolah semua depo. Lengkapi penugasan depo setiap petugas, lalu ubah ke &quot;Tidak bisa membuka depo mana pun&quot;.
          </Alert>
        )}
      </SettingCard>

      <SaveBar dirty={g.dirty} saving={g.saving} onSave={() => (valid ? void g.save() : toast.error("Ada nilai di luar rentang yang diizinkan — periksa kolom bertanda merah"))} onReset={g.reset} note={valid ? undefined : "Ada nilai di luar rentang yang diizinkan."} />

      <PortalLoginCard />
    </div>
  );
}
