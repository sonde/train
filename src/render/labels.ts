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
  private onClickConductor?: () => void;
  private badgeEls = new Map<string, HTMLButtonElement>();
  private badgeHandlers = new Map<string, () => void>();
  private popupEls = new Map<number, HTMLDivElement>();

  constructor(
    container: HTMLElement,
    callbacks: {
      onClickTrain?: (id: string) => void;
      onClickBuilding?: (id: string) => void;
      onClickHex?: (hexKey: string) => void;
      onClickConductor?: () => void;
    }
  ) {
    this.container = container;
    this.onClickTrain = callbacks.onClickTrain;
    this.onClickBuilding = callbacks.onClickBuilding;
    this.onClickHex = callbacks.onClickHex;
    this.onClickConductor = callbacks.onClickConductor;
  }

  private upsertBadge(
    key: string,
    className: string,
    text: string,
    x: number,
    y: number,
    handler: () => void,
    seen: Set<string>
  ): void {
    seen.add(key);
    this.badgeHandlers.set(key, handler);
    let el = this.badgeEls.get(key);
    if (!el) {
      el = document.createElement('button');
      el.onpointerdown = (e) => e.stopPropagation();
      el.onclick = (e) => {
        e.stopPropagation();
        this.badgeHandlers.get(key)?.();
      };
      this.badgeEls.set(key, el);
      this.container.appendChild(el);
    }
    if (el.className !== className) el.className = className;
    if (el.textContent !== text) el.textContent = text;
    el.style.left = `${x.toFixed(1)}px`;
    el.style.top = `${y.toFixed(1)}px`;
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
    options?: {
      highlightStops?: boolean;
      pickingStop?: boolean;
      hideAll?: boolean;
      passthrough?: boolean;
      conductorTarget?: { hexKey?: string; trainId?: string; label: string; mood: string } | null;
    }
  ): void {
    const highlightStops = Boolean(options?.highlightStops);
    const pickingStop = Boolean(options?.pickingStop);
    const hideAll = Boolean(options?.hideAll);
    this.container.classList.toggle('labels-passthrough', Boolean(options?.passthrough));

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

    const seenBadges = new Set<string>();
    const seenPopups = new Set<number>();

    if (!hideAll) {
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
          bld.type === 'rolling_mill' ||
          bld.type === 'machine_works' ||
          bld.type === 'storage_yard' ||
          isStopType ||
          isFull ||
          ((morphT > 0.35 || highlightStops) &&
            (bld.type === 'iron_mine' || bld.type === 'coal_mine' || bld.type === 'lumber_camp'));
        if (!showLabel) continue;

        const tile = state.tiles[bld.hexKey];
        if (!tile) continue;
        const w = hexToWorld(tile.q, tile.r);
        const pos = this.project(w.x, elevationToY(tile.elevation) + 0.55, w.z, camera);
        if (!pos.visible || pos.x < -60 || pos.x > window.innerWidth + 60 || pos.y < -30 || pos.y > window.innerHeight + 30) {
          continue;
        }

        const hasTrainStop = Object.values(state.buildings).some((b) => b.type === 'train_stop');
        const pickEligible =
          bld.type === 'train_stop' ||
          bld.type === 'water_tower' ||
          bld.type === 'coaling_tower' ||
          bld.type === 'railworks' ||
          (bld.type === 'depot' && !hasTrainStop);
        const pickClass = pickingStop && pickEligible ? ' badge-pick-stop' : '';
        const fullClass = isFull ? ' badge-full' : '';
        const className = `map-badge ${bld.type === 'town' ? 'badge-town' : bld.type === 'railworks' ? 'badge-rw' : 'badge-stop'}${pickClass}${fullClass}`;
        const baseText =
          bld.type === 'water_tower'
            ? `${bld.name} (${Math.round(bld.storage.water)}W)`
            : bld.type === 'coaling_tower'
              ? `${bld.name} (${Math.round(bld.storage.coal)}C)`
              : bld.type === 'depot'
                ? (() => {
                    const parkedHere = Object.values(state.trains).filter(
                      (t) => t.parkedInYard && t.yardBuildingId === bld.id
                    ).length;
                    const spareW = (state.yardWagons ?? []).length;
                    const tags: string[] = [];
                    if (parkedHere > 0) tags.push(`${parkedHere}🚂`);
                    if (spareW > 0) tags.push(`${spareW}w`);
                    return tags.length > 0 ? `${bld.name} · ${tags.join(' ')}` : bld.name;
                  })()
                : bld.name;
        const text = isFull ? `${baseText} · ⏸ Full` : baseText;
        this.upsertBadge(`bld:${bld.id}`, className, text, pos.x, pos.y, () => this.onClickBuilding?.(bld.id), seenBadges);
      }

      // 2. Resource tags on unbuilt nearby deposits in 2D Atlas view
      if (morphT > 0.48) {
        for (const tile of Object.values(state.tiles)) {
          if (tile.buildingId || tile.resource === 'none') continue;
          if (hexDistance(0, 0, tile.q, tile.r) > 10) continue;
          // Keep clutter low: show only a deterministic subset of forest hexes, all coal/iron in range
          if (tile.resource === 'forest' && Math.abs(tile.q + tile.r * 2) % 3 !== 0) continue;
          const w = hexToWorld(tile.q, tile.r);
          const pos = this.project(w.x, elevationToY(tile.elevation) + 0.25, w.z, camera);
          if (!pos.visible || pos.x < 0 || pos.x > window.innerWidth || pos.y < 0 || pos.y > window.innerHeight) continue;

          const label = tile.resource === 'iron' ? 'Iron' : tile.resource === 'coal' ? 'Coal' : 'Timber';
          this.upsertBadge(`res:${tile.key}`, 'map-badge badge-resource', label, pos.x, pos.y, () => this.onClickHex?.(tile.key), seenBadges);
        }
      }

      // 3. Clickable Train Pills & Stalled / Waiting Alerts
      for (const train of Object.values(state.trains)) {
        if (train.parkedInYard) continue;
        const isStall = train.status === 'stalled_coal' || train.status === 'stalled_water';
        const isIdleFull = !isStall && isTrainIdleFull(train);
        const cars = getTrainCarTransforms(state, train);
        const loco = cars[0];
        if (!loco) continue;
        const pos = this.project(loco.x, loco.y + (isStall || isIdleFull ? 0.56 : 0.44), loco.z, camera);
        if (!pos.visible || pos.x < -60 || pos.x > window.innerWidth + 60 || pos.y < -30 || pos.y > window.innerHeight + 30) {
          continue;
        }

        const className = isStall ? 'map-badge badge-stall' : isIdleFull ? 'map-badge badge-full' : 'map-badge badge-train';
        const text = isStall
          ? train.status === 'stalled_coal'
            ? `⚠ ${train.name}: NO COAL — Fix`
            : `⚠ ${train.name}: NO WATER — Fix`
          : isIdleFull
            ? `⏸ ${train.name}: Waiting / Full`
            : `🚂 ${train.name}`;
        this.upsertBadge(`trn:${train.id}`, className, text, pos.x, pos.y, () => this.onClickTrain?.(train.id), seenBadges);
      }

      // 3b. Chief Conductor Pointing Beacon
      const ct = options?.conductorTarget;
      if (ct) {
        let wx: number | null = null;
        let wy = 0;
        let wz = 0;
        if (ct.trainId && state.trains[ct.trainId]) {
          const cars = getTrainCarTransforms(state, state.trains[ct.trainId]);
          if (cars[0]) {
            wx = cars[0].x;
            wy = cars[0].y + 0.82;
            wz = cars[0].z;
          }
        }
        if (wx === null && ct.hexKey && state.tiles[ct.hexKey]) {
          const tile = state.tiles[ct.hexKey];
          const w = hexToWorld(tile.q, tile.r);
          wx = w.x;
          wy = elevationToY(tile.elevation) + 0.82;
          wz = w.z;
        }
        if (wx !== null) {
          const pos = this.project(wx, wy, wz, camera);
          if (pos.visible && pos.x >= -80 && pos.x <= window.innerWidth + 80 && pos.y >= -40 && pos.y <= window.innerHeight + 40) {
            this.upsertBadge(
              'conductor:target',
              `map-badge badge-conductor badge-conductor-${ct.mood}`,
              ct.label,
              pos.x,
              pos.y,
              () => {
                if (this.onClickConductor) this.onClickConductor();
                else if (ct.trainId) this.onClickTrain?.(ct.trainId);
                else if (ct.hexKey) this.onClickHex?.(ct.hexKey);
              },
              seenBadges
            );
          }
        }
      }

      // 4. Floating +$XX popups
      for (const p of this.popups) {
        const pos = this.project(p.x, p.y, p.z, camera);
        if (!pos.visible) continue;
        seenPopups.add(p.id);
        let el = this.popupEls.get(p.id);
        if (!el) {
          el = document.createElement('div');
          el.className = 'float-popup';
          el.style.color = p.color;
          el.textContent = p.text;
          this.popupEls.set(p.id, el);
          this.container.appendChild(el);
        }
        el.style.left = `${pos.x.toFixed(1)}px`;
        el.style.top = `${pos.y.toFixed(1)}px`;
        el.style.opacity = `${Math.max(0, 1 - p.age / 2.2)}`;
      }
    }

    // Remove stale badges/popups without touching active clickable elements
    for (const [key, el] of this.badgeEls.entries()) {
      if (!seenBadges.has(key)) {
        el.remove();
        this.badgeEls.delete(key);
        this.badgeHandlers.delete(key);
      }
    }
    for (const [id, el] of this.popupEls.entries()) {
      if (!seenPopups.has(id)) {
        el.remove();
        this.popupEls.delete(id);
      }
    }
  }
}
