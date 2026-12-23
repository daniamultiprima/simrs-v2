/**
 * KLAIM BPJS KESEHATAN VIA SATUSEHAT (N2-16b) — Coverage, eligibilitas, Account, ChargeItem, Invoice,
 * pemantauan ClaimResponse. BACA-SAJA terhadap modul billing (tagihan & tagihan_item tidak diubah).
 *
 * Alur per kunjungan BPJS (satusehat_klaim):
 *   1. Coverage: GET Coverage (dikirim BPJS-K) → coverage_id
 *   2. Account (PBILLACCT) → PATCH Encounter.account (diverifikasi ulang setelah PUT fase INTI)
 *   3. ChargeItem per item tagihan ber-kode KPTL (layanan.kptl_kode) / KFA (barang.kfa_kode);
 *      item berubah (qty/harga) → PUT; item dihapus → PUT status entered-in-error
 *   4. Invoice saat pasien pulang & tagihan difinalkan (FINAL/LUNAS); total berubah → PUT Invoice
 *   Eligibilitas (CoverageEligibilityRequest) dikirim MANUAL oleh petugas & hanya bila kunjungan belum
 *   punya SEP VClaim (mencegah SEP ganda). No. SEP balikan dicatat ke kunjungan lewat kunjungan.ubah
 *   (riwayat perubahan jaminan tetap tercatat).
 */
