/**
 * The stack of open overlay layers (palette, capture, More, inspector sheet).
 * Escape belongs to the topmost layer only, so a capture overlay never closes
 * the layer under it and one keypress never closes two layers. Pure data, no
 * DOM, so the ordering rules can be unit tested.
 */
export class LayerStack {
  private layers: string[] = [];

  /** Adds a layer on top. Re-pushing an open layer moves it back to the top. */
  push(id: string): () => void {
    this.layers = this.layers.filter((layer) => layer !== id);
    this.layers.push(id);
    return () => this.remove(id);
  }

  remove(id: string): void {
    this.layers = this.layers.filter((layer) => layer !== id);
  }

  top(): string | undefined {
    return this.layers[this.layers.length - 1];
  }

  isTop(id: string): boolean {
    return this.top() === id;
  }

  has(id: string): boolean {
    return this.layers.includes(id);
  }

  get size(): number {
    return this.layers.length;
  }

  /** Whether Escape pressed now belongs to this layer. */
  ownsEscape(id: string): boolean {
    return this.isTop(id);
  }
}

/** One stack for the browser session. */
export const layers = new LayerStack();

export const layerIds = {
  palette: "palette",
  capture: "capture",
  more: "more",
  inspector: "inspector"
} as const;
