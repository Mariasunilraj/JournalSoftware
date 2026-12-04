import {
  calculateIndianCharges,
  getEffectiveSttRate,
  getEffectiveFuturesSttRate,
  getEffectiveOptionsSttRate,
} from '../src/utils/chargesCalculator.js';

export {
  calculateIndianCharges,
  getEffectiveSttRate,
  getEffectiveFuturesSttRate,
  getEffectiveOptionsSttRate,
};

/**
 * Matches raw executed buy/sell fills into complete round-trip trades
 * and computes exact P&L and statutory charges with calculateIndianCharges().
 *
 * @param {Array} fills - Array of raw executed fill objects
 * @param {string} defaultDate - Fallback date in YYYY-MM-DD
 * @returns {Array} - Array of matched round-trip trades
 */
export function matchFillsToTrades(fills = [], defaultDate = new Date().toISOString().slice(0, 10)) {
  if (!Array.isArray(fills) || fills.length === 0) return [];

  const groups = {};

  fills.forEach((fill, idx) => {
    if (!fill) return;
    const rawSymbol = String(fill.symbol || fill.scrip || fill.tradingsymbol || '').trim();
    if (!rawSymbol) return;

    const symbol = rawSymbol.toUpperCase();
    const tradeDate = fill.tradeDate || fill.date || defaultDate;
    const key = `${tradeDate}_${symbol}`;

    if (!groups[key]) {
      groups[key] = {
        date: tradeDate,
        symbol,
        underlying: fill.underlying || inferUnderlying(symbol),
        segment: fill.segment || inferSegment(symbol),
        exchange: fill.exchange || (symbol.includes('SENSEX') || symbol.includes('BANKEX') ? 'BSE' : 'NSE'),
        optionType: fill.optionType || (symbol.includes('CE') ? 'CE' : symbol.includes('PE') ? 'PE' : null),
        strikePrice: Number(fill.strikePrice) || inferStrike(symbol),
        expiryDate: fill.expiryDate || tradeDate,
        buys: [],
        sells: [],
      };
    }

    const side = String(fill.side || fill.type || fill.buysell || '').toUpperCase();
    const qty = parseInt(fill.quantity || fill.qty || 0, 10);
    const price = parseFloat(fill.price || fill.rate || fill.avgPrice || 0);
    const time = fill.tradeTime || fill.time || (side === 'BUY' ? '09:30' : '10:15');

    if (qty > 0 && price > 0) {
      if (side === 'BUY' || side === 'B') {
        groups[key].buys.push({ price, qty, time, order: idx });
      } else if (side === 'SELL' || side === 'S') {
        groups[key].sells.push({ price, qty, time, order: idx });
      }
    }
  });

  const matchedTrades = [];
  let tradeIndex = 1;

  for (const key of Object.keys(groups)) {
    const group = groups[key];
    const totalBuyQty = group.buys.reduce((acc, b) => acc + b.qty, 0);
    const totalSellQty = group.sells.reduce((acc, s) => acc + s.qty, 0);

    const matchQty = Math.min(totalBuyQty, totalSellQty);
    if (matchQty > 0) {
      const buyValue = group.buys.reduce((acc, b) => acc + b.price * b.qty, 0);
      const sellValue = group.sells.reduce((acc, s) => acc + s.price * s.qty, 0);

      const avgBuyPrice = Number((buyValue / totalBuyQty).toFixed(2));
      const avgSellPrice = Number((sellValue / totalSellQty).toFixed(2));

      // Determine trade direction from first order
      const firstBuyOrder = group.buys[0]?.order ?? 999999;
      const firstSellOrder = group.sells[0]?.order ?? 999999;
      const isLong = firstBuyOrder <= firstSellOrder;
      const direction = isLong ? 'Long' : 'Short';

      const entryPrice = isLong ? avgBuyPrice : avgSellPrice;
      const exitPrice = isLong ? avgSellPrice : avgBuyPrice;
      const entryTime = isLong ? (group.buys[0]?.time || '09:30') : (group.sells[0]?.time || '09:30');
      const exitTime = isLong ? (group.sells[0]?.time || '10:15') : (group.buys[0]?.time || '10:15');

      const grossPnL = isLong
        ? Number(((exitPrice - entryPrice) * matchQty).toFixed(2))
        : Number(((entryPrice - exitPrice) * matchQty).toFixed(2));

      const breakdown = calculateIndianCharges({
        segment: group.segment,
        direction,
        entryPrice,
        exitPrice,
        quantity: matchQty,
        exchange: group.exchange,
        symbol: group.symbol,
        date: group.date,
      });

      const charges = breakdown.totalCharges;
      const netPnL = Number((grossPnL - charges).toFixed(2));

      matchedTrades.push({
        id: `TRD-AI-${Date.now().toString().slice(-6)}-${tradeIndex++}`,
        date: group.date,
        entryTime,
        exitTime,
        symbol: group.symbol,
        underlying: group.underlying,
        exchange: group.exchange,
        segment: group.segment,
        direction,
        optionType: group.optionType,
        optionAction: isLong ? 'Buy' : 'Sell',
        tradeType: group.optionType === 'CE' ? 'Call' : group.optionType === 'PE' ? 'Put' : 'Call',
        strikePrice: group.strikePrice,
        expiryDate: group.expiryDate,
        quantity: matchQty,
        entryPrice,
        exitPrice,
        grossPnL,
        charges,
        netPnL,
        marginUsed: Number((entryPrice * matchQty).toFixed(2)),
        strategy: group.segment === 'Options' ? 'Intraday Options' : group.segment === 'Futures' ? 'Futures Momentum' : 'Intraday Equity',
        status: 'Closed',
      });
    }
  }

  return matchedTrades;
}

