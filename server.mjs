import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import dns from 'node:dns';
import net from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.NETPULSE_PORT || 18472);

// 常见数据中心/云厂商关键字，用于辅助评估 IP 类型与纯净度
const DATACENTER_KEYWORDS = [
  'amazon', 'aws', 'google', 'microsoft', 'azure', 'digitalocean', 'linode',
  'akamai', 'vultr', 'ovh', 'hetzner', 'cloudflare', 'oracle', 'alibaba',
  'aliyun', 'tencent', 'choopa', 'quadranet', 'leaseweb', 'datacamp', 'm247',
  'cdn77', 'fastly', 'contabo', 'hostinger', 'scaleway', 'upcloud', 'rackspace',
  'server', 'hosting', 'cloud', 'vps', 'datacenter', 'data center', 'colocation'
];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

// 记录上一次网卡字节数用于计算实时网速
let lastTrafficSample = null;
const CONFIG_PATH = path.join(os.homedir(), '.netpulse-config.json');

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    }
  } catch {
    // ignore
  }
  return {};
}

function saveConfig(patch) {
  const next = { ...loadConfig(), ...patch };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

const initialCfg = loadConfig();
let configuredProxyPort = process.env.NETPULSE_PROXY_PORT || initialCfg.proxyPort || '';
let abuseIpdbKey = initialCfg.abuseIpdbKey || '';
let ipqsKey = initialCfg.ipqsKey || '';
let proxycheckKey = initialCfg.proxycheckKey || '';
let customPlatforms = Array.isArray(initialCfg.customPlatforms) ? initialCfg.customPlatforms : [];
let customRiskApis = Array.isArray(initialCfg.customRiskApis) ? initialCfg.customRiskApis : [];
let ipOverviewCache = null;

async function resolveEffectiveProxy() {
  if (configuredProxyPort) {
    return `http://127.0.0.1:${configuredProxyPort}`;
  }
  try {
    const { stdout } = await execFileAsync('/usr/sbin/scutil', ['--proxy'], { timeout: 1500 });
    const httpEnable = /HTTPEnable\s*:\s*1/.test(stdout);
    const httpsEnable = /HTTPSEnable\s*:\s*1/.test(stdout);
    const socksEnable = /SOCKSEnable\s*:\s*1/.test(stdout);
    const httpHost = stdout.match(/HTTPProxy\s*:\s*([^\s]+)/)?.[1];
    const httpPort = stdout.match(/HTTPPort\s*:\s*(\d+)/)?.[1];
    const httpsHost = stdout.match(/HTTPSProxy\s*:\s*([^\s]+)/)?.[1];
    const httpsPort = stdout.match(/HTTPSPort\s*:\s*(\d+)/)?.[1];
    const socksHost = stdout.match(/SOCKSProxy\s*:\s*([^\s]+)/)?.[1];
    const socksPort = stdout.match(/SOCKSPort\s*:\s*(\d+)/)?.[1];
    if (httpsEnable && httpsHost && httpsPort) return `http://${httpsHost}:${httpsPort}`;
    if (httpEnable && httpHost && httpPort) return `http://${httpHost}:${httpPort}`;
    if (socksEnable && socksHost && socksPort) return `socks5h://${socksHost}:${socksPort}`;
  } catch {
    // ignore
  }
  return '';
}

async function fetchJson(url, timeoutMs = 4500, useProxy = true, extraHeaders = {}) {
  const proxyUrl = useProxy ? await resolveEffectiveProxy() : '';
  const start = performance.now();

  if (proxyUrl) {
    try {
      const maxSec = Math.max(1, (timeoutMs / 1000).toFixed(1));
      const headerArgs = [];
      for (const [k, v] of Object.entries(extraHeaders)) {
        headerArgs.push('-H', `${k}: ${v}`);
      }
      const { stdout } = await execFileAsync(
        '/usr/bin/curl',
        [
          '-sS',
          '--max-time', String(maxSec),
          '--proxy', proxyUrl,
          '-A', 'NetPulse-Desktop/1.0',
          ...headerArgs,
          '-w', '\n__NP_STATUS__:%{http_code}',
          url
        ],
        { timeout: timeoutMs + 500, maxBuffer: 2 * 1024 * 1024 }
      );
      const latency = Math.round(performance.now() - start);
      const markerIdx = stdout.lastIndexOf('\n__NP_STATUS__:');
      const bodyText = markerIdx !== -1 ? stdout.slice(0, markerIdx) : stdout;
      const statusCode = markerIdx !== -1 ? Number(stdout.slice(markerIdx + 15).trim()) : 200;
      let data = null;
      try {
        data = JSON.parse(bodyText);
      } catch {
        data = bodyText.trim();
      }
      return { ok: statusCode >= 200 && statusCode < 400, status: statusCode, latency, data };
    } catch (err) {
      return { ok: false, error: err.killed ? 'Timeout' : 'ProxyError', latency: Math.round(performance.now() - start) };
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'NetPulse-Desktop/1.0',
        'Accept': 'application/json,text/plain,*/*',
        ...extraHeaders
      }
    });
    const latency = Math.round(performance.now() - start);
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = text.trim();
    }
    return { ok: res.ok, status: res.status, latency, data };
  } catch (err) {
    return { ok: false, error: err.name === 'AbortError' ? 'Timeout' : err.message, latency: Math.round(performance.now() - start) };
  } finally {
    clearTimeout(timer);
  }
}

const regionDisplayZh = new Intl.DisplayNames(['zh-CN'], { type: 'region' });
const LAUNCH_AGENT_PATH = path.join(os.homedir(), 'Library', 'LaunchAgents', 'com.netpulse.desktop.plist');
const APP_BUNDLE_PATH = process.env.NETPULSE_APP_PATH || path.join(os.homedir(), 'Desktop', 'NetPulse.app');

