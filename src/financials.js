// Modul Laporan Keuangan Tahunan (Lapkeu) — Deterministik untuk 900 Emiten
// Menyimulasikan rilis laporan keuangan tahunan (Audited / Unaudited / Terlambat / Tidak Rilis)
// beserta metrik: Aset, Utang, Ekuitas, Laba Bersih, Dividen, dan rasio valuasi (PE, PBV, ROE, DER, EPS).
(function () {
window.IHSG = window.IHSG || {};

function hashTicker(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededRand(seedObj) {
  seedObj.s = (seedObj.s * 1664525 + 1013904223) >>> 0;
  return seedObj.s / 4294967296;
}

function stableSeed(str) {
  return hashTicker(str) || 1;
}

function weekdayDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  while (date.getUTCDay() === 0 || date.getUTCDay() === 6) {
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return date.toISOString().slice(0, 10);
}

function getDividendEvents(stock, dateISO) {
  if (!stock || stock.dividendPerShare <= 0 || !dateISO) return [];
  const year = Number(dateISO.slice(0, 4));
  const seedObj = { s: stableSeed(`${stock.companyId || stock.ticker}_dividend_${year}`) };
  const r = () => seededRand(seedObj);
  const interim = typeof stock.interimDividend === 'boolean'
    ? stock.interimDividend
    : r() < 0.2;
  const month = 3 + Math.floor(r() * 6);
  const day = 1 + Math.floor(r() * 26);
  const events = [{
    dateISO: weekdayDate(year, month, day),
    perShare: interim ? stock.dividendPerShare * 0.6 : stock.dividendPerShare,
    type: interim ? 'TAHUNAN' : 'TAHUNAN',
  }];
  if (interim) {
    const interimMonth = Math.min(11, month + 3 + Math.floor(r() * 3));
    events.push({
      dateISO: weekdayDate(year, interimMonth, day),
      perShare: stock.dividendPerShare * 0.4,
      type: 'INTERIM',
    });
  }
  return events.filter((event) => event.dateISO >= `${year}-01-01` && event.dateISO <= `${year}-12-31`);
}

// Bangun data laporan keuangan untuk 1 saham pada tahun buku tertentu
function buildAnnualReport(stock, fiscalYear) {
  const seedObj = { s: stableSeed(`${stock.companyId || stock.ticker}_${fiscalYear}`) };
  const r = () => seededRand(seedObj);

  const mcap = Math.max(1_000_000_000, stock.price * stock.sharesOutstanding);

  const complianceRoll = hashTicker(`${stock.companyId || stock.ticker}_compliance`) / 4294967296;
  let status;
  if (complianceRoll < 0.002) status = 'TIDAK RILIS';
  else if (complianceRoll < 0.032) status = 'TERLAMBAT';
  else status = r() < 0.12 ? 'UNAUDITED' : 'AUDITED';

  // Tanggal rilis di tahun kalender berikutnya; laporan terlambat terbit pada Mei-Oktober.
  const releaseYear = fiscalYear + 1;
  let month;
  let day;
  if (status === 'AUDITED') {
    month = 2 + Math.floor(r() * 3); // Feb - Apr
    day = 1 + Math.floor(r() * 27);
  } else if (status === 'UNAUDITED') {
    month = 1 + Math.floor(r() * 3); // Jan - Mar
    day = 1 + Math.floor(r() * 27);
  } else if (status === 'TERLAMBAT') {
    month = 5 + Math.floor(r() * 6); // Mei - Okt
    day = 1 + Math.floor(r() * 27);
  } else {
    month = 12;
    day = 31;
  }
  const releaseDateISO = `${releaseYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  if (status === 'TIDAK RILIS') {
    return {
      fiscalYear,
      status: 'TIDAK RILIS',
      releaseDateISO,
      note: 'Perusahaan tidak menyampaikan laporan keuangan tahunan (dalam pemantauan bursa).',
      assets: null,
      liabilities: null,
      equity: null,
      netIncome: null,
      dividendTotal: null,
      eps: null,
      bvps: null,
      roe: null,
      der: null,
    };
  }

  // Ekuitas & aset relatif terhadap kapitalisasi pasar
  const targetPbv =
    stock.tier === 'bluechip' ? (1.2 + r() * 2.8) :
    stock.tier === 'midcap' ? (0.8 + r() * 2.1) :
    stock.tier === 'smallcap' ? (0.5 + r() * 1.8) :
    (0.3 + r() * 1.6);

  const equity = Math.round(mcap / targetPbv);
  const targetDer =
    stock.sector === 'Perbankan' ? (3.5 + r() * 4.5) :
    stock.sector === 'Keuangan' ? (1.8 + r() * 3.0) :
    stock.tier === 'penny' ? (0.8 + r() * 2.8) :
    (0.25 + r() * 1.35);

  const liabilities = Math.round(equity * targetDer);
  const assets = equity + liabilities;

  // ROE & laba bersih (penny & perusahaan terlambat bisa rugi!)
  const lossChance =
    stock.tier === 'bluechip' ? 0.04 :
    stock.tier === 'midcap' ? 0.14 :
    stock.tier === 'smallcap' ? 0.28 :
    0.45;
  const isLoss = (status === 'TERLAMBAT' && r() < 0.55) || (r() < lossChance);

  let roePct;
  if (isLoss) {
    roePct = -(2 + r() * 18);
  } else if (stock.tier === 'bluechip') {
    roePct = 10 + r() * 16;
  } else if (stock.tier === 'midcap') {
    roePct = 6 + r() * 14;
  } else {
    roePct = 2 + r() * 12;
  }

  const netIncome = Math.round(equity * (roePct / 100));
  const shares = Math.max(1, stock.sharesOutstanding);
  const eps = netIncome / shares;
  const bvps = equity / shares;
  const dividendTotal = (!isLoss && stock.dividendPerShare > 0)
    ? Math.round(stock.dividendPerShare * shares)
    : 0;

  return {
    fiscalYear,
    status,
    releaseDateISO,
    note: status === 'TERLAMBAT'
      ? 'Laporan disampaikan melewati tenggat waktu bursa.'
      : status === 'UNAUDITED'
        ? 'Laporan belum melalui proses audit akuntan publik.'
        : 'Laporan keuangan telah diaudit (Wajar Tanpa Pengecualian).',
    assets,
    liabilities,
    equity,
    netIncome,
    dividendTotal,
    eps,
    bvps,
    roe: roePct,
    der: targetDer,
  };
}

// Hitung rasio real-time berdasarkan harga pasar saat ini
function computeLiveRatios(stock, report) {
  if (!report || report.status === 'TIDAK RILIS') {
    return { pe: null, pbv: null, divYield: null, roe: null, der: null, eps: null };
  }
  const pbv = report.bvps > 0 ? stock.price / report.bvps : null;
  const pe = report.eps > 0 ? stock.price / report.eps : null;
  const annualDivPerShare = stock.dividendPerShare > 0 ? stock.dividendPerShare : 0;
  const divYield = stock.price > 0 ? (annualDivPerShare / stock.price) * 100 : 0;
  return {
    pe,
    pbv,
    divYield,
    roe: report.roe,
    der: report.der,
    eps: report.eps,
  };
}

// Dapatkan laporan terbaru yang sudah rilis per tanggal bursa saat ini
function getLatestReleasedReport(stock, currentDateISO) {
  const curYear = Number((currentDateISO || '2000-01-03').slice(0, 4));
  const saved = Array.isArray(stock.financialReports) ? stock.financialReports : [];
  const reportFor = (year) => saved.find((report) => report.fiscalYear === year) || buildAnnualReport(stock, year);
  const latest = reportFor(curYear - 1);
  if (latest.status !== 'TIDAK RILIS' && currentDateISO >= latest.releaseDateISO) {
    return { report: latest, upcoming: null };
  }
  const prev = reportFor(curYear - 2);
  return { report: prev, upcoming: latest };
}

window.IHSG.Financials = {
  buildAnnualReport,
  computeLiveRatios,
  getLatestReleasedReport,
  getDividendEvents,
};
})();
