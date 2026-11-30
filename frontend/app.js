const API = 'https://demand-echo-webhook.onrender.com';
const $ = id => document.getElementById(id);

let carts = [];
let recognition = null;
let voiceControlOn = true;
let isRecordingUtterance = false;
let currentSpeechBuffer = [];
let weeklyAudioBrief = "";

function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 3200);
}

async function api(path, options = {}) {
  let r;
  try {
    r = await fetch(API + path, {
      headers: { 'Content-Type': 'application/json' },
      ...options
    });
  } catch {
    throw new Error(`Cannot reach DemandEcho server at ${API}. Check backend deployment.`);
  }
  let data = {};
  try { data = await r.json(); } catch {}
  if (!r.ok) throw new Error(data.detail || `API error ${r.status}`);
  return data;
}

function esc(x) {
  return String(x ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

async function checkHealth() {
  try {
    const h = await api('/api/health');
    $('apiStatus').textContent = h.instant_calls_enabled && h.sarvam_configured
      ? 'Sarvam Voice Ready · Online'
      : h.sarvam_configured
      ? 'Backend Online · Calls Paused'
      : 'Backend Online · Setup Needed';
    $('apiStatus').className = 'status ' + (h.ok ? 'ok' : '');
  } catch {
    $('apiStatus').textContent = 'Backend Offline';
    $('apiStatus').className = 'status bad';
  }
}

// Navigation Tabs
document.querySelectorAll('.nav').forEach(b => {
  b.onclick = () => {
    document.querySelectorAll('.nav').forEach(x => x.classList.toggle('active', x === b));
    document.querySelectorAll('.view').forEach(x => x.classList.toggle('show', x.id === b.dataset.view));

    if (b.dataset.view === 'signals') {
      $('pageEyebrow').textContent = 'HANDS-FREE IN-STORE INTELLIGENCE';
      $('pageTitle').textContent = 'In-Store Counter Intelligence';
      $('pageSub').textContent = 'Hands-free voice assistant captures missing stock and unfulfilled customer requests.';
      loadDemand();
    } else if (b.dataset.view === 'recovery') {
      $('pageEyebrow').textContent = 'VOICE-LED CART RECOVERY';
      $('pageTitle').textContent = 'Outbound Sales Recovery & Inquiries';
      $('pageSub').textContent = 'The AI Voice Agent places a polite live call to abandoned cart customers to recover sales.';
      loadCarts();
      loadCalls();
    } else if (b.dataset.view === 'reports') {
      $('pageEyebrow').textContent = 'EXECUTIVE DASHBOARD · WEEKLY SUMMARY';
      $('pageTitle').textContent = 'Weekly Demand Analytics & Restock Action Plan';
      $('pageSub').textContent = 'Aggregated weekly in-store inventory gaps and outbound voice recovery sales.';
      loadWeeklyReport();
    } else if (b.dataset.view === 'vault') {
      $('pageEyebrow').textContent = 'AUDIT TRAIL · LOCAL & SARVAM CLOUD';
      $('pageTitle').textContent = 'Store Intelligence Data Vault';
      $('pageSub').textContent = 'Inspectable storage of all counter voice notes and Sarvam AI call outcomes.';
      loadVault();
    }
  };
});

// Hands-Free Voice Engine (Zero-Touch)
function initHandsFreeVoice() {
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Speech) {
    $('speechState').textContent = 'Browser speech recognition not supported. Use Chrome or Edge.';
    return;
  }
  recognition = new Speech();
  recognition.lang = $('locale').value;
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  recognition.onresult = event => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const text = event.results[i][0].transcript.trim();
      if (!event.results[i].isFinal) {
        interim += text;
        continue;
      }
      const cmd = text.toLowerCase().replace(/[.,!?]/g, ' ').trim();

      // Trigger: "Start recording" or "Start"
      if (/\b(start recording|begin recording|start)\b/.test(cmd)) {
        isRecordingUtterance = true;
        currentSpeechBuffer = [];
        $('voiceIndicator').className = 'voice-pulse recording';
        $('recordingBadge').textContent = '🔴 RECORDING IN-STORE TALK…';
        $('recordingBadge').className = 'tag critical';
        $('voiceStatusText').textContent = 'Recording active conversation…';
        $('speechState').textContent = 'Listening to shopkeeper & customer… Say “Stop recording” when finished.';
        continue;
      }

      // Trigger: "Stop recording" or "Stop"
      if (/\b(stop recording|finish recording|stop)\b/.test(cmd)) {
        if (isRecordingUtterance && currentSpeechBuffer.length > 0) {
          saveCapturedUtterance(currentSpeechBuffer.join(' '));
        }
        isRecordingUtterance = false;
        $('voiceIndicator').className = 'voice-pulse';
        $('recordingBadge').textContent = 'LISTENING FOR VOICE COMMAND';
        $('recordingBadge').className = 'tag pale';
        $('voiceStatusText').textContent = 'Hands-Free Assistant Active';
        $('speechState').textContent = 'Conversation captured and saved. Listening for “start recording”…';
        continue;
      }

      // Inside recording state
      if (isRecordingUtterance && text.length > 3) {
        currentSpeechBuffer.push(text);
        $('demandText').value = currentSpeechBuffer.join(' ');
      }
    }
    if (interim && isRecordingUtterance) {
      $('speechState').textContent = `Transcribing live… ${interim}`;
    }
  };

  recognition.onerror = event => {
    if (event.error !== 'no-speech' && event.error !== 'aborted') {
      $('speechState').textContent = `Voice listener standby (${event.error})…`;
    }
  };

  recognition.onend = () => {
    recognition = null;
    if (voiceControlOn) {
      setTimeout(() => { if (voiceControlOn) initHandsFreeVoice(); }, 300);
    }
  };

  try { recognition.start(); } catch {}
}

