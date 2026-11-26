import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  getBinanceBaseUrl,
  mapSymbolToBinance,
  mapTimeframeToBinance,
  parseBinanceBalances,
  parseBinanceKlines,
  signBinanceQuery,
} from './binance';

test('getBinanceBaseUrl routes Paper to testnet.binance.vision and Live to api.binance.com', () => {
  assert.equal(getBinanceBaseUrl('Paper'), 'https://testnet.binance.vision');
  assert.equal(getBinanceBaseUrl('Live'), 'https://api.binance.com');
});

test('mapSymbolToBinance and mapTimeframeToBinance map supported crypto pairs cleanly', () => {
  assert.equal(mapSymbolToBinance('BTC-USD'), 'BTCUSDT');
  assert.equal(mapSymbolToBinance('ETH-USD'), 'ETHUSDT');
  assert.equal(mapSymbolToBinance('SOL-USD'), 'SOLUSDT');
  assert.equal(mapSymbolToBinance('BNB-USD'), 'BNBUSDT');
  assert.equal(mapSymbolToBinance('NVDA'), null);
  assert.equal(mapTimeframeToBinance('1H'), '1h');
  assert.equal(mapTimeframeToBinance('1D'), '1d');
});

test('signBinanceQuery produces standard HMAC-SHA256 hex signature', () => {
  const secret = 'NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j';
  const signed = signBinanceQuery(
    { symbol: 'LTCBTC', side: 'BUY', type: 'LIMIT', timestamp: 1499827319559 },
    secret,
  );
  const [query, sigPart] = signed.split('&signature=');
  const expected = crypto.createHmac('sha256', secret).update(query).digest('hex');
  assert.equal(sigPart, expected);
});

test('parseBinanceKlines converts Binance array rows to Candle objects', () => {
  const raw = [
    [1700000000000, '94000.00', '94500.00', '93800.00', '94250.50', '123.45'],
  ];
  const candles = parseBinanceKlines(raw);
  assert.equal(candles.length, 1);
  assert.equal(candles[0].close, 94250.5);
  assert.equal(candles[0].volume, 123.45);
});

test('parseBinanceBalances prioritizes active holdings and major quote assets', () => {
  const balances = parseBinanceBalances({
    balances: [
      { asset: 'XYZ', free: '0.00000000', locked: '0.00000000' },
      { asset: 'BTC', free: '1.25000000', locked: '0.00000000' },
      { asset: 'USDT', free: '10000.00', locked: '500.00' },
    ],
  });
  assert.equal(balances.length, 2);
  assert.equal(balances[0].asset, 'BTC');
  assert.equal(balances[1].asset, 'USDT');
  assert.equal(balances[1].locked, 500);
});
