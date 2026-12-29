const PRIVACY_ALIAS_EXACT = new Set([
  "privaterelay.appleid.com",
  "private.icloud.com",
  "duck.com",
  "mozmail.com",
  "relay.firefox.com",
]);
const PRIVACY_ALIAS_SUFFIXES = [".mozmail.com"];

const DISPOSABLE_DOMAINS = new Set([

  "mailinator.com", "mailinator.net", "mailinator.org", "mailinator2.com",
  "notmailinator.com", "mailinater.com", "tradermail.info", "sogetthis.com",
  "spamherelots.com", "thisisnotmyrealemail.com", "zippymail.info",
  "bobmail.info", "chammy.info", "devnullmail.com", "letthemeatspam.com",
  "reallymymail.com", "reconmail.com", "safetymail.info", "safetypost.de",
  "sendspamhere.com", "spamthisplease.com", "veryrealemail.com",

  "guerrillamail.com", "guerrillamail.net", "guerrillamail.org",
  "guerrillamail.biz", "guerrillamail.de", "guerrillamail.info",
  "guerrillamailblock.com", "sharklasers.com", "grr.la", "spam4.me",
  "pokemail.net",

  "10minutemail.com", "10minutemail.net", "10minutemail.org",
  "10minutemail.co.uk", "10minutemail.de", "10minutemail.ru",
  "10minutemail.be", "10minutemail.cf", "10minutemail.ga",
  "10minutemail.gq", "10minutemail.ml", "10minutemail.tk",
  "10minemail.com", "10mail.com", "10mail.org", "10minutemailbox.com",
  "20minutemail.com", "20minutemail.it", "30minutemail.com",
  "60minutemail.com", "12minutemail.com", "12minutemail.net",
  "1secmail.com", "1secmail.net", "1secmail.org", "1secmail.xyz",
  "5ymail.com",

  "temp-mail.org", "temp-mail.com", "temp-mail.io", "temp-mail.net",
  "temp-mail.ru", "tempmail.com", "tempmail.net", "tempmail.org",
  "tempmail.io", "tempmail.co", "tempmail.de", "tempmail.ru",
  "tempmail.us", "tempmailo.com", "tempmailaddress.com", "tempmailer.com",
  "tempmailer.de", "tempinbox.com", "tempinbox.co.uk", "tempe-mail.com",
  "tempemail.com", "tempemail.net", "tempemail.org", "tempemail.biz",
  "temporarymail.com", "temporaryinbox.com", "temporaryemail.net",
  "tmpmail.com", "tmpmail.org", "tmpmail.net", "tmpeml.com", "tmpbox.net",
  "tmail.com", "tmail.ws", "tmailinator.com", "mytemp.email",
  "mytempmail.com", "tempail.com", "tempail.net", "tempm.com",
  "tempr.email", "temp-mailbox.com", "tempemail.co.za",

  "yopmail.com", "yopmail.fr", "yopmail.net", "yopmail.org",
  "yopmail.pp.ua", "yopmail.gq", "yopmail.cf",

  "throwawaymail.com", "throwaway.email", "throwawaymail.pp.ua",
  "dispostable.com", "disposablemail.com", "disposableinbox.com",
  "disposableemailaddresses.com", "disposeamail.com", "disposable-email.ml",
  "getnada.com", "nada.email", "getairmail.com", "inboxbear.com",
  "burnermail.io", "burner.kiwi", "maildrop.cc", "mailnesia.com",
  "mailcatch.com", "mailsac.com", "mailhazard.com", "mailhazard.us",
  "mailforspam.com", "mailtothis.com", "mailtemp.info", "mailtemp.net",
  "mailtemp.org", "mailtemp.email", "mail-temp.com", "mail-temp.net",
  "mail-temp.org", "mailtemporaire.fr", "mail-temporaire.fr",
  "mail-temporaire.com", "mailtemporaire.com", "mailzilla.com",
  "mailzilla.org", "mailtrash.net", "mailseal.de", "mailshun.com",
  "fakeinbox.com", "fakemailgenerator.com", "fakemail.net",
  "fake-mail.com", "fakedemail.com", "fakemailz.com", "emailfake.com",
  "email-fake.com", "email-fake.net", "email-fake.org",
  "spamgourmet.com", "spamgourmet.net", "spamgourmet.org",
  "spambox.us", "spambox.xyz", "spambog.com", "spambog.de",
  "spambog.net", "spambog.ru", "spamcero.com", "spamfree24.org",
  "spamfree24.de", "spamfree24.eu", "spamfree24.info", "spamfree24.net",
  "spamgoes.in", "spamhole.com", "spamify.com", "spaml.com", "spaml.de",
  "spammotel.com", "spamoff.de", "spamslicer.com", "spamspot.com",
  "spamthis.co.uk", "spamtrail.com", "spamwc.de", "spamwc.cf",
  "spamwc.ga", "spamwc.gq", "spamwc.ml", "spamwc.tk",
  "trashmail.com", "trashmail.net", "trashmail.org", "trashmail.de",
  "trashmail.at", "trashmail.eu", "trashmail.me", "trashmail.us",
  "trashmail.ws", "trashmail.io", "trash-mail.com", "trash-mail.de",
  "trashmailbox.com", "trashcanmail.com", "trashymail.com",
  "trashymail.net", "trashinbox.com", "mytrashmail.com",
  "incognitomail.org", "incognitomail.com", "incognitomail.net",
  "anonymbox.com", "anonbox.net", "anonmails.de", "anonymail.dk",
  "anonymousemail.me", "anonymousmail.org", "mintemail.com",
  "mintmail.com", "moakt.com", "moakt.cc", "moakt.ws", "moakt.net",
  "mohmal.com", "mohmal.in", "mohmal.tech", "emailondeck.com",
  "inboxkitten.com", "harakirimail.com", "vomoto.com", "crazymailing.com",
  "emailtemporaneo.com.br", "emailtemporario.com.br",
  "emailtemporanea.com", "emailtemporanea.net", "emailtemporaneo.net",
  "email-temp.com", "emailtemp.org", "emailmiser.com", "emailsensei.com",
  "emailwarden.com", "emailxfer.com", "emailto.de",
  "0-mail.com", "0815.ru", "0clickemail.com", "0wnd.net", "0wnd.org",
  "123-m.com", "1mail.ml", "1mail.net", "2prong.com", "6paq.com",
  "6url.com", "7tags.com", "9ox.net", "a-bc.net", "abcmail.email",
  "abusemail.de", "activatormail.com", "aemail4u.com", "afrobacon.com",
  "agtx.net", "ahem.email", "airmailbox.com", "ajk1.com", "akapost.com",
  "akmail.com", "akmail.net", "anonaddy.com", "anonaddy.me",

  "simplelogin.com", "simplelogin.co", "slmail.me", "aleeas.com",
  "addy.io", "33mail.com", "passmail.net", "passinbox.com",
  "passmail.com", "relay.me", "maskedmail.com", "maskmail.net",
  "opayq.com", "hidemyass.com", "hide-my-email.com",

  "mail.tm", "mail.gw", "mail.gq", "mail.cf", "mail.ml", "mail.tk",
  "edumail.icu", "emailnax.com", "emltmp.com", "tmpmailtor.com",
  "tempmail.plus", "mailto.plus", "fexpost.com", "fexbox.org",
  "mailbox.in.ua", "rover.info", "chitthi.in", "dropmail.me",
  "dropmail.to", "dropmail.cc", "gettempmail.com",
  "smailpro.com", "smailpro.net", "smailpro.org",
]);

