/** Indikator kekuatan password (4 batang). */
import { cn } from "@/lib/cn";
import { passwordStrength, STRENGTH_LABEL } from "./password-rules";

export function PasswordMeter({ value }: { value: string }) {
  if (!value) return null;
  const s = passwordStrength(value);
  const color = s <= 1 ? "bg-danger" : s === 2 ? "bg-warning" : "bg-success";
  return (
    <div className="mt-1.5 flex items-center gap-2">
      <div className="flex flex-1 gap-1">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={cn("h-1.5 flex-1 rounded-full", i < s ? color : "bg-surface-3")} />
        ))}
      </div>
      <span className="w-24 text-right text-[11px] text-muted">{STRENGTH_LABEL[s]}</span>
    </div>
  );
}
