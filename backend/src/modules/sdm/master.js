/**
 * MASTER SDM — dibuat dari pabrik CRUD generik (core/crud.js).
 *   /sdm/master/jabatan · /grade · /shift · /hari-libur · /jenis-cuti
 */
import { Router } from 'express';
import { z } from 'zod';
import { createCrudRouter, zx } from '../../core/crud.js';
import { ValidationError } from '../../core/errors.js';

const jam = z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Format jam HH:mm (00:00–23:59)').nullable().optional());

export const SDM_MASTER = {
  jabatan: {
    table: 'sdm_jabatan',
    label: 'Jabatan',
    softDelete: false,
    permission: 'sdm.kelola',
    schema: z.object({ kode: zx.str(20), nama: zx.str(120), jenis: z.enum(['STRUKTURAL', 'FUNGSIONAL', 'PELAKSANA']).default('PELAKSANA'), aktif: zx.bool().default(true) }),
    searchable: ['t.kode', 't.nama'],
    defaultSort: 't.nama ASC',
    filters: { jenis: 't.jenis', aktif: 't.aktif' },
  },
  grade: {
    table: 'sdm_grade',
    label: 'Grade',
    softDelete: false,
    permission: 'sdm.kelola',
    // KEAMANAN: rentang gaji pokok per grade bukan untuk semua pegawai.
    lihat: ['sdm.lihat', 'gaji.lihat', 'gaji.proses'],
    schema: z
      .object({ kode: zx.str(20), nama: zx.str(120), gaji_pokok_min: zx.money().default(0), gaji_pokok_max: zx.money().default(0), aktif: zx.bool().default(true) }),
    searchable: ['t.kode', 't.nama'],
    defaultSort: 't.kode ASC',
    filters: { aktif: 't.aktif' },
  },
  shift: {
    table: 'sdm_shift',
    label: 'Shift',
    softDelete: false,
    permission: 'sdm.kelola',
    schema: z.object({
      kode: zx.str(10),
      nama: zx.str(60),
      jam_mulai: jam,
      jam_selesai: jam,
      is_libur: zx.bool().default(false),
      warna: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Warna hex').default('#0E7C86'),
      aktif: zx.bool().default(true),
    }),
    // Shift kerja wajib punya jam; shift libur tidak.
    beforeSave: (d) => {
      if (d.is_libur === false && (!d.jam_mulai || !d.jam_selesai)) throw ValidationError({ jam_mulai: 'Jam mulai & selesai wajib diisi untuk shift kerja' });
      if (d.is_libur) {
        d.jam_mulai = null;
        d.jam_selesai = null;
      }
      return d;
    },
    searchable: ['t.kode', 't.nama'],
    defaultSort: 't.kode ASC',
    filters: { aktif: 't.aktif' },
  },
  'hari-libur': {
    table: 'sdm_hari_libur',
    label: 'Hari libur',
    softDelete: false,
    idColumn: 'tanggal',
    permission: 'sdm.kelola',
    schema: z.object({ tanggal: zx.date(), nama: zx.str(150), jenis: z.enum(['NASIONAL', 'CUTI_BERSAMA', 'INTERNAL']).default('NASIONAL') }),
    columns: "DATE_FORMAT(t.tanggal, '%Y-%m-%d') AS tanggal, t.nama, t.jenis",
    optionLabel: 't.nama',
    searchable: ['t.nama'],
    defaultSort: 't.tanggal ASC',
    filters: { jenis: 't.jenis' },
  },
  'jenis-cuti': {
    table: 'sdm_jenis_cuti',
    label: 'Jenis cuti',
    softDelete: false,
    permission: 'sdm.kelola',
    schema: z.object({
      kode: zx.str(20),
      nama: zx.str(100),
      kuota_tahunan: zx.optNum(z.number().int().min(0).max(366)),
      maks_hari: zx.optNum(z.number().int().min(1).max(366)),
      hitung_kalender: zx.bool().default(false),
      butuh_lampiran: zx.bool().default(false),
      dibayar: zx.bool().default(true),
      aktif: zx.bool().default(true),
    }),
    searchable: ['t.kode', 't.nama'],
    defaultSort: 't.nama ASC',
    filters: { aktif: 't.aktif' },
  },
};

export const masterSdmRouter = Router();
for (const [path, cfg] of Object.entries(SDM_MASTER)) masterSdmRouter.use(`/${path}`, createCrudRouter(cfg));
