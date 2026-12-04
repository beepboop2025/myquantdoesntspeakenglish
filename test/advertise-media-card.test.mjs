import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import {
  ADVERTISE_COMMERCIAL_EMAIL,
  buildAdvertiseMediaCard,
} from '../scripts/lib.mjs'

test('buildAdvertiseMediaCard uses buyer-facing copy, single shared placement rule, and zero invented claims', () => {
  const card = buildAdvertiseMediaCard()
  assert.equal(card.commercialEmail, 'mrinal@liquilens.in')
  assert.equal(card.commercialEmail, ADVERTISE_COMMERCIAL_EMAIL)
  assert.match(card.mailtoHref, /^mailto:mrinal@liquilens\.in\?subject=/)
  assert.equal(card.placements.length, 2)
  assert.equal(card.pricingLine, 'Email us for current availability and pricing.')

  for (const text of [card.plainText, card.markdown]) {
    assert.match(text, /mrinal@liquilens\.in/)
    assert.match(text, /A \/ THE INTERMISSION/)
    assert.match(text, /Desktop 1200x180 \| mobile 680x240/)
    assert.match(text, /B \/ THE LAST WORD/)
    assert.match(text, /Desktop 600x300 \| mobile 680x300/)
    assert.match(text, /Email us for current availability and pricing\./)
    assert.match(text, /Evidence firewall/i)
    assert.match(text, /connect-src 'none'/)
    assert.equal(text.split(card.sharedPlacementRule).length - 1, 1, 'shared placement rule must appear once')
    assert.doesNotMatch(text, /[–—]/, 'media card must contain zero em or en dashes')
    assert.doesNotMatch(text, /invented here|\$\d|\bCPM\b|\bUSD\b|\bmonthly readers\b|\bpageviews\b|\bguaranteed clicks\b/i)
  }

  assert.match(card.inquiryTemplate, /^To: mrinal@liquilens\.in/m)
  assert.match(card.inquiryTemplate, /^Subject: Sponsorship inquiry: myquantdoesntspeakenglish\.com/m)
  assert.match(card.inquiryTemplate, /Preferred placement/)
  assert.doesNotMatch(card.inquiryTemplate, /[–—]/)
})

