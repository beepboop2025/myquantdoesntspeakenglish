import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

import {
  DESK_ORDER,
  buildDeskSummaries,
  buildStoryNeighbors,
} from '../scripts/lib.mjs'

test('buildDeskSummaries reports exact per-desk source dates and handles empty or older desks honestly', () => {
  const stories = [
    {
      id: 'liquilens-undertow:2026-12-04',
      product: 'liquilens-undertow',
      title: 'Undertow latest',
      publicationStatus: 'PUBLISHED',
      published: '2026-12-04T14:11:14Z',
      eventTime: '2026-12-04T00:00:00Z',
      evidenceStatus: 'DERIVED',
    },
    {
      id: 'liquilens:ndfi',
      product: 'liquilens',
      title: 'LiquiLens NDFI',
      publicationStatus: 'PUBLISHED',
      published: '2026-11-26T20:17:19Z',
      eventTime: '2026-09-30T00:00:00Z',
      evidenceStatus: 'DERIVED',
    },
    {
      id: 'seiche:2026-09-24-daily',
      product: 'seiche',
      title: 'Seiche older record',
      publicationStatus: 'PUBLISHED',
      published: '2026-09-24T15:47:53Z',
      eventTime: '2026-09-23T00:00:00Z',
      evidenceStatus: 'DERIVED',
    },
    {
      id: 'seiche:draft-ignored',
      product: 'seiche',
      title: 'Unpublished draft',
      publicationStatus: 'DRAFT',
      published: '2026-12-05T00:00:00Z',
      eventTime: '2026-12-05T00:00:00Z',
      evidenceStatus: 'DERIVED',
    },
  ]
  const summaries = buildDeskSummaries(stories, {
    'liquilens-undertow': { state: 'live' },
    liquilens: { state: 'live' },
    seiche: { state: 'cached' },
  })
  assert.deepEqual(summaries.map((d) => d.product), [...DESK_ORDER])
  const byProduct = Object.fromEntries(summaries.map((d) => [d.product, d]))

  assert.equal(byProduct['liquilens-undertow'].latestPublishedDate, '2026-12-04')
  assert.equal(byProduct['liquilens-undertow'].count, 1)
  assert.equal(byProduct.liquilens.latestPublishedDate, '2026-11-26')
  assert.equal(byProduct.liquilens.latestEventDate, '2026-09-30')
  assert.equal(byProduct.seiche.latestPublishedDate, '2026-09-24')
  assert.equal(byProduct.seiche.feedState, 'cached')
  assert.equal(byProduct.seiche.count, 1)
  // Empty desk must never fabricate dates or URLs.
  assert.equal(byProduct.myquant.count, 0)
  assert.equal(byProduct.myquant.latestPublished, null)
  assert.equal(byProduct.myquant.latestPublishedDate, null)
  assert.equal(byProduct.myquant.latestUrl, null)
  assert.equal(byProduct.myquant.feedState, 'empty')
})

test('buildStoryNeighbors links newer and older readings within the same desk only', () => {
  const stories = [
    { id: 'u:3', product: 'liquilens-undertow', title: 'Day 3', publicationStatus: 'PUBLISHED', published: '2026-12-04T12:00:00Z' },
    { id: 'u:2', product: 'liquilens-undertow', title: 'Day 2', publicationStatus: 'PUBLISHED', published: '2026-12-03T12:00:00Z' },
    { id: 'u:1', product: 'liquilens-undertow', title: 'Day 1', publicationStatus: 'PUBLISHED', published: '2026-12-02T12:00:00Z' },
    { id: 'l:1', product: 'liquilens', title: 'Bank solo', publicationStatus: 'PUBLISHED', published: '2026-11-26T12:00:00Z' },
  ]
  const neighbors = buildStoryNeighbors(stories)

  assert.equal(neighbors.get('u:3').deskRank, 1)
  assert.equal(neighbors.get('u:3').newer, null)
  assert.equal(neighbors.get('u:3').older.id, 'u:2')

  assert.equal(neighbors.get('u:2').deskRank, 2)
  assert.equal(neighbors.get('u:2').newer.id, 'u:3')
  assert.equal(neighbors.get('u:2').older.id, 'u:1')

  assert.equal(neighbors.get('u:1').deskRank, 3)
  assert.equal(neighbors.get('u:1').newer.id, 'u:2')
  assert.equal(neighbors.get('u:1').older, null)

  assert.equal(neighbors.get('l:1').deskCount, 1)
  assert.equal(neighbors.get('l:1').newer, null)
  assert.equal(neighbors.get('l:1').older, null)
})

