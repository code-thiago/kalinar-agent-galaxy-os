/**
 * KALINAR CENTRAL BLACK HOLE SINGULARITY (v2.2.1)
 * Clean Event Horizon Void (#000000) + Voice-Reactive Fresnel Photon Ring (#AA88FF / #DDDDDD)
 * Zero scattered background particle dust.
 * Strictly Zero Emojis
 */

import * as THREE from 'three';
import { photonRingShader } from '../../core/shaders/singularityShaders.js';
import { kalinarVoiceService } from '../../services/kalinarVoiceService.js';
import { useKalinarStore } from '../../store/useKalinarStore.js';
import { TauzFrequencyBands } from '../../types/kalinar.js';

export interface SingularityCoreConfig {
  coreRadius?: number;
  particleCount?: number;
  innerDiskRadius?: number;
  outerDiskRadius?: number;
}

export class KalinarSingularityCore {
  public group: THREE.Group;
  private coreSphere: THREE.Mesh;
  private photonRing: THREE.Mesh;
  private photonRingMaterial: THREE.ShaderMaterial;

  constructor(config?: SingularityCoreConfig) {
    this.group = new THREE.Group();
    const coreRadius = config?.coreRadius || 54;

    // 1. Central Event Horizon (Pitch-Black Spherical Void centered at 0,0,0)
    const sphereGeometry = new THREE.SphereGeometry(coreRadius, 64, 64);
    const sphereMaterial = new THREE.MeshBasicMaterial({
      color: 0x000000,
      depthTest: true,
      depthWrite: true,
    });
    this.coreSphere = new THREE.Mesh(sphereGeometry, sphereMaterial);
    this.coreSphere.position.set(0, 0, 0);
    this.group.add(this.coreSphere);

    // 2. Event Horizon Fresnel Photon Ring (Clean Lavender #AA88FF to Starlight #DDDDDD)
    const ringGeometry = new THREE.SphereGeometry(coreRadius * 1.08, 64, 64);
    this.photonRingMaterial = new THREE.ShaderMaterial({
      vertexShader: photonRingShader.vertexShader,
      fragmentShader: photonRingShader.fragmentShader,
      uniforms: {
        uTime: { value: 0 },
        uVoicePulse: { value: 0 },
        uSubBass: { value: 0 },
        uCompositePulse: { value: 0 },
        uColorInner: { value: new THREE.Color(0xaa88ff) },
        uColorOuter: { value: new THREE.Color(0xdddddd) },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
      depthWrite: false,
    });
    this.photonRing = new THREE.Mesh(ringGeometry, this.photonRingMaterial);
    this.photonRing.position.set(0, 0, 0);
    this.group.add(this.photonRing);
  }

  public useFrame(
    time: number,
    fluidVelocityTexture: THREE.Texture | null,
    isReducedMotion: boolean
  ): TauzFrequencyBands {
    const voiceState = useKalinarStore.getState().singularity.voiceState;
    const isSpeakingState = voiceState === '[SPEAKING]' || voiceState === '[KALINAR_SPEAKING]';
    const isListeningState = voiceState === '[LISTENING]' || voiceState === '[LISTENING PT-BR]';
    const isVoiceActive = isSpeakingState || isListeningState;
    const bands = isVoiceActive
      ? kalinarVoiceService.getRealtimeFrequencyBands()
      : { subBass: 0, lowMid: 0, highPresence: 0, compositePulse: 0 };

    const voicePulse = isSpeakingState
      ? 1.0 + bands.compositePulse * 0.85 + bands.subBass * 0.45
      : isListeningState
      ? 0.35 + bands.compositePulse * 0.35 + bands.subBass * 0.25
      : 0.08 + Math.sin(time * 2.0) * 0.02;

    this.update(time, voicePulse, fluidVelocityTexture, isReducedMotion, bands);
    return bands;
  }

  public update(
    time: number,
    voicePulse: number,
    _fluidVelocityTexture: THREE.Texture | null,
    isReducedMotion: boolean,
    frequencyBands?: TauzFrequencyBands
  ): void {
    const voiceState = useKalinarStore.getState().singularity.voiceState;
    const isVoiceActive =
      voiceState === '[SPEAKING]' ||
      voiceState === '[KALINAR_SPEAKING]' ||
      voiceState === '[LISTENING]' ||
      voiceState === '[LISTENING PT-BR]';
    const activeBands =
      frequencyBands ||
      (isVoiceActive
        ? kalinarVoiceService.getRealtimeFrequencyBands()
        : { subBass: 0, lowMid: 0, highPresence: 0, compositePulse: 0 });

    const effectiveTime = isReducedMotion ? 0 : time;
    this.photonRingMaterial.uniforms.uTime.value = effectiveTime;
    this.photonRingMaterial.uniforms.uVoicePulse.value = voicePulse;
    this.photonRingMaterial.uniforms.uSubBass.value = activeBands.subBass;
    this.photonRingMaterial.uniforms.uCompositePulse.value = activeBands.compositePulse;
  }

  public dispose(): void {
    this.coreSphere.geometry.dispose();
    (this.coreSphere.material as THREE.Material).dispose();

    this.photonRing.geometry.dispose();
    this.photonRingMaterial.dispose();
  }
}