test('assets/app.js keeps short Copied status, opens disclosure on wide desktop only, and handles blocked clipboard fallback', async () => {
  const script = readFileSync(new URL('../assets/app.js', import.meta.url), 'utf8')
  const card = buildAdvertiseMediaCard()

  function makeButton(dataset) {
    const handlers = {}
    return {
      dataset,
      parentElement: null,
      addEventListener(event, fn) { handlers[event] = fn },
      click() { handlers.click?.() },
    }
  }

  // Scenario 1: Desktop (>860px) with working clipboard
  const copied = []
  let printCalls = 0
  const cardStatus = { textContent: '' }
  const heroStatus = { textContent: '' }
  const plainBtn = makeButton({ copyMediaCard: 'plain' })
  const mdBtn = makeButton({ copyMediaCard: 'markdown' })
  const inqBtn = makeButton({ copyMediaCard: 'inquiry' })
  const emailBtn = makeButton({ copyUrl: card.commercialEmail, copyLabel: 'commercial email', copyShort: 'true' })
  emailBtn.parentElement = { querySelector: (sel) => (sel === '[data-copy-status]' ? heroStatus : null) }
  const printBtn = makeButton({})
  const plainDetails = { open: false }
  const inquiryDetails = { open: false }
  const mediaCardSection = {
    querySelectorAll: (sel) => (sel === '[data-copy-media-card]' ? [plainBtn, mdBtn, inqBtn] : []),
    querySelector: (sel) => (sel === '[data-print-media-card]' ? printBtn : null),
  }

  vm.runInNewContext(script, {
    document: {
      getElementById(id) {
        if (id === 'media-card') return mediaCardSection
        if (id === 'mediaCardData') return { textContent: JSON.stringify({ plainText: card.plainText, markdown: card.markdown, inquiryTemplate: card.inquiryTemplate }) }
        if (id === 'mediaCardPlain') return { textContent: card.plainText }
        if (id === 'mediaCardPlainDetails') return plainDetails
        if (id === 'mediaCardInquiry') return { textContent: card.inquiryTemplate }
        if (id === 'mediaCardInquiryDetails') return inquiryDetails
        if (id === 'mediaCardStatus') return cardStatus
        return null
      },
      querySelectorAll: (sel) => (sel === '[data-copy-url]' ? [emailBtn] : []),
    },
    window: {
      innerWidth: 1280,
      location: { href: 'https://myquantdoesntspeakenglish.com/advertise', search: '' },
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
  })

  assert.equal(plainDetails.open, true, 'desktop viewport opens raw card preview')
  emailBtn.click()
  await Promise.resolve()
  assert.equal(copied[0], 'mrinal@liquilens.in')
  assert.equal(heroStatus.textContent, 'Copied', 'short Copied status must not repeat the email address')

  plainBtn.click()
  await Promise.resolve()
  assert.equal(copied[1], card.plainText)
  assert.equal(cardStatus.textContent, 'Copied media card')

  mdBtn.click()
  await Promise.resolve()
  assert.equal(copied[2], card.markdown)
  assert.equal(cardStatus.textContent, 'Copied Markdown media card')

  inqBtn.click()
  await Promise.resolve()
  assert.equal(copied[3], card.inquiryTemplate)
  assert.equal(cardStatus.textContent, 'Copied inquiry draft')

  printBtn.click()
  assert.equal(printCalls, 1)

  // Scenario 2: Mobile (390px) with blocked clipboard -> raw card stays collapsed initially, expands on fallback copy
  let selectedNode = null
  const fbStatus = { textContent: '' }
  const fbHeroStatus = { textContent: '' }
  const fbPlainBtn = makeButton({ copyMediaCard: 'plain' })
  const fbInqBtn = makeButton({ copyMediaCard: 'inquiry' })
  const fbEmailBtn = makeButton({ copyUrl: card.commercialEmail, copyLabel: 'commercial email', copyShort: 'true' })
  fbEmailBtn.parentElement = { querySelector: (sel) => (sel === '[data-copy-status]' ? fbHeroStatus : null) }
  const fbPlainDetails = { open: false }
  const fbInqDetails = { open: false }
  const fbPlainNode = { textContent: card.plainText }
  const fbInqNode = { textContent: card.inquiryTemplate }
  const fbSection = {
    querySelectorAll: (sel) => (sel === '[data-copy-media-card]' ? [fbPlainBtn, fbInqBtn] : []),
    querySelector: () => null,
  }
  const rangeObj = { selectNodeContents(n) { selectedNode = n } }
  const selObj = { removeAllRanges() {}, addRange() {} }

  vm.runInNewContext(script, {
    document: {
      getElementById(id) {
        if (id === 'media-card') return fbSection
        if (id === 'mediaCardData') return { textContent: JSON.stringify({ plainText: card.plainText, markdown: card.markdown, inquiryTemplate: card.inquiryTemplate }) }
        if (id === 'mediaCardPlain') return fbPlainNode
        if (id === 'mediaCardPlainDetails') return fbPlainDetails
        if (id === 'mediaCardInquiry') return fbInqNode
        if (id === 'mediaCardInquiryDetails') return fbInqDetails
        if (id === 'mediaCardStatus') return fbStatus
        return null
      },
      querySelectorAll: (sel) => (sel === '[data-copy-url]' ? [fbEmailBtn] : []),
      createRange: () => rangeObj,
    },
    window: {
      innerWidth: 390,
      location: { href: 'https://myquantdoesntspeakenglish.com/advertise', search: '' },
      getSelection: () => selObj,
      addEventListener() {},
    },
    navigator: {},
    URL,
    URLSearchParams,
  })

  assert.equal(fbPlainDetails.open, false, 'mobile viewport keeps long raw card collapsed by default')
  fbEmailBtn.click()
  assert.equal(fbHeroStatus.textContent, 'Copy manually: mrinal@liquilens.in')

  fbPlainBtn.click()
  assert.equal(fbPlainDetails.open, true)
  assert.equal(selectedNode, fbPlainNode)

  fbInqBtn.click()
  assert.equal(fbInqDetails.open, true)
  assert.equal(selectedNode, fbInqNode)
  assert.match(fbStatus.textContent, /Clipboard unavailable; selected the inquiry draft below/)
})
