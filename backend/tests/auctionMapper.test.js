import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  categorize, cleanText, plainText, canonicalCity, normalizePossession, istToIso, deriveStatus,
  nowIST, displayTitle, cleanArea, toCard, toDetail, mediaUrl, toDocument, categorySql, CATEGORY_RULES,
} from '../src/utils/auctionMapper.js';

test('categorize: real property_type values from the report', () => {
  const cases = {
    'Flat': 'apartments', 'Flat and Floor': 'apartments', 'House and Residential Plot': 'houses',
    'Land and Building': 'houses', 'Residential Plot': 'land', 'Agricultural Land': 'agricultural',
    'Commercial Building': 'commercial', 'Shop': 'commercial', 'Godown': 'industrial',
    'Plant and Machinery': 'machinery', 'MACHINERIES': 'machinery', 'Machineri': 'machinery', 'Car': 'vehicles', 'Jewellery': 'gold', 'Scrap': 'other', 'Hosue': 'other',
    '🏠 Independent House': 'houses', 'Carpet area flat': 'apartments', 'Vacant Site': 'land',
  };
  for (const [input, slug] of Object.entries(cases)) assert.equal(categorize(input).slug, slug, input);
  assert.equal(categorize(null).slug, 'other');
});

test('categorySql produces one REGEXP per rule, parameterised', () => {
  const { sql, params } = categorySql();
  assert.equal((sql.match(/REGEXP \?/g) ?? []).length, CATEGORY_RULES.length);
  assert.equal(params.length, CATEGORY_RULES.length * 2);
  assert.ok(params[0].startsWith('(?i)'));
});

test('text cleanup', () => {
  assert.equal(cleanText('  📐 1200   Sqft '), '1200 Sqft');
  assert.equal(cleanText('   '), null);
  assert.equal(plainText('<p>Hello <b>world</b></p><script>x</script>&amp; more<br>next'), 'Hello world\nx & more\nnext');
  assert.equal(cleanArea('📐 Sqft'), null);
  assert.equal(cleanArea('1200 Sqft'), '1200 Sqft');
});

test('cities: spelling variants are grouped', () => {
  assert.equal(canonicalCity('Kancheepuram'), 'Kanchipuram');
  assert.equal(canonicalCity('kanchipuram '), 'Kanchipuram');
  assert.equal(canonicalCity('Thiruvallur'), 'Tiruvallur');
  assert.equal(canonicalCity('Chennai '), 'Chennai');
  assert.equal(canonicalCity('CHENNAI'), 'Chennai');
  assert.equal(canonicalCity(''), null);
});

test('possession normalisation', () => {
  assert.equal(normalizePossession('🔑 PHYSICAL'), 'physical');
  assert.equal(normalizePossession('Physicla'), 'physical');
  assert.equal(normalizePossession('Symbolic'), 'symbolic');
  assert.equal(normalizePossession('—'), null);
});

test('IST dates', () => {
  assert.deepEqual(istToIso('2026-12-29 11:00:00.000000'), { iso: '2026-12-29T11:00:00+05:30', timeKnown: true });
  assert.deepEqual(istToIso('2026-12-29 00:00:00'), { iso: '2026-12-29T00:00:00+05:30', timeKnown: false });
  assert.deepEqual(istToIso(null), { iso: null, timeKnown: false });
  // 2026-12-24 08:00 UTC = 13:30 IST
  assert.equal(nowIST(new Date('2026-12-24T08:00:00Z')), '2026-12-24 13:30:00');
});

test('status rule', () => {
  const now = '2026-12-24 13:30:00';
  assert.equal(deriveStatus(null, null, now), 'tbc');
  assert.equal(deriveStatus('2026-12-25 11:00:00', null, now), 'upcoming');
  assert.equal(deriveStatus('2026-12-24 11:00:00', '2026-12-24 15:00:00', now), 'live');
  assert.equal(deriveStatus('2026-12-24 00:00:00', null, now), 'live'); // no end date: live on its day
  assert.equal(deriveStatus('2026-12-23 11:00:00', null, now), 'closed');
  assert.equal(deriveStatus('2026-12-20 11:00:00', '2026-12-19 11:00:00', now), 'closed'); // bad end date
});

