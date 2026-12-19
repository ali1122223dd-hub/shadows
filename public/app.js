const $ = s => document.querySelector(s);
let data = null, activeScrim = "8pm", token = localStorage.getItem("bgmiAdminToken") || "";
let accessCodes = JSON.parse(localStorage.getItem("battleGridAccessCodes") || "[]");
const scrimNames = { "8pm":"8 PM Scrims", "10pm":"10 PM Scrims", "3pm":"3 PM Scrims", "12am":"12 AM Scrims" };
const api = async (url, options={}) => {
  const headers = options.body instanceof FormData ? {} : {"Content-Type":"application/json"};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url,{...options,headers:{...headers,...options.headers}});
  const body = await res.json().catch(()=>({}));
  if (!res.ok) throw new Error(body.error || "Request failed");
  return body;
};
function showView(name){
  document.querySelectorAll(".view").forEach(v=>v.classList.add("hidden"));
  $(`#view-${name}`).classList.remove("hidden");
  document.querySelectorAll(".nav").forEach(n=>n.classList.toggle("active",n.dataset.view===name));
  if(name==="admin" && token) loadAdmin();
  if(name==="rooms") loadMyRooms();
}
document.querySelectorAll(".nav").forEach(b=>b.addEventListener("click",()=>showView(b.dataset.view)));
document.querySelectorAll("[data-goto]").forEach(b=>b.addEventListener("click",()=>showView(b.dataset.goto)));

async function refresh(){
  try { data = await api("/api/public"); renderPublic(); }
  catch(e){ console.error(e); $("#scrimCards").innerHTML = `<p class="muted">Could not load website data. Check backend/database connection.</p>`; }
}
function renderPublic(){
  const {scrims,teams,settings,counts}=data;
  $("#scrimCards").innerHTML=scrims.filter(s=>s.active).map(s=>`<article class="scrim-card"><h3>◉ ${escapeHtml(s.title)}</h3><p>Entry Fee: Rs. ${s.entryFee}</p><p>${counts[s.key]?.confirmed||0} confirmed · ${s.totalSlots-(counts[s.key]?.confirmed||0)} slots left</p><button class="primary" data-book="${s.key}">Book a Slot</button></article>`).join("");
  document.querySelectorAll("[data-book]").forEach(b=>b.onclick=()=>{ $("#registerScrim").value=b.dataset.book; showView("team"); });
  $("#registerScrim").innerHTML=scrims.filter(s=>s.active).map(s=>`<option value="${s.key}">${escapeHtml(s.title)} · Rs. ${s.entryFee}</option>`).join("");
  $("#slotCount").textContent="17 slots per scrim";
  $("#slotTabs").innerHTML=scrims.map(s=>`<button class="${s.key===activeScrim?'active':''}" data-key="${s.key}">${escapeHtml(s.title)}</button>`).join("");
  document.querySelectorAll("#slotTabs button").forEach(b=>b.onclick=()=>{activeScrim=b.dataset.key;renderSlots()});
  renderSlots();
  const noticePage = $("#noticePage");
  const contactPage = $("#contactPage");
  if (noticePage) noticePage.textContent=settings?.notice||"No notices yet.";
  if (contactPage) contactPage.textContent=settings?.whatsapp?`WhatsApp: ${settings.whatsapp}`:"Contact details will be announced.";
  const maps=settings?.maps||[], idx=(settings?.currentMapIndex||0)%Math.max(maps.length,1);
  $("#mapRotation").innerHTML=maps.length?`<h3>${escapeHtml(maps[idx])}</h3><p class="muted">Current map · Next: ${escapeHtml(maps[(idx+1)%maps.length])}</p><p class="muted">Map changes are controlled by the admin.</p>`:"No maps configured.";
  loadMyRooms();
}
function renderSlots(){
  const rows=data.teams.filter(t=>t.scrimKey===activeScrim);
  $("#slotRows").innerHTML=rows.length?rows.map((t,i)=>`<tr><td>${i+1}</td><td>${escapeHtml(t.teamName)}</td><td><span class="status Confirmed">Confirmed</span></td></tr>`).join(""):`<tr><td colspan="3">No confirmed teams yet.</td></tr>`;
  $("#allSlots").innerHTML=data.scrims.map(s=>`<div class="room-row"><strong>${escapeHtml(s.title)}</strong><p>${data.counts[s.key]?.confirmed||0} confirmed / ${s.totalSlots} total slots · ${Math.max(0,s.totalSlots-(data.counts[s.key]?.confirmed||0))} remaining</p><button class="primary" data-book="${s.key}">Book a Slot</button></div>`).join("");
  document.querySelectorAll("#allSlots [data-book]").forEach(b=>b.onclick=()=>{$("#registerScrim").value=b.dataset.book;showView("team")});
}
async function loadMyRooms(){
  const target=$("#allRooms"), home=$("#roomCards");
  if(!target) return;
  if(!accessCodes.length){target.innerHTML='<p class="muted">After booking, keep your private access code to view your booking and room details.</p>';if(home)home.innerHTML='<p class="muted">Your approved room details will appear here.</p>';return;}
  try{
    const result=await api("/api/my-rooms",{method:"POST",body:JSON.stringify({accessCodes})});
    const statusHtml=result.bookings.map(b=>`<div class="room-row"><strong>${escapeHtml(b.teamName)} · ${escapeHtml(scrimNames[b.scrimKey]||b.scrimKey)}</strong><p>Status: <span class="status ${escapeHtml(b.status)}">${escapeHtml(b.status)}</span></p></div>`).join("");
    const roomHtml=result.rooms.map(r=>`<div class="room-row"><strong>${escapeHtml(scrimNames[r.scrimKey]||r.scrimKey)}</strong><p>Room ID: <b>${escapeHtml(r.roomId)}</b><br>Password: <b>${escapeHtml(r.password)}</b><br><span class="muted">Available until ${new Date(r.expiresAt).toLocaleTimeString()}</span></p></div>`).join("");
    target.innerHTML=(roomHtml||'<p class="muted">No room details available yet. Room credentials appear after admin approval and when admin publishes them.</p>')+statusHtml;
    if(home)home.innerHTML=roomHtml||'<p class="muted">No approved room details available yet.</p>';
  }catch(e){target.innerHTML=`<p class="muted">${escapeHtml(e.message)}</p>`;}
}
function escapeHtml(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}

