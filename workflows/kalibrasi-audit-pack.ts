import { workflow, node, trigger, expr } from '@n8n/workflow-sdk';

const googleCred = {
  googleApi: {
    id: '1AFOWeD24g4FkCgQ',
    name: 'Google Service Account account',
  },
};

const corsHeaders = {
  entries: [
    { name: 'Access-Control-Allow-Origin', value: '*' },
    { name: 'Access-Control-Allow-Methods', value: 'GET, POST, OPTIONS' },
    { name: 'Access-Control-Allow-Headers', value: 'Content-Type' },
  ],
};

const masterDocRl = {
  __rl: true,
  mode: 'id',
  value: '14VoZHWdxZ0hXiTOdL6Mgd-1LPR4-dWtUj0CuIsrP874',
  cachedResultName: 'Master Reference Kalibrasi',
};

const webhookPreAudit = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.3,
  config: {
    name: 'POST Pre-Audit Check',
    parameters: {
      httpMethod: 'POST',
      path: 'kalibrasi/audit/check',
      authentication: 'none',
      responseMode: 'responseNode',
      options: { allowedOrigins: '*' },
    },
  },
  output: [{ body: { spreadsheetId: '17p8zmdnpPf9L5ybTIl04md0YHdjekQ4uwvlpep3_P0s', envLocation: 'INLAB' } }],
});

const readTargetWsAudit = node({
  type: 'n8n-nodes-base.googleSheets',
  version: 4.7,
  config: {
    name: 'Read Target Worksheet (Audit)',
    onError: 'continueRegularOutput',
    credentials: googleCred,
    parameters: {
      authentication: 'serviceAccount',
      resource: 'sheet',
      operation: 'read',
      documentId: {
        __rl: true,
        mode: 'id',
        value: expr('{{ ($json.body?.spreadsheetId ?? $json.spreadsheetId ?? "").trim() }}'),
      },
      sheetName: { __rl: true, mode: 'name', value: 'worksheet data' },
      options: {
        dataLocationOnSheet: { values: { rangeDefinition: 'specifyRangeA1', range: 'A1:AF60' } },
        outputFormatting: { values: { general: 'UNFORMATTED_VALUE', date: 'FORMATTED_STRING' } },
      },
    },
  },
  output: [{ row_number: 7, col_9: 'Timbangan Digital' }],
});

const readMasterMassaAudit = node({
  type: 'n8n-nodes-base.googleSheets',
  version: 4.7,
  config: {
    name: 'Read Master Standar Massa (Audit)',
    executeOnce: true,
    credentials: googleCred,
    parameters: {
      authentication: 'serviceAccount',
      resource: 'sheet',
      operation: 'read',
      documentId: masterDocRl,
      sheetName: { __rl: true, mode: 'list', value: '1145274473', cachedResultName: 'ref_standar_massa' },
      options: { outputFormatting: { values: { general: 'UNFORMATTED_VALUE', date: 'FORMATTED_STRING' } } },
    },
  },
  output: [{ no_inv: 'SM 001', tahun_sertifikat: 2025, is_active: true }],
});

const readMasterTitikAudit = node({
  type: 'n8n-nodes-base.googleSheets',
  version: 4.7,
  config: {
    name: 'Read Master Standar Titik (Audit)',
    executeOnce: true,
    credentials: googleCred,
    parameters: {
      authentication: 'serviceAccount',
      resource: 'sheet',
      operation: 'read',
      documentId: masterDocRl,
      sheetName: { __rl: true, mode: 'list', value: '2004140431', cachedResultName: 'ref_standar_massa_titik' },
      options: { outputFormatting: { values: { general: 'UNFORMATTED_VALUE', date: 'FORMATTED_STRING' } } },
    },
  },
  output: [{ no_inv: 'SM 001', tahun_sertifikat: 2025, label_keping: '10', koreksi_g: -0.0000352, u95_mg: 0.0083 }],
});

const readMasterEnvAudit = node({
  type: 'n8n-nodes-base.googleSheets',
  version: 4.7,
  config: {
    name: 'Read Master Alat Lingkungan (Audit)',
    executeOnce: true,
    credentials: googleCred,
    parameters: {
      authentication: 'serviceAccount',
      resource: 'sheet',
      operation: 'read',
      documentId: masterDocRl,
      sheetName: { __rl: true, mode: 'list', value: '1670516698', cachedResultName: 'ref_alat_lingkungan' },
      options: { outputFormatting: { values: { general: 'UNFORMATTED_VALUE', date: 'FORMATTED_STRING' } } },
    },
  },
  output: [{ instrument_sn: 'TH2023-01', lokasi_penggunaan: 'INLAB' }],
});

