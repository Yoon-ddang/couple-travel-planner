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

// ===== Round 3 Slice 1 (Req 1): Parse Naver Map URL / coordinate text without embedded map =====
test("Round 3 Req 1: parses Base62 coords from Naver directions URL and plain lat,lng input", () => {
  const core = loadPlannerCore();

  const fromNaver = core.parseNaverLocationInput(
    "https://map.naver.com/p/directions/3z7pdb,2AF6nO,%EC%86%8C%EB%9E%98%ED%8F%AC%EA%B5%AC,,/-/-/car"
  );
  assert.ok(fromNaver);
  assert.ok(Math.abs(fromNaver.lat - 37.4009748) < 1e-6);
  assert.ok(Math.abs(fromNaver.lng - 126.7335469) < 1e-6);

  const fromGoalOnlyNaver = core.parseNaverLocationInput(
    "https://map.naver.com/p/directions/-/3zR8Rn,2AFIki,%EB%AE%A4%EC%A7%80%EC%97%84%EC%82%B0,,/-/car"
  );
  assert.ok(fromGoalOnlyNaver);
  assert.ok(Math.abs(fromGoalOnlyNaver.lat - 37.4155602) < 1e-6);
  assert.ok(Math.abs(fromGoalOnlyNaver.lng - 127.8235701) < 1e-6);

  const fromLatLng = core.parseNaverLocationInput("37.4155602, 127.8235701");
  assert.deepEqual(fromLatLng, { lat: 37.4155602, lng: 127.8235701, resolvedName: "" });

  // Plain place/address string returns null so caller searches 1st match
  assert.equal(core.parseNaverLocationInput("강원 원주시 지정면 오크밸리2길"), null);
});

// ===== Round 3 Slice 2 (Req 4): Edit registered place & sync renamed place in timetable =====
test("Round 3 Req 4: updates place name, category, and manual memo while syncing timetable cells and clearing stale coords on rename", () => {
  const core = loadPlannerCore();
  const trip = {
    cells: {
      "13:00__d1": { text: "관람", place: "뮤지엄산" },
      "16:00__d1": { text: "체크인", place: "숲의 시간" }
    },
    places: [
      { id: "p1", name: "뮤지엄산", category: "관광", memo: "", lat: 37.415, lng: 127.823, resolvedName: "뮤지엄산" },
      { id: "p2", name: "숲의 시간", category: "숙소", memo: "" }
    ]
  };

  // Rename + change category + add manual memo
  const ok = core.updatePlace(trip, "p1", {
    name: "원주 뮤지엄산",
    category: "카페",
    memo: "티켓 사전 예매"
  });
  assert.equal(ok, true);
  assert.equal(trip.places[0].name, "원주 뮤지엄산");
  assert.equal(trip.places[0].category, "카페");
  assert.equal(trip.places[0].memo, "티켓 사전 예매");
  assert.equal(trip.places[0].isManualMemo, true);
  assert.equal(trip.places[0].lat, undefined);
  assert.equal(trip.places[0].lng, undefined);
  assert.equal(trip.cells["13:00__d1"].place, "원주 뮤지엄산");
  assert.equal(trip.cells["16:00__d1"].place, "숲의 시간");

  // Reject empty name, duplicate registered name, or invalid category
  assert.equal(core.updatePlace(trip, "p1", { name: "   ", category: "관광", memo: "" }), false);
  assert.equal(core.updatePlace(trip, "p1", { name: "숲의 시간", category: "관광", memo: "" }), false);
  assert.equal(core.updatePlace(trip, "p1", { name: "테스트", category: "잘못됨", memo: "" }), false);
});

