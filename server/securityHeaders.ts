import type { Request, Response, NextFunction } from 'express';
import { isHttpsRequest } from './authCookies.ts';

/**
 * Sets baseline production HTTP security headers without breaking iframe previews,
 * Telegram WebApp SDK, Google Fonts, KaTeX, or Razorpay Standard Checkout.
 */
export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(self "https://checkout.razorpay.com" "https://api.razorpay.com")');
  // Allows Razorpay/UPI popups and Telegram WebApp bridges while isolating window opener references.
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  // Explicitly remove X-Powered-By header disclosure.
  res.removeHeader('X-Powered-By');

  if (isHttpsRequest(req)) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  // Only enforce strict CSP in production to avoid interfering with Vite dev inline transforms.
  if (process.env.NODE_ENV === 'production' && !req.path.startsWith('/api/')) {
    const csp = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://checkout.razorpay.com https://telegram.org",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: blob: https:",
      "connect-src 'self' wss: https://api.razorpay.com https://lumberjack.razorpay.com https://*.supabase.co https://telegram.org",
      "frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com",
      "object-src 'none'",
      "base-uri 'self'",
    ].join('; ');
    res.setHeader('Content-Security-Policy', csp);
  }

  next();
}
