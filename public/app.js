const $ = s => document.querySelector(s);

let data = null;
let activeScrim = "3pm-r1";
let token = localStorage.getItem("bgmiAdminToken") || "";

let accessCodes = JSON.parse(
  localStorage.getItem("battleGridAccessCodes") || "[]"
);

const scrimOrder = [
  "3pm-r1",
  "3pm-r2",
  "8pm-r1",
  "8pm-r2",
  "10pm-r1",
  "10pm-r2",
  "12pm-r1",
  "12pm-r2"
];

const scrimNames = {
  "3pm-r1": "3 PM · Room 1",
  "3pm-r2": "3 PM · Room 2",
  "8pm-r1": "8 PM · Room 1",
  "8pm-r2": "8 PM · Room 2",
  "10pm-r1": "10 PM · Room 1",
  "10pm-r2": "10 PM · Room 2",
  "12pm-r1": "12 PM · Room 1",
  "12pm-r2": "12 PM · Room 2"
};

const scrimLabel = key => scrimNames[key] || key;

// Only the required eight rooms, in the correct sequence.
const sortScrims = scrims =>
  [...(scrims || [])]
    .filter(s => scrimOrder.includes(s.key || s.scrimKey))
    .sort((a, b) =>
      scrimOrder.indexOf(a.key || a.scrimKey) -
      scrimOrder.indexOf(b.key || b.scrimKey)
    );

const api = async (url, options = {}) => {
  const headers = options.body instanceof FormData
    ? {}
    : { "Content-Type": "application/json" };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(url, {
    ...options,
    headers: { ...headers, ...options.headers }
  });

  const body = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new Error(body.error || "Request failed");
  }

  return body;
};

function closeMenu() {
  $("#siteDrawer").classList.remove("open");
  $("#drawerBackdrop").classList.remove("show");
  $("#menuToggle").setAttribute("aria-expanded", "false");
}

function showView(name) {
  document.querySelectorAll(".view").forEach(v =>
    v.classList.add("hidden")
  );

  $(`#view-${name}`).classList.remove("hidden");

  document.querySelectorAll(".nav").forEach(n =>
    n.classList.toggle("active", n.dataset.view === name)
  );

  closeMenu();
  window.scrollTo({ top: 0, behavior: "smooth" });

  if (name === "admin" && token) loadAdmin();
  if (name === "rooms") loadMyRooms();
}

$("#menuToggle").addEventListener("click", () => {
  $("#siteDrawer").classList.add("open");
  $("#drawerBackdrop").classList.add("show");
  $("#menuToggle").setAttribute("aria-expanded", "true");
});

$("#menuClose").addEventListener("click", closeMenu);
$("#drawerBackdrop").addEventListener("click", closeMenu);

document.querySelectorAll(".nav").forEach(b =>
  b.addEventListener("click", () => showView(b.dataset.view))
);

document.querySelectorAll("[data-goto]").forEach(b =>
  b.addEventListener("click", () => showView(b.dataset.goto))
);

// LOAD PUBLIC DATA

async function refresh() {
  try {
    data = await api("/api/public");
    renderPublic();
  } catch (e) {
    console.error(e);

    $("#scrimCards").innerHTML =
      `<p class="muted">Could not load website data. Check backend/database connection.</p>`;
  }
}

// PUBLIC HOME PAGE

