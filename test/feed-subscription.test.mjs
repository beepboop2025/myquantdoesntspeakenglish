import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { createEditorialFeedReader } from '../api/lib/product-surface.mjs'
import {
  buildAtomEntryContent,
  buildInterpretation,
  storyUpdatedIso,
} from '../scripts/lib.mjs'

const fp = (ch) => ch.repeat(64)

function sampleStory(overrides = {}) {
  return {
    id: 'seiche:investigation:the-282-billion-settlement-test',
    product: 'seiche',
    title: 'The $282 billion day hiding inside a calm money market',
    dek: 'SOFR is below IORB and the Standing Repo Facility is barely being touched. Seiche still flags August 18 because a large Treasury settlement lands while reserve balances sit below its estimated demand-curve kink.',
    url: 'https://seiche.info/investigations/the-282-billion-settlement-test/',
    beat: 'funding-plumbing',
    editorialClass: 'investigation',
    articleType: 'investigation',
    publicationStatus: 'PUBLISHED',
    published: '2026-08-12T10:34:29.000Z',
    eventTime: '2026-08-12T08:20:00.000Z',
    knowledgeTime: '2026-08-12T08:20:00.000Z',
    evidenceStatus: 'DERIVED',
    contribution: 'dated_forward_test · cross_signal_divergence',
    limitation: 'The reserve-demand kink and forward path are Seiche derivations.',
    fingerprint: fp('f'),
    ...overrides,
  }
}

test('storyUpdatedIso advances on metadata corrections and content notices without altering stable IDs', () => {
  const base = sampleStory()
  assert.equal(storyUpdatedIso(base), '2026-08-12T10:34:29.000Z')

  const corrected = sampleStory({
    corrections: [{
      correctedAt: '2026-08-14T00:58:39+05:30',
      fields: ['published_at', 'modified_at', 'clocks.knowledge_time'],
      note: 'The clocks were corrected; the analysis and figures were unchanged.',
    }],
  })
  assert.equal(storyUpdatedIso(corrected), '2026-08-13T19:28:39.000Z')
  assert.equal(corrected.id, base.id)

  const noticed = sampleStory({
    contentNotice: {
      status: 'CORRECTED',
      effectiveAt: '2026-09-01T12:00:00Z',
      summary: 'A later revision updated the supporting denominator table.',
    },
  })
  assert.equal(storyUpdatedIso(noticed), '2026-09-01T12:00:00.000Z')
})

