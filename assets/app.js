(function () {
  'use strict'

  const STORAGE_KEY = 'mqdnse.lastCheck.v1'
  const VALID_PRODUCTS = new Set(['all', 'seiche', 'liquilens', 'liquilens-undertow', 'myquant'])
  const PRODUCT_ORDER = ['liquilens-undertow', 'liquilens', 'seiche', 'myquant']
  const PRODUCT_LABELS = {
    all: 'All desks',
    seiche: 'Seiche',
    liquilens: 'LiquiLens',
    'liquilens-undertow': 'Undertow',
    myquant: 'House desk',
  }
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

  function initCommitteeNote() {
    const noteSection = document.getElementById('committee-note')
    if (!noteSection) return
    let payload = null
    try {
      payload = JSON.parse(document.getElementById('committeeNoteData')?.textContent || 'null')
    } catch {
      payload = null
    }
    const plainNode = document.getElementById('committeeNotePlain')
    const statusNode = document.getElementById('committeeNoteStatus')
    const fallbackPlain = plainNode?.textContent || ''

    function setNoteStatus(message) {
      if (statusNode) statusNode.textContent = message
    }

    function selectNoteText() {
      if (!plainNode || typeof window.getSelection !== 'function' || typeof document.createRange !== 'function') return
      try {
        const range = document.createRange()
        range.selectNodeContents(plainNode)
        const selection = window.getSelection()
        if (selection) {
          selection.removeAllRanges()
          selection.addRange(range)
        }
      } catch {
        // Selection fallback is best-effort only.
      }
    }

    Array.from(noteSection.querySelectorAll('[data-copy-note]')).forEach(function (button) {
      button.addEventListener('click', function () {
        const format = button.dataset.copyNote === 'markdown' ? 'markdown' : 'plainText'
        const label = format === 'markdown' ? 'Markdown citation' : 'committee note'
        const text = (payload && typeof payload[format] === 'string' && payload[format]) || fallbackPlain
        if (!text) return
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText(text).then(function () {
            setNoteStatus('Copied ' + label + ' with figure, clocks, source link, and caveat.')
          }, function () {
            selectNoteText()
            setNoteStatus('Clipboard blocked; selected the ' + label + ' below for manual copy.')
          })
        } else {
          selectNoteText()
          setNoteStatus('Clipboard unavailable; selected the ' + label + ' below for manual copy.')
        }
      })
    })

    noteSection.querySelector('[data-print-note]')?.addEventListener('click', function () {
      if (typeof window.print === 'function') window.print()
    })
  }

  function selectElementText(node) {
    if (!node || typeof window.getSelection !== 'function' || typeof document.createRange !== 'function') return
    try {
      const range = document.createRange()
      range.selectNodeContents(node)
      const selection = window.getSelection()
      if (selection) {
        selection.removeAllRanges()
        selection.addRange(range)
      }
    } catch {
      // Selection fallback is best-effort only.
    }
  }

  function initMediaCard() {
    const cardSection = document.getElementById('media-card')
    if (!cardSection) return
    let payload = null
    try {
      payload = JSON.parse(document.getElementById('mediaCardData')?.textContent || 'null')
    } catch {
      payload = null
    }
    const plainNode = document.getElementById('mediaCardPlain')
    const plainDetails = document.getElementById('mediaCardPlainDetails')
    const inquiryNode = document.getElementById('mediaCardInquiry')
    const inquiryDetails = document.getElementById('mediaCardInquiryDetails')
    const statusNode = document.getElementById('mediaCardStatus')

    if (plainDetails && typeof window.innerWidth === 'number' && window.innerWidth > 860) {
      plainDetails.open = true
    }

    function setCardStatus(message) {
      if (statusNode) statusNode.textContent = message
    }

    Array.from(cardSection.querySelectorAll('[data-copy-media-card]')).forEach(function (button) {
      button.addEventListener('click', function () {
        const mode = button.dataset.copyMediaCard
        const key = mode === 'markdown' ? 'markdown' : mode === 'inquiry' ? 'inquiryTemplate' : 'plainText'
        const label = mode === 'markdown' ? 'Markdown media card' : mode === 'inquiry' ? 'inquiry draft' : 'media card'
        const fallbackNode = mode === 'inquiry' ? inquiryNode : plainNode
        const fallbackDetails = mode === 'inquiry' ? inquiryDetails : plainDetails
        const text = (payload && typeof payload[key] === 'string' && payload[key]) || fallbackNode?.textContent || ''
        if (!text) return
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText(text).then(function () {
            setCardStatus('Copied ' + label)
          }, function () {
            if (fallbackDetails) fallbackDetails.open = true
            selectElementText(fallbackNode)
            setCardStatus('Clipboard blocked; selected the ' + label + ' below for manual copy.')
          })
        } else {
          if (fallbackDetails) fallbackDetails.open = true
          selectElementText(fallbackNode)
          setCardStatus('Clipboard unavailable; selected the ' + label + ' below for manual copy.')
        }
      })
    })

    cardSection.querySelector('[data-print-media-card]')?.addEventListener('click', function () {
      if (typeof window.print === 'function') window.print()
    })
  }

  function initCopyUrlButtons() {
    Array.from(document.querySelectorAll('[data-copy-url]')).forEach(function (button) {
      button.addEventListener('click', function () {
        const url = button.dataset.copyUrl || ''
        const label = button.dataset.copyLabel || 'feed URL'
        const shortStatus = button.dataset.copyShort === 'true'
        const statusNode = button.parentElement?.querySelector?.('[data-copy-status]') || null
        if (!url) return
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText(url).then(function () {
            if (statusNode) statusNode.textContent = shortStatus ? 'Copied' : 'Copied ' + label + ': ' + url
          }, function () {
            if (statusNode) statusNode.textContent = 'Copy manually: ' + url
          })
        } else if (statusNode) {
          statusNode.textContent = 'Copy manually: ' + url
        }
      })
    })
  }

  initCommitteeNote()
  initMediaCard()
  initCopyUrlButtons()

  const wire = document.getElementById('wire')
  if (!wire) return
  const buttons = Array.from(document.querySelectorAll('[data-filter]'))
  const cards = Array.from(document.querySelectorAll('[data-story]'))
  const search = document.getElementById('storySearch')
  const visibleCount = document.getElementById('visibleCount')
  const noResults = document.getElementById('noResults')
  const noResultsText = document.getElementById('noResultsText')
  const resetFiltersBtn = document.getElementById('resetFiltersBtn')
  const routeControls = Array.from(document.querySelectorAll('[data-route-filter]'))
  const rangeButtons = Array.from(document.querySelectorAll('[data-window]'))
  const sinceDateInput = document.getElementById('sinceDate')
  const presetButtons = Array.from(document.querySelectorAll('[data-since-preset]'))
  const sinceCheckBtn = document.getElementById('sinceCheckBtn')
  const saveCheckBtn = document.getElementById('saveCheckBtn')
  const clearCheckBtn = document.getElementById('clearCheckBtn')
  const copyViewBtn = document.getElementById('copyViewBtn')
  const returnStatus = document.getElementById('returnStatus')

  const editionLatestIso = wire?.dataset.editionLatest || ''
  const editionLatestDate = wire?.dataset.editionDate || (editionLatestIso ? editionLatestIso.slice(0, 10) : '')

  let deskFreshness = []
  try {
    deskFreshness = JSON.parse(document.getElementById('deskFreshnessData')?.textContent || '[]')
  } catch {
    deskFreshness = []
  }
  const deskByProduct = Object.fromEntries(deskFreshness.map(function (desk) {
    return [desk.product, desk]
  }))

  let product = 'all'
  let sinceMode = 'all' // 'all' | 'date' | 'check'
  let sinceDate = ''
  let activePreset = 'all' // 'all' | '7d' | '30d' | 'check' | 'custom'
  let savedCheck = loadSavedCheck()
  let transientNotice = ''

  function isValidIsoDate(value) {
    if (!DATE_RE.test(String(value || ''))) return false
    const parsed = Date.parse(value + 'T00:00:00Z')
    return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value
  }

  function shiftUtcDays(isoDay, deltaDays) {
    if (!isValidIsoDate(isoDay)) return ''
    const d = new Date(isoDay + 'T00:00:00Z')
    d.setUTCDate(d.getUTCDate() + deltaDays)
    return d.toISOString().slice(0, 10)
  }

  function formatShortDate(value) {
    if (!value) return 'none'
    const normalized = DATE_RE.test(value) ? value + 'T00:00:00Z' : value
    const parsed = Date.parse(normalized)
    if (!Number.isFinite(parsed)) return String(value)
    try {
      return new Intl.DateTimeFormat('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(parsed))
    } catch {
      return new Date(parsed).toISOString().slice(0, 10)
    }
  }

  function loadSavedCheck() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY)
      if (!raw) return null
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed.checkedIso !== 'string' || !Number.isFinite(Date.parse(parsed.checkedIso))) {
        return null
      }
      const checkedDate = isValidIsoDate(parsed.checkedDate)
        ? parsed.checkedDate
        : new Date(parsed.checkedIso).toISOString().slice(0, 10)
      return {
        checkedIso: new Date(parsed.checkedIso).toISOString(),
        checkedDate: checkedDate,
        savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : parsed.checkedIso,
      }
    } catch {
      return null
    }
  }

  function persistSavedCheck(record) {
    try {
      if (!record) {
        window.localStorage.removeItem(STORAGE_KEY)
      } else {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(record))
      }
      return true
    } catch {
      return false
    }
  }

  function countNewSinceCheck(check) {
    if (!check) return { total: 0, byProduct: {} }
    const cutoff = Date.parse(check.checkedIso)
    const byProduct = Object.fromEntries(PRODUCT_ORDER.map(function (id) { return [id, 0] }))
    let total = 0
    cards.forEach(function (card) {
      const ts = Date.parse(card.dataset.publishedIso || '')
      if (Number.isFinite(ts) && ts > cutoff) {
        total += 1
        const p = card.dataset.product
        if (Object.prototype.hasOwnProperty.call(byProduct, p)) byProduct[p] += 1
      }
    })
    return { total: total, byProduct: byProduct }
  }

  function formatDeskCounts(counts) {
    return PRODUCT_ORDER.map(function (id) {
      return PRODUCT_LABELS[id] + ' ' + (counts[id] || 0)
    }).join(', ')
  }

  function formatLatestSummary() {
    return PRODUCT_ORDER.map(function (id) {
      const desk = deskByProduct[id]
      const latest = desk?.latestPublished ? formatShortDate(desk.latestPublished) : 'none'
      return PRODUCT_LABELS[id] + ' ' + latest
    }).join(', ')
  }

  function updatePresetButtons() {
    const newInfo = countNewSinceCheck(savedCheck)
    if (sinceCheckBtn) {
      sinceCheckBtn.hidden = !savedCheck
      if (savedCheck) {
        sinceCheckBtn.textContent = 'New since check (' + newInfo.total + ')'
      }
    }
    if (clearCheckBtn) clearCheckBtn.hidden = !savedCheck
    presetButtons.forEach(function (button) {
      const key = button.dataset.sincePreset
      const selected = key === activePreset
      button.classList.toggle('active', selected)
      button.setAttribute('aria-pressed', String(selected))
    })
  }

  function syncUrlState() {
    if (!window.history || typeof window.history.replaceState !== 'function') return
    try {
      const url = new URL(window.location.href)
      const params = url.searchParams
      if (product && product !== 'all') params.set('product', product)
      else params.delete('product')

      if (sinceMode === 'date' && isValidIsoDate(sinceDate)) {
        params.set('since', sinceDate)
        params.delete('mode')
      } else if (sinceMode === 'check' && savedCheck) {
        params.set('mode', 'new')
        params.delete('since')
      } else {
        params.delete('since')
        params.delete('mode')
      }

      const q = (search?.value || '').trim().slice(0, 160)
      if (q) params.set('q', q)
      else params.delete('q')

      const searchText = params.toString()
      const next = url.pathname + (searchText ? '?' + searchText : '') + url.hash
      window.history.replaceState(null, '', next)
    } catch {
      // Ignore URL update errors in restricted environments.
    }
  }

  function renderStatusMessages(visible, visibleByProduct, otherDeskDateCount, query) {
    const desk = product !== 'all' ? deskByProduct[product] : null
    const deskName = PRODUCT_LABELS[product] || product
    const deskLatest = desk?.latestPublished ? formatShortDate(desk.latestPublished) : 'none on file'
    const newInfo = countNewSinceCheck(savedCheck)
    const otherNote = product !== 'all'
      ? ' (' + otherDeskDateCount + ' across other desks in that window)'
      : ' (' + formatDeskCounts(visibleByProduct) + ')'

    if (returnStatus) {
      if (transientNotice) {
        returnStatus.textContent = transientNotice
      } else if (sinceMode === 'check' && savedCheck) {
        returnStatus.textContent = visible
          ? visible + ' new ' + (product !== 'all' ? deskName + ' ' : '') + 'reading' + (visible === 1 ? '' : 's')
            + ' published after your saved check on ' + formatShortDate(savedCheck.checkedIso) + otherNote + '.'
          : (product !== 'all'
            ? 'No new ' + deskName + ' readings after your saved check on '
              + formatShortDate(savedCheck.checkedIso) + otherNote + '. Latest ' + deskName + ' on file: ' + deskLatest + '.'
            : 'Caught up: no newer readings published after your saved check on '
              + formatShortDate(savedCheck.checkedIso) + '. Latest on file: ' + formatLatestSummary() + '.')
      } else if (sinceMode === 'date' && sinceDate) {
        returnStatus.textContent = visible + ' ' + (product !== 'all' ? deskName + ' ' : '')
          + 'reading' + (visible === 1 ? '' : 's')
          + ' published on or after ' + formatShortDate(sinceDate) + otherNote + '.'
      } else if (savedCheck) {
        returnStatus.textContent = newInfo.total > 0
          ? newInfo.total + ' new reading' + (newInfo.total === 1 ? '' : 's')
            + ' since your saved check on ' + formatShortDate(savedCheck.checkedIso)
            + ' (' + formatDeskCounts(newInfo.byProduct) + '). Select "New since check" to read only updates.'
          : 'Saved check on this device: caught up through ' + formatShortDate(savedCheck.checkedIso)
            + '. Showing ' + visible + ' of ' + cards.length + ' readings.'
      } else {
        returnStatus.textContent = editionLatestIso
          ? 'Latest reading on file: ' + formatShortDate(editionLatestIso)
            + '. Save a local check date to isolate new readings on your next visit.'
          : 'No published readings on file yet.'
      }
    }

    if (noResults) {
      noResults.hidden = visible !== 0
      if (visible === 0 && noResultsText) {
        const queryNote = query ? ' matching "' + query + '"' : ''
        if (sinceMode === 'check' && savedCheck) {
          noResultsText.textContent = product !== 'all'
            ? 'No new ' + deskName + ' readings' + queryNote + ' published after your saved check ('
              + formatShortDate(savedCheck.checkedIso) + '). Latest ' + deskName + ' reading on file is ' + deskLatest + '.'
            : 'Caught up: no readings' + queryNote + ' published after your saved check ('
              + formatShortDate(savedCheck.checkedIso) + '). Latest on file: ' + formatLatestSummary() + '.'
        } else if (sinceMode === 'date' && sinceDate) {
          noResultsText.textContent = product !== 'all'
            ? 'No ' + deskName + ' readings' + queryNote + ' published on or after ' + formatShortDate(sinceDate)
              + '. Latest ' + deskName + ' reading on file is ' + deskLatest + '.'
            : 'No readings' + queryNote + ' published on or after ' + formatShortDate(sinceDate)
              + '. Latest on file: ' + formatLatestSummary() + '.'
        } else if (query) {
          noResultsText.textContent = 'No readings match "' + query + '"'
            + (product !== 'all' ? ' in ' + deskName : '') + '. Reset the filter to see all ' + cards.length + ' readings.'
        } else {
          noResultsText.textContent = 'No ' + deskName + ' readings are on file in this archive.'
        }
      }
    }
  }

  function applyFilters(skipUrlSync) {
    const query = (search?.value || '').trim().toLowerCase()
    const savedCutoff = savedCheck ? Date.parse(savedCheck.checkedIso) : NaN
    const visibleByProduct = Object.fromEntries(PRODUCT_ORDER.map(function (id) { return [id, 0] }))
    let visible = 0
    let otherDeskDateCount = 0

    cards.forEach(function (card) {
      const productMatches = product === 'all' || card.dataset.product === product
      const queryMatches = !query || (card.dataset.search || '').includes(query)
      let dateMatches = true
      if (sinceMode === 'date' && isValidIsoDate(sinceDate)) {
        dateMatches = (card.dataset.published || '') >= sinceDate
      } else if (sinceMode === 'check' && Number.isFinite(savedCutoff)) {
        const ts = Date.parse(card.dataset.publishedIso || '')
        dateMatches = Number.isFinite(ts) && ts > savedCutoff
      }
      if (!productMatches && queryMatches && dateMatches) {
        otherDeskDateCount += 1
      }
      card.hidden = !(productMatches && queryMatches && dateMatches)
      if (!card.hidden) {
        visible += 1
        const p = card.dataset.product
        if (Object.prototype.hasOwnProperty.call(visibleByProduct, p)) visibleByProduct[p] += 1
      }
    })

    if (visibleCount) visibleCount.textContent = String(visible)
    updatePresetButtons()
    renderStatusMessages(visible, visibleByProduct, otherDeskDateCount, query)
    if (!skipUrlSync) syncUrlState()
  }

  function selectProduct(nextProduct, moveToWire, skipUrlSync) {
    product = VALID_PRODUCTS.has(nextProduct) ? nextProduct : 'all'
    transientNotice = ''
    buttons.forEach(function (candidate) {
      const selected = candidate.dataset.filter === product
      candidate.classList.toggle('active', selected)
      candidate.setAttribute('aria-pressed', String(selected))
    })
    routeControls.forEach(function (control) {
      const selected = control.dataset.routeFilter === product
      control.classList.toggle('active', selected)
      control.setAttribute('aria-pressed', String(selected))
    })
    applyFilters(skipUrlSync)
    if (moveToWire) {
      wire?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'start',
      })
    }
  }

  function applySincePreset(preset) {
    transientNotice = ''
    if (preset === 'all') {
      sinceMode = 'all'
      sinceDate = ''
      activePreset = 'all'
      if (sinceDateInput) sinceDateInput.value = ''
    } else if (preset === '7d' && editionLatestDate) {
      sinceMode = 'date'
      sinceDate = shiftUtcDays(editionLatestDate, -6)
      activePreset = '7d'
      if (sinceDateInput) sinceDateInput.value = sinceDate
    } else if (preset === '30d' && editionLatestDate) {
      sinceMode = 'date'
      sinceDate = shiftUtcDays(editionLatestDate, -29)
      activePreset = '30d'
      if (sinceDateInput) sinceDateInput.value = sinceDate
    } else if (preset === 'check' && savedCheck) {
      sinceMode = 'check'
      sinceDate = ''
      activePreset = 'check'
      if (sinceDateInput) sinceDateInput.value = ''
    }
    applyFilters(false)
  }

  buttons.forEach(function (button) {
    button.addEventListener('click', function () {
      const fromDeskCard = button.classList.contains('desk-card__filter')
      selectProduct(button.dataset.filter, fromDeskCard, false)
    })
  })
  routeControls.forEach(function (control) {
    control.addEventListener('click', function () {
      selectProduct(control.dataset.routeFilter, true, false)
    })
    control.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      selectProduct(control.dataset.routeFilter, true, false)
    })
  })
  search?.addEventListener('input', function () {
    transientNotice = ''
    applyFilters(false)
  })

  presetButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      applySincePreset(button.dataset.sincePreset || 'all')
    })
  })

  sinceDateInput?.addEventListener('change', function () {
    transientNotice = ''
    const value = (sinceDateInput.value || '').trim()
    if (isValidIsoDate(value)) {
      sinceMode = 'date'
      sinceDate = value
      activePreset = 'custom'
    } else {
      sinceMode = 'all'
      sinceDate = ''
      activePreset = 'all'
    }
    applyFilters(false)
  })

  saveCheckBtn?.addEventListener('click', function () {
    if (!editionLatestIso) {
      transientNotice = 'No published reading is available to bookmark yet.'
      applyFilters(true)
      return
    }
    const nextCheck = {
      checkedIso: editionLatestIso,
      checkedDate: editionLatestDate,
      savedAt: new Date().toISOString(),
    }
    if (!persistSavedCheck(nextCheck)) {
      transientNotice = 'Local browser storage is unavailable on this device. Use the "On or after" date input or URL ?since=YYYY-MM-DD.'
      applyFilters(true)
      return
    }
    savedCheck = nextCheck
    sinceMode = 'check'
    sinceDate = ''
    activePreset = 'check'
    if (sinceDateInput) sinceDateInput.value = ''
    transientNotice = 'Saved locally on this device: caught up through ' + formatShortDate(nextCheck.checkedIso) + ' (browser storage only).'
    applyFilters(false)
  })

  clearCheckBtn?.addEventListener('click', function () {
    persistSavedCheck(null)
    savedCheck = null
    if (sinceMode === 'check') {
      sinceMode = 'all'
      activePreset = 'all'
    }
    transientNotice = 'Cleared saved local check date from this browser.'
    applyFilters(false)
  })

  copyViewBtn?.addEventListener('click', function () {
    syncUrlState()
    const targetUrl = new URL(window.location.href)
    if (!targetUrl.hash) targetUrl.hash = '#wire'
    const href = targetUrl.toString()
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(href).then(function () {
        transientNotice = 'Copied shareable view link: ' + href
        applyFilters(true)
      }, function () {
        transientNotice = 'Shareable view link: ' + href
        applyFilters(true)
      })
    } else {
      transientNotice = 'Shareable view link: ' + href
      applyFilters(true)
    }
  })

  resetFiltersBtn?.addEventListener('click', function () {
    transientNotice = ''
    sinceMode = 'all'
    sinceDate = ''
    activePreset = 'all'
    if (sinceDateInput) sinceDateInput.value = ''
    if (search) search.value = ''
    selectProduct('all', false, false)
  })

  function hydrateFromUrl() {
    let params
    try {
      params = new URLSearchParams(window.location.search)
    } catch {
      selectProduct('all', false, true)
      return
    }
    const urlProduct = params.get('product') || 'all'
    const urlSince = params.get('since') || ''
    const urlMode = params.get('mode') || ''
    const urlQuery = (params.get('q') || '').trim().slice(0, 160)

    if (search && urlQuery) search.value = urlQuery
    if (urlMode === 'new' && savedCheck) {
      sinceMode = 'check'
      activePreset = 'check'
    } else if (isValidIsoDate(urlSince)) {
      sinceMode = 'date'
      sinceDate = urlSince
      if (sinceDateInput) sinceDateInput.value = urlSince
      if (editionLatestDate && urlSince === shiftUtcDays(editionLatestDate, -6)) activePreset = '7d'
      else if (editionLatestDate && urlSince === shiftUtcDays(editionLatestDate, -29)) activePreset = '30d'
      else activePreset = 'custom'
    }
    selectProduct(urlProduct, false, true)
  }

  const cadenceProductOrder = ['seiche', 'liquilens', 'liquilens-undertow', 'myquant']
  const cadenceProductLabels = {
    seiche: 'Seiche',
    liquilens: 'LiquiLens',
    'liquilens-undertow': 'Undertow',
    myquant: 'House',
  }
  const svg = document.getElementById('cadenceChart')
  const pulseDataNode = document.getElementById('signalPulseData')
  let pulseData = null
  try { pulseData = JSON.parse(pulseDataNode?.textContent || 'null') } catch { pulseData = null }

  function renderCadence(windowSize) {
    if (!svg || !pulseData?.days?.length) return
    const days = pulseData.days.slice(-windowSize)
    const width = 760
    const left = 46
    const right = 18
    const top = 22
    const baseline = 198
    const chartHeight = baseline - top
    const step = (width - left - right) / Math.max(1, days.length)
    const barWidth = Math.max(5, step - Math.min(10, step * 0.28))
    const max = Math.max(1, ...days.map(function (day) {
      return Object.values(day.counts).reduce(function (sum, count) { return sum + count }, 0)
    }))
    const labelEvery = Math.max(1, Math.ceil(days.length / 7))
    const grid = [0, .5, 1].map(function (ratio) {
      const y = baseline - ratio * chartHeight
      return '<g class="cadence-grid"><line x1="' + left + '" x2="' + (width - right) + '" y1="' + y + '" y2="' + y + '"/><text x="' + (left - 10) + '" y="' + (y + 4) + '" text-anchor="end">' + Math.round(max * ratio) + '</text></g>'
    }).join('')
    const bars = days.map(function (day, index) {
      const x = left + index * step + (step - barWidth) / 2
      let y = baseline
      const total = Object.values(day.counts).reduce(function (sum, count) { return sum + count }, 0)
      const segments = cadenceProductOrder.map(function (productId) {
        const count = day.counts[productId] || 0
        if (!count) return ''
        const segmentHeight = Math.max(4, count / max * chartHeight)
        y -= segmentHeight
        return '<rect class="pulse-' + productId + '" x="' + x.toFixed(2) + '" y="' + y.toFixed(2) + '" width="' + barWidth.toFixed(2) + '" height="' + segmentHeight.toFixed(2) + '" rx="2" />'
      }).join('')
      const label = index % labelEvery === 0 || index === days.length - 1
        ? '<text x="' + (x + barWidth / 2).toFixed(2) + '" y="226" text-anchor="middle">' + day.date.slice(5) + '</text>'
        : ''
      const detail = cadenceProductOrder.map(function (productId) { return cadenceProductLabels[productId] + ' ' + (day.counts[productId] || 0) }).join(', ')
      return '<g class="cadence-day" data-date="' + day.date + '" tabindex="0"><title>' + day.date + ': ' + total + ' records; ' + detail + '</title>' + segments + label + '</g>'
    }).join('')
    svg.innerHTML = '<desc>Interactive dispatch cadence chart. Use the range controls to show seven, fourteen, or twenty-eight days.</desc>' + grid + bars
    svg.setAttribute('aria-label', 'Published records per day over the latest ' + days.length + ' days, stacked by product')
  }

  rangeButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      const windowSize = Number.parseInt(button.dataset.window || '14', 10)
      rangeButtons.forEach(function (candidate) {
        const selected = candidate === button
        candidate.classList.toggle('active', selected)
        candidate.setAttribute('aria-pressed', String(selected))
      })
      renderCadence(windowSize)
    })
  })

  window.addEventListener?.('storage', function (event) {
    if (event.key && event.key !== STORAGE_KEY) return
    savedCheck = loadSavedCheck()
    if (!savedCheck && sinceMode === 'check') {
      sinceMode = 'all'
      activePreset = 'all'
    }
    applyFilters(true)
  })

  hydrateFromUrl()
}())
