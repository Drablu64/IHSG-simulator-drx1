// Engine simulasi pasar modal IHSG-75
// Mendukung: 75 saham, kapitalisasi pasar, order impact, berita/rumor/bandar/foreign, ARA/ARB, Trading Halt
(function () {
  const {
    CONFIG,
    INITIAL_STOCKS,
    getTickSize,
    roundToTick,
    getAraArbLimits,
    addTradingDays,
    formatCandleDate,
    formatIDR,
    tickToMarketClock,
    tickToDetailedClock,
    generateRandomEvent,
    getEventModifiersForStock,
    ARCHIVE_RETENTION_DAYS,
    getMacroState,
    getMacroDuration,
    pickNextMacroState,
    OrderBook,
    SaveStorage,
    Financials,
  } = window.IHSG;

  function gaussianRandom() {
    let u = 0;
    let v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  }

  function isDividendDay(stock, day, currentDateISO) {
    if (!currentDateISO || !Financials) return false;
    return Financials.getDividendEvents(stock, currentDateISO)
      .some((event) => event.dateISO === currentDateISO);
  }

  function getNextDividendEvent(stock, currentDateISO) {
    if (!stock.dividendPerShare || !currentDateISO || !Financials) return null;
    const year = Number(currentDateISO.slice(0, 4));
    for (const candidateYear of [year, year + 1]) {
      const next = Financials.getDividendEvents(stock, `${candidateYear}-01-01`)
        .filter((event) => event.dateISO >= currentDateISO)
        .sort((a, b) => a.dateISO.localeCompare(b.dateISO))[0];
      if (next) return next;
    }
    return null;
  }

  function getNextDividendDay(stock, currentDay, currentDateISO) {
    const event = getNextDividendEvent(stock, currentDateISO);
    return event ? event.dateISO : null;
  }
  function hashText(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function seededRandom(seed) {
    let value = seed >>> 0;
    return () => {
      value = (value * 1664525 + 1013904223) >>> 0;
      return value / 4294967296;
    };
  }

  function tickerFromIndex(index) {
    let value = index;
    let ticker = '';
    for (let i = 0; i < 4; i++) {
      ticker = String.fromCharCode(65 + (value % 26)) + ticker;
      value = Math.floor(value / 26);
    }
    return ticker;
  }

  function tradingDatesForYear(year, afterDate = '') {
    const dates = [];
    const date = new Date(Date.UTC(year, 0, 1));
    while (date.getUTCFullYear() === year) {
      if (date.getUTCDay() !== 0 && date.getUTCDay() !== 6) {
        const iso = date.toISOString().slice(0, 10);
        if (iso > afterDate) dates.push(iso);
      }
      date.setUTCDate(date.getUTCDate() + 1);
    }
    return dates;
  }

  class MarketEngine {
    constructor() {
      this.reset();
    }

    reset() {
      this.day = 1;
      this.currentDate = CONFIG.START_DATE_ISO;
      this.sessionNumber = 1; // 1 = Sesi I (09:00-12:00), 2 = Sesi II (13:30-16:00)
      this.marketPhase = 'preopen'; // 'preopen' (08:45-09:00) | 'regular' | 'preclose' (16:00-16:15)
      this.phaseTick = 0;
      this.phaseFractionalTick = 0;
      this.subTickCount = 0; // Counter micro-tick (kompatibilitas)
      this.tick = 0; // 0..TICKS_PER_DAY (detik bulat)
      this.fractionalTick = 0; // 0..TICKS_PER_DAY (kontinu untuk jam HH:MM:SS.d)
      this.displayIndexValue = CONFIG.BASE_INDEX; // Nilai indeks halus (interpolasi micro-frame)
      this.txPerMin = 1_450_000; // Simulasi throughput transaksi per menit
      this.batchAccumulator = 0; // Akumulator waktu batch full-market
      // 'ready' | 'running' | 'paused' | 'break' | 'halted' | 'closed'
      this.sessionState = 'ready';
      this.stateBeforeHalt = 'running';

      this.cash = CONFIG.STARTING_CASH;
      this.totalDividendsEarned = 0;
      this.totalFeesPaid = 0;
      this.realizedPnL = 0;

      // Intervensi pasar modal (Trading Halt / Cooling-Off / Suspend)
      this.halt = null;
      this.haltTriggeredLevels = { down5: false, down10: false, down15: false, up10: false };

      // Kondisi Makro Ekonomi global/domestik (mempengaruhi arah pasar, Foreign Flow, & rasio berita)
      this.macroState = 'NORMAL'; // Default: rasio berita 51:49 seimbang
      this.macroDaysLeft = getMacroDuration('NORMAL');

      // Dynamic impact: berita aktif & arsip berita non-aktif (maks 3 hari bursa setelah non-aktif)
      this.activeEvents = [];
      this.archivedEvents = [];
      this.bandarEventsToday = 0; // Maksimal 8 berita bandar per hari bursa
      this.nextEventCountdown = 14; // detik sampai event baru muncul

      // Inisialisasi 75 saham
      this.stocks = {};
      this.stockOrder = [];
      this.baseMarketCap = 0;

      for (const def of INITIAL_STOCKS) {
        const limits = getAraArbLimits(def.price);
        this.stockOrder.push(def.ticker);
        this.stocks[def.ticker] = {
          ...def,
          open: def.price,
          high: def.price,
          low: def.price,
          prevClose: def.price,
          ara: limits.ara,
          arb: limits.arb,
          araPct: limits.araPct,
          arbPct: limits.arbPct,
          limitStatus: 'normal', // 'normal' | 'ARA' | 'ARB'
          foreignNet: 0, // Net Foreign Buy/Sell harian (Rupiah)
          domesticNet: 0, // Net Domestic Buy/Sell harian (Rupiah)
          tradeValue: 0, // Total nilai transaksi harian (Trade Flow)
          volume: 0, // dalam lot
          pendingMarketReturn: 0,
          intradayCandles: [],
          dailyCandles: [],
          companyId: def.ticker,
          listedDateISO: CONFIG.START_DATE_ISO,
          financialReports: [],
          lateReportStreak: 0,
          missingReportStreak: 0,
          lastProcessedFiscalYear: null,
          interimDividend: Math.random() < 0.2,
        };
        this._ensureOwnershipData(this.stocks[def.ticker]);
        this.baseMarketCap += def.price * def.sharesOutstanding;
      }

      // Inisialisasi indeks gabungan IHSG (market-cap weighted)
      const initialIndex = this.computeIndexValue();
      this.displayIndexValue = initialIndex;
      this.index = {
        ticker: 'IHSG',
        name: `Indeks Komposit ${this.stockOrder.length} Saham`,
        value: initialIndex,
        open: initialIndex,
        high: initialIndex,
        low: initialIndex,
        prevClose: initialIndex,
        foreignNet: 0,
        domesticNet: 0,
        tradeValue: 0,
        volume: 0,
        pendingMarketReturn: 0,
        intradayCandles: [],
        dailyCandles: [],
      };

      // Portofolio pemain: { ticker: { lots, avgBuyPrice } }
      this.portfolio = {};
      this.openOrders = []; // Limit order yang masih antre di Order Book
      this.orderSeq = 1;
      // Lazy Order Book: inisialisasi 8 teratas di awal, sisanya dibuat otomatis saat dipilih pemain
      this.orderBooks = {};
      for (let i = 0; i < Math.min(8, this.stockOrder.length); i++) {
        const t = this.stockOrder[i];
        this.orderBooks[t] = OrderBook.createOrderBook(this.stocks[t], 7);
      }
      this.tradeHistory = [];
      this.runningTrades = []; // Running trade seluruh pasar (IHSG)
      this.stockTrades = {}; // Running trade per saham { ticker: [...] }
      this.dividendHistory = [];
      this.corporateActionHistory = [];
      this.ipoSchedules = {};
      this.nextListingId = INITIAL_STOCKS.length + 1;
      this.lastDaySummary = null;
      this.dayStartNetWorth = this.getNetWorth();

      this._startIntradayBucket(0);
      this._generateWarmupHistory();

      // Seed 2 berita pembukaan agar feed langsung informatif sejak awal
      this._spawnEvent(true);
      this._spawnEvent(true);
    }

    // Buat 1 tahun hari bursa (252 hari) riwayat awal tahun 1999
    _generateWarmupHistory() {
      const startPrices = {};
      for (const ticker of this.stockOrder) {
        startPrices[ticker] = this.stocks[ticker].price;
      }

      const warmupDays = CONFIG.WARMUP_TRADING_DAYS || 252;
      const dates = [];
      let cursor = addTradingDays(CONFIG.START_DATE_ISO, -warmupDays);
      for (let i = 0; i < warmupDays; i++) {
        dates.push(cursor);
        cursor = addTradingDays(cursor, 1);
      }

      // Faktor pasar harian agar pergerakan historis 75 saham terasa realistis
      const marketDaily = [];
      const macroDrift = getMacroState(this.macroState).marketDrift;
      for (let i = 0; i < warmupDays; i++) {
        marketDaily.push(macroDrift + gaussianRandom() * 0.0085);
      }

      const paths = {};
      for (const ticker of this.stockOrder) {
        const s = this.stocks[ticker];
        const raw = [1.0];
        const idioVol = s.volatility * 1.45;
        for (let i = 1; i <= warmupDays; i++) {
          const ret = marketDaily[i - 1] * (s.tier === 'bluechip' ? 1.05 : 0.75)
            + (s.drift * 0.032) + 0.0000035 + gaussianRandom() * idioVol;
          raw.push(Math.max(0.25, raw[i - 1] * (1 + ret)));
        }
        const scale = startPrices[ticker] / raw[warmupDays];
        paths[ticker] = raw.map((v) => roundToTick(v * scale));
        paths[ticker][warmupDays] = startPrices[ticker];
      }

      for (let i = 0; i < warmupDays; i++) {
        const dateISO = dates[i];
        const label = formatCandleDate(dateISO);
        let idxOpen = 0;
        let idxClose = 0;
        let idxHigh = 0;
        let idxLow = 0;
        let totalVol = 0;

        for (const ticker of this.stockOrder) {
          const s = this.stocks[ticker];
          const open = paths[ticker][i];
          const close = paths[ticker][i + 1];
          const spread = Math.max(Math.abs(close - open) * 0.5, open * 0.007);
          const high = roundToTick(Math.max(open, close) + spread * (0.2 + Math.random() * 0.8));
          const low = roundToTick(Math.min(open, close) - spread * (0.2 + Math.random() * 0.8));
          const baseVol = s.tier === 'bluechip' ? 6500 : s.tier === 'midcap' ? 3200 : 1800;
          const volume = Math.round(baseVol * (0.6 + Math.random() * 1.1));

          s.dailyCandles.push({ dateISO, label, open, high, low, close, volume });

          idxOpen += open * s.sharesOutstanding;
          idxClose += close * s.sharesOutstanding;
          idxHigh += high * s.sharesOutstanding;
          idxLow += low * s.sharesOutstanding;
          totalVol += volume;
        }

        const toIdx = (mcap) => Number(((mcap / this.baseMarketCap) * CONFIG.BASE_INDEX).toFixed(2));
        const o = toIdx(idxOpen);
        const c = toIdx(idxClose);
        const h = Math.max(o, c, toIdx(idxHigh));
        const l = Math.min(o, c, toIdx(idxLow));
        this.index.dailyCandles.push({ dateISO, label, open: o, high: h, low: l, close: c, volume: totalVol });
      }
      this._pruneDailyHistory();
    }

    _pruneDailyHistory() {
      const maxDays = CONFIG.WARMUP_TRADING_DAYS || 252;
      for (const stock of Object.values(this.stocks)) {
        if (stock.dailyCandles.length > maxDays) {
          stock.dailyCandles.splice(0, stock.dailyCandles.length - maxDays);
        }
      }
      if (this.index.dailyCandles.length > maxDays) {
        this.index.dailyCandles.splice(0, this.index.dailyCandles.length - maxDays);
      }
    }

    getMacroInfo() {
      return getMacroState(this.macroState);
    }

    _getIndexTrailingReturnPct(days = 22) {
      const daily = this.index.dailyCandles || [];
      if (daily.length < 2) return 0;
      const lookback = Math.min(days, daily.length);
      const ref = daily[daily.length - lookback].close;
      if (!ref || ref <= 0) return 0;
      return ((this.index.value - ref) / ref) * 100;
    }

    _advanceMacroState() {
      this.macroDaysLeft -= 1;
      if (this.macroDaysLeft <= 0) {
        const ret30 = this._getIndexTrailingReturnPct(22);
        const nextKey = pickNextMacroState(this.macroState, ret30);
        this.macroState = nextKey;
        this.macroDaysLeft = getMacroDuration(nextKey);
        return getMacroState(nextKey);
      }
      return null;
    }

    _spawnEvent(isSeed = false) {
      const clock = tickToMarketClock(this.tick, this.sessionNumber);
      const evt = generateRandomEvent(this, clock);
      this.activeEvents.unshift(evt);
      if (!isSeed) {
        this.nextEventCountdown = 22 + Math.floor(Math.random() * 14);
      }
      return evt;
    }

    _archiveEvent(evt) {
      if (!evt) return;
      evt.remainingTicks = 0;
      evt.archivedOnDay = this.day;
      evt.archivedDateISO = this.currentDate;
      this.archivedEvents.unshift(evt);
      if (this.archivedEvents.length > 120) {
        this.archivedEvents.length = 120;
      }
    }

    _purgeExpiredArchive() {
      const retention = ARCHIVE_RETENTION_DAYS || 3;
      this.archivedEvents = this.archivedEvents.filter((evt) => {
        const archivedDay = evt.archivedOnDay ?? evt.dayCreated ?? this.day;
        return (this.day - archivedDay) <= retention;
      });
    }

    _getIpoScheduleStartId(year) {
      const currentYear = Number(this.currentDate.slice(0, 4));
      if (year === currentYear) {
        const currentSchedule = this.ipoSchedules[year] || [];
        const pastIpos = currentSchedule.filter((entry) => (entry.dateISO || entry) < this.currentDate).length;
        return this.nextListingId - pastIpos;
      }

      let nextId = this._getIpoScheduleStartId(currentYear);
      for (let scheduleYear = currentYear; scheduleYear < year; scheduleYear++) {
        const schedule = this._getIpoSchedule(scheduleYear, nextId);
        nextId += scheduleYear === currentYear
          ? schedule.filter((entry) => entry.dateISO >= this.currentDate).length
          : schedule.length;
      }
      return nextId;
    }

    _createIpoAnnouncement(dateISO, listingId, reservedTickers) {
      const rng = seededRandom(hashText(`issuer-${listingId}-${dateISO}`));
      const sectors = Object.keys(window.IHSG.SECTOR_COLORS || {});
      const sector = sectors[Math.floor(rng() * sectors.length)] || 'Teknologi';
      const tierRoll = rng();
      const tier = tierRoll < 0.12 ? 'bluechip' : tierRoll < 0.42 ? 'midcap' : tierRoll < 0.78 ? 'smallcap' : 'penny';
      const tickerRng = seededRandom(hashText(`ipo-ticker-${listingId}-${dateISO}`));
      const capacity = CONFIG.MAX_STOCK_CODES || (26 ** 4);
      let codeIndex = Math.floor(tickerRng() * capacity);
      let ticker = null;
      for (let checked = 0; checked < capacity; checked++) {
        const candidate = tickerFromIndex(codeIndex);
        if (!reservedTickers.has(candidate)) {
          ticker = candidate;
          reservedTickers.add(candidate);
          break;
        }
        codeIndex = (codeIndex + 1) % capacity;
      }
      return { dateISO, ticker, sector, tier };
    }

    _getIpoSchedule(year, firstListingId = null) {
      if (!this.ipoSchedules[year]) {
        const rng = seededRandom(hashText(`ipo-${year}`));
        const count = 20 + Math.floor(rng() * 41);
        const dates = tradingDatesForYear(year, year === Number(CONFIG.START_DATE_ISO.slice(0, 4)) ? CONFIG.START_DATE_ISO : '');
        this.ipoSchedules[year] = Array.from({ length: count }, () => dates[Math.floor(rng() * dates.length)]).sort();
      }

      const schedule = this.ipoSchedules[year];
      if (schedule.every((entry) => entry && typeof entry === 'object' && entry.ticker && entry.sector && entry.tier)) {
        return schedule;
      }

      const baseListingId = firstListingId ?? this._getIpoScheduleStartId(year);
      const reservedTickers = new Set(this.stockOrder);
      for (const entries of Object.values(this.ipoSchedules)) {
        for (const entry of entries) {
          if (entry && typeof entry === 'object' && entry.ticker) reservedTickers.add(entry.ticker);
        }
      }
      this.ipoSchedules[year] = schedule.map((entry, index) => {
        if (entry && typeof entry === 'object' && entry.ticker && entry.sector && entry.tier) {
          reservedTickers.add(entry.ticker);
          return entry;
        }
        const dateISO = typeof entry === 'string' ? entry : entry.dateISO;
        return this._createIpoAnnouncement(dateISO, baseListingId + index, reservedTickers);
      });
      return this.ipoSchedules[year];
    }

    getUpcomingIpos(limit = 6) {
      const currentYear = Number(this.currentDate.slice(0, 4));
      let firstListingId = this._getIpoScheduleStartId(currentYear);
      const upcoming = [];
      for (let year = currentYear; year <= currentYear + 2 && upcoming.length < limit; year++) {
        const schedule = this._getIpoSchedule(year, firstListingId);
        upcoming.push(...schedule.filter((entry) => entry.dateISO >= this.currentDate));
        firstListingId += year === currentYear
          ? schedule.filter((entry) => entry.dateISO >= this.currentDate).length
          : schedule.length;
      }
      return upcoming
        .sort((a, b) => a.dateISO.localeCompare(b.dateISO))
        .slice(0, Math.max(0, limit));
    }

    _allocateTicker() {
      const active = new Set(this.stockOrder);
      const capacity = CONFIG.MAX_STOCK_CODES || (26 ** 4);
      let index = Math.floor(Math.random() * capacity);
      for (let checked = 0; checked < capacity; checked++) {
        const ticker = tickerFromIndex(index);
        if (!active.has(ticker)) return ticker;
        index = (index + 1) % capacity;
      }
      return null;
    }

    _recordCorporateNews(ticker, title, desc, positive, clock = '09:00') {
      const event = {
        id: `corp-${this.day}-${ticker}-${this.corporateActionHistory.length}`,
        type: 'BERITA',
        scope: ticker ? 'stock' : 'market',
        target: ticker || 'IHSG',
        title,
        desc,
        sentiment: positive ? 'bullish' : 'bearish',
        impactPct: positive ? 1.2 : -1.2,
        driftBias: positive ? 0.00006 : -0.00006,
        volMult: 1.08,
        foreignBias: positive ? 0.04 : -0.04,
        remainingTicks: CONFIG.TICKS_PER_DAY,
        dayCreated: this.day,
        dateISO: this.currentDate,
        clock,
        isLongTerm: false,
      };
      this.activeEvents.unshift(event);
      this.corporateActionHistory.unshift({ ...event, eventType: 'CORPORATE_ACTION' });
      if (this.corporateActionHistory.length > 200) this.corporateActionHistory.length = 200;
      return event;
    }

    _createIpo(dateISO, announcement = null) {
      if (this.stockOrder.length >= (CONFIG.MAX_STOCK_CODES || (26 ** 4))) return null;
      const allocatedTicker = this._allocateTicker();
      const ticker = announcement && announcement.ticker && !this.stocks[announcement.ticker]
        ? announcement.ticker
        : allocatedTicker;
      if (!ticker) return null;

      const listingId = this.nextListingId++;
      const rng = seededRandom(hashText(`issuer-${listingId}-${dateISO}`));
      const sectors = Object.keys(window.IHSG.SECTOR_COLORS || {});
      const sector = sectors[Math.floor(rng() * sectors.length)] || 'Teknologi';
      const tierRoll = rng();
      const tier = tierRoll < 0.12 ? 'bluechip' : tierRoll < 0.42 ? 'midcap' : tierRoll < 0.78 ? 'smallcap' : 'penny';
      const price = roundToTick(100 + Math.floor(rng() * 4900));
      const sharesOutstanding = Math.round((100 + rng() * 900) * 1_000_000);
      const limits = getAraArbLimits(price);
      const stock = {
        ticker,
        companyId: `issuer-${listingId}`,
        name: `PT ${ticker} ${sector} Tbk`,
        sector,
        tier,
        color: window.IHSG.SECTOR_COLORS[sector] || '#38bdf8',
        price,
        sharesOutstanding,
        volatility: tier === 'bluechip' ? 0.0018 : tier === 'midcap' ? 0.0028 : tier === 'smallcap' ? 0.0042 : 0.006,
        drift: (rng() - 0.48) * 0.0004,
        liquidityFactor: tier === 'bluechip' ? 0.065 : tier === 'midcap' ? 0.04 : tier === 'smallcap' ? 0.022 : 0.012,
        dividendPerShare: rng() < 0.35 ? Math.round(price * (0.01 + rng() * 0.04)) : 0,
        dividendCycleDays: 0,
        dividendOffsetDays: 0,
        interimDividend: rng() < 0.2,
        listedDateISO: dateISO,
        financialReports: [],
        lateReportStreak: 0,
        missingReportStreak: 0,
        lastProcessedFiscalYear: null,
        open: price,
        high: price,
        low: price,
        prevClose: price,
        ara: limits.ara,
        arb: limits.arb,
        araPct: limits.araPct,
        arbPct: limits.arbPct,
        limitStatus: 'normal',
        foreignNet: 0,
        domesticNet: 0,
        tradeValue: 0,
        volume: 0,
        intradayCandles: [],
        dailyCandles: [],
      };
      this._ensureOwnershipData(stock);
      const indexBefore = this.computeIndexValue();
      this.stocks[ticker] = stock;
      this.stockOrder.push(ticker);
      this.stockTrades[ticker] = [];
      this.orderBooks[ticker] = OrderBook.createOrderBook(stock, 7);
      this.baseMarketCap = this.getTotalMarketCap() * CONFIG.BASE_INDEX / Math.max(1, indexBefore);
      this.index.value = indexBefore;
      this.index.prevClose = indexBefore;
      this.index.open = indexBefore;
      this.index.high = indexBefore;
      this.index.low = indexBefore;
      this.displayIndexValue = indexBefore;
      const evt = this._recordCorporateNews(ticker, `IPO ${ticker}`, `${stock.name} resmi melantai di bursa dengan harga perdana ${price}.`, true);
      this.corporateActionHistory[0].dateISO = dateISO;
      return evt;
    }

    _delistStock(ticker, reason) {
      const stock = this.stocks[ticker];
      if (!stock) return false;

      for (const order of this.openOrders) {
        if (order.ticker !== ticker || order.status !== 'OPEN') continue;
        if (order.side === 'buy') this.cash += order.reservedCash || 0;
        order.reservedCash = 0;
        order.status = 'CANCELLED';
      }
      this.openOrders = this.openOrders.filter((order) => order.ticker !== ticker || order.status !== 'CANCELLED');

      const position = this.portfolio[ticker];
      if (position && position.lots > 0) {
        const proceeds = Math.round(position.lots * CONFIG.LOT_SIZE * stock.price * 0.5);
        this.cash += proceeds;
        this.realizedPnL += proceeds - (position.lots * CONFIG.LOT_SIZE * position.avgBuyPrice);
        delete this.portfolio[ticker];
      }

      const indexBefore = this.computeIndexValue();
      this.stockOrder = this.stockOrder.filter((activeTicker) => activeTicker !== ticker);
      delete this.stocks[ticker];
      delete this.orderBooks[ticker];
      delete this.stockTrades[ticker];
      if (this.stockOrder.length) {
        this.baseMarketCap = this.getTotalMarketCap() * CONFIG.BASE_INDEX / Math.max(1, indexBefore);
        this.index.value = indexBefore;
        this.index.prevClose = indexBefore;
        this.displayIndexValue = indexBefore;
      }
      this.activeEvents = this.activeEvents.filter((event) => event.target !== ticker);
      this._recordCorporateNews(ticker, `Delisting ${ticker}`, `${stock.name} dihapus dari pencatatan bursa. ${reason} Posisi diselesaikan sebesar 50% harga penutupan terakhir.`, false);
      return true;
    }

    _processCorporateActions() {
      const year = Number(this.currentDate.slice(0, 4));
      const ipoDates = this._getIpoSchedule(year);
      const scheduledIpos = ipoDates.filter((entry) => entry.dateISO === this.currentDate);
      for (const announcement of scheduledIpos) this._createIpo(this.currentDate, announcement);

      const fiscalYear = year - 1;
      for (const ticker of [...this.stockOrder]) {
        const stock = this.stocks[ticker];
        if (!stock) continue;
        const dividendEvent = Financials.getDividendEvents(stock, this.currentDate)
          .find((event) => event.dateISO === this.currentDate);
        if (dividendEvent) {
          this._recordCorporateNews(
            ticker,
            `${dividendEvent.type === 'INTERIM' ? 'Dividen interim' : 'Dividen tahunan'} ${ticker}`,
            `${stock.name} mengumumkan pembayaran dividen ${formatIDR(dividendEvent.perShare)} per saham.`,
            true,
          );
        }
        if (Number((stock.listedDateISO || CONFIG.START_DATE_ISO).slice(0, 4)) > fiscalYear) continue;
        if (stock.lastProcessedFiscalYear !== null && stock.lastProcessedFiscalYear >= fiscalYear) continue;

        const report = Financials.buildAnnualReport(stock, fiscalYear);
        if (this.currentDate < report.releaseDateISO) continue;
        stock.financialReports = Array.isArray(stock.financialReports) ? stock.financialReports : [];
        stock.financialReports.unshift(report);
        stock.financialReports.length = Math.min(stock.financialReports.length, 12);
        stock.lastProcessedFiscalYear = fiscalYear;

        let delistReason = null;
        if (report.status === 'TIDAK RILIS') {
          stock.missingReportStreak = (stock.missingReportStreak || 0) + 1;
          stock.lateReportStreak = 0;
          if (stock.missingReportStreak >= 3) delistReason = 'Tidak menyampaikan laporan keuangan selama 3 tahun berturut-turut.';
        } else if (report.status === 'TERLAMBAT') {
          stock.lateReportStreak = (stock.lateReportStreak || 0) + 1;
          stock.missingReportStreak = 0;
          if (stock.lateReportStreak >= 7) delistReason = 'Terlambat menyampaikan laporan keuangan selama 7 tahun berturut-turut.';
        } else {
          stock.lateReportStreak = 0;
          stock.missingReportStreak = 0;
        }

        const positive = report.status !== 'TIDAK RILIS' && (report.netIncome || 0) >= 0;
        this._recordCorporateNews(
          ticker,
          `Laporan keuangan ${ticker} ${fiscalYear}`,
          report.status === 'TIDAK RILIS'
            ? `${stock.name} tidak menyampaikan laporan keuangan tahun buku ${fiscalYear}.`
            : `${stock.name} merilis laporan ${report.status.toLowerCase()} tahun buku ${fiscalYear}.`,
          positive,
        );
        if (delistReason) this._delistStock(ticker, delistReason);
      }
    }

    _updateLimitStatus(stock) {
      if (stock.price >= stock.ara) stock.limitStatus = 'ARA';
      else if (stock.price <= stock.arb) stock.limitStatus = 'ARB';
      else stock.limitStatus = 'normal';
    }

    _ensureOwnershipData(stock) {
      if (!stock || stock.sharesOutstanding <= 0) return;
      if (stock.freeFloatPct !== undefined && Array.isArray(stock.majorShareholders)) {
        stock.freeFloatShares = Math.round(stock.sharesOutstanding * stock.freeFloatPct / 100);
        stock.freeFloatLots = Math.floor(stock.freeFloatShares / CONFIG.LOT_SIZE);
        return;
      }

      const rng = seededRandom(hashText(`ownership-${stock.companyId || stock.ticker}`));
      const ranges = {
        bluechip: [25, 65],
        midcap: [20, 55],
        smallcap: [10, 40],
        penny: [CONFIG.BEI_FREE_FLOAT_MIN_PCT, 30],
      };
      const range = ranges[stock.tier] || ranges.penny;
      const pct = range[0] + rng() * (range[1] - range[0]);
      stock.freeFloatPct = Math.max(
        CONFIG.BEI_FREE_FLOAT_MIN_PCT,
        Math.round(pct * 10) / 10
      );

      let concentratedPct = Math.round((100 - stock.freeFloatPct) * 10) / 10;
      const names = [
        'Pemegang Pengendali',
        'Pihak Terkait & Manajemen',
        'Investor Strategis',
        'Investor Institusi',
        'Pemegang Saham Mayoritas',
      ];
      const holders = [];
      let holderIndex = 0;
      while (concentratedPct >= 5 && holders.length < 5) {
        const amount = holders.length === 4
          ? concentratedPct
          : Math.min(concentratedPct, Math.round((5 + rng() * Math.min(25, concentratedPct - 5)) * 10) / 10);
        if (amount < 5) break;
        concentratedPct = Math.round((concentratedPct - amount) * 10) / 10;
        const pctHeld = amount;
        holders.push({
          name: names[holderIndex++],
          pct: pctHeld,
          shares: Math.round(stock.sharesOutstanding * pctHeld / 100),
          type: holderIndex === 1 ? 'Pengendali' : 'Mayoritas',
        });
      }

      stock.majorShareholders = holders.filter((holder) => holder.pct >= 5);
      stock.freeFloatShares = Math.round(stock.sharesOutstanding * stock.freeFloatPct / 100);
      stock.freeFloatLots = Math.floor(stock.freeFloatShares / CONFIG.LOT_SIZE);
      stock.dailyTurnoverPct = stock.tier === 'bluechip'
        ? 0.008 + rng() * 0.012
        : stock.tier === 'midcap'
          ? 0.012 + rng() * 0.022
          : stock.tier === 'smallcap'
            ? 0.018 + rng() * 0.055
            : 0.025 + rng() * 0.10;
    }

    _evolveDailyOwnership() {
      for (const ticker of this.stockOrder) {
        const stock = this.stocks[ticker];
        if (!stock) continue;
        this._ensureOwnershipData(stock);
        if (Math.random() >= 0.04) continue;

        const holders = stock.majorShareholders || [];
        const names = ['Pemegang Pengendali', 'Investor Strategis', 'Investor Institusi'];
        const isAcquisition = Math.random() < 0.35;

        if (isAcquisition) {
          const holder = {
            name: names[Math.floor(Math.random() * names.length)],
            pct: Math.round((5 + Math.random() * 4) * 10) / 10,
            type: 'Akuisisi',
          };
          const oldIndex = holders.findIndex((item) => item.name === holder.name);
          if (oldIndex >= 0) {
            holders[oldIndex].pct = Math.round((holders[oldIndex].pct + holder.pct * 0.35) * 10) / 10;
            holders[oldIndex].type = 'Mayoritas';
          } else {
            holders.push(holder);
          }
        } else if (holders.length > 0) {
          const holder = holders[Math.floor(Math.random() * holders.length)];
          const direction = Math.random() < 0.5 ? -1 : 1;
          holder.pct = Math.round((holder.pct + direction * (0.1 + Math.random() * 0.8)) * 10) / 10;
          holder.type = 'Mayoritas';
        }

        let concentratedPct = Math.round(holders.reduce((sum, holder) => sum + holder.pct, 0) * 10) / 10;
        const valid = holders.filter((holder) => holder.pct >= 5);
        concentratedPct = Math.round(valid.reduce((sum, holder) => sum + holder.pct, 0) * 10) / 10;
        if (concentratedPct > 92.5) {
          const scale = 92.5 / concentratedPct;
          valid.forEach((holder) => {
            holder.pct = Math.max(5, Math.round(holder.pct * scale * 10) / 10);
          });
          concentratedPct = Math.round(valid.reduce((sum, holder) => sum + holder.pct, 0) * 10) / 10;
        }
        stock.majorShareholders = valid.map((holder) => ({
          ...holder,
          pct: holder.pct,
          shares: Math.round(stock.sharesOutstanding * holder.pct / 100),
        }));
        stock.freeFloatPct = Math.round((100 - concentratedPct) * 10) / 10;
        stock.freeFloatPct = Math.max(CONFIG.BEI_FREE_FLOAT_MIN_PCT, stock.freeFloatPct);
        stock.freeFloatShares = Math.round(stock.sharesOutstanding * stock.freeFloatPct / 100);
        stock.freeFloatLots = Math.floor(stock.freeFloatShares / CONFIG.LOT_SIZE);
      }
    }

    getTotalMarketCap() {
      let total = 0;
      for (const ticker of this.stockOrder) {
        const s = this.stocks[ticker];
        total += s.price * s.sharesOutstanding;
      }
      return total;
    }

    getStockWeightPct(ticker) {
      const s = this.stocks[ticker];
      if (!s) return 0;
      const totalCap = this.getTotalMarketCap();
      if (totalCap <= 0) return 0;
      return ((s.price * s.sharesOutstanding) / totalCap) * 100;
    }

    computeIndexValue() {
      const totalCap = this.getTotalMarketCap();
      return Number(((totalCap / this.baseMarketCap) * CONFIG.BASE_INDEX).toFixed(2));
    }

    _refreshIndexState(volDelta = 0) {
      const nextIdx = this.computeIndexValue();
      this.index.value = nextIdx;
      if (nextIdx > this.index.high) this.index.high = nextIdx;
      if (nextIdx < this.index.low) this.index.low = nextIdx;
      this.index.volume += volDelta;
      this._updateCurrentIntradayCandle(this.index, nextIdx, volDelta);
      return nextIdx;
    }

    _startIntradayBucket(tick) {
      const label = tickToMarketClock(tick, this.sessionNumber);
      for (const ticker of this.stockOrder) {
        const s = this.stocks[ticker];
        s.intradayCandles.push({
          label,
          open: s.price,
          high: s.price,
          low: s.price,
          close: s.price,
          volume: 0,
        });
      }
      this.index.intradayCandles.push({
        label,
        open: this.index.value,
        high: this.index.value,
        low: this.index.value,
        close: this.index.value,
        volume: 0,
      });
    }

    _updateCurrentIntradayCandle(target, price, volDelta) {
      const candles = target.intradayCandles;
      if (!candles.length) return;
      const c = candles[candles.length - 1];
      c.close = price;
      if (price > c.high) c.high = price;
      if (price < c.low) c.low = price;
      c.volume += volDelta;
    }

    startSession() {
      if (this.sessionState === 'ready' || this.sessionState === 'paused') {
        this.sessionState = 'running';
      } else if (this.sessionState === 'break') {
        this.startSession2();
      }
    }

    startSession2() {
      if (this.sessionState !== 'break') return false;
      this.sessionNumber = 2;
      this.sessionState = 'running';
      this._startIntradayBucket(this.tick);
      return true;
    }

    pauseSession() {
      if (this.sessionState === 'running') {
        this.sessionState = 'paused';
      }
    }

    getRemainingSessionSeconds() {
      if (this.sessionState === 'closed') return 0;
      if (this.sessionState === 'break') return CONFIG.SESSION_2_TICKS;
      if (this.marketPhase === 'preopen') {
        return Math.max(0, CONFIG.PRE_OPEN_TICKS - this.phaseTick);
      }
      if (this.marketPhase === 'preclose') {
        return Math.max(0, CONFIG.PRE_CLOSE_TICKS - this.phaseTick);
      }
      if (this.sessionNumber === 1) {
        return Math.max(0, CONFIG.SESSION_1_TICKS - this.tick);
      }
      return Math.max(0, CONFIG.TICKS_PER_DAY - this.tick);
    }

    _finalizePreOpening() {
      this.marketPhase = 'regular';
      this.phaseTick = 0;
      this.phaseFractionalTick = 0;
      this.tick = 0;
      this.fractionalTick = 0;
      // Kunci harga hasil lelang Pre-Opening sebagai harga Open resmi (bisa gap up/down dari prevClose!)
      for (const ticker of this.stockOrder) {
        const s = this.stocks[ticker];
        s.open = s.price;
        s.high = Math.max(s.high, s.price);
        s.low = Math.min(s.low, s.price);
        s.intradayCandles = [];
      }
      const idxOpen = this.computeIndexValue();
      this.index.value = idxOpen;
      this.index.open = idxOpen;
      this.index.high = idxOpen;
      this.index.low = idxOpen;
      this.index.intradayCandles = [];
      this.displayIndexValue = idxOpen;
      this._startIntradayBucket(0);
    }

    // Estimasi Order Impact & Harga Rata-Rata (VWAP) berdasarkan antrean Order Book riil (Walk-the-Book)
    estimateOrderImpact(ticker, lots, side, limitPrice = null) {
      const s = this.stocks[ticker];
      const lotCount = Math.floor(Number(lots) || 0);
      if (!s || lotCount <= 0) {
        return {
          filledLots: 0,
          unfilledLots: 0,
          grossValue: 0,
          avgFillPrice: s ? s.price : 0,
          startPrice: s ? s.price : 0,
          priceAfter: s ? s.price : 0,
          deltaPrice: 0,
          impactPct: 0,
          slippagePct: 0,
          levelsSwept: 0,
          clampedBy: null,
        };
      }

      const book = this.getOrderBook(ticker);
      return OrderBook.sweepOrderBook(book, s, side, lotCount, limitPrice, false);
    }

    // Cek apakah intervensi pasar modal (Trading Halt / Cooling-Off / Suspend) harus aktif
    _checkTradingHalt() {
      const idxChgPct = this.index.prevClose > 0
        ? ((this.index.value - this.index.prevClose) / this.index.prevClose) * 100
        : 0;

      if (idxChgPct <= CONFIG.TRADING_SUSPEND_PCT && !this.haltTriggeredLevels.down15) {
        this.haltTriggeredLevels.down15 = true;
        const evt = {
          id: `halt_${Date.now()}`,
          type: 'BERITA',
          title: `TRADING SUSPEND: IHSG Anjlok ${idxChgPct.toFixed(2)}%`,
          desc: 'Bursa menutup perdagangan lebih awal demi perlindungan investor.',
          sentiment: 'bearish',
          scope: 'market',
          target: 'IHSG',
          driftBias: 0,
          volMult: 1,
          remainingTicks: 0,
          duration: 0,
          dayCreated: this.day,
          dateISO: this.currentDate,
          clock: tickToMarketClock(this.tick, this.sessionNumber),
          archivedOnDay: null,
        };
        this._archiveEvent(evt);
        this.halt = {
          kind: 'suspend',
          label: 'SUSPEND PENUH',
          reason: `IHSG anjlok ${idxChgPct.toFixed(2)}% (≥ 15%). Perdagangan dihentikan sampai hari bursa berikutnya.`,
          remainingSec: 0,
          totalSec: 0,
        };
        const summary = this.closeDay();
        return { halted: true, suspended: true, newEvent: evt, summary };
      }

      if (idxChgPct <= CONFIG.TRADING_HALT_LEVEL2_PCT && !this.haltTriggeredLevels.down10) {
        this.haltTriggeredLevels.down10 = true;
        this.haltTriggeredLevels.down5 = true;
        this.stateBeforeHalt = 'running';
        this.sessionState = 'halted';
        this.halt = {
          kind: 'halt',
          label: 'TRADING HALT LV.2',
          reason: `IHSG turun tajam ${idxChgPct.toFixed(2)}% (batas -10%). Perdagangan dibekukan ${CONFIG.HALT_DURATION_SEC} detik.`,
          remainingSec: CONFIG.HALT_DURATION_SEC,
          totalSec: CONFIG.HALT_DURATION_SEC,
        };
        return { halted: true, suspended: false };
      }

      if (idxChgPct <= CONFIG.TRADING_HALT_LEVEL1_PCT && !this.haltTriggeredLevels.down5) {
        this.haltTriggeredLevels.down5 = true;
        this.stateBeforeHalt = 'running';
        this.sessionState = 'halted';
        this.halt = {
          kind: 'halt',
          label: 'TRADING HALT LV.1',
          reason: `IHSG anjlok ${idxChgPct.toFixed(2)}% (batas -5%). Perdagangan dibekukan sementara ${CONFIG.HALT_DURATION_SEC} detik.`,
          remainingSec: CONFIG.HALT_DURATION_SEC,
          totalSec: CONFIG.HALT_DURATION_SEC,
        };
        return { halted: true, suspended: false };
      }

      if (idxChgPct >= CONFIG.TRADING_COOLOFF_UP_PCT && !this.haltTriggeredLevels.up10) {
        this.haltTriggeredLevels.up10 = true;
        this.stateBeforeHalt = 'running';
        this.sessionState = 'halted';
        this.halt = {
          kind: 'cooloff',
          label: 'COOLING-OFF HALT',
          reason: `IHSG melonjak +${idxChgPct.toFixed(2)}% (batas +10%). Jeda stabilisasi pasar ${CONFIG.COOLOFF_DURATION_SEC} detik.`,
          remainingSec: CONFIG.COOLOFF_DURATION_SEC,
          totalSec: CONFIG.COOLOFF_DURATION_SEC,
        };
        return { halted: true, suspended: false };
      }

      return { halted: false, suspended: false };
    }

    // Detak cepat Order Book: hanya perbarui order book yang sedang dipakai (aktif / top 8 / punya order terbuka)
    pulseOrderBooks(activeTicker = null) {
      if (this.sessionState !== 'running') return;
      const targets = new Set(this.stockOrder.slice(0, 8));
      if (activeTicker && this.stocks[activeTicker]) targets.add(activeTicker);
      for (const o of this.openOrders) {
        if (o && o.ticker && this.stocks[o.ticker]) targets.add(o.ticker);
      }
      for (const ticker of targets) {
        const s = this.stocks[ticker];
        if (!s) continue;
        const book = this.orderBooks[ticker] || (this.orderBooks[ticker] = OrderBook.createOrderBook(s, 7));
        const mod = getEventModifiersForStock(this.activeEvents, s);
        OrderBook.pulseOrderBook(book, s, mod);
      }
    }

    // === BACKEND ONLY (tidak ditampilkan di UI): Pengaruh Psikologis Angka Spesial IHSG ===
    // TIDAK DOUBLE-COUNT: setiap posisi IHSG hanya memilih 1 level psikologis terkuat yang aktif.
    // - Di bawah angka spesial (resistance): tekanan ambil untung / ragu (sedang, tidak merusak state NORMAL).
    // - Di atas angka spesial (support): efek bantalan & dorongan ringan karena level sudah berhasil dilewati.
    _computePsychologicalPressure() {
      const val = this.index.value;
      if (!val || val < 400) return { driftBias: 0, volMult: 1.0 };

      // Urutkan dari level paling bersejarah -> mayor -> minor. Ambil yang pertama cocok saja!
      const tiers = [
        { step: 5000, strength: 2.6, minLevel: 5000 }, // 5.000, 10.000, 15.000
        { step: 1000, strength: 1.4, minLevel: 1000 }, // 1.000, 2.000, 3.000, ...
        { step: 500, strength: 0.75, minLevel: 500 },  // 1.500, 2.500, ...
      ];

      for (const t of tiers) {
        const below = Math.floor(val / t.step) * t.step;
        const above = below + t.step;
        const distBelowPct = (above - val) / above;
        const distAbovePct = below > 0 ? (val - below) / below : 1;

        // Support kuat setelah berhasil melewati angka spesial (0% - 2.4% di atas milestone)
        if (below >= t.minLevel && distAbovePct >= 0 && distAbovePct <= 0.024) {
          const proximity = 1 - (distAbovePct / 0.024); // 1 tepat di atas milestone
          const supportDrift = 0.000014 * t.strength * (0.35 + 1.15 * proximity);
          return {
            driftBias: Math.min(0.000055, supportDrift),
            volMult: Math.min(1.22, 1 + 0.04 * t.strength * proximity),
          };
        }

        // Resistance / take profit menjelang angka spesial (0% - 2.2% di bawah milestone)
        if (above >= t.minLevel && distBelowPct > 0 && distBelowPct <= 0.022) {
          const proximity = 1 - (distBelowPct / 0.022); // 1 tepat di bawah milestone
          // Di sekitar angka awal 1.000 resistance lebih lunak agar state NORMAL tidak berat ke bawah
          const earlySoftener = above <= 1000 ? 0.32 : 1.0;
          const resistDrift = -0.000015 * t.strength * earlySoftener * (0.35 + 1.25 * proximity);
          return {
            driftBias: Math.max(-0.000075, resistDrift),
            volMult: Math.min(1.28, 1 + 0.06 * t.strength * proximity),
          };
        }
      }

      return { driftBias: 0, volMult: 1.0 };
    }

    // Update harga mikro untuk 1/N detik simulasi (agar pergerakan harga halus di layar)
    _stepMarketPrices(dtFraction = 1) {
      const volScale = 3.4 * 1.25 * CONFIG.MARKET_VOLATILITY_MULTIPLIER
        * Math.sqrt(dtFraction / CONFIG.TICKS_PER_DAY);

      const macro = getMacroState(this.macroState);
      const ihsg30dRet = this._getIndexTrailingReturnPct(22);
      const bubbleDrag = ihsg30dRet > 22
        ? -Math.min(0.000045, (ihsg30dRet - 22) * 0.0000025)
        : (ihsg30dRet < -22 ? Math.min(0.000035, (-22 - ihsg30dRet) * 0.0000020) : 0);

      // Pengaruh psikologis level bulat IHSG (backend only, tanpa double-count)
      const psych = this._computePsychologicalPressure();
      const combinedVolMult = macro.volMult * psych.volMult;

      // Regime volatilitas volume pasar per menit (sepi 25%, normal 70%, ramai 3.5%, spike 1.5%)
      if (!this._volRegime || this._volRegimeTick !== this.tick) {
        this._volRegimeTick = this.tick;
        const rVol = Math.random();
        this._volRegime = rVol < 0.25 ? (0.10 + Math.random() * 0.16)
          : rVol < 0.95 ? (0.40 + Math.random() * 0.65)
            : rVol < 0.985 ? (1.40 + Math.random() * 1.20)
              : (2.80 + Math.random() * 2.40);
      }
      const marketVolRegime = this._volRegime;

      // Gerak pasar bersama diperbesar per state agar IHSG lebih responsif tanpa menaikkan shock idiosinkratik.
      const marketPulse = gaussianRandom() * (0.00308 * macro.indexVolMult * combinedVolMult * volScale);

      let totalTickVol = 0;
      let totalForeignDelta = 0;
      const indexDayReturnPct = this.index.prevClose > 0
        ? (this.index.value - this.index.prevClose) / this.index.prevClose
        : 0;
      const wickScale = CONFIG.INTRABAR_WICK_MULTIPLIER
        * Math.sqrt(dtFraction / CONFIG.TICKS_PER_DAY);
      const clockStr = tickToDetailedClock(
        this.marketPhase === 'regular' ? this.fractionalTick : this.phaseFractionalTick,
        this.sessionNumber,
        this.marketPhase
      ).slice(0, 8);

      for (const ticker of this.stockOrder) {
        const s = this.stocks[ticker];
        // Saat limit terpicu, harga harus tetap terkunci sampai hari berikutnya.
        // Jangan membiarkan transaksi sintetis menyapu sisi berlawanan dan mengubah
        // status ARA/ARB menjadi normal di tick berikutnya.
        if (s.limitStatus === 'ARA' || s.limitStatus === 'ARB') {
          s.pendingMarketReturn = 0;
          continue;
        }
        const mod = getEventModifiersForStock(this.activeEvents, s);
        const pressureBook = this.orderBooks[ticker];
        const bookPressure = pressureBook ? (pressureBook.lastPulse || 0) : 0;
        const shock = gaussianRandom() * (s.volatility * 1.288 * mod.volMult * combinedVolMult * volScale);
        const wickShock = gaussianRandom() * s.volatility * 1.288
          * mod.volMult * combinedVolMult * wickScale;
        const dayReturnPct = s.prevClose > 0 ? (s.price - s.prevClose) / s.prevClose : 0;
        const relativeReturn = dayReturnPct - indexDayReturnPct;
        const meanReversion = -relativeReturn * 0.008;
        // Add downside support near ARB while leaving market and stock shock volatility unchanged.
        const arbRelief = Math.max(0, -dayReturnPct - 0.10) * 0.40;
        // Counter-pressure intra-menit: setiap tarikan naik/turun dalam 1 menit diuji/di-counter pasar
        // sehingga membentuk wick/shadow alami tanpa membuat pergerakan antar-menit jadi liar.
        const curCandle = s.intradayCandles[s.intradayCandles.length - 1];
        const intraCounter = curCandle && s.price > 0
          ? ((curCandle.open - s.price) / s.price) * 0.03
          : 0;
        // Kompensasi ringan volatility drag agar state NORMAL benar-benar seimbang / naik tipis
        const baseDrift = (s.drift * 0.032) + 0.0000035;

        const driftTotal = (
          baseDrift +
          macro.marketDrift +
          bubbleDrag +
          psych.driftBias +
          mod.driftAdd +
          (bookPressure * s.volatility * 0.04) +
          meanReversion +
          arbRelief +
          intraCounter
        ) * dtFraction;

        const rawReturn = (s.pendingMarketReturn || 0) + driftTotal + marketPulse + shock;
        const candle = s.intradayCandles[s.intradayCandles.length - 1];
        if (candle) {
          const wickPrice = Math.max(s.arb, Math.min(s.ara, roundToTick(s.price * (1 + wickShock))));
          candle.high = Math.max(candle.high, wickPrice);
          candle.low = Math.min(candle.low, wickPrice);
          s.high = Math.max(s.high, wickPrice);
          s.low = Math.min(s.low, wickPrice);
        }

        // Generated market activity is executed against the same book used by player orders.
        const freeFloatLots = Math.max(1, s.freeFloatLots || 1);
        const dailyTurnoverPct = s.dailyTurnoverPct || (s.tier === 'penny' ? 0.05 : 0.02);
        const targetDailyLots = Math.max(100, freeFloatLots * dailyTurnoverPct);
        const baseLot = targetDailyLots / CONFIG.TICKS_PER_DAY;
        const stockBurst = Math.random() < 0.10 ? (1.8 + Math.random() * 2.8) : (0.25 + Math.exp(gaussianRandom() * 0.55) * 0.65);
        const marketVolSurge = Math.min(6.0, marketVolRegime * (1 + Math.abs(rawReturn) * 380) * mod.volMult * macro.volMult * stockBurst);
        const remainingFreeFloatLots = Math.max(0, freeFloatLots - s.volume);
        const expectedLots = Math.max(0, baseLot * dtFraction * marketVolSurge);
        const roundedLots = Math.floor(expectedLots) + (Math.random() < expectedLots % 1 ? 1 : 0);
        const requestedLots = Math.min(remainingFreeFloatLots, roundedLots);
        if (requestedLots <= 0) {
          s.pendingMarketReturn = rawReturn;
          continue;
        }
        const marketSide = rawReturn >= 0 ? 'buy' : 'sell';
        const book = this.orderBooks[ticker]
          || (this.orderBooks[ticker] = OrderBook.createOrderBook(s, 7));
        const match = OrderBook.sweepOrderBook(book, s, marketSide, requestedLots, null, true);
        if (match.filledLots <= 0) {
          s.pendingMarketReturn = rawReturn;
          continue;
        }

        const flowImpact = (marketSide === 'buy' ? 1 : -1)
          * (requestedLots / freeFloatLots) * 0.25;
        const targetPrice = roundToTick(s.price * (1 + rawReturn + flowImpact));
        const nextPrice = Math.max(s.arb, Math.min(s.ara, targetPrice));
        // Keep sub-tick movement until it accumulates enough to produce a real price change.
        s.pendingMarketReturn = nextPrice === s.price ? rawReturn : 0;
        const volDelta = match.filledLots;
        const tradeValue = Math.round(volDelta * CONFIG.LOT_SIZE * nextPrice);
        totalTickVol += volDelta;
        s.price = nextPrice;
        if (nextPrice > s.high) s.high = nextPrice;
        if (nextPrice < s.low) s.low = nextPrice;
        s.volume += volDelta;
        this._updateLimitStatus(s);

        if (s.tier === 'bluechip' || s.tier === 'midcap') {
          const flowScale = s.tier === 'bluechip' ? 0.28 : 0.12;
          const foreignDir = (macro.foreignBias * 0.55) + ((mod.foreignBias || 0) * 0.55) + (rawReturn * 45) + gaussianRandom() * 0.35;
          const foreignVal = Math.round(tradeValue * flowScale * Math.max(-1, Math.min(1, foreignDir)));
          s.foreignNet += foreignVal;
          totalForeignDelta += foreignVal;
        }

        s.tradeValue = (s.tradeValue || 0) + tradeValue;
        s.domesticNet = (s.domesticNet || 0) + (marketSide === 'buy' ? Math.round(tradeValue * 0.22) : -Math.round(tradeValue * 0.22));
        this.index.tradeValue = (this.index.tradeValue || 0) + tradeValue;
        this.index.domesticNet = (this.index.domesticNet || 0) + (marketSide === 'buy' ? Math.round(tradeValue * 0.22) : -Math.round(tradeValue * 0.22));
        this._updateCurrentIntradayCandle(s, nextPrice, volDelta);

        const chgPct = s.prevClose > 0 ? ((nextPrice - s.prevClose) / s.prevClose) * 100 : 0;
        const trade = {
          clock: clockStr,
          ticker: s.ticker,
          price: nextPrice,
          chgPct,
          lots: volDelta,
          side: marketSide === 'buy' ? 'HAKA' : 'HAKI',
        };
        const stockTape = this.stockTrades[ticker] || (this.stockTrades[ticker] = []);
        stockTape.unshift(trade);
        if (stockTape.length > 50) stockTape.length = 50;
        if (this.runningTrades.length === 0 || Math.random() < 0.25) {
          this.runningTrades.unshift(trade);
          if (this.runningTrades.length > 36) this.runningTrades.length = 36;
        }
        OrderBook.normalizeBookLimits(book, s, book.bids.length || 7);
      }

      this.index.foreignNet += totalForeignDelta;
      this._refreshIndexState(totalTickVol);
      const indexWickPrice = this.index.value * (1 + marketPulse);
      const indexCandle = this.index.intradayCandles[this.index.intradayCandles.length - 1];
      if (indexCandle) {
        indexCandle.high = Math.max(indexCandle.high, indexWickPrice);
        indexCandle.low = Math.min(indexCandle.low, indexWickPrice);
      }
      this.index.high = Math.max(this.index.high, indexWickPrice);
      this.index.low = Math.min(this.index.low, indexWickPrice);
      // Pastikan harga utama (displayIndexValue) selalu sinkron 100% dengan indeks aktual
      this.displayIndexValue = this.index.value;
    }

    _runMarketUpdates(
      dtSec,
      priceScale = 1,
      matchOrders = false,
      activeTicker = null,
      stepSec = CONFIG.MARKET_UPDATE_STEP_SEC
    ) {
      this.batchAccumulator += dtSec;
      const filledOrders = [];
      const updates = Math.floor((this.batchAccumulator + 1e-10) / stepSec);

      if (updates > 0) {
        const elapsedSec = updates * stepSec;
        this.batchAccumulator = Math.max(0, this.batchAccumulator - elapsedSec);
        this.pulseOrderBooks(activeTicker);
        this._stepMarketPrices(elapsedSec * priceScale);
        if (matchOrders) filledOrders.push(...this._matchOpenOrders());
      }

      return { updates, filledOrders };
    }

    // Track 2,0833 ms simulation steps, aggregating due work into one price update per frame.
    stepHighSpeed(dtSecRaw, activeTicker = null, marketUpdateStepSec = CONFIG.MARKET_UPDATE_STEP_SEC) {
      const maxStepSec = Math.max(0.1, marketUpdateStepSec);
      const dtSec = Math.min(maxStepSec, Math.max(0.001, Number(dtSecRaw) || 0.016));

      if (this.sessionState === 'halted') {
        this.fractionalTick += dtSec;
        this.txPerMin = 0;
        const targetIntTick = Math.floor(this.fractionalTick);
        if (targetIntTick > this.tick) {
          return this.stepTick(false);
        }
        return { halted: true, sessionBreak: false, closed: false, isFullSecond: false };
      }

      if (this.sessionState !== 'running') {
        return { sessionBreak: false, closed: false, isFullSecond: false };
      }

      if (this.marketPhase === 'preopen') {
        this.phaseFractionalTick = Math.min(CONFIG.PRE_OPEN_TICKS, this.phaseFractionalTick + dtSec);
        const marketUpdate = this._runMarketUpdates(dtSec, 0.35, false, activeTicker, marketUpdateStepSec);
        if (marketUpdate.updates > 0) {
          this.displayIndexValue = this.index.value; // Sinkron 100% dengan harga asli simulasi
          this.txPerMin = Math.round(650_000 * (0.85 + Math.random() * 0.3));
        }
        const targetPhaseTick = Math.floor(this.phaseFractionalTick);
        if (targetPhaseTick > this.phaseTick) {
          this.phaseTick = targetPhaseTick;
          if (this.phaseTick >= CONFIG.PRE_OPEN_TICKS) {
            this._finalizePreOpening();
            return { sessionBreak: false, closed: false, phaseChanged: 'regular', isFullSecond: true };
          }
          return { sessionBreak: false, closed: false, isFullSecond: true };
        }
        return { sessionBreak: false, closed: false, isFullSecond: false };
      }

      if (this.marketPhase === 'preclose') {
        this.phaseFractionalTick = Math.min(CONFIG.PRE_CLOSE_TICKS, this.phaseFractionalTick + dtSec);
        const marketUpdate = this._runMarketUpdates(dtSec, 0.14, false, activeTicker, marketUpdateStepSec);
        if (marketUpdate.updates > 0) {
          // Pre-closing lembut agar harga penutupan wajar (tidak liar melebihi +/-1%)
          this.displayIndexValue = this.index.value; // Sinkron 100% dengan harga asli simulasi
          this.txPerMin = Math.round(920_000 * (0.85 + Math.random() * 0.3));
        }
        const targetPhaseTick = Math.floor(this.phaseFractionalTick);
        if (targetPhaseTick > this.phaseTick) {
          this.phaseTick = targetPhaseTick;
          if (this.phaseTick >= CONFIG.PRE_CLOSE_TICKS) {
            const summary = this.closeDay();
            return { sessionBreak: false, closed: true, summary, isFullSecond: true };
          }
          return { sessionBreak: false, closed: false, isFullSecond: true };
        }
        return { sessionBreak: false, closed: false, isFullSecond: false };
      }

      this.fractionalTick = Math.min(CONFIG.TICKS_PER_DAY, this.fractionalTick + dtSec);

      const marketUpdate = this._runMarketUpdates(dtSec, 1, true, activeTicker, marketUpdateStepSec);
      const filledOrders = marketUpdate.filledOrders;
      if (marketUpdate.updates > 0) {
        const macro = getMacroState(this.macroState);
        const baseTpm = 1_600_000 * macro.volMult * (1 + this.activeEvents.length * 0.18);
        this.txPerMin = Math.round(baseTpm * (0.88 + Math.random() * 0.28));
      }

      // Sinkron 100%: header dan grafik selalu memakai angka simulasi asli (tanpa interpolasi kosmetik)
      this.displayIndexValue = this.index.value;

      const haltCheck = this._checkTradingHalt();
      if (haltCheck.suspended) {
        return { sessionBreak: false, closed: true, suspended: true, summary: haltCheck.summary, spawnedEvent: haltCheck.newEvent, filledOrders, isFullSecond: true };
      }
      if (haltCheck.halted) {
        return { halted: true, haltStarted: true, sessionBreak: false, closed: false, filledOrders, isFullSecond: true };
      }

      const targetIntTick = Math.floor(this.fractionalTick);
      if (targetIntTick > this.tick) {
        const secRes = this.stepTick(true);
        secRes.filledOrders = (filledOrders || []).concat(secRes.filledOrders || []);
        secRes.isFullSecond = true;
        return secRes;
      }

      return { sessionBreak: false, closed: false, filledOrders, isFullSecond: false };
    }

    // Sub-tick halus untuk UI live (4 sub-tick = 1 detik simulasi = setiap 250ms)
    stepSubTick(subSteps = 4) {
      if (this.sessionState === 'halted') {
        // Saat halt, harga beku namun waktu tetap maju pada setiap detik penuh
        this.subTickCount = (this.subTickCount || 0) + 1;
        if (this.subTickCount >= subSteps) {
          this.subTickCount = 0;
          return this.stepTick(false);
        }
        return { halted: true, sessionBreak: false, closed: false };
      }

      if (this.sessionState !== 'running') {
        return { sessionBreak: false, closed: false };
      }

      const filledOrders = this._runMarketUpdates(1 / subSteps, 1, true).filledOrders;

      this.subTickCount = (this.subTickCount || 0) + 1;
      if (this.subTickCount < subSteps) {
        // Cek cepat trading halt saat harga bergerak
        const haltCheck = this._checkTradingHalt();
        if (haltCheck.suspended) {
          this.subTickCount = 0;
          return { sessionBreak: false, closed: true, suspended: true, summary: haltCheck.summary, spawnedEvent: haltCheck.newEvent, filledOrders };
        }
        if (haltCheck.halted) {
          this.subTickCount = 0;
          return { halted: true, haltStarted: true, sessionBreak: false, closed: false, filledOrders };
        }
        return { sessionBreak: false, closed: false, filledOrders };
      }

      // Setiap sub-tick ke-4 = genap 1 detik simulasi -> jalankan jam bursa & berita
      this.subTickCount = 0;
      const secRes = this.stepTick(true); // skip harga karena sudah dijalankan via sub-tick
      secRes.filledOrders = (filledOrders || []).concat(secRes.filledOrders || []);
      return secRes;
    }

    // Maju 1 detik simulasi (1 tick). Jika skipPrices=true, hanya jalankan jam/berita/halt.
    stepTick(skipPrices = false) {
      // Jika sedang Trading Halt:
      // Waktu bursa (tick, jam, sisa sesi) & masa aktif berita TETAP BERJALAN seperti asli.
      // Yang dibekukan adalah perdagangan, pergerakan harga, order book, dan matching order.
      if (this.sessionState === 'halted' && this.halt) {
        this.tick += 1;
        this.halt.remainingSec -= 1;

        // Masa aktif berita tetap berjalan seiring waktu asli
        for (let i = this.activeEvents.length - 1; i >= 0; i--) {
          this.activeEvents[i].remainingTicks -= 1;
          if (this.activeEvents[i].remainingTicks <= 0) {
            const expired = this.activeEvents.splice(i, 1)[0];
            this._archiveEvent(expired);
          }
        }

        // Perbarui label candle saat ini tanpa mengubah harga (volume 0 saat halt)
        if (
          this.tick < CONFIG.TICKS_PER_DAY &&
          this.tick % CONFIG.INTRADAY_CANDLE_TICKS === 0
        ) {
          this._startIntradayBucket(this.tick);
        }

        // Jika durasi halt selesai tepat atau sebelum batas sesi
        let haltEnded = false;
        if (this.halt.remainingSec <= 0) {
          this.halt = null;
          this.sessionState = this.stateBeforeHalt || 'running';
          haltEnded = true;
        }

        // Jika waktu Sesi I habis (12:00) saat masih halt -> masuk istirahat siang
        if (this.sessionNumber === 1 && this.tick >= CONFIG.SESSION_1_TICKS) {
          this.halt = null;
          this.sessionState = 'break';
          return { halted: false, haltEnded: true, sessionBreak: true, closed: false };
        }

        // Jika waktu Sesi II habis (16:00) saat masih halt -> tutup hari bursa normal
        if (this.tick >= CONFIG.TICKS_PER_DAY) {
          this.halt = null;
          const summary = this.closeDay();
          return { halted: false, haltEnded: true, sessionBreak: false, closed: true, summary };
        }

        return { halted: !haltEnded, haltEnded, sessionBreak: false, closed: false };
      }

      if (this.sessionState !== 'running') {
        return { sessionBreak: false, closed: false };
      }

      this.tick += 1;

      // Kelola masa aktif berita: jika sudah habis -> segera hapus dari aktif & pindahkan ke arsip
      for (let i = this.activeEvents.length - 1; i >= 0; i--) {
        this.activeEvents[i].remainingTicks -= 1;
        if (this.activeEvents[i].remainingTicks <= 0) {
          const expired = this.activeEvents.splice(i, 1)[0];
          this._archiveEvent(expired);
        }
      }

      let spawnedEvent = null;
      this.nextEventCountdown -= 1;
      if (this.nextEventCountdown <= 0 && this.activeEvents.length < 5) {
        spawnedEvent = this._spawnEvent(false);
      }

      // Harga dan matching memakai langkah tetap; skipPrices dipakai oleh loop yang
      // sudah memproses langkah mikro sebelum detik bursa berganti.
      const filledOrders = skipPrices
        ? this._matchOpenOrders()
        : this._runMarketUpdates(1, 1, true).filledOrders;

      // Cek intervensi Trading Halt / Cooling-Off
      const haltCheck = this._checkTradingHalt();
      if (haltCheck.suspended) {
        return { sessionBreak: false, closed: true, suspended: true, summary: haltCheck.summary, spawnedEvent: haltCheck.newEvent || spawnedEvent, filledOrders };
      }
      if (haltCheck.halted) {
        return { halted: true, haltStarted: true, sessionBreak: false, closed: false, spawnedEvent, filledOrders };
      }

      // Selesai Sesi I (12:00) -> masuk jeda istirahat siang
      if (this.sessionNumber === 1 && this.tick >= CONFIG.SESSION_1_TICKS) {
        this.sessionState = 'break';
        return { sessionBreak: true, closed: false, spawnedEvent, filledOrders };
      }

      // Bucket candle baru setiap INTRADAY_CANDLE_TICKS detik
      if (
        this.tick < CONFIG.TICKS_PER_DAY &&
        this.tick % CONFIG.INTRADAY_CANDLE_TICKS === 0
      ) {
        this._startIntradayBucket(this.tick);
      }

      // Selesai Sesi II (16:00) -> masuk fase Pre-Closing (16:00 - 16:15 WIB)
      if (this.tick >= CONFIG.TICKS_PER_DAY) {
        this.marketPhase = 'preclose';
        this.phaseTick = 0;
        this.phaseFractionalTick = 0;
        return { sessionBreak: false, closed: false, phaseChanged: 'preclose', spawnedEvent, filledOrders };
      }

      return { sessionBreak: false, closed: false, spawnedEvent, filledOrders };
    }

    closeDay() {
      this.sessionState = 'closed';
      const finalIdx = this.computeIndexValue();
      this.index.value = finalIdx;
      this.displayIndexValue = finalIdx;
      if (finalIdx > this.index.high) this.index.high = finalIdx;
      if (finalIdx < this.index.low) this.index.low = finalIdx;

      // Arsipkan semua berita harian yang non-aktif saat tutup hari.
      // KECUALI berita jangka panjang (isLongTerm = true) yang masih memiliki sisa durasi > 0!
      const stillActive = [];
      for (const evt of this.activeEvents) {
        if (evt.isLongTerm && evt.remainingTicks > 0) {
          stillActive.push(evt);
        } else {
          this._archiveEvent(evt);
        }
      }
      this.activeEvents = stillActive;

      // Day Order (seperti BEI): batalkan order limit yang belum match & kembalikan kas/lot yang dikunci
      for (const ord of this.openOrders) {
        if (ord.status === 'OPEN') {
          if (ord.side === 'buy' && ord.reservedCash > 0) {
            this.cash += ord.reservedCash;
            ord.reservedCash = 0;
          }
          ord.status = 'EXPIRED';
        }
      }
      this.openOrders = [];

      const dateISO = this.currentDate;
      const dayLabel = formatCandleDate(dateISO);
      const stockSummary = [];

      for (const ticker of this.stockOrder) {
        const s = this.stocks[ticker];
        s.dailyCandles.push({
          dateISO,
          label: dayLabel,
          open: s.open,
          high: s.high,
          low: s.low,
          close: s.price,
          volume: s.volume,
        });

        const change = s.price - s.prevClose;
        const changePct = s.prevClose > 0 ? (change / s.prevClose) * 100 : 0;
        stockSummary.push({
          ticker: s.ticker,
          name: s.name,
          tier: s.tier,
          open: s.open,
          close: s.price,
          prevClose: s.prevClose,
          high: s.high,
          low: s.low,
          change,
          changePct,
          volume: s.volume,
          limitStatus: s.limitStatus,
          foreignNet: s.foreignNet,
          weightPct: this.getStockWeightPct(s.ticker),
        });
      }

      this.index.dailyCandles.push({
        dateISO,
        label: dayLabel,
        open: this.index.open,
        high: this.index.high,
        low: this.index.low,
        close: this.index.value,
        volume: this.index.volume,
      });
      this._pruneDailyHistory();

      // Hitung & bagikan dividen untuk hari penutupan ini
      const dividendsPaidToday = [];
      for (const ticker of this.stockOrder) {
        const s = this.stocks[ticker];
        const pos = this.portfolio[ticker];
        const event = Financials.getDividendEvents(s, this.currentDate)
          .find((item) => item.dateISO === this.currentDate);
        if (event && pos && pos.lots > 0) {
          const shares = pos.lots * CONFIG.LOT_SIZE;
          const grossAmount = shares * event.perShare;
          this.cash += grossAmount;
          this.totalDividendsEarned += grossAmount;
          const record = {
            day: this.day,
            dateISO: this.currentDate,
            ticker: s.ticker,
            lots: pos.lots,
            perShare: event.perShare,
            perLot: event.perShare * CONFIG.LOT_SIZE,
            totalAmount: grossAmount,
            type: event.type,
          };
          dividendsPaidToday.push(record);
          this.dividendHistory.unshift(record);
          this.corporateActionHistory.unshift({ ...record, eventType: 'DIVIDEN', name: s.name });
        }
      }

      const endNetWorth = this.getNetWorth();
      const dailyPnL = endNetWorth - this.dayStartNetWorth;
      const dailyPnLPct = this.dayStartNetWorth > 0 ? (dailyPnL / this.dayStartNetWorth) * 100 : 0;
      const totalPnL = endNetWorth - CONFIG.STARTING_CASH;
      const totalPnLPct = (totalPnL / CONFIG.STARTING_CASH) * 100;

      const idxChange = this.index.value - this.index.prevClose;
      const idxChangePct = this.index.prevClose > 0 ? (idxChange / this.index.prevClose) * 100 : 0;

      const araCount = stockSummary.filter((x) => x.limitStatus === 'ARA').length;
      const arbCount = stockSummary.filter((x) => x.limitStatus === 'ARB').length;
      const gainers = [...stockSummary].sort((a, b) => b.changePct - a.changePct).slice(0, 5);
      const losers = [...stockSummary].sort((a, b) => a.changePct - b.changePct).slice(0, 5);

      this.lastDaySummary = {
        day: this.day,
        dateISO: this.currentDate,
        index: {
          open: this.index.open,
          high: this.index.high,
          low: this.index.low,
          close: this.index.value,
          prevClose: this.index.prevClose,
          change: idxChange,
          changePct: idxChangePct,
          foreignNet: this.index.foreignNet,
        },
        portfolio: {
          cash: this.cash,
          holdingsValue: this.getHoldingsValue(),
          netWorth: endNetWorth,
          dailyPnL,
          dailyPnLPct,
          totalPnL,
          totalPnLPct,
        },
        araCount,
        arbCount,
        gainers,
        losers,
        dividendsPaidToday,
        stockSummary,
      };

      return this.lastDaySummary;
    }

    advanceToNextDay() {
      if (this.sessionState !== 'closed') return false;

      this.day += 1;
      this.currentDate = addTradingDays(this.currentDate, 1);
      this.sessionNumber = 1;
      this.marketPhase = 'preopen';
      this.phaseTick = 0;
      this.phaseFractionalTick = 0;
      this.tick = 0;
      this.fractionalTick = 0;
      this.subTickCount = 0;
      this.displayIndexValue = this.index.value;
      this.halt = null;
      this.haltTriggeredLevels = { down5: false, down10: false, down15: false, up10: false };
      // Berita jangka panjang tetap bertahan lintas hari; bersihkan arsip > 3 hari setelah non-aktif
      this._purgeExpiredArchive();
      const changedMacro = this._advanceMacroState();
      this.lastMacroChanged = changedMacro;
      this.bandarEventsToday = 0;
      this.nextEventCountdown = 14 + Math.floor(Math.random() * 12);
      this.dayStartNetWorth = this.getNetWorth();
      this._evolveDailyOwnership();

      for (const ticker of this.stockOrder) {
        const s = this.stocks[ticker];
        s.prevClose = s.price;
        s.open = s.price;
        s.high = s.price;
        s.low = s.price;
        const limits = getAraArbLimits(s.prevClose);
        s.ara = limits.ara;
        s.arb = limits.arb;
        s.araPct = limits.araPct;
        s.arbPct = limits.arbPct;
        s.limitStatus = 'normal';
        s.foreignNet = 0;
        s.domesticNet = 0;
        s.tradeValue = 0;
        s.volume = 0;
        s.pendingMarketReturn = 0;
        s.intradayCandles = [];
        this.orderBooks[ticker] = OrderBook.createOrderBook(s, 7);
      }

      this.index.prevClose = this.index.value;
      this.index.open = this.index.value;
      this.index.high = this.index.value;
      this.index.low = this.index.value;
      this.index.foreignNet = 0;
      this.index.domesticNet = 0;
      this.index.tradeValue = 0;
      this.index.volume = 0;
      this.index.intradayCandles = [];

      this._processCorporateActions();
      this._startIntradayBucket(0);
      this._spawnEvent(true);
      this.sessionState = 'running';
      return true;
    }

    getReservedCash() {
      let sum = 0;
      for (const o of this.openOrders) {
        if (o.status === 'OPEN' && o.side === 'buy') {
          sum += o.reservedCash || 0;
        }
      }
      return sum;
    }

    getReservedLots(ticker) {
      let sum = 0;
      for (const o of this.openOrders) {
        if (o.status === 'OPEN' && o.side === 'sell' && o.ticker === ticker) {
          sum += o.remainingLots || 0;
        }
      }
      return sum;
    }

    getAvailableLots(ticker) {
      const pos = this.portfolio[ticker];
      const owned = pos ? pos.lots : 0;
      return Math.max(0, owned - this.getReservedLots(ticker));
    }

    _executeMatchedOrder(ticker, side, lots, fillPrice, useReservedCash = 0, orderType = 'MARKET', limitCap = null) {
      const s = this.stocks[ticker];
      const book = this.getOrderBook(ticker);
      const isRestingLimit = orderType === 'LIMIT';

      // Untuk MARKET dan LIMIT→MATCH, eksekusi benar-benar menyapu antrean Order Book (Walk-the-Book)
      // sehingga pemain mendapat HARGA RATA-RATA (VWAP) riil sesuai suplai/demand yang dimakan!
      let sweep;
      let execLots = lots;
      let subtotal;
      let avgPrice = fillPrice;

      if (isRestingLimit) {
        // Resting limit order sudah antre dan match tepat di harga limit pemain
        execLots = lots;
        avgPrice = fillPrice;
        subtotal = execLots * CONFIG.LOT_SIZE * avgPrice;
        sweep = {
          filledLots: execLots,
          unfilledLots: 0,
          grossValue: subtotal,
          avgFillPrice: avgPrice,
          startPrice: s.price,
          priceAfter: s.price,
          deltaPrice: 0,
          impactPct: 0,
          slippagePct: 0,
          levelsSwept: 1,
          clampedBy: null,
        };
        OrderBook.applyPlayerOrderToBook(book, s, side, execLots);
      } else {
        sweep = OrderBook.sweepOrderBook(book, s, side, lots, limitCap, true);
        execLots = sweep.filledLots;
        if (execLots <= 0) {
          return { error: side === 'buy' ? 'Tidak ada antrean Offer tersedia di rentang harga ini.' : 'Tidak ada antrean Bid tersedia di rentang harga ini.' };
        }
        subtotal = Math.round(sweep.grossValue);
        avgPrice = Number(sweep.avgFillPrice.toFixed(2));
      }

      const shares = execLots * CONFIG.LOT_SIZE;

      if (side === 'buy') {
        const fee = Math.round(subtotal * CONFIG.BUY_FEE_RATE);
        const totalCost = subtotal + fee;

        // Pastikan kas mencukupi setelah memperhitungkan slippage VWAP riil!
        if (useReservedCash <= 0 && totalCost > this.cash) {
          return {
            error: `Kas tidak cukup setelah harga rata-rata Order Book (${Math.round(avgPrice)}/lbr). Total butuh ${totalCost.toLocaleString('id-ID')}.`,
          };
        }

        const refund = Math.max(0, useReservedCash - totalCost);
        if (useReservedCash > 0) {
          this.cash += refund;
        } else {
          this.cash -= totalCost;
        }
        this.totalFeesPaid += fee;

        const existing = this.portfolio[ticker] || { lots: 0, avgBuyPrice: 0 };
        const existingShares = existing.lots * CONFIG.LOT_SIZE;
        const newTotalShares = existingShares + shares;
        const newAvgPrice = ((existing.avgBuyPrice * existingShares) + totalCost) / newTotalShares;
        this.portfolio[ticker] = { lots: existing.lots + execLots, avgBuyPrice: newAvgPrice };

        const executionPrice = isRestingLimit ? avgPrice : sweep.priceAfter;
        if (executionPrice !== s.price) {
          s.price = executionPrice;
          if (s.price > s.high) s.high = s.price;
          if (s.price < s.low) s.low = s.price;
        }
        s.volume += execLots;
        this._updateLimitStatus(s);
        OrderBook.normalizeBookLimits(book, s, book.bids.length || 7);
        this._updateCurrentIntradayCandle(s, s.price, execLots);
        this._refreshIndexState(execLots);

        const record = {
          day: this.day,
          dateISO: this.currentDate,
          clock: tickToMarketClock(this.tick, this.sessionNumber),
          side: 'BELI',
          orderType,
          ticker,
          lots: execLots,
          price: avgPrice,
          subtotal,
          fee,
          total: totalCost,
          impactPct: sweep.impactPct,
          slippagePct: sweep.slippagePct,
          levelsSwept: sweep.levelsSwept,
          realizedPnL: null,
        };
        this.tradeHistory.unshift(record);
        this._pushPlayerRunningTrade(s, 'HAKA', s.price, execLots);
        return { record, impact: sweep, filledLots: execLots, unfilledLots: sweep.unfilledLots };
      }

      // side === 'sell'
      const existing = this.portfolio[ticker];
      const fee = Math.round(subtotal * CONFIG.SELL_FEE_RATE);
      const netProceeds = subtotal - fee;
      const costBasis = shares * (existing ? existing.avgBuyPrice : avgPrice);
      const realized = netProceeds - costBasis;

      this.cash += netProceeds;
      this.totalFeesPaid += fee;
      this.realizedPnL += realized;

      const remainingLots = (existing ? existing.lots : execLots) - execLots;
      if (remainingLots <= 0) delete this.portfolio[ticker];
      else existing.lots = remainingLots;

      const executionPrice = isRestingLimit ? avgPrice : sweep.priceAfter;
      if (executionPrice !== s.price) {
        s.price = executionPrice;
        if (s.price > s.high) s.high = s.price;
        if (s.price < s.low) s.low = s.price;
      }
      s.volume += execLots;
      this._updateLimitStatus(s);
      OrderBook.normalizeBookLimits(book, s, book.bids.length || 7);
      this._updateCurrentIntradayCandle(s, s.price, execLots);
      this._refreshIndexState(execLots);

      const record = {
        day: this.day,
        dateISO: this.currentDate,
        clock: tickToMarketClock(this.tick, this.sessionNumber),
        side: 'JUAL',
        orderType,
        ticker,
        lots: execLots,
        price: avgPrice,
        subtotal,
        fee,
        total: netProceeds,
        impactPct: sweep.impactPct,
        slippagePct: sweep.slippagePct,
        levelsSwept: sweep.levelsSwept,
        realizedPnL: realized,
      };
      this.tradeHistory.unshift(record);
      this._pushPlayerRunningTrade(s, 'HAKI', s.price, execLots);
      return { record, impact: sweep, filledLots: execLots, unfilledLots: sweep.unfilledLots };
    }

    _pushPlayerRunningTrade(stock, side, price, lots) {
      const chgPct = stock.prevClose > 0 ? ((price - stock.prevClose) / stock.prevClose) * 100 : 0;
      const clock = tickToDetailedClock(
        this.marketPhase === 'regular' ? this.fractionalTick : this.phaseFractionalTick,
        this.sessionNumber,
        this.marketPhase
      );
      const trade = {
        clock: clock.slice(0, 8),
        ticker: stock.ticker,
        price,
        chgPct,
        lots,
        side,
        isYou: true,
      };
      this.runningTrades.unshift(trade);
      if (this.runningTrades.length > 36) this.runningTrades.length = 36;
      const stArr = this.stockTrades[stock.ticker] || (this.stockTrades[stock.ticker] = []);
      stArr.unshift(trade);
      if (stArr.length > 20) stArr.length = 20;
    }

    // Pasang Limit Order (masuk antrean Order Book & menunggu match)
    placeLimitOrder(ticker, side, lots, rawLimitPrice) {
      if (this.sessionState === 'closed') {
        return { ok: false, error: 'Sesi perdagangan sudah ditutup. Lanjut ke hari berikutnya.' };
      }
      if (this.sessionState === 'halted') {
        return { ok: false, error: 'Perdagangan sedang dihentikan sementara (Trading Halt).' };
      }
      const s = this.stocks[ticker];
      if (!s) return { ok: false, error: 'Saham tidak ditemukan.' };

      const lotCount = Math.floor(Number(lots));
      if (!Number.isFinite(lotCount) || lotCount <= 0) {
        return { ok: false, error: 'Jumlah lot harus lebih dari 0.' };
      }

      const limitPrice = roundToTick(Number(rawLimitPrice) || s.price);
      if (limitPrice > s.ara) {
        return { ok: false, error: `Harga order melebihi batas ARA (${s.ara}).` };
      }
      if (limitPrice < s.arb) {
        return { ok: false, error: `Harga order di bawah batas ARB (${s.arb}).` };
      }

      if (side === 'buy') {
        if (s.limitStatus === 'ARA' && limitPrice >= s.ara) {
          return { ok: false, error: `${ticker} terkunci ARA — antrean beli penuh.` };
        }
        // Jika harga limit >= harga pasar, sapu antrean Offer sampai batas limitPrice (marketable limit)
        if (limitPrice >= s.price && s.limitStatus !== 'ARA') {
          const preview = this.estimateOrderImpact(ticker, lotCount, 'buy', limitPrice);
          const estCost = Math.round(preview.grossValue * (1 + CONFIG.BUY_FEE_RATE));
          if (preview.filledLots > 0 && estCost > this.cash) {
            return { ok: false, error: 'Saldo kas tersedia tidak cukup termasuk fee & harga rata-rata Order Book.' };
          }
          const res = this._executeMatchedOrder(ticker, 'buy', lotCount, s.price, 0, 'LIMIT→MATCH', limitPrice);
          if (res.error) return { ok: false, error: res.error };

          // Jika sebagian lot belum terisi karena melewati limitPrice, masukkan sisanya ke antrean Order Book
          let queuedOrder = null;
          if (res.unfilledLots > 0 && s.limitStatus !== 'ARA') {
            const remSub = res.unfilledLots * CONFIG.LOT_SIZE * limitPrice;
            const remReserve = remSub + Math.round(remSub * CONFIG.BUY_FEE_RATE);
            if (this.cash >= remReserve) {
              this.cash -= remReserve;
              queuedOrder = {
                id: `ord_${this.day}_${this.orderSeq++}`,
                ticker,
                side: 'buy',
                lots: res.unfilledLots,
                remainingLots: res.unfilledLots,
                price: limitPrice,
                reservedCash: remReserve,
                day: this.day,
                dateISO: this.currentDate,
                clock: tickToMarketClock(this.tick, this.sessionNumber),
                status: 'OPEN',
              };
              this.openOrders.unshift(queuedOrder);
            }
          }
          return { ok: true, matched: true, record: res.record, impact: res.impact, queuedOrder };
        }

        // Antre di Order Book: kunci kas + fee
        const subtotal = lotCount * CONFIG.LOT_SIZE * limitPrice;
        const fee = Math.round(subtotal * CONFIG.BUY_FEE_RATE);
        const reservedCash = subtotal + fee;
        if (reservedCash > this.cash) {
          return { ok: false, error: 'Saldo kas tersedia tidak cukup untuk antre order beli ini.' };
        }
        this.cash -= reservedCash;
        const order = {
          id: `ord_${this.day}_${this.orderSeq++}`,
          ticker,
          side: 'buy',
          lots: lotCount,
          remainingLots: lotCount,
          price: limitPrice,
          reservedCash,
          day: this.day,
          dateISO: this.currentDate,
          clock: tickToMarketClock(this.tick, this.sessionNumber),
          status: 'OPEN',
        };
        this.openOrders.unshift(order);
        return { ok: true, matched: false, order };
      }

      // side === 'sell'
      const availLots = this.getAvailableLots(ticker);
      if (availLots < lotCount) {
        return { ok: false, error: `Lot bebas tidak cukup (tersedia ${availLots} lot, sisanya sedang antre jual).` };
      }
      if (limitPrice <= s.price && s.limitStatus !== 'ARB') {
        const res = this._executeMatchedOrder(ticker, 'sell', lotCount, s.price, 0, 'LIMIT→MATCH', limitPrice);
        if (res.error) return { ok: false, error: res.error };

        let queuedOrder = null;
        if (res.unfilledLots > 0 && s.limitStatus !== 'ARB') {
          queuedOrder = {
            id: `ord_${this.day}_${this.orderSeq++}`,
            ticker,
            side: 'sell',
            lots: res.unfilledLots,
            remainingLots: res.unfilledLots,
            price: limitPrice,
            reservedCash: 0,
            day: this.day,
            dateISO: this.currentDate,
            clock: tickToMarketClock(this.tick, this.sessionNumber),
            status: 'OPEN',
          };
          this.openOrders.unshift(queuedOrder);
        }
        return { ok: true, matched: true, record: res.record, impact: res.impact, queuedOrder };
      }
      if (s.limitStatus === 'ARB' && limitPrice <= s.arb) {
        return { ok: false, error: `${ticker} terkunci ARB — tidak ada antrean beli.` };
      }

      const order = {
        id: `ord_${this.day}_${this.orderSeq++}`,
        ticker,
        side: 'sell',
        lots: lotCount,
        remainingLots: lotCount,
        price: limitPrice,
        reservedCash: 0,
        day: this.day,
        dateISO: this.currentDate,
        clock: tickToMarketClock(this.tick, this.sessionNumber),
        status: 'OPEN',
      };
      this.openOrders.unshift(order);
      return { ok: true, matched: false, order };
    }

    cancelOrder(orderId) {
      const idx = this.openOrders.findIndex((o) => o.id === orderId && o.status === 'OPEN');
      if (idx === -1) return { ok: false, error: 'Order tidak ditemukan atau sudah selesai.' };
      const ord = this.openOrders[idx];
      if (ord.side === 'buy' && ord.reservedCash > 0) {
        this.cash += ord.reservedCash;
        ord.reservedCash = 0;
      }
      ord.status = 'CANCELLED';
      this.openOrders.splice(idx, 1);
      return { ok: true, order: ord };
    }

    _matchOpenOrders() {
      const filled = [];
      for (let i = this.openOrders.length - 1; i >= 0; i--) {
        const ord = this.openOrders[i];
        if (ord.status !== 'OPEN') {
          this.openOrders.splice(i, 1);
          continue;
        }
        const s = this.stocks[ord.ticker];
        if (!s) continue;

        const canMatchBuy = ord.side === 'buy' && s.price <= ord.price && s.limitStatus !== 'ARA';
        const canMatchSell = ord.side === 'sell' && s.price >= ord.price && s.limitStatus !== 'ARB';

        if (canMatchBuy || canMatchSell) {
          const res = this._executeMatchedOrder(
            ord.ticker,
            ord.side,
            ord.remainingLots,
            ord.price,
            ord.side === 'buy' ? ord.reservedCash : 0,
            'LIMIT'
          );
          ord.status = 'MATCHED';
          ord.reservedCash = 0;
          ord.remainingLots = 0;
          this.openOrders.splice(i, 1);
          filled.push(res.record);
        }
      }
      return filled;
    }

    buy(ticker, lots) {
      if (this.sessionState === 'closed') {
        return { ok: false, error: 'Sesi perdagangan sudah ditutup. Lanjut ke hari berikutnya.' };
      }
      if (this.sessionState === 'halted') {
        return { ok: false, error: 'Perdagangan sedang dihentikan sementara (Trading Halt).' };
      }
      const s = this.stocks[ticker];
      if (!s) return { ok: false, error: 'Saham tidak ditemukan.' };
      if (s.limitStatus === 'ARA') {
        return { ok: false, error: `${ticker} terkunci ARA (${s.ara}) — antrean beli penuh, tidak bisa beli saat ini.` };
      }

      const lotCount = Math.floor(Number(lots));
      if (!Number.isFinite(lotCount) || lotCount <= 0) {
        return { ok: false, error: 'Jumlah lot harus lebih dari 0.' };
      }

      const preview = this.estimateOrderImpact(ticker, lotCount, 'buy');
      const estCost = Math.round(preview.grossValue * (1 + CONFIG.BUY_FEE_RATE));
      if (preview.filledLots <= 0) {
        return { ok: false, error: `Tidak ada antrean Offer tersedia untuk ${ticker}.` };
      }
      if (estCost > this.cash) {
        return { ok: false, error: 'Saldo kas tidak cukup termasuk fee & harga rata-rata Order Book.' };
      }

      const res = this._executeMatchedOrder(ticker, 'buy', lotCount, s.price, 0, 'MARKET');
      if (res.error) return { ok: false, error: res.error };
      return { ok: true, matched: true, record: res.record, impact: res.impact };
    }

    sell(ticker, lots) {
      if (this.sessionState === 'closed') {
        return { ok: false, error: 'Sesi perdagangan sudah ditutup. Lanjut ke hari berikutnya.' };
      }
      if (this.sessionState === 'halted') {
        return { ok: false, error: 'Perdagangan sedang dihentikan sementara (Trading Halt).' };
      }
      const s = this.stocks[ticker];
      if (!s) return { ok: false, error: 'Saham tidak ditemukan.' };
      if (s.limitStatus === 'ARB') {
        return { ok: false, error: `${ticker} terkunci ARB (${s.arb}) — tidak ada antrean beli, tidak bisa jual saat ini.` };
      }

      const lotCount = Math.floor(Number(lots));
      if (!Number.isFinite(lotCount) || lotCount <= 0) {
        return { ok: false, error: 'Jumlah lot harus lebih dari 0.' };
      }

      const availLots = this.getAvailableLots(ticker);
      if (availLots < lotCount) {
        return { ok: false, error: `Jumlah lot bebas tidak mencukupi (tersedia ${availLots} lot).` };
      }

      const res = this._executeMatchedOrder(ticker, 'sell', lotCount, s.price, 0, 'MARKET');
      if (res.error) return { ok: false, error: res.error };
      return { ok: true, matched: true, record: res.record, impact: res.impact };
    }

    getHoldingsValue() {
      let total = 0;
      for (const [ticker, pos] of Object.entries(this.portfolio)) {
        const s = this.stocks[ticker];
        if (s && pos.lots > 0) {
          total += pos.lots * CONFIG.LOT_SIZE * s.price;
        }
      }
      return total;
    }

    getNetWorth() {
      return this.cash + this.getReservedCash() + this.getHoldingsValue();
    }

    getSectors() {
      const set = new Set();
      for (const ticker of this.stockOrder) {
        set.add(this.stocks[ticker].sector);
      }
      return Array.from(set).sort();
    }

    getOrderBook(ticker) {
      const s = this.stocks[ticker];
      if (!s) return null;
      if (!this.orderBooks[ticker]) {
        this.orderBooks[ticker] = OrderBook.createOrderBook(s, 7);
      }
      return this.orderBooks[ticker];
    }

    // Sample each one-second candle twice during fast-forward to retain natural wicks.
    async skipCurrentDay() {
      if (this.sessionState === 'closed') {
        return { ok: false, error: 'Hari bursa ini sudah ditutup. Lanjut ke hari berikutnya.' };
      }

      const filledOrders = [];
      const eventsToday = [];
      let haltTriggered = false;
      let suspended = false;
      let safetyCounter = 0;
      const SUB_DT = 0.5;
      const totalExpectedSec = CONFIG.PRE_OPEN_TICKS + CONFIG.TICKS_PER_DAY + CONFIG.PRE_CLOSE_TICKS + CONFIG.HALT_DURATION_SEC * 4 + 30;
      const maxLoops = Math.ceil(totalExpectedSec / SUB_DT);

      while (this.sessionState !== 'closed' && safetyCounter < maxLoops) {
        safetyCounter += 1;
        if (this.sessionState === 'ready' || this.sessionState === 'paused') {
          this.sessionState = 'running';
        } else if (this.sessionState === 'break') {
          this.startSession2();
        }

        const res = this.stepHighSpeed(SUB_DT, null, SUB_DT);
        if (res.spawnedEvent) {
          eventsToday.push(res.spawnedEvent);
        }
        if (res.filledOrders && res.filledOrders.length > 0) {
          filledOrders.push(...res.filledOrders);
        }
        if (res.haltStarted) {
          haltTriggered = true;
        }
        if (res.suspended) {
          suspended = true;
          break;
        }
        if (res.sessionBreak) {
          // Otomatis lanjut ke Sesi II saat Skip Day
          this.startSession2();
        }
        if (res.closed) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      if (this.sessionState !== 'closed') {
        this.closeDay();
      }

      for (const ticker of this.stockOrder) {
        const s = this.stocks[ticker];
        if (this.orderBooks[ticker]) {
          OrderBook.normalizeBookLimits(this.orderBooks[ticker], s, 6);
        }
      }

      return {
        ok: true,
        summary: this.lastDaySummary,
        filledOrders,
        eventsToday,
        haltTriggered,
        suspended,
      };
    }

    getSnapshot(options = {}) {
      const maxDaily = CONFIG.WARMUP_TRADING_DAYS || 252;
      const stocks = {};
      for (const ticker of this.stockOrder) {
        const s = this.stocks[ticker];
        stocks[ticker] = {
          ...s,
          dailyCandles: (s.dailyCandles || []).slice(-maxDaily),
          intradayCandles: (s.intradayCandles || []).slice(-CONFIG.TICKS_PER_DAY),
        };
      }

      const indexDaily = (this.index.dailyCandles || []).slice(-maxDaily);
      return {
        day: this.day,
        currentDate: this.currentDate,
        sessionNumber: this.sessionNumber,
        marketPhase: this.marketPhase,
        phaseTick: this.phaseTick,
        tick: this.tick,
        fractionalTick: this.fractionalTick,
        sessionState: (this.sessionState === 'running' || this.sessionState === 'halted') ? 'paused' : this.sessionState,
        cash: this.cash,
        totalDividendsEarned: this.totalDividendsEarned,
        totalFeesPaid: this.totalFeesPaid,
        realizedPnL: this.realizedPnL,
        haltTriggeredLevels: this.haltTriggeredLevels,
        macroState: this.macroState,
        macroDaysLeft: this.macroDaysLeft,
        activeEvents: this.activeEvents,
        archivedEvents: this.archivedEvents.slice(0, 60),
        bandarEventsToday: this.bandarEventsToday,
        baseMarketCap: this.baseMarketCap,
        stocks,
        stockOrder: this.stockOrder.slice(),
        index: {
          ...this.index,
          dailyCandles: indexDaily,
          intradayCandles: (this.index.intradayCandles || []).slice(-CONFIG.TICKS_PER_DAY),
        },
        portfolio: this.portfolio,
        openOrders: this.openOrders,
        orderSeq: this.orderSeq,
        tradeHistory: this.tradeHistory.slice(0, 100),
        dividendHistory: this.dividendHistory.slice(0, 100),
        corporateActionHistory: this.corporateActionHistory.slice(0, 200),
        ipoSchedules: this.ipoSchedules,
        nextListingId: this.nextListingId,
        lastDaySummary: this.lastDaySummary,
        dayStartNetWorth: this.dayStartNetWorth,
        compactCandles: false,
      };
    }

    _expandCandles(arr, isDaily) {
      if (!Array.isArray(arr)) return [];
      return arr.map((c) => {
        if (Array.isArray(c)) {
          const [k, open, high, low, close, volume] = c;
          return isDaily
            ? { dateISO: k, label: formatCandleDate(k), open, high, low, close, volume }
            : { label: k, open, high, low, close, volume };
        }
        return c;
      });
    }

    applySnapshot(data) {
      if (!data || !data.stocks || !data.index || !Array.isArray(data.stockOrder)) return false;
      if (
        data.stockOrder.length === 0 ||
        data.stockOrder.some((ticker) => typeof ticker !== 'string' || !data.stocks[ticker]) ||
        new Set(data.stockOrder).size !== data.stockOrder.length
      ) return false;

      this.day = data.day;
      this.currentDate = data.currentDate || CONFIG.START_DATE_ISO;
      this.sessionNumber = data.sessionNumber || 1;
      this.marketPhase = data.marketPhase || 'regular';
      this.phaseTick = data.phaseTick || 0;
      this.phaseFractionalTick = data.phaseTick || 0;
      this.tick = data.tick;
      this.fractionalTick = Number.isFinite(data.fractionalTick) ? data.fractionalTick : data.tick;
      this.displayIndexValue = data.index.value || CONFIG.BASE_INDEX;
      this.sessionState = data.sessionState || 'paused';
      this.halt = null;
      this.haltTriggeredLevels = data.haltTriggeredLevels || { down5: false, down10: false, down15: false, up10: false };
      this.macroState = data.macroState || 'NORMAL';
      this.macroDaysLeft = Number.isFinite(data.macroDaysLeft) ? data.macroDaysLeft : getMacroDuration(this.macroState);
      this.activeEvents = Array.isArray(data.activeEvents) ? data.activeEvents : [];
      this.archivedEvents = Array.isArray(data.archivedEvents) ? data.archivedEvents : (Array.isArray(data.eventLog) ? data.eventLog.map((e) => ({ ...e, archivedOnDay: data.day })) : []);
      this._purgeExpiredArchive();
      this.bandarEventsToday = data.bandarEventsToday || 0;
      this.cash = data.cash;
      this.totalDividendsEarned = data.totalDividendsEarned || 0;
      this.totalFeesPaid = data.totalFeesPaid || 0;
      this.realizedPnL = data.realizedPnL || 0;
      this.baseMarketCap = data.baseMarketCap;
      this.stocks = data.stocks;
      this.stockOrder = data.stockOrder;
      for (const ticker of this.stockOrder) {
        const s = this.stocks[ticker];
        if (s) {
          s.companyId = s.companyId || s.ticker;
          s.listedDateISO = s.listedDateISO || CONFIG.START_DATE_ISO;
          s.financialReports = Array.isArray(s.financialReports) ? s.financialReports : [];
          s.lateReportStreak = Number(s.lateReportStreak) || 0;
          s.missingReportStreak = Number(s.missingReportStreak) || 0;
          s.lastProcessedFiscalYear = Number.isFinite(s.lastProcessedFiscalYear) ? s.lastProcessedFiscalYear : null;
          s.pendingMarketReturn = Number(s.pendingMarketReturn) || 0;
          this._ensureOwnershipData(s);
          s.dailyCandles = this._expandCandles(s.dailyCandles, true);
          s.intradayCandles = this._expandCandles(s.intradayCandles, false);
        }
      }
      this.index = {
        ...data.index,
        dailyCandles: this._expandCandles(data.index.dailyCandles, true),
        intradayCandles: this._expandCandles(data.index.intradayCandles, false),
      };
      this.portfolio = data.portfolio || {};
      this.openOrders = Array.isArray(data.openOrders) ? data.openOrders : [];
      this.orderSeq = data.orderSeq || 1;
      this.tradeHistory = data.tradeHistory || [];
      this.dividendHistory = data.dividendHistory || [];
      this.corporateActionHistory = Array.isArray(data.corporateActionHistory) ? data.corporateActionHistory : [];
      this.ipoSchedules = data.ipoSchedules || {};
      this.nextListingId = Number(data.nextListingId) || INITIAL_STOCKS.length + 1;
      this.lastDaySummary = data.lastDaySummary || null;
      this.dayStartNetWorth = data.dayStartNetWorth ?? CONFIG.STARTING_CASH;

      this.orderBooks = {};
      for (let i = 0; i < Math.min(8, this.stockOrder.length); i++) {
        const t = this.stockOrder[i];
        this.orderBooks[t] = OrderBook.createOrderBook(this.stocks[t], 7);
      }
      this._pruneDailyHistory();
      return true;
    }

    saveToStorage() {
      if (!SaveStorage) return;
      return SaveStorage.saveAuto(this.getSnapshot());
    }

    loadFromStorage() {
      if (!SaveStorage) return false;
      const env = SaveStorage.loadAuto();
      if (!env || !env.data) return false;
      return this.applySnapshot(env.data);
    }

    async loadFullFromStorage() {
      if (!SaveStorage) return false;
      const env = await SaveStorage.loadFullAuto();
      if (!env || !env.data) return false;
      return this.applySnapshot(env.data);
    }
  }

  Object.assign(window.IHSG, {
    MarketEngine,
    isDividendDay,
    getNextDividendDay,
    getNextDividendEvent,
  });
})();
