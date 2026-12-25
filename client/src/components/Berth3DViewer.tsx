import { useEffect, useRef, useState } from "react";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { Scenario, Vessel } from "@/lib/berth-model";
import {
  BOLLARD_TYPES,
  DEFAULT_PORTAINERS,
  bayNumberSequence,
  berthwiseOffsetFromStern,
  bollardDisplayPositions,
  defaultMooringOffset,
  MOORING_LINE_LABELS,
  normalizeMooringOffset,
  normalizeBayCount,
  normalizeRowCount,
  normalizeTierCount,
  defaultTierCountForBeam,
  normalizeVesselType,
  segmentOffsets,
  totalQuayLength,
  VESSEL_COLORS,
  getVesselContainerDeckPlan,
  getAssetUrl,
  resolveAutoVesselLayoutPattern,
  isManuallyConfiguredVessel,
} from "@/lib/berth-model";

interface Berth3DViewerProps {
  scenario: Scenario;
}

type ThreeModule = typeof import("three");
type ThreeObject = import("three").Object3D;

const CONTAINER_COLORS_3D = [
  "#e24b3b", "#f08222", "#e5ba18", "#2386c8", "#35965b",
  "#815bb8", "#d5476c", "#17a0a0", "#596c7e",
] as const;
const HULL_STATIONS = [
  [0, 0.72], [0.025, 0.83], [0.08, 0.94], [0.16, 0.98], [0.82, 0.98],
  [0.9, 0.93], [0.95, 0.72], [0.98, 0.4], [1, 0.08],
] as const;
const BERTH_GAP = 4;
const QUAY_EDGE_Z = 0;
const QUAY_TOP_Y = 4;

function stationToX(station: number, total: number): number {
  return total / 2 - station;
}

function addBox(
  THREE: ThreeModule,
  parent: ThreeObject,
  size: [number, number, number],
  position: [number, number, number],
  material: import("three").Material,
) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  parent.add(mesh);
  return mesh;
}

function createHullGeometry(
  THREE: ThreeModule,
  direction: number,
  loa: number,
  beam: number,
  draft: number,
  freeboard: number,
) {
  const crossSection: [number, number][] = [
    [-draft, 0], [-draft * 0.72, -0.48], [0, -0.86], [freeboard * 0.94, -1],
    [freeboard, -0.94], [freeboard, 0.94], [freeboard * 0.94, 1], [0, 0.86], [-draft * 0.72, 0.48],
  ];
  const positions: number[] = [];
  const indices: number[] = [];
  for (const [fraction, fullness] of HULL_STATIONS) {
    const x = direction * (fraction * loa - loa / 2);
    const halfWidth = (beam * fullness) / 2;
    for (const [y, sideFactor] of crossSection) positions.push(x, y, halfWidth * sideFactor);
  }

  const ringSize = crossSection.length;
  for (let station = 0; station < HULL_STATIONS.length - 1; station += 1) {
    for (let side = 0; side < ringSize; side += 1) {
      const nextSide = (side + 1) % ringSize;
      const a = station * ringSize + side;
      const b = station * ringSize + nextSide;
      const c = (station + 1) * ringSize + side;
      const d = (station + 1) * ringSize + nextSide;
      indices.push(a, b, c, b, d, c);
    }
  }

  const sternCenter = positions.length / 3;
  positions.push(direction * -loa / 2, (freeboard - draft) / 2, 0);
  const bowCenter = positions.length / 3;
  positions.push(direction * loa / 2, (freeboard - draft) / 2, 0);
  const lastStation = (HULL_STATIONS.length - 1) * ringSize;
  for (let side = 0; side < ringSize; side += 1) {
    const nextSide = (side + 1) % ringSize;
    indices.push(sternCenter, nextSide, side);
    indices.push(bowCenter, lastStation + side, lastStation + nextSide);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function createDeckGeometry(THREE: ThreeModule, direction: number, loa: number, beam: number) {
  const shape = new THREE.Shape();
  shape.moveTo(direction * -loa / 2, 0);
  for (const [fraction, fullness] of HULL_STATIONS.slice(1)) {
    shape.lineTo(direction * (fraction * loa - loa / 2), (beam * fullness) / 2);
  }
  for (const [fraction, fullness] of [...HULL_STATIONS].reverse()) {
    shape.lineTo(direction * (fraction * loa - loa / 2), -(beam * fullness) / 2);
  }
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.42, bevelEnabled: false, steps: 1 });
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

function createCoscoEmblemTexture(THREE: ThreeModule) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  // Círculo com borda branca
  ctx.beginPath();
  ctx.arc(128, 128, 116, 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = "#015ea8";
  ctx.stroke();

  // Disco azul COSCO interno
  ctx.beginPath();
  ctx.arc(128, 128, 102, 0, Math.PI * 2);
  ctx.fillStyle = "#015ea8";
  ctx.fill();

  // Tipografia e logo náutico
  ctx.fillStyle = "#ffffff";
  ctx.font = "900 38px Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("COSCO", 128, 105);

  ctx.font = "bold 17px Arial, sans-serif";
  ctx.fillText("SHIPPING", 128, 142);

  // Arcos náuticos
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(128, 128, 84, 0.25 * Math.PI, 0.75 * Math.PI);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(128, 128, 84, 1.25 * Math.PI, 1.75 * Math.PI);
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function addTransomNameplate(
  THREE: ThreeModule,
  group: ThreeObject,
  vessel: Vessel,
  direction: number,
  loa: number,
  beam: number,
  deckHeight: number,
) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const vesselName = (vessel.name || "COSCO SHIPPING BRAZIL").toUpperCase();
  const isCosco = /cosco/i.test(vesselName);
  const isDusseldorf = /dusseldorf/i.test(vesselName);
  const isApl = /apl\s*new\s*jersey/i.test(vesselName);
  const isGuaruja = /guaruja/i.test(vesselName);
  const port = isCosco ? "HONG KONG" : isDusseldorf ? "HAMBURG" : isApl ? "MONROVIA" : isGuaruja ? "ITAJAÍ" : "PANAMA";

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#ffffff";
  ctx.font = `900 ${vesselName.length > 20 ? 32 : 40}px Arial, sans-serif`;
  ctx.fillText(vesselName, 256, 100);

  ctx.font = "bold 26px Arial, sans-serif";
  ctx.fillStyle = "#e2e8f0";
  ctx.fillText(port, 256, 160);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({ map: texture, transparent: true, side: THREE.FrontSide, depthWrite: false });
  const w = Math.min(beam * 0.64, 26);
  const h = w * 0.5;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  const sternX = direction * (-loa * 0.495);
  mesh.position.set(sternX, deckHeight * 0.58, 0);
  mesh.rotation.y = direction > 0 ? -Math.PI / 2 : Math.PI / 2;
  group.add(mesh);
}

function addVesselNameplate(
  THREE: ThreeModule,
  group: ThreeObject,
  vessel: Vessel,
  loa: number,
  beam: number,
  freeboard: number,
  direction: number = 1,
) {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 160;
  const context = canvas.getContext("2d");
  if (!context) return;
  const isCosco = /cosco/i.test(vessel.name);
  const isFrioMarathon = /frio\s*marathon/i.test(vessel.name);
  const text = isCosco ? "COSCO SHIPPING" : vessel.name.toUpperCase();
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = `800 ${text.length > 18 ? 68 : 92}px Arial, sans-serif`;
  context.lineWidth = 8;
  context.strokeStyle = isFrioMarathon ? "rgba(255, 255, 255, 0.85)" : "rgba(7, 31, 55, 0.7)";
  context.strokeText(text, canvas.width / 2, canvas.height / 2, canvas.width - 36);
  context.fillStyle = isFrioMarathon ? "#0f172a" : "#ffffff";
  context.fillText(text, canvas.width / 2, canvas.height / 2, canvas.width - 36);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  const materialSea = new THREE.MeshBasicMaterial({ map: texture, transparent: true, side: THREE.FrontSide, depthWrite: false });
  const labelSea = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(loa * 0.48, 190), 3.4), materialSea);
  labelSea.position.set(0, freeboard * 0.46, beam * 0.5 + 0.1);
  group.add(labelSea);

  const materialQuay = new THREE.MeshBasicMaterial({ map: texture, transparent: true, side: THREE.FrontSide, depthWrite: false });
  const labelQuay = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(loa * 0.48, 190), 3.4), materialQuay);
  labelQuay.rotation.y = Math.PI;
  labelQuay.position.set(0, freeboard * 0.46, -(beam * 0.5 + 0.1));
  group.add(labelQuay);

  // Nome do navio na bochecha de proa (Bow shoulder nameplate em ambos os bordos)
  if (isCosco) {
    const bowCanvas = document.createElement("canvas");
    bowCanvas.width = 512;
    bowCanvas.height = 96;
    const bCtx = bowCanvas.getContext("2d");
    if (bCtx) {
      bCtx.textAlign = "center";
      bCtx.textBaseline = "middle";
      bCtx.font = "bold 42px Arial, sans-serif";
      bCtx.fillStyle = "#ffffff";
      bCtx.fillText(vessel.name.toUpperCase(), 256, 48);
      const bTex = new THREE.CanvasTexture(bowCanvas);
      bTex.colorSpace = THREE.SRGBColorSpace;
      const bMat = new THREE.MeshBasicMaterial({ map: bTex, transparent: true, side: THREE.FrontSide, depthWrite: false });

      const bowX = direction * (loa * 0.41);
      const bowWidth = Math.min(18, loa * 0.055);
      // Boreste (starboard)
      const labelStarboard = new THREE.Mesh(new THREE.PlaneGeometry(bowWidth, 2.2), bMat);
      labelStarboard.position.set(bowX, freeboard * 0.72, beam * 0.46);
      labelStarboard.rotation.y = direction * -0.28;
      group.add(labelStarboard);

      // Bombordo (port)
      const labelPort = new THREE.Mesh(new THREE.PlaneGeometry(bowWidth, 2.2), bMat);
      labelPort.position.set(bowX, freeboard * 0.72, -beam * 0.46);
      labelPort.rotation.y = Math.PI + direction * 0.28;
      group.add(labelPort);
    }
  }
}

export const CONTAINER_SKIN_DEFS = [
  {
    id: "verde",
    name: "Verde Atlas",
    sideUrl: getAssetUrl("textures/containers/skin-verde-atlas.png"),
    frontUrl: getAssetUrl("textures/containers/skin-verde-atlas-frente.png"),
    roofColor: "#1d6a45",
  },
  {
    id: "azul",
    name: "Azul Oceânica",
    sideUrl: getAssetUrl("textures/containers/skin-azul-oceanica.png"),
    frontUrl: getAssetUrl("textures/containers/skin-azul-oceanica-frente.png"),
    roofColor: "#1a4f7c",
  },
  {
    id: "terracota",
    name: "Terracota Coral",
    sideUrl: getAssetUrl("textures/containers/skin-terracota-coral.png"),
    frontUrl: getAssetUrl("textures/containers/skin-terracota-coral-frente.png"),
    roofColor: "#b84e2a",
  },
  {
    id: "amarelo",
    name: "Amarelo Terminal",
    sideUrl: getAssetUrl("textures/containers/skin-amarelo-terminal.png"),
    frontUrl: getAssetUrl("textures/containers/skin-amarelo-terminal-frente.png"),
    roofColor: "#d97706",
  },
  {
    id: "branco",
    name: "Branco Nuvem",
    sideUrl: getAssetUrl("textures/containers/skin-branco-nuvem.png"),
    frontUrl: getAssetUrl("textures/containers/skin-branco-nuvem-frente.png"),
    roofColor: "#e2e8f0",
  },
  {
    id: "rosa",
    name: "Rosa Orquídea",
    sideUrl: getAssetUrl("textures/containers/skin-rosa-orquidea.png"),
    frontUrl: getAssetUrl("textures/containers/skin-rosa-orquidea-frente.png"),
    roofColor: "#db2777",
  },
] as const;

function containerSkinHash(vesselSeed: number, column: number, row: number, tier: number, skinCount: number): number {
  let h = (vesselSeed ^ (column * 31337) ^ (row * 65537) ^ (tier * 131071)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h % skinCount;
}

// Cache global para evitar downloads duplicados e lentidão no carregamento 3D
const containerImageCache = new Map<string, HTMLImageElement>();
const pendingCallbacks = new Map<string, Array<(img: HTMLImageElement) => void>>();

/** Pré-carrega todas as texturas de contêiner em background para exibição imediata */
export function preloadContainerTextures(): Promise<void> {
  const urls = CONTAINER_SKIN_DEFS.flatMap((skin) => [skin.sideUrl, skin.frontUrl]);
  return Promise.all(
    urls.map(
      (url) =>
        new Promise<void>((resolve) => {
          const cached = containerImageCache.get(url);
          if (cached && cached.complete && cached.naturalWidth > 0) {
            resolve();
            return;
          }
          loadOrGetImage(url, () => resolve());
        }),
    ),
  ).then(() => undefined);
}

function create1x1Canvas(colorHex: string): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = colorHex;
    ctx.fillRect(0, 0, 1, 1);
  }
  return canvas;
}

function loadOrGetImage(
  url: string,
  onLoaded: (img: HTMLImageElement) => void,
): HTMLImageElement | null {
  const cached = containerImageCache.get(url);
  if (cached && cached.complete && cached.naturalWidth > 0) {
    return cached;
  }
  const pending = pendingCallbacks.get(url);
  if (pending) {
    pending.push(onLoaded);
    return null;
  }
  pendingCallbacks.set(url, [onLoaded]);
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = url;
  img.onload = () => {
    containerImageCache.set(url, img);
    const callbacks = pendingCallbacks.get(url) || [];
    pendingCallbacks.delete(url);
    callbacks.forEach((cb) => {
      try {
        cb(img);
      } catch (err) {
        console.warn("[CaisLab 3D] Erro ao aplicar textura de contêiner:", err);
      }
    });
  };
  img.onerror = (err) => {
    pendingCallbacks.delete(url);
    console.warn(`[CaisLab 3D] Não foi possível carregar textura: ${url}`, err);
  };
  return null;
}

function createContainerSkinMaterials(
  THREE: ThreeModule,
  skin: (typeof CONTAINER_SKIN_DEFS)[number],
  is40ft = false,
  onLoad?: () => void,
) {
  // Placeholder imediato na cor do contêiner para NUNCA exibir faces pretas enquanto carrega
  const placeholder = create1x1Canvas(skin.roofColor);

  const sideTex = new THREE.Texture(placeholder as any);
  sideTex.colorSpace = THREE.SRGBColorSpace;
  sideTex.generateMipmaps = true;
  sideTex.wrapS = THREE.RepeatWrapping;
  sideTex.repeat.x = is40ft ? 2 : 1;
  sideTex.needsUpdate = true;

  const sideTexFlipped = new THREE.Texture(placeholder as any);
  sideTexFlipped.colorSpace = THREE.SRGBColorSpace;
  sideTexFlipped.generateMipmaps = true;
  sideTexFlipped.wrapS = THREE.RepeatWrapping;
  sideTexFlipped.repeat.x = is40ft ? -2 : -1;
  sideTexFlipped.offset.x = 1;
  sideTexFlipped.needsUpdate = true;

  const frontTex = new THREE.Texture(placeholder as any);
  frontTex.colorSpace = THREE.SRGBColorSpace;
  frontTex.generateMipmaps = true;
  frontTex.wrapS = THREE.RepeatWrapping;
  frontTex.repeat.x = 1;
  frontTex.needsUpdate = true;

  const frontTexFlipped = new THREE.Texture(placeholder as any);
  frontTexFlipped.colorSpace = THREE.SRGBColorSpace;
  frontTexFlipped.generateMipmaps = true;
  frontTexFlipped.wrapS = THREE.RepeatWrapping;
  frontTexFlipped.repeat.x = -1;
  frontTexFlipped.offset.x = 1;
  frontTexFlipped.needsUpdate = true;

  const matFront = new THREE.MeshStandardMaterial({
    map: frontTex,
    color: "#ffffff",
    roughness: 0.68,
    metalness: 0.12,
  });
  const matBack = new THREE.MeshStandardMaterial({
    map: frontTexFlipped,
    color: "#ffffff",
    roughness: 0.68,
    metalness: 0.12,
  });
  const matRoof = new THREE.MeshStandardMaterial({
    color: skin.roofColor,
    roughness: 0.78,
    metalness: 0.15,
  });
  const matFloor = new THREE.MeshStandardMaterial({
    color: "#1e293b",
    roughness: 0.9,
    metalness: 0.2,
  });
  const matSide = new THREE.MeshStandardMaterial({
    map: sideTex,
    color: "#ffffff",
    roughness: 0.68,
    metalness: 0.12,
  });
  const matSideFlipped = new THREE.MeshStandardMaterial({
    map: sideTexFlipped,
    color: "#ffffff",
    roughness: 0.68,
    metalness: 0.12,
  });

  const handleSideLoaded = (img: HTMLImageElement) => {
    (sideTex as any).image = img;
    sideTex.needsUpdate = true;
    (sideTexFlipped as any).image = img;
    sideTexFlipped.needsUpdate = true;
    matSide.needsUpdate = true;
    matSideFlipped.needsUpdate = true;
    onLoad?.();
  };

  const handleFrontLoaded = (img: HTMLImageElement) => {
    (frontTex as any).image = img;
    frontTex.needsUpdate = true;
    (frontTexFlipped as any).image = img;
    frontTexFlipped.needsUpdate = true;
    matFront.needsUpdate = true;
    matBack.needsUpdate = true;
    onLoad?.();
  };

  const cachedSide = loadOrGetImage(skin.sideUrl, handleSideLoaded);
  if (cachedSide) {
    handleSideLoaded(cachedSide);
  }

  const cachedFront = loadOrGetImage(skin.frontUrl, handleFrontLoaded);
  if (cachedFront) {
    handleFrontLoaded(cachedFront);
  }

  // BoxGeometry face mapping: 0:+X, 1:-X, 2:+Y, 3:-Y, 4:+Z, 5:-Z
  return [matFront, matBack, matRoof, matFloor, matSide, matSideFlipped];
}