async function saveCapturedUtterance(text) {
  const utterance = text.trim();
  if (utterance.length < 5) return;
  try {
    const saved = await api('/api/demand', {
      method: 'POST',
      body: JSON.stringify({ utterance })
    });
    toast(`Demand captured: ${saved.product} (${saved.people} shoppers)`);
    $('demandText').value = '';
    await loadDemand();
  } catch (err) {
    toast(`Could not save signal: ${err.message}`);
  }
}

$('toggleVoiceControl').onclick = () => {
  voiceControlOn = !voiceControlOn;
  if (voiceControlOn) {
    $('toggleVoiceControl').textContent = '🎤 Microphone On';
    $('voiceStatusText').textContent = 'Hands-Free Assistant Active';
    $('speechState').textContent = 'Microphone enabled. Say “Start recording” to begin.';
    initHandsFreeVoice();
  } else {
    $('toggleVoiceControl').textContent = '🔇 Microphone Muted';
    $('voiceStatusText').textContent = 'Microphone Muted';
    $('speechState').textContent = 'Voice control is paused.';
    if (recognition) recognition.stop();
  }
};

$('saveDemandManual').onclick = () => {
  const text = $('demandText').value.trim();
  if (!text) return toast('Please speak or type a customer demand request first.');
  saveCapturedUtterance(text);
};

// Quick Demo Chips
document.querySelectorAll('[data-example]').forEach(b => {
  b.onclick = () => {
    $('demandText').value = b.dataset.example;
    saveCapturedUtterance(b.dataset.example);
  };
});

// Demand Memory Loading
async function loadDemand() {
  try {
    const d = await api('/api/demand/summary');
    $('peopleCount').textContent = d.people;
    $('signalCount').textContent = d.signals.length;
    const top = d.products[0];
    $('topProduct').textContent = top ? top.product : '—';
    $('topCount').textContent = top ? `${top.people} shoppers · ${new Date(top.last_seen).toLocaleDateString()}` : 'no signals yet';
    $('reportPeople').textContent = d.people;

    if (top) {
      $('reportTitle').textContent = `${top.product} is your largest inventory deficit.`;
      $('reportText').textContent = `${top.people} customer requests went unmet. Review supplier reorder batch before tomorrow.`;
    }

    const rows = d.signals.map(s => `<tr>
      <td><b>${esc(s.product)}</b></td>
      <td><span class="tag pale">${s.people} shoppers</span></td>
      <td>${esc(s.requested_quantity || 'Not specified')}</td>
      <td>${esc(s.preference || 'Standard')}</td>
      <td>${esc(s.location || 'Counter')}</td>
      <td>${new Date(s.captured_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
    </tr>`).join('');
    $('demandRows').innerHTML = rows || '<tr><td class="empty" colspan="6">No unmet signals recorded yet. Speak a note above.</td></tr>';
  } catch (e) {
    $('demandRows').innerHTML = `<tr><td class="empty" colspan="6">${esc(e.message)}</td></tr>`;
  }
}

$('readBrief').onclick = async () => {
  try {
    const d = await api('/api/demand/summary');
    const top = d.products[0];
    const text = top
      ? `Today, ${d.people} customer requests went unmet in store. ${top.product} was the most requested item, with ${top.people} customer inquiries.`
      : 'No unmet requests have been recorded today.';
    const u = new SpeechSynthesisUtterance(text);
    u.lang = $('locale').value;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
    toast('Playing Daily Audio Brief…');
  } catch (e) {
    toast(e.message);
  }
};

$('refreshSignals').onclick = loadDemand;

