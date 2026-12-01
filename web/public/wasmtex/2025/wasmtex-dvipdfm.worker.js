// Synchronous Worker lookups cannot reliably report intermediate byte progress.
// Keep a bounded timeout there; the host reserves one shared retry allowance.
;(function () {
  var remaining = 0
  var budgeted = false
  var sequence = 0
  var post = self.postMessage.bind(self)

  self.addEventListener('message', function (event) {
    var value = event.data && event.data.assetRetryBudget
    if (Number.isInteger(value) && value >= 0 && value <= 8) {
      remaining = value
      budgeted = true
    }
  })

  self.postMessage = function (message, transfer) {
    if (budgeted && message && typeof message === 'object' && 'result' in message) {
      message.assetRetriesRemaining = remaining
      remaining = 0
      budgeted = false
    }
    if (transfer === undefined) post(message)
    else post(message, transfer)
  }

  self.wasmtexDownloadAsset = function (url, asset) {
    if (typeof asset === 'number') asset = asset === 10 ? 'format' :
      [3, 4, 32, 33, 36, 47].indexOf(asset) !== -1 ? 'font' :
      [6, 7, 26].indexOf(asset) !== -1 ? 'package' : 'data'
    var id = ++sequence
    var retries = 0
    var bytes = 0
    function emit(phase, failure, status) {
      var event = {
        cmd: 'assetdownload', requestId: id, asset: asset, phase: phase,
        receivedBytes: bytes, lastByteAgeMs: bytes ? 0 : null, retryCount: retries,
      }
      if (failure) event.failure = failure
      if (status) event.status = status
      post(event)
    }
    while (true) {
      bytes = 0
      emit('start')
      var xhr = new XMLHttpRequest()
      var failure = null
      var status = 0
      try {
        xhr.open('GET', url, false)
        xhr.responseType = 'arraybuffer'
        xhr.timeout = 150000
        xhr.send()
        status = xhr.status
        bytes = xhr.response ? xhr.response.byteLength || 0 : 0
        if (status === 200) {
          var type = xhr.getResponseHeader('content-type') || ''
          if (/text\/html/i.test(type)) failure = 'invalid'
          else {
            emit('end')
            return xhr
          }
        } else if (status === 404) {
          emit('end', 'http', status)
          return xhr
        } else failure = status ? 'http' : 'network'
      } catch (error) {
        failure = error && error.name === 'TimeoutError' ? 'stalled' : 'network'
      }
      var retryable = failure === 'network' || failure === 'stalled' ||
        (failure === 'http' && (status === 408 || status === 429 || status >= 500))
      if (retryable && retries < 3 && remaining > 0) {
        remaining--
        retries++
        emit('retry', failure, status)
        continue
      }
      emit('end', failure, status)
      var error = new Error('TeX asset download failed: ' + failure + (status ? ' (' + status + ')' : ''))
      error.name = 'AssetDownloadError'
      error.failure = failure
      if (status) error.status = status
      throw error
    }
  }
})()
/* Immutable format/font aliases share MEMFS storage until a writer changes one.
 * Bundled before the engine controllers; never borrow a live WASM heap view. */
self.wasmtexSharedFiles = (() => {
  const borrowed = new WeakMap()
  const wrapped = new WeakSet()
  const isolate = (node) => {
    const backing = borrowed.get(node)
    if (backing && node.contents?.buffer === backing) node.contents = node.contents.slice()
    borrowed.delete(node)
  }
  return {
    write(path, bytes) {
      if (!(bytes instanceof Uint8Array) || bytes.buffer === HEAPU8.buffer) {
        FS.writeFile(path, bytes)
        return
      }
      FS.writeFile(path, bytes, { canOwn: true })
      const node = FS.lookupPath(path).node
      borrowed.set(node, bytes.buffer)
      if (wrapped.has(node.stream_ops)) return
      const original = node.stream_ops
      const shared = {
        ...original,
        write(stream, buffer, offset, length, position, canOwn) {
          // Open streams can outlive a format replacement. Resolve ownership
          // from the node's current buffer rather than the opening generation.
          if (length > 0) {
            const replaces = canOwn && buffer.buffer !== HEAPU8.buffer
            if (replaces) borrowed.delete(stream.node)
            else isolate(stream.node)
          }
          return original.write(stream, buffer, offset, length, position, canOwn)
        },
        msync(stream, buffer, offset, length, flags) {
          // MEMFS.msync calls its static write operation, bypassing node.write.
          // The syscall layer filters private mappings before reaching MEMFS.
          if (length > 0) isolate(stream.node)
          return original.msync(stream, buffer, offset, length, flags)
        },
      }
      wrapped.add(shared)
      node.stream_ops = shared
    },
  }
})()
/* Bundled before Unicode controllers by their build scripts. Initialization
 * snapshots preserve C state; these are not resumable execution checkpoints. */
