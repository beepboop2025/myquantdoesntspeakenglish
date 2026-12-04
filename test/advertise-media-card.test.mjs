import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import {
  ADVERTISE_COMMERCIAL_EMAIL,
  buildAdvertiseMediaCard,
} from '../scripts/lib.mjs'

test('buildAdvertiseMediaCard exposes visible commercial email, both published placements, and firewall rules without inventing rates or audience counts', () => {
  const card = buildAdvertiseMediaCard()
  assert.equal(card.commercialEmail, 'mrinal@liquilens.in')
  assert.equal(card.commercialEmail, ADVERTISE_COMMERCIAL_EMAIL)
  assert.match(card.mailtoHref, /^mailto:mrinal@liquilens\.in\?subject=/)
  assert.equal(card.placements.length, 2)

  for (const text of [card.plainText, card.markdown]) {
    assert.match(text, /mrinal@liquilens\.in/)
    assert.match(text, /A \/ THE INTERMISSION/)
    assert.match(text, /Desktop 1200x180 \| mobile 680x240/)
    assert.match(text, /B \/ THE LAST WORD/)
    assert.match(text, /Desktop 600x300 \| mobile 680x300/)
    assert.match(text, /Evidence firewall/i)
    assert.match(text, /connect-src 'none'/)
    assert.doesNotMatch(text, /[–—]/, 'media card must contain zero em or en dashes')
    assert.doesNotMatch(text, /\$\d|\bCPM\b|\bUSD\b|\bmonthly readers\b|\bpageviews\b|\bguaranteed clicks\b/i)
  }

  assert.match(card.inquiryTemplate, /^To: mrinal@liquilens\.in/m)
  assert.match(card.inquiryTemplate, /^Subject: Sponsorship inquiry: myquantdoesntspeakenglish\.com/m)
  assert.match(card.inquiryTemplate, /Preferred placement/)
  assert.doesNotMatch(card.inquiryTemplate, /[–—]/)
})

test('assets/app.js supports zero-network media card copy, webmail inquiry draft, email copy, blocked-clipboard fallback, and print', async () => {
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

  // Scenario 1: Working clipboard API
  const copied = []
  let printCalls = 0
  const cardStatus = { textContent: '' }
  const heroStatus = { textContent: '' }
  const plainBtn = makeButton({ copyMediaCard: 'plain' })
  const mdBtn = makeButton({ copyMediaCard: 'markdown' })
  const inqBtn = makeButton({ copyMediaCard: 'inquiry' })
  const emailBtn = makeButton({ copyUrl: card.commercialEmail, copyLabel: 'commercial email' })
  emailBtn.parentElement = { querySelector: (sel) => (sel === '[data-copy-status]' ? heroStatus : null) }
  const printBtn = makeButton({})
  const inquiryDetails = { open: false }
  const mediaCardSection = {
    querySelectorAll: (sel) => (sel === '[data-copy-media-card]' ? [plainBtn, mdBtn, inqBtn] : []),
    querySelector: (sel) => (sel === '[data-print-media-card]' ? printBtn : null),
  }

  const sandbox = {
    document: {
      getElementById(id) {
        if (id === 'media-card') return mediaCardSection
        if (id === 'mediaCardData') return { textContent: JSON.stringify({ plainText: card.plainText, markdown: card.markdown, inquiryTemplate: card.inquiryTemplate }) }
        if (id === 'mediaCardPlain') return { textContent: card.plainText }
        if (id === 'mediaCardInquiry') return { textContent: card.inquiryTemplate }
        if (id === 'mediaCardInquiryDetails') return inquiryDetails
        if (id === 'mediaCardStatus') return cardStatus
        return null
      },
      querySelectorAll: (sel) => (sel === '[data-copy-url]' ? [emailBtn] : []),
    },
    window: {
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
  }

  vm.runInNewContext(script, sandbox)
  emailBtn.click()
  await Promise.resolve()
  assert.equal(copied[0], 'mrinal@liquilens.in')
  assert.match(heroStatus.textContent, /Copied commercial email: mrinal@liquilens\.in/)

  plainBtn.click()
  await Promise.resolve()
  assert.equal(copied[1], card.plainText)
  assert.match(cardStatus.textContent, /Copied media card locally/)

  mdBtn.click()
  await Promise.resolve()
  assert.equal(copied[2], card.markdown)

  inqBtn.click()
  await Promise.resolve()
  assert.equal(copied[3], card.inquiryTemplate)
  assert.match(cardStatus.textContent, /Copied webmail inquiry draft locally/)

  printBtn.click()
  assert.equal(printCalls, 1)

  // Scenario 2: Corporate browser with unavailable clipboard API -> opens inquiry details and falls back cleanly
  let selectedNode = null
  const fallbackStatus = { textContent: '' }
  const fallbackHeroStatus = { textContent: '' }
  const fbInqBtn = makeButton({ copyMediaCard: 'inquiry' })
  const fbEmailBtn = makeButton({ copyUrl: card.commercialEmail, copyLabel: 'commercial email' })
  fbEmailBtn.parentElement = { querySelector: (sel) => (sel === '[data-copy-status]' ? fallbackHeroStatus : null) }
  const fbDetails = { open: false }
  const fbInquiryNode = { textContent: card.inquiryTemplate }
  const fbSection = {
    querySelectorAll: (sel) => (sel === '[data-copy-media-card]' ? [fbInqBtn] : []),
    querySelector: () => null,
  }
  const rangeObj = { selectNodeContents(n) { selectedNode = n } }
  const selObj = { removeAllRanges() {}, addRange() {} }

  vm.runInNewContext(script, {
    document: {
      getElementById(id) {
        if (id === 'media-card') return fbSection
        if (id === 'mediaCardData') return { textContent: JSON.stringify({ plainText: card.plainText, markdown: card.markdown, inquiryTemplate: card.inquiryTemplate }) }
        if (id === 'mediaCardPlain') return { textContent: card.plainText }
        if (id === 'mediaCardInquiry') return fbInquiryNode
        if (id === 'mediaCardInquiryDetails') return fbDetails
        if (id === 'mediaCardStatus') return fallbackStatus
        return null
      },
      querySelectorAll: (sel) => (sel === '[data-copy-url]' ? [fbEmailBtn] : []),
      createRange: () => rangeObj,
    },
    window: {
      location: { href: 'https://myquantdoesntspeakenglish.com/advertise', search: '' },
      getSelection: () => selObj,
      addEventListener() {},
    },
    navigator: {},
    URL,
    URLSearchParams,
  })

  fbEmailBtn.click()
  assert.match(fallbackHeroStatus.textContent, /Copy manually \(commercial email\): mrinal@liquilens\.in/)

  fbInqBtn.click()
  assert.equal(fbDetails.open, true)
  assert.equal(selectedNode, fbInquiryNode)
  assert.match(fallbackStatus.textContent, /Clipboard unavailable; selected the webmail inquiry draft below/)
})
