export interface CameraState {
  x: number;
  y: number;
  scale: number;
}

export interface ViewportWorldBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export class Camera {
  public x = 0;
  public y = 0;
  public scale = 1;
  public readonly minScale = 0.08;
  public readonly maxScale = 3.0;

  private animId: number | null = null;
  private onChange: () => void;

  constructor(onChange: () => void) {
    this.onChange = onChange;
  }

  public worldToScreen(wx: number, wy: number): { x: number; y: number } {
    return {
      x: wx * this.scale + this.x,
      y: wy * this.scale + this.y,
    };
  }

  public screenToWorld(sx: number, sy: number): { x: number; y: number } {
    return {
      x: (sx - this.x) / this.scale,
      y: (sy - this.y) / this.scale,
    };
  }

  public getViewportWorldBounds(viewWidth: number, viewHeight: number, pixelBuffer = 100): ViewportWorldBounds {
    const worldBuf = pixelBuffer / Math.max(this.scale, 0.05);
    const tl = this.screenToWorld(0, 0);
    const br = this.screenToWorld(viewWidth, viewHeight);
    return {
      minX: tl.x - worldBuf,
      minY: tl.y - worldBuf,
      maxX: br.x + worldBuf,
      maxY: br.y + worldBuf,
    };
  }

  public panBy(dx: number, dy: number): void {
    this.cancelAnimation();
    this.x += dx;
    this.y += dy;
    this.onChange();
  }

  public zoomAt(screenX: number, screenY: number, factor: number): void {
    this.cancelAnimation();
    const nextScale = Math.min(this.maxScale, Math.max(this.minScale, this.scale * factor));
    const ratio = nextScale / this.scale;
    this.x = screenX - (screenX - this.x) * ratio;
    this.y = screenY - (screenY - this.y) * ratio;
    this.scale = nextScale;
    this.onChange();
  }

  public cancelAnimation(): void {
    if (this.animId !== null) {
      cancelAnimationFrame(this.animId);
      this.animId = null;
    }
  }

  public animateTo(targetX: number, targetY: number, targetScale: number, durationMs = 240): void {
    this.cancelAnimation();
    const startX = this.x;
    const startY = this.y;
    const startScale = this.scale;
    const clampedScale = Math.min(this.maxScale, Math.max(this.minScale, targetScale));
    const startTime = performance.now();

    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / durationMs);
      const ease = 1 - Math.pow(1 - t, 3);
      this.x = startX + (targetX - startX) * ease;
      this.y = startY + (targetY - startY) * ease;
      this.scale = startScale + (clampedScale - startScale) * ease;
      this.onChange();
      if (t < 1) {
        this.animId = requestAnimationFrame(step);
      } else {
        this.animId = null;
      }
    };
    this.animId = requestAnimationFrame(step);
  }

  public centerOnRect(
    rect: { x: number; y: number; width: number; height: number },
    viewWidth: number,
    viewHeight: number,
    minScale?: number,
    animate = true,
  ): void {
    const targetScale = minScale !== undefined ? Math.max(this.scale, minScale) : this.scale;
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    const targetX = viewWidth / 2 - cx * targetScale;
    const targetY = viewHeight / 2 - cy * targetScale;
    if (animate) {
      this.animateTo(targetX, targetY, targetScale);
    } else {
      this.cancelAnimation();
      this.x = targetX;
      this.y = targetY;
      this.scale = targetScale;
      this.onChange();
    }
  }

  public fitToBounds(
    bounds: { minX: number; minY: number; maxX: number; maxY: number },
    viewWidth: number,
    viewHeight: number,
    padding = 80,
    animate = true,
  ): void {
    const bw = Math.max(1, bounds.maxX - bounds.minX);
    const bh = Math.max(1, bounds.maxY - bounds.minY);
    const sx = (viewWidth - padding * 2) / bw;
    const sy = (viewHeight - padding * 2) / bh;
    const scale = Math.min(1.1, Math.max(this.minScale, Math.min(sx, sy)));
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cy = (bounds.minY + bounds.maxY) / 2;
    const tx = viewWidth / 2 - cx * scale;
    const ty = viewHeight / 2 - cy * scale;
    if (animate) {
      this.animateTo(tx, ty, scale, 260);
    } else {
      this.cancelAnimation();
      this.x = tx;
      this.y = ty;
      this.scale = scale;
      this.onChange();
    }
  }
}
