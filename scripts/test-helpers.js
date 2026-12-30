export function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => JSON.stringify(payload),
    json: async () => payload,
  };
}

export function textResponse(text, status = 200, contentType = 'application/xml') {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': contentType }),
    text: async () => String(text),
    json: async () => JSON.parse(text),
  };
}

export function memoryFetch(handler) {
  const calls = [];
  const fn = async (url, options = {}) => {
    const call = { url: String(url), options };
    calls.push(call);
    return handler(call, calls.length - 1);
  };
  fn.calls = calls;
  return fn;
}

export function basePaper(overrides = {}) {
  return {
    pmid: '100001',
    title: 'Semaglutide in adults with obesity',
    journal: 'The Lancet',
    journalAbbr: 'Lancet',
    pubDate: '2026 Nov 20',
    authors: ['Alice Zhang', 'Bob Li'],
    authorText: 'Alice Zhang, Bob Li',
    doi: '10.1000/test',
    url: 'https://pubmed.ncbi.nlm.nih.gov/100001/',
    abstract: 'A randomized trial of semaglutide.',
    ...overrides,
  };
}
