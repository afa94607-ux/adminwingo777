import { countrySpecs, isValidBIC, isValidIBAN } from 'ibantools';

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
