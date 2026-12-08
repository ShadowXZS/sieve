/**
 * Client-Side PII Scrubber Unit & Performance Tests
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { scrubPiiText, scrubKeywordList, isValidLuhn } from '../../src/crypto/pii_scrubber.ts';

describe('Client-Side PII Scrubber', () => {
  test('isValidLuhn -> validates genuine Visa/Mastercard numbers and rejects invalid sequences', () => {
    const cases: ReadonlyArray<[string, boolean]> = [
      ['4111 1111 1111 1111', true], ['4532-0150-0000-0007', true], ['4111 1111 1111 1112', false],
      ['5425 2334 3010 9903', true], ['5425 2334 3010 9904', false], ['5500 0000 0000 0004', true], ['12345', false],
    ];
    for (const [card, valid] of cases) {
      assert.strictEqual(isValidLuhn(card), valid, `Luhn check for "${card}" must return ${valid}`);
    }
  });

  const PII_REDACTION_CASES: ReadonlyArray<{ category: string; input: string; expected: string; hasPii: boolean; expectedCount?: number }> = [
    { category: 'emails', input: 'contact support@acme-corp.com or john.doe+promo@gmail.co.uk for order status', expected: 'contact [REDACTED_EMAIL] or [REDACTED_EMAIL] for order status', hasPii: true, expectedCount: 2 },
    { category: 'US toll-free phone', input: 'call customer service at +1 (800) 555-0199 today', expected: 'call customer service at [REDACTED_PHONE] today', hasPii: true },
    { category: 'dashed phone', input: 'helpline 555-123-4567 direct', expected: 'helpline [REDACTED_PHONE] direct', hasPii: true },
    { category: 'parenthesized phone', input: 'reach out to (555) 019-2834 now', expected: 'reach out to [REDACTED_PHONE] now', hasPii: true },
    { category: 'UK international phone', input: 'london office +44 20 7946 0919 support', expected: 'london office [REDACTED_PHONE] support', hasPii: true },
    { category: 'Luhn-valid card', input: 'pay with card 4111-1111-1111-1111 discount code', expected: 'pay with card [REDACTED_CARD] discount code', hasPii: true },
    { category: 'non-Luhn tracking number', input: 'order item 1111-2222-3333-4445 tracking', expected: 'order item 1111-2222-3333-4445 tracking', hasPii: false },
    { category: 'US SSN', input: 'verify id 123-45-6789 for tax form', expected: 'verify id [REDACTED_SSN] for tax form', hasPii: true },
    { category: 'IPv4 address', input: 'server connection issue 192.168.1.105 timeout error', expected: 'server connection issue [REDACTED_IP] timeout error', hasPii: true },
    { category: 'IPv6 address', input: 'gateway 2001:0db8:85a3:0000:0000:8a2e:0370:7334 unreachable', expected: 'gateway [REDACTED_IP] unreachable', hasPii: true },
    { category: 'password secret', input: 'login error password=SuperSecretKey123! token failed', expected: 'login error [REDACTED_SECRET] token failed', hasPii: true },
    { category: 'street address', input: 'deliver to 742 Evergreen Terrace Springfield order', expected: 'deliver to [REDACTED_ADDRESS] Springfield order', hasPii: true },
  ];

  for (const tc of PII_REDACTION_CASES) {
    test(`scrubPiiText on ${tc.category} -> produces hasPii=${tc.hasPii} and expected masked output`, () => {
      const res = scrubPiiText(tc.input);
      assert.strictEqual(res.hasPii, tc.hasPii, `hasPii mismatch for ${tc.category}`);
      if (tc.expectedCount !== undefined) assert.strictEqual(res.redactedCount, tc.expectedCount, `redactedCount mismatch for ${tc.category}`);
      if (tc.category === 'street address') {
        assert.ok(res.scrubbedText.includes('[REDACTED_ADDRESS]'), 'Street address must be replaced with [REDACTED_ADDRESS]');
      } else {
        assert.strictEqual(res.scrubbedText, tc.expected, `scrubbedText mismatch for ${tc.category}`);
      }
    });
  }

  test('scrubPiiText on benign commerce queries -> yields zero false positives', () => {
    const benign = [
      'buy iphone 15 pro 256gb titanium', 'nike air max 90 size 10.5 running shoes',
      'bmw 328i 2016 brake pads replacement', 'cheap flights from lax to jfk under $300',
      'dell xps 13 intel core i7 32gb ram 1tb ssd', 'python 3.11 tutorial for beginners', 'best 4k tv 65 inch oled review',
    ];
    for (const q of benign) {
      const res = scrubPiiText(q);
      assert.ok(!res.hasPii && res.scrubbedText === q, `Benign query "${q}" must not be flagged as PII`);
    }
  });

  test('scrubPiiText across redaction modes -> supports compact, generic, mask, and custom replacers', () => {
    const input = 'email test@example.com call 555-123-4567';
    assert.strictEqual(scrubPiiText(input, { mode: 'compact' }).scrubbedText, 'email [EMAIL] call [PHONE]', 'Compact mode mismatch');
    assert.strictEqual(scrubPiiText(input, { mode: 'generic' }).scrubbedText, 'email [REDACTED_PII] call [REDACTED_PII]', 'Generic mode mismatch');
    assert.ok(scrubPiiText(input, { mode: 'mask' }).scrubbedText.includes('***'), 'Mask mode must emit asterisks');
    assert.strictEqual(scrubPiiText(input, { customReplacer: (t) => `<censored-${t}>` }).scrubbedText, 'email <censored-email> call <censored-phone>', 'Custom replacer mismatch');
  });

  test('scrubKeywordList -> masks keyword/formattedRule fields and aggregates per-type PII counts', () => {
    const { scrubbed, stats } = scrubKeywordList([
      { id: '1', keyword: 'order confirmation john@test.com', formattedRule: '[order confirmation john@test.com]' },
      { id: '2', keyword: 'call 555-987-6543 support', formattedRule: '"call 555-987-6543 support"' },
      { id: '3', keyword: 'normal search term query', formattedRule: '[normal search term query]' },
      { id: '4', keyword: 'server ip 10.0.0.1 admin', formattedRule: '[server ip 10.0.0.1 admin]' },
    ]);

    assert.deepEqual(
      { len: scrubbed.length, total: stats.totalScrubbed, email: stats.emailCount, phone: stats.phoneCount, ip: stats.ipCount, tokens: stats.redactedTokens },
      { len: 4, total: 3, email: 1, phone: 1, ip: 1, tokens: 3 },
      'PII stats must tally email, phone, and IP counts accurately'
    );
    assert.strictEqual(scrubbed[0].formattedRule, '[order confirmation [REDACTED_EMAIL]]', 'formattedRule must preserve brackets around redacted email');
  });

  test('scrubKeywordList across 5,000 queries -> executes under 250ms budget', () => {
    const list = Array.from({ length: 5000 }, (_, i) => ({
      keyword: i % 10 === 0 ? `query with user${i}@domain.com` : `normal keyword search query ${i}`,
      formattedRule: `[rule ${i}]`,
    }));
    const t0 = performance.now();
    const { scrubbed, stats } = scrubKeywordList(list);
    const duration = performance.now() - t0;
    assert.strictEqual(scrubbed.length, 5000, 'All 5,000 items must be returned');
    assert.strictEqual(stats.emailCount, 500, 'Every 10th query must record 1 redacted email');
    assert.ok(duration < 250, `Scrubbing 5,000 items took ${duration.toFixed(2)}ms; expected < 250ms`);
  });
});