// ===== Round 3 Slice 3 (Reqs 5 & 6): Show ONLY manual simple memos in Places panel =====
test("Round 3 Reqs 5 & 6: hides legacy timetable-copied memos and placeholder text, showing only manual simple memos", () => {
  const core = loadPlannerCore();
  const trip = {
    cells: {
      "08:00__d1": { text: "기상 및 출발", place: "서초 디벨리움 오피스텔" },
      "13:00__d1": { text: "뮤지엄산 관람", place: "뮤지엄산" },
      "16:00__d1": { text: "체크인 및 휴식", place: "숲의 시간" }
    },
    places: [
      // Legacy place whose memo was auto-copied from timetable cell text
      { id: "p1", name: "서초 디벨리움 오피스텔", category: "기타", memo: "기상 및 출발" },
      // Legacy place whose memo was default auto-placeholder
      { id: "p2", name: "숲의 시간", category: "숙소", memo: "시간표에서 추가됨" },
      // Manual memo entered in Places panel (legacy without flag, distinct from timetable text)
      { id: "p3", name: "뮤지엄산", category: "관광", memo: "사전 예매 필수" },
      // Explicit manual memo entered/edited in Places panel (shown even if text happens to match)
      { id: "p4", name: "강릉 카페", category: "카페", memo: "오션뷰 창가 자리", isManualMemo: true },
      // Legacy place whose memo was auto-copied from a different timetable cell text (after place was moved)
      { id: "p5", name: "에코메트로3차더타워", category: "기타", memo: "기상 및 출발" },
      // Explicit non-manual memo flag always stays hidden
      { id: "p6", name: "소래포구", category: "기타", memo: "지워진 일정", isManualMemo: false }
    ]
  };

  assert.equal(core.getVisiblePlaceMemo(trip, trip.places[0]), "");
  assert.equal(core.getVisiblePlaceMemo(trip, trip.places[1]), "");
  assert.equal(core.getVisiblePlaceMemo(trip, trip.places[2]), "사전 예매 필수");
  assert.equal(core.getVisiblePlaceMemo(trip, trip.places[3]), "오션뷰 창가 자리");
  assert.equal(core.getVisiblePlaceMemo(trip, trip.places[4]), "");
  assert.equal(core.getVisiblePlaceMemo(trip, trip.places[5]), "");
});

// ===== Round 4 Slice 1 (Req 3): Add '마트' category =====
test("Round 4 Req 3: includes '마트' in CATEGORIES and allows setting a place category to '마트'", () => {
  const core = loadPlannerCore();
  assert.deepEqual(core.CATEGORIES, ["관광", "맛집", "카페", "숙소", "마트", "기타"]);

  const trip = {
    cells: {},
    places: [{ id: "p1", name: "문막농협 하나로마트 본점", category: "기타", memo: "" }]
  };
  assert.equal(core.updatePlaceCategory(trip, "p1", "마트"), true);
  assert.equal(trip.places[0].category, "마트");
  assert.equal(core.getPlaceCategoryForCell(trip, "문막농협 하나로마트 본점"), "마트");
});

// ===== Round 4 Slice 2 (Req 2): Group registered places by category =====
test("Round 4 Req 2: groups places in canonical category order, omits empty categories, and buckets unknown categories into '기타'", () => {
  const core = loadPlannerCore();
  const places = [
    { id: "p1", name: "문막농협 하나로마트 본점", category: "마트" },
    { id: "p2", name: "섬강막국수", category: "맛집" },
    { id: "p3", name: "뮤지엄산", category: "관광" },
    { id: "p4", name: "알수없는장소", category: "" },
    { id: "p5", name: "초당순두부", category: "맛집" }
  ];

  const groups = core.groupPlacesByCategory(places);
  assert.deepEqual(
    groups.map((g) => ({ category: g.category, names: g.places.map((p) => p.name) })),
    [
      { category: "관광", names: ["뮤지엄산"] },
      { category: "맛집", names: ["섬강막국수", "초당순두부"] },
      { category: "마트", names: ["문막농협 하나로마트 본점"] },
      { category: "기타", names: ["알수없는장소"] }
    ]
  );

  assert.deepEqual(core.groupPlacesByCategory([]), []);
});

// ===== Round 4 Slice 3 (Req 1): Route leg duration formatting & adjacent leg pair extraction =====
test("Round 4 Req 1: formats Korean travel durations cleanly and extracts only resolved adjacent leg pairs", () => {
  const core = loadPlannerCore();

  assert.equal(core.formatDurationKo(0), "");
  assert.equal(core.formatDurationKo(null), "");
  assert.equal(core.formatDurationKo(35), "약 1분");
  assert.equal(core.formatDurationKo(2700), "약 45분");
  assert.equal(core.formatDurationKo(7200), "약 2시간");
  assert.equal(core.formatDurationKo(5700), "약 1시간 35분");

  const stops = [
    { order: 1, place: "A", lat: null, lng: null },
    { order: 2, place: "B", lat: 37.4009, lng: 126.7335 },
    { order: 3, place: "C", lat: 37.4155, lng: 127.8235 },
    { order: 4, place: "D", lat: 37.3891, lng: 127.8401 }
  ];
  const legs = core.getRouteLegPairs(stops);
  assert.equal(legs.length, 2);
  assert.equal(legs[0].index, 1);
  assert.equal(legs[0].key, "126.7335,37.4009;127.8235,37.4155");
  assert.equal(legs[1].index, 2);
  assert.equal(legs[1].key, "127.8235,37.4155;127.8401,37.3891");

  // Fallback haversine drive duration for ~96km straight (~125km road / 55km/h ≈ 2h 16m)
  const fallbackSec = core.estimateFallbackDriveSeconds(legs[0].from, legs[0].to);
  assert.ok(fallbackSec >= 7000 && fallbackSec <= 9500);
  assert.equal(core.estimateFallbackDriveSeconds(legs[0].from, legs[0].from), 60);
});

