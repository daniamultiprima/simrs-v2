"use client";

/**
 * Implementasi editor Tiptap (MIT). Jangan diimpor langsung — pakai
 * <RichTextEditor> dari ./rich-text agar pustaka ini dimuat hanya bila perlu.
 */
import { useEffect, useRef } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";
import { TableKit } from "@tiptap/extension-table";
import { Placeholder } from "@tiptap/extensions";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  Strikethrough,
  Table as TableIcon,
  Underline as UnderlineIcon,
  Undo2,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { sanitizeHtml } from "./sanitize-html";

function Btn({ on, active, label, disabled, children }: { on: () => void; active?: boolean; label: string; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()} // jangan hilangkan seleksi teks
      onClick={on}
      disabled={disabled}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={cn("grid size-8 place-items-center rounded-md text-muted hover:bg-surface-3 hover:text-fg disabled:opacity-40 [&_svg]:size-4", active && "bg-primary-soft text-primary-700 dark:text-primary-300")}
    >
      {children}
    </button>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const setLink = () => {
    const prev = editor.getAttributes("link").href as string | undefined;
    const url = window.prompt("Alamat tautan (https://…)", prev ?? "https://");
    if (url === null) return;
    if (!url || url === "https://") return void editor.chain().focus().extendMarkRange("link").unsetLink().run();
    if (!/^(https?:|mailto:)/i.test(url)) return window.alert("Tautan harus diawali https:// atau mailto:");
    editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
  };
  const sep = <span className="mx-0.5 h-5 w-px bg-border" />;
  return (
    <div className="flex flex-wrap items-center gap-0.5 border-b border-border bg-surface-2/60 px-1.5 py-1" role="toolbar" aria-label="Format teks">
      <Btn label="Tebal (Ctrl+B)" active={editor.isActive("bold")} on={() => editor.chain().focus().toggleBold().run()}>
        <Bold />
      </Btn>
      <Btn label="Miring (Ctrl+I)" active={editor.isActive("italic")} on={() => editor.chain().focus().toggleItalic().run()}>
        <Italic />
      </Btn>
      <Btn label="Garis bawah (Ctrl+U)" active={editor.isActive("underline")} on={() => editor.chain().focus().toggleUnderline().run()}>
        <UnderlineIcon />
      </Btn>
      <Btn label="Coret" active={editor.isActive("strike")} on={() => editor.chain().focus().toggleStrike().run()}>
        <Strikethrough />
      </Btn>
      {sep}
      <Btn label="Judul" active={editor.isActive("heading", { level: 2 })} on={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>
        <Heading2 />
      </Btn>
      <Btn label="Subjudul" active={editor.isActive("heading", { level: 3 })} on={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}>
        <Heading3 />
      </Btn>
      <Btn label="Daftar butir" active={editor.isActive("bulletList")} on={() => editor.chain().focus().toggleBulletList().run()}>
        <List />
      </Btn>
      <Btn label="Daftar bernomor" active={editor.isActive("orderedList")} on={() => editor.chain().focus().toggleOrderedList().run()}>
        <ListOrdered />
      </Btn>
      <Btn label="Kutipan" active={editor.isActive("blockquote")} on={() => editor.chain().focus().toggleBlockquote().run()}>
        <Quote />
      </Btn>
      <Btn label="Garis pemisah" on={() => editor.chain().focus().setHorizontalRule().run()}>
        <Minus />
      </Btn>
      {sep}
      {(["left", "center", "right", "justify"] as const).map((a) => (
        <Btn key={a} label={`Rata ${a === "left" ? "kiri" : a === "center" ? "tengah" : a === "right" ? "kanan" : "kiri-kanan"}`} active={editor.isActive({ textAlign: a })} on={() => editor.chain().focus().setTextAlign(a).run()}>
          {a === "left" ? <AlignLeft /> : a === "center" ? <AlignCenter /> : a === "right" ? <AlignRight /> : <AlignJustify />}
        </Btn>
      ))}
      {sep}
      <Btn label="Tautan" active={editor.isActive("link")} on={setLink}>
        <Link2 />
      </Btn>
      <Btn label="Sisipkan tabel 3×3" on={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>
        <TableIcon />
      </Btn>
      {editor.isActive("table") && (
        <>
          <button type="button" className="rounded px-1.5 text-xs text-muted hover:bg-surface-3" onClick={() => editor.chain().focus().addRowAfter().run()}>
            +Baris
          </button>
          <button type="button" className="rounded px-1.5 text-xs text-muted hover:bg-surface-3" onClick={() => editor.chain().focus().addColumnAfter().run()}>
            +Kolom
          </button>
          <button type="button" className="rounded px-1.5 text-xs text-danger hover:bg-danger-soft" onClick={() => editor.chain().focus().deleteTable().run()}>
            Hapus tabel
          </button>
        </>
      )}
      <div className="ml-auto flex">
        <Btn label="Urungkan (Ctrl+Z)" disabled={!editor.can().undo()} on={() => editor.chain().focus().undo().run()}>
          <Undo2 />
        </Btn>
        <Btn label="Ulangi (Ctrl+Y)" disabled={!editor.can().redo()} on={() => editor.chain().focus().redo().run()}>
          <Redo2 />
        </Btn>
      </div>
    </div>
  );
}

export default function RichTextEditorImpl({ value, onChange, placeholder, readOnly }: { value: string; onChange: (html: string) => void; placeholder?: string; readOnly?: boolean }) {
  // Nilai terakhir yang KITA kirim ke parent — agar tidak setContent ulang
  // (yang membuat kursor melompat) ketika parent hanya memantulkan nilai itu.
  const lastEmitted = useRef<string>(value);
  const editor = useEditor({
    immediatelyRender: false, // wajib untuk Next.js (hindari hydration mismatch)
    editable: !readOnly,
    extensions: [
      StarterKit.configure({ heading: { levels: [2, 3, 4] }, link: { openOnClick: false, autolink: true, protocols: ["http", "https", "mailto"] } }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      TableKit.configure({ table: { resizable: false } }),
      Placeholder.configure({ placeholder: placeholder ?? "Tulis di sini…" }),
    ],
    content: sanitizeHtml(value),
    onUpdate: ({ editor: e }) => {
      const html = e.isEmpty ? "" : sanitizeHtml(e.getHTML());
      lastEmitted.current = html;
      onChange(html);
    },
    editorProps: {
      attributes: {
        class: "rt-content min-h-40 px-4 py-3 outline-none",
        "aria-label": placeholder ?? "Editor teks",
      },
    },
  });

  // Sinkron bila value diubah dari luar (mis. template expertise dipilih).
  useEffect(() => {
    if (!editor || value === lastEmitted.current) return;
    lastEmitted.current = value;
    editor.commands.setContent(sanitizeHtml(value), { emitUpdate: false });
  }, [value, editor]);

  useEffect(() => {
    editor?.setEditable(!readOnly);
  }, [readOnly, editor]);

  return (
    <div className={cn("overflow-hidden rounded-xl border border-border-strong bg-surface", !readOnly && "focus-within:border-primary-500 focus-within:ring-4 focus-within:ring-primary-600/15")}>
      {editor && !readOnly && <Toolbar editor={editor} />}
      <EditorContent editor={editor} />
    </div>
  );
}
