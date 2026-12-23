/** Kartu bagian pengaturan + bilah simpan yang muncul saat ada perubahan. */
import type { ReactNode } from "react";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export function SettingCard({ title, description, icon, children, actions }: { title: string; description?: string; icon?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <Card>
      <CardHeader title={title} description={description} icon={icon} actions={actions} />
      {children}
    </Card>
  );
}

export function SaveBar({ dirty, saving, onSave, onReset, note }: { dirty: boolean; saving: boolean; onSave: () => void; onReset: () => void; note?: string }) {
  if (!dirty) return null;
  return (
    <div className="sticky bottom-4 z-20 mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary-200 bg-surface px-5 py-3 shadow-pop dark:border-primary-800">
      <p className="text-sm font-semibold">{note ?? "Ada perubahan yang belum disimpan."}</p>
      <div className="flex gap-2">
        <Button variant="ghost" onClick={onReset} disabled={saving}>
          Batalkan
        </Button>
        <Button onClick={onSave} loading={saving}>
          Simpan perubahan
        </Button>
      </div>
    </div>
  );
}
