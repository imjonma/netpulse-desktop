const $ = (id) => document.getElementById(id);

let lastIp = null;
let latestIpData = null;

function setBadge(el, cls, text) {
  el.className = `badge ${cls}`;
  el.textContent = text;
}

// 结合 IP 属性、纯净度、共享人数、地区与连通性，判别五大平台使用风险
function evaluatePlatformRisk(platform, ipData) {
  const cc = (ipData?.countryCode || '').toUpperCase();
  const isHosting = Boolean(ipData?.flags?.isHosting);
  const isProxy = Boolean(ipData?.flags?.isProxy);
  const purity = ipData?.purityScore ?? 50;
  const shared = ipData?.sharedUsers ?? 100;
  const aiRestrictedRegions = new Set(['CN', 'HK', 'MO', 'RU', 'BY', 'IR', 'KP', 'SY']);

  if (!platform.ok) {
    return {
      level: 'bad',
      label: '不可达',
      reason: '当前网络无法直连该平台，请检查出口线路。'
    };
  }

  const profile = platform.riskProfile || (
    platform.id === 'chatgpt' || platform.id === 'claude' ? 'strict_ai' :
    platform.id === 'x' ? 'strict_social' :
    platform.id === 'google' ? 'google' : 'normal'
  );

  // ChatGPT / Claude / 严格风控平台：对地区、机房与高共享人数极其敏感
  if (profile === 'strict_ai') {
    if (aiRestrictedRegions.has(cc)) {
      return {
        level: 'bad',
        label: '高风险',
        reason: `当前出口地区 (${ipData?.countryZh || cc}) 受平台服务限制，极易封号或拒绝访问。`
      };
    }
    if (isProxy || shared >= 1000 || purity < 55) {
      return {
        level: 'bad',
        label: '高风险',
        reason: '高共享或机房/代理特征明显，易触发风控拦截与降智。'
      };
    }
    if (isHosting || shared >= 10) {
      return {
        level: 'warn',
        label: '中风险',
        reason: '机房或多人共享 IP，建议仅轻量使用，避免高频注册/登录。'
      };
    }
    return {
      level: 'good',
      label: '低风险',
      reason: '住宅低共享且地区支持，风控风险低。'
    };
  }

  // X (Twitter) / 中度风控平台：对机房/高共享 IP 易触发频繁验证或冻结
  if (profile === 'strict_social') {
    if (isProxy || shared >= 1000 || purity < 50) {
      return {
        level: 'bad',
        label: '高风险',
        reason: '高共享机房/代理 IP，新号或频繁切换极易触发验证锁号。'
      };
    }
    if (isHosting || shared >= 10) {
      return {
        level: 'warn',
        label: '中风险',
        reason: '非纯净住宅 IP，正常浏览可行，互动发帖需留意风控。'
      };
    }
    return {
      level: 'good',
      label: '低风险',
      reason: '纯净度与共享人数表现良好，可正常使用。'
    };
  }

  // Google 对高共享机房 IP 易弹出人机验证 (reCAPTCHA)
  if (profile === 'google') {
    if (shared >= 1000 || purity < 50) {
      return {
        level: 'warn',
        label: '中风险',
        reason: '高共享/机房出口，搜索时较容易频繁弹出人机验证码。'
      };
    }
    if (platform.latency > 800) {
      return {
        level: 'warn',
        label: '延迟偏高',
        reason: `可以访问但延迟较高 (${platform.latency}ms)，体验可能卡顿。`
      };
    }
    return {
      level: 'good',
      label: '低风险',
      reason: '连通顺畅且 IP 质量良好，可放心使用。'
    };
  }

  // 常规连通平台（如 GitHub）主要关注连通性与延迟
  if (platform.latency > 1200) {
    return {
      level: 'warn',
      label: '延迟偏高',
      reason: `可连通但延迟较高 (${platform.latency}ms)，访问可能较慢。`
    };
  }
  return {
    level: 'good',
    label: '低风险',
    reason: '直连或代理访问均正常，风控风险极低。'
  };
}

