"use client";

/**
 * Hook satu grup pengaturan (rumah_sakit / branding / dokumen / sistem):
 * menyimpan draf, mendeteksi perubahan, dan menyimpan ke server.
 *
 * Backend mengganti SELURUH isi grup saat PUT (field yang tidak dikirim kembali
 * ke nilai default), jadi kita selalu mengirim objek grup secara utuh.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import type { AllSettings } from "@/lib/types";
import { useAllSettings } from "@/components/print/print-layout";
import { segarkanPengaturanPublik } from "@/lib/settings-actions";

/** Grup yang ikut dirender server (layout: nama RS, logo, warna, judul tab, favicon). */
const GRUP_PUBLIK: readonly string[] = ["rumah_sakit", "branding", "aplikasi"];

export type GroupKey = keyof AllSettings;

const sama = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Data server berubah (mis. admin lain menyimpan, lalu data dimuat ulang) saat draf sedang
 * diedit: ambil nilai terbaru untuk field yang BELUM diubah pengguna, pertahankan field yang
 * sudah ia ubah. Tanpa ini, isian yang belum disimpan hilang begitu saja.
 */
function rebase<T>(draft: T | undefined, dasarLama: T | undefined, terbaru: T): T {
  if (!draft || !dasarLama) return terbaru;
  const out = { ...terbaru } as Record<string, unknown>;
  const d = draft as Record<string, unknown>;
  const lama = dasarLama as Record<string, unknown>;
  for (const k of Object.keys(d)) if (!sama(d[k], lama[k])) out[k] = d[k];
  return out as T;
}

export function useSettingGroup<K extends GroupKey>(key: K) {
  const qc = useQueryClient();
  const query = useAllSettings();
  const saved = query.data?.[key] as AllSettings[K] | undefined;
  const [draft, setDraft] = useState<AllSettings[K] | undefined>(saved);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  // Nilai server yang menjadi DASAR draf (dikirim sebagai `_dasar` → server mendeteksi
  // perubahan admin lain sejak form dimuat, bukan menimpanya diam-diam).
  const dasarRef = useRef<AllSettings[K] | undefined>(saved);

  // Isi draf saat data pertama kali tiba; bila data server berubah, gabungkan (rebase).
  useEffect(() => {
    if (!saved) return;
    const dasarLama = dasarRef.current;
    dasarRef.current = saved;
    setDraft((d) => rebase(d, dasarLama, saved));
  }, [saved]);

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(saved), [draft, saved]);

  const set = useCallback(<F extends keyof AllSettings[K]>(field: F, value: AllSettings[K][F]) => {
    setDraft((d) => (d ? { ...d, [field]: value } : d));
    setErrors((e) => {
      const { [field as string]: _removed, ...rest } = e;
      return rest;
    });
  }, []);

  const save = useCallback(async () => {
    if (!draft) return false;
    setSaving(true);
    try {
      const res = await api.put<AllSettings[K]>(`/pengaturan/${String(key)}`, { ...draft, _dasar: dasarRef.current ?? saved });
      // Hasil server (sudah dinormalisasi & digabung dengan perubahan admin lain) = draf & dasar baru.
      dasarRef.current = res;
      setDraft(res);
      qc.setQueryData<AllSettings>(["pengaturan", "all"], (old) => (old ? { ...old, [key]: res } : old));
      setErrors({});
      // Muat ulang halaman / pengguna lain langsung melihat nilai baru (bukan cache server lama).
      if (GRUP_PUBLIK.includes(String(key))) void segarkanPengaturanPublik().catch(() => {});
      toast.success("Pengaturan disimpan");
      return res;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.fields) {
        // Konflik: muat nilai terbaru (draf di-rebase otomatis), tandai field yang bentrok
        // beserta nilai dari pengguna lain. Simpan lagi = menimpa dengan nilai Anda.
        const terbaru = (await query.refetch()).data?.[key] as Record<string, unknown> | undefined;
        setErrors(
          Object.fromEntries(
            Object.keys(e.fields).map((f) => [f, `Baru saja diubah pengguna lain menjadi "${String(terbaru?.[f] ?? "")}". Simpan lagi untuk menimpa dengan isian Anda.`]),
          ),
        );
        toast.error(e.message);
        return false;
      }
      toastGagal(e, { setFields: setErrors });
      return false;
    } finally {
      setSaving(false);
    }
  }, [draft, key, qc, saved, query]);

  const reset = useCallback(() => {
    dasarRef.current = saved;
    setDraft(saved);
    setErrors({});
  }, [saved]);

  return { all: query.data, saved, draft, set, dirty, save, reset, saving, errors, isLoading: query.isLoading, error: query.error };
}
