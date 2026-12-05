import * as THREE from 'three';
import { isBuildingStorageFull, isTrainIdleFull } from '../sim/economy';
import { elevationToY, hexDistance, hexToWorld } from '../sim/hex';
import { getTrainCarTransforms } from '../sim/trains';
import { GameState } from '../sim/types';

interface FloatingPopup {
  id: number;
  text: string;
  x: number;
  y: number;
  z: number;
  age: number;
  color: string;
}

export class LabelOverlay {
  private container: HTMLElement;
  private popups: FloatingPopup[] = [];
  private seenEventIds = new Set<number>();
  private tempVec = new THREE.Vector3();
  private onClickTrain?: (trainId: string) => void;
  private onClickBuilding?: (buildingId: string) => void;
  private onClickHex?: (hexKey: string) => void;

  constructor(
    container: HTMLElement,
    callbacks: {
      onClickTrain?: (id: string) => void;
      onClickBuilding?: (id: string) => void;
      onClickHex?: (hexKey: string) => void;
    }
  ) {
    this.container = container;
    this.onClickTrain = callbacks.onClickTrain;
    this.onClickBuilding = callbacks.onClickBuilding;
    this.onClickHex = callbacks.onClickHex;
  }

  private project(wx: number, wy: number, wz: number, camera: THREE.Camera): { x: number; y: number; visible: boolean } {
    this.tempVec.set(wx, wy, wz);
    this.tempVec.project(camera);
    const visible = this.tempVec.z > -1 && this.tempVec.z < 1;
    return {
      x: (this.tempVec.x * 0.5 + 0.5) * window.innerWidth,
      y: (-this.tempVec.y * 0.5 + 0.5) * window.innerHeight,
      visible,
    };
  }

  update(
    state: GameState,
    camera: THREE.Camera,
    morphT: number,
    dt: number,
    options?: { highlightStops?: boolean; pickingStop?: boolean; hideAll?: boolean }
  ): void {
    const highlightStops = Boolean(options?.highlightStops);
    const pickingStop = Boolean(options?.pickingStop);
    const hideAll = Boolean(options?.hideAll);

    // Capture newly emitted cash / milestone events
    for (const ev of state.events) {
      if (this.seenEventIds.has(ev.id)) continue;
      this.seenEventIds.add(ev.id);
      if (ev.type === 'cash' && ev.hexKey && ev.amount) {
        const tile = state.tiles[ev.hexKey];
        if (tile) {
          const w = hexToWorld(tile.q, tile.r);
          this.popups.push({
            id: ev.id,
            text: `+$${ev.amount}`,
            x: w.x,
            y: elevationToY(tile.elevation) + 0.65,
            z: w.z,
            age: 0,
            color: '#f5d45d',
          });
        }
      }
    }

    // Advance floating popups
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.age += dt;
      p.y += dt * 0.55;
      if (p.age > 2.2) {
        this.popups.splice(i, 1);
      }
    }

    this.container.replaceChildren();
    if (hideAll) return;

    // 1. Town & Key Building Labels
    for (const bld of Object.values(state.buildings)) {
      const isStopType =
        bld.type === 'train_stop' ||
        bld.type === 'water_tower' ||
        bld.type === 'coaling_tower' ||
        bld.type === 'depot';
      const isFull = isBuildingStorageFull(bld);
      const showLabel =
        bld.type === 'town' ||
        bld.type === 'railworks' ||
        bld.type === 'smelter' ||
        bld.type === 'storage_yard' ||
        isFull ||
        ((morphT > 0.35 || highlightStops) && (isStopType || bld.type === 'iron_mine' || bld.type === 'coal_mine' || bld.type === 'lumber_camp'));
      if (!showLabel) continue;

      const tile = state.tiles[bld.hexKey];
      if (!tile) continue;
      const w = hexToWorld(tile.q, tile.r);
      const pos = this.project(w.x, elevationToY(tile.elevation) + 0.55, w.z, camera);
      if (!pos.visible || pos.x < -60 || pos.x > window.innerWidth + 60 || pos.y < -30 || pos.y > window.innerHeight + 30) {
        continue;
      }

      const tag = document.createElement('button');
      const pickClass = pickingStop && (isStopType || bld.type === 'railworks') ? ' badge-pick-stop' : '';
      const fullClass = isFull ? ' badge-full' : '';
      tag.className = `map-badge ${bld.type === 'town' ? 'badge-town' : bld.type === 'railworks' ? 'badge-rw' : 'badge-stop'}${pickClass}${fullClass}`;
      tag.style.left = `${pos.x}px`;
      tag.style.top = `${pos.y}px`;
      const baseText =
        bld.type === 'water_tower'
          ? `${bld.name} (${Math.round(bld.storage.water)}W)`
          : bld.type === 'coaling_tower'
            ? `${bld.name} (${Math.round(bld.storage.coal)}C)`
            : bld.name;
      tag.textContent = isFull ? `${baseText} · ⏸ Full` : baseText;
      tag.onclick = (e) => {
        e.stopPropagation();
        this.onClickBuilding?.(bld.id);
      };
      this.container.appendChild(tag);
    }