function renderPublic() {
  const { teams, settings, counts } = data;

  const scrims = sortScrims(data.scrims);

  // Only eight required rooms.
  $("#scrimCards").innerHTML = scrims
    .filter(s => s.active)
    .map(s => `
      <article class="scrim-card">
        <h3>◉ ${escapeHtml(scrimLabel(s.key))}</h3>

        <p>Entry Fee: Rs. ${s.entryFee}</p>

        <p>
          ${counts[s.key]?.confirmed || 0} confirmed ·
          ${Math.max(
            0,
            s.totalSlots - (counts[s.key]?.confirmed || 0)
          )} slots left
        </p>

        <button class="primary" data-book="${s.key}">
          Book a Slot
        </button>
      </article>
    `).join("");

  document.querySelectorAll("#scrimCards [data-book]").forEach(b =>
    b.onclick = () => {
      $("#registerScrim").value = b.dataset.book;
      showView("team");
    }
  );

  // Registration dropdown: only required eight rooms.
  $("#registerScrim").innerHTML = scrims
    .filter(s => s.active)
    .map(s => `
      <option value="${s.key}">
        ${escapeHtml(scrimLabel(s.key))} · Rs. ${s.entryFee}
      </option>
    `).join("");

  $("#slotCount").textContent =
    "60 players per room · 8 separate rooms";

  // Slot tabs in correct sequence.
  $("#slotTabs").innerHTML = scrims.map(s => `
    <button
      class="${s.key === activeScrim ? "active" : ""}"
      data-key="${s.key}">
      ${escapeHtml(scrimLabel(s.key))}
    </button>
  `).join("");

  document.querySelectorAll("#slotTabs button").forEach(b =>
    b.onclick = () => {
      activeScrim = b.dataset.key;

      renderSlots();
    }
  );

  renderSlots();

  $("#noticePage").textContent =
    settings?.notice || "No notices yet.";

  $("#contactPage").textContent =
    settings?.whatsapp
      ? `WhatsApp: ${settings.whatsapp}`
      : "Contact details will be announced.";

  loadMyRooms();
}

// SLOT LIST

function renderSlots() {
  const rows = data.teams.filter(t =>
    t.scrimKey === activeScrim
  );

  $("#slotRows").innerHTML = rows.length
    ? rows.map((t, i) => `
      <tr>
        <td>${i + 1}</td>

        <td>${escapeHtml(t.teamName)}</td>

        <td>
          <span class="status Confirmed">Confirmed</span>
        </td>
      </tr>
    `).join("")
    : `<tr><td colspan="3">No confirmed teams yet.</td></tr>`;

  // All slots: only eight required rooms.
  const scrims = sortScrims(data.scrims);

  $("#allSlots").innerHTML = scrims
    .map(s => `
      <div class="room-row">

        <strong>${escapeHtml(scrimLabel(s.key))}</strong>

        <p>
          ${data.counts[s.key]?.confirmed || 0} confirmed /
          ${s.totalSlots} total slots ·
          ${Math.max(
            0,
            s.totalSlots -
            (data.counts[s.key]?.confirmed || 0)
          )} remaining
        </p>

        <button class="primary" data-book="${s.key}">
          Book a Slot
        </button>

      </div>
    `).join("");

  document.querySelectorAll("#allSlots [data-book]").forEach(b =>
    b.onclick = () => {
      $("#registerScrim").value = b.dataset.book;
      showView("team");
    }
  );
}

// PRIVATE BOOKINGS AND ROOM DETAILS
// Room credentials are displayed only in the private Rooms page.
// They are NOT displayed on the home page.

async function loadMyRooms() {
  const target = $("#allRooms");

  if (!target) return;

  if (!accessCodes.length) {
    target.innerHTML =
      '<p class="muted">After booking, keep your private access code to view your booking and room details.</p>';

    return;
  }

  try {
    const result = await api("/api/my-rooms", {
      method: "POST",
      body: JSON.stringify({ accessCodes })
    });

    const statusHtml = (result.bookings || []).map(b => `
      <div class="room-row">

        <strong>
          ${escapeHtml(b.teamName)} ·
          ${escapeHtml(scrimLabel(b.scrimKey))}
        </strong>

        <p>
          Status:
          <span class="status ${escapeHtml(b.status)}">
            ${escapeHtml(b.status)}
          </span>
        </p>

      </div>
    `).join("");

    const roomHtml = sortScrims(result.rooms || [])
      .map(r => `
        <div class="room-row">

          <strong>
            ${escapeHtml(scrimLabel(r.scrimKey))}
          </strong>

          <p>
            Room ID: <b>${escapeHtml(r.roomId)}</b><br>
            Password: <b>${escapeHtml(r.password)}</b>
          </p>

        </div>
      `).join("");

    target.innerHTML =
      (roomHtml ||
        '<p class="muted">No room details available yet. Room credentials appear after admin approval and when admin publishes them.</p>') +
      statusHtml;

  } catch (e) {
    target.innerHTML =
      `<p class="muted">${escapeHtml(e.message)}</p>`;
  }
}

