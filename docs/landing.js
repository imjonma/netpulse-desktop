// 1. 全屏网络节点拓扑 + 点击脉冲波纹 Canvas
const bgCanvas = document.getElementById('pulseCanvas');
const bgCtx = bgCanvas.getContext('2d');
let nodes = [];
let ripples = [];
const pointer = { x: -999, y: -999 };

const MODES = {
  clean: {
    color: '#22c55e',
    waveColor: '#38bdf8',
    amp: 18,
    freq: 0.025,
    noise: 2,
    flag: '🇺🇸',
    share: '🟢',
    country: '🇺🇸 美国',
    ip: '154.9.239.185',
    lat: '142 ms',
    latColor: '#4ade80',
    type: '原生 IP · 商宽 ISP',
    purity: '90 / 100',
    purityNote: '5/6 引擎干净',
    shared: '优(<10)',
    badgeText: '优 (<10)',
    badgeCls: 'good',
    stateText: '当前状态：住宅低共享出口 · 波形平稳',
    alert: false,
    engines: [
      { cls: 'good', text: 'ipleak: 原生 US' },
      { cls: 'good', text: 'ip-api: 干净 ISP' },
      { cls: 'good', text: 'DNSBL: 0 命中' },
      { cls: 'good', text: 'AbuseIPDB: 0次举报' }
    ],
    plats: [
      ['Google', '142ms', '低风险', '#4ade80'],
      ['GitHub', '168ms', '低风险', '#4ade80'],
      ['ChatGPT', '195ms', '低风险', '#4ade80'],
      ['Claude', '210ms', '低风险', '#4ade80'],
      ['X (Twitter)', '188ms', '低风险', '#4ade80']
    ]
  },
  jitter: {
    color: '#f59e0b',
    waveColor: '#f59e0b',
    amp: 34,
    freq: 0.045,
    noise: 14,
    flag: '🇲🇾',
    share: '🟡',
    country: '🇲🇾 马来西亚',
    ip: '85.211.179.207',
    lat: '450 ms',
    latColor: '#fbbf24',
    type: '广播 IP · 机房 IDC',
    purity: '69 / 100',
    purityNote: '3/5 引擎存在提示',
    shared: '中(10~500)',
    badgeText: '中 (10~500)',
    badgeCls: 'warn',
    stateText: '当前状态：机房出口网络波动明显 · 建议留意风控',
    alert: false,
    engines: [
      { cls: 'warn', text: 'ipleak: 广播 GB→MY' },
      { cls: 'warn', text: 'ip-api: 机房 IDC' },
      { cls: 'good', text: 'DNSBL: 0 命中' },
      { cls: 'good', text: 'AbuseIPDB: 0次举报' }
    ],
    plats: [
      ['Google', '450ms', '低风险', '#4ade80'],
      ['GitHub', '1731ms', '延迟高', '#fbbf24'],
      ['ChatGPT', '超时', '不可达', '#f87171'],
      ['Claude', '超时', '不可达', '#f87171'],
      ['X (Twitter)', '1214ms', '中风险', '#fbbf24']
    ]
  },
  alert: {
    color: '#ef4444',
    waveColor: '#ef4444',
    amp: 48,
    freq: 0.07,
    noise: 24,
    flag: '🇩🇪',
    share: '🔴',
    country: '🇩🇪 德国',
    ip: '45.77.108.22',
    lat: '890 ms',
    latColor: '#f87171',
    type: '高风险代理 / 共享节点',
    purity: '28 / 100',
    purityNote: '多引擎高风险标记',
    shared: '差(1000+)',
    badgeText: 'IP 变更 · 差(1000+)',
    badgeCls: 'bad',
    stateText: '⚠️ 检测到出口 IP 突发变更！顶部栏已秒级标红预警',
    alert: true,
    engines: [
      { cls: 'bad', text: 'proxycheck: 风险 88%' },
      { cls: 'warn', text: 'ip-api: 代理/VPN' },
      { cls: 'bad', text: 'DNSBL: 命中 1 项' },
      { cls: 'bad', text: 'AbuseIPDB: 42次举报' }
    ],
    plats: [
      ['Google', '890ms', '中风险', '#fbbf24'],
      ['GitHub', '620ms', '低风险', '#4ade80'],
      ['ChatGPT', '910ms', '高风险', '#f87171'],
      ['Claude', '940ms', '高风险', '#f87171'],
      ['X (Twitter)', '880ms', '高风险', '#f87171']
    ]
  }
};

