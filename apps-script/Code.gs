/**
 * TranceIL — אישור נרשמים ואירועים במייל (Google Apps Script)
 *
 * מה זה עושה:
 *  - האתר שולח לכאן כל הרשמה חדשה.
 *  - נשלח מייל לחשבון שפרס את הסקריפט, עם קישורי אישור ודחייה.
 *  - האתר שואל כאן אם ההרשמה אושרה.
 *  - אירועים שנשלחים מהטופס באתר מגיעים באותה דרך: מייל אישור, ואחרי האישור האתר מושך אותם מכאן ללוח.
 *
 * פריסה: Deploy > New deployment > Web app
 *   Execute as: Me   |   Who has access: Anyone
 * את כתובת ה-Web app (מסתיימת ב-/exec) מעבירים לאתר.
 */
const SITE = 'TranceIL';
const MAX_PER_DAY = 80; // תקרת מיילים ביום, מתחת למכסת Gmail
const MAX_EVENTS_PER_DAY = 30; // תקרת אירועים שנשלחים לאישור ביום
const TO = ''; // לאן לשלוח את הבקשות. ריק = לחשבון שפרס את הסקריפט
const SITE_URL = 'https://osmomusic.github.io/tranceil/'; // קישורי האישור במייל נפתחים באתר, והאתר פונה לכאן

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function esc_(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
/** נייד ישראלי (05X ועוד 7 ספרות שמתחילות ב-2 עד 9) או מספר בינלאומי שמתחיל ב-+.
 *  מספרים מפוברקים נדחים: 0 או 1 מיד אחרי הקידומת, חמש ספרות זהות ברצף, פחות משלוש ספרות שונות, רצפים. */
function phone_(v) {
  var p = String(v||'').replace(/[\s\-().]/g,'');if(/^(\+|00)?972/.test(p))p='0'+p.replace(/^(\+|00)?972/,'').replace(/^0/,'');
  var fake = function (d) { return /(\d)\1{4}/.test(d)||d.split('').filter(function (x, i, a) { return a.indexOf(x) === i; }).length < 3||'01234567890123456789'.indexOf(d) >= 0||'98765432109876543210'.indexOf(d) >= 0; };
  if(/^05\d{8}$/.test(p)){ var sub = p.slice(3); return/^05[0-689]/.test(p)&&/^[2-9]/.test(sub)&&!fake(sub)? p : null; }
  if(/^0/.test(p))return null;
  return/^\+[1-9]\d{7,14}$/.test(p)&&!fake(p.slice(-7))? p : null;
}
function page_(title, body) {
  return HtmlService.createHtmlOutput(
    '<div dir="rtl" style="font-family:Arial,sans-serif;max-width:480px;margin:48px auto;padding:24px;border-radius:16px;background:#10111C;color:#F8F9FC;text-align:center">' +
    '<h2 style="margin:0 0 12px">' + esc_(title) + '</h2>' + body + '</div>'
  ).setTitle(SITE);
}

/* ---------- אירועים: נשלחים מהטופס באתר, מאושרים במייל, ואז מוגשים לאתר ---------- */

function today_() { return Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy-MM-dd'); }
function text_(v, n) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n); }
function evId_(v) { return String(v || '').replace(/[^a-f0-9]/g, '').slice(0, 40); }
function evOut_(r) { return { n: r.n, d: r.d, g: r.g || '', p: r.p }; }

