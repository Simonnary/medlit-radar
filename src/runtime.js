import { createPubMedClient } from './providers/pubmed.js';
import { createRankClient } from './providers/easyscholar.js';
import { createTranslator } from './providers/translator.js';
import { createFeedService } from './services/feed.js';

/**
 * Wire default providers into the feed service. Tests and embedders can pass
 * overrides to inject fakes.
 */
export function createRuntime(config, overrides = {}) {
  const pubmed = overrides.pubmed || createPubMedClient(config.pubmed);
  const ranks = overrides.ranks || createRankClient(config.easyscholar);
  const translator = overrides.translator || createTranslator(config.llm);
  const feedService = overrides.feedService || createFeedService({
    pubmed,
    ranks,
    translator,
    cacheTtlMs: config.feedCacheTtlMs,
    logger: overrides.logger,
  });

  return { pubmed, ranks, translator, feedService };
}
