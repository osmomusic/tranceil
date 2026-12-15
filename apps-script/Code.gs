/**
 * TranceIL — אישור נרשמים במייל (Google Apps Script)
 *
 * מה זה עושה:
 *  - האתר שולח לכאן כל הרשמה חדשה.
 *  - נשלח מייל לחשבון שפרס את הסקריפט, עם קישורי אישור ודחייה.
 *  - האתר שואל כאן אם ההרשמה אושרה.
 *
 * פריסה: Deploy > New deployment > Web app
 *   Execute as: Me   |   Who has access: Anyone
 * את כתובת ה-Web app (מסתיימת ב-/exec) מעבירים לאתר.
 */
const SITE = 'TranceIL';
const MAX_PER_DAY = 80; // תקרת מיילים ביום, מתחת למכסת Gmail
const TO = ''; // לאן לשלוח את הבקשות. ריק = לחשבון שפרס את הסקריפט

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function esc_(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function page_(title, body) {
  return HtmlService.createHtmlOutput(
    '<div dir="rtl" style="font-family:Arial,sans-serif;max-width:480px;margin:48px auto;padding:24px;border-radius:16px;background:#10111C;color:#F8F9FC;text-align:center">' +
    '<h2 style="margin:0 0 12px">' + esc_(title) + '</h2>' + body + '</div>'
  ).setTitle(SITE);
}

function doPost(e) {
  try {
    const b = JSON.parse((e.postData && e.postData.contents) || '{}');
    if (b.a !== 'register') return json_({ ok: false, e: 'bad' });
    const email = String(b.email || '').trim().toLowerCase().slice(0, 160);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json_({ ok: false, e: 'email' });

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
      const day = 'd_' + Utilities.formatDate(new Date(), 'UTC', 'yyyyMMdd');
      const n = Number(p.getProperty(day) || 0);
      if (n >= MAX_PER_DAY) return json_({ ok: false, e: 'busy' });

      const id = Utilities.getUuid().replace(/-/g, '');
      const k = Utilities.getUuid().replace(/-/g, '');
      p.setProperty('r_' + id, JSON.stringify({ email: email, s: 'pending', k: k, at: Date.now() }));
      p.setProperty(idx, id);
      p.setProperty(day, String(n + 1));

      const base = ScriptApp.getService().getUrl() + '?id=' + id + '&k=' + k + '&a=';
      const when = Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'dd/MM/yyyy HH:mm');
      MailApp.sendEmail({
        to: TO || Session.getEffectiveUser().getEmail(),
        subject: SITE + ': בקשת הרשמה חדשה — ' + email,
        body: 'נרשם חדש מבקש להצטרף ל-' + SITE + '.\n\nאימייל: ' + email + '\nזמן: ' + when +
          '\n\nאישור: ' + base + 'approve\nדחייה: ' + base + 'reject',
        htmlBody: '<div dir="rtl" style="font-family:Arial,sans-serif;font-size:16px;line-height:1.6">' +
          '<h2 style="margin:0 0 8px">בקשת הרשמה חדשה ל-' + SITE + '</h2>' +
          '<p style="margin:0 0 4px"><b>אימייל:</b> <span dir="ltr">' + esc_(email) + '</span></p>' +
          '<p style="margin:0 0 20px"><b>זמן:</b> ' + when + '</p>' +
          '<a href="' + base + 'approve" style="display:inline-block;padding:12px 24px;border-radius:12px;background:#FF8533;color:#16070E;font-weight:bold;text-decoration:none">אישור ההרשמה</a>' +
          '&nbsp;&nbsp;<a href="' + base + 'reject" style="display:inline-block;padding:12px 24px;border-radius:12px;border:1px solid #999;color:#333;text-decoration:none">דחייה</a>' +
          '<p style="color:#777;font-size:13px;margin-top:20px">אחרי לחיצה תופיע בקשת אישור נוספת, כדי שסורקי קישורים במייל לא יאשרו בטעות.</p></div>'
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
  const id = String(q.id || '').replace(/[^a-f0-9]/g, '').slice(0, 40);
  const rec = id ? JSON.parse(p.getProperty('r_' + id) || 'null') : null;

  if (q.a === 'status') return json_({ ok: !!rec, s: rec ? rec.s : 'none' });

  if (q.a === 'approve' || q.a === 'reject') {
    if (!rec || !q.k || q.k !== rec.k) return page_('הקישור לא תקין', '<p>לא נמצאה בקשת הרשמה מתאימה.</p>');
    const ok = q.a === 'approve';
    if (q.go !== '1') {
      const url = ScriptApp.getService().getUrl() + '?id=' + id + '&k=' + rec.k + '&a=' + q.a + '&go=1';
      return page_(ok ? 'לאשר את ההרשמה?' : 'לדחות את ההרשמה?',
        '<p dir="ltr" style="font-size:18px">' + esc_(rec.email) + '</p>' +
        '<a target="_top" href="' + url + '" style="display:inline-block;margin-top:12px;padding:12px 28px;border-radius:12px;background:#FF8533;color:#16070E;font-weight:bold;text-decoration:none">' +
        (ok ? 'כן, לאשר' : 'כן, לדחות') + '</a>');
    }
    rec.s = ok ? 'ok' : 'rej';
    rec.done = Date.now();
    p.setProperty('r_' + id, JSON.stringify(rec));
    return page_(ok ? 'ההרשמה אושרה' : 'ההרשמה נדחתה',
      '<p dir="ltr">' + esc_(rec.email) + '</p><p>אפשר לסגור את החלון.</p>');
  }
  return page_(SITE, '<p>שירות אישור הנרשמים פעיל.</p>');
}