function countryCodeToFlag(code = '') {
  const upper = String(code).trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return '🌐';
  return String.fromCodePoint(...[...upper].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

function countryCodeToZh(code = '', fallback = '未知') {
  const upper = String(code).trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return fallback || '未知';
  try {
    return regionDisplayZh.of(upper) || fallback || upper;
  } catch {
    return fallback || upper;
  }
}

function estimateSharedUsers({ isProxy, isHosting, isMobile, purityScore }) {
  let sharedUsers = 5;
  if (isProxy || purityScore < 55) {
    sharedUsers = 1200;
  } else if (isHosting) {
    sharedUsers = purityScore >= 70 ? 120 : 1050;
  } else if (isMobile) {
    sharedUsers = 8;
  } else if (purityScore >= 85) {
    sharedUsers = 2;
  }

  let sharedGrade = '中';
  let sharedDisplay = `中(${sharedUsers})`;
  if (sharedUsers < 10) {
    sharedGrade = '优';
    sharedDisplay = '优(<10)';
  } else if (sharedUsers >= 1000) {
    sharedGrade = '差';
    sharedDisplay = '差(1000+)';
  }
  return { sharedUsers, sharedGrade, sharedDisplay };
}

async function runCmd(cmd, args, timeout = 3000) {
  try {
    const { stdout } = await execFileAsync(cmd, args, { timeout });
    return stdout;
  } catch (err) {
    return err.stdout || '';
  }
}

// DNSBL 实时黑名单查询（纯 DNS 反向查询，免费无限次）
async function checkDnsbl(ip) {
  if (!net.isIPv4(ip)) return { listed: [], checked: 0 };
  const rev = ip.split('.').reverse().join('.');
  const lists = [
    { name: 'Spamhaus', zone: 'zen.spamhaus.org' },
    { name: 'SpamCop', zone: 'bl.spamcop.net' },
    { name: 'Barracuda', zone: 'b.barracudacentral.org' }
  ];
  const listed = [];
  await Promise.all(
    lists.map(async (item) => {
      try {
        const addrs = await Promise.race([
          dns.promises.resolve4(`${rev}.${item.zone}`),
          new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1800))
        ]);
        // Spamhaus 返回 127.255.255.x 代表查询源受限而非真实收录，需过滤
        const validHit = (addrs || []).some((a) => /^127\.0\.0\.(?:[1-9]|1[0-9])$/.test(a));
        if (validHit) listed.push(item.name);
      } catch {
        // NXDOMAIN = 未被收录（干净）
      }
    })
  );
  return { listed, checked: lists.length };
}

// PTR 反向解析语义识别（家宽 vs 机房特征）
async function checkPtrFeatures(ip, fallbackPtr = '') {
  let ptr = fallbackPtr || '';
  if (!ptr && net.isIP(ip)) {
    try {
      const hostnames = await Promise.race([
        dns.promises.reverse(ip),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500))
      ]);
      if (hostnames?.length) ptr = hostnames[0];
    } catch {
      // ignore
    }
  }
  const lower = ptr.toLowerCase();
  const resHints = ['cpe', 'dsl', 'cable', 'fiber', 'ftth', 'broadband', 'res.', '.res', 'dynamic', 'pool', 'home'];
  const dcHints = ['vps', 'cloud', 'host', 'server', 'dedicated', 'datacenter', 'compute', 'ec2', 'googleusercontent'];
  const isResidentialPtr = resHints.some((k) => lower.includes(k));
  const isDatacenterPtr = dcHints.some((k) => lower.includes(k));
  return {
    ptr,
    ptrType: isResidentialPtr ? 'residential' : isDatacenterPtr ? 'datacenter' : 'neutral'
  };
}