const DISPOSABLE_PATTERNS = [
  "tempmail", "temp-mail", "temp_mail", "temporarymail", "temporary-mail",
  "throwaway", "disposablemail", "disposable-mail", "fakemail", "fake-mail",
  "mailinator", "yopmail", "guerrillamail", "trashmail", "trash-mail",
  "burnermail", "10minutemail", "10-minute-mail", "minute-mail",
  "minutemail", "spambox", "spambog", "spamgourmet", "maildrop",
  "mailnesia", "getnada", "simplelogin", "anonaddy",
];

export function emailDomain(email) {
  const e = String(email || "").trim().toLowerCase();
  const at = e.lastIndexOf("@");
  if (at === -1) return null;
  const domain = e.slice(at + 1).replace(/\.$/, "");
  return domain || null;
}

export function isPrivacyAliasEmail(email) {
  const domain = emailDomain(email);
  if (!domain) return false;
  if (PRIVACY_ALIAS_EXACT.has(domain)) return true;
  return PRIVACY_ALIAS_SUFFIXES.some((s) => domain.endsWith(s));
}

export function isDisposableEmail(email) {
  const domain = emailDomain(email);
  if (!domain) return false;
  if (isPrivacyAliasEmail(email)) return false;
  if (DISPOSABLE_DOMAINS.has(domain)) return true;

  for (const blocked of DISPOSABLE_DOMAINS) {
    if (domain.endsWith("." + blocked)) return true;
  }
  return DISPOSABLE_PATTERNS.some((p) => domain.includes(p));
}