/** אירוע חדש: בדיקה, שמירה כממתין, ומייל עם קישורי אישור ודחייה. */
function eventNew_(b) {
  const n = text_(b.n, 80), g = text_(b.g, 40), pl = text_(b.p, 80), by = text_(b.by, 160), d = String(b.d || '');
  if (n.length < 3) return json_({ ok: false, e: 'name' });
  if (pl.length < 2) return json_({ ok: false, e: 'place' });
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  const dt = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
  const today = today_(), max = String(+today.slice(0, 4) + 2) + today.slice(4);
  if (!dt || dt.getUTCMonth() !== +m[2] - 1 || dt.getUTCDate() !== +m[3] || d < today || d > max) return json_({ ok: false, e: 'date' });

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const p = PropertiesService.getScriptProperties();
    const all = p.getProperties();
    // ניקוי: אירועים שעברו לפני יותר משבוע יוצאים מהאחסון
    const old = Utilities.formatDate(new Date(Date.now() - 7 * 864e5), 'Asia/Jerusalem', 'yyyy-MM-dd');
    Object.keys(all).forEach(function (key) {
      if (key.indexOf('v_') !== 0) return;
      var r = null; try { r = JSON.parse(all[key]); } catch (err) {}
      if (!r || r.d < old) { p.deleteProperty(key); if (r && r.x) p.deleteProperty(r.x); }
    });
    const idx = 'w_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, n.toLowerCase() + '|' + d, Utilities.Charset.UTF_8)).slice(0, 22);
    const known = p.getProperty(idx);
    if (known) {
      const was = JSON.parse(p.getProperty('v_' + known) || 'null');
      if (was) return json_({ ok: true, dup: true, s: was.s }); // אותו אירוע באותו תאריך: לא שולחים מייל נוסף
    }
    const day = 'dv_' + Utilities.formatDate(new Date(), 'UTC', 'yyyyMMdd');
    const cnt = Number(p.getProperty(day) || 0);
    if (cnt >= MAX_EVENTS_PER_DAY) return json_({ ok: false, e: 'busy' });

    const id = Utilities.getUuid().replace(/-/g, '');
    const k = Utilities.getUuid().replace(/-/g, '');
    p.setProperty('v_' + id, JSON.stringify({ n: n, d: d, g: g, p: pl, by: by, s: 'pending', k: k, x: idx, at: Date.now() }));
    p.setProperty(idx, id);
    p.setProperty(day, String(cnt + 1));

    const base = SITE_URL + '?evt=' + id + '&k=' + k + '&do=';
    const date = m[3] + '/' + m[2] + '/' + m[1];
    const row = function (l, v, ltr) { return v ? '<p style="margin:0 0 4px"><b>' + l + ':</b> ' + (ltr ? '<span dir="ltr">' + esc_(v) + '</span>' : esc_(v)) + '</p>' : ''; };
    MailApp.sendEmail({
      to: TO || Session.getEffectiveUser().getEmail(),
      subject: SITE + ': אירוע חדש לאישור — ' + n,
      body: 'אירוע חדש נשלח ללוח האירועים של ' + SITE + '.\n\nשם: ' + n + '\nתאריך: ' + date + '\nמקום: ' + pl + (g ? '\nסגנון: ' + g : '') + (by ? '\nנשלח על ידי: ' + by : '') +
        '\n\nאישור והעלאה ללוח: ' + base + 'approve\nדחייה: ' + base + 'reject',
      htmlBody: '<div dir="rtl" style="font-family:Arial,sans-serif;font-size:16px;line-height:1.6">' +
        '<h2 style="margin:0 0 8px">אירוע חדש לאישור ב-' + SITE + '</h2>' +
        row('שם האירוע', n) + row('תאריך', date, true) + row('מקום', pl) + row('סגנון', g) + row('נשלח על ידי', by, true) +
        '<p style="margin:16px 0 0"><a href="' + base + 'approve" style="display:inline-block;padding:12px 24px;border-radius:12px;background:#FF8533;color:#16070E;font-weight:bold;text-decoration:none">אישור והעלאה ללוח</a>' +
        '&nbsp;&nbsp;<a href="' + base + 'reject" style="display:inline-block;padding:12px 24px;border-radius:12px;border:1px solid #999;color:#333;text-decoration:none">דחייה</a></p>' +
        '<p style="color:#777;font-size:13px;margin-top:20px">הקישור נפתח באתר, ושם מאשרים בלחיצה נוספת. אחרי האישור האירוע מופיע בלוח לכל הגולשים. כדי להוריד אירוע שאושר, פותחים שוב את הקישור ובוחרים דחייה.</p></div>'
    });
    return json_({ ok: true, s: 'pending' });
  } finally {
    lock.releaseLock();
  }
}