function createMockElement(tag, attrs = {}) {
  const listeners = new Map()
  const classes = new Set((attrs.className || '').split(/\s+/).filter(Boolean))
  const attributes = new Map()
  return {
    tagName: tag.toUpperCase(),
    id: attrs.id || '',
    value: attrs.value || '',
    hidden: Boolean(attrs.hidden),
    textContent: attrs.textContent || '',
    dataset: { ...(attrs.dataset || {}) },
    classList: {
      toggle(name, force) {
        if (force === undefined) {
          if (classes.has(name)) classes.delete(name)
          else classes.add(name)
        } else if (force) {
          classes.add(name)
        } else {
          classes.delete(name)
        }
      },
      contains(name) { return classes.has(name) },
    },
    setAttribute(name, val) { attributes.set(name, String(val)) },
    getAttribute(name) { return attributes.get(name) ?? null },
    addEventListener(type, fn) {
      const list = listeners.get(type) || []
      list.push(fn)
      listeners.set(type, list)
    },
    dispatch(type, event = {}) {
      for (const fn of listeners.get(type) || []) fn(event)
    },
    scrollIntoView() {},
  }
}

async function runAppHarness({ search = '', initialStorage = {} } = {}) {
  const scriptSource = await readFile(new URL('../assets/app.js', import.meta.url), 'utf8')
  const storageMap = new Map(Object.entries(initialStorage))
  const historyCalls = []

  const deskFreshness = [
    { product: 'liquilens-undertow', label: 'Undertow', count: 2, latestPublished: '2026-12-04T14:11:14.000Z', latestPublishedDate: '2026-12-04' },
    { product: 'liquilens', label: 'LiquiLens', count: 1, latestPublished: '2026-11-26T20:17:19.000Z', latestPublishedDate: '2026-11-26' },
    { product: 'seiche', label: 'Seiche', count: 1, latestPublished: '2026-09-24T15:47:53.000Z', latestPublishedDate: '2026-09-24' },
    { product: 'myquant', label: 'House desk', count: 0, latestPublished: null, latestPublishedDate: null },
  ]

  const wire = createMockElement('section', {
    id: 'wire',
    dataset: { editionLatest: '2026-12-04T14:11:14.000Z', editionDate: '2026-12-04' },
  })
  const cards = [
    createMockElement('li', {
      dataset: { product: 'liquilens-undertow', published: '2026-12-04', publishedIso: '2026-12-04T14:11:14.000Z', search: 'crypto tighter undertow' },
    }),
    createMockElement('li', {
      dataset: { product: 'liquilens-undertow', published: '2026-12-01', publishedIso: '2026-12-01T23:09:33.000Z', search: 'crypto falls undertow' },
    }),
    createMockElement('li', {
      dataset: { product: 'liquilens', published: '2026-11-26', publishedIso: '2026-11-26T20:17:19.000Z', search: 'northpointe ndfi liquilens' },
    }),
    createMockElement('li', {
      dataset: { product: 'seiche', published: '2026-09-24', publishedIso: '2026-09-24T15:47:53.000Z', search: 'plumbing erosion seiche' },
    }),
  ]
  const filterButtons = ['all', 'seiche', 'liquilens', 'liquilens-undertow', 'myquant'].map((id) =>
    createMockElement('button', { dataset: { filter: id } }))
  const presetButtons = ['all', '7d', '30d', 'check'].map((preset) =>
    createMockElement('button', {
      id: preset === 'check' ? 'sinceCheckBtn' : '',
      hidden: preset === 'check',
      dataset: { sincePreset: preset },
    }))
  const elements = {
    wire,
    storySearch: createMockElement('input', { id: 'storySearch' }),
    visibleCount: createMockElement('strong', { id: 'visibleCount' }),
    noResults: createMockElement('div', { id: 'noResults', hidden: true }),
    noResultsText: createMockElement('p', { id: 'noResultsText' }),
    resetFiltersBtn: createMockElement('button', { id: 'resetFiltersBtn' }),
    sinceDate: createMockElement('input', { id: 'sinceDate' }),
    sinceCheckBtn: presetButtons[3],
    saveCheckBtn: createMockElement('button', { id: 'saveCheckBtn' }),
    clearCheckBtn: createMockElement('button', { id: 'clearCheckBtn', hidden: true }),
    copyViewBtn: createMockElement('button', { id: 'copyViewBtn' }),
    returnStatus: createMockElement('p', { id: 'returnStatus' }),
    deskFreshnessData: createMockElement('script', { id: 'deskFreshnessData', textContent: JSON.stringify(deskFreshness) }),
  }

  const locationObj = {
    href: `https://myquantdoesntspeakenglish.com/${search}`,
    search,
    pathname: '/',
    hash: '',
  }

  const windowObj = {
    location: locationObj,
    history: {
      replaceState(_state, _title, next) {
        historyCalls.push(next)
        const parsed = new URL(next, 'https://myquantdoesntspeakenglish.com')
        locationObj.href = parsed.href
        locationObj.search = parsed.search
        locationObj.hash = parsed.hash
      },
    },
    localStorage: {
      getItem(k) { return storageMap.has(k) ? storageMap.get(k) : null },
      setItem(k, v) { storageMap.set(k, String(v)) },
      removeItem(k) { storageMap.delete(k) },
    },
    matchMedia: () => ({ matches: true }),
  }

  const documentObj = {
    getElementById(id) { return elements[id] || null },
    querySelectorAll(selector) {
      if (selector === '[data-filter]') return filterButtons
      if (selector === '[data-story]') return cards
      if (selector === '[data-since-preset]') return presetButtons
      return []
    },
  }

  const context = vm.createContext({
    window: windowObj,
    document: documentObj,
    navigator: {},
    URL,
    URLSearchParams,
    Intl,
    Date,
    Set,
    Object,
    Array,
    Number,
    String,
    Boolean,
    JSON,
    Math,
  })
  vm.runInContext(scriptSource, context)
  return { elements, cards, filterButtons, presetButtons, storageMap, historyCalls }
}

