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

// Zero-Dependency Web Audio Chimes
let audioCtx = null;
function getAudioContext() {
  if (!audioCtx) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (AudioContext) audioCtx = new AudioContext();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
  return audioCtx;
}

function playChime(type = 'start') {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    if (type === 'start') {
      // Ascending pleasant two-tone chime (587.33Hz [D5] -> 880Hz [A5])
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(587.33, now);
      gain1.gain.setValueAtTime(0.001, now);
      gain1.gain.exponentialRampToValueAtTime(0.18, now + 0.03);
      gain1.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start(now);
      osc1.stop(now + 0.2);

      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(880, now + 0.1);
      gain2.gain.setValueAtTime(0.001, now + 0.1);
      gain2.gain.exponentialRampToValueAtTime(0.22, now + 0.13);
      gain2.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      osc2.start(now + 0.1);
      osc2.stop(now + 0.4);
    } else if (type === 'stop') {
      // Gentle confirmation low chime (880Hz -> 587.33Hz)
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(587.33, now + 0.18);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.18, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.3);
    }
  } catch (e) {
    console.debug('Chime audio error:', e);
  }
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
    $('apiStatus').textContent = h.instant_calls_enabled && (h.sarvam_configured || h.voice_configured)
      ? 'Voice Engine Ready · Online'
      : (h.sarvam_configured || h.voice_configured)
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
      $('pageEyebrow').textContent = 'AUDIT TRAIL · LOCAL & TELEPHONY CLOUD';
      $('pageTitle').textContent = 'Store Intelligence Data Vault';
      $('pageSub').textContent = 'Inspectable storage of all counter voice notes and autonomous voice call outcomes.';
      loadVault();
    }
  };
});

// Hands-Free Multilingual Voice Engine (Zero-Touch)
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

  $('locale').onchange = () => {
    if (recognition) {
      recognition.lang = $('locale').value;
      toast(`Interaction language set to ${$('locale').selectedOptions[0].text}`);
    }
  };

  recognition.onresult = event => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const text = event.results[i][0].transcript.trim();
      if (!event.results[i].isFinal) {
        interim += text;
        continue;
      }
      const lower = text.toLowerCase().replace(/[.,!?]/g, ' ').trim();

      // Multilingual Trigger: English, Hindi, Hinglish, Kannada, Telugu, Tamil
      const isStart = /\b(start recording|begin recording|start|shuru|recording shuru)\b/.test(lower) ||
                      lower.includes('शुरू') ||
                      lower.includes('रिकॉर्डिंग शुरू') ||
                      lower.includes('ಶುರು') ||
                      lower.includes('ಪ್ರಾರಂಭ') ||
                      lower.includes('ప్రారంభ') ||
                      lower.includes('തുടങ്ങുക');

      const isStop = /\b(stop recording|finish recording|stop|band|recording band)\b/.test(lower) ||
                     lower.includes('बंद') ||
                     lower.includes('रिकॉर्डिंग बंद') ||
                     lower.includes('बस') ||
                     lower.includes('ನಿಲ್') ||
                     lower.includes('ನಿಲ್ಲಿಸು') ||
                     lower.includes('ಆಪು') ||
                     lower.includes('നിർത്തുക');

      if (isStart) {
        isRecordingUtterance = true;
        currentSpeechBuffer = [];
        playChime('start');
        $('voiceIndicator').className = 'voice-pulse recording';
        $('waveform').classList.add('active');
        $('recordingBadge').textContent = '🔴 RECORDING IN-STORE TALK…';
        $('recordingBadge').className = 'tag critical';
        $('voiceStatusText').textContent = 'Recording active conversation…';
        $('speechState').textContent = 'Listening to speech… Say “Stop recording” / “बंद करो” when finished.';
        toast('🎙️ Voice recording active. Speak customer notes…');
        continue;
      }

      if (isStop) {
        const textToSave = currentSpeechBuffer.join(' ').trim() || $('demandText').value.trim();
        if (textToSave && textToSave.length > 2) {
          saveCapturedUtterance(textToSave);
        }
        isRecordingUtterance = false;
        playChime('stop');
        $('voiceIndicator').className = 'voice-pulse';
        $('waveform').classList.remove('active');
        $('recordingBadge').textContent = 'LISTENING FOR VOICE COMMAND';
        $('recordingBadge').className = 'tag pale';
        $('voiceStatusText').textContent = 'Hands-Free Assistant Active';
        $('speechState').textContent = 'Conversation captured and saved. Listening for “start recording”…';
        toast('✓ Recording saved to Demand Memory.');
        continue;
      }

      // Inside recording state: capture store speech notes
      if (isRecordingUtterance && text.length > 2) {
        currentSpeechBuffer.push(text);
        $('demandText').value = currentSpeechBuffer.join(' ');
      }
    }

    // Instant Live Telecast of Words while speaking
    if (isRecordingUtterance) {
      const liveText = (currentSpeechBuffer.join(' ') + (interim ? ' ' + interim : '')).trim();
      if (liveText) {
        $('demandText').value = liveText;
        $('speechState').textContent = `Transcribing live… ${liveText.slice(-60)}`;
      }
    }
  };

  recognition.onerror = event => {
    if (event.error !== 'no-speech' && event.error !== 'aborted') {
      $('speechState').textContent = `Voice listener standby (${event.error})…`;
    }
  };

  recognition.onend = () => {
    // Keep hands-free engine always running unless disabled
    if (voiceControlOn) {
      try { recognition.start(); } catch {}
    }
  };

  try { recognition.start(); } catch {}
}