// 1. 5 维开箱即用交叉仲裁 + 可选商业风控库 (AbuseIPDB / IPQS)
async function getIpOverview(force = false, overrideIp = '') {
  const cleanOverride = net.isIP(overrideIp) ? overrideIp : '';
  const [traceRes, ipifyV4Res, ipifyV6Res, ipInfoRes] = cleanOverride
    ? [{ ok: false }, { ok: false }, { ok: false }, { ok: false }]
    : await Promise.all([
        fetchJson('https://1.1.1.1/cdn-cgi/trace', 3000),
        fetchJson('https://api4.ipify.org?format=json', 3000),
        fetchJson('https://api6.ipify.org?format=json', 2500),
        fetchJson('https://ipinfo.io/json', 3500)
      ]);

  let traceIp = '';
  let traceLoc = '';
  if (traceRes.ok && typeof traceRes.data === 'string') {
    const parsed = Object.fromEntries(traceRes.data.split('\n').map((l) => l.split('=')));
    traceIp = parsed.ip || '';
    traceLoc = parsed.loc || '';
  }

  const detectedIp = cleanOverride || traceIp || ipifyV4Res.data?.ip || ipInfoRes.data?.ip || '';
  const effectiveProxy = await resolveEffectiveProxy();

  if (
    !force &&
    !cleanOverride &&
    ipOverviewCache &&
    detectedIp &&
    ipOverviewCache.primaryIp === detectedIp &&
    ipOverviewCache.effectiveProxy === effectiveProxy &&
    Date.now() - ipOverviewCache.ts < 5 * 60 * 1000
  ) {
    return ipOverviewCache.data;
  }

  const targetIp = detectedIp;
  const tasks = [
    fetchJson(
      targetIp ? `https://ipleak.net/json/${targetIp}` : 'https://ipleak.net/json/',
      4000
    ),
    fetchJson(
      targetIp
        ? `http://ip-api.com/json/${targetIp}?fields=status,country,countryCode,regionName,city,timezone,isp,org,as,asname,reverse,mobile,proxy,hosting,query`
        : 'http://ip-api.com/json/?fields=status,country,countryCode,regionName,city,timezone,isp,org,as,asname,reverse,mobile,proxy,hosting,query',
      3500
    ),
    fetchJson(
      targetIp
        ? `https://proxycheck.io/v2/${targetIp}?vpn=1&asn=1&risk=1${proxycheckKey ? `&key=${encodeURIComponent(proxycheckKey)}` : ''}`
        : `https://proxycheck.io/v2/?vpn=1&asn=1&risk=1${proxycheckKey ? `&key=${encodeURIComponent(proxycheckKey)}` : ''}`,
      4500
    ),
    fetchJson(targetIp ? `https://ipwho.is/${targetIp}` : 'https://ipwho.is/', 4000),
    targetIp ? checkDnsbl(targetIp) : Promise.resolve({ listed: [], checked: 0 }),
    abuseIpdbKey && targetIp
      ? fetchJson(`https://api.abuseipdb.com/api/v2/check?ipAddress=${encodeURIComponent(targetIp)}&maxAgeInDays=90`, 4000, true, { Key: abuseIpdbKey })
      : Promise.resolve(null),
    ipqsKey && targetIp
      ? fetchJson(`https://ipqualityscore.com/api/json/ip/${encodeURIComponent(ipqsKey)}/${encodeURIComponent(targetIp)}?strictness=1`, 4000)
      : Promise.resolve(null)
  ];

  const [ipleakRes, ipApiRes, proxyCheckRes, ipWhoRes, dnsblRes, abuseRes, ipqsRes] = await Promise.all(tasks);

  const leak = ipleakRes.ok && ipleakRes.data?.country_code ? ipleakRes.data : null;
  const api = ipApiRes.ok && ipApiRes.data?.status === 'success' ? ipApiRes.data : null;
  const pcEntry = proxyCheckRes.ok && proxyCheckRes.data?.status === 'ok'
    ? (proxyCheckRes.data[targetIp] || Object.values(proxyCheckRes.data).find((v) => v && typeof v === 'object' && v.asn))
    : null;
  const who = ipWhoRes.ok && ipWhoRes.data?.success !== false ? ipWhoRes.data : null;

  const primaryIp = targetIp || api?.query || who?.ip || '未知';
  const ptrInfo = await checkPtrFeatures(primaryIp, api?.reverse || '');

  const sources = [];
  if (traceIp) sources.push({ name: 'Cloudflare', ip: traceIp, country: traceLoc, org: '-', latency: traceRes.latency });
  if (leak) sources.push({ name: 'ipleak.net', ip: primaryIp, country: leak.country_code, org: leak.isp_name, latency: ipleakRes.latency });
  if (api?.query) sources.push({ name: 'ip-api.com', ip: api.query, country: api.countryCode, org: api.org || api.isp, latency: ipApiRes.latency });
  if (who?.ip) sources.push({ name: 'ipwho.is', ip: who.ip, country: who.country_code, org: who.connection?.org || who.connection?.isp, latency: ipWhoRes.latency });
  if (ipInfoRes.ok && ipInfoRes.data?.ip) sources.push({ name: 'ipinfo.io', ip: ipInfoRes.data.ip, country: ipInfoRes.data.country, org: ipInfoRes.data.org, latency: ipInfoRes.latency });

  const orgText = leak?.isp_name || pcEntry?.organisation || pcEntry?.provider || who?.connection?.org || api?.org || ipInfoRes.data?.org || '';
  const ispText = leak?.isp_name || pcEntry?.provider || who?.connection?.isp || api?.isp || orgText;
  const orgLower = `${orgText} ${ispText} ${api?.asname || ''}`.toLowerCase();
  const isDatacenterKeyword = DATACENTER_KEYWORDS.some((kw) => orgLower.includes(kw));

  // 原生 IP vs 广播 IP（源自 ipleak.net 注册国 vs 使用国）
  let nativeStatus = '未知';
  let isBroadcast = false;
  if (leak?.country_code && leak?.registered_country_code) {
    if (leak.country_code === leak.registered_country_code) {
      nativeStatus = '原生 IP';
    } else {
      nativeStatus = `广播 IP (注册:${leak.registered_country_code})`;
      isBroadcast = true;
    }
  }

  // 多方交叉投票（消除单一源误杀）
  let riskVotes = 0;
  const engines = [];

  // 引擎 1: ipleak.net
  if (leak) {
    if (isBroadcast) riskVotes += 0.4;
    engines.push({
      name: 'ipleak.net',
      verdict: isBroadcast ? 'warn' : 'good',
      text: isBroadcast ? `广播 (${leak.registered_country_code}→${leak.country_code})` : `原生 ${leak.country_code}`
    });
  }

  // 引擎 2: ip-api.com
  if (api) {
    const apiRisk = Boolean(api.proxy) || Boolean(api.hosting);
    if (apiRisk) riskVotes += 1.0;
    engines.push({
      name: 'ip-api',
      verdict: apiRisk ? 'warn' : 'good',
      text: api.proxy ? '代理/VPN' : api.hosting ? '机房 IDC' : '干净 ISP'
    });
  }

  // 引擎 3: proxycheck.io（降权为 0.8~1.2 票，不再一票否决）
  if (pcEntry) {
    const pcRiskNum = typeof pcEntry.risk === 'number' ? pcEntry.risk : 0;
    const pcFlagged = pcEntry.proxy === 'yes' || pcRiskNum >= 50;
    if (pcFlagged) riskVotes += pcRiskNum >= 85 ? 1.2 : 0.8;
    engines.push({
      name: 'proxycheck',
      verdict: pcRiskNum >= 65 ? 'bad' : pcRiskNum >= 35 ? 'warn' : 'good',
      text: `风险 ${pcRiskNum}% (${pcEntry.type || 'ISP'})`
    });
  }

  // 引擎 4: DNSBL 实时黑名单
  if (dnsblRes.checked > 0) {
    const hitCount = dnsblRes.listed.length;
    if (hitCount >= 2) riskVotes += 1.8;
    else if (hitCount === 1) riskVotes += 1.2;
    engines.push({
      name: 'DNSBL 黑名单',
      verdict: hitCount >= 2 ? 'bad' : hitCount === 1 ? 'warn' : 'good',
      text: hitCount > 0 ? `命中 ${dnsblRes.listed.join(',')}` : '0 命中 (干净)'
    });
  }

  // 引擎 5: PTR 反向解析 + 已知公有云关键字
  if (isDatacenterKeyword) riskVotes += 0.8;
  if (ptrInfo.ptrType === 'datacenter') riskVotes += 0.5;
  else if (ptrInfo.ptrType === 'residential') riskVotes -= 0.6;
  engines.push({
    name: 'PTR/ASN',
    verdict: isDatacenterKeyword || ptrInfo.ptrType === 'datacenter' ? 'warn' : 'good',
    text: ptrInfo.ptrType === 'residential' ? '家宽域名特征' : isDatacenterKeyword ? '公有云/机房段' : '常规/无异常'
  });

  // 可选引擎 6: AbuseIPDB
  const abuseData = abuseRes?.ok && abuseRes.data?.data ? abuseRes.data.data : null;
  if (abuseData) {
    const reports = abuseData.totalReports ?? 0;
    const conf = abuseData.abuseConfidenceScore ?? 0;
    if (reports >= 5 || conf >= 25) riskVotes += 1.5;
    else if (reports === 0) riskVotes -= 0.5;
    engines.push({
      name: 'AbuseIPDB',
      verdict: conf >= 25 ? 'bad' : reports > 0 ? 'warn' : 'good',
      text: `${reports}次举报 (${conf}%)`
    });
  }

  // 可选引擎 7: IPQualityScore (IPQS)
  const ipqsData = ipqsRes?.ok && ipqsRes.data?.success ? ipqsRes.data : null;
  if (ipqsData) {
    const fraud = ipqsData.fraud_score ?? 0;
    if (fraud >= 75 || ipqsData.recent_abuse) riskVotes += 1.5;
    else if (fraud < 25) riskVotes -= 0.5;
    engines.push({
      name: 'IPQS',
      verdict: fraud >= 75 ? 'bad' : fraud >= 40 ? 'warn' : 'good',
      text: `欺诈分 ${fraud}`
    });
  }

  // 可选引擎 8+: 用户自定义风控 API
  if (customRiskApis.length > 0 && primaryIp && primaryIp !== '未知') {
    const customResults = await Promise.all(
      customRiskApis.map(async (apiItem) => {
        try {
          const url = String(apiItem.urlTemplate || '')
            .replaceAll('{ip}', encodeURIComponent(primaryIp))
            .replaceAll('{key}', encodeURIComponent(apiItem.apiKey || ''));
          const headers = {};
          if (apiItem.authType === 'header' && apiItem.apiKey) {
            headers[apiItem.headerName || 'X-API-Key'] = apiItem.apiKey;
          } else if (apiItem.authType === 'bearer' && apiItem.apiKey) {
            headers['Authorization'] = `Bearer ${apiItem.apiKey}`;
          }
          const r = await fetchJson(url, 4000, true, headers);
          if (!r.ok || !r.data || typeof r.data !== 'object') {
            return { name: apiItem.name, verdict: 'warn', text: r.error || `HTTP ${r.status || 'Err'}`, vote: 0 };
          }
          const payload = r.data;
          let rawVal = undefined;
          if (apiItem.riskField) {
            rawVal = apiItem.riskField.split('.').reduce((acc, k) => (acc && acc[k] !== undefined ? acc[k] : undefined), payload);
          }
          if (rawVal === undefined) {
            rawVal = payload.fraud_score ?? payload.risk ?? payload.score ?? payload.abuseConfidenceScore ?? payload.is_proxy ?? payload.proxy;
          }
          if (typeof rawVal === 'boolean') {
            return { name: apiItem.name, verdict: rawVal ? 'bad' : 'good', text: rawVal ? '命中风险' : '正常', vote: rawVal ? 1.0 : -0.3 };
          }
          if (typeof rawVal === 'number') {
            const verdict = rawVal >= 70 ? 'bad' : rawVal >= 35 ? 'warn' : 'good';
            return { name: apiItem.name, verdict, text: `风险值 ${rawVal}`, vote: rawVal >= 70 ? 1.0 : rawVal < 25 ? -0.3 : 0.3 };
          }
          return { name: apiItem.name, verdict: 'good', text: rawVal !== undefined ? String(rawVal) : '已响应', vote: 0 };
        } catch {
          return { name: apiItem.name, verdict: 'warn', text: '请求异常', vote: 0 };
        }
      })
    );
    for (const cr of customResults) {
      riskVotes += cr.vote;
      engines.push({ name: cr.name, verdict: cr.verdict, text: cr.text });
    }
  }

  const uniqueIps = [...new Set(sources.map((s) => s.ip).filter(Boolean))];
  if (uniqueIps.length > 1) riskVotes += 0.4;

  // 最终多数决共识判定
  riskVotes = Math.max(0, Number(riskVotes.toFixed(2)));
  let sharedUsers = 5;
  let sharedGrade = '优';
  let sharedDisplay = '优(<10)';
  let purityScore = 90;

  if (riskVotes < 1.5) {
    sharedUsers = 3;
    sharedGrade = '优';
    sharedDisplay = '优(<10)';
    purityScore = Math.round(94 - riskVotes * 12);
  } else if (riskVotes < 2.5) {
    sharedUsers = 120;
    sharedGrade = '中';
    sharedDisplay = '中(10~500)';
    purityScore = Math.round(74 - (riskVotes - 1.5) * 24);
  } else {
    sharedUsers = 1200;
    sharedGrade = '差';
    sharedDisplay = '差(1000+)';
    purityScore = Math.max(8, Math.round(44 - (riskVotes - 2.5) * 12));
  }

  const isHosting = Boolean(api?.hosting) || isDatacenterKeyword || ptrInfo.ptrType === 'datacenter';
  const isProxy = riskVotes >= 2.2 || Boolean(api?.proxy) || Boolean(ipqsData?.vpn || ipqsData?.proxy);
  const isMobile = Boolean(api?.mobile) || Boolean(ipqsData?.mobile);

  let ipType = '住宅宽带 (Residential)';
  if (isProxy && riskVotes >= 2.0) ipType = '高风险代理 / 共享节点';
  else if (isHosting) ipType = '机房 / 独享商宽 (IDC)';
  else if (isMobile) ipType = '移动蜂窝 (Mobile)';
  else if (engines.some((e) => e.verdict !== 'good')) ipType = '轻量独享 / 商宽 ISP';

  const riskFactors = [];
  if (nativeStatus !== '未知') riskFactors.push(nativeStatus);
  const flaggedEngines = engines.filter((e) => e.verdict !== 'good');
  if (flaggedEngines.length === 0) {
    riskFactors.push('全部引擎均未发现风险特征');
  } else {
    riskFactors.push(`${flaggedEngines.length}/${engines.length} 引擎存在提示 (${flaggedEngines.map((e) => e.name).join('、')})`);
  }
  if (uniqueIps.length > 1) riskFactors.push(`多出口不一致 (${uniqueIps.join(' vs ')})`);

  const countryCode = leak?.country_code || api?.countryCode || pcEntry?.isocode || who?.country_code || ipInfoRes.data?.country || traceLoc || '';
  const countryZh = countryCodeToZh(countryCode, leak?.country_name || api?.country || who?.country || '未知');
  const flag = countryCodeToFlag(countryCode);

  const result = {
    primaryIp,
    ipv6: ipifyV6Res.ok ? ipifyV6Res.data?.ip || null : null,
    country: leak?.country_name || api?.country || who?.country || '未知',
    countryCode,
    countryZh,
    flag,
    region: leak?.region_name || api?.regionName || who?.region || '',
    city: leak?.city_name || api?.city || who?.city || '',
    timezone: leak?.time_zone || api?.timezone || who?.timezone?.id || '',
    asn: leak?.as_number ? `AS${leak.as_number}` : (pcEntry?.asn || api?.as || ''),
    isp: ispText,
    org: orgText,
    nativeStatus,
    isBroadcast,
    flags: { isHosting, isProxy, isMobile },
    ipType,
    riskVotes,
    purityScore,
    sharedUsers,
    sharedGrade,
    sharedDisplay,
    riskFactors,
    engines,
    consistent: uniqueIps.length <= 1,
    effectiveProxy,
    sources
  };

  if (!cleanOverride) {
    ipOverviewCache = { ts: Date.now(), primaryIp, effectiveProxy, data: result };
  }
  return result;
}

