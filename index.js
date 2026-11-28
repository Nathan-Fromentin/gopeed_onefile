// Extension Gopeed : téléchargement 1fichier.com avec un compte gratuit.
// Flux : connexion (cookie SID) -> page du fichier -> envoi du formulaire "adz" -> lien direct.

var BASE = "https://1fichier.com";

function settings() {
  var s = gopeed.settings || {};
  return {
    email: (s.email || "").trim(),
    password: s.password || "",
    filePassword: s.filePassword || "",
    maxWait: (function (v) { v = parseInt(v, 10); return isNaN(v) || v < 0 ? 50 : v; })(s.maxWait),
    ua: (s.ua || "").trim() ||
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  };
}

// Gopeed n'affiche que les MessageError ; les Error classiques sont juste journalisées.
function fail(msg) {
  if (typeof MessageError === "function") throw new MessageError(msg);
  fail(msg);
}

// Erreur "il faut attendre" : porte le délai en secondes, pour pouvoir patienter puis réessayer.
function WaitError(seconds, msg) {
  this.seconds = seconds;
  this.message = msg;
}

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

function fmtDelay(sec) {
  sec = Math.max(0, Math.ceil(sec));
  if (sec < 60) return sec + " s";
  var m = Math.floor(sec / 60), r = sec % 60;
  return m + " min" + (r ? " " + r + " s" : "");
}

function log(msg) {
  try { gopeed.logger.info("[1fichier] " + msg); } catch (e) {}
}

function formEncode(obj) {
  var parts = [];
  for (var k in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, k)) {
      parts.push(encodeURIComponent(k) + "=" + encodeURIComponent(obj[k]));
    }
  }
  return parts.join("&");
}

function getSetCookies(resp) {
  if (resp.headers && typeof resp.headers.getSetCookie === "function") {
    return resp.headers.getSetCookie();
  }
  var raw = resp.headers.get("set-cookie");
  return raw ? raw.split(/,(?=\s*[A-Za-z0-9_\-]+=)/) : [];
}

function findSid(resp) {
  var cookies = getSetCookies(resp);
  for (var i = 0; i < cookies.length; i++) {
    var m = /^\s*SID=([^;]+)/.exec(cookies[i]);
    if (m && m[1] && m[1] !== "deleted") return m[1];
  }
  return null;
}

function storageGet(key) {
  try { return gopeed.storage.get(key) || null; } catch (e) { return null; }
}
function storageSet(key, value) {
  try { gopeed.storage.set(key, value); } catch (e) {}
}

function baseHeaders(cfg, sid) {
  var h = {
    "User-Agent": cfg.ua,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.8",
  };
  // LG=fr force la langue française pour des messages prévisibles
  h["Cookie"] = "LG=fr" + (sid ? "; SID=" + sid : "");
  return h;
}

async function isSessionValid(cfg, sid) {
  var resp = await fetch(BASE + "/console/index.pl", {
    headers: baseHeaders(cfg, sid),
    redirect: "manual",
    credentials: "omit",
  });
  return resp.status === 200;
}

async function login(cfg) {
  var resp = await fetch(BASE + "/login.pl", {
    method: "POST",
    headers: Object.assign(baseHeaders(cfg, null), {
      "Content-Type": "application/x-www-form-urlencoded",
      "Origin": BASE,
      "Referer": BASE + "/login.pl",
    }),
    body: formEncode({ mail: cfg.email, pass: cfg.password, lt: "on", purge: "off", valider: "Envoyer" }),
    redirect: "manual",
    credentials: "omit",
  });
  var sid = findSid(resp);
  if (!sid) {
    var text = "";
    try { text = await resp.text(); } catch (e) {}
    if (/captcha/i.test(text)) {
      fail("1fichier demande un captcha : connectez-vous une fois sur 1fichier.com dans votre navigateur, puis réessayez.");
    }
    fail("Connexion à 1fichier échouée : vérifiez l'e-mail et le mot de passe dans les paramètres de l'extension.");
  }
  return sid;
}

async function getSid(cfg) {
  if (!cfg.email || !cfg.password) {
    fail("Renseignez l'e-mail et le mot de passe 1fichier dans les paramètres de l'extension.");
  }
  var key = "sid:" + cfg.email.toLowerCase();
  var sid = storageGet(key);
  if (sid && (await isSessionValid(cfg, sid))) {
    return sid;
  }
  log("Connexion au compte " + cfg.email);
  sid = await login(cfg);
  storageSet(key, sid);
  return sid;
}