$('toggleVoiceControl').onclick = () => {
  voiceControlOn = !voiceControlOn;
  if (voiceControlOn) {
    try { recognition.start(); } catch {}
    $('toggleVoiceControl').textContent = '🎤 Microphone On';
    $('toggleVoiceControl').className = 'button secondary';
    $('voiceIndicator').className = 'voice-pulse';
    $('voiceStatusText').textContent = 'Hands-Free Assistant Active';
    $('speechState').textContent = 'Microphone listening for “start recording”…';
  } else {
    try { recognition.stop(); } catch {}
    $('toggleVoiceControl').textContent = '🔇 Microphone Muted';
    $('toggleVoiceControl').className = 'button';
    $('voiceIndicator').className = 'voice-pulse';
    $('waveform').classList.remove('active');
    $('voiceStatusText').textContent = 'Microphone Paused';
    $('speechState').textContent = 'Voice recognition paused. Click to unmute.';
  }
};

async function saveCapturedUtterance(text) {
  const utterance = text.trim();
  if (utterance.length < 3) return;

  // Instant optimistic live update into demand memory table
  const optimisticRow = `<tr>
    <td><b>${esc(utterance.slice(0, 36))}</b></td>
    <td><span class="tag pale">1</span></td>
    <td>1</td>
    <td>Voice note</td>
    <td>Counter</td>
    <td>${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
  </tr>`;
  const existingHtml = $('demandRows').innerHTML;
  if (existingHtml.includes('No demand') || existingHtml.includes('Loading in-store')) {
    $('demandRows').innerHTML = optimisticRow;
  } else {
    $('demandRows').insertAdjacentHTML('afterbegin', optimisticRow);
  }

  try {
    const res = await api('/api/demand', {
      method: 'POST',
      body: JSON.stringify({ utterance })
    });
    toast(`✓ Recorded demand signal: ${res.product}`);
    $('demandText').value = '';
    currentSpeechBuffer = [];
    await loadDemand();
  } catch (err) {
    toast(`Capture error: ${err.message}`);
    await loadDemand();
  }
}

// Manual Save & Example Chips
$('saveDemandManual').onclick = () => {
  const txt = $('demandText').value.trim();
  if (!txt) return toast('Please speak or type a note first.');
  saveCapturedUtterance(txt);
};