let currentMode = 'clean';

function resizeBg() {
  bgCanvas.width = window.innerWidth;
  bgCanvas.height = window.innerHeight;
  const count = Math.min(55, Math.floor((bgCanvas.width * bgCanvas.height) / 24000));
  nodes = Array.from({ length: count }, () => ({
    x: Math.random() * bgCanvas.width,
    y: Math.random() * bgCanvas.height,
    vx: (Math.random() - 0.5) * 0.45,
    vy: (Math.random() - 0.5) * 0.45,
    r: 1.5 + Math.random() * 1.5
  }));
}

window.addEventListener('resize', resizeBg);
window.addEventListener('mousemove', (e) => {
  pointer.x = e.clientX;
  pointer.y = e.clientY;
});
window.addEventListener('click', (e) => {
  ripples.push({ x: e.clientX, y: e.clientY, r: 4, alpha: 0.7 });
});
resizeBg();

function animateBg() {
  bgCtx.clearRect(0, 0, bgCanvas.width, bgCanvas.height);
  const cfg = MODES[currentMode];

  for (const n of nodes) {
    n.x += n.vx * (currentMode === 'alert' ? 2.2 : currentMode === 'jitter' ? 1.4 : 1);
    n.y += n.vy * (currentMode === 'alert' ? 2.2 : currentMode === 'jitter' ? 1.4 : 1);
    if (n.x < 0 || n.x > bgCanvas.width) n.vx *= -1;
    if (n.y < 0 || n.y > bgCanvas.height) n.vy *= -1;

    bgCtx.fillStyle = cfg.color;
    bgCtx.globalAlpha = 0.45;
    bgCtx.beginPath();
    bgCtx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
    bgCtx.fill();
  }

  bgCtx.lineWidth = 1;
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const dx = nodes[i].x - nodes[j].x;
      const dy = nodes[i].y - nodes[j].y;
      const dist = Math.hypot(dx, dy);
      if (dist < 130) {
        bgCtx.strokeStyle = cfg.color;
        bgCtx.globalAlpha = (1 - dist / 130) * 0.16;
        bgCtx.beginPath();
        bgCtx.moveTo(nodes[i].x, nodes[i].y);
        bgCtx.lineTo(nodes[j].x, nodes[j].y);
        bgCtx.stroke();
      }
    }
    const pd = Math.hypot(nodes[i].x - pointer.x, nodes[i].y - pointer.y);
    if (pd < 160) {
      bgCtx.strokeStyle = '#38bdf8';
      bgCtx.globalAlpha = (1 - pd / 160) * 0.35;
      bgCtx.beginPath();
      bgCtx.moveTo(nodes[i].x, nodes[i].y);
      bgCtx.lineTo(pointer.x, pointer.y);
      bgCtx.stroke();
    }
  }

  ripples = ripples.filter((rp) => rp.alpha > 0.02);
  for (const rp of ripples) {
    rp.r += 4;
    rp.alpha *= 0.95;
    bgCtx.strokeStyle = cfg.color;
    bgCtx.globalAlpha = rp.alpha;
    bgCtx.lineWidth = 1.5;
    bgCtx.beginPath();
    bgCtx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
    bgCtx.stroke();
  }

  bgCtx.globalAlpha = 1;
  requestAnimationFrame(animateBg);
}
animateBg();

// 2. 示波器实时波形 Canvas
const waveCanvas = document.getElementById('waveCanvas');
const wCtx = waveCanvas.getContext('2d');
let phase = 0;

