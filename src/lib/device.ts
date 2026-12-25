/**
 * Device capability helpers.
 *
 * The camera scanner is a phone experience: it needs a rear camera the user
 * can aim at a printed sheet. A tablet has one but a huge preview, and a
 * desktop usually has none, so the scanner page is gated to phones and offers
 * manual verification everywhere else. The user agent is the only signal
 * available before a camera permission prompt, and the check is pure so it can
 * be unit-tested.
 */
export function isPhoneDevice(userAgent?: string): boolean {
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  if (!ua) return false;
  // Tablets are excluded even when their UA also says "Mobile" (older iPads).
  if (/iPad|Tablet/i.test(ua)) return false;
  return /iPhone|iPod|Windows Phone|BlackBerry|Opera Mini|Android.*Mobile|Mobile.*Firefox/i.test(ua);
}
