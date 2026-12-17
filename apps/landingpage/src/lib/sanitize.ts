/**
 * Strips closing </style> breakouts and raw angle brackets from tenant CSS.
 */
export function sanitizeThemeCss(css?: string | null): string | null {
  if (!css || typeof css !== 'string') return null
  return css
    .replace(/<\s*\/?\s*style[^>]*>/gi, '')
    .replace(/</g, '\\3c ')
}

/**
 * Sanitizes inline SVG markup from tenant settings to block script/event XSS.
 */
export function sanitizeSvgMarkup(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  if (!/^<svg[\s>]/i.test(trimmed)) return ''

  return trimmed
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?>[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<\s*(iframe|object|embed|link|meta)[^>]*>([\s\S]*?<\/\s*\1\s*>)?/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|xlink:href|src)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, '')
}