async function loadIpCore(force = false, customIp = '') {
  const qs = new URLSearchParams();
  if (force) qs.set('force', '1');
  if (customIp) qs.set('ip', customIp);
  const query = qs.toString();
  const res = await fetch(query ? `/api/ip?${query}` : '/api/ip');
  const data = await res.json();
  latestIpData = data;

  if (lastIp && data.primaryIp && lastIp !== data.primaryIp) {
    $('ipChangeDetail').textContent = `${lastIp} → ${data.primaryIp}`;
    $('ipChangeBanner').classList.remove('hidden');
  }
  if (data.primaryIp) lastIp = data.primaryIp;

  $('ipFlag').textContent = data.flag || '🌐';
  const loc = [data.countryZh || data.country, data.city].filter(Boolean).join(' · ');
  $('ipCountryLine').textContent = loc || '未知地区';
  $('ipAddress').textContent = data.primaryIp || '离线';
  $('ipIspLine').textContent = [data.asn, data.isp || data.org].filter(Boolean).join(' · ') || 'ISP 未知';

  const typeCls = data.flags?.isProxy ? 'bad' : data.flags?.isHosting ? 'warn' : 'good';
  setBadge($('ipTypeBadge'), typeCls, data.ipType || '未知');
  setBadge($('nativeBadge'), data.isBroadcast ? 'warn' : 'good', data.nativeStatus || '未知');

  const enginesEl = $('enginesList');
  if (enginesEl) {
    enginesEl.innerHTML = (data.engines || [])
      .map((e) => `<span class="eng-chip ${e.verdict}"><strong>${e.name}</strong>: ${e.text}</span>`)
      .join('');
  }

  const score = data.purityScore ?? 0;
  $('purityScore').textContent = score;
  $('purityScore').style.color = score >= 75 ? 'var(--green)' : score >= 55 ? 'var(--amber)' : 'var(--red)';
  setBadge($('purityBadge'), score >= 75 ? 'good' : score >= 55 ? 'warn' : 'bad', score >= 75 ? '纯净' : score >= 55 ? '一般' : '较差');
  $('purityNote').textContent = data.riskFactors?.length ? data.riskFactors.join('；') : '未发现机房、代理或出口不一致异常';

  const grade = data.sharedGrade || '中';
  const sharedEl = $('sharedGrade');
  sharedEl.textContent = data.sharedDisplay || grade;
  sharedEl.style.color = grade === '优' ? 'var(--green)' : grade === '差' ? 'var(--red)' : 'var(--amber)';
  setBadge($('sharedBadge'), grade === '优' ? 'good' : grade === '差' ? 'bad' : 'warn', grade === '优' ? '优 (<10)' : grade === '差' ? '差 (1000+)' : '中等');
  $('sharedNote').textContent =
    grade === '优'
      ? '估算共享人数极少 (<10)，独享度高'
      : grade === '差'
      ? '估算共享人数 1000+，属于高频共用出口'
      : '估算存在一定人数共享，建议留意风控';
}

async function loadPlatforms() {
  const res = await fetch('/api/connectivity');
  const data = await res.json();
  const grid = $('platformsGrid');

  grid.innerHTML = (data.results || []).map((p) => {
    const risk = evaluatePlatformRisk(p, latestIpData);
    const latText = p.ok ? `${p.latency} ms` : '不可达';
    const latColor = !p.ok ? 'var(--red)' : p.latency < 300 ? 'var(--green)' : p.latency < 900 ? 'var(--amber)' : 'var(--red)';
    return `
      <div class="plat-card ${risk.level}">
        <div class="plat-head">
          <span class="plat-name">${p.name}</span>
          <div style="display:flex;align-items:center;gap:4px">
            <span class="badge ${risk.level}">${risk.label}</span>
            ${p.custom ? `<button class="plat-del" data-del-id="${p.id}" title="删除该自定义平台">×</button>` : ''}
          </div>
        </div>
        <div class="plat-latency mono" style="color:${latColor}">${latText}</div>
        <div class="plat-reason">${risk.reason}</div>
      </div>
    `;
  }).join('');

  grid.querySelectorAll('.plat-del').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await fetch(`/api/platforms?id=${encodeURIComponent(btn.dataset.delId)}`, { method: 'DELETE' });
      loadPlatforms();
    });
  });
}

