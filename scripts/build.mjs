import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  SITE_ORIGIN,
  SOURCES,
  applyContentStatus,
  applyReleasePolicy,
  buildAdvertiseMediaCard,
  buildAppFeed,
  buildAtomEntryContent,
  buildCommitteeNote,
  buildDeskSummaries,
  buildInterpretation,
  buildProductFeedStatuses,
  buildSignalPulse,
  buildStoryNeighbors,
  chooseLead,
  collectSourceCorrections,
  describeSourceFormat,
  mergeChannelFeeds,
  normalizeHouseArticle,
  normalizePayload,
  fleetRegistryIssues,
  interpretationQualityIssues,
  preserveStableClocks,
  productLabel,
  publicStoryUrl,
  selectPublicationCandidates,
  storyUpdatedIso,
  validAppCopyDocument,
} from './lib.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const cachePath = join(root, 'data', 'cache.json')
const appCopyPath = join(root, 'data', 'app-copy.json')
const publicationHoldsPath = join(root, 'data', 'publication-holds.json')
const publicationApprovalsPath = join(root, 'data', 'publication-approvals.json')
const contentStatusPath = join(root, 'data', 'content-status.json')
const releasePolicyPath = join(root, 'data', 'release-policy.json')
const fleetRegistryPath = join(root, 'data', 'fleet-registry.json')
const operatorProfilePath = join(root, 'data', 'operator-profile.json')
const BRAND_NAME = 'my quant doesn’t speak english'
const ORGANIZATION_ID = `${SITE_ORIGIN}/#organization`
const WEBSITE_ID = `${SITE_ORIGIN}/#website`
const GOOGLE_SITE_VERIFICATION = 'Mw8LFtq3k3i_VNKhP5aRgPYN31yx2j8o9S1v7Fl5cSo'
const escapeHtml = (value = '') => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;')

const escapeXml = escapeHtml
const isoDate = (value) => new Date(value).toISOString()
const shortDate = (value) => new Intl.DateTimeFormat('en-GB', {
  day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC',
}).format(new Date(value))

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'))
}

// The company that runs the site. Every page names it from this one record.
const OPERATOR = await loadOperator()
const COMPANY_LINE = `${escapeHtml(BRAND_NAME)} is run by ${OPERATOR.legalName}, CIN ${OPERATOR.registrationNumber}. Registered office: ${OPERATOR.office}. Questions and grievances: ${OPERATOR.contact}, <a href="mailto:${OPERATOR.email}">${OPERATOR.email}</a>.`
const COMPANY_FOOTER = `<p class="company-line">${COMPANY_LINE}</p>`
const SAME_COMPANY_LINE = `This site and the research products it draws on, LiquiLens, Seiche and Undertow, are run by the same company, ${OPERATOR.legalName}.`
const RESEARCH_LINE = `Research and information only. Not investment advice, not a credit rating, not an offer to buy or sell anything. ${OPERATOR.legalName} is not registered with SEBI as a research analyst or investment adviser.`

async function loadOperator() {
  const profile = await readJson(operatorProfilePath)
  const address = profile.registeredAddress || {}
  const contact = profile.grievanceContact || {}
  const required = {
    legalName: profile.legalName,
    registrationNumber: profile.registrationNumber,
    'registeredAddress.line1': address.line1,
    'registeredAddress.line2': address.line2,
    'registeredAddress.city': address.city,
    'registeredAddress.region': address.region,
    'registeredAddress.postalCode': address.postalCode,
    'registeredAddress.country': address.country,
    'grievanceContact.name': contact.name,
    'grievanceContact.title': contact.title,
    'grievanceContact.email': contact.email,
  }
  const blank = Object.entries(required)
    .filter(([, value]) => typeof value !== 'string' || !value.trim())
    .map(([label]) => label)
  if (profile.schema !== 'mqdnse.operator-profile.v1' || blank.length) {
    throw new Error(`data/operator-profile.json: incomplete operator record (${blank.join(', ') || 'schema'})`)
  }
  return {
    legalName: escapeHtml(profile.legalName),
    registrationNumber: escapeHtml(profile.registrationNumber),
    office: escapeHtml(`${address.line1}, ${address.line2}, ${address.city}, ${address.region} ${address.postalCode}, ${address.country}`),
    contact: escapeHtml(`${contact.name}, ${contact.title}`),
    email: escapeHtml(contact.email),
  }
}