function addVessel(
  THREE: ThreeModule,
  scene: import("three").Scene,
  vessel: Vessel,
  total: number,
  onTextureLoaded?: () => void,
) {
  const direction = vessel.berthingSide === "boreste" ? -1 : 1;
  const loa = Math.max(1, vessel.loa);
  const beam = Math.max(1, vessel.beam);
  const draft = Number.isFinite(vessel.draft) ? Math.max(1, Math.min(18, vessel.draft)) : 10;
  // Altura do convés / borda livre aumentada para escala imponente e realista (11.2m a 15.5m)
  const deckHeight = Math.max(11.2, Math.min(15.5, (draft || 11) * 0.95));
  const shipCenterX = stationToX(vessel.position + loa / 2, total);
  const shipCenterZ = BERTH_GAP + beam / 2;
  const group = new THREE.Group();
  group.position.set(shipCenterX, 0, shipCenterZ);
  group.userData.vesselName = vessel.name;
  scene.add(group);

  const vType = normalizeVesselType(vessel.vesselType ?? (vessel as any).type, vessel.name);
  const isTanker = vType === "chemical-tanker" || vType === "product-tanker" || vType === "tanker";
  const isContainer = vType === "container";
  const isOffshore = vType === "offshore" || vType === "diving-support";
  const isDiving = vType === "diving-support";
  const isResearch = vType === "research-survey";
  const isPipeLayer = isOffshore && (
    (vessel.name?.toUpperCase().includes("SEVEN") ?? false) ||
    (vessel.name?.toUpperCase().includes("PIPE") ?? false) ||
    ((vessel as any).type?.toUpperCase().includes("PIPE") ?? false) ||
    ((vessel as any).type?.toUpperCase().includes("PLSV") ?? false)
  );

  // Cor do casco:
  // - FRIO MARATHON: Branco puro marítimo (#f8fafc) com fundo e linha d'água vermelho vinho (#881337)
  // - COSCO: Azul Royal marítimo oficial (#015ea8) das fotos de referência
  // - Tanker: azul-claro marítimo da foto de referência (#5da8bc)
  // - Offshore / Diving: vermelho vibrante (#dc2626) como DOF/Subsea 7 ou azul marítimo (#0284c7) como MMC/PSV
  // - Research / Survey (ex: OCEAN MERMAID): azul marinho oceanográfico (#1e40af)
  // - Container / Outros: conforme paleta selecionada
  const isCosco = typeof vessel.name === "string" && /cosco/i.test(vessel.name);
  const isFrioMarathon = typeof vessel.name === "string" && /frio\s*marathon/i.test(vessel.name);
  const hullColor = isFrioMarathon
    ? "#f8fafc"
    : isCosco
    ? "#015ea8"
    : isTanker
    ? "#5da8bc"
    : isOffshore
    ? (isPipeLayer ? (vessel.color === "blue" ? "#0284c7" : "#dc2626") : (vessel.color === "orange" ? "#dc2626" : vessel.color === "teal" ? "#0f766e" : "#0284c7"))
    : isResearch
    ? "#1e40af"
    : (VESSEL_COLORS[vessel.color]?.stroke ?? "#285a78");

  const hullMaterial = new THREE.MeshStandardMaterial({
    color: hullColor,
    roughness: isFrioMarathon ? 0.42 : isCosco ? 0.50 : 0.58,
    metalness: isCosco ? 0.16 : 0.12,
    side: THREE.DoubleSide,
  });
  const hull = new THREE.Mesh(createHullGeometry(THREE, direction, loa, beam, draft, deckHeight), hullMaterial);
  group.add(hull);

  if (isFrioMarathon) {
    // Fundo submerso e linha d'água em vermelho vinho naval (#881337 / boot-topping) característico do Frio Marathon
    const redBottomMat = new THREE.MeshStandardMaterial({ color: "#881337", roughness: 0.65 });
    const bootTop = addBox(THREE, group, [loa * 0.94, draft * 0.95, beam * 0.95], [0, -draft * 0.48, 0], redBottomMat);
    const bulbMat = new THREE.MeshStandardMaterial({ color: "#881337", roughness: 0.65 });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(beam * 0.22, 12, 10), bulbMat);
    bulb.scale.set(1.6, 0.9, 0.85);
    bulb.position.set(direction * (loa * 0.49), -draft * 0.55, 0);
    group.add(bulb);
  }

  if (isOffshore) {
    // Propulsores Azimutais duplos na popa (Azimuth Thruster Pods com hélices em bronze)
      const thrusterX = -direction * (loa * 0.43);
      [-beam * 0.22, beam * 0.22].forEach((tz) => {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, draft * 0.55, 8), new THREE.MeshStandardMaterial({ color: "#1e293b" }));
        leg.position.set(thrusterX, -draft * 0.65, tz);
        group.add(leg);
        const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 1.4, 16, 1, true), new THREE.MeshStandardMaterial({ color: "#7f1d1d", side: THREE.DoubleSide }));
        nozzle.rotation.z = Math.PI / 2;
        nozzle.position.set(thrusterX, -draft * 0.88, tz);
        group.add(nozzle);
        const hub = new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 8), new THREE.MeshStandardMaterial({ color: "#ca8a04", metalness: 0.8, roughness: 0.3 }));
        hub.position.set(thrusterX, -draft * 0.88, tz);
        group.add(hub);
      });
  }

  const deckColor = isFrioMarathon ? "#cbd5e1" : isTanker ? "#94a3b8" : isOffshore ? "#9a5b32" : isResearch ? "#334155" : "#314957";
  const deckMaterial = new THREE.MeshStandardMaterial({
    color: deckColor,
    roughness: 0.86,
    side: THREE.DoubleSide,
  });
  const deck = new THREE.Mesh(createDeckGeometry(THREE, direction, loa, beam), deckMaterial);
  deck.position.y = deckHeight - 0.37;
  group.add(deck);

  const darkDetailMaterial = new THREE.MeshStandardMaterial({ color: "#1e293b", roughness: 0.7 });
  const windowMaterial = new THREE.MeshStandardMaterial({ color: "#0f2331", roughness: 0.25, metalness: 0.5 });

  if (isOffshore) {
    // =========================================================================
    // ⚓ MODELO OFFSHORE / SUPPLY SHIP / DIVING SUPPORT (DOF, MMC, PSV)
    // =========================================================================
    const fwdHouseX = direction * (loa * 0.24);
    const houseLen = Math.max(14, Math.min(loa * 0.30, 36));
    const houseH = 12.8;
    const houseMat = new THREE.MeshStandardMaterial({ color: "#f8fafc", roughness: 0.6 });
    const woodDeckMat = new THREE.MeshStandardMaterial({ color: "#a06034", roughness: 0.85 });
    const safetyYellowMat = new THREE.MeshStandardMaterial({ color: "#eab308", roughness: 0.4 });
    const orangeLifeboatMat = new THREE.MeshStandardMaterial({ color: "#ea580c", roughness: 0.35 });
    const subseaBlueMat = new THREE.MeshStandardMaterial({ color: "#1e3a8a", roughness: 0.5, metalness: 0.3 });

    // 1. Bloco de Acomodações de Proa
    addBox(THREE, group, [houseLen, houseH, beam * 0.82], [fwdHouseX, deckHeight + houseH / 2, 0], houseMat);

    // Decks e vigias intermediárias
    for (let f = 1; f < 4; f += 1) {
      const fY = deckHeight + f * 3.1;
      addBox(THREE, group, [houseLen * 1.02, 0.22, beam * 0.84], [fwdHouseX, fY, 0], darkDetailMaterial);
      addBox(THREE, group, [0.1, 0.45, beam * 0.58], [fwdHouseX + direction * (houseLen * 0.51), fY + 1.2, 0], windowMaterial);
    }

    // 2. Nichos embutidos para Baleeiras Fechadas (como nas fotos DOF e MMC)
    [-beam * 0.43, beam * 0.43].forEach((lz) => {
      addBox(THREE, group, [7.2, 2.4, 2.5], [fwdHouseX, deckHeight + 4.5, lz], orangeLifeboatMat);
      for (const lx of [-2.6, 2.6]) {
        addBox(THREE, group, [0.35, 3.2, 0.45], [fwdHouseX + lx, deckHeight + 5.1, lz + (lz > 0 ? -0.85 : 0.85)], darkDetailMaterial);
      }
    });

    // 3. Passadiço Panorâmico 360° (Wheelhouse com posto DP na ré e navegação na proa)
    const bridgeY = deckHeight + houseH;
    const bridgeH = 3.9;
    const bridgeLen = houseLen * 0.72;
    const bridgeW = Math.max(beam * 0.94, beam + 0.4);
    addBox(THREE, group, [bridgeLen, bridgeH, bridgeW], [fwdHouseX, bridgeY + bridgeH / 2, 0], houseMat);

    // Janelas de navegação voltadas para a PROA (+direction)
    addBox(THREE, group, [0.25, 1.45, bridgeW * 0.92], [fwdHouseX + direction * (bridgeLen * 0.5 + 0.05), bridgeY + bridgeH * 0.58, 0], windowMaterial);
    // Janelas de comando DP voltadas para o CONVÉS DE RÉ (-direction)
    addBox(THREE, group, [0.25, 1.45, bridgeW * 0.92], [fwdHouseX - direction * (bridgeLen * 0.5 + 0.05), bridgeY + bridgeH * 0.58, 0], windowMaterial);
    // Janelas laterais
    [-bridgeW * 0.49, bridgeW * 0.49].forEach((wz) => {
      addBox(THREE, group, [bridgeLen * 0.8, 1.3, 0.2], [fwdHouseX, bridgeY + bridgeH * 0.58, wz], windowMaterial);
    });

    // 4. Teto do Passadiço (Monkey Island)
    const roofY = bridgeY + bridgeH;
    addBox(THREE, group, [bridgeLen * 1.04, 0.35, bridgeW * 1.02], [fwdHouseX, roofY + 0.18, 0], houseMat);

    // Mastro de radares & sensores DP
    const radarTower = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.55, 7.5, 8), darkDetailMaterial);
    radarTower.position.set(fwdHouseX, roofY + 4.0, 0);
    group.add(radarTower);
    addBox(THREE, group, [0.4, 0.35, 5.0], [fwdHouseX, roofY + 5.8, 0], darkDetailMaterial);
    addBox(THREE, group, [0.35, 0.32, 4.2], [fwdHouseX, roofY + 7.5, 0], new THREE.MeshStandardMaterial({ color: "#ffffff" }));

    // Cúpulas Satcom esféricas brancas
    [-beam * 0.25, beam * 0.25].forEach((dz) => {
      const satcom = new THREE.Mesh(new THREE.SphereGeometry(1.2, 14, 12), new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.3 }));
      satcom.position.set(fwdHouseX - direction * (bridgeLen * 0.2), roofY + 1.4, dz);
      group.add(satcom);
    });

    // Canhões de combate a incêndio FiFi (vermelhos)
    [-beam * 0.16, beam * 0.16].forEach((fz) => {
      const fifi = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 1.4, 8), new THREE.MeshStandardMaterial({ color: "#dc2626" }));
      fifi.position.set(fwdHouseX + direction * (bridgeLen * 0.32), roofY + 0.9, fz);
      group.add(fifi);
    });

    // Chaminés gêmeas compactas nas bordas de ré da casaria
    [-beam * 0.32, beam * 0.32].forEach((cz) => {
      addBox(THREE, group, [2.8, 8.5, 1.8], [fwdHouseX - direction * (houseLen * 0.44), deckHeight + 4.25, cz], houseMat);
      const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 2.2, 8), darkDetailMaterial);
      exhaust.position.set(fwdHouseX - direction * (houseLen * 0.44), deckHeight + 9.4, cz);
      group.add(exhaust);
    });

    // 5. Hangar / Mezanino Coberto na face de ré da casaria
    const hangarX = fwdHouseX - direction * (houseLen * 0.5 + 2.5);
    addBox(THREE, group, [5.0, 5.2, beam * 0.72], [hangarX, deckHeight + 2.6, 0], new THREE.MeshStandardMaterial({ color: "#e2e8f0" }));
    const winchDrum = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, beam * 0.4, 12), new THREE.MeshStandardMaterial({ color: "#334155" }));
    winchDrum.rotation.z = Math.PI / 2;
    winchDrum.position.set(hangarX, deckHeight + 2.2, 0);
    group.add(winchDrum);

    // 6. Enorme Convés Aberto de Carga na Popa (Aft Cargo Deck em Madeira)
    const aftDeckStart = fwdHouseX - direction * (houseLen * 0.5 + 5.0);
    const aftDeckEnd = -direction * (loa * 0.47);
    const aftDeckLen = Math.abs(aftDeckEnd - aftDeckStart);
    const aftDeckCenterX = (aftDeckStart + aftDeckEnd) / 2;

    addBox(THREE, group, [aftDeckLen, 0.38, beam * 0.86], [aftDeckCenterX, deckHeight + 0.19, 0], woodDeckMat);

    // Trilhos de peação de carga em aço
    for (let track = -2; track <= 2; track += 1) {
      addBox(THREE, group, [aftDeckLen * 0.98, 0.08, 0.18], [aftDeckCenterX, deckHeight + 0.42, track * (beam * 0.16)], darkDetailMaterial);
    }

    // 7. Amuradas Laterais Robustas (Crash Rails) com corrimão amarelo e aberturas diagonais
    const railHeight = 2.8;
    for (const side of [-1, 1]) {
      const railZ = side * (beam * 0.44);
      addBox(THREE, group, [aftDeckLen, railHeight, 0.32], [aftDeckCenterX, deckHeight + railHeight / 2, railZ], hullMaterial);
      addBox(THREE, group, [aftDeckLen, 0.22, 0.36], [aftDeckCenterX, deckHeight + railHeight + 0.11, railZ], safetyYellowMat);

      // Marcações e aberturas diagonais de alívio (Freeing Ports)
      const slotCount = Math.max(4, Math.min(8, Math.floor(aftDeckLen / 9)));
      for (let s = 0; s < slotCount; s += 1) {
        const sx = aftDeckStart + (aftDeckEnd - aftDeckStart) * ((s + 0.5) / slotCount);
        const slot = addBox(THREE, group, [1.4, 1.2, 0.4], [sx, deckHeight + 1.2, railZ], darkDetailMaterial);
        slot.rotation.y = direction * 0.35;
      }

      // Manifolds internos de abastecimento offshore (lama, combustível, água doce)
      for (let m = 0; m < 3; m += 1) {
        const mx = aftDeckCenterX + (m - 1) * 6.5;
        const mfPipe = new THREE.Mesh(
          new THREE.CylinderGeometry(0.18, 0.18, 1.4, 8),
          m === 0 ? new THREE.MeshStandardMaterial({ color: "#dc2626" }) : m === 1 ? new THREE.MeshStandardMaterial({ color: "#2563eb" }) : safetyYellowMat
        );
        mfPipe.position.set(mx, deckHeight + 1.4, railZ - side * 0.35);
        group.add(mfPipe);
      }
    }

    // 8. Rolo de Popa (Stern Roller) no espelho
    const sternRoller = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, beam * 0.48, 16), darkDetailMaterial);
    sternRoller.rotation.x = Math.PI / 2;
    sternRoller.position.set(aftDeckEnd, deckHeight + 0.65, 0);
    group.add(sternRoller);

    // 9. Equipamento Especial Offshore: VLS Torre + Bobinas para Pipe Layer (SEVEN RIO / PLSV) ou Guindaste para PSV / Diving
    if (isPipeLayer) {
      // 9a. Torre VLS de Lançamento Vertical de Linhas Flexíveis / Dutos
      const vlsX = fwdHouseX - direction * (houseLen * 0.5 + 4.2);
      const vlsH = 22.0; // Altura da torre acima do convés (~33m acima d'água)
      const vlsW = beam * 0.44;
      const vlsL = 6.8;
      const vlsTilt = direction * 0.16; // Leve inclinação angular operacional em direção à ré
      const vlsMat = new THREE.MeshStandardMaterial({ color: "#eab308", metalness: 0.35, roughness: 0.5 }); // Amarelo industrial Subsea 7
      const vlsDarkMat = new THREE.MeshStandardMaterial({ color: "#1e293b", roughness: 0.6 });

      const towerGroup = new THREE.Group();
      towerGroup.position.set(vlsX, deckHeight, 0);
      towerGroup.rotation.z = vlsTilt;

      // Colunas estruturais mestras da torre VLS (quatro pilares treliçados)
      [-vlsW * 0.42, vlsW * 0.42].forEach((cz) => {
        for (const cx of [-vlsL * 0.38, vlsL * 0.38]) {
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.52, vlsH, 8), vlsMat);
          col.position.set(cx, vlsH / 2, cz);
          towerGroup.add(col);
        }
        addBox(THREE, towerGroup, [vlsL * 0.85, 0.45, 0.4], [0, vlsH * 0.45, cz], vlsMat);
        addBox(THREE, towerGroup, [vlsL * 0.85, 0.5, 0.45], [0, vlsH * 0.92, cz], vlsMat);
      });

      // Travessas horizontais e passadiços de manutenção da torre
      for (let th = 0.25; th <= 0.85; th += 0.2) {
        addBox(THREE, towerGroup, [vlsL * 0.85, 0.35, vlsW * 0.92], [0, vlsH * th, 0], vlsDarkMat);
      }

      // Roda Alinhadora Superior (Aligner Wheel / Chute arch)
      const alignerWheel = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 2.0, 20), vlsMat);
      alignerWheel.rotation.x = Math.PI / 2;
      alignerWheel.position.set(0, vlsH + 0.6, 0);
      towerGroup.add(alignerWheel);

      const alignerCore = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 2.2, 16), vlsDarkMat);
      alignerCore.rotation.x = Math.PI / 2;
      alignerCore.position.set(0, vlsH + 0.6, 0);
      towerGroup.add(alignerCore);

      // Tensionadores de Esteiras (Track Tensioners) dentro da torre
      [vlsH * 0.38, vlsH * 0.68].forEach((th) => {
        addBox(THREE, towerGroup, [2.4, 2.8, 2.2], [0, th, 0], vlsDarkMat);
        addBox(THREE, towerGroup, [2.6, 0.8, 1.8], [0, th, 0], safetyYellowMat);
      });

      // Linha Flexível / Duto sendo lançado descendo pelo centro da torre até o moonpool
      const pipeCylinder = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, vlsH + 3, 10), new THREE.MeshStandardMaterial({ color: "#ea580c", roughness: 0.4 }));
      pipeCylinder.position.set(0, vlsH / 2, 0);
      towerGroup.add(pipeCylinder);

      group.add(towerGroup);

      // Mesa de Trabalho e Hang-off Clamp no convés
      addBox(THREE, group, [vlsL * 1.1, 1.2, vlsW * 1.15], [vlsX, deckHeight + 0.6, 0], darkDetailMaterial);

      // 9b. Carrosséis de Dutos Flexíveis sobre o Convés (Pipe Reels / Underdeck Carousels)
      const reelCoilMat = new THREE.MeshStandardMaterial({ color: "#b45309", roughness: 0.7 });
      const reelFlangeMat = new THREE.MeshStandardMaterial({ color: "#334155", metalness: 0.4, roughness: 0.5 });

      const reel1X = aftDeckCenterX + direction * (aftDeckLen * 0.12);
      const reel1R = Math.min(beam * 0.36, 10.5);
      const reelH = 4.2;

      // Bobina 1
      const reel1 = new THREE.Mesh(new THREE.CylinderGeometry(reel1R, reel1R, reelH, 24), reelCoilMat);
      reel1.position.set(reel1X, deckHeight + reelH / 2 + 0.2, 0);
      group.add(reel1);
      const f1Top = new THREE.Mesh(new THREE.CylinderGeometry(reel1R * 1.05, reel1R * 1.05, 0.3, 24), reelFlangeMat);
      f1Top.position.set(reel1X, deckHeight + reelH + 0.2, 0);
      group.add(f1Top);
      const hub1 = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, reelH + 1.2, 16), darkDetailMaterial);
      hub1.position.set(reel1X, deckHeight + (reelH + 1.2) / 2, 0);
      group.add(hub1);

      // Bobina 2 (à ré)
      const reel2X = aftDeckCenterX - direction * (aftDeckLen * 0.26);
      const reel2R = Math.min(beam * 0.32, 9.5);
      const reel2 = new THREE.Mesh(new THREE.CylinderGeometry(reel2R, reel2R, reelH, 24), reelCoilMat);
      reel2.position.set(reel2X, deckHeight + reelH / 2 + 0.2, 0);
      group.add(reel2);
      const f2Top = new THREE.Mesh(new THREE.CylinderGeometry(reel2R * 1.05, reel2R * 1.05, 0.3, 24), reelFlangeMat);
      f2Top.position.set(reel2X, deckHeight + reelH + 0.2, 0);
      group.add(f2Top);
      const hub2 = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, reelH + 1.2, 16), darkDetailMaterial);
      hub2.position.set(reel2X, deckHeight + (reelH + 1.2) / 2, 0);
      group.add(hub2);

      // Calha aérea de direcionamento dos dutos dos carrosséis para a torre VLS
      addBox(THREE, group, [Math.abs(vlsX - reel1X), 0.6, 1.4], [(vlsX + reel1X) / 2, deckHeight + 4.8, 0], vlsDarkMat);

      // 9c. Guindaste Subsea Heavy-Lift Knuckle-Boom AHC (400t) a boreste/bombordo
      const craneBaseX = vlsX - direction * 6.5;
      const craneZ = direction * (beam * 0.33);
      const cranePedestal = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.8, 8.5, 14), vlsDarkMat);
      cranePedestal.position.set(craneBaseX, deckHeight + 4.25, craneZ);
      group.add(cranePedestal);
      addBox(THREE, group, [3.8, 2.8, 3.2], [craneBaseX, deckHeight + 9.6, craneZ], vlsMat);
      const boom1Len = loa * 0.20;
      const boom1 = addBox(THREE, group, [boom1Len, 1.1, 1.1], [craneBaseX - direction * (boom1Len * 0.45), deckHeight + 12.0, craneZ], vlsMat);
      boom1.rotation.z = direction * 0.22;
      const boom2Len = loa * 0.16;
      const boom2 = addBox(THREE, group, [boom2Len, 0.85, 0.85], [craneBaseX - direction * (boom1Len * 0.85 + boom2Len * 0.42), deckHeight + 13.6, craneZ], vlsMat);
      boom2.rotation.z = -direction * 0.08;
      const craneCable = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 9.0, 6), darkDetailMaterial);
      craneCable.position.set(craneBaseX - direction * (boom1Len * 0.85 + boom2Len * 0.8), deckHeight + 8.8, craneZ);
      group.add(craneCable);
      addBox(THREE, group, [1.1, 1.4, 1.1], [craneBaseX - direction * (boom1Len * 0.85 + boom2Len * 0.8), deckHeight + 4.2, craneZ], safetyYellowMat);
    } else {
      const craneMat = isDiving ? new THREE.MeshStandardMaterial({ color: "#1e3a8a", metalness: 0.4 }) : subseaBlueMat;
      const craneBaseX = fwdHouseX - direction * (houseLen * 0.5 + 4.5);
      const craneZ = direction * (beam * 0.28);
      const cranePedestal = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.5, 7.8, 12), craneMat);
      cranePedestal.position.set(craneBaseX, deckHeight + 3.9, craneZ);
      group.add(cranePedestal);
      addBox(THREE, group, [3.2, 2.4, 2.6], [craneBaseX, deckHeight + 8.8, craneZ], craneMat);
      addBox(THREE, group, [1.4, 1.2, 1.8], [craneBaseX - direction * 1.6, deckHeight + 9.0, craneZ], darkDetailMaterial);
      const boomLen = loa * 0.28;
      const craneBoom = addBox(THREE, group, [boomLen, 0.9, 0.9], [craneBaseX - direction * (boomLen * 0.42), deckHeight + 11.2, craneZ], craneMat);
      craneBoom.rotation.z = direction * 0.18;
      const craneCable = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 6.5, 6), darkDetailMaterial);
      craneCable.position.set(craneBaseX - direction * (boomLen * 0.85), deckHeight + 8.0, craneZ);
      group.add(craneCable);
      addBox(THREE, group, [0.8, 1.2, 0.8], [craneBaseX - direction * (boomLen * 0.85), deckHeight + 4.8, craneZ], safetyYellowMat);
    }

    // 10. Bote de Resgate Rápido (FRC - Fast Rescue Craft) em Turco
    const frcZ = -direction * (beam * 0.42);
    const frcX = fwdHouseX - direction * (houseLen * 0.3);
    const frcMat = new THREE.MeshStandardMaterial({ color: "#ea580c", roughness: 0.4 });
    addBox(THREE, group, [5.2, 1.4, 2.0], [frcX, deckHeight + 3.8, frcZ], frcMat);
    addBox(THREE, group, [0.3, 2.8, 0.3], [frcX, deckHeight + 4.5, frcZ + (frcZ > 0 ? -0.8 : 0.8)], darkDetailMaterial);

    // Castelo de proa elevado e fechado (flared forecastle)
    const fwdBowX = direction * (loa * 0.44);
    addBox(THREE, group, [loa * 0.12, 3.2, beam * 0.74], [fwdBowX, deckHeight + 1.6, 0], hullMaterial);

    if (isPipeLayer) {
      // 🚁 Helideck Suspenso sobre a Proa (Típico PLSV Subsea 7 / Seven Rio)
      const heliR = Math.min(beam * 0.44, 12.0);
      const heliY = deckHeight + 6.2;
      const heliX = direction * (loa * 0.45);

      // Plataforma Octagonal do Helideck
      const heliMat = new THREE.MeshStandardMaterial({ color: "#1e293b", roughness: 0.85 });
      const heliDeck = new THREE.Mesh(new THREE.CylinderGeometry(heliR, heliR, 0.38, 8), heliMat);
      heliDeck.position.set(heliX, heliY, 0);
      group.add(heliDeck);

      // Círculo de toque Verde do Helideck
      const circleMat = new THREE.MeshStandardMaterial({ color: "#16a34a", roughness: 0.6 });
      const heliCircle = new THREE.Mesh(new THREE.CylinderGeometry(heliR * 0.72, heliR * 0.72, 0.42, 16), circleMat);
      heliCircle.position.set(heliX, heliY + 0.02, 0);
      group.add(heliCircle);

      const heliInner = new THREE.Mesh(new THREE.CylinderGeometry(heliR * 0.58, heliR * 0.58, 0.44, 16), heliMat);
      heliInner.position.set(heliX, heliY + 0.03, 0);
      group.add(heliInner);

      // Letra "H" Amarela de Aterrissagem
      addBox(THREE, group, [heliR * 0.55, 0.46, heliR * 0.14], [heliX, heliY + 0.04, 0], safetyYellowMat);
      addBox(THREE, group, [heliR * 0.14, 0.46, heliR * 0.50], [heliX - heliR * 0.20, heliY + 0.04, 0], safetyYellowMat);
      addBox(THREE, group, [heliR * 0.14, 0.46, heliR * 0.50], [heliX + heliR * 0.20, heliY + 0.04, 0], safetyYellowMat);

      // Pilares de Suporte estrutural do Helideck ancorados no castelo de proa
      const pilarMat = new THREE.MeshStandardMaterial({ color: "#f8fafc", metalness: 0.2, roughness: 0.6 });
      const legOffsets = [
        [-heliR * 0.55, -heliR * 0.55],
        [-heliR * 0.55, heliR * 0.55],
        [heliR * 0.55, -heliR * 0.55],
        [heliR * 0.55, heliR * 0.55],
      ];
      legOffsets.forEach(([dx, dz]) => {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 4.6, 8), pilarMat);
        leg.position.set(heliX + dx * 0.8, deckHeight + 3.9, dz * 0.8);
        group.add(leg);
      });

      // Rede de segurança perimetral (Safety Netting)
      const netMat = new THREE.MeshStandardMaterial({ color: "#475569", roughness: 0.7 });
      const safetyRim = new THREE.Mesh(new THREE.CylinderGeometry(heliR * 1.08, heliR * 1.08, 0.15, 8), netMat);
      safetyRim.position.set(heliX, heliY - 0.1, 0);
      group.add(safetyRim);
    } else {
      const bowMast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 5.2, 8), new THREE.MeshStandardMaterial({ color: "#ffffff" }));
      bowMast.position.set(direction * (loa * 0.48), deckHeight + 4.2, 0);
      group.add(bowMast);
    }
  } else if (isResearch) {
    // =========================================================================
    // 🛰️ MODELO RESEARCH SURVEY VESSEL (ex: OCEAN MERMAID, Fugro, Oceanográfico)
    // Superestrutura Meio-Proa, Convés Científico Livre na Popa com Pórtico A
    // =========================================================================
    const fwdHouseX = direction * (loa * 0.16);
    const houseLen = Math.max(16, Math.min(loa * 0.28, 38));
    const houseH = 11.5;
    const houseMat = new THREE.MeshStandardMaterial({ color: "#f8fafc", roughness: 0.6 });
    const safetyOrangeMat = new THREE.MeshStandardMaterial({ color: "#ea580c", roughness: 0.4 });
    const oceanBlueMat = new THREE.MeshStandardMaterial({ color: "#1e40af", roughness: 0.5 });
    const brightYellowMat = new THREE.MeshStandardMaterial({ color: "#eab308", roughness: 0.4 });

    // 1. Bloco de Acomodações e Laboratórios Científicos
    addBox(THREE, group, [houseLen, houseH, beam * 0.82], [fwdHouseX, deckHeight + houseH / 2, 0], houseMat);

    // Decks e janelas horizontais dos laboratórios (química, biologia, acústica)
    for (let f = 1; f < 3; f += 1) {
      const fY = deckHeight + f * 3.4;
      addBox(THREE, group, [houseLen * 1.02, 0.2, beam * 0.84], [fwdHouseX, fY, 0], darkDetailMaterial);
      addBox(THREE, group, [0.1, 0.5, beam * 0.62], [fwdHouseX + direction * (houseLen * 0.51), fY + 1.2, 0], windowMaterial);
      [-beam * 0.415, beam * 0.415].forEach((wz) => {
        addBox(THREE, group, [houseLen * 0.7, 0.5, 0.1], [fwdHouseX, fY + 1.2, wz], windowMaterial);
      });
    }

    // 2. Passadiço Panorâmico de Navegação e Pesquisa (Observation Wheelhouse)
    const bridgeY = deckHeight + houseH;
    const bridgeH = 3.8;
    const bridgeLen = houseLen * 0.74;
    const bridgeW = Math.max(beam * 0.94, beam + 0.5);
    addBox(THREE, group, [bridgeLen, bridgeH, bridgeW], [fwdHouseX, bridgeY + bridgeH / 2, 0], houseMat);

    // Janelas panorâmicas à proa
    addBox(THREE, group, [0.25, 1.4, bridgeW * 0.9], [fwdHouseX + direction * (bridgeLen * 0.5 + 0.05), bridgeY + bridgeH * 0.56, 0], windowMaterial);
    // Janelas de observação à ré voltadas para os guinchos e pórtico A
    addBox(THREE, group, [0.25, 1.4, bridgeW * 0.9], [fwdHouseX - direction * (bridgeLen * 0.5 + 0.05), bridgeY + bridgeH * 0.56, 0], windowMaterial);
    [-bridgeW * 0.49, bridgeW * 0.49].forEach((wz) => {
      addBox(THREE, group, [bridgeLen * 0.8, 1.3, 0.2], [fwdHouseX, bridgeY + bridgeH * 0.56, wz], windowMaterial);
    });

    // 3. Teto do Passadiço e Mastro Científico
    const roofY = bridgeY + bridgeH;
    addBox(THREE, group, [bridgeLen * 1.03, 0.35, bridgeW * 1.02], [fwdHouseX, roofY + 0.18, 0], houseMat);

    // Torre do mastro oceanográfico com sensores meteorológicos e radares
    const mastX = fwdHouseX;
    const mastTower = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.55, 9.2, 8), darkDetailMaterial);
    mastTower.position.set(mastX, roofY + 4.6, 0);
    group.add(mastTower);
    addBox(THREE, group, [0.35, 0.35, 5.8], [mastX, roofY + 6.8, 0], darkDetailMaterial);
    addBox(THREE, group, [0.3, 0.3, 4.2], [mastX, roofY + 8.8, 0], new THREE.MeshStandardMaterial({ color: "#ffffff" }));

    // Cúpulas Satcom esféricas (Comunicações de dados científicos)
    [-beam * 0.28, 0, beam * 0.28].forEach((dz, idx) => {
      const satcom = new THREE.Mesh(new THREE.SphereGeometry(idx === 1 ? 1.4 : 1.1, 14, 12), new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.3 }));
      satcom.position.set(mastX - direction * (bridgeLen * 0.2), roofY + 1.4, dz);
      group.add(satcom);
    });

    // Chaminés duplas compactas logo na ré da casaria
    const funnelX = fwdHouseX - direction * (houseLen * 0.46);
    [-beam * 0.24, beam * 0.24].forEach((fz) => {
      addBox(THREE, group, [2.8, 5.2, 1.6], [funnelX, deckHeight + houseH * 0.75, fz], oceanBlueMat);
      const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 2.0, 8), darkDetailMaterial);
      exhaust.position.set(funnelX, deckHeight + houseH * 0.75 + 3.4, fz);
      group.add(exhaust);
    });

    // 4. Lancha de Pesquisa Hidrográfica / Rescue Boat em Turco
    const boatZ = -direction * (beam * 0.43);
    const boatX = fwdHouseX - direction * (houseLen * 0.15);
    addBox(THREE, group, [6.2, 1.6, 2.3], [boatX, deckHeight + 4.2, boatZ], safetyOrangeMat);
    addBox(THREE, group, [0.4, 3.2, 0.4], [boatX, deckHeight + 4.8, boatZ + (boatZ > 0 ? -0.8 : 0.8)], darkDetailMaterial);

    // 5. Convés de Operações Científicas de Ré (Aft Working Survey Deck)
    const aftDeckStart = fwdHouseX - direction * (houseLen * 0.52);
    const aftDeckEnd = -direction * (loa * 0.48);
    const surveyDeckLen = Math.abs(aftDeckEnd - aftDeckStart);

    // Amuradas de proteção do convés de pesquisa
    [-beam * 0.47, beam * 0.47].forEach((bz) => {
      addBox(THREE, group, [surveyDeckLen * 0.95, 1.35, 0.35], [(aftDeckStart + aftDeckEnd) / 2, deckHeight + 0.68, bz], hullMaterial);
    });

    // Pórtico A Hidráulico na Popa (Hydraulic Stern A-Frame) - Ícone de navios de pesquisa
    const aFrameX = aftDeckEnd;
    const aFrameH = Math.max(9.0, beam * 0.45);
    const aFrameW = beam * 0.62;
    [-aFrameW / 2, aFrameW / 2].forEach((az) => {
      const leg = addBox(THREE, group, [0.75, aFrameH, 0.75], [aFrameX, deckHeight + aFrameH / 2, az], safetyOrangeMat);
      // Inclinação para fora da popa para lançamento de equipamentos
      leg.rotation.z = -direction * 0.24;
    });
    // Viga transversal superior do A-Frame
    const topBarX = aFrameX - direction * (aFrameH * Math.sin(0.24));
    const topBarY = deckHeight + aFrameH * Math.cos(0.24);
    addBox(THREE, group, [0.85, 0.9, aFrameW * 1.05], [topBarX, topBarY, 0], safetyOrangeMat);
    // Roldana / Bloco de cabo central no topo
    const sheave = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.4, 14), darkDetailMaterial);
    sheave.rotation.x = Math.PI / 2;
    sheave.position.set(topBarX, topBarY - 0.7, 0);
    group.add(sheave);

    // Cilindros hidráulicos de acionamento do A-Frame
    [-aFrameW * 0.44, aFrameW * 0.44].forEach((cz) => {
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 4.8, 8), new THREE.MeshStandardMaterial({ color: "#94a3b8", metalness: 0.8 }));
      cyl.rotation.z = -direction * 0.55;
      cyl.position.set(aFrameX + direction * 2.2, deckHeight + 2.5, cz);
      group.add(cyl);
    });

    // 6. Guinchos Oceanográficos de Cabo e Roseta CTD
    const winchX = aftDeckStart - direction * 3.5;
    [-beam * 0.22, beam * 0.22].forEach((wz) => {
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 1.8, 14), oceanBlueMat);
      drum.rotation.x = Math.PI / 2;
      drum.position.set(winchX, deckHeight + 1.2, wz);
      group.add(drum);
      addBox(THREE, group, [1.8, 1.8, 0.3], [winchX, deckHeight + 1.2, wz - 1.0], darkDetailMaterial);
      addBox(THREE, group, [1.8, 1.8, 0.3], [winchX, deckHeight + 1.2, wz + 1.0], darkDetailMaterial);
    });

    // 7. Equipamento CTD Rosette (Amostrador de água com carrossel cilíndrico)
    const ctdX = aftDeckStart - direction * 7.5;
    const ctdZ = direction * (beam * 0.25);
    const ctdFrame = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 2.6, 12), new THREE.MeshStandardMaterial({ color: "#e2e8f0", roughness: 0.4, metalness: 0.5 }));
    ctdFrame.position.set(ctdX, deckHeight + 1.3, ctdZ);
    group.add(ctdFrame);
    addBox(THREE, group, [0.3, 3.8, 0.3], [ctdX, deckHeight + 1.9, ctdZ + 1.5], safetyOrangeMat);

    // 8. Guindaste Articulado de Convés Científico (Knuckle Boom Deck Crane)
    const craneX = aftDeckStart - direction * (surveyDeckLen * 0.42);
    const craneZ = -direction * (beam * 0.28);
    const craneBase = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, 4.2, 10), brightYellowMat);
    craneBase.position.set(craneX, deckHeight + 2.1, craneZ);
    group.add(craneBase);
    addBox(THREE, group, [2.4, 1.8, 2.0], [craneX, deckHeight + 4.9, craneZ], brightYellowMat);
    const boomLen = loa * 0.22;
    const craneBoom = addBox(THREE, group, [boomLen, 0.7, 0.7], [craneX - direction * (boomLen * 0.45), deckHeight + 6.6, craneZ], brightYellowMat);
    craneBoom.rotation.z = direction * 0.2;

    // 9. Contêineres Laboratório Científicos Modulares (Lab Vans 20ft em branco/azul marinho)
    const labX = aftDeckStart - direction * (surveyDeckLen * 0.58);
    [-beam * 0.18, beam * 0.18].forEach((lz, idx) => {
      addBox(THREE, group, [6.0, 2.6, 2.4], [labX, deckHeight + 1.3, lz], new THREE.MeshStandardMaterial({ color: idx === 0 ? "#f1f5f9" : "#1e40af", roughness: 0.6 }));
      addBox(THREE, group, [0.1, 1.8, 1.1], [labX - direction * 3.01, deckHeight + 1.3, lz], darkDetailMaterial);
    });

    // 10. Castelo de Proa com Mastro de Vante
    const bowX = direction * (loa * 0.44);
    addBox(THREE, group, [loa * 0.12, 2.8, beam * 0.76], [bowX, deckHeight + 1.4, 0], hullMaterial);
    const fwdMast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 5.5, 8), new THREE.MeshStandardMaterial({ color: "#ffffff" }));
    fwdMast.position.set(direction * (loa * 0.48), deckHeight + 4.2, 0);
    group.add(fwdMast);
  } else {
    // =========================================================================
    // 🚢 MODELOS CONVENCIONAIS (CONTAINER, CHEMICAL TANKER, PRODUCT TANKER, GENERAL CARGO)
    // Superestrutura na RÉ
    // =========================================================================
    const autoPattern = isContainer && !isManuallyConfiguredVessel(vessel) ? resolveAutoVesselLayoutPattern(vessel) : null;
    const tiers = normalizeTierCount(vessel.tierCount ?? vessel.tiers) ?? autoPattern?.tierCount ?? defaultTierCountForBeam(beam);
    const topContainerY = deckHeight + 1.38 + tiers * 2.68;
    const towerHeight = isFrioMarathon ? 14.2 : isContainer ? Math.max(15.2, topContainerY - deckHeight + 4.2) : 13.5;
    const deckPlan = isContainer ? getVesselContainerDeckPlan(vessel) : null;
    const isAllAft = isFrioMarathon ? true : (deckPlan ? deckPlan.isAllAft : (vessel.bridgePosition !== "between-bays"));
    const totalBays = vessel.bayCount ?? vessel.bays ?? autoPattern?.bayCount ?? 50;
    const hasSeparateFunnel = deckPlan ? deckPlan.hasSeparateFunnel : (isContainer && !isAllAft && Boolean(vessel.separateFunnel));
    const houseLength = isFrioMarathon
      ? 15.5
      : deckPlan
      ? deckPlan.bridgeLength
      : isContainer
      ? (!isAllAft ? Math.max(12.5, Math.min(loa * 0.048, 15.5)) : Math.max(8, Math.min(loa * 0.045, 14)))
      : Math.max(16, Math.min(loa * 0.12, 38));
    const houseMaterial = new THREE.MeshStandardMaterial({ color: isFrioMarathon ? "#ffffff" : "#f1f5f9", roughness: 0.55 });
    const isEvergreen = typeof vessel.name === "string" && vessel.name.toUpperCase().includes("EVER");
    const funnelColor = isFrioMarathon ? "#1e3a8a" : isTanker ? "#ea580c" : isEvergreen ? "#064e3b" : (VESSEL_COLORS[vessel.color]?.stroke ?? "#285a78");
    const funnelMaterial = new THREE.MeshStandardMaterial({ color: funnelColor, roughness: 0.65 });

    let sternHouseX: number;
    if (isFrioMarathon) {
      sternHouseX = direction * (-loa * 0.44 + houseLength * 0.5);
    } else if (deckPlan) {
      sternHouseX = direction * (deckPlan.bridgeCenterFromStern - loa / 2);
    } else if (isContainer) {
      if (isAllAft) {
        // Encostado na ré (como CMA CGM Veracruz)
        sternHouseX = direction * (-loa * 0.44 + houseLength * 0.5);
      } else {
        // Entre as bays
        const targetBay = vessel.bridgeBay ?? 34;
        const bayRatio = Math.max(0.08, Math.min(0.92, 1 - (targetBay / Math.max(1, totalBays))));
        sternHouseX = direction * (loa * bayRatio - loa / 2);
      }
    } else {
      sternHouseX = direction * (-loa * 0.35);
    }

    // Coordenadas da chaminé separada (quando duas ilhas)
    let separateFunnelX: number;
    let separateFunnelLength: number;
    if (deckPlan?.funnelCenterFromStern !== undefined) {
      separateFunnelX = direction * (deckPlan.funnelCenterFromStern - loa / 2);
      separateFunnelLength = Math.max(5, Math.min(deckPlan.funnelLength ?? 10, isEvergreen ? 8.0 : 14));
    } else {
      const targetFunnelBay = vessel.funnelBay ?? 40;
      const funnelBayRatio = Math.max(0.05, Math.min(0.95, 1 - (targetFunnelBay / Math.max(1, totalBays))));
      separateFunnelX = direction * (loa * funnelBayRatio - loa / 2);
      separateFunnelLength = Math.max(10, Math.min(loa * 0.045, 14));
    }
    const separateFunnelWidth = isEvergreen ? beam * 0.28 : beam * 0.36;
    const separateFunnelHeight = towerHeight * 0.92;

    // 1. Bloco de Acomodações Multi-andares
    addBox(THREE, group, [houseLength, towerHeight, beam * 0.68], [sternHouseX, deckHeight + towerHeight / 2, 0], houseMaterial);

    const deckFloors = Math.floor(towerHeight / 2.8);
    for (let f = 1; f < deckFloors; f += 1) {
      const floorY = deckHeight + f * 2.8;
      addBox(THREE, group, [houseLength * 1.02, 0.2, beam * 0.69], [sternHouseX, floorY, 0], darkDetailMaterial);
      addBox(THREE, group, [0.1, 0.45, beam * 0.52], [sternHouseX + direction * (houseLength * 0.51), floorY + 1.1, 0], windowMaterial);
    }

    // 2. Convés do Passadiço / Ponte de Comando
    const bridgeBottomY = deckHeight + towerHeight;
    const bridgeHeight = 3.8;
    const bridgeCenterY = bridgeBottomY + bridgeHeight / 2;
    const bridgeLength = isAllAft ? houseLength * 0.78 : Math.min(houseLength * 0.92, Math.max(8, houseLength - 1.2));
    const bridgeX = isAllAft ? sternHouseX + direction * (houseLength * 0.08) : sternHouseX;

    addBox(THREE, group, [bridgeLength, bridgeHeight, beam * 0.72], [bridgeX, bridgeCenterY, 0], houseMaterial);

    const wingWidth = Math.max(beam * 0.96, beam + 0.6);
    addBox(THREE, group, [bridgeLength * 0.72, 1.1, wingWidth], [bridgeX, bridgeBottomY + 0.55, 0], houseMaterial);
    addBox(THREE, group, [0.3, 1.4, wingWidth], [bridgeX + direction * (bridgeLength * 0.36), bridgeBottomY + 1.8, 0], houseMaterial);
    [-wingWidth * 0.47, wingWidth * 0.47].forEach((wz) => {
      addBox(THREE, group, [bridgeLength * 0.6, 2.3, 2.5], [bridgeX, bridgeBottomY + 1.75, wz], houseMaterial);
    });

    // Janelas de navegação (proa)
    addBox(THREE, group, [0.3, 1.25, beam * 0.73], [bridgeX + direction * (bridgeLength * 0.5 + 0.05), bridgeCenterY + 0.4, 0], windowMaterial);
    [-beam * 0.362, beam * 0.362].forEach((wz) => {
      addBox(THREE, group, [bridgeLength * 0.75, 1.1, 0.3], [bridgeX, bridgeCenterY + 0.4, wz], windowMaterial);
    });
    [-wingWidth * 0.47, wingWidth * 0.47].forEach((wz) => {
      addBox(THREE, group, [bridgeLength * 0.5, 0.95, 0.3], [bridgeX, bridgeCenterY + 0.4, wz], windowMaterial);
    });

    // 3. Teto do Passadiço (Monkey Island)
    const roofY = bridgeBottomY + bridgeHeight;
    addBox(THREE, group, [bridgeLength * 1.04, 0.4, beam * 0.76], [bridgeX, roofY + 0.2, 0], houseMaterial);

    if (isCosco) {
      // Guarda-corpo de segurança em laranja vibrante ao redor do Monkey Island (como nas fotos de referência)
      const orangeRailMat = new THREE.MeshStandardMaterial({ color: "#ea580c", roughness: 0.4 });
      const rw = beam * 0.75;
      const rl = bridgeLength * 1.02;
      addBox(THREE, group, [0.15, 0.85, rw], [bridgeX + direction * (rl * 0.49), roofY + 0.65, 0], orangeRailMat);
      addBox(THREE, group, [0.15, 0.85, rw], [bridgeX - direction * (rl * 0.49), roofY + 0.65, 0], orangeRailMat);
      [-rw * 0.49, rw * 0.49].forEach((rz) => {
        addBox(THREE, group, [rl, 0.85, 0.15], [bridgeX, roofY + 0.65, rz], orangeRailMat);
      });
    }

    const mastGeo = new THREE.CylinderGeometry(0.32, 0.65, 8.8, 8);
    const mast = new THREE.Mesh(mastGeo, darkDetailMaterial);
    mast.position.set(bridgeX, roofY + 4.6, 0);
    group.add(mast);

    addBox(THREE, group, [0.45, 0.38, beam * 0.3], [bridgeX, roofY + 6.2, 0], darkDetailMaterial);
    addBox(THREE, group, [0.38, 0.36, 4.4], [bridgeX, roofY + 8.6, 0], new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.4 }));
    addBox(THREE, group, [0.35, 0.32, 3.4], [bridgeX, roofY + 7.0, beam * 0.09], new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.4 }));

    [-beam * 0.24, beam * 0.24].forEach((dz) => {
      const domeGeo = new THREE.SphereGeometry(1.1, 14, 12);
      const dome = new THREE.Mesh(domeGeo, new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.28 }));
      dome.position.set(bridgeX - direction * (bridgeLength * 0.18), roofY + 1.3, dz);
      group.add(dome);
    });

    // 4. Chaminé (Funnel)
    if (hasSeparateFunnel) {
      if (isCosco) {
        // Chaminé COSCO (Duas Ilhas): base branca (36%) e bloco superior azul royal (#015ea8) com emblema COSCO e 6 tubos
        const baseH = separateFunnelHeight * 0.36;
        const upperH = separateFunnelHeight * 0.64;
        addBox(THREE, group, [separateFunnelLength, baseH, separateFunnelWidth], [separateFunnelX, deckHeight + baseH / 2, 0], houseMaterial);

        const coscoFunnelMat = new THREE.MeshStandardMaterial({ color: "#015ea8", roughness: 0.52 });
        addBox(THREE, group, [separateFunnelLength * 0.98, upperH, separateFunnelWidth * 0.98], [separateFunnelX, deckHeight + baseH + upperH / 2, 0], coscoFunnelMat);

        // Emblema circular COSCO nas laterais de bombordo e boreste da chaminé
        const coscoEmblemTex = createCoscoEmblemTexture(THREE);
        if (coscoEmblemTex) {
          const emblemMat = new THREE.MeshBasicMaterial({ map: coscoEmblemTex, transparent: true, side: THREE.FrontSide });
          [-separateFunnelWidth * 0.49 - 0.05, separateFunnelWidth * 0.49 + 0.05].forEach((ez, sIdx) => {
            const emblemMesh = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 4.2), emblemMat);
            emblemMesh.position.set(separateFunnelX, deckHeight + baseH + upperH * 0.55, ez);
            emblemMesh.rotation.y = sIdx === 0 ? Math.PI : 0;
            group.add(emblemMesh);
          });
        }

        // Plataforma escura no topo da chaminé
        addBox(THREE, group, [separateFunnelLength * 1.04, 0.35, separateFunnelWidth * 1.04], [separateFunnelX, deckHeight + separateFunnelHeight + 0.18, 0], darkDetailMaterial);

        // 6 tubos de exaustão dos motores principais e geradores
        [-separateFunnelWidth * 0.26, 0, separateFunnelWidth * 0.26].forEach((pz) => {
          [-separateFunnelLength * 0.22, separateFunnelLength * 0.22].forEach((px) => {
            const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 2.8, 10), darkDetailMaterial);
            pipe.position.set(separateFunnelX + px, deckHeight + separateFunnelHeight + 1.4, pz);
            group.add(pipe);
          });
        });
      } else {
        // Chaminé SEPARADA padrão
        addBox(THREE, group, [separateFunnelLength, separateFunnelHeight, separateFunnelWidth], [separateFunnelX, deckHeight + separateFunnelHeight / 2, 0], funnelMaterial);
        [-separateFunnelWidth * 0.22, separateFunnelWidth * 0.22].forEach((pz) => {
          const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 3.2, 10), darkDetailMaterial);
          pipe.position.set(separateFunnelX, deckHeight + separateFunnelHeight + 1.5, pz);
          group.add(pipe);
        });
        addBox(THREE, group, [separateFunnelLength * 1.05, 0.3, separateFunnelWidth * 1.05], [separateFunnelX, deckHeight + separateFunnelHeight + 0.15, 0], darkDetailMaterial);
      }
    } else {
      // Chaminé integrada na ré da casaria
      const funnelHeight = isTanker ? towerHeight * 0.8 : towerHeight * 0.88;
      const funnelWidth = beam * 0.24;
      const funnelLength = houseLength * 0.38;
      const funnelX = sternHouseX - direction * (houseLength * 0.38);

      if (isFrioMarathon) {
        // Chaminé oficial FRIO MARATHON:
        // Corpo azul royal (#1e3a8a) com faixa branca (#ffffff) e topo preto com tubo de exaustão
        const baseH = funnelHeight * 0.62;
        const stripeH = funnelHeight * 0.26;
        const topH = funnelHeight * 0.12;
        const fBlue = new THREE.MeshStandardMaterial({ color: "#1e3a8a", roughness: 0.5 });
        const fWhite = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.4 });
        const fBlack = new THREE.MeshStandardMaterial({ color: "#0f172a", roughness: 0.7 });
        addBox(THREE, group, [funnelLength, baseH, funnelWidth], [funnelX, deckHeight + baseH / 2, 0], fBlue);
        addBox(THREE, group, [funnelLength * 0.98, stripeH, funnelWidth * 0.98], [funnelX, deckHeight + baseH + stripeH / 2, 0], fWhite);
        addBox(THREE, group, [funnelLength * 0.94, topH, funnelWidth * 0.94], [funnelX, deckHeight + baseH + stripeH + topH / 2, 0], fBlack);
        const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 2.2, 8), darkDetailMaterial);
        pipe.position.set(funnelX, deckHeight + funnelHeight + 1.1, 0);
        group.add(pipe);

        // Botes salva-vidas fechados em laranja nas laterais da casaria
        const lbMat = new THREE.MeshStandardMaterial({ color: "#ea580c", roughness: 0.35 });
        [-beam * 0.41, beam * 0.41].forEach((lz) => {
          addBox(THREE, group, [5.4, 1.9, 1.8], [sternHouseX, deckHeight + towerHeight * 0.45, lz], lbMat);
        });
      } else {
        addBox(THREE, group, [funnelLength, funnelHeight, funnelWidth], [funnelX, deckHeight + funnelHeight / 2, 0], funnelMaterial);
        [-funnelWidth * 0.24, funnelWidth * 0.24].forEach((pz) => {
          const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 2.6, 8), darkDetailMaterial);
          pipe.position.set(funnelX, deckHeight + funnelHeight + 1.2, pz);
          group.add(pipe);
        });
      }
    }

    // Equipamentos náuticos da Proa / Castelo para navios porta-contêineres
    if (isContainer) {
      // 1. Quebra-mar de vante (Breakwater / Wave deflector) em vermelho industrial protegendo a Bay 01
      const bwColor = isCosco ? "#881337" : "#991b1b";
      const bwMat = new THREE.MeshStandardMaterial({ color: bwColor, roughness: 0.65 });
      const bwX = direction * (loa * 0.415);
      const bwWingSpan = Math.min(beam * 0.82, 42);
      for (const side of [-1, 1]) {
        const wing = addBox(THREE, group, [loa * 0.024, 3.4, bwWingSpan * 0.52], [bwX, deckHeight + 1.7, side * (bwWingSpan * 0.26)], bwMat);
        wing.rotation.y = direction * side * 0.38;
      }
      // Parede frontal de reforço central do quebra-mar
      addBox(THREE, group, [0.75, 3.6, bwWingSpan * 0.36], [bwX + direction * 1.6, deckHeight + 1.8, 0], bwMat);

      // 2. Mastro cilíndrico de proa em amarelo/ocre marítimo (Foremast com cruzetas e radar)
      const mastColor = isCosco ? "#d97706" : "#ffffff";
      const fwdMastMat = new THREE.MeshStandardMaterial({ color: mastColor, roughness: 0.5 });
      const mastX = direction * (loa * 0.468);
      const mastH = 10.5;
      const fwdMast = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.52, mastH, 10), fwdMastMat);
      fwdMast.position.set(mastX, deckHeight + mastH / 2, 0);
      group.add(fwdMast);

      // Cruzetas do mastro de vante
      addBox(THREE, group, [0.35, 0.25, 4.4], [mastX, deckHeight + mastH * 0.72, 0], darkDetailMaterial);
      addBox(THREE, group, [0.3, 0.22, 2.8], [mastX, deckHeight + mastH * 0.92, 0], darkDetailMaterial);

      // Scanner de radar e farolete de vante
      const fwdRadar = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.28, 0.32), darkDetailMaterial);
      fwdRadar.position.set(mastX, deckHeight + mastH + 0.35, 0);
      group.add(fwdRadar);
      const navLight = new THREE.Mesh(new THREE.SphereGeometry(0.25, 8, 8), new THREE.MeshStandardMaterial({ color: "#facc15", roughness: 0.2 }));
      navLight.position.set(mastX, deckHeight + mastH + 0.75, 0);
      group.add(navLight);

      // 3. Guinchos de amarração de proa (Castelo de proa)
      const fwdWinchX = direction * (loa * 0.442);
      [-beam * 0.22, beam * 0.22].forEach((wz) => {
        addBox(THREE, group, [2.8, 0.5, 1.8], [fwdWinchX, deckHeight + 0.25, wz], darkDetailMaterial);
        const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 1.3, 10), darkDetailMaterial);
        drum.rotation.z = Math.PI / 2;
        drum.position.set(fwdWinchX, deckHeight + 0.9, wz);
        group.add(drum);
      });

      // =======================================================================
      // ⚓ POPA (STERN): ESPELHO DE POPA, AMURADA, GUINCHOS, LEME E HÉLICE
      // =======================================================================
      const sternX = direction * (-loa * 0.493);
      const sternDeckX = direction * (-loa * 0.468);
      const sternBulwarkMat = isCosco ? hullMaterial : new THREE.MeshStandardMaterial({ color: hullColor, roughness: 0.6 });

      // Espelho de popa plano com amurada e buzinas embutidas
      const transomWidth = beam * 0.82;
      addBox(THREE, group, [1.4, deckHeight + draft * 0.3, transomWidth], [sternX, (deckHeight - draft * 0.3) / 2, 0], sternBulwarkMat);
      addBox(THREE, group, [1.2, 1.4, transomWidth * 0.98], [sternX, deckHeight + 0.7, 0], sternBulwarkMat);

      // Recortes das buzinas de amarração no espelho
      [-transomWidth * 0.36, -transomWidth * 0.18, transomWidth * 0.18, transomWidth * 0.36].forEach((fz) => {
        addBox(THREE, group, [1.3, 0.45, 0.8], [sternX, deckHeight + 0.7, fz], darkDetailMaterial);
      });

      // Guarda-corpo perimetral de popa (Safety handrails brancos)
      const railMatWhite = new THREE.MeshStandardMaterial({ color: "#f8fafc", roughness: 0.5 });
      addBox(THREE, group, [0.15, 1.1, transomWidth * 0.96], [sternX - direction * 0.6, deckHeight + 1.35, 0], railMatWhite);

      // Guinchos de amarração de popa com tambores duplos e cabeços
      [-transomWidth * 0.30, -transomWidth * 0.11, transomWidth * 0.11, transomWidth * 0.30].forEach((wz) => {
        addBox(THREE, group, [2.4, 0.45, 1.8], [sternDeckX, deckHeight + 0.23, wz], darkDetailMaterial);
        const drum1 = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.58, 0.7, 10), darkDetailMaterial);
        drum1.rotation.z = Math.PI / 2;
        drum1.position.set(sternDeckX, deckHeight + 0.82, wz - 0.42);
        group.add(drum1);
        const drum2 = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.58, 0.7, 10), darkDetailMaterial);
        drum2.rotation.z = Math.PI / 2;
        drum2.position.set(sternDeckX, deckHeight + 0.82, wz + 0.42);
        group.add(drum2);
        [-0.9, 0.9].forEach((bz) => {
          const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.9, 8), darkDetailMaterial);
          bollard.position.set(sternDeckX - direction * 1.5, deckHeight + 0.45, wz + bz * 0.55);
          group.add(bollard);
        });
      });

      // Placa de popa com nome e porto de registro (Transom nameplate)
      addTransomNameplate(THREE, group, vessel, direction, loa, beam, deckHeight);

      // Leme semi-compensado submerso em vermelho antifouling
      const rudderMat = new THREE.MeshStandardMaterial({ color: "#7a1d1d", roughness: 0.75 });
      const rudderX = direction * (-loa * 0.45);
      const rudder = addBox(THREE, group, [4.8, draft * 0.82, 0.7], [rudderX, -draft * 0.52, 0], rudderMat);
      rudder.rotation.y = 0.03;

      // Hélice propulsora de 5 pás em bronze
      const propHubMat = new THREE.MeshStandardMaterial({ color: "#ca8a04", metalness: 0.85, roughness: 0.28 });
      const propX = rudderX + direction * 3.6;
      const propHub = new THREE.Mesh(new THREE.SphereGeometry(1.05, 12, 10), propHubMat);
      propHub.scale.set(1.4, 1.0, 1.0);
      propHub.position.set(propX, -draft * 0.58, 0);
      group.add(propHub);
      const propBladeGeo = new THREE.BoxGeometry(0.22, draft * 0.44, 0.7);
      for (let b = 0; b < 5; b += 1) {
        const blade = new THREE.Mesh(propBladeGeo, propHubMat);
        blade.rotation.x = (b * Math.PI * 2) / 5;
        blade.position.set(propX, -draft * 0.58, 0);
        group.add(blade);
      }
    }

    // Equipamentos náuticos da Proa / Castelo para navios tanque (sem caixas/tampão sobressalente)
    if (isTanker) {
      // 1. Quebra-mar em V clássico (Wave deflector / Breakwater) protegendo o convés de carga
      const bwX = direction * (loa * 0.365);
      const bwWingLength = beam * 0.38;
      const bwMat = new THREE.MeshStandardMaterial({ color: "#f8fafc", roughness: 0.6 });
      for (const side of [-1, 1]) {
        const wing = addBox(THREE, group, [loa * 0.032, 1.35, bwWingLength], [bwX, deckHeight + 0.68, side * (bwWingLength * 0.32)], bwMat);
        wing.rotation.y = direction * side * 0.46;
      }
      // Reforço central do quebra-mar
      addBox(THREE, group, [0.35, 1.35, 0.35], [bwX + direction * (loa * 0.012), deckHeight + 0.68, 0], bwMat);

      // 2. Guinchos de amarração e molinetes de âncora instalados diretamente sobre o convés afunilado da proa
      const winchX = direction * (loa * 0.425);
      [-beam * 0.14, beam * 0.14].forEach((wz) => {
        // Base / pedestal do guincho
        addBox(THREE, group, [2.2, 0.45, 1.6], [winchX, deckHeight + 0.23, wz], darkDetailMaterial);
        // Tambor de cabos
        const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 1.1, 10), darkDetailMaterial);
        drum.rotation.z = Math.PI / 2;
        drum.position.set(winchX, deckHeight + 0.85, wz);
        group.add(drum);
        // Molinete de corrente / barbotim
        const wildcat = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.35, 8), darkDetailMaterial);
        wildcat.rotation.z = Math.PI / 2;
        wildcat.position.set(winchX + direction * 0.7, deckHeight + 0.85, wz);
        group.add(wildcat);
      });

      // 3. Buzinas de amarração / cabeços duplos de proa
      [-beam * 0.18, beam * 0.18].forEach((bz) => {
        const bitt = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.9, 8), darkDetailMaterial);
        bitt.position.set(direction * (loa * 0.45), deckHeight + 0.45, bz);
        group.add(bitt);
      });

      // 4. Mastro de vante (Foremast / Jackstaff com farolete de navegação no bico da proa)
      const fwdMast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 5.8, 8), new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.5 }));
      fwdMast.position.set(direction * (loa * 0.485), deckHeight + 2.9, 0);
      group.add(fwdMast);

      // Farolete de proa
      const navLight = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.35, 8), new THREE.MeshStandardMaterial({ color: "#facc15", roughness: 0.2 }));
      navLight.position.set(direction * (loa * 0.485), deckHeight + 5.8, 0);
      group.add(navLight);
    }

    // Bulbo de Proa submerso
    const bulbColor = isCosco || isContainer ? "#7a1d1d" : "#0f172a";
    const bulbMat = new THREE.MeshStandardMaterial({ color: bulbColor, roughness: 0.6 });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(beam * 0.19, 12, 10), bulbMat);
    bulb.scale.set(1.7, 0.9, 0.85);
    bulb.position.set(direction * (loa * 0.49), -draft * 0.5, 0);
    group.add(bulb);

    if (isTanker) {
      // Baleeira de queda livre na popa
      const rampX = sternHouseX - direction * (houseLength * 0.68);
      const lifeboatRamp = addBox(THREE, group, [5.4, 0.5, 2.6], [rampX, deckHeight + 3.8, 0], new THREE.MeshStandardMaterial({ color: "#475569" }));
      lifeboatRamp.rotation.z = direction * 0.68;
      const lifeboat = addBox(THREE, group, [4.4, 1.85, 2.1], [rampX + direction * 0.5, deckHeight + 4.8, 0], new THREE.MeshStandardMaterial({ color: "#f97316", roughness: 0.35 }));
      lifeboat.rotation.z = direction * 0.68;

      // Equipamentos do Chemical / Product Tanker (catwalk, pipe racks, pipes, gantry, manifold)
      const pipeRackMat = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.6 });
      const pipeMatStainless = new THREE.MeshStandardMaterial({ color: "#cbd5e1", roughness: 0.35, metalness: 0.7 });
      const valveMatYellow = new THREE.MeshStandardMaterial({ color: "#f59e0b", roughness: 0.35, metalness: 0.5 });
      const gantryMat = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.5 });

      const cargoStart = -loa * 0.25;
      const cargoEnd = loa * 0.35;
      const cargoLength = cargoEnd - cargoStart;
      const rackCount = Math.max(12, Math.min(22, Math.floor(cargoLength / 9)));
      const rackSpacing = cargoLength / rackCount;

      const catwalkY = deckHeight + 1.6;
      addBox(THREE, group, [cargoLength, 0.3, 2.0], [0, catwalkY, 0], new THREE.MeshStandardMaterial({ color: "#94a3b8", roughness: 0.8 }));
      [-0.95, 0.95].forEach((rz) => {
        addBox(THREE, group, [cargoLength, 0.1, 0.1], [0, catwalkY + 0.85, rz], pipeRackMat);
      });

      for (let r = 0; r < rackCount; r += 1) {
        const rx = cargoStart + (r + 0.5) * rackSpacing;
        if (Math.abs(rx) < 6.5) continue;

        [-beam * 0.24, beam * 0.24].forEach((rz) => {
          addBox(THREE, group, [0.35, 0.25, beam * 0.34], [rx, deckHeight + 0.8, rz], pipeRackMat);
          addBox(THREE, group, [0.35, 1.2, 0.25], [rx, deckHeight + 0.6, rz + (rz > 0 ? 1 : -1) * (beam * 0.16)], pipeRackMat);
        });

        if (r % 3 === 1) {
          [-beam * 0.28, beam * 0.28].forEach((dz) => {
            const dome = new THREE.Mesh(new THREE.CylinderGeometry(beam * 0.08, beam * 0.08, 0.9, 10), pipeRackMat);
            dome.position.set(rx, deckHeight + 0.45, dz);
            group.add(dome);
            const pvMast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.4, 8), darkDetailMaterial);
            pvMast.position.set(rx, deckHeight + 1.8, dz);
            group.add(pvMast);
            const pvCap = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.12, 0.4, 8), valveMatYellow);
            pvCap.position.set(rx, deckHeight + 3.0, dz);
            group.add(pvCap);
          });
        }
      }

      for (const side of [-1, 1]) {
        for (let p = 0; p < 3; p += 1) {
          const pipeZ = side * (1.8 + p * (beam * 0.085));
          const pipeGeo = new THREE.CylinderGeometry(0.22, 0.22, cargoLength, 8);
          const pipe = new THREE.Mesh(pipeGeo, pipeMatStainless);
          pipe.rotation.z = Math.PI / 2;
          pipe.position.set(0, deckHeight + 0.95, pipeZ);
          group.add(pipe);
        }
      }

      const manifoldW = Math.max(9, Math.min(18, loa * 0.055));
      addBox(THREE, group, [manifoldW, 0.35, beam * 0.96], [0, deckHeight + 0.2, 0], new THREE.MeshStandardMaterial({ color: "#334155" }));
      addBox(THREE, group, [manifoldW * 0.8, 2.8, beam * 0.90], [0, deckHeight + 1.6, 0], new THREE.MeshStandardMaterial({ color: "#991b1b", roughness: 0.5 }));
      [-beam * 0.44, beam * 0.44].forEach((vz) => {
        addBox(THREE, group, [manifoldW * 0.72, 1.4, 1.3], [0, deckHeight + 2.0, vz], new THREE.MeshStandardMaterial({ color: "#dc2626", metalness: 0.7 }));
      });
      addBox(THREE, group, [5.2, 3.6, beam * 0.32], [direction * 4.8, deckHeight + 1.8, -direction * beam * 0.12], gantryMat);

      const gantryHeight = 7.8;
      const gantrySpan = beam * 0.76;
      [-3.2, 3.2].forEach((gx) => {
        [-gantrySpan / 2, gantrySpan / 2].forEach((gz) => {
          addBox(THREE, group, [0.45, gantryHeight, 0.45], [gx, deckHeight + gantryHeight / 2, gz], gantryMat);
        });
        addBox(THREE, group, [0.55, 0.65, gantrySpan], [gx, deckHeight + gantryHeight, 0], gantryMat);
      });
      [-gantrySpan / 2, gantrySpan / 2].forEach((gz) => {
        addBox(THREE, group, [6.5, 0.55, 0.45], [0, deckHeight + gantryHeight, gz], gantryMat);
      });
      addBox(THREE, group, [2.2, 0.6, 2.2], [0, deckHeight + gantryHeight - 0.4, 0], new THREE.MeshStandardMaterial({ color: "#eab308" }));
    } else if (isContainer) {
      const plan = deckPlan ?? getVesselContainerDeckPlan(vessel);
      // Fileiras transversais (boca) modeladas na proporção real de contêineres marítimos (~2.44m de largura ISO)
      const usableBeam = beam * 0.82;
      const userRows = normalizeRowCount(vessel.rowCount ?? vessel.rows);
      const rows = userRows ?? autoPattern?.rowCount ?? Math.max(4, Math.min(24, Math.round(usableBeam / 2.7)));
      const rowSpacing = usableBeam / rows;
      const containerWidth = Math.max(2.1, rowSpacing - 0.28);
      const tiers = normalizeTierCount(vessel.tierCount ?? vessel.tiers) ?? defaultTierCountForBeam(beam);

      // Dimensões de contêineres padrão ISO marítimos (20' pés e 40' pés) alinhados às escotilhas reais
      const containerLength20 = Math.max(5.75, Math.min(6.15, plan.cellWidth * 0.94));
      // Garante folga física visível (gap) entre bays de 40' adjacentes sem sobreposição / amontoamento
      const baseLen40 = 2 * containerLength20 + 0.32;
      const maxAllowed40 = plan.hatchGap > 0 ? (2 * plan.cellWidth + 0.15) : 12.3;
      const containerLength40 = Math.max(11.6, Math.min(maxAllowed40, baseLen40));
      const containerHeight = 2.55;

      const containerGeometry20 = new THREE.BoxGeometry(containerLength20, containerHeight, containerWidth);
      const containerGeometry40 = new THREE.BoxGeometry(containerLength40, containerHeight, containerWidth);

      const maxInstances20 = (plan.hatches.length * 2) * rows * tiers;
      const maxInstances40 = plan.hatches.length * rows * tiers;

      const cornerMaterial = new THREE.MeshStandardMaterial({ color: "#8a969b", roughness: 0.74, metalness: 0.16 });
      const cornerPosts = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.24, 2.48, 0.24),
        cornerMaterial,
        (maxInstances20 + maxInstances40) * 4,
      );

      // InstancedMeshes para as skins nas versões 20' e 40' (com corrugações e proporções ideais)
      const skinMaterials20 = CONTAINER_SKIN_DEFS.map((skin) =>
        createContainerSkinMaterials(THREE, skin, false, onTextureLoaded),
      );
      const skinMaterials40 = CONTAINER_SKIN_DEFS.map((skin) =>
        createContainerSkinMaterials(THREE, skin, true, onTextureLoaded),
      );

      const containerMeshes20 = skinMaterials20.map(
        (mats) => new THREE.InstancedMesh(containerGeometry20, mats, maxInstances20),
      );
      const containerMeshes40 = skinMaterials40.map(
        (mats) => new THREE.InstancedMesh(containerGeometry40, mats, maxInstances40),
      );

      // =======================================================================
      // 🌉 TORRES E VARANDAS DAS BAYS (LASHING BRIDGES MULTI-TIER)
      // =======================================================================
      const lashingMat = new THREE.MeshStandardMaterial({
        color: isCosco ? "#881337" : "#7f1d1d",
        roughness: 0.62,
        metalness: 0.15,
      });
      const handrailMat = new THREE.MeshStandardMaterial({
        color: isCosco ? "#991b1b" : "#475569",
        roughness: 0.5,
      });

      const addLashingBridge = (bridgeX: number) => {
        // Altura das varandas: até 3 andares de passarelas de peação (~2.8m, ~5.5m, ~8.2m)
        const bridgeTiers = Math.min(3, Math.max(1, tiers - 1));
        const bridgeWidth = usableBeam * 0.98;
        const bridgeMaxH = bridgeTiers * 2.75;

        // Pilares verticais estruturais da torre de peação
        const stanchionCount = Math.max(6, Math.min(10, Math.round(bridgeWidth / 4.2)));
        for (let s = 0; s < stanchionCount; s += 1) {
          const sz = -bridgeWidth / 2 + (s / (stanchionCount - 1)) * bridgeWidth;
          addBox(THREE, group, [0.38, bridgeMaxH, 0.38], [bridgeX, deckHeight + bridgeMaxH / 2, sz], lashingMat);
        }

        // Andares de passarelas horizontais ("varandas")
        for (let t = 1; t <= bridgeTiers; t += 1) {
          const walkY = deckHeight + t * 2.75;
          // Plataforma do piso da varanda
          addBox(THREE, group, [0.75, 0.16, bridgeWidth], [bridgeX, walkY, 0], lashingMat);
          // Guarda-corpo de proteção da varanda (lado vante e lado ré)
          addBox(THREE, group, [0.08, 0.85, bridgeWidth], [bridgeX - 0.34, walkY + 0.45, 0], handrailMat);
          addBox(THREE, group, [0.08, 0.85, bridgeWidth], [bridgeX + 0.34, walkY + 0.45, 0], handrailMat);
        }

        // Escadas marinheiras verticais de acesso nas extremidades de bombordo e boreste
        [-bridgeWidth * 0.49, bridgeWidth * 0.49].forEach((lz) => {
          for (let step = 1; step <= bridgeTiers * 3; step += 1) {
            const stepY = deckHeight + step * 0.9;
            addBox(THREE, group, [0.42, 0.08, 0.55], [bridgeX, stepY, lz], handrailMat);
          }
        });
      };

      // Adiciona as torres/varandas entre escotilhas vizinhas
      for (let h = 0; h < plan.hatches.length - 1; h += 1) {
        const hCurr = plan.hatches[h];
        const hNext = plan.hatches[h + 1];
        if (!hCurr.isBlockedByBridge && !hNext.isBlockedByBridge && !hCurr.isBlockedByFunnel && !hNext.isBlockedByFunnel) {
          const midX = direction * (((hCurr.centerFromStern + hNext.centerFromStern) / 2) - loa / 2);
          const isNearHouse = Math.abs(midX - sternHouseX) < houseLength * 0.5 + 1.2;
          if (!isNearHouse) {
            addLashingBridge(midX);
          }
        }
      }

      // Varanda frontal (ahead da primeira bay ativa) e posterior (aft da última bay ativa)
      const activeHatches = plan.hatches.filter(h => !h.isBlockedByBridge && !h.isBlockedByFunnel);
      if (activeHatches.length > 0) {
        const aftMost = activeHatches[0];
        const fwdMost = activeHatches[activeHatches.length - 1];
        const aftBridgeX = direction * (aftMost.fromSternA - plan.cellWidth * 0.55 - loa / 2);
        const fwdBridgeX = direction * ((fwdMost.fromSternB ?? fwdMost.fromSternA) + plan.cellWidth * 0.55 - loa / 2);
        if (Math.abs(aftBridgeX - sternHouseX) >= houseLength * 0.5 + 1.2) {
          addLashingBridge(aftBridgeX);
        }
        if (Math.abs(fwdBridgeX - sternHouseX) >= houseLength * 0.5 + 1.2) {
          addLashingBridge(fwdBridgeX);
        }
      }

      const meshCounts20 = CONTAINER_SKIN_DEFS.map(() => 0);
      const meshCounts40 = CONTAINER_SKIN_DEFS.map(() => 0);

      // Seed determinístico baseado no navio para padrão estável e natural
      const vesselSeed = (vessel.name || "vessel")
        .split("")
        .reduce((acc, char) => (acc * 31 + char.charCodeAt(0)) | 0, 7129);

      const pose = new THREE.Object3D();
      let cornerIndex = 0;

      const addContainer = (
        is40: boolean,
        boxX: number,
        boxY: number,
        boxZ: number,
        colHash: number,
        row: number,
        tier: number,
      ) => {
        const boxLength = is40 ? containerLength40 : containerLength20;
        pose.position.set(boxX, boxY, boxZ);
        pose.updateMatrix();

        const skinIndex = containerSkinHash(vesselSeed, colHash, row, tier, CONTAINER_SKIN_DEFS.length);
        if (is40) {
          const mesh = containerMeshes40[skinIndex];
          const cIdx = meshCounts40[skinIndex];
          mesh.setMatrixAt(cIdx, pose.matrix);
          meshCounts40[skinIndex] += 1;
        } else {
          const mesh = containerMeshes20[skinIndex];
          const cIdx = meshCounts20[skinIndex];
          mesh.setMatrixAt(cIdx, pose.matrix);
          meshCounts20[skinIndex] += 1;
        }

        for (const xSide of [-1, 1]) {
          for (const zSide of [-1, 1]) {
            pose.position.set(
              boxX + (xSide * (boxLength - 0.26)) / 2,
              boxY,
              boxZ + (zSide * (containerWidth - 0.26)) / 2,
            );
            pose.updateMatrix();
            cornerPosts.setMatrixAt(cornerIndex, pose.matrix);
            cornerIndex += 1;
          }
        }
      };

      for (const hatch of plan.hatches) {
        // Se a escotilha inteira estiver ocupada por casaria ou chaminé, pula
        if (hatch.isBlockedByBridge || hatch.isBlockedByFunnel) {
          continue;
        }

        const containerXA = direction * (hatch.fromSternA - loa / 2);
        const containerXB = hatch.fromSternB !== undefined ? direction * (hatch.fromSternB - loa / 2) : containerXA;
        const containerX40 = direction * (hatch.centerFromStern - loa / 2);

        // Se ambos os slots individuais estiverem bloqueados, pula
        if (hatch.colABlocked && hatch.colBBlocked) continue;

        const h = hatch.hatchIndex;
        const hatchHash = ((vesselSeed ^ (h * 49287) ^ 0x9e3779b9) >>> 0) % 100;
        const isAll40 = hatchHash < 50;
        const isAll20 = hatchHash >= 50 && hatchHash < 82;
        const isEverLeader = typeof vessel.name === "string" && vessel.name.toUpperCase().includes("EVER LEADER");
        const isNearBridgeEverLeader = isEverLeader && Math.abs(containerX40 - bridgeX) < houseLength + 16;

        for (let row = 0; row < rows; row += 1) {
          const containerZ = (row - (rows - 1) / 2) * rowSpacing;
          const distFromCenter = rows > 1 ? Math.abs(row - (rows - 1) / 2) / ((rows - 1) / 2) : 0;

          let use40 = false;
          if (!hatch.colABlocked && !hatch.colBBlocked && hatch.colB !== undefined) {
            if (isNearBridgeEverLeader || isAll40) {
              use40 = true;
            } else if (isAll20) {
              use40 = false;
            } else {
              // Escotilha mista: fileiras centrais ou alternadas
              const rowHash = ((vesselSeed ^ (h * 49287) ^ (row * 65537)) >>> 0) % 100;
              use40 = rowHash < 55;
            }
          }

          // Variação orgânica e realista da altura da pilha por slot:
          const getStackHeight = (colSlot: number) => {
            if (tiers <= 1) return tiers;
            const stackHash = ((vesselSeed ^ (h * 73856093) ^ (row * 19349663) ^ (colSlot * 83492791)) >>> 0) % 100;
            let height = tiers;

            // Degrau natural nas bordas externas (bombordo / boreste):
            if (distFromCenter > 0.82) {
              if (stackHash < 45) height = Math.max(1, tiers - 1);
              else if (stackHash < 75) height = Math.max(1, tiers - 2);
            } else if (distFromCenter > 0.6) {
              if (stackHash < 30) height = Math.max(1, tiers - 1);
            }

            // Variação suave entre escotilhas (algumas colunas com 1 contêiner a menos no topo)
            if (stackHash > 80 && stackHash <= 92) {
              height = Math.max(1, height - 1);
            } else if (stackHash > 92 && stackHash < 97) {
              height = Math.max(1, height - 2);
            } else if (stackHash >= 97 && distFromCenter > 0.7 && tiers >= 3) {
              // Vão ocasional na borda externa (slot vazio no convés)
              height = Math.max(0, height - 3);
            }

            return Math.min(tiers, Math.max(0, height));
          };

          if (use40) {
            const h40 = getStackHeight(hatch.colA);
            for (let tier = 0; tier < h40; tier += 1) {
              const containerY = deckHeight + 1.38 + tier * 2.68;
              addContainer(true, containerX40, containerY, containerZ, hatch.colA, row, tier);
            }
          } else {
            if (!hatch.colABlocked) {
              const h20A = getStackHeight(hatch.colA);
              for (let tier = 0; tier < h20A; tier += 1) {
                const containerY = deckHeight + 1.38 + tier * 2.68;
                addContainer(false, containerXA, containerY, containerZ, hatch.colA, row, tier);
              }
            }
            if (!hatch.colBBlocked && hatch.colB !== undefined) {
              const h20B = getStackHeight(hatch.colB);
              for (let tier = 0; tier < h20B; tier += 1) {
                const containerY = deckHeight + 1.38 + tier * 2.68;
                addContainer(false, containerXB, containerY, containerZ, hatch.colB, row, tier);
              }
            }
          }
        }
      }

      containerMeshes20.forEach((mesh, sIdx) => {
        mesh.count = meshCounts20[sIdx];
        mesh.instanceMatrix.needsUpdate = true;
        group.add(mesh);
      });
      containerMeshes40.forEach((mesh, sIdx) => {
        mesh.count = meshCounts40[sIdx];
        mesh.instanceMatrix.needsUpdate = true;
        group.add(mesh);
      });
      cornerPosts.count = cornerIndex;
      cornerPosts.instanceMatrix.needsUpdate = true;
      group.add(cornerPosts);
    } else if (isFrioMarathon) {
      // 🧊 MODELO 3D ESPECÍFICO: FRIO MARATHON (Refrigerated Cargo Ship)
      // Fielmente calibrado com a foto real de referência:
      // - 4 escotilhas frigoríficas (Holds 1 a 4) com braçolas de aço e tampas brancas/cinza-claras
      // - 2 Torres de Guindastes Gêmeas em Portal (Twin-boom Derrick Masts) com lanças tubulares brancas em V
      //   (Mastro 1 entre Hold 1 e Hold 2; Mastro 2 entre Hold 3 e Hold 4)
      // - Castelo de proa elevado com mastro de vante inclinado e farolete
      const coamingMat = new THREE.MeshStandardMaterial({ color: "#334155", roughness: 0.85 });
      const hatchCoverMat = new THREE.MeshStandardMaterial({ color: "#e2e8f0", roughness: 0.5 });
      const whiteMastMat = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.35 });
      const darkSteelMat = new THREE.MeshStandardMaterial({ color: "#1e293b", roughness: 0.7 });

      // 1. Castelo de proa com quebra-mar e mastro de vante
      const bowForecastlex = direction * (loa * 0.44);
      addBox(THREE, group, [loa * 0.10, 1.8, beam * 0.76], [bowForecastlex, deckHeight + 0.9, 0], whiteMastMat);
      
      // Mastro de vante (foremast) inclinado na proa
      const fwdMast = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 7.5, 8), whiteMastMat);
      fwdMast.position.set(direction * (loa * 0.465), deckHeight + 4.8, 0);
      fwdMast.rotation.z = -direction * 0.12;
      group.add(fwdMast);
      const navLight = new THREE.Mesh(new THREE.SphereGeometry(0.25, 8, 8), new THREE.MeshStandardMaterial({ color: "#facc15", roughness: 0.2 }));
      navLight.position.set(direction * (loa * 0.465) + direction * 0.5, deckHeight + 8.4, 0);
      group.add(navLight);

      // Guinchos de proa
      [-beam * 0.22, beam * 0.22].forEach((wz) => {
        addBox(THREE, group, [2.2, 0.45, 1.4], [direction * (loa * 0.43), deckHeight + 2.0, wz], darkSteelMat);
        const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 1.0, 8), darkSteelMat);
        drum.rotation.z = Math.PI / 2;
        drum.position.set(direction * (loa * 0.43), deckHeight + 2.6, wz);
        group.add(drum);
      });

      // 2. 4 Porões / Escotilhas Frigoríficas (H1 vante, H2, H3, H4 ré)
      const hatchPositions = [
        { name: "H1", x: direction * 35.5, len: 12.0, width: beam * 0.62 },
        { name: "H2", x: direction * 8.5, len: 13.5, width: beam * 0.68 },
        { name: "H3", x: -direction * 8.5, len: 13.5, width: beam * 0.68 },
        { name: "H4", x: -direction * 35.5, len: 13.5, width: beam * 0.68 },
      ];

      hatchPositions.forEach((h) => {
        // Braçola de aço do porão
        addBox(THREE, group, [h.len, 2.0, h.width], [h.x, deckHeight + 1.0, 0], coamingMat);
        // Tampa de escotilha frigorífica branca/cinza clara isolada
        addBox(THREE, group, [h.len - 0.6, 0.6, h.width - 0.6], [h.x, deckHeight + 2.1, 0], hatchCoverMat);
        // Friso central de vedação
        addBox(THREE, group, [h.len - 0.5, 0.15, 0.2], [h.x, deckHeight + 2.45, 0], darkSteelMat);
      });

      // 3. 2 Torres de Guindastes Gêmeas em Portal (Twin-boom Derrick Masts)
      const mastPositions = [
        direction * 22.0,   // Entre H1 e H2
        -direction * 22.0,  // Entre H3 e H4
      ];

      mastPositions.forEach((mX) => {
        // Casa de máquinas/guinchos na base
        addBox(THREE, group, [3.8, 2.2, beam * 0.72], [mX, deckHeight + 1.1, 0], whiteMastMat);

        // Duas colunas verticais brancas (portal frame)
        const colH = 9.8;
        const colZ = beam * 0.26;
        [-colZ, colZ].forEach((cz) => {
          const colMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.48, colH, 10), whiteMastMat);
          colMesh.position.set(mX, deckHeight + 2.2 + colH / 2, cz);
          group.add(colMesh);
        });

        // Travessa superior conectando as duas colunas
        addBox(THREE, group, [0.75, 0.75, colZ * 2.2], [mX, deckHeight + 2.2 + colH, 0], whiteMastMat);

        // Topo / plataforma de manobra da torre
        addBox(THREE, group, [1.4, 0.45, 1.4], [mX, deckHeight + 2.2 + colH + 0.4, 0], darkSteelMat);

        // Duas lanças brancas compridas em V (Twin Booms)
        const boomLen = 14.8;
        const boomTilt = 0.58; // Ângulo característico elevado (~57° da horizontal)
        
        // Boom Fwd (voltado para vante)
        const boomFwd = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.26, boomLen, 8), whiteMastMat);
        boomFwd.position.set(mX + direction * (boomLen * 0.42), deckHeight + 4.0 + (boomLen * 0.38), -colZ * 0.4);
        boomFwd.rotation.z = -direction * (Math.PI / 2 - boomTilt);
        boomFwd.rotation.y = direction * 0.08;
        group.add(boomFwd);

        // Boom Aft (voltado para ré)
        const boomAft = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.26, boomLen, 8), whiteMastMat);
        boomAft.position.set(mX - direction * (boomLen * 0.42), deckHeight + 4.0 + (boomLen * 0.38), colZ * 0.4);
        boomAft.rotation.z = direction * (Math.PI / 2 - boomTilt);
        boomAft.rotation.y = -direction * 0.08;
        group.add(boomAft);

        // Moitões e blocos de topo
        [-colZ * 0.4, colZ * 0.4].forEach((bz) => {
          const block = new THREE.Mesh(new THREE.SphereGeometry(0.32, 6, 6), darkSteelMat);
          block.position.set(mX, deckHeight + 2.2 + colH + 0.6, bz);
          group.add(block);
        });
      });
    } else {
      // 📦 Carga Geral / Graneleiro: braçolas, escotilhas e guindastes de convés
      const hatchMaterial = new THREE.MeshStandardMaterial({ color: "#596a7a", roughness: 0.9 });
      const craneMaterial = new THREE.MeshStandardMaterial({ color: "#0284c7", roughness: 0.5 });
      const count = Math.max(3, Math.min(6, Math.floor(loa / 55)));
      const hatchLength = (loa * 0.52) / count;
      for (let index = 0; index < count; index += 1) {
        const distance = loa * (0.22 + (0.58 * (index + 0.5)) / count);
        const hatchX = direction * (distance - loa / 2);
        addBox(
          THREE,
          group,
          [hatchLength, 2.3, beam * 0.68],
          [hatchX, deckHeight + 1.5, 0],
          hatchMaterial,
        );
        // Guindastes de convés entre as escotilhas
        if (index < count - 1) {
          const craneX = hatchX + direction * (hatchLength * 0.7);
          const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.2, 5.5, 10), craneMaterial);
          pedestal.position.set(craneX, deckHeight + 2.75, 0);
          group.add(pedestal);
          addBox(THREE, group, [2.4, 2.0, 2.2], [craneX, deckHeight + 6.0, 0], craneMaterial);
          const craneBoom = addBox(THREE, group, [hatchLength * 0.85, 0.65, 0.65], [craneX + direction * (hatchLength * 0.38), deckHeight + 7.8, 0], craneMaterial);
          craneBoom.rotation.z = -direction * 0.35;
        }
      }
    }
  }

  addVesselNameplate(THREE, group, vessel, loa, beam, deckHeight, direction);
  return { deckHeight };
}