async function loadLeaksSummary() {
  // DNS
  try {
    const res = await fetch('/api/dns');
    const data = await res.json();
    const resolvers = data.resolvers || [];
    const ipCountry = (latestIpData?.country || '').toLowerCase();
    const el = $('dnsStatusText');
    if (!resolvers.length) {
      el.textContent = '⚠️ 未能探测到外部解析器';
      el.style.color = 'var(--amber)';
    } else if (ipCountry && latestIpData?.flags?.isProxy && resolvers.some((r) => r.geo && !r.geo.toLowerCase().includes(ipCountry))) {
      el.textContent = `⚠️ 存在跨区解析 (${resolvers[0].ip})`;
      el.style.color = 'var(--amber)';
    } else {
      el.textContent = `✅ 正常 (${resolvers[0].ip})`;
      el.style.color = 'var(--green)';
    }
  } catch {
    $('dnsStatusText').textContent = '检测失败';
  }

  // WebRTC
  const rtcEl = $('webrtcStatusText');
  if (!window.RTCPeerConnection) {
    rtcEl.textContent = '✅ 已禁用 WebRTC';
    rtcEl.style.color = 'var(--green)';
    return;
  }
  const srflxIps = new Set();
  try {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    pc.createDataChannel('np');
    pc.onicecandidate = (e) => {
      const c = e.candidate?.candidate;
      if (!c) return;
      const parts = c.split(' ');
      if (parts[parts.indexOf('typ') + 1] === 'srflx' && parts[4]) {
        srflxIps.add(parts[4]);
      }
    };
    await pc.createOffer().then((o) => pc.setLocalDescription(o));
    setTimeout(() => {
      pc.close();
      const arr = [...srflxIps];
      if (!arr.length) {
        rtcEl.textContent = '✅ 未暴露公网 IP';
        rtcEl.style.color = 'var(--green)';
      } else if (latestIpData?.primaryIp && arr.some((x) => x !== latestIpData.primaryIp)) {
        rtcEl.textContent = `🔴 疑似泄露 (${arr.join(', ')})`;
        rtcEl.style.color = 'var(--red)';
      } else {
        rtcEl.textContent = `✅ 与出口一致 (${arr[0]})`;
        rtcEl.style.color = 'var(--green)';
      }
    }, 2200);
  } catch {
    rtcEl.textContent = '✅ 探测受限 (安全)';
  }
}

async function runAll(force = false) {
  const btn = $('btnRefresh');
  btn.disabled = true;
  btn.textContent = '检测中...';
  $('liveDot').style.background = 'var(--amber)';

  const customIp = ($('customIpInput')?.value || '').trim();
  await loadIpCore(force, customIp);
  await Promise.all([loadPlatforms(), loadLeaksSummary()]);

  $('lastUpdateText').textContent = `更新于 ${new Date().toLocaleTimeString()}`;
  $('liveDot').style.background = 'var(--green)';
  btn.disabled = false;
  btn.textContent = '立即刷新';
}

const MASK_VALUE = '••••••••••••••••••••••••';

function bindMaskedKeyInput(el) {
  el.addEventListener('focus', () => {
    if (el.dataset.masked === '1') {
      el.value = '';
      el.dataset.masked = '0';
    }
  });
  el.addEventListener('input', () => {
    el.dataset.masked = '0';
  });
}

bindMaskedKeyInput($('abuseKeyInput'));
bindMaskedKeyInput($('ipqsKeyInput'));
bindMaskedKeyInput($('pcKeyInput'));

$('btnQueryIp').addEventListener('click', () => runAll(true));
$('btnRefresh').addEventListener('click', () => {
  $('customIpInput').value = '';
  runAll(true);
});
$('btnApplyProxy').addEventListener('click', async () => {
  const port = $('proxyPortInput').value.trim();
  await fetch(`/api/proxy?port=${encodeURIComponent(port)}`, { method: 'POST' });
  runAll(true);
});

$('btnToggleKeys').addEventListener('click', () => {
  $('keysDrawer').classList.toggle('hidden');
});

$('btnToggleCustomRisk').addEventListener('click', () => {
  $('customRiskSection').classList.toggle('hidden');
});

