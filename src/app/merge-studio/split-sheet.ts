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
  const pad = Math.max(8, Math.round(Math.min(width, height) * 0.015));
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
  if (iconCount <= 12) return { cols: 4, rows: 3 };
  return { cols: 5, rows: 3 };
}

function assignToGridCell(
  objects: Array<Bounds & { area: number; cx: number; cy: number }>,
  imageWidth: number,
  imageHeight: number,
  expectedCount: number,
) {
  const { cols, rows } = getGrid(expectedCount);
  const cellW = imageWidth / cols;
  const cellH = imageHeight / rows;

  const assigned = objects.map((obj) => {
    const gridCol = Math.min(cols - 1, Math.floor(obj.cx / cellW));
    const gridRow = Math.min(rows - 1, Math.floor(obj.cy / cellH));
    const cellIndex = gridRow * cols + gridCol;
    return { ...obj, cellIndex };
  });

  assigned.sort((a, b) => a.cellIndex - b.cellIndex);
  return assigned;
}

function gridFallback(canvas: HTMLCanvasElement, iconCount: number): string[] {
  const { cols, rows } = getGrid(iconCount);
  const cellW = Math.floor(canvas.width / cols);
  const cellH = Math.floor(canvas.height / rows);
  const pad = Math.round(Math.min(cellW, cellH) * 0.05);
  const icons: string[] = [];

  for (let row = 0; row < rows && icons.length < iconCount; row += 1) {
    for (let col = 0; col < cols && icons.length < iconCount; col += 1) {
      const x = col * cellW + pad;
      const y = row * cellH + pad;
      const w = cellW - pad * 2;
      const h = cellH - pad * 2;
      const cell = document.createElement("canvas");
      cell.width = w;
      cell.height = h;
      cell.getContext("2d")?.drawImage(canvas, x, y, w, h, 0, 0, w, h);
      icons.push(cell.toDataURL("image/png"));
    }
  }

  return icons.slice(0, iconCount);
}

function expandBoundsWithGrid(
  obj: Bounds,
  imageWidth: number,
  imageHeight: number,
  cellIndex: number,
  cols: number,
  rows: number,
): Bounds {
  const cellW = imageWidth / cols;
  const cellH = imageHeight / rows;
  const gridCol = cellIndex % cols;
  const gridRow = Math.floor(cellIndex / cols);
  const gridLeft = Math.round(gridCol * cellW);
  const gridTop = Math.round(gridRow * cellH);
  const gridRight = Math.round((gridCol + 1) * cellW) - 1;
  const gridBottom = Math.round((gridRow + 1) * cellH) - 1;
  return {
    left: Math.min(obj.left, gridLeft + Math.round(cellW * 0.05)),
    top: Math.min(obj.top, gridTop + Math.round(cellH * 0.05)),
    right: Math.max(obj.right, gridRight - Math.round(cellW * 0.05)),
    bottom: Math.max(obj.bottom, gridBottom - Math.round(cellH * 0.05)),
  };
}

function inferGrid(
  canvas: HTMLCanvasElement,
  iconCount: number,
  alphaOnly: boolean,
): { cols: number; rows: number } {
  const candidates = iconCount <= 4
    ? [{ cols: iconCount, rows: 1 }, { cols: Math.ceil(iconCount / 2), rows: 2 }]
    : iconCount <= 6
      ? [{ cols: 3, rows: 2 }, { cols: 2, rows: 3 }]
      : iconCount <= 8
        ? [{ cols: 4, rows: 2 }, { cols: 3, rows: 3 }, { cols: 2, rows: 4 }]
        : iconCount <= 9
          ? [{ cols: 3, rows: 3 }]
          : iconCount <= 12
            ? [{ cols: 4, rows: 3 }, { cols: 3, rows: 4 }]
            : [{ cols: 5, rows: 3 }, { cols: 4, rows: 4 }];

  if (candidates.length <= 1) return candidates[0] || getGrid(iconCount);

  const data = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
  if (!data) return getGrid(iconCount);

  let bestGrid = candidates[0];
  let bestScore = -1;

  for (const grid of candidates) {
    const cellW = canvas.width / grid.cols;
    const cellH = canvas.height / grid.rows;
    let filledCells = 0;

    for (let r = 0; r < grid.rows; r++) {
      for (let c = 0; c < grid.cols; c++) {
        const cx = Math.round((c + 0.3) * cellW);
        const cy = Math.round((r + 0.3) * cellH);
        const ex = Math.round((c + 0.7) * cellW);
        const ey = Math.round((r + 0.7) * cellH);
        let contentPx = 0;
        for (let y = cy; y < ey && y < canvas.height; y += 3) {
          for (let x = cx; x < ex && x < canvas.width; x += 3) {
            if (isContentPixel(data, (y * canvas.width + x) * 4, alphaOnly)) contentPx++;
          }
        }
        if (contentPx > 20) filledCells++;
      }
    }

    const expected = Math.min(iconCount, grid.cols * grid.rows);
    const score = filledCells >= expected ? expected * 100 - Math.abs(filledCells - expected) : filledCells;
    if (score > bestScore) { bestScore = score; bestGrid = grid; }
  }

  return bestGrid;
}

export async function splitSheetToIcons(sheetUrl: string, iconCount = 9) {
  const image = await loadImage(sheetUrl);
  const baseCanvas = document.createElement("canvas");
  baseCanvas.width = image.width;
  baseCanvas.height = image.height;
  const baseCtx = baseCanvas.getContext("2d");
  if (!baseCtx) return gridFallback(baseCanvas, iconCount);
  baseCtx.drawImage(image, 0, 0, image.width, image.height);

  const baseData = baseCtx.getImageData(0, 0, image.width, image.height).data;
  const alphaOnly = hasTransparentBackground(baseData);

  const { cols, rows } = inferGrid(baseCanvas, iconCount, alphaOnly);
  const cellW = baseCanvas.width / cols;
  const cellH = baseCanvas.height / rows;
  const icons: string[] = [];

  for (let r = 0; r < rows && icons.length < iconCount; r++) {
    for (let c = 0; c < cols && icons.length < iconCount; c++) {
      const x = Math.round(c * cellW);
      const y = Math.round(r * cellH);
      const w = Math.round((c + 1) * cellW) - x;
      const h = Math.round((r + 1) * cellH) - y;
      const cell = document.createElement("canvas");
      cell.width = w;
      cell.height = h;
      cell.getContext("2d")?.drawImage(baseCanvas, x, y, w, h, 0, 0, w, h);
      icons.push(cell.toDataURL("image/png"));
    }
  }

  return icons.slice(0, iconCount);
}
