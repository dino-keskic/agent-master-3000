/**
 * Everything that can point in the headset: two controllers or two hands. Each
 * is a ray with a dot at the end; pinch and trigger arrive as the same event.
 */
import * as THREE from 'three';
import { XRHandModelFactory } from 'three/examples/jsm/webxr/XRHandModelFactory.js';

export interface Hit {
  mesh: THREE.Object3D;
  point: THREE.Vector3;
  distance: number;
  uv: THREE.Vector2;
}

/** A ray and what it is doing. The mouse is one of these too. */
export interface Pointer {
  ray: THREE.Ray;
  hit?: Hit;
  tracked: boolean;
}

export interface XrPointer extends Pointer {
  source?: XRInputSource;
  aim: THREE.Group;
  show(color: string): void;
}

const REST_LENGTH = 1.2;
const forward = new THREE.Vector3();

export function createXrPointers(
  renderer: THREE.WebGLRenderer,
  parent: THREE.Object3D,
  on: { press: (pointer: XrPointer) => void; release: (pointer: XrPointer) => void }
): { pointers: XrPointer[]; dispose: () => void } {
  const beam = new THREE.CylinderGeometry(0.0012, 0.0022, 1, 6);
  beam.rotateX(-Math.PI / 2).translate(0, 0, -0.5);
  const dot = new THREE.SphereGeometry(0.008, 16, 12);
  const body = new THREE.CapsuleGeometry(0.017, 0.085, 6, 14);
  body.rotateX(Math.PI / 2);
  const shell = new THREE.MeshStandardMaterial({ color: '#e8ebf0', roughness: 0.55 });
  const materials: THREE.Material[] = [shell];
  const cleanups: (() => void)[] = [];
  // 'spheres' is drawn from primitives, so no model is fetched from a CDN.
  const hands = new XRHandModelFactory();

  const pointers = [0, 1].map((index) => {
    const aim = renderer.xr.getController(index);
    const grip = renderer.xr.getControllerGrip(index);
    const hand = renderer.xr.getHand(index);
    const paint = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.75, toneMapped: false });
    materials.push(paint);
    const beamMesh = new THREE.Mesh(beam, paint);
    const dotMesh = new THREE.Mesh(dot, paint);
    const bodyMesh = new THREE.Mesh(body, shell);
    for (const mesh of [beamMesh, dotMesh, bodyMesh]) mesh.raycast = () => {};
    aim.add(beamMesh, dotMesh);
    grip.add(bodyMesh);
    hand.add(hands.createHandModel(hand, 'spheres'));
    parent.add(aim, grip, hand);

    const pointer: XrPointer = {
      ray: new THREE.Ray(),
      tracked: false,
      aim,
      show(color) {
        paint.color.set(color);
        const length = pointer.hit?.distance ?? REST_LENGTH;
        beamMesh.scale.z = length;
        dotMesh.position.z = -length;
        dotMesh.visible = !!pointer.hit;
      }
    };
    const connected = ({ data }: { data: XRInputSource }) => {
      pointer.source = data;
      pointer.tracked = true;
      bodyMesh.visible = !data.hand && data.targetRayMode === 'tracked-pointer';
    };
    const disconnected = () => {
      on.release(pointer);
      pointer.source = undefined;
      pointer.tracked = false;
    };
    const press = () => on.press(pointer);
    const release = () => on.release(pointer);
    aim.addEventListener('connected', connected);
    aim.addEventListener('disconnected', disconnected);
    aim.addEventListener('selectstart', press);
    aim.addEventListener('selectend', release);
    cleanups.push(() => {
      aim.removeEventListener('connected', connected);
      aim.removeEventListener('disconnected', disconnected);
      aim.removeEventListener('selectstart', press);
      aim.removeEventListener('selectend', release);
      parent.remove(aim, grip, hand);
    });
    return pointer;
  });

  return {
    pointers,
    dispose: () => {
      for (const cleanup of cleanups) cleanup();
      for (const item of [beam, dot, body, ...materials]) item.dispose();
    }
  };
}

/** Reads the ray out of where the controller is this frame. */
export function aimXr(pointer: XrPointer): void {
  pointer.aim.updateWorldMatrix(true, false);
  pointer.ray.origin.setFromMatrixPosition(pointer.aim.matrixWorld);
  pointer.ray.direction.copy(forward.set(0, 0, -1).transformDirection(pointer.aim.matrixWorld));
}