type BeamSegment3D = {
  start: [number, number, number];
  end: [number, number, number];
};

function addBoxBeamBatch(
  THREE: ThreeModule,
  parent: ThreeObject,
  segments: BeamSegment3D[],
  section: [number, number],
  material: import("three").Material,
) {
  if (!segments.length) return;
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(section[0], 1, section[1]), material, segments.length);
  const pose = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  segments.forEach(({ start: startPoint, end: endPoint }, index) => {
    const start = new THREE.Vector3(...startPoint);
    const end = new THREE.Vector3(...endPoint);
    const direction = end.clone().sub(start);
    const length = direction.length();
    pose.position.copy(start).add(end).multiplyScalar(0.5);
    pose.quaternion.setFromUnitVectors(up, direction.normalize());
    pose.scale.set(1, length, 1);
    pose.updateMatrix();
    mesh.setMatrixAt(index, pose.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  parent.add(mesh);
}

function addRoundBeamBatch(
  THREE: ThreeModule,
  parent: ThreeObject,
  segments: BeamSegment3D[],
  radius: number,
  material: import("three").Material,
) {
  if (!segments.length) return;
  const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(radius, radius, 1, 6), material, segments.length);
  const pose = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  segments.forEach(({ start: startPoint, end: endPoint }, index) => {
    const start = new THREE.Vector3(...startPoint);
    const end = new THREE.Vector3(...endPoint);
    const direction = end.clone().sub(start);
    const length = direction.length();
    pose.position.copy(start).add(end).multiplyScalar(0.5);
    pose.quaternion.setFromUnitVectors(up, direction.normalize());
    pose.scale.set(1, length, 1);
    pose.updateMatrix();
    mesh.setMatrixAt(index, pose.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  parent.add(mesh);
}

let cachedRioLogoImg: HTMLImageElement | null = null;

function getRioLogoImage(): HTMLImageElement | null {
  if (typeof document === "undefined") return null;
  if (!cachedRioLogoImg) {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = `${import.meta.env.BASE_URL}rio_brasil_terminal_logo.png`;
    cachedRioLogoImg = img;
  }
  return cachedRioLogoImg;
}

function drawRioBrasilPlate(
  ctx: CanvasRenderingContext2D,
  id: string,
  isSuperPostPanamax: boolean,
  badgeColor?: string,
  logoImg?: HTMLImageElement | null,
) {
  const w = 1024;
  const h = 512;

  // Fundo branco industrial da placa
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);

  // Faixa superior com cores corporativas da Rio Brasil Terminais
  ctx.fillStyle = "#002b49";
  ctx.fillRect(0, 0, w, 16);
  ctx.fillStyle = "#f96207";
  ctx.fillRect(0, 16, w, 8);

  // Logo da Rio Brasil Terminal
  if (logoImg && logoImg.complete && logoImg.naturalWidth > 0) {
    // Desenha o logotipo oficial exatamente a partir da imagem PNG fornecida
    const targetW = 670;
    const aspect = logoImg.naturalHeight / logoImg.naturalWidth;
    const targetH = targetW * aspect;
    const logoX = 35;
    const logoY = 30 + (320 - targetH) / 2;
    ctx.drawImage(logoImg, logoX, logoY, targetW, targetH);
  } else {
    // Fallback vetorial de alta precisão enquanto a imagem carrega
    ctx.save();
    // Paralelogramo Laranja com guindaste
    ctx.fillStyle = "#f96207";
    ctx.beginPath();
    ctx.moveTo(70, 275);
    ctx.lineTo(245, 275);
    ctx.lineTo(285, 115);
    ctx.lineTo(110, 115);
    ctx.closePath();
    ctx.fill();

    // Silhueta do guindaste portêiner dentro do paralelogramo
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = 6;
    ctx.lineCap = "round";
    ctx.beginPath();
    // Lança horizontal
    ctx.moveTo(115, 175);
    ctx.lineTo(260, 175);
    // Torre / Cathead
    ctx.moveTo(185, 125);
    ctx.lineTo(185, 235);
    // Tirantes em A
    ctx.moveTo(185, 125);
    ctx.lineTo(125, 175);
    ctx.moveTo(185, 125);
    ctx.lineTo(245, 175);
    // Pernas do pórtico
    ctx.moveTo(185, 175);
    ctx.lineTo(185, 260);
    ctx.moveTo(215, 175);
    ctx.lineTo(215, 260);
    // Travessa
    ctx.moveTo(185, 230);
    ctx.lineTo(215, 230);
    ctx.stroke();

    // Casa de máquinas do guindaste sobre a lança
    ctx.fillStyle = "#000000";
    ctx.fillRect(215, 150, 32, 25);

    // Três faixas inclinadas: Verde, Amarela, Azul
    const stripes = [
      { color: "#009b3a", x1: 256, x2: 296 },
      { color: "#fed100", x1: 276, x2: 316 },
      { color: "#002776", x1: 296, x2: 336 },
    ];
    for (const s of stripes) {
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.moveTo(s.x1, 275);
      ctx.lineTo(s.x1 + 14, 275);
      ctx.lineTo(s.x2 + 14, 115);
      ctx.lineTo(s.x2, 115);
      ctx.closePath();
      ctx.fill();
    }

    // Tipografia: RIO BRASIL TERMINAL
    ctx.fillStyle = "#000000";
    ctx.font = "italic 900 60px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("RIO BRASIL", 355, 178);
    ctx.fillText("TERMINAL", 355, 240);

    // Subtítulo: An ICTSI Group Company
    ctx.font = "italic 700 24px system-ui, -apple-system, sans-serif";
    ctx.fillText("An ICTSI Group Company", 360, 282);
    ctx.restore();
  }

  // Crachá com o Número do Portêiner em destaque à direita (ex: P4, P5, P6, P7, P8, P9)
  const badgeX = 735;
  const badgeY = 70;
  const badgeW = 250;
  const badgeH = 240;
  const badgeR = 24;

  ctx.fillStyle = "#002b49";
  ctx.beginPath();
  ctx.roundRect(badgeX, badgeY, badgeW, badgeH, badgeR);
  ctx.fill();

  ctx.lineWidth = 8;
  ctx.strokeStyle = badgeColor || (isSuperPostPanamax ? "#f59e0b" : "#f96207");
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.fillStyle = "#93c5fd";
  ctx.font = "800 22px system-ui, -apple-system, sans-serif";
  ctx.fillText("PORTÊINER", badgeX + badgeW / 2, badgeY + 48);

  ctx.fillStyle = "#ffffff";
  ctx.font = "900 125px system-ui, -apple-system, sans-serif";
  ctx.fillText(id, badgeX + badgeW / 2, badgeY + 175);

  // Faixa técnica inferior da máquina
  ctx.fillStyle = "#002b49";
  ctx.fillRect(0, 360, w, 152);

  ctx.fillStyle = "#f96207";
  ctx.fillRect(0, 352, w, 8);

  ctx.textAlign = "center";
  ctx.fillStyle = "#ffffff";
  ctx.font = "800 34px system-ui, -apple-system, sans-serif";
  const catText = isSuperPostPanamax ? "SUPER POST-PANAMAX STS CRANE" : "POST-PANAMAX STS CRANE";
  ctx.fillText(catText, 512, 422);

  ctx.fillStyle = "#94a3b8";
  ctx.font = "700 24px system-ui, -apple-system, sans-serif";
  ctx.fillText("RIO BRASIL TERMINAL 1 • AN ICTSI GROUP COMPANY", 512, 468);

  // Borda perimetral externa
  ctx.lineWidth = 14;
  ctx.strokeStyle = "#002b49";
  ctx.strokeRect(7, 7, w - 14, h - 14);
}

function createPortainerLogoMaterial(
  THREE: ThreeModule,
  id: string,
  isSuperPostPanamax: boolean,
  badgeColor?: string,
): import("three").Material {
  if (typeof document === "undefined") {
    return new THREE.MeshStandardMaterial({ color: "#f8fafc", roughness: 0.5 });
  }
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (!ctx) return new THREE.MeshStandardMaterial({ color: "#f8fafc", roughness: 0.5 });

  const logoImg = getRioLogoImage();
  const render = () => {
    drawRioBrasilPlate(ctx, id, isSuperPostPanamax, badgeColor, logoImg);
  };

  render();

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;

  if (logoImg && !logoImg.complete) {
    logoImg.addEventListener("load", () => {
      render();
      texture.needsUpdate = true;
    });
  }

  return new THREE.MeshStandardMaterial({ map: texture, roughness: 0.35, metalness: 0.1 });
}

function addPortainer(
  THREE: ThreeModule,
  scene: import("three").Scene,
  portainer: NonNullable<Scenario["portainers"]>[number],
  total: number,
  isOverVessel = false,
) {
  if (!portainer.enabled) return;
  const group = new THREE.Group();
  group.position.x = stationToX(portainer.position, total);

  const isOrangeGroup = portainer.id === "P8" || portainer.id === "P9";
  const effectiveColorHex = isOrangeGroup ? "#ea580c" : (["P4", "P5", "P6", "P7"].includes(portainer.id) ? "#65a30d" : (portainer.color || "#65a30d"));
  const effectiveBadgeHex = isOrangeGroup ? "#c2410c" : (["P4", "P5", "P6", "P7"].includes(portainer.id) ? "#4d7c0f" : (portainer.badgeColor || "#4d7c0f"));

  const craneColor = new THREE.Color(effectiveColorHex);
  const braceColor = craneColor.clone().lerp(new THREE.Color("#eef2f3"), 0.38);
  const frameMaterial = new THREE.MeshStandardMaterial({ color: craneColor, roughness: 0.58, metalness: 0.28 });
  const braceMaterial = new THREE.MeshStandardMaterial({ color: braceColor, roughness: 0.65, metalness: 0.2 });
  const darkMaterial = new THREE.MeshStandardMaterial({ color: "#29353b", roughness: 0.72, metalness: 0.3 });
  const glassMaterial = new THREE.MeshStandardMaterial({ color: "#38bdf8", roughness: 0.2, metalness: 0.1, transparent: true, opacity: 0.85 });
  const paleMaterial = new THREE.MeshStandardMaterial({ color: "#f1f5f9", roughness: 0.65, metalness: 0.08 });
  const spreaderMaterial = new THREE.MeshStandardMaterial({ color: "#eab308", roughness: 0.55, metalness: 0.2 });
  const warningYellowMaterial = new THREE.MeshStandardMaterial({ color: "#facc15", roughness: 0.6 });

  // Cotas dinâmicas configuradas (ZPMC Super Post-Panamax para P8/P9 vs Post-Panamax)
  const isSuperPostPanamax = portainer.id === "P8" || portainer.id === "P9" || portainer.category === "super-post-panamax";
  const defaultOutreach = isSuperPostPanamax ? 65 : 60;
  const defaultHeight = isSuperPostPanamax ? 48 : 44;
  const boomOutreach = portainer.boomOutreach ?? defaultOutreach;
  const boomHeight = portainer.boomHeight ?? defaultHeight;

  const groundY = QUAY_TOP_Y + 0.3;
  const landBaseZ = -21;
  const waterBaseZ = -1.2;
  const portalSpanZ = Math.abs(waterBaseZ - landBaseZ); // ~19.8m de bitola
  const portalCenterZ = (waterBaseZ + landBaseZ) / 2; // ~ -11.1m

  const boomBottomY = groundY + boomHeight;
  const boomTopY = boomBottomY + 4.2;
  const portalTopY = boomBottomY - 1.2;
  const portalArchY = groundY + Math.min(18, boomHeight * 0.42);

  const boomStartZ = -2.5;
  const boomEndZ = waterBaseZ + boomOutreach;
  const backreachEndZ = landBaseZ - 13.5; // ~ -34.5m
  const boomHalfWidth = 4.2;

  // 1. Pernas do Pórtico (Gantry Legs - Heavy Tapered Box Girders)
  const watersideLegs: BeamSegment3D[] = [];
  const landsideLegs: BeamSegment3D[] = [];
  const bogieCenters: Array<[number, number, number]> = [];

  for (const xSide of [-1, 1]) {
    const baseX = xSide * 9.2;
    const topX = xSide * 7.5;

    // Perna Lado Terra
    landsideLegs.push({
      start: [baseX, groundY + 1.2, landBaseZ],
      end: [topX, portalTopY, landBaseZ + 2.4],
    });
    bogieCenters.push([baseX, groundY + 0.5, landBaseZ]);

    // Perna Lado Mar
    watersideLegs.push({
      start: [baseX, groundY + 1.2, waterBaseZ],
      end: [topX, portalTopY, waterBaseZ - 2.4],
    });
    bogieCenters.push([baseX, groundY + 0.5, waterBaseZ]);
  }

  addBoxBeamBatch(THREE, group, landsideLegs, [1.6, 1.8], frameMaterial);
  addBoxBeamBatch(THREE, group, watersideLegs, [1.8, 2.0], frameMaterial);

  // 2. Balancins e Truques de Rodas com 8 Rodas por Pé (Equalizer Bogies)
  const wheels: Array<[number, number, number]> = [];
  for (const [bx, by, bz] of bogieCenters) {
    // Balancim principal longitudinal
    addBox(THREE, group, [9.2, 0.9, 1.6], [bx, by + 0.35, bz], darkMaterial);
    // Sub-balancins articulados
    addBox(THREE, group, [4.2, 0.6, 1.4], [bx - 2.3, by, bz], darkMaterial);
    addBox(THREE, group, [4.2, 0.6, 1.4], [bx + 2.3, by, bz], darkMaterial);
    // Para-choques / limpa-trilhos amarelos
    addBox(THREE, group, [0.6, 0.7, 1.5], [bx - 4.7, by + 0.2, bz], warningYellowMaterial);
    addBox(THREE, group, [0.6, 0.7, 1.5], [bx + 4.7, by + 0.2, bz], warningYellowMaterial);

    // 8 Rodas de aço por pé (4 eixos duplos sobre o trilho)
    for (let w = 0; w < 4; w++) {
      const wx = bx + (w - 1.5) * 2.2;
      wheels.push([wx, by - 0.15, bz - 0.45]);
      wheels.push([wx, by - 0.15, bz + 0.45]);
    }
  }

  const wheelMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.55, 0.55, 0.6, 12), darkMaterial, wheels.length);
  const wheelPose = new THREE.Object3D();
  wheels.forEach(([x, y, z], index) => {
    wheelPose.position.set(x, y, z);
    wheelPose.rotation.x = Math.PI / 2;
    wheelPose.updateMatrix();
    wheelMesh.setMatrixAt(index, wheelPose.matrix);
  });
  wheelMesh.instanceMatrix.needsUpdate = true;
  group.add(wheelMesh);

  // 3. Travessas e Arco do Portal (Portal Crossbeams & Arch)
  const portalBeams: BeamSegment3D[] = [];
  // Travessa do portal (portal tie beam onde passam os caminhões)
  portalBeams.push(
    { start: [-7.8, portalArchY, waterBaseZ - 1.8], end: [7.8, portalArchY, waterBaseZ - 1.8] },
    { start: [-7.8, portalArchY, landBaseZ + 1.8], end: [7.8, portalArchY, landBaseZ + 1.8] },
    // Vigas superiores do portal
    { start: [-7.5, portalTopY, waterBaseZ - 2.4], end: [7.5, portalTopY, waterBaseZ - 2.4] },
    { start: [-7.5, portalTopY, landBaseZ + 2.4], end: [7.5, portalTopY, landBaseZ + 2.4] },
  );
  // Vigas de conexão transversais entre perna mar e terra
  for (const xSide of [-1, 1]) {
    const x = xSide * 7.5;
    portalBeams.push(
      { start: [x, portalArchY, landBaseZ + 1.8], end: [x, portalArchY, waterBaseZ - 1.8] },
      { start: [x, portalTopY, landBaseZ + 2.4], end: [x, portalTopY, waterBaseZ - 2.4] },
    );
  }
  addBoxBeamBatch(THREE, group, portalBeams, [1.4, 1.5], frameMaterial);

  // Contraventamento diagonal lateral (K / X-Bracing nas laterais)
  const sideBracing: BeamSegment3D[] = [];
  for (const xSide of [-1, 1]) {
    const x1 = xSide * 8.8;
    const x2 = xSide * 7.5;
    sideBracing.push(
      { start: [x1, groundY + 1.2, landBaseZ], end: [x2, portalArchY, portalCenterZ] },
      { start: [x1, groundY + 1.2, waterBaseZ], end: [x2, portalArchY, portalCenterZ] },
      { start: [x2, portalArchY, portalCenterZ], end: [x2, portalTopY, landBaseZ + 2.4] },
      { start: [x2, portalArchY, portalCenterZ], end: [x2, portalTopY, waterBaseZ - 2.4] },
    );
  }
  addBoxBeamBatch(THREE, group, sideBracing, [0.75, 0.75], braceMaterial);

  // Plataforma do topo do portal
  addBox(THREE, group, [17.0, 1.4, portalSpanZ - 3], [0, portalTopY, portalCenterZ], frameMaterial);

  // 4. O Grande Carretel de Cabos de Força (Conforme fotos 1, 2 e 3)
  const reelX = 9.8;
  const reelY = groundY + 10.5;
  const reelZ = portalCenterZ + 1.5;
  const reelOuterRadius = 3.8;
  const reelInnerRadius = 1.4;
  const reelWidth = 1.6;

  // Aro externo duplo
  const reelRimGeom = new THREE.TorusGeometry(reelOuterRadius, 0.18, 8, 24);
  const reelRim1 = new THREE.Mesh(reelRimGeom, frameMaterial);
  reelRim1.position.set(reelX, reelY, reelZ - reelWidth / 2);
  reelRim1.rotation.y = Math.PI / 2;
  group.add(reelRim1);
  const reelRim2 = new THREE.Mesh(reelRimGeom, frameMaterial);
  reelRim2.position.set(reelX, reelY, reelZ + reelWidth / 2);
  reelRim2.rotation.y = Math.PI / 2;
  group.add(reelRim2);

  // Tambor central do carretel
  const reelHub = new THREE.Mesh(new THREE.CylinderGeometry(reelInnerRadius, reelInnerRadius, reelWidth + 0.2, 16), darkMaterial);
  reelHub.position.set(reelX, reelY, reelZ);
  reelHub.rotation.z = Math.PI / 2;
  group.add(reelHub);

  // 8 Raios metálicos (spokes) conectando o centro ao aro
  const reelSpokes: BeamSegment3D[] = [];
  for (let s = 0; s < 8; s++) {
    const angle = (s * Math.PI) / 4;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    reelSpokes.push(
      { start: [reelX, reelY + sin * reelInnerRadius, reelZ + cos * reelInnerRadius], end: [reelX, reelY + sin * reelOuterRadius, reelZ + cos * reelOuterRadius] }
    );
  }
  addBoxBeamBatch(THREE, group, reelSpokes, [0.18, 0.25], frameMaterial);

  // Braço de suporte do carretel conectado à perna do guindaste
  addBox(THREE, group, [2.5, 0.6, 0.8], [reelX - 1.25, reelY, reelZ], darkMaterial);
  addBox(THREE, group, [0.4, 6.0, 0.4], [reelX, reelY - 4.5, reelZ], darkMaterial);

  // 5. Torre Superior em A-Frame (Pylon / Cathead)
  const pylonApexY = boomTopY + (isSuperPostPanamax ? 27.0 : 22.0);
  const pylonApexZ = portalCenterZ + 0.5;

  const pylonMembers: BeamSegment3D[] = [
    // Duas pernas inclinadas da torre
    { start: [-6.5, boomTopY, pylonApexZ - 2.8], end: [-1.4, pylonApexY, pylonApexZ] },
    { start: [6.5, boomTopY, pylonApexZ - 2.8], end: [1.4, pylonApexY, pylonApexZ] },
    { start: [-6.5, boomTopY, pylonApexZ + 2.8], end: [-1.4, pylonApexY, pylonApexZ] },
    { start: [6.5, boomTopY, pylonApexZ + 2.8], end: [1.4, pylonApexY, pylonApexZ] },
    // Travessas horizontais da torre
    { start: [-5.2, boomTopY + (isSuperPostPanamax ? 12.5 : 10.5), pylonApexZ], end: [5.2, boomTopY + (isSuperPostPanamax ? 12.5 : 10.5), pylonApexZ] },
    { start: [-3.2, boomTopY + (isSuperPostPanamax ? 20.0 : 17.0), pylonApexZ], end: [3.2, boomTopY + (isSuperPostPanamax ? 20.0 : 17.0), pylonApexZ] },
  ];
  addBoxBeamBatch(THREE, group, pylonMembers, [1.2, 1.2], frameMaterial);

  // Plataforma dupla de roldanas no ápice da torre (Cathead Platform)
  addBox(THREE, group, [4.8, 0.45, 4.2], [0, pylonApexY + 0.2, pylonApexZ], paleMaterial);
  addBox(THREE, group, [4.6, 1.1, 0.1], [0, pylonApexY + 0.8, pylonApexZ - 2.0], warningYellowMaterial);
  addBox(THREE, group, [4.6, 1.1, 0.1], [0, pylonApexY + 0.8, pylonApexZ + 2.0], warningYellowMaterial);
  addBox(THREE, group, [0.1, 1.1, 4.0], [-2.3, pylonApexY + 0.8, pylonApexZ], warningYellowMaterial);
  addBox(THREE, group, [0.1, 1.1, 4.0], [2.3, pylonApexY + 0.8, pylonApexZ], warningYellowMaterial);

  // Roldanas de cabo no ápice
  const sheave1 = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 2.2, 16), darkMaterial);
  sheave1.position.set(0, pylonApexY + 1.2, pylonApexZ);
  sheave1.rotation.z = Math.PI / 2;
  group.add(sheave1);

  // 6. Contra-Lança Fixa (Fixed Backreach na estrutura do pórtico)
  const backreachLength = boomStartZ - backreachEndZ;
  const backreachGirders: BeamSegment3D[] = [];
  const backreachLattice: BeamSegment3D[] = [];
  const backreachCrossWalkway: BeamSegment3D[] = [];

  for (const xSide of [-1, 1]) {
    const x = xSide * boomHalfWidth;
    backreachGirders.push(
      { start: [x, boomBottomY, backreachEndZ], end: [x, boomBottomY, boomStartZ] },
      { start: [x, boomTopY, backreachEndZ], end: [x, boomTopY, boomStartZ] },
    );
    const panels = Math.max(8, Math.floor(backreachLength / 4.2));
    const pLen = backreachLength / panels;
    for (let p = 0; p < panels; p++) {
      const z1 = backreachEndZ + p * pLen;
      const z2 = z1 + pLen;
      backreachLattice.push(
        { start: [x, boomBottomY, z1], end: [x, boomTopY, z1] },
        { start: [x, boomBottomY, z1], end: [x, boomTopY, z2] },
        { start: [x, boomTopY, z1], end: [x, boomBottomY, z2] },
      );
    }
    backreachLattice.push({ start: [x, boomBottomY, boomStartZ], end: [x, boomTopY, boomStartZ] });
  }
  addBoxBeamBatch(THREE, group, backreachGirders, [0.85, 0.85], frameMaterial);
  addBoxBeamBatch(THREE, group, backreachLattice, [0.32, 0.32], braceMaterial);

  // Passarela de pedestres fixa na contra-lança
  addBox(THREE, group, [1.4, 0.15, backreachLength], [0, boomTopY + 0.1, (boomStartZ + backreachEndZ) / 2], paleMaterial);
  for (const xSide of [-0.75, 0.75]) {
    backreachCrossWalkway.push(
      { start: [xSide, boomTopY + 1.1, backreachEndZ], end: [xSide, boomTopY + 1.1, boomStartZ] }
    );
  }
  addRoundBeamBatch(THREE, group, backreachCrossWalkway, 0.05, warningYellowMaterial);
  addBox(THREE, group, [boomHalfWidth * 2 + 1.2, 2.0, 1.0], [0, (boomBottomY + boomTopY) / 2, backreachEndZ], darkMaterial);

  // 7. Lança Marítima Móvel (Movable Outreach Boom com Articulação Hinge)
  const boomGroup = new THREE.Group();
  boomGroup.position.set(0, boomBottomY, boomStartZ);

  const outreachLength = boomEndZ - boomStartZ;
  const outreachGirders: BeamSegment3D[] = [];
  const outreachLattice: BeamSegment3D[] = [];
  const outreachCrossWalkway: BeamSegment3D[] = [];

  for (const xSide of [-1, 1]) {
    const x = xSide * boomHalfWidth;
    outreachGirders.push(
      { start: [x, 0, 0], end: [x, 0, outreachLength] },
      { start: [x, 4.2, 0], end: [x, 4.2, outreachLength] },
    );

    const panels = Math.max(12, Math.floor(outreachLength / 4.2));
    const pLen = outreachLength / panels;
    for (let p = 0; p < panels; p++) {
      const z1 = p * pLen;
      const z2 = z1 + pLen;
      outreachLattice.push(
        { start: [x, 0, z1], end: [x, 4.2, z1] },
        { start: [x, 0, z1], end: [x, 4.2, z2] },
        { start: [x, 4.2, z1], end: [x, 0, z2] },
      );
    }
    outreachLattice.push({ start: [x, 0, outreachLength], end: [x, 4.2, outreachLength] });

    // Pino reforçado da articulação (Hinge pin)
    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 1.2, 16), darkMaterial);
    pin.position.set(x, 0, 0);
    pin.rotation.z = Math.PI / 2;
    boomGroup.add(pin);
  }
  addBoxBeamBatch(THREE, boomGroup, outreachGirders, [0.85, 0.85], frameMaterial);
  addBoxBeamBatch(THREE, boomGroup, outreachLattice, [0.32, 0.32], braceMaterial);

  // Passarela de pedestres no topo da lança marítima
  addBox(THREE, boomGroup, [1.4, 0.15, outreachLength], [0, 4.2 + 0.1, outreachLength / 2], paleMaterial);
  for (const xSide of [-0.75, 0.75]) {
    outreachCrossWalkway.push(
      { start: [xSide, 4.2 + 1.1, 0], end: [xSide, 4.2 + 1.1, outreachLength] }
    );
  }
  addRoundBeamBatch(THREE, boomGroup, outreachCrossWalkway, 0.05, warningYellowMaterial);

  // Cabeceira da lança na ponta marítima
  addBox(THREE, boomGroup, [boomHalfWidth * 2 + 1.4, 2.2, 1.2], [0, 2.1, outreachLength], darkMaterial);
  // Holofotes de alta potência apontados para o convés
  for (const xSide of [-2.5, 0, 2.5]) {
    addBox(THREE, boomGroup, [0.8, 0.6, 0.5], [xSide, -0.4, outreachLength - 0.5], paleMaterial);
  }

  // Ângulo da lança: na área de navio = arriada (0 rad / horizontal). Fora da área de navio = levantada (~68.4°).
  const boomAngle = isOverVessel ? 0 : -Math.PI * 0.38;
  boomGroup.rotation.x = boomAngle;
  group.add(boomGroup);

  // 8. Tirantes e Cabos de Içamento (Forestays & Backstays)
  const backstays: BeamSegment3D[] = [];
  for (const xSide of [-1, 1]) {
    const x = xSide * boomHalfWidth;
    backstays.push({
      start: [xSide * 1.4, pylonApexY, pylonApexZ],
      end: [x, boomTopY, backreachEndZ + 1.5],
    });
  }
  addRoundBeamBatch(THREE, group, backstays, 0.24, darkMaterial);

  if (isOverVessel) {
    // Lança Arriada: tirantes rígidos articulados horizontais conectando o ápice à lança
    const stayMidZ = boomStartZ + boomOutreach * 0.48;
    const stayMidY = boomTopY + 3.8;
    const stayTipZ = boomStartZ + boomOutreach * 0.88;
    const stayBars: BeamSegment3D[] = [];

    for (const xSide of [-1, 1]) {
      const x = xSide * boomHalfWidth;
      stayBars.push(
        { start: [xSide * 1.4, pylonApexY, pylonApexZ], end: [x, stayMidY, stayMidZ] },
        { start: [x, stayMidY, stayMidZ], end: [x, boomTopY, stayTipZ] },
        { start: [x, stayMidY, stayMidZ], end: [x, boomTopY, stayMidZ] },
      );
    }
    addRoundBeamBatch(THREE, group, stayBars, 0.24, darkMaterial);
    addRoundBeamBatch(THREE, group, [
      { start: [-boomHalfWidth, stayMidY, stayMidZ], end: [boomHalfWidth, stayMidY, stayMidZ] }
    ], 0.2, frameMaterial);
  } else {
    // Lança Levantada: cabos de aço de luffing estendidos do ápice da torre até a lança erguida
    const cosA = Math.cos(boomAngle);
    const sinA = Math.sin(boomAngle);
    const localAnchorZ = boomOutreach * 0.52;
    const localAnchorY = 4.2;
    const yAnc = boomBottomY + localAnchorY * cosA - localAnchorZ * sinA;
    const zAnc = boomStartZ + localAnchorY * sinA + localAnchorZ * cosA;

    const luffingCables: BeamSegment3D[] = [];
    for (const xSide of [-1, 1]) {
      const x = xSide * boomHalfWidth;
      luffingCables.push(
        { start: [xSide * 1.4, pylonApexY + 1.2, pylonApexZ], end: [x, yAnc, zAnc] },
        { start: [xSide * 1.4, pylonApexY + 0.6, pylonApexZ], end: [x, yAnc - 1.2, zAnc - 0.6] },
      );
    }
    addRoundBeamBatch(THREE, group, luffingCables, 0.18, darkMaterial);
  }

  // 9. Casa de Máquinas (Machinery House) na Contra-Lança Fixa
  const machZ = landBaseZ - 6.5; // ~ -27.5m
  const machY = boomTopY + 3.2;
  const machWidth = isSuperPostPanamax ? 13.5 : 12.5;
  const machHeight = isSuperPostPanamax ? 6.2 : 5.8;
  const machLength = isSuperPostPanamax ? 12.5 : 11.5;
  addBox(THREE, group, [machWidth, machHeight, machLength], [0, machY, machZ], paleMaterial);
  addBox(THREE, group, [machWidth + 0.1, 1.4, machLength * 0.65], [0, machY + 1.2, machZ], darkMaterial);
  addBox(THREE, group, [machWidth + 0.7, 0.2, machLength + 0.7], [0, machY + machHeight / 2 + 0.1, machZ], frameMaterial);

  // Placas laterais com logotipo Rio Brasil Terminais e ID do portêiner
  const logoMaterial = createPortainerLogoMaterial(THREE, portainer.id, isSuperPostPanamax, effectiveBadgeHex);
  const logoPlateGeo = new THREE.PlaneGeometry(machLength * 0.72, machHeight * 0.68);
  const plateRight = new THREE.Mesh(logoPlateGeo, logoMaterial);
  plateRight.position.set(machWidth / 2 + 0.08, machY, machZ);
  plateRight.rotation.y = Math.PI / 2;
  group.add(plateRight);
  const plateLeft = new THREE.Mesh(logoPlateGeo, logoMaterial);
  plateLeft.position.set(-machWidth / 2 - 0.08, machY, machZ);
  plateLeft.rotation.y = -Math.PI / 2;
  group.add(plateLeft);

  // 10. Trole (Trolley) com Cabine Panorâmica e Spreader Automático
  const trolleyZ = isOverVessel
    ? Math.min(boomEndZ - 6, Math.max(boomStartZ + 12, waterBaseZ + 18))
    : boomStartZ - 4.2;
  const trolleyY = boomBottomY - 0.7;

  // Chassi do trole correndo sob as vigas
  addBox(THREE, group, [boomHalfWidth * 2 - 0.4, 1.4, 5.8], [0, trolleyY, trolleyZ], darkMaterial);

  // Cabine Panorâmica Envidraçada do Operador
  const cabinX = 3.6;
  const cabinY = trolleyY - 1.8;
  addBox(THREE, group, [2.4, 2.2, 2.8], [cabinX, cabinY, trolleyZ + 1.2], paleMaterial);
  addBox(THREE, group, [2.2, 1.2, 0.08], [cabinX, cabinY - 0.2, trolleyZ + 2.62], glassMaterial);
  addBox(THREE, group, [0.08, 1.2, 2.6], [cabinX + 1.22, cabinY - 0.2, trolleyZ + 1.2], glassMaterial);

  // Spreader e cabos de içamento
  const spreaderY = isOverVessel
    ? Math.max(groundY + 8, boomBottomY - 18.0)
    : trolleyY - 2.8;

  const hoistCables: BeamSegment3D[] = [];
  for (const xSide of [-1, 1]) {
    for (const zSide of [-1, 1]) {
      hoistCables.push({
        start: [xSide * 3.8, trolleyY - 0.4, trolleyZ + zSide * 2.2],
        end: [xSide * 5.8, spreaderY + 0.8, trolleyZ + zSide * 1.1],
      });
    }
  }
  addRoundBeamBatch(THREE, group, hoistCables, 0.08, darkMaterial);

  // Spreader Telescópico Automático
  addBox(THREE, group, [12.4, 0.65, 2.5], [0, spreaderY + 0.35, trolleyZ], spreaderMaterial);
  addBox(THREE, group, [2.6, 0.85, 2.6], [0, spreaderY + 0.85, trolleyZ], darkMaterial);

  // Aletas guias / flippers
  for (const xSide of [-1, 1]) {
    for (const zSide of [-1, 1]) {
      const flipper = addBox(THREE, group, [0.4, 1.1, 0.4], [xSide * 6.2, spreaderY - 0.2, trolleyZ + zSide * 1.3], warningYellowMaterial);
      flipper.rotation.z = isOverVessel ? -xSide * 0.35 : 0;
    }
  }

  scene.add(group);
}