async function loadFleetRegistry() {
  const registry = await readJson(fleetRegistryPath)
  const issues = fleetRegistryIssues(registry)
  if (issues.length) throw new Error(`fleet registry failed closed: ${issues.join('; ')}`)
  return registry
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': `mqdnse-builder/0.1 (+${SITE_ORIGIN})` },
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

async function readCache() {
  try { return await readJson(cachePath) } catch { return { feeds: {}, statuses: {} } }
}

async function syncFeeds() {
  const cached = await readCache()
  if (process.env.MYQUANT_USE_REVIEWED_CACHE === '1') {
    if (cached.schema !== 'mqdnse.feed-cache.v2'
      || !cached.channels
      || !cached.channelStatuses
      || !cached.feeds
      || !cached.statuses) {
      throw new Error('reviewed cache mode requires a complete mqdnse.feed-cache.v2 receipt')
    }
    return cached
  }
  const channels = {}
  const channelStatuses = {}
  const legacyPrimaryChannels = new Set([
    'liquilens-desk', 'seiche-dispatches', 'undertow-dispatches',
  ])

  for (const source of SOURCES) {
    try {
      const payload = await fetchJson(source.url)
      const normalized = normalizePayload(payload, source)
      const previous = Array.isArray(cached.channels?.[source.id])
        ? cached.channels[source.id]
        : legacyPrimaryChannels.has(source.id) && Array.isArray(cached.feeds?.[source.product])
          ? cached.feeds[source.product]
          : []
      channels[source.id] = preserveStableClocks(normalized, previous)
      channelStatuses[source.id] = { state: 'live', detail: `${channels[source.id].length} records` }
    } catch (error) {
      const reason = String(error?.message || error).replaceAll(/\s+/g, ' ').slice(0, 180)
      const fallback = Array.isArray(cached.channels?.[source.id])
        ? cached.channels[source.id]
        : legacyPrimaryChannels.has(source.id) && Array.isArray(cached.feeds?.[source.product])
          ? cached.feeds[source.product]
          : []
      if (!fallback.length) throw new Error(`${source.label}: ${reason}; no cache available`)
      channels[source.id] = fallback
      channelStatuses[source.id] = {
        state: 'cached',
        detail: `${fallback.length} records · refresh failed: ${reason}`,
      }
      console.warn(`[feed-cache] ${source.id} degraded; using cached records (${reason})`)
    }
  }

  const feeds = mergeChannelFeeds(channels)
  const statuses = buildProductFeedStatuses(channelStatuses, feeds)
  const next = {
    schema: 'mqdnse.feed-cache.v2',
    syncedAt: new Date().toISOString(),
    channels,
    channelStatuses,
    feeds,
    statuses,
  }
  await mkdir(dirname(cachePath), { recursive: true })
  const changed = JSON.stringify(cached.channels) !== JSON.stringify(channels)
    || JSON.stringify(cached.channelStatuses) !== JSON.stringify(channelStatuses)
    || JSON.stringify(cached.feeds) !== JSON.stringify(feeds)
    || JSON.stringify(cached.statuses) !== JSON.stringify(statuses)
  if (changed) {
    await writeFile(cachePath, `${JSON.stringify(next, null, 2)}\n`)
  }
  return next
}

async function loadHouseArticles() {
  const dir = join(root, 'content')
  const names = (await readdir(dir)).filter((name) => name.endsWith('.json')).sort()
  const records = []
  for (const name of names) {
    const raw = await readJson(join(dir, name))
    const normalized = normalizeHouseArticle(raw)
    if (!normalized) throw new Error(`${name}: invalid or unpublished house article`)
    records.push(normalized)
  }
  return records
}

function head({ title, description, canonical, type = 'website' }) {
  return `
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="google-site-verification" content="${GOOGLE_SITE_VERIFICATION}">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="canonical" href="${escapeHtml(canonical)}">
  <link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
  <link rel="alternate" type="application/feed+json" href="${SITE_ORIGIN}/feed.json" title="${BRAND_NAME}">
  <link rel="alternate" type="application/atom+xml" href="${SITE_ORIGIN}/feed.xml" title="${BRAND_NAME}">
  <link rel="ai-catalog" type="application/json" href="/.well-known/ai-catalog.json">
  <meta name="theme-color" content="#1746d1">
  <meta property="og:type" content="${type}">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${escapeHtml(canonical)}">
  <meta property="og:image" content="${SITE_ORIGIN}/assets/og-card.svg">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="stylesheet" href="/assets/styles.css">`
}

function masthead() {
  return `<header class="site-head">
    <a class="wordmark" href="/" aria-label="${BRAND_NAME} home">
      <span>my quant</span><span>doesn’t speak</span><span>english.com</span>
    </a>
    <nav aria-label="Primary">
      <a href="/#signals">How it works</a>
      <a href="/#wire">All articles</a>
      <a href="/coverage">Coverage</a>
      <a href="/follow">Follow</a>
      <a href="/articles/why-the-quant-needs-subtitles">House rules</a>
      <a class="nav-ad" href="/advertise">Advertise, tastefully</a>
    </nav>
  </header>`
}

function storyCard(story, index, consumerCopy) {
  const label = productLabel(story.product)
  const interpreted = buildInterpretation(story, consumerCopy?.[story.id])
  const url = publicStoryUrl(story)
  const lane = interpreted
    ? story.articleType === 'case_file'
      ? 'Interpreted case file'
      : story.articleType === 'investigation'
        ? 'Interpreted investigation'
        : 'Interpreted'
    : story.editorialClass === 'house_investigation' ? 'MyQuant analysis' : 'House note'
  const summary = interpreted?.inEnglish || story.dek
  const publishedIso = isoDate(story.published)
  const publishedDate = publishedIso.slice(0, 10)
  const eventParsed = Number.isFinite(Date.parse(story.eventTime))
  const eventDate = eventParsed ? isoDate(story.eventTime).slice(0, 10) : ''
  const eventClockTag = eventParsed && eventDate !== publishedDate
    ? `<span class="story-event-clock">Event ${escapeHtml(shortDate(story.eventTime))}</span>`
    : ''
  return `<li class="story-card" data-story data-product="${escapeHtml(story.product)}" data-published="${escapeHtml(publishedDate)}" data-published-iso="${escapeHtml(publishedIso)}" data-event-date="${escapeHtml(eventDate)}" data-search="${escapeHtml(`${story.title} ${story.dek} ${story.beat} ${label}`.toLowerCase())}">
    <div class="story-index">${String(index + 1).padStart(2, '0')}</div>
    <article>
      <div class="story-meta"><span class="product product-${escapeHtml(story.product)}">${escapeHtml(label)}</span><time datetime="${escapeHtml(publishedIso)}">${escapeHtml(shortDate(story.published))}</time>${eventClockTag}<span>${escapeHtml(lane)}</span></div>
      ${story.contentNotice ? `<p class="content-notice"><strong>${escapeHtml(story.contentNotice.status)}</strong> · ${escapeHtml(story.contentNotice.summary)}</p>` : ''}
      <h3><a href="${escapeHtml(url)}">${escapeHtml(story.title)}</a></h3>
      <p>${escapeHtml(summary)}</p>
      <div class="evidence-line"><span>${escapeHtml(story.evidenceStatus)}</span><span>${escapeHtml(story.contribution)}</span></div>
    </article>
    <aside><b>Boundary</b><p>${escapeHtml(story.limitation)}</p><a href="${escapeHtml(url)}">${interpreted ? 'Read in plain English' : 'Read MyQuant analysis'} →</a></aside>
  </li>`
}

function sourceStatus(cache, product, publicCount, deskSummary) {
  const status = cache.statuses[product] || { state: 'gap', detail: 'status unavailable' }
  const publicState = status.state === 'live' ? 'connected' : status.state
  const latestPart = deskSummary?.latestPublished
    ? `latest <time datetime="${escapeHtml(deskSummary.latestPublished)}">${escapeHtml(shortDate(deskSummary.latestPublished))}</time>`
    : 'no published readings on file'
  const detailHtml = status.state === 'cached'
    ? `${escapeHtml(status.detail || `${publicCount} articles · latest check failed`)} · ${latestPart}`
    : `${publicCount} article${publicCount === 1 ? '' : 's'} · ${latestPart}`
  return `<li data-state="${escapeHtml(status.state)}"><a class="status-band__link" href="/?product=${escapeHtml(product)}#wire"><span>${escapeHtml(productLabel(product))}</span><b>${escapeHtml(publicState)}</b><small>${detailHtml}</small></a></li>`
}

function renderDeskSnapshot(deskSummaries) {
  const cards = deskSummaries.map((desk) => {
    const countLabel = `${desk.count} reading${desk.count === 1 ? '' : 's'} on file`
    const datesHtml = desk.latestPublished
      ? `<p class="desk-card__dates"><span>Published <time datetime="${escapeHtml(desk.latestPublished)}">${escapeHtml(shortDate(desk.latestPublished))}</time></span>${desk.latestEventTime && desk.latestEventDate !== desk.latestPublishedDate ? `<span>Event <time datetime="${escapeHtml(desk.latestEventTime)}">${escapeHtml(shortDate(desk.latestEventTime))}</time></span>` : ''}</p>`
      : '<p class="desk-card__dates"><span>No published readings on file yet.</span></p>'
    const headlineHtml = desk.latestUrl && desk.latestTitle
      ? `<p class="desk-card__latest"><a href="${escapeHtml(desk.latestUrl)}">${escapeHtml(desk.latestTitle)}</a></p>`
      : '<p class="desk-card__latest">Awaiting the next eligible source publication.</p>'
    return `<article class="desk-card" data-desk-card="${escapeHtml(desk.product)}" data-desk-latest="${escapeHtml(desk.latestPublishedDate || '')}">
      <div class="desk-card__head"><span class="product product-${escapeHtml(desk.product)}">${escapeHtml(desk.label)}</span><small>${escapeHtml(countLabel)}</small></div>
      ${datesHtml}
      ${headlineHtml}
      <div class="desk-card__actions">
        <button type="button" class="desk-card__filter" data-filter="${escapeHtml(desk.product)}">Filter ${escapeHtml(desk.label)}</button>
        ${desk.latestUrl ? `<a href="${escapeHtml(desk.latestUrl)}">Open latest →</a>` : ''}
      </div>
    </article>`
  }).join('')
  return `<section class="desk-snapshot" aria-labelledby="desk-snapshot-title">
    <header class="desk-snapshot__head">
      <div><p class="eyebrow">LATEST BY DESK / SOURCE-DATED CHECK</p><h3 id="desk-snapshot-title">Newest source-dated reading on file for each desk.</h3></div>
      <p>Each desk publishes on its own cadence. Dates reflect the latest published record in this archive, not a promise of daily updates.</p>
    </header>
    <div class="desk-snapshot__grid">${cards}</div>
  </section>`
}

function renderStorySequence(neighbor) {
  if (!neighbor) return ''
  const olderHtml = neighbor.older
    ? `<a class="story-sequence__link" href="${escapeHtml(neighbor.older.url)}"><span>← Older ${escapeHtml(neighbor.label)} reading</span><time datetime="${escapeHtml(neighbor.older.published)}">${escapeHtml(shortDate(neighbor.older.published))}</time><strong>${escapeHtml(neighbor.older.title)}</strong></a>`
    : `<div class="story-sequence__empty"><span>Older ${escapeHtml(neighbor.label)} reading</span><strong>Earliest ${escapeHtml(neighbor.label)} reading in this archive.</strong></div>`
  const newerHtml = neighbor.newer
    ? `<a class="story-sequence__link" href="${escapeHtml(neighbor.newer.url)}"><span>Newer ${escapeHtml(neighbor.label)} reading →</span><time datetime="${escapeHtml(neighbor.newer.published)}">${escapeHtml(shortDate(neighbor.newer.published))}</time><strong>${escapeHtml(neighbor.newer.title)}</strong></a>`
    : `<div class="story-sequence__empty"><span>Newer ${escapeHtml(neighbor.label)} reading</span><strong>Latest ${escapeHtml(neighbor.label)} reading on file.</strong></div>`
  return `<nav class="story-sequence" aria-label="More readings from ${escapeHtml(neighbor.label)}">
    ${olderHtml}
    <a class="story-sequence__hub" href="/?product=${escapeHtml(neighbor.product)}#wire"><span>Reading ${neighbor.deskRank} of ${neighbor.deskCount}</span><strong>All ${escapeHtml(neighbor.label)} readings</strong></a>
    ${newerHtml}
  </nav>`
}

const GRAPH_PRODUCTS = [
  { id: 'seiche', label: 'Seiche', layer: 'System' },
  { id: 'liquilens', label: 'LiquiLens', layer: 'Institution' },
  { id: 'liquilens-undertow', label: 'Undertow', layer: 'Market' },
  { id: 'myquant', label: 'House', layer: 'Editorial' },
]

function cadenceSvg(pulse, windowSize = 14) {
  const days = pulse.days.slice(-windowSize)
  const width = 760
  const height = 252
  const left = 46
  const right = 18
  const top = 22
  const baseline = 198
  const chartHeight = baseline - top
  const step = (width - left - right) / Math.max(1, days.length)
  const barWidth = Math.max(5, step - Math.min(10, step * 0.28))
  const max = Math.max(1, ...days.map((day) => Object.values(day.counts).reduce((sum, count) => sum + count, 0)))
  const labelEvery = Math.max(1, Math.ceil(days.length / 7))
  const bars = days.map((day, index) => {
    const x = left + index * step + (step - barWidth) / 2
    let y = baseline
    const total = Object.values(day.counts).reduce((sum, count) => sum + count, 0)
    const segments = GRAPH_PRODUCTS.map((product) => {
      const count = day.counts[product.id] || 0
      if (!count) return ''
      const segmentHeight = Math.max(4, count / max * chartHeight)
      y -= segmentHeight
      return `<rect class="pulse-${product.id}" x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${barWidth.toFixed(2)}" height="${segmentHeight.toFixed(2)}" rx="2" />`
    }).join('')
    const label = index % labelEvery === 0 || index === days.length - 1
      ? `<text x="${(x + barWidth / 2).toFixed(2)}" y="226" text-anchor="middle">${escapeHtml(day.date.slice(5))}</text>`
      : ''
    const detail = GRAPH_PRODUCTS.map((product) => `${product.label} ${day.counts[product.id] || 0}`).join(', ')
    return `<g class="cadence-day" data-date="${day.date}" tabindex="0"><title>${day.date}: ${total} records; ${detail}</title>${segments}${label}</g>`
  }).join('')
  const grid = [0, .5, 1].map((ratio) => {
    const y = baseline - ratio * chartHeight
    return `<g class="cadence-grid"><line x1="${left}" x2="${width - right}" y1="${y}" y2="${y}"/><text x="${left - 10}" y="${y + 4}" text-anchor="end">${Math.round(max * ratio)}</text></g>`
  }).join('')
  return `<svg id="cadenceChart" viewBox="0 0 ${width} ${height}" role="img" aria-label="Published articles per day over the latest ${days.length} days, stacked by product"><desc>Interactive article cadence chart. Use the range controls to show seven, fourteen, or twenty-eight days.</desc>${grid}${bars}</svg>`
}

function mixGraphic(pulse) {
  let offset = 0
  const rings = GRAPH_PRODUCTS.map((product) => {
    const count = pulse.totals[product.id] || 0
    const percent = pulse.recordCount ? count / pulse.recordCount * 100 : 0
    const circle = `<circle class="mix-${product.id}" cx="80" cy="80" r="58" pathLength="100" stroke-dasharray="${percent.toFixed(3)} ${(100 - percent).toFixed(3)}" stroke-dashoffset="${(-offset).toFixed(3)}"/>`
    offset += percent
    return circle
  }).join('')
  const legend = GRAPH_PRODUCTS.map((product) => {
    const count = pulse.totals[product.id] || 0
    const percent = pulse.recordCount ? Math.round(count / pulse.recordCount * 100) : 0
    return `<button type="button" data-route-filter="${product.id}"><i class="mix-${product.id}"></i><span>${product.label}</span><b>${count}</b><small>${percent}%</small></button>`
  }).join('')
  return `<div class="mix-wrap"><svg class="mix-ring" viewBox="0 0 160 160" role="img" aria-label="Source mix across ${pulse.recordCount} published articles">${rings}<text x="80" y="75" text-anchor="middle">${pulse.recordCount}</text><text x="80" y="94" text-anchor="middle">articles</text></svg><div class="mix-legend">${legend}</div></div>`
}

function signalMap() {
  return `<svg class="signal-map" viewBox="0 0 920 278" role="group" aria-labelledby="signal-map-title signal-map-desc">
    <title id="signal-map-title">The complete public evidence route</title>
    <desc id="signal-map-desc">Select Seiche for system funding, LiquiLens for institutions, Undertow for market exits, or the house desk for plain-English editorial notes.</desc>
    <path class="route-line" d="M126 132 C220 30 248 30 342 132 S464 234 558 132 S680 30 774 132"/>
    <path class="route-current" d="M126 132 C220 30 248 30 342 132 S464 234 558 132 S680 30 774 132"/>
    <g class="route-node route-seiche" data-route-filter="seiche" role="button" tabindex="0" aria-label="Filter to Seiche system-funding articles" transform="translate(52 82)"><rect width="148" height="100" rx="50"/><text x="74" y="43" text-anchor="middle">01 / SYSTEM</text><text class="node-name" x="74" y="66" text-anchor="middle">SEICHE</text></g>
    <g class="route-node route-liquilens" data-route-filter="liquilens" role="button" tabindex="0" aria-label="Filter to LiquiLens institution articles" transform="translate(268 82)"><rect width="148" height="100" rx="50"/><text x="74" y="43" text-anchor="middle">02 / INSTITUTION</text><text class="node-name" x="74" y="66" text-anchor="middle">LIQUILENS</text></g>
    <g class="route-node route-undertow" data-route-filter="liquilens-undertow" role="button" tabindex="0" aria-label="Filter to Undertow market-exit articles" transform="translate(484 82)"><rect width="148" height="100" rx="50"/><text x="74" y="43" text-anchor="middle">03 / MARKET</text><text class="node-name" x="74" y="66" text-anchor="middle">UNDERTOW</text></g>
    <g class="route-node route-myquant" data-route-filter="myquant" role="button" tabindex="0" aria-label="Filter to original house reporting" transform="translate(700 82)"><rect width="168" height="100" rx="50"/><text x="84" y="43" text-anchor="middle">04 / EDITORIAL</text><text class="node-name" x="84" y="66" text-anchor="middle">SUBTITLES</text></g>
    <text class="map-hint" x="460" y="254" text-anchor="middle">CLICK A DESK TO FILTER THE ARTICLES</text>
  </svg>`
}

function signalCockpit(pulse) {
  return `<section class="signal-cockpit" id="signals" aria-labelledby="signals-title">
    <header class="cockpit-head"><div><p class="eyebrow">THE DIRECT READING NETWORK, MAPPED</p><h2 id="signals-title">Three compatible desks.<br><em>A translator at the end.</em></h2></div><p>Every mark below comes from a source-published article. The wider fleet remains visible in the coverage ledger without being blended into these readings.</p></header>
    <div class="cockpit-grid">
      <article class="flow-panel"><header><span>A / SIGNAL ROUTE</span><p>System pressure becomes institution context, market-exit context, then an explanation you can inspect.</p></header>${signalMap()}</article>
      <article class="cadence-panel"><header><div><span>B / ARTICLE CADENCE</span><p>Published output, stacked by the desk that produced it.</p></div><div class="range-buttons" role="group" aria-label="Article cadence range"><button type="button" data-window="7" aria-pressed="false">7D</button><button type="button" data-window="14" class="active" aria-pressed="true">14D</button><button type="button" data-window="28" aria-pressed="false">28D</button></div></header>${cadenceSvg(pulse)}</article>
      <article class="mix-panel"><header><span>C / SOURCE MIX</span><p>What this reading room is actually made of.</p></header>${mixGraphic(pulse)}</article>
    </div>
    <script id="signalPulseData" type="application/json">${JSON.stringify(pulse).replaceAll('<', '\\u003c')}</script>
  </section>`
}

const ANALYSIS_MODE_LABELS = Object.freeze({
  DIRECT_READING_SOURCE: 'Direct readings',
  UPSTREAM_EVIDENCE: 'Upstream evidence',
  UPSTREAM_VIA_PRODUCT: 'Published through a product',
  RESEARCH_ONLY: 'Research only',
  DELIVERY_SURFACE: 'Delivery surface',
  EDITORIAL_PUBLISHER: 'Editorial publisher',
  PRIVATE_AUTHORITY: 'Private review authority',
  PAUSED_CLIENT: 'Paused client',
  ADJACENT_EVIDENCE: 'Separate evidence domain',
})

function projectCountByGroup(registry) {
  return Object.fromEntries(['core', 'module', 'adjacent'].map((group) => [
    group,
    registry.projects.filter((project) => project.group === group).length,
  ]))
}

function fleetProjectCard(project, storyCounts = {}, cache = {}, deskByProduct = {}) {
  const analysis = project.analysis
  const deskProduct = analysis.product || (analysis.mode === 'EDITORIAL_PUBLISHER' ? 'myquant' : null)
  const desk = deskProduct ? deskByProduct[deskProduct] || null : null
  const directCount = analysis.product ? storyCounts[analysis.product] || 0 : null
  const sourceState = analysis.product ? cache.statuses?.[analysis.product]?.state || 'gap' : null
  const title = project.url
    ? `<a href="${escapeHtml(project.url)}">${escapeHtml(project.label)} ↗</a>`
    : escapeHtml(project.label)
  const latestLine = desk?.latestPublished
    ? `<p class="coverage-freshness">Latest on file: <time datetime="${escapeHtml(desk.latestPublished)}">${escapeHtml(shortDate(desk.latestPublished))}</time>${desk.latestEventTime && desk.latestEventDate !== desk.latestPublishedDate ? ` · event ${escapeHtml(shortDate(desk.latestEventTime))}` : ''} · <a href="/?product=${escapeHtml(desk.product)}#wire">Open in reading room →</a></p>`
    : desk
      ? '<p class="coverage-freshness">No published readings on file yet.</p>'
      : ''
  const direct = directCount === null
    ? (desk ? `<p class="coverage-count"><strong>${desk.count}</strong> house article${desk.count === 1 ? '' : 's'}</p>${latestLine}` : '')
    : `<p class="coverage-count"><strong>${directCount}</strong> current reading${directCount === 1 ? '' : 's'} · ${escapeHtml(sourceState)}</p>${latestLine}`
  return `<article class="coverage-card" data-mode="${escapeHtml(analysis.mode)}">
    <div class="coverage-card__meta"><span>${escapeHtml(project.group || 'network')}</span><b>${escapeHtml(ANALYSIS_MODE_LABELS[analysis.mode] || analysis.mode)}</b></div>
    <h3>${title}</h3>
    <p>${escapeHtml(project.role)}</p>
    ${direct}
    <aside>${escapeHtml(analysis.reason)}</aside>
  </article>`
}

function renderFleetSummary(registry, storyCounts, cache) {
  const groups = projectCountByGroup(registry)
  const direct = registry.projects.filter((project) => project.analysis.mode === 'DIRECT_READING_SOURCE')
  const directReadings = direct.reduce((total, project) => total + (storyCounts[project.analysis.product] || 0), 0)
  return `<section class="fleet-summary" aria-labelledby="fleet-summary-title">
    <div>
      <p class="eyebrow">WHOLE FLEET / NO PHANTOM COVERAGE</p>
      <h2 id="fleet-summary-title">Every registered project accounted for.<br><em>Only compatible readings analyzed.</em></h2>
      <p>${registry.projects.length} registered family projects are mapped: ${groups.core} core repositories, ${groups.module} research modules, and ${groups.adjacent} adjacent surfaces. ${direct.length} desks currently publish the ${directReadings} specialist readings analyzed here.</p>
    </div>
    <dl>
      <div><dt>Direct</dt><dd>${direct.length} desks</dd></div>
      <div><dt>Readings</dt><dd>${directReadings}</dd></div>
      <div><dt>Mapped</dt><dd>${registry.projects.length}</dd></div>
      <div><dt>Silent omissions</dt><dd>0</dd></div>
    </dl>
    <a href="/coverage">Inspect the complete coverage ledger →</a>
  </section>`
}

function renderAnalysisStandard(stories, consumerCopy) {
  const interpretations = stories
    .filter((story) => story.product !== 'myquant')
    .map((story) => buildInterpretation(story, consumerCopy?.[story.id]))
  const passed = interpretations.filter((interpretation) => interpretation?.analysis.qualityGate === 'PASSED').length
  const reviewed = interpretations.filter((interpretation) => interpretation?.copyState === 'REVIEWED').length
  return `<section class="analysis-standard" aria-labelledby="analysis-standard-title">
    <header>
      <p class="eyebrow">ANALYSIS QUALITY / FAIL-CLOSED</p>
      <h2 id="analysis-standard-title">A reading needs more than<br><em>a rewritten headline.</em></h2>
      <p>${passed} of ${interpretations.length} specialist readings pass the structural analysis gate. ${reviewed} use revision-bound reviewed copy; the rest are labelled deterministic and source-grounded.</p>
    </header>
    <ol>
      <li><span>01</span><b>What the source says</b><p>Keep the canonical claim and URL attached.</p></li>
      <li><span>02</span><b>What changed</b><p>Name the comparison—or say there is none.</p></li>
      <li><span>03</span><b>Why it matters</b><p>Explain the mechanism, not the label.</p></li>
      <li><span>04</span><b>What to check next</b><p>Make the next revision falsifiable.</p></li>
      <li><span>05</span><b>Where it stops</b><p>Print the clock, evidence state, and limit.</p></li>
    </ol>
  </section>`
}

function renderCoverage(registry, cache, stories) {
  const counts = Object.fromEntries(['liquilens', 'seiche', 'liquilens-undertow', 'myquant']
    .map((product) => [product, stories.filter((story) => story.product === product).length]))
  const deskByProduct = Object.fromEntries(buildDeskSummaries(stories, cache.statuses).map((desk) => [desk.product, desk]))
  const groups = projectCountByGroup(registry)
  const familyCards = ['core', 'module', 'adjacent'].map((group) => `
    <section class="coverage-group" aria-labelledby="coverage-${group}">
      <header><p class="eyebrow">${escapeHtml(group.toUpperCase())} / ${groups[group]} PROJECTS</p><h2 id="coverage-${group}">${group === 'core' ? 'Product and evidence owners' : group === 'module' ? 'Declared research modules' : 'Clients, listings, sites, and authorities'}</h2></header>
      <div>${registry.projects.filter((project) => project.group === group).map((project) => fleetProjectCard(project, counts, cache, deskByProduct)).join('')}</div>
    </section>`).join('')
  const networkCards = registry.networkProjects.map((project) => fleetProjectCard({ ...project, group: 'network' }, counts, cache, deskByProduct)).join('')

  return `<!doctype html><html lang="en"><head>${head({
    title: `Coverage ledger — ${BRAND_NAME}`,
    description: 'Exact fleet coverage, analysis eligibility, and current direct-reading status for the MyQuant editorial network.',
    canonical: `${SITE_ORIGIN}/coverage`,
  })}</head><body>
    <a class="skip" href="#coverage-ledger">Skip to coverage ledger</a>${masthead()}
    <main id="coverage-ledger" class="coverage-page">
      <header class="coverage-hero">
        <div><p class="eyebrow">COVERAGE LEDGER / REVIEWED ${escapeHtml(registry.reviewedAt.slice(0, 10))}</p><h1>Everything mapped.<br><em>Nothing blended by accident.</em></h1></div>
        <div><p>${escapeHtml(registry.scope)}</p><p>Coverage is not the same as analysis eligibility. Direct sources publish compatible public readings; upstream, research, private, paused, and delivery projects remain visible without becoming invented articles.</p><a href="${escapeHtml(registry.source.url)}">Open the exact family manifest ↗</a></div>
      </header>
      <section class="coverage-key" aria-label="Coverage definitions">
        ${Object.entries(ANALYSIS_MODE_LABELS).map(([mode, label]) => `<div data-mode="${escapeHtml(mode)}"><b>${escapeHtml(label)}</b><span>${escapeHtml(mode.replaceAll('_', ' ').toLowerCase())}</span></div>`).join('')}
      </section>
      ${familyCards}
      <section class="coverage-group" aria-labelledby="coverage-network"><header><p class="eyebrow">EVIDENCE NETWORK / ${registry.networkProjects.length} ROUTE</p><h2 id="coverage-network">Separate public-interest evidence</h2></header><div>${networkCards}</div></section>
    </main>
    <footer><p>General reporting and evidence routing—not personalised investment advice. A mapped project is not automatically an analysis source.</p><p><a href="/">Reading room</a> · <a href="/editorial">Editorial standards</a> · <a href="/corrections">Corrections</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></p>${COMPANY_FOOTER}</footer>
  </body></html>`
}

function renderHome(stories, cache, consumerCopy, registry) {
  const lead = chooseLead(stories)
  const leadTranslation = lead?.product === 'myquant'
    ? lead.dek
    : buildInterpretation(lead, consumerCopy?.[lead?.id])?.inEnglish || lead?.dek
  const counts = Object.fromEntries(['liquilens', 'seiche', 'liquilens-undertow', 'myquant'].map((product) => [product, stories.filter((story) => story.product === product).length]))
  const ordered = [...stories].sort((a, b) => Date.parse(b.published) - Date.parse(a.published))
  const deskSummaries = buildDeskSummaries(ordered, cache.statuses)
  const deskByProduct = Object.fromEntries(deskSummaries.map((desk) => [desk.product, desk]))
  const editionLatestIso = ordered[0]?.published ? isoDate(ordered[0].published) : ''
  const editionLatestDate = editionLatestIso ? editionLatestIso.slice(0, 10) : ''
  const pulse = buildSignalPulse(ordered, 28)
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': ORGANIZATION_ID,
        name: BRAND_NAME,
        alternateName: 'MyQuant',
        url: `${SITE_ORIGIN}/`,
        logo: { '@type': 'ImageObject', url: `${SITE_ORIGIN}/assets/favicon.svg` },
        sameAs: ['https://github.com/beepboop2025/myquantdoesntspeakenglish'],
      },
      {
        '@type': 'WebSite',
        '@id': WEBSITE_ID,
        name: BRAND_NAME,
        alternateName: ['MyQuant', "My Quant Doesn't Speak English"],
        url: `${SITE_ORIGIN}/`,
        inLanguage: 'en',
        publisher: { '@id': ORGANIZATION_ID },
      },
      {
        '@type': 'CollectionPage',
        '@id': `${SITE_ORIGIN}/#webpage`,
        name: BRAND_NAME,
        url: `${SITE_ORIGIN}/`,
        inLanguage: 'en',
        description: 'Source-grounded interpretations of compatible Seiche, LiquiLens, and Undertow records, plus sourced MyQuant analysis and a complete fleet coverage ledger.',
        isPartOf: { '@id': WEBSITE_ID },
        publisher: { '@id': ORGANIZATION_ID },
        about: [
          { '@type': 'WebSite', name: 'Seiche', url: 'https://seiche.info/' },
          { '@type': 'WebSite', name: 'LiquiLens', url: 'https://liquilens.in/' },
          { '@type': 'WebSite', name: 'Undertow', url: 'https://liquilens-undertow.com/' },
        ],
        relatedLink: [
          'https://seiche.info/',
          'https://liquilens.in/',
          'https://liquilens-undertow.com/',
          `${SITE_ORIGIN}/coverage`,
        ],
        hasPart: ordered.map((story) => ({ '@type': 'Article', headline: story.title, url: publicStoryUrl(story), datePublished: isoDate(story.published) })),
      },
    ],
  }

  return `<!doctype html>
<html lang="en"><head>${head({
    title: `${BRAND_NAME} — finance, with subtitles`,
    description: 'Evidence-bounded readings from compatible Seiche, LiquiLens, and Undertow records, plus sourced MyQuant analysis and explicit whole-fleet coverage.',
    canonical: `${SITE_ORIGIN}/`,
  })}</head><body>
  <a class="skip" href="#wire">Skip to every article</a>
  ${masthead()}
  <main>
    <section class="hero" aria-labelledby="hero-title">
      <div class="hero-copy">
        <p class="eyebrow">MARKET JARGON / TRANSLATED</p>
        <h1 id="hero-title">The numbers are fluent.<br><em>The headlines need subtitles.</em></h1>
        <p class="hero-dek">Seiche, LiquiLens, and Undertow publish compatible specialist records. MyQuant explains every eligible piece, shows what changed, why it matters, what to check next, and where the evidence stops. Serious receipts. Less-serious furniture.</p>
        <div class="hero-actions">
          <a class="hero-jump" href="#wire">Read the articles ↓</a>
          <a class="hero-jump hero-jump--follow" href="/follow">Follow the desks →</a>
        </div>
      </div>
      <div class="hero-reel" id="desk-tape" aria-labelledby="desk-tape-title">
        <div class="reel-chrome">
          <span><i aria-hidden="true"></i> ORIGINAL DESK TAPE / SILENT</span>
          <span>11.6 SEC / LOOP</span>
        </div>
        <div class="reel-stage">
          <div class="reel-frame">
            <video controls autoplay muted loop playsinline preload="metadata" poster="/assets/media/original-app-teaser-poster.png" aria-describedby="desk-tape-transcript">
              <source src="/assets/media/original-app-teaser-1080x1920.mp4" type="video/mp4">
              Your browser cannot play the original silent teaser.
            </video>
            <span class="reel-bug" aria-hidden="true">MQDSE / ORIGINAL</span>
          </div>
          <div class="reel-note">
            <p class="eyebrow">THE COLD OPEN</p>
            <h2 id="desk-tape-title">The quant did the math.<br><em>Now make it speak English.</em></h2>
            <p>Four panels. Exactly the right amount of office confusion.</p>
          </div>
        </div>
        <p class="reel-foot">ORIGINAL APP UI / NO AUDIO</p>
        <p class="sr-only" id="desk-tape-transcript">A silent original motion graphic presents four speech panels: “Look at my quant.” “Your what?” “The model did the math.” “Good. Now make it speak English.” It then shows the app’s finite-edition reading interface.</p>
      </div>
    </section>

    <section class="subtitle-machine" aria-labelledby="translation-title">
      <div><span id="translation-title">QUANT SAYS</span><p>${escapeHtml(lead?.title || 'No lead passed the evidence gate.')}</p></div>
      <div><span>NORMAL PERSON HEARS</span><p>${escapeHtml(leadTranslation || 'The desk is checking the wires.')}</p></div>
      ${lead ? `<a href="${escapeHtml(publicStoryUrl(lead))}">Open the explanation and its evidence →</a>` : ''}
    </section>

    ${renderAnalysisStandard(ordered, consumerCopy)}

    <section class="archive-launch" aria-labelledby="archive-launch-title">
      <div>
        <p class="eyebrow">EDITORIAL NETWORK LIVE / APP RELEASE PAUSED</p>
        <h2 id="archive-launch-title">Every eligible direct-source reading.<br><em>One evidence-bounded room.</em></h2>
        <p>${ordered.length} published pieces are available here. Specialist work is labelled Interpreted and links to its original; MyQuant’s own sourced work is labelled MyQuant Analysis. Research-only, private, paused, and delivery projects remain visible in coverage without becoming phantom articles.</p>
      </div>
      <a href="#wire">Open all ${ordered.length} articles <span aria-hidden="true">↓</span></a>
    </section>

    <section class="status-band" aria-labelledby="status-title">
      <div><p class="eyebrow" id="status-title">ARTICLE CHECK</p><p>Missing evidence prints as missing. Each desk prints its latest source date on file.</p></div>
      <ul>${['liquilens', 'seiche', 'liquilens-undertow'].map((product) => sourceStatus(cache, product, counts[product], deskByProduct[product])).join('')}</ul>
    </section>

    ${signalCockpit(pulse)}
    <aside class="ad-slot ad-slot-top" aria-label="Advertisement opportunity">
      <span>AD BREAK / CURRENTLY JUST OXYGEN</span>
      <p>Put something useful here. We reject “guaranteed alpha,” yacht photos, and charts with the y-axis on parole.</p>
      <a href="/advertise">See the honest media card →</a>
    </aside>

    <section class="wire" id="wire" aria-labelledby="wire-title" data-edition-latest="${escapeHtml(editionLatestIso)}" data-edition-date="${escapeHtml(editionLatestDate)}">
      <header class="wire-head">
        <div><p class="eyebrow">THE WHOLE ARGUMENT</p><h2 id="wire-title">Every article. No mystery pagination.</h2></div>
        <p role="status" aria-live="polite" aria-atomic="true"><strong id="visibleCount">${ordered.length}</strong> of ${ordered.length} articles visible</p>
      </header>
      ${renderDeskSnapshot(deskSummaries)}
      <div class="filters" role="group" aria-label="Filter the article reading room">
        <button type="button" class="active" data-filter="all">All <span>${ordered.length}</span></button>
        <button type="button" data-filter="seiche">Seiche <span>${counts.seiche}</span></button>
        <button type="button" data-filter="liquilens">LiquiLens <span>${counts.liquilens}</span></button>
        <button type="button" data-filter="liquilens-undertow">Undertow <span>${counts['liquilens-undertow']}</span></button>
        <button type="button" data-filter="myquant">House <span>${counts.myquant}</span></button>
        <label><span>Find a nervous noun</span><input id="storySearch" type="search" placeholder="funding, caveat, liquidity…" autocomplete="off"></label>
      </div>
      <div class="return-bar" aria-label="Returning reader date check">
        <div class="return-bar__controls">
          <div class="return-presets" role="group" aria-label="Source publication date window">
            <button type="button" class="active" data-since-preset="all" aria-pressed="true">All dates</button>
            <button type="button" data-since-preset="7d" aria-pressed="false">Last 7d</button>
            <button type="button" data-since-preset="30d" aria-pressed="false">Last 30d</button>
            <button type="button" id="sinceCheckBtn" data-since-preset="check" aria-pressed="false" hidden>New since check</button>
          </div>
          <label class="return-date" for="sinceDate"><span>On or after</span><input id="sinceDate" type="date" aria-label="Show articles published on or after date"></label>
          <div class="return-actions">
            <button type="button" id="saveCheckBtn">Mark caught up</button>
            <button type="button" id="clearCheckBtn" hidden>Clear check</button>
            <button type="button" id="copyViewBtn">Copy view link</button>
          </div>
        </div>
        <p class="return-status" id="returnStatus" role="status" aria-live="polite">${editionLatestIso ? `Latest reading on file: ${escapeHtml(shortDate(editionLatestIso))}. Saved check dates stay on this device only.` : 'No published readings on file yet.'}</p>
      </div>
      <script id="deskFreshnessData" type="application/json">${JSON.stringify(deskSummaries).replaceAll('<', '\\u003c')}</script>
      <ol class="story-list" id="storyList">${ordered.map((story, index) => storyCard(story, index, consumerCopy)).join('')}</ol>
      <div class="no-results" id="noResults" hidden><p id="noResultsText">The quant found nothing. This time, the English is innocent.</p><button type="button" class="no-results__reset" id="resetFiltersBtn">Show all articles</button></div>
    </section>

    <section class="products" aria-labelledby="products-title">
      <p class="eyebrow">DIRECT READING SOURCES</p><h2 id="products-title">Three reporting desks. One interpreter.</h2>
      <div>
        <a href="https://seiche.info"><span>01 / SYSTEM</span><h3>Seiche</h3><p>What changed in broad dollar-funding data?</p></a>
        <a href="https://liquilens.in"><span>02 / INSTITUTION</span><h3>LiquiLens</h3><p>What do the source records say about institutions?</p></a>
        <a href="https://liquilens-undertow.com"><span>03 / MARKET</span><h3>Undertow</h3><p>What changed across market-exit and liquidity measures?</p></a>
      </div>
    </section>

    ${renderFleetSummary(registry, counts, cache)}

    <aside class="evidence-network" aria-labelledby="evidence-network-title">
      <div>
        <p class="eyebrow">BEYOND MARKETS / SAME EVIDENCE RULES</p>
        <h2 id="evidence-network-title">Different subject.<br>Same allergy to mystery meat.</h2>
      </div>
      <div class="evidence-network__route">
        <span>INDEPENDENT EVIDENCE DESK</span>
        <h3>NarcoScope</h3>
        <p>Official drug-market records, mapped and cited without converting administrative data into claims it cannot support.</p>
        <a href="https://narcoscope.com/">Open the public-interest evidence explorer →</a>
      </div>
    </aside>
  </main>
  <footer><p>General market reporting and plain-English explanations—not personalised investment advice or a transaction recommendation. Jokes are not evidence. Evidence is linked.</p><p><a href="/feed.xml">Atom</a> · <a href="/feed.json">JSON Feed</a> · <a href="/editorial">Editorial standards</a> · <a href="/corrections">Corrections</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/support">Support</a> · <a href="/accessibility">Accessibility</a></p>${COMPANY_FOOTER}</footer>
  <script type="application/ld+json">${JSON.stringify(schema).replaceAll('<', '\\u003c')}</script>
  <script src="/assets/app.js" defer></script>
</body></html>`
}