    // 2. Resource tags on unbuilt nearby deposits in 2D Atlas view
    if (morphT > 0.48) {
      for (const tile of Object.values(state.tiles)) {
        if (tile.buildingId || tile.resource === 'none') continue;
        if (hexDistance(0, 0, tile.q, tile.r) > 10) continue;
        // Keep clutter low: show only a deterministic subset of forest hexes, all coal/iron in range
        if (tile.resource === 'forest' && (Math.abs(tile.q + tile.r * 2) % 3 !== 0)) continue;
        const w = hexToWorld(tile.q, tile.r);
        const pos = this.project(w.x, elevationToY(tile.elevation) + 0.25, w.z, camera);
        if (!pos.visible || pos.x < 0 || pos.x > window.innerWidth || pos.y < 0 || pos.y > window.innerHeight) continue;

        const rTag = document.createElement('button');
        rTag.className = 'map-badge badge-resource';
        rTag.style.left = `${pos.x}px`;
        rTag.style.top = `${pos.y}px`;
        rTag.textContent = tile.resource === 'iron' ? 'Iron' : tile.resource === 'coal' ? 'Coal' : 'Timber';
        rTag.onclick = (e) => {
          e.stopPropagation();
          this.onClickHex?.(tile.key);
        };
        this.container.appendChild(rTag);
      }
    }

    // 3. Stalled & Full/Idle Train Alerts (always clickable!)
    for (const train of Object.values(state.trains)) {
      const isStall = train.status === 'stalled_coal' || train.status === 'stalled_water';
      const isIdleFull = !isStall && isTrainIdleFull(train);
      if (!isStall && !isIdleFull) continue;
      const cars = getTrainCarTransforms(state, train);
      const loco = cars[0];
      if (!loco) continue;
      const pos = this.project(loco.x, loco.y + 0.55, loco.z, camera);
      if (!pos.visible) continue;

      const alert = document.createElement('button');
      alert.className = isStall ? 'map-badge badge-stall' : 'map-badge badge-full';
      alert.style.left = `${pos.x}px`;
      alert.style.top = `${pos.y}px`;
      alert.textContent = isStall
        ? train.status === 'stalled_coal'
          ? `⚠ ${train.name}: NO COAL`
          : `⚠ ${train.name}: NO WATER`
        : `⏸ ${train.name}: Waiting / Full`;
      alert.onclick = (e) => {
        e.stopPropagation();
        this.onClickTrain?.(train.id);
      };
      this.container.appendChild(alert);
    }

    // 4. Floating +$XX popups
    for (const p of this.popups) {
      const pos = this.project(p.x, p.y, p.z, camera);
      if (!pos.visible) continue;
      const el = document.createElement('div');
      el.className = 'float-popup';
      el.style.left = `${pos.x}px`;
      el.style.top = `${pos.y}px`;
      el.style.opacity = `${Math.max(0, 1 - p.age / 2.2)}`;
      el.style.color = p.color;
      el.textContent = p.text;
      this.container.appendChild(el);
    }
  }
}