// HTML SECURITY

function escapeHtml(v) {
  return String(v ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

// TEAM REGISTRATION

$("#registerForm").addEventListener("submit", async e => {
  e.preventDefault();

  const msg = $("#registerMessage");

  msg.textContent = "Submitting booking...";

  $("#accessCodeBox").classList.add("hidden");

  try {
    const result = await api("/api/teams", {
      method: "POST",
      body: new FormData(e.target)
    });

    accessCodes = [
      ...new Set([...accessCodes, result.accessCode])
    ];

    localStorage.setItem(
      "battleGridAccessCodes",
      JSON.stringify(accessCodes)
    );

    msg.textContent = result.message;

    $("#accessCodeBox").innerHTML = `
      <strong>Your private booking access code</strong>

      <code>${escapeHtml(result.accessCode)}</code>

      <p>
        Save this code. It is stored on this browser too.
        Do not share it.
      </p>
    `;

    $("#accessCodeBox").classList.remove("hidden");

    e.target.reset();

    await refresh();
    await loadMyRooms();

  } catch (err) {
    msg.textContent = err.message;
  }
});

// ADMIN LOGIN

$("#loginForm").addEventListener("submit", async e => {
  e.preventDefault();

  try {
    const result = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(
        Object.fromEntries(new FormData(e.target))
      )
    });

    token = result.token;

    localStorage.setItem("bgmiAdminToken", token);

    $("#adminLoginPanel").classList.add("hidden");
    $("#adminPanel").classList.remove("hidden");

    await loadAdmin();

  } catch (err) {
    alert(err.message);
  }
});

// ADMIN LOGOUT

$("#logoutBtn").onclick = () => {
  token = "";

  localStorage.removeItem("bgmiAdminToken");

  $("#adminPanel").classList.add("hidden");
  $("#adminLoginPanel").classList.remove("hidden");
};

// ADMIN DASHBOARD

async function loadAdmin() {
  try {
    const a = await api("/api/admin/overview");

    $("#adminLoginPanel").classList.add("hidden");
    $("#adminPanel").classList.remove("hidden");

    $("#adminStats").innerHTML = [
      ["Total Bookings", a.stats.total],
      ["Confirmed", a.stats.confirmed],
      ["Pending", a.stats.pending],
      ["Verified Entry Fees", `Rs. ${a.stats.payments}`]
    ].map(x => `
      <div class="stat">
        ${x[0]}
        <b>${x[1]}</b>
      </div>
    `).join("");

    // Existing bookings remain available to admin.
    $("#adminTeams").innerHTML = `
      <table>

        <thead>
          <tr>
            <th>Team</th>
            <th>Scrim</th>
            <th>Payment</th>
            <th>Status</th>
            <th>Actions</th>
          </tr>
        </thead>

        <tbody>
          ${a.teams.map(t => `
            <tr>

              <td>${escapeHtml(t.teamName)}</td>

              <td>${escapeHtml(scrimLabel(t.scrimKey))}</td>

              <td>
                ${t.paymentUrl
                  ? `<a target="_blank" href="${t.paymentUrl}">View SS</a>`
                  : "Not uploaded"}
              </td>

              <td>${escapeHtml(t.status)}</td>

              <td class="team-actions">

                <button
                  class="approve-btn"
                  onclick="setTeam('${t.id}','Confirmed')">
                  Approve
                </button>

                <button
                  class="reject-btn"
                  onclick="setTeam('${t.id}','Rejected')">
                  Reject
                </button>

              </td>

            </tr>
          `).join("")}
        </tbody>

      </table>
    `;

    // Admin scrims: only the eight required rooms.
    $("#adminScrims").innerHTML = sortScrims(a.scrims)
      .map(s => `
        <div class="admin-row">

          <label>
            ${escapeHtml(scrimLabel(s.key))} · Slots

            <input
              id="slots-${s.key}"
              type="number"
              min="1"
              max="60"
              value="${s.totalSlots}">
          </label>

          <label>
            Entry fee (PKR)

            <input
              id="fee-${s.key}"
              type="number"
              min="0"
              value="${s.entryFee}">
          </label>

          <button
            class="primary"
            onclick="saveScrim('${s.key}')">
            Save Scrim
          </button>

        </div>
      `).join("");

    // Admin room details: same sequence.
    $("#adminRooms").innerHTML = sortScrims(a.rooms)
      .map(r => `
        <div class="admin-row">

          <label>
            ${escapeHtml(scrimLabel(r.scrimKey))} Room ID

            <input
              id="rid-${r.scrimKey}"
              value="${escapeHtml(r.roomId)}">
          </label>

          <label>
            Password

            <input
              id="pwd-${r.scrimKey}"
              value="${escapeHtml(r.password)}">
          </label>

          <button
            class="primary"
            onclick="saveRoom('${r.scrimKey}')">
            Publish Room
          </button>

        </div>
      `).join("");

    $("#settingsForm").maps.value =
      (a.settings?.maps || []).join(", ");

    $("#settingsForm").currentMapIndex.value =
      a.settings?.currentMapIndex || 0;

    $("#settingsForm").mapDurationMinutes.value =
      a.settings?.mapDurationMinutes || 60;

    $("#settingsForm").notice.value =
      a.settings?.notice || "";

    $("#settingsForm").whatsapp.value =
      a.settings?.whatsapp || "";

  } catch (e) {
    if (
      e.message.includes("login") ||
      e.message.includes("Session")
    ) {
      token = "";

      localStorage.removeItem("bgmiAdminToken");

      $("#adminPanel").classList.add("hidden");
      $("#adminLoginPanel").classList.remove("hidden");

    } else {
      alert(e.message);
    }
  }
}