// VIEW 2: Cart Recovery & Live Outbound Calling
async function loadCarts() {
  try {
    carts = await api('/api/carts');
    $('cartRows').innerHTML = carts.map(c => `<tr>
      <td><b>${esc(c.customer_name)}</b></td>
      <td>${esc(c.product)}</td>
      <td>₹${Number(c.price).toLocaleString('en-IN')}</td>
      <td>${c.opted_in ? '<span class="tag">OPTED IN</span>' : '<span class="tag gold">CONSENT REQUIRED</span>'}</td>
      <td><span class="tag ${c.status === 'abandoned' ? 'high' : 'pale'}">${esc(c.status)}</span></td>
      <td>
        <button class="button secondary select-cart" data-id="${esc(c.id)}" style="padding:6px 10px;font-size:11px;">
          Review & Dial ↗
        </button>
      </td>
    </tr>`).join('') || '<tr><td colspan="6" class="empty">No carts in recovery queue.</td></tr>';

    document.querySelectorAll('.select-cart').forEach(b => {
      b.onclick = () => {
        const cart = carts.find(x => x.id === b.dataset.id);
        if (cart) {
          const f = $('cartForm');
          f.elements.customer_name.value = cart.customer_name;
          f.elements.phone_e164.value = cart.phone;
          f.elements.product_name.value = cart.product;
          f.elements.cart_value.value = cart.price;
          f.elements.discount_offer.value = cart.approved_offer || '10% off';
          f.elements.details.value = cart.details || '';
          f.elements.phone_e164.focus();
          toast(`Loaded ${cart.customer_name}'s cart details into dialer.`);
        }
      };
    });
  } catch (e) {
    $('cartRows').innerHTML = `<tr><td colspan="6" class="empty">${esc(e.message)}</td></tr>`;
  }
}

async function loadCalls() {
  try {
    const [calls, report] = await Promise.all([api('/api/calls'), api('/api/sarvam/results')]);
    const outcomes = (report.results || []).map(x => `<div class="call-row">
      <span>${esc(x.received_at ? new Date(x.received_at).toLocaleTimeString() : 'Recent')} · ${esc(x.user_identifier || 'Customer')}</span>
      <b>${esc(x.sale_status || x.connectivity_status || 'Call finished')} · ${esc(x.call_summary || x.grievance_note || 'Disposition logged')}</b>
    </div>`);
    const queued = calls.map(x => `<div class="call-row">
      <span>Queued · ${esc(x.cart_id)} · ${new Date(x.created_at).toLocaleTimeString()}</span>
      <b>${esc(x.status)} · ID: ${esc(x.provider_call_id || '')}</b>
    </div>`);

    $('callRows').innerHTML = [...outcomes, ...queued].join('') || 'No calls recorded yet. Place a call above.';
  } catch (e) {
    $('callRows').textContent = e.message;
  }
}

$('fillDemoCart').onclick = () => {
  const f = $('cartForm');
  f.elements.customer_name.value = 'Asha Kumar';
  f.elements.product_name.value = 'Indigo cotton kurta · Size M';
  f.elements.cart_value.value = '1499';
  f.elements.discount_offer.value = 'DEMO10: 10% off, ₹150 discount';
  f.elements.past_purchases.value = '2 orders in last 6 months';
  f.elements.details.value = '100% cotton; Indigo; Size M';
  f.elements.phone_e164.focus();
  $('cartFormStatus').textContent = 'Example loaded. Enter phone number to call.';
};

$('callCartNow').onclick = async () => {
  const form = $('cartForm');
  if (!form.reportValidity()) return;

  let rawPhone = form.elements.phone_e164.value.trim().replace(/[\s-]/g, '');
  if (!rawPhone.startsWith('+')) {
    if (rawPhone.length === 10) rawPhone = '+91' + rawPhone;
    else if (rawPhone.length === 12 && rawPhone.startsWith('91')) rawPhone = '+' + rawPhone;
  }
  form.elements.phone_e164.value = rawPhone;
  $('instantConsent').checked = true;

  const data = Object.fromEntries(new FormData(form).entries());
  data.cart_value = Number(data.cart_value);
  data.customer_consented = true;
  data.phone_e164 = rawPhone;

  try {
    $('cartFormStatus').textContent = 'Dialing via Sarvam AI Voice Agent…';
    const result = await api('/api/call-now', {
      method: 'POST',
      body: JSON.stringify(data)
    });
    $('cartFormStatus').textContent = `Call initiated! Sarvam Attempt ID: ${result.call_id}`;
    toast(`Calling ${rawPhone} now…`);
    await loadCarts();
    await loadCalls();
  } catch (error) {
    $('cartFormStatus').textContent = `Call error: ${error.message}`;
    toast(error.message);
  }
};

$('cartForm').onsubmit = async e => {
  e.preventDefault();
  const f = new FormData(e.currentTarget);
  const data = Object.fromEntries(f.entries());
  data.cart_value = Number(data.cart_value);
  try {
    const res = await api('/api/carts', { method: 'POST', body: JSON.stringify(data) });
    e.currentTarget.reset();
    $('cartFormStatus').textContent = `Saved ${res.cart_id} to queue.`;
    await loadCarts();
  } catch (err) {
    $('cartFormStatus').textContent = err.message;
  }
};