function renderCommitteeNote(record) {
  const note = buildCommitteeNote(record)
  const isInterpreted = record?.lane === 'INTERPRETED'
  const source = record?.source || {}
  const reopenLabel = note.isMutableDatedJson
    ? `Open latest ${source.label || 'source'} edition for date (mutable JSON) ↗`
    : `Reopen original ${source.label || 'source'}${note.sourceShortTag || ''} ↗`
  const reopenLink = isInterpreted && source.url
    ? `<a class="committee-note__reopen" href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(reopenLabel)}</a>`
    : ''
  const introText = isInterpreted && source.fingerprint
    ? 'Copies locally in your browser with zero network calls. Exact figure, captured-edition clocks, any recorded correction, canonical source link, normalized-record digest scope, and boundary stay together.'
    : 'Copies locally in your browser with zero network calls. Summary, publication clocks, dated primary source links, and editorial boundaries stay together.'
  const payload = JSON.stringify({
    plainText: note.plainText,
    markdown: note.markdown,
  }).replaceAll('<', '\\u003c')
  return `<section class="committee-note" id="committee-note" aria-labelledby="committee-note-title">
      <div class="committee-note__head">
        <div>
          <p class="eyebrow">COMMITTEE NOTE / VERIFIABLE CITATION</p>
          <h2 id="committee-note-title">Take this briefing with its caveat attached.</h2>
        </div>
        <p class="committee-note__intro">${escapeHtml(introText)}</p>
      </div>
      <div class="committee-note__actions">
        <button type="button" class="committee-note__btn" data-copy-note="plain">Copy committee note</button>
        <button type="button" class="committee-note__btn" data-copy-note="markdown">Copy Markdown</button>
        <button type="button" class="committee-note__btn" data-print-note>Print / save PDF</button>
        ${reopenLink}
        <span class="committee-note__status" id="committeeNoteStatus" role="status" aria-live="polite"></span>
      </div>
      <pre class="committee-note__text" id="committeeNotePlain">${escapeHtml(note.plainText)}</pre>
      <script id="committeeNoteData" type="application/json">${payload}</script>
    </section>`
}

