export type TransitionMode = 'automatic' | 'interactive';

export type TransitionView = {
  yaw: number;
  pitch: number;
  hfov: number;
  compatible: boolean;
};

export type PanoramaSample = {
  canvas: HTMLCanvasElement;
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
};

export type TransitionRenderer = {
  setPointer: (x: number, y: number) => void;
  setRotation: (yaw: number, pitch: number) => void;
  ripple: (x: number, y: number) => void;
  render: (progress: number, elapsed: number, view: TransitionView) => void;
  reduceQuality: () => void;
  dispose: () => void;
};
