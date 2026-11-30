import {
  CAPTURE_RESOLUTION,
  CAPTURE_STEPS,
  type CapturedDraft,
  type CapturedViewFrame,
  type QualityIssue,
  type QualityReport,
} from '../types/album';
import { captureSquareFrameDataUrl } from './mediaCapture';

/** Threshold below which a frame is considered noticeably blurry */
export const MIN_SHARPNESS_SCORE = 35;
/** Minimum contrast (luminance std dev) for meaningful object visibility */
export const MIN_CONTRAST_SCORE = 14;
/** Minimum recommended frames for full 3D photogrammetry */
export const MIN_FRAMES_FOR_3D = 8;
/** Minimum video duration in seconds */
export const MIN_VIDEO_DURATION_SEC = 2.0;

/**
 * Pure 4-neighbor discrete Laplacian variance + luminance std-dev metric
 * on an RGBA pixel buffer (works in browser and Node tests).
 */
export function computeLaplacianSharpness(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): { sharpness: number; contrast: number } {
  if (width < 4 || height < 4 || rgba.length < width * height * 4) {
    return { sharpness: 0, contrast: 0 };
  }

  const totalPixels = width * height;
  const gray = new Float32Array(totalPixels);
  let sum = 0;

  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    const lum = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
    gray[i] = lum;
    sum += lum;
  }

  const mean = sum / totalPixels;
  let lumVarSum = 0;
  for (let i = 0; i < totalPixels; i++) {
    const d = gray[i] - mean;
    lumVarSum += d * d;
  }
  const contrast = Math.sqrt(lumVarSum / totalPixels);

  let lapSum = 0;
  let lapSqSum = 0;
  let count = 0;

  for (let y = 1; y < height - 1; y++) {
    const rowOffset = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = rowOffset + x;
      const lap =
        gray[idx - width] +
        gray[idx + width] +
        gray[idx - 1] +
        gray[idx + 1] -
        4 * gray[idx];
      lapSum += lap;
      lapSqSum += lap * lap;
      count++;
    }
  }

  if (count === 0) return { sharpness: 0, contrast };
  const lapMean = lapSum / count;
  const sharpness = Math.max(0, lapSqSum / count - lapMean * lapMean);

  return {
    sharpness: Math.round(sharpness * 10) / 10,
    contrast: Math.round(contrast * 10) / 10,
  };
}

/**
 * Evaluates frame sharpness and contrast from a DataURL or image element.
 */
export async function measureDataUrlQuality(
  dataUrl: string,
): Promise<{ sharpness: number; contrast: number }> {
  if (typeof document === 'undefined') {
    return { sharpness: 120, contrast: 32 };
  }
  const img = await loadImageElement(dataUrl);
  const sampleSize = 256;
  const canvas = document.createElement('canvas');
  canvas.width = sampleSize;
  canvas.height = sampleSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { sharpness: 120, contrast: 32 };

  ctx.drawImage(img, 0, 0, sampleSize, sampleSize);
  const imageData = ctx.getImageData(0, 0, sampleSize, sampleSize);
  return computeLaplacianSharpness(imageData.data, sampleSize, sampleSize);
}

/**
 * Builds an aggregated QualityReport from measured frame scores (IDEF0 A1/A2).
 */