// APPROVE / REJECT BOOKING

window.setTeam = async (id, status) => {
  const promptText = status === "Rejected"
    ? "Reject this booking? It will be permanently removed from the booking and admin lists."
    : "Confirm this team's booking?";

  if (!confirm(promptText)) return;

  try {
    const result = await api(`/api/admin/teams/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status })
    });

    alert(result.message || `Team marked ${status}.`);

    await loadAdmin();
    await refresh();
    await loadMyRooms();

  } catch (e) {
    alert(e.message);
  }
};

// SAVE SCRIM

window.saveScrim = async key => {
  try {
    await api(`/api/admin/scrims/${key}`, {
      method: "PATCH",
      body: JSON.stringify({
        totalSlots: Number($(`#slots-${key}`).value),
        entryFee: Number($(`#fee-${key}`).value)
      })
    });

    alert("Scrim updated.");

    await loadAdmin();
    await refresh();

  } catch (e) {
    alert(e.message);
  }
};

// PUBLISH ROOM DETAILS

window.saveRoom = async key => {
  try {
    await api(`/api/admin/rooms/${key}`, {
      method: "PATCH",
      body: JSON.stringify({
        roomId: $(`#rid-${key}`).value,
        password: $(`#pwd-${key}`).value
      })
    });

    alert("Room details published.");

    await loadAdmin();
    await refresh();

  } catch (e) {
    alert(e.message);
  }
};

// ADMIN SETTINGS

$("#settingsForm").addEventListener("submit", async e => {
  e.preventDefault();

  const f = e.target;

  try {
    await api("/api/admin/settings", {
      method: "PATCH",
      body: JSON.stringify({
        maps: f.maps.value.split(",")
          .map(x => x.trim())
          .filter(Boolean),

        currentMapIndex: Number(f.currentMapIndex.value),

        mapDurationMinutes: Number(
          f.mapDurationMinutes.value
        ),

        notice: f.notice.value,

        whatsapp: f.whatsapp.value
      })
    });

    alert("Settings saved.");

    await refresh();

  } catch (err) {
    alert(err.message);
  }
});

// INITIAL LOAD

refresh();

// AUTO REFRESH

setInterval(() => {
  refresh();
  loadMyRooms();
}, 15000);