$("#registerForm").addEventListener("submit",async e=>{
  e.preventDefault(); const msg=$("#registerMessage"); msg.textContent="Submitting booking...";
  $("#accessCodeBox").classList.add("hidden");
  try {
    const result=await api("/api/teams",{method:"POST",body:new FormData(e.target)});
    accessCodes=[...new Set([...accessCodes,result.accessCode])];
    localStorage.setItem("battleGridAccessCodes",JSON.stringify(accessCodes));
    msg.textContent=result.message;
    $("#accessCodeBox").innerHTML=`<strong>Your private booking access code</strong><code>${escapeHtml(result.accessCode)}</code><p>Save this code. It is stored on this browser too. Do not share it.</p>`;
    $("#accessCodeBox").classList.remove("hidden");
    e.target.reset(); await refresh(); await loadMyRooms();
  } catch(err){msg.textContent=err.message;}
});
$("#loginForm").addEventListener("submit",async e=>{
  e.preventDefault();
  try { const result=await api("/api/auth/login",{method:"POST",body:JSON.stringify(Object.fromEntries(new FormData(e.target)))}); token=result.token; localStorage.setItem("bgmiAdminToken",token); $("#adminLoginPanel").classList.add("hidden"); $("#adminPanel").classList.remove("hidden"); await loadAdmin(); }
  catch(err){alert(err.message);}
});
$("#logoutBtn").onclick=()=>{token="";localStorage.removeItem("bgmiAdminToken");$("#adminPanel").classList.add("hidden");$("#adminLoginPanel").classList.remove("hidden")};

