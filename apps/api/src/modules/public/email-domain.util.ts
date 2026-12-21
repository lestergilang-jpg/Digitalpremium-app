import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';

export const ALLOWED_CHECKOUT_EMAIL_DOMAINS = new Set<string>([
  'gmail.com',
  'icloud.com',
  'yahoo.com',
  'yahoo.co.id',
  'outlook.com',
  'hotmail.com',
  'hotmail.co.id',
  'live.com',
  'ymail.com',
  'me.com',
]);

const EXACT_TYPO_DOMAIN_MAP: Record<string, string> = {
  'gmail.con': 'gmail.com',
  'gmail.cok': 'gmail.com',
  'gmail.co': 'gmail.com',
  'gmail.cm': 'gmail.com',
  'gmail.om': 'gmail.com',
  'gmail.cim': 'gmail.com',
  'gmail.vom': 'gmail.com',
  'gmail.comm': 'gmail.com',
  'gmail.comn': 'gmail.com',
  'gmail.id': 'gmail.com',
  'gamil.com': 'gmail.com',
  'gmai.com': 'gmail.com',
  'gmal.com': 'gmail.com',
  'gma.com': 'gmail.com',
  'gmial.com': 'gmail.com',
  'gmali.com': 'gmail.com',
  'gmil.com': 'gmail.com',
  'gmaill.com': 'gmail.com',
  'gmagmail.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'gmsil.com': 'gmail.com',
  'gimail.com': 'gmail.com',
  'gemail.com': 'gmail.com',
  'hmail.com': 'gmail.com',
  'fmail.com': 'gmail.com',
  'yahooo.com': 'yahoo.com',
  'yaho.com': 'yahoo.com',
  'yahoo.con': 'yahoo.com',
  'yahoo.cok': 'yahoo.com',
  'yahoo.co': 'yahoo.com',
  'yhoo.com': 'yahoo.com',
  'yaoo.com': 'yahoo.com',
  'yahho.com': 'yahoo.com',
  'yhaoo.com': 'yahoo.com',
  'yahoo.co.d': 'yahoo.co.id',
  'yahoo.coid': 'yahoo.co.id',
  'icloud.con': 'icloud.com',
  'icloud.cok': 'icloud.com',
  'icloud.co': 'icloud.com',
  'icoud.com': 'icloud.com',
  'iclod.com': 'icloud.com',
  'iclud.com': 'icloud.com',
  'icluod.com': 'icloud.com',
  'icloude.com': 'icloud.com',
  'outlook.con': 'outlook.com',
  'outlok.com': 'outlook.com',
  'hotmail.con': 'hotmail.com',
  'hotmal.com': 'hotmail.com',
  'hotmial.com': 'hotmail.com',
};

const FUZZY_TARGET_DOMAINS = [
  'gmail.com',
  'icloud.com',
  'yahoo.com',
  'outlook.com',
  'hotmail.com',
];

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost,
      );
    }
  }
  return dp[m][n];
}

export function suggestEmailCorrection(email: string): string | null {
  const trimmed = String(email || '').trim().toLowerCase();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0) return null;

  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  if (!domain || ALLOWED_CHECKOUT_EMAIL_DOMAINS.has(domain)) return null;

  if (EXACT_TYPO_DOMAIN_MAP[domain]) {
    return `${local}@${EXACT_TYPO_DOMAIN_MAP[domain]}`;
  }

  let bestDomain: string | null = null;
  let bestDist = 3;
  for (const target of FUZZY_TARGET_DOMAINS) {
    const dist = levenshteinDistance(domain, target);
    if (dist > 0 && dist <= 2 && dist < bestDist) {
      bestDist = dist;
      bestDomain = target;
    }
  }

  return bestDomain ? `${local}@${bestDomain}` : null;
}

export function isAllowedCheckoutEmail(email: string): boolean {
  const trimmed = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return false;
  const domain = trimmed.split('@')[1];
  return ALLOWED_CHECKOUT_EMAIL_DOMAINS.has(domain);
}

/**
 * Validates that checkout buyer_email uses an approved top consumer domain and flags common typos.
 */
export function IsAllowedCheckoutEmail(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isAllowedCheckoutEmail',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: any) {
          return typeof value === 'string' && isAllowedCheckoutEmail(value);
        },
        defaultMessage(args: ValidationArguments) {
          const suggestion = suggestEmailCorrection(String(args.value || ''));
          if (suggestion) {
            return `Email terdeteksi typo. Apakah maksud Anda ${suggestion}?`;
          }
          return 'Wajib menggunakan domain email utama (@gmail.com, @icloud.com, @yahoo.com, @outlook.com)';
        },
      },
    });
  };
}