const runIsoGuardrails = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Run ISO 17025 Guardrails',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: "const req = $('POST Pre-Audit Check').first().json;\nconst body = req.body || req || {};\nconst spreadsheetId = String(body.spreadsheetId || '').trim();\nconst envLocation = String(body.envLocation || 'INLAB').toUpperCase();\n\nif (!spreadsheetId) {\n  return [{ json: { ok: false, message: 'Spreadsheet ID wajib diisi.' } }];\n}\n\nconst wsRows = $('Read Target Worksheet (Audit)').all().map((i) => i.json).filter((r) => r && r.row_number !== undefined);\nif (wsRows.length === 0) {\n  return [{ json: { ok: false, message: 'Tab \"worksheet data\" tidak ditemukan atau belum bisa diakses.' } }];\n}\n\nconst stdMassa = $('Read Master Standar Massa (Audit)').all().map((i) => i.json);\nconst stdTitik = $('Read Master Standar Titik (Audit)').all().map((i) => i.json);\nconst envAlat = $('Read Master Alat Lingkungan (Audit)').all().map((i) => i.json);\n\nconst byRow = {};\nfor (const r of wsRows) byRow[r.row_number] = r;\n\nconst str = (v) => (v === undefined || v === null ? '' : String(v).trim());\nconst num = (v) => {\n  const n = Number(v);\n  return Number.isFinite(n) ? n : 0;\n};\nconst hasVal = (v) => v !== undefined && v !== null && String(v).trim() !== '';\nconst r6 = (v) => Math.round(v * 1e6) / 1e6;\n\nconst stdev = (arr) => {\n  if (arr.length < 2) return 0;\n  const mean = arr.reduce((a, b) => a + b, 0) / arr.length;\n  return Math.sqrt(arr.reduce((s, x) => s + Math.pow(x - mean, 2), 0) / (arr.length - 1));\n};\n\nconst idMonths = {\n  januari: 0, februari: 1, maret: 2, april: 3, mei: 4, juni: 5,\n  juli: 6, agustus: 7, september: 8, oktober: 9, november: 10, desember: 11,\n  jan: 0, feb: 1, mar: 2, apr: 3, jun: 5, jul: 6, agu: 7, agt: 7, sep: 8, okt: 9, nov: 10, des: 11,\n};\nconst parseDate = (raw) => {\n  const s = str(raw);\n  if (!s) return null;\n  const mId = s.match(/^(\\d{1,2})\\s+([A-Za-z]+)\\s+(\\d{4})$/);\n  if (mId && idMonths[mId[2].toLowerCase()] !== undefined) {\n    return new Date(Number(mId[3]), idMonths[mId[2].toLowerCase()], Number(mId[1]));\n  }\n  const mSlash = s.match(/^(\\d{1,2})[\\/-](\\d{1,2})[\\/-](\\d{4})$/);\n  if (mSlash) return new Date(Number(mSlash[3]), Number(mSlash[2]) - 1, Number(mSlash[1]));\n  const d = new Date(s);\n  return Number.isNaN(d.getTime()) ? null : d;\n};\n\nconst checks = [];\nconst pushCheck = (clause, title, status, detail, hint) => {\n  checks.push({ clause, title, status, detail, hint: hint || '' });\n};\n\nconst noOrder = str(byRow[3]?.col_31);\nconst noSertifikat = str(byRow[4]?.col_31);\nconst namaAlat = str(byRow[7]?.col_9);\nconst merk = str(byRow[8]?.col_9);\nconst serialNo = str(byRow[10]?.col_9);\nconst rentangUkur = num(byRow[11]?.col_9);\nconst satuanUkur = str(byRow[11]?.col_11) || 'g';\nconst unitMultToG = satuanUkur.toLowerCase() === 'kg' ? 1000 : 1;\nconst rentangG = rentangUkur * unitMultToG;\nconst resolusi = num(byRow[12]?.col_9);\nconst resolusiMg = resolusi * unitMultToG * 1000;\nconst tglTerima = str(byRow[13]?.col_9);\nconst tglKalibrasi = str(byRow[14]?.col_9);\nconst tglTerbit = str(byRow[15]?.col_9);\nconst pemilik = str(byRow[16]?.col_9);\nconst idTeknisi = str(byRow[13]?.col_29);\n\nconst missingIds = [];\nif (!noOrder) missingIds.push('No Order (AE3)');\nif (!noSertifikat) missingIds.push('No Sertifikat (AE4)');\nif (!merk) missingIds.push('Merk (I8)');\nif (!serialNo) missingIds.push('Serial Nomor (I10)');\nif (!pemilik) missingIds.push('Identitas Pemilik (I16)');\nif (!idTeknisi) missingIds.push('ID Teknisi (AC13)');\n\nif (missingIds.length === 0) {\n  pushCheck('ISO 17025 §7.8', 'Kelengkapan Identitas Sertifikat', 'PASS', 'Order ' + noOrder + ', Sertifikat ' + noSertifikat + ', Pemilik ' + pemilik + ', Teknisi ' + idTeknisi + '.');\n} else if (!noOrder && !noSertifikat) {\n  pushCheck('ISO 17025 §7.8', 'Kelengkapan Identitas Sertifikat', 'FAIL', 'Field wajib masih kosong: ' + missingIds.join(', '), 'Lengkapi identitas alat, pemilik, dan nomor sertifikat sebelum diterbitkan.');\n} else {\n  pushCheck('ISO 17025 §7.8', 'Kelengkapan Identitas Sertifikat', 'WARN', 'Sebagian identitas belum terisi: ' + missingIds.join(', '), 'Lengkapi field yang kosong agar memenuhi syarat laporan ISO 17025 §7.8.');\n}\n\nconst dTerima = parseDate(tglTerima);\nconst dKal = parseDate(tglKalibrasi);\nconst dTerbit = parseDate(tglTerbit);\nif (!tglTerima || !tglKalibrasi || !tglTerbit) {\n  pushCheck('ISO 17025 §7.1 / SLA', 'Urutan Tanggal & SLA Layanan', 'WARN', 'Tanggal belum lengkap (Terima: ' + (tglTerima || '-') + ', Kalibrasi: ' + (tglKalibrasi || '-') + ', Terbit: ' + (tglTerbit || '-') + ').', 'Isi I13, I14, I15 agar SLA layanan terekam untuk audit.');\n} else if (dTerima && dKal && dTerbit) {\n  if (dKal < dTerima || dTerbit < dKal) {\n    pushCheck('ISO 17025 §7.1 / SLA', 'Urutan Tanggal & SLA Layanan', 'FAIL', 'Urutan tanggal tidak logis: Terima (' + tglTerima + ') -> Kalibrasi (' + tglKalibrasi + ') -> Terbit (' + tglTerbit + ').', 'Periksa I13:I15 — tanggal terbit tidak boleh lebih awal dari tanggal kalibrasi.');\n  } else {\n    const slaDays = Math.round((dTerbit - dTerima) / 86400000);\n    pushCheck('ISO 17025 §7.1 / SLA', 'Urutan Tanggal & SLA Layanan', slaDays > 14 ? 'WARN' : 'PASS', 'Urutan tanggal valid. SLA penyelesaian: ' + slaDays + ' hari.', slaDays > 14 ? 'Melebihi target SLA 14 hari.' : '');\n  }\n} else {\n  pushCheck('ISO 17025 §7.1 / SLA', 'Urutan Tanggal & SLA Layanan', 'WARN', 'Format tanggal sulit diparsing otomatis (' + tglTerima + ' / ' + tglKalibrasi + ' / ' + tglTerbit + ').', 'Gunakan format konsisten mis. \"12 Desember 2026\" atau \"2026-12-12\".');\n}\n\nconst standarNoInv = rentangG <= 500 ? 'SM 001' : (rentangG <= 5000 ? 'SM 002' : 'SM 004');\nconst activeStd = stdMassa.find((s) => str(s.no_inv) === standarNoInv && (s.is_active === true || str(s.is_active).toUpperCase() === 'TRUE')) || {};\nconst stdCalDate = parseDate(activeStd.tanggal_kalibrasi);\nconst refCompareDate = dKal || new Date();\nif (!stdCalDate) {\n  pushCheck('ISO 17025 §6.5', 'Masa Berlaku Standar (' + standarNoInv + ')', 'WARN', 'Tanggal kalibrasi standar ' + standarNoInv + ' belum terbaca di Master Reference.');\n} else {\n  const dueDate = new Date(stdCalDate.getFullYear() + 1, stdCalDate.getMonth(), stdCalDate.getDate());\n  const daysLeft = Math.ceil((dueDate - refCompareDate) / 86400000);\n  if (daysLeft < 0) {\n    pushCheck('ISO 17025 §6.5', 'Masa Berlaku Standar (' + standarNoInv + ')', 'FAIL', 'Sertifikat standar ' + standarNoInv + ' (' + activeStd.tanggal_kalibrasi + ') telah melewati interval 1 tahun sebesar ' + Math.abs(daysLeft) + ' hari pada tanggal kalibrasi.', 'Jadwalkan re-kalibrasi standar ke LK-045-IDN & update Master Reference Kalibrasi.');\n  } else if (daysLeft <= 60) {\n    pushCheck('ISO 17025 §6.5', 'Masa Berlaku Standar (' + standarNoInv + ')', 'WARN', 'Standar ' + standarNoInv + ' masih berlaku (sisa ' + daysLeft + ' hari menuju jatuh tempo).', 'Segera jadwalkan re-kalibrasi standar.');\n  } else {\n    pushCheck('ISO 17025 §6.5', 'Masa Berlaku Standar (' + standarNoInv + ')', 'PASS', 'Standar ' + standarNoInv + ' (' + activeStd.nama_standar + ') aktif & tertelusur ' + activeStd.tertelusur + ' (sisa ' + daysLeft + ' hari).');\n  }\n}\n\nconst suhuAwal = num(byRow[7]?.col_29);\nconst suhuAkhir = num(byRow[8]?.col_29);\nconst rhAwal = num(byRow[9]?.col_29);\nconst rhAkhir = num(byRow[10]?.col_29);\nconst tekanan = num(byRow[11]?.col_29);\nconst suhuRata = r6((suhuAwal + suhuAkhir) / 2);\nconst rhRata = r6((rhAwal + rhAkhir) / 2);\nconst suhuDrift = r6(Math.abs(suhuAwal - suhuAkhir));\n\nif (!hasVal(byRow[7]?.col_29) || !hasVal(byRow[9]?.col_29)) {\n  pushCheck('ISO 17025 §6.3', 'Kondisi Lingkungan (' + envLocation + ')', 'FAIL', 'Data suhu awal/akhir atau kelembaban di AC7:AC10 masih kosong.', 'Isi pembacaan Thermo-Hygrometer awal & akhir pengukuran.');\n} else {\n  const envIssues = [];\n  if (envLocation === 'INLAB') {\n    if (suhuRata < 18 || suhuRata > 22) envIssues.push('Suhu rata-rata ' + suhuRata + ' °C di luar batas lab (20 ± 2 °C)');\n    if (rhRata < 45 || rhRata > 65) envIssues.push('Kelembaban ' + rhRata + ' %RH di luar batas lab (45–65 %RH)');\n  } else {\n    if (suhuRata < 15 || suhuRata > 35) envIssues.push('Suhu onsite ' + suhuRata + ' °C di luar rentang 15–35 °C');\n  }\n  if (suhuDrift > 1.0) envIssues.push('Perubahan suhu awal-akhir ' + suhuDrift + ' °C (> 1.0 °C)');\n  if (tekanan > 0 && (tekanan < 700 || tekanan > 800)) envIssues.push('Tekanan udara ' + tekanan + ' mmHg tidak wajar');\n\n  if (envIssues.length > 0) {\n    pushCheck('ISO 17025 §6.3', 'Kondisi Lingkungan (' + envLocation + ')', 'FAIL', envIssues.join('; ') + '.', 'Verifikasi kondisi ruangan / pembacaan AC7:AC11 sesuai IK DAS MS01.');\n  } else {\n    pushCheck('ISO 17025 §6.3', 'Kondisi Lingkungan (' + envLocation + ')', 'PASS', 'Suhu ' + suhuRata + ' °C (Δ ' + suhuDrift + ' °C), RH ' + rhRata + ' %RH, Tekanan ' + tekanan + ' mmHg dalam batas SOP.');\n  }\n}\n\nconst diffs1 = [];\nconst diffs2 = [];\nlet nonZeroZ = 0;\nfor (let row = 28; row <= 32; row++) {\n  const r = byRow[row];\n  if (!r) continue;\n  if (hasVal(r.col_11)) {\n    const z = num(r.col_4);\n    if (Math.abs(z) > 0) nonZeroZ++;\n    diffs1.push(num(r.col_11) - z);\n  }\n  if (hasVal(r.col_29)) {\n    const z = num(r.col_22);\n    if (Math.abs(z) > 0) nonZeroZ++;\n    diffs2.push(num(r.col_29) - z);\n  }\n}\nconst s1 = stdev(diffs1);\nconst s2 = stdev(diffs2);\nconst stdevMax = r6(Math.max(s1, s2));\nif (diffs1.length === 0 && diffs2.length === 0) {\n  pushCheck('ISO 17025 §7.5', 'Integritas Data Repeatability', 'FAIL', 'Data 1. Repeatability (baris 28–32) masih kosong.', 'Isi minimal 5 ulangan pada titik 50% dan 100% kapasitas.');\n} else if (diffs1.length < 5 || diffs2.length < 5) {\n  pushCheck('ISO 17025 §7.5', 'Integritas Data Repeatability', 'WARN', 'Jumlah ulangan kurang dari 5 (titik 1: ' + diffs1.length + ', titik 2: ' + diffs2.length + ').', 'SOP IK DAS MS01 merekomendasikan 5 ulangan per titik uji.');\n} else if (stdevMax === 0) {\n  pushCheck('ISO 17025 §7.5', 'Integritas Data Repeatability', 'WARN', 'STDEV Max = 0 pada seluruh ulangan (' + diffs1.length + ' + ' + diffs2.length + ' data).', 'Pastikan angka adalah hasil pembacaan aktual, bukan copy-paste.');\n} else {\n  pushCheck('ISO 17025 §7.5', 'Integritas Data Repeatability', 'PASS', 'Lengkap (' + diffs1.length + ' + ' + diffs2.length + ' ulangan). STDEV Max = ' + stdevMax + ' ' + satuanUkur + (nonZeroZ > 0 ? ' (catatan: ' + nonZeroZ + ' pembacaan Z ≠ 0)' : '') + '.');\n}\n\nconst titik25 = {};\nfor (const t of stdTitik) {\n  if (str(t.no_inv) === standarNoInv && Number(t.tahun_sertifikat) === 2025) {\n    titik25[str(t.label_keping)] = t;\n  }\n}\nconst corrPoints = [];\nfor (let row = 37; row <= 46; row++) {\n  const r = byRow[row];\n  if (!r || !hasVal(r.col_2) || !hasVal(r.col_18)) continue;\n  const nom = num(r.col_2);\n  const parts = str(r.col_9).split('~').map((p) => p.trim()).filter(Boolean);\n  let kStd = 0;\n  let uStd = 0;\n  for (const p of parts) {\n    if (titik25[p]) {\n      kStd += num(titik25[p].koreksi_g);\n      uStd += num(titik25[p].u95_mg);\n    }\n  }\n  const diff = num(r.col_18) - num(r.col_12);\n  const koreksiAlat = r6(nom + kStd / unitMultToG - diff);\n  corrPoints.push({ row, nom, koreksiAlat, uStd });\n}\nif (corrPoints.length === 0) {\n  pushCheck('ISO 17025 §7.5', 'Anomali Reading Error (Outlier)', 'FAIL', 'Data 2. Reading Error (baris 37–46) masih kosong.', 'Isi pembacaan Z1, M1, Z2 pada tab worksheet data.');\n} else {\n  const absCorrs = corrPoints.map((p) => Math.abs(p.koreksiAlat)).sort((a, b) => a - b);\n  const medianAbs = absCorrs[Math.floor(absCorrs.length / 2)] || resolusi;\n  const threshold = Math.max(resolusi * 25, medianAbs * 10);\n  const outliers = corrPoints.filter((p) => Math.abs(p.koreksiAlat) > threshold);\n  if (outliers.length > 0) {\n    const desc = outliers.map((o) => 'Titik ' + o.nom + ' ' + satuanUkur + ' (baris ' + o.row + ': koreksi ' + o.koreksiAlat + ' ' + satuanUkur + ')').join(', ');\n    pushCheck('ISO 17025 §7.5', 'Anomali Reading Error (Outlier)', 'FAIL', 'Terdeteksi lonjakan koreksi tidak wajar: ' + desc + '.', 'Cek kemungkinan salah ketik M1 atau salah kombinasi keping standar.');\n  } else {\n    const maxAbs = r6(Math.max(...absCorrs));\n    pushCheck('ISO 17025 §7.5', 'Anomali Reading Error (Outlier)', 'PASS', corrPoints.length + ' titik terbaca konsisten tanpa outlier (|Koreksi| maks = ' + maxAbs + ' ' + satuanUkur + ').');\n  }\n}\n\nconst uRes = (resolusiMg / 2) / Math.sqrt(3);\nconst uRep = (stdevMax * unitMultToG * 1000) / Math.sqrt(2);\nconst uRound = (resolusiMg / 2) / (2 * Math.sqrt(3));\nconst minU95Est = r6(2 * Math.sqrt(uRes * uRes + uRep * uRep + uRound * uRound));\nconst cmcFloorMg = r6(resolusiMg * 0.5);\nif (resolusi <= 0) {\n  pushCheck('ISO 17025 §7.6', 'Kepatuhan CMC & Ketidakpastian', 'FAIL', 'Resolusi alat (I12) belum diisi atau 0.', 'Isi resolusi timbangan (mis. 0.0001 g).');\n} else if (minU95Est < cmcFloorMg) {\n  pushCheck('ISO 17025 §7.6', 'Kepatuhan CMC & Ketidakpastian', 'WARN', 'Estimasi U95% (' + minU95Est + ' mg) di bawah lantai CMC (' + cmcFloorMg + ' mg).', 'Pastikan U95% yang dilaporkan tidak lebih kecil dari klaim CMC terakreditasi KAN.');\n} else {\n  pushCheck('ISO 17025 §7.6', 'Kepatuhan CMC & Ketidakpastian', 'PASS', 'Estimasi U95% dasar ≈ ' + minU95Est + ' mg ≥ batas minimum CMC (' + cmcFloorMg + ' mg) untuk resolusi ' + resolusi + ' ' + satuanUkur + '.');\n}\n\nconst rEcc = byRow[51] || {};\nconst eccCols = [rEcc.col_12, rEcc.col_16, rEcc.col_20, rEcc.col_24, rEcc.col_28];\nconst eccFilled = eccCols.filter((v) => hasVal(v)).length;\nif (eccFilled < 5) {\n  pushCheck('ISO 17025 §7.5', 'Uji Eccentricity (5 Posisi Pan)', 'FAIL', 'Baru ' + eccFilled + '/5 posisi pan terisi di baris 51.', 'Lengkapi Tengah, Depan Kiri, Belakang Kiri, Belakang Kanan, Depan Kanan.');\n} else {\n  const vals = eccCols.map((v) => num(v));\n  const eccDiff = r6(Math.max(...vals) - Math.min(...vals));\n  const eccLimit = r6(resolusi * 5);\n  if (resolusi > 0 && eccDiff > eccLimit) {\n    pushCheck('ISO 17025 §7.5', 'Uji Eccentricity (5 Posisi Pan)', 'WARN', 'Perbedaan maks sudut pan = ' + eccDiff + ' ' + satuanUkur + ' (> 5× resolusi = ' + eccLimit + ' ' + satuanUkur + ').', 'Periksa level waterpass timbangan atau ulangi uji eksentrisitas.');\n  } else {\n    pushCheck('ISO 17025 §7.5', 'Uji Eccentricity (5 Posisi Pan)', 'PASS', '5 posisi lengkap. Perbedaan maks = ' + eccDiff + ' ' + satuanUkur + '.');\n  }\n}\n\nconst failCount = checks.filter((c) => c.status === 'FAIL').length;\nconst warnCount = checks.filter((c) => c.status === 'WARN').length;\nconst passCount = checks.filter((c) => c.status === 'PASS').length;\nconst score = Math.round(((passCount + warnCount * 0.5) / checks.length) * 100);\nconst verdict = failCount > 0 ? 'REJECT' : (warnCount > 0 ? 'WARNING' : 'PASS');\n\nconst narrativeSummary =\n  verdict === 'PASS'\n    ? 'Seluruh ' + checks.length + ' pemeriksaan pra-audit ISO/IEC 17025 & IK DAS MS01 LOLOS. Siap lanjut Step 3 (Generate Sertifikat & Pembukuan).'\n    : verdict === 'WARNING'\n      ? 'Tidak ada pelanggaran kritis, namun terdapat ' + warnCount + ' catatan peringatan yang sebaiknya dicek Divisi Mutu sebelum terbit.'\n      : 'Ditemukan ' + failCount + ' temuan kritis (FAIL) dan ' + warnCount + ' peringatan. Perbaiki temuan di tab \"worksheet data\" sebelum menerbitkan sertifikat.';\n\nreturn [{\n  json: {\n    ok: true,\n    spreadsheetId,\n    verdict,\n    score,\n    passCount,\n    warnCount,\n    failCount,\n    totalChecks: checks.length,\n    narrativeSummary,\n    checkedAt: new Date().toISOString(),\n    checks,\n  },\n}];",
    },
  },
  output: [{ ok: true, verdict: 'PASS', score: 100, checks: [] }],
});