function normalizeUrl(url) {
  var u = new URL(url);
  // Format standard : https://1fichier.com/?abcdef12345&af=xxx
  var q = (u.search || "").replace(/^\?/, "").split("&")[0];
  if (!q || q.indexOf("=") !== -1) {
    fail("Lien 1fichier non reconnu : " + url);
  }
  return { id: q, url: BASE + "/?" + q };
}

// Lit une réponse HTML. Si 1fichier renvoie directement le fichier (redirection suivie, téléchargement
// direct activé...), on ne lit SURTOUT PAS le corps : charger plusieurs Go en mémoire fige Gopeed.
function isFileResponse(resp) {
  var ct = (resp.headers.get("content-type") || "").toLowerCase();
  var cd = (resp.headers.get("content-disposition") || "").toLowerCase();
  var len = parseInt(resp.headers.get("content-length") || "0", 10);
  return /attachment/.test(cd) || (ct && !/text\/html|text\/plain|application\/xhtml/.test(ct)) || len > 5e6;
}
async function readHtml(resp) {
  if (isFileResponse(resp)) {
    log("Réponse fichier détectée (" + (resp.headers.get("content-type") || "?") + "), corps non lu");
    try { if (resp.body && resp.body.cancel) resp.body.cancel(); } catch (e) {}
    return { fileUrl: resp.url || null, html: "" };
  }
  return { fileUrl: null, html: await resp.text() };
}

function decodeHtml(s) {
  return s
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
    .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(parseInt(n, 10)); })
    .trim();
}

function attr(tag, name) {
  var re = new RegExp("\\b" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i");
  var m = re.exec(tag);
  return m ? decodeHtml(m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]) : null;
}

function parseSize(str) {
  var m = /([\d.,]+)\s*(o|ko|mo|go|to|b|kb|mb|gb|tb)\b/i.exec(str || "");
  if (!m) return 0;
  var n = parseFloat(m[1].replace(",", "."));
  var mult = { o: 1, b: 1, ko: 1e3, kb: 1e3, mo: 1e6, mb: 1e6, go: 1e9, gb: 1e9, to: 1e12, tb: 1e12 };
  return Math.round(n * (mult[m[2].toLowerCase()] || 1));
}

// Infos fichier via l'endpoint public check_links.pl : "URL;nom;taille"
async function fetchInfo(cfg, fileUrl) {
  try {
    var resp = await fetch(BASE + "/check_links.pl", {
      method: "POST",
      headers: Object.assign(baseHeaders(cfg, null), { "Content-Type": "application/x-www-form-urlencoded" }),
      body: "links[]=" + encodeURIComponent(fileUrl),
      credentials: "omit",
    });
    var text = (await resp.text()).trim();
    var parts = text.split(/\r?\n/)[0].split(";");
    if (parts.length >= 3) {
      if (/NOT FOUND/i.test(parts[2]) || /NOT FOUND/i.test(parts[1])) {
        fail("Fichier introuvable ou supprimé sur 1fichier.");
      }
      var size = parseInt(parts[parts.length - 1], 10);
      return { name: parts.slice(1, parts.length - 1).join(";"), size: isNaN(size) ? 0 : size };
    }
  } catch (e) {
    if (/introuvable/.test(e.message)) throw e;
    log("check_links.pl indisponible : " + e.message);
  }
  return { name: "", size: 0 };
}

