const peopleList = document.querySelector("#people-list");
const personTemplate = document.querySelector("#person-template");
const slotTemplate = document.querySelector("#slot-template");
const addPersonButton = document.querySelector("#add-person");
const copyLinkButton = document.querySelector("#copy-link");
const meetingDateInput = document.querySelector("#meeting-date");
const displayZoneSelect = document.querySelector("#display-zone");
const minimumDurationSelect = document.querySelector("#minimum-duration");
const commonSlots = document.querySelector("#common-slots");
const convertedSlots = document.querySelector("#converted-slots");
const coverageCount = document.querySelector("#coverage-count");
const syncStatus = document.querySelector("#sync-status");

const fallbackZones = [
  "UTC",
  "Europe/London",
  "Europe/Paris",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Asia/Singapore",
  "Australia/Sydney",
];

const timeZones =
  typeof Intl.supportedValuesOf === "function"
    ? Intl.supportedValuesOf("timeZone")
    : fallbackZones;

const clientId = crypto.randomUUID();
const realtimeAvailable = location.protocol === "http:" || location.protocol === "https:";
let currentVersion = 0;
let applyingRemoteState = false;
let saveTimer;
let eventSource;

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function createId(prefix) {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

function getRoomId() {
  const params = new URLSearchParams(location.search);
  const existing = params.get("room");
  if (existing) {
    return existing;
  }

  const generated = createId("room");
  params.set("room", generated);
  history.replaceState(null, "", `${location.pathname}?${params.toString()}`);
  return generated;
}

const roomId = getRoomId();

function getShareLink() {
  const url = new URL(location.href);
  url.searchParams.set("room", roomId);
  return url.toString();
}

function setSyncStatus(message, mode = "") {
  syncStatus.textContent = message;
  syncStatus.className = `sync-status ${mode}`.trim();
}

function getDefaultState() {
  return {
    settings: {
      date: todayISO(),
      displayZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      minimumDuration: "30",
    },
    people: [
      {
        id: createId("person"),
        name: "Alice",
        zone: "Europe/London",
        slots: [{ id: createId("slot"), date: todayISO(), start: "09:00", end: "12:00" }],
      },
      {
        id: createId("person"),
        name: "Bo",
        zone: "Asia/Shanghai",
        slots: [{ id: createId("slot"), date: todayISO(), start: "16:00", end: "20:00" }],
      },
    ],
  };
}

function fillTimeZones(select, preferredZone) {
  select.innerHTML = "";
  timeZones.forEach((zone) => {
    const option = document.createElement("option");
    option.value = zone;
    option.textContent = zone;
    select.append(option);
  });
  select.value = timeZones.includes(preferredZone) ? preferredZone : "UTC";
}

function getLocalTimeParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);

  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

function zonedDateTimeToUtc(dateISO, time, timeZone) {
  const [year, month, day] = dateISO.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  let guess = Date.UTC(year, month - 1, day, hour, minute);

  for (let i = 0; i < 4; i += 1) {
    const parts = getLocalTimeParts(new Date(guess), timeZone);
    const actual = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    );
    const target = Date.UTC(year, month - 1, day, hour, minute, 0);
    guess += target - actual;
  }

  return guess;
}

function formatInZone(timestamp, timeZone, includeDate = false) {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone,
    month: includeDate ? "2-digit" : undefined,
    day: includeDate ? "2-digit" : undefined,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(timestamp));
}

function addSlot(container, slotData = {}) {
  const slot = slotTemplate.content.firstElementChild.cloneNode(true);
  slot.dataset.id = slotData.id || createId("slot");
  slot.querySelector(".slot-date").value = slotData.date || meetingDateInput.value || todayISO();
  slot.querySelector(".slot-start").value = slotData.start || "09:00";
  slot.querySelector(".slot-end").value = slotData.end || "10:00";
  slot.querySelector(".remove-slot").addEventListener("click", () => {
    slot.remove();
    updateAfterLocalChange();
  });
  slot.querySelectorAll("input").forEach((input) => {
    input.addEventListener("input", updateAfterLocalChange);
  });
  container.append(slot);
}

