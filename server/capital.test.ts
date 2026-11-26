import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatCapitalErrorMessage,
  getCapitalBaseUrl,
  mapSymbolToCapitalEpic,
  mapTimeframeToCapitalResolution,
  normalizeCapitalOrderLevels,
  parseCapitalAccounts,
  parseCapitalMarketsQuotes,
  parseCapitalPositions,
  parseCapitalPrices,
} from './capital';

test('getCapitalBaseUrl routes Paper to demo-api-capital and Live to api-capital', () => {
  assert.equal(getCapitalBaseUrl('Paper'), 'https://demo-api-capital.backend-capital.com');
  assert.equal(getCapitalBaseUrl('Live'), 'https://api-capital.backend-capital.com');
});

test('mapSymbolToCapitalEpic maps multi-asset symbols cleanly', () => {
  assert.equal(mapSymbolToCapitalEpic('NVDA'), 'NVDA');
  assert.equal(mapSymbolToCapitalEpic('EUR/USD'), 'EURUSD');
  assert.equal(mapSymbolToCapitalEpic('XAU/USD'), 'GOLD');
  assert.equal(mapSymbolToCapitalEpic('BTC-USD'), 'BTCUSD');
  assert.equal(mapTimeframeToCapitalResolution('1H'), 'HOUR');
});

test('parseCapitalPrices computes mid OHLC candles cleanly', () => {
  const candles = parseCapitalPrices({
    prices: [
      {
        snapshotTimeUTC: '2026-11-25T10:00:00',
        openPrice: { bid: 100, ask: 102 },
        highPrice: { bid: 104, ask: 106 },
        lowPrice: { bid: 98, ask: 100 },
        closePrice: { bid: 101, ask: 103 },
        lastTradedVolume: 420,
      },
    ],
  });
  assert.equal(candles.length, 1);
  assert.equal(candles[0].open, 101);
  assert.equal(candles[0].high, 105);
  assert.equal(candles[0].low, 99);
  assert.equal(candles[0].close, 102);
  assert.equal(candles[0].volume, 420);
});

test('parseCapitalAccounts and parseCapitalPositions extract balances and open trades', () => {
  const accounts = parseCapitalAccounts({
    accounts: [
      {
        accountId: 'acc-1',
        accountName: 'Demo USD',
        accountType: 'CFD',
        preferred: true,
        currency: 'USD',
        balance: { balance: 10000, deposit: 10000, profitLoss: 125.5, available: 9500 },
      },
    ],
  });
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0].available, 9500);
  assert.equal(accounts[0].profitLoss, 125.5);

  const positions = parseCapitalPositions({
    positions: [
      {
        position: {
          dealId: 'deal-99',
          size: 1.5,
          direction: 'BUY',
          level: 2680,
          upl: 32.4,
          currency: 'USD',
        },
        market: {
          epic: 'GOLD',
          instrumentName: 'Gold',
          bid: 2701.5,
          offer: 2702.0,
        },
      },
    ],
  });
  assert.equal(positions.length, 1);
  assert.equal(positions[0].dealId, 'deal-99');
  assert.equal(positions[0].epic, 'GOLD');
});

test('formatCapitalErrorMessage translates takeprofit/stoploss and market closed errors to Spanish', () => {
  const tpErr = formatCapitalErrorMessage('error.invalid.takeprofit.minvalue: 1698.63', {
    epic: 'ETHUSD',
    side: 'BUY',
  });
  assert.ok(tpErr.includes('1698.63'));
  assert.ok(tpErr.includes('Take-Profit'));

  const closedErr = formatCapitalErrorMessage('error.market.closed', { epic: 'NVDA' });
  assert.ok(closedErr.toLowerCase().includes('cerrado'));
});

test('parseCapitalMarketsQuotes maps epics to app symbols and computes mid prices', () => {
  const quotes = parseCapitalMarketsQuotes({
    markets: [
      { epic: 'ETHUSD', bid: 1695.2, offer: 1697.8, high: 1740, low: 1650, percentageChange: 1.45 },
      { epic: 'GOLD', bid: 2700, offer: 2702 },
      { epic: 'UNKNOWN', bid: 10, offer: 11 },
    ],
  });
  assert.equal(quotes.length, 2);
  assert.equal(quotes[0].symbol, 'ETH-USD');
  assert.equal(quotes[0].mid, 1696.5);
  assert.equal(quotes[1].symbol, 'XAU/USD');
});

test('normalizeCapitalOrderLevels prevents stale SL/TP from another asset and keeps valid levels', () => {
  const staleBuy = normalizeCapitalOrderLevels({
    side: 'BUY',
    referencePrice: 1696.5,
    minStopDistance: 2.1,
    stopLoss: 165.4,
    takeProfit: 182.24,
    decimals: 2,
  });
  assert.ok((staleBuy.stopLevel ?? 0) < 1696.5 && (staleBuy.stopLevel ?? 0) > 1500);
  assert.ok((staleBuy.profitLevel ?? 0) > 1698.6);

  const validBuy = normalizeCapitalOrderLevels({
    side: 'BUY',
    referencePrice: 1696.5,
    minStopDistance: 2.1,
    stopLoss: 1640,
    takeProfit: 1810,
    decimals: 2,
  });
  assert.equal(validBuy.stopLevel, 1640);
  assert.equal(validBuy.profitLevel, 1810);

  const invertedSell = normalizeCapitalOrderLevels({
    side: 'SELL',
    referencePrice: 1696.5,
    minStopDistance: 2.1,
    stopLoss: 1620,
    takeProfit: 1780,
    decimals: 2,
  });
  assert.ok((invertedSell.stopLevel ?? 0) > 1698.6);
  assert.ok((invertedSell.profitLevel ?? 0) < 1694.4 && (invertedSell.profitLevel ?? 0) > 0);
});