test('standards-based feed client detects new and materially corrected briefings in place with zero duplicates', () => {
  const store = new Map()
  function syncClient(entries) {
    let added = 0
    let updated = 0
    const seenThisPoll = new Set()
    for (const entry of entries) {
      assert.ok(!seenThisPoll.has(entry.id), `duplicate ID inside feed: ${entry.id}`)
      seenThisPoll.add(entry.id)
      const prev = store.get(entry.id)
      if (!prev) {
        store.set(entry.id, entry)
        added += 1
      } else if (Date.parse(entry.updated) > Date.parse(prev.updated)) {
        store.set(entry.id, entry)
        updated += 1
      }
    }
    return { added, updated, total: store.size }
  }

  const s1 = sampleStory()
  const s1Interp = buildInterpretation(s1)
  const poll1 = syncClient([{
    id: s1.id,
    published: s1.published,
    updated: storyUpdatedIso(s1),
    content: buildAtomEntryContent(s1, s1Interp),
  }])
  assert.deepEqual(poll1, { added: 1, updated: 0, total: 1 })

  // Poll 2: unchanged feed -> 0 new, 0 updated, 0 duplicates
  const poll2 = syncClient([{
    id: s1.id,
    published: s1.published,
    updated: storyUpdatedIso(s1),
    content: buildAtomEntryContent(s1, s1Interp),
  }])
  assert.deepEqual(poll2, { added: 0, updated: 0, total: 1 })

  // Poll 3: existing story materially corrected (same stable ID) + 1 brand-new story
  const s1Corrected = sampleStory({
    corrections: [{
      correctedAt: '2026-08-14T00:58:39+05:30',
      fields: ['published_at', 'modified_at', 'clocks.knowledge_time'],
      note: 'The clocks were corrected; the analysis and figures were unchanged.',
    }],
  })
  const s2New = sampleStory({
    id: 'liquilens-undertow:2026-12-04',
    product: 'liquilens-undertow',
    title: 'CRYPTO moves tighter by 0.07 inside NORMAL; funding reads STRAIN.',
    dek: '3 of 9 segments score today; HY, EQUITY, ETF, FX, CN, BSTOCK publish observations with their composites withheld. The funding overlay reads STRAIN.',
    url: 'https://liquilens-undertow.com/dispatch/2026-12-04.json',
    published: '2026-12-04T20:11:15.000Z',
    eventTime: '2026-12-04T00:00:00Z',
    knowledgeTime: '2026-12-04T20:11:15.000Z',
    contribution: 'within_tier_score_delta',
    limitation: 'PARTIAL means a composite is withheld.',
    fingerprint: fp('a'),
  })
  const poll3 = syncClient([
    {
      id: s2New.id,
      published: s2New.published,
      updated: storyUpdatedIso(s2New),
      content: buildAtomEntryContent(s2New, buildInterpretation(s2New)),
    },
    {
      id: s1Corrected.id,
      published: s1Corrected.published,
      updated: storyUpdatedIso(s1Corrected),
      content: buildAtomEntryContent(s1Corrected, buildInterpretation(s1Corrected)),
    },
  ])
  assert.deepEqual(poll3, { added: 1, updated: 1, total: 2 })
  assert.match(store.get(s1.id).content, /Metadata correction recorded \(2026-08-14T00:58:39\+05:30/)
  assert.match(store.get(s1.id).content, /Caveat \/ boundary: The reserve-demand kink/)
  assert.match(store.get(s2New.id).content, /latest Undertow edition for that date/)
})

test('editorial feed reader accepts JSON Feed 1.1 date_modified on materially corrected entries', async () => {
  const story = sampleStory({
    corrections: [{
      correctedAt: '2026-08-14T00:58:39+05:30',
      fields: ['published_at', 'modified_at', 'clocks.knowledge_time'],
      note: 'The clocks were corrected; the analysis and figures were unchanged.',
    }],
  })
  const interp = buildInterpretation(story)
  const payload = {
    version: 'https://jsonfeed.org/version/1.1',
    title: 'my quant',
    home_page_url: 'https://myquantdoesntspeakenglish.com/',
    feed_url: 'https://myquantdoesntspeakenglish.com/feed.json',
    _mqdnse: {
      schema: 'mqdnse.web-feed.v1',
      itemSchema: 'mqdnse.web-feed-item.v1',
      authority: 'PUBLIC_EDITORIAL_ARCHIVE',
      appDistribution: 'SUSPENDED_SEPARATE_CHANNEL',
    },
    items: [{
      id: story.id,
      url: interp.url,
      external_url: story.url,
      title: story.title,
      summary: interp.inEnglish,
      date_published: story.published,
      date_modified: storyUpdatedIso(story),
      tags: ['interpreted', 'seiche'],
      _mqdnse: {
        schema: 'mqdnse.web-feed-item.v1',
        lane: 'INTERPRETED',
        product: 'seiche',
        beat: story.beat,
        editorialClass: story.editorialClass,
        articleType: story.articleType,
        sourceRecordId: story.id,
        sourceUrl: story.url,
        evidence: {
          status: story.evidenceStatus,
          eventTime: story.eventTime,
          knowledgeTime: story.knowledgeTime,
          publicationStatus: 'PUBLISHED',
          contribution: story.contribution,
          limitation: story.limitation,
          sourceFingerprint: story.fingerprint,
          corrections: story.corrections,
        },
        copy: {
          state: interp.copyState,
          inEnglish: interp.inEnglish,
          whyItMatters: interp.whyItMatters,
          uncertainty: interp.uncertainty,
          whatChanged: interp.analysis.whatChanged,
          nextCheck: interp.analysis.nextCheck,
          qualityGate: interp.analysis.qualityGate,
          method: interp.analysis.copyMethod,
        },
        sources: [{ id: story.id, label: 'Seiche', url: story.url, fingerprint: story.fingerprint }],
      },
    }],
  }
  const reader = createEditorialFeedReader({
    fetchImpl: async () => new Response(JSON.stringify(payload), {
      headers: { 'Content-Type': 'application/feed+json; charset=utf-8' },
    }),
  })
  const res = await reader.latestStories({ limit: 5 })
  assert.equal(res.stories[0].id, story.id)
  assert.equal(res.stories[0].date_modified, '2026-08-13T19:28:39.000Z')
})

test('assets/app.js copies Atom and JSON Feed URLs from briefing subscribe strip', async () => {
  const script = readFileSync(new URL('../assets/app.js', import.meta.url), 'utf8')
  const copied = []
  const statusEl = { textContent: '' }
  const listeners = {}
  const btn = {
    dataset: { copyUrl: 'https://myquantdoesntspeakenglish.com/feed.xml', copyLabel: 'Atom feed URL' },
    parentElement: { querySelector: (sel) => (sel === '[data-copy-status]' ? statusEl : null) },
    addEventListener(event, fn) { listeners[event] = fn },
  }
  const sandbox = {
    document: {
      getElementById: () => null,
      querySelectorAll: (sel) => (sel === '[data-copy-url]' ? [btn] : []),
    },
    window: {
      location: { href: 'https://myquantdoesntspeakenglish.com/interpreted/sample', search: '' },
      addEventListener() {},
    },
    navigator: {
      clipboard: {
        writeText(text) {
          copied.push(text)
          return Promise.resolve()
        },
      },
    },
    URL,
    URLSearchParams,
  }
  vm.runInNewContext(script, sandbox)
  listeners.click()
  await Promise.resolve()
  assert.equal(copied[0], 'https://myquantdoesntspeakenglish.com/feed.xml')
  assert.match(statusEl.textContent, /Copied Atom feed URL: https:\/\/myquantdoesntspeakenglish\.com\/feed\.xml/)
})
