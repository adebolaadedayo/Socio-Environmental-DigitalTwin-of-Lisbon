import { TWIN_CONFIG } from "./config.js";

Cesium.Ion.defaultAccessToken = TWIN_CONFIG.ionToken;

const viewerOptions = {
  baseLayerPicker: false,
  geocoder: false,
  timeline: false,
  animation: false
};

if (TWIN_CONFIG.assets.dtmTerrainId) {
  viewerOptions.terrainProvider = await Cesium.CesiumTerrainProvider.fromAssetId(
    TWIN_CONFIG.assets.dtmTerrainId
  );
}

const viewer = new Cesium.Viewer("cesiumContainer", viewerOptions);

function flyToCamera({ lon, lat, height, heading = 0, pitch = -40, roll = 0 }) {
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(lon, lat, height),
    orientation: {
      heading: Cesium.Math.toRadians(heading),
      pitch: Cesium.Math.toRadians(pitch),
      roll: Cesium.Math.toRadians(roll)
    }
  });
}

function dedupePositions(positions) {
  if (!Array.isArray(positions) || positions.length === 0) return [];
  const cleaned = [positions[0]];
  for (let i = 1; i < positions.length; i++) {
    const prev = cleaned[cleaned.length - 1];
    const curr = positions[i];
    if (!Cesium.Cartesian3.equalsEpsilon(prev, curr, Cesium.Math.EPSILON9)) {
      cleaned.push(curr);
    }
  }
  if (
    cleaned.length > 1 &&
    Cesium.Cartesian3.equalsEpsilon(cleaned[0], cleaned[cleaned.length - 1], Cesium.Math.EPSILON9)
  ) {
    cleaned.pop();
  }
  return cleaned;
}

function cleanPolygonHierarchy(hierarchy) {
  if (!hierarchy) return null;
  const positions = dedupePositions(hierarchy.positions);
  if (positions.length < 3) return null;

  const holes = Array.isArray(hierarchy.holes)
    ? hierarchy.holes.map(cleanPolygonHierarchy).filter(Boolean)
    : [];

  return new Cesium.PolygonHierarchy(positions, holes);
}

async function loadExtrudedBuildingsGeoJson(url = "./data/buildings_test.geojson") {
  const dataSource = await Cesium.GeoJsonDataSource.load(url, {
    clampToGround: false
  });

  const validEntities = [];

  for (const entity of dataSource.entities.values) {
    if (!entity.polygon) continue;

    try {
      const currentHierarchy = entity.polygon.hierarchy?.getValue(Cesium.JulianDate.now());
      const cleanedHierarchy = cleanPolygonHierarchy(currentHierarchy);
      if (!cleanedHierarchy) continue;

      // Replace "bldg_height" if your GeoJSON property uses a different field name
      const rawHeight = entity.properties?.bldg_height?.getValue();
      const heightMeters = Number(rawHeight);
      const validHeight = Number.isFinite(heightMeters) && heightMeters > 0 ? heightMeters : 5;

      entity.polygon.hierarchy = cleanedHierarchy;
      entity.polygon.height = 0;
      entity.polygon.extrudedHeight = validHeight;
      entity.polygon.outline = false;
      entity.polygon.material = Cesium.Color.LIGHTSLATEGRAY;
      validEntities.push(entity);
    } catch (err) {
      console.warn("Skipping malformed building geometry:", entity.id, err);
    }
  }

  const validSet = new Set(validEntities);
  for (const entity of [...dataSource.entities.values]) {
    if (!validSet.has(entity)) {
      dataSource.entities.remove(entity);
    }
  }

  await viewer.dataSources.add(dataSource);
  return dataSource;
}

flyToCamera(TWIN_CONFIG.initialCamera);

// Load 3D Tiles if configured; otherwise fall back to local GeoJSON extrusion
let buildingsTileset = null;
let buildingsDataSource = null;

if (TWIN_CONFIG.assets.buildings3DTilesId) {
  buildingsTileset = await Cesium.Cesium3DTileset.fromIonAssetId(
    TWIN_CONFIG.assets.buildings3DTilesId
  );
  viewer.scene.primitives.add(buildingsTileset);
} else {
  buildingsDataSource = await loadExtrudedBuildingsGeoJson("./data/buildings.geojson");
}

// Populate controls from config
const scenarioSelect = document.getElementById("scenarioSelect");
TWIN_CONFIG.scenarios.forEach((s) => {
  const opt = document.createElement("option");
  opt.value = s.id;
  opt.textContent = s.label;
  scenarioSelect.appendChild(opt);
});

const poiSelect = document.getElementById("poiSelect");
const defaultPoiOpt = document.createElement("option");
defaultPoiOpt.value = "";
defaultPoiOpt.textContent = "Overview";
poiSelect.appendChild(defaultPoiOpt);

TWIN_CONFIG.pois.forEach((p) => {
  const opt = document.createElement("option");
  opt.value = p.id;
  opt.textContent = p.label;
  poiSelect.appendChild(opt);
});

scenarioSelect.addEventListener("change", (e) => {
  const selectedScenario = e.target.value;
  // Placeholder hook: swap scenario layers/styles once final datasets are loaded
  console.log("Active scenario:", selectedScenario);
});

poiSelect.addEventListener("change", (e) => {
  const poi = TWIN_CONFIG.pois.find((item) => item.id === e.target.value);
  if (poi) {
    flyToCamera(poi);
  } else {
    flyToCamera(TWIN_CONFIG.initialCamera);
  }
});

// Toggle either the 3D Tileset or the GeoJSON DataSource
document.getElementById("toggleBuildings").addEventListener("change", (e) => {
  if (buildingsTileset) {
    buildingsTileset.show = e.target.checked;
  }
  if (buildingsDataSource) {
    buildingsDataSource.show = e.target.checked;
  }
});

document.getElementById("toggleLighting").addEventListener("change", (e) => {
  viewer.scene.globe.enableLighting = e.target.checked;
});

// Basic click inspection hook
const infoBox = document.getElementById("selectionInfo");
const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
handler.setInputAction((movement) => {
  const picked = viewer.scene.pick(movement.position);
  if (!Cesium.defined(picked)) {
    infoBox.textContent = "No feature selected.";
    return;
  }
  const props = picked.getPropertyIds ? picked.getPropertyIds() : [];
  if (props.length > 0) {
    const lines = props.slice(0, 6).map((k) => `${k}: ${picked.getProperty(k)}`);
    infoBox.innerHTML = lines.join("<br>");
  } else {
    infoBox.textContent = "Selected scene object (no attributes attached).";
  }
}, Cesium.ScreenSpaceEventType.LEFT_CLICK);