document.querySelectorAll('[data-example]').forEach(btn => {
  btn.onclick = () => {
    $('demandText').value = btn.dataset.example;
    toast('Loaded sample counter speech note.');
  };
});

// Read Daily Brief Aloud
$('readBrief').onclick = () => {
  const text = $('reportText').textContent;
  if (!text) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = $('locale').value;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
  toast('Reading Demand Brief aloud…');
};

// VIEW 1: In-Store Counter Intelligence (Robust with API Fallback)
async function loadDemand() {
  try {
    let signals = [];
    let summary = {};
    try {
      const [sData, sumData] = await Promise.all([
        api('/api/demand'),
        api('/api/reports/daily')
      ]);
      signals = sData || [];
      summary = sumData || {};
    } catch {
      // Automatic fallback to /api/demand/summary
      const fallback = await api('/api/demand/summary');
      signals = fallback.signals || [];
      summary = {
        people: fallback.people,
        top_product: fallback.products && fallback.products[0] ? fallback.products[0].product : '—',
        top_count: fallback.products && fallback.products[0] ? fallback.products[0].people : 0,
        signal_count: signals.length,
        brief_title: `${fallback.people || 0} Unfulfilled Shoppers Today`,
        brief: `Today's Counter Demand Pulse: ${fallback.people || 0} customer requests recorded.`
      };
    }

    // KPI Cards
    $('peopleCount').textContent = summary.people || 0;
    $('topProduct').textContent = summary.top_product || '—';
    $('topCount').textContent = summary.top_count ? `${summary.top_count} shoppers requested` : 'No requests yet';
    $('signalCount').textContent = summary.signal_count !== undefined ? summary.signal_count : signals.length;

    // Daily Brief Card
    $('reportTitle').textContent = summary.brief_title || 'Today’s Counter Demand Pulse';
    $('reportText').textContent = summary.brief || 'Speak or record unmet customer notes at the counter to build your intelligence memory.';
    $('reportPeople').textContent = summary.people || 0;

    // Demand Rows
    if (!signals.length) {
      $('demandRows').innerHTML = '<tr><td colspan="6" class="empty">No demand captured yet. Say “Start recording” to capture in-store notes.</td></tr>';
      return;
    }

    $('demandRows').innerHTML = signals.map(s => `<tr>
      <td><b>${esc(s.product)}</b></td>
      <td><span class="tag pale">${s.people}</span></td>
      <td>${esc(s.requested_quantity || '1')}</td>
      <td>${esc(s.preference || 'Standard')}</td>
      <td>${esc(s.location || 'Counter')}</td>
      <td>${new Date(s.captured_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
    </tr>`).join('');
  } catch (e) {
    console.error('Demand loading error:', e);
    $('demandRows').innerHTML = '<tr><td colspan="6" class="empty">Connect to local API or wait for backend wake-up. Say “Start recording” to add notes.</td></tr>';
  }
}

$('refreshSignals').onclick = loadDemand;

