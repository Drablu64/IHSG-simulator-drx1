// UI Controller untuk IHSG-75 Simulator
(function () {
  const {
    CONFIG,
    getTickSize,
    roundToTick,
    formatCompactIDR,
    formatIDR,
    formatNumber,
    formatSignedPct,
    formatShortDate,
    formatLongDate,
    addTradingDays,
    tickToMarketClock,
    tickToDetailedClock,
    MarketEngine,
    getNextDividendEvent,
    isDividendDay,
    ARCHIVE_RETENTION_DAYS,
    StockChart,
    OrderBook,
    Financials,
    SaveStorage,
  } = window.IHSG;

  const engine = new MarketEngine();
  let loadedFromSave = false;

  // UI State
  let selectedChartTicker = 'IHSG';
  let selectedOrderTicker = engine.stockOrder[0];
  let chartTimeframe = 'intraday'; // 'intraday' | '1w' | '1m' | '1y'
  let chartMode = 'candle'; // 'line' | 'candle'
  let orderSide = 'buy'; // 'buy' | 'sell'
  let orderType = 'limit'; // 'limit' | 'market'
  let orderBookViewMode = '7'; // '7' | 'full'
  let simRafId = null;
  let lastFrameTs = null;
  let lastChartFrameTs = 0;
  let orderBookIntervalId = null;

  // Screener filter state
  let searchQuery = '';
  let tierFilter = 'all'; // 'all' | 'bluechip' | 'midcap' | 'smallpenny' | 'owned' | 'araarb'
  let sectorFilter = 'ALL';
  let sortMode = 'weight';
  let eventFilter = 'ALL';
  let newsViewMode = 'active'; // 'active' | 'today' | 'archive'
  let showAllStocks = false;

  const $ = (id) => document.getElementById(id);

  function syncMobileDisclosure() {
    const isMobile = window.matchMedia('(max-width: 640px)').matches;
    ['market-list-panel', 'rt-all-panel'].forEach((id) => {
      $(id).open = !isMobile;
    });
  }

  const chart = new StockChart($('main-chart'), (hoveredCandle) => {
    renderOhlcBar(hoveredCandle);
  });

  function showToast(message, type = 'info') {
    const container = $('toast-container');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 3600);
  }

  function directionClass(val) {
    if (val > 0.0001) return 'pos';
    if (val < -0.0001) return 'neg';
    return 'flat';
  }

  function formatTimer(secondsLeft) {
    const safe = Math.max(0, Math.round(secondsLeft));
    const mm = String(Math.floor(safe / 60)).padStart(2, '0');
    const ss = String(safe % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  }

  function tierLabel(tier) {
    if (tier === 'bluechip') return 'Blue Chip';
    if (tier === 'midcap') return 'Mid Cap';
    if (tier === 'smallcap') return 'Small Cap';
    return 'Penny';
  }

  function buildStaticSelects() {
    const select = $('order-stock-select');
    select.innerHTML = '';
    for (const ticker of engine.stockOrder) {
      const s = engine.stocks[ticker];
      const opt = document.createElement('option');
      opt.value = ticker;
      opt.textContent = `${ticker} — ${s.name} (${formatIDR(s.price)})`;
      select.appendChild(opt);
    }
    select.value = selectedOrderTicker;

    const secSelect = $('sector-filter');
    secSelect.innerHTML = '<option value="ALL">Semua Sektor</option>';
    for (const sec of engine.getSectors()) {
      const opt = document.createElement('option');
      opt.value = sec;
      opt.textContent = sec;
      secSelect.appendChild(opt);
    }
    secSelect.value = sectorFilter;
  }

  function updateOrderSelectPriceLabels() {
    const select = $('order-stock-select');
    for (const opt of select.options) {
      const s = engine.stocks[opt.value];
      if (s) {
        const flag = s.limitStatus !== 'normal' ? ` [${s.limitStatus}]` : '';
        opt.textContent = `${s.ticker} — ${formatIDR(s.price)}${flag}`;
      }
    }
  }

  function renderHud() {
    $('hud-date').textContent = formatShortDate(engine.currentDate);
    // Jam bursa detail HH:MM:SS.d mendukung Pre-Open (08:45-09:00), Reguler, dan Pre-Close (16:00-16:15)
    const isPhase = engine.marketPhase === 'preopen' || engine.marketPhase === 'preclose';
    const fTick = isPhase
      ? (Number.isFinite(engine.phaseFractionalTick) ? engine.phaseFractionalTick : engine.phaseTick)
      : (Number.isFinite(engine.fractionalTick) ? engine.fractionalTick : engine.tick);
    const phasePrefix = engine.marketPhase === 'preopen'
      ? 'PRE-OPEN'
      : (engine.marketPhase === 'preclose' ? 'PRE-CLOSE' : `S${engine.sessionNumber}`);
    let clockStr = `${phasePrefix} · ${tickToDetailedClock(fTick, engine.sessionNumber, engine.marketPhase)}`;
    if (engine.sessionState === 'break') clockStr = 'Istirahat';
    $('hud-clock').textContent = clockStr;
    $('hud-timer').textContent = formatTimer(engine.getRemainingSessionSeconds());

    // Tampilkan nilai IHSG super-halus (displayIndexValue) & kecepatan transaksi
    const dispIdx = Number.isFinite(engine.displayIndexValue) ? engine.displayIndexValue : engine.index.value;
    const idxChg = dispIdx - engine.index.prevClose;
    const idxChgPct = engine.index.prevClose > 0 ? (idxChg / engine.index.prevClose) * 100 : 0;
    $('price-IHSG').textContent = formatNumber(dispIdx, 2);
    const idxChgEl = $('chg-IHSG');
    idxChgEl.textContent = `${idxChg >= 0 ? '+' : ''}${formatNumber(idxChg, 2)} (${formatSignedPct(idxChgPct)})`;
    idxChgEl.className = `ic-change mono ${directionClass(idxChg)}`;
    const tpmM = ((engine.txPerMin || 0) / 1_000_000).toFixed(2);
    $('idx-tpm').textContent = engine.sessionState === 'running' ? `${tpmM} jt tx/mnt` : (engine.sessionState === 'halted' ? 'HALT' : 'Idle');

    const statusEl = $('hud-status');
    const skipBtn = $('btn-skip-day');
    skipBtn.disabled = engine.sessionState === 'closed';
    const toggleBtn = $('btn-session-toggle');

    statusEl.className = `status-pill ${engine.sessionState}`;
    if (engine.sessionState === 'ready') {
      statusEl.textContent = 'Siap';
      toggleBtn.textContent = 'Mulai Sesi I';
      toggleBtn.className = 'btn btn-primary';
      toggleBtn.disabled = false;
    } else if (engine.sessionState === 'running') {
      statusEl.textContent = `Sesi ${engine.sessionNumber}`;
      toggleBtn.textContent = 'Jeda';
      toggleBtn.className = 'btn btn-ghost';
      toggleBtn.disabled = false;
    } else if (engine.sessionState === 'halted') {
      statusEl.textContent = 'HALT';
      toggleBtn.textContent = `Halt (${engine.halt ? engine.halt.remainingSec : 0}d)`;
      toggleBtn.className = 'btn btn-ghost';
      toggleBtn.disabled = true;
    } else if (engine.sessionState === 'paused') {
      statusEl.textContent = 'Dijeda';
      toggleBtn.textContent = `Lanjut Sesi ${engine.sessionNumber}`;
      toggleBtn.className = 'btn btn-primary';
      toggleBtn.disabled = false;
    } else if (engine.sessionState === 'break') {
      statusEl.textContent = 'Istirahat';
      toggleBtn.textContent = 'Lanjut Sesi II (13:30)';
      toggleBtn.className = 'btn btn-primary';
      toggleBtn.disabled = false;
    } else {
      statusEl.textContent = 'Ditutup';
      const nextDateStr = formatShortDate(addTradingDays(engine.currentDate, 1));
      toggleBtn.textContent = `Lanjut (${nextDateStr})`;
      toggleBtn.className = 'btn btn-primary';
      toggleBtn.disabled = false;
    }

    const netWorth = engine.getNetWorth();
    const totalPnL = netWorth - CONFIG.STARTING_CASH;
    const totalPnLPct = (totalPnL / CONFIG.STARTING_CASH) * 100;

    $('hud-cash').textContent = formatIDR(engine.cash);
    $('hud-networth').textContent = formatIDR(netWorth);
    const pnlEl = $('hud-total-pnl');
    $('hud-total-pnl-amount').textContent = `${totalPnL >= 0 ? '+' : ''}${formatIDR(totalPnL)}`;
    $('hud-total-pnl-pct').textContent = formatSignedPct(totalPnLPct);
    pnlEl.className = `acct-value acct-pnl mono ${directionClass(totalPnL)}`;

    // Macro Economic State di ticker strip
    const macro = engine.getMacroInfo();
    const bullPct = Math.round(macro.bullProb * 100);
    const bearPct = 100 - bullPct;
    const macroEl = $('ts-macro');
    macroEl.textContent = `Makro: ${macro.shortLabel} (${bullPct}:${bearPct})`;
    macroEl.style.borderColor = macro.color;
    macroEl.style.color = macro.color;
    macroEl.style.background = `${macro.color}22`;

    // Ticker strip berita terbaru & foreign flow (selalu tampilkan tanggal + jam)
    const latest = engine.activeEvents[0] || engine.archivedEvents[0];
    if (latest) {
      const badge = $('ts-badge');
      badge.textContent = latest.isLongTerm ? `${latest.type} · JP` : latest.type;
      badge.className = `ts-badge ${latest.type}`;
      const dLabel = latest.dateISO ? formatShortDate(latest.dateISO) : `H${latest.dayCreated || engine.day}`;
      $('ts-text').textContent = `[${dLabel} ${latest.clock}] ${latest.title} — ${latest.desc}`;
    } else {
      $('ts-text').textContent = 'Belum ada berita aktif saat ini. Pasar bergerak normal.';
    }
    const fNet = engine.index.foreignNet || 0;
    const fEl = $('ts-foreign');
    fEl.textContent = `Foreign: ${fNet >= 0 ? '+' : ''}${formatCompactIDR(fNet)}`;
    fEl.className = `ts-foreign mono ${directionClass(fNet)}`;

    // Trading Halt banner
    const haltBanner = $('halt-banner');
    if (engine.sessionState === 'halted' && engine.halt) {
      haltBanner.classList.remove('hidden');
      $('halt-badge').textContent = engine.halt.label;
      $('halt-title').textContent = engine.halt.kind === 'cooloff' ? 'Cooling-Off Intervensi Bursa' : 'Trading Halt — Perdagangan Dibekukan';
      $('halt-reason').textContent = engine.halt.reason;
      $('halt-countdown').textContent = `${Math.max(0, engine.halt.remainingSec)}s`;
    } else {
      haltBanner.classList.add('hidden');
    }
  }

  function getFilteredStocks() {
    const q = searchQuery.trim().toLowerCase();
    const items = [];
    let araCount = 0;
    let arbCount = 0;

    for (const ticker of engine.stockOrder) {
      const s = engine.stocks[ticker];
      if (s.limitStatus === 'ARA') araCount += 1;
      if (s.limitStatus === 'ARB') arbCount += 1;

      if (q && !ticker.toLowerCase().includes(q) && !s.name.toLowerCase().includes(q)) {
        continue;
      }
      if (sectorFilter !== 'ALL' && s.sector !== sectorFilter) {
        continue;
      }
      if (tierFilter === 'bluechip' && s.tier !== 'bluechip') continue;
      if (tierFilter === 'midcap' && s.tier !== 'midcap') continue;
      if (tierFilter === 'smallpenny' && s.tier !== 'smallcap' && s.tier !== 'penny') continue;
      if (tierFilter === 'owned' && (!engine.portfolio[ticker] || engine.portfolio[ticker].lots <= 0)) continue;
      if (tierFilter === 'araarb' && s.limitStatus === 'normal') continue;

      const chg = s.price - s.prevClose;
      const chgPct = s.prevClose > 0 ? (chg / s.prevClose) * 100 : 0;
      const weight = engine.getStockWeightPct(ticker);
      items.push({ s, chg, chgPct, weight });
    }

    if (sortMode === 'gainer') items.sort((a, b) => b.chgPct - a.chgPct);
    else if (sortMode === 'loser') items.sort((a, b) => a.chgPct - b.chgPct);
    else if (sortMode === 'volume') items.sort((a, b) => b.s.volume - a.s.volume);
    else if (sortMode === 'priceAsc') items.sort((a, b) => a.s.price - b.s.price);
    else items.sort((a, b) => b.weight - a.weight);

    return { items, araCount, arbCount };
  }

  function renderMarketList() {
    $('total-mcap-label').textContent = `Kap: ${formatCompactIDR(engine.getTotalMarketCap())}`;

    const idx = engine.index;
    const idxChg = idx.value - idx.prevClose;
    const idxChgPct = idx.prevClose > 0 ? (idxChg / idx.prevClose) * 100 : 0;
    $('price-IHSG').textContent = formatNumber(idx.value, 2);
    const idxChgEl = $('chg-IHSG');
    idxChgEl.textContent = `${idxChg >= 0 ? '+' : ''}${formatNumber(idxChg, 2)} (${formatSignedPct(idxChgPct)})`;
    idxChgEl.className = `ic-change mono ${directionClass(idxChg)}`;
    $('card-IHSG').classList.toggle('active', selectedChartTicker === 'IHSG');

    const { items, araCount, arbCount } = getFilteredStocks();
    $('idx-breadth').textContent = `ARA: ${araCount} · ARB: ${arbCount}`;
    const MAX_RENDER = 60;
    const visibleItems = (showAllStocks || searchQuery.trim().length > 0) ? items : items.slice(0, MAX_RENDER);
    $('list-count-label').textContent = items.length > visibleItems.length
      ? `Menampilkan ${visibleItems.length} dari ${items.length} saham (${engine.stockOrder.length} total)`
      : `Menampilkan ${items.length} dari ${engine.stockOrder.length} saham`;

    const list = $('stock-list');
    const frag = document.createDocumentFragment();

    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'muted-small';
      empty.style.textAlign = 'center';
      empty.style.padding = '16px';
      empty.textContent = 'Tidak ada saham yang cocok dengan filter.';
      list.innerHTML = '';
      list.appendChild(empty);
      return;
    }

    for (const { s, chg, chgPct, weight } of visibleItems) {
      const btn = document.createElement('button');
      btn.className = `instrument-card ${selectedChartTicker === s.ticker ? 'active' : ''}`;
      btn.dataset.ticker = s.ticker;
      btn.dataset.price = String(s.price);
      btn.dataset.change = String(chg);
      const divBadge = isDividendDay(s, engine.day, engine.currentDate) ? '<span class="badge-div">DIV</span>' : '';
      const limitBadge = s.limitStatus !== 'normal' ? `<span class="badge-limit ${s.limitStatus}">${s.limitStatus}</span>` : '';
      const tierBadge = (s.tier === 'penny' || s.tier === 'smallcap')
        ? `<span class="badge-tier ${s.tier}">${s.tier === 'penny' ? 'PENNY' : 'SMALL'}</span>`
        : '';

      btn.innerHTML = `
      <div class="ic-top">
        <div>
          <div class="ic-ticker">
            <span class="stock-dot" style="background:${s.color}"></span>
            ${s.ticker}
            ${tierBadge}
            ${limitBadge}
            ${divBadge}
          </div>
          <div class="ic-name">${s.name}</div>
        </div>
        <div class="ic-price-wrap">
          <div class="ic-price mono">${formatIDR(s.price)}</div>
          <div class="ic-change mono ${directionClass(chg)}">${chg >= 0 ? '+' : ''}${formatNumber(chg, 0)} (${formatSignedPct(chgPct)})</div>
        </div>
      </div>
      <div class="ic-meta">
        <span>${s.sector}</span>
        <span>Bobot: ${weight.toFixed(1)}%</span>
      </div>
    `;
      btn.addEventListener('click', () => {
        selectedChartTicker = s.ticker;
        selectedOrderTicker = s.ticker;
        $('order-stock-select').value = s.ticker;
        syncLimitPriceToMarket();
        renderAll();
      });
      frag.appendChild(btn);
    }

    if (items.length > visibleItems.length) {
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'btn btn-ghost btn-full';
      moreBtn.style.marginTop = '4px';
      moreBtn.textContent = `Tampilkan semua ${items.length} saham`;
      moreBtn.addEventListener('click', () => {
        showAllStocks = true;
        renderMarketList();
      });
      frag.appendChild(moreBtn);
    }

    list.innerHTML = '';
    list.appendChild(frag);
  }

  function updateMarketListPrices() {
    document.querySelectorAll('#stock-list .instrument-card[data-ticker]').forEach((card) => {
      const s = engine.stocks[card.dataset.ticker];
      if (!s) return;

      const chg = s.price - s.prevClose;
      if (card.dataset.price === String(s.price) && card.dataset.change === String(chg)) return;

      card.dataset.price = String(s.price);
      card.dataset.change = String(chg);
      card.querySelector('.ic-price').textContent = formatIDR(s.price);
      const changeEl = card.querySelector('.ic-change');
      const chgPct = s.prevClose > 0 ? (chg / s.prevClose) * 100 : 0;
      changeEl.textContent = `${chg >= 0 ? '+' : ''}${formatNumber(chg, 0)} (${formatSignedPct(chgPct)})`;
      changeEl.className = `ic-change mono ${directionClass(chg)}`;
    });
  }

  function getActiveInstrument() {
    if (selectedChartTicker === 'IHSG') {
      return { isIndex: true, data: engine.index };
    }
    return { isIndex: false, data: engine.stocks[selectedChartTicker] || engine.stocks[engine.stockOrder[0]] };
  }

  function getCandlesForTimeframe(data) {
    if (chartTimeframe === 'intraday') return data.intradayCandles;
    const daily = data.dailyCandles || [];
    if (chartTimeframe === '1w') return daily.slice(-5);
    if (chartTimeframe === '1m') return daily.slice(-22);
    if (chartTimeframe === '1y') return daily.slice(-252);
    return daily;
  }

  function renderOhlcBar(hoveredCandle = null) {
    const { isIndex, data } = getActiveInstrument();
    const candles = getCandlesForTimeframe(data);
    const c = hoveredCandle || (candles.length ? candles[candles.length - 1] : null);

    if (!c) {
      ['ohlc-o', 'ohlc-h', 'ohlc-l', 'ohlc-c', 'ohlc-v', 'ohlc-label'].forEach((id) => {
        $(id).textContent = '—';
      });
      $('ohlc-limits').textContent = '';
      return;
    }

    const fmt = (v) => (isIndex ? formatNumber(v, 2) : formatIDR(v));
    $('ohlc-o').textContent = fmt(c.open);
    $('ohlc-h').textContent = fmt(c.high);
    $('ohlc-l').textContent = fmt(c.low);
    $('ohlc-c').textContent = fmt(c.close);
    $('ohlc-v').textContent = formatNumber(c.volume, 0);
    $('ohlc-limits').textContent = isIndex ? '' : `ARB: ${formatIDR(data.arb)} · ARA: ${formatIDR(data.ara)}`;
    $('ohlc-label').textContent = hoveredCandle ? `Hover: ${c.label}` : `Terkini: ${c.label}`;
  }

  function renderChartSection() {
    const { isIndex, data } = getActiveInstrument();
    const val = isIndex
      ? (Number.isFinite(engine.displayIndexValue) ? engine.displayIndexValue : data.value)
      : data.price;
    const chg = val - data.prevClose;
    const chgPct = data.prevClose > 0 ? (chg / data.prevClose) * 100 : 0;

    $('chart-ticker').textContent = data.ticker;
    $('chart-sector').textContent = isIndex
      ? `Indeks Komposit (${engine.stockOrder.length} Saham)`
      : `${data.sector} · ${tierLabel(data.tier)} · ${data.name}`;

    const limBadge = $('chart-limit-badge');
    if (!isIndex && data.limitStatus !== 'normal') {
      limBadge.textContent = data.limitStatus;
      limBadge.className = `badge-limit ${data.limitStatus}`;
    } else {
      limBadge.className = 'badge-limit hidden';
    }

    $('chart-price').textContent = isIndex ? formatNumber(val, 2) : formatIDR(val);
    const chgEl = $('chart-change');
    chgEl.textContent = `${chg >= 0 ? '+' : ''}${isIndex ? formatNumber(chg, 2) : formatIDR(chg)} (${formatSignedPct(chgPct)})`;
    chgEl.className = `ct-change mono ${directionClass(chg)}`;

    if (isIndex) {
      $('chart-weight').textContent = `Kap. Total: ${formatCompactIDR(engine.getTotalMarketCap())}`;
    } else {
      const w = engine.getStockWeightPct(data.ticker);
      const mcap = data.price * data.sharesOutstanding;
      $('chart-weight').textContent = `Bobot: ${w.toFixed(2)}% · Kap: ${formatCompactIDR(mcap)}`;
    }

    const candles = getCandlesForTimeframe(data);
    const refPrevClose = chartTimeframe === 'intraday'
      ? data.prevClose
      : (candles.length ? candles[0].open : data.prevClose);

    chart.setData({
      candles,
      mode: chartMode,
      prevClose: refPrevClose,
      ara: (!isIndex && chartTimeframe === 'intraday') ? data.ara : null,
      arb: (!isIndex && chartTimeframe === 'intraday') ? data.arb : null,
      isIndex,
      lineColor: isIndex ? '#38bdf8' : data.color,
    });

    renderOhlcBar(null);
  }

  function syncLimitPriceToMarket() {
    const s = engine.stocks[selectedOrderTicker];
    if (s) {
      $('order-price-input').value = s.price;
      $('order-price-input').step = getTickSize(s.price);
    }
  }

  function renderOrderPanel() {
    const s = engine.stocks[selectedOrderTicker];
    const weight = engine.getStockWeightPct(s.ticker);
    const availLots = engine.getAvailableLots(s.ticker);
    const reservedLots = engine.getReservedLots(s.ticker);

    $('order-ticker').textContent = s.ticker;
    $('order-price').textContent = formatIDR(s.price);
    $('order-name').textContent = `${s.name} · ${s.sector}`;
    $('order-tier').textContent = `Tier: ${tierLabel(s.tier)}`;
    $('order-weight').textContent = `Bobot: ${weight.toFixed(2)}%`;

    if (s.dividendPerShare > 0) {
      const nextDiv = getNextDividendEvent(s, engine.currentDate);
      const statusText = nextDiv && nextDiv.dateISO === engine.currentDate ? 'HARI INI!' : (nextDiv ? formatShortDate(nextDiv.dateISO) : '—');
      const perLot = nextDiv ? nextDiv.perShare * CONFIG.LOT_SIZE : s.dividendPerShare * CONFIG.LOT_SIZE;
      $('order-dividend').textContent = `Div: ${formatIDR(perLot)}/lot (${statusText})`;
    } else {
      $('order-dividend').textContent = 'Div: Tidak rutin';
    }

    const fEl = $('order-foreign');
    const fNet = s.foreignNet || 0;
    fEl.textContent = `Foreign: ${fNet >= 0 ? '+' : ''}${formatCompactIDR(fNet)}`;
    fEl.className = `mini-badge ${fNet > 0 ? 'pos' : fNet < 0 ? 'neg' : ''}`;

    $('order-limits').textContent = `ARB (-${s.arbPct}%): ${formatIDR(s.arb)} · ARA (+${s.araPct}%): ${formatIDR(s.ara)}`;

    const isLimit = orderType === 'limit';
    $('limit-price-wrap').classList.toggle('hidden', !isLimit);
    $('otype-limit').classList.toggle('active', isLimit);
    $('otype-market').classList.toggle('active', !isLimit);

    const rawLimit = Number($('order-price-input').value) || s.price;
    const orderPrice = isLimit ? roundToTick(Math.min(s.ara, Math.max(s.arb, rawLimit))) : s.price;

    const lots = Math.max(0, Math.floor(Number($('order-lots').value) || 0));
    const shares = lots * CONFIG.LOT_SIZE;
    const isBuy = orderSide === 'buy';
    const feeRate = isBuy ? CONFIG.BUY_FEE_RATE : CONFIG.SELL_FEE_RATE;
    const willQueue = isLimit && ((isBuy && orderPrice < s.price) || (!isBuy && orderPrice > s.price));

    // Hitung preview Walk-the-Book riil (harga rata-rata VWAP + slippage sesuai antrean Order Book)
    const limitCap = isLimit ? orderPrice : null;
    const impact = willQueue ? { deltaPrice: 0, impactPct: 0, avgFillPrice: orderPrice, grossValue: shares * orderPrice, levelsSwept: 0, unfilledLots: 0 } : engine.estimateOrderImpact(s.ticker, lots, orderSide, limitCap);

    const subtotal = willQueue
      ? shares * orderPrice
      : (impact.filledLots > 0 ? Math.round(impact.grossValue) : shares * orderPrice);
    const fee = Math.round(subtotal * feeRate);
    const total = isBuy ? subtotal + fee : subtotal - fee;

    $('ob-shares').textContent = `${formatNumber(shares)} lbr`;
    $('ob-subtotal').textContent = formatIDR(subtotal);
    $('ob-fee-label').textContent = isBuy
      ? `Fee Beli (${(feeRate * 100).toFixed(2)}%)`
      : `Fee Jual (${(feeRate * 100).toFixed(2)}%)`;
    $('ob-fee').textContent = formatIDR(fee);

    const impEl = $('ob-impact');
    if (willQueue) {
      impEl.textContent = `Antre di ${formatIDR(orderPrice)}`;
      impEl.className = 'mono flat';
    } else if (!lots || impact.filledLots <= 0) {
      impEl.textContent = '0.00% (0 lvl)';
      impEl.className = 'mono flat';
    } else {
      const avgTxt = formatIDR(Math.round(impact.avgFillPrice));
      const clampTxt = impact.clampedBy ? ` [${impact.clampedBy}]` : '';
      const lvlTxt = impact.levelsSwept > 1 ? ` · ${impact.levelsSwept} lvl` : '';
      const sign = impact.deltaPrice > 0 ? '+' : '';
      impEl.textContent = `Avg ${avgTxt} (${sign}${impact.impactPct.toFixed(2)}%${lvlTxt})${clampTxt}`;
      impEl.className = `mono ${directionClass(impact.deltaPrice)}`;
    }

    $('ob-total-label').textContent = isBuy ? (willQueue ? 'Dana Dikunci' : 'Total Bayar') : 'Estimasi Terima';
    $('ob-total').textContent = formatIDR(total);

    if (isBuy) {
      $('ob-avail-label').textContent = 'Kas Bebas';
      $('ob-avail').textContent = formatIDR(engine.cash);
    } else {
      $('ob-avail-label').textContent = reservedLots > 0 ? `Lot Bebas (${reservedLots} antre)` : 'Lot Dimiliki';
      $('ob-avail').textContent = `${formatNumber(availLots)} lot`;
    }

    const submitBtn = $('btn-submit-order');
    const blockedByClosed = engine.sessionState === 'closed';
    const blockedByHalt = engine.sessionState === 'halted';
    const blockedByLimit = !isLimit && ((isBuy && s.limitStatus === 'ARA') || (!isBuy && s.limitStatus === 'ARB'));

    submitBtn.disabled = blockedByClosed || blockedByHalt || blockedByLimit;
    if (blockedByClosed) {
      submitBtn.className = 'btn btn-ghost btn-full';
      submitBtn.textContent = 'Sesi Ditutup';
    } else if (blockedByHalt) {
      submitBtn.className = 'btn btn-ghost btn-full';
      submitBtn.textContent = 'Trading Halt';
    } else if (blockedByLimit) {
      submitBtn.className = 'btn btn-ghost btn-full';
      submitBtn.textContent = isBuy ? `Terkunci ARA (${s.ticker})` : `Terkunci ARB (${s.ticker})`;
    } else if (isBuy) {
      submitBtn.className = 'btn btn-buy btn-full';
      submitBtn.textContent = willQueue ? `ANTRE BELI ${s.ticker} @ ${formatIDR(orderPrice)}` : `BELI ${s.ticker}`;
    } else {
      submitBtn.className = 'btn btn-sell btn-full';
      submitBtn.textContent = willQueue ? `ANTRE JUAL ${s.ticker} @ ${formatIDR(orderPrice)}` : `JUAL ${s.ticker}`;
    }

    // Top 5 bobot IHSG + lainnya
    const ranked = engine.stockOrder
      .map((t) => ({ s: engine.stocks[t], w: engine.getStockWeightPct(t) }))
      .sort((a, b) => b.w - a.w);
    const top5 = ranked.slice(0, 5);
    const restPct = ranked.slice(5).reduce((sum, x) => sum + x.w, 0);

    const wb = $('weight-bars');
    wb.innerHTML = '';
    for (const item of top5) {
      const row = document.createElement('div');
      row.className = 'wb-row';
      row.innerHTML = `
      <div class="wb-head">
        <span><strong>${item.s.ticker}</strong> <span class="muted-small">${formatCompactIDR(item.s.price * item.s.sharesOutstanding)}</span></span>
        <span class="mono">${item.w.toFixed(1)}%</span>
      </div>
      <div class="wb-track"><div class="wb-fill" style="width:${Math.min(100, item.w * 2.5).toFixed(1)}%; background:${item.s.color}"></div></div>
    `;
      wb.appendChild(row);
    }
    const restRow = document.createElement('div');
    restRow.className = 'wb-row';
    restRow.innerHTML = `
    <div class="wb-head">
      <span><strong>Lainnya</strong> <span class="muted-small">(${ranked.length - 5} emiten)</span></span>
      <span class="mono">${restPct.toFixed(1)}%</span>
    </div>
    <div class="wb-track"><div class="wb-fill" style="width:${Math.min(100, restPct).toFixed(1)}%; background:#64748b"></div></div>
  `;
    wb.appendChild(restRow);
  }

  function renderPortfolioTab() {
    const tbody = $('portfolio-tbody');
    const entries = Object.entries(engine.portfolio).filter(([, p]) => p.lots > 0);

    if (!entries.length) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="7">Belum ada saham dimiliki. Pilih dari 75 saham dan mulai trading!</td></tr>`;
    } else {
      tbody.innerHTML = '';
      for (const [ticker, pos] of entries) {
        const s = engine.stocks[ticker];
        const shares = pos.lots * CONFIG.LOT_SIZE;
        const marketVal = shares * s.price;
        const costVal = shares * pos.avgBuyPrice;
        const uPnL = marketVal - costVal;
        const uPnLPct = costVal > 0 ? (uPnL / costVal) * 100 : 0;

        const tr = document.createElement('tr');
        tr.innerHTML = `
        <td><strong>${ticker}</strong> ${s.limitStatus !== 'normal' ? `<span class="badge-limit ${s.limitStatus}">${s.limitStatus}</span>` : ''}</td>
        <td class="num mono">${formatNumber(pos.lots)}</td>
        <td class="num mono">${formatIDR(Math.round(pos.avgBuyPrice))}</td>
        <td class="num mono">${formatIDR(s.price)}</td>
        <td class="num mono">${formatIDR(marketVal)}</td>
        <td class="num mono ${directionClass(uPnL)}">${uPnL >= 0 ? '+' : ''}${formatIDR(uPnL)} (${formatSignedPct(uPnLPct)})</td>
        <td class="num"><button class="btn-mini-sell" data-sell="${ticker}" data-lots="${pos.lots}">Jual</button></td>
      `;
        tr.querySelector('button').addEventListener('click', () => {
          selectedOrderTicker = ticker;
          selectedChartTicker = ticker;
          $('order-stock-select').value = ticker;
          setOrderSide('sell');
          $('order-lots').value = pos.lots;
          renderAll();
        });
        tbody.appendChild(tr);
      }
    }

    $('pf-holdings').textContent = formatIDR(engine.getHoldingsValue());
    const rEl = $('pf-realized');
    rEl.textContent = `${engine.realizedPnL >= 0 ? '+' : ''}${formatIDR(engine.realizedPnL)}`;
    rEl.className = `mono ${directionClass(engine.realizedPnL)}`;
    $('pf-dividends').textContent = formatIDR(engine.totalDividendsEarned);
    $('pf-fees').textContent = formatIDR(engine.totalFeesPaid);
  }

  function formatRemainingDuration(evt) {
    if (evt.isLongTerm) {
      const daysLeft = Math.max(1, Math.ceil((evt.remainingTicks || 0) / CONFIG.TICKS_PER_DAY));
      return `Jangka Panjang · Sisa ~${daysLeft} hr`;
    }
    return `Aktif · Sisa ${Math.max(0, evt.remainingTicks || 0)} dtk`;
  }

  function renderNewsTab() {
    const macro = engine.getMacroInfo();
    const bullPct = Math.round(macro.bullProb * 100);
    const bearPct = 100 - bullPct;
    const mc = $('macro-card');
    mc.style.borderLeftColor = macro.color;
    $('macro-title').textContent = macro.label;
    $('macro-title').style.color = macro.color;
    $('macro-desc').textContent = macro.desc;
    $('macro-ratio').textContent = `Rasio Berita Baik:Buruk = ${bullPct}:${bearPct}`;
    const fBiasTxt = macro.foreignBias > 0.12 ? 'Cenderung Net Buy' : macro.foreignBias < -0.12 ? 'Cenderung Net Sell' : 'Netral';
    $('macro-foreign').textContent = `Bias Asing: ${fBiasTxt}`;

    const active = engine.activeEvents || [];
    const archived = engine.archivedEvents || [];
    $('active-events-count').textContent = String(active.length);
    const fNet = engine.index.foreignNet || 0;
    const fSum = $('news-foreign-summary');
    fSum.textContent = `Net Foreign IHSG: ${fNet >= 0 ? '+' : ''}${formatCompactIDR(fNet)}`;
    fSum.className = `muted-small mono ${directionClass(fNet)}`;

    let sourceList = [];
    if (newsViewMode === 'active') {
      sourceList = active.map((e) => ({ e, isArchived: false }));
    } else if (newsViewMode === 'today') {
      const todayActive = active
        .filter((e) => e.dateISO === engine.currentDate || e.isLongTerm)
        .map((e) => ({ e, isArchived: false }));
      const todayArchived = archived
        .filter((e) => e.dateISO === engine.currentDate || e.archivedDateISO === engine.currentDate)
        .map((e) => ({ e, isArchived: true }));
      sourceList = todayActive.concat(todayArchived);
    } else {
      sourceList = archived.map((e) => ({ e, isArchived: true }));
    }

    const filtered = sourceList.filter((item) => eventFilter === 'ALL' || item.e.type === eventFilter);
    const viewLabel = newsViewMode === 'active' ? 'aktif' : newsViewMode === 'today' ? 'hari ini' : 'arsip';
    $('news-count-label').textContent = `${filtered.length} berita (${viewLabel})`;

    const feed = $('news-feed');
    if (!filtered.length) {
      const emptyMsg = newsViewMode === 'active'
        ? 'Tidak ada berita aktif saat ini.'
        : newsViewMode === 'today'
          ? 'Belum ada berita untuk hari bursa ini.'
          : 'Arsip berita kosong (disimpan maksimal 3 hari setelah non-aktif).';
      feed.innerHTML = `<div class="muted-small" style="text-align:center; padding:18px;">${emptyMsg}</div>`;
      return;
    }

    const retention = ARCHIVE_RETENTION_DAYS || 3;
    feed.innerHTML = filtered.slice(0, 60).map(({ e, isArchived }) => {
      const dateLabel = e.dateISO ? formatShortDate(e.dateISO) : `Hari ${e.dayCreated || engine.day}`;
      const scopeLabel = e.scope === 'market'
        ? 'Pasar (IHSG)'
        : e.scope === 'tier'
          ? `Tier: ${tierLabel(e.target)}`
          : e.scope === 'sector'
            ? `Sektor: ${e.target}`
            : `Saham: ${e.target}`;

      let statusBadge = '';
      if (isArchived) {
        const daysSince = Math.max(0, engine.day - (e.archivedOnDay ?? e.dayCreated ?? engine.day));
        const daysUntilPurge = Math.max(0, retention - daysSince);
        statusBadge = `<span class="nc-chip archived-tag">Non-aktif · Dihapus dlm ${daysUntilPurge} hr</span>`;
      } else if (e.isLongTerm) {
        statusBadge = `<span class="nc-chip longterm">${formatRemainingDuration(e)}</span>`;
      } else {
        statusBadge = `<span class="nc-chip active-live">${formatRemainingDuration(e)}</span>`;
      }

      return `<div class="news-card ${e.sentiment} ${isArchived ? 'archived' : ''}">
      <div class="nc-top">
        <div class="nc-title-wrap">
          <span class="ts-badge ${e.type}">${e.type}</span>
          <span class="nc-title">${e.title}</span>
        </div>
        <span class="nc-meta mono">${dateLabel} · ${e.clock} WIB</span>
      </div>
      <div class="nc-desc">${e.desc}</div>
      <div class="nc-foot">
        <span class="nc-chip">${scopeLabel}</span>
        ${statusBadge}
      </div>
    </div>`;
    }).join('');
  }

  function renderHistoryTab() {
    const tbody = $('history-tbody');
    if (!engine.tradeHistory.length) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="9">Belum ada riwayat transaksi.</td></tr>`;
      return;
    }

    tbody.innerHTML = '';
    for (const r of engine.tradeHistory.slice(0, 50)) {
      const tr = document.createElement('tr');
      const sideClass = r.side === 'BELI' ? 'pos' : 'neg';
      const pnlCell = r.realizedPnL === null
        ? '—'
        : `<span class="${directionClass(r.realizedPnL)}">${r.realizedPnL >= 0 ? '+' : ''}${formatIDR(r.realizedPnL)}</span>`;
      const impVal = r.impactPct || 0;
      const impCell = impVal === 0 ? '0.00%' : `<span class="${directionClass(impVal)}">${formatSignedPct(impVal)}</span>`;
      const dateLabel = r.dateISO ? formatShortDate(r.dateISO) : `H${r.day}`;

      tr.innerHTML = `
      <td class="mono">${dateLabel} ${r.clock}</td>
      <td class="${sideClass}"><strong>${r.side}</strong></td>
      <td><strong>${r.ticker}</strong></td>
      <td class="num mono">${formatNumber(r.lots)}</td>
      <td class="num mono">${formatIDR(r.price)}</td>
      <td class="num mono">${impCell}</td>
      <td class="num mono">${formatIDR(r.fee)}</td>
      <td class="num mono">${formatIDR(r.total)}</td>
      <td class="num mono">${pnlCell}</td>
    `;
      tbody.appendChild(tr);
    }
  }

  function renderDividendsTab() {
    const sched = $('dividend-schedule');
    sched.innerHTML = '';
    const dividendStocks = engine.stockOrder
      .map((t) => engine.stocks[t])
      .filter((s) => s.dividendPerShare > 0)
      .map((s) => ({ s, nextEvent: getNextDividendEvent(s, engine.currentDate) }))
      .sort((a, b) => (a.nextEvent?.dateISO || '9999').localeCompare(b.nextEvent?.dateISO || '9999'))
      .slice(0, 14);

    for (const { s, nextEvent } of dividendStocks) {
      const chip = document.createElement('div');
      const isToday = nextEvent && nextEvent.dateISO === engine.currentDate;
      const perLot = nextEvent ? nextEvent.perShare * CONFIG.LOT_SIZE : s.dividendPerShare * CONFIG.LOT_SIZE;
      chip.className = `div-chip ${isToday ? 'today' : ''}`;
      chip.innerHTML = `<strong>${s.ticker}</strong>: ${formatIDR(perLot)}/lot · ${isToday ? '<strong>Hari ini!</strong>' : (nextEvent ? formatShortDate(nextEvent.dateISO) : '—')}`;
      sched.appendChild(chip);
    }

    const tbody = $('dividend-tbody');
    if (!engine.dividendHistory.length) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="6">Belum ada dividen diterima. Pegang saham pembagi dividen sampai penutupan hari dividen!</td></tr>`;
      return;
    }

    tbody.innerHTML = '';
    for (const d of engine.dividendHistory) {
      const dateLabel = d.dateISO ? formatShortDate(d.dateISO) : `Hari ${d.day}`;
      const tr = document.createElement('tr');
      tr.innerHTML = `
      <td class="mono">${dateLabel}</td>
      <td><strong>${d.ticker}</strong></td>
      <td class="num mono">${formatNumber(d.lots)}</td>
      <td class="num mono">${formatIDR(d.perShare)}</td>
      <td class="num mono">${formatIDR(d.perLot)}</td>
      <td class="num mono pos">+${formatIDR(d.totalAmount)}</td>
    `;
      tbody.appendChild(tr);
    }
  }

  function renderOpenOrdersTab() {
    const open = engine.openOrders || [];
    $('open-orders-count').textContent = String(open.length);
    $('ord-reserved-cash').textContent = formatIDR(engine.getReservedCash());

    const tbody = $('orders-tbody');
    if (!open.length) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="8">Tidak ada order limit yang sedang mengantre di Order Book.</td></tr>`;
      return;
    }

    tbody.innerHTML = '';
    for (const o of open) {
      const s = engine.stocks[o.ticker];
      const tr = document.createElement('tr');
      const sideClass = o.side === 'buy' ? 'pos' : 'neg';
      const sideText = o.side === 'buy' ? 'BELI (BID)' : 'JUAL (ASK)';
      const lockTxt = o.side === 'buy'
        ? formatIDR(o.reservedCash || 0)
        : `${formatNumber(o.remainingLots)} lot`;

      tr.innerHTML = `
      <td class="mono">${o.clock}</td>
      <td class="${sideClass}"><strong>${sideText}</strong></td>
      <td><strong>${o.ticker}</strong></td>
      <td class="num mono">${formatNumber(o.remainingLots)}</td>
      <td class="num mono">${formatIDR(o.price)}</td>
      <td class="num mono">${s ? formatIDR(s.price) : '—'}</td>
      <td class="num mono">${lockTxt}</td>
      <td class="num"><button class="btn-cancel-order" data-cancel="${o.id}">Batal</button></td>
    `;
      tr.querySelector('button').addEventListener('click', () => {
        const res = engine.cancelOrder(o.id);
        if (res.ok) {
          engine.saveToStorage();
          showToast(`Order ${o.side === 'buy' ? 'beli' : 'jual'} ${o.ticker} @ ${formatIDR(o.price)} dibatalkan.`, 'warning');
          renderAll();
        }
      });
      tbody.appendChild(tr);
    }
  }

  function renderOrderBook() {
    const s = engine.stocks[selectedOrderTicker];
    if (!s || !OrderBook) return;
    const book = engine.getOrderBook(s.ticker);
    if (!book) return;

    const stats = OrderBook.getOrderBookStats(book, s);
    const merged = OrderBook.mergePlayerOrdersIntoDisplay(book, engine.openOrders, s.ticker);
    $('obk-ticker').textContent = s.ticker;

    const sigEl = $('obk-signal');
    sigEl.textContent = stats.signal;
    sigEl.className = `obk-signal ${stats.signalClass}`;

    $('obk-bar-bid').style.width = `${stats.bidRatioPct.toFixed(1)}%`;
    $('obk-bar-ask').style.width = `${stats.askRatioPct.toFixed(1)}%`;
    $('obk-bid-pct').textContent = `Bid ${stats.bidRatioPct.toFixed(0)}%`;
    $('obk-ask-pct').textContent = `Ask ${stats.askRatioPct.toFixed(0)}%`;
    $('obk-spread').textContent = stats.spread !== null ? `Spread: ${formatIDR(stats.spread)}` : 'Spread: —';

    const fullMode = orderBookViewMode === 'full';
    ['obk-order-mode-7', 'obk-mode-7'].forEach((id) => $(id).classList.toggle('active', !fullMode));
    ['obk-order-mode-full', 'obk-mode-full'].forEach((id) => $(id).classList.toggle('active', fullMode));

    let maxLot = 1;
    let displayRows;
    if (fullMode) {
      const ladder = OrderBook.buildFullPriceLadder(book, s, engine.openOrders);
      const bids = ladder.filter((row) => row.bidLots > 0).sort((a, b) => b.price - a.price);
      const asks = ladder.filter((row) => row.askLots > 0).sort((a, b) => a.price - b.price);
      const levels = Math.max(bids.length, asks.length);
      displayRows = Array.from({ length: levels }, (_, i) => {
        const bid = bids[i];
        const ask = asks[i];
        return {
          bid: bid
            ? { price: bid.price, lots: bid.bidLots, myLots: bid.myBid }
            : { price: s.arb, lots: 0, myLots: 0 },
          ask: ask
            ? { price: ask.price, lots: ask.askLots, myLots: ask.myAsk }
            : { price: s.ara, lots: 0, myLots: 0 },
          isLast: Boolean(bid?.isLast || ask?.isLast),
        };
      });
    } else {
      const levels = Math.max(merged.bids.length, merged.asks.length);
      displayRows = Array.from({ length: levels }, (_, i) => ({
        bid: merged.bids[i] || { price: s.arb, lots: 0, myLots: 0 },
        ask: merged.asks[i] || { price: s.ara, lots: 0, myLots: 0 },
        isLast: false,
      }));
    }
    for (const row of displayRows) {
      if (row.bid.lots > maxLot) maxLot = row.bid.lots;
      if (row.ask.lots > maxLot) maxLot = row.ask.lots;
    }

    let html = '';
    for (const row of displayRows) {
      const b = row.bid;
      const a = row.ask;
      const bPct = Math.min(100, (b.lots / maxLot) * 100).toFixed(1);
      const aPct = Math.min(100, (a.lots / maxLot) * 100).toFixed(1);
      const bYou = b.myLots > 0 ? `<span class="you-badge" title="Antrean Anda: ${b.myLots} lot">YOU</span>` : '';
      const aYou = a.myLots > 0 ? `<span class="you-badge" title="Antrean Anda: ${a.myLots} lot">YOU</span>` : '';

      html += `<div class="obk-row ${row.isLast ? 'is-last' : ''}">
      <div class="obk-cell obk-bid ${b.lots > 0 ? 'clickable' : ''} ${b.myLots > 0 ? 'has-my-order' : ''}" data-pick-price="${b.lots > 0 ? b.price : ''}" data-pick-side="buy">
        <div class="obk-depth" style="width:${bPct}%"></div>
        <span>${b.lots > 0 ? formatNumber(b.lots) : '—'}${bYou}</span>
        <span class="obk-bid-price">${b.lots > 0 ? formatNumber(b.price) : '—'}</span>
      </div>
      <div class="obk-cell obk-ask ${a.lots > 0 ? 'clickable' : ''} ${a.myLots > 0 ? 'has-my-order' : ''}" data-pick-price="${a.lots > 0 ? a.price : ''}" data-pick-side="sell">
        <div class="obk-depth" style="width:${aPct}%"></div>
        <span class="obk-ask-price">${a.lots > 0 ? formatNumber(a.price) : '—'}</span>
        <span>${a.lots > 0 ? formatNumber(a.lots) : '—'}${aYou}</span>
      </div>
    </div>`;
    }
    const rowsEl = $('obk-rows');
    const previousScrollTop = rowsEl.scrollTop;
    rowsEl.classList.toggle('full', fullMode);
    rowsEl.innerHTML = html;
    if (fullMode) rowsEl.scrollTop = previousScrollTop;
    rowsEl.querySelectorAll('.obk-cell.clickable').forEach((cell) => {
      cell.addEventListener('click', () => {
        const p = Number(cell.dataset.pickPrice);
        if (!p) return;
        orderType = 'limit';
        $('order-price-input').value = p;
        $('order-price-input').step = getTickSize(p);
        renderOrderPanel();
      });
    });
    $('obk-total-bid').textContent = `Total Bid: ${formatNumber(stats.totalBid)}`;
    $('obk-total-ask').textContent = `Total Offer: ${formatNumber(stats.totalAsk)}`;
  }

  function renderSaveManager() {
    if (!SaveStorage) return;
    const autoMeta = SaveStorage.getAutoMeta();
    const autoEl = $('save-auto-info');
    if (autoMeta.exists && autoMeta.summary) {
      const dt = autoMeta.savedAt ? new Date(autoMeta.savedAt).toLocaleString('id-ID') : '—';
      autoEl.textContent = `${formatShortDate(autoMeta.summary.dateISO)} · Kas ${formatCompactIDR(autoMeta.summary.cash)} · IHSG ${formatNumber(autoMeta.summary.indexValue, 2)} (${dt})`;
    } else {
      autoEl.textContent = 'Belum ada auto-save tersimpan.';
    }

    const list = $('save-slots-list');
    const slots = SaveStorage.listSlots();
    list.innerHTML = '';
    for (const sl of slots) {
      const card = document.createElement('div');
      card.className = 'save-slot-card';
      const info = sl.exists && sl.summary
        ? `${formatShortDate(sl.summary.dateISO)} · Kas ${formatCompactIDR(sl.summary.cash)} · IHSG ${formatNumber(sl.summary.indexValue, 2)}`
        : 'Slot kosong';
      card.innerHTML = `
      <div>
        <div class="save-slot-title">Slot ${sl.slot}</div>
        <div class="muted-small">${info}</div>
      </div>
      <div class="save-slot-actions">
        <button class="btn btn-primary" data-save-slot="${sl.slot}">Simpan</button>
        <button class="btn btn-ghost" data-load-slot="${sl.slot}" ${sl.exists ? '' : 'disabled'}>Muat</button>
        <button class="btn btn-ghost" data-del-slot="${sl.slot}" ${sl.exists ? '' : 'disabled'}>Hapus</button>
      </div>
    `;
      card.querySelector(`[data-save-slot="${sl.slot}"]`).addEventListener('click', async () => {
        const res = await SaveStorage.saveSlot(sl.slot, engine.getSnapshot(), `Slot ${sl.slot}`);
        if (res.ok) {
          showToast(`Progres disimpan ke Slot ${sl.slot}.`, 'success');
          renderSaveManager();
        } else {
          showToast(res.error || 'Gagal menyimpan slot.', 'error');
        }
      });
      card.querySelector(`[data-load-slot="${sl.slot}"]`).addEventListener('click', async () => {
        const env = await SaveStorage.loadFullSlot(sl.slot);
        if (env && env.data && engine.applySnapshot(env.data)) {
          stopTimerLoop();
          engine.saveToStorage();
          selectedChartTicker = 'IHSG';
          selectedOrderTicker = engine.stockOrder[0];
          buildStaticSelects();
          renderAll();
          renderSaveManager();
          showToast(`Slot ${sl.slot} dimuat (${formatShortDate(engine.currentDate)}).`, 'success');
        } else {
          showToast(`Slot ${sl.slot} tidak valid atau kosong.`, 'error');
        }
      });
      card.querySelector(`[data-del-slot="${sl.slot}"]`).addEventListener('click', async () => {
        const deleted = await SaveStorage.deleteSlot(sl.slot);
        if (!deleted) {
          showToast(`Gagal menghapus Slot ${sl.slot}.`, 'error');
          return;
        }
        showToast(`Slot ${sl.slot} dihapus.`, 'info');
        renderSaveManager();
      });
      list.appendChild(card);
    }
  }

  function renderInfoTab() {
    const s = engine.stocks[selectedOrderTicker];
    if (!s || !Financials) return;
    const weight = engine.getStockWeightPct(s.ticker);

    $('info-ticker').textContent = s.ticker;
    $('info-price').textContent = formatIDR(s.price);
    $('info-name').textContent = `${s.name} · ${s.sector}`;
    $('info-tier').textContent = `Tier: ${tierLabel(s.tier)}`;
    $('info-weight').textContent = `Bobot: ${weight.toFixed(2)}%`;
    if (s.dividendPerShare > 0) {
      const nextDiv = getNextDividendEvent(s, engine.currentDate);
      const perLot = nextDiv ? nextDiv.perShare * CONFIG.LOT_SIZE : s.dividendPerShare * CONFIG.LOT_SIZE;
      $('info-dividend').textContent = `Div: ${formatIDR(perLot)}/lot (${nextDiv ? formatShortDate(nextDiv.dateISO) : '—'})`;
    } else {
      $('info-dividend').textContent = 'Div: Tidak rutin';
    }
    $('info-limits').textContent = `ARB: ${formatIDR(s.arb)} · ARA: ${formatIDR(s.ara)} · Kap: ${formatCompactIDR(s.price * s.sharesOutstanding)}`;
    const outstandingLots = Math.floor(s.sharesOutstanding / CONFIG.LOT_SIZE);
    const freeFloatLots = s.freeFloatLots ?? Math.floor((s.freeFloatPct || CONFIG.BEI_FREE_FLOAT_MIN_PCT) * s.sharesOutstanding / (100 * CONFIG.LOT_SIZE));
    $('info-ownership').textContent =
      `Saham beredar: ${formatNumber(s.sharesOutstanding)} lembar (${formatNumber(outstandingLots)} lot) · ` +
      `Free Float: ${Number(s.freeFloatPct || CONFIG.BEI_FREE_FLOAT_MIN_PCT).toFixed(1)}% (${formatNumber(freeFloatLots)} lot)`;
    const holders = (s.majorShareholders || []).filter((holder) => holder.pct >= 5);
    $('info-shareholders').textContent = holders.length
      ? `Pemegang ≥5%: ${holders.map((holder) => `${holder.name} ${holder.pct.toFixed(1)}%`).join(' · ')}`
      : 'Pemegang ≥5%: Tidak ada pemegang tercatat';

    const { report, upcoming } = Financials.getLatestReleasedReport(s, engine.currentDate);
    const stEl = $('lk-status');
    const displayRep = (upcoming && upcoming.status === 'TIDAK RILIS') ? upcoming : report;
    stEl.textContent = displayRep.status;
    stEl.className = `lk-status ${displayRep.status.split(' ')[0]}`;

    $('lk-meta').textContent = `Tahun Buku ${displayRep.fiscalYear} · Rilis: ${formatShortDate(displayRep.releaseDateISO)}`;

    const grid = $('lk-grid');
    const ratiosEl = $('lk-ratios');
    if (displayRep.status === 'TIDAK RILIS') {
      grid.innerHTML = `<div class="lk-item" style="grid-column:1/-1"><span>Status</span><strong class="neg">Tidak Menyampaikan Laporan</strong></div>`;
      ratiosEl.innerHTML = `<div class="lk-ratio-pill"><span>P/E</span><strong>—</strong></div><div class="lk-ratio-pill"><span>PBV</span><strong>—</strong></div><div class="lk-ratio-pill"><span>ROE</span><strong>—</strong></div>`;
      $('lk-note').textContent = displayRep.note;
    } else {
      const r = Financials.computeLiveRatios(s, displayRep);
      grid.innerHTML = `
      <div class="lk-item"><span>Total Aset</span><strong>${formatCompactIDR(displayRep.assets)}</strong></div>
      <div class="lk-item"><span>Total Utang</span><strong>${formatCompactIDR(displayRep.liabilities)}</strong></div>
      <div class="lk-item"><span>Ekuitas</span><strong>${formatCompactIDR(displayRep.equity)}</strong></div>
      <div class="lk-item"><span>Laba Bersih</span><strong class="${directionClass(displayRep.netIncome)}">${formatCompactIDR(displayRep.netIncome)}</strong></div>
      <div class="lk-item"><span>Dividen Tahunan</span><strong>${formatCompactIDR(displayRep.dividendTotal)}</strong></div>
      <div class="lk-item"><span>EPS (Laba/lbr)</span><strong>${formatIDR(Math.round(displayRep.eps))}</strong></div>
    `;
      ratiosEl.innerHTML = `
      <div class="lk-ratio-pill"><span>P/E</span><strong>${r.pe !== null ? r.pe.toFixed(1) + 'x' : 'Rugi'}</strong></div>
      <div class="lk-ratio-pill"><span>PBV</span><strong>${r.pbv !== null ? r.pbv.toFixed(2) + 'x' : '—'}</strong></div>
      <div class="lk-ratio-pill"><span>ROE</span><strong class="${directionClass(r.roe)}">${r.roe !== null ? r.roe.toFixed(1) + '%' : '—'}</strong></div>
      <div class="lk-ratio-pill"><span>DER</span><strong>${r.der !== null ? r.der.toFixed(2) + 'x' : '—'}</strong></div>
      <div class="lk-ratio-pill"><span>Div Yield</span><strong>${r.divYield !== null ? r.divYield.toFixed(2) + '%' : '—'}</strong></div>
      <div class="lk-ratio-pill"><span>Status</span><strong>${displayRep.status}</strong></div>
    `;
      const upcomingNote = upcoming && upcoming.status === 'TERLAMBAT'
        ? ` (Lapkeu ${upcoming.fiscalYear} terlambat, est. ${formatShortDate(upcoming.releaseDateISO)})`
        : '';
      $('lk-note').textContent = displayRep.note + upcomingNote;
    }
  }

  function renderFullOrderBookTab() {
    const s = engine.stocks[selectedOrderTicker];
    if (!s || !OrderBook) return;
    const book = engine.getOrderBook(s.ticker);
    if (!book) return;

    $('obk-full-ticker').textContent = s.ticker;
    $('flow-trade-val').textContent = formatCompactIDR(s.tradeValue || 0);
    const fEl = $('flow-foreign-val');
    const fNet = s.foreignNet || 0;
    fEl.textContent = `${fNet >= 0 ? '+' : ''}${formatCompactIDR(fNet)}`;
    fEl.className = directionClass(fNet);

    const dEl = $('flow-domestic-val');
    const dNet = s.domesticNet || 0;
    dEl.textContent = `${dNet >= 0 ? '+' : ''}${formatCompactIDR(dNet)}`;
    dEl.className = directionClass(dNet);

    $('obk-mode-7').classList.toggle('active', orderBookViewMode === '7');
    $('obk-mode-full').classList.toggle('active', orderBookViewMode === 'full');

    const wrap = $('obk-full-wrap');
    const previousScrollTop = wrap.scrollTop;
    let displayRows;
    if (orderBookViewMode === 'full') {
      const ladder = OrderBook.buildFullPriceLadder(book, s, engine.openOrders);
      const bids = ladder.filter((row) => row.bidLots > 0).sort((a, b) => b.price - a.price);
      const asks = ladder.filter((row) => row.askLots > 0).sort((a, b) => a.price - b.price);
      const levels = Math.max(bids.length, asks.length);
      displayRows = Array.from({ length: levels }, (_, i) => {
        const bid = bids[i];
        const ask = asks[i];
        return {
          bid: bid
            ? { price: bid.price, lots: bid.bidLots, myLots: bid.myBid }
            : { price: s.arb, lots: 0, myLots: 0 },
          ask: ask
            ? { price: ask.price, lots: ask.askLots, myLots: ask.myAsk }
            : { price: s.ara, lots: 0, myLots: 0 },
          isLast: Boolean(bid?.isLast || ask?.isLast),
        };
      });
    } else {
      const merged = OrderBook.mergePlayerOrdersIntoDisplay(book, engine.openOrders, s.ticker);
      const levels = Math.max(merged.bids.length, merged.asks.length);
      displayRows = Array.from({ length: levels }, (_, i) => ({
        bid: merged.bids[i] || { price: s.arb, lots: 0, myLots: 0 },
        ask: merged.asks[i] || { price: s.ara, lots: 0, myLots: 0 },
        isLast: false,
      }));
    }
    const maxLot = Math.max(1, ...displayRows.flatMap((row) => [row.bid.lots, row.ask.lots]));
    wrap.innerHTML = displayRows.map((row) => {
      const b = row.bid;
      const a = row.ask;
      const bPct = Math.min(100, (b.lots / maxLot) * 100).toFixed(1);
      const aPct = Math.min(100, (a.lots / maxLot) * 100).toFixed(1);
      const bYou = b.myLots > 0 ? '<span class="you-badge">YOU</span>' : '';
      const aYou = a.myLots > 0 ? '<span class="you-badge">YOU</span>' : '';
      return `<div class="obk-row ${row.isLast ? 'is-last' : ''}">
        <div class="obk-cell obk-bid ${b.lots > 0 ? 'clickable' : ''}" data-pick-price="${b.lots > 0 ? b.price : ''}" data-pick-side="buy">
          <div class="obk-depth" style="width:${bPct}%"></div>
          <span>${b.lots > 0 ? formatNumber(b.lots) : '—'}${bYou}</span>
          <span class="obk-bid-price">${b.lots > 0 ? formatNumber(b.price) : '—'}</span>
        </div>
        <div class="obk-cell obk-ask ${a.lots > 0 ? 'clickable' : ''}" data-pick-price="${a.lots > 0 ? a.price : ''}" data-pick-side="sell">
          <div class="obk-depth" style="width:${aPct}%"></div>
          <span class="obk-ask-price">${a.lots > 0 ? formatNumber(a.price) : '—'}</span>
          <span>${a.lots > 0 ? formatNumber(a.lots) : '—'}${aYou}</span>
        </div>
      </div>`;
    }).join('');
    wrap.scrollTop = previousScrollTop;
    wrap.querySelectorAll('.obk-cell.clickable').forEach((cell) => {
      cell.addEventListener('click', () => {
        const price = Number(cell.dataset.pickPrice);
        if (!price) return;
        orderType = 'limit';
        setOrderSide(cell.dataset.pickSide);
        $('order-price-input').value = price;
        $('order-price-input').step = getTickSize(price);
        switchRightTab('order');
      });
    });

    // Running Trade khusus saham yang sedang dipilih
    $('rt-stock-ticker').textContent = s.ticker;
    const stTrades = (engine.stockTrades && engine.stockTrades[s.ticker]) || [];
    const stTbody = $('rt-stock-tbody');
    if (!stTrades.length) {
      stTbody.innerHTML = `<tr class="empty-row"><td colspan="4">Menunggu transaksi ${s.ticker}...</td></tr>`;
    } else {
      stTbody.innerHTML = stTrades.slice(0, 15).map((t) => {
        const cls = t.side === 'HAKA' ? 'pos' : 'neg';
        const you = t.isYou ? '<span class="you-badge">YOU</span>' : '';
        return `<tr>
        <td>${t.clock}${you}</td>
        <td class="num ${cls}">${formatIDR(t.price)}</td>
        <td class="num">${formatNumber(t.lots)}</td>
        <td class="num ${cls}"><strong>${t.side}</strong></td>
      </tr>`;
      }).join('');
    }
  }

  function renderAllRunningTrade() {
    const trades = engine.runningTrades || [];
    $('rt-all-count').textContent = `${trades.length} transaksi terbaru`;
    const tbody = $('rt-all-tbody');
    if (!trades.length) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="6">Menunggu transaksi pasar dimulai...</td></tr>`;
      return;
    }
    tbody.innerHTML = trades.slice(0, 20).map((t) => {
      const cls = t.side === 'HAKA' ? 'pos' : 'neg';
      const pctCls = directionClass(t.chgPct);
      const you = t.isYou ? '<span class="you-badge">YOU</span>' : '';
      return `<tr>
      <td>${t.clock}</td>
      <td><strong>${t.ticker}</strong>${you}</td>
      <td class="num ${cls}">${formatIDR(t.price)}</td>
      <td class="num ${pctCls}">${formatSignedPct(t.chgPct)}</td>
      <td class="num">${formatNumber(t.lots)}</td>
      <td class="num ${cls}"><strong>${t.side}</strong></td>
    </tr>`;
    }).join('');
  }

  function renderUpcomingIpos() {
    const container = $('ipo-announcements');
    const upcoming = engine.getUpcomingIpos(6);
    container.innerHTML = '';

    if (!upcoming.length) {
      const empty = document.createElement('p');
      empty.className = 'ipo-empty muted-small';
      empty.textContent = 'Belum ada jadwal IPO mendatang.';
      container.appendChild(empty);
      return;
    }

    const todayUtc = Date.parse(`${engine.currentDate}T00:00:00Z`);
    const fragment = document.createDocumentFragment();
    for (const ipo of upcoming) {
      const daysUntil = Math.max(0, Math.round((Date.parse(`${ipo.dateISO}T00:00:00Z`) - todayUtc) / 86_400_000));
      const card = document.createElement('article');
      card.className = 'ipo-card';

      const identity = document.createElement('div');
      identity.className = 'ipo-identity';
      const ticker = document.createElement('strong');
      ticker.className = 'ipo-ticker mono';
      ticker.textContent = ipo.ticker || 'Emiten baru';
      const company = document.createElement('span');
      company.className = 'ipo-company';
      company.textContent = ipo.ticker ? `PT ${ipo.ticker} ${ipo.sector} Tbk` : `Emiten baru · ${ipo.sector}`;
      identity.append(ticker, company);

      const details = document.createElement('div');
      details.className = 'ipo-details';
      const sector = document.createElement('span');
      sector.textContent = `${ipo.sector} · ${tierLabel(ipo.tier)}`;
      const date = document.createElement('strong');
      date.textContent = formatLongDate(ipo.dateISO);
      const countdown = document.createElement('span');
      countdown.className = 'ipo-countdown';
      countdown.textContent = daysUntil === 0 ? 'Listing hari ini' : `Listing ${daysUntil} hari lagi`;
      details.append(sector, date, countdown);

      card.append(identity, details);
      fragment.appendChild(card);
    }
    container.appendChild(fragment);
  }

  function switchRightTab(target) {
    document.querySelectorAll('.rtab-btn').forEach((b) => b.classList.toggle('active', b.dataset.rtab === target));
    document.querySelectorAll('.rtab-content').forEach((c) => c.classList.toggle('active', c.id === `rtab-${target}`));
  }

  function renderAll() {
    renderHud();
    renderUpcomingIpos();
    renderMarketList();
    updateOrderSelectPriceLabels();
    renderChartSection();
    renderInfoTab();
    renderOrderPanel();
    renderOrderBook();
    renderFullOrderBookTab();
    renderAllRunningTrade();
    renderPortfolioTab();
    renderOpenOrdersTab();
    renderNewsTab();
    renderHistoryTab();
    renderDividendsTab();
  }

  function setOrderSide(side) {
    orderSide = side;
    $('side-buy').classList.toggle('active', side === 'buy');
    $('side-sell').classList.toggle('active', side === 'sell');
    renderOrderPanel();
  }

  function startTimerLoop() {
    if (!orderBookIntervalId) {
      // Refresh displayed order books once per browser frame; market calculations batch elapsed 480 Hz steps.
      orderBookIntervalId = setInterval(() => {
        if (engine.sessionState === 'running') {
          renderOrderBook();
          renderFullOrderBookTab();
        }
      }, 1000 / 60);
    }
    if (simRafId) return;
    lastFrameTs = performance.now();
    lastChartFrameTs = 0;

    const frame = (now) => {
      if (engine.sessionState !== 'running' && engine.sessionState !== 'halted') {
        stopTimerLoop();
        return;
      }

      const dtSec = Math.min(0.1, Math.max(0.001, (now - lastFrameTs) / 1000));
      lastFrameTs = now;

      const res = engine.stepHighSpeed(dtSec, selectedOrderTicker);
      updateMarketListPrices();

      if (res.filledOrders && res.filledOrders.length > 0) {
        for (const fo of res.filledOrders) {
          showToast(`ORDER MATCH! ${fo.side} ${fo.lots} lot ${fo.ticker} @ ${formatIDR(fo.price)}`, 'success');
        }
        engine.saveToStorage();
      }
      if (res.spawnedEvent) {
        const evtType = res.spawnedEvent.sentiment === 'bearish' ? 'error' : res.spawnedEvent.type === 'BANDAR' ? 'warning' : 'info';
        showToast(`[${res.spawnedEvent.type}] ${res.spawnedEvent.title}`, evtType);
      }
      if (res.haltStarted && engine.halt) {
        showToast(`${engine.halt.label}: ${engine.halt.reason}`, 'error');
      }
      if (res.haltEnded && !res.sessionBreak && !res.closed) {
        showToast('Trading Halt berakhir. Perdagangan dilanjutkan kembali.', 'success');
      }

      if (res.phaseChanged === 'regular') {
        showToast('Pre-Opening selesai (09:00). Harga pembukaan terkunci — Sesi I dimulai!', 'success');
      }
      if (res.phaseChanged === 'preclose') {
        showToast('Sesi II selesai (16:00). Memasuki Pre-Closing 15 menit (16:00–16:15).', 'warning');
      }
      if (res.isFullSecond || res.sessionBreak || res.closed || res.haltStarted) {
        renderAll();
        if (engine.tick % 5 === 0) {
          engine.saveToStorage();
        }
      } else {
        // Simulasi berjalan 480 Hz; visual mengikuti refresh rate layar melalui requestAnimationFrame.
        if (now - lastChartFrameTs >= CONFIG.MARKET_UPDATE_STEP_SEC * 1000) {
          lastChartFrameTs = now;
          renderHud();
          renderChartSection();
          renderOrderPanel();
          renderAllRunningTrade();
        }
      }

      if (res.sessionBreak) {
        stopTimerLoop();
        engine.saveToStorage();
        showToast('Sesi I selesai (12:00:00 WIB). Klik "Lanjut Sesi II (13:30)" untuk melanjutkan.', 'warning');
        return;
      }
      if (res.closed) {
        stopTimerLoop();
        engine.saveToStorage();
        openDayEndModal(res.summary);
        return;
      }

      simRafId = requestAnimationFrame(frame);
    };

    simRafId = requestAnimationFrame(frame);
  }

  function stopTimerLoop() {
    if (simRafId) {
      cancelAnimationFrame(simRafId);
      simRafId = null;
    }
    lastFrameTs = null;
    if (orderBookIntervalId) {
      clearInterval(orderBookIntervalId);
      orderBookIntervalId = null;
    }
  }

  function openDayEndModal(summary) {
    if (!summary) return;
    const dateLong = summary.dateISO ? formatLongDate(summary.dateISO) : `Hari Bursa ${summary.day}`;
    $('modal-eyebrow').textContent = `Penutupan Bursa · 16:00 WIB · ARA: ${summary.araCount || 0} · ARB: ${summary.arbCount || 0}`;
    $('modal-title').textContent = `Ringkasan ${dateLong}`;

    $('modal-kpis').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Penutupan Indeks IHSG</div>
      <div class="kpi-val mono">${formatNumber(summary.index.close, 2)}</div>
      <div class="kpi-sub mono ${directionClass(summary.index.change)}">
        ${summary.index.change >= 0 ? '+' : ''}${formatNumber(summary.index.change, 2)} (${formatSignedPct(summary.index.changePct)})
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">P/L Hari Ini</div>
      <div class="kpi-val mono ${directionClass(summary.portfolio.dailyPnL)}">
        ${summary.portfolio.dailyPnL >= 0 ? '+' : ''}${formatIDR(summary.portfolio.dailyPnL)}
      </div>
      <div class="kpi-sub mono ${directionClass(summary.portfolio.dailyPnL)}">
        ${formatSignedPct(summary.portfolio.dailyPnLPct)}
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Total Aset (Kas + Saham)</div>
      <div class="kpi-val mono">${formatIDR(summary.portfolio.netWorth)}</div>
      <div class="kpi-sub mono ${directionClass(summary.portfolio.totalPnL)}">
        Total: ${summary.portfolio.totalPnL >= 0 ? '+' : ''}${formatIDR(summary.portfolio.totalPnL)} (${formatSignedPct(summary.portfolio.totalPnLPct)})
      </div>
    </div>
  `;

    const divSection = $('modal-dividend-section');
    const divList = $('modal-dividend-list');
    if (summary.dividendsPaidToday.length > 0) {
      divSection.classList.remove('hidden');
      divList.innerHTML = summary.dividendsPaidToday
        .map(
          (d) => `<div class="div-paid-item">
          <span><strong>${d.ticker}</strong> (${formatNumber(d.lots)} lot × ${formatIDR(d.perLot)}/lot)</span>
          <strong class="mono pos">+${formatIDR(d.totalAmount)}</strong>
        </div>`
        )
        .join('');
    } else {
      divSection.classList.add('hidden');
      divList.innerHTML = '';
    }

    $('modal-gainers-tbody').innerHTML = (summary.gainers || [])
      .map((s) => `<tr>
      <td><strong>${s.ticker}</strong> ${s.limitStatus === 'ARA' ? '<span class="badge-limit ARA">ARA</span>' : ''}</td>
      <td class="num mono">${formatIDR(s.close)}</td>
      <td class="num mono pos">${formatSignedPct(s.changePct)}</td>
    </tr>`).join('');

    $('modal-losers-tbody').innerHTML = (summary.losers || [])
      .map((s) => `<tr>
      <td><strong>${s.ticker}</strong> ${s.limitStatus === 'ARB' ? '<span class="badge-limit ARB">ARB</span>' : ''}</td>
      <td class="num mono">${formatIDR(s.close)}</td>
      <td class="num mono neg">${formatSignedPct(s.changePct)}</td>
    </tr>`).join('');

    $('day-end-modal').classList.remove('hidden');
  }

  function advanceNextDay() {
    $('day-end-modal').classList.add('hidden');
    if (engine.advanceToNextDay()) {
      if (!engine.stocks[selectedOrderTicker]) selectedOrderTicker = engine.stockOrder[0];
      if (selectedChartTicker !== 'IHSG' && !engine.stocks[selectedChartTicker]) selectedChartTicker = 'IHSG';
      buildStaticSelects();
      syncLimitPriceToMarket();
      engine.saveToStorage();
      renderAll();
      startTimerLoop();
      if (engine.lastMacroChanged) {
        showToast(`Perubahan Makro: ${engine.lastMacroChanged.label} (${Math.round(engine.lastMacroChanged.bullProb * 100)}:${100 - Math.round(engine.lastMacroChanged.bullProb * 100)})`, 'warning');
        engine.lastMacroChanged = null;
      } else {
        showToast(`${formatShortDate(engine.currentDate)} — Sesi I dibuka (3 menit).`, 'success');
      }
    }
  }

  function bindEvents() {
    $('card-IHSG').addEventListener('click', () => {
      selectedChartTicker = 'IHSG';
      renderAll();
    });

    $('btn-session-toggle').addEventListener('click', () => {
      if (engine.sessionState === 'ready' || engine.sessionState === 'paused') {
        engine.startSession();
        startTimerLoop();
        showToast(`${formatShortDate(engine.currentDate)} — Sesi ${engine.sessionNumber} berjalan.`, 'info');
      } else if (engine.sessionState === 'break') {
        engine.startSession2();
        startTimerLoop();
        showToast(`${formatShortDate(engine.currentDate)} — Sesi II dibuka (13:30 - 16:00 WIB).`, 'success');
      } else if (engine.sessionState === 'running') {
        engine.pauseSession();
        stopTimerLoop();
        engine.saveToStorage();
        showToast('Sesi dijeda sementara.', 'warning');
      } else if (engine.sessionState === 'closed') {
        advanceNextDay();
        return;
      }
      renderAll();
    });

    // Skip Hari (fast-forward penuh sampai 16:00 WIB)
    $('btn-skip-day').addEventListener('click', async () => {
      if (engine.sessionState === 'closed') return;
      stopTimerLoop();
      const skipButton = $('btn-skip-day');
      const sessionButton = $('btn-session-toggle');
      skipButton.disabled = true;
      skipButton.textContent = 'Memproses...';
      sessionButton.disabled = true;

      try {
        const res = await engine.skipCurrentDay();
        if (!res.ok) {
          showToast(res.error || 'Tidak dapat melakukan skip hari.', 'error');
          return;
        }
        engine.saveToStorage();
        renderAll();

        const extraNotes = [];
        if (res.eventsToday && res.eventsToday.length > 0) extraNotes.push(`${res.eventsToday.length} berita`);
        if (res.filledOrders && res.filledOrders.length > 0) extraNotes.push(`${res.filledOrders.length} order match`);
        if (res.haltTriggered) extraNotes.push('sempat Trading Halt');
        if (res.suspended) extraNotes.push('SUSPEND');
        const noteStr = extraNotes.length ? ` (${extraNotes.join(', ')})` : '';
        showToast(`Skip selesai: ${formatShortDate(engine.currentDate)}${noteStr}.`, 'info');
        openDayEndModal(res.summary);
      } finally {
        skipButton.textContent = 'Skip Hari ⏭';
        skipButton.disabled = engine.sessionState === 'closed';
        renderHud();
      }
    });

    $('btn-reset').addEventListener('click', async () => {
      const confirmed = window.confirm('Reset seluruh simulasi kembali ke Jumat, 1 Januari 2027 dengan modal awal Rp 1.000.000.000?');
      if (!confirmed) return;
      stopTimerLoop();
      if (SaveStorage) {
        try {
          await SaveStorage.clearAuto();
        } catch (error) {
          showToast(`Gagal membersihkan histori tersimpan: ${error.message}`, 'error');
        }
      }
      engine.reset();
      selectedChartTicker = 'IHSG';
      selectedOrderTicker = engine.stockOrder[0];
      buildStaticSelects();
      renderAll();
      showToast('Simulasi berhasil direset ke Rp 1.000.000.000.', 'info');
    });

    // Save Manager modal & Export/Import file .json
    $('btn-save-manager').addEventListener('click', () => {
      renderSaveManager();
      $('save-manager-modal').classList.remove('hidden');
    });
    $('btn-close-save-modal').addEventListener('click', () => {
      $('save-manager-modal').classList.add('hidden');
    });
    $('btn-save-now').addEventListener('click', async () => {
      if (!SaveStorage) return;
      const res = await SaveStorage.saveAuto(engine.getSnapshot());
      if (res.ok) {
        showToast('Auto-save berhasil diperbarui.', 'success');
        renderSaveManager();
      } else {
        showToast(res.error || 'Gagal menyimpan.', 'error');
      }
    });
    $('btn-export-save').addEventListener('click', () => {
      if (!SaveStorage) return;
      const res = SaveStorage.exportToFile(engine.getSnapshot({ full: true }), `H${engine.day}`);
      if (res.ok) {
        showToast(`File ${res.filename} diunduh. Simpan ke folder saves/.`, 'success');
      }
    });
    $('import-save-file').addEventListener('change', async (e) => {
      if (!SaveStorage) return;
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      const res = await SaveStorage.importFromFile(file);
      if (!res.ok) {
        showToast(res.error, 'error');
        return;
      }
      if (engine.applySnapshot(res.envelope.data)) {
        stopTimerLoop();
        engine.saveToStorage();
        selectedChartTicker = 'IHSG';
        selectedOrderTicker = engine.stockOrder[0];
        buildStaticSelects();
        renderAll();
        renderSaveManager();
        showToast(`Save file berhasil dimuat (${formatShortDate(engine.currentDate)}).`, 'success');
      } else {
        showToast('Isi file save tidak cocok dengan versi IHSG-75 ini.', 'error');
      }
    });

    // Screener controls
    $('stock-search').addEventListener('input', (e) => {
      searchQuery = e.target.value;
      renderMarketList();
    });

    document.querySelectorAll('#tier-pills .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        tierFilter = btn.dataset.tier;
        document.querySelectorAll('#tier-pills .pill-btn').forEach((b) => b.classList.toggle('active', b === btn));
        renderMarketList();
      });
    });

    $('sector-filter').addEventListener('change', (e) => {
      sectorFilter = e.target.value;
      renderMarketList();
    });

    $('stock-sort').addEventListener('change', (e) => {
      sortMode = e.target.value;
      renderMarketList();
    });

    // News View toggle (Aktif Saja / Hari Ini / Arsip 3 Hari)
    document.querySelectorAll('#news-view-toggle .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        newsViewMode = btn.dataset.nview;
        document.querySelectorAll('#news-view-toggle .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        renderNewsTab();
      });
    });

    // Event filter
    document.querySelectorAll('#event-filter-pills .pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        eventFilter = btn.dataset.evt;
        document.querySelectorAll('#event-filter-pills .pill-btn').forEach((b) => b.classList.toggle('active', b === btn));
        renderNewsTab();
      });
    });

    // Timeframe & Chart Mode toggles
    document.querySelectorAll('[data-tf]').forEach((btn) => {
      btn.addEventListener('click', () => {
        chartTimeframe = btn.dataset.tf;
        document.querySelectorAll('[data-tf]').forEach((b) => b.classList.toggle('active', b === btn));
        renderChartSection();
      });
    });

    document.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        chartMode = btn.dataset.mode;
        document.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('active', b === btn));
        renderChartSection();
      });
    });

    // Right panel 3-tab switching (Order / Info Umum / Order Book)
    document.querySelectorAll('.rtab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchRightTab(btn.dataset.rtab);
      });
    });

    // Order Book mode toggle (7 Level vs Penuh ARB-ARA)
    $('obk-mode-7').addEventListener('click', () => {
      orderBookViewMode = '7';
      renderOrderBook();
      renderFullOrderBookTab();
    });
    $('obk-mode-full').addEventListener('click', () => {
      orderBookViewMode = 'full';
      renderOrderBook();
      renderFullOrderBookTab();
    });
    $('obk-order-mode-7').addEventListener('click', () => {
      orderBookViewMode = '7';
      renderOrderBook();
      renderFullOrderBookTab();
    });
    $('obk-order-mode-full').addEventListener('click', () => {
      orderBookViewMode = 'full';
      renderOrderBook();
      renderFullOrderBookTab();
    });

    // Bottom tabs
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
        document.querySelectorAll('.tab-content').forEach((c) => c.classList.toggle('active', c.id === `tab-${target}`));
      });
    });

    // Order panel
    $('side-buy').addEventListener('click', () => setOrderSide('buy'));
    $('side-sell').addEventListener('click', () => setOrderSide('sell'));

    $('order-stock-select').addEventListener('change', (e) => {
      selectedOrderTicker = e.target.value;
      selectedChartTicker = e.target.value;
      syncLimitPriceToMarket();
      renderAll();
    });

    // Order Type toggle (Limit vs Market)
    $('otype-limit').addEventListener('click', () => {
      orderType = 'limit';
      syncLimitPriceToMarket();
      renderOrderPanel();
    });
    $('otype-market').addEventListener('click', () => {
      orderType = 'market';
      renderOrderPanel();
    });
    $('btn-sync-price').addEventListener('click', () => {
      syncLimitPriceToMarket();
      renderOrderPanel();
    });
    $('order-price-input').addEventListener('input', () => renderOrderPanel());
    $('price-minus').addEventListener('click', () => {
      const s = engine.stocks[selectedOrderTicker];
      const cur = roundToTick(Number($('order-price-input').value) || s.price);
      const next = Math.max(s.arb, cur - getTickSize(Math.max(CONFIG.MIN_STOCK_PRICE, cur - 1)));
      $('order-price-input').value = next;
      renderOrderPanel();
    });
    $('price-plus').addEventListener('click', () => {
      const s = engine.stocks[selectedOrderTicker];
      const cur = roundToTick(Number($('order-price-input').value) || s.price);
      const next = Math.min(s.ara, cur + getTickSize(cur));
      $('order-price-input').value = next;
      renderOrderPanel();
    });

    $('order-lots').addEventListener('input', () => renderOrderPanel());
    $('lot-minus').addEventListener('click', () => {
      $('order-lots').value = Math.max(1, Math.floor(Number($('order-lots').value) || 1) - 1);
      renderOrderPanel();
    });
    $('lot-plus').addEventListener('click', () => {
      $('order-lots').value = Math.max(1, Math.floor(Number($('order-lots').value) || 0) + 1);
      renderOrderPanel();
    });

    document.querySelectorAll('.q-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pct = Number(btn.dataset.pct) / 100;
        const s = engine.stocks[selectedOrderTicker];
        const refPrice = orderType === 'limit'
          ? roundToTick(Math.min(s.ara, Math.max(s.arb, Number($('order-price-input').value) || s.price)))
          : s.price;
        if (orderSide === 'buy') {
          const unitCost = refPrice * CONFIG.LOT_SIZE * (1 + CONFIG.BUY_FEE_RATE);
          const maxLots = Math.floor(engine.cash / unitCost);
          $('order-lots').value = Math.max(1, Math.floor(maxLots * pct));
        } else {
          const avail = engine.getAvailableLots(selectedOrderTicker);
          $('order-lots').value = avail > 0 ? Math.max(1, Math.floor(avail * pct)) : 0;
        }
        renderOrderPanel();
      });
    });

    $('btn-submit-order').addEventListener('click', () => {
      const lots = Math.floor(Number($('order-lots').value) || 0);
      const fb = $('order-feedback');
      let result;
      if (orderType === 'limit') {
        const limitPrice = Number($('order-price-input').value);
        result = engine.placeLimitOrder(selectedOrderTicker, orderSide, lots, limitPrice);
      } else {
        result = orderSide === 'buy'
          ? engine.buy(selectedOrderTicker, lots)
          : engine.sell(selectedOrderTicker, lots);
      }

      if (!result.ok) {
        fb.textContent = result.error;
        fb.className = 'order-feedback neg';
        showToast(result.error, 'error');
        return;
      }

      if (!result.matched && result.order) {
        const o = result.order;
        const msg = `Antre ${o.side === 'buy' ? 'BELI' : 'JUAL'} ${o.lots} lot ${o.ticker} @ ${formatIDR(o.price)} masuk Order Book!`;
        fb.textContent = msg;
        fb.className = 'order-feedback pos';
        showToast(msg, 'info');
        engine.saveToStorage();
        renderAll();
        return;
      }

      const r = result.record;
      const impNote = result.impact && result.impact.deltaPrice !== 0
        ? ` (Impact: ${formatSignedPct(result.impact.impactPct)})`
        : '';
      const msg = r.side === 'BELI'
        ? `Beli ${r.lots} lot ${r.ticker} @ ${formatIDR(r.price)}${impNote}`
        : `Jual ${r.lots} lot ${r.ticker} @ ${formatIDR(r.price)}${impNote}`;
      fb.textContent = msg;
      fb.className = 'order-feedback pos';
      showToast(msg, 'success');
      engine.saveToStorage();
      renderAll();
    });

    $('btn-close-modal').addEventListener('click', () => {
      $('day-end-modal').classList.add('hidden');
    });
    $('btn-next-day').addEventListener('click', advanceNextDay);
  }

  async function initializeApp() {
    window.addEventListener('ihsg-storage-error', (event) => {
      showToast(`Peringatan penyimpanan: ${event.detail && event.detail.message ? event.detail.message : 'histori penuh gagal disimpan.'}`, 'error');
    });
    try {
      loadedFromSave = await engine.loadFullFromStorage();
    } catch (error) {
      showToast(`Histori IndexedDB tidak dapat dimuat: ${error.message}`, 'error');
    }
    if (!loadedFromSave) loadedFromSave = engine.loadFromStorage();
    if (!engine.stocks[selectedOrderTicker]) selectedOrderTicker = engine.stockOrder[0];
    if (selectedChartTicker !== 'IHSG' && !engine.stocks[selectedChartTicker]) selectedChartTicker = 'IHSG';
    buildStaticSelects();
    syncLimitPriceToMarket();
    syncMobileDisclosure();
    const mobileLayoutQuery = window.matchMedia('(max-width: 640px)');
    if (mobileLayoutQuery.addEventListener) {
      mobileLayoutQuery.addEventListener('change', syncMobileDisclosure);
    } else {
      mobileLayoutQuery.addListener(syncMobileDisclosure);
    }
    bindEvents();
    renderAll();

    if (loadedFromSave) {
      showToast(`Progres tersimpan dimuat (${formatShortDate(engine.currentDate)}).`, 'info');
      if (engine.sessionState === 'closed' && engine.lastDaySummary) {
        openDayEndModal(engine.lastDaySummary);
      }
    }
  }

  initializeApp();
})();