function addPerson(person = {}) {
  const card = personTemplate.content.firstElementChild.cloneNode(true);
  const nameInput = card.querySelector(".person-name");
  const zoneSelect = card.querySelector(".person-zone");
  const slots = card.querySelector(".slots");

  card.dataset.id = person.id || createId("person");
  nameInput.value = person.name || "";
  fillTimeZones(zoneSelect, person.zone || "UTC");
  const slotData = person.slots?.length
    ? person.slots
    : [{ date: meetingDateInput.value || todayISO(), start: "09:00", end: "10:00" }];
  slotData.forEach((slot) => addSlot(slots, slot));

  card.querySelector(".add-slot").addEventListener("click", () => {
    addSlot(slots);
    updateAfterLocalChange();
  });
  card.querySelector(".remove-person").addEventListener("click", () => {
    card.remove();
    updateAfterLocalChange();
  });
  card.querySelectorAll("input, select").forEach((field) => {
    field.addEventListener("input", updateAfterLocalChange);
    field.addEventListener("change", updateAfterLocalChange);
  });

  peopleList.append(card);
}

function collectPeople() {
  return [...peopleList.querySelectorAll(".person-card")].map((card, index) => {
    const name = card.querySelector(".person-name").value.trim() || `成员 ${index + 1}`;
    const zone = card.querySelector(".person-zone").value;
    const slots = [...card.querySelectorAll(".slot-row")]
      .map((row) => ({
        id: row.dataset.id || createId("slot"),
        date: row.querySelector(".slot-date").value || meetingDateInput.value || todayISO(),
        start: row.querySelector(".slot-start").value,
        end: row.querySelector(".slot-end").value,
      }))
      .filter((slot) => slot.date && slot.start && slot.end);

    return { id: card.dataset.id || createId("person"), name, zone, slots };
  });
}

function collectState() {
  return {
    settings: {
      date: meetingDateInput.value || todayISO(),
      displayZone: displayZoneSelect.value || "UTC",
      minimumDuration: minimumDurationSelect.value,
    },
    people: collectPeople(),
  };
}

function applyState(state) {
  applyingRemoteState = true;
  meetingDateInput.value = state.settings?.date || todayISO();
  fillTimeZones(displayZoneSelect, state.settings?.displayZone || "UTC");
  minimumDurationSelect.value = state.settings?.minimumDuration || "30";
  peopleList.innerHTML = "";
  (state.people || []).forEach(addPerson);
  renderResults();
  applyingRemoteState = false;
}

function normalizeSlot(slot, timeZone) {
  const dateISO = slot.date || meetingDateInput.value || todayISO();
  const start = zonedDateTimeToUtc(dateISO, slot.start, timeZone);
  let end = zonedDateTimeToUtc(dateISO, slot.end, timeZone);

  if (end <= start) {
    end = zonedDateTimeToUtc(addDays(dateISO, 1), slot.end, timeZone);
  }

  return { start, end };
}

