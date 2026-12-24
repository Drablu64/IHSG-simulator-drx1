// Konfigurasi utama simulasi Pasar Modal Indonesia (IHSG-75)
(function () {
window.IHSG = window.IHSG || {};

const CONFIG = {
  STARTING_CASH: 1_000_000_000, // Modal awal Rp 1.000.000.000 (1 Milyar)
  LOT_SIZE: 100, // 1 lot = 100 lembar saham (standar BEI)
  BEI_FREE_FLOAT_MIN_PCT: 7.5, // Minimum free float saham publik dalam simulasi
  BUY_FEE_RATE: 0.0015, // Fee beli sekuritas 0.15%
  SELL_FEE_RATE: 0.0025, // Fee jual sekuritas 0.25% (termasuk pajak final 0.1%)
  BASE_INDEX: 5247.0, // Nilai dasar indeks komposit IHSG
  BASE_MARKET_CAP_TARGET: 9_166_000_000_000_000, // Target kapitalisasi pasar dasar Rp 9.166 T
  TOTAL_STOCKS_TARGET: 900,
  MAX_STOCK_CODES: 456_976,
  PRE_OPEN_TICKS: 15, // Pre-Opening: 08:45 - 09:00 (15 menit bursa / 15 detik simulasi)
  PRE_CLOSE_TICKS: 15, // Pre-Closing: 16:00 - 16:15 (15 menit bursa / 15 detik simulasi)
  SESSION_DURATION_SEC: 180, // 3 menit simulasi per sesi perdagangan
  SESSION_1_TICKS: 180, // Sesi I: 09:00 - 12:00 (180 detik)
  SESSION_2_TICKS: 180, // Sesi II: 13:30 - 16:00 (180 detik)
  TICKS_PER_DAY: 360, // Total perdagangan reguler 1 hari bursa = 2 sesi (6 menit simulasi)
  MARKET_UPDATE_STEP_SEC: 1 / 480, // Resolusi waktu pasar 2,0833 ms; kalkulasi harga dibatch per frame
  MARKET_VOLATILITY_MULTIPLIER: 1.5, // Pergerakan moderat agar perubahan harga lebih terlihat
  INTRABAR_VOLATILITY_MULTIPLIER: 4.25, // Ayunan aktual dalam candle 70% lebih besar dari faktor sebelumnya
  INTRABAR_REVERSION_RATE: 4.25, // Menjaga harga close tetap terkendali dalam candle yang sama
  INTRADAY_CANDLE_TICKS: 1, // 1 candle intraday = 1 detik simulasi = 1 menit bursa (180 candle/sesi, 360/hari)
  START_DATE_ISO: '2027-01-01', // Hari bursa pertama tahun 2027 (Jumat, 1 Januari 2027)
  WARMUP_TRADING_DAYS: 252, // 1 tahun hari bursa riwayat awal (1999)
  TRADING_HALT_LEVEL1_PCT: -5.0, // Halt Level 1 jika IHSG turun >= 5%
  TRADING_HALT_LEVEL2_PCT: -10.0, // Halt Level 2 jika IHSG turun >= 10%
  TRADING_SUSPEND_PCT: -15.0, // Suspend sampai akhir hari jika IHSG turun >= 15%
  TRADING_COOLOFF_UP_PCT: 10.0, // Cooling-off halt jika IHSG melonjak >= +10%
  HALT_DURATION_SEC: 25, // Durasi Trading Halt (25 detik simulasi)
  COOLOFF_DURATION_SEC: 18, // Durasi Cooling-off Halt (18 detik simulasi)
  MIN_STOCK_PRICE: 50, // Harga minimum saham (gocap)
  STORAGE_KEY: 'ihsg_game_sim_v3',
};

// Fraksi harga saham sesuai aturan BEI (IDX)
function getTickSize(price) {
  if (price < 200) return 1;
  if (price < 500) return 2;
  if (price < 2000) return 5;
  if (price < 5000) return 10;
  return 25;
}

// Pembulatan harga ke fraksi BEI terdekat
function roundToTick(price) {
  const safe = Math.max(CONFIG.MIN_STOCK_PRICE, Number(price) || CONFIG.MIN_STOCK_PRICE);
  const tick = getTickSize(safe);
  return Math.max(CONFIG.MIN_STOCK_PRICE, Math.round(safe / tick) * tick);
}

// Aturan Auto Rejection Atas (ARA) & Auto Rejection Bawah (ARB)
// Berdasarkan rentang harga penutupan sebelumnya (prevClose)
function getAraArbLimits(prevClose) {
  const ref = Math.max(CONFIG.MIN_STOCK_PRICE, Number(prevClose) || CONFIG.MIN_STOCK_PRICE);
  let araPct = 0.25;
  const arbPct = 0.15;

  if (ref <= 200) {
    araPct = 0.35;
  } else if (ref <= 5000) {
    araPct = 0.25;
  } else {
    araPct = 0.20;
  }

  const ara = Math.max(ref + getTickSize(ref), roundToTick(ref * (1 + araPct)));
  const arbRaw = roundToTick(ref * (1 - arbPct));
  const arb = Math.max(CONFIG.MIN_STOCK_PRICE, Math.min(ref, arbRaw));
  return { ara, arb, araPct: araPct * 100, arbPct: arbPct * 100 };
}

// Helper format mata uang Rupiah
function formatIDR(value, withDecimals = false) {
  const num = Number(value) || 0;
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: withDecimals ? 2 : 0,
    maximumFractionDigits: withDecimals ? 2 : 0,
  }).format(num);
}