function infoFromPage(html) {
  var name = "", size = 0, m;
  m = /(?:Nom du fichier|File name|Nom)\s*:\s*<\/td>\s*<td[^>]*>\s*(?:<[^>]+>\s*)*([^<]+)</i.exec(html);
  if (m) name = decodeHtml(m[1]);
  m = /(?:Taille|Size)\s*:\s*<\/td>\s*<td[^>]*>\s*(?:<[^>]+>\s*)*([^<]+)</i.exec(html);
  if (m) size = parseSize(m[1]);
  // Nouvelle mise en page : <span class="tier-name">nom</span> <span class="tier-feat">2.62 Go</span>
  if (!name && (m = /class\s*=\s*["']tier-name["'][^>]*>([^<]+)</i.exec(html))) name = decodeHtml(m[1]);
  if (!size && (m = /class\s*=\s*["']tier-feat["'][^>]*>([^<]+)</i.exec(html))) size = parseSize(m[1]);
  return { name: name, size: size };
}

// Inspiré de OneFichierCom (pyLoad) : WAIT_PATTERN, DL_LIMIT_PATTERN, TEMP_OFFLINE_PATTERN.
function checkPageErrors(html) {
  var m;
  if ((m = /(?:vous devez attendre|you must wait)[^<]*?(\d+)\s*min/i.exec(html))) {
    var min = parseInt(m[1], 10);
    throw new WaitError(min * 60, "Limite gratuite 1fichier : attendez " + min + " minute(s) avant le prochain téléchargement.");
  }
  if (/vous devez attendre|you must wait/i.test(html)) {
    throw new WaitError(5 * 60, "Limite gratuite 1fichier : un délai d'attente est imposé avant le prochain téléchargement.");
  }
  if (/un seul (?:fichier|t[ée]l[ée]chargement)|one (?:file|download) at|d[ée]j[àa] en cours de t[ée]l[ée]chargement/i.test(html)) {
    throw new WaitError(5 * 60, "1fichier : un téléchargement est déjà en cours depuis votre IP (1 seul à la fois en gratuit).");
  }
  if (/en maintenance|in maintenance|forte demande|high demand/i.test(html)) {
    throw new WaitError(5 * 60, "1fichier est temporairement limité (maintenance ou forte demande).");
  }
  if (/n'existe pas|a [ée]t[ée] supprim[ée]|has been deleted|does not exist|not found/i.test(html)) {
    fail("Fichier introuvable ou supprimé sur 1fichier.");
  }
}

// Compte à rebours du bouton "Téléchargement gratuit" (var ct = 60;)
function parseCountdown(html) {
  var m = /var\s+ct\s*=\s*(\d+)/.exec(html || "");
  return m ? parseInt(m[1], 10) : 0;
}

function findDirectLink(html) {
  var re = /href\s*=\s*["'](https?:\/\/[a-z0-9\-]+\.1fichier\.com\/[^"']+)["']/gi;
  var m, best = null;
  while ((m = re.exec(html))) {
    var link = decodeHtml(m[1]);
    // Les liens de téléchargement sont sur aXX.1fichier.com/cXXXX
    if (/^https?:\/\/a-?\d+\.1fichier\.com\/c/i.test(link)) return link;
    if (!best && !/^https?:\/\/(?:www\.|img\.|static\.)/i.test(link) && /\/c\d/i.test(link)) best = link;
  }
  return best;
}

function parseForm(html) {
  var forms = html.match(/<form\b[\s\S]*?<\/form>/gi) || [];
  for (var i = 0; i < forms.length; i++) {
    var f = forms[i];
    var openTag = /<form\b[^>]*>/i.exec(f)[0];
    // Ancien formulaire : champ caché "adz". Nouveau (2026) : <form id="f1" method="post"> sans champ caché,
    // le bouton "Téléchargement gratuit" (#dlw) soumet simplement le formulaire.
    var isDlForm = /name\s*=\s*["']?adz/i.test(f) || /name\s*=\s*["']?pass\b/i.test(f) ||
      attr(openTag, "id") === "f1" || /id\s*=\s*["']?dlw\b/i.test(f);
    if (!isDlForm || (attr(openTag, "method") || "get").toLowerCase() !== "post") continue;
    var data = {};
    var inputs = f.match(/<input\b[^>]*>/gi) || [];
    var hasPass = false;
    for (var j = 0; j < inputs.length; j++) {
      var name = attr(inputs[j], "name");
      if (!name) continue;
      var type = (attr(inputs[j], "type") || "text").toLowerCase();
      if (type === "hidden") data[name] = attr(inputs[j], "value") || "";
      if (name === "pass") hasPass = true;
    }
    return { action: attr(openTag, "action"), data: data, hasPass: hasPass };
  }
  return null;
}

async function getDirectLink(cfg, target, sid, info, countdownDone) {
  // 1. Page du fichier (si "téléchargement direct" est activé dans le compte, on reçoit une redirection)
  var resp = await fetch(target.url, { headers: baseHeaders(cfg, sid), redirect: "manual", credentials: "omit" });
  var directUrl = null;
  var html = "";
  if (resp.status >= 300 && resp.status < 400) {
    directUrl = resp.headers.get("location");
  } else {
    var page = await readHtml(resp);
    html = page.html;
    if (page.fileUrl) directUrl = page.fileUrl;
    var pageInfo = infoFromPage(html);
    if (!info.name) info.name = pageInfo.name;
    if (!info.size) info.size = pageInfo.size;
    if (!directUrl) directUrl = findDirectLink(html);
  }
  log("Page du fichier : HTTP " + resp.status + (directUrl ? ", lien direct trouvé" : ", envoi du formulaire"));

  // 2. Envoi du formulaire pour obtenir le lien
  if (!directUrl) {
    var form = parseForm(html);
    if (!form) {
      checkPageErrors(html);
      fail("Impossible de trouver le formulaire de téléchargement sur la page 1fichier (le site a peut-être changé).");
    }
    if (form.hasPass) {
      if (!cfg.filePassword) fail("Ce fichier 1fichier est protégé par un mot de passe : renseignez-le dans les paramètres de l'extension.");
      form.data.pass = cfg.filePassword;
    }
    var action = form.action ? new URL(form.action, target.url).toString() : target.url;
    var resp2 = await fetch(action, {
      method: "POST",
      headers: Object.assign(baseHeaders(cfg, sid), {
        "Content-Type": "application/x-www-form-urlencoded",
        "Origin": BASE,
        "Referer": target.url,
      }),
      body: formEncode(form.data),
      redirect: "manual",
      credentials: "omit",
    });
    log("Formulaire envoyé : HTTP " + resp2.status);
    if (resp2.status >= 300 && resp2.status < 400) {
      directUrl = resp2.headers.get("location");
    } else {
      var page2 = await readHtml(resp2);
      var html2 = page2.html;
      directUrl = page2.fileUrl || findDirectLink(html2);
      if (!directUrl) {
        checkPageErrors(html2);
        var ct = parseCountdown(html2) || parseCountdown(html);
        if (ct && !countdownDone) {
          throw new WaitError(ct + 1, "Compte à rebours 1fichier (" + ct + " s) avant le téléchargement gratuit.");
        }
        if (/mot de passe|password/i.test(html2) && form.hasPass) {
          fail("Mot de passe du fichier incorrect.");
        }
        fail("Lien de téléchargement introuvable après validation du formulaire 1fichier.");
      }
    }
  }

  return new URL(directUrl, target.url).toString();
}

// Comme pyLoad : si 1fichier impose une attente, on patiente puis on réessaie,
// tant que le total reste sous "maxWait" secondes. Au-delà, on affiche le temps restant.
// Gopeed 2.x coupe une extension au bout de 60 s, d'où la valeur par défaut de 50 s.
async function resolveWithWait(cfg, target, sid, info) {
  var key = "nextFreeAt";
  var started = Date.now();
  var countdownDone = false;
  for (var attempt = 0; attempt < 10; attempt++) {
    var waitLeft = (parseInt(storageGet(key) || "0", 10) || 0) - Date.now();
    if (waitLeft > 0) {
      if (Date.now() - started + waitLeft > cfg.maxWait * 1000) {
        fail("Limite gratuite 1fichier : prochain téléchargement possible dans " + fmtDelay(waitLeft / 1000) + ". Relancez la tâche ensuite.");
      }
      log("Attente de " + fmtDelay(waitLeft / 1000) + " (délai imposé par 1fichier)");
      await sleep(waitLeft);
    }
    try {
      var link = await getDirectLink(cfg, target, sid, info, countdownDone);
      storageSet(key, "0");
      return link;
    } catch (e) {
      if (!(e instanceof WaitError)) throw e;
      log(e.message + " (" + fmtDelay(e.seconds) + ")");
      if (/Compte à rebours/.test(e.message)) countdownDone = true;
      else storageSet(key, String(Date.now() + e.seconds * 1000));
      if (Date.now() - started + e.seconds * 1000 > cfg.maxWait * 1000) {
        fail(e.message + " Réessayez dans " + fmtDelay(e.seconds) + ".");
      }
      log("Nouvel essai dans " + fmtDelay(e.seconds));
      await sleep(e.seconds * 1000);
      storageSet(key, "0");
    }
  }
  fail("1fichier : trop de tentatives, réessayez plus tard.");
}

gopeed.events.onResolve(async function (ctx) {
  var cfg = settings();
  var target = normalizeUrl(ctx.req.url);
  var sid = await getSid(cfg);

  var info = await fetchInfo(cfg, target.url);

  var directUrl = await resolveWithWait(cfg, target, sid, info);
  var name = info.name || decodeURIComponent(directUrl.split("/").pop().split("?")[0]) || target.id;
  log("Lien obtenu pour " + name);

  var file = {
    name: name,
    req: {
      url: directUrl,
      extra: {
        header: {
          "User-Agent": cfg.ua,
          "Referer": target.url,
          "Cookie": "SID=" + sid,
        },
      },
    },
  };
  if (info.size) file.size = info.size;

  // Pas de "name" au niveau ressource : un seul fichier, pas de sous-dossier créé
  ctx.res = { files: [file] };
});
