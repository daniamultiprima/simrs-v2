"use client";

/**
 * PROFIL PASIEN (baca saja) dari ruang kerja kunjungan RJ / IGD / RI — identitas, kontak, keluarga /
 * penanggung jawab, alergi, golongan darah, IHS Number. Data dari GET /pasien/:id (tercatat di log akses
 * rekam medis). Nomor identitas (NIK, No. BPJS, No. HP) disamarkan bagi pengguna tanpa izin
 * `akses.lihat_lengkap` (aturan yang sama dengan layar daftar) — bisa ditampilkan sesaat dengan tombol.
 */
import { useState } from "react";
import Link from "next/link";
import { Eye, EyeOff, ExternalLink } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { jenisKelamin, tanggal, telepon } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Drawer } from "@/components/ui/modal";
import { DescList } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ErrorState, Spinner } from "@/components/ui/feedback";
import { AlergiBanner } from "@/features/alergi/alergi-banner";
import { usePasien } from "@/features/pasien/api";

/** "1207231008960004" → "1207••••••••0004" (cermin backend core/mask.js maskDigits). */
function samar(v: string | null | undefined, head = 4, tail = 4) {
  if (!v) return v ?? null;
  const s = String(v);
  if (s.length <= head + tail) return "•".repeat(s.length);
  return `${s.slice(0, head)}${"•".repeat(s.length - head - tail)}${s.slice(-tail)}`;
}

function Seksi({ judul, children }: { judul: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-xs font-extrabold uppercase tracking-wide text-muted">{judul}</h3>
      {children}
    </section>
  );
}

export function ProfilPasienDrawer({ pasienId, kunjunganId, open, onOpenChange }: { pasienId: number; kunjunganId: number; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { can } = useAuth();
  const { data: p, isLoading, error, refetch } = usePasien(open ? pasienId : null);
  const lengkap = can("akses.lihat_lengkap");
  const [tampil, setTampil] = useState(false);
  const buka = lengkap || tampil;

  const alamat = p ? [p.alamat, p.rt && `RT ${p.rt}`, p.rw && `RW ${p.rw}`, p.kelurahan_nama, p.kecamatan_nama, p.kabupaten_nama, p.provinsi_nama, p.kode_pos].filter(Boolean).join(", ") : "";
  const domisili =
    p && (p.domisili_sama === 0 || p.domisili_sama === false)
      ? [p.alamat_domisili, p.rt_domisili && `RT ${p.rt_domisili}`, p.rw_domisili && `RW ${p.rw_domisili}`, p.domisili_wilayah, p.kode_pos_domisili].filter(Boolean).join(", ")
      : "Sama dengan alamat identitas";
  const wna = p && p.kewarganegaraan && p.kewarganegaraan !== "Indonesia";

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      title="Profil pasien"
      description={p ? `${p.nama} · RM ${p.no_rm}` : undefined}
      width="max-w-xl"
      footer={
        <Link href={`/pasien/${pasienId}`} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-sm font-semibold text-fg hover:bg-surface-2">
          <ExternalLink className="size-4" /> Buka data pasien lengkap
        </Link>
      }
    >
      {isLoading ? (
        <Spinner />
      ) : error || !p ? (
        <ErrorState message={errorMessage(error)} error={error} onRetry={refetch} />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="primary">RM {p.no_rm}</Badge>
            <span className="text-sm text-muted">
              {jenisKelamin(p.jenis_kelamin)} · {p.umur?.teks ?? "-"}
            </span>
            {p.is_meninggal ? <Badge>Meninggal</Badge> : null}
            {!lengkap && (
              <button type="button" onClick={() => setTampil((v) => !v)} className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-primary-700 hover:underline dark:text-primary-300">
                {tampil ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                {tampil ? "Samarkan nomor" : "Tampilkan nomor lengkap"}
              </button>
            )}
          </div>

          <Seksi judul="Identitas">
            <DescList
              cols={2}
              items={[
                wna
                  ? { label: `${p.jenis_identitas_lain ?? "Identitas"} (${p.kewarganegaraan})`, value: <span className="tabular">{buka ? p.no_identitas_lain : samar(p.no_identitas_lain, 2, 2)}</span> }
                  : { label: "NIK", value: p.nik ? <span className="tabular">{buka ? p.nik : samar(p.nik)}</span> : null },
                { label: "No. BPJS", value: p.no_bpjs ? <span className="tabular">{buka ? p.no_bpjs : samar(p.no_bpjs, 3, 3)}</span> : null },
                { label: "IHS Number (SATUSEHAT)", value: p.ihs_number ? <span className="tabular">{p.ihs_number}</span> : "Belum ada" },
                { label: "Tempat, tanggal lahir", value: `${p.tempat_lahir ?? "-"}, ${tanggal(p.tanggal_lahir)}` },
                { label: "Umur", value: p.umur?.teks },
                { label: "Golongan darah", value: p.golongan_darah && p.golongan_darah !== "-" ? `${p.golongan_darah}${p.rhesus && p.rhesus !== "?" ? ` Rh${p.rhesus}` : ""}` : null },
                { label: "Agama", value: p.agama_nama ?? p.agama },
                { label: "Status kawin", value: p.status_kawin_nama ?? p.status_kawin },
                { label: "Pekerjaan", value: p.pekerjaan_nama ?? p.pekerjaan },
                { label: "Nama ibu kandung", value: p.nama_ibu },
                { label: "Penjamin default", value: p.penjamin_nama },
                { label: "Bahasa", value: p.bahasa },
              ]}
            />
          </Seksi>

          <Seksi judul="Alergi">
            <div className="empty:hidden">
              <AlergiBanner pasienId={p.id} fallback={p.alergi} kunjunganId={kunjunganId} />
            </div>
          </Seksi>

          <Seksi judul="Alamat & kontak">
            <DescList
              cols={1}
              items={[
                { label: "Alamat (identitas)", value: alamat || null },
                { label: "Alamat domisili", value: domisili },
              ]}
            />
            <DescList
              cols={2}
              items={[
                { label: "No. HP", value: p.no_hp ? <span className="tabular">{buka ? telepon(p.no_hp, "") : samar(p.no_hp, 4, 3)}</span> : null },
                { label: "Telepon rumah", value: p.telepon_rumah ? <span className="tabular">{buka ? telepon(p.telepon_rumah, "") : samar(p.telepon_rumah, 4, 3)}</span> : null },
                { label: "Email", value: p.email },
              ]}
            />
          </Seksi>

          <Seksi judul="Keluarga / penanggung jawab">
            {p.kontak?.length ? (
              <ul className="space-y-2">
                {p.kontak.map((k, i) => (
                  <li key={k.id ?? i} className="rounded-xl border border-border p-3">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                      {k.nama}
                      {k.is_penanggung ? <Badge tone="primary">Penanggung jawab</Badge> : null}
                    </p>
                    <p className="text-xs text-muted">
                      {k.hubungan}
                      {k.no_hp ? ` · ${buka ? telepon(k.no_hp) : samar(k.no_hp, 4, 3)}` : ""}
                    </p>
                    {k.alamat && <p className="mt-0.5 text-xs text-muted">{k.alamat}</p>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Belum ada data keluarga / penanggung jawab.</p>
            )}
          </Seksi>
        </div>
      )}
    </Drawer>
  );
}
