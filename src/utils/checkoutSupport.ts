import type { PublicBrandInfo } from '../shared/types';

export interface SupportChannel {
  kind: 'telegram' | 'email' | 'phone';
  label: string;
  value: string;
  href: string;
}

export interface SupportOptionsSummary {
  channels: SupportChannel[];
  availability?: string;
}

export function resolveSupportOptions(brand?: PublicBrandInfo): SupportOptionsSummary {
  const channels: SupportChannel[] = [];
  const biz = brand?.businessIdentity;

  const botUrl = brand?.supportBotUrl?.trim();
  const botUsername = brand?.botUsername?.trim().replace(/^@/, '');
  if (botUrl && /^https?:\/\//i.test(botUrl)) {
    channels.push({
      kind: 'telegram',
      label: 'Chat on Telegram',
      value: botUsername ? `@${botUsername}` : 'Official Support Bot',
      href: botUrl,
    });
  } else if (botUsername && /^[a-z0-9_]{3,64}$/i.test(botUsername)) {
    channels.push({
      kind: 'telegram',
      label: 'Chat on Telegram',
      value: `@${botUsername}`,
      href: `https://t.me/${botUsername}`,
    });
  }

  const email = biz?.supportEmail?.trim() || (brand?.supportContact?.includes('@') ? brand.supportContact.trim() : '');
  if (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    channels.push({
      kind: 'email',
      label: 'Email Support',
      value: email,
      href: `mailto:${email}`,
    });
  }

  const phone = biz?.supportPhone?.trim();
  if (phone && /^[0-9+\-\s()]{7,24}$/.test(phone)) {
    const telDigits = phone.replace(/[^0-9+]/g, '');
    channels.push({
      kind: 'phone',
      label: 'Call Support',
      value: phone,
      href: `tel:${telDigits}`,
    });
  }

  return {
    channels,
    availability: biz?.supportAvailability?.trim() || undefined,
  };
}
