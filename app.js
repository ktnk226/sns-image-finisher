import { convert, safeFilenamePart } from './image-processing.js';
import { createZip, makeNamesUnique } from './zip.js';

const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'picker', 'drop', 'files', 'clear', 'reset', 'noise', 'jitter', 'quality', 'suffix',
  'suffix-example', 'run', 'run-label', 'preview', 'progress', 'status', 'errors',
  'preview-name', 'preview-selection', 'preview-navigation', 'preview-position', 'previous', 'next',
  'before', 'after', 'before-placeholder', 'after-placeholder', 'before-placeholder-text',
  'preview-info', 'file-actions', 'download', 'share',
  'download-archive', 'offline', 'offline-text',
].map(id => [id, byId(id)]));

const rangeKeys = ['noise', 'jitter', 'quality'];
const settingKeys = [...rangeKeys, 'suffix'];
const storageKey = 'sns-image-finisher:settings:' + new URL('./', document.baseURI).pathname;
const defaults = Object.fromEntries(settingKeys.map(key => [key, ui[key].defaultValue]));
const imageExtension = /\.(avif|bmp|gif|hei[cf]|ico|jpe?g|jfif|png|svg|tiff?|webp)$/i;
let entries = [];
let selected = null;
let busy = false;
let archive = null;
const previewAssets = new Map();
let shareData = null;

function readSettings() {
  return {
    noise: Number(ui.noise.value),
    jitter: Number(ui.jitter.value),
    quality: Number(ui.quality.value),
    suffix: ui.suffix.value,
  };
}

function fillSettings(values) {
  for (const key of rangeKeys) {
    const value = values[key];
    ui[key].value = typeof value === 'number' && Number.isFinite(value) ? value : defaults[key];
  }
  ui.suffix.value = typeof values.suffix === 'string' ? values.suffix.slice(0, ui.suffix.maxLength) : defaults.suffix;
  renderSettings();
}

function renderSettings() {
  for (const key of rangeKeys) {
    const input = ui[key];
    const percentage = 100 * (input.valueAsNumber - Number(input.min)) / (Number(input.max) - Number(input.min));
    input.style.setProperty('--fill', percentage + '%');
    byId(key + '-value').value = input.value + (key === 'jitter' ? '%' : '');
  }
  ui['suffix-example'].textContent = 'photo' + safeFilenamePart(ui.suffix.value) + '.jpg';
}

function status(message, errors = []) {
  ui.status.textContent = message;
  const list = errors.map(error => {
    const item = document.createElement('li');
    item.textContent = error;
    return item;
  });
  ui.errors.replaceChildren(...list);
  ui.errors.hidden = !list.length;
}

function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