self.wasmtexHeapSnapshot = {
  capture(buffer) {
    const words = new Float64Array(buffer)
    const ranges = []
    let size = 0
    // Scan 64 KiB pages, omitting zero pages and each page's zero suffix.
    // Object.is rejects negative zero and NaNs: only all-zero bytes are omitted.
    for (let start = 0; start < words.length; start += 8192) {
      let end = Math.min(start + 8192, words.length)
      while (end > start && Object.is(words[end - 1], 0)) end--
      if (end === start) continue
      const from = start * 8
      const to = end * 8
      if (ranges.length && ranges[ranges.length - 1] === from) ranges[ranges.length - 1] = to
      else ranges.push(from, to)
      size += to - from
    }
    const bytes = new Uint8Array(size)
    let offset = 0
    for (let i = 0; i < ranges.length; i += 2) {
      const length = ranges[i + 1] - ranges[i]
      bytes.set(new Uint8Array(buffer, ranges[i], length), offset)
      offset += length
    }
    return { bytes, ranges: new Uint32Array(ranges), byteLength: buffer.byteLength }
  },
  restore(buffer, snapshot) {
    const dst = new Uint8Array(buffer)
    let end = 0
    let offset = 0
    for (let i = 0; i < snapshot.ranges.length; i += 2) {
      const from = snapshot.ranges[i]
      const to = snapshot.ranges[i + 1]
      dst.fill(0, end, from)
      dst.set(snapshot.bytes.subarray(offset, offset + to - from), from)
      offset += to - from
      end = to
    }
    // Preserve the original snapshot extent. Later-grown memory stays untouched.
    dst.fill(0, end, snapshot.byteLength)
  },
}
/* =============================================================================
 * dvipdfm-worker.js — authored worker controller for dvipdfmx
 * =============================================================================
 *
 * Bundled after heap-snapshot.js as wasmtex-dvipdfm.worker.js. It configures Module, owns the
 * protocol/cache policy, then imports the generated wasmtex-dvipdfm.js core. The
 * WebAssembly itself is the GPL dvipdfmx engine built from texlive-source.
 *
 * Protocol:
 *   compilepdf → run _compilePDF on the .xdv the driver wrote, post back the .pdf.
 *   settexliveurl / writefile / readfile / mkdir / setmainfile / flushcache / grace.
 *
 * Resolves TeX Live files over HTTP against THIS project's CDN layout
 * (`${endpoint}/pdftex/<format>/<name>`, shared with the pdfTeX mirror), routing by
 * extension (.otf→47, .ttf/.ttc→36, .pfb→32, .afm→4) and appending the kpse format's
 * canonical extension for extension-less lookups — exactly like the XeTeX glue.
 * ========================================================================== */

importScripts('wasmtex-xetex-resolver-evidence.js')

const TEXCACHEROOT = '/tex'
const WORKROOT = '/work'
var Module = self.Module = {}
if (self.__wasmtexWasmBinary) Module.wasmBinary = self.__wasmtexWasmBinary
self.memlog = ''
self.mainfile = 'main.tex'
self.texlive_endpoint = ''

Module.print = (a) => {
  self.memlog += `${a}\n`
}
Module.printErr = (a) => {
  self.memlog += `${a}\n`
}
Module.preRun = () => {
  FS.mkdir(TEXCACHEROOT)
  FS.mkdir(WORKROOT)
}
Module.postRun = () => {
  self.postMessage({ result: 'ok' })
  self.initmem = dumpHeapMemory() // pristine post-init heap, restored before each compile (#82)
}
Module.onAbort = () => {
  self.memlog += 'Engine crashed'
  self.postMessage({ result: 'failed', status: -254, log: self.memlog, cmd: 'compile' })
}

function _allocate(content) {
  const res = _malloc(content.length)
  HEAPU8.set(new Uint8Array(content), res)
  return res
}

