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
  if (alphaOnly) return alpha > 10;
  const brightness = data[pixelIndex] + data[pixelIndex + 1] + data[pixelIndex + 2];
  return alpha > 15 && brightness < 745;
}

type Bounds = { left: number; top: number; right: number; bottom: number; area: number; cx: number; cy: number };

function getGrid(iconCount: number) {
  if (iconCount <= 3) return { cols: iconCount, rows: 1 };
  if (iconCount <= 6) return { cols: 3, rows: 2 };
  if (iconCount <= 9) return { cols: 3, rows: 3 };
  if (iconCount <= 12) return { cols: 4, rows: 3 };
  return { cols: 5, rows: 3 };
}

function inferGrid(
  data: Uint8ClampedArray,
  width: number,
  height: number,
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

  let bestGrid = candidates[0];
  let bestScore = -1;

  for (const grid of candidates) {
    const cellW = width / grid.cols;
    const cellH = height / grid.rows;
    let filledCells = 0;
    for (let r = 0; r < grid.rows; r++) {
      for (let c = 0; c < grid.cols; c++) {
        let contentPx = 0;
        const sx = Math.round((c + 0.25) * cellW);
        const sy = Math.round((r + 0.25) * cellH);
        const ex = Math.round((c + 0.75) * cellW);
        const ey = Math.round((r + 0.75) * cellH);
        for (let y = sy; y < ey && y < height; y += 3) {
          for (let x = sx; x < ex && x < width; x += 3) {
            if (isContentPixel(data, (y * width + x) * 4, alphaOnly)) contentPx++;
          }
        }
        if (contentPx > 15) filledCells++;
      }
    }
    const expected = Math.min(iconCount, grid.cols * grid.rows);
    const score = filledCells >= expected ? expected * 100 - Math.abs(filledCells - expected) : filledCells;
    if (score > bestScore) { bestScore = score; bestGrid = grid; }
  }

  return bestGrid;
}

function findAllComponents(data: Uint8ClampedArray, width: number, height: number, alphaOnly: boolean): Bounds[] {
  const visited = new Uint8Array(width * height);
  const components: Bounds[] = [];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (visited[idx]) continue;
      visited[idx] = 1;
      if (!isContentPixel(data, idx * 4, alphaOnly)) continue;

      const queue: number[] = [idx];
      let qi = 0;
      let left = x, top = y, right = x, bottom = y;
      let area = 0, sumX = 0, sumY = 0;

      while (qi < queue.length) {
        const ci = queue[qi++];
        const cx = ci % width;
        const cy = (ci - cx) / width;
        area++;
        sumX += cx;
        sumY += cy;
        if (cx < left) left = cx;
        if (cx > right) right = cx;
        if (cy < top) top = cy;
        if (cy > bottom) bottom = cy;

        for (const [dx, dy] of [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[1,-1],[-1,1],[1,1]]) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const ni = ny * width + nx;
          if (visited[ni]) continue;
          visited[ni] = 1;
          if (isContentPixel(data, ni * 4, alphaOnly)) queue.push(ni);
        }
      }

      components.push({ left, top, right, bottom, area, cx: sumX / area, cy: sumY / area });
    }
  }

  return components;
}

function assignOnePerCell(
  components: Bounds[],
  imageWidth: number,
  imageHeight: number,
  cols: number,
  rows: number,
  iconCount: number,
): Array<Bounds & { cellIndex: number }> {
  const cellW = imageWidth / cols;
  const cellH = imageHeight / rows;

  const sorted = [...components].sort((a, b) => b.area - a.area);
  const cellMap = new Map<number, Bounds>();

  for (const comp of sorted) {
    const col = Math.min(cols - 1, Math.floor(comp.cx / cellW));
    const row = Math.min(rows - 1, Math.floor(comp.cy / cellH));
    const cellIdx = row * cols + col;
    if (!cellMap.has(cellIdx)) {
      cellMap.set(cellIdx, comp);
      if (cellMap.size >= iconCount) break;
    }
  }

  return [...cellMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([cellIdx, comp]) => ({ ...comp, cellIndex: cellIdx }));
}

function cropObject(source: HTMLCanvasElement, bounds: Bounds): string {
  const pad = Math.max(6, Math.round(Math.min(source.width, source.height) * 0.01));
  const x = Math.max(0, bounds.left - pad);
  const y = Math.max(0, bounds.top - pad);
  const w = Math.min(source.width - x, bounds.right - bounds.left + 1 + pad * 2);
  const h = Math.min(source.height - y, bounds.bottom - bounds.top + 1 + pad * 2);

  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  out.getContext("2d")?.drawImage(source, x, y, w, h, 0, 0, w, h);
  return out.toDataURL("image/png");
}

export async function splitSheetToIcons(sheetUrl: string, iconCount = 9) {
  const image = await loadImage(sheetUrl);
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return [];
  ctx.drawImage(image, 0, 0);

  const data = ctx.getImageData(0, 0, image.width, image.height).data;
  const alphaOnly = hasTransparentBackground(data);

  const { cols, rows } = inferGrid(data, image.width, image.height, iconCount, alphaOnly);

  const rawComponents = findAllComponents(data, image.width, image.height, alphaOnly);
  const minArea = Math.max(30, Math.round(image.width * image.height * 0.0005));
  const significant = rawComponents.filter((c) => c.area >= minArea);

  if (significant.length === 0) {
    return Array.from({ length: iconCount }, () => canvas.toDataURL("image/png"));
  }

  const assigned = assignOnePerCell(significant, image.width, image.height, cols, rows, iconCount);

  const icons: string[] = [];
  for (const obj of assigned) {
    if (icons.length >= iconCount) break;
    icons.push(cropObject(canvas, obj));
  }

  while (icons.length < iconCount) {
    icons.push(canvas.toDataURL("image/png"));
  }

  return icons.slice(0, iconCount);
}
