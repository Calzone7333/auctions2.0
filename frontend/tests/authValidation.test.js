import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeIndianMobile, validateFullName, validateEmail, validateMobile, validatePassword,
  validateConfirmPassword, passwordStrength, validateRegistration, toRegisterPayload, REGISTER_FIELDS,
} from '../src/utils/authValidation.js';

const VALID = {
  fullName: 'Asha Raman', email: 'Asha.R@Example.com ',
  password: 'Harbour!Lights7', confirmPassword: 'Harbour!Lights7',
};

test('full name: required, 2–100 chars, letters and . \' - only', () => {
  assert.match(validateFullName(''), /Enter your full name/);
  assert.match(validateFullName('   '), /Enter your full name/);
  assert.match(validateFullName('A'), /at least 2/);
  assert.equal(validateFullName('Jo'), '');
  assert.equal(validateFullName('a'.repeat(100)), '');
  assert.match(validateFullName('a'.repeat(101)), /100 characters/);
  assert.equal(validateFullName("Mary-Ann O'Neil Jr."), '');
  assert.equal(validateFullName('முருகன் செல்வம்'), '', 'non-Latin scripts are allowed');
  assert.match(validateFullName('<script>'), /letters/);
  assert.match(validateFullName('R2D2'), /letters/);
});

test('email: required and well-formed', () => {
  assert.match(validateEmail(''), /Enter your email/);
  for (const bad of ['plain', 'a@b', 'a@b.', '@example.com', 'a b@example.com', 'a@@example.com']) {
    assert.notEqual(validateEmail(bad), '', `${bad} should be invalid`);
  }
  assert.equal(validateEmail('  Name@Example.co.in '), '');
  assert.notEqual(validateEmail(`${'a'.repeat(250)}@x.com`), '', 'over 254 chars');
});

test('mobile: Indian 10-digit numbers in common formats', () => {
  assert.equal(normalizeIndianMobile('9876543210'), '9876543210');
  assert.equal(normalizeIndianMobile('+91 98765 43210'), '9876543210');
  assert.equal(normalizeIndianMobile('+91-98765-43210'), '9876543210');
  assert.equal(normalizeIndianMobile('919876543210'), '9876543210');
  assert.equal(normalizeIndianMobile('09876543210'), '9876543210');
  assert.equal(normalizeIndianMobile('(987) 654-3210'), '9876543210');
  for (const bad of ['5876543210', '987654321', '98765432100', '+1 9876543210', 'abcdefghij', '']) {
    assert.equal(normalizeIndianMobile(bad), null, `${bad} should be invalid`);
  }
  assert.match(validateMobile(''), /Enter your mobile/);
  assert.match(validateMobile('12345'), /valid 10-digit/);
});

test('password: 12+ chars, letter + number, ≤72 bytes, not personal info', () => {
  const ctx = { email: 'asha.r@example.com', fullName: 'Asha Raman' };
  assert.match(validatePassword('', ctx), /Create a password/);
  assert.notEqual(validatePassword('Abcdefgh123', ctx), '', '11 chars is too short');
  assert.match(validatePassword('Abcd1234', ctx), /at least 12 characters/, 'the old 8-character minimum no longer passes');
  assert.equal(validatePassword('Abcdefgh1234', ctx), '', '12 chars is the minimum');
  assert.notEqual(validatePassword('abcdefghijkl', ctx), '', 'needs a number');
  assert.notEqual(validatePassword('123456789012', ctx), '', 'needs a letter');
  assert.notEqual(validatePassword('ramanRocks1234', ctx), '', 'contains name');
  assert.notEqual(validatePassword('asha.r2024!xyz', ctx), '', 'contains email local part');
  assert.equal(validatePassword(`a1${'x'.repeat(70)}`, ctx), '', '72 bytes allowed');
  assert.match(validatePassword(`a1${'x'.repeat(71)}`, ctx), /too long/, '73 bytes rejected');
  assert.match(validatePassword(`a1${'é'.repeat(36)}`, ctx), /too long/, 'multi-byte chars count as bytes');
});

test('confirm password must match exactly', () => {
  assert.match(validateConfirmPassword('', 'x'), /Re-enter/);
  assert.match(validateConfirmPassword('Secret12', 'secret12'), /don't match/);
  assert.equal(validateConfirmPassword('Secret12', 'Secret12'), '');
});

test('strength meter grades passwords', () => {
  assert.equal(passwordStrength('').score, 0);
  assert.equal(passwordStrength('abc').label, 'Weak');
  assert.equal(passwordStrength('harbour7').label, 'Weak', 'below the 12-character minimum');
  assert.equal(passwordStrength('harbourlights7').label, 'Fair');
  assert.equal(passwordStrength('Harbour!Lights7').label, 'Good');
  assert.equal(passwordStrength('harbour-lights-and-sea7').label, 'Good');
  assert.equal(passwordStrength('Harbour!Lights-77').label, 'Strong');
  assert.equal(passwordStrength('12345678a').score, 1, 'sequences are capped at Weak');
});

test('whole form: exactly four fields; valid input passes; each missing field is reported', () => {
  assert.deepEqual(REGISTER_FIELDS, ['fullName', 'email', 'password', 'confirmPassword']);
  assert.deepEqual(validateRegistration(VALID), {});
  const empty = validateRegistration({});
  assert.deepEqual(Object.keys(empty).sort(), ['confirmPassword', 'email', 'fullName', 'password']);
  assert.deepEqual(validateRegistration({ ...VALID, phone: '', acceptTerms: false }), {}, 'no mobile or terms rule any more');
});

test('payload is normalised and contains exactly the four keys the backend accepts', () => {
  const payload = toRegisterPayload({ ...VALID, fullName: '  Asha   Raman ', phone: '9876543210', acceptTerms: true });
  assert.deepEqual(payload, {
    fullName: 'Asha Raman', email: 'asha.r@example.com',
    password: 'Harbour!Lights7', confirmPassword: 'Harbour!Lights7',
  });
  assert.deepEqual(Object.keys(payload), REGISTER_FIELDS);
});