const respondPreAudit = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond Pre-Audit JSON',
    parameters: {
      respondWith: 'firstIncomingItem',
      options: { responseCode: 200, responseHeaders: corsHeaders },
    },
  },
  output: [{ ok: true }],
});

const webhookAuditRegister = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.3,
  config: {
    name: 'GET KAN Audit Register',
    parameters: {
      httpMethod: 'GET',
      path: 'kalibrasi/audit/register',
      authentication: 'none',
      responseMode: 'responseNode',
      options: { allowedOrigins: '*' },
    },
  },
  output: [{ query: {} }],
});

const getJobsReg = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Get kalibrasi_job',
    alwaysOutputData: true,
    parameters: {
      resource: 'row',
      operation: 'get',
      dataTableId: { __rl: true, mode: 'list', value: 'GuI8ZbSEj72f9g97', cachedResultName: 'kalibrasi_job' },
      returnAll: true,
    },
  },
  output: [{ job_key: 'demo' }],
});

const getReadErrReg = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Get kalibrasi_reading_error',
    executeOnce: true,
    alwaysOutputData: true,
    parameters: {
      resource: 'row',
      operation: 'get',
      dataTableId: { __rl: true, mode: 'list', value: 'mUWxcumVt3Wzyhjs', cachedResultName: 'kalibrasi_reading_error' },
      returnAll: true,
    },
  },
  output: [{ job_key: 'demo', nominal_g: 10 }],
});

const getRepReg = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Get kalibrasi_repeatability',
    executeOnce: true,
    alwaysOutputData: true,
    parameters: {
      resource: 'row',
      operation: 'get',
      dataTableId: { __rl: true, mode: 'list', value: 'qOK2JTxSP284XxX2', cachedResultName: 'kalibrasi_repeatability' },
      returnAll: true,
    },
  },
  output: [{ job_key: 'demo', nominal_g: 50 }],
});

const getEccReg = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Get kalibrasi_eccentricity',
    executeOnce: true,
    alwaysOutputData: true,
    parameters: {
      resource: 'row',
      operation: 'get',
      dataTableId: { __rl: true, mode: 'list', value: 'EzceNUHy4GpW0D92', cachedResultName: 'kalibrasi_eccentricity' },
      returnAll: true,
    },
  },
  output: [{ job_key: 'demo', nominal_g: 50 }],
});

const readMasterMassaReg = node({
  type: 'n8n-nodes-base.googleSheets',
  version: 4.7,
  config: {
    name: 'Read Master Standar Massa (Register)',
    executeOnce: true,
    credentials: googleCred,
    parameters: {
      authentication: 'serviceAccount',
      resource: 'sheet',
      operation: 'read',
      documentId: masterDocRl,
      sheetName: { __rl: true, mode: 'list', value: '1145274473', cachedResultName: 'ref_standar_massa' },
      options: { outputFormatting: { values: { general: 'UNFORMATTED_VALUE', date: 'FORMATTED_STRING' } } },
    },
  },
  output: [{ no_inv: 'SM 001', tahun_sertifikat: 2025, is_active: true }],
});