async function loadAdmin(){
  try {
    const a=await api("/api/admin/overview");
    $("#adminLoginPanel").classList.add("hidden");$("#adminPanel").classList.remove("hidden");
    $("#adminStats").innerHTML=[["Total Bookings",a.stats.total],["Confirmed",a.stats.confirmed],["Pending",a.stats.pending],["Verified Entry Fees",`Rs. ${a.stats.payments}`]].map(x=>`<div class="stat">${x[0]}<b>${x[1]}</b></div>`).join("");
    $("#adminTeams").innerHTML=`<table><thead><tr><th>Team</th><th>Scrim</th><th>Payment</th><th>Status</th><th>Actions</th></tr></thead><tbody>${a.teams.map(t=>`<tr><td>${escapeHtml(t.teamName)}</td><td>${escapeHtml(scrimNames[t.scrimKey]||t.scrimKey)}</td><td>${t.paymentUrl?`<a target="_blank" rel="noopener" href="${t.paymentUrl}">View SS</a>`:"Not uploaded"}</td><td><span class="status ${escapeHtml(t.status)}">${escapeHtml(t.status)}</span></td><td class="team-actions"><button class="approve-btn" type="button" data-team-id="${escapeHtml(t.id)}" data-team-status="Confirmed">Approve</button><button class="reject-btn" type="button" data-team-id="${escapeHtml(t.id)}" data-team-status="Rejected">Reject</button></td></tr>`).join("")}</tbody></table>`;
    $("#adminTeams").querySelectorAll("[data-team-id]").forEach(button=>{
      button.addEventListener("click", async ()=>{
        const id=button.dataset.teamId;
        const nextStatus=button.dataset.teamStatus;
        const row=button.closest("tr");
        const teamName=row?.querySelector("td")?.textContent?.trim()||"this team";
        if(!confirm(`${nextStatus} ${teamName}?`)) return;
        button.disabled=true;
        try {
          const result=await api(`/api/admin/teams/${encodeURIComponent(id)}`,{
            method:"PATCH",body:JSON.stringify({status:nextStatus})
          });
          await loadAdmin();
          await refresh();
          await loadMyRooms();
          alert(result.message||`Team updated: ${nextStatus}`);
        } catch(error) {
          alert(error.message||"Could not update team status.");
          button.disabled=false;
        }
      });
    });
    $("#adminScrims").innerHTML=a.scrims.map(s=>`<div class="admin-row"><label>${escapeHtml(s.title)} · Slots<input id="slots-${s.key}" type="number" min="1" max="100" value="${s.totalSlots}"></label><label>Entry fee (PKR)<input id="fee-${s.key}" type="number" min="0" value="${s.entryFee}"></label><button class="primary" onclick="saveScrim('${s.key}')">Save Scrim</button></div>`).join("");
    $("#adminRooms").innerHTML=a.rooms.map(r=>`<div class="admin-row"><label>${escapeHtml(scrimNames[r.scrimKey]||r.scrimKey)} Room ID<input id="rid-${r.scrimKey}" value="${escapeHtml(r.roomId)}"></label><label>Password<input id="pwd-${r.scrimKey}" value="${escapeHtml(r.password)}"></label><label>Visible duration (minutes)<input id="dur-${r.scrimKey}" type="number" min="1" max="60" value="5"></label><button class="primary" onclick="saveRoom('${r.scrimKey}')">Publish Room</button></div>`).join("");
    $("#settingsForm").maps.value=(a.settings?.maps||[]).join(", ");
    $("#settingsForm").currentMapIndex.value=a.settings?.currentMapIndex||0;
    $("#settingsForm").mapDurationMinutes.value=a.settings?.mapDurationMinutes||60;
    $("#settingsForm").notice.value=a.settings?.notice||"";
    $("#settingsForm").whatsapp.value=a.settings?.whatsapp||"";
  } catch(e){ if(e.message.includes("login")||e.message.includes("Session")){token="";localStorage.removeItem("bgmiAdminToken");$("#adminPanel").classList.add("hidden");$("#adminLoginPanel").classList.remove("hidden");} else alert(e.message); }
}
window.saveScrim=async(key)=>{try{await api(`/api/admin/scrims/${key}`,{method:"PATCH",body:JSON.stringify({totalSlots:Number($(`#slots-${key}`).value),entryFee:Number($(`#fee-${key}`).value)})});alert("Scrim updated.");await loadAdmin();await refresh();}catch(e){alert(e.message)}};
window.saveRoom=async(key)=>{try{await api(`/api/admin/rooms/${key}`,{method:"PATCH",body:JSON.stringify({roomId:$(`#rid-${key}`).value,password:$(`#pwd-${key}`).value,durationMinutes:Number($(`#dur-${key}`).value)})});alert("Room details published.");await loadAdmin();await refresh();}catch(e){alert(e.message)}};
$("#settingsForm").addEventListener("submit",async e=>{e.preventDefault();const f=e.target;try{await api("/api/admin/settings",{method:"PATCH",body:JSON.stringify({maps:f.maps.value.split(",").map(x=>x.trim()).filter(Boolean),currentMapIndex:Number(f.currentMapIndex.value),mapDurationMinutes:Number(f.mapDurationMinutes.value),notice:f.notice.value,whatsapp:f.whatsapp.value})});alert("Settings saved.");await refresh();}catch(err){alert(err.message)}});
refresh();
setInterval(()=>{refresh();loadMyRooms()},3000);
