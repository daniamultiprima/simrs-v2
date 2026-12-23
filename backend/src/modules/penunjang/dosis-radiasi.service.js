/**
 * LAYANAN DOSIS RADIASI PASIEN (N1-12, Perba BAPETEN 4/2020) — simpan rekaman dosis per item pemeriksaan
 * radiologi (manual / DICOM RDSR / HL7 ORU), pembanding DRL, kumulatif pasien, rekap DRL & ekspor Si-INTAN.
 * Aturan murni: dosis-radiasi.rules.js. Rute: dosis-radiasi.routes.js.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { BadRequest, NotFound, ValidationError } from '../../core/errors.js';
import { formatDateTime } from '../../utils/date.js';
import { BESARAN, KOLOM_NILAI, bandingkanDrl, ringkasKejadian } from './dosis-radiasi.rules.js';

/** Item pemeriksaan radiologi + konteks (order, layanan, pasien). */
export async function itemRadiologi(itemId, conn) {
  const it = await queryOne(
    `SELECT oi.id AS order_item_id, oi.order_id, oi.layanan_id, oi.acsn, oi.status AS item_status, o.status AS order_status, o.jenis, o.no_order,
            o.kunjungan_id, k.pasien_id, o.waktu_order, o.waktu_sampel, o.waktu_selesai, l.nama AS layanan_nama, l.dicom_modalitas,
            p.tanggal_lahir, p.jenis_kelamin
       FROM order_penunjang_item oi JOIN order_penunjang o ON o.id = oi.order_id JOIN layanan l ON l.id = oi.layanan_id
       JOIN kunjungan k ON k.id = o.kunjungan_id JOIN pasien p ON p.id = k.pasien_id
      WHERE oi.id = ?`,
    [itemId],
    conn,
  );
  if (!it || it.jenis !== 'RADIOLOGI') throw NotFound('Item pemeriksaan radiologi');
  if (it.item_status === 'BATAL' || it.order_status === 'BATAL') throw BadRequest('Pemeriksaan sudah dibatalkan');
  return it;
}

/** Kelompok usia saat pemeriksaan: < 18 tahun = ANAK. */
export function kelompokUsia(tanggalLahir, waktu) {
  if (!tanggalLahir) return 'DEWASA';
  const a = new Date(`${String(tanggalLahir).slice(0, 10)}T00:00:00`);
  const b = new Date(String(waktu).replace(' ', 'T'));
  let u = b.getFullYear() - a.getFullYear();
  if (b.getMonth() < a.getMonth() || (b.getMonth() === a.getMonth() && b.getDate() < a.getDate())) u--;
  return u < 18 ? 'ANAK' : 'DEWASA';
}

export const drlAktif = (conn) => query('SELECT * FROM radiasi_drl WHERE aktif = 1', [], conn);

/**
 * Simpan (upsert) rekaman dosis satu item.
 * @param {{ itemId:number, nilai:Record<string,number|null>, sumber:'MANUAL'|'RDSR'|'HL7'|'MPPS', ganti?:boolean,
 *           modalitas?:string|null, waktu?:string|null, study_uid?:string|null, catatan?:string|null, wajibCatatan?:boolean }} d
 *   ganti=true (input manual): seluruh besaran diganti isi formulir; false (gateway): hanya besaran yang dikirim.
 * @returns {Promise<{ id:number, peringatan:any[] }>}
 */
