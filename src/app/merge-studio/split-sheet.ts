function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function hasTransparentBackground(data: Uint8ClampedArray) {
  let transparent = 0;
  for (let index = 3; index < data.length; index += 4) {
    if (data[index] < 250) transparent += 1;
  }
  return transparent > data.length / 40;
}

function isContentPixel(data: Uint8ClampedArray, pixelIndex: number, alphaOnly: boolean) {
  const alpha = data[pixelIndex + 3];
  if (alphaOnly) return alpha > 20;
  const brightness = data[pixelIndex] + data[pixelIndex + 1] + data[pixelIndex + 2];
  return alpha > 24 && brightness < 740;
}

type Bounds = { left: number; top: number; right: number; bottom: number };

function cropToBounds(source: HTMLCanvasElement, bounds: Bounds) {
  const { width, height } = source;
  const pad = 6;
  const cropX = Math.max(0, bounds.left - pad);
  const cropY = Math.max(0, bounds.top - pad);
  const cropW = Math.min(width - cropX, bounds.right - bounds.left + pad * 2 + 1);
  const cropH = Math.min(height - cropY, bounds.bottom - bounds.top + pad * 2 + 1);
  const next = document.createElement("canvas");
  next.width = cropW;
  next.height = cropH;
  next.getContext("2d")?.drawImage(source, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
  return next.toDataURL("image/png");
}

function findAllComponents(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  alphaOnly: boolean,
) {
  const visited = new Uint8Array(width * height);
  const components: Array<Bounds & { area: number; cx: number; cy: number }> = [];

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const startIdx = y * width + x;
      if (visited[startIdx]) continue;
      visited[startIdx] = 1;
      if (!isContentPixel(data, startIdx * 4, alphaOnly)) continue;

      const queue: Array<[number, number]> = [[x, y]];
      let qi = 0;
      let left = x, top = y, right = x, bottom = y;
      let area = 0, sumX = 0, sumY = 0;

      while (qi < queue.length) {
        const [cx, cy] = queue[qi++];
        area += 1;
        sumX += cx;
        sumY += cy;
        if (cx < left) left = cx;
        if (cx > right) right = cx;
        if (cy < top) top = cy;
        if (cy > bottom) bottom = cy;

        for (const [nx, ny] of [
          [cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1],
          [cx - 1, cy - 1], [cx + 1, cy - 1], [cx - 1, cy + 1], [cx + 1, cy + 1],
        ] as Array<[number, number]>) {
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const ni = ny * width + nx;
          if (visited[ni]) continue;
          visited[ni] = 1;
          if (isContentPixel(data, ni * 4, alphaOnly)) {
            queue.push([nx, ny]);
          }
        }
      }

      components.push({ left, top, right, bottom, area, cx: sumX / area, cy: sumY / area });
    }
  }

  return components;
}

function mergeNearbyComponents(
  components: Array<Bounds & { area: number; cx: number; cy: number }>,
  gapThreshold: number,
): Array<Bounds & { area: number; cx: number; cy: number }> {
  if (components.length <= 1) return components;

  const merged = [...components];
  let changed = true;

  while (changed) {
    changed = false;
    for (let i = 0; i < merged.length; i += 1) {
      for (let j = i + 1; j < merged.length; j += 1) {
        const a = merged[i];
        const b = merged[j];
        const hOverlap = a.left <= b.right + gapThreshold && b.left <= a.right + gapThreshold;
        const vOverlap = a.top <= b.bottom + gapThreshold && b.top <= a.bottom + gapThreshold;
        if (hOverlap && vOverlap) {
          const totalArea = a.area + b.area;
          merged[i] = {
            left: Math.min(a.left, b.left),
            top: Math.min(a.top, b.top),
            right: Math.max(a.right, b.right),
            bottom: Math.max(a.bottom, b.bottom),
            area: totalArea,
            cx: (a.cx * a.area + b.cx * b.area) / totalArea,
            cy: (a.cy * a.area + b.cy * b.area) / totalArea,
          };
          merged.splice(j, 1);
          changed = true;
          break;
        }
      }
      if (changed) break;
    }
  }

  return merged;
}

function sortObjectsByPosition(
  objects: Array<Bounds & { area: number; cx: number; cy: number }>,
  imageWidth: number,
  imageHeight: number,
  expectedCount: number,
) {
  const { cols, rows } = getGrid(expectedCount);
  const rowH = imageHeight / rows;

  objects.sort((a, b) => {
    const rowA = Math.floor(a.cy / rowH);
    const rowB = Math.floor(b.cy / rowH);
    if (rowA !== rowB) return rowA - rowB;
    return a.cx - b.cx;
  });

  return objects;
}

function getGrid(iconCount: number) {
  if (iconCount <= 3) return { cols: iconCount, rows: 1 };
  if (iconCount <= 6) return { cols: 3, rows: 2 };
  if (iconCount <= 9) return { cols: 3, rows: 3 };
  return { cols: 5, rows: 3 };
}

export async function splitSheetToIcons(sheetUrl: string, iconCount = 9) {
  const image = await loadImage(sheetUrl);
  const baseCanvas = document.createElement("canvas");
  baseCanvas.width = image.width;
  baseCanvas.height = image.height;
  const baseCtx = baseCanvas.getContext("2d");
  if (!baseCtx) return [];
  baseCtx.drawImage(image, 0, 0, image.width, image.height);

  const baseData = baseCtx.getImageData(0, 0, image.width, image.height).data;
  const alphaOnly = hasTransparentBackground(baseData);

  const rawComponents = findAllComponents(baseData, image.width, image.height, alphaOnly);
  const totalPixels = image.width * image.height;
  const minArea = Math.max(50, Math.round(totalPixels * 0.001));
  const significant = rawComponents.filter((c) => c.area >= minArea);

  if (significant.length === 0) return [];

  const gapThreshold = Math.round(Math.min(image.width, image.height) * 0.02);
  let objects = mergeNearbyComponents(significant, gapThreshold);

  if (objects.length > iconCount * 2) {
    const sorted = [...objects].sort((a, b) => b.area - a.area);
    objects = sorted.slice(0, Math.max(iconCount, Math.round(objects.length * 0.4)));
  }

  if (objects.length > iconCount) {
    objects.sort((a, b) => b.area - a.area);
    objects = objects.slice(0, iconCount);
  }

  objects = sortObjectsByPosition(objects, image.width, image.height, iconCount);

  const icons: string[] = [];
  for (const obj of objects) {
    icons.push(cropToBounds(baseCanvas, obj));
  }

  return icons.slice(0, iconCount);
}