import { query, queryOne } from '../../db/pool.js';
import { AppError, BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { fhirRequest } from '../satusehat/satusehat.client.js';
import { ubah as ubahKunjungan } from '../kunjungan/kunjungan.service.js';
import {
  bacaEligibilitas, buildAccount, buildChargeItem, buildEligibilityRequest, buildInvoice, pathCariCoverage, pilihCoverage, ringkasClaimResponse,
} from '../satusehat/builders/klaim-bpjs.js';
import { faseAktif, requireFase } from './konfigurasi.js';
import {
  MAKS_PERCOBAAN, backoffMenit, bolehUlang, encounterKunjungan, idAman, idBalikan, parseJson, pastikanElemenEncounter, perluCekEncounter, potong, sqlAfter, sqlNow,
} from './bersama.js';

async function muatKunjungan(kid) {
  const k = await queryOne(
    `SELECT k.id, k.no_registrasi, k.jenis, k.status, k.no_kartu, k.no_sep, k.no_rujukan, k.perujuk, k.waktu_daftar, k.waktu_selesai, k.unit_id,
            pj.jenis AS penjamin_jenis, pj.nama AS penjamin_nama, p.id AS pasien_id, p.ihs_number AS pasien_ihs, p.nama AS pasien_nama, p.no_rm,
            u.nama AS unit_nama, t.id AS tagihan_id, t.no_tagihan, t.status AS tagihan_status, t.total AS tagihan_total, t.difinalkan_at,
            ${NAMA_NAKES_SQL('n')} AS dokter_nama, n.ihs_id AS dokter_ihs
       FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN penjamin pj ON pj.id = k.penjamin_id JOIN unit u ON u.id = k.unit_id
       LEFT JOIN tagihan t ON t.kunjungan_id = k.id LEFT JOIN nakes n ON n.id = k.dokter_id
      WHERE k.id = ?`,
    [kid],
  );
  if (!k) throw NotFound('Kunjungan');
  return k;
}

async function barisKlaim(kid) {
  await query('INSERT IGNORE INTO satusehat_klaim (kunjungan_id) VALUES (?)', [kid]);
  return queryOne('SELECT * FROM satusehat_klaim WHERE kunjungan_id = ?', [kid]);
}
async function simpan(kid, patch) {
  const cols = Object.keys(patch);
  if (!cols.length) return;
  await query(`UPDATE satusehat_klaim SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE kunjungan_id = ?`, [
    ...cols.map((c) => (patch[c] !== null && typeof patch[c] === 'object' ? JSON.stringify(patch[c]) : patch[c])),
    kid,
  ]);
}

/**
 * Item tagihan + kode SATUSEHAT (baca-saja dari billing). Item yang sudah dihapus tetap diambil bila
 * ChargeItem-nya pernah terkirim (agar dapat dibatalkan).
 */
export async function itemTagihan(kid) {
  const rows = await query(
    `SELECT ti.id, ti.sumber, ti.ref_tipe, ti.deskripsi, ti.qty, ti.harga, ti.waktu, ti.deleted_at,
            COALESCE(l1.kptl_kode, l2.kptl_kode) AS kptl, COALESCE(l1.nama, l2.nama) AS layanan_nama,
            b.kfa_kode AS kfa, b.nama AS barang_nama, n.ihs_id AS pelaksana_ihs, ${NAMA_NAKES_SQL('n')} AS pelaksana_nama,
            ci.chargeitem_id, ci.qty AS ci_qty, ci.harga AS ci_harga, ci.dibatalkan_at, ci.kode_sistem AS ci_sistem, ci.kode AS ci_kode
       FROM tagihan t
       JOIN tagihan_item ti ON ti.tagihan_id = t.id
       LEFT JOIN tindakan td ON ti.ref_tipe = 'tindakan' AND td.id = ti.ref_id
       LEFT JOIN layanan l1 ON l1.id = td.layanan_id
       LEFT JOIN layanan l2 ON l2.id = ti.layanan_id
       LEFT JOIN resep_item ri ON ti.ref_tipe = 'resep_item' AND ri.id = ti.ref_id
       LEFT JOIN bmhp_pemakaian bp ON ti.ref_tipe = 'bmhp' AND bp.id = ti.ref_id
       LEFT JOIN barang b ON b.id = COALESCE(ri.barang_id, bp.barang_id)
       LEFT JOIN nakes n ON n.id = td.pelaksana_id
       LEFT JOIN satusehat_chargeitem ci ON ci.tagihan_item_id = ti.id
      WHERE t.kunjungan_id = ? AND (ti.deleted_at IS NULL OR ci.chargeitem_id IS NOT NULL)
      ORDER BY ti.waktu, ti.id`,
    [kid],
  );
  return rows.map((r) => {
    const kode = r.kfa ? { kodeSistem: 'KFA', kode: r.kfa, display: r.barang_nama } : r.kptl ? { kodeSistem: 'KPTL', kode: r.kptl, display: r.layanan_nama ?? r.deskripsi } : null;
    return { ...r, qty: Number(r.qty), harga: Number(r.harga), kodeSatusehat: kode };
  });
}

/** Ringkasan klaim per kunjungan (untuk UI). */
export async function detail(kid) {
  const [k, row, items] = await Promise.all([muatKunjungan(kid), queryOne('SELECT * FROM satusehat_klaim WHERE kunjungan_id = ?', [kid]), itemTagihan(kid)]);
  return {
    kunjungan: k,
    encounter_id: await encounterKunjungan(kid),
    klaim: row ? { ...row, prasyarat: parseJson(row.prasyarat), catatan: parseJson(row.catatan), claim_response: parseJson(row.claim_response) } : null,
    items: items.map((i) => ({
      id: i.id,
      sumber: i.sumber,
      deskripsi: i.deskripsi,
      qty: i.qty,
      harga: i.harga,
      dihapus: Boolean(i.deleted_at),
      kode: i.kodeSatusehat,
      chargeitem_id: i.chargeitem_id,
      dibatalkan: Boolean(i.dibatalkan_at),
      perlu_update: Boolean(i.chargeitem_id && !i.deleted_at && (Number(i.ci_qty) !== i.qty || Number(i.ci_harga) !== i.harga)),
    })),
  };
}

/** Cari Coverage peserta (Bab C.2). */
export async function cariCoverage(kid, penggunaId, fase = null) {
  const f = fase ?? (await requireFase('klaim'));
  const k = await muatKunjungan(kid);
  if (k.penjamin_jenis !== 'BPJS') throw BadRequest('Kunjungan bukan penjamin BPJS Kesehatan');
  if (!f.k.org_bpjs) throw BadRequest('Organization ID BPJS-K di SATUSEHAT belum diisi (Konsol Sistem → Integrasi → SATUSEHAT Lanjutan)');
  if (!k.pasien_ihs) throw BadRequest('Pasien belum memiliki IHS Number');
  await barisKlaim(kid);
  const res = await fhirRequest('GET', pathCariCoverage({ pasienIhs: k.pasien_ihs, orgBpjs: f.k.org_bpjs, noKartu: k.no_kartu }), undefined, { cfg: f.ss, penggunaId });
  const cov = pilihCoverage(res, k.no_kartu);
  if (cov) await simpan(kid, { coverage_id: idAman(cov.id, 'ID Coverage') });
  return cov;
}

/** Kirim eligibilitas peserta (CoverageEligibilityRequest + QR Q0006) — MANUAL. */
export async function kirimEligibilitas(kid, input, user) {
  const f = await requireFase('klaim');
  const k = await muatKunjungan(kid);
  if (k.penjamin_jenis !== 'BPJS') throw BadRequest('Kunjungan bukan penjamin BPJS Kesehatan');
  if (k.no_sep) throw Conflict(`Kunjungan sudah memiliki SEP ${k.no_sep} (VClaim) — eligibilitas via SATUSEHAT akan menerbitkan SEP ganda`);
  const row = await barisKlaim(kid);
  if (row.eligibility_id) throw Conflict('Eligibilitas sudah dikirim untuk kunjungan ini — gunakan "Cek respons eligibilitas"');
  const coverageId = row.coverage_id ?? (await cariCoverage(kid, user.id, f))?.id ?? null;
  const [loc, petugas, dpjpSkdp] = await Promise.all([
    queryOne('SELECT location_id FROM satusehat_location WHERE unit_id = ?', [k.unit_id]),
    user.nakesId ? queryOne(`SELECT ihs_id AS ihs, ${NAMA_NAKES_SQL('n')} AS nama FROM nakes n WHERE n.id = ?`, [user.nakesId]) : null,
    input.skdp?.dpjp_id ? queryOne(`SELECT ihs_id AS ihs, ${NAMA_NAKES_SQL('n')} AS nama FROM nakes n WHERE n.id = ?`, [input.skdp.dpjp_id]) : null,
  ]);
  const icd = await queryOne('SELECT kode, nama FROM icd10 WHERE kode = ?', [input.diagnosa_awal]);
  if (!icd) throw BadRequest('Kode ICD-10 diagnosa awal tidak dikenal');
  const { resource, errors } = buildEligibilityRequest({
    orgId: f.orgId,
    orgBpjs: f.k.org_bpjs,
    pasien: { ihs: k.pasien_ihs, nama: k.pasien_nama },
    noKartu: k.no_kartu,
    coverageId,
    locationId: loc?.location_id ?? null,
    petugas,
    diagnosaAwal: icd,
    jenisPelayanan: input.jenis_pelayanan,
    tanggalSep: input.tanggal_sep,
    rujukan: input.rujukan ? { asal: input.rujukan.asal, tanggal: input.rujukan.tanggal, nomor: input.rujukan.nomor, ppkOrgId: input.rujukan.ppk_org_id, ppkNama: input.rujukan.ppk_nama } : null,
    catatan: input.catatan,
    poli: input.poli ? { kode: input.poli.kode, nama: input.poli.nama, eksekutif: input.poli.eksekutif } : null,
    cob: input.cob,
    katarak: input.katarak,
    kll: input.kll
      ? { jaminan: input.kll.jaminan, penjaminOrgId: input.kll.penjamin_org_id, tanggal: input.kll.tanggal, keterangan: input.kll.keterangan, suplesi: input.kll.suplesi, noSepSuplesi: input.kll.no_sep_suplesi, provinsi: input.kll.provinsi, kabupaten: input.kll.kabupaten, kecamatan: input.kll.kecamatan }
      : null,
    skdp: input.skdp?.nomor ? { nomor: input.skdp.nomor, dpjp: dpjpSkdp } : null,
  });
  if (errors.length) throw BadRequest(errors.join('; '));
  await simpan(kid, { last_payload: potong(resource) });
  const res = await fhirRequest('POST', '/CoverageEligibilityRequest', resource, { cfg: f.ss, penggunaId: user.id });
  const id = idBalikan(res, 'CoverageEligibilityRequest');
  if (!id) throw BadRequest('SATUSEHAT tidak mengembalikan ID CoverageEligibilityRequest');
  await simpan(kid, { eligibility_id: id, last_response: potong(res) });
  return cekEligibilitas(kid, user, f);
}

/** Cek respons eligibilitas (No. SEP) — dicatat ke kunjungan bila kunjungan belum punya SEP. */
export async function cekEligibilitas(kid, user, fase = null) {
  const f = fase ?? (await requireFase('klaim'));
  const row = await queryOne('SELECT * FROM satusehat_klaim WHERE kunjungan_id = ?', [kid]);
  if (!row?.eligibility_id) throw BadRequest('Eligibilitas belum dikirim');
  const res = await fhirRequest('GET', `/CoverageEligibilityResponse?request=${encodeURIComponent(`CoverageEligibilityRequest/${idAman(row.eligibility_id)}`)}`, undefined, { cfg: f.ss, penggunaId: user.id });
  const resp = (res?.entry ?? []).map((e) => e?.resource).find((r) => r?.resourceType === 'CoverageEligibilityResponse');
  if (!resp) return { menunggu: true, pesan: 'Respons eligibilitas dari V-Klaim belum tersedia — cek kembali beberapa saat lagi' };
  const hasil = bacaEligibilitas(resp);
  await simpan(kid, { eligibility_resp_id: hasil.id && /^[A-Za-z0-9\-.]{1,64}$/.test(hasil.id) ? hasil.id : null, no_sep: hasil.no_sep ? String(hasil.no_sep).slice(0, 40) : null, last_response: potong(resp) });
  let dicatat = false;
  let pesan = null;
  if (hasil.no_sep) {
    const k = await queryOne('SELECT no_sep FROM kunjungan WHERE id = ?', [kid]);
    if (!k.no_sep) {
      try {
        // Lewat kunjungan.ubah agar aturan & riwayat perubahan jaminan (SEP) tetap berlaku.
        await ubahKunjungan(kid, { no_sep: String(hasil.no_sep).slice(0, 30), alasan: 'No. SEP dari eligibilitas peserta SATUSEHAT (CoverageEligibilityResponse)' }, user.id);
        dicatat = true;
      } catch (err) {
        if (!(err instanceof AppError) || err.status >= 500) throw err;
        pesan = `No. SEP tersimpan di data klaim SATUSEHAT tetapi belum dicatat ke kunjungan: ${err.message}`;
      }
    }
  }
  return { menunggu: false, ...hasil, dicatat_ke_kunjungan: dicatat, pesan };
}

/**
 * Proses alur klaim satu kunjungan (Account → ChargeItem → Invoice). Dipanggil worker & tombol "Kirim".
 * @returns {Promise<string>} status
 */
export async function prosesKlaim(kid, { penggunaId, paksa = false } = {}) {
  const f = await faseAktif('klaim');
  if (!f) return 'NONAKTIF';
  const row = await barisKlaim(kid);
  const klaim = await query("UPDATE satusehat_klaim SET status = 'PROSES' WHERE kunjungan_id = ? AND status <> 'PROSES'", [kid]);
  if (!klaim.affectedRows) return 'PROSES';
  const statusAwal = row.status === 'PROSES' ? 'PENDING' : row.status;
  const catatan = [];
  try {
    const k = await muatKunjungan(kid);
    if (k.penjamin_jenis !== 'BPJS') {
      await simpan(kid, { status: 'DILEWATI', catatan: ['Penjamin kunjungan bukan BPJS Kesehatan'], prasyarat: null, last_error: null });
      return 'DILEWATI';
    }
    const encounterId = await encounterKunjungan(kid);
    const missing = [];
    if (!k.pasien_ihs) missing.push('Pasien belum memiliki IHS Number');
    if (!encounterId) missing.push('Encounter kunjungan belum terkirim (fase ENCOUNTER/INTI)');
    if (!f.k.org_bpjs) missing.push('Organization ID BPJS-K di SATUSEHAT belum diisi');
    if (!k.tagihan_id) missing.push('Tagihan kunjungan belum terbentuk');
    let coverageId = row.coverage_id;
    if (!missing.length && !coverageId) coverageId = (await cariCoverage(kid, penggunaId, f))?.id ?? null;
    if (!missing.length && !coverageId) missing.push('Coverage peserta belum ditemukan di SATUSEHAT (data kepesertaan dikirim BPJS-K)');
    if (missing.length) {
      await simpan(kid, { status: paksa ? 'GAGAL' : 'PENDING', next_attempt_at: sqlAfter(60), prasyarat: missing, last_error: 'Prasyarat data belum lengkap' });
      return paksa ? 'GAGAL' : 'PENDING';
    }
    const pasien = { ihs: k.pasien_ihs, nama: k.pasien_nama };

    // 1. Account + Encounter.account
    let accountId = row.account_id;
    if (!accountId) {
      const acc = buildAccount({ orgId: f.orgId, pasien, coverageId, mulai: k.waktu_daftar, selesai: k.status === 'SELESAI' ? k.waktu_selesai : null, noRegistrasi: k.no_registrasi });
      await simpan(kid, { last_payload: potong(acc) });
      const res = await fhirRequest('POST', '/Account', acc, { cfg: f.ss, penggunaId });
      accountId = idBalikan(res, 'Account');
      if (!accountId) throw Object.assign(new Error('SATUSEHAT tidak mengembalikan ID Account'), { status: 502 });
      await simpan(kid, { account_id: accountId, status: 'AKUN', last_response: potong(res) });
    }
    if (await perluCekEncounter(kid, row.encounter_ok_at)) {
      const h = await pastikanElemenEncounter({ cfg: f.ss, encounterId, path: 'account', reference: `Account/${accountId}`, penggunaId });
      if (h === 'DIPATCH') catatan.push('Encounter.account diperbarui (PATCH)');
      await simpan(kid, { encounter_ok_at: sqlNow() });
    }

    // 2. ChargeItem per item tagihan
    const items = await itemTagihan(kid);
    const tanpaKode = items.filter((i) => !i.deleted_at && !i.kodeSatusehat);
    if (tanpaKode.length) catatan.push(`${tanpaKode.length} item tagihan belum berkode KPTL/KFA dan tidak dikirim (Rp ${tanpaKode.reduce((s, i) => s + i.qty * i.harga, 0).toLocaleString('id-ID')}): ${tanpaKode.slice(0, 5).map((i) => i.deskripsi).join('; ')}${tanpaKode.length > 5 ? ' …' : ''}`);
    let berubah = 0;
    for (const it of items) {
      if (it.deleted_at) {
        if (it.chargeitem_id && !it.dibatalkan_at) {
          const id = idAman(it.chargeitem_id, 'ID ChargeItem');
          const r = buildChargeItem({ orgId: f.orgId, pasien, encounterId, accountId, item: { kodeSistem: it.ci_sistem, kode: it.ci_kode, display: it.deskripsi, qty: Number(it.ci_qty), harga: Number(it.ci_harga), waktu: it.waktu }, status: 'entered-in-error' });
          await fhirRequest('PUT', `/ChargeItem/${id}`, { ...r, id }, { cfg: f.ss, penggunaId });
          await query('UPDATE satusehat_chargeitem SET dibatalkan_at = NOW() WHERE tagihan_item_id = ?', [it.id]);
          berubah++;
        }
        continue;
      }
      if (!it.kodeSatusehat) continue;
      const item = { ...it.kodeSatusehat, qty: it.qty, harga: it.harga, waktu: it.waktu, performer: it.pelaksana_ihs ? { ihs: it.pelaksana_ihs, nama: it.pelaksana_nama } : null };
      const resource = buildChargeItem({ orgId: f.orgId, pasien, encounterId, accountId, item });
      if (!it.chargeitem_id) {
        const res = await fhirRequest('POST', '/ChargeItem', resource, { cfg: f.ss, penggunaId });
        const id = idBalikan(res, 'ChargeItem');
        if (!id) throw Object.assign(new Error('SATUSEHAT tidak mengembalikan ID ChargeItem'), { status: 502 });
        await query(
          'INSERT INTO satusehat_chargeitem (tagihan_item_id, kunjungan_id, chargeitem_id, kode_sistem, kode, qty, harga) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [it.id, kid, id, item.kodeSistem, item.kode, it.qty, it.harga],
        );
        berubah++;
      } else if (Number(it.ci_qty) !== it.qty || Number(it.ci_harga) !== it.harga || it.ci_kode !== item.kode) {
        const id = idAman(it.chargeitem_id, 'ID ChargeItem');
        await fhirRequest('PUT', `/ChargeItem/${id}`, { ...resource, id }, { cfg: f.ss, penggunaId });
        await query('UPDATE satusehat_chargeitem SET qty = ?, harga = ?, kode_sistem = ?, kode = ? WHERE tagihan_item_id = ?', [it.qty, it.harga, item.kodeSistem, item.kode, it.id]);
        berubah++;
      }
    }
    if (berubah) catatan.push(`${berubah} ChargeItem dikirim/diperbarui`);
    let status = 'TAGIHAN';

    // 3. Invoice saat pulang & tagihan difinalkan.
    const siapInvoice = k.status === 'SELESAI' && ['FINAL', 'LUNAS'].includes(k.tagihan_status);
    if (siapInvoice) {
      const terkirim = await query('SELECT * FROM satusehat_chargeitem WHERE kunjungan_id = ? AND dibatalkan_at IS NULL ORDER BY tagihan_item_id', [kid]);
      const nama = new Map(items.map((i) => [i.id, i.kodeSatusehat?.display ?? i.deskripsi]));
      const lines = terkirim.map((c) => ({ chargeItemId: c.chargeitem_id, kodeSistem: c.kode_sistem, kode: c.kode, display: nama.get(c.tagihan_item_id), total: Number(c.qty) * Number(c.harga) }));
      if (!lines.length) catatan.push('Invoice belum dikirim: tidak ada ChargeItem berkode KPTL/KFA');
      else {
        const total = Math.round(lines.reduce((s, l) => s + l.total, 0) * 100) / 100;
        const sekarang = await queryOne('SELECT invoice_id, invoice_total FROM satusehat_klaim WHERE kunjungan_id = ?', [kid]);
        if (!sekarang.invoice_id || Number(sekarang.invoice_total) !== total) {
          const inv = buildInvoice({ orgId: f.orgId, pasien, accountId, lines, tanggal: k.difinalkan_at ?? k.waktu_selesai });
          await simpan(kid, { last_payload: potong(inv) });
          let invId = sekarang.invoice_id;
          if (invId) {
            const id = idAman(invId, 'ID Invoice');
            await fhirRequest('PUT', `/Invoice/${id}`, { ...inv, id }, { cfg: f.ss, penggunaId });
            catatan.push('Invoice diperbarui (total berubah)');
          } else {
            const res = await fhirRequest('POST', '/Invoice', inv, { cfg: f.ss, penggunaId });
            invId = idBalikan(res, 'Invoice');
            if (!invId) throw Object.assign(new Error('SATUSEHAT tidak mengembalikan ID Invoice'), { status: 502 });
          }
          await simpan(kid, { invoice_id: invId, invoice_total: total });
        }
        status = 'SELESAI';
        const selisih = Number(k.tagihan_total) - total;
        if (Math.abs(selisih) >= 1) catatan.push(`Total Invoice SATUSEHAT Rp ${total.toLocaleString('id-ID')} berbeda Rp ${selisih.toLocaleString('id-ID')} dari tagihan RS (item tanpa kode KPTL/KFA)`);
      }
    } else catatan.push('Invoice dikirim setelah pasien pulang dan tagihan difinalkan');

    await simpan(kid, { status, attempts: 0, next_attempt_at: sqlAfter(status === 'SELESAI' ? 720 : 30), prasyarat: null, catatan, last_error: null });
    return status;
  } catch (err) {
    const r2 = await queryOne('SELECT attempts FROM satusehat_klaim WHERE kunjungan_id = ?', [kid]);
    const attempts = Number(r2?.attempts ?? 0) + 1;
    const final = !bolehUlang(err) || attempts >= MAKS_PERCOBAAN;
    await simpan(kid, {
      status: final ? 'GAGAL' : statusAwal === 'GAGAL' ? 'PENDING' : statusAwal,
      attempts,
      next_attempt_at: sqlAfter(backoffMenit(attempts)),
      last_error: String(err.message).slice(0, 2000),
      last_response: err.body ? potong(err.body) : null,
      catatan,
    });
    return final ? 'GAGAL' : 'PENDING';
  }
}

/** Pantau ClaimResponse (purifikasi/verifikasi BPJS-K) — webhook belum dipublikasikan → GET. */
export async function cekClaimResponse(kid, penggunaId) {
  const f = await requireFase('klaim');
  const k = await muatKunjungan(kid);
  if (!k.pasien_ihs) throw BadRequest('Pasien belum memiliki IHS Number');
  const row = await barisKlaim(kid);
  const res = await fhirRequest('GET', `/ClaimResponse?patient=${encodeURIComponent(k.pasien_ihs)}`, undefined, { cfg: f.ss, penggunaId });
  const sep = k.no_sep ?? row.no_sep;
  const list = (res?.entry ?? []).map((e) => e?.resource).filter((r) => r?.resourceType === 'ClaimResponse');
  // Cocokkan dengan SEP (identifier/preAuthRef) bila ada; selain itu ClaimResponse terbaru sejak kunjungan.
  const cocok =
    list.find((r) => sep && JSON.stringify(r.identifier ?? []).includes(String(sep))) ??
    list.filter((r) => !r.created || String(r.created) >= String(k.waktu_daftar).slice(0, 10)).sort((a, b) => String(b.created ?? '').localeCompare(String(a.created ?? '')))[0] ??
    null;
  const ringkas = ringkasClaimResponse(cocok);
  await simpan(kid, { claim_response: ringkas, claim_response_at: sqlNow() });
  return ringkas;
}

/** Worker: kunjungan BPJS selesai 30 hari terakhir (bila otomatis) + baris jatuh tempo. */
export async function workerKlaim(limit = 20) {
  const f = await faseAktif('klaim');
  if (!f) return 0;
  await query("UPDATE satusehat_klaim SET status = 'PENDING' WHERE status = 'PROSES' AND updated_at < DATE_SUB(NOW(), INTERVAL 15 MINUTE)");
  if (f.k.klaim_otomatis) {
    await query(
      `INSERT IGNORE INTO satusehat_klaim (kunjungan_id)
       SELECT k.id FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id
        WHERE pj.jenis = 'BPJS' AND k.status IN ('DILAYANI','SELESAI') AND k.waktu_daftar >= DATE_SUB(NOW(), INTERVAL 30 DAY)
        LIMIT 500`,
    );
  }
  const rows = await query(
    `SELECT s.kunjungan_id FROM satusehat_klaim s JOIN kunjungan k ON k.id = s.kunjungan_id
      WHERE s.status IN ('PENDING','AKUN','TAGIHAN','SELESAI') AND s.next_attempt_at <= NOW()
        AND (s.status <> 'SELESAI' OR k.waktu_daftar >= DATE_SUB(NOW(), INTERVAL 60 DAY))
      ORDER BY s.next_attempt_at LIMIT ?`,
    [limit],
  );
  for (const r of rows) await prosesKlaim(r.kunjungan_id);
  return rows.length;
}