// 2. DNS 泄露与系统 DNS 配置检测（参考 browserleaks.com/dns & ipleak.net）
async function getDnsCheck() {
  const scutilDns = await runCmd('scutil', ['--dns']);
  const systemServers = [];
  const lines = scutilDns.split('\n');
  let currentDomain = 'global';
  for (const line of lines) {
    const domainMatch = line.match(/^\s*domain\s*:\s*(.+)$/);
    if (domainMatch) currentDomain = domainMatch[1].trim();
    const nsMatch = line.match(/^\s*nameserver\[\d+\]\s*:\s*(.+)$/);
    if (nsMatch) {
      systemServers.push({ server: nsMatch[1].trim(), scope: currentDomain });
    }
  }
  // 去重
  const uniqueSystemServers = [];
  const seen = new Set();
  for (const item of systemServers) {
    const key = `${item.server}@${item.scope}`;
    if (!seen.has(key)) {
      seen.add(key);
      uniqueSystemServers.push(item);
    }
  }

  // 通过 DNS 权威探针识别真实递归 DNS 出口 IP（o-o.myaddr.l.google.com & whoami.ds.akahelp.net）
  const [googleDnsTxt, akamaiDnsTxt] = await Promise.all([
    runCmd('dig', ['+short', 'TXT', 'o-o.myaddr.l.google.com', '+time=2'], 3000),
    runCmd('dig', ['+short', 'TXT', 'whoami.ds.akahelp.net', '+time=2'], 3000)
  ]);

  const discoveredIps = new Set();
  for (const raw of [googleDnsTxt, akamaiDnsTxt]) {
    const matches = raw.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g);
    if (matches) {
      for (const ip of matches) discoveredIps.add(ip);
    }
  }

  const resolvers = await Promise.all(
    Array.from(discoveredIps).slice(0, 4).map(async (ip) => {
      const geoRes = await fetchJson(`http://ip-api.com/json/${ip}?fields=country,city,isp,org,as`, 3000);
      const geo = geoRes.ok && geoRes.data
        ? [geoRes.data.country, geoRes.data.city, geoRes.data.org || geoRes.data.isp].filter(Boolean).join(' · ')
        : '未知归属';
      return {
        ip,
        geo,
        ednsClientSubnet: null,
        ednsGeo: null
      };
    })
  );

  // 并行测试系统 DNS vs 公共 DNS 解析速度对比
  const testDomains = ['www.google.com', 'github.com', 'www.baidu.com'];
  const dnsBenchmarks = await Promise.all(
    testDomains.map(async (domain) => {
      const t0 = performance.now();
      try {
        const addrs = await dns.promises.resolve4(domain);
        return { domain, ok: true, latency: Math.round(performance.now() - t0), result: addrs.slice(0, 2).join(', ') };
      } catch (err) {
        return { domain, ok: false, latency: Math.round(performance.now() - t0), result: err.code || err.message };
      }
    })
  );

  return {
    systemServers: uniqueSystemServers.slice(0, 12),
    resolvers,
    dnsBenchmarks
  };
}