$('refreshCarts').onclick = loadCarts;
$('refreshCalls').onclick = loadCalls;

// VIEW 3: Weekly Executive Intelligence & Visual Charts
async function loadWeeklyReport() {
  try {
    const data = await api('/api/reports/weekly');
    $('weeklyUnmetCount').textContent = data.kpis.unmet_customers;
    $('weeklyMissingSKUs').textContent = data.kpis.missing_products;
    $('weeklyLostRev').textContent = '₹' + data.kpis.est_lost_revenue.toLocaleString('en-IN');
    $('weeklyRecoveredRev').textContent = '₹' + data.kpis.recovered_revenue.toLocaleString('en-IN');
    weeklyAudioBrief = data.audio_brief;

    // Render Bar Chart (Top 5 Missing In-Store Products)
    const maxVal = Math.max(...data.top_chart.map(x => x.unmet_count), 1);
    const barsHtml = data.top_chart.map(item => {
      const pct = Math.round((item.unmet_count / maxVal) * 100);
      return `<div class="bar-row">
        <div class="bar-meta">
          <span>${esc(item.product)}</span>
          <span><b>${item.unmet_count} shoppers</b> <span style="color:#b91c1c;margin-left:6px;">₹${item.lost_value.toLocaleString('en-IN')} lost</span></span>
        </div>
        <div class="bar-track">
          <div class="bar-fill" style="width:${pct}%;"></div>
        </div>
      </div>`;
    }).join('');
    $('barChartContainer').innerHTML = barsHtml || '<p class="empty">No chart data yet.</p>';

    // Render Donut/Chips Breakdown
    const objHtml = data.objections.map(o => `<div class="donut-chip">
      <b>${o.percentage}%</b>
      <span>${esc(o.reason)}</span>
      <div style="font-size:10px;color:var(--muted);margin-top:2px;">${o.count} requests</div>
    </div>`).join('');
    $('objectionsContainer').innerHTML = objHtml;

    // Render Reorder Action Plan
    const reorderRows = data.reorder_plan.map(r => `<tr>
      <td><span class="tag ${r.priority === 'Critical' ? 'critical' : r.priority === 'High' ? 'high' : 'medium'}">${r.priority}</span></td>
      <td><b>${esc(r.product)}</b></td>
      <td>${r.unmet_requests} shoppers</td>
      <td><b style="color:#14532d;">${r.recommended_batch} units</b></td>
      <td>${esc(r.notes)}</td>
    </tr>`).join('');
    $('reorderPlanRows').innerHTML = reorderRows || '<tr><td colspan="5" class="empty">No restocking items needed.</td></tr>';
  } catch (e) {
    toast(e.message);
  }
}

$('btnPlayWeeklyAudio').onclick = () => {
  if (!weeklyAudioBrief) return toast('Weekly report is still loading…');
  const u = new SpeechSynthesisUtterance(weeklyAudioBrief);
  u.lang = $('locale').value;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
  toast('Playing Weekly Audio Brief…');
};

$('btnPrintWeeklyPDF').onclick = () => window.print();
$('btnRefreshWeekly').onclick = loadWeeklyReport;

// VIEW 4: Data Vault & Audit Trail
async function loadVault() {
  try {
    const v = await api('/api/vault');
    $('vaultDemandRows').innerHTML = v.counter_signals.map(s => `<tr>
      <td>#${s.id}</td>
      <td><b>${esc(s.product)}</b></td>
      <td>${s.people}</td>
      <td>${esc(s.preference || 'Standard')}</td>
      <td>${new Date(s.captured_at).toLocaleString()}</td>
    </tr>`).join('') || '<tr><td colspan="5" class="empty">No records.</td></tr>';

    $('vaultCallRows').innerHTML = (v.webhook_results || []).map(w => `<tr>
      <td>${new Date(w.received_at).toLocaleTimeString()}</td>
      <td><b>${esc(w.user_identifier || 'Customer')}</b><br><small>${esc(w.user_phone_number || '')}</small></td>
      <td><span class="tag ${w.connectivity_status === 'answered' ? 'pale' : 'high'}">${esc(w.connectivity_status || 'completed')}</span></td>
      <td>${esc(w.call_summary || w.grievance_note || 'Completed')}</td>
    </tr>`).join('') || '<tr><td colspan="4" class="empty">No call results yet. Place a call from Cart Recovery.</td></tr>';
  } catch (e) {
    toast(e.message);
  }
}

$('refreshVault').onclick = loadVault;

// Boot
checkHealth();
loadDemand();
initHandsFreeVoice();
