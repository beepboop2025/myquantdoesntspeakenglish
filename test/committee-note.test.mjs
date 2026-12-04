import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import {
  buildCommitteeNote,
  buildInterpretation,
  collectSourceCorrections,
  normalizeHouseArticle,
  normalizePayload,
  storyUpdatedIso,
} from '../scripts/lib.mjs'

const fp = (ch) => ch.repeat(64)

test('buildCommitteeNote preserves figure+unit, clocks, rolling-board tag, digest scope, and caveat verbatim', () => {
  const ndfi = buildInterpretation({
    id: 'liquilens-us-ndfi-34953-2026-09-30',
    product: 'liquilens',
    title: 'Northpointe Bank reports NDFI loans equal to 5.83 times Tier 1 capital',
    dek: 'Northpointe Bank reports NDFI loans equal to 5.83 times Tier 1 capital.',
    url: 'https://liquilens.in/desk/#liquilens-us-ndfi-34953-2026-09-30',
    beat: 'bank-concentration',
    editorialClass: 'full_story',
    articleType: 'full_story',
    publicationStatus: 'PUBLISHED',
    published: '2026-11-26T20:17:19.000Z',
    eventTime: '2026-09-30T00:00:00Z',
    knowledgeTime: '2026-11-26T20:17:19.000Z',
    evidenceStatus: 'DERIVED',
    contribution: 'cross_bank_private_credit_concentration',
    limitation: 'FDIC current-amended construction-PIT evidence; validated-backtest eligible: NO.',
    fingerprint: fp('c'),
  })

  const note = buildCommitteeNote(ndfi)
  assert.equal(note.isJsonSource, false)
  assert.equal(note.isLiveRollingBoard, true)
  assert.match(note.plainText, /Key figure: 5\.83 times \(Northpointe Bank reports NDFI loans equal to 5\.83 times Tier 1 capital\.\)/)
  assert.match(note.plainText, /Captured-edition source published: 2026-11-26T20:17:19\.000Z \(26 Nov 2026\)/)
  assert.match(note.plainText, /Captured-edition event clock: 2026-09-30 \(30 Sept 2026\)/)
  assert.match(note.plainText, /Edition comparison note: Figures and caveat above reflect My Quant's captured edition/)
  assert.match(note.plainText, /Caveat \/ boundary: FDIC current-amended construction-PIT evidence; validated-backtest eligible: NO\./)
  assert.match(note.plainText, /Original source \(LiquiLens, live rolling board; no static archive\): https:\/\/liquilens\.in\/desk\/#liquilens-us-ndfi-34953-2026-09-30/)
  assert.match(note.plainText, new RegExp(`Normalized-record digest \\(SHA-256; selected normalized feed fields only; excludes published/knowledge clocks, this note, and original file\\): ${fp('c')}`))
  assert.doesNotMatch(note.plainText, /Source revision SHA-256/)
  assert.doesNotMatch(note.plainText, /[\u2013\u2014]/)
  assert.match(note.markdown, /\[LiquiLens original record \(live board\)\]\(https:\/\/liquilens\.in\/desk\/#liquilens-us-ndfi-34953-2026-09-30\) \(live rolling board; no static archive\)/)
  assert.match(note.markdown, /excludes published\/knowledge clocks, this note, and original file/)
  assert.doesNotMatch(note.markdown, /[\u2013\u2014]/)
})

test('buildCommitteeNote flags Undertow JSON dispatches and keeps daily comparison intact', () => {
  const undertow = buildInterpretation({
    id: 'liquilens-undertow:2026-12-04',
    product: 'liquilens-undertow',
    title: 'CRYPTO moves tighter by 0.07 inside NORMAL; funding reads STRAIN.',
    dek: '3 of 9 segments score today; HY, EQUITY, ETF, FX, CN, BSTOCK publish observations with their composites withheld. The funding overlay reads STRAIN. The hottest qualifying measure is binance_btc_funding_24h, at percentile 44.2 of its own history; the coolest is binance_btc_basis_bp, at 17.6.',
    url: 'https://liquilens-undertow.com/dispatch/2026-12-04.json',
    beat: 'cross-market-liquidity',
    editorialClass: 'full_story',
    articleType: 'full_story',
    publicationStatus: 'PUBLISHED',
    published: '2026-12-04T20:11:15.000Z',
    eventTime: '2026-12-04T00:00:00Z',
    knowledgeTime: '2026-12-04T20:11:15.000Z',
    evidenceStatus: 'DERIVED',
    contribution: 'within_tier_score_delta',
    limitation: 'PARTIAL means a composite is withheld. Research and market data, not investment advice.',
    fingerprint: fp('d'),
  })

  const note = buildCommitteeNote(undertow)
  assert.equal(note.isJsonSource, true)
  assert.equal(note.isMutableDatedJson, true)
  assert.match(note.plainText, /Key figure: 3 of 9 \(Undertow can score 3 of 9 market segments today\.\)/)
  assert.match(note.plainText, /What changed: Inside the scored board, CRYPTO moved tighter by 0\.07 while staying in NORMAL/)
  assert.match(note.plainText, /Captured-edition source published: 2026-12-04T20:11:15\.000Z \(04 Dec 2026\)/)
  assert.match(note.plainText, /Edition comparison note: Figures and caveat above reflect My Quant's captured edition \(published 2026-12-04T20:11:15\.000Z; knowledge clock 2026-12-04T20:11:15\.000Z\)\. The date-based JSON URL serves the latest Undertow edition for that date and may reflect a later upstream revision; no immutable upstream snapshot URL is provided\./)
  assert.match(note.plainText, /Original source \(Undertow, latest edition for that date; mutable JSON URL\): https:\/\/liquilens-undertow\.com\/dispatch\/2026-12-04\.json/)
  assert.match(note.markdown, /\[Undertow latest edition for that date \(mutable JSON URL\)\]\(https:\/\/liquilens-undertow\.com\/dispatch\/2026-12-04\.json\)/)
  assert.match(note.markdown, /- \*\*Edition comparison note:\*\* Figures and caveat above reflect My Quant's captured edition/)
})

test('buildCommitteeNote carries metadata corrections and distinguishes corrected clocks from the correction record', () => {
  const corrected = buildInterpretation({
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
    fingerprint: 'df076d5be496280771aa8e02b54b422b8da83c08b2ac5ebc4bf22ff0f6f533ee',
    corrections: [
      {
        correctedAt: '2026-08-14T00:58:39+05:30',
        fields: ['published_at', 'modified_at', 'clocks.knowledge_time'],
        note: 'The original structured metadata placed publication before the 08:20 UTC evidence cut. The clocks were corrected; the analysis and figures were unchanged.',
      },
    ],
  })

  const note = buildCommitteeNote(corrected)
  assert.match(note.plainText, /Key figure: \$282 billion \(The \$282 billion day hiding inside a calm money market\)/)
  assert.match(note.plainText, /Captured-edition source published \(corrected source clock\): 2026-08-12T10:34:29\.000Z \(12 Aug 2026\)/)
  assert.match(note.plainText, /Captured-edition event clock: 2026-08-12T08:20:00\.000Z \(12 Aug 2026\)/)
  assert.match(note.plainText, /Captured-edition knowledge clock \(corrected source clock\): 2026-08-12T08:20:00\.000Z \(12 Aug 2026\)/)
  assert.match(note.plainText, /Metadata correction recorded: 2026-08-14T00:58:39\+05:30 \(2026-08-13T19:28:39\.000Z \/ 13 Aug 2026 UTC\) \| fields: published_at, modified_at, clocks\.knowledge_time \| note: The original structured metadata placed publication before the 08:20 UTC evidence cut\./)
  assert.match(note.markdown, /- \*\*Captured-edition source published \(corrected source clock\):\*\* 2026-08-12T10:34:29\.000Z/)
  assert.match(note.markdown, /- \*\*Metadata correction recorded:\*\* 2026-08-14T00:58:39\+05:30.*`published_at`, `modified_at`, `clocks\.knowledge_time`/)
  assert.doesNotMatch(note.plainText, /[\u2013\u2014]/)
  assert.doesNotMatch(note.markdown, /[\u2013\u2014]/)
})

test('clock-only metadata change preserves normalized fingerprint while updating committee-note clocks and honest digest scope', () => {
  const sourceMeta = { product: 'seiche', channel: 'article-index', home: 'https://seiche.info' }
  const makePayload = (publishedAt, knowledgeTime) => ({
    articles: [{
      id: 'seiche:investigation:clock-only-check',
      title: 'The $282 billion settlement check',
      dek: 'Reserve balances sit below the estimated kink.',
      url: 'https://seiche.info/investigations/clock-only-check/',
      beat: 'funding-plumbing',
      editorial_class: 'investigation',
      publication_status: 'PUBLISHED',
      published_at: publishedAt,
      clocks: { event_time: '2026-08-12T08:20:00Z', knowledge_time: knowledgeTime },
      evidence_status: 'DERIVED',
      original_contribution: 'dated_forward_test',
      limitations: ['Derived estimate, not a market forecast.'],
    }],
  })

  const [before] = normalizePayload(makePayload('2026-08-12T07:00:00Z', '2026-08-12T07:00:00Z'), sourceMeta)
  const [after] = normalizePayload(makePayload('2026-08-12T10:34:29Z', '2026-08-12T08:20:00Z'), sourceMeta)

  // Changing only published_at / knowledge_time leaves the normalized-record digest identical.
  assert.equal(before.fingerprint, after.fingerprint)

  const beforeNote = buildCommitteeNote(buildInterpretation(before))
  const afterNote = buildCommitteeNote(buildInterpretation(after))
  assert.match(beforeNote.plainText, /Captured-edition source published: 2026-08-12T07:00:00\.000Z/)
  assert.match(afterNote.plainText, /Captured-edition source published: 2026-08-12T10:34:29\.000Z/)
  assert.match(afterNote.plainText, /Captured-edition knowledge clock: 2026-08-12T08:20:00\.000Z/)
  assert.notEqual(beforeNote.plainText, afterNote.plainText)
  assert.match(afterNote.plainText, /Normalized-record digest \(SHA-256; selected normalized feed fields only; excludes published\/knowledge clocks, this note, and original file\):/)
})

test('July inflation and house articles link to dated BLS/NYFed/OFR archives and label rolling portals honestly', () => {
  const julyRaw = JSON.parse(readFileSync(new URL('../content/july-inflation-headlines-quiet-internals-split.json', import.meta.url), 'utf8'))
  const julyStory = normalizeHouseArticle(julyRaw)
  const julyNote = buildCommitteeNote(julyStory)

  assert.match(julyNote.plainText, /USDL-26-1378\]: https:\/\/www\.bls\.gov\/news\.release\/archives\/cpi_08122026\.htm/)
  assert.match(julyNote.plainText, /USDL-26-1380\]: https:\/\/www\.bls\.gov\/news\.release\/archives\/ppi_08132026\.htm/)
  assert.match(julyNote.plainText, /USDL-26-1379\]: https:\/\/www\.bls\.gov\/news\.release\/archives\/realer_08122026\.htm/)
  assert.match(julyNote.markdown, /https:\/\/www\.bls\.gov\/news\.release\/archives\/cpi_08122026\.htm/)
  assert.doesNotMatch(julyNote.plainText, /Normalized-record digest|Source revision SHA-256/)
  assert.doesNotMatch(julyNote.markdown, /Normalized-record digest|Source revision SHA-256/)
  assert.doesNotMatch(julyNote.plainText, /cpi\.nr0\.htm|ppi\.nr0\.htm|realer\.nr0\.htm/)
  assert.doesNotMatch(julyNote.markdown, /cpi\.nr0\.htm|ppi\.nr0\.htm|realer\.nr0\.htm/)
  assert.doesNotMatch(julyNote.plainText, /[\u2013\u2014]/)

  for (const filename of [
    'sofr-dvp-repo-bounded-daily-funding-snapshot.json',
    'erosion-limited-cross-market-confirmation.json',
  ]) {
    const raw = JSON.parse(readFileSync(new URL(`../content/${filename}`, import.meta.url), 'utf8'))
    const note = buildCommitteeNote(normalizeHouseArticle(raw))
    assert.match(note.plainText, /https:\/\/markets\.newyorkfed\.org\/api\/rates\/secured\/sofr\/search\.json\?startDate=2026-08-11&endDate=2026-08-12/)
    assert.match(note.plainText, /https:\/\/data\.financialresearch\.gov\/v1\/series\/timeseries\?mnemonic=REPO-DVP_OV_TOT-P&start_date=2026-08-10&end_date=2026-08-11/)
    assert.match(note.plainText, /rolling portal; no static daily HTML archive/)
    assert.doesNotMatch(note.plainText, /\/sofr\/last\/30\.json/)
  }

  const erosionRaw = JSON.parse(readFileSync(new URL('../content/erosion-limited-cross-market-confirmation.json', import.meta.url), 'utf8'))
  const erosionNote = buildCommitteeNote(normalizeHouseArticle(erosionRaw))
  assert.match(erosionNote.plainText, /unavailable on Undertow's rolling public window/)
})

test('assets/app.js copies plain and Markdown committee notes on briefing pages without touching history', async () => {
  const script = readFileSync(new URL('../assets/app.js', import.meta.url), 'utf8')
  const copied = []
  let replaceStateCalls = 0
  let printCalls = 0

  function makeEl(attrs = {}) {
    const listeners = {}
    return {
      dataset: attrs.dataset || {},
      textContent: attrs.textContent || '',
      addEventListener(event, fn) { listeners[event] = fn },
      click() { listeners.click?.() },
    }
  }

  const plainBtn = makeEl({ dataset: { copyNote: 'plain' } })
  const mdBtn = makeEl({ dataset: { copyNote: 'markdown' } })
  const printBtn = makeEl({ dataset: { printNote: '' } })
  const statusEl = makeEl()
  const plainPre = makeEl({ textContent: 'PLAIN TEXT FALLBACK' })
  const dataEl = makeEl({ textContent: JSON.stringify({ plainText: 'PLAIN COMMITTEE NOTE', markdown: 'MARKDOWN COMMITTEE NOTE' }) })
  const noteSection = {
    querySelectorAll(sel) {
      return sel === '[data-copy-note]' ? [plainBtn, mdBtn] : []
    },
    querySelector(sel) {
      return sel === '[data-print-note]' ? printBtn : null
    },
  }

  const elementsById = {
    'committee-note': noteSection,
    committeeNoteData: dataEl,
    committeeNotePlain: plainPre,
    committeeNoteStatus: statusEl,
  }

  const sandbox = {
    document: {
      getElementById: (id) => elementsById[id] || null,
      querySelectorAll: () => [],
    },
    window: {
      location: { href: 'https://myquantdoesntspeakenglish.com/interpreted/sample', search: '' },
      history: { replaceState() { replaceStateCalls += 1 } },
      print() { printCalls += 1 },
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
  plainBtn.click()
  await Promise.resolve()
  assert.equal(copied[0], 'PLAIN COMMITTEE NOTE')
  assert.match(statusEl.textContent, /Copied committee note/)

  mdBtn.click()
  await Promise.resolve()
  assert.equal(copied[1], 'MARKDOWN COMMITTEE NOTE')
  assert.match(statusEl.textContent, /Copied Markdown citation/)

  printBtn.click()
  assert.equal(printCalls, 1)
  assert.equal(replaceStateCalls, 0)
})

test('collectSourceCorrections and storyUpdatedIso keep /corrections, JSON-LD, and sitemap aligned on corrected records', () => {
  const correctedStory = {
    id: 'seiche:investigation:the-282-billion-settlement-test',
    product: 'seiche',
    title: 'The $282 billion day hiding inside a calm money market',
    dek: 'SOFR is below IORB while a large Treasury settlement lands on August 18.',
    url: 'https://seiche.info/investigations/the-282-billion-settlement-test/',
    beat: 'funding-plumbing',
    editorialClass: 'investigation',
    articleType: 'investigation',
    publicationStatus: 'PUBLISHED',
    published: '2026-08-12T16:04:29+05:30',
    eventTime: '2026-08-12T08:20:00Z',
    knowledgeTime: '2026-08-12T08:20:00Z',
    evidenceStatus: 'POINT_IN_TIME_REVIEWED_ANALYSIS',
    contribution: 'dated_forward_test',
    limitation: 'Derived estimate.',
    fingerprint: fp('c'),
    corrections: [{
      correctedAt: '2026-08-14T00:58:39+05:30',
      fields: ['published_at', 'modified_at', 'clocks.knowledge_time'],
      note: 'The clocks were corrected; the analysis and figures were unchanged.',
    }],
  }
  const interp = buildInterpretation(correctedStory)
  assert.equal(storyUpdatedIso(correctedStory), '2026-08-13T19:28:39.000Z')
  assert.equal(storyUpdatedIso(interp), '2026-08-13T19:28:39.000Z')

  const entries = collectSourceCorrections([
    correctedStory,
    { ...correctedStory, id: 'seiche:draft', publicationStatus: 'DRAFT' },
    { ...correctedStory, id: 'seiche:uncorrected', corrections: [] },
  ])
  assert.equal(entries.length, 1)
  assert.equal(entries[0].id, 'seiche:investigation:the-282-billion-settlement-test')
  assert.equal(entries[0].correctedAt, '2026-08-14T00:58:39+05:30')
  assert.equal(entries[0].correctedAtUtc, '2026-08-13T19:28:39.000Z')
  assert.equal(entries[0].briefingUrl, 'https://myquantdoesntspeakenglish.com/interpreted/seiche-investigation-the-282-billion-settlement-test')
  assert.deepEqual(entries[0].fields, ['published_at', 'modified_at', 'clocks.knowledge_time'])
})
