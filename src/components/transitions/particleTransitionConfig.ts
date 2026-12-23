import type { TransitionMode } from './transitionTypes';

// Set enabled to false to use the existing Pannellum loading experience everywhere.
export const particleTransitionConfig = {
  enabled: true,
  mode: 'automatic' as TransitionMode,
  durationMs: 2400,
  desktopParticleCount: 50000,
  mobileParticleCount: 14000,
  lowPowerParticleCount: 8000,
  samplingWidth: 1024,
  samplingHeight: 512,
  maxPixelRatio: 1.5,
  preparationTimeoutMs: 8000,
  glowIntensity: 0.35,
  pointerInfluence: 0.2,
  initialSphereScale: 0.6,
  respectReducedMotion: true,
  allowSkip: true
} as const;