// --- Heap snapshot: reset C state between compiles in the same worker ----------
// dvipdfmx's main() is NOT re-entrant — its globals (loaded-font table, fontmap hash,
// page device) persist across calls under EXIT_RUNTIME=0, so a warm 2nd compile fails
// with "No font selected!" and the 3rd crashes (#82). Snapshot the pristine post-init
// heap and restore it before every compile. The font/map cache lives in MEMFS (JS
// side, outside the wasm heap), so it survives the restore — no re-fetch. Mirrors the
// xetex worker. The bundled helper omits zero ranges while preserving every byte
// and the original reset extent.
function dumpHeapMemory() {
  return self.wasmtexHeapSnapshot.capture(HEAPU8.buffer)
}
function restoreHeapMemory() {
  if (!self.initmem) return
  self.wasmtexHeapSnapshot.restore(HEAPU8.buffer, self.initmem)
}

/** Run an engine entry point. The from-texlive-source dvipdfmx ends by calling
 *  exit(); under emscripten that throws ExitStatus instead of returning, so catch it
 *  and surface the exit code (the .pdf was written before exit). */
function runEngine(fn) {
  try {
    return fn()
  } catch (e) {
    if (e && (e.name === 'ExitStatus' || typeof e.status === 'number')) return e.status
    // A wasm trap (RuntimeError) or other JS error — NOT a normal exit. Record it and
    // return a non-zero status so the driver reports a clear failure. Re-throwing here
    // lets the error escape the message handler with no result posted, which looks
    // exactly like a hang (#52: a paperinit signature-mismatch trap masqueraded as a
    // hang for precisely this reason).
    self.memlog += `\nEngine error: ${(e && e.stack) || e}\n`
    return -1
  }
}

/** texmf.cnf for the from-source dvipdfmx's REAL libkpathsea (font search paths). */
function writeTexmfCnf() {
  const c = `${TEXCACHEROOT}//`
  FS.writeFile(
    `${WORKROOT}/texmf.cnf`,
    [
      `TEXMFCNF = .;${WORKROOT}`,
      `TEXFONTMAPS = .;${c}`,
      `OPENTYPEFONTS = .;${c}`,
      `TTFONTS = .;${c}`,
      `T1FONTS = .;${c}`,
      `TFMFONTS = .;${c}`,
      `VFFONTS = .;${c}`,
      `ENCFONTS = .;${c}`,
      `CMAPFONTS = .;${c}`,
      `TEXPSHEADERS = .;${c}`,
      `TEXINPUTS = .;${c}`,
      '',
    ].join('\n'),
  )
}

function cleanDir(dir) {
  for (const item of FS.readdir(dir)) {
    if (item === '.' || item === '..') continue
    const path = `${dir}/${item}`
    let st
    try {
      st = FS.stat(path)
    } catch {
      continue
    }
    if (FS.isDir(st.mode)) cleanDir(path)
    else {
      try {
        FS.unlink(path)
      } catch {}
    }
  }
  if (dir !== WORKROOT) {
    try {
      FS.rmdir(dir)
    } catch {}
  }
}

/** Run dvipdfmx on the .xdv the driver wrote, then post back the produced .pdf.
 *  Restores the pristine heap first so repeated compiles on one worker each start
 *  from a clean dvipdfmx state (#82). */
// TeX names its outputs after the job, not after the path it was given. A run
// over `paper/main.tex` writes `main.pdf`, `main.log` and `main.synctex.gz`
// into the working directory, so an output path built from the full input path
// names a file that was never written: the compile succeeds, and the caller is
// handed no PDF. The job name is the input's base name without its extension.
function jobNameForMain(mainFile) {
  var name = mainFile.slice(mainFile.lastIndexOf('/') + 1)
  return name.replace(/\.[^.]+$/, '')
}