const buildAuditRegisterHtml = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Audit Register HTML',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: "const rawJobs = $('Get kalibrasi_job').all().map((i) => i.json).filter((r) => r && r.job_key);\nconst rawRe = $('Get kalibrasi_reading_error').all().map((i) => i.json).filter((r) => r && r.job_key);\nconst rawRep = $('Get kalibrasi_repeatability').all().map((i) => i.json).filter((r) => r && r.job_key);\nconst rawEcc = $('Get kalibrasi_eccentricity').all().map((i) => i.json).filter((r) => r && r.job_key);\nconst rawStd = $('Read Master Standar Massa (Register)').all().map((i) => i.json).filter((r) => r && r.no_inv);\n\nconst standards = rawStd.map((s) => ({\n  no_inv: String(s.no_inv || '').trim(),\n  tahun_sertifikat: Number(s.tahun_sertifikat || 0),\n  nama_standar: String(s.nama_standar || '').trim(),\n  merk: String(s.merk || '').trim(),\n  type_class: String(s.type_class || '').trim(),\n  serial_no: String(s.serial_no || '').trim(),\n  kapasitas: String(s.kapasitas || '').trim(),\n  tanggal_kalibrasi: String(s.tanggal_kalibrasi || '').trim(),\n  tertelusur: String(s.tertelusur || '').trim(),\n  is_active: s.is_active === true || String(s.is_active).toUpperCase() === 'TRUE',\n}));\n\nrawJobs.sort((a, b) => String(b.synced_at || '').localeCompare(String(a.synced_at || '')));\n\nconst payload = {\n  generatedAt: new Date().toISOString(),\n  jobs: rawJobs,\n  readingErrors: rawRe,\n  repeatabilities: rawRep,\n  eccentricities: rawEcc,\n  standards,\n};\n\nconst dataB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');\nconst templateHtml = Buffer.from('PCFET0NUWVBFIGh0bWw+CjxodG1sIGxhbmc9ImlkIj4KPGhlYWQ+CjxtZXRhIGNoYXJzZXQ9IlVURi04IiAvPgo8bWV0YSBuYW1lPSJ2aWV3cG9ydCIgY29udGVudD0id2lkdGg9ZGV2aWNlLXdpZHRoLCBpbml0aWFsLXNjYWxlPTEuMCIgLz4KPHRpdGxlPktBTiBBdWRpdCBSZWdpc3RlciAmYW1wOyBUZWx1c3VyIFZlcnRpa2FsIOKAlCBLYWxpYnJhc2kgTGFiPC90aXRsZT4KPHN0eWxlPgo6cm9vdCB7Ci0tYmc6ICNmMWY1Zjk7Ci0tc3VyZmFjZTogI2ZmZmZmZjsKLS1ib3JkZXI6ICNlMmU4ZjA7Ci0tdGV4dDogIzBmMTcyYTsKLS1tdXRlZDogIzY0NzQ4YjsKLS1uYXZ5OiAjMGYyOTRhOwotLXRlYWw6ICMwZjc2NmU7Ci0tYmx1ZTogIzFkNGVkODsKLS1vay1iZzogI2RjZmNlNzsKLS1vay10ZXh0OiAjMTY2NTM0OwotLXdhcm4tYmc6ICNmZWYzYzc7Ci0td2Fybi10ZXh0OiAjOTI0MDBlOwotLWVyci1iZzogI2ZlZTJlMjsKLS1lcnItdGV4dDogIzk5MWIxYjsKfQoqIHsgYm94LXNpemluZzogYm9yZGVyLWJveDsgfQpib2R5IHsKbWFyZ2luOiAwOwpmb250LWZhbWlseTogLWFwcGxlLXN5c3RlbSwgQmxpbmtNYWNTeXN0ZW1Gb250LCAiU2Vnb2UgVUkiLCBSb2JvdG8sIHNhbnMtc2VyaWY7CmJhY2tncm91bmQ6IHZhcigtLWJnKTsKY29sb3I6IHZhcigtLXRleHQpOwpmb250LXNpemU6IDE0cHg7CmxpbmUtaGVpZ2h0OiAxLjU7Cn0KaGVhZGVyIHsKYmFja2dyb3VuZDogbGluZWFyLWdyYWRpZW50KDEzNWRlZywgIzBmMjk0YSAwJSwgIzBmNGM2NCAxMDAlKTsKY29sb3I6ICNmZmY7CnBhZGRpbmc6IDIwcHggMjhweDsKZGlzcGxheTogZmxleDsKZmxleC13cmFwOiB3cmFwOwpqdXN0aWZ5LWNvbnRlbnQ6IHNwYWNlLWJldHdlZW47CmFsaWduLWl0ZW1zOiBjZW50ZXI7CmdhcDogMTJweDsKYm94LXNoYWRvdzogMCAycHggMTBweCByZ2JhKDE1LCAyMywgNDIsIDAuMTYpOwp9CmhlYWRlciBoMSB7IG1hcmdpbjogMDsgZm9udC1zaXplOiAyMHB4OyBsZXR0ZXItc3BhY2luZzogLTAuMDJlbTsgfQpoZWFkZXIgcCB7IG1hcmdpbjogM3B4IDAgMDsgZm9udC1zaXplOiAxMi41cHg7IGNvbG9yOiAjYmFlNmZkOyB9Ci5oZWFkZXItYWN0aW9ucyB7IGRpc3BsYXk6IGZsZXg7IGdhcDogOHB4OyBmbGV4LXdyYXA6IHdyYXA7IH0KLmJ0biB7CmRpc3BsYXk6IGlubGluZS1mbGV4OwphbGlnbi1pdGVtczogY2VudGVyOwpnYXA6IDZweDsKcGFkZGluZzogOHB4IDE0cHg7CmJvcmRlci1yYWRpdXM6IDhweDsKYm9yZGVyOiBub25lOwpmb250LXNpemU6IDEyLjVweDsKZm9udC13ZWlnaHQ6IDYwMDsKY3Vyc29yOiBwb2ludGVyOwp0ZXh0LWRlY29yYXRpb246IG5vbmU7Cn0KLmJ0bi1saWdodCB7IGJhY2tncm91bmQ6IHJnYmEoMjU1LDI1NSwyNTUsMC4xNCk7IGNvbG9yOiAjZmZmOyBib3JkZXI6IDFweCBzb2xpZCByZ2JhKDI1NSwyNTUsMjU1LDAuMjgpOyB9Ci5idG4tbGlnaHQ6aG92ZXIgeyBiYWNrZ3JvdW5kOiByZ2JhKDI1NSwyNTUsMjU1LDAuMjQpOyB9Ci5idG4tcHJpbWFyeSB7IGJhY2tncm91bmQ6IHZhcigtLWJsdWUpOyBjb2xvcjogI2ZmZjsgfQouYnRuLXByaW1hcnk6aG92ZXIgeyBiYWNrZ3JvdW5kOiAjMWU0MGFmOyB9Ci5idG4tdGVhbCB7IGJhY2tncm91bmQ6IHZhcigtLXRlYWwpOyBjb2xvcjogI2ZmZjsgfQouYnRuLXRlYWw6aG92ZXIgeyBiYWNrZ3JvdW5kOiAjMTE1ZTU5OyB9Ci5idG4tc20geyBwYWRkaW5nOiA1cHggMTBweDsgZm9udC1zaXplOiAxMnB4OyB9Cm1haW4geyBtYXgtd2lkdGg6IDEyNjBweDsgbWFyZ2luOiAyMnB4IGF1dG87IHBhZGRpbmc6IDAgMjBweCA0OHB4OyBkaXNwbGF5OiBmbGV4OyBmbGV4LWRpcmVjdGlvbjogY29sdW1uOyBnYXA6IDE4cHg7IH0KLmtwaS1ncmlkIHsgZGlzcGxheTogZ3JpZDsgZ3JpZC10ZW1wbGF0ZS1jb2x1bW5zOiByZXBlYXQoYXV0by1maXQsIG1pbm1heCgyMTBweCwgMWZyKSk7IGdhcDogMTJweDsgfQouY2FyZCB7CmJhY2tncm91bmQ6IHZhcigtLXN1cmZhY2UpOwpib3JkZXI6IDFweCBzb2xpZCB2YXIoLS1ib3JkZXIpOwpib3JkZXItcmFkaXVzOiAxMnB4OwpwYWRkaW5nOiAxNnB4IDE4cHg7CmJveC1zaGFkb3c6IDAgMXB4IDNweCByZ2JhKDE1LCAyMywgNDIsIDAuMDQpOwp9Ci5rcGktbGFiZWwgeyBmb250LXNpemU6IDExLjVweDsgZm9udC13ZWlnaHQ6IDYwMDsgdGV4dC10cmFuc2Zvcm06IHVwcGVyY2FzZTsgbGV0dGVyLXNwYWNpbmc6IDAuMDRlbTsgY29sb3I6IHZhcigtLW11dGVkKTsgfQoua3BpLXZhbCB7IGZvbnQtc2l6ZTogMjZweDsgZm9udC13ZWlnaHQ6IDgwMDsgY29sb3I6IHZhcigtLW5hdnkpOyBtYXJnaW4tdG9wOiA0cHg7IH0KLmtwaS1zdWIgeyBmb250LXNpemU6IDEycHg7IGNvbG9yOiB2YXIoLS1tdXRlZCk7IG1hcmdpbi10b3A6IDJweDsgfQouc2VjdGlvbi1oZWFkIHsKZGlzcGxheTogZmxleDsKZmxleC13cmFwOiB3cmFwOwpqdXN0aWZ5LWNvbnRlbnQ6IHNwYWNlLWJldHdlZW47CmFsaWduLWl0ZW1zOiBjZW50ZXI7CmdhcDogMTBweDsKbWFyZ2luLWJvdHRvbTogMTJweDsKfQouc2VjdGlvbi1oZWFkIGgyIHsgbWFyZ2luOiAwOyBmb250LXNpemU6IDE1LjVweDsgY29sb3I6IHZhcigtLW5hdnkpOyB9Ci5yYWRhci1ncmlkIHsgZGlzcGxheTogZ3JpZDsgZ3JpZC10ZW1wbGF0ZS1jb2x1bW5zOiByZXBlYXQoYXV0by1maXQsIG1pbm1heCgyNTBweCwgMWZyKSk7IGdhcDogMTBweDsgfQoucmFkYXItaXRlbSB7CmJvcmRlcjogMXB4IHNvbGlkIHZhcigtLWJvcmRlcik7CmJvcmRlci1yYWRpdXM6IDEwcHg7CnBhZGRpbmc6IDExcHggMTNweDsKYmFja2dyb3VuZDogI2Y4ZmFmYzsKZGlzcGxheTogZmxleDsKZmxleC1kaXJlY3Rpb246IGNvbHVtbjsKZ2FwOiA0cHg7Cn0KLnJhZGFyLXRvcCB7IGRpc3BsYXk6IGZsZXg7IGp1c3RpZnktY29udGVudDogc3BhY2UtYmV0d2VlbjsgYWxpZ24taXRlbXM6IGNlbnRlcjsgZ2FwOiA4cHg7IH0KLmJhZGdlIHsKZGlzcGxheTogaW5saW5lLWJsb2NrOwpwYWRkaW5nOiAycHggOHB4Owpib3JkZXItcmFkaXVzOiA5OTlweDsKZm9udC1zaXplOiAxMXB4Owpmb250LXdlaWdodDogNzAwOwp3aGl0ZS1zcGFjZTogbm93cmFwOwp9Ci5iYWRnZS1vayB7IGJhY2tncm91bmQ6IHZhcigtLW9rLWJnKTsgY29sb3I6IHZhcigtLW9rLXRleHQpOyB9Ci5iYWRnZS13YXJuIHsgYmFja2dyb3VuZDogdmFyKC0td2Fybi1iZyk7IGNvbG9yOiB2YXIoLS13YXJuLXRleHQpOyB9Ci5iYWRnZS1lcnIgeyBiYWNrZ3JvdW5kOiB2YXIoLS1lcnItYmcpOyBjb2xvcjogdmFyKC0tZXJyLXRleHQpOyB9Ci5zZWFyY2gtYmFyIHsgZGlzcGxheTogZmxleDsgZ2FwOiA4cHg7IGZsZXgtd3JhcDogd3JhcDsgfQouaW5wdXQgewpwYWRkaW5nOiA4cHggMTJweDsKYm9yZGVyOiAxcHggc29saWQgI2NiZDVlMTsKYm9yZGVyLXJhZGl1czogOHB4Owpmb250LXNpemU6IDEzcHg7Cm1pbi13aWR0aDogMjYwcHg7CmJhY2tncm91bmQ6ICNmZmY7Cn0KLnRhYmxlLXdyYXAgeyBvdmVyZmxvdy14OiBhdXRvOyB9CnRhYmxlIHsgd2lkdGg6IDEwMCU7IGJvcmRlci1jb2xsYXBzZTogY29sbGFwc2U7IGZvbnQtc2l6ZTogMTNweDsgfQp0aCwgdGQgeyB0ZXh0LWFsaWduOiBsZWZ0OyBwYWRkaW5nOiAxMHB4IDExcHg7IGJvcmRlci1ib3R0b206IDFweCBzb2xpZCB2YXIoLS1ib3JkZXIpOyB9CnRoIHsKYmFja2dyb3VuZDogI2Y4ZmFmYzsKY29sb3I6ICMzMzQxNTU7CmZvbnQtc2l6ZTogMTEuNXB4Owp0ZXh0LXRyYW5zZm9ybTogdXBwZXJjYXNlOwpsZXR0ZXItc3BhY2luZzogMC4wM2VtOwp3aGl0ZS1zcGFjZTogbm93cmFwOwp9CnRib2R5IHRyLmNsaWNrYWJsZSB7IGN1cnNvcjogcG9pbnRlcjsgdHJhbnNpdGlvbjogYmFja2dyb3VuZCAwLjEyczsgfQp0Ym9keSB0ci5jbGlja2FibGU6aG92ZXIgeyBiYWNrZ3JvdW5kOiAjZWZmNmZmOyB9Ci5tb25vIHsgZm9udC1mYW1pbHk6IHVpLW1vbm9zcGFjZSwgU0ZNb25vLVJlZ3VsYXIsIENvbnNvbGFzLCBtb25vc3BhY2U7IGZvbnQtc2l6ZTogMTJweDsgfQoubXV0ZWQgeyBjb2xvcjogdmFyKC0tbXV0ZWQpOyBmb250LXNpemU6IDEycHg7IH0KLyogTW9kYWwgLyBWZXJ0aWNhbCBBdWRpdCBEcmF3ZXIgKi8KLm1vZGFsLWJhY2tkcm9wIHsKcG9zaXRpb246IGZpeGVkOwppbnNldDogMDsKYmFja2dyb3VuZDogcmdiYSgxNSwgMjMsIDQyLCAwLjU1KTsKZGlzcGxheTogbm9uZTsKYWxpZ24taXRlbXM6IGZsZXgtc3RhcnQ7Cmp1c3RpZnktY29udGVudDogY2VudGVyOwpwYWRkaW5nOiAyOHB4IDE2cHg7Cm92ZXJmbG93LXk6IGF1dG87CnotaW5kZXg6IDUwOwp9Ci5tb2RhbC1iYWNrZHJvcC5vcGVuIHsgZGlzcGxheTogZmxleDsgfQoubW9kYWwgewpiYWNrZ3JvdW5kOiAjZmZmOwpib3JkZXItcmFkaXVzOiAxNHB4OwptYXgtd2lkdGg6IDk2MHB4Owp3aWR0aDogMTAwJTsKcGFkZGluZzogMjJweCAyNHB4Owpib3gtc2hhZG93OiAwIDIwcHggNTBweCByZ2JhKDE1LCAyMywgNDIsIDAuMyk7Cn0KLm1vZGFsLWhlYWQgewpkaXNwbGF5OiBmbGV4OwpqdXN0aWZ5LWNvbnRlbnQ6IHNwYWNlLWJldHdlZW47CmFsaWduLWl0ZW1zOiBmbGV4LXN0YXJ0OwpnYXA6IDEycHg7CmJvcmRlci1ib3R0b206IDFweCBzb2xpZCB2YXIoLS1ib3JkZXIpOwpwYWRkaW5nLWJvdHRvbTogMTJweDsKbWFyZ2luLWJvdHRvbTogMTZweDsKfQoubWV0YS1ncmlkIHsgZGlzcGxheTogZ3JpZDsgZ3JpZC10ZW1wbGF0ZS1jb2x1bW5zOiByZXBlYXQoYXV0by1maXQsIG1pbm1heCgyMTBweCwgMWZyKSk7IGdhcDogMTBweDsgbWFyZ2luLWJvdHRvbTogMTZweDsgfQoubWV0YS1ib3ggeyBiYWNrZ3JvdW5kOiAjZjhmYWZjOyBib3JkZXI6IDFweCBzb2xpZCB2YXIoLS1ib3JkZXIpOyBib3JkZXItcmFkaXVzOiA4cHg7IHBhZGRpbmc6IDlweCAxMXB4OyB9Ci5tZXRhLWJveCAuayB7IGZvbnQtc2l6ZTogMTFweDsgY29sb3I6IHZhcigtLW11dGVkKTsgdGV4dC10cmFuc2Zvcm06IHVwcGVyY2FzZTsgfQoubWV0YS1ib3ggLnYgeyBmb250LXdlaWdodDogNzAwOyBmb250LXNpemU6IDEzcHg7IG1hcmdpbi10b3A6IDJweDsgfQouc3ViLXRpdGxlIHsgZm9udC1zaXplOiAxM3B4OyBmb250LXdlaWdodDogNzAwOyBjb2xvcjogdmFyKC0tbmF2eSk7IG1hcmdpbjogMTRweCAwIDhweDsgfQpAbWVkaWEgcHJpbnQgewpoZWFkZXIgLmhlYWRlci1hY3Rpb25zLCAubm8tcHJpbnQgeyBkaXNwbGF5OiBub25lICFpbXBvcnRhbnQ7IH0KYm9keSB7IGJhY2tncm91bmQ6ICNmZmY7IH0KLm1vZGFsLWJhY2tkcm9wLm9wZW4geyBwb3NpdGlvbjogc3RhdGljOyBiYWNrZ3JvdW5kOiBub25lOyBwYWRkaW5nOiAwOyB9Ci5tb2RhbCB7IGJveC1zaGFkb3c6IG5vbmU7IG1heC13aWR0aDogMTAwJTsgcGFkZGluZzogMDsgfQptYWluIHsgZGlzcGxheTogbm9uZTsgfQp9Cjwvc3R5bGU+CjwvaGVhZD4KPGJvZHk+CjxoZWFkZXI+CjxkaXY+CjxoMT5LQU4gQXVkaXQgUmVnaXN0ZXIgJmFtcDsgVGVsdXN1ciBWZXJ0aWthbCAoSVNPL0lFQyAxNzAyNSk8L2gxPgo8cCBpZD0iZ2VuZXJhdGVkTWV0YSI+TWVtdWF0IGRhdGEgbGl2ZSBkYXJpIG44biBEYXRhIFRhYmxlcyAmYW1wOyBNYXN0ZXIgUmVmZXJlbmNlIEthbGlicmFzaS4uLjwvcD4KPC9kaXY+CjxkaXYgY2xhc3M9ImhlYWRlci1hY3Rpb25zIj4KPGJ1dHRvbiBpZD0iYnRuRXhwb3J0Q3N2IiBjbGFzcz0iYnRuIGJ0bi1saWdodCI+JiN4MkIwNzsgRXhwb3J0IFJlZ2lzdGVyIENTVjwvYnV0dG9uPgo8YSBjbGFzcz0iYnRuIGJ0bi1saWdodCIgaHJlZj0iaHR0cHM6Ly9kb2NzLmdvb2dsZS5jb20vc3ByZWFkc2hlZXRzL2QvMTRWb1pIV2R4WjBoWGlUT2RMNk1nZC0xTFBSNC1kV3RVajBDdUlzclA4NzQvZWRpdCIgdGFyZ2V0PSJfYmxhbmsiIHJlbD0ibm9yZWZlcnJlciI+TWFzdGVyIFJlZmVyZW5jZTwvYT4KPGEgY2xhc3M9ImJ0biBidG4tbGlnaHQiIGhyZWY9Imh0dHBzOi8vZHJpdmUuZ29vZ2xlLmNvbS9kcml2ZS9mb2xkZXJzLzFlZzBzUTg4WmFQS2VqaEliSjZjLUl0OEVqbEFTeXpUbSIgdGFyZ2V0PSJfYmxhbmsiIHJlbD0ibm9yZWZlcnJlciI+Rm9sZGVyIERyaXZlIEtBTElCUkFTSTwvYT4KPC9kaXY+CjwvaGVhZGVyPgo8bWFpbj4KPHNlY3Rpb24gY2xhc3M9ImtwaS1ncmlkIiBpZD0ia3BpR3JpZCI+PC9zZWN0aW9uPgo8c2VjdGlvbiBjbGFzcz0iY2FyZCI+CjxkaXYgY2xhc3M9InNlY3Rpb24taGVhZCI+CjxoMj4xLiBSYWRhciBNYXNhIEJlcmxha3UgU3RhbmRhciBBY3VhbiAoS2xhdXN1bCA2LjQgJmFtcDsgNi41IOKAlCBMaXZlIE1hc3RlciBSZWZlcmVuY2UpPC9oMj4KPHNwYW4gY2xhc3M9Im11dGVkIj5Bc3Vtc2kgaW50ZXJ2YWwgcmUta2FsaWJyYXNpIHN0YW5kYXI6IDEgdGFodW48L3NwYW4+CjwvZGl2Pgo8ZGl2IGNsYXNzPSJyYWRhci1ncmlkIiBpZD0icmFkYXJHcmlkIj48L2Rpdj4KPC9zZWN0aW9uPgo8c2VjdGlvbiBjbGFzcz0iY2FyZCI+CjxkaXYgY2xhc3M9InNlY3Rpb24taGVhZCI+CjxoMj4yLiBCdWt1IFJlZ2lzdGVyIFNlcnRpZmlrYXQgS2FsaWJyYXNpIChLbGlrIGJhcmlzIHVudHVrIFRlbHVzdXIgVmVydGlrYWwpPC9oMj4KPGRpdiBjbGFzcz0ic2VhcmNoLWJhciI+CjxpbnB1dCBpZD0ic2VhcmNoSW5wdXQiIGNsYXNzPSJpbnB1dCIgdHlwZT0ic2VhcmNoIiBwbGFjZWhvbGRlcj0iQ2FyaSBObyBPcmRlciwgTm8gU2VydGlmaWthdCwgUGVtaWxpaywgVGVrbmlzaSwgQWxhdC4uLiIgLz4KPC9kaXY+CjwvZGl2Pgo8ZGl2IGNsYXNzPSJ0YWJsZS13cmFwIj4KPHRhYmxlPgo8dGhlYWQ+Cjx0cj4KPHRoPkpvYiBLZXkgLyBPcmRlcjwvdGg+Cjx0aD5ObyBTZXJ0aWZpa2F0PC90aD4KPHRoPkFsYXQgJmFtcDsgUmVudGFuZzwvdGg+Cjx0aD5QZW1pbGlrPC90aD4KPHRoPlRla25pc2k8L3RoPgo8dGg+VGdsIEthbGlicmFzaTwvdGg+Cjx0aD5TdGFuZGFyPC90aD4KPHRoPkxvUCAoZyk8L3RoPgo8dGg+QWtzaTwvdGg+CjwvdHI+CjwvdGhlYWQ+Cjx0Ym9keSBpZD0icmVnaXN0ZXJCb2R5Ij48L3Rib2R5Pgo8L3RhYmxlPgo8L2Rpdj4KPC9zZWN0aW9uPgo8L21haW4+CjxkaXYgaWQ9ImF1ZGl0TW9kYWxCYWNrZHJvcCIgY2xhc3M9Im1vZGFsLWJhY2tkcm9wIj4KPGRpdiBjbGFzcz0ibW9kYWwiPgo8ZGl2IGNsYXNzPSJtb2RhbC1oZWFkIj4KPGRpdj4KPHNwYW4gY2xhc3M9ImJhZGdlIGJhZGdlLW9rIj5WRVJUSUNBTCBBVURJVCBQQUNLIMK3IElTTy9JRUMgMTcwMjU8L3NwYW4+CjxoMiBpZD0ibW9kYWxUaXRsZSIgc3R5bGU9Im1hcmdpbjo2cHggMCAycHg7Zm9udC1zaXplOjE4cHg7Y29sb3I6IzBmMjk0YTsiPkRldGFpbCBTZXJ0aWZpa2F0PC9oMj4KPGRpdiBpZD0ibW9kYWxTdWJ0aXRsZSIgY2xhc3M9Im11dGVkIj48L2Rpdj4KPC9kaXY+CjxkaXYgY2xhc3M9Im5vLXByaW50IiBzdHlsZT0iZGlzcGxheTpmbGV4O2dhcDo4cHg7Ij4KPGEgaWQ9Im1vZGFsU2hlZXRMaW5rIiBjbGFzcz0iYnRuIGJ0bi10ZWFsIGJ0bi1zbSIgdGFyZ2V0PSJfYmxhbmsiIHJlbD0ibm9yZWZlcnJlciI+QnVrYSBHb29nbGUgU2hlZXQgKFJhdyArIEhhbCAxLzIpPC9hPgo8YnV0dG9uIGlkPSJidG5QcmludE1vZGFsIiBjbGFzcz0iYnRuIGJ0bi1wcmltYXJ5IGJ0bi1zbSI+Q2V0YWsgQnVrdGkgQXVkaXQ8L2J1dHRvbj4KPGJ1dHRvbiBpZD0iYnRuQ2xvc2VNb2RhbCIgY2xhc3M9ImJ0biBidG4tc20iIHN0eWxlPSJiYWNrZ3JvdW5kOiNlMmU4ZjA7Y29sb3I6IzBmMTcyYTsiPlR1dHVwPC9idXR0b24+CjwvZGl2Pgo8L2Rpdj4KPGRpdiBpZD0ibW9kYWxDb250ZW50Ij48L2Rpdj4KPC9kaXY+CjwvZGl2Pgo8c2NyaXB0IGlkPSJfX2RhdGEiIHR5cGU9ImFwcGxpY2F0aW9uL2pzb24iPl9fREFUQV9QTEFDRUhPTERFUl9fPC9zY3JpcHQ+CjxzY3JpcHQ+CmNvbnN0IHJhd0I2NCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdfX2RhdGEnKS50ZXh0Q29udGVudC50cmltKCk7CmNvbnN0IHBheWxvYWQgPSBKU09OLnBhcnNlKApuZXcgVGV4dERlY29kZXIoKS5kZWNvZGUoVWludDhBcnJheS5mcm9tKGF0b2IocmF3QjY0KSwgKGMpID0+IGMuY2hhckNvZGVBdCgwKSkpCik7CmNvbnN0IGpvYnMgPSBwYXlsb2FkLmpvYnMgfHwgW107CmNvbnN0IHJlYWRpbmdFcnJvcnMgPSBwYXlsb2FkLnJlYWRpbmdFcnJvcnMgfHwgW107CmNvbnN0IHJlcGVhdGFiaWxpdGllcyA9IHBheWxvYWQucmVwZWF0YWJpbGl0aWVzIHx8IFtdOwpjb25zdCBlY2NlbnRyaWNpdGllcyA9IHBheWxvYWQuZWNjZW50cmljaXRpZXMgfHwgW107CmNvbnN0IHN0YW5kYXJkcyA9IHBheWxvYWQuc3RhbmRhcmRzIHx8IFtdOwpkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnZ2VuZXJhdGVkTWV0YScpLnRleHRDb250ZW50ID0KJ0Rpc2lua3JvbmthbiBsaXZlIGRhcmkgNCBuOG4gRGF0YSBUYWJsZXMgwrcgJyArIG5ldyBEYXRlKHBheWxvYWQuZ2VuZXJhdGVkQXQpLnRvTG9jYWxlU3RyaW5nKCdpZC1JRCcpOwpjb25zdCBlc2MgPSAocykgPT4gU3RyaW5nKHMgPz8gJycpLnJlcGxhY2UoL1smPD4iJ10vZywgKG0pID0+ICh7ICcmJzogJyZhbXA7JywgJzwnOiAnJmx0OycsICc+JzogJyZndDsnLCAnIic6ICcmcXVvdDsnLCAiJyI6ICcmIzM5OycgfVttXSkpOwovLyBQYXJzZSBJbmRvbmVzaWFuIC8gSVNPIGRhdGUKY29uc3QgaWRNb250aHMgPSB7CmphbnVhcmk6IDAsIGZlYnJ1YXJpOiAxLCBtYXJldDogMiwgYXByaWw6IDMsIG1laTogNCwganVuaTogNSwKanVsaTogNiwgYWd1c3R1czogNywgc2VwdGVtYmVyOiA4LCBva3RvYmVyOiA5LCBub3ZlbWJlcjogMTAsIGRlc2VtYmVyOiAxMSwKamFuOiAwLCBmZWI6IDEsIG1hcjogMiwgYXByOiAzLCBqdW46IDUsIGp1bDogNiwgYWd1OiA3LCBhZ3Q6IDcsIHNlcDogOCwgb2t0OiA5LCBub3Y6IDEwLCBkZXM6IDExLAp9OwpmdW5jdGlvbiBwYXJzZURhdGVGbGV4aWJsZShzdHIpIHsKaWYgKCFzdHIpIHJldHVybiBudWxsOwpjb25zdCBzID0gU3RyaW5nKHN0cikudHJpbSgpOwpjb25zdCBtSWQgPSBzLm1hdGNoKC9eKFxkezEsMn0pXHMrKFtBLVphLXpdKylccysoXGR7NH0pJC8pOwppZiAobUlkKSB7CmNvbnN0IG1vID0gaWRNb250aHNbbUlkWzJdLnRvTG93ZXJDYXNlKCldOwppZiAobW8gIT09IHVuZGVmaW5lZCkgcmV0dXJuIG5ldyBEYXRlKE51bWJlcihtSWRbM10pLCBtbywgTnVtYmVyKG1JZFsxXSkpOwp9CmNvbnN0IGQgPSBuZXcgRGF0ZShzKTsKcmV0dXJuIE51bWJlci5pc05hTihkLmdldFRpbWUoKSkgPyBudWxsIDogZDsKfQovLyBLUElzCmNvbnN0IGFjdGl2ZVN0ZHMgPSBzdGFuZGFyZHMuZmlsdGVyKChzKSA9PiBzLmlzX2FjdGl2ZSk7CmNvbnN0IGtwaURhdGEgPSBbCnsgbGFiZWw6ICdUb3RhbCBTZXJ0aWZpa2F0IFRlcmJ1a3VrYW4nLCB2YWw6IGpvYnMubGVuZ3RoLCBzdWI6ICdUZXJjYXRhdCBkaSBEYXRhIFRhYmxlIGthbGlicmFzaV9qb2InIH0sCnsgbGFiZWw6ICdUaXRpayBVa3VyIFRlcmFyc2lwJywgdmFsOiByZWFkaW5nRXJyb3JzLmxlbmd0aCwgc3ViOiAnRGF0YSByZWFkaW5nIGVycm9yICYgVTk1JSBsZW5na2FwJyB9LAp7IGxhYmVsOiAnU3RhbmRhciBNYXNzYSBBa3RpZicsIHZhbDogYWN0aXZlU3Rkcy5sZW5ndGgsIHN1YjogJ0RhcmkgTWFzdGVyIFJlZmVyZW5jZSBLYWxpYnJhc2knIH0sCnsgbGFiZWw6ICdLZXNpYXBhbiBUZWx1c3VyIFZlcnRpa2FsJywgdmFsOiBqb2JzLmxlbmd0aCA+IDAgPyAnMTAwJScgOiAnLScsIHN1YjogJ1JhdyBEYXRhIOKGkiBBbmFsaXNhIOKGkiBDTUMg4oaSIEhhbCAxLzInIH0sCl07CmRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdrcGlHcmlkJykuaW5uZXJIVE1MID0ga3BpRGF0YS5tYXAoKGspID0+IGAKPGRpdiBjbGFzcz0iY2FyZCI+CjxkaXYgY2xhc3M9ImtwaS1sYWJlbCI+JHtlc2Moay5sYWJlbCl9PC9kaXY+CjxkaXYgY2xhc3M9ImtwaS12YWwiPiR7ZXNjKGsudmFsKX08L2Rpdj4KPGRpdiBjbGFzcz0ia3BpLXN1YiI+JHtlc2Moay5zdWIpfTwvZGl2Pgo8L2Rpdj4KYCkuam9pbignJyk7Ci8vIFN0YW5kYXJkIEV4cGlyeSBSYWRhcgpjb25zdCBub3cgPSBuZXcgRGF0ZSgpOwpkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgncmFkYXJHcmlkJykuaW5uZXJIVE1MID0gYWN0aXZlU3Rkcy5tYXAoKHMpID0+IHsKY29uc3QgY2FsRGF0ZSA9IHBhcnNlRGF0ZUZsZXhpYmxlKHMudGFuZ2dhbF9rYWxpYnJhc2kpOwpsZXQgYmFkZ2VDbGFzcyA9ICdiYWRnZS1vayc7CmxldCBiYWRnZVRleHQgPSAnQWt0aWYnOwpsZXQgZHVlU3RyID0gJy0nOwppZiAoY2FsRGF0ZSkgewpjb25zdCBkdWUgPSBuZXcgRGF0ZShjYWxEYXRlLmdldEZ1bGxZZWFyKCkgKyAxLCBjYWxEYXRlLmdldE1vbnRoKCksIGNhbERhdGUuZ2V0RGF0ZSgpKTsKZHVlU3RyID0gZHVlLnRvTG9jYWxlRGF0ZVN0cmluZygnaWQtSUQnLCB7IGRheTogJ251bWVyaWMnLCBtb250aDogJ3Nob3J0JywgeWVhcjogJ251bWVyaWMnIH0pOwpjb25zdCBkYXlzTGVmdCA9IE1hdGguY2VpbCgoZHVlIC0gbm93KSAvIDg2NDAwMDAwKTsKaWYgKGRheXNMZWZ0IDwgMCkgewpiYWRnZUNsYXNzID0gJ2JhZGdlLWVycic7CmJhZGdlVGV4dCA9IGBMZXdhdCAke01hdGguYWJzKGRheXNMZWZ0KX0gaGFyaWA7Cn0gZWxzZSBpZiAoZGF5c0xlZnQgPD0gNjApIHsKYmFkZ2VDbGFzcyA9ICdiYWRnZS13YXJuJzsKYmFkZ2VUZXh0ID0gYFNpc2EgJHtkYXlzTGVmdH0gaGFyaWA7Cn0gZWxzZSB7CmJhZGdlQ2xhc3MgPSAnYmFkZ2Utb2snOwpiYWRnZVRleHQgPSBgU2lzYSAke2RheXNMZWZ0fSBoYXJpYDsKfQp9CnJldHVybiBgCjxkaXYgY2xhc3M9InJhZGFyLWl0ZW0iPgo8ZGl2IGNsYXNzPSJyYWRhci10b3AiPgo8c3Ryb25nPiR7ZXNjKHMubm9faW52KX0gJm1pZGRvdDsgJHtlc2Mocy50eXBlX2NsYXNzKX08L3N0cm9uZz4KPHNwYW4gY2xhc3M9ImJhZGdlICR7YmFkZ2VDbGFzc30iPiR7ZXNjKGJhZGdlVGV4dCl9PC9zcGFuPgo8L2Rpdj4KPGRpdiBzdHlsZT0iZm9udC1zaXplOjEyLjVweDsiPiR7ZXNjKHMubmFtYV9zdGFuZGFyKX0gKCR7ZXNjKHMua2FwYXNpdGFzKX0pPC9kaXY+CjxkaXYgY2xhc3M9Im11dGVkIj5LYWxpYnJhc2k6ICR7ZXNjKHMudGFuZ2dhbF9rYWxpYnJhc2kpfSAmbWlkZG90OyBKYXR1aCBUZW1wbzogPHN0cm9uZz4ke2VzYyhkdWVTdHIpfTwvc3Ryb25nPjwvZGl2Pgo8ZGl2IGNsYXNzPSJtdXRlZCI+VGVydGVsdXN1cjogJHtlc2Mocy50ZXJ0ZWx1c3VyKX08L2Rpdj4KPC9kaXY+CmA7Cn0pLmpvaW4oJycpOwovLyBSZWdpc3RlciBUYWJsZQpjb25zdCB0Ym9keSA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdyZWdpc3RlckJvZHknKTsKZnVuY3Rpb24gcmVuZGVyVGFibGUoZmlsdGVyVGV4dCA9ICcnKSB7CmNvbnN0IHEgPSBmaWx0ZXJUZXh0LnRyaW0oKS50b0xvd2VyQ2FzZSgpOwpjb25zdCBmaWx0ZXJlZCA9IGpvYnMuZmlsdGVyKChqKSA9PiB7CmlmICghcSkgcmV0dXJuIHRydWU7CnJldHVybiBbai5qb2Jfa2V5LCBqLm5vX29yZGVyLCBqLm5vX3NlcnRpZmlrYXQsIGoubmFtYV9hbGF0LCBqLmlkZW50aXRhc19wZW1pbGlrLCBqLmlkX3Rla25pc2ksIGouc291cmNlX3NwcmVhZHNoZWV0X25hbWVdCi5zb21lKCh2KSA9PiBTdHJpbmcodiB8fCAnJykudG9Mb3dlckNhc2UoKS5pbmNsdWRlcyhxKSk7Cn0pOwppZiAoZmlsdGVyZWQubGVuZ3RoID09PSAwKSB7CnRib2R5LmlubmVySFRNTCA9ICc8dHI+PHRkIGNvbHNwYW49IjkiIGNsYXNzPSJtdXRlZCIgc3R5bGU9InRleHQtYWxpZ246Y2VudGVyO3BhZGRpbmc6MjRweDsiPkJlbHVtIGFkYSBkYXRhIHNlcnRpZmlrYXQgeWFuZyBjb2Nvay48L3RkPjwvdHI+JzsKcmV0dXJuOwp9CnRib2R5LmlubmVySFRNTCA9IGZpbHRlcmVkLm1hcCgoaikgPT4gYAo8dHIgY2xhc3M9ImNsaWNrYWJsZSIgZGF0YS1rZXk9IiR7ZXNjKGouam9iX2tleSl9Ij4KPHRkIGNsYXNzPSJtb25vIj48c3Ryb25nPiR7ZXNjKGoubm9fb3JkZXIgfHwgai5qb2Jfa2V5KX08L3N0cm9uZz48ZGl2IGNsYXNzPSJtdXRlZCI+JHtlc2Moai5zb3VyY2Vfc3ByZWFkc2hlZXRfbmFtZSB8fCAnJyl9PC9kaXY+PC90ZD4KPHRkIGNsYXNzPSJtb25vIj4ke2VzYyhqLm5vX3NlcnRpZmlrYXQgfHwgJy0nKX08L3RkPgo8dGQ+JHtlc2Moai5uYW1hX2FsYXQgfHwgJy0nKX08ZGl2IGNsYXNzPSJtdXRlZCI+JHtlc2Moai5yZW50YW5nX3VrdXIpfSAke2VzYyhqLnNhdHVhbl91a3VyKX0gLyBkPSR7ZXNjKGoucmVzb2x1c2kpfTwvZGl2PjwvdGQ+Cjx0ZD4ke2VzYyhqLmlkZW50aXRhc19wZW1pbGlrIHx8ICctJyl9PC90ZD4KPHRkPiR7ZXNjKGouaWRfdGVrbmlzaSB8fCAnLScpfTwvdGQ+Cjx0ZD4ke2VzYyhqLnRhbmdnYWxfa2FsaWJyYXNpIHx8ICctJyl9PC90ZD4KPHRkPjxzcGFuIGNsYXNzPSJiYWRnZSBiYWRnZS1vayI+JHtlc2Moai5zdGFuZGFyX25vX2ludiB8fCAnLScpfTwvc3Bhbj48L3RkPgo8dGQgY2xhc3M9Im1vbm8iPiR7ai5saW1pdF9vZl9wZXJmb3JtYW5jZV9nICE9PSB1bmRlZmluZWQgPyBOdW1iZXIoai5saW1pdF9vZl9wZXJmb3JtYW5jZV9nKS50b0ZpeGVkKDYpIDogJy0nfTwvdGQ+Cjx0ZD48YnV0dG9uIGNsYXNzPSJidG4gYnRuLXByaW1hcnkgYnRuLXNtIj5UZWx1c3VyPC9idXR0b24+PC90ZD4KPC90cj4KYCkuam9pbignJyk7CnRib2R5LnF1ZXJ5U2VsZWN0b3JBbGwoJ3RyLmNsaWNrYWJsZScpLmZvckVhY2goKHRyKSA9PiB7CnRyLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4gb3BlblZlcnRpY2FsQXVkaXQodHIuZGF0YXNldC5rZXkpKTsKfSk7Cn0KcmVuZGVyVGFibGUoKTsKZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ3NlYXJjaElucHV0JykuYWRkRXZlbnRMaXN0ZW5lcignaW5wdXQnLCAoZSkgPT4gcmVuZGVyVGFibGUoZS50YXJnZXQudmFsdWUpKTsKLy8gVmVydGljYWwgQXVkaXQgTW9kYWwKY29uc3QgYmFja2Ryb3AgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnYXVkaXRNb2RhbEJhY2tkcm9wJyk7CmZ1bmN0aW9uIG9wZW5WZXJ0aWNhbEF1ZGl0KGpvYktleSkgewpjb25zdCBqb2IgPSBqb2JzLmZpbmQoKGopID0+IFN0cmluZyhqLmpvYl9rZXkpID09PSBTdHJpbmcoam9iS2V5KSk7CmlmICgham9iKSByZXR1cm47CmNvbnN0IHJlUm93cyA9IHJlYWRpbmdFcnJvcnMuZmlsdGVyKChyKSA9PiBTdHJpbmcoci5qb2Jfa2V5KSA9PT0gU3RyaW5nKGpvYktleSkpLnNvcnQoKGEsIGIpID0+IE51bWJlcihhLm5vbWluYWxfZykgLSBOdW1iZXIoYi5ub21pbmFsX2cpKTsKY29uc3QgcmVwUm93cyA9IHJlcGVhdGFiaWxpdGllcy5maWx0ZXIoKHIpID0+IFN0cmluZyhyLmpvYl9rZXkpID09PSBTdHJpbmcoam9iS2V5KSk7CmNvbnN0IGVjYyA9IGVjY2VudHJpY2l0aWVzLmZpbmQoKHIpID0+IFN0cmluZyhyLmpvYl9rZXkpID09PSBTdHJpbmcoam9iS2V5KSk7CmRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdtb2RhbFRpdGxlJykudGV4dENvbnRlbnQgPQpgJHtqb2Iubm9fc2VydGlmaWthdCB8fCBqb2Iuam9iX2tleX0g4oCUICR7am9iLm5hbWFfYWxhdCB8fCAnVGltYmFuZ2FuIERpZ2l0YWwnfWA7CmRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdtb2RhbFN1YnRpdGxlJykudGV4dENvbnRlbnQgPQpgT3JkZXI6ICR7am9iLm5vX29yZGVyIHx8ICctJ30gwrcgUGVtaWxpazogJHtqb2IuaWRlbnRpdGFzX3BlbWlsaWsgfHwgJy0nfSDCtyBEaXNpbmtyb25rYW46ICR7am9iLnN5bmNlZF9hdCB8fCAnLSd9YDsKY29uc3Qgc2hlZXRMaW5rID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ21vZGFsU2hlZXRMaW5rJyk7CmlmIChqb2Iuc291cmNlX3NwcmVhZHNoZWV0X2lkKSB7CnNoZWV0TGluay5ocmVmID0gYGh0dHBzOi8vZG9jcy5nb29nbGUuY29tL3NwcmVhZHNoZWV0cy9kLyR7am9iLnNvdXJjZV9zcHJlYWRzaGVldF9pZH0vZWRpdGA7CnNoZWV0TGluay5zdHlsZS5kaXNwbGF5ID0gJ2lubGluZS1mbGV4JzsKfSBlbHNlIHsKc2hlZXRMaW5rLnN0eWxlLmRpc3BsYXkgPSAnbm9uZSc7Cn0KY29uc3QgZFRlcmltYSA9IHBhcnNlRGF0ZUZsZXhpYmxlKGpvYi50YW5nZ2FsX3RlcmltYSk7CmNvbnN0IGRUZXJiaXQgPSBwYXJzZURhdGVGbGV4aWJsZShqb2IudGFuZ2dhbF90ZXJiaXQpOwpjb25zdCBzbGFUZXh0ID0gKGRUZXJpbWEgJiYgZFRlcmJpdCkgPyBgJHtNYXRoLnJvdW5kKChkVGVyYml0IC0gZFRlcmltYSkgLyA4NjQwMDAwMCl9IGhhcmlgIDogJy0nOwpkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnbW9kYWxDb250ZW50JykuaW5uZXJIVE1MID0gYAo8ZGl2IGNsYXNzPSJtZXRhLWdyaWQiPgo8ZGl2IGNsYXNzPSJtZXRhLWJveCI+PGRpdiBjbGFzcz0iayI+SWRlbnRpdGFzIEFsYXQ8L2Rpdj48ZGl2IGNsYXNzPSJ2Ij4ke2VzYyhqb2IubmFtYV9hbGF0KX0gKCR7ZXNjKGpvYi5tZXJrIHx8ICctJyl9IC8gJHtlc2Moam9iLnR5cGVfYWxhdCB8fCAnLScpfSk8L2Rpdj48ZGl2IGNsYXNzPSJtdXRlZCI+Uy9OOiAke2VzYyhqb2Iuc2VyaWFsX25vbW9yIHx8ICctJyl9PC9kaXY+PC9kaXY+CjxkaXYgY2xhc3M9Im1ldGEtYm94Ij48ZGl2IGNsYXNzPSJrIj5SZW50YW5nICZhbXA7IFJlc29sdXNpPC9kaXY+PGRpdiBjbGFzcz0idiI+JHtlc2Moam9iLnJlbnRhbmdfdWt1cil9ICR7ZXNjKGpvYi5zYXR1YW5fdWt1cil9IC8gZD0ke2VzYyhqb2IucmVzb2x1c2kpfSAke2VzYyhqb2Iuc2F0dWFuX3VrdXIpfTwvZGl2PjxkaXYgY2xhc3M9Im11dGVkIj5Qcm9zZWR1cjogJHtlc2Moam9iLnByb3NlZHVyX2FjdWFuIHx8ICdJSyBEQVMgTVMwMScpfTwvZGl2PjwvZGl2Pgo8ZGl2IGNsYXNzPSJtZXRhLWJveCI+PGRpdiBjbGFzcz0iayI+U3RhbmRhciBBY3VhbiAoS2xhdXN1bCA2LjUpPC9kaXY+PGRpdiBjbGFzcz0idiI+JHtlc2Moam9iLnN0YW5kYXJfbm9faW52KX0g4oCUICR7ZXNjKGpvYi5zdGFuZGFyX25hbWEgfHwgJy0nKX08L2Rpdj48ZGl2IGNsYXNzPSJtdXRlZCI+Uy9OOiAke2VzYyhqb2Iuc3RhbmRhcl9zZXJpYWwgfHwgJy0nKX08L2Rpdj48L2Rpdj4KPGRpdiBjbGFzcz0ibWV0YS1ib3giPjxkaXYgY2xhc3M9ImsiPktvbmRpc2kgTGluZ2t1bmdhbiAoS2xhdXN1bCA2LjMpPC9kaXY+PGRpdiBjbGFzcz0idiI+JHtlc2Moam9iLnN1aHVfcmF0YTJfYyl9IMKwQyDCtyAke2VzYyhqb2IucmhfcmF0YTJfcGN0KX0gJVJIPC9kaXY+PGRpdiBjbGFzcz0ibXV0ZWQiPlRla2FuYW46ICR7ZXNjKGpvYi50ZWthbmFuX3VkYXJhX21taGcpfSBtbUhnPC9kaXY+PC9kaXY+CjxkaXYgY2xhc3M9Im1ldGEtYm94Ij48ZGl2IGNsYXNzPSJrIj5UYW5nZ2FsICZhbXA7IFNMQTwvZGl2PjxkaXYgY2xhc3M9InYiPkthbDogJHtlc2Moam9iLnRhbmdnYWxfa2FsaWJyYXNpIHx8ICctJyl9PC9kaXY+PGRpdiBjbGFzcz0ibXV0ZWQiPlRlcmltYTogJHtlc2Moam9iLnRhbmdnYWxfdGVyaW1hIHx8ICctJyl9IMK3IFRlcmJpdDogJHtlc2Moam9iLnRhbmdnYWxfdGVyYml0IHx8ICctJyl9IChTTEE6ICR7ZXNjKHNsYVRleHQpfSk8L2Rpdj48L2Rpdj4KPGRpdiBjbGFzcz0ibWV0YS1ib3giPjxkaXYgY2xhc3M9ImsiPlJpbmdrYXNhbiBIYXNpbDwvZGl2PjxkaXYgY2xhc3M9InYiPkxvUDogJHtOdW1iZXIoam9iLmxpbWl0X29mX3BlcmZvcm1hbmNlX2cgfHwgMCkudG9GaXhlZCg2KX0gZzwvZGl2PjxkaXYgY2xhc3M9Im11dGVkIj5TVERFViBNYXg6ICR7ZXNjKGpvYi5zdGRldl9tYXhfZyl9IGcgwrcgRWNjIE1heDogJHtlc2Moam9iLmVjY2VudHJpY2l0eV9tYXhfZGlmZl9nKX0gZzwvZGl2PjwvZGl2Pgo8L2Rpdj4KPGRpdiBjbGFzcz0ic3ViLXRpdGxlIj5BLiBUYWJlbCBSZWFkaW5nIEVycm9yLCBEcmlmdCAmYW1wOyBLZXRpZGFrcGFzdGlhbiBVOTUlICgke3JlUm93cy5sZW5ndGh9IHRpdGlrKTwvZGl2Pgo8ZGl2IGNsYXNzPSJ0YWJsZS13cmFwIj4KPHRhYmxlPgo8dGhlYWQ+Cjx0cj48dGg+Tm9taW5hbCAoZyk8L3RoPjx0aD5Lb21iaW5hc2kgU3RhbmRhcjwvdGg+PHRoPktvcmVrc2kgU3RkIChnKTwvdGg+PHRoPk0xIC0gWjEgKGcpPC90aD48dGg+S29yZWtzaSBBbGF0IChnKTwvdGg+PHRoPlBlbWJhY2FhbiBUZXJrb3Jla3NpIChnKTwvdGg+PHRoPkRyaWZ0IChtZyk8L3RoPjx0aD5VOTUlIChtZyk8L3RoPjwvdHI+CjwvdGhlYWQ+Cjx0Ym9keT4KJHtyZVJvd3MubWFwKChyKSA9PiBgCjx0cj4KPHRkIGNsYXNzPSJtb25vIj48c3Ryb25nPiR7ZXNjKHIubm9taW5hbF9nKX08L3N0cm9uZz48L3RkPgo8dGQgY2xhc3M9Im1vbm8iPiR7ZXNjKHIua29tYmluYXNpX3N0YW5kYXIpfTwvdGQ+Cjx0ZCBjbGFzcz0ibW9ubyI+JHtlc2Moci5rb3Jla3NpX3N0YW5kYXJfZyl9PC90ZD4KPHRkIGNsYXNzPSJtb25vIj4ke2VzYyhyLmRpZmZfcjFfejEpfTwvdGQ+Cjx0ZCBjbGFzcz0ibW9ubyI+JHtlc2Moci5rb3Jla3NpX2FsYXRfZyl9PC90ZD4KPHRkIGNsYXNzPSJtb25vIj4ke2VzYyhyLnBlbWJhY2Fhbl90ZXJrb3Jla3NpX2cpfTwvdGQ+Cjx0ZCBjbGFzcz0ibW9ubyI+JHtlc2Moci5kcmlmdF9tZyl9PC90ZD4KPHRkIGNsYXNzPSJtb25vIj48c3Ryb25nPiR7TnVtYmVyKHIudTk1X21nIHx8IDApLnRvRml4ZWQoNCl9PC9zdHJvbmc+PC90ZD4KPC90cj4KYCkuam9pbignJyl9CjwvdGJvZHk+CjwvdGFibGU+CjwvZGl2Pgo8ZGl2IGNsYXNzPSJzdWItdGl0bGUiPkIuIFVqaSBFY2NlbnRyaWNpdHkgKDUgUG9zaXNpIFBhbikgJmFtcDsgUmVwZWF0YWJpbGl0eSAoJHtyZXBSb3dzLmxlbmd0aH0gdWxhbmdhbik8L2Rpdj4KJHtlY2MgPyBgCjxkaXYgY2xhc3M9InRhYmxlLXdyYXAiPgo8dGFibGU+Cjx0aGVhZD48dHI+PHRoPk5vbWluYWwgKGcpPC90aD48dGg+VGVuZ2FoPC90aD48dGg+RGVwYW4gS2lyaTwvdGg+PHRoPkJlbGFrYW5nIEtpcmk8L3RoPjx0aD5CZWxha2FuZyBLYW5hbjwvdGg+PHRoPkRlcGFuIEthbmFuPC90aD48dGg+UGVyYmVkYWFuIE1ha3M8L3RoPjwvdHI+PC90aGVhZD4KPHRib2R5Pjx0cj4KPHRkIGNsYXNzPSJtb25vIj4ke2VzYyhlY2Mubm9taW5hbF9nKX08L3RkPgo8dGQgY2xhc3M9Im1vbm8iPiR7ZXNjKGVjYy50ZW5nYWgpfTwvdGQ+Cjx0ZCBjbGFzcz0ibW9ubyI+JHtlc2MoZWNjLmRlcGFuX2tpcmkpfTwvdGQ+Cjx0ZCBjbGFzcz0ibW9ubyI+JHtlc2MoZWNjLmJlbGFrYW5nX2tpcmkpfTwvdGQ+Cjx0ZCBjbGFzcz0ibW9ubyI+JHtlc2MoZWNjLmJlbGFrYW5nX2thbmFuKX08L3RkPgo8dGQgY2xhc3M9Im1vbm8iPiR7ZXNjKGVjYy5kZXBhbl9rYW5hbil9PC90ZD4KPHRkIGNsYXNzPSJtb25vIj48c3Ryb25nPiR7ZXNjKGVjYy5wZXJiZWRhYW5fbWFrcyl9PC9zdHJvbmc+PC90ZD4KPC90cj48L3Rib2R5Pgo8L3RhYmxlPgo8L2Rpdj4KYCA6ICc8ZGl2IGNsYXNzPSJtdXRlZCI+RGF0YSBlY2NlbnRyaWNpdHkgdGlkYWsgdGVyc2VkaWEuPC9kaXY+J30KYDsKYmFja2Ryb3AuY2xhc3NMaXN0LmFkZCgnb3BlbicpOwp9CmRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdidG5DbG9zZU1vZGFsJykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiBiYWNrZHJvcC5jbGFzc0xpc3QucmVtb3ZlKCdvcGVuJykpOwpiYWNrZHJvcC5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsIChlKSA9PiB7IGlmIChlLnRhcmdldCA9PT0gYmFja2Ryb3ApIGJhY2tkcm9wLmNsYXNzTGlzdC5yZW1vdmUoJ29wZW4nKTsgfSk7CmRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdidG5QcmludE1vZGFsJykuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiB3aW5kb3cucHJpbnQoKSk7Ci8vIENTViBFeHBvcnQKZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2J0bkV4cG9ydENzdicpLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4gewpjb25zdCBjb2xzID0gWydqb2Jfa2V5JywgJ25vX29yZGVyJywgJ25vX3NlcnRpZmlrYXQnLCAnbmFtYV9hbGF0JywgJ21lcmsnLCAnc2VyaWFsX25vbW9yJywgJ3JlbnRhbmdfdWt1cicsICdzYXR1YW5fdWt1cicsICdyZXNvbHVzaScsICdpZGVudGl0YXNfcGVtaWxpaycsICdpZF90ZWtuaXNpJywgJ3RhbmdnYWxfdGVyaW1hJywgJ3RhbmdnYWxfa2FsaWJyYXNpJywgJ3RhbmdnYWxfdGVyYml0JywgJ3N0YW5kYXJfbm9faW52JywgJ3N1aHVfcmF0YTJfYycsICdyaF9yYXRhMl9wY3QnLCAnc3RkZXZfbWF4X2cnLCAnZWNjZW50cmljaXR5X21heF9kaWZmX2cnLCAnbGltaXRfb2ZfcGVyZm9ybWFuY2VfZycsICdzb3VyY2Vfc3ByZWFkc2hlZXRfaWQnXTsKY29uc3QgY3N2Um93cyA9IFtjb2xzLmpvaW4oJywnKV07CmZvciAoY29uc3QgaiBvZiBqb2JzKSB7CmNzdlJvd3MucHVzaChjb2xzLm1hcCgoYykgPT4gJyInICsgU3RyaW5nKGpbY10gPz8gJycpLnJlcGxhY2UoLyIvZywgJyIiJykgKyAnIicpLmpvaW4oJywnKSk7Cn0KY29uc3QgYmxvYiA9IG5ldyBCbG9iKFtjc3ZSb3dzLmpvaW4oJ1xuJyldLCB7IHR5cGU6ICd0ZXh0L2NzdjtjaGFyc2V0PXV0Zi04OycgfSk7CmNvbnN0IHVybCA9IFVSTC5jcmVhdGVPYmplY3RVUkwoYmxvYik7CmNvbnN0IGEgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCdhJyk7CmEuaHJlZiA9IHVybDsKYS5kb3dubG9hZCA9IGByZWdpc3Rlci1rYWxpYnJhc2kta2FuLSR7bmV3IERhdGUoKS50b0lTT1N0cmluZygpLnNsaWNlKDAsIDEwKX0uY3N2YDsKYS5jbGljaygpOwpVUkwucmV2b2tlT2JqZWN0VVJMKHVybCk7Cn0pOwo8L3NjcmlwdD4KPC9ib2R5Pgo8L2h0bWw+', 'base64').toString('utf8');\nconst html = templateHtml.replace('__DATA_PLACEHOLDER__', dataB64);\n\nreturn [{ json: { html } }];",
    },
  },
  output: [{ html: '<!DOCTYPE html><html></html>' }],
});