function renderBriefingSubscribe() {
  return `<aside class="briefing-subscribe" id="subscribe" aria-labelledby="briefing-subscribe-title">
      <div class="briefing-subscribe__head">
        <div>
          <p class="eyebrow">SUBSCRIBE / NO ACCOUNT OR TRACKING</p>
          <h2 id="briefing-subscribe-title">Follow new briefings and corrections.</h2>
        </div>
        <p class="briefing-subscribe__note">Standards-based Atom and JSON Feeds use stable entry IDs: new briefings arrive once, and materially corrected briefings update in place without duplicates.</p>
      </div>
      <div class="briefing-subscribe__actions">
        <a class="briefing-subscribe__link" href="/feed.xml">Atom feed (/feed.xml)</a>
        <button type="button" class="briefing-subscribe__btn" data-copy-url="${SITE_ORIGIN}/feed.xml" data-copy-label="Atom feed URL">Copy Atom URL</button>
        <a class="briefing-subscribe__link" href="/feed.json">JSON Feed (/feed.json)</a>
        <button type="button" class="briefing-subscribe__btn" data-copy-url="${SITE_ORIGIN}/feed.json" data-copy-label="JSON Feed URL">Copy JSON Feed URL</button>
        <a class="briefing-subscribe__link briefing-subscribe__link--follow" href="/follow">All desks &amp; Telegram →</a>
        <span class="briefing-subscribe__status" data-copy-status role="status" aria-live="polite"></span>
      </div>
    </aside>`
}

function renderArticle(story, neighbor = null) {
  const article = story.article
  const lane = story.articleType === 'news_analysis'
    ? 'MYQUANT NEWS ANALYSIS'
    : article.editorial_class === 'house_investigation' ? 'MYQUANT ANALYSIS' : 'HOUSE NOTE'
  const preciseClock = (value) => new Intl.DateTimeFormat('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23', timeZone: 'UTC', timeZoneName: 'short',
  }).format(new Date(value))
  const newsLedger = story.newsGate
    ? `<section class="news-analysis-ledger" aria-labelledby="news-analysis-ledger-title">
        <header><p class="eyebrow">NEWS ANALYSIS LEDGER / FAIL-CLOSED</p><h2 id="news-analysis-ledger-title">The claim has an exit door.</h2><p>This article passed the house news gate. These fields are part of the public record, not an invisible model score.</p></header>
        <dl>
          <div><dt>Event clock</dt><dd><time datetime="${escapeHtml(story.eventTime)}">${escapeHtml(preciseClock(story.eventTime))}</time></dd></div>
          <div><dt>Knowledge clock</dt><dd><time datetime="${escapeHtml(story.knowledgeTime)}">${escapeHtml(preciseClock(story.knowledgeTime))}</time></dd></div>
          <div><dt>Why this belongs here</dt><dd>${escapeHtml(story.newsGate.networkRelevance)}</dd></div>
          <div><dt>Best countercase</dt><dd>${escapeHtml(story.newsGate.countercase)}</dd></div>
          <div><dt>What would change the read</dt><dd>${escapeHtml(story.newsGate.falsifier)}</dd></div>
          <div><dt>Revision risk</dt><dd>${escapeHtml(story.newsGate.revisionRisk)}</dd></div>
          <div><dt>Forecast boundary</dt><dd>${escapeHtml(story.newsGate.forecastBoundary)}</dd></div>
          <div><dt>Recommendation</dt><dd>${escapeHtml(story.newsGate.recommendationStatus)}</dd></div>
        </dl>
      </section>`
    : ''
  const articleSchema = {
    '@context': 'https://schema.org', '@type': 'Article', headline: article.title,
    description: article.dek, datePublished: isoDate(article.published_at), dateModified: storyUpdatedIso(story),
    author: { '@type': 'Organization', name: article.author },
    publisher: { '@type': 'Organization', '@id': ORGANIZATION_ID, name: BRAND_NAME, url: `${SITE_ORIGIN}/` },
    isPartOf: { '@type': 'WebSite', '@id': WEBSITE_ID },
    mainEntityOfPage: story.url,
    ...(article.sources?.length ? { citation: article.sources.map((source) => source.url) } : {}),
    isAccessibleForFree: true,
  }
  return `<!doctype html><html lang="en"><head>${head({ title: `${article.title} — ${BRAND_NAME}`, description: article.dek, canonical: story.url, type: 'article' })}</head><body>
    <a class="skip" href="#article">Skip to article</a>${masthead()}
    <main class="article-page" id="article">
      <header><p class="eyebrow">${lane} / ${escapeHtml(article.evidence_status)}</p><h1>${escapeHtml(article.title)}</h1><p class="article-dek">${escapeHtml(article.dek)}</p><div class="byline"><span>${escapeHtml(article.author)}</span><time datetime="${escapeHtml(isoDate(article.published_at))}">${escapeHtml(shortDate(article.published_at))}</time></div></header>
      ${story.contentNotice ? `<aside class="article-correction"><b>${escapeHtml(story.contentNotice.status)}</b><p>${escapeHtml(story.contentNotice.summary)}</p><time datetime="${escapeHtml(story.contentNotice.effectiveAt)}">Effective ${escapeHtml(shortDate(story.contentNotice.effectiveAt))}</time></aside>` : ''}
      <aside class="article-boundary"><b>What this adds</b><p>${escapeHtml(article.original_contribution)}</p><b>Boundary</b><p>${escapeHtml(article.limitations.join(' '))}</p></aside>
      ${newsLedger}
      <div class="article-body">${article.sections.map((section) => `<section><h2>${escapeHtml(section.heading)}</h2>${section.paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join('')}</section>`).join('')}</div>
      ${renderCommitteeNote(story)}
      <aside class="source-box"><p class="eyebrow">OPEN TABS, NOT MYSTERY MEAT</p><h2>Sources</h2><ol>${article.sources.map((source) => `<li><a href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(source.label)} ↗</a>${source.release_id ? `<small>${escapeHtml(source.release_id)} · event record ${escapeHtml(preciseClock(source.event_time))}</small>` : ''}</li>`).join('')}</ol><p class="same-company">${SAME_COMPANY_LINE}</p></aside>
      ${renderBriefingSubscribe()}
      ${renderStorySequence(neighbor)}
    </main>
    <footer><p>General market reporting and plain-English explanations, not personalised investment advice or a transaction recommendation. Jokes are not evidence. Evidence is linked.</p><p><a href="/">Back to the wire</a> · <a href="/follow">Follow</a> · <a href="/feed.xml">Atom</a> · <a href="/feed.json">JSON Feed</a> · <a href="/editorial">Editorial standards</a> · <a href="/corrections">Corrections</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></p>${COMPANY_FOOTER}</footer>
    <script type="application/ld+json">${JSON.stringify(articleSchema).replaceAll('<', '\\u003c')}</script>
    <script src="/assets/app.js" defer></script>
  </body></html>`
}

