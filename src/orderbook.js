// Modul Order Book Dinamis (bergerak cepat untuk analisis tekanan Bid vs Offer)
// Menghormati fraksi harga BEI (getTickSize), batas ARA/ARB, serta dampak Berita/Bandar/Foreign.
(function () {
window.IHSG = window.IHSG || {};

function stepPriceDown(price, steps) {
  const { CONFIG, getTickSize } = window.IHSG;
  let p = Math.max(CONFIG.MIN_STOCK_PRICE, price);
  for (let i = 0; i < steps; i++) {
    const tick = getTickSize(Math.max(CONFIG.MIN_STOCK_PRICE, p - 1));
    p = Math.max(CONFIG.MIN_STOCK_PRICE, p - tick);
  }
  return p;
}

function stepPriceUp(price, steps) {
  const { getTickSize } = window.IHSG;
  let p = price;
  for (let i = 0; i < steps; i++) {
    p += getTickSize(p);
  }
  return p;
}

function tierBaseLot(tier) {
  if (tier === 'bluechip') return 2600;
  if (tier === 'midcap') return 1100;
  if (tier === 'smallcap') return 580;
  return 340; // penny
}

function getDisplayBaseLot(stock) {
  if (stock && Number.isFinite(stock.freeFloatLots) && stock.freeFloatLots > 0) {
    const scaled = stock.freeFloatLots * 0.00035;
    return Math.max(10, Math.min(2600, Math.round(scaled)));
  }
  return tierBaseLot(stock.tier);
}

function createOrderBook(stock, levels = 7) {
  const base = getDisplayBaseLot(stock);
  const bids = [];
  const asks = [];

  for (let i = 0; i < levels; i++) {
    const bidPrice = stepPriceDown(stock.price, i + 1);
    const askPrice = stepPriceUp(stock.price, i + 1);
    const depthFactor = 0.65 + (i * 0.14) + Math.random() * 0.9;
    bids.push({
      price: bidPrice,
      lots: Math.max(10, Math.round(base * depthFactor)),
      freq: Math.max(1, Math.round(6 + Math.random() * 28)),
    });
    asks.push({
      price: askPrice,
      lots: Math.max(10, Math.round(base * depthFactor)),
      freq: Math.max(1, Math.round(6 + Math.random() * 28)),
    });
  }

  return normalizeBookLimits({ bids, asks, lastPulse: 0 }, stock, levels);
}

function normalizeBookLimits(book, stock, levels = 7) {
  const { CONFIG } = window.IHSG;
  const base = getDisplayBaseLot(stock);
  const capLimitLots = (lots) => Math.min(base * 8, Math.max(base * 1.5, Math.round(lots)));

  // Pastikan harga bid/ask selalu selaras dengan harga pasar & tidak melampaui ARA/ARB
  let bidCursor = stock.price;
  let askCursor = stock.price;

  for (let i = 0; i < levels; i++) {
    if (!book.bids[i]) book.bids[i] = { price: bidCursor, lots: Math.round(base * 0.6), freq: 8 };
    if (!book.asks[i]) book.asks[i] = { price: askCursor, lots: Math.round(base * 0.6), freq: 8 };

    if (stock.limitStatus === 'ARB') {
      // Terkunci ARB: tidak ada antrean beli (Bid kosong)
      book.bids[i].price = stock.arb;
      book.bids[i].lots = 0;
      book.bids[i].freq = 0;

      const ap = i === 0 ? stock.arb : stepPriceUp(stock.arb, i);
      book.asks[i].price = Math.min(stock.ara, ap);
      book.asks[i].lots = capLimitLots(Math.max(base * 3, Math.round(book.asks[i].lots * (i === 0 ? 1.8 : 1.0))));
      book.asks[i].freq = Math.max(12, Math.round(book.asks[i].freq));
    } else if (stock.limitStatus === 'ARA') {
      // Terkunci ARA: tidak ada antrean jual (Offer kosong), Bid menumpuk tebal
      const bp = i === 0 ? stock.ara : stepPriceDown(stock.ara, i);
      book.bids[i].price = Math.max(CONFIG.MIN_STOCK_PRICE, bp);
      book.bids[i].lots = capLimitLots(Math.max(base * 3, Math.round(book.bids[i].lots * (i === 0 ? 1.8 : 1.0))));
      book.bids[i].freq = Math.max(12, Math.round(book.bids[i].freq));

      book.asks[i].price = stock.ara;
      book.asks[i].lots = 0;
      book.asks[i].freq = 0;
    } else {
      bidCursor = stepPriceDown(stock.price, i + 1);
      askCursor = stepPriceUp(stock.price, i + 1);

      if (bidCursor < stock.arb) {
        book.bids[i].price = stock.arb;
        book.bids[i].lots = 0;
        book.bids[i].freq = 0;
      } else {
        book.bids[i].price = bidCursor;
        if (book.bids[i].lots <= 0) book.bids[i].lots = Math.round(base * (0.4 + Math.random() * 0.6));
        if (book.bids[i].freq <= 0) book.bids[i].freq = 3 + Math.floor(Math.random() * 14);
      }

      if (askCursor > stock.ara) {
        book.asks[i].price = stock.ara;
        book.asks[i].lots = 0;
        book.asks[i].freq = 0;
      } else {
        book.asks[i].price = askCursor;
        if (book.asks[i].lots <= 0) book.asks[i].lots = Math.round(base * (0.4 + Math.random() * 0.6));
        if (book.asks[i].freq <= 0) book.asks[i].freq = 3 + Math.floor(Math.random() * 14);
      }
    }
  }

  return book;
}

// Perbarui antrean Bid/Ask dengan cepat (dipanggil setiap ~450ms saat sesi berjalan)
// Mengembalikan sinyal tekanan order (-1 s/d +1) yang bisa ikut memicu arah pergerakan harga.
function pulseOrderBook(book, stock, eventMod) {
  const levels = book.bids.length || 7;
  const base = getDisplayBaseLot(stock);
  const bias = ((eventMod && eventMod.driftAdd) || 0) * 35 + ((eventMod && eventMod.foreignBias) || 0) * 0.14;
  const clampedBias = Math.max(-0.28, Math.min(0.28, bias));

  // Mutasi antrean cepat
  for (let i = 0; i < levels; i++) {
    const bidJitter = (Math.random() - 0.48 + clampedBias * 0.55) * 0.36;
    const askJitter = (Math.random() - 0.48 - clampedBias * 0.55) * 0.36;

    if (book.bids[i] && stock.limitStatus !== 'ARB') {
      const nextLots = book.bids[i].lots * (1 + bidJitter) + (Math.random() - 0.5) * base * 0.22;
      book.bids[i].lots = Math.max(15, Math.min(base * 8, Math.round(nextLots)));
      book.bids[i].freq = Math.max(1, Math.min(180, Math.round(book.bids[i].freq + (Math.random() - 0.48) * 6)));
    }
    if (book.asks[i] && stock.limitStatus !== 'ARA') {
      const nextLots = book.asks[i].lots * (1 + askJitter) + (Math.random() - 0.5) * base * 0.22;
      book.asks[i].lots = Math.max(15, Math.min(base * 8, Math.round(nextLots)));
      book.asks[i].freq = Math.max(1, Math.min(180, Math.round(book.asks[i].freq + (Math.random() - 0.48) * 6)));
    }
  }

  normalizeBookLimits(book, stock, levels);

  // Hitung imbalance (-1 = tekanan jual penuh, +1 = tekanan beli penuh)
  const totalBid = book.bids.reduce((s, r) => s + r.lots, 0);
  const totalAsk = book.asks.reduce((s, r) => s + r.lots, 0);
  const total = totalBid + totalAsk;
  const imbalance = total > 0 ? (totalBid - totalAsk) / total : 0;
  book.lastPulse = imbalance;
  return imbalance;
}

function getOrderBookStats(book, stock) {
  const totalBid = book.bids.reduce((s, r) => s + r.lots, 0);
  const totalAsk = book.asks.reduce((s, r) => s + r.lots, 0);
  const total = totalBid + totalAsk;
  const bidRatioPct = total > 0 ? (totalBid / total) * 100 : 50;
  const askRatioPct = 100 - bidRatioPct;
  const imbalance = total > 0 ? (totalBid - totalAsk) / total : 0;

  let signal = 'Netral';
  let signalClass = 'flat';
  if (stock.limitStatus === 'ARA') {
    signal = 'Terkunci ARA (Antrean Beli Penuh)';
    signalClass = 'pos';
  } else if (stock.limitStatus === 'ARB') {
    signal = 'Terkunci ARB (Antrean Jual Penuh)';
    signalClass = 'neg';
  } else if (imbalance >= 0.35) {
    signal = 'Akumulasi Kuat';
    signalClass = 'pos';
  } else if (imbalance >= 0.14) {
    signal = 'Tekanan Beli';
    signalClass = 'pos';
  } else if (imbalance <= -0.35) {
    signal = 'Distribusi Kuat';
    signalClass = 'neg';
  } else if (imbalance <= -0.14) {
    signal = 'Tekanan Jual';
    signalClass = 'neg';
  }

  const bestBid = book.bids[0] && book.bids[0].lots > 0 ? book.bids[0].price : null;
  const bestAsk = book.asks[0] && book.asks[0].lots > 0 ? book.asks[0].price : null;
  const spread = (bestBid !== null && bestAsk !== null) ? Math.max(0, bestAsk - bestBid) : null;

  return {
    totalBid,
    totalAsk,
    bidRatioPct,
    askRatioPct,
    imbalance,
    signal,
    signalClass,
    bestBid,
    bestAsk,
    spread,
  };
}

// Reaksi cepat order book ketika pemain eksekusi order
function applyPlayerOrderToBook(book, stock, side, lots) {
  const levels = book.bids.length || 7;
  if (side === 'buy') {
    // Beli memakan antrean Ask terdepan
    let rem = lots;
    for (let i = 0; i < levels && rem > 0; i++) {
      const taken = Math.min(book.asks[i].lots, rem);
      book.asks[i].lots = Math.max(10, book.asks[i].lots - taken);
      rem -= taken;
    }
    if (book.bids[0]) book.bids[0].lots += Math.round(lots * 0.35);
  } else {
    // Jual mengguyur antrean Bid terdepan
    let rem = lots;
    for (let i = 0; i < levels && rem > 0; i++) {
      const taken = Math.min(book.bids[i].lots, rem);
      book.bids[i].lots = Math.max(10, book.bids[i].lots - taken);
      rem -= taken;
    }
    if (book.asks[0]) book.asks[0].lots += Math.round(lots * 0.35);
  }
  normalizeBookLimits(book, stock, levels);
}

// Bangun tampilan baris Order Book yang menggabungkan antrean pasar + order limit aktif milik pemain
function mergePlayerOrdersIntoDisplay(book, openOrders, ticker) {
  const myBids = {};
  const myAsks = {};
  for (const o of openOrders || []) {
    if (o.ticker !== ticker || o.status !== 'OPEN') continue;
    const rem = o.remainingLots ?? o.lots;
    if (rem <= 0) continue;
    if (o.side === 'buy') myBids[o.price] = (myBids[o.price] || 0) + rem;
    else myAsks[o.price] = (myAsks[o.price] || 0) + rem;
  }

  const bids = book.bids.map((r) => ({
    price: r.price,
    lots: r.lots + (myBids[r.price] || 0),
    myLots: myBids[r.price] || 0,
    freq: r.freq + (myBids[r.price] ? 1 : 0),
  }));
  const asks = book.asks.map((r) => ({
    price: r.price,
    lots: r.lots + (myAsks[r.price] || 0),
    myLots: myAsks[r.price] || 0,
    freq: r.freq + (myAsks[r.price] ? 1 : 0),
  }));

  // Jika ada order limit pemain di harga yang di luar 7 level standar, selipkan info agar tetap terlihat
  const bidPrices = new Set(bids.map((b) => b.price));
  for (const [pStr, myLots] of Object.entries(myBids)) {
    const p = Number(pStr);
    if (!bidPrices.has(p)) {
      bids.push({ price: p, lots: myLots, myLots, freq: 1, offDepth: true });
    }
  }
  const askPrices = new Set(asks.map((a) => a.price));
  for (const [pStr, myLots] of Object.entries(myAsks)) {
    const p = Number(pStr);
    if (!askPrices.has(p)) {
      asks.push({ price: p, lots: myLots, myLots, freq: 1, offDepth: true });
    }
  }

  bids.sort((a, b) => b.price - a.price);
  asks.sort((a, b) => a.price - b.price);

  return { bids: bids.slice(0, 7), asks: asks.slice(0, 7) };
}

// Simulasi & Eksekusi "Walk-the-Book" (Supply & Demand Riil di Order Book)
// Saat pemain membeli banyak lot, order memakan antrean Offer (Ask) dari harga terendah ke tertinggi
// sehingga pemain mendapatkan HARGA RATA-RATA (VWAP) sesuai level yang benar-benar dimakan (slippage).
// Demikian pula saat menjual, order memakan antrean Bid dari tertinggi ke terendah.
function sweepOrderBook(book, stock, side, requestedLots, limitPrice = null, mutate = false) {
  const { CONFIG } = window.IHSG;
  const lotCount = Math.floor(Number(requestedLots) || 0);
  if (!book || !stock || lotCount <= 0) {
    return {
      filledLots: 0,
      unfilledLots: Math.max(0, lotCount),
      grossValue: 0,
      avgFillPrice: stock ? stock.price : 0,
      startPrice: stock ? stock.price : 0,
      priceAfter: stock ? stock.price : 0,
      deltaPrice: 0,
      impactPct: 0,
      slippagePct: 0,
      levelsSwept: 0,
      clampedBy: null,
    };
  }

  const base = getDisplayBaseLot(stock);
  const startPrice = stock.price;
  let remaining = lotCount;
  let filledLots = 0;
  let grossValue = 0;
  let lastFillPrice = startPrice;
  let levelsSwept = 0;
  let clampedBy = null;

  if (side === 'buy') {
    if (stock.limitStatus === 'ARA') {
      return {
        filledLots: 0,
        unfilledLots: lotCount,
        grossValue: 0,
        avgFillPrice: stock.ara,
        startPrice,
        priceAfter: stock.ara,
        deltaPrice: 0,
        impactPct: 0,
        slippagePct: 0,
        levelsSwept: 0,
        clampedBy: 'ARA',
      };
    }

    // 1. Makan antrean Offer (Ask) yang terlihat di Order Book
    const levels = book.asks.length;
    for (let i = 0; i < levels && remaining > 0; i++) {
      const row = book.asks[i];
      if (!row || row.lots <= 0) continue;
      if (limitPrice !== null && row.price > limitPrice) break;

      const take = Math.min(remaining, row.lots);
      filledLots += take;
      grossValue += take * CONFIG.LOT_SIZE * row.price;
      remaining -= take;
      lastFillPrice = row.price;
      levelsSwept += 1;

      if (mutate) {
        row.lots = Math.max(0, row.lots - take);
      }
    }

    // 2. Jika order lebih besar dari 7 level terlihat, lanjut sapu level tersembunyi sampai ARA / limitPrice
    let cursor = levels > 0 ? book.asks[levels - 1].price : startPrice;
    let extraStep = 0;
    while (remaining > 0 && extraStep < 60) {
      cursor = stepPriceUp(cursor, 1);
      if (cursor > stock.ara) {
        clampedBy = 'ARA';
        lastFillPrice = stock.ara;
        break;
      }
      if (limitPrice !== null && cursor > limitPrice) {
        break;
      }
      extraStep += 1;
      const hiddenCap = Math.max(25, Math.round(base * (0.45 + Math.min(1.5, extraStep * 0.12))));
      const take = Math.min(remaining, hiddenCap);
      filledLots += take;
      grossValue += take * CONFIG.LOT_SIZE * cursor;
      remaining -= take;
      lastFillPrice = cursor;
      levelsSwept += 1;

      if (cursor >= stock.ara && remaining > 0) {
        clampedBy = 'ARA';
        break;
      }
    }
  } else {
    // side === 'sell'
    if (stock.limitStatus === 'ARB') {
      return {
        filledLots: 0,
        unfilledLots: lotCount,
        grossValue: 0,
        avgFillPrice: stock.arb,
        startPrice,
        priceAfter: stock.arb,
        deltaPrice: 0,
        impactPct: 0,
        slippagePct: 0,
        levelsSwept: 0,
        clampedBy: 'ARB',
      };
    }

    // 1. Makan antrean Bid yang terlihat di Order Book (dari tertinggi ke terendah)
    const levels = book.bids.length;
    for (let i = 0; i < levels && remaining > 0; i++) {
      const row = book.bids[i];
      if (!row || row.lots <= 0) continue;
      if (limitPrice !== null && row.price < limitPrice) break;

      const take = Math.min(remaining, row.lots);
      filledLots += take;
      grossValue += take * CONFIG.LOT_SIZE * row.price;
      remaining -= take;
      lastFillPrice = row.price;
      levelsSwept += 1;

      if (mutate) {
        row.lots = Math.max(0, row.lots - take);
      }
    }

    // 2. Lanjut sapu level Bid tersembunyi sampai ARB / limitPrice
    let cursor = levels > 0 ? book.bids[levels - 1].price : startPrice;
    let extraStep = 0;
    while (remaining > 0 && extraStep < 60) {
      cursor = stepPriceDown(cursor, 1);
      if (cursor < stock.arb) {
        clampedBy = 'ARB';
        lastFillPrice = stock.arb;
        break;
      }
      if (limitPrice !== null && cursor < limitPrice) {
        break;
      }
      extraStep += 1;
      const hiddenCap = Math.max(25, Math.round(base * (0.45 + Math.min(1.5, extraStep * 0.12))));
      const take = Math.min(remaining, hiddenCap);
      filledLots += take;
      grossValue += take * CONFIG.LOT_SIZE * cursor;
      remaining -= take;
      lastFillPrice = cursor;
      levelsSwept += 1;

      if (cursor <= stock.arb && remaining > 0) {
        clampedBy = 'ARB';
        break;
      }
    }
  }

  const avgFillPrice = filledLots > 0 ? grossValue / (filledLots * CONFIG.LOT_SIZE) : startPrice;
  const priceAfter = filledLots > 0 ? Math.min(stock.ara, Math.max(stock.arb, lastFillPrice)) : startPrice;
  const deltaPrice = priceAfter - startPrice;
  const impactPct = startPrice > 0 ? (deltaPrice / startPrice) * 100 : 0;
  const slippagePct = startPrice > 0 ? ((avgFillPrice - startPrice) / startPrice) * 100 : 0;

  if (mutate && filledLots > 0) {
    // Setelah level tersapu, reset kedalaman sisa di harga baru yang realistis (bukan instan penuh)
    const savedPrice = stock.price;
    const tempStock = { ...stock, price: priceAfter };
    if (side === 'buy') {
      if (priceAfter >= stock.ara) tempStock.limitStatus = 'ARA';
      else if (priceAfter <= stock.arb) tempStock.limitStatus = 'ARB';
      else tempStock.limitStatus = 'normal';
    } else {
      if (priceAfter <= stock.arb) tempStock.limitStatus = 'ARB';
      else if (priceAfter >= stock.ara) tempStock.limitStatus = 'ARA';
      else tempStock.limitStatus = 'normal';
    }
    if (priceAfter !== savedPrice) {
      // Buat likuiditas baru tipis di belakang harga hasil sweep agar spread tetap realistis
      const lv = book.bids.length || 7;
      for (let i = 0; i < lv; i++) {
        if (side === 'buy') {
          if (book.bids[i]) book.bids[i].lots = Math.max(20, Math.round(base * (0.28 + Math.random() * 0.35)));
          if (book.asks[i]) book.asks[i].lots = Math.max(25, Math.round(base * (0.45 + Math.random() * 0.55)));
        } else {
          if (book.asks[i]) book.asks[i].lots = Math.max(20, Math.round(base * (0.28 + Math.random() * 0.35)));
          if (book.bids[i]) book.bids[i].lots = Math.max(25, Math.round(base * (0.45 + Math.random() * 0.55)));
        }
      }
    }
    normalizeBookLimits(book, tempStock, book.bids.length || 7);
  }

  return {
    filledLots,
    unfilledLots: remaining,
    grossValue,
    avgFillPrice,
    startPrice,
    priceAfter,
    deltaPrice,
    impactPct,
    slippagePct,
    levelsSwept,
    clampedBy,
  };
}

// Bangun distribusi lot PENUH dari batas ARB hingga ARA (seluruh rentang fraksi harga BEI)
function buildFullPriceLadder(book, stock, openOrders = []) {
  const { CONFIG, getTickSize } = window.IHSG;
  const base = getDisplayBaseLot(stock);
  const myBids = {};
  const myAsks = {};
  for (const o of openOrders || []) {
    if (o.ticker !== stock.ticker || o.status !== 'OPEN') continue;
    const rem = o.remainingLots ?? o.lots;
    if (rem <= 0) continue;
    if (o.side === 'buy') myBids[o.price] = (myBids[o.price] || 0) + rem;
    else myAsks[o.price] = (myAsks[o.price] || 0) + rem;
  }

  const bidMap = new Map();
  const askMap = new Map();
  for (const b of book.bids) if (b.lots > 0) bidMap.set(b.price, b.lots);
  for (const a of book.asks) if (a.lots > 0) askMap.set(a.price, a.lots);

  // Kumpulkan semua harga valid dari ARB -> ARA
  const prices = [];
  let p = Math.max(CONFIG.MIN_STOCK_PRICE, stock.arb);
  while (p <= stock.ara) {
    prices.push(p);
    if (p >= stock.ara) break;
    p += getTickSize(p);
    if (p > stock.ara) p = stock.ara;
  }

  const rows = [];
  for (let i = prices.length - 1; i >= 0; i--) {
    const price = prices[i];
    const isBelowOrAt = price <= stock.price;
    const distTicks = Math.abs(price - stock.price) / Math.max(1, getTickSize(price));
    const decay = Math.max(0.18, 1 - distTicks * 0.035);
    let bidLots = 0;
    let askLots = 0;

    if (stock.limitStatus === 'ARB') {
      askLots = askMap.get(price) ?? Math.round(base * (price === stock.arb ? 3.0 : 0.7 * decay));
    } else if (stock.limitStatus === 'ARA') {
      bidLots = bidMap.get(price) ?? Math.round(base * (price === stock.ara ? 3.0 : 0.7 * decay));
    } else if (isBelowOrAt) {
      bidLots = bidMap.get(price) ?? Math.max(10, Math.round(base * decay * (0.45 + 0.55 * (((price * 31) % 17) / 16))));
    } else {
      askLots = askMap.get(price) ?? Math.max(10, Math.round(base * decay * (0.45 + 0.55 * (((price * 29) % 17) / 16))));
    }

    const myBid = myBids[price] || 0;
    const myAsk = myAsks[price] || 0;
    rows.push({
      price,
      bidLots: bidLots + myBid,
      askLots: askLots + myAsk,
      myBid,
      myAsk,
      isLast: price === stock.price,
    });
  }

  rows.sort((a, b) => {
    const distance = Math.abs(a.price - stock.price) - Math.abs(b.price - stock.price);
    return distance || b.price - a.price;
  });
  return rows;
}

window.IHSG.OrderBook = {
  createOrderBook,
  normalizeBookLimits,
  pulseOrderBook,
  getOrderBookStats,
  applyPlayerOrderToBook,
  mergePlayerOrdersIntoDisplay,
  sweepOrderBook,
  buildFullPriceLadder,
};
})();