function addBollardLabel(
  THREE: ThreeModule,
  scene: import("three").Scene,
  id: string,
  position: number,
  total: number,
  color: string,
  estimated: boolean,
) {
  const canvas = document.createElement("canvas");
  canvas.width = 96;
  canvas.height = 40;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.fillStyle = color;
  context.fillRect(2, 2, 92, 36);
  context.strokeStyle = "rgba(15, 23, 42, 0.8)";
  context.lineWidth = 3;
  context.strokeRect(2, 2, 92, 36);
  context.fillStyle = "#ffffff";
  context.font = `800 ${id.length > 4 ? 17 : id.length === 4 ? 21 : 27}px Arial, sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(id, 48, 21, 86);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    opacity: estimated ? 0.72 : 1,
    depthWrite: false,
  });
  const label = new THREE.Sprite(material);
  label.position.set(stationToX(position, total), QUAY_TOP_Y + 3.0, -0.7);
  label.scale.set(Math.max(6, Math.min(12, id.length * 2.1)), 3, 1);
  label.userData.bollardId = id;
  scene.add(label);
}

function addMooringLines(THREE: ThreeModule, scene: import("three").Scene, scenario: Scenario, total: number) {
  const bollards = new Map(bollardDisplayPositions(scenario.bollards, total).map((bollard) => [bollard.id, bollard]));
  const cableMaterial = new THREE.MeshStandardMaterial({
    color: "#f1cc19",
    roughness: 0.72,
    metalness: 0.02,
    emissive: "#4a3d00",
    emissiveIntensity: 0.14,
  });

  for (const vessel of scenario.vessels) {
    const beam = Math.max(1, vessel.beam);
    const nearSideZ = BERTH_GAP + beam * 0.01 + 0.1;
    const draft = Number.isFinite(vessel.draft) ? Math.max(1, Math.min(18, vessel.draft)) : 10;
    const deckHeight = Math.max(6, Math.min(9, draft * 0.6));
    for (const line of vessel.mooringLines) {
      if (!line.bollardId) continue;
      const bollard = bollards.get(line.bollardId);
      if (!bollard) continue;
      const offset = normalizeMooringOffset(line.type, vessel.loa, line.shipOffset ?? defaultMooringOffset(line.type, vessel.loa));
      const shipStation = vessel.position + berthwiseOffsetFromStern(vessel.loa, vessel.berthingSide, offset);
      const shipX = stationToX(shipStation, total);
      const quayX = stationToX(bollard.position, total);
      const start = new THREE.Vector3(shipX, deckHeight + 0.65, nearSideZ);
      const end = new THREE.Vector3(quayX, QUAY_TOP_Y + 1.15, QUAY_EDGE_Z - 0.6);
      const span = start.distanceTo(end);
      const slack = Math.min(1.25, Math.max(0.35, span * 0.018));
      const control = start.clone().lerp(end, 0.5);
      control.y -= slack * 2;
      const curve = new THREE.QuadraticBezierCurve3(start, control, end);
      const rope = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.18, 5, false), cableMaterial);
      rope.userData.lineType = line.type;
      rope.userData.vesselId = vessel.id;
      scene.add(rope);
    }
  }
}

function addShoreManifolds(THREE: ThreeModule, scene: import("three").Scene, scenario: Scenario, total: number) {
  const b297 = scenario.bollards.find((b) => b.id === "297")?.position ?? 276.9;
  const b296 = scenario.bollards.find((b) => b.id === "296")?.position ?? 306.9;
  const b294 = scenario.bollards.find((b) => b.id === "294")?.position ?? 362.9;

  const manifold297_296_M = (b297 + b296) / 2; // ~291.9m
  const manifold294_M = b294; // ~362.9m

  const concreteMat = new THREE.MeshStandardMaterial({ color: "#e2e8f0", roughness: 0.85 });
  const pipeMatRed = new THREE.MeshStandardMaterial({ color: "#dc2626", roughness: 0.45, metalness: 0.6 });
  const pipeMatBlue = new THREE.MeshStandardMaterial({ color: "#0284c7", roughness: 0.45, metalness: 0.6 });
  const valveMat = new THREE.MeshStandardMaterial({ color: "#f59e0b", roughness: 0.35, metalness: 0.5 });
  const darkMat = new THREE.MeshStandardMaterial({ color: "#1e293b", roughness: 0.6 });

  const manifolds = [
    { name: "MANIFOLD 297–296", station: manifold297_296_M, z: -3.4, isLand: false },
    { name: "MANIFOLD 294", station: manifold294_M, z: -3.4, isLand: false },
    { name: "MANIFOLD LADO TERRA", station: manifold297_296_M, z: -17.5, isLand: true },
  ];

  for (const mf of manifolds) {
    const group = new THREE.Group();
    const xPos = stationToX(mf.station, total);
    group.position.set(xPos, QUAY_TOP_Y, mf.z);

    const length = mf.isLand ? 13 : 9.0;
    const depth = mf.isLand ? 6.0 : 4.0;
    // 1. Base de concreto elevada
    addBox(THREE, group, [length, 0.45, depth], [0, 0.22, 0], concreteMat);

    // 2. Barreira amarela de proteção
    const railMat = new THREE.MeshStandardMaterial({ color: "#eab308", roughness: 0.5 });
    for (const side of [-1, 1]) {
      addBox(THREE, group, [length * 0.95, 0.14, 0.14], [0, 0.85, side * (depth * 0.46)], railMat);
      for (const px of [-length * 0.45, 0, length * 0.45]) {
        addBox(THREE, group, [0.14, 0.75, 0.14], [px, 0.42, side * (depth * 0.46)], railMat);
      }
    }

    // 3. Tubulações horizontais coletoras
    const pipeCount = mf.isLand ? 3 : 2;
    for (let p = 0; p < pipeCount; p += 1) {
      const pz = (p - (pipeCount - 1) / 2) * 1.25;
      const pipeGeo = new THREE.CylinderGeometry(0.26, 0.26, length * 0.88, 10);
      const pipeMesh = new THREE.Mesh(pipeGeo, p === 1 && mf.isLand ? pipeMatBlue : pipeMatRed);
      pipeMesh.rotation.z = Math.PI / 2;
      pipeMesh.position.set(0, 0.65 + p * 0.38, pz);
      group.add(pipeMesh);

      // Flanges e válvulas verticais
      for (const vx of [-length * 0.3, 0, length * 0.3]) {
        const valveStem = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.85, 8), darkMat);
        valveStem.position.set(vx, 1.05 + p * 0.38, pz);
        group.add(valveStem);

        const handwheel = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.05, 8, 14), valveMat);
        handwheel.rotation.x = Math.PI / 2;
        handwheel.position.set(vx, 1.48 + p * 0.38, pz);
        group.add(handwheel);
      }
    }

    // 4. Placa identificadora com Sprite 3D nítido
    const canvas = document.createElement("canvas");
    canvas.width = 192;
    canvas.height = 52;
    const context = canvas.getContext("2d");
    if (context) {
      context.fillStyle = "#b91c1c";
      context.fillRect(2, 2, 188, 48);
      context.strokeStyle = "#ffffff";
      context.lineWidth = 3;
      context.strokeRect(4, 4, 184, 44);
      context.fillStyle = "#ffffff";
      context.font = "bold 18px Arial, sans-serif";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(mf.name, 96, 26, 180);

      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.generateMipmaps = false;
      const spriteMat = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
      const sprite = new THREE.Sprite(spriteMat);
      sprite.position.set(0, 3.2, 0);
      sprite.scale.set(mf.isLand ? 15 : 12, 3.2, 1);
      group.add(sprite);
    }

    scene.add(group);
  }
}

function addCompanyBoundaryFence(
  THREE: ThreeModule,
  scene: import("three").Scene,
  scenario: Scenario,
  total: number,
) {
  const b278 = scenario.bollards.find((b) => b.id === "278")?.position ?? 796.9;
  const b277 = scenario.bollards.find((b) => b.id === "277")?.position ?? 823.4;
  const fenceM = (b278 + b277) / 2; // ~810.15 m (ponto médio exato entre cabeços 278 e 277)
  const fenceX = stationToX(fenceM, total);

  const group = new THREE.Group();
  group.position.x = fenceX;

  // 1. Piso acinzentado diferenciado da empresa vizinha (estação > fenceM até o fim do cais)
  const neighborQuayLength = Math.max(0, total - fenceM);
  if (neighborQuayLength > 0.5) {
    const neighborCenterX = stationToX(fenceM + neighborQuayLength / 2, total);
    const neighborMat = new THREE.MeshStandardMaterial({
      color: "#5a6870",
      roughness: 0.92,
      metalness: 0.05,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });
    const neighborDeck = new THREE.Mesh(
      new THREE.PlaneGeometry(neighborQuayLength, 30),
      neighborMat,
    );
    neighborDeck.rotation.x = -Math.PI / 2;
    neighborDeck.position.set(neighborCenterX, QUAY_TOP_Y + 0.015, -15);
    scene.add(neighborDeck);
  }

  // 2. Faixa zebrada amarela e preta / demarcação de segurança no solo ao longo da divisa
  const stripeCanvas = document.createElement("canvas");
  stripeCanvas.width = 128;
  stripeCanvas.height = 128;
  const sCtx = stripeCanvas.getContext("2d");
  if (sCtx) {
    sCtx.fillStyle = "#eab308"; // Amarelo de segurança
    sCtx.fillRect(0, 0, 128, 128);
    sCtx.fillStyle = "#1e293b"; // Listras pretas diagonais
    for (let i = -128; i < 256; i += 32) {
      sCtx.beginPath();
      sCtx.moveTo(i, 0);
      sCtx.lineTo(i + 16, 0);
      sCtx.lineTo(i + 16 + 128, 128);
      sCtx.lineTo(i + 128, 128);
      sCtx.closePath();
      sCtx.fill();
    }
  }
  const stripeTex = new THREE.CanvasTexture(stripeCanvas);
  stripeTex.wrapS = THREE.RepeatWrapping;
  stripeTex.wrapT = THREE.RepeatWrapping;
  stripeTex.repeat.set(1, 14);
  const stripeMat = new THREE.MeshStandardMaterial({
    map: stripeTex,
    roughness: 0.8,
    side: THREE.DoubleSide,
  });
  const groundStripe = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 29.2), stripeMat);
  groundStripe.rotation.x = -Math.PI / 2;
  groundStripe.position.set(0, QUAY_TOP_Y + 0.02, -15);
  group.add(groundStripe);

  // 3. Materiais estruturais da cerca
  const steelPostMat = new THREE.MeshStandardMaterial({
    color: "#334155",
    roughness: 0.35,
    metalness: 0.75,
  });
  const railMat = new THREE.MeshStandardMaterial({
    color: "#475569",
    roughness: 0.45,
    metalness: 0.65,
  });
  const concreteBaseMat = new THREE.MeshStandardMaterial({
    color: "#cbd5e1",
    roughness: 0.9,
  });

  // Textura do alambrado / malha losangular semi-transparente
  const meshCanvas = document.createElement("canvas");
  meshCanvas.width = 64;
  meshCanvas.height = 64;
  const mCtx = meshCanvas.getContext("2d");
  if (mCtx) {
    mCtx.clearRect(0, 0, 64, 64);
    mCtx.strokeStyle = "#94a3b8";
    mCtx.lineWidth = 3.5;
    mCtx.beginPath();
    mCtx.moveTo(32, 0); mCtx.lineTo(64, 32); mCtx.lineTo(32, 64); mCtx.lineTo(0, 32); mCtx.closePath();
    mCtx.stroke();
    mCtx.beginPath();
    mCtx.moveTo(0, 0); mCtx.lineTo(32, 32); mCtx.lineTo(64, 0);
    mCtx.moveTo(0, 64); mCtx.lineTo(32, 32); mCtx.lineTo(64, 64);
    mCtx.stroke();
  }
  const meshTex = new THREE.CanvasTexture(meshCanvas);
  meshTex.wrapS = THREE.RepeatWrapping;
  meshTex.wrapT = THREE.RepeatWrapping;
  meshTex.repeat.set(24, 4);
  const fenceMeshMat = new THREE.MeshStandardMaterial({
    map: meshTex,
    transparent: true,
    opacity: 0.82,
    roughness: 0.5,
    metalness: 0.6,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  // Painel de tela contínuo da cerca (altura 2.4m, de z = -0.5 até z = -29.5)
  const fenceLength = 29.0;
  const fenceCenterZ = -15.0;
  const fenceHeight = 2.4;
  const fenceMeshPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(fenceLength, fenceHeight),
    fenceMeshMat,
  );
  fenceMeshPlane.rotation.y = Math.PI / 2;
  fenceMeshPlane.position.set(0, QUAY_TOP_Y + fenceHeight / 2 + 0.15, fenceCenterZ);
  group.add(fenceMeshPlane);

  // 4. Postes verticais espaçados ao longo do cais
  const postSpacing = 2.4;
  const postCount = Math.floor(fenceLength / postSpacing) + 1;
  const startZ = -0.5;

  for (let i = 0; i < postCount; i += 1) {
    const postZ = startZ - i * postSpacing;
    if (postZ < -29.6) continue;

    // Sapata / base de concreto no piso
    addBox(THREE, group, [0.36, 0.22, 0.36], [0, QUAY_TOP_Y + 0.11, postZ], concreteBaseMat);

    // Pilar metálico vertical (2.65m de altura)
    const postGeo = new THREE.CylinderGeometry(0.065, 0.065, 2.65, 8);
    const postMesh = new THREE.Mesh(postGeo, steelPostMat);
    postMesh.position.set(0, QUAY_TOP_Y + 1.35, postZ);
    group.add(postMesh);

    // Braço inclinado superior a 45° (suporte da concertina de segurança)
    const armGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.55, 6);
    const armMesh = new THREE.Mesh(armGeo, steelPostMat);
    armMesh.rotation.z = Math.PI / 4;
    armMesh.position.set(-0.18, QUAY_TOP_Y + 2.8, postZ);
    group.add(armMesh);
  }

  // 5. Trilhos horizontais de reforço (superior, intermediário e inferior)
  for (const railY of [QUAY_TOP_Y + 0.18, QUAY_TOP_Y + 1.35, QUAY_TOP_Y + 2.55]) {
    const railGeo = new THREE.CylinderGeometry(0.04, 0.04, fenceLength, 8);
    const railMesh = new THREE.Mesh(railGeo, railMat);
    railMesh.rotation.x = Math.PI / 2;
    railMesh.position.set(0, railY, fenceCenterZ);
    group.add(railMesh);
  }

  // 6. Concertina / arame farpado no topo dos braços inclinados
  const razorWireMat = new THREE.MeshStandardMaterial({
    color: "#94a3b8",
    roughness: 0.3,
    metalness: 0.85,
  });
  const razorLineGeo = new THREE.CylinderGeometry(0.025, 0.025, fenceLength, 6);
  const razorLine = new THREE.Mesh(razorLineGeo, razorWireMat);
  razorLine.rotation.x = Math.PI / 2;
  razorLine.position.set(-0.35, QUAY_TOP_Y + 2.95, fenceCenterZ);
  group.add(razorLine);

  for (let cz = startZ; cz >= -29.5; cz -= 0.75) {
    const ringGeo = new THREE.TorusGeometry(0.24, 0.018, 6, 12);
    const ringMesh = new THREE.Mesh(ringGeo, razorWireMat);
    ringMesh.rotation.y = Math.PI / 2;
    ringMesh.position.set(-0.35, QUAY_TOP_Y + 2.95, cz);
    group.add(ringMesh);
  }

  // 7. Placas físicas montadas na grade (altura dos olhos, legíveis em ambos os lados)
  for (const signZ of [-6.0, -18.0]) {
    const signCanvas = document.createElement("canvas");
    signCanvas.width = 256;
    signCanvas.height = 72;
    const sCtx2 = signCanvas.getContext("2d");
    if (sCtx2) {
      sCtx2.fillStyle = "#991b1b"; // Vermelho institucional da Cerca
      sCtx2.fillRect(2, 2, 252, 68);
      sCtx2.strokeStyle = "#ffffff";
      sCtx2.lineWidth = 4;
      sCtx2.strokeRect(5, 5, 246, 62);
      sCtx2.fillStyle = "#ffffff";
      sCtx2.font = "bold 20px Arial, sans-serif";
      sCtx2.textAlign = "center";
      sCtx2.textBaseline = "middle";
      sCtx2.fillText("CERCA · DIVISA ENTRE EMPRESAS", 128, 26, 240);
      sCtx2.font = "bold 13px Arial, sans-serif";
      sCtx2.fillStyle = "#fecaca";
      sCtx2.fillText("LIMITE DE CONCESSÃO (CAB. 278 – 277)", 128, 50, 240);
    }
    const signTex = new THREE.CanvasTexture(signCanvas);
    signTex.colorSpace = THREE.SRGBColorSpace;
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      roughness: 0.4,
      side: THREE.DoubleSide,
    });
    const signBoard = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.75), signMat);
    signBoard.rotation.y = Math.PI / 2;
    signBoard.position.set(0.04, QUAY_TOP_Y + 1.85, signZ);
    group.add(signBoard);

    const signBoardBack = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.75), signMat);
    signBoardBack.rotation.y = -Math.PI / 2;
    signBoardBack.position.set(-0.04, QUAY_TOP_Y + 1.85, signZ);
    group.add(signBoardBack);
  }

  // 8. Marcador / Sprite flutuante de identificação (visível e nítido de qualquer ângulo 3D)
  const labelCanvas = document.createElement("canvas");
  labelCanvas.width = 256;
  labelCanvas.height = 64;
  const lCtx = labelCanvas.getContext("2d");
  if (lCtx) {
    lCtx.fillStyle = "#991b1b";
    lCtx.fillRect(3, 3, 250, 58);
    lCtx.strokeStyle = "#ffffff";
    lCtx.lineWidth = 3.5;
    lCtx.strokeRect(5, 5, 246, 54);
    lCtx.fillStyle = "#ffffff";
    lCtx.font = "bold 21px Arial, sans-serif";
    lCtx.textAlign = "center";
    lCtx.textBaseline = "middle";
    lCtx.fillText("CERCA · DIVISA DE EMPRESA", 128, 24, 240);
    lCtx.font = "bold 13px Arial, sans-serif";
    lCtx.fillStyle = "#fed7aa";
    lCtx.fillText(`CAB. 278 ⮂ 277 · ${fenceM.toFixed(1).replace(".", ",")} m`, 128, 45, 240);
  }
  const labelTex = new THREE.CanvasTexture(labelCanvas);
  labelTex.colorSpace = THREE.SRGBColorSpace;
  labelTex.generateMipmaps = false;
  const spriteMat = new THREE.SpriteMaterial({
    map: labelTex,
    transparent: true,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(spriteMat);
  sprite.position.set(0, QUAY_TOP_Y + 5.0, -15.0);
  sprite.scale.set(13.0, 3.2, 1);
  group.add(sprite);

  scene.add(group);
}

function buildScene(
  THREE: ThreeModule,
  scene: import("three").Scene,
  scenario: Scenario,
  onTextureLoaded?: () => void,
) {
  const total = Math.max(1, totalQuayLength(scenario.segments));
  const segments = segmentOffsets(scenario.segments);
  const segmentColors = ["#d9c8a9", "#d9cfbd", "#bccbd0", "#c7d7d7"];
  const waterMaterial = new THREE.MeshStandardMaterial({ color: "#8fc4cd", roughness: 0.34, metalness: 0.04 });
  const water = new THREE.Mesh(new THREE.PlaneGeometry(total + 180, 430), waterMaterial);
  water.rotation.x = -Math.PI / 2;
  water.position.set(0, 0, 185);
  scene.add(water);

  for (const [index, segment] of segments.entries()) {
    const length = Math.max(0.5, segment.length);
    const quayMaterial = new THREE.MeshStandardMaterial({ color: segmentColors[index % segmentColors.length], roughness: 0.92 });
    const quay = new THREE.Mesh(new THREE.BoxGeometry(length, 8, 30), quayMaterial);
    quay.position.set(stationToX(segment.start + length / 2, total), 0, -15);
    scene.add(quay);
  }

  const edgeMaterial = new THREE.MeshStandardMaterial({ color: "#546c74", roughness: 0.8 });
  addBox(THREE, scene, [total, 0.5, 0.9], [0, 3.8, -0.35], edgeMaterial);

  const railMaterial = new THREE.MeshStandardMaterial({ color: "#46545a", roughness: 0.54, metalness: 0.48 });
  for (const z of [-22, -20, -2.2, -0.2]) {
    addBox(THREE, scene, [total, 0.24, 0.42], [0, QUAY_TOP_Y + 0.12, z], railMaterial);
  }

  const bollardDisplays = bollardDisplayPositions(scenario.bollards, total);
  if (bollardDisplays.length) {
    const bollardGeo = new THREE.CylinderGeometry(0.55, 0.82, 1.55, 8);
    const bollardMat = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.72, metalness: 0.22 });
    const posts = new THREE.InstancedMesh(bollardGeo, bollardMat, bollardDisplays.length);
    const pose = new THREE.Object3D();
    bollardDisplays.forEach((display, index) => {
      pose.position.set(stationToX(display.position, total), QUAY_TOP_Y + 0.7, -0.6);
      pose.scale.setScalar(display.estimated ? 0.72 : 1);
      pose.updateMatrix();
      posts.setMatrixAt(index, pose.matrix);
      const type = scenario.bollards.find((bollard) => bollard.id === display.id)?.type ?? display.type ?? "duplo";
      const typeColor = BOLLARD_TYPES[type]?.color ?? "#3a7ebf";
      posts.setColorAt(index, new THREE.Color(typeColor));
      addBollardLabel(THREE, scene, display.id, display.position, total, typeColor, display.estimated);
    });
    posts.instanceMatrix.needsUpdate = true;
    if (posts.instanceColor) posts.instanceColor.needsUpdate = true;
    scene.add(posts);
  }

  const vesselRefs = scenario.vessels.map((vessel) => ({
    vessel,
    ...addVessel(THREE, scene, vessel, total, onTextureLoaded),
  }));
  addMooringLines(THREE, scene, scenario, total);
  addShoreManifolds(THREE, scene, scenario, total);
  addCompanyBoundaryFence(THREE, scene, scenario, total);

  if (scenario.showPortainers !== false) {
    const vessels = scenario.vessels ?? [];
    for (const portainer of scenario.portainers ?? DEFAULT_PORTAINERS) {
      const isOverVessel = vessels.some((vessel) => {
        const vStart = Math.min(vessel.position, vessel.position + vessel.loa);
        const vEnd = Math.max(vessel.position, vessel.position + vessel.loa);
        return portainer.position >= vStart - 2 && portainer.position <= vEnd + 2;
      });
      addPortainer(THREE, scene, portainer, total, isOverVessel);
    }
  }

  const gangwayMaterial = new THREE.MeshStandardMaterial({ color: "#7c72aa", roughness: 0.8 });
  for (const { vessel, deckHeight } of vesselRefs) {
    const offset = Math.max(0, Math.min(vessel.loa, vessel.gangwayOffset));
    const gangwayStation = vessel.position + berthwiseOffsetFromStern(vessel.loa, vessel.berthingSide, offset);
    const gangwayX = stationToX(gangwayStation, total);
    const nearSideZ = BERTH_GAP + Math.max(1, vessel.beam) * 0.01 + 0.1;
    const startZ = QUAY_EDGE_Z - 0.7;
    const rampLength = nearSideZ - startZ;
    const deckTop = deckHeight + 0.45;
    const ramp = addBox(THREE, scene, [2.2, 0.55, rampLength], [gangwayX, (QUAY_TOP_Y + deckTop) / 2, (nearSideZ + startZ) / 2], gangwayMaterial);
    ramp.rotation.x = -Math.atan2(deckTop - QUAY_TOP_Y, rampLength);
  }

  return { total, bollardCount: bollardDisplays.length };
}

function disposeScene(scene: import("three").Scene) {
  const geometries = new Set<import("three").BufferGeometry>();
  const materials = new Set<import("three").Material>();
  const textures = new Set<import("three").Texture>();
  scene.traverse((object) => {
    const renderable = object as import("three").Mesh;
    const sprite = object as import("three").Sprite;
    if (!renderable.isMesh && !(object as import("three").InstancedMesh).isInstancedMesh && !(object as import("three").Line).isLine && !sprite.isSprite) return;
    const resource = object as import("three").Mesh;
    if (resource.geometry) geometries.add(resource.geometry);
    const material = resource.material;
    const addMaterial = (entry: import("three").Material) => {
      materials.add(entry);
      const texture = (entry as import("three").SpriteMaterial).map;
      if (texture?.isTexture) textures.add(texture);
    };
    if (Array.isArray(material)) material.forEach(addMaterial);
    else if (material) addMaterial(material);
  });
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => material.dispose());
  textures.forEach((texture) => texture.dispose());
}

export default function Berth3DViewer({ scenario }: Berth3DViewerProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const resetCameraRef = useRef<() => void>(() => undefined);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const total = totalQuayLength(scenario.segments);
  const assignedLineCount = scenario.vessels.reduce(
    (count, vessel) => count + vessel.mooringLines.filter((line) => Boolean(line.bollardId)).length,
    0,
  );
  const assignedLines = scenario.vessels.flatMap((vessel) =>
    vessel.mooringLines.filter((line) => Boolean(line.bollardId)).map((line) => ({ vessel, line })),
  );
  const estimatedBollards = scenario.bollards.filter((bollard) => bollard.position === null).length;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let threeModule: ThreeModule | null = null;
    let renderer: import("three").WebGLRenderer | null = null;
    let scene: import("three").Scene | null = null;
    let controls: OrbitControls | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let contextLostHandler: ((event: Event) => void) | null = null;

    setStatus("loading");
    setError("");

    void Promise.all([import("three"), import("three/addons/controls/OrbitControls.js")])
      .then(([THREE, orbitModule]) => {
        if (cancelled || !host) return;
        threeModule = THREE;
        try {
          scene = new THREE.Scene();
          scene.background = new THREE.Color("#e6f0f3");
          scene.add(new THREE.HemisphereLight("#ffffff", "#647680", 2.0));
          const keyLight = new THREE.DirectionalLight("#ffffff", 2.2);
          keyLight.position.set(-80, 150, 100);
          scene.add(keyLight);

          const width = Math.max(1, host.clientWidth);
          const height = Math.max(1, host.clientHeight);
          renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "low-power", alpha: false });
          renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
          renderer.setSize(width, height, false);
          renderer.outputColorSpace = THREE.SRGBColorSpace;
          renderer.domElement.setAttribute("aria-label", "Modelo 3D esquemático da atracação");
          host.appendChild(renderer.domElement);

          const approxTotal = Math.max(1, totalQuayLength(scenario.segments));
          const camera = new THREE.PerspectiveCamera(40, width / height, 0.5, approxTotal * 7 + 400);
          const render = () => {
            if (!cancelled && renderer && scene && camera) renderer.render(scene, camera);
          };

          const model = buildScene(THREE, scene, scenario, render);
          camera.far = model.total * 7 + 400;
          camera.updateProjectionMatrix();
          const verticalFov = THREE.MathUtils.degToRad(camera.fov);
          const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * camera.aspect);
          const distanceToFitQuay = model.total / (2 * Math.tan(horizontalFov / 2));
          const distance = Math.max(model.total * 0.35, distanceToFitQuay * 0.70);
          camera.position.set(0, distance * 0.28, distance * 0.88);
          camera.lookAt(0, 16, 12);

          controls = new orbitModule.OrbitControls(camera, renderer.domElement);
          controls.target.set(0, 16, 12);
          controls.enableDamping = false;
          controls.enablePan = true;
          controls.enableZoom = true;
          controls.screenSpacePanning = true;
          controls.minDistance = 30;
          controls.maxDistance = model.total * 6 + 300;
          controls.update();
          const defaultCameraPosition = camera.position.clone();
          const defaultCameraTarget = controls.target.clone();
          resetCameraRef.current = () => {
            camera.position.copy(defaultCameraPosition);
            controls?.target.copy(defaultCameraTarget);
            controls?.update();
            render();
          };
          controls.addEventListener("change", render);
          resizeObserver = new ResizeObserver(() => {
            if (!renderer || !host) return;
            const nextWidth = Math.max(1, host.clientWidth);
            const nextHeight = Math.max(1, host.clientHeight);
            camera.aspect = nextWidth / nextHeight;
            camera.updateProjectionMatrix();
            renderer.setSize(nextWidth, nextHeight, false);
            render();
          });
          resizeObserver.observe(host);
          contextLostHandler = (event: Event) => {
            event.preventDefault();
            if (!cancelled) {
              setError("A aceleração 3D do navegador foi interrompida. Feche esta janela e continue usando a vista 2D.");
              setStatus("error");
            }
          };
          renderer.domElement.addEventListener("webglcontextlost", contextLostHandler, { once: true });
          render();
          if (!cancelled) setStatus("ready");
        } catch (cause) {
          if (cancelled) return;
          if (scene) {
            disposeScene(scene);
            scene = null;
          }
          controls?.dispose();
          controls = null;
          renderer?.dispose();
          renderer?.domElement.remove();
          renderer = null;
          setError(
            cause instanceof Error && /webgl|context|renderer/i.test(cause.message)
              ? "Este navegador ou dispositivo não conseguiu iniciar WebGL 2. A visualização 2D continua disponível."
              : "Não foi possível montar a cena 3D neste dispositivo. A visualização 2D continua disponível."
          );
          setStatus("error");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError("Não foi possível carregar o módulo 3D. A visualização 2D continua disponível.");
          setStatus("error");
        }
      });

    return () => {
      cancelled = true;
      resetCameraRef.current = () => undefined;
      resizeObserver?.disconnect();
      controls?.dispose();
      if (renderer && contextLostHandler) renderer.domElement.removeEventListener("webglcontextlost", contextLostHandler);
      if (scene && threeModule) disposeScene(scene);
      renderer?.dispose();
      renderer?.domElement.remove();
    };
  }, [scenario]);

  return (
    <div className="berth-3d-viewer">
      <div className="berth-3d-summary" aria-label="Resumo do cenário 3D">
        <span><strong>{scenario.vessels.length}</strong> navio(s)</span>
        <span><strong>{scenario.bollards.length}</strong> cabeços</span>
        <span><strong>{assignedLineCount}</strong> cabo(s) conectado(s)</span>
        <button type="button" className="berth-3d-reset-view" onClick={() => resetCameraRef.current()} aria-label="Restaurar o enquadramento inicial da câmera">
          Restaurar enquadramento
        </button>
        <span className="berth-3d-hint">Arraste para girar · roda do mouse para zoom · botão direito para mover</span>
      </div>
      <div className="berth-3d-vessel-key" aria-label="Navios e direção da proa">
        {scenario.vessels.map((vessel) => (
          <span key={vessel.id}>
            <i style={{ background: VESSEL_COLORS[vessel.color]?.fill ?? "#3f779b" }} />
            {vessel.name || "Navio sem nome"} · proa {vessel.berthingSide === "bombordo" ? "←" : "→"}
          </span>
        ))}
        <span><i className="berth-3d-rope-key" /> Cabos amarelos</span>
        <span><i className="berth-3d-bollard-key" /> Cabeços numerados</span>
        <span><i style={{ display: "inline-block", width: "9px", height: "9px", background: "#b91c1c", borderRadius: "2px" }} /> Manifolds (297–296 / 294 / Terra)</span>
        <span><i style={{ display: "inline-block", width: "9px", height: "9px", background: "#991b1b", borderRadius: "2px" }} /> Cerca / Divisa (278–277)</span>
      </div>
      {assignedLines.length > 0 && (
        <details className="berth-3d-connections">
          <summary>Ver cabeços usados nas amarrações ({assignedLines.length})</summary>
          <div className="berth-3d-connections-list">
            {assignedLines.map(({ vessel, line }) => (
              <span key={`${vessel.id}-${line.id}`}>
                {vessel.name || "Navio"} · {MOORING_LINE_LABELS[line.type]} → cabeço {line.bollardId}
              </span>
            ))}
          </div>
        </details>
      )}
      <div className="berth-3d-canvas-wrap" ref={hostRef}>
        {status === "loading" && <div className="berth-3d-state">Carregando a vista 3D…</div>}
        {status === "error" && <div className="berth-3d-state berth-3d-error" role="alert">{error}</div>}
        {status === "ready" && scenario.vessels.length === 0 && <div className="berth-3d-empty">Adicione um navio para compor este cenário.</div>}
      </div>
      <p className="berth-3d-caveat">
        Modelo visual esquemático — altura e perfil dos navios são ilustrativos, pois não há cadastro de altura total. Não destinado à validação de segurança ou amarração. {estimatedBollards > 0
          ? `${estimatedBollards} posição(ões) de cabeço sem levantamento são ilustrativas.`
          : `Cais: ${total.toLocaleString("pt-BR")} m.`}
      </p>
    </div>
  );
}
