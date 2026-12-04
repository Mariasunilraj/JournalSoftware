import { DEFAULT_EXCHANGE_RATES, HISTORICAL_STT_SCHEDULE } from './constants.js';

const SORTED_STT_SCHEDULE = [...HISTORICAL_STT_SCHEDULE].sort((a, b) =>
  b.effectiveDate.localeCompare(a.effectiveDate)
);

/**
 * Resolves date-effective statutory STT rate from HISTORICAL_STT_SCHEDULE.
 * Honors custom user-configured rates that differ from historical schedule presets.
 */
export function getEffectiveSttRate(rateKey, tradeDate, configuredRate = null) {
  const presetValues = SORTED_STT_SCHEDULE.map((entry) => entry[rateKey]).filter(
    (v) => typeof v === 'number'
  );

  if (
    configuredRate !== null &&
    configuredRate !== undefined &&
    configuredRate !== '' &&
    !presetValues.includes(Number(configuredRate))
  ) {
    return Number(configuredRate);
  }

  let effectiveIso = new Date().toISOString().slice(0, 10);
  if (tradeDate) {
    try {
      const d = new Date(tradeDate);
      if (!isNaN(d.getTime())) {
        effectiveIso = d.toISOString().slice(0, 10);
      }
    } catch (e) {}
  }

  const matchedEntry =
    SORTED_STT_SCHEDULE.find((entry) => entry.effectiveDate <= effectiveIso) ||
    SORTED_STT_SCHEDULE[SORTED_STT_SCHEDULE.length - 1];

  return matchedEntry[rateKey];
}

export function getEffectiveFuturesSttRate(tradeDate, configuredRate = null) {
  return getEffectiveSttRate('futuresSttSellRate', tradeDate, configuredRate);
}

export function getEffectiveOptionsSttRate(tradeDate, configuredRate = null) {
  return getEffectiveSttRate('optionsSttSellRate', tradeDate, configuredRate);
}

/**
 * Accurate Indian Brokerage and Statutory Charges Calculator
 * Supports configurable exchange-specific rates for NSE and BSE
 * Covers: NSE/BSE Options, Futures, Equity Intraday, and Equity Delivery
 */

