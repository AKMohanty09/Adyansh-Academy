import {
  computeCourseDiscount,
  formatCoursePrice,
  formatValidityLabel,
  getCourseBatchStatus,
} from './courseCard.ts';
import { stripCourseHtmlToText } from './courseHtml.ts';

export interface ShareableCourseInput {
  id: string;
  name: string;
  description?: string;
  thumbnailUrl?: string;
  isFree: boolean;
  priceInr: number;
  originalPriceInr?: number;
  validityDays: number;
  startDate?: string;
  createdAt?: string;
  offerBannerHeading?: string;
  offerBannerSubheading?: string;
}

export interface CourseSharePayload {
  title: string;
  url: string;
  text: string;
  whatsappUrl: string;
  telegramUrl: string;
}

export function buildCourseShareUrl(courseId: string, origin: string): string {
  const cleanOrigin = (origin || '').replace(/\/+$/, '');
  const encodedId = encodeURIComponent(courseId);
  return cleanOrigin ? `${cleanOrigin}/share/course/${encodedId}` : `/share/course/${encodedId}`;
}

export function buildCourseSharePayload(
  course: ShareableCourseInput,
  academyName: string,
  origin: string,
): CourseSharePayload {
  const url = buildCourseShareUrl(course.id, origin);
  const discount = computeCourseDiscount(course.isFree, course.priceInr, course.originalPriceInr);
  const batch = getCourseBatchStatus(course.startDate, course.createdAt);
  const validity = formatValidityLabel(course.validityDays, 'full');
  const shortSummary = stripCourseHtmlToText(course.description, 160);

  const lines: string[] = [];
  lines.push(`📚 *${course.name}*`);
  if (academyName) {
    lines.push(`by ${academyName}`);
  }
  lines.push('');

  if (course.isFree || discount.sellingPrice === 0) {
    lines.push('💰 Price: *Free*');
  } else if (discount.hasDiscount && discount.originalPrice !== null) {
    lines.push(
      `💰 Price: *${formatCoursePrice(false, discount.sellingPrice)}* ~${formatCoursePrice(false, discount.originalPrice)}~ (${discount.discountPercent}% OFF)`,
    );
  } else {
    lines.push(`💰 Price: *${formatCoursePrice(false, discount.sellingPrice)}*`);
  }

  lines.push(`⏳ Validity: ${validity}`);
  if (batch) {
    lines.push(`📅 ${batch.label} · ${batch.combinedLabel}`);
  }

  const offerParts = [course.offerBannerHeading?.trim(), course.offerBannerSubheading?.trim()].filter(Boolean);
  if (offerParts.length > 0) {
    lines.push(`🎁 Offer: ${offerParts.join(' — ')}`);
  }

  if (shortSummary) {
    lines.push('');
    lines.push(shortSummary);
  }

  lines.push('');
  lines.push(`👉 View Course & Enroll: ${url}`);

  const text = lines.join('\n');
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(text)}`;
  const telegramUrl = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;

  return {
    title: `${course.name}${academyName ? ` — ${academyName}` : ''}`,
    url,
    text,
    whatsappUrl,
    telegramUrl,
  };
}