function fileShareData(output) {
  if (!output || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return null;

  const payload = { files: [new File([output.blob], output.name, { type: 'image/jpeg' })] };
  return navigator.canShare(payload) ? payload : null;
}

function renderControls() {
  for (const key of ['picker', 'reset', ...settingKeys]) ui[key].disabled = busy;
  for (const key of ['clear', 'preview', 'run']) ui[key].disabled = busy || !entries.length;
  for (const key of ['download', 'share', 'download-archive']) ui[key].disabled = busy;

  ui.clear.hidden = !entries.length;
  ui['run-label'].textContent = entries.length > 1 ? entries.length + '枚をJPEGに書き出す' : 'JPEGに書き出す';
  ui['download-archive'].hidden = !archive;
  const indexOfSelection = entries.indexOf(selected);
  ui['preview-navigation'].hidden = entries.length < 2;
  ui['preview-position'].textContent = (indexOfSelection + 1) + ' / ' + entries.length;
  ui.previous.disabled = busy || indexOfSelection <= 0;
  ui.next.disabled = busy || indexOfSelection < 0 || indexOfSelection >= entries.length - 1;

  for (const [index, button] of Array.from(ui.files.querySelectorAll('button')).entries()) {
    button.setAttribute('aria-pressed', String(entries[index] === selected));
    button.disabled = busy;
  }
}

function renderFiles() {
  const rows = entries.map(entry => {
    const row = document.createElement('li');
    const button = document.createElement('button');
    const icon = document.createElement('span');
    const name = document.createElement('span');
    const size = document.createElement('span');
    button.type = 'button';
    icon.className = 'icon icon-image';
    icon.setAttribute('aria-hidden', 'true');
    name.className = 'file-name';
    name.textContent = entry.file.name;
    name.title = entry.file.name;
    size.className = 'file-size';
    size.textContent = formatSize(entry.file.size);
    button.append(icon, name, size);
    row.append(button);
    button.addEventListener('click', () => selectEntry(entry));
    return row;
  });
  ui.files.replaceChildren(...rows);
  ui.files.hidden = !entries.length;
  renderControls();
}

function selectEntry(entry) {
  if (busy || !entry || selected === entry) return;
  selected = entry;
  renderControls();
  renderComparison();
}

ui.previous.addEventListener('click', () => selectEntry(entries[entries.indexOf(selected) - 1]));
ui.next.addEventListener('click', () => selectEntry(entries[entries.indexOf(selected) + 1]));

function renderPreviewImage(key, blob) {
  const current = previewAssets.get(key);
  if (current?.blob === blob) return;
  if (current) URL.revokeObjectURL(current.url);
  if (blob) {
    const url = URL.createObjectURL(blob);
    previewAssets.set(key, { blob, url });
    ui[key].src = url;
  } else {
    previewAssets.delete(key);
    ui[key].removeAttribute('src');
  }
  ui[key].hidden = !blob;
  ui[key + '-placeholder'].hidden = Boolean(blob);
}

function renderComparison() {
  const output = selected?.output;
  renderPreviewImage('before', selected?.file);
  renderPreviewImage('after', output?.blob);
  if (!selected) ui['before-placeholder-text'].textContent = '画像を追加';
  ui['preview-selection'].hidden = !selected;
  ui['preview-name'].textContent = selected?.file.name ?? '';
  ui['preview-info'].textContent = output
    ? output.width + ' × ' + output.height + ' px · ' + formatSize(selected.file.size) + ' → ' + formatSize(output.blob.size)
    : '同じ設定で比較・書き出しができます。';
  ui['file-actions'].hidden = !output;
  shareData = fileShareData(output);
  ui.share.hidden = !shareData;
}

ui.before.addEventListener('error', () => {
  if (!selected) return;
  ui.before.hidden = true;
  ui['before-placeholder'].hidden = false;
  ui['before-placeholder-text'].textContent = '読み込み不可';
});
ui.before.addEventListener('load', () => {
  if (!selected) return;
  ui.before.hidden = false;
  ui['before-placeholder'].hidden = true;
});

function invalidateOutputs() {
  for (const entry of entries) entry.output = null;
  archive = null;
  renderControls();
  renderComparison();
}

function settingsChanged() {
  renderSettings();
  try {
    localStorage.setItem(storageKey, JSON.stringify(readSettings()));
  } catch {
    // The app remains usable if storage is disabled or full.
  }
  invalidateOutputs();
  if (entries.length) status('設定を更新しました。プレビューまたは書き出しを実行できます。');
}

for (const key of settingKeys) ui[key].addEventListener('input', settingsChanged);
ui.reset.addEventListener('click', () => {
  fillSettings({});
  settingsChanged();
  status('仕上げ設定を初期化しました。');
});

function addFiles(files) {
  if (busy) return;
  let added = 0;
  let skipped = 0;

  for (const file of files) {
    const supported = file.type.startsWith('image/') || imageExtension.test(file.name);
    const duplicate = entries.some(({ file: existing }) =>
      existing.name === file.name && existing.size === file.size && existing.lastModified === file.lastModified);
    if (!supported || duplicate) {
      skipped++;
      continue;
    }
    entries.push({ file, output: null });
    added++;
  }

  if (!added) {
    status('追加できる画像がありません。');
    return;
  }

  selected ??= entries[0];
  archive = null;
  renderFiles();
  renderComparison();
  const ignored = skipped ? '（' + skipped + '件をスキップ）' : '';
  status(entries.length + '枚の画像を選択中' + ignored + '。');
}

ui.picker.addEventListener('change', () => {
  addFiles(ui.picker.files);
  ui.picker.value = '';
});
ui.clear.addEventListener('click', () => {
  entries = [];
  selected = null;
  archive = null;
  renderFiles();
  renderComparison();
  status('画像を追加すると書き出せます。');
  ui.picker.focus();
});

let dragDepth = 0;
function containsFiles(event) {
  return event.dataTransfer?.types.includes('Files');
}
ui.drop.addEventListener('dragenter', event => {
  if (!containsFiles(event) || busy) return;
  dragDepth++;
  ui.drop.classList.add('over');
});
ui.drop.addEventListener('dragover', event => {
  if (!containsFiles(event)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
});
ui.drop.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) ui.drop.classList.remove('over');
});
window.addEventListener('dragover', event => {
  if (containsFiles(event)) event.preventDefault();
});
window.addEventListener('drop', event => {
  if (!containsFiles(event)) return;
  event.preventDefault();
  if (ui.drop.contains(event.target)) addFiles(event.dataTransfer.files);
  ui.drop.classList.remove('over');
  dragDepth = 0;
});

