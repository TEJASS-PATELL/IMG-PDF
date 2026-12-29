import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Check,
  Copy,
  Crop,
  Download,
  Eye,
  FileText,
  GripVertical,
  Hash,
  ImagePlus,
  Keyboard,
  Loader2,
  Lock,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

// Configure PDF.js worker once using Vite's static ?url asset import
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

/* ==========================================================================
   Constants
   ========================================================================== */

const PAGE_FORMATS = {
  a4: { label: 'A4', width: 210, height: 297 },
  letter: { label: 'Letter', width: 215.9, height: 279.4 },
  legal: { label: 'Legal', width: 215.9, height: 355.6 },
  fit: { label: 'Fit image', width: 210, height: 297 },
};

const MARGIN_MM = { none: 0, compact: 8, editorial: 18 };
const MARGIN_PHRASE = { none: 'no margins', compact: 'slim margins', editorial: 'wide margins' };

const FORMAT_OPTIONS = Object.entries(PAGE_FORMATS).map(([value, cfg]) => ({
  value,
  label: cfg.label,
}));
const ORIENTATION_OPTIONS = [
  { value: 'auto', label: 'Auto' },
  { value: 'portrait', label: 'Portrait' },
  { value: 'landscape', label: 'Landscape' },
];
const MARGIN_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'compact', label: 'Slim' },
  { value: 'editorial', label: 'Wide' },
];
const FIT_OPTIONS = [
  { value: 'contain', label: 'Whole image' },
  { value: 'cover', label: 'Fill page' },
];

const FILTER_OPTIONS = [
  { value: 'original', label: 'Original' },
  { value: 'scan', label: 'Clean Scan' },
  { value: 'bw', label: 'B&W Crisp' },
  { value: 'warm', label: 'Warm Paper' },
];

const DEFAULT_QUAD = {
  tl: { x: 0, y: 0 },
  tr: { x: 1, y: 0 },
  br: { x: 1, y: 1 },
  bl: { x: 0, y: 1 },
};

const CORNER_KEYS = ['tl', 'tr', 'br', 'bl'];
const EDGE_DEFS = [
  { key: 'top', a: 'tl', b: 'tr', label: 'Move top edge' },
  { key: 'right', a: 'tr', b: 'br', label: 'Move right edge' },
  { key: 'bottom', a: 'br', b: 'bl', label: 'Move bottom edge' },
  { key: 'left', a: 'bl', b: 'tl', label: 'Move left edge' },
];

const CROP_MODES = [
  { value: 'straighten', label: 'Straighten' },
  { value: 'cutout', label: 'Cutout' },
];

const TARGET_PRESETS_KB = [50, 100, 200, 500, 1024, 2048];
const MIN_TARGET_KB = 25;
const MAX_TARGET_KB = 25000;
const SLIDER_MAX_KB = 2048;
const DEFAULT_TARGET_KB = 200;
const MIN_PAGE_BUDGET = 4096;
const RESOLUTION_STEPS = [2200, 1600, 1200, 900, 680, 480, 360, 260];

const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
const ACCEPTED_IMAGE_EXT_RE = /\.(jpe?g|png|webp)$/i;
const ACCEPTED_PDF_TYPES = ['application/pdf', 'application/x-pdf'];
const ACCEPTED_PDF_EXT_RE = /\.pdf$/i;
const JPEG_PREFIX_LENGTH = 'data:image/jpeg;base64,'.length;
const PDF_RENDER_TARGET_PX = 1900;

const PAPER_MAX_W = 420;
const PAPER_MAX_H = 460;
const DEFAULT_FILENAME = 'foliopress-document';

/* ==========================================================================
   Small helpers & quad geometry
   ========================================================================== */

const cx = (...parts) => parts.filter(Boolean).join(' ');
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const pause = (ms = 24) => new Promise((resolve) => setTimeout(resolve, ms));
const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const pdfOverheadBytes = (pageCount) => 4096 + pageCount * 1400;
const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
const isAcceptedImageFile = (file) =>
  ACCEPTED_IMAGE_TYPES.includes(file.type) || (!file.type && ACCEPTED_IMAGE_EXT_RE.test(file.name));
const isAcceptedPdfFile = (file) =>
  ACCEPTED_PDF_TYPES.includes(file.type) || ACCEPTED_PDF_EXT_RE.test(file.name);

function cloneQuad(q = DEFAULT_QUAD) {
  return {
    tl: { x: q.tl.x, y: q.tl.y },
    tr: { x: q.tr.x, y: q.tr.y },
    br: { x: q.br.x, y: q.br.y },
    bl: { x: q.bl.x, y: q.bl.y },
  };
}

function isCroppedQuad(q) {
  if (!q) return false;
  return (
    Math.abs(q.tl.x) > 0.001 ||
    Math.abs(q.tl.y) > 0.001 ||
    Math.abs(q.tr.x - 1) > 0.001 ||
    Math.abs(q.tr.y) > 0.001 ||
    Math.abs(q.br.x - 1) > 0.001 ||
    Math.abs(q.br.y - 1) > 0.001 ||
    Math.abs(q.bl.x) > 0.001 ||
    Math.abs(q.bl.y - 1) > 0.001
  );
}

function isAxisAlignedRect(q) {
  const eps = 0.0008;
  return (
    Math.abs(q.tl.y - q.tr.y) < eps &&
    Math.abs(q.bl.y - q.br.y) < eps &&
    Math.abs(q.tl.x - q.bl.x) < eps &&
    Math.abs(q.tr.x - q.br.x) < eps
  );
}

function isConvexQuad(q) {
  const pts = [q.tl, q.tr, q.br, q.bl];
  for (let i = 0; i < 4; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    const c = pts[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross <= 0.0015) return false;
  }
  return true;
}

function rotateQuadCw(q = DEFAULT_QUAD) {
  const rotPt = (p) => ({ x: clamp(1 - p.y, 0, 1), y: clamp(p.x, 0, 1) });
  return {
    tl: rotPt(q.bl),
    tr: rotPt(q.tl),
    br: rotPt(q.tr),
    bl: rotPt(q.br),
  };
}

function quadBounds(q) {
  const xs = [q.tl.x, q.tr.x, q.br.x, q.bl.x];
  const ys = [q.tl.y, q.tr.y, q.br.y, q.bl.y];
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode image file.'));
    img.src = url;
  });
}

function canvasToBlob(canvas, type = 'image/jpeg', quality = 0.94) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode PDF page image.'));
      },
      type,
      quality
    );
  });
}

/* ==========================================================================
   Client-side PDF importer (pdfjs-dist)
   ========================================================================== */

async function extractPdfPages(file, onPageProgress, askPassword) {
  const data = new Uint8Array(await file.arrayBuffer());
  let passwordCancelled = false;

  const loadingTask = pdfjsLib.getDocument({
    data,
    useSystemFonts: true,
    isEvalSupported: false,
  });

  loadingTask.onPassword = (updatePassword, reason) => {
    askPassword(file.name, reason === 2).then((pwd) => {
      if (pwd === null) {
        passwordCancelled = true;
        loadingTask.destroy();
      } else {
        updatePassword(pwd);
      }
    });
  };

  let pdf;
  try {
    pdf = await loadingTask.promise;
  } catch (err) {
    if (passwordCancelled) {
      const cancelErr = new Error('Password entry was cancelled.');
      cancelErr.name = 'PasswordCancelledError';
      throw cancelErr;
    }
    throw err;
  }

  const baseName = file.name.replace(/\.pdf$/i, '') || 'document';
  const totalPages = pdf.numPages;
  const baseBytes = Math.floor(file.size / Math.max(1, totalPages));
  const remainderBytes = file.size - baseBytes * totalPages;
  const targetPx = totalPages > 20 ? 1500 : PDF_RENDER_TARGET_PX;
  const extracted = [];

  try {
    for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
      onPageProgress?.(pageNum, totalPages);
      await pause(8);

      const page = await pdf.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const longestSide = Math.max(baseViewport.width, baseViewport.height, 1);
      const renderScale = clamp(targetPx / longestSide, 1.0, 2.2);
      const viewport = page.getViewport({ scale: renderScale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));

      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvas, canvasContext: ctx, viewport }).promise;

      const blob = await canvasToBlob(canvas, 'image/jpeg', 0.94);
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup?.();

      const url = URL.createObjectURL(blob);
      try {
        const img = await loadImage(url);
        extracted.push({
          id: uid(),
          file,
          sourceBytes: pageNum === 1 ? baseBytes + remainderBytes : baseBytes,
          sourceType: 'pdf',
          name: totalPages > 1 ? `${baseName} — Page ${pageNum}` : file.name,
          url,
          thumbUrl: null,
          img,
          width: img.naturalWidth,
          height: img.naturalHeight,
          rotation: 0,
          crop: cloneQuad(DEFAULT_QUAD),
          cropMode: 'straighten',
          filter: 'original',
        });
      } catch (err) {
        URL.revokeObjectURL(url);
        throw err;
      }
    }
  } catch (err) {
    extracted.forEach((item) => URL.revokeObjectURL(item.url));
    throw err;
  } finally {
    try {
      await pdf.cleanup?.();
    } catch {
      /* ignore cleanup errors */
    }
    try {
      if (!loadingTask.destroyed) {
        await loadingTask.destroy();
      }
    } catch {
      /* ignore teardown errors */
    }
  }

  return extracted;
}

/* ==========================================================================
   Page layout + 4-corner perspective warp + document filters
   ========================================================================== */