test('client returning-reader workflow handles first use, saved local return check, older-desk cutoff, and empty future cutoff', async () => {
  // 1. First-time reader: sees all 4 stories, no saved check button, can mark caught up locally.
  const first = await runAppHarness()
  assert.equal(first.elements.visibleCount.textContent, '4')
  assert.equal(first.elements.sinceCheckBtn.hidden, true)
  assert.match(first.elements.returnStatus.textContent, /Latest reading on file: 04 Dec 2026/)

  first.elements.saveCheckBtn.dispatch('click')
  assert.ok(first.storageMap.has('mqdnse.lastCheck.v1'))
  assert.equal(first.elements.visibleCount.textContent, '0')
  assert.equal(first.elements.noResults.hidden, false)
  assert.match(first.elements.noResultsText.textContent, /Caught up: no readings published after your saved check/)

  // Reset returns to all readings cleanly.
  first.elements.resetFiltersBtn.dispatch('click')
  assert.equal(first.elements.visibleCount.textContent, '4')
  assert.equal(first.elements.noResults.hidden, true)

  // 2. Returning reader whose prior local check was 01 Dec 2026 sees exactly 1 new reading (04 Dec).
  const returning = await runAppHarness({
    initialStorage: {
      'mqdnse.lastCheck.v1': JSON.stringify({
        checkedIso: '2026-12-01T23:09:33.000Z',
        checkedDate: '2026-12-01',
        savedAt: '2026-12-01T23:15:00.000Z',
      }),
    },
  })
  assert.equal(returning.elements.sinceCheckBtn.hidden, false)
  assert.equal(returning.elements.sinceCheckBtn.textContent, 'New since check (1)')
  assert.match(returning.elements.returnStatus.textContent, /1 new reading since your saved check on 01 Dec 2026/)

  returning.elements.sinceCheckBtn.dispatch('click')
  assert.equal(returning.elements.visibleCount.textContent, '1')
  assert.equal(returning.cards[0].hidden, false)
  assert.equal(returning.cards[1].hidden, true)
  assert.match(returning.historyCalls.at(-1), /\?mode=new/)

  // 3. Older-data desk URL filter: Seiche since 2026-10-01 produces honest empty state with latest Seiche date.
  const olderDesk = await runAppHarness({ search: '?product=seiche&since=2026-10-01' })
  assert.equal(olderDesk.elements.visibleCount.textContent, '0')
  assert.equal(olderDesk.elements.noResults.hidden, false)
  assert.match(olderDesk.elements.returnStatus.textContent, /0 Seiche readings published on or after 01 Oct 2026 \(3 across other desks in that window\)/)
  assert.match(olderDesk.elements.noResultsText.textContent, /No Seiche readings published on or after 01 Oct 2026/)
  assert.match(olderDesk.elements.noResultsText.textContent, /Latest Seiche reading on file is 24 Sept? 2026/)

  // 4. Future cutoff URL filter: empty-data case reports exact latest dates across desks.
  const futureCutoff = await runAppHarness({ search: '?since=2026-12-05' })
  assert.equal(futureCutoff.elements.visibleCount.textContent, '0')
  assert.equal(futureCutoff.elements.noResults.hidden, false)
  assert.match(futureCutoff.elements.noResultsText.textContent, /No readings published on or after 05 Dec 2026/)
  assert.match(futureCutoff.elements.noResultsText.textContent, /Undertow 04 Dec 2026/)
  assert.match(futureCutoff.elements.noResultsText.textContent, /Seiche 24 Sept? 2026/)
})

test('returning-reader client script contains no em dashes or en dashes', async () => {
  const scriptSource = await readFile(new URL('../assets/app.js', import.meta.url), 'utf8')
  assert.doesNotMatch(scriptSource, /[\u2013\u2014]/)
})