function addDays(dateISO, amount) {
  const date = new Date(`${dateISO}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function intersectIntervals(left, right) {
  const intersections = [];
  left.forEach((a) => {
    right.forEach((b) => {
      const start = Math.max(a.start, b.start);
      const end = Math.min(a.end, b.end);
      if (end > start) {
        intersections.push({ start, end });
      }
    });
  });
  return mergeIntervals(intersections);
}

function mergeIntervals(intervals) {
  return intervals
    .sort((a, b) => a.start - b.start)
    .reduce((merged, current) => {
      const previous = merged.at(-1);
      if (!previous || current.start > previous.end) {
        merged.push({ ...current });
      } else {
        previous.end = Math.max(previous.end, current.end);
      }
      return merged;
    }, []);
}

function getCommonAvailability(people, minimumMinutes) {
  const normalized = people.map((person) => ({
    ...person,
    intervals: mergeIntervals(
      person.slots.map((slot) => normalizeSlot(slot, person.zone)),
    ),
  }));

  if (!normalized.length || normalized.some((person) => !person.intervals.length)) {
    return { normalized, common: [] };
  }

  const common = normalized
    .slice(1)
    .reduce((overlap, person) => intersectIntervals(overlap, person.intervals), normalized[0].intervals)
    .filter((slot) => slot.end - slot.start >= minimumMinutes * 60 * 1000);

  return { normalized, common };
}

function renderResults() {
  const displayZone = displayZoneSelect.value || "UTC";
  const minimumMinutes = Number(minimumDurationSelect.value);
  const people = collectPeople();
  const { normalized, common } = getCommonAvailability(people, minimumMinutes);

  coverageCount.textContent = `${people.length} 人`;
  commonSlots.innerHTML = "";
  convertedSlots.innerHTML = "";

  if (!people.length) {
    commonSlots.append(emptyState("先添加成员和空闲时间。"));
  } else if (!common.length) {
    commonSlots.append(emptyState("当前没有满足最短时长的共同空闲时间。", true));
  } else {
    common.forEach((slot) => {
      const item = document.createElement("div");
      item.className = "result-item";
      item.innerHTML = `
        <strong>${formatInZone(slot.start, displayZone, true)} - ${formatInZone(slot.end, displayZone, true)}</strong>
        <small>${displayZone} · ${Math.round((slot.end - slot.start) / 60000)} 分钟</small>
      `;
      commonSlots.append(item);
    });
  }

  normalized.forEach((person) => {
    const item = document.createElement("div");
    item.className = "converted-person";
    const lines = person.intervals.length
      ? person.intervals
          .map(
            (slot) =>
              `${formatInZone(slot.start, displayZone, true)} - ${formatInZone(slot.end, displayZone, true)}`,
          )
          .join("<br>")
      : "未填写有效时间段";
    item.innerHTML = `<strong>${person.name}</strong><small>${person.zone} → ${displayZone}<br>${lines}</small>`;
    convertedSlots.append(item);
  });
}

function emptyState(message, warning = false) {
  const element = document.createElement("div");
  element.className = `empty-state${warning ? " warning" : ""}`;
  element.textContent = message;
  return element;
}

function updateAfterLocalChange() {
  if (applyingRemoteState) {
    return;
  }
  renderResults();
  queueSave();
}

function queueSave() {
  if (!realtimeAvailable) {
    setSyncStatus("本地模式", "offline");
    return;
  }

  clearTimeout(saveTimer);
  setSyncStatus("正在同步...", "");
  saveTimer = setTimeout(saveState, 250);
}

async function saveState() {
  try {
    const response = await fetch(`/api/state?room=${encodeURIComponent(roomId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId,
        version: currentVersion,
        state: collectState(),
      }),
    });

    if (!response.ok) {
      throw new Error(`保存失败：${response.status}`);
    }

    const payload = await response.json();
    currentVersion = payload.version;
    setSyncStatus("已同步", "online");
  } catch (error) {
    console.error(error);
    setSyncStatus("同步失败", "offline");
  }
}

async function loadInitialState() {
  if (!realtimeAvailable) {
    applyState(getDefaultState());
    setSyncStatus("本地模式", "offline");
    return;
  }

  const response = await fetch(`/api/state?room=${encodeURIComponent(roomId)}`);
  if (!response.ok) {
    throw new Error(`加载失败：${response.status}`);
  }

  const payload = await response.json();
  currentVersion = payload.version || 0;
  applyState(payload.state || getDefaultState());
  setSyncStatus("已连接", "online");
}

function connectRealtime() {
  if (!realtimeAvailable) {
    return;
  }

  eventSource?.close();
  eventSource = new EventSource(
    `/api/events?room=${encodeURIComponent(roomId)}&clientId=${encodeURIComponent(clientId)}`,
  );

  eventSource.addEventListener("open", () => setSyncStatus("已连接", "online"));
  eventSource.addEventListener("message", (event) => {
    const payload = JSON.parse(event.data);
    if (payload.type !== "state" || payload.clientId === clientId) {
      return;
    }
    if (payload.version <= currentVersion) {
      return;
    }
    currentVersion = payload.version;
    applyState(payload.state);
    setSyncStatus("收到更新", "online");
  });
  eventSource.addEventListener("error", () => {
    setSyncStatus("重连中...", "offline");
  });
}

async function copyShareLink() {
  const link = getShareLink();
  try {
    await navigator.clipboard.writeText(link);
    copyLinkButton.textContent = "已复制";
  } catch {
    window.prompt("复制这个房间链接", link);
  }
  setTimeout(() => {
    copyLinkButton.textContent = "复制房间链接";
  }, 1600);
}

async function init() {
  fillTimeZones(displayZoneSelect, Intl.DateTimeFormat().resolvedOptions().timeZone);
  addPersonButton.addEventListener("click", () => {
    addPerson();
    updateAfterLocalChange();
  });
  copyLinkButton.addEventListener("click", copyShareLink);
  [meetingDateInput, displayZoneSelect, minimumDurationSelect].forEach((field) => {
    field.addEventListener("input", updateAfterLocalChange);
    field.addEventListener("change", updateAfterLocalChange);
  });

  try {
    await loadInitialState();
    connectRealtime();
  } catch (error) {
    console.error(error);
    applyState(getDefaultState());
    setSyncStatus("本地模式", "offline");
  }
}

init();
