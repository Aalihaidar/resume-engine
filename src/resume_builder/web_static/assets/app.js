'use strict';

const tabs = document.querySelectorAll('.tab');
const yamlInput = document.getElementById('yamlInput');
const lineNumbersEl = document.getElementById('lineNumbers');
const statusEl = document.getElementById('status');
const downloadBtn = document.getElementById('downloadBtn');
const loadExampleBtn = document.getElementById('loadExampleBtn');
const photoLabel = document.getElementById('photoLabel');
const photoInput = document.getElementById('photoInput');
const removePhotoBtn = document.getElementById('removePhotoBtn');
const resumeLanguageLabel = document.getElementById('resumeLanguageLabel');
const resumeLanguageSelect = document.getElementById('resumeLanguage');
const pdfFrame = document.getElementById('pdfFrame');
const pdfPlaceholder = document.getElementById('pdfPlaceholder');
const pdfFallback = document.getElementById('pdfFallback');
const pdfOpenLink = document.getElementById('pdfOpenLink');
const pdfOverlay = document.getElementById('pdfOverlay');

// Most phone browsers cannot render a PDF inside an <iframe> (they show a blocked-file icon),
// so there the preview becomes a link that opens the PDF in the browser's own viewer.
const canEmbedPdf = navigator.pdfViewerEnabled !== false;

let kind = 'resume';
let currentBlobUrl = null;
let debounceTimer = null;
let requestSeq = 0;
let templateSeq = 0;

// Photo lives entirely in JS memory, never written into the YAML textarea.
// It's merged into the payload only at render/submit time — this keeps the
// editor readable (no giant base64 blob inline) and keeps every keystroke's
// debounced re-render from re-transmitting the full image on unrelated edits.
let currentPhotoDataUrl = null;

// Keep these at or below the server's limits (8 MB body, 3 MB decoded photo).
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // raw file guard, before compression
const MAX_ENCODED_BYTES = 2 * 1024 * 1024; // guard on the compressed data URI
const MAX_PHOTO_DIMENSION = 900; // px, longest side, after downscale
const PHOTO_JPEG_QUALITY = 0.85;

// The starter YAML for each document kind lives next to this file, so there is
// one copy to maintain (the server's tests validate both against the models).
const templateCache = new Map();

async function fetchTemplate(k) {
  if (!templateCache.has(k)) {
    const res = await fetch(`/assets/templates/${k}.yaml`);
    if (!res.ok) throw new Error(`Could not load the ${k} template (${res.status})`);
    templateCache.set(k, await res.text());
  }
  return templateCache.get(k);
}

function endpointFor(k) {
  return k === 'resume' ? '/api/resume/pdf' : '/api/cover-letter/pdf';
}

function setStatus(text, cls) {
  statusEl.textContent = text;
  statusEl.className = cls || '';
}

function showOverlay(show) {
  pdfOverlay.hidden = !show;
}

function clearPhoto() {
  currentPhotoDataUrl = null;
  updatePhotoStatus();
}

function updatePhotoStatus() {
  removePhotoBtn.hidden = !currentPhotoDataUrl;
}

function updateLineNumbers() {
  const count = yamlInput.value.split('\n').length;
  let out = '';
  for (let i = 1; i <= count; i++) out += i + '\n';
  lineNumbersEl.textContent = out;
}

async function loadTemplate() {
  const seq = ++templateSeq;
  try {
    const text = await fetchTemplate(kind);
    if (seq !== templateSeq) return; // the user switched tabs meanwhile
    yamlInput.value = text;
    clearPhoto();
    updateLineNumbers();
    scheduleRender(0);
  } catch (e) {
    setStatus(e.message, 'error');
  }
}

function parseYaml(raw) {
  // jsyaml.load throws jsyaml.YAMLException with a readable .message
  // (including the line/column) on malformed YAML.
  return jsyaml.load(raw);
}

function syncResumeLanguage(payload) {
  resumeLanguageSelect.disabled = kind !== 'resume' || !payload;
  const language = payload && (Object.hasOwn(payload, 'language') ? payload.language : 'en');
  resumeLanguageSelect.value = language === 'en' || language === 'ru' ? language : '';
}