export function calculateIndianCharges({
  segment = 'Options',
  direction = 'Long', // 'Long' (Option Buyer) or 'Short' (Option Seller)
  optionAction = 'Buy', // 'Buy' or 'Sell'
  entryPrice = 0,
  exitPrice = 0,
  quantity = 0,
  brokeragePerOrder = undefined,
  exchange = 'NSE',
  symbol = '',
  exchangeRates = null,
  rates: ratesAlias = null,
  date = null,
  tradeDate = null,
}) {
  const rates = exchangeRates || ratesAlias || DEFAULT_EXCHANGE_RATES;
  const rawBrokerage = brokeragePerOrder ?? rates?.brokeragePerOrder ?? 20;
  const parsedBrokerage = rawBrokerage === '' ? 20 : Number(rawBrokerage);
  const effectiveBrokerage = Number.isFinite(parsedBrokerage) ? Math.max(0, parsedBrokerage) : 20;

  // Detect exchange from symbol or underlying if not explicitly BSE
  let effectiveExchange = (exchange || 'NSE').toUpperCase();
  const symUpper = (symbol || '').toUpperCase();
  if (symUpper.includes('SENSEX') || symUpper.includes('BANKEX')) {
    effectiveExchange = 'BSE';
  }

  const defaultExchangeConfig = DEFAULT_EXCHANGE_RATES[effectiveExchange] || DEFAULT_EXCHANGE_RATES.NSE;
  const exchangeConfig = rates[effectiveExchange] || rates.NSE || defaultExchangeConfig;

  const isOption = segment === 'Options' || segment === 'Option';
  const isFutures = segment === 'Futures' || segment === 'Future';
  const isEquityDelivery = segment === 'Equity Delivery';
  const isEquityIntraday = segment === 'Equity Intraday' || segment === 'Equity';

  if (!isOption && !isFutures && !isEquityDelivery && !isEquityIntraday) {
    throw new Error(
      `Unrecognised trading segment: "${segment}". Supported segments are Options, Futures, Equity Intraday, and Equity Delivery.`
    );
  }

  const hasEntry =
    entryPrice !== '' &&
    entryPrice !== null &&
    entryPrice !== undefined &&
    !Number.isNaN(Number(entryPrice));
  const hasExit =
    exitPrice !== '' &&
    exitPrice !== null &&
    exitPrice !== undefined &&
    !Number.isNaN(Number(exitPrice));
  const buyPrice = direction === 'Long' ? Number(entryPrice) : Number(exitPrice);
  const sellPrice = direction === 'Long' ? Number(exitPrice) : Number(entryPrice);
  const qty = Number(quantity);

  if (!hasEntry || !hasExit || qty <= 0 || buyPrice < 0 || sellPrice < 0 || (buyPrice === 0 && sellPrice === 0)) {
    return {
      brokerage: 0,
      stt: 0,
      exchangeTurnover: 0,
      sebiCharges: 0,
      stampDuty: 0,
      gst: 0,
      totalCharges: 0,
      turnover: 0,
      buyTurnover: 0,
      sellTurnover: 0,
    };
  }

  // Premium Turnover: Traded option premium × quantity
  const buyTurnover = buyPrice * qty;
  const sellTurnover = sellPrice * qty;
  const totalTurnover = buyTurnover + sellTurnover;

  let brokerage = 0;
  let stt = 0;
  let exchangeTurnover = 0;
  let stampDuty = 0;

  if (isOption) {
    // 1. Brokerage: ₹20 per executed order (round-trip = ₹40 flat for discount brokers)
    brokerage = effectiveBrokerage * 2;

    // 2. Date-aware STT on option premium sell turnover via HISTORICAL_STT_SCHEDULE
    const sttRate =
      getEffectiveOptionsSttRate(tradeDate || date, exchangeConfig.optionsSttSellRate) / 100;
    stt = sellTurnover * sttRate;

    // 3. Stamp Duty: on buy side only
    const stampRate =
      (exchangeConfig.optionsStampDutyBuyRate ?? defaultExchangeConfig.optionsStampDutyBuyRate) / 100;
    stampDuty = buyTurnover * stampRate;

    // 4. Exchange Transaction Charge
    const txnRate =
      (exchangeConfig.optionsTxnRate ?? defaultExchangeConfig.optionsTxnRate) / 100;
    exchangeTurnover = totalTurnover * txnRate;
  } else if (isFutures) {
    // Futures: ₹20 flat per order = ₹40
    brokerage = effectiveBrokerage * 2;
    const sttRate =
      getEffectiveFuturesSttRate(tradeDate || date, exchangeConfig.futuresSttSellRate) / 100;
    stt = sellTurnover * sttRate;
    const stampRate =
      (exchangeConfig.futuresStampDutyBuyRate ?? defaultExchangeConfig.futuresStampDutyBuyRate) / 100;
    stampDuty = buyTurnover * stampRate;
    const txnRate =
      (exchangeConfig.futuresTxnRate ?? defaultExchangeConfig.futuresTxnRate) / 100;
    exchangeTurnover = totalTurnover * txnRate;
  } else if (isEquityDelivery) {
    // Delivery: configured brokerage (default ₹0 on discount brokers)
    const deliveryBrokerageRate =
      (exchangeConfig.equityDeliveryBrokerageRate ?? defaultExchangeConfig.equityDeliveryBrokerageRate) / 100;
    brokerage = deliveryBrokerageRate > 0 ? totalTurnover * deliveryBrokerageRate : 0;
    const sttRate =
      (exchangeConfig.equityDeliverySttRate ?? defaultExchangeConfig.equityDeliverySttRate) / 100;
    stt = totalTurnover * sttRate;
    const stampRate =
      (exchangeConfig.equityDeliveryStampDutyBuyRate ?? defaultExchangeConfig.equityDeliveryStampDutyBuyRate) / 100;
    stampDuty = buyTurnover * stampRate;
    const txnRate =
      (exchangeConfig.equityTxnRate ?? defaultExchangeConfig.equityTxnRate) / 100;
    exchangeTurnover = totalTurnover * txnRate;
  } else if (isEquityIntraday) {
    // Equity Intraday: configured flat cap or % per executed order
    const brokeragePct =
      (exchangeConfig.equityIntradayBrokerageRate ?? defaultExchangeConfig.equityIntradayBrokerageRate) / 100;
    const buyBrokerage = Math.min(effectiveBrokerage, buyTurnover * brokeragePct);
    const sellBrokerage = Math.min(effectiveBrokerage, sellTurnover * brokeragePct);
    brokerage = buyBrokerage + sellBrokerage;
    const sttRate =
      (exchangeConfig.equityIntradaySttSellRate ?? defaultExchangeConfig.equityIntradaySttSellRate) / 100;
    stt = sellTurnover * sttRate;
    const stampRate =
      (exchangeConfig.equityIntradayStampDutyBuyRate ?? defaultExchangeConfig.equityIntradayStampDutyBuyRate) / 100;
    stampDuty = buyTurnover * stampRate;
    const txnRate =
      (exchangeConfig.equityTxnRate ?? defaultExchangeConfig.equityTxnRate) / 100;
    exchangeTurnover = totalTurnover * txnRate;
  } else {
    throw new Error(
      `Unrecognised trading segment: "${segment}". Supported segments are Options, Futures, Equity Intraday, and Equity Delivery.`
    );
  }

  // 5. SEBI turnover fee: ₹10 per crore (0.0001%) on total turnover
  const sebiRate = rates.sebiTurnoverRate ?? 0.000001;
  const sebiCharges = totalTurnover * sebiRate;

  // 6. GST: 18% on (Brokerage + Exchange Transaction Charges + SEBI Fee).
  const gstPercent = (rates.gstRate ?? 18) / 100;
  const gst = (brokerage + exchangeTurnover + sebiCharges) * gstPercent;

  // Exact 2-decimal rounded breakdown components as per official worked examples
  const roundedBrokerage = Number(brokerage.toFixed(2));
  const roundedStt = Number(stt.toFixed(2));
  const roundedExchange = Number(exchangeTurnover.toFixed(2));
  const roundedSebi = Number(sebiCharges.toFixed(2));
  const roundedStamp = Number(stampDuty.toFixed(2));
  const roundedGst = Number(gst.toFixed(2));

  // Sum of charges
  const totalCharges = Number(
    (
      roundedBrokerage +
      roundedStt +
      roundedExchange +
      roundedSebi +
      roundedStamp +
      roundedGst
    ).toFixed(2)
  );

  return {
    brokerage: roundedBrokerage,
    stt: roundedStt,
    exchangeTurnover: roundedExchange,
    sebiCharges: roundedSebi,
    stampDuty: roundedStamp,
    gst: roundedGst,
    totalCharges,
    turnover: Number(totalTurnover.toFixed(2)),
    buyTurnover: Number(buyTurnover.toFixed(2)),
    sellTurnover: Number(sellTurnover.toFixed(2)),
  };
}