function drawWave() {
  const cfg = MODES[currentMode];
  const w = waveCanvas.width;
  const h = waveCanvas.height;
  wCtx.clearRect(0, 0, w, h);

  // 网格
  wCtx.strokeStyle = 'rgba(255,255,255,0.05)';
  wCtx.lineWidth = 1;
  for (let y = 34; y < h; y += 34) {
    wCtx.beginPath();
    wCtx.moveTo(0, y);
    wCtx.lineTo(w, y);
    wCtx.stroke();
  }

  // 主脉冲线
  wCtx.strokeStyle = cfg.waveColor;
  wCtx.lineWidth = 2.4;
  wCtx.beginPath();
  for (let x = 0; x <= w; x += 4) {
    const jitter = (Math.sin(x * 0.13 + phase * 2.1) * cfg.noise) * Math.random();
    const y = h / 2 + Math.sin(x * cfg.freq + phase) * cfg.amp + jitter * 0.35;
    if (x === 0) wCtx.moveTo(x, y);
    else wCtx.lineTo(x, y);
  }
  wCtx.stroke();

  // 次级伴随线
  wCtx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
  wCtx.lineWidth = 1.4;
  wCtx.beginPath();
  for (let x = 0; x <= w; x += 6) {
    const y = h / 2 + Math.cos(x * cfg.freq * 0.8 - phase * 1.2) * (cfg.amp * 0.55);
    if (x === 0) wCtx.moveTo(x, y);
    else wCtx.lineTo(x, y);
  }
  wCtx.stroke();

  phase += currentMode === 'alert' ? 0.12 : currentMode === 'jitter' ? 0.08 : 0.05;
  requestAnimationFrame(drawWave);
}
drawWave();

// 3. 模拟状态切换 + 菜单栏等宽网速跳动
function applyMode(mode) {
  currentMode = mode;
  const cfg = MODES[mode];

  document.querySelectorAll('.sim-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === mode);
  });

  document.getElementById('navDot').style.background = cfg.color;
  document.getElementById('navDot').style.boxShadow = `0 0 12px ${cfg.color}`;
  document.getElementById('pmDot').style.background = cfg.color;
  document.getElementById('mbFlag').textContent = cfg.flag;
  document.getElementById('mbShare').textContent = cfg.share;
  document.getElementById('mbSpeeds').classList.toggle('alert', cfg.alert);

  document.getElementById('oscStateText').textContent = cfg.stateText;
  const oscBadge = document.getElementById('oscBadge');
  oscBadge.className = `osc-badge ${cfg.badgeCls}`;
  oscBadge.textContent = cfg.badgeText;

  document.getElementById('oscEngines').innerHTML = cfg.engines
    .map((e) => `<span class="eng-pill ${e.cls}">${e.text}</span>`)
    .join('');

  document.getElementById('pmAlert').classList.toggle('hidden', !cfg.alert);
  document.getElementById('pmCountry').textContent = cfg.country;
  document.getElementById('pmIp').textContent = cfg.ip;
  document.getElementById('pmLat').textContent = cfg.lat;
  document.getElementById('pmLat').style.color = cfg.latColor;
  document.getElementById('pmType').textContent = cfg.type;
  document.getElementById('pmPurity').textContent = cfg.purity;
  document.getElementById('pmPurity').style.color = cfg.latColor;
  document.getElementById('pmPurityNote').textContent = cfg.purityNote;
  document.getElementById('pmShared').textContent = cfg.shared;
  document.getElementById('pmShared').style.color = cfg.latColor;

  document.getElementById('pmPlats').innerHTML = cfg.plats
    .map(
      ([name, ms, risk, color]) => `
      <div class="pm-row">
        <span>${name}</span>
        <span class="mono" style="color:${color}">${ms} · ${risk}</span>
      </div>`
    )
    .join('');

  ripples.push({ x: window.innerWidth / 2, y: 260, r: 10, alpha: 0.85 });
}

document.querySelectorAll('.sim-btn').forEach((btn) => {
  btn.addEventListener('click', () => applyMode(btn.dataset.mode));
});

document.getElementById('mbWidget').addEventListener('click', () => {
  document.getElementById('popoverMock').classList.toggle('hidden');
});

function formatPad4(val, unit) {
  return String(val).padStart(4, ' ') + unit;
}

setInterval(() => {
  const up = currentMode === 'alert' ? (Math.random() * 80).toFixed(1) : (Math.random() * 24).toFixed(1);
  const down = currentMode === 'clean' ? (80 + Math.random() * 420).toFixed(0) : (10 + Math.random() * 90).toFixed(1);
  document.getElementById('mbUp').textContent = `↑${formatPad4(up, 'K/s')}`;
  document.getElementById('mbDown').textContent = `↓${formatPad4(down, 'K/s')}`;
}, 1000);

document.getElementById('btnCopyCmd').addEventListener('click', async () => {
  const text = document.getElementById('cmdText').textContent;
  await navigator.clipboard.writeText(text);
  const btn = document.getElementById('btnCopyCmd');
  btn.textContent = '已复制 ✓';
  setTimeout(() => { btn.textContent = '复制命令'; }, 1800);
});

applyMode('clean');