function formatNumber(value, decimals = 0) {
  const num = Number(value) || 0;
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(num);
}

function formatCompactIDR(value) {
  const num = Number(value) || 0;
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  if (abs >= 1_000_000_000_000) return `${sign}Rp ${(abs / 1_000_000_000_000).toFixed(2)} T`;
  if (abs >= 1_000_000_000) return `${sign}Rp ${(abs / 1_000_000_000).toFixed(2)} M`;
  if (abs >= 1_000_000) return `${sign}Rp ${(abs / 1_000_000).toFixed(2)} jt`;
  return formatIDR(num);
}

function formatSignedPct(pct) {
  const val = Number(pct) || 0;
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}%`;
}

// Helper kalender hari bursa (skip Sabtu & Minggu)
const DAYS_SHORT_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const DAYS_LONG_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const MONTHS_SHORT_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const MONTHS_LONG_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

function parseISODate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function toISODate(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addTradingDays(iso, delta) {
  const date = parseISODate(iso);
  const step = delta >= 0 ? 1 : -1;
  let remaining = Math.abs(delta);
  while (remaining > 0) {
    date.setUTCDate(date.getUTCDate() + step);
    const dow = date.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      remaining -= 1;
    }
  }
  return toISODate(date);
}

function formatShortDate(iso) {
  const dt = parseISODate(iso);
  return `${DAYS_SHORT_ID[dt.getUTCDay()]}, ${dt.getUTCDate()} ${MONTHS_SHORT_ID[dt.getUTCMonth()]} ${dt.getUTCFullYear()}`;
}

function formatLongDate(iso) {
  const dt = parseISODate(iso);
  return `${DAYS_LONG_ID[dt.getUTCDay()]}, ${dt.getUTCDate()} ${MONTHS_LONG_ID[dt.getUTCMonth()]} ${dt.getUTCFullYear()}`;
}

function formatCandleDate(iso) {
  const dt = parseISODate(iso);
  const yy = String(dt.getUTCFullYear()).slice(-2);
  return `${dt.getUTCDate()} ${MONTHS_SHORT_ID[dt.getUTCMonth()]} '${yy}`;
}

// Konversi tick (0..360) ke jam bursa BEI:
// Sesi I  : tick 0..180   -> 09:00..12:00 (180 menit bursa)
// Sesi II : tick 180..360 -> 13:30..16:00 (150 menit bursa)
function tickToMarketClock(tick, sessionNumber = 1) {
  const clamped = Math.max(0, Math.min(CONFIG.TICKS_PER_DAY, tick));
  if (clamped < CONFIG.SESSION_1_TICKS || (clamped === CONFIG.SESSION_1_TICKS && sessionNumber === 1)) {
    const minutes = Math.round((clamped / CONFIG.SESSION_1_TICKS) * 180);
    const hour = 9 + Math.floor(minutes / 60);
    const minute = minutes % 60;
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  }
  const s2Tick = clamped - CONFIG.SESSION_1_TICKS;
  const minutes = Math.round((s2Tick / CONFIG.SESSION_2_TICKS) * 150);
  const totalMin = (13 * 60 + 30) + minutes;
  const hour = Math.floor(totalMin / 60);
  const minute = totalMin % 60;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

// Konversi tick kontinu ke jam bursa detail HH:MM:SS.d
// Mendukung fase: 'preopen' (08:45-09:00), 'regular' (S1 09:00-12:00, S2 13:30-16:00), 'preclose' (16:00-16:15)
function tickToDetailedClock(tickFloat, sessionNumber = 1, phase = 'regular') {
  const clamped = Math.max(0, Number(tickFloat) || 0);
  let totalSec;
  if (phase === 'preopen') {
    const progress = Math.min(1, clamped / CONFIG.PRE_OPEN_TICKS);
    totalSec = (8 * 3600 + 45 * 60) + progress * (15 * 60);
  } else if (phase === 'preclose') {
    const progress = Math.min(1, clamped / CONFIG.PRE_CLOSE_TICKS);
    totalSec = (16 * 3600) + progress * (15 * 60);
  } else {
    const reg = Math.min(CONFIG.TICKS_PER_DAY, clamped);
    const isS1 = reg < CONFIG.SESSION_1_TICKS || (reg === CONFIG.SESSION_1_TICKS && sessionNumber === 1);
    if (isS1) {
      const progress = reg / CONFIG.SESSION_1_TICKS;
      totalSec = (9 * 3600) + progress * (180 * 60);
    } else {
      const progress = (reg - CONFIG.SESSION_1_TICKS) / CONFIG.SESSION_2_TICKS;
      totalSec = (13 * 3600 + 30 * 60) + progress * (150 * 60);
    }
  }
  const hh = Math.floor(totalSec / 3600);
  const mm = Math.floor((totalSec % 3600) / 60);
  const ss = Math.floor(totalSec % 60);
  const ds = Math.floor((totalSec - Math.floor(totalSec)) * 10);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${ds}`;
}

Object.assign(window.IHSG, {
  CONFIG,
  getTickSize,
  roundToTick,
  getAraArbLimits,
  formatIDR,
  formatNumber,
  formatCompactIDR,
  formatSignedPct,
  parseISODate,
  toISODate,
  addTradingDays,
  formatShortDate,
  formatLongDate,
  formatCandleDate,
  tickToMarketClock,
  tickToDetailedClock,
});
})();
