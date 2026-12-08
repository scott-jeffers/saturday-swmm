/* SWMM 5 manual: search, mobile menu, figure zoom and the section list that follows your scroll.
 * The pages are complete without it. */
(function () {
  'use strict'
  var $ = function (s, r) { return (r || document).querySelector(s) }
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] }) }
  var reEsc = function (s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }
  var tokenize = function (q) {
    return (q || '').toLowerCase().split(/\s+/).map(function (t) { return t.replace(/^["']|["']$/g, '') }).filter(function (t) { return t.length > 1 })
  }

  // ------------------------------------------------------------ search
  var input = $('#q'), box = $('#hits')
  var index = null, loading = null, active = -1, timer
  function load() {
    if (!loading) {
      loading = fetch('/manual/search-index.json').then(function (r) { return r.json() }).then(function (data) {
        index = data.sections.map(function (s) {
          var d = data.docs[s[0]]
          return { manual: d[0], chapter: d[1], url: d[2] + (s[1] ? '#' + s[1] : ''), id: s[1], title: s[2], text: s[3], lt: s[2].toLowerCase(), lx: s[3].toLowerCase(), lc: d[1].toLowerCase() }
        })
      }).catch(function () { loading = null; status('Search could not load. Check your connection and try again.') })
    }
    return loading
  }
  var FRONT = /^(table of contents|list of|acronyms|title|disclaimer|acknowledg|abstract|references|glossary)/i
  function search(q) {
    var terms = tokenize(q), phrase = terms.join(' '), hits = []
    if (!terms.length) return []
    index.forEach(function (s) {
      var score = 0
      for (var k = 0; k < terms.length; k++) {
        var t = terms[k], inTitle = s.lt.indexOf(t) >= 0, n = 0, i = -1
        while ((i = s.lx.indexOf(t, i + 1)) !== -1 && n < 25) n++
        if (!inTitle && !n) return
        score += (inTitle ? 30 : 0) + n
      }
      if (s.lt.indexOf(phrase) >= 0) score += s.id ? 40 : 70
      else if (s.lx.indexOf(phrase) >= 0) score += 10
      if (s.lc.indexOf(phrase) >= 0) score += s.lt.indexOf(phrase) >= 0 ? 40 : 10
      if (FRONT.test(s.chapter)) score *= 0.3
      hits.push({ s: s, score: score })
    })
    hits.sort(function (a, b) { return b.score - a.score })
    return hits.slice(0, 30).map(function (h) { return h.s })
  }
  function mark(text, terms) {
    var re = new RegExp('(' + terms.map(reEsc).join('|') + ')', 'gi')
    return text.split(re).map(function (p, i) { return i % 2 ? '<mark>' + esc(p) + '</mark>' : esc(p) }).join('')
  }
  function snippet(s, terms) {
    var at = -1
    for (var k = 0; k < terms.length && at < 0; k++) at = s.lx.indexOf(terms[k])
    if (at < 0) return mark(s.text.slice(0, 150), terms)
    var start = Math.max(0, at - 60)
    return mark((start ? '… ' : '') + s.text.slice(start, at + 110) + (at + 110 < s.text.length ? ' …' : ''), terms)
  }
  function open() { box.hidden = false; input.setAttribute('aria-expanded', 'true') }
  function close() { box.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1 }
  function status(msg) { box.innerHTML = '<div class="hits-status">' + esc(msg) + '</div>'; open() }
  function show() {
    var q = input.value.trim()
    if (q.length < 2) { close(); return }
    if (!index) { status('Loading the search…'); load().then(function () { if (index) show() }); return }
    var terms = tokenize(q), res = search(q)
    active = -1
    if (!res.length) { status('Nothing matches “' + q + '”.'); return }
    var qs = '?q=' + encodeURIComponent(q)
    box.innerHTML = res.map(function (s, i) {
      var hash = s.url.indexOf('#'), href = hash < 0 ? s.url + qs : s.url.slice(0, hash) + qs + s.url.slice(hash)
      return '<a class="hit" role="option" id="hit-' + i + '" aria-selected="false" href="' + esc(href) + '">' +
        '<div class="hit-path">' + esc(s.manual) + ' · ' + esc(s.chapter) + '</div>' +
        (s.id ? '<div class="hit-title">' + mark(s.title, terms) + '</div>' : '') +
        '<div class="hit-text">' + snippet(s, terms) + '</div></a>'
    }).join('')
    open()
  }
  function move(step) {
    var items = $$('.hit', box)
    if (!items.length) return
    active = (active + step + items.length) % items.length
    items.forEach(function (el, j) { el.setAttribute('aria-selected', String(j === active)) })
    items[active].scrollIntoView({ block: 'nearest' })
    input.setAttribute('aria-activedescendant', items[active].id)
  }
  if (input) {
    input.addEventListener('focus', function () { load(); if (input.value.trim().length >= 2) show() })
    input.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(show, 120) })
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); move(1) }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
      else if (e.key === 'Enter') {
        var items = $$('.hit', box), pick = items[active >= 0 ? active : 0]
        if (pick) { e.preventDefault(); location.href = pick.href }
      } else if (e.key === 'Escape') {
        if (!box.hidden) close(); else { input.value = ''; input.blur() }
      }
    })
    document.addEventListener('click', function (e) { if (!e.target.closest('#search')) close() })
  }

  // Arriving from a search result: highlight the words, then go to the first one in the section.
  var q = new URLSearchParams(location.search).get('q')
  var doc = $('.doc')
  if (q && doc) {
    var terms = tokenize(q)
    if (terms.length) {
      var re = new RegExp('(' + terms.map(reEsc).join('|') + ')', 'gi')
      var walker = document.createTreeWalker(doc, NodeFilter.SHOW_TEXT, {
        acceptNode: function (n) { return n.parentElement.closest('mjx-container, script, style, .anchor') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT }
      })
      var nodes = []
      while (walker.nextNode()) nodes.push(walker.currentNode)
      nodes.forEach(function (node) {
        var parts = node.nodeValue.split(re)
        if (parts.length < 2) return
        var frag = document.createDocumentFragment()
        parts.forEach(function (p, i) {
          if (!p) return
          if (i % 2) { var m = document.createElement('mark'); m.className = 'hit-mark'; m.textContent = p; frag.appendChild(m) }
          else frag.appendChild(document.createTextNode(p))
        })
        node.parentNode.replaceChild(frag, node)
      })
      var marks = $$('mark.hit-mark', doc)
      var sec = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)))
      var target = sec ? (marks.filter(function (m) { return sec === m || sec.compareDocumentPosition(m) & Node.DOCUMENT_POSITION_FOLLOWING })[0] || sec) : marks[0]
      if (target) requestAnimationFrame(function () {
        window.scrollTo(0, Math.max(0, target.getBoundingClientRect().top + window.scrollY - window.innerHeight / 3))
      })
    }
  }

  // ------------------------------------------------------------ keys
  document.addEventListener('keydown', function (e) {
    var el = document.activeElement
    var typing = el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)
    if (input && ((e.key === '/' && !typing) || (e.key && e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey)))) {
      e.preventDefault(); input.focus(); input.select()
    } else if (e.key === 'Escape' && document.body.classList.contains('nav-open')) {
      closeNav(); $('#menuBtn').focus()
    }
  })

  // ------------------------------------------------------------ mobile menu
  var menuBtn = $('#menuBtn'), scrim = $('#scrim'), side = $('#side')
  function openNav() {
    document.body.classList.add('nav-open'); scrim.hidden = false
    menuBtn.setAttribute('aria-expanded', 'true'); menuBtn.setAttribute('aria-label', 'Close the list of chapters')
    var cur = $('a[aria-current="page"]', side)
    if (cur) cur.scrollIntoView({ block: 'center' })
  }
  function closeNav() {
    document.body.classList.remove('nav-open'); scrim.hidden = true
    menuBtn.setAttribute('aria-expanded', 'false'); menuBtn.setAttribute('aria-label', 'Open the list of chapters')
  }
  menuBtn.addEventListener('click', function () { document.body.classList.contains('nav-open') ? closeNav() : openNav() })
  scrim.addEventListener('click', closeNav)
  side.addEventListener('click', function (e) { if (e.target.closest('a')) closeNav() })

  // ------------------------------------------------------------ figure zoom
  var zoom = $('#zoom')
  if (doc && zoom && zoom.showModal) {
    doc.addEventListener('click', function (e) {
      var img = e.target.closest('img')
      if (!img || img.closest('a')) return
      var fig = img.closest('figure'), cap = fig && $('figcaption', fig)
      var big = $('img', zoom)
      big.src = img.currentSrc || img.src
      big.alt = img.alt
      big.style.width = Math.min(window.innerWidth * 0.92, (img.naturalWidth || 400) * 2) + 'px'
      $('.zoom-cap', zoom).textContent = cap ? cap.textContent : img.alt
      zoom.showModal()
    })
    zoom.addEventListener('click', function (e) { if (e.target === zoom || e.target.closest('.zoom-close') || e.target.tagName === 'IMG') zoom.close() })
  }

  // ------------------------------------------------------------ section list follows the scroll
  var links = $$('.sections a', side)
  if (links.length) {
    var heads = links.map(function (a) { return document.getElementById(decodeURIComponent(a.getAttribute('href').slice(1))) })
    var ticking = false
    var update = function () {
      ticking = false
      var line = 120, cur = -1
      for (var i = 0; i < heads.length; i++) {
        if (heads[i] && heads[i].getBoundingClientRect().top <= line) cur = i
        else if (heads[i]) break
      }
      links.forEach(function (a, i) { a.classList.toggle('active', i === cur) })
      if (cur >= 0 && !document.body.classList.contains('nav-open')) {
        var r = links[cur].getBoundingClientRect(), sr = side.getBoundingClientRect()
        if (r.top < sr.top + 40 || r.bottom > sr.bottom - 40) side.scrollTop += r.top - sr.top - sr.height / 2
      }
    }
    window.addEventListener('scroll', function () { if (!ticking) { ticking = true; requestAnimationFrame(update) } }, { passive: true })
    update()
  }
  // Keep the current chapter in view in the sidebar on load
  var here = $('a[aria-current="page"]', side)
  if (here && side.scrollHeight > side.clientHeight) {
    var r = here.getBoundingClientRect(), sr = side.getBoundingClientRect()
    if (r.bottom > sr.bottom - 40) side.scrollTop += r.top - sr.top - 80
  }
})()