// ===== Round 5 Slice 1 & Round 6 Reqs 2-3: Format searched place descriptions concisely without '대표메뉴' =====
test("Round 5/6: strips citations, '대표메뉴:' prefix, and trims searched description to concise default length (34)", () => {
  const core = loadPlannerCore();

  assert.equal(core.formatPlaceDescription(""), "");
  assert.equal(
    core.formatPlaceDescription("대표메뉴: 메밀막국수 · 수육"),
    "메밀막국수 · 수육"
  );
  assert.equal(
    core.formatPlaceDescription("대표 메뉴 : 갈추어탕 · 통추어탕"),
    "갈추어탕 · 통추어탕"
  );
  assert.equal(
    core.formatPlaceDescription("대표메뉴는 숙주탕수육 · 짬뽕"),
    "숙주탕수육 · 짬뽕"
  );
  assert.equal(
    core.formatPlaceDescription("원주 맛집 · 대표메뉴: 막국수"),
    "원주 맛집 · 막국수"
  );
  assert.equal(
    core.formatPlaceDescription("뮤지엄산(영어: Museum SAN)은 원주시에 있는 전원형 미술관이다.[1]\n안도 타다오가 설계했다."),
    "뮤지엄산은 원주시에 있는 전원형 미술관이다."
  );
  assert.equal(
    core.formatPlaceDescription("매우 긴 설명 문장이 들어오면 지정된 최대 길이에 맞춰서 깔끔하게 말줄임표로 잘라야 합니다."),
    "매우 긴 설명 문장이 들어오면 지정된 최대 길이에 맞춰서…"
  );
});

// ===== Round 5 Slice 2 & Round 6 Req 3: Infer concise description without '대표메뉴' prefix =====
test("Round 5/6: infers pure menu name for restaurants and concise venue type for others", () => {
  const core = loadPlannerCore();

  assert.equal(core.inferPlaceDescription("여지원 (숙주탕수육)", "맛집"), "숙주탕수육");
  assert.equal(core.inferPlaceDescription("섬강막국수", "맛집"), "막국수");
  assert.equal(core.inferPlaceDescription("다온추어탕", "맛집"), "추어탕");
  assert.equal(core.inferPlaceDescription("소금산그랜드밸리 (출렁다리)", "관광"), "출렁다리 명소");
  assert.equal(core.inferPlaceDescription("이마트 원주점", "마트"), "대형마트");
  assert.equal(core.inferPlaceDescription("본가 (원주점)", "맛집"), "");
  assert.equal(core.inferPlaceDescription("에코메트로3차더타워", "기타"), "");
});

// ===== Round 5 Slice 3: Store/update place description independently of manual memo =====
test("Round 5 Slice 3: saves and edits place description without affecting manual memo", () => {
  const core = loadPlannerCore();
  const trip = {
    cells: {},
    places: [
      { id: "p1", name: "섬강막국수", category: "맛집", memo: "점심 후보", isManualMemo: true }
    ]
  };

  assert.equal(
    core.applyPlaceDescription(trip, "p1", "대표메뉴: 메밀막국수 · 수육"),
    true
  );
  assert.equal(trip.places[0].description, "메밀막국수 · 수육");
  assert.equal(trip.places[0].memo, "점심 후보");
  assert.equal(trip.places[0].isManualMemo, true);

  assert.equal(
    core.updatePlace(trip, "p1", {
      name: "섬강막국수",
      category: "맛집",
      memo: "점심 후보",
      description: "비빔막국수 · 수육"
    }),
    true
  );
  assert.equal(trip.places[0].description, "비빔막국수 · 수육");
  assert.equal(trip.places[0].memo, "점심 후보");

  assert.equal(core.applyPlaceDescription(trip, "missing", "설명"), false);
});