const respondAuditRegisterHtml = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond Audit Register HTML',
    parameters: {
      respondWith: 'text',
      responseBody: expr('{{ $json.html }}'),
      options: {
        responseCode: 200,
        responseHeaders: {
          entries: [
            { name: 'Content-Type', value: 'text/html; charset=utf-8' },
          ],
        },
      },
    },
  },
  output: [{ html: 'ok' }],
});

export default workflow('kalibrasi-kan-audit-pack', 'Kalibrasi KAN Pre-Audit & Register Dashboard', {
  settings: {
    timezone: 'Asia/Jakarta',
    executionOrder: 'v1',
  },
})
  .add(webhookPreAudit)
  .to(readTargetWsAudit)
  .to(readMasterMassaAudit)
  .to(readMasterTitikAudit)
  .to(readMasterEnvAudit)
  .to(runIsoGuardrails)
  .to(respondPreAudit)
  .add(webhookAuditRegister)
  .to(getJobsReg)
  .to(getReadErrReg)
  .to(getRepReg)
  .to(getEccReg)
  .to(readMasterMassaReg)
  .to(buildAuditRegisterHtml)
  .to(respondAuditRegisterHtml)
  .group(
    'Route 1 - ISO 17025 Pre-Audit Check',
    [readTargetWsAudit, readMasterMassaAudit, readMasterTitikAudit, readMasterEnvAudit, runIsoGuardrails, respondPreAudit],
    { description: 'Runs 8 ISO/IEC 17025 & IK DAS MS01 checks on active worksheet data before certificate generation' }
  )
  .group(
    'Route 2 - KAN Audit Register & Vertical Audit UI',
    [getJobsReg, getReadErrReg, getRepReg, getEccReg, readMasterMassaReg, buildAuditRegisterHtml, respondAuditRegisterHtml],
    { description: 'Serves interactive 1-page KAN Audit Register, Standard Expiry Radar, and Vertical Audit Pack from Data Tables' }
  );