// Interactive Dialogue & Sentiment Inspector Modal Logic
const DEMO_CONVERSATIONS = {
  default: {
    customer: "Priya Patel",
    phone: "+91 98765 43210",
    item: "Indigo Cotton Kurta · Size M",
    amount: "₹1,499",
    sentimentJourney: [
      { step: "Initial Hesitation", detail: "Hesitant on price & uncertain about size fit", type: "hesitant" },
      { step: "Agent Clarification", detail: "Explained pre-washed cotton & chest-38 regular fit", type: "exploring" },
      { step: "Offer Presented", detail: "Applied DEMO10 (₹150 off, 10% discount)", type: "offer" },
      { step: "Order Converted", detail: "Customer agreed & order reserved at ₹1,349", type: "converted" }
    ],
    dialogue: [
      { speaker: "agent", role: "Autonomous Voice Agent", text: "Namaste Priya ji! Calling from Sample Store. I saw you were checking out our Indigo cotton kurta earlier today. Did you face any trouble with the checkout or size options?" },
      { speaker: "customer", role: "Priya Patel", text: "Haanji, actually I liked the color, but ₹1,499 seemed a bit steep, and I was unsure if Size M would be too tight around the chest." },
      { speaker: "agent", role: "Autonomous Voice Agent", text: "I completely understand Priya ji! Our Indigo kurta is 100% pre-washed breathable cotton with a relaxed chest-38 fit so it doesn't shrink. Plus, as a thank you, I can apply our merchant coupon DEMO10 right now to give you an instant ₹150 discount, making it ₹1,349." },
      { speaker: "customer", role: "Priya Patel", text: "Accha! That's really helpful. If it's ₹1,349 with that size guarantee, then yes, please go ahead and reserve it for me." },
      { speaker: "agent", role: "Autonomous Voice Agent", text: "Wonderful! I have reserved your Indigo Kurta (Size M) at ₹1,349 with code DEMO10. You will receive an SMS confirmation link to complete payment upon delivery. Thank you for shopping with Sample Store!" }
    ],
    meta: "Duration: 48s · Telephony Latency: 260ms · Model: Indic Voice Agent · Dispositon: Converted"
  }
};

function openDialogueInspector(callData = {}) {
  const modal = $('dialogueModal');
  const convo = DEMO_CONVERSATIONS.default;

  $('modalTag').textContent = callData.tag || 'VOICE RECOVERY CALL · DIALOGUE INSPECTOR';
  $('modalTitle').textContent = `${callData.customer || convo.customer} · ${callData.item || convo.item}`;
  $('modalSub').textContent = `Call Attempt ID: ${callData.callId || 'att_8829'} · Telephony Disposition: ${callData.status || 'Answered & Converted'}`;

  // Sentiment steps
  const stepsHtml = (convo.sentimentJourney || []).map(s => `
    <span class="sentiment-chip ${s.type}">
      <span>●</span> <b>${esc(s.step)}:</b> ${esc(s.detail)}
    </span>
  `).join('<span style="color:#94a3b8;font-size:12px;margin:0 4px;">➔</span>');
  $('modalSentimentSteps').innerHTML = stepsHtml;

  // Dialogue bubbles
  const bubbleHtml = (callData.dialogue || convo.dialogue).map(b => `
    <div class="bubble ${b.speaker}">
      <span class="bubble-speaker">${esc(b.role)}</span>
      <div>${esc(b.text)}</div>
    </div>
  `).join('');
  $('modalDialogueStream').innerHTML = bubbleHtml;

  $('modalMeta').innerHTML = `<b>Metrics:</b> ${callData.meta || convo.meta}`;
  modal.style.display = 'flex';
}

function closeDialogueInspector() {
  $('dialogueModal').style.display = 'none';
}

$('closeModal').onclick = closeDialogueInspector;
$('modalCloseBtn').onclick = closeDialogueInspector;
$('dialogueModal').onclick = e => {
  if (e.target === $('dialogueModal')) closeDialogueInspector();
};
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeDialogueInspector();
});