$('crAuthType').addEventListener('change', (e) => {
  if (e.target.value === 'header') $('crHeaderName').classList.remove('hidden');
  else $('crHeaderName').classList.add('hidden');
});

function renderCustomRiskList(list = []) {
  const el = $('customRiskList');
  if (!el) return;
  el.innerHTML = list.map((item) => `
    <div class="custom-risk-chip">
      <span><strong>${item.name}</strong> · ${item.hasKey ? 'Key: ••••••••' : '无 Key'}</span>
      <button class="plat-del" data-del-risk="${item.id}" title="删除">×</button>
    </div>
  `).join('');
  el.querySelectorAll('[data-del-risk]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await fetch(`/api/risk-apis?id=${encodeURIComponent(btn.dataset.delRisk)}`, { method: 'DELETE' });
      await loadSettingsIntoUi();
      runAll(true);
    });
  });
}

$('btnAddCustomRisk').addEventListener('click', async () => {
  const name = $('crName').value.trim();
  const urlTemplate = $('crUrl').value.trim();
  const authType = $('crAuthType').value;
  const headerName = $('crHeaderName').value.trim();
  const apiKey = $('crApiKey').value.trim();
  const riskField = $('crRiskField').value.trim();
  if (!name || !urlTemplate) return;
  await fetch('/api/risk-apis', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, urlTemplate, authType, headerName, apiKey, riskField })
  });
  $('crName').value = '';
  $('crUrl').value = '';
  $('crApiKey').value = '';
  $('crRiskField').value = '';
  await loadSettingsIntoUi();
  runAll(true);
});

$('btnToggleAddPlat').addEventListener('click', () => {
  $('addPlatformDrawer').classList.toggle('hidden');
});

$('btnAddPlat').addEventListener('click', async () => {
  let name = $('platNameInput').value.trim();
  const url = $('platUrlInput').value.trim();
  const riskProfile = $('platProfileSelect').value;
  if (!url) {
    $('platUrlInput').focus();
    return;
  }
  if (!name) {
    try {
      const normalized = /^https?:\/\//i.test(url) ? url : `https://${url}`;
      name = new URL(normalized).hostname.replace(/^www\./, '');
    } catch {
      name = url;
    }
  }
  await fetch('/api/platforms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, url, riskProfile })
  });
  $('platNameInput').value = '';
  $('platUrlInput').value = '';
  $('addPlatformDrawer').classList.add('hidden');
  loadPlatforms();
});

$('btnSaveKeys').addEventListener('click', async () => {
  const payload = {};
  const abuseEl = $('abuseKeyInput');
  const ipqsEl = $('ipqsKeyInput');
  const pcEl = $('pcKeyInput');
  if (abuseEl.dataset.masked !== '1') payload.abuseIpdbKey = abuseEl.value.trim();
  if (ipqsEl.dataset.masked !== '1') payload.ipqsKey = ipqsEl.value.trim();
  if (pcEl.dataset.masked !== '1') payload.proxycheckKey = pcEl.value.trim();

  const res = await fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const s = await res.json();
  applySettingsToInputs(s);
  $('keysDrawer').classList.add('hidden');
  runAll(true);
});

function applySettingsToInputs(s) {
  if (s.proxyPort) $('proxyPortInput').value = s.proxyPort;
  if (s.hasAbuseIpdbKey) {
    $('abuseKeyInput').value = MASK_VALUE;
    $('abuseKeyInput').dataset.masked = '1';
  }
  if (s.hasIpqsKey) {
    $('ipqsKeyInput').value = MASK_VALUE;
    $('ipqsKeyInput').dataset.masked = '1';
  }
  if (s.hasProxycheckKey) {
    $('pcKeyInput').value = MASK_VALUE;
    $('pcKeyInput').dataset.masked = '1';
  }
  renderCustomRiskList(s.customRiskApis || []);
}

async function loadSettingsIntoUi() {
  try {
    const s = await fetch('/api/settings').then((r) => r.json());
    applySettingsToInputs(s);
  } catch {
    // ignore
  }
}

loadSettingsIntoUi();
$('btnAckIpChange').addEventListener('click', () => {
  $('ipChangeBanner').classList.add('hidden');
});

runAll();
setInterval(runAll, 15000);
