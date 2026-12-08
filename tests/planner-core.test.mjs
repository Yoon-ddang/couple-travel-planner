import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML_PATH = path.resolve(__dirname, "..", "index.html");

function loadPlannerCore() {
  const html = fs.readFileSync(HTML_PATH, "utf8");
  const match = html.match(/<script\s+id="planner-core">([\s\S]*?)<\/script>/);
  assert.ok(match, "index.html must expose <script id=\"planner-core\"> public seam");
  const scope = {};
  const runner = new Function("globalThis", match[1]);
  runner(scope);
  assert.ok(scope.PlannerCore, "PlannerCore must be attached to globalThis");
  return scope.PlannerCore;
}

// ===== Slice 1 (Req 1): Schedule-ordered Naver Map route generation =====
test("Req 1: builds day-ordered Naver Map route, collapses consecutive identical places, and builds one unified multi-waypoint route URL per day", () => {
  const core = loadPlannerCore();
  const trip = {
    days: [
      { id: "d1", label: "12/30 (수요일)" },
      { id: "d2", label: "12/31 (목요일)" }
    ],
    times: ["08:00", "12:00", "13:00", "14:00", "15:00", "19:00"],
    cells: {
      "08:00__d1": { text: "소래포구 출발", place: "소래포구" },
      "12:00__d1": { text: "점심식사", place: "" },
      "13:00__d1": { text: "뮤지엄산 관람", place: "뮤지엄산" },
      "14:00__d1": { text: "뮤지엄산 관람", place: "뮤지엄산" },
      "15:00__d1": { text: "뮤지엄산 관람", place: "뮤지엄산" },
      "19:00__d1": { text: "강릉 도착", place: "강릉역" },
      "12:00__d2": { text: "카페 방문", place: "안목해변" }
    },
    places: [
      { id: "p1", name: "소래포구", category: "기타", memo: "출발지", lat: 37.4009748, lng: 126.7335469 },
      { id: "p2", name: "뮤지엄산", category: "관광", memo: "관람", lat: 37.4155602, lng: 127.8235701 },
      { id: "p3", name: "강릉역", category: "기타", memo: "", lat: 37.7645688, lng: 128.8995705 },
      { id: "p4", name: "안목해변", category: "카페", memo: "커피" }
    ]
  };

  const routes = core.buildTripRoutes(trip);

  assert.equal(routes.length, 2);
  assert.equal(routes[0].dayLabel, "12/30 (수요일)");
  assert.equal(routes[0].stops.length, 3);

  assert.deepEqual(
    routes[0].stops.map((s) => ({
      order: s.order,
      timeRange: s.timeRange,
      place: s.place,
      category: s.category
    })),
    [
      { order: 1, timeRange: "08:00", place: "소래포구", category: "기타" },
      { order: 2, timeRange: "13:00~15:00", place: "뮤지엄산", category: "관광" },
      { order: 3, timeRange: "19:00", place: "강릉역", category: "기타" }
    ]
  );

  // Per-leg direction links must be removed (Req 5)
  assert.equal(routes[0].stops[0].nextDirectionUrl, undefined);

  // One unified multi-waypoint Naver Map URL per day: /<START>/<GOAL>/<WAYPOINT>/car
  assert.equal(
    routes[0].routeNaverUrl,
    "https://map.naver.com/p/directions/3z7pdb,2AF6nO,%EC%86%8C%EB%9E%98%ED%8F%AC%EA%B5%AC,,/3AAi1P,2AUmg0,%EA%B0%95%EB%A6%89%EC%97%AD,,/3zR8Rn,2AFIki,%EB%AE%A4%EC%A7%80%EC%97%84%EC%82%B0,,/car"
  );

  assert.equal(routes[1].dayLabel, "12/31 (목요일)");
  assert.equal(routes[1].stops.length, 1);
  assert.equal(routes[1].stops[0].category, "카페");
  assert.equal(routes[1].routeNaverUrl, "");
});

// ===== Slice 2 (Req 2 & 3): Selectable registered places list & category lookup =====
test("Req 2 & 3: lists selectable places from registered list with category and resolves cell place category", () => {
  const core = loadPlannerCore();
  const trip = {
    places: [
      { id: "p1", name: "소래포구", category: "기타", memo: "출발지" },
      { id: "p2", name: "뮤지엄산", category: "관광", memo: "오후 관람" },
      { id: "p3", name: "강릉 초당순두부", category: "맛집", memo: "점심 후보" }
    ]
  };

  const all = core.getSelectablePlaces(trip, "");
  assert.equal(all.length, 3);
  assert.deepEqual(
    all.map((p) => ({ name: p.name, category: p.category })),
    [
      { name: "소래포구", category: "기타" },
      { name: "뮤지엄산", category: "관광" },
      { name: "강릉 초당순두부", category: "맛집" }
    ]
  );

  const filtered = core.getSelectablePlaces(trip, "순두부");
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].name, "강릉 초당순두부");
  assert.equal(filtered[0].category, "맛집");

  assert.equal(core.getPlaceCategoryForCell(trip, "뮤지엄산"), "관광");
  assert.equal(core.getPlaceCategoryForCell(trip, "  강릉 초당순두부 "), "맛집");
  assert.equal(core.getPlaceCategoryForCell(trip, "새로운 장소"), "기타");
  assert.equal(core.getPlaceCategoryForCell(trip, ""), "");
});

