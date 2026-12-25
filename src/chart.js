// Renderer grafik HTML5 Canvas (tanpa dependensi eksternal / 100% offline)
// Mendukung 2 mode: Line Chart & Candlestick Chart + bar volume + crosshair interaktif

(function () {
class StockChart {
  constructor(canvas, onHoverCallback) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onHover = onHoverCallback || null;

    this.candles = [];
    this.mode = 'candle'; // 'line' | 'candle'
    this.prevClose = null;
    this.ara = null;
    this.arb = null;
    this.isIndex = false;
    this.lineColor = '#38bdf8';

    this.hoverIndex = -1;
    this.mouseX = null;
    this.mouseY = null;

    // Zoom & Pan state
    this.allCandles = [];
    this.visibleCount = null; // null = tampilkan semua candle
    this.panOffset = 0; // berapa candle ke belakang dari titik paling kanan
    this.isDragging = false;
    this.dragStartX = 0;
    this.dragStartOffset = 0;
    this.activePointers = new Map();
    this.pinchStart = null;

    this._bindEvents();
    this.resize();
  }

  _getVisibleSlice() {
    const total = this.allCandles.length;
    if (!total) return [];
    const count = this.visibleCount === null
      ? total
      : Math.max(12, Math.min(total, this.visibleCount));
    const maxOffset = Math.max(0, total - count);
    this.panOffset = Math.max(0, Math.min(maxOffset, Math.round(this.panOffset)));
    const end = total - this.panOffset;
    const start = Math.max(0, end - count);
    return this.allCandles.slice(start, end);
  }

  resetZoom() {
    this.visibleCount = null;
    this.panOffset = 0;
    this.candles = this._getVisibleSlice();
    this.render();
  }

  _getPlotRelativeX(clientX) {
    const rect = this.canvas.getBoundingClientRect();
    const { padLeft, padRight } = this._getLayout();
    const plotW = Math.max(1, this.width - padLeft - padRight);
    return Math.max(0, Math.min(1, (clientX - rect.left - padLeft) / plotW));
  }

  _zoomToCount(nextCount, relX, currentCount, startOffset) {
    const total = this.allCandles.length;
    const count = Math.max(12, Math.min(total, nextCount));
    this.visibleCount = count >= total ? null : count;
    if (this.visibleCount === null) {
      this.panOffset = 0;
    } else {
      const maxOffset = Math.max(0, total - count);
      this.panOffset = Math.max(0, Math.min(
        maxOffset,
        Math.round(startOffset + (currentCount - count) * (1 - relX))
      ));
    }
    this.candles = this._getVisibleSlice();
    this._updateHoverIndex();
    this.render();
  }

  _startPinch() {
    const [first, second] = [...this.activePointers.values()];
    if (!first || !second) return;
    const distance = Math.hypot(second.x - first.x, second.y - first.y);
    if (!distance) return;
    const total = this.allCandles.length;
    this.pinchStart = {
      distance,
      count: this.visibleCount === null ? total : Math.min(total, this.visibleCount),
      offset: this.panOffset,
      relX: this._getPlotRelativeX((first.x + second.x) / 2),
    };
    this.isDragging = false;
  }

  _updatePinch() {
    if (!this.pinchStart) this._startPinch();
    if (!this.pinchStart) return;
    const [first, second] = [...this.activePointers.values()];
    if (!first || !second) return;
    const distance = Math.hypot(second.x - first.x, second.y - first.y);
    if (!distance) return;
    const total = this.allCandles.length;
    const nextCount = Math.max(12, Math.min(
      total,
      Math.round(this.pinchStart.count * this.pinchStart.distance / distance)
    ));
    this._zoomToCount(
      nextCount,
      this.pinchStart.relX,
      this.pinchStart.count,
      this.pinchStart.offset
    );
  }

  _bindEvents() {
    this._onResize = () => {
      this.resize();
      this.render();
    };
    window.addEventListener('resize', this._onResize);

    // Zoom in/out dengan mouse wheel
    this.canvas.addEventListener('wheel', (e) => {
      const total = this.allCandles.length;
      if (total <= 12) return;
      e.preventDefault();

      const curCount = this.visibleCount === null ? total : Math.min(total, this.visibleCount);
      const factor = e.deltaY < 0 ? 0.82 : 1.22;
      const nextCount = Math.max(12, Math.min(total, Math.round(curCount * factor)));
      this._zoomToCount(nextCount, this._getPlotRelativeX(e.clientX), curCount, this.panOffset);
    }, { passive: false });

    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.canvas.setPointerCapture(e.pointerId);
      if (this.activePointers.size >= 2) {
        this._startPinch();
        return;
      }
      this.isDragging = true;
      this.dragStartX = e.clientX;
      this.dragStartOffset = this.panOffset;
      this.canvas.style.cursor = 'grabbing';
    });

    this.canvas.addEventListener('pointerup', (e) => this._endPointer(e));
    this.canvas.addEventListener('pointercancel', (e) => this._endPointer(e));

    this.canvas.addEventListener('dblclick', () => {
      this.resetZoom();
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.mouseX = e.clientX - rect.left;
      this.mouseY = e.clientY - rect.top;

      if (this.activePointers.has(e.pointerId)) {
        this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      if (this.activePointers.size >= 2) {
        this._updatePinch();
      } else if (this.isDragging && this.visibleCount !== null) {
        const total = this.allCandles.length;
        const count = Math.max(12, Math.min(total, this.visibleCount));
        const { padLeft, padRight } = this._getLayout();
        const plotW = Math.max(1, this.width - padLeft - padRight);
        const dx = e.clientX - this.dragStartX;
        const candleShift = Math.round((dx / plotW) * count);
        const maxOffset = Math.max(0, total - count);
        this.panOffset = Math.max(0, Math.min(maxOffset, this.dragStartOffset + candleShift));
        this.candles = this._getVisibleSlice();
      }

      this._updateHoverIndex();
      this.render();
    });

    this.canvas.addEventListener('pointerleave', () => {
      if (this.activePointers.size) return;
      this.mouseX = null;
      this.mouseY = null;
      this.hoverIndex = -1;
      if (this.onHover) this.onHover(null);
      this.render();
    });

    this.canvas.style.cursor = 'crosshair';
  }

  _endPointer(e) {
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size >= 2) {
      this._startPinch();
    } else if (this.activePointers.size === 1) {
      const remaining = this.activePointers.values().next().value;
      this.pinchStart = null;
      this.isDragging = true;
      this.dragStartX = remaining.x;
      this.dragStartOffset = this.panOffset;
    } else {
      this.pinchStart = null;
      this.isDragging = false;
      this.canvas.style.cursor = 'crosshair';
    }
  }

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const width = parent.clientWidth || 600;
    const height = parent.clientHeight || 340;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.width = width;
    this.height = height;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  setData({ candles, mode, prevClose, ara, arb, isIndex, lineColor }) {
    this.allCandles = Array.isArray(candles) ? candles : [];
    this.candles = this._getVisibleSlice();
    if (mode) this.mode = mode;
    this.prevClose = prevClose ?? null;
    this.ara = ara ?? null;
    this.arb = arb ?? null;
    this.isIndex = Boolean(isIndex);
    if (lineColor) this.lineColor = lineColor;
    if (this.hoverIndex >= this.candles.length) {
      this.hoverIndex = -1;
    }
    this.render();
  }

  _getLayout() {
    return {
      padLeft: 14,
      padRight: 74,
      padTop: 22,
      padBottom: 32,
      volumeRatio: 0.22,
    };
  }

  _updateHoverIndex() {
    if (!this.candles.length || this.mouseX === null) {
      this.hoverIndex = -1;
      if (this.onHover) this.onHover(null);
      return;
    }
    const { padLeft, padRight } = this._getLayout();
    const plotW = this.width - padLeft - padRight;
    if (this.mouseX < padLeft || this.mouseX > padLeft + plotW) {
      this.hoverIndex = -1;
      if (this.onHover) this.onHover(null);
      return;
    }

    const n = this.candles.length;
    const step = plotW / Math.max(n, 1);
    const idx = Math.max(0, Math.min(n - 1, Math.floor((this.mouseX - padLeft) / step)));
    this.hoverIndex = idx;
    if (this.onHover) this.onHover(this.candles[idx]);
  }

  _formatPrice(val) {
    if (this.isIndex) {
      return val.toLocaleString('id-ID', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
    }
    return `Rp ${Math.round(val).toLocaleString('id-ID')}`;
  }

  render() {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    if (!w || !h) return;

    ctx.clearRect(0, 0, w, h);

    // Latar belakang
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, w, h);

    if (!this.candles.length) {
      ctx.fillStyle = '#64748b';
      ctx.font = '13px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Menunggu data perdagangan...', w / 2, h / 2);
      return;
    }

    const { padLeft, padRight, padTop, padBottom, volumeRatio } = this._getLayout();
    const plotW = w - padLeft - padRight;
    const totalPlotH = h - padTop - padBottom;
    const volH = Math.round(totalPlotH * volumeRatio);
    const priceH = totalPlotH - volH - 12;
    const priceTop = padTop;
    const volTop = priceTop + priceH + 12;

    // Hitung min/max harga
    let minP = Infinity;
    let maxP = -Infinity;
    let maxV = 0;

    for (const c of this.candles) {
      if (this.mode === 'line') {
        if (c.close < minP) minP = c.close;
        if (c.close > maxP) maxP = c.close;
      } else {
        if (c.low < minP) minP = c.low;
        if (c.high > maxP) maxP = c.high;
      }
      if (c.volume > maxV) maxV = c.volume;
    }

    if (this.prevClose !== null && Number.isFinite(this.prevClose)) {
      minP = Math.min(minP, this.prevClose);
      maxP = Math.max(maxP, this.prevClose);
    }

    if (maxP === minP) {
      const pad = Math.max(maxP * 0.01, this.isIndex ? 2 : 10);
      maxP += pad;
      minP -= pad;
    } else {
      const margin = (maxP - minP) * 0.12;
      maxP += margin;
      minP -= margin;
    }

    if (maxV <= 0) maxV = 1;

    const toY = (price) => priceTop + ((maxP - price) / (maxP - minP)) * priceH;
    const n = this.candles.length;
    const slotW = plotW / Math.max(n, 1);
    const toX = (i) => padLeft + i * slotW + slotW / 2;

    // Grid horizontal & label harga
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.10)';
    ctx.lineWidth = 1;
    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px Inter, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    const gridLines = 5;
    for (let i = 0; i <= gridLines; i++) {
      const ratio = i / gridLines;
      const val = maxP - ratio * (maxP - minP);
      const y = priceTop + ratio * priceH;

      ctx.beginPath();
      ctx.moveTo(padLeft, Math.round(y) + 0.5);
      ctx.lineTo(padLeft + plotW, Math.round(y) + 0.5);
      ctx.stroke();

      ctx.fillText(this._formatPrice(val), padLeft + plotW + 8, y);
    }

    // Garis prevClose (referensi penutupan sebelumnya)
    if (this.prevClose !== null && this.prevClose >= minP && this.prevClose <= maxP) {
      const py = toY(this.prevClose);
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, py);
      ctx.lineTo(padLeft + plotW, py);
      ctx.stroke();
      ctx.restore();
    }

    // Garis batas ARA / ARB jika masuk dalam rentang skala grafik (mode intraday saham)
    if (!this.isIndex && this.ara !== null && this.ara >= minP && this.ara <= maxP) {
      const ay = toY(this.ara);
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(34, 197, 94, 0.65)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, ay);
      ctx.lineTo(padLeft + plotW, ay);
      ctx.stroke();
      ctx.fillStyle = '#4ade80';
      ctx.font = 'bold 10px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('ARA', padLeft + 4, ay - 6);
      ctx.restore();
    }
    if (!this.isIndex && this.arb !== null && this.arb >= minP && this.arb <= maxP) {
      const by = toY(this.arb);
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.65)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, by);
      ctx.lineTo(padLeft + plotW, by);
      ctx.stroke();
      ctx.fillStyle = '#f87171';
      ctx.font = 'bold 10px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('ARB', padLeft + 4, by + 8);
      ctx.restore();
    }

    // Bar volume
    const volBarW = Math.max(1.2, Math.min(20, slotW * 0.66));
    for (let i = 0; i < n; i++) {
      const c = this.candles[i];
      const cx = toX(i);
      const barH = (c.volume / maxV) * volH;
      const up = c.close >= c.open;
      ctx.fillStyle = up ? 'rgba(34, 197, 94, 0.30)' : 'rgba(239, 68, 68, 0.30)';
      ctx.fillRect(cx - volBarW / 2, volTop + volH - barH, volBarW, barH);
    }

    // Gambar grafik utama sesuai mode
    if (this.mode === 'line') {
      const last = this.candles[n - 1];
      const ref = this.prevClose ?? this.candles[0].open;
      const color = last.close >= ref ? '#22c55e' : '#ef4444';
      const fillTop = last.close >= ref ? 'rgba(34, 197, 94, 0.24)' : 'rgba(239, 68, 68, 0.24)';

      // Area gradient
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = toX(i);
        const y = toY(this.candles[i].close);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.lineTo(toX(n - 1), priceTop + priceH);
      ctx.lineTo(toX(0), priceTop + priceH);
      ctx.closePath();

      const grad = ctx.createLinearGradient(0, priceTop, 0, priceTop + priceH);
      grad.addColorStop(0, fillTop);
      grad.addColorStop(1, 'rgba(11, 18, 32, 0)');
      ctx.fillStyle = grad;
      ctx.fill();

      // Garis harga
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const x = toX(i);
        const y = toY(this.candles[i].close);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.2;
      ctx.lineJoin = 'round';
      ctx.stroke();

      // Titik terakhir
      const lx = toX(n - 1);
      const ly = toY(last.close);
      ctx.beginPath();
      ctx.arc(lx, ly, 4, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#0b1220';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    } else {
      // Candlestick chart
      const bodyW = Math.max(1.5, Math.min(28, slotW * 0.68));
      const wickW = n > 100 ? 1 : 1.4;
      for (let i = 0; i < n; i++) {
        const c = this.candles[i];
        const x = toX(i);
        const isUp = c.close >= c.open;
        const color = isUp ? '#22c55e' : '#ef4444';

        const yHigh = toY(c.high);
        const yLow = toY(c.low);
        const yOpen = toY(c.open);
        const yClose = toY(c.close);

        // Sumbu (wick)
        ctx.strokeStyle = color;
        ctx.lineWidth = wickW;
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, yHigh);
        ctx.lineTo(Math.round(x) + 0.5, yLow);
        ctx.stroke();

        // Badan candle
        const bodyTop = Math.min(yOpen, yClose);
        const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
        ctx.fillStyle = color;
        ctx.fillRect(x - bodyW / 2, bodyTop, bodyW, bodyH);
      }
    }

    // Label harga terakhir (pill di sumbu kanan)
    const lastPrice = this.candles[n - 1].close;
    const refPrice = this.prevClose ?? this.candles[0].open;
    const lastY = toY(lastPrice);
    const pillColor = lastPrice >= refPrice ? '#16a34a' : '#dc2626';
    ctx.fillStyle = pillColor;
    ctx.fillRect(padLeft + plotW + 2, lastY - 10, padRight - 6, 20);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 10.5px Inter, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(this._formatPrice(lastPrice), padLeft + plotW + 6, lastY);

    // Label sumbu X (waktu/tanggal) tanpa saling menumpuk
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10.5px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const maxLabels = 6;
    const labelStep = Math.max(1, Math.ceil(n / maxLabels));
    let lastDrawnX = -Infinity;
    for (let i = 0; i < n; i += labelStep) {
      const lx = toX(i);
      if (lx - lastDrawnX >= 64) {
        ctx.fillText(this.candles[i].label || '', lx, volTop + volH + 8);
        lastDrawnX = lx;
      }
    }
    const endX = toX(n - 1);
    if (endX - lastDrawnX >= 64) {
      ctx.fillText(this.candles[n - 1].label || '', endX, volTop + volH + 8);
    }

    // Label Volume
    ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
    ctx.font = '10px Inter, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('VOL (LOT)', padLeft + 4, volTop + 2);

    // Crosshair saat hover
    if (this.hoverIndex >= 0 && this.hoverIndex < n) {
      const hx = toX(this.hoverIndex);
      const hc = this.candles[this.hoverIndex];
      const hy = toY(hc.close);

      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
      ctx.lineWidth = 1;

      ctx.beginPath();
      ctx.moveTo(hx, priceTop);
      ctx.lineTo(hx, volTop + volH);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(padLeft, hy);
      ctx.lineTo(padLeft + plotW, hy);
      ctx.stroke();
      ctx.restore();

      // Highlight titik close
      ctx.beginPath();
      ctx.arc(hx, hy, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
      ctx.strokeStyle = '#0ea5e9';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
}

window.IHSG = window.IHSG || {};
window.IHSG.StockChart = StockChart;
})();