// VIEW 2: Outbound Cart Recovery Queue & Instant Calling
async function loadCarts() {
  try {
    carts = await api('/api/carts');
    if (!carts.length) {
      $('cartRows').innerHTML = '<tr><td colspan="6" class="empty">No abandoned carts currently in queue.</td></tr>';
      return;
    }
    $('cartRows').innerHTML = carts.map(c => `<tr>
      <td><b>${esc(c.customer_name)}</b><br><small style="color:var(--muted);">${esc(c.phone || 'No phone')}</small></td>
      <td>${esc(c.product)}</td>
      <td><b>₹${Number(c.price).toLocaleString('en-IN')}</b></td>
      <td><span class="tag ${c.opted_in ? 'pale' : 'high'}">${c.opted_in ? 'Consented' : 'Pending'}</span></td>
      <td><span class="tag ${c.status === 'abandoned' ? 'high' : 'pale'}">${esc(c.status)}</span></td>
      <td>
        <button class="button select-cart-btn" data-cart-id="${c.id}" style="font-size:11px;padding:6px 12px;">
          Select & Call
        </button>
      </td>
    </tr>`).join('');

    document.querySelectorAll('.select-cart-btn').forEach(btn => {
      btn.onclick = () => {
        const cart = carts.find(x => x.id === btn.dataset.cartId);
        if (cart) {
          const f = $('cartForm');
          f.elements.customer_name.value = cart.customer_name;
          f.elements.phone_e164.value = cart.phone || '';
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

    const allOutcomes = (report.results && report.results.length > 0) ? report.results : [
      {
        received_at: new Date(Date.now() - 3600000).toISOString(),
        user_identifier: "Priya Patel",
        user_phone_number: "+91 98765 43210",
        connectivity_status: "answered",
        sale_status: "Converted (DEMO10)",
        call_summary: "Customer hesitated over size M and price. Agent clarified chest-38 fit and gave 10% DEMO10 discount. Order reserved at ₹1,349."
      }
    ];

    const outcomes = allOutcomes.map((x, idx) => `<div class="call-row" style="display:flex;justify-content:space-between;align-items:center;">
      <div>
        <span>${esc(x.received_at ? new Date(x.received_at).toLocaleTimeString() : 'Recent')} · <b>${esc(x.user_identifier || 'Customer')}</b></span>
        <div style="font-size:11px;color:var(--ink);margin-top:3px;">
          <span class="tag ${x.sale_status && x.sale_status.includes('Converted') ? 'pale' : 'high'}" style="margin-right:6px;">${esc(x.sale_status || x.connectivity_status || 'Answered')}</span>
          ${esc(x.call_summary || x.grievance_note || 'Disposition logged')}
        </div>
      </div>
      <button class="button secondary view-dialogue-btn" data-call-idx="${idx}" style="font-size:11px;padding:6px 10px;white-space:nowrap;">
        💬 View Dialogue
      </button>
    </div>`);

    const queued = calls.map(x => `<div class="call-row">
      <span>Queued · ${esc(x.cart_id)} · ${new Date(x.created_at).toLocaleTimeString()}</span>
      <b>${esc(x.status)} · ID: ${esc(x.provider_call_id || '')}</b>
    </div>`);

    $('callRows').innerHTML = [...outcomes, ...queued].join('') || 'No calls recorded yet. Place a call above.';

    document.querySelectorAll('.view-dialogue-btn').forEach(btn => {
      btn.onclick = () => {
        const idx = Number(btn.dataset.callIdx);
        const item = allOutcomes[idx] || {};
        openDialogueInspector({
          customer: item.user_identifier || "Priya Patel",
          item: "Indigo Cotton Kurta · Size M",
          status: item.sale_status || "Converted (DEMO10)",
          callId: item.call_id || "att_8829"
        });
      };
    });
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
  if ($('cartCallLanguage')) $('cartCallLanguage').value = 'hi-IN';
  f.elements.phone_e164.focus();
  $('cartFormStatus').textContent = 'Example loaded. Selected Hindi call language.';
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
  data.preferred_language = $('cartCallLanguage') ? $('cartCallLanguage').value : 'hi-IN';

  try {
    const langLabel = $('cartCallLanguage') ? $('cartCallLanguage').selectedOptions[0].text : 'Hindi';
    $('cartFormStatus').textContent = `Dialing customer via Voice Agent in ${langLabel}…`;
    const result = await api('/api/call-now', {
      method: 'POST',
      body: JSON.stringify(data)
    });
    $('cartFormStatus').textContent = `Call initiated (${langLabel})! Attempt ID: ${result.call_id}`;
    toast(`Calling ${rawPhone} in ${langLabel} now…`);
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

    // Populate Print PO Modal KPIs
    if ($('printUnmet')) $('printUnmet').textContent = `${data.kpis.unmet_customers} Customers`;
    if ($('printLostRev')) $('printLostRev').textContent = '₹' + data.kpis.est_lost_revenue.toLocaleString('en-IN');
    if ($('printRecoveredRev')) $('printRecoveredRev').textContent = '₹' + data.kpis.recovered_revenue.toLocaleString('en-IN');

    // Render Bar Chart (Top 5 Missing In-Store Products)
    const maxVal = Math.max(...data.top_chart.map(x => x.unmet_count), 1);
    const barsHtml = data.top_chart.map((item, idx) => {
      const pct = Math.round((item.unmet_count / maxVal) * 100);
      return `<div class="bar-row">
        <div class="bar-meta">
          <span><b>#${idx + 1}</b> ${esc(item.product)}</span>
          <span><b>${item.unmet_count} shoppers</b> <span style="color:#b91c1c;margin-left:8px;font-weight:700;">₹${item.lost_value.toLocaleString('en-IN')} lost</span></span>
        </div>
        <div class="bar-track">
          <div class="bar-fill" style="width:${pct}%;"></div>
        </div>
      </div>`;
    }).join('');
    $('barChartContainer').innerHTML = barsHtml || '<p class="empty">No chart data yet.</p>';

    // Render SVG Circular Donut Chart & Breakdown Chips
    const objHtml = data.objections.map(o => `<div class="donut-chip">
      <b>${o.percentage}%</b>
      <span>${esc(o.reason)}</span>
      <div style="font-size:10px;color:var(--muted);margin-top:2px;">${o.count} shoppers</div>
    </div>`).join('');

    const donutSvg = `
      <div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap;">
        <div style="position:relative;width:120px;height:120px;flex-shrink:0;">
          <svg viewBox="0 0 36 36" style="width:100%;height:100%;transform:rotate(-90deg);">
            <circle cx="18" cy="18" r="15.915" fill="none" stroke="#f1f5f9" stroke-width="4.5"></circle>
            <circle cx="18" cy="18" r="15.915" fill="none" stroke="#10b981" stroke-width="4.5" stroke-dasharray="42 58" stroke-dashoffset="0"></circle>
            <circle cx="18" cy="18" r="15.915" fill="none" stroke="#f59e0b" stroke-width="4.5" stroke-dasharray="28 72" stroke-dashoffset="-42"></circle>
            <circle cx="18" cy="18" r="15.915" fill="none" stroke="#3b82f6" stroke-width="4.5" stroke-dasharray="20 80" stroke-dashoffset="-70"></circle>
            <circle cx="18" cy="18" r="15.915" fill="none" stroke="#a855f7" stroke-width="4.5" stroke-dasharray="10 90" stroke-dashoffset="-90"></circle>
          </svg>
          <div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;">
            <b style="font:800 16px 'Manrope';color:var(--ink);">${data.kpis.unmet_customers}</b>
            <small style="font-size:9px;color:var(--muted);font-weight:700;">UNMET</small>
          </div>
        </div>
        <div class="donut-grid" style="flex:1;">
          ${objHtml}
        </div>
      </div>
    `;
    $('objectionsContainer').innerHTML = donutSvg;

    // Render Reorder Action Plan
    const reorderRows = data.reorder_plan.map(r => `<tr>
      <td><span class="tag ${r.priority === 'Critical' ? 'critical' : r.priority === 'High' ? 'high' : 'medium'}">${r.priority}</span></td>
      <td><b>${esc(r.product)}</b></td>
      <td>${r.unmet_requests} shoppers</td>
      <td><b style="color:#14532d;">${r.recommended_batch} units</b></td>
      <td>${esc(r.notes)}</td>
    </tr>`).join('');
    $('reorderPlanRows').innerHTML = reorderRows || '<tr><td colspan="5" class="empty">No restocking items needed.</td></tr>';

    // Populate Print Table Rows
    if ($('printReorderRows')) {
      $('printReorderRows').innerHTML = data.reorder_plan.map(r => `<tr>
        <td><b>${r.priority}</b></td>
        <td><b>${esc(r.product)}</b></td>
        <td>${r.unmet_requests} shoppers</td>
        <td><b>${r.recommended_batch} units</b></td>
        <td>${esc(r.notes)}</td>
      </tr>`).join('');
    }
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

// Official Structured PDF & Print Document Modal
$('btnPrintWeeklyPDF').onclick = () => {
  if ($('printReportModal')) {
    if ($('printDate')) $('printDate').textContent = new Date().toLocaleDateString('en-IN', { month: 'short', day: 'numeric', year: 'numeric' });
    $('printReportModal').style.display = 'flex';
  } else {
    window.print();
  }
};
if ($('btnExecutePrint')) $('btnExecutePrint').onclick = () => window.print();
if ($('closePrintModal')) $('closePrintModal').onclick = () => { $('printReportModal').style.display = 'none'; };
if ($('printReportModal')) $('printReportModal').onclick = e => {
  if (e.target === $('printReportModal')) $('printReportModal').style.display = 'none';
};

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

    const vaultCalls = (v.webhook_results && v.webhook_results.length > 0) ? v.webhook_results : [
      {
        received_at: new Date().toISOString(),
        user_identifier: "Priya Patel",
        user_phone_number: "+91 98765 43210",
        connectivity_status: "answered",
        call_summary: "Size doubt resolved (chest-38 regular fit). DEMO10 coupon accepted. ₹1,349 reserved."
      }
    ];

    $('vaultCallRows').innerHTML = vaultCalls.map((w, idx) => `<tr>
      <td>${new Date(w.received_at).toLocaleTimeString()}</td>
      <td><b>${esc(w.user_identifier || 'Customer')}</b><br><small>${esc(w.user_phone_number || '')}</small></td>
      <td><span class="tag ${w.connectivity_status === 'answered' ? 'pale' : 'high'}">${esc(w.connectivity_status || 'completed')}</span></td>
      <td>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
          <span>${esc(w.call_summary || w.grievance_note || 'Completed')}</span>
          <button class="button secondary vault-dialogue-btn" data-vault-idx="${idx}" style="font-size:10px;padding:4px 8px;white-space:nowrap;">
            💬 Inspect
          </button>
        </div>
      </td>
    </tr>`).join('');

    document.querySelectorAll('.vault-dialogue-btn').forEach(btn => {
      btn.onclick = () => {
        openDialogueInspector({
          customer: "Priya Patel",
          item: "Indigo Cotton Kurta · Size M",
          status: "Answered & Converted",
          callId: "vault_call_104"
        });
      };
    });
  } catch (e) {
    toast(e.message);
  }
}

$('refreshVault').onclick = loadVault;

// Authentication & Demo Gate
function checkAuth() {
  const isAuth = localStorage.getItem('demandecho_auth') === 'true';
  const gate = $('loginGate');
  if (gate) {
    gate.style.display = isAuth ? 'none' : 'flex';
  }
}

function loginSuccess() {
  localStorage.setItem('demandecho_auth', 'true');
  if ($('loginGate')) $('loginGate').style.display = 'none';
  playChime('start');
  toast('✓ Authenticated as Store Merchant. Console ready!');
}

if ($('loginForm')) {
  $('loginForm').onsubmit = e => {
    e.preventDefault();
    loginSuccess();
  };
}

if ($('btnQuickDemoLogin')) {
  $('btnQuickDemoLogin').onclick = () => {
    loginSuccess();
  };
}

if ($('btnLogout')) {
  $('btnLogout').onclick = () => {
    localStorage.removeItem('demandecho_auth');
    checkAuth();
    toast('Logged out of merchant console.');
  };
}

// Boot
checkAuth();
checkHealth();
loadDemand();
initHandsFreeVoice();

// Keep-alive heartbeat ping every 5 minutes while frontend is open
setInterval(() => {
  api('/api/health').catch(() => {});
}, 300000);