// ===== Slice 3 (Req 4): Auto-add unregistered schedule place under "기타" category =====
test("Req 4: saving an unregistered place in timetable auto-adds it to places with '기타' category without duplicating existing ones", () => {
  const core = loadPlannerCore();
  const trip = {
    cells: {},
    places: [
      { id: "p1", name: "뮤지엄산", category: "관광", memo: "기존 등록" }
    ]
  };

  core.saveScheduleCell(trip, "12:00__d1", { text: "바다 산책", place: "경포해변" });
  assert.deepEqual(trip.cells["12:00__d1"], { text: "바다 산책", place: "경포해변" });
  assert.equal(trip.places.length, 2);
  assert.equal(trip.places[1].name, "경포해변");
  assert.equal(trip.places[1].category, "기타");
  assert.equal(trip.places[1].memo, "");

  // Re-entering existing registered place must NOT duplicate or overwrite its category or memo
  core.saveScheduleCell(trip, "13:00__d1", { text: "관람", place: "  뮤지엄산 " });
  assert.equal(trip.places.length, 2);
  assert.equal(trip.places[0].category, "관광");
  assert.equal(trip.places[0].memo, "기존 등록");

  // Clearing cell removes it cleanly
  core.saveScheduleCell(trip, "12:00__d1", { text: "", place: "" });
  assert.equal(trip.cells["12:00__d1"], undefined);
});

// ===== Slice 4 (Req 5): Update individual place category & reflect in timetable/route =====
test("Req 5: updates individual registered place category and reflects immediately in cell category lookup and routes", () => {
  const core = loadPlannerCore();
  const trip = {
    days: [{ id: "d1", label: "12/30 (수요일)" }],
    times: ["12:00"],
    cells: {
      "12:00__d1": { text: "점심", place: "동화가든" }
    },
    places: [
      { id: "p1", name: "동화가든", category: "기타", memo: "점심" },
      { id: "p2", name: "뮤지엄산", category: "관광", memo: "" }
    ]
  };

  const changed = core.updatePlaceCategory(trip, "p1", "맛집");
  assert.equal(changed, true);
  assert.equal(trip.places[0].category, "맛집");
  assert.equal(trip.places[1].category, "관광");
  assert.equal(core.getPlaceCategoryForCell(trip, "동화가든"), "맛집");
  assert.equal(core.buildTripRoutes(trip)[0].stops[0].category, "맛집");

  assert.equal(core.updatePlaceCategory(trip, "missing", "카페"), false);
  assert.equal(core.updatePlaceCategory(trip, "p1", "없는카테고리"), false);
});

// ===== Slice 5 (Req 6): Horizontal drag-to-scroll computation =====
test("Req 6: distinguishes click from horizontal drag using threshold and computes clamped scrollLeft", () => {
  const core = loadPlannerCore();

  // Small jitter under threshold stays a click (not dragging)
  assert.deepEqual(core.computeDragScroll(300, 297, 100, 6), {
    isDragging: false,
    nextScrollLeft: 100
  });

  // Dragging pointer left (currentX < startX) scrolls timetable to the right
  assert.deepEqual(core.computeDragScroll(300, 220, 100, 6), {
    isDragging: true,
    nextScrollLeft: 180
  });

  // Dragging pointer right past start clamps scrollLeft at 0
  assert.deepEqual(core.computeDragScroll(100, 260, 50, 6), {
    isDragging: true,
    nextScrollLeft: 0
  });
});

