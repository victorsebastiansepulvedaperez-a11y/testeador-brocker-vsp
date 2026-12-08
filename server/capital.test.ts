import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearCapitalRateLimitCooldownForTest,
  computeCapitalOrderQuantity,
  createCapitalSession,
  formatCapitalErrorMessage,
  getCapitalBaseUrl,
  isCapitalInRateLimitCooldown,
  mapSymbolToCapitalEpic,
  mapTimeframeToCapitalResolution,
  normalizeCapitalOrderLevels,
  parseCapitalAccounts,
  parseCapitalMarketsQuotes,
  parseCapitalPositions,
  parseCapitalPrices,
  parseCapitalSingleMarketQuote,
} from './capital';
import { evaluateTradingSchedule, sanitizeTradingRules } from '../src/lib/riskEngine';

test('getCapitalBaseUrl routes Paper to demo-api-capital and Live to api-capital', () => {
  assert.equal(getCapitalBaseUrl('Paper'), 'https://demo-api-capital.backend-capital.com');
  assert.equal(getCapitalBaseUrl('Live'), 'https://api-capital.backend-capital.com');
});

test('mapSymbolToCapitalEpic maps multi-asset symbols cleanly', () => {
  assert.equal(mapSymbolToCapitalEpic('NVDA'), 'NVDA');
  assert.equal(mapSymbolToCapitalEpic('EUR/USD'), 'EURUSD');
  assert.equal(mapSymbolToCapitalEpic('GBP/USD'), 'GBPUSD');
  assert.equal(mapSymbolToCapitalEpic('USD/JPY'), 'USDJPY');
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

test('VaultStore auto-provisions Capital.com connector from env vars and masks public output', async () => {
  const prevKey = process.env.CAPITAL_API_KEY;
  const prevId = process.env.CAPITAL_IDENTIFIER;
  const prevPass = process.env.CAPITAL_API_PASSWORD;
  const prevMode = process.env.CAPITAL_MODE;

  process.env.CAPITAL_API_KEY = 'CAP_TEST_API_KEY_12345';
  process.env.CAPITAL_IDENTIFIER = 'trader@example.com';
  process.env.CAPITAL_API_PASSWORD = 'SecretApiPassword99';
  process.env.CAPITAL_MODE = 'Paper';

  try {
    const { VaultStore } = await import('./store');
    const store = new VaultStore();
    const demo = store.ensureDemoUser();
    const pub = store.toPublicWorkspace(demo);
    const cap = pub.exchanges.find((ex) => ex.id === 'EX-ENV-CAPITAL');
    assert.ok(cap);
    assert.equal(cap?.provider, 'Capital.com');
    assert.equal(cap?.mode, 'Paper');
    assert.ok(!JSON.stringify(pub).includes('CAP_TEST_API_KEY_12345'));
    assert.ok(!JSON.stringify(pub).includes('SecretApiPassword99'));

    const decrypted = store.getDecryptedExchangeCredentials(demo.userId, 'EX-ENV-CAPITAL');
    assert.equal(decrypted?.apiKey, 'CAP_TEST_API_KEY_12345');
    assert.equal(decrypted?.identifier, 'trader@example.com');
    assert.equal(decrypted?.apiSecret, 'SecretApiPassword99');
  } finally {
    if (prevKey === undefined) delete process.env.CAPITAL_API_KEY;
    else process.env.CAPITAL_API_KEY = prevKey;
    if (prevId === undefined) delete process.env.CAPITAL_IDENTIFIER;
    else process.env.CAPITAL_IDENTIFIER = prevId;
    if (prevPass === undefined) delete process.env.CAPITAL_API_PASSWORD;
    else process.env.CAPITAL_API_PASSWORD = prevPass;
    if (prevMode === undefined) delete process.env.CAPITAL_MODE;
    else process.env.CAPITAL_MODE = prevMode;
    const { VaultStore } = await import('./store');
    new VaultStore().ensureDemoUser();
  }
});

test('parseCapitalSingleMarketQuote parses /api/v1/markets/{epic} snapshot response for BTCUSD', () => {
  const quote = parseCapitalSingleMarketQuote('BTCUSD', {
    instrument: { epic: 'BTCUSD', name: 'Bitcoin/USD' },
    snapshot: {
      bid: 88100.5,
      offer: 88150.5,
      high: 89200,
      low: 87100,
      percentageChange: 1.28,
      marketStatus: 'TRADEABLE',
    },
  });
  assert.ok(quote);
  assert.equal(quote?.symbol, 'BTC-USD');
  assert.equal(quote?.bid, 88100.5);
  assert.equal(quote?.offer, 88150.5);
  assert.equal(quote?.mid, 88125.5);
  assert.equal(quote?.changePct, 1.28);
});

test('evaluateTradingSchedule allows trades at any hour when scheduleEnabled is false', () => {
  const disabled = sanitizeTradingRules({ scheduleEnabled: false });
  const nightTimestamp = Date.UTC(2026, 11, 5, 2, 30, 0);
  const res = evaluateTradingSchedule(disabled, nightTimestamp);
  assert.equal(res.canOpenNewTrades, true);
  assert.equal(res.scheduleEnabled, false);
});

test('computeCapitalOrderQuantity respects FX min deal size (100 units) and fractional crypto/stocks', () => {
  assert.equal(computeCapitalOrderQuantity('USD/JPY', 150, 100), 100);
  assert.equal(computeCapitalOrderQuantity('EUR/USD', 1.08, 250), 231);
  assert.ok(computeCapitalOrderQuantity('BTC-USD', 90000, 100) >= 0.001);
  assert.ok(computeCapitalOrderQuantity('NVDA', 140, 280) >= 1.5);
});

test('sanitizeTradingRules supports 50..99 min confidence, opposite-signal closing, and signal source', () => {
  const custom = sanitizeTradingRules({
    autoTradeMinConfidence: 60,
    autoTradeCloseOnOppositeSignal: true,
    autoTradeSignalSource: 'AI_NEWS',
  });
  assert.equal(custom.autoTradeMinConfidence, 60);
  assert.equal(custom.autoTradeCloseOnOppositeSignal, true);
  assert.equal(custom.autoTradeSignalSource, 'AI_NEWS');
});

test('createCapitalSession enforces cooldown after error.too-many.requests without hammering endpoint', async () => {
  const creds = {
    apiKey: 'TEST_RATE_LIMIT_KEY',
    identifier: 'ratelimit@example.com',
    apiPassword: 'secret',
    mode: 'Paper' as const,
  };
  clearCapitalRateLimitCooldownForTest(creds);

  let fetchCalls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ errorCode: 'error.too-many.requests' }), {
      status: 429,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await assert.rejects(() => createCapitalSession(creds), /límite temporal/i);
    assert.equal(fetchCalls, 1);
    assert.equal(isCapitalInRateLimitCooldown(creds), true);

    // Second call during cooldown throws immediately without hitting fetch again
    await assert.rejects(() => createCapitalSession(creds), /esperando/i);
    assert.equal(fetchCalls, 1);
  } finally {
    globalThis.fetch = origFetch;
    clearCapitalRateLimitCooldownForTest(creds);
  }
});