export function buildQualityReport(
  metrics: Array<{ sharpness: number; contrast: number }>,
  options?: { rawSourceCount?: number; videoDurationSec?: number; require3DMinimum?: boolean },
): QualityReport {
  const issues: QualityIssue[] = [];
  const totalFrames = metrics.length;
  const sourceCount = options?.rawSourceCount ?? totalFrames;

  if (options?.videoDurationSec !== undefined && options.videoDurationSec < MIN_VIDEO_DURATION_SEC) {
    issues.push({
      code: 'video_too_short',
      severity: 'error',
      message: `Видео слишком короткое (${options.videoDurationSec.toFixed(1)} с).`,
      recommendation: 'Запишите плавный обход предмета длительностью от 4 до 20 секунд.',
    });
  }

  if (sourceCount < (options?.require3DMinimum ? MIN_FRAMES_FOR_3D : 3)) {
    issues.push({
      code: 'insufficient_frames',
      severity: sourceCount < 3 ? 'error' : 'warning',
      message: `Недостаточно исходных ракурсов (${sourceCount}).`,
      recommendation:
        'Для качественной 3D-реконструкции нужно минимум 8–12 снимков со всех сторон (круговой обход и вид сверху).',
    });
  }

  const sharpFramesList = metrics.filter((m) => m.sharpness >= MIN_SHARPNESS_SCORE);
  const avgSharpness =
    totalFrames > 0
      ? Math.round((metrics.reduce((acc, m) => acc + m.sharpness, 0) / totalFrames) * 10) / 10
      : 0;
  const avgContrast =
    totalFrames > 0
      ? Math.round((metrics.reduce((acc, m) => acc + m.contrast, 0) / totalFrames) * 10) / 10
      : 0;

  if (totalFrames > 0 && sharpFramesList.length < Math.ceil(totalFrames * 0.5)) {
    issues.push({
      code: 'blurry_frames',
      severity: sharpFramesList.length < 3 ? 'error' : 'warning',
      message: `Обнаружено много смазанных кадров (чётких ${sharpFramesList.length} из ${totalFrames}, резкость ${avgSharpness}).`,
      recommendation: 'Улучшите освещение, зафиксируйте руки или замедлите движение камеры при обходе объекта.',
    });
  }

  if (totalFrames > 0 && avgContrast < MIN_CONTRAST_SCORE) {
    issues.push({
      code: 'low_contrast',
      severity: 'warning',
      message: 'Низкий контраст изображения — объект слабо отделяется от фона.',
      recommendation: 'Снимайте предмет на однотонном контрастном столе при ровном дневном свете.',
    });
  }

  const hasFatal = issues.some((issue) => issue.severity === 'error');
  return {
    ok: !hasFatal,
    totalFrames,
    sharpFrames: sharpFramesList.length,
    averageSharpness: avgSharpness,
    issues,
  };
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Не удалось прочитать изображение'));
    img.src = src;
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Не удалось прочитать файл ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function stripExtension(filename: string): string {
  return filename.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
}

/**
 * Extracts 9 evenly spaced square frames from a user-selected video file (MP4/WebM/MOV)
 * and evaluates frame sharpness & duration per IDEF0 A1/A2.
 */
export async function extractDraftFromVideoFile(
  file: File,
  onProgress?: (pct: number, label: string) => void,
): Promise<CapturedDraft> {
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = objectUrl;

  try {
    await new Promise<void>((resolve, reject) => {
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error('Не удалось декодировать видеофайл. Попробуйте MP4 (H.264) или WebM.'));
      };
      const cleanup = () => {
        video.removeEventListener('loadedmetadata', onLoaded);
        video.removeEventListener('error', onError);
      };
      video.addEventListener('loadedmetadata', onLoaded);
      video.addEventListener('error', onError);
    });

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const stepCount = CAPTURE_STEPS.length;
    const frames: CapturedViewFrame[] = [];
    const metrics: Array<{ sharpness: number; contrast: number }> = [];

    const safeStart = Math.min(0.15, duration * 0.05);
    const safeEnd = Math.max(safeStart + 0.1, duration - Math.min(0.15, duration * 0.05));

    for (let i = 0; i < stepCount; i++) {
      const ratio = stepCount === 1 ? 0 : i / (stepCount - 1);
      const timestamp = duration > 0 ? safeStart + (safeEnd - safeStart) * ratio : 0;

      await seekVideoTo(video, timestamp);
      const dataUrl = captureSquareFrameDataUrl(video, CAPTURE_RESOLUTION);
      const quality = await measureDataUrlQuality(dataUrl);
      const step = CAPTURE_STEPS[i];

      frames.push({
        stepIndex: step.index,
        shortLabel: step.shortLabel,
        yawDeg: step.yawDeg,
        tiltDeg: step.tiltDeg,
        dataUrl,
        sharpness: quality.sharpness,
      });
      metrics.push(quality);

      onProgress?.(
        Math.round(((i + 1) / stepCount) * 100),
        `Извлечение и проверка кадров: ${i + 1} из ${stepCount}`,
      );
    }

    const qualityReport = buildQualityReport(metrics, {
      rawSourceCount: duration >= MIN_VIDEO_DURATION_SEC ? Math.max(stepCount, Math.round(duration * 2)) : stepCount,
      videoDurationSec: duration,
      require3DMinimum: true,
    });

    return {
      frames,
      coverUrl: frames[0]?.dataUrl ?? '',
      source: 'video',
      accentHex: '#D96B43',
      rawVideoFile: file,
      qualityReport,
      suggestedTitle: stripExtension(file.name),
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function seekVideoTo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve) => {
    if (Math.abs(video.currentTime - timeSec) < 0.02 && video.readyState >= 2) {
      resolve();
      return;
    }
    const timer = window.setTimeout(() => {
      video.removeEventListener('seeked', onSeeked);
      resolve();
    }, 1800);

    const onSeeked = () => {
      window.clearTimeout(timer);
      video.removeEventListener('seeked', onSeeked);
      resolve();
    };
    video.addEventListener('seeked', onSeeked);
    video.currentTime = Math.max(0, timeSec);
  });
}