// ===== Review Regression: URL stop with memo resolves displayName for unified route URL =====
test("Req 1 regression: uses registered memo displayName for unified multi-waypoint URL when stop is a naver.me link", () => {
  const core = loadPlannerCore();
  const trip = {
    days: [{ id: "d1", label: "12/30 (수요일)" }],
    times: ["10:00", "12:00"],
    cells: {
      "10:00__d1": { text: "이동", place: "https://naver.me/example1" },
      "12:00__d1": { text: "관람", place: "뮤지엄산" }
    },
    places: [
      { id: "p1", name: "https://naver.me/example1", category: "맛집", memo: "동화가든", lat: 37.4009748, lng: 126.7335469 },
      { id: "p2", name: "뮤지엄산", category: "관광", memo: "", lat: 37.4155602, lng: 127.8235701 }
    ]
  };

  const routes = core.buildTripRoutes(trip);
  assert.equal(routes[0].stops[0].displayName, "동화가든");
  assert.equal(routes[0].stops[0].mapUrl, "https://naver.me/example1");
  assert.equal(
    routes[0].routeNaverUrl,
    "https://map.naver.com/p/directions/3z7pdb,2AF6nO,%EB%8F%99%ED%99%94%EA%B0%80%EB%93%A0,,/3zR8Rn,2AFIki,%EB%AE%A4%EC%A7%80%EC%97%84%EC%82%B0,,/-/car"
  );
});

// ===== Slice C (New Reqs 2, 4, 5): Base62 Naver coord encoding & multi-waypoint ':' separator =====
test("New Reqs 2, 4, 5: encodes WGS84 coords to Naver Base62 and joins multiple waypoints with ':'", () => {
  const core = loadPlannerCore();

  assert.equal(core.encodeNaverCoord(126.7335469), "3z7pdb");
  assert.equal(core.encodeNaverCoord(37.4009748), "2AF6nO");

  const multiUrl = core.buildMultiWaypointNaverUrl([
    { displayName: "소래포구", lat: 37.4009748, lng: 126.7335469 },
    { displayName: "뮤지엄산", lat: 37.4155602, lng: 127.8235701 },
    { displayName: "원주", lat: 37.3422186, lng: 127.9201621 },
    { displayName: "강릉역", lat: 37.7645688, lng: 128.8995705 }
  ]);
  assert.equal(
    multiUrl,
    "https://map.naver.com/p/directions/3z7pdb,2AF6nO,%EC%86%8C%EB%9E%98%ED%8F%AC%EA%B5%AC,,/3AAi1P,2AUmg0,%EA%B0%95%EB%A6%89%EC%97%AD,,/3zR8Rn,2AFIki,%EB%AE%A4%EC%A7%80%EC%97%84%EC%82%B0,,:3zVc8J,2ACDx0,%EC%9B%90%EC%A3%BC,,/car"
  );

  // Fewer than 2 resolved stops returns empty string
  assert.equal(core.buildMultiWaypointNaverUrl([{ displayName: "소래포구", lat: 37.4, lng: 126.7 }]), "");
});

// ===== Slice B (New Req 3): Pick first candidate when multiple places match and persist coordinates =====
test("New Req 3: picks the first valid search result and persists resolved coordinates on the registered place", () => {
  const core = loadPlannerCore();

  const osmCandidates = [
    { lat: "37.4155602", lon: "127.8235701", display_name: "뮤지엄산, 원주시, 강원특별자치도" },
    { lat: "37.5000000", lon: "127.9000000", display_name: "뮤지엄산 주차장" }
  ];
  const firstOsm = core.pickFirstResolvedPlace(osmCandidates);
  assert.deepEqual(firstOsm, {
    lat: 37.4155602,
    lng: 127.8235701,
    resolvedName: "뮤지엄산"
  });

  assert.equal(core.pickFirstResolvedPlace([]), null);

  const trip = {
    places: [{ id: "p1", name: "뮤지엄산", category: "관광", memo: "" }]
  };
  const applied = core.applyResolvedPlaceToTrip(trip, "뮤지엄산", firstOsm);
  assert.equal(applied, true);
  assert.equal(trip.places[0].lat, 37.4155602);
  assert.equal(trip.places[0].lng, 127.8235701);
  assert.equal(trip.places[0].resolvedName, "뮤지엄산");
});

// ===== Review Regression: null coordinates must never coerce to (0, 0) in route URLs =====
test("Review regression: ignores unresolved stops with null coords instead of coercing Number(null) to (0, 0)", () => {
  const core = loadPlannerCore();
  const trip = {
    days: [{ id: "d1", label: "12/30 (수요일)" }],
    times: ["09:00", "12:00"],
    cells: {
      "09:00__d1": { text: "출발", place: "미확정 장소 A" },
      "12:00__d1": { text: "도착", place: "미확정 장소 B" }
    },
    places: [
      { id: "p1", name: "미확정 장소 A", category: "기타", memo: "" },
      { id: "p2", name: "미확정 장소 B", category: "기타", memo: "" }
    ]
  };

  const routes = core.buildTripRoutes(trip);
  assert.equal(routes[0].stops[0].lat, null);
  assert.equal(routes[0].stops[0].lng, null);
  assert.equal(routes[0].routeNaverUrl, "");
  assert.equal(
    core.buildMultiWaypointNaverUrl([
      { displayName: "A", lat: null, lng: null },
      { displayName: "B", lat: null, lng: null }
    ]),
    ""
  );
});