/** החלטה על אירוע מתוך חלון האישור באתר. אפשר לשנות החלטה בפתיחה חוזרת של הקישור. */
function eventDecide_(b) {
  const p = PropertiesService.getScriptProperties();
  const id = evId_(b.id);
  const rec = id ? JSON.parse(p.getProperty('v_' + id) || 'null') : null;
  if (!rec || !b.k || b.k !== rec.k) return json_({ ok: false, e: 'link' });
  if (b.s !== 'ok' && b.s !== 'rej') return json_({ ok: false, e: 'bad' });
  rec.s = b.s;
  rec.done = Date.now();
  p.setProperty('v_' + id, JSON.stringify(rec));
  CacheService.getScriptCache().remove('events');
  const o = evOut_(rec); o.ok = true; o.s = rec.s; o.by = rec.by || '';
  return json_(o);
}

/** האירועים המאושרים שעוד לא עברו, לפי תאריך. */
function eventsList_() {
  const cache = CacheService.getScriptCache(), today = today_();
  const hit = cache.get('events');
  if (hit) { try { const c = JSON.parse(hit); if (c.day === today) return c.list; } catch (err) {} }
  const all = PropertiesService.getScriptProperties().getProperties(), list = [];
  Object.keys(all).forEach(function (key) {
    if (key.indexOf('v_') !== 0) return;
    var r = null; try { r = JSON.parse(all[key]); } catch (err) {}
    if (r && r.s === 'ok' && r.d >= today) list.push(evOut_(r));
  });
  list.sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : 0; });
  try { cache.put('events', JSON.stringify({ day: today, list: list }), 300); } catch (err) {}
  return list;
}

