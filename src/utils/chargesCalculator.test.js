import { describe, it, expect } from 'vitest';
import {
  calculateIndianCharges,
  getEffectiveOptionsSttRate,
  getEffectiveFuturesSttRate,
} from './chargesCalculator.js';

describe('calculateIndianCharges - Real Contract Note Breakdowns', () => {
  it('1. NSE Options Buy (Long) post-April 2026 contract note', () => {
    const result = calculateIndianCharges({
      segment: 'Options',
      direction: 'Long',
      entryPrice: 100,
      exitPrice: 150,
      quantity: 650, // 10 NIFTY lots
      brokeragePerOrder: 20,
      exchange: 'NSE',
      symbol: 'NIFTY 25000 CE',
      date: '2026-04-15',
    });

    expect(result).toEqual({
      brokerage: 40,
      stt: 146.25,
      exchangeTurnover: 57.74,
      sebiCharges: 0.16,
      stampDuty: 1.95,
      gst: 17.62,
      totalCharges: 263.72,
      turnover: 162500,
      buyTurnover: 65000,
      sellTurnover: 97500,
    });
  });

  it('2. BSE Options Sell (Short) pre-April 2026 contract note (0.10% STT & BSE turnover)', () => {
    const result = calculateIndianCharges({
      segment: 'Options',
      direction: 'Short',
      entryPrice: 200,
      exitPrice: 120,
      quantity: 200, // 10 SENSEX lots
      brokeragePerOrder: 20,
      symbol: 'SENSEX 80000 PE',
      date: '2026-03-20',
    });

    expect(result).toEqual({
      brokerage: 40,
      stt: 40,
      exchangeTurnover: 32,
      sebiCharges: 0.06,
      stampDuty: 0.72,
      gst: 12.97,
      totalCharges: 125.75,
      turnover: 64000,
      buyTurnover: 24000,
      sellTurnover: 40000,
    });
  });

  it('3. NSE Futures (Long) post-April 2026 and pre-April 2026 historical STT', () => {
    const postApril = calculateIndianCharges({
      segment: 'Futures',
      direction: 'Long',
      entryPrice: 24000,
      exitPrice: 24100,
      quantity: 65,
      brokeragePerOrder: 20,
      exchange: 'NSE',
      symbol: 'NIFTY FUT',
      date: '2026-05-10',
    });

    expect(postApril).toEqual({
      brokerage: 40,
      stt: 783.25,
      exchangeTurnover: 54.09,
      sebiCharges: 3.13,
      stampDuty: 31.2,
      gst: 17.5,
      totalCharges: 929.17,
      turnover: 3126500,
      buyTurnover: 1560000,
      sellTurnover: 1566500,
    });

    const preApril = calculateIndianCharges({
      segment: 'Futures',
      direction: 'Long',
      entryPrice: 24000,
      exitPrice: 24100,
      quantity: 65,
      brokeragePerOrder: 20,
      exchange: 'NSE',
      symbol: 'NIFTY FUT',
      date: '2026-03-10',
    });

    expect(preApril.stt).toBe(313.3);
  });

  it('4. NSE Equity Intraday contract note (flat cap & percentage brokerage)', () => {
    const capped = calculateIndianCharges({
      segment: 'Equity Intraday',
      direction: 'Long',
      entryPrice: 2500,
      exitPrice: 2550,
      quantity: 100,
      brokeragePerOrder: 20,
      exchange: 'NSE',
      symbol: 'RELIANCE',
    });

    expect(capped).toEqual({
      brokerage: 40,
      stt: 63.75,
      exchangeTurnover: 15,
      sebiCharges: 0.51,
      stampDuty: 7.5,
      gst: 9.99,
      totalCharges: 136.75,
      turnover: 505000,
      buyTurnover: 250000,
      sellTurnover: 255000,
    });

    const percentage = calculateIndianCharges({
      segment: 'Equity Intraday',
      direction: 'Long',
      entryPrice: 100,
      exitPrice: 120,
      quantity: 100,
      brokeragePerOrder: 20,
      exchange: 'NSE',
      symbol: 'SBIN',
    });

    expect(percentage).toEqual({
      brokerage: 6.6,
      stt: 3,
      exchangeTurnover: 0.65,
      sebiCharges: 0.02,
      stampDuty: 0.3,
      gst: 1.31,
      totalCharges: 11.88,
      turnover: 22000,
      buyTurnover: 10000,
      sellTurnover: 12000,
    });
  });

  it('5. NSE Equity Delivery contract note (₹0 brokerage & 0.1% two-sided STT)', () => {
    const delivery = calculateIndianCharges({
      segment: 'Equity Delivery',
      direction: 'Long',
      entryPrice: 3800,
      exitPrice: 4000,
      quantity: 50,
      brokeragePerOrder: 20,
      exchange: 'NSE',
      symbol: 'TCS',
    });

    expect(delivery).toEqual({
      brokerage: 0,
      stt: 390,
      exchangeTurnover: 11.58,
      sebiCharges: 0.39,
      stampDuty: 28.5,
      gst: 2.16,
      totalCharges: 432.63,
      turnover: 390000,
      buyTurnover: 190000,
      sellTurnover: 200000,
    });
  });
});