function getEffectiveDimensions(item) {
  const isOdd = item.rotation % 180 !== 0;
  const rotW = isOdd ? item.height : item.width;
  const rotH = isOdd ? item.width : item.height;
  const q = item.crop || DEFAULT_QUAD;

  if (!isCroppedQuad(q)) {
    return { rotW, rotH, effW: rotW, effH: rotH };
  }

  if (item.cropMode === 'cutout') {
    const b = quadBounds(q);
    return {
      rotW,
      rotH,
      effW: Math.max(1, Math.round((b.maxX - b.minX) * rotW)),
      effH: Math.max(1, Math.round((b.maxY - b.minY) * rotH)),
    };
  }

  const p = {
    tl: { x: q.tl.x * rotW, y: q.tl.y * rotH },
    tr: { x: q.tr.x * rotW, y: q.tr.y * rotH },
    br: { x: q.br.x * rotW, y: q.br.y * rotH },
    bl: { x: q.bl.x * rotW, y: q.bl.y * rotH },
  };
  const topW = Math.hypot(p.tr.x - p.tl.x, p.tr.y - p.tl.y);
  const botW = Math.hypot(p.br.x - p.bl.x, p.br.y - p.bl.y);
  const leftH = Math.hypot(p.bl.x - p.tl.x, p.bl.y - p.tl.y);
  const rightH = Math.hypot(p.br.x - p.tr.x, p.br.y - p.tr.y);

  return {
    rotW,
    rotH,
    effW: Math.max(1, Math.round(Math.max(topW, botW))),
    effH: Math.max(1, Math.round(Math.max(leftH, rightH))),
  };
}

function getPageDimensionsMm(effW, effH, pageFormat, orientation) {
  if (pageFormat === 'fit') {
    const pageW = 210;
    const pageH = Math.max(60, Math.min(600, pageW * (effH / effW)));
    return { pageW, pageH };
  }

  const preset = PAGE_FORMATS[pageFormat] || PAGE_FORMATS.a4;
  const landscape = orientation === 'auto' ? effW > effH : orientation === 'landscape';

  return landscape
    ? { pageW: preset.height, pageH: preset.width }
    : { pageW: preset.width, pageH: preset.height };
}

function getPageLayout(item, { pageFormat, orientation, marginStyle, fitMode }) {
  const { effW, effH } = getEffectiveDimensions(item);
  const { pageW, pageH } = getPageDimensionsMm(effW, effH, pageFormat, orientation);
  const margin = pageFormat === 'fit' ? 0 : MARGIN_MM[marginStyle];
  const availW = pageW - margin * 2;
  const availH = pageH - margin * 2;

  return {
    pageW,
    pageH,
    margin,
    availW,
    availH,
    printableRatio: availW / availH,
    activeFit: pageFormat === 'fit' ? 'contain' : fitMode,
  };
}