export async function simpanDosis(d, userId, connLuar) {
  const kerja = async (conn) => {
    const it = await itemRadiologi(d.itemId, conn);
    const lama = await queryOne('SELECT * FROM radiasi_dosis WHERE order_item_id = ? FOR UPDATE', [d.itemId], conn);
    const modalitas = String(d.modalitas || it.dicom_modalitas || lama?.modalitas || '').toUpperCase();
    if (!/^[A-Z]{2,4}$/.test(modalitas)) throw ValidationError({ modalitas: 'Modalitas (kode DICOM, mis. CT/DX/XA) wajib — isi di master layanan atau formulir' });
    const waktu = d.waktu || lama?.waktu_pemeriksaan || it.waktu_selesai || it.waktu_sampel || it.waktu_order || formatDateTime();
    const nilai = {};
    for (const k of KOLOM_NILAI) {
      if (d.ganti) nilai[k] = d.nilai[k] ?? null;
      else nilai[k] = d.nilai[k] !== undefined && d.nilai[k] !== null ? d.nilai[k] : (lama?.[k] ?? null);
    }
    if (!Object.keys(BESARAN).some((b) => nilai[BESARAN[b].kolom] != null) && nilai.kvp == null && nilai.mas == null) {
      throw ValidationError({ _: 'Isi minimal satu besaran dosis (CTDIvol, DLP, DAP, kerma, waktu fluoroskopi, kVp/mAs)' });
    }
    const rekam = { ...nilai, modalitas, layanan_id: it.layanan_id, kelompok_usia: kelompokUsia(it.tanggal_lahir, waktu) };
    const peringatan = bandingkanDrl(rekam, await drlAktif(conn));
    const catatan = d.catatan ?? (d.ganti ? null : (lama?.catatan ?? null));
    if (peringatan.length && d.wajibCatatan && !(catatan && catatan.trim().length >= 5)) {
      throw Object.assign(ValidationError({ catatan: `Melebihi DRL (${peringatan.map((p) => p.label).join(', ')}) — isi justifikasi klinis/teknis (min. 5 karakter)` }), { peringatan });
    }
    const kolom = ['order_id', 'kunjungan_id', 'pasien_id', 'layanan_id', 'modalitas', 'waktu_pemeriksaan', 'kelompok_usia', ...KOLOM_NILAI, 'study_uid', 'sumber', 'melebihi_drl', 'peringatan', 'catatan', 'petugas_id'];
    const isi = {
      order_id: it.order_id, kunjungan_id: it.kunjungan_id, pasien_id: it.pasien_id, layanan_id: it.layanan_id, modalitas, waktu_pemeriksaan: waktu,
      kelompok_usia: rekam.kelompok_usia, ...nilai, study_uid: d.study_uid ?? lama?.study_uid ?? null, sumber: d.sumber,
      melebihi_drl: peringatan.length ? 1 : 0, peringatan: peringatan.length ? JSON.stringify(peringatan) : null, catatan, petugas_id: userId ?? null,
    };
    let id;
    if (lama) {
      await query(`UPDATE radiasi_dosis SET ${kolom.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...kolom.map((c) => isi[c]), lama.id], conn);
      id = lama.id;
    } else {
      const r = await query(`INSERT INTO radiasi_dosis (order_item_id, ${kolom.join(', ')}) VALUES (?, ${kolom.map(() => '?').join(', ')})`, [d.itemId, ...kolom.map((c) => isi[c])], conn);
      id = r.insertId;
    }
    return { id, peringatan, baru: !lama, item: it };
  };
  return connLuar ? kerja(connLuar) : transaction(kerja);
}

/** Cari item radiologi dari ACSN (≤ 16 karakter) atau id item. */
export async function cariItem({ acsn, order_item_id: itemId }) {
  if (itemId) return Number(itemId);
  const r = await queryOne("SELECT oi.id FROM order_penunjang_item oi JOIN order_penunjang o ON o.id = oi.order_id WHERE oi.acsn = ? AND o.jenis = 'RADIOLOGI' ORDER BY oi.id DESC LIMIT 1", [acsn]);
  if (!r) throw NotFound(`Pemeriksaan radiologi dengan ACSN ${acsn}`);
  return Number(r.id);
}

/**
 * Terima dosis dari gateway (RDSR yang sudah diurai / HL7 OBX). Nilai yang tidak dikenali dilaporkan
 * di `diabaikan`, bukan menggagalkan seluruh pesan — kecuali tidak ada satu pun besaran yang dikenali.
 */
export async function terimaKejadian({ itemId, kejadian, sumber, study_uid = null, waktu = null, modalitas = null }, userId, conn) {
  const { nilai, diabaikan } = ringkasKejadian(kejadian);
  if (!Object.keys(nilai).length) throw BadRequest(`Tidak ada besaran dosis yang dikenali${diabaikan.length ? `: ${diabaikan.join('; ')}` : ''}`);
  const hasil = await simpanDosis({ itemId, nilai, sumber, study_uid, waktu, modalitas, ganti: false, wajibCatatan: false }, userId, conn);
  return { ...hasil, nilai, diabaikan };
}

/** Untuk gateway HL7 (hl7.service.js): OBX ber-skema DCM/SIMRS pada ORU radiologi → rekam dosis. */
export async function simpanDosisDariObx(itemId, obx) {
  return terimaKejadian({ itemId, kejadian: obx.map((x) => ({ kode: x.kode, skema: x.sistem || 'DCM', nilai: x.nilai, satuan: x.satuan })), sumber: 'HL7' }, null);
}