// Observe successful read opens, including native/MEMFS hits that bypass the
// HTTP resolver. This is bounded evidence, not a completeness guarantee: an
// already-open stream or a new engine I/O path could bypass FS.open.
function observeConversionInputs(fn) {
  const inputs = new Set()
  const open = FS.open
  FS.open = function (...args) {
    const stream = open.apply(this, args)
    try {
      const path = stream.path
      if ((stream.flags & 3) !== 1 && FS.isFile(stream.node.mode) &&
          typeof path === 'string' && path.length <= 4096 &&
          (path.startsWith(`${WORKROOT}/`) || path.startsWith(`${TEXCACHEROOT}/`)) &&
          inputs.size < 4096) inputs.add(path)
    } catch {} // Observation must never change a successful engine open.
    return stream
  }
  let status
  try { status = runEngine(fn) } finally { FS.open = open }
  // Only keys whose backing file was actually opened count as mirror evidence.
  // The last writer owns each path: two format keys can share a basename.
  for (const path of inputs) {
    const key = texliveFileKeys[path]
    if (!key) continue
    const slash = key.indexOf('/')
    if (slash < 0) continue
    self.wasmtexResolverEvidence(key.slice(slash + 1), Number(key.slice(0, slash)), 'resolved', [{
      source: texlive200Source[key] || 'session-cache', outcome: 'hit',
      candidate: path.slice(TEXCACHEROOT.length + 1),
    }])
  }
  return { status, inputFiles: [...inputs].sort(), inputFilesComplete: false }
}

function compilePDFRoutine() {
  self.memlog = ''
  restoreHeapMemory()
  FS.chdir(WORKROOT)
  // Real libkpathsea (from-source dpx) derives the program dir from argv[0] (no
  // /proc/self/exe under WASM); a dummy absolute binary + texmf.cnf let SELFAUTO*
  // resolve to /work and find the search paths.
  try {
    FS.writeFile(`${WORKROOT}/xdvipdfmx`, '')
  } catch {}
  writeTexmfCnf()
  cwrap('setMainEntry', 'number', ['string'])(self.mainfile)
  const observation = observeConversionInputs(_compilePDF)
  const { status } = observation
  if (status !== 0) {
    self.postMessage({ ...observation, result: 'failed', status, log: self.memlog, cmd: 'compile' })
    return
  }
  try {
    // The driver sets the main file to the .xdv (e.g. main.xdv); dvipdfmx writes
    // main.pdf beside it in the working directory, under the job name.
    const pdf = FS.readFile(`${WORKROOT}/${jobNameForMain(self.mainfile)}.pdf`, {
      encoding: 'binary',
    })
    self.postMessage(
      { ...observation, result: 'ok', status: 0, log: self.memlog, pdf: pdf.buffer, cmd: 'compile' },
      [pdf.buffer],
    )
  } catch {
    self.postMessage({ ...observation, result: 'failed', status: -253, log: self.memlog, cmd: 'compile' })
  }
}

self.onmessage = (ev) => {
  const data = ev.data
  const cmd = data.cmd
  if (cmd === 'compilepdf') compilePDFRoutine()
  else if (cmd === 'settexliveurl') {
    let url = data.url
    if (url && !url.endsWith('/')) url += '/'
    self.texlive_endpoint = url || ''
  } else if (cmd === 'mkdir') {
    try {
      FS.mkdir(`${WORKROOT}/${data.url}`)
    } catch {}
  } else if (cmd === 'writefile') {
    try {
      FS.writeFile(`${WORKROOT}/${data.url}`, data.src)
      self.postMessage({ result: 'ok', cmd: 'writefile' })
    } catch {
      self.postMessage({ result: 'failed', cmd: 'writefile' })
    }
  } else if (cmd === 'readfile') {
    try {
      const d = FS.readFile(`${WORKROOT}/${data.url}`, { encoding: data.encoding || 'utf8' })
      self.postMessage({ result: 'ok', cmd: 'readfile', url: data.url, data: d })
    } catch {
      self.postMessage({ result: 'failed', cmd: 'readfile', url: data.url })
    }
  } else if (cmd === 'setmainfile') {
    self.mainfile = data.url
  } else if (cmd === 'preloadtexlive') {
    try {
      const savepath = `${TEXCACHEROOT}/${data.filename}`
      FS.writeFile(savepath, new Uint8Array(data.data))
      const cacheKey = `${data.format}/${data.filename}`
      texlive200[cacheKey] = savepath
      texliveFileKeys[savepath] = cacheKey
      texlive200Source[cacheKey] = data.source === 'persistent-cache'
        ? 'persistent-cache'
        : 'warmup-cache'
      delete texlive404[cacheKey]
      delete texlive404Source[cacheKey]
    } catch {}
  } else if (cmd === 'preload404') {
    for (const entry of data.entries || []) {
      const cacheKey = `${entry.format}/${entry.filename}`
      if (!(cacheKey in texlive200)) {
        texlive404[cacheKey] = 1
        texlive404Source[cacheKey] = data.source === 'durable-negative'
          ? 'durable-negative'
          : 'warmup-negative'
      }
    }
  } else if (cmd === 'dumpcache') {
    const files = []
    const transfer = []
    for (const key in texlive200) {
      const slash = key.indexOf('/')
      if (slash < 0) continue
      try {
        // MEMFS readFile returns an independently owned copy; transfer it directly.
        const copy = FS.readFile(texlive200[key], { encoding: 'binary' })
        files.push({ format: Number(key.slice(0, slash)), filename: key.slice(slash + 1), data: copy.buffer })
        transfer.push(copy.buffer)
      } catch {}
    }
    const notFound = Object.keys(texlive404).map((key) => {
      const slash = key.indexOf('/')
      return { format: Number(key.slice(0, slash)), filename: key.slice(slash + 1) }
    })
    self.postMessage({ result: 'ok', cmd: 'dumpcache', files, notFound }, transfer)
  } else if (cmd === 'flushcache') {
    cleanDir(WORKROOT)
  } else if (cmd === 'grace') {
    self.close()
  }
}

