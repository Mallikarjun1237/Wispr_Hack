const API = 'https://demand-echo-webhook.onrender.com';
const $=id=>document.getElementById(id); let carts=[],selectedCart=null,recognition=null;
function toast(text){const el=$('toast');el.textContent=text;el.classList.add('show');setTimeout(()=>el.classList.remove('show'),2800)}
async function api(path,options={}){let r;try{r=await fetch(API+path,{headers:{'Content-Type':'application/json'},...options})}catch{throw new Error(`Cannot reach the DemandEcho server at ${API}. Check that the current frontend deployment uses this API URL.`)}let data={};try{data=await r.json()}catch{}if(!r.ok)throw new Error(data.detail||`API error ${r.status}`);return data}
function esc(x){return String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
async function health(){try{const h=await api('/api/health');$('apiStatus').textContent=h.instant_calls_enabled&&h.sarvam_configured?'Backend online · instant calls ready':h.sarvam_configured?'Backend online · instant calls paused':'Backend online · phone connection setup needed';$('apiStatus').className='status '+(h.ok?'ok':'')}catch{$('apiStatus').textContent='Backend offline';$('apiStatus').className='status bad'}}
document.querySelectorAll('.nav').forEach(b=>b.onclick=()=>{document.querySelectorAll('.nav').forEach(x=>x.classList.toggle('active',x===b));document.querySelectorAll('.view').forEach(x=>x.classList.toggle('show',x.id===b.dataset.view));$('pageTitle').textContent=b.dataset.view==='signals'?'Counter intelligence':'Cart recovery';$('pageSub').textContent=b.dataset.view==='signals'?'Capture the demand that normally disappears between customers.':'The merchant selects a cart; the AI agent places an outbound call to the opted-in customer.';if(b.dataset.view==='recovery'){loadCarts();loadCalls()}});
document.querySelectorAll('[data-example]').forEach(b=>b.onclick=()=>{$('demandText').value=b.dataset.example});
let voiceControlOn = false;
let recording = false;
let speechChunks = [];
function renderTranscript() { $("demandText").value = speechChunks.join(" ").trim(); }
async function saveRecognized(text) {
  const utterance = text.trim();
  if (utterance.length < 5) return;
  try {
    const saved = await api("/api/demand", {method:"POST", body:JSON.stringify({utterance})});
    $("speechState").textContent = `Saved request: ${saved.product}. Keep talking or say “stop recording”.`;
    loadDemand();
  } catch (error) { $("speechState").textContent = `Could not save this segment: ${error.message}`; }
}
function startRecognition() {
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Speech) { voiceControlOn=false; $("speechState").textContent="Use Chrome or Edge for voice commands."; return; }
  recognition = new Speech();
  recognition.lang = $("locale").value;
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  recognition.onresult = event => {
    let interim = "";
    for (let i=event.resultIndex; i<event.results.length; i++) {
      const text = event.results[i][0].transcript.trim();
      if (!event.results[i].isFinal) { interim += text; continue; }
      const command = text.toLowerCase().replace(/[.,!?]/g, " ").trim();
      if (/\b(start|begin) recording\b/.test(command)) {
        recording = true; speechChunks = []; renderTranscript();
        $("speechState").textContent="Recording hands-free. Say “stop recording” to finish.";
        continue;
      }
      if (/\bstop recording\b/.test(command)) {
        recording = false; $("speechState").textContent="Recording stopped by voice command. Requests were saved automatically.";
        continue;
      }
      if (recording && text.length > 4) {
        speechChunks.push(text); renderTranscript(); saveRecognized(text);
      }
    }
    if (interim) $("speechState").textContent = recording ? `Recording… ${interim}` : `Voice control ready… ${interim}`;
  };
  recognition.onerror = event => {
    if (event.error !== "no-speech" && event.error !== "aborted") $("speechState").textContent=`Reconnecting speech recognition (${event.error})…`;
  };
  recognition.onend = () => {
    recognition = null;
    if (voiceControlOn) setTimeout(() => { if (voiceControlOn) startRecognition(); }, 350);
  };
  try { recognition.start(); } catch {}
}
$("speakDemand").textContent="Enable voice control";
$("speakDemand").onclick = () => {
  if (voiceControlOn) {
    voiceControlOn=false; recording=false;
    if (recognition) recognition.stop();
    $("speechState").textContent="Voice control is off.";
    $("speakDemand").textContent="Enable voice control";
    return;
  }
  voiceControlOn=true;
  $("speechState").textContent="Microphone enabled. Say “start recording”; demand saves automatically until “stop recording”.";
  $("speakDemand").textContent="Disable voice control";
  startRecognition();
};
async function loadDemand(){try{const d=await api('/api/demand/summary');$('peopleCount').textContent=d.people;$('signalCount').textContent=d.signals.length;const top=d.products[0];$('topProduct').textContent=top?.product||'â€”';$('topCount').textContent=top?`${top.people} people Â· ${new Date(top.last_seen).toLocaleDateString()}`:'no signals yet';$('reportPeople').textContent=d.people;if(top){$('reportTitle').textContent=`${top.product} is the strongest unmet signal.`;$('reportText').textContent=`${top.people} customer requests captured. Review availability before your next supplier order.`}const rows=d.signals.map(s=>`<tr><td><b>${esc(s.product)}</b></td><td>${s.people}</td><td>${esc(s.requested_quantity||'Not specified')}</td><td>${esc(s.preference||'Not stated')}</td><td>${esc(s.location||'Counter')}</td><td>${new Date(s.captured_at).toLocaleString()}</td></tr>`).join('');$('demandRows').innerHTML=rows||'<tr><td class="empty" colspan="6">No signals yet. Speak a missed request above.</td></tr>'}catch(e){$('demandRows').innerHTML=`<tr><td class="empty" colspan="6">${esc(e.message)} Â· Start the API in backend/.</td></tr>`}}
$('readBrief').onclick=async()=>{try{const d=await api('/api/demand/summary');const top=d.products[0];const text=top?`Today, ${d.people} customer requests went unmet. ${top.product} was the most requested item, with ${top.people} requests.`:'No unmet requests have been captured today.';const u=new SpeechSynthesisUtterance(text);u.lang=$('locale').value;speechSynthesis.cancel();speechSynthesis.speak(u)}catch(e){toast(e.message)}};
async function loadCarts(){try{carts=await api('/api/carts');$('cartRows').innerHTML=carts.map(c=>`<tr><td><b>${esc(c.customer_name)}</b></td><td>${esc(c.product)}</td><td>â‚¹${c.price.toLocaleString('en-IN')}</td><td>${c.opted_in?'<span class="tag">OPTED IN</span>':'<span class="tag" style="background:#fff1ec;color:#9b5643">NO CONSENT</span>'}</td><td>${esc(c.status)}</td><td><button class="button secondary select-cart" data-id="${esc(c.id)}">Review</button></td></tr>`).join('')||'<tr><td colspan="6" class="empty">No carts connected.</td></tr>';document.querySelectorAll('.select-cart').forEach(b=>b.onclick=()=>showCart(b.dataset.id))}catch(e){$('cartRows').innerHTML=`<tr><td colspan="6" class="empty">${esc(e.message)} Â· API unavailable.</td></tr>`}}
function showCart(id){selectedCart=carts.find(c=>c.id===id);if(!selectedCart)return;const c=selectedCart;$('cartDetail').innerHTML=`<div class="cart-card"><div><span class="tag">CART DETAILS Â· ${esc(c.id)}</span><h3>${esc(c.customer_name)} Â· ${esc(c.product)}</h3><label style="font-size:9px;color:#79857e">Customer phone (E.164)<input id="phoneInput" value="${esc(c.phone)}" placeholder="+91â€¦" style="display:block;margin-top:5px;padding:8px;border:1px solid #e4e9e1;border-radius:7px;width:100%"></label><button id="savePhone" class="button secondary" style="margin-top:7px">Save number</button><p>${esc(c.details)}</p></div><div><b>Approved offer</b><p>${esc(c.approved_offer||'No offer configured')}<br><b>Alternatives</b><br>${c.alternatives.map(a=>`${esc(a.name)} Â· â‚¹${a.price}`).join('<br>')}</p></div><div><label class="consent"><input id="consentBox" type="checkbox" ${c.opted_in?'checked':''}><span>Customer opted in to this specific recovery call</span></label><button id="callNow" class="button" style="margin-top:14px" ${c.opted_in&&c.phone?'':'disabled'}>Call customer now&nbsp; â†—</button><p style="font-size:9px;color:#89948a">Only enabled after you record this customer’s opt-in. Sarvam calls immediately and uses credits.</p></div></div>`;$('savePhone').onclick=async()=>{try{await api(`/api/carts/${encodeURIComponent(id)}/phone`,{method:'PUT',body:JSON.stringify({phone_e164:$('phoneInput').value.trim()})});c.phone=$('phoneInput').value.trim();c.opted_in=false;toast('Number saved. Confirm customer consent separately.');loadCarts();showCart(id)}catch(e){toast(e.message)}};$('consentBox').onchange=async e=>{try{await api(`/api/carts/${encodeURIComponent(id)}/consent`,{method:'POST',body:JSON.stringify({recipient_confirmed_opt_in:e.target.checked})});c.opted_in=e.target.checked;toast(e.target.checked?'Consent recorded for this demo cart.':'Consent removed.');loadCarts();showCart(id)}catch(err){toast(err.message);e.target.checked=false}};$('callNow').onclick=async()=>{if(!c.opted_in||!c.phone)return toast('A saved number and customer opt-in are required.');if(!confirm(`Call ${c.customer_name} at ${c.phone} now? This uses Sarvam credits.`))return;try{const result=await api(`/api/calls/${encodeURIComponent(id)}`,{method:'POST',body:JSON.stringify({recipient_confirmed_opt_in:true,merchant_authorized:true})});toast(`Sarvam accepted the immediate call. Attempt: ${result.call_id}`);loadCalls()}catch(e){toast(e.message)}}}
async function loadCalls(){try{const [calls,report]=await Promise.all([api('/api/calls'),api('/api/sarvam/results')]);const queued=calls.map(x=>`<div class="call-row"><span>Queued Â· ${esc(x.cart_id)} Â· ${new Date(x.created_at).toLocaleString()}</span><b>${esc(x.status)} Â· ${esc(x.provider_call_id||'')}</b></div>`);const outcomes=(report.results||[]).map(x=>`<div class="call-row"><span>${esc(x.received_at)} Â· ${esc(x.user_identifier||'Customer')}</span><b>${esc(x.sale_status||x.connectivity_status||'Call result')} Â· ${esc(x.call_summary||'No summary returned')}</b></div>`);$('callRows').innerHTML=[...outcomes,...queued].join('')||'No calls or results yet. Results appear here after Sarvam posts to the webhook.'}catch(e){$('callRows').textContent=e.message}}
$('cartForm').onsubmit=async e=>{e.preventDefault();const f=new FormData(e.currentTarget);const data=Object.fromEntries(f.entries());data.cart_value=Number(data.cart_value);try{const result=await api('/api/carts',{method:'POST',body:JSON.stringify(data)});e.currentTarget.reset();$('cartFormStatus').textContent=`Saved ${result.cart_id}. Consent is off until explicitly confirmed.`;await loadCarts()}catch(err){$('cartFormStatus').textContent=err.message}};
document.getElementById('callCartNow').onclick=async()=>{
  const form=document.getElementById('cartForm');
  if(!form.reportValidity())return;
  let rawPhone = form.elements.phone_e164.value.trim().replace(/[\s-]/g, '');
  if (!rawPhone.startsWith('+')) {
    if (rawPhone.length === 10) rawPhone = '+91' + rawPhone;
    else if (rawPhone.length === 12 && rawPhone.startsWith('91')) rawPhone = '+' + rawPhone;
  }
  form.elements.phone_e164.value = rawPhone;
  document.getElementById('instantConsent').checked = true;
  const data=Object.fromEntries(new FormData(form).entries());
  data.cart_value=Number(data.cart_value);
  data.customer_consented=true;
  data.phone_e164=rawPhone;
  try{
    document.getElementById('cartFormStatus').textContent='Initiating call via Sarvam AI Voice Agent...';
    const result=await api('/api/call-now',{method:'POST',body:JSON.stringify(data)});
    document.getElementById('cartFormStatus').textContent=`Call initiated! Attempt ID: ${result.call_id}`;
    toast(`Calling ${rawPhone}...`);
    form.reset();
    loadCarts();
    loadCalls();
  }catch(error){
    document.getElementById('cartFormStatus').textContent=`Call error: ${error.message}`;
    toast(error.message);
  }
};
document.getElementById('fillDemoCart').onclick=()=>{const f=document.getElementById('cartForm');f.elements.customer_name.value='Demo Customer';f.elements.product_name.value='Indigo cotton kurta · Size M';f.elements.cart_value.value='1499';f.elements.discount_offer.value='DEMO10: 10% off, ₹150 discount';f.elements.past_purchases.value='';f.elements.details.value='100% cotton; Indigo; Size M';f.elements.phone_e164.focus();document.getElementById('cartFormStatus').textContent='Example filled. Add an agreed phone number; this example has no consent.'};
$('refreshSignals').onclick=loadDemand;$('refreshCarts').onclick=loadCarts;$('refreshCalls').onclick=loadCalls;health();loadDemand();
