import crypto from 'crypto';
import { countrySpecs, isValidBIC, isValidIBAN } from 'ibantools';

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BASE58_MAP = new Map<string, number>(
  Array.from(BASE58_ALPHABET).map((ch, idx) => [ch, idx])
);

function decodeBase58(input: string): Buffer | null {
  if (!input || input.length === 0) return null;
  const bytes = [0];
  for (const ch of input) {
    const val = BASE58_MAP.get(ch);
    if (val === undefined) return null;
    let carry = val;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  let leadingZeros = 0;
  for (const ch of input) {
    if (ch === '1') leadingZeros++;
    else break;
  }
  const decoded = Buffer.alloc(leadingZeros + bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    decoded[decoded.length - 1 - i] = bytes[i];
  }
  return decoded;
}

/**
 * Validates a TRON (TRC20) mainnet wallet address including format and Base58Check checksum.
 */
export function validateTronTrc20Address(rawAddress: string): string | null {
  const addr = (rawAddress || '').trim();
  if (!addr) return 'Recipient USDT (TRC20) wallet address is required.';
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(addr)) {
    return 'Invalid TRON (TRC20) address format. Expected a 34-character address starting with T.';
  }
  const decoded = decodeBase58(addr);
  if (!decoded || decoded.length !== 25 || decoded[0] !== 0x41) {
    return 'Invalid TRON (TRC20) address payload.';
  }
  const payload = decoded.subarray(0, 21);
  const checksum = decoded.subarray(21, 25);
  const hash1 = crypto.createHash('sha256').update(payload).digest();
  const hash2 = crypto.createHash('sha256').update(hash1).digest();
  if (!checksum.equals(hash2.subarray(0, 4))) {
    return 'Invalid TRON (TRC20) address checksum. Please verify the address carefully.';
  }
  return null;
}

export function maskTronAddress(rawAddress: string): string {
  const addr = (rawAddress || '').trim();
  if (addr.length <= 10) return 'T****';
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export const BLOCKED_BANK_COUNTRIES = new Set(['KP', 'IR', 'SY']);

export function isIbanCountry(iso2: string): boolean {
  const upper = iso2.toUpperCase();
  const spec = (countrySpecs as Record<string, { IBANRegistry?: boolean } | undefined>)[upper];
  return Boolean(spec?.IBANRegistry);
}

export function validateInternationalBankPayload(d: {
  countryCode: string;
  accountNumber: string;
  routingCodeValue: string;
}): string | null {
  const upper = d.countryCode.trim().toUpperCase();
  if (BLOCKED_BANK_COUNTRIES.has(upper)) {
    return 'Bank accounts from the selected jurisdiction are not permitted.';
  }
  if (upper !== 'GLOBAL' && !/^[A-Z]{2}$/.test(upper)) {
    return 'Please select a valid ISO 3166-1 country code.';
  }

  const acctClean = d.accountNumber.replace(/[\s-]+/g, '').toUpperCase();
  const routeClean = d.routingCodeValue.replace(/[\s-]+/g, '').toUpperCase();

  if (upper === 'IN') {
    if (!/^\d{9,18}$/.test(acctClean)) return 'Indian bank account number must be 9 to 18 digits.';
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(routeClean)) return 'Invalid IFSC code format (expected e.g. SBIN0001234).';
  } else if (upper === 'US') {
    if (!/^\d{4,17}$/.test(acctClean)) return 'US bank account number must be 4 to 17 digits.';
    if (!/^\d{9}$/.test(routeClean)) return 'US ABA routing number must be exactly 9 digits.';
  } else if (upper === 'GB') {
    const validAcct = /^\d{8}$/.test(acctClean) || (isValidIBAN(acctClean) && acctClean.startsWith('GB'));
    if (!validAcct) return 'UK account must be an 8-digit account number or a valid GB IBAN.';
    if (!/^\d{6}$/.test(routeClean) && !isValidBIC(routeClean)) {
      return 'UK routing must be a 6-digit Sort Code or 8/11-character SWIFT/BIC.';
    }
  } else if (upper === 'AU') {
    if (!/^\d{6,10}$/.test(acctClean)) return 'Australian bank account number must be 6 to 10 digits.';
    if (!/^\d{6}$/.test(routeClean)) return 'Australian BSB must be 6 digits.';
  } else if (upper === 'CA') {
    if (!/^\d{7,12}$/.test(acctClean)) return 'Canadian bank account number must be 7 to 12 digits.';
    if (!/^\d{8,9}$/.test(routeClean)) return 'Canadian institution/transit number must be 8 to 9 digits.';
  } else if (upper === 'KH') {
    if (!/^[A-Z0-9]{6,24}$/.test(acctClean)) return 'Cambodian bank account number must be 6 to 24 alphanumeric characters.';
    if (routeClean && routeClean !== 'LOCAL' && !isValidBIC(routeClean)) {
      return 'Invalid SWIFT / BIC code (expected 8 or 11 characters, or LOCAL).';
    }
  } else if (isIbanCountry(upper) || upper === 'GLOBAL') {
    if (!isValidIBAN(acctClean)) return 'International IBAN is invalid (failed MOD-97 check).';
    if (upper !== 'GLOBAL' && !acctClean.startsWith(upper)) {
      return `IBAN must start with ${upper} for the selected country.`;
    }
    if (!isValidBIC(routeClean)) return 'Invalid SWIFT / BIC code (expected 8 or 11 characters).';
  } else {
    if (!/^[A-Z0-9]{6,24}$/.test(acctClean)) return 'Bank account number must be 6 to 24 alphanumeric characters.';
    if (!isValidBIC(routeClean) && !/^[A-Z0-9]{3,16}$/.test(routeClean)) {
      return 'Invalid SWIFT / BIC or local bank code (3 to 16 alphanumeric characters).';
    }
  }

  return null;
}
