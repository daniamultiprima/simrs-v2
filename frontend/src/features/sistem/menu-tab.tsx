"use client";

/**
 * EDITOR MENU — atur menu sidebar untuk seluruh pengguna.
 *
 *  - Menu bawaan: label, ikon, urutan, & status aktif boleh diubah; tautan & induknya
 *    mengikuti program. "Kembalikan default" membatalkan perubahan.
 *  - Tautan kustom: tambahkan link internal (/...) atau eksternal (https://...),
 *    mis. e-learning, perpustakaan, SOP — seperti menu tautan di SIMRS lama.
 *  - Menu yang tampil untuk tiap pengguna tetap disaring izin & pengaturan perannya.
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, ExternalLink, Eye, EyeOff, Link2, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { cn } from "@/lib/cn";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { MenuIcon } from "@/components/layout/menu-icon";
import { useIzinKatalog } from "@/features/pengguna/api";
import { IconPicker } from "./icon-picker";
import { useMenuMutation, useMenuRows, type MenuRow } from "./api";

function LabelEditor({ row, onSave }: { row: MenuRow; onSave: (label: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(row.label);
  if (!editing) {
    return (
      <button type="button" onClick={() => (setText(row.label), setEditing(true))} className="group flex min-w-0 items-center gap-1.5 text-left font-semibold hover:text-primary-700 dark:hover:text-primary-300">
        <span className="truncate">{row.label}</span>
        <Pencil className="size-3 shrink-0 opacity-0 group-hover:opacity-60" />
      </button>
    );
  }
  const commit = () => {
    setEditing(false);
    if (text.trim() && text.trim() !== row.label) onSave(text.trim());
  };
  return (
    <Input
      autoFocus
      value={text}
      maxLength={100}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") setEditing(false);
      }}
      className="h-8"
    />
  );
}

function MenuItemRow({ row, isFirst, isLast, onMove }: { row: MenuRow; isFirst: boolean; isLast: boolean; onMove: (dir: -1 | 1) => void }) {
  const confirm = useConfirm();
  const patch = useMenuMutation((data: Partial<Pick<MenuRow, "label" | "ikon" | "aktif">>) => api.patch(`/sistem/menu/${row.kode}`, data));
  const reset = useMenuMutation(() => api.post(`/sistem/menu/${row.kode}/reset`));
  const del = useMenuMutation(() => api.delete(`/sistem/menu/${row.kode}`));
  const run = async (p: Promise<unknown>, ok: string) => {
    try {
      await p;
      toast.success(ok);
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className={cn("flex items-center gap-3 rounded-xl px-3 py-2 hover:bg-surface-2", !row.aktif && "opacity-55")}>
      <IconPicker value={row.ikon} onChange={(ikon) => run(patch.mutateAsync({ ikon }), "Ikon diperbarui")} />
      <div className="min-w-0 flex-1">
        <LabelEditor row={row} onSave={(label) => run(patch.mutateAsync({ label }), "Label diperbarui")} />
        <p className="flex items-center gap-1 truncate text-xs text-subtle">
          {row.eksternal ? <ExternalLink className="size-3" /> : <Link2 className="size-3" />}
          {row.href}
        </p>
      </div>
      <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
        {!row.is_sistem && <Badge tone="accent">Kustom</Badge>}
        {row.is_sistem && row.is_diubah ? <Badge tone="info">Diubah</Badge> : null}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <Button size="icon-sm" variant="ghost" disabled={isFirst} onClick={() => onMove(-1)} aria-label="Naikkan">
          <ArrowUp />
        </Button>
        <Button size="icon-sm" variant="ghost" disabled={isLast} onClick={() => onMove(1)} aria-label="Turunkan">
          <ArrowDown />
        </Button>
        <Button size="icon-sm" variant="ghost" onClick={() => run(patch.mutateAsync({ aktif: row.aktif ? 0 : 1 }), row.aktif ? "Menu disembunyikan" : "Menu ditampilkan")} aria-label={row.aktif ? "Sembunyikan" : "Tampilkan"} title={row.aktif ? "Sembunyikan untuk semua pengguna" : "Tampilkan"}>
          {row.aktif ? <Eye /> : <EyeOff />}
        </Button>
        {row.is_sistem ? (
          row.is_diubah ? (
            <Button size="icon-sm" variant="ghost" onClick={() => run(reset.mutateAsync(undefined), "Menu dikembalikan ke default")} aria-label="Kembalikan default" title="Kembalikan default">
              <RotateCcw />
            </Button>
          ) : null
        ) : (
          <Button
            size="icon-sm"
            variant="danger-ghost"
            onClick={async () => {
              if (await confirm({ title: `Hapus tautan "${row.label}"?`, tone: "danger", confirmText: "Hapus" })) await run(del.mutateAsync(undefined), "Tautan dihapus");
            }}
            aria-label="Hapus"
          >
            <Trash2 />
          </Button>
        )}
      </div>
    </div>
  );
}

function TambahTautan({ open, onOpenChange, groups }: { open: boolean; onOpenChange: (o: boolean) => void; groups: MenuRow[] }) {
  const { data: katalog } = useIzinKatalog();
  const [f, setF] = useState({ kode: "", label: "", href: "", ikon: "link", induk_kode: "", eksternal: true, izin: "" });
  const [err, setErr] = useState<Record<string, string>>({});
  const add = useMenuMutation((d: Record<string, unknown>) => api.post("/sistem/menu", d));
  const set = (k: keyof typeof f, v: string | boolean) => setF((x) => ({ ...x, [k]: v }));

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!/^[a-z0-9.-]{2,60}$/.test(f.kode)) e.kode = "Huruf kecil, angka, titik, strip (2–60)";
    if (!f.label.trim()) e.label = "Wajib diisi";
    // "//host" & "/\host" dibaca browser sebagai situs LAIN — bukan halaman aplikasi.
    if (!/^(\/(?![/\\])[^\s]*|https?:\/\/[^\s]+)$/.test(f.href)) e.href = 'Diawali "/" (halaman aplikasi) atau https://';
    setErr(e);
    if (Object.keys(e).length) return;
    try {
      await add.mutateAsync({ kode: f.kode, label: f.label.trim(), href: f.href, ikon: f.ikon || null, induk_kode: f.induk_kode || null, eksternal: f.eksternal, izin: f.izin ? [f.izin] : null });
      toast.success("Tautan ditambahkan");
      onOpenChange(false);
      setF({ kode: "", label: "", href: "", ikon: "link", induk_kode: "", eksternal: true, izin: "" });
    } catch (ex) {
      toastGagal(ex, { setFields: setErr });
    }
  };

  return (
    <Modal
      onSubmit={submit}
      open={open}
      onOpenChange={onOpenChange}
      title="Tambah tautan menu"
      description="Mis. e-learning, perpustakaan, SOP, aplikasi Kemenkes/BPJS."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button type="submit" loading={add.isPending}>
            Tambah
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid>
          <Field label="Label" required error={err.label}>
            <div className="flex gap-2">
              <IconPicker value={f.ikon} onChange={(v) => set("ikon", v)} />
              <Input value={f.label} onChange={(e) => set("label", e.target.value)} maxLength={100} />
            </div>
          </Field>
          <Field label="Kode unik" required error={err.kode} hint="mis. perpustakaan">
            <Input value={f.kode} onChange={(e) => set("kode", e.target.value.toLowerCase().replace(/[^a-z0-9.-]/g, ""))} />
          </Field>
          <Field label="Tautan" required error={err.href} className="sm:col-span-2">
            <Input value={f.href} onChange={(e) => set("href", e.target.value.trim())} placeholder="https://... atau /laporan" className="font-mono text-[13px]" />
          </Field>
          <Field label="Grup">
            <Select value={f.induk_kode} onChange={(e) => set("induk_kode", e.target.value)} placeholder="Lainnya (tanpa grup)" options={groups.map((g) => ({ value: g.kode, label: g.label }))} />
          </Field>
          <Field label="Hanya untuk yang punya izin" hint="Kosong = semua pengguna login">
            <Select value={f.izin} onChange={(e) => set("izin", e.target.value)} placeholder="— Semua pengguna —">
              {katalog?.map((m) => (
                <optgroup key={m.modul} label={m.label}>
                  {m.aksi.map((a) => (
                    <option key={a.kode} value={a.kode}>
                      {a.kode}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </Field>
        </FormGrid>
        <Switch checked={f.eksternal} onChange={(v) => set("eksternal", v)} label="Buka di tab baru" />
      </div>
    </Modal>
  );
}

export function MenuTab() {
  const confirm = useConfirm();
  const { data, isLoading, error, refetch } = useMenuRows();
  const [addOpen, setAddOpen] = useState(false);
  const move = useMenuMutation(({ kode, urutan }: { kode: string; urutan: number }) => api.patch(`/sistem/menu/${kode}`, { urutan }));
  const patchGroup = useMenuMutation(({ kode, data }: { kode: string; data: Record<string, unknown> }) => api.patch(`/sistem/menu/${kode}`, data));

  const tree = useMemo(() => {
    const rows = data ?? [];
    const groups = rows.filter((r) => !r.href && !r.induk_kode).sort((a, b) => a.urutan - b.urutan);
    const byParent = (k: string | null) => rows.filter((r) => r.href && r.induk_kode === k).sort((a, b) => a.urutan - b.urutan || a.label.localeCompare(b.label));
    const tree = groups.map((g) => ({ group: g, items: byParent(g.kode) }));
    const loose = byParent(null);
    return { groups, tree, loose };
  }, [data]);

  if (isLoading) return <Spinner />;
  if (error) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;

  /** Tukar urutan dua item bertetangga (urutan dinormalkan kelipatan 10). */
  const reorder = async (items: MenuRow[], index: number, dir: -1 | 1) => {
    const list = [...items];
    const j = index + dir;
    [list[index], list[j]] = [list[j], list[index]];
    try {
      await Promise.all(list.map((r, i) => ((i + 1) * 10 !== r.urutan ? move.mutateAsync({ kode: r.kode, urutan: (i + 1) * 10 }) : null)));
    } catch (e) {
      toastGagal(e);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* basis min. 18rem: di HP tombol turun ke baris bawah (bukan memeras teks petunjuk). */}
        <Alert tone="info" className="min-w-0 flex-1 basis-72">
          Klik label untuk mengganti nama, klik ikon untuk menggantinya. Menu yang disembunyikan tidak tampil untuk siapa pun. Untuk mengatur menu per peran / per pengguna, buka{" "}
          <a href="/pengguna?tab=peran" className="font-semibold underline">
            Pengguna & Akses
          </a>
          .
        </Alert>
        <Button icon={<Plus />} onClick={() => setAddOpen(true)}>
          Tautan kustom
        </Button>
      </div>

      {tree.tree.map(({ group, items }) => (
        <Card key={group.kode} padded={false}>
          <div className={cn("flex items-center gap-3 border-b border-border px-4 py-3", !group.aktif && "opacity-55")}>
            <div className="min-w-0 flex-1">
              <LabelEditor row={group} onSave={(label) => patchGroup.mutateAsync({ kode: group.kode, data: { label } }).then(() => toast.success("Grup diperbarui"), (e) => toastGagal(e))} />
              <p className="text-xs text-subtle">{items.length} menu</p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              icon={group.aktif ? <Eye /> : <EyeOff />}
              onClick={async () => {
                if (group.aktif && !(await confirm({ title: `Sembunyikan grup "${group.label}"?`, description: `Seluruh ${items.length} menu di dalamnya ikut hilang dari sidebar & pencarian semua pengguna.`, confirmText: "Sembunyikan" }))) return;
                patchGroup.mutateAsync({ kode: group.kode, data: { aktif: group.aktif ? 0 : 1 } }).then(
                  () => toast.success(group.aktif ? "Grup disembunyikan" : "Grup ditampilkan"),
                  (e) => toastGagal(e),
                );
              }}
            >
              {group.aktif ? "Tampil" : "Disembunyikan"}
            </Button>
          </div>
          <div className="p-2">
            {items.length === 0 && <p className="px-3 py-2 text-sm text-subtle">Belum ada menu.</p>}
            {items.map((row, i) => (
              <MenuItemRow key={row.kode} row={row} isFirst={i === 0} isLast={i === items.length - 1} onMove={(dir) => reorder(items, i, dir)} />
            ))}
          </div>
        </Card>
      ))}

      {tree.loose.length > 0 && (
        <Card padded={false}>
          <div className="border-b border-border px-4 py-3 font-semibold">Lainnya (tanpa grup)</div>
          <div className="p-2">
            {tree.loose.map((row, i) => (
              <MenuItemRow key={row.kode} row={row} isFirst={i === 0} isLast={i === tree.loose.length - 1} onMove={(dir) => reorder(tree.loose, i, dir)} />
            ))}
          </div>
        </Card>
      )}

      <TambahTautan open={addOpen} onOpenChange={setAddOpen} groups={tree.groups} />
      <p className="flex items-center gap-1.5 text-xs text-subtle">
        <MenuIcon name="info" className="size-3.5" /> Perubahan berlaku untuk semua pengguna saat mereka memuat ulang menu (otomatis ±30 detik).
      </p>
    </div>
  );
}