function setBusy(value) {
  busy = value;
  renderControls();
}

function yieldToPage() {
  return new Promise(resolve => setTimeout(resolve, 25));
}

ui.preview.addEventListener('click', async () => {
  if (busy || !selected) return;
  if (selected.output) {
    status('選択中の画像はプレビュー済みです。');
    return;
  }

  setBusy(true);
  status('プレビューを作成中…');
  try {
    await yieldToPage();
    selected.output = await convert(selected.file, readSettings());
    renderComparison();
    status('選択中の画像をプレビューしました。');
  } catch (error) {
    status('プレビューを作成できませんでした。', [selected.file.name + '：' + error.message]);
  } finally {
    setBusy(false);
  }
});

ui.run.addEventListener('click', async () => {
  if (busy || !entries.length) return;
  setBusy(true);
  archive = null;
  ui['download-archive'].hidden = true;
  const settings = readSettings();
  const errors = [];
  const completed = [];
  ui.progress.value = 0;
  ui.progress.max = entries.length;
  ui.progress.hidden = false;

  try {
    for (const [index, entry] of entries.entries()) {
      status((index + 1) + ' / ' + entries.length + '枚を書き出し中…');
      await yieldToPage();
      try {
        if (!entry.output) entry.output = await convert(entry.file, settings);
        completed.push(entry.output);
      } catch (error) {
        errors.push(entry.file.name + '：' + error.message);
      }
      ui.progress.value = index + 1;
    }

    if (!completed.length) {
      status('書き出せる画像がありませんでした。', errors);
      return;
    }

    makeNamesUnique(completed);
    renderComparison();

    if (completed.length > 1) {
      status('ZIPを作成中…', errors);
      await yieldToPage();
      try {
        const blob = await createZip(completed);
        const timestamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
        archive = { blob, name: 'SNS_images_' + timestamp + 'Z.zip' };
      } catch (error) {
        errors.push('ZIPを作成できませんでした。JPEGは個別に保存できます。' + error.message);
      }
    }
    status(completed.length + ' / ' + entries.length + '枚を書き出しました。', errors);
  } finally {
    ui.progress.hidden = true;
    setBusy(false);
  }
});

function save(output) {
  if (!output) return;
  const url = URL.createObjectURL(output.blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = output.name;
  document.body.append(link);
  link.click();
  link.remove();
  // Give Safari time to start copying the download.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

ui.download.addEventListener('click', () => save(selected?.output));
ui['download-archive'].addEventListener('click', () => save(archive));
ui.share.addEventListener('click', async () => {
  if (!shareData) return;
  try {
    await navigator.share(shareData);
  } catch (error) {
    if (error.name !== 'AbortError') status('共有を開始できませんでした。「JPEGを保存」をお試しください。');
  }
});

let storedSettings = {};
try {
  storedSettings = JSON.parse(localStorage.getItem(storageKey)) || {};
} catch {
  // Use the built-in settings when localStorage cannot be read.
}
fillSettings(storedSettings);
renderControls();

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js').then(async () => {
    await navigator.serviceWorker.ready;
    function renderOfflineStatus() {
      ui.offline.hidden = false;
      ui['offline-text'].textContent = navigator.onLine ? 'オフライン利用可' : 'オフラインで動作中';
    }
    renderOfflineStatus();
    window.addEventListener('online', renderOfflineStatus);
    window.addEventListener('offline', renderOfflineStatus);
  }).catch(error => console.warn('オフラインの準備に失敗しました。', error));
}
