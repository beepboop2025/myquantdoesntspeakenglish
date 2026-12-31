import test from 'node:test'
import assert from 'node:assert/strict'
import { buildInterpretation, interpretationQualityIssues } from '../scripts/lib.mjs'

const fp = (ch) => ch.repeat(64)

const baseStory = (overrides = {}) => ({
  id: 'example:1',
  product: 'liquilens',
  title: 'Example title',
  dek: 'Example summary.',
  url: 'https://liquilens.in/example',
  beat: 'wire',
  editorialClass: 'full_story',
  articleType: 'full_story',
  publicationStatus: 'PUBLISHED',
  published: '2026-12-04T12:00:00Z',
  eventTime: '2026-12-04T00:00:00Z',
  knowledgeTime: '2026-12-04T12:00:00Z',
  evidenceStatus: 'DERIVED',
  contribution: 'fresh_longitudinal_delta',
  limitation: 'Bounded source limitation for research use only.',
  fingerprint: fp('a'),
  ...overrides,
})

test('keyNumber preserves decimal captions, full-word units, and skips calendar/ISO dates', () => {
  const ndfi = buildInterpretation(baseStory({
    id: 'liquilens-us-ndfi-34953-2026-09-30',
    title: 'Northpointe Bank reports NDFI loans equal to 5.83 times Tier 1 capital',
    dek: 'Northpointe Bank reports NDFI loans equal to 5.83 times Tier 1 capital.',
    contribution: 'cross_bank_private_credit_concentration',
  }))
  assert.deepEqual(ndfi.keyNumber, {
    value: '5.83 times',
    label: 'Northpointe Bank reports NDFI loans equal to 5.83 times Tier 1 capital.',
  })

  const seiche = buildInterpretation(baseStory({
    id: 'seiche:2026-09-24-daily',
    product: 'seiche',
    url: 'https://seiche.info/dispatches/2026-09-24-daily.html',
    title: 'Daily funding letter',
    dek: 'The board reads 44 out of 100, EROSION; the dated reserve path contributes 9.2 points; the pooled five-business-day event read is 6.6%; plumbing leads market pricing by +52 percentile points. The index is +1.7 against the last published letter.',
  }))
  assert.deepEqual(seiche.keyNumber, {
    value: '44 out of 100',
    label: "Seiche's funding score is 44 out of 100, in its EROSION regime, and is 1.7 points higher than in the previous letter.",
  })

  const caseFile = buildInterpretation(baseStory({
    id: 'liquilens:case-file:abhyudaya',
    articleType: 'case_file',
    editorialClass: 'case_file',
    title: 'The action-zone lens flagged Abhyudaya Co-operative Bank; the funding lens did not',
    dek: 'Action-zone lens: HIT, first flag 29 months before the recorded failure. Funding-fragility lens: MISS, with no pre-failure signal in this record.',
    verdicts: { action_zone: 'HIT', funding_fragility: 'MISS' },
    pointInTimeStatus: 'RECONSTRUCTED_LATER',
  }))
  assert.deepEqual(caseFile.keyNumber, {
    value: '29 months',
    label: 'Action-zone lens: HIT, first flag 29 months before the recorded failure.',
  })

  const settlement = buildInterpretation(baseStory({
    id: 'seiche:investigation:the-282-billion-settlement-test',
    product: 'seiche',
    url: 'https://seiche.info/investigations/the-282-billion-settlement-test.html',
    editorialClass: 'investigation',
    title: 'The $282 billion day hiding inside a calm money market',
    dek: 'SOFR is below IORB and the Standing Repo Facility is barely being touched. Seiche still flags August 18 because a large Treasury settlement lands while reserve balances sit below its estimated demand-curve kink.',
    contribution: 'dated_forward_test · cross_signal_divergence',
  }))
  assert.deepEqual(settlement.keyNumber, {
    value: '$282 billion',
    label: 'The $282 billion day hiding inside a calm money market',
  })

  const pausedScreen = buildInterpretation(baseStory({
    id: 'liquilens-india-au-sfb-2025-2026-09-30',
    title: 'AU Small Finance Bank has the highest research-only 12-month PD reading on the vetted board while review tiers are paused',
    dek: 'Review tiers are paused (tiers paused, research only) since 2026-11-03: Re-dating three co-operative bank failures removed a mis-dated event.',
    contribution: 'within_quarter_cross_bank_ranking',
  }))
  assert.equal(pausedScreen.keyNumber, undefined)
})

test('keyNumber never picks what the build check refuses: a bare year or a sentence that ends in a number', () => {
  const investigation = (dek) => buildInterpretation(baseStory({
    id: 'liquilens-undertow:investigation:who-buys-us-government-debt',
    product: 'liquilens-undertow',
    url: 'https://liquilens-undertow.com/investigations/who-buys-us-government-debt/',
    editorialClass: 'investigation',
    title: 'Who buys US government debt',
    dek,
  })).keyNumber
  const dealers = 'In 2010 dealers took more than half of the new notes and bonds.'
  assert.equal(investigation(`${dealers} This year they took 13 percent, and investment funds took 72.`), undefined)
  assert.deepEqual(investigation(`${dealers} This year they took 13% of them.`), {
    value: '13%',
    label: 'This year they took 13% of them.',
  })
})