test('title fallback when empty', () => {
  assert.equal(displayTitle({ title: '  ', property_type: 'Flat', locality: 'Anna Nagar', city_name: 'chennai ' }), 'Flat in Anna Nagar, Chennai');
  assert.equal(displayTitle({ title: '', property_type: null, locality: null, city_name: null }), 'Bank auction property');
  assert.equal(displayTitle({ title: 'Nice house' }), 'Nice house');
});

test('media: relative paths are hidden until MEDIA_BASE_URL is set; broken files skipped', () => {
  assert.equal(mediaUrl('/uploads/a b.png'), null); // no base configured in tests
  assert.equal(mediaUrl('https://cdn.example.com/x y.jpg'), 'https://cdn.example.com/x%20y.jpg');
  assert.equal(toDocument('https://cdn.example.com/n.crdownload'), null);
  assert.deepEqual(toDocument('https://cdn.example.com/n.PDF'), { url: 'https://cdn.example.com/n.PDF', type: 'pdf' });
});

test('card/detail never expose borrower or staff fields', () => {
  const row = {
    id: '5', property_id: 'PROP5', title: 'T', property_type: 'Flat', city_name: 'Chennai', locality: null, bank_name: ' SBI ',
    reserve_price: '2500000.00', emd_amount: '250000.00', auction_date: '2027-01-08 11:00:00.000000', auction_end_date: null,
    image_url: '/uploads/placeholder.png', possession: 'Physical', borrower_name: 'Secret Person', created_by_email: 'staff@x',
    description: '<b>Desc</b>', notice_url: 'https://cdn.example.com/n.pdf',
  };
  const card = toCard(row, { now: '2026-12-24 13:30:00', placeholders: new Set(['/uploads/placeholder.png']) });
  assert.equal(card.id, 5);
  assert.equal(card.reservePrice, 2500000);
  assert.equal(card.bankName, 'SBI');
  assert.equal(card.status, 'upcoming');
  assert.equal(card.image, null);
  const detail = toDetail(row, { images: ['/uploads/placeholder.png'], notices: ['https://cdn.example.com/n.pdf'], placeholders: new Set(['/uploads/placeholder.png']), now: '2026-12-24 13:30:00' });
  const json = JSON.stringify(detail);
  assert.ok(!json.includes('Secret Person'));
  assert.ok(!json.includes('staff@x'));
  assert.equal(detail.description, 'Desc');
  assert.equal(detail.documents.length, 1); // duplicate notice de-duplicated
  assert.deepEqual(detail.gallery, []);
});

test('categorize: no false matches on look-alike words', () => {
  const cases = {
    'Residential Flat with Covered Car Parking': 'apartments', 'Golden Plot': 'land', 'Bus stand shop': 'commercial',
    'Business centre': 'other', 'Two Wheeler': 'vehicles', 'Commercial Building, Plant & Machinery': 'machinery',
  };
  for (const [input, slug] of Object.entries(cases)) assert.equal(categorize(input).slug, slug, input);
});

test('category groups expand to existing slugs only', async () => {
  const { CATEGORY_GROUPS, CATEGORY_SLUGS, categorySlugsFor } = await import('../src/utils/auctionMapper.js');
  for (const g of Object.values(CATEGORY_GROUPS)) for (const s of g.slugs) assert.ok(CATEGORY_SLUGS.includes(s), s);
  assert.deepEqual(categorySlugsFor('residential'), ['apartments', 'houses']);
  assert.deepEqual(categorySlugsFor('land'), ['land']);
});

test('residentialSubtype: derived from free-text property_type, null outside Residential', async () => {
  const { residentialSubtype } = await import('../src/utils/auctionMapper.js');
  const cases = {
    'Residential Flat': 'apartment', 'APARTMENT': 'apartment', 'Flat with car parking': 'apartment', 'Ground floor': 'apartment',
    'Independent House': 'independent-house', 'Residential house': 'independent-house', 'Villa': 'independent-house', 'Residential Building': 'independent-house',
    'Duplex House': 'duplex', 'DUPLEX': 'duplex', 'Duplex villa': 'duplex',
    'Duplex Flat': 'apartment', // flat wins, as in the category rules
    'Commercial building': null, 'Vacant land': null, 'Car': null, '': null, null: null, '   ': null,
  };
  for (const [input, want] of Object.entries(cases)) assert.equal(residentialSubtype(input === 'null' ? null : input), want, input);
});