// 3. 本机网卡、代理配置与实时网速（参考 cleanip.io & sniffnet）
async function getLocalNetworkAndTraffic() {
  const [proxyRaw, netstatRaw, routeRaw] = await Promise.all([
    runCmd('/usr/sbin/scutil', ['--proxy']),
    runCmd('/usr/sbin/netstat', ['-ibn']),
    runCmd('/sbin/route', ['-n', 'get', 'default'])
  ]);

  // 解析默认网关和主网卡
  const defaultIfMatch = routeRaw.match(/interface:\s*(\S+)/);
  const gatewayMatch = routeRaw.match(/gateway:\s*(\S+)/);
  const defaultInterface = defaultIfMatch ? defaultIfMatch[1] : null;
  const defaultGateway = gatewayMatch ? gatewayMatch[1] : null;

  // 解析系统代理
  const proxyInfo = {};
  for (const line of proxyRaw.split('\n')) {
    const m = line.match(/^\s*(\w+)\s*:\s*(.+)$/);
    if (m) proxyInfo[m[1]] = m[2].trim();
  }

  const proxies = {
    httpEnabled: proxyInfo.HTTPEnable === '1',
    httpHost: proxyInfo.HTTPProxy ? `${proxyInfo.HTTPProxy}:${proxyInfo.HTTPPort || ''}` : null,
    httpsEnabled: proxyInfo.HTTPSEnable === '1',
    httpsHost: proxyInfo.HTTPSProxy ? `${proxyInfo.HTTPSProxy}:${proxyInfo.HTTPSPort || ''}` : null,
    socksEnabled: proxyInfo.SOCKSEnable === '1',
    socksHost: proxyInfo.SOCKSProxy ? `${proxyInfo.SOCKSProxy}:${proxyInfo.SOCKSPort || ''}` : null,
    pacEnabled: proxyInfo.ProxyAutoConfigEnable === '1',
    pacUrl: proxyInfo.ProxyAutoConfigURLString || null
  };

  // 解析网卡列表
  const ifaces = os.networkInterfaces();
  const activeInterfaces = [];
  for (const [name, addrs] of Object.entries(ifaces)) {
    const nonInternal = (addrs || []).filter((a) => !a.internal);
    if (nonInternal.length > 0) {
      activeInterfaces.push({
        name,
        isDefault: name === defaultInterface,
        isTunnel: name.startsWith('utun') || name.startsWith('tun') || name.startsWith('ppp'),
        addresses: nonInternal.map((a) => ({ family: a.family, address: a.address, mac: a.mac }))
      });
    }
  }

  // 解析 netstat -ibn 计算实时收发速率（优先统计默认物理网卡，避免隧道重复累加）
  let totalInBytes = 0;
  let totalOutBytes = 0;
  const seenIf = new Set();
  for (const line of netstatRaw.split('\n').slice(1)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 10) continue;
    const ifName = cols[0].replace(/\*$/, '');
    if (ifName === 'lo0' || ifName.startsWith('utun') || seenIf.has(ifName)) continue;
    if (!cols[2].startsWith('<Link#')) continue;
    if (defaultInterface && ifName !== defaultInterface) continue;
    seenIf.add(ifName);
    const iBytes = Number(cols[cols.length - 5]);
    const oBytes = Number(cols[cols.length - 2]);
    if (Number.isFinite(iBytes)) totalInBytes += iBytes;
    if (Number.isFinite(oBytes)) totalOutBytes += oBytes;
  }

  const now = Date.now();
  let rxBps = 0;
  let txBps = 0;
  if (lastTrafficSample && now > lastTrafficSample.ts) {
    const dt = (now - lastTrafficSample.ts) / 1000;
    rxBps = Math.max(0, Math.round((totalInBytes - lastTrafficSample.inBytes) / dt));
    txBps = Math.max(0, Math.round((totalOutBytes - lastTrafficSample.outBytes) / dt));
  }
  lastTrafficSample = { ts: now, inBytes: totalInBytes, outBytes: totalOutBytes };

  return {
    hostname: os.hostname(),
    defaultInterface,
    defaultGateway,
    proxies,
    activeInterfaces,
    traffic: {
      rxBps,
      txBps,
      totalInBytes,
      totalOutBytes
    }
  };
}