test('Undertow source-grounded translations handle withheld-composite daily dispatches and preserve decimal extremes', () => {
  const common = {
    product: 'liquilens-undertow',
    url: 'https://liquilens-undertow.com/dispatch/2026-12-04.json',
    beat: 'cross-market-liquidity',
    limitation: 'PARTIAL means a composite is withheld. Research and market data, not investment advice.',
  }
  const baseDek = '3 of 9 segments score today; HY, EQUITY, ETF, FX, CN, BSTOCK publish observations with their composites withheld. The funding overlay reads STRAIN. The hottest qualifying measure is binance_btc_funding_24h, at percentile 44.2 of its own history; the coolest is binance_btc_basis_bp, at 17.6. Qualifying measures disagree inside at least one scored cell; every such cell\'s span is Agent/Desk tier today.'

  const withinTier = buildInterpretation(baseStory({
    ...common,
    id: 'liquilens-undertow:2026-12-04',
    title: 'CRYPTO moves tighter by 0.07 inside NORMAL; funding reads STRAIN.',
    dek: baseDek,
    contribution: 'within_tier_score_delta',
  }))
  assert.equal(withinTier.analysis.qualityGate, 'PASSED')
  assert.deepEqual(interpretationQualityIssues(withinTier), [])
  assert.match(withinTier.inEnglish, /score 3 of 9 market segments today/i)
  assert.match(withinTier.inEnglish, /composite tiers withheld, so those gaps are not an all-clear/i)
  assert.match(withinTier.inEnglish, /coolest \(17\.6\)/)
  assert.match(withinTier.analysis.whatChanged, /CRYPTO moved tighter by 0\.07 while staying in NORMAL/i)
  assert.doesNotMatch(withinTier.analysis.whatChanged, /like-for-like prior observation/i)

  const measureDelta = buildInterpretation(baseStory({
    ...common,
    id: 'liquilens-undertow:2026-12-01',
    title: 'CRYPTO measure falls 56.9 percentile points; segment tiers hold.',
    dek: `${baseDek} binance_btc_basis_bp moved from 92.1 to 35.1 of its own history between 2026-11-30 and 2026-12-01. This is a change in a published measure, not a validated composite or forecast.`,
    contribution: 'published_measure_delta',
  }))
  assert.equal(measureDelta.analysis.qualityGate, 'PASSED')
  assert.match(measureDelta.analysis.whatChanged, /binance_btc_basis_bp in CRYPTO moved from 92\.1 to 35\.1.*between 2026-11-30 and 2026-12-01 \(down 56\.9 percentile points\)/i)
  assert.match(measureDelta.analysis.whatChanged, /single-measure move, not a validated composite change/i)

  const tierChange = buildInterpretation(baseStory({
    ...common,
    id: 'liquilens-undertow:2026-11-27',
    title: 'IG moves STRAINED to NORMAL; funding reads STRAIN.',
    dek: baseDek,
    contribution: 'cross_market_tier_change',
  }))
  assert.equal(tierChange.analysis.qualityGate, 'PASSED')
  assert.match(tierChange.analysis.whatChanged, /Segment IG moved from STRAINED to NORMAL/i)

  const fundingChange = buildInterpretation(baseStory({
    ...common,
    id: 'liquilens-undertow:2026-11-10',
    title: 'Funding moves UNAVAILABLE to STRAIN; segment tiers hold.',
    dek: baseDek,
    contribution: 'funding_regime_change',
  }))
  assert.equal(fundingChange.analysis.qualityGate, 'PASSED')
  assert.match(fundingChange.analysis.whatChanged, /funding overlay moved from UNAVAILABLE to STRAIN/i)
  assert.doesNotMatch(fundingChange.inEnglish, /Its separate funding overlay reads STRAIN/)

  const noChange = buildInterpretation(baseStory({
    ...common,
    id: 'liquilens-undertow:2026-11-26',
    title: 'No segment changed tier; funding STRAIN persists.',
    dek: baseDek,
    contribution: 'bounded_no_change_record',
  }))
  assert.equal(noChange.analysis.qualityGate, 'PASSED')
  assert.match(noChange.analysis.whatChanged, /no qualifying tier change/i)
})

test('Seiche week-ahead uses singular wording when 1 dated event is registered', () => {
  const week = buildInterpretation(baseStory({
    id: 'seiche:2026-08-17-week-ahead',
    product: 'seiche',
    url: 'https://seiche.info/dispatches/2026-08-17-week-ahead.html',
    title: 'The Week Ahead 3',
    dek: "Issue 3 of the Monday letter. The composite reads 47, regime STRAIN. 5 pre-registered calls for the week and 1 dated items on the calendar. Last week's calls graded 2 of 4, misses first.",
    contribution: 'dated_forward_test',
  }))
  assert.match(week.inEnglish, /5 calls and 1 dated event\./)
  assert.match(week.analysis.whatChanged, /5 calls and 1 dated event before/)
})