function drawRotatedSource(img, rotation, maxSrcDim) {
  const isOdd = rotation % 180 !== 0;
  const rotW = isOdd ? img.naturalHeight : img.naturalWidth;
  const rotH = isOdd ? img.naturalWidth : img.naturalHeight;
  const scale = Math.min(1, maxSrcDim / Math.max(rotW, rotH));
  const w = Math.max(1, Math.round(rotW * scale));
  const h = Math.max(1, Math.round(rotH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(w / 2, h / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  const dw = isOdd ? h : w;
  const dh = isOdd ? w : h;
  ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
  return canvas;
}

function applyDocumentFilter(canvas, filterMode) {
  if (!filterMode || filterMode === 'original') return canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = imgData.data;

  for (let i = 0; i < d.length; i += 4) {
    let r = d[i];
    let g = d[i + 1];
    let b = d[i + 2];

    if (filterMode === 'bw') {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const c = clamp((lum - 128) * 1.48 + 142, 0, 255);
      r = c;
      g = c;
      b = c;
    } else if (filterMode === 'scan') {
      r = clamp((r - 128) * 1.28 + 139, 0, 255);
      g = clamp((g - 128) * 1.28 + 139, 0, 255);
      b = clamp((b - 128) * 1.28 + 139, 0, 255);
    } else if (filterMode === 'warm') {
      r = clamp((r - 128) * 1.12 + 135, 0, 255);
      g = clamp((g - 128) * 1.12 + 131, 0, 255);
      b = clamp((b - 128) * 1.12 + 119, 0, 255);
    }

    d[i] = r;
    d[i + 1] = g;
    d[i + 2] = b;
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

function warpPerspectiveCanvas(srcCanvas, quad, dstW, dstH) {
  const srcW = srcCanvas.width;
  const srcH = srcCanvas.height;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  const srcData = srcCtx.getImageData(0, 0, srcW, srcH).data;

  const dstCanvas = document.createElement('canvas');
  dstCanvas.width = dstW;
  dstCanvas.height = dstH;
  const dstCtx = dstCanvas.getContext('2d');
  const dstImg = dstCtx.createImageData(dstW, dstH);
  const dst = dstImg.data;

  const maxSx = srcW - 1;
  const maxSy = srcH - 1;
  const x0 = quad.tl.x * maxSx;
  const y0 = quad.tl.y * maxSy;
  const x1 = quad.tr.x * maxSx;
  const y1 = quad.tr.y * maxSy;
  const x2 = quad.br.x * maxSx;
  const y2 = quad.br.y * maxSy;
  const x3 = quad.bl.x * maxSx;
  const y3 = quad.bl.y * maxSy;

  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const dy3 = y0 - y1 + y2 - y3;

  const det = dx1 * dy2 - dx2 * dy1;
  let g = 0;
  let h = 0;
  if (Math.abs(det) > 1e-9) {
    g = (dx3 * dy2 - dx2 * dy3) / det;
    h = (dx1 * dy3 - dx3 * dy1) / det;
  }

  const a = x1 - x0 + g * x1;
  const b = x3 - x0 + h * x3;
  const c = x0;
  const d = y1 - y0 + g * y1;
  const e = y3 - y0 + h * y3;
  const f = y0;

  let outIdx = 0;
  for (let y = 0; y < dstH; y += 1) {
    const v = (y + 0.5) / dstH;
    const bvPlusC = b * v + c;
    const evPlusF = e * v + f;
    const hvPlus1 = h * v + 1;

    for (let x = 0; x < dstW; x += 1) {
      const u = (x + 0.5) / dstW;
      const denom = g * u + hvPlus1;
      const invDenom = denom !== 0 ? 1 / denom : 1;
      const sx = clamp((a * u + bvPlusC) * invDenom, 0, maxSx);
      const sy = clamp((d * u + evPlusF) * invDenom, 0, maxSy);

      const ix = sx | 0;
      const iy = sy | 0;
      const ix1 = ix < maxSx ? ix + 1 : maxSx;
      const iy1 = iy < maxSy ? iy + 1 : maxSy;
      const fx = sx - ix;
      const fy = sy - iy;
      const ifx = 1 - fx;
      const ify = 1 - fy;

      const w00 = ifx * ify;
      const w10 = fx * ify;
      const w01 = ifx * fy;
      const w11 = fx * fy;

      const i00 = (iy * srcW + ix) * 4;
      const i10 = (iy * srcW + ix1) * 4;
      const i01 = (iy1 * srcW + ix) * 4;
      const i11 = (iy1 * srcW + ix1) * 4;

      dst[outIdx] =
        srcData[i00] * w00 +
        srcData[i10] * w10 +
        srcData[i01] * w01 +
        srcData[i11] * w11 +
        0.5;
      dst[outIdx + 1] =
        srcData[i00 + 1] * w00 +
        srcData[i10 + 1] * w10 +
        srcData[i01 + 1] * w01 +
        srcData[i11 + 1] * w11 +
        0.5;
      dst[outIdx + 2] =
        srcData[i00 + 2] * w00 +
        srcData[i10 + 2] * w10 +
        srcData[i01 + 2] * w01 +
        srcData[i11 + 2] * w11 +
        0.5;
      dst[outIdx + 3] = 255;
      outIdx += 4;
    }
  }

  dstCtx.putImageData(dstImg, 0, 0);
  return dstCanvas;
}

function buildCroppedCanvas({
  img,
  rotation,
  crop = DEFAULT_QUAD,
  cropMode = 'straighten',
  filter = 'original',
  maxDimension,
}) {
  const isOdd = rotation % 180 !== 0;
  const rotW = isOdd ? img.naturalHeight : img.naturalWidth;
  const rotH = isOdd ? img.naturalWidth : img.naturalHeight;
  let resultCanvas;

  if (!isCroppedQuad(crop)) {
    resultCanvas = drawRotatedSource(img, rotation, maxDimension);
  } else if (isAxisAlignedRect(crop)) {
    const b = quadBounds(crop);
    const sx = b.minX * rotW;
    const sy = b.minY * rotH;
    const sw = Math.max(1, (b.maxX - b.minX) * rotW);
    const sh = Math.max(1, (b.maxY - b.minY) * rotH);
    const scale = Math.min(1, maxDimension / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = 'high';
    ctx.save();
    ctx.scale(scale, scale);
    ctx.translate(-sx, -sy);
    ctx.translate(rotW / 2, rotH / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    ctx.restore();
    resultCanvas = canvas;
  } else if (cropMode === 'cutout') {
    const b = quadBounds(crop);
    const sx = b.minX * rotW;
    const sy = b.minY * rotH;
    const sw = Math.max(1, (b.maxX - b.minX) * rotW);
    const sh = Math.max(1, (b.maxY - b.minY) * rotH);
    const scale = Math.min(1, maxDimension / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = 'high';

    ctx.save();
    ctx.beginPath();
    ctx.moveTo((crop.tl.x * rotW - sx) * scale, (crop.tl.y * rotH - sy) * scale);
    ctx.lineTo((crop.tr.x * rotW - sx) * scale, (crop.tr.y * rotH - sy) * scale);
    ctx.lineTo((crop.br.x * rotW - sx) * scale, (crop.br.y * rotH - sy) * scale);
    ctx.lineTo((crop.bl.x * rotW - sx) * scale, (crop.bl.y * rotH - sy) * scale);
    ctx.closePath();
    ctx.clip();

    ctx.scale(scale, scale);
    ctx.translate(-sx, -sy);
    ctx.translate(rotW / 2, rotH / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    ctx.restore();
    resultCanvas = canvas;
  } else {
    const p = {
      tl: { x: crop.tl.x * rotW, y: crop.tl.y * rotH },
      tr: { x: crop.tr.x * rotW, y: crop.tr.y * rotH },
      br: { x: crop.br.x * rotW, y: crop.br.y * rotH },
      bl: { x: crop.bl.x * rotW, y: crop.bl.y * rotH },
    };
    const natW = Math.max(
      1,
      Math.max(
        Math.hypot(p.tr.x - p.tl.x, p.tr.y - p.tl.y),
        Math.hypot(p.br.x - p.bl.x, p.br.y - p.bl.y)
      )
    );
    const natH = Math.max(
      1,
      Math.max(
        Math.hypot(p.bl.x - p.tl.x, p.bl.y - p.tl.y),
        Math.hypot(p.br.x - p.tr.x, p.br.y - p.tr.y)
      )
    );
    const outScale = Math.min(1, maxDimension / Math.max(natW, natH));
    const dstW = Math.max(1, Math.round(natW * outScale));
    const dstH = Math.max(1, Math.round(natH * outScale));

    const srcCap = Math.min(2400, Math.max(maxDimension * 1.4, 1400));
    const srcCanvas = drawRotatedSource(img, rotation, srcCap);
    resultCanvas = warpPerspectiveCanvas(srcCanvas, crop, dstW, dstH);
    srcCanvas.width = 0;
    srcCanvas.height = 0;
  }

  return applyDocumentFilter(resultCanvas, filter);
}

function fitAndResizeCanvas(masterCanvas, maxDimension, fitMode, targetAspectRatio) {
  const srcW = masterCanvas.width;
  const srcH = masterCanvas.height;

  let sx = 0;
  let sy = 0;
  let sw = srcW;
  let sh = srcH;

  if (fitMode === 'cover' && targetAspectRatio > 0) {
    const aspect = srcW / srcH;
    if (aspect > targetAspectRatio) {
      sw = Math.round(srcH * targetAspectRatio);
      sx = Math.round((srcW - sw) / 2);
    } else if (aspect < targetAspectRatio) {
      sh = Math.round(srcW / targetAspectRatio);
      sy = Math.round((srcH - sh) / 2);
    }
  }

  const scale = Math.min(1, maxDimension / Math.max(sw, sh));
  const dstW = Math.max(1, Math.round(sw * scale));
  const dstH = Math.max(1, Math.round(sh * scale));

  if (sx === 0 && sy === 0 && dstW === srcW && dstH === srcH) {
    return masterCanvas;
  }

  const canvas = document.createElement('canvas');
  canvas.width = dstW;
  canvas.height = dstH;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, dstW, dstH);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(masterCanvas, sx, sy, sw, sh, 0, 0, dstW, dstH);
  return canvas;
}

function makeThumbDataUrl(img, rotation, crop, cropMode, filter = 'original') {
  if (!isCroppedQuad(crop) && (!filter || filter === 'original')) return null;
  const canvas = buildCroppedCanvas({
    img,
    rotation,
    crop,
    cropMode,
    filter,
    maxDimension: 140,
  });
  const url = canvas.toDataURL('image/jpeg', 0.78);
  canvas.width = 0;
  canvas.height = 0;
  return url;
}

function encodeCanvas(canvas, quality) {
  const dataUrl = canvas.toDataURL('image/jpeg', clamp(quality, 0.08, 0.98));
  return {
    dataUrl,
    width: canvas.width,
    height: canvas.height,
    byteSize: Math.max(0, Math.ceil(((dataUrl.length - JPEG_PREFIX_LENGTH) * 3) / 4)),
  };
}

function compressToBudget({
  img,
  rotation,
  crop,
  cropMode,
  filter,
  budgetBytes,
  fitMode,
  targetAspectRatio,
}) {
  const master = buildCroppedCanvas({
    img,
    rotation,
    crop,
    cropMode,
    filter,
    maxDimension: RESOLUTION_STEPS[0],
  });
  let smallest = null;

  try {
    for (const maxDimension of RESOLUTION_STEPS) {
      const canvas = fitAndResizeCanvas(master, maxDimension, fitMode, targetAspectRatio);
      const isTemp = canvas !== master;
      const minQuality = maxDimension >= 680 ? 0.5 : 0.1;
      const maxQuality = 0.94;

      try {
        const best = encodeCanvas(canvas, maxQuality);
        if (best.byteSize <= budgetBytes) return { ...best, withinBudget: true };

        let low = minQuality;
        let high = maxQuality;
        let found = null;
        for (let i = 0; i < 6; i += 1) {
          const mid = (low + high) / 2;
          const attempt = encodeCanvas(canvas, mid);
          if (attempt.byteSize <= budgetBytes) {
            found = attempt;
            low = mid;
          } else {
            high = mid;
          }
        }
        if (found) return { ...found, withinBudget: true };

        smallest = encodeCanvas(canvas, minQuality);
        if (smallest.byteSize <= budgetBytes) return { ...smallest, withinBudget: true };
      } finally {
        if (isTemp) {
          canvas.width = 0;
          canvas.height = 0;
        }
      }
    }

    return { ...smallest, withinBudget: false };
  } finally {
    master.width = 0;
    master.height = 0;
  }
}

function renderPage({ item, layout, budgetBytes }) {
  return compressToBudget({
    img: item.img,
    rotation: item.rotation,
    crop: item.crop || DEFAULT_QUAD,
    cropMode: item.cropMode || 'straighten',
    filter: item.filter || 'original',
    budgetBytes,
    fitMode: layout.activeFit,
    targetAspectRatio: layout.printableRatio,
  });
}

/* ==========================================================================
   4-Corner Freeform Perspective Crop Modal
   ========================================================================== */

function CropModal({ item, isActive, onApply, onClose }) {
  const [quad, setQuad] = useState(() => cloneQuad(item.crop || DEFAULT_QUAD));
  const [cropMode, setCropMode] = useState(item.cropMode || 'straighten');
  const frameRef = useRef(null);
  const dragRef = useRef(null);

  const previewUrl = useMemo(() => {
    const canvas = drawRotatedSource(item.img, item.rotation, 1400);
    const url = canvas.toDataURL('image/jpeg', 0.9);
    canvas.width = 0;
    canvas.height = 0;
    return url;
  }, [item.img, item.rotation]);

  useEffect(() => {
    if (!isActive) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isActive, onClose]);

  const startDrag = (e, target) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;

    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* ignore if pointer capture is unavailable */
    }

    dragRef.current = {
      target,
      startX: e.clientX,
      startY: e.clientY,
      rect,
      startQuad: cloneQuad(quad),
    };
  };

  const onPointerMove = (e) => {
    const drag = dragRef.current;
    if (!drag) return;

    const dx = (e.clientX - drag.startX) / drag.rect.width;
    const dy = (e.clientY - drag.startY) / drag.rect.height;
    const s = drag.startQuad;
    const { target } = drag;

    if (target === 'move') {
      const b = quadBounds(s);
      const cdx = clamp(dx, -b.minX, 1 - b.maxX);
      const cdy = clamp(dy, -b.minY, 1 - b.maxY);
      setQuad({
        tl: { x: s.tl.x + cdx, y: s.tl.y + cdy },
        tr: { x: s.tr.x + cdx, y: s.tr.y + cdy },
        br: { x: s.br.x + cdx, y: s.br.y + cdy },
        bl: { x: s.bl.x + cdx, y: s.bl.y + cdy },
      });
      return;
    }

    if (CORNER_KEYS.includes(target)) {
      const nx = clamp(s[target].x + dx, 0, 1);
      const ny = clamp(s[target].y + dy, 0, 1);

      setQuad((prev) => {
        const full = { ...prev, [target]: { x: nx, y: ny } };
        if (isConvexQuad(full)) return full;

        const onlyX = { ...prev, [target]: { x: nx, y: prev[target].y } };
        if (isConvexQuad(onlyX)) return onlyX;

        const onlyY = { ...prev, [target]: { x: prev[target].x, y: ny } };
        if (isConvexQuad(onlyY)) return onlyY;

        return prev;
      });
      return;
    }

    const edge = EDGE_DEFS.find((ed) => ed.key === target);
    if (edge) {
      const a0 = s[edge.a];
      const b0 = s[edge.b];
      const minDx = Math.max(-a0.x, -b0.x);
      const maxDx = Math.min(1 - a0.x, 1 - b0.x);
      const minDy = Math.max(-a0.y, -b0.y);
      const maxDy = Math.min(1 - a0.y, 1 - b0.y);
      const cdx = clamp(dx, minDx, maxDx);
      const cdy = clamp(dy, minDy, maxDy);

      setQuad((prev) => {
        const full = {
          ...prev,
          [edge.a]: { x: a0.x + cdx, y: a0.y + cdy },
          [edge.b]: { x: b0.x + cdx, y: b0.y + cdy },
        };
        if (isConvexQuad(full)) return full;

        const onlyX = {
          ...prev,
          [edge.a]: { x: a0.x + cdx, y: prev[edge.a].y },
          [edge.b]: { x: b0.x + cdx, y: prev[edge.b].y },
        };
        if (isConvexQuad(onlyX)) return onlyX;

        const onlyY = {
          ...prev,
          [edge.a]: { x: prev[edge.a].x, y: a0.y + cdy },
          [edge.b]: { x: prev[edge.b].x, y: b0.y + cdy },
        };
        if (isConvexQuad(onlyY)) return onlyY;

        return prev;
      });
    }
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const { effW, effH } = getEffectiveDimensions({
    width: item.width,
    height: item.height,
    rotation: item.rotation,
    crop: quad,
    cropMode,
  });

  const p = {
    tl: { x: quad.tl.x * 100, y: quad.tl.y * 100 },
    tr: { x: quad.tr.x * 100, y: quad.tr.y * 100 },
    br: { x: quad.br.x * 100, y: quad.br.y * 100 },
    bl: { x: quad.bl.x * 100, y: quad.bl.y * 100 },
  };
  const polyPoints = `${p.tl.x},${p.tl.y} ${p.tr.x},${p.tr.y} ${p.br.x},${p.br.y} ${p.bl.x},${p.bl.y}`;
  const maskPath = `M 0 0 H 100 V 100 H 0 Z M ${p.tl.x} ${p.tl.y} L ${p.tr.x} ${p.tr.y} L ${p.br.x} ${p.br.y} L ${p.bl.x} ${p.bl.y} Z`;

  const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const gridLines = [1 / 3, 2 / 3].flatMap((t) => {
    const top = lerp(p.tl, p.tr, t);
    const bot = lerp(p.bl, p.br, t);
    const left = lerp(p.tl, p.bl, t);
    const right = lerp(p.tr, p.br, t);
    return [
      { key: `v-${t}`, x1: top.x, y1: top.y, x2: bot.x, y2: bot.y },
      { key: `h-${t}`, x1: left.x, y1: left.y, x2: right.x, y2: right.y },
    ];
  });

  return (
    <div
      className="crop-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="crop-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="crop-modal">
        <div className="crop-head">
          <div>
            <h2 id="crop-modal-title" className="crop-title">
              4-Corner Perspective Crop
            </h2>
            <p className="crop-sub">
              Drag any corner or edge freely · Output {effW} × {effH} px
            </p>
          </div>
          <button type="button" className="btn-tool" onClick={onClose} aria-label="Close cropper">
            <X size={17} />
          </button>
        </div>

        <div className="crop-controls">
          <div className="crop-ratios" role="group" aria-label="Crop output mode">
            {CROP_MODES.map((m) => (
              <button
                key={m.value}
                type="button"
                className={cx('crop-btn', cropMode === m.value && 'is-on')}
                aria-pressed={cropMode === m.value}
                onClick={() => setCropMode(m.value)}
              >
                {m.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="btn btn-quiet btn-sm"
            disabled={!isCroppedQuad(quad)}
            onClick={() => setQuad(cloneQuad(DEFAULT_QUAD))}
          >
            <RotateCcw size={14} />
            Reset corners
          </button>
        </div>

        <div className="crop-canvas-stage">
          <div ref={frameRef} className="crop-frame">
            <img src={previewUrl} alt="Adjust 4 crop corners" className="crop-img" draggable={false} />

            <svg
              className="crop-svg"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path d={maskPath} fill="rgba(5, 10, 18, 0.68)" fillRule="evenodd" />

              {gridLines.map((ln) => (
                <line
                  key={ln.key}
                  x1={ln.x1}
                  y1={ln.y1}
                  x2={ln.x2}
                  y2={ln.y2}
                  stroke="rgba(255, 255, 255, 0.36)"
                  strokeWidth="1"
                  vectorEffect="non-scaling-stroke"
                />
              ))}

              <polygon
                points={polyPoints}
                fill="transparent"
                stroke="#ffffff"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
                className="crop-poly-move"
                onPointerDown={(e) => startDrag(e, 'move')}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              />
            </svg>

            {EDGE_DEFS.map((ed) => {
              const mx = ((quad[ed.a].x + quad[ed.b].x) / 2) * 100;
              const my = ((quad[ed.a].y + quad[ed.b].y) / 2) * 100;
              return (
                <button
                  key={ed.key}
                  type="button"
                  className="crop-edge-handle"
                  style={{ left: `${mx}%`, top: `${my}%` }}
                  aria-label={ed.label}
                  onPointerDown={(e) => startDrag(e, ed.key)}
                  onPointerMove={onPointerMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                />
              );
            })}

            {CORNER_KEYS.map((cornerKey) => (
              <button
                key={cornerKey}
                type="button"
                className="crop-corner-handle"
                style={{
                  left: `${quad[cornerKey].x * 100}%`,
                  top: `${quad[cornerKey].y * 100}%`,
                }}
                aria-label={`Drag ${cornerKey} corner`}
                onPointerDown={(e) => startDrag(e, cornerKey)}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              />
            ))}
          </div>
        </div>

        <div className="crop-foot">
          <span className="crop-foot-note">
            {cropMode === 'straighten'
              ? 'Warps tilted documents into a crisp, flat rectangular page.'
              : 'Keeps the exact custom 4-corner polygon cutout.'}
          </span>
          <div className="crop-foot-actions">
            <button type="button" className="btn btn-quiet" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onApply(quad, cropMode)}
            >
              <Check size={16} />
              Apply Crop
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ==========================================================================
   In-App Modals (PDF Password & Keyboard Shortcuts)
   ========================================================================== */

function PasswordModal({ request, isActive, onSubmit, onCancel }) {
  const [value, setValue] = useState('');

  useEffect(() => {
    setValue('');
  }, [request]);

  useEffect(() => {
    if (!request || !isActive) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [request, isActive, onCancel]);

  if (!request) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="pwd-title">
      <form
        className="mini-modal"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(value);
        }}
      >
        <div className="mini-modal-head">
          <div className="mini-modal-title-wrap">
            <span className="mini-modal-icon">
              <Lock size={16} />
            </span>
            <h2 id="pwd-title">Unlock Protected PDF</h2>
          </div>
          <button type="button" className="btn-tool" onClick={onCancel} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="mini-modal-body">
          <p className="hint">
            {request.isRetry
              ? `Incorrect password for "${request.fileName}". Please try again.`
              : `"${request.fileName}" is password-protected. Enter the password locally to unlock it.`}
          </p>
          <div className="input-row">
            <input
              type="password"
              className="input"
              autoFocus
              placeholder="Enter PDF password…"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
        </div>

        <div className="mini-modal-foot">
          <button type="button" className="btn btn-quiet btn-sm" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={!value}>
            Unlock PDF
          </button>
        </div>
      </form>
    </div>
  );
}

function ShortcutsModal({ open, isActive, onClose }) {
  useEffect(() => {
    if (!open || !isActive) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, isActive, onClose]);

  if (!open) return null;

  const items = [
    ['← / → or ↑ / ↓', 'Switch between pages'],
    ['C', 'Open 4-Corner perspective crop'],
    ['R', 'Rotate active page 90°'],
    ['D', 'Duplicate active page'],
    ['Ctrl / ⌘ + V', 'Paste screenshot or image'],
    ['Delete', 'Remove active page'],
  ];

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="kbd-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="mini-modal">
        <div className="mini-modal-head">
          <div className="mini-modal-title-wrap">
            <span className="mini-modal-icon">
              <Keyboard size={16} />
            </span>
            <h2 id="kbd-title">Studio Shortcuts</h2>
          </div>
          <button type="button" className="btn-tool" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="mini-modal-body">
          <div className="shortcut-list">
            {items.map(([keyLabel, desc]) => (
              <div className="shortcut-row" key={keyLabel}>
                <span>{desc}</span>
                <kbd className="kbd">{keyLabel}</kbd>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ==========================================================================
   Presentational components
   ========================================================================== */

function Segmented({ label, options, value, onChange }) {
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div
        className="segmented"
        role="group"
        aria-label={label}
        style={{ '--cols': options.length, '--idx': index }}
      >
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            className={cx('seg', o.value === value && 'is-on')}
            aria-pressed={o.value === value}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function SizeGauge({ estimated, limitBytes, original, pages, isExact, withinBudget }) {
  const scaleMax = Math.max(limitBytes * 1.15, estimated * 1.08, 1);
  const fillPct = clamp((estimated / scaleMax) * 100, 0, 100);
  const limitPct = clamp((limitBytes / scaleMax) * 100, 0, 100);
  const saved =
    original > 0 && estimated > 0 ? Math.max(0, Math.round((1 - estimated / original) * 100)) : null;

  const isOver = estimated > 0 && (estimated > limitBytes || !withinBudget);

  let note = 'Add images or a PDF to preview output size.';
  if (estimated > 0) {
    if (isOver) {
      note = `Cannot fit ${plural(pages, 'page')} under this limit. Raise target or try B&W Crisp filter.`;
    } else {
      note =
        estimated / limitBytes >= 0.85
          ? 'Smart bit-budget tuned to land right under your limit.'
          : `Fits with ${formatBytes(limitBytes - estimated)} headroom — maximum sharpness preserved.`;
    }
  }

  return (
    <div className={cx('gauge', isOver && 'is-over')}>
      <div className="gauge-head">
        <div>
          <span className="gauge-label">{isExact ? 'Final PDF size' : 'Estimated PDF size'}</span>
          <strong className="gauge-value">{estimated > 0 ? formatBytes(estimated) : '—'}</strong>
        </div>
        <span className="gauge-limit-text">
          <i className="gauge-swatch" aria-hidden="true" />
          Target {formatBytes(limitBytes)}
        </span>
      </div>

      <div
        className="gauge-track"
        role="meter"
        aria-label="PDF size"
        aria-valuemin={0}
        aria-valuemax={Math.round(scaleMax)}
        aria-valuenow={Math.round(estimated)}
        aria-valuetext={estimated > 0 ? formatBytes(estimated) : 'No pages yet'}
      >
        <div className="gauge-fill" style={{ width: `${fillPct}%` }} />
        <div className="gauge-limit" style={{ left: `${limitPct}%` }} />
      </div>

      <p className="gauge-note">{note}</p>

      <dl className="gauge-stats">
        <div className="gauge-stat-card">
          <dt>Original</dt>
          <dd>{formatBytes(original)}</dd>
        </div>
        <div className="gauge-stat-card">
          <dt>Saved</dt>
          <dd>{saved !== null ? `${saved}%` : '—'}</dd>
        </div>
        <div className="gauge-stat-card">
          <dt>Pages</dt>
          <dd>{pages}</dd>
        </div>
      </dl>
    </div>
  );
}

/* ==========================================================================
   Main component
   ========================================================================== */

export default function FolioPress({ isActive = true, onCountChange, onSwitchToImage }) {
  // UI modals
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [passwordReq, setPasswordReq] = useState(null);
  const passwordResolverRef = useRef(null);

  // Pages (from images or existing PDFs)
  const [images, setImages] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [croppingId, setCroppingId] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragIndex, setDragIndex] = useState(null);
  const [overIndex, setOverIndex] = useState(null);
  const [confirmClear, setConfirmClear] = useState(false);

  // Stage view state
  const [zoom, setZoom] = useState(1);
  const [compareOriginal, setCompareOriginal] = useState(false);

  // PDF import state
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState({ fileName: '', page: 0, total: 0 });

  // Target size & layout controls
  const [targetKb, setTargetKb] = useState(String(DEFAULT_TARGET_KB));
  const [pageFormat, setPageFormat] = useState('a4');
  const [orientation, setOrientation] = useState('auto');
  const [marginStyle, setMarginStyle] = useState('compact');
  const [fitMode, setFitMode] = useState('contain');
  const [showPageNumbers, setShowPageNumbers] = useState(false);
  const [fileName, setFileName] = useState(DEFAULT_FILENAME);

  // Proof + export state
  const [proof, setProof] = useState(null);
  const [isProofBusy, setIsProofBusy] = useState(false);
  const [exported, setExported] = useState(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [notice, setNotice] = useState(null);

  const fileInputRef = useRef(null);
  const imagesRef = useRef(images);
  imagesRef.current = images;
  const fileNameRef = useRef(fileName);
  fileNameRef.current = fileName;
  const isImportingRef = useRef(false);

  /* ---------- Sync count to App.jsx switcher badge ---------- */

  useEffect(() => {
    onCountChange?.(images.length);
  }, [images.length, onCountChange]);

  useEffect(() => {
    if (!isActive) setIsDragging(false);
  }, [isActive]);

  /* ---------- Derived values ---------- */

  const hasImages = images.length > 0;
  const hasPdfPages = useMemo(() => images.some((item) => item.sourceType === 'pdf'), [images]);

  const limitKb = useMemo(
    () => clamp(Math.round(Number(targetKb)) || DEFAULT_TARGET_KB, MIN_TARGET_KB, MAX_TARGET_KB),
    [targetKb]
  );

  const sliderFillPct = useMemo(
    () =>
      `${clamp(
        ((Math.min(limitKb, SLIDER_MAX_KB) - MIN_TARGET_KB) / (SLIDER_MAX_KB - MIN_TARGET_KB)) *
          100,
        0,
        100
      )}%`,
    [limitKb]
  );

  const layoutSettings = useMemo(
    () => ({ pageFormat, orientation, marginStyle, fitMode }),
    [pageFormat, orientation, marginStyle, fitMode]
  );

  const selectedImage = useMemo(
    () => images.find((item) => item.id === selectedId) || images[0] || null,
    [images, selectedId]
  );
  const selectedIndex = selectedImage ? images.findIndex((i) => i.id === selectedImage.id) : -1;
  const croppingImage = useMemo(
    () => images.find((item) => item.id === croppingId) || null,
    [images, croppingId]
  );

  const totalOriginalBytes = useMemo(
    () => images.reduce((sum, item) => sum + (item.sourceBytes ?? item.file.size), 0),
    [images]
  );

  const paper = useMemo(() => {
    if (!selectedImage) return null;
    const layout = getPageLayout(selectedImage, layoutSettings);
    const scale = Math.min(PAPER_MAX_W / layout.pageW, PAPER_MAX_H / layout.pageH);
    return {
      fit: layout.activeFit,
      hasMargin: layout.margin > 0,
      outerStyle: {
        width: `${Math.round(layout.pageW * scale)}px`,
        aspectRatio: `${layout.pageW} / ${layout.pageH}`,
      },
      innerStyle: {
        inset: `${(layout.margin / layout.pageH) * 100}% ${(layout.margin / layout.pageW) * 100}%`,
      },
    };
  }, [selectedImage, layoutSettings]);

  // High-res uncompressed preview only generated when user clicks Compare
  const originalCompareUrl = useMemo(() => {
    if (!compareOriginal || !selectedImage) return null;
    const canvas = buildCroppedCanvas({
      img: selectedImage.img,
      rotation: selectedImage.rotation,
      crop: selectedImage.crop || DEFAULT_QUAD,
      cropMode: selectedImage.cropMode || 'straighten',
      filter: 'original',
      maxDimension: 1200,
    });
    const url = canvas.toDataURL('image/jpeg', 0.95);
    canvas.width = 0;
    canvas.height = 0;
    return url;
  }, [compareOriginal, selectedImage]);

  const exportSignature = useMemo(
    () =>
      JSON.stringify([
        images.map((i) => {
          const q = i.crop || DEFAULT_QUAD;
          const pts = CORNER_KEYS.map((k) => `${q[k].x.toFixed(4)},${q[k].y.toFixed(4)}`).join(';');
          return `${i.id}:${i.rotation}:${i.cropMode || 'straighten'}:${i.filter || 'original'}:${pts}`;
        }),
        limitKb,
        pageFormat,
        orientation,
        marginStyle,
        fitMode,
        showPageNumbers,
      ]),
    [images, limitKb, pageFormat, orientation, marginStyle, fitMode, showPageNumbers]
  );
  const isExactSize = exported?.signature === exportSignature;
  const estimatedBytes = proof ? pdfOverheadBytes(images.length) + proof.bytes * images.length : 0;
  const displayBytes = isExactSize ? exported.bytes : estimatedBytes;

  /* ---------- Lifecycle effects ---------- */

  useEffect(
    () => () => {
      const uniqueUrls = new Set(imagesRef.current.map((item) => item.url));
      uniqueUrls.forEach((url) => URL.revokeObjectURL(url));
    },
    []
  );

  useEffect(() => {
    if (hasImages) import('jspdf').catch(() => {});
  }, [hasImages]);

  useEffect(() => {
    if (notice?.type !== 'success') return undefined;
    const timer = setTimeout(() => setNotice(null), 9000);
    return () => clearTimeout(timer);
  }, [notice]);

  /* ---------- Password modal promise bridge ---------- */

  const askPdfPassword = useCallback((pdfName, isRetry) => {
    return new Promise((resolve) => {
      passwordResolverRef.current = resolve;
      setPasswordReq({ fileName: pdfName, isRetry });
    });
  }, []);

  const handlePasswordSubmit = (pwd) => {
    const resolve = passwordResolverRef.current;
    passwordResolverRef.current = null;
    setPasswordReq(null);
    resolve?.(pwd);
  };

  const handlePasswordCancel = useCallback(() => {
    const resolve = passwordResolverRef.current;
    passwordResolverRef.current = null;
    setPasswordReq(null);
    resolve?.(null);
  }, []);

  /* ---------- Adding / editing pages ---------- */

  const handleFilesAdded = useCallback(
    async (fileList) => {
      if (isImportingRef.current) return;

      setNotice(null);
      const incoming = Array.from(fileList || []);
      const supported = incoming.filter((f) => isAcceptedImageFile(f) || isAcceptedPdfFile(f));

      if (supported.length === 0) {
        setNotice({
          type: 'error',
          text: 'Unsupported file format. Please add JPG, PNG, WebP images or PDF files.',
        });
        return;
      }

      const wasEmpty = imagesRef.current.length === 0;
      const hasIncomingPdf = supported.some(isAcceptedPdfFile);
      const loaded = [];
      let failedCount = incoming.length - supported.length;
      let passwordCancelledCount = 0;
      let importedPdfFiles = 0;
      let firstPdfName = null;
      let lastPdfError = '';

      if (hasIncomingPdf) {
        isImportingRef.current = true;
        setIsImporting(true);
      }

      try {
        for (const file of supported) {
          if (isAcceptedPdfFile(file)) {
            setImportProgress({ fileName: file.name, page: 0, total: 0 });
            try {
              const pdfPages = await extractPdfPages(
                file,
                (page, total) => setImportProgress({ fileName: file.name, page, total }),
                askPdfPassword
              );
              loaded.push(...pdfPages);
              importedPdfFiles += 1;
              if (!firstPdfName) firstPdfName = file.name;
            } catch (err) {
              console.error('PDF import error:', err);
              if (err?.name === 'PasswordCancelledError') {
                passwordCancelledCount += 1;
              } else {
                failedCount += 1;
                lastPdfError = err?.message || String(err);
              }
            }
          } else {
            const url = URL.createObjectURL(file);
            try {
              const img = await loadImage(url);
              loaded.push({
                id: uid(),
                file,
                sourceBytes: file.size,
                sourceType: 'image',
                name: file.name,
                url,
                thumbUrl: null,
                img,
                width: img.naturalWidth,
                height: img.naturalHeight,
                rotation: 0,
                crop: cloneQuad(DEFAULT_QUAD),
                cropMode: 'straighten',
                filter: 'original',
              });
            } catch {
              URL.revokeObjectURL(url);
              failedCount += 1;
            }
          }
        }
      } finally {
        isImportingRef.current = false;
        setIsImporting(false);
        setImportProgress({ fileName: '', page: 0, total: 0 });
      }

      if (loaded.length > 0) {
        setImages((prev) => [...prev, ...loaded]);
        setSelectedId((curr) => curr || loaded[0].id);
        setConfirmClear(false);

        if (wasEmpty && importedPdfFiles > 0) {
          setPageFormat('fit');
          if (
            importedPdfFiles === 1 &&
            supported.length === 1 &&
            fileNameRef.current === DEFAULT_FILENAME
          ) {
            const cleanBase = firstPdfName.replace(/\.pdf$/i, '');
            setFileName(`${cleanBase}-compressed`);
          }
        }
      }

      if (failedCount > 0) {
        setNotice({
          type: 'warning',
          text: lastPdfError
            ? `Could not read PDF: ${lastPdfError}`
            : `${plural(failedCount, 'file')} couldn’t be added. Only readable JPG, PNG, WebP and PDF files work.`,
        });
      } else if (passwordCancelledCount > 0 && loaded.length === 0) {
        setNotice({
          type: 'warning',
          text: 'PDF password prompt was cancelled. Try uploading again when ready.',
        });
      }
    },
    [askPdfPassword]
  );

  // Paste screenshots or copied images straight from clipboard (only when isActive)
  useEffect(() => {
    if (!isActive) return undefined;

    const onPaste = (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      const files = Array.from(e.clipboardData?.files || []);
      if (files.length > 0) handleFilesAdded(files);
    };

    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [isActive, handleFilesAdded]);

  const rotateImage = useCallback((id) => {
    setImages((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const nextRotation = (item.rotation + 90) % 360;
        const nextCrop = isCroppedQuad(item.crop)
          ? rotateQuadCw(item.crop)
          : cloneQuad(DEFAULT_QUAD);
        return {
          ...item,
          rotation: nextRotation,
          crop: nextCrop,
          thumbUrl: makeThumbDataUrl(item.img, nextRotation, nextCrop, item.cropMode, item.filter),
        };
      })
    );
  }, []);

  const rotateAllPages = () => {
    setImages((prev) =>
      prev.map((item) => {
        const nextRotation = (item.rotation + 90) % 360;
        const nextCrop = isCroppedQuad(item.crop)
          ? rotateQuadCw(item.crop)
          : cloneQuad(DEFAULT_QUAD);
        return {
          ...item,
          rotation: nextRotation,
          crop: nextCrop,
          thumbUrl: makeThumbDataUrl(item.img, nextRotation, nextCrop, item.cropMode, item.filter),
        };
      })
    );
  };

  const reverseAllPages = () => {
    setImages((prev) => [...prev].reverse());
  };

  const duplicateImage = useCallback((id) => {
    setImages((prev) => {
      const idx = prev.findIndex((i) => i.id === id);
      if (idx === -1) return prev;
      const src = prev[idx];
      const copy = {
        ...src,
        id: uid(),
        name: `${src.name} (copy)`,
        crop: cloneQuad(src.crop || DEFAULT_QUAD),
      };
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      setSelectedId(copy.id);
      return next;
    });
  }, []);

  const setItemFilter = (id, filter) => {
    setImages((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        return {
          ...item,
          filter,
          thumbUrl: makeThumbDataUrl(item.img, item.rotation, item.crop, item.cropMode, filter),
        };
      })
    );
  };

  const applyFilterToAll = (filter) => {
    setImages((prev) =>
      prev.map((item) => ({
        ...item,
        filter,
        thumbUrl: makeThumbDataUrl(item.img, item.rotation, item.crop, item.cropMode, filter),
      }))
    );
  };

  const applyCrop = (id, nextQuad, nextCropMode) => {
    setImages((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        return {
          ...item,
          crop: cloneQuad(nextQuad),
          cropMode: nextCropMode,
          thumbUrl: makeThumbDataUrl(
            item.img,
            item.rotation,
            nextQuad,
            nextCropMode,
            item.filter || 'original'
          ),
        };
      })
    );
    setCroppingId(null);
  };

  const reorder = useCallback((from, to) => {
    setImages((prev) => {
      if (from === to || to < 0 || to >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(from, 1);
      copy.splice(to, 0, moved);
      return copy;
    });
  }, []);

  const removeImage = useCallback(
    (id) => {
      const index = imagesRef.current.findIndex((item) => item.id === id);
      if (index === -1) return;
      const target = imagesRef.current[index];
      const remaining = imagesRef.current.filter((item) => item.id !== id);
      // Only revoke object URL if no duplicated page still uses it
      if (!remaining.some((item) => item.url === target.url)) {
        URL.revokeObjectURL(target.url);
      }
      setImages(remaining);
      if (croppingId === id) setCroppingId(null);
      if (remaining.length === 0) {
        setSelectedId(null);
        setExported(null);
        setConfirmClear(false);
        setCompareOriginal(false);
      } else if (selectedImage?.id === id) {
        setSelectedId((remaining[index] || remaining[index - 1] || null)?.id ?? null);
      }
    },
    [croppingId, selectedImage?.id]
  );

  const clearAllImages = () => {
    const uniqueUrls = new Set(images.map((item) => item.url));
    uniqueUrls.forEach((url) => URL.revokeObjectURL(url));
    setImages([]);
    setSelectedId(null);
    setCroppingId(null);
    setProof(null);
    setExported(null);
    setConfirmClear(false);
    setCompareOriginal(false);
    setZoom(1);
    setNotice(null);
    setFileName(DEFAULT_FILENAME);
    setPageFormat('a4');
  };

  /* ---------- Keyboard shortcuts (only when isActive) ---------- */

  useEffect(() => {
    if (!isActive) return undefined;

    const onKeyDown = (e) => {
      if (!selectedImage || croppingId || passwordReq || showShortcuts) return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        if (selectedIndex > 0) {
          e.preventDefault();
          setSelectedId(images[selectedIndex - 1].id);
        }
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        if (selectedIndex < images.length - 1) {
          e.preventDefault();
          setSelectedId(images[selectedIndex + 1].id);
        }
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        rotateImage(selectedImage.id);
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        setCroppingId(selectedImage.id);
      } else if (e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        duplicateImage(selectedImage.id);
      } else if (e.key === 'Delete') {
        e.preventDefault();
        removeImage(selectedImage.id);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isActive,
    selectedImage,
    selectedIndex,
    images,
    croppingId,
    passwordReq,
    showShortcuts,
    rotateImage,
    duplicateImage,
    removeImage,
  ]);

  /* ---------- Live proof ---------- */

  useEffect(() => {
    if (!selectedImage) {
      setProof(null);
      setIsProofBusy(false);
      return undefined;
    }

    let cancelled = false;
    setIsProofBusy(true);

    const timer = setTimeout(() => {
      try {
        const layout = getPageLayout(selectedImage, layoutSettings);
        const pageCount = Math.max(1, images.length);
        const budgetBytes = Math.max(
          MIN_PAGE_BUDGET,
          Math.floor((limitKb * 1024 - pdfOverheadBytes(pageCount)) / pageCount)
        );
        const rendered = renderPage({
          item: selectedImage,
          layout,
          budgetBytes,
        });
        if (!cancelled) {
          setProof({
            url: rendered.dataUrl,
            bytes: rendered.byteSize,
            withinBudget: rendered.withinBudget,
          });
        }
      } catch {
        /* ignore transient render errors */
      } finally {
        if (!cancelled) setIsProofBusy(false);
      }
    }, 160);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [selectedImage, images.length, limitKb, layoutSettings]);

  /* ---------- Export ---------- */

  const handleExportPdf = async () => {
    if (images.length === 0 || isGenerating || isImporting) return;

    const total = images.length;
    setIsGenerating(true);
    setNotice(null);
    setProgress({ done: 0, total });

    try {
      const { jsPDF } = await import('jspdf');

      const safeName = (fileName.trim() || DEFAULT_FILENAME)
        .replace(/\.pdf$/i, '')
        .replace(/[\\/:*?"<>|]+/g, '-');
      const finalName = `${safeName}.pdf`;

      const totalBudget = Math.max(0, limitKb * 1024 - pdfOverheadBytes(total));
      let spent = 0;
      let doc = null;

      for (let i = 0; i < total; i += 1) {
        setProgress({ done: i, total });
        await pause();

        const item = images[i];
        const layout = getPageLayout(item, layoutSettings);
        const budgetBytes = Math.max(
          MIN_PAGE_BUDGET,
          Math.floor((totalBudget - spent) / (total - i))
        );

        const rendered = renderPage({
          item,
          layout,
          budgetBytes,
        });
        spent += rendered.byteSize;

        const pdfOrient = layout.pageW > layout.pageH ? 'l' : 'p';
        if (i === 0) {
          doc = new jsPDF({
            orientation: pdfOrient,
            unit: 'mm',
            format: [layout.pageW, layout.pageH],
            compress: true,
          });
          doc.setProperties({ title: safeName, creator: 'FolioPress Studio' });
        } else {
          doc.addPage([layout.pageW, layout.pageH], pdfOrient);
        }

        let drawW = layout.availW;
        let drawH = layout.availH;
        let x = layout.margin;
        let y = layout.margin;

        if (layout.activeFit === 'contain') {
          const imgRatio = rendered.width / rendered.height;
          if (imgRatio > layout.printableRatio) {
            drawH = layout.availW / imgRatio;
            y = layout.margin + (layout.availH - drawH) / 2;
          } else {
            drawW = layout.availH * imgRatio;
            x = layout.margin + (layout.availW - drawW) / 2;
          }
        }

        doc.addImage(rendered.dataUrl, 'JPEG', x, y, drawW, drawH, undefined, 'FAST');

        if (showPageNumbers) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8.5);
          doc.setTextColor(110, 120, 134);
          doc.text(`${i + 1} / ${total}`, layout.pageW / 2, layout.pageH - 4.2, {
            align: 'center',
          });
        }
      }

      setProgress({ done: total, total });
      const pdfBlob = doc.output('blob');
      const downloadUrl = URL.createObjectURL(pdfBlob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = finalName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(downloadUrl), 5000);

      setExported({ bytes: pdfBlob.size, signature: exportSignature });

      const overLimit = pdfBlob.size > limitKb * 1024;
      setNotice(
        overLimit
          ? {
              type: 'warning',
              text: `Downloaded ${finalName} at ${formatBytes(pdfBlob.size)}, over your ${formatBytes(
                limitKb * 1024
              )} limit. Try B&W Crisp filter or raise the limit.`,
            }
          : {
              type: 'success',
              text: `Downloaded ${finalName}: ${formatBytes(pdfBlob.size)} (${plural(total, 'page')}).`,
            }
      );
    } catch (err) {
      setNotice({
        type: 'error',
        text: err?.message || 'Could not build the PDF. Re-add your files and try again.',
      });
    } finally {
      setIsGenerating(false);
    }
  };

  /* ---------- Drag & drop ---------- */

  const onStageDragOver = (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    setIsDragging(true);
  };
  const onStageDragLeave = (e) => {
    if (!e.currentTarget.contains(e.relatedTarget)) setIsDragging(false);
  };
  const onStageDrop = (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    setIsDragging(false);
    handleFilesAdded(e.dataTransfer.files);
  };

  const resetRowDrag = () => {
    setDragIndex(null);
    setOverIndex(null);
  };

  const progressPct = progress.total ? (progress.done / progress.total) * 100 : 0;
  const NoticeIcon =
    notice?.type === 'error' ? AlertCircle : notice?.type === 'warning' ? AlertTriangle : Check;
  const selectedIsCropped = selectedImage ? isCroppedQuad(selectedImage.crop) : false;
  const activeFilter = selectedImage?.filter || 'original';
  const noticeMessage = notice && (
    <div
      className={cx('notice', `notice--${notice.type}`)}
      role={notice.type === 'error' ? 'alert' : 'status'}
    >
      <NoticeIcon size={16} className="notice-icon" />
      <span>{notice.text}</span>
      <button
        type="button"
        className="notice-close"
        aria-label="Dismiss message"
        onClick={() => setNotice(null)}
      >
        <X size={14} />
      </button>
    </div>
  );

  /* ---------- Render ---------- */

  return (
    <div className="app" data-theme="light">
      <main
        className={cx('workspace', !hasImages && 'workspace--empty')}
        onDragOver={onStageDragOver}
        onDragLeave={onStageDragLeave}
        onDrop={onStageDrop}
      >
        <div className="container">
          <div className={cx('intro', hasImages && 'intro--compact')}>
            {!hasImages ? (
              <>
                <h1>
                  Image to PDF & Exact-<span>Size Compressor</span>
                </h1>
                <p>
                  Merge JPG, PNG & WebP images into a crisp PDF—or shrink any PDF under exact
                  limits like 100 KB or 200 KB. Perspective-crop, enhance scans, reorder and preview
                  before downloading.
                </p>
              </>
            ) : (
              <div className="intro-compact-row">
                <div>
                  <h1>FolioPress Studio</h1>
                  <p>
                    {plural(images.length, 'page')} loaded · Processing stays private on your
                    device.
                  </p>
                </div>
                <div className="intro-compact-actions">
                  <span className="trust-pill">
                    <ShieldCheck size={14} />
                    Offline-ready · Ctrl+V to paste
                  </span>
                  <button
                    type="button"
                    className="btn-tool"
                    onClick={() => setShowShortcuts(true)}
                    title="View keyboard shortcuts"
                    aria-label="Keyboard shortcuts"
                  >
                    <Keyboard size={15} />
                    <span className="tool-label">Shortcuts</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
            multiple
            className="hidden-input"
            onChange={(e) => {
              handleFilesAdded(e.target.files);
              e.target.value = '';
            }}
          />

          <div className={cx('studio', !hasImages && 'studio--empty')}>
            {isDragging && hasImages && (
              <div className="drop-veil">
                <span>Drop images or PDFs to append pages</span>
              </div>
            )}

            {!hasImages ? (
              <>
              <div
                className={cx('dropzone', isDragging && 'is-over')}
                role="button"
                tabIndex={0}
                onClick={() => !isImporting && fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (!isImporting && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
              >
                <div className="dz-stack" aria-hidden="true">
                  <span className="dz-sheet" />
                  <span className="dz-sheet" />
                  <span className="dz-sheet">
                    {isImporting ? <Loader2 size={28} className="spin" /> : <FileText size={28} />}
                  </span>
                </div>
                {isImporting ? (
                  <>
                    <h2>Importing PDF pages…</h2>
                    <p>
                      {importProgress.total > 0
                        ? `Rendering page ${importProgress.page} of ${importProgress.total} from ${importProgress.fileName}`
                        : `Opening ${importProgress.fileName || 'PDF'}…`}
                    </p>
                  </>
                ) : (
                  <>
                    <h2>Drop images or a PDF here</h2>
                    <p>
                      Drag files, click to browse, or press <kbd className="kbd">Ctrl + V</kbd> to
                      paste a screenshot directly into your workspace.
                    </p>
                    <span className="btn btn-primary">Choose Images or PDF</span>
                    <div className="dz-formats" aria-hidden="true">
                      <span className="dz-format-tag">PDF</span>
                      <span className="dz-format-tag">JPG</span>
                      <span className="dz-format-tag">PNG</span>
                      <span className="dz-format-tag">WebP</span>
                    </div>
                  </>
                )}
              </div>
              {noticeMessage && <div className="upload-notice">{noticeMessage}</div>}
              </>
            ) : (
              <>
                {/* Pages Panel */}
                <section className="panel pages-panel" aria-label="Pages">
                  <div className="panel-head">
                    <h2 className="panel-title">
                      Pages <span className="count-chip">{images.length}</span>
                    </h2>
                    <button
                      type="button"
                      className="btn btn-soft btn-sm"
                      disabled={isImporting}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {isImporting ? (
                        <>
                          <Loader2 size={14} className="spin" />
                          {importProgress.total > 0
                            ? `${importProgress.page}/${importProgress.total}`
                            : 'Loading'}
                        </>
                      ) : (
                        <>
                          <ImagePlus size={14} />
                          Add
                        </>
                      )}
                    </button>
                  </div>

                  {/* Quick Bulk Actions */}
                  {images.length > 1 && (
                    <div className="bulk-bar">
                      <button
                        type="button"
                        className="bulk-btn"
                        onClick={rotateAllPages}
                        title="Rotate every page 90° clockwise"
                      >
                        <RotateCw size={13} />
                        Rotate all
                      </button>
                      <button
                        type="button"
                        className="bulk-btn"
                        onClick={reverseAllPages}
                        title="Reverse page order"
                      >
                        <ArrowUpDown size={13} />
                        Reverse
                      </button>
                    </div>
                  )}

                  <ul className="page-list">
                    {images.map((item, idx) => {
                      const active = selectedImage?.id === item.id;
                      const cropped = isCroppedQuad(item.crop);
                      const hasFilter = item.filter && item.filter !== 'original';
                      const { effW, effH } = getEffectiveDimensions(item);
                      return (
                        <li
                          key={item.id}
                          className={cx(
                            'page-row',
                            active && 'is-active',
                            dragIndex === idx && 'is-dragging',
                            overIndex === idx &&
                              dragIndex !== null &&
                              dragIndex !== idx &&
                              'is-drop-target'
                          )}
                          draggable
                          onDragStart={(e) => {
                            setDragIndex(idx);
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', item.id);
                          }}
                          onDragOver={(e) => {
                            if (dragIndex === null) return;
                            e.preventDefault();
                            e.stopPropagation();
                            setOverIndex(idx);
                          }}
                          onDrop={(e) => {
                            if (dragIndex === null) return;
                            e.preventDefault();
                            e.stopPropagation();
                            reorder(dragIndex, idx);
                            resetRowDrag();
                          }}
                          onDragEnd={resetRowDrag}
                        >
                          <div
                            className="page-select"
                            role="button"
                            tabIndex={0}
                            aria-current={active ? 'true' : undefined}
                            onClick={() => setSelectedId(item.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setSelectedId(item.id);
                              }
                            }}
                          >
                            <span className="page-grip" aria-hidden="true">
                              <GripVertical size={15} />
                            </span>
                            <span className="page-thumb">
                              <img
                                src={item.thumbUrl || item.url}
                                alt=""
                                loading="lazy"
                                style={
                                  item.thumbUrl
                                    ? undefined
                                    : { transform: `rotate(${item.rotation}deg)` }
                                }
                              />
                              {(cropped || hasFilter) && <i className="page-thumb-badge" />}
                            </span>
                            <span className="page-text">
                              <span className="page-name" title={item.name}>
                                {item.name}
                              </span>
                              <span className="page-meta">
                                {item.sourceType === 'pdf' ? 'PDF · ' : ''}
                                {effW}×{effH} · {formatBytes(item.sourceBytes ?? item.file.size)}
                                {hasFilter ? ` · ${item.filter.toUpperCase()}` : ''}
                              </span>
                            </span>
                            <span className="page-index">{idx + 1}</span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>

                  <div className="panel-foot">
                    <span className="foot-total">Total {formatBytes(totalOriginalBytes)}</span>
                    {confirmClear ? (
                      <div className="confirm" role="group" aria-label="Confirm clearing all pages">
                        <span>Clear all?</span>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={clearAllImages}
                        >
                          Yes
                        </button>
                        <button
                          type="button"
                          className="btn btn-quiet btn-sm"
                          onClick={() => setConfirmClear(false)}
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-quiet btn-sm"
                        onClick={() => setConfirmClear(true)}
                      >
                        Clear all
                      </button>
                    )}
                  </div>
                </section>

                {/* Center Stage: Preview + Scan Filters + Size Gauge */}
                <section className="stage" aria-label="Page preview">
                  <div className="stage-toolbar">
                    <div className="stage-title">
                      <strong>
                        Page {selectedIndex + 1} / {images.length}
                      </strong>
                      <span className="stage-sub">
                        {PAGE_FORMATS[pageFormat].label} ·{' '}
                        {pageFormat === 'fit' ? 'no margins' : MARGIN_PHRASE[marginStyle]}
                      </span>
                    </div>

                    <div className="toolbar-actions">
                      <button
                        type="button"
                        className={cx('btn-tool', selectedIsCropped && 'btn-tool--active')}
                        onClick={() => setCroppingId(selectedImage.id)}
                        title="4-Corner crop (C)"
                      >
                        <Crop size={15} />
                        <span className="tool-label">
                          {selectedIsCropped ? 'Cropped' : 'Crop'}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="btn-tool"
                        onClick={() => rotateImage(selectedImage.id)}
                        title="Rotate 90° (R)"
                      >
                        <RotateCw size={15} />
                        <span className="tool-label">Rotate</span>
                      </button>
                      <button
                        type="button"
                        className="btn-tool"
                        onClick={() => duplicateImage(selectedImage.id)}
                        title="Duplicate page (D)"
                        aria-label="Duplicate page"
                      >
                        <Copy size={15} />
                      </button>
                      <button
                        type="button"
                        className={cx('btn-tool', compareOriginal && 'btn-tool--active')}
                        onClick={() => setCompareOriginal((v) => !v)}
                        title="Compare original vs compressed"
                      >
                        <Eye size={15} />
                        <span className="tool-label">
                          {compareOriginal ? 'Original' : 'Compare'}
                        </span>
                      </button>

                      <span className="toolbar-sep" aria-hidden="true" />

                      <button
                        type="button"
                        className="btn-tool"
                        disabled={selectedIndex <= 0}
                        onClick={() => reorder(selectedIndex, selectedIndex - 1)}
                        title="Move page up"
                        aria-label="Move page up"
                      >
                        <ArrowUp size={15} />
                      </button>
                      <button
                        type="button"
                        className="btn-tool"
                        disabled={selectedIndex >= images.length - 1}
                        onClick={() => reorder(selectedIndex, selectedIndex + 1)}
                        title="Move page down"
                        aria-label="Move page down"
                      >
                        <ArrowDown size={15} />
                      </button>
                      <button
                        type="button"
                        className="btn-tool btn-tool--danger"
                        onClick={() => removeImage(selectedImage.id)}
                        title="Remove page (Del)"
                        aria-label="Remove page"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>

                  {/* Document Enhancement Filter & Zoom Subbar */}
                  <div className="stage-subbar">
                    <div className="filter-pills" role="group" aria-label="Document scan filter">
                      {FILTER_OPTIONS.map((f) => (
                        <button
                          key={f.value}
                          type="button"
                          className={cx('filter-pill', activeFilter === f.value && 'is-on')}
                          aria-pressed={activeFilter === f.value}
                          onClick={() => setItemFilter(selectedImage.id, f.value)}
                        >
                          {f.label}
                        </button>
                      ))}
                      {images.length > 1 && (
                        <button
                          type="button"
                          className="filter-apply-all"
                          onClick={() => applyFilterToAll(activeFilter)}
                          title="Apply current filter to all pages"
                        >
                          Apply to all
                        </button>
                      )}
                    </div>

                    <div className="zoom-controls">
                      <button
                        type="button"
                        className="btn-tool btn-tool--mini"
                        disabled={zoom <= 0.75}
                        onClick={() =>
                          setZoom((z) => clamp(Number((z - 0.25).toFixed(2)), 0.75, 1.75))
                        }
                        aria-label="Zoom out"
                      >
                        <ZoomOut size={14} />
                      </button>
                      <span className="zoom-val">{Math.round(zoom * 100)}%</span>
                      <button
                        type="button"
                        className="btn-tool btn-tool--mini"
                        disabled={zoom >= 1.75}
                        onClick={() =>
                          setZoom((z) => clamp(Number((z + 0.25).toFixed(2)), 0.75, 1.75))
                        }
                        aria-label="Zoom in"
                      >
                        <ZoomIn size={14} />
                      </button>
                    </div>
                  </div>

                  <div className="desk">
                    {compareOriginal && (
                      <span className="paper-compare-badge">
                        Showing Uncompressed Original ·{' '}
                        {formatBytes(selectedImage.sourceBytes ?? selectedImage.file.size)}
                      </span>
                    )}

                    {paper && (
                      <div
                        className="paper-wrap"
                        style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
                      >
                        <div className="paper" style={paper.outerStyle}>
                          <div
                            className={cx('paper-content', paper.hasMargin && 'has-margin')}
                            style={paper.innerStyle}
                          >
                            {(compareOriginal ? originalCompareUrl : proof?.url) && (
                              <img
                                src={compareOriginal ? originalCompareUrl : proof.url}
                                alt={
                                  compareOriginal
                                    ? 'Original uncompressed preview'
                                    : 'Compressed preview of the selected page'
                                }
                                style={{ objectFit: paper.fit }}
                              />
                            )}
                          </div>
                          {showPageNumbers && (
                            <span className="paper-page-num">
                              {selectedIndex + 1} / {images.length}
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    {(isProofBusy || isImporting) && (
                      <span className="paper-busy" role="status">
                        <Loader2 size={14} className="spin" />
                        {isImporting
                          ? importProgress.total > 0
                            ? `Importing PDF page ${importProgress.page} of ${importProgress.total}`
                            : 'Opening PDF…'
                          : 'Optimizing preview…'}
                      </span>
                    )}
                  </div>

                  <SizeGauge
                    estimated={displayBytes}
                    limitBytes={limitKb * 1024}
                    original={totalOriginalBytes}
                    pages={images.length}
                    isExact={isExactSize}
                    withinBudget={proof ? proof.withinBudget : true}
                  />
                </section>
              </>
            )}

            {hasImages && (
              <>
                {/* Right Settings Panel */}
                <aside className="panel settings" aria-label="Export settings">
              <div className="settings-body">
                <section className="group">
                  <div className="field">
                    <div className="field-row">
                      <label className="field-label" htmlFor="target-kb-input">
                        Maximum PDF Size
                      </label>
                      <span className="field-value">{formatBytes(limitKb * 1024)}</span>
                    </div>

                    <div className="chips">
                      {TARGET_PRESETS_KB.map((kb) => (
                        <button
                          key={kb}
                          type="button"
                          className={cx('chip', limitKb === kb && 'is-on')}
                          aria-pressed={limitKb === kb}
                          onClick={() => setTargetKb(String(kb))}
                        >
                          {kb >= 1024 ? `${kb / 1024} MB` : `${kb} KB`}
                        </button>
                      ))}
                    </div>

                    <input
                      type="range"
                      className="range"
                      aria-label="Target size slider"
                      min={MIN_TARGET_KB}
                      max={SLIDER_MAX_KB}
                      step={25}
                      value={Math.min(limitKb, SLIDER_MAX_KB)}
                      style={{ '--fill': sliderFillPct }}
                      onChange={(e) => setTargetKb(e.target.value)}
                    />

                    <div className="input-row">
                      <input
                        id="target-kb-input"
                        type="number"
                        inputMode="numeric"
                        min={MIN_TARGET_KB}
                        max={MAX_TARGET_KB}
                        step={10}
                        className="input"
                        value={targetKb}
                        onChange={(e) => setTargetKb(e.target.value)}
                        onBlur={() => setTargetKb(String(limitKb))}
                      />
                      <span className="input-unit">KB</span>
                    </div>
                    <p className="hint">
                      Binary-search engine balances resolution & JPEG quality per page to stay
                      strictly under your limit.
                    </p>
                  </div>
                </section>

                <section className="group">
                  <Segmented
                    label="Page Format"
                    options={FORMAT_OPTIONS}
                    value={pageFormat}
                    onChange={setPageFormat}
                  />

                  {pageFormat === 'fit' ? (
                    <p className="hint">
                      Matches each page’s exact aspect ratio with zero extra whitespace.
                    </p>
                  ) : (
                    <>
                      <Segmented
                        label="Orientation"
                        options={ORIENTATION_OPTIONS}
                        value={orientation}
                        onChange={setOrientation}
                      />
                      <Segmented
                        label="Margins"
                        options={MARGIN_OPTIONS}
                        value={marginStyle}
                        onChange={setMarginStyle}
                      />
                      <Segmented
                        label="Image Fit"
                        options={FIT_OPTIONS}
                        value={fitMode}
                        onChange={setFitMode}
                      />
                    </>
                  )}

                  <label className="toggle-row">
                    <span className="toggle-copy">
                      <Hash size={14} />
                      <span>Add footer page numbers</span>
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={showPageNumbers}
                      className={cx('toggle-switch', showPageNumbers && 'is-on')}
                      onClick={() => setShowPageNumbers((v) => !v)}
                    >
                      <span />
                    </button>
                  </label>
                </section>

                <section className="group">
                  <div className="field">
                    <label className="field-label" htmlFor="pdf-filename">
                      Output File Name
                    </label>
                    <div className="input-row">
                      <input
                        id="pdf-filename"
                        type="text"
                        className="input"
                        value={fileName}
                        onChange={(e) => setFileName(e.target.value)}
                        placeholder={DEFAULT_FILENAME}
                      />
                      <span className="input-unit">.pdf</span>
                    </div>
                  </div>
                </section>
              </div>

              <div className="settings-foot">
                <button
                  type="button"
                  className="btn btn-primary btn-export"
                  disabled={!hasImages || isGenerating || isImporting}
                  onClick={handleExportPdf}
                >
                  {isGenerating ? (
                    <>
                      <Loader2 size={18} className="spin" />
                      Building {Math.min(progress.done + 1, progress.total)} / {progress.total}
                    </>
                  ) : hasPdfPages ? (
                    <>
                      <FileText size={18} />
                      Download Compressed PDF ({plural(images.length, 'page')})
                    </>
                  ) : (
                    <>
                      <Download size={18} />
                      Export PDF{hasImages ? ` (${plural(images.length, 'page')})` : ''}
                    </>
                  )}
                </button>

                {isGenerating && (
                  <div
                    className="progress"
                    role="progressbar"
                    aria-label="Building PDF"
                    aria-valuemin={0}
                    aria-valuemax={progress.total}
                    aria-valuenow={progress.done}
                  >
                    <span style={{ width: `${progressPct}%` }} />
                  </div>
                )}

                  {noticeMessage}
                </div>
              </aside>
              </>
            )}
          </div>
        </div>
      </main>

      {croppingImage && (
        <CropModal
          item={croppingImage}
          isActive={isActive}
          onApply={(nextQuad, nextCropMode) => applyCrop(croppingImage.id, nextQuad, nextCropMode)}
          onClose={() => setCroppingId(null)}
        />
      )}

      <PasswordModal
        request={passwordReq}
        isActive={isActive}
        onSubmit={handlePasswordSubmit}
        onCancel={handlePasswordCancel}
      />

      <ShortcutsModal
        open={showShortcuts}
        isActive={isActive}
        onClose={() => setShowShortcuts(false)}
      />
    </div>
  );
}