// --- kpse over HTTP against the WasmTex CDN ---------------------------------
const texlive404 = {}
const texlive200 = {}
const texlive404Source = {}
const texlive200Source = {}
const texliveFileKeys = {}

/** Canonical extension for a kpse format (for extension-less requests). */
const FORMAT_EXT = { 4: '.afm', 26: '.tex', 32: '.pfb', 36: '.ttf', 47: '.otf' }

/** Ordered [dir, filename] candidates for the CDN request. Files WITH a known
 *  extension map to their canonical dir. Extension-LESS names are native-font
 *  lookups: XeTeX caches OpenType fonts without an extension, and from-source
 *  dvipdfmx asks for them with kpse_truetype_format(36) even when the file is an
 *  OTF — so we can't trust `format`. Try the common font containers in order
 *  (OTF first, as XeTeX native fonts usually are) until one returns 200. */
function cdnCandidates(reqname, format) {
  const lower = reqname.toLowerCase()
  if (lower.endsWith('.otf')) return [['47', reqname]]
  if (lower.endsWith('.ttf') || lower.endsWith('.ttc')) return [['36', reqname]]
  if (lower.endsWith('.pfb')) return [['32', reqname]]
  if (lower.endsWith('.afm')) return [['4', reqname]]
  if (reqname.includes('.')) return [[String(format), reqname]]
  // Extension-less + a native sfnt-font format (kpse opentype=47 / truetype=36):
  // the file may be any container — XeTeX caches OTFs without an extension and
  // from-source dvipdfmx asks for them with truetype format. Try the common
  // containers, OTF first. ONLY for 47/36: doing this for e.g. TFM(3) once fetched
  // a .pfb where a .tfm was expected ("Can't proceed..." on a size mismatch).
  if (format === 47 || format === 36) {
    return [
      ['47', `${reqname}.otf`],
      ['36', `${reqname}.ttf`],
      ['36', `${reqname}.ttc`],
      ['32', `${reqname}.pfb`],
    ]
  }
  // All other formats (TFM=3, AFM=4, ...): single canonical path.
  return [[String(format), `${reqname}${FORMAT_EXT[format] || ''}`]]
}

function kpse_find_file_impl(nameptr, format, mustexist) {
  const found = findTexliveFile(nameptr, format)
  if (found || format !== 3 || !mustexist) return found
  // XeTeX made this TFM in its own filesystem, and only the XDV crosses over.
  const path = generatedFont()?.makeTfm(UTF8ToString(nameptr), {
    fs: FS, cacheRoot: TEXCACHEROOT, workRoot: WORKROOT,
  })
  return path ? _allocate(intArrayFromString(path)) : 0
}