describe('calculateIndianCharges - Edge Cases & Regressions', () => {
  it('preserves 0 brokerage without falling back to ₹20', () => {
    const directZero = calculateIndianCharges({
      segment: 'Options',
      direction: 'Long',
      entryPrice: 100,
      exitPrice: 120,
      quantity: 65,
      brokeragePerOrder: 0,
    });

    expect(directZero.brokerage).toBe(0);
    expect(directZero.totalCharges).toBe(17.91);

    const ratesZero = calculateIndianCharges({
      segment: 'Options',
      direction: 'Long',
      entryPrice: 100,
      exitPrice: 120,
      quantity: 65,
      rates: { brokeragePerOrder: 0 },
    });

    expect(ratesZero.brokerage).toBe(0);
    expect(ratesZero.totalCharges).toBe(17.91);
  });

  it('computes charges when exitPrice is 0 (expired worthless options)', () => {
    const longZeroExit = calculateIndianCharges({
      segment: 'Options',
      direction: 'Long',
      entryPrice: 100,
      exitPrice: 0,
      quantity: 65,
      date: '2026-04-15',
    });

    expect(longZeroExit.buyTurnover).toBe(6500);
    expect(longZeroExit.sellTurnover).toBe(0);
    expect(longZeroExit.stt).toBe(0);
    expect(longZeroExit.stampDuty).toBe(0.2);
    expect(longZeroExit.totalCharges).toBe(50.14);

    const shortZeroExit = calculateIndianCharges({
      segment: 'Options',
      direction: 'Short',
      entryPrice: 100,
      exitPrice: 0,
      quantity: 65,
      date: '2026-04-15',
    });

    expect(shortZeroExit.buyTurnover).toBe(0);
    expect(shortZeroExit.sellTurnover).toBe(6500);
    expect(shortZeroExit.stt).toBe(9.75);
    expect(shortZeroExit.stampDuty).toBe(0);
    expect(shortZeroExit.totalCharges).toBe(59.69);
  });

  it('returns zero charges when exitPrice is blank', () => {
    const blankExit = calculateIndianCharges({
      segment: 'Options',
      direction: 'Long',
      entryPrice: 100,
      exitPrice: '',
      quantity: 65,
    });

    expect(blankExit.totalCharges).toBe(0);
  });

  it('resolves date-aware STT rates and honors custom rates', () => {
    expect(getEffectiveOptionsSttRate('2026-03-31', 0.15)).toBe(0.1);
    expect(getEffectiveOptionsSttRate('2026-04-01', 0.15)).toBe(0.15);
    expect(getEffectiveOptionsSttRate('2026-03-31', 0.12)).toBe(0.12);

    expect(getEffectiveFuturesSttRate('2026-03-31', 0.05)).toBe(0.02);
    expect(getEffectiveFuturesSttRate('2026-04-01', 0.05)).toBe(0.05);
    expect(getEffectiveFuturesSttRate('2026-03-31', 0.04)).toBe(0.04);
  });

  it('throws an explicit error for unrecognised segments', () => {
    expect(() =>
      calculateIndianCharges({
        segment: 'Crypto',
        entryPrice: 100,
        exitPrice: 120,
        quantity: 10,
      })
    ).toThrow(/Unrecognised trading segment/);

    expect(() =>
      calculateIndianCharges({
        segment: 'Commodity',
        entryPrice: 100,
        exitPrice: 120,
        quantity: 10,
      })
    ).toThrow(/Unrecognised trading segment/);
  });
});
