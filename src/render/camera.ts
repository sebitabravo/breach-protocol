/**
 * Camera rig: the menu orbit and the first-person pose (eye height, recoil,
 * grounded bob and roll). The rig only moves the camera; it never reads the
 * simulation directly, so it can be driven from plain numbers in tests.
 */
import * as THREE from 'three';
/** Dueño único: src/core/constants.ts replica core/src/player.rs (drift test).
 * La snapshot trae el y de los PIES del jugador (core/src/sim.rs escribe
 * `player.pos.y`); la cámara en primera persona necesita el ojo, así que el
 * renderer lo levanta por PLAYER.eyeHeight. */
import { PLAYER } from '../core/constants';
import type { Pose } from './interp';
import { Spring } from './weapon-motion';

const ORBIT_RADIUS = 13.4;
const ORBIT_HEIGHT = 3.6;
const ORBIT_SPEED = 0.085;
/** Derivada del dueño único (src/core/constants.ts). */
export const EYE_HEIGHT = PLAYER.eyeHeight;
const BOB_AMPLITUDE = 0.026;
/** Ladeo al desplazarse de costado: 0,8° a velocidad de carrera. */
const STRAFE_ROLL = 0.014;
const RUN_SPEED = PLAYER.runSpeed;
/** Caída vertical (m/s) desde la que se nota el golpe al aterrizar. */
const LANDING_MIN = 1.5;
/** Un salto de pose mayor (metros por cuadro) es una reaparición, no movimiento. */
const TELEPORT = 1.2;

/** Subset of the snapshot the first-person pose needs. */
export interface ViewInput {
  grounded: boolean;
  speed: number;
  recoilPitch: number;
  recoilYaw: number;
  /** Avance de la mira, 0..1: al apuntar la cámara casi no cabecea. */
  ads?: number;
}

export class CameraRig {
  /** Fase del paso y su amplitud, 0..1: el arma camina con la cámara. */
  stride = 0;
  pace = 0;
  /** Hundimiento vigente por el último aterrizaje, en metros. */
  landing = 0;
  private orbitAngle = 1.11;
  private readonly dip = new Spring(17, 0.74);
  private roll = 0;
  private lastX = 0;
  private lastY = 0;
  private lastZ = 0;
  private fall = 0;
  private airborne = false;
  private primed = false;

  /** Menu/loading camera: slow orbit over the arena. */
  orbit(camera: THREE.PerspectiveCamera, dt: number): void {
    this.primed = false;
    this.orbitAngle += dt * ORBIT_SPEED;
    const angle = 1.45 - 0.22 * Math.sin(this.orbitAngle);
    camera.position.set(Math.cos(angle) * ORBIT_RADIUS, ORBIT_HEIGHT, Math.sin(angle) * ORBIT_RADIUS);
    camera.lookAt(0, 2.05, 0);
    camera.updateMatrixWorld();
  }

  /**
   * Places the camera at the interpolated pose plus recoil, bob, strafe roll and
   * landing dip. Returns the vertical bob offset so the viewmodel can follow it.
   */
  firstPerson(
    camera: THREE.PerspectiveCamera,
    pose: Pose,
    view: ViewInput,
    dt: number,
    reducedMotion: boolean,
  ): number {
    const steady = 1 - 0.85 * (view.ads ?? 0);
    const strafe = this.track(pose, view.grounded, dt);
    let bobY = 0, roll = 0;
    // Avanza también con movimiento reducido: las pisadas suenan a este ritmo.
    this.stride += dt * (4 + view.speed * 1.6);
    if (reducedMotion) {
      this.pace = this.landing = this.roll = 0;
      this.dip.settle();
    } else {
      // En el aire el paso se apaga de a poco: cortarlo en seco daba un salto de casi 3 cm.
      const target = view.grounded ? Math.min(Math.max(view.speed / 6, 0), 1) : 0;
      this.pace += (target - this.pace) * Math.min(dt * 8, 1);
      bobY = Math.sin(this.stride) * BOB_AMPLITUDE * this.pace * steady;
      this.roll += (-strafe * STRAFE_ROLL - this.roll) * (1 - Math.exp(-dt * 9));
      roll = (Math.sin(this.stride * 0.5) * 0.006 * this.pace + this.roll) * steady;
      this.landing = -this.dip.step(0, dt);
    }
    camera.position.set(pose.px, pose.py + EYE_HEIGHT + bobY - this.landing, pose.pz);
    camera.rotation.set(pose.pitch + view.recoilPitch - this.landing * 0.35, pose.yaw + view.recoilYaw, roll);
    camera.updateMatrixWorld();
    return bobY;
  }

  /** Velocidad lateral (-1..1) y golpe de aterrizaje, medidos sobre la pose que se dibuja. */
  private track(pose: Pose, grounded: boolean, dt: number): number {
    const dx = pose.px - this.lastX, dy = pose.py - this.lastY, dz = pose.pz - this.lastZ;
    const jumped = !this.primed || Math.hypot(dx, dy, dz) > TELEPORT;
    this.lastX = pose.px;
    this.lastY = pose.py;
    this.lastZ = pose.pz;
    this.primed = true;
    if (jumped || dt <= 0) return 0;
    if (!grounded) this.fall = Math.min(this.fall, dy / dt);
    else if (this.airborne) {
      if (this.fall < -LANDING_MIN) this.dip.push(Math.max(-1.15, this.fall * 0.16));
      this.fall = 0;
    }
    this.airborne = !grounded;
    return Math.max(-1, Math.min(1, (dx * Math.cos(pose.yaw) - dz * Math.sin(pose.yaw)) / dt / RUN_SPEED));
  }
}