function doPost(e) {
  try {
    const b = JSON.parse((e.postData && e.postData.contents) || '{}');
    if (b.a === 'decide') {
      const p0 = PropertiesService.getScriptProperties();
      const did = String(b.id || '').replace(/[^a-f0-9]/g, '').slice(0, 40);
      const rec0 = did ? JSON.parse(p0.getProperty('r_' + did) || 'null') : null;
      if (!rec0 || !b.k || b.k !== rec0.k) return json_({ ok: false, e: 'link' });
      if (b.s !== 'ok' && b.s !== 'rej') return json_({ ok: false, e: 'bad' });
      rec0.s = b.s;
      rec0.done = Date.now();
      p0.setProperty('r_' + did, JSON.stringify(rec0));
      return json_({ ok: true, s: rec0.s, email: rec0.email, phone: rec0.phone || '' });
    }
    if (b.a === 'event') return eventNew_(b);
    if (b.a === 'evdecide') return eventDecide_(b);
    if (b.a !== 'register') return json_({ ok: false, e: 'bad' });
    const email = String(b.email || '').trim().toLowerCase().slice(0, 160);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json_({ ok: false, e: 'email' });
    const phone = phone_(b.phone);
    if (!phone) return json_({ ok: false, e: 'phone' });

    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const p = PropertiesService.getScriptProperties();
      const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, email, Utilities.Charset.UTF_8);
      const idx = 'e_' + Utilities.base64EncodeWebSafe(digest).slice(0, 22);
      const known = p.getProperty(idx);
      if (known) {
        const old = JSON.parse(p.getProperty('r_' + known) || 'null');
        if (old) return json_({ ok: true, id: known, s: old.s }); // אותה כתובת: לא שולחים מייל נוסף
      }
      const pidx = 'p_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, phone, Utilities.Charset.UTF_8)).slice(0, 22);
      if (p.getProperty(pidx)) return json_({ ok: false, e: 'phoneUsed' }); // מספר אחד, חשבון אחד
      const day = 'd_' + Utilities.formatDate(new Date(), 'UTC', 'yyyyMMdd');
      const n = Number(p.getProperty(day) || 0);
      if (n >= MAX_PER_DAY) return json_({ ok: false, e: 'busy' });

      const id = Utilities.getUuid().replace(/-/g, '');
      const k = Utilities.getUuid().replace(/-/g, '');
      p.setProperty('r_' + id, JSON.stringify({ email: email, phone: phone, s: 'pending', k: k, at: Date.now() }));
      p.setProperty(idx, id);
      p.setProperty(pidx, id);
      p.setProperty(day, String(n + 1));

      const base = SITE_URL + '?appr=' + id + '&k=' + k + '&do=';
      const when = Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'dd/MM/yyyy HH:mm');
      MailApp.sendEmail({
        to: TO || Session.getEffectiveUser().getEmail(),
        subject: SITE + ': בקשת הרשמה חדשה — ' + email,
        body: 'נרשם חדש מבקש להצטרף ל-' + SITE + '.\n\nאימייל: ' + email + '\nטלפון: ' + phone + '\nזמן: ' + when +
          '\n\nאישור: ' + base + 'approve\nדחייה: ' + base + 'reject',
        htmlBody: '<div dir="rtl" style="font-family:Arial,sans-serif;font-size:16px;line-height:1.6">' +
          '<h2 style="margin:0 0 8px">בקשת הרשמה חדשה ל-' + SITE + '</h2>' +
          '<p style="margin:0 0 4px"><b>אימייל:</b> <span dir="ltr">' + esc_(email) + '</span></p>' +
          '<p style="margin:0 0 4px"><b>טלפון:</b> <span dir="ltr">' + esc_(phone) + '</span></p>' +
          '<p style="margin:0 0 20px"><b>זמן:</b> ' + when + '</p>' +
          '<a href="' + base + 'approve" style="display:inline-block;padding:12px 24px;border-radius:12px;background:#FF8533;color:#16070E;font-weight:bold;text-decoration:none">אישור ההרשמה</a>' +
          '&nbsp;&nbsp;<a href="' + base + 'reject" style="display:inline-block;padding:12px 24px;border-radius:12px;border:1px solid #999;color:#333;text-decoration:none">דחייה</a>' +
          '<p style="color:#777;font-size:13px;margin-top:20px">הקישור נפתח באתר, ושם מאשרים בלחיצה נוספת. כך סורקי קישורים במייל לא יאשרו בטעות.</p></div>'
      });
      return json_({ ok: true, id: id, s: 'pending' });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return json_({ ok: false, e: 'error' });
  }
}

function doGet(e) {
  const q = (e && e.parameter) || {};
  const p = PropertiesService.getScriptProperties();

  if (q.a === 'events') return json_({ ok: true, events: eventsList_() });
  if (q.a === 'evinfo') {
    const eid = evId_(q.id);
    const ev = eid ? JSON.parse(p.getProperty('v_' + eid) || 'null') : null;
    if (!ev || !q.k || q.k !== ev.k) return json_({ ok: false, e: 'link' });
    const o = evOut_(ev); o.ok = true; o.s = ev.s; o.by = ev.by || '';
    return json_(o);
  }
  const id = String(q.id || '').replace(/[^a-f0-9]/g, '').slice(0, 40);
  const rec = id ? JSON.parse(p.getProperty('r_' + id) || 'null') : null;

  if (q.a === 'status') return json_({ ok: !!rec, s: rec ? rec.s : 'none' });

  if (q.a === 'info') {
    if (!rec || !q.k || q.k !== rec.k) return json_({ ok: false, e: 'link' });
    return json_({ ok: true, s: rec.s, email: rec.email, phone: rec.phone || '' });
  }
  return page_(SITE, '<p>שירות האישורים פעיל.</p>');
}