/**
 * Normalizes a batch of user-selected photos into 9 showcase frames + preserves
 * raw files for full 3D photogrammetry on the backend.
 */
export async function prepareDraftFromPhotoFiles(
  files: File[],
  onProgress?: (pct: number, label: string) => void,
): Promise<CapturedDraft> {
  const imageFiles = files.filter((f) => f.type.startsWith('image/'));
  if (imageFiles.length === 0) {
    throw new Error('Выберите хотя бы одно изображение (JPG, PNG или WebP).');
  }

  const normalizedSources: Array<{ dataUrl: string; sharpness: number; contrast: number }> = [];

  for (let i = 0; i < imageFiles.length; i++) {
    const rawUrl = await readFileAsDataUrl(imageFiles[i]);
    const img = await loadImageElement(rawUrl);
    const dataUrl = captureSquareFrameDataUrl(img, CAPTURE_RESOLUTION);
    const quality = await measureDataUrlQuality(dataUrl);
    normalizedSources.push({ dataUrl, ...quality });

    onProgress?.(
      Math.round(((i + 1) / imageFiles.length) * 100),
      `Проверка резкости фото: ${i + 1} из ${imageFiles.length}`,
    );
  }

  // Map uploaded photos evenly into the 9 standard showcase view slots
  const frames: CapturedViewFrame[] = CAPTURE_STEPS.map((step, slotIdx) => {
    const srcIndex =
      normalizedSources.length === 1
        ? 0
        : Math.min(
            normalizedSources.length - 1,
            Math.round((slotIdx / (CAPTURE_STEPS.length - 1)) * (normalizedSources.length - 1)),
          );
    const chosen = normalizedSources[srcIndex];
    return {
      stepIndex: step.index,
      shortLabel: step.shortLabel,
      yawDeg: step.yawDeg,
      tiltDeg: step.tiltDeg,
      dataUrl: chosen.dataUrl,
      sharpness: chosen.sharpness,
    };
  });

  const qualityReport = buildQualityReport(
    normalizedSources.map((s) => ({ sharpness: s.sharpness, contrast: s.contrast })),
    {
      rawSourceCount: imageFiles.length,
      require3DMinimum: true,
    },
  );

  return {
    frames,
    coverUrl: frames[0]?.dataUrl ?? '',
    source: 'photos',
    accentHex: '#D96B43',
    rawPhotoFiles: imageFiles,
    qualityReport,
    suggestedTitle: imageFiles.length === 1 ? stripExtension(imageFiles[0].name) : '',
  };
}