/**
 * Standardizes pre-matched trade objects and computes accurate charges + P&L
 */
export function enrichMatchedTrades(rawTrades = [], defaultDate = new Date().toISOString().slice(0, 10)) {
  if (!Array.isArray(rawTrades) || rawTrades.length === 0) return [];

  return rawTrades.map((t, idx) => {
    const symbol = String(t.symbol || 'NIFTY OPTION').toUpperCase().trim();
    const underlying = t.underlying || inferUnderlying(symbol);
    const segment = t.segment || inferSegment(symbol);
    const exchange = t.exchange || (symbol.includes('SENSEX') || symbol.includes('BANKEX') ? 'BSE' : 'NSE');
    const direction = t.direction || (t.tradeType === 'Put' ? 'Long' : 'Long');
    const quantity = parseInt(t.quantity || t.qty || 0, 10);
    const entryPrice = parseFloat(t.entryPrice || t.buyPrice || 0);
    const exitPrice = parseFloat(t.exitPrice || t.sellPrice || 0);
    const tradeDate = t.date || defaultDate;

    const isLong = direction === 'Long';
    const grossPnL = isLong
      ? Number(((exitPrice - entryPrice) * quantity).toFixed(2))
      : Number(((entryPrice - exitPrice) * quantity).toFixed(2));

    const breakdown = calculateIndianCharges({
      segment,
      direction,
      entryPrice,
      exitPrice,
      quantity,
      exchange,
      symbol,
      date: tradeDate,
    });

    const charges = breakdown.totalCharges;
    const netPnL = Number((grossPnL - charges).toFixed(2));
    const optionType = t.optionType || (symbol.includes('CE') ? 'CE' : symbol.includes('PE') ? 'PE' : null);

    return {
      id: t.id || `TRD-AI-${Date.now().toString().slice(-6)}-${idx + 1}`,
      date: tradeDate,
      entryTime: t.entryTime || '09:30',
      exitTime: t.exitTime || '10:15',
      symbol,
      underlying,
      exchange,
      segment,
      direction,
      optionType,
      optionAction: isLong ? 'Buy' : 'Sell',
      tradeType: optionType === 'CE' ? 'Call' : optionType === 'PE' ? 'Put' : 'Call',
      strikePrice: Number(t.strikePrice) || inferStrike(symbol),
      expiryDate: t.expiryDate || tradeDate,
      quantity,
      entryPrice,
      exitPrice,
      grossPnL,
      charges,
      netPnL,
      marginUsed: Number((entryPrice * quantity).toFixed(2)),
      strategy: t.strategy || (segment === 'Options' ? 'Intraday Options' : 'Momentum'),
      status: 'Closed',
    };
  });
}

function inferUnderlying(symbol = '') {
  const s = symbol.toUpperCase();
  if (s.includes('BANKNIFTY')) return 'BANKNIFTY';
  if (s.includes('FINNIFTY')) return 'FINNIFTY';
  if (s.includes('MIDCPNIFTY')) return 'MIDCPNIFTY';
  if (s.includes('SENSEX')) return 'SENSEX';
  if (s.includes('BANKEX')) return 'BANKEX';
  if (s.includes('NIFTY')) return 'NIFTY';
  const firstWord = s.split(/\s+/)[0];
  return firstWord || 'NIFTY';
}

function inferSegment(symbol = '') {
  const s = symbol.toUpperCase();
  if (s.includes('CE') || s.includes('PE') || s.includes('CALL') || s.includes('PUT')) return 'Options';
  if (s.includes('FUT')) return 'Futures';
  return 'Equity';
}

function inferStrike(symbol = '') {
  const match = symbol.match(/\b(\d{4,5}(?:\.\d{1,2})?)\s*(?:CE|PE|CALL|PUT)\b/i);
  if (match) return parseFloat(match[1]);
  return 25000;
}
