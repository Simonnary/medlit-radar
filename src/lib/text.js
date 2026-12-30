const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/**
 * Decode common HTML/XML entities found in PubMed XML/JSON fields.
 */
export function decodeEntities(input) {
  return String(input || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (match, entity) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower)
      ? NAMED_ENTITIES[lower]
      : match;
  });
}

/**
 * Remove lightweight XML/HTML markup, decode entities and normalize spaces.
 */
export function cleanMarkup(input) {
  let text = String(input || '');

  // Unwrap CDATA sections, preserving their text.
  text = text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  // Turn block-level tags into spaces before stripping inline tags.
  text = text.replace(/<\s*(?:\/?(?:p|div|br|li|tr|h[1-6]|section)\b)[^>]*>/gi, ' ');
  // Strip remaining tags.
  text = text.replace(/<[^>]+>/g, '');
  text = decodeEntities(text);
  return text.replace(/\s+/g, ' ').trim();
}

export function cleanSingleLine(input) {
  return cleanMarkup(input).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function truncateText(input, maxLength = 240) {
  const text = String(input || '').trim();
  if (!maxLength || text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

export function normalizeJournalKey(name) {
  return String(name || '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function splitAuthors(authors, max = 3) {
  const names = (Array.isArray(authors) ? authors : [])
    .map((author) => {
      if (typeof author === 'string') return author.trim();
      return String((author && (author.name || author.fullName || author.collectiveName)) || '').trim();
    })
    .filter(Boolean);

  if (!names.length) return { list: [], text: '' };
  const list = names.slice(0, max);
  const text = names.length > max ? `${list.join(', ')} et al.` : list.join(', ');
  return { list, text };
}
