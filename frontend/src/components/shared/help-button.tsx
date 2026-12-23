"use client";

/**
 * Tombol "?" bantuan kontekstual. Membuka panel samping berisi langkah kerja,
 * aturan yang ditegakkan sistem, tips, dan dasar regulasi untuk layar ini.
 *
 *   <PageHeader title="eMAR" actions={<HelpButton topic="emar" />} />
 *
 * Isi panduan ada di src/config/help-content.ts.
 */
import { useState } from "react";
import { BookOpen, CircleHelp, Lightbulb, ShieldAlert } from "lucide-react";
import { HELP, type HelpKey } from "@/config/help-content";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/modal";

export function HelpButton({ topic, label = "Bantuan" }: { topic: HelpKey; label?: string }) {
  const [open, setOpen] = useState(false);
  const h = HELP[topic];
  return (
    <>
      <Button variant="ghost" size="sm" icon={<CircleHelp />} onClick={() => setOpen(true)} aria-label={`Bantuan: ${h.judul}`}>
        {label}
      </Button>
      <Drawer open={open} onOpenChange={setOpen} title={h.judul} description={h.ringkas} width="max-w-lg">
        <div className="space-y-6 text-sm leading-relaxed">
          <section>
            <h3 className="mb-2 flex items-center gap-2 font-bold"><BookOpen className="size-4 text-primary-600" /> Langkah kerja</h3>
            <ol className="space-y-2">
              {h.langkah.map((s, i) => (
                <li key={i} className="flex gap-3">
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-bold text-primary-700">{i + 1}</span>
                  <span className="pt-0.5">{s}</span>
                </li>
              ))}
            </ol>
          </section>
          {"aturan" in h && h.aturan && (
            <section className="rounded-xl border border-warning/25 bg-warning-soft p-4">
              <h3 className="mb-2 flex items-center gap-2 font-bold text-warning"><ShieldAlert className="size-4" /> Aturan yang ditegakkan sistem</h3>
              <ul className="list-disc space-y-1.5 pl-5 text-fg">{h.aturan.map((s, i) => <li key={i}>{s}</li>)}</ul>
            </section>
          )}
          {"tips" in h && h.tips && (
            <section>
              <h3 className="mb-2 flex items-center gap-2 font-bold"><Lightbulb className="size-4 text-accent-500" /> Tips</h3>
              <ul className="list-disc space-y-1.5 pl-5 text-muted">{h.tips.map((s, i) => <li key={i}>{s}</li>)}</ul>
            </section>
          )}
          {"rujukan" in h && h.rujukan && (
            <p className="border-t border-border pt-4 text-xs text-subtle">Rujukan: {h.rujukan.join(" · ")}</p>
          )}
        </div>
      </Drawer>
    </>
  );
}
