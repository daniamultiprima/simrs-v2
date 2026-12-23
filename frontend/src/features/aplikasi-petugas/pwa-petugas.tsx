"use client";

/**
 * Pemasang PWA petugas (N2-30): mendaftarkan service worker & menyinkronkan langganan push
 * perangkat ini dengan sesi login saat ini. Tidak merender apa pun.
 */
import { useEffect } from "react";
import { useAuth } from "@/hooks/use-auth";
import { daftarkanSw, sinkronPush } from "./push-klien";

export function PwaPetugas() {
  const { user, can } = useAuth();
  const userId = user?.id ?? null;
  const bolehPush = Boolean(user) && can("notifikasi_push.terima");

  useEffect(() => {
    if (!userId) return;
    let batal = false;
    void daftarkanSw().then(() => {
      if (!batal && bolehPush) void sinkronPush(userId);
    });
    // Peramban mengganti langganan (pushsubscriptionchange) → SW meminta tab menyinkronkan ulang.
    const onPesan = (e: MessageEvent) => {
      if (bolehPush && e.data?.tipe === "push-sinkron") void sinkronPush(userId);
    };
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", onPesan);
    return () => {
      batal = true;
      if (typeof navigator !== "undefined" && "serviceWorker" in navigator) navigator.serviceWorker.removeEventListener("message", onPesan);
    };
  }, [userId, bolehPush]);

  return null;
}