function findTexliveFile(nameptr, format) {
  let reqname = UTF8ToString(nameptr)
  // dvipdfmx re-resolves a font by the FULL path we returned (e.g.
  // `/tex/lmroman10-regular`) to open it — strip the cache-root prefix so the
  // second lookup is a cache hit instead of being rejected by the slash guard.
  if (reqname.startsWith(`${TEXCACHEROOT}/`)) reqname = reqname.slice(TEXCACHEROOT.length + 1)
  if (reqname.includes('/')) return 0
  const cacheKey = `${format}/${reqname}`
  if (cacheKey in texlive404) {
    self.wasmtexResolverEvidence(reqname, format, 'mirror-absent', [{
      source: texlive404Source[cacheKey] || 'durable-negative', outcome: 'not-found',
    }])
    return 0
  }
  if (cacheKey in texlive200) {
    self.wasmtexResolverEvidence(reqname, format, 'resolved', [{
      source: texlive200Source[cacheKey] || 'session-cache', outcome: 'hit',
    }])
    return _allocate(intArrayFromString(texlive200[cacheKey]))
  }

  const attempts = []
  for (const [dir, filename] of cdnCandidates(reqname, format)) {
    const url = `${self.texlive_endpoint}pdftex/${dir}/${filename}`
    let xhr
    try {
      xhr = self.wasmtexDownloadAsset(url, format)
    } catch (error) {
      attempts.push({ source: 'network', outcome: 'transport-error', candidate: filename })
      self.wasmtexResolverEvidence(reqname, format, 'transport-error', attempts)
      throw error
    }
    attempts.push({
      source: 'network',
      outcome: xhr.status === 200 ? 'hit' : 'not-found',
      candidate: filename,
      status: xhr.status,
    })
    if (xhr.status === 200) {
      const bytes = new Uint8Array(xhr.response)
      // Save at the MATCHED-extension path (e.g. /tex/lmroman10-regular.otf): for an
      // absolute, extension-less native-font name dvi_locate_native_font() bypasses
      // kpse and opens `<name>.otf`/`.ttf`/`.pfb` directly (ensuresuffix + xstrdup),
      // so the file must exist at that suffixed path. Also save at the bare requested
      // name for callers that open the kpse-returned path verbatim.
      const withExt = `${TEXCACHEROOT}/${filename}`
      const bare = `${TEXCACHEROOT}/${reqname}`
      self.wasmtexSharedFiles.write(withExt, bytes)
      texliveFileKeys[withExt] = `${dir}/${filename}`
      if (bare !== withExt) {
        try {
          self.wasmtexSharedFiles.write(bare, bytes)
          texliveFileKeys[bare] = `${dir}/${filename}`
        } catch {}
      }
      texlive200[cacheKey] = withExt
      texlive200Source[cacheKey] = 'session-cache'
      // Also key by the matched filename so a re-lookup by the returned path
      // (/tex/name.otf -> name.otf) or by the container's own format dir hits the
      // cache instead of re-fetching the same file from the CDN.
      texlive200[`${format}/${filename}`] = withExt
      texlive200[`${dir}/${filename}`] = withExt
      texlive200Source[`${format}/${filename}`] = 'session-cache'
      texlive200Source[`${dir}/${filename}`] = 'session-cache'
      self.postMessage({ cmd: 'downloading', file: reqname })
      self.wasmtexResolverEvidence(reqname, format, 'resolved', attempts)
      return _allocate(intArrayFromString(withExt))
    }
  }
  const mirrorAbsent = attempts.length > 0 && attempts.every((attempt) => attempt.outcome === 'not-found')
  if (mirrorAbsent) {
    texlive404[cacheKey] = 1
    texlive404Source[cacheKey] = 'network'
  }
  self.wasmtexResolverEvidence(
    reqname,
    format,
    mirrorAbsent ? 'mirror-absent' : 'transport-error',
    attempts,
  )
  return 0
}

/** An engine directory from before Metafont has no bridge; the font then stays missing. */
function generatedFont() {
  try {
    if (!self.wasmtexMetafont) importScripts('wasmtex-metafont.js')
  } catch {
    return null
  }
  return self.wasmtexMetafont
}

function kpse_find_pk_impl(nameptr, dpi) {
  const path = generatedFont()?.makePk(UTF8ToString(nameptr), dpi, {
    fs: FS, cacheRoot: TEXCACHEROOT, workRoot: WORKROOT,
  })
  return path ? _allocate(intArrayFromString(path)) : 0
}

self.kpse_find_file_impl = kpse_find_file_impl
self.kpse_find_pk_impl = kpse_find_pk_impl
importScripts('wasmtex-dvipdfm.js')
