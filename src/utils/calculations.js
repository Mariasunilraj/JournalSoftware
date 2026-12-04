/**
 * Trade Calculation & Formatting Helpers for Indian Markets
 */

export function calculateTradePnL(trade) {
  const entryPrice = parseFloat(trade.entryPrice) || 0;
  const rawExit = trade.exitPrice;
  const hasExitPrice =
    rawExit !== '' &&
    rawExit !== null &&
    rawExit !== undefined &&
    !Number.isNaN(parseFloat(rawExit));
  const exitPrice = hasExitPrice ? parseFloat(rawExit) : 0;
  const isClosed = trade.status !== 'Open';
  const isEquity =
    trade.segment === 'Equity Delivery' || trade.segment === 'Equity Intraday';

  const parsedLots = parseInt(trade.lots, 10);
  const parsedLotSize = parseInt(trade.lotSize, 10);
  const hasValidLots = Number.isFinite(parsedLots) && parsedLots > 0;
  const hasValidLotSize = Number.isFinite(parsedLotSize) && parsedLotSize > 0;
  const lotSizeMissing = !isEquity && !hasValidLotSize;

  // Total units: for derivatives lot size must be valid (> 0); for cash equity it can be direct quantity
  const quantity = isEquity
    ? (parseInt(trade.quantity, 10) || (hasValidLots && hasValidLotSize ? parsedLots * parsedLotSize : 0))
    : (hasValidLots && hasValidLotSize ? parsedLots * parsedLotSize : 0);

  const hasValidExit = isClosed && hasExitPrice && exitPrice >= 0;
  let grossPnL = 0;
  if (!lotSizeMissing && entryPrice > 0 && hasValidExit && quantity > 0) {
    if (trade.direction === 'Long') {
      grossPnL = (exitPrice - entryPrice) * quantity;
    } else {
      // Short trade
      grossPnL = (entryPrice - exitPrice) * quantity;
    }
  }

  const charges = parseFloat(trade.charges) || 0;
  const netPnL = (!lotSizeMissing && entryPrice > 0 && hasValidExit && quantity > 0)
    ? grossPnL - charges
    : (grossPnL !== 0 ? grossPnL - charges : 0);

  // Capital/Outlay basis for ROI
  const totalCost = entryPrice * quantity;
  const marginUsed = parseFloat(trade.marginUsed) || 0;
  
  let pnlPercent = 0;
  if (marginUsed > 0) {
    pnlPercent = (netPnL / marginUsed) * 100;
  } else if (totalCost > 0) {
    pnlPercent = (netPnL / totalCost) * 100;
  }

  // Planned Risk / Reward
  const stopLoss = parseFloat(trade.stopLoss) || 0;
  const target = parseFloat(trade.target) || 0;
  let plannedRisk = 0;
  let plannedReward = 0;
  let riskRewardRatio = 0;

  if (stopLoss > 0 && entryPrice > 0) {
    plannedRisk = Math.abs(entryPrice - stopLoss) * quantity;
  }
  if (target > 0 && entryPrice > 0) {
    plannedReward = Math.abs(target - entryPrice) * quantity;
  }
  if (plannedRisk > 0 && plannedReward > 0) {
    riskRewardRatio = Number((plannedReward / plannedRisk).toFixed(2));
  }

  return {
    quantity,
    grossPnL: Number(grossPnL.toFixed(2)),
    netPnL: Number(netPnL.toFixed(2)),
    pnlPercent: Number(pnlPercent.toFixed(2)),
    plannedRisk: Number(plannedRisk.toFixed(2)),
    plannedReward: Number(plannedReward.toFixed(2)),
    riskRewardRatio,
    returnOnMargin: marginUsed > 0 ? Number(((netPnL / marginUsed) * 100).toFixed(2)) : null,
    isValidLotSize: !lotSizeMissing,
    validationError: lotSizeMissing ? 'Lot size is missing or must be greater than 0.' : null,
  };
}