function editResumeLanguage(source, payload, language) {
  const { EVENT_ID, COLLECTION_STYLE, SCALAR_STYLE } = jsyaml;
  const [, mapping, ...events] = jsyaml.parseEvents(source, {});
  const manualEdit = 'Set the top-level language field to en or ru in the YAML editor.';
  if (mapping?.type !== EVENT_ID.MAPPING) throw new Error(manualEdit);

  // Source offsets let us edit one value without reformatting comments, YAML or JSON.
  const entries = [];
  let depth = 0;
  for (const event of events) {
    if (event.type === EVENT_ID.POP) {
      if (depth === 0) break;
      depth--;
      continue;
    }
    if (depth === 0) entries.push(event);
    if (event.type === EVENT_ID.MAPPING || event.type === EVENT_ID.SEQUENCE) depth++;
  }

  for (let index = 0; index < entries.length; index += 2) {
    const key = entries[index];
    if (key.type !== EVENT_ID.SCALAR || jsyaml.getScalarValue(source, key) !== 'language') continue;
    const value = entries[index + 1];
    if (value.type === EVENT_ID.ALIAS) {
      return source.slice(0, value.anchorStart - 1) + language + source.slice(value.anchorEnd);
    }
    if (value.type !== EVENT_ID.SCALAR || value.anchorStart >= 0 || value.tagStart >= 0) {
      throw new Error(manualEdit);
    }
    if (value.valueStart < 0) {
      const quoted = key.style === SCALAR_STYLE.SINGLE_QUOTED || key.style === SCALAR_STYLE.DOUBLE_QUOTED;
      const keyEnd = key.valueEnd + Number(quoted);
      const separator = /^[ \t]*:/.exec(source.slice(keyEnd));
      if (!separator) throw new Error(manualEdit);
      const offset = keyEnd + separator[0].length;
      return source.slice(0, offset) + ` ${language}` + source.slice(offset);
    }

    let replacement = language;
    if (value.style === SCALAR_STYLE.LITERAL_BLOCK || value.style === SCALAR_STYLE.FOLDED_BLOCK) {
      const scalar = /^([ \r\n]*)(?:en|ru)([ \r\n]*)$/.exec(source.slice(value.valueStart, value.valueEnd));
      if (!scalar || !['en', 'ru'].includes(payload.language)) throw new Error(manualEdit);
      replacement = scalar[1] + language + scalar[2];
    }
    return source.slice(0, value.valueStart) + replacement + source.slice(value.valueEnd);
  }

  if (Object.hasOwn(payload, 'language')) throw new Error(manualEdit);
  const start = mapping.start;
  if (mapping.style === COLLECTION_STYLE.FLOW) {
    const separator = entries.length ? ', ' : '';
    return source.slice(0, start + 1) + `"language": "${language}"${separator}` + source.slice(start + 1);
  }
  const lineStart = source.lastIndexOf('\n', start - 1) + 1;
  const indent = source.slice(lineStart, start).replace(/^\uFEFF/, '');
  return source.slice(0, start) + `language: ${language}\n${indent}` + source.slice(start);
}

// Downscales + re-encodes an image file client-side so a resume headshot
// never ships as an untouched multi-MB phone photo. Always outputs JPEG,
// which compresses far better than PNG for photos.
function compressImage(file, maxDim, quality) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(objectUrl);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode that image file'));
    };
    img.src = objectUrl;
  });
}

function selectKind(next) {
  kind = next;
  tabs.forEach((t) => t.setAttribute('aria-pressed', String(t.dataset.kind === next)));
  photoLabel.hidden = kind !== 'resume';
  resumeLanguageLabel.hidden = kind !== 'resume';
  syncResumeLanguage(null);
  resetPreview();
  loadTemplate();
}

tabs.forEach((t) => t.addEventListener('click', () => selectKind(t.dataset.kind)));

loadExampleBtn.addEventListener('click', loadTemplate);

resumeLanguageSelect.addEventListener('change', () => {
  const language = resumeLanguageSelect.value;
  const source = yamlInput.value;
  let payload;
  try {
    payload = parseYaml(source);
    const updated = editResumeLanguage(source, payload, language);
    if (parseYaml(updated)?.language !== language) {
      throw new Error('Set the top-level language field to en or ru in the YAML editor.');
    }
    yamlInput.value = updated;
    updateLineNumbers();
    requestSeq++;
    downloadBtn.disabled = true;
    scheduleRender(0);
  } catch (error) {
    syncResumeLanguage(payload);
    setStatus(error.message, 'error');
  }
});

removePhotoBtn.addEventListener('click', () => {
  clearPhoto();
  scheduleRender(0);
});