function renderInterpretation(interpretation, neighbor = null) {
  const source = interpretation.source
  const isMutableDatedJson = /^https:\/\/liquilens-undertow\.com\/dispatch\/\d{4}-\d{2}-\d{2}\.json(?:[?#]|$)/i.test(String(source.url || ''))
  const isJsonSource = /\.json(?:[?#]|$)/i.test(String(source.url || ''))
  const isLiveBoard = /^https:\/\/liquilens\.in\/desk\/#/i.test(String(source.url || ''))
  const sourceFormatTag = isMutableDatedJson ? ' (latest for date, mutable JSON)' : isJsonSource ? ' (JSON)' : isLiveBoard ? ' (live board)' : ''
  const provenanceLinkLabel = isMutableDatedJson
    ? `Read latest ${source.label} edition for date (mutable JSON) ↗`
    : `Read the original ${source.label} record${sourceFormatTag} ↗`
  const sourceBoxLinkLabel = isMutableDatedJson
    ? `Open latest ${source.label} edition for date (mutable JSON) ↗`
    : `Open the canonical specialist record${sourceFormatTag} ↗`
  const copyLabel = interpretation.copyState === 'REVIEWED' ? 'reviewed plain English' : 'source-grounded explanation'
  const displayClock = (value) => Number.isFinite(Date.parse(value)) ? shortDate(value) : 'Not supplied by source'
  const publishedDate = interpretation.publishedAt.slice(0, 10)
  const eventParsed = Number.isFinite(Date.parse(interpretation.evidence.eventTime))
  const eventDate = eventParsed ? isoDate(interpretation.evidence.eventTime).slice(0, 10) : ''
  const eventByline = eventParsed && eventDate !== publishedDate
    ? `<span>Event clock ${escapeHtml(shortDate(interpretation.evidence.eventTime))}</span>`
    : ''
  const articleSchema = {
    '@context': 'https://schema.org',
    '@type': 'AnalysisNewsArticle',
    headline: interpretation.title,
    description: interpretation.inEnglish,
    datePublished: interpretation.publishedAt,
    dateModified: storyUpdatedIso(interpretation),
    author: { '@type': 'Organization', name: 'MyQuant translation desk', url: `${SITE_ORIGIN}/` },
    publisher: { '@type': 'Organization', '@id': ORGANIZATION_ID, name: BRAND_NAME, url: `${SITE_ORIGIN}/` },
    isPartOf: { '@type': 'WebSite', '@id': WEBSITE_ID },
    mainEntityOfPage: interpretation.url,
    isBasedOn: source.url,
    citation: source.url,
    isAccessibleForFree: true,
  }
  const verdictExplanation = (verdict) => ({
    HIT: 'A qualifying pre-event signal appears in this reconstruction.',
    MISS: 'No qualifying pre-event signal appears. The miss stays in the record.',
    VOID: 'This lens was not scoreable, so it receives no performance credit.',
    PARTIAL: 'The evidence supports only part of the claimed result.',
    NOT_A_FORECAST: 'The source did not make a forecast that can be graded.',
  })[verdict] || 'Read the original case file for the source grading rule.'
  const caseFile = interpretation.source.articleType === 'case_file'
    ? `<section class="case-file-ledger" aria-labelledby="case-file-title">
        <header><p class="eyebrow">HISTORICAL CASE FILE / MISSES INCLUDED</p><h2 id="case-file-title">What happened, and what each lens showed</h2><p>The recorded event date is ${escapeHtml(displayClock(interpretation.evidence.eventTime))}. This page reports the source grading; it does not upgrade a reconstruction into a real-time call.</p></header>
        <div class="case-file-verdicts">${Object.entries(interpretation.verdicts || {}).map(([lens, verdict]) => `<article data-verdict="${escapeHtml(verdict)}"><span>${escapeHtml(lens.replaceAll('_', ' '))}</span><strong>${escapeHtml(verdict)}</strong><p>${escapeHtml(verdictExplanation(verdict))}</p></article>`).join('')}</div>
        <dl><div><dt>Point-in-time status</dt><dd>${escapeHtml(interpretation.pointInTimeStatus || 'Not supplied')}</dd></div><div><dt>Outcome rule</dt><dd>${escapeHtml(interpretation.outcomeWindow?.definition || 'Read the original case file.')}</dd></div>${interpretation.fraudMasked ? '<div><dt>Fraud-masked source case</dt><dd>Reported books may not show hidden distress. Misses remain misses and are not reclassified after the event.</dd></div>' : ''}</dl>
      </section>`
    : ''
  return `<!doctype html><html lang="en"><head>${head({ title: `${interpretation.title} — explained by ${BRAND_NAME}`, description: interpretation.inEnglish, canonical: interpretation.url, type: 'article' })}</head><body>
    <a class="skip" href="#interpretation">Skip to explanation</a>${masthead()}
    <main class="article-page interpretation-page" id="interpretation">
      <header><p class="eyebrow">INTERPRETED / ${escapeHtml(source.label)} / ${escapeHtml(copyLabel)}</p><h1>${escapeHtml(interpretation.title)}</h1><p class="article-dek">${escapeHtml(interpretation.inEnglish)}</p><div class="byline"><span>MyQuant translation desk</span><time datetime="${escapeHtml(interpretation.publishedAt)}">Source published ${escapeHtml(shortDate(interpretation.publishedAt))}</time>${eventByline}</div></header>
      ${interpretation.contentNotice ? `<aside class="article-correction"><b>${escapeHtml(interpretation.contentNotice.status)}</b><p>${escapeHtml(interpretation.contentNotice.summary)}</p><time datetime="${escapeHtml(interpretation.contentNotice.effectiveAt)}">Effective ${escapeHtml(shortDate(interpretation.contentNotice.effectiveAt))}</time></aside>` : ''}
      ${interpretation.corrections?.map((correction) => `<aside class="article-correction"><b>SOURCE METADATA CORRECTION</b><p>${escapeHtml(correction.note)}</p><time datetime="${escapeHtml(isoDate(correction.correctedAt))}">Corrected ${escapeHtml(shortDate(correction.correctedAt))}</time></aside>`).join('') || ''}
      <aside class="interpretation-provenance"><b>This page explains; it does not replace.</b><p>${escapeHtml(source.label)} owns the underlying article and factual claim. MyQuant owns this explanation. Read the original before relying on the detail.</p><a href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(provenanceLinkLabel)}</a></aside>
      <div class="translation-ledger">
        <section><p class="eyebrow">THE SPECIALIST SAYS</p><h2>${escapeHtml(interpretation.quantSays)}</h2><p>${escapeHtml(interpretation.sourceSummary)}</p></section>
        <section><p class="eyebrow">IN PLAIN ENGLISH</p><h2>${escapeHtml(interpretation.inEnglish)}</h2><p>${interpretation.copyState === 'REVIEWED' ? 'This wording has a reviewed consumer-language record.' : 'This fallback stays inside the source summary; the mental model below explains the mechanism without adding a market claim.'}</p></section>
      </div>
      ${interpretation.keyNumber ? `<aside class="key-number"><span>${escapeHtml(interpretation.keyNumber.value)}</span><p>${escapeHtml(interpretation.keyNumber.label)}</p></aside>` : ''}
      ${caseFile}
      <div class="analysis-grid" aria-label="Complete reading analysis">
        <section><p class="eyebrow">01 / COMPARISON</p><h2>What changed</h2><p>${escapeHtml(interpretation.analysis.whatChanged)}</p></section>
        <section><p class="eyebrow">02 / MECHANISM</p><h2>Why this matters</h2><p>${escapeHtml(interpretation.whyItMatters)}</p></section>
        <section><p class="eyebrow">03 / NEXT TEST</p><h2>What to check next</h2><p>${escapeHtml(interpretation.analysis.nextCheck)}</p></section>
        <section><p class="eyebrow">04 / BOUNDARY</p><h2>Where the reading stops</h2><p>${escapeHtml(interpretation.uncertainty)}</p></section>
      </div>
      <aside class="mental-model"><p class="eyebrow">MENTAL MODEL / NOT A NEW CLAIM</p><h2>Picture it this way</h2><p>${escapeHtml(interpretation.mentalModel)}</p></aside>
      <aside class="article-boundary interpretation-clocks"><b>Analysis gate</b><p>${escapeHtml(interpretation.analysis.qualityGate)}</p><b>Copy method</b><p>${escapeHtml(interpretation.analysis.copyMethod.replaceAll('_', ' ').toLowerCase())}</p><b>Evidence status</b><p>${escapeHtml(interpretation.evidence.status)}</p><b>Event clock</b><p>${escapeHtml(displayClock(interpretation.evidence.eventTime))}</p><b>Knowledge clock</b><p>${escapeHtml(displayClock(interpretation.evidence.knowledgeTime))}</p><b>What the source adds</b><p>${escapeHtml(interpretation.evidence.contribution)}</p></aside>
      ${renderCommitteeNote(interpretation)}
      <aside class="source-box"><p class="eyebrow">ORIGINAL REPORTING</p><h2>${escapeHtml(source.label)}</h2><p>This interpretation preserves source record <code>${escapeHtml(source.id)}</code> and its evidence boundary. Normalized-record digest (selected normalized feed fields only; excludes published/knowledge clocks, this note, and original file): <code>${escapeHtml(source.fingerprint)}</code>.</p><p class="source-box__url">Canonical URL: <code>${escapeHtml(source.url)}</code></p><p><a href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(sourceBoxLinkLabel)}</a></p><p class="same-company">${SAME_COMPANY_LINE}</p></aside>
      ${renderBriefingSubscribe()}
      ${renderStorySequence(neighbor)}
    </main>
    <footer><p>Interpreted specialist reporting, not personalised investment advice or a transaction recommendation. The original claim and caveat remain linked.</p><p><a href="/">All articles</a> · <a href="/follow">Follow</a> · <a href="/feed.xml">Atom</a> · <a href="/feed.json">JSON Feed</a> · <a href="/editorial">Editorial standards</a> · <a href="/corrections">Corrections</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></p>${COMPANY_FOOTER}</footer>
    <script type="application/ld+json">${JSON.stringify(articleSchema).replaceAll('<', '\\u003c')}</script>
    <script src="/assets/app.js" defer></script>
  </body></html>`
}

function renderAdvertise() {
  const canonical = `${SITE_ORIGIN}/advertise`
  const card = buildAdvertiseMediaCard()
  const payload = JSON.stringify({
    plainText: card.plainText,
    markdown: card.markdown,
    inquiryTemplate: card.inquiryTemplate,
  }).replaceAll('<', '\\u003c')
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': `${canonical}#webpage`,
    url: canonical,
    name: 'Advertise beside the argument. Never inside it.',
    description: 'Clearly labelled sponsorship around evidence-led finance reporting, with published placement specs, editorial firewall rules, and direct commercial contact.',
    inLanguage: 'en',
    isPartOf: { '@type': 'WebSite', '@id': WEBSITE_ID },
    publisher: { '@type': 'Organization', '@id': ORGANIZATION_ID },
  }
  return `<!doctype html><html lang="en"><head>${head({ title: `Advertise: ${BRAND_NAME}`, description: 'Clearly labelled sponsorship around evidence-led finance reporting, with published placement specs and direct commercial contact.', canonical })}</head><body>
    <a class="skip" href="#advertise">Skip to media card</a>${masthead()}
    <main class="advertise-page" id="advertise">
      <section class="advertise-hero">
        <p class="eyebrow">BUY ATTENTION. RENT ZERO CONCLUSIONS.</p>
        <h1>Advertise beside the argument.<br><em>Never inside it.</em></h1>
        <p>Reach readers who care about market plumbing, liquidity, and where the caveat went.</p>
        <div class="advertise-contact" aria-labelledby="advertise-contact-title">
          <p class="advertise-contact__label" id="advertise-contact-title">Direct commercial contact: <code id="advertiseEmail">${escapeHtml(card.commercialEmail)}</code></p>
          <div class="advertise-contact__actions">
            <a class="big-cta" href="${escapeHtml(card.mailtoHref)}">Email us →</a>
            <button type="button" class="advertise-btn" data-copy-url="${escapeHtml(card.commercialEmail)}" data-copy-label="commercial email" data-copy-short="true">Copy address</button>
            <a class="advertise-btn advertise-btn--ghost" href="#media-card">Forwardable media card ↓</a>
            <span class="advertise-status" data-copy-status role="status" aria-live="polite"></span>
          </div>
          <p class="advertise-contact__note">Using corporate webmail or no default mail client? Copy the address above or use the forwardable media card and inquiry template below. ${escapeHtml(card.pricingLine)}</p>
          <p class="advertise-contact__note">${SAME_COMPANY_LINE}</p>
        </div>
      </section>
      <section class="ad-principles">
        <article><span>01</span><h2>Clearly labelled</h2><p>Every paid placement says advertisement. Native camouflage is not a product.</p></article>
        <article><span>02</span><h2>Evidence firewall</h2><p>Sponsors cannot buy a finding, ranking, omission, source choice, or friendlier adjective.</p></article>
        <article><span>03</span><h2>Useful audience</h2><p>Finance, treasury, risk, and data readers who value source links, boundaries, and finite briefings.</p></article>
      </section>
      <section class="placements" id="placements" aria-labelledby="placements-title">
        <p class="eyebrow">LAUNCH INVENTORY</p>
        <h2 id="placements-title">Two placements. Both visible. Neither sticky.</h2>
        <div>
          ${card.placements.map((placement) => `<article><b>${escapeHtml(placement.code)}</b><p>${escapeHtml(placement.location)}</p><span>${escapeHtml(placement.displayDimensions)}</span></article>`).join('')}
        </div>
        <p class="placements__shared">${escapeHtml(card.sharedPlacementRule)}</p>
      </section>
      <section class="media-card" id="media-card" aria-labelledby="media-card-title">
        <div class="media-card__head">
          <div>
            <p class="eyebrow">FORWARDABLE MEDIA CARD / NO TRACKERS</p>
            <h2 id="media-card-title">Forward the specs internally without a sales deck.</h2>
          </div>
          <p class="media-card__intro">Copy the plain-text or Markdown media card, copy a webmail inquiry draft, or save a one-page PDF. ${escapeHtml(card.pricingLine)}</p>
        </div>
        <div class="media-card__actions">
          <button type="button" class="media-card__btn" data-copy-media-card="plain">Copy media card</button>
          <button type="button" class="media-card__btn" data-copy-media-card="markdown">Copy Markdown</button>
          <button type="button" class="media-card__btn" data-copy-media-card="inquiry">Copy inquiry draft</button>
          <button type="button" class="media-card__btn media-card__btn--accent" data-copy-url="${escapeHtml(card.commercialEmail)}" data-copy-label="commercial email" data-copy-short="true">Copy address</button>
          <button type="button" class="media-card__btn" data-print-media-card>Print / save PDF</button>
          <span class="media-card__status" id="mediaCardStatus" data-copy-status role="status" aria-live="polite"></span>
        </div>
        <details class="media-card__disclosure" id="mediaCardPlainDetails">
          <summary>Preview full forwardable media card</summary>
          <pre class="media-card__text" id="mediaCardPlain">${escapeHtml(card.plainText)}</pre>
        </details>
        <details class="media-card__disclosure" id="mediaCardInquiryDetails">
          <summary>View webmail inquiry template</summary>
          <pre class="media-card__text media-card__text--inquiry" id="mediaCardInquiry">${escapeHtml(card.inquiryTemplate)}</pre>
        </details>
        <script id="mediaCardData" type="application/json">${payload}</script>
      </section>
      <section class="sponsor-print-card" id="sponsorPrintCard" aria-label="Printable sponsor media card">
        <header class="sponsor-print-card__head">
          <p class="sponsor-print-card__eyebrow">SPONSOR MEDIA CARD</p>
          <h2>${escapeHtml(BRAND_NAME)}</h2>
          <p class="sponsor-print-card__urls">${escapeHtml(SITE_ORIGIN)}/ · Media card: ${escapeHtml(canonical)}</p>
        </header>
        <p class="sponsor-print-card__scope">Plain-English interpretations of three direct specialist evidence desks (Seiche for US dollar funding, LiquiLens for institution-level public records, and Undertow for market liquidity and exits) plus independently sourced house analysis (MyQuant Analysis), with source links, clocks, and boundaries attached. Coverage: ${escapeHtml(SITE_ORIGIN)}/coverage · Editorial standards: ${escapeHtml(SITE_ORIGIN)}/editorial</p>
        <h3>Launch inventory</h3>
        <div class="sponsor-print-card__slots">
          ${card.placements.map((placement) => `<article><b>${escapeHtml(placement.code)}</b><p>${escapeHtml(placement.location)}</p><span>${escapeHtml(placement.displayDimensions)}</span></article>`).join('')}
        </div>
        <p class="sponsor-print-card__shared">${escapeHtml(card.sharedPlacementRule)}</p>
        <h3>Sponsorship firewall and privacy</h3>
        <ul class="sponsor-print-card__rules">
          <li><strong>Clearly labelled:</strong> Every paid placement says advertisement; native camouflage and unlabeled advertorial are excluded.</li>
          <li><strong>Evidence firewall:</strong> Sponsors cannot buy a finding, ranking, omission, source choice, or softened limitation.</li>
          <li><strong>Excluded categories:</strong> No investment solicitation, illegal products, deceptive returns ("guaranteed alpha"), or unlabeled advertorial.</li>
          <li><strong>Privacy boundary:</strong> Zero cookies, zero client-side analytics, and zero third-party ad scripts or tracking pixels (<code>connect-src 'none'</code>; ${escapeHtml(SITE_ORIGIN)}/privacy).</li>
        </ul>
        <div class="sponsor-print-card__contact">
          <p><strong>Direct commercial contact:</strong> <code>${escapeHtml(card.commercialEmail)}</code></p>
          <p><strong>Suggested subject:</strong> ${escapeHtml(card.defaultSubject)}</p>
          <p>${escapeHtml(card.pricingLine)} Include your organization/product, placement A or B, proposed window, destination URL, and a brief summary of the offer.</p>
        </div>
      </section>
    </main>
    <footer><p>No investment solicitation, illegal products, deceptive returns, or unlabeled advertorial.</p><p><a href="/">Back to the wire</a> · <a href="/editorial">Editorial standards</a> · <a href="/coverage">Coverage</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/support">Support</a></p>${COMPANY_FOOTER}</footer>
    <script type="application/ld+json">${JSON.stringify(schema).replaceAll('<', '\\u003c')}</script>
    <script src="/assets/app.js" defer></script>
  </body></html>`
}

function renderInfoPage({ slug, eyebrow, title, dek, sections }) {
  const canonical = `${SITE_ORIGIN}/${slug}`
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': `${canonical}#webpage`,
    url: canonical,
    name: title,
    description: dek,
    inLanguage: 'en',
    isPartOf: { '@type': 'WebSite', '@id': WEBSITE_ID },
    publisher: { '@type': 'Organization', '@id': ORGANIZATION_ID },
  }
  return `<!doctype html><html lang="en"><head>${head({ title: `${title} — ${BRAND_NAME}`, description: dek, canonical })}</head><body>
    <a class="skip" href="#content">Skip to content</a>${masthead()}
    <main class="info-page" id="content">
      <header><p class="eyebrow">${escapeHtml(eyebrow)}</p><h1>${escapeHtml(title)}</h1><p>${escapeHtml(dek)}</p></header>
      <div class="info-sections">${sections.map((section) => `<section><h2>${escapeHtml(section.heading)}</h2>${section.paragraphs.map((paragraph) => `<p>${paragraph}</p>`).join('')}</section>`).join('')}</div>
    </main>
    <footer><p>General market reporting and plain-English explanations—not personalised investment advice or a transaction recommendation.</p><p><a href="/">Home</a> · <a href="/editorial">Editorial standards</a> · <a href="/corrections">Corrections</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/support">Support</a> · <a href="/accessibility">Accessibility</a> · <a href="/security">Security</a></p>${COMPANY_FOOTER}</footer>
    <script type="application/ld+json">${JSON.stringify(schema).replaceAll('<', '\\u003c')}</script>
    <script src="/assets/app.js" defer></script>
  </body></html>`
}

function renderFollow(deskSummaries = []) {
  const canonical = `${SITE_ORIGIN}/follow`
  const deskByProduct = Object.fromEntries(deskSummaries.map((desk) => [desk.product, desk]))
  const latestNote = (product) => {
    const desk = deskByProduct[product]
    if (!desk) return ''
    if (!desk.latestPublished) return '<p class="follow-latest">No published archive readings on file yet.</p>'
    return `<p class="follow-latest">Archive latest: <time datetime="${escapeHtml(desk.latestPublished)}">${escapeHtml(shortDate(desk.latestPublished))}</time> (${desk.count} on file)</p>`
  }
  const latestAll = deskSummaries
    .map((desk) => desk.latestPublished)
    .filter(Boolean)
    .sort()
    .at(-1) || null
  const desks = [
    ['MyQuant', `${SITE_ORIGIN}/feed.xml`],
    ['LiquiLens', 'https://t.me/LiquiLens_bot?start=myquant_follow_liquilens'],
    ['Seiche', 'https://t.me/seiche_desk_bot?start=myquant_follow_seiche'],
    ['Undertow', 'https://t.me/undertow_LiquiLens_bot?start=myquant_follow_undertow'],
    ['Palimpsest', 'https://t.me/palimpsest_watch_bot?start=myquant_follow_palimpsest'],
    ['NarcoScope', 'https://t.me/NarcoScopeEvidenceBot?start=ref_myquant_follow'],
    ['Liquidity Lab Desk', 'https://t.me/LiquidityLabDesk'],
  ]
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    '@id': `${canonical}#webpage`,
    url: canonical,
    name: 'Follow the Liquidity Lab desks',
    description: 'Opt-in feeds and Telegram briefings from MyQuant and the specialist evidence desks.',
    inLanguage: 'en',
    isPartOf: { '@type': 'WebSite', '@id': WEBSITE_ID },
    publisher: { '@type': 'Organization', '@id': ORGANIZATION_ID },
    mainEntity: {
      '@type': 'ItemList',
      itemListElement: desks.map(([name, url], index) => ({
        '@type': 'ListItem', position: index + 1, name, url,
      })),
    },
  }

  return `<!doctype html><html lang="en"><head>${head({
    title: `Follow the desks — ${BRAND_NAME}`,
    description: 'Choose a no-account feed or an attributed Telegram briefing from the Liquidity Lab product network.',
    canonical,
  })}</head><body>
    <a class="skip" href="#follow">Skip to follow options</a>${masthead()}
    <main class="follow-page" id="follow">
      <header class="follow-hero">
        <div>
          <p class="eyebrow">ONE NETWORK / PICK THE QUESTION</p>
          <h1>Close the tab.<br><em>Keep the signal.</em></h1>
          <p class="follow-dek">Choose the desk whose evidence you actually need. Each route says what arrives and when; every Telegram link carries a source tag so the network can learn which promise earned the follow.</p>
        </div>
        <p class="follow-privacy"><b>No account, no cookie, no tracking pixel.</b> If you open a bot, Telegram and that bot receive the interaction. The bot records the tagged start link as first-touch acquisition data; <code>/stop</code> ends delivery.</p>
      </header>

      <section class="follow-grid" aria-label="Follow individual desks">
        <article class="follow-card" data-product="myquant">
          <span>01 / PLAIN ENGLISH</span><h2>MyQuant</h2>
          <p>Every eligible direct-source interpretation and sourced house analysis, in an open feed you control. Stable entry IDs keep new briefings and material corrections in place without duplicates. Automated readers can also connect to <code>${SITE_ORIGIN}/mcp</code>.</p>
          ${latestAll ? `<p class="follow-latest">Latest archive reading: <time datetime="${escapeHtml(latestAll)}">${escapeHtml(shortDate(latestAll))}</time></p>` : ''}
          <div class="follow-actions"><a href="/feed.xml">Atom feed →</a><a href="/feed.json">JSON Feed →</a><a href="/#wire">Check updates →</a></div>
          <div class="follow-copy-row"><button type="button" class="briefing-subscribe__btn" data-copy-url="${SITE_ORIGIN}/feed.xml" data-copy-label="Atom feed URL">Copy Atom URL</button><button type="button" class="briefing-subscribe__btn" data-copy-url="${SITE_ORIGIN}/feed.json" data-copy-label="JSON Feed URL">Copy JSON Feed URL</button><span class="briefing-subscribe__status" data-copy-status role="status" aria-live="polite"></span></div>
        </article>
        <article class="follow-card" data-product="liquilens">
          <span>02 / INSTITUTIONS</span><h2>LiquiLens</h2>
          <p>The banking failure radar, delivered daily at 09:00 IST with the evidence boundary attached.</p>
          ${latestNote('liquilens')}
          <div class="follow-actions"><a href="https://t.me/LiquiLens_bot?start=myquant_follow_liquilens" target="_blank" rel="noopener noreferrer">Start the banking brief ↗</a><a href="/?product=liquilens#wire">Reading room →</a></div>
        </article>
        <article class="follow-card" data-product="seiche">
          <span>03 / FUNDING</span><h2>Seiche</h2>
          <p>The dollar-funding letter at 11:30 UTC, before the US open, with sources and countercase.</p>
          ${latestNote('seiche')}
          <div class="follow-actions"><a href="https://t.me/seiche_desk_bot?start=myquant_follow_seiche" target="_blank" rel="noopener noreferrer">Start the daily letter ↗</a><a href="/?product=seiche#wire">Reading room →</a></div>
        </article>
        <article class="follow-card" data-product="undertow">
          <span>04 / MARKETS</span><h2>Undertow</h2>
          <p>Market-stress alerts and desk updates from the live cross-asset workspace.</p>
          ${latestNote('liquilens-undertow')}
          <div class="follow-actions"><a href="https://t.me/undertow_LiquiLens_bot?start=myquant_follow_undertow" target="_blank" rel="noopener noreferrer">Start market alerts ↗</a><a href="/?product=liquilens-undertow#wire">Reading room →</a></div>
        </article>
        <article class="follow-card" data-product="palimpsest">
          <span>05 / PUBLIC EVIDENCE</span><h2>Palimpsest</h2>
          <p>A daily observatory read across censorship, network interference, and verifiable AI evaluations.</p>
          <div class="follow-actions"><a href="https://t.me/palimpsest_watch_bot?start=myquant_follow_palimpsest" target="_blank" rel="noopener noreferrer">Start the observatory read ↗</a></div>
        </article>
        <article class="follow-card" data-product="narcoscope">
          <span>06 / ORGANIZED CRIME</span><h2>NarcoScope</h2>
          <p>Evidence-led case and network briefings with explicit source and confidence boundaries.</p>
          <div class="follow-actions"><a href="https://t.me/NarcoScopeEvidenceBot?start=ref_myquant_follow" target="_blank" rel="noopener noreferrer">Start evidence briefings ↗</a></div>
        </article>
      </section>

      <aside class="follow-channel">
        <div><p class="eyebrow">THE SIX-DESK PUBLIC WIRE</p><h2>One channel. Six desks.</h2></div>
        <p>Use this when the network matters more than a single question. It is the broadest route, not the quietest one.</p>
        <a href="https://t.me/LiquidityLabDesk" target="_blank" rel="noopener noreferrer">Follow Liquidity Lab Desk ↗</a>
      </aside>
    </main>
    <footer><p>General market reporting and evidence briefings—not personalised investment advice or a transaction recommendation.</p><p><a href="/">Home</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/support">Support</a></p>${COMPANY_FOOTER}</footer>
    <script type="application/ld+json">${JSON.stringify(schema).replaceAll('<', '\\u003c')}</script>
    <script src="/assets/app.js" defer></script>
  </body></html>`
}

function renderPrivacy() {
  return renderInfoPage({
    slug: 'privacy',
    eyebrow: 'PLAIN-ENGLISH PRIVACY NOTE / EFFECTIVE 26 DEC 2026',
    title: 'Your reading list is not our business model.',
    dek: `${BRAND_NAME} is designed to work without an account, advertising identifier, portfolio connection, or behavioural tracking profile.`,
    sections: [
      { heading: 'Who this covers', paragraphs: [
        'This notice covers the public website, its feeds, API and MCP server, the iOS and Android app, and messages sent to the published support address.',
        `${OPERATOR.legalName}, CIN ${OPERATOR.registrationNumber}, runs all of them. Registered office: ${OPERATOR.office}. The <a href="https://liquilens.in/privacy/">company’s privacy page</a> names the services that handle our mail.`,
      ] },
      { heading: 'What stays on your device', paragraphs: [
        'Stories you save and the topics you choose are stored locally on your device. If you use the website’s "Mark caught up" check-date control, that timestamp stays in your browser storage only and can be cleared anytime. We do not receive those choices. Removing the app or clearing browser storage removes that local copy.',
      ] },
      { heading: 'What the app requests', paragraphs: [
        `The app downloads a public evidence feed from <a href="${SITE_ORIGIN}/app-feed/v1.json">${SITE_ORIGIN}/app-feed/v1.json</a>. Vercel hosts the website and feed and may process ordinary request information such as IP address, IP-derived city/country, timestamp, requested path, protocol, user-agent or device/browser details, and service/security diagnostics to deliver and protect the service. See <a href="https://vercel.com/legal/privacy-notice">Vercel’s privacy notice</a>.`,
        'The current app contains no advertising SDK, third-party analytics SDK, account system, location request, contacts access, portfolio import, or cross-app tracking.',
      ] },
      { heading: 'Website measurement and hosting logs', paragraphs: [
        'The delivered website does not load a client-side Vercel Web Analytics or Speed Insights script, and it does not contact a third-party font service. Vercel hosts the website, the feeds, the API and the MCP server. The code of the API and the MCP server writes no log of a request or of a search. Vercel keeps its own request logs for a limited time, during which we can view them, and may retain separate service, abuse-prevention, billing, or security records under its own notice and terms. Vercel is a United States company, so request information can be processed outside India.',
        'We use request information only to serve, secure, debug, and maintain the public service. We do not sell it, use it for cross-site advertising, or combine it with saved-story and topic choices, which remain on the device.',
      ] },
      { heading: 'Store and support data', paragraphs: [
        'Apple and Google process store-account, download, device, crash, diagnostics, and aggregate store-performance information under their own terms and privacy notices. The operator may access the reports those consoles make available.',
        'If you email support, the sender address, message, attachments, and any device details you choose to provide are processed by the email provider and authorised support personnel to answer, secure, or document the request. Do not send brokerage credentials, account numbers, or financial records.',
      ] },
      { heading: 'Links and sources', paragraphs: [
        'Source links open websites operated by cited publishers. Their privacy practices apply after you leave this app.',
        'The Follow page links to Telegram bots and a Telegram channel. If you start a bot, Telegram and that bot receive the interaction, and the bot records the tag in the start link. The bots that keep records about you say what they keep when you send <code>/privacy</code>.',
      ] },
      { heading: 'Retention, questions, and requests', paragraphs: [
        'There is no server-side app account to delete. Device data remains until you remove it, clear app storage, or uninstall, subject to operating-system backup behaviour. Support messages are kept as ordinary correspondence until you ask us to delete them, unless a law requires us to keep them.',
        'If the data practices change, this page and the store disclosures will be updated before the new collection begins.',
      ] },
      { heading: 'Your rights and how to complain', paragraphs: [
        `${OPERATOR.legalName} decides how the personal data described on this page is used, which makes it the data fiduciary under India’s Digital Personal Data Protection Act, 2023.`,
        `<strong>Grievance officer.</strong> ${OPERATOR.contact}. Write to <a href="mailto:${OPERATOR.email}?subject=Privacy">${OPERATOR.email}</a> with the subject Privacy.`,
        '<strong>Your rights.</strong> You can ask what personal data we hold about you and how we use it. You can ask us to correct, complete, update or erase it, unless a law requires us to keep it. Where we rely on your consent, you can withdraw it as easily as you gave it. You can name someone to use these rights for you if you die or cannot act.',
        '<strong>How long we take.</strong> We acknowledge within 7 days and resolve within 30 days. If you are not satisfied, you can complain to the Data Protection Board of India.',
      ] },
    ],
  })
}

function renderTerms() {
  return renderInfoPage({
    slug: 'terms',
    eyebrow: 'TERMS OF USE / EFFECTIVE 26 DEC 2026',
    title: 'The small print, in regular print.',
    dek: 'What this site is for, what you may do with it, and who answers for it.',
    sections: [
      { heading: 'Who runs this site', paragraphs: [
        `${COMPANY_LINE} These terms cover the website, its feeds, its API and its MCP server.`,
        SAME_COMPANY_LINE,
      ] },
      { heading: 'What this is, and is not', paragraphs: [
        'The site explains published market research in plain language and publishes sourced analysis of its own. Every story links to its source and states its limit. Read the source before you rely on a detail.',
        RESEARCH_LINE,
        'A company or bank is named because a public record or a published reading names it. Nothing here is a prediction that an institution will fail.',
      ] },
      { heading: 'What you may do', paragraphs: [
        'Read, link to and quote the stories, with credit to this site and to the source the story names. Subscribe to the <a href="/follow">open feeds</a>. Call the read-only API and MCP server. Keep the source link, the dates and the stated limit with anything you repeat.',
        'The program code is under the <a href="https://github.com/beepboop2025/myquantdoesntspeakenglish/blob/main/LICENSE">MIT licence</a>. That licence does not cover the articles, the collected records, the images and videos, or the names and logos. The <a href="https://github.com/beepboop2025/myquantdoesntspeakenglish/blob/main/RIGHTS.md">rights note</a> says what each part allows. Source material keeps its own licence.',
      ] },
      { heading: 'What you may not do', paragraphs: [
        'Do not present a story as a credit rating or as advice. Do not drop its source, date or limit. Do not disrupt the site, the API or the MCP server.',
      ] },
      { heading: 'Corrections and complaints', paragraphs: [
        `Write to <a href="mailto:${OPERATOR.email}?subject=my%20quant%20correction%20request">${OPERATOR.email}</a> with the page address and what is wrong with it. ${OPERATOR.contact}, handles complaints. The <a href="/corrections">corrections page</a> says how a review works and lists the notices.`,
      ] },
      { heading: 'No guarantee', paragraphs: [
        'The site is free and is provided as it is. Public data arrives late, gets revised and sometimes breaks. We do not promise that a page is complete, current or always available. As far as the law allows, we are not liable for a loss that comes from using the site. Nothing here limits a right that the law does not let us limit.',
      ] },
      { heading: 'Law, changes and privacy', paragraphs: [
        'The laws of India govern these terms, and the courts at Jaipur, Rajasthan have jurisdiction. The date at the top changes when these terms change. The <a href="/privacy">privacy page</a> covers personal data.',
      ] },
    ],
  })
}

function renderEditorial() {
  return renderInfoPage({
    slug: 'editorial',
    eyebrow: 'EDITORIAL STANDARD / PUBLIC BETA',
    title: 'The joke can move. The evidence cannot.',
    dek: 'How specialist articles become plain-English interpretations, how MyQuant analyzes important news, and what may never be blurred between them.',
    sections: [
      { heading: 'Two lanes, two labels', paragraphs: [
        '<strong>Interpreted</strong> means MyQuant is explaining a published Seiche, LiquiLens, or Undertow record. The specialist owns the claim, and the original link, evidence status, clocks, and caveat remain attached. <strong>MyQuant Analysis</strong> means the house desk made its own contribution using named sources; those pieces carry their own limitations and source list.',
      ] },
      { heading: 'A translation is not a new market claim', paragraphs: [
        'Every consumer story must preserve the source claim, canonical source link, evidence status, publication clock, and stated limitation. Plain language may explain scope or mechanism; it may not manufacture certainty, personalise advice, recommend a transaction, or predict an issuer outcome.',
      ] },
      { heading: 'Every interpretation passes the same analysis gate', paragraphs: [
        'A public interpretation must state what the source says, what changed or why no comparison is valid, why the mechanism matters, what to inspect next, and where the evidence stops. The build rejects thin labels, incomplete sentences, missing clocks, missing source identity, and known invalid comparison grammar.',
        '<strong>Reviewed revision-bound</strong> copy is tied to an exact source fingerprint and human review receipt. <strong>Deterministic source-grounded</strong> copy uses only source fields and controlled explanations. The quality gate does not relabel deterministic copy as human-reviewed.',
      ] },
      { heading: 'Fleet coverage is not analysis eligibility', paragraphs: [
        'The coverage ledger maps all registered core repositories, research modules, and adjacent surfaces to an exact family-manifest revision. Only projects with compatible public reading contracts enter the article archive. Research-only, upstream, private, paused, delivery, and separate-domain projects stay visible with their reason instead of being silently omitted or turned into invented articles.',
      ] },
      { heading: 'Website archive and app are separate channels', paragraphs: [
        'At the operator’s direction, the website creates a reading page for every normalized record that its source marks PUBLISHED, plus published house articles. An interpretation is a distinct explanatory work and always links to the canonical specialist record; this channel setting is not a representation that every record received legal or regulatory clearance.',
        'The mobile app feed is suspended and contains zero stories. A future app release still requires reviewed consumer copy, exact-fingerprint approvals, and its separate production-build authorization.',
      ] },
      { heading: 'Known high-risk lanes', paragraphs: [
        'The web archive can include source records with named-issuer language, proprietary tiers, rankings, or pre-registered market calls. Their canonical source, evidence status, contribution, and limitation remain visible. Publication does not convert those records into personalised advice, a transaction recommendation, or a claim of legal clearance.',
        'A challenged record can be corrected, retracted, superseded, or removed through the content-status ledger. The emergency stop remains available for the complete website archive.',
      ] },
      { heading: 'Conflicts and sponsorship', paragraphs: [
        `${SAME_COMPANY_LINE} An interpretation on this site therefore explains work by the company that runs it.`,
        'Paid placements must be visibly labelled. A sponsor cannot buy a finding, ranking, omission, source choice, or softened limitation. Material interests and relationships relevant to a story must be checked and disclosed under the policy approved for the launch territory.',
      ] },
      { heading: 'Report a concern', paragraphs: [
        'Send a precise concern, source, URL, and supporting record to <a href="mailto:mrinal@liquilens.in?subject=my%20quant%20editorial%20concern">mrinal@liquilens.in</a>. Do not send confidential financial credentials or unlawfully obtained material.',
      ] },
    ],
  })
}

function renderCorrections(notices, stories = []) {
  const noticeParagraphs = notices.length
    ? notices.map((notice) => `<strong>${escapeHtml(notice.status)}</strong> · ${escapeHtml(notice.id)} · <time datetime="${escapeHtml(notice.effectiveAt)}">${escapeHtml(shortDate(notice.effectiveAt))}</time><br>${escapeHtml(notice.summary)}${notice.replacementUrl ? ` <a href="${escapeHtml(notice.replacementUrl)}">Replacement record ↗</a>` : ''}`)
    : ['No MyQuant editorial retractions, supersessions, or channel notices are recorded in the current edition.']
  const sourceCorrections = collectSourceCorrections(stories)
  const sourceCorrectionParagraphs = sourceCorrections.length
    ? sourceCorrections.map((entry) => {
        const fields = entry.fields.length ? ` · fields: <code>${escapeHtml(entry.fields.join(', '))}</code>` : ''
        const briefingPath = new URL(entry.briefingUrl).pathname
        return `<strong>SOURCE METADATA CORRECTION</strong> · ${escapeHtml(entry.deskLabel)} · <code>${escapeHtml(entry.id)}</code> · recorded <time datetime="${escapeHtml(entry.correctedAtUtc)}">${escapeHtml(entry.correctedAtLabel)}</time>${fields}<br>${escapeHtml(entry.note)} <a href="${escapeHtml(briefingPath)}">Open MyQuant briefing →</a> · <a href="${escapeHtml(entry.sourceUrl)}" target="_blank" rel="noopener noreferrer">Original source record ↗</a>`
      })
    : ['No upstream source-recorded metadata corrections are present in the current edition.']
  return renderInfoPage({
    slug: 'corrections',
    eyebrow: 'CORRECTIONS / VERSIONED AND VISIBLE',
    title: 'Fix the record, not just the vibe.',
    dek: 'Editorial notices and source-recorded metadata corrections remain visible in this ledger, on individual briefings, in committee notes, and in the public feeds.',
    sections: [
      { heading: 'Editorial channel notices', paragraphs: noticeParagraphs },
      { heading: 'Source-recorded metadata corrections', paragraphs: sourceCorrectionParagraphs },
      { heading: 'What each label means', paragraphs: [
        '<strong>Corrected</strong> means the story remains available with a material change explained. <strong>Source metadata correction</strong> means the upstream specialist recorded a timestamp or metadata fix while keeping the underlying analysis attached. <strong>Retracted</strong> means the central claim or publication basis is no longer supportable and normal distribution stops. <strong>Superseded</strong> means a replacement record should be used.',
      ] },
      { heading: 'Offline limitation', paragraphs: [
        'A connected feed or app client receives updated timestamps and correction records on refresh. A device that stays offline cannot receive a later correction or retraction; reconnect and refresh before relying on a saved copy.',
      ] },
      { heading: 'Request a review', paragraphs: [
        'Email <a href="mailto:mrinal@liquilens.in?subject=my%20quant%20correction%20request">mrinal@liquilens.in</a> with the exact URL, disputed words or number, the reason, and the best primary evidence available. A request does not guarantee removal; it triggers an evidence and rights review.',
      ] },
    ],
  })
}

function renderAccessibility() {
  return renderInfoPage({
    slug: 'accessibility',
    eyebrow: 'ACCESSIBILITY / WORKING STANDARD',
    title: 'The translation should include everyone.',
    dek: 'The site and app are built for system text, keyboard and screen-reader use, reduced motion, visible focus, and plain-language navigation.',
    sections: [
      { heading: 'Current support', paragraphs: [
        'The website provides a skip link, semantic headings, visible keyboard focus, text alternatives for functional graphics, and reduced-motion handling. The app uses native accessibility labels, system text scaling, large tap targets, and labelled source links.',
      ] },
      { heading: 'Known verification boundary', paragraphs: [
        'This is not a claim of formal certification. Final signed iOS and Android builds still require device testing with VoiceOver and TalkBack, largest text sizes, switch/keyboard navigation, contrast checks, orientation, and reduced motion before each public territory is approved.',
      ] },
      { heading: 'Get help or report a barrier', paragraphs: [
        'Email <a href="mailto:mrinal@liquilens.in?subject=my%20quant%20accessibility">mrinal@liquilens.in</a> with the page or screen, device, assistive technology, and the task you could not complete. Do not include financial credentials.',
      ] },
    ],
  })
}

function renderSecurity() {
  return renderInfoPage({
    slug: 'security',
    eyebrow: 'SECURITY / RESPONSIBLE REPORTING',
    title: 'Found a crack in the evidence pipe?',
    dek: 'A narrow disclosure channel for vulnerabilities affecting the public site, app, feed integrity, or release controls.',
    sections: [
      { heading: 'What to report', paragraphs: [
        'Report reproducible vulnerabilities that could alter published content, expose non-public records, bypass release controls, compromise deployment access, or affect user devices. Include the affected URL/version, steps, impact, and a safe proof of concept.',
      ] },
      { heading: 'Safe handling', paragraphs: [
        'Do not access unnecessary data, disrupt service, trade on non-public information, phish people, use social engineering, or publish exploit details before there is a reasonable opportunity to investigate and mitigate. This page does not authorise conduct prohibited by law.',
      ] },
      { heading: 'Contact', paragraphs: [
        'Email <a href="mailto:mrinal@liquilens.in?subject=my%20quant%20security%20report">mrinal@liquilens.in</a>. Do not send secrets in ordinary email; first ask for a secure exchange method. No bounty is promised unless agreed in writing before work is performed.',
      ] },
    ],
  })
}

function renderSupport() {
  return renderInfoPage({
    slug: 'support',
    eyebrow: 'THE DESK BEHIND THE DESK',
    title: 'Something got lost in translation?',
    dek: `Help with the free ${BRAND_NAME} app, its current evidence feed, saved stories, and source links.`,
    sections: [
      { heading: 'Refresh the current edition', paragraphs: [
        'Pull down on Today to request the newest edition. If the network or evidence feed is unavailable, the app keeps the last valid edition or opens its bundled offline edition. A saved edition is labelled clearly; it is never presented as live.',
      ] },
      { heading: 'Saved stories and topics', paragraphs: [
        'Bookmarks and topic choices live only on the device. Reinstalling the app or clearing its storage resets them. The app intentionally has no login or cloud sync in this release.',
      ] },
      { heading: 'Report a problem', paragraphs: [
        'Email <a href="mailto:mrinal@liquilens.in?subject=my%20quant%20app%20support">mrinal@liquilens.in</a> with your device model, operating-system version, and what you expected to happen. Do not send brokerage credentials, account numbers, or other financial information.',
      ] },
      { heading: 'Service boundary', paragraphs: [
        'The app publishes general market reporting and plain-language explanations. It does not provide personalised investment advice, executable quotes, credit ratings, transaction recommendations, or predictions that an institution will fail.',
      ] },
    ],
  })
}

function renderFeedJson(stories, consumerCopy) {
  return `${JSON.stringify({
    version: 'https://jsonfeed.org/version/1.1', title: BRAND_NAME,
    home_page_url: `${SITE_ORIGIN}/`, feed_url: `${SITE_ORIGIN}/feed.json`,
    description: 'Specialist market articles interpreted in plain English, plus sourced MyQuant analysis.',
    _mqdnse: {
      schema: 'mqdnse.web-feed.v1',
      itemSchema: 'mqdnse.web-feed-item.v1',
      authority: 'PUBLIC_EDITORIAL_ARCHIVE',
      appDistribution: 'SUSPENDED_SEPARATE_CHANNEL',
    },
    items: stories.map((story) => {
      const interpretation = buildInterpretation(story, consumerCopy?.[story.id])
      const copy = {
        state: interpretation?.copyState || 'HOUSE_AUTHORED',
        inEnglish: interpretation?.inEnglish || story.dek,
        whyItMatters: interpretation?.whyItMatters || story.contribution,
        uncertainty: interpretation?.uncertainty || story.limitation,
        ...(interpretation ? {
          whatChanged: interpretation.analysis.whatChanged,
          nextCheck: interpretation.analysis.nextCheck,
          qualityGate: interpretation.analysis.qualityGate,
          method: interpretation.analysis.copyMethod,
        } : {}),
        ...(interpretation?.keyNumber ? { keyNumber: interpretation.keyNumber } : {}),
      }
      const sourceFormat = interpretation ? describeSourceFormat(story.url) : null
      const sources = interpretation
        ? [{
            id: story.id,
            label: `${productLabel(story.product)}${sourceFormat.parenSuffix}`,
            url: story.url,
            fingerprint: story.fingerprint,
          }]
        : story.article.sources.map((source) => ({ ...source }))
      const publishedIso = isoDate(story.published)
      const updatedIso = storyUpdatedIso(story)
      return {
        id: story.id,
        url: publicStoryUrl(story),
        ...(interpretation ? { external_url: story.url } : {}),
        title: story.title,
        summary: copy.inEnglish,
        date_published: publishedIso,
        ...(updatedIso > publishedIso ? { date_modified: updatedIso } : {}),
        tags: [interpretation ? 'interpreted' : 'myquant-analysis', story.product, story.beat, story.evidenceStatus],
        _mqdnse: {
          schema: 'mqdnse.web-feed-item.v1',
          lane: interpretation ? 'INTERPRETED' : 'MYQUANT_ANALYSIS',
          product: story.product,
          beat: story.beat,
          editorialClass: story.editorialClass,
          articleType: story.articleType,
          sourceRecordId: story.id,
          sourceUrl: interpretation ? story.url : story.url,
          evidence: {
            status: story.evidenceStatus,
            eventTime: isoDate(story.eventTime),
            knowledgeTime: isoDate(story.knowledgeTime),
            publicationStatus: story.publicationStatus,
            contribution: story.contribution,
            limitation: story.limitation,
            sourceFingerprint: story.fingerprint,
            ...(story.corrections?.length ? { corrections: story.corrections.map((correction) => ({ ...correction })) } : {}),
          },
          copy,
          sources,
          ...(story.newsGate ? { newsGate: story.newsGate } : {}),
        },
      }
    }),
  }, null, 2)}\n`
}

function renderAppFeed(stories, generatedAt, consumerCopy, notices, releaseStatus) {
  return `${JSON.stringify(buildAppFeed(stories, generatedAt, consumerCopy, notices, releaseStatus), null, 2)}\n`
}

function renderFeedXml(stories, consumerCopy) {
  const updatedMs = stories.length
    ? Math.max(...stories.map((story) => Date.parse(storyUpdatedIso(story))).filter((ms) => Number.isFinite(ms)))
    : Date.now()
  const updated = new Date(updatedMs).toISOString()
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>${escapeXml(BRAND_NAME)}</title><subtitle>Specialist finance reporting, interpreted with evidence links.</subtitle><id>${SITE_ORIGIN}/</id><author><name>${escapeXml(BRAND_NAME)}</name><uri>${SITE_ORIGIN}/</uri></author><link rel="alternate" type="text/html" href="${SITE_ORIGIN}/"/><link rel="self" type="application/atom+xml" href="${SITE_ORIGIN}/feed.xml"/><updated>${escapeXml(updated)}</updated>${stories.map((story) => { const interpretation = buildInterpretation(story, consumerCopy?.[story.id]); const entryUpdated = storyUpdatedIso(story); const entryContent = buildAtomEntryContent(story, interpretation); const sourceFmt = interpretation ? describeSourceFormat(story.url) : null; const relatedTitle = sourceFmt?.isMutableDatedJson ? `Latest ${productLabel(story.product)} edition for date (mutable JSON)` : `Original ${productLabel(story.product)} record${sourceFmt?.shortTag || ''}`; return `<entry><id>${escapeXml(story.id)}</id><title>${escapeXml(story.title)}</title><link rel="alternate" type="text/html" href="${escapeXml(publicStoryUrl(story))}"/>${interpretation ? `<link rel="related" href="${escapeXml(story.url)}" title="${escapeXml(relatedTitle)}"/>` : ''}<published>${escapeXml(isoDate(story.published))}</published><updated>${escapeXml(entryUpdated)}</updated><summary>${escapeXml(interpretation?.inEnglish || story.dek)}</summary><content type="text">${escapeXml(entryContent)}</content><category term="${interpretation ? 'interpreted' : 'myquant-analysis'}"/><category term="${escapeXml(story.product)}"/></entry>` }).join('')}</feed>\n`
}

function renderRobots() {
  const agents = [
    'Googlebot',
    'Google-Extended',
    'Bingbot',
    'OAI-SearchBot',
    'ChatGPT-User',
    'GPTBot',
    'ClaudeBot',
    'Claude-SearchBot',
    'Claude-User',
    'PerplexityBot',
    'Perplexity-User',
  ]
  const groups = agents.map((agent) => `User-agent: ${agent}\nAllow: /`).join('\n\n')
  return `${groups}\n\nUser-agent: *\nAllow: /\n\nSitemap: ${SITE_ORIGIN}/sitemap.xml\n`
}

function renderLlmsTxt() {
  return `# ${BRAND_NAME}

MyQuant publishes two explicit lanes: Interpreted pages for source-published Seiche, LiquiLens, and Undertow articles; and MyQuant Analysis for independently sourced house reporting on important market news. The mobile app feed is suspended.

- Home: ${SITE_ORIGIN}/
- JSON Feed: ${SITE_ORIGIN}/feed.json
- Atom: ${SITE_ORIGIN}/feed.xml
- Follow and subscribe: ${SITE_ORIGIN}/follow
- Suspended app feed: ${SITE_ORIGIN}/app-feed/v1.json
- Public API: ${SITE_ORIGIN}/api/v1/capabilities
- OpenAPI: ${SITE_ORIGIN}/openapi.json
- MCP: ${SITE_ORIGIN}/mcp
- MCP discovery: ${SITE_ORIGIN}/.well-known/mcp.json
- AI catalog: ${SITE_ORIGIN}/.well-known/ai-catalog.json
- Fleet coverage ledger: ${SITE_ORIGIN}/coverage
- Editorial standard: ${SITE_ORIGIN}/editorial
- Corrections: ${SITE_ORIGIN}/corrections
- Privacy: ${SITE_ORIGIN}/privacy
- Terms: ${SITE_ORIGIN}/terms
- Every interpretation links to the canonical specialist record and preserves its evidence boundary.
- MyQuant Analysis names its sources and original contribution separately.
- General market reporting and plain-English explanations, not personalised investment advice or a transaction recommendation.

## Specialist source desks

- Seiche, https://seiche.info/: system-level US dollar funding stress from public data
- LiquiLens, https://liquilens.in/: institution-level financial fragility and early-warning research
- Undertow, https://liquilens-undertow.com/: market liquidity, provider fragility, and estimated exit cost

## Independent evidence desk

- NarcoScope, https://narcoscope.com/: a public-interest explorer for official drug-market records. It shares this network's evidence standards, not its financial subject.
`
}

async function write(path, value) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, value)
}

async function build() {
  const cache = await syncFeeds()
  const fleetRegistry = await loadFleetRegistry()
  const appCopy = await readJson(appCopyPath)
  const publicationHolds = await readJson(publicationHoldsPath)
  const publicationApprovals = await readJson(publicationApprovalsPath)
  const contentStatus = await readJson(contentStatusPath)
  const releasePolicy = await readJson(releasePolicyPath)
  if (!validAppCopyDocument(appCopy)) {
    throw new Error('data/app-copy.json: invalid app-copy contract')
  }
  const house = await loadHouseArticles()
  const allStories = [...Object.values(cache.feeds).flat(), ...house]
    .filter((story) => story.publicationStatus === 'PUBLISHED')
    .sort((a, b) => Date.parse(b.published) - Date.parse(a.published))
  const emergencyOverride = process.env.MQ_PUBLICATION_STOP === '1'
  const siteCandidates = selectPublicationCandidates(
    allStories,
    publicationHolds,
    publicationApprovals,
    releasePolicy,
    'site',
  )
  const appCandidates = selectPublicationCandidates(
    allStories,
    publicationHolds,
    publicationApprovals,
    releasePolicy,
    'app-feed',
  )
  const siteStatus = applyContentStatus(siteCandidates, contentStatus, 'site')
  const appStatus = applyContentStatus(appCandidates, contentStatus, 'app-feed')
  const siteRelease = applyReleasePolicy(siteStatus.stories, releasePolicy, 'site', emergencyOverride)
  const appRelease = applyReleasePolicy(appStatus.stories, releasePolicy, 'app-feed', emergencyOverride)
  const stories = siteRelease.stories
  const appStories = appRelease.stories
  const publicHouse = stories.filter((story) => story.product === 'myquant')
  const publicInterpretations = stories
    .filter((story) => story.product !== 'myquant')
    .map((story) => buildInterpretation(story, appCopy.stories[story.id]))
  const interpretationSlugs = new Set()
  for (const interpretation of publicInterpretations) {
    if (!interpretation || interpretationSlugs.has(interpretation.slug)) {
      throw new Error(`invalid or duplicate interpretation slug: ${interpretation?.slug || '(empty)'}`)
    }
    const qualityIssues = interpretationQualityIssues(interpretation)
    if (qualityIssues.length || interpretation.analysis.qualityGate !== 'PASSED') {
      throw new Error(`analysis quality failed for ${interpretation.id}: ${qualityIssues.join('; ')}`)
    }
    interpretationSlugs.add(interpretation.slug)
  }

  await rm(dist, { recursive: true, force: true })
  await mkdir(dist, { recursive: true })
  await cp(join(root, 'assets'), join(dist, 'assets'), { recursive: true })
  for (const name of [
    'field-tape-my-quant.mp4',
    'field-tape-my-quant-poster.jpg',
    'field-tape-vennett.mp4',
    'field-tape-vennett-poster.jpg',
  ]) {
    await rm(join(dist, 'assets', 'media', name), { force: true })
  }
  await cp(join(root, 'public'), dist, { recursive: true })
  await cp(join(root, 'server.json'), join(dist, 'server.json'))
  const deskSummaries = buildDeskSummaries(stories, cache.statuses)
  const storyNeighbors = buildStoryNeighbors(stories)
  await write(join(dist, 'index.html'), renderHome(stories, cache, appCopy.stories, fleetRegistry))
  await write(join(dist, 'coverage', 'index.html'), renderCoverage(fleetRegistry, cache, stories))
  await write(join(dist, 'follow', 'index.html'), renderFollow(deskSummaries))
  await write(join(dist, 'advertise', 'index.html'), renderAdvertise())
  await write(join(dist, 'privacy', 'index.html'), renderPrivacy())
  await write(join(dist, 'terms', 'index.html'), renderTerms())
  await write(join(dist, 'support', 'index.html'), renderSupport())
  await write(join(dist, 'editorial', 'index.html'), renderEditorial())
  await write(join(dist, 'corrections', 'index.html'), renderCorrections(siteStatus.notices, stories))
  await write(join(dist, 'accessibility', 'index.html'), renderAccessibility())
  await write(join(dist, 'security', 'index.html'), renderSecurity())
  for (const article of publicHouse) {
    await write(
      join(dist, 'articles', article.article.slug, 'index.html'),
      renderArticle(article, storyNeighbors.get(article.id) || null),
    )
  }
  for (const interpretation of publicInterpretations) {
    await write(
      join(dist, 'interpreted', interpretation.slug, 'index.html'),
      renderInterpretation(interpretation, storyNeighbors.get(interpretation.id) || null),
    )
  }
  await write(join(dist, 'feed.json'), renderFeedJson(stories, appCopy.stories))
  const appFeed = renderAppFeed(
    appStories,
    cache.syncedAt,
    appCopy.stories,
    appStatus.notices,
    appRelease.releaseStatus,
  )
  const appPublishedCount = JSON.parse(appFeed).stories.length
  await write(join(dist, 'app-feed', 'v1.json'), appFeed)
  await write(join(dist, 'feed.xml'), renderFeedXml(stories, appCopy.stories))
  await write(join(dist, 'robots.txt'), renderRobots())
  const newestMs = stories.length
    ? Math.max(...stories.map((story) => Date.parse(storyUpdatedIso(story))).filter((ms) => Number.isFinite(ms)))
    : Number.NaN
  const newest = Number.isFinite(newestMs) ? new Date(newestMs).toISOString().slice(0, 10) : null
  const correctionDates = [
    ...siteStatus.notices.map((notice) => Date.parse(notice.effectiveAt)),
    ...collectSourceCorrections(stories).map((entry) => Date.parse(entry.correctedAtUtc)),
  ].filter((ms) => Number.isFinite(ms))
  const latestCorrectionDate = correctionDates.length
    ? new Date(Math.max(...correctionDates)).toISOString().slice(0, 10)
    : null
  const urls = [
    { loc: `${SITE_ORIGIN}/`, lastmod: newest },
    { loc: `${SITE_ORIGIN}/coverage`, lastmod: fleetRegistry.reviewedAt.slice(0, 10) },
    { loc: `${SITE_ORIGIN}/follow` },
    { loc: `${SITE_ORIGIN}/advertise` },
    { loc: `${SITE_ORIGIN}/privacy` },
    { loc: `${SITE_ORIGIN}/terms` },
    { loc: `${SITE_ORIGIN}/support` },
    { loc: `${SITE_ORIGIN}/editorial` },
    { loc: `${SITE_ORIGIN}/corrections`, ...(latestCorrectionDate ? { lastmod: latestCorrectionDate } : {}) },
    { loc: `${SITE_ORIGIN}/accessibility` },
    { loc: `${SITE_ORIGIN}/security` },
    ...stories.map((story) => ({ loc: publicStoryUrl(story), lastmod: storyUpdatedIso(story).slice(0, 10) })),
  ]
  await write(join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(({ loc, lastmod }) => `<url><loc>${escapeXml(loc)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`).join('')}</urlset>\n`)
  await write(join(dist, 'llms.txt'), renderLlmsTxt())
  process.stdout.write(`Built ${publicInterpretations.length} interpretations and ${publicHouse.length}/${house.length} house articles from ${stories.length}/${allStories.length} eligible records; ${appPublishedCount} app stories (app ${appRelease.releaseStatus}) into ${dist}\n`)
}

await build()