/**
 * Format Indian Rupee currency (e.g. ₹1,50,000.00 or -₹3,420.50)
 * Strictly guarantees clean ₹0.00 (never +₹0.00 or -₹0.00)
 */
export function formatINR(val, includeSymbol = true) {
  if (val === undefined || val === null || isNaN(val)) return includeSymbol ? '₹0.00' : '0.00';
  const num = Number(val);
  const fixed = Math.abs(num).toFixed(2);

  // Eliminate negative zero or sub-cent zero edge cases
  if (fixed === '0.00') {
    return includeSymbol ? '₹0.00' : '0.00';
  }

  const isNegative = num < 0;
  const parts = fixed.split('.');
  let lastThree = parts[0].substring(parts[0].length - 3);
  const otherNumbers = parts[0].substring(0, parts[0].length - 3);
  if (otherNumbers !== '') {
    lastThree = ',' + lastThree;
  }
  const formatted = otherNumbers.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + lastThree + '.' + parts[1];

  const prefix = includeSymbol ? (isNegative ? '-₹' : '₹') : (isNegative ? '-' : '');
  return `${prefix}${formatted}`;
}

/**
 * Standardize Indian Date Display (DD-MM-YYYY)
 * Accepts ISO string (YYYY-MM-DD or full timestamp) or date object and outputs DD-MM-YYYY
 */
export function formatIndianDate(dateInput) {
  if (!dateInput) return '-';
  try {
    const str = String(dateInput).trim();
    // If already in DD-MM-YYYY or DD/MM/YYYY
    if (/^\d{2}[-/]\d{2}[-/]\d{4}$/.test(str)) {
      return str.replace(/\//g, '-');
    }
    // If ISO YYYY-MM-DD
    if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
      const parts = str.slice(0, 10).split('-');
      return `${parts[2]}-${parts[1]}-${parts[0]}`;
    }
    const d = new Date(dateInput);
    if (isNaN(d.getTime())) return String(dateInput);
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${day}-${month}-${year}`;
  } catch (e) {
    return String(dateInput);
  }
}

/**
 * Parses user input date into ISO format (YYYY-MM-DD) for uniform internal storage
 */
export function parseToISODate(dateStr) {
  if (!dateStr) return new Date().toISOString().slice(0, 10);
  const str = String(dateStr).trim();
  // If DD-MM-YYYY or DD/MM/YYYY
  const ddmmyyyy = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (ddmmyyyy) {
    const day = ddmmyyyy[1].padStart(2, '0');
    const month = ddmmyyyy[2].padStart(2, '0');
    const year = ddmmyyyy[3];
    return `${year}-${month}-${day}`;
  }
  // If already YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return str;
  }
  return str.slice(0, 10);
}

export function formatPercent(val) {
  if (val === undefined || val === null || isNaN(val)) return '0.00%';
  const num = Number(val);
  const prefix = num > 0 ? '+' : '';
  return `${prefix}${num.toFixed(2)}%`;
}

/**
 * Compact currency for mobile screens & tight calendar cells (e.g. +₹1.4k, -₹2.3k, +₹1.2L)
 */
export function formatINRCompact(val) {
  if (val === undefined || val === null || isNaN(val)) return '₹0';
  const num = Number(val);
  if (num === 0) return '₹0';
  const isNegative = num < 0;
  const abs = Math.abs(num);

  let formatted = '';
  if (abs >= 10000000) {
    formatted = `${(abs / 10000000).toFixed(1)}Cr`;
  } else if (abs >= 100000) {
    formatted = `${(abs / 100000).toFixed(1)}L`;
  } else if (abs >= 1000) {
    formatted = `${(abs / 1000).toFixed(1)}k`;
  } else {
    formatted = abs.toFixed(0);
  }

  const prefix = isNegative ? '-₹' : '+₹';
  return `${prefix}${formatted}`;
}