photoInput.addEventListener('change', async () => {
  const file = photoInput.files[0];
  photoInput.value = ''; // allow re-selecting the same file later
  if (!file) return;

  if (file.size > MAX_UPLOAD_BYTES) {
    setStatus(
      `That image is too large (${Math.round(file.size / 1024 / 1024)}MB, max 15MB before compression)`,
      'error',
    );
    return;
  }

  setStatus('Compressing photo…');
  try {
    const dataUrl = await compressImage(file, MAX_PHOTO_DIMENSION, PHOTO_JPEG_QUALITY);
    const base64Len = dataUrl.length - dataUrl.indexOf(',') - 1;
    const approxBytes = Math.round(base64Len * 0.75);

    if (approxBytes > MAX_ENCODED_BYTES) {
      setStatus(
        `Photo is still too large after compression (~${Math.round(approxBytes / 1024)}KB, max ${MAX_ENCODED_BYTES / 1024 / 1024}MB) — try a smaller or simpler image`,
        'error',
      );
      return;
    }

    currentPhotoDataUrl = dataUrl;
    updatePhotoStatus();
    setStatus('');
    scheduleRender(0);
  } catch (e) {
    setStatus(e.message, 'error');
  }
});

function resetPreview() {
  if (currentBlobUrl) {
    URL.revokeObjectURL(currentBlobUrl);
    currentBlobUrl = null;
  }
  pdfFrame.hidden = true;
  pdfFrame.removeAttribute('src');
  pdfFallback.hidden = true;
  pdfOpenLink.removeAttribute('href');
  pdfPlaceholder.hidden = false;
  downloadBtn.disabled = true;
  setStatus('');
}

yamlInput.addEventListener('input', () => {
  updateLineNumbers();
  scheduleRender(700);
});
yamlInput.addEventListener('scroll', () => {
  lineNumbersEl.scrollTop = yamlInput.scrollTop;
});

function scheduleRender(delayMs) {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(renderPreview, delayMs);
}

// Turns an error response into one readable status line per problem.
async function describeError(res) {
  const err = await res.json().catch(() => ({}));
  if (Array.isArray(err.detail)) {
    return err.detail
      .map((d) => `${(d.loc || []).filter((p) => p !== 'body').join('.')}: ${d.msg}`)
      .join('\n');
  }
  if (err.detail) {
    return typeof err.detail === 'string' ? err.detail : JSON.stringify(err.detail);
  }
  return `Render failed (${res.status})`;
}

async function renderPreview() {
  const raw = yamlInput.value.trim();
  if (!raw) {
    syncResumeLanguage(null);
    resetPreview();
    return;
  }

  let payload;
  try {
    payload = parseYaml(raw);
  } catch (e) {
    syncResumeLanguage(null);
    setStatus('Invalid YAML: ' + e.message, 'error');
    downloadBtn.disabled = true;
    return;
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    syncResumeLanguage(null);
    setStatus('The YAML must be a mapping of fields (name: value, …)', 'error');
    downloadBtn.disabled = true;
    return;
  }
  syncResumeLanguage(payload);

  // Photo is merged in here, right before sending — it never lives in the
  // YAML text itself, so it doesn't get re-parsed/re-typed by the user
  // and doesn't bloat every debounced request beyond what changed.
  // Also force sections.photo on, since the default template ships with
  // it off (no-photo-by-default) and an uploaded photo should always show.
  if (kind === 'resume' && currentPhotoDataUrl) {
    payload.photo = currentPhotoDataUrl;
    payload.sections = { ...(payload.sections || {}), photo: true };
  }

  const seq = ++requestSeq;
  showOverlay(true);
  setStatus('Rendering…');

  try {
    const res = await fetch(endpointFor(kind), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (seq !== requestSeq) return; // a newer request superseded this one

    if (!res.ok) {
      setStatus(await describeError(res), 'error');
      downloadBtn.disabled = true;
      return;
    }

    const blob = await res.blob();
    if (seq !== requestSeq) return;

    if (currentBlobUrl) URL.revokeObjectURL(currentBlobUrl);
    currentBlobUrl = URL.createObjectURL(blob);
    if (canEmbedPdf) {
      // FitH makes the viewer fit the page width instead of showing it at 100% in a narrow pane.
      pdfFrame.src = currentBlobUrl + '#view=FitH';
      pdfFrame.hidden = false;
    } else {
      pdfOpenLink.href = currentBlobUrl;
      pdfFallback.hidden = false;
    }
    pdfPlaceholder.hidden = true;
    downloadBtn.disabled = false;
    setStatus('Up to date', 'ok');
  } catch (e) {
    if (seq !== requestSeq) return;
    setStatus(e.message, 'error');
    downloadBtn.disabled = true;
  } finally {
    if (seq === requestSeq) showOverlay(false);
  }
}

downloadBtn.addEventListener('click', () => {
  if (!currentBlobUrl) return;
  const a = document.createElement('a');
  a.href = currentBlobUrl;
  a.download = kind === 'resume' ? 'resume.pdf' : 'cover-letter.pdf';
  document.body.appendChild(a);
  a.click();
  a.remove();
});

selectKind('resume');
