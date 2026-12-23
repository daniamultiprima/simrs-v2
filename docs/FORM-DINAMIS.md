# Formulir Asesmen Dinamis

Di v2, formulir klinis (asesmen awal medis, keperawatan, skrining gizi, rencana
pulang, resume medis, dst.) **tidak ditulis di kode**, melainkan berupa
*template JSON* di tabel `form_template`. Setiap rumah sakit bisa menambah atau
mengubah formulir sendiri dari menu **Pengaturan → Formulir Asesmen**.

Data isian tersimpan di tabel `asesmen` bersama `template_versi`, sehingga
formulir lama tetap terbaca walau template sudah diubah.

## Struktur skema

```jsonc
{
  "sections": [
    {
      "id": "mst",                       // unik dalam template
      "title": "Malnutrition Screening Tool",
      "description": "opsional",
      "columns": 2,                      // 1 | 2 | 3 kolom di layar lebar
      "score": {                         // opsional: skor otomatis
        "label": "Skor MST",
        "ranges": [
          { "min": 0, "max": 1, "label": "Tidak berisiko", "tone": "success" },
          { "min": 2, "max": 5, "label": "Berisiko",       "tone": "danger"  }
        ]
      },
      "fields": [
        {
          "key": "penurunan_bb",         // nama properti di data (unik per template)
          "label": "Penurunan BB 6 bulan terakhir?",
          "type": "radio",
          "required": true,
          "span": 2,                     // lebar kolom (1–3)
          "options": [
            { "value": "tidak", "label": "Tidak", "score": 0 },
            { "value": "ya",    "label": "Ya",    "score": 2 }
          ]
        },
        {
          "key": "detail",
          "label": "Sebutkan",
          "type": "text",
          "showIf": { "field": "penurunan_bb", "equals": "ya" }
        }
      ]
    }
  ]
}
```

### Tipe field

| type | Keterangan |
|---|---|
| `text`, `textarea` | Teks bebas (`placeholder` opsional) |
| `number` | Angka; `min`, `max`, `unit` (mis. "kg") |
| `date`, `time`, `datetime` | Tanggal / jam |
| `select`, `radio` | Satu pilihan dari `options` |
| `checkbox` | Banyak pilihan (disimpan sebagai array) |
| `scale` | Skala angka `min`–`max` (mis. nyeri 0–10) |
| `toggle` | Ya / Tidak (boolean) |
| `info` | Teks keterangan, bukan isian |

`options` boleh berupa daftar teks (`["Ya","Tidak"]`) atau objek
`{ value, label, score? }`.

### Kondisi tampil (`showIf`)

- `{ "field": "x", "equals": "Ya" }` — tampil jika nilai x = "Ya"
- `{ "field": "x", "in": ["A","B"] }` — tampil jika x salah satu (untuk checkbox: jika ada yang dipilih)
- `{ "field": "x", "notEmpty": true }` — tampil jika x terisi

Field yang tersembunyi **tidak divalidasi** dan tidak tampil di cetakan.

### Skor

Jika `section.score` diisi, total skor dihitung otomatis dari `score` opsi yang
dipilih pada bagian itu. Saat disimpan, hasilnya ikut tersimpan sebagai
`_skor_<sectionId>: { total, kategori }` sehingga laporan tidak perlu menghitung ulang.

## Validasi

Validasi dilakukan **dua kali**: di browser (`validateDynamicForm`) untuk umpan
balik cepat, dan di server (`asesmen.validator.js`) sebagai jaminan — data yang
tidak sesuai template ditolak dengan status 422.