// 4. 实时 TCP/ICMP 延迟采样
function tcpPing(host, port = 443, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const start = performance.now();
    const socket = new net.Socket();
    let done = false;
    const finish = (ok, err = null) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve({ ok, latency: ok ? Math.round(performance.now() - start) : null, error: err });
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false, 'Timeout'));
    socket.once('error', (e) => finish(false, e.code || e.message));
    socket.connect(port, host);
  });
}

async function getLatencySample(customTargets = []) {
  const defaultTargets = [
    { id: 'cf', label: 'Cloudflare', host: '1.1.1.1', port: 443 },
    { id: 'google', label: 'Google DNS', host: '8.8.8.8', port: 443 },
    { id: 'ali', label: 'AliDNS', host: '223.5.5.5', port: 443 },
    { id: 'github', label: 'GitHub', host: 'github.com', port: 443 }
  ];
  const targets = customTargets.length ? customTargets : defaultTargets;
  const results = await Promise.all(
    targets.map(async (t) => {
      const res = await tcpPing(t.host, Number(t.port) || 443, 2500);
      return { ...t, ...res };
    })
  );
  return { ts: Date.now(), results };
}

// 5. 常用服务 / AI / 流媒体连通性检测（参考 ping0.cc / ipcheck.ing）
async function getConnectivityMatrix() {
  const defaultServices = [
    { id: 'google', name: 'Google', url: 'https://www.google.com/generate_204', category: '搜索 / 基础', riskProfile: 'google', custom: false },
    { id: 'github', name: 'GitHub', url: 'https://api.github.com', category: '开发代码', riskProfile: 'normal', custom: false },
    { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com', category: 'OpenAI', riskProfile: 'strict_ai', custom: false },
    { id: 'claude', name: 'Claude', url: 'https://claude.ai', category: 'Anthropic', riskProfile: 'strict_ai', custom: false },
    { id: 'x', name: 'X (Twitter)', url: 'https://x.com', category: '社交平台', riskProfile: 'strict_social', custom: false }
  ];
  const services = [
    ...defaultServices,
    ...customPlatforms.map((p) => ({ ...p, custom: true }))
  ];

  const results = await Promise.all(
    services.map(async (svc) => {
      const r = await fetchJson(svc.url, 4000);
      return {
        id: svc.id,
        name: svc.name,
        url: svc.url,
        category: svc.category || '自定义',
        riskProfile: svc.riskProfile || 'strict_social',
        custom: Boolean(svc.custom),
        ok: r.ok || (r.status >= 200 && r.status < 405),
        status: r.status || null,
        latency: r.latency,
        error: r.error || null
      };
    })
  );
  return { ts: Date.now(), results };
}

// 6. 顶部状态栏轻量级实时接口 + 开机自启管理
let statusIpCache = null;

async function getStatusBarSummary() {
  const [traceRes, googleRes] = await Promise.all([
    fetchJson('https://1.1.1.1/cdn-cgi/trace', 2500),
    fetchJson('https://www.google.com/generate_204', 3000)
  ]);

  let liveIp = '';
  let traceLoc = '';
  if (traceRes.ok && typeof traceRes.data === 'string') {
    const parsed = Object.fromEntries(traceRes.data.split('\n').map((l) => l.split('=')));
    liveIp = parsed.ip || '';
    traceLoc = parsed.loc || '';
  }

  if (!liveIp) {
    const ipify = await fetchJson('https://api.ipify.org?format=json', 2500);
    liveIp = ipify.ok ? ipify.data?.ip || '' : '';
  }

  if (liveIp && (!statusIpCache || statusIpCache.ip !== liveIp || Date.now() - statusIpCache.ts > 60000)) {
    const overview = await getIpOverview();
    const resolvedCode = overview.countryCode || traceLoc;
    statusIpCache = {
      ts: Date.now(),
      ip: overview.primaryIp || liveIp,
      countryCode: resolvedCode,
      countryZh: overview.countryCode ? overview.countryZh : countryCodeToZh(resolvedCode, '未知'),
      flag: overview.countryCode ? overview.flag : countryCodeToFlag(resolvedCode),
      sharedUsers: overview.sharedUsers,
      sharedGrade: overview.sharedGrade,
      sharedDisplay: overview.sharedDisplay
    };
  } else if (!statusIpCache && traceLoc) {
    statusIpCache = {
      ts: Date.now(),
      ip: liveIp || '离线',
      countryCode: traceLoc,
      countryZh: countryCodeToZh(traceLoc, '未知'),
      flag: countryCodeToFlag(traceLoc),
      sharedUsers: 5,
      sharedGrade: '优',
      sharedDisplay: '优(<10)'
    };
  }

  const googleOk = googleRes.ok || (googleRes.status >= 200 && googleRes.status < 405);
  return {
    ts: Date.now(),
    ip: statusIpCache?.ip || liveIp || '离线',
    countryCode: statusIpCache?.countryCode || '',
    countryZh: statusIpCache?.countryZh || '未知',
    flag: statusIpCache?.flag || '🌐',
    googleOk,
    googleLatencyMs: googleOk ? googleRes.latency : null,
    sharedUsers: statusIpCache?.sharedUsers ?? 5,
    sharedGrade: statusIpCache?.sharedGrade ?? '优',
    sharedDisplay: statusIpCache?.sharedDisplay ?? '优(<10)'
  };
}

function getAutoStartStatus() {
  return { enabled: fs.existsSync(LAUNCH_AGENT_PATH), plistPath: LAUNCH_AGENT_PATH };
}

function setAutoStartEnabled(enable) {
  const dir = path.dirname(LAUNCH_AGENT_PATH);
  if (enable) {
    fs.mkdirSync(dir, { recursive: true });
    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.netpulse.desktop</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/open</string>
    <string>${APP_BUNDLE_PATH}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
</dict>
</plist>
`;
    fs.writeFileSync(LAUNCH_AGENT_PATH, plist, 'utf8');
  } else if (fs.existsSync(LAUNCH_AGENT_PATH)) {
    fs.unlinkSync(LAUNCH_AGENT_PATH);
  }
  return getAutoStartStatus();
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(payload));
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  const pathname = reqUrl.pathname;

  try {
    if (pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, pid: process.pid, uptime: process.uptime() });
    }
    if (pathname === '/api/ip') {
      const force = reqUrl.searchParams.get('force') === '1';
      const targetIp = (reqUrl.searchParams.get('ip') || '').trim();
      return sendJson(res, 200, await getIpOverview(force, targetIp));
    }
    if (pathname === '/api/proxy') {
      if (req.method === 'POST') {
        const portVal = (reqUrl.searchParams.get('port') || '').replace(/[^\d]/g, '');
        configuredProxyPort = portVal;
        saveConfig({ proxyPort: portVal });
        ipOverviewCache = null;
        statusIpCache = null;
      }
      return sendJson(res, 200, {
        configuredPort: configuredProxyPort,
        effectiveProxy: await resolveEffectiveProxy()
      });
    }
    if (pathname === '/api/settings') {
      if (req.method === 'POST') {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        if (typeof body.abuseIpdbKey === 'string') abuseIpdbKey = body.abuseIpdbKey.trim();
        if (typeof body.ipqsKey === 'string') ipqsKey = body.ipqsKey.trim();
        if (typeof body.proxycheckKey === 'string') proxycheckKey = body.proxycheckKey.trim();
        if (typeof body.proxyPort === 'string') configuredProxyPort = body.proxyPort.replace(/[^\d]/g, '');
        saveConfig({ abuseIpdbKey, ipqsKey, proxycheckKey, proxyPort: configuredProxyPort });
        ipOverviewCache = null;
        statusIpCache = null;
      }
      return sendJson(res, 200, {
        proxyPort: configuredProxyPort,
        hasAbuseIpdbKey: Boolean(abuseIpdbKey),
        hasIpqsKey: Boolean(ipqsKey),
        hasProxycheckKey: Boolean(proxycheckKey),
        customRiskApis: customRiskApis.map((a) => ({
          id: a.id,
          name: a.name,
          urlTemplate: a.urlTemplate,
          authType: a.authType,
          headerName: a.headerName || '',
          riskField: a.riskField || '',
          hasKey: Boolean(a.apiKey)
        }))
      });
    }
    if (pathname === '/api/risk-apis') {
      if (req.method === 'POST') {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const name = String(body.name || '').trim();
        const urlTemplate = String(body.urlTemplate || '').trim();
        if (!name || !urlTemplate) {
          return sendJson(res, 400, { error: '请填写平台名称与 API URL 模板' });
        }
        const item = {
          id: `risk_${Date.now()}`,
          name,
          urlTemplate,
          authType: body.authType || 'query',
          headerName: String(body.headerName || '').trim(),
          apiKey: String(body.apiKey || '').trim(),
          riskField: String(body.riskField || '').trim()
        };
        customRiskApis = [...customRiskApis, item];
        saveConfig({ customRiskApis });
        ipOverviewCache = null;
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === 'DELETE') {
        const id = reqUrl.searchParams.get('id');
        customRiskApis = customRiskApis.filter((a) => a.id !== id);
        saveConfig({ customRiskApis });
        ipOverviewCache = null;
        return sendJson(res, 200, { ok: true });
      }
      return sendJson(res, 200, {
        customRiskApis: customRiskApis.map((a) => ({ id: a.id, name: a.name, urlTemplate: a.urlTemplate, hasKey: Boolean(a.apiKey) }))
      });
    }
    if (pathname === '/api/dns') {
      return sendJson(res, 200, await getDnsCheck());
    }
    if (pathname === '/api/local') {
      return sendJson(res, 200, await getLocalNetworkAndTraffic());
    }
    if (pathname === '/api/ping') {
      const host = reqUrl.searchParams.get('host');
      const port = reqUrl.searchParams.get('port') || '443';
      const custom = host ? [{ id: 'custom', label: host, host, port: Number(port) }] : [];
      return sendJson(res, 200, await getLatencySample(custom));
    }
    if (pathname === '/api/connectivity') {
      return sendJson(res, 200, await getConnectivityMatrix());
    }
    if (pathname === '/api/platforms') {
      if (req.method === 'POST') {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const name = String(body.name || '').trim();
        let urlStr = String(body.url || '').trim();
        const riskProfile = body.riskProfile === 'normal' ? 'normal' : body.riskProfile === 'strict_ai' ? 'strict_ai' : 'strict_social';
        if (!name || !urlStr) {
          return sendJson(res, 400, { error: '请填写平台名称和检测 URL' });
        }
        if (!/^https?:\/\//i.test(urlStr)) urlStr = `https://${urlStr}`;
        const item = {
          id: `custom_${Date.now()}`,
          name,
          url: urlStr,
          category: '自定义',
          riskProfile
        };
        customPlatforms = [...customPlatforms, item];
        saveConfig({ customPlatforms });
        return sendJson(res, 200, { ok: true, item, customPlatforms });
      }
      if (req.method === 'DELETE') {
        const id = reqUrl.searchParams.get('id');
        customPlatforms = customPlatforms.filter((p) => p.id !== id);
        saveConfig({ customPlatforms });
        return sendJson(res, 200, { ok: true, customPlatforms });
      }
      return sendJson(res, 200, { customPlatforms });
    }
    if (pathname === '/api/statusbar') {
      return sendJson(res, 200, await getStatusBarSummary());
    }
    if (pathname === '/api/autostart') {
      if (req.method === 'POST') {
        const enable = reqUrl.searchParams.get('enable') !== 'false';
        return sendJson(res, 200, setAutoStartEnabled(enable));
      }
      return sendJson(res, 200, getAutoStartStatus());
    }

    // 静态文件托管
    const safePath = pathname === '/' ? '/index.html' : pathname;
    const filePath = path.normalize(path.join(PUBLIC_DIR, safePath));
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      return fs.createReadStream(filePath).pipe(res);
    }
    res.writeHead(404);
    res.end('Not Found');
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`NetPulse backend listening on http://127.0.0.1:${PORT}`);
});
